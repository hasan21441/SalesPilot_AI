import { type User } from 'firebase/auth';
import { collection, getDocs, limit, onSnapshot, query, where } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, withFirestoreRetry } from '../lib/firebase';
import { fetchWithFirebaseAuth } from '../lib/authedFetch';
import type {
  ConnectedFacebookPage,
  ConnectedInstagramAccount,
  FacebookConnectionStatus,
  InstagramAvailableAccountsResponse,
  InstagramWebhookStatus,
  MetaAvailablePagesResponse,
  MetaConfigStatus,
  PageAISettings,
  PageWebhookStatus,
} from '../types/meta';



function toIsoString(val: unknown): string {
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return '';
}

function normalizeStatus(val: unknown): FacebookConnectionStatus {
  const allowed: FacebookConnectionStatus[] = [
    'Connected',
    'Token Expired',
    'Reauthorization Required',
    'Permission Missing',
    'Disconnected',
  ];
  return typeof val === 'string' && allowed.includes(val as FacebookConnectionStatus)
    ? (val as FacebookConnectionStatus)
    : 'Reauthorization Required';
}

export async function fetchMetaConfigStatus(user: User): Promise<MetaConfigStatus> {
  const resp = await fetchWithFirebaseAuth(
    '/api/meta/config-status',
    {
      method: 'GET',
      credentials: 'include',
    },
    { user }
  );
  const data = (await resp.json()) as MetaConfigStatus & { error?: string };
  if (!resp.ok) {
    throw new Error(data.error || 'Meta কনফিগারেশন স্ট্যাটাস লোড করা যায়নি।');
  }
  return data;
}

export async function startMetaOAuthFlow(user: User): Promise<string> {
  const resp = await fetchWithFirebaseAuth(
    '/api/meta/oauth/start',
    {
      method: 'GET',
      credentials: 'include',
    },
    { user }
  );
  const data = (await resp.json()) as { url?: string; error?: string };
  if (!resp.ok || !data.url) {
    throw new Error(data.error || 'Facebook OAuth শুরু করা যায়নি।');
  }
  return data.url;
}

export async function fetchAvailableMetaPages(user: User): Promise<MetaAvailablePagesResponse> {
  const resp = await fetchWithFirebaseAuth(
    '/api/meta/pages',
    {
      method: 'GET',
      credentials: 'include',
    },
    { user }
  );
  const data = (await resp.json()) as MetaAvailablePagesResponse & { error?: string };
  if (!resp.ok) {
    throw new Error(data.error || 'পাওয়া Facebook পেজগুলো লোড করা যায়নি।');
  }
  return data;
}

export async function connectSelectedMetaPages(
  user: User,
  pageIds: string[]
): Promise<{
  ok: boolean;
  connected: ConnectedFacebookPage[];
  errors: Array<{ pageId: string; error: string }>;
  warnings?: Array<{ pageId: string; code: string; message: string }>;
}> {
  const resp = await fetchWithFirebaseAuth(
    '/api/meta/pages/connect',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ pageIds }),
    },
    { user }
  );
  const data = (await resp.json()) as {
    ok?: boolean;
    connected?: ConnectedFacebookPage[];
    errors?: Array<{ pageId: string; error: string }>;
    warnings?: Array<{ pageId: string; code: string; message: string }>;
    error?: string;
  };
  if (!resp.ok && (!data.connected || data.connected.length === 0)) {
    throw new Error(data.error || data.errors?.[0]?.error || 'Facebook পেজ সংযোগ ব্যর্থ হয়েছে।');
  }
  return {
    ok: Boolean(data.ok),
    connected: Array.isArray(data.connected) ? data.connected : [],
    errors: Array.isArray(data.errors) ? data.errors : [],
    warnings: Array.isArray(data.warnings) ? data.warnings : [],
  };
}

export async function fetchMetaPagesStatusFromServer(
  user: User
): Promise<{ pages: ConnectedFacebookPage[]; config: MetaConfigStatus; syncedAt: string }> {
  const resp = await fetchWithFirebaseAuth(
    '/api/meta/pages/status',
    {
      method: 'GET',
      credentials: 'include',
    },
    { user }
  );
  const data = (await resp.json()) as {
    pages?: ConnectedFacebookPage[];
    config?: MetaConfigStatus;
    syncedAt?: string;
    error?: string;
  };
  if (!resp.ok || !data.config) {
    throw new Error(data.error || 'সংযুক্ত Facebook পেজের তথ্য লোড করা যায়নি।');
  }
  return {
    pages: Array.isArray(data.pages) ? data.pages : [],
    config: data.config,
    syncedAt: typeof data.syncedAt === 'string' && data.syncedAt ? data.syncedAt : new Date().toISOString(),
  };
}

