import fs from 'node:fs';
import path from 'node:path';
import {
  decryptSecret,
  encryptSecret,
  generateTokenSecretReference,
  type EncryptedSecretPayload,
} from './metaCrypto.ts';
import { safeWriteFileAtomic } from './envConfig.ts';
import {
  fsDeleteDoc,
  fsGetDoc,
  fsListCollection,
  fsPatchDoc,
  getAdminContext,
  sanitizeDocId,
  type ServerFirestoreContext,
} from './firestoreAdmin.ts';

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
  aiAgentEnabled?: boolean;
}

export class CrossTenantPageConflictError extends Error {
  constructor(pageId: string) {
    super(`Facebook Page ${pageId} is already connected to another tenant.`);
    this.name = 'CrossTenantPageConflictError';
  }
}

function isEncryptedSecretPayload(val: unknown): val is EncryptedSecretPayload {
  if (!val || typeof val !== 'object') return false;
  const obj = val as Record<string, unknown>;
  return (
    obj.alg === 'aes-256-gcm' &&
    typeof obj.iv === 'string' &&
    typeof obj.authTag === 'string' &&
    typeof obj.ciphertext === 'string'
  );
}

function normalizeConnectionStatus(raw: unknown): MetaConnectionStatus {
  const allowed: MetaConnectionStatus[] = [
    'Connected',
    'Token Expired',
    'Reauthorization Required',
    'Permission Missing',
    'Disconnected',
  ];
  return typeof raw === 'string' && allowed.includes(raw as MetaConnectionStatus)
    ? (raw as MetaConnectionStatus)
    : 'Reauthorization Required';
}

