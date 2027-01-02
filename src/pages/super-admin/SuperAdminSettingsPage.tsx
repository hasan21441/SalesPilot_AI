import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  LifeBuoy,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useSuperAdminIdentity } from '../../components/super-admin/SuperAdminLayout';
import { BackendApiHub } from '../../components/super-admin/BackendApiHub';
import { DeploymentDropPackages } from '../../components/super-admin/DeploymentDropPackages';
import { SalesAgentControlCard } from '../../components/super-admin/SalesAgentControlCard';
import {
  addPlatformAdmin,
  fetchSuperAdminAIUsage,
  fetchSuperAdminRoster,
  fetchSuperAdminSettings,
  fetchSuperAdminSupportRequests,
  removePlatformAdmin,
  saveSuperAdminSettings,
  updatePlatformAdminRole,
  updateSuperAdminSupportRequestStatus,
  type AdminRole,
  type AdminSupportRequestTicket,
  type AIUsageAnalyticsPayload,
  type PlatformSystemSettings,
  type SuperAdminRosterPayload,
} from '../../services/superAdminClient';

export function SuperAdminSettingsPage() {
  const { user, language, showToast } = useApp();
  const { isSuperAdmin } = useSuperAdminIdentity();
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

  // Admin Role management (Super Admin only)
  const [newAdminUid, setNewAdminUid] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminLabel, setNewAdminLabel] = useState('');
  const [newAdminRole, setNewAdminRole] = useState<AdminRole>('admin');
  const [addingAdmin, setAddingAdmin] = useState(false);
  const [updatingAdminUid, setUpdatingAdminUid] = useState<string | null>(null);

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
    if (!user || !settings || !isSuperAdmin) return;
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

  const handleAddAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isSuperAdmin) return;
    if (!newAdminUid.trim() || !newAdminEmail.trim()) {
      showToast(bn ? 'UID এবং Email উভয়ই দিন।' : 'Provide both UID and Email.', 'warning');
      return;
    }
    setAddingAdmin(true);
    try {
      await addPlatformAdmin(user, {
        uid: newAdminUid.trim(),
        email: newAdminEmail.trim(),
        label: newAdminLabel.trim() || undefined,
        role: newAdminRole,
        reason: `Added ${newAdminRole} account via Control Panel`,
      });
      showToast(bn ? 'নতুন অ্যাডমিন যুক্ত হয়েছে।' : 'Administrator added successfully.');
      setNewAdminUid('');
      setNewAdminEmail('');
      setNewAdminLabel('');
      setNewAdminRole('admin');
      await load();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'অ্যাডমিন যুক্ত করা যায়নি।', 'warning');
    } finally {
      setAddingAdmin(false);
    }
  };

  const handleRoleChange = async (uid: string, nextRole: AdminRole) => {
    if (!user || !isSuperAdmin) return;
    setUpdatingAdminUid(uid);
    try {
      await updatePlatformAdminRole(user, uid, {
        role: nextRole,
        reason: `Role changed to ${nextRole}`,
      });
      showToast(bn ? 'অ্যাডমিন ভূমিকা আপডেট হয়েছে।' : 'Admin role updated.');
      await load();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'ভূমিকা পরিবর্তন ব্যর্থ হয়েছে।', 'warning');
    } finally {
      setUpdatingAdminUid(null);
    }
  };

  const handleRemoveAdmin = async (uid: string, email: string) => {
    if (!user || !isSuperAdmin) return;
    setUpdatingAdminUid(uid);
    try {
      await removePlatformAdmin(user, uid, `Removed admin ${email}`);
      showToast(bn ? 'অ্যাডমিন অ্যাক্সেস বাতিল করা হয়েছে।' : 'Admin access revoked.');
      await load();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'অপসারণ ব্যর্থ হয়েছে।', 'warning');
    } finally {
      setUpdatingAdminUid(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-zinc-100">
            {bn ? 'গ্লোবাল SaaS, API ও অ্যাডমিন ভূমিকা' : 'Global SaaS, API & Admin Roles'}
          </h1>
          <p className="text-sm text-gray-500 dark:text-zinc-400 mt-1">
            {bn
              ? 'সব সার্ভার API, প্ল্যাটফর্ম সেটিংস, অ্যাডমিন ভূমিকা (Super Admin / Admin / Support Admin) এবং সাপোর্ট টিকিট নিয়ন্ত্রণ করুন।'
              : 'Manage server API credentials, system settings, RBAC roles, AI telemetry, and support tickets.'}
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

      {!isSuperAdmin && (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-2xl px-4 py-3 text-xs text-amber-800 dark:text-amber-300">
          {bn
            ? 'সতর্কতা: কেবল Super Admin গ্লোবাল সিস্টেম সেটিংস, API ভল্ট এবং অ্যাডমিন তালিকা পরিবর্তন করতে পারেন।'
            : 'Notice: Only Super Admins can modify global settings, API secrets, and administrator roles.'}
        </div>
      )}

      {error && (
        <div className="bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 rounded-2xl px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {user && isSuperAdmin && (
        <BackendApiHub
          user={user}
          bn={bn}
          showToast={showToast}
          onStatusSynced={() => void load()}
        />
      )}

      {loading && !settings && (
        <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-6 text-center text-sm text-gray-400">
          {bn ? 'সিস্টেম কনফিগারেশন লোড হচ্ছে...' : 'Loading platform configuration...'}
        </div>
      )}

      {settings && (
        <form onSubmit={handleSave} className="space-y-6">
          <section className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-6 space-y-4">
            <h2 className="text-sm font-bold text-gray-900 dark:text-zinc-100">
              {bn ? 'ব্র্যান্ড ও সাপোর্ট তথ্য' : 'Brand & Support Contact'}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-gray-700 dark:text-zinc-300 mb-1">
                  {bn ? 'ব্র্যান্ডের নাম' : 'Brand Name'}
                </label>
                <input
                  type="text"
                  disabled={!isSuperAdmin}
                  value={settings.brandName}
                  onChange={(e) => setSettings({ ...settings, brandName: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm outline-none focus:border-[#D9571A]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 dark:text-zinc-300 mb-1">
                  {bn ? 'সাপোর্ট ইমেইল' : 'Support Email'}
                </label>
                <input
                  type="email"
                  disabled={!isSuperAdmin}
                  value={settings.supportEmail}
                  onChange={(e) => setSettings({ ...settings, supportEmail: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm outline-none focus:border-[#D9571A]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 dark:text-zinc-300 mb-1">
                  {bn ? 'সাপোর্ট ফোন' : 'Support Phone'}
                </label>
                <input
                  type="text"
                  disabled={!isSuperAdmin}
                  value={settings.supportPhone}
                  onChange={(e) => setSettings({ ...settings, supportPhone: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm outline-none focus:border-[#D9571A]"
                />
              </div>
            </div>
          </section>

          <section className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-6 space-y-4">
            <h2 className="text-sm font-bold text-gray-900 dark:text-zinc-100">
              {bn ? 'প্ল্যাটফর্ম কন্ট্রোল ও সীমা' : 'Operational Toggles & Limits'}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {[
                {
                  key: 'maintenanceMode' as const,
                  title: bn ? 'মেইনটেন্যান্স মোড' : 'Maintenance Mode',
                  desc: bn ? 'চালু করলে ক্লায়েন্ট AI ও সাধারণ সেবা সাময়িক বন্ধ থাকবে।' : 'Pauses non-admin AI endpoints.',
                  val: settings.maintenanceMode,
                },
                {
                  key: 'registrationsOpen' as const,
                  title: bn ? 'নতুন রেজিস্ট্রেশন চালু' : 'Registrations Open',
                  desc: bn ? 'বন্ধ করলে নতুন সাইনআপ পেজে বিজ্ঞপ্তি দেখাবে।' : 'Shows pause notice on sign-up.',
                  val: settings.registrationsOpen,
                },
                {
                  key: 'globalAIEnabled' as const,
                  title: bn ? 'গ্লোবাল AI কিল-সুইচ (চালু)' : 'Global AI Engine Enabled',
                  desc: bn ? 'বন্ধ করলে সব পেজের অটোমেটিক AI রিপ্লাই সাথে সাথে থেমে যাবে।' : 'Emergency switch for all AI replies.',
                  val: settings.globalAIEnabled,
                },
                {
                  key: 'webhookFailureAlertsEnabled' as const,
                  title: bn ? 'ওয়েবহুক ত্রুটি অ্যালার্ট' : 'Webhook Failure Alerts',
                  desc: bn ? 'ত্রুটির লগ ও সতর্কতা ফ্ল্যাগ সক্রিয় রাখে।' : 'Flags webhook delivery errors.',
                  val: settings.webhookFailureAlertsEnabled,
                },
                {
                  key: 'salesAgentEnabled' as const,
                  title: bn ? 'Agent 1: AI Sales Agent চালু' : 'Agent 1: AI Sales Agent Enabled',
                  desc: bn ? 'বন্ধ করলে সব কাস্টমার মেসেঞ্জার অটো-রিপ্লাই থেমে যাবে।' : 'Controls Messenger Customer AI Sales Agent separately.',
                  val: settings.salesAgentEnabled !== false,
                },
                {
                  key: 'assistantEnabled' as const,
                  title: bn ? 'Agent 2: SaaS AI Help Assistant চালু' : 'Agent 2: SaaS AI Assistant Enabled',
                  desc: bn ? 'ড্যাশবোর্ডের ডান পাশের সহায়ক চ্যাট আলাদাভাবে নিয়ন্ত্রণ করুন।' : 'Controls the right-side dashboard AI Help Assistant separately.',
                  val: settings.assistantEnabled !== false,
                },
              ].map((item) => (
                <label
                  key={item.key}
                  className="flex items-start gap-3 p-3.5 rounded-xl border border-gray-200 dark:border-zinc-800 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    disabled={!isSuperAdmin}
                    checked={item.val}
                    onChange={(e) => setSettings({ ...settings, [item.key]: e.target.checked })}
                    className="mt-1 accent-[#D9571A]"
                  />
                  <div>
                    <div className="text-sm font-semibold text-gray-900 dark:text-zinc-100">{item.title}</div>
                    <div className="text-xs text-gray-500 dark:text-zinc-400">{item.desc}</div>
                  </div>
                </label>
              ))}
            </div>

            <div>
              <label className="block text-xs font-medium text-gray-700 dark:text-zinc-300 mb-1">
                {bn ? 'মেইনটেন্যান্স বার্তা (বাংলা)' : 'Maintenance Banner Message (Bengali)'}
              </label>
              <input
                type="text"
                disabled={!isSuperAdmin}
                value={settings.maintenanceMessageBn}
                onChange={(e) => setSettings({ ...settings, maintenanceMessageBn: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm outline-none focus:border-[#D9571A]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              <div>
                <label className="block text-xs font-medium text-gray-700 dark:text-zinc-300 mb-1">
                  {bn ? 'দৈনিক ডিফল্ট AI রিপ্লাই' : 'Default Daily AI Limit'}
                </label>
                <input
                  type="number"
                  min={10}
                  disabled={!isSuperAdmin}
                  value={settings.defaultDailyAIReplyLimit}
                  onChange={(e) =>
                    setSettings({ ...settings, defaultDailyAIReplyLimit: Number(e.target.value) || 0 })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 dark:text-zinc-300 mb-1">
                  {bn ? 'লো ক্রেডিট সীমা' : 'Low Credit Threshold'}
                </label>
                <input
                  type="number"
                  min={1}
                  disabled={!isSuperAdmin}
                  value={settings.lowCreditAlertThreshold}
                  onChange={(e) =>
                    setSettings({ ...settings, lowCreditAlertThreshold: Number(e.target.value) || 0 })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 dark:text-zinc-300 mb-1">
                  {bn ? 'ক্রিটিক্যাল ক্রেডিট সীমা' : 'Critical Threshold'}
                </label>
                <input
                  type="number"
                  min={0}
                  disabled={!isSuperAdmin}
                  value={settings.criticalCreditAlertThreshold}
                  onChange={(e) =>
                    setSettings({ ...settings, criticalCreditAlertThreshold: Number(e.target.value) || 0 })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 dark:text-zinc-300 mb-1">
                  {bn ? 'Assistant দৈনিক কোটা' : 'Assistant Daily'}
                </label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  disabled={!isSuperAdmin}
                  value={settings.assistantDailyLimit ?? 50}
                  onChange={(e) =>
                    setSettings({ ...settings, assistantDailyLimit: Number(e.target.value) || 50 })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 dark:text-zinc-300 mb-1">
                  {bn ? 'Assistant মাসিক কোটা' : 'Assistant Monthly'}
                </label>
                <input
                  type="number"
                  min={5}
                  max={10000}
                  disabled={!isSuperAdmin}
                  value={settings.assistantMonthlyLimit ?? 500}
                  onChange={(e) =>
                    setSettings({ ...settings, assistantMonthlyLimit: Number(e.target.value) || 500 })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm tabular-nums"
                />
              </div>
            </div>

            {isSuperAdmin && (
              <div className="flex flex-wrap items-center gap-3 pt-2">
                <input
                  type="text"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={bn ? 'পরিবর্তনের কারণ (অডিট লগের জন্য)...' : 'Audit note / reason...'}
                  className="flex-1 min-w-[220px] px-3 py-2.5 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm"
                />
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] disabled:opacity-60 text-white text-sm font-semibold"
                >
                  <Save size={15} />
                  <span>{saving ? (bn ? 'সংরক্ষণ হচ্ছে...' : 'Saving...') : bn ? 'সেটিংস সংরক্ষণ' : 'Save Settings'}</span>
                </button>
              </div>
            )}
          </section>
        </form>
      )}

      {/* Admin Role & Access Control Roster */}
      {roster && (
        <section className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-6 space-y-5">
          <div className="flex items-center gap-2">
            <ShieldCheck size={17} className="text-[#D9571A]" />
            <div>
              <h2 className="text-sm font-bold text-gray-900 dark:text-zinc-100">
                {bn ? 'অ্যাডমিন ভূমিকা ও অ্যাক্সেস নিয়ন্ত্রণ (RBAC)' : 'Admin Role & Access Control (RBAC)'}
              </h2>
              <p className="text-xs text-gray-500 dark:text-zinc-400">
                {bn ? 'প্রধান সুপার অ্যাডমিন:' : 'Primary Super Admin:'}{' '}
                <span className="font-semibold text-gray-800 dark:text-zinc-200">{roster.primaryAdminEmail}</span>
              </p>
            </div>
          </div>

          {roster.envAllowlistEmails.length > 0 && (
            <div className="text-xs space-y-1">
              <div className="font-semibold text-gray-600 dark:text-zinc-400">
                {bn ? 'সার্ভার Allowlist সুপার অ্যাডমিন:' : 'Server Allowlist Super Admins:'}
              </div>
              <div className="flex flex-wrap gap-2">
                {roster.envAllowlistEmails.map((em) => (
                  <span
                    key={em}
                    className="px-3 py-1 rounded-lg bg-gray-100 dark:bg-zinc-800 font-mono text-gray-700 dark:text-zinc-200"
                  >
                    {em}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Firestore Admins Table */}
          <div className="overflow-x-auto border border-gray-200 dark:border-zinc-800 rounded-xl">
            <table className="w-full text-xs text-left">
              <thead className="bg-gray-50 dark:bg-zinc-800/70 text-gray-500 dark:text-zinc-400">
                <tr>
                  <th className="px-3 py-2.5">{bn ? 'অ্যাডমিন' : 'Administrator'}</th>
                  <th className="px-3 py-2.5">UID</th>
                  <th className="px-3 py-2.5">{bn ? 'ভূমিকা (Role)' : 'Role'}</th>
                  <th className="px-3 py-2.5">{bn ? 'যুক্ত হয়েছে' : 'Added'}</th>
                  {isSuperAdmin && <th className="px-3 py-2.5 text-right">{bn ? 'অ্যাকশন' : 'Action'}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-zinc-800">
                {roster.firestoreAdmins.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-3 py-6 text-center text-gray-400">
                      {bn ? 'অতিরিক্ত কোনো অ্যাডমিন এখনো যুক্ত করা হয়নি।' : 'No delegated admin accounts configured yet.'}
                    </td>
                  </tr>
                ) : (
                  roster.firestoreAdmins.map((adm) => {
                    const protectedPrimary =
                      adm.email.toLowerCase() === roster.primaryAdminEmail.toLowerCase() || adm.uid === user?.uid;
                    return (
                      <tr key={adm.uid}>
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-gray-900 dark:text-zinc-100">{adm.label || adm.email}</div>
                          <div className="text-gray-500">{adm.email}</div>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-gray-500">{adm.uid}</td>
                        <td className="px-3 py-2.5">
                          {isSuperAdmin && !protectedPrimary ? (
                            <select
                              disabled={updatingAdminUid === adm.uid}
                              value={adm.role || 'admin'}
                              onChange={(e) => void handleRoleChange(adm.uid, e.target.value as AdminRole)}
                              className="px-2.5 py-1 rounded-lg border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-semibold"
                            >
                              <option value="super_admin">super_admin</option>
                              <option value="admin">admin</option>
                              <option value="support_admin">support_admin</option>
                            </select>
                          ) : (
                            <span className="px-2 py-0.5 rounded bg-[#FFF1EB] text-[#D9571A] font-semibold">
                              {adm.role || 'super_admin'}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 tabular-nums text-gray-400">
                          {adm.createdAt ? adm.createdAt.slice(0, 10) : '—'}
                        </td>
                        {isSuperAdmin && (
                          <td className="px-3 py-2.5 text-right">
                            {protectedPrimary ? (
                              <span className="text-[11px] text-gray-400">{bn ? 'সুরক্ষিত' : 'Protected'}</span>
                            ) : (
                              <button
                                type="button"
                                disabled={updatingAdminUid === adm.uid}
                                onClick={() => void handleRemoveAdmin(adm.uid, adm.email)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 font-semibold"
                              >
                                <Trash2 size={12} />
                                {bn ? 'সরান' : 'Revoke'}
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Add Admin Form (Super Admin Only) */}
          {isSuperAdmin && (
            <form onSubmit={handleAddAdmin} className="rounded-xl border border-gray-200 dark:border-zinc-800 p-4 space-y-3">
              <div className="text-xs font-bold text-gray-800 dark:text-zinc-200">
                {bn ? 'নতুন অ্যাডমিন যুক্ত করুন' : 'Delegate New Admin Role'}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
                <input
                  type="text"
                  required
                  value={newAdminUid}
                  onChange={(e) => setNewAdminUid(e.target.value)}
                  placeholder="Firebase User UID"
                  className="px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-mono"
                />
                <input
                  type="email"
                  required
                  value={newAdminEmail}
                  onChange={(e) => setNewAdminEmail(e.target.value)}
                  placeholder="Admin Email"
                  className="px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950"
                />
                <input
                  type="text"
                  value={newAdminLabel}
                  onChange={(e) => setNewAdminLabel(e.target.value)}
                  placeholder={bn ? 'নাম / লেবেল (ঐচ্ছিক)' : 'Name / Label (optional)'}
                  className="px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950"
                />
                <select
                  value={newAdminRole}
                  onChange={(e) => setNewAdminRole(e.target.value as AdminRole)}
                  className="px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 font-semibold"
                >
                  <option value="admin">admin (Operations)</option>
                  <option value="support_admin">support_admin (Read + Support)</option>
                  <option value="super_admin">super_admin (Full Control)</option>
                </select>
              </div>
              <button
                type="submit"
                disabled={addingAdmin}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] disabled:opacity-60 text-white text-xs font-semibold"
              >
                <Plus size={14} />
                <span>{addingAdmin ? (bn ? 'যুক্ত হচ্ছে...' : 'Adding...') : bn ? 'অ্যাডমিন যুক্ত করুন' : 'Add Admin'}</span>
              </button>
            </form>
          )}
        </section>
      )}

      {aiUsage && (
        <section className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Activity size={17} className="text-[#D9571A]" />
              <h2 className="text-sm font-bold text-gray-900 dark:text-zinc-100">
                {bn
                  ? 'AI টোকেন ব্যবহার ও ত্রুটির অ্যানালিটিক্স'
                  : 'AI Token Usage & Error Logs'}
              </h2>
            </div>
            <span className="text-xs text-gray-400">{bn ? 'সর্বশেষ ১০০টি অনুরোধ' : 'Latest 100 requests'}</span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="p-3.5 rounded-xl bg-gray-50 dark:bg-zinc-800/60 border border-gray-100 dark:border-zinc-800">
              <div className="text-xs text-gray-500">{bn ? 'মোট অনুরোধ' : 'Total Requests'}</div>
              <div className="text-lg font-bold tabular-nums mt-0.5">{aiUsage.totals.requests}</div>
              <div className="text-[11px] text-gray-500 tabular-nums">
                Groq: {aiUsage.totals.groqRequests ?? 0} · OpenAI: {aiUsage.totals.openaiRequests}
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-gray-50 dark:bg-zinc-800/60 border border-gray-100 dark:border-zinc-800">
              <div className="text-xs text-gray-500">{bn ? 'ইনপুট / আউটপুট' : 'In / Out Tokens'}</div>
              <div className="text-sm font-bold tabular-nums mt-1">
                {aiUsage.totals.inputTokens.toLocaleString()} / {aiUsage.totals.outputTokens.toLocaleString()}
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-gray-50 dark:bg-zinc-800/60 border border-gray-100 dark:border-zinc-800">
              <div className="text-xs text-gray-500">{bn ? 'মোট টোকেন' : 'Total Tokens'}</div>
              <div className="text-lg font-bold tabular-nums mt-0.5">{aiUsage.totals.totalTokens.toLocaleString()}</div>
            </div>
            <div className="p-3.5 rounded-xl bg-gray-50 dark:bg-zinc-800/60 border border-gray-100 dark:border-zinc-800">
              <div className="text-xs text-gray-500">AI Assistant</div>
              <div className="text-lg font-bold tabular-nums mt-0.5">{aiUsage.totals.assistantRequests ?? 0} calls</div>
            </div>
            <div className="p-3.5 rounded-xl bg-gray-50 dark:bg-zinc-800/60 border border-gray-100 dark:border-zinc-800">
              <div className="text-xs text-gray-500">{bn ? 'ব্যর্থতা ও খরচ' : 'Failures & Cost'}</div>
              <div className="text-lg font-bold tabular-nums mt-0.5">${aiUsage.totals.estimatedCostUsd.toFixed(4)}</div>
              <div className="text-[11px] text-rose-600 tabular-nums">Failed: {aiUsage.totals.failedRequests}</div>
            </div>
          </div>

          {aiUsage.errorLogs && aiUsage.errorLogs.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-700 dark:text-rose-400">
                <AlertTriangle size={14} />
                <span>{bn ? 'সাম্প্রতিক AI API ত্রুটির লগ' : 'Recent AI API Error Logs'}</span>
              </div>
              <div className="overflow-x-auto border border-rose-200 dark:border-rose-900 rounded-xl">
                <table className="w-full text-xs text-left">
                  <thead className="bg-rose-50/70 dark:bg-rose-950/40 text-rose-900 dark:text-rose-300 border-b border-rose-200 dark:border-rose-900">
                    <tr>
                      <th className="py-2 px-3 font-semibold">Time</th>
                      <th className="py-2 px-3 font-semibold">Tenant</th>
                      <th className="py-2 px-3 font-semibold">Purpose</th>
                      <th className="py-2 px-3 font-semibold">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-rose-100 dark:divide-rose-900/50">
                    {aiUsage.errorLogs.slice(0, 12).map((errLog) => (
                      <tr key={errLog.usageId}>
                        <td className="py-2 px-3 font-mono text-[11px] tabular-nums">{errLog.createdAt.slice(0, 19).replace('T', ' ')}</td>
                        <td className="py-2 px-3 font-mono">{errLog.tenantId}</td>
                        <td className="py-2 px-3">{errLog.purpose}</td>
                        <td className="py-2 px-3 text-rose-700 dark:text-rose-400">{errLog.errorCode} {errLog.errorMessage ? `— ${errLog.errorMessage}` : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Human Support & Plan Upgrade Requests */}
      <section className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <LifeBuoy size={17} className="text-[#D9571A]" />
            <div>
              <h2 className="text-sm font-bold text-gray-900 dark:text-zinc-100">
                {bn ? 'হিউম্যান সাপোর্ট ও প্যাকেজ আপগ্রেড অনুরোধ' : 'Human Support & Plan Upgrade Requests'}
              </h2>
              <p className="text-xs text-gray-500 dark:text-zinc-400">
                {bn
                  ? 'SaaS AI Assistant-এর মাধ্যমে ব্যবহারকারীদের পাঠানো টিকিট এখান থেকে পরিচালনা করুন।'
                  : 'Manage support and upgrade tickets submitted by merchants.'}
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
                    : 'bg-gray-50 dark:bg-zinc-800 text-gray-700 dark:text-zinc-300 border-gray-200 dark:border-zinc-700'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>

        {(() => {
          const filtered =
            ticketFilter === 'all' ? supportTickets : supportTickets.filter((t) => t.status === ticketFilter);
          if (filtered.length === 0) {
            return (
              <div className="py-6 text-center text-xs text-gray-500 border border-dashed border-gray-200 dark:border-zinc-800 rounded-xl">
                {bn ? 'কোনো সাপোর্ট টিকিট নেই।' : 'No support tickets match this filter.'}
              </div>
            );
          }
          return (
            <div className="space-y-3">
              {filtered.map((t) => (
                <div
                  key={t.ticketId}
                  className="p-4 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50/50 dark:bg-zinc-800/40 space-y-2.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold">{t.subject}</div>
                      <div className="text-xs text-gray-500 tabular-nums">
                        {t.businessName} · {t.userEmail || t.tenantId} · {t.createdAt.slice(0, 10)}
                      </div>
                    </div>
                    <span className="text-xs font-semibold capitalize text-[#D9571A]">
                      {t.status} · {t.urgency}
                    </span>
                  </div>
                  <p className="text-xs text-gray-700 dark:text-zinc-300 whitespace-pre-wrap">{t.details}</p>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={ticketNotes[t.ticketId] ?? t.adminNote ?? ''}
                      onChange={(e) => setTicketNotes((prev) => ({ ...prev, [t.ticketId]: e.target.value }))}
                      placeholder={bn ? 'অ্যাডমিন নোট লিখুন...' : 'Add admin response note...'}
                      className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs"
                    />
                    <button
                      type="button"
                      disabled={updatingTicketId === t.ticketId}
                      onClick={() => void handleUpdateTicket(t, 'in_progress')}
                      className="px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-xs font-semibold text-amber-900"
                    >
                      In Progress
                    </button>
                    <button
                      type="button"
                      disabled={updatingTicketId === t.ticketId}
                      onClick={() => void handleUpdateTicket(t, 'resolved')}
                      className="px-3 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 text-xs font-semibold text-emerald-800"
                    >
                      Resolve
                    </button>
                  </div>
                </div>
              ))}
            </div>
          );
        })()}
      </section>

      {user && isSuperAdmin && <SalesAgentControlCard user={user} bn={bn} showToast={showToast} />}
      {user && isSuperAdmin && <DeploymentDropPackages user={user} bn={bn} showToast={showToast} />}
    </div>
  );
}
