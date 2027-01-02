import crypto from 'node:crypto';
import { readFirebaseConfig } from './firebaseAuth.ts';
import { getFirebaseAdminEnv } from './envConfig.ts';

/**
 * Server-side Firestore REST client using optional Firebase Admin Service Account
 * credentials (FIREBASE_ADMIN_PROJECT_ID, FIREBASE_ADMIN_CLIENT_EMAIL,
 * FIREBASE_ADMIN_PRIVATE_KEY) or caller's verified Firebase ID token.
 *
 * Uses pure Node RSA-SHA256 JWT signing to exchange a short-lived Google OAuth2
 * bearer token without bundling heavy extra SDK dependencies.
 */

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DATASTORE_SCOPE = 'https://www.googleapis.com/auth/datastore';

export interface ServerFirestoreContext {
  projectId: string;
  databaseId: string;
  bearerToken: string;
}

export interface ServerProduct {
  productId: string;
  tenantId: string;
  productName: string;
  productDescription: string;
  category: string;
  regularPrice: number;
  discountPrice?: number;
  effectivePrice: number;
  stockQuantity: number;
  stockStatus: 'in_stock' | 'low_stock' | 'out_of_stock';
  sku: string;
  deliveryChargeInside: number;
  deliveryChargeOutside: number;
  imageUrl?: string;
  isActive: boolean;
}

export interface ServerDeliverySettings {
  insideDhakaCharge: number;
  outsideDhakaCharge: number;
  freeDeliveryThreshold: number;
  defaultDeliveryCharge: number;
}

export interface ServerAIPersonality {
  aiEnabled: boolean;
  agentName: string;
  speakingStyle: 'friendly' | 'professional' | 'casual' | 'formal' | 'sales_oriented';
  responseLanguage: 'bn' | 'banglish' | 'en' | 'auto';
  greetingMessage: string;
  customInstructions: string;
  responseLength: 'short' | 'medium' | 'detailed';
  autoCollectOrder: boolean;
  takeoverKeywords: string;
  autoReplyDelaySec: number;
}

export interface ServerKnowledgeBase {
  businessName: string;
  businessDescription: string;
  businessAddress: string;
  contactPhone: string;
  operatingHours: string;
  deliveryLocations: string;
  deliveryTime: string;
  deliveryChargesInfo: string;
  courierInfo: string;
  returnConditions: string;
  refundPolicy: string;
  exchangePolicy: string;
  paymentSummary: string;
  aiInstructions: string;
  faqs: Array<{ question: string; answer: string }>;
}

export interface ServerTenantAIContext {
  tenantId: string;
  tenantStatus: 'active' | 'suspended' | 'deleted';
  businessName: string;
  personality: ServerAIPersonality;
  delivery: ServerDeliverySettings;
  products: ServerProduct[];
  knowledgeBase: ServerKnowledgeBase;
}

