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
import type { MetaConnectionStatus } from './metaTokenVault.ts';

/**
 * Dedicated server-side AES-256-GCM encrypted vault for Instagram Business Messaging accounts.
 *
 * Security invariants:
 * - Access tokens are ALWAYS encrypted with AES-256-GCM before storage in `metaSecrets/{ref}`
 *   or `.data/instagram-token-vault.json`.
 * - Metadata directory lives in `instagramAccountDirectory/{igUserId}` (deny-all to browser clients).
 * - Never exposes raw tokens, encrypted payloads, or secret references to the frontend.
 * - Enforces single-tenant ownership per Instagram Business Account ID (`igUserId`).
 */

export interface InstagramVaultSecretRecord {
  tokenSecretReference: string;
  tenantId: string;
  igUserId: string;
  linkedPageId: string;
  connectedBy: string;
  encryptedToken: EncryptedSecretPayload;
  tokenExpiresAt: string;
  dataAccessExpiresAt: string;
  updatedAt: string;
}

export interface InstagramAccountRecord {
  igUserId: string;
  igUsername: string;
  igName: string;
  igProfilePic: string;
  followersCount: number;
  linkedPageId: string;
  linkedPageName: string;
  tenantId: string;
  connectedBy: string;
  tokenSecretReference: string;
  connectionStatus: MetaConnectionStatus;
  grantedPermissions: string[];
  tokenExpiresAt: string;
  dataAccessExpiresAt: string;
  lastTokenValidationAt: string;
  webhookSubscribed: boolean;
  webhookSubscribedFields: string[];
  aiAgentEnabled: boolean;
  connectedAt: string;
  updatedAt: string;
}

interface InstagramVaultFile {
  version: 1;
  secrets: Record<string, InstagramVaultSecretRecord>;
  accountIndex: Record<string, InstagramAccountRecord>;
}

const igGlobal = globalThis as typeof globalThis & {
  __spMemoryInstagramVault?: InstagramVaultFile;
};

function getVaultFilePath(): string {
  const configured = (process.env['INSTAGRAM_TOKEN_STORE_PATH'] || '').trim();
  if (configured) return path.resolve(configured);
  return path.resolve(process.cwd(), '.data', 'instagram-token-vault.json');
}

