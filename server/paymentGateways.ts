import crypto from 'node:crypto';
import type { PaymentStatus } from './creditService.ts';
import { getPlatformCredential } from './platformSecretsVault.ts';

/**
 * Official Server-Side Payment Gateway Clients (Phase 7):
 *
 * 1. UddoktaPay API:
 *    - POST {UDDOKTAPAY_BASE_URL}/api/checkout-v2
 *    - POST {UDDOKTAPAY_BASE_URL}/api/verify-payment
 *    - Header: RT-UDDOKTAPAY-API-KEY
 *    - Webhook authenticity: compares incoming RT-UDDOKTAPAY-API-KEY header via timingSafeEqual
 *      (also supports optional UDDOKTAPAY_WEBHOOK_SECRET if provided).
 *
 * 2. bKash Tokenized Checkout API (v1.2.0-beta):
 *    - POST {BKASH_BASE_URL}/tokenized/checkout/token/grant
 *    - POST {BKASH_BASE_URL}/tokenized/checkout/create
 *    - POST {BKASH_BASE_URL}/tokenized/checkout/execute
 *    - POST {BKASH_BASE_URL}/tokenized/checkout/payment/status
 *    - Sandbox base: https://tokenized.sandbox.bka.sh/v1.2.0-beta
 *    - Production base: https://tokenized.pay.bka.sh/v1.2.0-beta
 *
 * Security invariants:
 * - Zero fake payment URLs, zero simulated successes.
 * - Credentials read strictly from server-side process.env.
 * - Tokens cached strictly in server memory with expiry buffer and never exposed to browsers.
 */

export interface PaymentGatewayReadiness {
  uddoktapay: {
    configured: boolean;
    baseUrlConfigured: boolean;
    mode: 'sandbox' | 'live' | 'unconfigured';
    missingEnvVars: string[];
  };
  bkash: {
    configured: boolean;
    mode: 'sandbox' | 'live' | 'unconfigured';
    missingEnvVars: string[];
  };
}

function isDisallowedInternalHost(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '127.0.0.1' ||
    host.startsWith('127.') ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host === 'metadata.google.internal' ||
    host.endsWith('.internal') ||
    host.endsWith('.local')
  );
}

