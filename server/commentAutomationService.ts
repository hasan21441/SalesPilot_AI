import crypto from 'node:crypto';
import {
  fsCreateDocIfAbsent,
  fsListCollection,
  fsPatchDoc,
  fsTimestamp,
  getAdminContext,
  loadTenantAIContext,
  sanitizeDocId,
} from './firestoreAdmin.ts';
import { generateCommentAIReplyViaProvider } from './aiProvider.ts';
import {
  getMetaGraphApiVersion,
  mapMetaErrorToBengali,
  type MetaGraphErrorShape,
} from './metaOAuth.ts';
import {
  getDecryptedPageTokenWithFirestore,
  resolvePageForWebhookWithFirestore,
} from './metaTokenVault.ts';

/**
 * Phase 6 — Facebook Comment-to-Inbox Automation Service.
 *
 * Strictly adheres to Meta Platform policies:
 * - Private reply is sent ONLY via POST /{graphVersion}/{pageId}/messages with
 *   { recipient: { comment_id }, message: { text } }.
 * - Private reply is allowed ONLY within 7 days of comment creation.
 * - Maximum 1 private reply per comment_id (deduped in memory + Firestore).
 * - Public reply uses POST /{graphVersion}/{comment_id}/comments.
 * - Ignores self-comments authored by the connected Page to prevent infinite loops.
 * - Never logs access tokens, app secrets, or full customer PII.
 */

export const PRIVATE_REPLY_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days per Meta policy
const COMMENT_DEDUP_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_COMMENT_DEDUP_ENTRIES = 5000;

export interface CommentKeywordRule {
  id: string;
  keywords: string[];
  matchMode?: 'contains' | 'exact';
  publicReply?: string;
  privateReply?: string;
  useAI?: boolean;
  enabled?: boolean;
}

export interface CommentAutomationConfig {
  automationId: string;
  tenantId: string;
  pageId: string;
  pageName?: string;
  enabled: boolean;
  selectedPostIds: string[];
  publicReplyEnabled: boolean;
  publicReplyTemplate: string;
  privateReplyEnabled: boolean;
  privateReplyTemplate: string;
  aiReplyEnabled: boolean;
  keywordRules: CommentKeywordRule[];
  fallbackPublicReply: string;
  fallbackPrivateReply: string;
}

export interface ExtractedCommentEvent {
  entryPageId: string;
  commentId: string;
  postId: string;
  parentId: string;
  fromId: string;
  fromName: string;
  message: string;
  verb: 'add' | 'edited';
  createdTimeSec: number;
}

export interface GraphPostSummary {
  id: string;
  message: string;
  createdTime: string;
  permalinkUrl: string;
}

interface MetaFeedChangeValue {
  item?: string;
  verb?: string;
  comment_id?: string;
  post_id?: string;
  parent_id?: string;
  message?: string;
  created_time?: number;
  from?: {
    id?: string;
    name?: string;
  };
}

interface MetaWebhookEntryWithChanges {
  id?: string;
  time?: number;
  changes?: Array<{
    field?: string;
    value?: MetaFeedChangeValue;
  }>;
}

interface MetaWebhookWithChangesBody {
  object?: string;
  entry?: MetaWebhookEntryWithChanges[];
}

const g = globalThis as unknown as {
  __spCommentDedup?: Map<string, number>;
  __spPrivateReplySent?: Map<string, number>;
};

function getCommentDedupCache(): Map<string, number> {
  if (!g.__spCommentDedup) {
    g.__spCommentDedup = new Map();
  }
  return g.__spCommentDedup;
}

function getPrivateReplySentCache(): Map<string, number> {
  if (!g.__spPrivateReplySent) {
    g.__spPrivateReplySent = new Map();
  }
  return g.__spPrivateReplySent;
}

function claimBoundedKey(map: Map<string, number>, key: string, ttlMs: number, nowMs = Date.now()): boolean {
  if (map.size >= MAX_COMMENT_DEDUP_ENTRIES) {
    for (const [k, exp] of map.entries()) {
      if (exp <= nowMs) map.delete(k);
    }
    if (map.size >= MAX_COMMENT_DEDUP_ENTRIES) {
      const oldest = map.keys().next().value;
      if (oldest) map.delete(oldest);
    }
  }
  const existing = map.get(key);
  if (existing && existing > nowMs) {
    return false;
  }
  map.set(key, nowMs + ttlMs);
  return true;
}

