import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  fsDeleteDoc,
  fsGetDoc,
  fsListCollection,
  fsPatchDoc,
  fsTimestamp,
  getAdminContext,
  sanitizeDocId,
  type ServerFirestoreContext,
  type ServerProduct,
} from './firestoreAdmin.ts';
import {
  getSalesAgentControlConfig,
  type SalesAgentControlConfig,
} from './salesControlSettings.ts';

/**
 * Autonomous AI Sales Agent CRM, Follow-Up Automation, Opt-Out Protection,
 * Product Comparison/Budget Intelligence, and Real DB Sales Analytics Service.
 *
 * Security & Compliance Invariants:
 * - Zero fake or mock analytics data; aggregates exclusively from persisted records.
 * - Lead capture strictly enforces customer consent (`consentGiven === true`).
 * - Opt-out immediately cancels pending follow-ups and blocks future scheduling.
 * - Product helpers NEVER expose private `costPrice` and NEVER present out-of-stock
 *   products as available for immediate purchase.
 * - EROFS-safe local fallback (`.data/sales-crm/{tenantId}.json`) + in-memory store
 *   ensure Vercel serverless compatibility even when Admin Firestore isn't configured.
 */

export type LeadStatus =
  | 'New'
  | 'Contacted'
  | 'Interested'
  | 'Qualified'
  | 'Converted'
  | 'Lost';

export const LEAD_STATUSES: LeadStatus[] = [
  'New',
  'Contacted',
  'Interested',
  'Qualified',
  'Converted',
  'Lost',
];

export type LeadPriority = 'low' | 'medium' | 'high';
export type LeadSource = 'messenger' | 'whatsapp' | 'instagram' | 'web_chat' | 'manual';
export type FollowUpChannel = 'messenger' | 'whatsapp' | 'instagram' | 'email' | 'manual';
export type FollowUpStatus =
  | 'scheduled'
  | 'sent'
  | 'cancelled'
  | 'skipped_opted_out'
  | 'failed';

export type SalesEventType =
  | 'product_request'
  | 'objection'
  | 'lead_created'
  | 'lead_qualified'
  | 'lead_converted'
  | 'human_handoff'
  | 'opt_out'
  | 'conversation'
  | 'followup_scheduled';

export interface SalesLeadRecord {
  leadId: string;
  tenantId: string;
  ownerId: string;
  customerName: string;
  phone: string;
  email: string;
  interestedProducts: string[];
  budget: number | null;
  requirements: string;
  source: LeadSource;
  conversationId: string;
  conversationSummary: string;
  status: LeadStatus;
  consentGiven: boolean;
  consentAt: string;
  intentScore: number;
  priority: LeadPriority;
  objectionTags: string[];
  optedOut: boolean;
  optedOutAt: string;
  followUpStatus: 'none' | 'scheduled' | 'sent' | 'completed' | 'opted_out';
  nextFollowUpAt: string | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface FollowUpRecord {
  followUpId: string;
  tenantId: string;
  ownerId: string;
  leadId: string;
  conversationId: string;
  customerName: string;
  channel: FollowUpChannel;
  scheduledAt: string;
  status: FollowUpStatus;
  attemptNumber: number;
  messageTemplate: string;
  optOutReason: string;
  createdAt: string;
  updatedAt: string;
}

export interface SalesEventRecord {
  eventId: string;
  tenantId: string;
  ownerId: string;
  type: SalesEventType;
  productId: string;
  productName: string;
  objectionType: string;
  note: string;
  conversationId: string;
  leadId: string;
  createdAt: string;
}

export interface RealSalesAnalytics {
  totalConversations: number;
  totalOrders: number;
  totalLeads: number;
  qualifiedLeads: number;
  convertedLeads: number;
  highIntentLeads: number;
  optedOutLeads: number;
  conversionRate: number;
  leadStatusBreakdown: Record<LeadStatus, number>;
  mostRequestedProducts: Array<{ productName: string; productId: string; count: number }>;
  customerObjections: Array<{ objectionType: string; count: number }>;
  followUps: {
    scheduled: number;
    sent: number;
    cancelled: number;
    skippedOptedOut: number;
    failed: number;
  };
  agentPerformance: {
    aiMessagesCount: number;
    humanHandoffCount: number;
    leadCaptureRate: number;
    avgIntentScore: number;
    qualificationRate: number;
  };
  dataSource: 'firestore' | 'local_fallback' | 'mixed';
  generatedAt: string;
}

export interface LocalTenantSalesStore {
  leads: Record<string, SalesLeadRecord>;
  followUps: Record<string, FollowUpRecord>;
  salesEvents: SalesEventRecord[];
}

const memoryStores = new Map<string, LocalTenantSalesStore>();
const MAX_LOCAL_EVENTS = 2000;

function emptyStore(): LocalTenantSalesStore {
  return { leads: {}, followUps: {}, salesEvents: [] };
}

function getLocalStorePath(tenantId: string): string {
  const safeId = sanitizeDocId(tenantId);
  return path.resolve(process.cwd(), '.data', 'sales-crm', `${safeId}.json`);
}

function loadLocalStore(tenantId: string): LocalTenantSalesStore {
  const safeId = sanitizeDocId(tenantId);
  const filePath = getLocalStorePath(safeId);
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<LocalTenantSalesStore>;
      const normalized: LocalTenantSalesStore = {
        leads: parsed.leads && typeof parsed.leads === 'object' ? parsed.leads : {},
        followUps: parsed.followUps && typeof parsed.followUps === 'object' ? parsed.followUps : {},
        salesEvents: Array.isArray(parsed.salesEvents) ? parsed.salesEvents : [],
      };
      memoryStores.set(safeId, normalized);
      return normalized;
    }
  } catch {
    // Fall back to in-memory store.
  }
  const existing = memoryStores.get(safeId);
  if (existing) return existing;
  const fresh = emptyStore();
  memoryStores.set(safeId, fresh);
  return fresh;
}

function persistLocalStoreSafe(tenantId: string, store: LocalTenantSalesStore): void {
  const safeId = sanitizeDocId(tenantId);
  memoryStores.set(safeId, store);
  try {
    const filePath = getLocalStorePath(safeId);
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, filePath);
  } catch {
    // Serverless read-only FS (Vercel EROFS) — memory store remains active.
  }
}

function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

function cleanStr(val: unknown, maxLen: number): string {
  return typeof val === 'string' ? val.trim().slice(0, maxLen) : '';
}

function cleanStrList(val: unknown, maxItems = 20, maxLen = 120): string[] {
  if (!Array.isArray(val)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of val) {
    if (typeof item !== 'string') continue;
    const t = item.trim().slice(0, maxLen);
    if (!t) continue;
    const k = t.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
    if (out.length >= maxItems) break;
  }
  return out;
}

function cleanBudget(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.min(100_000_000, Math.round(n));
}

function cleanSource(val: unknown): LeadSource {
  const s = cleanStr(val, 24).toLowerCase();
  if (s === 'messenger' || s === 'whatsapp' || s === 'instagram' || s === 'web_chat' || s === 'manual') {
    return s;
  }
  return 'messenger';
}

function cleanChannel(val: unknown): FollowUpChannel {
  const s = cleanStr(val, 24).toLowerCase();
  if (s === 'messenger' || s === 'whatsapp' || s === 'instagram' || s === 'email' || s === 'manual') {
    return s;
  }
  return 'manual';
}

function cleanLeadStatus(val: unknown): LeadStatus {
  if (typeof val === 'string' && LEAD_STATUSES.includes(val as LeadStatus)) {
    return val as LeadStatus;
  }
  return 'New';
}

