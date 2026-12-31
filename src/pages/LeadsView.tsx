import React, { useCallback, useEffect, useState } from 'react';
import {
  Ban,
  Bell,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  cancelSalesFollowUp,
  createSalesLead,
  deleteSalesLead,
  fetchFollowUps,
  fetchSalesLeads,
  fetchSocialCommerceIntelligence,
  LEAD_STATUSES,
  optOutSalesLead,
  scheduleSalesFollowUp,
  updateSalesLead,
  type FollowUpChannel,
  type FollowUpRecord,
  type LeadSource,
  type LeadStatus,
  type SalesLeadRecord,
  type SocialCommerceIntelligence,
} from '../services/salesCrmClient';

const PRIORITY_STYLE: Record<SalesLeadRecord['priority'], string> = {
  high: 'text-rose-700 font-semibold',
  medium: 'text-amber-700 font-semibold',
  low: 'text-gray-500 font-medium',
};

export function LeadsView() {
  const { user, language } = useApp();
  const bn = language === 'bn';

  const [tab, setTab] = useState<'leads' | 'followups' | 'automation'>('leads');
  const [leads, setLeads] = useState<SalesLeadRecord[]>([]);
  const [followUps, setFollowUps] = useState<FollowUpRecord[]>([]);
  const [intel, setIntel] = useState<SocialCommerceIntelligence | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | LeadStatus>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | SalesLeadRecord['priority']>('all');

  const [showAddModal, setShowAddModal] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newProducts, setNewProducts] = useState('');
  const [newBudget, setNewBudget] = useState('');
  const [newReqs, setNewReqs] = useState('');
  const [newSource, setNewSource] = useState<LeadSource>('manual');
  const [newConsent, setNewConsent] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [scheduleLead, setScheduleLead] = useState<SalesLeadRecord | null>(null);
  const [fuChannel, setFuChannel] = useState<FollowUpChannel>('manual');
  const [fuDelay, setFuDelay] = useState(120);
  const [fuMessage, setFuMessage] = useState('');

  const loadAll = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError('');
    try {
      const [leadsRes, fuRes, intelRes] = await Promise.all([
        fetchSalesLeads(user),
        fetchFollowUps(user),
        fetchSocialCommerceIntelligence(user).catch(() => null),
      ]);
      setLeads(leadsRes.leads);
      setFollowUps(fuRes.followUps);
      if (intelRes) setIntel(intelRes.intelligence);
    } catch (err) {
      setError(err instanceof Error ? err.message : bn ? 'তথ্য লোড করা যায়নি।' : 'Failed to load CRM data.');
    } finally {
      setLoading(false);
    }
  }, [user, bn]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const flash = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), 3500);
  };

  const handleAddLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (!newName.trim()) {
      setError(bn ? 'কাস্টমারের নাম দিন।' : 'Please enter customer name.');
      return;
    }
    if (!newConsent) {
      setError(bn ? 'লিড সেভ করতে কাস্টমারের সম্মতি (consent) নিশ্চিত করুন।' : 'Customer consent is required to save a lead.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await createSalesLead(user, {
        customerName: newName.trim(),
        phone: newPhone.trim(),
        email: newEmail.trim(),
        interestedProducts: newProducts
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        budget: newBudget.trim() ? Number(newBudget) : null,
        requirements: newReqs.trim(),
        source: newSource,
        consentGiven: newConsent,
      });
      setShowAddModal(false);
      setNewName('');
      setNewPhone('');
      setNewEmail('');
      setNewProducts('');
      setNewBudget('');
      setNewReqs('');
      flash(bn ? 'লিড সফলভাবে সংরক্ষণ হয়েছে।' : 'Lead saved successfully.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : bn ? 'লিড সেভ ব্যর্থ হয়েছে।' : 'Failed to save lead.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (lead: SalesLeadRecord, status: LeadStatus) => {
    if (!user) return;
    try {
      await updateSalesLead(user, lead.leadId, { status });
      setLeads((prev) => prev.map((l) => (l.leadId === lead.leadId ? { ...l, status } : l)));
      flash(bn ? 'লিড স্ট্যাটাস আপডেট হয়েছে।' : 'Lead status updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Status update failed.');
    }
  };

  const handleOptOut = async (lead: SalesLeadRecord) => {
    if (!user) return;
    try {
      const res = await optOutSalesLead(user, lead.leadId, 'merchant_opt_out');
      flash(
        bn
          ? `অপ্ট-আউট সম্পন্ন (${res.cancelledFollowUps} টি ফলো-আপ বাতিল)।`
          : `Customer opted out (${res.cancelledFollowUps} reminders cancelled).`
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Opt-out failed.');
    }
  };

  const handleDelete = async (leadId: string) => {
    if (!user) return;
    try {
      await deleteSalesLead(user, leadId);
      setLeads((prev) => prev.filter((l) => l.leadId !== leadId));
      flash(bn ? 'লিড মুছে ফেলা হয়েছে।' : 'Lead deleted.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const handleScheduleFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !scheduleLead) return;
    setSubmitting(true);
    setError('');
    try {
      await scheduleSalesFollowUp(user, {
        leadId: scheduleLead.leadId,
        channel: fuChannel,
        delayMinutes: fuDelay,
        messageTemplate: fuMessage.trim() || undefined,
        language: bn ? 'bn' : 'en',
      });
      setScheduleLead(null);
      setFuMessage('');
      flash(bn ? 'ফলো-আপ রিমাইন্ডার শিডিউল হয়েছে।' : 'Follow-up reminder scheduled.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to schedule follow-up.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelFollowUp = async (followUpId: string) => {
    if (!user) return;
    try {
      await cancelSalesFollowUp(user, followUpId);
      flash(bn ? 'ফলো-আপ বাতিল হয়েছে।' : 'Follow-up cancelled.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel follow-up.');
    }
  };

  const filteredLeads = leads.filter((l) => {
    if (statusFilter !== 'all' && l.status !== statusFilter) return false;
    if (priorityFilter !== 'all' && l.priority !== priorityFilter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const hay = `${l.customerName} ${l.phone} ${l.email} ${l.interestedProducts.join(' ')} ${l.requirements}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const totalLeads = leads.length;
  const highIntentCount = leads.filter((l) => l.priority === 'high').length;
  const qualifiedCount = leads.filter((l) => l.status === 'Qualified' || l.status === 'Converted').length;
  const convertedCount = leads.filter((l) => l.status === 'Converted').length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">
            {bn ? 'লিডস ও CRM' : 'Leads & CRM'}
          </h1>
          <p className="text-sm text-gray-500 mt-0.5">
            {bn
              ? 'কাস্টমারের সম্মতিসহ সংগৃহীত লিড, বাইং ইনটেন্ট স্কোর এবং ফলো-আপ রিমাইন্ডার পরিচালনা করুন।'
              : 'Manage consent-gated leads, buyer intent priority, and opt-out-safe follow-up reminders.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-700 hover:bg-gray-50"
          >
            <RefreshCw size={14} />
            {bn ? 'রিফ্রেশ' : 'Refresh'}
          </button>
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#D9571A] hover:bg-[#c24d16] text-white text-xs font-semibold"
          >
            <Plus size={14} />
            {bn ? 'নতুন লিড' : 'Add Lead'}
          </button>
        </div>
      </div>

      {notice && (
        <div className="px-4 py-2.5 rounded-xl border border-emerald-200 bg-emerald-50 text-xs font-medium text-emerald-800">
          {notice}
        </div>
      )}
      {error && (
        <div className="px-4 py-2.5 rounded-xl border border-rose-200 bg-rose-50 text-xs font-medium text-rose-800">
          {error}
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-gray-200/80 p-5">
          <div className="text-xs text-gray-500">{bn ? 'মোট লিড' : 'Total Leads'}</div>
          <div className="text-2xl font-bold font-display tabular-nums text-gray-900 mt-1">{totalLeads}</div>
        </div>
        <div className="bg-white rounded-2xl border border-gray-200/80 p-5">
          <div className="text-xs text-gray-500">{bn ? 'হাই-ইনটেন্ট লিড' : 'High-Intent Leads'}</div>
          <div className="text-2xl font-bold font-display tabular-nums text-rose-600 mt-1">{highIntentCount}</div>
        </div>
        <div className="bg-white rounded-2xl border border-gray-200/80 p-5">
          <div className="text-xs text-gray-500">{bn ? 'কোয়ালিফায়েড লিড' : 'Qualified Leads'}</div>
          <div className="text-2xl font-bold font-display tabular-nums text-[#D9571A] mt-1">{qualifiedCount}</div>
        </div>
        <div className="bg-white rounded-2xl border border-gray-200/80 p-5">
          <div className="text-xs text-gray-500">{bn ? 'কনভার্টেড লিড' : 'Converted Leads'}</div>
          <div className="text-2xl font-bold font-display tabular-nums text-emerald-700 mt-1">{convertedCount}</div>
        </div>
      </div>

      <div className="flex items-center gap-2 border-b border-gray-200">
        <button
          type="button"
          onClick={() => setTab('leads')}
          className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors ${
            tab === 'leads'
              ? 'border-[#D9571A] text-[#D9571A]'
              : 'border-transparent text-gray-500 hover:text-gray-800'
          }`}
        >
          {bn ? `লিড তালিকা (${leads.length})` : `Leads (${leads.length})`}
        </button>
        <button
          type="button"
          onClick={() => setTab('followups')}
          className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors ${
            tab === 'followups'
              ? 'border-[#D9571A] text-[#D9571A]'
              : 'border-transparent text-gray-500 hover:text-gray-800'
          }`}
        >
          {bn ? `ফলো-আপ রিমাইন্ডার (${followUps.length})` : `Follow-Ups (${followUps.length})`}
        </button>
        <button
          type="button"
          onClick={() => setTab('automation')}
          className={`px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors ${
            tab === 'automation'
              ? 'border-[#D9571A] text-[#D9571A]'
              : 'border-transparent text-gray-500 hover:text-gray-800'
          }`}
        >
          {bn ? 'অটোমেশন ও সেগমেন্ট' : 'Automation & Segments'}
        </button>
      </div>

      {tab === 'leads' ? (
        <div className="bg-white rounded-2xl border border-gray-200/80 p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={bn ? 'নাম, ফোন বা পণ্য দিয়ে খুঁজুন...' : 'Search name, phone, or product...'}
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 text-xs outline-none focus:border-[#D9571A]"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | LeadStatus)}
              className="px-3 py-2 rounded-xl border border-gray-200 text-xs bg-white outline-none focus:border-[#D9571A]"
            >
              <option value="all">{bn ? 'সব স্ট্যাটাস' : 'All statuses'}</option>
              {LEAD_STATUSES.map((st) => (
                <option key={st} value={st}>{st}</option>
              ))}
            </select>
            <select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value as 'all' | SalesLeadRecord['priority'])}
              className="px-3 py-2 rounded-xl border border-gray-200 text-xs bg-white outline-none focus:border-[#D9571A]"
            >
              <option value="all">{bn ? 'সব প্রায়োরিটি' : 'All priorities'}</option>
              <option value="high">High Intent</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </div>

          {loading ? (
            <div className="py-10 text-center text-xs text-gray-500">
              {bn ? 'লিড লোড হচ্ছে...' : 'Loading leads...'}
            </div>
          ) : filteredLeads.length === 0 ? (
            <div className="py-10 text-center text-xs text-gray-500 border border-dashed border-gray-200 rounded-xl">
              {bn
                ? 'এখনো কোনো লিড সংরক্ষিত হয়নি। AI Sales Agent কাস্টমারের সম্মতি পেলে এখানে স্বয়ংক্রিয়ভাবে লিড যুক্ত হবে।'
                : 'No leads yet. Leads captured with customer consent by your AI Sales Agent will appear here.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-gray-100 text-gray-500">
                    <th className="py-2.5 pr-3 font-semibold">{bn ? 'কাস্টমার' : 'Customer'}</th>
                    <th className="py-2.5 px-3 font-semibold">{bn ? 'আগ্রহী পণ্য / চাহিদা' : 'Products / Needs'}</th>
                    <th className="py-2.5 px-3 font-semibold">{bn ? 'বাজেট' : 'Budget'}</th>
                    <th className="py-2.5 px-3 font-semibold">{bn ? 'ইনটেন্ট' : 'Intent'}</th>
                    <th className="py-2.5 px-3 font-semibold">{bn ? 'স্ট্যাটাস' : 'Status'}</th>
                    <th className="py-2.5 pl-3 font-semibold text-right">{bn ? 'অ্যাকশন' : 'Actions'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredLeads.map((lead) => (
                    <tr key={lead.leadId} className="align-top hover:bg-gray-50/70">
                      <td className="py-3 pr-3">
                        <div className="font-semibold text-gray-900">{lead.customerName}</div>
                        <div className="text-gray-500 mt-0.5 tabular-nums">
                          {lead.phone || '—'} {lead.email ? `· ${lead.email}` : ''}
                        </div>
                        <div className="text-[11px] text-gray-400 mt-0.5">
                          {lead.source} · {lead.consentGiven ? 'Consent verified' : 'No consent'}
                          {lead.optedOut ? ' · OPTED OUT' : ''}
                        </div>
                      </td>
                      <td className="py-3 px-3 max-w-[240px]">
                        <div className="text-gray-800">
                          {lead.interestedProducts.length > 0 ? lead.interestedProducts.join(', ') : '—'}
                        </div>
                        {lead.requirements && (
                          <div className="text-gray-500 mt-0.5 line-clamp-2">{lead.requirements}</div>
                        )}
                      </td>
                      <td className="py-3 px-3 tabular-nums text-gray-800">
                        {lead.budget !== null ? `৳${lead.budget.toLocaleString()}` : '—'}
                      </td>
                      <td className="py-3 px-3 tabular-nums">
                        <span className={PRIORITY_STYLE[lead.priority]}>
                          {lead.priority.toUpperCase()} ({lead.intentScore})
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        <select
                          value={lead.status}
                          onChange={(e) => void handleStatusChange(lead, e.target.value as LeadStatus)}
                          className="px-2 py-1 rounded-lg border border-gray-200 bg-white text-xs outline-none focus:border-[#D9571A]"
                        >
                          {LEAD_STATUSES.map((st) => (
                            <option key={st} value={st}>{st}</option>
                          ))}
                        </select>
                      </td>
                      <td className="py-3 pl-3 text-right whitespace-nowrap space-x-1.5">
                        {!lead.optedOut && lead.status !== 'Converted' && lead.status !== 'Lost' && (
                          <button
                            type="button"
                            title={bn ? 'ফলো-আপ শিডিউল করুন' : 'Schedule follow-up'}
                            onClick={() => {
                              setScheduleLead(lead);
                              setFuChannel(lead.source === 'web_chat' ? 'manual' : lead.source);
                            }}
                            className="p-1.5 rounded-lg border border-gray-200 text-gray-600 hover:text-[#D9571A] hover:border-[#D9571A]"
                          >
                            <Bell size={13} />
                          </button>
                        )}
                        {!lead.optedOut && (
                          <button
                            type="button"
                            title={bn ? 'অপ্ট-আউট করুন' : 'Mark opted out'}
                            onClick={() => void handleOptOut(lead)}
                            className="p-1.5 rounded-lg border border-gray-200 text-gray-600 hover:text-amber-700 hover:border-amber-400"
                          >
                            <Ban size={13} />
                          </button>
                        )}
                        <button
                          type="button"
                          title={bn ? 'মুছে ফেলুন' : 'Delete lead'}
                          onClick={() => void handleDelete(lead.leadId)}
                          className="p-1.5 rounded-lg border border-gray-200 text-gray-500 hover:text-rose-600 hover:border-rose-300"
                        >
                          <Trash2 size={13} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : tab === 'followups' ? (
        <div className="bg-white rounded-2xl border border-gray-200/80 p-5 space-y-3">
          <div className="text-xs text-gray-500">
            {bn
              ? 'দ্রষ্টব্য: স্বয়ংক্রিয়ভাবে বাইরে মেসেজ/ইমেইল পাঠানোর জন্য অনুমোদিত WhatsApp/Messenger/Email ইন্টিগ্রেশন প্রয়োজন। অপ্ট-আউট করা কাস্টমারদের রিমাইন্ডার স্বয়ংক্রিয়ভাবে বন্ধ থাকে।'
              : 'Note: Outbound dispatch requires authorized WhatsApp, Messenger, or email integrations. Reminders for opted-out customers are automatically suppressed.'}
          </div>
          {followUps.length === 0 ? (
            <div className="py-10 text-center text-xs text-gray-500 border border-dashed border-gray-200 rounded-xl">
              {bn ? 'কোনো ফলো-আপ রিমাইন্ডার শিডিউল নেই।' : 'No follow-up reminders scheduled.'}
            </div>
          ) : (
            <div className="space-y-2.5">
              {followUps.map((fu) => (
                <div
                  key={fu.followUpId}
                  className="p-4 rounded-xl border border-gray-200 flex flex-wrap items-start justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="text-sm font-semibold text-gray-900">
                      {fu.customerName}{' '}
                      <span className="text-xs font-normal text-gray-500">
                        · {fu.channel} · Attempt #{fu.attemptNumber}
                      </span>
                    </div>
                    <div className="text-xs text-gray-700">{fu.messageTemplate}</div>
                    <div className="text-[11px] text-gray-400 tabular-nums">
                      Scheduled: {fu.scheduledAt ? fu.scheduledAt.slice(0, 16).replace('T', ' ') : '—'} · Status: {fu.status}
                    </div>
                  </div>
                  {fu.status === 'scheduled' && (
                    <button
                      type="button"
                      onClick={() => void handleCancelFollowUp(fu.followUpId)}
                      className="px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50"
                    >
                      {bn ? 'বাতিল করুন' : 'Cancel'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-white rounded-2xl border border-gray-200/80 p-4">
              <div className="text-[11px] text-gray-500">{bn ? 'VIP / রিপিট কাস্টমার' : 'VIP / Repeat'}</div>
              <div className="text-xl font-bold tabular-nums text-emerald-700 mt-1">{intel?.segmentCounts.vip_repeat ?? 0}</div>
            </div>
            <div className="bg-white rounded-2xl border border-gray-200/80 p-4">
              <div className="text-[11px] text-gray-500">{bn ? 'হাই-ইনটেন্ট রেডি' : 'High-Intent'}</div>
              <div className="text-xl font-bold tabular-nums text-[#D9571A] mt-1">{intel?.segmentCounts.high_intent ?? 0}</div>
            </div>
            <div className="bg-white rounded-2xl border border-gray-200/80 p-4">
              <div className="text-[11px] text-gray-500">{bn ? 'অ্যাবানডনড চেকআউট' : 'Abandoned Checkout'}</div>
              <div className="text-xl font-bold tabular-nums text-rose-600 mt-1">{intel?.abandonedCheckoutCount ?? 0}</div>
            </div>
            <div className="bg-white rounded-2xl border border-gray-200/80 p-4">
              <div className="text-[11px] text-gray-500">{bn ? 'প্রাইস-সেন্সিটিভ' : 'Price-Sensitive'}</div>
              <div className="text-xl font-bold tabular-nums text-amber-700 mt-1">{intel?.segmentCounts.price_sensitive ?? 0}</div>
            </div>
            <div className="bg-white rounded-2xl border border-gray-200/80 p-4">
              <div className="text-[11px] text-gray-500">{bn ? 'সক্রিয় ২৪ ঘণ্টা উইন্ডো' : 'Active 24h Windows'}</div>
              <div className="text-xl font-bold tabular-nums text-gray-900 mt-1">
                {intel?.active24hWindows ?? 0}{' '}
                <span className="text-xs font-normal text-gray-400">/ {(intel?.active24hWindows ?? 0) + (intel?.expired24hWindows ?? 0)}</span>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-gray-200/80 p-5 space-y-3">
            <h2 className="text-sm font-bold text-gray-900">
              {bn ? 'কাস্টমার লাইফটাইম ভ্যালু (LTV) ও রিপিট ক্রেতা' : 'Customer Lifetime Value (LTV) & Segments'}
            </h2>
            {!intel || intel.customerProfiles.length === 0 ? (
              <div className="py-8 text-center text-xs text-gray-500 border border-dashed border-gray-200 rounded-xl">
                {bn ? 'এখনো কোনো কাস্টমার LTV রেকর্ড নেই।' : 'No customer profiles or orders recorded yet.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-gray-100 text-gray-500">
                      <th className="py-2 pr-3 font-semibold">{bn ? 'কাস্টমার' : 'Customer'}</th>
                      <th className="py-2 px-3 font-semibold">{bn ? 'প্ল্যাটফর্ম' : 'Platform'}</th>
                      <th className="py-2 px-3 font-semibold">{bn ? 'সেগমেন্ট' : 'Segment'}</th>
                      <th className="py-2 px-3 font-semibold">{bn ? 'অর্ডার সংখ্যা' : 'Orders'}</th>
                      <th className="py-2 pl-3 font-semibold text-right">LTV</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {intel.customerProfiles.slice(0, 30).map((cp) => (
                      <tr key={cp.customerKey}>
                        <td className="py-2.5 pr-3">
                          <div className="font-semibold text-gray-900">{cp.customerName}</div>
                          <div className="text-gray-400 tabular-nums">{cp.phone || '—'}</div>
                        </td>
                        <td className="py-2.5 px-3 capitalize text-gray-600">{cp.platform}</td>
                        <td className="py-2.5 px-3 capitalize text-gray-700">{cp.segment.replace(/_/g, ' ')}</td>
                        <td className="py-2.5 px-3 tabular-nums text-gray-800">
                          {cp.orderCount} {cp.isRepeatCustomer ? '· Repeat' : ''}
                        </td>
                        <td className="py-2.5 pl-3 text-right font-semibold tabular-nums text-emerald-700">
                          ৳{cp.lifetimeValueBdt.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleAddLead}
            className="bg-white rounded-2xl border border-gray-200 max-w-md w-full p-6 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-gray-900">
                {bn ? 'নতুন লিড যুক্ত করুন' : 'Add Sales Lead'}
              </h2>
              <button type="button" onClick={() => setShowAddModal(false)} className="text-gray-400 hover:text-gray-700">
                <X size={18} />
              </button>
            </div>
            <input
              required
              placeholder={bn ? 'কাস্টমারের নাম *' : 'Customer name *'}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                placeholder={bn ? 'ফোন নম্বর' : 'Phone number'}
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
              />
              <input
                placeholder={bn ? 'ইমেইল' : 'Email'}
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                min={0}
                placeholder={bn ? 'বাজেট (৳)' : 'Budget (BDT)'}
                value={newBudget}
                onChange={(e) => setNewBudget(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
              />
              <select
                value={newSource}
                onChange={(e) => setNewSource(e.target.value as LeadSource)}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm bg-white outline-none focus:border-[#D9571A]"
              >
                <option value="manual">Manual</option>
                <option value="messenger">Messenger</option>
                <option value="whatsapp">WhatsApp</option>
                <option value="instagram">Instagram</option>
                <option value="web_chat">Web Chat</option>
              </select>
            </div>
            <input
              placeholder={bn ? 'আগ্রহী পণ্য (কমা দিয়ে)' : 'Interested products (comma-separated)'}
              value={newProducts}
              onChange={(e) => setNewProducts(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
            />
            <textarea
              rows={2}
              placeholder={bn ? 'কাস্টমারের চাহিদা বা নোট' : 'Requirements / notes'}
              value={newReqs}
              onChange={(e) => setNewReqs(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
            />
            <label className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer">
              <input
                type="checkbox"
                checked={newConsent}
                onChange={(e) => setNewConsent(e.target.checked)}
                className="accent-[#D9571A]"
              />
              {bn
                ? 'কাস্টমার তার তথ্য সংরক্ষণে সম্মতি দিয়েছেন'
                : 'Customer consented to saving their contact details'}
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-600"
              >
                {bn ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded-xl bg-[#D9571A] text-white text-xs font-semibold disabled:opacity-60"
              >
                {submitting ? (bn ? 'সেভ হচ্ছে...' : 'Saving...') : bn ? 'লিড সেভ করুন' : 'Save Lead'}
              </button>
            </div>
          </form>
        </div>
      )}

      {scheduleLead && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleScheduleFollowUp}
            className="bg-white rounded-2xl border border-gray-200 max-w-md w-full p-6 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-gray-900">
                {bn ? 'ফলো-আপ শিডিউল করুন' : 'Schedule Follow-Up'}
              </h2>
              <button type="button" onClick={() => setScheduleLead(null)} className="text-gray-400 hover:text-gray-700">
                <X size={18} />
              </button>
            </div>
            <div className="text-xs text-gray-600">
              {scheduleLead.customerName} ({scheduleLead.phone || 'no phone'})
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={fuChannel}
                onChange={(e) => setFuChannel(e.target.value as FollowUpChannel)}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm bg-white outline-none focus:border-[#D9571A]"
              >
                <option value="manual">Manual Reminder</option>
                <option value="messenger">Messenger</option>
                <option value="whatsapp">WhatsApp</option>
                <option value="instagram">Instagram</option>
                <option value="email">Email</option>
              </select>
              <input
                type="number"
                min={15}
                value={fuDelay}
                onChange={(e) => setFuDelay(Number(e.target.value) || 120)}
                placeholder="Delay (minutes)"
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
              />
            </div>
            <textarea
              rows={3}
              value={fuMessage}
              onChange={(e) => setFuMessage(e.target.value)}
              placeholder={
                bn
                  ? 'খালি রাখলে ডিফল্ট অপ্ট-আউটসহ ফলো-আপ মেসেজ ব্যবহৃত হবে।'
                  : 'Leave blank to use default follow-up message with opt-out note.'
              }
              className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setScheduleLead(null)}
                className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-600"
              >
                {bn ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded-xl bg-[#D9571A] text-white text-xs font-semibold disabled:opacity-60"
              >
                {submitting ? (bn ? 'শিডিউল হচ্ছে...' : 'Scheduling...') : bn ? 'শিডিউল করুন' : 'Schedule'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
