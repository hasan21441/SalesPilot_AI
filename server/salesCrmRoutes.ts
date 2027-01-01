import type { Express, Request, Response } from 'express';
import {
  resolveTrustedTenantId,
  verifyFirebaseBearerToken,
} from './firebaseAuth.ts';
import {
  buildCallerContext,
  fsListCollectionByOwner,
  getAdminContext,
  sanitizeDocId,
  type ServerFirestoreContext,
} from './firestoreAdmin.ts';
import {
  cancelFollowUp,
  computeRealSalesAnalytics,
  computeSocialCommerceIntelligence,
  createOrUpdateLead,
  deleteTenantLead,
  LEAD_STATUSES,
  listTenantFollowUps,
  listTenantLeads,
  optOutCustomer,
  scheduleFollowUpReminder,
  updateLeadRecord,
  type FollowUpChannel,
  type LeadSource,
  type LeadStatus,
} from './salesCrmService.ts';
import {
  buildFacebookMessengerReadiness,
  getInstagramIntegrationReadiness,
} from './instagramService.ts';
import {
  listSafeInstagramAccountsForTenantWithFirestore,
  getDecryptedInstagramTokenWithFirestore,
} from './instagramVault.ts';
import {
  getMetaConfigStatus,
  inspectPageWebhookSubscription,
} from './metaOAuth.ts';
import {
  getDecryptedPageTokenWithFirestore,
  listSafePagesForTenant,
} from './metaTokenVault.ts';
import {
  getPlatformCredential,
  hydratePlatformSecretsFromFirestore,
} from './platformSecretsVault.ts';
import { isGroqConfigured } from './aiProvider.ts';
import { getPlatformSystemSettings } from './systemSettings.ts';

/**
 * Tenant-authenticated REST API routes for the Autonomous AI Sales Agent:
 * - Lead CRM (consent-gated creation, listing, status pipeline updates, deletion, opt-out)
 * - Follow-Up Automation Reminders (schedule, list, cancel)
 * - Real DB Sales Analytics (zero fake data)
 */

const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkTenantRate(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= maxRequests) return false;
  bucket.count += 1;
  return true;
}

async function authenticateTenant(
  req: Request,
  res: Response
): Promise<{
  tenantId: string;
  uid: string;
  ctx: ServerFirestoreContext;
  adminCtx: ServerFirestoreContext | null;
} | null> {
  const authUser = await verifyFirebaseBearerToken(req);
  if (!authUser.ok) {
    res.status(authUser.status).json({ ok: false, error: authUser.error });
    return null;
  }
  const tenantResult = await resolveTrustedTenantId(authUser.uid, authUser.rawToken);
  if (!tenantResult.ok) {
    res.status(tenantResult.status).json({ ok: false, error: tenantResult.error });
    return null;
  }
  const adminCtx = await getAdminContext().catch(() => null);
  const ctx = adminCtx || buildCallerContext(authUser.rawToken);
  return { tenantId: tenantResult.tenantId, uid: authUser.uid, ctx, adminCtx };
}

function safeStr(val: unknown, maxLen: number): string {
  return typeof val === 'string' ? val.trim().slice(0, maxLen) : '';
}

