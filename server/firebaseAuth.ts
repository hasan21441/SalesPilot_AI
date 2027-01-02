import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Request } from 'express';

const __authModuleDir = path.dirname(fileURLToPath(import.meta.url));

const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

interface CachedCerts {
  certs: Record<string, string>;
  expiresAt: number;
}

let cachedCerts: CachedCerts | null = null;

interface FirebaseAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

export function readFirebaseConfig(): { projectId: string; databaseId: string } {
  const candidatePaths = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(__authModuleDir, '..', 'firebase-applet-config.json'),
  ];

  let fileProjectId = '';
  let fileDatabaseId = '';
  for (const cfgPath of candidatePaths) {
    try {
      if (!fs.existsSync(cfgPath)) continue;
      const raw = fs.readFileSync(cfgPath, 'utf8');
      const parsed = JSON.parse(raw) as FirebaseAppletConfig;
      if (typeof parsed.projectId === 'string' && parsed.projectId.trim()) {
        fileProjectId = parsed.projectId.trim();
      }
      if (typeof parsed.firestoreDatabaseId === 'string' && parsed.firestoreDatabaseId.trim()) {
        fileDatabaseId = parsed.firestoreDatabaseId.trim();
      }
      if (fileProjectId) break;
    } catch {
      // Try next path or environment variable fallback
    }
  }

  const envProjectId = (
    process.env['FIREBASE_ADMIN_PROJECT_ID'] ||
    process.env['FIREBASE_PROJECT_ID'] ||
    process.env['VITE_FIREBASE_PROJECT_ID'] ||
    ''
  ).trim();
  const envDatabaseId = (
    process.env['FIREBASE_DATABASE_ID'] ||
    process.env['VITE_FIREBASE_DATABASE_ID'] ||
    ''
  ).trim();

  return {
    projectId: fileProjectId || envProjectId,
    databaseId: fileDatabaseId || envDatabaseId || '(default)',
  };
}

function base64UrlToBuffer(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

async function fetchGoogleSecureTokenCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && cachedCerts && cachedCerts.expiresAt > now) {
    return cachedCerts.certs;
  }
  const resp = await fetch(FIREBASE_CERTS_URL, {
    signal: AbortSignal.timeout(10_000),
  });
  if (!resp.ok) {
    throw new Error('Could not fetch Google token signing certificates');
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const ttlSec = maxAgeMatch ? Math.min(86400, Math.max(60, Number(maxAgeMatch[1]))) : 3600;
  const certs = (await resp.json()) as Record<string, string>;
  cachedCerts = { certs, expiresAt: now + ttlSec * 1000 };
  return certs;
}

export interface VerifiedFirebaseUser {
  ok: true;
  uid: string;
  email: string;
  emailVerified: boolean;
  rawToken: string;
  role?: string;
  superAdminClaim: boolean;
}

export interface VerifiedFirebaseFailure {
  ok: false;
  status: number;
  error: string;
}

/**
 * Cryptographically verifies a Firebase ID token using Google's public x509 certs.
 * Requires no IAM permissions or service account key and works on every Firebase project.
 */
export async function verifyFirebaseBearerToken(
  req: Request
): Promise<VerifiedFirebaseUser | VerifiedFirebaseFailure> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    return {
      ok: false,
      status: 401,
      error: 'অনুগ্রহ করে প্রথমে আপনার অ্যাকাউন্টে লগইন করুন।',
    };
  }
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3 || token.length > 8192) {
    return { ok: false, status: 401, error: 'অবৈধ অথেনটিকেশন টোকেন।' };
  }

  const { projectId } = readFirebaseConfig();
  if (!projectId) {
    return { ok: false, status: 500, error: 'Firebase project কনফিগারেশন পাওয়া যায়নি।' };
  }

  try {
    const header = JSON.parse(base64UrlToBuffer(parts[0]).toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
      return { ok: false, status: 401, error: 'টোকেন স্বাক্ষর পদ্ধতি সমর্থিত নয়।' };
    }

    let certs = await fetchGoogleSecureTokenCerts(false);
    let cert = certs[header.kid];
    if (!cert) {
      certs = await fetchGoogleSecureTokenCerts(true);
      cert = certs[header.kid];
    }
    if (!cert) {
      return { ok: false, status: 401, error: 'টোকেন যাচাই সার্টিফিকেট পাওয়া যায়নি।' };
    }

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    if (!verifier.verify(cert, base64UrlToBuffer(parts[2]))) {
      return { ok: false, status: 401, error: 'টোকেন সিগনেচার যাচাই ব্যর্থ হয়েছে।' };
    }

    const payload = JSON.parse(base64UrlToBuffer(parts[1]).toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      email?: string;
      email_verified?: boolean;
      role?: unknown;
      superAdmin?: unknown;
      admin?: unknown;
    };

    const nowSec = Math.floor(Date.now() / 1000);
    const expectedIss = `https://securetoken.google.com/${projectId}`;
    if (payload.aud !== projectId || payload.iss !== expectedIss) {
      return { ok: false, status: 401, error: 'টোকেন এই প্রজেক্টের জন্য বৈধ নয়।' };
    }
    if (!payload.sub || typeof payload.exp !== 'number' || payload.exp <= nowSec) {
      return { ok: false, status: 401, error: 'সেশনের মেয়াদ শেষ হয়ে গেছে। আবার লগইন করুন।' };
    }
    if (typeof payload.iat === 'number' && payload.iat > nowSec + 300) {
      return { ok: false, status: 401, error: 'অবৈধ টোকেন ইস্যু সময়।' };
    }

    const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
    const role = typeof payload.role === 'string' ? payload.role.trim().toLowerCase() : undefined;
    const superAdminClaim =
      payload.superAdmin === true ||
      payload.admin === true ||
      role === 'super_admin' ||
      role === 'superadmin';

    return {
      ok: true,
      uid: payload.sub,
      email,
      emailVerified: Boolean(payload.email_verified),
      rawToken: token,
      role,
      superAdminClaim,
    };
  } catch {
    return { ok: false, status: 401, error: 'পরিচয় যাচাই করা যায়নি। আবার লগইন করুন।' };
  }
}

