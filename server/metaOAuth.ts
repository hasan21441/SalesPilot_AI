import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  constantTimeEqualHex,
  decryptSecret,
  encryptSecret,
  hmacSha256Hex,
  isEncryptionKeyConfigured,
  sha256Hex,
  type EncryptedSecretPayload,
} from './metaCrypto.ts';
import { getPlatformCredential } from './platformSecretsVault.ts';
import { getEncryptionKeyEnv, getRuntimeAppUrl, safeWriteFileAtomic } from './envConfig.ts';
import {
  fsDeleteDoc,
  fsGetDoc,
  fsPatchDoc,
  fsTimestamp,
  getAdminContext,
  sanitizeDocId,
  type ServerFirestoreContext,
} from './firestoreAdmin.ts';

export const META_STATE_COOKIE_NAME = 'meta_oauth_state_nonce';
export const META_CALLBACK_PATH = '/api/meta/oauth/callback';

export const REQUIRED_META_PERMISSIONS = [
  'public_profile',
  'pages_show_list',
  'pages_read_engagement',
  'pages_manage_metadata',
  'pages_messaging',
] as const;

export const REQUIRED_INSTAGRAM_PERMISSIONS = [
  'instagram_basic',
  'instagram_manage_messages',
  'pages_show_list',
  'pages_manage_metadata',
] as const;

export const REQUIRED_PAGE_TASKS = ['MANAGE', 'CREATE_CONTENT', 'MODERATE', 'MESSAGING'];

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 1000;
const SELECTION_TTL_MS = 15 * 60 * 1000; // 15 minutes
const MAX_PENDING_SELECTIONS = 500;

export type MetaOAuthChannel = 'facebook' | 'instagram';

export interface PendingOAuthState {
  nonceHash: string;
  hmac: string;
  uid: string;
  tenantId: string;
  email: string;
  channel: MetaOAuthChannel;
  expiresAt: number;
}

export interface PendingMetaPageCandidate {
  pageId: string;
  pageName: string;
  pagePicture: string;
  pageCategory: string;
  pageTasks: string[];
  accessToken: string; // STRICTLY SERVER-ONLY — never serialized to browser
  grantedPermissions: string[];
  declinedPermissions: string[];
}

export interface PendingInstagramAccountCandidate {
  igUserId: string;
  igUsername: string;
  igName: string;
  igProfilePic: string;
  followersCount: number;
  linkedPageId: string;
  linkedPageName: string;
  accessToken: string; // STRICTLY SERVER-ONLY — never serialized to browser
  grantedPermissions: string[];
  declinedPermissions: string[];
  hasMessagingPermission: boolean;
}

export interface PendingSelectionBundle {
  uid: string;
  tenantId: string;
  grantedPermissions: string[];
  declinedPermissions: string[];
  missingPermissions: string[];
  pages: PendingMetaPageCandidate[];
  createdAt: number;
  expiresAt: number;
}

export interface PendingInstagramSelectionBundle {
  uid: string;
  tenantId: string;
  grantedPermissions: string[];
  declinedPermissions: string[];
  missingPermissions: string[];
  accounts: PendingInstagramAccountCandidate[];
  createdAt: number;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __metaOAuthPendingStates?: Map<string, PendingOAuthState>;
  __metaPendingSelections?: Map<string, PendingSelectionBundle>;
  __metaPendingIgSelections?: Map<string, PendingInstagramSelectionBundle>;
  __metaFallbackStateSecret?: string;
};

const pendingStates = (globalStore.__metaOAuthPendingStates ??= new Map());
const pendingSelections = (globalStore.__metaPendingSelections ??= new Map());
const pendingIgSelections = (globalStore.__metaPendingIgSelections ??= new Map());

function getStateSecret(): string {
  const configured = getPlatformCredential('META_OAUTH_STATE_SECRET');
  if (configured.length >= 16) return configured;
  const encKey = getEncryptionKeyEnv();
  if (encKey.length >= 16) {
    return sha256Hex(`meta_oauth_state:${encKey}`);
  }
  const appSecret = getPlatformCredential('META_APP_SECRET');
  if (appSecret.length >= 16) {
    return sha256Hex(`meta_oauth_state:${appSecret}`);
  }
  if (!globalStore.__metaFallbackStateSecret) {
    globalStore.__metaFallbackStateSecret = crypto.randomBytes(32).toString('hex');
  }
  return globalStore.__metaFallbackStateSecret;
}

export function getAppUrl(): string {
  return getRuntimeAppUrl();
}

export function getExpectedOrigin(): string {
  try {
    return new URL(getAppUrl()).origin;
  } catch {
    return 'http://localhost:3000';
  }
}

export function getMetaGraphApiVersion(): string {
  const raw = getPlatformCredential('META_GRAPH_API_VERSION') || 'v22.0';
  return /^v\d{1,2}\.\d$/.test(raw) ? raw : 'v22.0';
}

export function getMetaRedirectUri(): string {
  const custom = getPlatformCredential('META_REDIRECT_URI');
  if (custom) {
    try {
      const parsed = new URL(custom);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return custom;
      }
    } catch {
      // Fall back to APP_URL derived callback URI
    }
  }
  return `${getAppUrl()}${META_CALLBACK_PATH}`;
}

export function getMetaConfigStatus() {
  const appId = getPlatformCredential('META_APP_ID');
  const appSecret = getPlatformCredential('META_APP_SECRET');
  const encryptionReady = isEncryptionKeyConfigured();
  const missing: string[] = [];
  if (!appId) missing.push('META_APP_ID');
  if (!appSecret) missing.push('META_APP_SECRET');
  if (!encryptionReady) missing.push('TOKEN_ENCRYPTION_KEY');

  return {
    configured: Boolean(appId && appSecret),
    encryptionReady,
    readyToConnect: Boolean(appId && appSecret && encryptionReady),
    graphApiVersion: getMetaGraphApiVersion(),
    redirectUri: getMetaRedirectUri(),
    requiredPermissions: [...REQUIRED_META_PERMISSIONS],
    missingEnvVars: missing,
  };
}

export function getMetaAppCredentials(): { appId: string; appSecret: string } | null {
  const appId = getPlatformCredential('META_APP_ID');
  const appSecret = getPlatformCredential('META_APP_SECRET');
  if (!appId || !appSecret) return null;
  return { appId, appSecret };
}

const consumedStateHashes = new Map<string, number>();