function normalizeBaseUrl(raw: string | undefined): string {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    if (isDisallowedInternalHost(parsed.hostname)) return '';
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function isSafeHttpsRedirectUrl(candidate: string | undefined): boolean {
  if (!candidate) return false;
  try {
    const u = new URL(candidate);
    return u.protocol === 'https:';
  } catch {
    return false;
  }
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

export function getPaymentGatewayReadiness(): PaymentGatewayReadiness {
  const uKey = getPlatformCredential('UDDOKTAPAY_API_KEY');
  const uBase = normalizeBaseUrl(getPlatformCredential('UDDOKTAPAY_BASE_URL'));
  const uMissing: string[] = [];
  if (!uKey) uMissing.push('UDDOKTAPAY_API_KEY');
  if (!uBase) uMissing.push('UDDOKTAPAY_BASE_URL');

  const bKey = getPlatformCredential('BKASH_APP_KEY');
  const bSecret = getPlatformCredential('BKASH_APP_SECRET');
  const bUser = getPlatformCredential('BKASH_USERNAME');
  const bPass = getPlatformCredential('BKASH_PASSWORD');
  const bBase = normalizeBaseUrl(getPlatformCredential('BKASH_BASE_URL'));
  const bMissing: string[] = [];
  if (!bKey) bMissing.push('BKASH_APP_KEY');
  if (!bSecret) bMissing.push('BKASH_APP_SECRET');
  if (!bUser) bMissing.push('BKASH_USERNAME');
  if (!bPass) bMissing.push('BKASH_PASSWORD');
  if (!bBase) bMissing.push('BKASH_BASE_URL');

  return {
    uddoktapay: {
      configured: uMissing.length === 0,
      baseUrlConfigured: Boolean(uBase),
      mode: uMissing.length > 0 ? 'unconfigured' : /sandbox/i.test(uBase) ? 'sandbox' : 'live',
      missingEnvVars: uMissing,
    },
    bkash: {
      configured: bMissing.length === 0,
      mode: bMissing.length > 0 ? 'unconfigured' : /sandbox/i.test(bBase) ? 'sandbox' : 'live',
      missingEnvVars: bMissing,
    },
  };
}

// ============================ UDDOKTAPAY ============================

export interface UddoktaCheckoutResult {
  ok: boolean;
  paymentUrl?: string;
  errorCode?: string;
  errorMessage?: string;
}

export async function initiateUddoktaPayCheckout(params: {
  fullName: string;
  email: string;
  amountBdt: number;
  paymentReference: string;
  tenantId: string;
  paymentId: string;
  packageId: string;
  redirectUrl: string;
  cancelUrl: string;
  webhookUrl: string;
}): Promise<UddoktaCheckoutResult> {
  const apiKey = getPlatformCredential('UDDOKTAPAY_API_KEY');
  const baseUrl = normalizeBaseUrl(getPlatformCredential('UDDOKTAPAY_BASE_URL'));
  if (!apiKey || !baseUrl) {
    return {
      ok: false,
      errorCode: 'UDDOKTAPAY_NOT_CONFIGURED',
      errorMessage:
        'UddoktaPay API কনফিগার করা নেই। অনুগ্রহ করে UDDOKTAPAY_API_KEY ও UDDOKTAPAY_BASE_URL যুক্ত করুন।',
    };
  }

  try {
    const resp = await fetch(`${baseUrl}/api/checkout-v2`, {
      method: 'POST',
      headers: {
        'RT-UDDOKTAPAY-API-KEY': apiKey,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        full_name: params.fullName.slice(0, 120) || 'SalesPilot Merchant',
        email: params.email.slice(0, 180) || 'billing@salespilot.local',
        amount: String(Math.round(params.amountBdt * 100) / 100),
        metadata: {
          payment_reference: params.paymentReference,
          payment_id: params.paymentId,
          tenant_id: params.tenantId,
          package_id: params.packageId,
        },
        redirect_url: params.redirectUrl,
        return_type: 'GET',
        cancel_url: params.cancelUrl,
        webhook_url: params.webhookUrl,
      }),
    });

    const data = (await resp.json().catch(() => ({}))) as {
      status?: boolean;
      message?: string;
      payment_url?: string;
    };

    if (!resp.ok || !data.status || !isSafeHttpsRedirectUrl(data.payment_url)) {
      return {
        ok: false,
        errorCode: `UDDOKTAPAY_HTTP_${resp.status}`,
        errorMessage:
          data.message || 'UddoktaPay পেমেন্ট সেশন তৈরি করতে ব্যর্থ হয়েছে। আবার চেষ্টা করুন।',
      };
    }

    return { ok: true, paymentUrl: data.payment_url };
  } catch {
    return {
      ok: false,
      errorCode: 'UDDOKTAPAY_NETWORK_ERROR',
      errorMessage: 'UddoktaPay সার্ভারের সাথে সংযোগ স্থাপন করা যায়নি।',
    };
  }
}

export interface VerifiedGatewayPayment {
  ok: boolean;
  status: PaymentStatus;
  amount: number;
  currency: string;
  transactionId: string;
  invoiceId?: string;
  paymentId?: string;
  paymentReference?: string;
  summary: Record<string, string | number | boolean>;
  errorMessage?: string;
}

export function mapUddoktaStatus(rawStatus: string | undefined): PaymentStatus {
  const s = (rawStatus || '').trim().toUpperCase();
  if (s === 'COMPLETED') return 'completed';
  if (s === 'PENDING') return 'pending';
  if (s === 'PROCESSING') return 'processing';
  if (s === 'CANCELLED' || s === 'CANCELED') return 'cancelled';
  if (s === 'EXPIRED') return 'expired';
  return 'failed';
}

export function verifyUddoktaPayWebhookHeader(
  headerApiKey: string | undefined
): boolean {
  const apiKey = getPlatformCredential('UDDOKTAPAY_API_KEY');
  const webhookSecret = getPlatformCredential('UDDOKTAPAY_WEBHOOK_SECRET');
  const candidate = (headerApiKey || '').trim();
  if (!candidate) return false;
  if (apiKey && timingSafeStringEqual(candidate, apiKey)) return true;
  if (webhookSecret && timingSafeStringEqual(candidate, webhookSecret)) return true;
  return false;
}

export async function verifyUddoktaPayInvoice(invoiceId: string): Promise<VerifiedGatewayPayment> {
  const apiKey = getPlatformCredential('UDDOKTAPAY_API_KEY');
  const baseUrl = normalizeBaseUrl(getPlatformCredential('UDDOKTAPAY_BASE_URL'));
  if (!apiKey || !baseUrl) {
    return {
      ok: false,
      status: 'pending',
      amount: 0,
      currency: 'BDT',
      transactionId: '',
      summary: { configured: false },
      errorMessage: 'UddoktaPay API কনফিগার করা নেই।',
    };
  }

  const cleanInvoice = invoiceId.trim().slice(0, 160);
  if (!cleanInvoice) {
    return {
      ok: false,
      status: 'failed',
      amount: 0,
      currency: 'BDT',
      transactionId: '',
      summary: { reason: 'missing_invoice_id' },
      errorMessage: 'ইনভয়েস আইডি পাওয়া যায়নি।',
    };
  }

  try {
    const resp = await fetch(`${baseUrl}/api/verify-payment`, {
      method: 'POST',
      headers: {
        'RT-UDDOKTAPAY-API-KEY': apiKey,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ invoice_id: cleanInvoice }),
    });

    const data = (await resp.json().catch(() => ({}))) as {
      status?: string;
      amount?: string | number;
      fee?: string | number;
      charged_amount?: string | number;
      invoice_id?: string;
      transaction_id?: string;
      payment_method?: string;
      sender_number?: string;
      metadata?: Record<string, unknown>;
      message?: string;
    };

    if (!resp.ok) {
      return {
        ok: false,
        status: 'failed',
        amount: 0,
        currency: 'BDT',
        transactionId: '',
        invoiceId: cleanInvoice,
        summary: { httpStatus: resp.status },
        errorMessage: data.message || 'UddoktaPay পেমেন্ট যাচাই ব্যর্থ হয়েছে।',
      };
    }

    const mappedStatus = mapUddoktaStatus(data.status);
    const amountNum = Number(data.amount ?? 0);
    const ref =
      data.metadata && typeof data.metadata.payment_reference === 'string'
        ? data.metadata.payment_reference.trim()
        : '';

    return {
      ok: mappedStatus === 'completed',
      status: mappedStatus,
      amount: Number.isFinite(amountNum) ? amountNum : 0,
      currency: 'BDT',
      transactionId: typeof data.transaction_id === 'string' ? data.transaction_id.trim() : '',
      invoiceId: typeof data.invoice_id === 'string' ? data.invoice_id.trim() : cleanInvoice,
      paymentReference: ref,
      summary: {
        gateway: 'uddoktapay',
        rawStatus: String(data.status || '').slice(0, 40),
        paymentMethod: String(data.payment_method || '').slice(0, 40),
        verifiedAmount: Number.isFinite(amountNum) ? amountNum : 0,
      },
    };
  } catch {
    return {
      ok: false,
      status: 'pending',
      amount: 0,
      currency: 'BDT',
      transactionId: '',
      invoiceId: cleanInvoice,
      summary: { networkError: true },
      errorMessage: 'UddoktaPay ভেরিফিকেশন সার্ভারে সংযোগ করা যায়নি।',
    };
  }
}

