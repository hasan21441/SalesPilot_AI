import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Sparkles,
  Unlink,
  Webhook,
  XCircle,
} from 'lucide-react';
import { ToggleSwitch } from '../ToggleSwitch';
import type {
  ConnectedFacebookPage,
  FacebookConnectionStatus,
  PageWebhookStatus,
} from '../../types/meta';
import type { LivePageConversationStats } from '../../services/messengerClient';

interface FacebookPageCardProps {
  page: ConnectedFacebookPage;
  stats?: LivePageConversationStats;
  webhookStatus?: PageWebhookStatus;
  lastSyncedAt: string;
  bn: boolean;
  validating: boolean;
  togglingAI: boolean;
  subscribingWebhook: boolean;
  connectingOAuth: boolean;
  onOpenSettings: (page: ConnectedFacebookPage) => void;
  onValidateToken: (page: ConnectedFacebookPage) => void;
  onSubscribeWebhook: (page: ConnectedFacebookPage) => void;
  onToggleAI: (page: ConnectedFacebookPage, next: boolean) => void;
  onReconnect: () => void;
  onDisconnect: (page: ConnectedFacebookPage) => void;
  onCopyPageId: (pageId: string) => void;
}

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

function formatDateTime(iso: string, bn: boolean): string {
  if (!iso || iso === 'unknown') return bn ? 'উল্লেখ নেই' : 'Unknown';
  if (iso === 'never_reported') return bn ? 'Meta মেয়াদ দেয়নি' : 'Not reported';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(bn ? 'bn-BD' : 'en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatDateOnly(iso: string, bn: boolean): string {
  if (!iso || iso === 'unknown') return bn ? 'অজানা' : 'Unknown';
  if (iso === 'never_reported') return bn ? 'Meta মেয়াদ দেয়নি' : 'Not reported';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(bn ? 'bn-BD' : 'en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function FacebookAvatar({ picture, name }: { picture: string; name: string }) {
  const [imgFailed, setImgFailed] = useState(false);

  if (picture && !imgFailed) {
    return (
      <img
        src={picture}
        alt={name}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className="w-12 h-12 rounded-xl object-cover border border-gray-200 dark:border-gray-700 shrink-0 bg-gray-100 dark:bg-gray-800"
      />
    );
  }

  return (
    <div className="w-12 h-12 rounded-xl bg-[#1877F2]/10 text-[#1877F2] dark:bg-[#1877F2]/20 flex items-center justify-center shrink-0">
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="w-6 h-6">
        <path d="M22 12.06C22 6.504 17.523 2 12 2S2 6.504 2 12.06c0 5.022 3.657 9.184 8.438 9.94v-7.03H7.898v-2.91h2.54V9.845c0-2.522 1.492-3.915 3.777-3.915 1.094 0 2.238.197 2.238.197v2.476h-1.26c-1.243 0-1.63.775-1.63 1.57v1.887h2.773l-.443 2.91h-2.33V22C18.343 21.244 22 17.082 22 12.06Z" />
      </svg>
    </div>
  );
}

export function FacebookPageCard({
  page,
  stats,
  webhookStatus,
  lastSyncedAt,
  bn,
  validating,
  togglingAI,
  subscribingWebhook,
  connectingOAuth,
  onOpenSettings,
  onValidateToken,
  onSubscribeWebhook,
  onToggleAI,
  onReconnect,
  onDisconnect,
  onCopyPageId,
}: FacebookPageCardProps) {
  const [copiedId, setCopiedId] = useState(false);

  const st = STATUS_DISPLAY[page.connectionStatus];
  const isDisconnected = page.connectionStatus === 'Disconnected';
  const isConnected = page.connectionStatus === 'Connected';
  const needsAttention = !isConnected && !isDisconnected;
  const webhookSubscribed = Boolean(webhookStatus?.subscribed);

  const handleCopy = () => {
    onCopyPageId(page.pageId);
    setCopiedId(true);
    window.setTimeout(() => setCopiedId(false), 1600);
  };

  return (
    <article className="bg-white dark:bg-[#171A21] rounded-2xl border border-gray-200/90 dark:border-gray-800 hover:border-gray-300 dark:hover:border-gray-700 transition-colors p-5 flex flex-col justify-between gap-4">
      {/* Header: Avatar, Name, Category, Copyable ID, Honest Status */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3.5 min-w-0">
          <FacebookAvatar picture={page.pagePicture} name={page.pageName} />
          <div className="min-w-0">
            <h3 className="text-base font-bold text-gray-900 dark:text-gray-100 truncate">
              {page.pageName}
            </h3>
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-gray-500 dark:text-gray-400 mt-0.5">
              <span className="truncate">{page.pageCategory || 'Facebook Page'}</span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={handleCopy}
                title={bn ? 'Page ID কপি করুন' : 'Copy Page ID'}
                className="inline-flex items-center gap-1 font-mono text-[11px] hover:text-[#D9571A] tabular-nums"
              >
                {page.pageId}
                {copiedId ? (
                  <Check size={11} className="text-emerald-600" />
                ) : (
                  <Copy size={11} />
                )}
              </button>
            </div>
          </div>
        </div>

        <span
          className={`inline-flex items-center gap-1 text-xs font-semibold shrink-0 whitespace-nowrap pt-0.5 ${st.textCls}`}
        >
          {st.kind === 'ok' && <CheckCircle2 size={14} />}
          {st.kind === 'warn' && <AlertTriangle size={14} />}
          {st.kind === 'off' && <XCircle size={14} />}
          {bn ? st.labelBn : st.labelEn}
        </span>
      </div>

      {/* Real-time Metrics Strip (flat hairline dividers, zero nested boxes) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3.5 border-t border-gray-100 dark:border-gray-800">
        <div>
          <div className="text-[11px] text-gray-500 dark:text-gray-400">
            {bn ? 'মোট চ্যাট' : 'Conversations'}
          </div>
          <div className="text-base font-bold text-gray-900 dark:text-gray-100 tabular-nums mt-0.5">
            {stats?.totalConversations ?? 0}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-gray-500 dark:text-gray-400">
            {bn ? 'অপঠিত' : 'Unread'}
          </div>
          <div
            className={`text-base font-bold tabular-nums mt-0.5 ${
              (stats?.unreadCount ?? 0) > 0
                ? 'text-[#D9571A]'
                : 'text-gray-900 dark:text-gray-100'
            }`}
          >
            {stats?.unreadCount ?? 0}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-gray-500 dark:text-gray-400">
            {bn ? 'শেষ অ্যাক্টিভিটি' : 'Last Activity'}
          </div>
          <div className="text-xs font-semibold text-gray-800 dark:text-gray-200 tabular-nums mt-1 truncate">
            {stats?.lastActivityAt ? formatDateTime(stats.lastActivityAt, bn) : '—'}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-gray-500 dark:text-gray-400">
            {bn ? 'শেষ সিঙ্ক' : 'Last Sync'}
          </div>
          <div className="text-xs font-semibold text-gray-800 dark:text-gray-200 tabular-nums mt-1 truncate">
            {lastSyncedAt ? formatDateTime(lastSyncedAt, bn) : '—'}
          </div>
        </div>
      </div>

      {/* Health Rows (hairline-divided, clean unboxed metadata) */}
      <div className="divide-y divide-gray-100 dark:divide-gray-800 border-t border-gray-100 dark:border-gray-800 text-xs">
        <div className="py-2.5 flex items-center justify-between gap-2">
          <span className="text-gray-500 dark:text-gray-400 inline-flex items-center gap-1.5">
            <ShieldCheck size={13} className="text-gray-400" />
            {bn ? 'টোকেন স্বাস্থ্য' : 'Token Verification'}
          </span>
          <span className="text-right font-medium text-gray-800 dark:text-gray-200 tabular-nums">
            {formatDateOnly(page.tokenExpiresAt, bn)}
            {page.lastTokenValidationAt ? (
              <span className="text-gray-400 dark:text-gray-500 font-normal">
                {' '}
                · {bn ? 'যাচাই:' : 'Checked:'} {formatDateOnly(page.lastTokenValidationAt, bn)}
              </span>
            ) : null}
          </span>
        </div>

        <div className="py-2.5 flex items-center justify-between gap-2">
          <span className="text-gray-500 dark:text-gray-400 inline-flex items-center gap-1.5">
            <Webhook size={13} className="text-gray-400" />
            {bn ? 'Webhook স্ট্যাটাস' : 'Webhook Status'}
          </span>
          {isDisconnected ? (
            <span className="text-gray-400 font-medium">{bn ? 'বিচ্ছিন্ন' : 'Not Connected'}</span>
          ) : !webhookStatus ? (
            <span className="text-gray-400 font-medium">{bn ? 'যাচাই হচ্ছে...' : 'Checking...'}</span>
          ) : webhookSubscribed ? (
            <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 size={13} />
              {bn ? 'সক্রিয়' : 'Active'}
              {webhookStatus.fields.length > 0 && (
                <span className="text-[11px] font-mono font-normal text-gray-400 dark:text-gray-500 ml-1 hidden sm:inline">
                  ({webhookStatus.fields.slice(0, 2).join(', ')})
                </span>
              )}
            </span>
          ) : (
            <div className="inline-flex items-center gap-2">
              <span className="text-amber-700 dark:text-amber-400 font-semibold">
                {bn ? 'সক্রিয় নয়' : 'Webhook Not Active'}
              </span>
              <button
                type="button"
                disabled={subscribingWebhook}
                onClick={() => onSubscribeWebhook(page)}
                className="text-xs font-semibold text-[#D9571A] hover:underline disabled:opacity-60 whitespace-nowrap"
              >
                {subscribingWebhook
                  ? bn
                    ? 'চালু হচ্ছে...'
                    : 'Enabling...'
                  : bn
                  ? 'চালু করুন'
                  : 'Enable Webhook'}
              </button>
            </div>
          )}
        </div>

        <div className="py-2.5 flex items-center justify-between gap-2">
          <span className="text-gray-700 dark:text-gray-200 font-medium inline-flex items-center gap-1.5">
            <Sparkles
              size={13}
              className={!isDisconnected && page.aiAgentEnabled ? 'text-emerald-600' : 'text-gray-400'}
            />
            {bn ? 'AI Sales Agent (অটো-রিপ্লাই)' : 'AI Sales Agent Auto-Reply'}
          </span>
          <div className="flex items-center gap-2.5">
            <span
              className={`font-semibold whitespace-nowrap ${
                isConnected && page.aiAgentEnabled
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-gray-500 dark:text-gray-400'
              }`}
            >
              {isConnected && page.aiAgentEnabled
                ? bn
                  ? 'চালু'
                  : 'Active'
                : bn
                ? 'বন্ধ'
                : 'Off'}
            </span>
            <ToggleSwitch
              checked={isConnected && page.aiAgentEnabled}
              disabled={!isConnected || togglingAI}
              onChange={(val) => onToggleAI(page, val)}
              tone="emerald"
              size="sm"
              label={`Toggle AI Sales Agent for ${page.pageName}`}
            />
          </div>
        </div>
      </div>

      {/* Action Footer */}
      <div className="pt-3 border-t border-gray-100 dark:border-gray-800 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          {!isDisconnected && (
            <button
              type="button"
              onClick={() => onOpenSettings(page)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#FBCBB0] dark:border-[#D9571A]/40 bg-[#FFF5EE] dark:bg-[#D9571A]/10 hover:bg-[#FDE7D8] dark:hover:bg-[#D9571A]/20 font-semibold text-[#D9571A] whitespace-nowrap"
            >
              <Sliders size={12} />
              {bn ? 'AI সেটিংস' : 'AI Settings'}
            </button>
          )}
          {!isDisconnected && (
            <button
              type="button"
              disabled={validating}
              onClick={() => onValidateToken(page)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#11141B] hover:bg-gray-50 dark:hover:bg-gray-800 font-semibold text-gray-700 dark:text-gray-200 disabled:opacity-60 whitespace-nowrap"
            >
              <RefreshCw size={12} className={validating ? 'animate-spin' : ''} />
              {bn ? 'টোকেন যাচাই' : 'Verify Token'}
            </button>
          )}
          <button
            type="button"
            disabled={connectingOAuth}
            onClick={onReconnect}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold disabled:opacity-60 whitespace-nowrap ${
              needsAttention || isDisconnected
                ? 'bg-[#1877F2] hover:bg-[#1465D0] text-white'
                : 'border border-blue-200 dark:border-blue-900/60 bg-blue-50/70 dark:bg-blue-950/40 hover:bg-blue-100/70 text-[#1877F2] dark:text-blue-400'
            }`}
          >
            {isDisconnected
              ? bn
                ? 'পুনরায় সংযোগ দিন'
                : 'Reconnect'
              : bn
              ? 'রি-অথ'
              : 'Reconnect'}
          </button>
        </div>

        {!isDisconnected && (
          <button
            type="button"
            onClick={() => onDisconnect(page)}
            className="inline-flex items-center gap-1 font-semibold text-rose-600 dark:text-rose-400 hover:text-rose-700 px-2 py-1 whitespace-nowrap"
          >
            <Unlink size={13} />
            {bn ? 'ডিসকানেক্ট' : 'Disconnect'}
          </button>
        )}
      </div>
    </article>
  );
}
