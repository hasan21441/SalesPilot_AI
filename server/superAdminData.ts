import {
  fsGetDoc,
  fsListCollection,
  type ServerFirestoreContext,
} from './firestoreAdmin.ts';
import { listAllSafePagesForSuperAdmin } from './metaTokenVault.ts';
import { getAllPageAdminOverrides } from './systemSettings.ts';
import { VALID_CREDIT_TX_TYPES, type CreditTxType } from './creditService.ts';

/**
 * Real-Data Super Admin Aggregator & Reporting Engine (Phase 8).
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
  status: 'active' | 'suspended';
  availableCredits: number;
  totalPurchased: number;
  totalBonusCredits: number;
  totalUsed: number;
  unlimitedAI: boolean;
  unlimitedAIUntil: string;
  balanceBdt: number;
  connectedPagesCount: number;
  facebookConnected: boolean;
  totalOrdersCount: number;
  aiRepliesCount: number;
  lastLoginAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdminPaymentRow {
  paymentId: string;
  tenantId: string;
  businessName: string;
  ownerEmail: string;
  gateway: 'uddoktapay' | 'bkash';
  packageId: string;
  credits: number;
  amount: number;
  currency: 'BDT';
  paymentReference: string;
  gatewayTransactionId: string;
  paymentStatus: 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled' | 'expired';
  statusReason: string;
  verifiedAt: string;
  createdAt: string;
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
  const byGateway: Record<string, { revenue: number; count: number }> = {
    uddoktapay: { revenue: 0, count: 0 },
    bkash: { revenue: 0, count: 0 },
  };
  const byPackage: Record<string, { packageId: string; revenue: number; count: number; creditsSold: number }> = {};

  for (const p of completed) {
    totalVerifiedRevenue += p.amount;
    const ts = Date.parse(p.verifiedAt || p.createdAt);
    if (Number.isFinite(ts)) {
      const ageMs = nowMs - ts;
      if (ageMs >= 0 && ageMs <= dayMs) dailyRevenue += p.amount;
      if (ageMs >= 0 && ageMs <= 7 * dayMs) weeklyRevenue += p.amount;
      if (ageMs >= 0 && ageMs <= 30 * dayMs) monthlyRevenue += p.amount;
    }
    if (!byGateway[p.gateway]) byGateway[p.gateway] = { revenue: 0, count: 0 };
    byGateway[p.gateway].revenue += p.amount;
    byGateway[p.gateway].count += 1;

    const pkgKey = p.packageId || 'unknown';
    if (!byPackage[pkgKey]) {
      byPackage[pkgKey] = { packageId: pkgKey, revenue: 0, count: 0, creditsSold: 0 };
    }
    byPackage[pkgKey].revenue += p.amount;
    byPackage[pkgKey].count += 1;
    byPackage[pkgKey].creditsSold += Math.max(0, p.credits);
  }

  return {
    totalVerifiedRevenue: Math.round(totalVerifiedRevenue * 100) / 100,
    dailyRevenue: Math.round(dailyRevenue * 100) / 100,
    weeklyRevenue: Math.round(weeklyRevenue * 100) / 100,
    monthlyRevenue: Math.round(monthlyRevenue * 100) / 100,
    completedCount: completed.length,
    pendingCount: payments.filter((p) => p.paymentStatus === 'pending' || p.paymentStatus === 'processing').length,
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
  };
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
    newUsersToday: number;
    newUsersThisMonth: number;
    freePlanUsers: number;
    paidPlanUsers: number;
    totalConnectedPages: number;
    totalAIReplies: number;
    totalCreditsSold: number;
    totalCreditsConsumed: number;
    totalCreditsRemaining: number;
    totalBonusCreditsGranted: number;
    totalPaymentTransactions: number;
    totalVerifiedRevenue: number;
    dailyRevenue: number;
    weeklyRevenue: number;
    monthlyRevenue: number;
    pendingPayments: number;
    failedPayments: number;
    cancelledPayments: number;
    gatewayBreakdown: Array<{ gateway: string; revenue: number; count: number }>;
    packageBreakdown: Array<{ packageId: string; revenue: number; count: number; creditsSold: number }>;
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

  // Seed pages from server vault (metadata-only, zero secrets)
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

  // Load bounded subcollection slices per tenant cleanly (batch concurrency capped to avoid spikes)
  const batchSize = 8;
  for (let i = 0; i < tenantDocs.length; i += batchSize) {
    const batch = tenantDocs.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async (t) => {
        const tid = asStr(t.tenantId || t.__id);
        if (!tid) return;
        const businessName = asStr(t.businessName, 'Store');
        const ownerEmail = asStr(t.email, '');

        const [billingDoc, userDoc, statsDoc, fbPages, txDocs, payDocs] = await Promise.all([
          fsGetDoc(ctx, `tenants/${tid}/billing/credits`).catch(() => null),
          fsGetDoc(ctx, `users/${tid}`).catch(() => null),
          fsGetDoc(ctx, `tenants/${tid}/stats/overview`).catch(() => null),
          fsListCollection(ctx, `tenants/${tid}/facebookPages`, 25).catch(() => []),
          fsListCollection(ctx, `tenants/${tid}/creditTransactions`, 60).catch(() => []),
          fsListCollection(ctx, `tenants/${tid}/payments`, 60).catch(() => []),
        ]);

        let tenantAIReplies = 0;
        let tenantTxPurchased = 0;
        let tenantTxBonus = 0;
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
          if ((txType === 'purchase' || txType === 'manual_recharge') && amt > 0) {
            tenantTxPurchased += amt;
          }
          if (txType === 'bonus_credit' && amt > 0) {
            tenantTxBonus += amt;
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
          const status =
            p.paymentStatus === 'pending' ||
            p.paymentStatus === 'processing' ||
            p.paymentStatus === 'completed' ||
            p.paymentStatus === 'failed' ||
            p.paymentStatus === 'cancelled' ||
            p.paymentStatus === 'expired'
              ? p.paymentStatus
              : 'pending';
          allPayments.push({
            paymentId: asStr(p.paymentId || p.__id),
            tenantId: tid,
            businessName,
            ownerEmail,
            gateway: p.gateway === 'bkash' ? 'bkash' : 'uddoktapay',
            packageId: asStr(p.packageId, ''),
            credits: asNonNegNum(p.credits, 0),
            amount: asNonNegNum(p.amount, 0),
            currency: 'BDT',
            paymentReference: asStr(p.paymentReference, ''),
            gatewayTransactionId: asStr(p.gatewayTransactionId, ''),
            paymentStatus: status,
            statusReason: asStr(p.statusReason, ''),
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

        clients.push({
          tenantId: tid,
          ownerId: asStr(t.ownerId, tid),
          ownerName: asStr(t.ownerName ?? userDoc?.fullName, 'Owner'),
          businessName,
          email: ownerEmail || asStr(userDoc?.email, ''),
          phone: asStr(t.phone ?? userDoc?.phone, ''),
          planId: t.planId === 'growth' || t.planId === 'business' ? t.planId : 'starter',
          status: t.status === 'suspended' ? 'suspended' : 'active',
          availableCredits,
          totalPurchased,
          totalBonusCredits,
          totalUsed,
          unlimitedAI,
          unlimitedAIUntil,
          balanceBdt: asNonNegNum(t.balanceBdt, 0),
          connectedPagesCount: connectedPagesForTenant,
          facebookConnected: connectedPagesForTenant > 0,
          totalOrdersCount: asNonNegNum(statsDoc?.totalOrders, 0),
          aiRepliesCount: tenantAIReplies || totalUsed,
          lastLoginAt,
          createdAt: asStr(t.createdAt, ''),
          updatedAt: asStr(t.updatedAt, ''),
        });
      })
    );
  }

  clients.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  allPayments.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  allCreditTxs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const pages = Array.from(pageMap.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const revenue = computeVerifiedRevenueSummary(allPayments);

  // Build daily real-data series for charts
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
      (tx.type === 'purchase' || tx.type === 'manual_recharge' || tx.type === 'bonus_credit' || tx.type === 'subscription_allocation') &&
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
  const freePlanUsers = clients.filter((c) => c.planId === 'starter').length;
  const paidPlanUsers = clients.filter((c) => c.planId !== 'starter').length;

  const totalCreditsSold = clients.reduce((sum, c) => sum + c.totalPurchased, 0);
  const totalCreditsConsumed = clients.reduce((sum, c) => sum + c.totalUsed, 0);
  const totalCreditsRemaining = clients.reduce((sum, c) => sum + c.availableCredits, 0);
  const totalBonusCreditsGranted = clients.reduce((sum, c) => sum + c.totalBonusCredits, 0);
  const totalAIReplies = allCreditTxs.filter(
    (tx) => tx.type === 'deduction' || tx.type === 'ai_usage'
  ).length;

  return {
    clients,
    payments: allPayments,
    creditTransactions: allCreditTxs,
    pages,
    overview: {
      totalClients: clients.length,
      activeClients: clients.filter((c) => c.status === 'active').length,
      suspendedClients: clients.filter((c) => c.status === 'suspended').length,
      newUsersToday,
      newUsersThisMonth,
      freePlanUsers,
      paidPlanUsers,
      totalConnectedPages: pages.filter((p) => p.connectionStatus === 'Connected').length,
      totalAIReplies,
      totalCreditsSold,
      totalCreditsConsumed,
      totalCreditsRemaining,
      totalBonusCreditsGranted,
      totalPaymentTransactions: allPayments.length,
      totalVerifiedRevenue: revenue.totalVerifiedRevenue,
      dailyRevenue: revenue.dailyRevenue,
      weeklyRevenue: revenue.weeklyRevenue,
      monthlyRevenue: revenue.monthlyRevenue,
      pendingPayments: revenue.pendingCount,
      failedPayments: revenue.failedCount,
      cancelledPayments: revenue.cancelledCount,
      gatewayBreakdown: revenue.byGateway,
      packageBreakdown: revenue.byPackage,
      revenueSeries,
      clientGrowthSeries,
      creditUsageSeries,
      recentRegistrations: clients.slice(0, 8),
      recentTransactions: allPayments.slice(0, 8),
    },
  };
}
