export type AppLanguage = 'bn' | 'en';

export type RoutePath =
  | '/'
  | '/login'
  | '/register'
  | '/forgot-password'
  | '/dashboard'
  | '/dashboard/pages'
  | '/dashboard/ai-agent'
  | '/dashboard/products'
  | '/dashboard/knowledge-base'
  | '/dashboard/conversations'
  | '/dashboard/orders'
  | '/dashboard/leads'
  | '/dashboard/billing'
  | '/dashboard/analytics'
  | '/dashboard/comment-automation'
  | '/dashboard/settings'
  | '/dashboard/settings/courier'
  | '/dashboard/admin'
  | '/super-admin'
  | '/super-admin/dashboard'
  | '/super-admin/clients'
  | '/super-admin/pages'
  | '/super-admin/credits'
  | '/super-admin/payments'
  | '/super-admin/revenue'
  | '/super-admin/packages'
  | '/super-admin/settings'
  | '/super-admin/audit-logs';

export type ChannelType = 'facebook' | 'instagram' | 'whatsapp' | 'website' | 'phone';

export type AdminRole = 'super_admin' | 'admin' | 'support_admin';

export interface TenantProfile {
  tenantId: string;
  ownerId: string;
  ownerName: string;
  businessName: string;
  email: string;
  phone: string;
  planId: 'starter' | 'growth' | 'business';
  subscriptionPlanId?: string;
  subscriptionPlanName?: string;
  subscriptionStatus?: 'active' | 'pending' | 'expired' | 'cancelled' | 'suspended';
  subscriptionBillingCycle?: 'monthly' | 'yearly';
  subscriptionExpiresAt?: string;
  maxFacebookPages?: number;
  aiMonthlyLimit?: number;
  availableCredits: number;
  balanceBdt: number;
  totalCreditsUsed: number;
  unlimitedAI?: boolean;
  unlimitedAIUntil?: string;
  currency: 'BDT';
  status?: 'active' | 'suspended' | 'deleted';
  permanentlyDeleted?: boolean;
  createdAt: string;
}

export interface ConnectedChannel {
  id: string;
  tenantId: string;
  platform: 'facebook' | 'instagram' | 'whatsapp';
  name: string;
  handle: string;
  followersCount?: number;
  connected: boolean;
  aiEnabled: boolean;
  inboxReplyEnabled: boolean;
  commentReplyEnabled: boolean;
  commentReplyLocked?: boolean;
  statusNote: string;
  lastSyncedAt?: string;
}

export type OrderStatus =
  | 'Pending'
  | 'Confirmed'
  | 'Processing'
  | 'Shipped'
  | 'Delivered'
  | 'Cancelled';

export interface OrderRecord {
  id: string;
  tenantId: string;
  orderNumber: string;
  customerName: string;
  phone: string;
  address: string;
  productSummary: string;
  quantity: number;
  deliveryCharge: number;
  totalAmount: number;
  status: OrderStatus;
  channel: ChannelType;
  dateLabel: string;
  createdAt: string;
  edited?: boolean;
  source?: 'manual' | 'messenger_ai';
  conversationId?: string;
  pageId?: string;
  deliveryArea?: 'inside_dhaka' | 'outside_dhaka';
  subtotal?: number;
  paymentMethod?: 'cod' | 'bkash' | 'nagad' | 'bank_transfer' | 'other';
  customerNote?: string;
  items?: Array<{
    productId: string;
    productName: string;
    sku?: string;
    unitPrice: number;
    quantity: number;
    lineTotal: number;
  }>;
  courierProvider?: string;
  courierBookingStatus?: 'not_booked' | 'pending' | 'booked' | 'failed' | 'cancelled';
  courierConsignmentId?: string;
  courierTrackingCode?: string;
  courierTrackingUrl?: string;
  courierBookedAt?: string;
  courierResponseReference?: string;
  courierDeliveryStatus?: string;
  courierLastTrackingAt?: string;
  courierLastError?: string;
}

export interface ChatMessage {
  id: string;
  sender: 'customer' | 'ai' | 'agent';
  text: string;
  timestamp: string;
}

export interface ConversationThread {
  id: string;
  tenantId: string;
  customerName: string;
  avatarInitials: string;
  avatarColor: string;
  phone: string;
  address: string;
  channel: ChannelType;
  pageName: string;
  lastMessage: string;
  timeLabel: string;
  unreadCount: number;
  category: 'messages' | 'pending' | 'tickets' | 'comments';
  aiMode: 'active' | 'human_takeover' | 'paused';
  totalOrdersCount: number;
  totalSpentBdt: number;
  messages: ChatMessage[];
}

export interface ProductItem {
  id: string;
  tenantId: string;
  name: string;
  sku: string;
  category: string;
  description: string;
  regularPrice: number;
  discountPrice?: number;
  deliveryChargeInside: number;
  deliveryChargeOutside: number;
  stockStatus: 'in_stock' | 'low_stock' | 'out_of_stock';
  stockQty: number;
  imageUrl?: string;
  accentTone: string;
  updatedAt: string;
}

export interface KnowledgeBaseData {
  tenantId: string;
  businessInfo: string;
  returnPolicy: string;
  deliveryPolicy: string;
  paymentMethods: string;
  faqs: Array<{ id: string; question: string; answer: string }>;
}

export interface AIAgentConfig {
  tenantId: string;
  enabled: boolean;
  scheduleMode: 'always' | 'custom';
  scheduleRange: string;
  language: 'bn_en_banglish' | 'bn_only' | 'en_only';
  tone: 'friendly' | 'professional' | 'sales_focused';
  welcomeMessage: string;
  businessSummary: string;
  autoCollectOrder: boolean;
  askPhoneFirst: boolean;
  askAddressConfirmation: boolean;
  humanTakeoverEnabled: boolean;
  takeoverKeywords: string;
  autoReplyDelaySec: number;
  replyToComments: boolean;
  followUpEnabled: boolean;
  followUpMinutes: number;
}

export interface TrainingChatItem {
  id: string;
  sender: 'merchant' | 'ai';
  text: string;
  timestamp: string;
}

export interface CreditTransaction {
  id: string;
  tenantId: string;
  type: 'purchase' | 'usage' | 'bonus';
  description: string;
  creditsDelta: number;
  amountBdt?: number;
  method?: string;
  date: string;
  status: 'completed' | 'pending';
}

export interface PricingPlan {
  id: 'starter' | 'growth' | 'business';
  name: string;
  subtitle: string;
  priceBdt: number;
  periodLabel: string;
  creditsIncluded: number;
  pagesLimit: string;
  popular?: boolean;
  features: string[];
}

export interface CreditPackage {
  id: string;
  credits: number;
  priceBdt: number;
  bonusCredits?: number;
  perCreditText: string;
  popular?: boolean;
}

export interface AdminRecord {
  uid: string;
  email: string;
  label: string;
  role?: AdminRole;
  addedBy: string;
  createdAt: string;
}

