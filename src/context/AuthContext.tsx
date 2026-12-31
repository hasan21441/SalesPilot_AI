import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth } from '../lib/firebase';
import {
  loginWithEmailAndPassword,
  logoutUser,
  mapFirebaseAuthError,
  registerWithEmailAndPassword,
  reloadCurrentUser,
  sendPasswordReset,
  sendVerificationEmail,
  signInWithGooglePopup,
} from '../services/authService';
import {
  getUserProfile,
  provisionTenantWorkspace,
  resolveSecureTenantId,
  updateUserAndTenantProfile,
} from '../services/firestoreService';
import type { RegisterUserInput, UpdateUserProfileInput, UserProfile } from '../types/user';

const PENDING_PROFILE_PREFIX = 'salespilot_pending_profile_';

interface PendingProfileData {
  ownerName?: string;
  businessName?: string;
  phone?: string;
}

function savePendingProfile(uid: string, profile: PendingProfileData): void {
  try {
    sessionStorage.setItem(`${PENDING_PROFILE_PREFIX}${uid}`, JSON.stringify(profile));
  } catch {
    // Ignore storage quota errors
  }
}

export function readPendingProfile(uid: string): PendingProfileData | undefined {
  try {
    const raw = sessionStorage.getItem(`${PENDING_PROFILE_PREFIX}${uid}`);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as PendingProfileData;
    return {
      ownerName: typeof parsed.ownerName === 'string' ? parsed.ownerName : undefined,
      businessName: typeof parsed.businessName === 'string' ? parsed.businessName : undefined,
      phone: typeof parsed.phone === 'string' ? parsed.phone : undefined,
    };
  } catch {
    return undefined;
  }
}

export function clearPendingProfile(uid: string): void {
  try {
    sessionStorage.removeItem(`${PENDING_PROFILE_PREFIX}${uid}`);
  } catch {
    // Ignore
  }
}

export interface AuthOperationResult {
  ok: boolean;
  error?: string;
  needsVerification?: boolean;
}

export interface AuthContextValue {
  currentUser: User | null;
  userProfile: UserProfile | null;
  tenantId: string | null;
  loading: boolean;
  isEmailVerified: boolean;
  login: (email: string, password: string, rememberMe?: boolean) => Promise<AuthOperationResult>;
  register: (input: RegisterUserInput) => Promise<AuthOperationResult>;
  loginWithGoogle: (rememberMe?: boolean) => Promise<AuthOperationResult>;
  logout: () => Promise<void>;
  resetPassword: (email: string) => Promise<AuthOperationResult>;
  resendVerification: () => Promise<AuthOperationResult>;
  refreshUser: () => Promise<boolean>;
  refreshProfile: () => Promise<UserProfile | null>;
  updateProfileInfo: (input: UpdateUserProfileInput) => Promise<AuthOperationResult>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const authSeqRef = React.useRef(0);

