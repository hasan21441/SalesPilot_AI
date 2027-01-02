import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import {
  ALL_ADMIN_ROLES,
  OPERATIONAL_ADMIN_ROLES,
  PRIMARY_SUPER_ADMIN_EMAIL,
  SUPER_ADMIN_ONLY_ROLES,
  getAllowedSuperAdminEmails,
  normalizeAdminRole,
  verifySuperAdminRequest,
  type AdminRole,
} from './superAdminAuth.ts';
import { listAuditLogs, recordAdminAuditLog } from './auditLogService.ts';
import {
  getPlatformSystemSettings,
  getPublicSystemStatusFromSettings,
  savePlatformSystemSettings,
  setPageAIDisabledByAdmin,
  type PlatformSystemSettings,
} from './systemSettings.ts';
import {
  buildCallerContext,
  deleteFirebaseAuthUser,
  fsDeleteDoc,
  fsGetDoc,
  fsListCollection,
  fsPatchDoc,
  fsTimestamp,
  getAdminContext,
  isAdminFirestoreConfigured,
  sanitizeDocId,
  type ServerFirestoreContext,
} from './firestoreAdmin.ts';
import {
  applyAdminCreditAction,
  approveManualPaymentAndCredit,
  completePaymentAndAddCredits,
  getTenantCreditBalance,
  isTenantUnlimitedAIActive,
  listTenantCreditTransactions,
  listTenantPayments,
  rejectManualPayment,
  setTenantUnlimitedAI,
  updatePaymentMetadata,
  type AdminCreditActionMode,
} from './creditService.ts';
import {
  getManualBillingConfig,
  saveManualBillingConfig,
  type ManualBillingConfig,
} from './billingConfigService.ts';
import {
  getAllSubscriptionPlans,
  listTenantSubscriptionHistory,
  saveSubscriptionPlans,
  updateTenantSubscription,
  type SubscriptionBillingCycle,
  type SubscriptionPlanConfig,
} from './subscriptionService.ts';
import {
  getCreditPricingSettings,
  saveCreditPricingSettings,
} from './creditPricing.ts';
import { resolveTrustedTenantId, verifyFirebaseBearerToken } from './firebaseAuth.ts';
import {
  getAllServerCreditPackages,
  saveServerCreditPackages,
  type ServerCreditPackage,
} from './creditPackages.ts';
import {
  clearBkashTokenCache,
  executeAndVerifyBkashPayment,
  getPaymentGatewayReadiness,
  probePaymentGatewayConnection,
  verifyUddoktaPayInvoice,
} from './paymentGateways.ts';
import {
  buildAdminNotifications,
  computeVerifiedRevenueSummary,
  loadSuperAdminSnapshot,
} from './superAdminData.ts';
import { buildCreditTransactionsCsv, buildRevenuePaymentsCsv } from '../src/utils/csvExport.ts';
import {
  clearAIProviderSettingsCache,
  getAIProviderSettings,
  getSafeAIProviderStatus,
  saveAIProviderSettings,
} from './aiProviderConfig.ts';
import { listAIUsageSummary } from './aiUsageService.ts';
import {
  PLATFORM_CREDENTIAL_SPECS,
  getPlatformCredential,
  getSafePlatformCredentialsStatus,
  hydratePlatformSecretsFromFirestore,
  savePlatformCredentials,
  type PlatformCredentialKey,
} from './platformSecretsVault.ts';
import { testGroqConnection } from './groqService.ts';
import { testOpenAIConnection } from './openaiService.ts';
import { getMetaConfigStatus } from './metaOAuth.ts';
import { getMessengerWebhookReadiness } from './messengerWebhook.ts';
import { revokeAllFacebookTokensForTenant } from './metaTokenVault.ts';
import { revokeAllInstagramTokensForTenant } from './instagramVault.ts';
import { listSupportRequests, updateSupportRequestStatus } from './saasAssistantService.ts';

/**
 * Registers all Phase 8 Super Admin & Public System Status API routes.
 *
 * Every `/api/super-admin/*` route enforces `verifySuperAdminRequest(req)` on the server,
 * checks rate limits, never exposes secrets or Page Access Tokens, and writes immutable
 * audit log entries for all administrative mutations.
 */

const rateBuckets =
  ((globalThis as unknown as { __spAdminRate?: Map<string, { count: number; resetAt: number }> })
    .__spAdminRate ??= new Map());