export function createMetaOAuthState(user: {
  uid: string;
  tenantId: string;
  email: string;
  channel?: MetaOAuthChannel;
}): { state: string; nonce: string } {
  const channel: MetaOAuthChannel = user.channel === 'instagram' ? 'instagram' : 'facebook';
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  for (const [k, exp] of consumedStateHashes.entries()) {
    if (exp <= now) consumedStateHashes.delete(k);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingStates.keys().next().value;
    if (!oldest) break;
    pendingStates.delete(oldest);
  }

  const nonce = crypto.randomBytes(32).toString('hex');
  const nonceHash = sha256Hex(nonce);
  const expiresAt = now + STATE_TTL_MS;
  const payloadObj = {
    jti: crypto.randomBytes(16).toString('hex'),
    nh: nonceHash,
    uid: user.uid,
    tid: user.tenantId,
    em: user.email,
    ch: channel,
    exp: expiresAt,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = hmacSha256Hex(payloadB64, getStateSecret());
  const state = `${payloadB64}.${sig}`;

  pendingStates.set(state, {
    nonceHash,
    hmac: sig,
    uid: user.uid,
    tenantId: user.tenantId,
    email: user.email,
    channel,
    expiresAt,
  });

  return { state, nonce };
}

export function consumeMetaOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): { uid: string; tenantId: string; email: string; channel: MetaOAuthChannel } | null {
  if (!incomingState || !cookieNonce) return null;
  const now = Date.now();
  const actualNonceHash = sha256Hex(cookieNonce);

  // Fast path: single-use check against warm instance cache
  const entry = pendingStates.get(incomingState);
  if (entry) {
    pendingStates.delete(incomingState);
    consumedStateHashes.set(sha256Hex(incomingState), entry.expiresAt);
    if (entry.expiresAt <= now) return null;
    if (!constantTimeEqualHex(entry.nonceHash, actualNonceHash)) return null;
    return {
      uid: entry.uid,
      tenantId: entry.tenantId,
      email: entry.email,
      channel: entry.channel === 'instagram' ? 'instagram' : 'facebook',
    };
  }

  // Stateless HMAC verification path (handles Vercel multi-instance OAuth redirects safely)
  const stateHash = sha256Hex(incomingState);
  if (consumedStateHashes.has(stateHash)) return null;
  const dotIdx = incomingState.indexOf('.');
  if (dotIdx <= 0 || dotIdx === incomingState.length - 1) return null;
  const payloadB64 = incomingState.slice(0, dotIdx);
  const sigHex = incomingState.slice(dotIdx + 1);
  if (!/^[0-9a-f]{64}$/.test(sigHex)) return null;

  const expectedSig = hmacSha256Hex(payloadB64, getStateSecret());
  if (!constantTimeEqualHex(sigHex, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      nh?: string;
      uid?: string;
      tid?: string;
      em?: string;
      ch?: string;
      exp?: number;
    };
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp <= now) return null;
    if (!parsed.nh || !parsed.uid || !parsed.tid) return null;
    if (!constantTimeEqualHex(parsed.nh, actualNonceHash)) return null;
    consumedStateHashes.set(stateHash, parsed.exp);
    return {
      uid: parsed.uid,
      tenantId: parsed.tid,
      email: parsed.em || '',
      channel: parsed.ch === 'instagram' ? 'instagram' : 'facebook',
    };
  } catch {
    return null;
  }
}

export function buildMetaAuthorizeUrl(
  state: string,
  channel: MetaOAuthChannel = 'facebook'
): string | null {
  const creds = getMetaAppCredentials();
  if (!creds) return null;
  const version = getMetaGraphApiVersion();
  const scopes =
    channel === 'instagram'
      ? Array.from(
          new Set([
            'public_profile',
            'pages_show_list',
            'pages_read_engagement',
            'pages_manage_metadata',
            ...REQUIRED_INSTAGRAM_PERMISSIONS,
          ])
        )
      : [...REQUIRED_META_PERMISSIONS];
  const params = new URLSearchParams({
    client_id: creds.appId,
    redirect_uri: getMetaRedirectUri(),
    response_type: 'code',
    scope: scopes.join(','),
    state,
    auth_type: 'rerequest',
  });
  return `https://www.facebook.com/${version}/dialog/oauth?${params.toString()}`;
}

export function savePendingSelection(bundle: Omit<PendingSelectionBundle, 'createdAt' | 'expiresAt'>): void {
  const now = Date.now();
  for (const [key, entry] of pendingSelections.entries()) {
    if (entry.expiresAt <= now) pendingSelections.delete(key);
  }
  while (pendingSelections.size >= MAX_PENDING_SELECTIONS) {
    const oldest = pendingSelections.keys().next().value;
    if (!oldest) break;
    pendingSelections.delete(oldest);
  }
  pendingSelections.set(`${bundle.tenantId}:${bundle.uid}`, {
    ...bundle,
    createdAt: now,
    expiresAt: now + SELECTION_TTL_MS,
  });
}

export function getPendingSelection(tenantId: string, uid: string): PendingSelectionBundle | null {
  const key = `${tenantId}:${uid}`;
  const entry = pendingSelections.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    pendingSelections.delete(key);
    return null;
  }
  return entry;
}

export function clearPendingSelection(tenantId: string, uid: string): void {
  pendingSelections.delete(`${tenantId}:${uid}`);
}

/**
 * Persistent, multi-instance safe pending selection storage.
 * Encrypts sensitive Page Access Tokens with AES-256-GCM before saving to Firestore
 * (`metaPendingOAuth/{tenantId}_{uid}`) and local `.data/pending-meta-oauth.json` fallback.
 * Strictly server-only — zero tokens exposed to clients.
 */
function getPendingSelectionDiskPath(): string {
  return path.resolve(process.cwd(), '.data', 'pending-meta-oauth.json');
}

interface StoredPendingDiskFile {
  [key: string]: {
    bundle: Omit<PendingSelectionBundle, 'pages'> & {
      pages: Array<Omit<PendingMetaPageCandidate, 'accessToken'> & { encryptedToken: EncryptedSecretPayload }>;
    };
  };
}

function readPendingDisk(): StoredPendingDiskFile {
  try {
    const p = getPendingSelectionDiskPath();
    if (fs.existsSync(p)) {
      return JSON.parse(fs.readFileSync(p, 'utf8')) as StoredPendingDiskFile;
    }
  } catch {
    // Disk read fallback
  }
  return {};
}

function writePendingDisk(data: StoredPendingDiskFile): void {
  try {
    safeWriteFileAtomic(getPendingSelectionDiskPath(), JSON.stringify(data, null, 2));
  } catch {
    // Non-fatal disk write
  }
}

