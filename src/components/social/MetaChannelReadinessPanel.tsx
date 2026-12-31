import React, { useEffect, useState } from 'react';
import { CheckCircle2, Info, ShieldAlert } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  fetchMetaChannelsStatus,
  type ChannelIntegrationReadiness,
} from '../../services/salesCrmClient';

export function MetaChannelReadinessPanel() {
  const { user, language } = useApp();
  const bn = language === 'bn';
  const [messenger, setMessenger] = useState<ChannelIntegrationReadiness | null>(null);
  const [instagram, setInstagram] = useState<ChannelIntegrationReadiness | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!user) return;
    let active = true;
    setLoading(true);
    fetchMetaChannelsStatus(user)
      .then((res) => {
        if (!active) return;
        setMessenger(res.messenger);
        setInstagram(res.instagram);
      })
      .catch(() => {
        // Keep silent if unavailable in offline preview
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user]);

  if (!user || (loading && !messenger && !instagram)) return null;

  const cards = [
    { title: 'Facebook Messenger (Official Graph API)', data: messenger },
    { title: 'Instagram Business Messaging (Official Graph API)', data: instagram },
  ].filter((c): c is { title: string; data: ChannelIntegrationReadiness } => Boolean(c.data));

  if (cards.length === 0) return null;

  return (
    <section className="bg-white dark:bg-[#171A21] rounded-2xl border border-gray-200/80 dark:border-gray-800 p-5 space-y-4">
      <div>
        <h2 className="text-base font-bold text-gray-900 dark:text-gray-100">
          {bn
            ? 'অফিসিয়াল Meta OAuth ও Webhook প্রস্তুতি'
            : 'Official Meta OAuth & Webhook Readiness'}
        </h2>
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
          {bn
            ? 'OAuth ও Webhook যাচাই সম্পন্ন না হওয়া পর্যন্ত কোনো চ্যানেলকে "Connected" হিসেবে দেখানো হয় না।'
            : 'No platform is marked connected until official Meta OAuth and webhook verification succeed.'}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {cards.map(({ title, data }) => (
          <div
            key={data.platform}
            className="rounded-xl border border-gray-200/80 dark:border-gray-800 p-4 space-y-2.5 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold text-gray-900 dark:text-gray-100">{title}</div>
              <span
                className={`inline-flex items-center gap-1 font-semibold ${
                  data.status === 'connected'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : data.status === 'ready_for_oauth'
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-gray-500 dark:text-gray-400'
                }`}
              >
                {data.status === 'connected' ? (
                  <CheckCircle2 size={13} />
                ) : (
                  <ShieldAlert size={13} />
                )}
                {data.status === 'connected'
                  ? 'Connected'
                  : data.status === 'ready_for_oauth'
                    ? 'Ready for OAuth'
                    : 'Setup Required'}
              </span>
            </div>

            <div className="text-gray-600 dark:text-gray-300 space-y-1">
              <div>Graph API: <span className="font-mono">{data.graphApiVersion}</span></div>
              <div>Webhook path: <span className="font-mono">{data.webhookPath}</span></div>
              <div>
                Permissions:{' '}
                <span className="font-mono text-[11px]">
                  {data.requiredPermissions.join(', ')}
                </span>
              </div>
              {data.missingEnvVars.length > 0 && (
                <div className="text-amber-700 dark:text-amber-400">
                  Missing server env vars:{' '}
                  <span className="font-mono">{data.missingEnvVars.join(', ')}</span>
                </div>
              )}
            </div>

            <div className="pt-1.5 border-t border-gray-100 dark:border-gray-800 space-y-1 text-[11px] text-gray-500 dark:text-gray-400">
              {data.appReviewRequirements.map((reqText, i) => (
                <div key={i} className="flex items-start gap-1.5">
                  <Info size={12} className="shrink-0 mt-0.5 text-gray-400" />
                  <span>{reqText}</span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
