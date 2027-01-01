import type { User } from 'firebase/auth';
import { fetchWithFirebaseAuth } from '../lib/authedFetch';

export type LeadStatus =
  | 'New'
  | 'Contacted'
  | 'Interested'
  | 'Qualified'
  | 'Converted'
  | 'Lost';

export const LEAD_STATUSES: LeadStatus[] = [
  'New',
  'Contacted',
  'Interested',
  'Qualified',
  'Converted',
  'Lost',
];

export type LeadPriority = 'low' | 'medium' | 'high';
export type LeadSource = 'messenger' | 'whatsapp' | 'instagram' | 'web_chat' | 'manual';
export type FollowUpChannel = 'messenger' | 'whatsapp' | 'instagram' | 'email' | 'manual';
export type FollowUpStatus =
  | 'scheduled'
  | 'sent'
  | 'cancelled'
  | 'skipped_opted_out'
  | 'failed';

export interface SalesLeadRecord {
  leadId: string;
  tenantId: string;
  ownerId: string;
  customerName: string;
  phone: string;
  email: string;
  interestedProducts: string[];
  budget: number | null;
  requirements: string;
  source: LeadSource;
  conversationId: string;
  conversationSummary: string;
  status: LeadStatus;
  consentGiven: boolean;
  consentAt: string;
  intentScore: number;
  priority: LeadPriority;
  objectionTags: string[];
  optedOut: boolean;
  optedOutAt: string;
  followUpStatus: 'none' | 'scheduled' | 'sent' | 'completed' | 'opted_out';
  nextFollowUpAt: string | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface FollowUpRecord {
  followUpId: string;
  tenantId: string;
  ownerId: string;
  leadId: string;
  conversationId: string;
  customerName: string;
  channel: FollowUpChannel;
  scheduledAt: string;
  status: FollowUpStatus;
  attemptNumber: number;
  messageTemplate: string;
  optOutReason: string;
  createdAt: string;
  updatedAt: string;
}

export interface RealSalesAnalytics {
  totalConversations: number;
  totalOrders: number;
  totalLeads: number;
  qualifiedLeads: number;
  convertedLeads: number;
  highIntentLeads: number;
  optedOutLeads: number;
  conversionRate: number;
  leadStatusBreakdown: Record<LeadStatus, number>;
  mostRequestedProducts: Array<{ productName: string; productId: string; count: number }>;
  customerObjections: Array<{ objectionType: string; count: number }>;
  followUps: {
    scheduled: number;
    sent: number;
    cancelled: number;
    skippedOptedOut: number;
    failed: number;
  };
  agentPerformance: {
    aiMessagesCount: number;
    humanHandoffCount: number;
    leadCaptureRate: number;
    avgIntentScore: number;
    qualificationRate: number;
  };
  dataSource: 'firestore' | 'local_fallback' | 'mixed';
  generatedAt: string;
}

async function authedJson<T>(
  user: User,
  url: string,
  options?: { method?: string; body?: unknown }
): Promise<T> {
  const resp = await fetchWithFirebaseAuth(
    url,
    {
      method: options?.method || 'GET',
      headers: options?.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
    },
    { user }
  );
  const data = (await resp.json().catch(() => ({}))) as { error?: string } & T;
  if (!resp.ok) {
    throw new Error(data.error || `Request failed (${resp.status})`);
  }
  return data;
}

export function fetchSalesLeads(user: User): Promise<{ ok: true; leads: SalesLeadRecord[] }> {
  return authedJson(user, '/api/sales/leads');
}

export function createSalesLead(
  user: User,
  payload: {
    customerName: string;
    phone?: string;
    email?: string;
    interestedProducts?: string[];
    budget?: number | null;
    requirements?: string;
    source?: LeadSource;
    conversationSummary?: string;
    status?: LeadStatus;
    consentGiven: boolean;
    notes?: string;
  }
): Promise<{ ok: true; lead: SalesLeadRecord; deduplicated: boolean }> {
  return authedJson(user, '/api/sales/leads', { method: 'POST', body: payload });
}

export function updateSalesLead(
  user: User,
  leadId: string,
  patch: Partial<{
    customerName: string;
    phone: string;
    email: string;
    interestedProducts: string[];
    budget: number | null;
    requirements: string;
    conversationSummary: string;
    status: LeadStatus;
    notes: string;
  }>
): Promise<{ ok: true; lead: SalesLeadRecord }> {
  return authedJson(user, `/api/sales/leads/${encodeURIComponent(leadId)}`, {
    method: 'PATCH',
    body: patch,
  });
}

export function deleteSalesLead(user: User, leadId: string): Promise<{ ok: true }> {
  return authedJson(user, `/api/sales/leads/${encodeURIComponent(leadId)}`, {
    method: 'DELETE',
  });
}

export function optOutSalesLead(
  user: User,
  leadId: string,
  reason?: string
): Promise<{ ok: boolean; cancelledFollowUps: number; updatedLeads: number }> {
  return authedJson(user, `/api/sales/leads/${encodeURIComponent(leadId)}/opt-out`, {
    method: 'POST',
    body: { reason: reason || 'merchant_marked_opt_out' },
  });
}

export function fetchFollowUps(user: User): Promise<{ ok: true; followUps: FollowUpRecord[] }> {
  return authedJson(user, '/api/sales/follow-ups');
}

export function scheduleSalesFollowUp(
  user: User,
  payload: {
    leadId: string;
    channel: FollowUpChannel;
    delayMinutes?: number;
    messageTemplate?: string;
    language?: 'bn' | 'en' | 'banglish';
  }
): Promise<{ ok: true; followUp: FollowUpRecord }> {
  return authedJson(user, '/api/sales/follow-ups', { method: 'POST', body: payload });
}

export function cancelSalesFollowUp(
  user: User,
  followUpId: string
): Promise<{ ok: true; followUp: FollowUpRecord }> {
  return authedJson(user, `/api/sales/follow-ups/${encodeURIComponent(followUpId)}/cancel`, {
    method: 'POST',
    body: { reason: 'cancelled_by_merchant' },
  });
}

export function fetchRealSalesAnalytics(
  user: User
): Promise<{ ok: true; analytics: RealSalesAnalytics }> {
  return authedJson(user, '/api/sales/analytics');
}

export type CustomerSegment =
  | 'vip_repeat'
  | 'high_intent'
  | 'at_risk_abandoned'
  | 'price_sensitive'
  | 'new_prospect';

export interface CustomerCrmInsight {
  customerKey: string;
  customerName: string;
  phone: string;
  email: string;
  platform: string;
  leadStatus: LeadStatus | 'Customer';
  intentScore: number;
  orderCount: number;
  lifetimeValueBdt: number;
  isRepeatCustomer: boolean;
  segment: CustomerSegment;
  interestedProducts: string[];
  lastActivityAt: string;
  optedOut: boolean;
}

export interface SocialCommerceIntelligence {
  totalRevenueBdt: number;
  averageOrderValueBdt: number;
  totalOrders: number;
  cancelledOrdersCount: number;
  repeatCustomersCount: number;
  abandonedCheckoutCount: number;
  active24hWindows: number;
  expired24hWindows: number;
  bestSellingProducts: Array<{ productName: string; unitsSold: number; revenueBdt: number }>;
  platformSales: Array<{ platform: string; orders: number; revenueBdt: number }>;
  customerAcquisitionTrend: Array<{ date: string; label: string; leads: number; orders: number }>;
  segmentCounts: Record<CustomerSegment, number>;
  customerProfiles: CustomerCrmInsight[];
  abandonedCheckoutLeads: Array<{
    leadId: string;
    customerName: string;
    phone: string;
    source: LeadSource;
    intentScore: number;
    budget: number | null;
    interestedProducts: string[];
    optedOut: boolean;
    updatedAt: string;
  }>;
  generatedAt: string;
}

export interface ChannelMandatoryChecks {
  oauthAuthorized: boolean;
  tokenValid: boolean;
  webhookVerified: boolean;
  webhookSubscribed: boolean;
  messagingPermissionAvailable: boolean;
  salesAgentActive: boolean;
}

export interface ChannelIntegrationReadiness {
  platform: 'facebook_messenger' | 'instagram_business';
  configured: boolean;
  webhookVerifyConfigured: boolean;
  readyForOAuth: boolean;
  connectedAccountsCount?: number;
  status: 'unconfigured' | 'ready_for_oauth' | 'action_required' | 'connected';
  graphApiVersion: string;
  redirectUri: string;
  webhookPath: string;
  requiredPermissions: string[];
  missingEnvVars: string[];
  blockers?: string[];
  appReviewRequirements: string[];
  checks?: ChannelMandatoryChecks;
  lastCheckedAt?: string;
}

export function fetchSocialCommerceIntelligence(
  user: User
): Promise<{ ok: true; intelligence: SocialCommerceIntelligence }> {
  return authedJson(user, '/api/sales/intelligence');
}

export function fetchMetaChannelsStatus(user: User): Promise<{
  ok: true;
  messenger: ChannelIntegrationReadiness;
  instagram: ChannelIntegrationReadiness;
}> {
  return authedJson(user, '/api/meta/channels-status');
}
