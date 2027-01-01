import fs from 'node:fs';
import path from 'node:path';
import { getMetaGraphApiVersion } from './metaOAuth.ts';
import {
  claimWebhookEventId,
  getAdminContext,
  type ServerFirestoreContext,
} from './firestoreAdmin.ts';
import {
  getDecryptedPageTokenWithFirestore,
  updatePageValidationRecordWithFirestore,
} from './metaTokenVault.ts';

function getGraphApiBaseUrl(): string {
  return `https://graph.facebook.com/${getMetaGraphApiVersion()}`;
}

/**
 * Separate Facebook Messenger Platform sending service.
 * Strictly server-side: Page Access Tokens are decrypted just-in-time from the
 * Phase 4 AES-256-GCM vault and are NEVER returned or logged.
 */

const SENT_IDS_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_SENT_IDS = 5000;

interface SentIdEntry {
  mid: string;
  source: 'ai' | 'human_dashboard';
  pageId: string;
  tenantId: string;
  createdAtMs: number;
}

const g = globalThis as unknown as {
  __spSentMessengerIds?: Map<string, SentIdEntry>;
};

function getSentIdMap(): Map<string, SentIdEntry> {
  if (!g.__spSentMessengerIds) {
    g.__spSentMessengerIds = new Map();
    hydrateSentIdsFromDisk(g.__spSentMessengerIds);
  }
  return g.__spSentMessengerIds;
}

function getSentIdsPath(): string {
  const configured = (process.env['META_SENT_IDS_STORE_PATH'] || '').trim();
  if (configured) return path.resolve(configured);
  return path.resolve(process.cwd(), '.data', 'sent-message-ids.json');
}

function hydrateSentIdsFromDisk(map: Map<string, SentIdEntry>): void {
  try {
    const filePath = getSentIdsPath();
    if (!fs.existsSync(filePath)) return;
    const raw = fs.readFileSync(filePath, 'utf8');
    const entries = JSON.parse(raw) as SentIdEntry[];
    const cutoff = Date.now() - SENT_IDS_TTL_MS;
    for (const item of entries) {
      if (item && typeof item.mid === 'string' && item.createdAtMs > cutoff) {
        map.set(item.mid, item);
      }
    }
  } catch {
    // Best-effort hydration only
  }
}

function persistSentIdsToDisk(map: Map<string, SentIdEntry>): void {
  try {
    const filePath = getSentIdsPath();
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    const cutoff = Date.now() - SENT_IDS_TTL_MS;
    const list: SentIdEntry[] = [];
    for (const [k, v] of map.entries()) {
      if (v.createdAtMs <= cutoff) {
        map.delete(k);
      } else {
        list.push(v);
      }
    }
    const trimmed = list.slice(-MAX_SENT_IDS);
    fs.writeFileSync(filePath, JSON.stringify(trimmed), { encoding: 'utf8', mode: 0o600 });
  } catch {
    // Non-fatal
  }
}

export function recordApiSentMessageId(
  mid: string,
  pageId: string,
  tenantId: string,
  source: 'ai' | 'human_dashboard'
): void {
  if (!mid) return;
  const map = getSentIdMap();
  if (map.size >= MAX_SENT_IDS) {
    const oldest = map.keys().next().value;
    if (oldest) map.delete(oldest);
  }
  map.set(mid, {
    mid,
    source,
    pageId,
    tenantId,
    createdAtMs: Date.now(),
  });
  persistSentIdsToDisk(map);
}

/**
 * Checks whether an incoming Meta `message.is_echo` event originated from our own
 * API (AI reply or dashboard manual reply) rather than a Page admin typing directly
 * inside Facebook Messenger / Meta Business Suite.
 */
export function lookupApiSentMessage(mid: string): SentIdEntry | null {
  if (!mid) return null;
  const map = getSentIdMap();
  const entry = map.get(mid);
  if (!entry) return null;
  if (Date.now() - entry.createdAtMs > SENT_IDS_TTL_MS) {
    map.delete(mid);
    return null;
  }
  return entry;
}

export interface SendMessengerReplyInput {
  tenantId: string;
  pageId: string;
  recipientPsid: string;
  text: string;
  source: 'ai' | 'human_dashboard';
  firestoreCtx?: ServerFirestoreContext | null;
}

export interface SendMessengerReplyResult {
  ok: boolean;
  messageId: string;
  errorCode: string;
  errorMessage: string;
  tokenInvalid?: boolean;
}

function isRetryableMetaError(httpStatus: number, metaCode?: number): boolean {
  if (httpStatus >= 500) return true;
  if (metaCode === 4 || metaCode === 17 || metaCode === 32 || metaCode === 613 || metaCode === 2) {
    return true;
  }
  return false;
}

