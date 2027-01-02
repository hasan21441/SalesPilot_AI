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
 * Manual Billing & Payment Method Configuration Service.
 * Allows Super Admins / Admins to configure bKash, Nagad, and optional Bank Transfer
 * numbers, account types, enabled flags, and payment submission instructions.
 * Persists to `systemConfig/manualBillingConfig` with `.data/manual-billing-config.json` fallback.
 */

export interface MobileWalletBillingChannel {
  enabled: boolean;
  number: string;
  accountType: 'Personal' | 'Merchant' | 'Agent';
  accountName: string;
  noteBn: string;
  noteEn: string;
}

export interface BankTransferBillingChannel {
  enabled: boolean;
  bankName: string;
  accountName: string;
  accountNumber: string;
  branch: string;
  routingNumber: string;
  noteBn: string;
  noteEn: string;
}

export interface ManualBillingConfig {
  manualEnabled: boolean;
  bkash: MobileWalletBillingChannel;
  nagad: MobileWalletBillingChannel;
  bankTransfer: BankTransferBillingChannel;
  instructionsBn: string;
  instructionsEn: string;
  updatedAt: string;
  updatedBy: string;
}

export const DEFAULT_MANUAL_BILLING_CONFIG: ManualBillingConfig = {
  manualEnabled: true,
  bkash: {
    enabled: true,
    number: '',
    accountType: 'Personal',
    accountName: 'SalesPilot AI',
    noteBn: 'Send Money বা Payment করে সঠিক Transaction ID (TxID) নিচে সাবমিট করুন।',
    noteEn: 'Send the exact amount via bKash and submit your Transaction ID below.',
  },
  nagad: {
    enabled: true,
    number: '',
    accountType: 'Personal',
    accountName: 'SalesPilot AI',
    noteBn: 'Nagad Send Money বা Payment করে সঠিক Transaction ID (TxID) দিন।',
    noteEn: 'Send the exact amount via Nagad and submit your Transaction ID below.',
  },
  bankTransfer: {
    enabled: false,
    bankName: '',
    accountName: '',
    accountNumber: '',
    branch: '',
    routingNumber: '',
    noteBn: 'ব্যাংক ট্রান্সফার রেফারেন্স বা রিসিট নম্বর TxID হিসেবে দিন।',
    noteEn: 'Submit your bank transfer reference number as TxID.',
  },
  instructionsBn:
    '১. পছন্দের ক্রেডিট প্যাকেজ বা সাবস্ক্রিপশন প্ল্যান নির্বাচন করুন।\n২. নির্ধারিত bKash/Nagad নম্বরে exact টাকা পাঠান।\n৩. আপনার প্রেরক নম্বর ও Transaction ID দিয়ে সাবমিট করুন — অ্যাডমিন যাচাই করলে স্বয়ংক্রিয়ভাবে ক্রেডিট/প্ল্যান যুক্ত হবে।',
  instructionsEn:
    '1. Select a credit package or subscription plan.\n2. Transfer the exact amount to the displayed account.\n3. Submit your sender number & Transaction ID for admin verification.',
  updatedAt: '',
  updatedBy: '',
};

let cachedConfig: { data: ManualBillingConfig; expiresAt: number } | null = null;
const CACHE_TTL_MS = 30_000;

function getLocalPath(): string {
  return path.resolve(process.cwd(), '.data', 'manual-billing-config.json');
}

function asStr(v: unknown, max = 300, fallback = ''): string {
  if (typeof v !== 'string') return fallback;
  return v.trim().slice(0, max);
}

function normalizeAccountType(v: unknown): 'Personal' | 'Merchant' | 'Agent' {
  const s = typeof v === 'string' ? v.trim() : '';
  if (s === 'Merchant' || s === 'Agent') return s;
  return 'Personal';
}