function readVault(): InstagramVaultFile {
  const filePath = getVaultFilePath();
  try {
    if (!fs.existsSync(filePath)) {
      return igGlobal.__spMemoryInstagramVault ?? { version: 1, secrets: {}, accountIndex: {} };
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<InstagramVaultFile>;
    const normalized: InstagramVaultFile = {
      version: 1,
      secrets: parsed.secrets && typeof parsed.secrets === 'object' ? parsed.secrets : {},
      accountIndex:
        parsed.accountIndex && typeof parsed.accountIndex === 'object' ? parsed.accountIndex : {},
    };
    igGlobal.__spMemoryInstagramVault = normalized;
    return normalized;
  } catch {
    return igGlobal.__spMemoryInstagramVault ?? { version: 1, secrets: {}, accountIndex: {} };
  }
}

function writeVault(vault: InstagramVaultFile): void {
  igGlobal.__spMemoryInstagramVault = vault;
  safeWriteFileAtomic(getVaultFilePath(), JSON.stringify(vault, null, 2));
}

export class CrossTenantInstagramConflictError extends Error {
  constructor(igUserId: string) {
    super(`Instagram Business Account ${igUserId} is already connected to another tenant.`);
    this.name = 'CrossTenantInstagramConflictError';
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

function normalizeStatus(raw: unknown): MetaConnectionStatus {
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

function parseDirectoryDoc(doc: Record<string, unknown>): InstagramAccountRecord | null {
  const igUserId =
    typeof doc.igUserId === 'string' ? doc.igUserId.trim() : String(doc.__id || '').trim();
  const tenantId = typeof doc.tenantId === 'string' ? doc.tenantId.trim() : '';
  if (!igUserId || !tenantId) return null;
  const connectionStatus = normalizeStatus(doc.connectionStatus);
  return {
    igUserId,
    igUsername: typeof doc.igUsername === 'string' ? doc.igUsername : '',
    igName: typeof doc.igName === 'string' ? doc.igName : 'Instagram Business',
    igProfilePic: typeof doc.igProfilePic === 'string' ? doc.igProfilePic : '',
    followersCount: Math.max(0, Number(doc.followersCount) || 0),
    linkedPageId: typeof doc.linkedPageId === 'string' ? doc.linkedPageId : '',
    linkedPageName: typeof doc.linkedPageName === 'string' ? doc.linkedPageName : '',
    tenantId,
    connectedBy: typeof doc.connectedBy === 'string' ? doc.connectedBy : '',
    tokenSecretReference:
      typeof doc.tokenSecretReference === 'string' ? doc.tokenSecretReference : '',
    connectionStatus,
    grantedPermissions: Array.isArray(doc.grantedPermissions)
      ? doc.grantedPermissions.map(String)
      : [],
    tokenExpiresAt: typeof doc.tokenExpiresAt === 'string' ? doc.tokenExpiresAt : 'unknown',
    dataAccessExpiresAt:
      typeof doc.dataAccessExpiresAt === 'string' ? doc.dataAccessExpiresAt : 'unknown',
    lastTokenValidationAt:
      typeof doc.lastTokenValidationAt === 'string' ? doc.lastTokenValidationAt : '',
    webhookSubscribed: Boolean(doc.webhookSubscribed),
    webhookSubscribedFields: Array.isArray(doc.webhookSubscribedFields)
      ? doc.webhookSubscribedFields.map(String)
      : [],
    aiAgentEnabled:
      connectionStatus === 'Connected' ? Boolean(doc.aiAgentEnabled) : false,
    connectedAt: typeof doc.connectedAt === 'string' ? doc.connectedAt : '',
    updatedAt: typeof doc.updatedAt === 'string' ? doc.updatedAt : '',
  };
}

export function toClientSafeInstagramAccount(entry: InstagramAccountRecord) {
  return {
    igUserId: entry.igUserId,
    igUsername: entry.igUsername,
    igName: entry.igName,
    igProfilePic: entry.igProfilePic,
    followersCount: entry.followersCount,
    linkedPageId: entry.linkedPageId,
    linkedPageName: entry.linkedPageName,
    tenantId: entry.tenantId,
    connectionStatus: entry.connectionStatus,
    grantedPermissions: entry.grantedPermissions,
    tokenExpiresAt: entry.tokenExpiresAt,
    lastTokenValidationAt: entry.lastTokenValidationAt,
    webhookSubscribed: entry.webhookSubscribed,
    webhookSubscribedFields: entry.webhookSubscribedFields,
    aiAgentEnabled:
      entry.connectionStatus === 'Connected' ? Boolean(entry.aiAgentEnabled) : false,
    connectedAt: entry.connectedAt,
    updatedAt: entry.updatedAt,
  };
}

export interface SaveInstagramTokenInput {
  igUserId: string;
  igUsername: string;
  igName: string;
  igProfilePic: string;
  followersCount: number;
  linkedPageId: string;
  linkedPageName: string;
  tenantId: string;
  connectedBy: string;
  accessToken: string;
  connectionStatus: MetaConnectionStatus;
  grantedPermissions: string[];
  tokenExpiresAt: string;
  dataAccessExpiresAt: string;
  lastTokenValidationAt: string;
  webhookSubscribed: boolean;
  webhookSubscribedFields: string[];
  aiAgentEnabled?: boolean;
}

export function saveEncryptedInstagramConnection(
  input: SaveInstagramTokenInput
): InstagramAccountRecord {
  const vault = readVault();
  const existing = vault.accountIndex[input.igUserId];

  if (
    existing &&
    existing.connectionStatus !== 'Disconnected' &&
    existing.tenantId !== input.tenantId
  ) {
    throw new CrossTenantInstagramConflictError(input.igUserId);
  }

  if (existing && existing.tenantId === input.tenantId && existing.tokenSecretReference) {
    delete vault.secrets[existing.tokenSecretReference];
  }

  const nowIso = new Date().toISOString();
  const tokenSecretReference = `ig_${generateTokenSecretReference()}`;
  const encryptedToken = encryptSecret(input.accessToken);

  vault.secrets[tokenSecretReference] = {
    tokenSecretReference,
    tenantId: input.tenantId,
    igUserId: input.igUserId,
    linkedPageId: input.linkedPageId,
    connectedBy: input.connectedBy,
    encryptedToken,
    tokenExpiresAt: input.tokenExpiresAt,
    dataAccessExpiresAt: input.dataAccessExpiresAt,
    updatedAt: nowIso,
  };

  const record: InstagramAccountRecord = {
    igUserId: input.igUserId,
    igUsername: input.igUsername,
    igName: input.igName,
    igProfilePic: input.igProfilePic,
    followersCount: input.followersCount,
    linkedPageId: input.linkedPageId,
    linkedPageName: input.linkedPageName,
    tenantId: input.tenantId,
    connectedBy: input.connectedBy,
    tokenSecretReference,
    connectionStatus: input.connectionStatus,
    grantedPermissions: input.grantedPermissions,
    tokenExpiresAt: input.tokenExpiresAt,
    dataAccessExpiresAt: input.dataAccessExpiresAt,
    lastTokenValidationAt: input.lastTokenValidationAt,
    webhookSubscribed: input.webhookSubscribed,
    webhookSubscribedFields: input.webhookSubscribedFields,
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

  vault.accountIndex[input.igUserId] = record;
  writeVault(vault);
  return record;
}

export async function syncInstagramVaultToFirestore(
  record: InstagramAccountRecord,
  options?: {
    ctx?: ServerFirestoreContext | null;
    previousSecretReference?: string;
    accessToken?: string;
  }
): Promise<boolean> {
  const ctx = options?.ctx ?? (await getAdminContext().catch(() => null));
  if (!ctx) return false;

  const safeIgId = sanitizeDocId(record.igUserId);
  const safeTenantId = sanitizeDocId(record.tenantId);

  try {
    await fsPatchDoc(ctx, `instagramAccountDirectory/${safeIgId}`, {
      igUserId: record.igUserId,
      igUsername: record.igUsername,
      igName: record.igName,
      igProfilePic: record.igProfilePic,
      followersCount: record.followersCount,
      linkedPageId: record.linkedPageId,
      linkedPageName: record.linkedPageName,
      tenantId: safeTenantId,
      connectedBy: record.connectedBy,
      tokenSecretReference: record.tokenSecretReference,
      connectionStatus: record.connectionStatus,
      grantedPermissions: record.grantedPermissions,
      tokenExpiresAt: record.tokenExpiresAt,
      dataAccessExpiresAt: record.dataAccessExpiresAt,
      lastTokenValidationAt: record.lastTokenValidationAt,
      webhookSubscribed: Boolean(record.webhookSubscribed),
      webhookSubscribedFields: record.webhookSubscribedFields,
      aiAgentEnabled: Boolean(record.aiAgentEnabled),
      connectedAt: record.connectedAt,
      updatedAt: record.updatedAt,
    });

    const vault = readVault();
    let secretRecord = record.tokenSecretReference
      ? vault.secrets[record.tokenSecretReference]
      : undefined;

    if (!secretRecord && options?.accessToken && record.tokenSecretReference) {
      secretRecord = {
        tokenSecretReference: record.tokenSecretReference,
        tenantId: safeTenantId,
        igUserId: record.igUserId,
        linkedPageId: record.linkedPageId,
        connectedBy: record.connectedBy,
        encryptedToken: encryptSecret(options.accessToken),
        tokenExpiresAt: record.tokenExpiresAt,
        dataAccessExpiresAt: record.dataAccessExpiresAt,
        updatedAt: record.updatedAt,
      };
    }

    if (
      record.connectionStatus !== 'Disconnected' &&
      record.tokenSecretReference &&
      secretRecord
    ) {
      await fsPatchDoc(ctx, `metaSecrets/${sanitizeDocId(record.tokenSecretReference)}`, {
        tokenSecretReference: secretRecord.tokenSecretReference,
        tenantId: safeTenantId,
        pageId: record.igUserId,
        igUserId: record.igUserId,
        linkedPageId: record.linkedPageId,
        channel: 'instagram',
        connectedBy: secretRecord.connectedBy,
        encryptedToken: secretRecord.encryptedToken,
        tokenExpiresAt: secretRecord.tokenExpiresAt,
        dataAccessExpiresAt: secretRecord.dataAccessExpiresAt,
        updatedAt: secretRecord.updatedAt,
      });
    }

    if (
      options?.previousSecretReference &&
      options.previousSecretReference !== record.tokenSecretReference
    ) {
      await fsDeleteDoc(
        ctx,
        `metaSecrets/${sanitizeDocId(options.previousSecretReference)}`
      ).catch(() => {});
    }

    if (record.connectionStatus === 'Disconnected' && options?.previousSecretReference) {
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

export function listSafeInstagramAccountsForTenant(tenantId: string): InstagramAccountRecord[] {
  const vault = readVault();
  return Object.values(vault.accountIndex)
    .filter((entry) => entry.tenantId === tenantId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function listSafeInstagramAccountsForTenantWithFirestore(
  tenantId: string,
  ctx?: ServerFirestoreContext | null
): Promise<InstagramAccountRecord[]> {
  const byId = new Map<string, InstagramAccountRecord>();
  for (const item of listSafeInstagramAccountsForTenant(tenantId)) {
    byId.set(item.igUserId, item);
  }

  const adminCtx = ctx ?? (await getAdminContext().catch(() => null));
  if (adminCtx) {
    try {
      const docs = await fsListCollection(adminCtx, 'instagramAccountDirectory', 100);
      for (const doc of docs) {
        const parsed = parseDirectoryDoc(doc);
        if (parsed && parsed.tenantId === tenantId && !byId.has(parsed.igUserId)) {
          byId.set(parsed.igUserId, parsed);
        }
      }
    } catch {
      // Fall back safely to local vault cache
    }
  }

  return Array.from(byId.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function getInstagramAccountForTenant(
  tenantId: string,
  igUserId: string
): InstagramAccountRecord | null {
  const vault = readVault();
  const entry = vault.accountIndex[igUserId];
  if (!entry || entry.tenantId !== tenantId) return null;
  return entry;
}

export async function getInstagramAccountForTenantWithFirestore(
  tenantId: string,
  igUserId: string,
  ctx?: ServerFirestoreContext | null
): Promise<InstagramAccountRecord | null> {
  const local = getInstagramAccountForTenant(tenantId, igUserId);
  if (local) return local;

  const adminCtx = ctx ?? (await getAdminContext().catch(() => null));
  if (!adminCtx) return null;

  const doc = await fsGetDoc(adminCtx, `instagramAccountDirectory/${sanitizeDocId(igUserId)}`).catch(
    () => null
  );
  if (!doc) return null;
  const parsed = parseDirectoryDoc(doc);
  if (!parsed || parsed.tenantId !== tenantId) return null;
  return parsed;
}

export function isInstagramConnectedByOtherTenant(igUserId: string, tenantId: string): boolean {
  const vault = readVault();
  const entry = vault.accountIndex[igUserId];
  return Boolean(entry && entry.connectionStatus !== 'Disconnected' && entry.tenantId !== tenantId);
}

export function getDecryptedInstagramTokenForTenant(
  tenantId: string,
  igUserId: string
): string | null {
  const vault = readVault();
  const entry = vault.accountIndex[igUserId];
  if (!entry || entry.tenantId !== tenantId || !entry.tokenSecretReference) {
    return null;
  }
  const secret = vault.secrets[entry.tokenSecretReference];
  if (!secret || secret.tenantId !== tenantId || secret.igUserId !== igUserId) {
    return null;
  }
  return decryptSecret(secret.encryptedToken);
}

export async function getDecryptedInstagramTokenWithFirestore(
  tenantId: string,
  igUserId: string,
  ctx?: ServerFirestoreContext | null
): Promise<string | null> {
  const safeTenantId = sanitizeDocId(tenantId);
  const safeIgId = sanitizeDocId(igUserId);
  const adminCtx = ctx ?? (await getAdminContext().catch(() => null));

  if (adminCtx) {
    try {
      const dirDoc = await fsGetDoc(adminCtx, `instagramAccountDirectory/${safeIgId}`);
      const parsedDir = dirDoc ? parseDirectoryDoc(dirDoc) : null;
      if (parsedDir && parsedDir.tenantId === safeTenantId && parsedDir.tokenSecretReference) {
        const secDoc = await fsGetDoc(
          adminCtx,
          `metaSecrets/${sanitizeDocId(parsedDir.tokenSecretReference)}`
        );
        if (
          secDoc &&
          String(secDoc.tenantId || '') === safeTenantId &&
          isEncryptedSecretPayload(secDoc.encryptedToken)
        ) {
          return decryptSecret(secDoc.encryptedToken);
        }
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'MissingEncryptionKeyError') {
        throw err;
      }
    }
  }

  const localToken = getDecryptedInstagramTokenForTenant(tenantId, igUserId);
  if (localToken && adminCtx) {
    const localEntry = getInstagramAccountForTenant(tenantId, igUserId);
    if (localEntry) {
      void syncInstagramVaultToFirestore(localEntry, { ctx: adminCtx }).catch(() => {});
    }
  }
  return localToken;
}

export async function updateInstagramValidationRecordWithFirestore(
  tenantId: string,
  igUserId: string,
  patch: Partial<
    Pick<
      InstagramAccountRecord,
      | 'connectionStatus'
      | 'grantedPermissions'
      | 'tokenExpiresAt'
      | 'dataAccessExpiresAt'
      | 'lastTokenValidationAt'
      | 'webhookSubscribed'
      | 'webhookSubscribedFields'
      | 'aiAgentEnabled'
      | 'igUsername'
      | 'igName'
      | 'igProfilePic'
      | 'followersCount'
    >
  >,
  ctx?: ServerFirestoreContext | null
): Promise<InstagramAccountRecord | null> {
  const vault = readVault();
  let updated: InstagramAccountRecord | null = null;
  const local = vault.accountIndex[igUserId];
  const adminCtx = ctx ?? (await getAdminContext().catch(() => null));

  const base =
    local && local.tenantId === tenantId
      ? local
      : adminCtx
      ? await getInstagramAccountForTenantWithFirestore(tenantId, igUserId, adminCtx)
      : null;
  if (!base) return null;

  const nextStatus = patch.connectionStatus ?? base.connectionStatus;
  updated = {
    ...base,
    ...patch,
    aiAgentEnabled:
      typeof patch.aiAgentEnabled === 'boolean'
        ? patch.aiAgentEnabled
        : nextStatus === 'Connected'
        ? base.aiAgentEnabled
        : false,
    updatedAt: new Date().toISOString(),
  };

  vault.accountIndex[igUserId] = updated;
  writeVault(vault);

  if (adminCtx) {
    await syncInstagramVaultToFirestore(updated, { ctx: adminCtx }).catch(() => {});
  }
  return updated;
}

export async function disconnectInstagramAccountWithFirestore(
  tenantId: string,
  igUserId: string,
  ctx?: ServerFirestoreContext | null
): Promise<InstagramAccountRecord | null> {
  const vault = readVault();
  const existingLocal = vault.accountIndex[igUserId];
  const adminCtx = ctx ?? (await getAdminContext().catch(() => null));
  const base =
    existingLocal && existingLocal.tenantId === tenantId
      ? existingLocal
      : adminCtx
      ? await getInstagramAccountForTenantWithFirestore(tenantId, igUserId, adminCtx)
      : null;
  if (!base) return null;

  const previousSecretReference = base.tokenSecretReference;
  if (previousSecretReference && vault.secrets[previousSecretReference]) {
    delete vault.secrets[previousSecretReference];
  }

  const nowIso = new Date().toISOString();
  const updated: InstagramAccountRecord = {
    ...base,
    tokenSecretReference: '',
    connectionStatus: 'Disconnected',
    webhookSubscribed: false,
    webhookSubscribedFields: [],
    aiAgentEnabled: false,
    lastTokenValidationAt: nowIso,
    updatedAt: nowIso,
  };

  vault.accountIndex[igUserId] = updated;
  writeVault(vault);

  if (adminCtx) {
    await syncInstagramVaultToFirestore(updated, {
      ctx: adminCtx,
      previousSecretReference,
    }).catch(() => {});
  }
  return updated;
}

export interface WebhookResolvedInstagramAccount {
  igUserId: string;
  igUsername: string;
  igName: string;
  linkedPageId: string;
  tenantId: string;
  connectionStatus: MetaConnectionStatus;
  grantedPermissions: string[];
  aiAgentEnabled: boolean;
}

export async function resolveInstagramForWebhookWithFirestore(
  igUserId: string,
  ctx?: ServerFirestoreContext | null
): Promise<WebhookResolvedInstagramAccount | null> {
  const adminCtx = ctx ?? (await getAdminContext().catch(() => null));
  if (adminCtx) {
    try {
      const dirDoc = await fsGetDoc(adminCtx, `instagramAccountDirectory/${sanitizeDocId(igUserId)}`);
      if (dirDoc) {
        const parsed = parseDirectoryDoc(dirDoc);
        if (parsed && parsed.connectionStatus !== 'Disconnected') {
          return {
            igUserId: parsed.igUserId,
            igUsername: parsed.igUsername,
            igName: parsed.igName,
            linkedPageId: parsed.linkedPageId,
            tenantId: parsed.tenantId,
            connectionStatus: parsed.connectionStatus,
            grantedPermissions: parsed.grantedPermissions,
            aiAgentEnabled: parsed.aiAgentEnabled,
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

  const vault = readVault();
  const entry = vault.accountIndex[igUserId];
  if (!entry || entry.connectionStatus === 'Disconnected') return null;
  return {
    igUserId: entry.igUserId,
    igUsername: entry.igUsername,
    igName: entry.igName,
    linkedPageId: entry.linkedPageId,
    tenantId: entry.tenantId,
    connectionStatus: entry.connectionStatus,
    grantedPermissions: entry.grantedPermissions,
    aiAgentEnabled:
      entry.connectionStatus === 'Connected' ? Boolean(entry.aiAgentEnabled) : false,
  };
}

/**
 * Revokes all Instagram Business tokens and disconnects accounts for a tenant.
 */
export async function revokeAllInstagramTokensForTenant(
  tenantId: string,
  ctx?: ServerFirestoreContext | null
): Promise<number> {
  const safeTid = sanitizeDocId(tenantId);
  const accounts = await listSafeInstagramAccountsForTenantWithFirestore(safeTid, ctx).catch(() => []);
  let count = 0;
  for (const acc of accounts) {
    await disconnectInstagramAccountWithFirestore(safeTid, acc.igUserId, ctx).catch(() => null);
    count++;
  }
  return count;
}
