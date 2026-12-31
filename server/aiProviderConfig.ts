import fs from 'node:fs';
import path from 'node:path';
import {
  fsGetDoc,
  fsPatchDoc,
  fsTimestamp,
  getAdminContext,
  type ServerFirestoreContext,
} from './firestoreAdmin.ts';

import {
  getPlatformCredentialDiagnostics,
  isPlatformCredentialConfigured,
} from './platformSecretsVault.ts';
import { getConfiguredAIProviderEnv, safeWriteFileSimple } from './envConfig.ts';

/**
 * Server-controlled AI Provider Configuration (OpenAI, Groq, Gemini).
 *
 * Security invariants:
 * - Zero API keys or secrets are stored or returned here.
 * - `OPENAI_API_KEY`, `GROQ_API_KEY`, and `GEMINI_API_KEY` live in the encrypted server vault or server env vars.
 * - Fallback to a secondary provider is strictly OFF by default (`fallbackEnabled: false`);
 *   the platform NEVER silently switches providers unless explicitly enabled by a Super Admin.
 */

export type AIProviderId = 'openai' | 'groq' | 'gemini';

export interface AIProviderSettings {
  activeProvider: AIProviderId;
  fallbackEnabled: boolean;
  fallbackProvider: AIProviderId | 'none';
  openaiModel: string;
  groqModel: string;
  geminiModel: string;
  maxOutputTokens: number;
  temperature: number | null;
  timeoutMs: number;
  maxRetries: number;
  updatedAt: string;
  updatedBy: string;
}

export const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';
export const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-120b';
export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

// Legacy Groq model IDs removed from account tiers — auto-migrated to resolveEnvGroqModel()
// so stale Firestore/local settings docs never lock production into GROQ_INVALID_MODEL.
const LEGACY_UNAVAILABLE_GROQ_MODELS = new Set<string>(['llama-3.3-70b-versatile']);

export function isDeprecatedGroqModel(model: string | null | undefined): boolean {
  const normalized = String(model || '').trim().toLowerCase();
  return Boolean(normalized) && LEGACY_UNAVAILABLE_GROQ_MODELS.has(normalized);
}

