import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  fsGetDoc,
  fsListCollection,
  fsPatchDoc,
  fsTimestamp,
  getAdminContext,
  sanitizeDocId,
  type ServerFirestoreContext,
} from './firestoreAdmin.ts';
import { applyAdminCreditAction } from './creditService.ts';

/**
 * Subscription Plans & Per-Tenant Subscription Lifecycle Service.
 *
 * - Stores configurable subscription plans in `systemConfig/subscriptionPlans`
 *   with `.data/subscription-plans.json` fallback.
 * - Stores per-tenant subscription history records in `tenants/{tid}/subscriptions/{subId}`
 *   and mirrors current status/plan/expiry/limits onto `tenants/{tid}`.
 */

export type SubscriptionStatus = 'active' | 'pending' | 'expired' | 'cancelled' | 'suspended';
export type SubscriptionBillingCycle = 'monthly' | 'yearly';

export interface SubscriptionPlanConfig {
  planId: string;
  name: string;
  nameBn: string;
  descriptionBn: string;
  monthlyPriceBdt: number;
  yearlyPriceBdt: number;
  includedCredits: number;
  durationDays: number;
  maxFacebookPages: number;
  aiMonthlyLimit: number; // 0 = unlimited / credit-metered
  active: boolean;
  popular: boolean;
  sortOrder: number;
}

export interface TenantSubscriptionRecord {
  subscriptionId: string;
  tenantId: string;
  planId: string;
  planName: string;
  billingCycle: SubscriptionBillingCycle;
  status: SubscriptionStatus;
  priceBdt: number;
  includedCredits: number;
  maxFacebookPages: number;
  aiMonthlyLimit: number;
  startedAt: string;
  expiresAt: string;
  assignedBy: string;
  reason: string;
  paymentId?: string;
  createdAt: string;
  updatedAt: string;
}

export const DEFAULT_SUBSCRIPTION_PLANS: SubscriptionPlanConfig[] = [
  {
    planId: 'starter',
    name: 'Starter',
    nameBn: 'স্টার্টার প্ল্যান',
    descriptionBn: 'নতুন অনলাইন শপের জন্য ১টি Facebook পেজ ও ফ্রি ট্রায়াল ক্রেডিট।',
    monthlyPriceBdt: 0,
    yearlyPriceBdt: 0,
    includedCredits: 500,
    durationDays: 30,
    maxFacebookPages: 2,
    aiMonthlyLimit: 5000,
    active: true,
    popular: false,
    sortOrder: 1,
  },
  {
    planId: 'growth',
    name: 'Growth',
    nameBn: 'গ্রোথ প্ল্যান',
    descriptionBn: 'নিয়মিত অর্ডার আসা ব্যবসার জন্য একাধিক পেজ ও মাসিক ক্রেডিট।',
    monthlyPriceBdt: 990,
    yearlyPriceBdt: 9900,
    includedCredits: 2500,
    durationDays: 30,
    maxFacebookPages: 5,
    aiMonthlyLimit: 25000,
    active: true,
    popular: true,
    sortOrder: 2,
  },
  {
    planId: 'business',
    name: 'Business',
    nameBn: 'বিজনেস প্ল্যান',
    descriptionBn: 'বড় ব্র্যান্ড ও এজেন্সির জন্য সর্বোচ্চ পেজ লিমিট ও উচ্চ ভলিউম AI।',
    monthlyPriceBdt: 2490,
    yearlyPriceBdt: 24900,
    includedCredits: 8000,
    durationDays: 30,
    maxFacebookPages: 20,
    aiMonthlyLimit: 100000,
    active: true,
    popular: false,
    sortOrder: 3,
  },
];

let cachedPlans: { items: SubscriptionPlanConfig[]; expiresAt: number } | null = null;
const CACHE_TTL_MS = 30_000;

function getLocalPlansPath(): string {
  return path.resolve(process.cwd(), '.data', 'subscription-plans.json');
}

