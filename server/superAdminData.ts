import {
  fsGetDoc,
  fsListCollection,
  type ServerFirestoreContext,
} from './firestoreAdmin.ts';
import { listAllSafePagesForSuperAdmin } from './metaTokenVault.ts';
import { getAllPageAdminOverrides } from './systemSettings.ts';
import {
  VALID_CREDIT_TX_TYPES,
  type CreditTxType,
  type PaymentGatewayId,
  type PaymentStatus,
} from './creditService.ts';
import {
  normalizeTenantSubscriptionStatus,
  type SubscriptionBillingCycle,
  type SubscriptionStatus,
} from './subscriptionService.ts';

/**
 * Real-Data Super Admin Aggregator, Notification Builder & Revenue Engine.
 *
 * Strictly computes EVERY metric from live Firestore collections and server vaults.
 * Zero fake numbers, zero mock revenue, zero synthetic transactions.
 * Revenue counts ONLY payments with `paymentStatus === 'completed'` and `currency === 'BDT'`.
 */

export interface AdminTenantSummary {
  tenantId: string;
  ownerId: string;
  ownerName: string;
  businessName: string;
  email: string;
  phone: string;
  planId: 'starter' | 'growth' | 'business';
  subscriptionPlanId: string;
  subscriptionPlanName: string;
  subscriptionStatus: SubscriptionStatus;
  subscriptionBillingCycle: SubscriptionBillingCycle;
  subscriptionStartedAt: string;
  subscriptionExpiresAt: string;
  maxFacebookPages: number;
  aiMonthlyLimit: number;
  status: 'active' | 'suspended' | 'deleted';
  deletedAt: string;
  availableCredits: number;
  totalPurchased: number;
  totalBonusCredits: number;
  totalManualCreditsAdded: number;
  totalUsed: number;
  unlimitedAI: boolean;
  unlimitedAIUntil: string;
  balanceBdt: number;
  connectedPagesCount: number;
  facebookConnected: boolean;
  totalOrdersCount: number;
  conversationsCount: number;
  aiRepliesCount: number;
  groqRequestsCount: number;
  groqTokensUsed: number;
  lastLoginAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdminPaymentRow {
  paymentId: string;
  tenantId: string;
  businessName: string;
  ownerEmail: string;
  customerName: string;
  senderNumber: string;
  gateway: PaymentGatewayId;
  packageId: string;
  paymentTargetType: 'credits' | 'subscription';
  subscriptionPlanId: string;
  billingCycle: SubscriptionBillingCycle;
  credits: number;
  amount: number;
  currency: 'BDT';
  paymentReference: string;
  gatewayTransactionId: string;
  paymentStatus: PaymentStatus;
  statusReason: string;
  rejectionReason: string;
  reviewedBy: string;
  reviewedAt: string;
  verifiedAt: string;
  createdAt: string;
  duplicateTxFlag?: boolean;
}

export interface AdminCreditTxRow {
  transactionId: string;
  tenantId: string;
  businessName: string;
  type: CreditTxType;
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
  description: string;
  referenceId: string;
  adminId?: string;
  reason?: string;
  adminNote?: string;
  createdAt: string;
}

export interface AdminPageRow {
  pageId: string;
  tenantId: string;
  businessName: string;
  ownerEmail: string;
  pageName: string;
  pagePicture: string;
  pageCategory: string;
  connectionStatus: string;
  aiAgentEnabled: boolean;
  aiDisabledByAdmin: boolean;
  aiDisableReason: string;
  lastTokenValidationAt: string;
  tokenExpiresAt: string;
  connectedAt: string;
  updatedAt: string;
}

export interface AdminNotificationItem {
  notificationId: string;
  type:
    | 'new_user'
    | 'pending_payment'
    | 'approved_payment'
    | 'rejected_payment'
    | 'expired_subscription'
    | 'low_credit'
    | 'suspicious_activity';
  severity: 'info' | 'warning' | 'critical' | 'success';
  title: string;
  message: string;
  tenantId: string;
  targetPath: string;
  createdAt: string;
  read: boolean;
}

function asStr(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v.trim() : fallback;
}

function asNonNegNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, n) : fallback;
}

function asInt(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function normalizeIsoDateKey(raw: string): string {
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) {
    return raw.slice(0, 10);
  }
  return d.toISOString().slice(0, 10);
}

/**
 * Computes verified revenue strictly from completed BDT payments.
 * Pure helper exported for unit testing.
 */
