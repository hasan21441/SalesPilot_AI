import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Building2,
  CalendarClock,
  Check,
  CheckCircle2,
  Coins,
  Copy,
  Cpu,
  CreditCard,
  ExternalLink,
  History,
  Infinity as InfinityIcon,
  Info,
  Layers,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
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
  submitManualBillingPayment,
  verifyTenantPaymentStatus,
  type BillingCreditBalance,
  type BillingCreditTransaction,
  type BillingPackage,
  type BillingPaymentRecord,
  type GatewayReadiness,
  type ManualBillingConfig,
  type PaymentGatewayId,
  type PaymentStatus,
  type SubscriptionPlanConfig,
  type TenantSubscriptionSummary,
  type UserAIUsageRecord,
  type UserCreditPricingSettings,
} from '../services/billingClient';

const PAYMENT_STATUS_BADGE: Record<PaymentStatus, { label: string; cls: string }> = {
  completed: {
    label: 'অনুমোদিত / সম্পন্ন',
    cls: 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
  },
  pending: {
    label: 'যাচাই অপেক্ষমাণ',
    cls: 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800',
  },
  processing: {
    label: 'প্রসেসিং',
    cls: 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800',
  },
  rejected: {
    label: 'প্রত্যাখ্যাত',
    cls: 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800',
  },
  failed: {
    label: 'ব্যর্থ',
    cls: 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800',
  },
  cancelled: {
    label: 'বাতিল',
    cls: 'bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700',
  },
  expired: {
    label: 'মেয়াদোত্তীর্ণ',
    cls: 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 border-gray-200 dark:border-gray-700',
  },
};

