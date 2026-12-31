import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MetaChannelReadinessPanel } from '../components/social/MetaChannelReadinessPanel';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  KeyRound,
  Lock,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Unlink,
  X,
} from 'lucide-react';
import { ChannelGlyph } from '../components/ChannelGlyph';
import { ToggleSwitch } from '../components/ToggleSwitch';
import { useApp } from '../context/AppContext';
import { useAuth } from '../hooks/useAuth';
import {
  connectSelectedMetaPages,
  disconnectMetaPage,
  fetchAvailableMetaPages,
  fetchMetaPagesStatusFromServer,
  listConnectedFacebookPagesFromFirestore,
  startMetaOAuthFlow,
  validateMetaPageToken,
} from '../services/metaService';
import type {
  ConnectedFacebookPage,
  FacebookConnectionStatus,
  MetaAvailablePage,
  MetaAvailablePagesResponse,
  MetaConfigStatus,
} from '../types/meta';

const STATUS_META: Record<
  FacebookConnectionStatus,
  { labelBn: string; badgeCls: string; dotCls: string }
> = {
  Connected: {
    labelBn: 'সংযুক্ত',
    badgeCls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    dotCls: 'bg-emerald-500',
  },
  'Token Expired': {
    labelBn: 'টোকেনের মেয়াদ শেষ',
    badgeCls: 'bg-rose-50 text-rose-700 border-rose-200',
    dotCls: 'bg-rose-500',
  },
  'Reauthorization Required': {
    labelBn: 'পুনঃঅনুমোদন প্রয়োজন',
    badgeCls: 'bg-amber-50 text-amber-800 border-amber-200',
    dotCls: 'bg-amber-500',
  },
  'Permission Missing': {
    labelBn: 'পারমিশন অনুপস্থিত',
    badgeCls: 'bg-amber-50 text-amber-800 border-amber-200',
    dotCls: 'bg-amber-500',
  },
  Disconnected: {
    labelBn: 'বিচ্ছিন্ন',
    badgeCls: 'bg-gray-100 text-gray-600 border-gray-200',
    dotCls: 'bg-gray-400',
  },
};

function FacebookIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M22 12.06C22 6.504 17.523 2 12 2S2 6.504 2 12.06c0 5.022 3.657 9.184 8.438 9.94v-7.03H7.898v-2.91h2.54V9.845c0-2.522 1.492-3.915 3.777-3.915 1.094 0 2.238.197 2.238.197v2.476h-1.26c-1.243 0-1.63.775-1.63 1.57v1.887h2.773l-.443 2.91h-2.33V22C18.343 21.244 22 17.082 22 12.06Z" />
    </svg>
  );
}