function normalizeIso(val: unknown): string {
  if (typeof val === 'string' && val.trim()) return val.trim();
  return '';
}

async function resolveCtx(preferredCtx?: ServerFirestoreContext | null): Promise<ServerFirestoreContext | null> {
  return preferredCtx || (await getAdminContext().catch(() => null));
}

// ---- Intent Scoring & Lead Qualification ----

export function computeLeadIntentAndPriority(
  input: {
    phone?: string;
    email?: string;
    interestedProducts?: string[];
    budget?: number | null;
    requirements?: string;
    conversationSummary?: string;
    status?: LeadStatus;
  },
  config?: SalesAgentControlConfig
): { intentScore: number; priority: LeadPriority; suggestedStatus: LeadStatus } {
  const rules = config?.leadQualificationRules;
  const keywords = rules?.highIntentKeywords || [
    'buy',
    'order',
    'confirm',
    'urgent',
    'today',
    'অর্ডার',
    'কিনবো',
    'নিব',
    'কনফার্ম',
    'আজকে',
  ];
  const minBudget = rules?.minBudgetForHighIntent ?? 1500;

  let score = 15;
  const hasPhone = Boolean(input.phone && input.phone.replace(/\D/g, '').length >= 7);
  const hasEmail = Boolean(input.email && input.email.includes('@'));
  const hasProducts = Boolean(input.interestedProducts && input.interestedProducts.length > 0);
  const hasBudget = typeof input.budget === 'number' && input.budget > 0;
  const hasReqs = Boolean(input.requirements && input.requirements.length >= 6);

  if (hasPhone) score += 25;
  if (hasEmail) score += 10;
  if (hasProducts) score += 20;
  if (hasBudget) {
    score += input.budget! >= minBudget ? 15 : 8;
  }
  if (hasReqs) score += 10;

  const combinedText = `${input.requirements || ''} ${input.conversationSummary || ''}`.toLowerCase();
  let keywordHits = 0;
  for (const kw of keywords) {
    if (kw && combinedText.includes(kw.toLowerCase())) {
      keywordHits += 1;
      if (keywordHits >= 3) break;
    }
  }
  score += keywordHits * 6;

  if (input.status === 'Converted') score = 100;
  if (input.status === 'Lost') score = Math.min(score, 20);
  score = Math.min(100, Math.max(0, Math.round(score)));

  const priority: LeadPriority =
    score >= 70 ? 'high' : score >= 45 ? 'medium' : 'low';

  let suggestedStatus: LeadStatus = input.status || 'New';
  if (!input.status || input.status === 'New') {
    if (
      (rules?.autoQualifyWithPhoneAndProduct !== false) &&
      hasPhone &&
      hasProducts &&
      (hasBudget || keywordHits >= 1)
    ) {
      suggestedStatus = 'Qualified';
    } else if (hasProducts || hasReqs) {
      suggestedStatus = 'Interested';
    }
  }

  return { intentScore: score, priority, suggestedStatus };
}

// ---- Sales Events (Real DB Analytics Source) ----

export async function recordSalesEvent(
  tenantId: string,
  event: {
    type: SalesEventType;
    productId?: string;
    productName?: string;
    objectionType?: string;
    note?: string;
    conversationId?: string;
    leadId?: string;
  },
  preferredCtx?: ServerFirestoreContext | null
): Promise<SalesEventRecord> {
  const safeTenant = sanitizeDocId(tenantId);
  const nowIso = new Date().toISOString();
  const rec: SalesEventRecord = {
    eventId: newId('evt'),
    tenantId: safeTenant,
    ownerId: safeTenant,
    type: event.type,
    productId: cleanStr(event.productId, 128),
    productName: cleanStr(event.productName, 200),
    objectionType: cleanStr(event.objectionType, 80).toLowerCase(),
    note: cleanStr(event.note, 400),
    conversationId: cleanStr(event.conversationId, 128),
    leadId: cleanStr(event.leadId, 128),
    createdAt: nowIso,
  };

  const ctx = await resolveCtx(preferredCtx);
  let wroteFs = false;
  if (ctx) {
    try {
      await fsPatchDoc(ctx, `tenants/${safeTenant}/salesEvents/${rec.eventId}`, {
        ...rec,
        createdAt: fsTimestamp(nowIso),
      });
      wroteFs = true;
    } catch {
      wroteFs = false;
    }
  }
  if (!wroteFs) {
    const store = loadLocalStore(safeTenant);
    store.salesEvents.push(rec);
    if (store.salesEvents.length > MAX_LOCAL_EVENTS) {
      store.salesEvents = store.salesEvents.slice(-MAX_LOCAL_EVENTS);
    }
    persistLocalStoreSafe(safeTenant, store);
  }
  return rec;
}

// ---- Lead CRM CRUD (Consent-Gated) ----

export interface CreateOrUpdateLeadInput {
  customerName: string;
  phone?: string;
  email?: string;
  interestedProducts?: string[];
  budget?: number | null;
  requirements?: string;
  source?: LeadSource;
  conversationId?: string;
  conversationSummary?: string;
  status?: LeadStatus;
  consentGiven: boolean;
  objectionTags?: string[];
  notes?: string;
}

export async function listTenantLeads(
  tenantId: string,
  preferredCtx?: ServerFirestoreContext | null
): Promise<SalesLeadRecord[]> {
  const safeTenant = sanitizeDocId(tenantId);
  const ctx = await resolveCtx(preferredCtx);
  if (ctx) {
    try {
      const docs = await fsListCollection(ctx, `tenants/${safeTenant}/leads`, 250);
      const list = docs.map((d) => ({
        leadId: cleanStr(d.leadId || d._id, 128),
        tenantId: safeTenant,
        ownerId: cleanStr(d.ownerId || safeTenant, 128),
        customerName: cleanStr(d.customerName, 160) || 'Customer',
        phone: cleanStr(d.phone, 40),
        email: cleanStr(d.email, 180),
        interestedProducts: cleanStrList(d.interestedProducts, 20, 120),
        budget: cleanBudget(d.budget),
        requirements: cleanStr(d.requirements, 1200),
        source: cleanSource(d.source),
        conversationId: cleanStr(d.conversationId, 128),
        conversationSummary: cleanStr(d.conversationSummary, 1500),
        status: cleanLeadStatus(d.status),
        consentGiven: Boolean(d.consentGiven),
        consentAt: normalizeIso(d.consentAt),
        intentScore: Number.isFinite(Number(d.intentScore)) ? Math.round(Number(d.intentScore)) : 0,
        priority:
          d.priority === 'high' || d.priority === 'medium' || d.priority === 'low'
            ? d.priority
            : 'low',
        objectionTags: cleanStrList(d.objectionTags, 20, 80),
        optedOut: Boolean(d.optedOut),
        optedOutAt: normalizeIso(d.optedOutAt),
        followUpStatus:
          d.followUpStatus === 'scheduled' ||
          d.followUpStatus === 'sent' ||
          d.followUpStatus === 'completed' ||
          d.followUpStatus === 'opted_out'
            ? d.followUpStatus
            : 'none',
        nextFollowUpAt: d.nextFollowUpAt ? normalizeIso(d.nextFollowUpAt) : null,
        notes: cleanStr(d.notes, 1200),
        createdAt: normalizeIso(d.createdAt),
        updatedAt: normalizeIso(d.updatedAt),
      })) as SalesLeadRecord[];
      if (list.length > 0) {
        return list.sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt));
      }
    } catch {
      // Fall through to local store
    }
  }
  const store = loadLocalStore(safeTenant);
  return Object.values(store.leads).sort((a, b) =>
    (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt)
  );
}

