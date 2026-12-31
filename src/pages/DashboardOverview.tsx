import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  Clock,
  Eye,
  EyeOff,
  Lock,
  MessageSquare,
  Package,
  Phone,
  Plus,
  RefreshCw,
  Smartphone,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ChannelGlyph } from '../components/ChannelGlyph';
import { AppLink } from '../components/AppLink';
import { ToggleSwitch } from '../components/ToggleSwitch';
import {
  CountUpNumber,
  LivePulseDot,
  MOTION_EASE,
  StaggerContainer,
  StaggerItem,
} from '../components/motion/MotionPrimitives';
import { useApp } from '../context/AppContext';
import { EMPTY_DAILY_ANALYTICS } from '../data/freshDefaults';
import { useAuth } from '../hooks/useAuth';
import { listTenantProducts } from '../services/productService';
import {
  calculateKnowledgeBaseCompletion,
  listTenantFAQs,
  loadAIPersonality,
  loadKnowledgeBaseBundle,
} from '../services/knowledgeService';
import type { OrderStatus } from '../types/saas';

const STATUS_STYLE: Record<OrderStatus, { labelBn: string; cls: string }> = {
  Pending: { labelBn: 'পেন্ডিং', cls: 'bg-amber-50 text-amber-700' },
  Confirmed: { labelBn: 'কনফার্মড', cls: 'bg-emerald-50 text-emerald-700' },
  Processing: { labelBn: 'প্রসেসিং', cls: 'bg-blue-50 text-blue-700' },
  Shipped: { labelBn: 'শিপড', cls: 'bg-indigo-50 text-indigo-700' },
  Delivered: { labelBn: 'ডেলিভারড', cls: 'bg-green-50 text-green-800' },
  Cancelled: { labelBn: 'বাতিল', cls: 'bg-rose-50 text-rose-700' },
};

