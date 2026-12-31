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
import { EMPTY_DAILY_ANALYTICS } from '../data/freshDefaults';
import {
  fetchRealSalesAnalytics,
  type RealSalesAnalytics,
} from '../services/salesCrmClient';

export function AnalyticsView() {
  const { user, language, orders, conversations } = useApp();
  const bn = language === 'bn';
  const [sales, setSales] = useState<RealSalesAnalytics | null>(null);
  const [loadingSales, setLoadingSales] = useState(false);

  useEffect(() => {
    if (!user) return;
    let active = true;
    setLoadingSales(true);
    fetchRealSalesAnalytics(user)
      .then((res) => {
        if (active) setSales(res.analytics);
      })
      .catch(() => {
        // Keep existing local live counts only; never invent fake metrics.
      })
      .finally(() => {
        if (active) setLoadingSales(false);
      });
    return () => {
      active = false;
    };
  }, [user]);

  const series = EMPTY_DAILY_ANALYTICS.map((row, idx) =>
    idx === EMPTY_DAILY_ANALYTICS.length - 1
      ? {
          ...row,
          orders: Math.max(orders.length, sales?.totalOrders ?? 0),
          conversations: Math.max(conversations.length, sales?.totalConversations ?? 0),
          aiReplies: sales?.agentPerformance.aiMessagesCount ?? conversations.length,
        }
      : row
  );

  const totalConv = Math.max(conversations.length, sales?.totalConversations ?? 0);
  const totalOrders = Math.max(orders.length, sales?.totalOrders ?? 0);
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

  return (
    <StaggerContainer className="space-y-5">
      <StaggerItem>
        <h1 className="text-2xl font-bold text-gray-900">
          {bn ? 'সেলস অ্যানালিটিক্স ও ইনসাইট' : 'Sales Analytics & Insights'}
        </h1>
        <p className="text-sm text-gray-500 mt-0.5">
          {bn
            ? 'ডাটাবেসে সংরক্ষিত প্রকৃত কথোপকথন, লিড, অর্ডার, অবজেকশন ও AI পারফরম্যান্স রিপোর্ট।'
            : 'Real database-backed conversations, leads, orders, objections, and AI agent performance.'}
        </p>
      </StaggerItem>

      <StaggerItem className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="card-lift bg-white rounded-2xl border border-gray-200/80 p-5">
          <div className="text-xs text-gray-500">{bn ? 'মোট কথোপকথন' : 'Total Conversations'}</div>
          <div className="text-2xl font-bold font-display tabular-nums text-gray-900 mt-1">
            <CountUpNumber value={totalConv} formatLocale />
          </div>
        </div>
        <div className="card-lift bg-white rounded-2xl border border-gray-200/80 p-5">
          <div className="text-xs text-gray-500">{bn ? 'মোট লিড' : 'Total Leads'}</div>
          <div className="text-2xl font-bold font-display tabular-nums text-gray-900 mt-1">
            <CountUpNumber value={totalLeads} formatLocale />
          </div>
        </div>
        <div className="card-lift bg-white rounded-2xl border border-gray-200/80 p-5">
          <div className="text-xs text-gray-500">{bn ? 'কোয়ালিফায়েড লিড' : 'Qualified Leads'}</div>
          <div className="text-2xl font-bold font-display tabular-nums text-[#D9571A] mt-1">
            <CountUpNumber value={qualifiedLeads} formatLocale />
          </div>
        </div>
        <div className="card-lift bg-white rounded-2xl border border-gray-200/80 p-5">
          <div className="text-xs text-gray-500">{bn ? 'কনভার্টেড লিড' : 'Converted Leads'}</div>
          <div className="text-2xl font-bold font-display tabular-nums text-emerald-700 mt-1">
            <CountUpNumber value={convertedLeads} formatLocale />
          </div>
        </div>
        <div className="card-lift bg-white rounded-2xl border border-gray-200/80 p-5">
          <div className="text-xs text-gray-500">{bn ? 'কনভার্সন রেট' : 'Conversion Rate'}</div>
          <div className="text-2xl font-bold font-display tabular-nums text-gray-900 mt-1">
            {conversionRate}%
          </div>
        </div>
      </StaggerItem>

      <StaggerItem className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="card-lift bg-white rounded-2xl border border-gray-200/80 p-5">
          <h2 className="text-base font-bold text-gray-900 mb-4">
            {bn ? 'লিড ফানেল (প্রকৃত ডাটা)' : 'Lead Pipeline Funnel'}
          </h2>
          {loadingSales ? (
            <div className="h-64 flex items-center justify-center text-xs text-gray-500">
              {bn ? 'লোড হচ্ছে...' : 'Loading analytics...'}
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={funnelData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#F1F3F5" vertical={false} />
                  <XAxis dataKey="stage" tick={{ fontSize: 11, fill: '#6B7280' }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#6B7280' }} axisLine={false} tickLine={false} width={32} />
                  <Tooltip
                    contentStyle={{
                      borderRadius: 12,
                      border: '1px solid #E5E7EB',
                      fontSize: 12,
                    }}
                  />
                  <Bar
                    dataKey="count"
                    name={bn ? 'লিড সংখ্যা' : 'Leads'}
                    fill="#D9571A"
                    radius={[6, 6, 0, 0]}
                    isAnimationActive
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="card-lift bg-white rounded-2xl border border-gray-200/80 p-5">
          <h2 className="text-base font-bold text-gray-900 mb-4">
            {bn ? 'AI রিপ্লাই ও অর্ডার ওভারভিউ' : 'AI Activity & Orders'}
          </h2>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={series}>
                <defs>
                  <linearGradient id="analyticsOrangeFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#D9571A" stopOpacity={0.25} />
                    <stop offset="95%" stopColor="#D9571A" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#F1F3F5" vertical={false} />
                <XAxis dataKey="day" tick={{ fontSize: 12, fill: '#6B7280' }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#6B7280' }} axisLine={false} tickLine={false} width={32} />
                <Tooltip
                  contentStyle={{
                    borderRadius: 12,
                    border: '1px solid #E5E7EB',
                    fontSize: 12,
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="aiReplies"
                  name={bn ? 'AI রিপ্লাই' : 'AI Replies'}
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
        </div>
      </StaggerItem>

      <StaggerItem className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="bg-white rounded-2xl border border-gray-200/80 p-5 space-y-3">
          <h2 className="text-sm font-bold text-gray-900">
            {bn ? 'সবচেয়ে বেশি চাহিদার পণ্য' : 'Most Requested Products'}
          </h2>
          {sales && sales.mostRequestedProducts.length > 0 ? (
            <div className="space-y-2 text-xs">
              {sales.mostRequestedProducts.map((item) => (
                <div key={`${item.productId}-${item.productName}`} className="flex items-center justify-between border-b border-gray-100 pb-1.5">
                  <span className="text-gray-800 truncate pr-2">{item.productName}</span>
                  <span className="font-semibold tabular-nums text-[#D9571A]">{item.count}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-gray-400">
              {bn ? 'এখনো কোনো প্রোডাক্ট রিকোয়েস্ট রেকর্ড নেই।' : 'No product request events recorded yet.'}
            </p>
          )}
        </div>

        <div className="bg-white rounded-2xl border border-gray-200/80 p-5 space-y-3">
          <h2 className="text-sm font-bold text-gray-900">
            {bn ? 'কাস্টমার অবজেকশন বিশ্লেষণ' : 'Customer Objections'}
          </h2>
          {sales && sales.customerObjections.length > 0 ? (
            <div className="space-y-2 text-xs">
              {sales.customerObjections.map((obj) => (
                <div key={obj.objectionType} className="flex items-center justify-between border-b border-gray-100 pb-1.5">
                  <span className="text-gray-800 capitalize">{obj.objectionType.replace(/_/g, ' ')}</span>
                  <span className="font-semibold tabular-nums text-amber-700">{obj.count}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-gray-400">
              {bn ? 'এখনো কোনো কাস্টমার অবজেকশন রেকর্ড নেই।' : 'No objection events recorded yet.'}
            </p>
          )}
        </div>

        <div className="bg-white rounded-2xl border border-gray-200/80 p-5 space-y-2.5 text-xs">
          <h2 className="text-sm font-bold text-gray-900">
            {bn ? 'AI Sales Agent পারফরম্যান্স' : 'Sales Agent Performance'}
          </h2>
          <div className="flex justify-between border-b border-gray-100 pb-1.5">
            <span className="text-gray-500">{bn ? 'গড় ইনটেন্ট স্কোর' : 'Avg Intent Score'}</span>
            <span className="font-semibold tabular-nums text-gray-900">{sales?.agentPerformance.avgIntentScore ?? 0}/100</span>
          </div>
          <div className="flex justify-between border-b border-gray-100 pb-1.5">
            <span className="text-gray-500">{bn ? 'লিড ক্যাপচার রেট' : 'Lead Capture Rate'}</span>
            <span className="font-semibold tabular-nums text-gray-900">{sales?.agentPerformance.leadCaptureRate ?? 0}%</span>
          </div>
          <div className="flex justify-between border-b border-gray-100 pb-1.5">
            <span className="text-gray-500">{bn ? 'কোয়ালিফিকেশন রেট' : 'Qualification Rate'}</span>
            <span className="font-semibold tabular-nums text-emerald-700">{sales?.agentPerformance.qualificationRate ?? 0}%</span>
          </div>
          <div className="flex justify-between border-b border-gray-100 pb-1.5">
            <span className="text-gray-500">{bn ? 'হিউম্যান হ্যান্ডঅফ' : 'Human Handoffs'}</span>
            <span className="font-semibold tabular-nums text-gray-900">{sales?.agentPerformance.humanHandoffCount ?? 0}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-500">{bn ? 'ফলো-আপ শিডিউল / অপ্ট-আউট' : 'Follow-Ups / Opted Out'}</span>
            <span className="font-semibold tabular-nums text-gray-900">
              {sales?.followUps.scheduled ?? 0} / {sales?.optedOutLeads ?? 0}
            </span>
          </div>
        </div>
      </StaggerItem>
    </StaggerContainer>
  );
}
