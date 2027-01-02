import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Coins,
  Download,
  Gift,
  Infinity as InfinityIcon,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { useApp } from '../../context/AppContext';
import { useSuperAdminIdentity } from '../../components/super-admin/SuperAdminLayout';
import {
  adjustTenantCredits,
  downloadCreditsLedgerCsv,
  fetchSuperAdminCredits,
  saveCreditPricing,
  type AdminCreditActionMode,
  type CreditPricingSettings,
  type CreditTxType,
  type SuperAdminCreditTxRow,
} from '../../services/superAdminClient';

interface TenantBalanceRow {
  tenantId: string;
  businessName: string;
  ownerName?: string;
  email: string;
  planId?: 'starter' | 'growth' | 'business';
  availableCredits: number;
  totalPurchased: number;
  totalBonusCredits: number;
  totalUsed: number;
  unlimitedAI: boolean;
  unlimitedAIUntil: string;
  unlimitedAIActive: boolean;
}

const TX_TYPE_META: Record<CreditTxType, { bn: string; en: string; cls: string }> = {
  purchase: { bn: 'ক্রয়', en: 'Purchase', cls: 'bg-emerald-50 text-emerald-700' },
  manual_recharge: { bn: 'ম্যানুয়াল রিচার্জ', en: 'Manual Recharge', cls: 'bg-emerald-50 text-emerald-700' },
  bonus_credit: { bn: 'বোনাস ক্রেডিট', en: 'Bonus Credit', cls: 'bg-amber-50 text-amber-800' },
  subscription_allocation: { bn: 'প্ল্যান অ্যালোকেশন', en: 'Plan Allocation', cls: 'bg-sky-50 text-sky-700' },
  deduction: { bn: 'AI ব্যবহার', en: 'AI Usage', cls: 'bg-rose-50 text-rose-700' },
  ai_usage: { bn: 'AI ব্যবহার', en: 'AI Usage', cls: 'bg-rose-50 text-rose-700' },
  admin_deduction: { bn: 'অ্যাডমিন কর্তন', en: 'Admin Deduction', cls: 'bg-rose-50 text-rose-700' },
  refund: { bn: 'রিফান্ড', en: 'Refund', cls: 'bg-sky-50 text-sky-700' },
  adjustment: { bn: 'ব্যালেন্স সেট/সমন্বয়', en: 'Adjustment', cls: 'bg-purple-50 text-purple-700' },
};

const MODE_LABELS: Record<AdminCreditActionMode, { bn: string; en: string }> = {
  add: { bn: 'ক্রেডিট যোগ (Manual Recharge)', en: 'Add Credits (Manual Recharge)' },
  deduct: { bn: 'ক্রেডিট কর্তন (Admin Deduction)', en: 'Deduct Credits' },
  set: { bn: 'সঠিক ব্যালেন্স সেট করুন', en: 'Set Exact Balance' },
  bonus: { bn: 'বোনাস ক্রেডিট দিন', en: 'Grant Bonus Credits' },
  refund: { bn: 'রিফান্ড যোগ করুন', en: 'Refund Credits' },
  subscription_allocation: { bn: 'সাবস্ক্রিপশন অ্যালোকেশন', en: 'Subscription Allocation' },
  unlimited_ai: { bn: 'আনলিমিটেড AI নির্ধারণ করুন', en: 'Assign Unlimited AI Usage' },
};

const DEFAULT_PRICING: CreditPricingSettings = {
  salesAgent: {
    enabled: true,
    inputTokenCreditRate: 0,
    outputTokenCreditRate: 0,
    minChargePerRequest: 1,
  },
  assistant: {
    enabled: false,
    inputTokenCreditRate: 0,
    outputTokenCreditRate: 0,
    minChargePerRequest: 0,
  },
  lowBalanceWarningThreshold: 100,
  updatedAt: '',
  updatedBy: '',
};

