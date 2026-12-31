import crypto from 'node:crypto';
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
  getEncryptionKeyEnv,
  getMetaVerifyTokenEnv,
  safeWriteFileAtomic,
  safeWriteFileSimple,
} from './envConfig.ts';

/**
 * Server-Only Encrypted Platform API Credentials Vault.
 *
 * Allows authorized Super Admins to configure & rotate required platform APIs
 * (Groq, OpenAI, Gemini, Meta OAuth/Webhook, UddoktaPay, bKash) directly from the
 * Admin Panel while enforcing strict security invariants:
 * - Secrets are encrypted at rest with AES-256-GCM before persisting to `.data/platform-api-vault.json`
 *   (mode 0600) and `systemConfigSecrets/platformApis` (`allow read, write: if false;` in firestore.rules).
 * - Plaintext secrets are NEVER returned in any GET API response or written to client bundles.
 * - `getSafePlatformCredentialsStatus()` exposes only `configured`, `source`, and masked `last4` hints
 *   (plus non-secret IDs/URLs like `META_APP_ID`, `UDDOKTAPAY_BASE_URL`, `BKASH_BASE_URL`).
 */

export type PlatformCredentialKey =
  | 'OPENAI_API_KEY'
  | 'GROQ_API_KEY'
  | 'GEMINI_API_KEY'
  | 'META_APP_ID'
  | 'META_APP_SECRET'
  | 'META_VERIFY_TOKEN'
  | 'META_OAUTH_STATE_SECRET'
  | 'META_GRAPH_API_VERSION'
  | 'META_REDIRECT_URI'
  | 'UDDOKTAPAY_API_KEY'
  | 'UDDOKTAPAY_BASE_URL'
  | 'UDDOKTAPAY_WEBHOOK_SECRET'
  | 'BKASH_APP_KEY'
  | 'BKASH_APP_SECRET'
  | 'BKASH_USERNAME'
  | 'BKASH_PASSWORD'
  | 'BKASH_BASE_URL';

export interface PlatformCredentialSpec {
  key: PlatformCredentialKey;
  group: 'ai' | 'meta' | 'uddoktapay' | 'bkash';
  label: string;
  labelBn: string;
  isSecret: boolean;
  defaultValue?: string;
}

export const PLATFORM_CREDENTIAL_SPECS: readonly PlatformCredentialSpec[] = [
  // AI Providers
  { key: 'GROQ_API_KEY', group: 'ai', label: 'Groq API Key', labelBn: 'Groq API Key', isSecret: true },
  { key: 'OPENAI_API_KEY', group: 'ai', label: 'OpenAI API Key', labelBn: 'OpenAI API Key', isSecret: true },
  { key: 'GEMINI_API_KEY', group: 'ai', label: 'Gemini API Key (Optional)', labelBn: 'Gemini API Key (ঐচ্ছিক)', isSecret: true },
  // Meta / Facebook
  { key: 'META_APP_ID', group: 'meta', label: 'Meta App ID', labelBn: 'Meta App ID', isSecret: false },
  { key: 'META_APP_SECRET', group: 'meta', label: 'Meta App Secret', labelBn: 'Meta App Secret', isSecret: true },
  { key: 'META_VERIFY_TOKEN', group: 'meta', label: 'Messenger Webhook Verify Token', labelBn: 'মেসেঞ্জার ওয়েবহুক ভেরিফাই টোকেন', isSecret: true },
  { key: 'META_OAUTH_STATE_SECRET', group: 'meta', label: 'OAuth State Signing Secret', labelBn: 'OAuth State সিক্রেট', isSecret: true },
  { key: 'META_GRAPH_API_VERSION', group: 'meta', label: 'Meta Graph API Version', labelBn: 'Graph API ভার্সন', isSecret: false, defaultValue: 'v22.0' },
  { key: 'META_REDIRECT_URI', group: 'meta', label: 'Meta OAuth Redirect URI (Optional)', labelBn: 'OAuth Redirect URI (ঐচ্ছিক)', isSecret: false },
  // UddoktaPay
  { key: 'UDDOKTAPAY_API_KEY', group: 'uddoktapay', label: 'UddoktaPay API Key', labelBn: 'UddoktaPay API Key', isSecret: true },
  { key: 'UDDOKTAPAY_BASE_URL', group: 'uddoktapay', label: 'UddoktaPay Base URL', labelBn: 'UddoktaPay Base URL', isSecret: false },
  { key: 'UDDOKTAPAY_WEBHOOK_SECRET', group: 'uddoktapay', label: 'UddoktaPay Webhook Secret (Optional)', labelBn: 'UddoktaPay ওয়েবহুক সিক্রেট', isSecret: true },
  // bKash
  { key: 'BKASH_APP_KEY', group: 'bkash', label: 'bKash App Key', labelBn: 'bKash App Key', isSecret: true },
  { key: 'BKASH_APP_SECRET', group: 'bkash', label: 'bKash App Secret', labelBn: 'bKash App Secret', isSecret: true },
  { key: 'BKASH_USERNAME', group: 'bkash', label: 'bKash Username', labelBn: 'bKash ইউজারনেম', isSecret: true },
  { key: 'BKASH_PASSWORD', group: 'bkash', label: 'bKash Password', labelBn: 'bKash পাসওয়ার্ড', isSecret: true },
  { key: 'BKASH_BASE_URL', group: 'bkash', label: 'bKash Base URL', labelBn: 'bKash Base URL', isSecret: false },
] as const;

