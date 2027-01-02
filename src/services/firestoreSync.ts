import { type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, withFirestoreRetry } from '../lib/firebase';
import { provisionTenantWorkspace } from './firestoreService';
import type {
  AdminRecord,
  AIAgentConfig,
  ConnectedChannel,
  KnowledgeBaseData,
  OrderRecord,
  ProductItem,
  TenantProfile,
} from '../types/saas';

function clip(val: string | undefined, max: number, fallback = ''): string {
  return (val ?? fallback).toString().trim().slice(0, max);
}

function safeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned || `id_${Date.now()}`;
}

export async function ensureTenantWorkspace(
  user: User,
  onboarding?: { ownerName?: string; businessName?: string; phone?: string }
): Promise<void> {
  await provisionTenantWorkspace(user, {
    fullName: onboarding?.ownerName,
    businessName: onboarding?.businessName,
    phone: onboarding?.phone,
  });
}

export async function loadTenantWorkspace(uid: string): Promise<{
  tenant: TenantProfile | null;
  products: ProductItem[];
  orders: OrderRecord[];
  channels: ConnectedChannel[];
  aiConfig: AIAgentConfig | null;
  knowledgeBase: KnowledgeBaseData | null;
}> {
  const tenantRef = doc(db, 'tenants', uid);
  let tenant: TenantProfile | null = null;
  let aiConfig: AIAgentConfig | null = null;
  let knowledgeBase: KnowledgeBaseData | null = null;
  const products: ProductItem[] = [];
  const orders: OrderRecord[] = [];
  const channels: ConnectedChannel[] = [];

  try {
    const [tSnap, aiSnap, kbSnap] = await withFirestoreRetry(() =>
      Promise.all([
        getDoc(tenantRef),
        getDoc(doc(db, 'tenants', uid, 'settings', 'aiAgent')),
        getDoc(doc(db, 'tenants', uid, 'settings', 'knowledgeBase')),
      ])
    );
    if (tSnap.exists()) {
      const d = tSnap.data();
      tenant = {
        tenantId: d.tenantId,
        ownerId: d.ownerId,
        ownerName: d.ownerName,
        businessName: d.businessName,
        email: d.email,
        phone: d.phone || '',
        planId: d.planId,
        subscriptionPlanId: d.subscriptionPlanId || d.planId,
        subscriptionPlanName: d.subscriptionPlanName,
        subscriptionStatus: d.subscriptionStatus || 'active',
        subscriptionBillingCycle: d.subscriptionBillingCycle === 'yearly' ? 'yearly' : 'monthly',
        subscriptionExpiresAt: d.subscriptionExpiresAt || undefined,
        maxFacebookPages: typeof d.maxFacebookPages === 'number' ? d.maxFacebookPages : undefined,
        aiMonthlyLimit: typeof d.aiMonthlyLimit === 'number' ? d.aiMonthlyLimit : undefined,
        availableCredits: Number(d.availableCredits) || 0,
        balanceBdt: Number(d.balanceBdt) || 0,
        totalCreditsUsed: Number(d.totalCreditsUsed) || 0,
        unlimitedAI: Boolean(d.unlimitedAI),
        unlimitedAIUntil: typeof d.unlimitedAIUntil === 'string' ? d.unlimitedAIUntil : undefined,
        status: d.status === 'deleted' ? 'deleted' : d.status === 'suspended' ? 'suspended' : 'active',
        permanentlyDeleted: Boolean(d.permanentlyDeleted),
        currency: 'BDT',
        createdAt: d.createdAt?.toDate?.()?.toISOString?.()?.slice(0, 10) || '2026-12-28',
      };
    }

    if (aiSnap.exists()) {
      const d = aiSnap.data();
      aiConfig = {
        tenantId: d.tenantId,
        enabled: Boolean(d.enabled),
        scheduleMode: d.scheduleMode,
        scheduleRange: d.scheduleRange,
        language: d.language,
        tone: d.tone,
        welcomeMessage: d.welcomeMessage,
        businessSummary: d.businessSummary,
        autoCollectOrder: Boolean(d.autoCollectOrder),
        askPhoneFirst: Boolean(d.askPhoneFirst),
        askAddressConfirmation: Boolean(d.askAddressConfirmation),
        humanTakeoverEnabled: Boolean(d.humanTakeoverEnabled),
        takeoverKeywords: d.takeoverKeywords,
        autoReplyDelaySec: Number(d.autoReplyDelaySec) || 2,
        replyToComments: Boolean(d.replyToComments),
        followUpEnabled: Boolean(d.followUpEnabled),
        followUpMinutes: Number(d.followUpMinutes) || 5,
      };
    }

    if (kbSnap.exists()) {
      const d = kbSnap.data();
      knowledgeBase = {
        tenantId: d.tenantId,
        businessInfo: d.businessInfo || '',
        returnPolicy: d.returnPolicy || '',
        deliveryPolicy: d.deliveryPolicy || '',
        paymentMethods: d.paymentMethods || '',
        faqs: Array.isArray(d.faqs) ? d.faqs : [],
      };
    }

    const [pSnap, oSnap, cSnap] = await withFirestoreRetry(() =>
      Promise.all([
        getDocs(
          query(collection(db, 'tenants', uid, 'products'), where('ownerId', '==', uid), limit(50))
        ),
        getDocs(
          query(collection(db, 'tenants', uid, 'orders'), where('ownerId', '==', uid), limit(50))
        ),
        getDocs(
          query(collection(db, 'tenants', uid, 'channels'), where('ownerId', '==', uid), limit(20))
        ),
      ])
    );
    pSnap.forEach((docSnap) => {
      const d = docSnap.data();
      products.push({
        id: docSnap.id,
        tenantId: d.tenantId,
        name: d.name,
        sku: d.sku,
        category: d.category,
        description: d.description,
        regularPrice: Number(d.regularPrice) || 0,
        discountPrice: typeof d.discountPrice === 'number' ? d.discountPrice : undefined,
        deliveryChargeInside: Number(d.deliveryChargeInside) || 80,
        deliveryChargeOutside: Number(d.deliveryChargeOutside) || 130,
        stockStatus: d.stockStatus,
        stockQty: Number(d.stockQty) || 0,
        imageUrl: d.imageUrl || undefined,
        accentTone: d.accentTone || 'bg-orange-50 text-orange-700',
        updatedAt: d.updatedAtLabel || 'আজ',
      });
    });

    oSnap.forEach((docSnap) => {
      orders.push(mapOrderRecordDoc(docSnap.id, docSnap.data()));
    });

    cSnap.forEach((docSnap) => {
      const d = docSnap.data();
      channels.push({
        id: docSnap.id,
        tenantId: d.tenantId,
        platform: d.platform,
        name: d.name,
        handle: d.handle,
        connected: Boolean(d.connected),
        aiEnabled: Boolean(d.aiEnabled),
        inboxReplyEnabled: Boolean(d.inboxReplyEnabled),
        commentReplyEnabled: Boolean(d.commentReplyEnabled),
        commentReplyLocked: Boolean(d.commentReplyLocked),
        statusNote: d.statusNote || '',
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `tenants/${uid}`);
  }

  return { tenant, products, orders, channels, aiConfig, knowledgeBase };
}

export async function saveProfileToFirestore(
  uid: string,
  patch: Pick<TenantProfile, 'ownerName' | 'businessName' | 'phone'>
): Promise<void> {
  const path = `tenants/${uid}`;
  try {
    await updateDoc(doc(db, 'tenants', uid), {
      ownerName: clip(patch.ownerName, 120, 'Owner'),
      businessName: clip(patch.businessName, 160, 'My Store'),
      phone: clip(patch.phone, 32),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveProductToFirestore(
  uid: string,
  item: ProductItem,
  isNew: boolean
): Promise<void> {
  const pid = safeId(item.id);
  const path = `tenants/${uid}/products/${pid}`;
  const ref = doc(db, 'tenants', uid, 'products', pid);
  const basePayload: Record<string, unknown> = {
    name: clip(item.name, 180, 'Product'),
    sku: clip(item.sku, 64, 'SKU'),
    category: clip(item.category, 80),
    description: clip(item.description, 1200),
    regularPrice: Math.max(0, Number(item.regularPrice) || 0),
    deliveryChargeInside: Math.max(0, Number(item.deliveryChargeInside) || 80),
    deliveryChargeOutside: Math.max(0, Number(item.deliveryChargeOutside) || 130),
    stockStatus: item.stockStatus,
    stockQty: Math.max(0, Math.round(Number(item.stockQty) || 0)),
    accentTone: clip(item.accentTone, 80, 'bg-orange-50 text-orange-700'),
    updatedAtLabel: clip(item.updatedAt, 40, 'আজ'),
    updatedAt: serverTimestamp(),
  };
  if (typeof item.discountPrice === 'number') {
    basePayload.discountPrice = Math.max(0, item.discountPrice);
  }
  if (item.imageUrl) {
    basePayload.imageUrl = clip(item.imageUrl, 500);
  }

  try {
    if (isNew) {
      await setDoc(ref, {
        ...basePayload,
        tenantId: uid,
        ownerId: uid,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, basePayload);
    }
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function deleteProductFromFirestore(uid: string, id: string): Promise<void> {
  const pid = safeId(id);
  const path = `tenants/${uid}/products/${pid}`;
  try {
    await deleteDoc(doc(db, 'tenants', uid, 'products', pid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveOrderToFirestore(
  uid: string,
  order: OrderRecord,
  isNew: boolean
): Promise<void> {
  const oid = safeId(order.id);
  const path = `tenants/${uid}/orders/${oid}`;
  const ref = doc(db, 'tenants', uid, 'orders', oid);
  try {
    if (isNew) {
      await setDoc(ref, {
        tenantId: uid,
        ownerId: uid,
        orderNumber: clip(order.orderNumber, 32, '1001'),
        customerName: clip(order.customerName, 120, 'Customer'),
        phone: clip(order.phone, 32, '01XXXXXXXXX'),
        address: clip(order.address, 400),
        productSummary: clip(order.productSummary, 300, 'Order Item'),
        quantity: Math.max(1, Math.round(Number(order.quantity) || 1)),
        deliveryCharge: Math.max(0, Number(order.deliveryCharge) || 80),
        totalAmount: Math.max(0, Number(order.totalAmount) || 0),
        status: order.status,
        channel: order.channel,
        dateLabel: clip(order.dateLabel, 40, 'আজ'),
        createdAtDate: clip(order.createdAt, 20, '2026-12-28'),
        edited: Boolean(order.edited),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        customerName: clip(order.customerName, 120, 'Customer'),
        phone: clip(order.phone, 32, '01XXXXXXXXX'),
        address: clip(order.address, 400),
        productSummary: clip(order.productSummary, 300, 'Order Item'),
        quantity: Math.max(1, Math.round(Number(order.quantity) || 1)),
        deliveryCharge: Math.max(0, Number(order.deliveryCharge) || 80),
        totalAmount: Math.max(0, Number(order.totalAmount) || 0),
        status: order.status,
        ...(order.source === 'messenger_ai' ? { orderStatus: order.status.toLowerCase() } : {}),
        edited: true,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function deleteOrderFromFirestore(uid: string, id: string): Promise<void> {
  const oid = safeId(id);
  const path = `tenants/${uid}/orders/${oid}`;
  try {
    await deleteDoc(doc(db, 'tenants', uid, 'orders', oid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveAIConfigToFirestore(uid: string, cfg: AIAgentConfig): Promise<void> {
  const path = `tenants/${uid}/settings/aiAgent`;
  try {
    await updateDoc(doc(db, 'tenants', uid, 'settings', 'aiAgent'), {
      enabled: Boolean(cfg.enabled),
      scheduleMode: cfg.scheduleMode,
      scheduleRange: clip(cfg.scheduleRange, 100),
      language: cfg.language,
      tone: cfg.tone,
      welcomeMessage: clip(cfg.welcomeMessage, 600),
      businessSummary: clip(cfg.businessSummary, 1200),
      autoCollectOrder: Boolean(cfg.autoCollectOrder),
      askPhoneFirst: Boolean(cfg.askPhoneFirst),
      askAddressConfirmation: Boolean(cfg.askAddressConfirmation),
      humanTakeoverEnabled: Boolean(cfg.humanTakeoverEnabled),
      takeoverKeywords: clip(cfg.takeoverKeywords, 500),
      autoReplyDelaySec: Math.min(60, Math.max(0, Math.round(cfg.autoReplyDelaySec))),
      replyToComments: Boolean(cfg.replyToComments),
      followUpEnabled: Boolean(cfg.followUpEnabled),
      followUpMinutes: Math.min(1440, Math.max(1, Math.round(cfg.followUpMinutes))),
      updatedAt: serverTimestamp(),
    });
    // Keep Phase 5 global AI enable/disable synced on aiPersonality doc if it exists
    await updateDoc(doc(db, 'tenants', uid, 'settings', 'aiPersonality'), {
      aiEnabled: Boolean(cfg.enabled),
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveKnowledgeBaseToFirestore(
  uid: string,
  kb: KnowledgeBaseData
): Promise<void> {
  const path = `tenants/${uid}/settings/knowledgeBase`;
  try {
    await updateDoc(doc(db, 'tenants', uid, 'settings', 'knowledgeBase'), {
      businessInfo: clip(kb.businessInfo, 2000),
      returnPolicy: clip(kb.returnPolicy, 2000),
      deliveryPolicy: clip(kb.deliveryPolicy, 2000),
      paymentMethods: clip(kb.paymentMethods, 500),
      faqs: kb.faqs.slice(0, 30),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ---- Platform Admin Operations ----
export async function checkUserIsAdminInFirestore(uid: string): Promise<boolean> {
  const path = `admins/${safeId(uid)}`;
  try {
    const snap = await withFirestoreRetry(() => getDoc(doc(db, 'admins', safeId(uid))));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function listAllTenantsForAdmin(): Promise<TenantProfile[]> {
  const results: TenantProfile[] = [];
  const path = 'tenants';
  try {
    const q = query(collection(db, 'tenants'), limit(100));
    const snap = await withFirestoreRetry(() => getDocs(q));
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      results.push({
        tenantId: d.tenantId || docSnap.id,
        ownerId: d.ownerId || docSnap.id,
        ownerName: d.ownerName || 'Owner',
        businessName: d.businessName || 'Store',
        email: d.email || '',
        phone: d.phone || '',
        planId:
          d.planId === 'growth' || d.planId === 'business' ? d.planId : 'starter',
        availableCredits: Number(d.availableCredits) || 0,
        balanceBdt: Number(d.balanceBdt) || 0,
        totalCreditsUsed: Number(d.totalCreditsUsed) || 0,
        currency: 'BDT',
        createdAt: d.createdAt?.toDate?.()?.toISOString?.()?.slice(0, 10) || '—',
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
  return results;
}

export async function updateTenantByAdmin(
  tenantId: string,
  patch: Pick<TenantProfile, 'planId' | 'balanceBdt'>
): Promise<void> {
  const tid = safeId(tenantId);
  const path = `tenants/${tid}`;
  try {
    await updateDoc(doc(db, 'tenants', tid), {
      planId: patch.planId,
      subscriptionPlan: patch.planId,
      balanceBdt: Math.min(10000000, Math.max(0, Number(patch.balanceBdt) || 0)),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function listAdminsFromFirestore(): Promise<AdminRecord[]> {
  const results: AdminRecord[] = [];
  const path = 'admins';
  try {
    const q = query(collection(db, 'admins'), limit(50));
    const snap = await withFirestoreRetry(() => getDocs(q));
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      results.push({
        uid: d.uid || docSnap.id,
        email: d.email || '',
        label: d.label || '',
        addedBy: d.addedBy || '',
        createdAt: d.createdAt?.toDate?.()?.toISOString?.()?.slice(0, 10) || '—',
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
  return results;
}

export async function addAdminToFirestore(
  addedByUid: string,
  entry: { uid: string; email: string; label: string }
): Promise<void> {
  const adminUid = safeId(entry.uid);
  const path = `admins/${adminUid}`;
  try {
    await setDoc(doc(db, 'admins', adminUid), {
      uid: adminUid,
      email: clip(entry.email, 180),
      label: clip(entry.label, 80),
      addedBy: safeId(addedByUid),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function removeAdminFromFirestore(adminUid: string): Promise<void> {
  const targetId = safeId(adminUid);
  const path = `admins/${targetId}`;
  try {
    await deleteDoc(doc(db, 'admins', targetId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

function getOrderSortMs(d: Record<string, unknown>): number {
  const ts = d.createdAt as { toDate?: () => Date } | string | undefined;
  if (ts && typeof ts === 'object' && typeof ts.toDate === 'function') {
    return ts.toDate().getTime();
  }
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    if (Number.isFinite(parsed)) return parsed;
  }
  if (typeof d.createdAtDate === 'string') {
    const parsed = Date.parse(d.createdAtDate);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

export function mapOrderRecordDoc(docId: string, d: Record<string, unknown>): OrderRecord {
  const rawStatus = String(d.status || d.orderStatus || 'Pending');
  const normalizedStatus = (
    rawStatus.charAt(0).toUpperCase() + rawStatus.slice(1).toLowerCase()
  ) as OrderRecord['status'];
  const validStatuses: OrderRecord['status'][] = [
    'Pending',
    'Confirmed',
    'Processing',
    'Shipped',
    'Delivered',
    'Cancelled',
  ];
  const createdAtTs = d.createdAt as { toDate?: () => Date } | undefined;
  return {
    id: docId,
    tenantId: String(d.tenantId || ''),
    orderNumber: String(d.orderNumber || d.orderId || docId.slice(-6)),
    customerName: String(d.customerName || 'Customer'),
    phone: String(d.phone || d.customerPhone || ''),
    address: String(d.address || d.customerAddress || ''),
    productSummary: String(d.productSummary || 'Order Item'),
    quantity: Number(d.quantity) || 1,
    deliveryCharge: Number(d.deliveryCharge) || 0,
    totalAmount: Number(d.totalAmount) || 0,
    status: validStatuses.includes(normalizedStatus) ? normalizedStatus : 'Pending',
    channel: (d.channel as OrderRecord['channel']) || 'facebook',
    dateLabel: String(d.dateLabel || 'আজ'),
    createdAt:
      (typeof d.createdAtDate === 'string' && d.createdAtDate) ||
      createdAtTs?.toDate?.()?.toISOString?.()?.slice(0, 10) ||
      new Date().toISOString().slice(0, 10),
    edited: Boolean(d.edited),
    source: d.source === 'messenger_ai' ? 'messenger_ai' : 'manual',
    conversationId: typeof d.conversationId === 'string' ? d.conversationId : undefined,
    pageId: typeof d.pageId === 'string' ? d.pageId : undefined,
    deliveryArea:
      d.deliveryArea === 'inside_dhaka' || d.deliveryArea === 'outside_dhaka'
        ? d.deliveryArea
        : undefined,
    subtotal: typeof d.subtotal === 'number' ? d.subtotal : undefined,
    paymentMethod:
      d.paymentMethod === 'cod' ||
      d.paymentMethod === 'bkash' ||
      d.paymentMethod === 'nagad' ||
      d.paymentMethod === 'bank_transfer' ||
      d.paymentMethod === 'other'
        ? d.paymentMethod
        : undefined,
    customerNote: typeof d.customerNote === 'string' ? d.customerNote : undefined,
    items: Array.isArray(d.items) ? (d.items as OrderRecord['items']) : undefined,
    courierProvider: typeof d.courierProvider === 'string' ? d.courierProvider : undefined,
    courierBookingStatus:
      d.courierBookingStatus === 'pending' ||
      d.courierBookingStatus === 'booked' ||
      d.courierBookingStatus === 'failed' ||
      d.courierBookingStatus === 'cancelled' ||
      d.courierBookingStatus === 'not_booked'
        ? d.courierBookingStatus
        : undefined,
    courierConsignmentId:
      typeof d.courierConsignmentId === 'string' ? d.courierConsignmentId : undefined,
    courierTrackingCode:
      typeof d.courierTrackingCode === 'string' ? d.courierTrackingCode : undefined,
    courierTrackingUrl:
      typeof d.courierTrackingUrl === 'string' ? d.courierTrackingUrl : undefined,
    courierBookedAt: typeof d.courierBookedAt === 'string' ? d.courierBookedAt : undefined,
    courierResponseReference:
      typeof d.courierResponseReference === 'string' ? d.courierResponseReference : undefined,
    courierDeliveryStatus:
      typeof d.courierDeliveryStatus === 'string' ? d.courierDeliveryStatus : undefined,
    courierLastTrackingAt:
      typeof d.courierLastTrackingAt === 'string' ? d.courierLastTrackingAt : undefined,
    courierLastError: typeof d.courierLastError === 'string' ? d.courierLastError : undefined,
  };
}

export function subscribeTenantOrders(
  uid: string,
  onOrders: (orders: OrderRecord[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const safeUid = safeId(uid);
  const path = `tenants/${safeUid}/orders`;
  const q = query(
    collection(db, 'tenants', safeUid, 'orders'),
    where('ownerId', '==', safeUid),
    limit(60)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: Array<{ order: OrderRecord; sortMs: number }> = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data();
        items.push({
          order: mapOrderRecordDoc(docSnap.id, d),
          sortMs: getOrderSortMs(d),
        });
      });
      items.sort((a, b) => b.sortMs - a.sortMs);
      onOrders(items.map((x) => x.order));
    },
    (error) => {
      if (onError) onError(error);
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch {
        // Surfaced via onError
      }
    }
  );
}

export function subscribeTenantRealtimeSync(
  uid: string,
  onPatch: (patch: Partial<TenantProfile>) => void,
  onError?: (err: unknown) => void
): () => void {
  const safeUid = safeId(uid);

  const unsubTenant = onSnapshot(
    doc(db, 'tenants', safeUid),
    (snap) => {
      if (!snap.exists()) return;
      const d = snap.data();
      const patch: Partial<TenantProfile> = {
        planId:
          d.planId === 'growth' || d.planId === 'business'
            ? d.planId
            : d.planId === 'starter'
            ? 'starter'
            : undefined,
        subscriptionPlanId: typeof d.subscriptionPlanId === 'string' ? d.subscriptionPlanId : undefined,
        subscriptionPlanName: typeof d.subscriptionPlanName === 'string' ? d.subscriptionPlanName : undefined,
        subscriptionStatus:
          d.subscriptionStatus === 'active' ||
          d.subscriptionStatus === 'pending' ||
          d.subscriptionStatus === 'expired' ||
          d.subscriptionStatus === 'cancelled' ||
          d.subscriptionStatus === 'suspended'
            ? d.subscriptionStatus
            : undefined,
        subscriptionBillingCycle:
          d.subscriptionBillingCycle === 'yearly'
            ? 'yearly'
            : d.subscriptionBillingCycle === 'monthly'
            ? 'monthly'
            : undefined,
        subscriptionExpiresAt: typeof d.subscriptionExpiresAt === 'string' ? d.subscriptionExpiresAt : undefined,
        maxFacebookPages: typeof d.maxFacebookPages === 'number' ? d.maxFacebookPages : undefined,
        aiMonthlyLimit: typeof d.aiMonthlyLimit === 'number' ? d.aiMonthlyLimit : undefined,
        unlimitedAI: typeof d.unlimitedAI === 'boolean' ? d.unlimitedAI : undefined,
        unlimitedAIUntil: typeof d.unlimitedAIUntil === 'string' ? d.unlimitedAIUntil : undefined,
        status: d.status === 'deleted' ? 'deleted' : d.status === 'suspended' ? 'suspended' : 'active',
        permanentlyDeleted: Boolean(d.permanentlyDeleted),
      };
      if (typeof d.ownerName === 'string' && d.ownerName) patch.ownerName = d.ownerName;
      if (typeof d.businessName === 'string' && d.businessName) patch.businessName = d.businessName;
      if (typeof d.phone === 'string') patch.phone = d.phone;
      if (typeof d.availableCredits === 'number') patch.availableCredits = d.availableCredits;
      if (typeof d.totalCreditsUsed === 'number') patch.totalCreditsUsed = d.totalCreditsUsed;
      onPatch(patch);
    },
    (error) => {
      if (onError) onError(error);
    }
  );

  const unsubCredits = onSnapshot(
    doc(db, 'tenants', safeUid, 'billing', 'credits'),
    (snap) => {
      if (!snap.exists()) return;
      const d = snap.data();
      const patch: Partial<TenantProfile> = {};
      if (typeof d.availableCredits === 'number') patch.availableCredits = d.availableCredits;
      if (typeof d.totalUsed === 'number') patch.totalCreditsUsed = d.totalUsed;
      if (typeof d.unlimitedAI === 'boolean') patch.unlimitedAI = d.unlimitedAI;
      if (typeof d.unlimitedAIUntil === 'string') patch.unlimitedAIUntil = d.unlimitedAIUntil;
      if (Object.keys(patch).length > 0) onPatch(patch);
    },
    (error) => {
      if (onError) onError(error);
    }
  );

  return () => {
    unsubTenant();
    unsubCredits();
  };
}


