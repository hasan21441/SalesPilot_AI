import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Radio,
  RefreshCw,
  Save,
  Trash2,
  Zap,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  fetchSuperAdminAISettings,
  fetchSuperAdminApiCredentials,
  fetchSuperAdminLiveBackendStatus,
  saveSuperAdminAISettings,
  saveSuperAdminApiCredentials,
  testSuperAdminApiCredential,
  type AIProviderId,
  type AIProviderSettingsStatus,
  type LiveBackendServiceStatus,
  type PlatformCredentialKey,
  type PlatformCredentialsPayload,
  type SafeCredentialFieldStatus,
} from '../../services/superAdminClient';

type CredentialGroup = 'ai' | 'meta' | 'uddoktapay' | 'bkash';

const GROQ_MODEL_PRESETS = [
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
];

interface BackendApiHubProps {
  user: User;
  bn: boolean;
  showToast: (msg: string, type?: 'success' | 'info' | 'warning') => void;
  onStatusSynced?: () => void;
}

export function BackendApiHub({ user, bn, showToast, onStatusSynced }: BackendApiHubProps) {
  const [loadingVault, setLoadingVault] = useState(true);
  const [credsPayload, setCredsPayload] = useState<PlatformCredentialsPayload | null>(null);
  const [credsError, setCredsError] = useState('');
  const [aiSettings, setAISettings] = useState<AIProviderSettingsStatus | null>(null);

  // Real-time live probe state
  const [probingLive, setProbingLive] = useState(false);
  const [liveError, setLiveError] = useState('');
  const [liveCheckedAt, setLiveCheckedAt] = useState<string>('');
  const [liveServices, setLiveServices] = useState<LiveBackendServiceStatus[]>([]);
  const [autoMonitor, setAutoMonitor] = useState(true);

  // Vault editing state
  const [activeGroup, setActiveGroup] = useState<CredentialGroup>('ai');
  const [revealedKeys, setRevealedKeys] = useState<Set<PlatformCredentialKey>>(new Set());
  const [credDrafts, setCredDrafts] = useState<Partial<Record<PlatformCredentialKey, string>>>({});
  const [clearKeys, setClearKeys] = useState<Set<PlatformCredentialKey>>(new Set());
  const [credReason, setCredReason] = useState('');
  const [savingCreds, setSavingCreds] = useState(false);

  // Individual group test & AI routing state
  const [testingTarget, setTestingTarget] = useState<string | null>(null);
  const [testMessages, setTestMessages] = useState<
    Record<string, { ok: boolean; text: string; latencyMs?: number }>
  >({});
  const [savingAI, setSavingAI] = useState(false);
  const [aiReason, setAIReason] = useState('');
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  const loadVaultAndAI = useCallback(async () => {
    setLoadingVault(true);
    setCredsError('');
    try {
      const [credsRes, aiRes] = await Promise.all([
        fetchSuperAdminApiCredentials(user).catch((err: unknown) => {
          setCredsError(
            err instanceof Error
              ? err.message
              : 'API ভল্ট লোড করা যায়নি। পেজ রিফ্রেশ করে আবার চেষ্টা করুন।'
          );
          return null;
        }),
        fetchSuperAdminAISettings(user).catch(() => null),
      ]);
      if (credsRes) {
        setCredsPayload(credsRes);
        if (credsRes.readiness?.ai) {
          setAISettings(credsRes.readiness.ai);
        }
      }
      if (aiRes?.settings) {
        setAISettings(aiRes.settings);
      }
    } finally {
      setLoadingVault(false);
    }
  }, [user]);

  const runLiveProbe = useCallback(
    async (silent = false) => {
      if (!silent) setProbingLive(true);
      setLiveError('');
      try {
        const res = await fetchSuperAdminLiveBackendStatus(user);
        setLiveServices(res.services);
        setLiveCheckedAt(res.checkedAt);
      } catch (err: unknown) {
        setLiveError(
          err instanceof Error ? err.message : 'লাইভ কানেকশন স্ট্যাটাস যাচাই করা যায়নি।'
        );
      } finally {
        setProbingLive(false);
      }
    },
    [user]
  );

  useEffect(() => {
    void loadVaultAndAI();
    void runLiveProbe(false);
  }, [loadVaultAndAI, runLiveProbe]);

  useEffect(() => {
    if (!autoMonitor) return;
    const timer = window.setInterval(() => {
      void runLiveProbe(true);
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [autoMonitor, runLiveProbe]);

  const handleTestTarget = async (
    target: 'groq' | 'openai' | 'gemini' | 'meta' | 'uddoktapay' | 'bkash'
  ) => {
    setTestingTarget(target);
    try {
      const res = await testSuperAdminApiCredential(user, target);
      setTestMessages((prev) => ({
        ...prev,
        [target]: { ok: res.ok, text: res.message, latencyMs: res.latencyMs },
      }));
      showToast(res.message, res.ok ? 'success' : 'warning');
      void runLiveProbe(true);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'সংযোগ টেস্ট ব্যর্থ হয়েছে।';
      setTestMessages((prev) => ({ ...prev, [target]: { ok: false, text: msg } }));
      showToast(msg, 'warning');
    } finally {
      setTestingTarget(null);
    }
  };

  const handleSaveCredentials = async (e: React.FormEvent, activateGroqIfSaved = false) => {
    e.preventDefault();
    const valuesToSend: Partial<Record<PlatformCredentialKey, string>> = {};
    for (const [k, v] of Object.entries(credDrafts)) {
      if (typeof v === 'string' && v.trim()) {
        valuesToSend[k as PlatformCredentialKey] = v.trim();
      }
    }
    const keysToClear = Array.from(clearKeys);
    if (Object.keys(valuesToSend).length === 0 && keysToClear.length === 0) {
      showToast(
        bn ? 'সংরক্ষণের জন্য কোনো নতুন মান বা পরিবর্তন দেওয়া হয়নি।' : 'No credential changes to save.',
        'warning'
      );
      return;
    }

    setSavingCreds(true);
    try {
      const res = await saveSuperAdminApiCredentials(user, {
        values: valuesToSend,
        clearKeys: keysToClear,
        reason: credReason.trim() || 'Admin Panel backend API setup update',
      });
      setCredsPayload({
        ok: true,
        usingEnvEncryptionKey: res.usingEnvEncryptionKey,
        fields: res.fields,
        readiness: res.readiness,
      });
      if (res.readiness?.ai) {
        setAISettings(res.readiness.ai);
      }

      // If user saved a new GROQ_API_KEY while in AI tab and Groq wasn't active yet, offer seamless activation when requested
      if (activateGroqIfSaved && valuesToSend.GROQ_API_KEY && aiSettings && aiSettings.activeProvider !== 'groq') {
        const aiRes = await saveSuperAdminAISettings(user, {
          activeProvider: 'groq',
          fallbackEnabled: aiSettings.fallbackEnabled,
          fallbackProvider:
            aiSettings.fallbackEnabled && aiSettings.fallbackProvider !== 'groq'
              ? aiSettings.fallbackProvider
              : 'none',
          openaiModel: aiSettings.openaiModel,
          groqModel: aiSettings.groqModel,
          geminiModel: aiSettings.geminiModel,
          maxOutputTokens: aiSettings.maxOutputTokens,
          temperature: aiSettings.temperature,
          timeoutMs: aiSettings.timeoutMs,
          maxRetries: aiSettings.maxRetries,
          reason: 'Auto-activated Groq after saving GROQ_API_KEY',
        });
        setAISettings(aiRes.settings);
      }

      setCredDrafts({});
      setClearKeys(new Set());
      setCredReason('');
      setTestMessages({});
      showToast(
        bn
          ? 'API ক্রেডেনশিয়াল এনক্রিপ্টেড ভল্টে সংরক্ষিত হয়েছে — লাইভ স্ট্যাটাস আপডেট হচ্ছে।'
          : 'Credentials encrypted & saved. Refreshing live status.'
      );
      await runLiveProbe(false);
      onStatusSynced?.();
    } catch (err: unknown) {
      showToast(
        err instanceof Error ? err.message : 'API ক্রেডেনশিয়াল সংরক্ষণ করা যায়নি।',
        'warning'
      );
    } finally {
      setSavingCreds(false);
    }
  };

  const handleSaveAI = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiSettings) return;
    setSavingAI(true);
    try {
      const res = await saveSuperAdminAISettings(user, {
        activeProvider: aiSettings.activeProvider,
        fallbackEnabled: aiSettings.fallbackEnabled,
        fallbackProvider: aiSettings.fallbackEnabled ? aiSettings.fallbackProvider : 'none',
        openaiModel: aiSettings.openaiModel,
        groqModel: aiSettings.groqModel,
        geminiModel: aiSettings.geminiModel,
        maxOutputTokens: aiSettings.maxOutputTokens,
        temperature: aiSettings.temperature,
        timeoutMs: aiSettings.timeoutMs,
        maxRetries: aiSettings.maxRetries,
        reason: aiReason.trim() || 'Admin Panel updated AI provider routing',
      });
      setAISettings(res.settings);
      setAIReason('');
      showToast(bn ? 'AI প্রোভাইডার ও মডেল সেটিংস সংরক্ষিত হয়েছে।' : 'AI routing settings saved.');
      void runLiveProbe(true);
      onStatusSynced?.();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'AI সেটিংস সংরক্ষণ ব্যর্থ হয়েছে।', 'warning');
    } finally {
      setSavingAI(false);
    }
  };

  const toggleClearKey = (key: PlatformCredentialKey) => {
    setClearKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    setCredDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const copyWebhookUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedWebhook(true);
      showToast(bn ? 'Webhook URL কপি হয়েছে।' : 'Webhook URL copied.');
      window.setTimeout(() => setCopiedWebhook(false), 2000);
    } catch {
      showToast(url, 'info');
    }
  };

  const mapServiceToGroup = (id: LiveBackendServiceStatus['id']): CredentialGroup | null => {
    if (id === 'groq' || id === 'openai' || id === 'gemini') return 'ai';
    if (id === 'meta') return 'meta';
    if (id === 'uddoktapay') return 'uddoktapay';
    if (id === 'bkash') return 'bkash';
    return null;
  };

  const fieldsForGroup: SafeCredentialFieldStatus[] =
    credsPayload?.fields.filter((f) => f.group === activeGroup) || [];

  const dirtyCount =
    Object.values(credDrafts).filter((v) => typeof v === 'string' && v.trim().length > 0).length +
    clearKeys.size;

  const connectedCount = liveServices.filter((s) => s.status === 'connected').length;
  const checkedTimeLabel = liveCheckedAt
    ? new Date(liveCheckedAt).toLocaleTimeString(bn ? 'bn-BD' : 'en-US', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : '—';

  return (
    <div className="space-y-6">
      {/* 1. Real-Time Live Backend Connection Status Grid */}
      <section className="bg-white rounded-2xl border border-gray-200/90 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
              <Radio size={20} className={probingLive ? 'animate-pulse' : ''} />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-gray-900">
                  {bn ? 'রিয়েল-টাইম ব্যাকএন্ড API কানেকশন স্ট্যাটাস' : 'Real-Time Backend Connection Status'}
                </h2>
                <span className="px-2 py-0.5 rounded-md bg-gray-100 text-gray-700 text-[11px] font-semibold tabular-nums">
                  {connectedCount}/{liveServices.length || 7} {bn ? 'সচল' : 'Connected'}
                </span>
              </div>
              <p className="text-xs text-gray-500 mt-0.5 tabular-nums">
                {bn
                  ? `সরাসরি লাইভ সার্ভার প্রোব · সর্বশেষ চেক: ${checkedTimeLabel}`
                  : `Live upstream server checks · Last checked: ${checkedTimeLabel}`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-gray-200 bg-gray-50 text-xs font-medium text-gray-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoMonitor}
                onChange={(e) => setAutoMonitor(e.target.checked)}
                className="accent-[#D9571A]"
              />
              <span>{bn ? 'লাইভ অটো-চেক (২০সে.)' : 'Auto-check (20s)'}</span>
            </label>
            <button
              type="button"
              disabled={probingLive}
              onClick={() => void runLiveProbe(false)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gray-900 hover:bg-gray-800 disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap"
            >
              <RefreshCw size={14} className={probingLive ? 'animate-spin' : ''} />
              <span>{probingLive ? (bn ? 'চেক হচ্ছে...' : 'Checking...') : bn ? 'সবগুলো লাইভ চেক' : 'Check All Live'}</span>
            </button>
          </div>
        </div>

        {liveError && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
            <AlertCircle size={15} className="shrink-0" />
            <span>{liveError}</span>
          </div>
        )}

        {probingLive && liveServices.length === 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-24 rounded-xl bg-gray-100 animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {liveServices.map((svc) => {
              const targetGroup = mapServiceToGroup(svc.id);
              const badgeStyles =
                svc.status === 'connected'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : svc.status === 'partial'
                  ? 'bg-blue-50 border-blue-200 text-blue-700'
                  : svc.status === 'error'
                  ? 'bg-rose-50 border-rose-200 text-rose-700'
                  : 'bg-amber-50 border-amber-200 text-amber-800';
              const dotClass =
                svc.status === 'connected'
                  ? 'bg-emerald-500'
                  : svc.status === 'partial'
                  ? 'bg-blue-500'
                  : svc.status === 'error'
                  ? 'bg-rose-500'
                  : 'bg-amber-400';
              const statusText =
                svc.status === 'connected'
                  ? bn
                    ? 'সংযুক্ত'
                    : 'Connected'
                  : svc.status === 'partial'
                  ? bn
                    ? 'আংশিক'
                    : 'Partial'
                  : svc.status === 'error'
                  ? bn
                    ? 'ত্রুটি'
                    : 'Error'
                  : bn
                  ? 'সেট নেই'
                  : 'Unset';

              return (
                <div
                  key={svc.id}
                  className={`rounded-xl border p-3.5 space-y-2 transition-colors ${
                    svc.status === 'connected'
                      ? 'border-emerald-200/80 bg-emerald-50/20'
                      : svc.status === 'error'
                      ? 'border-rose-200/80 bg-rose-50/20'
                      : 'border-gray-200 bg-gray-50/40'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${dotClass}`} />
                        <span className="text-xs font-bold text-gray-900 truncate">
                          {bn ? svc.labelBn : svc.label}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-gray-500 truncate mt-0.5">
                        {svc.meta}
                        {svc.active && svc.category === 'ai'
                          ? bn
                            ? ' · প্রাইমারি'
                            : ' · Primary'
                          : ''}
                      </div>
                    </div>
                    <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold shrink-0 ${badgeStyles}`}>
                      {statusText}
                    </span>
                  </div>

                  <p className="text-[11px] text-gray-600 leading-relaxed line-clamp-2 min-h-[30px]">
                    {svc.message}
                  </p>

                  <div className="flex items-center justify-between pt-1 border-t border-gray-100 text-[11px]">
                    <span className="font-mono text-gray-400 tabular-nums">{svc.latencyMs}ms</span>
                    {targetGroup && (
                      <button
                        type="button"
                        onClick={() => setActiveGroup(targetGroup)}
                        className="font-semibold text-[#D9571A] hover:underline"
                      >
                        {svc.status === 'connected'
                          ? bn
                            ? 'কনফিগ দেখুন'
                            : 'Configure'
                          : bn
                          ? 'এখন সেট করুন →'
                          : 'Set up now →'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 2. Encrypted Backend API Setup Vault */}
      {!credsPayload && credsError && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm text-amber-900">
            <span className="font-bold">{bn ? 'API ক্রেডেনশিয়াল ভল্ট লোড হয়নি:' : 'API Vault failed to load:'}</span>{' '}
            {credsError}
          </div>
          <button
            type="button"
            onClick={() => void loadVaultAndAI()}
            className="px-3.5 py-1.5 rounded-xl bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700"
          >
            {bn ? 'আবার চেষ্টা করুন' : 'Retry'}
          </button>
        </div>
      )}

      {loadingVault && !credsPayload ? (
        <div className="bg-white rounded-2xl border border-gray-200/90 p-6 space-y-3">
          <div className="h-6 w-64 bg-gray-100 rounded animate-pulse" />
          <div className="h-32 bg-gray-100 rounded-xl animate-pulse" />
        </div>
      ) : null}

      {credsPayload && (
        <form
          onSubmit={(e) => void handleSaveCredentials(e, activeGroup === 'ai')}
          className="bg-white rounded-2xl border border-gray-200/90 p-5 sm:p-6 space-y-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <KeyRound size={18} className="text-[#D9571A] mt-0.5 shrink-0" />
              <div>
                <h2 className="text-base font-bold text-gray-900">
                  {bn
                    ? 'ব্যাকএন্ড API সেটআপ ও এনক্রিপ্টেড ভল্ট (AES-256-GCM)'
                    : 'Backend API Setup & Encrypted Vault (AES-256-GCM)'}
                </h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  {bn
                    ? 'প্রয়োজনীয় সব API (Groq, OpenAI, Gemini, Meta Facebook, UddoktaPay, bKash) এখান থেকেই সেট ও আপডেট করুন।'
                    : 'Configure all server APIs (Groq, OpenAI, Gemini, Meta, UddoktaPay, bKash) securely without exposing secrets to the browser.'}
                </p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-medium">
              <Lock size={12} />
              {credsPayload.usingEnvEncryptionKey
                ? bn
                  ? 'ENV মাস্টার কী সক্রিয়'
                  : 'ENV Master Key Active'
                : bn
                ? 'সার্ভার এনক্রিপশন সক্রিয়'
                : 'Server Vault Key Active'}
            </span>
          </div>

          {/* Group Selector Tabs */}
          <div className="flex flex-wrap gap-2 border-b border-gray-100 pb-3">
            {(
              [
                {
                  id: 'ai',
                  labelBn: 'AI প্রোভাইডার (Groq / OpenAI / Gemini)',
                  labelEn: 'AI Providers (Groq / OpenAI / Gemini)',
                  ready:
                    credsPayload.readiness.ai.groqKeyConfigured ||
                    credsPayload.readiness.ai.openaiKeyConfigured ||
                    credsPayload.readiness.ai.geminiKeyConfigured,
                },
                {
                  id: 'meta',
                  labelBn: 'Meta / Facebook OAuth ও ওয়েবহুক',
                  labelEn: 'Meta / Facebook OAuth & Webhook',
                  ready: credsPayload.readiness.meta.readyToConnect,
                },
                {
                  id: 'uddoktapay',
                  labelBn: 'UddoktaPay গেটওয়ে',
                  labelEn: 'UddoktaPay Gateway',
                  ready: credsPayload.readiness.payments.uddoktapay.configured,
                },
                {
                  id: 'bkash',
                  labelBn: 'bKash টোকেনাইজড চেকআউট',
                  labelEn: 'bKash Tokenized Checkout',
                  ready: credsPayload.readiness.payments.bkash.configured,
                },
              ] as const
            ).map((tab) => {
              const active = activeGroup === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveGroup(tab.id)}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors border ${
                    active
                      ? 'bg-[#D9571A] text-white border-[#D9571A]'
                      : 'bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      active ? 'bg-white' : tab.ready ? 'bg-emerald-500' : 'bg-amber-400'
                    }`}
                  />
                  <span>{bn ? tab.labelBn : tab.labelEn}</span>
                </button>
              );
            })}
          </div>

          {/* Fields Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {fieldsForGroup.map((field) => {
              const markedClear = clearKeys.has(field.key);
              const draftVal = credDrafts[field.key];
              const displayValue =
                draftVal !== undefined
                  ? draftVal
                  : !field.isSecret
                  ? field.publicValue
                  : '';

              return (
                <div
                  key={field.key}
                  className={`p-3.5 rounded-xl border ${
                    markedClear ? 'border-rose-200 bg-rose-50/40' : 'border-gray-200 bg-gray-50/40'
                  } space-y-2`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-gray-900">
                        {bn ? field.labelBn : field.label}
                      </div>
                      <div className="text-[11px] font-mono text-gray-500">{field.key}</div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {field.configured ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-[11px] font-medium text-emerald-700">
                          <CheckCircle2 size={11} />
                          {field.source === 'admin_vault'
                            ? field.maskedHint || (bn ? 'ভল্টে সেভ' : 'Vault')
                            : field.maskedHint || (bn ? 'ENV সক্রিয়' : 'ENV')}
                        </span>
                      ) : field.source === 'default' ? (
                        <span className="px-2 py-0.5 rounded-md bg-gray-100 text-[11px] text-gray-600">
                          {bn ? 'ডিফল্ট' : 'Default'}
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-[11px] text-amber-800">
                          {bn ? 'সেট নেই' : 'Unset'}
                        </span>
                      )}

                      {field.source === 'admin_vault' && (
                        <button
                          type="button"
                          onClick={() => toggleClearKey(field.key)}
                          title={bn ? 'ভল্ট থেকে মুছুন' : 'Clear from vault'}
                          className={`p-1 rounded-md border text-[11px] ${
                            markedClear
                              ? 'bg-rose-600 text-white border-rose-600'
                              : 'bg-white text-gray-500 border-gray-200 hover:text-rose-600'
                          }`}
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="relative">
                    <input
                      type={field.isSecret && !revealedKeys.has(field.key) ? 'password' : 'text'}
                      autoComplete="new-password"
                      disabled={markedClear}
                      value={markedClear ? '' : displayValue}
                      onChange={(e) => {
                        const val = e.target.value;
                        setCredDrafts((prev) => ({ ...prev, [field.key]: val }));
                      }}
                      placeholder={
                        markedClear
                          ? bn
                            ? 'সংরক্ষণের পর মুছে ফেলা হবে'
                            : 'Will be cleared on save'
                          : field.isSecret
                          ? field.configured
                            ? `নতুন মান দিতে লিখুন (${field.maskedHint || '••••'})`
                            : field.key === 'GROQ_API_KEY'
                            ? 'gsk_xxxxxxxxxxxxxxxxxxxxxxxx'
                            : `${field.key} পেস্ট করুন...`
                          : field.key === 'UDDOKTAPAY_BASE_URL'
                          ? 'https://sandbox.uddoktapay.com'
                          : field.key === 'BKASH_BASE_URL'
                          ? 'https://tokenized.sandbox.bka.sh/v1.2.0-beta'
                          : field.key === 'META_REDIRECT_URI'
                          ? credsPayload.readiness.meta.redirectUri
                          : `${field.key} লিখুন...`
                      }
                      className={`w-full px-3 py-2 rounded-lg border border-gray-200 bg-white text-xs font-mono outline-none focus:border-[#D9571A] disabled:bg-gray-100 ${
                        field.isSecret ? 'pr-9' : ''
                      }`}
                    />
                    {field.isSecret && !markedClear && (
                      <button
                        type="button"
                        onClick={() =>
                          setRevealedKeys((prev) => {
                            const next = new Set(prev);
                            if (next.has(field.key)) next.delete(field.key);
                            else next.add(field.key);
                            return next;
                          })
                        }
                        aria-label={revealedKeys.has(field.key) ? 'Hide value' : 'Show value'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-gray-400 hover:text-gray-700"
                      >
                        {revealedKeys.has(field.key) ? <EyeOff size={14} /> : <Eye size={14} />}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Individual Test & Webhook Info Bar */}
          <div className="rounded-xl bg-gray-50 border border-gray-200/80 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-gray-700 flex items-center gap-1.5">
                <Zap size={14} className="text-[#D9571A]" />
                <span>
                  {bn
                    ? 'এক-ক্লিকে সরাসরি সংযোগ যাচাই (সেভ করার পর টেস্ট করুন)'
                    : 'Direct Connection Test (Save before testing)'}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {activeGroup === 'ai' && (
                  <>
                    <button
                      type="button"
                      disabled={testingTarget !== null}
                      onClick={() => void handleTestTarget('groq')}
                      className="px-3 py-1.5 rounded-lg border border-gray-200 bg-white hover:bg-gray-100 text-xs font-semibold text-gray-800 disabled:opacity-50"
                    >
                      {testingTarget === 'groq' ? '...' : bn ? 'Groq টেস্ট' : 'Test Groq'}
                    </button>
                    <button
                      type="button"
                      disabled={testingTarget !== null}
                      onClick={() => void handleTestTarget('openai')}
                      className="px-3 py-1.5 rounded-lg border border-gray-200 bg-white hover:bg-gray-100 text-xs font-semibold text-gray-800 disabled:opacity-50"
                    >
                      {testingTarget === 'openai' ? '...' : bn ? 'OpenAI টেস্ট' : 'Test OpenAI'}
                    </button>
                    <button
                      type="button"
                      disabled={testingTarget !== null}
                      onClick={() => void handleTestTarget('gemini')}
                      className="px-3 py-1.5 rounded-lg border border-gray-200 bg-white hover:bg-gray-100 text-xs font-semibold text-gray-800 disabled:opacity-50"
                    >
                      {testingTarget === 'gemini' ? '...' : bn ? 'Gemini টেস্ট' : 'Test Gemini'}
                    </button>
                  </>
                )}
                {activeGroup === 'meta' && (
                  <button
                    type="button"
                    disabled={testingTarget !== null}
                    onClick={() => void handleTestTarget('meta')}
                    className="px-3 py-1.5 rounded-lg border border-gray-200 bg-white hover:bg-gray-100 text-xs font-semibold text-gray-800 disabled:opacity-50"
                  >
                    {testingTarget === 'meta' ? '...' : bn ? 'Meta App যাচাই' : 'Verify Meta App'}
                  </button>
                )}
                {activeGroup === 'uddoktapay' && (
                  <button
                    type="button"
                    disabled={testingTarget !== null}
                    onClick={() => void handleTestTarget('uddoktapay')}
                    className="px-3 py-1.5 rounded-lg border border-gray-200 bg-white hover:bg-gray-100 text-xs font-semibold text-gray-800 disabled:opacity-50"
                  >
                    {testingTarget === 'uddoktapay' ? '...' : bn ? 'UddoktaPay লাইভ টেস্ট' : 'Test UddoktaPay'}
                  </button>
                )}
                {activeGroup === 'bkash' && (
                  <button
                    type="button"
                    disabled={testingTarget !== null}
                    onClick={() => void handleTestTarget('bkash')}
                    className="px-3 py-1.5 rounded-lg border border-gray-200 bg-white hover:bg-gray-100 text-xs font-semibold text-gray-800 disabled:opacity-50"
                  >
                    {testingTarget === 'bkash' ? '...' : bn ? 'bKash লাইভ টেস্ট' : 'Test bKash'}
                  </button>
                )}
              </div>
            </div>

            {activeGroup === 'meta' && credsPayload.readiness.webhook.webhookUrl && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-gray-600 font-mono bg-white px-3 py-2 rounded-lg border border-gray-200">
                <span className="break-all">
                  Webhook URL: {credsPayload.readiness.webhook.webhookUrl}
                </span>
                <button
                  type="button"
                  onClick={() => void copyWebhookUrl(credsPayload.readiness.webhook.webhookUrl)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-gray-100 hover:bg-gray-200 text-gray-700 font-sans font-semibold shrink-0"
                >
                  {copiedWebhook ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                  <span>{copiedWebhook ? (bn ? 'কপি' : 'Copied') : bn ? 'কপি' : 'Copy'}</span>
                </button>
              </div>
            )}

            {Object.entries(testMessages)
              .filter(([k]) =>
                activeGroup === 'ai'
                  ? k === 'groq' || k === 'openai' || k === 'gemini'
                  : k === activeGroup
              )
              .map(([k, msg]) => (
                <div
                  key={k}
                  className={`text-xs px-3 py-2 rounded-lg border flex items-center justify-between gap-2 ${
                    msg.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  <span>
                    <span className="font-bold uppercase mr-1.5">{k}:</span>
                    {msg.text}
                  </span>
                  {typeof msg.latencyMs === 'number' && (
                    <span className="font-mono text-[11px] opacity-80 shrink-0 tabular-nums">
                      {msg.latencyMs}ms
                    </span>
                  )}
                </div>
              ))}
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <input
              type="text"
              value={credReason}
              onChange={(e) => setCredReason(e.target.value)}
              placeholder={
                bn
                  ? 'API পরিবর্তনের নোট (অডিট লগে শুধু কী-এর নাম সংরক্ষিত হবে)...'
                  : 'Audit note (only key names are logged, never secret values)...'
              }
              className="flex-1 min-w-[220px] px-3 py-2.5 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
            />
            <button
              type="submit"
              disabled={savingCreds || dirtyCount === 0}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] disabled:opacity-50 text-white text-sm font-semibold"
            >
              <Save size={15} />
              <span>
                {savingCreds
                  ? bn
                    ? 'এনক্রিপ্ট হচ্ছে...'
                    : 'Encrypting...'
                  : bn
                  ? `API সংরক্ষণ ও যাচাই${dirtyCount > 0 ? ` (${dirtyCount})` : ''}`
                  : `Save & Verify APIs${dirtyCount > 0 ? ` (${dirtyCount})` : ''}`}
              </span>
            </button>
          </div>
        </form>
      )}

      {/* 3. AI Engine & Model Routing Controls */}
      {aiSettings && (
        <form onSubmit={handleSaveAI} className="bg-white rounded-2xl border border-gray-200/90 p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Cpu size={17} className="text-[#D9571A]" />
              <div>
                <h2 className="text-sm font-bold text-gray-900">
                  {bn
                    ? 'AI প্রোভাইডার ও মডেল রাউটিং (Groq / OpenAI / Gemini)'
                    : 'AI Provider & Model Routing (Groq / OpenAI / Gemini)'}
                </h2>
                <p className="text-xs text-gray-500">
                  {bn
                    ? 'কোন AI ইঞ্জিন প্রাইমারি হিসেবে কাজ করবে ও কোন মডেল ব্যবহৃত হবে তা এখান থেকে নিয়ন্ত্রণ করুন।'
                    : 'Choose the primary AI engine, models, timeouts, and optional explicit fallback.'}
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">
                {bn ? 'প্রাইমারি AI প্রোভাইডার' : 'Active AI Provider'}
              </label>
              <select
                value={aiSettings.activeProvider}
                onChange={(e) => {
                  const raw = e.target.value;
                  const next: AIProviderId =
                    raw === 'groq' ? 'groq' : raw === 'gemini' ? 'gemini' : 'openai';
                  setAISettings({
                    ...aiSettings,
                    activeProvider: next,
                    fallbackEnabled:
                      aiSettings.fallbackProvider === next ? false : aiSettings.fallbackEnabled,
                    fallbackProvider:
                      aiSettings.fallbackProvider === next ? 'none' : aiSettings.fallbackProvider,
                  });
                }}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm bg-white outline-none focus:border-[#D9571A]"
              >
                <option value="groq">Groq (Llama 3.3 / Ultra-Fast)</option>
                <option value="openai">OpenAI (Responses API)</option>
                <option value="gemini">Google Gemini</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">
                {bn ? 'Groq মডেল' : 'Groq Model'}
              </label>
              <input
                type="text"
                list="hub-groq-model-presets"
                value={aiSettings.groqModel}
                onChange={(e) => setAISettings({ ...aiSettings, groqModel: e.target.value })}
                placeholder="llama-3.3-70b-versatile"
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm font-mono outline-none focus:border-[#D9571A]"
              />
              <datalist id="hub-groq-model-presets">
                {GROQ_MODEL_PRESETS.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">
                {bn ? 'OpenAI মডেল' : 'OpenAI Model'}
              </label>
              <input
                type="text"
                value={aiSettings.openaiModel}
                onChange={(e) => setAISettings({ ...aiSettings, openaiModel: e.target.value })}
                placeholder="gpt-4o-mini"
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm font-mono outline-none focus:border-[#D9571A]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">
                {bn ? 'Gemini মডেল' : 'Gemini Model'}
              </label>
              <input
                type="text"
                value={aiSettings.geminiModel}
                onChange={(e) => setAISettings({ ...aiSettings, geminiModel: e.target.value })}
                placeholder="gemini-2.5-flash"
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm font-mono outline-none focus:border-[#D9571A]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
            <label className="flex items-start gap-3 p-3.5 rounded-xl border border-gray-200 cursor-pointer">
              <input
                type="checkbox"
                checked={aiSettings.fallbackEnabled}
                onChange={(e) => {
                  const checked = e.target.checked;
                  const altProvider: AIProviderId =
                    aiSettings.activeProvider === 'groq'
                      ? 'openai'
                      : aiSettings.activeProvider === 'openai'
                      ? 'groq'
                      : 'openai';
                  setAISettings({
                    ...aiSettings,
                    fallbackEnabled: checked,
                    fallbackProvider: checked
                      ? aiSettings.fallbackProvider === 'none' ||
                        aiSettings.fallbackProvider === aiSettings.activeProvider
                        ? altProvider
                        : aiSettings.fallbackProvider
                      : 'none',
                  });
                }}
                className="mt-1 accent-[#D9571A]"
              />
              <div>
                <div className="text-sm font-semibold text-gray-900">
                  {bn ? 'স্পষ্ট ফলব্যাক চালু করুন' : 'Enable Explicit Fallback Provider'}
                </div>
                <div className="text-xs text-gray-500">
                  {bn
                    ? 'বন্ধ থাকলে প্রাইমারি ব্যর্থ হলে অন্য প্রোভাইডারে সুইচ করা হবে না।'
                    : 'When disabled, primary failures never switch providers automatically.'}
                </div>
              </div>
            </label>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">
                {bn ? 'ফলব্যাক প্রোভাইডার' : 'Fallback Provider'}
              </label>
              <select
                disabled={!aiSettings.fallbackEnabled}
                value={aiSettings.fallbackEnabled ? aiSettings.fallbackProvider : 'none'}
                onChange={(e) => {
                  const v = e.target.value;
                  setAISettings({
                    ...aiSettings,
                    fallbackProvider:
                      v === 'groq'
                        ? 'groq'
                        : v === 'gemini'
                        ? 'gemini'
                        : v === 'openai'
                        ? 'openai'
                        : 'none',
                  });
                }}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm bg-white disabled:bg-gray-50 disabled:text-gray-400 outline-none focus:border-[#D9571A]"
              >
                <option value="none">{bn ? 'কোনো ফলব্যাক নেই' : 'None'}</option>
                {aiSettings.activeProvider !== 'groq' && (
                  <option value="groq">Groq (Llama 3.3 / Ultra-Fast)</option>
                )}
                {aiSettings.activeProvider !== 'openai' && (
                  <option value="openai">OpenAI (Responses API)</option>
                )}
                {aiSettings.activeProvider !== 'gemini' && (
                  <option value="gemini">Google Gemini</option>
                )}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">
                {bn ? 'সর্বোচ্চ আউটপুট টোকেন' : 'Max Output Tokens'}
              </label>
              <input
                type="number"
                min={64}
                max={4096}
                value={aiSettings.maxOutputTokens}
                onChange={(e) =>
                  setAISettings({ ...aiSettings, maxOutputTokens: Number(e.target.value) || 600 })
                }
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">
                {bn ? 'Temperature (০-২)' : 'Temperature (0-2)'}
              </label>
              <input
                type="number"
                min={0}
                max={2}
                step={0.1}
                value={aiSettings.temperature ?? ''}
                placeholder="Auto"
                onChange={(e) =>
                  setAISettings({
                    ...aiSettings,
                    temperature: e.target.value === '' ? null : Number(e.target.value),
                  })
                }
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">
                {bn ? 'টাইমআউট (ms)' : 'Timeout (ms)'}
              </label>
              <input
                type="number"
                min={3000}
                max={60000}
                step={1000}
                value={aiSettings.timeoutMs}
                onChange={(e) =>
                  setAISettings({ ...aiSettings, timeoutMs: Number(e.target.value) || 20000 })
                }
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">
                {bn ? 'সর্বোচ্চ রিট্রাই (০-৩)' : 'Max Retries (0-3)'}
              </label>
              <input
                type="number"
                min={0}
                max={3}
                value={aiSettings.maxRetries}
                onChange={(e) =>
                  setAISettings({ ...aiSettings, maxRetries: Number(e.target.value) || 0 })
                }
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <input
              type="text"
              value={aiReason}
              onChange={(e) => setAIReason(e.target.value)}
              placeholder={bn ? 'AI পরিবর্তনের কারণ (অডিট লগের জন্য)...' : 'Audit note for AI config change...'}
              className="flex-1 min-w-[220px] px-3 py-2.5 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
            />
            <button
              type="submit"
              disabled={savingAI}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gray-900 hover:bg-gray-800 disabled:opacity-60 text-white text-sm font-semibold"
            >
              <Save size={15} />
              <span>
                {savingAI
                  ? bn
                    ? 'সংরক্ষণ হচ্ছে...'
                    : 'Saving...'
                  : bn
                  ? 'AI রাউটিং সংরক্ষণ'
                  : 'Save AI Settings'}
              </span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
