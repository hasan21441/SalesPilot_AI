import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Coins,
  Cpu,
  Eye,
  Infinity as InfinityIcon,
  Layers,
  RefreshCw,
  Search,
  ShieldAlert,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { useApp } from '../../context/AppContext';
import {
  fetchSuperAdminClientDetail,
  fetchSuperAdminClients,
  updateClientPlan,
  updateClientStatus,
  type SuperAdminClientDetail,
  type SuperAdminTenantSummary,
  type UserManagementKpis,
} from '../../services/superAdminClient';

const PLAN_LABELS: Record<'starter' | 'growth' | 'business', { bn: string; en: string; cls: string }> = {
  starter: { bn: 'Free / Starter', en: 'Free / Starter', cls: 'bg-gray-100 text-gray-700' },
  growth: { bn: 'Growth', en: 'Growth', cls: 'bg-sky-50 text-sky-700' },
  business: { bn: 'Business', en: 'Business', cls: 'bg-purple-50 text-purple-700' },
};

const TX_BADGE: Record<string, { bn: string; en: string; cls: string }> = {
  purchase: { bn: 'ক্রয়', en: 'Purchase', cls: 'bg-emerald-50 text-emerald-700' },
  manual_recharge: { bn: 'ম্যানুয়াল রিচার্জ', en: 'Manual Recharge', cls: 'bg-emerald-50 text-emerald-700' },
  bonus_credit: { bn: 'বোনাস ক্রেডিট', en: 'Bonus', cls: 'bg-amber-50 text-amber-800' },
  subscription_allocation: { bn: 'প্ল্যান অ্যালোকেশন', en: 'Plan Allocation', cls: 'bg-sky-50 text-sky-700' },
  deduction: { bn: 'AI ব্যবহার', en: 'AI Usage', cls: 'bg-rose-50 text-rose-700' },
  ai_usage: { bn: 'AI ব্যবহার', en: 'AI Usage', cls: 'bg-rose-50 text-rose-700' },
  admin_deduction: { bn: 'অ্যাডমিন কর্তন', en: 'Admin Deduction', cls: 'bg-rose-50 text-rose-700' },
  refund: { bn: 'রিফান্ড', en: 'Refund', cls: 'bg-sky-50 text-sky-700' },
  adjustment: { bn: 'সমন্বয়', en: 'Adjustment', cls: 'bg-purple-50 text-purple-700' },
};

const PAGE_SIZE = 15;

function formatShortDate(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toISOString().slice(0, 16).replace('T', ' ');
}

function isUnlimitedActive(c: { unlimitedAI?: boolean; unlimitedAIUntil?: string }): boolean {
  if (!c.unlimitedAI) return false;
  if (!c.unlimitedAIUntil) return true;
  const ms = Date.parse(c.unlimitedAIUntil);
  return !Number.isFinite(ms) || ms > Date.now();
}

