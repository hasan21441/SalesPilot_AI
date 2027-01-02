import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Coins,
  Cpu,
  CreditCard,
  Edit3,
  Eye,
  Facebook,
  History,
  Infinity as InfinityIcon,
  Layers,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  ShoppingBag,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  UserX,
  X,
  XCircle,
} from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { useApp } from '../../context/AppContext';
import { useSuperAdminIdentity } from '../../components/super-admin/SuperAdminLayout';
import {
  adjustTenantCredits,
  approveManualPayment,
  editClientProfile,
  fetchSubscriptionPlans,
  fetchSuperAdminClientDetail,
  fetchSuperAdminClients,
  permanentlyDeleteClient,
  recoverClient,
  rejectManualPaymentApi,
  softDeleteClient,
  updateClientStatus,
  updateClientSubscription,
  type AdminCreditActionMode,
  type SubscriptionPlanConfig,
  type SuperAdminClientDetail,
  type SuperAdminTenantSummary,
  type UserManagementKpis,
} from '../../services/superAdminClient';

const PLAN_LABELS: Record<'starter' | 'growth' | 'business', { bn: string; en: string; cls: string }> = {
  starter: {
    bn: 'Free / Starter',
    en: 'Free / Starter',
    cls: 'bg-gray-100 text-gray-700 dark:bg-zinc-800 dark:text-zinc-300',
  },
  growth: {
    bn: 'Growth',
    en: 'Growth',
    cls: 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
  },
  business: {
    bn: 'Business',
    en: 'Business',
    cls: 'bg-purple-50 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300',
  },
};

