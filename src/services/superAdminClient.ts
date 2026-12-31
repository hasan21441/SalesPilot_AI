import type { User } from 'firebase/auth';

export interface PublicSystemStatus {
  brandName: string;
  supportEmail: string;
  supportPhone: string;
  maintenanceMode: boolean;
  maintenanceMessageBn: string;
  registrationsOpen: boolean;
  globalAIEnabled: boolean;
  salesAgentEnabled: boolean;
  assistantEnabled: boolean;
}

export interface SuperAdminIdentity {
  ok: true;
  uid: string;
  email: string;
  authMethod: 'custom_claim' | 'env_allowlist' | 'firestore_admin';
  adminSdkConfigured: boolean;
  primaryAdminEmail: string;
}

export interface SuperAdminTenantSummary {
  tenantId: string;
  ownerId: string;
  ownerName: string;
  businessName: string;
  email: string;
  phone: string;
  planId: 'starter' | 'growth' | 'business';
  status: 'active' | 'suspended';
  availableCredits: number;
  totalPurchased: number;
  totalBonusCredits: number;
  totalUsed: number;
  unlimitedAI: boolean;
  unlimitedAIUntil: string;
  balanceBdt: number;
  connectedPagesCount: number;
  facebookConnected: boolean;
  totalOrdersCount: number;
  aiRepliesCount: number;
  lastLoginAt: string;
  createdAt: string;
  updatedAt: string;
}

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

export type AdminCreditActionMode =
  | 'add'
  | 'deduct'
  | 'set'
  | 'bonus'
  | 'refund'
  | 'subscription_allocation'
  | 'unlimited_ai';

export interface AgentCreditPricingRule {
  enabled: boolean;
  inputTokenCreditRate: number;
  outputTokenCreditRate: number;
  minChargePerRequest: number;
}

export interface CreditPricingSettings {
  salesAgent: AgentCreditPricingRule;
  assistant: AgentCreditPricingRule;
  lowBalanceWarningThreshold: number;
  updatedAt: string;
  updatedBy: string;
}

export interface UserManagementKpis {
  totalClients: number;
  activeClients: number;
  suspendedClients: number;
  newUsersToday: number;
  newUsersThisMonth: number;
  freePlanUsers: number;
  paidPlanUsers: number;
}

export interface SuperAdminPaymentRow {
  paymentId: string;
  tenantId: string;
  businessName: string;
  ownerEmail: string;
  gateway: 'uddoktapay' | 'bkash';
  packageId: string;
  credits: number;
  amount: number;
  currency: 'BDT';
  paymentReference: string;
  gatewayTransactionId: string;
  paymentStatus: 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled' | 'expired';
  statusReason: string;
  verifiedAt: string;
  createdAt: string;
}

export interface SuperAdminCreditTxRow {
  transactionId: string;
  tenantId: string;
  businessName: string;
  type: CreditTxType;
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
  description: string;
  referenceId: string;
  adminId?: string;
  reason?: string;
  adminNote?: string;
  createdAt: string;
}

export interface SuperAdminPageRow {
  pageId: string;
  tenantId: string;
  businessName: string;
  ownerEmail: string;
  pageName: string;
  pagePicture: string;
  pageCategory: string;
  connectionStatus: string;
  aiAgentEnabled: boolean;
  aiDisabledByAdmin: boolean;
  aiDisableReason: string;
  lastTokenValidationAt: string;
  tokenExpiresAt: string;
  connectedAt: string;
  updatedAt: string;
}

export interface VerifiedRevenueSummary {
  totalVerifiedRevenue: number;
  dailyRevenue: number;
  weeklyRevenue: number;
  monthlyRevenue: number;
  completedCount: number;
  pendingCount: number;
  failedCount: number;
  cancelledCount: number;
  byGateway: Array<{ gateway: string; revenue: number; count: number }>;
  byPackage: Array<{ packageId: string; revenue: number; count: number; creditsSold: number }>;
}