export function SuperAdminClientsPage() {
  const { user, language, showToast, navigate } = useApp();
  const bn = language === 'bn';

  const [clients, setClients] = useState<SuperAdminTenantSummary[]>([]);
  const [serverKpis, setServerKpis] = useState<UserManagementKpis | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'suspended'>('all');
  const [planFilter, setPlanFilter] = useState<'all' | 'starter' | 'growth' | 'business'>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'credits_high' | 'credits_low'>('newest');
  const [page, setPage] = useState(1);

  const [selectedTenantId, setSelectedTenantId] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detail, setDetail] = useState<SuperAdminClientDetail | null>(null);
  const [detailTab, setDetailTab] = useState<'overview' | 'credits' | 'usage'>('overview');

  const [statusReason, setStatusReason] = useState('');
  const [savingStatus, setSavingStatus] = useState(false);

  const [nextPlan, setNextPlan] = useState<'starter' | 'growth' | 'business'>('starter');
  const [planReason, setPlanReason] = useState('');
  const [planAllocateCredits, setPlanAllocateCredits] = useState('');
  const [savingPlan, setSavingPlan] = useState(false);

  const loadClients = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetchSuperAdminClients(user);
      setClients(res.clients);
      if (res.kpis) setServerKpis(res.kpis);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'ইউজার তালিকা লোড করা যায়নি।');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadClients();
  }, [loadClients]);

  const openDetail = async (tenantId: string) => {
    if (!user) return;
    setSelectedTenantId(tenantId);
    setDetailTab('overview');
    setDetailLoading(true);
    setDetail(null);
    setStatusReason('');
    setPlanReason('');
    setPlanAllocateCredits('');
    try {
      const res = await fetchSuperAdminClientDetail(user, tenantId);
      setDetail(res);
      setNextPlan(res.client.planId);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'বিস্তারিত লোড হয়নি।', 'warning');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleToggleStatus = async (nextStatus: 'active' | 'suspended') => {
    if (!user || !selectedTenantId) return;
    if (statusReason.trim().length < 4) {
      showToast(
        bn ? 'স্ট্যাটাস পরিবর্তনের কারণ (কমপক্ষে ৪ অক্ষর) লিখুন।' : 'Enter a reason (min 4 characters).',
        'warning'
      );
      return;
    }
    setSavingStatus(true);
    try {
      await updateClientStatus(user, selectedTenantId, nextStatus, statusReason.trim());
      showToast(
        nextStatus === 'suspended'
          ? bn ? 'অ্যাকাউন্ট স্থগিত করা হয়েছে।' : 'Account suspended.'
          : bn ? 'অ্যাকাউন্ট পুনরায় সক্রিয় করা হয়েছে।' : 'Account reactivated.'
      );
      setStatusReason('');
      await Promise.all([loadClients(), openDetail(selectedTenantId)]);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'স্ট্যাটাস আপডেট হয়নি।', 'warning');
    } finally {
      setSavingStatus(false);
    }
  };

  const handlePlanChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !selectedTenantId) return;
    if (planReason.trim().length < 3) {
      showToast(
        bn ? 'প্ল্যান পরিবর্তনের কারণ লিখুন।' : 'Enter a reason for the plan change.',
        'warning'
      );
      return;
    }
    const allocateCredits = Math.max(0, Math.trunc(Number(planAllocateCredits) || 0));
    setSavingPlan(true);
    try {
      await updateClientPlan(user, selectedTenantId, {
        planId: nextPlan,
        reason: planReason.trim(),
        allocateCredits,
      });
      showToast(bn ? 'সাবস্ক্রিপশন প্ল্যান আপডেট হয়েছে।' : 'Subscription plan updated.');
      setPlanReason('');
      setPlanAllocateCredits('');
      await Promise.all([loadClients(), openDetail(selectedTenantId)]);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'প্ল্যান আপডেট ব্যর্থ হয়েছে।', 'warning');
    } finally {
      setSavingPlan(false);
    }
  };

  const kpis: UserManagementKpis = useMemo(() => {
    if (serverKpis) return serverKpis;
    const now = new Date();
    const todayPrefix = now.toISOString().slice(0, 10);
    const monthPrefix = now.toISOString().slice(0, 7);
    return {
      totalClients: clients.length,
      activeClients: clients.filter((c) => c.status === 'active').length,
      suspendedClients: clients.filter((c) => c.status === 'suspended').length,
      newUsersToday: clients.filter((c) => c.createdAt.startsWith(todayPrefix)).length,
      newUsersThisMonth: clients.filter((c) => c.createdAt.startsWith(monthPrefix)).length,
      freePlanUsers: clients.filter((c) => c.planId === 'starter').length,
      paidPlanUsers: clients.filter((c) => c.planId !== 'starter').length,
    };
  }, [clients, serverKpis]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = clients.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (planFilter !== 'all' && c.planId !== planFilter) return false;
      if (!q) return true;
      return (
        c.businessName.toLowerCase().includes(q) ||
        c.ownerName.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        c.tenantId.toLowerCase().includes(q)
      );
    });
    const sorted = [...list];
    if (sortBy === 'oldest') sorted.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    else if (sortBy === 'credits_high') sorted.sort((a, b) => b.availableCredits - a.availableCredits);
    else if (sortBy === 'credits_low') sorted.sort((a, b) => a.availableCredits - b.availableCredits);
    else sorted.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return sorted;
  }, [clients, search, statusFilter, planFilter, sortBy]);

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter, planFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pagedClients = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const kpiCards = [
    { label: bn ? 'মোট ইউজার' : 'Total Registered', value: kpis.totalClients, icon: Users, tone: 'text-gray-900 bg-gray-100' },
    { label: bn ? 'সক্রিয় ইউজার' : 'Active Users', value: kpis.activeClients, icon: UserCheck, tone: 'text-emerald-700 bg-emerald-50' },
    { label: bn ? 'স্থগিত ইউজার' : 'Suspended', value: kpis.suspendedClients, icon: ShieldAlert, tone: 'text-rose-700 bg-rose-50' },
    { label: bn ? 'আজকের নতুন' : 'New Today', value: kpis.newUsersToday, icon: UserPlus, tone: 'text-[#D9571A] bg-[#FFF5EE]' },
    { label: bn ? 'এই মাসে নতুন' : 'New This Month', value: kpis.newUsersThisMonth, icon: Activity, tone: 'text-sky-700 bg-sky-50' },
    { label: bn ? 'ফ্রি প্ল্যান' : 'Free Plan', value: kpis.freePlanUsers, icon: Layers, tone: 'text-gray-700 bg-gray-100' },
    { label: bn ? 'পেইড প্ল্যান' : 'Paid Plan', value: kpis.paidPlanUsers, icon: Coins, tone: 'text-purple-700 bg-purple-50' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">
            {bn ? 'ইউজার ম্যানেজমেন্ট' : 'User Management'}
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            {bn
              ? 'সকল রেজিস্টার্ড ইউজার, প্ল্যান, ক্রেডিট ব্যালেন্স, Facebook সংযোগ এবং AI ব্যবহারের ইতিহাস পরিচালনা করুন।'
              : 'Monitor registered users, subscription plans, credit balances, Facebook connections, and AI usage.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadClients()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-sm font-medium text-gray-700 transition-colors"
        >
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          <span>{bn ? 'রিফ্রেশ' : 'Refresh'}</span>
        </button>
      </div>

      {/* 7 KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
        {kpiCards.map((card, idx) => {
          const Icon = card.icon;
          return (
            <motion.div
              key={card.label}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25, delay: idx * 0.03 }}
              className="bg-white rounded-2xl border border-gray-200/90 p-3.5 hover:shadow-sm transition-shadow"
            >
              <div className={`w-8 h-8 rounded-lg inline-flex items-center justify-center mb-2 ${card.tone}`}>
                <Icon size={15} />
              </div>
              <div className="text-xl font-bold text-gray-900 tabular-nums">
                {card.value.toLocaleString('en-US')}
              </div>
              <div className="text-[11px] font-medium text-gray-500 mt-0.5 truncate">{card.label}</div>
            </motion.div>
          );
        })}
      </div>

      {/* Filters */}
      <div className="bg-white rounded-2xl border border-gray-200/90 p-4 flex flex-wrap gap-3 items-center">
        <div className="relative flex-1 min-w-[220px]">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              bn ? 'নাম, ইমেইল, ফোন, ব্যবসা বা User ID খুঁজুন...' : 'Search name, email, phone, business, or ID...'
            }
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
          />
        </div>
        <select
          value={planFilter}
          onChange={(e) => setPlanFilter(e.target.value as typeof planFilter)}
          className="px-3 py-2 rounded-xl border border-gray-200 text-sm bg-white outline-none focus:border-[#D9571A]"
        >
          <option value="all">{bn ? 'সব প্ল্যান' : 'All Plans'}</option>
          <option value="starter">Free / Starter</option>
          <option value="growth">Growth</option>
          <option value="business">Business</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
          className="px-3 py-2 rounded-xl border border-gray-200 text-sm bg-white outline-none focus:border-[#D9571A]"
        >
          <option value="all">{bn ? 'সব স্ট্যাটাস' : 'All Statuses'}</option>
          <option value="active">{bn ? 'সক্রিয়' : 'Active'}</option>
          <option value="suspended">{bn ? 'স্থগিত' : 'Suspended'}</option>
        </select>
        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
          className="px-3 py-2 rounded-xl border border-gray-200 text-sm bg-white outline-none focus:border-[#D9571A]"
        >
          <option value="newest">{bn ? 'নতুন আগে' : 'Newest First'}</option>
          <option value="oldest">{bn ? 'পুরনো আগে' : 'Oldest First'}</option>
          <option value="credits_high">{bn ? 'বেশি ক্রেডিট আগে' : 'Highest Credits'}</option>
          <option value="credits_low">{bn ? 'কম ক্রেডিট আগে' : 'Lowest Credits'}</option>
        </select>
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {/* User Management Table */}
      <div className="bg-white rounded-2xl border border-gray-200/90 overflow-x-auto">
        <table className="w-full text-sm text-left min-w-[1040px]">
          <thead className="bg-gray-50 border-b border-gray-200/80 text-xs text-gray-500 uppercase">
            <tr>
              <th className="px-4 py-3">{bn ? 'ইউজার ও ব্যবসা' : 'User & Business'}</th>
              <th className="px-4 py-3">{bn ? 'ফোন' : 'Phone'}</th>
              <th className="px-4 py-3">{bn ? 'প্ল্যান' : 'Plan'}</th>
              <th className="px-4 py-3">{bn ? 'উপলব্ধ ক্রেডিট' : 'Credits'}</th>
              <th className="px-4 py-3">{bn ? 'ব্যবহৃত' : 'Used'}</th>
              <th className="px-4 py-3">{bn ? 'Facebook' : 'Facebook'}</th>
              <th className="px-4 py-3">{bn ? 'স্ট্যাটাস' : 'Status'}</th>
              <th className="px-4 py-3">{bn ? 'শেষ লগইন' : 'Last Login'}</th>
              <th className="px-4 py-3">{bn ? 'যোগদান' : 'Joined'}</th>
              <th className="px-4 py-3 text-right">{bn ? 'অ্যাকশন' : 'Action'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {loading ? (
              <tr>
                <td colSpan={10} className="px-4 py-10 text-center text-gray-400">
                  {bn ? 'লোড হচ্ছে...' : 'Loading...'}
                </td>
              </tr>
            ) : pagedClients.length === 0 ? (
              <tr>
                <td colSpan={10} className="px-4 py-10 text-center text-gray-400">
                  {bn ? 'কোনো ইউজার পাওয়া যায়নি।' : 'No matching users found.'}
                </td>
              </tr>
            ) : (
              pagedClients.map((c) => {
                const planBadge = PLAN_LABELS[c.planId] || PLAN_LABELS.starter;
                const unlimited = isUnlimitedActive(c);
                return (
                  <tr key={c.tenantId} className="hover:bg-gray-50/70 transition-colors">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-gray-900">{c.businessName}</div>
                      <div className="text-xs text-gray-500">
                        {c.ownerName} · {c.email}
                      </div>
                      <div className="text-[10px] font-mono text-gray-400 mt-0.5 truncate max-w-[200px]">
                        {c.tenantId}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-gray-600 tabular-nums">
                      {c.phone || '—'}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`text-xs font-semibold px-2 py-0.5 rounded-md ${planBadge.cls}`}>
                        {bn ? planBadge.bn : planBadge.en}
                      </span>
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      <div className="flex items-center gap-1.5 font-bold text-gray-900">
                        {c.availableCredits.toLocaleString('en-US')}
                        {unlimited && (
                          <span
                            title={bn ? 'আনলিমিটেড AI সক্রিয়' : 'Unlimited AI Active'}
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 text-[10px] font-semibold"
                          >
                            <InfinityIcon size={11} />
                            AI
                          </span>
                        )}
                      </div>
                      {c.totalBonusCredits > 0 && (
                        <div className="text-[10px] text-amber-700">
                          +{c.totalBonusCredits.toLocaleString('en-US')} {bn ? 'বোনাস' : 'bonus'}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 tabular-nums text-xs text-gray-600">
                      {c.totalUsed.toLocaleString('en-US')}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`text-xs font-medium px-2 py-0.5 rounded-md ${
                          c.facebookConnected || c.connectedPagesCount > 0
                            ? 'bg-blue-50 text-blue-700'
                            : 'bg-gray-100 text-gray-500'
                        }`}
                      >
                        {c.connectedPagesCount > 0
                          ? `${c.connectedPagesCount} ${bn ? 'পেজ' : 'page(s)'}`
                          : bn
                          ? 'সংযুক্ত নয়'
                          : 'Not linked'}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`text-xs font-semibold px-2 py-0.5 rounded-md ${
                          c.status === 'suspended'
                            ? 'bg-rose-50 text-rose-700'
                            : 'bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        {c.status === 'suspended'
                          ? bn ? 'স্থগিত' : 'Suspended'
                          : bn ? 'সক্রিয়' : 'Active'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-gray-500 tabular-nums whitespace-nowrap">
                      {c.lastLoginAt ? formatShortDate(c.lastLoginAt) : '—'}
                    </td>
                    <td className="px-4 py-3 text-xs text-gray-500 tabular-nums whitespace-nowrap">
                      {c.createdAt ? c.createdAt.slice(0, 10) : '—'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => void openDetail(c.tenantId)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 hover:bg-gray-100 text-xs font-semibold text-gray-700 transition-colors"
                      >
                        <Eye size={13} />
                        <span>{bn ? 'বিস্তারিত' : 'Manage'}</span>
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>

        {/* Pagination */}
        {!loading && filtered.length > PAGE_SIZE && (
          <div className="px-4 py-3 border-t border-gray-100 flex items-center justify-between text-xs text-gray-600">
            <span>
              {bn
                ? `মোট ${filtered.length} জন — পৃষ্ঠা ${page}/${totalPages}`
                : `${filtered.length} total — Page ${page} of ${totalPages}`}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="p-1.5 rounded-lg border border-gray-200 disabled:opacity-40 hover:bg-gray-50"
              >
                <ChevronLeft size={14} />
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="p-1.5 rounded-lg border border-gray-200 disabled:opacity-40 hover:bg-gray-50"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* User Detail Modal */}
      <AnimatePresence>
        {selectedTenantId && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4 overflow-y-auto"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ duration: 0.2 }}
              className="bg-white rounded-2xl border border-gray-200 shadow-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto p-6 space-y-5"
            >
              <div className="flex items-start justify-between gap-3 border-b border-gray-100 pb-4">
                <div>
                  <h2 className="text-lg font-bold text-gray-900">
                    {detail?.client.businessName || (bn ? 'ইউজার তথ্য' : 'User Details')}
                  </h2>
                  <p className="text-xs text-gray-500 mt-0.5 break-all">
                    {detail?.client.ownerName ? `${detail.client.ownerName} · ` : ''}
                    {detail?.client.email || ''} · ID: {selectedTenantId}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedTenantId(null)}
                  className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100"
                  aria-label="Close"
                >
                  <X size={18} />
                </button>
              </div>

              {detailLoading || !detail ? (
                <div className="py-12 text-center text-sm text-gray-400">
                  {bn ? 'বিস্তারিত লোড হচ্ছে...' : 'Loading details...'}
                </div>
              ) : (
                <>
                  {/* Quick Metrics */}
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-center">
                    <div className="bg-gray-50 rounded-xl p-3">
                      <div className="text-[11px] text-gray-500">{bn ? 'অবশিষ্ট ক্রেডিট' : 'Available'}</div>
                      <div className="text-lg font-bold text-gray-900 tabular-nums">
                        {detail.credits.availableCredits.toLocaleString('en-US')}
                      </div>
                    </div>
                    <div className="bg-amber-50/70 rounded-xl p-3">
                      <div className="text-[11px] text-amber-800">{bn ? 'মোট বোনাস' : 'Bonus'}</div>
                      <div className="text-lg font-bold text-amber-900 tabular-nums">
                        {(detail.credits.totalBonusCredits || 0).toLocaleString('en-US')}
                      </div>
                    </div>
                    <div className="bg-gray-50 rounded-xl p-3">
                      <div className="text-[11px] text-gray-500">{bn ? 'ব্যবহৃত' : 'Used'}</div>
                      <div className="text-lg font-bold text-gray-900 tabular-nums">
                        {detail.credits.totalUsed.toLocaleString('en-US')}
                      </div>
                    </div>
                    <div className="bg-gray-50 rounded-xl p-3">
                      <div className="text-[11px] text-gray-500">{bn ? 'সংযুক্ত পেজ' : 'Pages'}</div>
                      <div className="text-lg font-bold text-gray-900 tabular-nums">{detail.pages.length}</div>
                    </div>
                    <div className="bg-gray-50 rounded-xl p-3">
                      <div className="text-[11px] text-gray-500">{bn ? 'AI রিপ্লাই' : 'AI Replies'}</div>
                      <div className="text-lg font-bold text-gray-900 tabular-nums">
                        {detail.aiUsage.totalRepliesDeducted}
                      </div>
                    </div>
                  </div>

                  {detail.client.unlimitedAIActive && (
                    <div className="rounded-xl bg-purple-50 border border-purple-200 px-4 py-2.5 flex items-center gap-2 text-xs font-semibold text-purple-800">
                      <InfinityIcon size={15} />
                      <span>
                        {bn ? 'এই ইউজারের জন্য আনলিমিটেড AI চালু আছে' : 'Unlimited AI is active for this user'}
                        {detail.client.unlimitedAIUntil
                          ? ` (${bn ? 'মেয়াদ' : 'until'}: ${detail.client.unlimitedAIUntil.slice(0, 10)})`
                          : ''}
                      </span>
                    </div>
                  )}

                  {/* Tabs */}
                  <div className="flex items-center gap-2 border-b border-gray-100 pb-2">
                    {[
                      { id: 'overview', label: bn ? 'নিয়ন্ত্রণ ও প্রোফাইল' : 'Controls & Profile' },
                      {
                        id: 'credits',
                        label: `${bn ? 'ক্রেডিট ইতিহাস' : 'Credit History'} (${detail.creditTransactions.length})`,
                      },
                      {
                        id: 'usage',
                        label: `${bn ? 'AI ব্যবহার' : 'AI Usage'} (${detail.aiUsage.records?.length || 0})`,
                      },
                    ].map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setDetailTab(t.id as typeof detailTab)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                          detailTab === t.id
                            ? 'bg-[#FFF5EE] text-[#D9571A]'
                            : 'text-gray-500 hover:bg-gray-100'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>

                  {detailTab === 'overview' && (
                    <div className="space-y-4">
                      {/* Quick info */}
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs bg-gray-50/70 rounded-xl p-3.5">
                        <div>
                          <div className="text-gray-400">{bn ? 'ফোন' : 'Phone'}</div>
                          <div className="font-semibold text-gray-800">{detail.client.phone || '—'}</div>
                        </div>
                        <div>
                          <div className="text-gray-400">{bn ? 'শেষ লগইন' : 'Last Login'}</div>
                          <div className="font-semibold text-gray-800">
                            {detail.client.lastLoginAt ? formatShortDate(detail.client.lastLoginAt) : '—'}
                          </div>
                        </div>
                        <div>
                          <div className="text-gray-400">{bn ? 'মোট অর্ডার' : 'Total Orders'}</div>
                          <div className="font-semibold text-gray-800">{detail.orderStats.totalOrders}</div>
                        </div>
                      </div>

                      {/* Plan Change */}
                      <form onSubmit={handlePlanChange} className="rounded-xl border border-gray-200 p-4 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm font-bold text-gray-900">
                            {bn ? 'সাবস্ক্রিপশন প্ল্যান পরিবর্তন' : 'Change Subscription Plan'}
                          </h3>
                          <button
                            type="button"
                            onClick={() => {
                              try {
                                sessionStorage.setItem('sp_admin_credit_tenant_id', selectedTenantId);
                              } catch {
                                // ignore storage errors
                              }
                              setSelectedTenantId(null);
                              navigate('/super-admin/credits');
                            }}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#D9571A] hover:underline"
                          >
                            <Coins size={13} />
                            {bn ? 'ক্রেডিট ম্যানেজমেন্টে যান →' : 'Manage Credits →'}
                          </button>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <select
                            value={nextPlan}
                            onChange={(e) => setNextPlan(e.target.value as 'starter' | 'growth' | 'business')}
                            className="px-3 py-2 rounded-xl border border-gray-200 text-sm bg-white outline-none focus:border-[#D9571A]"
                          >
                            <option value="starter">Free / Starter</option>
                            <option value="growth">Growth</option>
                            <option value="business">Business</option>
                          </select>
                          <input
                            type="number"
                            min={0}
                            max={500000}
                            value={planAllocateCredits}
                            onChange={(e) => setPlanAllocateCredits(e.target.value)}
                            placeholder={bn ? 'ঐচ্ছিক বোনাস ক্রেডিট' : 'Optional credit allocation'}
                            className="px-3 py-2 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
                          />
                          <button
                            type="submit"
                            disabled={savingPlan}
                            className="px-4 py-2 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] disabled:opacity-60 text-white text-sm font-semibold"
                          >
                            {savingPlan ? (bn ? 'আপডেট হচ্ছে...' : 'Saving...') : bn ? 'প্ল্যান সেভ' : 'Update Plan'}
                          </button>
                        </div>
                        <input
                          type="text"
                          value={planReason}
                          onChange={(e) => setPlanReason(e.target.value)}
                          placeholder={bn ? 'প্ল্যান পরিবর্তনের কারণ লিখুন...' : 'Reason for plan change...'}
                          className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
                        />
                      </form>

                      {/* Account Status Controls */}
                      <div className="rounded-xl border border-gray-200 p-4 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm font-bold text-gray-900">
                            {bn ? 'অ্যাকাউন্ট স্ট্যাটাস নিয়ন্ত্রণ' : 'Account Status Control'}
                          </h3>
                          <span
                            className={`text-xs font-semibold px-2 py-0.5 rounded ${
                              detail.client.status === 'suspended'
                                ? 'bg-rose-50 text-rose-700'
                                : 'bg-emerald-50 text-emerald-700'
                            }`}
                          >
                            {detail.client.status === 'suspended' ? 'Suspended' : 'Active'}
                          </span>
                        </div>
                        <input
                          type="text"
                          value={statusReason}
                          onChange={(e) => setStatusReason(e.target.value)}
                          placeholder={bn ? 'বাধ্যতামূলক কারণ লিখুন...' : 'Mandatory reason for audit log...'}
                          className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
                        />
                        <div className="flex flex-wrap gap-2">
                          {detail.client.status === 'active' ? (
                            <button
                              type="button"
                              disabled={savingStatus}
                              onClick={() => void handleToggleStatus('suspended')}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-semibold"
                            >
                              <ShieldAlert size={14} />
                              <span>{bn ? 'অ্যাকাউন্ট স্থগিত করুন' : 'Suspend Account'}</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={savingStatus}
                              onClick={() => void handleToggleStatus('active')}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold"
                            >
                              <CheckCircle2 size={14} />
                              <span>{bn ? 'অ্যাকাউন্ট পুনরায় সক্রিয় করুন' : 'Reactivate Account'}</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Connected Pages */}
                      <div className="space-y-2">
                        <h3 className="text-sm font-bold text-gray-900">
                          {bn ? 'সংযুক্ত Facebook পেজ' : 'Connected Facebook Pages'}
                        </h3>
                        {detail.pages.length === 0 ? (
                          <p className="text-xs text-gray-400">
                            {bn ? 'কোনো পেজ সংযুক্ত নেই।' : 'No connected pages.'}
                          </p>
                        ) : (
                          <div className="space-y-1.5">
                            {detail.pages.map((p) => (
                              <div
                                key={p.pageId}
                                className="flex items-center justify-between text-xs bg-gray-50 rounded-lg px-3 py-2"
                              >
                                <span className="font-medium text-gray-800">
                                  {p.pageName} ({p.pageId})
                                </span>
                                <span className="text-gray-500">{p.connectionStatus}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {detailTab === 'credits' && (
                    <div className="overflow-x-auto max-h-[340px] overflow-y-auto border border-gray-100 rounded-xl">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-gray-50 text-gray-500 sticky top-0">
                          <tr>
                            <th className="px-3 py-2">{bn ? 'তারিখ' : 'Date'}</th>
                            <th className="px-3 py-2">{bn ? 'ধরন' : 'Type'}</th>
                            <th className="px-3 py-2">{bn ? 'পরিমাণ' : 'Amount'}</th>
                            <th className="px-3 py-2">{bn ? 'ব্যালেন্স' : 'Balance'}</th>
                            <th className="px-3 py-2">{bn ? 'বিবরণ' : 'Description'}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                          {detail.creditTransactions.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="px-3 py-8 text-center text-gray-400">
                                {bn ? 'কোনো ক্রেডিট লেনদেন নেই।' : 'No credit transactions.'}
                              </td>
                            </tr>
                          ) : (
                            detail.creditTransactions.map((tx) => {
                              const badge = TX_BADGE[tx.type] || TX_BADGE.adjustment;
                              return (
                                <tr key={tx.transactionId}>
                                  <td className="px-3 py-2 text-gray-500 tabular-nums whitespace-nowrap">
                                    {formatShortDate(tx.createdAt)}
                                  </td>
                                  <td className="px-3 py-2 whitespace-nowrap">
                                    <span className={`px-1.5 py-0.5 rounded font-semibold ${badge.cls}`}>
                                      {bn ? badge.bn : badge.en}
                                    </span>
                                  </td>
                                  <td
                                    className={`px-3 py-2 font-bold tabular-nums ${
                                      tx.amount >= 0 ? 'text-emerald-700' : 'text-rose-700'
                                    }`}
                                  >
                                    {tx.amount >= 0 ? `+${tx.amount}` : tx.amount}
                                  </td>
                                  <td className="px-3 py-2 text-gray-600 tabular-nums">
                                    {tx.balanceBefore} → {tx.balanceAfter}
                                  </td>
                                  <td className="px-3 py-2 text-gray-600">
                                    <div>{tx.description}</div>
                                    {tx.adminNote && (
                                      <div className="text-[10px] text-amber-700 mt-0.5">
                                        Note: {tx.adminNote}
                                      </div>
                                    )}
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {detailTab === 'usage' && (
                    <div className="space-y-2">
                      <div className="flex items-center gap-2 text-xs text-gray-600">
                        <Cpu size={14} className="text-[#D9571A]" />
                        <span>
                          {bn ? 'মোট টোকেন ব্যবহৃত:' : 'Total Tokens:'}{' '}
                          <strong className="tabular-nums">
                            {(detail.aiUsage.totalTokens || 0).toLocaleString('en-US')}
                          </strong>
                        </span>
                      </div>
                      <div className="overflow-x-auto max-h-[320px] overflow-y-auto border border-gray-100 rounded-xl">
                        <table className="w-full text-xs text-left">
                          <thead className="bg-gray-50 text-gray-500 sticky top-0">
                            <tr>
                              <th className="px-3 py-2">{bn ? 'তারিখ' : 'Date'}</th>
                              <th className="px-3 py-2">{bn ? 'প্রোভাইডার / মডেল' : 'Provider / Model'}</th>
                              <th className="px-3 py-2">{bn ? 'উদ্দেশ্য' : 'Purpose'}</th>
                              <th className="px-3 py-2 text-right">{bn ? 'টোকেন' : 'Tokens'}</th>
                              <th className="px-3 py-2 text-right">{bn ? 'ক্রেডিট' : 'Credits'}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100">
                            {!detail.aiUsage.records || detail.aiUsage.records.length === 0 ? (
                              <tr>
                                <td colSpan={5} className="px-3 py-8 text-center text-gray-400">
                                  {bn ? 'কোনো AI ব্যবহারের রেকর্ড নেই।' : 'No AI usage records yet.'}
                                </td>
                              </tr>
                            ) : (
                              detail.aiUsage.records.map((r) => (
                                <tr key={r.usageId}>
                                  <td className="px-3 py-2 text-gray-500 tabular-nums whitespace-nowrap">
                                    {formatShortDate(r.createdAt)}
                                  </td>
                                  <td className="px-3 py-2">
                                    <span className="font-semibold uppercase text-gray-800">{r.provider}</span>
                                    <div className="text-[10px] text-gray-400">{r.model}</div>
                                  </td>
                                  <td className="px-3 py-2 text-gray-600">{r.purpose}</td>
                                  <td className="px-3 py-2 text-right tabular-nums text-gray-700">
                                    {r.totalTokens.toLocaleString('en-US')}
                                    <div className="text-[10px] text-gray-400">
                                      {r.inputTokens} in / {r.outputTokens} out
                                    </div>
                                  </td>
                                  <td className="px-3 py-2 text-right tabular-nums font-semibold text-gray-900">
                                    {typeof r.creditsCharged === 'number' ? r.creditsCharged : '—'}
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