export function SuperAdminCreditsPage() {
  const { user, language, showToast } = useApp();
  const { canOperate } = useSuperAdminIdentity();
  const bn = language === 'bn';

  const [activeTab, setActiveTab] = useState<'ledger' | 'pricing'>('ledger');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [summary, setSummary] = useState({
    totalCreditsSold: 0,
    totalCreditsConsumed: 0,
    totalCreditsRemaining: 0,
    totalBonusCreditsGranted: 0,
    unlimitedTenantsCount: 0,
  });
  const [balances, setBalances] = useState<TenantBalanceRow[]>([]);
  const [transactions, setTransactions] = useState<SuperAdminCreditTxRow[]>([]);
  const [pricing, setPricing] = useState<CreditPricingSettings>(DEFAULT_PRICING);
  const [pricingReason, setPricingReason] = useState('');
  const [savingPricing, setSavingPricing] = useState(false);

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | CreditTxType>('all');
  const [exporting, setExporting] = useState(false);

  // Action modal + confirmation dialog
  const [modalOpen, setModalOpen] = useState(false);
  const [userPickerSearch, setUserPickerSearch] = useState('');
  const [tenantId, setTenantId] = useState('');
  const [mode, setMode] = useState<AdminCreditActionMode>('add');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [adminNote, setAdminNote] = useState('');
  const [unlimitedToggle, setUnlimitedToggle] = useState(true);
  const [unlimitedUntil, setUnlimitedUntil] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetchSuperAdminCredits(user);
      setSummary({
        totalCreditsSold: res.summary.totalCreditsSold || 0,
        totalCreditsConsumed: res.summary.totalCreditsConsumed || 0,
        totalCreditsRemaining: res.summary.totalCreditsRemaining || 0,
        totalBonusCreditsGranted: res.summary.totalBonusCreditsGranted || 0,
        unlimitedTenantsCount: res.summary.unlimitedTenantsCount || 0,
      });
      setBalances(res.tenantBalances);
      setTransactions(res.transactions);
      if (res.pricing) setPricing(res.pricing);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'ক্রেডিট ডেটা লোড করা যায়নি।');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  // Honor ?tenantId=... query or sessionStorage handoff from User Management
  useEffect(() => {
    if (balances.length === 0) return;
    let linkedTenant = '';
    try {
      const qs = new URLSearchParams(window.location.search);
      linkedTenant = qs.get('tenantId') || sessionStorage.getItem('sp_admin_credit_tenant_id') || '';
      if (linkedTenant) sessionStorage.removeItem('sp_admin_credit_tenant_id');
    } catch {
      linkedTenant = '';
    }
    if (linkedTenant && balances.some((b) => b.tenantId === linkedTenant)) {
      setTenantId(linkedTenant);
      setModalOpen(true);
    }
  }, [balances]);

  const selectedBalance = useMemo(
    () => balances.find((b) => b.tenantId === tenantId) || null,
    [balances, tenantId]
  );

  const filteredPickerUsers = useMemo(() => {
    const q = userPickerSearch.trim().toLowerCase();
    if (!q) return balances;
    return balances.filter(
      (b) =>
        b.businessName.toLowerCase().includes(q) ||
        (b.ownerName || '').toLowerCase().includes(q) ||
        b.email.toLowerCase().includes(q) ||
        b.tenantId.toLowerCase().includes(q)
    );
  }, [balances, userPickerSearch]);

  const filteredTx = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (typeFilter !== 'all' && tx.type !== typeFilter) return false;
      if (!q) return true;
      return (
        tx.transactionId.toLowerCase().includes(q) ||
        tx.tenantId.toLowerCase().includes(q) ||
        tx.businessName.toLowerCase().includes(q) ||
        tx.description.toLowerCase().includes(q) ||
        tx.referenceId.toLowerCase().includes(q) ||
        (tx.adminNote || '').toLowerCase().includes(q)
      );
    });
  }, [transactions, search, typeFilter]);

  const handleExport = async () => {
    if (!user) return;
    setExporting(true);
    try {
      await downloadCreditsLedgerCsv(user, { type: typeFilter, search });
      showToast(bn ? 'ক্রেডিট লেজার CSV ডাউনলোড হয়েছে।' : 'Credit ledger CSV downloaded.');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'CSV ডাউনলোড ব্যর্থ হয়েছে।', 'warning');
    } finally {
      setExporting(false);
    }
  };

  const handleRequestConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!tenantId) {
      showToast(bn ? 'একজন ইউজার নির্বাচন করুন।' : 'Please select a user.', 'warning');
      return;
    }
    if (reason.trim().length < 4) {
      showToast(bn ? 'কারণ (কমপক্ষে ৪ অক্ষর) লেখা বাধ্যতামূলক।' : 'Reason is required (min 4 chars).', 'warning');
      return;
    }
    if (mode !== 'unlimited_ai') {
      const parsedAmt = Math.trunc(Number(amount));
      if (!Number.isFinite(parsedAmt) || (mode === 'set' ? parsedAmt < 0 : parsedAmt < 1)) {
        showToast(bn ? 'সঠিক ক্রেডিট পরিমাণ লিখুন।' : 'Enter a valid credit amount.', 'warning');
        return;
      }
    }
    setConfirmOpen(true);
  };

  const handleConfirmExecute = async () => {
    if (!user || !tenantId) return;
    setSubmitting(true);
    try {
      if (mode === 'unlimited_ai') {
        await adjustTenantCredits(user, {
          tenantId,
          mode: 'unlimited_ai',
          unlimitedAI: unlimitedToggle,
          unlimitedAIUntil: unlimitedToggle && unlimitedUntil ? `${unlimitedUntil}T23:59:59.000Z` : '',
          reason: reason.trim(),
          adminNote: adminNote.trim() || undefined,
        });
        showToast(bn ? 'আনলিমিটেড AI স্ট্যাটাস আপডেট হয়েছে।' : 'Unlimited AI status updated.');
      } else {
        const parsedAmt = Math.trunc(Number(amount));
        await adjustTenantCredits(user, {
          tenantId,
          mode,
          amount: parsedAmt,
          reason: reason.trim(),
          adminNote: adminNote.trim() || undefined,
        });
        showToast(bn ? 'ক্রেডিট সফলভাবে সমন্বয় হয়েছে।' : 'Credits updated atomically.');
      }
      setConfirmOpen(false);
      setModalOpen(false);
      setAmount('');
      setReason('');
      setAdminNote('');
      setUnlimitedUntil('');
      await load();
    } catch (err: unknown) {
      setConfirmOpen(false);
      showToast(err instanceof Error ? err.message : 'সমন্বয় ব্যর্থ হয়েছে।', 'warning');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSavePricing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSavingPricing(true);
    try {
      const res = await saveCreditPricing(user, {
        salesAgent: pricing.salesAgent,
        assistant: pricing.assistant,
        lowBalanceWarningThreshold: pricing.lowBalanceWarningThreshold,
        reason: pricingReason.trim() || 'Updated AI credit pricing rates',
      });
      setPricing(res.pricing);
      setPricingReason('');
      showToast(bn ? 'AI ক্রেডিট প্রাইসিং সংরক্ষিত হয়েছে।' : 'Credit pricing saved.');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'প্রাইসিং সংরক্ষণ ব্যর্থ হয়েছে।', 'warning');
    } finally {
      setSavingPricing(false);
    }
  };

  const openModalForTenant = (tid: string, nextMode: AdminCreditActionMode = 'add') => {
    setTenantId(tid);
    setMode(nextMode);
    const target = balances.find((b) => b.tenantId === tid);
    if (target) {
      setUnlimitedToggle(!target.unlimitedAIActive);
      setUnlimitedUntil(target.unlimitedAIUntil ? target.unlimitedAIUntil.slice(0, 10) : '');
    }
    setUserPickerSearch('');
    setAmount('');
    setReason('');
    setAdminNote('');
    setModalOpen(true);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-zinc-100">
            {bn ? 'ক্রেডিট ম্যানেজমেন্ট ও প্রাইসিং' : 'Credit Management & Pricing'}
          </h1>
          <p className="text-sm text-gray-500 dark:text-zinc-400 mt-1">
            {bn
              ? 'সকল ম্যানুয়াল ক্রেডিট পরিবর্তন সার্ভার ট্রানজ্যাকশন ও অডিট লগসহ সম্পন্ন হয় (নেগেটিভ ব্যালেন্স নিষিদ্ধ)।'
              : 'All manual adjustments run atomically server-side with audit logs (negative balances blocked).'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canOperate && (
            <button
              type="button"
              onClick={() => openModalForTenant(tenantId || balances[0]?.tenantId || '', 'add')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold"
            >
              <Plus size={15} />
              <span>{bn ? 'ক্রেডিট / আনলিমিটেড অ্যাকশন' : 'Manage Credits'}</span>
            </button>
          )}
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExport()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-gray-50 dark:hover:bg-zinc-800 text-sm font-medium text-gray-700 dark:text-zinc-200 disabled:opacity-60"
          >
            <Download size={15} />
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

      {/* 5 Global Credit KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
        <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-4">
          <div className="text-xs text-gray-500 font-medium">{bn ? 'মোট বিক্রিত/রিচার্জ' : 'Total Purchased'}</div>
          <div className="text-2xl font-bold text-gray-900 tabular-nums mt-1">
            {summary.totalCreditsSold.toLocaleString('en-US')}
          </div>
        </div>
        <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200 dark:border-zinc-800/90 p-4">
          <div className="text-xs text-amber-800 font-medium inline-flex items-center gap-1">
            <Gift size={13} />
            {bn ? 'মোট বোনাস' : 'Total Bonus'}
          </div>
          <div className="text-2xl font-bold text-amber-900 tabular-nums mt-1">
            {summary.totalBonusCreditsGranted.toLocaleString('en-US')}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-gray-200/90 p-4">
          <div className="text-xs text-gray-500 font-medium">{bn ? 'মোট ব্যবহৃত' : 'Total Consumed'}</div>
          <div className="text-2xl font-bold text-gray-900 tabular-nums mt-1">
            {summary.totalCreditsConsumed.toLocaleString('en-US')}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-gray-200/90 p-4">
          <div className="text-xs text-gray-500 font-medium">{bn ? 'মোট অবশিষ্ট ব্যালেন্স' : 'Total Remaining'}</div>
          <div className="text-2xl font-bold text-[#D9571A] tabular-nums mt-1">
            {summary.totalCreditsRemaining.toLocaleString('en-US')}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-gray-200/90 p-4">
          <div className="text-xs text-purple-700 font-medium inline-flex items-center gap-1">
            <InfinityIcon size={13} />
            {bn ? 'আনলিমিটেড AI' : 'Unlimited AI'}
          </div>
          <div className="text-2xl font-bold text-purple-800 tabular-nums mt-1">
            {summary.unlimitedTenantsCount.toLocaleString('en-US')}
          </div>
        </div>
      </div>

      {/* Sub-navigation tabs */}
      <div className="inline-flex p-1 rounded-xl bg-gray-100 text-xs font-semibold">
        <button
          type="button"
          onClick={() => setActiveTab('ledger')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg transition-colors ${
            activeTab === 'ledger' ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-500 hover:text-gray-800'
          }`}
        >
          <Coins size={14} />
          {bn ? 'ব্যালেন্স ও ক্রেডিট লেজার' : 'Balances & Credit Ledger'}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('pricing')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg transition-colors ${
            activeTab === 'pricing' ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-500 hover:text-gray-800'
          }`}
        >
          <Settings2 size={14} />
          {bn ? 'AI ক্রেডিট প্রাইসিং সেটিংস' : 'AI Credit Pricing Settings'}
        </button>
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {activeTab === 'ledger' ? (
        <>
          {/* Tenant Balances */}
          <section className="bg-white rounded-2xl border border-gray-200/90 overflow-x-auto">
            <div className="px-5 py-3.5 border-b border-gray-200/80 flex items-center gap-2">
              <Coins size={16} className="text-[#D9571A]" />
              <h2 className="text-sm font-bold text-gray-900">
                {bn ? 'ইউজারভিত্তিক ক্রেডিট ব্যালেন্স' : 'Tenant Credit Balances'}
              </h2>
            </div>
            <table className="w-full text-sm text-left min-w-[780px]">
              <thead className="bg-gray-50 text-xs text-gray-500 uppercase border-b border-gray-100">
                <tr>
                  <th className="px-4 py-2.5">{bn ? 'ব্যবসা / ইউজার' : 'Business / User'}</th>
                  <th className="px-4 py-2.5">{bn ? 'উপলব্ধ' : 'Available'}</th>
                  <th className="px-4 py-2.5">{bn ? 'ক্রয়কৃত' : 'Purchased'}</th>
                  <th className="px-4 py-2.5">{bn ? 'বোনাস' : 'Bonus'}</th>
                  <th className="px-4 py-2.5">{bn ? 'ব্যবহৃত' : 'Used'}</th>
                  <th className="px-4 py-2.5">{bn ? 'আনলিমিটেড AI' : 'Unlimited AI'}</th>
                  <th className="px-4 py-2.5 text-right">{bn ? 'অ্যাকশন' : 'Action'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {balances.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-6 text-center text-gray-400">
                      {bn ? 'কোনো টেন্যান্ট ব্যালেন্স পাওয়া যায়নি।' : 'No tenant balances yet.'}
                    </td>
                  </tr>
                ) : (
                  balances.map((b) => (
                    <tr key={b.tenantId} className="hover:bg-gray-50/70">
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-gray-900">{b.businessName}</div>
                        <div className="text-xs text-gray-500">
                          {b.ownerName ? `${b.ownerName} · ` : ''}{b.email}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 font-bold text-gray-900 tabular-nums">
                        {b.availableCredits.toLocaleString('en-US')}
                      </td>
                      <td className="px-4 py-2.5 tabular-nums">{b.totalPurchased.toLocaleString('en-US')}</td>
                      <td className="px-4 py-2.5 tabular-nums text-amber-800">
                        {(b.totalBonusCredits || 0).toLocaleString('en-US')}
                      </td>
                      <td className="px-4 py-2.5 tabular-nums">{b.totalUsed.toLocaleString('en-US')}</td>
                      <td className="px-4 py-2.5">
                        {b.unlimitedAIActive ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-purple-50 text-purple-700 text-xs font-semibold">
                            <InfinityIcon size={12} />
                            {b.unlimitedAIUntil ? b.unlimitedAIUntil.slice(0, 10) : bn ? 'সক্রিয়' : 'Active'}
                          </span>
                        ) : (
                          <span className="text-xs text-gray-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right space-x-2 whitespace-nowrap">
                        {canOperate ? (
                          <>
                            <button
                              type="button"
                              onClick={() => openModalForTenant(b.tenantId, 'add')}
                              className="text-xs font-semibold text-[#D9571A] hover:underline"
                            >
                              {bn ? 'সমন্বয়' : 'Adjust'}
                            </button>
                            <button
                              type="button"
                              onClick={() => openModalForTenant(b.tenantId, 'unlimited_ai')}
                              className="text-xs font-semibold text-purple-700 dark:text-purple-400 hover:underline"
                            >
                              Unlimited
                            </button>
                          </>
                        ) : (
                          <span className="text-xs text-gray-400">Read-only</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </section>

          {/* Ledger Filters + History */}
          <div className="bg-white rounded-2xl border border-gray-200/90 p-4 flex flex-wrap gap-3 items-center">
            <div className="relative flex-1 min-w-[220px]">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={bn ? 'ট্রানজ্যাকশন ID, ব্যবসা, নোট বা রেফারেন্স...' : 'Search tx, tenant, note, reference...'}
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
              />
            </div>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)}
              className="px-3 py-2 rounded-xl border border-gray-200 text-sm bg-white outline-none focus:border-[#D9571A]"
            >
              <option value="all">{bn ? 'সব ধরন' : 'All Types'}</option>
              <option value="manual_recharge">{bn ? 'ম্যানুয়াল রিচার্জ' : 'Manual Recharge'}</option>
              <option value="bonus_credit">{bn ? 'বোনাস ক্রেডিট' : 'Bonus Credit'}</option>
              <option value="purchase">{bn ? 'ক্রয়' : 'Purchase'}</option>
              <option value="ai_usage">{bn ? 'AI ব্যবহার (Token)' : 'AI Usage'}</option>
              <option value="deduction">{bn ? 'AI ব্যবহার (Legacy)' : 'Legacy Deduction'}</option>
              <option value="admin_deduction">{bn ? 'অ্যাডমিন কর্তন' : 'Admin Deduction'}</option>
              <option value="refund">{bn ? 'রিফান্ড' : 'Refund'}</option>
              <option value="subscription_allocation">{bn ? 'প্ল্যান অ্যালোকেশন' : 'Plan Allocation'}</option>
              <option value="adjustment">{bn ? 'সমন্বয় / সেট ব্যালেন্স' : 'Adjustment / Set'}</option>
            </select>
          </div>

          <section className="bg-white rounded-2xl border border-gray-200/90 overflow-x-auto">
            <table className="w-full text-sm text-left min-w-[860px]">
              <thead className="bg-gray-50 text-xs text-gray-500 uppercase border-b border-gray-200/80">
                <tr>
                  <th className="px-4 py-3">{bn ? 'তারিখ' : 'Date'}</th>
                  <th className="px-4 py-3">{bn ? 'ব্যবসা' : 'Tenant'}</th>
                  <th className="px-4 py-3">{bn ? 'ধরন' : 'Type'}</th>
                  <th className="px-4 py-3">{bn ? 'পরিমাণ' : 'Amount'}</th>
                  <th className="px-4 py-3">{bn ? 'আগে → পরে' : 'Before → After'}</th>
                  <th className="px-4 py-3">{bn ? 'বিবরণ / কারণ / নোট' : 'Description / Note'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredTx.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-gray-400">
                      {bn ? 'কোনো ক্রেডিট লেনদেন পাওয়া যায়নি।' : 'No credit transactions found.'}
                    </td>
                  </tr>
                ) : (
                  filteredTx.map((tx) => {
                    const meta = TX_TYPE_META[tx.type] || TX_TYPE_META.adjustment;
                    return (
                      <tr key={`${tx.tenantId}:${tx.transactionId}`} className="hover:bg-gray-50/70">
                        <td className="px-4 py-3 text-xs text-gray-500 tabular-nums whitespace-nowrap">
                          {tx.createdAt ? tx.createdAt.slice(0, 16).replace('T', ' ') : '—'}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-gray-900">{tx.businessName}</div>
                          <div className="text-[11px] font-mono text-gray-400">{tx.tenantId}</div>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${meta.cls}`}>
                            {bn ? meta.bn : meta.en}
                          </span>
                        </td>
                        <td
                          className={`px-4 py-3 font-bold tabular-nums ${
                            tx.amount >= 0 ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {tx.amount >= 0 ? `+${tx.amount}` : tx.amount}
                        </td>
                        <td className="px-4 py-3 text-xs text-gray-600 tabular-nums whitespace-nowrap">
                          {tx.balanceBefore} → {tx.balanceAfter}
                        </td>
                        <td className="px-4 py-3 text-xs text-gray-600">
                          <div>{tx.description}</div>
                          {tx.adminNote && (
                            <div className="text-[11px] text-amber-800 mt-0.5">
                              {bn ? 'নোট:' : 'Note:'} {tx.adminNote}
                            </div>
                          )}
                          {tx.adminId && (
                            <div className="text-[10px] text-gray-400">Admin: {tx.adminId}</div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </section>
        </>
      ) : (
        /* Admin-Configurable AI Credit Pricing Settings */
        <form onSubmit={handleSavePricing} className="bg-white rounded-2xl border border-gray-200/90 p-6 space-y-6">
          <div>
            <h2 className="text-base font-bold text-gray-900">
              {bn ? 'AI ক্রেডিট প্রাইসিং ইঞ্জিন (Groq / OpenAI / Gemini)' : 'AI Credit Pricing Engine'}
            </h2>
            <p className="text-xs text-gray-500 mt-1">
              {bn
                ? 'কোনো স্থির হার জোর করে বসানো হয়নি — Sales Agent এবং AI Assistant-এর জন্য আলাদাভাবে ক্রেডিট কাটার হার নির্ধারণ করুন।'
                : 'Configure independent credit deduction rules for Sales Agent and AI Assistant using real token usage.'}
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Sales Agent Pricing */}
            <div className="rounded-xl border border-gray-200 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-gray-900">AI Sales Agent (Messenger)</h3>
                  <p className="text-[11px] text-gray-500">
                    {bn ? 'প্রতিটি সফল রিপ্লাইয়ের পর ক্রেডিট কাটবে।' : 'Charged only after Meta confirms delivery.'}
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pricing.salesAgent.enabled}
                    onChange={(e) =>
                      setPricing((p) => ({
                        ...p,
                        salesAgent: { ...p.salesAgent, enabled: e.target.checked },
                      }))
                    }
                    className="rounded border-gray-300 text-[#D9571A] focus:ring-[#D9571A]"
                  />
                  {pricing.salesAgent.enabled ? (bn ? 'চালু' : 'Enabled') : bn ? 'বন্ধ' : 'Disabled'}
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block text-gray-600 mb-1">{bn ? 'সর্বনিম্ন চার্জ / রিপ্লাই' : 'Min Charge / Reply'}</label>
                  <input
                    type="number"
                    min={0}
                    max={1000}
                    value={pricing.salesAgent.minChargePerRequest}
                    onChange={(e) =>
                      setPricing((p) => ({
                        ...p,
                        salesAgent: { ...p.salesAgent, minChargePerRequest: Number(e.target.value) || 0 },
                      }))
                    }
                    className="w-full px-3 py-2 rounded-lg border border-gray-200 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-gray-600 mb-1">{bn ? 'Input হার / 1K টোকেন' : 'Input / 1K Tokens'}</label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    max={1000}
                    value={pricing.salesAgent.inputTokenCreditRate}
                    onChange={(e) =>
                      setPricing((p) => ({
                        ...p,
                        salesAgent: { ...p.salesAgent, inputTokenCreditRate: Number(e.target.value) || 0 },
                      }))
                    }
                    className="w-full px-3 py-2 rounded-lg border border-gray-200 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-gray-600 mb-1">{bn ? 'Output হার / 1K টোকেন' : 'Output / 1K Tokens'}</label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    max={1000}
                    value={pricing.salesAgent.outputTokenCreditRate}
                    onChange={(e) =>
                      setPricing((p) => ({
                        ...p,
                        salesAgent: { ...p.salesAgent, outputTokenCreditRate: Number(e.target.value) || 0 },
                      }))
                    }
                    className="w-full px-3 py-2 rounded-lg border border-gray-200 tabular-nums"
                  />
                </div>
              </div>
            </div>

            {/* AI Assistant Pricing */}
            <div className="rounded-xl border border-gray-200 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-gray-900">SaaS AI Assistant</h3>
                  <p className="text-[11px] text-gray-500">
                    {bn ? 'বন্ধ থাকলে বর্তমান ফ্রি কোটা চালু থাকবে।' : 'Uses existing free quota when disabled.'}
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pricing.assistant.enabled}
                    onChange={(e) =>
                      setPricing((p) => ({
                        ...p,
                        assistant: { ...p.assistant, enabled: e.target.checked },
                      }))
                    }
                    className="rounded border-gray-300 text-[#D9571A] focus:ring-[#D9571A]"
                  />
                  {pricing.assistant.enabled ? (bn ? 'চালু' : 'Enabled') : bn ? 'বন্ধ' : 'Disabled'}
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block text-gray-600 mb-1">{bn ? 'সর্বনিম্ন চার্জ / মেসেজ' : 'Min Charge / Msg'}</label>
                  <input
                    type="number"
                    min={0}
                    max={1000}
                    value={pricing.assistant.minChargePerRequest}
                    onChange={(e) =>
                      setPricing((p) => ({
                        ...p,
                        assistant: { ...p.assistant, minChargePerRequest: Number(e.target.value) || 0 },
                      }))
                    }
                    className="w-full px-3 py-2 rounded-lg border border-gray-200 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-gray-600 mb-1">{bn ? 'Input হার / 1K টোকেন' : 'Input / 1K Tokens'}</label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    max={1000}
                    value={pricing.assistant.inputTokenCreditRate}
                    onChange={(e) =>
                      setPricing((p) => ({
                        ...p,
                        assistant: { ...p.assistant, inputTokenCreditRate: Number(e.target.value) || 0 },
                      }))
                    }
                    className="w-full px-3 py-2 rounded-lg border border-gray-200 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-gray-600 mb-1">{bn ? 'Output হার / 1K টোকেন' : 'Output / 1K Tokens'}</label>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    max={1000}
                    value={pricing.assistant.outputTokenCreditRate}
                    onChange={(e) =>
                      setPricing((p) => ({
                        ...p,
                        assistant: { ...p.assistant, outputTokenCreditRate: Number(e.target.value) || 0 },
                      }))
                    }
                    className="w-full px-3 py-2 rounded-lg border border-gray-200 tabular-nums"
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">
                {bn ? 'লো-ব্যালেন্স সতর্কতা সীমা (ক্রেডিট)' : 'Low Balance Warning Threshold (credits)'}
              </label>
              <input
                type="number"
                min={1}
                max={100000}
                value={pricing.lowBalanceWarningThreshold}
                onChange={(e) =>
                  setPricing((p) => ({
                    ...p,
                    lowBalanceWarningThreshold: Math.max(1, Number(e.target.value) || 100),
                  }))
                }
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">
                {bn ? 'পরিবর্তনের কারণ (অডিট লগের জন্য)' : 'Audit Log Reason (optional)'}
              </label>
              <input
                type="text"
                value={pricingReason}
                onChange={(e) => setPricingReason(e.target.value)}
                placeholder={bn ? 'যেমন: নতুন Groq টোকেন প্রাইসিং' : 'e.g. Updated Groq token pricing'}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm"
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-gray-100">
            <div className="text-[11px] text-gray-400">
              {pricing.updatedAt
                ? `${bn ? 'শেষ আপডেট:' : 'Last updated:'} ${pricing.updatedAt.slice(0, 16).replace('T', ' ')} (${pricing.updatedBy})`
                : bn
                ? 'ডিফল্ট কনফিগারেশন সক্রিয়'
                : 'Using default configuration'}
            </div>
            {canOperate && (
              <button
                type="submit"
                disabled={savingPricing}
                className="px-5 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] disabled:opacity-60 text-white text-sm font-semibold"
              >
                {savingPricing ? (bn ? 'সেভ হচ্ছে...' : 'Saving...') : bn ? 'প্রাইসিং সংরক্ষণ করুন' : 'Save Pricing'}
              </button>
            )}
          </div>
        </form>
      )}

      {/* Individual Recharge & Unlimited AI Modal */}
      <AnimatePresence>
        {modalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4 overflow-y-auto"
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              onSubmit={handleRequestConfirm}
              className="bg-white rounded-2xl border border-gray-200 shadow-xl w-full max-w-lg p-6 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-gray-900">
                  {bn ? 'ক্রেডিট ও আনলিমিটেড AI ব্যবস্থাপনা' : 'Manage Credits & Unlimited AI'}
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    setModalOpen(false);
                    setConfirmOpen(false);
                  }}
                  className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Searchable User Picker */}
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-gray-700">
                  {bn ? 'ইউজার খুঁজুন ও নির্বাচন করুন' : 'Search & Select User'}
                </label>
                <div className="relative">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input
                    type="text"
                    value={userPickerSearch}
                    onChange={(e) => setUserPickerSearch(e.target.value)}
                    placeholder={bn ? 'নাম, ইমেইল বা ব্যবসা...' : 'Filter by name, email, or business...'}
                    className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-gray-200 text-xs outline-none focus:border-[#D9571A]"
                  />
                </div>
                <select
                  value={tenantId}
                  onChange={(e) => setTenantId(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm bg-white outline-none focus:border-[#D9571A]"
                >
                  <option value="">{bn ? '-- ইউজার বেছে নিন --' : '-- Choose User --'}</option>
                  {filteredPickerUsers.map((b) => (
                    <option key={b.tenantId} value={b.tenantId}>
                      {b.businessName} ({b.email}) — {b.availableCredits} cr
                    </option>
                  ))}
                </select>
                {selectedBalance && (
                  <div className="rounded-xl bg-gray-50 px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
                    <span>
                      {bn ? 'বর্তমান ব্যালেন্স:' : 'Current Balance:'}{' '}
                      <strong className="text-gray-900 tabular-nums">
                        {selectedBalance.availableCredits.toLocaleString('en-US')}
                      </strong>
                    </span>
                    <span className="text-amber-800">
                      {bn ? 'বোনাস:' : 'Bonus:'} {(selectedBalance.totalBonusCredits || 0).toLocaleString('en-US')}
                    </span>
                    {selectedBalance.unlimitedAIActive && (
                      <span className="text-purple-700 font-semibold">Unlimited AI Active</span>
                    )}
                  </div>
                )}
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-medium text-gray-700 dark:text-zinc-300">
                    {bn ? 'অ্যাকশন ধরন' : 'Action Mode'}
                  </label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setMode('add');
                        setAmount('1000');
                        if (!reason) setReason('Admin quick +1000 credit recharge');
                      }}
                      className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold"
                    >
                      +1000
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('deduct');
                        setAmount('200');
                        if (!reason) setReason('Admin quick -200 credit deduction');
                      }}
                      className="px-2 py-0.5 rounded bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-[11px] font-semibold"
                    >
                      -200
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('set');
                        setAmount(String(selectedBalance?.availableCredits ?? 0));
                      }}
                      className="px-2 py-0.5 rounded bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 text-[11px] font-semibold"
                    >
                      {bn ? 'ব্যালেন্স সেট' : 'Set Balance'}
                    </button>
                  </div>
                </div>
                <select
                  value={mode}
                  onChange={(e) => setMode(e.target.value as AdminCreditActionMode)}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 text-sm bg-white dark:bg-zinc-950 outline-none focus:border-[#D9571A]"
                >
                  {(Object.keys(MODE_LABELS) as AdminCreditActionMode[]).map((k) => (
                    <option key={k} value={k}>
                      {bn ? MODE_LABELS[k].bn : MODE_LABELS[k].en}
                    </option>
                  ))}
                </select>
              </div>

              {mode === 'unlimited_ai' ? (
                <div className="rounded-xl border border-purple-200 bg-purple-50/50 p-3.5 space-y-3">
                  <label className="flex items-center gap-2 text-sm font-semibold text-purple-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={unlimitedToggle}
                      onChange={(e) => setUnlimitedToggle(e.target.checked)}
                      className="rounded border-purple-300 text-purple-700 focus:ring-purple-600"
                    />
                    {bn ? 'এই ইউজারের জন্য আনলিমিটেড AI চালু রাখুন' : 'Enable Unlimited AI for this user'}
                  </label>
                  {unlimitedToggle && (
                    <div>
                      <label className="block text-xs text-purple-800 mb-1">
                        {bn ? 'মেয়াদ (ঐচ্ছিক — খালি রাখলে স্থায়ী)' : 'Expiry Date (optional — empty = permanent)'}
                      </label>
                      <input
                        type="date"
                        value={unlimitedUntil}
                        onChange={(e) => setUnlimitedUntil(e.target.value)}
                        className="w-full px-3 py-1.5 rounded-lg border border-purple-200 bg-white text-sm"
                      />
                    </div>
                  )}
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">
                    {mode === 'set'
                      ? bn ? 'নতুন ব্যালেন্স পরিমাণ' : 'New Exact Balance'
                      : bn ? 'ক্রেডিট পরিমাণ' : 'Credit Amount'}
                  </label>
                  <input
                    type="number"
                    min={mode === 'set' ? 0 : 1}
                    max={1000000}
                    required
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder={mode === 'set' ? '0' : '500'}
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  {bn ? 'বাধ্যতামূলক কারণ (কমপক্ষে ৪ অক্ষর)' : 'Mandatory Reason (min 4 chars)'}
                </label>
                <input
                  type="text"
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={bn ? 'যেমন: ব্যাংক ডিপোজিট রিচার্জ / ক্যাম্পেইন বোনাস' : 'e.g. Manual bank deposit / promo bonus'}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  {bn ? 'অ্যাডমিন নোট (ঐচ্ছিক)' : 'Admin Note (optional)'}
                </label>
                <textarea
                  rows={2}
                  value={adminNote}
                  onChange={(e) => setAdminNote(e.target.value)}
                  placeholder={bn ? 'অতিরিক্ত রেফারেন্স বা অভ্যন্তরীণ নোট...' : 'Optional internal note or reference...'}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-gray-200 text-sm font-medium text-gray-700"
                >
                  {bn ? 'বাতিল' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold"
                >
                  {bn ? 'এগিয়ে যান' : 'Review & Confirm'}
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Final Confirmation Dialog */}
      <AnimatePresence>
        {confirmOpen && selectedBalance && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl border border-gray-200 shadow-2xl w-full max-w-sm p-6 space-y-4"
            >
              <div className="flex items-start gap-3">
                <span className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 inline-flex items-center justify-center shrink-0">
                  <AlertTriangle size={18} />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-gray-900">
                    {bn ? 'পরিবর্তনটি নিশ্চিত করুন' : 'Confirm Credit Action'}
                  </h3>
                  <p className="text-xs text-gray-600 mt-1">
                    <strong>{selectedBalance.businessName}</strong> ({selectedBalance.availableCredits} cr)
                  </p>
                </div>
              </div>
              <div className="bg-gray-50 rounded-xl p-3 text-xs space-y-1 text-gray-700">
                <div>
                  <span className="text-gray-500">{bn ? 'অ্যাকশন:' : 'Action:'}</span>{' '}
                  <strong>{bn ? MODE_LABELS[mode].bn : MODE_LABELS[mode].en}</strong>
                </div>
                {mode === 'unlimited_ai' ? (
                  <div>
                    <span className="text-gray-500">{bn ? 'স্ট্যাটাস:' : 'Status:'}</span>{' '}
                    <strong>
                      {unlimitedToggle
                        ? unlimitedUntil
                          ? `${bn ? 'চালু' : 'Enabled'} (${unlimitedUntil})`
                          : bn ? 'স্থায়ীভাবে চালু' : 'Permanent'
                        : bn ? 'বন্ধ' : 'Disabled'}
                    </strong>
                  </div>
                ) : (
                  <div>
                    <span className="text-gray-500">{bn ? 'পরিমাণ:' : 'Amount:'}</span>{' '}
                    <strong className="tabular-nums">{amount}</strong>
                  </div>
                )}
                <div>
                  <span className="text-gray-500">{bn ? 'কারণ:' : 'Reason:'}</span> {reason}
                </div>
                {adminNote && (
                  <div>
                    <span className="text-gray-500">{bn ? 'নোট:' : 'Note:'}</span> {adminNote}
                  </div>
                )}
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setConfirmOpen(false)}
                  className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700"
                >
                  {bn ? 'ফিরে যান' : 'Back'}
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleConfirmExecute()}
                  className="px-4 py-2 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] disabled:opacity-60 text-white text-xs font-semibold"
                >
                  {submitting ? (bn ? 'প্রয়োগ হচ্ছে...' : 'Applying...') : bn ? 'নিশ্চিত ও প্রয়োগ করুন' : 'Confirm & Apply'}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
