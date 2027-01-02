import crypto from 'node:crypto';
import {
  fsListCollection,
  fsPatchDoc,
  fsTimestamp,
  sanitizeDocId,
  type ServerDeliverySettings,
  type ServerFirestoreContext,
  type ServerProduct,
} from './firestoreAdmin.ts';

/**
 * Server-side verified order creation service for provider-agnostic AI (OpenAI / optional Gemini) `create_order` tool calling.
 * NEVER trusts prices, discounts, subtotals, delivery charges, or totals supplied by the AI model.
 * Every monetary figure is authoritatively recalculated from the tenant's live Firestore catalog.
 */

export type DeliveryArea = 'inside_dhaka' | 'outside_dhaka';
export type OrderPaymentMethod = 'cod' | 'bkash' | 'nagad' | 'bank_transfer' | 'other';

export interface RequestedOrderItem {
  productId: string;
  quantity: number;
}

export interface VerifiedOrderItem {
  productId: string;
  productName: string;
  sku: string;
  unitPrice: number;
  regularPrice: number;
  quantity: number;
  lineTotal: number;
}

export interface CreateOrderToolInput {
  customerConfirmed: boolean;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  deliveryArea?: string;
  items: RequestedOrderItem[];
  paymentMethod?: string;
  customerNote?: string;
}

export interface VerifiedOrderTotalsResult {
  ok: true;
  items: VerifiedOrderItem[];
  totalQuantity: number;
  subtotal: number;
  deliveryCharge: number;
  totalAmount: number;
  deliveryArea: DeliveryArea;
  productSummary: string;
}

export interface VerifiedOrderTotalsError {
  ok: false;
  code: string;
  message: string;
}

export function normalizeBangladeshPhone(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, '').replace(/^\+?88/, '');
  return digits.trim();
}

export function isValidBangladeshPhone(raw: string): boolean {
  const normalized = normalizeBangladeshPhone(raw);
  return /^01[3-9]\d{8}$/.test(normalized);
}

export function normalizeDeliveryArea(raw: string | undefined, address: string): DeliveryArea {
  const lower = `${raw || ''} ${address || ''}`.toLowerCase();
  if (lower.includes('outside') || lower.includes('বাইরে')) return 'outside_dhaka';
  if (
    lower.includes('inside') ||
    lower.includes('ভিতরে') ||
    /\bdhaka\b|ঢাকা|mirpur|মিরপুর|uttara|উত্তরা|dhanmondi|ধানমন্ডি|gulshan|গুলশান|banani|বনানী|mohammadpur|মোহাম্মদপুর|bashundhara|বসুন্ধরা|motijheel|মতিঝিল|badda|বাড্ডা|khilgaon|খিলগাঁও|jatrabari|যাত্রাবাড়ী|farmgate|ফার্মগেট|rampura|রামপুরা/.test(
      lower
    )
  ) {
    return 'inside_dhaka';
  }
  return 'outside_dhaka';
}

export function normalizePaymentMethod(raw?: string): OrderPaymentMethod {
  const lower = (raw || '').trim().toLowerCase();
  if (lower.includes('bkash') || lower.includes('বিকাশ')) return 'bkash';
  if (lower.includes('nagad') || lower.includes('নগদ')) return 'nagad';
  if (lower.includes('bank') || lower.includes('ব্যাংক')) return 'bank_transfer';
  if (lower === 'other') return 'other';
  return 'cod';
}

/**
 * Pure server-side price, stock, subtotal, delivery charge, and total recalculation.
 * Strictly ignores any price/total field an AI caller might try to supply.
 */
