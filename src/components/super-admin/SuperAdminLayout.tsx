import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Activity,
  ArrowLeft,
  Coins,
  CreditCard,
  Facebook,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { AppLink } from '../AppLink';
import { useApp } from '../../context/AppContext';
import type { RoutePath } from '../../types/saas';
import { isPrimaryAdminEmail, PRIMARY_ADMIN_EMAIL } from '../../services/adminClient';
import { checkUserIsAdminInFirestore } from '../../services/firestoreSync';
import { verifySuperAdminMe, type SuperAdminIdentity } from '../../services/superAdminClient';
import { savePendingReturnPath } from '../../lib/authedFetch';
import {
  AnimatedDrawer,
  LivePulseDot,
  MOTION_EASE,
  MOTION_SPRING,
  PageTransition,
} from '../motion/MotionPrimitives';

interface NavItem {
  path: RoutePath;
  labelBn: string;
  labelEn: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
}

const SUPER_ADMIN_NAV: NavItem[] = [
  { path: '/dashboard/admin', labelBn: 'অ্যাডমিন ও ডিপ্লয়', labelEn: 'Admin & Deploy', icon: ShieldCheck },
  { path: '/super-admin/dashboard', labelBn: 'ওভারভিউ', labelEn: 'Overview', icon: LayoutDashboard },
  { path: '/super-admin/clients', labelBn: 'ক্লায়েন্টস', labelEn: 'Clients', icon: Users },
  { path: '/super-admin/pages', labelBn: 'Facebook পেজ', labelEn: 'Facebook Pages', icon: Facebook },
  { path: '/super-admin/credits', labelBn: 'ক্রেডিট লেজার', labelEn: 'Credits', icon: Coins },
  { path: '/super-admin/payments', labelBn: 'পেমেন্টস', labelEn: 'Payments', icon: CreditCard },
  { path: '/super-admin/revenue', labelBn: 'রেভিনিউ', labelEn: 'Revenue', icon: TrendingUp },
  { path: '/super-admin/packages', labelBn: 'প্যাকেজ', labelEn: 'Packages', icon: Package },
  { path: '/super-admin/settings', labelBn: 'সিস্টেম ও API সেটিংস', labelEn: 'Settings & API', icon: Settings },
  { path: '/super-admin/audit-logs', labelBn: 'অডিট লগ', labelEn: 'Audit Logs', icon: Activity },
];

const ADMIN_SIDEBAR_KEY = 'salespilot_admin_sidebar_collapsed_v1';

