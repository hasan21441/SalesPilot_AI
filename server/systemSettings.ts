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
 * Global SaaS Platform Settings & Page-Level Super Admin Overrides (Phase 8).
 *
 * Security invariants:
 * - Zero API keys, tokens, or payment secrets stored here.
 * - Maintenance mode NEVER locks out authorized Super Admins.
 * - Reads from Firestore `systemConfig/platformSettings` when available, with a
 *   server-local fallback file `.data/system-settings.json` only until Admin Firestore
 *   credentials are configured (never exposing private data to browsers).
 */

export interface PlatformSystemSettings {
  brandName: string;
  supportEmail: string;
  supportPhone: string;
  maintenanceMode: boolean;
  maintenanceMessageBn: string;
  registrationsOpen: boolean;
  globalAIEnabled: boolean;
  salesAgentEnabled: boolean;
  assistantEnabled: boolean;
  assistantDailyLimit: number;
  assistantMonthlyLimit: number;
  defaultDailyAIReplyLimit: number;
  lowCreditAlertThreshold: number;
  criticalCreditAlertThreshold: number;
  emailNotificationsEnabled: boolean;
  webhookFailureAlertsEnabled: boolean;
  updatedAt: string;
  updatedBy: string;
}

export const DEFAULT_PLATFORM_SETTINGS: PlatformSystemSettings = {
  brandName: 'SalesPilot AI',
  supportEmail: 'support@salespilot.ai',
  supportPhone: '',
  maintenanceMode: false,
  maintenanceMessageBn:
    'প্ল্যাটফর্মে সাময়িক রক্ষণাবেক্ষণ কাজ চলছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।',
  registrationsOpen: true,
  globalAIEnabled: true,
  salesAgentEnabled: true,
  assistantEnabled: true,
  assistantDailyLimit: 50,
  assistantMonthlyLimit: 500,
  defaultDailyAIReplyLimit: 5000,
  lowCreditAlertThreshold: 100,
  criticalCreditAlertThreshold: 25,
  emailNotificationsEnabled: true,
  webhookFailureAlertsEnabled: true,
  updatedAt: '',
  updatedBy: 'system_default',
};

let settingsCache: { data: PlatformSystemSettings; expiresAt: number } | null = null;
const SETTINGS_CACHE_TTL_MS = 30_000;

function getLocalSettingsPath(): string {
  return path.resolve(process.cwd(), '.data', 'system-settings.json');
}

function getLocalPageOverridesPath(): string {
  return path.resolve(process.cwd(), '.data', 'page-admin-overrides.json');
}

function readJsonFile<T>(filePath: string, fallback: T): T {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

function writeJsonFile(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, filePath);
}

function normalizeSettings(raw: Partial<PlatformSystemSettings> | null | undefined): PlatformSystemSettings {
  const src = raw || {};
  const globalAI = src.globalAIEnabled !== false;
  return {
    brandName:
      typeof src.brandName === 'string' && src.brandName.trim()
        ? src.brandName.trim().slice(0, 80)
        : DEFAULT_PLATFORM_SETTINGS.brandName,
    supportEmail:
      typeof src.supportEmail === 'string'
        ? src.supportEmail.trim().slice(0, 180)
        : DEFAULT_PLATFORM_SETTINGS.supportEmail,
    supportPhone:
      typeof src.supportPhone === 'string' ? src.supportPhone.trim().slice(0, 32) : '',
    maintenanceMode: Boolean(src.maintenanceMode),
    maintenanceMessageBn:
      typeof src.maintenanceMessageBn === 'string' && src.maintenanceMessageBn.trim()
        ? src.maintenanceMessageBn.trim().slice(0, 400)
        : DEFAULT_PLATFORM_SETTINGS.maintenanceMessageBn,
    registrationsOpen: src.registrationsOpen !== false,
    globalAIEnabled: globalAI,
    salesAgentEnabled:
      typeof src.salesAgentEnabled === 'boolean' ? src.salesAgentEnabled : globalAI,
    assistantEnabled: src.assistantEnabled !== false,
    assistantDailyLimit: Math.min(
      5_000,
      Math.max(1, Math.round(Number(src.assistantDailyLimit) || DEFAULT_PLATFORM_SETTINGS.assistantDailyLimit))
    ),
    assistantMonthlyLimit: Math.min(
      50_000,
      Math.max(5, Math.round(Number(src.assistantMonthlyLimit) || DEFAULT_PLATFORM_SETTINGS.assistantMonthlyLimit))
    ),
    defaultDailyAIReplyLimit: Math.min(
      500_000,
      Math.max(10, Math.round(Number(src.defaultDailyAIReplyLimit) || 5000))
    ),
    lowCreditAlertThreshold: Math.min(
      100_000,
      Math.max(1, Math.round(Number(src.lowCreditAlertThreshold) || 100))
    ),
    criticalCreditAlertThreshold: Math.min(
      10_000,
      Math.max(1, Math.round(Number(src.criticalCreditAlertThreshold) || 25))
    ),
    emailNotificationsEnabled: src.emailNotificationsEnabled !== false,
    webhookFailureAlertsEnabled: src.webhookFailureAlertsEnabled !== false,
    updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt : '',
    updatedBy: typeof src.updatedBy === 'string' ? src.updatedBy : 'system_default',
  };
}

