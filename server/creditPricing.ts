import fs from 'node:fs';
import path from 'node:path';
import {
  fsGetDoc,
  fsPatchDoc,
  fsTimestamp,
  getAdminContext,
  type ServerFirestoreContext,
} from './firestoreAdmin.ts';
import { safeWriteFileAtomic } from './envConfig.ts';

/**
 * Admin-Configurable AI Credit Pricing Engine.
 *
 * Stored in Firestore `systemConfig/creditPricing` (server write-only, admin read-only)
 * with a server-local fallback `.data/credit-pricing.json` when Admin Firestore creds
 * are not configured yet.
 *
 * Security invariants:
 * - Zero hardcoded secret conversion rates — every rate is explicitly admin-configurable.
 * - Initial defaults strictly preserve existing live app behavior:
 *   - Sales Agent: enabled with 1 credit minimum per delivered reply (token rates = 0 until admin configures them).
 *   - AI Assistant: disabled (uses existing free daily/monthly quota until admin enables credit billing).
 */

export interface AgentCreditPricingRule {
  enabled: boolean;
  /** Credits charged per 1,000 input tokens (0 = ignore input tokens). */
  inputTokenCreditRate: number;
  /** Credits charged per 1,000 output tokens (0 = ignore output tokens). */
  outputTokenCreditRate: number;
  /** Minimum credits charged per successful request when enabled. */
  minChargePerRequest: number;
}

export interface CreditPricingSettings {
  salesAgent: AgentCreditPricingRule;
  assistant: AgentCreditPricingRule;
  lowBalanceWarningThreshold: number;
  updatedAt: string;
  updatedBy: string;
}

export const DEFAULT_CREDIT_PRICING: CreditPricingSettings = {
  salesAgent: {
    enabled: true,
    inputTokenCreditRate: 0,
    outputTokenCreditRate: 0,
    minChargePerRequest: 1,
  },
  assistant: {
    enabled: false,
    inputTokenCreditRate: 0,
    outputTokenCreditRate: 0,
    minChargePerRequest: 0,
  },
  lowBalanceWarningThreshold: 100,
  updatedAt: '',
  updatedBy: 'system_default',
};

function getLocalPricingPath(): string {
  return path.resolve(process.cwd(), '.data', 'credit-pricing.json');
}

function clampRate(val: unknown, fallback: number, max = 1000): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.round(Math.min(max, n) * 10000) / 10000;
}

function clampInt(val: unknown, fallback: number, min = 0, max = 100000): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

function normalizeRule(
  raw: unknown,
  fallback: AgentCreditPricingRule
): AgentCreditPricingRule {
  if (!raw || typeof raw !== 'object') return { ...fallback };
  const r = raw as Record<string, unknown>;
  return {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : fallback.enabled,
    inputTokenCreditRate: clampRate(r.inputTokenCreditRate, fallback.inputTokenCreditRate, 1000),
    outputTokenCreditRate: clampRate(r.outputTokenCreditRate, fallback.outputTokenCreditRate, 1000),
    minChargePerRequest: clampInt(r.minChargePerRequest, fallback.minChargePerRequest, 0, 10000),
  };
}

export function sanitizeCreditPricing(raw: unknown): CreditPricingSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_CREDIT_PRICING };
  const d = raw as Record<string, unknown>;
  return {
    salesAgent: normalizeRule(d.salesAgent, DEFAULT_CREDIT_PRICING.salesAgent),
    assistant: normalizeRule(d.assistant, DEFAULT_CREDIT_PRICING.assistant),
    lowBalanceWarningThreshold: clampInt(
      d.lowBalanceWarningThreshold,
      DEFAULT_CREDIT_PRICING.lowBalanceWarningThreshold,
      1,
      1000000
    ),
    updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt.slice(0, 64) : '',
    updatedBy: typeof d.updatedBy === 'string' ? d.updatedBy.slice(0, 180) : 'system_default',
  };
}

function readLocalPricing(): CreditPricingSettings | null {
  try {
    const filePath = getLocalPricingPath();
    if (!fs.existsSync(filePath)) return null;
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return sanitizeCreditPricing(parsed);
  } catch {
    return null;
  }
}