export function computeVerifiedRevenueSummary(payments: AdminPaymentRow[], nowMs = Date.now()) {
  const dayMs = 86_400_000;
  const completed = payments.filter(
    (p) => p.paymentStatus === 'completed' && p.currency === 'BDT' && p.amount > 0
  );

  let totalVerifiedRevenue = 0;
  let dailyRevenue = 0;
  let weeklyRevenue = 0;
  let monthlyRevenue = 0;
  let yearlyRevenue = 0;

  const byGateway: Record<string, { revenue: number; count: number }> = {
    uddoktapay: { revenue: 0, count: 0 },
    bkash: { revenue: 0, count: 0 },
    bkash_manual: { revenue: 0, count: 0 },
    nagad_manual: { revenue: 0, count: 0 },
    bank_manual: { revenue: 0, count: 0 },
  };
  const byPackage: Record<string, { packageId: string; revenue: number; count: number; creditsSold: number }> = {};
  const byPlan: Record<string, { planId: string; revenue: number; count: number }> = {};

  for (const p of completed) {
    totalVerifiedRevenue += p.amount;
    const ts = Date.parse(p.verifiedAt || p.createdAt);
    if (Number.isFinite(ts)) {
      const ageMs = nowMs - ts;
      if (ageMs >= 0 && ageMs <= dayMs) dailyRevenue += p.amount;
      if (ageMs >= 0 && ageMs <= 7 * dayMs) weeklyRevenue += p.amount;
      if (ageMs >= 0 && ageMs <= 30 * dayMs) monthlyRevenue += p.amount;
      if (ageMs >= 0 && ageMs <= 365 * dayMs) yearlyRevenue += p.amount;
    }

    if (!byGateway[p.gateway]) byGateway[p.gateway] = { revenue: 0, count: 0 };
    byGateway[p.gateway].revenue += p.amount;
    byGateway[p.gateway].count += 1;

    const pkgKey = p.packageId || 'custom';
    if (!byPackage[pkgKey]) {
      byPackage[pkgKey] = { packageId: pkgKey, revenue: 0, count: 0, creditsSold: 0 };
    }
    byPackage[pkgKey].revenue += p.amount;
    byPackage[pkgKey].count += 1;
    byPackage[pkgKey].creditsSold += Math.max(0, p.credits);

    if (p.paymentTargetType === 'subscription' || p.subscriptionPlanId) {
      const planKey = p.subscriptionPlanId || p.packageId || 'subscription';
      if (!byPlan[planKey]) {
        byPlan[planKey] = { planId: planKey, revenue: 0, count: 0 };
      }
      byPlan[planKey].revenue += p.amount;
      byPlan[planKey].count += 1;
    }
  }

  const pendingItems = payments.filter((p) => p.paymentStatus === 'pending' || p.paymentStatus === 'processing');
  const rejectedItems = payments.filter((p) => p.paymentStatus === 'rejected');

  return {
    totalVerifiedRevenue: Math.round(totalVerifiedRevenue * 100) / 100,
    dailyRevenue: Math.round(dailyRevenue * 100) / 100,
    weeklyRevenue: Math.round(weeklyRevenue * 100) / 100,
    monthlyRevenue: Math.round(monthlyRevenue * 100) / 100,
    yearlyRevenue: Math.round(yearlyRevenue * 100) / 100,
    pendingAmountBdt: Math.round(pendingItems.reduce((s, p) => s + p.amount, 0) * 100) / 100,
    rejectedAmountBdt: Math.round(rejectedItems.reduce((s, p) => s + p.amount, 0) * 100) / 100,
    completedCount: completed.length,
    pendingCount: pendingItems.length,
    rejectedCount: rejectedItems.length,
    failedCount: payments.filter((p) => p.paymentStatus === 'failed').length,
    cancelledCount: payments.filter((p) => p.paymentStatus === 'cancelled' || p.paymentStatus === 'expired').length,
    byGateway: Object.entries(byGateway).map(([gateway, v]) => ({
      gateway,
      revenue: Math.round(v.revenue * 100) / 100,
      count: v.count,
    })),
    byPackage: Object.values(byPackage)
      .map((v) => ({ ...v, revenue: Math.round(v.revenue * 100) / 100 }))
      .sort((a, b) => b.revenue - a.revenue),
    byPlan: Object.values(byPlan)
      .map((v) => ({ ...v, revenue: Math.round(v.revenue * 100) / 100 }))
      .sort((a, b) => b.revenue - a.revenue),
  };
}

