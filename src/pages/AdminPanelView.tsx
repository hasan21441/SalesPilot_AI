import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  Link2,
  MailWarning,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { AppLink } from '../components/AppLink';
import { BackendApiHub } from '../components/super-admin/BackendApiHub';
import { DeploymentDropPackages } from '../components/super-admin/DeploymentDropPackages';
import { APP_ROUTES } from '../config/routes';
import { useApp } from '../context/AppContext';
import type { AdminRecord, TenantProfile } from '../types/saas';
import {
  fetchPackageInfo,
  isPrimaryAdminEmail,
  PRIMARY_ADMIN_EMAIL,
  type PackageInfoResponse,
} from '../services/adminClient';
import { fetchSuperAdminClients } from '../services/superAdminClient';
import {
  addAdminToFirestore,
  checkUserIsAdminInFirestore,
  listAdminsFromFirestore,
  listAllTenantsForAdmin,
  removeAdminFromFirestore,
  updateTenantByAdmin,
} from '../services/firestoreSync';

type PlanFilter = 'all' | 'starter' | 'growth' | 'business';

const PLAN_LABELS: Record<TenantProfile['planId'], string> = {
  starter: 'Starter',
  growth: 'Growth',
  business: 'Business',
};

export function AdminPanelView() {
  const {
    user,
    authReady,
    language,
    signInWithGoogle,
    signOutUser,
    resendVerificationEmail,
    refreshAuthUser,
    showToast,
  } = useApp();
  const bn = language === 'bn';

  const [checkingAccess, setCheckingAccess] = useState(true);
  const [isFirestoreAdmin, setIsFirestoreAdmin] = useState(false);

  const [pkgInfo, setPkgInfo] = useState<PackageInfoResponse | null>(null);

  const [tenants, setTenants] = useState<TenantProfile[]>([]);
  const [tenantsLoading, setTenantsLoading] = useState(false);
  const [tenantsError, setTenantsError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [planFilter, setPlanFilter] = useState<PlanFilter>('all');

  const [editingTenant, setEditingTenant] = useState<TenantProfile | null>(null);
  const [editPlan, setEditPlan] = useState<TenantProfile['planId']>('starter');
  const [editBalance, setEditBalance] = useState('0');
  const [savingTenant, setSavingTenant] = useState(false);

  const [admins, setAdmins] = useState<AdminRecord[]>([]);
  const [adminsLoading, setAdminsLoading] = useState(false);
  const [newAdminUid, setNewAdminUid] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminLabel, setNewAdminLabel] = useState('');
  const [addingAdmin, setAddingAdmin] = useState(false);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [resendingVerify, setResendingVerify] = useState(false);
  const [checkingVerify, setCheckingVerify] = useState(false);

  const handleCopyRouteUrl = async (path: string) => {
    const fullUrl = `${window.location.origin}${path}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedPath(path);
      showToast(bn ? `লিংক কপি হয়েছে: ${path}` : `Copied link: ${fullUrl}`);
      window.setTimeout(() => {
        setCopiedPath((curr) => (curr === path ? null : curr));
      }, 2000);
    } catch {
      showToast(fullUrl, 'info');
    }
  };

  const isPrimaryAdmin = Boolean(user && user.emailVerified && isPrimaryAdminEmail(user.email));
  const isAuthorizedAdmin = Boolean(user && user.emailVerified && (isPrimaryAdmin || isFirestoreAdmin));

  useEffect(() => {
    let active = true;
    const verify = async () => {
      if (!authReady) return;
      if (!user) {
        if (active) {
          setIsFirestoreAdmin(false);
          setCheckingAccess(false);
        }
        return;
      }
      if (user.emailVerified && isPrimaryAdminEmail(user.email)) {
        if (active) {
          setIsFirestoreAdmin(true);
          setCheckingAccess(false);
        }
        return;
      }
      setCheckingAccess(true);
      const exists = await checkUserIsAdminInFirestore(user.uid);
      if (active) {
        setIsFirestoreAdmin(exists);
        setCheckingAccess(false);
      }
    };
    void verify();
    return () => {
      active = false;
    };
  }, [authReady, user?.uid, user?.emailVerified]);

  // Live backend API probes and vault state are managed inside <BackendApiHub />

  const loadPackageStatus = useCallback(async () => {
    if (!user) return;
    try {
      const info = await fetchPackageInfo(user);
      setPkgInfo(info);
    } catch {
      // Handled inside DeploymentDropPackages
    }
  }, [user]);

  const loadTenants = useCallback(async () => {
    setTenantsLoading(true);
    setTenantsError('');
    try {
      const list = await listAllTenantsForAdmin();
      setTenants(list);
    } catch {
      if (user) {
        try {
          const fallback = await fetchSuperAdminClients(user);
          setTenants(
            fallback.clients.map((c) => ({
              tenantId: c.tenantId,
              ownerId: c.ownerId,
              ownerName: c.ownerName,
              businessName: c.businessName,
              email: c.email,
              phone: c.phone,
              planId: c.planId,
              availableCredits: c.availableCredits,
              balanceBdt: c.balanceBdt,
              totalCreditsUsed: c.totalUsed,
              currency: 'BDT',
              status: c.status,
              createdAt: c.createdAt,
            }))
          );
          return;
        } catch {
          // Fall through to error notice
        }
      }
      setTenantsError(
        bn
          ? 'টেন্যান্ট তালিকা লোড করা যায়নি। আপনার অ্যাডমিন অনুমতি ও Firestore Rules যাচাই করুন।'
          : 'Could not load tenant accounts. Verify your admin permissions and Firestore rules.'
      );
    } finally {
      setTenantsLoading(false);
    }
  }, [bn, user]);

  const loadAdmins = useCallback(async () => {
    setAdminsLoading(true);
    try {
      const list = await listAdminsFromFirestore();
      setAdmins(list);
    } catch {
      setAdmins([]);
    } finally {
      setAdminsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isAuthorizedAdmin && user) {
      void loadPackageStatus();
      void loadTenants();
      void loadAdmins();
    }
  }, [isAuthorizedAdmin, user, loadPackageStatus, loadTenants, loadAdmins]);


  const openEditTenant = (t: TenantProfile) => {
    setEditingTenant(t);
    setEditPlan(t.planId);
    setEditBalance(String(t.balanceBdt));
  };

  const handleSaveTenantEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTenant) return;
    const balanceNum = Math.max(0, Number(editBalance) || 0);
    setSavingTenant(true);
    try {
      await updateTenantByAdmin(editingTenant.tenantId, {
        planId: editPlan,
        balanceBdt: balanceNum,
      });
      setTenants((prev) =>
        prev.map((item) =>
          item.tenantId === editingTenant.tenantId
            ? { ...item, planId: editPlan, balanceBdt: balanceNum }
            : item
        )
      );
      setEditingTenant(null);
      showToast(bn ? 'টেন্যান্ট প্ল্যান ও ব্যালেন্স আপডেট হয়েছে।' : 'Tenant plan and balance updated.');
    } catch {
      showToast(
        bn ? 'টেন্যান্ট তথ্য আপডেট করতে সমস্যা হয়েছে।' : 'Failed to update tenant record.',
        'warning'
      );
    } finally {
      setSavingTenant(false);
    }
  };

  const handleAddAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const uid = newAdminUid.trim();
    const email = newAdminEmail.trim();
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) {
      showToast(
        bn
          ? 'সঠিক Firebase Auth UID দিন (শুধু অক্ষর, সংখ্যা, _ বা -)।'
          : 'Enter a valid Firebase Auth UID.',
        'warning'
      );
      return;
    }
    if (!email.includes('@')) {
      showToast(bn ? 'সঠিক ইমেইল ঠিকানা লিখুন।' : 'Enter a valid email address.', 'warning');
      return;
    }
    setAddingAdmin(true);
    try {
      await addAdminToFirestore(user.uid, {
        uid,
        email,
        label: newAdminLabel.trim() || 'Admin',
      });
      setNewAdminUid('');
      setNewAdminEmail('');
      setNewAdminLabel('');
      showToast(bn ? 'নতুন অ্যাডমিন যুক্ত করা হয়েছে।' : 'Admin access granted.');
      void loadAdmins();
    } catch {
      showToast(
        bn ? 'নতুন অ্যাডমিন যুক্ত করা যায়নি।' : 'Could not add admin entry.',
        'warning'
      );
    } finally {
      setAddingAdmin(false);
    }
  };

  const handleRemoveAdmin = async (targetUid: string) => {
    if (!user || targetUid === user.uid) return;
    try {
      await removeAdminFromFirestore(targetUid);
      setAdmins((prev) => prev.filter((a) => a.uid !== targetUid));
      showToast(bn ? 'অ্যাডমিন অ্যাক্সেস সরানো হয়েছে।' : 'Admin access removed.', 'info');
    } catch {
      showToast(
        bn ? 'অ্যাডমিন অ্যাক্সেস সরাতে সমস্যা হয়েছে।' : 'Failed to remove admin entry.',
        'warning'
      );
    }
  };

  const filteredTenants = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tenants.filter((t) => {
      if (planFilter !== 'all' && t.planId !== planFilter) return false;
      if (!q) return true;
      return (
        t.businessName.toLowerCase().includes(q) ||
        t.ownerName.toLowerCase().includes(q) ||
        t.email.toLowerCase().includes(q) ||
        t.tenantId.toLowerCase().includes(q)
      );
    });
  }, [tenants, searchQuery, planFilter]);

  const totalCreditsAllocated = useMemo(
    () => tenants.reduce((sum, t) => sum + t.availableCredits, 0),
    [tenants]
  );
  const totalBalanceBdt = useMemo(
    () => tenants.reduce((sum, t) => sum + t.balanceBdt, 0),
    [tenants]
  );

  // ---- Access Gate: Loading ----
  if (!authReady || checkingAccess) {
    return (
      <div className="max-w-4xl space-y-4">
        <div className="h-8 w-52 bg-gray-200 rounded-lg skeleton-shimmer" />
        <div className="h-44 bg-white rounded-2xl border border-gray-200/90 skeleton-shimmer" />
      </div>
    );
  }

  // ---- Access Gate: Signed Out ----
  if (!user) {
    return (
      <div className="max-w-xl mx-auto py-8">
        <div className="bg-white rounded-2xl border border-gray-200/90 p-6 sm:p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-[#FDF2EB] text-[#D9571A] flex items-center justify-center mx-auto">
            <KeyRound size={24} />
          </div>
          <div>
            <h1 className="text-xl font-bold text-gray-900">
              {bn ? 'অ্যাডমিন প্যানেল লগইন' : 'Admin Panel Sign In'}
            </h1>
            <p className="text-sm text-gray-500 mt-1.5 leading-relaxed">
              {bn
                ? 'টেন্যান্ট ম্যানেজমেন্ট ও Netlify Drop প্যাকেজ ডাউনলোড করতে অনুমোদিত Google অ্যাকাউন্ট দিয়ে সাইন ইন করুন।'
                : 'Sign in with an authorized Google account to manage tenants and download the Netlify Drop package.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void signInWithGoogle()}
            className="inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold transition-colors whitespace-nowrap"
          >
            <ShieldCheck size={17} />
            <span>{bn ? 'Google দিয়ে সাইন ইন করুন' : 'Sign in with Google'}</span>
          </button>
          <p className="text-xs text-gray-400">
            {bn ? 'প্রাথমিক অ্যাডমিন:' : 'Primary admin:'} {PRIMARY_ADMIN_EMAIL}
          </p>
        </div>
      </div>
    );
  }

  // ---- Access Gate: Unauthorized or Unverified Account ----
  if (!isAuthorizedAdmin) {
    const needsEmailVerify = !user.emailVerified && isPrimaryAdminEmail(user.email);
    return (
      <div className="max-w-xl mx-auto py-8">
        <div className="bg-white rounded-2xl border border-gray-200/90 p-6 sm:p-8 text-center space-y-4">
          <div
            className={`w-12 h-12 rounded-xl flex items-center justify-center mx-auto ${
              needsEmailVerify ? 'bg-amber-50 text-amber-700' : 'bg-rose-50 text-rose-600'
            }`}
          >
            {needsEmailVerify ? <MailWarning size={24} /> : <AlertCircle size={24} />}
          </div>
          <div>
            <h1 className="text-xl font-bold text-gray-900">
              {needsEmailVerify
                ? bn
                  ? 'অ্যাডমিন ইমেইল যাচাই বাকি'
                  : 'Admin Email Verification Required'
                : bn
                ? 'অ্যাডমিন অ্যাক্সেস অনুমোদিত নয়'
                : 'Admin Access Restricted'}
            </h1>
            <p className="text-sm text-gray-500 mt-1.5 leading-relaxed">
              {needsEmailVerify
                ? bn
                  ? `আপনি ${user.email} দিয়ে সাইন ইন করেছেন, কিন্তু ইমেইল যাচাই সম্পন্ন হয়নি। ইনবক্সের ভেরিফিকেশন লিংকে ক্লিক করুন অথবা Google দিয়ে সাইন ইন করুন।`
                  : `You are signed in as ${user.email}, but your email is not verified yet. Verify your email or sign in with Google to unlock Admin Panel.`
                : bn
                ? `আপনি ${user.email || 'অজানা অ্যাকাউন্ট'} দিয়ে লগইন আছেন। এই প্যানেলটি শুধু অনুমোদিত অ্যাডমিনদের জন্য।`
                : `You are signed in as ${user.email || 'unknown account'}. This panel is restricted to authorized administrators.`}
            </p>
          </div>
          {needsEmailVerify ? (
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                disabled={resendingVerify}
                onClick={async () => {
                  setResendingVerify(true);
                  await resendVerificationEmail();
                  setResendingVerify(false);
                }}
                className="px-4 py-2 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-xs font-semibold text-amber-900 disabled:opacity-60"
              >
                {resendingVerify
                  ? bn
                    ? 'পাঠানো হচ্ছে...'
                    : 'Sending...'
                  : bn
                  ? 'ভেরিফিকেশন লিংক পাঠান'
                  : 'Resend Verification'}
              </button>
              <button
                type="button"
                disabled={checkingVerify}
                onClick={async () => {
                  setCheckingVerify(true);
                  await refreshAuthUser();
                  setCheckingVerify(false);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-xs font-semibold disabled:opacity-60"
              >
                <RefreshCw size={13} className={checkingVerify ? 'animate-spin' : ''} />
                <span>{bn ? 'যাচাই করেছি — রিফ্রেশ' : "I've Verified — Refresh"}</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  await signOutUser();
                  await signInWithGoogle();
                }}
                className="px-4 py-2 rounded-xl border border-gray-200 hover:bg-gray-50 text-xs font-semibold text-gray-800"
              >
                {bn ? 'Google দিয়ে লগইন' : 'Sign in with Google'}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={async () => {
                await signOutUser();
                await signInWithGoogle();
              }}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl border border-gray-200 hover:bg-gray-50 text-sm font-semibold text-gray-800 transition-colors"
            >
              <span>{bn ? 'অন্য অ্যাকাউন্ট দিয়ে চেষ্টা করুন' : 'Switch Account'}</span>
            </button>
          )}
        </div>
      </div>
    );
  }


  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">
            {bn ? 'অ্যাডমিন প্যানেল' : 'Admin Panel'}
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500 mt-1">
            <span>{user.email}</span>
            <span aria-hidden="true">·</span>
            <span>{bn ? 'যাচাইকৃত অ্যাডমিন' : 'Verified Admin'}</span>
            <span aria-hidden="true">·</span>
            <span>{bn ? 'Netlify ও Vercel Drop রিলিজ কনসোল' : 'Netlify & Vercel Drop Console'}</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <AppLink
            to="/super-admin/settings"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
          >
            <KeyRound size={15} />
            <span>{bn ? 'Groq ও API Key সেট করুন' : 'Set Groq & Server API Keys'}</span>
          </AppLink>
          <button
            type="button"
            onClick={() => {
              void loadPackageStatus();
              void loadTenants();
              void loadAdmins();
            }}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-sm font-medium text-gray-700 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw size={15} />
            <span>{bn ? 'রিফ্রেশ' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* Unified Backend API Setup Vault + Real-Time Live Connection Status + AI Routing */}
      <BackendApiHub user={user} bn={bn} showToast={showToast} />

      {/* Netlify & Vercel Drop Packages */}
      <DeploymentDropPackages
        user={user}
        bn={bn}
        showToast={showToast}
        onPackageLoaded={setPkgInfo}
      />

      {/* Summary KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white rounded-2xl border border-gray-200/90 p-4">
          <div className="text-xs text-gray-500">{bn ? 'মোট টেন্যান্ট' : 'Total Tenants'}</div>
          <div className="text-2xl font-bold text-gray-900 mt-1 tabular-nums">
            {tenantsLoading ? '—' : tenants.length}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-gray-200/90 p-4">
          <div className="text-xs text-gray-500">
            {bn ? 'মোট বরাদ্দকৃত ক্রেডিট' : 'Total Credits'}
          </div>
          <div className="text-2xl font-bold text-gray-900 mt-1 tabular-nums">
            {tenantsLoading ? '—' : totalCreditsAllocated.toLocaleString('en-US')}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-gray-200/90 p-4">
          <div className="text-xs text-gray-500">{bn ? 'মোট ব্যালেন্স (৳)' : 'Total Balance'}</div>
          <div className="text-2xl font-bold text-gray-900 mt-1 tabular-nums">
            {tenantsLoading ? '—' : `৳${totalBalanceBdt.toLocaleString('en-US')}`}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-gray-200/90 p-4">
          <div className="text-xs text-gray-500">{bn ? 'প্যাকেজ ফাইল' : 'Package Files'}</div>
          <div className="text-2xl font-bold text-gray-900 mt-1 tabular-nums">
            {pkgInfo ? pkgInfo.fileCount : '—'}
          </div>
        </div>
      </div>

      {/* Tenant Accounts Management */}
      <section className="bg-white rounded-2xl border border-gray-200/90 p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Users size={18} className="text-gray-400" />
            <h2 className="text-base font-bold text-gray-900">
              {bn ? 'টেন্যান্ট অ্যাকাউন্টসমূহ' : 'Tenant Accounts'}
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search
                size={15}
                className="text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={bn ? 'ব্যবসা বা ইমেইল খুঁজুন...' : 'Search business or email...'}
                className="pl-9 pr-3 py-1.5 rounded-lg border border-gray-200 text-xs outline-none focus:border-[#D9571A] w-52"
              />
            </div>
            <div className="flex items-center gap-1 p-1 bg-gray-100 rounded-lg text-xs">
              {(['all', 'starter', 'growth', 'business'] as PlanFilter[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setPlanFilter(key)}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                    planFilter === key
                      ? 'bg-white text-gray-900 shadow-xs'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  {key === 'all' ? (bn ? 'সব' : 'All') : PLAN_LABELS[key]}
                </button>
              ))}
            </div>
          </div>
        </div>

        {tenantsError && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
            {tenantsError}
          </div>
        )}

        {tenantsLoading ? (
          <div className="space-y-2 py-2">
            <div className="h-10 bg-gray-100 rounded-lg skeleton-shimmer" />
            <div className="h-10 bg-gray-100 rounded-lg skeleton-shimmer" />
            <div className="h-10 bg-gray-100 rounded-lg skeleton-shimmer" />
          </div>
        ) : filteredTenants.length === 0 ? (
          <div className="py-8 text-center text-sm text-gray-500">
            {bn ? 'কোনো টেন্যান্ট অ্যাকাউন্ট পাওয়া যায়নি।' : 'No tenant accounts match your filter.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="text-xs text-gray-500 border-b border-gray-100">
                  <th className="py-2.5 pr-4 font-medium">{bn ? 'ব্যবসা ও মালিক' : 'Business & Owner'}</th>
                  <th className="py-2.5 px-3 font-medium">{bn ? 'প্ল্যান' : 'Plan'}</th>
                  <th className="py-2.5 px-3 font-medium text-right">{bn ? 'ক্রেডিট' : 'Credits'}</th>
                  <th className="py-2.5 px-3 font-medium text-right">{bn ? 'ব্যালেন্স' : 'Balance'}</th>
                  <th className="py-2.5 pl-3 font-medium text-right">{bn ? 'অ্যাকশন' : 'Action'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredTenants.map((t) => (
                  <tr key={t.tenantId} className="hover:bg-gray-50/70">
                    <td className="py-3 pr-4">
                      <div className="font-semibold text-gray-900">{t.businessName}</div>
                      <div className="text-xs text-gray-500 flex flex-wrap items-center gap-1.5">
                        <span>{t.ownerName}</span>
                        <span aria-hidden="true">·</span>
                        <span>{t.email || '—'}</span>
                      </div>
                    </td>
                    <td className="py-3 px-3 text-xs font-medium text-gray-700 whitespace-nowrap">
                      {PLAN_LABELS[t.planId]}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs tabular-nums text-gray-900">
                      {t.availableCredits.toLocaleString('en-US')}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs tabular-nums text-gray-900">
                      ৳{t.balanceBdt.toLocaleString('en-US')}
                    </td>
                    <td className="py-3 pl-3 text-right">
                      <button
                        type="button"
                        onClick={() => openEditTenant(t)}
                        className="text-xs font-semibold text-[#D9571A] hover:text-[#B8420E] whitespace-nowrap"
                      >
                        {bn ? 'সম্পাদনা' : 'Edit'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Admin Access Management */}
      <section className="bg-white rounded-2xl border border-gray-200/90 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-3">
          <div className="flex items-center gap-2">
            <ShieldCheck size={18} className="text-gray-400" />
            <h2 className="text-base font-bold text-gray-900">
              {bn ? 'অ্যাডমিন অ্যাক্সেস তালিকা' : 'Admin Access List'}
            </h2>
          </div>
          <span className="text-xs text-gray-500">
            {bn
              ? 'ZIP ডাউনলোড API অ্যাক্সেসের জন্য অতিরিক্ত ইমেইল ADMIN_EMAILS ভেরিয়েবলে যোগ করুন'
              : 'Add extra emails to ADMIN_EMAILS env var for ZIP download API access'}
          </span>
        </div>

        <div className="divide-y divide-gray-100">
          <div className="py-2.5 flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-gray-900">{PRIMARY_ADMIN_EMAIL}</div>
              <div className="text-xs text-gray-500">
                {bn ? 'প্রাথমিক অ্যাডমিন · স্থায়ী' : 'Primary admin · Fixed'}
              </div>
            </div>
          </div>

          {!adminsLoading &&
            admins.map((a) => (
              <div key={a.uid} className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-gray-900 truncate">{a.email}</div>
                  <div className="text-xs text-gray-500 font-mono truncate">
                    {a.label || 'Admin'} · {a.uid}
                  </div>
                </div>
                {a.uid !== user.uid && (
                  <button
                    type="button"
                    onClick={() => void handleRemoveAdmin(a.uid)}
                    className="p-2 rounded-lg text-gray-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                    aria-label={bn ? 'অ্যাডমিন সরান' : 'Remove admin'}
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              </div>
            ))}
        </div>

        <form onSubmit={handleAddAdmin} className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-2 border-t border-gray-100">
          <input
            type="text"
            value={newAdminUid}
            onChange={(e) => setNewAdminUid(e.target.value)}
            placeholder="Firebase Auth UID"
            className="px-3 py-2 rounded-xl border border-gray-200 text-xs font-mono outline-none focus:border-[#D9571A]"
          />
          <input
            type="email"
            value={newAdminEmail}
            onChange={(e) => setNewAdminEmail(e.target.value)}
            placeholder={bn ? 'ইমেইল ঠিকানা' : 'Email address'}
            className="px-3 py-2 rounded-xl border border-gray-200 text-xs outline-none focus:border-[#D9571A]"
          />
          <input
            type="text"
            value={newAdminLabel}
            onChange={(e) => setNewAdminLabel(e.target.value)}
            placeholder={bn ? 'নাম / পদবি (ঐচ্ছিক)' : 'Label (optional)'}
            className="px-3 py-2 rounded-xl border border-gray-200 text-xs outline-none focus:border-[#D9571A]"
          />
          <button
            type="submit"
            disabled={addingAdmin}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-gray-900 hover:bg-gray-800 disabled:opacity-60 text-white text-xs font-semibold transition-colors whitespace-nowrap"
          >
            <UserPlus size={14} />
            <span>{bn ? 'অ্যাডমিন যুক্ত করুন' : 'Add Admin'}</span>
          </button>
        </form>
      </section>

      {/* All Page Links Directory */}
      <section className="bg-white rounded-2xl border border-gray-200/90 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-3">
          <div className="flex items-center gap-2">
            <Link2 size={18} className="text-gray-400" />
            <h2 className="text-base font-bold text-gray-900">
              {bn ? 'সব পেজের আলাদা লিংক' : 'Direct Page Links'}
            </h2>
          </div>
          <span className="text-xs text-gray-500">
            {bn
              ? `${APP_ROUTES.length}টি আলাদা URL · শর্ট লিংকও সমর্থিত (যেমন /admin, /orders)`
              : `${APP_ROUTES.length} unique URLs · Short aliases supported (/admin, /orders)`}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-xs text-gray-500 border-b border-gray-100">
                <th className="py-2 pr-4 font-medium">{bn ? 'পেজ' : 'Page'}</th>
                <th className="py-2 px-3 font-medium">{bn ? 'URL পাথ' : 'URL Path'}</th>
                <th className="py-2 pl-3 font-medium text-right">{bn ? 'লিংক' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {APP_ROUTES.map((r) => (
                <tr key={r.path} className="hover:bg-gray-50/70">
                  <td className="py-2.5 pr-4">
                    <div className="font-medium text-gray-900">
                      {bn ? r.labelBn : r.labelEn}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 font-mono text-xs text-gray-600">
                    {r.path}
                    {r.aliases && r.aliases.length > 0 && (
                      <span className="text-gray-400"> · {r.aliases.join(', ')}</span>
                    )}
                  </td>
                  <td className="py-2.5 pl-3 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => void handleCopyRouteUrl(r.path)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-gray-600 hover:text-gray-900"
                      >
                        {copiedPath === r.path ? (
                          <>
                            <Check size={13} className="text-emerald-600" />
                            <span>{bn ? 'কপি হয়েছে' : 'Copied'}</span>
                          </>
                        ) : (
                          <>
                            <Copy size={13} />
                            <span>{bn ? 'কপি' : 'Copy'}</span>
                          </>
                        )}
                      </button>
                      <AppLink
                        to={r.path}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#D9571A] hover:text-[#B8420E]"
                      >
                        <span>{bn ? 'খুলুন' : 'Open'}</span>
                        <ExternalLink size={12} />
                      </AppLink>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Edit Tenant Modal */}
      {editingTenant && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-[3px] p-4 modal-backdrop-enter">
          <div className="w-full max-w-md bg-white rounded-2xl border border-gray-200 shadow-xl p-6 space-y-4 modal-panel-enter">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-gray-900">
                  {bn ? 'টেন্যান্ট প্ল্যান ও ক্রেডিট' : 'Edit Tenant Plan & Credits'}
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  {editingTenant.businessName} · {editingTenant.ownerName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingTenant(null)}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100"
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveTenantEdit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  {bn ? 'সাবস্ক্রিপশন প্ল্যান' : 'Plan'}
                </label>
                <select
                  value={editPlan}
                  onChange={(e) => setEditPlan(e.target.value as TenantProfile['planId'])}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
                >
                  <option value="starter">Starter</option>
                  <option value="growth">Growth</option>
                  <option value="business">Business</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  {bn ? 'ব্যালেন্স (৳)' : 'Balance (BDT)'}
                </label>
                <input
                  type="number"
                  min={0}
                  max={10000000}
                  step="0.01"
                  value={editBalance}
                  onChange={(e) => setEditBalance(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
                />
              </div>
              <p className="text-xs text-gray-500 bg-gray-50 border border-gray-200/80 rounded-xl px-3 py-2">
                {bn
                  ? 'ক্রেডিট যোগ/কর্তন নিরাপদ অডিট লগসহ সার্ভার ট্রানজ্যাকশনের মাধ্যমে করতে '
                  : 'To add or deduct credits with an immutable audit ledger, use '}
                <AppLink
                  to="/super-admin/credits"
                  className="font-semibold text-[#D9571A] hover:underline"
                >
                  {bn ? 'সুপার অ্যাডমিন ক্রেডিট লেজার' : 'Super Admin Credits'}
                </AppLink>
                {bn ? ' ব্যবহার করুন।' : '.'}
              </p>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingTenant(null)}
                  className="px-4 py-2 rounded-xl border border-gray-200 text-sm font-medium text-gray-700 hover:bg-gray-50"
                >
                  {bn ? 'বাতিল' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={savingTenant}
                  className="px-5 py-2 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] disabled:opacity-60 text-white text-sm font-semibold"
                >
                  {savingTenant ? (bn ? 'সংরক্ষণ হচ্ছে...' : 'Saving...') : bn ? 'সংরক্ষণ করুন' : 'Save'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