function logCommentEvent(fields: Record<string, unknown>): void {
  // Never log tokens, secrets, or raw private message bodies
  console.log(
    JSON.stringify({
      scope: 'comment_automation',
      ts: new Date().toISOString(),
      ...fields,
    })
  );
}

function graphBaseUrl(): string {
  return `https://graph.facebook.com/${getMetaGraphApiVersion()}`;
}

/**
 * Pure helper: extracts supported Facebook Page `feed` comment events from a Meta webhook payload.
 * Ignores delete/remove/reaction/post events and malformed payloads safely.
 */
export function extractCommentEventsFromWebhook(body: unknown): ExtractedCommentEvent[] {
  const payload = body as MetaWebhookWithChangesBody;
  if (!payload || payload.object !== 'page' || !Array.isArray(payload.entry)) {
    return [];
  }

  const events: ExtractedCommentEvent[] = [];

  for (const entry of payload.entry) {
    const entryPageId = typeof entry?.id === 'string' ? entry.id.trim() : '';
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];

    for (const change of changes) {
      if (change?.field !== 'feed' || !change.value) continue;
      const val = change.value;
      if (val.item !== 'comment') continue;
      if (val.verb !== 'add' && val.verb !== 'edited') continue;

      const commentId = typeof val.comment_id === 'string' ? val.comment_id.trim() : '';
      const message = typeof val.message === 'string' ? val.message.trim() : '';
      if (!commentId || !/^[a-zA-Z0-9_-]{3,160}$/.test(commentId)) continue;

      const postId = typeof val.post_id === 'string' ? val.post_id.trim() : '';
      const parentId = typeof val.parent_id === 'string' ? val.parent_id.trim() : '';
      const fromId = typeof val.from?.id === 'string' ? val.from.id.trim() : '';
      const fromName = typeof val.from?.name === 'string' ? val.from.name.trim().slice(0, 120) : '';
      const createdTimeSec =
        typeof val.created_time === 'number' && Number.isFinite(val.created_time) && val.created_time > 0
          ? Math.floor(val.created_time)
          : Math.floor(Date.now() / 1000);

      events.push({
        entryPageId,
        commentId,
        postId,
        parentId,
        fromId,
        fromName,
        message,
        verb: val.verb,
        createdTimeSec,
      });
    }
  }

  return events;
}

/**
 * Pure helper: enforces Meta's 7-day private reply window.
 */
export function isPrivateReplyEligible(
  createdTimeSec: number,
  nowMs = Date.now()
): { eligible: boolean; ageHours: number; reason?: 'expired_7_days' | 'invalid_timestamp' } {
  if (!Number.isFinite(createdTimeSec) || createdTimeSec <= 0) {
    return { eligible: false, ageHours: 0, reason: 'invalid_timestamp' };
  }
  const commentTimeMs = createdTimeSec * 1000;
  const ageMs = nowMs - commentTimeMs;
  const ageHours = Math.max(0, Math.round(ageMs / (60 * 60 * 1000)));
  if (ageMs > PRIVATE_REPLY_MAX_AGE_MS) {
    return { eligible: false, ageHours, reason: 'expired_7_days' };
  }
  return { eligible: true, ageHours };
}

/**
 * Pure helper: matches a customer comment (Bengali, Banglish, or English) against configured rules.
 */
export function matchCommentKeywordRule(
  commentText: string,
  rules: CommentKeywordRule[]
): { rule: CommentKeywordRule; matchedKeyword: string } | null {
  const normalizedComment = commentText.normalize('NFC').toLowerCase().trim();
  if (!normalizedComment || !Array.isArray(rules)) return null;

  for (const rule of rules) {
    if (!rule || rule.enabled === false) continue;
    const keywords = Array.isArray(rule.keywords) ? rule.keywords : [];
    for (const rawKeyword of keywords) {
      if (typeof rawKeyword !== 'string') continue;
      const kw = rawKeyword.normalize('NFC').toLowerCase().trim();
      if (!kw) continue;

      if (rule.matchMode === 'exact') {
        if (normalizedComment === kw) {
          return { rule, matchedKeyword: rawKeyword.trim() };
        }
      } else {
        if (normalizedComment.includes(kw)) {
          return { rule, matchedKeyword: rawKeyword.trim() };
        }
      }
    }
  }

  return null;
}

