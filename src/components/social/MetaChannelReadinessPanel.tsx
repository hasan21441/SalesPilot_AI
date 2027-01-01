import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Info, RefreshCw, ShieldAlert, XCircle } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  fetchMetaChannelsStatus,
  type ChannelIntegrationReadiness,
  type ChannelMandatoryChecks,
} from '../../services/salesCrmClient';

const CHECK_ITEMS: Array<{
  key: keyof ChannelMandatoryChecks;
  labelEn: string;
  labelBn: string;
}> = [
  {
    key: 'oauthAuthorized',
    labelEn: 'OAuth Authorized',
    labelBn: 'OAuth অনুমোদিত',
  },
  {
    key: 'tokenValid',
    labelEn: 'Token Valid',
    labelBn: 'টোকেন বৈধ',
  },
  {
    key: 'webhookVerified',
    labelEn: 'Webhook Verified',
    labelBn: 'Webhook যাচাইকৃত',
  },
  {
    key: 'webhookSubscribed',
    labelEn: 'Webhook Subscribed',
    labelBn: 'Webhook সাবস্ক্রাইবড',
  },
  {
    key: 'messagingPermissionAvailable',
    labelEn: 'Messaging Permission Available',
    labelBn: 'Messaging পারমিশন সক্রিয়',
  },
  {
    key: 'salesAgentActive',
    labelEn: 'Sales Agent Active',
    labelBn: 'Sales Agent সক্রিয়',
  },
];

function getStatusBadge(
  status: ChannelIntegrationReadiness['status'],
  bn: boolean
): { label: string; cls: string; icon: 'ok' | 'warn' } {
  if (status === 'connected') {
    return {
      label: bn ? 'Connected' : 'Connected',
      cls: 'text-emerald-700 dark:text-emerald-400',
      icon: 'ok',
    };
  }
  if (status === 'action_required') {
    return {
      label: bn ? 'Action Required' : 'Action Required',
      cls: 'text-rose-700 dark:text-rose-400',
      icon: 'warn',
    };
  }
  if (status === 'ready_for_oauth') {
    return {
      label: bn ? 'Ready for OAuth' : 'Ready for OAuth',
      cls: 'text-amber-700 dark:text-amber-400',
      icon: 'warn',
    };
  }
  return {
    label: bn ? 'Setup Required' : 'Setup Required',
    cls: 'text-gray-500 dark:text-gray-400',
    icon: 'warn',
  };
}

