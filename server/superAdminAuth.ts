import type { Request } from 'express';
import { verifyFirebaseBearerToken, type VerifiedFirebaseFailure } from './firebaseAuth.ts';
import { buildCallerContext, fsGetDoc, getAdminContext, sanitizeDocId } from './firestoreAdmin.ts';

/**
 * Unified Server-Controlled Admin & Super Admin Role-Based Authorization (RBAC).
 *
 * Security invariants:
 * - Never trusts role flags or admin IDs sent in request body/headers/query params.
 * - Requires cryptographically verified Firebase RS256 ID token + email_verified === true.
 * - Authorizes via server-controlled sources ONLY:
 *   1. Firebase Auth Custom Claim (`superAdmin === true`, `admin === true`, or `role` in ['super_admin', 'admin', 'support_admin'])
 *   2. Server environment allowlist (`SUPER_ADMIN_EMAILS`, `ADMIN_EMAILS`, or primary admin email)
 *   3. Server-verified `admins/{uid}` document in Firestore
 */

export const PRIMARY_SUPER_ADMIN_EMAIL = 'rahmanhasanur01@gmail.com';

export type AdminRole = 'super_admin' | 'admin' | 'support_admin';

export type SuperAdminAuthMethod = 'custom_claim' | 'env_allowlist' | 'firestore_admin';

export interface VerifiedSuperAdmin {
  ok: true;
  uid: string;
  email: string;
  role: AdminRole;
  rawToken: string;
  authMethod: SuperAdminAuthMethod;
}

export const ALL_ADMIN_ROLES: readonly AdminRole[] = ['super_admin', 'admin', 'support_admin'];
export const OPERATIONAL_ADMIN_ROLES: readonly AdminRole[] = ['super_admin', 'admin'];
export const SUPER_ADMIN_ONLY_ROLES: readonly AdminRole[] = ['super_admin'];

export function normalizeAdminRole(raw: unknown, fallback: AdminRole = 'admin'): AdminRole {
  const clean = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (clean === 'super_admin' || clean === 'superadmin') return 'super_admin';
  if (clean === 'support_admin' || clean === 'support') return 'support_admin';
  if (clean === 'admin') return 'admin';
  return fallback;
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
  req: Request,
  allowedRoles: readonly AdminRole[] = ALL_ADMIN_ROLES
): Promise<VerifiedSuperAdmin | VerifiedFirebaseFailure> {
  const verified = await verifyFirebaseBearerToken(req);
  if (!verified.ok) return verified;

  if (!verified.emailVerified || !verified.email) {
    return {
      ok: false,
      status: 403,
      error: 'ইমেইল যাচাইকৃত নয়। Admin অ্যাক্সেস প্রত্যাখ্যাত হয়েছে।',
    };
  }

  let resolved: VerifiedSuperAdmin | null = null;

  // 1. Firebase Custom Claim (cryptographically signed inside Google ID token)
  if (verified.superAdminClaim) {
    resolved = {
      ok: true,
      uid: verified.uid,
      email: verified.email,
      role: 'super_admin',
      rawToken: verified.rawToken,
      authMethod: 'custom_claim',
    };
  } else if (verified.role === 'admin' || verified.role === 'support_admin') {
    resolved = {
      ok: true,
      uid: verified.uid,
      email: verified.email,
      role: verified.role,
      rawToken: verified.rawToken,
      authMethod: 'custom_claim',
    };
  }

  // 2. Server-side environment allowlist + primary admin email
  if (!resolved) {
    const allowedEmails = getAllowedSuperAdminEmails();
    if (allowedEmails.includes(verified.email)) {
      resolved = {
        ok: true,
        uid: verified.uid,
        email: verified.email,
        role: 'super_admin',
        rawToken: verified.rawToken,
        authMethod: 'env_allowlist',
      };
    }
  }

  // 3. Trusted Firestore `admins/{uid}` lookup
  if (!resolved) {
    try {
      const safeUid = sanitizeDocId(verified.uid);
      const adminCtx = await getAdminContext().catch(() => null);
      const lookupCtx = adminCtx || buildCallerContext(verified.rawToken);
      const adminDoc = await fsGetDoc(lookupCtx, `admins/${safeUid}`);
      if (adminDoc && (adminDoc.uid === safeUid || adminDoc.__id === safeUid) && adminDoc.disabled !== true) {
        // Legacy docs created prior to RBAC rollouts default to 'super_admin' if `role` is absent
        const docRole = normalizeAdminRole(adminDoc.role, 'super_admin');
        resolved = {
          ok: true,
          uid: verified.uid,
          email: verified.email,
          role: docRole,
          rawToken: verified.rawToken,
          authMethod: 'firestore_admin',
        };
      }
    } catch {
      // Fall through to strict deny
    }
  }

  if (!resolved) {
    return {
      ok: false,
      status: 403,
      error: 'এই অ্যাকাউন্টটির Admin প্যানেল ব্যবহারের অনুমতি নেই।',
    };
  }

  if (!allowedRoles.includes(resolved.role)) {
    const roleLabel =
      resolved.role === 'support_admin'
        ? 'Support Admin'
        : resolved.role === 'admin'
        ? 'Admin'
        : 'Super Admin';
    return {
      ok: false,
      status: 403,
      error: `আপনার বর্তমান রোল (${roleLabel}) এই অ্যাকশনের জন্য অনুমোদিত নয়।`,
    };
  }

  return resolved;
}