const TX_BADGE: Record<string, { bn: string; en: string; cls: string }> = {
  purchase: { bn: 'ক্রয়', en: 'Purchase', cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' },
  manual_recharge: { bn: 'ম্যানুয়াল রিচার্জ', en: 'Manual Recharge', cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' },
  bonus_credit: { bn: 'বোনাস ক্রেডিট', en: 'Bonus', cls: 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300' },
  subscription_allocation: { bn: 'প্ল্যান অ্যালোকেশন', en: 'Plan Allocation', cls: 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300' },
  deduction: { bn: 'AI ব্যবহার', en: 'AI Usage', cls: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300' },
  ai_usage: { bn: 'AI ব্যবহার', en: 'AI Usage', cls: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300' },
  admin_deduction: { bn: 'অ্যাডমিন কর্তন', en: 'Admin Deduction', cls: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300' },
  refund: { bn: 'রিফান্ড', en: 'Refund', cls: 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300' },
  adjustment: { bn: 'সমন্বয়', en: 'Adjustment', cls: 'bg-purple-50 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300' },
};

const PAGE_SIZE = 15;

type DetailTabId =
  | 'overview'
  | 'account'
  | 'credits'
  | 'payments'
  | 'subscription'
  | 'usage'
  | 'pages'
  | 'orders'
  | 'logs';

function formatShortDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toISOString().slice(0, 16).replace('T', ' ');
}

function isUnlimitedActive(c: { unlimitedAI?: boolean; unlimitedAIUntil?: string }): boolean {
  if (!c.unlimitedAI) return false;
  if (!c.unlimitedAIUntil) return true;
  const ms = Date.parse(c.unlimitedAIUntil);
  return !Number.isFinite(ms) || ms > Date.now();
}

function isSubExpired(c: { subscriptionStatus?: string; subscriptionExpiresAt?: string }): boolean {
  if (c.subscriptionStatus === 'expired') return true;
  if (!c.subscriptionExpiresAt) return false;
  const ms = Date.parse(c.subscriptionExpiresAt);
  return Number.isFinite(ms) && ms < Date.now();
}

export function SuperAdminClientsPage() {
  const { user, language, showToast } = useApp();
  const { identity, canOperate, isSuperAdmin } = useSuperAdminIdentity();
  const bn = language === 'bn';

  const [clients, setClients] = useState<SuperAdminTenantSummary[]>([]);
  const [serverKpis, setServerKpis] = useState<UserManagementKpis | null>(null);
  const [plans, setPlans] = useState<SubscriptionPlanConfig[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'suspended' | 'deleted' | 'expired'>('all');
  const [planFilter, setPlanFilter] = useState<'all' | 'starter' | 'growth' | 'business'>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'credits_high' | 'credits_low'>('newest');
  const [page, setPage] = useState(1);

  const [selectedTenantId, setSelectedTenantId] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detail, setDetail] = useState<SuperAdminClientDetail | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTabId>('overview');

  // Account status & deletion controls
  const [statusReason, setStatusReason] = useState('');
  const [savingStatus, setSavingStatus] = useState(false);

  // Soft delete modal
  const [softDeleteTarget, setSoftDeleteTarget] = useState<SuperAdminTenantSummary | null>(null);
  const [softDeleteReason, setSoftDeleteReason] = useState('');
  const [softDeleting, setSoftDeleting] = useState(false);

  // Permanent delete modal (super_admin only)
  const [permDeleteTarget, setPermDeleteTarget] = useState<{ tenantId: string; businessName: string; email: string } | null>(null);
  const [permDeleteConfirmText, setPermDeleteConfirmText] = useState('');
  const [permDeleteReason, setPermDeleteReason] = useState('');
  const [permDeleting, setPermDeleting] = useState(false);

  // Edit profile form
  const [editOwnerName, setEditOwnerName] = useState('');
  const [editBusinessName, setEditBusinessName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editAdminNote, setEditAdminNote] = useState('');
  const [editReason, setEditReason] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  // Credit management inside Tab 3
  const [creditMode, setCreditMode] = useState<AdminCreditActionMode>('add');
  const [creditAmount, setCreditAmount] = useState('');
  const [creditReason, setCreditReason] = useState('');
  const [creditNote, setCreditNote] = useState('');
  const [creditUnlimitedToggle, setCreditUnlimitedToggle] = useState(true);
  const [creditUnlimitedUntil, setCreditUnlimitedUntil] = useState('');
  const [savingCredit, setSavingCredit] = useState(false);

  // Subscription management inside Tab 5
  const [subAction, setSubAction] = useState<'assign' | 'upgrade' | 'downgrade' | 'extend' | 'cancel' | 'activate'>('assign');
  const [subPlanId, setSubPlanId] = useState('growth');
  const [subCycle, setSubCycle] = useState<'monthly' | 'yearly'>('monthly');
  const [subDurationDays, setSubDurationDays] = useState('30');
  const [subAllocateCredits, setSubAllocateCredits] = useState('');
  const [subReason, setSubReason] = useState('');
  const [savingSub, setSavingSub] = useState(false);

  // Inline payment approve/reject inside Tab 4
  const [paymentActionId, setPaymentActionId] = useState<string | null>(null);
  const [rejectReasonMap, setRejectReasonMap] = useState<Record<string, string>>({});

  const loadClients = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError('');
    try {
      const [clientsRes, plansRes] = await Promise.all([
        fetchSuperAdminClients(user),
        fetchSubscriptionPlans(user).catch(() => null),
      ]);
      setClients(clientsRes.clients);
      if (clientsRes.kpis) setServerKpis(clientsRes.kpis);
      if (plansRes?.plans) setPlans(plansRes.plans);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'ইউজার তালিকা লোড করা যায়নি।');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadClients();
  }, [loadClients]);

  const openDetail = async (tenantId: string, initialTab: DetailTabId = 'overview') => {
    if (!user) return;
    setSelectedTenantId(tenantId);
    setDetailTab(initialTab);
    setDetailLoading(true);
    setDetail(null);
    setStatusReason('');
    setCreditAmount('');
    setCreditReason('');
    setCreditNote('');
    setSubReason('');
    setSubAllocateCredits('');
    try {
      const res = await fetchSuperAdminClientDetail(user, tenantId);
      setDetail(res);
      setEditOwnerName(res.client.ownerName || '');
      setEditBusinessName(res.client.businessName || '');
      setEditPhone(res.client.phone || '');
      setEditAdminNote(res.client.adminNote || '');
      setEditReason('');
      setCreditUnlimitedToggle(!res.client.unlimitedAIActive);
      setCreditUnlimitedUntil(res.client.unlimitedAIUntil ? res.client.unlimitedAIUntil.slice(0, 10) : '');
      setSubPlanId(res.client.subscriptionPlanId || res.client.planId || 'growth');
      setSubCycle(res.client.subscriptionBillingCycle || 'monthly');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'বিস্তারিত লোড হয়নি।', 'warning');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleToggleStatus = async (nextStatus: 'active' | 'suspended') => {
    if (!user || !selectedTenantId || !canOperate) return;
    if (statusReason.trim().length < 4) {
      showToast(
        bn ? 'স্ট্যাটাস পরিবর্তনের কারণ (কমপক্ষে ৪ অক্ষর) লিখুন।' : 'Enter a reason (min 4 characters).',
        'warning'
      );
      return;
    }
    setSavingStatus(true);
    try {
      await updateClientStatus(user, selectedTenantId, nextStatus, statusReason.trim());
      showToast(
        nextStatus === 'suspended'
          ? bn ? 'অ্যাকাউন্ট স্থগিত করা হয়েছে।' : 'Account suspended.'
          : bn ? 'অ্যাকাউন্ট পুনরায় সক্রিয় করা হয়েছে।' : 'Account reactivated.'
      );
      setStatusReason('');
      await Promise.all([loadClients(), openDetail(selectedTenantId, detailTab)]);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'স্ট্যাটাস আপডেট হয়নি।', 'warning');
    } finally {
      setSavingStatus(false);
    }
  };

  const handleRecoverClient = async (tenantId: string) => {
    if (!user || !canOperate) return;
    setSavingStatus(true);
    try {
      await recoverClient(user, tenantId, 'Admin recovered soft-deleted account');
      showToast(bn ? 'অ্যাকাউন্ট সফলভাবে পুনরুদ্ধার করা হয়েছে।' : 'Account recovered successfully.');
      await loadClients();
      if (selectedTenantId === tenantId) {
        await openDetail(tenantId, detailTab);
      }
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'পুনরুদ্ধার ব্যর্থ হয়েছে।', 'warning');
    } finally {
      setSavingStatus(false);
    }
  };

  const handleConfirmSoftDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !softDeleteTarget || !canOperate) return;
    if (softDeleteReason.trim().length < 4) {
      showToast(bn ? 'কারণ (কমপক্ষে ৪ অক্ষর) লিখুন।' : 'Reason is required (min 4 chars).', 'warning');
      return;
    }
    setSoftDeleting(true);
    try {
      await softDeleteClient(user, softDeleteTarget.tenantId, softDeleteReason.trim());
      showToast(bn ? 'ইউজার সফট-ডিলিট সম্পন্ন হয়েছে (বিলিং ও অডিট লগ সংরক্ষিত)।' : 'User soft-deleted safely.');
      const tid = softDeleteTarget.tenantId;
      setSoftDeleteTarget(null);
      setSoftDeleteReason('');
      await loadClients();
      if (selectedTenantId === tid) {
        await openDetail(tid, 'overview');
      }
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'সফট-ডিলিট ব্যর্থ হয়েছে।', 'warning');
    } finally {
      setSoftDeleting(false);
    }
  };

  const handleConfirmPermanentDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !permDeleteTarget || !isSuperAdmin) return;
    if (permDeleteConfirmText.trim() !== 'DELETE') {
      showToast(bn ? 'নিশ্চিত করতে হুবহু DELETE লিখুন।' : 'Type DELETE exactly to confirm.', 'warning');
      return;
    }
    if (permDeleteReason.trim().length < 4) {
      showToast(bn ? 'কারণ (কমপক্ষে ৪ অক্ষর) লিখুন।' : 'Reason is required (min 4 chars).', 'warning');
      return;
    }
    setPermDeleting(true);
    try {
      const res = await permanentlyDeleteClient(user, permDeleteTarget.tenantId, {
        confirmText: 'DELETE',
        reason: permDeleteReason.trim(),
      });
      showToast(
        bn
          ? `ইউজার স্থায়ীভাবে মুছে ফেলা হয়েছে (FB টোকেন: ${res.revokedFbCount})।`
          : `Permanently deleted user (revoked ${res.revokedFbCount} FB pages).`
      );
      setPermDeleteTarget(null);
      setPermDeleteConfirmText('');
      setPermDeleteReason('');
      setSelectedTenantId(null);
      setDetail(null);
      await loadClients();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'স্থায়ী ডিলিট ব্যর্থ হয়েছে।', 'warning');
    } finally {
      setPermDeleting(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !selectedTenantId || !canOperate) return;
    setSavingProfile(true);
    try {
      await editClientProfile(user, selectedTenantId, {
        ownerName: editOwnerName.trim(),
        businessName: editBusinessName.trim(),
        phone: editPhone.trim(),
        adminNote: editAdminNote.trim(),
        reason: editReason.trim() || 'Super Admin updated user profile',
      });
      showToast(bn ? 'ইউজারের প্রোফাইল তথ্য আপডেট হয়েছে।' : 'User profile updated.');
      await Promise.all([loadClients(), openDetail(selectedTenantId, 'account')]);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'তথ্য আপডেট ব্যর্থ হয়েছে।', 'warning');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleQuickCreditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !selectedTenantId || !canOperate) return;
    if (creditReason.trim().length < 4) {
      showToast(bn ? 'কারণ (কমপক্ষে ৪ অক্ষর) লেখা বাধ্যতামূলক।' : 'Reason is required (min 4 chars).', 'warning');
      return;
    }
    setSavingCredit(true);
    try {
      if (creditMode === 'unlimited_ai') {
        await adjustTenantCredits(user, {
          tenantId: selectedTenantId,
          mode: 'unlimited_ai',
          unlimitedAI: creditUnlimitedToggle,
          unlimitedAIUntil: creditUnlimitedToggle && creditUnlimitedUntil ? `${creditUnlimitedUntil}T23:59:59.000Z` : '',
          reason: creditReason.trim(),
          adminNote: creditNote.trim() || undefined,
        });
      } else {
        const amt = Math.trunc(Number(creditAmount));
        if (!Number.isFinite(amt) || (creditMode === 'set' ? amt < 0 : amt < 1)) {
          showToast(bn ? 'সঠিক ক্রেডিট পরিমাণ লিখুন।' : 'Enter a valid credit amount.', 'warning');
          setSavingCredit(false);
          return;
        }
        await adjustTenantCredits(user, {
          tenantId: selectedTenantId,
          mode: creditMode,
          amount: amt,
          reason: creditReason.trim(),
          adminNote: creditNote.trim() || undefined,
        });
      }
      showToast(bn ? 'ক্রেডিট সফলভাবে সমন্বয় হয়েছে।' : 'Credits updated successfully.');
      setCreditAmount('');
      setCreditReason('');
      setCreditNote('');
      await Promise.all([loadClients(), openDetail(selectedTenantId, 'credits')]);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'ক্রেডিট সমন্বয় ব্যর্থ হয়েছে।', 'warning');
    } finally {
      setSavingCredit(false);
    }
  };

  const handleSubscriptionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !selectedTenantId || !canOperate) return;
    if (subReason.trim().length < 3) {
      showToast(bn ? 'সাবস্ক্রিপশন পরিবর্তনের কারণ লিখুন।' : 'Enter a reason (min 3 chars).', 'warning');
      return;
    }
    setSavingSub(true);
    try {
      await updateClientSubscription(user, selectedTenantId, {
        action: subAction,
        planId: subPlanId,
        billingCycle: subCycle,
        durationDays: Math.max(1, Math.trunc(Number(subDurationDays) || 30)),
        allocateCredits: Math.max(0, Math.trunc(Number(subAllocateCredits) || 0)),
        reason: subReason.trim(),
      });
      showToast(bn ? 'সাবস্ক্রিপশন সফলভাবে আপডেট হয়েছে।' : 'Subscription updated.');
      setSubReason('');
      setSubAllocateCredits('');
      await Promise.all([loadClients(), openDetail(selectedTenantId, 'subscription')]);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'সাবস্ক্রিপশন আপডেট ব্যর্থ হয়েছে।', 'warning');
    } finally {
      setSavingSub(false);
    }
  };

  const handleInlinePaymentDecision = async (paymentId: string, decision: 'approve' | 'reject') => {
    if (!user || !selectedTenantId || !canOperate) return;
    if (decision === 'reject' && (rejectReasonMap[paymentId] || '').trim().length < 4) {
      showToast(bn ? 'রিজেক্ট করার কারণ (কমপক্ষে ৪ অক্ষর) লিখুন।' : 'Enter a rejection reason (min 4 chars).', 'warning');
      return;
    }
    setPaymentActionId(paymentId);
    try {
      if (decision === 'approve') {
        await approveManualPayment(user, paymentId, selectedTenantId, 'Approved from User Detail view');
        showToast(bn ? 'পেমেন্ট অনুমোদিত ও ক্রেডিট যোগ হয়েছে।' : 'Payment approved and credits applied.');
      } else {
        await rejectManualPaymentApi(user, paymentId, selectedTenantId, rejectReasonMap[paymentId].trim());
        showToast(bn ? 'পেমেন্ট রিজেক্ট করা হয়েছে (কোনো ক্রেডিট যোগ হয়নি)।' : 'Payment rejected.');
      }
      await Promise.all([loadClients(), openDetail(selectedTenantId, 'payments')]);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'পেমেন্ট আপডেট ব্যর্থ হয়েছে।', 'warning');
    } finally {
      setPaymentActionId(null);
    }
  };

  const kpis: UserManagementKpis = useMemo(() => {
    if (serverKpis) return serverKpis;
    const now = new Date();
    const todayPrefix = now.toISOString().slice(0, 10);
    const monthPrefix = now.toISOString().slice(0, 7);
    return {
      totalClients: clients.length,
      activeClients: clients.filter((c) => c.status === 'active').length,
      suspendedClients: clients.filter((c) => c.status === 'suspended').length,
      deletedClients: clients.filter((c) => c.status === 'deleted').length,
      newUsersToday: clients.filter((c) => c.createdAt.startsWith(todayPrefix)).length,
      newUsersThisMonth: clients.filter((c) => c.createdAt.startsWith(monthPrefix)).length,
      freePlanUsers: clients.filter((c) => c.planId === 'starter').length,
      paidPlanUsers: clients.filter((c) => c.planId !== 'starter').length,
    };
  }, [clients, serverKpis]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = clients.filter((c) => {
      if (statusFilter === 'expired') {
        if (!isSubExpired(c)) return false;
      } else if (statusFilter !== 'all' && c.status !== statusFilter) {
        return false;
      }
      if (planFilter !== 'all' && c.planId !== planFilter) return false;
      if (!q) return true;
      return (
        c.businessName.toLowerCase().includes(q) ||
        c.ownerName.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        c.tenantId.toLowerCase().includes(q)
      );
    });
    const sorted = [...list];
    if (sortBy === 'oldest') sorted.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    else if (sortBy === 'credits_high') sorted.sort((a, b) => b.availableCredits - a.availableCredits);
    else if (sortBy === 'credits_low') sorted.sort((a, b) => a.availableCredits - b.availableCredits);
    else sorted.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return sorted;
  }, [clients, search, statusFilter, planFilter, sortBy]);

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter, planFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pagedClients = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const kpiCards = [
    { label: bn ? 'মোট ইউজার' : 'Total Users', value: kpis.totalClients, icon: Users, tone: 'text-gray-900 bg-gray-100 dark:bg-zinc-800 dark:text-zinc-200' },
    { label: bn ? 'সক্রিয় ইউজার' : 'Active', value: kpis.activeClients, icon: UserCheck, tone: 'text-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 dark:text-emerald-300' },
    { label: bn ? 'স্থগিত ইউজার' : 'Suspended', value: kpis.suspendedClients, icon: ShieldAlert, tone: 'text-amber-700 bg-amber-50 dark:bg-amber-950/60 dark:text-amber-300' },
    { label: bn ? 'মুছে ফেলা' : 'Deleted', value: kpis.deletedClients ?? 0, icon: UserX, tone: 'text-rose-700 bg-rose-50 dark:bg-rose-950/60 dark:text-rose-300' },
    { label: bn ? 'আজকের নতুন' : 'New Today', value: kpis.newUsersToday, icon: UserPlus, tone: 'text-[#D9571A] bg-[#FFF5EE] dark:bg-[#D9571A]/20 dark:text-[#FF8A50]' },
    { label: bn ? 'এই মাসে নতুন' : 'This Month', value: kpis.newUsersThisMonth, icon: Activity, tone: 'text-sky-700 bg-sky-50 dark:bg-sky-950/60 dark:text-sky-300' },
    { label: bn ? 'পেইড প্ল্যান' : 'Paid Plans', value: kpis.paidPlanUsers, icon: Layers, tone: 'text-purple-700 bg-purple-50 dark:bg-purple-950/60 dark:text-purple-300' },
  ];

  const isProtectedAccount = (email: string, uid: string) =>
    email.toLowerCase() === 'rahmanhasanur01@gmail.com' || uid === identity?.uid;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-zinc-100">
            {bn ? 'ইউজার ও সাবস্ক্রিপশন ম্যানেজমেন্ট' : 'User & Subscription Management'}
          </h1>
          <p className="text-sm text-gray-500 dark:text-zinc-400 mt-1">
            {bn
              ? 'সকল নিবন্ধিত ইউজার, প্রোফাইল, ক্রেডিট, পেমেন্ট, সাবস্ক্রিপশন, Facebook পেজ ও ডিলিট কন্ট্রোল।'
              : 'Search, inspect, edit, manage credits/subscriptions, or soft/permanently delete user accounts.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadClients()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-gray-50 dark:hover:bg-zinc-800 text-sm font-medium text-gray-700 dark:text-zinc-200 transition-colors"
        >
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          <span>{bn ? 'রিফ্রেশ' : 'Refresh'}</span>
        </button>
      </div>

      {/* 7 KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-3.5"
            >
              <div className={`w-8 h-8 rounded-lg inline-flex items-center justify-center mb-2 ${card.tone}`}>
                <Icon size={15} />
              </div>
              <div className="text-xl font-bold text-gray-900 dark:text-zinc-100 tabular-nums">
                {card.value.toLocaleString('en-US')}
              </div>
              <div className="text-[11px] font-medium text-gray-500 dark:text-zinc-400 mt-0.5 truncate">{card.label}</div>
            </div>
          );
        })}
      </div>

      {/* Filters */}
      <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-4 space-y-3">
        <div className="flex flex-wrap gap-3 items-center">
          <div className="relative flex-1 min-w-[220px]">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                bn ? 'নাম, ইমেইল, ফোন, ব্যবসা বা User ID খুঁজুন...' : 'Search name, email, phone, business, or UID...'
              }
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm outline-none focus:border-[#D9571A]"
            />
          </div>
          <select
            value={planFilter}
            onChange={(e) => setPlanFilter(e.target.value as typeof planFilter)}
            className="px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 text-sm bg-white dark:bg-zinc-950 outline-none focus:border-[#D9571A]"
          >
            <option value="all">{bn ? 'সব প্ল্যান' : 'All Plans'}</option>
            <option value="starter">Free / Starter</option>
            <option value="growth">Growth</option>
            <option value="business">Business</option>
          </select>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            className="px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 text-sm bg-white dark:bg-zinc-950 outline-none focus:border-[#D9571A]"
          >
            <option value="newest">{bn ? 'নতুন আগে' : 'Newest First'}</option>
            <option value="oldest">{bn ? 'পুরনো আগে' : 'Oldest First'}</option>
            <option value="credits_high">{bn ? 'বেশি ক্রেডিট আগে' : 'Highest Credits'}</option>
            <option value="credits_low">{bn ? 'কম ক্রেডিট আগে' : 'Lowest Credits'}</option>
          </select>
        </div>

        {/* Status filter pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          {([
            { id: 'all', label: bn ? 'সব ইউজার' : 'All Users' },
            { id: 'active', label: bn ? 'সক্রিয়' : 'Active' },
            { id: 'suspended', label: bn ? 'স্থগিত' : 'Suspended' },
            { id: 'expired', label: bn ? 'মেয়াদোত্তীর্ণ প্ল্যান' : 'Expired Subscription' },
            { id: 'deleted', label: bn ? 'ডিলিটেড' : 'Deleted' },
          ] as const).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setStatusFilter(item.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                statusFilter === item.id
                  ? 'bg-[#D9571A] text-white'
                  : 'bg-gray-100 dark:bg-zinc-800 text-gray-600 dark:text-zinc-300 hover:bg-gray-200 dark:hover:bg-zinc-700'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 rounded-2xl px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* User Management Table */}
      <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 overflow-x-auto">
        <table className="w-full text-sm text-left min-w-[1160px]">
          <thead className="bg-gray-50 dark:bg-zinc-800/70 border-b border-gray-200/80 dark:border-zinc-800 text-xs text-gray-500 dark:text-zinc-400 uppercase">
            <tr>
              <th className="px-4 py-3">{bn ? 'ইউজার ও ব্যবসা' : 'User & Business'}</th>
              <th className="px-4 py-3">{bn ? 'সাবস্ক্রিপশন ও মেয়াদ' : 'Plan & Expiry'}</th>
              <th className="px-4 py-3">{bn ? 'ক্রেডিট' : 'Credits'}</th>
              <th className="px-4 py-3">{bn ? 'ব্যবহৃত' : 'Used'}</th>
              <th className="px-4 py-3">Facebook</th>
              <th className="px-4 py-3">{bn ? 'স্ট্যাটাস' : 'Status'}</th>
              <th className="px-4 py-3">{bn ? 'শেষ লগইন' : 'Last Login'}</th>
              <th className="px-4 py-3">{bn ? 'যোগদান' : 'Joined'}</th>
              <th className="px-4 py-3 text-right">{bn ? 'অ্যাকশন' : 'Actions'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-zinc-800">
            {loading ? (
              <tr>
                <td colSpan={9} className="px-4 py-10 text-center text-gray-400">
                  {bn ? 'লোড হচ্ছে...' : 'Loading...'}
                </td>
              </tr>
            ) : pagedClients.length === 0 ? (
              <tr>
                <td colSpan={9} className="px-4 py-10 text-center text-gray-400">
                  {bn ? 'কোনো ইউজার পাওয়া যায়নি।' : 'No matching users found.'}
                </td>
              </tr>
            ) : (
              pagedClients.map((c) => {
                const planBadge = PLAN_LABELS[c.planId] || PLAN_LABELS.starter;
                const unlimited = isUnlimitedActive(c);
                const expired = isSubExpired(c);
                return (
                  <tr key={c.tenantId} className="hover:bg-gray-50/70 dark:hover:bg-zinc-800/40 transition-colors">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-gray-900 dark:text-zinc-100">{c.businessName}</div>
                      <div className="text-xs text-gray-500 dark:text-zinc-400">
                        {c.ownerName} · {c.email}
                      </div>
                      <div className="text-[11px] font-mono text-gray-400 dark:text-zinc-500 mt-0.5 truncate max-w-[230px]">
                        {c.tenantId} {c.phone ? `· ${c.phone}` : ''}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <span className={`text-xs font-semibold px-2 py-0.5 rounded-md ${planBadge.cls}`}>
                          {c.subscriptionPlanName || (bn ? planBadge.bn : planBadge.en)}
                        </span>
                        {expired && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                            {bn ? 'মেয়াদোত্তীর্ণ' : 'Expired'}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-gray-400 tabular-nums mt-0.5">
                        {c.subscriptionExpiresAt ? `${bn ? 'মেয়াদ:' : 'Exp:'} ${c.subscriptionExpiresAt.slice(0, 10)}` : '—'}
                      </div>
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      <div className="flex items-center gap-1.5 font-bold text-gray-900 dark:text-zinc-100">
                        {c.availableCredits.toLocaleString('en-US')}
                        {unlimited && (
                          <span
                            title={bn ? 'আনলিমিটেড AI সক্রিয়' : 'Unlimited AI Active'}
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 text-[10px] font-semibold"
                          >
                            <InfinityIcon size={11} />
                            AI
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 tabular-nums text-xs text-gray-600 dark:text-zinc-400">
                      {c.totalUsed.toLocaleString('en-US')}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`text-xs font-medium px-2 py-0.5 rounded-md ${
                          c.facebookConnected || c.connectedPagesCount > 0
                            ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                            : 'bg-gray-100 text-gray-500 dark:bg-zinc-800 dark:text-zinc-400'
                        }`}
                      >
                        {c.connectedPagesCount > 0
                          ? `${c.connectedPagesCount} ${bn ? 'পেজ' : 'page(s)'}`
                          : bn
                          ? 'সংযুক্ত নয়'
                          : 'Not linked'}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`text-xs font-semibold px-2 py-0.5 rounded-md ${
                          c.status === 'deleted'
                            ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/80 dark:text-rose-300'
                            : c.status === 'suspended'
                            ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                            : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                        }`}
                      >
                        {c.status === 'deleted'
                          ? bn ? 'ডিলিটেড' : 'Deleted'
                          : c.status === 'suspended'
                          ? bn ? 'স্থগিত' : 'Suspended'
                          : bn ? 'সক্রিয়' : 'Active'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-gray-500 dark:text-zinc-400 tabular-nums whitespace-nowrap">
                      {c.lastLoginAt ? formatShortDate(c.lastLoginAt) : '—'}
                    </td>
                    <td className="px-4 py-3 text-xs text-gray-500 dark:text-zinc-400 tabular-nums whitespace-nowrap">
                      {c.createdAt ? c.createdAt.slice(0, 10) : '—'}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                      <button
                        type="button"
                        onClick={() => void openDetail(c.tenantId, 'overview')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-zinc-700 hover:bg-gray-100 dark:hover:bg-zinc-800 text-xs font-semibold text-gray-700 dark:text-zinc-200"
                      >
                        <Eye size={13} />
                        <span>{bn ? 'নিয়ন্ত্রণ' : 'Control'}</span>
                      </button>
                      {canOperate && c.status !== 'deleted' && !isProtectedAccount(c.email, c.tenantId) && (
                        <button
                          type="button"
                          onClick={() => {
                            setSoftDeleteTarget(c);
                            setSoftDeleteReason('');
                          }}
                          title={bn ? 'সফট-ডিলিট' : 'Soft delete'}
                          className="inline-flex items-center p-1.5 rounded-lg border border-rose-200 dark:border-rose-800/80 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                      {canOperate && c.status === 'deleted' && (
                        <button
                          type="button"
                          onClick={() => void handleRecoverClient(c.tenantId)}
                          title={bn ? 'পুনরুদ্ধার' : 'Recover'}
                          className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-xs font-semibold"
                        >
                          <RotateCcw size={12} />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>

        {/* Pagination */}
        {!loading && filtered.length > PAGE_SIZE && (
          <div className="px-4 py-3 border-t border-gray-100 dark:border-zinc-800 flex items-center justify-between text-xs text-gray-600 dark:text-zinc-400">
            <span className="tabular-nums">
              {bn
                ? `মোট ${filtered.length} জন — পৃষ্ঠা ${page}/${totalPages}`
                : `${filtered.length} total — Page ${page} of ${totalPages}`}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="p-1.5 rounded-lg border border-gray-200 dark:border-zinc-700 disabled:opacity-40 hover:bg-gray-50 dark:hover:bg-zinc-800"
              >
                <ChevronLeft size={14} />
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="p-1.5 rounded-lg border border-gray-200 dark:border-zinc-700 disabled:opacity-40 hover:bg-gray-50 dark:hover:bg-zinc-800"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 9-Tab Individual User Control Modal */}
      <AnimatePresence>
        {selectedTenantId && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ duration: 0.2 }}
              className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200 dark:border-zinc-800 shadow-2xl w-full max-w-5xl max-h-[92vh] overflow-y-auto p-5 sm:p-6 space-y-5"
            >
              {/* Header */}
              <div className="flex items-start justify-between gap-3 border-b border-gray-100 dark:border-zinc-800 pb-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-bold text-gray-900 dark:text-zinc-100">
                      {detail?.client.businessName || (bn ? 'ইউজার কন্ট্রোল প্যানেল' : 'User Control Panel')}
                    </h2>
                    {detail && (
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${
                          detail.client.status === 'deleted'
                            ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/80 dark:text-rose-300'
                            : detail.client.status === 'suspended'
                            ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                            : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                        }`}
                      >
                        {detail.client.status.toUpperCase()}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-gray-500 dark:text-zinc-400 mt-1 break-all">
                    {detail?.client.ownerName ? `${detail.client.ownerName} · ` : ''}
                    {detail?.client.email || ''} · UID: <span className="font-mono">{selectedTenantId}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedTenantId(null)}
                  className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 dark:hover:bg-zinc-800 shrink-0"
                  aria-label="Close"
                >
                  <X size={18} />
                </button>
              </div>

              {detailLoading || !detail ? (
                <div className="py-16 text-center text-sm text-gray-400">
                  {bn ? 'সম্পূর্ণ ইউজার ডেটা লোড হচ্ছে...' : 'Loading complete user profile...'}
                </div>
              ) : (
                <>
                  {/* 9 Navigation Tabs */}
                  <div className="flex flex-wrap gap-1.5 border-b border-gray-100 dark:border-zinc-800 pb-3">
                    {([
                      { id: 'overview', icon: Users, label: bn ? 'ওভারভিউ' : 'Overview' },
                      { id: 'account', icon: Edit3, label: bn ? 'অ্যাকাউন্ট তথ্য' : 'Account Info' },
                      { id: 'credits', icon: Coins, label: bn ? 'ক্রেডিট' : 'Credits' },
                      { id: 'payments', icon: CreditCard, label: `${bn ? 'পেমেন্ট' : 'Payments'} (${detail.payments.length})` },
                      { id: 'subscription', icon: CalendarClock, label: bn ? 'সাবস্ক্রিপশন' : 'Subscription' },
                      { id: 'usage', icon: Cpu, label: bn ? 'AI ব্যবহার' : 'AI Usage' },
                      { id: 'pages', icon: Facebook, label: `FB (${detail.pages.length})` },
                      { id: 'orders', icon: ShoppingBag, label: `${bn ? 'অর্ডার' : 'Orders'} (${detail.orders?.length ?? detail.orderStats.totalOrders})` },
                      { id: 'logs', icon: History, label: bn ? 'অ্যাক্টিভিটি লগ' : 'Activity Logs' },
                    ] as const).map((t) => {
                      const Icon = t.icon;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setDetailTab(t.id)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                            detailTab === t.id
                              ? 'bg-[#D9571A] text-white'
                              : 'bg-gray-100 dark:bg-zinc-800 text-gray-600 dark:text-zinc-300 hover:bg-gray-200 dark:hover:bg-zinc-700'
                          }`}
                        >
                          <Icon size={13} />
                          <span>{t.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  {/* TAB 1: Overview */}
                  {detailTab === 'overview' && (
                    <div className="space-y-4">
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-center">
                        <div className="bg-gray-50 dark:bg-zinc-800/70 rounded-xl p-3">
                          <div className="text-[11px] text-gray-500 dark:text-zinc-400">{bn ? 'উপলব্ধ ক্রেডিট' : 'Available'}</div>
                          <div className="text-lg font-bold text-[#D9571A] tabular-nums">
                            {detail.credits.availableCredits.toLocaleString('en-US')}
                          </div>
                        </div>
                        <div className="bg-gray-50 dark:bg-zinc-800/70 rounded-xl p-3">
                          <div className="text-[11px] text-gray-500 dark:text-zinc-400">{bn ? 'ব্যবহৃত' : 'Used'}</div>
                          <div className="text-lg font-bold text-gray-900 dark:text-zinc-100 tabular-nums">
                            {detail.credits.totalUsed.toLocaleString('en-US')}
                          </div>
                        </div>
                        <div className="bg-gray-50 dark:bg-zinc-800/70 rounded-xl p-3">
                          <div className="text-[11px] text-gray-500 dark:text-zinc-400">{bn ? 'সাবস্ক্রিপশন' : 'Plan'}</div>
                          <div className="text-sm font-bold text-gray-900 dark:text-zinc-100 mt-1">
                            {detail.client.subscriptionPlanName || detail.client.planId}
                          </div>
                        </div>
                        <div className="bg-gray-50 dark:bg-zinc-800/70 rounded-xl p-3">
                          <div className="text-[11px] text-gray-500 dark:text-zinc-400">{bn ? 'অর্ডার' : 'Orders'}</div>
                          <div className="text-lg font-bold text-gray-900 dark:text-zinc-100 tabular-nums">
                            {detail.orderStats.totalOrders}
                          </div>
                        </div>
                        <div className="bg-gray-50 dark:bg-zinc-800/70 rounded-xl p-3">
                          <div className="text-[11px] text-gray-500 dark:text-zinc-400">{bn ? 'AI রিপ্লাই' : 'AI Replies'}</div>
                          <div className="text-lg font-bold text-gray-900 dark:text-zinc-100 tabular-nums">
                            {detail.aiUsage.totalRepliesDeducted}
                          </div>
                        </div>
                      </div>

                      {canOperate ? (
                        <div className="rounded-xl border border-gray-200 dark:border-zinc-800 p-4 space-y-3">
                          <h3 className="text-sm font-bold text-gray-900 dark:text-zinc-100">
                            {bn ? 'অ্যাকাউন্ট স্ট্যাটাস ও ডিলিট নিয়ন্ত্রণ' : 'Account Status & Lifecycle Actions'}
                          </h3>
                          <input
                            type="text"
                            value={statusReason}
                            onChange={(e) => setStatusReason(e.target.value)}
                            placeholder={bn ? 'বাধ্যতামূলক কারণ লিখুন (অডিট লগের জন্য)...' : 'Mandatory reason for audit log (min 4 chars)...'}
                            className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm outline-none focus:border-[#D9571A]"
                          />
                          <div className="flex flex-wrap gap-2">
                            {detail.client.status === 'active' && !isProtectedAccount(detail.client.email, detail.client.tenantId) && (
                              <button
                                type="button"
                                disabled={savingStatus}
                                onClick={() => void handleToggleStatus('suspended')}
                                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-xs font-semibold"
                              >
                                <ShieldAlert size={14} />
                                <span>{bn ? 'স্থগিত করুন' : 'Suspend User'}</span>
                              </button>
                            )}
                            {detail.client.status === 'suspended' && (
                              <button
                                type="button"
                                disabled={savingStatus}
                                onClick={() => void handleToggleStatus('active')}
                                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold"
                              >
                                <CheckCircle2 size={14} />
                                <span>{bn ? 'পুনরায় সক্রিয় করুন' : 'Reactivate User'}</span>
                              </button>
                            )}
                            {detail.client.status === 'deleted' && (
                              <button
                                type="button"
                                disabled={savingStatus}
                                onClick={() => void handleRecoverClient(detail.client.tenantId)}
                                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold"
                              >
                                <RotateCcw size={14} />
                                <span>{bn ? 'অ্যাকাউন্ট পুনরুদ্ধার করুন' : 'Recover Deleted Account'}</span>
                              </button>
                            )}
                            {detail.client.status !== 'deleted' && !isProtectedAccount(detail.client.email, detail.client.tenantId) && (
                              <button
                                type="button"
                                onClick={() => {
                                  const match = clients.find((c) => c.tenantId === detail.client.tenantId);
                                  setSoftDeleteTarget(
                                    match || {
                                      ...detail.client,
                                      availableCredits: detail.credits.availableCredits,
                                      totalPurchased: detail.credits.totalPurchased,
                                      totalBonusCredits: detail.credits.totalBonusCredits,
                                      totalUsed: detail.credits.totalUsed,
                                      connectedPagesCount: detail.pages.length,
                                      facebookConnected: detail.pages.length > 0,
                                      totalOrdersCount: detail.orderStats.totalOrders,
                                      aiRepliesCount: detail.aiUsage.totalRepliesDeducted,
                                    }
                                  );
                                  setSoftDeleteReason('');
                                }}
                                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-xs font-semibold"
                              >
                                <Trash2 size={14} />
                                <span>{bn ? 'সফট-ডিলিট' : 'Soft Delete'}</span>
                              </button>
                            )}
                            {isSuperAdmin && !isProtectedAccount(detail.client.email, detail.client.tenantId) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setPermDeleteTarget({
                                    tenantId: detail.client.tenantId,
                                    businessName: detail.client.businessName,
                                    email: detail.client.email,
                                  });
                                  setPermDeleteConfirmText('');
                                  setPermDeleteReason('');
                                }}
                                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold"
                              >
                                <AlertTriangle size={14} />
                                <span>{bn ? 'স্থায়ীভাবে ডিলিট করুন' : 'Permanently Delete'}</span>
                              </button>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-4 py-3 text-xs text-amber-800 dark:text-amber-300">
                          {bn ? 'Support Admin মোডে কেবল তথ্য দেখা যাবে (পরিবর্তন অনুমতি নেই)।' : 'Support Admin role has read-only access to user records.'}
                        </div>
                      )}
                    </div>
                  )}

                  {/* TAB 2: Account Information */}
                  {detailTab === 'account' && (
                    <form onSubmit={handleSaveProfile} className="space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-gray-50 dark:bg-zinc-800/60 rounded-xl p-4">
                        <div>
                          <span className="text-gray-400">User ID (UID):</span>{' '}
                          <span className="font-mono font-semibold text-gray-800 dark:text-zinc-200">{detail.client.tenantId}</span>
                        </div>
                        <div>
                          <span className="text-gray-400">{bn ? 'ইমেইল:' : 'Email:'}</span>{' '}
                          <span className="font-semibold text-gray-800 dark:text-zinc-200">{detail.client.email}</span>
                        </div>
                        <div>
                          <span className="text-gray-400">{bn ? 'যোগদান:' : 'Registered:'}</span>{' '}
                          <span className="tabular-nums">{formatShortDate(detail.client.createdAt)}</span>
                        </div>
                        <div>
                          <span className="text-gray-400">{bn ? 'শেষ লগইন:' : 'Last Login:'}</span>{' '}
                          <span className="tabular-nums">{formatShortDate(detail.client.lastLoginAt)}</span>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-gray-700 dark:text-zinc-300 mb-1">
                            {bn ? 'মালিকের নাম' : 'Owner Name'}
                          </label>
                          <input
                            type="text"
                            disabled={!canOperate}
                            value={editOwnerName}
                            onChange={(e) => setEditOwnerName(e.target.value)}
                            className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-gray-700 dark:text-zinc-300 mb-1">
                            {bn ? 'ব্যবসার নাম' : 'Business Name'}
                          </label>
                          <input
                            type="text"
                            disabled={!canOperate}
                            value={editBusinessName}
                            onChange={(e) => setEditBusinessName(e.target.value)}
                            className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-gray-700 dark:text-zinc-300 mb-1">
                            {bn ? 'ফোন নম্বর' : 'Phone'}
                          </label>
                          <input
                            type="text"
                            disabled={!canOperate}
                            value={editPhone}
                            onChange={(e) => setEditPhone(e.target.value)}
                            className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm tabular-nums"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-gray-700 dark:text-zinc-300 mb-1">
                          {bn ? 'অ্যাডমিন অভ্যন্তরীণ নোট' : 'Internal Admin Note'}
                        </label>
                        <textarea
                          rows={2}
                          disabled={!canOperate}
                          value={editAdminNote}
                          onChange={(e) => setEditAdminNote(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm"
                        />
                      </div>

                      {canOperate && (
                        <div className="flex flex-wrap items-center gap-3">
                          <input
                            type="text"
                            value={editReason}
                            onChange={(e) => setEditReason(e.target.value)}
                            placeholder={bn ? 'পরিবর্তনের কারণ (অডিট লগ)...' : 'Audit reason (optional)...'}
                            className="flex-1 min-w-[200px] px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm"
                          />
                          <button
                            type="submit"
                            disabled={savingProfile}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] disabled:opacity-60 text-white text-sm font-semibold"
                          >
                            <Save size={14} />
                            <span>{savingProfile ? (bn ? 'সেভ হচ্ছে...' : 'Saving...') : bn ? 'তথ্য সংরক্ষণ' : 'Save Changes'}</span>
                          </button>
                        </div>
                      )}
                    </form>
                  )}

                  {/* TAB 3: Credit Management */}
                  {detailTab === 'credits' && (
                    <div className="space-y-4">
                      {canOperate && (
                        <form onSubmit={handleQuickCreditSubmit} className="rounded-xl border border-gray-200 dark:border-zinc-800 p-4 space-y-3 bg-gray-50/50 dark:bg-zinc-800/30">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="text-sm font-bold text-gray-900 dark:text-zinc-100">
                              {bn ? 'দ্রুত ক্রেডিট সমন্বয়' : 'Quick Credit Adjustment'}
                            </h3>
                            <div className="flex flex-wrap gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setCreditMode('add');
                                  setCreditAmount('1000');
                                  setCreditReason('Admin quick +1000 credit top-up');
                                }}
                                className="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-xs font-semibold"
                              >
                                +1000
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setCreditMode('deduct');
                                  setCreditAmount('200');
                                  setCreditReason('Admin quick -200 credit deduction');
                                }}
                                className="px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-xs font-semibold"
                              >
                                -200
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setCreditMode('set');
                                  setCreditAmount(String(detail.credits.availableCredits));
                                }}
                                className="px-2.5 py-1 rounded-lg bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 text-xs font-semibold"
                              >
                                {bn ? 'সঠিক ব্যালেন্স সেট' : 'Set Balance'}
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                            <select
                              value={creditMode}
                              onChange={(e) => setCreditMode(e.target.value as AdminCreditActionMode)}
                              className="px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm"
                            >
                              <option value="add">{bn ? 'ক্রেডিট যোগ (+)' : 'Add Credits (+)'}</option>
                              <option value="deduct">{bn ? 'ক্রেডিট কর্তন (-)' : 'Deduct Credits (-)'}</option>
                              <option value="set">{bn ? 'সঠিক ব্যালেন্স সেট' : 'Set Exact Balance'}</option>
                              <option value="bonus">{bn ? 'ফ্রি বোনাস' : 'Bonus Credits'}</option>
                              <option value="refund">{bn ? 'রিফান্ড' : 'Refund Credits'}</option>
                              <option value="unlimited_ai">{bn ? 'আনলিমিটেড AI' : 'Unlimited AI'}</option>
                            </select>
                            {creditMode === 'unlimited_ai' ? (
                              <div className="sm:col-span-2 flex flex-wrap items-center gap-3 px-3 py-1.5 rounded-xl border border-purple-200 dark:border-purple-800 bg-purple-50/40 dark:bg-purple-950/30">
                                <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-purple-800 dark:text-purple-300">
                                  <input
                                    type="checkbox"
                                    checked={creditUnlimitedToggle}
                                    onChange={(e) => setCreditUnlimitedToggle(e.target.checked)}
                                  />
                                  {bn ? 'চালু রাখুন' : 'Enable'}
                                </label>
                                {creditUnlimitedToggle && (
                                  <input
                                    type="date"
                                    value={creditUnlimitedUntil}
                                    onChange={(e) => setCreditUnlimitedUntil(e.target.value)}
                                    className="px-2 py-1 rounded-lg border border-purple-200 dark:border-purple-800 bg-white dark:bg-zinc-950 text-xs"
                                  />
                                )}
                              </div>
                            ) : (
                              <>
                                <input
                                  type="number"
                                  min={creditMode === 'set' ? 0 : 1}
                                  max={1000000}
                                  value={creditAmount}
                                  onChange={(e) => setCreditAmount(e.target.value)}
                                  placeholder={bn ? 'পরিমাণ' : 'Amount'}
                                  className="px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm tabular-nums"
                                />
                                <input
                                  type="text"
                                  value={creditNote}
                                  onChange={(e) => setCreditNote(e.target.value)}
                                  placeholder={bn ? 'ঐচ্ছিক নোট' : 'Optional note'}
                                  className="px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm"
                                />
                              </>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              value={creditReason}
                              onChange={(e) => setCreditReason(e.target.value)}
                              placeholder={bn ? 'বাধ্যতামূলক কারণ (কমপক্ষে ৪ অক্ষর)...' : 'Mandatory reason (min 4 chars)...'}
                              className="flex-1 min-w-[200px] px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm"
                            />
                            <button
                              type="submit"
                              disabled={savingCredit}
                              className="px-4 py-2 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] disabled:opacity-60 text-white text-sm font-semibold"
                            >
                              {savingCredit ? (bn ? 'প্রয়োগ হচ্ছে...' : 'Applying...') : bn ? 'প্রয়োগ করুন' : 'Apply Credit Action'}
                            </button>
                          </div>
                        </form>
                      )}

                      <div className="overflow-x-auto max-h-[340px] overflow-y-auto border border-gray-100 dark:border-zinc-800 rounded-xl">
                        <table className="w-full text-xs text-left">
                          <thead className="bg-gray-50 dark:bg-zinc-800/70 text-gray-500 dark:text-zinc-400 sticky top-0">
                            <tr>
                              <th className="px-3 py-2">{bn ? 'তারিখ' : 'Date'}</th>
                              <th className="px-3 py-2">{bn ? 'ধরন' : 'Type'}</th>
                              <th className="px-3 py-2">{bn ? 'পরিমাণ' : 'Amount'}</th>
                              <th className="px-3 py-2">{bn ? 'ব্যালেন্স' : 'Before → After'}</th>
                              <th className="px-3 py-2">{bn ? 'বিবরণ' : 'Description'}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100 dark:divide-zinc-800">
                            {detail.creditTransactions.length === 0 ? (
                              <tr>
                                <td colSpan={5} className="px-3 py-8 text-center text-gray-400">
                                  {bn ? 'কোনো ক্রেডিট লেনদেন নেই।' : 'No credit transactions.'}
                                </td>
                              </tr>
                            ) : (
                              detail.creditTransactions.map((tx) => {
                                const badge = TX_BADGE[tx.type] || TX_BADGE.adjustment;
                                return (
                                  <tr key={tx.transactionId}>
                                    <td className="px-3 py-2 text-gray-500 dark:text-zinc-400 tabular-nums whitespace-nowrap">
                                      {formatShortDate(tx.createdAt)}
                                    </td>
                                    <td className="px-3 py-2 whitespace-nowrap">
                                      <span className={`px-1.5 py-0.5 rounded font-semibold ${badge.cls}`}>
                                        {bn ? badge.bn : badge.en}
                                      </span>
                                    </td>
                                    <td className={`px-3 py-2 font-bold tabular-nums ${tx.amount >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                                      {tx.amount >= 0 ? `+${tx.amount}` : tx.amount}
                                    </td>
                                    <td className="px-3 py-2 text-gray-600 dark:text-zinc-300 tabular-nums whitespace-nowrap">
                                      {tx.balanceBefore} → {tx.balanceAfter}
                                    </td>
                                    <td className="px-3 py-2 text-gray-600 dark:text-zinc-300">
                                      <div>{tx.description}</div>
                                      {tx.adminNote && <div className="text-[10px] text-amber-700 dark:text-amber-400">Note: {tx.adminNote}</div>}
                                    </td>
                                  </tr>
                                );
                              })
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* TAB 4: Billing & Payments */}
                  {detailTab === 'payments' && (
                    <div className="overflow-x-auto border border-gray-100 dark:border-zinc-800 rounded-xl">
                      <table className="w-full text-xs text-left min-w-[760px]">
                        <thead className="bg-gray-50 dark:bg-zinc-800/70 text-gray-500 dark:text-zinc-400">
                          <tr>
                            <th className="px-3 py-2.5">{bn ? 'তারিখ ও রেফারেন্স' : 'Date & Ref'}</th>
                            <th className="px-3 py-2.5">{bn ? 'মেথড ও Sender' : 'Method & Sender'}</th>
                            <th className="px-3 py-2.5">TxID</th>
                            <th className="px-3 py-2.5">{bn ? 'টাকা / ক্রেডিট' : 'Amount'}</th>
                            <th className="px-3 py-2.5">{bn ? 'স্ট্যাটাস' : 'Status'}</th>
                            <th className="px-3 py-2.5 text-right">{bn ? 'অ্যাকশন' : 'Actions'}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100 dark:divide-zinc-800">
                          {detail.payments.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="px-3 py-8 text-center text-gray-400">
                                {bn ? 'কোনো পেমেন্ট ইতিহাস নেই।' : 'No payment records.'}
                              </td>
                            </tr>
                          ) : (
                            detail.payments.map((p) => (
                              <tr key={p.paymentId}>
                                <td className="px-3 py-2.5">
                                  <div className="font-mono font-semibold text-gray-800 dark:text-zinc-200">{p.paymentReference}</div>
                                  <div className="text-[11px] text-gray-400 tabular-nums">{formatShortDate(p.createdAt)}</div>
                                </td>
                                <td className="px-3 py-2.5">
                                  <div className="capitalize font-semibold">{p.gateway.replace('_', ' ')}</div>
                                  {p.senderNumber && <div className="text-[11px] font-mono text-gray-500">{p.senderNumber}</div>}
                                </td>
                                <td className="px-3 py-2.5 font-mono">
                                  <div>{p.gatewayTransactionId || '—'}</div>
                                  {p.duplicateTxFlag && (
                                    <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-bold">
                                      DUPLICATE TX
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 tabular-nums">
                                  <div className="font-bold">৳{p.amount.toLocaleString('en-US')}</div>
                                  <div className="text-[11px] text-gray-500">{p.credits > 0 ? `${p.credits} cr` : p.subscriptionPlanId}</div>
                                </td>
                                <td className="px-3 py-2.5">
                                  <span
                                    className={`px-2 py-0.5 rounded font-semibold capitalize ${
                                      p.paymentStatus === 'completed'
                                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                        : p.paymentStatus === 'rejected' || p.paymentStatus === 'failed' || p.paymentStatus === 'cancelled'
                                        ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                                        : 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                                    }`}
                                  >
                                    {p.paymentStatus}
                                  </span>
                                  {p.rejectionReason && (
                                    <div className="text-[10px] text-rose-600 mt-0.5">{p.rejectionReason}</div>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 text-right">
                                  {canOperate && p.paymentStatus === 'pending' && p.gateway.endsWith('_manual') ? (
                                    <div className="flex flex-col items-end gap-1.5">
                                      <div className="flex items-center gap-1.5">
                                        <button
                                          type="button"
                                          disabled={paymentActionId === p.paymentId}
                                          onClick={() => void handleInlinePaymentDecision(p.paymentId, 'approve')}
                                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50"
                                        >
                                          <CheckCircle2 size={12} />
                                          {bn ? 'অনুমোদন' : 'Approve'}
                                        </button>
                                        <button
                                          type="button"
                                          disabled={paymentActionId === p.paymentId}
                                          onClick={() => void handleInlinePaymentDecision(p.paymentId, 'reject')}
                                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold disabled:opacity-50"
                                        >
                                          <XCircle size={12} />
                                          {bn ? 'বাতিল' : 'Reject'}
                                        </button>
                                      </div>
                                      <input
                                        type="text"
                                        value={rejectReasonMap[p.paymentId] || ''}
                                        onChange={(e) =>
                                          setRejectReasonMap((prev) => ({ ...prev, [p.paymentId]: e.target.value }))
                                        }
                                        placeholder={bn ? 'রিজেক্ট করলে কারণ লিখুন...' : 'Rejection reason...'}
                                        className="w-44 px-2 py-1 rounded border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-[11px]"
                                      />
                                    </div>
                                  ) : (
                                    <span className="text-gray-400">—</span>
                                  )}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* TAB 5: Subscription Control & History */}
                  {detailTab === 'subscription' && (
                    <div className="space-y-4">
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-gray-50 dark:bg-zinc-800/60 rounded-xl p-4">
                        <div>
                          <div className="text-gray-400">{bn ? 'বর্তমান প্ল্যান' : 'Current Plan'}</div>
                          <div className="font-bold text-gray-900 dark:text-zinc-100 mt-0.5">
                            {detail.client.subscriptionPlanName || detail.client.planId}
                          </div>
                        </div>
                        <div>
                          <div className="text-gray-400">{bn ? 'সাবস্ক্রিপশন স্ট্যাটাস' : 'Status'}</div>
                          <div className="font-bold capitalize mt-0.5">{detail.client.subscriptionStatus || 'active'}</div>
                        </div>
                        <div>
                          <div className="text-gray-400">{bn ? 'শুরুর তারিখ' : 'Started'}</div>
                          <div className="tabular-nums mt-0.5">{formatShortDate(detail.client.subscriptionStartedAt)}</div>
                        </div>
                        <div>
                          <div className="text-gray-400">{bn ? 'মেয়াদ শেষ' : 'Expires At'}</div>
                          <div className="tabular-nums font-semibold mt-0.5">{formatShortDate(detail.client.subscriptionExpiresAt)}</div>
                        </div>
                      </div>

                      {canOperate && (
                        <form onSubmit={handleSubscriptionSubmit} className="rounded-xl border border-gray-200 dark:border-zinc-800 p-4 space-y-3">
                          <h3 className="text-sm font-bold text-gray-900 dark:text-zinc-100">
                            {bn ? 'সাবস্ক্রিপশন নিয়ন্ত্রণ (Assign / Extend / Cancel)' : 'Manage User Subscription'}
                          </h3>
                          <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
                            <select
                              value={subAction}
                              onChange={(e) => setSubAction(e.target.value as typeof subAction)}
                              className="px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs font-semibold"
                            >
                              <option value="assign">{bn ? 'প্ল্যান অ্যাসাইন' : 'Assign Plan'}</option>
                              <option value="upgrade">{bn ? 'আপগ্রেড' : 'Upgrade'}</option>
                              <option value="downgrade">{bn ? 'ডাউনগ্রেড' : 'Downgrade'}</option>
                              <option value="extend">{bn ? 'মেয়াদ বাড়ান' : 'Extend Days'}</option>
                              <option value="activate">{bn ? 'সক্রিয় করুন' : 'Activate'}</option>
                              <option value="cancel">{bn ? 'বাতিল করুন' : 'Cancel'}</option>
                            </select>
                            <select
                              value={subPlanId}
                              onChange={(e) => setSubPlanId(e.target.value)}
                              className="px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs"
                            >
                              {(plans.length > 0
                                ? plans
                                : [
                                    { planId: 'starter', name: 'Free / Starter' },
                                    { planId: 'growth', name: 'Growth' },
                                    { planId: 'business', name: 'Business' },
                                  ]
                              ).map((pl) => (
                                <option key={pl.planId} value={pl.planId}>
                                  {pl.name}
                                </option>
                              ))}
                            </select>
                            <select
                              value={subCycle}
                              onChange={(e) => setSubCycle(e.target.value as 'monthly' | 'yearly')}
                              className="px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs"
                            >
                              <option value="monthly">{bn ? 'মাসিক' : 'Monthly'}</option>
                              <option value="yearly">{bn ? 'বাৎসরিক' : 'Yearly'}</option>
                            </select>
                            <input
                              type="number"
                              min={1}
                              max={3650}
                              value={subDurationDays}
                              onChange={(e) => setSubDurationDays(e.target.value)}
                              placeholder={bn ? 'দিন (যেমন ৩০)' : 'Days (30)'}
                              className="px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs tabular-nums"
                            />
                            <input
                              type="number"
                              min={0}
                              max={500000}
                              value={subAllocateCredits}
                              onChange={(e) => setSubAllocateCredits(e.target.value)}
                              placeholder={bn ? 'বোনাস ক্রেডিট' : 'Add Credits'}
                              className="px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs tabular-nums"
                            />
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              value={subReason}
                              onChange={(e) => setSubReason(e.target.value)}
                              placeholder={bn ? 'সাবস্ক্রিপশন পরিবর্তনের কারণ...' : 'Reason for subscription change...'}
                              className="flex-1 min-w-[220px] px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm"
                            />
                            <button
                              type="submit"
                              disabled={savingSub}
                              className="px-4 py-2 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] disabled:opacity-60 text-white text-sm font-semibold"
                            >
                              {savingSub ? (bn ? 'হচ্ছে...' : 'Saving...') : bn ? 'আপডেট করুন' : 'Update Subscription'}
                            </button>
                          </div>
                        </form>
                      )}

                      <div className="overflow-x-auto border border-gray-100 dark:border-zinc-800 rounded-xl">
                        <table className="w-full text-xs text-left">
                          <thead className="bg-gray-50 dark:bg-zinc-800/70 text-gray-500 dark:text-zinc-400">
                            <tr>
                              <th className="px-3 py-2">{bn ? 'তারিখ' : 'Date'}</th>
                              <th className="px-3 py-2">{bn ? 'অ্যাকশন / প্ল্যান' : 'Action / Plan'}</th>
                              <th className="px-3 py-2">{bn ? 'সাইকেল / ক্রেডিট' : 'Cycle / Credits'}</th>
                              <th className="px-3 py-2">{bn ? 'স্ট্যাটাস / মেয়াদ' : 'Status / Expiry'}</th>
                              <th className="px-3 py-2">{bn ? 'কারণ' : 'Reason'}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100 dark:divide-zinc-800">
                            {!detail.subscriptions || detail.subscriptions.length === 0 ? (
                              <tr>
                                <td colSpan={5} className="px-3 py-6 text-center text-gray-400">
                                  {bn ? 'সাবস্ক্রিপশন ইতিহাস এখনো নেই।' : 'No subscription history recorded yet.'}
                                </td>
                              </tr>
                            ) : (
                              detail.subscriptions.map((s) => (
                                <tr key={s.subscriptionId}>
                                  <td className="px-3 py-2 tabular-nums text-gray-500">{formatShortDate(s.createdAt)}</td>
                                  <td className="px-3 py-2">
                                    <span className="font-semibold capitalize">{s.action}</span> · {s.planName}
                                  </td>
                                  <td className="px-3 py-2 tabular-nums">
                                    {s.billingCycle} · {s.includedCredits} cr
                                  </td>
                                  <td className="px-3 py-2 tabular-nums">
                                    <span className="font-semibold capitalize">{s.status}</span> → {s.expiresAt ? s.expiresAt.slice(0, 10) : '—'}
                                  </td>
                                  <td className="px-3 py-2 text-gray-600 dark:text-zinc-300">{s.reason || '—'}</td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* TAB 6: AI Usage */}
                  {detailTab === 'usage' && (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between text-xs text-gray-600 dark:text-zinc-300">
                        <span className="inline-flex items-center gap-1.5">
                          <Cpu size={14} className="text-[#D9571A]" />
                          {bn ? 'মোট টোকেন ব্যবহৃত:' : 'Total Tokens:'}{' '}
                          <strong className="tabular-nums">{(detail.aiUsage.totalTokens || 0).toLocaleString('en-US')}</strong>
                        </span>
                        <span className="tabular-nums">
                          {bn ? 'বিলকৃত রিপ্লাই:' : 'Replies Billed:'} {detail.aiUsage.totalRepliesDeducted}
                        </span>
                      </div>
                      <div className="overflow-x-auto max-h-[340px] overflow-y-auto border border-gray-100 dark:border-zinc-800 rounded-xl">
                        <table className="w-full text-xs text-left">
                          <thead className="bg-gray-50 dark:bg-zinc-800/70 text-gray-500 dark:text-zinc-400 sticky top-0">
                            <tr>
                              <th className="px-3 py-2">{bn ? 'তারিখ' : 'Date'}</th>
                              <th className="px-3 py-2">{bn ? 'প্রোভাইডার / মডেল' : 'Provider / Model'}</th>
                              <th className="px-3 py-2">{bn ? 'উদ্দেশ্য' : 'Purpose'}</th>
                              <th className="px-3 py-2 text-right">{bn ? 'টোকেন' : 'Tokens'}</th>
                              <th className="px-3 py-2 text-right">{bn ? 'ক্রেডিট' : 'Credits'}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100 dark:divide-zinc-800">
                            {!detail.aiUsage.records || detail.aiUsage.records.length === 0 ? (
                              <tr>
                                <td colSpan={5} className="px-3 py-8 text-center text-gray-400">
                                  {bn ? 'কোনো AI ব্যবহারের রেকর্ড নেই।' : 'No AI usage records yet.'}
                                </td>
                              </tr>
                            ) : (
                              detail.aiUsage.records.map((r) => (
                                <tr key={r.usageId}>
                                  <td className="px-3 py-2 text-gray-500 tabular-nums whitespace-nowrap">{formatShortDate(r.createdAt)}</td>
                                  <td className="px-3 py-2">
                                    <span className="font-semibold uppercase">{r.provider}</span>
                                    <div className="text-[10px] text-gray-400">{r.model}</div>
                                  </td>
                                  <td className="px-3 py-2">{r.purpose}</td>
                                  <td className="px-3 py-2 text-right tabular-nums">
                                    {r.totalTokens.toLocaleString('en-US')}
                                    <div className="text-[10px] text-gray-400">{r.inputTokens} in / {r.outputTokens} out</div>
                                  </td>
                                  <td className="px-3 py-2 text-right tabular-nums font-semibold">
                                    {typeof r.creditsCharged === 'number' ? r.creditsCharged : '—'}
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* TAB 7: Facebook Integrations */}
                  {detailTab === 'pages' && (
                    <div className="space-y-3">
                      {detail.pages.length === 0 ? (
                        <div className="py-10 text-center text-xs text-gray-400 border border-dashed border-gray-200 dark:border-zinc-800 rounded-xl">
                          {bn ? 'এই ইউজার এখনো কোনো Facebook পেজ সংযুক্ত করেননি।' : 'No Facebook Pages connected for this user.'}
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {detail.pages.map((pg) => (
                            <div
                              key={pg.pageId}
                              className="p-4 rounded-xl border border-gray-200 dark:border-zinc-800 flex items-center gap-3"
                            >
                              {pg.pagePicture ? (
                                <img src={pg.pagePicture} alt={pg.pageName} className="w-10 h-10 rounded-xl object-cover shrink-0" />
                              ) : (
                                <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 flex items-center justify-center shrink-0">
                                  <Facebook size={18} />
                                </div>
                              )}
                              <div className="min-w-0 flex-1 text-xs">
                                <div className="font-bold text-gray-900 dark:text-zinc-100 truncate">{pg.pageName}</div>
                                <div className="text-gray-500 font-mono truncate">{pg.pageId} · {pg.pageCategory || 'Page'}</div>
                                <div className="flex flex-wrap items-center gap-2 mt-1.5">
                                  <span className="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-semibold">
                                    {pg.connectionStatus}
                                  </span>
                                  <span className="text-gray-500">
                                    AI: {pg.aiAgentEnabled ? (bn ? 'চালু' : 'On') : bn ? 'বন্ধ' : 'Off'}
                                  </span>
                                  <span className="text-gray-400 tabular-nums">
                                    {pg.lastTokenValidationAt ? pg.lastTokenValidationAt.slice(0, 10) : '—'}
                                  </span>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* TAB 8: Orders */}
                  {detailTab === 'orders' && (
                    <div className="overflow-x-auto max-h-[360px] overflow-y-auto border border-gray-100 dark:border-zinc-800 rounded-xl">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-gray-50 dark:bg-zinc-800/70 text-gray-500 dark:text-zinc-400 sticky top-0">
                          <tr>
                            <th className="px-3 py-2">{bn ? 'অর্ডার #' : 'Order #'}</th>
                            <th className="px-3 py-2">{bn ? 'কাস্টমার' : 'Customer'}</th>
                            <th className="px-3 py-2">{bn ? 'পণ্য' : 'Product'}</th>
                            <th className="px-3 py-2 text-right">{bn ? 'মোট (BDT)' : 'Total'}</th>
                            <th className="px-3 py-2">{bn ? 'স্ট্যাটাস' : 'Status'}</th>
                            <th className="px-3 py-2">{bn ? 'তারিখ' : 'Date'}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100 dark:divide-zinc-800">
                          {!detail.orders || detail.orders.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="px-3 py-8 text-center text-gray-400">
                                {bn ? 'কোনো অর্ডার রেকর্ড নেই।' : 'No orders recorded.'}
                              </td>
                            </tr>
                          ) : (
                            detail.orders.map((o) => (
                              <tr key={o.orderId}>
                                <td className="px-3 py-2 font-mono font-semibold">{o.orderNumber}</td>
                                <td className="px-3 py-2">
                                  <div className="font-semibold">{o.customerName}</div>
                                  <div className="text-[11px] text-gray-400">{o.phone}</div>
                                </td>
                                <td className="px-3 py-2">{o.productSummary} (×{o.quantity})</td>
                                <td className="px-3 py-2 text-right tabular-nums font-bold">৳{o.totalAmount.toLocaleString('en-US')}</td>
                                <td className="px-3 py-2 capitalize">{o.status}</td>
                                <td className="px-3 py-2 tabular-nums text-gray-500">{formatShortDate(o.createdAt)}</td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* TAB 9: Activity Logs & Conversations */}
                  {detailTab === 'logs' && (
                    <div className="space-y-4">
                      <div>
                        <h3 className="text-xs font-bold text-gray-700 dark:text-zinc-300 mb-2">
                          {bn ? 'সাম্প্রতিক অ্যাডমিন অডিট লগ' : 'Admin Audit Trail for This User'}
                        </h3>
                        {!detail.auditLogs || detail.auditLogs.length === 0 ? (
                          <p className="text-xs text-gray-400">{bn ? 'কোনো অডিট লগ নেই।' : 'No audit logs yet.'}</p>
                        ) : (
                          <div className="divide-y divide-gray-100 dark:divide-zinc-800 border border-gray-100 dark:border-zinc-800 rounded-xl max-h-56 overflow-y-auto">
                            {detail.auditLogs.map((l) => (
                              <div key={l.logId} className="px-3 py-2 text-xs">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-mono font-semibold text-[#D9571A]">{l.action}</span>
                                  <span className="text-[11px] text-gray-400 tabular-nums">{formatShortDate(l.timestamp)}</span>
                                </div>
                                <div className="text-gray-700 dark:text-zinc-300 mt-0.5">{l.reason}</div>
                                <div className="text-[10px] text-gray-400">{l.adminEmail}</div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div>
                        <h3 className="text-xs font-bold text-gray-700 dark:text-zinc-300 mb-2 flex items-center gap-1.5">
                          <MessageSquare size={13} />
                          {bn ? 'সাম্প্রতিক মেসেঞ্জার কনভার্সেশন' : 'Recent Customer Conversations'} ({detail.conversations?.length || 0})
                        </h3>
                        {!detail.conversations || detail.conversations.length === 0 ? (
                          <p className="text-xs text-gray-400">{bn ? 'কোনো কনভার্সেশন পাওয়া যায়নি।' : 'No conversations recorded.'}</p>
                        ) : (
                          <div className="divide-y divide-gray-100 dark:divide-zinc-800 border border-gray-100 dark:border-zinc-800 rounded-xl max-h-52 overflow-y-auto">
                            {detail.conversations.map((conv) => (
                              <div key={conv.conversationId} className="px-3 py-2 text-xs flex items-center justify-between gap-3">
                                <div className="min-w-0">
                                  <div className="font-semibold text-gray-900 dark:text-zinc-100">{conv.customerName}</div>
                                  <div className="text-gray-500 truncate">{conv.lastMessageText || '—'}</div>
                                </div>
                                <div className="text-right shrink-0 text-[11px] text-gray-400 tabular-nums">
                                  {formatShortDate(conv.lastMessageAt)}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Soft Delete Modal */}
      {softDeleteTarget && (
        <div className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmSoftDelete}
            className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200 dark:border-zinc-800 shadow-2xl w-full max-w-md p-6 space-y-4"
          >
            <h3 className="text-base font-bold text-gray-900 dark:text-zinc-100">
              {bn ? 'ইউজার সফট-ডিলিট করবেন?' : 'Soft Delete User Account?'}
            </h3>
            <p className="text-xs text-gray-600 dark:text-zinc-300">
              <strong>{softDeleteTarget.businessName}</strong> ({softDeleteTarget.email}) —{' '}
              {bn
                ? 'ইউজারের অ্যাক্সেস তাৎক্ষণিকভাবে বন্ধ হবে, তবে পেমেন্ট ও অডিট ইতিহাস সংরক্ষিত থাকবে এবং চাইলে পুনরুদ্ধার করা যাবে।'
                : 'Workspace access will be disabled immediately while preserving billing and audit records for recovery.'}
            </p>
            <input
              type="text"
              required
              value={softDeleteReason}
              onChange={(e) => setSoftDeleteReason(e.target.value)}
              placeholder={bn ? 'সফট-ডিলিটের কারণ লিখুন (কমপক্ষে ৪ অক্ষর)...' : 'Mandatory reason (min 4 chars)...'}
              className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSoftDeleteTarget(null)}
                className="px-4 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 text-xs font-semibold"
              >
                {bn ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={softDeleting}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-semibold"
              >
                {softDeleting ? (bn ? 'হচ্ছে...' : 'Deleting...') : bn ? 'সফট-ডিলিট নিশ্চিত করুন' : 'Confirm Soft Delete'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Permanent Delete Double Confirmation Modal */}
      {permDeleteTarget && (
        <div className="fixed inset-0 z-[70] bg-black/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmPermanentDelete}
            className="bg-white dark:bg-zinc-900 rounded-2xl border border-rose-300 dark:border-rose-800 shadow-2xl w-full max-w-md p-6 space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-100 dark:bg-rose-950 text-rose-700 flex items-center justify-center shrink-0">
                <AlertTriangle size={20} />
              </div>
              <div>
                <h3 className="text-base font-bold text-rose-700 dark:text-rose-400">
                  {bn ? 'স্থায়ীভাবে অ্যাকাউন্ট মুছে ফেলুন' : 'Permanently Delete User Account'}
                </h3>
                <p className="text-xs text-gray-600 dark:text-zinc-300 mt-1">
                  <strong>{permDeleteTarget.businessName}</strong> ({permDeleteTarget.email})
                </p>
              </div>
            </div>
            <p className="text-xs text-gray-600 dark:text-zinc-400">
              {bn
                ? 'এই অ্যাকশন অপরিবর্তনীয়! ইউজারের FB/IG টোকেন বাতিল হবে, ব্যক্তিগত ডেটা ও সাব-কালেকশন মুছে যাবে এবং অ্যাকাউন্ট স্থায়ীভাবে নিষ্ক্রিয় হবে।'
                : 'This action cannot be undone. Connected FB/IG tokens are revoked, personal records removed, and PII anonymized.'}
            </p>
            <div>
              <label className="block text-xs font-semibold text-gray-700 dark:text-zinc-300 mb-1">
                {bn ? 'নিশ্চিত করতে লিখুন: DELETE' : 'Type DELETE to confirm'}
              </label>
              <input
                type="text"
                required
                value={permDeleteConfirmText}
                onChange={(e) => setPermDeleteConfirmText(e.target.value)}
                placeholder="DELETE"
                className="w-full px-3 py-2 rounded-xl border border-rose-300 dark:border-rose-800 bg-white dark:bg-zinc-950 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 dark:text-zinc-300 mb-1">
                {bn ? 'বাধ্যতামূলক কারণ' : 'Mandatory Reason'}
              </label>
              <input
                type="text"
                required
                value={permDeleteReason}
                onChange={(e) => setPermDeleteReason(e.target.value)}
                placeholder={bn ? 'কমপক্ষে ৪ অক্ষর লিখুন...' : 'Reason (min 4 chars)...'}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPermDeleteTarget(null)}
                className="px-4 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 text-xs font-semibold"
              >
                {bn ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={permDeleting || permDeleteConfirmText.trim() !== 'DELETE'}
                className="px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 disabled:opacity-50 text-white text-xs font-semibold"
              >
                {permDeleting ? (bn ? 'মুছে ফেলা হচ্ছে...' : 'Deleting...') : bn ? 'স্থায়ীভাবে ডিলিট' : 'Permanently Delete'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
