import crypto from 'node:crypto';
import {
  fsGetDoc,
  fsListCollection,
  fsPatchDoc,
  fsRunTransaction,
  fsTimestamp,
  sanitizeDocId,
  type FsTxWrite,
  type ServerFirestoreContext,
} from './firestoreAdmin.ts';

/**
 * Tenant-Isolated Atomic Credit Ledger & Billing Service (Phase 7).
 *
 * Strictly enforces:
 * - Atomic Firestore transactions with optimistic concurrency preconditions
 * - Per-tenant credit balance at `tenants/{tenantId}/billing/credits`
 * - Immutable ledger entries at `tenants/{tenantId}/creditTransactions/{transactionId}`
 * - Idempotency keys to guarantee webhook retries or duplicate callbacks NEVER double-deduct or double-credit
 * - Non-negative balance invariant (`balanceAfter >= 0`)
 * - Durable reconciliation record if an AI reply was delivered but deduction failed transiently
 */

export const INITIAL_WELCOME_CREDITS = 0;
export const INITIAL_WELCOME_BALANCE_BDT = 50;
export const LOW_CREDIT_THRESHOLD = 100;
export const CRITICAL_CREDIT_THRESHOLD = 25;

export type CreditTxType =
  | 'purchase'
  | 'deduction'
  | 'refund'
  | 'adjustment'
  | 'manual_recharge'
  | 'admin_deduction'
  | 'bonus_credit'
  | 'ai_usage'
  | 'subscription_allocation';

export const VALID_CREDIT_TX_TYPES = new Set<CreditTxType>([
  'purchase',
  'deduction',
  'refund',
  'adjustment',
  'manual_recharge',
  'admin_deduction',
  'bonus_credit',
  'ai_usage',
  'subscription_allocation',
]);

export interface CreditBalanceDoc {
  tenantId: string;
  availableCredits: number;
  totalPurchased: number;
  totalBonusCredits: number;
  totalUsed: number;
  unlimitedAI: boolean;
  unlimitedAIUntil: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreditTransactionDoc {
  transactionId: string;
  tenantId: string;
  type: CreditTxType;
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
  description: string;
  referenceId: string;
  idempotencyKey: string;
  adminId?: string;
  reason?: string;
  adminNote?: string;
  createdAt: string;
}

export type PaymentStatus =
  | 'pending'
  | 'processing'
  | 'completed'
  | 'rejected'
  | 'failed'
  | 'cancelled'
  | 'expired';

export type PaymentGatewayId =
  | 'uddoktapay'
  | 'bkash'
  | 'bkash_manual'
  | 'nagad_manual'
  | 'bank_manual';

export interface PaymentRecordDoc {
  paymentId: string;
  tenantId: string;
  gateway: PaymentGatewayId;
  packageId: string;
  credits: number;
  amount: number;
  currency: 'BDT';
  paymentReference: string;
  gatewayInvoiceId: string;
  gatewayPaymentId: string;
  gatewayTransactionId: string;
  paymentStatus: PaymentStatus;
  statusReason: string;
  customerName?: string;
  senderNumber?: string;
  paymentTargetType?: 'credits' | 'subscription';
  subscriptionPlanId?: string;
  billingCycle?: 'monthly' | 'yearly';
  rejectionReason?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  gatewayResponseSummary?: Record<string, string | number | boolean>;
  verifiedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreditMutationResult {
  ok: boolean;
  code:
    | 'ok'
    | 'duplicate'
    | 'duplicate_txid'
    | 'unlimited_skipped'
    | 'insufficient_credits'
    | 'payment_not_found'
    | 'amount_mismatch'
    | 'currency_mismatch'
    | 'error';
  balanceBefore: number;
  balanceAfter: number;
  transactionId: string;
  chargedAmount?: number;
  message?: string;
}

/**
 * Pure check for whether a tenant currently has an active Unlimited AI override.
 */
export function isTenantUnlimitedAIActive(
  balance: { unlimitedAI?: boolean; unlimitedAIUntil?: string } | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!balance || !balance.unlimitedAI) return false;
  const until = typeof balance.unlimitedAIUntil === 'string' ? balance.unlimitedAIUntil.trim() : '';
  if (!until) return true;
  const expiryMs = Date.parse(until);
  if (!Number.isFinite(expiryMs)) return true;
  return expiryMs > nowMs;
}

/**
 * Pure deterministic ledger ID from an idempotency key (safe Firestore doc ID).
 */
export function idempotencyDocId(prefix: string, idempotencyKey: string): string {
  const hash = crypto.createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 32);
  return sanitizeDocId(`${prefix}_${hash}`);
}

/**
 * Pure balance validation helper for unit tests and transaction guards.
 */
export function computeNextCreditBalance(
  currentBalance: number,
  delta: number
): { ok: true; balanceAfter: number } | { ok: false; reason: 'negative_balance' | 'invalid_amount' } {
  if (!Number.isFinite(currentBalance) || currentBalance < 0 || !Number.isFinite(delta) || delta === 0) {
    return { ok: false, reason: 'invalid_amount' };
  }
  const next = Math.trunc(currentBalance) + Math.trunc(delta);
  if (next < 0) {
    return { ok: false, reason: 'negative_balance' };
  }
  return { ok: true, balanceAfter: next };
}

/**
 * Minimal in-process per-tenant queue to smooth bursts of concurrent AI replies on the same node,
 * paired with Firestore transaction optimistic concurrency control for multi-instance safety.
 */
const tenantLocks =
  ((globalThis as unknown as { __spCreditLocks?: Map<string, Promise<unknown>> }).__spCreditLocks ??=
    new Map<string, Promise<unknown>>());

export async function withTenantCreditLock<T>(tenantId: string, fn: () => Promise<T>): Promise<T> {
  const key = sanitizeDocId(tenantId);
  const prev = tenantLocks.get(key) || Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  tenantLocks.set(key, prev.then(() => next));
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (tenantLocks.get(key) === next) {
      tenantLocks.delete(key);
    }
  }
}

function asNonNegInt(val: unknown, fallback = 0): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.trunc(n));
}

function asStr(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val : fallback;
}

function creditsDocPath(tenantId: string): string {
  return `tenants/${sanitizeDocId(tenantId)}/billing/credits`;
}

function txDocPath(tenantId: string, transactionId: string): string {
  return `tenants/${sanitizeDocId(tenantId)}/creditTransactions/${sanitizeDocId(transactionId)}`;
}

function paymentDocPath(tenantId: string, paymentId: string): string {
  return `tenants/${sanitizeDocId(tenantId)}/payments/${sanitizeDocId(paymentId)}`;
}

function normalizeTxType(raw: unknown): CreditTxType {
  if (typeof raw === 'string' && VALID_CREDIT_TX_TYPES.has(raw as CreditTxType)) {
    return raw as CreditTxType;
  }
  return 'adjustment';
}

function normalizeCreditDoc(
  tenantId: string,
  billingDoc: Record<string, unknown> | null,
  rootTenantDoc: Record<string, unknown> | null
): CreditBalanceDoc {
  const nowIso = new Date().toISOString();
  const rootBonus = rootTenantDoc ? asNonNegInt(rootTenantDoc.totalBonusCredits, 0) : 0;
  const rootUnlimited = Boolean(rootTenantDoc?.unlimitedAI);
  const rootUnlimitedUntil = asStr(rootTenantDoc?.unlimitedAIUntil, '');

  if (billingDoc) {
    return {
      tenantId: sanitizeDocId(tenantId),
      availableCredits: asNonNegInt(billingDoc.availableCredits, 0),
      totalPurchased: asNonNegInt(billingDoc.totalPurchased, 0),
      totalBonusCredits: asNonNegInt(billingDoc.totalBonusCredits, rootBonus),
      totalUsed: asNonNegInt(billingDoc.totalUsed, 0),
      unlimitedAI:
        typeof billingDoc.unlimitedAI === 'boolean' ? billingDoc.unlimitedAI : rootUnlimited,
      unlimitedAIUntil: asStr(billingDoc.unlimitedAIUntil, rootUnlimitedUntil),
      createdAt: asStr(billingDoc.createdAt, nowIso),
      updatedAt: asStr(billingDoc.updatedAt, nowIso),
    };
  }
  // Seed cleanly from existing Phase 2 root tenant balance when billing/credits is first accessed
  const seedAvailable = rootTenantDoc
    ? asNonNegInt(rootTenantDoc.availableCredits, INITIAL_WELCOME_CREDITS)
    : INITIAL_WELCOME_CREDITS;
  const seedUsed = rootTenantDoc ? asNonNegInt(rootTenantDoc.totalCreditsUsed, 0) : 0;
  return {
    tenantId: sanitizeDocId(tenantId),
    availableCredits: seedAvailable,
    totalPurchased: 0,
    totalBonusCredits: rootBonus,
    totalUsed: seedUsed,
    unlimitedAI: rootUnlimited,
    unlimitedAIUntil: rootUnlimitedUntil,
    createdAt: asStr(rootTenantDoc?.createdAt, nowIso),
    updatedAt: nowIso,
  };
}