/**
 * Interpolates lightweight safe placeholders like {name} inside reply templates.
 */
export function renderCommentTemplate(template: string, vars: { name?: string; pageName?: string }): string {
  const safeName = (vars.name || 'ভাই/আপু').trim().slice(0, 60);
  const safePage = (vars.pageName || '').trim().slice(0, 80);
  return template
    .replace(/\{name\}/gi, safeName)
    .replace(/\{customer_name\}/gi, safeName)
    .replace(/\{page_name\}/gi, safePage)
    .trim();
}

export interface CommentReplySendResult {
  ok: boolean;
  id: string;
  errorCode: string;
  errorMessage: string;
  httpStatus?: number;
}

/**
 * Sends a public comment reply using official Meta Graph API:
 * POST /{graphVersion}/{comment_id}/comments
 */
export async function sendPublicCommentReply(
  tenantId: string,
  pageId: string,
  commentId: string,
  message: string
): Promise<CommentReplySendResult> {
  const cleanCommentId = commentId.trim();
  const cleanMsg = message.trim().slice(0, 2000);
  if (!cleanCommentId || !cleanMsg) {
    return {
      ok: false,
      id: '',
      errorCode: 'INVALID_INPUT',
      errorMessage: 'কমেন্ট আইডি বা রিপ্লাই টেক্সট খালি।',
    };
  }

  let token: string | null = null;
  try {
    token = await getDecryptedPageTokenWithFirestore(tenantId, pageId);
  } catch {
    return {
      ok: false,
      id: '',
      errorCode: 'TOKEN_DECRYPT_ERROR',
      errorMessage: 'পেজ টোকেন ডিক্রিপ্ট করা যায়নি।',
    };
  }
  if (!token) {
    return {
      ok: false,
      id: '',
      errorCode: 'TOKEN_MISSING',
      errorMessage: 'পেজ অ্যাক্সেস টোকেন পাওয়া যায়নি। পেজটি পুনরায় সংযোগ করুন।',
    };
  }

  try {
    const resp = await fetch(
      `${graphBaseUrl()}/${encodeURIComponent(cleanCommentId)}/comments`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ message: cleanMsg }),
      }
    );
    const json = (await resp.json().catch(() => ({}))) as {
      id?: string;
      error?: MetaGraphErrorShape;
    };
    if (!resp.ok || !json.id) {
      const mapped = mapMetaErrorToBengali(
        json.error,
        'পাবলিক কমেন্ট রিপ্লাই পাঠানো যায়নি।'
      );
      return {
        ok: false,
        id: '',
        errorCode: json.error?.code ? `META_${json.error.code}` : `HTTP_${resp.status}`,
        errorMessage: mapped.message,
        httpStatus: resp.status,
      };
    }
    return {
      ok: true,
      id: String(json.id),
      errorCode: '',
      errorMessage: '',
      httpStatus: resp.status,
    };
  } catch {
    return {
      ok: false,
      id: '',
      errorCode: 'NETWORK_ERROR',
      errorMessage: 'Meta সার্ভারের সাথে সংযোগ ব্যর্থ হয়েছে।',
    };
  }
}

/**
 * Sends a private Messenger reply to a Facebook Page post comment using official Meta Graph API:
 * POST /{graphVersion}/{pageId}/messages with { recipient: { comment_id }, message: { text } }
 */
