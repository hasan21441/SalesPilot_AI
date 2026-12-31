import type { User } from 'firebase/auth';
import { auth } from './firebase';

/**
 * Resolves the active Firebase User after Auth persistence restoration finishes.
 * Never reads or stores tokens in localStorage/sessionStorage — Firebase SDK
 * manages persistence and refresh tokens securely.
 */
export async function resolveActiveFirebaseUser(explicitUser?: User | null): Promise<User | null> {
  if (explicitUser) return explicitUser;
  if (typeof auth.authStateReady === 'function') {
    await auth.authStateReady().catch(() => {});
  }
  return auth.currentUser;
}

/**
 * Fetches a protected backend endpoint with a Firebase ID token Bearer header.
 * If the backend responds 401 (expired/stale token), safely forces a single
 * Firebase token refresh via `user.getIdToken(true)` and retries once.
 */
export async function fetchWithFirebaseAuth(
  url: string,
  init: RequestInit = {},
  options?: { user?: User | null; notSignedInMessage?: string }
): Promise<Response> {
  const user = await resolveActiveFirebaseUser(options?.user);
  if (!user) {
    throw new Error(options?.notSignedInMessage || 'অনুগ্রহ করে প্রথমে আপনার অ্যাকাউন্টে লগইন করুন।');
  }

  const execute = async (forceRefresh: boolean): Promise<Response> => {
    const token = await user.getIdToken(forceRefresh);
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    return fetch(url, {
      ...init,
      headers,
    });
  };

  const firstResp = await execute(false);
  if (firstResp.status === 401) {
    return execute(true);
  }
  return firstResp;
}

const RETURN_TO_KEY = 'salespilot_return_to_v1';

/**
 * Validates and persists a safe in-app redirect path (strictly `/dashboard*`
 * or `/super-admin*`) so users who open a protected page while signed out
 * return directly there after login. Blocks open redirects.
 */
export function isSafeProtectedReturnPath(path: string | null | undefined): path is string {
  if (!path || typeof path !== 'string') return false;
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return false;
  return path.startsWith('/dashboard') || path.startsWith('/super-admin');
}

export function savePendingReturnPath(path: string): void {
  if (!isSafeProtectedReturnPath(path)) return;
  try {
    sessionStorage.setItem(RETURN_TO_KEY, path);
  } catch {
    // Ignore restricted storage errors
  }
}

export function consumePendingReturnPath(fallback = '/dashboard'): string {
  try {
    const raw = sessionStorage.getItem(RETURN_TO_KEY);
    sessionStorage.removeItem(RETURN_TO_KEY);
    if (isSafeProtectedReturnPath(raw)) {
      return raw;
    }
  } catch {
    // Ignore restricted storage errors
  }
  return fallback;
}

export function clearPendingReturnPath(): void {
  try {
    sessionStorage.removeItem(RETURN_TO_KEY);
  } catch {
    // Ignore
  }
}