export function buildAdminNotifications(params: {
  clients: AdminTenantSummary[];
  payments: AdminPaymentRow[];
  readIds?: Set<string>;
  nowMs?: number;
}): AdminNotificationItem[] {
  const nowMs = params.nowMs ?? Date.now();
  const readIds = params.readIds ?? new Set<string>();
  const notifications: AdminNotificationItem[] = [];
  const sevenDaysMs = 7 * 86_400_000;

  // 1. Pending payments awaiting verification
  for (const p of params.payments) {
    if (p.paymentStatus === 'pending' || p.paymentStatus === 'processing') {
      const id = `pay_pending_${p.paymentId}`;
      notifications.push({
        notificationId: id,
        type: 'pending_payment',
        severity: p.duplicateTxFlag ? 'critical' : 'warning',
        title: `নতুন পেমেন্ট অপেক্ষমান (${p.amount.toLocaleString('en-US')} BDT)`,
        message: `${p.businessName} (${p.gateway}) — TxID: ${p.gatewayTransactionId || p.paymentReference}${
          p.duplicateTxFlag ? ' [সতর্কতা: সম্ভাব্য ডুপ্লিকেট TxID]' : ''
        }`,
        tenantId: p.tenantId,
        targetPath: '/super-admin/payments',
        createdAt: p.createdAt,
        read: readIds.has(id),
      });
    } else if (p.paymentStatus === 'rejected') {
      const age = nowMs - Date.parse(p.reviewedAt || p.createdAt);
      if (Number.isFinite(age) && age <= sevenDaysMs) {
        const id = `pay_rej_${p.paymentId}`;
        notifications.push({
          notificationId: id,
          type: 'rejected_payment',
          severity: 'info',
          title: `পেমেন্ট প্রত্যাখ্যাত (${p.amount.toLocaleString('en-US')} BDT)`,
          message: `${p.businessName} — কারণ: ${p.rejectionReason || p.statusReason}`,
          tenantId: p.tenantId,
          targetPath: '/super-admin/payments',
          createdAt: p.reviewedAt || p.createdAt,
          read: readIds.has(id),
        });
      }
    } else if (p.paymentStatus === 'completed') {
      const age = nowMs - Date.parse(p.verifiedAt || p.createdAt);
      if (Number.isFinite(age) && age <= 2 * 86_400_000) {
        const id = `pay_ok_${p.paymentId}`;
        notifications.push({
          notificationId: id,
          type: 'approved_payment',
          severity: 'success',
          title: `পেমেন্ট অনুমোদিত (+${p.amount.toLocaleString('en-US')} BDT)`,
          message: `${p.businessName} — ${p.credits} ক্রেডিট`,
          tenantId: p.tenantId,
          targetPath: '/super-admin/payments',
          createdAt: p.verifiedAt || p.createdAt,
          read: readIds.has(id),
        });
      }
    }
  }

  // 2. Duplicate TxID suspicious activity
  const dupTxIds = new Set<string>();
  for (const p of params.payments) {
    if (p.duplicateTxFlag && p.gatewayTransactionId && !dupTxIds.has(p.gatewayTransactionId)) {
      dupTxIds.add(p.gatewayTransactionId);
      const id = `suspicious_tx_${p.gatewayTransactionId}`;
      notifications.push({
        notificationId: id,
        type: 'suspicious_activity',
        severity: 'critical',
        title: 'সন্দেহজনক ডুপ্লিকেট TxID শনাক্ত হয়েছে',
        message: `Transaction ID "${p.gatewayTransactionId}" একাধিক রেকর্ডে পাওয়া গেছে (${p.businessName})।`,
        tenantId: p.tenantId,
        targetPath: '/super-admin/payments',
        createdAt: p.createdAt,
        read: readIds.has(id),
      });
    }
  }

  // 3. New user registrations, expired subscriptions, low credits
  for (const c of params.clients) {
    if (c.status === 'deleted') continue;

    const regAge = nowMs - Date.parse(c.createdAt);
    if (Number.isFinite(regAge) && regAge <= 3 * 86_400_000) {
      const id = `new_user_${c.tenantId}`;
      notifications.push({
        notificationId: id,
        type: 'new_user',
        severity: 'info',
        title: `নতুন ইউজার রেজিস্ট্রেশন: ${c.businessName}`,
        message: `${c.ownerName} (${c.email || c.tenantId})`,
        tenantId: c.tenantId,
        targetPath: '/super-admin/clients',
        createdAt: c.createdAt,
        read: readIds.has(id),
      });
    }

    if (c.subscriptionStatus === 'expired') {
      const id = `sub_exp_${c.tenantId}`;
      notifications.push({
        notificationId: id,
        type: 'expired_subscription',
        severity: 'warning',
        title: `সাবস্ক্রিপশন মেয়াদোত্তীর্ণ: ${c.businessName}`,
        message: `প্ল্যান: ${c.subscriptionPlanName} — মেয়াদ শেষ হয়েছে`,
        tenantId: c.tenantId,
        targetPath: '/super-admin/clients',
        createdAt: c.subscriptionExpiresAt || c.updatedAt,
        read: readIds.has(id),
      });
    }

    if (c.status === 'active' && !c.unlimitedAI && c.availableCredits <= 50) {
      const id = `low_cred_${c.tenantId}`;
      notifications.push({
        notificationId: id,
        type: 'low_credit',
        severity: c.availableCredits <= 10 ? 'critical' : 'warning',
        title: `লো ক্রেডিট সতর্কতা: ${c.businessName}`,
        message: `অবশিষ্ট ক্রেডিট: ${c.availableCredits}`,
        tenantId: c.tenantId,
        targetPath: '/super-admin/credits',
        createdAt: c.updatedAt || c.createdAt,
        read: readIds.has(id),
      });
    }
  }

  notifications.sort((a, b) => {
    if (a.read !== b.read) return a.read ? 1 : -1;
    return b.createdAt.localeCompare(a.createdAt);
  });
  return notifications.slice(0, 80);
}