export async function sendPrivateCommentReply(
  tenantId: string,
  pageId: string,
  commentId: string,
  message: string
): Promise<CommentReplySendResult> {
  const cleanPageId = pageId.trim();
  const cleanCommentId = commentId.trim();
  const cleanMsg = message.trim().slice(0, 1900);
  if (!cleanPageId || !cleanCommentId || !cleanMsg) {
    return {
      ok: false,
      id: '',
      errorCode: 'INVALID_INPUT',
      errorMessage: 'পেজ আইডি, কমেন্ট আইডি বা মেসেজ খালি।',
    };
  }

  let token: string | null = null;
  try {
    token = await getDecryptedPageTokenWithFirestore(tenantId, cleanPageId);
  } catch {
    return {
      ok: false,
      id: '',
      errorCode: 'TOKEN_DECRYPT_ERROR',
      errorMessage: 'পেজ টোকেন ডিক্রিপ্ট করা যায়নি।',
    };
  }
  if (!token) {
    return {
      ok: false,
      id: '',
      errorCode: 'TOKEN_MISSING',
      errorMessage: 'পেজ অ্যাক্সেস টোকেন পাওয়া যায়নি। পেজটি পুনরায় সংযোগ করুন।',
    };
  }

  try {
    const resp = await fetch(
      `${graphBaseUrl()}/${encodeURIComponent(cleanPageId)}/messages`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          recipient: { comment_id: cleanCommentId },
          message: { text: cleanMsg },
        }),
      }
    );
    const json = (await resp.json().catch(() => ({}))) as {
      message_id?: string;
      recipient_id?: string;
      error?: MetaGraphErrorShape;
    };
    if (!resp.ok || !json.message_id) {
      const errCode = json.error?.code;
      const errMsgRaw = json.error?.message || '';
      const alreadyReplied = /already.*repli|private reply.*already|10900/i.test(errMsgRaw) || json.error?.error_subcode === 2534014;
      const mapped = alreadyReplied
        ? { message: 'এই কমেন্টে ইতিমধ্যে একবার প্রাইভেট রিপ্লাই পাঠানো হয়েছে (Meta নীতি অনুযায়ী সর্বোচ্চ ১ বার)।' }
        : mapMetaErrorToBengali(
            json.error,
            'প্রাইভেট ইনবক্স রিপ্লাই পাঠানো যায়নি। Meta পারমিশন ও ৭ দিনের সময়সীমা যাচাই করুন।'
          );
      return {
        ok: false,
        id: '',
        errorCode: alreadyReplied ? 'META_ALREADY_REPLIED' : errCode ? `META_${errCode}` : `HTTP_${resp.status}`,
        errorMessage: mapped.message,
        httpStatus: resp.status,
      };
    }
    return {
      ok: true,
      id: String(json.message_id),
      errorCode: '',
      errorMessage: '',
      httpStatus: resp.status,
    };
  } catch {
    return {
      ok: false,
      id: '',
      errorCode: 'NETWORK_ERROR',
      errorMessage: 'Meta সার্ভারের সাথে সংযোগ ব্যর্থ হয়েছে।',
    };
  }
}

/**
 * Fetches recent posts of a connected Facebook Page so business owners can choose eligible posts.
 */
export async function fetchFacebookPagePosts(
  tenantId: string,
  pageId: string,
  limit = 20
): Promise<{ ok: boolean; posts: GraphPostSummary[]; error?: string; status?: number }> {
  const cleanPageId = pageId.trim();
  if (!cleanPageId || !/^[a-zA-Z0-9_-]{1,128}$/.test(cleanPageId)) {
    return { ok: false, posts: [], error: 'অবৈধ Facebook পেজ আইডি।', status: 400 };
  }

  let token: string | null = null;
  try {
    token = await getDecryptedPageTokenWithFirestore(tenantId, cleanPageId);
  } catch {
    return {
      ok: false,
      posts: [],
      error: 'সার্ভারে TOKEN_ENCRYPTION_KEY কনফিগার করা নেই অথবা টোকেন ডিক্রিপ্ট হয়নি।',
      status: 503,
    };
  }
  if (!token) {
    return {
      ok: false,
      posts: [],
      error: 'এই পেজের বৈধ সংযোগ পাওয়া যায়নি। প্রথমে Facebook পেজটি সংযোগ করুন।',
      status: 404,
    };
  }

  const safeLimit = Math.min(50, Math.max(1, Math.floor(limit)));
  const url = `${graphBaseUrl()}/${encodeURIComponent(
    cleanPageId
  )}/posts?fields=id,message,created_time,permalink_url&limit=${safeLimit}`;

  try {
    const resp = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    const json = (await resp.json().catch(() => ({}))) as {
      data?: Array<{
        id?: string;
        message?: string;
        created_time?: string;
        permalink_url?: string;
      }>;
      error?: MetaGraphErrorShape;
    };
    if (!resp.ok) {
      const mapped = mapMetaErrorToBengali(
        json.error,
        'Facebook পেজের পোস্ট তালিকা লোড করা যায়নি। `pages_read_engagement` পারমিশন যাচাই করুন।'
      );
      return { ok: false, posts: [], error: mapped.message, status: mapped.status };
    }
    const posts: GraphPostSummary[] = (json.data || [])
      .filter((p) => typeof p.id === 'string' && p.id.trim().length > 0)
      .map((p) => ({
        id: String(p.id),
        message: typeof p.message === 'string' ? p.message.slice(0, 240) : '(মিডিয়া/ছবি পোস্ট)',
        createdTime: typeof p.created_time === 'string' ? p.created_time : '',
        permalinkUrl:
          typeof p.permalink_url === 'string' && p.permalink_url.startsWith('https://')
            ? p.permalink_url
            : '',
      }));
    return { ok: true, posts, status: 200 };
  } catch {
    return {
      ok: false,
      posts: [],
      error: 'Meta সার্ভারের সাথে যোগাযোগ করতে সমস্যা হয়েছে।',
      status: 502,
    };
  }
}