export interface ServerConversation {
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
  lastCustomerMessageAt?: string;
  unreadCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ServerConversationMessage {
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

interface CachedAccessToken {
  token: string;
  expiresAtMs: number;
  keyHash: string;
}

let cachedToken: CachedAccessToken | null = null;

function getServiceAccountConfig(): {
  projectId: string;
  clientEmail: string;
  privateKey: string;
} | null {
  const cfg = readFirebaseConfig();
  const env = getFirebaseAdminEnv();
  const projectId = (env.projectId || cfg.projectId || '').trim();
  const clientEmail = env.clientEmail;
  const rawKey = env.privateKey;
  if (!projectId || !clientEmail || !rawKey) return null;
  const privateKey = rawKey.replace(/\\n/g, '\n');
  if (!privateKey.includes('BEGIN PRIVATE KEY') && !privateKey.includes('BEGIN RSA PRIVATE KEY')) {
    return null;
  }
  return { projectId, clientEmail, privateKey };
}

export function isAdminFirestoreConfigured(): boolean {
  return Boolean(getServiceAccountConfig());
}

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function getAdminAccessToken(): Promise<ServerFirestoreContext | null> {
  const sa = getServiceAccountConfig();
  if (!sa) return null;
  const { databaseId } = readFirebaseConfig();
  const keyHash = crypto
    .createHash('sha256')
    .update(`${sa.projectId}|${sa.clientEmail}`)
    .digest('hex');

  const now = Date.now();
  if (cachedToken && cachedToken.keyHash === keyHash && cachedToken.expiresAtMs > now + 60_000) {
    return { projectId: sa.projectId, databaseId, bearerToken: cachedToken.token };
  }

  const nowSec = Math.floor(now / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64UrlEncode(
    JSON.stringify({
      iss: sa.clientEmail,
      scope: DATASTORE_SCOPE,
      aud: GOOGLE_TOKEN_URL,
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );
  const unsigned = `${header}.${claims}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  signer.end();
  const signature = base64UrlEncode(signer.sign(sa.privateKey));
  const assertion = `${unsigned}.${signature}`;

  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });

  const resp = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!resp.ok) {
    throw new Error(`Admin OAuth token exchange failed (${resp.status})`);
  }
  const data = (await resp.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) {
    throw new Error('Admin OAuth response did not include access_token');
  }
  const ttlMs = Math.max(300, Number(data.expires_in) || 3600) * 1000;
  cachedToken = { token: data.access_token, expiresAtMs: now + ttlMs, keyHash };
  return { projectId: sa.projectId, databaseId, bearerToken: data.access_token };
}

export async function getAdminContext(): Promise<ServerFirestoreContext | null> {
  return getAdminAccessToken();
}

/**
 * Deletes a Firebase Auth user account using Identity Toolkit REST API with Service Account JWT.
 * Gracefully reports `{ deleted: false, reason }` if `FIREBASE_ADMIN_*` credentials are not configured.
 */
export async function deleteFirebaseAuthUser(
  uid: string
): Promise<{ deleted: boolean; notFound?: boolean; reason?: string }> {
  const sa = getServiceAccountConfig();
  if (!sa) {
    return { deleted: false, reason: 'FIREBASE_ADMIN_* credentials not configured' };
  }
  const cleanUid = sanitizeDocId(uid);
  if (!cleanUid) {
    return { deleted: false, reason: 'Invalid UID' };
  }
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = base64UrlEncode(
      JSON.stringify({
        iss: sa.clientEmail,
        scope: 'https://www.googleapis.com/auth/identitytoolkit https://www.googleapis.com/auth/cloud-platform',
        aud: GOOGLE_TOKEN_URL,
        iat: nowSec,
        exp: nowSec + 3600,
      })
    );
    const unsigned = `${header}.${claims}`;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(unsigned);
    signer.end();
    const assertion = `${unsigned}.${base64UrlEncode(signer.sign(sa.privateKey))}`;

    const tokenResp = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }).toString(),
    });
    if (!tokenResp.ok) {
      return { deleted: false, reason: `Token exchange failed (${tokenResp.status})` };
    }
    const tokenData = (await tokenResp.json()) as { access_token?: string };
    if (!tokenData.access_token) {
      return { deleted: false, reason: 'Missing OAuth access_token' };
    }

    const delResp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(sa.projectId)}/accounts:delete`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ localId: cleanUid }),
      }
    );
    if (delResp.ok) {
      return { deleted: true };
    }
    const txt = await delResp.text().catch(() => '');
    if (/USER_NOT_FOUND/i.test(txt)) {
      return { deleted: true, notFound: true };
    }
    return { deleted: false, reason: `Identity Toolkit delete failed (${delResp.status}): ${txt.slice(0, 140)}` };
  } catch (err) {
    return {
      deleted: false,
      reason: err instanceof Error ? err.message.slice(0, 140) : 'Identity Toolkit error',
    };
  }
}

export function buildCallerContext(rawIdToken: string): ServerFirestoreContext {
  const { projectId, databaseId } = readFirebaseConfig();
  return { projectId, databaseId, bearerToken: rawIdToken };
}

function docUrl(ctx: ServerFirestoreContext, docPath: string): string {
  const encoded = docPath
    .split('/')
    .map((s) => encodeURIComponent(s))
    .join('/');
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    ctx.projectId
  )}/databases/${encodeURIComponent(ctx.databaseId)}/documents/${encoded}`;
}

export function sanitizeDocId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || `id_${Date.now()}`;
}

type FirestoreValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { timestampValue: string }
  | { nullValue: null }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

export function encodeFirestoreValue(value: unknown): FirestoreValue {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return { doubleValue: 0 };
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (typeof value === 'string') return { stringValue: value };
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map((v) => encodeFirestoreValue(v)) } };
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if ('__firestoreTimestamp' in obj && typeof obj.__firestoreTimestamp === 'string') {
      return { timestampValue: obj.__firestoreTimestamp };
    }
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v !== undefined) fields[k] = encodeFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

export function fsTimestamp(iso?: string): { __firestoreTimestamp: string } {
  return { __firestoreTimestamp: iso || new Date().toISOString() };
}

export function decodeFirestoreValue(val: FirestoreValue | undefined): unknown {
  if (!val) return undefined;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return val.booleanValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('nullValue' in val) return null;
  if ('arrayValue' in val) {
    return (val.arrayValue?.values || []).map((item) => decodeFirestoreValue(item));
  }
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue?.fields || {})) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  }
  return undefined;
}

export function decodeFirestoreDoc(docJson: {
  name?: string;
  fields?: Record<string, FirestoreValue>;
}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(docJson.fields || {})) {
    out[k] = decodeFirestoreValue(v);
  }
  if (docJson.name) {
    const segs = docJson.name.split('/');
    out.__id = segs[segs.length - 1];
  }
  return out;
}

function encodeFields(data: Record<string, unknown>): Record<string, FirestoreValue> {
  const fields: Record<string, FirestoreValue> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v !== undefined) fields[k] = encodeFirestoreValue(v);
  }
  return fields;
}

export async function fsGetDoc(
  ctx: ServerFirestoreContext,
  docPath: string
): Promise<Record<string, unknown> | null> {
  const resp = await fetch(docUrl(ctx, docPath), {
    method: 'GET',
    headers: { Authorization: `Bearer ${ctx.bearerToken}` },
  });
  if (resp.status === 404) return null;
  if (!resp.ok) {
    throw new Error(`Firestore GET ${docPath} failed (${resp.status})`);
  }
  const json = (await resp.json()) as { name?: string; fields?: Record<string, FirestoreValue> };
  return decodeFirestoreDoc(json);
}

export async function fsListCollection(
  ctx: ServerFirestoreContext,
  colPath: string,
  pageSize = 100
): Promise<Record<string, unknown>[]> {
  const url = `${docUrl(ctx, colPath)}?pageSize=${Math.min(300, Math.max(1, pageSize))}`;
  const resp = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${ctx.bearerToken}` },
  });
  if (resp.status === 404) return [];
  if (!resp.ok) {
    throw new Error(`Firestore LIST ${colPath} failed (${resp.status})`);
  }
  const json = (await resp.json()) as {
    documents?: Array<{ name?: string; fields?: Record<string, FirestoreValue> }>;
  };
  return (json.documents || []).map((d) => decodeFirestoreDoc(d));
}

