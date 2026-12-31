import fs from 'node:fs';
import path from 'node:path';
import {
  fsGetDoc,
  fsPatchDoc,
  fsTimestamp,
  getAdminContext,
  type ServerFirestoreContext,
} from './firestoreAdmin.ts';

/**
 * Persistent Super Admin Global AI Sales Agent Control Configuration.
 *
 * Stored in Firestore at `systemConfig/salesAgentConfig` when Admin Firestore
 * credentials are available, with an EROFS-safe local `.data/sales-agent-config.json`
 * + in-memory fallback for environments without Admin SDK credentials (including
 * Vercel serverless read-only filesystems).
 *
 * Zero API keys or private secrets are stored here.
 */

export type SalesPersonalityStyle =
  | 'consultative'
  | 'warm_friendly'
  | 'executive_formal'
  | 'concise_direct';

export type SupportedSalesLanguage = 'bn' | 'en' | 'banglish';

export interface LeadQualificationRules {
  requireConsent: boolean;
  highIntentKeywords: string[];
  minBudgetForHighIntent: number;
  autoQualifyWithPhoneAndProduct: boolean;
}

export interface FollowUpSettings {
  enabled: boolean;
  delayMinutes: number;
  maxAttempts: number;
  cooldownHours: number;
  defaultMessageBn: string;
  defaultMessageEn: string;
}

export interface HumanHandoffSettings {
  enabled: boolean;
  pauseMinutes: number;
  escalationKeywords: string[];
  autoEscalateOnDispute: boolean;
}

export interface SalesAgentControlConfig {
  salesAgentEnabled: boolean;
  agentName: string;
  personalityStyle: SalesPersonalityStyle;
  businessInfo: string;
  knowledgeSources: string[];
  salesInstructions: string;
  supportedLanguages: SupportedSalesLanguage[];
  leadQualificationRules: LeadQualificationRules;
  followUpSettings: FollowUpSettings;
  humanHandoffSettings: HumanHandoffSettings;
  updatedAt: string;
  updatedBy: string;
}

export const DEFAULT_SALES_AGENT_CONTROL_CONFIG: SalesAgentControlConfig = {
  salesAgentEnabled: true,
  agentName: 'SalesPilot Executive',
  personalityStyle: 'consultative',
  businessInfo: '',
  knowledgeSources: ['products', 'knowledgeBase', 'faqs', 'deliverySettings'],
  salesInstructions:
    'Act like an experienced, helpful human sales executive. Understand customer needs first, build trust, explain benefits clearly, handle objections calmly, and guide toward ordering without being pushy. Ask only one relevant question at a time. Never invent product specs, prices, discounts, or stock availability.',
  supportedLanguages: ['bn', 'en', 'banglish'],
  leadQualificationRules: {
    requireConsent: true,
    highIntentKeywords: [
      'buy',
      'order',
      'confirm',
      'price',
      'urgent',
      'today',
      'অর্ডার',
      'কিনবো',
      'নিব',
      'কনফার্ম',
      'আজকে',
      'দাম',
      'kinte',
      'nibo',
      'order korbo',
    ],
    minBudgetForHighIntent: 1500,
    autoQualifyWithPhoneAndProduct: true,
  },
  followUpSettings: {
    enabled: true,
    delayMinutes: 120,
    maxAttempts: 2,
    cooldownHours: 24,
    defaultMessageBn:
      'হ্যালো! আপনি যে পণ্যটির ব্যাপারে আগ্রহ দেখিয়েছিলেন, সেটি সম্পর্কে কোনো প্রশ্ন বা অর্ডার কনফার্ম করতে সাহায্য করতে পারি? না চাইলে "STOP" লিখতে পারেন।',
    defaultMessageEn:
      'Hi! Just checking in regarding the product you asked about. Let me know if you have any questions or would like help completing your order. Reply STOP to opt out.',
  },
  humanHandoffSettings: {
    enabled: true,
    pauseMinutes: 30,
    escalationKeywords: [
      'human',
      'agent',
      'manager',
      'owner',
      'complaint',
      'refund',
      'scam',
      'মানুষ',
      'এজেন্ট',
      'ম্যানেজার',
      'মালিক',
      'অভিযোগ',
      'রিফান্ড',
      'কথা বলতে চাই',
    ],
    autoEscalateOnDispute: true,
  },
  updatedAt: '',
  updatedBy: 'system_default',
};