export async function getPlatformSystemSettings(
  preferredCtx?: ServerFirestoreContext | null
): Promise<PlatformSystemSettings> {
  const now = Date.now();
  if (settingsCache && settingsCache.expiresAt > now) {
    return settingsCache.data;
  }

  let loaded: Partial<PlatformSystemSettings> | null = null;
  const ctx = preferredCtx || (await getAdminContext().catch(() => null));
  if (ctx) {
    try {
      const doc = await fsGetDoc(ctx, 'systemConfig/platformSettings');
      if (doc) loaded = doc as Partial<PlatformSystemSettings>;
    } catch {
      loaded = null;
    }
  }

  if (!loaded) {
    const local = readJsonFile<Partial<PlatformSystemSettings> | null>(getLocalSettingsPath(), null);
    if (local) loaded = local;
  }

  const normalized = normalizeSettings(loaded);
  settingsCache = { data: normalized, expiresAt: now + SETTINGS_CACHE_TTL_MS };
  return normalized;
}

export async function savePlatformSystemSettings(
  patch: Partial<PlatformSystemSettings>,
  updatedByEmail: string,
  preferredCtx?: ServerFirestoreContext | null
): Promise<{ settings: PlatformSystemSettings; storage: 'firestore' | 'local_fallback' }> {
  const current = await getPlatformSystemSettings(preferredCtx);
  const nowIso = new Date().toISOString();
  const next = normalizeSettings({
    ...current,
    ...patch,
    updatedAt: nowIso,
    updatedBy: updatedByEmail.slice(0, 180),
  });

  let storage: 'firestore' | 'local_fallback' = 'local_fallback';
  const ctx = preferredCtx || (await getAdminContext().catch(() => null));
  if (ctx) {
    try {
      await fsPatchDoc(ctx, 'systemConfig/platformSettings', {
        ...next,
        updatedAt: fsTimestamp(nowIso),
      });
      storage = 'firestore';
    } catch {
      writeJsonFile(getLocalSettingsPath(), next);
    }
  } else {
    writeJsonFile(getLocalSettingsPath(), next);
  }

  settingsCache = { data: next, expiresAt: Date.now() + SETTINGS_CACHE_TTL_MS };
  return { settings: next, storage };
}

export function getPublicSystemStatusFromSettings(s: PlatformSystemSettings) {
  return {
    brandName: s.brandName,
    supportEmail: s.supportEmail,
    supportPhone: s.supportPhone,
    maintenanceMode: s.maintenanceMode,
    maintenanceMessageBn: s.maintenanceMessageBn,
    registrationsOpen: s.registrationsOpen,
    globalAIEnabled: s.globalAIEnabled,
    salesAgentEnabled: s.salesAgentEnabled,
    assistantEnabled: s.assistantEnabled,
  };
}

export function clearSystemSettingsCache(): void {
  settingsCache = null;
}

// ---- Super Admin Facebook Page AI Override (Emergency Kill-Switch per Page) ----

export interface PageAdminOverrideEntry {
  pageId: string;
  aiDisabledByAdmin: boolean;
  reason: string;
  updatedBy: string;
  updatedAt: string;
}

type PageOverridesMap = Record<string, PageAdminOverrideEntry>;

let pageOverridesCache: { map: PageOverridesMap; expiresAt: number } | null = null;

export async function getAllPageAdminOverrides(
  preferredCtx?: ServerFirestoreContext | null
): Promise<PageOverridesMap> {
  const now = Date.now();
  if (pageOverridesCache && pageOverridesCache.expiresAt > now) {
    return pageOverridesCache.map;
  }

  let map: PageOverridesMap | null = null;
  const ctx = preferredCtx || (await getAdminContext().catch(() => null));
  if (ctx) {
    try {
      const doc = await fsGetDoc(ctx, 'systemConfig/pageAIOverrides');
      if (doc && doc.overrides && typeof doc.overrides === 'object') {
        map = doc.overrides as PageOverridesMap;
      }
    } catch {
      map = null;
    }
  }

  if (!map) {
    map = readJsonFile<PageOverridesMap>(getLocalPageOverridesPath(), {});
  }

  pageOverridesCache = { map: map || {}, expiresAt: now + SETTINGS_CACHE_TTL_MS };
  return map || {};
}

export async function isPageAIDisabledByAdmin(
  pageId: string,
  preferredCtx?: ServerFirestoreContext | null
): Promise<boolean> {
  const overrides = await getAllPageAdminOverrides(preferredCtx);
  return Boolean(overrides[pageId]?.aiDisabledByAdmin);
}

export async function setPageAIDisabledByAdmin(
  pageId: string,
  disabled: boolean,
  reason: string,
  adminEmail: string,
  preferredCtx?: ServerFirestoreContext | null
): Promise<{ entry: PageAdminOverrideEntry; storage: 'firestore' | 'local_fallback' }> {
  const currentMap = { ...(await getAllPageAdminOverrides(preferredCtx)) };
  const nowIso = new Date().toISOString();
  const entry: PageAdminOverrideEntry = {
    pageId: pageId.trim().slice(0, 128),
    aiDisabledByAdmin: Boolean(disabled),
    reason: reason.trim().slice(0, 240),
    updatedBy: adminEmail.trim().slice(0, 180),
    updatedAt: nowIso,
  };
  currentMap[entry.pageId] = entry;

  let storage: 'firestore' | 'local_fallback' = 'local_fallback';
  const ctx = preferredCtx || (await getAdminContext().catch(() => null));
  if (ctx) {
    try {
      await fsPatchDoc(ctx, 'systemConfig/pageAIOverrides', {
        overrides: currentMap,
        updatedAt: fsTimestamp(nowIso),
      });
      storage = 'firestore';
    } catch {
      writeJsonFile(getLocalPageOverridesPath(), currentMap);
    }
  } else {
    writeJsonFile(getLocalPageOverridesPath(), currentMap);
  }

  pageOverridesCache = { map: currentMap, expiresAt: Date.now() + SETTINGS_CACHE_TTL_MS };
  return { entry, storage };
}
