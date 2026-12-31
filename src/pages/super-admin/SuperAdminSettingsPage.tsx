import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  LifeBuoy,
  RefreshCw,
  Save,
  ShieldCheck,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { BackendApiHub } from '../../components/super-admin/BackendApiHub';
import { DeploymentDropPackages } from '../../components/super-admin/DeploymentDropPackages';
import { SalesAgentControlCard } from '../../components/super-admin/SalesAgentControlCard';
import {
  fetchSuperAdminAIUsage,
  fetchSuperAdminRoster,
  fetchSuperAdminSettings,
  fetchSuperAdminSupportRequests,
  saveSuperAdminSettings,
  updateSuperAdminSupportRequestStatus,
  type AIUsageAnalyticsPayload,
  type AdminSupportRequestTicket,
  type PlatformSystemSettings,
  type SuperAdminRosterPayload,
} from '../../services/superAdminClient';

export function SuperAdminSettingsPage() {
  const { user, language, showToast } = useApp();
  const bn = language === 'bn';

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [settings, setSettings] = useState<PlatformSystemSettings | null>(null);
  const [aiUsage, setAIUsage] = useState<AIUsageAnalyticsPayload | null>(null);
  const [roster, setRoster] = useState<SuperAdminRosterPayload | null>(null);
  const [supportTickets, setSupportTickets] = useState<AdminSupportRequestTicket[]>([]);
  const [ticketFilter, setTicketFilter] = useState<'all' | 'open' | 'in_progress' | 'resolved'>('all');
  const [ticketNotes, setTicketNotes] = useState<Record<string, string>>({});
  const [updatingTicketId, setUpdatingTicketId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError('');
    try {
      const [sRes, rRes, usageRes, ticketsRes] = await Promise.all([
        fetchSuperAdminSettings(user).catch((err: unknown) => {
          setError(err instanceof Error ? err.message : 'সিস্টেম সেটিংস লোড করা যায়নি।');
          return null;
        }),
        fetchSuperAdminRoster(user).catch(() => null),
        fetchSuperAdminAIUsage(user).catch(() => null),
        fetchSuperAdminSupportRequests(user).catch(() => null),
      ]);
      if (sRes) setSettings(sRes.settings);
      if (rRes) setRoster(rRes);
      if (usageRes) setAIUsage(usageRes);
      if (ticketsRes) setSupportTickets(ticketsRes.tickets);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'সেটিংস লোড করা যায়নি।');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !settings) return;
    setSaving(true);
    try {
      const res = await saveSuperAdminSettings(user, {
        ...settings,
        reason: reason.trim() || 'Super Admin updated global SaaS settings',
      });
      setSettings(res.settings);
      setReason('');
      showToast(bn ? 'গ্লোবাল সিস্টেম সেটিংস সংরক্ষিত হয়েছে।' : 'System settings saved.');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'সংরক্ষণ ব্যর্থ হয়েছে।', 'warning');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateTicket = async (
    ticket: AdminSupportRequestTicket,
    status: 'open' | 'in_progress' | 'resolved'
  ) => {
    if (!user) return;
    setUpdatingTicketId(ticket.ticketId);
    try {
      const note = ticketNotes[ticket.ticketId] ?? ticket.adminNote ?? '';
      const res = await updateSuperAdminSupportRequestStatus(user, ticket.ticketId, {
        tenantId: ticket.tenantId,
        status,
        adminNote: note,
      });
      setSupportTickets((prev) =>
        prev.map((t) => (t.ticketId === ticket.ticketId ? res.ticket : t))
      );
      showToast(bn ? 'টিকিট স্ট্যাটাস আপডেট হয়েছে।' : 'Support ticket updated.');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'টিকিট আপডেট করা যায়নি।', 'warning');
    } finally {
      setUpdatingTicketId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">
            {bn ? 'গ্লোবাল SaaS ও API সেটিংস' : 'Global SaaS & API Settings'}
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            {bn
              ? 'এখান থেকেই প্রয়োজনীয় সব সার্ভার API (Groq, OpenAI, Meta, UddoktaPay, bKash) এনক্রিপ্ট করে সেট করুন ও রিয়েল-টাইম সংযোগ স্ট্যাটাস দেখুন।'
              : 'Configure all server APIs encrypted at rest and monitor real-time connection status.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-sm font-medium text-gray-700"
        >
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          <span>{bn ? 'রিফ্রেশ' : 'Refresh'}</span>
        </button>
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {user && (
        <BackendApiHub
          user={user}
          bn={bn}
          showToast={showToast}
          onStatusSynced={() => void load()}
        />
      )}

      {loading && !settings && (
        <div className="bg-white rounded-2xl border border-gray-200/90 p-6 text-center text-sm text-gray-400">
          {bn ? 'সিস্টেম কনফিগারেশন লোড হচ্ছে...' : 'Loading platform configuration...'}
        </div>
      )}

      {settings && (
        <form onSubmit={handleSave} className="space-y-6">
          <section className="bg-white rounded-2xl border border-gray-200/90 p-6 space-y-4">
            <h2 className="text-sm font-bold text-gray-900">
              {bn ? 'ব্র্যান্ড ও সাপোর্ট তথ্য' : 'Brand & Support Contact'}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  {bn ? 'ব্র্যান্ডের নাম' : 'Brand Name'}
                </label>
                <input
                  type="text"
                  value={settings.brandName}
                  onChange={(e) => setSettings({ ...settings, brandName: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  {bn ? 'সাপোর্ট ইমেইল' : 'Support Email'}
                </label>
                <input
                  type="email"
                  value={settings.supportEmail}
                  onChange={(e) => setSettings({ ...settings, supportEmail: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  {bn ? 'সাপোর্ট ফোন' : 'Support Phone'}
                </label>
                <input
                  type="text"
                  value={settings.supportPhone}
                  onChange={(e) => setSettings({ ...settings, supportPhone: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
                />
              </div>
            </div>
          </section>

          <section className="bg-white rounded-2xl border border-gray-200/90 p-6 space-y-4">
            <h2 className="text-sm font-bold text-gray-900">
              {bn ? 'প্ল্যাটফর্ম কন্ট্রোল ও সীমা' : 'Operational Toggles & Limits'}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="flex items-start gap-3 p-3.5 rounded-xl border border-gray-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.maintenanceMode}
                  onChange={(e) => setSettings({ ...settings, maintenanceMode: e.target.checked })}
                  className="mt-1 accent-[#D9571A]"
                />
                <div>
                  <div className="text-sm font-semibold text-gray-900">
                    {bn ? 'মেইনটেন্যান্স মোড' : 'Maintenance Mode'}
                  </div>
                  <div className="text-xs text-gray-500">
                    {bn
                      ? 'চালু করলে ক্লায়েন্ট AI ও সাধারণ সেবা সাময়িক বন্ধ থাকবে।'
                      : 'Pauses non-admin AI endpoints.'}
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-3 p-3.5 rounded-xl border border-gray-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.registrationsOpen}
                  onChange={(e) => setSettings({ ...settings, registrationsOpen: e.target.checked })}
                  className="mt-1 accent-[#D9571A]"
                />
                <div>
                  <div className="text-sm font-semibold text-gray-900">
                    {bn ? 'নতুন রেজিস্ট্রেশন চালু' : 'Registrations Open'}
                  </div>
                  <div className="text-xs text-gray-500">
                    {bn
                      ? 'বন্ধ করলে নতুন সাইনআপ পেজে বিজ্ঞপ্তি দেখাবে।'
                      : 'Shows pause notice on sign-up.'}
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-3 p-3.5 rounded-xl border border-gray-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.globalAIEnabled}
                  onChange={(e) => setSettings({ ...settings, globalAIEnabled: e.target.checked })}
                  className="mt-1 accent-[#D9571A]"
                />
                <div>
                  <div className="text-sm font-semibold text-gray-900">
                    {bn ? 'গ্লোবাল AI কিল-সুইচ (চালু)' : 'Global AI Engine Enabled'}
                  </div>
                  <div className="text-xs text-gray-500">
                    {bn
                      ? 'বন্ধ করলে সব পেজের অটোমেটিক AI রিপ্লাই সাথে সাথে থেমে যাবে।'
                      : 'Emergency switch for all AI replies.'}
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-3 p-3.5 rounded-xl border border-gray-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.webhookFailureAlertsEnabled}
                  onChange={(e) =>
                    setSettings({ ...settings, webhookFailureAlertsEnabled: e.target.checked })
                  }
                  className="mt-1 accent-[#D9571A]"
                />
                <div>
                  <div className="text-sm font-semibold text-gray-900">
                    {bn ? 'ওয়েবহুক ত্রুটি অ্যালার্ট' : 'Webhook Failure Alerts'}
                  </div>
                  <div className="text-xs text-gray-500">
                    {bn ? 'ত্রুটির লগ ও সতর্কতা ফ্ল্যাগ সক্রিয় রাখে।' : 'Flags webhook delivery errors.'}
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-3 p-3.5 rounded-xl border border-gray-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.salesAgentEnabled !== false}
                  onChange={(e) =>
                    setSettings({ ...settings, salesAgentEnabled: e.target.checked })
                  }
                  className="mt-1 accent-[#D9571A]"
                />
                <div>
                  <div className="text-sm font-semibold text-gray-900">
                    {bn ? 'Agent 1: AI Sales Agent চালু' : 'Agent 1: AI Sales Agent Enabled'}
                  </div>
                  <div className="text-xs text-gray-500">
                    {bn
                      ? 'বন্ধ করলে সব কাস্টমার মেসেঞ্জার অটো-রিপ্লাই থেমে যাবে।'
                      : 'Controls Messenger Customer AI Sales Agent separately.'}
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-3 p-3.5 rounded-xl border border-gray-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.assistantEnabled !== false}
                  onChange={(e) =>
                    setSettings({ ...settings, assistantEnabled: e.target.checked })
                  }
                  className="mt-1 accent-[#D9571A]"
                />
                <div>
                  <div className="text-sm font-semibold text-gray-900">
                    {bn ? 'Agent 2: SaaS AI Help Assistant চালু' : 'Agent 2: SaaS AI Assistant Enabled'}
                  </div>
                  <div className="text-xs text-gray-500">
                    {bn
                      ? 'ড্যাশবোর্ডের ডান পাশের সহায়ক চ্যাট আলাদাভাবে নিয়ন্ত্রণ করুন।'
                      : 'Controls the right-side dashboard AI Help Assistant separately.'}
                  </div>
                </div>
              </label>
            </div>

            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">
                {bn ? 'মেইনটেন্যান্স বার্তা (বাংলা)' : 'Maintenance Banner Message (Bengali)'}
              </label>
              <input
                type="text"
                value={settings.maintenanceMessageBn}
                onChange={(e) => setSettings({ ...settings, maintenanceMessageBn: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  {bn ? 'দৈনিক ডিফল্ট AI রিপ্লাই সীমা' : 'Default Daily AI Reply Limit'}
                </label>
                <input
                  type="number"
                  min={10}
                  value={settings.defaultDailyAIReplyLimit}
                  onChange={(e) =>
                    setSettings({ ...settings, defaultDailyAIReplyLimit: Number(e.target.value) || 0 })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  {bn ? 'লো ক্রেডিট সতর্কতা সীমা' : 'Low Credit Threshold'}
                </label>
                <input
                  type="number"
                  min={1}
                  value={settings.lowCreditAlertThreshold}
                  onChange={(e) =>
                    setSettings({ ...settings, lowCreditAlertThreshold: Number(e.target.value) || 0 })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  {bn ? 'ক্রিটিক্যাল ক্রেডিট সীমা' : 'Critical Credit Threshold'}
                </label>
                <input
                  type="number"
                  min={0}
                  value={settings.criticalCreditAlertThreshold}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      criticalCreditAlertThreshold: Number(e.target.value) || 0,
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  {bn ? 'Assistant দৈনিক কোটা' : 'Assistant Daily Limit'}
                </label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={settings.assistantDailyLimit ?? 50}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      assistantDailyLimit: Number(e.target.value) || 50,
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  {bn ? 'Assistant মাসিক কোটা' : 'Assistant Monthly Limit'}
                </label>
                <input
                  type="number"
                  min={5}
                  max={10000}
                  value={settings.assistantMonthlyLimit ?? 500}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      assistantMonthlyLimit: Number(e.target.value) || 500,
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={bn ? 'পরিবর্তনের কারণ (অডিট লগের জন্য)...' : 'Audit note / reason...'}
                className="flex-1 min-w-[220px] px-3 py-2.5 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
              />
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] disabled:opacity-60 text-white text-sm font-semibold"
              >
                <Save size={15} />
                <span>
                  {saving ? (bn ? 'সংরক্ষণ হচ্ছে...' : 'Saving...') : bn ? 'সেটিংস সংরক্ষণ' : 'Save Settings'}
                </span>
              </button>
            </div>
          </section>
        </form>
      )}

      {aiUsage && (
        <section className="bg-white rounded-2xl border border-gray-200/90 p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Activity size={17} className="text-[#D9571A]" />
              <h2 className="text-sm font-bold text-gray-900">
                {bn
                  ? 'AI টোকেন ব্যবহার ও ত্রুটির অ্যানালিটিক্স (SaaS ক্রেডিট থেকে আলাদা)'
                  : 'AI Token Usage & Error Logs (Separate from SaaS Credits)'}
              </h2>
            </div>
            <span className="text-xs text-gray-400">
              {bn ? 'সর্বশেষ ১০০টি অনুরোধ' : 'Latest 100 requests'}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="p-3.5 rounded-xl bg-gray-50 border border-gray-100">
              <div className="text-xs text-gray-500">{bn ? 'মোট অনুরোধ' : 'Total Requests'}</div>
              <div className="text-lg font-bold text-gray-900 tabular-nums mt-0.5">
                {aiUsage.totals.requests}
              </div>
              <div className="text-[11px] text-gray-500 tabular-nums">
                Groq: {aiUsage.totals.groqRequests ?? 0} · OpenAI: {aiUsage.totals.openaiRequests} · Gemini:{' '}
                {aiUsage.totals.geminiRequests}
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-gray-50 border border-gray-100">
              <div className="text-xs text-gray-500">{bn ? 'ইনপুট / আউটপুট টোকেন' : 'Input / Output Tokens'}</div>
              <div className="text-lg font-bold text-gray-900 tabular-nums mt-0.5">
                {aiUsage.totals.inputTokens.toLocaleString()} / {aiUsage.totals.outputTokens.toLocaleString()}
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-gray-50 border border-gray-100">
              <div className="text-xs text-gray-500">{bn ? 'মোট টোকেন' : 'Total Tokens'}</div>
              <div className="text-lg font-bold text-gray-900 tabular-nums mt-0.5">
                {aiUsage.totals.totalTokens.toLocaleString()}
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-gray-50 border border-gray-100">
              <div className="text-xs text-gray-500">{bn ? 'AI Help Assistant' : 'Assistant Usage'}</div>
              <div className="text-lg font-bold text-gray-900 tabular-nums mt-0.5">
                {aiUsage.totals.assistantRequests ?? 0} {bn ? 'কল' : 'calls'}
              </div>
              <div className="text-[11px] text-gray-500 tabular-nums">
                {(aiUsage.totals.assistantTokens ?? 0).toLocaleString()} tokens
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-gray-50 border border-gray-100">
              <div className="text-xs text-gray-500">{bn ? 'ব্যর্থতা ও খরচ' : 'Failures & Cost'}</div>
              <div className="text-lg font-bold text-gray-900 tabular-nums mt-0.5">
                ${aiUsage.totals.estimatedCostUsd.toFixed(4)}
              </div>
              <div className="text-[11px] text-rose-600 tabular-nums">
                {bn ? 'ব্যর্থ:' : 'Failed:'} {aiUsage.totals.failedRequests}
              </div>
            </div>
          </div>

          {/* Per-Tenant AI Usage Breakdown */}
          {aiUsage.byTenant && aiUsage.byTenant.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-gray-700">
                {bn ? 'টেন্যান্ট-ভিত্তিক AI ব্যবহার' : 'Per-Tenant AI Usage Breakdown'}
              </div>
              <div className="overflow-x-auto border border-gray-200 rounded-xl">
                <table className="w-full text-xs text-left">
                  <thead className="bg-gray-50 text-gray-600 border-b border-gray-200">
                    <tr>
                      <th className="py-2 px-3 font-semibold">Tenant ID</th>
                      <th className="py-2 px-3 font-semibold text-right">Sales Agent</th>
                      <th className="py-2 px-3 font-semibold text-right">SaaS Assistant</th>
                      <th className="py-2 px-3 font-semibold text-right">Failures</th>
                      <th className="py-2 px-3 font-semibold text-right">Total Tokens</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {aiUsage.byTenant.slice(0, 15).map((row) => (
                      <tr key={row.tenantId} className="hover:bg-gray-50/70">
                        <td className="py-2 px-3 font-mono text-gray-800">{row.tenantId}</td>
                        <td className="py-2 px-3 text-right tabular-nums text-gray-700">
                          {row.salesRequests} ({row.salesTokens.toLocaleString()})
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums text-gray-700">
                          {row.assistantRequests} ({row.assistantTokens.toLocaleString()})
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums text-rose-600 font-medium">
                          {row.failedRequests}
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums font-semibold text-gray-900">
                          {row.totalTokens.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Recent AI Error Logs */}
          {aiUsage.errorLogs && aiUsage.errorLogs.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-700">
                <AlertTriangle size={14} />
                <span>{bn ? 'সাম্প্রতিক AI API ত্রুটির লগ' : 'Recent AI API Error Logs'}</span>
              </div>
              <div className="overflow-x-auto border border-rose-200 rounded-xl">
                <table className="w-full text-xs text-left">
                  <thead className="bg-rose-50/70 text-rose-900 border-b border-rose-200">
                    <tr>
                      <th className="py-2 px-3 font-semibold">Time</th>
                      <th className="py-2 px-3 font-semibold">Tenant</th>
                      <th className="py-2 px-3 font-semibold">Purpose / Model</th>
                      <th className="py-2 px-3 font-semibold">Error Code & Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-rose-100">
                    {aiUsage.errorLogs.slice(0, 15).map((errLog) => (
                      <tr key={errLog.usageId} className="hover:bg-rose-50/40">
                        <td className="py-2 px-3 font-mono text-[11px] text-gray-600 whitespace-nowrap tabular-nums">
                          {errLog.createdAt.slice(0, 19).replace('T', ' ')}
                        </td>
                        <td className="py-2 px-3 font-mono text-gray-800">{errLog.tenantId}</td>
                        <td className="py-2 px-3 text-gray-700">
                          {errLog.purpose} · <span className="font-mono">{errLog.model || errLog.provider}</span>
                        </td>
                        <td className="py-2 px-3 text-rose-700">
                          <span className="font-mono font-semibold">{errLog.errorCode}</span>
                          {errLog.errorMessage ? ` — ${errLog.errorMessage}` : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* ---- Human Support & Plan Upgrade Requests Queue (from Agent 2) ---- */}
      <section className="bg-white rounded-2xl border border-gray-200/90 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <LifeBuoy size={17} className="text-[#D9571A]" />
            <div>
              <h2 className="text-sm font-bold text-gray-900">
                {bn ? 'হিউম্যান সাপোর্ট ও প্যাকেজ আপগ্রেড অনুরোধ' : 'Human Support & Plan Upgrade Requests'}
              </h2>
              <p className="text-xs text-gray-500">
                {bn
                  ? 'SaaS AI Assistant-এর মাধ্যমে ব্যবহারকারীদের পাঠানো টিকিট এখান থেকে পরিচালনা করুন।'
                  : 'Manage support and upgrade tickets submitted by merchants through the Dashboard Assistant.'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5 text-xs">
            {(['all', 'open', 'in_progress', 'resolved'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setTicketFilter(st)}
                className={`px-3 py-1.5 rounded-lg border font-semibold transition-colors ${
                  ticketFilter === st
                    ? 'bg-[#D9571A] text-white border-[#D9571A]'
                    : 'bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100'
                }`}
              >
                {st === 'all'
                  ? bn
                    ? 'সব'
                    : 'All'
                  : st === 'open'
                  ? bn
                    ? 'খোলা'
                    : 'Open'
                  : st === 'in_progress'
                  ? bn
                    ? 'কাজ চলছে'
                    : 'In Progress'
                  : bn
                  ? 'সমাধান'
                  : 'Resolved'}
              </button>
            ))}
          </div>
        </div>

        {(() => {
          const filtered =
            ticketFilter === 'all'
              ? supportTickets
              : supportTickets.filter((t) => t.status === ticketFilter);
          if (filtered.length === 0) {
            return (
              <div className="py-6 text-center text-xs text-gray-500 border border-dashed border-gray-200 rounded-xl">
                {bn
                  ? 'এই ফিল্টারে কোনো সাপোর্ট বা আপগ্রেড টিকিট নেই।'
                  : 'No support or upgrade tickets match this filter.'}
              </div>
            );
          }
          return (
            <div className="space-y-3">
              {filtered.map((t) => (
                <div
                  key={t.ticketId}
                  className="p-4 rounded-xl border border-gray-200 bg-gray-50/50 space-y-2.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="text-sm font-semibold text-gray-900">{t.subject}</div>
                      <div className="text-xs text-gray-500 tabular-nums">
                        {t.businessName} · {t.userEmail || t.tenantId} · {t.type} · #{t.ticketId.slice(-6)} ·{' '}
                        {t.createdAt.slice(0, 10)}
                      </div>
                    </div>
                    <span
                      className={`text-xs font-semibold ${
                        t.status === 'resolved'
                          ? 'text-emerald-700'
                          : t.status === 'in_progress'
                          ? 'text-amber-700'
                          : 'text-[#D9571A]'
                      }`}
                    >
                      {t.status} · {t.urgency}
                    </span>
                  </div>
                  <p className="text-xs text-gray-700 whitespace-pre-wrap">{t.details}</p>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={ticketNotes[t.ticketId] ?? t.adminNote ?? ''}
                      onChange={(e) =>
                        setTicketNotes((prev) => ({ ...prev, [t.ticketId]: e.target.value }))
                      }
                      placeholder={bn ? 'অ্যাডমিন নোট লিখুন...' : 'Add admin response note...'}
                      className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg border border-gray-200 bg-white text-xs outline-none focus:border-[#D9571A]"
                    />
                    <button
                      type="button"
                      disabled={updatingTicketId === t.ticketId}
                      onClick={() => void handleUpdateTicket(t, 'in_progress')}
                      className="px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-xs font-semibold text-amber-900 disabled:opacity-50"
                    >
                      {bn ? 'কাজ চলছে' : 'In Progress'}
                    </button>
                    <button
                      type="button"
                      disabled={updatingTicketId === t.ticketId}
                      onClick={() => void handleUpdateTicket(t, 'resolved')}
                      className="px-3 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-xs font-semibold text-emerald-800 disabled:opacity-50"
                    >
                      {bn ? 'সমাধান হয়েছে' : 'Resolve'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          );
        })()}
      </section>

      {roster && (
        <section className="bg-white rounded-2xl border border-gray-200/90 p-6 space-y-3">
          <div className="flex items-center gap-2">
            <ShieldCheck size={17} className="text-[#D9571A]" />
            <h2 className="text-sm font-bold text-gray-900">
              {bn ? 'অনুমোদিত সুপার অ্যাডমিন তালিকা (সার্ভার-নিয়ন্ত্রিত)' : 'Authorized Super Admin Roster'}
            </h2>
          </div>
          <p className="text-xs text-gray-500">
            {bn ? 'প্রধান অ্যাডমিন:' : 'Primary:'}{' '}
            <span className="font-semibold text-gray-800">{roster.primaryAdminEmail}</span>
          </p>
          <div className="text-xs text-gray-600 space-y-1">
            {roster.envAllowlistEmails.map((em) => (
              <div key={em} className="px-3 py-1.5 rounded-lg bg-gray-50 font-mono">
                {em}
              </div>
            ))}
          </div>
        </section>
      )}

      {user && <SalesAgentControlCard user={user} bn={bn} showToast={showToast} />}

      {user && <DeploymentDropPackages user={user} bn={bn} showToast={showToast} />}
    </div>
  );
}