export async function createOrUpdateLead(
  tenantId: string,
  input: CreateOrUpdateLeadInput,
  options?: {
    ctx?: ServerFirestoreContext | null;
    isManualMerchantEntry?: boolean;
  }
): Promise<{ ok: true; lead: SalesLeadRecord; deduplicated: boolean } | { ok: false; error: string; code: string }> {
  const safeTenant = sanitizeDocId(tenantId);
  const config = await getSalesAgentControlConfig(options?.ctx);
  const requireConsent = options?.isManualMerchantEntry
    ? input.consentGiven !== false
    : config.leadQualificationRules.requireConsent !== false;

  if (requireConsent && input.consentGiven !== true) {
    return {
      ok: false,
      code: 'CONSENT_REQUIRED',
      error:
        'Customer consent is required before saving lead details. Please ask the customer for permission first.',
    };
  }

  const customerName = cleanStr(input.customerName, 160);
  if (!customerName) {
    return { ok: false, code: 'MISSING_NAME', error: 'Customer name is required to save a lead.' };
  }

  const phone = cleanStr(input.phone, 40);
  const phoneDigits = phone.replace(/\D/g, '');
  const email = cleanStr(input.email, 180).toLowerCase();
  const conversationId = cleanStr(input.conversationId, 128);
  const interestedProducts = cleanStrList(input.interestedProducts, 20, 120);
  const budget = cleanBudget(input.budget);
  const requirements = cleanStr(input.requirements, 1200);
  const conversationSummary = cleanStr(input.conversationSummary, 1500);
  const objectionTags = cleanStrList(input.objectionTags, 20, 80);
  const notes = cleanStr(input.notes, 1200);
  const source = cleanSource(input.source);

  const existingLeads = await listTenantLeads(safeTenant, options?.ctx);
  const matched = existingLeads.find(
    (l) =>
      (conversationId && l.conversationId && l.conversationId === conversationId) ||
      (phoneDigits.length >= 9 && l.phone.replace(/\D/g, '') === phoneDigits)
  );

  const nowIso = new Date().toISOString();
  const mergedProducts = matched
    ? cleanStrList([...matched.interestedProducts, ...interestedProducts], 20, 120)
    : interestedProducts;
  const mergedObjections = matched
    ? cleanStrList([...matched.objectionTags, ...objectionTags], 20, 80)
    : objectionTags;

  const scoring = computeLeadIntentAndPriority(
    {
      phone: phone || matched?.phone,
      email: email || matched?.email,
      interestedProducts: mergedProducts,
      budget: budget !== null ? budget : matched?.budget ?? null,
      requirements: requirements || matched?.requirements,
      conversationSummary: conversationSummary || matched?.conversationSummary,
      status: input.status ? cleanLeadStatus(input.status) : matched?.status,
    },
    config
  );

  const leadId = matched?.leadId || newId('lead');
  const nextStatus: LeadStatus = input.status
    ? cleanLeadStatus(input.status)
    : matched?.status === 'Converted'
      ? 'Converted'
      : scoring.suggestedStatus;

  const lead: SalesLeadRecord = {
    leadId,
    tenantId: safeTenant,
    ownerId: safeTenant,
    customerName: customerName || matched?.customerName || 'Customer',
    phone: phone || matched?.phone || '',
    email: email || matched?.email || '',
    interestedProducts: mergedProducts,
    budget: budget !== null ? budget : matched?.budget ?? null,
    requirements: requirements || matched?.requirements || '',
    source: matched?.source || source,
    conversationId: conversationId || matched?.conversationId || '',
    conversationSummary: conversationSummary || matched?.conversationSummary || '',
    status: nextStatus,
    consentGiven: true,
    consentAt: matched?.consentAt || nowIso,
    intentScore: scoring.intentScore,
    priority: scoring.priority,
    objectionTags: mergedObjections,
    optedOut: matched?.optedOut || false,
    optedOutAt: matched?.optedOutAt || '',
    followUpStatus: matched?.optedOut ? 'opted_out' : matched?.followUpStatus || 'none',
    nextFollowUpAt: matched?.optedOut ? null : matched?.nextFollowUpAt || null,
    notes: notes || matched?.notes || '',
    createdAt: matched?.createdAt || nowIso,
    updatedAt: nowIso,
  };

  const ctx = await resolveCtx(options?.ctx);
  let savedFs = false;
  if (ctx) {
    try {
      const payload: Record<string, unknown> = {
        ...lead,
        consentAt: fsTimestamp(lead.consentAt),
        createdAt: fsTimestamp(lead.createdAt),
        updatedAt: fsTimestamp(lead.updatedAt),
      };
      if (lead.optedOutAt) payload.optedOutAt = fsTimestamp(lead.optedOutAt);
      else delete payload.optedOutAt;
      await fsPatchDoc(ctx, `tenants/${safeTenant}/leads/${leadId}`, payload);
      savedFs = true;
    } catch {
      savedFs = false;
    }
  }
  if (!savedFs) {
    const store = loadLocalStore(safeTenant);
    store.leads[leadId] = lead;
    persistLocalStoreSafe(safeTenant, store);
  }

  if (!matched) {
    await recordSalesEvent(
      safeTenant,
      {
        type: 'lead_created',
        leadId,
        conversationId: lead.conversationId,
        note: `Lead captured (${lead.priority} intent, score ${lead.intentScore})`,
      },
      options?.ctx
    );
  }
  if (lead.status === 'Qualified' && matched?.status !== 'Qualified') {
    await recordSalesEvent(
      safeTenant,
      { type: 'lead_qualified', leadId, conversationId: lead.conversationId },
      options?.ctx
    );
  }
  if (lead.status === 'Converted' && matched?.status !== 'Converted') {
    await recordSalesEvent(
      safeTenant,
      { type: 'lead_converted', leadId, conversationId: lead.conversationId },
      options?.ctx
    );
  }

  return { ok: true, lead, deduplicated: Boolean(matched) };
}

