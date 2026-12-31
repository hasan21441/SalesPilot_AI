import type { Request } from 'express';
import { verifyFirebaseBearerToken, type VerifiedFirebaseFailure } from './firebaseAuth.ts';
import { buildCallerContext, fsGetDoc, getAdminContext, sanitizeDocId } from './firestoreAdmin.ts';

/**
 * Unified Server-Controlled Super Admin Authorization (Phase 8).
 *
 * Security invariants:
 * - Never trusts role flags or admin IDs sent in request body/headers/query params.
 * - Requires cryptographically verified Firebase RS256 ID token + email_verified === true.
 * - Authorizes via server-controlled sources ONLY:
 *   1. Firebase Auth Custom Claim (`superAdmin === true`, `admin === true`, or `role === 'super_admin'`)
 *   2. Server environment allowlist (`SUPER_ADMIN_EMAILS`, `ADMIN_EMAILS`, or primary admin email)
 *   3. Server-verified `admins/{uid}` document in Firestore (which only existing admins can create)
 */

export const PRIMARY_SUPER_ADMIN_EMAIL = 'rahmanhasanur01@gmail.com';

export type SuperAdminAuthMethod = 'custom_claim' | 'env_allowlist' | 'firestore_admin';

export interface VerifiedSuperAdmin {
  ok: true;
  uid: string;
  email: string;
  rawToken: string;
  authMethod: SuperAdminAuthMethod;
}

export function getAllowedSuperAdminEmails(): string[] {
  const combined = [
    process.env['SUPER_ADMIN_EMAILS'] || '',
    process.env['ADMIN_EMAILS'] || '',
  ]
    .join(',')
    .split(/[,;\s]+/)
    .map((e) => e.trim().replace(/^["']|["']$/g, '').toLowerCase())
    .filter((e) => e.includes('@') && e.length <= 180);

  return Array.from(new Set([PRIMARY_SUPER_ADMIN_EMAIL.toLowerCase(), ...combined]));
}

export async function verifySuperAdminRequest(
  req: Request
): Promise<VerifiedSuperAdmin | VerifiedFirebaseFailure> {
  const verified = await verifyFirebaseBearerToken(req);
  if (!verified.ok) return verified;

  if (!verified.emailVerified || !verified.email) {
    return {
      ok: false,
      status: 403,
      error: 'ইমেইল যাচাইকৃত নয়। Super Admin অ্যাক্সেস প্রত্যাখ্যাত হয়েছে।',
    };
  }

  // 1. Firebase Custom Claim (cryptographically signed inside Google ID token)
  if (verified.superAdminClaim) {
    return {
      ok: true,
      uid: verified.uid,
      email: verified.email,
      rawToken: verified.rawToken,
      authMethod: 'custom_claim',
    };
  }

  // 2. Server-side environment allowlist + primary admin email
  const allowedEmails = getAllowedSuperAdminEmails();
  if (allowedEmails.includes(verified.email)) {
    return {
      ok: true,
      uid: verified.uid,
      email: verified.email,
      rawToken: verified.rawToken,
      authMethod: 'env_allowlist',
    };
  }

  // 3. Trusted Firestore `admins/{uid}` lookup (client cannot create this doc unless already admin)
  try {
    const safeUid = sanitizeDocId(verified.uid);
    const adminCtx = await getAdminContext().catch(() => null);
    const lookupCtx = adminCtx || buildCallerContext(verified.rawToken);
    const adminDoc = await fsGetDoc(lookupCtx, `admins/${safeUid}`);
    if (adminDoc && (adminDoc.uid === safeUid || adminDoc.__id === safeUid)) {
      return {
        ok: true,
        uid: verified.uid,
        email: verified.email,
        rawToken: verified.rawToken,
        authMethod: 'firestore_admin',
      };
    }
  } catch {
    // Fall through to strict deny
  }

  return {
    ok: false,
    status: 403,
    error: 'এই অ্যাকাউন্টটির Super Admin প্যানেল ব্যবহারের অনুমতি নেই।',
  };
}
