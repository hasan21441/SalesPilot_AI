import {
  collection,
  getDocs,
  limit,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType, withFirestoreRetry } from '../lib/firebase';

export interface LiveMessengerConversation {
  conversationId: string;
  tenantId: string;
  pageId: string;
  customerPsid: string;
  customerName: string;
  customerProfilePic: string;
  phone: string;
  address: string;
  aiEnabled: boolean;
  pauseReason: '' | 'human_takeover' | 'manual_pause' | 'global_disabled' | 'insufficient_credits';
  humanTakeoverUntil: string;
  lastHumanReplyAt: string;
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

async function getBearerHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) throw new Error('অনুগ্রহ করে প্রথমে লগইন করুন।');
  const idToken = await user.getIdToken();
  return {
    Authorization: `Bearer ${idToken}`,
    'Content-Type': 'application/json',
  };
}

function toIsoString(val: unknown): string {
  if (typeof val === 'string') return val;
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return '';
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
    const d = docSnap.data();
    items.push({
      conversationId: String(d.conversationId || docSnap.id),
      tenantId: String(d.tenantId || tenantId),
      pageId: String(d.pageId || ''),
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
      lastMessageText: String(d.lastMessageText || ''),
      lastMessageSender:
        d.lastMessageSender === 'ai' || d.lastMessageSender === 'human'
          ? d.lastMessageSender
          : 'customer',
      lastMessageAt: toIsoString(d.lastMessageAt),
      unreadCount: Math.max(0, Number(d.unreadCount) || 0),
    });
  });
    items.sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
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
    const d = docSnap.data();
    items.push({
      messageId: String(d.messageId || docSnap.id),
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
    });
  });
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchMessengerHealth(): Promise<MessengerWebhookHealth> {
  const headers = await getBearerHeaders();
  const resp = await fetch('/api/messenger/health', { headers });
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
  const headers = await getBearerHeaders();
  const resp = await fetch('/api/messenger/send-reply', {
    method: 'POST',
    headers,
    body: JSON.stringify({ conversationId, text }),
  });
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
  const headers = await getBearerHeaders();
  const resp = await fetch('/api/messenger/toggle-ai', {
    method: 'POST',
    headers,
    body: JSON.stringify({ conversationId, aiEnabled }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.ok) {
    throw new Error(data.error || 'AI স্ট্যাটাস আপডেট করা যায়নি।');
  }
  return data;
}