export async function validateMetaPageToken(
  user: User,
  pageId: string
): Promise<{
  ok: boolean;
  message: string;
  page: ConnectedFacebookPage | null;
  webhookStatus?: PageWebhookStatus | null;
}> {
  const resp = await fetchWithFirebaseAuth(
    '/api/meta/pages/validate-token',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ pageId }),
    },
    { user }
  );
  const data = (await resp.json()) as {
    ok?: boolean;
    message?: string;
    page?: ConnectedFacebookPage | null;
    webhookStatus?: PageWebhookStatus | null;
    error?: string;
  };
  if (!resp.ok && !data.page) {
    throw new Error(data.error || 'টোকেন যাচাই করা যায়নি।');
  }
  return {
    ok: Boolean(data.ok),
    message: data.message || data.error || '',
    page: data.page || null,
    webhookStatus: data.webhookStatus || null,
  };
}

export async function disconnectMetaPage(
  user: User,
  pageId: string
): Promise<{
  ok: boolean;
  message: string;
  page: ConnectedFacebookPage | null;
  webhookUnsubscribed: boolean;
  webhookUnsubscribeError?: string;
}> {
  const resp = await fetchWithFirebaseAuth(
    '/api/meta/pages/disconnect',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ pageId }),
    },
    { user }
  );
  const data = (await resp.json()) as {
    ok?: boolean;
    message?: string;
    page?: ConnectedFacebookPage | null;
    webhookUnsubscribed?: boolean;
    webhookUnsubscribeError?: string;
    error?: string;
  };
  if (!resp.ok) {
    throw new Error(data.error || 'পেজ ডিসকানেক্ট করা যায়নি।');
  }
  return {
    ok: Boolean(data.ok),
    message: data.message || 'পেজ ডিসকানেক্ট করা হয়েছে।',
    page: data.page || null,
    webhookUnsubscribed: Boolean(data.webhookUnsubscribed),
    webhookUnsubscribeError: data.webhookUnsubscribeError || '',
  };
}

/**
 * Reads non-secret connected Facebook Page metadata directly from Firestore
 * `tenants/{tenantId}/facebookPages` scoped strictly to the tenant owner.
 */
export async function listConnectedFacebookPagesFromFirestore(
  tenantId: string
): Promise<ConnectedFacebookPage[]> {
  const safeTenantId = tenantId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  const path = `tenants/${safeTenantId}/facebookPages`;
  try {
    const q = query(
      collection(db, 'tenants', safeTenantId, 'facebookPages'),
      where('ownerId', '==', safeTenantId),
      limit(50)
    );
    const snap = await withFirestoreRetry(() => getDocs(q));
    const list: ConnectedFacebookPage[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      const connectionStatus = normalizeStatus(d.connectionStatus);
      list.push({
        pageId: String(d.pageId || docSnap.id),
        pageName: String(d.pageName || 'Facebook Page'),
        pagePicture: String(d.pagePicture || ''),
        pageCategory: String(d.pageCategory || 'Facebook Page'),
        tenantId: String(d.tenantId || safeTenantId),
        connectedBy: String(d.connectedBy || ''),
        connectionStatus,
        grantedPermissions: Array.isArray(d.grantedPermissions)
          ? d.grantedPermissions.map(String)
          : [],
        pageTasks: Array.isArray(d.pageTasks) ? d.pageTasks.map(String) : [],
        tokenSecretReference: String(d.tokenSecretReference || ''),
        tokenExpiresAt: String(d.tokenExpiresAt || 'unknown'),
        lastTokenValidationAt: String(d.lastTokenValidationAt || ''),
        aiAgentEnabled:
          connectionStatus === 'Connected' ? Boolean(d.aiAgentEnabled) : false,
        connectedAt: toIsoString(d.connectedAt),
        updatedAt: toIsoString(d.updatedAt),
      });
    });
    return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

/**
 * Real-time Firestore listener for connected Facebook Pages scoped to the authenticated tenant.
 */
export function subscribeConnectedFacebookPages(
  tenantId: string,
  onPages: (pages: ConnectedFacebookPage[], syncedAt: string) => void,
  onError?: (err: unknown) => void
): () => void {
  const safeTenantId = tenantId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  const path = `tenants/${safeTenantId}/facebookPages`;
  const q = query(
    collection(db, 'tenants', safeTenantId, 'facebookPages'),
    where('ownerId', '==', safeTenantId),
    limit(50)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: ConnectedFacebookPage[] = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data();
        const connectionStatus = normalizeStatus(d.connectionStatus);
        list.push({
          pageId: String(d.pageId || docSnap.id),
          pageName: String(d.pageName || 'Facebook Page'),
          pagePicture: String(d.pagePicture || ''),
          pageCategory: String(d.pageCategory || 'Facebook Page'),
          tenantId: String(d.tenantId || safeTenantId),
          connectedBy: String(d.connectedBy || ''),
          connectionStatus,
          grantedPermissions: Array.isArray(d.grantedPermissions)
            ? d.grantedPermissions.map(String)
            : [],
          pageTasks: Array.isArray(d.pageTasks) ? d.pageTasks.map(String) : [],
          tokenSecretReference: String(d.tokenSecretReference || ''),
          tokenExpiresAt: String(d.tokenExpiresAt || 'unknown'),
          lastTokenValidationAt: String(d.lastTokenValidationAt || ''),
          aiAgentEnabled: connectionStatus === 'Connected' ? Boolean(d.aiAgentEnabled) : false,
          connectedAt: toIsoString(d.connectedAt),
          updatedAt: toIsoString(d.updatedAt),
        });
      });
      list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      onPages(list, new Date().toISOString());
    },
    (error) => {
      if (onError) onError(error);
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch {
        // Already surfaced via onError callback so listener does not crash React unmount
      }
    }
  );
}

