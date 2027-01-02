import React, { useState } from 'react';
import { motion } from 'framer-motion';
import {
  BarChart3,
  BookOpen,
  Bot,
  ChevronDown,
  Coins,
  Home,
  LayoutGrid,
  LogOut,
  MailWarning,
  Menu,
  MessageSquare,
  MessageSquareReply,
  Moon,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Settings,
  Share2,
  ShieldAlert,
  ShoppingBag,
  Sparkles,
  Sun,
  Truck,
  Users,
  X,
} from 'lucide-react';
import { BrandMark } from './BrandMark';
import { AppLink } from './AppLink';
import { useApp } from '../context/AppContext';
import { LowCreditBanner } from './LowCreditBanner';
import {
  AnimatedCollapse,
  AnimatedDrawer,
  LivePulseDot,
  MOTION_SPRING,
  PageTransition,
} from './motion/MotionPrimitives';
import type { RoutePath } from '../types/saas';

interface NavItem {
  path: RoutePath;
  labelBn: string;
  labelEn: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  badge?: number;
}

const SIDEBAR_COLLAPSED_KEY = 'salespilot_sidebar_collapsed_v1';

export function DashboardLayout({ children }: { children: React.ReactNode }) {
  const {
    route,
    navigate,
    language,
    setLanguage,
    tenant,
    isCloudSynced,
    user,
    resendVerificationEmail,
    refreshAuthUser,
    signOutUser,
    conversations,
    orders,
  } = useApp();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [aiGroupOpen, setAiGroupOpen] = useState(true);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('salespilot_theme_v1') === 'dark';
    } catch {
      return false;
    }
  });
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);

  React.useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      window.localStorage.setItem('salespilot_theme_v1', darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [darkMode]);

  const unreadTotal = conversations.reduce((sum, c) => sum + c.unreadCount, 0);
  const pendingOrdersCount = orders.filter((o) => o.status === 'Pending').length;

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const primaryNav: NavItem[] = [
    { path: '/dashboard', labelBn: 'ড্যাশবোর্ড', labelEn: 'Overview', icon: LayoutGrid },
    {
      path: '/dashboard/conversations',
      labelBn: 'ইনবক্স',
      labelEn: 'Conversations',
      icon: MessageSquare,
      badge: unreadTotal > 0 ? unreadTotal : undefined,
    },
    {
      path: '/dashboard/orders',
      labelBn: 'অর্ডার',
      labelEn: 'Orders',
      icon: ShoppingBag,
      badge: pendingOrdersCount > 0 ? pendingOrdersCount : undefined,
    },
    { path: '/dashboard/leads', labelBn: 'লিডস ও CRM', labelEn: 'Leads & CRM', icon: Users },
    {
      path: '/dashboard/products',
      labelBn: 'প্রোডাক্ট ও নলেজ',
      labelEn: 'Products & Knowledge',
      icon: Package,
    },
    {
      path: '/dashboard/pages',
      labelBn: 'Facebook পেজ',
      labelEn: 'Facebook Pages',
      icon: Share2,
    },
    {
      path: '/dashboard/comment-automation',
      labelBn: 'কমেন্ট অটোমেশন',
      labelEn: 'Comment Automation',
      icon: MessageSquareReply,
    },
    {
      path: '/dashboard/settings/courier',
      labelBn: 'কুরিয়ার সেটিংস',
      labelEn: 'Courier Settings',
      icon: Truck,
    },
    {
      path: '/dashboard/billing',
      labelBn: 'ক্রেডিট ও বিলিং',
      labelEn: 'Credits & Billing',
      icon: Coins,
    },
    {
      path: '/dashboard/analytics',
      labelBn: 'অ্যানালিটিক্স',
      labelEn: 'Analytics',
      icon: BarChart3,
    },
  ];

  const handleNav = (path: RoutePath) => {
    navigate(path);
    setDrawerOpen(false);
  };

  const renderSidebarContent = (isMobile = false) => {
    const compact = !isMobile && sidebarCollapsed;
    const layoutScope = isMobile ? 'mobile-nav' : 'desktop-nav';

    return (
      <div className="h-full flex flex-col bg-white dark:bg-[#171A21]">
        {/* Brand header with smooth collapse toggle */}
        <div
          className={`h-16 flex items-center border-b border-gray-100 shrink-0 ${
            compact ? 'px-2 justify-center' : 'px-4 justify-between gap-2'
          }`}
        >
          {compact ? (
            <button
              type="button"
              onClick={toggleSidebarCollapsed}
              title={language === 'bn' ? 'সাইডবার বড় করুন' : 'Expand sidebar'}
              aria-label={language === 'bn' ? 'সাইডবার বড় করুন' : 'Expand sidebar'}
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl bg-[#FDF2EB] text-[#D9571A] hover:bg-[#FDE7D8]"
            >
              <PanelLeftOpen size={18} />
            </button>
          ) : (
            <>
              <AppLink
                to="/"
                onClick={() => setDrawerOpen(false)}
                aria-label="SalesPilot AI"
                className="min-w-0 truncate"
              >
                <BrandMark />
              </AppLink>
              {isMobile ? (
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-gray-500 hover:bg-gray-100"
                  aria-label="Close Menu"
                >
                  <X size={20} />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={toggleSidebarCollapsed}
                  title={language === 'bn' ? 'সাইডবার ভাঁজ করুন' : 'Collapse sidebar'}
                  aria-label={language === 'bn' ? 'সাইডবার ভাঁজ করুন' : 'Collapse sidebar'}
                  className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 shrink-0"
                >
                  <PanelLeftClose size={17} />
                </button>
              )}
            </>
          )}
        </div>

        {/* Menu items with sliding active indicator & icon motion */}
        <nav className={`flex-1 overflow-y-auto py-4 space-y-1 ${compact ? 'px-2' : 'px-3'}`}>
          {primaryNav.map((item) => {
            const Icon = item.icon;
            const active = route === item.path;
            const label = language === 'bn' ? item.labelBn : item.labelEn;
            return (
              <AppLink
                key={item.path}
                to={item.path}
                title={compact ? label : undefined}
                onClick={() => setDrawerOpen(false)}
                className={`group relative w-full flex items-center rounded-xl text-[15px] transition-colors ${
                  compact ? 'justify-center px-2 py-2.5' : 'justify-between gap-3 px-3.5 py-2.5'
                } ${
                  active
                    ? 'text-[#C2410C] font-semibold'
                    : 'text-gray-700 hover:bg-gray-50/90 font-medium'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId={`${layoutScope}-active-indicator`}
                    transition={MOTION_SPRING}
                    className="absolute inset-0 rounded-xl bg-[#FDF2EB] -z-0"
                  />
                )}
                <span className="relative z-10 flex items-center gap-3 min-w-0">
                  <Icon
                    size={19}
                    className={`shrink-0 transition-transform duration-200 group-hover:scale-110 ${
                      active ? 'text-[#D9571A]' : 'text-gray-400 group-hover:text-gray-600'
                    }`}
                  />
                  {!compact && <span className="truncate">{label}</span>}
                </span>
                {!compact && item.badge !== undefined && (
                  <span className="relative z-10 text-[11px] font-semibold text-[#D9571A] bg-[#FDE7D8] px-1.5 py-0.5 rounded-md tabular-nums">
                    {item.badge}
                  </span>
                )}
              </AppLink>
            );
          })}

          {/* Expandable AI Training Group */}
          <div className="pt-2">
            {compact ? (
              <div className="space-y-1 border-t border-gray-100 pt-2">
                <AppLink
                  to="/dashboard/ai-agent"
                  title={language === 'bn' ? 'AI সেটআপ' : 'AI Agent'}
                  onClick={() => setDrawerOpen(false)}
                  className={`group relative w-full flex items-center justify-center px-2 py-2.5 rounded-xl transition-colors ${
                    route === '/dashboard/ai-agent'
                      ? 'text-[#C2410C]'
                      : 'text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  {route === '/dashboard/ai-agent' && (
                    <motion.span
                      layoutId={`${layoutScope}-active-indicator`}
                      transition={MOTION_SPRING}
                      className="absolute inset-0 rounded-xl bg-[#FDF2EB]"
                    />
                  )}
                  <Bot
                    size={19}
                    className={`relative z-10 transition-transform duration-200 group-hover:scale-110 ${
                      route === '/dashboard/ai-agent' ? 'text-[#D9571A]' : 'text-gray-400'
                    }`}
                  />
                </AppLink>
                <AppLink
                  to="/dashboard/knowledge-base"
                  title={language === 'bn' ? 'নলেজ বেস ও AI' : 'Knowledge Base'}
                  onClick={() => setDrawerOpen(false)}
                  className={`group relative w-full flex items-center justify-center px-2 py-2.5 rounded-xl transition-colors ${
                    route === '/dashboard/knowledge-base'
                      ? 'text-[#C2410C]'
                      : 'text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  {route === '/dashboard/knowledge-base' && (
                    <motion.span
                      layoutId={`${layoutScope}-active-indicator`}
                      transition={MOTION_SPRING}
                      className="absolute inset-0 rounded-xl bg-[#FDF2EB]"
                    />
                  )}
                  <BookOpen
                    size={19}
                    className={`relative z-10 transition-transform duration-200 group-hover:scale-110 ${
                      route === '/dashboard/knowledge-base' ? 'text-[#D9571A]' : 'text-gray-400'
                    }`}
                  />
                </AppLink>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setAiGroupOpen((o) => !o)}
                  aria-expanded={aiGroupOpen}
                  className="group w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-[15px] font-medium text-gray-700 hover:bg-gray-50 transition-colors"
                >
                  <span className="flex items-center gap-3">
                    <Sparkles
                      size={19}
                      className="text-gray-400 shrink-0 transition-transform duration-200 group-hover:scale-110 group-hover:text-[#D9571A]"
                    />
                    <span>{language === 'bn' ? 'AI ট্রেনিং' : 'AI Training'}</span>
                  </span>
                  <ChevronDown
                    size={16}
                    className={`text-gray-400 transition-transform duration-200 ${
                      aiGroupOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                <AnimatedCollapse open={aiGroupOpen}>
                  <div className="mt-1 space-y-1 pl-3">
                    <AppLink
                      to="/dashboard/ai-agent"
                      onClick={() => setDrawerOpen(false)}
                      className={`group relative w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-[14.5px] transition-colors ${
                        route === '/dashboard/ai-agent'
                          ? 'text-[#C2410C] font-semibold'
                          : 'text-gray-600 hover:bg-gray-50 font-medium'
                      }`}
                    >
                      {route === '/dashboard/ai-agent' && (
                        <motion.span
                          layoutId={`${layoutScope}-active-indicator`}
                          transition={MOTION_SPRING}
                          className="absolute inset-0 rounded-xl bg-[#FDF2EB]"
                        />
                      )}
                      <Bot
                        size={18}
                        className={`relative z-10 transition-transform duration-200 group-hover:scale-110 ${
                          route === '/dashboard/ai-agent' ? 'text-[#D9571A]' : 'text-gray-400'
                        }`}
                      />
                      <span className="relative z-10">
                        {language === 'bn' ? 'AI সেটআপ' : 'AI Agent'}
                      </span>
                    </AppLink>
                    <AppLink
                      to="/dashboard/knowledge-base"
                      onClick={() => setDrawerOpen(false)}
                      className={`group relative w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-[14.5px] transition-colors ${
                        route === '/dashboard/knowledge-base'
                          ? 'text-[#C2410C] font-semibold'
                          : 'text-gray-600 hover:bg-gray-50 font-medium'
                      }`}
                    >
                      {route === '/dashboard/knowledge-base' && (
                        <motion.span
                          layoutId={`${layoutScope}-active-indicator`}
                          transition={MOTION_SPRING}
                          className="absolute inset-0 rounded-xl bg-[#FDF2EB]"
                        />
                      )}
                      <BookOpen
                        size={18}
                        className={`relative z-10 transition-transform duration-200 group-hover:scale-110 ${
                          route === '/dashboard/knowledge-base' ? 'text-[#D9571A]' : 'text-gray-400'
                        }`}
                      />
                      <span className="relative z-10">
                        {language === 'bn' ? 'নলেজ বেস ও AI' : 'Knowledge Base'}
                      </span>
                    </AppLink>
                  </div>
                </AnimatedCollapse>
              </>
            )}
          </div>
        </nav>

        {/* Bottom Profile + EN|বাংলা Switcher + Settings/Logout */}
        <div className={`border-t border-gray-100 shrink-0 ${compact ? 'p-2.5 space-y-2.5' : 'p-4 space-y-3.5'}`}>
          <div className={`flex items-center ${compact ? 'justify-center' : 'gap-3 px-1'}`}>
            <div
              title={compact ? tenant.ownerName : undefined}
              className="w-9 h-9 rounded-full bg-[#D9571A] text-white font-bold text-sm flex items-center justify-center shrink-0"
            >
              {tenant.ownerName.charAt(0)}
            </div>
            {!compact && (
              <div className="min-w-0">
                <div className="text-sm font-semibold text-gray-900 truncate">
                  {tenant.ownerName}
                </div>
                <div className="text-xs text-gray-500 truncate flex items-center gap-1.5">
                  {user && isCloudSynced && <LivePulseDot tone="emerald" />}
                  <span>
                    {user
                      ? isCloudSynced
                        ? language === 'bn'
                          ? 'ক্লাউড সিঙ্কড'
                          : 'Cloud Synced'
                        : language === 'bn'
                        ? 'ইমেইল যাচাই বাকি'
                        : 'Verify Email'
                      : language === 'bn'
                      ? 'সাইন-ইন করুন'
                      : 'Sign in required'}
                  </span>
                </div>
              </div>
            )}
          </div>

          {!compact && (
            <div className="relative grid grid-cols-2 p-1 rounded-xl bg-gray-100 text-sm font-semibold">
              <button
                type="button"
                onClick={() => setLanguage('en')}
                className={`relative z-10 py-1.5 rounded-lg transition-colors ${
                  language === 'en' ? 'text-gray-900' : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                {language === 'en' && (
                  <motion.span
                    layoutId={`${layoutScope}-lang-pill`}
                    transition={MOTION_SPRING}
                    className="absolute inset-0 rounded-lg bg-white shadow-xs -z-10"
                  />
                )}
                EN
              </button>
              <button
                type="button"
                onClick={() => setLanguage('bn')}
                className={`relative z-10 py-1.5 rounded-lg transition-colors ${
                  language === 'bn' ? 'text-gray-900' : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                {language === 'bn' && (
                  <motion.span
                    layoutId={`${layoutScope}-lang-pill`}
                    transition={MOTION_SPRING}
                    className="absolute inset-0 rounded-lg bg-white shadow-xs -z-10"
                  />
                )}
                বাংলা
              </button>
            </div>
          )}

          {!compact && (
            <button
              type="button"
              onClick={() => setDarkMode((prev) => !prev)}
              className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg border border-gray-200 text-xs font-medium text-gray-600 hover:bg-gray-50 transition-colors"
            >
              {darkMode ? <Sun size={14} className="text-amber-500" /> : <Moon size={14} />}
              <span>{darkMode ? (language === 'bn' ? 'লাইট থিম' : 'Light Theme') : (language === 'bn' ? 'ডার্ক থিম' : 'Dark Theme')}</span>
            </button>
          )}

          {compact ? (
            <div className="flex flex-col items-center gap-1.5">
              <AppLink
                to="/dashboard/settings"
                title={language === 'bn' ? 'সেটিংস' : 'Settings'}
                onClick={() => setDrawerOpen(false)}
                className={`min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl transition-colors ${
                  route === '/dashboard/settings'
                    ? 'bg-[#FDF2EB] text-[#D9571A]'
                    : 'text-gray-500 hover:bg-gray-100'
                }`}
              >
                <Settings size={17} />
              </AppLink>
              <button
                type="button"
                title={language === 'bn' ? 'লগআউট' : 'Logout'}
                onClick={async () => {
                  await signOutUser();
                  handleNav('/login');
                }}
                className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl text-rose-600 hover:bg-rose-50 transition-colors"
              >
                <LogOut size={17} />
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 divide-x divide-gray-200 pt-1 text-sm font-medium">
              <AppLink
                to="/dashboard/settings"
                onClick={() => setDrawerOpen(false)}
                className={`inline-flex items-center justify-center gap-1.5 py-1.5 transition-colors ${
                  route === '/dashboard/settings'
                    ? 'text-[#D9571A] font-semibold'
                    : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                <Settings size={15} />
                <span>{language === 'bn' ? 'সেটিংস' : 'Settings'}</span>
              </AppLink>
              <button
                type="button"
                onClick={async () => {
                  await signOutUser();
                  handleNav('/login');
                }}
                className="inline-flex items-center justify-center gap-1.5 py-1.5 text-rose-600 hover:text-rose-700 transition-colors"
              >
                <LogOut size={15} />
                <span>{language === 'bn' ? 'লগআউট' : 'Logout'}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    );
  };

  const mobileTabs: Array<{
    key: string;
    labelBn: string;
    labelEn: string;
    icon: React.ComponentType<{ size?: number; className?: string }>;
    to?: RoutePath;
    action?: () => void;
    active: boolean;
  }> = [
    {
      key: 'home',
      labelBn: 'হোম',
      labelEn: 'Home',
      icon: Home,
      to: '/dashboard',
      active: route === '/dashboard',
    },
    {
      key: 'orders',
      labelBn: 'অর্ডার',
      labelEn: 'Orders',
      icon: ShoppingBag,
      to: '/dashboard/orders',
      active: route === '/dashboard/orders',
    },
    {
      key: 'inbox',
      labelBn: 'ইনবক্স',
      labelEn: 'Inbox',
      icon: MessageSquare,
      to: '/dashboard/conversations',
      active: route === '/dashboard/conversations',
    },
    {
      key: 'ai',
      labelBn: 'AI সেটআপ',
      labelEn: 'AI Setup',
      icon: Bot,
      to: '/dashboard/ai-agent',
      active: route === '/dashboard/ai-agent',
    },
    {
      key: 'menu',
      labelBn: 'মেনু',
      labelEn: 'Menu',
      icon: Menu,
      action: () => setDrawerOpen(true),
      active: drawerOpen,
    },
  ];

  if (user && (tenant.status === 'suspended' || tenant.status === 'deleted')) {
    const isDeleted = tenant.status === 'deleted';
    return (
      <div className="min-h-screen bg-[#F7F7F8] dark:bg-[#0F1218] flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white dark:bg-[#171A21] rounded-2xl border border-gray-200 dark:border-gray-800 shadow-sm p-8 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 flex items-center justify-center mx-auto">
            <ShieldAlert size={28} />
          </div>
          <h1 className="text-xl font-bold text-gray-900 dark:text-white">
            {isDeleted
              ? language === 'bn'
                ? 'অ্যাকাউন্ট নিষ্ক্রিয় করা হয়েছে'
                : 'Account Deactivated'
              : language === 'bn'
              ? 'আপনার অ্যাকাউন্ট স্থগিত করা হয়েছে'
              : 'Account Suspended'}
          </h1>
          <p className="text-sm text-gray-600 dark:text-gray-300 leading-relaxed">
            {isDeleted
              ? language === 'bn'
                ? 'এই অ্যাকাউন্টটি অ্যাডমিন কর্তৃক নিষ্ক্রিয় করা হয়েছে। অ্যাকাউন্ট পুনরুদ্ধার বা তথ্যের জন্য সাপোর্টে যোগাযোগ করুন।'
                : 'This account has been deactivated by an administrator. Contact support if you believe this is an error.'
              : language === 'bn'
              ? 'এই অ্যাকাউন্টটির কার্যক্রম সাময়িকভাবে স্থগিত করা হয়েছে। পুনরায় সক্রিয় করতে অনুগ্রহ করে সাপোর্টে যোগাযোগ করুন।'
              : 'This workspace is temporarily suspended. Please contact support to restore access.'}
          </p>
          <div className="pt-2 flex flex-col gap-2">
            <button
              type="button"
              onClick={async () => {
                await signOutUser();
                navigate('/login');
              }}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold transition-colors"
            >
              <LogOut size={15} />
              <span>{language === 'bn' ? 'লগআউট করুন' : 'Sign Out'}</span>
            </button>
            <AppLink
              to="/"
              className="text-xs text-gray-500 dark:text-gray-400 hover:underline pt-1"
            >
              {language === 'bn' ? 'হোমপেজে ফিরে যান' : 'Return to Home'}
            </AppLink>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F7F7F8] dark:bg-[#0F1218] flex">
      {/* Desktop Persistent Collapsible Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 border-r border-gray-200/80 bg-white sticky top-0 h-screen transition-[width] duration-250 ease-out ${
          sidebarCollapsed ? 'w-[76px]' : 'w-64'
        }`}
      >
        {renderSidebarContent(false)}
      </aside>

      {/* Mobile Animated Slide-Out Drawer */}
      <AnimatedDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        side="left"
        panelClassName="w-[82vw] max-w-[310px]"
        ariaLabel="Close overlay"
      >
        {renderSidebarContent(true)}
      </AnimatedDrawer>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col pb-20 lg:pb-8">
        <main className="flex-1 w-full max-w-[1280px] mx-auto px-3.5 sm:px-6 lg:px-8 py-4 sm:py-6">
          {user && !user.emailVerified && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              className="mb-5 p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5 text-sm">
                <MailWarning size={18} className="shrink-0 mt-0.5 text-amber-700" />
                <div>
                  <div className="font-semibold">
                    {language === 'bn'
                      ? 'ক্লাউড সেভ চালু করতে ইমেইল যাচাই করুন'
                      : 'Verify your email to enable cloud sync'}
                  </div>
                  <p className="text-xs text-amber-800 mt-0.5">
                    {language === 'bn'
                      ? `${user.email} ঠিকানায় ভেরিফিকেশন লিংক পাঠানো হয়েছে। লিংকে ক্লিক করে নিচের বাটনে চাপ দিন।`
                      : `We sent a verification link to ${user.email}. Click it and then refresh below.`}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={resending}
                  onClick={async () => {
                    setResending(true);
                    await resendVerificationEmail();
                    setResending(false);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white hover:bg-amber-100/60 text-xs font-semibold text-amber-900 whitespace-nowrap disabled:opacity-60"
                >
                  {resending
                    ? language === 'bn'
                      ? 'পাঠানো হচ্ছে...'
                      : 'Sending...'
                    : language === 'bn'
                    ? 'আবার লিংক পাঠান'
                    : 'Resend link'}
                </button>
                <button
                  type="button"
                  disabled={verifying}
                  onClick={async () => {
                    setVerifying(true);
                    await refreshAuthUser();
                    setVerifying(false);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#D9571A] hover:bg-[#B8420E] text-white text-xs font-semibold whitespace-nowrap disabled:opacity-60"
                >
                  <RefreshCw size={13} className={verifying ? 'animate-spin' : ''} />
                  {language === 'bn' ? 'যাচাই করেছি' : "I've verified"}
                </button>
              </div>
            </motion.div>
          )}
          <LowCreditBanner />
          <PageTransition transitionKey={route}>{children}</PageTransition>
        </main>
      </div>

      {/* Mobile Fixed Bottom Tab Bar with Animated Active Indicator */}
      <nav
        aria-label="Mobile Navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-white/95 backdrop-blur-md border-t border-gray-200 grid grid-cols-5"
      >
        {mobileTabs.map((tab) => {
          const Icon = tab.icon;
          const cls = `relative flex flex-col items-center justify-center gap-0.5 text-[11px] transition-colors ${
            tab.active ? 'text-[#D9571A] font-semibold' : 'text-gray-500 font-medium'
          }`;
          const inner = (
            <>
              {tab.active && (
                <motion.span
                  layoutId="mobile-bottom-tab-indicator"
                  transition={MOTION_SPRING}
                  className="absolute top-0 left-1/2 -translate-x-1/2 h-[2.5px] w-9 rounded-full bg-[#D9571A]"
                />
              )}
              <Icon
                size={21}
                className={`transition-transform duration-200 ${
                  tab.active ? 'text-[#D9571A] scale-105' : 'text-gray-500'
                }`}
              />
              <span className="truncate max-w-full px-1">
                {language === 'bn' ? tab.labelBn : tab.labelEn}
              </span>
            </>
          );
          return tab.to ? (
            <AppLink
              key={tab.key}
              to={tab.to}
              onClick={() => setDrawerOpen(false)}
              className={cls}
            >
              {inner}
            </AppLink>
          ) : (
            <button key={tab.key} type="button" onClick={tab.action} className={cls}>
              {inner}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