export function sanitizeManualBillingConfig(raw: unknown): ManualBillingConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const bk = obj.bkash && typeof obj.bkash === 'object' ? (obj.bkash as Record<string, unknown>) : {};
  const ng = obj.nagad && typeof obj.nagad === 'object' ? (obj.nagad as Record<string, unknown>) : {};
  const bt =
    obj.bankTransfer && typeof obj.bankTransfer === 'object'
      ? (obj.bankTransfer as Record<string, unknown>)
      : {};

  return {
    manualEnabled: obj.manualEnabled !== false,
    bkash: {
      enabled: bk.enabled !== undefined ? Boolean(bk.enabled) : DEFAULT_MANUAL_BILLING_CONFIG.bkash.enabled,
      number: asStr(bk.number, 32, DEFAULT_MANUAL_BILLING_CONFIG.bkash.number),
      accountType: normalizeAccountType(bk.accountType),
      accountName: asStr(bk.accountName, 100, DEFAULT_MANUAL_BILLING_CONFIG.bkash.accountName),
      noteBn: asStr(bk.noteBn, 300, DEFAULT_MANUAL_BILLING_CONFIG.bkash.noteBn),
      noteEn: asStr(bk.noteEn, 300, DEFAULT_MANUAL_BILLING_CONFIG.bkash.noteEn),
    },
    nagad: {
      enabled: ng.enabled !== undefined ? Boolean(ng.enabled) : DEFAULT_MANUAL_BILLING_CONFIG.nagad.enabled,
      number: asStr(ng.number, 32, DEFAULT_MANUAL_BILLING_CONFIG.nagad.number),
      accountType: normalizeAccountType(ng.accountType),
      accountName: asStr(ng.accountName, 100, DEFAULT_MANUAL_BILLING_CONFIG.nagad.accountName),
      noteBn: asStr(ng.noteBn, 300, DEFAULT_MANUAL_BILLING_CONFIG.nagad.noteBn),
      noteEn: asStr(ng.noteEn, 300, DEFAULT_MANUAL_BILLING_CONFIG.nagad.noteEn),
    },
    bankTransfer: {
      enabled: Boolean(bt.enabled),
      bankName: asStr(bt.bankName, 120),
      accountName: asStr(bt.accountName, 120),
      accountNumber: asStr(bt.accountNumber, 64),
      branch: asStr(bt.branch, 100),
      routingNumber: asStr(bt.routingNumber, 40),
      noteBn: asStr(bt.noteBn, 300, DEFAULT_MANUAL_BILLING_CONFIG.bankTransfer.noteBn),
      noteEn: asStr(bt.noteEn, 300, DEFAULT_MANUAL_BILLING_CONFIG.bankTransfer.noteEn),
    },
    instructionsBn: asStr(obj.instructionsBn, 1000, DEFAULT_MANUAL_BILLING_CONFIG.instructionsBn),
    instructionsEn: asStr(obj.instructionsEn, 1000, DEFAULT_MANUAL_BILLING_CONFIG.instructionsEn),
    updatedAt: asStr(obj.updatedAt, 64),
    updatedBy: asStr(obj.updatedBy, 180),
  };
}

function readLocalConfig(): ManualBillingConfig | null {
  const fp = getLocalPath();
  if (!fs.existsSync(fp)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
    return sanitizeManualBillingConfig(parsed);
  } catch {
    return null;
  }
}

function writeLocalConfig(config: ManualBillingConfig): void {
  const fp = getLocalPath();
  const dir = path.dirname(fp);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${fp}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(config, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, fp);
}

export async function getManualBillingConfig(
  ctx?: ServerFirestoreContext | null
): Promise<ManualBillingConfig> {
  const now = Date.now();
  if (cachedConfig && cachedConfig.expiresAt > now) {
    return cachedConfig.data;
  }

  let resolved: ManualBillingConfig | null = null;
  if (ctx) {
    try {
      const doc = await fsGetDoc(ctx, 'systemConfig/manualBillingConfig');
      if (doc && (doc.bkash || doc.nagad || doc.bankTransfer || typeof doc.manualEnabled === 'boolean')) {
        resolved = sanitizeManualBillingConfig(doc);
      }
    } catch {
      // Fallback to local
    }
  }
  if (!resolved) {
    resolved = readLocalConfig();
  }
  const finalConfig = resolved || DEFAULT_MANUAL_BILLING_CONFIG;
  cachedConfig = { data: finalConfig, expiresAt: now + CACHE_TTL_MS };
  return finalConfig;
}

export async function saveManualBillingConfig(
  patch: Partial<ManualBillingConfig>,
  updatedByEmail: string,
  preferredCtx?: ServerFirestoreContext | null
): Promise<{ config: ManualBillingConfig; storage: 'firestore' | 'local_fallback' }> {
  const current = await getManualBillingConfig(preferredCtx);
  const nowIso = new Date().toISOString();
  const next = sanitizeManualBillingConfig({
    ...current,
    ...patch,
    bkash: { ...current.bkash, ...(patch.bkash || {}) },
    nagad: { ...current.nagad, ...(patch.nagad || {}) },
    bankTransfer: { ...current.bankTransfer, ...(patch.bankTransfer || {}) },
    updatedAt: nowIso,
    updatedBy: updatedByEmail.slice(0, 180),
  });

  let storage: 'firestore' | 'local_fallback' = 'local_fallback';
  const ctx = preferredCtx || (await getAdminContext().catch(() => null));
  if (ctx) {
    try {
      await fsPatchDoc(ctx, 'systemConfig/manualBillingConfig', {
        ...next,
        updatedAt: fsTimestamp(nowIso),
      });
      storage = 'firestore';
    } catch {
      writeLocalConfig(next);
    }
  } else {
    writeLocalConfig(next);
  }

  cachedConfig = { data: next, expiresAt: Date.now() + CACHE_TTL_MS };
  return { config: next, storage };
}

export function clearManualBillingConfigCache(): void {
  cachedConfig = null;
}