export function calculateVerifiedOrderTotals(
  requestedItems: RequestedOrderItem[],
  tenantProducts: ServerProduct[],
  deliverySettings: ServerDeliverySettings,
  area: DeliveryArea
): VerifiedOrderTotalsResult | VerifiedOrderTotalsError {
  if (!Array.isArray(requestedItems) || requestedItems.length === 0) {
    return {
      ok: false,
      code: 'EMPTY_ITEMS',
      message: 'অর্ডারের জন্য অন্তত একটি সক্রিয় পণ্য নির্বাচন করুন।',
    };
  }
  if (requestedItems.length > 15) {
    return {
      ok: false,
      code: 'TOO_MANY_ITEMS',
      message: 'একটি অর্ডারে সর্বোচ্চ ১৫টি আলাদা পণ্য নেওয়া যাবে।',
    };
  }

  // Merge duplicate productIds
  const mergedQty = new Map<string, number>();
  for (const item of requestedItems) {
    const pid = sanitizeDocId(String(item?.productId || '').trim());
    const qty = Math.round(Number(item?.quantity));
    if (!pid || !Number.isFinite(qty) || qty < 1 || qty > 100) {
      return {
        ok: false,
        code: 'INVALID_QUANTITY',
        message: 'পণ্যের পরিমাণ ১ থেকে ১০০-এর মধ্যে হতে হবে।',
      };
    }
    mergedQty.set(pid, (mergedQty.get(pid) || 0) + qty);
  }

  const productById = new Map<string, ServerProduct>();
  for (const p of tenantProducts) {
    if (p.isActive) {
      productById.set(p.productId, p);
    }
  }

  const verifiedItems: VerifiedOrderItem[] = [];
  let subtotal = 0;
  let totalQuantity = 0;
  let maxProductDelivery = 0;

  for (const [productId, quantity] of mergedQty.entries()) {
    const product = productById.get(productId);
    if (!product) {
      return {
        ok: false,
        code: 'PRODUCT_NOT_FOUND',
        message: `পণ্য আইডি "${productId}" এই স্টোরের সক্রিয় ক্যাটালগে পাওয়া যায়নি।`,
      };
    }
    if (product.stockStatus === 'out_of_stock' || product.stockQuantity <= 0) {
      return {
        ok: false,
        code: 'OUT_OF_STOCK',
        message: `"${product.productName}" বর্তমানে স্টক আউট রয়েছে।`,
      };
    }
    if (quantity > product.stockQuantity) {
      return {
        ok: false,
        code: 'INSUFFICIENT_STOCK',
        message: `"${product.productName}"-এর বর্তমান স্টক মাত্র ${product.stockQuantity}টি।`,
      };
    }

    const authoritativeUnitPrice =
      product.discountPrice !== undefined &&
      product.discountPrice > 0 &&
      product.discountPrice < product.regularPrice
        ? product.discountPrice
        : product.regularPrice;

    const lineTotal = Math.round(authoritativeUnitPrice * quantity);
    subtotal += lineTotal;
    totalQuantity += quantity;

    const itemCharge =
      area === 'inside_dhaka' ? product.deliveryChargeInside : product.deliveryChargeOutside;
    if (itemCharge > maxProductDelivery) {
      maxProductDelivery = itemCharge;
    }

    verifiedItems.push({
      productId: product.productId,
      productName: product.productName,
      sku: product.sku,
      unitPrice: authoritativeUnitPrice,
      regularPrice: product.regularPrice,
      quantity,
      lineTotal,
    });
  }

  const baseDelivery =
    area === 'inside_dhaka'
      ? deliverySettings.insideDhakaCharge
      : deliverySettings.outsideDhakaCharge;

  let deliveryCharge = Math.max(0, Number.isFinite(baseDelivery) ? baseDelivery : maxProductDelivery);
  if (
    deliverySettings.freeDeliveryThreshold > 0 &&
    subtotal >= deliverySettings.freeDeliveryThreshold
  ) {
    deliveryCharge = 0;
  }

  const totalAmount = Math.round(subtotal + deliveryCharge);
  const productSummary = verifiedItems
    .map((i) => `${i.productName} ×${i.quantity}`)
    .join(', ')
    .slice(0, 300);

  return {
    ok: true,
    items: verifiedItems,
    totalQuantity,
    subtotal: Math.round(subtotal),
    deliveryCharge: Math.round(deliveryCharge),
    totalAmount,
    deliveryArea: area,
    productSummary,
  };
}