export async function savePendingSelectionWithPersistence(
  bundle: Omit<PendingSelectionBundle, 'createdAt' | 'expiresAt'>,
  ctx?: ServerFirestoreContext | null
): Promise<void> {
  savePendingSelection(bundle);

  const now = Date.now();
  const expiresAt = now + SELECTION_TTL_MS;
  const safeDocId = `${sanitizeDocId(bundle.tenantId)}_${sanitizeDocId(bundle.uid)}`;
  const diskKey = `${bundle.tenantId}:${bundle.uid}`;

  try {
    const encryptedPages = bundle.pages.map((p) => ({
      pageId: p.pageId,
      pageName: p.pageName,
      pagePicture: p.pagePicture,
      pageCategory: p.pageCategory,
      pageTasks: p.pageTasks,
      encryptedToken: encryptSecret(p.accessToken),
      grantedPermissions: p.grantedPermissions,
      declinedPermissions: p.declinedPermissions,
    }));

    const encryptedBundle = {
      uid: bundle.uid,
      tenantId: bundle.tenantId,
      grantedPermissions: bundle.grantedPermissions,
      declinedPermissions: bundle.declinedPermissions,
      missingPermissions: bundle.missingPermissions,
      pages: encryptedPages,
      createdAt: now,
      expiresAt,
    };

    // Save to local disk cache
    const disk = readPendingDisk();
    disk[diskKey] = { bundle: encryptedBundle };
    writePendingDisk(disk);

    // Save to Firestore server-only collection for serverless cross-instance retrieval
    const adminCtx = ctx ?? (await getAdminContext().catch(() => null));
    if (adminCtx) {
      await fsPatchDoc(adminCtx, `metaPendingOAuth/${safeDocId}`, {
        uid: bundle.uid,
        tenantId: bundle.tenantId,
        grantedPermissions: bundle.grantedPermissions,
        declinedPermissions: bundle.declinedPermissions,
        missingPermissions: bundle.missingPermissions,
        pages: encryptedPages,
        createdAt: fsTimestamp(new Date(now).toISOString()),
        expiresAtMs: expiresAt,
      });
    }
  } catch (err) {
    console.error('Failed to persist pending Meta OAuth selection bundle:', err);
  }
}

export async function getPendingSelectionWithPersistence(
  tenantId: string,
  uid: string,
  ctx?: ServerFirestoreContext | null
): Promise<PendingSelectionBundle | null> {
  const local = getPendingSelection(tenantId, uid);
  if (local) return local;

  const now = Date.now();
  const safeDocId = `${sanitizeDocId(tenantId)}_${sanitizeDocId(uid)}`;
  const diskKey = `${tenantId}:${uid}`;

  // 1. Check local disk fallback
  try {
    const disk = readPendingDisk();
    const entry = disk[diskKey];
    if (entry && entry.bundle.expiresAt > now) {
      const b = entry.bundle;
      const decryptedPages: PendingMetaPageCandidate[] = b.pages.map((p) => ({
        pageId: p.pageId,
        pageName: p.pageName,
        pagePicture: p.pagePicture,
        pageCategory: p.pageCategory,
        pageTasks: p.pageTasks,
        accessToken: decryptSecret(p.encryptedToken),
        grantedPermissions: p.grantedPermissions,
        declinedPermissions: p.declinedPermissions,
      }));
      const bundle: PendingSelectionBundle = {
        uid: b.uid,
        tenantId: b.tenantId,
        grantedPermissions: b.grantedPermissions,
        declinedPermissions: b.declinedPermissions,
        missingPermissions: b.missingPermissions,
        pages: decryptedPages,
        createdAt: b.createdAt,
        expiresAt: b.expiresAt,
      };
      savePendingSelection(bundle);
      return bundle;
    }
  } catch {
    // Fall through to Firestore
  }

  // 2. Check Firestore server-only collection (crucial for multi-instance Vercel Lambdas)
  try {
    const adminCtx = ctx ?? (await getAdminContext().catch(() => null));
    if (adminCtx) {
      const doc = await fsGetDoc(adminCtx, `metaPendingOAuth/${safeDocId}`);
      if (doc && typeof doc.expiresAtMs === 'number' && doc.expiresAtMs > now) {
        const rawPages = Array.isArray(doc.pages) ? (doc.pages as Array<Record<string, unknown>>) : [];
        const decryptedPages: PendingMetaPageCandidate[] = rawPages.map((p) => {
          const encPayload = p.encryptedToken as EncryptedSecretPayload;
          return {
            pageId: String(p.pageId || ''),
            pageName: String(p.pageName || ''),
            pagePicture: String(p.pagePicture || ''),
            pageCategory: String(p.pageCategory || ''),
            pageTasks: Array.isArray(p.pageTasks) ? p.pageTasks.map(String) : [],
            accessToken: encPayload ? decryptSecret(encPayload) : '',
            grantedPermissions: Array.isArray(p.grantedPermissions) ? p.grantedPermissions.map(String) : [],
            declinedPermissions: Array.isArray(p.declinedPermissions) ? p.declinedPermissions.map(String) : [],
          };
        });

        const bundle: PendingSelectionBundle = {
          uid: String(doc.uid || uid),
          tenantId: String(doc.tenantId || tenantId),
          grantedPermissions: Array.isArray(doc.grantedPermissions) ? doc.grantedPermissions.map(String) : [],
          declinedPermissions: Array.isArray(doc.declinedPermissions) ? doc.declinedPermissions.map(String) : [],
          missingPermissions: Array.isArray(doc.missingPermissions) ? doc.missingPermissions.map(String) : [],
          pages: decryptedPages,
          createdAt: typeof doc.createdAt === 'number' ? doc.createdAt : now,
          expiresAt: doc.expiresAtMs,
        };

        savePendingSelection(bundle);
        return bundle;
      }
    }
  } catch (err) {
    console.error('Failed to retrieve persisted pending Meta OAuth selection bundle:', err);
  }

  return null;
}

export async function clearPendingSelectionWithPersistence(
  tenantId: string,
  uid: string,
  ctx?: ServerFirestoreContext | null
): Promise<void> {
  clearPendingSelection(tenantId, uid);

  const safeDocId = `${sanitizeDocId(tenantId)}_${sanitizeDocId(uid)}`;
  const diskKey = `${tenantId}:${uid}`;

  try {
    const disk = readPendingDisk();
    if (disk[diskKey]) {
      delete disk[diskKey];
      writePendingDisk(disk);
    }
  } catch {
    // Non-fatal
  }

  try {
    const adminCtx = ctx ?? (await getAdminContext().catch(() => null));
    if (adminCtx) {
      await fsDeleteDoc(adminCtx, `metaPendingOAuth/${safeDocId}`).catch(() => {});
    }
  } catch {
    // Non-fatal
  }
}

