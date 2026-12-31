import {
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  indexedDBLocalPersistence,
  reauthenticateWithCredential,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updatePassword,
  updateProfile,
  type User,
} from 'firebase/auth';
import { auth, googleProvider } from '../lib/firebase';
import type { RegisterUserInput } from '../types/user';

/**
 * Ensures Firebase Auth persistence is applied BEFORE signing in.
 * Defaults to `browserLocalPersistence` so sessions survive page refreshes,
 * tab closes, and browser restarts on both desktop and mobile browsers.
 * Falls back cleanly to `indexedDBLocalPersistence` if localStorage is blocked.
 */
export async function ensureAuthPersistence(rememberMe = true): Promise<void> {
  if (!rememberMe) {
    try {
      await setPersistence(auth, browserSessionPersistence);
      return;
    } catch {
      // Fall through to local persistence attempts below
    }
  }
  try {
    await setPersistence(auth, browserLocalPersistence);
  } catch {
    try {
      await setPersistence(auth, indexedDBLocalPersistence);
    } catch {
      // Restricted browser/iframe contexts may block persistent storage; allow sign-in to proceed.
    }
  }
}

export function mapFirebaseAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';
  switch (code) {
    case 'auth/email-already-in-use':
      return 'এই ইমেইল ঠিকানা দিয়ে ইতিমধ্যেই অ্যাকাউন্ট খোলা আছে। অনুগ্রহ করে লগইন করুন।';
    case 'auth/invalid-email':
      return 'ইমেইল ঠিকানাটি সঠিক নয়।';
    case 'auth/weak-password':
      return 'পাসওয়ার্ডটি খুবই দুর্বল। কমপক্ষে ৬-৮ অক্ষরের শক্তিশালী পাসওয়ার্ড দিন।';
    case 'auth/invalid-credential':
    case 'auth/user-not-found':
    case 'auth/wrong-password':
      return 'ইমেইল অথবা পাসওয়ার্ড সঠিক নয়। আবার চেষ্টা করুন।';
    case 'auth/requires-recent-login':
      return 'নিরাপত্তার জন্য আবার লগইন করে তারপর পাসওয়ার্ড পরিবর্তন করুন।';
    case 'auth/too-many-requests':
      return 'অনেকবার চেষ্টা করা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।';
    case 'auth/operation-not-allowed':
      return 'Firebase Console-এ Email/Password লগইন পদ্ধতি এখনো চালু করা হয়নি। Authentication → Sign-in method থেকে Email/Password Enable করুন অথবা Google দিয়ে লগইন করুন।';
    case 'auth/popup-closed-by-user':
      return 'লগইন পপ-আপ বন্ধ করা হয়েছে। আবার চেষ্টা করুন।';
    case 'auth/popup-blocked':
      return 'ব্রাউজার পপ-আপ ব্লক করেছে। পপ-আপ অনুমতি দিয়ে আবার চেষ্টা করুন।';
    case 'auth/network-request-failed':
      return 'ইন্টারনেট সংযোগে সমস্যা হয়েছে। আবার চেষ্টা করুন।';
    default:
      return 'অ্যাকাউন্ট প্রক্রিয়া সম্পন্ন করা যায়নি। আবার চেষ্টা করুন।';
  }
}

export async function registerWithEmailAndPassword(input: RegisterUserInput): Promise<User> {
  await ensureAuthPersistence(true);
  const cred = await createUserWithEmailAndPassword(auth, input.email.trim(), input.password);
  await updateProfile(cred.user, {
    displayName: input.fullName.trim(),
  });
  try {
    await sendEmailVerification(cred.user);
  } catch (err) {
    console.error('Verification email dispatch failed:', err);
  }
  return cred.user;
}

export async function loginWithEmailAndPassword(
  email: string,
  password: string,
  rememberMe = true
): Promise<User> {
  await ensureAuthPersistence(rememberMe);
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  return cred.user;
}

export async function signInWithGooglePopup(rememberMe = true): Promise<User> {
  await ensureAuthPersistence(rememberMe);
  const cred = await signInWithPopup(auth, googleProvider);
  return cred.user;
}

export async function logoutUser(): Promise<void> {
  await signOut(auth);
}

export async function sendPasswordReset(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email.trim());
}

export async function sendVerificationEmail(user?: User | null): Promise<void> {
  const target = user ?? auth.currentUser;
  if (!target) {
    throw new Error('NO_ACTIVE_USER');
  }
  await sendEmailVerification(target);
}

export async function reloadCurrentUser(): Promise<User | null> {
  if (!auth.currentUser) return null;
  await auth.currentUser.reload();
  await auth.currentUser.getIdToken(true);
  return auth.currentUser;
}

export async function changeUserPassword(currentPassword: string, newPassword: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.email) {
    throw Object.assign(new Error('No signed-in email user'), { code: 'auth/user-not-found' });
  }
  const credential = EmailAuthProvider.credential(user.email, currentPassword);
  await reauthenticateWithCredential(user, credential);
  await updatePassword(user, newPassword);
}