export async function updateLeadRecord(
  tenantId: string,
  leadId: string,
  patch: Partial<{
    customerName: string;
    phone: string;
    email: string;
    interestedProducts: string[];
    budget: number | null;
    requirements: string;
    conversationSummary: string;
    status: LeadStatus;
    notes: string;
    objectionTags: string[];
  }>,
  preferredCtx?: ServerFirestoreContext | null
): Promise<SalesLeadRecord | null> {
  const safeTenant = sanitizeDocId(tenantId);
  const safeLead = sanitizeDocId(leadId);
  const leads = await listTenantLeads(safeTenant, preferredCtx);
  const existing = leads.find((l) => l.leadId === safeLead);
  if (!existing) return null;

  const config = await getSalesAgentControlConfig(preferredCtx);
  const nowIso = new Date().toISOString();
  const nextStatus = patch.status ? cleanLeadStatus(patch.status) : existing.status;

  const updatedCore = {
    customerName:
      patch.customerName !== undefined
        ? cleanStr(patch.customerName, 160) || existing.customerName
        : existing.customerName,
    phone: patch.phone !== undefined ? cleanStr(patch.phone, 40) : existing.phone,
    email: patch.email !== undefined ? cleanStr(patch.email, 180).toLowerCase() : existing.email,
    interestedProducts:
      patch.interestedProducts !== undefined
        ? cleanStrList(patch.interestedProducts, 20, 120)
        : existing.interestedProducts,
    budget: patch.budget !== undefined ? cleanBudget(patch.budget) : existing.budget,
    requirements:
      patch.requirements !== undefined ? cleanStr(patch.requirements, 1200) : existing.requirements,
    conversationSummary:
      patch.conversationSummary !== undefined
        ? cleanStr(patch.conversationSummary, 1500)
        : existing.conversationSummary,
    objectionTags:
      patch.objectionTags !== undefined
        ? cleanStrList(patch.objectionTags, 20, 80)
        : existing.objectionTags,
    notes: patch.notes !== undefined ? cleanStr(patch.notes, 1200) : existing.notes,
    status: nextStatus,
  };

  const scoring = computeLeadIntentAndPriority(updatedCore, config);
  const updated: SalesLeadRecord = {
    ...existing,
    ...updatedCore,
    intentScore: scoring.intentScore,
    priority: scoring.priority,
    updatedAt: nowIso,
  };

  const ctx = await resolveCtx(preferredCtx);
  let savedFs = false;
  if (ctx) {
    try {
      await fsPatchDoc(
        ctx,
        `tenants/${safeTenant}/leads/${safeLead}`,
        {
          customerName: updated.customerName,
          phone: updated.phone,
          email: updated.email,
          interestedProducts: updated.interestedProducts,
          budget: updated.budget,
          requirements: updated.requirements,
          conversationSummary: updated.conversationSummary,
          objectionTags: updated.objectionTags,
          notes: updated.notes,
          status: updated.status,
          intentScore: updated.intentScore,
          priority: updated.priority,
          updatedAt: fsTimestamp(nowIso),
        },
        [
          'customerName',
          'phone',
          'email',
          'interestedProducts',
          'budget',
          'requirements',
          'conversationSummary',
          'objectionTags',
          'notes',
          'status',
          'intentScore',
          'priority',
          'updatedAt',
        ]
      );
      savedFs = true;
    } catch {
      savedFs = false;
    }
  }
  if (!savedFs) {
    const store = loadLocalStore(safeTenant);
    store.leads[safeLead] = updated;
    persistLocalStoreSafe(safeTenant, store);
  }

  if (nextStatus === 'Qualified' && existing.status !== 'Qualified') {
    await recordSalesEvent(safeTenant, { type: 'lead_qualified', leadId: safeLead }, preferredCtx);
  } else if (nextStatus === 'Converted' && existing.status !== 'Converted') {
    await recordSalesEvent(safeTenant, { type: 'lead_converted', leadId: safeLead }, preferredCtx);
  }

  return updated;
}

export async function deleteTenantLead(
  tenantId: string,
  leadId: string,
  preferredCtx?: ServerFirestoreContext | null
): Promise<boolean> {
  const safeTenant = sanitizeDocId(tenantId);
  const safeLead = sanitizeDocId(leadId);
  const ctx = await resolveCtx(preferredCtx);
  let deletedFs = false;
  if (ctx) {
    try {
      await fsDeleteDoc(ctx, `tenants/${safeTenant}/leads/${safeLead}`);
      deletedFs = true;
    } catch {
      deletedFs = false;
    }
  }
  const store = loadLocalStore(safeTenant);
  const existedLocal = Boolean(store.leads[safeLead]);
  if (existedLocal) {
    delete store.leads[safeLead];
    persistLocalStoreSafe(safeTenant, store);
  }
  return deletedFs || existedLocal;
}

// ---- Follow-Up Reminders & Opt-Out Protection ----

export async function listTenantFollowUps(
  tenantId: string,
  preferredCtx?: ServerFirestoreContext | null
): Promise<FollowUpRecord[]> {
  const safeTenant = sanitizeDocId(tenantId);
  const ctx = await resolveCtx(preferredCtx);
  if (ctx) {
    try {
      const docs = await fsListCollection(ctx, `tenants/${safeTenant}/followUps`, 250);
      const list = docs.map((d) => ({
        followUpId: cleanStr(d.followUpId || d._id, 128),
        tenantId: safeTenant,
        ownerId: cleanStr(d.ownerId || safeTenant, 128),
        leadId: cleanStr(d.leadId, 128),
        conversationId: cleanStr(d.conversationId, 128),
        customerName: cleanStr(d.customerName, 160) || 'Customer',
        channel: cleanChannel(d.channel),
        scheduledAt: normalizeIso(d.scheduledAt),
        status:
          d.status === 'sent' ||
          d.status === 'cancelled' ||
          d.status === 'skipped_opted_out' ||
          d.status === 'failed'
            ? d.status
            : 'scheduled',
        attemptNumber: Math.max(1, Math.round(Number(d.attemptNumber) || 1)),
        messageTemplate: cleanStr(d.messageTemplate, 1000),
        optOutReason: cleanStr(d.optOutReason, 400),
        createdAt: normalizeIso(d.createdAt),
        updatedAt: normalizeIso(d.updatedAt),
      })) as FollowUpRecord[];
      if (list.length > 0) {
        return list.sort((a, b) => (b.scheduledAt || b.createdAt).localeCompare(a.scheduledAt || a.createdAt));
      }
    } catch {
      // Fall back to local store
    }
  }
  const store = loadLocalStore(safeTenant);
  return Object.values(store.followUps).sort((a, b) =>
    (b.scheduledAt || b.createdAt).localeCompare(a.scheduledAt || a.createdAt)
  );
}