function buildOrderFingerprint(
  conversationId: string,
  phone: string,
  items: VerifiedOrderItem[]
): string {
  const canonical = items
    .map((i) => `${i.productId}:${i.quantity}`)
    .sort()
    .join('|');
  return crypto
    .createHash('sha256')
    .update(`${conversationId}|${phone}|${canonical}`)
    .digest('hex')
    .slice(0, 24);
}

const g = globalThis as unknown as {
  __spRecentOrderFingerprints?: Map<string, { orderId: string; orderNumber: string; totalAmount: number; expiresAtMs: number }>;
};

function getOrderFingerprintCache() {
  if (!g.__spRecentOrderFingerprints) {
    g.__spRecentOrderFingerprints = new Map();
  }
  return g.__spRecentOrderFingerprints;
}

export interface ExecuteCreateOrderResult {
  ok: boolean;
  duplicatePrevented?: boolean;
  orderId?: string;
  orderNumber?: string;
  subtotal?: number;
  deliveryCharge?: number;
  totalAmount?: number;
  deliveryArea?: DeliveryArea;
  paymentMethod?: OrderPaymentMethod;
  items?: VerifiedOrderItem[];
  errorCode?: string;
  errorMessage?: string;
}

/**
 * Executes a verified AI order inside `tenants/{tenantId}/orders/{orderId}`.
 * Enforces explicit customer confirmation, tenant product ownership, stock validation,
 * authoritative server-side pricing, and 10-minute duplicate order prevention.
 */