/**
 * Queries a subcollection or root collection filtered strictly by `ownerId == ownerId`
 * using Firestore REST `:runQuery`. Unlike unfiltered `fsListCollection`, this satisfies
 * security rules requiring `resource.data.ownerId == request.auth.uid` on `list`.
 */
export async function fsListCollectionByOwner(
  ctx: ServerFirestoreContext,
  colPath: string,
  ownerId: string,
  pageSize = 100
): Promise<Record<string, unknown>[]> {
  const parts = colPath.split('/').filter(Boolean);
  if (parts.length === 0) return [];
  const collectionId = parts[parts.length - 1];
  const parentPath = parts.slice(0, -1).join('/');
  const parentBase = parentPath ? docUrl(ctx, parentPath) : docUrl(ctx, '').replace(/\/$/, '');
  const runQueryUrl = `${parentBase}:runQuery`;

  const resp = await fetch(runQueryUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ctx.bearerToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'ownerId' },
            op: 'EQUAL',
            value: { stringValue: ownerId },
          },
        },
        limit: Math.min(300, Math.max(1, pageSize)),
      },
    }),
  });
  if (resp.status === 404) return [];
  if (!resp.ok) {
    throw new Error(`Firestore QUERY ${colPath} failed (${resp.status})`);
  }
  const rows = (await resp.json()) as Array<{
    document?: { name?: string; fields?: Record<string, FirestoreValue> };
  }>;
  return rows
    .map((r) => (r.document ? decodeFirestoreDoc(r.document) : null))
    .filter((d): d is Record<string, unknown> => d !== null);
}

