import fs from 'node:fs';
import path from 'node:path';
import {
  decryptSecret,
  encryptSecret,
  generateTokenSecretReference,
  type EncryptedSecretPayload,
} from './metaCrypto.ts';
import { safeWriteFileAtomic } from './envConfig.ts';

export type MetaConnectionStatus =
  | 'Connected'
  | 'Token Expired'
  | 'Reauthorization Required'
  | 'Permission Missing'
  | 'Disconnected';

export interface VaultSecretRecord {
  tokenSecretReference: string;
  tenantId: string;
  pageId: string;
  connectedBy: string;
  encryptedToken: EncryptedSecretPayload;
  tokenExpiresAt: string;
  dataAccessExpiresAt: string;
  updatedAt: string;
}

export interface VaultPageIndexRecord {
  pageId: string;
  pageName: string;
  pagePicture: string;
  pageCategory: string;
  tenantId: string;
  connectedBy: string;
  tokenSecretReference: string;
  connectionStatus: MetaConnectionStatus;
  grantedPermissions: string[];
  pageTasks: string[];
  tokenExpiresAt: string;
  dataAccessExpiresAt: string;
  lastTokenValidationAt: string;
  aiAgentEnabled: boolean;
  connectedAt: string;
  updatedAt: string;
}

interface TokenVaultFile {
  version: 1;
  secrets: Record<string, VaultSecretRecord>;
  pageIndex: Record<string, VaultPageIndexRecord>;
}

const vaultGlobal = globalThis as typeof globalThis & { __spMemoryMetaTokenVault?: TokenVaultFile };

function getVaultFilePath(): string {
  const configured = (process.env['META_TOKEN_STORE_PATH'] || '').trim();
  if (configured) {
    return path.resolve(configured);
  }
  return path.resolve(process.cwd(), '.data', 'meta-token-vault.json');
}

