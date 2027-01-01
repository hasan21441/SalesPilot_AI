import {
  applyPageSettingsToTenantContext,
  fsGetDoc,
  getAdminContext,
  sanitizeDocId,
  type ServerConversationMessage,
  type ServerFirestoreContext,
  type ServerTenantAIContext,
} from './firestoreAdmin.ts';
import {
  generateMessengerAIReplyViaProvider,
  isGroqConfigured,
  type ProviderMessengerReplyResult,
} from './aiProvider.ts';
import {
  getPlatformCredential,
  hydratePlatformSecretsFromFirestore,
} from './platformSecretsVault.ts';
import { lookupApiSentMessage } from './messengerService.ts';
import { getPageAISettingsWithFirestore } from './metaTokenVault.ts';
import {
  getPlatformSystemSettings,
  isPageAIDisabledByAdmin,
} from './systemSettings.ts';

/**
 * Dedicated Facebook Messenger AI Sales Agent Service.
 *
 * Architectural boundary:
 * - Completely separate from the existing dashboard AI Assistant (`saasAssistantService.ts`).
 * - Reuses the existing Groq API infrastructure (`GROQ_API_KEY`, `GROQ_MODEL=openai/gpt-oss-120b`,
 *   existing `groqService.ts` / `aiProvider.ts`) — zero extra providers, keys, or models.
 * - Independent ON/OFF controls (`salesAgentEnabled`, per-page `aiAgentEnabled`, admin override).
 * - Multi-instance safe echo detection so Vercel serverless echoes never falsely trigger
 *   a 30-minute Human Takeover.
 */

export interface SalesAgentGateResult {
  allowed: boolean;
  reason:
    | 'ok'
    | 'global_sales_agent_disabled'
    | 'page_sales_agent_disabled'
    | 'admin_page_override'
    | 'maintenance_mode';
}

export interface RunSalesAgentReplyInput {
  firestoreCtx: ServerFirestoreContext;
  tenantContext: ServerTenantAIContext;
  pageId: string;
  pageAgentEnabled: boolean;
  conversationId: string;
  history: ServerConversationMessage[];
  latestCustomerText: string;
}

export interface RunSalesAgentReplyOutput {
  gate: SalesAgentGateResult;
  effectiveTenantContext: ServerTenantAIContext;
  aiResult: ProviderMessengerReplyResult | null;
}

/**
 * Checks whether an incoming Meta `message.is_echo` event originated from our own
 * Meta App (Sales Agent reply or dashboard manual reply) rather than a human admin
 * replying natively in Messenger / Meta Business Suite.
 *
 * Works reliably across ephemeral/multi-instance Vercel serverless cold starts by checking:
 * 1. Exact Meta `app_id` match against `META_APP_ID`.
 * 2. Fast in-memory sent-ID cache (`lookupApiSentMessage`).
 * 3. Durable Firestore record (`tenants/{tenantId}/webhookEvents/sent_{mid}`).
 */
export async function isWebhookEchoFromOurApp(params: {
  firestoreCtx?: ServerFirestoreContext | null;
  tenantId: string;
  mid: string;
  echoAppId?: number | string;
}): Promise<boolean> {
  if (!params.mid) return true;

  // 1. Check in-memory / local cache first (zero latency)
  if (lookupApiSentMessage(params.mid)) {
    return true;
  }

  // 2. Check Meta `app_id` field (reliable across serverless instances)
  const configuredAppId = (getPlatformCredential('META_APP_ID') || '').trim();
  const receivedAppId =
    params.echoAppId !== undefined && params.echoAppId !== null
      ? String(params.echoAppId).trim()
      : '';
  if (configuredAppId && receivedAppId && receivedAppId === configuredAppId) {
    return true;
  }

  // 3. Durable Firestore lookup written when Messenger Send API accepted our reply
  const adminCtx = params.firestoreCtx ?? (await getAdminContext().catch(() => null));
  if (adminCtx) {
    const tid = sanitizeDocId(params.tenantId);
    const eid = sanitizeDocId(`sent_${params.mid}`);
    const existing = await fsGetDoc(adminCtx, `tenants/${tid}/webhookEvents/${eid}`).catch(
      () => null
    );
    if (existing) {
      return true;
    }
  }

  return false;
}

/**
 * Evaluates independent Sales Agent gates without affecting the existing AI Assistant.
 */
export async function evaluateSalesAgentGates(params: {
  firestoreCtx: ServerFirestoreContext;
  pageId: string;
  pageAgentEnabled: boolean;
  tenantGlobalEnabled: boolean;
}): Promise<SalesAgentGateResult> {
  if (!params.tenantGlobalEnabled) {
    return { allowed: false, reason: 'global_sales_agent_disabled' };
  }
  if (!params.pageAgentEnabled) {
    return { allowed: false, reason: 'page_sales_agent_disabled' };
  }

  const [sysSettings, pageAdminDisabled] = await Promise.all([
    getPlatformSystemSettings(params.firestoreCtx).catch(() => null),
    isPageAIDisabledByAdmin(params.pageId, params.firestoreCtx).catch(() => false),
  ]);

  if (sysSettings?.maintenanceMode) {
    return { allowed: false, reason: 'maintenance_mode' };
  }
  if (sysSettings && (!sysSettings.globalAIEnabled || !sysSettings.salesAgentEnabled)) {
    return { allowed: false, reason: 'global_sales_agent_disabled' };
  }
  if (pageAdminDisabled) {
    return { allowed: false, reason: 'admin_page_override' };
  }

  return { allowed: true, reason: 'ok' };
}

/**
 * Runs the separate Sales Agent response pipeline using the existing Groq API infrastructure
 * (`GROQ_API_KEY`, `GROQ_MODEL=openai/gpt-oss-120b`).
 */
export async function runSalesAgentReplyPipeline(
  input: RunSalesAgentReplyInput
): Promise<RunSalesAgentReplyOutput> {
  const pageSettings = await getPageAISettingsWithFirestore(
    input.tenantContext.tenantId,
    input.pageId,
    input.firestoreCtx
  ).catch(() => null);
  const effectiveTenantContext = applyPageSettingsToTenantContext(
    input.tenantContext,
    pageSettings
  );

  const gate = await evaluateSalesAgentGates({
    firestoreCtx: input.firestoreCtx,
    pageId: input.pageId,
    pageAgentEnabled: input.pageAgentEnabled,
    tenantGlobalEnabled: input.tenantContext.personality.aiEnabled,
  });

  if (!gate.allowed) {
    return { gate, effectiveTenantContext, aiResult: null };
  }

  // Hydrate server-side Groq API credentials from Firestore vault on serverless cold starts
  await hydratePlatformSecretsFromFirestore(input.firestoreCtx).catch(() => false);

  // Bounded auto-reply delay (capped at 8s for serverless responsiveness)
  const autoReplyDelay = effectiveTenantContext.personality.autoReplyDelaySec;
  if (autoReplyDelay > 0) {
    const delayMs = Math.min(8000, Math.max(0, Math.round(autoReplyDelay * 1000)));
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  // Strictly reuse existing Groq configuration when configured (without touching AI Assistant)
  const preferredProvider = isGroqConfigured() ? ('groq' as const) : undefined;

  const aiResult = await generateMessengerAIReplyViaProvider({
    firestoreCtx: input.firestoreCtx,
    tenantContext: effectiveTenantContext,
    pageId: input.pageId,
    conversationId: input.conversationId,
    history: input.history,
    latestCustomerText: input.latestCustomerText,
    preferredProvider,
  });

  return { gate, effectiveTenantContext, aiResult };
}