/**
 * Reads a tenant's current credit balance (initializing from legacy `tenants/{tid}` if needed).
 */
export async function getTenantCreditBalance(
  ctx: ServerFirestoreContext,
  tenantId: string
): Promise<CreditBalanceDoc> {
  const tid = sanitizeDocId(tenantId);
  const [billingDoc, rootTenantDoc] = await Promise.all([
    fsGetDoc(ctx, creditsDocPath(tid)).catch(() => null),
    fsGetDoc(ctx, `tenants/${tid}`).catch(() => null),
  ]);
  return normalizeCreditDoc(tid, billingDoc, rootTenantDoc);
}

/**
 * Lists recent credit ledger transactions for a tenant (strictly scoped by tenantId).
 */
export async function listTenantCreditTransactions(
  ctx: ServerFirestoreContext,
  tenantId: string,
  maxItems = 100
): Promise<CreditTransactionDoc[]> {
  const tid = sanitizeDocId(tenantId);
  const docs = await fsListCollection(
    ctx,
    `tenants/${tid}/creditTransactions`,
    Math.min(200, Math.max(1, maxItems))
  ).catch(() => []);
  const items: CreditTransactionDoc[] = docs.map((d) => ({
    transactionId: asStr(d.transactionId || d.__id),
    tenantId: tid,
    type: normalizeTxType(d.type),
    amount: Math.trunc(Number(d.amount) || 0),
    balanceBefore: asNonNegInt(d.balanceBefore, 0),
    balanceAfter: asNonNegInt(d.balanceAfter, 0),
    description: asStr(d.description, ''),
    referenceId: asStr(d.referenceId, ''),
    idempotencyKey: asStr(d.idempotencyKey, ''),
    ...(typeof d.adminId === 'string' && d.adminId ? { adminId: d.adminId } : {}),
    ...(typeof d.reason === 'string' && d.reason ? { reason: d.reason } : {}),
    ...(typeof d.adminNote === 'string' && d.adminNote ? { adminNote: d.adminNote } : {}),
    createdAt: asStr(d.createdAt, ''),
  }));
  items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return items.slice(0, maxItems);
}

/**
 * Lists recent payment records for a tenant (strictly scoped by tenantId).
 */
export async function listTenantPayments(
  ctx: ServerFirestoreContext,
  tenantId: string,
  maxItems = 100
): Promise<PaymentRecordDoc[]> {
  const tid = sanitizeDocId(tenantId);
  const docs = await fsListCollection(
    ctx,
    `tenants/${tid}/payments`,
    Math.min(200, Math.max(1, maxItems))
  ).catch(() => []);
  const normalizeGateway = (raw: unknown): PaymentGatewayId => {
    if (
      raw === 'bkash' ||
      raw === 'bkash_manual' ||
      raw === 'nagad_manual' ||
      raw === 'bank_manual'
    ) {
      return raw;
    }
    return 'uddoktapay';
  };
  const items: PaymentRecordDoc[] = docs.map((d) => ({
    paymentId: asStr(d.paymentId || d.__id),
    tenantId: tid,
    gateway: normalizeGateway(d.gateway),
    packageId: asStr(d.packageId, ''),
    credits: asNonNegInt(d.credits, 0),
    amount: Math.max(0, Number(d.amount) || 0),
    currency: 'BDT',
    paymentReference: asStr(d.paymentReference, ''),
    gatewayInvoiceId: asStr(d.gatewayInvoiceId, ''),
    gatewayPaymentId: asStr(d.gatewayPaymentId, ''),
    gatewayTransactionId: asStr(d.gatewayTransactionId, ''),
    paymentStatus:
      d.paymentStatus === 'pending' ||
      d.paymentStatus === 'processing' ||
      d.paymentStatus === 'completed' ||
      d.paymentStatus === 'rejected' ||
      d.paymentStatus === 'failed' ||
      d.paymentStatus === 'cancelled' ||
      d.paymentStatus === 'expired'
        ? d.paymentStatus
        : 'pending',
    statusReason: asStr(d.statusReason, ''),
    ...(typeof d.customerName === 'string' && d.customerName ? { customerName: d.customerName } : {}),
    ...(typeof d.senderNumber === 'string' && d.senderNumber ? { senderNumber: d.senderNumber } : {}),
    ...(d.paymentTargetType === 'subscription' || d.paymentTargetType === 'credits'
      ? { paymentTargetType: d.paymentTargetType }
      : {}),
    ...(typeof d.subscriptionPlanId === 'string' && d.subscriptionPlanId
      ? { subscriptionPlanId: d.subscriptionPlanId }
      : {}),
    ...(d.billingCycle === 'monthly' || d.billingCycle === 'yearly'
      ? { billingCycle: d.billingCycle }
      : {}),
    ...(typeof d.rejectionReason === 'string' && d.rejectionReason
      ? { rejectionReason: d.rejectionReason }
      : {}),
    ...(typeof d.reviewedBy === 'string' && d.reviewedBy ? { reviewedBy: d.reviewedBy } : {}),
    ...(typeof d.reviewedAt === 'string' && d.reviewedAt ? { reviewedAt: d.reviewedAt } : {}),
    verifiedAt: asStr(d.verifiedAt, ''),
    createdAt: asStr(d.createdAt, ''),
    updatedAt: asStr(d.updatedAt, ''),
  }));
  items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return items.slice(0, maxItems);
}

/**
 * Atomically deducts exactly 1 credit (or `amount` >= 1) for a successfully delivered AI reply.
 * Strictly guarded by idempotencyKey and negative-balance check inside a Firestore transaction.
 */
