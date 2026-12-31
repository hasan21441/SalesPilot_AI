import { type User } from 'firebase/auth';
import {
  collection,
  doc,
  getCountFromServer,
  getDoc,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, withFirestoreRetry } from '../lib/firebase';
import type { TenantGeneralSettings, TenantOverviewStats, TenantSubscriptionPlan } from '../types/tenant';
import type { UpdateUserProfileInput, UserProfile } from '../types/user';

function clip(val: string | undefined, max: number, fallback = ''): string {
  return (val ?? fallback).toString().trim().slice(0, max);
}

function safeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned || `id_${Date.now()}`;
}

function formatDateIso(value: unknown): string {
  if (value && typeof value === 'object' && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString().slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

function resolvePlan(val: unknown): TenantSubscriptionPlan {
  return val === 'growth' || val === 'business' ? val : 'starter';
}

export interface OnboardingMetadata {
  fullName?: string;
  businessName?: string;
  phone?: string;
}

/**
 * Generates a secure tenantId bound strictly to the authenticated user's UID
 * so Firestore security rules can enforce strict owner-only isolation without
 * exposing cross-tenant lookup tables.
 */
export function resolveSecureTenantId(user: User): string {
  return safeId(user.uid);
}

/**
 * Ensures the user's multi-tenant Firestore workspace exists:
 * - tenants/{tenantId}
 * - users/{userId}
 * - tenants/{tenantId}/settings/general
 * - tenants/{tenantId}/stats/overview
 * - tenants/{tenantId}/settings/aiAgent
 * - tenants/{tenantId}/settings/knowledgeBase
 *
 * Writes the root `tenants/{tenantId}` document first so subcollection security
 * rules can verify parent ownership (`isTenantOwner(tenantId)`), then batches
 * the remaining initial documents cleanly with `serverTimestamp()`.
 */
const inFlightProvisions = new Map<string, Promise<string>>();

export function provisionTenantWorkspace(
  user: User,
  onboarding?: OnboardingMetadata
): Promise<string> {
  const uid = safeId(user.uid);
  const existing = inFlightProvisions.get(uid);
  if (existing) return existing;

  const job = runProvisionTenantWorkspace(user, uid, onboarding).finally(() => {
    inFlightProvisions.delete(uid);
  });
  inFlightProvisions.set(uid, job);
  return job;
}

async function runProvisionTenantWorkspace(
  user: User,
  uid: string,
  onboarding?: OnboardingMetadata
): Promise<string> {
  const tenantRef = doc(db, 'tenants', uid);
  const userRef = doc(db, 'users', uid);
  const generalRef = doc(db, 'tenants', uid, 'settings', 'general');
  const overviewRef = doc(db, 'tenants', uid, 'stats', 'overview');
  const aiAgentRef = doc(db, 'tenants', uid, 'settings', 'aiAgent');
  const kbRef = doc(db, 'tenants', uid, 'settings', 'knowledgeBase');

  const resolvedFullName = clip(
    onboarding?.fullName || user.displayName || user.email?.split('@')[0] || 'Business Owner',
    120,
    'Business Owner'
  );
  const resolvedBusinessName = clip(
    onboarding?.businessName || `${resolvedFullName} Store`,
    160,
    'My Store'
  );
  const resolvedEmail = clip(user.email || '', 180);
  const resolvedPhone = clip(onboarding?.phone || '', 32);

  try {
    const [tenantSnap, userSnap, generalSnap, overviewSnap, aiSnap, kbSnap] =
      await withFirestoreRetry(() =>
        Promise.all([
          getDoc(tenantRef),
          getDoc(userRef),
          getDoc(generalRef),
          getDoc(overviewRef),
          getDoc(aiAgentRef),
          getDoc(kbRef),
        ])
      );

    if (!tenantSnap.exists()) {
      await setDoc(tenantRef, {
        tenantId: uid,
        ownerId: uid,
        ownerName: resolvedFullName,
        businessName: resolvedBusinessName,
        email: resolvedEmail,
        phone: resolvedPhone,
        planId: 'starter',
        subscriptionPlan: 'starter',
        availableCredits: 0,
        balanceBdt: 50,
        totalCreditsUsed: 0,
        currency: 'BDT',
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const batch = writeBatch(db);
    let hasWrites = false;

    const existingTenantData = tenantSnap.exists() ? tenantSnap.data() : null;
    const effectiveFullName = clip(
      existingTenantData?.ownerName || resolvedFullName,
      120,
      resolvedFullName
    );
    const effectiveBusinessName = clip(
      existingTenantData?.businessName || resolvedBusinessName,
      160,
      resolvedBusinessName
    );
    const effectivePhone = clip(existingTenantData?.phone || resolvedPhone, 32);
    const effectiveEmail = clip(existingTenantData?.email || resolvedEmail, 180);

    if (!userSnap.exists()) {
      batch.set(userRef, {
        uid,
        tenantId: uid,
        fullName: effectiveFullName,
        businessName: effectiveBusinessName,
        email: effectiveEmail,
        phone: effectivePhone,
        role: 'owner',
        status: 'active',
        lastLoginAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      hasWrites = true;
    } else {
      // Best-effort lastLoginAt update (silently skipped if older rules are deployed)
      void updateDoc(userRef, {
        lastLoginAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
    if (tenantSnap.exists()) {
      void updateDoc(tenantRef, {
        lastLoginAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }

    if (!generalSnap.exists()) {
      batch.set(generalRef, {
        tenantId: uid,
        ownerId: uid,
        businessName: effectiveBusinessName,
        businessDescription: '',
        phone: effectivePhone,
        email: effectiveEmail,
        address: '',
        updatedAt: serverTimestamp(),
      });
      hasWrites = true;
    }

    if (!overviewSnap.exists()) {
      batch.set(overviewRef, {
        tenantId: uid,
        ownerId: uid,
        totalPages: 0,
        totalConversations: 0,
        totalOrders: 0,
        availableCredits: 0,
        updatedAt: serverTimestamp(),
      });
      hasWrites = true;
    }

    if (!aiSnap.exists()) {
      batch.set(aiAgentRef, {
        tenantId: uid,
        ownerId: uid,
        enabled: true,
        scheduleMode: 'always',
        scheduleRange: 'সকাল ৯:০০ – রাত ১১:৩০',
        language: 'bn_en_banglish',
        tone: 'friendly',
        welcomeMessage: 'আসসালামু আলাইকুম! আমাদের পেজে স্বাগতম। আজকে কোন পণ্য সম্পর্কে জানতে চান?',
        businessSummary: 'আমাদের দোকানের পণ্য, দাম ও ডেলিভারি সম্পর্কে যেকোনো প্রশ্ন করুন।',
        autoCollectOrder: true,
        askPhoneFirst: true,
        askAddressConfirmation: true,
        humanTakeoverEnabled: true,
        takeoverKeywords: 'রিটার্ন, অভিযোগ, ম্যানেজার, urgent, complaint',
        autoReplyDelaySec: 2,
        replyToComments: false,
        followUpEnabled: true,
        followUpMinutes: 5,
        updatedAt: serverTimestamp(),
      });
      hasWrites = true;
    }

    if (!kbSnap.exists()) {
      batch.set(kbRef, {
        tenantId: uid,
        ownerId: uid,
        businessInfo: 'আমরা সারাদেশে ক্যাশ অন ডেলিভারিতে পণ্য সরবরাহ করি।',
        returnPolicy: 'ডেলিভারি নেওয়ার সময় প্রোডাক্ট চেক করে নিন। ভুল বা ভাঙা পণ্য হলে ২৪ ঘণ্টার মধ্যে জানান।',
        deliveryPolicy: 'ঢাকার ভেতরে ৳৮০ (১-২ দিন), ঢাকার বাইরে ৳১৩০ (২-৪ দিন)।',
        paymentMethods: 'ক্যাশ অন ডেলিভারি (COD), bKash, Nagad',
        faqs: [],
        updatedAt: serverTimestamp(),
      });
      hasWrites = true;
    }

    if (hasWrites) {
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `tenants/${uid}`);
  }

  return uid;
}

export async function getUserProfile(uid: string): Promise<UserProfile | null> {
  const safeUid = safeId(uid);
  const path = `users/${safeUid}`;
  try {
    const snap = await withFirestoreRetry(() => getDoc(doc(db, 'users', safeUid)));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      uid: d.uid || safeUid,
      tenantId: d.tenantId || safeUid,
      fullName: d.fullName || '',
      businessName: d.businessName || '',
      email: d.email || '',
      phone: d.phone || '',
      role: 'owner',
      status: d.status === 'suspended' ? 'suspended' : 'active',
      createdAt: formatDateIso(d.createdAt),
      updatedAt: formatDateIso(d.updatedAt),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function getTenantGeneralSettings(
  tenantId: string
): Promise<TenantGeneralSettings | null> {
  const tid = safeId(tenantId);
  const path = `tenants/${tid}/settings/general`;
  try {
    const snap = await withFirestoreRetry(() =>
      getDoc(doc(db, 'tenants', tid, 'settings', 'general'))
    );
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      tenantId: d.tenantId || tid,
      ownerId: d.ownerId || tid,
      businessName: d.businessName || '',
      businessDescription: d.businessDescription || '',
      phone: d.phone || '',
      email: d.email || '',
      address: d.address || '',
      updatedAt: formatDateIso(d.updatedAt),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function getTenantOverviewStats(
  tenantId: string
): Promise<TenantOverviewStats | null> {
  const tid = safeId(tenantId);
  const path = `tenants/${tid}/stats/overview`;
  try {
    const [statsSnap, tenantSnap, ordersCountSnap, channelsCountSnap, fbPagesCountSnap, convCountSnap] =
      await withFirestoreRetry(() =>
        Promise.all([
          getDoc(doc(db, 'tenants', tid, 'stats', 'overview')),
          getDoc(doc(db, 'tenants', tid)),
          getCountFromServer(
            query(collection(db, 'tenants', tid, 'orders'), where('ownerId', '==', tid))
          ).catch(() => null),
          getCountFromServer(
            query(
              collection(db, 'tenants', tid, 'channels'),
              where('ownerId', '==', tid),
              where('connected', '==', true)
            )
          ).catch(() => null),
          getCountFromServer(
            query(
              collection(db, 'tenants', tid, 'facebookPages'),
              where('ownerId', '==', tid),
              where('connectionStatus', '==', 'Connected')
            )
          ).catch(() => null),
          getCountFromServer(
            query(collection(db, 'tenants', tid, 'conversations'), where('ownerId', '==', tid))
          ).catch(() => null),
        ])
      );

    const s = statsSnap.exists() ? statsSnap.data() : {};
    const t = tenantSnap.exists() ? tenantSnap.data() : {};
    const liveOrders = ordersCountSnap ? ordersCountSnap.data().count : 0;
    const liveChannels = channelsCountSnap ? channelsCountSnap.data().count : 0;
    const liveFbPages = fbPagesCountSnap ? fbPagesCountSnap.data().count : 0;
    const liveConvs = convCountSnap ? convCountSnap.data().count : 0;

    return {
      tenantId: tid,
      ownerId: tid,
      totalPages: Math.max(Number(s.totalPages) || 0, liveChannels, liveFbPages),
      totalConversations: Math.max(Number(s.totalConversations) || 0, liveConvs, 0),
      totalOrders: Math.max(Number(s.totalOrders) || 0, liveOrders),
      availableCredits:
        typeof t.availableCredits === 'number'
          ? t.availableCredits
          : Number(s.availableCredits) || 0,
      updatedAt: formatDateIso(s.updatedAt || t.updatedAt),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function syncTenantOrderCount(tenantId: string, totalOrders: number): Promise<void> {
  const tid = safeId(tenantId);
  const path = `tenants/${tid}/stats/overview`;
  try {
    await withFirestoreRetry(() =>
      updateDoc(doc(db, 'tenants', tid, 'stats', 'overview'), {
        totalOrders: Math.max(0, Math.round(totalOrders)),
        updatedAt: serverTimestamp(),
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Updates editable user/tenant profile fields only.
 * Protected fields (`role`, `tenantId`, `subscriptionPlan`, `planId`,
 * `availableCredits`, `balanceBdt`, `status`, `email`) are strictly excluded.
 */
export async function updateUserAndTenantProfile(
  uid: string,
  email: string,
  input: UpdateUserProfileInput
): Promise<void> {
  const safeUid = safeId(uid);
  const fullName = clip(input.fullName, 120, 'Business Owner');
  const businessName = clip(input.businessName, 160, 'My Store');
  const phone = clip(input.phone, 32);
  const businessDescription = clip(input.businessDescription, 600);
  const address = clip(input.address, 300);

  const userRef = doc(db, 'users', safeUid);
  const tenantRef = doc(db, 'tenants', safeUid);
  const generalRef = doc(db, 'tenants', safeUid, 'settings', 'general');

  try {
    const [userSnap, generalSnap] = await withFirestoreRetry(() =>
      Promise.all([getDoc(userRef), getDoc(generalRef)])
    );
    const batch = writeBatch(db);

    if (userSnap.exists()) {
      batch.update(userRef, {
        fullName,
        businessName,
        phone,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(userRef, {
        uid: safeUid,
        tenantId: safeUid,
        fullName,
        businessName,
        email: clip(email, 180),
        phone,
        role: 'owner',
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.update(tenantRef, {
      ownerName: fullName,
      businessName,
      phone,
      updatedAt: serverTimestamp(),
    });

    if (generalSnap.exists()) {
      batch.update(generalRef, {
        businessName,
        businessDescription,
        phone,
        address,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(generalRef, {
        tenantId: safeUid,
        ownerId: safeUid,
        businessName,
        businessDescription,
        phone,
        email: clip(email, 180),
        address,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${safeUid}`);
  }
}

export function mapTenantSubscriptionPlan(val: unknown): TenantSubscriptionPlan {
  return resolvePlan(val);
}