function parseDirectoryDoc(doc: Record<string, unknown>): VaultPageIndexRecord | null {
  const pageId = typeof doc.pageId === 'string' ? doc.pageId.trim() : String(doc.__id || '').trim();
  const tenantId = typeof doc.tenantId === 'string' ? doc.tenantId.trim() : '';
  if (!pageId || !tenantId) return null;
  const connectionStatus = normalizeConnectionStatus(doc.connectionStatus);
  const aiAgentEnabled =
    connectionStatus === 'Connected' ? Boolean(doc.aiAgentEnabled) : false;
  return {
    pageId,
    pageName: typeof doc.pageName === 'string' ? doc.pageName : 'Facebook Page',
    pagePicture: typeof doc.pagePicture === 'string' ? doc.pagePicture : '',
    pageCategory: typeof doc.pageCategory === 'string' ? doc.pageCategory : 'Facebook Page',
    tenantId,
    connectedBy: typeof doc.connectedBy === 'string' ? doc.connectedBy : '',
    tokenSecretReference:
      typeof doc.tokenSecretReference === 'string' ? doc.tokenSecretReference : '',
    connectionStatus,
    grantedPermissions: Array.isArray(doc.grantedPermissions)
      ? doc.grantedPermissions.map(String)
      : [],
    pageTasks: Array.isArray(doc.pageTasks) ? doc.pageTasks.map(String) : [],
    tokenExpiresAt: typeof doc.tokenExpiresAt === 'string' ? doc.tokenExpiresAt : 'unknown',
    dataAccessExpiresAt:
      typeof doc.dataAccessExpiresAt === 'string' ? doc.dataAccessExpiresAt : 'unknown',
    lastTokenValidationAt:
      typeof doc.lastTokenValidationAt === 'string' ? doc.lastTokenValidationAt : '',
    aiAgentEnabled,
    connectedAt: typeof doc.connectedAt === 'string' ? doc.connectedAt : '',
    updatedAt: typeof doc.updatedAt === 'string' ? doc.updatedAt : '',
  };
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
    aiAgentEnabled:
      typeof input.aiAgentEnabled === 'boolean'
        ? input.aiAgentEnabled
        : input.connectionStatus === 'Connected',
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

/**
 * Persists encrypted Meta Page Access Token & server-only Page Directory in Firestore
 * (`facebookPageDirectory/{pageId}` and `metaSecrets/{tokenSecretReference}`),
 * both protected by `allow read, write: if false;` in `firestore.rules`.
 */
export async function syncPageVaultToFirestore(
  pageRecord: VaultPageIndexRecord,
  options?: {
    ctx?: ServerFirestoreContext | null;
    previousSecretReference?: string;
    accessToken?: string;
  }
): Promise<boolean> {
  const ctx = options?.ctx ?? (await getAdminContext().catch(() => null));
  if (!ctx) return false;

  const safePageId = sanitizeDocId(pageRecord.pageId);
  const safeTenantId = sanitizeDocId(pageRecord.tenantId);

  try {
    await fsPatchDoc(ctx, `facebookPageDirectory/${safePageId}`, {
      pageId: pageRecord.pageId,
      pageName: pageRecord.pageName,
      pagePicture: pageRecord.pagePicture,
      pageCategory: pageRecord.pageCategory,
      tenantId: safeTenantId,
      connectedBy: pageRecord.connectedBy,
      tokenSecretReference: pageRecord.tokenSecretReference,
      connectionStatus: pageRecord.connectionStatus,
      grantedPermissions: pageRecord.grantedPermissions,
      pageTasks: pageRecord.pageTasks,
      tokenExpiresAt: pageRecord.tokenExpiresAt,
      dataAccessExpiresAt: pageRecord.dataAccessExpiresAt,
      lastTokenValidationAt: pageRecord.lastTokenValidationAt,
      aiAgentEnabled: Boolean(pageRecord.aiAgentEnabled),
      connectedAt: pageRecord.connectedAt,
      updatedAt: pageRecord.updatedAt,
    });

    const vault = readVault();
    let secretRecord = pageRecord.tokenSecretReference
      ? vault.secrets[pageRecord.tokenSecretReference]
      : undefined;

    if (!secretRecord && options?.accessToken && pageRecord.tokenSecretReference) {
      secretRecord = {
        tokenSecretReference: pageRecord.tokenSecretReference,
        tenantId: safeTenantId,
        pageId: pageRecord.pageId,
        connectedBy: pageRecord.connectedBy,
        encryptedToken: encryptSecret(options.accessToken),
        tokenExpiresAt: pageRecord.tokenExpiresAt,
        dataAccessExpiresAt: pageRecord.dataAccessExpiresAt,
        updatedAt: pageRecord.updatedAt,
      };
    }

    if (
      pageRecord.connectionStatus !== 'Disconnected' &&
      pageRecord.tokenSecretReference &&
      secretRecord
    ) {
      const safeRef = sanitizeDocId(pageRecord.tokenSecretReference);
      await fsPatchDoc(ctx, `metaSecrets/${safeRef}`, {
        tokenSecretReference: secretRecord.tokenSecretReference,
        tenantId: safeTenantId,
        pageId: pageRecord.pageId,
        connectedBy: secretRecord.connectedBy,
        encryptedToken: secretRecord.encryptedToken,
        tokenExpiresAt: secretRecord.tokenExpiresAt,
        dataAccessExpiresAt: secretRecord.dataAccessExpiresAt,
        updatedAt: secretRecord.updatedAt,
      });
    }

    if (
      options?.previousSecretReference &&
      options.previousSecretReference !== pageRecord.tokenSecretReference
    ) {
      await fsDeleteDoc(
        ctx,
        `metaSecrets/${sanitizeDocId(options.previousSecretReference)}`
      ).catch(() => {});
    }

    if (pageRecord.connectionStatus === 'Disconnected' && options?.previousSecretReference) {
      await fsDeleteDoc(
        ctx,
        `metaSecrets/${sanitizeDocId(options.previousSecretReference)}`
      ).catch(() => {});
    }

    return true;
  } catch {
    return false;
  }
}

export function getPageIndexForTenant(tenantId: string, pageId: string): VaultPageIndexRecord | null {
  const vault = readVault();
  const entry = vault.pageIndex[pageId];
  if (!entry || entry.tenantId !== tenantId) return null;
  return entry;
}

function isFirestoreContextLike(
  value: unknown
): value is ServerFirestoreContext {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'projectId' in value &&
      'bearerToken' in value
  );
}

export interface VaultFirestoreLookupOpts {
  adminCtx?: ServerFirestoreContext | null;
  callerCtx?: ServerFirestoreContext | null;
}