export function sanitizeSubscriptionPlanList(raw: unknown): SubscriptionPlanConfig[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const seen = new Set<string>();
  const out: SubscriptionPlanConfig[] = [];

  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const planId = typeof obj.planId === 'string' ? obj.planId.trim().toLowerCase() : '';
    if (!/^[a-z0-9_-]{2,40}$/.test(planId) || seen.has(planId)) continue;
    seen.add(planId);

    const monthlyPriceBdt = Math.max(0, Math.min(1_000_000, Number(obj.monthlyPriceBdt) || 0));
    const yearlyPriceBdt = Math.max(
      0,
      Math.min(10_000_000, Number(obj.yearlyPriceBdt) || Math.round(monthlyPriceBdt * 10))
    );
    const includedCredits = Math.max(0, Math.min(1_000_000, Math.trunc(Number(obj.includedCredits) || 0)));
    const durationDays = Math.max(1, Math.min(3650, Math.trunc(Number(obj.durationDays) || 30)));
    const maxFacebookPages = Math.max(1, Math.min(500, Math.trunc(Number(obj.maxFacebookPages) || 1)));
    const aiMonthlyLimit = Math.max(0, Math.min(10_000_000, Math.trunc(Number(obj.aiMonthlyLimit) || 0)));

    out.push({
      planId,
      name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim().slice(0, 60) : planId,
      nameBn:
        typeof obj.nameBn === 'string' && obj.nameBn.trim()
          ? obj.nameBn.trim().slice(0, 80)
          : typeof obj.name === 'string'
          ? obj.name.trim().slice(0, 80)
          : planId,
      descriptionBn: typeof obj.descriptionBn === 'string' ? obj.descriptionBn.trim().slice(0, 240) : '',
      monthlyPriceBdt: Math.round(monthlyPriceBdt * 100) / 100,
      yearlyPriceBdt: Math.round(yearlyPriceBdt * 100) / 100,
      includedCredits,
      durationDays,
      maxFacebookPages,
      aiMonthlyLimit,
      active: obj.active !== false,
      popular: Boolean(obj.popular),
      sortOrder: Math.trunc(Number(obj.sortOrder) || i + 1),
    });
  }

  out.sort((a, b) => a.sortOrder - b.sortOrder);
  return out.length > 0 ? out : null;
}

function readLocalPlans(): SubscriptionPlanConfig[] | null {
  const fp = getLocalPlansPath();
  if (!fs.existsSync(fp)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(fp, 'utf8')) as { plans?: unknown };
    return sanitizeSubscriptionPlanList(parsed?.plans);
  } catch {
    return null;
  }
}

function writeLocalPlans(plans: SubscriptionPlanConfig[]): void {
  const fp = getLocalPlansPath();
  const dir = path.dirname(fp);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${fp}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ plans, updatedAt: new Date().toISOString() }, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
  fs.renameSync(tmp, fp);
}

export async function getAllSubscriptionPlans(
  ctx?: ServerFirestoreContext | null
): Promise<SubscriptionPlanConfig[]> {
  const now = Date.now();
  if (cachedPlans && cachedPlans.expiresAt > now) {
    return cachedPlans.items;
  }
  let items: SubscriptionPlanConfig[] | null = null;
  if (ctx) {
    try {
      const doc = await fsGetDoc(ctx, 'systemConfig/subscriptionPlans');
      if (doc && doc.plans) {
        items = sanitizeSubscriptionPlanList(doc.plans);
      }
    } catch {
      // Fallback
    }
  }
  if (!items) items = readLocalPlans();
  const resolved = items || DEFAULT_SUBSCRIPTION_PLANS;
  cachedPlans = { items: resolved, expiresAt: now + CACHE_TTL_MS };
  return resolved;
}

export async function getActiveSubscriptionPlans(
  ctx?: ServerFirestoreContext | null
): Promise<SubscriptionPlanConfig[]> {
  const all = await getAllSubscriptionPlans(ctx);
  return all.filter((p) => p.active);
}

export async function resolveSubscriptionPlan(
  planId: string,
  ctx?: ServerFirestoreContext | null,
  includeInactive = false
): Promise<SubscriptionPlanConfig | null> {
  const clean = planId.trim().toLowerCase();
  if (!clean) return null;
  const all = await getAllSubscriptionPlans(ctx);
  return all.find((p) => p.planId === clean && (includeInactive || p.active)) || null;
}

export async function saveSubscriptionPlans(
  plans: SubscriptionPlanConfig[],
  updatedByEmail: string,
  preferredCtx?: ServerFirestoreContext | null
): Promise<{ plans: SubscriptionPlanConfig[]; storage: 'firestore' | 'local_fallback' }> {
  const sanitized = sanitizeSubscriptionPlanList(plans);
  if (!sanitized || sanitized.length === 0) {
    throw new Error('কমপক্ষে একটি বৈধ সাবস্ক্রিপশন প্ল্যান প্রয়োজন।');
  }
  const nowIso = new Date().toISOString();
  let storage: 'firestore' | 'local_fallback' = 'local_fallback';
  const ctx = preferredCtx || (await getAdminContext().catch(() => null));
  if (ctx) {
    try {
      await fsPatchDoc(ctx, 'systemConfig/subscriptionPlans', {
        plans: sanitized,
        updatedBy: updatedByEmail.slice(0, 180),
        updatedAt: fsTimestamp(nowIso),
      });
      storage = 'firestore';
    } catch {
      writeLocalPlans(sanitized);
    }
  } else {
    writeLocalPlans(sanitized);
  }
  cachedPlans = { items: sanitized, expiresAt: Date.now() + CACHE_TTL_MS };
  return { plans: sanitized, storage };
}

