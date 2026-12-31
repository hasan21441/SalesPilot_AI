import React, { useEffect, useState } from 'react';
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
import {
  CountUpNumber,
  StaggerContainer,
  StaggerItem,
} from '../components/motion/MotionPrimitives';
import { useApp } from '../context/AppContext';
import {
  fetchRealSalesAnalytics,
  fetchSocialCommerceIntelligence,
  type RealSalesAnalytics,
  type SocialCommerceIntelligence,
} from '../services/salesCrmClient';

export function AnalyticsView() {
  const { user, language, orders, conversations } = useApp();
  const bn = language === 'bn';
  const [sales, setSales] = useState<RealSalesAnalytics | null>(null);
  const [intel, setIntel] = useState<SocialCommerceIntelligence | null>(null);
  const [loadingSales, setLoadingSales] = useState(false);

  useEffect(() => {
    if (!user) return;
    let active = true;
    setLoadingSales(true);
    Promise.all([
      fetchRealSalesAnalytics(user).catch(() => null),
      fetchSocialCommerceIntelligence(user).catch(() => null),
    ])
      .then(([salesRes, intelRes]) => {
        if (!active) return;
        if (salesRes) setSales(salesRes.analytics);
        if (intelRes) setIntel(intelRes.intelligence);
      })
      .finally(() => {
        if (active) setLoadingSales(false);
      });
    return () => {
      active = false;
    };
  }, [user]);

  const localRevenue = orders
    .filter((o) => o.status !== 'Cancelled')
    .reduce((s, o) => s + (Number(o.totalAmount) || 0), 0);
  const totalRevenue = Math.max(localRevenue, intel?.totalRevenueBdt ?? 0);
  const totalConv = Math.max(conversations.length, sales?.totalConversations ?? 0);
  const totalOrders = Math.max(
    orders.filter((o) => o.status !== 'Cancelled').length,
    intel?.totalOrders ?? 0
  );
  const totalLeads = sales?.totalLeads ?? 0;
  const qualifiedLeads = sales?.qualifiedLeads ?? 0;
  const convertedLeads = sales?.convertedLeads ?? 0;
  const conversionRate =
    sales !== null
      ? sales.conversionRate.toFixed(1)
      : totalConv > 0
        ? ((totalOrders / totalConv) * 100).toFixed(1)
        : '0.0';

  const funnelData = sales
    ? [
        { stage: 'New', count: sales.leadStatusBreakdown.New },
        { stage: 'Contacted', count: sales.leadStatusBreakdown.Contacted },
        { stage: 'Interested', count: sales.leadStatusBreakdown.Interested },
        { stage: 'Qualified', count: sales.leadStatusBreakdown.Qualified },
        { stage: 'Converted', count: sales.leadStatusBreakdown.Converted },
        { stage: 'Lost', count: sales.leadStatusBreakdown.Lost },
      ]
    : [];

  const trendData = intel?.customerAcquisitionTrend ?? [];

  return (
    <StaggerContainer className="space-y-5">
      <StaggerItem>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">
          {bn ? 'সেলস অ্যানালিটিক্স ও রেভিনিউ রিপোর্ট' : 'Sales Analytics & Revenue Report'}
        </h1>
        <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5">
          {bn
            ? 'ডাটাবেসে সংরক্ষিত প্রকৃত অর্ডার, রেভিনিউ, লিড ফানেল, প্ল্যাটফর্ম ভিত্তিক বিক্রয় ও AI পারফরম্যান্স।'
            : 'Real database-backed revenue, orders, lead funnel, platform sales, and AI agent performance.'}
        </p>
      </StaggerItem>

      <StaggerItem className="grid grid-cols-2 lg:grid-cols-6 gap-4">
        <div className="card-lift bg-white dark:bg-[#171A21] rounded-2xl border border-gray-200/80 dark:border-gray-800 p-4">
          <div className="text-xs text-gray-500 dark:text-gray-400">{bn ? 'মোট রেভিনিউ' : 'Total Revenue'}</div>
          <div className="text-xl font-bold font-display tabular-nums text-emerald-700 dark:text-emerald-400 mt-1">
            ৳<CountUpNumber value={totalRevenue} formatLocale />
          </div>
        </div>
        <div className="card-lift bg-white dark:bg-[#171A21] rounded-2xl border border-gray-200/80 dark:border-gray-800 p-4">
          <div className="text-xs text-gray-500 dark:text-gray-400">{bn ? 'মোট অর্ডার' : 'Total Orders'}</div>
          <div className="text-xl font-bold font-display tabular-nums text-gray-900 dark:text-gray-100 mt-1">
            <CountUpNumber value={totalOrders} formatLocale />
          </div>
        </div>
        <div className="card-lift bg-white dark:bg-[#171A21] rounded-2xl border border-gray-200/80 dark:border-gray-800 p-4">
          <div className="text-xs text-gray-500 dark:text-gray-400">{bn ? 'মোট কথোপকথন' : 'Conversations'}</div>
          <div className="text-xl font-bold font-display tabular-nums text-gray-900 dark:text-gray-100 mt-1">
            <CountUpNumber value={totalConv} formatLocale />
          </div>
        </div>
        <div className="card-lift bg-white dark:bg-[#171A21] rounded-2xl border border-gray-200/80 dark:border-gray-800 p-4">
          <div className="text-xs text-gray-500 dark:text-gray-400">{bn ? 'মোট লিড' : 'Total Leads'}</div>
          <div className="text-xl font-bold font-display tabular-nums text-gray-900 dark:text-gray-100 mt-1">
            <CountUpNumber value={totalLeads} formatLocale />
          </div>
        </div>
        <div className="card-lift bg-white dark:bg-[#171A21] rounded-2xl border border-gray-200/80 dark:border-gray-800 p-4">
          <div className="text-xs text-gray-500 dark:text-gray-400">{bn ? 'কোয়ালিফায়েড / কনভার্টেড' : 'Qualified / Conv.'}</div>
          <div className="text-xl font-bold font-display tabular-nums text-[#D9571A] mt-1">
            {qualifiedLeads} / {convertedLeads}
          </div>
        </div>
        <div className="card-lift bg-white dark:bg-[#171A21] rounded-2xl border border-gray-200/80 dark:border-gray-800 p-4">
          <div className="text-xs text-gray-500 dark:text-gray-400">{bn ? 'কনভার্সন রেট' : 'Conversion Rate'}</div>
          <div className="text-xl font-bold font-display tabular-nums text-gray-900 dark:text-gray-100 mt-1">
            {conversionRate}%
          </div>
        </div>
      </StaggerItem>

      <StaggerItem className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="card-lift bg-white dark:bg-[#171A21] rounded-2xl border border-gray-200/80 dark:border-gray-800 p-5">
          <h2 className="text-base font-bold text-gray-900 dark:text-gray-100 mb-4">
            {bn ? 'কাস্টমার ও অর্ডার ট্রেন্ড (গত ৭ দিন)' : 'Customer Acquisition Trend (7 Days)'}
          </h2>
          {loadingSales && trendData.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-xs text-gray-500">
              {bn ? 'লোড হচ্ছে...' : 'Loading analytics...'}
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trendData}>
                  <defs>
                    <linearGradient id="analyticsOrangeFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#D9571A" stopOpacity={0.25} />
                      <stop offset="95%" stopColor="#D9571A" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" vertical={false} opacity={0.4} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#6B7280' }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#6B7280' }} axisLine={false} tickLine={false} width={32} />
                  <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #E5E7EB', fontSize: 12 }} />
                  <Area
                    type="monotone"
                    dataKey="leads"
                    name={bn ? 'নতুন লিড' : 'New Leads'}
                    stroke="#D9571A"
                    fill="url(#analyticsOrangeFill)"
                    strokeWidth={2.2}
                  />
                  <Area
                    type="monotone"
                    dataKey="orders"
                    name={bn ? 'অর্ডার' : 'Orders'}
                    stroke="#059669"
                    fill="#059669"
                    fillOpacity={0.08}
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="card-lift bg-white dark:bg-[#171A21] rounded-2xl border border-gray-200/80 dark:border-gray-800 p-5">
          <h2 className="text-base font-bold text-gray-900 dark:text-gray-100 mb-4">
            {bn ? 'লিড ফানেল (প্রকৃত ডাটা)' : 'Lead Pipeline Funnel'}
          </h2>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={funnelData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" vertical={false} opacity={0.4} />
                <XAxis dataKey="stage" tick={{ fontSize: 11, fill: '#6B7280' }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#6B7280' }} axisLine={false} tickLine={false} width={32} />
                <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #E5E7EB', fontSize: 12 }} />
                <Bar dataKey="count" name={bn ? 'লিড সংখ্যা' : 'Leads'} fill="#D9571A" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </StaggerItem>

      <StaggerItem className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
        <div className="bg-white dark:bg-[#171A21] rounded-2xl border border-gray-200/80 dark:border-gray-800 p-5 space-y-3">
          <h2 className="text-sm font-bold text-gray-900 dark:text-gray-100">
            {bn ? 'সেরা বিক্রিত পণ্য' : 'Best-Selling Products'}
          </h2>
          {intel && intel.bestSellingProducts.length > 0 ? (
            <div className="space-y-2 text-xs">
              {intel.bestSellingProducts.slice(0, 6).map((item) => (
                <div key={item.productName} className="flex items-center justify-between border-b border-gray-100 dark:border-gray-800 pb-1.5">
                  <span className="text-gray-800 dark:text-gray-200 truncate pr-2">
                    {item.productName} <span className="text-gray-400">×{item.unitsSold}</span>
                  </span>
                  <span className="font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                    ৳{item.revenueBdt.toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-gray-400">
              {bn ? 'এখনো কোনো বিক্রয় রেকর্ড নেই।' : 'No order sales recorded yet.'}
            </p>
          )}
        </div>

        <div className="bg-white dark:bg-[#171A21] rounded-2xl border border-gray-200/80 dark:border-gray-800 p-5 space-y-3">
          <h2 className="text-sm font-bold text-gray-900 dark:text-gray-100">
            {bn ? 'প্ল্যাটফর্ম ভিত্তিক বিক্রয়' : 'Platform-Wise Sales'}
          </h2>
          {intel && intel.platformSales.length > 0 ? (
            <div className="space-y-2 text-xs">
              {intel.platformSales.map((p) => (
                <div key={p.platform} className="flex items-center justify-between border-b border-gray-100 dark:border-gray-800 pb-1.5">
                  <span className="text-gray-800 dark:text-gray-200 capitalize">
                    {p.platform} <span className="text-gray-400">({p.orders})</span>
                  </span>
                  <span className="font-semibold tabular-nums text-[#D9571A]">
                    ৳{p.revenueBdt.toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-gray-400">
              {bn ? 'এখনো কোনো প্ল্যাটফর্ম অর্ডার নেই।' : 'No platform sales recorded yet.'}
            </p>
          )}
        </div>

        <div className="bg-white dark:bg-[#171A21] rounded-2xl border border-gray-200/80 dark:border-gray-800 p-5 space-y-3">
          <h2 className="text-sm font-bold text-gray-900 dark:text-gray-100">
            {bn ? 'কাস্টমার অবজেকশন' : 'Customer Objections'}
          </h2>
          {sales && sales.customerObjections.length > 0 ? (
            <div className="space-y-2 text-xs">
              {sales.customerObjections.map((obj) => (
                <div key={obj.objectionType} className="flex items-center justify-between border-b border-gray-100 dark:border-gray-800 pb-1.5">
                  <span className="text-gray-800 dark:text-gray-200 capitalize">
                    {obj.objectionType.replace(/_/g, ' ')}
                  </span>
                  <span className="font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                    {obj.count}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-gray-400">
              {bn ? 'এখনো কোনো অবজেকশন রেকর্ড নেই।' : 'No objection events recorded yet.'}
            </p>
          )}
        </div>

        <div className="bg-white dark:bg-[#171A21] rounded-2xl border border-gray-200/80 dark:border-gray-800 p-5 space-y-2 text-xs">
          <h2 className="text-sm font-bold text-gray-900 dark:text-gray-100 mb-1">
            {bn ? 'AI পারফরম্যান্স ও CRM' : 'AI & CRM Metrics'}
          </h2>
          <div className="flex justify-between border-b border-gray-100 dark:border-gray-800 pb-1.5">
            <span className="text-gray-500 dark:text-gray-400">{bn ? 'গড় অর্ডার মূল্য' : 'Avg Order Value'}</span>
            <span className="font-semibold tabular-nums text-gray-900 dark:text-gray-100">
              ৳{(intel?.averageOrderValueBdt ?? 0).toLocaleString()}
            </span>
          </div>
          <div className="flex justify-between border-b border-gray-100 dark:border-gray-800 pb-1.5">
            <span className="text-gray-500 dark:text-gray-400">{bn ? 'রিপিট কাস্টমার' : 'Repeat Customers'}</span>
            <span className="font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
              {intel?.repeatCustomersCount ?? 0}
            </span>
          </div>
          <div className="flex justify-between border-b border-gray-100 dark:border-gray-800 pb-1.5">
            <span className="text-gray-500 dark:text-gray-400">{bn ? 'গড় ইনটেন্ট স্কোর' : 'Avg Intent Score'}</span>
            <span className="font-semibold tabular-nums text-gray-900 dark:text-gray-100">
              {sales?.agentPerformance.avgIntentScore ?? 0}/100
            </span>
          </div>
          <div className="flex justify-between border-b border-gray-100 dark:border-gray-800 pb-1.5">
            <span className="text-gray-500 dark:text-gray-400">{bn ? 'হিউম্যান হ্যান্ডঅফ' : 'Human Handoffs'}</span>
            <span className="font-semibold tabular-nums text-gray-900 dark:text-gray-100">
              {sales?.agentPerformance.humanHandoffCount ?? 0}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-500 dark:text-gray-400">{bn ? '২৪ ঘণ্টা মেসেজিং উইন্ডো' : 'Active 24h Windows'}</span>
            <span className="font-semibold tabular-nums text-gray-900 dark:text-gray-100">
              {intel?.active24hWindows ?? 0}
            </span>
          </div>
        </div>
      </StaggerItem>
    </StaggerContainer>
  );
}
