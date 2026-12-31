import { auth } from '../lib/firebase';

export type PaymentGatewayId = 'uddoktapay' | 'bkash';
export type PaymentStatus =
  | 'pending'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'expired';
export type CreditTxType =
  | 'purchase'
  | 'deduction'
  | 'refund'
  | 'adjustment'
  | 'manual_recharge'
  | 'admin_deduction'
  | 'bonus_credit'
  | 'ai_usage'
  | 'subscription_allocation';

export interface UserCreditPricingRule {
  enabled: boolean;
  inputTokenCreditRate: number;
  outputTokenCreditRate: number;
  minChargePerRequest: number;
}

export interface UserCreditPricingSettings {
  salesAgent: UserCreditPricingRule;
  assistant: UserCreditPricingRule;
  lowBalanceWarningThreshold: number;
  updatedAt: string;
  updatedBy: string;
}

export interface UserAIUsageRecord {
  usageId: string;
  provider: string;
  model: string;
  purpose: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  creditsCharged?: number | null;
  billingTxId?: string;
  ok: boolean;
  createdAt: string;
}

export interface BillingPackage {
  packageId: string;
  label: string;
  labelBn: string;
  credits: number;
  priceBdt: number;
  currency: 'BDT';
  popular?: boolean;
  descriptionBn: string;
  active: boolean;
}

export interface BillingCreditBalance {
  tenantId: string;
  availableCredits: number;
  totalPurchased: number;
  totalBonusCredits?: number;
  totalUsed: number;
  unlimitedAI?: boolean;
  unlimitedAIUntil?: string;
  unlimitedAIActive?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BillingCreditTransaction {
  transactionId: string;
  tenantId: string;
  type: CreditTxType;
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
  description: string;
  referenceId: string;
  idempotencyKey: string;
  adminNote?: string;
  createdAt: string;
}

export interface BillingPaymentRecord {
  paymentId: string;
  tenantId: string;
  gateway: PaymentGatewayId;
  packageId: string;
  credits: number;
  amount: number;
  currency: 'BDT';
  paymentReference: string;
  gatewayInvoiceId: string;
  gatewayPaymentId: string;
  gatewayTransactionId: string;
  paymentStatus: PaymentStatus;
  statusReason: string;
  verifiedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface GatewayReadiness {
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

export interface BillingSummaryResponse {
  ok: boolean;
  balance: BillingCreditBalance;
  transactions: BillingCreditTransaction[];
  payments: BillingPaymentRecord[];
  packages: BillingPackage[];
  gateways: GatewayReadiness;
  adminFirestoreConfigured: boolean;
  lowCreditThreshold: number;
  criticalCreditThreshold: number;
}

async function getBearerHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) throw new Error('অনুগ্রহ করে প্রথমে লগইন করুন।');
  const idToken = await user.getIdToken();
  return {
    Authorization: `Bearer ${idToken}`,
    'Content-Type': 'application/json',
  };
}

export async function fetchPublicBillingPackages(): Promise<{
  packages: BillingPackage[];
  gateways: GatewayReadiness;
  adminFirestoreConfigured: boolean;
}> {
  const resp = await fetch('/api/billing/packages');
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.ok) {
    throw new Error(data.error || 'ক্রেডিট প্যাকেজ লোড করা যায়নি।');
  }
  return {
    packages: Array.isArray(data.packages) ? data.packages : [],
    gateways: data.gateways,
    adminFirestoreConfigured: Boolean(data.adminFirestoreConfigured),
  };
}

export async function fetchBillingSummary(): Promise<BillingSummaryResponse> {
  const headers = await getBearerHeaders();
  const resp = await fetch('/api/billing/summary', { headers });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.ok) {
    throw new Error(data.error || 'বিলিং তথ্য লোড করা যায়নি।');
  }
  return data as BillingSummaryResponse;
}

export async function initiateCreditCheckout(params: {
  packageId: string;
  gateway: PaymentGatewayId;
}): Promise<{
  ok: boolean;
  paymentUrl?: string;
  paymentId?: string;
  paymentReference?: string;
  error?: string;
  errorCode?: string;
  missingEnvVars?: string[];
}> {
  const headers = await getBearerHeaders();
  const resp = await fetch('/api/billing/checkout', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.ok) {
    return {
      ok: false,
      error: data.error || 'পেমেন্ট সেশন শুরু করা যায়নি।',
      errorCode: data.errorCode,
      missingEnvVars: Array.isArray(data.missingEnvVars) ? data.missingEnvVars : undefined,
    };
  }
  return {
    ok: true,
    paymentUrl: data.paymentUrl,
    paymentId: data.paymentId,
    paymentReference: data.paymentReference,
  };
}

export async function verifyTenantPaymentStatus(paymentId: string): Promise<{
  ok: boolean;
  status: string;
  message?: string;
}> {
  const headers = await getBearerHeaders();
  const resp = await fetch('/api/billing/payments/verify', {
    method: 'POST',
    headers,
    body: JSON.stringify({ paymentId }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    return { ok: false, status: 'failed', message: data.error || 'পেমেন্ট যাচাই করা যায়নি।' };
  }
  return {
    ok: Boolean(data.ok),
    status: String(data.status || 'pending'),
    message: data.message,
  };
}

export async function fetchUserCreditsSummary(): Promise<{
  ok: true;
  balance: BillingCreditBalance;
  transactions: BillingCreditTransaction[];
  pricing: UserCreditPricingSettings;
  lowBalanceWarning: boolean;
}> {
  const headers = await getBearerHeaders();
  const resp = await fetch('/api/user/credits', { headers, cache: 'no-store' });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.ok) {
    throw new Error(data.error || 'ক্রেডিট তথ্য লোড করা যায়নি।');
  }
  return data;
}

export async function fetchUserAIUsage(): Promise<{
  ok: true;
  totals: {
    requests: number;
    successfulRequests: number;
    failedRequests: number;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
  };
  records: UserAIUsageRecord[];
}> {
  const headers = await getBearerHeaders();
  const resp = await fetch('/api/user/usage', { headers, cache: 'no-store' });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.ok) {
    throw new Error(data.error || 'AI ব্যবহারের ইতিহাস লোড করা যায়নি।');
  }
  return data;
}
