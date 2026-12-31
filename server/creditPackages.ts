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
 * Server-controlled Credit Packages catalog (Phase 7 + Phase 8 Super Admin management).
 *
 * Security invariants:
 * - Frontend NEVER supplies priceBdt, credits, or currency for checkout.
 * - Default Packages A–D match the required tiers (500, 1,000, 3,000, 5,000 credits).
 * - Changes made by Super Admin update `systemConfig/creditPackages` only.
 *   Historical `payments` records ALWAYS retain the original purchased price & credits.
 */

export interface ServerCreditPackage {
  packageId: string;
  label: string;
  labelBn: string;
  credits: number;
  priceBdt: number;
  originalPriceBdt?: number;
  discountPercent?: number;
  promoLabel?: string;
  currency: 'BDT';
  popular?: boolean;
  descriptionBn: string;
  active: boolean;
}

export const DEFAULT_CREDIT_PACKAGES: ServerCreditPackage[] = [
  {
    packageId: 'pkg_a_500',
    label: 'Starter',
    labelBn: 'প্যাকেজ A — স্টার্টার',
    credits: 500,
    priceBdt: 300,
    currency: 'BDT',
    descriptionBn: 'নতুন ও ছোট Facebook পেজের জন্য উপযুক্ত।',
    active: true,
  },
  {
    packageId: 'pkg_b_1000',
    label: 'Growth',
    labelBn: 'প্যাকেজ B — গ্রোথ',
    credits: 1000,
    priceBdt: 500,
    currency: 'BDT',
    popular: true,
    descriptionBn: 'নিয়মিত অর্ডার আসা অনলাইন শপের সেরা পছন্দ।',
    active: true,
  },
  {
    packageId: 'pkg_c_3000',
    label: 'Business',
    labelBn: 'প্যাকেজ C — বিজনেস',
    credits: 3000,
    priceBdt: 1350,
    currency: 'BDT',
    descriptionBn: 'বেশি মেসেজ ও একাধিক পেজের জন্য সাশ্রয়ী প্যাক।',
    active: true,
  },
  {
    packageId: 'pkg_d_5000',
    label: 'Enterprise',
    labelBn: 'প্যাকেজ D — এন্টারপ্রাইজ',
    credits: 5000,
    priceBdt: 2000,
    currency: 'BDT',
    descriptionBn: 'উচ্চ-ভলিউম ব্র্যান্ড ও এজেন্সির জন্য সর্বোচ্চ ছাড়।',
    active: true,
  },
];

let cachedPackages: { items: ServerCreditPackage[]; expiresAt: number } | null = null;
const CACHE_TTL_MS = 60_000;

function getLocalPackagesPath(): string {
  return path.resolve(process.cwd(), '.data', 'credit-packages.json');
}

function readLocalPackages(): ServerCreditPackage[] | null {
  const filePath = getLocalPackagesPath();
  if (!fs.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as { packages?: unknown };
    return sanitizePackageList(parsed?.packages);
  } catch {
    return null;
  }
}

function writeLocalPackages(packages: ServerCreditPackage[]): void {
  const filePath = getLocalPackagesPath();
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(
    tmp,
    JSON.stringify({ packages, updatedAt: new Date().toISOString() }, null, 2),
    { encoding: 'utf8', mode: 0o600 }
  );
  fs.renameSync(tmp, filePath);
}

