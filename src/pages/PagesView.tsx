import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  KeyRound,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlink,
  X,
  XCircle,
} from 'lucide-react';
import { ChannelGlyph } from '../components/ChannelGlyph';
import { ToggleSwitch } from '../components/ToggleSwitch';
import { AppLink } from '../components/AppLink';
import { MetaChannelReadinessPanel } from '../components/social/MetaChannelReadinessPanel';
import { FacebookPageCard } from '../components/social/FacebookPageCard';
import { PageAISettingsModal } from '../components/social/PageAISettingsModal';
import { useApp } from '../context/AppContext';
import { useAuth } from '../hooks/useAuth';
import {
  connectSelectedInstagramAccounts,
  connectSelectedMetaPages,
  disconnectInstagramAccount,
  disconnectMetaPage,
  fetchAvailableInstagramAccounts,
  fetchAvailableMetaPages,
  fetchInstagramAccountsStatus,
  fetchInstagramWebhookStatus,
  fetchMetaPageWebhookStatus,
  fetchMetaPagesStatusFromServer,
  listConnectedFacebookPagesFromFirestore,
  startInstagramOAuthFlow,
  startMetaOAuthFlow,
  subscribeConnectedFacebookPages,
  subscribeInstagramWebhook,
  subscribeMetaPageWebhook,
  toggleInstagramAI,
  toggleMetaPageAI,
  validateInstagramToken,
  validateMetaPageToken,
} from '../services/metaService';
import {
  subscribeLivePageConversationStats,
  type LivePageConversationStats,
} from '../services/messengerClient';
import type {
  ConnectedFacebookPage,
  ConnectedInstagramAccount,
  FacebookConnectionStatus,
  InstagramAvailableAccount,
  InstagramAvailableAccountsResponse,
  InstagramWebhookStatus,
  MetaAvailablePage,
  MetaAvailablePagesResponse,
  MetaConfigStatus,
  PageWebhookStatus,
} from '../types/meta';

type PageFilterKey = 'all' | 'connected' | 'attention' | 'disconnected';

const STATUS_DISPLAY: Record<
  FacebookConnectionStatus,
  { labelBn: string; labelEn: string; textCls: string; kind: 'ok' | 'warn' | 'off' }
> = {
  Connected: {
    labelBn: 'সংযুক্ত',
    labelEn: 'Connected',
    textCls: 'text-emerald-700 dark:text-emerald-400',
    kind: 'ok',
  },
  'Token Expired': {
    labelBn: 'টোকেনের মেয়াদ শেষ',
    labelEn: 'Token Expired',
    textCls: 'text-rose-700 dark:text-rose-400',
    kind: 'warn',
  },
  'Reauthorization Required': {
    labelBn: 'পুনঃঅনুমোদন প্রয়োজন',
    labelEn: 'Verification Failed',
    textCls: 'text-amber-700 dark:text-amber-400',
    kind: 'warn',
  },
  'Permission Missing': {
    labelBn: 'পারমিশন অনুপস্থিত',
    labelEn: 'Permission Missing',
    textCls: 'text-amber-700 dark:text-amber-400',
    kind: 'warn',
  },
  Disconnected: {
    labelBn: 'বিচ্ছিন্ন',
    labelEn: 'Not Connected',
    textCls: 'text-gray-500 dark:text-gray-400',
    kind: 'off',
  },
};

function FacebookIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M22 12.06C22 6.504 17.523 2 12 2S2 6.504 2 12.06c0 5.022 3.657 9.184 8.438 9.94v-7.03H7.898v-2.91h2.54V9.845c0-2.522 1.492-3.915 3.777-3.915 1.094 0 2.238.197 2.238.197v2.476h-1.26c-1.243 0-1.63.775-1.63 1.57v1.887h2.773l-.443 2.91h-2.33V22C18.343 21.244 22 17.082 22 12.06Z" />
    </svg>
  );
}

function CandidateAvatar({
  src,
  alt,
  channel,
}: {
  src: string;
  alt: string;
  channel: 'facebook' | 'instagram';
}) {
  const [failed, setFailed] = useState(false);
  if (src && !failed) {
    return (
      <img
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-11 h-11 rounded-xl object-cover border border-gray-200 dark:border-gray-700 shrink-0 bg-gray-100"
      />
    );
  }
  return channel === 'facebook' ? (
    <div className="w-11 h-11 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-[#1877F2] flex items-center justify-center shrink-0">
      <FacebookIcon className="w-5 h-5" />
    </div>
  ) : (
    <ChannelGlyph channel="instagram" size="md" />
  );
}