export function clearSubscriptionPlanCache(): void {
  cachedPlans = null;
}

/**
 * Pure expiry & status helper for subscriptions (also exported for tests).
 */
export function computeSubscriptionExpiry(params: {
  currentExpiresAt?: string;
  extendFromExisting?: boolean;
  durationDays: number;
  billingCycle: SubscriptionBillingCycle;
  nowMs?: number;
}): { startedAt: string; expiresAt: string } {
  const nowMs = params.nowMs ?? Date.now();
  const baseDays = Math.max(1, params.durationDays || 30);
  const effectiveDays = params.billingCycle === 'yearly' ? baseDays * 12 : baseDays;
  const addMs = effectiveDays * 86_400_000;

  let anchorMs = nowMs;
  if (params.extendFromExisting && params.currentExpiresAt) {
    const existingMs = Date.parse(params.currentExpiresAt);
    if (Number.isFinite(existingMs) && existingMs > nowMs) {
      anchorMs = existingMs;
    }
  }
  return {
    startedAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(anchorMs + addMs).toISOString(),
  };
}

export function normalizeTenantSubscriptionStatus(
  rawStatus: unknown,
  expiresAt: string,
  tenantStatus?: unknown,
  nowMs = Date.now()
): SubscriptionStatus {
  if (tenantStatus === 'suspended' || rawStatus === 'suspended') return 'suspended';
  if (rawStatus === 'cancelled') return 'cancelled';
  if (rawStatus === 'pending') return 'pending';
  if (rawStatus === 'expired') return 'expired';
  if (expiresAt) {
    const expMs = Date.parse(expiresAt);
    if (Number.isFinite(expMs) && expMs <= nowMs) {
      return 'expired';
    }
  }
  return 'active';
}

export async function listTenantSubscriptionHistory(
  ctx: ServerFirestoreContext,
  tenantId: string,
  maxItems = 50
): Promise<TenantSubscriptionRecord[]> {
  const tid = sanitizeDocId(tenantId);
  const docs = await fsListCollection(ctx, `tenants/${tid}/subscriptions`, maxItems).catch(() => []);
  const items: TenantSubscriptionRecord[] = docs.map((d) => ({
    subscriptionId: String(d.subscriptionId || d.__id || ''),
    tenantId: tid,
    planId: String(d.planId || 'starter'),
    planName: String(d.planName || d.planId || 'Starter'),
    billingCycle: d.billingCycle === 'yearly' ? 'yearly' : 'monthly',
    status: normalizeTenantSubscriptionStatus(d.status, String(d.expiresAt || '')),
    priceBdt: Number(d.priceBdt) || 0,
    includedCredits: Math.max(0, Math.trunc(Number(d.includedCredits) || 0)),
    maxFacebookPages: Math.max(1, Math.trunc(Number(d.maxFacebookPages) || 1)),
    aiMonthlyLimit: Math.max(0, Math.trunc(Number(d.aiMonthlyLimit) || 0)),
    startedAt: String(d.startedAt || ''),
    expiresAt: String(d.expiresAt || ''),
    assignedBy: String(d.assignedBy || ''),
    reason: String(d.reason || ''),
    ...(typeof d.paymentId === 'string' && d.paymentId ? { paymentId: d.paymentId } : {}),
    createdAt: String(d.createdAt || ''),
    updatedAt: String(d.updatedAt || ''),
  }));
  items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return items;
}