export interface SuperAdminOverviewPayload {
  totalClients: number;
  activeClients: number;
  suspendedClients: number;
  totalConnectedPages: number;
  totalAIReplies: number;
  totalCreditsSold: number;
  totalCreditsConsumed: number;
  totalCreditsRemaining: number;
  totalPaymentTransactions: number;
  totalVerifiedRevenue: number;
  dailyRevenue: number;
  weeklyRevenue: number;
  monthlyRevenue: number;
  pendingPayments: number;
  failedPayments: number;
  cancelledPayments: number;
  gatewayBreakdown: Array<{ gateway: string; revenue: number; count: number }>;
  packageBreakdown: Array<{ packageId: string; revenue: number; count: number; creditsSold: number }>;
  revenueSeries: Array<{ date: string; revenue: number; transactions: number }>;
  clientGrowthSeries: Array<{ date: string; clients: number }>;
  creditUsageSeries: Array<{ date: string; consumed: number; purchased: number }>;
  recentRegistrations: SuperAdminTenantSummary[];
  recentTransactions: SuperAdminPaymentRow[];
}

export interface SuperAdminClientDetail {
  ok: true;
  usingAdminSdk: boolean;
  client: {
    tenantId: string;
    ownerId: string;
    ownerName: string;
    businessName: string;
    email: string;
    phone: string;
    planId: 'starter' | 'growth' | 'business';
    status: 'active' | 'suspended';
    balanceBdt: number;
    unlimitedAI: boolean;
    unlimitedAIUntil: string;
    unlimitedAIActive: boolean;
    lastLoginAt: string;
    createdAt: string;
    updatedAt: string;
  };
  credits: {
    availableCredits: number;
    totalPurchased: number;
    totalBonusCredits: number;
    totalUsed: number;
    unlimitedAI: boolean;
    unlimitedAIUntil: string;
    unlimitedAIActive: boolean;
  };
  creditTransactions: SuperAdminCreditTxRow[];
  payments: SuperAdminPaymentRow[];
  pages: Array<{
    pageId: string;
    pageName: string;
    pageCategory: string;
    connectionStatus: string;
    aiAgentEnabled: boolean;
    lastTokenValidationAt: string;
    connectedAt: string;
  }>;
  orderStats: {
    totalOrders: number;
    delivered: number;
    cancelled: number;
  };
  aiUsage: {
    totalRepliesDeducted: number;
    totalTokens?: number;
    records?: AIUsageRecordRow[];
  };
}

export interface CreditPackageItem {
  packageId: string;
  label: string;
  credits: number;
  priceBdt: number;
  description: string;
  active: boolean;
  popular?: boolean;
  sortOrder?: number;
  originalPriceBdt?: number;
  discountPercent?: number;
  promoLabel?: string;
}

export interface PlatformSystemSettings {
  brandName: string;
  supportEmail: string;
  supportPhone: string;
  maintenanceMode: boolean;
  maintenanceMessageBn: string;
  registrationsOpen: boolean;
  globalAIEnabled: boolean;
  salesAgentEnabled: boolean;
  assistantEnabled: boolean;
  assistantDailyLimit: number;
  assistantMonthlyLimit: number;
  defaultDailyAIReplyLimit: number;
  lowCreditAlertThreshold: number;
  criticalCreditAlertThreshold: number;
  emailNotificationsEnabled: boolean;
  webhookFailureAlertsEnabled: boolean;
  updatedAt: string;
  updatedBy: string;
}

export interface AuditLogEntry {
  logId: string;
  adminId: string;
  adminEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  previousValue?: Record<string, unknown> | null;
  newValue?: Record<string, unknown> | null;
  reason: string;
  timestamp: string;
  metadata?: Record<string, unknown> | null;
}

export interface SuperAdminRosterPayload {
  ok: true;
  primaryAdminEmail: string;
  envAllowlistEmails: string[];
  firestoreAdmins: Array<{
    uid: string;
    email: string;
    label: string;
    addedBy: string;
    createdAt: string;
  }>;
}

