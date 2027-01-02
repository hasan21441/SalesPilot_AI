import React, { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, RefreshCw, Search, ShieldCheck } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  fetchSuperAdminAuditLogs,
  type AuditLogEntry,
} from '../../services/superAdminClient';

export function SuperAdminAuditLogsPage() {
  const { user, language } = useApp();
  const bn = language === 'bn';

  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [source, setSource] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [targetType, setTargetType] = useState('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetchSuperAdminAuditLogs(user, {
        targetType,
        search: search.trim() || undefined,
      });
      setLogs(res.logs);
      setSource(res.source);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'অডিট লগ লোড করা যায়নি।');
    } finally {
      setLoading(false);
    }
  }, [user, targetType, search]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-zinc-100">
            {bn ? 'অপরিবর্তনীয় অডিট লগ' : 'Immutable Audit Logs'}
          </h1>
          <p className="text-sm text-gray-500 dark:text-zinc-400 mt-1 flex items-center gap-1.5">
            <ShieldCheck size={14} className="text-emerald-600" />
            <span>
              {bn
                ? 'সকল প্রশাসনিক কার্যক্রম সার্ভারে স্বয়ংক্রিয়ভাবে গোপন তথ্য মুছে সংরক্ষিত হয়।'
                : 'Server-generated immutable trail for all admin operations.'}
              {source ? ` (${source})` : ''}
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

      <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-4 flex flex-wrap gap-3 items-center">
        <div className="relative flex-1 min-w-[220px]">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={bn ? 'অ্যাকশন, অ্যাডমিন ইমেইল বা কারণ খুঁজুন...' : 'Search action, admin email, or reason...'}
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm outline-none focus:border-[#D9571A]"
          />
        </div>
        <select
          value={targetType}
          onChange={(e) => setTargetType(e.target.value)}
          className="px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 text-sm bg-white dark:bg-zinc-950 outline-none focus:border-[#D9571A]"
        >
          <option value="all">{bn ? 'সব টার্গেট' : 'All Targets'}</option>
          <option value="admin">admin</option>
          <option value="client">client</option>
          <option value="tenant">tenant</option>
          <option value="credit">credit</option>
          <option value="payment">payment</option>
          <option value="subscription">subscription</option>
          <option value="billing">billing</option>
          <option value="page">page</option>
          <option value="package">package</option>
          <option value="setting">setting</option>
          <option value="support">support</option>
        </select>
      </div>

      {error && (
        <div className="bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 rounded-2xl px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 divide-y divide-gray-100 dark:divide-zinc-800">
        {loading ? (
          <div className="p-10 text-center text-sm text-gray-400">
            {bn ? 'অডিট লগ লোড হচ্ছে...' : 'Loading audit logs...'}
          </div>
        ) : logs.length === 0 ? (
          <div className="p-10 text-center text-sm text-gray-400">
            {bn ? 'কোনো অডিট লগ এখনো রেকর্ড হয়নি।' : 'No audit logs recorded yet.'}
          </div>
        ) : (
          logs.map((log) => {
            const expanded = expandedId === log.logId;
            return (
              <div key={log.logId} className="p-4 hover:bg-gray-50/60 dark:hover:bg-zinc-800/40">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-mono font-bold text-[#D9571A] bg-[#FFF1EB] dark:bg-[#D9571A]/20 px-2 py-0.5 rounded">
                        {log.action}
                      </span>
                      <span className="text-xs font-medium text-gray-500 dark:text-zinc-400">
                        {log.targetType}: <span className="font-mono text-gray-700 dark:text-zinc-300">{log.targetId}</span>
                      </span>
                    </div>
                    <p className="text-sm text-gray-800 dark:text-zinc-200">{log.reason}</p>
                    <p className="text-[11px] text-gray-400 tabular-nums">
                      {log.adminEmail} · {log.timestamp ? log.timestamp.slice(0, 19).replace('T', ' ') : '—'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setExpandedId(expanded ? null : log.logId)}
                    className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 dark:hover:bg-zinc-800 shrink-0"
                    aria-label="Toggle details"
                  >
                    {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                  </button>
                </div>

                {expanded && (
                  <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
                    <div className="bg-gray-50 dark:bg-zinc-800/70 rounded-xl p-3 border border-gray-200/70 dark:border-zinc-700">
                      <div className="font-semibold text-gray-600 dark:text-zinc-300 mb-1">Previous Value</div>
                      <pre className="whitespace-pre-wrap break-all font-mono text-gray-700 dark:text-zinc-300">
                        {log.previousValue ? JSON.stringify(log.previousValue, null, 2) : '—'}
                      </pre>
                    </div>
                    <div className="bg-gray-50 dark:bg-zinc-800/70 rounded-xl p-3 border border-gray-200/70 dark:border-zinc-700">
                      <div className="font-semibold text-gray-600 dark:text-zinc-300 mb-1">New Value</div>
                      <pre className="whitespace-pre-wrap break-all font-mono text-gray-700 dark:text-zinc-300">
                        {log.newValue ? JSON.stringify(log.newValue, null, 2) : '—'}
                      </pre>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