export async function verifyAdminBearerToken(
  req: Request,
  allowedEmails: string[]
): Promise<{ ok: true; uid: string; email: string } | VerifiedFirebaseFailure> {
  const verified = await verifyFirebaseBearerToken(req);
  if (!verified.ok) return verified;
  if (!verified.emailVerified || !verified.email) {
    return { ok: false, status: 403, error: 'ইমেইল যাচাইকৃত নয়। অ্যাডমিন অ্যাক্সেস প্রত্যাখ্যাত।' };
  }
  if (!allowedEmails.includes(verified.email)) {
    return {
      ok: false,
      status: 403,
      error: 'এই অ্যাকাউন্টটির অ্যাডমিন প্যানেল ব্যবহারের অনুমতি নেই।',
    };
  }
  return { ok: true, uid: verified.uid, email: verified.email };
}

function getFirestoreDocUrl(docPath: string): string {
  const { projectId, databaseId } = readFirebaseConfig();
  const safePath = docPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents/${safePath}`;
}

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
}

/**
 * Fetches the authenticated user's trusted `tenantId` from Firestore `users/{uid}`
 * using the caller's own Firebase ID token (so Firestore Security Rules are enforced).
 * Never trusts tenantId submitted by the frontend.
 */
export async function resolveTrustedTenantId(
  uid: string,
  rawIdToken: string
): Promise<{ ok: true; tenantId: string } | { ok: false; status: number; error: string }> {
  const safeUid = sanitizeId(uid);
  if (!safeUid) {
    return { ok: false, status: 400, error: 'অবৈধ ইউজার আইডি।' };
  }

  try {
    const resp = await fetch(getFirestoreDocUrl(`users/${safeUid}`), {
      method: 'GET',
      headers: { Authorization: `Bearer ${rawIdToken}` },
    });

    if (resp.status === 404) {
      // Fallback strictly to caller's own verified UID (matches Phase 2 tenantId == uid invariant)
      return { ok: true, tenantId: safeUid };
    }

    if (!resp.ok) {
      return { ok: false, status: 403, error: 'ব্যবহারকারীর প্রোফাইল যাচাই করা যায়নি।' };
    }

    const docJson = (await resp.json()) as {
      fields?: {
        tenantId?: { stringValue?: string };
        status?: { stringValue?: string };
      };
    };

    const userStatus = docJson.fields?.status?.stringValue;
    if (userStatus === 'suspended') {
      return { ok: false, status: 403, error: 'আপনার অ্যাকাউন্টটি সাময়িকভাবে স্থগিত করা হয়েছে।' };
    }
    if (userStatus === 'deleted') {
      return { ok: false, status: 403, error: 'এই অ্যাকাউন্টটি মুছে ফেলা হয়েছে। সহায়তার জন্য অ্যাডমিনের সাথে যোগাযোগ করুন।' };
    }

    const profileTenantId = docJson.fields?.tenantId?.stringValue?.trim();
    const resolvedTid =
      profileTenantId && /^[a-zA-Z0-9_-]{1,128}$/.test(profileTenantId) ? profileTenantId : safeUid;

    // Also verify tenants/{resolvedTid} status so suspended/deleted tenants are always blocked
    const tenantResp = await fetch(getFirestoreDocUrl(`tenants/${resolvedTid}`), {
      method: 'GET',
      headers: { Authorization: `Bearer ${rawIdToken}` },
    }).catch(() => null);
    if (tenantResp && tenantResp.ok) {
      const tenantJson = (await tenantResp.json()) as {
        fields?: { status?: { stringValue?: string } };
      };
      const tStatus = tenantJson.fields?.status?.stringValue;
      if (tStatus === 'suspended') {
        return { ok: false, status: 403, error: 'আপনার অ্যাকাউন্টটি সাময়িকভাবে স্থগিত করা হয়েছে।' };
      }
      if (tStatus === 'deleted') {
        return { ok: false, status: 403, error: 'এই অ্যাকাউন্টটি মুছে ফেলা হয়েছে। সহায়তার জন্য অ্যাডমিনের সাথে যোগাযোগ করুন।' };
      }
    }

    return { ok: true, tenantId: resolvedTid };
  } catch {
    return { ok: false, status: 500, error: 'প্রোফাইল তথ্য লোড করতে সমস্যা হয়েছে।' };
  }
}

export interface FacebookPageFirestoreMetadata {
  pageId: string;
  pageName: string;
  pagePicture: string;
  pageCategory: string;
  connectedBy: string;
  tenantId: string;
  ownerId: string;
  connectionStatus:
    | 'Connected'
    | 'Token Expired'
    | 'Reauthorization Required'
    | 'Permission Missing'
    | 'Disconnected';
  grantedPermissions: string[];
  pageTasks: string[];
  tokenSecretReference: string;
  tokenExpiresAt: string;
  lastTokenValidationAt: string;
  aiAgentEnabled: boolean;
}

function toStringArrayField(values: string[]) {
  return {
    arrayValue: {
      values: values.slice(0, 20).map((v) => ({ stringValue: String(v).slice(0, 80) })),
    },
  };
}

/**
 * Writes ONLY non-secret Facebook Page metadata to `tenants/{tenantId}/facebookPages/{pageId}`
 * using the caller's own verified Firebase ID token (so Firestore Security Rules validate every write).
 * Never passes access tokens or encrypted ciphertexts to Firestore client collections.
 */
export async function syncFacebookPageMetadataToFirestore(
  meta: FacebookPageFirestoreMetadata,
  rawIdToken: string,
  options?: { preserveConnectedAt?: boolean }
): Promise<{ ok: boolean; status: number; error?: string }> {
  const safeTenantId = sanitizeId(meta.tenantId);
  const safePageId = sanitizeId(meta.pageId);
  const docUrl = getFirestoreDocUrl(`tenants/${safeTenantId}/facebookPages/${safePageId}`);
  const nowIso = new Date().toISOString();

  const existingDoc = options?.preserveConnectedAt
    ? await fetchExistingFacebookPageDoc(docUrl, rawIdToken)
    : null;

  const mutableFields = {
    pageName: { stringValue: meta.pageName.slice(0, 160) },
    pagePicture: { stringValue: meta.pagePicture.slice(0, 800) },
    pageCategory: { stringValue: meta.pageCategory.slice(0, 120) },
    connectionStatus: { stringValue: meta.connectionStatus },
    grantedPermissions: toStringArrayField(meta.grantedPermissions),
    pageTasks: toStringArrayField(meta.pageTasks),
    tokenSecretReference: { stringValue: meta.tokenSecretReference.slice(0, 128) },
    tokenExpiresAt: { stringValue: meta.tokenExpiresAt.slice(0, 64) },
    lastTokenValidationAt: { stringValue: meta.lastTokenValidationAt.slice(0, 64) },
    aiAgentEnabled: { booleanValue: Boolean(meta.aiAgentEnabled) },
    updatedAt: { timestampValue: nowIso },
  };

  const fields = existingDoc
    ? mutableFields
    : {
        pageId: { stringValue: safePageId },
        ...mutableFields,
        connectedBy: { stringValue: sanitizeId(meta.connectedBy) },
        tenantId: { stringValue: safeTenantId },
        ownerId: { stringValue: sanitizeId(meta.ownerId) },
        connectedAt: { timestampValue: nowIso },
      };

  const targetUrl = existingDoc
    ? `${docUrl}?${Object.keys(mutableFields)
        .map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`)
        .join('&')}`
    : docUrl;

  try {
    const resp = await fetch(targetUrl, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${rawIdToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ fields }),
    });
    if (!resp.ok) {
      return {
        ok: false,
        status: resp.status,
        error: 'Firestore-এ পেজের তথ্য সংরক্ষণ করা যায়নি।',
      };
    }
    return { ok: true, status: 200 };
  } catch {
    return {
      ok: false,
      status: 500,
      error: 'Firestore সংযোগে সমস্যা হয়েছে।',
    };
  }
}

async function fetchExistingFacebookPageDoc(docUrl: string, rawIdToken: string): Promise<boolean> {
  try {
    const resp = await fetch(docUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${rawIdToken}` },
    });
    return resp.ok;
  } catch {
    return false;
  }
}
