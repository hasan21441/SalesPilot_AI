import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, withFirestoreRetry } from '../lib/firebase';
import type { CatalogProduct, CustomerSafeProduct, ProductStockStatus } from '../types/catalog';

function clip(val: string | undefined, max: number, fallback = ''): string {
  return (val ?? fallback).toString().trim().slice(0, max);
}

function safeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120) || `prod_${Date.now()}`;
}

function formatDateIso(val: unknown): string {
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString().slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

function resolveStockStatus(val: unknown, qty: number): ProductStockStatus {
  if (val === 'in_stock' || val === 'low_stock' || val === 'out_of_stock') return val;
  if (qty <= 0) return 'out_of_stock';
  if (qty <= 5) return 'low_stock';
  return 'in_stock';
}

function sanitizeImages(rawImages: unknown, fallbackSingle?: unknown): string[] {
  const list: string[] = [];
  if (Array.isArray(rawImages)) {
    for (const entry of rawImages) {
      if (typeof entry === 'string' && /^https?:\/\//i.test(entry.trim())) {
        list.push(entry.trim().slice(0, 800));
      }
      if (list.length >= 6) break;
    }
  }
  if (list.length === 0 && typeof fallbackSingle === 'string' && /^https?:\/\//i.test(fallbackSingle.trim())) {
    list.push(fallbackSingle.trim().slice(0, 800));
  }
  return list;
}

export function mapDocToCatalogProduct(id: string, tenantId: string, d: Record<string, unknown>): CatalogProduct {
  const stockQty = Math.max(0, Math.round(Number(d.stockQuantity ?? d.stockQty ?? 0)));
  const deliveryInside = Math.max(0, Number(d.deliveryChargeInside ?? d.deliveryCharge ?? 80));
  const deliveryOutside = Math.max(0, Number(d.deliveryChargeOutside ?? 130));
  const deliveryCharge = Math.max(0, Number(d.deliveryCharge ?? deliveryInside));
  const productImages = sanitizeImages(d.productImages, d.imageUrl);

  return {
    productId: id,
    tenantId: typeof d.tenantId === 'string' ? d.tenantId : tenantId,
    ownerId: typeof d.ownerId === 'string' ? d.ownerId : tenantId,
    productName: String(d.productName ?? d.name ?? ''),
    productDescription: String(d.productDescription ?? d.description ?? ''),
    category: String(d.category ?? 'সাধারণ'),
    regularPrice: Math.max(0, Number(d.regularPrice) || 0),
    discountPrice:
      typeof d.discountPrice === 'number' && d.discountPrice >= 0 ? d.discountPrice : undefined,
    costPrice:
      typeof d.costPrice === 'number' && d.costPrice >= 0 ? d.costPrice : undefined,
    productImages,
    stockQuantity: stockQty,
    stockStatus: resolveStockStatus(d.stockStatus, stockQty),
    sku: String(d.sku ?? ''),
    deliveryCharge,
    deliveryChargeInside: deliveryInside,
    deliveryChargeOutside: deliveryOutside,
    isActive: typeof d.isActive === 'boolean' ? d.isActive : true,
    accentTone: typeof d.accentTone === 'string' ? d.accentTone : 'bg-orange-50 text-orange-700',
    createdAt: formatDateIso(d.createdAt),
    updatedAt: formatDateIso(d.updatedAt),
  };
}

/**
 * Explicitly strips private merchant fields (`costPrice`, `ownerId`) before
 * exposing product data to any future AI prompt or customer-facing channel.
 */
export function toCustomerSafeProduct(p: CatalogProduct): CustomerSafeProduct {
  const effectivePrice =
    typeof p.discountPrice === 'number' && p.discountPrice > 0 && p.discountPrice < p.regularPrice
      ? p.discountPrice
      : p.regularPrice;
  return {
    productId: p.productId,
    tenantId: p.tenantId,
    productName: p.productName,
    productDescription: p.productDescription,
    category: p.category,
    regularPrice: p.regularPrice,
    discountPrice: p.discountPrice,
    effectivePrice,
    productImages: p.productImages,
    stockQuantity: p.stockQuantity,
    stockStatus: p.stockStatus,
    sku: p.sku,
    deliveryCharge: p.deliveryCharge,
    deliveryChargeInside: p.deliveryChargeInside,
    deliveryChargeOutside: p.deliveryChargeOutside,
    isActive: p.isActive,
  };
}

export interface UpsertProductInput {
  productId?: string;
  productName: string;
  productDescription: string;
  category: string;
  regularPrice: number;
  discountPrice?: number;
  costPrice?: number;
  productImages: string[];
  stockQuantity: number;
  stockStatus: ProductStockStatus;
  sku: string;
  deliveryCharge: number;
  deliveryChargeInside: number;
  deliveryChargeOutside: number;
  isActive: boolean;
  accentTone?: string;
}

export async function listTenantProducts(tenantId: string): Promise<CatalogProduct[]> {
  const tid = safeId(tenantId);
  const path = `tenants/${tid}/products`;
  try {
    const q = query(collection(db, 'tenants', tid, 'products'), where('ownerId', '==', tid), limit(150));
    const snap = await withFirestoreRetry(() => getDocs(q));
    const items: CatalogProduct[] = [];
    snap.forEach((docSnap) => {
      items.push(mapDocToCatalogProduct(docSnap.id, tid, docSnap.data()));
    });
    return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

function buildProductPayload(tid: string, input: UpsertProductInput, isCreate: boolean): Record<string, unknown> {
  const cleanName = clip(input.productName, 180, 'পণ্য');
  const cleanDesc = clip(input.productDescription, 1200);
  const cleanCategory = clip(input.category, 80, 'সাধারণ');
  const cleanSku = clip(input.sku, 64, `SP-${Math.floor(1000 + Math.random() * 8999)}`);
  const cleanQty = Math.max(0, Math.min(1000000, Math.round(Number(input.stockQuantity) || 0)));
  const cleanInside = Math.max(0, Math.min(100000, Number(input.deliveryChargeInside) || 0));
  const cleanOutside = Math.max(0, Math.min(100000, Number(input.deliveryChargeOutside) || 0));
  const cleanDefaultDelivery = Math.max(0, Math.min(100000, Number(input.deliveryCharge) || cleanInside));
  const cleanImages = sanitizeImages(input.productImages);
  const primaryImage = cleanImages[0];

  const payload: Record<string, unknown> = {
    // Phase 3 canonical fields
    productName: cleanName,
    productDescription: cleanDesc,
    productImages: cleanImages,
    stockQuantity: cleanQty,
    deliveryCharge: cleanDefaultDelivery,
    isActive: Boolean(input.isActive),
    // Backward-compatible aliases used by Phase 1/2 views
    name: cleanName,
    description: cleanDesc,
    category: cleanCategory,
    sku: cleanSku,
    regularPrice: Math.max(0, Math.min(10000000, Number(input.regularPrice) || 0)),
    deliveryChargeInside: cleanInside,
    deliveryChargeOutside: cleanOutside,
    stockStatus: input.stockStatus,
    stockQty: cleanQty,
    accentTone: clip(input.accentTone, 80, 'bg-orange-50 text-orange-700'),
    updatedAtLabel: 'আজ',
    updatedAt: serverTimestamp(),
  };

  if (typeof input.discountPrice === 'number' && input.discountPrice >= 0) {
    payload.discountPrice = Math.min(10000000, input.discountPrice);
  }
  if (typeof input.costPrice === 'number' && input.costPrice >= 0) {
    payload.costPrice = Math.min(10000000, input.costPrice);
  }
  if (primaryImage) {
    payload.imageUrl = clip(primaryImage, 500);
  }
  if (isCreate) {
    payload.tenantId = tid;
    payload.ownerId = tid;
    payload.createdAt = serverTimestamp();
  }

  return payload;
}

export async function createTenantProduct(tenantId: string, input: UpsertProductInput): Promise<CatalogProduct> {
  const tid = safeId(tenantId);
  const pid = safeId(input.productId || `prod_${Date.now()}`);
  const path = `tenants/${tid}/products/${pid}`;
  const payload = buildProductPayload(tid, input, true);

  try {
    await setDoc(doc(db, 'tenants', tid, 'products', pid), {
      ...payload,
      productId: pid,
    });
    const today = new Date().toISOString().slice(0, 10);
    return {
      productId: pid,
      tenantId: tid,
      ownerId: tid,
      productName: String(payload.productName),
      productDescription: String(payload.productDescription),
      category: String(payload.category),
      regularPrice: Number(payload.regularPrice),
      discountPrice: typeof payload.discountPrice === 'number' ? payload.discountPrice : undefined,
      costPrice: typeof payload.costPrice === 'number' ? payload.costPrice : undefined,
      productImages: payload.productImages as string[],
      stockQuantity: Number(payload.stockQuantity),
      stockStatus: payload.stockStatus as ProductStockStatus,
      sku: String(payload.sku),
      deliveryCharge: Number(payload.deliveryCharge),
      deliveryChargeInside: Number(payload.deliveryChargeInside),
      deliveryChargeOutside: Number(payload.deliveryChargeOutside),
      isActive: Boolean(payload.isActive),
      accentTone: String(payload.accentTone),
      createdAt: today,
      updatedAt: today,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateTenantProduct(
  tenantId: string,
  productId: string,
  input: UpsertProductInput
): Promise<void> {
  const tid = safeId(tenantId);
  const pid = safeId(productId);
  const path = `tenants/${tid}/products/${pid}`;
  const payload = buildProductPayload(tid, input, false);
  try {
    await updateDoc(doc(db, 'tenants', tid, 'products', pid), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function toggleTenantProductActive(
  tenantId: string,
  productId: string,
  isActive: boolean
): Promise<void> {
  const tid = safeId(tenantId);
  const pid = safeId(productId);
  const path = `tenants/${tid}/products/${pid}`;
  try {
    await updateDoc(doc(db, 'tenants', tid, 'products', pid), {
      isActive: Boolean(isActive),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteTenantProduct(tenantId: string, productId: string): Promise<void> {
  const tid = safeId(tenantId);
  const pid = safeId(productId);
  const path = `tenants/${tid}/products/${pid}`;
  try {
    await deleteDoc(doc(db, 'tenants', tid, 'products', pid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