const VALID_STYLES: SalesPersonalityStyle[] = [
  'consultative',
  'warm_friendly',
  'executive_formal',
  'concise_direct',
];

const VALID_LANGS: SupportedSalesLanguage[] = ['bn', 'en', 'banglish'];

const CACHE_TTL_MS = 30_000;
let configCache: { data: SalesAgentControlConfig; expiresAt: number } | null = null;
let memoryFallbackConfig: SalesAgentControlConfig | null = null;

function getLocalConfigPath(): string {
  return path.resolve(process.cwd(), '.data', 'sales-agent-config.json');
}

function readLocalJson(): Partial<SalesAgentControlConfig> | null {
  try {
    const filePath = getLocalConfigPath();
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<SalesAgentControlConfig>;
  } catch {
    return null;
  }
}

function writeLocalJsonSafe(data: SalesAgentControlConfig): boolean {
  try {
    const filePath = getLocalConfigPath();
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, filePath);
    return true;
  } catch {
    return false;
  }
}

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

function cleanStringList(input: unknown, fallback: string[], maxItems = 30, maxLen = 80): string[] {
  if (!Array.isArray(input)) return [...fallback];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of input) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().slice(0, maxLen);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= maxItems) break;
  }
  return out.length > 0 ? out : [...fallback];
}

export function normalizeSalesAgentControlConfig(
  raw: Partial<SalesAgentControlConfig> | null | undefined
): SalesAgentControlConfig {
  const src = raw || {};
  const d = DEFAULT_SALES_AGENT_CONTROL_CONFIG;
  const rawStyle = typeof src.personalityStyle === 'string' ? src.personalityStyle : d.personalityStyle;
  const style = VALID_STYLES.includes(rawStyle as SalesPersonalityStyle)
    ? (rawStyle as SalesPersonalityStyle)
    : d.personalityStyle;

  const rawLangs = Array.isArray(src.supportedLanguages)
    ? src.supportedLanguages.filter((l): l is SupportedSalesLanguage =>
        VALID_LANGS.includes(l as SupportedSalesLanguage)
      )
    : d.supportedLanguages;

  const lq = src.leadQualificationRules || ({} as Partial<LeadQualificationRules>);
  const fu = src.followUpSettings || ({} as Partial<FollowUpSettings>);
  const hh = src.humanHandoffSettings || ({} as Partial<HumanHandoffSettings>);

  return {
    salesAgentEnabled: typeof src.salesAgentEnabled === 'boolean' ? src.salesAgentEnabled : d.salesAgentEnabled,
    agentName:
      typeof src.agentName === 'string' && src.agentName.trim()
        ? src.agentName.trim().slice(0, 80)
        : d.agentName,
    personalityStyle: style,
    businessInfo:
      typeof src.businessInfo === 'string' ? src.businessInfo.trim().slice(0, 2000) : d.businessInfo,
    knowledgeSources: cleanStringList(src.knowledgeSources, d.knowledgeSources, 20, 120),
    salesInstructions:
      typeof src.salesInstructions === 'string'
        ? src.salesInstructions.trim().slice(0, 4000)
        : d.salesInstructions,
    supportedLanguages: rawLangs.length > 0 ? Array.from(new Set(rawLangs)) : [...d.supportedLanguages],
    leadQualificationRules: {
      requireConsent: lq.requireConsent !== false,
      highIntentKeywords: cleanStringList(
        lq.highIntentKeywords,
        d.leadQualificationRules.highIntentKeywords,
        40,
        60
      ),
      minBudgetForHighIntent: clampInt(
        lq.minBudgetForHighIntent,
        d.leadQualificationRules.minBudgetForHighIntent,
        0,
        10_000_000
      ),
      autoQualifyWithPhoneAndProduct: lq.autoQualifyWithPhoneAndProduct !== false,
    },
    followUpSettings: {
      enabled: fu.enabled !== false,
      delayMinutes: clampInt(fu.delayMinutes, d.followUpSettings.delayMinutes, 15, 10_080),
      maxAttempts: clampInt(fu.maxAttempts, d.followUpSettings.maxAttempts, 1, 5),
      cooldownHours: clampInt(fu.cooldownHours, d.followUpSettings.cooldownHours, 1, 720),
      defaultMessageBn:
        typeof fu.defaultMessageBn === 'string' && fu.defaultMessageBn.trim()
          ? fu.defaultMessageBn.trim().slice(0, 1000)
          : d.followUpSettings.defaultMessageBn,
      defaultMessageEn:
        typeof fu.defaultMessageEn === 'string' && fu.defaultMessageEn.trim()
          ? fu.defaultMessageEn.trim().slice(0, 1000)
          : d.followUpSettings.defaultMessageEn,
    },
    humanHandoffSettings: {
      enabled: hh.enabled !== false,
      pauseMinutes: clampInt(hh.pauseMinutes, d.humanHandoffSettings.pauseMinutes, 5, 1440),
      escalationKeywords: cleanStringList(
        hh.escalationKeywords,
        d.humanHandoffSettings.escalationKeywords,
        40,
        60
      ),
      autoEscalateOnDispute: hh.autoEscalateOnDispute !== false,
    },
    updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt : '',
    updatedBy: typeof src.updatedBy === 'string' ? src.updatedBy : 'system_default',
  };
}

