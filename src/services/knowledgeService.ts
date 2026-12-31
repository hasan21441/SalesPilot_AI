import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, withFirestoreRetry } from '../lib/firebase';
import type {
  AIPersonalitySettings,
  AIResponseLanguage,
  AIResponseLength,
  AISpeakingStyle,
  DeliverySettings,
  KnowledgeBaseAIInstructions,
  KnowledgeBaseBusiness,
  KnowledgeBaseDelivery,
  KnowledgeBasePaymentMethods,
  KnowledgeBaseReturnPolicy,
  TenantFAQItem,
  TenantKnowledgeBaseBundle,
} from '../types/catalog';

function clip(val: string | undefined, max: number, fallback = ''): string {
  return (val ?? fallback).toString().trim().slice(0, max);
}

function safeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120) || `id_${Date.now()}`;
}

function formatDateIso(val: unknown): string {
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString().slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

export const DEFAULT_AI_INSTRUCTIONS_PRESETS = [
  'সবসময় ভদ্র ও বন্ধুত্বপূর্ণ ভাষায় কথা বলবে।',
  'কাস্টমারকে পণ্যের সঠিক দাম ও ডেলিভারি চার্জ জানাবে।',
  'মালিকের অনুমতি ছাড়া কোনো ডিসকাউন্ট অফার করবে না।',
  'মিথ্যা তথ্য বা স্টক সম্পর্কে ভুল তথ্য দেবে না।',
  'অর্ডার নেওয়ার আগে কাস্টমারের নাম, ফোন ও ঠিকানা নিশ্চিত করবে।',
];

export function createDefaultDeliverySettings(tenantId: string): DeliverySettings {
  return {
    tenantId,
    ownerId: tenantId,
    insideDhakaCharge: 80,
    outsideDhakaCharge: 130,
    freeDeliveryThreshold: undefined,
    defaultDeliveryCharge: 80,
    updatedAt: new Date().toISOString().slice(0, 10),
  };
}

export function createDefaultAIPersonality(tenantId: string, businessName = 'SalesPilot AI'): AIPersonalitySettings {
  return {
    tenantId,
    ownerId: tenantId,
    agentName: `${businessName} অ্যাসিস্ট্যান্ট`,
    speakingStyle: 'friendly',
    responseLanguage: 'auto',
    greetingMessage: 'আসসালামু আলাইকুম! আমাদের পেজে স্বাগতম। আজকে কোন পণ্য সম্পর্কে জানতে চান?',
    customInstructions: '',
    responseLength: 'medium',
    updatedAt: new Date().toISOString().slice(0, 10),
  };
}

export function createDefaultKnowledgeBaseBundle(
  tenantId: string,
  defaults?: { businessName?: string; phone?: string }
): TenantKnowledgeBaseBundle {
  const today = new Date().toISOString().slice(0, 10);
  return {
    business: {
      tenantId,
      ownerId: tenantId,
      businessName: defaults?.businessName || '',
      businessDescription: '',
      businessAddress: '',
      contactPhone: defaults?.phone || '',
      operatingHours: 'প্রতিদিন সকাল ৯:০০ – রাত ১১:০০',
      updatedAt: today,
    },
    delivery: {
      tenantId,
      ownerId: tenantId,
      deliveryLocations: 'ঢাকা ও সারাদেশে হোম ডেলিভারি',
      deliveryTime: 'ঢাকার ভেতরে ১–২ দিন, ঢাকার বাইরে ২–৪ দিন',
      deliveryChargesInfo: 'ঢাকার ভেতরে ৳৮০, ঢাকার বাইরে ৳১৩০',
      courierInfo: 'Steadfast / Pathao / RedX',
      updatedAt: today,
    },
    returnPolicy: {
      tenantId,
      ownerId: tenantId,
      returnConditions: 'ডেলিভারি নেওয়ার সময় পণ্য চেক করে নিন। ভুল বা ত্রুটিপূর্ণ পণ্য হলে ২৪ ঘণ্টার মধ্যে জানান।',
      refundPolicy: 'যাচাই সাপেক্ষে ৩–৫ কর্মদিবসের মধ্যে রিফান্ড সম্পন্ন করা হবে।',
      exchangePolicy: 'সাইজ বা রঙ পরিবর্তন করতে চাইলে ৩ দিনের মধ্যে যোগাযোগ করুন।',
      updatedAt: today,
    },
    paymentMethods: {
      tenantId,
      ownerId: tenantId,
      cashOnDelivery: true,
      bkash: true,
      bkashNote: '',
      nagad: false,
      nagadNote: '',
      bankTransfer: false,
      bankTransferNote: '',
      otherMethods: '',
      updatedAt: today,
    },
    aiInstructions: {
      tenantId,
      ownerId: tenantId,
      instructions: DEFAULT_AI_INSTRUCTIONS_PRESETS.join('\n'),
      updatedAt: today,
    },
  };
}

// ---- Delivery Settings ----
export async function loadDeliverySettings(tenantId: string): Promise<DeliverySettings> {
  const tid = safeId(tenantId);
  const path = `tenants/${tid}/settings/delivery`;
  try {
    const snap = await withFirestoreRetry(() =>
      getDoc(doc(db, 'tenants', tid, 'settings', 'delivery'))
    );
    if (!snap.exists()) return createDefaultDeliverySettings(tid);
    const d = snap.data();
    return {
      tenantId: tid,
      ownerId: tid,
      insideDhakaCharge: Math.max(0, Number(d.insideDhakaCharge) || 0),
      outsideDhakaCharge: Math.max(0, Number(d.outsideDhakaCharge) || 0),
      freeDeliveryThreshold:
        typeof d.freeDeliveryThreshold === 'number' && d.freeDeliveryThreshold > 0
          ? d.freeDeliveryThreshold
          : undefined,
      defaultDeliveryCharge: Math.max(0, Number(d.defaultDeliveryCharge) || 0),
      updatedAt: formatDateIso(d.updatedAt),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveDeliverySettings(
  tenantId: string,
  settings: Omit<DeliverySettings, 'tenantId' | 'ownerId' | 'updatedAt'>
): Promise<void> {
  const tid = safeId(tenantId);
  const path = `tenants/${tid}/settings/delivery`;
  const payload: Record<string, unknown> = {
    tenantId: tid,
    ownerId: tid,
    insideDhakaCharge: Math.max(0, Math.min(100000, Number(settings.insideDhakaCharge) || 0)),
    outsideDhakaCharge: Math.max(0, Math.min(100000, Number(settings.outsideDhakaCharge) || 0)),
    defaultDeliveryCharge: Math.max(0, Math.min(100000, Number(settings.defaultDeliveryCharge) || 0)),
    updatedAt: serverTimestamp(),
  };
  if (typeof settings.freeDeliveryThreshold === 'number' && settings.freeDeliveryThreshold > 0) {
    payload.freeDeliveryThreshold = Math.min(1000000, settings.freeDeliveryThreshold);
  }
  try {
    await setDoc(doc(db, 'tenants', tid, 'settings', 'delivery'), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ---- AI Personality Settings ----
export async function loadAIPersonality(
  tenantId: string,
  businessName?: string
): Promise<AIPersonalitySettings> {
  const tid = safeId(tenantId);
  const path = `tenants/${tid}/settings/aiPersonality`;
  try {
    const snap = await withFirestoreRetry(() =>
      getDoc(doc(db, 'tenants', tid, 'settings', 'aiPersonality'))
    );
    if (!snap.exists()) return createDefaultAIPersonality(tid, businessName);
    const d = snap.data();
    const styles: AISpeakingStyle[] = ['friendly', 'professional', 'casual', 'formal', 'sales_oriented'];
    const langs: AIResponseLanguage[] = ['bn', 'banglish', 'en', 'auto'];
    const lengths: AIResponseLength[] = ['short', 'medium', 'detailed'];
    return {
      tenantId: tid,
      ownerId: tid,
      agentName: String(d.agentName || `${businessName || 'SalesPilot AI'} অ্যাসিস্ট্যান্ট`),
      speakingStyle: styles.includes(d.speakingStyle) ? d.speakingStyle : 'friendly',
      responseLanguage: langs.includes(d.responseLanguage) ? d.responseLanguage : 'auto',
      greetingMessage: String(d.greetingMessage || ''),
      customInstructions: String(d.customInstructions || ''),
      responseLength: lengths.includes(d.responseLength) ? d.responseLength : 'medium',
      updatedAt: formatDateIso(d.updatedAt),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveAIPersonality(
  tenantId: string,
  data: Omit<AIPersonalitySettings, 'tenantId' | 'ownerId' | 'updatedAt'>
): Promise<void> {
  const tid = safeId(tenantId);
  const path = `tenants/${tid}/settings/aiPersonality`;
  try {
    await setDoc(doc(db, 'tenants', tid, 'settings', 'aiPersonality'), {
      tenantId: tid,
      ownerId: tid,
      agentName: clip(data.agentName, 120, 'AI Sales Assistant'),
      speakingStyle: data.speakingStyle,
      responseLanguage: data.responseLanguage,
      greetingMessage: clip(data.greetingMessage, 600),
      customInstructions: clip(data.customInstructions, 2000),
      responseLength: data.responseLength,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ---- Structured Knowledge Base (5 docs under tenants/{tenantId}/knowledgeBase/*) ----
export async function loadKnowledgeBaseBundle(
  tenantId: string,
  defaults?: { businessName?: string; phone?: string }
): Promise<TenantKnowledgeBaseBundle> {
  const tid = safeId(tenantId);
  const base = createDefaultKnowledgeBaseBundle(tid, defaults);
  try {
    const [bSnap, dSnap, rSnap, pSnap, iSnap] = await withFirestoreRetry(() =>
      Promise.all([
        getDoc(doc(db, 'tenants', tid, 'knowledgeBase', 'business')),
        getDoc(doc(db, 'tenants', tid, 'knowledgeBase', 'delivery')),
        getDoc(doc(db, 'tenants', tid, 'knowledgeBase', 'returnPolicy')),
        getDoc(doc(db, 'tenants', tid, 'knowledgeBase', 'paymentMethods')),
        getDoc(doc(db, 'tenants', tid, 'knowledgeBase', 'aiInstructions')),
      ])
    );

    if (bSnap.exists()) {
      const d = bSnap.data();
      base.business = {
        tenantId: tid,
        ownerId: tid,
        businessName: String(d.businessName || ''),
        businessDescription: String(d.businessDescription || ''),
        businessAddress: String(d.businessAddress || ''),
        contactPhone: String(d.contactPhone || ''),
        operatingHours: String(d.operatingHours || ''),
        updatedAt: formatDateIso(d.updatedAt),
      };
    }
    if (dSnap.exists()) {
      const d = dSnap.data();
      base.delivery = {
        tenantId: tid,
        ownerId: tid,
        deliveryLocations: String(d.deliveryLocations || ''),
        deliveryTime: String(d.deliveryTime || ''),
        deliveryChargesInfo: String(d.deliveryChargesInfo || ''),
        courierInfo: String(d.courierInfo || ''),
        updatedAt: formatDateIso(d.updatedAt),
      };
    }
    if (rSnap.exists()) {
      const d = rSnap.data();
      base.returnPolicy = {
        tenantId: tid,
        ownerId: tid,
        returnConditions: String(d.returnConditions || ''),
        refundPolicy: String(d.refundPolicy || ''),
        exchangePolicy: String(d.exchangePolicy || ''),
        updatedAt: formatDateIso(d.updatedAt),
      };
    }
    if (pSnap.exists()) {
      const d = pSnap.data();
      base.paymentMethods = {
        tenantId: tid,
        ownerId: tid,
        cashOnDelivery: Boolean(d.cashOnDelivery),
        bkash: Boolean(d.bkash),
        bkashNote: String(d.bkashNote || ''),
        nagad: Boolean(d.nagad),
        nagadNote: String(d.nagadNote || ''),
        bankTransfer: Boolean(d.bankTransfer),
        bankTransferNote: String(d.bankTransferNote || ''),
        otherMethods: String(d.otherMethods || ''),
        updatedAt: formatDateIso(d.updatedAt),
      };
    }
    if (iSnap.exists()) {
      const d = iSnap.data();
      base.aiInstructions = {
        tenantId: tid,
        ownerId: tid,
        instructions: String(d.instructions || ''),
        updatedAt: formatDateIso(d.updatedAt),
      };
    }
    return base;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `tenants/${tid}/knowledgeBase`);
  }
}

export async function saveKnowledgeBaseBusiness(
  tenantId: string,
  data: Omit<KnowledgeBaseBusiness, 'tenantId' | 'ownerId' | 'updatedAt'>
): Promise<void> {
  const tid = safeId(tenantId);
  const path = `tenants/${tid}/knowledgeBase/business`;
  try {
    await setDoc(doc(db, 'tenants', tid, 'knowledgeBase', 'business'), {
      tenantId: tid,
      ownerId: tid,
      businessName: clip(data.businessName, 160),
      businessDescription: clip(data.businessDescription, 1500),
      businessAddress: clip(data.businessAddress, 300),
      contactPhone: clip(data.contactPhone, 32),
      operatingHours: clip(data.operatingHours, 160),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveKnowledgeBaseDelivery(
  tenantId: string,
  data: Omit<KnowledgeBaseDelivery, 'tenantId' | 'ownerId' | 'updatedAt'>
): Promise<void> {
  const tid = safeId(tenantId);
  const path = `tenants/${tid}/knowledgeBase/delivery`;
  try {
    await setDoc(doc(db, 'tenants', tid, 'knowledgeBase', 'delivery'), {
      tenantId: tid,
      ownerId: tid,
      deliveryLocations: clip(data.deliveryLocations, 500),
      deliveryTime: clip(data.deliveryTime, 300),
      deliveryChargesInfo: clip(data.deliveryChargesInfo, 500),
      courierInfo: clip(data.courierInfo, 300),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveKnowledgeBaseReturnPolicy(
  tenantId: string,
  data: Omit<KnowledgeBaseReturnPolicy, 'tenantId' | 'ownerId' | 'updatedAt'>
): Promise<void> {
  const tid = safeId(tenantId);
  const path = `tenants/${tid}/knowledgeBase/returnPolicy`;
  try {
    await setDoc(doc(db, 'tenants', tid, 'knowledgeBase', 'returnPolicy'), {
      tenantId: tid,
      ownerId: tid,
      returnConditions: clip(data.returnConditions, 1500),
      refundPolicy: clip(data.refundPolicy, 1500),
      exchangePolicy: clip(data.exchangePolicy, 1500),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveKnowledgeBasePaymentMethods(
  tenantId: string,
  data: Omit<KnowledgeBasePaymentMethods, 'tenantId' | 'ownerId' | 'updatedAt'>
): Promise<void> {
  const tid = safeId(tenantId);
  const path = `tenants/${tid}/knowledgeBase/paymentMethods`;
  try {
    await setDoc(doc(db, 'tenants', tid, 'knowledgeBase', 'paymentMethods'), {
      tenantId: tid,
      ownerId: tid,
      cashOnDelivery: Boolean(data.cashOnDelivery),
      bkash: Boolean(data.bkash),
      bkashNote: clip(data.bkashNote, 300),
      nagad: Boolean(data.nagad),
      nagadNote: clip(data.nagadNote, 300),
      bankTransfer: Boolean(data.bankTransfer),
      bankTransferNote: clip(data.bankTransferNote, 400),
      otherMethods: clip(data.otherMethods, 300),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveKnowledgeBaseAIInstructions(
  tenantId: string,
  data: Omit<KnowledgeBaseAIInstructions, 'tenantId' | 'ownerId' | 'updatedAt'>
): Promise<void> {
  const tid = safeId(tenantId);
  const path = `tenants/${tid}/knowledgeBase/aiInstructions`;
  try {
    await setDoc(doc(db, 'tenants', tid, 'knowledgeBase', 'aiInstructions'), {
      tenantId: tid,
      ownerId: tid,
      instructions: clip(data.instructions, 3000),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ---- FAQs Subcollection (tenants/{tenantId}/faqs/{faqId}) ----
export async function listTenantFAQs(tenantId: string): Promise<TenantFAQItem[]> {
  const tid = safeId(tenantId);
  const path = `tenants/${tid}/faqs`;
  try {
    const q = query(collection(db, 'tenants', tid, 'faqs'), where('ownerId', '==', tid), limit(100));
    const snap = await withFirestoreRetry(() => getDocs(q));
    const list: TenantFAQItem[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      list.push({
        faqId: docSnap.id,
        tenantId: tid,
        ownerId: tid,
        question: String(d.question || ''),
        answer: String(d.answer || ''),
        category: String(d.category || 'সাধারণ'),
        createdAt: formatDateIso(d.createdAt),
        updatedAt: formatDateIso(d.updatedAt),
      });
    });
    return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createTenantFAQ(
  tenantId: string,
  input: { question: string; answer: string; category?: string }
): Promise<TenantFAQItem> {
  const tid = safeId(tenantId);
  const faqId = `faq_${Date.now()}`;
  const path = `tenants/${tid}/faqs/${faqId}`;
  const today = new Date().toISOString().slice(0, 10);
  try {
    await setDoc(doc(db, 'tenants', tid, 'faqs', faqId), {
      faqId,
      tenantId: tid,
      ownerId: tid,
      question: clip(input.question, 300),
      answer: clip(input.answer, 1500),
      category: clip(input.category, 60, 'সাধারণ'),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      faqId,
      tenantId: tid,
      ownerId: tid,
      question: clip(input.question, 300),
      answer: clip(input.answer, 1500),
      category: clip(input.category, 60, 'সাধারণ'),
      createdAt: today,
      updatedAt: today,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateTenantFAQ(
  tenantId: string,
  faqId: string,
  input: { question: string; answer: string; category?: string }
): Promise<void> {
  const tid = safeId(tenantId);
  const fid = safeId(faqId);
  const path = `tenants/${tid}/faqs/${fid}`;
  try {
    await updateDoc(doc(db, 'tenants', tid, 'faqs', fid), {
      question: clip(input.question, 300),
      answer: clip(input.answer, 1500),
      category: clip(input.category, 60, 'সাধারণ'),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteTenantFAQ(tenantId: string, faqId: string): Promise<void> {
  const tid = safeId(tenantId);
  const fid = safeId(faqId);
  const path = `tenants/${tid}/faqs/${fid}`;
  try {
    await deleteDoc(doc(db, 'tenants', tid, 'faqs', fid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function calculateKnowledgeBaseCompletion(params: {
  bundle: TenantKnowledgeBaseBundle | null;
  faqsCount: number;
  personality: AIPersonalitySettings | null;
}): { percent: number; completedSections: number; totalSections: number } {
  const totalSections = 6;
  let completed = 0;

  if (params.bundle) {
    if (params.bundle.business.businessName.trim() && params.bundle.business.businessDescription.trim()) {
      completed += 1;
    }
    if (params.bundle.delivery.deliveryLocations.trim() && params.bundle.delivery.deliveryTime.trim()) {
      completed += 1;
    }
    if (params.bundle.returnPolicy.returnConditions.trim()) {
      completed += 1;
    }
    if (
      params.bundle.paymentMethods.cashOnDelivery ||
      params.bundle.paymentMethods.bkash ||
      params.bundle.paymentMethods.nagad ||
      params.bundle.paymentMethods.bankTransfer ||
      Boolean(params.bundle.paymentMethods.otherMethods.trim())
    ) {
      completed += 1;
    }
    if (params.bundle.aiInstructions.instructions.trim()) {
      completed += 1;
    }
  }
  if (params.faqsCount > 0 || (params.personality?.agentName.trim() && params.personality?.greetingMessage.trim())) {
    completed += 1;
  }

  return {
    percent: Math.round((completed / totalSections) * 100),
    completedSections: completed,
    totalSections,
  };
}
