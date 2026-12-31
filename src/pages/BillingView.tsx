import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Coins,
  Cpu,
  CreditCard,
  ExternalLink,
  History,
  Infinity as InfinityIcon,
  Info,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { useApp } from '../context/AppContext';
import {
  AnimatedModal,
  CountUpNumber,
  MOTION_EASE,
  MOTION_SPRING,
  StaggerContainer,
  StaggerItem,
} from '../components/motion/MotionPrimitives';
import {
  fetchBillingSummary,
  fetchPublicBillingPackages,
  fetchUserAIUsage,
  fetchUserCreditsSummary,
  initiateCreditCheckout,
  verifyTenantPaymentStatus,
  type BillingCreditBalance,
  type BillingCreditTransaction,
  type BillingPackage,
  type BillingPaymentRecord,
  type GatewayReadiness,
  type PaymentGatewayId,
  type PaymentStatus,
  type UserAIUsageRecord,
  type UserCreditPricingSettings,
} from '../services/billingClient';

const PAYMENT_STATUS_BADGE: Record<PaymentStatus, { label: string; cls: string }> = {
  completed: { label: 'সম্পন্ন', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  pending: { label: 'পেন্ডিং', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  processing: { label: 'প্রসেসিং', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
  failed: { label: 'ব্যর্থ', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
  cancelled: { label: 'বাতিল', cls: 'bg-gray-100 text-gray-700 border-gray-200' },
  expired: { label: 'মেয়াদোত্তীর্ণ', cls: 'bg-gray-100 text-gray-600 border-gray-200' },
};

const TX_TYPE_LABEL: Record<string, { label: string; cls: string }> = {
  purchase: { label: 'ক্রয়', cls: 'text-emerald-700 bg-emerald-50' },
  manual_recharge: { label: 'ম্যানুয়াল রিচার্জ', cls: 'text-emerald-700 bg-emerald-50' },
  bonus_credit: { label: 'বোনাস ক্রেডিট', cls: 'text-amber-800 bg-amber-50' },
  subscription_allocation: { label: 'প্ল্যান ক্রেডিট', cls: 'text-sky-700 bg-sky-50' },
  deduction: { label: 'AI ব্যবহার', cls: 'text-rose-700 bg-rose-50' },
  ai_usage: { label: 'AI ব্যবহার', cls: 'text-rose-700 bg-rose-50' },
  admin_deduction: { label: 'অ্যাডমিন কর্তন', cls: 'text-rose-700 bg-rose-50' },
  refund: { label: 'রিফান্ড', cls: 'text-sky-700 bg-sky-50' },
  adjustment: { label: 'অ্যাডজাস্টমেন্ট', cls: 'text-purple-700 bg-purple-50' },
};

function formatDateTimeBn(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
  return d.toLocaleString('bn-BD', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function BillingView() {
  const { user, tenant, setTenant, showToast } = useApp();

  const [loading, setLoading] = useState(false);
  const [balance, setBalance] = useState<BillingCreditBalance | null>(null);
  const [packages, setPackages] = useState<BillingPackage[]>([]);
  const [transactions, setTransactions] = useState<BillingCreditTransaction[]>([]);
  const [payments, setPayments] = useState<BillingPaymentRecord[]>([]);
  const [gateways, setGateways] = useState<GatewayReadiness>({
    uddoktapay: { configured: false, baseUrlConfigured: false, mode: 'unconfigured', missingEnvVars: [] },
    bkash: { configured: false, mode: 'unconfigured', missingEnvVars: [] },
  });
  const [adminFirestoreReady, setAdminFirestoreReady] = useState(false);
  const [activeHistoryTab, setActiveHistoryTab] = useState<'ledger' | 'usage' | 'payments'>('ledger');
  const [creditPricing, setCreditPricing] = useState<UserCreditPricingSettings | null>(null);
  const [lowBalanceWarningServer, setLowBalanceWarningServer] = useState(false);
  const [aiUsageRecords, setAiUsageRecords] = useState<UserAIUsageRecord[]>([]);
  const [aiTotalTokens, setAiTotalTokens] = useState(0);

  // Checkout modal state
  const [selectedPkg, setSelectedPkg] = useState<BillingPackage | null>(null);
  const [selectedGateway, setSelectedGateway] = useState<PaymentGatewayId>('uddoktapay');
  const [checkingOut, setCheckingOut] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');
  const [verifyingPaymentId, setVerifyingPaymentId] = useState<string | null>(null);
  const [returnBanner, setReturnBanner] = useState<{ status: string; ref: string } | null>(null);

  const loadBilling = useCallback(async () => {
    setLoading(true);
    try {
      if (user) {
        const [summary, userCreditsRes, userUsageRes] = await Promise.all([
          fetchBillingSummary(),
          fetchUserCreditsSummary().catch(() => null),
          fetchUserAIUsage().catch(() => null),
        ]);
        const mergedBalance: BillingCreditBalance = userCreditsRes?.balance
          ? { ...summary.balance, ...userCreditsRes.balance }
          : summary.balance;
        setBalance(mergedBalance);
        setTransactions(userCreditsRes?.transactions?.length ? userCreditsRes.transactions : summary.transactions);
        setPayments(summary.payments);
        setPackages(summary.packages);
        setGateways(summary.gateways);
        setAdminFirestoreReady(summary.adminFirestoreConfigured);
        if (userCreditsRes) {
          setCreditPricing(userCreditsRes.pricing);
          setLowBalanceWarningServer(userCreditsRes.lowBalanceWarning);
        }
        if (userUsageRes) {
          setAiUsageRecords(userUsageRes.records || []);
          setAiTotalTokens(userUsageRes.totals?.totalTokens || 0);
        }
        // Keep shared AppContext tenant balance synchronized with authoritative server read
        setTenant((prev) => ({
          ...prev,
          availableCredits: mergedBalance.availableCredits,
          totalCreditsUsed: mergedBalance.totalUsed,
        }));
      } else {
        const pub = await fetchPublicBillingPackages();
        setPackages(pub.packages);
        setGateways(pub.gateways);
        setAdminFirestoreReady(pub.adminFirestoreConfigured);
        setBalance(null);
        setTransactions([]);
        setPayments([]);
        setAiUsageRecords([]);
        setAiTotalTokens(0);
      }
    } catch (err) {
      if (user) {
        showToast(err instanceof Error ? err.message : 'বিলিং তথ্য লোড করা যায়নি।', 'warning');
      }
    } finally {
      setLoading(false);
    }
  }, [user, setTenant, showToast]);

  useEffect(() => {
    void loadBilling();
  }, [loadBilling]);

  // Surface gateway return URL status honestly (never assumes success — relies on server redirect status)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const paymentStatus = params.get('payment');
    const ref = params.get('ref') || '';
    if (paymentStatus) {
      setReturnBanner({ status: paymentStatus, ref });
      setActiveHistoryTab('payments');
      // Clean URL query params after showing notice
      const cleanUrl = window.location.pathname;
      window.history.replaceState({}, '', cleanUrl);
    }
  }, []);

  const displayAvailable = balance ? balance.availableCredits : tenant.availableCredits;
  const displayPurchased = balance ? balance.totalPurchased : 0;
  const displayBonus = balance ? balance.totalBonusCredits || 0 : 0;
  const displayUsed = balance ? balance.totalUsed : tenant.totalCreditsUsed;
  const isUnlimitedAI = Boolean(balance?.unlimitedAIActive);
  const warningThreshold = creditPricing?.lowBalanceWarningThreshold || 100;
  const isLow = !isUnlimitedAI && (lowBalanceWarningServer || displayAvailable < warningThreshold);
  const isZero = !isUnlimitedAI && displayAvailable === 0;

  const pricingSubtitle = useMemo(() => {
    if (!user) return 'ক্রেডিট হিসাব ও প্যাকেজসমূহ দেখুন (কিনতে লগইন করুন)।';
    if (isUnlimitedAI) {
      return balance?.unlimitedAIUntil
        ? `আপনার অ্যাকাউন্টে আনলিমিটেড AI চালু আছে (মেয়াদ: ${balance.unlimitedAIUntil.slice(0, 10)})।`
        : 'আপনার অ্যাকাউন্টে আনলিমিটেড AI সুবিধা চালু আছে।';
    }
    const sales = creditPricing?.salesAgent;
    if (sales && sales.enabled) {
      if (sales.inputTokenCreditRate > 0 || sales.outputTokenCreditRate > 0) {
        return `Sales Agent: ন্যূনতম ${sales.minChargePerRequest} ক্রেডিট/রিপ্লাই + টোকেন-ভিত্তিক হার (সার্ভার-যাচাইকৃত)।`;
      }
      return `Sales Agent: প্রতি সফল রিপ্লাইয়ে ${sales.minChargePerRequest} ক্রেডিট। সার্ভার-যাচাইকৃত নিরাপদ ক্রেডিট হিসাব।`;
    }
    return 'সার্ভার-যাচাইকৃত নিরাপদ ক্রেডিট ও AI ব্যবহারের হিসাব।';
  }, [user, isUnlimitedAI, balance?.unlimitedAIUntil, creditPricing]);

  const anyGatewayConfigured = gateways.uddoktapay.configured || gateways.bkash.configured;

  const handleCheckout = async () => {
    if (!selectedPkg) return;
    if (!user) {
      setCheckoutError('ক্রেডিট কেনার আগে অনুগ্রহ করে আপনার অ্যাকাউন্টে লগইন করুন।');
      return;
    }
    setCheckingOut(true);
    setCheckoutError('');
    try {
      const res = await initiateCreditCheckout({
        packageId: selectedPkg.packageId,
        gateway: selectedGateway,
      });
      if (!res.ok || !res.paymentUrl) {
        setCheckoutError(res.error || 'পেমেন্ট সেশন তৈরি করা যায়নি।');
        return;
      }
      // Redirect customer to verified HTTPS gateway checkout page
      window.location.assign(res.paymentUrl);
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'পেমেন্ট শুরু করতে সমস্যা হয়েছে।');
    } finally {
      setCheckingOut(false);
    }
  };

  const handleVerifyPayment = async (paymentId: string) => {
    setVerifyingPaymentId(paymentId);
    try {
      const res = await verifyTenantPaymentStatus(paymentId);
      if (res.ok && res.status === 'completed') {
        showToast('পেমেন্ট যাচাই সম্পন্ন হয়েছে এবং ক্রেডিট যুক্ত হয়েছে!');
        await loadBilling();
      } else {
        showToast(res.message || `বর্তমান স্ট্যাটাস: ${res.status}`, 'info');
      }
    } finally {
      setVerifyingPaymentId(null);
    }
  };

  const returnMessage = useMemo(() => {
    if (!returnBanner) return null;
    if (returnBanner.status === 'completed') {
      return {
        tone: 'bg-emerald-50 border-emerald-200 text-emerald-900',
        text: `পেমেন্ট সফলভাবে যাচাই হয়েছে${returnBanner.ref ? ` (রেফারেন্স: ${returnBanner.ref})` : ''}। আপনার ক্রেডিট ব্যালেন্স আপডেট করা হয়েছে।`,
      };
    }
    if (returnBanner.status === 'cancelled') {
      return {
        tone: 'bg-gray-100 border-gray-200 text-gray-800',
        text: `পেমেন্ট প্রক্রিয়া বাতিল করা হয়েছে${returnBanner.ref ? ` (রেফারেন্স: ${returnBanner.ref})` : ''}। কোনো ক্রেডিট কাটা বা যোগ করা হয়নি।`,
      };
    }
    if (returnBanner.status === 'pending' || returnBanner.status === 'processing') {
      return {
        tone: 'bg-amber-50 border-amber-200 text-amber-900',
        text: `পেমেন্টটি এখনো যাচাইয়ের অপেক্ষায় রয়েছে${returnBanner.ref ? ` (রেফারেন্স: ${returnBanner.ref})` : ''}। নিশ্চিত হলেই ক্রেডিট স্বয়ংক্রিয়ভাবে যুক্ত হবে।`,
      };
    }
    return {
      tone: 'bg-rose-50 border-rose-200 text-rose-900',
      text: `পেমেন্ট যাচাই সম্পন্ন হয়নি বা ব্যর্থ হয়েছে${returnBanner.ref ? ` (রেফারেন্স: ${returnBanner.ref})` : ''}। অনুগ্রহ করে আবার চেষ্টা করুন অথবা পেমেন্ট ইতিহাস দেখুন।`,
    };
  }, [returnBanner]);

  return (
    <StaggerContainer className="space-y-5">
      <StaggerItem className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">ক্রেডিট ও বিলিং</h1>
          <p className="text-sm text-gray-500 mt-0.5">{pricingSubtitle}</p>
        </div>
        {user && (
          <button
            type="button"
            onClick={() => void loadBilling()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700 self-start sm:self-center disabled:opacity-60"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            রিফ্রেশ করুন
          </button>
        )}
      </StaggerItem>

      {/* Gateway Return Status Banner */}
      <AnimatePresence>
        {returnMessage && (
          <motion.div
            initial={{ opacity: 0, y: -8, scale: 0.99 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.24, ease: MOTION_EASE }}
            className={`p-4 rounded-2xl border text-sm flex items-start justify-between gap-3 ${returnMessage.tone}`}
          >
            <div className="flex items-start gap-2.5">
              <CheckCircle2 size={18} className="shrink-0 mt-0.5" />
              <span>{returnMessage.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setReturnBanner(null)}
              className="p-1 rounded-lg hover:bg-black/5 shrink-0"
            >
              <X size={16} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Low Balance Warning Banner */}
      {user && isLow && (
        <StaggerItem className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-sm text-rose-800 flex items-start gap-3">
          <AlertCircle size={18} className="shrink-0 mt-0.5 text-rose-600" />
          <div>
            <div className="font-bold">
              {isZero ? 'আপনার ক্রেডিট শেষ হয়ে গেছে!' : 'আপনার ক্রেডিট ব্যালেন্স কমে গেছে!'}
            </div>
            <p className="text-xs mt-0.5">
              {isZero
                ? 'AI Sales Agent রিপ্লাই সচল রাখতে অনুগ্রহ করে দ্রুত নতুন ক্রেডিট রিচার্জ করুন।'
                : `বর্তমান ব্যালেন্স ${displayAvailable.toLocaleString('en-US')} ক্রেডিট (সতর্কতা সীমা: ${warningThreshold})। নিরবচ্ছিন্ন সেবার জন্য রিচার্জ করুন।`}
            </p>
          </div>
        </StaggerItem>
      )}

      {/* Orange Balance Banner Card (preserved Phase 1 design + Bonus Credits & Unlimited AI) */}
      <StaggerItem className="hero-orange-card rounded-3xl p-6 text-white flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-5 sm:gap-6">
          <div>
            <div className="text-xs text-orange-100 mb-1">উপলব্ধ ক্রেডিট</div>
            <div className="flex flex-wrap items-center gap-2">
              <CountUpNumber
                value={displayAvailable}
                formatLocale
                className="text-3xl font-bold font-display"
              />
              {isUnlimitedAI ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/20 text-[11px] font-bold">
                  <InfinityIcon size={12} />
                  Unlimited AI
                </span>
              ) : isZero ? (
                <span className="px-2 py-0.5 rounded-full bg-rose-600 text-[11px] font-bold">
                  শেষ
                </span>
              ) : isLow ? (
                <span className="px-2 py-0.5 rounded-full bg-[#F43F5E] text-[11px] font-bold">
                  কম
                </span>
              ) : null}
            </div>
            <div className="text-[11px] text-orange-100 mt-1">
              {isUnlimitedAI
                ? balance?.unlimitedAIUntil
                  ? `মেয়াদ: ${balance.unlimitedAIUntil.slice(0, 10)}`
                  : 'আনলিমিটেড অ্যাক্সেস সক্রিয়'
                : 'সার্ভার-যাচাইকৃত ব্যালেন্স'}
            </div>
          </div>
          <div>
            <div className="text-xs text-orange-100 mb-1">মোট ক্রয়কৃত</div>
            <CountUpNumber
              value={displayPurchased}
              formatLocale
              className="text-3xl font-bold font-display"
            />
          </div>
          <div>
            <div className="text-xs text-orange-100 mb-1">মোট বোনাস</div>
            <CountUpNumber
              value={displayBonus}
              formatLocale
              className="text-3xl font-bold font-display"
            />
          </div>
          <div>
            <div className="text-xs text-orange-100 mb-1">মোট ব্যবহৃত</div>
            <CountUpNumber
              value={displayUsed}
              formatLocale
              className="text-3xl font-bold font-display"
            />
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            const preferred = packages.find((p) => p.popular) || packages[0] || null;
            setSelectedPkg(preferred);
            setCheckoutError('');
          }}
          className="px-5 py-3 rounded-xl bg-white text-[#C2410C] hover:bg-orange-50 text-sm font-bold whitespace-nowrap self-start md:self-center transition-colors shadow-sm"
        >
          ক্রেডিট কিনুন
        </button>
      </StaggerItem>

      {/* Real Gateway & Backend Configuration Notice */}
      {(!anyGatewayConfigured || !adminFirestoreReady) && (
        <div className="p-4 rounded-2xl bg-[#FFFBF0] border border-[#F3E5AB] text-sm text-[#92400E] flex items-start gap-3">
          <Info size={18} className="shrink-0 mt-0.5 text-[#B45309]" />
          <div className="space-y-1">
            <div className="font-semibold">পেমেন্ট গেটওয়ে কনফিগারেশন অপেক্ষমাণ</div>
            <p className="text-xs leading-relaxed">
              বর্তমানে কোনো পেমেন্ট গেটওয়ে সক্রিয় করা হয়নি। লাইভ রিচার্জ চালু করতে সুপার অ্যাডমিন সেটিংস থেকে{' '}
              {!adminFirestoreReady ? 'FIREBASE_ADMIN_* , ' : ''}
              {!gateways.uddoktapay.configured ? 'UDDOKTAPAY_API_KEY ও UDDOKTAPAY_BASE_URL' : ''}
              {!gateways.uddoktapay.configured && !gateways.bkash.configured ? ' অথবা ' : ''}
              {!gateways.bkash.configured
                ? 'BKASH_APP_KEY, BKASH_APP_SECRET, BKASH_USERNAME, BKASH_PASSWORD ও BKASH_BASE_URL'
                : ''}{' '}
              যুক্ত করুন (বিস্তারিত: <span className="font-mono">BILLING_SETUP.md</span>)।
            </p>
          </div>
        </div>
      )}

      {/* Server-Controlled Credit Packages (A–D) */}
      <StaggerItem>
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className="text-lg font-bold text-gray-900">ক্রেডিট প্যাকেজসমূহ</h2>
          <span className="text-xs text-gray-500">সার্ভার-নির্ধারিত মূল্য (BDT)</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {packages.map((pkg) => {
            const perCredit = (pkg.priceBdt / Math.max(1, pkg.credits)).toFixed(2);
            return (
              <div
                key={pkg.packageId}
                className={`bg-white rounded-2xl p-5 border flex flex-col justify-between gap-4 card-lift ${
                  pkg.popular ? 'border-[#D9571A] ring-1 ring-[#D9571A]/15' : 'border-gray-200 hover:border-[#FBCBB0]'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="w-9 h-9 rounded-xl bg-[#FFF5EE] text-[#D9571A] inline-flex items-center justify-center">
                      <Coins size={18} />
                    </span>
                    {pkg.popular ? (
                      <span className="text-[11px] font-bold text-[#D9571A]">জনপ্রিয়</span>
                    ) : (
                      <span className="text-[11px] font-medium text-gray-400">{pkg.label}</span>
                    )}
                  </div>
                  <div className="text-2xl font-bold font-display tabular-nums text-gray-900">
                    {pkg.credits.toLocaleString('en-US')} ক্রেডিট
                  </div>
                  <p className="text-xs text-gray-500 mt-1">{pkg.descriptionBn || pkg.labelBn}</p>
                  <div className="mt-3 text-xl font-bold tabular-nums text-gray-900">
                    ৳{pkg.priceBdt.toLocaleString('en-US')}
                  </div>
                  <p className="text-xs text-gray-500 mt-0.5">৳{perCredit} / ক্রেডিট</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedPkg(pkg);
                    setCheckoutError('');
                  }}
                  className={`w-full py-2.5 rounded-xl text-sm font-semibold transition-colors ${
                    pkg.popular
                      ? 'bg-[#D9571A] hover:bg-[#B8420E] text-white'
                      : 'bg-gray-100 hover:bg-[#FFF5EE] hover:text-[#D9571A] text-gray-900'
                  }`}
                >
                  নির্বাচন করুন
                </button>
              </div>
            );
          })}
        </div>
      </StaggerItem>

      {/* Tabbed Credit Usage Ledger & Payment History */}
      <StaggerItem className="bg-white rounded-2xl border border-gray-200/90 overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-gray-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-gray-900">ক্রেডিট লেজার ও পেমেন্ট ইতিহাস</h2>
            <p className="text-xs text-gray-500">
              সকল হিসাব সার্ভার-সাইড Firestore ট্রানজ্যাকশন দ্বারা সুরক্ষিত।
            </p>
          </div>
          <div className="inline-flex p-1 rounded-xl bg-gray-100 text-xs font-semibold self-start sm:self-center">
            <button
              type="button"
              onClick={() => setActiveHistoryTab('ledger')}
              className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-colors ${
                activeHistoryTab === 'ledger' ? 'text-gray-900' : 'text-gray-500 hover:text-gray-700'
              }`}
            >
              {activeHistoryTab === 'ledger' && (
                <motion.span
                  layoutId="billing-history-tab"
                  transition={MOTION_SPRING}
                  className="absolute inset-0 rounded-lg bg-white shadow-xs"
                />
              )}
              <span className="relative z-10 inline-flex items-center gap-1.5">
                <History size={14} />
                লেনদেন ({transactions.length})
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveHistoryTab('usage')}
              className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-colors ${
                activeHistoryTab === 'usage' ? 'text-gray-900' : 'text-gray-500 hover:text-gray-700'
              }`}
            >
              {activeHistoryTab === 'usage' && (
                <motion.span
                  layoutId="billing-history-tab"
                  transition={MOTION_SPRING}
                  className="absolute inset-0 rounded-lg bg-white shadow-xs"
                />
              )}
              <span className="relative z-10 inline-flex items-center gap-1.5">
                <Cpu size={14} />
                AI ব্যবহার ({aiUsageRecords.length})
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveHistoryTab('payments')}
              className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-colors ${
                activeHistoryTab === 'payments' ? 'text-gray-900' : 'text-gray-500 hover:text-gray-700'
              }`}
            >
              {activeHistoryTab === 'payments' && (
                <motion.span
                  layoutId="billing-history-tab"
                  transition={MOTION_SPRING}
                  className="absolute inset-0 rounded-lg bg-white shadow-xs"
                />
              )}
              <span className="relative z-10 inline-flex items-center gap-1.5">
                <CreditCard size={14} />
                পেমেন্ট ({payments.length})
              </span>
            </button>
          </div>
        </div>

        <AnimatePresence mode="wait" initial={false}>
        {activeHistoryTab === 'ledger' ? (
          <motion.div
            key="ledger"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.2, ease: MOTION_EASE }}
            className="overflow-x-auto"
          >
            <table className="w-full text-sm text-left">
              <thead className="bg-gray-50 text-xs font-semibold text-gray-500 border-b border-gray-100">
                <tr>
                  <th className="px-5 py-3">বিবরণ ও রেফারেন্স</th>
                  <th className="px-5 py-3 whitespace-nowrap">ধরন</th>
                  <th className="px-5 py-3 whitespace-nowrap">তারিখ ও সময়</th>
                  <th className="px-5 py-3 text-right whitespace-nowrap">ক্রেডিট</th>
                  <th className="px-5 py-3 text-right whitespace-nowrap">ব্যালেন্স</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {transactions.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-10 text-center text-sm text-gray-500">
                      এখনো কোনো ক্রেডিট লেনদেন রেকর্ড নেই। AI রিপ্লাই পাঠানো বা ক্রেডিট ক্রয় করলে এখানে দেখা যাবে।
                    </td>
                  </tr>
                ) : (
                  transactions.map((tx) => {
                    const typeInfo = TX_TYPE_LABEL[tx.type] || TX_TYPE_LABEL.adjustment;
                    return (
                      <tr key={tx.transactionId} className="hover:bg-gray-50/70">
                        <td className="px-5 py-3.5">
                          <div className="font-medium text-gray-900">{tx.description}</div>
                          <div className="text-[11px] font-mono text-gray-400 mt-0.5 truncate max-w-[260px]">
                            Ref: {tx.referenceId || tx.transactionId}
                          </div>
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${typeInfo.cls}`}>
                            {typeInfo.label}
                          </span>
                        </td>
                        <td className="px-5 py-3.5 text-xs text-gray-500 whitespace-nowrap">
                          {formatDateTimeBn(tx.createdAt)}
                        </td>
                        <td
                          className={`px-5 py-3.5 text-right font-bold tabular-nums whitespace-nowrap ${
                            tx.amount >= 0 ? 'text-emerald-700' : 'text-rose-600'
                          }`}
                        >
                          {tx.amount >= 0 ? `+${tx.amount}` : tx.amount}
                        </td>
                        <td className="px-5 py-3.5 text-right tabular-nums text-gray-700 whitespace-nowrap">
                          {tx.balanceAfter.toLocaleString('en-US')}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </motion.div>
        ) : activeHistoryTab === 'usage' ? (
          <motion.div
            key="usage"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.2, ease: MOTION_EASE }}
            className="overflow-x-auto"
          >
            <div className="px-5 py-2.5 bg-gray-50/70 border-b border-gray-100 text-xs text-gray-600 flex items-center gap-2">
              <Cpu size={14} className="text-[#D9571A]" />
              <span>
                মোট ব্যবহৃত টোকেন: <strong className="tabular-nums">{aiTotalTokens.toLocaleString('en-US')}</strong>
              </span>
            </div>
            <table className="w-full text-sm text-left">
              <thead className="bg-gray-50 text-xs font-semibold text-gray-500 border-b border-gray-100">
                <tr>
                  <th className="px-5 py-3">মডেল ও প্রোভাইডার</th>
                  <th className="px-5 py-3 whitespace-nowrap">উদ্দেশ্য</th>
                  <th className="px-5 py-3 whitespace-nowrap">তারিখ ও সময়</th>
                  <th className="px-5 py-3 text-right whitespace-nowrap">টোকেন (In / Out)</th>
                  <th className="px-5 py-3 text-right whitespace-nowrap">ক্রেডিট চার্জ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {aiUsageRecords.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-10 text-center text-sm text-gray-500">
                      এখনো কোনো AI ব্যবহারের রেকর্ড নেই।
                    </td>
                  </tr>
                ) : (
                  aiUsageRecords.map((r) => (
                    <tr key={r.usageId} className="hover:bg-gray-50/70">
                      <td className="px-5 py-3.5">
                        <div className="font-semibold uppercase text-xs text-gray-900">{r.provider}</div>
                        <div className="text-[11px] font-mono text-gray-400">{r.model}</div>
                      </td>
                      <td className="px-5 py-3.5 text-xs text-gray-700 whitespace-nowrap">
                        {r.purpose === 'saas_assistant' ? 'AI Assistant' : 'Sales Agent'}
                      </td>
                      <td className="px-5 py-3.5 text-xs text-gray-500 whitespace-nowrap">
                        {formatDateTimeBn(r.createdAt)}
                      </td>
                      <td className="px-5 py-3.5 text-right text-xs tabular-nums text-gray-700 whitespace-nowrap">
                        <div className="font-semibold">{r.totalTokens.toLocaleString('en-US')}</div>
                        <div className="text-[10px] text-gray-400">
                          {r.inputTokens} / {r.outputTokens}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 text-right font-bold tabular-nums text-gray-900 whitespace-nowrap">
                        {typeof r.creditsCharged === 'number' ? r.creditsCharged : '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </motion.div>
        ) : (
          <motion.div
            key="payments"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.2, ease: MOTION_EASE }}
            className="overflow-x-auto"
          >
            <table className="w-full text-sm text-left">
              <thead className="bg-gray-50 text-xs font-semibold text-gray-500 border-b border-gray-100">
                <tr>
                  <th className="px-5 py-3">পেমেন্ট রেফারেন্স</th>
                  <th className="px-5 py-3 whitespace-nowrap">গেটওয়ে</th>
                  <th className="px-5 py-3 whitespace-nowrap">তারিখ ও সময়</th>
                  <th className="px-5 py-3 text-right whitespace-nowrap">ক্রেডিট</th>
                  <th className="px-5 py-3 text-right whitespace-nowrap">টাকা (৳)</th>
                  <th className="px-5 py-3 whitespace-nowrap">স্ট্যাটাস</th>
                  <th className="px-5 py-3 text-right whitespace-nowrap">অ্যাকশন</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {payments.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-5 py-10 text-center text-sm text-gray-500">
                      এখনো কোনো পেমেন্ট রেকর্ড নেই।
                    </td>
                  </tr>
                ) : (
                  payments.map((pay) => {
                    const badge = PAYMENT_STATUS_BADGE[pay.paymentStatus] || PAYMENT_STATUS_BADGE.pending;
                    const canVerify =
                      pay.paymentStatus === 'pending' || pay.paymentStatus === 'processing';
                    return (
                      <tr key={pay.paymentId} className="hover:bg-gray-50/70">
                        <td className="px-5 py-3.5">
                          <div className="font-mono text-xs font-semibold text-gray-900">
                            {pay.paymentReference}
                          </div>
                          {pay.gatewayTransactionId && (
                            <div className="text-[11px] font-mono text-gray-400 mt-0.5">
                              TrxID: {pay.gatewayTransactionId}
                            </div>
                          )}
                        </td>
                        <td className="px-5 py-3.5 text-xs font-semibold text-gray-700 whitespace-nowrap uppercase">
                          {pay.gateway === 'bkash' ? 'bKash' : 'UddoktaPay'}
                        </td>
                        <td className="px-5 py-3.5 text-xs text-gray-500 whitespace-nowrap">
                          {formatDateTimeBn(pay.createdAt)}
                        </td>
                        <td className="px-5 py-3.5 text-right font-semibold tabular-nums text-gray-900 whitespace-nowrap">
                          {pay.credits.toLocaleString('en-US')}
                        </td>
                        <td className="px-5 py-3.5 text-right tabular-nums text-gray-700 whitespace-nowrap">
                          ৳{pay.amount.toLocaleString('en-US')}
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap">
                          <span className={`px-2.5 py-0.5 rounded-full border text-xs font-semibold ${badge.cls}`}>
                            {badge.label}
                          </span>
                        </td>
                        <td className="px-5 py-3.5 text-right whitespace-nowrap">
                          {canVerify ? (
                            <button
                              type="button"
                              disabled={verifyingPaymentId === pay.paymentId}
                              onClick={() => void handleVerifyPayment(pay.paymentId)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-gray-200 hover:bg-gray-100 text-xs font-semibold text-gray-700 disabled:opacity-60"
                            >
                              {verifyingPaymentId === pay.paymentId ? (
                                <Loader2 size={12} className="animate-spin" />
                              ) : (
                                <RefreshCw size={12} />
                              )}
                              যাচাই
                            </button>
                          ) : (
                            <span className="text-xs text-gray-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </motion.div>
        )}
        </AnimatePresence>
      </StaggerItem>

      {/* Checkout Modal (Real UddoktaPay & bKash Selection) */}
      <AnimatedModal
        open={selectedPkg !== null}
        onClose={() => {
          setSelectedPkg(null);
          setCheckoutError('');
        }}
        maxWidthClass="max-w-md"
        ariaLabel="ক্রেডিট চেকআউট"
      >
        {selectedPkg && (
          <div className="bg-white rounded-2xl border border-gray-200 w-full p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-gray-900">
                  {selectedPkg.credits.toLocaleString('en-US')} ক্রেডিট ক্রয়
                </h3>
                <p className="text-xs text-gray-500">{selectedPkg.labelBn}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedPkg(null);
                  setCheckoutError('');
                }}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 transition-colors"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-4 rounded-xl bg-gray-50 border border-gray-100 flex items-center justify-between">
              <span className="text-sm text-gray-600">প্রদেয় মূল্য (সার্ভার-নির্ধারিত)</span>
              <span className="text-2xl font-bold font-display tabular-nums text-gray-900">
                ৳{selectedPkg.priceBdt.toLocaleString('en-US')}
              </span>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-gray-700">পেমেন্ট গেটওয়ে নির্বাচন করুন</div>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedGateway('uddoktapay');
                    setCheckoutError('');
                  }}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    selectedGateway === 'uddoktapay'
                      ? 'border-[#D9571A] bg-[#FFF5EE] shadow-xs'
                      : 'border-gray-200 hover:border-gray-300'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-sm font-bold text-gray-900">
                    <Wallet size={15} className="text-[#D9571A]" />
                    UddoktaPay
                  </div>
                  <div className="text-[11px] text-gray-500 mt-1">
                    {gateways.uddoktapay.configured
                      ? gateways.uddoktapay.mode === 'sandbox'
                        ? 'স্যান্ডবক্স প্রস্তুত'
                        : 'লাইভ প্রস্তুত'
                      : 'কনফিগার করা নেই'}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setSelectedGateway('bkash');
                    setCheckoutError('');
                  }}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    selectedGateway === 'bkash'
                      ? 'border-[#E2136E] bg-pink-50/70 shadow-xs'
                      : 'border-gray-200 hover:border-gray-300'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-sm font-bold text-gray-900">
                    <CreditCard size={15} className="text-[#E2136E]" />
                    bKash
                  </div>
                  <div className="text-[11px] text-gray-500 mt-1">
                    {gateways.bkash.configured
                      ? gateways.bkash.mode === 'sandbox'
                        ? 'স্যান্ডবক্স প্রস্তুত'
                        : 'লাইভ প্রস্তুত'
                      : 'কনফিগার করা নেই'}
                  </div>
                </button>
              </div>
            </div>

            <AnimatePresence>
              {checkoutError && (
                <motion.div
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.18 }}
                  className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2"
                >
                  <AlertCircle size={15} className="shrink-0 mt-0.5 text-rose-600" />
                  <span>{checkoutError}</span>
                </motion.div>
              )}
            </AnimatePresence>

            <div className="flex items-start gap-2 text-[11px] text-gray-500">
              <ShieldCheck size={14} className="shrink-0 mt-0.5 text-emerald-600" />
              <span>
                পেমেন্ট সম্পন্ন হওয়ার পর সার্ভার-টু-সার্ভার যাচাই ছাড়া কোনো ক্রেডিট যুক্ত হবে না। ডুপ্লিকেট কলব্যাকে কখনোই ডাবল ক্রেডিট বা ডাবল চার্জ হবে না।
              </span>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setSelectedPkg(null);
                  setCheckoutError('');
                }}
                className="flex-1 py-2.5 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700 hover:bg-gray-50 transition-colors"
              >
                বাতিল
              </button>
              <button
                type="button"
                disabled={checkingOut}
                onClick={() => void handleCheckout()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold disabled:opacity-60 transition-colors"
              >
                {checkingOut ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    প্রস্তুত হচ্ছে...
                  </>
                ) : (
                  <>
                    পেমেন্টে যান
                    <ExternalLink size={14} />
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </AnimatedModal>
    </StaggerContainer>
  );
}