// ============================ bKash TOKENIZED CHECKOUT (v1.2.0-beta) ============================

interface CachedBkashToken {
  idToken: string;
  expiresAtMs: number;
  baseUrl: string;
}

let bkashTokenCache: CachedBkashToken | null = null;

export function clearBkashTokenCache(): void {
  bkashTokenCache = null;
}

function getBkashConfig() {
  const appKey = getPlatformCredential('BKASH_APP_KEY');
  const appSecret = getPlatformCredential('BKASH_APP_SECRET');
  const username = getPlatformCredential('BKASH_USERNAME');
  const password = getPlatformCredential('BKASH_PASSWORD');
  const baseUrl = normalizeBaseUrl(getPlatformCredential('BKASH_BASE_URL'));
  if (!appKey || !appSecret || !username || !password || !baseUrl) {
    return null;
  }
  return { appKey, appSecret, username, password, baseUrl };
}

async function getBkashGrantToken(): Promise<string> {
  const cfg = getBkashConfig();
  if (!cfg) throw new Error('BKASH_NOT_CONFIGURED');

  const now = Date.now();
  if (
    bkashTokenCache &&
    bkashTokenCache.baseUrl === cfg.baseUrl &&
    bkashTokenCache.expiresAtMs > now + 60_000
  ) {
    return bkashTokenCache.idToken;
  }

  const resp = await fetch(`${cfg.baseUrl}/tokenized/checkout/token/grant`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      username: cfg.username,
      password: cfg.password,
    },
    body: JSON.stringify({
      app_key: cfg.appKey,
      app_secret: cfg.appSecret,
    }),
  });

  const data = (await resp.json().catch(() => ({}))) as {
    id_token?: string;
    expires_in?: number | string;
    statusMessage?: string;
  };

  if (!resp.ok || !data.id_token) {
    throw new Error(data.statusMessage || `bKash token grant failed (${resp.status})`);
  }

  const ttlSec = Math.max(300, Number(data.expires_in) || 3600);
  bkashTokenCache = {
    idToken: data.id_token,
    expiresAtMs: now + ttlSec * 1000,
    baseUrl: cfg.baseUrl,
  };
  return data.id_token;
}