export async function deductCreditForAIReply(
  ctx: ServerFirestoreContext,
  params: {
    tenantId: string;
    idempotencyKey: string;
    referenceId: string;
    description: string;
    amount?: number;
    type?: 'deduction' | 'ai_usage';
    skipIfUnlimited?: boolean;
  }
): Promise<CreditMutationResult> {
  const tid = sanitizeDocId(params.tenantId);
  const amount = Math.max(1, Math.trunc(params.amount ?? 1));
  const txType = params.type === 'ai_usage' ? 'ai_usage' : 'deduction';
  const transactionId = idempotencyDocId('ded', params.idempotencyKey);
  const ledgerPath = txDocPath(tid, transactionId);
  const balPath = creditsDocPath(tid);
  const rootPath = `tenants/${tid}`;
  const overviewPath = `tenants/${tid}/stats/overview`;

  return withTenantCreditLock(tid, async () => {
    try {
      return await fsRunTransaction<CreditMutationResult>(ctx, async (tx) => {
        const [existingTx, billingRes, rootRes, overviewRes] = await Promise.all([
          tx.get(ledgerPath),
          tx.get(balPath),
          tx.get(rootPath),
          tx.get(overviewPath),
        ]);

        const current = normalizeCreditDoc(tid, billingRes.data, rootRes.data);

        // Idempotency guard: duplicate webhook retry never double-deducts
        if (existingTx.exists) {
          return {
            result: {
              ok: true,
              code: 'duplicate',
              balanceBefore: asNonNegInt(existingTx.data?.balanceBefore, current.availableCredits),
              balanceAfter: asNonNegInt(existingTx.data?.balanceAfter, current.availableCredits),
              transactionId,
              chargedAmount: 0,
              message: 'Duplicate deduction prevented by idempotency key.',
            },
            writes: [],
          };
        }

        // Respect Unlimited AI override (never charge credits while active)
        if (params.skipIfUnlimited !== false && isTenantUnlimitedAIActive(current)) {
          return {
            result: {
              ok: true,
              code: 'unlimited_skipped',
              balanceBefore: current.availableCredits,
              balanceAfter: current.availableCredits,
              transactionId: '',
              chargedAmount: 0,
              message: 'Tenant has active Unlimited AI usage.',
            },
            writes: [],
          };
        }

        const nextCheck = computeNextCreditBalance(current.availableCredits, -amount);
        if (!nextCheck.ok) {
          return {
            result: {
              ok: false,
              code: 'insufficient_credits',
              balanceBefore: current.availableCredits,
              balanceAfter: current.availableCredits,
              transactionId,
              chargedAmount: 0,
              message: 'Insufficient credit balance.',
            },
            writes: [],
          };
        }

        const nowIso = new Date().toISOString();
        const nextTotalUsed = current.totalUsed + amount;

        const writes: FsTxWrite[] = [
          {
            type: billingRes.exists ? 'patch' : 'set',
            docPath: balPath,
            expectedUpdateTime: billingRes.updateTime,
            updateMaskFields: billingRes.exists
              ? ['availableCredits', 'totalUsed', 'updatedAt']
              : undefined,
            data: billingRes.exists
              ? {
                  availableCredits: nextCheck.balanceAfter,
                  totalUsed: nextTotalUsed,
                  updatedAt: fsTimestamp(nowIso),
                }
              : {
                  tenantId: tid,
                  ownerId: tid,
                  availableCredits: nextCheck.balanceAfter,
                  totalPurchased: current.totalPurchased,
                  totalBonusCredits: current.totalBonusCredits,
                  totalUsed: nextTotalUsed,
                  unlimitedAI: current.unlimitedAI,
                  unlimitedAIUntil: current.unlimitedAIUntil,
                  createdAt: fsTimestamp(current.createdAt || nowIso),
                  updatedAt: fsTimestamp(nowIso),
                },
          },
          {
            type: 'createIfAbsent',
            docPath: ledgerPath,
            data: {
              transactionId,
              tenantId: tid,
              ownerId: tid,
              type: txType,
              amount: -amount,
              balanceBefore: current.availableCredits,
              balanceAfter: nextCheck.balanceAfter,
              description: params.description.slice(0, 240),
              referenceId: params.referenceId.slice(0, 160),
              idempotencyKey: params.idempotencyKey.slice(0, 200),
              createdAt: fsTimestamp(nowIso),
            },
          },
        ];

        // Mirror balance to root tenant doc & overview stats if they exist
        if (rootRes.exists) {
          writes.push({
            type: 'patch',
            docPath: rootPath,
            expectedUpdateTime: rootRes.updateTime,
            updateMaskFields: ['availableCredits', 'totalCreditsUsed', 'updatedAt'],
            data: {
              availableCredits: nextCheck.balanceAfter,
              totalCreditsUsed: nextTotalUsed,
              updatedAt: fsTimestamp(nowIso),
            },
          });
        }
        if (overviewRes.exists) {
          writes.push({
            type: 'patch',
            docPath: overviewPath,
            expectedUpdateTime: overviewRes.updateTime,
            updateMaskFields: ['availableCredits', 'updatedAt'],
            data: {
              availableCredits: nextCheck.balanceAfter,
              updatedAt: fsTimestamp(nowIso),
            },
          });
        }

        return {
          result: {
            ok: true,
            code: 'ok',
            balanceBefore: current.availableCredits,
            balanceAfter: nextCheck.balanceAfter,
            transactionId,
            chargedAmount: amount,
          },
          writes,
        };
      });
    } catch (err) {
      return {
        ok: false,
        code: 'error',
        balanceBefore: 0,
        balanceAfter: 0,
        transactionId,
        chargedAmount: 0,
        message: err instanceof Error ? err.message.slice(0, 180) : 'Transaction error',
      };
    }
  });
}

/**
 * Records a pending reconciliation entry if an AI reply was delivered to Messenger
 * but the subsequent Firestore credit deduction failed transiently.
 */
export async function recordPendingCreditReconciliation(
  ctx: ServerFirestoreContext,
  params: {
    tenantId: string;
    idempotencyKey: string;
    referenceId: string;
    conversationId: string;
    pageId: string;
    facebookMessageId: string;
    reason: string;
  }
): Promise<void> {
  const tid = sanitizeDocId(params.tenantId);
  const recId = idempotencyDocId('rec', params.idempotencyKey);
  await fsPatchDoc(ctx, `tenants/${tid}/creditReconciliation/${recId}`, {
    reconciliationId: recId,
    tenantId: tid,
    idempotencyKey: params.idempotencyKey.slice(0, 200),
    referenceId: params.referenceId.slice(0, 160),
    conversationId: sanitizeDocId(params.conversationId),
    pageId: sanitizeDocId(params.pageId),
    facebookMessageId: params.facebookMessageId.slice(0, 200),
    amount: 1,
    status: 'pending',
    reason: params.reason.slice(0, 240),
    createdAt: fsTimestamp(),
    updatedAt: fsTimestamp(),
  }).catch(() => {});
}

/**
 * Creates a server-side pending payment record + lookup index BEFORE redirecting the user.
 */