export function renderMetaCallbackHtml(
  success: boolean,
  errorMessage?: string,
  channel: MetaOAuthChannel = 'facebook'
): string {
  const successType = channel === 'instagram' ? 'INSTAGRAM_OAUTH_SUCCESS' : 'META_OAUTH_SUCCESS';
  const errorType = channel === 'instagram' ? 'INSTAGRAM_OAUTH_ERROR' : 'META_OAUTH_ERROR';
  const payload = success
    ? { type: successType, channel }
    : {
        type: errorType,
        channel,
        error:
          errorMessage ||
          (channel === 'instagram'
            ? 'Instagram সংযোগ সম্পন্ন করা যায়নি।'
            : 'Facebook সংযোগ সম্পন্ন করা যায়নি।'),
      };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const heading = success
    ? channel === 'instagram'
      ? 'Instagram অ্যাকাউন্ট যাচাই সম্পন্ন'
      : 'Facebook অ্যাকাউন্ট যাচাই সম্পন্ন'
    : 'সংযোগ সম্পন্ন হয়নি';
  const bodyText = success
    ? 'এই উইন্ডোটি স্বয়ংক্রিয়ভাবে বন্ধ হয়ে যাবে। আপনি SalesPilot AI ড্যাশবোর্ডে ফিরে যাচ্ছেন...'
    : (errorMessage || 'অনুগ্রহ করে এই উইন্ডোটি বন্ধ করে আবার চেষ্টা করুন।').replace(/[<>]/g, '');

  return `<!doctype html>
<html lang="bn">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>SalesPilot AI — ${channel === 'instagram' ? 'Instagram' : 'Facebook'} OAuth</title>
    <style>
      body { font-family: system-ui, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #F7F7F8; color: #111827; padding: 24px; text-align: center; }
      .card { background: #fff; border: 1px solid #E5E7EB; border-radius: 16px; padding: 28px; max-width: 420px; box-shadow: 0 8px 24px rgba(0,0,0,0.06); }
      h1 { font-size: 18px; margin: 0 0 8px; }
      p { font-size: 14px; color: #4B5563; line-height: 1.6; margin: 0; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${heading}</h1>
      <p>${bodyText}</p>
    </div>
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          setTimeout(function () { window.close(); }, 300);
        } else {
          window.location.href = '/dashboard/pages';
        }
      })();
    </script>
  </body>
</html>`;
}

export interface MetaGraphErrorShape {
  message?: string;
  type?: string;
  code?: number;
  error_subcode?: number;
}

export function mapMetaErrorToBengali(
  err: MetaGraphErrorShape | undefined,
  fallback = 'Meta সার্ভারের সাথে যোগাযোগ করতে সমস্যা হয়েছে। আবার চেষ্টা করুন।'
): { status: number; message: string; connectionStatus?: 'Token Expired' | 'Reauthorization Required' | 'Permission Missing' } {
  if (!err) return { status: 500, message: fallback };
  const code = err.code;
  const subcode = err.error_subcode;

  if (code === 190) {
    if (subcode === 463 || subcode === 467) {
      return {
        status: 401,
        message: 'Facebook টোকেনের মেয়াদ শেষ হয়ে গেছে বা বাতিল হয়েছে। অনুগ্রহ করে পুনরায় সংযোগ করুন।',
        connectionStatus: 'Token Expired',
      };
    }
    return {
      status: 401,
      message: 'Facebook অ্যাকাউন্ট পুনরায় অনুমোদন (Reauthorization) করা প্রয়োজন।',
      connectionStatus: 'Reauthorization Required',
    };
  }
  if (code === 10 || code === 200 || code === 299) {
    return {
      status: 403,
      message: 'প্রয়োজনীয় Facebook পেজ পারমিশন পাওয়া যায়নি। অনুগ্রহ করে সকল পারমিশন অনুমোদন করুন।',
      connectionStatus: 'Permission Missing',
    };
  }
  if (code === 4 || code === 17 || code === 32 || code === 613) {
    return {
      status: 429,
      message: 'Meta API রিকোয়েস্ট সীমা সাময়িকভাবে পূর্ণ হয়েছে। কয়েক মিনিট পর আবার চেষ্টা করুন।',
    };
  }
  if (code === 100) {
    return {
      status: 400,
      message: 'অবৈধ অথরাইজেশন কোড বা Meta প্যারামিটার। পুনরায় সংযোগ প্রক্রিয়া শুরু করুন।',
    };
  }
  return { status: 400, message: fallback };
}

function graphBaseUrl(): string {
  return `https://graph.facebook.com/${getMetaGraphApiVersion()}`;
}

export async function exchangeCodeForLongLivedUserToken(code: string): Promise<{
  userAccessToken: string;
  expiresInSec?: number;
}> {
  const creds = getMetaAppCredentials();
  if (!creds) throw new Error('META_CREDENTIALS_MISSING');

  // Step 1: Exchange authorization code for short-lived User Access Token
  const shortParams = new URLSearchParams({
    client_id: creds.appId,
    client_secret: creds.appSecret,
    redirect_uri: getMetaRedirectUri(),
    code,
  });
  const shortResp = await fetch(`${graphBaseUrl()}/oauth/access_token?${shortParams.toString()}`);
  const shortJson = (await shortResp.json()) as {
    access_token?: string;
    expires_in?: number;
    error?: MetaGraphErrorShape;
  };
  if (!shortResp.ok || !shortJson.access_token) {
    const mapped = mapMetaErrorToBengali(
      shortJson.error,
      'Facebook অথরাইজেশন কোড বিনিময় ব্যর্থ হয়েছে।'
    );
    throw Object.assign(new Error(mapped.message), { metaStatus: mapped.status });
  }

  // Step 2: Upgrade to long-lived User Access Token where supported
  try {
    const longParams = new URLSearchParams({
      grant_type: 'fb_exchange_token',
      client_id: creds.appId,
      client_secret: creds.appSecret,
      fb_exchange_token: shortJson.access_token,
    });
    const longResp = await fetch(`${graphBaseUrl()}/oauth/access_token?${longParams.toString()}`);
    const longJson = (await longResp.json()) as {
      access_token?: string;
      expires_in?: number;
    };
    if (longResp.ok && longJson.access_token) {
      return {
        userAccessToken: longJson.access_token,
        expiresInSec: typeof longJson.expires_in === 'number' ? longJson.expires_in : undefined,
      };
    }
  } catch {
    // Fall back safely to short-lived token if long-lived exchange endpoint is unavailable
  }

  return {
    userAccessToken: shortJson.access_token,
    expiresInSec: typeof shortJson.expires_in === 'number' ? shortJson.expires_in : undefined,
  };
}

export async function fetchUserPermissions(userAccessToken: string): Promise<{
  granted: string[];
  declined: string[];
  missing: string[];
}> {
  const resp = await fetch(
    `${graphBaseUrl()}/me/permissions?access_token=${encodeURIComponent(userAccessToken)}`
  );
  const data = (await resp.json()) as {
    data?: Array<{ permission?: string; status?: string }>;
    error?: MetaGraphErrorShape;
  };
  if (!resp.ok) {
    const mapped = mapMetaErrorToBengali(data.error, 'পারমিশন যাচাই করা যায়নি।');
    throw Object.assign(new Error(mapped.message), { metaStatus: mapped.status });
  }

  const granted: string[] = [];
  const declined: string[] = [];
  for (const row of data.data || []) {
    if (!row.permission) continue;
    if (row.status === 'granted') granted.push(row.permission);
    else if (row.status === 'declined') declined.push(row.permission);
  }
  const missing = REQUIRED_META_PERMISSIONS.filter((p) => !granted.includes(p));
  return { granted, declined, missing };
}