export function sanitizePackageList(raw: unknown): ServerCreditPackage[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const seen = new Set<string>();
  const out: ServerCreditPackage[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const packageId = typeof obj.packageId === 'string' ? obj.packageId.trim() : '';
    const credits = Math.floor(Number(obj.credits));
    const priceBdt = Number(obj.priceBdt);
    if (
      !/^[a-zA-Z0-9_-]{2,64}$/.test(packageId) ||
      seen.has(packageId) ||
      !Number.isFinite(credits) ||
      credits < 1 ||
      credits > 1_000_000 ||
      !Number.isFinite(priceBdt) ||
      priceBdt < 1 ||
      priceBdt > 1_000_000
    ) {
      continue;
    }
    seen.add(packageId);
    const origPrice = Number(obj.originalPriceBdt);
    const discPct = Number(obj.discountPercent);
    const pkg: ServerCreditPackage = {
      packageId,
      label: typeof obj.label === 'string' ? obj.label.trim().slice(0, 60) : packageId,
      labelBn:
        typeof obj.labelBn === 'string' ? obj.labelBn.trim().slice(0, 100) : `${credits} ক্রেডিট`,
      credits,
      priceBdt: Math.round(priceBdt * 100) / 100,
      currency: 'BDT',
      popular: Boolean(obj.popular),
      descriptionBn:
        typeof obj.descriptionBn === 'string' ? obj.descriptionBn.trim().slice(0, 200) : '',
      active: obj.active !== false,
    };
    if (Number.isFinite(origPrice) && origPrice > pkg.priceBdt && origPrice <= 1_000_000) {
      pkg.originalPriceBdt = Math.round(origPrice * 100) / 100;
    }
    if (Number.isFinite(discPct) && discPct > 0 && discPct <= 95) {
      pkg.discountPercent = Math.round(discPct);
    }
    if (typeof obj.promoLabel === 'string' && obj.promoLabel.trim()) {
      pkg.promoLabel = obj.promoLabel.trim().slice(0, 48);
    }
    out.push(pkg);
  }
  return out.length > 0 ? out : null;
}

export async function getAllServerCreditPackages(
  ctx?: ServerFirestoreContext | null
): Promise<ServerCreditPackage[]> {
  const now = Date.now();
  if (cachedPackages && cachedPackages.expiresAt > now) {
    return cachedPackages.items;
  }

  let items: ServerCreditPackage[] | null = null;
  if (ctx) {
    try {
      const doc = await fsGetDoc(ctx, 'systemConfig/creditPackages');
      if (doc && doc.packages) {
        items = sanitizePackageList(doc.packages);
      }
    } catch {
      // Fallback cleanly when override doc is absent
    }
  }

  if (!items) {
    items = readLocalPackages();
  }

  const resolved = items || DEFAULT_CREDIT_PACKAGES;
  cachedPackages = { items: resolved, expiresAt: now + CACHE_TTL_MS };
  return resolved;
}

export async function getServerCreditPackages(
  ctx?: ServerFirestoreContext | null
): Promise<ServerCreditPackage[]> {
  const all = await getAllServerCreditPackages(ctx);
  return all.filter((p) => p.active);
}

export async function saveServerCreditPackages(
  packages: ServerCreditPackage[],
  updatedByEmail: string,
  preferredCtx?: ServerFirestoreContext | null
): Promise<{ packages: ServerCreditPackage[]; storage: 'firestore' | 'local_fallback' }> {
  const sanitized = sanitizePackageList(packages);
  if (!sanitized || sanitized.length === 0) {
    throw new Error('কমপক্ষে একটি বৈধ ক্রেডিট প্যাকেজ প্রয়োজন।');
  }

  const nowIso = new Date().toISOString();
  let storage: 'firestore' | 'local_fallback' = 'local_fallback';
  const ctx = preferredCtx || (await getAdminContext().catch(() => null));
  if (ctx) {
    try {
      await fsPatchDoc(ctx, 'systemConfig/creditPackages', {
        packages: sanitized,
        updatedBy: updatedByEmail.slice(0, 180),
        updatedAt: fsTimestamp(nowIso),
      });
      storage = 'firestore';
    } catch {
      writeLocalPackages(sanitized);
    }
  } else {
    writeLocalPackages(sanitized);
  }

  cachedPackages = { items: sanitized, expiresAt: Date.now() + CACHE_TTL_MS };
  return { packages: sanitized, storage };
}

export async function resolveServerCreditPackage(
  packageId: string,
  ctx?: ServerFirestoreContext | null
): Promise<ServerCreditPackage | null> {
  const cleanId = packageId.trim();
  if (!/^[a-zA-Z0-9_-]{2,64}$/.test(cleanId)) return null;
  const packages = await getServerCreditPackages(ctx);
  return packages.find((p) => p.packageId === cleanId && p.active) || null;
}

export function clearCreditPackageCache(): void {
  cachedPackages = null;
}