export async function loadSuperAdminSnapshot(ctx: ServerFirestoreContext): Promise<{
  clients: AdminTenantSummary[];
  payments: AdminPaymentRow[];
  creditTransactions: AdminCreditTxRow[];
  pages: AdminPageRow[];
  overview: {
    totalClients: number;
    activeClients: number;
    suspendedClients: number;
    deletedClients: number;
    newUsersToday: number;
    newUsersThisMonth: number;
    freePlanUsers: number;
    paidPlanUsers: number;
    activeSubscriptions: number;
    expiredSubscriptions: number;
    totalConnectedPages: number;
    totalAIReplies: number;
    totalAIConversations: number;
    totalGroqRequests: number;
    totalGroqTokens: number;
    totalCreditsSold: number;
    totalCreditsConsumed: number;
    totalCreditsRemaining: number;
    totalBonusCreditsGranted: number;
    totalManualCreditsAdded: number;
    totalPaymentTransactions: number;
    totalVerifiedRevenue: number;
    dailyRevenue: number;
    weeklyRevenue: number;
    monthlyRevenue: number;
    yearlyRevenue: number;
    pendingPayments: number;
    approvedPayments: number;
    rejectedPayments: number;
    failedPayments: number;
    cancelledPayments: number;
    gatewayBreakdown: Array<{ gateway: string; revenue: number; count: number }>;
    packageBreakdown: Array<{ packageId: string; revenue: number; count: number; creditsSold: number }>;
    planBreakdown: Array<{ planId: string; revenue: number; count: number }>;
    revenueSeries: Array<{ date: string; revenue: number; transactions: number }>;
    clientGrowthSeries: Array<{ date: string; clients: number }>;
    creditUsageSeries: Array<{ date: string; consumed: number; purchased: number }>;
    recentRegistrations: AdminTenantSummary[];
    recentTransactions: AdminPaymentRow[];
  };
}> {
  const tenantDocs = await fsListCollection(ctx, 'tenants', 150).catch(() => []);
  const overrides = (await getAllPageAdminOverrides(ctx).catch(() => ({}))) as Record<
    string,
    { aiDisabledByAdmin?: boolean; reason?: string }
  >;
  const vaultPages = listAllSafePagesForSuperAdmin();

  const tenantMap = new Map<string, { businessName: string; ownerEmail: string }>();
  for (const t of tenantDocs) {
    const tid = asStr(t.tenantId || t.__id);
    if (!tid) continue;
    tenantMap.set(tid, {
      businessName: asStr(t.businessName, 'Store'),
      ownerEmail: asStr(t.email, ''),
    });
  }

  const clients: AdminTenantSummary[] = [];
  const allPayments: AdminPaymentRow[] = [];
  const allCreditTxs: AdminCreditTxRow[] = [];
  const pageMap = new Map<string, AdminPageRow>();

  for (const vp of vaultPages) {
    const tenantInfo = tenantMap.get(vp.tenantId);
    const ov = overrides[vp.pageId];
    pageMap.set(`${vp.tenantId}:${vp.pageId}`, {
      pageId: vp.pageId,
      tenantId: vp.tenantId,
      businessName: tenantInfo?.businessName || vp.tenantId,
      ownerEmail: tenantInfo?.ownerEmail || '',
      pageName: vp.pageName,
      pagePicture: vp.pagePicture,
      pageCategory: vp.pageCategory,
      connectionStatus: vp.connectionStatus,
      aiAgentEnabled: vp.aiAgentEnabled && !ov?.aiDisabledByAdmin,
      aiDisabledByAdmin: Boolean(ov?.aiDisabledByAdmin),
      aiDisableReason: ov?.reason || '',
      lastTokenValidationAt: vp.lastTokenValidationAt,
      tokenExpiresAt: vp.tokenExpiresAt,
      connectedAt: vp.connectedAt,
      updatedAt: vp.updatedAt,
    });
  }

  const batchSize = 8;
  for (let i = 0; i < tenantDocs.length; i += batchSize) {
    const batch = tenantDocs.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async (t) => {
        const tid = asStr(t.tenantId || t.__id);
        if (!tid) return;
        const businessName = asStr(t.businessName, 'Store');
        const ownerEmail = asStr(t.email, '');

        const [billingDoc, userDoc, statsDoc, fbPages, txDocs, payDocs, convDocs, aiUsageDocs] =
          await Promise.all([
            fsGetDoc(ctx, `tenants/${tid}/billing/credits`).catch(() => null),
            fsGetDoc(ctx, `users/${tid}`).catch(() => null),
            fsGetDoc(ctx, `tenants/${tid}/stats/overview`).catch(() => null),
            fsListCollection(ctx, `tenants/${tid}/facebookPages`, 25).catch(() => []),
            fsListCollection(ctx, `tenants/${tid}/creditTransactions`, 80).catch(() => []),
            fsListCollection(ctx, `tenants/${tid}/payments`, 80).catch(() => []),
            fsListCollection(ctx, `tenants/${tid}/conversations`, 150).catch(() => []),
            fsListCollection(ctx, `tenants/${tid}/aiUsage`, 100).catch(() => []),
          ]);

        let tenantAIReplies = 0;
        let tenantTxPurchased = 0;
        let tenantTxBonus = 0;
        let tenantTxManualAdded = 0;
        let tenantTxUsed = 0;

        for (const tx of txDocs) {
          const rawType = typeof tx.type === 'string' ? tx.type : '';
          const txType: CreditTxType = VALID_CREDIT_TX_TYPES.has(rawType as CreditTxType)
            ? (rawType as CreditTxType)
            : 'adjustment';
          const amt = asInt(tx.amount, 0);
          if ((txType === 'deduction' || txType === 'ai_usage') && amt < 0) {
            tenantAIReplies += 1;
            tenantTxUsed += Math.abs(amt);
          }
          if (txType === 'purchase' && amt > 0) {
            tenantTxPurchased += amt;
          }
          if (txType === 'bonus_credit' && amt > 0) {
            tenantTxBonus += amt;
          }
          if (
            amt > 0 &&
            (txType === 'manual_recharge' ||
              txType === 'bonus_credit' ||
              txType === 'refund' ||
              txType === 'subscription_allocation' ||
              txType === 'adjustment')
          ) {
            tenantTxManualAdded += amt;
          }
          allCreditTxs.push({
            transactionId: asStr(tx.transactionId || tx.__id),
            tenantId: tid,
            businessName,
            type: txType,
            amount: amt,
            balanceBefore: asNonNegNum(tx.balanceBefore, 0),
            balanceAfter: asNonNegNum(tx.balanceAfter, 0),
            description: asStr(tx.description, ''),
            referenceId: asStr(tx.referenceId, ''),
            adminId: typeof tx.adminId === 'string' ? tx.adminId : undefined,
            reason: typeof tx.reason === 'string' ? tx.reason : undefined,
            adminNote: typeof tx.adminNote === 'string' ? tx.adminNote : undefined,
            createdAt: asStr(tx.createdAt, ''),
          });
        }

        for (const p of payDocs) {
          const status: PaymentStatus =
            p.paymentStatus === 'pending' ||
            p.paymentStatus === 'processing' ||
            p.paymentStatus === 'completed' ||
            p.paymentStatus === 'rejected' ||
            p.paymentStatus === 'failed' ||
            p.paymentStatus === 'cancelled' ||
            p.paymentStatus === 'expired'
              ? p.paymentStatus
              : 'pending';
          const gw: PaymentGatewayId =
            p.gateway === 'bkash' ||
            p.gateway === 'bkash_manual' ||
            p.gateway === 'nagad_manual' ||
            p.gateway === 'bank_manual'
              ? p.gateway
              : 'uddoktapay';
          allPayments.push({
            paymentId: asStr(p.paymentId || p.__id),
            tenantId: tid,
            businessName,
            ownerEmail: ownerEmail || asStr(userDoc?.email, ''),
            customerName: asStr(p.customerName, asStr(t.ownerName ?? userDoc?.fullName, '')),
            senderNumber: asStr(p.senderNumber, ''),
            gateway: gw,
            packageId: asStr(p.packageId, ''),
            paymentTargetType: p.paymentTargetType === 'subscription' ? 'subscription' : 'credits',
            subscriptionPlanId: asStr(p.subscriptionPlanId, ''),
            billingCycle: p.billingCycle === 'yearly' ? 'yearly' : 'monthly',
            credits: asNonNegNum(p.credits, 0),
            amount: asNonNegNum(p.amount, 0),
            currency: 'BDT',
            paymentReference: asStr(p.paymentReference, ''),
            gatewayTransactionId: asStr(p.gatewayTransactionId, ''),
            paymentStatus: status,
            statusReason: asStr(p.statusReason, ''),
            rejectionReason: asStr(p.rejectionReason, ''),
            reviewedBy: asStr(p.reviewedBy, ''),
            reviewedAt: asStr(p.reviewedAt, ''),
            verifiedAt: asStr(p.verifiedAt, ''),
            createdAt: asStr(p.createdAt, ''),
          });
        }

        for (const fp of fbPages) {
          const pid = asStr(fp.pageId || fp.__id);
          if (!pid) continue;
          const ov = overrides[pid];
          const existingKey = `${tid}:${pid}`;
          const prev = pageMap.get(existingKey);
          pageMap.set(existingKey, {
            pageId: pid,
            tenantId: tid,
            businessName,
            ownerEmail,
            pageName: asStr(fp.pageName, prev?.pageName || pid),
            pagePicture: asStr(fp.pagePicture, prev?.pagePicture || ''),
            pageCategory: asStr(fp.pageCategory, prev?.pageCategory || ''),
            connectionStatus: asStr(fp.connectionStatus, prev?.connectionStatus || 'Connected'),
            aiAgentEnabled: Boolean(fp.aiAgentEnabled ?? prev?.aiAgentEnabled) && !ov?.aiDisabledByAdmin,
            aiDisabledByAdmin: Boolean(ov?.aiDisabledByAdmin),
            aiDisableReason: ov?.reason || '',
            lastTokenValidationAt: asStr(fp.lastTokenValidationAt, prev?.lastTokenValidationAt || ''),
            tokenExpiresAt: asStr(fp.tokenExpiresAt, prev?.tokenExpiresAt || ''),
            connectedAt: asStr(fp.connectedAt, prev?.connectedAt || ''),
            updatedAt: asStr(fp.updatedAt, prev?.updatedAt || ''),
          });
        }

        const connectedPagesForTenant = Array.from(pageMap.values()).filter(
          (pg) => pg.tenantId === tid && pg.connectionStatus === 'Connected'
        ).length;

        const groqRows = aiUsageDocs.filter((u) => asStr(u.provider, '').toLowerCase() === 'groq');
        const groqRequestsCount = groqRows.length;
        const groqTokensUsed = groqRows.reduce((s, u) => s + asNonNegNum(u.totalTokens, 0), 0);

        const conversationsCount = Math.max(convDocs.length, asNonNegNum(statsDoc?.totalConversations, 0));

        const availableCredits = billingDoc
          ? asNonNegNum(billingDoc.availableCredits, 0)
          : asNonNegNum(t.availableCredits, 0);
        const totalPurchased = billingDoc
          ? asNonNegNum(billingDoc.totalPurchased, tenantTxPurchased)
          : tenantTxPurchased;
        const totalBonusCredits = billingDoc
          ? asNonNegNum(billingDoc.totalBonusCredits, asNonNegNum(t.totalBonusCredits, tenantTxBonus))
          : asNonNegNum(t.totalBonusCredits, tenantTxBonus);
        const totalUsed = billingDoc
          ? asNonNegNum(billingDoc.totalUsed, asNonNegNum(t.totalCreditsUsed, tenantTxUsed))
          : asNonNegNum(t.totalCreditsUsed, tenantTxUsed);
        const unlimitedAI = Boolean(billingDoc?.unlimitedAI ?? t.unlimitedAI);
        const unlimitedAIUntil = asStr(billingDoc?.unlimitedAIUntil ?? t.unlimitedAIUntil, '');
        const lastLoginAt = asStr(userDoc?.lastLoginAt ?? t.lastLoginAt, '');

        const rawTenantStatus = asStr(t.status || userDoc?.status, 'active');
        const clientStatus: AdminTenantSummary['status'] =
          rawTenantStatus === 'deleted'
            ? 'deleted'
            : rawTenantStatus === 'suspended'
            ? 'suspended'
            : 'active';

        const subPlanId = asStr(
          t.subscriptionPlanId || t.planId || t.subscriptionPlan,
          'starter'
        ).toLowerCase();
        const subPlanName = asStr(
          t.subscriptionPlanName,
          subPlanId === 'business' ? 'Business' : subPlanId === 'growth' ? 'Growth' : 'Starter'
        );
        const subExpiresAt = asStr(t.subscriptionExpiresAt || t.subscriptionExpiry, '');
        const subStatus = normalizeTenantSubscriptionStatus(
          t.subscriptionStatus,
          subExpiresAt,
          clientStatus
        );

        clients.push({
          tenantId: tid,
          ownerId: asStr(t.ownerId, tid),
          ownerName: asStr(t.ownerName ?? userDoc?.fullName, 'Owner'),
          businessName,
          email: ownerEmail || asStr(userDoc?.email, ''),
          phone: asStr(t.phone ?? userDoc?.phone, ''),
          planId: t.planId === 'growth' || t.planId === 'business' ? t.planId : 'starter',
          subscriptionPlanId: subPlanId,
          subscriptionPlanName: subPlanName,
          subscriptionStatus: subStatus,
          subscriptionBillingCycle: t.subscriptionBillingCycle === 'yearly' ? 'yearly' : 'monthly',
          subscriptionStartedAt: asStr(t.subscriptionStartedAt, asStr(t.createdAt, '')),
          subscriptionExpiresAt: subExpiresAt,
          maxFacebookPages: Math.max(1, asInt(t.maxFacebookPages, subPlanId === 'business' ? 20 : subPlanId === 'growth' ? 5 : 2)),
          aiMonthlyLimit: Math.max(0, asInt(t.aiMonthlyLimit, 0)),
          status: clientStatus,
          deletedAt: asStr(t.deletedAt, ''),
          availableCredits,
          totalPurchased,
          totalBonusCredits,
          totalManualCreditsAdded: tenantTxManualAdded,
          totalUsed,
          unlimitedAI,
          unlimitedAIUntil,
          balanceBdt: asNonNegNum(t.balanceBdt, 0),
          connectedPagesCount: connectedPagesForTenant,
          facebookConnected: connectedPagesForTenant > 0,
          totalOrdersCount: asNonNegNum(statsDoc?.totalOrders, 0),
          conversationsCount,
          aiRepliesCount: tenantAIReplies || totalUsed,
          groqRequestsCount,
          groqTokensUsed,
          lastLoginAt,
          createdAt: asStr(t.createdAt, ''),
          updatedAt: asStr(t.updatedAt, ''),
        });
      })
    );
  }

  // Flag potential duplicate TxIDs across payments for admin review clarity
  const txFrequency = new Map<string, number>();
  for (const p of allPayments) {
    const cleanTx = p.gatewayTransactionId.trim().toUpperCase();
    if (!cleanTx) continue;
    txFrequency.set(cleanTx, (txFrequency.get(cleanTx) || 0) + 1);
  }
  for (const p of allPayments) {
    const cleanTx = p.gatewayTransactionId.trim().toUpperCase();
    if (cleanTx && (txFrequency.get(cleanTx) || 0) > 1) {
      p.duplicateTxFlag = true;
    }
  }

  clients.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  allPayments.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  allCreditTxs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const pages = Array.from(pageMap.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const revenue = computeVerifiedRevenueSummary(allPayments);

  const revByDay = new Map<string, { revenue: number; transactions: number }>();
  for (const p of allPayments) {
    if (p.paymentStatus !== 'completed' || p.currency !== 'BDT') continue;
    const key = normalizeIsoDateKey(p.verifiedAt || p.createdAt);
    if (!key) continue;
    const curr = revByDay.get(key) || { revenue: 0, transactions: 0 };
    curr.revenue += p.amount;
    curr.transactions += 1;
    revByDay.set(key, curr);
  }

  const growthByDay = new Map<string, number>();
  for (const c of clients) {
    const key = normalizeIsoDateKey(c.createdAt);
    if (!key) continue;
    growthByDay.set(key, (growthByDay.get(key) || 0) + 1);
  }

  const usageByDay = new Map<string, { consumed: number; purchased: number }>();
  for (const tx of allCreditTxs) {
    const key = normalizeIsoDateKey(tx.createdAt);
    if (!key) continue;
    const curr = usageByDay.get(key) || { consumed: 0, purchased: 0 };
    if ((tx.type === 'deduction' || tx.type === 'ai_usage' || tx.type === 'admin_deduction') && tx.amount < 0) {
      curr.consumed += Math.abs(tx.amount);
    }
    if (
      (tx.type === 'purchase' ||
        tx.type === 'manual_recharge' ||
        tx.type === 'bonus_credit' ||
        tx.type === 'subscription_allocation') &&
      tx.amount > 0
    ) {
      curr.purchased += tx.amount;
    }
    usageByDay.set(key, curr);
  }

  const sortedGrowthDates = Array.from(growthByDay.keys()).sort();
  let runningClients = 0;
  const clientGrowthSeries = sortedGrowthDates.map((date) => {
    runningClients += growthByDay.get(date) || 0;
    return { date, clients: runningClients };
  });

  const revenueSeries = Array.from(revByDay.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-30)
    .map(([date, val]) => ({
      date,
      revenue: Math.round(val.revenue * 100) / 100,
      transactions: val.transactions,
    }));

  const creditUsageSeries = Array.from(usageByDay.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-30)
    .map(([date, val]) => ({
      date,
      consumed: val.consumed,
      purchased: val.purchased,
    }));

  const nowDate = new Date();
  const todayPrefix = nowDate.toISOString().slice(0, 10);
  const monthPrefix = nowDate.toISOString().slice(0, 7);
  const newUsersToday = clients.filter((c) => normalizeIsoDateKey(c.createdAt) === todayPrefix).length;
  const newUsersThisMonth = clients.filter((c) => normalizeIsoDateKey(c.createdAt).startsWith(monthPrefix)).length;
  const freePlanUsers = clients.filter((c) => c.planId === 'starter' && c.status !== 'deleted').length;
  const paidPlanUsers = clients.filter((c) => c.planId !== 'starter' && c.status !== 'deleted').length;

  const activeClients = clients.filter((c) => c.status === 'active').length;
  const suspendedClients = clients.filter((c) => c.status === 'suspended').length;
  const deletedClients = clients.filter((c) => c.status === 'deleted').length;

  const activeSubscriptions = clients.filter(
    (c) => c.status !== 'deleted' && c.subscriptionStatus === 'active'
  ).length;
  const expiredSubscriptions = clients.filter(
    (c) => c.status !== 'deleted' && c.subscriptionStatus === 'expired'
  ).length;

  const totalCreditsSold = clients.reduce((sum, c) => sum + c.totalPurchased, 0);
  const totalCreditsConsumed = clients.reduce((sum, c) => sum + c.totalUsed, 0);
  const totalCreditsRemaining = clients.reduce((sum, c) => sum + c.availableCredits, 0);
  const totalBonusCreditsGranted = clients.reduce((sum, c) => sum + c.totalBonusCredits, 0);
  const totalManualCreditsAdded = clients.reduce((sum, c) => sum + c.totalManualCreditsAdded, 0);
  const totalAIReplies = allCreditTxs.filter(
    (tx) => tx.type === 'deduction' || tx.type === 'ai_usage'
  ).length;
  const totalAIConversations = clients.reduce((sum, c) => sum + c.conversationsCount, 0);
  const totalGroqRequests = clients.reduce((sum, c) => sum + c.groqRequestsCount, 0);
  const totalGroqTokens = clients.reduce((sum, c) => sum + c.groqTokensUsed, 0);

  return {
    clients,
    payments: allPayments,
    creditTransactions: allCreditTxs,
    pages,
    overview: {
      totalClients: clients.length,
      activeClients,
      suspendedClients,
      deletedClients,
      newUsersToday,
      newUsersThisMonth,
      freePlanUsers,
      paidPlanUsers,
      activeSubscriptions,
      expiredSubscriptions,
      totalConnectedPages: pages.filter((p) => p.connectionStatus === 'Connected').length,
      totalAIReplies,
      totalAIConversations,
      totalGroqRequests,
      totalGroqTokens,
      totalCreditsSold,
      totalCreditsConsumed,
      totalCreditsRemaining,
      totalBonusCreditsGranted,
      totalManualCreditsAdded,
      totalPaymentTransactions: allPayments.length,
      totalVerifiedRevenue: revenue.totalVerifiedRevenue,
      dailyRevenue: revenue.dailyRevenue,
      weeklyRevenue: revenue.weeklyRevenue,
      monthlyRevenue: revenue.monthlyRevenue,
      yearlyRevenue: revenue.yearlyRevenue,
      pendingPayments: revenue.pendingCount,
      approvedPayments: revenue.completedCount,
      rejectedPayments: revenue.rejectedCount,
      failedPayments: revenue.failedCount,
      cancelledPayments: revenue.cancelledCount,
      gatewayBreakdown: revenue.byGateway,
      packageBreakdown: revenue.byPackage,
      planBreakdown: revenue.byPlan,
      revenueSeries,
      clientGrowthSeries,
      creditUsageSeries,
      recentRegistrations: clients.slice(0, 8),
      recentTransactions: allPayments.slice(0, 8),
    },
  };
}