export function registerSalesCrmRoutes(app: Express): void {
  // ---- Leads CRM ----
  app.get('/api/sales/leads', async (req: Request, res: Response) => {
    const auth = await authenticateTenant(req, res);
    if (!auth) return;
    try {
      const leads = await listTenantLeads(auth.tenantId, auth.ctx);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, leads });
    } catch {
      res.status(500).json({ ok: false, error: 'লিড তালিকা লোড করা যায়নি।' });
    }
  });

  app.post('/api/sales/leads', async (req: Request, res: Response) => {
    const auth = await authenticateTenant(req, res);
    if (!auth) return;
    if (!checkTenantRate(`lead_create:${auth.tenantId}`, 40, 60_000)) {
      res.status(429).json({ ok: false, error: 'অল্প সময়ে অনেক বেশি অনুরোধ করা হয়েছে।' });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const statusRaw = safeStr(body.status, 32);
    const sourceRaw = safeStr(body.source, 24).toLowerCase();
    const validSource: LeadSource =
      sourceRaw === 'messenger' ||
      sourceRaw === 'whatsapp' ||
      sourceRaw === 'instagram' ||
      sourceRaw === 'web_chat' ||
      sourceRaw === 'manual'
        ? sourceRaw
        : 'manual';

    try {
      const result = await createOrUpdateLead(
        auth.tenantId,
        {
          customerName: safeStr(body.customerName, 160),
          phone: safeStr(body.phone, 40),
          email: safeStr(body.email, 180),
          interestedProducts: Array.isArray(body.interestedProducts)
            ? body.interestedProducts.filter((x: unknown): x is string => typeof x === 'string')
            : typeof body.interestedProducts === 'string'
              ? body.interestedProducts.split(',').map((s: string) => s.trim()).filter(Boolean)
              : [],
          budget:
            body.budget === null || body.budget === undefined || body.budget === ''
              ? null
              : Number(body.budget),
          requirements: safeStr(body.requirements, 1200),
          source: validSource,
          conversationId: safeStr(body.conversationId, 128),
          conversationSummary: safeStr(body.conversationSummary, 1500),
          status: LEAD_STATUSES.includes(statusRaw as LeadStatus)
            ? (statusRaw as LeadStatus)
            : 'New',
          consentGiven: body.consentGiven === true,
          objectionTags: Array.isArray(body.objectionTags)
            ? body.objectionTags.filter((x: unknown): x is string => typeof x === 'string')
            : [],
          notes: safeStr(body.notes, 1200),
        },
        { ctx: auth.ctx, isManualMerchantEntry: true }
      );

      if (!result.ok) {
        res.status(400).json({ ok: false, code: result.code, error: result.error });
        return;
      }

      res.setHeader('Cache-Control', 'no-store');
      res.status(result.deduplicated ? 200 : 201).json(result);
    } catch {
      res.status(500).json({ ok: false, error: 'লিড সংরক্ষণ করা যায়নি।' });
    }
  });

  app.patch('/api/sales/leads/:leadId', async (req: Request, res: Response) => {
    const auth = await authenticateTenant(req, res);
    if (!auth) return;
    const leadId = sanitizeDocId(safeStr(req.params.leadId, 128));
    if (!leadId) {
      res.status(400).json({ ok: false, error: 'অবৈধ লিড আইডি।' });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const patch: Parameters<typeof updateLeadRecord>[2] = {};
    if (body.customerName !== undefined) patch.customerName = safeStr(body.customerName, 160);
    if (body.phone !== undefined) patch.phone = safeStr(body.phone, 40);
    if (body.email !== undefined) patch.email = safeStr(body.email, 180);
    if (body.requirements !== undefined) patch.requirements = safeStr(body.requirements, 1200);
    if (body.conversationSummary !== undefined) {
      patch.conversationSummary = safeStr(body.conversationSummary, 1500);
    }
    if (body.notes !== undefined) patch.notes = safeStr(body.notes, 1200);
    if (body.budget !== undefined) {
      patch.budget =
        body.budget === null || body.budget === '' ? null : Number(body.budget);
    }
    if (Array.isArray(body.interestedProducts)) {
      patch.interestedProducts = body.interestedProducts.filter(
        (x: unknown): x is string => typeof x === 'string'
      );
    }
    if (Array.isArray(body.objectionTags)) {
      patch.objectionTags = body.objectionTags.filter(
        (x: unknown): x is string => typeof x === 'string'
      );
    }
    if (body.status !== undefined) {
      const s = safeStr(body.status, 32);
      if (!LEAD_STATUSES.includes(s as LeadStatus)) {
        res.status(400).json({ ok: false, error: 'অবৈধ লিড স্ট্যাটাস।' });
        return;
      }
      patch.status = s as LeadStatus;
    }

    try {
      const updated = await updateLeadRecord(auth.tenantId, leadId, patch, auth.ctx);
      if (!updated) {
        res.status(404).json({ ok: false, error: 'লিড পাওয়া যায়নি।' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, lead: updated });
    } catch {
      res.status(500).json({ ok: false, error: 'লিড আপডেট করা যায়নি।' });
    }
  });

  app.delete('/api/sales/leads/:leadId', async (req: Request, res: Response) => {
    const auth = await authenticateTenant(req, res);
    if (!auth) return;
    const leadId = sanitizeDocId(safeStr(req.params.leadId, 128));
    if (!leadId) {
      res.status(400).json({ ok: false, error: 'অবৈধ লিড আইডি।' });
      return;
    }
    try {
      const deleted = await deleteTenantLead(auth.tenantId, leadId, auth.ctx);
      if (!deleted) {
        res.status(404).json({ ok: false, error: 'লিড পাওয়া যায়নি।' });
        return;
      }
      res.json({ ok: true });
    } catch {
      res.status(500).json({ ok: false, error: 'লিড মুছে ফেলা যায়নি।' });
    }
  });

  app.post('/api/sales/leads/:leadId/opt-out', async (req: Request, res: Response) => {
    const auth = await authenticateTenant(req, res);
    if (!auth) return;
    const leadId = sanitizeDocId(safeStr(req.params.leadId, 128));
    if (!leadId) {
      res.status(400).json({ ok: false, error: 'অবৈধ লিড আইডি।' });
      return;
    }
    const reason = safeStr(req.body?.reason, 400) || 'merchant_marked_opt_out';
    try {
      const result = await optOutCustomer(auth.tenantId, { leadId, reason }, auth.ctx);
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch {
      res.status(500).json({ ok: false, error: 'অপ্ট-আউট সংরক্ষণ করা যায়নি।' });
    }
  });

  // ---- Follow-Up Reminders ----
  app.get('/api/sales/follow-ups', async (req: Request, res: Response) => {
    const auth = await authenticateTenant(req, res);
    if (!auth) return;
    try {
      const followUps = await listTenantFollowUps(auth.tenantId, auth.ctx);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, followUps });
    } catch {
      res.status(500).json({ ok: false, error: 'ফলো-আপ তালিকা লোড করা যায়নি।' });
    }
  });

  app.post('/api/sales/follow-ups', async (req: Request, res: Response) => {
    const auth = await authenticateTenant(req, res);
    if (!auth) return;
    if (!checkTenantRate(`followup_create:${auth.tenantId}`, 30, 60_000)) {
      res.status(429).json({ ok: false, error: 'অল্প সময়ে অনেক বেশি অনুরোধ করা হয়েছে।' });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const leadId = sanitizeDocId(safeStr(body.leadId, 128));
    if (!leadId) {
      res.status(400).json({ ok: false, error: 'সঠিক Lead ID দিন।' });
      return;
    }
    const chRaw = safeStr(body.channel, 24).toLowerCase();
    const channel: FollowUpChannel =
      chRaw === 'messenger' ||
      chRaw === 'whatsapp' ||
      chRaw === 'instagram' ||
      chRaw === 'email' ||
      chRaw === 'manual'
        ? chRaw
        : 'manual';

    try {
      const result = await scheduleFollowUpReminder(
        auth.tenantId,
        {
          leadId,
          channel,
          delayMinutes:
            body.delayMinutes !== undefined ? Number(body.delayMinutes) : undefined,
          scheduledAt: safeStr(body.scheduledAt, 64) || undefined,
          messageTemplate: safeStr(body.messageTemplate, 1000) || undefined,
          language:
            body.language === 'en' || body.language === 'banglish' || body.language === 'bn'
              ? body.language
              : 'bn',
        },
        auth.ctx
      );
      if (!result.ok) {
        res.status(400).json(result);
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json(result);
    } catch {
      res.status(500).json({ ok: false, error: 'ফলো-আপ শিডিউল করা যায়নি।' });
    }
  });

  app.post('/api/sales/follow-ups/:followUpId/cancel', async (req: Request, res: Response) => {
    const auth = await authenticateTenant(req, res);
    if (!auth) return;
    const followUpId = sanitizeDocId(safeStr(req.params.followUpId, 128));
    if (!followUpId) {
      res.status(400).json({ ok: false, error: 'অবৈধ Follow-Up ID।' });
      return;
    }
    try {
      const updated = await cancelFollowUp(
        auth.tenantId,
        followUpId,
        safeStr(req.body?.reason, 400) || 'cancelled_by_merchant',
        auth.ctx
      );
      if (!updated) {
        res.status(404).json({ ok: false, error: 'ফলো-আপ পাওয়া যায়নি।' });
        return;
      }
      res.json({ ok: true, followUp: updated });
    } catch {
      res.status(500).json({ ok: false, error: 'ফলো-আপ বাতিল করা যায়নি।' });
    }
  });

  // ---- Real DB Sales Analytics ----
  app.get('/api/sales/analytics', async (req: Request, res: Response) => {
    const auth = await authenticateTenant(req, res);
    if (!auth) return;
    try {
      const analytics = await computeRealSalesAnalytics(auth.tenantId, auth.ctx);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, analytics });
    } catch {
      res.status(500).json({ ok: false, error: 'সেলস অ্যানালিটিক্স লোড করা যায়নি।' });
    }
  });

  // ---- Social Commerce Intelligence (Revenue, Best-Sellers, Platform Sales, LTV, Segments, Abandoned Checkouts) ----
  app.get('/api/sales/intelligence', async (req: Request, res: Response) => {
    const auth = await authenticateTenant(req, res);
    if (!auth) return;
    try {
      const intelligence = await computeSocialCommerceIntelligence(auth.tenantId, auth.ctx);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, intelligence });
    } catch {
      res.status(500).json({ ok: false, error: 'সোশ্যাল কমার্স ইন্টেলিজেন্স লোড করা যায়নি।' });
    }
  });

  // ---- Honest Official Meta Messenger & Instagram Readiness Status (6 Separate Checks) ----
  app.get('/api/meta/channels-status', async (req: Request, res: Response) => {
    const auth = await authenticateTenant(req, res);
    if (!auth) return;
    try {
      await hydratePlatformSecretsFromFirestore(auth.ctx).catch(() => false);
      const metaCfg = getMetaConfigStatus();
      const verifyConfigured = Boolean(getPlatformCredential('META_VERIFY_TOKEN'));
      const appSecretConfigured = Boolean(getPlatformCredential('META_APP_SECRET'));
      const webhookVerified = Boolean(verifyConfigured && appSecretConfigured);
      const groqReady = isGroqConfigured();
      const sysSettings = await getPlatformSystemSettings(auth.ctx).catch(() => null);
      const globalSalesAgentReady =
        groqReady && (!sysSettings || (sysSettings.globalAIEnabled && sysSettings.salesAgentEnabled && !sysSettings.maintenanceMode));

      // ---- 1. Facebook Messenger Real Checks ----
      const vaultFbPages = listSafePagesForTenant(auth.tenantId).filter(
        (p) => p.connectionStatus !== 'Disconnected'
      );
      let fsPagesReadError = '';
      const fsPages = await fsListCollectionByOwner(
        auth.ctx,
        `tenants/${auth.tenantId}/facebookPages`,
        auth.tenantId,
        25
      ).catch((err: unknown) => {
        fsPagesReadError = err instanceof Error ? err.message : 'FIRESTORE_READ_FAILED';
        return [];
      });

      const fbById = new Map<
        string,
        {
          pageId: string;
          connectionStatus: string;
          grantedPermissions: string[];
          aiAgentEnabled: boolean;
        }
      >();
      for (const p of fsPages) {
        const pid = String(p.pageId || p.__id || '').trim();
        const st = String(p.connectionStatus || '');
        if (pid && st !== 'Disconnected') {
          fbById.set(pid, {
            pageId: pid,
            connectionStatus: st,
            grantedPermissions: Array.isArray(p.grantedPermissions)
              ? p.grantedPermissions.map(String)
              : [],
            aiAgentEnabled: st === 'Connected' ? Boolean(p.aiAgentEnabled) : false,
          });
        }
      }
      for (const vp of vaultFbPages) {
        fbById.set(vp.pageId, {
          pageId: vp.pageId,
          connectionStatus: vp.connectionStatus,
          grantedPermissions: vp.grantedPermissions,
          aiAgentEnabled: vp.connectionStatus === 'Connected' ? Boolean(vp.aiAgentEnabled) : false,
        });
      }

      const activeFbPages = Array.from(fbById.values());
      const fbOauthAuthorized = activeFbPages.length > 0;
      const fbValidPages = activeFbPages.filter((p) => p.connectionStatus === 'Connected');
      const fbTokenValid = fbValidPages.length > 0;
      const fbMessagingPerm = fbValidPages.some(
        (p) => p.grantedPermissions.includes('pages_messaging')
      );

      let fbWebhookSubscribed = false;
      let fbTokenReadMissing = false;
      let fbWebhookCheckError = '';
      for (const page of fbValidPages.slice(0, 5)) {
        const token = await getDecryptedPageTokenWithFirestore(
          auth.tenantId,
          page.pageId,
          auth.adminCtx
        ).catch((err: unknown) => {
          fbWebhookCheckError = err instanceof Error ? err.message : 'TOKEN_DECRYPT_FAILED';
          return null;
        });
        if (!token) {
          fbTokenReadMissing = true;
          continue;
        }
        const sub = await inspectPageWebhookSubscription(page.pageId, token).catch(() => null);
        if (sub?.ok && sub.subscribed) {
          fbWebhookSubscribed = true;
          break;
        }
        if (sub && !sub.ok && sub.error) {
          fbWebhookCheckError = sub.error;
        }
      }

      const fbSalesAgentActive =
        globalSalesAgentReady && fbValidPages.some((p) => p.aiAgentEnabled);

      const fbBlockers: string[] = [];
      if (!verifyConfigured) fbBlockers.push('META_VERIFY_TOKEN সেট করা নেই।');
      if (!appSecretConfigured) fbBlockers.push('META_APP_SECRET সেট করা নেই।');
      if (fsPagesReadError && !fbOauthAuthorized) {
        fbBlockers.push('সার্ভার থেকে সংযুক্ত Facebook Page তালিকা পড়া যায়নি (Firebase Admin credentials যাচাই করুন)।');
      } else if (!fbOauthAuthorized) {
        fbBlockers.push('উপরের “Facebook Page সংযোগ করুন” বাটনে ক্লিক করে অন্তত একটি Facebook Page যুক্ত করুন।');
      } else if (!fbTokenValid) {
        fbBlockers.push('সংযুক্ত পেজটির টোকেনের মেয়াদ শেষ বা পুনঃঅনুমোদন প্রয়োজন — পেজ কার্ডে “রি-অথ” করুন।');
      }
      if (fbValidPages.length > 0 && !fbMessagingPerm) {
        fbBlockers.push('pages_messaging পারমিশন অনুপস্থিত — পুনরায় Connect করে সকল পারমিশন অনুমোদন করুন।');
      }
      if (fbValidPages.length > 0 && !fbWebhookSubscribed) {
        if (!auth.adminCtx && fbTokenReadMissing) {
          fbBlockers.push(
            'Vercel/সার্ভারে FIREBASE_ADMIN_PROJECT_ID, FIREBASE_ADMIN_CLIENT_EMAIL ও FIREBASE_ADMIN_PRIVATE_KEY সেট না থাকায় এনক্রিপ্টেড পেজ টোকেন পড়ে Webhook সাবস্ক্রিপশন যাচাই করা যাচ্ছে না।'
          );
        } else if (fbTokenReadMissing) {
          fbBlockers.push(
            'সার্ভার ভল্টে এই পেজের এনক্রিপ্টেড টোকেন পাওয়া যায়নি (TOKEN_ENCRYPTION_KEY নিশ্চিত করে পেজটি পুনরায় সংযোগ করুন)।'
          );
        } else if (fbWebhookCheckError) {
          fbBlockers.push(`Webhook সাবস্ক্রিপশন যাচাই ব্যর্থ: ${fbWebhookCheckError}`);
        } else {
          fbBlockers.push('পেজ কার্ড থেকে “Webhook চালু করুন” বাটনে ক্লিক করে messages ফিল্ড সাবস্ক্রাইব করুন।');
        }
      }
      if (fbValidPages.length > 0 && !fbSalesAgentActive) {
        if (!groqReady) {
          fbBlockers.push('GROQ_API_KEY সেট করা নেই বা নিষ্ক্রিয়।');
        } else if (sysSettings && (!sysSettings.globalAIEnabled || !sysSettings.salesAgentEnabled || sysSettings.maintenanceMode)) {
          fbBlockers.push('সিস্টেম সেটিংসে Global AI / Sales Agent বন্ধ আছে অথবা মেইনটেন্যান্স মোড চালু আছে।');
        } else if (!fbValidPages.some((p) => p.aiAgentEnabled)) {
          fbBlockers.push('পেজ কার্ড থেকে “AI Sales Agent (অটো-রিপ্লাই)” টগলটি চালু করুন।');
        }
      }

      const messenger = buildFacebookMessengerReadiness({
        missingEnvVars: [
          ...metaCfg.missingEnvVars,
          ...(verifyConfigured ? [] : ['META_VERIFY_TOKEN']),
        ],
        requiredPermissions: metaCfg.requiredPermissions,
        oauthAuthorized: fbOauthAuthorized,
        tokenValid: fbTokenValid,
        webhookVerified,
        webhookSubscribed: fbWebhookSubscribed,
        messagingPermissionAvailable: fbMessagingPerm,
        salesAgentActive: fbSalesAgentActive,
        connectedAccountsCount: fbValidPages.length,
        blockers: fbBlockers,
      });

      // ---- 2. Instagram Business Messaging Real Checks ----
      const igAccounts = (
        await listSafeInstagramAccountsForTenantWithFirestore(auth.tenantId, auth.adminCtx).catch(() => [])
      ).filter((a) => a.connectionStatus !== 'Disconnected');

      const igOauthAuthorized = igAccounts.length > 0;
      const igValidAccounts = igAccounts.filter((a) => a.connectionStatus === 'Connected');
      const igTokenValid = igValidAccounts.length > 0;
      const igMessagingPerm = igValidAccounts.some(
        (a) =>
          a.grantedPermissions.includes('instagram_basic') &&
          a.grantedPermissions.includes('instagram_manage_messages')
      );

      let igWebhookSubscribed = false;
      let igTokenMissing = false;
      for (const acct of igValidAccounts.slice(0, 5)) {
        if (acct.webhookSubscribed) {
          igWebhookSubscribed = true;
          break;
        }
        const token = await getDecryptedInstagramTokenWithFirestore(
          auth.tenantId,
          acct.igUserId,
          auth.adminCtx
        ).catch(() => null);
        if (!token) {
          igTokenMissing = true;
          continue;
        }
        if (acct.linkedPageId) {
          const sub = await inspectPageWebhookSubscription(acct.linkedPageId, token).catch(
            () => null
          );
          if (sub?.ok && sub.subscribed) {
            igWebhookSubscribed = true;
            break;
          }
        }
      }

      const igSalesAgentActive =
        globalSalesAgentReady && igValidAccounts.some((a) => a.aiAgentEnabled);

      const igBlockers: string[] = [];
      if (!igOauthAuthorized) {
        if (!auth.adminCtx) {
          igBlockers.push(
            'Vercel/সার্ভারে Firebase Admin credentials না থাকায় সার্ভার ডিরেক্টরি থেকে Instagram অ্যাকাউন্ট পড়া যায় না — অথবা এখনো কোনো Instagram Business অ্যাকাউন্ট সংযুক্ত হয়নি।'
          );
        } else {
          igBlockers.push('উপরের “Instagram সংযোগ করুন” বাটনে ক্লিক করে Facebook Page-এর সাথে যুক্ত Instagram Business অ্যাকাউন্ট যুক্ত করুন।');
        }
      } else if (!igTokenValid) {
        igBlockers.push('সংযুক্ত Instagram অ্যাকাউন্টের টোকেন পুনঃঅনুমোদন প্রয়োজন।');
      }
      if (igValidAccounts.length > 0 && !igMessagingPerm) {
        igBlockers.push('instagram_basic ও instagram_manage_messages পারমিশন অনুমোদন করুন।');
      }
      if (igValidAccounts.length > 0 && !igWebhookSubscribed) {
        igBlockers.push(
          igTokenMissing && !auth.adminCtx
            ? 'Firebase Admin credentials না থাকায় Instagram Webhook সাবস্ক্রিপশন যাচাই করা যাচ্ছে না।'
            : 'Instagram কার্ড থেকে “Webhook চালু করুন” বাটনে ক্লিক করুন।'
        );
      }
      if (igValidAccounts.length > 0 && !igSalesAgentActive && !groqReady) {
        igBlockers.push('GROQ_API_KEY সেট করা নেই বা নিষ্ক্রিয়।');
      }

      const instagram = getInstagramIntegrationReadiness({
        connectedInstagramCount: igValidAccounts.length,
        oauthAuthorized: igOauthAuthorized,
        tokenValid: igTokenValid,
        webhookVerified,
        webhookSubscribed: igWebhookSubscribed,
        messagingPermissionAvailable: igMessagingPerm,
        salesAgentActive: igSalesAgentActive,
        blockers: igBlockers,
      });

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        messenger,
        instagram,
      });
    } catch {
      res.status(500).json({ ok: false, error: 'চ্যানেল স্ট্যাটাস লোড করা যায়নি।' });
    }
  });
}