export async function updateTenantSubscription(
  ctx: ServerFirestoreContext,
  params: {
    tenantId: string;
    planId: string;
    billingCycle?: SubscriptionBillingCycle;
    action: 'assign' | 'upgrade' | 'downgrade' | 'extend' | 'cancel' | 'activate';
    durationDays?: number;
    allocateCredits?: number;
    adminId: string;
    adminEmail: string;
    reason: string;
    paymentId?: string;
    customExpiresAt?: string;
  }
): Promise<{
  ok: boolean;
  record?: TenantSubscriptionRecord;
  previousPlanId: string;
  previousStatus: SubscriptionStatus;
  creditResult?: unknown;
  error?: string;
}> {
  const tid = sanitizeDocId(params.tenantId);
  const tenantDoc = await fsGetDoc(ctx, `tenants/${tid}`);
  if (!tenantDoc) {
    return { ok: false, previousPlanId: 'starter', previousStatus: 'active', error: 'ক্লায়েন্ট পাওয়া যায়নি।' };
  }

  const previousPlanId = String(tenantDoc.planId || tenantDoc.subscriptionPlan || 'starter');
  const previousExpiresAt = String(tenantDoc.subscriptionExpiresAt || tenantDoc.subscriptionExpiry || '');
  const previousStatus = normalizeTenantSubscriptionStatus(
    tenantDoc.subscriptionStatus,
    previousExpiresAt,
    tenantDoc.status
  );

  const plan =
    (await resolveSubscriptionPlan(params.planId, ctx, true)) ||
    (await resolveSubscriptionPlan(previousPlanId, ctx, true)) ||
    DEFAULT_SUBSCRIPTION_PLANS[0];

  const billingCycle: SubscriptionBillingCycle =
    params.billingCycle === 'yearly' ? 'yearly' : 'monthly';
  const durationDays = Math.max(
    1,
    Math.min(3650, Math.trunc(params.durationDays || plan.durationDays || 30))
  );

  const nowIso = new Date().toISOString();
  const isCancel = params.action === 'cancel';
  const isExtend = params.action === 'extend';

  let startedAt = String(tenantDoc.subscriptionStartedAt || nowIso);
  let expiresAt = previousExpiresAt;

  if (params.customExpiresAt && Number.isFinite(Date.parse(params.customExpiresAt))) {
    expiresAt = new Date(params.customExpiresAt).toISOString();
  } else if (!isCancel) {
    const computed = computeSubscriptionExpiry({
      currentExpiresAt: previousExpiresAt,
      extendFromExisting: isExtend || params.action === 'activate',
      durationDays,
      billingCycle: isExtend && !params.billingCycle ? 'monthly' : billingCycle,
    });
    if (!isExtend) startedAt = computed.startedAt;
    expiresAt = computed.expiresAt;
  }

  const nextStatus: SubscriptionStatus = isCancel ? 'cancelled' : 'active';
  const legacyPlanTier: 'starter' | 'growth' | 'business' =
    plan.planId === 'business' || plan.planId === 'enterprise'
      ? 'business'
      : plan.planId === 'growth'
      ? 'growth'
      : 'starter';

  // Keep `planId` compatible with existing schema enum while saving rich `subscriptionPlanId`
  const tenantUpdate: Record<string, unknown> = {
    planId: legacyPlanTier,
    subscriptionPlan: legacyPlanTier,
    subscriptionPlanId: plan.planId,
    subscriptionPlanName: plan.name,
    subscriptionStatus: nextStatus,
    subscriptionBillingCycle: billingCycle,
    subscriptionStartedAt: startedAt,
    subscriptionExpiresAt: expiresAt,
    maxFacebookPages: plan.maxFacebookPages,
    aiMonthlyLimit: plan.aiMonthlyLimit,
    updatedAt: fsTimestamp(nowIso),
  };

  await fsPatchDoc(ctx, `tenants/${tid}`, tenantUpdate, Object.keys(tenantUpdate));

  const subId = sanitizeDocId(`sub_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`);
  const priceBdt = billingCycle === 'yearly' ? plan.yearlyPriceBdt : plan.monthlyPriceBdt;
  const record: TenantSubscriptionRecord = {
    subscriptionId: subId,
    tenantId: tid,
    planId: plan.planId,
    planName: plan.name,
    billingCycle,
    status: nextStatus,
    priceBdt,
    includedCredits: plan.includedCredits,
    maxFacebookPages: plan.maxFacebookPages,
    aiMonthlyLimit: plan.aiMonthlyLimit,
    startedAt,
    expiresAt,
    assignedBy: params.adminEmail,
    reason: params.reason.slice(0, 240),
    ...(params.paymentId ? { paymentId: params.paymentId } : {}),
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  await fsPatchDoc(ctx, `tenants/${tid}/subscriptions/${subId}`, {
    ...record,
    ownerId: tid,
    createdAt: fsTimestamp(nowIso),
    updatedAt: fsTimestamp(nowIso),
  });

  let creditResult: unknown = null;
  const creditsToAllocate = Math.max(0, Math.min(500_000, Math.trunc(params.allocateCredits ?? 0)));
  if (!isCancel && creditsToAllocate > 0) {
    creditResult = await applyAdminCreditAction(ctx, {
      tenantId: tid,
      mode: 'subscription_allocation',
      amount: creditsToAllocate,
      reason: `Subscription ${params.action} (${plan.name}): ${params.reason}`,
      adminId: params.adminId,
      idempotencyKey: `sub_${subId}_${tid}_${plan.planId}`,
      referenceId: subId,
    });
  }

  return {
    ok: true,
    record,
    previousPlanId,
    previousStatus,
    creditResult,
  };
}