export async function executeVerifiedCreateOrder(
  ctx: ServerFirestoreContext,
  params: {
    tenantId: string;
    pageId: string;
    conversationId: string;
    tenantProducts: ServerProduct[];
    deliverySettings: ServerDeliverySettings;
    input: CreateOrderToolInput;
  }
): Promise<ExecuteCreateOrderResult> {
  const { input } = params;
  const tid = sanitizeDocId(params.tenantId);

  if (input.customerConfirmed !== true) {
    return {
      ok: false,
      errorCode: 'CONFIRMATION_REQUIRED',
      errorMessage:
        'অর্ডার তৈরি করার আগে অবশ্যই কাস্টমারকে পণ্য, পরিমাণ, ডেলিভারি চার্জ ও মোট মূল্য দেখিয়ে স্পষ্ট সম্মতি (confirmation) নিন।',
    };
  }

  const customerName = String(input.customerName || '').trim().slice(0, 120);
  if (customerName.length < 2) {
    return {
      ok: false,
      errorCode: 'MISSING_NAME',
      errorMessage: 'কাস্টমারের পুরো নাম নেওয়া প্রয়োজন।',
    };
  }

  const normalizedPhone = normalizeBangladeshPhone(String(input.customerPhone || ''));
  if (!isValidBangladeshPhone(normalizedPhone)) {
    return {
      ok: false,
      errorCode: 'INVALID_PHONE',
      errorMessage: 'সঠিক ১১ সংখ্যার বাংলাদেশি মোবাইল নম্বর (যেমন 017XXXXXXXX) নেওয়া প্রয়োজন।',
    };
  }

  const customerAddress = String(input.customerAddress || '').trim().slice(0, 400);
  if (customerAddress.length < 5) {
    return {
      ok: false,
      errorCode: 'MISSING_ADDRESS',
      errorMessage: 'সম্পূর্ণ ডেলিভারি ঠিকানা নেওয়া প্রয়োজন।',
    };
  }

  const deliveryArea = normalizeDeliveryArea(input.deliveryArea, customerAddress);
  const paymentMethod = normalizePaymentMethod(input.paymentMethod);
  const customerNote = String(input.customerNote || '').trim().slice(0, 500);

  const totals = calculateVerifiedOrderTotals(
    input.items,
    params.tenantProducts,
    params.deliverySettings,
    deliveryArea
  );
  if (!totals.ok) {
    return {
      ok: false,
      errorCode: totals.code,
      errorMessage: totals.message,
    };
  }

  // Duplicate order prevention (10-minute idempotency window per conversation + phone + items)
  const fingerprint = buildOrderFingerprint(params.conversationId, normalizedPhone, totals.items);
  const cache = getOrderFingerprintCache();
  const cached = cache.get(fingerprint);
  if (cached && cached.expiresAtMs > Date.now()) {
    return {
      ok: true,
      duplicatePrevented: true,
      orderId: cached.orderId,
      orderNumber: cached.orderNumber,
      subtotal: totals.subtotal,
      deliveryCharge: totals.deliveryCharge,
      totalAmount: cached.totalAmount,
      deliveryArea: totals.deliveryArea,
      paymentMethod,
      items: totals.items,
    };
  }

  // Cross-instance duplicate check in Firestore (same conversationId + fingerprint within 10 mins)
  const recentOrders = await fsListCollection(ctx, `tenants/${tid}/orders`, 60).catch(() => []);
  const tenMinAgoMs = Date.now() - 10 * 60 * 1000;
  const existingDup = recentOrders.find((o) => {
    if (o.orderFingerprint !== fingerprint) return false;
    const createdStr = typeof o.createdAt === 'string' ? o.createdAt : '';
    const createdMs = createdStr ? Date.parse(createdStr) : 0;
    return createdMs > tenMinAgoMs;
  });
  if (existingDup) {
    const dupId = String(existingDup.orderId || existingDup.__id || '');
    const dupNum = String(existingDup.orderNumber || dupId.slice(-6));
    const dupTotal = Number(existingDup.totalAmount) || totals.totalAmount;
    cache.set(fingerprint, {
      orderId: dupId,
      orderNumber: dupNum,
      totalAmount: dupTotal,
      expiresAtMs: Date.now() + 10 * 60 * 1000,
    });
    return {
      ok: true,
      duplicatePrevented: true,
      orderId: dupId,
      orderNumber: dupNum,
      subtotal: totals.subtotal,
      deliveryCharge: totals.deliveryCharge,
      totalAmount: dupTotal,
      deliveryArea: totals.deliveryArea,
      paymentMethod,
      items: totals.items,
    };
  }

  const nowIso = new Date().toISOString();
  const shortNum = `SP${Date.now().toString().slice(-6)}${Math.floor(10 + Math.random() * 89)}`;
  const orderId = sanitizeDocId(`ord_msg_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`);

  // Save both Phase 5 canonical fields and Phase 1-4 dashboard compatible summary fields
  await fsPatchDoc(ctx, `tenants/${tid}/orders/${orderId}`, {
    orderId,
    orderNumber: shortNum,
    tenantId: tid,
    ownerId: tid,
    conversationId: sanitizeDocId(params.conversationId),
    pageId: sanitizeDocId(params.pageId),
    customerName,
    customerPhone: normalizedPhone,
    phone: normalizedPhone,
    customerAddress,
    address: customerAddress,
    deliveryArea: totals.deliveryArea,
    items: totals.items,
    productSummary: totals.productSummary,
    quantity: totals.totalQuantity,
    subtotal: totals.subtotal,
    deliveryCharge: totals.deliveryCharge,
    totalAmount: totals.totalAmount,
    paymentMethod,
    customerNote,
    orderStatus: 'pending',
    status: 'Pending',
    source: 'messenger_ai',
    channel: 'facebook',
    dateLabel: 'আজ',
    createdAtDate: nowIso.slice(0, 10),
    edited: false,
    orderFingerprint: fingerprint,
    createdAt: fsTimestamp(nowIso),
    updatedAt: fsTimestamp(nowIso),
  });

  // Update conversation with customer's captured phone/address
  await fsPatchDoc(
    ctx,
    `tenants/${tid}/conversations/${sanitizeDocId(params.conversationId)}`,
    {
      phone: normalizedPhone,
      address: customerAddress,
      updatedAt: fsTimestamp(nowIso),
    },
    ['phone', 'address', 'updatedAt']
  ).catch(() => {});

  cache.set(fingerprint, {
    orderId,
    orderNumber: shortNum,
    totalAmount: totals.totalAmount,
    expiresAtMs: Date.now() + 10 * 60 * 1000,
  });

  return {
    ok: true,
    duplicatePrevented: false,
    orderId,
    orderNumber: shortNum,
    subtotal: totals.subtotal,
    deliveryCharge: totals.deliveryCharge,
    totalAmount: totals.totalAmount,
    deliveryArea: totals.deliveryArea,
    paymentMethod,
    items: totals.items,
  };
}

