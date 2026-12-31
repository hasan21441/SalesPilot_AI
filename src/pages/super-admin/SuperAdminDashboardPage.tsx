import React, { useCallback, useEffect, useState } from 'react';
import {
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
  Area,
  AreaChart,
} from 'recharts';
import {
  Coins,
  CreditCard,
  Facebook,
  MessageSquare,
  RefreshCw,
  TrendingUp,
  Users,
  AlertTriangle,
} from 'lucide-react';
import { AppLink } from '../../components/AppLink';
import { DeploymentDropPackages } from '../../components/super-admin/DeploymentDropPackages';
import { useApp } from '../../context/AppContext';
import {
  fetchSuperAdminOverview,
  type SuperAdminOverviewPayload,
} from '../../services/superAdminClient';

const PIE_COLORS = ['#D9571A', '#2563EB', '#059669', '#7C3AED'];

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

  const completedCount = data
    ? Math.max(0, data.totalPaymentTransactions - data.pendingPayments - data.failedPayments - data.cancelledPayments)
    : 0;

  const statCards = [
    {
      label: bn ? 'মোট ক্লায়েন্ট' : 'Total Clients',
      value: data?.totalClients ?? 0,
      sub: bn
        ? `সক্রিয় ${data?.activeClients ?? 0} · স্থগিত ${data?.suspendedClients ?? 0}`
        : `Active ${data?.activeClients ?? 0} · Suspended ${data?.suspendedClients ?? 0}`,
      icon: Users,
    },
    {
      label: bn ? 'যাচাইকৃত মোট রেভিনিউ' : 'Verified Revenue',
      value: `৳${(data?.totalVerifiedRevenue ?? 0).toLocaleString('en-US')}`,
      sub: bn
        ? `এই মাসে ৳${(data?.monthlyRevenue ?? 0).toLocaleString('en-US')}`
        : `This month ৳${(data?.monthlyRevenue ?? 0).toLocaleString('en-US')}`,
      icon: TrendingUp,
    },
    {
      label: bn ? 'সংযুক্ত Facebook পেজ' : 'Connected Pages',
      value: data?.totalConnectedPages ?? 0,
      sub: bn ? 'সব টেন্যান্ট জুড়ে' : 'Across all tenants',
      icon: Facebook,
    },
    {
      label: bn ? 'মোট ক্রেডিট বিক্রয়' : 'Credits Sold',
      value: (data?.totalCreditsSold ?? 0).toLocaleString('en-US'),
      sub: bn
        ? `অবশিষ্ট ${(data?.totalCreditsRemaining ?? 0).toLocaleString('en-US')}`
        : `Remaining ${(data?.totalCreditsRemaining ?? 0).toLocaleString('en-US')}`,
      icon: Coins,
    },
    {
      label: bn ? 'ব্যবহৃত ক্রেডিট' : 'Credits Consumed',
      value: (data?.totalCreditsConsumed ?? 0).toLocaleString('en-US'),
      sub: bn ? 'সার্ভার লেজার অনুযায়ী' : 'From server credit ledger',
      icon: Coins,
    },
    {
      label: bn ? 'মোট AI রিপ্লাই' : 'AI Replies Sent',
      value: (data?.totalAIReplies ?? 0).toLocaleString('en-US'),
      sub: bn ? 'সফল ডেলিভারি (১ ক্রেডিট)' : 'Successfully delivered (1 cr)',
      icon: MessageSquare,
    },
    {
      label: bn ? 'সফল পেমেন্ট' : 'Completed Payments',
      value: completedCount,
      sub: bn
        ? `পেন্ডিং ${data?.pendingPayments ?? 0} · ব্যর্থ ${data?.failedPayments ?? 0}`
        : `Pending ${data?.pendingPayments ?? 0} · Failed ${data?.failedPayments ?? 0}`,
      icon: CreditCard,
    },
  ];

  const activeGateways = (data?.gatewayBreakdown || []).filter((g) => g.revenue > 0 || g.count > 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">
            {bn ? 'প্ল্যাটফর্ম ওভারভিউ' : 'Platform Overview'}
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            {bn
              ? 'Firestore ও সার্ভার লেজার থেকে প্রাপ্ত প্রকৃত তথ্য (কোনো নকল ডেটা নেই)।'
              : 'Live figures aggregated strictly from Firestore and server ledgers.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-sm font-medium text-gray-700 disabled:opacity-60"
        >
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          <span>{bn ? 'রিফ্রেশ' : 'Refresh'}</span>
        </button>
      </div>

      {!usingAdminSdk && !loading && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3 flex items-start gap-3 text-sm text-amber-900">
          <AlertTriangle size={18} className="shrink-0 mt-0.5 text-amber-600" />
          <p>
            {bn
              ? 'বর্তমানে আপনার অ্যাডমিন টোকেন দিয়ে ডেটা পড়া হচ্ছে। অ্যাটমিক ক্রেডিট অ্যাডজাস্টমেন্ট ও সার্ভার-সাইড পেমেন্ট যাচাই সচল করতে FIREBASE_ADMIN_* এনভায়রনমেন্ট ভ্যারিয়েবল কনফিগার করুন।'
              : 'Reading via verified admin bearer token. Configure FIREBASE_ADMIN_* environment variables to enable atomic server-side credit adjustments and payment verification.'}
          </p>
        </div>
      )}

      {error && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {statCards.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="bg-white rounded-2xl border border-gray-200/90 p-5 flex flex-col gap-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-gray-500">{card.label}</span>
                <div className="w-8 h-8 rounded-lg bg-[#FFF1EB] text-[#D9571A] flex items-center justify-center">
                  <Icon size={16} />
                </div>
              </div>
              <div className="text-2xl font-bold text-gray-900 tabular-nums">
                {loading ? '—' : card.value}
              </div>
              <div className="text-xs text-gray-500">{card.sub}</div>
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white rounded-2xl border border-gray-200/90 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-gray-900">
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
            <div className="h-64 flex items-center justify-center text-sm text-gray-400 border border-dashed border-gray-200 rounded-xl">
              {bn ? 'এখনো কোনো যাচাইকৃত সম্পন্ন পেমেন্ট নেই।' : 'No verified completed payments yet.'}
            </div>
          )}
        </section>

        <section className="bg-white rounded-2xl border border-gray-200/90 p-5 space-y-4">
          <h2 className="text-sm font-bold text-gray-900">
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
            <div className="h-64 flex items-center justify-center text-sm text-gray-400 border border-dashed border-gray-200 rounded-xl">
              {bn ? 'ক্লায়েন্ট রেজিস্ট্রেশন ডেটা এখনো নেই।' : 'No client registrations yet.'}
            </div>
          )}
        </section>

        <section className="bg-white rounded-2xl border border-gray-200/90 p-5 space-y-4">
          <h2 className="text-sm font-bold text-gray-900">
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
            <div className="h-64 flex items-center justify-center text-sm text-gray-400 border border-dashed border-gray-200 rounded-xl">
              {bn ? 'ক্রেডিট লেজার লেনদেন এখনো নেই।' : 'No credit ledger activity yet.'}
            </div>
          )}
        </section>

        <section className="bg-white rounded-2xl border border-gray-200/90 p-5 space-y-4">
          <h2 className="text-sm font-bold text-gray-900">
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
              <div className="space-y-2 text-xs min-w-[140px]">
                {activeGateways.map((g, idx) => (
                  <div key={g.gateway} className="flex items-center justify-between gap-3">
                    <span className="flex items-center gap-2 font-medium text-gray-700 capitalize">
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: PIE_COLORS[idx % PIE_COLORS.length] }}
                      />
                      {g.gateway}
                    </span>
                    <span className="tabular-nums font-semibold">৳{g.revenue.toLocaleString('en-US')}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="h-64 flex items-center justify-center text-sm text-gray-400 border border-dashed border-gray-200 rounded-xl">
              {bn ? 'গেটওয়ে রেভিনিউ তথ্য এখনো নেই।' : 'No gateway revenue recorded yet.'}
            </div>
          )}
        </section>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white rounded-2xl border border-gray-200/90 overflow-hidden">
          <div className="px-5 py-4 border-b border-gray-200/80 flex items-center justify-between">
            <h2 className="text-sm font-bold text-gray-900">
              {bn ? 'সাম্প্রতিক রেজিস্ট্রেশন' : 'Recent Registrations'}
            </h2>
            <AppLink to="/super-admin/clients" className="text-xs font-semibold text-[#D9571A] hover:underline">
              {bn ? 'সব দেখুন' : 'View All'}
            </AppLink>
          </div>
          {data && data.recentRegistrations.length > 0 ? (
            <div className="divide-y divide-gray-100">
              {data.recentRegistrations.slice(0, 6).map((c) => (
                <div key={c.tenantId} className="px-5 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-gray-900 truncate">{c.businessName}</p>
                    <p className="text-xs text-gray-500 truncate">{c.email}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-xs font-semibold text-gray-800 capitalize">{c.planId}</p>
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

        <section className="bg-white rounded-2xl border border-gray-200/90 overflow-hidden">
          <div className="px-5 py-4 border-b border-gray-200/80 flex items-center justify-between">
            <h2 className="text-sm font-bold text-gray-900">
              {bn ? 'সাম্প্রতিক পেমেন্ট লেনদেন' : 'Recent Transactions'}
            </h2>
            <AppLink to="/super-admin/payments" className="text-xs font-semibold text-[#D9571A] hover:underline">
              {bn ? 'সব দেখুন' : 'View All'}
            </AppLink>
          </div>
          {data && data.recentTransactions.length > 0 ? (
            <div className="divide-y divide-gray-100">
              {data.recentTransactions.slice(0, 6).map((p) => (
                <div key={p.paymentId} className="px-5 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-gray-900 truncate">{p.businessName}</p>
                    <p className="text-xs text-gray-500 truncate capitalize">
                      {p.gateway} · {p.packageId}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-xs font-bold text-gray-900 tabular-nums">৳{p.amount.toLocaleString('en-US')}</p>
                    <p className="text-[11px] font-medium text-gray-500 capitalize">{p.paymentStatus}</p>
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
