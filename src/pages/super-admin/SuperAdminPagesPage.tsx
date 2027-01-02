import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Facebook, Power, RefreshCw, Search, ShieldCheck } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useSuperAdminIdentity } from '../../components/super-admin/SuperAdminLayout';
import {
  fetchSuperAdminPages,
  togglePageAIKillSwitch,
  type SuperAdminPageRow,
} from '../../services/superAdminClient';
import { MetaChannelReadinessPanel } from '../../components/social/MetaChannelReadinessPanel';

export function SuperAdminPagesPage() {
  const { user, language, showToast } = useApp();
  const { canOperate } = useSuperAdminIdentity();
  const bn = language === 'bn';

  const [pages, setPages] = useState<SuperAdminPageRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');

  const [targetPage, setTargetPage] = useState<SuperAdminPageRow | null>(null);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetchSuperAdminPages(user);
      setPages(res.pages);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'পেজ তালিকা লোড করা যায়নি।');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleConfirmToggle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !targetPage) return;
    if (reason.trim().length < 4) {
      showToast(bn ? 'জরুরি কিল-সুইচের কারণ লিখুন।' : 'Enter a reason (min 4 chars).', 'warning');
      return;
    }
    const nextDisabled = !targetPage.aiDisabledByAdmin;
    setSubmitting(true);
    try {
      await togglePageAIKillSwitch(user, targetPage.pageId, nextDisabled, reason.trim());
      showToast(
        nextDisabled
          ? bn ? 'এই পেজের AI জরুরিভাবে বন্ধ করা হয়েছে।' : 'Page AI emergency-disabled.'
          : bn ? 'এই পেজের AI আবার চালু হয়েছে।' : 'Page AI re-enabled.'
      );
      setTargetPage(null);
      setReason('');
      await load();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'পরিবর্তন ব্যর্থ হয়েছে।', 'warning');
    } finally {
      setSubmitting(false);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return pages;
    return pages.filter(
      (p) =>
        p.pageName.toLowerCase().includes(q) ||
        p.pageId.toLowerCase().includes(q) ||
        p.businessName.toLowerCase().includes(q) ||
        p.ownerEmail.toLowerCase().includes(q)
    );
  }, [pages, search]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-zinc-100">
            {bn ? 'সংযুক্ত Facebook পেজসমূহ' : 'Connected Facebook Pages'}
          </h1>
          <p className="text-sm text-gray-500 dark:text-zinc-400 mt-1 flex items-center gap-1.5">
            <ShieldCheck size={14} className="text-emerald-600" />
            <span>
              {bn
                ? 'নিরাপত্তার স্বার্থে কোনো Page Access Token এখানে কখনো দেখানো বা পাঠানো হয় না।'
                : 'Metadata-only view. Page Access Tokens are never returned or displayed.'}
            </span>
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-gray-50 dark:hover:bg-zinc-800 text-sm font-medium text-gray-700 dark:text-zinc-200"
        >
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          <span>{bn ? 'রিফ্রেশ' : 'Refresh'}</span>
        </button>
      </div>

      <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-4">
        <div className="relative max-w-md">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={bn ? 'পেজের নাম, Page ID বা ক্লায়েন্ট...' : 'Search page name, ID, or client...'}
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm outline-none focus:border-[#D9571A]"
          />
        </div>
      </div>

      {error && (
        <div className="bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 rounded-2xl px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 overflow-x-auto">
        <table className="w-full text-sm text-left min-w-[820px]">
          <thead className="bg-gray-50 dark:bg-zinc-800/70 border-b border-gray-200/80 dark:border-zinc-800 text-xs text-gray-500 dark:text-zinc-400 uppercase">
            <tr>
              <th className="px-4 py-3">{bn ? 'পেজ' : 'Page'}</th>
              <th className="px-4 py-3">{bn ? 'ক্লায়েন্ট' : 'Tenant'}</th>
              <th className="px-4 py-3">{bn ? 'কানেকশন' : 'Connection'}</th>
              <th className="px-4 py-3">{bn ? 'টোকেন যাচাই' : 'Last Validation'}</th>
              <th className="px-4 py-3">{bn ? 'AI স্ট্যাটাস' : 'AI Status'}</th>
              <th className="px-4 py-3 text-right">{bn ? 'জরুরি কিল-সুইচ' : 'Kill-Switch'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-zinc-800">
            {loading ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-gray-400">
                  {bn ? 'লোড হচ্ছে...' : 'Loading...'}
                </td>
              </tr>
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-gray-400">
                  {bn ? 'কোনো Facebook পেজ এখনো সংযুক্ত হয়নি।' : 'No Facebook Pages connected yet.'}
                </td>
              </tr>
            ) : (
              filtered.map((p) => (
                <tr key={`${p.tenantId}:${p.pageId}`} className="hover:bg-gray-50/70">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                        <Facebook size={16} />
                      </div>
                      <div>
                        <div className="font-semibold text-gray-900">{p.pageName}</div>
                        <div className="text-xs text-gray-500">{p.pageId}</div>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-gray-800">{p.businessName}</div>
                    <div className="text-xs text-gray-500">{p.ownerEmail}</div>
                  </td>
                  <td className="px-4 py-3 text-xs font-medium text-gray-700">{p.connectionStatus}</td>
                  <td className="px-4 py-3 text-xs text-gray-500 tabular-nums">
                    {p.lastTokenValidationAt ? p.lastTokenValidationAt.slice(0, 16).replace('T', ' ') : '—'}
                  </td>
                  <td className="px-4 py-3">
                    {p.aiDisabledByAdmin ? (
                      <span className="text-xs font-semibold px-2 py-1 rounded bg-rose-50 text-rose-700">
                        {bn ? 'অ্যাডমিন বন্ধ করেছে' : 'Admin Disabled'}
                      </span>
                    ) : p.aiAgentEnabled ? (
                      <span className="text-xs font-semibold px-2 py-1 rounded bg-emerald-50 text-emerald-700">
                        {bn ? 'চালু' : 'Enabled'}
                      </span>
                    ) : (
                      <span className="text-xs font-semibold px-2 py-1 rounded bg-gray-100 text-gray-600">
                        {bn ? 'বন্ধ' : 'Paused'}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {canOperate ? (
                      <button
                        type="button"
                        onClick={() => {
                          setTargetPage(p);
                          setReason('');
                        }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                          p.aiDisabledByAdmin
                            ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                            : 'bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                        }`}
                      >
                        <Power size={13} />
                        <span>
                          {p.aiDisabledByAdmin
                            ? bn ? 'পুনরায় চালু' : 'Re-enable AI'
                            : bn ? 'জরুরি বন্ধ' : 'Disable AI'}
                        </span>
                      </button>
                    ) : (
                      <span className="text-xs text-gray-400">Read-only</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {targetPage && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmToggle}
            className="bg-white rounded-2xl border border-gray-200 shadow-xl w-full max-w-md p-6 space-y-4"
          >
            <h2 className="text-base font-bold text-gray-900">
              {targetPage.aiDisabledByAdmin
                ? bn ? 'পেজ AI পুনরায় চালু করবেন?' : 'Re-enable Page AI?'
                : bn ? 'জরুরিভাবে পেজ AI বন্ধ করবেন?' : 'Emergency Disable Page AI?'}
            </h2>
            <p className="text-xs text-gray-600">
              {targetPage.pageName} ({targetPage.pageId})
            </p>
            <input
              type="text"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={bn ? 'বাধ্যতামূলক কারণ লিখুন...' : 'Mandatory reason for audit log...'}
              className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setTargetPage(null)}
                className="px-4 py-2 rounded-xl border border-gray-200 text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                {bn ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] disabled:opacity-60 text-white text-sm font-semibold"
              >
                {submitting ? (bn ? 'অপেক্ষা...' : 'Saving...') : bn ? 'নিশ্চিত করুন' : 'Confirm'}
              </button>
            </div>
          </form>
        </div>
      )}

      <MetaChannelReadinessPanel />
    </div>
  );
}
