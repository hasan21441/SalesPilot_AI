import crypto from 'node:crypto';
import {
  applyPageSettingsToTenantContext,
  buildConversationId,
  claimWebhookEventId,
  fsPatchDoc,
  fsTimestamp,
  getAdminContext,
  getOrCreateServerConversation,
  isAdminFirestoreConfigured,
  listRecentServerMessages,
  loadTenantAIContext,
  saveServerConversationMessage,
} from './firestoreAdmin.ts';
import {
  generateMessengerAIReplyViaProvider,
  isGeminiConfigured,
  isGroqConfigured,
  isOpenAIConfigured,
} from './aiProvider.ts';
import { getPlatformCredential, hydratePlatformSecretsFromFirestore } from './platformSecretsVault.ts';
import { getDefaultAIProviderSettings } from './aiProviderConfig.ts';
import { getRuntimeAppUrl } from './envConfig.ts';
import {
  fetchMessengerCustomerProfile,
  lookupApiSentMessage,
  sendMessengerTextMessage,
} from './messengerService.ts';
import {
  getPageAISettingsWithFirestore,
  resolvePageForWebhookWithFirestore,
} from './metaTokenVault.ts';
import {
  extractCommentEventsFromWebhook,
  processFeedCommentEvent,
} from './commentAutomationService.ts';
import {
  deductCreditForAIReply,
  getTenantCreditBalance,
  isTenantUnlimitedAIActive,
  recordPendingCreditReconciliation,
} from './creditService.ts';
import {
  calculateTokenCreditCharge,
  getCreditPricingSettings,
  getMinimumRequiredCreditsForRule,
} from './creditPricing.ts';
import {
  getPlatformSystemSettings,
  isPageAIDisabledByAdmin,
} from './systemSettings.ts';

/**
 * Central Meta Messenger Webhook verifier and multi-tenant async event processor.
 * Enforces:
 * - Raw-body X-Hub-Signature-256 HMAC-SHA256 validation (timingSafeEqual)
 * - Deduplication (bounded in-memory TTL cache + Firestore persistence)
 * - Tenant isolation resolved strictly via recipient Page ID
 * - 30-minute conversation-specific Human Takeover (dashboard or Facebook native replies)
 * - Structured sanitized logging (never logs secrets, tokens, or raw PII)
 */

export const HUMAN_TAKEOVER_DURATION_MS = 30 * 60 * 1000; // Exactly 30 minutes
const DEDUP_TTL_MS = 10 * 60 * 1000;
const MAX_DEDUP_ENTRIES = 5000;

const g = globalThis as unknown as {
  __spWebhookDedup?: Map<string, number>;
};

function getDedupCache(): Map<string, number> {
  if (!g.__spWebhookDedup) {
    g.__spWebhookDedup = new Map();
  }
  return g.__spWebhookDedup;
}

export function claimInMemoryEvent(eventKey: string, nowMs = Date.now()): boolean {
  const cache = getDedupCache();
  // Evict expired if approaching capacity
  if (cache.size >= MAX_DEDUP_ENTRIES) {
    for (const [k, exp] of cache.entries()) {
      if (exp <= nowMs) cache.delete(k);
    }
    if (cache.size >= MAX_DEDUP_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest) cache.delete(oldest);
    }
  }
  const existing = cache.get(eventKey);
  if (existing && existing > nowMs) {
    return false;
  }
  cache.set(eventKey, nowMs + DEDUP_TTL_MS);
  return true;
}

/**
 * Pure helper evaluating 30-minute Human Takeover state.
 */
export function evaluateHumanTakeover(
  conv: {
    aiEnabled?: boolean;
    pauseReason?: string;
    humanTakeoverUntil?: string | number | null;
  },
  nowMs = Date.now()
): {
  takeoverActive: boolean;
  takeoverExpired: boolean;
  remainingMinutes: number;
  shouldResumeAI: boolean;
} {
  const raw = conv.humanTakeoverUntil;
  let untilMs = 0;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    untilMs = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) untilMs = parsed;
  }

  if (untilMs > nowMs) {
    return {
      takeoverActive: true,
      takeoverExpired: false,
      remainingMinutes: Math.max(1, Math.ceil((untilMs - nowMs) / 60_000)),
      shouldResumeAI: false,
    };
  }

  const wasTakeover = conv.pauseReason === 'human_takeover' || untilMs > 0;
  return {
    takeoverActive: false,
    takeoverExpired: wasTakeover,
    remainingMinutes: 0,
    shouldResumeAI: wasTakeover && conv.aiEnabled === false && conv.pauseReason !== 'manual_pause',
  };
}