export async function fsPatchDoc(
  ctx: ServerFirestoreContext,
  docPath: string,
  data: Record<string, unknown>,
  updateMaskFields?: string[]
): Promise<void> {
  let url = docUrl(ctx, docPath);
  if (updateMaskFields && updateMaskFields.length > 0) {
    const params = updateMaskFields
      .map((f) => `updateMask.fieldPaths=${encodeURIComponent(f)}`)
      .join('&');
    url = `${url}?${params}`;
  }
  const resp = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${ctx.bearerToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields: encodeFields(data) }),
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Firestore PATCH ${docPath} failed (${resp.status}): ${errText.slice(0, 240)}`);
  }
}

export async function fsDeleteDoc(
  ctx: ServerFirestoreContext,
  docPath: string
): Promise<void> {
  const resp = await fetch(docUrl(ctx, docPath), {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${ctx.bearerToken}` },
  });
  if (resp.status === 404) return;
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Firestore DELETE ${docPath} failed (${resp.status}): ${errText.slice(0, 240)}`);
  }
}

export async function fsCreateDocIfAbsent(
  ctx: ServerFirestoreContext,
  docPath: string,
  data: Record<string, unknown>
): Promise<boolean> {
  const url = `${docUrl(ctx, docPath)}?currentDocument.exists=false`;
  const resp = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${ctx.bearerToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields: encodeFields(data) }),
  });
  if (resp.status === 409 || resp.status === 400) {
    const txt = await resp.text().catch(() => '');
    if (/already exists|FAILED_PRECONDITION|ALREADY_EXISTS/i.test(txt)) {
      return false;
    }
    throw new Error(`Firestore createIfAbsent ${docPath} failed (${resp.status}): ${txt.slice(0, 200)}`);
  }
  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`Firestore createIfAbsent ${docPath} failed (${resp.status}): ${txt.slice(0, 200)}`);
  }
  return true;
}

function asStr(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val.trim() : fallback;
}

function asNum(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Loads strictly active, AI-safe tenant context from Firestore.
 * NEVER includes private merchant fields like `costPrice` or `ownerId` in product payloads.
 */
export async function loadTenantAIContext(
  ctx: ServerFirestoreContext,
  tenantId: string
): Promise<ServerTenantAIContext | null> {
  const tid = sanitizeDocId(tenantId);
  const tenantDoc = await fsGetDoc(ctx, `tenants/${tid}`);
  if (!tenantDoc) return null;

  const rawStatus = asStr(tenantDoc.status, 'active');
  const tenantStatus: ServerTenantAIContext['tenantStatus'] =
    rawStatus === 'deleted' ? 'deleted' : rawStatus === 'suspended' ? 'suspended' : 'active';
  const businessName = asStr(tenantDoc.businessName, 'SalesPilot Store');

  const [
    personalityDoc,
    aiAgentDoc,
    deliverySettingsDoc,
    productsDocs,
    kbBusiness,
    kbDelivery,
    kbReturn,
    kbPayment,
    kbInstructions,
    legacyKb,
    faqDocs,
  ] = await Promise.all([
    fsGetDoc(ctx, `tenants/${tid}/settings/aiPersonality`).catch(() => null),
    fsGetDoc(ctx, `tenants/${tid}/settings/aiAgent`).catch(() => null),
    fsGetDoc(ctx, `tenants/${tid}/settings/delivery`).catch(() => null),
    fsListCollection(ctx, `tenants/${tid}/products`, 150).catch(() => []),
    fsGetDoc(ctx, `tenants/${tid}/knowledgeBase/business`).catch(() => null),
    fsGetDoc(ctx, `tenants/${tid}/knowledgeBase/delivery`).catch(() => null),
    fsGetDoc(ctx, `tenants/${tid}/knowledgeBase/returnPolicy`).catch(() => null),
    fsGetDoc(ctx, `tenants/${tid}/knowledgeBase/paymentMethods`).catch(() => null),
    fsGetDoc(ctx, `tenants/${tid}/knowledgeBase/aiInstructions`).catch(() => null),
    fsGetDoc(ctx, `tenants/${tid}/settings/knowledgeBase`).catch(() => null),
    fsListCollection(ctx, `tenants/${tid}/faqs`, 80).catch(() => []),
  ]);

  // Global AI enablement: enabled only if neither aiPersonality nor aiAgent disables it
  const aiAgentEnabled = aiAgentDoc ? aiAgentDoc.enabled !== false : true;
  const personalityEnabled =
    personalityDoc && typeof personalityDoc.aiEnabled === 'boolean'
      ? personalityDoc.aiEnabled
      : true;

  const styleRaw = asStr(personalityDoc?.speakingStyle || aiAgentDoc?.tone, 'friendly');
  const speakingStyle: ServerAIPersonality['speakingStyle'] =
    styleRaw === 'professional' ||
    styleRaw === 'casual' ||
    styleRaw === 'formal' ||
    styleRaw === 'sales_oriented'
      ? styleRaw
      : styleRaw === 'sales_focused'
      ? 'sales_oriented'
      : 'friendly';

  const langRaw = asStr(personalityDoc?.responseLanguage || aiAgentDoc?.language, 'auto');
  const responseLanguage: ServerAIPersonality['responseLanguage'] =
    langRaw === 'bn' || langRaw === 'bn_only'
      ? 'bn'
      : langRaw === 'en' || langRaw === 'en_only'
      ? 'en'
      : langRaw === 'banglish'
      ? 'banglish'
      : 'auto';

  const lenRaw = asStr(personalityDoc?.responseLength, 'short');
  const responseLength: ServerAIPersonality['responseLength'] =
    lenRaw === 'medium' || lenRaw === 'detailed' ? lenRaw : 'short';

  const personality: ServerAIPersonality = {
    aiEnabled: Boolean(aiAgentEnabled && personalityEnabled),
    agentName: asStr(personalityDoc?.agentName, `${businessName} AI Assistant`),
    speakingStyle,
    responseLanguage,
    greetingMessage: asStr(
      personalityDoc?.greetingMessage || aiAgentDoc?.welcomeMessage,
      `আসসালামু আলাইকুম! ${businessName}-এ স্বাগতম। কীভাবে সাহায্য করতে পারি?`
    ),
    customInstructions: asStr(personalityDoc?.customInstructions || aiAgentDoc?.businessSummary, ''),
    responseLength,
    autoCollectOrder: aiAgentDoc ? aiAgentDoc.autoCollectOrder !== false : true,
    takeoverKeywords: asStr(aiAgentDoc?.takeoverKeywords, ''),
    autoReplyDelaySec: Math.min(15, Math.max(0, asNum(aiAgentDoc?.autoReplyDelaySec, 0))),
  };

  const delivery: ServerDeliverySettings = {
    insideDhakaCharge: Math.max(0, asNum(deliverySettingsDoc?.insideDhakaCharge, 80)),
    outsideDhakaCharge: Math.max(0, asNum(deliverySettingsDoc?.outsideDhakaCharge, 130)),
    freeDeliveryThreshold: Math.max(0, asNum(deliverySettingsDoc?.freeDeliveryThreshold, 0)),
    defaultDeliveryCharge: Math.max(0, asNum(deliverySettingsDoc?.defaultDeliveryCharge, 80)),
  };

  // STRICT AI SAFETY: Include only active products and explicitly OMIT costPrice & ownerId
  const products: ServerProduct[] = productsDocs
    .filter((p) => p.isActive !== false)
    .map((p) => {
      const regularPrice = Math.max(0, asNum(p.regularPrice, 0));
      const rawDiscount = typeof p.discountPrice === 'number' ? p.discountPrice : undefined;
      const discountPrice =
        rawDiscount !== undefined && rawDiscount > 0 && rawDiscount < regularPrice
          ? rawDiscount
          : undefined;
      const stockQuantity = Math.max(0, Math.round(asNum(p.stockQuantity ?? p.stockQty, 0)));
      const stockStatusRaw = asStr(p.stockStatus, stockQuantity > 0 ? 'in_stock' : 'out_of_stock');
      const stockStatus: ServerProduct['stockStatus'] =
        stockStatusRaw === 'low_stock' || stockStatusRaw === 'out_of_stock'
          ? stockStatusRaw
          : 'in_stock';
      const rawImgList = Array.isArray(p.productImages) ? p.productImages : [];
      const firstImg = typeof rawImgList[0] === 'string' ? rawImgList[0].trim() : '';
      const imageUrl = (firstImg || asStr(p.imageUrl, '')).slice(0, 500) || undefined;
      return {
        productId: sanitizeDocId(asStr(p.productId || p.__id)),
        tenantId: tid,
        productName: asStr(p.productName || p.name, 'Product'),
        productDescription: asStr(p.productDescription || p.description, '').slice(0, 600),
        category: asStr(p.category, ''),
        regularPrice,
        discountPrice,
        effectivePrice: discountPrice ?? regularPrice,
        stockQuantity,
        stockStatus,
        sku: asStr(p.sku, ''),
        deliveryChargeInside: Math.max(
          0,
          asNum(p.deliveryChargeInside, delivery.insideDhakaCharge)
        ),
        deliveryChargeOutside: Math.max(
          0,
          asNum(p.deliveryChargeOutside, delivery.outsideDhakaCharge)
        ),
        ...(imageUrl ? { imageUrl } : {}),
        isActive: true,
      };
    });

  const paymentParts: string[] = [];
  if (kbPayment) {
    if (kbPayment.cashOnDelivery) paymentParts.push('Cash on Delivery (COD)');
    if (kbPayment.bkash) {
      paymentParts.push(`bKash${kbPayment.bkashNote ? ` (${asStr(kbPayment.bkashNote)})` : ''}`);
    }
    if (kbPayment.nagad) {
      paymentParts.push(`Nagad${kbPayment.nagadNote ? ` (${asStr(kbPayment.nagadNote)})` : ''}`);
    }
    if (kbPayment.bankTransfer) {
      paymentParts.push(
        `Bank Transfer${kbPayment.bankTransferNote ? ` (${asStr(kbPayment.bankTransferNote)})` : ''}`
      );
    }
    if (kbPayment.otherMethods) paymentParts.push(asStr(kbPayment.otherMethods));
  }

  const structuredFaqs = faqDocs
    .map((f) => ({ question: asStr(f.question), answer: asStr(f.answer) }))
    .filter((f) => f.question && f.answer);

  const legacyFaqs = Array.isArray(legacyKb?.faqs)
    ? legacyKb.faqs
        .map((f) => {
          const obj = f as Record<string, unknown>;
          return { question: asStr(obj?.question), answer: asStr(obj?.answer) };
        })
        .filter((f) => f.question && f.answer)
    : [];

  const knowledgeBase: ServerKnowledgeBase = {
    businessName: asStr(kbBusiness?.businessName, businessName),
    businessDescription: asStr(
      kbBusiness?.businessDescription || legacyKb?.businessInfo,
      ''
    ).slice(0, 1200),
    businessAddress: asStr(kbBusiness?.businessAddress, ''),
    contactPhone: asStr(kbBusiness?.contactPhone, asStr(tenantDoc.phone, '')),
    operatingHours: asStr(kbBusiness?.operatingHours, ''),
    deliveryLocations: asStr(kbDelivery?.deliveryLocations, 'সারা বাংলাদেশ'),
    deliveryTime: asStr(kbDelivery?.deliveryTime, ''),
    deliveryChargesInfo: asStr(kbDelivery?.deliveryChargesInfo || legacyKb?.deliveryPolicy, ''),
    courierInfo: asStr(kbDelivery?.courierInfo, ''),
    returnConditions: asStr(kbReturn?.returnConditions || legacyKb?.returnPolicy, ''),
    refundPolicy: asStr(kbReturn?.refundPolicy, ''),
    exchangePolicy: asStr(kbReturn?.exchangePolicy, ''),
    paymentSummary:
      paymentParts.length > 0
        ? paymentParts.join(', ')
        : asStr(legacyKb?.paymentMethods, 'Cash on Delivery'),
    aiInstructions: asStr(kbInstructions?.instructions, ''),
    faqs: structuredFaqs.length > 0 ? structuredFaqs.slice(0, 30) : legacyFaqs.slice(0, 30),
  };

  return {
    tenantId: tid,
    tenantStatus,
    businessName,
    personality,
    delivery,
    products,
    knowledgeBase,
  };
}

export function applyPageSettingsToTenantContext(
  ctx: ServerTenantAIContext,
  pageSettings?: {
    customInstructions?: string;
    welcomeMessage?: string;
    businessNameOverride?: string;
    businessInfoOverride?: string;
    languageOverride?: 'inherit' | 'auto' | 'bn' | 'en' | 'banglish';
    connectedProductIds?: string[];
    autoReplyDelaySec?: number;
    autoCollectOrderOverride?: boolean;
  } | null
): ServerTenantAIContext {
  if (!pageSettings) return ctx;
  const mergedBusinessName = pageSettings.businessNameOverride?.trim() || ctx.businessName;
  const pageInstructions = pageSettings.customInstructions?.trim() || '';
  const mergedInstructions = pageInstructions
    ? [ctx.personality.customInstructions, `[Page "${mergedBusinessName}" custom instruction: ${pageInstructions}]`]
        .filter(Boolean)
        .join('\n\n')
    : ctx.personality.customInstructions;

  const nextLanguage: ServerAIPersonality['responseLanguage'] =
    pageSettings.languageOverride && pageSettings.languageOverride !== 'inherit'
      ? pageSettings.languageOverride
      : ctx.personality.responseLanguage;

  const pageBusinessInfo = pageSettings.businessInfoOverride?.trim() || '';
  const mergedBusinessDescription = pageBusinessInfo
    ? [ctx.knowledgeBase.businessDescription, `[Page "${mergedBusinessName}" info: ${pageBusinessInfo}]`]
        .filter(Boolean)
        .join('\n\n')
    : ctx.knowledgeBase.businessDescription;

  const linkedIds = Array.isArray(pageSettings.connectedProductIds)
    ? pageSettings.connectedProductIds.filter((id) => typeof id === 'string' && id.trim().length > 0)
    : [];
  const filteredProducts =
    linkedIds.length > 0
      ? ctx.products.filter((p) => linkedIds.includes(p.productId))
      : ctx.products;

  return {
    ...ctx,
    businessName: mergedBusinessName,
    products: filteredProducts,
    knowledgeBase: {
      ...ctx.knowledgeBase,
      businessName: mergedBusinessName,
      businessDescription: mergedBusinessDescription,
    },
    personality: {
      ...ctx.personality,
      responseLanguage: nextLanguage,
      greetingMessage: pageSettings.welcomeMessage?.trim() || ctx.personality.greetingMessage,
      customInstructions: mergedInstructions,
      autoReplyDelaySec:
        typeof pageSettings.autoReplyDelaySec === 'number'
          ? Math.min(15, Math.max(0, pageSettings.autoReplyDelaySec))
          : ctx.personality.autoReplyDelaySec,
      autoCollectOrder:
        typeof pageSettings.autoCollectOrderOverride === 'boolean'
          ? pageSettings.autoCollectOrderOverride
          : ctx.personality.autoCollectOrder,
    },
  };
}

export function buildConversationId(
  pageId: string,
  customerPsid: string,
  channel: 'facebook' | 'instagram' = 'facebook'
): string {
  const prefix = channel === 'instagram' ? 'ig' : 'fb';
  return sanitizeDocId(`${prefix}_${pageId}_${customerPsid}`);
}

export async function getOrCreateServerConversation(
  ctx: ServerFirestoreContext,
  input: {
    tenantId: string;
    pageId: string;
    customerPsid: string;
    channel?: 'facebook' | 'instagram';
    customerName?: string;
    customerProfilePic?: string;
  }
): Promise<ServerConversation> {
  const channel: 'facebook' | 'instagram' =
    input.channel === 'instagram' ? 'instagram' : 'facebook';
  const defaultCustomerName =
    channel === 'instagram' ? 'Instagram Customer' : 'Facebook Customer';
  const tid = sanitizeDocId(input.tenantId);
  const conversationId = buildConversationId(input.pageId, input.customerPsid, channel);
  const docPath = `tenants/${tid}/conversations/${conversationId}`;
  const existing = await fsGetDoc(ctx, docPath);

  if (existing) {
    return {
      conversationId,
      tenantId: tid,
      pageId: asStr(existing.pageId, input.pageId),
      customerPsid: asStr(existing.customerPsid, input.customerPsid),
      customerName: asStr(existing.customerName, input.customerName || defaultCustomerName),
      customerProfilePic: asStr(existing.customerProfilePic, input.customerProfilePic || ''),
      phone: asStr(existing.phone, ''),
      address: asStr(existing.address, ''),
      aiEnabled: existing.aiEnabled !== false,
      pauseReason: (asStr(existing.pauseReason, '') as ServerConversation['pauseReason']) || '',
      humanTakeoverUntil: asStr(existing.humanTakeoverUntil, ''),
      lastHumanReplyAt: asStr(existing.lastHumanReplyAt, ''),
      lastMessageText: asStr(existing.lastMessageText, ''),
      lastMessageSender:
        (asStr(existing.lastMessageSender, 'customer') as ServerConversation['lastMessageSender']) ||
        'customer',
      lastMessageAt: asStr(existing.lastMessageAt, ''),
      lastCustomerMessageAt: asStr(existing.lastCustomerMessageAt, ''),
      unreadCount: Math.max(0, Math.round(asNum(existing.unreadCount, 0))),
      createdAt: asStr(existing.createdAt, new Date().toISOString()),
      updatedAt: asStr(existing.updatedAt, new Date().toISOString()),
    };
  }

  const nowIso = new Date().toISOString();
  const payload = {
    conversationId,
    tenantId: tid,
    ownerId: tid,
    pageId: sanitizeDocId(input.pageId),
    channel,
    customerPsid: input.customerPsid.slice(0, 128),
    customerName: (input.customerName || defaultCustomerName).slice(0, 140),
    customerProfilePic: (input.customerProfilePic || '').slice(0, 800),
    phone: '',
    address: '',
    aiEnabled: true,
    pauseReason: '',
    humanTakeoverUntil: '',
    lastHumanReplyAt: '',
    lastCustomerMessageAt: '',
    lastMessageText: '',
    lastMessageSender: 'customer',
    lastMessageAt: fsTimestamp(nowIso),
    unreadCount: 0,
    createdAt: fsTimestamp(nowIso),
    updatedAt: fsTimestamp(nowIso),
  };

  await fsPatchDoc(ctx, docPath, payload);
  return {
    conversationId,
    tenantId: tid,
    pageId: sanitizeDocId(input.pageId),
    customerPsid: input.customerPsid.slice(0, 128),
    customerName: (input.customerName || defaultCustomerName).slice(0, 140),
    customerProfilePic: (input.customerProfilePic || '').slice(0, 800),
    phone: '',
    address: '',
    aiEnabled: true,
    pauseReason: '',
    humanTakeoverUntil: '',
    lastHumanReplyAt: '',
    lastCustomerMessageAt: '',
    lastMessageText: '',
    lastMessageSender: 'customer',
    lastMessageAt: nowIso,
    unreadCount: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function saveServerConversationMessage(
  ctx: ServerFirestoreContext,
  msg: Omit<ServerConversationMessage, 'messageId' | 'timestamp'> & {
    messageId?: string;
    timestamp?: string;
  }
): Promise<ServerConversationMessage> {
  const tid = sanitizeDocId(msg.tenantId);
  const cid = sanitizeDocId(msg.conversationId);
  const messageId = sanitizeDocId(
    msg.messageId || `msg_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`
  );
  const nowIso = msg.timestamp || new Date().toISOString();
  const docPath = `tenants/${tid}/conversations/${cid}/messages/${messageId}`;

  await fsPatchDoc(ctx, docPath, {
    messageId,
    conversationId: cid,
    tenantId: tid,
    ownerId: tid,
    senderType: msg.senderType,
    text: msg.text.slice(0, 4000),
    aiGenerated: Boolean(msg.aiGenerated),
    facebookMessageId: msg.facebookMessageId.slice(0, 200),
    deliveryStatus: msg.deliveryStatus,
    errorCode: msg.errorCode.slice(0, 64),
    orderCreatedId: msg.orderCreatedId.slice(0, 128),
    timestamp: fsTimestamp(nowIso),
  });

  return {
    messageId,
    conversationId: cid,
    tenantId: tid,
    senderType: msg.senderType,
    text: msg.text.slice(0, 4000),
    aiGenerated: Boolean(msg.aiGenerated),
    facebookMessageId: msg.facebookMessageId.slice(0, 200),
    deliveryStatus: msg.deliveryStatus,
    errorCode: msg.errorCode.slice(0, 64),
    orderCreatedId: msg.orderCreatedId.slice(0, 128),
    timestamp: nowIso,
  };
}

export async function listRecentServerMessages(
  ctx: ServerFirestoreContext,
  tenantId: string,
  conversationId: string,
  limitCount = 16
): Promise<ServerConversationMessage[]> {
  const tid = sanitizeDocId(tenantId);
  const cid = sanitizeDocId(conversationId);
  const docs = await fsListCollection(ctx, `tenants/${tid}/conversations/${cid}/messages`, 120);
  const mapped: ServerConversationMessage[] = docs.map((d) => ({
    messageId: asStr(d.messageId || d.__id),
    conversationId: cid,
    tenantId: tid,
    senderType:
      d.senderType === 'ai' || d.senderType === 'human' ? d.senderType : 'customer',
    text: asStr(d.text, ''),
    aiGenerated: Boolean(d.aiGenerated),
    facebookMessageId: asStr(d.facebookMessageId, ''),
    deliveryStatus:
      d.deliveryStatus === 'sent' ||
      d.deliveryStatus === 'failed' ||
      d.deliveryStatus === 'pending'
        ? d.deliveryStatus
        : 'received',
    errorCode: asStr(d.errorCode, ''),
    orderCreatedId: asStr(d.orderCreatedId, ''),
    timestamp: asStr(d.timestamp, ''),
  }));
  mapped.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  return mapped.slice(-limitCount);
}

export async function claimWebhookEventId(
  ctx: ServerFirestoreContext,
  tenantId: string,
  eventId: string,
  eventType: string
): Promise<boolean> {
  const tid = sanitizeDocId(tenantId);
  const eid = sanitizeDocId(eventId);
  return fsCreateDocIfAbsent(ctx, `tenants/${tid}/webhookEvents/${eid}`, {
    eventId: eid,
    tenantId: tid,
    eventType: eventType.slice(0, 48),
    receivedAt: fsTimestamp(),
  });
}

// ---- Atomic Firestore REST Transaction Primitives (Phase 7 Credit & Payment Ledger) ----

export function fsDocResourceName(ctx: ServerFirestoreContext, docPath: string): string {
  return `projects/${ctx.projectId}/databases/${ctx.databaseId}/documents/${docPath}`;
}

function fsBaseUrl(ctx: ServerFirestoreContext): string {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    ctx.projectId
  )}/databases/${encodeURIComponent(ctx.databaseId)}/documents`;
}