function parseAutomationDoc(doc: Record<string, unknown>, tenantId: string): CommentAutomationConfig {
  const rawRules = Array.isArray(doc.keywordRules) ? doc.keywordRules : [];
  const keywordRules: CommentKeywordRule[] = rawRules
    .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
    .map((r, idx) => ({
      id: typeof r.id === 'string' && r.id ? r.id : `rule_${idx}`,
      keywords: Array.isArray(r.keywords)
        ? r.keywords.filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
        : [],
      matchMode: r.matchMode === 'exact' ? 'exact' : 'contains',
      publicReply: typeof r.publicReply === 'string' ? r.publicReply : '',
      privateReply: typeof r.privateReply === 'string' ? r.privateReply : '',
      useAI: Boolean(r.useAI),
      enabled: r.enabled !== false,
    }));

  return {
    automationId: String(doc.automationId || doc.__id || ''),
    tenantId,
    pageId: typeof doc.pageId === 'string' ? doc.pageId : '',
    pageName: typeof doc.pageName === 'string' ? doc.pageName : '',
    enabled: Boolean(doc.enabled),
    selectedPostIds: Array.isArray(doc.selectedPostIds)
      ? doc.selectedPostIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : [],
    publicReplyEnabled: Boolean(doc.publicReplyEnabled),
    publicReplyTemplate: typeof doc.publicReplyTemplate === 'string' ? doc.publicReplyTemplate : '',
    privateReplyEnabled: Boolean(doc.privateReplyEnabled),
    privateReplyTemplate: typeof doc.privateReplyTemplate === 'string' ? doc.privateReplyTemplate : '',
    aiReplyEnabled: Boolean(doc.aiReplyEnabled),
    keywordRules,
    fallbackPublicReply: typeof doc.fallbackPublicReply === 'string' ? doc.fallbackPublicReply : '',
    fallbackPrivateReply: typeof doc.fallbackPrivateReply === 'string' ? doc.fallbackPrivateReply : '',
  };
}

/**
 * Main webhook processor for a single Facebook Page feed comment event.
 */
