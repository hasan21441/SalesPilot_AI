import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getEncryptionKeyEnv, safeWriteFileSimple } from './envConfig.ts';

export interface EncryptedSecretPayload {
  alg: 'aes-256-gcm';
  keyVersion: 'v1';
  iv: string;
  authTag: string;
  ciphertext: string;
}

export class MissingEncryptionKeyError extends Error {
  constructor() {
    super('TOKEN_ENCRYPTION_KEY (or APP_ENCRYPTION_KEY) is not configured or is too short (minimum 16 characters or 32-byte hex/base64).');
    this.name = 'MissingEncryptionKeyError';
  }
}

const cryptoGlobal = globalThis as typeof globalThis & { __spEphemeralAesKey?: Buffer };

function deriveAes256Key(): Buffer {
  const raw = getEncryptionKeyEnv();
  if (!raw) {
    // Share the runtime-generated 32-byte local key (.data/platform-vault.key, mode 0600)
    // so Admin Panel Meta/Courier integrations work even when env key is not pre-provisioned.
    const keyPath = path.resolve(process.cwd(), '.data', 'platform-vault.key');
    try {
      if (fs.existsSync(keyPath)) {
        const hex = fs.readFileSync(keyPath, 'utf8').trim();
        if (/^[0-9a-fA-F]{64}$/.test(hex)) {
          return Buffer.from(hex, 'hex');
        }
      }
    } catch {
      // Read-only / inaccessible disk — fall through to ephemeral in-memory key
    }
    if (cryptoGlobal.__spEphemeralAesKey) {
      return cryptoGlobal.__spEphemeralAesKey;
    }
    const generated = crypto.randomBytes(32);
    cryptoGlobal.__spEphemeralAesKey = generated;
    safeWriteFileSimple(keyPath, generated.toString('hex'));
    return generated;
  }
  // Exact 32-byte hex key (64 hex chars)
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  // Exact 32-byte base64 key
  try {
    const asBase64 = Buffer.from(raw, 'base64');
    if (asBase64.length === 32 && asBase64.toString('base64') === raw) {
      return asBase64;
    }
  } catch {
    // Fall through to passphrase validation
  }
  if (raw.length < 16) {
    throw new MissingEncryptionKeyError();
  }
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

export function isEncryptionKeyConfigured(): boolean {
  try {
    deriveAes256Key();
    return true;
  } catch {
    return false;
  }
}

export function encryptSecret(plaintext: string): EncryptedSecretPayload {
  const key = deriveAes256Key();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    alg: 'aes-256-gcm',
    keyVersion: 'v1',
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
}

export function decryptSecret(payload: EncryptedSecretPayload): string {
  const key = deriveAes256Key();
  const iv = Buffer.from(payload.iv, 'base64');
  const authTag = Buffer.from(payload.authTag, 'base64');
  const ciphertext = Buffer.from(payload.ciphertext, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function hmacSha256Hex(value: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(value, 'utf8').digest('hex');
}

export function constantTimeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

export function generateTokenSecretReference(): string {
  return `meta_ref_${crypto.randomUUID().replace(/-/g, '')}`;
}
