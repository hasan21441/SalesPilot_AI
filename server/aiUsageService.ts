import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  fsListCollection,
  fsPatchDoc,
  fsTimestamp,
  getAdminContext,
  sanitizeDocId,
  type ServerFirestoreContext,
} from './firestoreAdmin.ts';
import type { AIProviderId } from './aiProviderConfig.ts';

/**
 * AI Token Usage & Cost Analytics Ledger (SEPARATE from Phase 7 SaaS internal credit billing!).
 *
 * Security invariants:
 * - Never logs API keys, raw customer messages, or sensitive prompts.
 * - Unknown models store `estimatedCostUsd: null` instead of guessing fake pricing.
 */

export type AIUsagePurpose =
  | 'messenger_reply'
  | 'comment_reply'
  | 'dashboard_reply'
  | 'knowledge_ingest'
  | 'saas_assistant';

export interface AIUsageRecord {
  usageId: string;
  tenantId: string;
  conversationId: string;
  requestId: string;
  provider: AIProviderId;
  model: string;
  purpose: AIUsagePurpose;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number | null;
  latencyMs: number;
  ok: boolean;
  errorCode: string;
  errorMessage?: string;
  fallbackUsed: boolean;
  creditsCharged?: number;
  billingTxId?: string;
  createdAt: string;
}

/**
 * Approximate public API token rates (USD per 1,000,000 tokens).
 * Used strictly for analytics estimates — NOT customer SaaS billing.
 */
const MODEL_RATES_USD_PER_1M: Record<string, { input: number; output: number }> = {
  'gpt-4o-mini': { input: 0.15, output: 0.6 },
  'gpt-4o': { input: 2.5, output: 10.0 },
  'gpt-4.1-mini': { input: 0.4, output: 1.6 },
  'gpt-4.1': { input: 2.0, output: 8.0 },
  'gpt-4.1-nano': { input: 0.1, output: 0.4 },
  'llama-3.3-70b-versatile': { input: 0.59, output: 0.79 },
  'llama-3.1-8b-instant': { input: 0.05, output: 0.08 },
  'openai/gpt-oss-120b': { input: 0.15, output: 0.75 },
  'openai/gpt-oss-20b': { input: 0.1, output: 0.5 },
  'gemini-2.5-flash': { input: 0.3, output: 2.5 },
  'gemini-2.5-pro': { input: 1.25, output: 10.0 },
};