  const loadOrProvisionProfile = useCallback(async (user: User): Promise<UserProfile | null> => {
    const pending = readPendingProfile(user.uid);
    if (!user.emailVerified) {
      // Unverified Email/Password users cannot write to Firestore under verified-email rules;
      // expose a clean local profile until verification completes.
      const fallbackName = pending?.ownerName || user.displayName || user.email?.split('@')[0] || 'Business Owner';
      return {
        uid: user.uid,
        tenantId: resolveSecureTenantId(user),
        fullName: fallbackName,
        businessName: pending?.businessName || `${fallbackName} Store`,
        email: user.email || '',
        phone: pending?.phone || '',
        role: 'owner',
        status: 'active',
        createdAt: new Date().toISOString().slice(0, 10),
        updatedAt: new Date().toISOString().slice(0, 10),
      };
    }

    try {
      await provisionTenantWorkspace(user, {
        fullName: pending?.ownerName || user.displayName || undefined,
        businessName: pending?.businessName,
        phone: pending?.phone,
      });
      clearPendingProfile(user.uid);
      return await getUserProfile(user.uid);
    } catch (error) {
      console.error('Failed to load/provision user profile:', error);
      return null;
    }
  }, []);

  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      const seq = ++authSeqRef.current;
      if (!active) return;
      setCurrentUser(nextUser);
      if (nextUser) {
        const profile = await loadOrProvisionProfile(nextUser);
        if (active && seq === authSeqRef.current) {
          setUserProfile(profile);
          setLoading(false);
        }
      } else {
        setUserProfile(null);
        setLoading(false);
      }
    });

    // Ensure loading does not stall forever if persistence restoration resolves cleanly
    if (typeof auth.authStateReady === 'function') {
      void auth.authStateReady().then(() => {
        if (active && !auth.currentUser && authSeqRef.current === 0) {
          setLoading(false);
        }
      }).catch(() => {});
    }

    return () => {
      active = false;
      unsubscribe();
    };
  }, [loadOrProvisionProfile]);

  const register = useCallback(
    async (input: RegisterUserInput): Promise<AuthOperationResult> => {
      try {
        const user = await registerWithEmailAndPassword(input);
        savePendingProfile(user.uid, {
          ownerName: input.fullName.trim(),
          businessName: input.businessName.trim(),
          phone: input.phone.trim(),
        });
        setCurrentUser(user);
        const profile = await loadOrProvisionProfile(user);
        setUserProfile(profile);
        return { ok: true, needsVerification: !user.emailVerified };
      } catch (error) {
        return { ok: false, error: mapFirebaseAuthError(error) };
      }
    },
    [loadOrProvisionProfile]
  );

  const login = useCallback(
    async (email: string, password: string, rememberMe = true): Promise<AuthOperationResult> => {
      try {
        const user = await loginWithEmailAndPassword(email, password, rememberMe);
        setCurrentUser(user);
        return { ok: true, needsVerification: !user.emailVerified };
      } catch (error) {
        return { ok: false, error: mapFirebaseAuthError(error) };
      }
    },
    []
  );

  const loginWithGoogle = useCallback(async (rememberMe = true): Promise<AuthOperationResult> => {
    try {
      const user = await signInWithGooglePopup(rememberMe);
      setCurrentUser(user);
      return { ok: true, needsVerification: !user.emailVerified };
    } catch (error) {
      return { ok: false, error: mapFirebaseAuthError(error) };
    }
  }, []);

  const logout = useCallback(async () => {
    const prevUid = auth.currentUser?.uid;
    authSeqRef.current += 1;
    await logoutUser();
    if (prevUid) clearPendingProfile(prevUid);
    setCurrentUser(null);
    setUserProfile(null);
  }, []);

  const resetPassword = useCallback(async (email: string): Promise<AuthOperationResult> => {
    try {
      await sendPasswordReset(email);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: mapFirebaseAuthError(error) };
    }
  }, []);

  const resendVerification = useCallback(async (): Promise<AuthOperationResult> => {
    try {
      await sendVerificationEmail(currentUser);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: mapFirebaseAuthError(error) };
    }
  }, [currentUser]);

  const refreshUser = useCallback(async (): Promise<boolean> => {
    try {
      const refreshed = await reloadCurrentUser();
      if (!refreshed) return false;
      setCurrentUser(refreshed);
      const profile = await loadOrProvisionProfile(refreshed);
      setUserProfile(profile);
      return Boolean(refreshed.emailVerified);
    } catch {
      return false;
    }
  }, [loadOrProvisionProfile]);

  const refreshProfile = useCallback(async (): Promise<UserProfile | null> => {
    if (!currentUser || !currentUser.emailVerified) return userProfile;
    const profile = await getUserProfile(currentUser.uid);
    setUserProfile(profile);
    return profile;
  }, [currentUser, userProfile]);

  const updateProfileInfo = useCallback(
    async (input: UpdateUserProfileInput): Promise<AuthOperationResult> => {
      if (!currentUser) {
        return { ok: false, error: 'অনুগ্রহ করে প্রথমে লগইন করুন।' };
      }
      if (!currentUser.emailVerified) {
        savePendingProfile(currentUser.uid, {
          ownerName: input.fullName.trim(),
          businessName: input.businessName.trim(),
          phone: input.phone.trim(),
        });
        setUserProfile((prev) =>
          prev
            ? {
                ...prev,
                fullName: input.fullName.trim(),
                businessName: input.businessName.trim(),
                phone: input.phone.trim(),
              }
            : prev
        );
        return { ok: true, needsVerification: true };
      }

      try {
        await updateUserAndTenantProfile(currentUser.uid, currentUser.email || '', input);
        const updated = await getUserProfile(currentUser.uid);
        if (updated) {
          setUserProfile(updated);
        }
        return { ok: true };
      } catch {
        return { ok: false, error: 'প্রোফাইল তথ্য ক্লাউডে সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।' };
      }
    },
    [currentUser]
  );

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        userProfile,
        tenantId: currentUser ? userProfile?.tenantId || currentUser.uid : null,
        loading,
        isEmailVerified: Boolean(currentUser?.emailVerified),
        login,
        register,
        loginWithGoogle,
        logout,
        resetPassword,
        resendVerification,
        refreshUser,
        refreshProfile,
        updateProfileInfo,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuthContext(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuthContext must be used inside AuthProvider');
  }
  return ctx;
}