export interface BkashCreateResult {
  ok: boolean;
  bkashURL?: string;
  paymentID?: string;
  errorCode?: string;
  errorMessage?: string;
}

export async function initiateBkashCheckout(params: {
  payerReference: string;
  callbackURL: string;
  amountBdt: number;
  merchantInvoiceNumber: string;
}): Promise<BkashCreateResult> {
  const cfg = getBkashConfig();
  if (!cfg) {
    return {
      ok: false,
      errorCode: 'BKASH_NOT_CONFIGURED',
      errorMessage:
        'bKash Merchant API কনফিগার করা নেই। BKASH_APP_KEY, BKASH_APP_SECRET, BKASH_USERNAME, BKASH_PASSWORD এবং BKASH_BASE_URL যুক্ত করুন।',
    };
  }

  try {
    const idToken = await getBkashGrantToken();
    const resp = await fetch(`${cfg.baseUrl}/tokenized/checkout/create`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: idToken,
        'X-APP-Key': cfg.appKey,
      },
      body: JSON.stringify({
        mode: '0011',
        payerReference: (params.payerReference || 'SalesPilot').slice(0, 120),
        callbackURL: params.callbackURL,
        amount: (Math.round(params.amountBdt * 100) / 100).toFixed(2),
        currency: 'BDT',
        intent: 'sale',
        merchantInvoiceNumber: params.merchantInvoiceNumber.slice(0, 64),
      }),
    });

    const data = (await resp.json().catch(() => ({}))) as {
      paymentID?: string;
      bkashURL?: string;
      statusCode?: string;
      statusMessage?: string;
    };

    if (
      !resp.ok ||
      data.statusCode !== '0000' ||
      !data.paymentID ||
      !isSafeHttpsRedirectUrl(data.bkashURL)
    ) {
      return {
        ok: false,
        errorCode: data.statusCode || `BKASH_HTTP_${resp.status}`,
        errorMessage:
          data.statusMessage || 'bKash পেমেন্ট সেশন তৈরি করতে ব্যর্থ হয়েছে। আবার চেষ্টা করুন।',
      };
    }

    return {
      ok: true,
      paymentID: data.paymentID,
      bkashURL: data.bkashURL,
    };
  } catch (err) {
    return {
      ok: false,
      errorCode: 'BKASH_NETWORK_ERROR',
      errorMessage:
        err instanceof Error && err.message === 'BKASH_NOT_CONFIGURED'
          ? 'bKash API কনফিগার করা নেই।'
          : 'bKash সার্ভারের সাথে সংযোগ স্থাপন করা যায়নি।',
    };
  }
}

