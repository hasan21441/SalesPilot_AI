import { fetchWithFirebaseAuth } from '../lib/authedFetch';

export type PaymentGatewayId =
  | 'uddoktapay'
  | 'bkash'
  | 'bkash_manual'
  | 'nagad_manual'
  | 'bank_manual';
export type PaymentStatus =
  | 'pending'
  | 'processing'
  | 'completed'
  | 'rejected'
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

export interface SubscriptionPlanConfig {
  planId: string;
  name: string;
  nameBn: string;
  monthlyPriceBdt: number;
  yearlyPriceBdt: number;
  includedCredits: number;
  durationDays: number;
  maxFacebookPages: number;
  aiMonthlyLimit: number;
  features: string[];
  popular?: boolean;
  active: boolean;
  sortOrder: number;
  updatedAt?: string;
  updatedBy?: string;
}

export interface TenantSubscriptionSummary {
  planId: string;
  planName: string;
  status: 'active' | 'pending' | 'expired' | 'cancelled' | 'suspended';
  billingCycle: 'monthly' | 'yearly';
  startedAt: string;
  expiresAt: string;
  maxFacebookPages: number;
  aiMonthlyLimit: number;
}

export interface ManualBillingConfig {
  manualEnabled: boolean;
  bkash: {
    enabled: boolean;
    number: string;
    accountType: 'Personal' | 'Agent' | 'Merchant';
    accountName: string;
  };
  nagad: {
    enabled: boolean;
    number: string;
    accountType: 'Personal' | 'Agent' | 'Merchant';
    accountName: string;
  };
  bankTransfer: {
    enabled: boolean;
    bankName: string;
    accountName: string;
    accountNumber: string;
    branch: string;
    routingNumber: string;
  };
  instructionsBn: string;
  instructionsEn: string;
  updatedAt?: string;
  updatedBy?: string;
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
  paymentTargetType?: 'credits' | 'subscription';
  subscriptionPlanId?: string;
  billingCycle?: 'monthly' | 'yearly';
  customerName?: string;
  senderNumber?: string;
  credits: number;
  amount: number;
  currency: 'BDT';
  paymentReference: string;
  gatewayInvoiceId: string;
  gatewayPaymentId: string;
  gatewayTransactionId: string;
  paymentStatus: PaymentStatus;
  statusReason: string;
  rejectionReason?: string;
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
  manualConfig?: ManualBillingConfig;
  subscriptionPlans?: SubscriptionPlanConfig[];
  subscription?: TenantSubscriptionSummary;
  gateways: GatewayReadiness;
  adminFirestoreConfigured: boolean;
  lowCreditThreshold: number;
  criticalCreditThreshold: number;
}

const BILLING_LOGIN_MSG = 'অনুগ্রহ করে প্রথমে লগইন করুন।';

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
  const resp = await fetchWithFirebaseAuth('/api/billing/summary', {}, { notSignedInMessage: BILLING_LOGIN_MSG });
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
  const resp = await fetchWithFirebaseAuth(
    '/api/billing/checkout',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    },
    { notSignedInMessage: BILLING_LOGIN_MSG }
  );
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
  const resp = await fetchWithFirebaseAuth(
    '/api/billing/payments/verify',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paymentId }),
    },
    { notSignedInMessage: BILLING_LOGIN_MSG }
  );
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
  const resp = await fetchWithFirebaseAuth(
    '/api/user/credits',
    { cache: 'no-store' },
    { notSignedInMessage: BILLING_LOGIN_MSG }
  );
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
  const resp = await fetchWithFirebaseAuth(
    '/api/user/usage',
    { cache: 'no-store' },
    { notSignedInMessage: BILLING_LOGIN_MSG }
  );
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.ok) {
    throw new Error(data.error || 'AI ব্যবহারের ইতিহাস লোড করা যায়নি।');
  }
  return data;
}

export async function submitManualBillingPayment(params: {
  method: 'bkash_manual' | 'nagad_manual' | 'bank_manual';
  paymentTargetType: 'credits' | 'subscription';
  packageId?: string;
  subscriptionPlanId?: string;
  billingCycle?: 'monthly' | 'yearly';
  customerName: string;
  senderNumber: string;
  txId: string;
}): Promise<{
  ok: boolean;
  paymentId?: string;
  paymentReference?: string;
  amount?: number;
  credits?: number;
  error?: string;
  code?: string;
}> {
  const resp = await fetchWithFirebaseAuth(
    '/api/billing/manual-submit',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    },
    { notSignedInMessage: BILLING_LOGIN_MSG }
  );
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.ok) {
    return {
      ok: false,
      error: data.error || 'ম্যানুয়াল পেমেন্ট জমা দেওয়া যায়নি।',
      code: data.code,
    };
  }
  return {
    ok: true,
    paymentId: data.paymentId,
    paymentReference: data.paymentReference,
    amount: data.amount,
    credits: data.credits,
  };
}
