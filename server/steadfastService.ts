/**
 * Official Steadfast Courier API v1 Integration Service.
 * Base URL verified: https://portal.packzy.com/api/v1
 * Auth headers: Api-Key, Secret-Key, Content-Type: application/json
 *
 * Strictly real HTTP requests — NEVER fabricates booking confirmations,
 * consignment IDs, tracking codes, or delivery statuses.
 */

export const STEADFAST_API_BASE_URL = 'https://portal.packzy.com/api/v1';

export interface SteadfastAuthHeaders {
  apiKey: string;
  secretKey: string;
}

export interface SteadfastOrderPayload {
  invoice: string;
  recipient_name: string;
  recipient_phone: string;
  recipient_address: string;
  cod_amount: number;
  note?: string;
  item_description?: string;
  total_lot?: number;
}

export interface SteadfastBookingResult {
  ok: boolean;
  consignmentId: string;
  trackingCode: string;
  trackingUrl: string;
  deliveryStatus: string;
  responseReference: string;
  errorCode: string;
  errorMessage: string;
  httpStatus?: number;
}

export interface SteadfastTrackingResult {
  ok: boolean;
  deliveryStatus: string;
  message: string;
  httpStatus?: number;
  errorCode?: string;
}

const BD_PHONE_REGEX = /^01[3-9]\d{8}$/;

export function normalizeBdPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.startsWith('8801') && digits.length === 13) {
    return digits.slice(2);
  }
  return digits;
}

/**
 * Pure validation helper for Steadfast parcel booking inputs.
 */
export function validateSteadfastBookingInput(input: {
  invoice?: string;
  recipientName?: string;
  recipientPhone?: string;
  recipientAddress?: string;
  codAmount?: number;
  note?: string;
  itemDescription?: string;
  totalLot?: number;
}): { ok: true; payload: SteadfastOrderPayload } | { ok: false; error: string } {
  const invoice = String(input.invoice || '').trim().slice(0, 80);
  const recipientName = String(input.recipientName || '').trim().slice(0, 100);
  const normalizedPhone = normalizeBdPhone(String(input.recipientPhone || ''));
  const recipientAddress = String(input.recipientAddress || '').trim().slice(0, 250);
  const codAmount = Number(input.codAmount);

  if (!invoice) {
    return { ok: false, error: 'ইনভয়েস/অর্ডার আইডি খালি থাকতে পারবে না।' };
  }
  if (!recipientName || recipientName.length < 2) {
    return { ok: false, error: 'গ্রাহকের নাম কমপক্ষে ২ অক্ষরের হতে হবে।' };
  }
  if (!BD_PHONE_REGEX.test(normalizedPhone)) {
    return {
      ok: false,
      error: 'সঠিক ১১ ডিজিটের বাংলাদেশি মোবাইল নম্বর দিন (যেমন: 017XXXXXXXX)।',
    };
  }
  if (!recipientAddress || recipientAddress.length < 5) {
    return { ok: false, error: 'সম্পূর্ণ ডেলিভারি ঠিকানা প্রদান করুন।' };
  }
  if (!Number.isFinite(codAmount) || codAmount < 0) {
    return { ok: false, error: 'সঠিক COD কালেকশন পরিমাণ (০ বা তার বেশি) দিন।' };
  }

  const payload: SteadfastOrderPayload = {
    invoice,
    recipient_name: recipientName,
    recipient_phone: normalizedPhone,
    recipient_address: recipientAddress,
    cod_amount: Math.round(codAmount),
  };

  const note = String(input.note || '').trim().slice(0, 250);
  if (note) payload.note = note;

  const itemDesc = String(input.itemDescription || '').trim().slice(0, 250);
  if (itemDesc) payload.item_description = itemDesc;

  if (typeof input.totalLot === 'number' && Number.isFinite(input.totalLot) && input.totalLot > 0) {
    payload.total_lot = Math.floor(input.totalLot);
  }

  return { ok: true, payload };
}

