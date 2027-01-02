import {
  collection,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, withFirestoreRetry } from '../lib/firebase';
import { fetchWithFirebaseAuth } from '../lib/authedFetch';

export interface LiveMessengerConversation {
  conversationId: string;
  tenantId: string;
  pageId: string;
  channel: 'facebook' | 'instagram';
  customerPsid: string;
  customerName: string;
  customerProfilePic: string;
  phone: string;
  address: string;
  aiEnabled: boolean;
  pauseReason: '' | 'human_takeover' | 'manual_pause' | 'global_disabled' | 'insufficient_credits';
  humanTakeoverUntil: string;
  lastHumanReplyAt: string;
  lastCustomerMessageAt?: string;
  lastMessageText: string;
  lastMessageSender: 'customer' | 'ai' | 'human';
  lastMessageAt: string;
  unreadCount: number;
}

export interface LiveMessengerMessage {
  messageId: string;
  conversationId: string;
  tenantId: string;
  senderType: 'customer' | 'ai' | 'human';
  text: string;
  aiGenerated: boolean;
  facebookMessageId: string;
  deliveryStatus: 'received' | 'sent' | 'failed' | 'pending';
  errorCode: string;
  orderCreatedId: string;
  timestamp: string;
}

export interface MessengerWebhookHealth {
  defaultAIProvider?: 'openai' | 'groq' | 'gemini';
  openaiConfigured?: boolean;
  groqConfigured?: boolean;
  geminiConfigured: boolean;
  metaVerifyTokenConfigured: boolean;
  metaAppSecretConfigured: boolean;
  adminFirestoreConfigured: boolean;
  webhookPath: string;
  webhookUrl: string;
}

const MESSENGER_LOGIN_MSG = 'অনুগ্রহ করে প্রথমে লগইন করুন।';

function toIsoString(val: unknown): string {
  if (typeof val === 'string') return val;
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return '';
}

function mapConversationDoc(
  docId: string,
  d: Record<string, unknown>,
  tenantId: string
): LiveMessengerConversation {
  return {
    conversationId: String(d.conversationId || docId),
    tenantId: String(d.tenantId || tenantId),
    pageId: String(d.pageId || ''),
    channel: d.channel === 'instagram' ? 'instagram' : 'facebook',
    customerPsid: String(d.customerPsid || ''),
    customerName: String(d.customerName || 'Facebook Customer'),
    customerProfilePic: String(d.customerProfilePic || ''),
    phone: String(d.phone || ''),
    address: String(d.address || ''),
    aiEnabled: d.aiEnabled !== false,
    pauseReason:
      d.pauseReason === 'human_takeover' ||
      d.pauseReason === 'manual_pause' ||
      d.pauseReason === 'global_disabled' ||
      d.pauseReason === 'insufficient_credits'
        ? d.pauseReason
        : '',
    humanTakeoverUntil: String(d.humanTakeoverUntil || ''),
    lastHumanReplyAt: String(d.lastHumanReplyAt || ''),
    lastCustomerMessageAt: toIsoString(d.lastCustomerMessageAt) || undefined,
    lastMessageText: String(d.lastMessageText || ''),
    lastMessageSender:
      d.lastMessageSender === 'ai' || d.lastMessageSender === 'human'
        ? d.lastMessageSender
        : 'customer',
    lastMessageAt: toIsoString(d.lastMessageAt),
    unreadCount: Math.max(0, Number(d.unreadCount) || 0),
  };
}

function mapMessageDoc(
  docId: string,
  d: Record<string, unknown>,
  conversationId: string,
  tenantId: string
): LiveMessengerMessage {
  return {
    messageId: String(d.messageId || docId),
    conversationId: String(d.conversationId || conversationId),
    tenantId: String(d.tenantId || tenantId),
    senderType:
      d.senderType === 'ai' || d.senderType === 'human' ? d.senderType : 'customer',
    text: String(d.text || ''),
    aiGenerated: Boolean(d.aiGenerated),
    facebookMessageId: String(d.facebookMessageId || ''),
    deliveryStatus:
      d.deliveryStatus === 'sent' ||
      d.deliveryStatus === 'failed' ||
      d.deliveryStatus === 'pending'
        ? d.deliveryStatus
        : 'received',
    errorCode: String(d.errorCode || ''),
    orderCreatedId: String(d.orderCreatedId || ''),
    timestamp: toIsoString(d.timestamp),
  };
}