function stripSurroundingQuotes(raw: string): string {
  return raw.trim().replace(/^(["'])([\s\S]*)\1$/, '$2').trim();
}

export function resolveEnvOpenAIModel(): string {
  const fromEnv = stripSurroundingQuotes(process.env['OPENAI_MODEL'] || '');
  return fromEnv && /^[a-zA-Z0-9._:/-]{2,100}$/.test(fromEnv) ? fromEnv : DEFAULT_OPENAI_MODEL;
}

export function resolveEnvGroqModel(): string {
  const fromEnv = stripSurroundingQuotes(process.env['GROQ_MODEL'] || '');
  if (
    fromEnv &&
    /^[a-zA-Z0-9._:/-]{2,100}$/.test(fromEnv) &&
    !isDeprecatedGroqModel(fromEnv)
  ) {
    return fromEnv;
  }
  return DEFAULT_GROQ_MODEL;
}

export function resolveEnvGeminiModel(): string {
  const fromEnv = (process.env['GEMINI_MODEL'] || '').trim();
  return fromEnv && /^[a-zA-Z0-9._:/-]{2,100}$/.test(fromEnv) ? fromEnv : DEFAULT_GEMINI_MODEL;
}

function resolveDefaultActiveProvider(): AIProviderId {
  const fromEnv = getConfiguredAIProviderEnv();
  if (fromEnv) return fromEnv;
  if (isPlatformCredentialConfigured('GROQ_API_KEY') && !isPlatformCredentialConfigured('OPENAI_API_KEY')) {
    return 'groq';
  }
  if (isPlatformCredentialConfigured('OPENAI_API_KEY')) {
    return 'openai';
  }
  if (isPlatformCredentialConfigured('GROQ_API_KEY')) {
    return 'groq';
  }
  if (isPlatformCredentialConfigured('GEMINI_API_KEY')) {
    return 'gemini';
  }
  return 'groq';
}

export function getDefaultAIProviderSettings(): AIProviderSettings {
  return {
    activeProvider: resolveDefaultActiveProvider(),
    fallbackEnabled: false,
    fallbackProvider: 'none',
    openaiModel: resolveEnvOpenAIModel(),
    groqModel: resolveEnvGroqModel(),
    geminiModel: resolveEnvGeminiModel(),
    maxOutputTokens: 1024,
    temperature: 0.6,
    timeoutMs: 20_000,
    maxRetries: 2,
    updatedAt: '',
    updatedBy: 'system_default',
  };
}

let cachedSettings: { data: AIProviderSettings; expiresAt: number } | null = null;
const CACHE_TTL_MS = 30_000;

function getLocalFilePath(): string {
  return path.resolve(process.cwd(), '.data', 'ai-provider-settings.json');
}

function sanitizeModelName(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = stripSurroundingQuotes(raw);
  if (!trimmed || !/^[a-zA-Z0-9._:/-]{2,100}$/.test(trimmed)) return fallback;
  return trimmed;
}

function sanitizeGroqModelName(raw: unknown, fallback: string): string {
  const clean = sanitizeModelName(raw, fallback);
  return isDeprecatedGroqModel(clean) ? fallback : clean;
}

export function sanitizeAIProviderSettings(
  raw: Partial<AIProviderSettings> | null | undefined,
  base?: AIProviderSettings
): AIProviderSettings {
  const d = base ?? getDefaultAIProviderSettings();
  const activeProvider: AIProviderId =
    raw?.activeProvider === 'groq' || raw?.activeProvider === 'gemini' || raw?.activeProvider === 'openai'
      ? raw.activeProvider
      : d.activeProvider;
  const fallbackProvider: AIProviderId | 'none' =
    raw?.fallbackProvider === 'groq'
      ? 'groq'
      : raw?.fallbackProvider === 'gemini'
      ? 'gemini'
      : raw?.fallbackProvider === 'openai'
      ? 'openai'
      : 'none';
  const fallbackEnabled =
    Boolean(raw?.fallbackEnabled) &&
    fallbackProvider !== 'none' &&
    fallbackProvider !== activeProvider;

  const rawMaxTokens = Number(raw?.maxOutputTokens);
  const maxOutputTokens = Number.isFinite(rawMaxTokens)
    ? Math.min(4096, Math.max(64, Math.round(rawMaxTokens)))
    : d.maxOutputTokens;

  let temperature: number | null = d.temperature;
  if (raw?.temperature === null) {
    temperature = null;
  } else if (raw?.temperature !== undefined) {
    const t = Number(raw.temperature);
    temperature = Number.isFinite(t) ? Math.min(2, Math.max(0, Math.round(t * 100) / 100)) : d.temperature;
  }

  const rawTimeout = Number(raw?.timeoutMs);
  const timeoutMs = Number.isFinite(rawTimeout)
    ? Math.min(60_000, Math.max(3_000, Math.round(rawTimeout)))
    : d.timeoutMs;

  const rawRetries = Number(raw?.maxRetries);
  const maxRetries = Number.isFinite(rawRetries)
    ? Math.min(3, Math.max(0, Math.round(rawRetries)))
    : d.maxRetries;

  return {
    activeProvider,
    fallbackEnabled,
    fallbackProvider: fallbackEnabled ? fallbackProvider : 'none',
    openaiModel: sanitizeModelName(raw?.openaiModel, d.openaiModel),
    groqModel: sanitizeGroqModelName(raw?.groqModel, d.groqModel),
    geminiModel: sanitizeModelName(raw?.geminiModel, d.geminiModel),
    maxOutputTokens,
    temperature,
    timeoutMs,
    maxRetries,
    updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : d.updatedAt,
    updatedBy: typeof raw?.updatedBy === 'string' ? raw.updatedBy.slice(0, 180) : d.updatedBy,
  };
}

export function clearAIProviderSettingsCache(): void {
  cachedSettings = null;
}

export async function getAIProviderSettings(
  ctx?: ServerFirestoreContext | null
): Promise<AIProviderSettings> {
  if (cachedSettings && cachedSettings.expiresAt > Date.now()) {
    return cachedSettings.data;
  }

  let loaded: Partial<AIProviderSettings> | null = null;
  const fsCtx = ctx ?? (await getAdminContext().catch(() => null));
  if (fsCtx) {
    const doc = await fsGetDoc(fsCtx, 'systemConfig/aiProviderSettings').catch(() => null);
    if (doc) {
      loaded = doc as Partial<AIProviderSettings>;
    }
  }

  if (!loaded) {
    try {
      const p = getLocalFilePath();
      if (fs.existsSync(p)) {
        loaded = JSON.parse(fs.readFileSync(p, 'utf8')) as Partial<AIProviderSettings>;
      }
    } catch {
      loaded = null;
    }
  }

  const defaults = getDefaultAIProviderSettings();
  const normalized = sanitizeAIProviderSettings(loaded, defaults);
  if (loaded?.groqModel && isDeprecatedGroqModel(loaded.groqModel)) {
    console.warn(
      JSON.stringify({
        scope: 'ai_provider_config',
        event: 'migrated_deprecated_groq_model',
        from: loaded.groqModel,
        to: normalized.groqModel,
      })
    );
  }
  cachedSettings = { data: normalized, expiresAt: Date.now() + CACHE_TTL_MS };
  return normalized;
}

export async function saveAIProviderSettings(
  patch: Partial<AIProviderSettings>,
  updatedBy: string,
  ctx?: ServerFirestoreContext | null
): Promise<{ settings: AIProviderSettings; storage: 'firestore' | 'local_fallback' | 'memory' }> {
  const current = await getAIProviderSettings(ctx);
  const next = sanitizeAIProviderSettings(
    {
      ...current,
      ...patch,
      updatedAt: new Date().toISOString(),
      updatedBy: updatedBy.slice(0, 180),
    },
    current
  );

  const fsCtx = ctx ?? (await getAdminContext().catch(() => null));
  let storage: 'firestore' | 'local_fallback' | 'memory' = 'local_fallback';

  if (fsCtx) {
    try {
      await fsPatchDoc(fsCtx, 'systemConfig/aiProviderSettings', {
        activeProvider: next.activeProvider,
        fallbackEnabled: next.fallbackEnabled,
        fallbackProvider: next.fallbackProvider,
        openaiModel: next.openaiModel,
        groqModel: next.groqModel,
        geminiModel: next.geminiModel,
        maxOutputTokens: next.maxOutputTokens,
        temperature: next.temperature,
        timeoutMs: next.timeoutMs,
        maxRetries: next.maxRetries,
        updatedAt: fsTimestamp(next.updatedAt),
        updatedBy: next.updatedBy,
      });
      storage = 'firestore';
    } catch {
      storage = 'local_fallback';
    }
  }

  if (storage === 'local_fallback') {
    const ok = safeWriteFileSimple(getLocalFilePath(), JSON.stringify(next, null, 2));
    if (!ok) {
      storage = 'memory';
    }
  }

  cachedSettings = { data: next, expiresAt: Date.now() + CACHE_TTL_MS };
  return { settings: next, storage };
}

export function getSafeAIProviderStatus(settings: AIProviderSettings) {
  const groqDiag = getPlatformCredentialDiagnostics('GROQ_API_KEY');
  const openaiDiag = getPlatformCredentialDiagnostics('OPENAI_API_KEY');
  const geminiDiag = getPlatformCredentialDiagnostics('GEMINI_API_KEY');
  return {
    activeProvider: settings.activeProvider,
    fallbackEnabled: settings.fallbackEnabled,
    fallbackProvider: settings.fallbackProvider,
    openaiModel: settings.openaiModel,
    groqModel: settings.groqModel,
    geminiModel: settings.geminiModel,
    maxOutputTokens: settings.maxOutputTokens,
    temperature: settings.temperature,
    timeoutMs: settings.timeoutMs,
    maxRetries: settings.maxRetries,
    openaiKeyConfigured: openaiDiag.configured,
    groqKeyConfigured: groqDiag.configured,
    geminiKeyConfigured: geminiDiag.configured,
    groqKeySource: groqDiag.source,
    groqKeyFormatValid: groqDiag.formatValid,
    openaiKeySource: openaiDiag.source,
    geminiKeySource: geminiDiag.source,
    updatedAt: settings.updatedAt,
    updatedBy: settings.updatedBy,
  };
}