export async function fetchManagedFacebookPages(
  userAccessToken: string,
  grantedPermissions: string[],
  declinedPermissions: string[]
): Promise<PendingMetaPageCandidate[]> {
  const fields = 'id,name,category,tasks,access_token,picture.type(large){url}';
  const url = `${graphBaseUrl()}/me/accounts?fields=${encodeURIComponent(fields)}&limit=100&access_token=${encodeURIComponent(
    userAccessToken
  )}`;
  const pages: PendingMetaPageCandidate[] = [];
  const seenIds = new Set<string>();
  let nextUrl: string | null = url;

  for (let pageBatch = 0; pageBatch < 5 && nextUrl; pageBatch++) {
    const resp = await fetch(nextUrl);
    const data = (await resp.json()) as {
      data?: Array<{
        id?: string;
        name?: string;
        category?: string;
        tasks?: string[];
        access_token?: string;
        picture?: { data?: { url?: string } };
      }>;
      paging?: { next?: string };
      error?: MetaGraphErrorShape;
    };
    if (!resp.ok) {
      if (pageBatch === 0) {
        const mapped = mapMetaErrorToBengali(data.error, 'Facebook পেজ তালিকা লোড করা যায়নি।');
        throw Object.assign(new Error(mapped.message), { metaStatus: mapped.status });
      }
      break;
    }

    for (const row of data.data || []) {
      if (!row.id || !row.name || !row.access_token) continue;
      const safeId = String(row.id).replace(/[^0-9a-zA-Z_-]/g, '');
      if (!safeId || seenIds.has(safeId)) continue;
      seenIds.add(safeId);
      const rawPicture = row.picture?.data?.url || '';
      const safePicture = rawPicture.startsWith('https://') ? rawPicture : '';
      pages.push({
        pageId: safeId,
        pageName: String(row.name).slice(0, 160),
        pagePicture: safePicture.slice(0, 800),
        pageCategory: String(row.category || 'Facebook Page').slice(0, 120),
        pageTasks: Array.isArray(row.tasks) ? row.tasks.map((t) => String(t).slice(0, 60)) : [],
        accessToken: row.access_token,
        grantedPermissions,
        declinedPermissions,
      });
    }

    const candidateNext = typeof data.paging?.next === 'string' ? data.paging.next : '';
    try {
      const parsedNext = candidateNext ? new URL(candidateNext) : null;
      nextUrl =
        parsedNext &&
        parsedNext.protocol === 'https:' &&
        parsedNext.hostname === 'graph.facebook.com'
          ? parsedNext.toString()
          : null;
    } catch {
      nextUrl = null;
    }
  }
  return pages;
}

export interface TokenInspectionResult {
  valid: boolean;
  connectionStatus:
    | 'Connected'
    | 'Token Expired'
    | 'Reauthorization Required'
    | 'Permission Missing';
  tokenExpiresAt: string;
  dataAccessExpiresAt: string;
  grantedPermissions: string[];
  message: string;
}

/**
 * Validates a Page Access Token against Meta's `/debug_token` endpoint (when App credentials
 * are configured) and falls back to `/{pageId}?fields=id,name` liveness verification.
 * Stores real expiration metadata without assuming Page tokens never expire.
 */
export async function inspectMetaPageToken(
  pageId: string,
  pageAccessToken: string,
  knownGrantedPermissions: string[]
): Promise<TokenInspectionResult> {
  const creds = getMetaAppCredentials();
  const baseMissing = REQUIRED_META_PERMISSIONS.filter((p) => !knownGrantedPermissions.includes(p));

  if (creds) {
    try {
      const appAccessToken = `${creds.appId}|${creds.appSecret}`;
      const dbgParams = new URLSearchParams({
        input_token: pageAccessToken,
        access_token: appAccessToken,
      });
      const dbgResp = await fetch(`${graphBaseUrl()}/debug_token?${dbgParams.toString()}`);
      const dbgJson = (await dbgResp.json()) as {
        data?: {
          is_valid?: boolean;
          expires_at?: number;
          data_access_expires_at?: number;
          scopes?: string[];
          error?: MetaGraphErrorShape;
        };
      };

      if (dbgResp.ok && dbgJson.data) {
        const d = dbgJson.data;
        const scopes = Array.isArray(d.scopes) ? d.scopes : knownGrantedPermissions;
        const missingScopes = REQUIRED_META_PERMISSIONS.filter((p) => !scopes.includes(p));
        const tokenExpiresAt =
          typeof d.expires_at === 'number' && d.expires_at > 0
            ? new Date(d.expires_at * 1000).toISOString()
            : d.expires_at === 0
            ? 'never_reported'
            : 'unknown';
        const dataAccessExpiresAt =
          typeof d.data_access_expires_at === 'number' && d.data_access_expires_at > 0
            ? new Date(d.data_access_expires_at * 1000).toISOString()
            : 'unknown';

        if (!d.is_valid) {
          const mapped = mapMetaErrorToBengali(d.error);
          return {
            valid: false,
            connectionStatus: mapped.connectionStatus || 'Token Expired',
            tokenExpiresAt,
            dataAccessExpiresAt,
            grantedPermissions: scopes,
            message: mapped.message,
          };
        }

        if (missingScopes.length > 0) {
          return {
            valid: true,
            connectionStatus: 'Permission Missing',
            tokenExpiresAt,
            dataAccessExpiresAt,
            grantedPermissions: scopes,
            message: `কিছু প্রয়োজনীয় পারমিশন অনুপস্থিত: ${missingScopes.join(', ')}`,
          };
        }

        return {
          valid: true,
          connectionStatus: 'Connected',
          tokenExpiresAt,
          dataAccessExpiresAt,
          grantedPermissions: scopes,
          message: 'পেজ টোকেন সক্রিয় ও বৈধ আছে।',
        };
      }
    } catch {
      // Fall through to lightweight /{pageId} verification
    }
  }

  try {
    const checkResp = await fetch(
      `${graphBaseUrl()}/${encodeURIComponent(pageId)}?fields=id,name&access_token=${encodeURIComponent(
        pageAccessToken
      )}`
    );
    const checkJson = (await checkResp.json()) as { id?: string; error?: MetaGraphErrorShape };
    if (!checkResp.ok || !checkJson.id) {
      const mapped = mapMetaErrorToBengali(checkJson.error);
      return {
        valid: false,
        connectionStatus: mapped.connectionStatus || 'Reauthorization Required',
        tokenExpiresAt: 'unknown',
        dataAccessExpiresAt: 'unknown',
        grantedPermissions: knownGrantedPermissions,
        message: mapped.message,
      };
    }

    if (baseMissing.length > 0) {
      return {
        valid: true,
        connectionStatus: 'Permission Missing',
        tokenExpiresAt: 'unknown',
        dataAccessExpiresAt: 'unknown',
        grantedPermissions: knownGrantedPermissions,
        message: `কিছু প্রয়োজনীয় পারমিশন অনুপস্থিত: ${baseMissing.join(', ')}`,
      };
    }

    return {
      valid: true,
      connectionStatus: 'Connected',
      tokenExpiresAt: 'unknown',
      dataAccessExpiresAt: 'unknown',
      grantedPermissions: knownGrantedPermissions,
      message: 'পেজ টোকেন যাচাই সফল হয়েছে।',
    };
  } catch {
    return {
      valid: false,
      connectionStatus: 'Reauthorization Required',
      tokenExpiresAt: 'unknown',
      dataAccessExpiresAt: 'unknown',
      grantedPermissions: knownGrantedPermissions,
      message: 'নেটওয়ার্ক সমস্যার কারণে টোকেন যাচাই করা যায়নি।',
    };
  }
}