async function getBearerHeaders(
  user: User,
  isJson = false,
  forceRefresh = false
): Promise<Record<string, string>> {
  const token = await user.getIdToken(forceRefresh);
  return isJson
    ? { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    : { Authorization: `Bearer ${token}` };
}

function extractServerErrorMessage(data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  const record = data as Record<string, unknown>;
  if (typeof record.error === 'string' && record.error.trim()) {
    return record.error.trim();
  }
  if (record.error && typeof record.error === 'object') {
    const nestedMsg = (record.error as Record<string, unknown>).message;
    if (typeof nestedMsg === 'string' && nestedMsg.trim()) {
      return nestedMsg.trim();
    }
  }
  if (typeof record.message === 'string' && record.message.trim()) {
    return record.message.trim();
  }
  return '';
}

async function requestJson<T>(
  user: User,
  url: string,
  options?: { method?: string; body?: unknown },
  hasRetriedAuth = false
): Promise<T> {
  const method = options?.method || 'GET';
  const hasBody = options?.body !== undefined;
  const headers = await getBearerHeaders(user, hasBody, hasRetriedAuth);
  const res = await fetch(url, {
    method,
    headers,
    cache: 'no-store',
    body: hasBody ? JSON.stringify(options?.body) : undefined,
  });

  if (res.status === 401 && !hasRetriedAuth) {
    return requestJson<T>(user, url, options, true);
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const isJson = contentType.includes('application/json');
  const data = isJson ? await res.json().catch(() => ({})) : {};
  if (!res.ok || !isJson) {
    const apiUnavailable = !isJson || res.status === 404 || res.status === 405 || res.status >= 502;
    const serverMsg = extractServerErrorMessage(data);
    const err = new Error(
      serverMsg ||
        (apiUnavailable
          ? 'সার্ভার API পাওয়া যায়নি (স্ট্যাটিক হোস্টিং মোড)।'
          : `অনুরোধ সম্পন্ন করা যায়নি (HTTP ${res.status})।`)
    ) as Error & { status?: number; apiUnavailable?: boolean };
    err.status = res.status;
    err.apiUnavailable = apiUnavailable;
    throw err;
  }
  return data as T;
}

export async function fetchPublicSystemStatus(): Promise<PublicSystemStatus> {
  const res = await fetch('/api/system/status', { cache: 'no-store' });
  if (!res.ok) {
    return {
      brandName: 'SalesPilot AI',
      supportEmail: 'support@salespilot.ai',
      supportPhone: '',
      maintenanceMode: false,
      maintenanceMessageBn: '',
      registrationsOpen: true,
      globalAIEnabled: true,
      salesAgentEnabled: true,
      assistantEnabled: true,
    };
  }
  return (await res.json()) as PublicSystemStatus;
}

export function verifySuperAdminMe(user: User, recordLogin = false): Promise<SuperAdminIdentity> {
  return requestJson<SuperAdminIdentity>(
    user,
    recordLogin ? '/api/super-admin/me?recordLogin=1' : '/api/super-admin/me'
  );
}

export function fetchSuperAdminOverview(user: User): Promise<{
  ok: true;
  usingAdminSdk: boolean;
  overview: SuperAdminOverviewPayload;
}> {
  return requestJson(user, '/api/super-admin/overview');
}

export function fetchSuperAdminClients(user: User): Promise<{
  ok: true;
  usingAdminSdk: boolean;
  clients: SuperAdminTenantSummary[];
  kpis?: UserManagementKpis;
}> {
  return requestJson(user, '/api/super-admin/clients');
}

export function fetchSuperAdminClientDetail(
  user: User,
  tenantId: string
): Promise<SuperAdminClientDetail> {
  return requestJson(user, `/api/super-admin/clients/${encodeURIComponent(tenantId)}`);
}

export function updateClientStatus(
  user: User,
  tenantId: string,
  status: 'active' | 'suspended',
  reason: string
): Promise<{ ok: true; status: 'active' | 'suspended' }> {
  return requestJson(user, `/api/super-admin/clients/${encodeURIComponent(tenantId)}/status`, {
    method: 'POST',
    body: { status, reason },
  });
}

export function updateClientPlan(
  user: User,
  tenantId: string,
  payload: {
    planId: 'starter' | 'growth' | 'business';
    reason: string;
    allocateCredits?: number;
  }
): Promise<{ ok: true; tenantId: string; planId: 'starter' | 'growth' | 'business' }> {
  return requestJson(user, `/api/super-admin/clients/${encodeURIComponent(tenantId)}/plan`, {
    method: 'POST',
    body: payload,
  });
}

export function fetchSuperAdminPages(user: User): Promise<{
  ok: true;
  usingAdminSdk: boolean;
  pages: SuperAdminPageRow[];
}> {
  return requestJson(user, '/api/super-admin/pages');
}

export function togglePageAIKillSwitch(
  user: User,
  pageId: string,
  disableAI: boolean,
  reason: string
): Promise<{ ok: true; storage: string }> {
  return requestJson(user, `/api/super-admin/pages/${encodeURIComponent(pageId)}/ai-toggle`, {
    method: 'POST',
    body: { disableAI, reason },
  });
}

export function fetchSuperAdminCredits(user: User): Promise<{
  ok: true;
  usingAdminSdk: boolean;
  summary: {
    totalCreditsSold: number;
    totalCreditsConsumed: number;
    totalCreditsRemaining: number;
    totalBonusCreditsGranted: number;
    unlimitedTenantsCount: number;
  };
  tenantBalances: Array<{
    tenantId: string;
    businessName: string;
    ownerName?: string;
    email: string;
    planId?: 'starter' | 'growth' | 'business';
    availableCredits: number;
    totalPurchased: number;
    totalBonusCredits: number;
    totalUsed: number;
    unlimitedAI: boolean;
    unlimitedAIUntil: string;
    unlimitedAIActive: boolean;
  }>;
  transactions: SuperAdminCreditTxRow[];
  pricing: CreditPricingSettings;
}> {
  return requestJson(user, '/api/super-admin/credits');
}

export function adjustTenantCredits(
  user: User,
  payload: {
    tenantId: string;
    mode: AdminCreditActionMode;
    amount?: number;
    reason: string;
    adminNote?: string;
    idempotencyKey?: string;
    unlimitedAI?: boolean;
    unlimitedAIUntil?: string;
  }
): Promise<{
  ok: true;
  result: {
    transactionId?: string;
    balanceBefore?: number;
    balanceAfter?: number;
    unlimitedAI?: boolean;
    unlimitedAIUntil?: string;
  };
}> {
  return requestJson(user, '/api/super-admin/credits/adjust', {
    method: 'POST',
    body: payload,
  });
}

export function fetchCreditPricing(user: User): Promise<{
  ok: true;
  pricing: CreditPricingSettings;
}> {
  return requestJson(user, '/api/super-admin/credit-pricing');
}

export function saveCreditPricing(
  user: User,
  payload: {
    salesAgent: AgentCreditPricingRule;
    assistant: AgentCreditPricingRule;
    lowBalanceWarningThreshold: number;
    reason?: string;
  }
): Promise<{ ok: true; pricing: CreditPricingSettings; storage: string }> {
  return requestJson(user, '/api/super-admin/credit-pricing', {
    method: 'PUT',
    body: payload,
  });
}

export async function downloadCreditsLedgerCsv(
  user: User,
  filters: { type?: string; search?: string; from?: string; to?: string }
): Promise<void> {
  const qs = new URLSearchParams();
  if (filters.type && filters.type !== 'all') qs.set('type', filters.type);
  if (filters.search) qs.set('search', filters.search);
  if (filters.from) qs.set('from', filters.from);
  if (filters.to) qs.set('to', filters.to);
  const headers = await getBearerHeaders(user);
  const res = await fetch(`/api/super-admin/credits/export-csv?${qs.toString()}`, {
    method: 'GET',
    headers,
    cache: 'no-store',
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data?.error || 'CSV রিপোর্ট ডাউনলোড করা যায়নি।');
  }
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = /filename="([^"]+)"/i.exec(disposition);
  const filename = match ? match[1] : `salespilot-credit-ledger-${new Date().toISOString().slice(0, 10)}.csv`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function fetchSuperAdminPayments(user: User): Promise<{
  ok: true;
  usingAdminSdk: boolean;
  payments: SuperAdminPaymentRow[];
  revenue: VerifiedRevenueSummary;
}> {
  return requestJson(user, '/api/super-admin/payments');
}

export function reverifyPaymentServer(
  user: User,
  paymentId: string,
  tenantId: string
): Promise<{ ok: boolean; status: string; message?: string }> {
  return requestJson(user, `/api/super-admin/payments/${encodeURIComponent(paymentId)}/verify`, {
    method: 'POST',
    body: { tenantId },
  });
}

export function addPaymentCorrectionNote(
  user: User,
  paymentId: string,
  tenantId: string,
  reason: string
): Promise<{ ok: true; log: AuditLogEntry }> {
  return requestJson(user, `/api/super-admin/payments/${encodeURIComponent(paymentId)}/note`, {
    method: 'POST',
    body: { tenantId, reason },
  });
}

export function fetchSuperAdminPackages(user: User): Promise<{
  ok: true;
  packages: CreditPackageItem[];
}> {
  return requestJson(user, '/api/super-admin/packages');
}

export function saveSuperAdminPackages(
  user: User,
  packages: CreditPackageItem[],
  reason: string
): Promise<{ ok: true; packages: CreditPackageItem[]; storage: string }> {
  return requestJson(user, '/api/super-admin/packages', {
    method: 'PUT',
    body: { packages, reason },
  });
}

export function fetchSuperAdminSettings(user: User): Promise<{
  ok: true;
  settings: PlatformSystemSettings;
  adminSdkConfigured: boolean;
}> {
  return requestJson(user, '/api/super-admin/settings');
}

export function saveSuperAdminSettings(
  user: User,
  settings: Partial<PlatformSystemSettings> & { reason: string }
): Promise<{ ok: true; settings: PlatformSystemSettings; storage: string }> {
  return requestJson(user, '/api/super-admin/settings', {
    method: 'PUT',
    body: settings,
  });
}

export function fetchSuperAdminAuditLogs(
  user: User,
  filters?: { action?: string; targetType?: string; search?: string }
): Promise<{ ok: true; logs: AuditLogEntry[]; source: string }> {
  const qs = new URLSearchParams();
  if (filters?.action && filters.action !== 'all') qs.set('action', filters.action);
  if (filters?.targetType && filters.targetType !== 'all') qs.set('targetType', filters.targetType);
  if (filters?.search) qs.set('search', filters.search);
  const queryStr = qs.toString();
  return requestJson(user, queryStr ? `/api/super-admin/audit-logs?${queryStr}` : '/api/super-admin/audit-logs');
}

export function fetchSuperAdminRoster(user: User): Promise<SuperAdminRosterPayload> {
  return requestJson(user, '/api/super-admin/admins');
}

export type AIProviderId = 'openai' | 'groq' | 'gemini';

export interface AIProviderSettingsStatus {
  activeProvider: AIProviderId;
  fallbackEnabled: boolean;
  fallbackProvider: AIProviderId | 'none';
  openaiModel: string;
  groqModel: string;
  geminiModel: string;
  maxOutputTokens: number;
  temperature: number | null;
  timeoutMs: number;
  maxRetries: number;
  openaiKeyConfigured: boolean;
  groqKeyConfigured: boolean;
  geminiKeyConfigured: boolean;
  updatedAt: string;
  updatedBy: string;
}

export interface AIUsageRecordRow {
  usageId: string;
  tenantId: string;
  conversationId: string;
  requestId: string;
  provider: AIProviderId;
  model: string;
  purpose: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number | null;
  creditsCharged?: number | null;
  billingTxId?: string;
  latencyMs: number;
  ok: boolean;
  errorCode: string;
  errorMessage?: string;
  fallbackUsed: boolean;
  createdAt: string;
}

export interface TenantAIUsageBreakdownRow {
  tenantId: string;
  salesRequests: number;
  salesTokens: number;
  assistantRequests: number;
  assistantTokens: number;
  failedRequests: number;
  totalTokens: number;
  estimatedCostUsd: number;
}

export interface AIUsageAnalyticsPayload {
  ok: true;
  source: 'firestore' | 'local_fallback' | 'mixed';
  totals: {
    requests: number;
    successfulRequests: number;
    failedRequests: number;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
    openaiRequests: number;
    groqRequests: number;
    geminiRequests: number;
    assistantRequests?: number;
    assistantTokens?: number;
  };
  byTenant?: TenantAIUsageBreakdownRow[];
  errorLogs?: AIUsageRecordRow[];
  records: AIUsageRecordRow[];
}

export interface AdminSupportRequestTicket {
  ticketId: string;
  tenantId: string;
  businessName: string;
  userEmail: string;
  type: 'human_support' | 'plan_upgrade';
  subject: string;
  details: string;
  desiredPackageId?: string;
  urgency: 'normal' | 'high';
  status: 'open' | 'in_progress' | 'resolved';
  adminNote?: string;
  handledBy?: string;
  createdAt: string;
  updatedAt: string;
}

export function fetchSuperAdminAISettings(user: User): Promise<{
  ok: true;
  settings: AIProviderSettingsStatus;
  adminSdkConfigured: boolean;
}> {
  return requestJson(user, '/api/super-admin/ai-settings');
}

export function saveSuperAdminAISettings(
  user: User,
  payload: {
    activeProvider: AIProviderId;
    fallbackEnabled: boolean;
    fallbackProvider: AIProviderId | 'none';
    openaiModel: string;
    groqModel: string;
    geminiModel: string;
    maxOutputTokens: number;
    temperature: number | null;
    timeoutMs: number;
    maxRetries: number;
    reason: string;
  }
): Promise<{ ok: true; settings: AIProviderSettingsStatus; storage: string }> {
  return requestJson(user, '/api/super-admin/ai-settings', {
    method: 'PUT',
    body: payload,
  });
}

export function fetchSuperAdminAIUsage(
  user: User,
  tenantId?: string
): Promise<AIUsageAnalyticsPayload> {
  const path = tenantId
    ? `/api/super-admin/ai-usage?tenantId=${encodeURIComponent(tenantId)}`
    : '/api/super-admin/ai-usage';
  return requestJson(user, path);
}

export function fetchSuperAdminSupportRequests(
  user: User,
  filters?: { status?: string; tenantId?: string }
): Promise<{ ok: true; tickets: AdminSupportRequestTicket[]; source: string }> {
  const qs = new URLSearchParams();
  if (filters?.status && filters.status !== 'all') qs.set('status', filters.status);
  if (filters?.tenantId) qs.set('tenantId', filters.tenantId);
  const queryStr = qs.toString();
  return requestJson(
    user,
    queryStr ? `/api/super-admin/support-requests?${queryStr}` : '/api/super-admin/support-requests'
  );
}

export function updateSuperAdminSupportRequestStatus(
  user: User,
  ticketId: string,
  payload: {
    tenantId?: string;
    status: 'open' | 'in_progress' | 'resolved';
    adminNote?: string;
  }
): Promise<{ ok: true; ticket: AdminSupportRequestTicket }> {
  return requestJson(
    user,
    `/api/super-admin/support-requests/${encodeURIComponent(ticketId)}/status`,
    {
      method: 'POST',
      body: payload,
    }
  );
}

export type PlatformCredentialKey =
  | 'OPENAI_API_KEY'
  | 'GROQ_API_KEY'
  | 'GEMINI_API_KEY'
  | 'META_APP_ID'
  | 'META_APP_SECRET'
  | 'META_VERIFY_TOKEN'
  | 'META_OAUTH_STATE_SECRET'
  | 'META_GRAPH_API_VERSION'
  | 'META_REDIRECT_URI'
  | 'UDDOKTAPAY_API_KEY'
  | 'UDDOKTAPAY_BASE_URL'
  | 'UDDOKTAPAY_WEBHOOK_SECRET'
  | 'BKASH_APP_KEY'
  | 'BKASH_APP_SECRET'
  | 'BKASH_USERNAME'
  | 'BKASH_PASSWORD'
  | 'BKASH_BASE_URL';

export interface SafeCredentialFieldStatus {
  key: PlatformCredentialKey;
  group: 'ai' | 'meta' | 'uddoktapay' | 'bkash';
  label: string;
  labelBn: string;
  isSecret: boolean;
  configured: boolean;
  source: 'admin_vault' | 'env' | 'default' | 'none';
  maskedHint: string;
  publicValue: string;
  updatedAt: string;
  updatedBy: string;
}

export interface PlatformCredentialsReadiness {
  ai: AIProviderSettingsStatus;
  meta: {
    configured: boolean;
    encryptionReady: boolean;
    readyToConnect: boolean;
    graphApiVersion: string;
    redirectUri: string;
    missingEnvVars: string[];
  };
  webhook: {
    openaiConfigured: boolean;
    groqConfigured?: boolean;
    geminiConfigured: boolean;
    metaVerifyTokenConfigured: boolean;
    metaAppSecretConfigured: boolean;
    webhookPath: string;
    webhookUrl: string;
  };
  payments: {
    uddoktapay: {
      configured: boolean;
      mode: 'sandbox' | 'live' | 'unconfigured';
      missingEnvVars: string[];
    };
    bkash: {
      configured: boolean;
      mode: 'sandbox' | 'live' | 'unconfigured';
      missingEnvVars: string[];
    };
  };
}

export interface PlatformCredentialsPayload {
  ok: true;
  usingEnvEncryptionKey: boolean;
  fields: SafeCredentialFieldStatus[];
  readiness: PlatformCredentialsReadiness;
}

export function fetchSuperAdminApiCredentials(user: User): Promise<PlatformCredentialsPayload> {
  return requestJson(user, '/api/super-admin/api-credentials');
}

export function saveSuperAdminApiCredentials(
  user: User,
  payload: {
    values?: Partial<Record<PlatformCredentialKey, string>>;
    clearKeys?: PlatformCredentialKey[];
    reason?: string;
  }
): Promise<
  PlatformCredentialsPayload & {
    updatedKeys: PlatformCredentialKey[];
    clearedKeys: PlatformCredentialKey[];
    storage: string;
  }
> {
  return requestJson(user, '/api/super-admin/api-credentials', {
    method: 'PUT',
    body: payload,
  });
}

export interface LiveBackendServiceStatus {
  id: 'groq' | 'openai' | 'gemini' | 'meta' | 'uddoktapay' | 'bkash' | 'firebase';
  label: string;
  labelBn: string;
  category: 'ai' | 'meta' | 'payment' | 'core';
  status: 'connected' | 'partial' | 'error' | 'unconfigured';
  configured: boolean;
  active: boolean;
  latencyMs: number;
  message: string;
  meta: string;
}

export interface LiveBackendStatusPayload {
  ok: true;
  checkedAt: string;
  services: LiveBackendServiceStatus[];
}

export function fetchSuperAdminLiveBackendStatus(user: User): Promise<LiveBackendStatusPayload> {
  return requestJson(user, '/api/super-admin/api-credentials/live-status');
}

export function testSuperAdminApiCredential(
  user: User,
  target: 'groq' | 'openai' | 'gemini' | 'meta' | 'uddoktapay' | 'bkash'
): Promise<{ ok: boolean; target: string; latencyMs?: number; message: string }> {
  return requestJson(user, '/api/super-admin/api-credentials/test', {
    method: 'POST',
    body: { target },
  });
}

export interface SalesAgentControlConfig {
  salesAgentEnabled: boolean;
  agentName: string;
  personalityStyle: 'consultative' | 'warm_friendly' | 'executive_formal' | 'concise_direct';
  businessInfo: string;
  knowledgeSources: string[];
  salesInstructions: string;
  supportedLanguages: Array<'bn' | 'en' | 'banglish'>;
  leadQualificationRules: {
    requireConsent: boolean;
    highIntentKeywords: string[];
    minBudgetForHighIntent: number;
    autoQualifyWithPhoneAndProduct: boolean;
  };
  followUpSettings: {
    enabled: boolean;
    delayMinutes: number;
    maxAttempts: number;
    cooldownHours: number;
    defaultMessageBn: string;
    defaultMessageEn: string;
  };
  humanHandoffSettings: {
    enabled: boolean;
    pauseMinutes: number;
    escalationKeywords: string[];
    autoEscalateOnDispute: boolean;
  };
  updatedAt: string;
  updatedBy: string;
}

export function fetchSuperAdminSalesConfig(user: User): Promise<{
  ok: true;
  config: SalesAgentControlConfig;
  adminSdkConfigured: boolean;
}> {
  return requestJson(user, '/api/super-admin/sales-config');
}

export function saveSuperAdminSalesConfig(
  user: User,
  config: Partial<SalesAgentControlConfig> & { reason?: string }
): Promise<{ ok: true; config: SalesAgentControlConfig; storage: string }> {
  return requestJson(user, '/api/super-admin/sales-config', {
    method: 'PUT',
    body: config,
  });
}