export function buildSteadfastTrackingUrl(trackingCode: string): string {
  const clean = trackingCode.trim();
  if (!clean || !/^[a-zA-Z0-9_-]{3,80}$/.test(clean)) return '';
  return `https://steadfast.com.bd/t/${encodeURIComponent(clean)}`;
}

function buildHeaders(creds: SteadfastAuthHeaders): Record<string, string> {
  return {
    'Api-Key': creds.apiKey.trim(),
    'Secret-Key': creds.secretKey.trim(),
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
}

function extractErrorMessage(json: Record<string, unknown>, fallback: string): string {
  if (typeof json.message === 'string' && json.message.trim()) return json.message.trim().slice(0, 240);
  if (json.errors && typeof json.errors === 'object') {
    const first = Object.values(json.errors as Record<string, unknown>).flat().find((v) => typeof v === 'string');
    if (typeof first === 'string' && first.trim()) return first.trim().slice(0, 240);
  }
  return fallback;
}

/**
 * Books a single order on Steadfast Courier via POST /create_order.
 */
export async function createSteadfastOrder(
  creds: SteadfastAuthHeaders,
  payload: SteadfastOrderPayload
): Promise<SteadfastBookingResult> {
  try {
    const resp = await fetch(`${STEADFAST_API_BASE_URL}/create_order`, {
      method: 'POST',
      headers: buildHeaders(creds),
      body: JSON.stringify(payload),
    });

    const json = (await resp.json().catch(() => ({}))) as Record<string, unknown> & {
      status?: number;
      message?: string;
      consignment?: {
        consignment_id?: number | string;
        tracking_code?: string;
        status?: string;
        invoice?: string;
      };
    };

    const apiStatus = typeof json.status === 'number' ? json.status : resp.status;
    const consignment = json.consignment;
    const consignmentId =
      consignment?.consignment_id !== undefined && consignment?.consignment_id !== null
        ? String(consignment.consignment_id).trim()
        : '';
    const trackingCode =
      typeof consignment?.tracking_code === 'string'
        ? consignment.tracking_code.trim()
        : '';

    if (!resp.ok || apiStatus !== 200 || !consignmentId) {
      const errorMessage = extractErrorMessage(
        json,
        resp.status === 401
          ? 'Steadfast API Key অথবা Secret Key সঠিক নয়।'
          : 'Steadfast কুরিয়ার বুকিং ব্যর্থ হয়েছে।'
      );
      return {
        ok: false,
        consignmentId: '',
        trackingCode: '',
        trackingUrl: '',
        deliveryStatus: '',
        responseReference: '',
        errorCode: resp.status === 401 ? 'INVALID_CREDENTIALS' : `STEADFAST_${apiStatus}`,
        errorMessage,
        httpStatus: resp.status,
      };
    }

    return {
      ok: true,
      consignmentId,
      trackingCode,
      trackingUrl: buildSteadfastTrackingUrl(trackingCode),
      deliveryStatus: typeof consignment?.status === 'string' ? consignment.status : 'in_review',
      responseReference: `${consignmentId}${trackingCode ? `:${trackingCode}` : ''}`,
      errorCode: '',
      errorMessage: '',
      httpStatus: resp.status,
    };
  } catch {
    return {
      ok: false,
      consignmentId: '',
      trackingCode: '',
      trackingUrl: '',
      deliveryStatus: '',
      responseReference: '',
      errorCode: 'NETWORK_ERROR',
      errorMessage: 'Steadfast সার্ভারের সাথে সংযোগ করা যায়নি। কিছুক্ষণ পর আবার চেষ্টা করুন।',
    };
  }
}

/**
 * Queries live delivery status from Steadfast via /status_by_cid/{cid}.
 */
export async function getSteadfastStatusByCid(
  creds: SteadfastAuthHeaders,
  consignmentId: string
): Promise<SteadfastTrackingResult> {
  const cleanCid = consignmentId.trim();
  if (!cleanCid || !/^[a-zA-Z0-9_-]{1,64}$/.test(cleanCid)) {
    return {
      ok: false,
      deliveryStatus: '',
      message: 'অবৈধ কনসাইনমেন্ট আইডি।',
      errorCode: 'INVALID_CID',
    };
  }
  try {
    const resp = await fetch(
      `${STEADFAST_API_BASE_URL}/status_by_cid/${encodeURIComponent(cleanCid)}`,
      {
        method: 'GET',
        headers: buildHeaders(creds),
      }
    );
    const json = (await resp.json().catch(() => ({}))) as Record<string, unknown> & {
      status?: number;
      delivery_status?: string;
    };
    if (!resp.ok || (typeof json.status === 'number' && json.status !== 200)) {
      return {
        ok: false,
        deliveryStatus: '',
        message: extractErrorMessage(json, 'Steadfast ট্র্যাকিং তথ্য পাওয়া যায়নি।'),
        httpStatus: resp.status,
        errorCode: `STEADFAST_${resp.status}`,
      };
    }
    const statusText = typeof json.delivery_status === 'string' ? json.delivery_status.trim() : '';
    return {
      ok: Boolean(statusText),
      deliveryStatus: statusText || 'unknown',
      message: statusText ? `বর্তমান স্ট্যাটাস: ${statusText}` : 'স্ট্যাটাস তথ্য পাওয়া যায়নি।',
      httpStatus: resp.status,
    };
  } catch {
    return {
      ok: false,
      deliveryStatus: '',
      message: 'Steadfast ট্র্যাকিং সার্ভারের সাথে যোগাযোগ করা যায়নি।',
      errorCode: 'NETWORK_ERROR',
    };
  }
}

/**
 * Queries live delivery status from Steadfast via /status_by_trackingcode/{code}.
 */
export async function getSteadfastStatusByTrackingCode(
  creds: SteadfastAuthHeaders,
  trackingCode: string
): Promise<SteadfastTrackingResult> {
  const cleanCode = trackingCode.trim();
  if (!cleanCode || !/^[a-zA-Z0-9_-]{1,80}$/.test(cleanCode)) {
    return {
      ok: false,
      deliveryStatus: '',
      message: 'অবৈধ ট্র্যাকিং কোড।',
      errorCode: 'INVALID_TRACKING_CODE',
    };
  }
  try {
    const resp = await fetch(
      `${STEADFAST_API_BASE_URL}/status_by_trackingcode/${encodeURIComponent(cleanCode)}`,
      {
        method: 'GET',
        headers: buildHeaders(creds),
      }
    );
    const json = (await resp.json().catch(() => ({}))) as Record<string, unknown> & {
      status?: number;
      delivery_status?: string;
    };
    if (!resp.ok || (typeof json.status === 'number' && json.status !== 200)) {
      return {
        ok: false,
        deliveryStatus: '',
        message: extractErrorMessage(json, 'Steadfast ট্র্যাকিং তথ্য পাওয়া যায়নি।'),
        httpStatus: resp.status,
        errorCode: `STEADFAST_${resp.status}`,
      };
    }
    const statusText = typeof json.delivery_status === 'string' ? json.delivery_status.trim() : '';
    return {
      ok: Boolean(statusText),
      deliveryStatus: statusText || 'unknown',
      message: statusText ? `বর্তমান স্ট্যাটাস: ${statusText}` : 'স্ট্যাটাস তথ্য পাওয়া যায়নি।',
      httpStatus: resp.status,
    };
  } catch {
    return {
      ok: false,
      deliveryStatus: '',
      message: 'Steadfast ট্র্যাকিং সার্ভারের সাথে যোগাযোগ করা যায়নি।',
      errorCode: 'NETWORK_ERROR',
    };
  }
}
