import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  RefreshCw,
  Save,
  Search,
  Settings,
  ShieldCheck,
  Smartphone,
  X,
  XCircle,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useSuperAdminIdentity } from '../../components/super-admin/SuperAdminLayout';
import {
  addPaymentCorrectionNote,
  approveManualPayment,
  downloadRevenueCsv,
  fetchManualBillingConfig,
  fetchSuperAdminPayments,
  rejectManualPaymentApi,
  reverifyPaymentServer,
  saveManualBillingConfigApi,
  type ManualBillingConfig,
  type SuperAdminPaymentRow,
  type VerifiedRevenueSummary,
} from '../../services/superAdminClient';

const DEFAULT_MANUAL_CONFIG: ManualBillingConfig = {
  manualEnabled: true,
  bkash: { enabled: true, number: '', accountType: 'Personal', accountName: 'SalesPilot AI' },
  nagad: { enabled: true, number: '', accountType: 'Personal', accountName: 'SalesPilot AI' },
  bankTransfer: {
    enabled: false,
    bankName: '',
    accountName: '',
    accountNumber: '',
    branch: '',
    routingNumber: '',
  },
  instructionsBn: 'পেমেন্ট পাঠানোর পর আপনার Sender Number এবং Transaction ID (TrxID) লিখে সাবমিট করুন।',
  instructionsEn: 'After sending payment, submit your Sender Number and Transaction ID (TrxID) for admin verification.',
};