function checkAdminRate(key: string, maxRequests = 60, windowMs = 60_000): boolean {
  const now = Date.now();
  if (rateBuckets.size > 4000) {
    for (const [k, v] of rateBuckets.entries()) {
      if (v.resetAt <= now) rateBuckets.delete(k);
    }
  }
  const existing = rateBuckets.get(key);
  if (!existing || existing.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (existing.count >= maxRequests) return false;
  existing.count += 1;
  return true;
}

function safeStr(v: unknown, max = 300): string {
  if (typeof v !== 'string') return '';
  return v.trim().slice(0, max);
}

async function resolveDataContext(rawToken: string): Promise<{
  ctx: ServerFirestoreContext;
  usingAdminSdk: boolean;
}> {
  const adminCtx = await getAdminContext().catch(() => null);
  if (adminCtx) return { ctx: adminCtx, usingAdminSdk: true };
  return { ctx: buildCallerContext(rawToken), usingAdminSdk: false };
}

export function registerSuperAdminRoutes(app: Express): void {
  // Public safe platform status (brand, support contact, maintenance & registration availability — ZERO secrets)
  app.get('/api/system/status', async (_req: Request, res: Response) => {
    try {
      const adminCtx = await getAdminContext().catch(() => null);
      const settings = await getPlatformSystemSettings(adminCtx);
      res.setHeader('Cache-Control', 'no-store');
      res.json(getPublicSystemStatusFromSettings(settings));
    } catch {
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        brandName: 'SalesPilot AI',
        supportEmail: 'support@salespilot.ai',
        supportPhone: '',
        maintenanceMode: false,
        maintenanceMessageBn: '',
        registrationsOpen: true,
        globalAIEnabled: true,
      });
    }
  });

  // Verify Super Admin session and optionally log admin login
  app.get('/api/super-admin/me', async (req: Request, res: Response) => {
    try {
      const auth = await verifySuperAdminRequest(req);
      if (!auth.ok) {
        res.setHeader('Cache-Control', 'no-store');
        res.status(auth.status).json({ error: auth.error });
        return;
      }

      if (req.query['recordLogin'] === '1') {
        try {
          await recordAdminAuditLog({
            adminId: auth.uid,
            adminEmail: auth.email,
            action: 'admin_login',
            targetType: 'admin',
            targetId: auth.uid,
            reason: `Super Admin portal access (${auth.authMethod})`,
            metadata: { authMethod: auth.authMethod },
          });
        } catch (logErr) {
          console.error(
            JSON.stringify({
              scope: 'super_admin_me_audit',
              error: logErr instanceof Error ? logErr.message.slice(0, 160) : 'audit_failed',
            })
          );
        }
      }

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        uid: auth.uid,
        email: auth.email,
        role: auth.role,
        authMethod: auth.authMethod,
        adminSdkConfigured: isAdminFirestoreConfigured(),
        primaryAdminEmail: PRIMARY_SUPER_ADMIN_EMAIL,
      });
    } catch (err) {
      console.error(
        JSON.stringify({
          scope: 'super_admin_me',
          error: err instanceof Error ? err.message.slice(0, 200) : 'unknown_error',
        })
      );
      res.setHeader('Cache-Control', 'no-store');
      res.status(500).json({
        error: 'অ্যাডমিন সেশন যাচাই করার সময় সার্ভার ত্রুটি হয়েছে। আবার চেষ্টা করুন।',
      });
    }
  });

  // Overview Dashboard (100% real Firestore data)
  app.get('/api/super-admin/overview', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    if (!checkAdminRate(`sa_ov:${auth.uid}`, 40)) {
      res.status(429).json({ error: 'অনুরোধের সীমা অতিক্রম হয়েছে। একটু পর আবার চেষ্টা করুন।' });
      return;
    }
    try {
      const { ctx, usingAdminSdk } = await resolveDataContext(auth.rawToken);
      const snapshot = await loadSuperAdminSnapshot(ctx);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        usingAdminSdk,
        overview: snapshot.overview,
      });
    } catch (err) {
      res.status(500).json({
        error: 'ড্যাশবোর্ডের প্রকৃত তথ্য লোড করতে সমস্যা হয়েছে।',
        detail: err instanceof Error ? err.message.slice(0, 120) : '',
      });
    }
  });

  // Clients List (Super Admin + canonical /api/admin/users with search/filter/sort/pagination)
  const handleListClients = async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    try {
      const { ctx, usingAdminSdk } = await resolveDataContext(auth.rawToken);
      const snapshot = await loadSuperAdminSnapshot(ctx);

      const search = safeStr(req.query['search'], 120).toLowerCase();
      const planFilter = safeStr(req.query['plan'], 24);
      const statusFilter = safeStr(req.query['status'], 24);
      const sort = safeStr(req.query['sort'], 24) || 'newest';
      const pageRaw = Math.trunc(Number(req.query['page']));
      const limitRaw = Math.trunc(Number(req.query['limit']));
      const hasPagination = Number.isFinite(pageRaw) && pageRaw > 0 && Number.isFinite(limitRaw) && limitRaw > 0;

      let filtered = snapshot.clients.filter((c) => {
        if (planFilter && planFilter !== 'all' && c.planId !== planFilter && c.subscriptionPlanId !== planFilter) return false;
        if (statusFilter && statusFilter !== 'all') {
          if (statusFilter === 'expired') {
            if (c.subscriptionStatus !== 'expired') return false;
          } else if (c.status !== statusFilter) {
            return false;
          }
        }
        if (search) {
          const hit =
            c.businessName.toLowerCase().includes(search) ||
            c.ownerName.toLowerCase().includes(search) ||
            c.email.toLowerCase().includes(search) ||
            c.phone.toLowerCase().includes(search) ||
            c.tenantId.toLowerCase().includes(search);
          if (!hit) return false;
        }
        return true;
      });

      if (sort === 'oldest') {
        filtered = [...filtered].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      } else if (sort === 'credits_high') {
        filtered = [...filtered].sort((a, b) => b.availableCredits - a.availableCredits);
      } else if (sort === 'credits_low') {
        filtered = [...filtered].sort((a, b) => a.availableCredits - b.availableCredits);
      } else {
        filtered = [...filtered].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      }

      const total = filtered.length;
      const page = hasPagination ? pageRaw : 1;
      const limit = hasPagination ? Math.min(100, Math.max(1, limitRaw)) : total || 1;
      const paged = hasPagination ? filtered.slice((page - 1) * limit, page * limit) : filtered;

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        usingAdminSdk,
        clients: paged,
        users: paged,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / Math.max(1, limit))),
        },
        kpis: {
          totalClients: snapshot.overview.totalClients,
          activeClients: snapshot.overview.activeClients,
          suspendedClients: snapshot.overview.suspendedClients,
          deletedClients: snapshot.overview.deletedClients,
          newUsersToday: snapshot.overview.newUsersToday,
          newUsersThisMonth: snapshot.overview.newUsersThisMonth,
          freePlanUsers: snapshot.overview.freePlanUsers,
          paidPlanUsers: snapshot.overview.paidPlanUsers,
        },
      });
    } catch {
      res.status(500).json({ error: 'ক্লায়েন্ট তালিকা লোড করা যায়নি।' });
    }
  };
  app.get('/api/super-admin/clients', handleListClients);
  app.get('/api/admin/users', handleListClients);

  // Individual Client Details (Super Admin + canonical /api/admin/users/:userId)
  const handleGetClientDetail = async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const tid = sanitizeDocId(safeStr(req.params.tenantId || req.params.userId, 128));
    if (!tid) {
      res.status(400).json({ error: 'অবৈধ Tenant ID।' });
      return;
    }
    try {
      const { ctx, usingAdminSdk } = await resolveDataContext(auth.rawToken);
      const tenantDoc = await fsGetDoc(ctx, `tenants/${tid}`);
      if (!tenantDoc) {
        res.status(404).json({ error: 'এই Tenant ID-এর কোনো ক্লায়েন্ট পাওয়া যায়নি।' });
        return;
      }

      const [
        userDoc,
        credits,
        creditTransactions,
        payments,
        fbPages,
        statsDoc,
        orderDocs,
        aiUsageSummary,
        subscriptions,
        convDocs,
        auditData,
      ] = await Promise.all([
        fsGetDoc(ctx, `users/${tid}`).catch(() => null),
        getTenantCreditBalance(ctx, tid),
        listTenantCreditTransactions(ctx, tid, 150),
        listTenantPayments(ctx, tid, 150),
        fsListCollection(ctx, `tenants/${tid}/facebookPages`, 50).catch(() => []),
        fsGetDoc(ctx, `tenants/${tid}/stats/overview`).catch(() => null),
        fsListCollection(ctx, `tenants/${tid}/orders`, 100).catch(() => []),
        listAIUsageSummary(ctx, { tenantId: tid, maxRecords: 80 }).catch(() => null),
        listTenantSubscriptionHistory(ctx, tid, 40).catch(() => []),
        fsListCollection(ctx, `tenants/${tid}/conversations`, 50).catch(() => []),
        listAuditLogs(ctx, { search: tid, maxItems: 60 }).catch(() => ({ logs: [] })),
      ]);

      // Strip any secret references from page metadata defensively
      const safePages = fbPages.map((p) => ({
        pageId: String(p.pageId || p.__id || ''),
        pageName: String(p.pageName || ''),
        pagePicture: String(p.pagePicture || ''),
        pageCategory: String(p.pageCategory || ''),
        connectionStatus: String(p.connectionStatus || ''),
        aiAgentEnabled: Boolean(p.aiAgentEnabled),
        lastTokenValidationAt: String(p.lastTokenValidationAt || ''),
        connectedAt: String(p.connectedAt || ''),
      }));

      const safeOrders = [...orderDocs]
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
        .slice(0, 60)
        .map((o) => ({
          orderId: String(o.orderId || o.__id || ''),
          orderNumber: String(o.orderNumber || o.__id || ''),
          customerName: String(o.customerName || ''),
          phone: String(o.phone || o.customerPhone || ''),
          productSummary: String(o.productSummary || ''),
          quantity: Number(o.quantity) || 1,
          totalAmount: Number(o.totalAmount) || 0,
          status: String(o.status || 'Pending'),
          channel: String(o.channel || 'facebook'),
          createdAt: String(o.createdAt || ''),
        }));

      const safeConversations = [...convDocs]
        .sort((a, b) => String(b.lastMessageAt || '').localeCompare(String(a.lastMessageAt || '')))
        .slice(0, 40)
        .map((cv) => ({
          conversationId: String(cv.conversationId || cv.__id || ''),
          pageId: String(cv.pageId || ''),
          channel: String(cv.channel || 'facebook'),
          customerName: String(cv.customerName || 'Customer'),
          lastMessageText: String(cv.lastMessageText || '').slice(0, 160),
          lastMessageSender: String(cv.lastMessageSender || 'customer'),
          aiEnabled: Boolean(cv.aiEnabled),
          pauseReason: String(cv.pauseReason || ''),
          lastMessageAt: String(cv.lastMessageAt || ''),
        }));

      const userLogs = auditData.logs.filter(
        (l) => l.targetId === tid || String(l.metadata?.tenantId || '') === tid
      );

      const lastLoginAt = String(userDoc?.lastLoginAt || tenantDoc.lastLoginAt || '');
      const rawStatus = String(tenantDoc.status || userDoc?.status || 'active');
      const clientStatus =
        rawStatus === 'deleted' ? 'deleted' : rawStatus === 'suspended' ? 'suspended' : 'active';
      const subPlanId = String(
        tenantDoc.subscriptionPlanId || tenantDoc.planId || tenantDoc.subscriptionPlan || 'starter'
      );
      const subExpiresAt = String(tenantDoc.subscriptionExpiresAt || tenantDoc.subscriptionExpiry || '');

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        usingAdminSdk,
        client: {
          tenantId: tid,
          ownerId: String(tenantDoc.ownerId || tid),
          ownerName: String(tenantDoc.ownerName || userDoc?.fullName || 'Owner'),
          businessName: String(tenantDoc.businessName || userDoc?.businessName || 'Store'),
          email: String(tenantDoc.email || userDoc?.email || ''),
          phone: String(tenantDoc.phone || userDoc?.phone || ''),
          planId:
            tenantDoc.planId === 'growth' || tenantDoc.planId === 'business'
              ? tenantDoc.planId
              : 'starter',
          subscriptionPlanId: subPlanId,
          subscriptionPlanName: String(tenantDoc.subscriptionPlanName || subPlanId),
          subscriptionStatus: String(tenantDoc.subscriptionStatus || 'active'),
          subscriptionBillingCycle: tenantDoc.subscriptionBillingCycle === 'yearly' ? 'yearly' : 'monthly',
          subscriptionStartedAt: String(tenantDoc.subscriptionStartedAt || tenantDoc.createdAt || ''),
          subscriptionExpiresAt: subExpiresAt,
          maxFacebookPages: Math.max(1, Number(tenantDoc.maxFacebookPages) || 2),
          aiMonthlyLimit: Math.max(0, Number(tenantDoc.aiMonthlyLimit) || 0),
          status: clientStatus,
          deletedAt: String(tenantDoc.deletedAt || ''),
          adminNote: String(tenantDoc.adminNote || ''),
          balanceBdt: Number(tenantDoc.balanceBdt) || 0,
          unlimitedAI: credits.unlimitedAI,
          unlimitedAIUntil: credits.unlimitedAIUntil,
          unlimitedAIActive: isTenantUnlimitedAIActive(credits),
          lastLoginAt,
          createdAt: String(tenantDoc.createdAt || ''),
          updatedAt: String(tenantDoc.updatedAt || ''),
        },
        credits: {
          ...credits,
          unlimitedAIActive: isTenantUnlimitedAIActive(credits),
        },
        creditTransactions,
        payments,
        subscriptions,
        pages: safePages,
        orders: safeOrders,
        conversations: safeConversations,
        auditLogs: userLogs,
        orderStats: {
          totalOrders: Number(statsDoc?.totalOrders ?? orderDocs.length) || 0,
          delivered: orderDocs.filter((o) => String(o.status || '').toLowerCase() === 'delivered').length,
          cancelled: orderDocs.filter((o) => String(o.status || '').toLowerCase() === 'cancelled').length,
        },
        aiUsage: {
          totalRepliesDeducted: creditTransactions.filter(
            (t) => t.type === 'deduction' || t.type === 'ai_usage'
          ).length,
          totalTokens: aiUsageSummary?.totals.totalTokens || 0,
          records: aiUsageSummary?.records || [],
        },
      });
    } catch {
      res.status(500).json({ error: 'ক্লায়েন্ট বিস্তারিত তথ্য লোড করা যায়নি।' });
    }
  };
  app.get('/api/super-admin/clients/:tenantId', handleGetClientDetail);
  app.get('/api/admin/users/:userId', handleGetClientDetail);

  // Edit User Profile Info (Admin / Super Admin)
  app.patch('/api/super-admin/clients/:tenantId', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req, OPERATIONAL_ADMIN_ROLES);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const tid = sanitizeDocId(safeStr(req.params.tenantId, 128));
    const reason = safeStr(req.body?.reason, 240) || 'Admin updated user profile information';
    if (!tid) {
      res.status(400).json({ error: 'অবৈধ Tenant ID।' });
      return;
    }
    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const existing = await fsGetDoc(ctx, `tenants/${tid}`);
      if (!existing) {
        res.status(404).json({ error: 'ক্লায়েন্ট পাওয়া যায়নি।' });
        return;
      }

      const ownerName = safeStr(req.body?.ownerName, 120);
      const businessName = safeStr(req.body?.businessName, 160);
      const phone = safeStr(req.body?.phone, 32);
      const adminNote = safeStr(req.body?.adminNote, 400);
      const nowIso = new Date().toISOString();

      const tenantPatch: Record<string, unknown> = { updatedAt: fsTimestamp(nowIso) };
      const tenantMask = ['updatedAt'];
      const userPatch: Record<string, unknown> = { updatedAt: fsTimestamp(nowIso) };
      const userMask = ['updatedAt'];

      if (ownerName) {
        tenantPatch.ownerName = ownerName;
        tenantMask.push('ownerName');
        userPatch.fullName = ownerName;
        userMask.push('fullName');
      }
      if (businessName) {
        tenantPatch.businessName = businessName;
        tenantMask.push('businessName');
        userPatch.businessName = businessName;
        userMask.push('businessName');
      }
      if (typeof req.body?.phone === 'string') {
        tenantPatch.phone = phone;
        tenantMask.push('phone');
        userPatch.phone = phone;
        userMask.push('phone');
      }
      if (typeof req.body?.adminNote === 'string') {
        tenantPatch.adminNote = adminNote;
        tenantMask.push('adminNote');
      }

      await fsPatchDoc(ctx, `tenants/${tid}`, tenantPatch, tenantMask);
      if (userMask.length > 1) {
        await fsPatchDoc(ctx, `users/${tid}`, userPatch, userMask).catch(() => {});
      }

      await recordAdminAuditLog(
        {
          adminId: auth.uid,
          adminEmail: auth.email,
          action: 'client_edited',
          targetType: 'client',
          targetId: tid,
          previousValue: {
            ownerName: String(existing.ownerName || ''),
            businessName: String(existing.businessName || ''),
            phone: String(existing.phone || ''),
          },
          newValue: {
            ownerName: ownerName || String(existing.ownerName || ''),
            businessName: businessName || String(existing.businessName || ''),
            phone: typeof req.body?.phone === 'string' ? phone : String(existing.phone || ''),
          },
          reason,
        },
        ctx
      );

      res.json({ ok: true, tenantId: tid });
    } catch {
      res.status(500).json({ error: 'ইউজার তথ্য আপডেট করা যায়নি।' });
    }
  });

  // Change Client Subscription Plan (Super Admin / Admin)
  const handleUpdateClientPlan = async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req, OPERATIONAL_ADMIN_ROLES);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const tid = sanitizeDocId(safeStr(req.params.tenantId || req.params.userId, 128));
    const rawPlan = safeStr(req.body?.planId || req.body?.subscriptionPlan, 24).toLowerCase();
    const nextPlan: 'starter' | 'growth' | 'business' | null =
      rawPlan === 'starter' || rawPlan === 'free'
        ? 'starter'
        : rawPlan === 'growth'
        ? 'growth'
        : rawPlan === 'business'
        ? 'business'
        : null;
    const reason = safeStr(req.body?.reason, 240);
    const allocateCredits = Math.max(0, Math.min(500_000, Math.trunc(Number(req.body?.allocateCredits) || 0)));

    if (!tid || !nextPlan) {
      res.status(400).json({ error: 'সঠিক Tenant ID ও প্ল্যান (starter/growth/business) নির্বাচন করুন।' });
      return;
    }
    if (!reason || reason.length < 3) {
      res.status(400).json({ error: 'প্ল্যান পরিবর্তনের কারণ লেখা বাধ্যতামূলক।' });
      return;
    }

    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const subRes = await updateTenantSubscription(ctx, {
        tenantId: tid,
        planId: nextPlan,
        billingCycle: req.body?.billingCycle === 'yearly' ? 'yearly' : 'monthly',
        action: 'assign',
        allocateCredits,
        adminId: auth.uid,
        adminEmail: auth.email,
        reason,
      });

      if (!subRes.ok) {
        res.status(404).json({ error: subRes.error || 'ক্লায়েন্ট পাওয়া যায়নি।' });
        return;
      }

      await recordAdminAuditLog(
        {
          adminId: auth.uid,
          adminEmail: auth.email,
          action: 'client_plan_changed',
          targetType: 'subscription',
          targetId: tid,
          previousValue: { planId: subRes.previousPlanId },
          newValue: { planId: nextPlan, allocateCredits, subscriptionId: subRes.record?.subscriptionId },
          reason,
        },
        ctx
      );

      res.json({ ok: true, tenantId: tid, planId: nextPlan, subscription: subRes.record, allocationResult: subRes.creditResult });
    } catch {
      res.status(500).json({ error: 'প্ল্যান আপডেট করা যায়নি।' });
    }
  };
  app.post('/api/super-admin/clients/:tenantId/plan', handleUpdateClientPlan);
  app.post('/api/admin/users/:userId/plan', handleUpdateClientPlan);

  // Full Subscription Action Endpoint (Assign, Upgrade, Downgrade, Extend, Cancel, Activate)
  app.post('/api/super-admin/clients/:tenantId/subscription', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req, OPERATIONAL_ADMIN_ROLES);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const tid = sanitizeDocId(safeStr(req.params.tenantId, 128));
    const rawAction = safeStr(req.body?.action, 24).toLowerCase();
    const action =
      rawAction === 'upgrade' ||
      rawAction === 'downgrade' ||
      rawAction === 'extend' ||
      rawAction === 'cancel' ||
      rawAction === 'activate'
        ? rawAction
        : 'assign';
    const planId = safeStr(req.body?.planId, 40).toLowerCase() || 'starter';
    const billingCycle: SubscriptionBillingCycle = req.body?.billingCycle === 'yearly' ? 'yearly' : 'monthly';
    const durationDays = Number(req.body?.durationDays) || undefined;
    const allocateCredits = Math.max(0, Math.min(500_000, Math.trunc(Number(req.body?.allocateCredits) || 0)));
    const customExpiresAt = safeStr(req.body?.customExpiresAt, 64) || undefined;
    const reason = safeStr(req.body?.reason, 240);

    if (!tid || !reason || reason.length < 3) {
      res.status(400).json({ error: 'Tenant ID এবং পরিবর্তনের সুস্পষ্ট কারণ (কমপক্ষে ৩ অক্ষর) প্রয়োজন।' });
      return;
    }

    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const outcome = await updateTenantSubscription(ctx, {
        tenantId: tid,
        planId,
        billingCycle,
        action,
        durationDays,
        allocateCredits,
        customExpiresAt,
        adminId: auth.uid,
        adminEmail: auth.email,
        reason,
      });

      if (!outcome.ok) {
        res.status(404).json({ error: outcome.error || 'ক্লায়েন্ট পাওয়া যায়নি।' });
        return;
      }

      await recordAdminAuditLog(
        {
          adminId: auth.uid,
          adminEmail: auth.email,
          action: 'client_subscription_updated',
          targetType: 'subscription',
          targetId: tid,
          previousValue: { planId: outcome.previousPlanId, status: outcome.previousStatus },
          newValue: {
            action,
            planId: outcome.record?.planId,
            status: outcome.record?.status,
            expiresAt: outcome.record?.expiresAt,
            allocateCredits,
          },
          reason,
        },
        ctx
      );

      res.json({ ok: true, subscription: outcome.record, creditResult: outcome.creditResult });
    } catch {
      res.status(500).json({ error: 'সাবস্ক্রিপশন আপডেট করা যায়নি।' });
    }
  });

  // Activate / Suspend / Reactivate Client
  app.post('/api/super-admin/clients/:tenantId/status', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req, OPERATIONAL_ADMIN_ROLES);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const tid = sanitizeDocId(safeStr(req.params.tenantId, 128));
    const nextStatus = req.body?.status === 'suspended' ? 'suspended' : req.body?.status === 'active' ? 'active' : null;
    const reason = safeStr(req.body?.reason, 240);
    if (!tid || !nextStatus) {
      res.status(400).json({ error: 'সঠিক Tenant ID ও স্ট্যাটাস (active/suspended) দিন।' });
      return;
    }
    if (!reason || reason.length < 3) {
      res.status(400).json({ error: 'স্ট্যাটাস পরিবর্তনের কারণ লেখা বাধ্যতামূলক।' });
      return;
    }

    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const existing = await fsGetDoc(ctx, `tenants/${tid}`);
      if (!existing) {
        res.status(404).json({ error: 'ক্লায়েন্ট পাওয়া যায়নি।' });
        return;
      }
      if (String(existing.email || '').toLowerCase() === PRIMARY_SUPER_ADMIN_EMAIL.toLowerCase()) {
        res.status(403).json({ error: 'প্রাইমারি Super Admin অ্যাকাউন্ট স্থগিত করা যাবে না।' });
        return;
      }
      const prevStatus = String(existing.status || 'active');
      const nowIso = new Date().toISOString();

      await fsPatchDoc(
        ctx,
        `tenants/${tid}`,
        { status: nextStatus, updatedAt: fsTimestamp(nowIso) },
        ['status', 'updatedAt']
      );
      await fsPatchDoc(
        ctx,
        `users/${tid}`,
        { status: nextStatus, updatedAt: fsTimestamp(nowIso) },
        ['status', 'updatedAt']
      ).catch(() => {});

      const action =
        nextStatus === 'suspended'
          ? 'client_suspended'
          : prevStatus === 'suspended'
          ? 'client_reactivated'
          : 'client_activated';

      await recordAdminAuditLog(
        {
          adminId: auth.uid,
          adminEmail: auth.email,
          action,
          targetType: 'client',
          targetId: tid,
          previousValue: { status: prevStatus },
          newValue: { status: nextStatus },
          reason,
          metadata: { businessName: String(existing.businessName || '') },
        },
        ctx
      );

      res.json({ ok: true, tenantId: tid, status: nextStatus });
    } catch {
      res.status(500).json({ error: 'ক্লায়েন্ট স্ট্যাটাস আপডেট করা যায়নি।' });
    }
  });

  // Soft Delete Client (disable access, preserve billing & audit logs, allow recovery)
  app.post('/api/super-admin/clients/:tenantId/soft-delete', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req, OPERATIONAL_ADMIN_ROLES);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const tid = sanitizeDocId(safeStr(req.params.tenantId, 128));
    const reason = safeStr(req.body?.reason, 240);
    if (!tid || reason.length < 3) {
      res.status(400).json({ error: 'Tenant ID ও Soft Delete-এর কারণ লেখা বাধ্যতামূলক।' });
      return;
    }

    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const existing = await fsGetDoc(ctx, `tenants/${tid}`);
      if (!existing) {
        res.status(404).json({ error: 'ক্লায়েন্ট পাওয়া যায়নি।' });
        return;
      }
      const targetEmail = String(existing.email || '').toLowerCase();
      if (targetEmail === PRIMARY_SUPER_ADMIN_EMAIL.toLowerCase() || tid === auth.uid) {
        res.status(403).json({ error: 'প্রাইমারি Super Admin বা নিজের অ্যাকাউন্ট মুছে ফেলা যাবে না।' });
        return;
      }
      const adminRecord = await fsGetDoc(ctx, `admins/${tid}`).catch(() => null);
      if (adminRecord && normalizeAdminRole(adminRecord.role, 'super_admin') === 'super_admin') {
        res.status(403).json({ error: 'Super Admin অ্যাকাউন্ট Soft Delete করা যাবে না।' });
        return;
      }

      const nowIso = new Date().toISOString();
      await fsPatchDoc(
        ctx,
        `tenants/${tid}`,
        {
          status: 'deleted',
          deletedAt: nowIso,
          deletedBy: auth.email,
          deleteReason: reason,
          updatedAt: fsTimestamp(nowIso),
        },
        ['status', 'deletedAt', 'deletedBy', 'deleteReason', 'updatedAt']
      );
      await fsPatchDoc(
        ctx,
        `users/${tid}`,
        { status: 'deleted', deletedAt: nowIso, updatedAt: fsTimestamp(nowIso) },
        ['status', 'deletedAt', 'updatedAt']
      ).catch(() => {});

      await recordAdminAuditLog(
        {
          adminId: auth.uid,
          adminEmail: auth.email,
          action: 'client_soft_deleted',
          targetType: 'client',
          targetId: tid,
          previousValue: { status: String(existing.status || 'active') },
          newValue: { status: 'deleted', deletedAt: nowIso },
          reason,
          metadata: { businessName: String(existing.businessName || ''), email: targetEmail },
        },
        ctx
      );

      res.json({ ok: true, tenantId: tid, status: 'deleted', deletedAt: nowIso });
    } catch {
      res.status(500).json({ error: 'অ্যাকাউন্ট Soft Delete করা যায়নি।' });
    }
  });

  // Recover Soft-Deleted Client
  app.post('/api/super-admin/clients/:tenantId/recover', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req, OPERATIONAL_ADMIN_ROLES);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const tid = sanitizeDocId(safeStr(req.params.tenantId, 128));
    const reason = safeStr(req.body?.reason, 240) || 'Recovered soft-deleted user account';
    if (!tid) {
      res.status(400).json({ error: 'অবৈধ Tenant ID।' });
      return;
    }
    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const existing = await fsGetDoc(ctx, `tenants/${tid}`);
      if (!existing) {
        res.status(404).json({ error: 'ক্লায়েন্ট পাওয়া যায়নি।' });
        return;
      }
      if (existing.permanentlyDeleted === true) {
        res.status(409).json({ error: 'স্থায়ীভাবে মুছে ফেলা অ্যাকাউন্ট পুনরুদ্ধার করা সম্ভব নয়।' });
        return;
      }
      const nowIso = new Date().toISOString();
      await fsPatchDoc(
        ctx,
        `tenants/${tid}`,
        { status: 'active', deletedAt: '', deletedBy: '', deleteReason: '', updatedAt: fsTimestamp(nowIso) },
        ['status', 'deletedAt', 'deletedBy', 'deleteReason', 'updatedAt']
      );
      await fsPatchDoc(
        ctx,
        `users/${tid}`,
        { status: 'active', deletedAt: '', updatedAt: fsTimestamp(nowIso) },
        ['status', 'deletedAt', 'updatedAt']
      ).catch(() => {});

      await recordAdminAuditLog(
        {
          adminId: auth.uid,
          adminEmail: auth.email,
          action: 'client_recovered',
          targetType: 'client',
          targetId: tid,
          previousValue: { status: String(existing.status || 'deleted') },
          newValue: { status: 'active' },
          reason,
        },
        ctx
      );

      res.json({ ok: true, tenantId: tid, status: 'active' });
    } catch {
      res.status(500).json({ error: 'অ্যাকাউন্ট পুনরুদ্ধার করা যায়নি।' });
    }
  });

  // Permanent User Deletion (STRICTLY Super Admin Only!)
  app.delete('/api/super-admin/clients/:tenantId', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req, SUPER_ADMIN_ONLY_ROLES);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const tid = sanitizeDocId(safeStr(req.params.tenantId, 128));
    const reason = safeStr(req.body?.reason || req.query['reason'], 240);
    const confirmText = safeStr(req.body?.confirmText, 40);

    if (!tid || !reason || reason.length < 4) {
      res.status(400).json({ error: 'স্থায়ীভাবে মুছতে Tenant ID ও সুস্পষ্ট কারণ (কমপক্ষে ৪ অক্ষর) প্রয়োজন।' });
      return;
    }
    if (confirmText && confirmText !== 'DELETE') {
      res.status(400).json({ error: 'নিশ্চিত করতে "DELETE" টাইপ করুন।' });
      return;
    }

    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const existing = await fsGetDoc(ctx, `tenants/${tid}`);
      if (!existing) {
        res.status(404).json({ error: 'ক্লায়েন্ট পাওয়া যায়নি।' });
        return;
      }

      const targetEmail = String(existing.email || '').toLowerCase();
      if (targetEmail === PRIMARY_SUPER_ADMIN_EMAIL.toLowerCase() || tid === auth.uid) {
        res.status(403).json({ error: 'প্রাইমারি Super Admin বা নিজের অ্যাকাউন্ট স্থায়ীভাবে মুছে ফেলা নিষিদ্ধ।' });
        return;
      }
      const adminDoc = await fsGetDoc(ctx, `admins/${tid}`).catch(() => null);
      if (adminDoc && normalizeAdminRole(adminDoc.role, 'super_admin') === 'super_admin') {
        res.status(403).json({ error: 'সক্রিয় Super Admin অ্যাকাউন্ট স্থায়ীভাবে মুছে ফেলা যাবে না।' });
        return;
      }

      // 1. Revoke all connected Facebook & Instagram credentials immediately
      const [revokedFbCount, revokedIgCount] = await Promise.all([
        revokeAllFacebookTokensForTenant(tid, ctx).catch(() => 0),
        revokeAllInstagramTokensForTenant(tid, ctx).catch(() => 0),
      ]);

      // 2. Delete Firebase Auth account if Service Account is configured
      const authDeleteRes = await deleteFirebaseAuthUser(tid);

      // 3. Clean personal subcollections (preserving billing & audit logs for financial compliance)
      const personalCols = ['products', 'faqs', 'leads', 'followUps', 'channels', 'commentAutomations'];
      await Promise.all(
        personalCols.map(async (col) => {
          const docs = await fsListCollection(ctx, `tenants/${tid}/${col}`, 100).catch(() => []);
          await Promise.all(
            docs.map((d) =>
              fsDeleteDoc(ctx, `tenants/${tid}/${col}/${sanitizeDocId(String(d.__id || ''))}`).catch(() => {})
            )
          );
        })
      );

      // 4. Anonymize PII & permanently disable access on tenants/{tid} & users/{tid}
      const nowIso = new Date().toISOString();
      await fsPatchDoc(
        ctx,
        `tenants/${tid}`,
        {
          ownerName: 'Deleted User',
          businessName: `Deleted Account (${tid.slice(0, 6)})`,
          email: '',
          phone: '',
          status: 'deleted',
          permanentlyDeleted: true,
          deletedAt: nowIso,
          deletedBy: auth.email,
          deleteReason: reason,
          updatedAt: fsTimestamp(nowIso),
        },
        [
          'ownerName',
          'businessName',
          'email',
          'phone',
          'status',
          'permanentlyDeleted',
          'deletedAt',
          'deletedBy',
          'deleteReason',
          'updatedAt',
        ]
      );
      await fsPatchDoc(
        ctx,
        `users/${tid}`,
        {
          fullName: 'Deleted User',
          businessName: `Deleted Account (${tid.slice(0, 6)})`,
          email: '',
          phone: '',
          status: 'deleted',
          permanentlyDeleted: true,
          deletedAt: nowIso,
          updatedAt: fsTimestamp(nowIso),
        },
        [
          'fullName',
          'businessName',
          'email',
          'phone',
          'status',
          'permanentlyDeleted',
          'deletedAt',
          'updatedAt',
        ]
      ).catch(() => {});

      await recordAdminAuditLog(
        {
          adminId: auth.uid,
          adminEmail: auth.email,
          action: 'client_permanently_deleted',
          targetType: 'client',
          targetId: tid,
          previousValue: {
            email: targetEmail,
            businessName: String(existing.businessName || ''),
            status: String(existing.status || 'active'),
          },
          newValue: {
            status: 'deleted',
            permanentlyDeleted: true,
            revokedFbCount,
            revokedIgCount,
            authAccountDeleted: authDeleteRes.deleted,
          },
          reason,
          metadata: {
            authDeleteReason: authDeleteRes.reason || '',
          },
        },
        ctx
      );

      res.json({
        ok: true,
        tenantId: tid,
        revokedFbCount,
        revokedIgCount,
        authAccountDeleted: authDeleteRes.deleted,
        authDeleteNote: authDeleteRes.deleted
          ? 'Firebase Auth অ্যাকাউন্টও মুছে ফেলা হয়েছে।'
          : `ড্যাশবোর্ড অ্যাক্সেস ও টোকেন স্থায়ীভাবে বাতিল হয়েছে (${authDeleteRes.reason || 'Admin SDK unconfigured'})।`,
      });
    } catch {
      res.status(500).json({ error: 'স্থায়ীভাবে অ্যাকাউন্ট মুছে ফেলা যায়নি।' });
    }
  });

  // Global Facebook Pages Monitoring (ZERO tokens exposed)
  app.get('/api/super-admin/pages', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    try {
      const { ctx, usingAdminSdk } = await resolveDataContext(auth.rawToken);
      const snapshot = await loadSuperAdminSnapshot(ctx);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, usingAdminSdk, pages: snapshot.pages });
    } catch {
      res.status(500).json({ error: 'Facebook পেজ তালিকা লোড করা যায়নি।' });
    }
  });

  // Emergency AI Kill-Switch per Page
  app.post('/api/super-admin/pages/:pageId/ai-toggle', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req, OPERATIONAL_ADMIN_ROLES);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const pageId = sanitizeDocId(safeStr(req.params.pageId, 128));
    const disableAI = Boolean(req.body?.disableAI);
    const reason = safeStr(req.body?.reason, 240) || (disableAI ? 'Disabled by Super Admin' : 'Re-enabled by Super Admin');
    if (!pageId) {
      res.status(400).json({ error: 'অবৈধ Page ID।' });
      return;
    }

    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const { entry, storage } = await setPageAIDisabledByAdmin(pageId, disableAI, reason, auth.email, ctx);
      await recordAdminAuditLog({
        adminId: auth.uid,
        adminEmail: auth.email,
        action: disableAI ? 'page_ai_disabled' : 'page_ai_enabled',
        targetType: 'page',
        targetId: pageId,
        previousValue: { aiDisabledByAdmin: !disableAI },
        newValue: { aiDisabledByAdmin: disableAI },
        reason,
        metadata: { storage },
      }, ctx);
      res.json({ ok: true, override: entry, storage });
    } catch {
      res.status(500).json({ error: 'পেজ AI স্ট্যাটাস পরিবর্তন করা যায়নি।' });
    }
  });

  // Global Credits Overview & Ledger (+ canonical /api/admin/credit-transactions)
  const handleGetCreditsOverview = async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    try {
      const { ctx, usingAdminSdk } = await resolveDataContext(auth.rawToken);
      const [snapshot, pricing] = await Promise.all([
        loadSuperAdminSnapshot(ctx),
        getCreditPricingSettings(ctx),
      ]);
      const unlimitedCount = snapshot.clients.filter((c) => isTenantUnlimitedAIActive(c)).length;

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        usingAdminSdk,
        summary: {
          totalCreditsSold: snapshot.overview.totalCreditsSold,
          totalCreditsConsumed: snapshot.overview.totalCreditsConsumed,
          totalCreditsRemaining: snapshot.overview.totalCreditsRemaining,
          totalBonusCreditsGranted: snapshot.overview.totalBonusCreditsGranted,
          unlimitedTenantsCount: unlimitedCount,
        },
        tenantBalances: snapshot.clients.map((c) => ({
          tenantId: c.tenantId,
          businessName: c.businessName,
          ownerName: c.ownerName,
          email: c.email,
          planId: c.planId,
          availableCredits: c.availableCredits,
          totalPurchased: c.totalPurchased,
          totalBonusCredits: c.totalBonusCredits,
          totalUsed: c.totalUsed,
          unlimitedAI: c.unlimitedAI,
          unlimitedAIUntil: c.unlimitedAIUntil,
          unlimitedAIActive: isTenantUnlimitedAIActive(c),
        })),
        transactions: snapshot.creditTransactions,
        pricing,
      });
    } catch {
      res.status(500).json({ error: 'ক্রেডিট লেজার লোড করা যায়নি।' });
    }
  };
  app.get('/api/super-admin/credits', handleGetCreditsOverview);
  app.get('/api/admin/credit-transactions', handleGetCreditsOverview);

  app.get('/api/admin/users/:userId/transactions', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const tid = sanitizeDocId(safeStr(req.params.userId, 128));
    if (!tid) {
      res.status(400).json({ error: 'অবৈধ User ID।' });
      return;
    }
    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const [credits, transactions] = await Promise.all([
        getTenantCreditBalance(ctx, tid),
        listTenantCreditTransactions(ctx, tid, 150),
      ]);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        tenantId: tid,
        credits: {
          ...credits,
          unlimitedAIActive: isTenantUnlimitedAIActive(credits),
        },
        transactions,
      });
    } catch {
      res.status(500).json({ error: 'ক্রেডিট ইতিহাস লোড করা যায়নি।' });
    }
  });

  // Manual Atomic Credit Adjustment & Unlimited AI Assignment (Works with Admin SDK OR Caller Token + Rules)
  const handleAdjustCredits = async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req, OPERATIONAL_ADMIN_ROLES);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    if (!checkAdminRate(`sa_cred:${auth.uid}`, 40)) {
      res.status(429).json({ error: 'অনেকগুলো ক্রেডিট পরিবর্তনের অনুরোধ পাঠানো হয়েছে। একটু অপেক্ষা করুন।' });
      return;
    }

    const tenantId = sanitizeDocId(safeStr(req.params.userId || req.body?.tenantId, 128));
    const rawMode = safeStr(req.body?.mode, 32).toLowerCase();
    const reason = safeStr(req.body?.reason, 240);
    const adminNote = safeStr(req.body?.adminNote, 300);

    if (!tenantId) {
      res.status(400).json({ error: 'সঠিক Tenant/User ID নির্বাচন করুন।' });
      return;
    }
    if (!reason || reason.length < 3) {
      res.status(400).json({ error: 'পরিবর্তনের সুস্পষ্ট কারণ (কমপক্ষে ৩ অক্ষর) লেখা বাধ্যতামূলক।' });
      return;
    }

    const { ctx } = await resolveDataContext(auth.rawToken);

    if (rawMode === 'unlimited_ai') {
      const enabled = Boolean(req.body?.unlimitedAI);
      const untilRaw = safeStr(req.body?.unlimitedAIUntil, 64);
      try {
        const result = await setTenantUnlimitedAI(ctx, {
          tenantId,
          unlimitedAI: enabled,
          unlimitedAIUntil: untilRaw,
          adminId: auth.uid,
          reason,
          adminNote,
        });
        if (!result.ok) {
          res.status(500).json({ error: result.message || 'Unlimited AI স্ট্যাটাস আপডেট হয়নি।' });
          return;
        }
        await recordAdminAuditLog(
          {
            adminId: auth.uid,
            adminEmail: auth.email,
            action: 'unlimited_ai_updated',
            targetType: 'credit',
            targetId: tenantId,
            newValue: { unlimitedAI: result.unlimitedAI, unlimitedAIUntil: result.unlimitedAIUntil },
            reason,
            metadata: adminNote ? { adminNote } : {},
          },
          ctx
        );
        res.json({ ok: true, result });
      } catch {
        res.status(500).json({ error: 'Unlimited AI স্ট্যাটাস আপডেট করা যায়নি।' });
      }
      return;
    }

    const validModes: AdminCreditActionMode[] = [
      'add',
      'deduct',
      'set',
      'bonus',
      'refund',
      'subscription_allocation',
    ];
    const mode: AdminCreditActionMode = validModes.includes(rawMode as AdminCreditActionMode)
      ? (rawMode as AdminCreditActionMode)
      : 'add';
    const rawAmount = Math.trunc(Number(req.body?.amount));
    const requestKey = safeStr(req.body?.idempotencyKey, 120);

    if (!Number.isFinite(rawAmount) || (mode === 'set' ? rawAmount < 0 : rawAmount < 1) || rawAmount > 1_000_000) {
      res.status(400).json({
        error:
          mode === 'set'
            ? '০ থেকে ১০,০০,০০০-এর মধ্যে সঠিক ব্যালেন্স দিন।'
            : '১ থেকে ১০,০০,০০০-এর মধ্যে সঠিক ক্রেডিট সংখ্যা দিন।',
      });
      return;
    }

    const idempotencyKey =
      requestKey && /^[a-zA-Z0-9_:-]{6,120}$/.test(requestKey)
        ? `admin_${requestKey}`
        : `admin_${auth.uid}_${tenantId}_${mode}_${rawAmount}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

    try {
      const result = await applyAdminCreditAction(ctx, {
        tenantId,
        mode,
        amount: rawAmount,
        reason,
        adminNote,
        adminId: auth.uid,
        idempotencyKey,
        referenceId: `admin:${auth.uid}`,
      });

      if (!result.ok) {
        const status = result.code === 'insufficient_credits' ? 409 : 500;
        res.status(status).json({
          error:
            result.code === 'insufficient_credits'
              ? 'পর্যাপ্ত ব্যালেন্স নেই — নেগেটিভ ব্যালেন্স অনুমোদিত নয়।'
              : result.message || 'ক্রেডিট ট্রানজ্যাকশন ব্যর্থ হয়েছে।',
          code: result.code,
        });
        return;
      }

      if (result.code !== 'duplicate') {
        const auditAction =
          mode === 'deduct'
            ? 'credits_deducted'
            : mode === 'refund'
            ? 'credit_refund'
            : mode === 'bonus'
            ? 'credits_bonus_granted'
            : mode === 'set'
            ? 'credits_balance_set'
            : 'credits_added';

        await recordAdminAuditLog(
          {
            adminId: auth.uid,
            adminEmail: auth.email,
            action: auditAction,
            targetType: 'credit',
            targetId: tenantId,
            previousValue: { availableCredits: result.balanceBefore },
            newValue: {
              availableCredits: result.balanceAfter,
              mode,
              requestedAmount: rawAmount,
            },
            reason,
            metadata: {
              transactionId: result.transactionId,
              idempotencyKey,
              ...(adminNote ? { adminNote } : {}),
            },
          },
          ctx
        );
      }

      res.json({ ok: true, result });
    } catch {
      res.status(500).json({ error: 'অ্যাটমিক ক্রেডিট আপডেট সম্পন্ন করা যায়নি।' });
    }
  };
  app.post('/api/super-admin/credits/adjust', handleAdjustCredits);
  app.post('/api/admin/users/:userId/credits', handleAdjustCredits);

  // Admin-Configurable AI Credit Pricing Settings
  app.get('/api/super-admin/credit-pricing', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const pricing = await getCreditPricingSettings(ctx);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, pricing });
    } catch {
      res.status(500).json({ error: 'ক্রেডিট প্রাইসিং সেটিংস লোড করা যায়নি।' });
    }
  });

  app.put('/api/super-admin/credit-pricing', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const reason = safeStr(req.body?.reason, 240) || 'Updated credit pricing rules';
    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const prev = await getCreditPricingSettings(ctx);
      const { settings, storage } = await saveCreditPricingSettings(
        {
          salesAgent: req.body?.salesAgent,
          assistant: req.body?.assistant,
          lowBalanceWarningThreshold: req.body?.lowBalanceWarningThreshold,
        },
        auth.email,
        ctx
      );
      await recordAdminAuditLog(
        {
          adminId: auth.uid,
          adminEmail: auth.email,
          action: 'credit_pricing_updated',
          targetType: 'setting',
          targetId: 'creditPricing',
          previousValue: prev as unknown as Record<string, unknown>,
          newValue: settings as unknown as Record<string, unknown>,
          reason,
          metadata: { storage },
        },
        ctx
      );
      res.json({ ok: true, pricing: settings, storage });
    } catch {
      res.status(500).json({ error: 'ক্রেডিট প্রাইসিং সংরক্ষণ করা যায়নি।' });
    }
  });

  // Authorized Hardened CSV Export for Credit Transactions
  app.get('/api/super-admin/credits/export-csv', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const snapshot = await loadSuperAdminSnapshot(ctx);
      const typeFilter = safeStr(req.query['type'], 32);
      const searchFilter = safeStr(req.query['search'], 120).toLowerCase();
      const fromFilter = safeStr(req.query['from'], 20);
      const toFilter = safeStr(req.query['to'], 20);

      const fromMs = fromFilter ? Date.parse(`${fromFilter}T00:00:00.000Z`) : NaN;
      const toMs = toFilter ? Date.parse(`${toFilter}T23:59:59.999Z`) : NaN;

      const filtered = snapshot.creditTransactions.filter((tx) => {
        if (typeFilter && typeFilter !== 'all' && tx.type !== typeFilter) return false;
        if (searchFilter) {
          const hit =
            tx.transactionId.toLowerCase().includes(searchFilter) ||
            tx.tenantId.toLowerCase().includes(searchFilter) ||
            tx.businessName.toLowerCase().includes(searchFilter) ||
            tx.referenceId.toLowerCase().includes(searchFilter);
          if (!hit) return false;
        }
        const ts = Date.parse(tx.createdAt);
        if (Number.isFinite(fromMs) && Number.isFinite(ts) && ts < fromMs) return false;
        if (Number.isFinite(toMs) && Number.isFinite(ts) && ts > toMs) return false;
        return true;
      });

      const csv = buildCreditTransactionsCsv(filtered);
      await recordAdminAuditLog({
        adminId: auth.uid,
        adminEmail: auth.email,
        action: 'credit_report_exported',
        targetType: 'credit',
        targetId: 'global_csv',
        reason: `Exported ${filtered.length} credit ledger records`,
        metadata: { typeFilter, rowCount: filtered.length },
      });

      const dateStamp = new Date().toISOString().slice(0, 10);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="salespilot-credit-ledger-${dateStamp}.csv"`
      );
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(csv);
    } catch {
      res.status(500).json({ error: 'ক্রেডিট CSV রিপোর্ট তৈরি করা যায়নি।' });
    }
  });

  // Payments & Verified Revenue Report
  app.get('/api/super-admin/payments', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    try {
      const { ctx, usingAdminSdk } = await resolveDataContext(auth.rawToken);
      const [snapshot, billingConfig] = await Promise.all([
        loadSuperAdminSnapshot(ctx),
        getManualBillingConfig(ctx),
      ]);
      const revenue = computeVerifiedRevenueSummary(snapshot.payments);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        usingAdminSdk,
        payments: snapshot.payments,
        revenue,
        billingConfig,
      });
    } catch {
      res.status(500).json({ error: 'পেমেন্ট ও রেভিনিউ তথ্য লোড করা যায়নি।' });
    }
  });

  // Revenue Report CSV Export with Date Range & Filter Support
  app.get('/api/super-admin/payments/export-csv', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const snapshot = await loadSuperAdminSnapshot(ctx);
      const statusFilter = safeStr(req.query['status'], 24);
      const gwFilter = safeStr(req.query['gateway'], 32);
      const searchFilter = safeStr(req.query['search'], 120).toLowerCase();
      const fromFilter = safeStr(req.query['from'], 20);
      const toFilter = safeStr(req.query['to'], 20);

      const fromMs = fromFilter ? Date.parse(`${fromFilter}T00:00:00.000Z`) : NaN;
      const toMs = toFilter ? Date.parse(`${toFilter}T23:59:59.999Z`) : NaN;

      const filtered = snapshot.payments.filter((p) => {
        if (statusFilter && statusFilter !== 'all' && p.paymentStatus !== statusFilter) return false;
        if (gwFilter && gwFilter !== 'all' && p.gateway !== gwFilter) return false;
        if (searchFilter) {
          const hit =
            p.paymentId.toLowerCase().includes(searchFilter) ||
            p.tenantId.toLowerCase().includes(searchFilter) ||
            p.businessName.toLowerCase().includes(searchFilter) ||
            p.gatewayTransactionId.toLowerCase().includes(searchFilter) ||
            p.senderNumber.toLowerCase().includes(searchFilter);
          if (!hit) return false;
        }
        const ts = Date.parse(p.verifiedAt || p.createdAt);
        if (Number.isFinite(fromMs) && Number.isFinite(ts) && ts < fromMs) return false;
        if (Number.isFinite(toMs) && Number.isFinite(ts) && ts > toMs) return false;
        return true;
      });

      const csv = buildRevenuePaymentsCsv(filtered);
      await recordAdminAuditLog(
        {
          adminId: auth.uid,
          adminEmail: auth.email,
          action: 'revenue_report_exported',
          targetType: 'billing',
          targetId: 'revenue_csv',
          reason: `Exported ${filtered.length} payment/revenue records`,
          metadata: { statusFilter, gwFilter, rowCount: filtered.length },
        },
        ctx
      );

      const dateStamp = new Date().toISOString().slice(0, 10);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="salespilot-revenue-report-${dateStamp}.csv"`
      );
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(csv);
    } catch {
      res.status(500).json({ error: 'রেভিনিউ CSV তৈরি করা যায়নি।' });
    }
  });

  // Approve Pending Manual Payment (Idempotent, Atomic Credits + Subscription Activation)
  app.post('/api/super-admin/payments/:paymentId/approve', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req, OPERATIONAL_ADMIN_ROLES);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const paymentId = sanitizeDocId(safeStr(req.params.paymentId, 128));
    const tenantId = sanitizeDocId(safeStr(req.body?.tenantId, 128));
    const note = safeStr(req.body?.note, 240);
    if (!paymentId || !tenantId) {
      res.status(400).json({ error: 'Tenant ID ও Payment ID প্রয়োজন।' });
      return;
    }

    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const outcome = await approveManualPaymentAndCredit(ctx, {
        tenantId,
        paymentId,
        adminId: auth.uid,
        adminEmail: auth.email,
        note,
      });

      if (!outcome.ok) {
        const status = outcome.code === 'payment_not_found' ? 404 : 400;
        res.status(status).json({ error: outcome.message || 'পেমেন্ট অনুমোদন ব্যর্থ হয়েছে।' });
        return;
      }

      let subscriptionOutcome = null;
      if (
        outcome.code === 'ok' &&
        outcome.paymentTargetType === 'subscription' &&
        outcome.subscriptionPlanId
      ) {
        subscriptionOutcome = await updateTenantSubscription(ctx, {
          tenantId,
          planId: outcome.subscriptionPlanId,
          billingCycle: outcome.billingCycle || 'monthly',
          action: 'activate',
          allocateCredits: 0, // credits already included/credited cleanly by approveManualPaymentAndCredit
          adminId: auth.uid,
          adminEmail: auth.email,
          reason: `Payment ${paymentId} approved`,
          paymentId,
        });
      }

      if (outcome.code !== 'duplicate') {
        await recordAdminAuditLog(
          {
            adminId: auth.uid,
            adminEmail: auth.email,
            action: 'payment_approved',
            targetType: 'payment',
            targetId: paymentId,
            previousValue: { paymentStatus: 'pending' },
            newValue: {
              paymentStatus: 'completed',
              creditsAdded: outcome.creditsAdded || 0,
              amountBdt: outcome.amountBdt || 0,
              subscriptionPlanId: outcome.subscriptionPlanId || '',
            },
            reason: note || `Approved payment ${paymentId}`,
            metadata: { tenantId, transactionId: outcome.transactionId },
          },
          ctx
        );
      }

      res.json({ ok: true, outcome, subscription: subscriptionOutcome?.record || null });
    } catch {
      res.status(500).json({ error: 'পেমেন্ট অনুমোদন সম্পন্ন করা যায়নি।' });
    }
  });

  // Reject Pending Payment with Explanation (Zero Credits Granted)
  app.post('/api/super-admin/payments/:paymentId/reject', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req, OPERATIONAL_ADMIN_ROLES);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const paymentId = sanitizeDocId(safeStr(req.params.paymentId, 128));
    const tenantId = sanitizeDocId(safeStr(req.body?.tenantId, 128));
    const reason = safeStr(req.body?.reason, 240);
    if (!paymentId || !tenantId || reason.length < 3) {
      res.status(400).json({ error: 'Tenant ID, Payment ID এবং প্রত্যাখ্যানের কারণ (কমপক্ষে ৩ অক্ষর) প্রয়োজন।' });
      return;
    }

    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const outcome = await rejectManualPayment(ctx, {
        tenantId,
        paymentId,
        adminEmail: auth.email,
        reason,
      });

      if (!outcome.ok) {
        res.status(400).json({ error: outcome.error || 'পেমেন্ট প্রত্যাখ্যান করা যায়নি।' });
        return;
      }

      await recordAdminAuditLog(
        {
          adminId: auth.uid,
          adminEmail: auth.email,
          action: 'payment_rejected',
          targetType: 'payment',
          targetId: paymentId,
          previousValue: { paymentStatus: outcome.previousStatus || 'pending' },
          newValue: { paymentStatus: 'rejected' },
          reason,
          metadata: { tenantId },
        },
        ctx
      );

      res.json({ ok: true, paymentId, status: 'rejected' });
    } catch {
      res.status(500).json({ error: 'পেমেন্ট প্রত্যাখ্যান ব্যর্থ হয়েছে।' });
    }
  });

  // Server-to-Server Re-Verify Payment (UddoktaPay/bKash API)
  app.post('/api/super-admin/payments/:paymentId/verify', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req, OPERATIONAL_ADMIN_ROLES);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const { ctx } = await resolveDataContext(auth.rawToken);

    const paymentId = sanitizeDocId(safeStr(req.params.paymentId, 128));
    const tenantId = sanitizeDocId(safeStr(req.body?.tenantId, 128));
    if (!paymentId || !tenantId) {
      res.status(400).json({ error: 'Tenant ID ও Payment ID উভয়ই প্রয়োজন।' });
      return;
    }

    try {
      const payDoc = await fsGetDoc(ctx, `tenants/${tenantId}/payments/${paymentId}`);
      if (!payDoc) {
        res.status(404).json({ error: 'পেমেন্ট রেকর্ড পাওয়া যায়নি।' });
        return;
      }
      if (payDoc.paymentStatus === 'completed') {
        res.json({ ok: true, status: 'completed', alreadyCompleted: true });
        return;
      }

      const gateway = payDoc.gateway === 'bkash' ? 'bkash' : 'uddoktapay';
      const verified =
        gateway === 'uddoktapay'
          ? await verifyUddoktaPayInvoice(String(payDoc.gatewayInvoiceId || ''))
          : await executeAndVerifyBkashPayment(String(payDoc.gatewayPaymentId || ''));

      if (verified.ok && verified.status === 'completed') {
        const creditRes = await completePaymentAndAddCredits(ctx, {
          tenantId,
          paymentId,
          gateway,
          verifiedAmount: verified.amount,
          verifiedCurrency: verified.currency,
          gatewayTransactionId: verified.transactionId,
          gatewayInvoiceId: verified.invoiceId,
          gatewayPaymentId: verified.paymentId,
          gatewayResponseSummary: verified.summary,
        });
        await recordAdminAuditLog(
          {
            adminId: auth.uid,
            adminEmail: auth.email,
            action: 'payment_status_verified',
            targetType: 'payment',
            targetId: paymentId,
            previousValue: { paymentStatus: String(payDoc.paymentStatus || 'pending') },
            newValue: { paymentStatus: creditRes.ok ? 'completed' : creditRes.code },
            reason: `Gateway server-to-server re-verification (${gateway})`,
            metadata: { tenantId, creditResultCode: creditRes.code },
          },
          ctx
        );
        res.json({ ok: creditRes.ok, status: creditRes.ok ? 'completed' : creditRes.code, verified });
        return;
      }

      await updatePaymentMetadata(ctx, tenantId, paymentId, {
        paymentStatus: verified.status === 'completed' ? 'pending' : verified.status,
        statusReason: verified.errorMessage || 'gateway_not_completed',
        gatewayResponseSummary: verified.summary,
      });

      await recordAdminAuditLog(
        {
          adminId: auth.uid,
          adminEmail: auth.email,
          action: 'payment_status_verified',
          targetType: 'payment',
          targetId: paymentId,
          previousValue: { paymentStatus: String(payDoc.paymentStatus || 'pending') },
          newValue: { paymentStatus: verified.status },
          reason: `Re-verified with ${gateway}: ${verified.errorMessage || verified.status}`,
          metadata: { tenantId },
        },
        ctx
      );

      res.json({ ok: false, status: verified.status, message: verified.errorMessage || 'গেটওয়েতে পেমেন্ট এখনো সম্পন্ন হয়নি।' });
    } catch {
      res.status(500).json({ error: 'গেটওয়ে যাচাই সম্পন্ন করা যায়নি।' });
    }
  });

  // Immutable Financial Correction Note (Available to Support Admin + Admin + Super Admin)
  app.post('/api/super-admin/payments/:paymentId/note', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req, ALL_ADMIN_ROLES);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const paymentId = sanitizeDocId(safeStr(req.params.paymentId, 128));
    const tenantId = sanitizeDocId(safeStr(req.body?.tenantId, 128));
    const reason = safeStr(req.body?.reason, 300);
    if (!paymentId || !tenantId || reason.length < 4) {
      res.status(400).json({ error: 'Payment ID, Tenant ID এবং সুস্পষ্ট নোট (কমপক্ষে ৪ অক্ষর) প্রয়োজন।' });
      return;
    }
    const { ctx } = await resolveDataContext(auth.rawToken);
    const log = await recordAdminAuditLog(
      {
        adminId: auth.uid,
        adminEmail: auth.email,
        action: 'payment_correction_note',
        targetType: 'payment',
        targetId: paymentId,
        reason,
        metadata: { tenantId },
      },
      ctx
    );
    res.json({ ok: true, log });
  });

  // Manual Billing Payment Channels Config (bKash / Nagad / Bank Numbers & Instructions)
  app.get('/api/super-admin/billing-config', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const config = await getManualBillingConfig(ctx);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, config });
    } catch {
      res.status(500).json({ error: 'ম্যানুয়াল বিলিং সেটিংস লোড করা যায়নি।' });
    }
  });

  app.put('/api/super-admin/billing-config', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req, OPERATIONAL_ADMIN_ROLES);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const prev = await getManualBillingConfig(ctx);
      const body = (req.body || {}) as Partial<ManualBillingConfig> & { reason?: string };
      const reason = safeStr(body.reason, 240) || 'Updated manual billing payment channels';
      const { config, storage } = await saveManualBillingConfig(body, auth.email, ctx);

      await recordAdminAuditLog(
        {
          adminId: auth.uid,
          adminEmail: auth.email,
          action: 'manual_billing_config_updated',
          targetType: 'billing',
          targetId: 'manualBillingConfig',
          previousValue: {
            bkashEnabled: prev.bkash.enabled,
            nagadEnabled: prev.nagad.enabled,
            bankEnabled: prev.bankTransfer.enabled,
          },
          newValue: {
            bkashEnabled: config.bkash.enabled,
            nagadEnabled: config.nagad.enabled,
            bankEnabled: config.bankTransfer.enabled,
          },
          reason,
          metadata: { storage },
        },
        ctx
      );
      res.json({ ok: true, config, storage });
    } catch {
      res.status(500).json({ error: 'ম্যানুয়াল বিলিং সেটিংস সংরক্ষণ করা যায়নি।' });
    }
  });

  // Subscription Plans Management
  app.get('/api/super-admin/subscription-plans', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const plans = await getAllSubscriptionPlans(ctx);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, plans });
    } catch {
      res.status(500).json({ error: 'সাবস্ক্রিপশন প্ল্যান লোড করা যায়নি।' });
    }
  });

  app.put('/api/super-admin/subscription-plans', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req, OPERATIONAL_ADMIN_ROLES);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const incomingPlans = req.body?.plans as SubscriptionPlanConfig[] | undefined;
    const reason = safeStr(req.body?.reason, 240) || 'Updated subscription plans';
    if (!Array.isArray(incomingPlans) || incomingPlans.length === 0) {
      res.status(400).json({ error: 'বৈধ সাবস্ক্রিপশন প্ল্যান তালিকা পাঠান।' });
      return;
    }
    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const prev = await getAllSubscriptionPlans(ctx);
      const { plans, storage } = await saveSubscriptionPlans(incomingPlans, auth.email, ctx);
      await recordAdminAuditLog(
        {
          adminId: auth.uid,
          adminEmail: auth.email,
          action: 'subscription_plan_saved',
          targetType: 'subscription',
          targetId: 'subscriptionPlans',
          previousValue: { count: prev.length, planIds: prev.map((p) => p.planId) },
          newValue: { count: plans.length, planIds: plans.map((p) => p.planId) },
          reason,
          metadata: { storage },
        },
        ctx
      );
      res.json({ ok: true, plans, storage });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'সাবস্ক্রিপশন প্ল্যান সংরক্ষণ করা যায়নি।',
      });
    }
  });

  // Credit Packages Management (Server-Controlled, Historical Payments Preserved)
  app.get('/api/super-admin/packages', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const packages = await getAllServerCreditPackages(ctx);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, packages });
    } catch {
      res.status(500).json({ error: 'ক্রেডিট প্যাকেজ লোড করা যায়নি।' });
    }
  });

  app.put('/api/super-admin/packages', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req, OPERATIONAL_ADMIN_ROLES);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const incomingPackages = req.body?.packages as ServerCreditPackage[] | undefined;
    const reason = safeStr(req.body?.reason, 240) || 'Super Admin package update';
    if (!Array.isArray(incomingPackages) || incomingPackages.length === 0) {
      res.status(400).json({ error: 'বৈধ প্যাকেজ তালিকা পাঠান।' });
      return;
    }

    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const prevPackages = await getAllServerCreditPackages(ctx);
      const { packages, storage } = await saveServerCreditPackages(
        incomingPackages,
        auth.email,
        ctx
      );

      await recordAdminAuditLog(
        {
          adminId: auth.uid,
          adminEmail: auth.email,
          action: 'package_updated',
          targetType: 'package',
          targetId: 'creditPackages',
          previousValue: { count: prevPackages.length },
          newValue: { count: packages.length, packageIds: packages.map((p) => p.packageId) },
          reason,
          metadata: { storage },
        },
        ctx
      );

      res.json({ ok: true, packages, storage });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'প্যাকেজ সংরক্ষণ করা যায়নি।',
      });
    }
  });

  // Global SaaS Settings (Zero Secrets)
  app.get('/api/super-admin/settings', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const settings = await getPlatformSystemSettings(ctx);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, settings, adminSdkConfigured: isAdminFirestoreConfigured() });
    } catch {
      res.status(500).json({ error: 'সিস্টেম সেটিংস লোড করা যায়নি।' });
    }
  });

  app.put('/api/super-admin/settings', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req, SUPER_ADMIN_ONLY_ROLES);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const body = (req.body || {}) as Partial<PlatformSystemSettings> & { reason?: string };
    const reason = safeStr(body.reason, 240) || 'Global SaaS settings updated';

    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const previous = await getPlatformSystemSettings(ctx);
      const { settings, storage } = await savePlatformSystemSettings(
        {
          brandName: body.brandName,
          supportEmail: body.supportEmail,
          supportPhone: body.supportPhone,
          maintenanceMode: body.maintenanceMode,
          maintenanceMessageBn: body.maintenanceMessageBn,
          registrationsOpen: body.registrationsOpen,
          globalAIEnabled: body.globalAIEnabled,
          salesAgentEnabled: body.salesAgentEnabled,
          assistantEnabled: body.assistantEnabled,
          assistantDailyLimit: body.assistantDailyLimit,
          assistantMonthlyLimit: body.assistantMonthlyLimit,
          defaultDailyAIReplyLimit: body.defaultDailyAIReplyLimit,
          lowCreditAlertThreshold: body.lowCreditAlertThreshold,
          criticalCreditAlertThreshold: body.criticalCreditAlertThreshold,
          emailNotificationsEnabled: body.emailNotificationsEnabled,
          webhookFailureAlertsEnabled: body.webhookFailureAlertsEnabled,
        },
        auth.email,
        ctx
      );

      await recordAdminAuditLog(
        {
          adminId: auth.uid,
          adminEmail: auth.email,
          action: 'system_settings_updated',
          targetType: 'setting',
          targetId: 'platformSettings',
          previousValue: {
            maintenanceMode: previous.maintenanceMode,
            registrationsOpen: previous.registrationsOpen,
            globalAIEnabled: previous.globalAIEnabled,
            salesAgentEnabled: previous.salesAgentEnabled,
            assistantEnabled: previous.assistantEnabled,
            assistantDailyLimit: previous.assistantDailyLimit,
            assistantMonthlyLimit: previous.assistantMonthlyLimit,
          },
          newValue: {
            maintenanceMode: settings.maintenanceMode,
            registrationsOpen: settings.registrationsOpen,
            globalAIEnabled: settings.globalAIEnabled,
            salesAgentEnabled: settings.salesAgentEnabled,
            assistantEnabled: settings.assistantEnabled,
            assistantDailyLimit: settings.assistantDailyLimit,
            assistantMonthlyLimit: settings.assistantMonthlyLimit,
          },
          reason,
          metadata: { storage },
        },
        ctx
      );

      res.json({ ok: true, settings, storage });
    } catch {
      res.status(500).json({ error: 'সিস্টেম সেটিংস সংরক্ষণ করা যায়নি।' });
    }
  });

  // Audit Logs
  app.get('/api/super-admin/audit-logs', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const { logs, source } = await listAuditLogs(ctx, {
        action: safeStr(req.query['action'], 64),
        targetType: safeStr(req.query['targetType'], 40),
        search: safeStr(req.query['search'], 120),
        maxItems: 200,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, logs, source });
    } catch {
      res.status(500).json({ error: 'অডিট লগ লোড করা যায়নি।' });
    }
  });

  // Super Admin Roster & RBAC Role Management
  app.get('/api/super-admin/admins', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const docs = await fsListCollection(ctx, 'admins', 80).catch(() => []);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        primaryAdminEmail: PRIMARY_SUPER_ADMIN_EMAIL,
        envAllowlistEmails: getAllowedSuperAdminEmails(),
        firestoreAdmins: docs.map((d) => ({
          uid: String(d.uid || d.__id || ''),
          email: String(d.email || ''),
          label: String(d.label || 'Admin'),
          role: normalizeAdminRole(d.role, 'super_admin'),
          addedBy: String(d.addedBy || ''),
          createdAt: String(d.createdAt || ''),
        })),
      });
    } catch {
      res.status(500).json({ error: 'অ্যাডমিন তালিকা লোড করা যায়নি।' });
    }
  });

  app.post('/api/super-admin/admins', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req, SUPER_ADMIN_ONLY_ROLES);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const uid = sanitizeDocId(safeStr(req.body?.uid, 128));
    const email = safeStr(req.body?.email, 180).toLowerCase();
    const label = safeStr(req.body?.label, 80) || 'Platform Admin';
    const role: AdminRole = normalizeAdminRole(req.body?.role, 'admin');
    const reason = safeStr(req.body?.reason, 240) || `Assigned ${role} role`;

    if (!uid || !email.includes('@')) {
      res.status(400).json({ error: 'সঠিক Firebase User UID এবং Email প্রদান করুন।' });
      return;
    }
    if (email === PRIMARY_SUPER_ADMIN_EMAIL.toLowerCase()) {
      res.status(400).json({ error: 'প্রাইমারি Super Admin ইতোমধ্যেই সর্বোচ্চ ক্ষমতায় রয়েছে।' });
      return;
    }

    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const nowIso = new Date().toISOString();
      await fsPatchDoc(ctx, `admins/${uid}`, {
        uid,
        email,
        label,
        role,
        addedBy: auth.uid,
        createdAt: fsTimestamp(nowIso),
        updatedAt: fsTimestamp(nowIso),
      });
      await recordAdminAuditLog(
        {
          adminId: auth.uid,
          adminEmail: auth.email,
          action: 'admin_added',
          targetType: 'admin',
          targetId: uid,
          newValue: { uid, email, label, role },
          reason,
        },
        ctx
      );
      res.json({ ok: true, admin: { uid, email, label, role, addedBy: auth.uid, createdAt: nowIso } });
    } catch {
      res.status(500).json({ error: 'নতুন অ্যাডমিন যুক্ত করা যায়নি।' });
    }
  });

  app.patch('/api/super-admin/admins/:uid', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req, SUPER_ADMIN_ONLY_ROLES);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const uid = sanitizeDocId(safeStr(req.params.uid, 128));
    const nextRole = normalizeAdminRole(req.body?.role, 'admin');
    const nextLabel = safeStr(req.body?.label, 80);
    const reason = safeStr(req.body?.reason, 240) || `Updated admin role to ${nextRole}`;

    if (!uid || uid === auth.uid) {
      res.status(400).json({ error: 'নিজের রোল পরিবর্তন করা যাবে না।' });
      return;
    }

    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const existing = await fsGetDoc(ctx, `admins/${uid}`);
      if (!existing) {
        res.status(404).json({ error: 'অ্যাডমিন রেকর্ড পাওয়া যায়নি।' });
        return;
      }
      if (String(existing.email || '').toLowerCase() === PRIMARY_SUPER_ADMIN_EMAIL.toLowerCase()) {
        res.status(403).json({ error: 'প্রাইমারি Super Admin রোল পরিবর্তন করা যাবে না।' });
        return;
      }
      const prevRole = normalizeAdminRole(existing.role, 'super_admin');
      const nowIso = new Date().toISOString();
      const patchData: Record<string, unknown> = { role: nextRole, updatedAt: fsTimestamp(nowIso) };
      const mask = ['role', 'updatedAt'];
      if (nextLabel) {
        patchData.label = nextLabel;
        mask.push('label');
      }
      await fsPatchDoc(ctx, `admins/${uid}`, patchData, mask);

      await recordAdminAuditLog(
        {
          adminId: auth.uid,
          adminEmail: auth.email,
          action: 'admin_role_updated',
          targetType: 'admin',
          targetId: uid,
          previousValue: { role: prevRole },
          newValue: { role: nextRole },
          reason,
        },
        ctx
      );
      res.json({ ok: true, uid, role: nextRole });
    } catch {
      res.status(500).json({ error: 'অ্যাডমিন রোল আপডেট করা যায়নি।' });
    }
  });

  app.delete('/api/super-admin/admins/:uid', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req, SUPER_ADMIN_ONLY_ROLES);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const uid = sanitizeDocId(safeStr(req.params.uid, 128));
    const reason = safeStr(req.body?.reason || req.query['reason'], 240) || 'Removed admin access';
    if (!uid || uid === auth.uid) {
      res.status(400).json({ error: 'নিজের অ্যাডমিন অ্যাক্সেস মুছে ফেলা যাবে না।' });
      return;
    }

    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const existing = await fsGetDoc(ctx, `admins/${uid}`);
      if (existing && String(existing.email || '').toLowerCase() === PRIMARY_SUPER_ADMIN_EMAIL.toLowerCase()) {
        res.status(403).json({ error: 'প্রাইমারি Super Admin অপসারণ করা নিষিদ্ধ।' });
        return;
      }
      await fsDeleteDoc(ctx, `admins/${uid}`);
      await recordAdminAuditLog(
        {
          adminId: auth.uid,
          adminEmail: auth.email,
          action: 'admin_removed',
          targetType: 'admin',
          targetId: uid,
          previousValue: existing ? { email: String(existing.email || ''), role: String(existing.role || '') } : null,
          newValue: null,
          reason,
        },
        ctx
      );
      res.json({ ok: true, uid });
    } catch {
      res.status(500).json({ error: 'অ্যাডমিন অপসারণ করা যায়নি।' });
    }
  });

  // Admin Notifications Feed + Mark Read
  const getNotificationsStatePath = () => path.resolve(process.cwd(), '.data', 'admin-notifications-read.json');
  async function loadReadNotificationIds(ctx: ServerFirestoreContext | null): Promise<Set<string>> {
    const ids = new Set<string>();
    if (ctx) {
      const doc = await fsGetDoc(ctx, 'systemConfig/adminNotificationsState').catch(() => null);
      if (doc && Array.isArray(doc.readIds)) {
        for (const id of doc.readIds) ids.add(String(id));
      }
    }
    try {
      const fp = getNotificationsStatePath();
      if (fs.existsSync(fp)) {
        const parsed = JSON.parse(fs.readFileSync(fp, 'utf8')) as { readIds?: unknown[] };
        if (Array.isArray(parsed?.readIds)) {
          for (const id of parsed.readIds) ids.add(String(id));
        }
      }
    } catch {
      // Ignore
    }
    return ids;
  }

  app.get('/api/super-admin/notifications', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const [snapshot, readIds] = await Promise.all([
        loadSuperAdminSnapshot(ctx),
        loadReadNotificationIds(ctx),
      ]);
      const notifications = buildAdminNotifications({
        clients: snapshot.clients,
        payments: snapshot.payments,
        readIds,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        unreadCount: notifications.filter((n) => !n.read).length,
        notifications,
      });
    } catch {
      res.status(500).json({ error: 'নোটিফিকেশন লোড করা যায়নি।' });
    }
  });

  app.post('/api/super-admin/notifications/read', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req, ALL_ADMIN_ROLES);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const incomingIds = Array.isArray(req.body?.notificationIds)
      ? (req.body.notificationIds as unknown[]).map((v) => String(v).slice(0, 140)).filter(Boolean)
      : [];
    if (incomingIds.length === 0) {
      res.status(400).json({ error: 'notificationIds তালিকা প্রয়োজন।' });
      return;
    }
    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const current = await loadReadNotificationIds(ctx);
      for (const id of incomingIds) current.add(id);
      const trimmed = Array.from(current).slice(-400);
      const nowIso = new Date().toISOString();

      let savedFs = false;
      if (ctx) {
        try {
          await fsPatchDoc(ctx, 'systemConfig/adminNotificationsState', {
            readIds: trimmed,
            updatedBy: auth.email,
            updatedAt: fsTimestamp(nowIso),
          });
          savedFs = true;
        } catch {
          savedFs = false;
        }
      }
      if (!savedFs) {
        const fp = getNotificationsStatePath();
        const dir = path.dirname(fp);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        fs.writeFileSync(fp, JSON.stringify({ readIds: trimmed, updatedAt: nowIso }), { encoding: 'utf8', mode: 0o600 });
      }
      res.json({ ok: true, readCount: trimmed.length });
    } catch {
      res.status(500).json({ error: 'নোটিফিকেশন আপডেট করা যায়নি।' });
    }
  });

  // ---- AI Provider Settings (Zero API keys ever exposed or accepted) ----
  app.get('/api/super-admin/ai-settings', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const settings = await getAIProviderSettings(ctx);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        settings: getSafeAIProviderStatus(settings),
        adminSdkConfigured: isAdminFirestoreConfigured(),
      });
    } catch {
      res.status(500).json({ error: 'AI প্রোভাইডার সেটিংস লোড করা যায়নি।' });
    }
  });

  app.put('/api/super-admin/ai-settings', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req, SUPER_ADMIN_ONLY_ROLES);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    if (!checkAdminRate(`ai_settings:${auth.uid}`, 20, 60_000)) {
      res.status(429).json({ error: 'অল্প সময়ে অনেক বেশি পরিবর্তন অনুরোধ করা হয়েছে।' });
      return;
    }
    const reason = safeStr(req.body?.reason, 300) || 'Super Admin updated AI provider settings';
    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const previous = await getAIProviderSettings(ctx);
      const rawActive = req.body?.activeProvider;
      const activeProvider =
        rawActive === 'groq'
          ? ('groq' as const)
          : rawActive === 'gemini'
          ? ('gemini' as const)
          : ('openai' as const);
      const rawFallback = req.body?.fallbackProvider;
      const fallbackProvider =
        rawFallback === 'groq'
          ? ('groq' as const)
          : rawFallback === 'gemini'
          ? ('gemini' as const)
          : rawFallback === 'openai'
          ? ('openai' as const)
          : ('none' as const);

      const patch = {
        activeProvider,
        fallbackEnabled: Boolean(req.body?.fallbackEnabled),
        fallbackProvider,
        openaiModel: safeStr(req.body?.openaiModel, 100) || previous.openaiModel,
        groqModel: safeStr(req.body?.groqModel, 100) || previous.groqModel,
        geminiModel: safeStr(req.body?.geminiModel, 100) || previous.geminiModel,
        maxOutputTokens: Number(req.body?.maxOutputTokens),
        temperature:
          req.body?.temperature === null || req.body?.temperature === ''
            ? null
            : Number(req.body?.temperature),
        timeoutMs: Number(req.body?.timeoutMs),
        maxRetries: Number(req.body?.maxRetries),
      };
      const { settings, storage } = await saveAIProviderSettings(patch, auth.email, ctx);

      await recordAdminAuditLog(
        {
          adminId: auth.uid,
          adminEmail: auth.email,
          action: 'ai_provider_settings_updated',
          targetType: 'setting',
          targetId: 'aiProviderSettings',
          previousValue: {
            activeProvider: previous.activeProvider,
            fallbackEnabled: previous.fallbackEnabled,
            fallbackProvider: previous.fallbackProvider,
            openaiModel: previous.openaiModel,
            groqModel: previous.groqModel,
            geminiModel: previous.geminiModel,
            maxOutputTokens: previous.maxOutputTokens,
            timeoutMs: previous.timeoutMs,
            maxRetries: previous.maxRetries,
          },
          newValue: {
            activeProvider: settings.activeProvider,
            fallbackEnabled: settings.fallbackEnabled,
            fallbackProvider: settings.fallbackProvider,
            openaiModel: settings.openaiModel,
            groqModel: settings.groqModel,
            geminiModel: settings.geminiModel,
            maxOutputTokens: settings.maxOutputTokens,
            timeoutMs: settings.timeoutMs,
            maxRetries: settings.maxRetries,
          },
          reason,
          metadata: { storage },
        },
        ctx
      );

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        settings: getSafeAIProviderStatus(settings),
        storage,
      });
    } catch {
      res.status(500).json({ error: 'AI প্রোভাইডার সেটিংস সংরক্ষণ করা যায়নি।' });
    }
  });

  // ---- Autonomous AI Sales Agent Global Control Settings (Super Admin Persistent) ----
  app.get('/api/super-admin/sales-config', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const { getSalesAgentControlConfig } = await import('./salesControlSettings.ts');
      const config = await getSalesAgentControlConfig(ctx);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        config,
        adminSdkConfigured: isAdminFirestoreConfigured(),
      });
    } catch {
      res.status(500).json({ error: 'Sales Agent কন্ট্রোল সেটিংস লোড করা যায়নি।' });
    }
  });

  app.put('/api/super-admin/sales-config', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req, SUPER_ADMIN_ONLY_ROLES);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    if (!checkAdminRate(`sales_config:${auth.uid}`, 20, 60_000)) {
      res.status(429).json({ error: 'অল্প সময়ে অনেক বেশি পরিবর্তন অনুরোধ করা হয়েছে।' });
      return;
    }
    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const { getSalesAgentControlConfig, saveSalesAgentControlConfig } = await import(
        './salesControlSettings.ts'
      );
      const previous = await getSalesAgentControlConfig(ctx);
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const { config, storage } = await saveSalesAgentControlConfig(body, auth.email, ctx);

      await recordAdminAuditLog(
        {
          adminId: auth.uid,
          adminEmail: auth.email,
          action: 'sales_agent_config_updated',
          targetType: 'setting',
          targetId: 'salesAgentConfig',
          previousValue: {
            salesAgentEnabled: previous.salesAgentEnabled,
            agentName: previous.agentName,
            personalityStyle: previous.personalityStyle,
            followUpEnabled: previous.followUpSettings.enabled,
            requireConsent: previous.leadQualificationRules.requireConsent,
          },
          newValue: {
            salesAgentEnabled: config.salesAgentEnabled,
            agentName: config.agentName,
            personalityStyle: config.personalityStyle,
            followUpEnabled: config.followUpSettings.enabled,
            requireConsent: config.leadQualificationRules.requireConsent,
          },
          reason: safeStr(body.reason, 300) || 'Super Admin updated AI Sales Agent control config',
          metadata: { storage },
        },
        ctx
      );

      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, config, storage });
    } catch {
      res.status(500).json({ error: 'Sales Agent কন্ট্রোল সেটিংস সংরক্ষণ করা যায়নি।' });
    }
  });

  // ---- AI Token Usage Analytics (strictly separate from internal SaaS credits) ----
  app.get('/api/super-admin/ai-usage', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const rawTenant = safeStr(req.query['tenantId'], 128);
      const tenantId = rawTenant ? sanitizeDocId(rawTenant) : '';
      const summary = await listAIUsageSummary(ctx, {
        tenantId: tenantId || undefined,
        maxRecords: 100,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...summary });
    } catch {
      res.status(500).json({ error: 'AI টোকেন ব্যবহারের তথ্য লোড করা যায়নি।' });
    }
  });

  // ---- Human Support & Plan Upgrade Requests (Submitted via Agent 2) ----
  app.get('/api/super-admin/support-requests', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const status = safeStr(req.query['status'], 24) || 'all';
      const tenantId = safeStr(req.query['tenantId'], 128);
      const result = await listSupportRequests(ctx, {
        status,
        tenantId: tenantId ? sanitizeDocId(tenantId) : undefined,
        maxItems: 120,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...result });
    } catch {
      res.status(500).json({ error: 'সাপোর্ট টিকিট তালিকা লোড করা যায়নি।' });
    }
  });

  app.post('/api/super-admin/support-requests/:ticketId/status', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req, ALL_ADMIN_ROLES);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const ticketId = sanitizeDocId(safeStr(req.params.ticketId, 128));
    const status =
      req.body?.status === 'resolved'
        ? 'resolved'
        : req.body?.status === 'in_progress'
        ? 'in_progress'
        : req.body?.status === 'open'
        ? 'open'
        : null;
    const adminNote = safeStr(req.body?.adminNote, 400);
    const tenantId = safeStr(req.body?.tenantId, 128);
    if (!ticketId || !status) {
      res.status(400).json({ error: 'সঠিক Ticket ID এবং status (open / in_progress / resolved) দিন।' });
      return;
    }
    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const updated = await updateSupportRequestStatus(ctx, {
        ticketId,
        tenantId: tenantId ? sanitizeDocId(tenantId) : undefined,
        status,
        adminNote,
        adminEmail: auth.email,
      });
      if (!updated.ok) {
        res.status(404).json({ error: updated.error || 'সাপোর্ট টিকিট পাওয়া যায়নি।' });
        return;
      }
      await recordAdminAuditLog(
        {
          adminId: auth.uid,
          adminEmail: auth.email,
          action: 'support_request_updated',
          targetType: 'support',
          targetId: ticketId,
          newValue: { status, adminNote },
          reason: adminNote || `Support ticket marked ${status}`,
          metadata: { tenantId: updated.ticket?.tenantId || tenantId },
        },
        ctx
      );
      res.json({ ok: true, ticket: updated.ticket });
    } catch {
      res.status(500).json({ error: 'সাপোর্ট টিকিট আপডেট করা যায়নি।' });
    }
  });

  // ---- Platform API Credentials Vault (Super Admin Only!) ----
  app.get('/api/super-admin/api-credentials', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req, SUPER_ADMIN_ONLY_ROLES);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      await hydratePlatformSecretsFromFirestore(ctx).catch(() => false);
      const status = getSafePlatformCredentialsStatus();
      const aiSettings = await getAIProviderSettings(ctx);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        usingEnvEncryptionKey: status.usingEnvEncryptionKey,
        fields: status.fields,
        readiness: {
          ai: getSafeAIProviderStatus(aiSettings),
          meta: getMetaConfigStatus(),
          webhook: getMessengerWebhookReadiness(),
          payments: getPaymentGatewayReadiness(),
        },
      });
    } catch {
      res.status(500).json({ error: 'API ক্রেডেনশিয়াল স্ট্যাটাস লোড করা যায়নি।' });
    }
  });

  app.put('/api/super-admin/api-credentials', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req, SUPER_ADMIN_ONLY_ROLES);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    if (!checkAdminRate(`sa_creds:${auth.uid}`, 20, 60_000)) {
      res.status(429).json({ error: 'অল্প সময়ে অনেক বেশি API সেভ অনুরোধ পাঠানো হয়েছে।' });
      return;
    }

    const allowedKeys = new Set<string>(PLATFORM_CREDENTIAL_SPECS.map((s) => s.key));
    const rawValues =
      req.body?.values && typeof req.body.values === 'object'
        ? (req.body.values as Record<string, unknown>)
        : {};
    const rawClear = Array.isArray(req.body?.clearKeys) ? (req.body.clearKeys as unknown[]) : [];
    const reason = safeStr(req.body?.reason, 240) || 'Super Admin updated platform API credentials';

    const cleanValues: Partial<Record<PlatformCredentialKey, string>> = {};
    for (const [k, v] of Object.entries(rawValues)) {
      if (allowedKeys.has(k) && typeof v === 'string' && v.trim()) {
        cleanValues[k as PlatformCredentialKey] = v;
      }
    }
    const cleanClearKeys = rawClear
      .filter((k): k is PlatformCredentialKey => typeof k === 'string' && allowedKeys.has(k));

    if (Object.keys(cleanValues).length === 0 && cleanClearKeys.length === 0) {
      res.status(400).json({ error: 'সংরক্ষণের জন্য অন্তত একটি মান বা মুছে ফেলার কী নির্বাচন করুন।' });
      return;
    }

    try {
      const { ctx } = await resolveDataContext(auth.rawToken);
      const saved = await savePlatformCredentials(
        { values: cleanValues, clearKeys: cleanClearKeys },
        auth.email,
        ctx
      );
      clearAIProviderSettingsCache();
      clearBkashTokenCache();

      // Strictly audit ONLY key names — NEVER log secret values!
      await recordAdminAuditLog(
        {
          adminId: auth.uid,
          adminEmail: auth.email,
          action: 'api_credentials_updated',
          targetType: 'setting',
          targetId: 'platformApiVault',
          newValue: {
            updatedKeys: saved.updatedKeys,
            clearedKeys: saved.clearedKeys,
          },
          reason,
          metadata: { storage: saved.storage },
        },
        ctx
      );

      const status = getSafePlatformCredentialsStatus();
      const aiSettings = await getAIProviderSettings(ctx);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        updatedKeys: saved.updatedKeys,
        clearedKeys: saved.clearedKeys,
        storage: saved.storage,
        usingEnvEncryptionKey: status.usingEnvEncryptionKey,
        fields: status.fields,
        readiness: {
          ai: getSafeAIProviderStatus(aiSettings),
          meta: getMetaConfigStatus(),
          webhook: getMessengerWebhookReadiness(),
          payments: getPaymentGatewayReadiness(),
        },
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'API ক্রেডেনশিয়াল সংরক্ষণ করা যায়নি।',
      });
    }
  });

  app.post('/api/super-admin/api-credentials/test', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    if (!checkAdminRate(`sa_test:${auth.uid}`, 15, 60_000)) {
      res.status(429).json({ error: 'অল্প সময়ে অনেক বেশি টেস্ট অনুরোধ গেছে। একটু পর চেষ্টা করুন।' });
      return;
    }

    const target = safeStr(req.body?.target, 32).toLowerCase();
    const { ctx } = await resolveDataContext(auth.rawToken);
    await hydratePlatformSecretsFromFirestore(ctx).catch(() => false);
    const aiSettings = await getAIProviderSettings(ctx);
    const startedAt = Date.now();

    res.setHeader('Cache-Control', 'no-store');

    try {
      if (target === 'groq') {
        const result = await testGroqConnection(undefined, aiSettings.groqModel);
        res.json({
          ok: result.ok,
          target: 'groq',
          latencyMs: Date.now() - startedAt,
          message: result.ok
            ? `Groq সংযোগ সফল! (${result.availableModelsCount ?? 0}টি মডেল উপলব্ধ, সক্রিয় মডেল: ${result.model})`
            : result.errorMessage || 'Groq সংযোগ ব্যর্থ হয়েছে।',
          detail: result,
        });
        return;
      }

      if (target === 'openai') {
        const result = await testOpenAIConnection(aiSettings.openaiModel);
        res.json({
          ok: result.ok,
          target: 'openai',
          latencyMs: Date.now() - startedAt,
          message: result.ok
            ? `OpenAI সংযোগ সফল! (${result.availableModelsCount ?? 0}টি মডেল উপলব্ধ, সক্রিয় মডেল: ${result.model})`
            : result.errorMessage || 'OpenAI সংযোগ ব্যর্থ হয়েছে।',
          detail: result,
        });
        return;
      }

      if (target === 'gemini') {
        const apiKey = getPlatformCredential('GEMINI_API_KEY');
        if (!apiKey) {
          res.json({ ok: false, target: 'gemini', latencyMs: Date.now() - startedAt, message: 'Gemini API Key সেট করা নেই।' });
          return;
        }
        const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
          headers: { 'x-goog-api-key': apiKey },
          signal: AbortSignal.timeout(10_000),
        });
        const latencyMs = Date.now() - startedAt;
        if (!resp.ok) {
          res.json({
            ok: false,
            target: 'gemini',
            latencyMs,
            message: `Gemini API যাচাই ব্যর্থ (HTTP ${resp.status})। সঠিক API Key দিন।`,
          });
          return;
        }
        const data = (await resp.json().catch(() => ({}))) as { models?: unknown[] };
        const count = Array.isArray(data.models) ? data.models.length : 0;
        res.json({
          ok: true,
          target: 'gemini',
          latencyMs,
          message: `Gemini সংযোগ সফল! (${count}টি মডেল উপলব্ধ)`,
        });
        return;
      }

      if (target === 'meta') {
        const meta = getMetaConfigStatus();
        const wh = getMessengerWebhookReadiness();
        const appId = getPlatformCredential('META_APP_ID');
        const appSecret = getPlatformCredential('META_APP_SECRET');
        if (!appId || !appSecret) {
          res.json({
            ok: false,
            target: 'meta',
            latencyMs: Date.now() - startedAt,
            message: `অসম্পূর্ণ Meta কনফিগারেশন: অনুপস্থিত ${meta.missingEnvVars.join(', ')}`,
          });
          return;
        }
        const tokenResp = await fetch(
          `https://graph.facebook.com/${meta.graphApiVersion}/oauth/access_token?client_id=${encodeURIComponent(
            appId
          )}&client_secret=${encodeURIComponent(appSecret)}&grant_type=client_credentials`,
          { signal: AbortSignal.timeout(10_000) }
        );
        const latencyMs = Date.now() - startedAt;
        if (!tokenResp.ok) {
          res.json({
            ok: false,
            target: 'meta',
            latencyMs,
            message: `Meta App ID/Secret যাচাই ব্যর্থ হয়েছে (HTTP ${tokenResp.status})।`,
          });
          return;
        }
        res.json({
          ok: true,
          target: 'meta',
          latencyMs,
          message: wh.metaVerifyTokenConfigured
            ? `Meta App ও Webhook উভয়ই প্রস্তুত (${meta.graphApiVersion})!`
            : 'Meta App ID ও Secret সঠিক! এবার Webhook Verify Token সেট করুন।',
        });
        return;
      }

      if (target === 'uddoktapay') {
        const probe = await probePaymentGatewayConnection('uddoktapay');
        res.json({
          ok: probe.ok,
          target: 'uddoktapay',
          latencyMs: probe.latencyMs,
          message: probe.message,
          detail: probe,
        });
        return;
      }

      if (target === 'bkash') {
        const probe = await probePaymentGatewayConnection('bkash');
        res.json({
          ok: probe.ok,
          target: 'bkash',
          latencyMs: probe.latencyMs,
          message: probe.message,
          detail: probe,
        });
        return;
      }

      res.status(400).json({ error: 'অজানা টেস্ট টার্গেট। (groq, openai, gemini, meta, uddoktapay, bkash)' });
    } catch {
      res.json({
        ok: false,
        target,
        latencyMs: Date.now() - startedAt,
        message: 'সার্ভার সংযোগ যাচাই করতে ব্যর্থ হয়েছে। নেটওয়ার্ক বা ক্রেডেনশিয়াল পরীক্ষা করুন।',
      });
    }
  });

  // Real-Time Concurrent Live Probe for All Backend Services (Zero cached fakes)
  app.get('/api/super-admin/api-credentials/live-status', async (req: Request, res: Response) => {
    const auth = await verifySuperAdminRequest(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    if (!checkAdminRate(`sa_live:${auth.uid}`, 30, 60_000)) {
      res.status(429).json({ error: 'অনুগ্রহ করে কয়েক সেকেন্ড পর আবার রিফ্রেশ করুন।' });
      return;
    }

    const { ctx } = await resolveDataContext(auth.rawToken);
    await hydratePlatformSecretsFromFirestore(ctx).catch(() => false);
    const aiSettings = await getAIProviderSettings(ctx);
    const meta = getMetaConfigStatus();
    const wh = getMessengerWebhookReadiness();

    const probeGroq = async () => {
      const t0 = Date.now();
      const configured = Boolean(getPlatformCredential('GROQ_API_KEY'));
      if (!configured) {
        return {
          id: 'groq' as const,
          label: 'Groq AI',
          labelBn: 'Groq AI ইঞ্জিন',
          category: 'ai' as const,
          status: 'unconfigured' as const,
          configured: false,
          active: aiSettings.activeProvider === 'groq',
          latencyMs: Date.now() - t0,
          message: 'GROQ_API_KEY সেট করা নেই',
          meta: aiSettings.groqModel,
        };
      }
      const r = await testGroqConnection(undefined, aiSettings.groqModel);
      return {
        id: 'groq' as const,
        label: 'Groq AI',
        labelBn: 'Groq AI ইঞ্জিন',
        category: 'ai' as const,
        status: r.ok ? ('connected' as const) : ('error' as const),
        configured: true,
        active: aiSettings.activeProvider === 'groq',
        latencyMs: Date.now() - t0,
        message: r.ok
          ? `সচল (${r.availableModelsCount ?? 0} মডেল · ${r.model})`
          : r.errorMessage || 'Groq সংযোগ ব্যর্থ',
        meta: r.model,
      };
    };

    const probeOpenAI = async () => {
      const t0 = Date.now();
      const configured = Boolean(getPlatformCredential('OPENAI_API_KEY'));
      if (!configured) {
        return {
          id: 'openai' as const,
          label: 'OpenAI API',
          labelBn: 'OpenAI API',
          category: 'ai' as const,
          status: 'unconfigured' as const,
          configured: false,
          active: aiSettings.activeProvider === 'openai',
          latencyMs: Date.now() - t0,
          message: 'OPENAI_API_KEY সেট করা নেই',
          meta: aiSettings.openaiModel,
        };
      }
      const r = await testOpenAIConnection(aiSettings.openaiModel);
      return {
        id: 'openai' as const,
        label: 'OpenAI API',
        labelBn: 'OpenAI API',
        category: 'ai' as const,
        status: r.ok ? ('connected' as const) : ('error' as const),
        configured: true,
        active: aiSettings.activeProvider === 'openai',
        latencyMs: Date.now() - t0,
        message: r.ok
          ? `সচল (${r.availableModelsCount ?? 0} মডেল · ${r.model})`
          : r.errorMessage || 'OpenAI সংযোগ ব্যর্থ',
        meta: r.model,
      };
    };

    const probeGemini = async () => {
      const t0 = Date.now();
      const apiKey = getPlatformCredential('GEMINI_API_KEY');
      if (!apiKey) {
        return {
          id: 'gemini' as const,
          label: 'Gemini API',
          labelBn: 'Google Gemini API',
          category: 'ai' as const,
          status: 'unconfigured' as const,
          configured: false,
          active: aiSettings.activeProvider === 'gemini',
          latencyMs: Date.now() - t0,
          message: 'GEMINI_API_KEY সেট করা নেই',
          meta: aiSettings.geminiModel,
        };
      }
      try {
        const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
          headers: { 'x-goog-api-key': apiKey },
          signal: AbortSignal.timeout(7_000),
        });
        const latencyMs = Date.now() - t0;
        if (!resp.ok) {
          return {
            id: 'gemini' as const,
            label: 'Gemini API',
            labelBn: 'Google Gemini API',
            category: 'ai' as const,
            status: 'error' as const,
            configured: true,
            active: aiSettings.activeProvider === 'gemini',
            latencyMs,
            message: `HTTP ${resp.status} — Key যাচাই ব্যর্থ`,
            meta: aiSettings.geminiModel,
          };
        }
        const data = (await resp.json().catch(() => ({}))) as { models?: unknown[] };
        const count = Array.isArray(data.models) ? data.models.length : 0;
        return {
          id: 'gemini' as const,
          label: 'Gemini API',
          labelBn: 'Google Gemini API',
          category: 'ai' as const,
          status: 'connected' as const,
          configured: true,
          active: aiSettings.activeProvider === 'gemini',
          latencyMs,
          message: `সচল (${count} মডেল · ${aiSettings.geminiModel})`,
          meta: aiSettings.geminiModel,
        };
      } catch {
        return {
          id: 'gemini' as const,
          label: 'Gemini API',
          labelBn: 'Google Gemini API',
          category: 'ai' as const,
          status: 'error' as const,
          configured: true,
          active: aiSettings.activeProvider === 'gemini',
          latencyMs: Date.now() - t0,
          message: 'নেটওয়ার্ক বা টাইমআউট ত্রুটি',
          meta: aiSettings.geminiModel,
        };
      }
    };

    const probeMeta = async () => {
      const t0 = Date.now();
      const appId = getPlatformCredential('META_APP_ID');
      const appSecret = getPlatformCredential('META_APP_SECRET');
      if (!appId || !appSecret) {
        return {
          id: 'meta' as const,
          label: 'Meta OAuth & Webhook',
          labelBn: 'Meta / Facebook ওয়েবহুক',
          category: 'meta' as const,
          status: 'unconfigured' as const,
          configured: false,
          active: false,
          latencyMs: Date.now() - t0,
          message: `অনুপস্থিত: ${meta.missingEnvVars.join(', ')}`,
          meta: meta.graphApiVersion,
        };
      }
      try {
        const resp = await fetch(
          `https://graph.facebook.com/${meta.graphApiVersion}/oauth/access_token?client_id=${encodeURIComponent(
            appId
          )}&client_secret=${encodeURIComponent(appSecret)}&grant_type=client_credentials`,
          { signal: AbortSignal.timeout(7_000) }
        );
        const latencyMs = Date.now() - t0;
        if (!resp.ok) {
          return {
            id: 'meta' as const,
            label: 'Meta OAuth & Webhook',
            labelBn: 'Meta / Facebook ওয়েবহুক',
            category: 'meta' as const,
            status: 'error' as const,
            configured: true,
            active: false,
            latencyMs,
            message: `App ID/Secret যাচাই ব্যর্থ (HTTP ${resp.status})`,
            meta: meta.graphApiVersion,
          };
        }
        return {
          id: 'meta' as const,
          label: 'Meta OAuth & Webhook',
          labelBn: 'Meta / Facebook ওয়েবহুক',
          category: 'meta' as const,
          status: wh.metaVerifyTokenConfigured ? ('connected' as const) : ('partial' as const),
          configured: true,
          active: wh.metaVerifyTokenConfigured,
          latencyMs,
          message: wh.metaVerifyTokenConfigured
            ? `OAuth ও Webhook প্রস্তুত (${meta.graphApiVersion})`
            : 'OAuth সচল — Webhook Verify Token বাকি',
          meta: meta.graphApiVersion,
        };
      } catch {
        return {
          id: 'meta' as const,
          label: 'Meta OAuth & Webhook',
          labelBn: 'Meta / Facebook ওয়েবহুক',
          category: 'meta' as const,
          status: 'error' as const,
          configured: true,
          active: false,
          latencyMs: Date.now() - t0,
          message: 'Graph API সংযোগ ব্যর্থ',
          meta: meta.graphApiVersion,
        };
      }
    };

    const probeUddokta = async () => {
      const r = await probePaymentGatewayConnection('uddoktapay');
      return {
        id: 'uddoktapay' as const,
        label: 'UddoktaPay',
        labelBn: 'UddoktaPay গেটওয়ে',
        category: 'payment' as const,
        status: r.status,
        configured: r.status !== 'unconfigured',
        active: r.ok,
        latencyMs: r.latencyMs,
        message: r.message,
        meta: r.mode,
      };
    };

    const probeBkash = async () => {
      const r = await probePaymentGatewayConnection('bkash');
      return {
        id: 'bkash' as const,
        label: 'bKash Checkout',
        labelBn: 'bKash পেমেন্ট গেটওয়ে',
        category: 'payment' as const,
        status: r.status,
        configured: r.status !== 'unconfigured',
        active: r.ok,
        latencyMs: r.latencyMs,
        message: r.message,
        meta: r.mode,
      };
    };

    const probeFirebase = async () => {
      const t0 = Date.now();
      const adminSdk = isAdminFirestoreConfigured();
      try {
        await fsGetDoc(ctx, 'systemConfig/platformSettings').catch(() => null);
        const latencyMs = Date.now() - t0;
        return {
          id: 'firebase' as const,
          label: 'Firebase & Firestore',
          labelBn: 'Firebase ও ডেটাবেস',
          category: 'core' as const,
          status: adminSdk ? ('connected' as const) : ('partial' as const),
          configured: true,
          active: true,
          latencyMs,
          message: adminSdk
            ? `Admin SDK ও Firestore সচল (${latencyMs}ms)`
            : `অ্যাডমিন টোকেন সচল (${latencyMs}ms) — পূর্ণ সার্ভার মোডের জন্য FIREBASE_ADMIN_* ঐচ্ছিক`,
          meta: adminSdk ? 'Admin SDK' : 'Bearer Auth',
        };
      } catch {
        return {
          id: 'firebase' as const,
          label: 'Firebase & Firestore',
          labelBn: 'Firebase ও ডেটাবেস',
          category: 'core' as const,
          status: 'error' as const,
          configured: adminSdk,
          active: false,
          latencyMs: Date.now() - t0,
          message: 'Firestore সংযোগ যাচাই ব্যর্থ',
          meta: adminSdk ? 'Admin SDK' : 'Bearer Auth',
        };
      }
    };

    const services = await Promise.all([
      probeGroq(),
      probeOpenAI(),
      probeGemini(),
      probeMeta(),
      probeUddokta(),
      probeBkash(),
      probeFirebase(),
    ]);

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      checkedAt: new Date().toISOString(),
      services,
    });
  });

  // Owner-Scoped User Credit Balance & Pricing Info
  app.get('/api/user/credits', async (req: Request, res: Response) => {
    const auth = await verifyFirebaseBearerToken(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    try {
      const tenantRes = await resolveTrustedTenantId(auth.uid, auth.rawToken);
      if (!tenantRes.ok) {
        res.status(tenantRes.status).json({ error: tenantRes.error });
        return;
      }
      const tenantId = tenantRes.tenantId;
      const { ctx } = await resolveDataContext(auth.rawToken);
      const [balance, transactions, pricing] = await Promise.all([
        getTenantCreditBalance(ctx, tenantId),
        listTenantCreditTransactions(ctx, tenantId, 60),
        getCreditPricingSettings(ctx),
      ]);
      const unlimitedAIActive = isTenantUnlimitedAIActive(balance);
      const lowBalanceWarning =
        !unlimitedAIActive && balance.availableCredits < pricing.lowBalanceWarningThreshold;

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        balance: {
          ...balance,
          unlimitedAIActive,
        },
        transactions,
        pricing,
        lowBalanceWarning,
      });
    } catch {
      res.status(500).json({ error: 'ক্রেডিট তথ্য লোড করা যায়নি।' });
    }
  });

  // Owner-Scoped User AI Usage History
  app.get('/api/user/usage', async (req: Request, res: Response) => {
    const auth = await verifyFirebaseBearerToken(req);
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    try {
      const tenantRes = await resolveTrustedTenantId(auth.uid, auth.rawToken);
      if (!tenantRes.ok) {
        res.status(tenantRes.status).json({ error: tenantRes.error });
        return;
      }
      const tenantId = tenantRes.tenantId;
      const { ctx } = await resolveDataContext(auth.rawToken);
      const usage = await listAIUsageSummary(ctx, { tenantId, maxRecords: 60 });
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        tenantId,
        totals: usage.totals,
        records: usage.records,
        source: usage.source,
      });
    } catch {
      res.status(500).json({ error: 'AI ব্যবহারের ইতিহাস লোড করা যায়নি।' });
    }
  });
}