const TX_TYPE_LABEL: Record<string, { label: string; cls: string }> = {
  purchase: { label: 'ক্রয়', cls: 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50' },
  manual_recharge: { label: 'ম্যানুয়াল রিচার্জ', cls: 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50' },
  bonus_credit: { label: 'বোনাস ক্রেডিট', cls: 'text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50' },
  subscription_allocation: { label: 'প্ল্যান ক্রেডিট', cls: 'text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/50' },
  deduction: { label: 'AI ব্যবহার', cls: 'text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/50' },
  ai_usage: { label: 'AI ব্যবহার', cls: 'text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/50' },
  admin_deduction: { label: 'অ্যাডমিন কর্তন', cls: 'text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/50' },
  refund: { label: 'রিফান্ড', cls: 'text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/50' },
  adjustment: { label: 'অ্যাডজাস্টমেন্ট', cls: 'text-purple-700 dark:text-purple-300 bg-purple-50 dark:bg-purple-950/50' },
};

const GATEWAY_LABEL: Record<PaymentGatewayId, string> = {
  uddoktapay: 'UddoktaPay',
  bkash: 'bKash Online',
  bkash_manual: 'bKash Manual',
  nagad_manual: 'Nagad Manual',
  bank_manual: 'Bank Transfer',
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

type CheckoutTarget =
  | { kind: 'credits'; pkg: BillingPackage }
  | { kind: 'subscription'; plan: SubscriptionPlanConfig; cycle: 'monthly' | 'yearly' };

export function BillingView() {
  const { user, tenant, language, setTenant, showToast } = useApp();
  const bn = language === 'bn';

  const [loading, setLoading] = useState(false);
  const [balance, setBalance] = useState<BillingCreditBalance | null>(null);
  const [packages, setPackages] = useState<BillingPackage[]>([]);
  const [subscriptionPlans, setSubscriptionPlans] = useState<SubscriptionPlanConfig[]>([]);
  const [subscription, setSubscription] = useState<TenantSubscriptionSummary | null>(null);
  const [manualConfig, setManualConfig] = useState<ManualBillingConfig | null>(null);
  const [planCycle, setPlanCycle] = useState<'monthly' | 'yearly'>('monthly');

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

  // Checkout / Manual payment modal state
  const [checkoutTarget, setCheckoutTarget] = useState<CheckoutTarget | null>(null);
  const [checkoutTab, setCheckoutTab] = useState<'manual' | 'online'>('manual');
  const [selectedGateway, setSelectedGateway] = useState<'uddoktapay' | 'bkash'>('uddoktapay');
  const [manualMethod, setManualMethod] = useState<'bkash_manual' | 'nagad_manual' | 'bank_manual'>('bkash_manual');
  const [customerName, setCustomerName] = useState('');
  const [senderNumber, setSenderNumber] = useState('');
  const [txId, setTxId] = useState('');
  const [copiedKey, setCopiedKey] = useState('');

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
        if (summary.subscriptionPlans) setSubscriptionPlans(summary.subscriptionPlans);
        if (summary.subscription) setSubscription(summary.subscription);
        if (summary.manualConfig) setManualConfig(summary.manualConfig);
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
        setTenant((prev) => ({
          ...prev,
          availableCredits: mergedBalance.availableCredits,
          totalCreditsUsed: mergedBalance.totalUsed,
        }));
      } else {
        const [pub, manualRes] = await Promise.all([
          fetchPublicBillingPackages(),
          fetch('/api/billing/manual-config', { cache: 'no-store' })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null),
        ]);
        setPackages(pub.packages);
        setGateways(pub.gateways);
        setAdminFirestoreReady(pub.adminFirestoreConfigured);
        if (manualRes?.manualConfig) setManualConfig(manualRes.manualConfig);
        if (Array.isArray(manualRes?.subscriptionPlans)) setSubscriptionPlans(manualRes.subscriptionPlans);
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

  useEffect(() => {
    if (tenant.ownerName && !customerName) {
      setCustomerName(tenant.ownerName);
    }
  }, [tenant.ownerName, customerName]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const paymentStatus = params.get('payment');
    const ref = params.get('ref') || '';
    if (paymentStatus) {
      setReturnBanner({ status: paymentStatus, ref });
      setActiveHistoryTab('payments');
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

  const displayAvailable = balance ? balance.availableCredits : tenant.availableCredits;
  const displayPurchased = balance ? balance.totalPurchased : 0;
  const displayBonus = balance ? balance.totalBonusCredits || 0 : 0;
  const displayUsed = balance ? balance.totalUsed : tenant.totalCreditsUsed;
  const isUnlimitedAI = Boolean(balance?.unlimitedAIActive || tenant.unlimitedAI);
  const warningThreshold = creditPricing?.lowBalanceWarningThreshold || 100;
  const isLow = !isUnlimitedAI && (lowBalanceWarningServer || displayAvailable < warningThreshold);
  const isZero = !isUnlimitedAI && displayAvailable === 0;

  const manualChannelsAvailable = Boolean(
    manualConfig?.manualEnabled &&
      (manualConfig.bkash.enabled || manualConfig.nagad.enabled || manualConfig.bankTransfer.enabled)
  );
  const anyGatewayConfigured = gateways.uddoktapay.configured || gateways.bkash.configured;

  const openCheckout = (target: CheckoutTarget) => {
    setCheckoutTarget(target);
    setCheckoutError('');
    setTxId('');
    if (target.kind === 'subscription') {
      setCheckoutTab('manual');
    } else {
      setCheckoutTab(manualChannelsAvailable || !anyGatewayConfigured ? 'manual' : 'online');
    }
    if (manualConfig) {
      if (manualConfig.bkash.enabled) setManualMethod('bkash_manual');
      else if (manualConfig.nagad.enabled) setManualMethod('nagad_manual');
      else if (manualConfig.bankTransfer.enabled) setManualMethod('bank_manual');
    }
  };

  const handleCopy = (key: string, val: string) => {
    if (!val) return;
    void navigator.clipboard.writeText(val);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(''), 1800);
  };

  const handleOnlineCheckout = async () => {
    if (!checkoutTarget || checkoutTarget.kind !== 'credits') return;
    if (!user) {
      setCheckoutError('ক্রেডিট কেনার আগে অনুগ্রহ করে আপনার অ্যাকাউন্টে লগইন করুন।');
      return;
    }
    setCheckingOut(true);
    setCheckoutError('');
    try {
      const res = await initiateCreditCheckout({
        packageId: checkoutTarget.pkg.packageId,
        gateway: selectedGateway,
      });
      if (!res.ok || !res.paymentUrl) {
        setCheckoutError(res.error || 'পেমেন্ট সেশন তৈরি করা যায়নি।');
        return;
      }
      window.location.assign(res.paymentUrl);
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'পেমেন্ট শুরু করতে সমস্যা হয়েছে।');
    } finally {
      setCheckingOut(false);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkoutTarget) return;
    if (!user) {
      setCheckoutError('পেমেন্ট জমা দেওয়ার আগে অনুগ্রহ করে লগইন করুন।');
      return;
    }
    if (senderNumber.trim().length < 6) {
      setCheckoutError('সঠিক প্রেরক মোবাইল বা ব্যাংক অ্যাকাউন্ট নম্বর দিন।');
      return;
    }
    if (txId.trim().length < 4) {
      setCheckoutError('সঠিক Transaction ID (TxID) লিখুন।');
      return;
    }
    setCheckingOut(true);
    setCheckoutError('');
    try {
      const res = await submitManualBillingPayment({
        method: manualMethod,
        paymentTargetType: checkoutTarget.kind,
        packageId: checkoutTarget.kind === 'credits' ? checkoutTarget.pkg.packageId : undefined,
        subscriptionPlanId: checkoutTarget.kind === 'subscription' ? checkoutTarget.plan.planId : undefined,
        billingCycle: checkoutTarget.kind === 'subscription' ? checkoutTarget.cycle : undefined,
        customerName: customerName.trim() || tenant.ownerName || 'Customer',
        senderNumber: senderNumber.trim(),
        txId: txId.trim(),
      });
      if (!res.ok) {
        setCheckoutError(res.error || 'ম্যানুয়াল পেমেন্ট জমা দেওয়া যায়নি।');
        return;
      }
      showToast(
        bn
          ? 'পেমেন্ট তথ্য জমা হয়েছে! অ্যাডমিন যাচাই করার পর ক্রেডিট ও প্ল্যান সক্রিয় হবে।'
          : 'Payment submitted! Credits/subscription will activate once verified by admin.',
        'success'
      );
      setCheckoutTarget(null);
      setSenderNumber('');
      setTxId('');
      setActiveHistoryTab('payments');
      await loadBilling();
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'পেমেন্ট জমা ব্যর্থ হয়েছে।');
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

  const pricingSubtitle = useMemo(() => {
    if (!user) return 'ক্রেডিট ও সাবস্ক্রিপশন প্ল্যান দেখুন (কিনতে লগইন করুন)।';
    if (isUnlimitedAI) {
      return balance?.unlimitedAIUntil
        ? `আপনার অ্যাকাউন্টে আনলিমিটেড AI চালু আছে (মেয়াদ: ${balance.unlimitedAIUntil.slice(0, 10)})।`
        : 'আপনার অ্যাকাউন্টে আনলিমিটেড AI সুবিধা চালু আছে।';
    }
    const sales = creditPricing?.salesAgent;
    if (sales && sales.enabled) {
      return `Sales Agent: প্রতি সফল রিপ্লাইয়ে ন্যূনতম ${sales.minChargePerRequest} ক্রেডিট (সার্ভার-যাচাইকৃত)।`;
    }
    return 'সার্ভার-যাচাইকৃত ক্রেডিট, সাবস্ক্রিপশন ও বিলিং হিসাব।';
  }, [user, isUnlimitedAI, balance?.unlimitedAIUntil, creditPricing]);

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
        text: `পেমেন্ট প্রক্রিয়া বাতিল করা হয়েছে${returnBanner.ref ? ` (রেফারেন্স: ${returnBanner.ref})` : ''}।`,
      };
    }
    return {
      tone: 'bg-amber-50 border-amber-200 text-amber-900',
      text: `পেমেন্ট স্ট্যাটাস: ${returnBanner.status}${returnBanner.ref ? ` (${returnBanner.ref})` : ''}।`,
    };
  }, [returnBanner]);

  const targetPriceBdt = checkoutTarget
    ? checkoutTarget.kind === 'credits'
      ? checkoutTarget.pkg.priceBdt
      : checkoutTarget.cycle === 'yearly'
      ? checkoutTarget.plan.yearlyPriceBdt
      : checkoutTarget.plan.monthlyPriceBdt
    : 0;

  const targetCredits = checkoutTarget
    ? checkoutTarget.kind === 'credits'
      ? checkoutTarget.pkg.credits
      : checkoutTarget.plan.includedCredits
    : 0;

  const activeSubPlanName =
    subscription?.planName || tenant.subscriptionPlanName || tenant.planId || 'Starter';
  const activeSubStatus = subscription?.status || tenant.subscriptionStatus || 'active';
  const activeSubExpires = subscription?.expiresAt || tenant.subscriptionExpiresAt || '';
  const activeMaxPages = subscription?.maxFacebookPages || tenant.maxFacebookPages || 2;

  return (
    <StaggerContainer className="space-y-6">
      <StaggerItem className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
            {bn ? 'ক্রেডিট ও সাবস্ক্রিপশন বিলিং' : 'Credits & Subscription Billing'}
          </h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5">{pricingSubtitle}</p>
        </div>
        {user && (
          <button
            type="button"
            onClick={() => void loadBilling()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#171A21] hover:bg-gray-50 dark:hover:bg-gray-800 text-xs font-semibold text-gray-700 dark:text-gray-200 self-start sm:self-center disabled:opacity-60"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            {bn ? 'রিফ্রেশ করুন' : 'Refresh'}
          </button>
        )}
      </StaggerItem>

      <AnimatePresence>
        {returnMessage && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.24, ease: MOTION_EASE }}
            className={`p-4 rounded-2xl border text-sm flex items-start justify-between gap-3 ${returnMessage.tone}`}
          >
            <div className="flex items-start gap-2.5">
              <CheckCircle2 size={18} className="shrink-0 mt-0.5" />
              <span>{returnMessage.text}</span>
            </div>
            <button type="button" onClick={() => setReturnBanner(null)} className="p-1 rounded-lg hover:bg-black/5 shrink-0">
              <X size={16} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {user && isLow && (
        <StaggerItem className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-sm text-rose-800 dark:text-rose-200 flex items-start gap-3">
          <AlertCircle size={18} className="shrink-0 mt-0.5 text-rose-600" />
          <div>
            <div className="font-bold">
              {isZero ? 'আপনার ক্রেডিট শেষ হয়ে গেছে!' : 'আপনার ক্রেডিট ব্যালেন্স কমে গেছে!'}
            </div>
            <p className="text-xs mt-0.5">
              {isZero
                ? 'AI Sales Agent রিপ্লাই সচল রাখতে অনুগ্রহ করে দ্রুত নতুন ক্রেডিট রিচার্জ করুন।'
                : `বর্তমান ব্যালেন্স ${displayAvailable.toLocaleString('en-US')} ক্রেডিট (সতর্কতা সীমা: ${warningThreshold})।`}
            </p>
          </div>
        </StaggerItem>
      )}

      {/* Credit Balance Banner Card */}
      <StaggerItem className="hero-orange-card rounded-3xl p-6 text-white flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-5 sm:gap-6">
          <div>
            <div className="text-xs text-orange-100 mb-1">উপলব্ধ ক্রেডিট</div>
            <div className="flex flex-wrap items-center gap-2">
              <CountUpNumber value={displayAvailable} formatLocale className="text-3xl font-bold font-display tabular-nums" />
              {isUnlimitedAI ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/20 text-[11px] font-bold">
                  <InfinityIcon size={12} />
                  Unlimited AI
                </span>
              ) : isZero ? (
                <span className="px-2 py-0.5 rounded-full bg-rose-600 text-[11px] font-bold">শেষ</span>
              ) : isLow ? (
                <span className="px-2 py-0.5 rounded-full bg-[#F43F5E] text-[11px] font-bold">কম</span>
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
            <CountUpNumber value={displayPurchased} formatLocale className="text-3xl font-bold font-display tabular-nums" />
          </div>
          <div>
            <div className="text-xs text-orange-100 mb-1">মোট বোনাস</div>
            <CountUpNumber value={displayBonus} formatLocale className="text-3xl font-bold font-display tabular-nums" />
          </div>
          <div>
            <div className="text-xs text-orange-100 mb-1">মোট ব্যবহৃত</div>
            <CountUpNumber value={displayUsed} formatLocale className="text-3xl font-bold font-display tabular-nums" />
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            const preferred = packages.find((p) => p.popular) || packages[0] || null;
            if (preferred) openCheckout({ kind: 'credits', pkg: preferred });
          }}
          className="px-5 py-3 rounded-xl bg-white text-[#C2410C] hover:bg-orange-50 text-sm font-bold whitespace-nowrap self-start md:self-center transition-colors shadow-sm"
        >
          ক্রেডিট কিনুন
        </button>
      </StaggerItem>

      {/* Active Subscription Summary */}
      {user && (
        <StaggerItem className="bg-white dark:bg-[#171A21] rounded-2xl border border-gray-200/90 dark:border-gray-800 p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#FFF5EE] dark:bg-orange-950/50 text-[#D9571A] flex items-center justify-center shrink-0">
              <Layers size={19} />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-gray-900 dark:text-white">
                  {bn ? 'বর্তমান সাবস্ক্রিপশন:' : 'Current Subscription:'} {activeSubPlanName}
                </h2>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-semibold capitalize ${
                    activeSubStatus === 'active'
                      ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                      : activeSubStatus === 'expired'
                      ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
                      : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300'
                  }`}
                >
                  {activeSubStatus}
                </span>
              </div>
              <div className="text-xs text-gray-500 dark:text-gray-400 mt-1 flex flex-wrap items-center gap-3 tabular-nums">
                <span className="inline-flex items-center gap-1">
                  <CalendarClock size={13} />
                  {activeSubExpires
                    ? `${bn ? 'মেয়াদ:' : 'Expires:'} ${activeSubExpires.slice(0, 10)}`
                    : bn ? 'ফ্রি / সীমাহীন' : 'Ongoing'}
                </span>
                <span>•</span>
                <span>
                  {bn ? 'সর্বোচ্চ Facebook পেজ:' : 'Max Facebook Pages:'}{' '}
                  <strong className="text-gray-800 dark:text-gray-200">{activeMaxPages}</strong>
                </span>
              </div>
            </div>
          </div>
          {manualChannelsAvailable && (
            <span className="text-xs font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 px-3 py-1.5 rounded-xl">
              {bn ? 'bKash / Nagad / ব্যাংক ম্যানুয়াল পেমেন্ট সচল' : 'Manual bKash / Nagad / Bank Active'}
            </span>
          )}
        </StaggerItem>
      )}

      {/* Subscription Plans Section */}
      {subscriptionPlans.length > 0 && (
        <StaggerItem>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
            <div>
              <h2 className="text-lg font-bold text-gray-900 dark:text-white">
                {bn ? 'সাবস্ক্রিপশন প্ল্যানসমূহ' : 'Subscription Plans'}
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {bn
                  ? 'মাসিক বা বাৎসরিক প্ল্যান নির্বাচন করে পেমেন্ট সাবমিট করুন।'
                  : 'Choose a monthly or yearly plan and submit payment verification.'}
              </p>
            </div>
            <div className="inline-flex p-1 rounded-xl bg-gray-100 dark:bg-gray-800 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setPlanCycle('monthly')}
                className={`px-3 py-1.5 rounded-lg transition-colors ${
                  planCycle === 'monthly'
                    ? 'bg-white dark:bg-[#171A21] text-gray-900 dark:text-white shadow-xs'
                    : 'text-gray-500 dark:text-gray-400'
                }`}
              >
                {bn ? 'মাসিক' : 'Monthly'}
              </button>
              <button
                type="button"
                onClick={() => setPlanCycle('yearly')}
                className={`px-3 py-1.5 rounded-lg transition-colors ${
                  planCycle === 'yearly'
                    ? 'bg-white dark:bg-[#171A21] text-gray-900 dark:text-white shadow-xs'
                    : 'text-gray-500 dark:text-gray-400'
                }`}
              >
                {bn ? 'বাৎসরিক (সাশ্রয়ী)' : 'Yearly'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {subscriptionPlans.map((plan) => {
              const price = planCycle === 'yearly' ? plan.yearlyPriceBdt : plan.monthlyPriceBdt;
              const isCurrent = (subscription?.planId || tenant.planId) === plan.planId;
              return (
                <div
                  key={plan.planId}
                  className={`bg-white dark:bg-[#171A21] rounded-2xl p-5 border flex flex-col justify-between gap-4 ${
                    plan.popular
                      ? 'border-[#D9571A] ring-1 ring-[#D9571A]/20'
                      : 'border-gray-200 dark:border-gray-800'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className="text-base font-bold text-gray-900 dark:text-white">
                          {bn ? plan.nameBn || plan.name : plan.name}
                        </h3>
                        <p className="text-[11px] text-gray-500 dark:text-gray-400 tabular-nums">
                          {plan.includedCredits.toLocaleString('en-US')} credits · Max {plan.maxFacebookPages} FB pages
                        </p>
                      </div>
                      {plan.popular && (
                        <span className="px-2 py-0.5 rounded-md bg-[#FFF5EE] dark:bg-orange-950/50 text-[#D9571A] text-[11px] font-bold">
                          {bn ? 'জনপ্রিয়' : 'Popular'}
                        </span>
                      )}
                    </div>
                    <div className="text-2xl font-bold font-display tabular-nums text-gray-900 dark:text-white">
                      {price <= 0 ? (bn ? 'ফ্রি' : 'Free') : `৳${price.toLocaleString('en-US')}`}
                      {price > 0 && (
                        <span className="text-xs font-normal text-gray-500 dark:text-gray-400">
                          /{planCycle === 'yearly' ? (bn ? 'বছর' : 'yr') : bn ? 'মাস' : 'mo'}
                        </span>
                      )}
                    </div>
                    <ul className="space-y-1.5 text-xs text-gray-600 dark:text-gray-300">
                      {(plan.features || []).slice(0, 5).map((feat) => (
                        <li key={feat} className="flex items-start gap-2">
                          <Check size={14} className="text-emerald-600 shrink-0 mt-0.5" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <button
                    type="button"
                    disabled={price <= 0}
                    onClick={() => openCheckout({ kind: 'subscription', plan, cycle: planCycle })}
                    className={`w-full py-2.5 rounded-xl text-sm font-semibold transition-colors disabled:opacity-50 ${
                      isCurrent
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                        : plan.popular
                        ? 'bg-[#D9571A] hover:bg-[#B8420E] text-white'
                        : 'bg-gray-100 dark:bg-gray-800 hover:bg-[#FFF5EE] dark:hover:bg-orange-950/40 hover:text-[#D9571A] text-gray-900 dark:text-gray-100'
                    }`}
                  >
                    {price <= 0
                      ? bn ? 'ডিফল্ট ফ্রি প্ল্যান' : 'Default Free Plan'
                      : isCurrent
                      ? bn ? 'নবায়ন করুন (Renew)' : 'Renew Plan'
                      : bn ? 'আপগ্রেড / কিনুন' : 'Upgrade / Subscribe'}
                  </button>
                </div>
              );
            })}
          </div>
        </StaggerItem>
      )}

      {/* Manual Payment Channels Instructions Card */}
      {manualChannelsAvailable && manualConfig && (
        <StaggerItem className="bg-white dark:bg-[#171A21] rounded-2xl border border-gray-200/90 dark:border-gray-800 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-gray-900 dark:text-white">
                {bn ? 'ম্যানুয়াল পেমেন্ট (bKash / Nagad / ব্যাংক ট্রান্সফার)' : 'Manual Payment Channels (bKash / Nagad / Bank)'}
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                {bn ? manualConfig.instructionsBn : manualConfig.instructionsEn}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            {manualConfig.bkash.enabled && (
              <div className="rounded-xl border border-pink-200 dark:border-pink-900/60 bg-pink-50/40 dark:bg-pink-950/20 p-4 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#E2136E]">
                    <Smartphone size={14} /> bKash ({manualConfig.bkash.accountType})
                  </span>
                  {manualConfig.bkash.number && (
                    <button
                      type="button"
                      onClick={() => handleCopy('bkash', manualConfig.bkash.number)}
                      className="text-[11px] font-semibold text-gray-600 dark:text-gray-300 inline-flex items-center gap-1 hover:text-gray-900"
                    >
                      {copiedKey === 'bkash' ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                      {copiedKey === 'bkash' ? 'Copied' : 'Copy'}
                    </button>
                  )}
                </div>
                <div className="text-base font-bold font-mono text-gray-900 dark:text-white tabular-nums">
                  {manualConfig.bkash.number || 'Not set'}
                </div>
                <div className="text-xs text-gray-500 dark:text-gray-400">{manualConfig.bkash.accountName}</div>
              </div>
            )}

            {manualConfig.nagad.enabled && (
              <div className="rounded-xl border border-orange-200 dark:border-orange-900/60 bg-orange-50/40 dark:bg-orange-950/20 p-4 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#F97316]">
                    <Smartphone size={14} /> Nagad ({manualConfig.nagad.accountType})
                  </span>
                  {manualConfig.nagad.number && (
                    <button
                      type="button"
                      onClick={() => handleCopy('nagad', manualConfig.nagad.number)}
                      className="text-[11px] font-semibold text-gray-600 dark:text-gray-300 inline-flex items-center gap-1 hover:text-gray-900"
                    >
                      {copiedKey === 'nagad' ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                      {copiedKey === 'nagad' ? 'Copied' : 'Copy'}
                    </button>
                  )}
                </div>
                <div className="text-base font-bold font-mono text-gray-900 dark:text-white tabular-nums">
                  {manualConfig.nagad.number || 'Not set'}
                </div>
                <div className="text-xs text-gray-500 dark:text-gray-400">{manualConfig.nagad.accountName}</div>
              </div>
            )}

            {manualConfig.bankTransfer.enabled && (
              <div className="rounded-xl border border-sky-200 dark:border-sky-900/60 bg-sky-50/40 dark:bg-sky-950/20 p-4 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-sky-700 dark:text-sky-300">
                    <Building2 size={14} /> {manualConfig.bankTransfer.bankName || 'Bank Transfer'}
                  </span>
                  {manualConfig.bankTransfer.accountNumber && (
                    <button
                      type="button"
                      onClick={() => handleCopy('bank', manualConfig.bankTransfer.accountNumber)}
                      className="text-[11px] font-semibold text-gray-600 dark:text-gray-300 inline-flex items-center gap-1 hover:text-gray-900"
                    >
                      {copiedKey === 'bank' ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                      {copiedKey === 'bank' ? 'Copied' : 'Copy'}
                    </button>
                  )}
                </div>
                <div className="text-sm font-bold font-mono text-gray-900 dark:text-white tabular-nums">
                  {manualConfig.bankTransfer.accountNumber || 'Not set'}
                </div>
                <div className="text-[11px] text-gray-600 dark:text-gray-300">
                  {manualConfig.bankTransfer.accountName}
                  {manualConfig.bankTransfer.branch ? ` · ${manualConfig.bankTransfer.branch}` : ''}
                </div>
                {manualConfig.bankTransfer.routingNumber && (
                  <div className="text-[10px] text-gray-500 dark:text-gray-400 font-mono">
                    Routing: {manualConfig.bankTransfer.routingNumber}
                  </div>
                )}
              </div>
            )}
          </div>
        </StaggerItem>
      )}

      {!manualChannelsAvailable && (!anyGatewayConfigured || !adminFirestoreReady) && (
        <div className="p-4 rounded-2xl bg-[#FFFBF0] dark:bg-amber-950/30 border border-[#F3E5AB] dark:border-amber-800 text-sm text-[#92400E] dark:text-amber-200 flex items-start gap-3">
          <Info size={18} className="shrink-0 mt-0.5 text-[#B45309]" />
          <div className="space-y-1">
            <div className="font-semibold">পেমেন্ট চ্যানেল কনফিগারেশন অপেক্ষমাণ</div>
            <p className="text-xs leading-relaxed">
              সুপার অ্যাডমিন প্যানেল থেকে ম্যানুয়াল bKash/Nagad/ব্যাংক অথবা অটোমেটেড গেটওয়ে সক্রিয় করুন।
            </p>
          </div>
        </div>
      )}

      {/* Credit Packages Grid */}
      <StaggerItem>
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className="text-lg font-bold text-gray-900 dark:text-white">ক্রেডিট প্যাকেজসমূহ</h2>
          <span className="text-xs text-gray-500 dark:text-gray-400">সার্ভার-নির্ধারিত মূল্য (BDT)</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {packages.map((pkg) => {
            const perCredit = (pkg.priceBdt / Math.max(1, pkg.credits)).toFixed(2);
            return (
              <div
                key={pkg.packageId}
                className={`bg-white dark:bg-[#171A21] rounded-2xl p-5 border flex flex-col justify-between gap-4 card-lift ${
                  pkg.popular
                    ? 'border-[#D9571A] ring-1 ring-[#D9571A]/15'
                    : 'border-gray-200 dark:border-gray-800 hover:border-[#FBCBB0]'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="w-9 h-9 rounded-xl bg-[#FFF5EE] dark:bg-orange-950/50 text-[#D9571A] inline-flex items-center justify-center">
                      <Coins size={18} />
                    </span>
                    {pkg.popular ? (
                      <span className="text-[11px] font-bold text-[#D9571A]">জনপ্রিয়</span>
                    ) : (
                      <span className="text-[11px] font-medium text-gray-400">{pkg.label}</span>
                    )}
                  </div>
                  <div className="text-2xl font-bold font-display tabular-nums text-gray-900 dark:text-white">
                    {pkg.credits.toLocaleString('en-US')} ক্রেডিট
                  </div>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{pkg.descriptionBn || pkg.labelBn}</p>
                  <div className="mt-3 text-xl font-bold tabular-nums text-gray-900 dark:text-white">
                    ৳{pkg.priceBdt.toLocaleString('en-US')}
                  </div>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 tabular-nums">৳{perCredit} / ক্রেডিট</p>
                </div>
                <button
                  type="button"
                  onClick={() => openCheckout({ kind: 'credits', pkg })}
                  className={`w-full py-2.5 rounded-xl text-sm font-semibold transition-colors ${
                    pkg.popular
                      ? 'bg-[#D9571A] hover:bg-[#B8420E] text-white'
                      : 'bg-gray-100 dark:bg-gray-800 hover:bg-[#FFF5EE] dark:hover:bg-orange-950/40 hover:text-[#D9571A] text-gray-900 dark:text-gray-100'
                  }`}
                >
                  নির্বাচন করুন
                </button>
              </div>
            );
          })}
        </div>
      </StaggerItem>

      {/* Ledger, AI Usage, and Payment History Tabs */}
      <StaggerItem className="bg-white dark:bg-[#171A21] rounded-2xl border border-gray-200/90 dark:border-gray-800 overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-gray-100 dark:border-gray-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-gray-900 dark:text-white">ক্রেডিট লেজার ও পেমেন্ট ইতিহাস</h2>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              সকল হিসাব সার্ভার-সাইড Firestore ট্রানজ্যাকশন দ্বারা সুরক্ষিত।
            </p>
          </div>
          <div className="inline-flex p-1 rounded-xl bg-gray-100 dark:bg-gray-800 text-xs font-semibold self-start sm:self-center">
            <button
              type="button"
              onClick={() => setActiveHistoryTab('ledger')}
              className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-colors ${
                activeHistoryTab === 'ledger' ? 'text-gray-900 dark:text-white' : 'text-gray-500 dark:text-gray-400'
              }`}
            >
              {activeHistoryTab === 'ledger' && (
                <motion.span
                  layoutId="billing-history-tab"
                  transition={MOTION_SPRING}
                  className="absolute inset-0 rounded-lg bg-white dark:bg-[#171A21] shadow-xs"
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
                activeHistoryTab === 'usage' ? 'text-gray-900 dark:text-white' : 'text-gray-500 dark:text-gray-400'
              }`}
            >
              {activeHistoryTab === 'usage' && (
                <motion.span
                  layoutId="billing-history-tab"
                  transition={MOTION_SPRING}
                  className="absolute inset-0 rounded-lg bg-white dark:bg-[#171A21] shadow-xs"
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
                activeHistoryTab === 'payments' ? 'text-gray-900 dark:text-white' : 'text-gray-500 dark:text-gray-400'
              }`}
            >
              {activeHistoryTab === 'payments' && (
                <motion.span
                  layoutId="billing-history-tab"
                  transition={MOTION_SPRING}
                  className="absolute inset-0 rounded-lg bg-white dark:bg-[#171A21] shadow-xs"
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
                <thead className="bg-gray-50 dark:bg-gray-900/50 text-xs font-semibold text-gray-500 dark:text-gray-400 border-b border-gray-100 dark:border-gray-800">
                  <tr>
                    <th className="px-5 py-3">বিবরণ ও রেফারেন্স</th>
                    <th className="px-5 py-3 whitespace-nowrap">ধরন</th>
                    <th className="px-5 py-3 whitespace-nowrap">তারিখ ও সময়</th>
                    <th className="px-5 py-3 text-right whitespace-nowrap">ক্রেডিট</th>
                    <th className="px-5 py-3 text-right whitespace-nowrap">ব্যালেন্স</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                  {transactions.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-5 py-10 text-center text-sm text-gray-500 dark:text-gray-400">
                        এখনো কোনো ক্রেডিট লেনদেন রেকর্ড নেই।
                      </td>
                    </tr>
                  ) : (
                    transactions.map((tx) => {
                      const typeInfo = TX_TYPE_LABEL[tx.type] || TX_TYPE_LABEL.adjustment;
                      return (
                        <tr key={tx.transactionId} className="hover:bg-gray-50/70 dark:hover:bg-gray-800/40">
                          <td className="px-5 py-3.5">
                            <div className="font-medium text-gray-900 dark:text-gray-100">{tx.description}</div>
                            <div className="text-[11px] font-mono text-gray-400 mt-0.5 truncate max-w-[260px]">
                              Ref: {tx.referenceId || tx.transactionId}
                            </div>
                          </td>
                          <td className="px-5 py-3.5 whitespace-nowrap">
                            <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${typeInfo.cls}`}>
                              {typeInfo.label}
                            </span>
                          </td>
                          <td className="px-5 py-3.5 text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">
                            {formatDateTimeBn(tx.createdAt)}
                          </td>
                          <td
                            className={`px-5 py-3.5 text-right font-bold tabular-nums whitespace-nowrap ${
                              tx.amount >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {tx.amount >= 0 ? `+${tx.amount}` : tx.amount}
                          </td>
                          <td className="px-5 py-3.5 text-right tabular-nums text-gray-700 dark:text-gray-300 whitespace-nowrap">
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
              <div className="px-5 py-2.5 bg-gray-50/70 dark:bg-gray-900/40 border-b border-gray-100 dark:border-gray-800 text-xs text-gray-600 dark:text-gray-300 flex items-center gap-2">
                <Cpu size={14} className="text-[#D9571A]" />
                <span>
                  মোট ব্যবহৃত টোকেন: <strong className="tabular-nums">{aiTotalTokens.toLocaleString('en-US')}</strong>
                </span>
              </div>
              <table className="w-full text-sm text-left">
                <thead className="bg-gray-50 dark:bg-gray-900/50 text-xs font-semibold text-gray-500 dark:text-gray-400 border-b border-gray-100 dark:border-gray-800">
                  <tr>
                    <th className="px-5 py-3">মডেল ও প্রোভাইডার</th>
                    <th className="px-5 py-3 whitespace-nowrap">উদ্দেশ্য</th>
                    <th className="px-5 py-3 whitespace-nowrap">তারিখ ও সময়</th>
                    <th className="px-5 py-3 text-right whitespace-nowrap">টোকেন (In / Out)</th>
                    <th className="px-5 py-3 text-right whitespace-nowrap">ক্রেডিট চার্জ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                  {aiUsageRecords.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-5 py-10 text-center text-sm text-gray-500 dark:text-gray-400">
                        এখনো কোনো AI ব্যবহারের রেকর্ড নেই।
                      </td>
                    </tr>
                  ) : (
                    aiUsageRecords.map((r) => (
                      <tr key={r.usageId} className="hover:bg-gray-50/70 dark:hover:bg-gray-800/40">
                        <td className="px-5 py-3.5">
                          <div className="font-semibold uppercase text-xs text-gray-900 dark:text-gray-100">{r.provider}</div>
                          <div className="text-[11px] font-mono text-gray-400">{r.model}</div>
                        </td>
                        <td className="px-5 py-3.5 text-xs text-gray-700 dark:text-gray-300 whitespace-nowrap">
                          {r.purpose === 'saas_assistant' ? 'AI Assistant' : 'Sales Agent'}
                        </td>
                        <td className="px-5 py-3.5 text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">
                          {formatDateTimeBn(r.createdAt)}
                        </td>
                        <td className="px-5 py-3.5 text-right text-xs tabular-nums text-gray-700 dark:text-gray-300 whitespace-nowrap">
                          <div className="font-semibold">{r.totalTokens.toLocaleString('en-US')}</div>
                          <div className="text-[10px] text-gray-400">
                            {r.inputTokens} / {r.outputTokens}
                          </div>
                        </td>
                        <td className="px-5 py-3.5 text-right font-bold tabular-nums text-gray-900 dark:text-gray-100 whitespace-nowrap">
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
                <thead className="bg-gray-50 dark:bg-gray-900/50 text-xs font-semibold text-gray-500 dark:text-gray-400 border-b border-gray-100 dark:border-gray-800">
                  <tr>
                    <th className="px-5 py-3">পেমেন্ট রেফারেন্স / TxID</th>
                    <th className="px-5 py-3 whitespace-nowrap">মাধ্যম</th>
                    <th className="px-5 py-3 whitespace-nowrap">তারিখ ও সময়</th>
                    <th className="px-5 py-3 text-right whitespace-nowrap">ক্রেডিট</th>
                    <th className="px-5 py-3 text-right whitespace-nowrap">টাকা (৳)</th>
                    <th className="px-5 py-3 whitespace-nowrap">স্ট্যাটাস ও নোট</th>
                    <th className="px-5 py-3 text-right whitespace-nowrap">অ্যাকশন</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                  {payments.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-5 py-10 text-center text-sm text-gray-500 dark:text-gray-400">
                        এখনো কোনো পেমেন্ট রেকর্ড নেই।
                      </td>
                    </tr>
                  ) : (
                    payments.map((pay) => {
                      const badge = PAYMENT_STATUS_BADGE[pay.paymentStatus] || PAYMENT_STATUS_BADGE.pending;
                      const isManual =
                        pay.gateway === 'bkash_manual' ||
                        pay.gateway === 'nagad_manual' ||
                        pay.gateway === 'bank_manual';
                      const canVerify =
                        !isManual &&
                        (pay.paymentStatus === 'pending' || pay.paymentStatus === 'processing');
                      return (
                        <tr key={pay.paymentId} className="hover:bg-gray-50/70 dark:hover:bg-gray-800/40">
                          <td className="px-5 py-3.5">
                            <div className="font-mono text-xs font-semibold text-gray-900 dark:text-gray-100">
                              {pay.paymentReference}
                            </div>
                            {pay.gatewayTransactionId && (
                              <div className="text-[11px] font-mono text-gray-500 dark:text-gray-400 mt-0.5">
                                TxID: {pay.gatewayTransactionId}
                              </div>
                            )}
                            {pay.senderNumber && (
                              <div className="text-[11px] text-gray-400">Sender: {pay.senderNumber}</div>
                            )}
                          </td>
                          <td className="px-5 py-3.5 text-xs font-semibold text-gray-700 dark:text-gray-300 whitespace-nowrap">
                            {GATEWAY_LABEL[pay.gateway] || pay.gateway}
                          </td>
                          <td className="px-5 py-3.5 text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">
                            {formatDateTimeBn(pay.createdAt)}
                          </td>
                          <td className="px-5 py-3.5 text-right font-semibold tabular-nums text-gray-900 dark:text-gray-100 whitespace-nowrap">
                            {pay.credits.toLocaleString('en-US')}
                          </td>
                          <td className="px-5 py-3.5 text-right tabular-nums text-gray-700 dark:text-gray-300 whitespace-nowrap">
                            ৳{pay.amount.toLocaleString('en-US')}
                          </td>
                          <td className="px-5 py-3.5">
                            <span className={`inline-block px-2.5 py-0.5 rounded-full border text-xs font-semibold ${badge.cls}`}>
                              {badge.label}
                            </span>
                            {pay.paymentStatus === 'rejected' && pay.rejectionReason && (
                              <div className="text-[11px] text-rose-600 dark:text-rose-400 mt-1 max-w-[220px]">
                                কারণ: {pay.rejectionReason}
                              </div>
                            )}
                          </td>
                          <td className="px-5 py-3.5 text-right whitespace-nowrap">
                            {canVerify ? (
                              <button
                                type="button"
                                disabled={verifyingPaymentId === pay.paymentId}
                                onClick={() => void handleVerifyPayment(pay.paymentId)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-gray-200 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800 text-xs font-semibold text-gray-700 dark:text-gray-200 disabled:opacity-60"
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

      {/* Checkout Modal (Manual Payment + Automated Gateways) */}
      <AnimatedModal
        open={checkoutTarget !== null}
        onClose={() => {
          setCheckoutTarget(null);
          setCheckoutError('');
        }}
        maxWidthClass="max-w-lg"
        ariaLabel="পেমেন্ট চেকআউট"
      >
        {checkoutTarget && (
          <div className="bg-white dark:bg-[#171A21] rounded-2xl border border-gray-200 dark:border-gray-800 w-full p-6 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-gray-900 dark:text-white">
                  {checkoutTarget.kind === 'credits'
                    ? `${checkoutTarget.pkg.credits.toLocaleString('en-US')} ক্রেডিট ক্রয়`
                    : `${checkoutTarget.plan.nameBn || checkoutTarget.plan.name} (${checkoutTarget.cycle === 'yearly' ? 'বাৎসরিক' : 'মাসিক'})`}
                </h3>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {checkoutTarget.kind === 'credits'
                    ? checkoutTarget.pkg.labelBn
                    : `অন্তর্ভুক্ত: ${targetCredits.toLocaleString('en-US')} ক্রেডিট · Max ${checkoutTarget.plan.maxFacebookPages} FB পেজ`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCheckoutTarget(null);
                  setCheckoutError('');
                }}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-4 rounded-xl bg-gray-50 dark:bg-gray-900/50 border border-gray-100 dark:border-gray-800 flex items-center justify-between">
              <span className="text-sm text-gray-600 dark:text-gray-300">প্রদেয় মূল্য (সার্ভার-নির্ধারিত)</span>
              <span className="text-2xl font-bold font-display tabular-nums text-gray-900 dark:text-white">
                ৳{targetPriceBdt.toLocaleString('en-US')}
              </span>
            </div>

            {checkoutTarget.kind === 'credits' && anyGatewayConfigured && manualChannelsAvailable && (
              <div className="grid grid-cols-2 p-1 rounded-xl bg-gray-100 dark:bg-gray-800 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => {
                    setCheckoutTab('manual');
                    setCheckoutError('');
                  }}
                  className={`py-2 rounded-lg transition-colors ${
                    checkoutTab === 'manual'
                      ? 'bg-white dark:bg-[#171A21] text-gray-900 dark:text-white shadow-xs'
                      : 'text-gray-500 dark:text-gray-400'
                  }`}
                >
                  ম্যানুয়াল (bKash / Nagad / ব্যাংক)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCheckoutTab('online');
                    setCheckoutError('');
                  }}
                  className={`py-2 rounded-lg transition-colors ${
                    checkoutTab === 'online'
                      ? 'bg-white dark:bg-[#171A21] text-gray-900 dark:text-white shadow-xs'
                      : 'text-gray-500 dark:text-gray-400'
                  }`}
                >
                  অনলাইন গেটওয়ে
                </button>
              </div>
            )}

            {checkoutTab === 'manual' || checkoutTarget.kind === 'subscription' ? (
              <form onSubmit={handleManualSubmit} className="space-y-3.5">
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'bkash_manual' as const, label: 'bKash', enabled: manualConfig?.bkash.enabled ?? true },
                    { id: 'nagad_manual' as const, label: 'Nagad', enabled: manualConfig?.nagad.enabled ?? true },
                    { id: 'bank_manual' as const, label: 'Bank', enabled: manualConfig?.bankTransfer.enabled ?? true },
                  ].map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      disabled={!m.enabled}
                      onClick={() => setManualMethod(m.id)}
                      className={`py-2.5 px-3 rounded-xl border text-xs font-bold transition-all disabled:opacity-40 ${
                        manualMethod === m.id
                          ? 'border-[#D9571A] bg-[#FFF5EE] dark:bg-orange-950/50 text-[#D9571A]'
                          : 'border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                {manualConfig && (
                  <div className="p-3.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                    {manualMethod === 'bkash_manual' && (
                      <>
                        <div className="font-bold">
                          bKash ({manualConfig.bkash.accountType}):{' '}
                          <span className="font-mono">{manualConfig.bkash.number || 'অ্যাডমিন সেটিংস দেখুন'}</span>
                        </div>
                        <div>{manualConfig.bkash.accountName}</div>
                      </>
                    )}
                    {manualMethod === 'nagad_manual' && (
                      <>
                        <div className="font-bold">
                          Nagad ({manualConfig.nagad.accountType}):{' '}
                          <span className="font-mono">{manualConfig.nagad.number || 'অ্যাডমিন সেটিংস দেখুন'}</span>
                        </div>
                        <div>{manualConfig.nagad.accountName}</div>
                      </>
                    )}
                    {manualMethod === 'bank_manual' && (
                      <>
                        <div className="font-bold">
                          {manualConfig.bankTransfer.bankName} —{' '}
                          <span className="font-mono">{manualConfig.bankTransfer.accountNumber || 'অ্যাডমিন সেটিংস দেখুন'}</span>
                        </div>
                        <div>
                          {manualConfig.bankTransfer.accountName}
                          {manualConfig.bankTransfer.branch ? ` · ${manualConfig.bankTransfer.branch}` : ''}
                        </div>
                      </>
                    )}
                    <p className="text-[11px] opacity-85 pt-0.5">
                      {bn ? manualConfig.instructionsBn : manualConfig.instructionsEn}
                    </p>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                      আপনার নাম
                    </label>
                    <input
                      type="text"
                      required
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="Full Name"
                      className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm text-gray-900 dark:text-white outline-none focus:border-[#D9571A]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                      {manualMethod === 'bank_manual' ? 'প্রেরক অ্যাকাউন্ট নম্বর' : 'প্রেরক মোবাইল নম্বর'}
                    </label>
                    <input
                      type="text"
                      required
                      value={senderNumber}
                      onChange={(e) => setSenderNumber(e.target.value)}
                      placeholder="01XXXXXXXXX"
                      className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-mono text-gray-900 dark:text-white outline-none focus:border-[#D9571A]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Transaction ID (TxID / Reference)
                  </label>
                  <input
                    type="text"
                    required
                    value={txId}
                    onChange={(e) => setTxId(e.target.value)}
                    placeholder="e.g. BGD9X4A2L1"
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-mono text-gray-900 dark:text-white outline-none focus:border-[#D9571A]"
                  />
                </div>

                {checkoutError && (
                  <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
                    <AlertCircle size={15} className="shrink-0 mt-0.5 text-rose-600" />
                    <span>{checkoutError}</span>
                  </div>
                )}

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setCheckoutTarget(null)}
                    className="flex-1 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 text-sm font-semibold text-gray-700 dark:text-gray-200"
                  >
                    বাতিল
                  </button>
                  <button
                    type="submit"
                    disabled={checkingOut || !manualChannelsAvailable}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold disabled:opacity-60"
                  >
                    {checkingOut ? <Loader2 size={15} className="animate-spin" /> : <Send size={14} />}
                    <span>{checkingOut ? 'জমা হচ্ছে...' : 'পেমেন্ট সাবমিট করুন'}</span>
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedGateway('uddoktapay');
                      setCheckoutError('');
                    }}
                    className={`p-3 rounded-xl border text-left transition-all ${
                      selectedGateway === 'uddoktapay'
                        ? 'border-[#D9571A] bg-[#FFF5EE] dark:bg-orange-950/40'
                        : 'border-gray-200 dark:border-gray-700'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-sm font-bold text-gray-900 dark:text-white">
                      <Wallet size={15} className="text-[#D9571A]" />
                      UddoktaPay
                    </div>
                    <div className="text-[11px] text-gray-500 mt-1">
                      {gateways.uddoktapay.configured ? `${gateways.uddoktapay.mode} প্রস্তুত` : 'কনফিগার করা নেই'}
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
                        ? 'border-[#E2136E] bg-pink-50/70 dark:bg-pink-950/40'
                        : 'border-gray-200 dark:border-gray-700'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-sm font-bold text-gray-900 dark:text-white">
                      <CreditCard size={15} className="text-[#E2136E]" />
                      bKash Online
                    </div>
                    <div className="text-[11px] text-gray-500 mt-1">
                      {gateways.bkash.configured ? `${gateways.bkash.mode} প্রস্তুত` : 'কনফিগার করা নেই'}
                    </div>
                  </button>
                </div>

                {checkoutError && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2">
                    <AlertCircle size={15} className="shrink-0 mt-0.5 text-rose-600" />
                    <span>{checkoutError}</span>
                  </div>
                )}

                <div className="flex items-start gap-2 text-[11px] text-gray-500 dark:text-gray-400">
                  <ShieldCheck size={14} className="shrink-0 mt-0.5 text-emerald-600" />
                  <span>পেমেন্ট সম্পন্ন হওয়ার পর সার্ভার-টু-সার্ভার যাচাইয়ের পর ক্রেডিট যুক্ত হবে।</span>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setCheckoutTarget(null)}
                    className="flex-1 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 text-sm font-semibold text-gray-700 dark:text-gray-200"
                  >
                    বাতিল
                  </button>
                  <button
                    type="button"
                    disabled={checkingOut}
                    onClick={() => void handleOnlineCheckout()}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold disabled:opacity-60"
                  >
                    {checkingOut ? <Loader2 size={15} className="animate-spin" /> : <ExternalLink size={14} />}
                    <span>{checkingOut ? 'প্রস্তুত হচ্ছে...' : 'পেমেন্টে যান'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </AnimatedModal>
    </StaggerContainer>
  );
}