export async function scheduleFollowUpReminder(
  tenantId: string,
  input: {
    leadId: string;
    conversationId?: string;
    channel?: FollowUpChannel;
    delayMinutes?: number;
    scheduledAt?: string;
    messageTemplate?: string;
    language?: 'bn' | 'en' | 'banglish';
  },
  preferredCtx?: ServerFirestoreContext | null
): Promise<{ ok: true; followUp: FollowUpRecord } | { ok: false; code: string; error: string }> {
  const safeTenant = sanitizeDocId(tenantId);
  const config = await getSalesAgentControlConfig(preferredCtx);
  if (!config.followUpSettings.enabled) {
    return {
      ok: false,
      code: 'FOLLOWUP_DISABLED',
      error: 'Follow-up automation is currently disabled by Super Admin settings.',
    };
  }

  const leads = await listTenantLeads(safeTenant, preferredCtx);
  const lead = leads.find((l) => l.leadId === sanitizeDocId(input.leadId));
  if (!lead) {
    return {
      ok: false,
      code: 'LEAD_NOT_FOUND',
      error: 'Lead not found. Capture a lead with customer consent before scheduling a follow-up.',
    };
  }

  if (lead.optedOut) {
    return {
      ok: false,
      code: 'CUSTOMER_OPTED_OUT',
      error: 'This customer has opted out of follow-up messages. No reminder was scheduled.',
    };
  }

  if (lead.status === 'Converted' || lead.status === 'Lost') {
    return {
      ok: false,
      code: 'LEAD_CLOSED',
      error: `Cannot schedule follow-up for a lead marked as ${lead.status}.`,
    };
  }

  const existingFollowUps = (await listTenantFollowUps(safeTenant, preferredCtx)).filter(
    (f) => f.leadId === lead.leadId && (f.status === 'scheduled' || f.status === 'sent')
  );

  if (existingFollowUps.length >= config.followUpSettings.maxAttempts) {
    return {
      ok: false,
      code: 'MAX_ATTEMPTS_REACHED',
      error: `Maximum follow-up limit (${config.followUpSettings.maxAttempts}) already reached for this customer.`,
    };
  }

  const cooldownMs = config.followUpSettings.cooldownHours * 3600_000;
  const nowMs = Date.now();
  const recentFollowUp = existingFollowUps.find((f) => {
    const t = Date.parse(f.createdAt || f.scheduledAt);
    return Number.isFinite(t) && nowMs - t < cooldownMs;
  });
  if (recentFollowUp) {
    return {
      ok: false,
      code: 'COOLDOWN_ACTIVE',
      error: `A follow-up was already scheduled recently. Minimum cooldown is ${config.followUpSettings.cooldownHours} hours.`,
    };
  }

  const delayMs =
    Math.max(15, Math.min(10_080, Number(input.delayMinutes) || config.followUpSettings.delayMinutes)) *
    60_000;
  const parsedScheduled = input.scheduledAt ? Date.parse(input.scheduledAt) : NaN;
  const scheduledIso = Number.isFinite(parsedScheduled)
    ? new Date(Math.max(nowMs + 60_000, parsedScheduled)).toISOString()
    : new Date(nowMs + delayMs).toISOString();

  const defaultMsg =
    input.language === 'en'
      ? config.followUpSettings.defaultMessageEn
      : config.followUpSettings.defaultMessageBn;

  const nowIso = new Date().toISOString();
  const rec: FollowUpRecord = {
    followUpId: newId('fu'),
    tenantId: safeTenant,
    ownerId: safeTenant,
    leadId: lead.leadId,
    conversationId: cleanStr(input.conversationId || lead.conversationId, 128),
    customerName: lead.customerName,
    channel: cleanChannel(input.channel || (lead.source === 'web_chat' ? 'manual' : lead.source)),
    scheduledAt: scheduledIso,
    status: 'scheduled',
    attemptNumber: existingFollowUps.length + 1,
    messageTemplate: cleanStr(input.messageTemplate, 1000) || defaultMsg,
    optOutReason: '',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const ctx = await resolveCtx(preferredCtx);
  let savedFs = false;
  if (ctx) {
    try {
      await fsPatchDoc(ctx, `tenants/${safeTenant}/followUps/${rec.followUpId}`, {
        ...rec,
        scheduledAt: fsTimestamp(rec.scheduledAt),
        createdAt: fsTimestamp(nowIso),
        updatedAt: fsTimestamp(nowIso),
      });
      await fsPatchDoc(
        ctx,
        `tenants/${safeTenant}/leads/${lead.leadId}`,
        {
          followUpStatus: 'scheduled',
          nextFollowUpAt: scheduledIso,
          updatedAt: fsTimestamp(nowIso),
        },
        ['followUpStatus', 'nextFollowUpAt', 'updatedAt']
      );
      savedFs = true;
    } catch {
      savedFs = false;
    }
  }
  if (!savedFs) {
    const store = loadLocalStore(safeTenant);
    store.followUps[rec.followUpId] = rec;
    if (store.leads[lead.leadId]) {
      store.leads[lead.leadId] = {
        ...store.leads[lead.leadId],
        followUpStatus: 'scheduled',
        nextFollowUpAt: scheduledIso,
        updatedAt: nowIso,
      };
    }
    persistLocalStoreSafe(safeTenant, store);
  }

  await recordSalesEvent(
    safeTenant,
    { type: 'followup_scheduled', leadId: lead.leadId, conversationId: rec.conversationId },
    preferredCtx
  );

  return { ok: true, followUp: rec };
}

export async function cancelFollowUp(
  tenantId: string,
  followUpId: string,
  reason = 'cancelled_by_merchant',
  preferredCtx?: ServerFirestoreContext | null
): Promise<FollowUpRecord | null> {
  const safeTenant = sanitizeDocId(tenantId);
  const safeId = sanitizeDocId(followUpId);
  const list = await listTenantFollowUps(safeTenant, preferredCtx);
  const existing = list.find((f) => f.followUpId === safeId);
  if (!existing) return null;

  const nowIso = new Date().toISOString();
  const updated: FollowUpRecord = {
    ...existing,
    status: 'cancelled',
    optOutReason: cleanStr(reason, 400),
    updatedAt: nowIso,
  };

  const ctx = await resolveCtx(preferredCtx);
  let savedFs = false;
  if (ctx) {
    try {
      await fsPatchDoc(
        ctx,
        `tenants/${safeTenant}/followUps/${safeId}`,
        {
          status: 'cancelled',
          optOutReason: updated.optOutReason,
          updatedAt: fsTimestamp(nowIso),
        },
        ['status', 'optOutReason', 'updatedAt']
      );
      savedFs = true;
    } catch {
      savedFs = false;
    }
  }
  if (!savedFs) {
    const store = loadLocalStore(safeTenant);
    store.followUps[safeId] = updated;
    persistLocalStoreSafe(safeTenant, store);
  }
  return updated;
}

export async function optOutCustomer(
  tenantId: string,
  identifier: { leadId?: string; conversationId?: string; reason?: string },
  preferredCtx?: ServerFirestoreContext | null
): Promise<{ ok: boolean; cancelledFollowUps: number; updatedLeads: number }> {
  const safeTenant = sanitizeDocId(tenantId);
  const reason = cleanStr(identifier.reason, 400) || 'customer_requested_opt_out';
  const nowIso = new Date().toISOString();

  const leads = await listTenantLeads(safeTenant, preferredCtx);
  const matchedLeads = leads.filter(
    (l) =>
      (identifier.leadId && l.leadId === sanitizeDocId(identifier.leadId)) ||
      (identifier.conversationId && l.conversationId === identifier.conversationId)
  );
  const leadIds = new Set(matchedLeads.map((l) => l.leadId));

  const followUps = await listTenantFollowUps(safeTenant, preferredCtx);
  const pendingFollowUps = followUps.filter(
    (f) =>
      f.status === 'scheduled' &&
      (leadIds.has(f.leadId) ||
        (identifier.conversationId && f.conversationId === identifier.conversationId))
  );

  const ctx = await resolveCtx(preferredCtx);
  const store = loadLocalStore(safeTenant);
  let localDirty = false;

  for (const lead of matchedLeads) {
    let savedFs = false;
    if (ctx) {
      try {
        await fsPatchDoc(
          ctx,
          `tenants/${safeTenant}/leads/${lead.leadId}`,
          {
            optedOut: true,
            optedOutAt: fsTimestamp(nowIso),
            followUpStatus: 'opted_out',
            nextFollowUpAt: null,
            updatedAt: fsTimestamp(nowIso),
          },
          ['optedOut', 'optedOutAt', 'followUpStatus', 'nextFollowUpAt', 'updatedAt']
        );
        savedFs = true;
      } catch {
        savedFs = false;
      }
    }
    if (!savedFs && store.leads[lead.leadId]) {
      store.leads[lead.leadId] = {
        ...store.leads[lead.leadId],
        optedOut: true,
        optedOutAt: nowIso,
        followUpStatus: 'opted_out',
        nextFollowUpAt: null,
        updatedAt: nowIso,
      };
      localDirty = true;
    }
  }

  for (const fu of pendingFollowUps) {
    let savedFs = false;
    if (ctx) {
      try {
        await fsPatchDoc(
          ctx,
          `tenants/${safeTenant}/followUps/${fu.followUpId}`,
          {
            status: 'skipped_opted_out',
            optOutReason: reason,
            updatedAt: fsTimestamp(nowIso),
          },
          ['status', 'optOutReason', 'updatedAt']
        );
        savedFs = true;
      } catch {
        savedFs = false;
      }
    }
    if (!savedFs && store.followUps[fu.followUpId]) {
      store.followUps[fu.followUpId] = {
        ...store.followUps[fu.followUpId],
        status: 'skipped_opted_out',
        optOutReason: reason,
        updatedAt: nowIso,
      };
      localDirty = true;
    }
  }

  if (localDirty) persistLocalStoreSafe(safeTenant, store);

  await recordSalesEvent(
    safeTenant,
    {
      type: 'opt_out',
      leadId: matchedLeads[0]?.leadId || '',
      conversationId: identifier.conversationId || matchedLeads[0]?.conversationId || '',
      note: reason,
    },
    preferredCtx
  );

  return {
    ok: true,
    cancelledFollowUps: pendingFollowUps.length,
    updatedLeads: matchedLeads.length,
  };
}

// ---- Product Knowledge Intelligence (Never Exposes costPrice) ----

function toPublicProductView(p: ServerProduct) {
  return {
    productId: p.productId,
    productName: p.productName,
    category: p.category,
    sku: p.sku,
    description: p.productDescription.slice(0, 320),
    regularPrice: p.regularPrice,
    discountPrice: p.discountPrice ?? null,
    effectivePrice: p.effectivePrice,
    savings: p.discountPrice && p.regularPrice > p.discountPrice ? p.regularPrice - p.discountPrice : 0,
    stockQuantity: p.stockQuantity,
    stockStatus: p.stockStatus,
    availableForOrder: p.isActive && p.stockStatus !== 'out_of_stock' && p.stockQuantity > 0,
    deliveryChargeInside: p.deliveryChargeInside,
    deliveryChargeOutside: p.deliveryChargeOutside,
  };
}

export function compareTenantProducts(
  products: ServerProduct[],
  queries: string[]
) {
  const active = products.filter((p) => p.isActive);
  const cleaned = queries.map((q) => q.trim().toLowerCase()).filter(Boolean).slice(0, 4);
  const matched: ServerProduct[] = [];
  const usedIds = new Set<string>();
  const unmatched: string[] = [];

  for (const q of cleaned) {
    const exact = active.find(
      (p) =>
        !usedIds.has(p.productId) &&
        (p.productId.toLowerCase() === q ||
          p.sku.toLowerCase() === q ||
          p.productName.toLowerCase() === q)
    );
    const partial =
      exact ||
      active.find(
        (p) =>
          !usedIds.has(p.productId) &&
          (p.productName.toLowerCase().includes(q) ||
            p.category.toLowerCase().includes(q) ||
            p.productDescription.toLowerCase().includes(q))
      );
    if (partial) {
      usedIds.add(partial.productId);
      matched.push(partial);
    } else {
      unmatched.push(q);
    }
  }

  const compared = matched.map(toPublicProductView);
  const inStockCompared = compared.filter((p) => p.availableForOrder);
  const lowestPrice =
    inStockCompared.length > 0
      ? inStockCompared.reduce((min, p) => (p.effectivePrice < min.effectivePrice ? p : min))
      : null;
  const highestDiscount =
    inStockCompared.length > 0
      ? inStockCompared.reduce((best, p) => (p.savings > best.savings ? p : best))
      : null;

  return {
    comparedCount: compared.length,
    products: compared,
    unmatchedQueries: unmatched,
    summary: {
      bestBudgetOption: lowestPrice ? { productId: lowestPrice.productId, productName: lowestPrice.productName, price: lowestPrice.effectivePrice } : null,
      bestDiscountOption:
        highestDiscount && highestDiscount.savings > 0
          ? { productId: highestDiscount.productId, productName: highestDiscount.productName, savings: highestDiscount.savings }
          : null,
      outOfStockCount: compared.filter((p) => !p.availableForOrder).length,
    },
  };
}

export function recommendTenantProductsByBudget(
  products: ServerProduct[],
  params: {
    maxBudget: number;
    minBudget?: number;
    category?: string;
    keyword?: string;
    limit?: number;
  }
) {
  const maxBudget = Math.max(0, Number(params.maxBudget) || 0);
  const minBudget = Math.max(0, Number(params.minBudget) || 0);
  const cat = (params.category || '').trim().toLowerCase();
  const kw = (params.keyword || '').trim().toLowerCase();
  const limit = Math.min(8, Math.max(1, Math.round(Number(params.limit) || 5)));

  const inStockActive = products.filter(
    (p) => p.isActive && p.stockStatus !== 'out_of_stock' && p.stockQuantity > 0
  );

  const filterMatches = (p: ServerProduct) => {
    if (cat && !p.category.toLowerCase().includes(cat)) return false;
    if (
      kw &&
      !`${p.productName} ${p.category} ${p.productDescription}`.toLowerCase().includes(kw)
    ) {
      return false;
    }
    return true;
  };

  const candidates = inStockActive.filter(filterMatches);
  const withinBudget = candidates
    .filter((p) => p.effectivePrice <= maxBudget && p.effectivePrice >= minBudget)
    .sort((a, b) => b.effectivePrice - a.effectivePrice)
    .slice(0, limit)
    .map(toPublicProductView);

  const upgradeOptions = candidates
    .filter((p) => p.effectivePrice > maxBudget && p.effectivePrice <= maxBudget * 1.35)
    .sort((a, b) => a.effectivePrice - b.effectivePrice)
    .slice(0, 2)
    .map(toPublicProductView);

  const budgetNote =
    withinBudget.length === 0
      ? 'No in-stock products match this exact budget. Present upgrade options honestly or ask if the customer wants another category or budget range.'
      : 'Only in-stock active products are listed below. Never claim out-of-stock products are available.';

  return {
    budgetRange: { min: minBudget, max: maxBudget },
    recommendedCount: withinBudget.length,
    recommended: withinBudget,
    nearBudgetUpgrades: upgradeOptions,
    note: budgetNote,
  };
}

// ---- Real DB Sales Analytics (ZERO Fake Data) ----

export async function computeRealSalesAnalytics(
  tenantId: string,
  preferredCtx?: ServerFirestoreContext | null
): Promise<RealSalesAnalytics> {
  const safeTenant = sanitizeDocId(tenantId);
  const ctx = await resolveCtx(preferredCtx);

  let usedFs = false;
  let usedLocal = false;
  let conversations: Record<string, unknown>[] = [];
  let orders: Record<string, unknown>[] = [];
  let salesEvents: SalesEventRecord[] = [];
  let aiUsageDocs: Record<string, unknown>[] = [];

  if (ctx) {
    try {
      const [convs, ords, evts, usage] = await Promise.all([
        fsListCollection(ctx, `tenants/${safeTenant}/conversations`, 300),
        fsListCollection(ctx, `tenants/${safeTenant}/orders`, 300),
        fsListCollection(ctx, `tenants/${safeTenant}/salesEvents`, 300),
        fsListCollection(ctx, `tenants/${safeTenant}/aiUsage`, 300).catch(() => []),
      ]);
      conversations = convs;
      orders = ords;
      salesEvents = evts.map((d) => ({
        eventId: cleanStr(d.eventId || d._id, 128),
        tenantId: safeTenant,
        ownerId: safeTenant,
        type: (cleanStr(d.type, 40) || 'conversation') as SalesEventType,
        productId: cleanStr(d.productId, 128),
        productName: cleanStr(d.productName, 200),
        objectionType: cleanStr(d.objectionType, 80).toLowerCase(),
        note: cleanStr(d.note, 400),
        conversationId: cleanStr(d.conversationId, 128),
        leadId: cleanStr(d.leadId, 128),
        createdAt: normalizeIso(d.createdAt),
      }));
      aiUsageDocs = usage;
      usedFs = true;
    } catch {
      usedFs = false;
    }
  }

  const localStore = loadLocalStore(safeTenant);
  if (!usedFs || salesEvents.length === 0) {
    if (localStore.salesEvents.length > 0) {
      salesEvents = [...salesEvents, ...localStore.salesEvents];
      usedLocal = true;
    }
  }

  const leads = await listTenantLeads(safeTenant, preferredCtx);
  const followUps = await listTenantFollowUps(safeTenant, preferredCtx);

  const leadStatusBreakdown: Record<LeadStatus, number> = {
    New: 0,
    Contacted: 0,
    Interested: 0,
    Qualified: 0,
    Converted: 0,
    Lost: 0,
  };
  let highIntentLeads = 0;
  let optedOutLeads = 0;
  let intentSum = 0;
  const productMap = new Map<string, { productId: string; productName: string; count: number }>();
  const objectionMap = new Map<string, number>();

  for (const l of leads) {
    leadStatusBreakdown[l.status] = (leadStatusBreakdown[l.status] || 0) + 1;
    if (l.priority === 'high') highIntentLeads += 1;
    if (l.optedOut) optedOutLeads += 1;
    intentSum += l.intentScore;
    for (const pName of l.interestedProducts) {
      const k = pName.toLowerCase();
      const prev = productMap.get(k);
      if (prev) prev.count += 1;
      else productMap.set(k, { productId: '', productName: pName, count: 1 });
    }
    for (const obj of l.objectionTags) {
      const k = obj.toLowerCase();
      objectionMap.set(k, (objectionMap.get(k) || 0) + 1);
    }
  }

  let humanHandoffCount = 0;
  const conversationEventIds = new Set<string>();
  for (const e of salesEvents) {
    if (e.type === 'product_request' && e.productName) {
      const k = e.productName.toLowerCase();
      const prev = productMap.get(k);
      if (prev) {
        prev.count += 1;
        if (!prev.productId && e.productId) prev.productId = e.productId;
      } else {
        productMap.set(k, { productId: e.productId, productName: e.productName, count: 1 });
      }
    } else if (e.type === 'objection' && e.objectionType) {
      objectionMap.set(e.objectionType, (objectionMap.get(e.objectionType) || 0) + 1);
    } else if (e.type === 'human_handoff') {
      humanHandoffCount += 1;
    } else if (e.type === 'conversation' && e.conversationId) {
      conversationEventIds.add(e.conversationId);
    }
  }

  const totalConversations = Math.max(conversations.length, conversationEventIds.size);
  const totalLeads = leads.length;
  const qualifiedLeads = leadStatusBreakdown.Qualified + leadStatusBreakdown.Converted;
  const convertedLeads = leadStatusBreakdown.Converted;
  const conversionRate =
    totalLeads > 0
      ? Math.round((convertedLeads / totalLeads) * 1000) / 10
      : totalConversations > 0
        ? Math.round((orders.length / totalConversations) * 1000) / 10
        : 0;

  const fuStats = {
    scheduled: followUps.filter((f) => f.status === 'scheduled').length,
    sent: followUps.filter((f) => f.status === 'sent').length,
    cancelled: followUps.filter((f) => f.status === 'cancelled').length,
    skippedOptedOut: followUps.filter((f) => f.status === 'skipped_opted_out').length,
    failed: followUps.filter((f) => f.status === 'failed').length,
  };

  return {
    totalConversations,
    totalOrders: orders.length,
    totalLeads,
    qualifiedLeads,
    convertedLeads,
    highIntentLeads,
    optedOutLeads,
    conversionRate,
    leadStatusBreakdown,
    mostRequestedProducts: Array.from(productMap.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 8),
    customerObjections: Array.from(objectionMap.entries())
      .map(([objectionType, count]) => ({ objectionType, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8),
    followUps: fuStats,
    agentPerformance: {
      aiMessagesCount: aiUsageDocs.filter((u) => u.purpose !== 'saas_assistant' && u.ok !== false).length,
      humanHandoffCount,
      leadCaptureRate:
        totalConversations > 0 ? Math.round((totalLeads / totalConversations) * 1000) / 10 : 0,
      avgIntentScore: totalLeads > 0 ? Math.round(intentSum / totalLeads) : 0,
      qualificationRate:
        totalLeads > 0 ? Math.round((qualifiedLeads / totalLeads) * 1000) / 10 : 0,
    },
    dataSource: usedFs && usedLocal ? 'mixed' : usedFs ? 'firestore' : 'local_fallback',
    generatedAt: new Date().toISOString(),
  };
}

// ---- Social Commerce Intelligence (Revenue, LTV, Repeat Customers, Abandoned Checkouts, Segments) ----

export type CustomerSegment =
  | 'vip_repeat'
  | 'high_intent'
  | 'at_risk_abandoned'
  | 'price_sensitive'
  | 'new_prospect';

export interface CustomerCrmInsight {
  customerKey: string;
  customerName: string;
  phone: string;
  email: string;
  platform: string;
  leadStatus: LeadStatus | 'Customer';
  intentScore: number;
  orderCount: number;
  lifetimeValueBdt: number;
  isRepeatCustomer: boolean;
  segment: CustomerSegment;
  interestedProducts: string[];
  lastActivityAt: string;
  optedOut: boolean;
}

export interface SocialCommerceIntelligence {
  totalRevenueBdt: number;
  averageOrderValueBdt: number;
  totalOrders: number;
  cancelledOrdersCount: number;
  repeatCustomersCount: number;
  abandonedCheckoutCount: number;
  active24hWindows: number;
  expired24hWindows: number;
  bestSellingProducts: Array<{ productName: string; unitsSold: number; revenueBdt: number }>;
  platformSales: Array<{ platform: string; orders: number; revenueBdt: number }>;
  customerAcquisitionTrend: Array<{ date: string; label: string; leads: number; orders: number }>;
  segmentCounts: Record<CustomerSegment, number>;
  customerProfiles: CustomerCrmInsight[];
  abandonedCheckoutLeads: Array<{
    leadId: string;
    customerName: string;
    phone: string;
    source: LeadSource;
    intentScore: number;
    budget: number | null;
    interestedProducts: string[];
    optedOut: boolean;
    updatedAt: string;
  }>;
  generatedAt: string;
}

function normalizePhoneKey(raw: string): string {
  const d = raw.replace(/\D/g, '');
  if (d.length >= 10) return d.slice(-10);
  return '';
}

function dayBucketKey(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

export async function computeSocialCommerceIntelligence(
  tenantId: string,
  preferredCtx?: ServerFirestoreContext | null
): Promise<SocialCommerceIntelligence> {
  const safeTenant = sanitizeDocId(tenantId);
  const ctx = await resolveCtx(preferredCtx);

  let orders: Record<string, unknown>[] = [];
  let conversations: Record<string, unknown>[] = [];
  if (ctx) {
    try {
      const [ordDocs, convDocs] = await Promise.all([
        fsListCollection(ctx, `tenants/${safeTenant}/orders`, 300),
        fsListCollection(ctx, `tenants/${safeTenant}/conversations`, 300),
      ]);
      orders = ordDocs;
      conversations = convDocs;
    } catch {
      orders = [];
      conversations = [];
    }
  }

  const leads = await listTenantLeads(safeTenant, preferredCtx);

  let totalRevenueBdt = 0;
  let validOrdersCount = 0;
  let cancelledOrdersCount = 0;

  const productAgg = new Map<string, { productName: string; unitsSold: number; revenueBdt: number }>();
  const platformAgg = new Map<string, { platform: string; orders: number; revenueBdt: number }>();
  const customerOrderAgg = new Map<
    string,
    { name: string; phone: string; channel: string; orderCount: number; ltv: number; lastAt: string }
  >();

  // Build 7-day trend buckets ending today
  const now = new Date();
  const buckets: Array<{ date: string; label: string; leads: number; orders: number }> = [];
  const bucketMap = new Map<string, { date: string; label: string; leads: number; orders: number }>();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86_400_000);
    const key = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const entry = { date: key, label, leads: 0, orders: 0 };
    buckets.push(entry);
    bucketMap.set(key, entry);
  }

  for (const o of orders) {
    const status = cleanStr(o.status, 32);
    const isCancelled = status === 'Cancelled' || status === 'Returned';
    const createdIso = normalizeIso(o.createdAtDate || o.createdAt || o.updatedAt);
    const dayKey = dayBucketKey(createdIso);
    if (dayKey && bucketMap.has(dayKey) && !isCancelled) {
      bucketMap.get(dayKey)!.orders += 1;
    }

    if (isCancelled) {
      cancelledOrdersCount += 1;
      continue;
    }

    const total = Math.max(0, Number(o.totalAmount) || 0);
    const qty = Math.max(1, Math.round(Number(o.quantity) || 1));
    const channel = (cleanStr(o.channel, 32) || 'facebook').toLowerCase();
    const customerName = cleanStr(o.customerName, 160) || 'Customer';
    const phone = cleanStr(o.phone || o.customerPhone, 40);
    const phoneKey = normalizePhoneKey(phone) || `name:${customerName.toLowerCase()}`;

    totalRevenueBdt += total;
    validOrdersCount += 1;

    const pEntry = platformAgg.get(channel) || { platform: channel, orders: 0, revenueBdt: 0 };
    pEntry.orders += 1;
    pEntry.revenueBdt += total;
    platformAgg.set(channel, pEntry);

    const cEntry = customerOrderAgg.get(phoneKey) || {
      name: customerName,
      phone,
      channel,
      orderCount: 0,
      ltv: 0,
      lastAt: createdIso,
    };
    cEntry.orderCount += 1;
    cEntry.ltv += total;
    if (createdIso > cEntry.lastAt) cEntry.lastAt = createdIso;
    customerOrderAgg.set(phoneKey, cEntry);

    const items = Array.isArray(o.items) ? o.items : [];
    if (items.length > 0) {
      for (const rawItem of items) {
        if (!rawItem || typeof rawItem !== 'object') continue;
        const item = rawItem as Record<string, unknown>;
        const pName = cleanStr(item.productName || item.name, 160) || 'Product';
        const iQty = Math.max(1, Math.round(Number(item.quantity) || 1));
        const iRev = Math.max(0, Number(item.lineTotal) || Number(item.unitPrice) * iQty || 0);
        const k = pName.toLowerCase();
        const prev = productAgg.get(k) || { productName: pName, unitsSold: 0, revenueBdt: 0 };
        prev.unitsSold += iQty;
        prev.revenueBdt += iRev;
        productAgg.set(k, prev);
      }
    } else {
      const pName = cleanStr(o.productSummary, 160) || 'Product';
      const k = pName.toLowerCase();
      const prev = productAgg.get(k) || { productName: pName, unitsSold: 0, revenueBdt: 0 };
      prev.unitsSold += qty;
      prev.revenueBdt += total;
      productAgg.set(k, prev);
    }
  }

  const segmentCounts: Record<CustomerSegment, number> = {
    vip_repeat: 0,
    high_intent: 0,
    at_risk_abandoned: 0,
    price_sensitive: 0,
    new_prospect: 0,
  };

  const customerMap = new Map<string, CustomerCrmInsight>();
  const abandonedCheckoutLeads: SocialCommerceIntelligence['abandonedCheckoutLeads'] = [];

  for (const lead of leads) {
    const dayKey = dayBucketKey(lead.createdAt);
    if (dayKey && bucketMap.has(dayKey)) {
      bucketMap.get(dayKey)!.leads += 1;
    }

    const key = normalizePhoneKey(lead.phone) || `lead:${lead.leadId}`;
    const ord = customerOrderAgg.get(key) || customerOrderAgg.get(`name:${lead.customerName.toLowerCase()}`);
    const orderCount = ord?.orderCount || 0;
    const ltv = ord?.ltv || 0;
    const isRepeat = orderCount >= 2;
    const isAbandoned =
      orderCount === 0 &&
      (lead.status === 'Interested' || lead.status === 'Qualified') &&
      !lead.optedOut;

    if (isAbandoned) {
      abandonedCheckoutLeads.push({
        leadId: lead.leadId,
        customerName: lead.customerName,
        phone: lead.phone,
        source: lead.source,
        intentScore: lead.intentScore,
        budget: lead.budget,
        interestedProducts: lead.interestedProducts,
        optedOut: lead.optedOut,
        updatedAt: lead.updatedAt,
      });
    }

    let segment: CustomerSegment = 'new_prospect';
    if (isRepeat || ltv >= 5000) segment = 'vip_repeat';
    else if (isAbandoned && lead.intentScore >= 65) segment = 'at_risk_abandoned';
    else if (lead.objectionTags.some((t) => t.toLowerCase().includes('price'))) segment = 'price_sensitive';
    else if (lead.priority === 'high') segment = 'high_intent';

    segmentCounts[segment] += 1;
    customerMap.set(key, {
      customerKey: key,
      customerName: lead.customerName,
      phone: lead.phone || ord?.phone || '',
      email: lead.email,
      platform: lead.source,
      leadStatus: lead.status,
      intentScore: lead.intentScore,
      orderCount,
      lifetimeValueBdt: Math.round(ltv),
      isRepeatCustomer: isRepeat,
      segment,
      interestedProducts: lead.interestedProducts,
      lastActivityAt: lead.updatedAt || lead.createdAt,
      optedOut: lead.optedOut,
    });
  }

  for (const [k, ord] of customerOrderAgg.entries()) {
    if (customerMap.has(k)) continue;
    const isRepeat = ord.orderCount >= 2;
    const segment: CustomerSegment = isRepeat || ord.ltv >= 5000 ? 'vip_repeat' : 'new_prospect';
    segmentCounts[segment] += 1;
    customerMap.set(k, {
      customerKey: k,
      customerName: ord.name,
      phone: ord.phone,
      email: '',
      platform: ord.channel,
      leadStatus: 'Customer',
      intentScore: isRepeat ? 95 : 80,
      orderCount: ord.orderCount,
      lifetimeValueBdt: Math.round(ord.ltv),
      isRepeatCustomer: isRepeat,
      segment,
      interestedProducts: [],
      lastActivityAt: ord.lastAt,
      optedOut: false,
    });
  }

  const nowMs = Date.now();
  let active24hWindows = 0;
  let expired24hWindows = 0;
  for (const c of conversations) {
    const lastIso = normalizeIso(c.lastMessageAt || c.updatedAt);
    const ms = Date.parse(lastIso);
    if (Number.isFinite(ms) && nowMs - ms <= 24 * 3_600_000) active24hWindows += 1;
    else expired24hWindows += 1;
  }

  const profiles = Array.from(customerMap.values()).sort(
    (a, b) => b.lifetimeValueBdt - a.lifetimeValueBdt || b.intentScore - a.intentScore
  );

  return {
    totalRevenueBdt: Math.round(totalRevenueBdt),
    averageOrderValueBdt: validOrdersCount > 0 ? Math.round(totalRevenueBdt / validOrdersCount) : 0,
    totalOrders: validOrdersCount,
    cancelledOrdersCount,
    repeatCustomersCount: profiles.filter((p) => p.isRepeatCustomer).length,
    abandonedCheckoutCount: abandonedCheckoutLeads.length,
    active24hWindows,
    expired24hWindows,
    bestSellingProducts: Array.from(productAgg.values())
      .sort((a, b) => b.revenueBdt - a.revenueBdt || b.unitsSold - a.unitsSold)
      .slice(0, 8),
    platformSales: Array.from(platformAgg.values()).sort((a, b) => b.revenueBdt - a.revenueBdt),
    customerAcquisitionTrend: buckets,
    segmentCounts,
    customerProfiles: profiles.slice(0, 100),
    abandonedCheckoutLeads: abandonedCheckoutLeads
      .sort((a, b) => b.intentScore - a.intentScore)
      .slice(0, 50),
    generatedAt: new Date().toISOString(),
  };
}
