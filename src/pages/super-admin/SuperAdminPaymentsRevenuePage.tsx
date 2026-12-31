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
import { FileText, RefreshCw, Search, ShieldCheck, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  addPaymentCorrectionNote,
  fetchSuperAdminPayments,
  reverifyPaymentServer,
  type SuperAdminPaymentRow,
  type VerifiedRevenueSummary,
} from '../../services/superAdminClient';

export function SuperAdminPaymentsRevenuePage({
  initialTab = 'payments',
}: {
  initialTab?: 'payments' | 'revenue';
}) {
  const { user, language, showToast } = useApp();
  const bn = language === 'bn';

  const [tab, setTab] = useState<'payments' | 'revenue'>(initialTab);
  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [payments, setPayments] = useState<SuperAdminPaymentRow[]>([]);
  const [revenue, setRevenue] = useState<VerifiedRevenueSummary | null>(null);

  const [search, setSearch] = useState('');
  const [gatewayFilter, setGatewayFilter] = useState<'all' | 'uddoktapay' | 'bkash'>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [verifyingId, setVerifyingId] = useState<string | null>(null);

  const [noteTarget, setNoteTarget] = useState<SuperAdminPaymentRow | null>(null);
  const [noteText, setNoteText] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetchSuperAdminPayments(user);
      setPayments(res.payments);
      setRevenue(res.revenue);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'পেমেন্ট তথ্য লোড করা যায়নি।');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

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
        p.businessName.toLowerCase().includes(q) ||
        p.ownerEmail.toLowerCase().includes(q)
      );
    });
  }, [payments, search, gatewayFilter, statusFilter]);

  const handleReverify = async (p: SuperAdminPaymentRow) => {
    if (!user) return;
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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">
            {tab === 'revenue'
              ? bn ? 'যাচাইকৃত রেভিনিউ রিপোর্ট' : 'Verified Revenue Report'
              : bn ? 'পেমেন্ট ট্রানজেকশনসমূহ' : 'Payment Transactions'}
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            {bn
              ? 'শুধুমাত্র সার্ভার-যাচাইকৃত completed (BDT) পেমেন্ট রেভিনিউ হিসেবে গণনা করা হয়।'
              : 'Only server-verified completed BDT payments are counted as revenue.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-xl border border-gray-200 bg-white p-1">
            <button
              type="button"
              onClick={() => setTab('payments')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                tab === 'payments' ? 'bg-[#D9571A] text-white' : 'text-gray-600'
              }`}
            >
              {bn ? 'পেমেন্টস' : 'Payments'}
            </button>
            <button
              type="button"
              onClick={() => setTab('revenue')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                tab === 'revenue' ? 'bg-[#D9571A] text-white' : 'text-gray-600'
              }`}
            >
              {bn ? 'রেভিনিউ' : 'Revenue'}
            </button>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="p-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-gray-700"
            aria-label="Refresh"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {/* Verified Revenue Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-gray-200/90 p-5">
          <div className="text-xs text-gray-500 font-medium">{bn ? 'মোট যাচাইকৃত আয়' : 'Total Verified'}</div>
          <div className="text-2xl font-bold text-[#D9571A] tabular-nums mt-1">
            ৳{(revenue?.totalVerifiedRevenue ?? 0).toLocaleString('en-US')}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-gray-200/90 p-5">
          <div className="text-xs text-gray-500 font-medium">{bn ? 'আজকের আয়' : 'Daily (24h)'}</div>
          <div className="text-2xl font-bold text-gray-900 tabular-nums mt-1">
            ৳{(revenue?.dailyRevenue ?? 0).toLocaleString('en-US')}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-gray-200/90 p-5">
          <div className="text-xs text-gray-500 font-medium">{bn ? 'সাপ্তাহিক আয়' : 'Weekly (7d)'}</div>
          <div className="text-2xl font-bold text-gray-900 tabular-nums mt-1">
            ৳{(revenue?.weeklyRevenue ?? 0).toLocaleString('en-US')}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-gray-200/90 p-5">
          <div className="text-xs text-gray-500 font-medium">{bn ? 'মাসিক আয়' : 'Monthly (30d)'}</div>
          <div className="text-2xl font-bold text-gray-900 tabular-nums mt-1">
            ৳{(revenue?.monthlyRevenue ?? 0).toLocaleString('en-US')}
          </div>
        </div>
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {tab === 'revenue' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="bg-white rounded-2xl border border-gray-200/90 p-5 space-y-4">
            <h2 className="text-sm font-bold text-gray-900">
              {bn ? 'গেটওয়ে অনুযায়ী আয়' : 'Revenue by Gateway'}
            </h2>
            {revenue && revenue.byGateway.length > 0 ? (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={revenue.byGateway}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                    <XAxis dataKey="gateway" tick={{ fontSize: 12 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="revenue" fill="#D9571A" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="h-64 flex items-center justify-center text-sm text-gray-400 border border-dashed border-gray-200 rounded-xl">
                {bn ? 'এখনো কোনো যাচাইকৃত আয় নেই।' : 'No verified revenue yet.'}
              </div>
            )}
          </section>

          <section className="bg-white rounded-2xl border border-gray-200/90 p-5 space-y-4">
            <h2 className="text-sm font-bold text-gray-900">
              {bn ? 'প্যাকেজ অনুযায়ী আয়' : 'Revenue by Package'}
            </h2>
            {revenue && revenue.byPackage.length > 0 ? (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={revenue.byPackage}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                    <XAxis dataKey="packageId" tick={{ fontSize: 12 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="revenue" fill="#2563EB" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="h-64 flex items-center justify-center text-sm text-gray-400 border border-dashed border-gray-200 rounded-xl">
                {bn ? 'প্যাকেজভিত্তিক বিক্রয় এখনো নেই।' : 'No package sales yet.'}
              </div>
            )}
          </section>
        </div>
      ) : (
        <>
          <div className="bg-white rounded-2xl border border-gray-200/90 p-4 flex flex-wrap gap-3 items-center">
            <div className="relative flex-1 min-w-[220px]">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={bn ? 'রেফারেন্স, TrxID বা ব্যবসা...' : 'Search ref, TrxID, or business...'}
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
              />
            </div>
            <select
              value={gatewayFilter}
              onChange={(e) => setGatewayFilter(e.target.value as typeof gatewayFilter)}
              className="px-3 py-2 rounded-xl border border-gray-200 text-sm bg-white outline-none focus:border-[#D9571A]"
            >
              <option value="all">{bn ? 'সব গেটওয়ে' : 'All Gateways'}</option>
              <option value="uddoktapay">UddoktaPay</option>
              <option value="bkash">bKash</option>
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-2 rounded-xl border border-gray-200 text-sm bg-white outline-none focus:border-[#D9571A]"
            >
              <option value="all">{bn ? 'সব স্ট্যাটাস' : 'All Statuses'}</option>
              <option value="completed">completed</option>
              <option value="pending">pending</option>
              <option value="processing">processing</option>
              <option value="failed">failed</option>
              <option value="cancelled">cancelled</option>
            </select>
          </div>

          <section className="bg-white rounded-2xl border border-gray-200/90 overflow-x-auto">
            <table className="w-full text-sm text-left min-w-[860px]">
              <thead className="bg-gray-50 border-b border-gray-200/80 text-xs text-gray-500 uppercase">
                <tr>
                  <th className="px-4 py-3">{bn ? 'রেফারেন্স' : 'Reference'}</th>
                  <th className="px-4 py-3">{bn ? 'ক্লায়েন্ট' : 'Tenant'}</th>
                  <th className="px-4 py-3">{bn ? 'গেটওয়ে' : 'Gateway'}</th>
                  <th className="px-4 py-3">{bn ? 'টাকা / ক্রেডিট' : 'Amount / Credits'}</th>
                  <th className="px-4 py-3">{bn ? 'স্ট্যাটাস' : 'Status'}</th>
                  <th className="px-4 py-3 text-right">{bn ? 'অ্যাকশন' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-gray-400">
                      {bn ? 'কোনো পেমেন্ট রেকর্ড পাওয়া যায়নি।' : 'No payment records found.'}
                    </td>
                  </tr>
                ) : (
                  filtered.map((p) => (
                    <tr key={`${p.tenantId}:${p.paymentId}`} className="hover:bg-gray-50/70">
                      <td className="px-4 py-3">
                        <div className="font-mono text-xs font-semibold text-gray-900">{p.paymentReference}</div>
                        <div className="text-[11px] text-gray-400">
                          {p.createdAt ? p.createdAt.slice(0, 16).replace('T', ' ') : '—'}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-gray-900">{p.businessName}</div>
                        <div className="text-xs text-gray-500">{p.ownerEmail}</div>
                      </td>
                      <td className="px-4 py-3 capitalize text-xs font-semibold text-gray-700">
                        {p.gateway}
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        <div className="font-bold text-gray-900">৳{p.amount.toLocaleString('en-US')}</div>
                        <div className="text-[11px] text-gray-500">{p.credits} credits</div>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`text-xs font-semibold px-2 py-0.5 rounded capitalize ${
                            p.paymentStatus === 'completed'
                              ? 'bg-emerald-50 text-emerald-700'
                              : p.paymentStatus === 'failed' || p.paymentStatus === 'cancelled'
                              ? 'bg-rose-50 text-rose-700'
                              : 'bg-amber-50 text-amber-700'
                          }`}
                        >
                          {p.paymentStatus}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                        {p.paymentStatus !== 'completed' && (
                          <button
                            type="button"
                            disabled={verifyingId === p.paymentId}
                            onClick={() => void handleReverify(p)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FFF1EB] text-[#D9571A] hover:bg-[#FFE4D6] text-xs font-semibold disabled:opacity-60"
                          >
                            <ShieldCheck size={13} />
                            <span>{bn ? 'পুনরায় যাচাই' : 'Re-verify'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setNoteTarget(p);
                            setNoteText('');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-200 hover:bg-gray-100 text-xs font-semibold text-gray-700"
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

      {noteTarget && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveNote}
            className="bg-white rounded-2xl border border-gray-200 shadow-xl w-full max-w-md p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-gray-900">
                {bn ? 'অপরিবর্তনীয় কারেকশন নোট' : 'Immutable Correction Note'}
              </h2>
              <button type="button" onClick={() => setNoteTarget(null)} className="p-1 text-gray-400">
                <X size={18} />
              </button>
            </div>
            <p className="text-xs text-gray-500">
              {bn
                ? 'এই নোটটি কেবল অডিট লগে সংরক্ষিত হবে; এটি পেমেন্ট স্ট্যাটাস completed করতে পারে না।'
                : 'Recorded in immutable audit logs. Does not alter verified gateway payment status.'}
            </p>
            <textarea
              required
              rows={3}
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              placeholder={bn ? 'সমন্বয় বা পর্যবেক্ষণ নোট লিখুন...' : 'Write audit correction note...'}
              className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNoteTarget(null)}
                className="px-4 py-2 rounded-xl border border-gray-200 text-sm font-medium text-gray-700"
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