export async function executeAndVerifyBkashPayment(
  paymentID: string
): Promise<VerifiedGatewayPayment> {
  const cfg = getBkashConfig();
  if (!cfg) {
    return {
      ok: false,
      status: 'pending',
      amount: 0,
      currency: 'BDT',
      transactionId: '',
      paymentId: paymentID,
      summary: { configured: false },
      errorMessage: 'bKash API কনফিগার করা নেই।',
    };
  }

  const cleanPid = paymentID.trim().slice(0, 128);
  if (!cleanPid) {
    return {
      ok: false,
      status: 'failed',
      amount: 0,
      currency: 'BDT',
      transactionId: '',
      summary: { reason: 'missing_payment_id' },
      errorMessage: 'bKash paymentID পাওয়া যায়নি।',
    };
  }

  try {
    const idToken = await getBkashGrantToken();
    const execResp = await fetch(`${cfg.baseUrl}/tokenized/checkout/execute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: idToken,
        'X-APP-Key': cfg.appKey,
      },
      body: JSON.stringify({ paymentID: cleanPid }),
    });

    let data = (await execResp.json().catch(() => ({}))) as {
      paymentID?: string;
      trxID?: string;
      transactionStatus?: string;
      amount?: string | number;
      currency?: string;
      merchantInvoiceNumber?: string;
      statusCode?: string;
      statusMessage?: string;
    };

    // Fallback to official Query Payment Status API if execute reports already executed or ambiguous
    if (!execResp.ok || !data.transactionStatus || data.statusCode === '2062') {
      const statusResp = await fetch(`${cfg.baseUrl}/tokenized/checkout/payment/status`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: idToken,
          'X-APP-Key': cfg.appKey,
        },
        body: JSON.stringify({ paymentID: cleanPid }),
      });
      if (statusResp.ok) {
        data = (await statusResp.json().catch(() => data)) as typeof data;
      }
    }

    const rawTxStatus = (data.transactionStatus || '').trim();
    const completed = data.statusCode === '0000' && rawTxStatus === 'Completed' && Boolean(data.trxID);
    const amountNum = Number(data.amount ?? 0);

    let status: PaymentStatus = 'failed';
    if (completed) status = 'completed';
    else if (/cancel/i.test(rawTxStatus)) status = 'cancelled';
    else if (/init|pending/i.test(rawTxStatus)) status = 'pending';
    else if (/expired/i.test(rawTxStatus)) status = 'expired';

    return {
      ok: completed,
      status,
      amount: Number.isFinite(amountNum) ? amountNum : 0,
      currency: (data.currency || 'BDT').toUpperCase(),
      transactionId: typeof data.trxID === 'string' ? data.trxID.trim() : '',
      paymentId: typeof data.paymentID === 'string' ? data.paymentID.trim() : cleanPid,
      paymentReference:
        typeof data.merchantInvoiceNumber === 'string'
          ? data.merchantInvoiceNumber.trim()
          : undefined,
      summary: {
        gateway: 'bkash',
        statusCode: String(data.statusCode || '').slice(0, 20),
        transactionStatus: rawTxStatus.slice(0, 40),
        verifiedAmount: Number.isFinite(amountNum) ? amountNum : 0,
      },
      errorMessage: completed ? undefined : data.statusMessage || 'bKash পেমেন্ট সম্পন্ন হয়নি।',
    };
  } catch {
    return {
      ok: false,
      status: 'pending',
      amount: 0,
      currency: 'BDT',
      transactionId: '',
      paymentId: cleanPid,
      summary: { networkError: true },
      errorMessage: 'bKash ভেরিফিকেশন সার্ভারে সংযোগ করা যায়নি।',
    };
  }
}

export interface PaymentGatewayProbeResult {
  ok: boolean;
  gateway: 'uddoktapay' | 'bkash';
  status: 'connected' | 'error' | 'unconfigured';
  mode: 'sandbox' | 'live' | 'unconfigured';
  latencyMs: number;
  message: string;
}

export async function probePaymentGatewayConnection(
  gateway: 'uddoktapay' | 'bkash'
): Promise<PaymentGatewayProbeResult> {
  const started = Date.now();
  const readiness = getPaymentGatewayReadiness();

  if (gateway === 'uddoktapay') {
    const u = readiness.uddoktapay;
    if (!u.configured) {
      return {
        ok: false,
        gateway: 'uddoktapay',
        status: 'unconfigured',
        mode: 'unconfigured',
        latencyMs: Date.now() - started,
        message: `অনুপস্থিত: ${u.missingEnvVars.join(', ')}`,
      };
    }
    const apiKey = getPlatformCredential('UDDOKTAPAY_API_KEY');
    const baseUrl = normalizeBaseUrl(getPlatformCredential('UDDOKTAPAY_BASE_URL'));
    try {
      const resp = await fetch(`${baseUrl}/api/verify-payment`, {
        method: 'POST',
        headers: {
          'RT-UDDOKTAPAY-API-KEY': apiKey,
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ invoice_id: '__salespilot_probe__' }),
        signal: AbortSignal.timeout(8_000),
      });
      const latencyMs = Date.now() - started;
      if (resp.status === 401 || resp.status === 403) {
        return {
          ok: false,
          gateway: 'uddoktapay',
          status: 'error',
          mode: u.mode,
          latencyMs,
          message: `UddoktaPay API Key প্রত্যাখ্যাত হয়েছে (HTTP ${resp.status})।`,
        };
      }
      if (resp.status >= 500) {
        return {
          ok: false,
          gateway: 'uddoktapay',
          status: 'error',
          mode: u.mode,
          latencyMs,
          message: `UddoktaPay সার্ভার ত্রুটি (HTTP ${resp.status})।`,
        };
      }
      return {
        ok: true,
        gateway: 'uddoktapay',
        status: 'connected',
        mode: u.mode,
        latencyMs,
        message: `UddoktaPay সংযুক্ত ও সক্রিয় (${u.mode === 'sandbox' ? 'Sandbox' : 'Live'}, ${latencyMs}ms)`,
      };
    } catch {
      return {
        ok: false,
        gateway: 'uddoktapay',
        status: 'error',
        mode: u.mode,
        latencyMs: Date.now() - started,
        message: 'UddoktaPay সার্ভারের সাথে সংযোগ করা যায়নি (URL বা নেটওয়ার্ক পরীক্ষা করুন)।',
      };
    }
  }

  const b = readiness.bkash;
  if (!b.configured) {
    return {
      ok: false,
      gateway: 'bkash',
      status: 'unconfigured',
      mode: 'unconfigured',
      latencyMs: Date.now() - started,
      message: `অনুপস্থিত: ${b.missingEnvVars.join(', ')}`,
    };
  }

  try {
    clearBkashTokenCache();
    await getBkashGrantToken();
    const latencyMs = Date.now() - started;
    return {
      ok: true,
      gateway: 'bkash',
      status: 'connected',
      mode: b.mode,
      latencyMs,
      message: `bKash টোকেন গ্রান্ট সফল (${b.mode === 'sandbox' ? 'Sandbox' : 'Live'}, ${latencyMs}ms)`,
    };
  } catch (err) {
    return {
      ok: false,
      gateway: 'bkash',
      status: 'error',
      mode: b.mode,
      latencyMs: Date.now() - started,
      message:
        err instanceof Error
          ? err.message.slice(0, 140)
          : 'bKash টোকেন যাচাই ব্যর্থ হয়েছে।',
    };
  }
}