function formatDateBn(iso: string, bn: boolean): string {
  if (!iso || iso === 'unknown') return bn ? 'অজানা' : 'Unknown';
  if (iso === 'never_reported') return bn ? 'Meta মেয়াদ দেয়নি' : 'Not reported';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleDateString(bn ? 'bn-BD' : 'en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function formatSyncTime(iso: string, bn: boolean): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString(bn ? 'bn-BD' : 'en-US', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function isTrustedOAuthOrigin(origin: string): boolean {
  return origin === window.location.origin;
}

function mergePagesByFreshness(
  current: ConnectedFacebookPage[],
  incoming: ConnectedFacebookPage[]
): ConnectedFacebookPage[] {
  const map = new Map<string, ConnectedFacebookPage>();
  for (const p of current) map.set(p.pageId, p);
  for (const p of incoming) {
    const prev = map.get(p.pageId);
    if (!prev || !prev.updatedAt || (p.updatedAt && p.updatedAt >= prev.updatedAt)) {
      map.set(p.pageId, p);
    }
  }
  return Array.from(map.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function PagesView() {
  const { channels, products, orders, language, refreshFacebookPages, showToast } = useApp();
  const bn = language === 'bn';
  const { currentUser, isEmailVerified, tenantId } = useAuth();

  const [loading, setLoading] = useState(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [metaConfig, setMetaConfig] = useState<MetaConfigStatus | null>(null);
  const [connectedPages, setConnectedPages] = useState<ConnectedFacebookPage[]>([]);
  const [lastSyncedAt, setLastSyncedAt] = useState<string>('');
  const [realtimeLive, setRealtimeLive] = useState(false);

  // Search & filter state
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<PageFilterKey>('all');

  // OAuth popup & selection state
  const [connectingOAuth, setConnectingOAuth] = useState(false);
  const [pendingSelection, setPendingSelection] = useState<MetaAvailablePagesResponse | null>(null);
  const [selectedPageIds, setSelectedPageIds] = useState<string[]>([]);
  const [submittingSelection, setSubmittingSelection] = useState(false);

  // Action states
  const [validatingPageId, setValidatingPageId] = useState<string | null>(null);
  const [togglingAiPageId, setTogglingAiPageId] = useState<string | null>(null);
  const [subscribingWebhookPageId, setSubscribingWebhookPageId] = useState<string | null>(null);
  const [disconnectTarget, setDisconnectTarget] = useState<ConnectedFacebookPage | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [channelInfoModal, setChannelInfoModal] = useState<'whatsapp' | null>(null);
  const [pageStatsMap, setPageStatsMap] = useState<Record<string, LivePageConversationStats>>({});
  const [webhookStatusMap, setWebhookStatusMap] = useState<Record<string, PageWebhookStatus>>({});
  const [readinessRefreshKey, setReadinessRefreshKey] = useState(0);

  // Instagram Business Messaging state
  const [connectedInstagram, setConnectedInstagram] = useState<ConnectedInstagramAccount[]>([]);
  const [connectingIgOAuth, setConnectingIgOAuth] = useState(false);
  const [pendingIgSelection, setPendingIgSelection] =
    useState<InstagramAvailableAccountsResponse | null>(null);
  const [selectedIgIds, setSelectedIgIds] = useState<string[]>([]);
  const [submittingIgSelection, setSubmittingIgSelection] = useState(false);
  const [validatingIgId, setValidatingIgId] = useState<string | null>(null);
  const [togglingAiIgId, setTogglingAiIgId] = useState<string | null>(null);
  const [subscribingWebhookIgId, setSubscribingWebhookIgId] = useState<string | null>(null);
  const [igWebhookStatusMap, setIgWebhookStatusMap] = useState<
    Record<string, InstagramWebhookStatus>
  >({});
  const [disconnectIgTarget, setDisconnectIgTarget] =
    useState<ConnectedInstagramAccount | null>(null);
  const [disconnectingIg, setDisconnectingIg] = useState(false);

  // Per-page AI settings modal
  const [settingsTarget, setSettingsTarget] = useState<ConnectedFacebookPage | null>(null);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const refreshWebhookStatusesForPages = useCallback(
    async (pages: ConnectedFacebookPage[]) => {
      if (!currentUser) return;
      const activePages = pages.filter((p) => p.connectionStatus !== 'Disconnected');
      if (activePages.length === 0) {
        setWebhookStatusMap({});
        return;
      }
      const entries = await Promise.all(
        activePages.map(async (p) => {
          const ws = await fetchMetaPageWebhookStatus(currentUser, p.pageId);
          return [p.pageId, ws] as const;
        })
      );
      setWebhookStatusMap((prev) => {
        const next = { ...prev };
        for (const [pid, ws] of entries) next[pid] = ws;
        return next;
      });
    },
    [currentUser]
  );

  const loadConnectedData = useCallback(async () => {
    if (!currentUser) {
      setConnectedPages([]);
      setConnectedInstagram([]);
      setMetaConfig(null);
      setPendingSelection(null);
      setPendingIgSelection(null);
      setPageStatsMap({});
      setWebhookStatusMap({});
      setIgWebhookStatusMap({});
      setLastSyncedAt('');
      setLoading(false);
      return;
    }

    setLoading(true);
    setErrorBanner(null);
    try {
      const [serverStatus, available, igStatus, igAvailable] = await Promise.all([
        fetchMetaPagesStatusFromServer(currentUser),
        fetchAvailableMetaPages(currentUser).catch(() => null),
        fetchInstagramAccountsStatus(currentUser).catch(() => null),
        fetchAvailableInstagramAccounts(currentUser).catch(() => null),
      ]);

      setMetaConfig(serverStatus.config);
      setLastSyncedAt(serverStatus.syncedAt || new Date().toISOString());

      let mergedPages = serverStatus.pages;
      if (tenantId) {
        try {
          const fsPages = await listConnectedFacebookPagesFromFirestore(tenantId);
          mergedPages = mergePagesByFreshness(fsPages, serverStatus.pages);
        } catch {
          // Use verified server response if Firestore direct query fails momentarily
        }
      }

      setConnectedPages(mergedPages);
      void refreshWebhookStatusesForPages(mergedPages);

      if (available?.hasPendingSelection) {
        setPendingSelection(available);
        setSelectedPageIds(
          available.pages
            .filter((p) => p.hasRequiredTasks && !p.connectedByOtherTenant && !p.alreadyConnectedByMe)
            .map((p) => p.pageId)
        );
      } else {
        setPendingSelection(null);
      }

      const igAccounts = igStatus?.accounts || [];
      setConnectedInstagram(igAccounts);
      const activeIg = igAccounts.filter((a) => a.connectionStatus !== 'Disconnected');
      if (activeIg.length > 0) {
        void Promise.all(
          activeIg.map(async (a) => {
            const ws = await fetchInstagramWebhookStatus(currentUser, a.igUserId);
            return [a.igUserId, ws] as const;
          })
        ).then((entries) => {
          const next: Record<string, InstagramWebhookStatus> = {};
          for (const [id, ws] of entries) next[id] = ws;
          setIgWebhookStatusMap(next);
        });
      } else {
        setIgWebhookStatusMap({});
      }

      if (igAvailable?.hasPendingSelection) {
        setPendingIgSelection(igAvailable);
        setSelectedIgIds(
          igAvailable.accounts
            .filter((a) => !a.connectedByOtherTenant && !a.alreadyConnectedByMe)
            .map((a) => a.igUserId)
        );
      } else {
        setPendingIgSelection(null);
      }
      setReadinessRefreshKey((k) => k + 1);
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : bn
          ? 'Facebook পেজের তথ্য লোড করা যায়নি। আবার চেষ্টা করুন।'
          : 'Failed to load Facebook Pages. Please try again.'
      );
    } finally {
      setLoading(false);
    }
  }, [currentUser, tenantId, refreshWebhookStatusesForPages, bn]);

  useEffect(() => {
    void loadConnectedData();
  }, [loadConnectedData]);

  // Real-time Firestore sync for connected Facebook Pages + conversation stats
  useEffect(() => {
    if (!currentUser || !tenantId) {
      setRealtimeLive(false);
      return;
    }

    const unsubPages = subscribeConnectedFacebookPages(
      tenantId,
      (pages, syncedAt) => {
        setRealtimeLive(true);
        setLastSyncedAt(syncedAt);
        setConnectedPages((prev) => mergePagesByFreshness(prev, pages));
      },
      () => {
        setRealtimeLive(false);
      }
    );

    const unsubStats = subscribeLivePageConversationStats(
      tenantId,
      (statsByPageId, syncedAt) => {
        setPageStatsMap(statsByPageId);
        setLastSyncedAt(syncedAt);
      },
      () => {
        // Leave last known stats intact on transient listener interruption
      }
    );

    return () => {
      unsubPages();
      unsubStats();
    };
  }, [currentUser, tenantId]);

  // Listen for same-origin OAuth popup callback messages
  useEffect(() => {
    const handleMessage = async (event: MessageEvent) => {
      if (!isTrustedOAuthOrigin(event.origin)) return;
      if (!popupRef.current || event.source !== popupRef.current) return;

      const data = event.data as { type?: string; error?: string } | undefined;
      if (data?.type === 'META_OAUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnectingOAuth(false);
        setErrorBanner(null);
        showToast(
          bn
            ? 'Facebook অ্যাকাউন্ট যাচাই সফল! এখন পেজ নির্বাচন করুন।'
            : 'Facebook account verified! Select your pages below.'
        );
        if (currentUser) {
          try {
            const available = await fetchAvailableMetaPages(currentUser);
            setPendingSelection(available);
            setSelectedPageIds(
              available.pages
                .filter((p) => p.hasRequiredTasks && !p.connectedByOtherTenant && !p.alreadyConnectedByMe)
                .map((p) => p.pageId)
            );
            if (available.pages.length === 0) {
              setErrorBanner(
                bn
                  ? 'এই Facebook অ্যাকাউন্টে কোনো পরিচালিত (Managed) পেজ পাওয়া যায়নি। পেজের Admin বা Messaging অ্যাক্সেস নিশ্চিত করুন।'
                  : 'No managed Facebook Pages were found for this account. Ensure you have Admin or Messaging access.'
              );
            }
          } catch (err) {
            setErrorBanner(
              err instanceof Error ? err.message : bn ? 'পেজ তালিকা লোড করা যায়নি।' : 'Failed to fetch available pages.'
            );
          }
        }
      } else if (data?.type === 'META_OAUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnectingOAuth(false);
        setErrorBanner(data.error || (bn ? 'Facebook সংযোগ সম্পন্ন করা যায়নি।' : 'Facebook connection failed.'));
      } else if (data?.type === 'INSTAGRAM_OAUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnectingIgOAuth(false);
        setErrorBanner(null);
        showToast(
          bn
            ? 'Instagram OAuth যাচাই সফল! এখন Business অ্যাকাউন্ট নির্বাচন করুন।'
            : 'Instagram OAuth verified! Select your Business account below.'
        );
        if (currentUser) {
          try {
            const available = await fetchAvailableInstagramAccounts(currentUser);
            setPendingIgSelection(available);
            setSelectedIgIds(
              available.accounts
                .filter((a) => !a.connectedByOtherTenant && !a.alreadyConnectedByMe)
                .map((a) => a.igUserId)
            );
            if (available.accounts.length === 0) {
              setErrorBanner(
                bn
                  ? 'এই Facebook অ্যাকাউন্টের সাথে যুক্ত কোনো Instagram Business/Creator Professional অ্যাকাউন্ট পাওয়া যায়নি।'
                  : 'No linked Instagram Business or Creator Professional accounts were found.'
              );
            }
          } catch (err) {
            setErrorBanner(
              err instanceof Error
                ? err.message
                : bn
                ? 'Instagram Business অ্যাকাউন্ট তালিকা লোড করা যায়নি।'
                : 'Could not load Instagram Business accounts.'
            );
          }
        }
      } else if (data?.type === 'INSTAGRAM_OAUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnectingIgOAuth(false);
        setErrorBanner(
          data.error || (bn ? 'Instagram Business সংযোগ সম্পন্ন করা যায়নি।' : 'Instagram Business connection failed.')
        );
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [currentUser, showToast, stopPolling, bn]);

  const handleStartOAuth = async () => {
    if (!currentUser) {
      setErrorBanner(
        bn
          ? 'Facebook Page সংযোগ করতে আগে আপনার অ্যাকাউন্টে লগইন করুন।'
          : 'Please sign in before connecting a Facebook Page.'
      );
      return;
    }
    if (!isEmailVerified) {
      setErrorBanner(
        bn
          ? 'Facebook Page সংযোগ করতে আগে উপরের ব্যানার থেকে আপনার ইমেইল ঠিকানা যাচাই করুন।'
          : 'Please verify your email address before connecting a Facebook Page.'
      );
      return;
    }

    setErrorBanner(null);
    setConnectingOAuth(true);
    try {
      const authorizeUrl = await startMetaOAuthFlow(currentUser);
      const popup = window.open(authorizeUrl, 'meta_oauth_popup', 'width=640,height=740');
      if (!popup) {
        setConnectingOAuth(false);
        setErrorBanner(
          bn
            ? 'ব্রাউজার পপআপ ব্লক করেছে। পপআপ অনুমতি দিয়ে আবার চেষ্টা করুন।'
            : 'Browser blocked the OAuth popup. Please allow popups and retry.'
        );
        return;
      }

      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnectingOAuth(false);
        try {
          const available = await fetchAvailableMetaPages(currentUser);
          if (available.hasPendingSelection && available.pages.length > 0) {
            setPendingSelection(available);
            setSelectedPageIds(
              available.pages
                .filter((p) => p.hasRequiredTasks && !p.connectedByOtherTenant && !p.alreadyConnectedByMe)
                .map((p) => p.pageId)
            );
          }
        } catch {
          // Ignore transient close check error
        }
      }, 600);
    } catch (err) {
      setConnectingOAuth(false);
      setErrorBanner(
        err instanceof Error ? err.message : bn ? 'Facebook OAuth শুরু করা যায়নি।' : 'Could not start Facebook OAuth.'
      );
    }
  };

  const toggleSelectPage = (page: MetaAvailablePage) => {
    if (!page.hasRequiredTasks || page.connectedByOtherTenant) return;
    setSelectedPageIds((prev) =>
      prev.includes(page.pageId) ? prev.filter((id) => id !== page.pageId) : [...prev, page.pageId]
    );
  };

  const handleConnectSelected = async () => {
    if (!currentUser) return;
    if (selectedPageIds.length === 0) {
      setErrorBanner(bn ? 'সংযোগ করতে অন্তত একটি Facebook Page নির্বাচন করুন।' : 'Select at least one Facebook Page.');
      return;
    }

    setSubmittingSelection(true);
    setErrorBanner(null);
    try {
      const result = await connectSelectedMetaPages(currentUser, selectedPageIds);
      if (result.connected.length > 0) {
        showToast(
          bn
            ? `${result.connected.length}টি Facebook Page সফলভাবে সংযুক্ত হয়েছে!`
            : `Connected ${result.connected.length} Facebook Page(s).`
        );
      }
      if (result.errors.length > 0) {
        setErrorBanner(result.errors.map((e) => e.error).join(' '));
      }
      setPendingSelection(null);
      setSelectedPageIds([]);
      await loadConnectedData();
      void refreshFacebookPages();
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : bn ? 'নির্বাচিত পেজ সংযোগ করা যায়নি।' : 'Failed to connect selected pages.'
      );
    } finally {
      setSubmittingSelection(false);
    }
  };

  const handleValidateToken = async (page: ConnectedFacebookPage) => {
    if (!currentUser) return;
    setValidatingPageId(page.pageId);
    setErrorBanner(null);
    try {
      const res = await validateMetaPageToken(currentUser, page.pageId);
      if (res.page) {
        setConnectedPages((prev) =>
          prev.map((p) => (p.pageId === page.pageId ? res.page! : p))
        );
        setLastSyncedAt(new Date().toISOString());
      }
      void refreshFacebookPages();
      setReadinessRefreshKey((k) => k + 1);
      showToast(
        res.message || (bn ? 'টোকেন যাচাই সম্পন্ন হয়েছে।' : 'Token verification complete.'),
        res.ok ? 'success' : 'warning'
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : bn ? 'টোকেন যাচাই করা যায়নি।' : 'Token verification failed.');
    } finally {
      setValidatingPageId(null);
    }
  };

  const handleConfirmDisconnect = async () => {
    if (!currentUser || !disconnectTarget) return;
    setDisconnecting(true);
    setErrorBanner(null);
    try {
      const res = await disconnectMetaPage(currentUser, disconnectTarget.pageId);
      if (res.page) {
        setConnectedPages((prev) =>
          prev.map((p) => (p.pageId === disconnectTarget.pageId ? res.page! : p))
        );
        setWebhookStatusMap((prev) => {
          const next = { ...prev };
          delete next[disconnectTarget.pageId];
          return next;
        });
        setLastSyncedAt(new Date().toISOString());
      }
      void refreshFacebookPages();
      setReadinessRefreshKey((k) => k + 1);
      const tone = res.webhookUnsubscribed ? 'info' : 'warning';
      showToast(res.message, tone);
      setDisconnectTarget(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : bn ? 'পেজ ডিসকানেক্ট করা যায়নি।' : 'Failed to disconnect page.');
    } finally {
      setDisconnecting(false);
    }
  };

  const handleTogglePageAI = async (page: ConnectedFacebookPage, nextEnabled: boolean) => {
    if (!currentUser || page.connectionStatus !== 'Connected') return;
    setTogglingAiPageId(page.pageId);
    setErrorBanner(null);
    try {
      const res = await toggleMetaPageAI(currentUser, page.pageId, nextEnabled);
      setConnectedPages((prev) =>
        prev.map((p) =>
          p.pageId === page.pageId ? { ...p, aiAgentEnabled: res.aiAgentEnabled } : p
        )
      );
      setLastSyncedAt(new Date().toISOString());
      void refreshFacebookPages();
      setReadinessRefreshKey((k) => k + 1);
      showToast(res.message, res.aiAgentEnabled ? 'success' : 'info');
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : bn
          ? 'AI অটো-রিপ্লাই স্ট্যাটাস পরিবর্তন করা যায়নি।'
          : 'Failed to update AI auto-reply status.'
      );
    } finally {
      setTogglingAiPageId(null);
    }
  };

  const handleSubscribeWebhook = async (page: ConnectedFacebookPage) => {
    if (!currentUser || page.connectionStatus === 'Disconnected') return;
    setSubscribingWebhookPageId(page.pageId);
    setErrorBanner(null);
    try {
      const res = await subscribeMetaPageWebhook(currentUser, page.pageId);
      setWebhookStatusMap((prev) => ({ ...prev, [page.pageId]: res }));
      setLastSyncedAt(new Date().toISOString());
      setReadinessRefreshKey((k) => k + 1);
      showToast(
        res.message ||
          (bn
            ? `“${page.pageName}” পেজে Webhook সক্রিয় হয়েছে।`
            : `Webhook active for "${page.pageName}".`),
        res.subscribed ? 'success' : 'warning'
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : bn ? 'Webhook চালু করা যায়নি।' : 'Webhook subscription failed.'
      );
    } finally {
      setSubscribingWebhookPageId(null);
    }
  };

  const handleCopyText = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      showToast(bn ? `${label} কপি করা হয়েছে।` : `${label} copied.`);
    } catch {
      showToast(bn ? 'কপি করা যায়নি, ম্যানুয়ালি সিলেক্ট করুন।' : 'Could not copy automatically.', 'info');
    }
  };

  const handleStartInstagramOAuth = async () => {
    if (!currentUser) {
      setErrorBanner(
        bn
          ? 'Instagram Business সংযোগ করতে আগে লগইন করুন।'
          : 'Please sign in before connecting Instagram Business.'
      );
      return;
    }
    if (!isEmailVerified) {
      setErrorBanner(
        bn
          ? 'Instagram Business সংযোগ করতে আগে ইমেইল যাচাই করুন।'
          : 'Please verify your email address first.'
      );
      return;
    }

    setErrorBanner(null);
    setConnectingIgOAuth(true);
    try {
      const authorizeUrl = await startInstagramOAuthFlow(currentUser);
      const popup = window.open(authorizeUrl, 'instagram_oauth_popup', 'width=640,height=740');
      if (!popup) {
        setConnectingIgOAuth(false);
        setErrorBanner(
          bn
            ? 'ব্রাউজার পপআপ ব্লক করেছে। পপআপ অনুমতি দিয়ে আবার চেষ্টা করুন।'
            : 'Browser blocked the OAuth popup. Allow popups and try again.'
        );
        return;
      }

      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnectingIgOAuth(false);
        try {
          const available = await fetchAvailableInstagramAccounts(currentUser);
          if (available.hasPendingSelection && available.accounts.length > 0) {
            setPendingIgSelection(available);
            setSelectedIgIds(
              available.accounts
                .filter((a) => !a.connectedByOtherTenant && !a.alreadyConnectedByMe)
                .map((a) => a.igUserId)
            );
          }
        } catch {
          // Ignore transient close check error
        }
      }, 600);
    } catch (err) {
      setConnectingIgOAuth(false);
      setErrorBanner(
        err instanceof Error
          ? err.message
          : bn
          ? 'Instagram Business OAuth শুরু করা যায়নি।'
          : 'Could not start Instagram OAuth.'
      );
    }
  };

  const toggleSelectIgAccount = (account: InstagramAvailableAccount) => {
    if (account.connectedByOtherTenant) return;
    setSelectedIgIds((prev) =>
      prev.includes(account.igUserId)
        ? prev.filter((id) => id !== account.igUserId)
        : [...prev, account.igUserId]
    );
  };

  const handleConnectSelectedInstagram = async () => {
    if (!currentUser) return;
    if (selectedIgIds.length === 0) {
      setErrorBanner(
        bn
          ? 'সংযোগ করতে অন্তত একটি Instagram Business অ্যাকাউন্ট নির্বাচন করুন।'
          : 'Select at least one Instagram Business account.'
      );
      return;
    }

    setSubmittingIgSelection(true);
    setErrorBanner(null);
    try {
      const result = await connectSelectedInstagramAccounts(currentUser, selectedIgIds);
      if (result.connected.length > 0) {
        showToast(
          bn
            ? `${result.connected.length}টি Instagram Business অ্যাকাউন্ট সংযুক্ত হয়েছে!`
            : `Connected ${result.connected.length} Instagram Business account(s).`
        );
      }
      if (result.errors.length > 0) {
        setErrorBanner(result.errors.map((e) => e.error).join(' '));
      }
      setPendingIgSelection(null);
      setSelectedIgIds([]);
      await loadConnectedData();
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : bn
          ? 'নির্বাচিত Instagram অ্যাকাউন্ট সংযোগ করা যায়নি।'
          : 'Failed to connect selected Instagram accounts.'
      );
    } finally {
      setSubmittingIgSelection(false);
    }
  };

  const handleValidateInstagramToken = async (account: ConnectedInstagramAccount) => {
    if (!currentUser) return;
    setValidatingIgId(account.igUserId);
    setErrorBanner(null);
    try {
      const res = await validateInstagramToken(currentUser, account.igUserId);
      if (res.account) {
        setConnectedInstagram((prev) =>
          prev.map((a) => (a.igUserId === account.igUserId ? res.account! : a))
        );
      }
      setReadinessRefreshKey((k) => k + 1);
      showToast(
        res.message || (bn ? 'Instagram টোকেন যাচাই সম্পন্ন হয়েছে।' : 'Instagram token verified.'),
        res.ok ? 'success' : 'warning'
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : bn ? 'Instagram টোকেন যাচাই করা যায়নি।' : 'Instagram verification failed.'
      );
    } finally {
      setValidatingIgId(null);
    }
  };

  const handleConfirmDisconnectInstagram = async () => {
    if (!currentUser || !disconnectIgTarget) return;
    setDisconnectingIg(true);
    setErrorBanner(null);
    try {
      const res = await disconnectInstagramAccount(currentUser, disconnectIgTarget.igUserId);
      if (res.account) {
        setConnectedInstagram((prev) =>
          prev.map((a) => (a.igUserId === disconnectIgTarget.igUserId ? res.account! : a))
        );
      }
      setReadinessRefreshKey((k) => k + 1);
      showToast(res.message, 'info');
      setDisconnectIgTarget(null);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : bn ? 'Instagram ডিসকানেক্ট করা যায়নি।' : 'Failed to disconnect Instagram.'
      );
    } finally {
      setDisconnectingIg(false);
    }
  };

  const handleToggleInstagramAI = async (
    account: ConnectedInstagramAccount,
    nextEnabled: boolean
  ) => {
    if (!currentUser || account.connectionStatus !== 'Connected') return;
    setTogglingAiIgId(account.igUserId);
    setErrorBanner(null);
    try {
      const res = await toggleInstagramAI(currentUser, account.igUserId, nextEnabled);
      setConnectedInstagram((prev) =>
        prev.map((a) =>
          a.igUserId === account.igUserId ? { ...a, aiAgentEnabled: res.aiAgentEnabled } : a
        )
      );
      setReadinessRefreshKey((k) => k + 1);
      showToast(res.message, res.aiAgentEnabled ? 'success' : 'info');
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : bn ? 'Instagram AI স্ট্যাটাস পরিবর্তন করা যায়নি।' : 'Failed to toggle Instagram AI.'
      );
    } finally {
      setTogglingAiIgId(null);
    }
  };

  const handleSubscribeInstagramWebhook = async (account: ConnectedInstagramAccount) => {
    if (!currentUser || account.connectionStatus === 'Disconnected') return;
    setSubscribingWebhookIgId(account.igUserId);
    setErrorBanner(null);
    try {
      const res = await subscribeInstagramWebhook(currentUser, account.igUserId);
      setIgWebhookStatusMap((prev) => ({ ...prev, [account.igUserId]: res }));
      setReadinessRefreshKey((k) => k + 1);
      showToast(
        res.message ||
          (bn
            ? `@${account.username}-এ Instagram Webhook সক্রিয় হয়েছে।`
            : `Instagram Webhook active for @${account.username}.`),
        res.subscribed ? 'success' : 'warning'
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : bn ? 'Instagram Webhook চালু করা যায়নি।' : 'Instagram webhook failed.'
      );
    } finally {
      setSubscribingWebhookIgId(null);
    }
  };

  // Real KPI derivations (zero placeholders)
  const kpi = useMemo(() => {
    const connectedCount = connectedPages.filter((p) => p.connectionStatus === 'Connected').length;
    const attentionCount = connectedPages.filter(
      (p) => p.connectionStatus !== 'Connected' && p.connectionStatus !== 'Disconnected'
    ).length;
    const aiActiveCount = connectedPages.filter(
      (p) => p.connectionStatus === 'Connected' && p.aiAgentEnabled
    ).length;
    const totalConversations = Object.values(pageStatsMap).reduce(
      (sum, s) => sum + s.totalConversations,
      0
    );
    const totalUnread = Object.values(pageStatsMap).reduce((sum, s) => sum + s.unreadCount, 0);
    const aiSalesOrders = orders.filter((o) => o.source === 'messenger_ai').length;
    return {
      connectedCount,
      attentionCount,
      aiActiveCount,
      totalConversations,
      totalUnread,
      aiSalesOrders,
    };
  }, [connectedPages, pageStatsMap, orders]);

  const filterCounts = useMemo(
    () => ({
      all: connectedPages.length,
      connected: connectedPages.filter((p) => p.connectionStatus === 'Connected').length,
      attention: connectedPages.filter(
        (p) => p.connectionStatus !== 'Connected' && p.connectionStatus !== 'Disconnected'
      ).length,
      disconnected: connectedPages.filter((p) => p.connectionStatus === 'Disconnected').length,
    }),
    [connectedPages]
  );

  const filteredPages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return connectedPages.filter((p) => {
      if (statusFilter === 'connected' && p.connectionStatus !== 'Connected') return false;
      if (
        statusFilter === 'attention' &&
        (p.connectionStatus === 'Connected' || p.connectionStatus === 'Disconnected')
      ) {
        return false;
      }
      if (statusFilter === 'disconnected' && p.connectionStatus !== 'Disconnected') return false;
      if (!q) return true;
      return (
        p.pageName.toLowerCase().includes(q) ||
        p.pageId.toLowerCase().includes(q) ||
        p.pageCategory.toLowerCase().includes(q)
      );
    });
  }, [connectedPages, searchQuery, statusFilter]);

  const whatsappChannel = useMemo(
    () => channels.find((c) => c.platform === 'whatsapp') || null,
    [channels]
  );

  const callbackUrlDisplay =
    metaConfig?.redirectUri || `${window.location.origin}/api/meta/oauth/callback`;
  const messengerWebhookUrl = `${window.location.origin}/api/webhooks/messenger`;
  const instagramWebhookUrl = `${window.location.origin}/api/webhooks/instagram`;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">
            {bn ? 'Facebook পেজ ম্যানেজমেন্ট' : 'Facebook Page Management'}
          </h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span>
              {bn
                ? 'অফিসিয়াল Meta OAuth, Webhook এবং পেজভিত্তিক AI Sales Agent পরিচালনা করুন।'
                : 'Manage official Meta OAuth connections, webhooks, and per-page AI Sales Agents.'}
            </span>
            {currentUser && lastSyncedAt && (
              <span className="text-xs text-gray-400 dark:text-gray-500 tabular-nums">
                · {realtimeLive ? (bn ? 'লাইভ সিঙ্ক' : 'Live sync') : bn ? 'শেষ সিঙ্ক' : 'Synced'}{' '}
                {formatSyncTime(lastSyncedAt, bn)}
              </span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleStartOAuth()}
            disabled={connectingOAuth || !currentUser}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#1877F2] hover:bg-[#1465D0] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            {connectingOAuth ? (
              <RefreshCw size={16} className="animate-spin" />
            ) : (
              <FacebookIcon className="w-4 h-4" />
            )}
            {connectingOAuth
              ? bn
                ? 'সংযোগ চলছে...'
                : 'Connecting...'
              : bn
              ? 'Facebook Page সংযোগ করুন'
              : 'Connect Facebook Page'}
          </button>
          <button
            type="button"
            onClick={() => void handleStartInstagramOAuth()}
            disabled={connectingIgOAuth || !currentUser}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#C13584] hover:bg-[#A62B70] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            {connectingIgOAuth ? (
              <RefreshCw size={16} className="animate-spin" />
            ) : (
              <ChannelGlyph channel="instagram" size="xs" />
            )}
            {connectingIgOAuth
              ? bn
                ? 'সংযোগ চলছে...'
                : 'Connecting...'
              : bn
              ? 'Instagram সংযোগ করুন'
              : 'Connect Instagram'}
          </button>
        </div>
      </div>

      {/* Meta Configuration Notice (honest state when server env vars are missing) */}
      {currentUser && metaConfig && !metaConfig.readyToConnect && (
        <div className="p-4 rounded-2xl bg-[#FFFBF0] dark:bg-amber-950/30 border border-[#F3E5AB] dark:border-amber-900/50 text-sm text-[#92400E] dark:text-amber-200 space-y-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle size={18} className="shrink-0 mt-0.5 text-[#B45309] dark:text-amber-400" />
            <div className="space-y-1">
              <div className="font-bold">
                {bn ? 'Configuration Required — Meta OAuth সেটআপ বাকি আছে' : 'Configuration Required — Meta OAuth setup pending'}
              </div>
              <p className="text-xs leading-relaxed opacity-90">
                {bn
                  ? 'আসল Facebook ও Instagram সংযোগ চালু করতে সার্ভার Environment Variables-এ নিচের ভেরিয়েবলগুলো সেট করুন:'
                  : 'Add the following server environment variables to enable live Facebook & Instagram connections:'}{' '}
                <span className="font-mono font-semibold">
                  {metaConfig.missingEnvVars.join(', ')}
                </span>
                {' '}(+ <code className="font-mono">META_VERIFY_TOKEN</code>)
              </p>
            </div>
          </div>

          <div className="divide-y divide-amber-200/70 dark:divide-amber-900/50 text-[11px]">
            {[
              { label: 'OAuth Callback', value: callbackUrlDisplay },
              { label: 'Messenger Webhook', value: messengerWebhookUrl },
              { label: 'Instagram Webhook', value: instagramWebhookUrl },
            ].map((row) => (
              <div key={row.label} className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="font-semibold text-amber-900 dark:text-amber-300 mr-2">
                    {row.label}:
                  </span>
                  <code className="font-mono break-all text-gray-800 dark:text-amber-100">
                    {row.value}
                  </code>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyText(row.value, row.label)}
                  className="inline-flex items-center gap-1 font-semibold text-amber-900 dark:text-amber-300 hover:underline whitespace-nowrap shrink-0 self-start sm:self-center"
                >
                  <Copy size={12} />
                  {bn ? 'কপি' : 'Copy'}
                </button>
              </div>
            ))}
          </div>

          <AppLink
            to="/super-admin/settings"
            className="inline-flex items-center gap-1 text-xs font-semibold text-amber-900 dark:text-amber-300 hover:underline"
          >
            <ExternalLink size={12} />
            {bn ? 'অ্যাডমিন হলে সিস্টেম API সেটিংস খুলুন' : 'Open Super Admin API Settings'}
          </AppLink>
        </div>
      )}

      {/* Error Banner */}
      {errorBanner && (
        <div
          role="alert"
          className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 text-rose-900 dark:text-rose-200 text-sm flex items-start justify-between gap-3"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle size={18} className="shrink-0 mt-0.5 text-rose-600" />
            <span className="leading-relaxed">{errorBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="p-1 rounded-lg hover:bg-rose-100 dark:hover:bg-rose-900/40 text-rose-700 dark:text-rose-300 shrink-0"
            aria-label={bn ? 'বন্ধ করুন' : 'Dismiss'}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* KPI Summary Strip (flat single-elevation row, hairline dividers, zero nested boxes) */}
      {currentUser && (
        <section className="bg-white dark:bg-[#171A21] rounded-2xl border border-gray-200/80 dark:border-gray-800 px-5 py-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4 lg:gap-0 lg:divide-x lg:divide-gray-100 dark:lg:divide-gray-800">
            <div className="lg:pr-5">
              <div className="text-[11px] font-medium text-gray-500 dark:text-gray-400">
                {bn ? 'সংযুক্ত পেজ' : 'Connected Pages'}
              </div>
              <div className="text-2xl font-bold text-gray-900 dark:text-gray-100 tabular-nums mt-0.5">
                {kpi.connectedCount}
              </div>
            </div>
            <div className="lg:px-5">
              <div className="text-[11px] font-medium text-gray-500 dark:text-gray-400">
                {bn ? 'মনোযোগ প্রয়োজন' : 'Needs Attention'}
              </div>
              <div
                className={`text-2xl font-bold tabular-nums mt-0.5 ${
                  kpi.attentionCount > 0
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-gray-900 dark:text-gray-100'
                }`}
              >
                {kpi.attentionCount}
              </div>
            </div>
            <div className="lg:px-5">
              <div className="text-[11px] font-medium text-gray-500 dark:text-gray-400">
                {bn ? 'Sales Agent চালু' : 'Sales Agent Active'}
              </div>
              <div className="text-2xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums mt-0.5">
                {kpi.aiActiveCount}
              </div>
            </div>
            <div className="lg:px-5">
              <div className="text-[11px] font-medium text-gray-500 dark:text-gray-400">
                {bn ? 'মোট চ্যাট' : 'Conversations'}
              </div>
              <div className="text-2xl font-bold text-gray-900 dark:text-gray-100 tabular-nums mt-0.5">
                {kpi.totalConversations}
              </div>
            </div>
            <div className="lg:pl-5 col-span-2 sm:col-span-1">
              <div className="text-[11px] font-medium text-gray-500 dark:text-gray-400">
                {bn ? 'অপঠিত মেসেজ' : 'Unread Chats'}
              </div>
              <div
                className={`text-2xl font-bold tabular-nums mt-0.5 ${
                  kpi.totalUnread > 0
                    ? 'text-[#D9571A]'
                    : 'text-gray-900 dark:text-gray-100'
                }`}
              >
                {kpi.totalUnread}
              </div>
            </div>
          </div>

          <div className="mt-3.5 pt-3 border-t border-gray-100 dark:border-gray-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-gray-500 dark:text-gray-400">
            <span className="inline-flex items-start sm:items-center gap-1.5">
              <ShieldCheck size={14} className="text-emerald-600 shrink-0 mt-0.5 sm:mt-0" />
              {bn
                ? 'পেজ টোকেন সার্ভারে AES-256-GCM এনক্রিপ্ট করে রাখা হয়। AI Sales Agent আলাদাভাবে Groq (openai/gpt-oss-120b) ব্যবহার করে।'
                : 'Page tokens are encrypted server-side with AES-256-GCM. AI Sales Agent runs independently on Groq (openai/gpt-oss-120b).'}
            </span>
            <span className="inline-flex items-center gap-1 font-mono text-[11px] text-gray-500 dark:text-gray-400 whitespace-nowrap shrink-0">
              <KeyRound size={12} />
              Graph {metaConfig?.graphApiVersion || 'v22.0'}
            </span>
          </div>
        </section>
      )}

      {/* Available Facebook Pages Candidate Selection (after Meta OAuth) */}
      {pendingSelection && pendingSelection.hasPendingSelection && (
        <section className="bg-white dark:bg-[#171A21] rounded-2xl border-2 border-[#1877F2]/35 p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">
                {bn ? 'সংযোগের জন্য Facebook Page নির্বাচন করুন' : 'Select Facebook Pages to Connect'}
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                {bn
                  ? 'এক বা একাধিক পেজ নির্বাচন করুন। শুধুমাত্র নির্বাচিত পেজগুলোর এনক্রিপ্টেড টোকেন সংরক্ষিত হবে।'
                  : 'Select one or more pages. Only selected page tokens are encrypted and stored.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setPendingSelection(null);
                setSelectedPageIds([]);
              }}
              className="text-xs font-semibold text-gray-500 hover:text-gray-800 dark:hover:text-gray-200 self-start sm:self-center"
            >
              {bn ? 'বাতিল করুন' : 'Cancel'}
            </button>
          </div>

          {(pendingSelection.missingPermissions.length > 0 ||
            pendingSelection.declinedPermissions.length > 0) && (
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-xs text-amber-900 dark:text-amber-200 space-y-1">
              <div className="font-bold">
                {bn ? 'কিছু Facebook পারমিশন অনুপস্থিত:' : 'Missing or declined Facebook permissions:'}
              </div>
              <div className="font-mono font-semibold">
                {Array.from(
                  new Set([
                    ...pendingSelection.missingPermissions,
                    ...pendingSelection.declinedPermissions,
                  ])
                ).join(', ')}
              </div>
            </div>
          )}

          {pendingSelection.pages.length === 0 ? (
            <div className="rounded-xl border border-dashed border-gray-200 dark:border-gray-700 p-8 text-center text-sm text-gray-500">
              {bn
                ? 'এই অ্যাকাউন্টে সংযোগ করার মতো কোনো Facebook Page পাওয়া যায়নি।'
                : 'No eligible Facebook Pages found for this account.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {pendingSelection.pages.map((page) => {
                const checked = selectedPageIds.includes(page.pageId);
                const disabled = !page.hasRequiredTasks || page.connectedByOtherTenant;
                return (
                  <label
                    key={page.pageId}
                    className={`flex items-start gap-3 p-4 rounded-xl border transition-colors ${
                      disabled
                        ? 'border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-[#11141B] opacity-70 cursor-not-allowed'
                        : checked
                        ? 'border-[#1877F2] bg-blue-50/40 dark:bg-blue-950/30 cursor-pointer'
                        : 'border-gray-200 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800/30 cursor-pointer'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={disabled}
                      onChange={() => toggleSelectPage(page)}
                      className="mt-1 h-4 w-4 accent-[#1877F2] shrink-0"
                    />
                    <CandidateAvatar src={page.pagePicture} alt={page.pageName} channel="facebook" />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="text-sm font-bold text-gray-900 dark:text-gray-100 truncate">
                          {page.pageName}
                        </span>
                        {page.alreadyConnectedByMe && (
                          <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                            · {bn ? 'ইতিমধ্যেই সংযুক্ত' : 'Already connected'}
                          </span>
                        )}
                        {page.connectedByOtherTenant && (
                          <span className="text-[11px] font-semibold text-rose-700 dark:text-rose-400">
                            · {bn ? 'অন্য অ্যাকাউন্টে যুক্ত' : 'Used by another workspace'}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-gray-500 dark:text-gray-400 tabular-nums">
                        {page.pageCategory} · ID: <span className="font-mono">{page.pageId}</span>
                      </div>
                      <div className="text-[11px] font-mono text-gray-500 dark:text-gray-400 truncate">
                        {page.pageTasks.length > 0
                          ? page.pageTasks.slice(0, 5).join(', ')
                          : bn
                          ? 'কোনো Page Task পাওয়া যায়নি'
                          : 'No Page tasks returned'}
                      </div>
                      {!page.hasRequiredTasks && (
                        <div className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
                          {bn
                            ? 'প্রয়োজনীয় MESSAGING/MANAGE অ্যাক্সেস নেই।'
                            : 'Missing required MESSAGING/MANAGE access.'}
                        </div>
                      )}
                    </div>
                  </label>
                );
              })}
            </div>
          )}

          {pendingSelection.pages.length > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-gray-100 dark:border-gray-800">
              <span className="text-xs text-gray-600 dark:text-gray-300 tabular-nums">
                {bn ? 'নির্বাচিত:' : 'Selected:'}{' '}
                <strong className="text-gray-900 dark:text-gray-100">{selectedPageIds.length}</strong>{' '}
                {bn ? 'টি পেজ' : 'page(s)'}
              </span>
              <button
                type="button"
                disabled={selectedPageIds.length === 0 || submittingSelection}
                onClick={() => void handleConnectSelected()}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold disabled:opacity-60 whitespace-nowrap"
              >
                {submittingSelection ? (
                  <RefreshCw size={15} className="animate-spin" />
                ) : (
                  <CheckCircle2 size={16} />
                )}
                {submittingSelection
                  ? bn
                    ? 'সংযুক্ত হচ্ছে...'
                    : 'Connecting...'
                  : bn
                  ? 'নির্বাচিত পেজগুলো সংযুক্ত করুন'
                  : 'Connect Selected Pages'}
              </button>
            </div>
          )}
        </section>
      )}

      {/* Connected Facebook Pages Section */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-base font-bold text-gray-900 dark:text-gray-100">
            {bn ? 'সংযুক্ত Facebook পেজসমূহ' : 'Connected Facebook Pages'}
          </h2>
          {currentUser && (
            <button
              type="button"
              onClick={() => void loadConnectedData()}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-600 dark:text-gray-300 hover:text-[#D9571A] self-start sm:self-center whitespace-nowrap"
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              {bn ? 'সিঙ্ক রিফ্রেশ' : 'Refresh sync'}
            </button>
          )}
        </div>

        {/* Search & Filter Toolbar */}
        {currentUser && connectedPages.length > 0 && (
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search
                size={15}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  bn ? 'পেজের নাম, ক্যাটাগরি বা ID খুঁজুন...' : 'Search by page name, category, or ID...'
                }
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#171A21] text-sm text-gray-900 dark:text-gray-100 outline-none focus:border-[#D9571A]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1 bg-gray-100 dark:bg-[#11141B] p-1 rounded-xl self-start md:self-center">
              {(
                [
                  { key: 'all', labelBn: 'সব', labelEn: 'All', count: filterCounts.all },
                  { key: 'connected', labelBn: 'সংযুক্ত', labelEn: 'Connected', count: filterCounts.connected },
                  { key: 'attention', labelBn: 'সমস্যা', labelEn: 'Attention', count: filterCounts.attention },
                  { key: 'disconnected', labelBn: 'বিচ্ছিন্ন', labelEn: 'Disconnected', count: filterCounts.disconnected },
                ] as const
              ).map((tab) => {
                const active = statusFilter === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setStatusFilter(tab.key)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap tabular-nums ${
                      active
                        ? 'bg-white dark:bg-[#171A21] text-gray-900 dark:text-gray-100 shadow-xs'
                        : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-100'
                    }`}
                  >
                    {bn ? tab.labelBn : tab.labelEn} ({tab.count})
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <div className="h-56 rounded-2xl bg-white dark:bg-[#171A21] border border-gray-200 dark:border-gray-800 skeleton-shimmer" />
            <div className="h-56 rounded-2xl bg-white dark:bg-[#171A21] border border-gray-200 dark:border-gray-800 skeleton-shimmer" />
          </div>
        ) : !currentUser ? (
          <div className="bg-white dark:bg-[#171A21] rounded-2xl border border-dashed border-gray-200 dark:border-gray-700 p-10 text-center space-y-2">
            <FacebookIcon className="w-8 h-8 mx-auto text-[#1877F2]/60" />
            <div className="text-sm font-bold text-gray-900 dark:text-gray-100">
              {bn ? 'আসল Facebook Page সংযোগ দেখতে লগইন করুন' : 'Sign in to manage Facebook Pages'}
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {bn
                ? 'প্রতিটি ব্যবসার Facebook পেজ ও এনক্রিপ্টেড টোকেন সম্পূর্ণ আলাদাভাবে সংরক্ষিত থাকে।'
                : 'Each workspace isolates its own Facebook Pages and encrypted credentials.'}
            </p>
          </div>
        ) : connectedPages.length === 0 ? (
          <div className="bg-white dark:bg-[#171A21] rounded-2xl border border-dashed border-gray-200 dark:border-gray-700 p-10 text-center space-y-3">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-blue-50 dark:bg-blue-950/50 text-[#1877F2] flex items-center justify-center">
              <FacebookIcon className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <div className="text-sm font-bold text-gray-900 dark:text-gray-100">
                {bn ? 'এখনো কোনো Facebook Page সংযুক্ত নেই' : 'No Facebook Pages connected yet'}
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400 max-w-md mx-auto">
                {bn
                  ? 'উপরের “Facebook Page সংযোগ করুন” বাটনে ক্লিক করে অফিসিয়াল Meta OAuth-এর মাধ্যমে আপনার পরিচালিত পেজ যুক্ত করুন।'
                  : 'Click "Connect Facebook Page" above to authorize and link your managed pages through Meta OAuth.'}
              </p>
            </div>
          </div>
        ) : filteredPages.length === 0 ? (
          <div className="bg-white dark:bg-[#171A21] rounded-2xl border border-gray-200 dark:border-gray-800 p-8 text-center space-y-2">
            <div className="text-sm font-semibold text-gray-700 dark:text-gray-200">
              {bn ? 'এই ফিল্টারে কোনো পেজ পাওয়া যায়নি।' : 'No pages match your current filter.'}
            </div>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setStatusFilter('all');
              }}
              className="text-xs font-semibold text-[#D9571A] hover:underline"
            >
              {bn ? 'ফিল্টার রিসেট করুন' : 'Reset filters'}
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {filteredPages.map((page) => (
              <FacebookPageCard
                key={page.pageId}
                page={page}
                stats={pageStatsMap[page.pageId]}
                webhookStatus={webhookStatusMap[page.pageId]}
                lastSyncedAt={lastSyncedAt}
                bn={bn}
                validating={validatingPageId === page.pageId}
                togglingAI={togglingAiPageId === page.pageId}
                subscribingWebhook={subscribingWebhookPageId === page.pageId}
                connectingOAuth={connectingOAuth}
                onOpenSettings={(target) => setSettingsTarget(target)}
                onValidateToken={(target) => void handleValidateToken(target)}
                onSubscribeWebhook={(target) => void handleSubscribeWebhook(target)}
                onToggleAI={(target, next) => void handleTogglePageAI(target, next)}
                onReconnect={() => void handleStartOAuth()}
                onDisconnect={(target) => setDisconnectTarget(target)}
                onCopyPageId={(id) => void handleCopyText(id, 'Page ID')}
              />
            ))}
          </div>
        )}
      </section>

      {/* Instagram Business Candidate Selection (after Instagram OAuth) */}
      {pendingIgSelection && pendingIgSelection.hasPendingSelection && (
        <section className="bg-white dark:bg-[#171A21] rounded-2xl border-2 border-[#C13584]/35 p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">
                {bn
                  ? 'সংযোগের জন্য Instagram Business অ্যাকাউন্ট নির্বাচন করুন'
                  : 'Select Instagram Business Accounts to Connect'}
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                {bn
                  ? 'শুধুমাত্র আপনার Facebook Page-এর সাথে যুক্ত Instagram Professional অ্যাকাউন্টগুলো দেখানো হচ্ছে।'
                  : 'Only Instagram Professional accounts linked to your Facebook Pages are listed.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setPendingIgSelection(null);
                setSelectedIgIds([]);
              }}
              className="text-xs font-semibold text-gray-500 hover:text-gray-800 dark:hover:text-gray-200 self-start sm:self-center"
            >
              {bn ? 'বাতিল করুন' : 'Cancel'}
            </button>
          </div>

          {pendingIgSelection.accounts.length === 0 ? (
            <div className="rounded-xl border border-dashed border-gray-200 dark:border-gray-700 p-8 text-center text-sm text-gray-500">
              {bn
                ? 'কোনো লিংককৃত Instagram Business অ্যাকাউন্ট পাওয়া যায়নি।'
                : 'No linked Instagram Business accounts found.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {pendingIgSelection.accounts.map((acc) => {
                const checked = selectedIgIds.includes(acc.igUserId);
                const disabled = acc.connectedByOtherTenant;
                return (
                  <label
                    key={acc.igUserId}
                    className={`flex items-start gap-3 p-4 rounded-xl border transition-colors ${
                      disabled
                        ? 'border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-[#11141B] opacity-70 cursor-not-allowed'
                        : checked
                        ? 'border-[#C13584] bg-pink-50/40 dark:bg-pink-950/20 cursor-pointer'
                        : 'border-gray-200 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800/30 cursor-pointer'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={disabled}
                      onChange={() => toggleSelectIgAccount(acc)}
                      className="mt-1 h-4 w-4 accent-[#C13584] shrink-0"
                    />
                    <CandidateAvatar
                      src={acc.profilePictureUrl}
                      alt={acc.username || acc.name}
                      channel="instagram"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2">
                        <span className="text-sm font-bold text-gray-900 dark:text-gray-100 truncate">
                          @{acc.username || acc.name}
                        </span>
                        {acc.alreadyConnectedByMe && (
                          <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                            · {bn ? 'ইতিমধ্যেই সংযুক্ত' : 'Already connected'}
                          </span>
                        )}
                        {acc.connectedByOtherTenant && (
                          <span className="text-[11px] font-semibold text-rose-700 dark:text-rose-400">
                            · {bn ? 'অন্য অ্যাকাউন্টে যুক্ত' : 'Used by another workspace'}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-gray-500 dark:text-gray-400 tabular-nums">
                        {bn ? 'লিংককৃত পেজ:' : 'Linked page:'} {acc.linkedPageName} · ID:{' '}
                        <span className="font-mono">{acc.igUserId}</span>
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          )}

          {pendingIgSelection.accounts.length > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-gray-100 dark:border-gray-800">
              <span className="text-xs text-gray-600 dark:text-gray-300 tabular-nums">
                {bn ? 'নির্বাচিত:' : 'Selected:'}{' '}
                <strong className="text-gray-900 dark:text-gray-100">{selectedIgIds.length}</strong>{' '}
                {bn ? 'টি অ্যাকাউন্ট' : 'account(s)'}
              </span>
              <button
                type="button"
                disabled={selectedIgIds.length === 0 || submittingIgSelection}
                onClick={() => void handleConnectSelectedInstagram()}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#C13584] hover:bg-[#A62B70] text-white text-sm font-semibold disabled:opacity-60 whitespace-nowrap"
              >
                {submittingIgSelection ? (
                  <RefreshCw size={15} className="animate-spin" />
                ) : (
                  <CheckCircle2 size={16} />
                )}
                {submittingIgSelection
                  ? bn
                    ? 'সংযুক্ত হচ্ছে...'
                    : 'Connecting...'
                  : bn
                  ? 'নির্বাচিত Instagram সংযুক্ত করুন'
                  : 'Connect Selected Instagram'}
              </button>
            </div>
          )}
        </section>
      )}

      {/* Connected Instagram Business Accounts */}
      {currentUser && (
        <section className="space-y-3 pt-2">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-gray-900 dark:text-gray-100">
              {bn ? 'সংযুক্ত Instagram Business অ্যাকাউন্টসমূহ' : 'Instagram Business Accounts'}
            </h2>
            <button
              type="button"
              disabled={connectingIgOAuth}
              onClick={() => void handleStartInstagramOAuth()}
              className="text-xs font-semibold text-[#C13584] hover:underline disabled:opacity-60 whitespace-nowrap"
            >
              {bn ? '+ Instagram সংযোগ করুন' : '+ Connect Instagram'}
            </button>
          </div>

          {connectedInstagram.length === 0 ? (
            <div className="bg-white dark:bg-[#171A21] rounded-2xl border border-dashed border-gray-200 dark:border-gray-700 p-8 text-center space-y-2.5">
              <div className="mx-auto flex justify-center">
                <ChannelGlyph channel="instagram" size="lg" />
              </div>
              <div className="text-sm font-bold text-gray-900 dark:text-gray-100">
                {bn
                  ? 'এখনো কোনো Instagram Business অ্যাকাউন্ট সংযুক্ত নেই'
                  : 'No Instagram Business accounts connected'}
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400 max-w-md mx-auto">
                {bn
                  ? 'আপনার Facebook Page-এর সাথে যুক্ত Instagram Professional অ্যাকাউন্টটি instagram_basic ও instagram_manage_messages পারমিশনসহ সংযুক্ত করুন।'
                  : 'Connect your Instagram Professional account linked to a Facebook Page using instagram_basic and instagram_manage_messages.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {connectedInstagram.map((acc) => {
                const st = STATUS_DISPLAY[acc.connectionStatus];
                const isDisconnected = acc.connectionStatus === 'Disconnected';
                const isConnected = acc.connectionStatus === 'Connected';
                const ws = igWebhookStatusMap[acc.igUserId];
                return (
                  <article
                    key={acc.igUserId}
                    className="bg-white dark:bg-[#171A21] rounded-2xl border border-gray-200/90 dark:border-gray-800 p-5 flex flex-col justify-between gap-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3.5 min-w-0">
                        <CandidateAvatar
                          src={acc.profilePictureUrl}
                          alt={acc.username || acc.name}
                          channel="instagram"
                        />
                        <div className="min-w-0">
                          <h3 className="text-base font-bold text-gray-900 dark:text-gray-100 truncate">
                            @{acc.username || acc.name}
                          </h3>
                          <p className="text-xs text-gray-500 dark:text-gray-400 truncate tabular-nums">
                            {acc.linkedPageName} · ID: <span className="font-mono">{acc.igUserId}</span>
                          </p>
                        </div>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-semibold shrink-0 whitespace-nowrap ${st.textCls}`}
                      >
                        {st.kind === 'ok' && <CheckCircle2 size={14} />}
                        {st.kind === 'warn' && <AlertTriangle size={14} />}
                        {st.kind === 'off' && <XCircle size={14} />}
                        {bn ? st.labelBn : st.labelEn}
                      </span>
                    </div>

                    <div className="divide-y divide-gray-100 dark:divide-gray-800 border-t border-gray-100 dark:border-gray-800 text-xs">
                      <div className="py-2.5 flex items-center justify-between gap-2">
                        <span className="text-gray-500 dark:text-gray-400 inline-flex items-center gap-1">
                          <Clock size={12} /> {bn ? 'টোকেন স্বাস্থ্য' : 'Token Verification'}
                        </span>
                        <span className="font-medium text-gray-800 dark:text-gray-200 tabular-nums">
                          {formatDateBn(acc.tokenExpiresAt, bn)}
                          {acc.lastTokenValidationAt
                            ? ` · ${formatDateBn(acc.lastTokenValidationAt, bn)}`
                            : ''}
                        </span>
                      </div>
                      <div className="py-2.5 flex items-center justify-between gap-2">
                        <span className="text-gray-500 dark:text-gray-400">Webhook</span>
                        {isDisconnected ? (
                          <span className="text-gray-400">{bn ? 'বিচ্ছিন্ন' : 'Not Connected'}</span>
                        ) : !ws ? (
                          <span className="text-gray-400">{bn ? 'যাচাই হচ্ছে...' : 'Checking...'}</span>
                        ) : ws.subscribed ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 size={13} /> {bn ? 'সক্রিয়' : 'Active'}
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={subscribingWebhookIgId === acc.igUserId}
                            onClick={() => void handleSubscribeInstagramWebhook(acc)}
                            className="font-semibold text-[#D9571A] hover:underline disabled:opacity-60"
                          >
                            {subscribingWebhookIgId === acc.igUserId
                              ? bn
                                ? 'চালু হচ্ছে...'
                                : 'Enabling...'
                              : bn
                              ? 'Webhook চালু করুন'
                              : 'Enable Webhook'}
                          </button>
                        )}
                      </div>
                      <div className="py-2.5 flex items-center justify-between gap-2">
                        <span className="text-gray-700 dark:text-gray-200 font-medium inline-flex items-center gap-1.5">
                          <Sparkles
                            size={13}
                            className={
                              isConnected && acc.aiAgentEnabled ? 'text-emerald-600' : 'text-gray-400'
                            }
                          />
                          {bn ? 'Sales Agent (DM অটো-রিপ্লাই)' : 'DM Sales Agent'}
                        </span>
                        <div className="flex items-center gap-2">
                          <span
                            className={`font-semibold ${
                              isConnected && acc.aiAgentEnabled
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-gray-500 dark:text-gray-400'
                            }`}
                          >
                            {isConnected && acc.aiAgentEnabled
                              ? bn
                                ? 'চালু'
                                : 'Active'
                              : bn
                              ? 'বন্ধ'
                              : 'Off'}
                          </span>
                          <ToggleSwitch
                            checked={isConnected && acc.aiAgentEnabled}
                            disabled={!isConnected || togglingAiIgId === acc.igUserId}
                            onChange={(val) => void handleToggleInstagramAI(acc, val)}
                            tone="emerald"
                            size="sm"
                            label={`Toggle Sales Agent auto-reply for @${acc.username}`}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="pt-3 border-t border-gray-100 dark:border-gray-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        {!isDisconnected && (
                          <button
                            type="button"
                            disabled={validatingIgId === acc.igUserId}
                            onClick={() => void handleValidateInstagramToken(acc)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#11141B] hover:bg-gray-50 dark:hover:bg-gray-800 font-semibold text-gray-700 dark:text-gray-200 disabled:opacity-60 whitespace-nowrap"
                          >
                            <RefreshCw
                              size={12}
                              className={validatingIgId === acc.igUserId ? 'animate-spin' : ''}
                            />
                            {bn ? 'টোকেন যাচাই' : 'Verify Token'}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={connectingIgOAuth}
                          onClick={() => void handleStartInstagramOAuth()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-pink-200 dark:border-pink-900/50 bg-pink-50/70 dark:bg-pink-950/30 hover:bg-pink-100/70 text-[#C13584] font-semibold disabled:opacity-60 whitespace-nowrap"
                        >
                          {bn ? 'পুনরায় সংযোগ' : 'Reconnect'}
                        </button>
                      </div>
                      {!isDisconnected && (
                        <button
                          type="button"
                          onClick={() => setDisconnectIgTarget(acc)}
                          className="inline-flex items-center gap-1 font-semibold text-rose-600 dark:text-rose-400 hover:text-rose-700 px-2 py-1 whitespace-nowrap"
                        >
                          <Unlink size={13} />
                          {bn ? 'ডিসকানেক্ট' : 'Disconnect'}
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* WhatsApp Future Roadmap Card (honest, no fake toggles) */}
      {whatsappChannel && (
        <section className="bg-white dark:bg-[#171A21] rounded-2xl border border-gray-200/80 dark:border-gray-800 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <ChannelGlyph channel="whatsapp" size="lg" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-gray-900 dark:text-gray-100 truncate">
                  {whatsappChannel.name}
                </h3>
                <span className="text-xs text-gray-400 inline-flex items-center gap-1">
                  <Lock size={11} /> {bn ? 'শীঘ্রই আসছে' : 'Not Connected'}
                </span>
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 truncate">
                {bn
                  ? 'WhatsApp Business Cloud API ইন্টিগ্রেশন পরবর্তী রিলিজে যুক্ত হবে।'
                  : 'WhatsApp Business Cloud API integration is planned for an upcoming release.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setChannelInfoModal('whatsapp')}
            className="px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-700 text-xs font-semibold text-gray-700 dark:text-gray-200 hover:border-[#D9571A] hover:text-[#D9571A] whitespace-nowrap shrink-0 self-start sm:self-center"
          >
            {bn ? 'বিস্তারিত' : 'Details'}
          </button>
        </section>
      )}

      {/* Live Meta Readiness Verification Panel */}
      <MetaChannelReadinessPanel refreshTrigger={readinessRefreshKey} />

      {/* Disconnect Facebook Page Confirmation Modal */}
      {disconnectTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[3px] modal-backdrop-enter"
          onClick={(e) => {
            if (e.target === e.currentTarget && !disconnecting) setDisconnectTarget(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="bg-white dark:bg-[#171A21] rounded-2xl border border-gray-200 dark:border-gray-800 max-w-md w-full p-6 shadow-2xl space-y-4 modal-panel-enter"
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-rose-50 dark:bg-rose-950/50 text-rose-600 flex items-center justify-center shrink-0">
                <Trash2 size={18} />
              </div>
              <div className="space-y-2">
                <h3 className="text-base font-bold text-gray-900 dark:text-gray-100">
                  {bn
                    ? `“${disconnectTarget.pageName}” ডিসকানেক্ট করবেন?`
                    : `Disconnect "${disconnectTarget.pageName}"?`}
                </h3>
                <ul className="text-xs text-gray-600 dark:text-gray-300 space-y-1.5 list-disc pl-4 leading-relaxed">
                  <li>
                    {bn
                      ? 'এই পেজের AI Sales Agent অটো-রিপ্লাই তাৎক্ষণিকভাবে বন্ধ হয়ে যাবে।'
                      : 'AI Sales Agent auto-replies stop immediately for this Page.'}
                  </li>
                  <li>
                    {bn
                      ? 'সার্ভারে সংরক্ষিত এনক্রিপ্টেড পেজ টোকেন স্থায়ীভাবে মুছে ফেলা হবে।'
                      : 'Stored AES-256-GCM encrypted credentials are permanently removed.'}
                  </li>
                  <li>
                    {bn
                      ? 'সমর্থিত হলে Meta Graph API থেকে Webhook সাবস্ক্রিপশন বাতিলের চেষ্টা করা হবে।'
                      : 'Meta webhook subscription is revoked where supported.'}
                  </li>
                  <li>
                    {bn
                      ? 'আপনার অন্যান্য সংযুক্ত পেজ, প্রোডাক্ট ও অর্ডার সম্পূর্ণ অক্ষত থাকবে।'
                      : 'Your other connected Pages, products, and orders remain untouched.'}
                  </li>
                </ul>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={disconnecting}
                onClick={() => setDisconnectTarget(null)}
                className="px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-700 text-sm font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800"
              >
                {bn ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={disconnecting}
                onClick={() => void handleConfirmDisconnect()}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold disabled:opacity-60"
              >
                {disconnecting
                  ? bn
                    ? 'ডিসকানেক্ট হচ্ছে...'
                    : 'Disconnecting...'
                  : bn
                  ? 'হ্যাঁ, ডিসকানেক্ট করুন'
                  : 'Disconnect Page'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Instagram Disconnect Confirmation Modal */}
      {disconnectIgTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[3px] modal-backdrop-enter"
          onClick={(e) => {
            if (e.target === e.currentTarget && !disconnectingIg) setDisconnectIgTarget(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="bg-white dark:bg-[#171A21] rounded-2xl border border-gray-200 dark:border-gray-800 max-w-md w-full p-6 shadow-2xl space-y-4 modal-panel-enter"
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-rose-50 dark:bg-rose-950/50 text-rose-600 flex items-center justify-center shrink-0">
                <Trash2 size={18} />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-gray-900 dark:text-gray-100">
                  {bn
                    ? `“@${disconnectIgTarget.username || disconnectIgTarget.name}” ডিসকানেক্ট করবেন?`
                    : `Disconnect "@${disconnectIgTarget.username || disconnectIgTarget.name}"?`}
                </h3>
                <p className="text-sm text-gray-600 dark:text-gray-300 leading-relaxed">
                  {bn
                    ? 'ডিসকানেক্ট করলে এই Instagram অ্যাকাউন্টের এনক্রিপ্টেড টোকেন স্থায়ীভাবে মুছে ফেলা হবে এবং অটো-রিপ্লাই বন্ধ হবে।'
                    : 'Encrypted credentials will be deleted and automated replies stopped for this account.'}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={disconnectingIg}
                onClick={() => setDisconnectIgTarget(null)}
                className="px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-700 text-sm font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800"
              >
                {bn ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={disconnectingIg}
                onClick={() => void handleConfirmDisconnectInstagram()}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold disabled:opacity-60"
              >
                {disconnectingIg
                  ? bn
                    ? 'ডিসকানেক্ট হচ্ছে...'
                    : 'Disconnecting...'
                  : bn
                  ? 'হ্যাঁ, ডিসকানেক্ট করুন'
                  : 'Disconnect'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* WhatsApp Future Phase Modal */}
      {channelInfoModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[3px] modal-backdrop-enter"
          onClick={(e) => {
            if (e.target === e.currentTarget) setChannelInfoModal(null);
          }}
        >
          <div className="bg-white dark:bg-[#171A21] rounded-2xl border border-gray-200 dark:border-gray-800 max-w-md w-full p-6 shadow-2xl modal-panel-enter">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-lg font-bold text-gray-900 dark:text-gray-100">
                {bn ? 'WhatsApp Business (পরবর্তী আপডেট)' : 'WhatsApp Business (Upcoming)'}
              </h3>
              <button
                type="button"
                onClick={() => setChannelInfoModal(null)}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800"
                aria-label={bn ? 'বন্ধ করুন' : 'Close'}
              >
                <X size={18} />
              </button>
            </div>
            <p className="text-sm text-gray-600 dark:text-gray-300 leading-relaxed mb-4">
              {bn
                ? 'বর্তমানে অফিসিয়াল Facebook Messenger এবং Instagram Business Messaging OAuth ও Webhook ইন্টিগ্রেশন প্রস্তুত রয়েছে। WhatsApp Business Cloud API শীঘ্রই যুক্ত হবে।'
                : 'Official Facebook Messenger and Instagram Business Messaging integrations are ready. WhatsApp Business Cloud API support is coming soon.'}
            </p>
            <button
              type="button"
              onClick={() => setChannelInfoModal(null)}
              className="w-full py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold"
            >
              {bn ? 'বুঝেছি' : 'Got it'}
            </button>
          </div>
        </div>
      )}

      {/* Per-Page AI Sales Agent Settings Modal */}
      {settingsTarget && currentUser && (
        <PageAISettingsModal
          page={settingsTarget}
          products={products}
          webhookStatus={webhookStatusMap[settingsTarget.pageId]}
          user={currentUser}
          bn={bn}
          onClose={() => setSettingsTarget(null)}
          onSaved={() => {
            setLastSyncedAt(new Date().toISOString());
            setReadinessRefreshKey((k) => k + 1);
          }}
          showToast={showToast}
        />
      )}
    </div>
  );
}
