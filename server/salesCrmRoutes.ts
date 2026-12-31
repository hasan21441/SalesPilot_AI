import type { Express, Request, Response } from 'express';
import {
  resolveTrustedTenantId,
  verifyFirebaseBearerToken,
} from './firebaseAuth.ts';
import {
  buildCallerContext,
  fsListCollection,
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
import { getInstagramIntegrationReadiness } from './instagramService.ts';
import { getMetaConfigStatus } from './metaOAuth.ts';
import { listSafePagesForTenant } from './metaTokenVault.ts';
import { getPlatformCredential } from './platformSecretsVault.ts';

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
): Promise<{ tenantId: string; uid: string; ctx: ServerFirestoreContext } | null> {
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
  return { tenantId: tenantResult.tenantId, uid: authUser.uid, ctx };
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

  // ---- Honest Official Meta Messenger & Instagram Readiness Status ----
  app.get('/api/meta/channels-status', async (req: Request, res: Response) => {
    const auth = await authenticateTenant(req, res);
    if (!auth) return;
    try {
      const metaCfg = getMetaConfigStatus();
      const verifyConfigured = Boolean(getPlatformCredential('META_VERIFY_TOKEN'));
      const vaultConnectedCount = listSafePagesForTenant(auth.tenantId).filter(
        (p) => p.connectionStatus === 'Connected'
      ).length;
      const fsPages = await fsListCollection(
        auth.ctx,
        `tenants/${auth.tenantId}/facebookPages`,
        25
      ).catch(() => []);
      const fsConnectedCount = fsPages.filter(
        (p) => String(p.connectionStatus || '') === 'Connected'
      ).length;
      const hasConnectedFacebookPage = vaultConnectedCount > 0 || fsConnectedCount > 0;
      const instagram = getInstagramIntegrationReadiness(0);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        messenger: {
          platform: 'facebook_messenger',
          configured: metaCfg.configured,
          webhookVerifyConfigured: verifyConfigured,
          readyForOAuth: metaCfg.readyToConnect,
          status: hasConnectedFacebookPage
            ? 'connected'
            : metaCfg.readyToConnect
            ? 'ready_for_oauth'
            : 'unconfigured',
          graphApiVersion: metaCfg.graphApiVersion,
          redirectUri: metaCfg.redirectUri,
          webhookPath: '/api/webhooks/messenger',
          requiredPermissions: metaCfg.requiredPermissions,
          missingEnvVars: [
            ...metaCfg.missingEnvVars,
            ...(verifyConfigured ? [] : ['META_VERIFY_TOKEN']),
          ],
          appReviewRequirements: [
            'Facebook Page must be linked and authorized via official Meta OAuth.',
            'Meta App Review approval is required for pages_messaging in Live Mode.',
            'Webhook subscription must verify hub.verify_token and X-Hub-Signature-256.',
          ],
        },
        instagram,
      });
    } catch {
      res.status(500).json({ ok: false, error: 'চ্যানেল স্ট্যাটাস লোড করা যায়নি।' });
    }
  });
}