export async function getPageIndexForTenantWithFirestore(
  tenantId: string,
  pageId: string,
  ctxOrOpts?: ServerFirestoreContext | VaultFirestoreLookupOpts | null
): Promise<VaultPageIndexRecord | null> {
  const local = getPageIndexForTenant(tenantId, pageId);
  if (local) return local;

  const opts: VaultFirestoreLookupOpts = isFirestoreContextLike(ctxOrOpts)
    ? { adminCtx: ctxOrOpts }
    : ctxOrOpts || {};

  const adminCtx = opts.adminCtx ?? (await getAdminContext().catch(() => null));
  if (adminCtx) {
    const dirDoc = await fsGetDoc(adminCtx, `facebookPageDirectory/${sanitizeDocId(pageId)}`).catch(
      () => null
    );
    if (dirDoc) {
      const parsed = parseDirectoryDoc(dirDoc);
      if (parsed && parsed.tenantId === tenantId) return parsed;
    }
  }

  // Fallback for authenticated merchant requests when Admin SDK is unavailable or cold-started
  if (opts.callerCtx) {
    const safeTenantId = sanitizeDocId(tenantId);
    const safePageId = sanitizeDocId(pageId);
    const pageDoc = await fsGetDoc(
      opts.callerCtx,
      `tenants/${safeTenantId}/facebookPages/${safePageId}`
    ).catch(() => null);
    if (pageDoc) {
      const parsed = parseDirectoryDoc({
        ...pageDoc,
        pageId: pageDoc.pageId || pageId,
        tenantId: pageDoc.tenantId || tenantId,
      });
      if (parsed && parsed.tenantId === tenantId) return parsed;
    }
  }

  return null;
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

/**
 * Fetches & decrypts the Facebook Page Access Token from Firestore (`facebookPageDirectory` +
 * `metaSecrets`), falling back to the local encrypted vault and lazily hydrating Firestore.
 * Supports:
 * 1) Encrypted AES-256-GCM token in `metaSecrets/{tokenSecretReference}`
 * 2) Direct encrypted token stored on `metaSecrets/{pageId}` (optional fallback)
 * 3) Local `.data/meta-token-vault.json` encrypted vault
 */
export async function getDecryptedPageTokenWithFirestore(
  tenantId: string,
  pageId: string,
  ctx?: ServerFirestoreContext | null
): Promise<string | null> {
  const safeTenantId = sanitizeDocId(tenantId);
  const safePageId = sanitizeDocId(pageId);
  const adminCtx = ctx ?? (await getAdminContext().catch(() => null));

  // 1. Primary Firestore server-only secret lookup (multi-instance / serverless safe)
  if (adminCtx) {
    try {
      const dirDoc = await fsGetDoc(adminCtx, `facebookPageDirectory/${safePageId}`);
      const parsedDir = dirDoc ? parseDirectoryDoc(dirDoc) : null;
      if (parsedDir && parsedDir.tenantId === safeTenantId && parsedDir.tokenSecretReference) {
        const secDoc = await fsGetDoc(
          adminCtx,
          `metaSecrets/${sanitizeDocId(parsedDir.tokenSecretReference)}`
        );
        if (
          secDoc &&
          String(secDoc.tenantId || '') === safeTenantId &&
          String(secDoc.pageId || '') === pageId &&
          isEncryptedSecretPayload(secDoc.encryptedToken)
        ) {
          return decryptSecret(secDoc.encryptedToken);
        }
      }

      // Defensive fallback if stored under metaSecrets/{pageId}
      const pageSecDoc = await fsGetDoc(adminCtx, `metaSecrets/${safePageId}`);
      if (
        pageSecDoc &&
        String(pageSecDoc.tenantId || '') === safeTenantId &&
        isEncryptedSecretPayload(pageSecDoc.encryptedToken)
      ) {
        return decryptSecret(pageSecDoc.encryptedToken);
      }
    } catch (err) {
      // If decryption fails due to bad key, bubble up clearly; otherwise try local vault fallback
      if (err instanceof Error && err.name === 'MissingEncryptionKeyError') {
        throw err;
      }
    }
  }

  // 2. Local encrypted vault fallback (plus lazy backfill to Firestore when Admin SDK is available)
  const localToken = getDecryptedPageTokenForTenant(tenantId, pageId);
  if (localToken && adminCtx) {
    const localEntry = getPageIndexForTenant(tenantId, pageId);
    if (localEntry) {
      void syncPageVaultToFirestore(localEntry, { ctx: adminCtx }).catch(() => {});
    }
  }
  return localToken;
}

export function updatePageValidationRecord(
  tenantId: string,
  pageId: string,
  patch: Partial<
    Pick<
      VaultPageIndexRecord,
      | 'connectionStatus'
      | 'grantedPermissions'
      | 'pageTasks'
      | 'tokenExpiresAt'
      | 'dataAccessExpiresAt'
      | 'lastTokenValidationAt'
      | 'pageName'
      | 'pagePicture'
      | 'aiAgentEnabled'
    >
  >
): VaultPageIndexRecord | null {
  const vault = readVault();
  const entry = vault.pageIndex[pageId];
  if (!entry || entry.tenantId !== tenantId) return null;
  const nextStatus = patch.connectionStatus ?? entry.connectionStatus;
  const updated: VaultPageIndexRecord = {
    ...entry,
    ...patch,
    aiAgentEnabled:
      typeof patch.aiAgentEnabled === 'boolean'
        ? patch.aiAgentEnabled
        : nextStatus === 'Connected'
        ? entry.aiAgentEnabled
        : false,
    updatedAt: new Date().toISOString(),
  };
  vault.pageIndex[pageId] = updated;
  writeVault(vault);
  return updated;
}

export async function updatePageValidationRecordWithFirestore(
  tenantId: string,
  pageId: string,
  patch: Partial<
    Pick<
      VaultPageIndexRecord,
      | 'connectionStatus'
      | 'grantedPermissions'
      | 'pageTasks'
      | 'tokenExpiresAt'
      | 'dataAccessExpiresAt'
      | 'lastTokenValidationAt'
      | 'pageName'
      | 'pagePicture'
      | 'aiAgentEnabled'
    >
  >,
  ctxOrOpts?: ServerFirestoreContext | VaultFirestoreLookupOpts | null
): Promise<VaultPageIndexRecord | null> {
  const opts: VaultFirestoreLookupOpts = isFirestoreContextLike(ctxOrOpts)
    ? { adminCtx: ctxOrOpts }
    : ctxOrOpts || {};

  let updated = updatePageValidationRecord(tenantId, pageId, patch);
  const adminCtx = opts.adminCtx ?? (await getAdminContext().catch(() => null));

  if (!updated && (adminCtx || opts.callerCtx)) {
    const dirEntry = await getPageIndexForTenantWithFirestore(tenantId, pageId, {
      adminCtx,
      callerCtx: opts.callerCtx,
    });
    if (dirEntry) {
      const nextStatus = patch.connectionStatus ?? dirEntry.connectionStatus;
      updated = {
        ...dirEntry,
        ...patch,
        aiAgentEnabled:
          typeof patch.aiAgentEnabled === 'boolean'
            ? patch.aiAgentEnabled
            : nextStatus === 'Connected'
            ? dirEntry.aiAgentEnabled
            : false,
        updatedAt: new Date().toISOString(),
      };
    }
  }

  if (updated && adminCtx) {
    await syncPageVaultToFirestore(updated, { ctx: adminCtx }).catch(() => {});
  }
  return updated;
}

export interface PageAISettings {
  pageId: string;
  tenantId: string;
  customInstructions: string;
  welcomeMessage: string;
  businessNameOverride: string;
  businessInfoOverride: string;
  languageOverride: 'inherit' | 'auto' | 'bn' | 'en' | 'banglish';
  connectedProductIds: string[];
  autoReplyDelaySec: number;
  autoCollectOrderOverride?: boolean;
  updatedAt: string;
}

function getPageSettingsDiskPath(): string {
  return path.resolve(process.cwd(), '.data', 'meta-page-settings.json');
}

function readPageSettingsDisk(): Record<string, PageAISettings> {
  try {
    const p = getPageSettingsDiskPath();
    if (fs.existsSync(p)) {
      return JSON.parse(fs.readFileSync(p, 'utf8')) as Record<string, PageAISettings>;
    }
  } catch {
    // Disk fallback
  }
  return {};
}

function writePageSettingsDisk(data: Record<string, PageAISettings>): void {
  try {
    safeWriteFileAtomic(getPageSettingsDiskPath(), JSON.stringify(data, null, 2));
  } catch {
    // Non-fatal
  }
}

export async function getPageAISettingsWithFirestore(
  tenantId: string,
  pageId: string,
  ctx?: ServerFirestoreContext | null
): Promise<PageAISettings> {
  const safePageId = sanitizeDocId(pageId);
  const disk = readPageSettingsDisk();
  const local = disk[pageId];

  const adminCtx = ctx ?? (await getAdminContext().catch(() => null));
  if (adminCtx) {
    try {
      const dirDoc = await fsGetDoc(adminCtx, `facebookPageDirectory/${safePageId}`);
      if (
        dirDoc &&
        String(dirDoc.tenantId || '') === tenantId &&
        typeof dirDoc.pageSettings === 'object' &&
        dirDoc.pageSettings
      ) {
        const s = dirDoc.pageSettings as Record<string, unknown>;
        const langRaw = typeof s.languageOverride === 'string' ? s.languageOverride : 'inherit';
        const languageOverride: PageAISettings['languageOverride'] =
          langRaw === 'auto' || langRaw === 'bn' || langRaw === 'en' || langRaw === 'banglish'
            ? langRaw
            : 'inherit';
        const connectedProductIds = Array.isArray(s.connectedProductIds)
          ? s.connectedProductIds
              .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
              .map((id) => id.trim().slice(0, 128))
              .slice(0, 100)
          : [];
        const settings: PageAISettings = {
          pageId,
          tenantId,
          customInstructions: typeof s.customInstructions === 'string' ? s.customInstructions : '',
          welcomeMessage: typeof s.welcomeMessage === 'string' ? s.welcomeMessage : '',
          businessNameOverride: typeof s.businessNameOverride === 'string' ? s.businessNameOverride : '',
          businessInfoOverride: typeof s.businessInfoOverride === 'string' ? s.businessInfoOverride : '',
          languageOverride,
          connectedProductIds,
          autoReplyDelaySec: typeof s.autoReplyDelaySec === 'number' ? Math.min(15, Math.max(0, s.autoReplyDelaySec)) : 0,
          autoCollectOrderOverride: typeof s.autoCollectOrderOverride === 'boolean' ? s.autoCollectOrderOverride : undefined,
          updatedAt: typeof s.updatedAt === 'string' ? s.updatedAt : '',
        };
        disk[pageId] = settings;
        writePageSettingsDisk(disk);
        return settings;
      }
    } catch {
      // Fall through to local
    }
  }

  if (local && local.tenantId === tenantId) {
    return {
      ...local,
      businessInfoOverride: typeof local.businessInfoOverride === 'string' ? local.businessInfoOverride : '',
      languageOverride:
        local.languageOverride === 'auto' ||
        local.languageOverride === 'bn' ||
        local.languageOverride === 'en' ||
        local.languageOverride === 'banglish'
          ? local.languageOverride
          : 'inherit',
      connectedProductIds: Array.isArray(local.connectedProductIds) ? local.connectedProductIds : [],
    };
  }

  return {
    pageId,
    tenantId,
    customInstructions: '',
    welcomeMessage: '',
    businessNameOverride: '',
    businessInfoOverride: '',
    languageOverride: 'inherit',
    connectedProductIds: [],
    autoReplyDelaySec: 0,
    updatedAt: '',
  };
}

export async function savePageAISettingsWithFirestore(
  tenantId: string,
  pageId: string,
  patch: Partial<Omit<PageAISettings, 'pageId' | 'tenantId' | 'updatedAt'>>,
  ctx?: ServerFirestoreContext | null
): Promise<PageAISettings> {
  const current = await getPageAISettingsWithFirestore(tenantId, pageId, ctx);
  const normalizedLang: PageAISettings['languageOverride'] =
    patch.languageOverride === 'auto' ||
    patch.languageOverride === 'bn' ||
    patch.languageOverride === 'en' ||
    patch.languageOverride === 'banglish' ||
    patch.languageOverride === 'inherit'
      ? patch.languageOverride
      : current.languageOverride;

  const normalizedProductIds = Array.isArray(patch.connectedProductIds)
    ? Array.from(
        new Set(
          patch.connectedProductIds
            .filter((id): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id.trim()))
            .map((id) => id.trim())
        )
      ).slice(0, 100)
    : current.connectedProductIds;

  const updated: PageAISettings = {
    pageId,
    tenantId,
    customInstructions:
      typeof patch.customInstructions === 'string'
        ? patch.customInstructions.slice(0, 1000)
        : current.customInstructions,
    welcomeMessage:
      typeof patch.welcomeMessage === 'string'
        ? patch.welcomeMessage.slice(0, 400)
        : current.welcomeMessage,
    businessNameOverride:
      typeof patch.businessNameOverride === 'string'
        ? patch.businessNameOverride.slice(0, 160)
        : current.businessNameOverride,
    businessInfoOverride:
      typeof patch.businessInfoOverride === 'string'
        ? patch.businessInfoOverride.slice(0, 1500)
        : current.businessInfoOverride,
    languageOverride: normalizedLang,
    connectedProductIds: normalizedProductIds,
    autoReplyDelaySec:
      typeof patch.autoReplyDelaySec === 'number'
        ? Math.min(15, Math.max(0, Math.round(patch.autoReplyDelaySec)))
        : current.autoReplyDelaySec,
    autoCollectOrderOverride:
      typeof patch.autoCollectOrderOverride === 'boolean'
        ? patch.autoCollectOrderOverride
        : patch.autoCollectOrderOverride === undefined
          ? undefined
          : current.autoCollectOrderOverride,
    updatedAt: new Date().toISOString(),
  };

  const disk = readPageSettingsDisk();
  disk[pageId] = updated;
  writePageSettingsDisk(disk);

  const adminCtx = ctx ?? (await getAdminContext().catch(() => null));
  if (adminCtx) {
    const safePageId = sanitizeDocId(pageId);
    const existingDir = await fsGetDoc(adminCtx, `facebookPageDirectory/${safePageId}`).catch(() => null);
    if (existingDir && existingDir.tenantId && String(existingDir.tenantId) !== tenantId) {
      throw new CrossTenantPageConflictError(pageId);
    }
    await fsPatchDoc(adminCtx, `facebookPageDirectory/${safePageId}`, {
      tenantId,
      pageSettings: updated,
      updatedAt: updated.updatedAt,
    }).catch(() => {});
  }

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

export async function disconnectPageTokenWithFirestore(
  tenantId: string,
  pageId: string,
  ctxOrOpts?: ServerFirestoreContext | VaultFirestoreLookupOpts | null
): Promise<VaultPageIndexRecord | null> {
  const opts: VaultFirestoreLookupOpts = isFirestoreContextLike(ctxOrOpts)
    ? { adminCtx: ctxOrOpts }
    : ctxOrOpts || {};

  const vault = readVault();
  const existingLocal = vault.pageIndex[pageId];
  let previousSecretReference =
    existingLocal && existingLocal.tenantId === tenantId
      ? existingLocal.tokenSecretReference
      : '';

  let updated = disconnectPageTokenForTenant(tenantId, pageId);
  const adminCtx = opts.adminCtx ?? (await getAdminContext().catch(() => null));

  if (!updated && (adminCtx || opts.callerCtx)) {
    const dirEntry = await getPageIndexForTenantWithFirestore(tenantId, pageId, {
      adminCtx,
      callerCtx: opts.callerCtx,
    });
    if (dirEntry) {
      previousSecretReference = dirEntry.tokenSecretReference;
      const nowIso = new Date().toISOString();
      updated = {
        ...dirEntry,
        tokenSecretReference: '',
        connectionStatus: 'Disconnected',
        aiAgentEnabled: false,
        lastTokenValidationAt: nowIso,
        updatedAt: nowIso,
      };
    }
  }

  if (updated && adminCtx) {
    await syncPageVaultToFirestore(updated, {
      ctx: adminCtx,
      previousSecretReference,
    }).catch(() => {});
  }
  return updated;
}

export interface WebhookResolvedPage {
  pageId: string;
  tenantId: string;
  pageName: string;
  tokenSecretReference: string;
  connectionStatus: MetaConnectionStatus;
  aiAgentEnabled: boolean;
  getDecryptedAccessToken: () => string | null;
}

/**
 * Synchronous local-vault lookup for incoming webhook pageId.
 */
export function resolvePageForWebhook(pageId: string): WebhookResolvedPage | null {
  const vault = readVault();
  const entry = vault.pageIndex[pageId];
  if (!entry || entry.connectionStatus === 'Disconnected') return null;
  return {
    pageId: entry.pageId,
    tenantId: entry.tenantId,
    pageName: entry.pageName,
    tokenSecretReference: entry.tokenSecretReference,
    connectionStatus: entry.connectionStatus,
    aiAgentEnabled:
      entry.connectionStatus === 'Connected' ? Boolean(entry.aiAgentEnabled) : false,
    getDecryptedAccessToken: () => getDecryptedPageTokenForTenant(entry.tenantId, entry.pageId),
  };
}

/**
 * Firestore-backed + local-vault webhook resolver.
 * Resolves the owning tenant & connection status from `facebookPageDirectory/{pageId}` in
 * Firestore (or local vault fallback), ensuring multi-instance webhook reliability.
 */
export async function resolvePageForWebhookWithFirestore(
  pageId: string,
  ctx?: ServerFirestoreContext | null
): Promise<WebhookResolvedPage | null> {
  const adminCtx = ctx ?? (await getAdminContext().catch(() => null));
  if (adminCtx) {
    try {
      const dirDoc = await fsGetDoc(adminCtx, `facebookPageDirectory/${sanitizeDocId(pageId)}`);
      if (dirDoc) {
        const parsed = parseDirectoryDoc(dirDoc);
        if (parsed && parsed.connectionStatus !== 'Disconnected') {
          return {
            pageId: parsed.pageId,
            tenantId: parsed.tenantId,
            pageName: parsed.pageName,
            tokenSecretReference: parsed.tokenSecretReference,
            connectionStatus: parsed.connectionStatus,
            aiAgentEnabled: parsed.aiAgentEnabled,
            getDecryptedAccessToken: () => getDecryptedPageTokenForTenant(parsed.tenantId, parsed.pageId),
          };
        }
        if (parsed && parsed.connectionStatus === 'Disconnected') {
          return null;
        }
      }
    } catch {
      // Fall through to local vault
    }
  }

  const localResolved = resolvePageForWebhook(pageId);
  if (localResolved && adminCtx) {
    const localEntry = readVault().pageIndex[pageId];
    if (localEntry) {
      void syncPageVaultToFirestore(localEntry, { ctx: adminCtx }).catch(() => {});
    }
  }
  return localResolved;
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
      aiAgentEnabled:
        entry.connectionStatus === 'Connected' ? Boolean(entry.aiAgentEnabled) : false,
      connectedAt: entry.connectedAt,
      updatedAt: entry.updatedAt,
    }))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/**
 * Revokes all Facebook Page tokens and marks connected pages Disconnected for a tenant.
 */