export async function listLiveConversations(tenantId: string): Promise<LiveMessengerConversation[]> {
  const path = `tenants/${tenantId}/conversations`;
  try {
    const q = query(
      collection(db, 'tenants', tenantId, 'conversations'),
      where('ownerId', '==', tenantId),
      limit(60)
    );
    const snap = await withFirestoreRetry(() => getDocs(q));
    const items: LiveMessengerConversation[] = [];
    snap.forEach((docSnap) => {
      items.push(mapConversationDoc(docSnap.id, docSnap.data(), tenantId));
    });
    items.sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeLiveConversations(
  tenantId: string,
  onConversations: (conversations: LiveMessengerConversation[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const safeTenantId = tenantId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  const path = `tenants/${safeTenantId}/conversations`;
  const q = query(
    collection(db, 'tenants', safeTenantId, 'conversations'),
    where('ownerId', '==', safeTenantId),
    limit(60)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: LiveMessengerConversation[] = [];
      snap.forEach((docSnap) => {
        items.push(mapConversationDoc(docSnap.id, docSnap.data(), safeTenantId));
      });
      items.sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));
      onConversations(items);
    },
    (error) => {
      if (onError) onError(error);
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch {
        // Surfaced via onError callback
      }
    }
  );
}

export interface LivePageConversationStats {
  totalConversations: number;
  unreadCount: number;
  lastActivityAt: string;
}

/**
 * Real-time Firestore listener summarizing total conversations, unread count,
 * and last activity timestamp per Facebook Page / Instagram account.
 */
export function subscribeLivePageConversationStats(
  tenantId: string,
  onStats: (statsByPageId: Record<string, LivePageConversationStats>, syncedAt: string) => void,
  onError?: (err: unknown) => void
): () => void {
  const safeTenantId = tenantId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  const path = `tenants/${safeTenantId}/conversations`;
  const q = query(
    collection(db, 'tenants', safeTenantId, 'conversations'),
    where('ownerId', '==', safeTenantId),
    limit(150)
  );
  return onSnapshot(
    q,
    (snap) => {
      const stats: Record<string, LivePageConversationStats> = {};
      snap.forEach((docSnap) => {
        const d = docSnap.data();
        const pageId = String(d.pageId || '').trim();
        if (!pageId) return;
        const lastAt = toIsoString(d.lastMessageAt || d.updatedAt);
        const unread = Math.max(0, Number(d.unreadCount) || 0);
        const prev = stats[pageId] || { totalConversations: 0, unreadCount: 0, lastActivityAt: '' };
        stats[pageId] = {
          totalConversations: prev.totalConversations + 1,
          unreadCount: prev.unreadCount + unread,
          lastActivityAt:
            lastAt && (!prev.lastActivityAt || lastAt > prev.lastActivityAt)
              ? lastAt
              : prev.lastActivityAt,
        };
      });
      onStats(stats, new Date().toISOString());
    },
    (error) => {
      if (onError) onError(error);
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch {
        // Surfaced via onError callback
      }
    }
  );
}

export async function listLiveConversationMessages(
  tenantId: string,
  conversationId: string
): Promise<LiveMessengerMessage[]> {
  const path = `tenants/${tenantId}/conversations/${conversationId}/messages`;
  try {
    const q = query(
      collection(db, 'tenants', tenantId, 'conversations', conversationId, 'messages'),
      where('ownerId', '==', tenantId),
      orderBy('timestamp', 'asc'),
      limit(150)
    );
    const snap = await withFirestoreRetry(() => getDocs(q));
    const items: LiveMessengerMessage[] = [];
    snap.forEach((docSnap) => {
      items.push(mapMessageDoc(docSnap.id, docSnap.data(), conversationId, tenantId));
    });
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeLiveConversationMessages(
  tenantId: string,
  conversationId: string,
  onMessages: (messages: LiveMessengerMessage[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const safeTenantId = tenantId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  const safeConvId = conversationId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  const path = `tenants/${safeTenantId}/conversations/${safeConvId}/messages`;
  const q = query(
    collection(db, 'tenants', safeTenantId, 'conversations', safeConvId, 'messages'),
    where('ownerId', '==', safeTenantId),
    orderBy('timestamp', 'asc'),
    limit(150)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: LiveMessengerMessage[] = [];
      snap.forEach((docSnap) => {
        items.push(mapMessageDoc(docSnap.id, docSnap.data(), safeConvId, safeTenantId));
      });
      onMessages(items);
    },
    (error) => {
      if (onError) onError(error);
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch {
        // Surfaced via onError callback
      }
    }
  );
}

export async function fetchMessengerHealth(): Promise<MessengerWebhookHealth> {
  const resp = await fetchWithFirebaseAuth('/api/messenger/health', {}, { notSignedInMessage: MESSENGER_LOGIN_MSG });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.error || 'Webhook স্ট্যাটাস লোড করা যায়নি।');
  }
  return data as MessengerWebhookHealth;
}

export async function sendManualMessengerReply(
  conversationId: string,
  text: string
): Promise<{
  ok: boolean;
  message: LiveMessengerMessage;
  humanTakeoverUntil: string;
  aiEnabled: boolean;
}> {
  const resp = await fetchWithFirebaseAuth(
    '/api/messenger/send-reply',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId, text }),
    },
    { notSignedInMessage: MESSENGER_LOGIN_MSG }
  );
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.ok) {
    throw new Error(data.error || 'Facebook Messenger-এ মেসেজ পাঠানো যায়নি।');
  }
  return data;
}

export async function toggleConversationAI(
  conversationId: string,
  aiEnabled: boolean
): Promise<{ ok: boolean; aiEnabled: boolean; pauseReason: string }> {
  const resp = await fetchWithFirebaseAuth(
    '/api/messenger/toggle-ai',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId, aiEnabled }),
    },
    { notSignedInMessage: MESSENGER_LOGIN_MSG }
  );
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.ok) {
    throw new Error(data.error || 'AI স্ট্যাটাস আপডেট করা যায়নি।');
  }
  return data;
}

export async function markConversationRead(
  conversationId: string
): Promise<{ ok: boolean; conversationId: string; unreadCount: number }> {
  const resp = await fetchWithFirebaseAuth(
    '/api/messenger/mark-read',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId }),
    },
    { notSignedInMessage: MESSENGER_LOGIN_MSG }
  );
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.ok) {
    throw new Error(data.error || 'Unread স্ট্যাটাস আপডেট করা যায়নি।');
  }
  return data;
}