export function SuperAdminLayout({
  children,
}: {
  children: (identity: SuperAdminIdentity) => React.ReactNode;
}) {
  const { user, authReady, route, language, setLanguage, signInWithGoogle, signOutUser, navigate } =
    useApp();
  const bn = language === 'bn';

  const [checking, setChecking] = useState(true);
  const [identity, setIdentity] = useState<SuperAdminIdentity | null>(null);
  const [deniedMessage, setDeniedMessage] = useState('');
  const [deniedStatus, setDeniedStatus] = useState<number | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(ADMIN_SIDEBAR_KEY) === '1';
    } catch {
      return false;
    }
  });

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(ADMIN_SIDEBAR_KEY, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const bnRef = React.useRef(bn);
  bnRef.current = bn;

  useEffect(() => {
    let active = true;
    if (!authReady) return;
    if (!user) {
      setIdentity(null);
      setDeniedMessage('');
      setDeniedStatus(null);
      setChecking(false);
      return;
    }

    setChecking((prev) => (identity?.uid === user.uid ? prev : true));
    const verify = async () => {
      try {
        const res = await verifySuperAdminMe(user, true);
        if (!active) return;
        setIdentity(res);
        setDeniedMessage('');
        setDeniedStatus(null);
      } catch (err: unknown) {
        const status =
          typeof err === 'object' && err && 'status' in err
            ? Number((err as { status?: unknown }).status)
            : undefined;
        const apiUnavailable =
          typeof err === 'object' && err && 'apiUnavailable' in err
            ? Boolean((err as { apiUnavailable?: unknown }).apiUnavailable)
            : status === undefined;

        if (apiUnavailable && status !== 401 && status !== 403) {
          if (user.emailVerified && isPrimaryAdminEmail(user.email)) {
            if (!active) return;
            setIdentity({
              ok: true,
              uid: user.uid,
              email: user.email || '',
              authMethod: 'env_allowlist',
              adminSdkConfigured: false,
              primaryAdminEmail: PRIMARY_ADMIN_EMAIL,
            });
            setDeniedMessage('');
            return;
          }
          if (user.emailVerified) {
            const existsInFirestore = await checkUserIsAdminInFirestore(user.uid).catch(() => false);
            if (existsInFirestore) {
              if (!active) return;
              setIdentity({
                ok: true,
                uid: user.uid,
                email: user.email || '',
                authMethod: 'firestore_admin',
                adminSdkConfigured: false,
                primaryAdminEmail: PRIMARY_ADMIN_EMAIL,
              });
              setDeniedMessage('');
              return;
            }
          }
        }

        if (!active) return;
        setIdentity(null);
        setDeniedStatus(typeof status === 'number' && Number.isFinite(status) ? status : null);
        if (!user.emailVerified && isPrimaryAdminEmail(user.email)) {
          setDeniedMessage(
            bnRef.current
              ? 'অ্যাডমিন ইমেইল এখনো যাচাই করা হয়নি। অনুগ্রহ করে Google দিয়ে সাইন-ইন করুন অথবা ইমেইল ভেরিফাই করুন।'
              : 'Admin email is not verified yet. Please sign in with Google or verify your email.'
          );
        } else {
          setDeniedMessage(
            err instanceof Error
              ? err.message
              : bnRef.current
              ? 'আপনার অ্যাডমিন অনুমতি নেই।'
              : 'Admin access denied.'
          );
        }
      } finally {
        if (active) setChecking(false);
      }
    };

    void verify();

    return () => {
      active = false;
    };
  }, [authReady, user?.uid, user?.emailVerified, retryNonce]);

  useEffect(() => {
    if (route === '/super-admin') {
      navigate('/super-admin/dashboard');
    }
  }, [route, navigate]);

  const activePath = route === '/super-admin' ? '/super-admin/dashboard' : route;

  if (!authReady || checking) {
    return (
      <div className="min-h-screen ambient-auth-bg flex items-center justify-center p-6">
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 8 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: 0.25, ease: MOTION_EASE }}
          className="bg-white rounded-2xl border border-gray-200 px-8 py-7 text-center shadow-sm max-w-sm w-full"
        >
          <div className="w-10 h-10 border-2 border-gray-200 border-t-[#D9571A] rounded-full animate-spin mx-auto" />
          <p className="text-sm font-medium text-gray-700 mt-4">
            {bn ? 'অ্যাডমিন সেশন যাচাই হচ্ছে...' : 'Verifying Admin session...'}
          </p>
        </motion.div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen ambient-auth-bg flex items-center justify-center p-4">
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: 0.3, ease: MOTION_EASE }}
          className="max-w-md w-full bg-white rounded-2xl border border-gray-200 shadow-sm p-8 text-center space-y-5"
        >
          <div className="w-14 h-14 rounded-2xl bg-[#FFF1EB] text-[#D9571A] flex items-center justify-center mx-auto">
            <ShieldCheck size={28} />
          </div>
          <div>
            <h1 className="text-xl font-bold text-gray-900">
              {bn ? 'SalesPilot AI — অ্যাডমিন প্যানেল' : 'SalesPilot AI — Admin Panel'}
            </h1>
            <p className="text-sm text-gray-500 mt-2">
              {bn
                ? 'এই পোর্টালটি সম্পূর্ণ আলাদা ও সুরক্ষিত। অনুমোদিত অ্যাডমিন অ্যাকাউন্ট দিয়ে সাইন-ইন করুন।'
                : 'This portal is isolated and protected. Sign in with an authorized administrator account.'}
            </p>
          </div>
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              className="w-full py-2.5 px-4 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold transition-colors shadow-sm"
            >
              {bn ? 'Google দিয়ে অ্যাডমিন সাইন-ইন' : 'Sign in with Google'}
            </button>
            <AppLink
              to="/login"
              onClick={() => savePendingReturnPath(window.location.pathname)}
              className="block w-full py-2.5 px-4 rounded-xl border border-gray-200 hover:bg-gray-50 text-sm font-medium text-gray-700 transition-colors"
            >
              {bn ? 'ইমেইল ও পাসওয়ার্ড দিয়ে লগইন' : 'Sign in with Email'}
            </AppLink>
            <AppLink
              to="/"
              className="inline-flex items-center gap-1.5 text-xs text-gray-500 hover:text-gray-800 pt-2"
            >
              <ArrowLeft size={13} />
              <span>{bn ? 'মূল সাইটে ফিরে যান' : 'Back to Home'}</span>
            </AppLink>
          </div>
        </motion.div>
      </div>
    );
  }

  if (!identity) {
    const isServerError = deniedStatus !== null && deniedStatus !== 401 && deniedStatus !== 403;
    return (
      <div className="min-h-screen ambient-auth-bg flex items-center justify-center p-4">
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: 0.28, ease: MOTION_EASE }}
          className="max-w-md w-full bg-white rounded-2xl border border-gray-200 shadow-sm p-8 text-center space-y-4"
        >
          <div className="w-14 h-14 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
            <ShieldAlert size={28} />
          </div>
          <div>
            <h1 className="text-xl font-bold text-gray-900">
              {isServerError
                ? bn
                  ? 'অ্যাডমিন যাচাইয়ে সার্ভার ত্রুটি'
                  : 'Admin Verification Error'
                : bn
                ? 'অ্যাক্সেস অনুমোদিত নয়'
                : 'Super Admin Access Denied'}
            </h1>
            <p className="text-sm text-gray-600 mt-2">
              {deniedMessage ||
                (bn
                  ? `${user.email || 'এই অ্যাকাউন্ট'}-এর সুপার অ্যাডমিন অনুমতি নেই।`
                  : `${user.email || 'This account'} does not have Super Admin authorization.`)}
            </p>
            {user.email && (
              <p className="text-xs text-gray-500 mt-2 break-all">
                {bn ? 'বর্তমান অ্যাকাউন্ট:' : 'Signed in as:'}{' '}
                <span className="font-medium text-gray-700">{user.email}</span>
              </p>
            )}
          </div>
          <div className="flex flex-col sm:flex-row gap-2.5 justify-center pt-2">
            {isServerError ? (
              <button
                type="button"
                onClick={() => setRetryNonce((n) => n + 1)}
                className="px-4 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold transition-colors"
              >
                {bn ? 'আবার চেষ্টা করুন' : 'Retry'}
              </button>
            ) : (
              <button
                type="button"
                onClick={async () => {
                  await signOutUser();
                  await signInWithGoogle();
                }}
                className="px-4 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold transition-colors"
              >
                {bn ? 'অন্য অ্যাকাউন্ট' : 'Switch Account'}
              </button>
            )}
            <AppLink
              to="/dashboard"
              className="px-4 py-2.5 rounded-xl border border-gray-200 hover:bg-gray-50 text-sm font-medium text-gray-700 transition-colors"
            >
              {bn ? 'ক্লায়েন্ট ড্যাশবোর্ড' : 'Client Dashboard'}
            </AppLink>
          </div>
        </motion.div>
      </div>
    );
  }

  const renderSidebarContent = (isMobile = false) => {
    const compact = !isMobile && collapsed;
    const scope = isMobile ? 'admin-mobile-nav' : 'admin-desktop-nav';

    return (
      <div className="flex flex-col h-full">
        <div
          className={`h-16 border-b border-gray-200/80 flex items-center shrink-0 ${
            compact ? 'px-2 justify-center' : 'px-4 justify-between gap-2'
          }`}
        >
          {compact ? (
            <button
              type="button"
              onClick={toggleCollapsed}
              title={bn ? 'সাইডবার বড় করুন' : 'Expand sidebar'}
              aria-label={bn ? 'সাইডবার বড় করুন' : 'Expand sidebar'}
              className="w-10 h-10 rounded-xl bg-[#FFF1EB] text-[#D9571A] hover:bg-[#FDE7D8] flex items-center justify-center"
            >
              <PanelLeftOpen size={18} />
            </button>
          ) : (
            <>
              <AppLink to="/dashboard/admin" className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#D9571A] text-white flex items-center justify-center shrink-0">
                  <ShieldCheck size={19} />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-gray-900 truncate">SalesPilot AI</div>
                  <div className="text-[11px] font-medium text-[#D9571A] truncate">
                    {bn ? 'অ্যাডমিন প্যানেল' : 'Admin Panel'}
                  </div>
                </div>
              </AppLink>
              {isMobile ? (
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100"
                  aria-label="Close navigation"
                >
                  <X size={18} />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={toggleCollapsed}
                  title={bn ? 'সাইডবার ভাঁজ করুন' : 'Collapse sidebar'}
                  aria-label={bn ? 'সাইডবার ভাঁজ করুন' : 'Collapse sidebar'}
                  className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 shrink-0"
                >
                  <PanelLeftClose size={17} />
                </button>
              )}
            </>
          )}
        </div>

        <nav className={`flex-1 overflow-y-auto py-4 space-y-1 ${compact ? 'px-2' : 'px-3'}`}>
          {SUPER_ADMIN_NAV.map((item) => {
            const Icon = item.icon;
            const isActive = activePath === item.path;
            const label = bn ? item.labelBn : item.labelEn;
            return (
              <AppLink
                key={item.path}
                to={item.path}
                title={compact ? label : undefined}
                onClick={() => setMobileOpen(false)}
                className={`group relative flex items-center rounded-xl text-sm font-medium transition-colors ${
                  compact ? 'justify-center px-2 py-2.5' : 'gap-3 px-3.5 py-2.5'
                } ${
                  isActive ? 'text-[#D9571A]' : 'text-gray-600 hover:bg-gray-100/80 hover:text-gray-900'
                }`}
              >
                {isActive && (
                  <motion.span
                    layoutId={`${scope}-active`}
                    transition={MOTION_SPRING}
                    className="absolute inset-0 rounded-xl bg-[#FFF1EB]"
                  />
                )}
                <Icon
                  size={17}
                  className={`relative z-10 shrink-0 transition-transform duration-200 group-hover:scale-110`}
                />
                {!compact && <span className="relative z-10 truncate">{label}</span>}
              </AppLink>
            );
          })}
        </nav>

        <div className={`border-t border-gray-200/80 space-y-2 ${compact ? 'p-2' : 'p-3'}`}>
          <AppLink
            to="/dashboard"
            title={compact ? (bn ? 'ক্লায়েন্ট ড্যাশবোর্ডে ফিরুন' : 'Back to Client App') : undefined}
            className={`flex items-center rounded-xl text-xs font-medium text-gray-600 hover:bg-gray-100 transition-colors ${
              compact ? 'justify-center p-2.5' : 'gap-2.5 px-3 py-2'
            }`}
          >
            <ArrowLeft size={15} />
            {!compact && <span>{bn ? 'ক্লায়েন্ট ড্যাশবোর্ডে ফিরুন' : 'Back to Client App'}</span>}
          </AppLink>
          {!compact && (
            <div className="px-3 py-2 rounded-xl bg-gray-50 border border-gray-200/80">
              <p className="text-xs font-semibold text-gray-900 truncate">{identity.email}</p>
              <p className="text-[11px] text-gray-500 mt-0.5 truncate">
                {bn ? 'যাচাইকৃত:' : 'Auth:'} {identity.authMethod}
              </p>
            </div>
          )}
          <button
            type="button"
            title={compact ? (bn ? 'লগআউট' : 'Sign Out') : undefined}
            onClick={() => void signOutUser()}
            className={`w-full flex items-center justify-center rounded-xl border border-gray-200 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 text-xs font-medium text-gray-700 transition-colors ${
              compact ? 'p-2.5' : 'gap-2 px-3 py-2'
            }`}
          >
            <LogOut size={14} />
            {!compact && <span>{bn ? 'লগআউট' : 'Sign Out'}</span>}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-[#F6F6F7] flex">
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 bg-white border-r border-gray-200/90 sticky top-0 h-screen transition-[width] duration-250 ease-out ${
          collapsed ? 'w-[76px]' : 'w-64'
        }`}
      >
        {renderSidebarContent(false)}
      </aside>

      {/* Mobile Animated Drawer */}
      <AnimatedDrawer
        open={mobileOpen}
        onClose={() => setMobileOpen(false)}
        side="left"
        panelClassName="w-72 max-w-[85vw]"
        ariaLabel="Close navigation"
      >
        {renderSidebarContent(true)}
      </AnimatedDrawer>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 bg-white/90 backdrop-blur-md border-b border-gray-200/90 px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-xl border border-gray-200 text-gray-700 hover:bg-gray-50"
              aria-label="Open menu"
            >
              <Menu size={18} />
            </button>
            <div className="min-w-0">
              <div className="text-sm font-bold text-gray-900 truncate">
                {bn ? 'অ্যাডমিন কন্ট্রোল প্যানেল' : 'Admin Control Panel'}
              </div>
              <div className="text-[11px] text-gray-500 truncate flex items-center gap-1.5">
                {identity.adminSdkConfigured && <LivePulseDot tone="emerald" />}
                <span>
                  {bn
                    ? identity.adminSdkConfigured
                      ? 'লাইভ সার্ভার-নিয়ন্ত্রিত মোড'
                      : 'সতর্কতা: পূর্ণ সার্ভার-সাইড অ্যাক্সেসের জন্য FIREBASE_ADMIN_* সেট করুন'
                    : identity.adminSdkConfigured
                    ? 'Server Admin SDK Active'
                    : 'Notice: Configure FIREBASE_ADMIN_* for full cross-tenant atomic operations'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setLanguage(bn ? 'en' : 'bn')}
              className="px-3 py-1.5 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700 transition-colors"
            >
              {bn ? 'EN' : 'বাংলা'}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          <PageTransition transitionKey={activePath}>{children(identity)}</PageTransition>
        </main>
      </div>
    </div>
  );
}