/**
 * Validates Meta `hub.verify_token` on GET webhook challenge verification.
 */
export function verifyMetaVerifyToken(candidate: string | undefined): boolean {
  const expected = getPlatformCredential('META_VERIFY_TOKEN');
  if (!expected || !candidate) return false;
  const bufA = Buffer.from(candidate, 'utf8');
  const bufB = Buffer.from(expected, 'utf8');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verifies Meta `X-Hub-Signature-256` against the exact raw request body bytes.
 */
export function verifyMetaWebhookSignature(
  rawBody: Buffer | undefined,
  signatureHeader: string | undefined
): boolean {
  const appSecret = getPlatformCredential('META_APP_SECRET');
  if (!appSecret || !rawBody || !signatureHeader) return false;
  if (!signatureHeader.startsWith('sha256=')) return false;

  const providedHex = signatureHeader.slice(7).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(providedHex)) return false;

  const expectedHex = crypto
    .createHmac('sha256', appSecret)
    .update(rawBody)
    .digest('hex')
    .toLowerCase();

  const bufA = Buffer.from(providedHex, 'hex');
  const bufB = Buffer.from(expectedHex, 'hex');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

function logEvent(fields: Record<string, unknown>): void {
  // Never log tokens, secrets, raw message text, or phone numbers
  console.log(
    JSON.stringify({
      scope: 'messenger_webhook',
      ts: new Date().toISOString(),
      ...fields,
    })
  );
}

interface MetaMessagingEvent {
  sender?: { id?: string };
  recipient?: { id?: string };
  timestamp?: number;
  message?: {
    mid?: string;
    text?: string;
    is_echo?: boolean;
    app_id?: number | string;
    attachments?: unknown[];
  };
  postback?: {
    mid?: string;
    title?: string;
    payload?: string;
  };
}

interface MetaWebhookBody {
  object?: string;
  entry?: Array<{
    id?: string;
    time?: number;
    messaging?: MetaMessagingEvent[];
  }>;
}

export function getMessengerWebhookReadiness() {
  const appUrl = getRuntimeAppUrl();
  return {
    defaultAIProvider: getDefaultAIProviderSettings().activeProvider,
    openaiConfigured: isOpenAIConfigured(),
    groqConfigured: isGroqConfigured(),
    geminiConfigured: isGeminiConfigured(),
    metaVerifyTokenConfigured: Boolean(getPlatformCredential('META_VERIFY_TOKEN')),
    metaAppSecretConfigured: Boolean(getPlatformCredential('META_APP_SECRET')),
    adminFirestoreConfigured: isAdminFirestoreConfigured(),
    webhookPath: '/api/webhooks/messenger',
    webhookAliasPath: '/api/facebook/webhook',
    webhookUrl: appUrl ? `${appUrl}/api/webhooks/messenger` : '',
    facebookWebhookUrl: appUrl ? `${appUrl}/api/facebook/webhook` : '',
  };
}

async function handleSingleMessagingEvent(
  entryPageId: string,
  event: MetaMessagingEvent
): Promise<void> {
  const startedMs = Date.now();
  const isEcho = Boolean(event.message?.is_echo);
  const pageId = isEcho
    ? (event.sender?.id || entryPageId || '').trim()
    : (event.recipient?.id || entryPageId || '').trim();
  const customerPsid = isEcho
    ? (event.recipient?.id || '').trim()
    : (event.sender?.id || '').trim();
  const mid = (event.message?.mid || event.postback?.mid || '').trim();
  const incomingText = (
    event.message?.text ||
    event.postback?.title ||
    ''
  ).trim();

  if (!pageId || !customerPsid || !/^[a-zA-Z0-9_-]{1,128}$/.test(pageId)) {
    return;
  }

  // Deduplicate event IDs immediately in memory
  const dedupKey = mid ? `mid:${mid}` : `evt:${pageId}:${customerPsid}:${event.timestamp || 0}:${isEcho ? 'e' : 'm'}`;
  if (!claimInMemoryEvent(dedupKey)) {
    logEvent({ outcome: 'duplicate_skipped', pageId, eventType: isEcho ? 'echo' : 'message' });
    return;
  }

  const adminCtx = await getAdminContext().catch((err) => {
    logEvent({
      outcome: 'admin_firestore_auth_error',
      pageId,
      error: err instanceof Error ? err.message.slice(0, 120) : 'unknown',
    });
    return null;
  });

  // Resolve owning tenant strictly via Firestore-backed Page vault directory
  const resolvedPage = await resolvePageForWebhookWithFirestore(pageId, adminCtx);
  if (!resolvedPage) {
    logEvent({ outcome: 'unregistered_page', pageId });
    return;
  }

  if (resolvedPage.connectionStatus !== 'Connected') {
    logEvent({
      outcome: 'page_not_connected',
      tenantId: resolvedPage.tenantId,
      pageId,
      status: resolvedPage.connectionStatus,
    });
    return;
  }

  if (!adminCtx) {
    logEvent({
      outcome: 'admin_firestore_not_configured',
      tenantId: resolvedPage.tenantId,
      pageId,
    });
    return;
  }

  // Durable Firestore dedup check (guards against multi-instance retries)
  if (mid) {
    const claimed = await claimWebhookEventId(
      adminCtx,
      resolvedPage.tenantId,
      `evt_${mid}`,
      isEcho ? 'echo' : 'message'
    ).catch(() => true);
    if (!claimed) {
      logEvent({ outcome: 'duplicate_firestore_skipped', tenantId: resolvedPage.tenantId, pageId });
      return;
    }
  }

  // Handle Page echo events (distinguish API-sent AI messages vs manual Page admin replies)
  if (isEcho) {
    if (!mid || lookupApiSentMessage(mid)) {
      logEvent({ outcome: 'echo_api_ignored', tenantId: resolvedPage.tenantId, pageId });
      return;
    }

    const nowIso = new Date().toISOString();
    const takeoverUntilIso = new Date(Date.now() + HUMAN_TAKEOVER_DURATION_MS).toISOString();
    const conv = await getOrCreateServerConversation(adminCtx, {
      tenantId: resolvedPage.tenantId,
      pageId,
      customerPsid,
    });

    if (incomingText) {
      await saveServerConversationMessage(adminCtx, {
        tenantId: resolvedPage.tenantId,
        conversationId: conv.conversationId,
        senderType: 'human',
        text: incomingText,
        aiGenerated: false,
        facebookMessageId: mid,
        deliveryStatus: 'sent',
        errorCode: '',
        orderCreatedId: '',
        timestamp: nowIso,
      });
    }

    await fsPatchDoc(
      adminCtx,
      `tenants/${resolvedPage.tenantId}/conversations/${conv.conversationId}`,
      {
        aiEnabled: false,
        pauseReason: 'human_takeover',
        humanTakeoverUntil: takeoverUntilIso,
        lastHumanReplyAt: nowIso,
        lastMessageText: (incomingText || '[Manual Page Reply]').slice(0, 240),
        lastMessageSender: 'human',
        lastMessageAt: fsTimestamp(nowIso),
        unreadCount: 0,
        updatedAt: fsTimestamp(nowIso),
      },
      [
        'aiEnabled',
        'pauseReason',
        'humanTakeoverUntil',
        'lastHumanReplyAt',
        'lastMessageText',
        'lastMessageSender',
        'lastMessageAt',
        'unreadCount',
        'updatedAt',
      ]
    );

    logEvent({
      outcome: 'manual_echo_takeover_30m',
      tenantId: resolvedPage.tenantId,
      pageId,
      conversationId: conv.conversationId,
      durationMs: Date.now() - startedMs,
    });
    return;
  }

  // Incoming customer message (skip empty/unsupported non-text events safely)
  if (!incomingText) {
    logEvent({ outcome: 'unsupported_non_text_ignored', tenantId: resolvedPage.tenantId, pageId });
    return;
  }

  const tenantContext = await loadTenantAIContext(adminCtx, resolvedPage.tenantId);
  if (!tenantContext) {
    logEvent({ outcome: 'tenant_missing', tenantId: resolvedPage.tenantId, pageId });
    return;
  }
  if (tenantContext.tenantStatus !== 'active') {
    logEvent({ outcome: 'tenant_suspended', tenantId: resolvedPage.tenantId, pageId });
    return;
  }

  const conversationId = buildConversationId(pageId, customerPsid);
  const existingHistory = await listRecentServerMessages(
    adminCtx,
    resolvedPage.tenantId,
    conversationId,
    16
  ).catch(() => []);

  const profile =
    existingHistory.length === 0
      ? await fetchMessengerCustomerProfile(resolvedPage.tenantId, pageId, customerPsid, adminCtx)
      : { name: '', profilePic: '' };

  const conv = await getOrCreateServerConversation(adminCtx, {
    tenantId: resolvedPage.tenantId,
    pageId,
    customerPsid,
    customerName: profile.name || undefined,
    customerProfilePic: profile.profilePic || undefined,
  });

  const nowIso = new Date().toISOString();
  await saveServerConversationMessage(adminCtx, {
    tenantId: resolvedPage.tenantId,
    conversationId: conv.conversationId,
    senderType: 'customer',
    text: incomingText,
    aiGenerated: false,
    facebookMessageId: mid,
    deliveryStatus: 'received',
    errorCode: '',
    orderCreatedId: '',
    timestamp: nowIso,
  });

  // Evaluate 30-min Human Takeover expiration
  const takeover = evaluateHumanTakeover(conv);
  let effectiveConvAIEnabled = conv.aiEnabled;

  if (takeover.shouldResumeAI && tenantContext.personality.aiEnabled) {
    effectiveConvAIEnabled = true;
    await fsPatchDoc(
      adminCtx,
      `tenants/${resolvedPage.tenantId}/conversations/${conv.conversationId}`,
      {
        aiEnabled: true,
        pauseReason: '',
        humanTakeoverUntil: '',
        updatedAt: fsTimestamp(nowIso),
      },
      ['aiEnabled', 'pauseReason', 'humanTakeoverUntil', 'updatedAt']
    );
  }

  await fsPatchDoc(
    adminCtx,
    `tenants/${resolvedPage.tenantId}/conversations/${conv.conversationId}`,
    {
      lastMessageText: incomingText.slice(0, 240),
      lastMessageSender: 'customer',
      lastMessageAt: fsTimestamp(nowIso),
      unreadCount: conv.unreadCount + 1,
      updatedAt: fsTimestamp(nowIso),
      ...(profile.name ? { customerName: profile.name } : {}),
      ...(profile.profilePic ? { customerProfilePic: profile.profilePic } : {}),
    },
    [
      'lastMessageText',
      'lastMessageSender',
      'lastMessageAt',
      'unreadCount',
      'updatedAt',
      ...(profile.name ? ['customerName'] : []),
      ...(profile.profilePic ? ['customerProfilePic'] : []),
    ]
  );

  // AI Control Gate: Check global tenant AI, per-page AI, conversation AI, and human takeover
  if (!tenantContext.personality.aiEnabled) {
    logEvent({ outcome: 'ai_paused_global', tenantId: resolvedPage.tenantId, pageId });
    return;
  }
  if (!resolvedPage.aiAgentEnabled) {
    logEvent({ outcome: 'ai_paused_page', tenantId: resolvedPage.tenantId, pageId });
    return;
  }
  if (takeover.takeoverActive) {
    logEvent({
      outcome: 'ai_paused_human_takeover',
      tenantId: resolvedPage.tenantId,
      pageId,
      remainingMinutes: takeover.remainingMinutes,
    });
    return;
  }
  if (!effectiveConvAIEnabled) {
    logEvent({ outcome: 'ai_paused_conversation', tenantId: resolvedPage.tenantId, pageId });
    return;
  }

  // Load per-page settings and apply them to tenantContext
  const pageSettings = await getPageAISettingsWithFirestore(resolvedPage.tenantId, pageId, adminCtx).catch(() => null);
  const effectiveTenantContext = applyPageSettingsToTenantContext(tenantContext, pageSettings);

  // Phase 8 Global SaaS & Page Admin Kill-Switch Gate
  const [sysSettings, pageAdminDisabled] = await Promise.all([
    getPlatformSystemSettings(adminCtx).catch(() => null),
    isPageAIDisabledByAdmin(pageId, adminCtx).catch(() => false),
  ]);
  if (
    sysSettings &&
    (!sysSettings.globalAIEnabled || !sysSettings.salesAgentEnabled || sysSettings.maintenanceMode)
  ) {
    logEvent({
      outcome: 'ai_blocked_global_setting',
      tenantId: resolvedPage.tenantId,
      pageId,
      maintenanceMode: sysSettings.maintenanceMode,
      globalAIEnabled: sysSettings.globalAIEnabled,
      salesAgentEnabled: sysSettings.salesAgentEnabled,
    });
    return;
  }
  if (pageAdminDisabled) {
    logEvent({
      outcome: 'ai_blocked_admin_page_override',
      tenantId: resolvedPage.tenantId,
      pageId,
    });
    return;
  }

  // Phase 7 + Configurable Credit Gate: Check balance vs configured minimum charge (unless Unlimited AI is active)
  const [creditBalance, creditPricing] = await Promise.all([
    getTenantCreditBalance(adminCtx, resolvedPage.tenantId).catch(() => null),
    getCreditPricingSettings(adminCtx).catch(() => null),
  ]);
  const salesRule = creditPricing?.salesAgent || {
    enabled: true,
    inputTokenCreditRate: 0,
    outputTokenCreditRate: 0,
    minChargePerRequest: 1,
  };
  const hasUnlimitedAI = isTenantUnlimitedAIActive(creditBalance);
  const minRequiredCredits = hasUnlimitedAI ? 0 : getMinimumRequiredCreditsForRule(salesRule);

  if (
    salesRule.enabled &&
    !hasUnlimitedAI &&
    minRequiredCredits > 0 &&
    (!creditBalance || creditBalance.availableCredits < minRequiredCredits)
  ) {
    await fsPatchDoc(
      adminCtx,
      `tenants/${resolvedPage.tenantId}/conversations/${conv.conversationId}`,
      {
        aiEnabled: false,
        pauseReason: 'insufficient_credits',
        updatedAt: fsTimestamp(new Date().toISOString()),
      },
      ['aiEnabled', 'pauseReason', 'updatedAt']
    ).catch(() => {});
    logEvent({
      outcome: 'ai_blocked_zero_credits',
      tenantId: resolvedPage.tenantId,
      pageId,
      conversationId: conv.conversationId,
      availableCredits: creditBalance?.availableCredits ?? 0,
      minRequiredCredits,
    });
    return;
  }

  // Hydrate server-side API keys (GROQ_API_KEY, etc.) from Firestore vault on cold starts
  await hydratePlatformSecretsFromFirestore(adminCtx).catch(() => false);

  // Apply configurable per-page / AI agent auto-reply delay (capped at 8s for serverless responsiveness)
  const autoReplyDelay = effectiveTenantContext.personality.autoReplyDelaySec;
  if (autoReplyDelay > 0) {
    const delayMs = Math.min(8000, Math.max(0, Math.round(autoReplyDelay * 1000)));
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  // Generate AI response using the configured active AI provider (Groq openai/gpt-oss-120b)
  const aiResult = await generateMessengerAIReplyViaProvider({
    firestoreCtx: adminCtx,
    tenantContext: effectiveTenantContext,
    pageId,
    conversationId: conv.conversationId,
    history: existingHistory,
    latestCustomerText: incomingText,
  });

  if (!aiResult.ok || !aiResult.replyText) {
    // NEVER send technical errors to customers; keep chat available for human takeover
    logEvent({
      outcome: 'ai_generation_failed',
      tenantId: resolvedPage.tenantId,
      pageId,
      conversationId: conv.conversationId,
      provider: aiResult.provider,
      model: aiResult.model,
      fallbackUsed: aiResult.fallbackUsed,
      requestId: aiResult.requestId || undefined,
      errorCode: aiResult.errorCode,
      latencyMs: aiResult.latencyMs,
    });
    return;
  }

  // Send AI response via Meta Graph API (decrypting Page Access Token from Firestore)
  const sendResult = await sendMessengerTextMessage({
    tenantId: resolvedPage.tenantId,
    pageId,
    recipientPsid: customerPsid,
    text: aiResult.replyText,
    source: 'ai',
    firestoreCtx: adminCtx,
  });

  const replyIso = new Date().toISOString();
  await saveServerConversationMessage(adminCtx, {
    tenantId: resolvedPage.tenantId,
    conversationId: conv.conversationId,
    senderType: 'ai',
    text: aiResult.replyText,
    aiGenerated: true,
    facebookMessageId: sendResult.messageId,
    deliveryStatus: sendResult.ok ? 'sent' : 'failed',
    errorCode: sendResult.errorCode,
    orderCreatedId: aiResult.orderResult?.ok ? aiResult.orderResult.orderId || '' : '',
    timestamp: replyIso,
  });

  // Atomic Credit Deduction: Deduct configured token/minimum charge ONLY after Meta confirms delivery acceptance
  let creditDeducted = false;
  let creditOutcomeCode = 'skipped_failed_send';
  if (sendResult.ok) {
    const calculatedCharge = calculateTokenCreditCharge(salesRule, aiResult.usage);
    if (!salesRule.enabled || hasUnlimitedAI || calculatedCharge <= 0) {
      creditOutcomeCode = hasUnlimitedAI ? 'unlimited_skipped' : 'pricing_zero';
    } else {
      const idempotencyKey = mid
        ? `ai_reply:${resolvedPage.tenantId}:${pageId}:${mid}`
        : `ai_reply:${resolvedPage.tenantId}:${pageId}:${conv.conversationId}:${event.timestamp || replyIso}`;

      const deductResult = await deductCreditForAIReply(adminCtx, {
        tenantId: resolvedPage.tenantId,
        idempotencyKey,
        referenceId: sendResult.messageId || mid || conv.conversationId,
        description: `AI Sales Agent রিপ্লাই (${calculatedCharge} ক্রেডিট)`,
        amount: calculatedCharge,
        type: 'ai_usage',
        skipIfUnlimited: true,
      });
      creditOutcomeCode = deductResult.code;
      creditDeducted = deductResult.ok && deductResult.code === 'ok';

      if (!deductResult.ok && deductResult.code === 'error') {
        // Safe durable reconciliation so delivered usage is never lost
        await recordPendingCreditReconciliation(adminCtx, {
          tenantId: resolvedPage.tenantId,
          idempotencyKey,
          referenceId: sendResult.messageId || mid || conv.conversationId,
          conversationId: conv.conversationId,
          pageId,
          facebookMessageId: sendResult.messageId,
          reason: deductResult.message || 'deduction_transaction_error',
        });
      } else if (deductResult.ok && deductResult.balanceAfter === 0) {
        await fsPatchDoc(
          adminCtx,
          `tenants/${resolvedPage.tenantId}/conversations/${conv.conversationId}`,
          {
            aiEnabled: false,
            pauseReason: 'insufficient_credits',
            updatedAt: fsTimestamp(new Date().toISOString()),
          },
          ['aiEnabled', 'pauseReason', 'updatedAt']
        ).catch(() => {});
      }
    }

    await fsPatchDoc(
      adminCtx,
      `tenants/${resolvedPage.tenantId}/conversations/${conv.conversationId}`,
      {
        lastMessageText: aiResult.replyText.slice(0, 240),
        lastMessageSender: 'ai',
        lastMessageAt: fsTimestamp(replyIso),
        unreadCount: 0,
        updatedAt: fsTimestamp(replyIso),
      },
      ['lastMessageText', 'lastMessageSender', 'lastMessageAt', 'unreadCount', 'updatedAt']
    );
  }

  logEvent({
    outcome: sendResult.ok ? 'ai_replied' : 'meta_send_failed',
    tenantId: resolvedPage.tenantId,
    pageId,
    conversationId: conv.conversationId,
    orderCreated: Boolean(aiResult.orderResult?.ok && !aiResult.orderResult.duplicatePrevented),
    humanTransferred: Boolean(aiResult.humanTransfer?.transferred),
    creditDeducted,
    creditOutcomeCode,
    provider: aiResult.provider,
    fallbackUsed: aiResult.fallbackUsed,
    model: aiResult.model,
    requestId: aiResult.requestId || undefined,
    inputTokens: aiResult.usage.inputTokens,
    outputTokens: aiResult.usage.outputTokens,
    totalTokens: aiResult.usage.totalTokens,
    aiLatencyMs: aiResult.latencyMs,
    sendErrorCode: sendResult.errorCode || undefined,
    totalDurationMs: Date.now() - startedMs,
  });
}

const pageQueueLocks =
  ((globalThis as unknown as { __spPageWebhookLocks?: Map<string, Promise<void>> })
    .__spPageWebhookLocks ??= new Map<string, Promise<void>>());

/**
 * Serializes bursts for the same Page/conversation while allowing 100+ distinct tenant pages
 * to execute concurrently without blocking each other (capped with bounded concurrency).
 */
export function enqueueByPage(pageKey: string, task: () => Promise<void>): Promise<void> {
  const prev = pageQueueLocks.get(pageKey) || Promise.resolve();
  const next = prev.then(task, task).finally(() => {
    if (pageQueueLocks.get(pageKey) === next) {
      pageQueueLocks.delete(pageKey);
    }
  });
  pageQueueLocks.set(pageKey, next);
  return next;
}

export async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  const concurrency = Math.max(1, Math.min(limit, items.length));
  let idx = 0;
  const runners = Array.from({ length: concurrency }, async () => {
    while (idx < items.length) {
      const current = items[idx++];
      await worker(current);
    }
  });
  await Promise.all(runners);
}

export async function processMessengerWebhookPayload(body: unknown): Promise<void> {
  const payload = body as MetaWebhookBody;
  if (
    !payload ||
    (payload.object !== 'page' && payload.object !== 'instagram') ||
    !Array.isArray(payload.entry)
  ) {
    return;
  }

  const webhookChannel: 'messenger' | 'instagram' =
    payload.object === 'instagram' ? 'instagram' : 'messenger';

  const messagingTasks: Array<{ entryPageId: string; event: MetaMessagingEvent }> = [];
  for (const entry of payload.entry) {
    const entryPageId = typeof entry?.id === 'string' ? entry.id.trim() : '';
    const messaging = Array.isArray(entry?.messaging) ? entry.messaging : [];
    for (const event of messaging) {
      messagingTasks.push({ entryPageId, event });
    }
  }

  await runWithConcurrency(messagingTasks, 25, async ({ entryPageId, event }) => {
    const pageKey = (event.recipient?.id || event.sender?.id || entryPageId || 'default').trim();
    const senderKey = (event.sender?.id || event.recipient?.id || '').trim();
    await enqueueByPage(`${webhookChannel}:${pageKey}:${senderKey}`, async () => {
      try {
        await handleSingleMessagingEvent(entryPageId, event);
      } catch (err) {
        logEvent({
          outcome: 'event_processing_error',
          channel: webhookChannel,
          pageId: entryPageId,
          error: err instanceof Error ? err.message.slice(0, 140) : 'unknown',
        });
      }
    });
  });

  if (webhookChannel === 'instagram') {
    return;
  }

  // Phase 6: Process Facebook Page post `feed` comment events cleanly
  const commentEvents = extractCommentEventsFromWebhook(body);
  await runWithConcurrency(commentEvents, 15, async (commentEvent) => {
    try {
      await processFeedCommentEvent(commentEvent);
    } catch (err) {
      logEvent({
        outcome: 'comment_event_processing_error',
        pageId: commentEvent.entryPageId,
        commentId: commentEvent.commentId,
        error: err instanceof Error ? err.message.slice(0, 140) : 'unknown',
      });
    }
  });
}