export async function subscribePageToAppWebhook(
  pageId: string,
  pageAccessToken: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const resp = await fetch(
      `${graphBaseUrl()}/${encodeURIComponent(pageId)}/subscribed_apps?subscribed_fields=${encodeURIComponent(
        'messages,messaging_postbacks,message_echoes,feed'
      )}&access_token=${encodeURIComponent(pageAccessToken)}`,
      { method: 'POST' }
    );
    const json = (await resp.json().catch(() => ({}))) as {
      success?: boolean;
      error?: MetaGraphErrorShape;
    };
    if (!resp.ok || !json.success) {
      return {
        ok: false,
        error: json.error?.message || `HTTP_${resp.status}`,
      };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'NETWORK_ERROR' };
  }
}

export async function inspectPageWebhookSubscription(
  pageId: string,
  pageAccessToken: string
): Promise<{
  ok: boolean;
  subscribed: boolean;
  fields: string[];
  appMatched: boolean;
  error?: string;
}> {
  try {
    const resp = await fetch(
      `${graphBaseUrl()}/${encodeURIComponent(pageId)}/subscribed_apps?access_token=${encodeURIComponent(
        pageAccessToken
      )}`,
      { method: 'GET' }
    );
    const json = (await resp.json().catch(() => ({}))) as {
      data?: Array<{ id?: string; subscribed_fields?: string[] }>;
      error?: MetaGraphErrorShape;
    };
    if (!resp.ok || !Array.isArray(json.data)) {
      return {
        ok: false,
        subscribed: false,
        fields: [],
        appMatched: false,
        error: json.error?.message || `HTTP_${resp.status}`,
      };
    }

    const configuredAppId = (getPlatformCredential('META_APP_ID') || '').trim();
    const matchedApp = configuredAppId
      ? json.data.find((item) => String(item.id || '') === configuredAppId)
      : json.data[0];

    const fields = Array.isArray(matchedApp?.subscribed_fields)
      ? matchedApp!.subscribed_fields.map(String)
      : [];
    const hasMessages = fields.includes('messages');

    return {
      ok: true,
      subscribed: Boolean(matchedApp && hasMessages),
      fields,
      appMatched: Boolean(matchedApp),
    };
  } catch {
    return {
      ok: false,
      subscribed: false,
      fields: [],
      appMatched: false,
      error: 'NETWORK_ERROR',
    };
  }
}

export async function bestEffortRevokePageSubscription(
  pageId: string,
  pageAccessToken: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const resp = await fetch(
      `${graphBaseUrl()}/${encodeURIComponent(pageId)}/subscribed_apps?access_token=${encodeURIComponent(
        pageAccessToken
      )}`,
      { method: 'DELETE' }
    );
    const json = (await resp.json().catch(() => ({}))) as {
      success?: boolean;
      error?: MetaGraphErrorShape;
    };
    if (!resp.ok || json.success === false) {
      return { ok: false, error: json.error?.message || `HTTP_${resp.status}` };
    }
    return { ok: true };
  } catch {
    // Non-fatal: local encrypted token is still deleted and connection marked Disconnected
    return { ok: false, error: 'NETWORK_ERROR' };
  }
}

export function evaluatePageTasks(tasks: string[]): {
  hasRequiredTasks: boolean;
  missingTasks: string[];
} {
  // Meta Pages eligible for Messenger automation typically grant MANAGE or MODERATE + MESSAGING
  const hasMessagingOrManage = tasks.includes('MESSAGING') || tasks.includes('MANAGE');
  const missingTasks: string[] = [];
  if (!hasMessagingOrManage) {
    missingTasks.push('MESSAGING');
  }
  return {
    hasRequiredTasks: hasMessagingOrManage,
    missingTasks,
  };
}

// ---- Instagram Business Account Discovery, Persistence & Token Inspection ----

function getPendingIgDiskPath(): string {
  return path.resolve(process.cwd(), '.data', 'pending-instagram-oauth.json');
}

interface StoredPendingIgDiskFile {
  [key: string]: {
    bundle: Omit<PendingInstagramSelectionBundle, 'accounts'> & {
      accounts: Array<
        Omit<PendingInstagramAccountCandidate, 'accessToken'> & {
          encryptedToken: EncryptedSecretPayload;
        }
      >;
    };
  };
}

function readPendingIgDisk(): StoredPendingIgDiskFile {
  try {
    const p = getPendingIgDiskPath();
    if (fs.existsSync(p)) {
      return JSON.parse(fs.readFileSync(p, 'utf8')) as StoredPendingIgDiskFile;
    }
  } catch {
    // Non-fatal disk read error
  }
  return {};
}

function writePendingIgDisk(data: StoredPendingIgDiskFile): void {
  try {
    safeWriteFileAtomic(getPendingIgDiskPath(), JSON.stringify(data, null, 2));
  } catch {
    // Non-fatal disk write error
  }
}