export interface AgentSafeProductSummary {
  productId: string;
  productName: string;
  category: string;
  sku: string;
  regularPrice: number;
  discountPrice?: number;
  effectivePrice: number;
  stockStatus: 'in_stock' | 'low_stock' | 'out_of_stock';
  stockQuantity: number;
  deliveryChargeInside: number;
  deliveryChargeOutside: number;
  productDescription: string;
  imageUrl?: string;
}

function toAgentSafeProduct(p: ServerProduct): AgentSafeProductSummary {
  return {
    productId: p.productId,
    productName: p.productName,
    category: p.category,
    sku: p.sku,
    regularPrice: p.regularPrice,
    ...(p.discountPrice !== undefined ? { discountPrice: p.discountPrice } : {}),
    effectivePrice: p.effectivePrice,
    stockStatus: p.stockStatus,
    stockQuantity: p.stockQuantity,
    deliveryChargeInside: p.deliveryChargeInside,
    deliveryChargeOutside: p.deliveryChargeOutside,
    productDescription: p.productDescription,
    ...(p.imageUrl ? { imageUrl: p.imageUrl } : {}),
  };
}

/**
 * Searches only active products belonging to the resolved tenant.
 * Strictly excludes inactive products and never exposes costPrice/ownerId.
 */
export function searchTenantProducts(
  tenantProducts: ServerProduct[],
  params: { query?: string; category?: string; limit?: number }
): { ok: true; totalMatched: number; products: AgentSafeProductSummary[] } {
  const active = tenantProducts.filter((p) => p.isActive);
  const queryLower = String(params.query || '').trim().toLowerCase();
  const categoryLower = String(params.category || '').trim().toLowerCase();
  const limit = Math.min(20, Math.max(1, Math.round(Number(params.limit) || 10)));

  const matches = active.filter((p) => {
    if (categoryLower && !p.category.toLowerCase().includes(categoryLower)) {
      return false;
    }
    if (!queryLower) return true;
    const haystack = `${p.productName} ${p.sku} ${p.category} ${p.productDescription}`.toLowerCase();
    const tokens = queryLower.split(/\s+/).filter(Boolean);
    return tokens.every((tok) => haystack.includes(tok)) || haystack.includes(queryLower);
  });

  return {
    ok: true,
    totalMatched: matches.length,
    products: matches.slice(0, limit).map(toAgentSafeProduct),
  };
}

/**
 * Returns full customer-safe details for a single active tenant product.
 */