function readVault(): TokenVaultFile {
  const filePath = getVaultFilePath();
  try {
    if (!fs.existsSync(filePath)) {
      return vaultGlobal.__spMemoryMetaTokenVault ?? { version: 1, secrets: {}, pageIndex: {} };
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<TokenVaultFile>;
    const normalized: TokenVaultFile = {
      version: 1,
      secrets: parsed.secrets && typeof parsed.secrets === 'object' ? parsed.secrets : {},
      pageIndex: parsed.pageIndex && typeof parsed.pageIndex === 'object' ? parsed.pageIndex : {},
    };
    vaultGlobal.__spMemoryMetaTokenVault = normalized;
    return normalized;
  } catch {
    return vaultGlobal.__spMemoryMetaTokenVault ?? { version: 1, secrets: {}, pageIndex: {} };
  }
}

function writeVault(vault: TokenVaultFile): void {
  vaultGlobal.__spMemoryMetaTokenVault = vault;
  safeWriteFileAtomic(getVaultFilePath(), JSON.stringify(vault, null, 2));
}

export interface SavePageTokenInput {
  pageId: string;
  pageName: string;
  pagePicture: string;
  pageCategory: string;
  tenantId: string;
  connectedBy: string;
  accessToken: string;
  connectionStatus: MetaConnectionStatus;
  grantedPermissions: string[];
  pageTasks: string[];
  tokenExpiresAt: string;
  dataAccessExpiresAt: string;
  lastTokenValidationAt: string;
}

export class CrossTenantPageConflictError extends Error {
  constructor(pageId: string) {
    super(`Facebook Page ${pageId} is already connected to another tenant.`);
    this.name = 'CrossTenantPageConflictError';
  }
}

/**
 * Encrypts the Page Access Token using AES-256-GCM and stores it strictly server-side.
 * Enforces single-tenant ownership per Facebook Page so no tenant can hijack another's Page.
 */
export function saveEncryptedPageConnection(input: SavePageTokenInput): VaultPageIndexRecord {
  const vault = readVault();
  const existing = vault.pageIndex[input.pageId];

  if (
    existing &&
    existing.connectionStatus !== 'Disconnected' &&
    existing.tenantId !== input.tenantId
  ) {
    throw new CrossTenantPageConflictError(input.pageId);
  }

  // Delete previous secret ref for this tenant+page if rotating token
  if (existing && existing.tenantId === input.tenantId && existing.tokenSecretReference) {
    delete vault.secrets[existing.tokenSecretReference];
  }

  const nowIso = new Date().toISOString();
  const tokenSecretReference = generateTokenSecretReference();
  const encryptedToken = encryptSecret(input.accessToken);

  vault.secrets[tokenSecretReference] = {
    tokenSecretReference,
    tenantId: input.tenantId,
    pageId: input.pageId,
    connectedBy: input.connectedBy,
    encryptedToken,
    tokenExpiresAt: input.tokenExpiresAt,
    dataAccessExpiresAt: input.dataAccessExpiresAt,
    updatedAt: nowIso,
  };

  const record: VaultPageIndexRecord = {
    pageId: input.pageId,
    pageName: input.pageName,
    pagePicture: input.pagePicture,
    pageCategory: input.pageCategory,
    tenantId: input.tenantId,
    connectedBy: input.connectedBy,
    tokenSecretReference,
    connectionStatus: input.connectionStatus,
    grantedPermissions: input.grantedPermissions,
    pageTasks: input.pageTasks,
    tokenExpiresAt: input.tokenExpiresAt,
    dataAccessExpiresAt: input.dataAccessExpiresAt,
    lastTokenValidationAt: input.lastTokenValidationAt,
    aiAgentEnabled: false, // Phase 4 strictly keeps AI disabled until Phase 5
    connectedAt:
      existing && existing.tenantId === input.tenantId && existing.connectionStatus !== 'Disconnected'
        ? existing.connectedAt
        : nowIso,
    updatedAt: nowIso,
  };

  vault.pageIndex[input.pageId] = record;
  writeVault(vault);
  return record;
}

export function getPageIndexForTenant(tenantId: string, pageId: string): VaultPageIndexRecord | null {
  const vault = readVault();
  const entry = vault.pageIndex[pageId];
  if (!entry || entry.tenantId !== tenantId) return null;
  return entry;
}

export function listSafePagesForTenant(tenantId: string): VaultPageIndexRecord[] {
  const vault = readVault();
  return Object.values(vault.pageIndex)
    .filter((entry) => entry.tenantId === tenantId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function isPageConnectedByOtherTenant(pageId: string, tenantId: string): boolean {
  const vault = readVault();
  const entry = vault.pageIndex[pageId];
  return Boolean(entry && entry.connectionStatus !== 'Disconnected' && entry.tenantId !== tenantId);
}

/**
 * Decrypts a stored Page Access Token STRICTLY on the server after verifying tenant ownership.
 */
export function getDecryptedPageTokenForTenant(tenantId: string, pageId: string): string | null {
  const vault = readVault();
  const entry = vault.pageIndex[pageId];
  if (!entry || entry.tenantId !== tenantId || !entry.tokenSecretReference) {
    return null;
  }
  const secret = vault.secrets[entry.tokenSecretReference];
  if (!secret || secret.tenantId !== tenantId || secret.pageId !== pageId) {
    return null;
  }
  return decryptSecret(secret.encryptedToken);
}

export function updatePageValidationRecord(
  tenantId: string,
  pageId: string,
  patch: Partial<
    Pick<
      VaultPageIndexRecord,
      'connectionStatus' | 'grantedPermissions' | 'pageTasks' | 'tokenExpiresAt' | 'dataAccessExpiresAt' | 'lastTokenValidationAt' | 'pageName' | 'pagePicture'
    >
  >
): VaultPageIndexRecord | null {
  const vault = readVault();
  const entry = vault.pageIndex[pageId];
  if (!entry || entry.tenantId !== tenantId) return null;
  const updated: VaultPageIndexRecord = {
    ...entry,
    ...patch,
    aiAgentEnabled: false,
    updatedAt: new Date().toISOString(),
  };
  vault.pageIndex[pageId] = updated;
  writeVault(vault);
  return updated;
}

/**
 * Securely removes the encrypted token record and marks the Page as Disconnected.
 * Leaves every other connected Page for the tenant completely untouched.
 */
export function disconnectPageTokenForTenant(
  tenantId: string,
  pageId: string
): VaultPageIndexRecord | null {
  const vault = readVault();
  const entry = vault.pageIndex[pageId];
  if (!entry || entry.tenantId !== tenantId) return null;

  if (entry.tokenSecretReference && vault.secrets[entry.tokenSecretReference]) {
    delete vault.secrets[entry.tokenSecretReference];
  }

  const nowIso = new Date().toISOString();
  const updated: VaultPageIndexRecord = {
    ...entry,
    tokenSecretReference: '',
    connectionStatus: 'Disconnected',
    aiAgentEnabled: false,
    lastTokenValidationAt: nowIso,
    updatedAt: nowIso,
  };
  vault.pageIndex[pageId] = updated;
  writeVault(vault);
  return updated;
}

/**
 * Phase 5 Messenger Webhook preparation helper.
 * Resolves which tenant owns an incoming `pageId`, its connection status, and provides
 * a lazy server-only token decryptor. Does NOT activate any webhook or AI reply in Phase 4.
 */
export function resolvePageForWebhook(pageId: string): {
  pageId: string;
  tenantId: string;
  pageName: string;
  tokenSecretReference: string;
  connectionStatus: MetaConnectionStatus;
  getDecryptedAccessToken: () => string | null;
} | null {
  const vault = readVault();
  const entry = vault.pageIndex[pageId];
  if (!entry || entry.connectionStatus === 'Disconnected') return null;
  return {
    pageId: entry.pageId,
    tenantId: entry.tenantId,
    pageName: entry.pageName,
    tokenSecretReference: entry.tokenSecretReference,
    connectionStatus: entry.connectionStatus,
    getDecryptedAccessToken: () => getDecryptedPageTokenForTenant(entry.tenantId, entry.pageId),
  };
}

/**
 * Super Admin metadata-only listing across tenants.
 * NEVER exposes encrypted tokens, raw Page Access Tokens, or secret references.
 */
export function listAllSafePagesForSuperAdmin(): Array<{
  pageId: string;
  tenantId: string;
  pageName: string;
  pagePicture: string;
  pageCategory: string;
  connectionStatus: MetaConnectionStatus;
  grantedPermissions: string[];
  tokenExpiresAt: string;
  lastTokenValidationAt: string;
  aiAgentEnabled: boolean;
  connectedAt: string;
  updatedAt: string;
}> {
  const vault = readVault();
  return Object.values(vault.pageIndex)
    .map((entry) => ({
      pageId: entry.pageId,
      tenantId: entry.tenantId,
      pageName: entry.pageName,
      pagePicture: entry.pagePicture,
      pageCategory: entry.pageCategory,
      connectionStatus: entry.connectionStatus,
      grantedPermissions: entry.grantedPermissions,
      tokenExpiresAt: entry.tokenExpiresAt,
      lastTokenValidationAt: entry.lastTokenValidationAt,
      aiAgentEnabled: Boolean(entry.aiAgentEnabled),
      connectedAt: entry.connectedAt,
      updatedAt: entry.updatedAt,
    }))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