export interface FsTxDocResult {
  exists: boolean;
  data: Record<string, unknown> | null;
  updateTime?: string;
}

export interface FsTxWrite {
  type: 'set' | 'patch' | 'createIfAbsent';
  docPath: string;
  data: Record<string, unknown>;
  updateMaskFields?: string[];
  expectedUpdateTime?: string;
}

export class FsTxConflictError extends Error {
  constructor(message = 'Firestore transaction conflict') {
    super(message);
    this.name = 'FsTxConflictError';
  }
}

export async function fsBeginTransaction(ctx: ServerFirestoreContext): Promise<string> {
  const resp = await fetch(`${fsBaseUrl(ctx)}:beginTransaction`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ctx.bearerToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ options: { readWrite: {} } }),
  });
  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`Firestore beginTransaction failed (${resp.status}): ${txt.slice(0, 200)}`);
  }
  const json = (await resp.json()) as { transaction?: string };
  if (!json.transaction) {
    throw new Error('Firestore beginTransaction did not return transaction token');
  }
  return json.transaction;
}

export async function fsRollbackTransaction(
  ctx: ServerFirestoreContext,
  transaction: string
): Promise<void> {
  await fetch(`${fsBaseUrl(ctx)}:rollback`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ctx.bearerToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ transaction }),
  }).catch(() => {});
}

