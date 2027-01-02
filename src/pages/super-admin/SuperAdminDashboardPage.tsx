import React, { useCallback, useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  Bot,
  CalendarClock,
  CheckCircle2,
  Clock,
  Coins,
  Cpu,
  CreditCard,
  Layers,
  MessageSquare,
  PlusCircle,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
  UserCheck,
  Users,
  UserX,
  XCircle,
} from 'lucide-react';
import { AppLink } from '../../components/AppLink';
import { DeploymentDropPackages } from '../../components/super-admin/DeploymentDropPackages';
import { useApp } from '../../context/AppContext';
import {
  fetchSuperAdminOverview,
  type SuperAdminOverviewPayload,
} from '../../services/superAdminClient';

const PIE_COLORS = ['#D9571A', '#2563EB', '#059669', '#7C3AED', '#F59E0B'];

export function SuperAdminDashboardPage() {
  const { user, language, showToast } = useApp();
  const bn = language === 'bn';

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [usingAdminSdk, setUsingAdminSdk] = useState(false);
  const [data, setData] = useState<SuperAdminOverviewPayload | null>(null);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetchSuperAdminOverview(user);
      setData(res.overview);
      setUsingAdminSdk(res.usingAdminSdk);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'ওভারভিউ ডেটা লোড করা যায়নি।');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  const approvedCount =
    data?.approvedPayments ??
    (data
      ? Math.max(
          0,
          data.totalPaymentTransactions -
            data.pendingPayments -
            data.failedPayments -
            data.cancelledPayments -
            (data.rejectedPayments ?? 0)
        )
      : 0);

  // All 16 real-time KPIs driven strictly from Firebase & server ledgers
  const statCards = [
    {
      label: bn ? 'মোট নিবন্ধিত ইউজার' : 'Total Registered Users',
      value: (data?.totalClients ?? 0).toLocaleString('en-US'),
      sub: bn ? `সংযুক্ত FB পেজ ${data?.totalConnectedPages ?? 0}` : `${data?.totalConnectedPages ?? 0} FB pages`,
      icon: Users,
      tone: 'bg-gray-100 text-gray-800 dark:bg-zinc-800 dark:text-zinc-200',
    },
    {
      label: bn ? 'সক্রিয় ইউজার' : 'Active Users',
      value: (data?.activeClients ?? 0).toLocaleString('en-US'),
      sub: bn ? 'সচল ওয়ার্কস্পেস' : 'Enabled workspaces',
      icon: UserCheck,
      tone: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
    },
    {
      label: bn ? 'স্থগিত ইউজার' : 'Suspended Users',
      value: (data?.suspendedClients ?? 0).toLocaleString('en-US'),
      sub: bn ? 'অ্যাক্সেস সাময়িক বন্ধ' : 'Paused workspaces',
      icon: ShieldAlert,
      tone: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
    },
    {
      label: bn ? 'মুছে ফেলা ইউজার' : 'Deleted Users',
      value: (data?.deletedClients ?? 0).toLocaleString('en-US'),
      sub: bn ? 'সফট-ডিলিট সংরক্ষিত' : 'Soft-deleted accounts',
      icon: UserX,
      tone: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
    },
    {
      label: bn ? 'মোট উপলব্ধ ক্রেডিট' : 'Available Credits',
      value: (data?.totalCreditsRemaining ?? 0).toLocaleString('en-US'),
      sub: bn ? 'সব ইউজারের অবশিষ্ট ব্যালেন্স' : 'Across all user balances',
      icon: Coins,
      tone: 'bg-[#FFF1EB] text-[#D9571A] dark:bg-[#D9571A]/20 dark:text-[#FF8A50]',
    },
    {
      label: bn ? 'মোট ব্যবহৃত ক্রেডিট' : 'Credits Consumed',
      value: (data?.totalCreditsConsumed ?? 0).toLocaleString('en-US'),
      sub: bn ? `AI রিপ্লাই ${data?.totalAIReplies ?? 0}` : `${data?.totalAIReplies ?? 0} AI replies billed`,
      icon: Bot,
      tone: 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
    },
    {
      label: bn ? 'ম্যানুয়াল যোগকৃত ক্রেডিট' : 'Manual Credits Added',
      value: (data?.totalManualCreditsAdded ?? 0).toLocaleString('en-US'),
      sub: bn
        ? `বোনাস ${(data?.totalBonusCreditsGranted ?? 0).toLocaleString('en-US')}`
        : `Bonus ${(data?.totalBonusCreditsGranted ?? 0).toLocaleString('en-US')}`,
      icon: PlusCircle,
      tone: 'bg-purple-50 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300',
    },
    {
      label: bn ? 'মোট যাচাইকৃত আয়' : 'Total Revenue',
      value: `৳${(data?.totalVerifiedRevenue ?? 0).toLocaleString('en-US')}`,
      sub: bn
        ? `বার্ষিক ৳${(data?.yearlyRevenue ?? 0).toLocaleString('en-US')}`
        : `Yearly ৳${(data?.yearlyRevenue ?? 0).toLocaleString('en-US')}`,
      icon: TrendingUp,
      tone: 'bg-[#FFF1EB] text-[#D9571A] dark:bg-[#D9571A]/20 dark:text-[#FF8A50]',
    },
    {
      label: bn ? 'মাসিক আয় (৩০ দিন)' : 'Monthly Revenue',
      value: `৳${(data?.monthlyRevenue ?? 0).toLocaleString('en-US')}`,
      sub: bn
        ? `আজ ৳${(data?.dailyRevenue ?? 0).toLocaleString('en-US')}`
        : `Today ৳${(data?.dailyRevenue ?? 0).toLocaleString('en-US')}`,
      icon: CalendarClock,
      tone: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
    },
    {
      label: bn ? 'পেন্ডিং পেমেন্ট' : 'Pending Payments',
      value: (data?.pendingPayments ?? 0).toLocaleString('en-US'),
      sub: bn ? 'অ্যাডমিন অনুমোদনের অপেক্ষায়' : 'Awaiting verification',
      icon: Clock,
      tone: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
    },
    {
      label: bn ? 'অনুমোদিত পেমেন্ট' : 'Approved Payments',
      value: approvedCount.toLocaleString('en-US'),
      sub: bn ? `মোট ট্রানজ্যাকশন ${data?.totalPaymentTransactions ?? 0}` : `Of ${data?.totalPaymentTransactions ?? 0} total`,
      icon: CheckCircle2,
      tone: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
    },
    {
      label: bn ? 'বাতিল/প্রত্যাখ্যাত পেমেন্ট' : 'Rejected Payments',
      value: (data?.rejectedPayments ?? 0).toLocaleString('en-US'),
      sub: bn
        ? `ব্যর্থ ${data?.failedPayments ?? 0} · বাতিল ${data?.cancelledPayments ?? 0}`
        : `Failed ${data?.failedPayments ?? 0} · Cancelled ${data?.cancelledPayments ?? 0}`,
      icon: XCircle,
      tone: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
    },
    {
      label: bn ? 'সক্রিয় সাবস্ক্রিপশন' : 'Active Subscriptions',
      value: (data?.activeSubscriptions ?? 0).toLocaleString('en-US'),
      sub: bn ? 'চলমান পেইড ও স্টার্টার প্ল্যান' : 'Active tenant plans',
      icon: Layers,
      tone: 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
    },
    {
      label: bn ? 'মেয়াদোত্তীর্ণ সাবস্ক্রিপশন' : 'Expired Subscriptions',
      value: (data?.expiredSubscriptions ?? 0).toLocaleString('en-US'),
      sub: bn ? 'নবায়ন প্রয়োজন' : 'Needs renewal',
      icon: CreditCard,
      tone: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
    },
    {
      label: bn ? 'মোট AI কনভার্সেশন' : 'AI Conversations',
      value: (data?.totalAIConversations ?? 0).toLocaleString('en-US'),
      sub: bn
        ? `${(data?.totalAIReplies ?? 0).toLocaleString('en-US')} টি ডেলিভার্ড রিপ্লাই`
        : `${(data?.totalAIReplies ?? 0).toLocaleString('en-US')} delivered replies`,
      icon: MessageSquare,
      tone: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300',
    },
    {
      label: bn ? 'মোট Groq API ব্যবহার' : 'Total Groq API Usage',
      value: (data?.totalGroqRequests ?? 0).toLocaleString('en-US'),
      sub: `${(data?.totalGroqTokens ?? 0).toLocaleString('en-US')} ${bn ? 'টোকেন' : 'tokens'}`,
      icon: Cpu,
      tone: 'bg-[#FFF1EB] text-[#D9571A] dark:bg-[#D9571A]/20 dark:text-[#FF8A50]',
    },
  ];

  const activeGateways = (data?.gatewayBreakdown || []).filter((g) => g.revenue > 0 || g.count > 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-zinc-100">
            {bn ? 'প্ল্যাটফর্ম ওভারভিউ' : 'Platform Overview'}
          </h1>
          <p className="text-sm text-gray-500 dark:text-zinc-400 mt-1">
            {bn
              ? 'Firestore ও সার্ভার লেজার থেকে প্রাপ্ত প্রকৃত তথ্য (কোনো নকল ডেটা নেই)।'
              : 'Live metrics aggregated strictly from Firebase collections and server ledgers.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-gray-50 dark:hover:bg-zinc-800 text-sm font-medium text-gray-700 dark:text-zinc-200 disabled:opacity-60"
        >
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          <span>{bn ? 'রিফ্রেশ' : 'Refresh'}</span>
        </button>
      </div>

      {!usingAdminSdk && !loading && (
        <div className="bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 rounded-2xl px-4 py-3 flex items-start gap-3 text-sm text-amber-900 dark:text-amber-200">
          <AlertTriangle size={18} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <p>
            {bn
              ? 'বর্তমানে আপনার অ্যাডমিন টোকেন দিয়ে ডেটা পড়া হচ্ছে। অ্যাটমিক ক্রেডিট অ্যাডজাস্টমেন্ট ও সার্ভার-সাইড পেমেন্ট যাচাই সচল করতে FIREBASE_ADMIN_* এনভায়রনমেন্ট ভ্যারিয়েবল কনফিগার করুন।'
              : 'Reading via verified admin bearer token. Configure FIREBASE_ADMIN_* environment variables to enable atomic server-side credit adjustments and payment verification.'}
          </p>
        </div>
      )}

      {error && (
        <div className="bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 rounded-2xl px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* 16 Live KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {statCards.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-5 flex flex-col gap-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-gray-500 dark:text-zinc-400">{card.label}</span>
                <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${card.tone}`}>
                  <Icon size={16} />
                </div>
              </div>
              <div className="text-2xl font-bold text-gray-900 dark:text-zinc-100 tabular-nums">
                {loading ? '—' : card.value}
              </div>
              <div className="text-xs text-gray-500 dark:text-zinc-400 tabular-nums">{card.sub}</div>
            </div>
          );
        })}
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-gray-900 dark:text-zinc-100">
              {bn ? 'যাচাইকৃত রেভিনিউ (BDT)' : 'Verified Revenue (BDT)'}
            </h2>
            <AppLink to="/super-admin/revenue" className="text-xs font-semibold text-[#D9571A] hover:underline">
              {bn ? 'বিস্তারিত' : 'Details'}
            </AppLink>
          </div>
          {data && data.revenueSeries.length > 0 ? (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data.revenueSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Area type="monotone" dataKey="revenue" stroke="#D9571A" fill="#FFEDE5" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-64 flex items-center justify-center text-sm text-gray-400 dark:text-zinc-500 border border-dashed border-gray-200 dark:border-zinc-800 rounded-xl">
              {bn ? 'এখনো কোনো যাচাইকৃত সম্পন্ন পেমেন্ট নেই।' : 'No verified completed payments yet.'}
            </div>
          )}
        </section>

        <section className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-5 space-y-4">
          <h2 className="text-sm font-bold text-gray-900 dark:text-zinc-100">
            {bn ? 'ক্লায়েন্ট বৃদ্ধি' : 'Client Growth'}
          </h2>
          {data && data.clientGrowthSeries.length > 0 ? (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.clientGrowthSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="clients" fill="#2563EB" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-64 flex items-center justify-center text-sm text-gray-400 dark:text-zinc-500 border border-dashed border-gray-200 dark:border-zinc-800 rounded-xl">
              {bn ? 'ক্লায়েন্ট রেজিস্ট্রেশন ডেটা এখনো নেই।' : 'No client registrations yet.'}
            </div>
          )}
        </section>

        <section className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-5 space-y-4">
          <h2 className="text-sm font-bold text-gray-900 dark:text-zinc-100">
            {bn ? 'ক্রেডিট ব্যবহার বনাম ক্রয়' : 'Credit Usage vs Purchased'}
          </h2>
          {data && data.creditUsageSeries.length > 0 ? (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.creditUsageSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="purchased" name={bn ? 'ক্রয়' : 'Purchased'} fill="#059669" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="consumed" name={bn ? 'ব্যবহার' : 'Consumed'} fill="#D9571A" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-64 flex items-center justify-center text-sm text-gray-400 dark:text-zinc-500 border border-dashed border-gray-200 dark:border-zinc-800 rounded-xl">
              {bn ? 'ক্রেডিট লেজার লেনদেন এখনো নেই।' : 'No credit ledger activity yet.'}
            </div>
          )}
        </section>

        <section className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-5 space-y-4">
          <h2 className="text-sm font-bold text-gray-900 dark:text-zinc-100">
            {bn ? 'পেমেন্ট গেটওয়ে বিভাজন' : 'Gateway Breakdown'}
          </h2>
          {activeGateways.length > 0 ? (
            <div className="h-64 flex flex-col sm:flex-row items-center gap-4">
              <div className="flex-1 w-full h-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={activeGateways}
                      dataKey="revenue"
                      nameKey="gateway"
                      outerRadius={80}
                      label
                    >
                      {activeGateways.map((entry, idx) => (
                        <Cell key={entry.gateway} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="space-y-2 text-xs min-w-[150px]">
                {activeGateways.map((g, idx) => (
                  <div key={g.gateway} className="flex items-center justify-between gap-3">
                    <span className="flex items-center gap-2 font-medium text-gray-700 dark:text-zinc-300 capitalize">
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: PIE_COLORS[idx % PIE_COLORS.length] }}
                      />
                      {g.gateway.replace('_', ' ')}
                    </span>
                    <span className="tabular-nums font-semibold">৳{g.revenue.toLocaleString('en-US')}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="h-64 flex items-center justify-center text-sm text-gray-400 dark:text-zinc-500 border border-dashed border-gray-200 dark:border-zinc-800 rounded-xl">
              {bn ? 'গেটওয়ে রেভিনিউ তথ্য এখনো নেই।' : 'No gateway revenue recorded yet.'}
            </div>
          )}
        </section>
      </div>

      {/* Recent Tables */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 overflow-hidden">
          <div className="px-5 py-4 border-b border-gray-200/80 dark:border-zinc-800 flex items-center justify-between">
            <h2 className="text-sm font-bold text-gray-900 dark:text-zinc-100">
              {bn ? 'সাম্প্রতিক রেজিস্ট্রেশন' : 'Recent Registrations'}
            </h2>
            <AppLink to="/super-admin/clients" className="text-xs font-semibold text-[#D9571A] hover:underline">
              {bn ? 'সব দেখুন' : 'View All'}
            </AppLink>
          </div>
          {data && data.recentRegistrations.length > 0 ? (
            <div className="divide-y divide-gray-100 dark:divide-zinc-800">
              {data.recentRegistrations.slice(0, 6).map((c) => (
                <div key={c.tenantId} className="px-5 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-gray-900 dark:text-zinc-100 truncate">{c.businessName}</p>
                    <p className="text-xs text-gray-500 dark:text-zinc-400 truncate">{c.email}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-xs font-semibold text-gray-800 dark:text-zinc-200 capitalize">
                      {c.subscriptionPlanName || c.planId}
                    </p>
                    <p className="text-[11px] text-gray-400 tabular-nums">
                      {c.createdAt ? c.createdAt.slice(0, 10) : '—'}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="p-6 text-sm text-gray-400 text-center">
              {bn ? 'কোনো সাম্প্রতিক রেজিস্ট্রেশন পাওয়া যায়নি।' : 'No recent registrations.'}
            </p>
          )}
        </section>

        <section className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 overflow-hidden">
          <div className="px-5 py-4 border-b border-gray-200/80 dark:border-zinc-800 flex items-center justify-between">
            <h2 className="text-sm font-bold text-gray-900 dark:text-zinc-100">
              {bn ? 'সাম্প্রতিক পেমেন্ট লেনদেন' : 'Recent Transactions'}
            </h2>
            <AppLink to="/super-admin/payments" className="text-xs font-semibold text-[#D9571A] hover:underline">
              {bn ? 'সব দেখুন' : 'View All'}
            </AppLink>
          </div>
          {data && data.recentTransactions.length > 0 ? (
            <div className="divide-y divide-gray-100 dark:divide-zinc-800">
              {data.recentTransactions.slice(0, 6).map((p) => (
                <div key={p.paymentId} className="px-5 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-gray-900 dark:text-zinc-100 truncate">{p.businessName}</p>
                    <p className="text-xs text-gray-500 dark:text-zinc-400 truncate capitalize">
                      {p.gateway.replace('_', ' ')} · {p.packageId}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-xs font-bold text-gray-900 dark:text-zinc-100 tabular-nums">
                      ৳{p.amount.toLocaleString('en-US')}
                    </p>
                    <p className="text-[11px] font-medium text-gray-500 dark:text-zinc-400 capitalize">
                      {p.paymentStatus}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="p-6 text-sm text-gray-400 text-center">
              {bn ? 'কোনো পেমেন্ট লেনদেন এখনো নেই।' : 'No payment transactions yet.'}
            </p>
          )}
        </section>
      </div>

      {user && <DeploymentDropPackages user={user} bn={bn} showToast={showToast} />}
    </div>
  );
}