function formatDateBn(iso: string): string {
  if (!iso || iso === 'unknown') return 'অজানা';
  if (iso === 'never_reported') return 'Meta মেয়াদ উল্লেখ করেনি';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString('bn-BD', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function isTrustedOAuthOrigin(origin: string): boolean {
  return origin === window.location.origin;
}

export function PagesView() {
  const { channels, setChannels, refreshFacebookPages, showToast } = useApp();
  const { currentUser, isEmailVerified, tenantId } = useAuth();

  const [loading, setLoading] = useState(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [metaConfig, setMetaConfig] = useState<MetaConfigStatus | null>(null);
  const [connectedPages, setConnectedPages] = useState<ConnectedFacebookPage[]>([]);

  // OAuth popup & selection state
  const [connectingOAuth, setConnectingOAuth] = useState(false);
  const [pendingSelection, setPendingSelection] = useState<MetaAvailablePagesResponse | null>(null);
  const [selectedPageIds, setSelectedPageIds] = useState<string[]>([]);
  const [submittingSelection, setSubmittingSelection] = useState(false);

  // Action states
  const [validatingPageId, setValidatingPageId] = useState<string | null>(null);
  const [disconnectTarget, setDisconnectTarget] = useState<ConnectedFacebookPage | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [channelInfoModal, setChannelInfoModal] = useState<'instagram' | 'whatsapp' | null>(null);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const loadConnectedData = useCallback(async () => {
    if (!currentUser) {
      setConnectedPages([]);
      setMetaConfig(null);
      setPendingSelection(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setErrorBanner(null);
    try {
      const [serverStatus, available] = await Promise.all([
        fetchMetaPagesStatusFromServer(currentUser),
        fetchAvailableMetaPages(currentUser).catch(() => null),
      ]);

      setMetaConfig(serverStatus.config);

      let mergedPages = serverStatus.pages;
      if (tenantId) {
        try {
          const fsPages = await listConnectedFacebookPagesFromFirestore(tenantId);
          const byId = new Map<string, ConnectedFacebookPage>();
          for (const p of fsPages) byId.set(p.pageId, p);
          for (const p of serverStatus.pages) byId.set(p.pageId, p);
          mergedPages = Array.from(byId.values()).sort((a, b) =>
            b.updatedAt.localeCompare(a.updatedAt)
          );
        } catch {
          // Use verified server metadata if Firestore list is momentarily unavailable
        }
      }

      setConnectedPages(mergedPages);

      if (available?.hasPendingSelection) {
        setPendingSelection(available);
        const preselected = available.pages
          .filter((p) => p.hasRequiredTasks && !p.connectedByOtherTenant && !p.alreadyConnectedByMe)
          .map((p) => p.pageId);
        setSelectedPageIds(preselected);
      } else {
        setPendingSelection(null);
      }
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Facebook পেজের তথ্য লোড করা যায়নি। আবার চেষ্টা করুন।'
      );
    } finally {
      setLoading(false);
    }
  }, [currentUser, tenantId]);

  useEffect(() => {
    void loadConnectedData();
  }, [loadConnectedData]);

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
        showToast('Facebook অ্যাকাউন্ট যাচাই সফল! এখন পেজ নির্বাচন করুন।');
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
                'এই Facebook অ্যাকাউন্টে কোনো পরিচালিত (Managed) পেজ পাওয়া যায়নি। পেজের Admin বা Messaging অ্যাক্সেস নিশ্চিত করুন।'
              );
            }
          } catch (err) {
            setErrorBanner(
              err instanceof Error ? err.message : 'পেজ তালিকা লোড করা যায়নি।'
            );
          }
        }
      } else if (data?.type === 'META_OAUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnectingOAuth(false);
        setErrorBanner(data.error || 'Facebook সংযোগ সম্পন্ন করা যায়নি।');
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [currentUser, showToast, stopPolling]);

  const handleStartOAuth = async () => {
    if (!currentUser) {
      setErrorBanner('Facebook Page সংযোগ করতে আগে আপনার SalesPilot AI অ্যাকাউন্টে লগইন করুন।');
      return;
    }
    if (!isEmailVerified) {
      setErrorBanner('Facebook Page সংযোগ করতে আগে উপরের ব্যানার থেকে আপনার ইমেইল ঠিকানা যাচাই করুন।');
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
          'ব্রাউজার পপআপ ব্লক করেছে। অনুগ্রহ করে এই সাইটের জন্য পপআপ অনুমতি দিন এবং আবার চেষ্টা করুন।'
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
        // Re-check pending selection in case popup closed manually or COOP cleared opener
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
          // Ignore transient error on manual close
        }
      }, 600);
    } catch (err) {
      setConnectingOAuth(false);
      setErrorBanner(
        err instanceof Error ? err.message : 'Facebook OAuth শুরু করা যায়নি। আবার চেষ্টা করুন।'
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
      setErrorBanner('সংযোগ করতে অন্তত একটি Facebook Page নির্বাচন করুন।');
      return;
    }

    setSubmittingSelection(true);
    setErrorBanner(null);
    try {
      const result = await connectSelectedMetaPages(currentUser, selectedPageIds);
      if (result.connected.length > 0) {
        showToast(`${result.connected.length}টি Facebook Page সফলভাবে সংযুক্ত হয়েছে!`);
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
        err instanceof Error ? err.message : 'নির্বাচিত পেজ সংযোগ করা যায়নি।'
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
      }
      void refreshFacebookPages();
      showToast(res.message || 'টোকেন যাচাই সম্পন্ন হয়েছে।', res.ok ? 'success' : 'info');
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'টোকেন যাচাই করা যায়নি।'
      );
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
      }
      void refreshFacebookPages();
      showToast(res.message, 'info');
      setDisconnectTarget(null);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'পেজ ডিসকানেক্ট করা যায়নি।'
      );
    } finally {
      setDisconnecting(false);
    }
  };

  const handleCopyRedirectUri = async () => {
    const uri = metaConfig?.redirectUri || `${window.location.origin}/api/meta/oauth/callback`;
    try {
      await navigator.clipboard.writeText(uri);
      showToast('OAuth Callback URL কপি করা হয়েছে।');
    } catch {
      showToast('URL কপি করা যায়নি, অনুগ্রহ করে ম্যানুয়ালি সিলেক্ট করুন।', 'info');
    }
  };

  const handleToggleChannelPreview = (id: string, val: boolean) => {
    setChannels((prev) =>
      prev.map((c) => (c.id === id ? { ...c, inboxReplyEnabled: val, aiEnabled: val } : c))
    );
    showToast(
      val ? 'চ্যানেল ইনবক্স টগল চালু হয়েছে।' : 'চ্যানেল ইনবক্স টগল বন্ধ হয়েছে।',
      'info'
    );
  };

  const otherChannels = currentUser
    ? channels.filter((c) => c.platform !== 'facebook')
    : channels;

  const callbackUrlDisplay =
    metaConfig?.redirectUri || `${window.location.origin}/api/meta/oauth/callback`;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Facebook পেজ ও চ্যানেল</h1>
          <p className="text-sm text-gray-500 mt-0.5">
            Meta অফিসিয়াল OAuth-এর মাধ্যমে নিরাপদে আপনার Facebook Page সংযুক্ত ও পরিচালনা করুন।
          </p>
        </div>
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
          {connectingOAuth ? 'সংযোগ চলছে...' : 'Facebook Page Connect করুন'}
        </button>
      </div>

      {/* Meta Configuration Notice (honest status when secrets are missing) */}
      {currentUser && metaConfig && !metaConfig.readyToConnect && (
        <div className="p-4 rounded-2xl bg-[#FFFBF0] border border-[#F3E5AB] text-sm text-[#92400E] space-y-2.5">
          <div className="flex items-start gap-2.5">
            <AlertTriangle size={18} className="shrink-0 mt-0.5 text-[#B45309]" />
            <div className="space-y-1">
              <div className="font-bold">Meta OAuth সেটআপ বাকি আছে</div>
              <p className="text-xs leading-relaxed">
                আসল Facebook Page সংযোগ চালু করতে <code className="font-mono bg-amber-100 px-1 rounded">Settings &gt; Secrets</code>-এ নিচের ভেরিয়েবলগুলো যুক্ত করুন:{' '}
                <span className="font-mono font-semibold">
                  {metaConfig.missingEnvVars.join(', ')}
                </span>
                । বিস্তারিত নির্দেশনা রয়েছে <code className="font-mono bg-amber-100 px-1 rounded">META_SETUP.md</code> ফাইলে।
              </p>
            </div>
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-1">
            <code className="text-[11px] font-mono bg-white border border-amber-200 rounded-lg px-2.5 py-1.5 text-gray-800 break-all flex-1">
              Callback URL: {callbackUrlDisplay}
            </code>
            <button
              type="button"
              onClick={() => void handleCopyRedirectUri()}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-amber-300 hover:bg-amber-50 text-xs font-semibold text-amber-900 shrink-0"
            >
              <Copy size={13} />
              কপি করুন
            </button>
          </div>
        </div>
      )}

      {/* Error Banner */}
      {errorBanner && (
        <div
          role="alert"
          className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 text-sm flex items-start justify-between gap-3"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle size={18} className="shrink-0 mt-0.5 text-rose-600" />
            <span className="leading-relaxed">{errorBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="p-1 rounded-lg hover:bg-rose-100 text-rose-700 shrink-0"
            aria-label="বন্ধ করুন"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* Security & Phase 4 Scope Notice */}
      <div className="p-3.5 rounded-2xl bg-white border border-gray-200/80 text-xs text-gray-600 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-start sm:items-center gap-2">
          <ShieldCheck size={16} className="text-emerald-600 shrink-0 mt-0.5 sm:mt-0" />
          <span>
            পেজ টোকেন সম্পূর্ণভাবে সার্ভারে AES-256-GCM এনক্রিপ্ট করে সংরক্ষিত থাকে — ব্রাউজার বা Firestore-এ কখনো পাঠানো হয় না। AI অটো-রিপ্লাই Phase 5-এ চালু হবে।
          </span>
        </div>
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-gray-100 text-gray-600 font-semibold whitespace-nowrap shrink-0 self-start sm:self-center">
          <KeyRound size={12} />
          Graph {metaConfig?.graphApiVersion || 'v22.0'}
        </span>
      </div>

      {/* B. Available Pages Selection (Shown after successful Meta OAuth) */}
      {pendingSelection && pendingSelection.hasPendingSelection && (
        <section className="bg-white rounded-2xl border-2 border-[#1877F2]/30 p-5 space-y-4 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-gray-900">সংযোগের জন্য Facebook Page নির্বাচন করুন</h2>
              <p className="text-xs text-gray-500 mt-0.5">
                আপনি এক বা একাধিক পেজ নির্বাচন করতে পারেন। শুধুমাত্র নির্বাচিত পেজগুলোর টোকেন নিরাপদে সংরক্ষণ করা হবে।
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setPendingSelection(null);
                setSelectedPageIds([]);
              }}
              className="text-xs font-semibold text-gray-500 hover:text-gray-800 self-start sm:self-center"
            >
              বাতিল করুন
            </button>
          </div>

          {/* Permissions status */}
          {(pendingSelection.missingPermissions.length > 0 ||
            pendingSelection.declinedPermissions.length > 0) && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
              <div className="font-bold">কিছু Facebook পারমিশন পাওয়া যায়নি:</div>
              <div>
                অনুপস্থিত/প্রত্যাখ্যাত:{' '}
                <span className="font-mono font-semibold">
                  {Array.from(
                    new Set([
                      ...pendingSelection.missingPermissions,
                      ...pendingSelection.declinedPermissions,
                    ])
                  ).join(', ')}
                </span>
              </div>
              <p className="text-amber-800">
                পূর্ণাঙ্গ Messenger অটোমেশনের জন্য অনুগ্রহ করে পুনরায় Connect করে সকল পারমিশন অনুমোদন করুন।
              </p>
            </div>
          )}

          {pendingSelection.pages.length === 0 ? (
            <div className="rounded-xl border border-dashed border-gray-200 p-8 text-center text-sm text-gray-500">
              এই অ্যাকাউন্টে সংযোগ করার মতো কোনো Facebook Page পাওয়া যায়নি।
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
                        ? 'border-gray-200 bg-gray-50 opacity-70 cursor-not-allowed'
                        : checked
                        ? 'border-[#1877F2] bg-blue-50/40 cursor-pointer'
                        : 'border-gray-200 hover:bg-gray-50 cursor-pointer'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={disabled}
                      onChange={() => toggleSelectPage(page)}
                      className="mt-1 h-4 w-4 accent-[#1877F2] shrink-0"
                    />
                    {page.pagePicture ? (
                      <img
                        src={page.pagePicture}
                        alt={page.pageName}
                        className="w-11 h-11 rounded-full object-cover border border-gray-200 shrink-0"
                      />
                    ) : (
                      <div className="w-11 h-11 rounded-full bg-blue-100 text-[#1877F2] flex items-center justify-center shrink-0">
                        <FacebookIcon className="w-5 h-5" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-bold text-gray-900 truncate">
                          {page.pageName}
                        </span>
                        {page.alreadyConnectedByMe && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700">
                            ইতিমধ্যেই সংযুক্ত
                          </span>
                        )}
                        {page.connectedByOtherTenant && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-rose-50 text-rose-700">
                            অন্য অ্যাকাউন্টে যুক্ত
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-gray-500">
                        {page.pageCategory} · ID: <span className="font-mono">{page.pageId}</span>
                      </div>
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {page.pageTasks.length > 0 ? (
                          page.pageTasks.slice(0, 5).map((task) => (
                            <span
                              key={task}
                              className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-gray-100 text-gray-600"
                            >
                              {task}
                            </span>
                          ))
                        ) : (
                          <span className="text-[10px] text-rose-600 font-medium">
                            কোনো Page Task পাওয়া যায়নি
                          </span>
                        )}
                      </div>
                      {!page.hasRequiredTasks && (
                        <div className="text-[11px] text-rose-600 font-medium">
                          প্রয়োজনীয় MESSAGING/MANAGE অ্যাক্সেস নেই।
                        </div>
                      )}
                    </div>
                  </label>
                );
              })}
            </div>
          )}

          {pendingSelection.pages.length > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-gray-100">
              <span className="text-xs text-gray-600">
                নির্বাচিত: <span className="font-bold text-gray-900">{selectedPageIds.length}</span>টি পেজ
              </span>
              <button
                type="button"
                disabled={selectedPageIds.length === 0 || submittingSelection}
                onClick={() => void handleConnectSelected()}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold disabled:opacity-60"
              >
                {submittingSelection ? (
                  <RefreshCw size={15} className="animate-spin" />
                ) : (
                  <CheckCircle2 size={16} />
                )}
                {submittingSelection ? 'সংযুক্ত হচ্ছে...' : 'নির্বাচিত পেজগুলো সংযুক্ত করুন'}
              </button>
            </div>
          )}
        </section>
      )}

      {/* C. Connected Facebook Pages List */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-gray-900">সংযুক্ত Facebook পেজসমূহ</h2>
          {currentUser && (
            <button
              type="button"
              onClick={() => void loadConnectedData()}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-600 hover:text-[#D9571A]"
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              রিফ্রেশ
            </button>
          )}
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="h-44 rounded-2xl bg-white border border-gray-200 skeleton-shimmer" />
            <div className="h-44 rounded-2xl bg-white border border-gray-200 skeleton-shimmer" />
          </div>
        ) : !currentUser ? (
          <div className="bg-white rounded-2xl border border-dashed border-gray-200 p-8 text-center space-y-2">
            <FacebookIcon className="w-8 h-8 mx-auto text-[#1877F2]/60" />
            <div className="text-sm font-bold text-gray-900">
              আসল Facebook Page সংযোগ দেখতে লগইন করুন
            </div>
            <p className="text-xs text-gray-500">
              প্রতিটি ব্যবসার Facebook পেজ ও এনক্রিপ্টেড টোকেন সম্পূর্ণ আলাদাভাবে সংরক্ষিত থাকে।
            </p>
          </div>
        ) : connectedPages.length === 0 ? (
          <div className="bg-white rounded-2xl border border-dashed border-gray-200 p-10 text-center space-y-3">
            <div className="w-12 h-12 mx-auto rounded-full bg-blue-50 text-[#1877F2] flex items-center justify-center">
              <FacebookIcon className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <div className="text-sm font-bold text-gray-900">এখনো কোনো Facebook Page সংযুক্ত নেই</div>
              <p className="text-xs text-gray-500 max-w-md mx-auto">
                উপরের “Facebook Page Connect করুন” বাটনে ক্লিক করে Meta-এর মাধ্যমে আপনার পরিচালিত পেজগুলো নিরাপদে যুক্ত করুন।
              </p>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {connectedPages.map((page) => {
              const st = STATUS_META[page.connectionStatus];
              const isDisconnected = page.connectionStatus === 'Disconnected';
              const needsReauth =
                page.connectionStatus === 'Token Expired' ||
                page.connectionStatus === 'Reauthorization Required' ||
                page.connectionStatus === 'Permission Missing' ||
                isDisconnected;

              return (
                <div
                  key={page.pageId}
                  className="bg-white rounded-2xl border border-gray-200/90 p-5 flex flex-col justify-between gap-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3.5 min-w-0">
                      {page.pagePicture ? (
                        <img
                          src={page.pagePicture}
                          alt={page.pageName}
                          className="w-12 h-12 rounded-full object-cover border border-gray-200 shrink-0"
                        />
                      ) : (
                        <ChannelGlyph channel="facebook" size="lg" />
                      )}
                      <div className="min-w-0">
                        <h3 className="text-base font-bold text-gray-900 truncate">{page.pageName}</h3>
                        <p className="text-xs text-gray-500 truncate">
                          {page.pageCategory} · ID: <span className="font-mono">{page.pageId}</span>
                        </p>
                      </div>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full border shrink-0 whitespace-nowrap ${st.badgeCls}`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${st.dotCls}`} />
                      {st.labelBn}
                    </span>
                  </div>

                  {/* Token health & AI Agent status */}
                  <div className="rounded-xl bg-gray-50 border border-gray-100 p-3 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-gray-500 inline-flex items-center gap-1">
                        <Clock size={12} /> টোকেন মেয়াদ:
                      </span>
                      <span className="font-semibold text-gray-800">
                        {formatDateBn(page.tokenExpiresAt)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-gray-500">সর্বশেষ যাচাই:</span>
                      <span className="font-medium text-gray-700">
                        {formatDateBn(page.lastTokenValidationAt)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-gray-500">সংযুক্ত তারিখ:</span>
                      <span className="font-medium text-gray-700">
                        {formatDateBn(page.connectedAt)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-gray-200/70">
                      <span className="text-gray-500 inline-flex items-center gap-1">
                        <Lock size={12} /> AI এজেন্ট স্ট্যাটাস:
                      </span>
                      <span className="font-semibold text-gray-600">
                        নিষ্ক্রিয় (Phase 5-এ চালু হবে)
                      </span>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="pt-2 border-t border-gray-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      {!isDisconnected && (
                        <button
                          type="button"
                          disabled={validatingPageId === page.pageId}
                          onClick={() => void handleValidateToken(page)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 bg-white hover:bg-gray-50 font-semibold text-gray-700 disabled:opacity-60"
                        >
                          <RefreshCw
                            size={12}
                            className={validatingPageId === page.pageId ? 'animate-spin' : ''}
                          />
                          টোকেন যাচাই করুন
                        </button>
                      )}
                      {needsReauth && (
                        <button
                          type="button"
                          onClick={() => void handleStartOAuth()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1877F2] hover:bg-[#1465D0] text-white font-semibold"
                        >
                          পুনরায় সংযোগ
                        </button>
                      )}
                    </div>

                    {!isDisconnected && (
                      <button
                        type="button"
                        onClick={() => setDisconnectTarget(page)}
                        className="inline-flex items-center gap-1 font-semibold text-rose-600 hover:text-rose-700 px-2 py-1"
                      >
                        <Unlink size={13} />
                        ডিসকানেক্ট
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Preserved Other Channels (Instagram / WhatsApp roadmap cards) */}
      {otherChannels.length > 0 && (
        <section className="space-y-3 pt-2">
          <h2 className="text-base font-bold text-gray-900">
            অন্যান্য চ্যানেল
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {otherChannels.map((ch) => (
              <div
                key={ch.id}
                className="bg-white rounded-2xl border border-gray-200/90 p-5 flex flex-col justify-between gap-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <ChannelGlyph channel={ch.platform} size="lg" />
                    <div className="min-w-0">
                      <h3 className="text-base font-bold text-gray-900 truncate">{ch.name}</h3>
                      <p className="text-xs text-gray-500 truncate">{ch.handle}</p>
                    </div>
                  </div>
                  <span
                    className={`text-xs font-semibold px-2.5 py-1 rounded-full shrink-0 ${
                      ch.connected
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-gray-100 text-gray-600'
                    }`}
                  >
                    {ch.connected ? 'সংযুক্ত' : 'কানেক্ট করা নেই'}
                  </span>
                </div>

                {ch.connected ? (
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-gray-200 bg-gray-50/60">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-800">
                        <MessageSquare size={14} className="text-[#1D74F5]" />
                        ইনবক্স AI
                      </span>
                      <ToggleSwitch
                        checked={ch.inboxReplyEnabled}
                        onChange={(val) => handleToggleChannelPreview(ch.id, val)}
                        tone="blue"
                        size="sm"
                        label={`Toggle Inbox for ${ch.name}`}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-gray-200 bg-gray-50/40 opacity-75">
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-500">
                        <Lock size={13} />
                        কমেন্ট রিপ্লাই
                      </span>
                      <ToggleSwitch checked={false} onChange={() => {}} disabled size="sm" />
                    </div>
                  </div>
                ) : (
                  <div className="pt-3 border-t border-gray-100 flex items-center justify-between gap-3">
                    <span className="text-xs text-gray-500">{ch.statusNote}</span>
                    {(ch.platform === 'instagram' || ch.platform === 'whatsapp') && (
                      <button
                        type="button"
                        onClick={() => setChannelInfoModal(ch.platform === 'instagram' ? 'instagram' : 'whatsapp')}
                        className="px-4 py-2 rounded-full border border-[#D9571A]/40 text-[#D9571A] hover:bg-[#FFF5EE] text-xs font-semibold whitespace-nowrap"
                      >
                        বিস্তারিত
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Disconnect Confirmation Modal */}
      {disconnectTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-[3px] modal-backdrop-enter">
          <div className="bg-white rounded-2xl border border-gray-200 max-w-md w-full p-6 shadow-xl space-y-4 modal-panel-enter">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                <Trash2 size={18} />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-gray-900">
                  “{disconnectTarget.pageName}” ডিসকানেক্ট করবেন?
                </h3>
                <p className="text-sm text-gray-600 leading-relaxed">
                  ডিসকানেক্ট করলে এই পেজের সংরক্ষিত এনক্রিপ্টেড টোকেন স্থায়ীভাবে মুছে ফেলা হবে। আপনার প্রোডাক্ট ক্যাটালগ, নলেজ বেস এবং অন্যান্য সংযুক্ত পেজ সম্পূর্ণ নিরাপদ থাকবে।
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={disconnecting}
                onClick={() => setDisconnectTarget(null)}
                className="px-4 py-2 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700 hover:bg-gray-50"
              >
                বাতিল
              </button>
              <button
                type="button"
                disabled={disconnecting}
                onClick={() => void handleConfirmDisconnect()}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold disabled:opacity-60"
              >
                {disconnecting ? 'ডিসকানেক্ট হচ্ছে...' : 'হ্যাঁ, ডিসকানেক্ট করুন'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Instagram / WhatsApp Future Phase Modal */}
      {channelInfoModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-[3px] modal-backdrop-enter">
          <div className="bg-white rounded-2xl border border-gray-200 max-w-md w-full p-6 shadow-xl modal-panel-enter">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-lg font-bold text-gray-900">
                {channelInfoModal === 'instagram'
                  ? 'Instagram সংযোগ (পরবর্তী আপডেট)'
                  : 'WhatsApp সংযোগ (পরবর্তী আপডেট)'}
              </h3>
              <button
                type="button"
                onClick={() => setChannelInfoModal(null)}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100"
                aria-label="বন্ধ করুন"
              >
                <X size={18} />
              </button>
            </div>
            <p className="text-sm text-gray-600 leading-relaxed mb-4">
              বর্তমানে অফিসিয়াল Facebook Page OAuth ও Messenger Webhook সংযোগ সক্রিয় রয়েছে। Instagram ও WhatsApp Business API শীঘ্রই যুক্ত হবে।
            </p>
            <button
              type="button"
              onClick={() => setChannelInfoModal(null)}
              className="w-full py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold"
            >
              বুঝেছি
            </button>
          </div>
        </div>
      )}

      <MetaChannelReadinessPanel />
    </div>
  );
}