export function getTenantProductDetails(
  tenantProducts: ServerProduct[],
  productId: string
):
  | { ok: true; product: AgentSafeProductSummary }
  | { ok: false; errorCode: string; errorMessage: string } {
  const pid = sanitizeDocId(String(productId || '').trim());
  const matched = tenantProducts.find(
    (p) => p.isActive && (p.productId === pid || p.sku.toLowerCase() === pid.toLowerCase())
  );
  if (!matched) {
    return {
      ok: false,
      errorCode: 'PRODUCT_NOT_FOUND',
      errorMessage: 'এই পণ্যটি বর্তমানে সক্রিয় ক্যাটালগে পাওয়া যায়নি।',
    };
  }
  return { ok: true, product: toAgentSafeProduct(matched) };
}

/**
 * Checks real-time stock status and whether a requested quantity can be fulfilled.
 */
export function checkTenantProductStock(
  tenantProducts: ServerProduct[],
  params: { productId: string; requestedQty?: number }
): {
  ok: boolean;
  productId: string;
  productName?: string;
  inStock: boolean;
  stockStatus?: 'in_stock' | 'low_stock' | 'out_of_stock';
  availableQuantity: number;
  requestedQuantity: number;
  canFulfill: boolean;
  errorCode?: string;
  errorMessage?: string;
} {
  const pid = sanitizeDocId(String(params.productId || '').trim());
  const requestedQuantity = Math.max(1, Math.round(Number(params.requestedQty) || 1));
  const matched = tenantProducts.find((p) => p.isActive && p.productId === pid);
  if (!matched) {
    return {
      ok: false,
      productId: pid,
      inStock: false,
      availableQuantity: 0,
      requestedQuantity,
      canFulfill: false,
      errorCode: 'PRODUCT_NOT_FOUND',
      errorMessage: 'এই পণ্যটি স্টোরের সক্রিয় ক্যাটালগে পাওয়া যায়নি।',
    };
  }
  const availableQuantity = Math.max(0, matched.stockQuantity);
  const inStock = matched.stockStatus !== 'out_of_stock' && availableQuantity > 0;
  const canFulfill = inStock && availableQuantity >= requestedQuantity;
  return {
    ok: true,
    productId: matched.productId,
    productName: matched.productName,
    inStock,
    stockStatus: matched.stockStatus,
    availableQuantity,
    requestedQuantity,
    canFulfill,
    ...(!canFulfill
      ? {
          errorMessage: inStock
            ? `"${matched.productName}"-এর বর্তমান স্টক ${availableQuantity}টি; ${requestedQuantity}টি সরবরাহ করা সম্ভব নয়।`
            : `"${matched.productName}" বর্তমানে স্টক আউট রয়েছে।`,
        }
      : {}),
  };
}

/**
 * Authoritatively calculates subtotal, delivery charge (including free delivery threshold), and total BDT.
 */
export function calculateTenantDeliveryCharge(
  tenantProducts: ServerProduct[],
  deliverySettings: ServerDeliverySettings,
  params: { items: RequestedOrderItem[]; deliveryArea?: string; address?: string }
):
  | {
      ok: true;
      deliveryArea: DeliveryArea;
      subtotal: number;
      deliveryCharge: number;
      totalAmount: number;
      freeDeliveryApplied: boolean;
      freeDeliveryThreshold: number;
      items: VerifiedOrderItem[];
    }
  | { ok: false; errorCode: string; errorMessage: string } {
  const area = normalizeDeliveryArea(params.deliveryArea, params.address || '');
  const calc = calculateVerifiedOrderTotals(params.items, tenantProducts, deliverySettings, area);
  if (!calc.ok) {
    return { ok: false, errorCode: calc.code, errorMessage: calc.message };
  }
  return {
    ok: true,
    deliveryArea: calc.deliveryArea,
    subtotal: calc.subtotal,
    deliveryCharge: calc.deliveryCharge,
    totalAmount: calc.totalAmount,
    freeDeliveryApplied:
      deliverySettings.freeDeliveryThreshold > 0 && calc.deliveryCharge === 0,
    freeDeliveryThreshold: deliverySettings.freeDeliveryThreshold,
    items: calc.items,
  };
}