export async function createPendingPaymentRecord(
  ctx: ServerFirestoreContext,
  params: {
    tenantId: string;
    gateway: PaymentGatewayId;
    packageId: string;
    credits: number;
    amount: number;
    currency: 'BDT';
    paymentReference: string;
    paymentId?: string;
  }
): Promise<PaymentRecordDoc> {
  const tid = sanitizeDocId(params.tenantId);
  const paymentId = sanitizeDocId(
    params.paymentId || `pay_${Date.now()}_${crypto.randomBytes(5).toString('hex')}`
  );
  const nowIso = new Date().toISOString();

  await fsPatchDoc(ctx, paymentDocPath(tid, paymentId), {
    paymentId,
    tenantId: tid,
    ownerId: tid,
    gateway: params.gateway,
    packageId: params.packageId,
    credits: Math.trunc(params.credits),
    amount: Math.round(params.amount * 100) / 100,
    currency: 'BDT',
    paymentReference: params.paymentReference,
    gatewayInvoiceId: '',
    gatewayPaymentId: '',
    gatewayTransactionId: '',
    paymentStatus: 'pending',
    statusReason: 'awaiting_gateway_payment',
    verifiedAt: '',
    createdAt: fsTimestamp(nowIso),
    updatedAt: fsTimestamp(nowIso),
  });

  // Server-only lookup directory so gateway callbacks/webhooks resolve the exact tenant securely
  await fsPatchDoc(ctx, `paymentDirectory/${sanitizeDocId(params.paymentReference)}`, {
    paymentReference: params.paymentReference,
    tenantId: tid,
    paymentId,
    gateway: params.gateway,
    createdAt: fsTimestamp(nowIso),
    updatedAt: fsTimestamp(nowIso),
  });

  return {
    paymentId,
    tenantId: tid,
    gateway: params.gateway,
    packageId: params.packageId,
    credits: Math.trunc(params.credits),
    amount: Math.round(params.amount * 100) / 100,
    currency: 'BDT',
    paymentReference: params.paymentReference,
    gatewayInvoiceId: '',
    gatewayPaymentId: '',
    gatewayTransactionId: '',
    paymentStatus: 'pending',
    statusReason: 'awaiting_gateway_payment',
    verifiedAt: '',
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function lookupPaymentDirectory(
  ctx: ServerFirestoreContext,
  paymentReference: string
): Promise<{ tenantId: string; paymentId: string; gateway: PaymentGatewayId } | null> {
  if (!paymentReference || !/^[a-zA-Z0-9_-]{4,128}$/.test(paymentReference)) return null;
  const doc = await fsGetDoc(ctx, `paymentDirectory/${sanitizeDocId(paymentReference)}`).catch(
    () => null
  );
  if (!doc) return null;
  const tenantId = asStr(doc.tenantId);
  const paymentId = asStr(doc.paymentId);
  if (!tenantId || !paymentId) return null;
  return {
    tenantId: sanitizeDocId(tenantId),
    paymentId: sanitizeDocId(paymentId),
    gateway: doc.gateway === 'bkash' ? 'bkash' : 'uddoktapay',
  };
}

/**
 * Updates non-credit metadata on a payment document (e.g., gatewayInvoiceId, gatewayPaymentId,
 * or non-completed statuses like failed/cancelled/expired/processing).
 * Never overwrites a `completed` payment back to a non-completed status.
 */
export async function updatePaymentMetadata(
  ctx: ServerFirestoreContext,
  tenantId: string,
  paymentId: string,
  patch: Partial<{
    gatewayInvoiceId: string;
    gatewayPaymentId: string;
    gatewayTransactionId: string;
    paymentStatus: Exclude<PaymentStatus, 'completed'>;
    statusReason: string;
    gatewayResponseSummary: Record<string, string | number | boolean>;
  }>
): Promise<void> {
  const tid = sanitizeDocId(tenantId);
  const pid = sanitizeDocId(paymentId);
  const path = paymentDocPath(tid, pid);
  const nowIso = new Date().toISOString();

  await withTenantCreditLock(tid, async () => {
    await fsRunTransaction(ctx, async (tx) => {
      const existing = await tx.get(path);
      if (!existing.exists || !existing.data) return { result: null, writes: [] };
      if (existing.data.paymentStatus === 'completed') {
        return { result: null, writes: [] };
      }
      const data: Record<string, unknown> = { updatedAt: fsTimestamp(nowIso) };
      const mask = ['updatedAt'];
      if (patch.gatewayInvoiceId !== undefined) {
        data.gatewayInvoiceId = patch.gatewayInvoiceId.slice(0, 160);
        mask.push('gatewayInvoiceId');
      }
      if (patch.gatewayPaymentId !== undefined) {
        data.gatewayPaymentId = patch.gatewayPaymentId.slice(0, 160);
        mask.push('gatewayPaymentId');
      }
      if (patch.gatewayTransactionId !== undefined) {
        data.gatewayTransactionId = patch.gatewayTransactionId.slice(0, 160);
        mask.push('gatewayTransactionId');
      }
      if (patch.paymentStatus !== undefined) {
        data.paymentStatus = patch.paymentStatus;
        mask.push('paymentStatus');
      }
      if (patch.statusReason !== undefined) {
        data.statusReason = patch.statusReason.slice(0, 240);
        mask.push('statusReason');
      }
      if (patch.gatewayResponseSummary !== undefined) {
        data.gatewayResponseSummary = patch.gatewayResponseSummary;
        mask.push('gatewayResponseSummary');
      }
      return {
        result: null,
        writes: [
          {
            type: 'patch',
            docPath: path,
            expectedUpdateTime: existing.updateTime,
            updateMaskFields: mask,
            data,
          },
        ],
      };
    });
  });
}

/**
 * Atomically completes a verified payment and credits the tenant's balance EXACTLY ONCE.
 * Enforces:
 * - Verified amount matches expected package amount (within 0.01 BDT tolerance)
 * - Currency is BDT
 * - Idempotency on both `payment.paymentStatus === 'completed'` and ledger doc existence
 */
export async function completePaymentAndAddCredits(
  ctx: ServerFirestoreContext,
  params: {
    tenantId: string;
    paymentId: string;
    gateway: PaymentGatewayId;
    verifiedAmount: number;
    verifiedCurrency: string;
    gatewayTransactionId: string;
    gatewayInvoiceId?: string;
    gatewayPaymentId?: string;
    gatewayResponseSummary?: Record<string, string | number | boolean>;
  }
): Promise<CreditMutationResult> {
  const tid = sanitizeDocId(params.tenantId);
  const pid = sanitizeDocId(params.paymentId);
  const payPath = paymentDocPath(tid, pid);
  const balPath = creditsDocPath(tid);
  const rootPath = `tenants/${tid}`;
  const overviewPath = `tenants/${tid}/stats/overview`;
  const idempotencyKey = `pay_complete_${params.gateway}_${tid}_${pid}`;
  const transactionId = idempotencyDocId('pur', idempotencyKey);
  const ledgerPath = txDocPath(tid, transactionId);

  return withTenantCreditLock(tid, async () => {
    try {
      return await fsRunTransaction<CreditMutationResult>(ctx, async (tx) => {
        const [payRes, txRes, billingRes, rootRes, overviewRes] = await Promise.all([
          tx.get(payPath),
          tx.get(ledgerPath),
          tx.get(balPath),
          tx.get(rootPath),
          tx.get(overviewPath),
        ]);

        if (!payRes.exists || !payRes.data) {
          return {
            result: {
              ok: false,
              code: 'payment_not_found',
              balanceBefore: 0,
              balanceAfter: 0,
              transactionId,
              message: 'Payment record not found.',
            },
            writes: [],
          };
        }

        const current = normalizeCreditDoc(tid, billingRes.data, rootRes.data);

        // Idempotency guard: never add credits twice on duplicate callbacks/webhooks
        if (payRes.data.paymentStatus === 'completed' || txRes.exists) {
          return {
            result: {
              ok: true,
              code: 'duplicate',
              balanceBefore: asNonNegInt(txRes.data?.balanceBefore, current.availableCredits),
              balanceAfter: asNonNegInt(txRes.data?.balanceAfter, current.availableCredits),
              transactionId,
              message: 'Payment already credited.',
            },
            writes: [],
          };
        }

        const expectedAmount = Number(payRes.data.amount) || 0;
        const expectedCurrency = asStr(payRes.data.currency, 'BDT').toUpperCase();
        const creditsToAdd = asNonNegInt(payRes.data.credits, 0);

        if (params.verifiedCurrency.toUpperCase() !== expectedCurrency || expectedCurrency !== 'BDT') {
          return {
            result: {
              ok: false,
              code: 'currency_mismatch',
              balanceBefore: current.availableCredits,
              balanceAfter: current.availableCredits,
              transactionId,
              message: `Currency mismatch: expected ${expectedCurrency}, got ${params.verifiedCurrency}.`,
            },
            writes: [],
          };
        }

        if (
          !Number.isFinite(params.verifiedAmount) ||
          Math.abs(params.verifiedAmount - expectedAmount) > 0.01
        ) {
          return {
            result: {
              ok: false,
              code: 'amount_mismatch',
              balanceBefore: current.availableCredits,
              balanceAfter: current.availableCredits,
              transactionId,
              message: `Amount mismatch: expected ${expectedAmount}, got ${params.verifiedAmount}.`,
            },
            writes: [],
          };
        }

        if (creditsToAdd <= 0) {
          return {
            result: {
              ok: false,
              code: 'error',
              balanceBefore: current.availableCredits,
              balanceAfter: current.availableCredits,
              transactionId,
              message: 'Invalid credit quantity on payment record.',
            },
            writes: [],
          };
        }

        const nextBalance = current.availableCredits + creditsToAdd;
        const nextTotalPurchased = current.totalPurchased + creditsToAdd;
        const nowIso = new Date().toISOString();
        const gatewayLabel = params.gateway === 'bkash' ? 'bKash' : 'UddoktaPay';
        const refId = asStr(payRes.data.paymentReference, pid);

        const paymentUpdate: Record<string, unknown> = {
          paymentStatus: 'completed',
          statusReason: 'verified_completed',
          gatewayTransactionId: params.gatewayTransactionId.slice(0, 160),
          verifiedAt: nowIso,
          updatedAt: fsTimestamp(nowIso),
        };
        const paymentMask = [
          'paymentStatus',
          'statusReason',
          'gatewayTransactionId',
          'verifiedAt',
          'updatedAt',
        ];
        if (params.gatewayInvoiceId) {
          paymentUpdate.gatewayInvoiceId = params.gatewayInvoiceId.slice(0, 160);
          paymentMask.push('gatewayInvoiceId');
        }
        if (params.gatewayPaymentId) {
          paymentUpdate.gatewayPaymentId = params.gatewayPaymentId.slice(0, 160);
          paymentMask.push('gatewayPaymentId');
        }
        if (params.gatewayResponseSummary) {
          paymentUpdate.gatewayResponseSummary = params.gatewayResponseSummary;
          paymentMask.push('gatewayResponseSummary');
        }

        const writes: FsTxWrite[] = [
          {
            type: 'patch',
            docPath: payPath,
            expectedUpdateTime: payRes.updateTime,
            updateMaskFields: paymentMask,
            data: paymentUpdate,
          },
          {
            type: billingRes.exists ? 'patch' : 'set',
            docPath: balPath,
            expectedUpdateTime: billingRes.updateTime,
            updateMaskFields: billingRes.exists
              ? ['availableCredits', 'totalPurchased', 'updatedAt']
              : undefined,
            data: billingRes.exists
              ? {
                  availableCredits: nextBalance,
                  totalPurchased: nextTotalPurchased,
                  updatedAt: fsTimestamp(nowIso),
                }
              : {
                  tenantId: tid,
                  ownerId: tid,
                  availableCredits: nextBalance,
                  totalPurchased: nextTotalPurchased,
                  totalUsed: current.totalUsed,
                  createdAt: fsTimestamp(current.createdAt || nowIso),
                  updatedAt: fsTimestamp(nowIso),
                },
          },
          {
            type: 'createIfAbsent',
            docPath: ledgerPath,
            data: {
              transactionId,
              tenantId: tid,
              ownerId: tid,
              type: 'purchase',
              amount: creditsToAdd,
              balanceBefore: current.availableCredits,
              balanceAfter: nextBalance,
              description: `${gatewayLabel} পেমেন্ট — ${creditsToAdd} ক্রেডিট ক্রয়`,
              referenceId: refId.slice(0, 160),
              idempotencyKey,
              createdAt: fsTimestamp(nowIso),
            },
          },
        ];

        if (rootRes.exists) {
          writes.push({
            type: 'patch',
            docPath: rootPath,
            expectedUpdateTime: rootRes.updateTime,
            updateMaskFields: ['availableCredits', 'updatedAt'],
            data: {
              availableCredits: nextBalance,
              updatedAt: fsTimestamp(nowIso),
            },
          });
        }
        if (overviewRes.exists) {
          writes.push({
            type: 'patch',
            docPath: overviewPath,
            expectedUpdateTime: overviewRes.updateTime,
            updateMaskFields: ['availableCredits', 'updatedAt'],
            data: {
              availableCredits: nextBalance,
              updatedAt: fsTimestamp(nowIso),
            },
          });
        }

        return {
          result: {
            ok: true,
            code: 'ok',
            balanceBefore: current.availableCredits,
            balanceAfter: nextBalance,
            transactionId,
          },
          writes,
        };
      });
    } catch (err) {
      return {
        ok: false,
        code: 'error',
        balanceBefore: 0,
        balanceAfter: 0,
        transactionId,
        message: err instanceof Error ? err.message.slice(0, 180) : 'Transaction error',
      };
    }
  });
}

/**
 * Atomic refund or manual admin adjustment helper (with mandatory audit description & idempotency).
 */
export async function applyCreditRefundOrAdjustment(
  ctx: ServerFirestoreContext,
  params: {
    tenantId: string;
    type: 'refund' | 'adjustment';
    delta: number;
    description: string;
    referenceId: string;
    idempotencyKey: string;
    adminId?: string;
    reason?: string;
  }
): Promise<CreditMutationResult> {
  const tid = sanitizeDocId(params.tenantId);
  const delta = Math.trunc(params.delta);
  const prefix = params.type === 'refund' ? 'ref' : 'adj';
  const transactionId = idempotencyDocId(prefix, params.idempotencyKey);
  const ledgerPath = txDocPath(tid, transactionId);
  const balPath = creditsDocPath(tid);
  const rootPath = `tenants/${tid}`;
  const overviewPath = `tenants/${tid}/stats/overview`;

  return withTenantCreditLock(tid, async () => {
    return fsRunTransaction<CreditMutationResult>(ctx, async (tx) => {
      const [existingTx, billingRes, rootRes, overviewRes] = await Promise.all([
        tx.get(ledgerPath),
        tx.get(balPath),
        tx.get(rootPath),
        tx.get(overviewPath),
      ]);
      const current = normalizeCreditDoc(tid, billingRes.data, rootRes.data);
      if (existingTx.exists) {
        return {
          result: {
            ok: true,
            code: 'duplicate',
            balanceBefore: asNonNegInt(existingTx.data?.balanceBefore, current.availableCredits),
            balanceAfter: asNonNegInt(existingTx.data?.balanceAfter, current.availableCredits),
            transactionId,
          },
          writes: [],
        };
      }
      const check = computeNextCreditBalance(current.availableCredits, delta);
      if (!check.ok) {
        return {
          result: {
            ok: false,
            code: 'insufficient_credits',
            balanceBefore: current.availableCredits,
            balanceAfter: current.availableCredits,
            transactionId,
            message: 'Adjustment would result in negative balance.',
          },
          writes: [],
        };
      }
      const nowIso = new Date().toISOString();
      const writes: FsTxWrite[] = [
        {
          type: billingRes.exists ? 'patch' : 'set',
          docPath: balPath,
          expectedUpdateTime: billingRes.updateTime,
          updateMaskFields: billingRes.exists ? ['availableCredits', 'updatedAt'] : undefined,
          data: billingRes.exists
            ? { availableCredits: check.balanceAfter, updatedAt: fsTimestamp(nowIso) }
            : {
                tenantId: tid,
                ownerId: tid,
                availableCredits: check.balanceAfter,
                totalPurchased: current.totalPurchased,
                totalUsed: current.totalUsed,
                createdAt: fsTimestamp(current.createdAt || nowIso),
                updatedAt: fsTimestamp(nowIso),
              },
        },
        {
          type: 'createIfAbsent',
          docPath: ledgerPath,
          data: {
            transactionId,
            tenantId: tid,
            ownerId: tid,
            type: params.type,
            amount: delta,
            balanceBefore: current.availableCredits,
            balanceAfter: check.balanceAfter,
            description: params.description.slice(0, 240),
            referenceId: params.referenceId.slice(0, 160),
            idempotencyKey: params.idempotencyKey.slice(0, 200),
            ...(params.adminId ? { adminId: sanitizeDocId(params.adminId) } : {}),
            ...(params.reason ? { reason: params.reason.slice(0, 240) } : {}),
            createdAt: fsTimestamp(nowIso),
          },
        },
      ];
      if (rootRes.exists) {
        writes.push({
          type: 'patch',
          docPath: rootPath,
          expectedUpdateTime: rootRes.updateTime,
          updateMaskFields: ['availableCredits', 'updatedAt'],
          data: { availableCredits: check.balanceAfter, updatedAt: fsTimestamp(nowIso) },
        });
      }
      if (overviewRes.exists) {
        writes.push({
          type: 'patch',
          docPath: overviewPath,
          expectedUpdateTime: overviewRes.updateTime,
          updateMaskFields: ['availableCredits', 'updatedAt'],
          data: { availableCredits: check.balanceAfter, updatedAt: fsTimestamp(nowIso) },
        });
      }
      return {
        result: {
          ok: true,
          code: 'ok',
          balanceBefore: current.availableCredits,
          balanceAfter: check.balanceAfter,
          transactionId,
        },
        writes,
      };
    });
  });
}

export type AdminCreditActionMode =
  | 'add'
  | 'deduct'
  | 'set'
  | 'bonus'
  | 'refund'
  | 'subscription_allocation';

/**
 * Unified atomic Super Admin credit mutation engine supporting:
 * - add (Manual Recharge)
 * - deduct (Admin Deduction)
 * - set (Set exact balance atomically inside transaction)
 * - bonus (Bonus Credit — updates totalBonusCredits)
 * - refund (Refund)
 * - subscription_allocation (Plan allocation)
 *
 * Strictly enforces idempotency, non-negative balance, permanent ledger entry, and admin audit metadata.
 */
export async function applyAdminCreditAction(
  ctx: ServerFirestoreContext,
  params: {
    tenantId: string;
    mode: AdminCreditActionMode;
    amount: number;
    reason: string;
    adminNote?: string;
    adminId: string;
    idempotencyKey: string;
    referenceId?: string;
  }
): Promise<CreditMutationResult> {
  const tid = sanitizeDocId(params.tenantId);
  const rawAmt = Math.trunc(Number(params.amount));
  if (!Number.isFinite(rawAmt) || rawAmt < 0 || (params.mode !== 'set' && rawAmt <= 0)) {
    return {
      ok: false,
      code: 'error',
      balanceBefore: 0,
      balanceAfter: 0,
      transactionId: '',
      message: 'অবৈধ ক্রেডিট পরিমাণ।',
    };
  }
  if (rawAmt > 1_000_000) {
    return {
      ok: false,
      code: 'error',
      balanceBefore: 0,
      balanceAfter: 0,
      transactionId: '',
      message: 'একবারে সর্বোচ্চ ১০,০০,০০০ ক্রেডিট নির্ধারণ করা যাবে।',
    };
  }

  const txTypeMap: Record<AdminCreditActionMode, CreditTxType> = {
    add: 'manual_recharge',
    deduct: 'admin_deduction',
    set: 'adjustment',
    bonus: 'bonus_credit',
    refund: 'refund',
    subscription_allocation: 'subscription_allocation',
  };
  const prefixMap: Record<AdminCreditActionMode, string> = {
    add: 'mrec',
    deduct: 'aded',
    set: 'setb',
    bonus: 'bns',
    refund: 'ref',
    subscription_allocation: 'sub',
  };

  const txType = txTypeMap[params.mode];
  const transactionId = idempotencyDocId(prefixMap[params.mode], params.idempotencyKey);
  const ledgerPath = txDocPath(tid, transactionId);
  const balPath = creditsDocPath(tid);
  const rootPath = `tenants/${tid}`;
  const overviewPath = `tenants/${tid}/stats/overview`;
  const cleanReason = params.reason.trim().slice(0, 240);
  const cleanNote = (params.adminNote || '').trim().slice(0, 300);

  return withTenantCreditLock(tid, async () => {
    try {
      return await fsRunTransaction<CreditMutationResult>(ctx, async (tx) => {
        const [existingTx, billingRes, rootRes, overviewRes] = await Promise.all([
          tx.get(ledgerPath),
          tx.get(balPath),
          tx.get(rootPath),
          tx.get(overviewPath),
        ]);
        const current = normalizeCreditDoc(tid, billingRes.data, rootRes.data);

        if (existingTx.exists) {
          return {
            result: {
              ok: true,
              code: 'duplicate',
              balanceBefore: asNonNegInt(existingTx.data?.balanceBefore, current.availableCredits),
              balanceAfter: asNonNegInt(existingTx.data?.balanceAfter, current.availableCredits),
              transactionId,
              message: 'ডুপ্লিকেট অনুরোধ প্রতিরোধ করা হয়েছে।',
            },
            writes: [],
          };
        }

        let balanceAfter = current.availableCredits;
        let delta = 0;
        let nextTotalBonus = current.totalBonusCredits;
        let nextTotalPurchased = current.totalPurchased;

        if (params.mode === 'set') {
          balanceAfter = rawAmt;
          delta = balanceAfter - current.availableCredits;
        } else if (params.mode === 'deduct') {
          const check = computeNextCreditBalance(current.availableCredits, -rawAmt);
          if (!check.ok) {
            return {
              result: {
                ok: false,
                code: 'insufficient_credits',
                balanceBefore: current.availableCredits,
                balanceAfter: current.availableCredits,
                transactionId,
                message: 'ব্যালেন্সের চেয়ে বেশি ক্রেডিট কমানো যাবে না।',
              },
              writes: [],
            };
          }
          balanceAfter = check.balanceAfter;
          delta = -rawAmt;
        } else if (params.mode === 'bonus') {
          delta = rawAmt;
          balanceAfter = current.availableCredits + rawAmt;
          nextTotalBonus = current.totalBonusCredits + rawAmt;
        } else if (params.mode === 'add') {
          delta = rawAmt;
          balanceAfter = current.availableCredits + rawAmt;
          nextTotalPurchased = current.totalPurchased + rawAmt;
        } else {
          // refund or subscription_allocation
          delta = rawAmt;
          balanceAfter = current.availableCredits + rawAmt;
        }

        const labelMap: Record<AdminCreditActionMode, string> = {
          add: `Manual Recharge (+${rawAmt}): ${cleanReason}`,
          deduct: `Admin Deduction (-${rawAmt}): ${cleanReason}`,
          set: `Set Balance (${current.availableCredits} → ${balanceAfter}): ${cleanReason}`,
          bonus: `Bonus Credit (+${rawAmt}): ${cleanReason}`,
          refund: `Refund (+${rawAmt}): ${cleanReason}`,
          subscription_allocation: `Subscription Allocation (+${rawAmt}): ${cleanReason}`,
        };

        const nowIso = new Date().toISOString();
        const writes: FsTxWrite[] = [
          {
            type: billingRes.exists ? 'patch' : 'set',
            docPath: balPath,
            expectedUpdateTime: billingRes.updateTime,
            updateMaskFields: billingRes.exists
              ? ['availableCredits', 'totalPurchased', 'totalBonusCredits', 'updatedAt']
              : undefined,
            data: billingRes.exists
              ? {
                  availableCredits: balanceAfter,
                  totalPurchased: nextTotalPurchased,
                  totalBonusCredits: nextTotalBonus,
                  updatedAt: fsTimestamp(nowIso),
                }
              : {
                  tenantId: tid,
                  ownerId: tid,
                  availableCredits: balanceAfter,
                  totalPurchased: nextTotalPurchased,
                  totalBonusCredits: nextTotalBonus,
                  totalUsed: current.totalUsed,
                  unlimitedAI: current.unlimitedAI,
                  unlimitedAIUntil: current.unlimitedAIUntil,
                  createdAt: fsTimestamp(current.createdAt || nowIso),
                  updatedAt: fsTimestamp(nowIso),
                },
          },
          {
            type: 'createIfAbsent',
            docPath: ledgerPath,
            data: {
              transactionId,
              tenantId: tid,
              ownerId: tid,
              type: txType,
              amount: delta,
              balanceBefore: current.availableCredits,
              balanceAfter,
              description: labelMap[params.mode].slice(0, 240),
              referenceId: (params.referenceId || `admin:${sanitizeDocId(params.adminId)}`).slice(0, 160),
              idempotencyKey: params.idempotencyKey.slice(0, 200),
              adminId: sanitizeDocId(params.adminId),
              reason: cleanReason,
              ...(cleanNote ? { adminNote: cleanNote } : {}),
              createdAt: fsTimestamp(nowIso),
            },
          },
        ];

        if (rootRes.exists) {
          writes.push({
            type: 'patch',
            docPath: rootPath,
            expectedUpdateTime: rootRes.updateTime,
            updateMaskFields: ['availableCredits', 'totalBonusCredits', 'updatedAt'],
            data: {
              availableCredits: balanceAfter,
              totalBonusCredits: nextTotalBonus,
              updatedAt: fsTimestamp(nowIso),
            },
          });
        }
        if (overviewRes.exists) {
          writes.push({
            type: 'patch',
            docPath: overviewPath,
            expectedUpdateTime: overviewRes.updateTime,
            updateMaskFields: ['availableCredits', 'updatedAt'],
            data: {
              availableCredits: balanceAfter,
              updatedAt: fsTimestamp(nowIso),
            },
          });
        }

        return {
          result: {
            ok: true,
            code: 'ok',
            balanceBefore: current.availableCredits,
            balanceAfter,
            transactionId,
          },
          writes,
        };
      });
    } catch (err) {
      return {
        ok: false,
        code: 'error',
        balanceBefore: 0,
        balanceAfter: 0,
        transactionId,
        message: err instanceof Error ? err.message.slice(0, 180) : 'Transaction error',
      };
    }
  });
}

/**
 * Atomically grants or revokes Unlimited AI Usage override for a tenant.
 */
export async function setTenantUnlimitedAI(
  ctx: ServerFirestoreContext,
  params: {
    tenantId: string;
    unlimitedAI: boolean;
    unlimitedAIUntil?: string;
    adminId: string;
    reason: string;
    adminNote?: string;
  }
): Promise<{ ok: boolean; unlimitedAI: boolean; unlimitedAIUntil: string; message?: string }> {
  const tid = sanitizeDocId(params.tenantId);
  const cleanUntil = params.unlimitedAI
    ? (params.unlimitedAIUntil || '').trim().slice(0, 64)
    : '';
  const balPath = creditsDocPath(tid);
  const rootPath = `tenants/${tid}`;

  return withTenantCreditLock(tid, async () => {
    try {
      return await fsRunTransaction<{ ok: boolean; unlimitedAI: boolean; unlimitedAIUntil: string; message?: string }>(ctx, async (tx) => {
        const [billingRes, rootRes] = await Promise.all([tx.get(balPath), tx.get(rootPath)]);
        const current = normalizeCreditDoc(tid, billingRes.data, rootRes.data);
        const nowIso = new Date().toISOString();

        const writes: FsTxWrite[] = [
          {
            type: billingRes.exists ? 'patch' : 'set',
            docPath: balPath,
            expectedUpdateTime: billingRes.updateTime,
            updateMaskFields: billingRes.exists
              ? ['unlimitedAI', 'unlimitedAIUntil', 'updatedAt']
              : undefined,
            data: billingRes.exists
              ? {
                  unlimitedAI: Boolean(params.unlimitedAI),
                  unlimitedAIUntil: cleanUntil,
                  updatedAt: fsTimestamp(nowIso),
                }
              : {
                  tenantId: tid,
                  ownerId: tid,
                  availableCredits: current.availableCredits,
                  totalPurchased: current.totalPurchased,
                  totalBonusCredits: current.totalBonusCredits,
                  totalUsed: current.totalUsed,
                  unlimitedAI: Boolean(params.unlimitedAI),
                  unlimitedAIUntil: cleanUntil,
                  createdAt: fsTimestamp(current.createdAt || nowIso),
                  updatedAt: fsTimestamp(nowIso),
                },
          },
        ];

        if (rootRes.exists) {
          writes.push({
            type: 'patch',
            docPath: rootPath,
            expectedUpdateTime: rootRes.updateTime,
            updateMaskFields: ['unlimitedAI', 'unlimitedAIUntil', 'updatedAt'],
            data: {
              unlimitedAI: Boolean(params.unlimitedAI),
              unlimitedAIUntil: cleanUntil,
              updatedAt: fsTimestamp(nowIso),
            },
          });
        }

        return {
          result: {
            ok: true,
            unlimitedAI: Boolean(params.unlimitedAI),
            unlimitedAIUntil: cleanUntil,
          },
          writes,
        };
      });
    } catch (err) {
      return {
        ok: false,
        unlimitedAI: false,
        unlimitedAIUntil: '',
        message: err instanceof Error ? err.message.slice(0, 180) : 'Failed to update unlimited AI',
      };
    }
  });
}

/**
 * Pure normalization & hashing for manual Transaction IDs to prevent duplicates globally.
 */
export function normalizeManualTxId(txId: string): string {
  return txId.trim().replace(/\s+/g, '').toUpperCase().slice(0, 120);
}

export function computeManualTxHash(gateway: string, txId: string): string {
  const norm = `${gateway.trim().toLowerCase()}:${normalizeManualTxId(txId)}`;
  return sanitizeDocId(`tx_${crypto.createHash('sha256').update(norm).digest('hex').slice(0, 40)}`);
}

/**
 * Submits a customer manual payment (bKash/Nagad/Bank) with atomic global TxID deduplication.
 * Credits are NEVER granted on submission — only after verified Super Admin / Admin approval.
 */
export async function createManualPaymentRequest(
  ctx: ServerFirestoreContext,
  params: {
    tenantId: string;
    gateway: 'bkash_manual' | 'nagad_manual' | 'bank_manual';
    customerName: string;
    senderNumber: string;
    txId: string;
    amount: number;
    credits: number;
    packageId: string;
    paymentTargetType: 'credits' | 'subscription';
    subscriptionPlanId?: string;
    billingCycle?: 'monthly' | 'yearly';
  }
): Promise<
  | { ok: true; payment: PaymentRecordDoc }
  | { ok: false; code: 'duplicate_txid' | 'invalid_input' | 'error'; error: string }
> {
  const tid = sanitizeDocId(params.tenantId);
  const cleanTx = normalizeManualTxId(params.txId);
  if (cleanTx.length < 4) {
    return { ok: false, code: 'invalid_input', error: 'সঠিক Transaction ID (কমপক্ষে ৪ অক্ষর) দিন।' };
  }
  const txHash = computeManualTxHash(params.gateway, cleanTx);
  const paymentId = sanitizeDocId(`mpay_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`);
  const nowIso = new Date().toISOString();
  const paymentReference = `SP_MAN_${cleanTx.slice(0, 24)}_${Date.now().toString(36).toUpperCase()}`;

  const paymentDoc: PaymentRecordDoc = {
    paymentId,
    tenantId: tid,
    gateway: params.gateway,
    packageId: params.packageId.slice(0, 64),
    credits: Math.max(0, Math.trunc(params.credits)),
    amount: Math.round(Math.max(0, params.amount) * 100) / 100,
    currency: 'BDT',
    paymentReference,
    gatewayInvoiceId: '',
    gatewayPaymentId: '',
    gatewayTransactionId: cleanTx,
    paymentStatus: 'pending',
    statusReason: 'awaiting_admin_verification',
    customerName: params.customerName.trim().slice(0, 120),
    senderNumber: params.senderNumber.trim().slice(0, 40),
    paymentTargetType: params.paymentTargetType,
    ...(params.subscriptionPlanId ? { subscriptionPlanId: params.subscriptionPlanId.slice(0, 64) } : {}),
    ...(params.billingCycle ? { billingCycle: params.billingCycle } : {}),
    verifiedAt: '',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  try {
    const txRes = await fsRunTransaction<{ ok: true } | { ok: false; reason: 'duplicate_txid' }>(
      ctx,
      async (tx) => {
        const existingTx = await tx.get(`manualTxDirectory/${txHash}`);
        if (existingTx.exists) {
          return { result: { ok: false, reason: 'duplicate_txid' }, writes: [] };
        }
        return {
          result: { ok: true },
          writes: [
            {
              type: 'createIfAbsent',
              docPath: `manualTxDirectory/${txHash}`,
              data: {
                txHash,
                paymentId,
                tenantId: tid,
                createdAt: fsTimestamp(nowIso),
              },
            },
            {
              type: 'set',
              docPath: paymentDocPath(tid, paymentId),
              data: {
                ...paymentDoc,
                ownerId: tid,
                createdAt: fsTimestamp(nowIso),
                updatedAt: fsTimestamp(nowIso),
              },
            },
          ],
        };
      }
    );

    if ('reason' in txRes && txRes.reason === 'duplicate_txid') {
      return {
        ok: false,
        code: 'duplicate_txid',
        error: 'এই Transaction ID ইতিমধ্যেই জমা দেওয়া হয়েছে। প্রতিটি TxID কেবল একবারই ব্যবহার করা যাবে।',
      };
    }

    return { ok: true, payment: paymentDoc };
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/ALREADY_EXISTS|FAILED_PRECONDITION|conflict/i.test(msg)) {
      return {
        ok: false,
        code: 'duplicate_txid',
        error: 'এই Transaction ID ইতিমধ্যেই ব্যবহার করা হয়েছে।',
      };
    }
    return {
      ok: false,
      code: 'error',
      error: msg ? `পেমেন্ট জমা করা যায়নি: ${msg.slice(0, 120)}` : 'পেমেন্ট জমা করা যায়নি।',
    };
  }
}

/**
 * Atomically approves a pending manual payment, credits the user's balance EXACTLY ONCE
 * (if credits > 0), and marks it `completed` with reviewer metadata.
 */
export async function approveManualPaymentAndCredit(
  ctx: ServerFirestoreContext,
  params: {
    tenantId: string;
    paymentId: string;
    adminId: string;
    adminEmail: string;
    note?: string;
  }
): Promise<
  CreditMutationResult & {
    paymentTargetType?: 'credits' | 'subscription';
    subscriptionPlanId?: string;
    billingCycle?: 'monthly' | 'yearly';
    amountBdt?: number;
    creditsAdded?: number;
    gateway?: PaymentGatewayId;
  }
> {
  const tid = sanitizeDocId(params.tenantId);
  const pid = sanitizeDocId(params.paymentId);
  const payPath = paymentDocPath(tid, pid);
  const balPath = creditsDocPath(tid);
  const rootPath = `tenants/${tid}`;
  const overviewPath = `tenants/${tid}/stats/overview`;
  const idempotencyKey = `manual_pay_approve_${tid}_${pid}`;
  const transactionId = idempotencyDocId('pur', idempotencyKey);
  const ledgerPath = txDocPath(tid, transactionId);

  return withTenantCreditLock(tid, async () => {
    try {
      return await fsRunTransaction<
        CreditMutationResult & {
          paymentTargetType?: 'credits' | 'subscription';
          subscriptionPlanId?: string;
          billingCycle?: 'monthly' | 'yearly';
          amountBdt?: number;
          creditsAdded?: number;
          gateway?: PaymentGatewayId;
        }
      >(ctx, async (tx) => {
        const [payRes, txRes, billingRes, rootRes, overviewRes] = await Promise.all([
          tx.get(payPath),
          tx.get(ledgerPath),
          tx.get(balPath),
          tx.get(rootPath),
          tx.get(overviewPath),
        ]);

        if (!payRes.exists || !payRes.data) {
          return {
            result: {
              ok: false,
              code: 'payment_not_found' as const,
              balanceBefore: 0,
              balanceAfter: 0,
              transactionId,
              message: 'পেমেন্ট রেকর্ড পাওয়া যায়নি।',
            },
            writes: [],
          };
        }

        const current = normalizeCreditDoc(tid, billingRes.data, rootRes.data);
        const currentStatus = asStr(payRes.data.paymentStatus, 'pending');

        if (currentStatus === 'completed' || txRes.exists) {
          return {
            result: {
              ok: true,
              code: 'duplicate' as const,
              balanceBefore: asNonNegInt(txRes.data?.balanceBefore, current.availableCredits),
              balanceAfter: asNonNegInt(txRes.data?.balanceAfter, current.availableCredits),
              transactionId,
              message: 'এই পেমেন্টটি আগেই অনুমোদিত ও ক্রেডিট যুক্ত হয়েছে।',
            },
            writes: [],
          };
        }

        if (currentStatus !== 'pending' && currentStatus !== 'processing') {
          return {
            result: {
              ok: false,
              code: 'error' as const,
              balanceBefore: current.availableCredits,
              balanceAfter: current.availableCredits,
              transactionId,
              message: `বর্তমান স্ট্যাটাস (${currentStatus}) থেকে অনুমোদন করা যাবে না।`,
            },
            writes: [],
          };
        }

        const creditsToAdd = asNonNegInt(payRes.data.credits, 0);
        const amountBdt = Math.max(0, Number(payRes.data.amount) || 0);
        const nextBalance = current.availableCredits + creditsToAdd;
        const nextTotalPurchased = current.totalPurchased + creditsToAdd;
        const nowIso = new Date().toISOString();
        const gwRaw = asStr(payRes.data.gateway, 'bkash_manual') as PaymentGatewayId;
        const gwLabel =
          gwRaw === 'nagad_manual'
            ? 'Nagad Manual'
            : gwRaw === 'bank_manual'
            ? 'Bank Transfer'
            : 'bKash Manual';
        const txRef = asStr(payRes.data.gatewayTransactionId || payRes.data.paymentReference, pid);

        const paymentMask = [
          'paymentStatus',
          'statusReason',
          'reviewedBy',
          'reviewedAt',
          'verifiedAt',
          'updatedAt',
        ];
        const paymentUpdate: Record<string, unknown> = {
          paymentStatus: 'completed',
          statusReason: params.note?.trim()
            ? `approved: ${params.note.trim().slice(0, 180)}`
            : 'approved_by_admin',
          reviewedBy: params.adminEmail.slice(0, 180),
          reviewedAt: nowIso,
          verifiedAt: nowIso,
          updatedAt: fsTimestamp(nowIso),
        };

        const writes: FsTxWrite[] = [
          {
            type: 'patch',
            docPath: payPath,
            expectedUpdateTime: payRes.updateTime,
            updateMaskFields: paymentMask,
            data: paymentUpdate,
          },
        ];

        if (creditsToAdd > 0) {
          writes.push(
            {
              type: billingRes.exists ? 'patch' : 'set',
              docPath: balPath,
              expectedUpdateTime: billingRes.updateTime,
              updateMaskFields: billingRes.exists
                ? ['availableCredits', 'totalPurchased', 'updatedAt']
                : undefined,
              data: billingRes.exists
                ? {
                    availableCredits: nextBalance,
                    totalPurchased: nextTotalPurchased,
                    updatedAt: fsTimestamp(nowIso),
                  }
                : {
                    tenantId: tid,
                    ownerId: tid,
                    availableCredits: nextBalance,
                    totalPurchased: nextTotalPurchased,
                    totalBonusCredits: current.totalBonusCredits,
                    totalUsed: current.totalUsed,
                    unlimitedAI: current.unlimitedAI,
                    unlimitedAIUntil: current.unlimitedAIUntil,
                    createdAt: fsTimestamp(current.createdAt || nowIso),
                    updatedAt: fsTimestamp(nowIso),
                  },
            },
            {
              type: 'createIfAbsent',
              docPath: ledgerPath,
              data: {
                transactionId,
                tenantId: tid,
                ownerId: tid,
                type: 'purchase',
                amount: creditsToAdd,
                balanceBefore: current.availableCredits,
                balanceAfter: nextBalance,
                description: `${gwLabel} অনুমোদিত — ${creditsToAdd} ক্রেডিট (TxID: ${txRef.slice(0, 32)})`,
                referenceId: txRef.slice(0, 160),
                idempotencyKey,
                adminId: sanitizeDocId(params.adminId),
                createdAt: fsTimestamp(nowIso),
              },
            }
          );

          if (rootRes.exists) {
            writes.push({
              type: 'patch',
              docPath: rootPath,
              expectedUpdateTime: rootRes.updateTime,
              updateMaskFields: ['availableCredits', 'updatedAt'],
              data: {
                availableCredits: nextBalance,
                updatedAt: fsTimestamp(nowIso),
              },
            });
          }
          if (overviewRes.exists) {
            writes.push({
              type: 'patch',
              docPath: overviewPath,
              expectedUpdateTime: overviewRes.updateTime,
              updateMaskFields: ['availableCredits', 'updatedAt'],
              data: {
                availableCredits: nextBalance,
                updatedAt: fsTimestamp(nowIso),
              },
            });
          }
        }

        const targetType =
          payRes.data.paymentTargetType === 'subscription' ? 'subscription' : 'credits';
        const subPlanId = asStr(payRes.data.subscriptionPlanId, '');
        const billingCycle = payRes.data.billingCycle === 'yearly' ? 'yearly' : 'monthly';

        return {
          result: {
            ok: true,
            code: 'ok' as const,
            balanceBefore: current.availableCredits,
            balanceAfter: nextBalance,
            transactionId,
            paymentTargetType: targetType,
            subscriptionPlanId: subPlanId || undefined,
            billingCycle,
            amountBdt,
            creditsAdded: creditsToAdd,
            gateway: gwRaw,
          },
          writes,
        };
      });
    } catch (err) {
      return {
        ok: false,
        code: 'error',
        balanceBefore: 0,
        balanceAfter: 0,
        transactionId,
        message: err instanceof Error ? err.message.slice(0, 180) : 'Manual approval failed',
      };
    }
  });
}

/**
 * Atomically rejects a pending payment with an explanation. NEVER grants credits or subscription.
 */
export async function rejectManualPayment(
  ctx: ServerFirestoreContext,
  params: {
    tenantId: string;
    paymentId: string;
    adminEmail: string;
    reason: string;
  }
): Promise<{ ok: boolean; error?: string; previousStatus?: string }> {
  const tid = sanitizeDocId(params.tenantId);
  const pid = sanitizeDocId(params.paymentId);
  const payPath = paymentDocPath(tid, pid);
  const cleanReason = params.reason.trim().slice(0, 240);
  if (cleanReason.length < 3) {
    return { ok: false, error: 'প্রত্যাখ্যানের সুস্পষ্ট কারণ লেখা বাধ্যতামূলক।' };
  }

  return withTenantCreditLock(tid, async () => {
    try {
      return await fsRunTransaction<{ ok: boolean; error?: string; previousStatus?: string }>(ctx, async (tx) => {
        const payRes = await tx.get(payPath);
        if (!payRes.exists || !payRes.data) {
          return { result: { ok: false, error: 'পেমেন্ট রেকর্ড পাওয়া যায়নি।' }, writes: [] };
        }
        const prevStatus = asStr(payRes.data.paymentStatus, 'pending');
        if (prevStatus === 'completed') {
          return {
            result: { ok: false, error: 'ইতিমধ্যেই সম্পন্ন পেমেন্ট প্রত্যাখ্যান করা যাবে না।' },
            writes: [],
          };
        }
        const nowIso = new Date().toISOString();
        return {
          result: { ok: true, previousStatus: prevStatus },
          writes: [
            {
              type: 'patch',
              docPath: payPath,
              expectedUpdateTime: payRes.updateTime,
              updateMaskFields: [
                'paymentStatus',
                'statusReason',
                'rejectionReason',
                'reviewedBy',
                'reviewedAt',
                'updatedAt',
              ],
              data: {
                paymentStatus: 'rejected',
                statusReason: cleanReason,
                rejectionReason: cleanReason,
                reviewedBy: params.adminEmail.slice(0, 180),
                reviewedAt: nowIso,
                updatedAt: fsTimestamp(nowIso),
              },
            },
          ],
        };
      });
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message.slice(0, 180) : 'পেমেন্ট প্রত্যাখ্যান ব্যর্থ হয়েছে।',
      };
    }
  });
}