export async function revokeAllFacebookTokensForTenant(
  tenantId: string,
  ctx?: ServerFirestoreContext | null
): Promise<number> {
  const safeTid = sanitizeDocId(tenantId);
  const vault = readVault();
  const pageIds = new Set<string>();
  for (const entry of Object.values(vault.pageIndex)) {
    if (entry.tenantId === safeTid) pageIds.add(entry.pageId);
  }
  const adminCtx = ctx ?? (await getAdminContext().catch(() => null));
  if (adminCtx) {
    const fsPages = await fsListCollection(adminCtx, `tenants/${safeTid}/facebookPages`, 50).catch(() => []);
    for (const fp of fsPages) {
      const pid = typeof fp.pageId === 'string' ? fp.pageId.trim() : String(fp.__id || '');
      if (pid) pageIds.add(pid);
    }
  }
  let count = 0;
  for (const pageId of pageIds) {
    await disconnectPageTokenWithFirestore(safeTid, pageId, adminCtx).catch(() => null);
    if (adminCtx) {
      await fsPatchDoc(
        adminCtx,
        `tenants/${safeTid}/facebookPages/${sanitizeDocId(pageId)}`,
        {
          connectionStatus: 'Disconnected',
          aiAgentEnabled: false,
          tokenSecretReference: '',
          updatedAt: new Date().toISOString(),
        },
        ['connectionStatus', 'aiAgentEnabled', 'tokenSecretReference', 'updatedAt']
      ).catch(() => {});
    }
    count++;
  }
  return count;
}