const SPEC_BY_KEY = new Map<PlatformCredentialKey, PlatformCredentialSpec>(
  PLATFORM_CREDENTIAL_SPECS.map((s) => [s.key, s])
);

interface VaultEncryptedBlob {
  alg: 'aes-256-gcm';
  iv: string;
  authTag: string;
  ciphertext: string;
  updatedAt: string;
  updatedBy: string;
}

interface LocalVaultFile {
  version: 1;
  entries: Partial<Record<PlatformCredentialKey, VaultEncryptedBlob>>;
}

function getVaultFilePath(): string {
  return path.resolve(process.cwd(), '.data', 'platform-api-vault.json');
}

function getLocalMasterKeyPath(): string {
  return path.resolve(process.cwd(), '.data', 'platform-vault.key');
}

const vaultKeyGlobal = globalThis as typeof globalThis & { __spEphemeralVaultKey?: Buffer };

function deriveVaultKey(): { key: Buffer; usingEnvKey: boolean } {
  const rawEnv = getEncryptionKeyEnv();
  if (rawEnv) {
    if (/^[0-9a-fA-F]{64}$/.test(rawEnv)) {
      return { key: Buffer.from(rawEnv, 'hex'), usingEnvKey: true };
    }
    try {
      const asB64 = Buffer.from(rawEnv, 'base64');
      if (asB64.length === 32 && asB64.toString('base64') === rawEnv) {
        return { key: asB64, usingEnvKey: true };
      }
    } catch {
      // Fall through to SHA-256
    }
    if (rawEnv.length >= 16) {
      return {
        key: crypto.createHash('sha256').update(rawEnv, 'utf8').digest(),
        usingEnvKey: true,
      };
    }
  }

  // Fallback master key generated cleanly at runtime outside source & dist (mode 0600)
  const keyPath = getLocalMasterKeyPath();
  try {
    if (fs.existsSync(keyPath)) {
      const hex = fs.readFileSync(keyPath, 'utf8').trim();
      if (/^[0-9a-fA-F]{64}$/.test(hex)) {
        return { key: Buffer.from(hex, 'hex'), usingEnvKey: false };
      }
    }
  } catch {
    // Read-only disk — fall through to ephemeral in-memory key
  }
  if (vaultKeyGlobal.__spEphemeralVaultKey) {
    return { key: vaultKeyGlobal.__spEphemeralVaultKey, usingEnvKey: false };
  }
  const generated = crypto.randomBytes(32);
  vaultKeyGlobal.__spEphemeralVaultKey = generated;
  safeWriteFileSimple(keyPath, generated.toString('hex'));
  return { key: generated, usingEnvKey: false };
}