export async function getCreditPricingSettings(
  preferredCtx?: ServerFirestoreContext | null
): Promise<CreditPricingSettings> {
  const ctx = preferredCtx || (await getAdminContext().catch(() => null));
  if (ctx) {
    try {
      const doc = await fsGetDoc(ctx, 'systemConfig/creditPricing');
      if (doc) {
        return sanitizeCreditPricing(doc);
      }
    } catch {
      // Fall through to local fallback
    }
  }
  return readLocalPricing() || { ...DEFAULT_CREDIT_PRICING };
}

export async function saveCreditPricingSettings(
  input: Partial<CreditPricingSettings>,
  updatedBy: string,
  preferredCtx?: ServerFirestoreContext | null
): Promise<{ settings: CreditPricingSettings; storage: 'firestore' | 'local_fallback' | 'memory' }> {
  const current = await getCreditPricingSettings(preferredCtx);
  const nowIso = new Date().toISOString();
  const next: CreditPricingSettings = {
    salesAgent: normalizeRule(input.salesAgent ?? current.salesAgent, current.salesAgent),
    assistant: normalizeRule(input.assistant ?? current.assistant, current.assistant),
    lowBalanceWarningThreshold: clampInt(
      input.lowBalanceWarningThreshold ?? current.lowBalanceWarningThreshold,
      current.lowBalanceWarningThreshold,
      1,
      1000000
    ),
    updatedAt: nowIso,
    updatedBy: updatedBy.trim().slice(0, 180) || 'admin',
  };

  const ctx = preferredCtx || (await getAdminContext().catch(() => null));
  if (ctx) {
    try {
      await fsPatchDoc(ctx, 'systemConfig/creditPricing', {
        salesAgent: next.salesAgent,
        assistant: next.assistant,
        lowBalanceWarningThreshold: next.lowBalanceWarningThreshold,
        updatedAt: fsTimestamp(nowIso),
        updatedBy: next.updatedBy,
      });
      safeWriteFileAtomic(getLocalPricingPath(), JSON.stringify(next, null, 2));
      return { settings: next, storage: 'firestore' };
    } catch {
      // Fall through to local fallback
    }
  }

  const savedLocally = safeWriteFileAtomic(getLocalPricingPath(), JSON.stringify(next, null, 2));
  return { settings: next, storage: savedLocally ? 'local_fallback' : 'memory' };
}

/**
 * Computes exact integer credits to deduct for an AI call using the admin-configured rule
 * and actual token usage returned by the AI provider (Groq / OpenAI / Gemini).
 *
 * Pure function exported for unit testing.
 */
export function calculateTokenCreditCharge(
  rule: AgentCreditPricingRule,
  usage?: { inputTokens?: number; outputTokens?: number; totalTokens?: number }
): number {
  if (!rule.enabled) return 0;
  const inputTokens = Math.max(0, Number(usage?.inputTokens) || 0);
  const outputTokens = Math.max(0, Number(usage?.outputTokens) || 0);
  const tokenCharge =
    (inputTokens / 1000) * Math.max(0, Number(rule.inputTokenCreditRate) || 0) +
    (outputTokens / 1000) * Math.max(0, Number(rule.outputTokenCreditRate) || 0);

  const roundedTokenCharge = tokenCharge > 0 ? Math.ceil(tokenCharge) : 0;
  const minCharge = Math.max(0, Math.trunc(Number(rule.minChargePerRequest) || 0));
  return Math.max(minCharge, roundedTokenCharge);
}

/**
 * Minimum balance required before sending an AI request (respects Unlimited AI override).
 */
export function getMinimumRequiredCreditsForRule(rule: AgentCreditPricingRule): number {
  if (!rule.enabled) return 0;
  const minCharge = Math.max(0, Math.trunc(Number(rule.minChargePerRequest) || 0));
  if (minCharge > 0) return minCharge;
  if (rule.inputTokenCreditRate > 0 || rule.outputTokenCreditRate > 0) return 1;
  return 0;
}