export async function toggleMetaPageAI(
  user: User,
  pageId: string,
  aiEnabled: boolean
): Promise<{ ok: boolean; pageId: string; aiAgentEnabled: boolean; message: string }> {
  const resp = await fetchWithFirebaseAuth(
    `/api/meta/pages/${encodeURIComponent(pageId)}/ai-toggle`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ aiEnabled }),
    },
    { user }
  );
  const data = (await resp.json()) as {
    ok?: boolean;
    pageId?: string;
    aiAgentEnabled?: boolean;
    message?: string;
    error?: string;
  };
  if (!resp.ok) {
    throw new Error(data.error || 'পেজ AI স্ট্যাটাস পরিবর্তন করা যায়নি।');
  }
  return {
    ok: Boolean(data.ok),
    pageId: data.pageId || pageId,
    aiAgentEnabled: Boolean(data.aiAgentEnabled),
    message: data.message || '',
  };
}

export async function fetchMetaPageSettings(user: User, pageId: string): Promise<PageAISettings> {
  const resp = await fetchWithFirebaseAuth(
    `/api/meta/pages/${encodeURIComponent(pageId)}/settings`,
    {
      method: 'GET',
      credentials: 'include',
    },
    { user }
  );
  const data = (await resp.json()) as { ok?: boolean; settings?: PageAISettings; error?: string };
  if (!resp.ok || !data.settings) {
    throw new Error(data.error || 'পেজ AI সেটিংস লোড করা যায়নি।');
  }
  return data.settings;
}

export async function saveMetaPageSettings(
  user: User,
  pageId: string,
  settings: Partial<Omit<PageAISettings, 'pageId' | 'updatedAt'>>
): Promise<PageAISettings> {
  const resp = await fetchWithFirebaseAuth(
    `/api/meta/pages/${encodeURIComponent(pageId)}/settings`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(settings),
    },
    { user }
  );
  const data = (await resp.json()) as { ok?: boolean; settings?: PageAISettings; error?: string };
  if (!resp.ok || !data.settings) {
    throw new Error(data.error || 'পেজ AI সেটিংস সংরক্ষণ করা যায়নি।');
  }
  return data.settings;
}

export async function fetchMetaPageWebhookStatus(
  user: User,
  pageId: string
): Promise<PageWebhookStatus> {
  const resp = await fetchWithFirebaseAuth(
    `/api/meta/pages/${encodeURIComponent(pageId)}/webhook-status`,
    {
      method: 'GET',
      credentials: 'include',
    },
    { user }
  );
  const data = (await resp.json()) as Partial<PageWebhookStatus> & { error?: string };
  if (!resp.ok) {
    return {
      ok: false,
      pageId,
      subscribed: false,
      fields: [],
      appMatched: false,
      error: data.error || 'WEBHOOK_CHECK_FAILED',
      checkedAt: new Date().toISOString(),
    };
  }
  return {
    ok: Boolean(data.ok),
    pageId: data.pageId || pageId,
    subscribed: Boolean(data.subscribed),
    fields: Array.isArray(data.fields) ? data.fields.map(String) : [],
    appMatched: Boolean(data.appMatched),
    error: data.error || '',
    checkedAt: data.checkedAt || new Date().toISOString(),
  };
}