function mapMetaSendErrorMessage(metaCode?: number, metaSubcode?: number): string {
  if (metaCode === 190) {
    return 'Facebook Page টোকেনের মেয়াদ শেষ বা বাতিল হয়ে গেছে। পুনরায় পেজ সংযোগ করুন।';
  }
  if (metaCode === 10 || metaSubcode === 2018278) {
    return 'Meta-র ২৪ ঘণ্টার মেসেজিং উইন্ডো শেষ হয়ে গেছে, তাই এই মুহূর্তে মেসেজ পাঠানো যাচ্ছে না।';
  }
  if (metaCode === 4 || metaCode === 17 || metaCode === 32 || metaCode === 613) {
    return 'Meta API রেট লিমিট পৌঁছেছে। কিছুক্ষণ পর আবার চেষ্টা করুন।';
  }
  if (metaCode === 200 || metaCode === 230) {
    return 'এই পেজে Messenger রিপ্লাই পাঠানোর অনুমতি (pages_messaging) নেই।';
  }
  return 'Facebook Messenger-এ মেসেজ পাঠানো যায়নি। পেজ সংযোগ ও অনুমতি যাচাই করুন।';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function sendMessengerTextMessage(
  input: SendMessengerReplyInput
): Promise<SendMessengerReplyResult> {
  const cleanText = input.text.trim().slice(0, 1950); // Messenger text limit is 2000 chars
  if (!cleanText) {
    return {
      ok: false,
      messageId: '',
      errorCode: 'EMPTY_MESSAGE',
      errorMessage: 'খালি মেসেজ পাঠানো যাবে না।',
    };
  }

  const adminCtx = input.firestoreCtx ?? (await getAdminContext().catch(() => null));
  let pageAccessToken: string | null = null;
  try {
    pageAccessToken = await getDecryptedPageTokenWithFirestore(
      input.tenantId,
      input.pageId,
      adminCtx
    );
  } catch {
    return {
      ok: false,
      messageId: '',
      errorCode: 'TOKEN_DECRYPT_FAILED',
      errorMessage: 'পেজ সংযোগ যাচাই করা যায়নি। অনুগ্রহ করে পেজটি পুনরায় সংযোগ করুন বা অ্যাডমিনের সাথে যোগাযোগ করুন।',
    };
  }

  if (!pageAccessToken) {
    return {
      ok: false,
      messageId: '',
      errorCode: 'PAGE_TOKEN_MISSING',
      errorMessage: 'এই Facebook Page-এর জন্য সংরক্ষিত অ্যাক্সেস টোকেন পাওয়া যায়নি। পেজটি পুনরায় সংযোগ করুন।',
      tokenInvalid: true,
    };
  }

  const endpoint = `${getGraphApiBaseUrl()}/${encodeURIComponent(input.pageId)}/messages`;
  const payload = {
    recipient: { id: input.recipientPsid },
    messaging_type: 'RESPONSE',
    message: { text: cleanText },
  };

  let lastCode = 'META_SEND_FAILED';
  let lastMessage = 'Facebook Messenger-এ মেসেজ পাঠানো যায়নি।';

  for (let attempt = 0; attempt <= 2; attempt++) {
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${pageAccessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      const data = (await resp.json().catch(() => ({}))) as {
        message_id?: string;
        error?: { code?: number; error_subcode?: number; message?: string };
      };

      if (resp.ok && data.message_id) {
        recordApiSentMessageId(data.message_id, input.pageId, input.tenantId, input.source);
        if (adminCtx) {
          await claimWebhookEventId(
            adminCtx,
            input.tenantId,
            `sent_${data.message_id}`,
            `sent_${input.source}`
          ).catch(() => {});
        }
        return {
          ok: true,
          messageId: data.message_id,
          errorCode: '',
          errorMessage: '',
        };
      }

      const metaCode = data.error?.code;
      const metaSubcode = data.error?.error_subcode;
      lastCode = metaCode ? `META_${metaCode}` : `HTTP_${resp.status}`;
      lastMessage = mapMetaSendErrorMessage(metaCode, metaSubcode);

      if (metaCode === 190) {
        await updatePageValidationRecordWithFirestore(
          input.tenantId,
          input.pageId,
          {
            connectionStatus: metaSubcode === 463 ? 'Token Expired' : 'Reauthorization Required',
            lastTokenValidationAt: new Date().toISOString(),
            aiAgentEnabled: false,
          },
          adminCtx
        ).catch(() => {});
        return {
          ok: false,
          messageId: '',
          errorCode: lastCode,
          errorMessage: lastMessage,
          tokenInvalid: true,
        };
      }

      if (attempt < 2 && isRetryableMetaError(resp.status, metaCode)) {
        await sleep(350 * (attempt + 1));
        continue;
      }

      return {
        ok: false,
        messageId: '',
        errorCode: lastCode,
        errorMessage: lastMessage,
      };
    } catch {
      lastCode = 'NETWORK_ERROR';
      lastMessage = 'Meta Graph API-এর সাথে সংযোগে সমস্যা হয়েছে।';
      if (attempt < 2) {
        await sleep(350 * (attempt + 1));
        continue;
      }
    }
  }

  return {
    ok: false,
    messageId: '',
    errorCode: lastCode,
    errorMessage: lastMessage,
  };
}

export async function fetchMessengerCustomerProfile(
  tenantId: string,
  pageId: string,
  psid: string,
  ctx?: ServerFirestoreContext | null
): Promise<{ name: string; profilePic: string }> {
  try {
    const token = await getDecryptedPageTokenWithFirestore(tenantId, pageId, ctx);
    if (!token) return { name: '', profilePic: '' };
    const url = `${getGraphApiBaseUrl()}/${encodeURIComponent(psid)}?fields=name,first_name,last_name,profile_pic`;
    const resp = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!resp.ok) return { name: '', profilePic: '' };
    const data = (await resp.json()) as {
      name?: string;
      first_name?: string;
      last_name?: string;
      profile_pic?: string;
    };
    const combined =
      data.name?.trim() || `${data.first_name || ''} ${data.last_name || ''}`.trim();
    return {
      name: combined.slice(0, 140),
      profilePic: typeof data.profile_pic === 'string' ? data.profile_pic.slice(0, 800) : '',
    };
  } catch {
    return { name: '', profilePic: '' };
  }
}
