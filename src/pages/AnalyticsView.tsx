import React from 'react';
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

export function AnalyticsView() {
  const { orders, conversations } = useApp();
  const series = EMPTY_DAILY_ANALYTICS.map((row, idx) =>
    idx === EMPTY_DAILY_ANALYTICS.length - 1
      ? {
          ...row,
          orders: orders.length,
          conversations: conversations.length,
          aiReplies: conversations.length,
        }
      : row
  );

  const totalConv = series.reduce((s, d) => s + d.conversations, 0);
  const totalOrders = series.reduce((s, d) => s + d.orders, 0);
  const totalReplies = series.reduce((s, d) => s + d.aiReplies, 0);
  const conversionRate = totalConv > 0 ? ((totalOrders / totalConv) * 100).toFixed(1) : '0.0';

  return (
    <StaggerContainer className="space-y-5">
      <StaggerItem>
        <h1 className="text-2xl font-bold text-gray-900">অ্যানালিটিক্স ও ইনসাইট</h1>
        <p className="text-sm text-gray-500 mt-0.5">
          আপনার অ্যাকাউন্টের গত ৭ দিনের মেসেজ, অর্ডার ও AI ব্যবহারের পরিসংখ্যান।
        </p>
      </StaggerItem>

      <StaggerItem className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="card-lift bg-white rounded-2xl border border-gray-200/80 p-5">
          <div className="text-xs text-gray-500">মোট কথোপকথন</div>
          <div className="text-2xl font-bold font-display tabular-nums text-gray-900 mt-1">
            <CountUpNumber value={totalConv} formatLocale />
          </div>
        </div>
        <div className="card-lift bg-white rounded-2xl border border-gray-200/80 p-5">
          <div className="text-xs text-gray-500">মোট AI রিপ্লাই</div>
          <div className="text-2xl font-bold font-display tabular-nums text-[#D9571A] mt-1">
            <CountUpNumber value={totalReplies} formatLocale />
          </div>
        </div>
        <div className="card-lift bg-white rounded-2xl border border-gray-200/80 p-5">
          <div className="text-xs text-gray-500">মোট অর্ডার</div>
          <div className="text-2xl font-bold font-display tabular-nums text-emerald-700 mt-1">
            <CountUpNumber value={totalOrders} formatLocale />
          </div>
        </div>
        <div className="card-lift bg-white rounded-2xl border border-gray-200/80 p-5">
          <div className="text-xs text-gray-500">কনভার্সন রেট</div>
          <div className="text-2xl font-bold font-display tabular-nums text-gray-900 mt-1">
            {conversionRate}%
          </div>
        </div>
      </StaggerItem>

      <StaggerItem className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="card-lift bg-white rounded-2xl border border-gray-200/80 p-5">
          <h2 className="text-base font-bold text-gray-900 mb-4">AI রিপ্লাই ট্রেন্ড</h2>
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
                <YAxis tick={{ fontSize: 12, fill: '#6B7280' }} axisLine={false} tickLine={false} width={36} />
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
                  fill="url(#analyticsOrangeFill)"
                  strokeWidth={2.2}
                  isAnimationActive
                  animationDuration={680}
                  animationEasing="ease-out"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card-lift bg-white rounded-2xl border border-gray-200/80 p-5">
          <h2 className="text-base font-bold text-gray-900 mb-4">কথোপকথন বনাম অর্ডার</h2>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={series}>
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
                <Bar
                  dataKey="conversations"
                  name="কথোপকথন"
                  fill="#E5E7EB"
                  radius={[6, 6, 0, 0]}
                  isAnimationActive
                  animationDuration={620}
                  animationEasing="ease-out"
                />
                <Bar
                  dataKey="orders"
                  name="অর্ডার"
                  fill="#059669"
                  radius={[6, 6, 0, 0]}
                  isAnimationActive
                  animationDuration={720}
                  animationEasing="ease-out"
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </StaggerItem>
    </StaggerContainer>
  );
}