export async function fsTransactGetDoc(
  ctx: ServerFirestoreContext,
  docPath: string,
  transaction: string
): Promise<FsTxDocResult> {
  const url = `${docUrl(ctx, docPath)}?transaction=${encodeURIComponent(transaction)}`;
  const resp = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${ctx.bearerToken}` },
  });
  if (resp.status === 404) {
    return { exists: false, data: null };
  }
  if (resp.status === 409) {
    throw new FsTxConflictError(`Read conflict on ${docPath}`);
  }
  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`Firestore tx GET ${docPath} failed (${resp.status}): ${txt.slice(0, 200)}`);
  }
  const json = (await resp.json()) as {
    name?: string;
    fields?: Record<string, FirestoreValue>;
    updateTime?: string;
  };
  return {
    exists: true,
    data: decodeFirestoreDoc(json),
    updateTime: json.updateTime,
  };
}

export async function fsCommitTransaction(
  ctx: ServerFirestoreContext,
  transaction: string,
  writes: FsTxWrite[]
): Promise<void> {
  const payloadWrites = writes.map((w) => {
    const docObj: Record<string, unknown> = {
      name: fsDocResourceName(ctx, w.docPath),
      fields: encodeFields(w.data),
    };
    const entry: Record<string, unknown> = { update: docObj };
    if (w.type === 'patch' && w.updateMaskFields && w.updateMaskFields.length > 0) {
      entry.updateMask = { fieldPaths: w.updateMaskFields };
    }
    if (w.type === 'createIfAbsent') {
      entry.currentDocument = { exists: false };
    } else if (w.expectedUpdateTime) {
      entry.currentDocument = { updateTime: w.expectedUpdateTime };
    }
    return entry;
  });

  const resp = await fetch(`${fsBaseUrl(ctx)}:commit`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ctx.bearerToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ transaction, writes: payloadWrites }),
  });

  if (resp.status === 409 || resp.status === 412) {
    const txt = await resp.text().catch(() => '');
    throw new FsTxConflictError(`Commit conflict (${resp.status}): ${txt.slice(0, 200)}`);
  }
  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    if (/ABORTED|ALREADY_EXISTS|FAILED_PRECONDITION/i.test(txt)) {
      throw new FsTxConflictError(`Commit precondition conflict: ${txt.slice(0, 200)}`);
    }
    throw new Error(`Firestore commit failed (${resp.status}): ${txt.slice(0, 240)}`);
  }
}

export async function fsRunTransaction<T>(
  ctx: ServerFirestoreContext,
  fn: (tx: {
    get: (docPath: string) => Promise<FsTxDocResult>;
  }) => Promise<{ result: T; writes: FsTxWrite[] }>,
  maxAttempts = 5
): Promise<T> {
  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const txToken = await fsBeginTransaction(ctx);
    try {
      const { result, writes } = await fn({
        get: (docPath: string) => fsTransactGetDoc(ctx, docPath, txToken),
      });
      if (writes.length > 0) {
        await fsCommitTransaction(ctx, txToken, writes);
      } else {
        await fsRollbackTransaction(ctx, txToken);
      }
      return result;
    } catch (err) {
      lastErr = err;
      await fsRollbackTransaction(ctx, txToken);
      if (err instanceof FsTxConflictError && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 35 * attempt + Math.floor(Math.random() * 40)));
        continue;
      }
      throw err;
    }
  }
  throw lastErr || new Error('Firestore transaction exhausted retries');
}