export async function savePendingInstagramSelectionWithPersistence(
  bundle: Omit<PendingInstagramSelectionBundle, 'createdAt' | 'expiresAt'>,
  ctx?: ServerFirestoreContext | null
): Promise<void> {
  const now = Date.now();
  const expiresAt = now + SELECTION_TTL_MS;
  const fullBundle: PendingInstagramSelectionBundle = {
    ...bundle,
    createdAt: now,
    expiresAt,
  };
  pendingIgSelections.set(`${bundle.tenantId}:${bundle.uid}`, fullBundle);

  const safeDocId = `ig_${sanitizeDocId(bundle.tenantId)}_${sanitizeDocId(bundle.uid)}`;
  const diskKey = `${bundle.tenantId}:${bundle.uid}`;

  try {
    const encryptedAccounts = bundle.accounts.map((a) => ({
      igUserId: a.igUserId,
      igUsername: a.igUsername,
      igName: a.igName,
      igProfilePic: a.igProfilePic,
      followersCount: a.followersCount,
      linkedPageId: a.linkedPageId,
      linkedPageName: a.linkedPageName,
      encryptedToken: encryptSecret(a.accessToken),
      grantedPermissions: a.grantedPermissions,
      declinedPermissions: a.declinedPermissions,
      hasMessagingPermission: a.hasMessagingPermission,
    }));

    const disk = readPendingIgDisk();
    disk[diskKey] = {
      bundle: {
        uid: bundle.uid,
        tenantId: bundle.tenantId,
        grantedPermissions: bundle.grantedPermissions,
        declinedPermissions: bundle.declinedPermissions,
        missingPermissions: bundle.missingPermissions,
        accounts: encryptedAccounts,
        createdAt: now,
        expiresAt,
      },
    };
    writePendingIgDisk(disk);

    const adminCtx = ctx ?? (await getAdminContext().catch(() => null));
    if (adminCtx) {
      await fsPatchDoc(adminCtx, `metaPendingOAuth/${safeDocId}`, {
        uid: bundle.uid,
        tenantId: bundle.tenantId,
        channel: 'instagram',
        grantedPermissions: bundle.grantedPermissions,
        declinedPermissions: bundle.declinedPermissions,
        missingPermissions: bundle.missingPermissions,
        accounts: encryptedAccounts,
        createdAt: fsTimestamp(new Date(now).toISOString()),
        expiresAtMs: expiresAt,
      });
    }
  } catch (err) {
    console.error('Failed to persist pending Instagram OAuth selection bundle:', err);
  }
}

export async function getPendingInstagramSelectionWithPersistence(
  tenantId: string,
  uid: string,
  ctx?: ServerFirestoreContext | null
): Promise<PendingInstagramSelectionBundle | null> {
  const key = `${tenantId}:${uid}`;
  const now = Date.now();
  const local = pendingIgSelections.get(key);
  if (local && local.expiresAt > now) return local;
  if (local) pendingIgSelections.delete(key);

  const safeDocId = `ig_${sanitizeDocId(tenantId)}_${sanitizeDocId(uid)}`;

  try {
    const disk = readPendingIgDisk();
    const entry = disk[key];
    if (entry && entry.bundle.expiresAt > now) {
      const b = entry.bundle;
      const hydrated: PendingInstagramSelectionBundle = {
        uid: b.uid,
        tenantId: b.tenantId,
        grantedPermissions: b.grantedPermissions,
        declinedPermissions: b.declinedPermissions,
        missingPermissions: b.missingPermissions,
        accounts: b.accounts.map((a) => ({
          igUserId: a.igUserId,
          igUsername: a.igUsername,
          igName: a.igName,
          igProfilePic: a.igProfilePic,
          followersCount: a.followersCount,
          linkedPageId: a.linkedPageId,
          linkedPageName: a.linkedPageName,
          accessToken: decryptSecret(a.encryptedToken),
          grantedPermissions: a.grantedPermissions,
          declinedPermissions: a.declinedPermissions,
          hasMessagingPermission: a.hasMessagingPermission,
        })),
        createdAt: b.createdAt,
        expiresAt: b.expiresAt,
      };
      pendingIgSelections.set(key, hydrated);
      return hydrated;
    }
  } catch {
    // Fall through to Firestore
  }

  try {
    const adminCtx = ctx ?? (await getAdminContext().catch(() => null));
    if (adminCtx) {
      const doc = await fsGetDoc(adminCtx, `metaPendingOAuth/${safeDocId}`);
      if (doc && typeof doc.expiresAtMs === 'number' && doc.expiresAtMs > now) {
        const raw = Array.isArray(doc.accounts)
          ? (doc.accounts as Array<Record<string, unknown>>)
          : [];
        const hydrated: PendingInstagramSelectionBundle = {
          uid: String(doc.uid || uid),
          tenantId: String(doc.tenantId || tenantId),
          grantedPermissions: Array.isArray(doc.grantedPermissions)
            ? doc.grantedPermissions.map(String)
            : [],
          declinedPermissions: Array.isArray(doc.declinedPermissions)
            ? doc.declinedPermissions.map(String)
            : [],
          missingPermissions: Array.isArray(doc.missingPermissions)
            ? doc.missingPermissions.map(String)
            : [],
          accounts: raw.map((a) => {
            const enc = a.encryptedToken as EncryptedSecretPayload;
            return {
              igUserId: String(a.igUserId || ''),
              igUsername: String(a.igUsername || ''),
              igName: String(a.igName || ''),
              igProfilePic: String(a.igProfilePic || ''),
              followersCount: Math.max(0, Number(a.followersCount) || 0),
              linkedPageId: String(a.linkedPageId || ''),
              linkedPageName: String(a.linkedPageName || ''),
              accessToken: enc ? decryptSecret(enc) : '',
              grantedPermissions: Array.isArray(a.grantedPermissions)
                ? a.grantedPermissions.map(String)
                : [],
              declinedPermissions: Array.isArray(a.declinedPermissions)
                ? a.declinedPermissions.map(String)
                : [],
              hasMessagingPermission: Boolean(a.hasMessagingPermission),
            };
          }),
          createdAt: typeof doc.createdAt === 'number' ? doc.createdAt : now,
          expiresAt: doc.expiresAtMs,
        };
        pendingIgSelections.set(key, hydrated);
        return hydrated;
      }
    }
  } catch (err) {
    console.error('Failed to retrieve persisted pending Instagram OAuth selection:', err);
  }

  return null;
}

export async function clearPendingInstagramSelectionWithPersistence(
  tenantId: string,
  uid: string,
  ctx?: ServerFirestoreContext | null
): Promise<void> {
  const key = `${tenantId}:${uid}`;
  pendingIgSelections.delete(key);
  const safeDocId = `ig_${sanitizeDocId(tenantId)}_${sanitizeDocId(uid)}`;

  try {
    const disk = readPendingIgDisk();
    if (disk[key]) {
      delete disk[key];
      writePendingIgDisk(disk);
    }
  } catch {
    // Non-fatal
  }

  try {
    const adminCtx = ctx ?? (await getAdminContext().catch(() => null));
    if (adminCtx) {
      await fsDeleteDoc(adminCtx, `metaPendingOAuth/${safeDocId}`).catch(() => {});
    }
  } catch {
    // Non-fatal
  }
}