export function estimateAIRequestCostUsd(
  model: string,
  inputTokens: number,
  outputTokens: number
): number | null {
  const key = model.trim().toLowerCase();
  const matched =
    MODEL_RATES_USD_PER_1M[key] ||
    Object.entries(MODEL_RATES_USD_PER_1M).find(([prefix]) => key.startsWith(`${prefix}-`))?.[1];
  if (!matched) return null;
  const safeIn = Math.max(0, Number(inputTokens) || 0);
  const safeOut = Math.max(0, Number(outputTokens) || 0);
  const cost = (safeIn / 1_000_000) * matched.input + (safeOut / 1_000_000) * matched.output;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

function getLocalUsageLogPath(): string {
  return path.resolve(process.cwd(), '.data', 'ai-usage.jsonl');
}

function sanitizeSafeErrorMessage(raw: unknown): string {
  return String(raw || '')
    .replace(/(gsk_|sk-|AIza)[a-zA-Z0-9_-]{6,}/g, '[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
}

export async function recordAIUsage(
  params: Omit<AIUsageRecord, 'usageId' | 'estimatedCostUsd' | 'createdAt' | 'totalTokens'> & {
    totalTokens?: number;
  },
  ctx?: ServerFirestoreContext | null
): Promise<AIUsageRecord> {
  const inputTokens = Math.max(0, Math.round(Number(params.inputTokens) || 0));
  const outputTokens = Math.max(0, Math.round(Number(params.outputTokens) || 0));
  const totalTokens = Math.max(
    inputTokens + outputTokens,
    Math.round(Number(params.totalTokens) || 0)
  );
  const nowIso = new Date().toISOString();
  const usageId = sanitizeDocId(`aiu_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`);
  const safeTenantId = sanitizeDocId(params.tenantId || 'global_dashboard') || 'global_dashboard';
  const safeErrMsg = sanitizeSafeErrorMessage(params.errorMessage);

  const record: AIUsageRecord = {
    usageId,
    tenantId: safeTenantId,
    conversationId: String(params.conversationId || '').slice(0, 140),
    requestId: String(params.requestId || '').slice(0, 140),
    provider: params.provider,
    model: String(params.model || '').slice(0, 80),
    purpose: params.purpose,
    inputTokens,
    outputTokens,
    totalTokens,
    estimatedCostUsd: estimateAIRequestCostUsd(params.model, inputTokens, outputTokens),
    latencyMs: Math.max(0, Math.round(Number(params.latencyMs) || 0)),
    ok: Boolean(params.ok),
    errorCode: String(params.errorCode || '').slice(0, 64),
    ...(safeErrMsg ? { errorMessage: safeErrMsg } : {}),
    fallbackUsed: Boolean(params.fallbackUsed),
    ...(typeof params.creditsCharged === 'number' && params.creditsCharged >= 0
      ? { creditsCharged: Math.trunc(params.creditsCharged) }
      : {}),
    ...(params.billingTxId ? { billingTxId: String(params.billingTxId).slice(0, 128) } : {}),
    createdAt: nowIso,
  };

  let savedToFirestore = false;
  const fsCtx = ctx ?? (await getAdminContext().catch(() => null));
  if (fsCtx && safeTenantId !== 'global_dashboard') {
    try {
      await fsPatchDoc(fsCtx, `tenants/${safeTenantId}/aiUsage/${usageId}`, {
        usageId: record.usageId,
        tenantId: record.tenantId,
        ownerId: record.tenantId,
        conversationId: record.conversationId,
        requestId: record.requestId,
        provider: record.provider,
        model: record.model,
        purpose: record.purpose,
        inputTokens: record.inputTokens,
        outputTokens: record.outputTokens,
        totalTokens: record.totalTokens,
        estimatedCostUsd: record.estimatedCostUsd,
        latencyMs: record.latencyMs,
        ok: record.ok,
        errorCode: record.errorCode,
        ...(safeErrMsg ? { errorMessage: safeErrMsg } : {}),
        fallbackUsed: record.fallbackUsed,
        ...(typeof record.creditsCharged === 'number'
          ? { creditsCharged: record.creditsCharged }
          : {}),
        ...(record.billingTxId ? { billingTxId: record.billingTxId } : {}),
        createdAt: fsTimestamp(nowIso),
      });
      savedToFirestore = true;
    } catch {
      savedToFirestore = false;
    }
  }

  if (!savedToFirestore) {
    try {
      const filePath = getLocalUsageLogPath();
      fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
      fs.appendFileSync(filePath, `${JSON.stringify(record)}\n`, {
        encoding: 'utf8',
        mode: 0o600,
      });
    } catch {
      // Never break customer replies because analytics logging failed
    }
  }

  return record;
}

export interface TenantAIUsageBreakdown {
  tenantId: string;
  salesRequests: number;
  salesTokens: number;
  assistantRequests: number;
  assistantTokens: number;
  failedRequests: number;
  totalTokens: number;
  estimatedCostUsd: number;
}

export async function listAIUsageSummary(
  ctx: ServerFirestoreContext | null,
  options?: { tenantId?: string; maxRecords?: number }
): Promise<{
  source: 'firestore' | 'local_fallback' | 'mixed';
  totals: {
    requests: number;
    successfulRequests: number;
    failedRequests: number;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
    openaiRequests: number;
    groqRequests: number;
    geminiRequests: number;
    assistantRequests: number;
    assistantTokens: number;
  };
  byTenant: TenantAIUsageBreakdown[];
  errorLogs: AIUsageRecord[];
  records: AIUsageRecord[];
}> {
  const maxRecords = Math.min(200, Math.max(10, options?.maxRecords ?? 100));
  const records: AIUsageRecord[] = [];
  let hasFirestore = false;
  let hasLocal = false;

  if (ctx) {
    try {
      const tenantIds = options?.tenantId
        ? [sanitizeDocId(options.tenantId)]
        : (await fsListCollection(ctx, 'tenants', 50).catch(() => [])).map((t) =>
            String(t.tenantId || t.__id || '')
          );

      for (const tid of tenantIds.filter(Boolean).slice(0, 50)) {
        const docs = await fsListCollection(ctx, `tenants/${tid}/aiUsage`, 40).catch(() => []);
        for (const d of docs) {
          hasFirestore = true;
          records.push({
            usageId: String(d.usageId || d.__id || ''),
            tenantId: String(d.tenantId || tid),
            conversationId: String(d.conversationId || ''),
            requestId: String(d.requestId || ''),
            provider:
              d.provider === 'gemini'
                ? 'gemini'
                : d.provider === 'groq'
                ? 'groq'
                : 'openai',
            model: String(d.model || ''),
            purpose: (String(d.purpose || 'messenger_reply') as AIUsagePurpose),
            inputTokens: Number(d.inputTokens) || 0,
            outputTokens: Number(d.outputTokens) || 0,
            totalTokens: Number(d.totalTokens) || 0,
            estimatedCostUsd:
              typeof d.estimatedCostUsd === 'number' ? d.estimatedCostUsd : null,
            latencyMs: Number(d.latencyMs) || 0,
            ok: Boolean(d.ok),
            errorCode: String(d.errorCode || ''),
            ...(d.errorMessage ? { errorMessage: String(d.errorMessage) } : {}),
            fallbackUsed: Boolean(d.fallbackUsed),
            ...(typeof d.creditsCharged === 'number' ? { creditsCharged: d.creditsCharged } : {}),
            ...(typeof d.billingTxId === 'string' && d.billingTxId
              ? { billingTxId: d.billingTxId }
              : {}),
            createdAt: String(d.createdAt || ''),
          });
        }
      }
    } catch {
      // Fall through to local fallback
    }
  }

  try {
    const filePath = getLocalUsageLogPath();
    if (fs.existsSync(filePath)) {
      const lines = fs
        .readFileSync(filePath, 'utf8')
        .split('\n')
        .filter((l) => l.trim().startsWith('{'))
        .slice(-250);
      for (const line of lines) {
        try {
          const parsed = JSON.parse(line) as AIUsageRecord;
          if (options?.tenantId && parsed.tenantId !== options.tenantId) continue;
          hasLocal = true;
          records.push(parsed);
        } catch {
          // Ignore malformed line
        }
      }
    }
  } catch {
    // Ignore read failure
  }

  records.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  const bounded = records.slice(0, maxRecords);

  const tenantMap = new Map<string, TenantAIUsageBreakdown>();

  const totals = bounded.reduce(
    (acc, r) => {
      acc.requests += 1;
      if (r.ok) acc.successfulRequests += 1;
      else acc.failedRequests += 1;
      acc.inputTokens += r.inputTokens;
      acc.outputTokens += r.outputTokens;
      acc.totalTokens += r.totalTokens;
      if (typeof r.estimatedCostUsd === 'number') {
        acc.estimatedCostUsd += r.estimatedCostUsd;
      }
      if (r.provider === 'openai') acc.openaiRequests += 1;
      else if (r.provider === 'groq') acc.groqRequests += 1;
      else acc.geminiRequests += 1;

      if (r.purpose === 'saas_assistant') {
        acc.assistantRequests += 1;
        acc.assistantTokens += r.totalTokens;
      }

      const tb = tenantMap.get(r.tenantId) || {
        tenantId: r.tenantId,
        salesRequests: 0,
        salesTokens: 0,
        assistantRequests: 0,
        assistantTokens: 0,
        failedRequests: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
      };
      if (r.purpose === 'saas_assistant') {
        tb.assistantRequests += 1;
        tb.assistantTokens += r.totalTokens;
      } else {
        tb.salesRequests += 1;
        tb.salesTokens += r.totalTokens;
      }
      if (!r.ok) tb.failedRequests += 1;
      tb.totalTokens += r.totalTokens;
      if (typeof r.estimatedCostUsd === 'number') {
        tb.estimatedCostUsd = Math.round((tb.estimatedCostUsd + r.estimatedCostUsd) * 1_000_000) / 1_000_000;
      }
      tenantMap.set(r.tenantId, tb);
      return acc;
    },
    {
      requests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
      openaiRequests: 0,
      groqRequests: 0,
      geminiRequests: 0,
      assistantRequests: 0,
      assistantTokens: 0,
    }
  );
  totals.estimatedCostUsd = Math.round(totals.estimatedCostUsd * 1_000_000) / 1_000_000;

  const byTenant = Array.from(tenantMap.values()).sort((a, b) => b.totalTokens - a.totalTokens);
  const errorLogs = bounded.filter((r) => !r.ok).slice(0, 50);

  return {
    source: hasFirestore && hasLocal ? 'mixed' : hasFirestore ? 'firestore' : 'local_fallback',
    totals,
    byTenant,
    errorLogs,
    records: bounded,
  };
}