export function DashboardOverview() {
  const {
    user,
    tenant,
    channels,
    setChannels,
    facebookPages,
    refreshFacebookPages,
    orders,
    conversations,
    aiConfig,
    setAiConfig,
    persistAIConfig,
    activePageId,
    setActivePageId,
    dashboardLoading,
    dashboardError,
    isCloudSynced,
    overviewStats,
    reloadWorkspace,
    language,
    showToast,
  } = useApp();

  const { currentUser, userProfile } = useAuth();
  const [hideBalance, setHideBalance] = useState(false);
  const [bannerSlide, setBannerSlide] = useState(0);
  const [pageDropdownOpen, setPageDropdownOpen] = useState(false);
  const [refreshingPages, setRefreshingPages] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const [catalogSummary, setCatalogSummary] = useState<{
    activeProducts: number;
    outOfStock: number;
    kbPercent: number;
    loading: boolean;
  }>({ activeProducts: 0, outOfStock: 0, kbPercent: 0, loading: false });

  useEffect(() => {
    let active = true;
    const tid = userProfile?.tenantId || currentUser?.uid;
    if (!currentUser || !currentUser.emailVerified || !tid || !isCloudSynced) {
      setCatalogSummary({ activeProducts: 0, outOfStock: 0, kbPercent: 0, loading: false });
      return () => {
        active = false;
      };
    }
    setCatalogSummary((prev) => ({ ...prev, loading: true }));
    Promise.all([
      listTenantProducts(tid),
      loadKnowledgeBaseBundle(tid, {
        businessName: userProfile?.businessName,
        phone: userProfile?.phone,
      }),
      listTenantFAQs(tid),
      loadAIPersonality(tid, userProfile?.businessName),
    ])
      .then(([products, bundle, faqs, personality]) => {
        if (!active) return;
        const activeProducts = products.filter((p) => p.isActive).length;
        const outOfStock = products.filter((p) => p.stockStatus === 'out_of_stock').length;
        const { percent } = calculateKnowledgeBaseCompletion({
          bundle,
          faqsCount: faqs.length,
          personality,
        });
        setCatalogSummary({ activeProducts, outOfStock, kbPercent: percent, loading: false });
      })
      .catch(() => {
        if (!active) return;
        setCatalogSummary({ activeProducts: 0, outOfStock: 0, kbPercent: 0, loading: false });
      });
    return () => {
      active = false;
    };
  }, [currentUser, isCloudSynced, userProfile?.tenantId, userProfile?.businessName, userProfile?.phone]);

  useEffect(() => {
    if (!currentUser || !isCloudSynced) return;
    if (facebookPages.length === 0) {
      void refreshFacebookPages();
    }
    let lastSyncAt = Date.now();
    const syncIfStale = () => {
      const now = Date.now();
      if (now - lastSyncAt < 8000) return;
      lastSyncAt = now;
      void refreshFacebookPages();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') syncIfStale();
    };
    window.addEventListener('focus', syncIfStale);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', syncIfStale);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [currentUser, isCloudSynced, facebookPages.length, refreshFacebookPages]);

  useEffect(() => {
    if (!pageDropdownOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setPageDropdownOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPageDropdownOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [pageDropdownOpen]);

  const todayIso = new Date().toISOString().slice(0, 10);
  const activeFbPages = facebookPages.filter((p) => p.connectionStatus !== 'Disconnected');
  const selectedFbPage =
    activeFbPages.find((p) => p.pageId === activePageId) || activeFbPages[0] || null;
  const fbChannels = channels.filter((c) => c.platform === 'facebook');
  const activeChannel =
    fbChannels.find((c) => c.id === (selectedFbPage?.pageId || activePageId)) || fbChannels[0];
  const otherChannels = channels.filter((c) => c.platform !== 'facebook').slice(0, 2);

  const liveFbPagesCount =
    activeFbPages.filter((p) => p.connectionStatus === 'Connected').length || activeFbPages.length;
  const connectedCount = user
    ? Math.max(liveFbPagesCount, overviewStats?.totalPages ?? 0, channels.filter((c) => c.connected).length)
    : channels.filter((c) => c.connected).length;
  const totalOrdersCount = user ? overviewStats?.totalOrders ?? orders.length : orders.length;
  const totalConversationsCount = user
    ? overviewStats?.totalConversations ?? conversations.length
    : conversations.length;
  const availableCreditsCount = user
    ? overviewStats?.availableCredits ?? tenant.availableCredits
    : tenant.availableCredits;
  const todaysOrders = orders.filter((o) => o.createdAt === todayIso);
  const todaysOrdersCount = todaysOrders.length;
  const todaysSalesBdt = todaysOrders.reduce((sum, o) => sum + o.totalAmount, 0);
  const aiHandledCount = totalConversationsCount;
  const chartData = EMPTY_DAILY_ANALYTICS.map((row, idx) =>
    idx === EMPTY_DAILY_ANALYTICS.length - 1
      ? {
          ...row,
          orders: todaysOrdersCount,
          conversations: conversations.length,
          aiReplies: conversations.length,
        }
      : row
  );

  const toggleChannelInbox = (id: string, val: boolean) => {
    setChannels((prev) =>
      prev.map((c) => (c.id === id ? { ...c, inboxReplyEnabled: val } : c))
    );
    showToast(val ? 'ইনবক্স AI অটো-রিপ্লাই চালু হয়েছে।' : 'ইনবক্স AI অটো-রিপ্লাই বন্ধ হয়েছে।');
  };

  const toggleGlobalAi = (val: boolean) => {
    const nextCfg = { ...aiConfig, enabled: val };
    setAiConfig(nextCfg);
    void persistAIConfig(nextCfg);
    showToast(val ? 'AI সেলস এজেন্ট চালু করা হয়েছে।' : 'AI সেলস এজেন্ট সাময়িকভাবে বন্ধ আছে।');
  };

  const handleRefreshPages = async () => {
    if (refreshingPages) return;
    setRefreshingPages(true);
    try {
      await refreshFacebookPages();
      showToast('সংযুক্ত Facebook পেজের তালিকা আপডেট হয়েছে।', 'info');
    } finally {
      setRefreshingPages(false);
    }
  };

  const banners = [
    {
      title: 'আপনার ব্যবসা এখন হাতের মুঠোয়',
      subtitle: 'অর্ডার, ইনবক্স ও AI ট্রেনিং এক জায়গায় পরিচালনা করুন — ২৪/৭।',
      cta: 'AI সেটআপ দেখুন',
      target: '/dashboard/ai-agent' as const,
    },
    {
      title: 'বাংলা, বাংলিশ ও ইংরেজি স্মার্ট রিপ্লাই',
      subtitle: 'পণ্যের দাম, ডেলিভারি চার্জ ও রিটার্ন নীতি যুক্ত করে AI-কে প্রস্তুত করুন।',
      cta: 'প্রোডাক্ট যুক্ত করুন',
      target: '/dashboard/products' as const,
    },
    {
      title: 'ক্রেডিট শেষ হওয়ার আগেই রিমাইন্ডার',
      subtitle: 'কম খরচে ২৪/৭ কাস্টমার সাপোর্ট চালু রাখতে ক্রেডিট প্যাকেজ দেখুন।',
      cta: 'রিচার্জ প্ল্যান',
      target: '/dashboard/billing' as const,
    },
  ];

  const currentBanner = banners[bannerSlide];

  return (
    <StaggerContainer className="space-y-5">
      {/* Greeting Header */}
      <StaggerItem className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 tracking-tight">
            {language === 'bn'
              ? `স্বাগতম, ${tenant.ownerName}!`
              : `Welcome, ${tenant.ownerName}!`}
          </h1>
          <p className="text-sm text-gray-500 mt-0.5">
            {language === 'bn'
              ? 'আপনার ব্যবসার আজকের কার্যক্রম এক নজরে দেখুন।'
              : 'Review your daily sales, AI conversations, and orders at a glance.'}{' '}
            <span className={user ? 'text-emerald-700 font-medium' : 'text-gray-500 font-medium'}>
              {user ? `· ${tenant.businessName}` : '· সাইন ইন করুন'}
            </span>
          </p>
        </div>
        <AppLink
          to="/dashboard/orders"
          className="hidden sm:inline-flex items-center gap-1.5 text-sm font-semibold text-[#D9571A] hover:underline whitespace-nowrap"
        >
          সব অর্ডার দেখুন <ArrowRight size={15} />
        </AppLink>
      </StaggerItem>

      {/* Firestore Error State */}
      {dashboardError && (
        <div
          role="alert"
          className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 text-sm">
            <AlertCircle size={18} className="shrink-0 mt-0.5 text-rose-600" />
            <span>{dashboardError}</span>
          </div>
          <button
            type="button"
            onClick={() => void reloadWorkspace()}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-rose-200 hover:bg-rose-100/60 text-xs font-semibold text-rose-800 whitespace-nowrap shrink-0"
          >
            <RefreshCw size={14} />
            আবার চেষ্টা করুন
          </button>
        </div>
      )}

      {/* Top Grid: Signature Orange Gradient Hero Card + Connected Channels */}
      <StaggerItem className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        <div className="xl:col-span-7 flex flex-col gap-4">
          {/* Hero Orange Summary Card */}
          <div className="hero-orange-card card-lift rounded-3xl p-5 sm:p-6 text-white relative shadow-sm">
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-3xl overflow-hidden">
              <div className="absolute -right-14 -top-14 w-64 h-64 rounded-full border border-white/15" />
              <div className="absolute -right-2 top-12 w-48 h-48 rounded-full border border-white/10" />
            </div>

            {/* Top Selector + AI চালু Switch */}
            <div className="relative z-20 flex flex-wrap items-center justify-between gap-3 mb-4">
              <div ref={dropdownRef} className="relative flex-1 min-w-[215px] max-w-xs">
                <button
                  type="button"
                  aria-haspopup="listbox"
                  aria-expanded={pageDropdownOpen}
                  aria-label="Active Facebook Page"
                  onClick={() => setPageDropdownOpen((prev) => !prev)}
                  className="w-full rounded-full border border-white/40 bg-white/15 hover:bg-white/22 text-white pl-2.5 pr-3.5 py-2 text-sm font-semibold outline-none flex items-center justify-between gap-2 transition-colors focus-visible:ring-2 focus-visible:ring-white/80"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    {selectedFbPage?.pagePicture ? (
                      <img
                        src={selectedFbPage.pagePicture}
                        alt={selectedFbPage.pageName}
                        className="w-6 h-6 rounded-full object-cover border border-white/50 shrink-0"
                      />
                    ) : (
                      <span className="w-6 h-6 rounded-full bg-white text-[#1877F2] flex items-center justify-center shrink-0">
                        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="w-3.5 h-3.5">
                          <path d="M22 12.06C22 6.504 17.523 2 12 2S2 6.504 2 12.06c0 5.022 3.657 9.184 8.438 9.94v-7.03H7.898v-2.91h2.54V9.845c0-2.522 1.492-3.915 3.777-3.915 1.094 0 2.238.197 2.238.197v2.476h-1.26c-1.243 0-1.63.775-1.63 1.57v1.887h2.773l-.443 2.91h-2.33V22C18.343 21.244 22 17.082 22 12.06Z" />
                        </svg>
                      </span>
                    )}
                    <span className="truncate">
                      {selectedFbPage ? selectedFbPage.pageName : 'কোনো Facebook পেজ কানেক্ট নেই'}
                    </span>
                    {selectedFbPage && (
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          selectedFbPage.connectionStatus === 'Connected'
                            ? 'bg-emerald-300'
                            : 'bg-amber-300'
                        }`}
                      />
                    )}
                  </span>
                  <ChevronDown
                    size={16}
                    className={`shrink-0 text-white/90 transition-transform duration-200 ${
                      pageDropdownOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                <AnimatePresence>
                  {pageDropdownOpen && (
                    <motion.div
                      role="listbox"
                      aria-label="Connected Facebook Pages"
                      initial={{ opacity: 0, y: -6, scale: 0.97 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -6, scale: 0.97 }}
                      transition={{ duration: 0.16, ease: MOTION_EASE }}
                      className="absolute left-0 right-0 sm:w-80 top-full mt-2 z-40 rounded-2xl bg-white text-gray-900 border border-gray-200 shadow-[0_18px_40px_rgba(15,23,42,0.22)] overflow-hidden"
                    >
                      <div className="px-3.5 py-2.5 border-b border-gray-100 bg-gray-50/80 flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-gray-700">
                          সংযুক্ত Facebook পেজ ({activeFbPages.length})
                        </span>
                        {user && (
                          <button
                            type="button"
                            onClick={() => void handleRefreshPages()}
                            disabled={refreshingPages}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#D9571A] hover:underline disabled:opacity-50"
                          >
                            <RefreshCw size={11} className={refreshingPages ? 'animate-spin' : ''} />
                            রিফ্রেশ
                          </button>
                        )}
                      </div>

                      {activeFbPages.length === 0 ? (
                        <div className="p-4 text-center space-y-2.5">
                          <p className="text-xs text-gray-600">
                            এখনো কোনো Facebook পেজ সংযুক্ত করা হয়নি।
                          </p>
                          <AppLink
                            to="/dashboard/pages"
                            onClick={() => setPageDropdownOpen(false)}
                            className="inline-flex items-center justify-center gap-1.5 w-full py-2 px-3 rounded-xl bg-[#1877F2] hover:bg-[#1465D0] text-white text-xs font-semibold transition-colors"
                          >
                            <Plus size={14} />
                            Facebook পেজ কানেক্ট করুন
                          </AppLink>
                        </div>
                      ) : (
                        <>
                          <div className="max-h-60 overflow-y-auto divide-y divide-gray-100 p-1.5 space-y-0.5">
                            {activeFbPages.map((page) => {
                              const isSelected = selectedFbPage?.pageId === page.pageId;
                              const isHealthy = page.connectionStatus === 'Connected';
                              return (
                                <button
                                  key={page.pageId}
                                  type="button"
                                  role="option"
                                  aria-selected={isSelected}
                                  onClick={() => {
                                    setActivePageId(page.pageId);
                                    setPageDropdownOpen(false);
                                  }}
                                  className={`w-full px-2.5 py-2 rounded-xl flex items-center justify-between gap-2.5 text-left transition-colors ${
                                    isSelected ? 'bg-[#FFF5EE]' : 'hover:bg-gray-50'
                                  }`}
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    {page.pagePicture ? (
                                      <img
                                        src={page.pagePicture}
                                        alt={page.pageName}
                                        className="w-8 h-8 rounded-full object-cover border border-gray-200 shrink-0"
                                      />
                                    ) : (
                                      <ChannelGlyph channel="facebook" size="sm" />
                                    )}
                                    <div className="min-w-0">
                                      <div className="text-xs font-bold text-gray-900 truncate">
                                        {page.pageName}
                                      </div>
                                      <div className="flex items-center gap-1.5 text-[11px] text-gray-500 truncate">
                                        <span
                                          className={`inline-block w-1.5 h-1.5 rounded-full shrink-0 ${
                                            isHealthy ? 'bg-emerald-500' : 'bg-amber-500'
                                          }`}
                                        />
                                        <span className={isHealthy ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                                          {isHealthy
                                            ? 'সংযুক্ত'
                                            : page.connectionStatus === 'Token Expired'
                                            ? 'টোকেন মেয়াদোত্তীর্ণ'
                                            : 'পুনঃসংযোগ প্রয়োজন'}
                                        </span>
                                        {page.pageCategory && (
                                          <>
                                            <span>·</span>
                                            <span className="truncate">{page.pageCategory}</span>
                                          </>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                  {isSelected && (
                                    <Check size={15} className="text-[#D9571A] shrink-0" />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                          <div className="p-2 border-t border-gray-100 bg-gray-50/70">
                            <AppLink
                              to="/dashboard/pages"
                              onClick={() => setPageDropdownOpen(false)}
                              className="w-full py-1.5 px-2.5 rounded-lg text-xs font-semibold text-[#D9571A] hover:bg-[#FFF5EE] flex items-center justify-between transition-colors"
                            >
                              <span>নতুন পেজ যুক্ত বা পরিচালনা করুন</span>
                              <ArrowRight size={13} />
                            </AppLink>
                          </div>
                        </>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              <div className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full border border-white/35 bg-white/15 shrink-0">
                {aiConfig.enabled && <LivePulseDot tone="emerald" />}
                <span className="text-sm font-semibold whitespace-nowrap">
                  {aiConfig.enabled ? 'AI চালু' : 'AI বন্ধ'}
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={aiConfig.enabled}
                  aria-label="Toggle AI Agent"
                  onClick={() => toggleGlobalAi(!aiConfig.enabled)}
                  className={`w-11 h-6 rounded-full p-0.5 transition-colors flex items-center ${
                    aiConfig.enabled ? 'bg-white justify-end' : 'bg-white/35 justify-start'
                  }`}
                >
                  <motion.span
                    layout
                    transition={{ type: 'spring', stiffness: 560, damping: 32 }}
                    className={`w-5 h-5 rounded-full transition-colors ${
                      aiConfig.enabled ? 'bg-[#D9571A]' : 'bg-white'
                    }`}
                  />
                </button>
              </div>
            </div>

            {/* Schedule Row */}
            <div className="relative flex items-center justify-between text-sm text-white/95 mb-5">
              <span className="inline-flex items-center gap-1.5">
                <Clock size={15} />
                {aiConfig.scheduleMode === 'always' ? 'সবসময় চালু' : aiConfig.scheduleRange}
              </span>
              <AppLink
                to="/dashboard/ai-agent"
                className="font-semibold underline underline-offset-2 hover:text-orange-100"
              >
                শিডিউল
              </AppLink>
            </div>

            {/* Credits & Balance Row */}
            <div className="relative flex items-end justify-between gap-4 mb-5">
              <div>
                <div className="flex flex-wrap items-center gap-2 mb-1">
                  <span className="text-sm font-medium text-white/95">উপলব্ধ ক্রেডিট</span>
                  <button
                    type="button"
                    onClick={() => setHideBalance((h) => !h)}
                    aria-label={hideBalance ? 'Show Credits' : 'Hide Credits'}
                    className="text-white/85 hover:text-white p-0.5"
                  >
                    {hideBalance ? <Eye size={15} /> : <EyeOff size={15} />}
                  </button>
                  {availableCreditsCount < 100 ? (
                    <span className="px-2.5 py-0.5 rounded-full bg-[#F43F5E] text-white text-xs font-bold">
                      ক্রেডিট কম!
                    </span>
                  ) : (
                    <span className="px-2.5 py-0.5 rounded-full bg-white/20 text-white text-xs font-semibold">
                      সক্রিয়
                    </span>
                  )}
                </div>
                <div className="text-3xl sm:text-4xl font-bold font-display tabular-nums tracking-tight">
                  {hideBalance ? (
                    '••• ক্রেডিট'
                  ) : (
                    <CountUpNumber value={availableCreditsCount} suffix=" ক্রেডিট" formatLocale />
                  )}
                </div>
                {tenant.balanceBdt > 0 && !hideBalance && (
                  <div className="text-xs text-white/85 mt-1 tabular-nums">
                    ওয়ালেট ব্যালেন্স: ৳{tenant.balanceBdt.toLocaleString('en-US')}
                  </div>
                )}
              </div>

              <AppLink
                to="/dashboard/billing"
                className="px-4 py-2.5 rounded-xl border border-white/45 bg-white/12 hover:bg-white/22 text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                রিচার্জ
              </AppLink>
            </div>

            {/* 3-Column Metrics Inset Strip */}
            <div className="relative grid grid-cols-3 rounded-2xl border border-white/25 bg-white/10 divide-x divide-white/20 text-center py-3.5">
              <div className="px-2">
                <div className="text-2xl font-bold font-display tabular-nums">
                  <CountUpNumber value={todaysOrdersCount} />
                </div>
                <div className="text-xs text-orange-50 mt-0.5">আজকের অর্ডার</div>
              </div>
              <div className="px-2">
                <div className="text-2xl font-bold font-display tabular-nums">
                  <CountUpNumber value={todaysSalesBdt} prefix="৳" formatLocale />
                </div>
                <div className="text-xs text-orange-50 mt-0.5">আজকের বিক্রি</div>
              </div>
              <div className="px-2">
                <div className="text-2xl font-bold font-display tabular-nums">
                  <CountUpNumber value={aiHandledCount} />
                </div>
                <div className="text-xs text-orange-50 mt-0.5">AI সামলেছে</div>
              </div>
            </div>
          </div>

          {/* Dark Espresso Promotional Carousel Banner */}
          <div>
            <div className="espresso-promo-banner card-lift rounded-2xl p-5 sm:p-6 text-white flex items-center justify-between gap-4 relative overflow-hidden">
              <AnimatePresence mode="wait">
                <motion.div
                  key={bannerSlide}
                  initial={{ opacity: 0, x: 14 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -14 }}
                  transition={{ duration: 0.26, ease: MOTION_EASE }}
                  className="space-y-2.5 max-w-md relative z-10"
                >
                  <h2 className="text-xl sm:text-2xl font-bold leading-snug">
                    {currentBanner.title}
                  </h2>
                  <p className="text-xs sm:text-sm text-orange-100/90 hidden sm:block">
                    {currentBanner.subtitle}
                  </p>
                  <AppLink
                    to={currentBanner.target}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white text-[#2B1206] hover:bg-orange-50 text-xs sm:text-sm font-bold transition-colors"
                  >
                    {currentBanner.cta} <ArrowRight size={14} />
                  </AppLink>
                </motion.div>
              </AnimatePresence>
              <div className="hidden sm:flex w-20 h-20 rounded-2xl bg-white/10 border border-white/20 items-center justify-center shrink-0">
                <Smartphone size={36} className="text-orange-200" />
              </div>
            </div>
            <div className="flex items-center justify-center gap-2 mt-2.5">
              {banners.map((b, i) => (
                <button
                  key={b.title}
                  type="button"
                  aria-label={`Slide ${i + 1}`}
                  onClick={() => setBannerSlide(i)}
                  className={`h-2 rounded-full transition-all ${
                    i === bannerSlide ? 'w-6 bg-[#D9571A]' : 'w-2 bg-gray-300'
                  }`}
                />
              ))}
            </div>
          </div>
        </div>

        {/* Right Column: Connected Channels Card (Screenshot 1 exact rows) + 4 Quick Stats */}
        <div className="xl:col-span-5 flex flex-col gap-4">
          <div className="bg-white rounded-3xl border border-gray-200/80 divide-y divide-gray-100 overflow-hidden">
            {/* Primary / Selected Facebook Page Row */}
            <div className="p-4 sm:p-5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                {selectedFbPage?.pagePicture ? (
                  <img
                    src={selectedFbPage.pagePicture}
                    alt={selectedFbPage.pageName}
                    className="w-11 h-11 rounded-full object-cover border border-gray-200 shrink-0"
                  />
                ) : (
                  <ChannelGlyph channel="facebook" size="lg" />
                )}
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[15px] font-bold text-gray-900 truncate">
                      {selectedFbPage ? selectedFbPage.pageName : 'Facebook Page'}
                    </span>
                    {selectedFbPage && selectedFbPage.connectionStatus === 'Connected' && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-semibold shrink-0">
                        সংযুক্ত
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-gray-500 truncate mt-0.5">
                    {selectedFbPage
                      ? activeFbPages.length > 1
                        ? `মোট ${activeFbPages.length}টি Facebook পেজ সংযুক্ত · মেসেঞ্জার সক্রিয়`
                        : `${selectedFbPage.pageCategory || 'Facebook Page'} · মেসেঞ্জার সক্রিয়`
                      : 'আপনার Facebook পেজ সংযুক্ত করুন'}
                  </div>
                </div>
              </div>

              {selectedFbPage ? (
                <div className="flex flex-col gap-2 shrink-0">
                  <div className="flex items-center justify-between gap-2.5 px-2.5 py-1 rounded-full border border-gray-200 bg-gray-50/70">
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-gray-800 whitespace-nowrap">
                      <MessageSquare size={12} className="text-[#1D74F5]" />
                      ইনবক্স
                    </span>
                    <ToggleSwitch
                      checked={activeChannel?.inboxReplyEnabled ?? true}
                      onChange={(val) => toggleChannelInbox(selectedFbPage.pageId, val)}
                      tone="blue"
                      size="sm"
                      label="Toggle Inbox AI"
                    />
                  </div>
                  <AppLink
                    to="/dashboard/pages"
                    className="text-center px-2.5 py-1 rounded-full border border-gray-200 bg-white hover:bg-gray-50 text-[11px] font-semibold text-gray-700 whitespace-nowrap transition-colors"
                  >
                    পেজ পরিচালনা
                  </AppLink>
                </div>
              ) : (
                <AppLink
                  to="/dashboard/pages"
                  className="px-4 py-2 rounded-full border border-emerald-200 text-emerald-600 hover:bg-emerald-50 text-sm font-semibold whitespace-nowrap shrink-0 transition-colors"
                >
                  কানেক্ট
                </AppLink>
              )}
            </div>

            {otherChannels.map((ch) => (
              <div
                key={ch.id}
                className="p-4 sm:p-5 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <ChannelGlyph channel={ch.platform} size="lg" />
                  <div className="min-w-0">
                    <div className="text-[15px] font-bold text-gray-900 truncate">
                      {ch.name}
                    </div>
                    <div className="text-xs text-gray-500 truncate mt-0.5">{ch.statusNote}</div>
                  </div>
                </div>

                {ch.connected ? (
                  <div className="flex flex-col gap-2 shrink-0">
                    <div className="flex items-center justify-between gap-2.5 px-2.5 py-1 rounded-full border border-gray-200 bg-gray-50/70">
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-gray-800 whitespace-nowrap">
                        <MessageSquare size={12} className="text-[#1D74F5]" />
                        ইনবক্স
                      </span>
                      <ToggleSwitch
                        checked={ch.inboxReplyEnabled}
                        onChange={(val) => toggleChannelInbox(ch.id, val)}
                        tone="blue"
                        size="sm"
                        label="Toggle Inbox AI"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2.5 px-2.5 py-1 rounded-full border border-gray-200 bg-gray-50/50 opacity-75">
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-gray-500 whitespace-nowrap">
                        <Lock size={11} />
                        কমেন্ট
                      </span>
                      <ToggleSwitch
                        checked={false}
                        onChange={() => {}}
                        disabled
                        size="sm"
                        label="Comment Reply Locked"
                      />
                    </div>
                  </div>
                ) : (
                  <AppLink
                    to="/dashboard/pages"
                    className={`px-4 py-2 rounded-full border text-sm font-semibold whitespace-nowrap shrink-0 transition-colors ${
                      ch.platform === 'instagram'
                        ? 'border-pink-200 text-pink-600 hover:bg-pink-50'
                        : 'border-emerald-200 text-emerald-600 hover:bg-emerald-50'
                    }`}
                  >
                    কানেক্ট
                  </AppLink>
                )}
              </div>
            ))}
          </div>

          {/* 4 Requested SaaS KPI Summary Grid */}
          <div className="grid grid-cols-2 gap-3.5 flex-1">
            <div className="card-lift bg-white rounded-2xl border border-gray-200/80 p-4 flex flex-col justify-between">
              <div className="text-xs font-medium text-gray-500">সংযুক্ত Facebook পেজ</div>
              {dashboardLoading ? (
                <div className="h-8 w-14 rounded-lg bg-gray-100 skeleton-shimmer mt-1" />
              ) : (
                <div className="text-2xl font-bold font-display tabular-nums text-gray-900 mt-1">
                  <CountUpNumber value={connectedCount} formatLocale />
                </div>
              )}
            </div>
            <div className="card-lift bg-white rounded-2xl border border-gray-200/80 p-4 flex flex-col justify-between">
              <div className="text-xs font-medium text-gray-500">মোট কথোপকথন</div>
              {dashboardLoading ? (
                <div className="h-8 w-14 rounded-lg bg-gray-100 skeleton-shimmer mt-1" />
              ) : (
                <div className="text-2xl font-bold font-display tabular-nums text-gray-900 mt-1">
                  <CountUpNumber value={totalConversationsCount} formatLocale />
                </div>
              )}
            </div>
            <div className="card-lift bg-white rounded-2xl border border-gray-200/80 p-4 flex flex-col justify-between">
              <div className="text-xs font-medium text-gray-500">মোট অর্ডার</div>
              {dashboardLoading ? (
                <div className="h-8 w-14 rounded-lg bg-gray-100 skeleton-shimmer mt-1" />
              ) : (
                <div className="text-2xl font-bold font-display tabular-nums text-gray-900 mt-1">
                  <CountUpNumber value={totalOrdersCount} formatLocale />
                </div>
              )}
            </div>
            <div className="card-lift bg-white rounded-2xl border border-gray-200/80 p-4 flex flex-col justify-between">
              <div className="text-xs font-medium text-gray-500">উপলব্ধ ক্রেডিট</div>
              {dashboardLoading ? (
                <div className="h-8 w-16 rounded-lg bg-orange-50 skeleton-shimmer mt-1" />
              ) : (
                <div className="text-2xl font-bold font-display tabular-nums text-[#D9571A] mt-1">
                  <CountUpNumber value={availableCreditsCount} formatLocale />
                </div>
              )}
            </div>
          </div>
        </div>
      </StaggerItem>

      {/* Compact Phase 3 Catalog & Knowledge Base Readiness Strip */}
      {user && (
        <div className="bg-white rounded-2xl border border-gray-200/80 px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
            <div className="inline-flex items-center gap-2 text-gray-700">
              <Package size={16} className="text-[#D9571A]" />
              <span>সক্রিয় পণ্য:</span>
              <span className="font-bold text-gray-900 tabular-nums">
                {catalogSummary.loading ? '…' : catalogSummary.activeProducts}
              </span>
            </div>
            <div className="inline-flex items-center gap-2 text-gray-700">
              <span>স্টক শেষ:</span>
              <span
                className={`font-bold tabular-nums ${
                  catalogSummary.outOfStock > 0 ? 'text-rose-600' : 'text-gray-900'
                }`}
              >
                {catalogSummary.loading ? '…' : catalogSummary.outOfStock}
              </span>
            </div>
            <div className="inline-flex items-center gap-2 text-gray-700">
              <BookOpen size={16} className="text-[#D9571A]" />
              <span>নলেজ বেস:</span>
              <span className="font-bold text-[#D9571A] tabular-nums">
                {catalogSummary.loading ? '…' : `${catalogSummary.kbPercent}%`}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <AppLink
              to="/dashboard/products"
              className="text-xs font-semibold text-gray-700 hover:text-[#D9571A] whitespace-nowrap"
            >
              পণ্যসমূহ →
            </AppLink>
            <AppLink
              to="/dashboard/knowledge-base"
              className="text-xs font-semibold text-[#D9571A] hover:underline whitespace-nowrap"
            >
              নলেজ বেস আপডেট →
            </AppLink>
          </div>
        </div>
      )}

      {/* Charts Row: Daily Conversations & Daily Orders / AI Activity */}
      <StaggerItem className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="card-lift bg-white rounded-2xl border border-gray-200/80 p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-base font-bold text-gray-900">দৈনিক কথোপকথন ও AI উত্তর</h3>
              <p className="text-xs text-gray-500">
                আপনার অ্যাকাউন্টের গত ৭ দিনের কার্যক্রম
              </p>
            </div>
          </div>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData}>
                <defs>
                  <linearGradient id="orangeFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#D9571A" stopOpacity={0.22} />
                    <stop offset="95%" stopColor="#D9571A" stopOpacity={0.01} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#F1F3F5" vertical={false} />
                <XAxis dataKey="day" tick={{ fontSize: 12, fill: '#6B7280' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 12, fill: '#6B7280' }} axisLine={false} tickLine={false} width={34} />
                <Tooltip
                  contentStyle={{
                    borderRadius: 12,
                    border: '1px solid #E5E7EB',
                    fontSize: 12,
                    boxShadow: '0 8px 24px -10px rgba(17,24,39,0.14)',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="aiReplies"
                  name="AI রিপ্লাই"
                  stroke="#D9571A"
                  strokeWidth={2.2}
                  fill="url(#orangeFill)"
                  isAnimationActive
                  animationDuration={650}
                  animationEasing="ease-out"
                />
                <Area
                  type="monotone"
                  dataKey="conversations"
                  name="কনভার্সেশন"
                  stroke="#059669"
                  strokeWidth={2}
                  fillOpacity={0}
                  isAnimationActive
                  animationDuration={750}
                  animationEasing="ease-out"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card-lift bg-white rounded-2xl border border-gray-200/80 p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-base font-bold text-gray-900">দৈনিক অর্ডার</h3>
              <p className="text-xs text-gray-500">
                আপনার সংগৃহীত অর্ডারসমূহ
              </p>
            </div>
          </div>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#F1F3F5" vertical={false} />
                <XAxis dataKey="day" tick={{ fontSize: 12, fill: '#6B7280' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 12, fill: '#6B7280' }} axisLine={false} tickLine={false} width={30} />
                <Tooltip
                  contentStyle={{
                    borderRadius: 12,
                    border: '1px solid #E5E7EB',
                    fontSize: 12,
                    boxShadow: '0 8px 24px -10px rgba(17,24,39,0.14)',
                  }}
                />
                <Bar
                  dataKey="orders"
                  name="অর্ডার"
                  fill="#D9571A"
                  radius={[8, 8, 0, 0]}
                  maxBarSize={36}
                  isAnimationActive
                  animationDuration={620}
                  animationEasing="ease-out"
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </StaggerItem>

      {/* Bottom Grid: Recent Orders Table + Recent Conversations */}
      <StaggerItem className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-8 bg-white rounded-2xl border border-gray-200/80 overflow-hidden">
          <div className="p-5 border-b border-gray-100 flex items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-gray-900">সাম্প্রতিক অর্ডারসমূহ</h3>
              <p className="text-xs text-gray-500">
                {user ? 'আপনার নিজস্ব অর্ডার রেকর্ড' : 'লগইন করলে আপনার অর্ডার রেকর্ড দেখাবে'}
              </p>
            </div>
            <AppLink
              to="/dashboard/orders"
              className="text-sm font-semibold text-[#D9571A] hover:underline whitespace-nowrap"
            >
              সব দেখুন
            </AppLink>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-gray-50 text-xs font-semibold text-gray-500 border-b border-gray-100">
                <tr>
                  <th className="px-4 py-3 whitespace-nowrap">অর্ডার ID</th>
                  <th className="px-4 py-3 whitespace-nowrap">কাস্টমার</th>
                  <th className="px-4 py-3 whitespace-nowrap">ফোন</th>
                  <th className="px-4 py-3">পণ্য</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">মোট মূল্য</th>
                  <th className="px-4 py-3 whitespace-nowrap">স্ট্যাটাস</th>
                  <th className="px-4 py-3 whitespace-nowrap">তারিখ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {orders.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-sm text-gray-500">
                      এখনো কোনো অর্ডার নেই।{' '}
                      <AppLink to="/dashboard/orders" className="text-[#D9571A] font-semibold hover:underline">
                        প্রথম অর্ডার যুক্ত করুন
                      </AppLink>
                    </td>
                  </tr>
                ) : (
                  orders.slice(0, 5).map((ord) => {
                    const st = STATUS_STYLE[ord.status];
                    return (
                      <tr key={ord.id} className="hover:bg-gray-50/80 transition-colors">
                        <td className="px-4 py-3 font-mono text-xs text-gray-700 whitespace-nowrap">
                          #{ord.orderNumber}
                        </td>
                        <td className="px-4 py-3 font-semibold text-gray-900 whitespace-nowrap">
                          {ord.customerName}
                        </td>
                        <td className="px-4 py-3 text-gray-600 tabular-nums whitespace-nowrap">
                          {ord.phone}
                        </td>
                        <td className="px-4 py-3 text-gray-600 max-w-[200px] truncate">
                          {ord.productSummary}
                        </td>
                        <td className="px-4 py-3 text-right font-bold text-gray-900 tabular-nums whitespace-nowrap">
                          ৳{ord.totalAmount.toLocaleString('en-US')}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className={`inline-block px-2.5 py-0.5 rounded-full text-xs font-semibold ${st.cls}`}>
                            {st.labelBn}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-xs text-gray-500 whitespace-nowrap">
                          {ord.dateLabel}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="xl:col-span-4 bg-white rounded-2xl border border-gray-200/80 overflow-hidden flex flex-col">
          <div className="p-5 border-b border-gray-100 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-gray-900">সাম্প্রতিক মেসেজ</h3>
              <p className="text-xs text-gray-500">সর্বশেষ কাস্টমার কথোপকথন</p>
            </div>
            <AppLink
              to="/dashboard/conversations"
              className="text-sm font-semibold text-[#D9571A] hover:underline whitespace-nowrap"
            >
              ইনবক্স
            </AppLink>
          </div>
          <div className="divide-y divide-gray-100 flex-1">
            {conversations.length === 0 ? (
              <div className="p-8 text-center text-sm text-gray-500 space-y-2">
                <p>এখনো কোনো কাস্টমার মেসেজ নেই।</p>
                <AppLink
                  to="/dashboard/ai-agent"
                  className="inline-block text-xs font-semibold text-[#D9571A] hover:underline"
                >
                  AI সেটআপ শুরু করুন →
                </AppLink>
              </div>
            ) : (
              conversations.map((conv) => (
                <AppLink
                  key={conv.id}
                  to="/dashboard/conversations"
                  className="w-full p-4 text-left hover:bg-gray-50 transition-colors flex items-start gap-3"
                >
                  <div
                    className={`w-10 h-10 rounded-full text-white text-xs font-bold flex items-center justify-center shrink-0 ${conv.avatarColor}`}
                  >
                    {conv.avatarInitials}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-gray-900 truncate">
                        {conv.customerName}
                      </span>
                      <span className="text-[11px] text-gray-500 whitespace-nowrap shrink-0">
                        {conv.timeLabel}
                      </span>
                    </div>
                    <p className="text-xs text-gray-600 truncate mt-0.5">{conv.lastMessage}</p>
                    <div className="flex items-center gap-1.5 mt-1 text-[11px] text-gray-500">
                      <ChannelGlyph channel={conv.channel} size="xs" />
                      <span className="truncate">{conv.pageName}</span>
                      <span>·</span>
                      <span className={conv.aiMode === 'human_takeover' ? 'text-amber-700 font-medium' : 'text-emerald-700 font-medium'}>
                        {conv.aiMode === 'human_takeover' ? 'Human' : 'AI'}
                      </span>
                    </div>
                  </div>
                </AppLink>
              ))
            )}
          </div>
          <div className="p-3 bg-gray-50 border-t border-gray-100 text-xs text-gray-500 flex items-center justify-between">
            <span>সরাসরি কল সাপোর্ট</span>
            <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
              <Phone size={12} /> প্রস্তুত
            </span>
          </div>
        </div>
      </StaggerItem>
    </StaggerContainer>
  );
}