export async function subscribeMetaPageWebhook(
  user: User,
  pageId: string
): Promise<PageWebhookStatus> {
  const resp = await fetchWithFirebaseAuth(
    `/api/meta/pages/${encodeURIComponent(pageId)}/subscribe-webhook`,
    {
      method: 'POST',
      credentials: 'include',
    },
    { user }
  );
  const data = (await resp.json()) as Partial<PageWebhookStatus> & { error?: string };
  if (!resp.ok) {
    throw new Error(data.error || 'Webhook সাবস্ক্রাইব করা যায়নি।');
  }
  return {
    ok: Boolean(data.ok),
    pageId: data.pageId || pageId,
    subscribed: Boolean(data.subscribed),
    fields: Array.isArray(data.fields) ? data.fields.map(String) : [],
    appMatched: Boolean(data.appMatched),
    checkedAt: data.checkedAt || new Date().toISOString(),
    message: data.message || 'Webhook সফলভাবে সক্রিয় হয়েছে।',
  };
}

// ---------- Instagram Business Messaging Client APIs ----------

export async function startInstagramOAuthFlow(user: User): Promise<string> {
  const resp = await fetchWithFirebaseAuth(
    '/api/meta/instagram/oauth/start',
    {
      method: 'GET',
      credentials: 'include',
    },
    { user }
  );
  const data = (await resp.json()) as { url?: string; error?: string };
  if (!resp.ok || !data.url) {
    throw new Error(data.error || 'Instagram Business OAuth শুরু করা যায়নি।');
  }
  return data.url;
}

export async function fetchAvailableInstagramAccounts(
  user: User
): Promise<InstagramAvailableAccountsResponse> {
  const resp = await fetchWithFirebaseAuth(
    '/api/meta/instagram/candidates',
    {
      method: 'GET',
      credentials: 'include',
    },
    { user }
  );
  const data = (await resp.json()) as InstagramAvailableAccountsResponse & { error?: string };
  if (!resp.ok) {
    throw new Error(data.error || 'পাওয়া Instagram Business অ্যাকাউন্টগুলো লোড করা যায়নি।');
  }
  return data;
}

export async function connectSelectedInstagramAccounts(
  user: User,
  igUserIds: string[]
): Promise<{
  ok: boolean;
  connected: ConnectedInstagramAccount[];
  errors: Array<{ igUserId: string; error: string }>;
}> {
  const resp = await fetchWithFirebaseAuth(
    '/api/meta/instagram/connect',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ igUserIds }),
    },
    { user }
  );
  const data = (await resp.json()) as {
    ok?: boolean;
    connected?: ConnectedInstagramAccount[];
    errors?: Array<{ igUserId: string; error: string }>;
    error?: string;
  };
  if (!resp.ok && (!data.connected || data.connected.length === 0)) {
    throw new Error(
      data.error || data.errors?.[0]?.error || 'Instagram Business অ্যাকাউন্ট সংযোগ ব্যর্থ হয়েছে।'
    );
  }
  return {
    ok: Boolean(data.ok),
    connected: Array.isArray(data.connected) ? data.connected : [],
    errors: Array.isArray(data.errors) ? data.errors : [],
  };
}

export async function fetchInstagramAccountsStatus(
  user: User
): Promise<{ accounts: ConnectedInstagramAccount[]; config: MetaConfigStatus }> {
  const resp = await fetchWithFirebaseAuth(
    '/api/meta/instagram/status',
    {
      method: 'GET',
      credentials: 'include',
    },
    { user }
  );
  const data = (await resp.json()) as {
    accounts?: ConnectedInstagramAccount[];
    config?: MetaConfigStatus;
    error?: string;
  };
  if (!resp.ok || !data.config) {
    throw new Error(data.error || 'সংযুক্ত Instagram অ্যাকাউন্টের তথ্য লোড করা যায়নি।');
  }
  return {
    accounts: Array.isArray(data.accounts) ? data.accounts : [],
    config: data.config,
  };
}