export async function processFeedCommentEvent(event: ExtractedCommentEvent): Promise<void> {
  const startedMs = Date.now();
  const pageId = event.entryPageId.trim();
  const commentId = event.commentId.trim();

  if (!pageId || !commentId) return;

  // Self-comment guard: never reply to comments posted by the Page itself
  if (event.fromId && event.fromId === pageId) {
    logCommentEvent({ outcome: 'self_comment_skipped', pageId, commentId });
    return;
  }

  // Skip empty comments (e.g., sticker/image-only comments with no text)
  if (!event.message) {
    logCommentEvent({ outcome: 'empty_comment_skipped', pageId, commentId });
    return;
  }

  // Dedup check in memory (include verb so same added comment isn't reprocessed on retries)
  const memKey = `comment:${commentId}:${event.verb}`;
  if (!claimBoundedKey(getCommentDedupCache(), memKey, COMMENT_DEDUP_TTL_MS)) {
    logCommentEvent({ outcome: 'duplicate_comment_skipped', pageId, commentId });
    return;
  }

  const adminCtx = await getAdminContext().catch((err) => {
    logCommentEvent({
      outcome: 'admin_firestore_auth_error',
      pageId,
      error: err instanceof Error ? err.message.slice(0, 120) : 'unknown',
    });
    return null;
  });

  // Resolve owning tenant strictly via Firestore-backed Page vault directory
  const resolvedPage = await resolvePageForWebhookWithFirestore(pageId, adminCtx);
  if (!resolvedPage) {
    logCommentEvent({ outcome: 'unregistered_page', pageId, commentId });
    return;
  }

  if (resolvedPage.connectionStatus !== 'Connected') {
    logCommentEvent({
      outcome: 'page_not_connected',
      tenantId: resolvedPage.tenantId,
      pageId,
      status: resolvedPage.connectionStatus,
    });
    return;
  }

  if (!adminCtx) {
    logCommentEvent({
      outcome: 'admin_firestore_not_configured',
      tenantId: resolvedPage.tenantId,
      pageId,
    });
    return;
  }

  // Load tenant's comment automations for this page
  const automationDocs = await fsListCollection(
    adminCtx,
    `tenants/${resolvedPage.tenantId}/commentAutomations`,
    50
  ).catch(() => []);

  const enabledConfigs = automationDocs
    .map((d) => parseAutomationDoc(d, resolvedPage.tenantId))
    .filter((cfg) => cfg.enabled && cfg.pageId === pageId);

  if (enabledConfigs.length === 0) {
    logCommentEvent({ outcome: 'no_enabled_automation', tenantId: resolvedPage.tenantId, pageId });
    return;
  }

  // Match first eligible config (respecting optional selectedPostIds)
  const activeConfig = enabledConfigs.find((cfg) => {
    if (!cfg.selectedPostIds || cfg.selectedPostIds.length === 0) return true;
    return Boolean(event.postId && cfg.selectedPostIds.includes(event.postId));
  });

  if (!activeConfig) {
    logCommentEvent({
      outcome: 'post_not_selected',
      tenantId: resolvedPage.tenantId,
      pageId,
      postId: event.postId,
    });
    return;
  }

  // Durable Firestore dedup per comment_id (enforces max 1 automated handling per comment)
  const safeCommentDocId = sanitizeDocId(`cmt_${commentId}`);
  const claimed = await fsCreateDocIfAbsent(
    adminCtx,
    `tenants/${resolvedPage.tenantId}/processedComments/${safeCommentDocId}`,
    {
      commentId,
      postId: event.postId,
      pageId,
      tenantId: resolvedPage.tenantId,
      verb: event.verb,
      processedAt: fsTimestamp(),
    }
  ).catch(() => false);

  if (!claimed) {
    logCommentEvent({
      outcome: 'duplicate_firestore_comment_skipped',
      tenantId: resolvedPage.tenantId,
      pageId,
      commentId,
    });
    return;
  }

  // Match keyword rule (Bengali / Banglish / English)
  const matched = matchCommentKeywordRule(event.message, activeConfig.keywordRules);

  let publicReplyText = '';
  let privateReplyText = '';
  let usedAI = false;

  if (matched) {
    publicReplyText = matched.rule.publicReply || activeConfig.publicReplyTemplate || '';
    privateReplyText = matched.rule.privateReply || activeConfig.privateReplyTemplate || '';
  } else {
    publicReplyText = activeConfig.fallbackPublicReply || activeConfig.publicReplyTemplate || '';
    privateReplyText = activeConfig.fallbackPrivateReply || activeConfig.privateReplyTemplate || '';
  }

  // Optional AI-assisted comment reply via unified provider (OpenAI primary, only when enabled by merchant)
  const shouldUseAI = Boolean(
    activeConfig.aiReplyEnabled && (matched?.rule.useAI || !matched)
  );
  if (shouldUseAI) {
    try {
      const tenantContext = await loadTenantAIContext(adminCtx, resolvedPage.tenantId);
      if (tenantContext && tenantContext.tenantStatus === 'active') {
        const aiReply = await generateCommentAIReplyViaProvider({
          firestoreCtx: adminCtx,
          tenantContext,
          commentText: event.message,
          customerName: event.fromName,
          matchedKeyword: matched?.matchedKeyword,
        });
        if (aiReply.ok) {
          usedAI = true;
          if (activeConfig.publicReplyEnabled && aiReply.publicReply) {
            publicReplyText = aiReply.publicReply;
          }
          if (activeConfig.privateReplyEnabled && aiReply.privateReply) {
            privateReplyText = aiReply.privateReply;
          }
        }
      }
    } catch {
      // Fall back gracefully to configured template replies
    }
  }

  const templateVars = {
    name: event.fromName,
    pageName: resolvedPage.pageName,
  };

  let publicReplyStatus: 'sent' | 'failed' | 'skipped' = 'skipped';
  let publicReplyId = '';
  let publicReplyError = '';

  if (activeConfig.publicReplyEnabled && publicReplyText.trim()) {
    const rendered = renderCommentTemplate(publicReplyText, templateVars);
    const pubRes = await sendPublicCommentReply(
      resolvedPage.tenantId,
      pageId,
      commentId,
      rendered
    );
    publicReplyStatus = pubRes.ok ? 'sent' : 'failed';
    publicReplyId = pubRes.id;
    publicReplyError = pubRes.ok ? '' : `${pubRes.errorCode}: ${pubRes.errorMessage}`;
  }

  let privateReplyStatus: 'sent' | 'failed' | 'skipped' | 'skipped_policy_expired' | 'skipped_duplicate' = 'skipped';
  let privateReplyId = '';
  let privateReplyError = '';

  if (activeConfig.privateReplyEnabled && privateReplyText.trim()) {
    const policy = isPrivateReplyEligible(event.createdTimeSec);
    if (!policy.eligible) {
      privateReplyStatus = 'skipped_policy_expired';
      privateReplyError =
        policy.reason === 'expired_7_days'
          ? 'Meta নীতি অনুযায়ী কমেন্টের ৭ দিন পার হয়ে যাওয়ায় প্রাইভেট রিপ্লাই পাঠানো হয়নি।'
          : 'কমেন্টের সময় সঠিক নয়।';
    } else if (!claimBoundedKey(getPrivateReplySentCache(), `pr:${commentId}`, 7 * COMMENT_DEDUP_TTL_MS)) {
      privateReplyStatus = 'skipped_duplicate';
      privateReplyError = 'এই কমেন্টে ইতিমধ্যে প্রাইভেট রিপ্লাই পাঠানো হয়েছে।';
    } else {
      const rendered = renderCommentTemplate(privateReplyText, templateVars);
      const privRes = await sendPrivateCommentReply(
        resolvedPage.tenantId,
        pageId,
        commentId,
        rendered
      );
      privateReplyStatus = privRes.ok ? 'sent' : 'failed';
      privateReplyId = privRes.id;
      privateReplyError = privRes.ok ? '' : `${privRes.errorCode}: ${privRes.errorMessage}`;
    }
  }

  // Record activity log in Firestore (no tokens or secrets)
  const logId = sanitizeDocId(`clog_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`);
  const nowIso = new Date().toISOString();
  await fsPatchDoc(
    adminCtx,
    `tenants/${resolvedPage.tenantId}/commentLogs/${logId}`,
    {
      logId,
      tenantId: resolvedPage.tenantId,
      ownerId: resolvedPage.tenantId,
      pageId,
      pageName: resolvedPage.pageName.slice(0, 120),
      postId: event.postId.slice(0, 160),
      commentId: commentId.slice(0, 160),
      commenterName: (event.fromName || 'Facebook User').slice(0, 120),
      commentText: event.message.slice(0, 500),
      matchedRuleId: matched?.rule.id || '',
      matchedKeyword: matched?.matchedKeyword || '',
      usedAI,
      publicReplyStatus,
      publicReplyId,
      publicReplyError: publicReplyError.slice(0, 300),
      privateReplyStatus,
      privateReplyId,
      privateReplyError: privateReplyError.slice(0, 300),
      createdAt: fsTimestamp(nowIso),
    }
  ).catch(() => {
    // Non-fatal logging error
  });

  logCommentEvent({
    outcome: 'comment_processed',
    tenantId: resolvedPage.tenantId,
    pageId,
    commentId,
    matchedKeyword: matched?.matchedKeyword || undefined,
    usedAI,
    publicReplyStatus,
    privateReplyStatus,
    durationMs: Date.now() - startedMs,
  });
}
