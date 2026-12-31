import type {
  AIAgentConfig,
  ConnectedChannel,
  KnowledgeBaseData,
  TenantProfile,
} from '../types/saas';

export interface PendingOnboardingProfile {
  ownerName?: string;
  businessName?: string;
  phone?: string;
}

export function createFreshTenantProfile(
  uid: string,
  email: string,
  onboarding?: PendingOnboardingProfile
): TenantProfile {
  const ownerName =
    onboarding?.ownerName?.trim() || email.split('@')[0] || 'Business Owner';
  const businessName =
    onboarding?.businessName?.trim() || `${ownerName} Store`;
  return {
    tenantId: uid,
    ownerId: uid,
    ownerName,
    businessName,
    email,
    phone: onboarding?.phone?.trim() || '',
    planId: 'starter',
    availableCredits: 0,
    balanceBdt: 50,
    totalCreditsUsed: 0,
    currency: 'BDT',
    createdAt: new Date().toISOString().slice(0, 10),
  };
}

export function createFreshChannels(uid: string): ConnectedChannel[] {
  return [
    {
      id: 'ch_fb_default',
      tenantId: uid,
      platform: 'facebook',
      name: 'Facebook Page',
      handle: 'কানেক্ট করা নেই',
      connected: false,
      aiEnabled: false,
      inboxReplyEnabled: false,
      commentReplyEnabled: false,
      commentReplyLocked: true,
      statusNote: 'আপনার Facebook পেজ সংযুক্ত করুন',
    },
    {
      id: 'ch_ig_default',
      tenantId: uid,
      platform: 'instagram',
      name: 'Instagram',
      handle: 'কানেক্ট করা নেই',
      connected: false,
      aiEnabled: false,
      inboxReplyEnabled: false,
      commentReplyEnabled: false,
      statusNote: 'কানেক্ট করা নেই',
    },
    {
      id: 'ch_wa_default',
      tenantId: uid,
      platform: 'whatsapp',
      name: 'WhatsApp',
      handle: 'কানেক্ট করা নেই',
      connected: false,
      aiEnabled: false,
      inboxReplyEnabled: false,
      commentReplyEnabled: false,
      statusNote: 'কানেক্ট করা নেই',
    },
  ];
}

export function createFreshAIConfig(uid: string): AIAgentConfig {
  return {
    tenantId: uid,
    enabled: false,
    scheduleMode: 'always',
    scheduleRange: 'সকাল ৯:০০ – রাত ১১:৩০',
    language: 'bn_en_banglish',
    tone: 'friendly',
    welcomeMessage:
      'আসসালামু আলাইকুম! আমাদের পেজে স্বাগতম। আজকে কোন পণ্য সম্পর্কে জানতে চান?',
    businessSummary: '',
    autoCollectOrder: true,
    askPhoneFirst: true,
    askAddressConfirmation: true,
    humanTakeoverEnabled: true,
    takeoverKeywords: 'রিটার্ন, অভিযোগ, ম্যানেজার, urgent, complaint',
    autoReplyDelaySec: 2,
    replyToComments: false,
    followUpEnabled: true,
    followUpMinutes: 5,
  };
}

export function createFreshKnowledgeBase(uid: string): KnowledgeBaseData {
  return {
    tenantId: uid,
    businessInfo: '',
    returnPolicy: '',
    deliveryPolicy: '',
    paymentMethods: 'ক্যাশ অন ডেলিভারি (COD)',
    faqs: [],
  };
}

export const EMPTY_DAILY_ANALYTICS = [
  { day: 'শনি', conversations: 0, aiReplies: 0, orders: 0 },
  { day: 'রবি', conversations: 0, aiReplies: 0, orders: 0 },
  { day: 'সোম', conversations: 0, aiReplies: 0, orders: 0 },
  { day: 'মঙ্গল', conversations: 0, aiReplies: 0, orders: 0 },
  { day: 'বুধ', conversations: 0, aiReplies: 0, orders: 0 },
  { day: 'বৃহঃ', conversations: 0, aiReplies: 0, orders: 0 },
  { day: 'শুক্র', conversations: 0, aiReplies: 0, orders: 0 },
];
