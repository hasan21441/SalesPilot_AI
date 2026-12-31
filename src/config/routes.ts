import type { AppLanguage, RoutePath } from '../types/saas';

export interface RouteDefinition {
  path: RoutePath;
  labelBn: string;
  labelEn: string;
  titleBn: string;
  titleEn: string;
  group: 'public' | 'auth' | 'dashboard' | 'admin';
  aliases?: string[];
}

export const APP_ROUTES: RouteDefinition[] = [
  {
    path: '/',
    labelBn: 'হোম পেজ',
    labelEn: 'Home Page',
    titleBn: 'SalesPilot AI — আপনার ফেসবুক পেজের ২৪/৭ AI সেলসম্যান',
    titleEn: 'SalesPilot AI — 24/7 AI Sales Agent for Facebook Pages',
    group: 'public',
    aliases: ['/home'],
  },
  {
    path: '/login',
    labelBn: 'লগইন',
    labelEn: 'Login',
    titleBn: 'লগইন — SalesPilot AI',
    titleEn: 'Login — SalesPilot AI',
    group: 'auth',
    aliases: ['/signin'],
  },
  {
    path: '/register',
    labelBn: 'রেজিস্ট্রেশন',
    labelEn: 'Register',
    titleBn: 'নতুন অ্যাকাউন্ট — SalesPilot AI',
    titleEn: 'Create Account — SalesPilot AI',
    group: 'auth',
    aliases: ['/signup'],
  },
  {
    path: '/forgot-password',
    labelBn: 'পাসওয়ার্ড রিসেট',
    labelEn: 'Forgot Password',
    titleBn: 'পাসওয়ার্ড রিসেট — SalesPilot AI',
    titleEn: 'Reset Password — SalesPilot AI',
    group: 'auth',
    aliases: ['/reset-password'],
  },
  {
    path: '/dashboard',
    labelBn: 'ড্যাশবোর্ড',
    labelEn: 'Dashboard Overview',
    titleBn: 'ড্যাশবোর্ড — SalesPilot AI',
    titleEn: 'Dashboard — SalesPilot AI',
    group: 'dashboard',
    aliases: ['/overview'],
  },
  {
    path: '/dashboard/conversations',
    labelBn: 'ইনবক্স',
    labelEn: 'Conversations Inbox',
    titleBn: 'ইনবক্স — SalesPilot AI',
    titleEn: 'Inbox — SalesPilot AI',
    group: 'dashboard',
    aliases: ['/inbox', '/conversations'],
  },
  {
    path: '/dashboard/orders',
    labelBn: 'অর্ডার',
    labelEn: 'Orders',
    titleBn: 'অর্ডার — SalesPilot AI',
    titleEn: 'Orders — SalesPilot AI',
    group: 'dashboard',
    aliases: ['/orders'],
  },
  {
    path: '/dashboard/products',
    labelBn: 'প্রোডাক্ট ও নলেজ',
    labelEn: 'Products & Knowledge',
    titleBn: 'প্রোডাক্ট ও নলেজ — SalesPilot AI',
    titleEn: 'Products & Knowledge — SalesPilot AI',
    group: 'dashboard',
    aliases: ['/products', '/knowledge'],
  },
  {
    path: '/dashboard/knowledge-base',
    labelBn: 'নলেজ বেস ও AI',
    labelEn: 'Knowledge Base & AI',
    titleBn: 'নলেজ বেস ও AI — SalesPilot AI',
    titleEn: 'Knowledge Base & AI — SalesPilot AI',
    group: 'dashboard',
    aliases: ['/knowledge-base', '/kb'],
  },
  {
    path: '/dashboard/pages',
    labelBn: 'Facebook পেজ',
    labelEn: 'Connected Pages',
    titleBn: 'Facebook পেজ — SalesPilot AI',
    titleEn: 'Connected Pages — SalesPilot AI',
    group: 'dashboard',
    aliases: ['/pages', '/channels'],
  },
  {
    path: '/dashboard/ai-agent',
    labelBn: 'AI সেটআপ',
    labelEn: 'AI Agent Setup',
    titleBn: 'AI সেটআপ — SalesPilot AI',
    titleEn: 'AI Agent Setup — SalesPilot AI',
    group: 'dashboard',
    aliases: ['/ai-agent', '/ai-setup'],
  },
  {
    path: '/dashboard/billing',
    labelBn: 'ক্রেডিট ও বিলিং',
    labelEn: 'Credits & Billing',
    titleBn: 'ক্রেডিট ও বিলিং — SalesPilot AI',
    titleEn: 'Credits & Billing — SalesPilot AI',
    group: 'dashboard',
    aliases: ['/billing', '/credits'],
  },
  {
    path: '/dashboard/analytics',
    labelBn: 'অ্যানালিটিক্স',
    labelEn: 'Analytics',
    titleBn: 'অ্যানালিটিক্স — SalesPilot AI',
    titleEn: 'Analytics — SalesPilot AI',
    group: 'dashboard',
    aliases: ['/analytics'],
  },
  {
    path: '/dashboard/comment-automation',
    labelBn: 'কমেন্ট অটোমেশন',
    labelEn: 'Comment Automation',
    titleBn: 'কমেন্ট অটোমেশন — SalesPilot AI',
    titleEn: 'Comment Automation — SalesPilot AI',
    group: 'dashboard',
    aliases: ['/comment-automation', '/comments'],
  },
  {
    path: '/dashboard/settings',
    labelBn: 'সেটিংস',
    labelEn: 'Settings',
    titleBn: 'সেটিংস — SalesPilot AI',
    titleEn: 'Settings — SalesPilot AI',
    group: 'dashboard',
    aliases: ['/settings'],
  },
  {
    path: '/dashboard/settings/courier',
    labelBn: 'কুরিয়ার সেটিংস',
    labelEn: 'Courier Settings',
    titleBn: 'কুরিয়ার সেটিংস (Steadfast) — SalesPilot AI',
    titleEn: 'Courier Settings (Steadfast) — SalesPilot AI',
    group: 'dashboard',
    aliases: ['/settings/courier', '/courier'],
  },
  {
    path: '/dashboard/admin',
    labelBn: 'অ্যাডমিন প্যানেল',
    labelEn: 'Admin Panel',
    titleBn: 'অ্যাডমিন প্যানেল — SalesPilot AI',
    titleEn: 'Admin Panel — SalesPilot AI',
    group: 'admin',
    aliases: ['/admin'],
  },
  {
    path: '/super-admin',
    labelBn: 'সুপার অ্যাডমিন',
    labelEn: 'Super Admin',
    titleBn: 'সুপার অ্যাডমিন — SalesPilot AI',
    titleEn: 'Super Admin — SalesPilot AI',
    group: 'admin',
    aliases: ['/superadmin'],
  },
  {
    path: '/super-admin/dashboard',
    labelBn: 'ওভারভিউ',
    labelEn: 'Overview',
    titleBn: 'সুপার অ্যাডমিন ওভারভিউ — SalesPilot AI',
    titleEn: 'Super Admin Overview — SalesPilot AI',
    group: 'admin',
  },
  {
    path: '/super-admin/clients',
    labelBn: 'ক্লায়েন্টস',
    labelEn: 'Clients',
    titleBn: 'ক্লায়েন্ট ম্যানেজমেন্ট — SalesPilot AI',
    titleEn: 'Client Management — SalesPilot AI',
    group: 'admin',
  },
  {
    path: '/super-admin/pages',
    labelBn: 'Facebook পেজ',
    labelEn: 'Facebook Pages',
    titleBn: 'সংযুক্ত পেজসমূহ — SalesPilot AI',
    titleEn: 'Connected Pages — SalesPilot AI',
    group: 'admin',
  },
  {
    path: '/super-admin/credits',
    labelBn: 'ক্রেডিট লেজার',
    labelEn: 'Credits',
    titleBn: 'ক্রেডিট ম্যানেজমেন্ট — SalesPilot AI',
    titleEn: 'Credit Management — SalesPilot AI',
    group: 'admin',
  },
  {
    path: '/super-admin/payments',
    labelBn: 'পেমেন্টস',
    labelEn: 'Payments',
    titleBn: 'পেমেন্ট ট্রানজেকশন — SalesPilot AI',
    titleEn: 'Payments — SalesPilot AI',
    group: 'admin',
  },
  {
    path: '/super-admin/revenue',
    labelBn: 'রেভিনিউ',
    labelEn: 'Revenue',
    titleBn: 'রেভিনিউ রিপোর্ট — SalesPilot AI',
    titleEn: 'Revenue Report — SalesPilot AI',
    group: 'admin',
  },
  {
    path: '/super-admin/packages',
    labelBn: 'প্যাকেজ',
    labelEn: 'Packages',
    titleBn: 'ক্রেডিট প্যাকেজ — SalesPilot AI',
    titleEn: 'Credit Packages — SalesPilot AI',
    group: 'admin',
  },
  {
    path: '/super-admin/settings',
    labelBn: 'সিস্টেম সেটিংস',
    labelEn: 'System Settings',
    titleBn: 'সিস্টেম সেটিংস — SalesPilot AI',
    titleEn: 'System Settings — SalesPilot AI',
    group: 'admin',
  },
  {
    path: '/super-admin/audit-logs',
    labelBn: 'অডিট লগ',
    labelEn: 'Audit Logs',
    titleBn: 'অডিট লগ — SalesPilot AI',
    titleEn: 'Audit Logs — SalesPilot AI',
    group: 'admin',
  },
];

const ROUTE_BY_PATH = new Map<string, RouteDefinition>();
const ALIAS_TO_ROUTE = new Map<string, RoutePath>();

for (const def of APP_ROUTES) {
  ROUTE_BY_PATH.set(def.path, def);
  if (def.aliases) {
    for (const alias of def.aliases) {
      ALIAS_TO_ROUTE.set(alias, def.path);
    }
  }
}

export function resolveRoute(pathname: string): {
  route: RoutePath;
  redirectedFromAlias: boolean;
} {
  const cleaned = (pathname.split('?')[0].split('#')[0].replace(/\/+$/, '') || '/').toLowerCase();
  const exact = ROUTE_BY_PATH.get(cleaned);
  if (exact) {
    return { route: exact.path, redirectedFromAlias: false };
  }
  const aliasTarget = ALIAS_TO_ROUTE.get(cleaned);
  if (aliasTarget) {
    return { route: aliasTarget, redirectedFromAlias: true };
  }
  return { route: '/', redirectedFromAlias: false };
}

export function getRouteTitle(route: RoutePath, language: AppLanguage): string {
  const def = ROUTE_BY_PATH.get(route);
  if (!def) return 'SalesPilot AI';
  return language === 'bn' ? def.titleBn : def.titleEn;
}