export function SuperAdminPaymentsRevenuePage({
  initialTab = 'payments',
}: {
  initialTab?: 'payments' | 'revenue';
}) {
  const { user, language, showToast } = useApp();
  const { canOperate } = useSuperAdminIdentity();
  const bn = language === 'bn';

  const [tab, setTab] = useState<'payments' | 'revenue' | 'settings'>(initialTab);
  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [payments, setPayments] = useState<SuperAdminPaymentRow[]>([]);
  const [revenue, setRevenue] = useState<VerifiedRevenueSummary | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [gatewayFilter, setGatewayFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [exportingCsv, setExportingCsv] = useState(false);

  // Verification / Actions
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [approveTarget, setApproveTarget] = useState<SuperAdminPaymentRow | null>(null);
  const [approveNote, setApproveNote] = useState('');
  const [rejectTarget, setRejectTarget] = useState<SuperAdminPaymentRow | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [actionSubmitting, setActionSubmitting] = useState(false);

  const [noteTarget, setNoteTarget] = useState<SuperAdminPaymentRow | null>(null);
  const [noteText, setNoteText] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  // Manual Billing Settings state
  const [billingConfig, setBillingConfig] = useState<ManualBillingConfig>(DEFAULT_MANUAL_CONFIG);
  const [configReason, setConfigReason] = useState('');
  const [savingConfig, setSavingConfig] = useState(false);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError('');
    try {
      const [payRes, cfgRes] = await Promise.all([
        fetchSuperAdminPayments(user, {
          from: fromDate || undefined,
          to: toDate || undefined,
        }),
        fetchManualBillingConfig(user).catch(() => null),
      ]);
      setPayments(payRes.payments);
      setRevenue(payRes.revenue);
      if (cfgRes?.config) setBillingConfig(cfgRes.config);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'পেমেন্ট তথ্য লোড করা যায়নি।');
    } finally {
      setLoading(false);
    }
  }, [user, fromDate, toDate]);

  useEffect(() => {
    void load();
  }, [load]);

  const pendingManualPayments = useMemo(
    () =>
      payments.filter(
        (p) => p.paymentStatus === 'pending' && p.gateway.endsWith('_manual')
      ),
    [payments]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return payments.filter((p) => {
      if (gatewayFilter !== 'all' && p.gateway !== gatewayFilter) return false;
      if (statusFilter !== 'all' && p.paymentStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        p.paymentId.toLowerCase().includes(q) ||
        p.paymentReference.toLowerCase().includes(q) ||
        p.gatewayTransactionId.toLowerCase().includes(q) ||
        (p.senderNumber || '').toLowerCase().includes(q) ||
        (p.customerName || '').toLowerCase().includes(q) ||
        p.businessName.toLowerCase().includes(q) ||
        p.ownerEmail.toLowerCase().includes(q)
      );
    });
  }, [payments, search, gatewayFilter, statusFilter]);

  const handleApproveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !approveTarget || !canOperate) return;
    setActionSubmitting(true);
    try {
      const res = await approveManualPayment(
        user,
        approveTarget.paymentId,
        approveTarget.tenantId,
        approveNote.trim() || undefined
      );
      showToast(
        res.outcome.message ||
          (bn ? 'পেমেন্ট অনুমোদিত ও ক্রেডিট/সাবস্ক্রিপশন সক্রিয় হয়েছে।' : 'Payment approved successfully.')
      );
      setApproveTarget(null);
      setApproveNote('');
      await load();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'অনুমোদন ব্যর্থ হয়েছে।', 'warning');
    } finally {
      setActionSubmitting(false);
    }
  };

  const handleRejectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !rejectTarget || !canOperate) return;
    if (rejectReason.trim().length < 4) {
      showToast(bn ? 'রিজেক্ট করার কারণ (কমপক্ষে ৪ অক্ষর) লিখুন।' : 'Rejection reason must be at least 4 characters.', 'warning');
      return;
    }
    setActionSubmitting(true);
    try {
      await rejectManualPaymentApi(user, rejectTarget.paymentId, rejectTarget.tenantId, rejectReason.trim());
      showToast(bn ? 'পেমেন্ট রিজেক্ট করা হয়েছে (কোনো ক্রেডিট যোগ হয়নি)।' : 'Payment rejected with explanation.');
      setRejectTarget(null);
      setRejectReason('');
      await load();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'রিজেক্ট ব্যর্থ হয়েছে।', 'warning');
    } finally {
      setActionSubmitting(false);
    }
  };

  const handleReverify = async (p: SuperAdminPaymentRow) => {
    if (!user || !canOperate) return;
    setVerifyingId(p.paymentId);
    try {
      const res = await reverifyPaymentServer(user, p.paymentId, p.tenantId);
      showToast(
        res.ok
          ? bn ? 'গেটওয়ে যাচাই সম্পন্ন ও ক্রেডিট আপডেট হয়েছে।' : 'Payment verified with gateway.'
          : res.message || (bn ? `স্ট্যাটাস: ${res.status}` : `Status: ${res.status}`),
        res.ok ? 'success' : 'info'
      );
      await load();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'গেটওয়ে যাচাই ব্যর্থ হয়েছে।', 'warning');
    } finally {
      setVerifyingId(null);
    }
  };

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !noteTarget || noteText.trim().length < 4) return;
    setSavingNote(true);
    try {
      await addPaymentCorrectionNote(user, noteTarget.paymentId, noteTarget.tenantId, noteText.trim());
      showToast(bn ? 'অপরিবর্তনীয় কারেকশন নোট অডিট লগে সংরক্ষিত হয়েছে।' : 'Immutable correction note logged.');
      setNoteTarget(null);
      setNoteText('');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'নোট সংরক্ষণ ব্যর্থ হয়েছে।', 'warning');
    } finally {
      setSavingNote(false);
    }
  };

  const handleExportCsv = async () => {
    if (!user) return;
    setExportingCsv(true);
    try {
      await downloadRevenueCsv(user, {
        from: fromDate || undefined,
        to: toDate || undefined,
        gateway: gatewayFilter,
        status: statusFilter,
        search: search.trim() || undefined,
      });
      showToast(bn ? 'রেভিনিউ CSV রিপোর্ট ডাউনলোড হয়েছে।' : 'Revenue CSV downloaded.');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'CSV ডাউনলোড ব্যর্থ হয়েছে।', 'warning');
    } finally {
      setExportingCsv(false);
    }
  };

  const handleSaveBillingConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !canOperate) return;
    setSavingConfig(true);
    try {
      const res = await saveManualBillingConfigApi(user, {
        ...billingConfig,
        reason: configReason.trim() || 'Super Admin updated manual billing payment settings',
      });
      setBillingConfig(res.config);
      setConfigReason('');
      showToast(bn ? 'ম্যানুয়াল পেমেন্ট সেটিংস সংরক্ষিত হয়েছে।' : 'Manual payment settings saved.');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'সেটিংস সেভ করা যায়নি।', 'warning');
    } finally {
      setSavingConfig(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-zinc-100">
            {tab === 'revenue'
              ? bn ? 'যাচাইকৃত রেভিনিউ রিপোর্ট' : 'Verified Revenue Reports'
              : tab === 'settings'
              ? bn ? 'ম্যানুয়াল বিলিং ও পেমেন্ট নম্বর সেটিংস' : 'Manual Billing & Payment Settings'
              : bn ? 'পেমেন্ট যাচাই ও লেনদেন' : 'Payments & Verification Queue'}
          </h1>
          <p className="text-sm text-gray-500 dark:text-zinc-400 mt-1">
            {bn
              ? 'ফ্রি ম্যানুয়াল/বোনাস ক্রেডিট বাদ দিয়ে শুধুমাত্র যাচাইকৃত completed (BDT) পেমেন্ট রেভিনিউতে গণনা করা হয়।'
              : 'Counts only verified completed BDT payments as revenue (free/manual bonus credits excluded).'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-1">
            <button
              type="button"
              onClick={() => setTab('payments')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                tab === 'payments' ? 'bg-[#D9571A] text-white' : 'text-gray-600 dark:text-zinc-300'
              }`}
            >
              {bn ? 'পেমেন্ট ও যাচাই' : 'Payments'}
              {pendingManualPayments.length > 0 && (
                <span className="ml-1.5 px-1.5 py-0.5 rounded-full bg-amber-500 text-white text-[10px] tabular-nums">
                  {pendingManualPayments.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setTab('revenue')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                tab === 'revenue' ? 'bg-[#D9571A] text-white' : 'text-gray-600 dark:text-zinc-300'
              }`}
            >
              {bn ? 'রেভিনিউ রিপোর্ট' : 'Revenue'}
            </button>
            <button
              type="button"
              onClick={() => setTab('settings')}
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                tab === 'settings' ? 'bg-[#D9571A] text-white' : 'text-gray-600 dark:text-zinc-300'
              }`}
            >
              <Settings size={12} />
              {bn ? 'বিলিং নম্বর' : 'Billing Settings'}
            </button>
          </div>
          <button
            type="button"
            disabled={exportingCsv}
            onClick={() => void handleExportCsv()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-gray-50 dark:hover:bg-zinc-800 text-xs font-semibold text-gray-700 dark:text-zinc-200 disabled:opacity-60"
          >
            <Download size={14} />
            <span>{bn ? 'CSV এক্সপোর্ট' : 'Export CSV'}</span>
          </button>
          <button
            type="button"
            onClick={() => void load()}
            className="p-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-gray-50 dark:hover:bg-zinc-800 text-gray-700 dark:text-zinc-200"
            aria-label="Refresh"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {/* Verified Revenue Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5">
        <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-4">
          <div className="text-[11px] text-gray-500 dark:text-zinc-400 font-medium">{bn ? 'মোট যাচাইকৃত আয়' : 'Total Revenue'}</div>
          <div className="text-xl font-bold text-[#D9571A] tabular-nums mt-1">
            ৳{(revenue?.totalVerifiedRevenue ?? 0).toLocaleString('en-US')}
          </div>
          <div className="text-[10px] text-gray-400 tabular-nums mt-0.5">
            {revenue?.completedCount ?? 0} {bn ? 'টি সম্পন্ন' : 'approved'}
          </div>
        </div>
        <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-4">
          <div className="text-[11px] text-gray-500 dark:text-zinc-400 font-medium">{bn ? 'দৈনিক আয় (২৪ঘণ্টা)' : 'Daily Revenue'}</div>
          <div className="text-xl font-bold text-gray-900 dark:text-zinc-100 tabular-nums mt-1">
            ৳{(revenue?.dailyRevenue ?? 0).toLocaleString('en-US')}
          </div>
        </div>
        <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-4">
          <div className="text-[11px] text-gray-500 dark:text-zinc-400 font-medium">{bn ? 'মাসিক আয় (৩০ দিন)' : 'Monthly Revenue'}</div>
          <div className="text-xl font-bold text-gray-900 dark:text-zinc-100 tabular-nums mt-1">
            ৳{(revenue?.monthlyRevenue ?? 0).toLocaleString('en-US')}
          </div>
        </div>
        <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-4">
          <div className="text-[11px] text-gray-500 dark:text-zinc-400 font-medium">{bn ? 'বাৎসরিক আয় (৩৬৫ দিন)' : 'Yearly Revenue'}</div>
          <div className="text-xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums mt-1">
            ৳{(revenue?.yearlyRevenue ?? 0).toLocaleString('en-US')}
          </div>
        </div>
        <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-amber-200/80 dark:border-amber-900/60 p-4">
          <div className="text-[11px] text-amber-800 dark:text-amber-300 font-medium">{bn ? 'পেন্ডিং পরিমাণ' : 'Pending Amount'}</div>
          <div className="text-xl font-bold text-amber-700 dark:text-amber-300 tabular-nums mt-1">
            ৳{(revenue?.pendingAmountBdt ?? 0).toLocaleString('en-US')}
          </div>
          <div className="text-[10px] text-amber-700/80 tabular-nums mt-0.5">
            {revenue?.pendingCount ?? 0} {bn ? 'টি অপেক্ষমাণ' : 'pending'}
          </div>
        </div>
        <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-rose-200/80 dark:border-rose-900/60 p-4">
          <div className="text-[11px] text-rose-700 dark:text-rose-300 font-medium">{bn ? 'রিজেক্টেড' : 'Rejected Amount'}</div>
          <div className="text-xl font-bold text-rose-700 dark:text-rose-400 tabular-nums mt-1">
            ৳{(revenue?.rejectedAmountBdt ?? 0).toLocaleString('en-US')}
          </div>
          <div className="text-[10px] text-rose-600/80 tabular-nums mt-0.5">
            {revenue?.rejectedCount ?? 0} {bn ? 'টি বাতিল' : 'rejected'}
          </div>
        </div>
      </div>

      {error && (
        <div className="bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 rounded-2xl px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {tab === 'settings' ? (
        <form onSubmit={handleSaveBillingConfig} className="space-y-5">
          <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 dark:border-zinc-800 pb-4">
              <div>
                <h2 className="text-base font-bold text-gray-900 dark:text-zinc-100">
                  {bn ? 'ম্যানুয়াল পেমেন্ট গেটওয়ে কনফিগারেশন' : 'Manual Payment Methods Configuration'}
                </h2>
                <p className="text-xs text-gray-500 dark:text-zinc-400 mt-0.5">
                  {bn
                    ? 'ইউজাররা বিলিং পেজে এখানকার নম্বর ও নির্দেশনা দেখে পেমেন্ট সাবমিট করবেন।'
                    : 'Customers see these active numbers and instructions on their Billing page.'}
                </p>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canOperate}
                  checked={billingConfig.manualEnabled}
                  onChange={(e) => setBillingConfig((c) => ({ ...c, manualEnabled: e.target.checked }))}
                  className="accent-[#D9571A]"
                />
                {bn ? 'ম্যানুয়াল বিলিং চালু' : 'Manual Billing Enabled'}
              </label>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* bKash */}
              <div className="rounded-xl border border-gray-200 dark:border-zinc-800 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 font-bold text-sm text-pink-700 dark:text-pink-400">
                    <Smartphone size={16} /> bKash Manual
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold">
                    <input
                      type="checkbox"
                      disabled={!canOperate}
                      checked={billingConfig.bkash.enabled}
                      onChange={(e) =>
                        setBillingConfig((c) => ({ ...c, bkash: { ...c.bkash, enabled: e.target.checked } }))
                      }
                      className="accent-[#D9571A]"
                    />
                    {bn ? 'চালু' : 'Active'}
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block text-gray-500 mb-1">bKash Number</label>
                    <input
                      type="text"
                      disabled={!canOperate}
                      value={billingConfig.bkash.number}
                      onChange={(e) =>
                        setBillingConfig((c) => ({ ...c, bkash: { ...c.bkash, number: e.target.value } }))
                      }
                      placeholder="01XXXXXXXXX"
                      className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-gray-500 mb-1">Account Type</label>
                    <select
                      disabled={!canOperate}
                      value={billingConfig.bkash.accountType}
                      onChange={(e) =>
                        setBillingConfig((c) => ({
                          ...c,
                          bkash: { ...c.bkash, accountType: e.target.value as 'Personal' | 'Agent' | 'Merchant' },
                        }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950"
                    >
                      <option value="Personal">Personal</option>
                      <option value="Merchant">Merchant</option>
                      <option value="Agent">Agent</option>
                    </select>
                  </div>
                </div>
                <div className="text-xs">
                  <label className="block text-gray-500 mb-1">Account Holder Name</label>
                  <input
                    type="text"
                    disabled={!canOperate}
                    value={billingConfig.bkash.accountName}
                    onChange={(e) =>
                      setBillingConfig((c) => ({ ...c, bkash: { ...c.bkash, accountName: e.target.value } }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950"
                  />
                </div>
              </div>

              {/* Nagad */}
              <div className="rounded-xl border border-gray-200 dark:border-zinc-800 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 font-bold text-sm text-orange-700 dark:text-orange-400">
                    <Smartphone size={16} /> Nagad Manual
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold">
                    <input
                      type="checkbox"
                      disabled={!canOperate}
                      checked={billingConfig.nagad.enabled}
                      onChange={(e) =>
                        setBillingConfig((c) => ({ ...c, nagad: { ...c.nagad, enabled: e.target.checked } }))
                      }
                      className="accent-[#D9571A]"
                    />
                    {bn ? 'চালু' : 'Active'}
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block text-gray-500 mb-1">Nagad Number</label>
                    <input
                      type="text"
                      disabled={!canOperate}
                      value={billingConfig.nagad.number}
                      onChange={(e) =>
                        setBillingConfig((c) => ({ ...c, nagad: { ...c.nagad, number: e.target.value } }))
                      }
                      placeholder="01XXXXXXXXX"
                      className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-gray-500 mb-1">Account Type</label>
                    <select
                      disabled={!canOperate}
                      value={billingConfig.nagad.accountType}
                      onChange={(e) =>
                        setBillingConfig((c) => ({
                          ...c,
                          nagad: { ...c.nagad, accountType: e.target.value as 'Personal' | 'Agent' | 'Merchant' },
                        }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950"
                    >
                      <option value="Personal">Personal</option>
                      <option value="Merchant">Merchant</option>
                      <option value="Agent">Agent</option>
                    </select>
                  </div>
                </div>
                <div className="text-xs">
                  <label className="block text-gray-500 mb-1">Account Holder Name</label>
                  <input
                    type="text"
                    disabled={!canOperate}
                    value={billingConfig.nagad.accountName}
                    onChange={(e) =>
                      setBillingConfig((c) => ({ ...c, nagad: { ...c.nagad, accountName: e.target.value } }))
                    }
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950"
                  />
                </div>
              </div>
            </div>

            {/* Bank Transfer */}
            <div className="rounded-xl border border-gray-200 dark:border-zinc-800 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 font-bold text-sm text-sky-700 dark:text-sky-400">
                  <Building2 size={16} /> Bank Transfer
                </div>
                <label className="inline-flex items-center gap-1.5 text-xs font-semibold">
                  <input
                    type="checkbox"
                    disabled={!canOperate}
                    checked={billingConfig.bankTransfer.enabled}
                    onChange={(e) =>
                      setBillingConfig((c) => ({
                        ...c,
                        bankTransfer: { ...c.bankTransfer, enabled: e.target.checked },
                      }))
                    }
                    className="accent-[#D9571A]"
                  />
                  {bn ? 'চালু' : 'Active'}
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <input
                  type="text"
                  disabled={!canOperate}
                  value={billingConfig.bankTransfer.bankName}
                  onChange={(e) =>
                    setBillingConfig((c) => ({ ...c, bankTransfer: { ...c.bankTransfer, bankName: e.target.value } }))
                  }
                  placeholder="Bank Name"
                  className="px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950"
                />
                <input
                  type="text"
                  disabled={!canOperate}
                  value={billingConfig.bankTransfer.accountName}
                  onChange={(e) =>
                    setBillingConfig((c) => ({ ...c, bankTransfer: { ...c.bankTransfer, accountName: e.target.value } }))
                  }
                  placeholder="Account Name"
                  className="px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950"
                />
                <input
                  type="text"
                  disabled={!canOperate}
                  value={billingConfig.bankTransfer.accountNumber}
                  onChange={(e) =>
                    setBillingConfig((c) => ({ ...c, bankTransfer: { ...c.bankTransfer, accountNumber: e.target.value } }))
                  }
                  placeholder="Account Number"
                  className="px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-mono"
                />
                <input
                  type="text"
                  disabled={!canOperate}
                  value={billingConfig.bankTransfer.branch}
                  onChange={(e) =>
                    setBillingConfig((c) => ({ ...c, bankTransfer: { ...c.bankTransfer, branch: e.target.value } }))
                  }
                  placeholder="Branch"
                  className="px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950"
                />
                <input
                  type="text"
                  disabled={!canOperate}
                  value={billingConfig.bankTransfer.routingNumber}
                  onChange={(e) =>
                    setBillingConfig((c) => ({ ...c, bankTransfer: { ...c.bankTransfer, routingNumber: e.target.value } }))
                  }
                  placeholder="Routing Number"
                  className="px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block text-gray-600 dark:text-zinc-300 font-medium mb-1">
                  {bn ? 'কাস্টমার নির্দেশনা (বাংলা)' : 'Payment Instructions (Bengali)'}
                </label>
                <textarea
                  rows={2}
                  disabled={!canOperate}
                  value={billingConfig.instructionsBn}
                  onChange={(e) => setBillingConfig((c) => ({ ...c, instructionsBn: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm"
                />
              </div>
              <div>
                <label className="block text-gray-600 dark:text-zinc-300 font-medium mb-1">
                  {bn ? 'কাস্টমার নির্দেশনা (English)' : 'Payment Instructions (English)'}
                </label>
                <textarea
                  rows={2}
                  disabled={!canOperate}
                  value={billingConfig.instructionsEn}
                  onChange={(e) => setBillingConfig((c) => ({ ...c, instructionsEn: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm"
                />
              </div>
            </div>

            {canOperate && (
              <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-gray-100 dark:border-zinc-800">
                <input
                  type="text"
                  value={configReason}
                  onChange={(e) => setConfigReason(e.target.value)}
                  placeholder={bn ? 'পরিবর্তনের কারণ (অডিট লগ)...' : 'Audit note / reason...'}
                  className="flex-1 min-w-[220px] px-3 py-2.5 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm"
                />
                <button
                  type="submit"
                  disabled={savingConfig}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] disabled:opacity-60 text-white text-sm font-semibold"
                >
                  <Save size={15} />
                  <span>{savingConfig ? (bn ? 'সেভ হচ্ছে...' : 'Saving...') : bn ? 'সেটিংস সেভ করুন' : 'Save Settings'}</span>
                </button>
              </div>
            )}
          </div>
        </form>
      ) : tab === 'revenue' ? (
        <div className="space-y-6">
          {/* Date Range Filter Bar */}
          <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-4 flex flex-wrap items-center gap-3 text-xs">
            <span className="font-semibold text-gray-700 dark:text-zinc-300">{bn ? 'তারিখের সীমা:' : 'Date Range:'}</span>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950"
            />
            <span className="text-gray-400">→</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950"
            />
            {(fromDate || toDate) && (
              <button
                type="button"
                onClick={() => {
                  setFromDate('');
                  setToDate('');
                }}
                className="text-[#D9571A] font-semibold hover:underline"
              >
                {bn ? 'রিসেট' : 'Clear'}
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-5 space-y-4">
              <h2 className="text-sm font-bold text-gray-900 dark:text-zinc-100">
                {bn ? 'মেথড/গেটওয়ে অনুযায়ী আয়' : 'Revenue by Payment Method'}
              </h2>
              {revenue && revenue.byGateway.length > 0 ? (
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={revenue.byGateway}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                      <XAxis dataKey="gateway" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="revenue" fill="#D9571A" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="h-64 flex items-center justify-center text-sm text-gray-400 border border-dashed border-gray-200 dark:border-zinc-800 rounded-xl">
                  {bn ? 'এখনো কোনো যাচাইকৃত আয় নেই।' : 'No verified revenue yet.'}
                </div>
              )}
            </section>

            <section className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-5 space-y-4">
              <h2 className="text-sm font-bold text-gray-900 dark:text-zinc-100">
                {bn ? 'প্ল্যান ও প্যাকেজ অনুযায়ী আয়' : 'Revenue by Package / Plan'}
              </h2>
              {revenue && (revenue.byPackage.length > 0 || (revenue.byPlan?.length ?? 0) > 0) ? (
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={[
                        ...revenue.byPackage.map((p) => ({ name: p.packageId, revenue: p.revenue })),
                        ...(revenue.byPlan || []).map((pl) => ({ name: `Plan:${pl.planId}`, revenue: pl.revenue })),
                      ]}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="revenue" fill="#2563EB" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="h-64 flex items-center justify-center text-sm text-gray-400 border border-dashed border-gray-200 dark:border-zinc-800 rounded-xl">
                  {bn ? 'প্ল্যান বা প্যাকেজভিত্তিক বিক্রয় এখনো নেই।' : 'No plan or package sales yet.'}
                </div>
              )}
            </section>
          </div>
        </div>
      ) : (
        <>
          {/* Pending Manual Payments Verification Queue */}
          {pendingManualPayments.length > 0 && (
            <section className="bg-amber-50/70 dark:bg-amber-950/20 rounded-2xl border border-amber-200 dark:border-amber-800/70 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-bold text-amber-900 dark:text-amber-300">
                  <Clock size={16} />
                  <span>
                    {bn ? 'অনুমোদনের অপেক্ষায় ম্যানুয়াল পেমেন্ট' : 'Pending Manual Payment Verification'} (
                    {pendingManualPayments.length})
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {pendingManualPayments.map((p) => (
                  <div
                    key={p.paymentId}
                    className="bg-white dark:bg-zinc-900 rounded-xl border border-amber-200/80 dark:border-zinc-800 p-4 flex flex-col justify-between gap-3"
                  >
                    <div className="flex items-start justify-between gap-2 text-xs">
                      <div>
                        <div className="font-bold text-gray-900 dark:text-zinc-100">{p.businessName}</div>
                        <div className="text-gray-500">{p.customerName || p.ownerEmail}</div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-gray-100 dark:bg-zinc-800 font-semibold capitalize">
                            {p.gateway.replace('_', ' ')}
                          </span>
                          <span className="font-mono font-semibold text-gray-800 dark:text-zinc-200">
                            {p.senderNumber}
                          </span>
                          <span className="font-mono text-[#D9571A] font-bold">TrxID: {p.gatewayTransactionId}</span>
                        </div>
                        {p.duplicateTxFlag && (
                          <div className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-100 text-rose-700 text-[11px] font-bold">
                            <AlertTriangle size={12} />
                            {bn ? 'সম্ভাব্য ডুপ্লিকেট TrxID সতর্কতা' : 'Duplicate TxID Flag'}
                          </div>
                        )}
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-base font-bold text-gray-900 dark:text-zinc-100 tabular-nums">
                          ৳{p.amount.toLocaleString('en-US')}
                        </div>
                        <div className="text-[11px] text-gray-500">
                          {p.credits > 0 ? `${p.credits} credits` : `Plan: ${p.subscriptionPlanId}`}
                        </div>
                      </div>
                    </div>
                    {canOperate && (
                      <div className="flex items-center justify-end gap-2 pt-2 border-t border-gray-100 dark:border-zinc-800">
                        <button
                          type="button"
                          onClick={() => {
                            setRejectTarget(p);
                            setRejectReason('');
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-xs font-semibold"
                        >
                          <XCircle size={13} />
                          {bn ? 'বাতিল করুন' : 'Reject'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setApproveTarget(p);
                            setApproveNote('');
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                        >
                          <CheckCircle2 size={13} />
                          {bn ? 'অনুমোদন ও সক্রিয় করুন' : 'Approve & Credit'}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Filters */}
          <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-4 flex flex-wrap gap-3 items-center">
            <div className="relative flex-1 min-w-[220px]">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={bn ? 'রেফারেন্স, TrxID, Sender বা ব্যবসা...' : 'Search ref, TrxID, sender, or business...'}
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm outline-none focus:border-[#D9571A]"
              />
            </div>
            <select
              value={gatewayFilter}
              onChange={(e) => setGatewayFilter(e.target.value)}
              className="px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 text-sm bg-white dark:bg-zinc-950 outline-none focus:border-[#D9571A]"
            >
              <option value="all">{bn ? 'সব গেটওয়ে' : 'All Gateways'}</option>
              <option value="bkash_manual">bKash Manual</option>
              <option value="nagad_manual">Nagad Manual</option>
              <option value="bank_manual">Bank Manual</option>
              <option value="uddoktapay">UddoktaPay</option>
              <option value="bkash">bKash API</option>
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 text-sm bg-white dark:bg-zinc-950 outline-none focus:border-[#D9571A]"
            >
              <option value="all">{bn ? 'সব স্ট্যাটাস' : 'All Statuses'}</option>
              <option value="pending">pending</option>
              <option value="completed">completed</option>
              <option value="rejected">rejected</option>
              <option value="processing">processing</option>
              <option value="failed">failed</option>
              <option value="cancelled">cancelled</option>
            </select>
          </div>

          {/* All Payments Table */}
          <section className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 overflow-x-auto">
            <table className="w-full text-sm text-left min-w-[980px]">
              <thead className="bg-gray-50 dark:bg-zinc-800/70 border-b border-gray-200/80 dark:border-zinc-800 text-xs text-gray-500 dark:text-zinc-400 uppercase">
                <tr>
                  <th className="px-4 py-3">{bn ? 'রেফারেন্স ও সময়' : 'Ref & Date'}</th>
                  <th className="px-4 py-3">{bn ? 'ইউজার / ব্যবসা' : 'Customer'}</th>
                  <th className="px-4 py-3">{bn ? 'মেথড ও Sender' : 'Method & Sender'}</th>
                  <th className="px-4 py-3">TxID</th>
                  <th className="px-4 py-3">{bn ? 'টাকা / প্যাকেজ' : 'Amount / Target'}</th>
                  <th className="px-4 py-3">{bn ? 'স্ট্যাটাস' : 'Status'}</th>
                  <th className="px-4 py-3 text-right">{bn ? 'অ্যাকশন' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-zinc-800">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-gray-400">
                      {bn ? 'কোনো পেমেন্ট রেকর্ড পাওয়া যায়নি।' : 'No payment records found.'}
                    </td>
                  </tr>
                ) : (
                  filtered.map((p) => (
                    <tr key={`${p.tenantId}:${p.paymentId}`} className="hover:bg-gray-50/70 dark:hover:bg-zinc-800/40">
                      <td className="px-4 py-3">
                        <div className="font-mono text-xs font-semibold text-gray-900 dark:text-zinc-100">{p.paymentReference}</div>
                        <div className="text-[11px] text-gray-400 tabular-nums">
                          {p.createdAt ? p.createdAt.slice(0, 16).replace('T', ' ') : '—'}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-gray-900 dark:text-zinc-100">{p.businessName}</div>
                        <div className="text-xs text-gray-500">{p.customerName || p.ownerEmail}</div>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <div className="capitalize font-semibold text-gray-700 dark:text-zinc-200">
                          {p.gateway.replace('_', ' ')}
                        </div>
                        {p.senderNumber && <div className="font-mono text-gray-500">{p.senderNumber}</div>}
                      </td>
                      <td className="px-4 py-3 text-xs font-mono">
                        <div>{p.gatewayTransactionId || '—'}</div>
                        {p.duplicateTxFlag && (
                          <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-bold">
                            DUPLICATE
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        <div className="font-bold text-gray-900 dark:text-zinc-100">৳{p.amount.toLocaleString('en-US')}</div>
                        <div className="text-[11px] text-gray-500">
                          {p.paymentTargetType === 'subscription'
                            ? `Plan: ${p.subscriptionPlanId} (${p.billingCycle})`
                            : `${p.credits} credits`}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`text-xs font-semibold px-2 py-0.5 rounded capitalize ${
                            p.paymentStatus === 'completed'
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : p.paymentStatus === 'rejected' || p.paymentStatus === 'failed' || p.paymentStatus === 'cancelled'
                              ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                              : 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                          }`}
                        >
                          {p.paymentStatus}
                        </span>
                        {p.rejectionReason && (
                          <div className="text-[10px] text-rose-600 mt-0.5 max-w-[160px] truncate" title={p.rejectionReason}>
                            {p.rejectionReason}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                        {canOperate && p.paymentStatus === 'pending' && p.gateway.endsWith('_manual') && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setApproveTarget(p);
                                setApproveNote('');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                            >
                              <CheckCircle2 size={12} />
                              {bn ? 'অনুমোদন' : 'Approve'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRejectTarget(p);
                                setRejectReason('');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
                            >
                              <XCircle size={12} />
                              {bn ? 'বাতিল' : 'Reject'}
                            </button>
                          </>
                        )}
                        {canOperate && p.paymentStatus !== 'completed' && !p.gateway.endsWith('_manual') && (
                          <button
                            type="button"
                            disabled={verifyingId === p.paymentId}
                            onClick={() => void handleReverify(p)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FFF1EB] text-[#D9571A] hover:bg-[#FFE4D6] text-xs font-semibold disabled:opacity-60"
                          >
                            <ShieldCheck size={13} />
                            <span>{bn ? 'যাচাই' : 'Re-verify'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setNoteTarget(p);
                            setNoteText('');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-zinc-700 hover:bg-gray-100 dark:hover:bg-zinc-800 text-xs font-semibold text-gray-700 dark:text-zinc-200"
                        >
                          <FileText size={13} />
                          <span>{bn ? 'নোট' : 'Note'}</span>
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </section>
        </>
      )}

      {/* Approve Manual Payment Modal */}
      {approveTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleApproveSubmit}
            className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200 dark:border-zinc-800 shadow-2xl w-full max-w-md p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-emerald-700 dark:text-emerald-400">
                {bn ? 'ম্যানুয়াল পেমেন্ট অনুমোদন' : 'Approve Manual Payment'}
              </h2>
              <button type="button" onClick={() => setApproveTarget(null)} className="p-1 text-gray-400">
                <X size={18} />
              </button>
            </div>
            <div className="text-xs bg-gray-50 dark:bg-zinc-800/70 rounded-xl p-3 space-y-1">
              <div><strong>{approveTarget.businessName}</strong> ({approveTarget.ownerEmail})</div>
              <div>Method: {approveTarget.gateway.replace('_', ' ')} · Sender: <span className="font-mono">{approveTarget.senderNumber}</span></div>
              <div>TxID: <span className="font-mono font-bold">{approveTarget.gatewayTransactionId}</span></div>
              <div>Amount: <strong className="tabular-nums">৳{approveTarget.amount.toLocaleString('en-US')}</strong></div>
            </div>
            <input
              type="text"
              value={approveNote}
              onChange={(e) => setApproveNote(e.target.value)}
              placeholder={bn ? 'ঐচ্ছিক অ্যাডমিন নোট...' : 'Optional approval note...'}
              className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setApproveTarget(null)} className="px-4 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 text-xs font-semibold">
                {bn ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={actionSubmitting}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold"
              >
                {actionSubmitting ? (bn ? 'হচ্ছে...' : 'Approving...') : bn ? 'নিশ্চিত অনুমোদন' : 'Confirm Approve'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Reject Manual Payment Modal */}
      {rejectTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleRejectSubmit}
            className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200 dark:border-zinc-800 shadow-2xl w-full max-w-md p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-rose-700 dark:text-rose-400">
                {bn ? 'পেমেন্ট বাতিল (রিজেক্ট)' : 'Reject Manual Payment'}
              </h2>
              <button type="button" onClick={() => setRejectTarget(null)} className="p-1 text-gray-400">
                <X size={18} />
              </button>
            </div>
            <p className="text-xs text-gray-600 dark:text-zinc-300">
              {rejectTarget.businessName} · TrxID: <span className="font-mono font-bold">{rejectTarget.gatewayTransactionId}</span> (৳{rejectTarget.amount})
            </p>
            <textarea
              required
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder={bn ? 'রিজেক্ট করার কারণ লিখুন (কমপক্ষে ৪ অক্ষর)...' : 'Mandatory rejection reason (min 4 chars)...'}
              className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRejectTarget(null)} className="px-4 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 text-xs font-semibold">
                {bn ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={actionSubmitting}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-semibold"
              >
                {actionSubmitting ? (bn ? 'হচ্ছে...' : 'Rejecting...') : bn ? 'রিজেক্ট নিশ্চিত করুন' : 'Confirm Reject'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Immutable Correction Note Modal */}
      {noteTarget && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveNote}
            className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200 dark:border-zinc-800 shadow-xl w-full max-w-md p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-gray-900 dark:text-zinc-100">
                {bn ? 'অপরিবর্তনীয় কারেকশন নোট' : 'Immutable Correction Note'}
              </h2>
              <button type="button" onClick={() => setNoteTarget(null)} className="p-1 text-gray-400">
                <X size={18} />
              </button>
            </div>
            <textarea
              required
              rows={3}
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              placeholder={bn ? 'সমন্বয় বা পর্যবেক্ষণ নোট লিখুন...' : 'Write audit correction note...'}
              className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm outline-none focus:border-[#D9571A]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNoteTarget(null)}
                className="px-4 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 text-sm font-medium"
              >
                {bn ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={savingNote}
                className="px-4 py-2 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] disabled:opacity-60 text-white text-sm font-semibold"
              >
                {savingNote ? (bn ? 'হচ্ছে...' : 'Saving...') : bn ? 'লগ করুন' : 'Log Note'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
