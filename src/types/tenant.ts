export type TenantSubscriptionPlan = 'starter' | 'growth' | 'business';

export type TenantStatus = 'active' | 'suspended';

export interface TenantDocument {
  tenantId: string;
  ownerId: string;
  ownerName: string;
  businessName: string;
  email: string;
  phone: string;
  planId: TenantSubscriptionPlan;
  subscriptionPlan: TenantSubscriptionPlan;
  availableCredits: number;
  balanceBdt: number;
  totalCreditsUsed: number;
  currency: 'BDT';
  status: TenantStatus;
  createdAt: string;
  updatedAt: string;
}

export interface TenantGeneralSettings {
  tenantId: string;
  ownerId: string;
  businessName: string;
  businessDescription: string;
  phone: string;
  email: string;
  address: string;
  updatedAt: string;
}

export interface TenantOverviewStats {
  tenantId: string;
  ownerId: string;
  totalPages: number;
  totalConversations: number;
  totalOrders: number;
  availableCredits: number;
  updatedAt: string;
}
