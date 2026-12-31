import fs from 'node:fs';
import path from 'node:path';

/**
 * Centralized environment variable resolution & serverless-safe filesystem helpers.
 * Supports canonical Vercel variable names alongside existing project names so
 * deployments work seamlessly without breaking backwards compatibility.
 */

export function getEnvValue(...keys: string[]): string {
  for (const key of keys) {
    const val = process.env[key];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return '';
}

export function isServerlessRuntime(): boolean {
  return Boolean(
    process.env['VERCEL'] === '1' ||
      process.env['VERCEL_ENV'] ||
      process.env['AWS_LAMBDA_FUNCTION_NAME'] ||
      process.env['NETLIFY'] === 'true'
  );
}

export function getRuntimeAppUrl(): string {
  const configured = getEnvValue('APP_URL');
  if (configured) {
    return configured.replace(/\/+$/, '');
  }
  const vercelProd = getEnvValue('VERCEL_PROJECT_PRODUCTION_URL');
  if (vercelProd) {
    const withProto = /^https?:\/\//i.test(vercelProd) ? vercelProd : `https://${vercelProd}`;
    return withProto.replace(/\/+$/, '');
  }
  const vercelUrl = getEnvValue('VERCEL_URL');
  if (vercelUrl) {
    const withProto = /^https?:\/\//i.test(vercelUrl) ? vercelUrl : `https://${vercelUrl}`;
    return withProto.replace(/\/+$/, '');
  }
  return 'http://localhost:3000';
}

export function getEncryptionKeyEnv(): string {
  return getEnvValue('TOKEN_ENCRYPTION_KEY', 'APP_ENCRYPTION_KEY');
}

export function getMetaVerifyTokenEnv(): string {
  return getEnvValue('META_VERIFY_TOKEN', 'META_WEBHOOK_VERIFY_TOKEN');
}

export function getFirebaseAdminEnv(): {
  projectId: string;
  clientEmail: string;
  privateKey: string;
} {
  return {
    projectId: getEnvValue('FIREBASE_ADMIN_PROJECT_ID', 'FIREBASE_PROJECT_ID'),
    clientEmail: getEnvValue('FIREBASE_ADMIN_CLIENT_EMAIL', 'FIREBASE_CLIENT_EMAIL'),
    privateKey: getEnvValue('FIREBASE_ADMIN_PRIVATE_KEY', 'FIREBASE_PRIVATE_KEY'),
  };
}

export type EnvAIProviderId = 'groq' | 'openai' | 'gemini';

export function getConfiguredAIProviderEnv(): EnvAIProviderId | null {
  const raw = getEnvValue('AI_PROVIDER').toLowerCase();
  if (raw === 'groq' || raw === 'openai' || raw === 'gemini') {
    return raw;
  }
  return null;
}

export function safeWriteFileAtomic(filePath: string, content: string): boolean {
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, filePath);
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      // Best-effort POSIX permission hardening
    }
    return true;
  } catch {
    return false;
  }
}

export function safeWriteFileSimple(filePath: string, content: string): boolean {
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    fs.writeFileSync(filePath, content, { encoding: 'utf8', mode: 0o600 });
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      // Best-effort POSIX permission hardening
    }
    return true;
  } catch {
    return false;
  }
}
