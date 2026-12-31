import fs from 'node:fs';
import path from 'node:path';
import {
  decryptSecret,
  encryptSecret,
  type EncryptedSecretPayload,
} from './metaCrypto.ts';

/**
 * Per-tenant encrypted Steadfast Courier API credential vault.
 *
 * Strictly server-side:
 * - Encrypts both `apiKey` and `secretKey` with AES-256-GCM via `TOKEN_ENCRYPTION_KEY`.
 * - Persists to `.data/steadfast-vault.json` (mode 0600) — never in Firestore client collections.
 * - `getSafeSteadfastStatus(tenantId)` NEVER exposes raw or encrypted keys to the browser.
 */

export interface SteadfastVaultMeta {
  merchantId?: string;
  storeId?: string;
  pickupAddress?: string;
  contactPhone?: string;
  pickupInfo?: string;
}

interface SteadfastVaultEntry {
  tenantId: string;
  encryptedApiKey: EncryptedSecretPayload;
  encryptedSecretKey: EncryptedSecretPayload;
  apiKeyLast4: string;
  merchantId: string;
  storeId: string;
  pickupAddress: string;
  contactPhone: string;
  pickupInfo: string;
  updatedAt: string;
}

interface SteadfastVaultFile {
  version: 1;
  tenants: Record<string, SteadfastVaultEntry>;
}

export interface SafeSteadfastStatus {
  connected: boolean;
  provider: 'steadfast';
  apiKeyLast4: string;
  merchantId: string;
  storeId: string;
  pickupAddress: string;
  contactPhone: string;
  pickupInfo: string;
  updatedAt: string;
}

export interface DecryptedSteadfastCredentials {
  apiKey: string;
  secretKey: string;
  merchantId: string;
  storeId: string;
  pickupAddress: string;
  contactPhone: string;
  pickupInfo: string;
}

function getVaultFilePath(): string {
  const configured = (process.env['STEADFAST_VAULT_PATH'] || '').trim();
  if (configured) return path.resolve(configured);
  return path.resolve(process.cwd(), '.data', 'steadfast-vault.json');
}

function ensureVaultDir(filePath: string): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
}

function readVault(): SteadfastVaultFile {
  const filePath = getVaultFilePath();
  if (!fs.existsSync(filePath)) {
    return { version: 1, tenants: {} };
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<SteadfastVaultFile>;
    return {
      version: 1,
      tenants: parsed.tenants && typeof parsed.tenants === 'object' ? parsed.tenants : {},
    };
  } catch {
    return { version: 1, tenants: {} };
  }
}

function writeVault(vault: SteadfastVaultFile): void {
  const filePath = getVaultFilePath();
  ensureVaultDir(filePath);
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(vault, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Best-effort POSIX permission hardening
  }
}

function maskLast4(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length <= 4) return '****';
  return trimmed.slice(-4);
}

/**
 * Encrypts and stores per-tenant Steadfast credentials.
 * If `apiKey` or `secretKey` is left empty on metadata update, preserves existing encrypted key.
 */
export function saveSteadfastCredentials(
  tenantId: string,
  input: {
    apiKey?: string;
    secretKey?: string;
    merchantId?: string;
    storeId?: string;
    pickupAddress?: string;
    contactPhone?: string;
    pickupInfo?: string;
  }
): SafeSteadfastStatus {
  const tid = tenantId.trim();
  if (!tid) throw new Error('tenantId is required');

  const vault = readVault();
  const existing = vault.tenants[tid];

  const newApiKey = (input.apiKey || '').trim();
  const newSecretKey = (input.secretKey || '').trim();

  if (!existing && (!newApiKey || !newSecretKey)) {
    throw new Error('Steadfast API Key এবং Secret Key উভয়ই প্রদান করতে হবে।');
  }

  const encryptedApiKey = newApiKey
    ? encryptSecret(newApiKey)
    : existing!.encryptedApiKey;
  const encryptedSecretKey = newSecretKey
    ? encryptSecret(newSecretKey)
    : existing!.encryptedSecretKey;
  const apiKeyLast4 = newApiKey ? maskLast4(newApiKey) : existing!.apiKeyLast4;

  const nowIso = new Date().toISOString();
  const entry: SteadfastVaultEntry = {
    tenantId: tid,
    encryptedApiKey,
    encryptedSecretKey,
    apiKeyLast4,
    merchantId: (input.merchantId ?? existing?.merchantId ?? '').trim().slice(0, 120),
    storeId: (input.storeId ?? existing?.storeId ?? '').trim().slice(0, 120),
    pickupAddress: (input.pickupAddress ?? existing?.pickupAddress ?? '').trim().slice(0, 300),
    contactPhone: (input.contactPhone ?? existing?.contactPhone ?? '').trim().slice(0, 30),
    pickupInfo: (input.pickupInfo ?? existing?.pickupInfo ?? '').trim().slice(0, 300),
    updatedAt: nowIso,
  };

  vault.tenants[tid] = entry;
  writeVault(vault);

  return {
    connected: true,
    provider: 'steadfast',
    apiKeyLast4: entry.apiKeyLast4,
    merchantId: entry.merchantId,
    storeId: entry.storeId,
    pickupAddress: entry.pickupAddress,
    contactPhone: entry.contactPhone,
    pickupInfo: entry.pickupInfo,
    updatedAt: entry.updatedAt,
  };
}

/**
 * Returns ONLY non-secret metadata safe to send to the authenticated tenant's browser.
 */
export function getSafeSteadfastStatus(tenantId: string): SafeSteadfastStatus {
  const vault = readVault();
  const entry = vault.tenants[tenantId.trim()];
  if (!entry) {
    return {
      connected: false,
      provider: 'steadfast',
      apiKeyLast4: '',
      merchantId: '',
      storeId: '',
      pickupAddress: '',
      contactPhone: '',
      pickupInfo: '',
      updatedAt: '',
    };
  }
  return {
    connected: true,
    provider: 'steadfast',
    apiKeyLast4: entry.apiKeyLast4,
    merchantId: entry.merchantId,
    storeId: entry.storeId,
    pickupAddress: entry.pickupAddress,
    contactPhone: entry.contactPhone,
    pickupInfo: entry.pickupInfo,
    updatedAt: entry.updatedAt,
  };
}

/**
 * Decrypts a tenant's Steadfast API credentials strictly on the server.
 */
export function getDecryptedSteadfastCredentials(
  tenantId: string
): DecryptedSteadfastCredentials | null {
  const vault = readVault();
  const entry = vault.tenants[tenantId.trim()];
  if (!entry) return null;

  const apiKey = decryptSecret(entry.encryptedApiKey);
  const secretKey = decryptSecret(entry.encryptedSecretKey);
  if (!apiKey || !secretKey) return null;

  return {
    apiKey,
    secretKey,
    merchantId: entry.merchantId,
    storeId: entry.storeId,
    pickupAddress: entry.pickupAddress,
    contactPhone: entry.contactPhone,
    pickupInfo: entry.pickupInfo,
  };
}

export function deleteSteadfastCredentials(tenantId: string): boolean {
  const tid = tenantId.trim();
  const vault = readVault();
  if (!vault.tenants[tid]) return false;
  delete vault.tenants[tid];
  writeVault(vault);
  return true;
}