export function MetaChannelReadinessPanel({ refreshTrigger }: { refreshTrigger?: number }) {
  const { user, language } = useApp();
  const bn = language === 'bn';
  const [messenger, setMessenger] = useState<ChannelIntegrationReadiness | null>(null);
  const [instagram, setInstagram] = useState<ChannelIntegrationReadiness | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');

  const loadStatus = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setLoadError('');
    try {
      const res = await fetchMetaChannelsStatus(user);
      setMessenger(res.messenger);
      setInstagram(res.instagram);
    } catch (err) {
      setLoadError(
        err instanceof Error
          ? err.message
          : bn
            ? 'চ্যানেল স্ট্যাটাস যাচাই করা যায়নি।'
            : 'Failed to verify channel status.'
      );
    } finally {
      setLoading(false);
    }
  }, [user, bn]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus, refreshTrigger]);

  if (!user || (loading && !messenger && !instagram)) return null;

  const cards = [
    { title: 'Facebook Messenger (Official Graph API)', data: messenger },
    { title: 'Instagram Business Messaging (Official Graph API)', data: instagram },
  ].filter((c): c is { title: string; data: ChannelIntegrationReadiness } => Boolean(c.data));

  if (cards.length === 0 && !loadError) return null;

  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  return (
    <section className="bg-white dark:bg-[#171A21] rounded-2xl border border-gray-200/80 dark:border-gray-800 p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-gray-900 dark:text-gray-100">
            {bn
              ? 'অফিসিয়াল Meta OAuth ও Webhook প্রস্তুতি'
              : 'Official Meta OAuth & Webhook Readiness'}
          </h2>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
            {bn
              ? 'নিচের ৬টি শর্ত বাস্তবে যাচাই ও পাস না হওয়া পর্যন্ত কোনো চ্যানেলকে "Connected" হিসেবে দেখানো হয় না।'
              : 'A channel is marked Connected only when all 6 live verification checks pass.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadStatus()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-xs font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 disabled:opacity-60 self-start sm:self-center shrink-0"
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          {bn ? 'পুনরায় যাচাই করুন' : 'Re-check status'}
        </button>
      </div>

      {loadError && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
          {loadError}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {cards.map(({ title, data }) => {
          const badge = getStatusBadge(data.status, bn);
          const checks = data.checks;
          const passedCount = checks
            ? CHECK_ITEMS.filter((item) => Boolean(checks[item.key])).length
            : 0;
          const webhookUrl =
            origin && data.webhookPath ? `${origin}${data.webhookPath}` : data.webhookPath;

          return (
            <div
              key={data.platform}
              className="rounded-xl border border-gray-200/80 dark:border-gray-800 p-4 space-y-3 text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-gray-900 dark:text-gray-100">{title}</div>
                  {checks && (
                    <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 tabular-nums">
                      {bn
                        ? `যাচাই পাস: ${passedCount}/৬`
                        : `Checks passed: ${passedCount}/6`}
                      {typeof data.connectedAccountsCount === 'number' && data.connectedAccountsCount > 0
                        ? bn
                          ? ` · সংযুক্ত অ্যাকাউন্ট: ${data.connectedAccountsCount}`
                          : ` · Linked accounts: ${data.connectedAccountsCount}`
                        : ''}
                    </div>
                  )}
                </div>
                <span
                  className={`inline-flex items-center gap-1 font-semibold whitespace-nowrap shrink-0 ${badge.cls}`}
                >
                  {badge.icon === 'ok' ? <CheckCircle2 size={13} /> : <ShieldAlert size={13} />}
                  {badge.label}
                </span>
              </div>

              {checks && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 rounded-lg bg-gray-50 dark:bg-[#11141B] border border-gray-100 dark:border-gray-800 p-2.5">
                  {CHECK_ITEMS.map((item) => {
                    const passed = Boolean(checks[item.key]);
                    return (
                      <div key={item.key} className="flex items-center gap-1.5 text-[11px]">
                        {passed ? (
                          <CheckCircle2 size={13} className="text-emerald-600 shrink-0" />
                        ) : (
                          <XCircle size={13} className="text-gray-400 shrink-0" />
                        )}
                        <span
                          className={
                            passed
                              ? 'font-medium text-gray-900 dark:text-gray-100'
                              : 'text-gray-500 dark:text-gray-400'
                          }
                        >
                          {bn ? item.labelBn : item.labelEn}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="text-gray-600 dark:text-gray-300 space-y-1">
                <div>
                  Graph API: <span className="font-mono">{data.graphApiVersion}</span>
                </div>
                <div className="break-all">
                  OAuth Callback:{' '}
                  <span className="font-mono text-[11px]">{data.redirectUri}</span>
                </div>
                <div className="break-all">
                  Webhook URL: <span className="font-mono text-[11px]">{webhookUrl}</span>
                </div>
                <div>
                  Permissions:{' '}
                  <span className="font-mono text-[11px]">
                    {data.requiredPermissions.join(', ')}
                  </span>
                </div>
                {data.missingEnvVars.length > 0 && (
                  <div className="text-amber-700 dark:text-amber-400">
                    {bn ? 'অনুপস্থিত সার্ভার env vars:' : 'Missing server env vars:'}{' '}
                    <span className="font-mono">{data.missingEnvVars.join(', ')}</span>
                  </div>
                )}
              </div>

              {Array.isArray(data.blockers) && data.blockers.length > 0 && (
                <div className="rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-900/50 p-2.5 space-y-1 text-[11px] text-amber-900 dark:text-amber-200">
                  <div className="font-semibold">
                    {bn ? 'পরবর্তী প্রয়োজনীয় ধাপ:' : 'Next steps required:'}
                  </div>
                  {data.blockers.map((item, i) => (
                    <div key={i} className="flex items-start gap-1.5 leading-relaxed">
                      <ShieldAlert size={12} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                      <span>{item}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="pt-1.5 border-t border-gray-100 dark:border-gray-800 space-y-1 text-[11px] text-gray-500 dark:text-gray-400">
                {data.appReviewRequirements.map((reqText, i) => (
                  <div key={i} className="flex items-start gap-1.5">
                    <Info size={12} className="shrink-0 mt-0.5 text-gray-400" />
                    <span>{reqText}</span>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