export async function validateInstagramToken(
  user: User,
  igUserId: string
): Promise<{ ok: boolean; message: string; account: ConnectedInstagramAccount | null }> {
  const resp = await fetchWithFirebaseAuth(
    '/api/meta/instagram/validate-token',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ igUserId }),
    },
    { user }
  );
  const data = (await resp.json()) as {
    ok?: boolean;
    message?: string;
    account?: ConnectedInstagramAccount | null;
    error?: string;
  };
  if (!resp.ok && !data.account) {
    throw new Error(data.error || 'Instagram টোকেন যাচাই করা যায়নি।');
  }
  return {
    ok: Boolean(data.ok),
    message: data.message || data.error || '',
    account: data.account || null,
  };
}

export async function disconnectInstagramAccount(
  user: User,
  igUserId: string
): Promise<{ ok: boolean; message: string; account: ConnectedInstagramAccount | null }> {
  const resp = await fetchWithFirebaseAuth(
    '/api/meta/instagram/disconnect',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ igUserId }),
    },
    { user }
  );
  const data = (await resp.json()) as {
    ok?: boolean;
    message?: string;
    account?: ConnectedInstagramAccount | null;
    error?: string;
  };
  if (!resp.ok) {
    throw new Error(data.error || 'Instagram অ্যাকাউন্ট ডিসকানেক্ট করা যায়নি।');
  }
  return {
    ok: Boolean(data.ok),
    message: data.message || 'Instagram অ্যাকাউন্ট ডিসকানেক্ট করা হয়েছে।',
    account: data.account || null,
  };
}

export async function toggleInstagramAI(
  user: User,
  igUserId: string,
  aiEnabled: boolean
): Promise<{ ok: boolean; igUserId: string; aiAgentEnabled: boolean; message: string }> {
  const resp = await fetchWithFirebaseAuth(
    `/api/meta/instagram/${encodeURIComponent(igUserId)}/ai-toggle`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ aiEnabled }),
    },
    { user }
  );
  const data = (await resp.json()) as {
    ok?: boolean;
    igUserId?: string;
    aiAgentEnabled?: boolean;
    message?: string;
    error?: string;
  };
  if (!resp.ok) {
    throw new Error(data.error || 'Instagram AI স্ট্যাটাস পরিবর্তন করা যায়নি।');
  }
  return {
    ok: Boolean(data.ok),
    igUserId: data.igUserId || igUserId,
    aiAgentEnabled: Boolean(data.aiAgentEnabled),
    message: data.message || '',
  };
}

export async function fetchInstagramWebhookStatus(
  user: User,
  igUserId: string
): Promise<InstagramWebhookStatus> {
  const resp = await fetchWithFirebaseAuth(
    `/api/meta/instagram/${encodeURIComponent(igUserId)}/webhook-status`,
    {
      method: 'GET',
      credentials: 'include',
    },
    { user }
  );
  const data = (await resp.json()) as Partial<InstagramWebhookStatus> & { error?: string };
  if (!resp.ok) {
    return {
      ok: false,
      igUserId,
      linkedPageId: data.linkedPageId || '',
      subscribed: false,
      fields: [],
      appMatched: false,
      error: data.error || 'WEBHOOK_CHECK_FAILED',
      checkedAt: new Date().toISOString(),
    };
  }
  return {
    ok: Boolean(data.ok),
    igUserId: data.igUserId || igUserId,
    linkedPageId: data.linkedPageId || '',
    subscribed: Boolean(data.subscribed),
    fields: Array.isArray(data.fields) ? data.fields.map(String) : [],
    appMatched: Boolean(data.appMatched),
    error: data.error || '',
    checkedAt: data.checkedAt || new Date().toISOString(),
  };
}

export async function subscribeInstagramWebhook(
  user: User,
  igUserId: string
): Promise<InstagramWebhookStatus> {
  const resp = await fetchWithFirebaseAuth(
    `/api/meta/instagram/${encodeURIComponent(igUserId)}/subscribe-webhook`,
    {
      method: 'POST',
      credentials: 'include',
    },
    { user }
  );
  const data = (await resp.json()) as Partial<InstagramWebhookStatus> & { error?: string };
  if (!resp.ok) {
    throw new Error(data.error || 'Instagram Webhook সাবস্ক্রাইব করা যায়নি।');
  }
  return {
    ok: Boolean(data.ok),
    igUserId: data.igUserId || igUserId,
    linkedPageId: data.linkedPageId || '',
    subscribed: Boolean(data.subscribed),
    fields: Array.isArray(data.fields) ? data.fields.map(String) : [],
    appMatched: Boolean(data.appMatched),
    checkedAt: data.checkedAt || new Date().toISOString(),
    message: data.message || 'Instagram Webhook সফলভাবে সক্রিয় হয়েছে।',
  };
}