export async function getSalesAgentControlConfig(
  preferredCtx?: ServerFirestoreContext | null
): Promise<SalesAgentControlConfig> {
  const now = Date.now();
  if (configCache && configCache.expiresAt > now) {
    return configCache.data;
  }

  let loaded: Partial<SalesAgentControlConfig> | null = null;
  const ctx = preferredCtx || (await getAdminContext().catch(() => null));
  if (ctx) {
    try {
      const doc = await fsGetDoc(ctx, 'systemConfig/salesAgentConfig');
      if (doc) loaded = doc as Partial<SalesAgentControlConfig>;
    } catch {
      loaded = null;
    }
  }

  if (!loaded) {
    loaded = readLocalJson() || memoryFallbackConfig;
  }

  const normalized = normalizeSalesAgentControlConfig(loaded);
  configCache = { data: normalized, expiresAt: now + CACHE_TTL_MS };
  return normalized;
}

export async function saveSalesAgentControlConfig(
  patch: Partial<SalesAgentControlConfig>,
  updatedByEmail: string,
  preferredCtx?: ServerFirestoreContext | null
): Promise<{
  config: SalesAgentControlConfig;
  storage: 'firestore' | 'local_fallback' | 'memory_fallback';
}> {
  const current = await getSalesAgentControlConfig(preferredCtx);
  const nowIso = new Date().toISOString();
  const next = normalizeSalesAgentControlConfig({
    ...current,
    ...patch,
    leadQualificationRules: {
      ...current.leadQualificationRules,
      ...(patch.leadQualificationRules || {}),
    },
    followUpSettings: {
      ...current.followUpSettings,
      ...(patch.followUpSettings || {}),
    },
    humanHandoffSettings: {
      ...current.humanHandoffSettings,
      ...(patch.humanHandoffSettings || {}),
    },
    updatedAt: nowIso,
    updatedBy: updatedByEmail.slice(0, 180),
  });

  let storage: 'firestore' | 'local_fallback' | 'memory_fallback' = 'memory_fallback';
  const ctx = preferredCtx || (await getAdminContext().catch(() => null));
  if (ctx) {
    try {
      await fsPatchDoc(ctx, 'systemConfig/salesAgentConfig', {
        ...next,
        updatedAt: fsTimestamp(nowIso),
      });
      storage = 'firestore';
    } catch {
      storage = writeLocalJsonSafe(next) ? 'local_fallback' : 'memory_fallback';
    }
  } else {
    storage = writeLocalJsonSafe(next) ? 'local_fallback' : 'memory_fallback';
  }

  memoryFallbackConfig = next;
  configCache = { data: next, expiresAt: Date.now() + CACHE_TTL_MS };
  return { config: next, storage };
}

export function clearSalesAgentControlConfigCache(): void {
  configCache = null;
}