export async function fetchLinkedInstagramAccounts(
  userAccessToken: string,
  grantedPermissions: string[],
  declinedPermissions: string[]
): Promise<PendingInstagramAccountCandidate[]> {
  const fields =
    'id,name,access_token,instagram_business_account{id,username,name,profile_picture_url,followers_count}';
  const url = `${graphBaseUrl()}/me/accounts?fields=${encodeURIComponent(
    fields
  )}&limit=100&access_token=${encodeURIComponent(userAccessToken)}`;
  const resp = await fetch(url);
  const data = (await resp.json()) as {
    data?: Array<{
      id?: string;
      name?: string;
      access_token?: string;
      instagram_business_account?: {
        id?: string;
        username?: string;
        name?: string;
        profile_picture_url?: string;
        followers_count?: number;
      };
    }>;
    error?: MetaGraphErrorShape;
  };
  if (!resp.ok) {
    const mapped = mapMetaErrorToBengali(
      data.error,
      'Instagram Business অ্যাকাউন্ট তালিকা লোড করা যায়নি।'
    );
    throw Object.assign(new Error(mapped.message), { metaStatus: mapped.status });
  }

  const hasMessagingPermission =
    grantedPermissions.includes('instagram_basic') &&
    grantedPermissions.includes('instagram_manage_messages');

  const accounts: PendingInstagramAccountCandidate[] = [];
  for (const row of data.data || []) {
    const ig = row.instagram_business_account;
    if (!ig?.id || !row.id || !row.access_token) continue;
    const rawPic = ig.profile_picture_url || '';
    const safePic = rawPic.startsWith('https://') ? rawPic : '';
    accounts.push({
      igUserId: String(ig.id).replace(/[^0-9a-zA-Z_-]/g, ''),
      igUsername: String(ig.username || '').slice(0, 120),
      igName: String(ig.name || ig.username || 'Instagram Business').slice(0, 160),
      igProfilePic: safePic.slice(0, 800),
      followersCount: Math.max(0, Number(ig.followers_count) || 0),
      linkedPageId: String(row.id).replace(/[^0-9a-zA-Z_-]/g, ''),
      linkedPageName: String(row.name || 'Facebook Page').slice(0, 160),
      accessToken: row.access_token,
      grantedPermissions,
      declinedPermissions,
      hasMessagingPermission,
    });
  }
  return accounts;
}

export async function inspectInstagramAccountToken(
  igUserId: string,
  accessToken: string,
  knownGrantedPermissions: string[]
): Promise<TokenInspectionResult> {
  const creds = getMetaAppCredentials();
  const required = [...REQUIRED_INSTAGRAM_PERMISSIONS];
  const baseMissing = required.filter((p) => !knownGrantedPermissions.includes(p));

  if (creds) {
    try {
      const appAccessToken = `${creds.appId}|${creds.appSecret}`;
      const dbgParams = new URLSearchParams({
        input_token: accessToken,
        access_token: appAccessToken,
      });
      const dbgResp = await fetch(`${graphBaseUrl()}/debug_token?${dbgParams.toString()}`);
      const dbgJson = (await dbgResp.json()) as {
        data?: {
          is_valid?: boolean;
          expires_at?: number;
          data_access_expires_at?: number;
          scopes?: string[];
          error?: MetaGraphErrorShape;
        };
      };

      if (dbgResp.ok && dbgJson.data) {
        const d = dbgJson.data;
        const scopes = Array.isArray(d.scopes) ? d.scopes : knownGrantedPermissions;
        const missingScopes = required.filter((p) => !scopes.includes(p));
        const tokenExpiresAt =
          typeof d.expires_at === 'number' && d.expires_at > 0
            ? new Date(d.expires_at * 1000).toISOString()
            : d.expires_at === 0
            ? 'never_reported'
            : 'unknown';
        const dataAccessExpiresAt =
          typeof d.data_access_expires_at === 'number' && d.data_access_expires_at > 0
            ? new Date(d.data_access_expires_at * 1000).toISOString()
            : 'unknown';

        if (!d.is_valid) {
          const mapped = mapMetaErrorToBengali(d.error);
          return {
            valid: false,
            connectionStatus: mapped.connectionStatus || 'Token Expired',
            tokenExpiresAt,
            dataAccessExpiresAt,
            grantedPermissions: scopes,
            message: mapped.message,
          };
        }

        if (missingScopes.length > 0) {
          return {
            valid: true,
            connectionStatus: 'Permission Missing',
            tokenExpiresAt,
            dataAccessExpiresAt,
            grantedPermissions: scopes,
            message: `Instagram পারমিশন অনুপস্থিত: ${missingScopes.join(', ')}`,
          };
        }

        return {
          valid: true,
          connectionStatus: 'Connected',
          tokenExpiresAt,
          dataAccessExpiresAt,
          grantedPermissions: scopes,
          message: 'Instagram টোকেন ও পারমিশন সক্রিয় আছে।',
        };
      }
    } catch {
      // Fall through to lightweight /{igUserId} check
    }
  }

  try {
    const resp = await fetch(
      `${graphBaseUrl()}/${encodeURIComponent(igUserId)}?fields=id,username,name&access_token=${encodeURIComponent(
        accessToken
      )}`
    );
    const json = (await resp.json()) as { id?: string; error?: MetaGraphErrorShape };
    if (!resp.ok || !json.id) {
      const mapped = mapMetaErrorToBengali(json.error);
      return {
        valid: false,
        connectionStatus: mapped.connectionStatus || 'Reauthorization Required',
        tokenExpiresAt: 'unknown',
        dataAccessExpiresAt: 'unknown',
        grantedPermissions: knownGrantedPermissions,
        message: mapped.message,
      };
    }

    if (baseMissing.length > 0) {
      return {
        valid: true,
        connectionStatus: 'Permission Missing',
        tokenExpiresAt: 'unknown',
        dataAccessExpiresAt: 'unknown',
        grantedPermissions: knownGrantedPermissions,
        message: `Instagram পারমিশন অনুপস্থিত: ${baseMissing.join(', ')}`,
      };
    }

    return {
      valid: true,
      connectionStatus: 'Connected',
      tokenExpiresAt: 'unknown',
      dataAccessExpiresAt: 'unknown',
      grantedPermissions: knownGrantedPermissions,
      message: 'Instagram অ্যাকাউন্ট টোকেন যাচাই সফল হয়েছে।',
    };
  } catch {
    return {
      valid: false,
      connectionStatus: 'Reauthorization Required',
      tokenExpiresAt: 'unknown',
      dataAccessExpiresAt: 'unknown',
      grantedPermissions: knownGrantedPermissions,
      message: 'নেটওয়ার্ক সমস্যার কারণে Instagram টোকেন যাচাই করা যায়নি।',
    };
  }
}