function encryptValue(plaintext: string, updatedBy: string): VaultEncryptedBlob {
  const { key } = deriveVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
    updatedAt: new Date().toISOString(),
    updatedBy: updatedBy.slice(0, 180),
  };
}

function decryptValue(blob: VaultEncryptedBlob): string | null {
  try {
    const { key } = deriveVaultKey();
    const iv = Buffer.from(blob.iv, 'base64');
    const authTag = Buffer.from(blob.authTag, 'base64');
    const ciphertext = Buffer.from(blob.ciphertext, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

const g = globalThis as unknown as {
  __spPlatformVaultCache?: Partial<Record<PlatformCredentialKey, { value: string; updatedAt: string; updatedBy: string }>>;
  __spPlatformVaultLoaded?: boolean;
  __spPlatformVaultHydratedAt?: number;
};

const API_TOKEN_KEYS = new Set<PlatformCredentialKey>([
  'GROQ_API_KEY',
  'OPENAI_API_KEY',
  'GEMINI_API_KEY',
  'UDDOKTAPAY_API_KEY',
]);

function stripOuterQuotes(raw: string): string {
  let s = raw.trim();
  while (s.length >= 2) {
    const first = s[0];
    const last = s[s.length - 1];
    if (
      (first === '"' && last === '"') ||
      (first === "'" && last === "'") ||
      (first === '`' && last === '`') ||
      (first === '“' && last === '”') ||
      (first === '‘' && last === '’')
    ) {
      s = s.slice(1, -1).trim();
    } else {
      break;
    }
  }
  return s;
}

export function normalizePlatformCredentialValue(
  key: PlatformCredentialKey,
  rawValue: string | undefined | null
): string {
  let s = stripOuterQuotes(String(rawValue || ''));
  if (!s) return '';

  // Strip accidental `KEY_NAME=value` paste (e.g. `GROQ_API_KEY=gsk_...`)
  const envPrefix = new RegExp(`^(?:export\\s+)?${key}\\s*=\\s*`, 'i');
  if (envPrefix.test(s)) {
    s = stripOuterQuotes(s.replace(envPrefix, ''));
  }

  // Strip accidental `Bearer ` prefix on API keys
  if (API_TOKEN_KEYS.has(key) || key.endsWith('_SECRET') || key.endsWith('_TOKEN')) {
    if (/^bearer\s+/i.test(s)) {
      s = stripOuterQuotes(s.replace(/^bearer\s+/i, ''));
    }
  }

  if (API_TOKEN_KEYS.has(key)) {
    s = s.replace(/\s+/g, '');
  }

  return s.trim();
}

export function isApiKeyPlaceholder(value: string): boolean {
  const lower = value.trim().toLowerCase();
  if (!lower) return true;
  if (/^(?:gsk_x+|sk-x+|aiza[x_]+|your[_-]|paste[_-]|replace[_-]|dummy|placeholder|changeme|example)/i.test(lower)) {
    return true;
  }
  if (/^(.)\1{12,}$/.test(lower) || /xxx{3,}/i.test(lower)) {
    return true;
  }
  return false;
}

export function isPlatformApiKeyFormatValid(
  key: 'GROQ_API_KEY' | 'OPENAI_API_KEY' | 'GEMINI_API_KEY',
  value: string
): boolean {
  const v = normalizePlatformCredentialValue(key, value);
  if (!v || isApiKeyPlaceholder(v)) return false;
  if (key === 'GROQ_API_KEY') {
    return /^gsk_[A-Za-z0-9_-]{20,}$/.test(v);
  }
  if (key === 'OPENAI_API_KEY') {
    return /^sk-[A-Za-z0-9_-]{20,}$/.test(v);
  }
  if (key === 'GEMINI_API_KEY') {
    return /^AIza[A-Za-z0-9_-]{20,}$/.test(v);
  }
  return v.length >= 16;
}

function readVaultFromDisk(): LocalVaultFile {
  const filePath = getVaultFilePath();
  if (!fs.existsSync(filePath)) {
    return { version: 1, entries: {} };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<LocalVaultFile>;
    return {
      version: 1,
      entries: parsed.entries && typeof parsed.entries === 'object' ? parsed.entries : {},
    };
  } catch {
    return { version: 1, entries: {} };
  }
}

function writeVaultToDisk(vault: LocalVaultFile): void {
  const filePath = getVaultFilePath();
  safeWriteFileAtomic(filePath, JSON.stringify(vault, null, 2));
}

function ensureLocalCacheLoaded() {
  if (g.__spPlatformVaultLoaded && g.__spPlatformVaultCache) {
    return g.__spPlatformVaultCache;
  }
  const cache: Partial<Record<PlatformCredentialKey, { value: string; updatedAt: string; updatedBy: string }>> = {};
  const disk = readVaultFromDisk();
  for (const [k, blob] of Object.entries(disk.entries || {})) {
    const key = k as PlatformCredentialKey;
    if (!SPEC_BY_KEY.has(key) || !blob) continue;
    const dec = decryptValue(blob);
    const normalized = dec ? normalizePlatformCredentialValue(key, dec) : '';
    if (normalized) {
      cache[key] = {
        value: normalized,
        updatedAt: blob.updatedAt || '',
        updatedBy: blob.updatedBy || '',
      };
    }
  }
  g.__spPlatformVaultCache = cache;
  g.__spPlatformVaultLoaded = true;
  return cache;
}

export function clearPlatformSecretsCache(): void {
  g.__spPlatformVaultLoaded = false;
  g.__spPlatformVaultCache = undefined;
  g.__spPlatformVaultHydratedAt = undefined;
}

export async function hydratePlatformSecretsFromFirestore(
  ctx?: ServerFirestoreContext | null,
  force = false
): Promise<boolean> {
  if (!force && g.__spPlatformVaultHydratedAt && Date.now() - g.__spPlatformVaultHydratedAt < 60_000) {
    return true;
  }
  const fsCtx = ctx ?? (await getAdminContext().catch(() => null));
  if (!fsCtx) return false;
  try {
    const doc = await fsGetDoc(fsCtx, 'systemConfigSecrets/platformApis').catch(() => null);
    g.__spPlatformVaultHydratedAt = Date.now();
    if (!doc || typeof doc.entriesJson !== 'string') return false;
    const entries = JSON.parse(doc.entriesJson) as Partial<Record<PlatformCredentialKey, VaultEncryptedBlob>>;
    if (!entries || typeof entries !== 'object') return false;
    const cache = ensureLocalCacheLoaded();
    let changed = false;
    for (const [k, blob] of Object.entries(entries)) {
      const key = k as PlatformCredentialKey;
      if (!SPEC_BY_KEY.has(key) || !blob) continue;
      if (!cache[key]) {
        const dec = decryptValue(blob);
        const normalized = dec ? normalizePlatformCredentialValue(key, dec) : '';
        if (normalized) {
          cache[key] = {
            value: normalized,
            updatedAt: blob.updatedAt || '',
            updatedBy: blob.updatedBy || '',
          };
          changed = true;
        }
      }
    }
    if (changed) {
      writeVaultToDisk({ version: 1, entries });
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves a server-side API credential synchronously:
 * 1) Encrypted Admin Panel Vault override (if configured)
 * 2) Server environment variable (`process.env[key]`)
 * 3) Optional safe non-secret default (e.g. `META_GRAPH_API_VERSION = 'v22.0'`)
 */
function readEnvForPlatformKey(key: PlatformCredentialKey): string {
  if (key === 'META_VERIFY_TOKEN') {
    return normalizePlatformCredentialValue(key, getMetaVerifyTokenEnv());
  }
  return normalizePlatformCredentialValue(key, process.env[key]);
}

export function getPlatformCredential(key: PlatformCredentialKey): string {
  const cache = ensureLocalCacheLoaded();
  const fromVault = cache[key]?.value;
  if (fromVault && fromVault.trim()) {
    return normalizePlatformCredentialValue(key, fromVault);
  }
  const fromEnv = readEnvForPlatformKey(key);
  if (fromEnv) return fromEnv;
  return SPEC_BY_KEY.get(key)?.defaultValue || '';
}

export function isPlatformCredentialConfigured(key: PlatformCredentialKey): boolean {
  return Boolean(getPlatformCredential(key));
}

export function getPlatformCredentialDiagnostics(key: PlatformCredentialKey): {
  configured: boolean;
  source: 'admin_vault' | 'env' | 'default' | 'none';
  formatValid: boolean;
} {
  const cache = ensureLocalCacheLoaded();
  const fromVault = cache[key]?.value ? normalizePlatformCredentialValue(key, cache[key]?.value) : '';
  const fromEnv = readEnvForPlatformKey(key);
  const def = SPEC_BY_KEY.get(key)?.defaultValue || '';
  const resolved = fromVault || fromEnv || def;
  const source: 'admin_vault' | 'env' | 'default' | 'none' = fromVault
    ? 'admin_vault'
    : fromEnv
    ? 'env'
    : def
    ? 'default'
    : 'none';

  let formatValid = Boolean(resolved);
  if (key === 'GROQ_API_KEY' || key === 'OPENAI_API_KEY' || key === 'GEMINI_API_KEY') {
    formatValid = isPlatformApiKeyFormatValid(key, resolved);
  }
  return {
    configured: Boolean(fromVault || fromEnv),
    source,
    formatValid,
  };
}

function validateCredentialValue(key: PlatformCredentialKey, rawValue: string): string | null {
  const v = normalizePlatformCredentialValue(key, rawValue);
  if (!v) return '';
  if (v.length > 1000) {
    throw new Error(`${key} মানটি সর্বোচ্চ ১০০০ অক্ষরের মধ্যে হতে হবে।`);
  }
  if (/[\u0000\r\n]/.test(v)) {
    throw new Error(`${key} মানে অবৈধ অক্ষর পাওয়া গেছে।`);
  }
  if (key === 'GROQ_API_KEY') {
    if (isApiKeyPlaceholder(v) || !v.startsWith('gsk_') || v.length < 24) {
      throw new Error('GROQ_API_KEY অবশ্যই বৈধ "gsk_..." ফরম্যাটের হতে হবে (প্লেসহোল্ডার বা অসম্পূর্ণ কী নয়)।');
    }
  }
  if (key === 'OPENAI_API_KEY') {
    if (isApiKeyPlaceholder(v) || !v.startsWith('sk-') || v.length < 24) {
      throw new Error('OPENAI_API_KEY অবশ্যই বৈধ "sk-..." ফরম্যাটের হতে হবে।');
    }
  }
  if (key === 'GEMINI_API_KEY') {
    if (isApiKeyPlaceholder(v) || !v.startsWith('AIza') || v.length < 24) {
      throw new Error('GEMINI_API_KEY অবশ্যই বৈধ "AIza..." ফরম্যাটের হতে হবে।');
    }
  }
  if (key === 'UDDOKTAPAY_BASE_URL' || key === 'BKASH_BASE_URL' || key === 'META_REDIRECT_URI') {
    let parsed: URL;
    try {
      parsed = new URL(v);
    } catch {
      throw new Error(`${key} একটি বৈধ URL হতে হবে।`);
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error(`${key} শুধুমাত্র http/https প্রোটোকল সমর্থন করে।`);
    }
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '127.0.0.1' ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host === 'metadata.google.internal' ||
      host.endsWith('.internal') ||
      host.endsWith('.local')
    ) {
      throw new Error(`${key} অনুমোদিত পাবলিক ডোমেইন নয়।`);
    }
    return v.replace(/\/+$/, '');
  }
  if (key === 'META_GRAPH_API_VERSION') {
    if (!/^v\d{1,2}\.\d$/.test(v)) {
      throw new Error('Graph API ভার্সন ফরম্যাট v22.0 এর মতো হতে হবে।');
    }
  }
  return v;
}

export interface PlatformCredentialInputPatch {
  values?: Partial<Record<PlatformCredentialKey, string>>;
  clearKeys?: PlatformCredentialKey[];
}

export async function savePlatformCredentials(
  patch: PlatformCredentialInputPatch,
  updatedBy: string,
  ctx?: ServerFirestoreContext | null
): Promise<{
  updatedKeys: PlatformCredentialKey[];
  clearedKeys: PlatformCredentialKey[];
  storage: 'firestore_and_local' | 'local_encrypted';
}> {
  const disk = readVaultFromDisk();
  const cache = ensureLocalCacheLoaded();
  const updatedKeys: PlatformCredentialKey[] = [];
  const clearedKeys: PlatformCredentialKey[] = [];

  if (Array.isArray(patch.clearKeys)) {
    for (const rawKey of patch.clearKeys) {
      if (!SPEC_BY_KEY.has(rawKey)) continue;
      if (disk.entries[rawKey] || cache[rawKey]) {
        delete disk.entries[rawKey];
        delete cache[rawKey];
        clearedKeys.push(rawKey);
      }
    }
  }

  if (patch.values && typeof patch.values === 'object') {
    for (const [k, rawVal] of Object.entries(patch.values)) {
      const key = k as PlatformCredentialKey;
      if (!SPEC_BY_KEY.has(key) || typeof rawVal !== 'string') continue;
      const cleaned = validateCredentialValue(key, rawVal);
      if (!cleaned) continue;
      const blob = encryptValue(cleaned, updatedBy);
      disk.entries[key] = blob;
      cache[key] = {
        value: cleaned,
        updatedAt: blob.updatedAt,
        updatedBy: blob.updatedBy,
      };
      updatedKeys.push(key);
    }
  }

  writeVaultToDisk(disk);

  let storage: 'firestore_and_local' | 'local_encrypted' = 'local_encrypted';
  const fsCtx = ctx ?? (await getAdminContext().catch(() => null));
  if (fsCtx) {
    try {
      await fsPatchDoc(fsCtx, 'systemConfigSecrets/platformApis', {
        version: 1,
        entriesJson: JSON.stringify(disk.entries),
        updatedAt: fsTimestamp(new Date().toISOString()),
        updatedBy: updatedBy.slice(0, 180),
      });
      storage = 'firestore_and_local';
    } catch {
      storage = 'local_encrypted';
    }
  }

  return { updatedKeys, clearedKeys, storage };
}

function maskSecretHint(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 6) return '••••••';
  return `••••${trimmed.slice(-4)}`;
}

export interface SafeCredentialFieldStatus {
  key: PlatformCredentialKey;
  group: PlatformCredentialSpec['group'];
  label: string;
  labelBn: string;
  isSecret: boolean;
  configured: boolean;
  source: 'admin_vault' | 'env' | 'default' | 'none';
  maskedHint: string;
  /** Only populated for non-secret configuration values (e.g. URLs, Meta App ID). Never secrets. */
  publicValue: string;
  updatedAt: string;
  updatedBy: string;
}

export function getSafePlatformCredentialsStatus(): {
  usingEnvEncryptionKey: boolean;
  fields: SafeCredentialFieldStatus[];
} {
  const cache = ensureLocalCacheLoaded();
  const usingEnvEncryptionKey = getEncryptionKeyEnv().length >= 16;

  const fields: SafeCredentialFieldStatus[] = PLATFORM_CREDENTIAL_SPECS.map((spec) => {
    const vaultEntry = cache[spec.key];
    const envVal = readEnvForPlatformKey(spec.key);
    const resolved = vaultEntry?.value || envVal || spec.defaultValue || '';
    const source: SafeCredentialFieldStatus['source'] = vaultEntry?.value
      ? 'admin_vault'
      : envVal
      ? 'env'
      : spec.defaultValue
      ? 'default'
      : 'none';

    return {
      key: spec.key,
      group: spec.group,
      label: spec.label,
      labelBn: spec.labelBn,
      isSecret: spec.isSecret,
      configured: Boolean(vaultEntry?.value || envVal),
      source,
      maskedHint: spec.isSecret && resolved ? maskSecretHint(resolved) : '',
      publicValue: !spec.isSecret ? resolved : '',
      updatedAt: vaultEntry?.updatedAt || '',
      updatedBy: vaultEntry?.updatedBy || '',
    };
  });

  return { usingEnvEncryptionKey, fields };
}
