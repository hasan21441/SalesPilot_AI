import React, { useEffect, useState } from 'react';
import { ArrowLeft, AlertCircle, CheckCircle2, Eye, EyeOff, Info, Loader2 } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { BrandMark } from '../components/BrandMark';
import { AppLink } from '../components/AppLink';
import { useApp } from '../context/AppContext';
import { fetchPublicSystemStatus, type PublicSystemStatus } from '../services/superAdminClient';
import { MOTION_EASE } from '../components/motion/MotionPrimitives';
import { consumePendingReturnPath } from '../lib/authedFetch';
import type { RoutePath } from '../types/saas';

function AuthSessionCheckingScreen() {
  return (
    <div className="min-h-screen ambient-auth-bg flex flex-col items-center justify-center p-6">
      <div className="bg-white border border-gray-200/90 rounded-2xl px-8 py-7 shadow-sm flex flex-col items-center gap-3 text-center max-w-sm w-full">
        <Loader2 size={28} className="animate-spin text-[#D9571A]" />
        <div className="text-sm font-semibold text-gray-900">সেশন যাচাই করা হচ্ছে...</div>
        <p className="text-xs text-gray-500">আপনার আগের লগইন অবস্থা পরীক্ষা করা হচ্ছে।</p>
      </div>
    </div>
  );
}

interface AuthShellProps {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}

function GoogleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

function AuthShell({ title, subtitle, children }: AuthShellProps) {
  const reduced = useReducedMotion();
  return (
    <div className="min-h-screen ambient-auth-bg flex flex-col justify-between p-4 sm:p-6">
      <div className="max-w-7xl w-full mx-auto flex items-center justify-between">
        <AppLink to="/" aria-label="SalesPilot AI Home">
          <BrandMark />
        </AppLink>
        <AppLink
          to="/"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-600 hover:text-[#D9571A] transition-colors"
        >
          <ArrowLeft size={16} />
          হোমপেজে ফিরুন
        </AppLink>
      </div>

      <motion.div
        initial={reduced ? false : { opacity: 0, y: 16, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: reduced ? 0 : 0.34, ease: MOTION_EASE }}
        className="w-full max-w-md mx-auto my-8"
      >
        <div className="bg-white rounded-2xl border border-gray-200/90 p-6 sm:p-8 shadow-sm">
          <h1 className="text-2xl font-bold text-gray-900 mb-1.5">{title}</h1>
          <p className="text-sm text-gray-600 mb-6">{subtitle}</p>
          {children}
        </div>

        <p className="mt-4 text-center text-xs text-gray-500">
          সুরক্ষিত ড্যাশবোর্ডে প্রবেশ করতে অনুগ্রহ করে লগইন অথবা রেজিস্ট্রেশন করুন।
        </p>
      </motion.div>

      <div className="text-center text-xs text-gray-400">
        © ২০২৬ SalesPilot AI · মাল্টি-টেন্যান্ট নিরাপদ আর্কিটেকচার
      </div>
    </div>
  );
}

function PasswordToggleIcon({ visible }: { visible: boolean }) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.span
        key={visible ? 'hide' : 'show'}
        initial={{ opacity: 0, scale: 0.75 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.75 }}
        transition={{ duration: 0.14 }}
        className="inline-flex"
      >
        {visible ? <EyeOff size={16} /> : <Eye size={16} />}
      </motion.span>
    </AnimatePresence>
  );
}

export function LoginPage() {
  const { navigate, signInWithGoogle, loginWithEmail, user, authReady } = useApp();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [loginSuccess, setLoginSuccess] = useState(false);
  const [signingInGoogle, setSigningInGoogle] = useState(false);
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    if (authReady && user && !loginSuccess) {
      const target = consumePendingReturnPath('/dashboard') as RoutePath;
      navigate(target);
    }
  }, [authReady, user, loginSuccess, navigate]);

  if (!authReady || (user && !loginSuccess)) {
    return <AuthSessionCheckingScreen />;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const nextErrors: { email?: string; password?: string } = {};
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      nextErrors.email = 'সঠিক ইমেইল ঠিকানা লিখুন।';
    }
    if (password.length < 6) {
      nextErrors.password = 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।';
    }
    setErrors(nextErrors);
    setAuthError(null);
    if (Object.keys(nextErrors).length > 0) return;

    setSubmitting(true);
    const result = await loginWithEmail(email, password, rememberMe);
    setSubmitting(false);
    if (result.ok) {
      setLoginSuccess(true);
      const target = consumePendingReturnPath('/dashboard') as RoutePath;
      window.setTimeout(() => navigate(target), 220);
    } else {
      setAuthError(result.error || 'লগইন সম্পন্ন হয়নি।');
    }
  };

  return (
    <AuthShell
      title="অ্যাকাউন্টে লগইন করুন"
      subtitle="লগইন করলে আপনার নিজের আলাদা ড্যাশবোর্ড ও ডেটা দেখতে পারবেন।"
    >
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <div>
          <label htmlFor="login-email" className="block text-sm font-medium text-gray-700 mb-1.5">
            ইমেইল ঠিকানা
          </label>
          <input
            id="login-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@business.com"
            className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-50/50 text-sm focus:bg-white focus:border-[#D9571A] outline-none"
          />
          <AnimatePresence>
            {errors.email && (
              <motion.p
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.18 }}
                className="mt-1 text-xs text-rose-600 flex items-center gap-1"
              >
                <AlertCircle size={13} /> {errors.email}
              </motion.p>
            )}
          </AnimatePresence>
        </div>

        <div>
          <label htmlFor="login-password" className="block text-sm font-medium text-gray-700 mb-1.5">
            পাসওয়ার্ড
          </label>
          <div className="relative">
            <input
              id="login-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full px-3.5 py-2.5 pr-10 rounded-xl border border-gray-200 bg-gray-50/50 text-sm focus:bg-white focus:border-[#D9571A] outline-none"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? 'পাসওয়ার্ড লুকান' : 'পাসওয়ার্ড দেখুন'}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
            >
              <PasswordToggleIcon visible={showPassword} />
            </button>
          </div>
          <AnimatePresence>
            {errors.password && (
              <motion.p
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.18 }}
                className="mt-1 text-xs text-rose-600 flex items-center gap-1"
              >
                <AlertCircle size={13} /> {errors.password}
              </motion.p>
            )}
          </AnimatePresence>
        </div>

        <div className="flex items-center justify-between text-sm">
          <label className="inline-flex items-center gap-2 text-gray-600 cursor-pointer">
            <input
              type="checkbox"
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
              className="rounded border-gray-300 text-[#D9571A] focus:ring-[#D9571A]"
            />
            <span>আমাকে মনে রাখুন</span>
          </label>
          <AppLink
            to="/forgot-password"
            className="font-medium text-[#D9571A] hover:underline"
          >
            পাসওয়ার্ড ভুলে গেছেন?
          </AppLink>
        </div>

        <AnimatePresence>
          {authError && (
            <motion.div
              initial={{ opacity: 0, y: -6, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.2, ease: MOTION_EASE }}
              className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2 leading-relaxed"
            >
              <AlertCircle size={15} className="shrink-0 mt-0.5" />
              <span>{authError}</span>
            </motion.div>
          )}
        </AnimatePresence>

        <button
          type="submit"
          disabled={submitting || signingInGoogle || loginSuccess}
          className={`w-full py-3 rounded-xl text-white font-semibold text-sm transition-colors inline-flex items-center justify-center gap-2 disabled:opacity-75 ${
            loginSuccess
              ? 'bg-emerald-600'
              : 'bg-[#D9571A] hover:bg-[#B8420E]'
          }`}
        >
          {loginSuccess ? (
            <>
              <CheckCircle2 size={16} />
              লগইন সফল হয়েছে!
            </>
          ) : (
            <>
              {submitting && <Loader2 size={16} className="animate-spin" />}
              {submitting ? 'লগইন হচ্ছে...' : 'লগইন করুন'}
            </>
          )}
        </button>

        <div className="relative py-1">
          <div className="border-t border-gray-200" />
          <span className="absolute left-1/2 -translate-x-1/2 -top-1.5 bg-white px-2 text-xs text-gray-400">
            অথবা
          </span>
        </div>

        <button
          type="button"
          disabled={signingInGoogle || submitting}
          onClick={async () => {
            setSigningInGoogle(true);
            setAuthError(null);
            const ok = await signInWithGoogle(rememberMe);
            setSigningInGoogle(false);
            if (ok) {
              const target = consumePendingReturnPath('/dashboard') as RoutePath;
              navigate(target);
            }
          }}
          className="w-full py-2.5 px-4 rounded-xl border border-gray-200 hover:bg-gray-50 text-sm font-semibold text-gray-800 inline-flex items-center justify-center gap-2.5 transition-colors disabled:opacity-60"
        >
          <GoogleIcon />
          {signingInGoogle ? 'লগইন হচ্ছে...' : 'Google দিয়ে লগইন করুন'}
        </button>

        <p className="text-center text-sm text-gray-600 pt-2">
          অ্যাকাউন্ট নেই?{' '}
          <AppLink
            to="/register"
            className="font-semibold text-[#D9571A] hover:underline"
          >
            নতুন অ্যাকাউন্ট খুলুন
          </AppLink>
        </p>
      </form>
    </AuthShell>
  );
}

export function RegisterPage() {
  const { navigate, registerWithEmail, signInWithGoogle, user, authReady } = useApp();
  const [form, setForm] = useState({
    fullName: '',
    businessName: '',
    email: '',
    phone: '',
    password: '',
    confirmPassword: '',
  });
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [regSuccess, setRegSuccess] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [authError, setAuthError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [signingInGoogle, setSigningInGoogle] = useState(false);
  const [sysStatus, setSysStatus] = useState<PublicSystemStatus | null>(null);

  useEffect(() => {
    if (authReady && user && !regSuccess) {
      const target = consumePendingReturnPath('/dashboard') as RoutePath;
      navigate(target);
    }
  }, [authReady, user, regSuccess, navigate]);

  useEffect(() => {
    let active = true;
    fetchPublicSystemStatus()
      .then((s) => {
        if (active) setSysStatus(s);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (!authReady || (user && !regSuccess)) {
    return <AuthSessionCheckingScreen />;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!form.fullName.trim()) next.fullName = 'পূর্ণ নাম লিখুন।';
    if (!form.businessName.trim()) next.businessName = 'আপনার ব্যবসার নাম লিখুন।';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) next.email = 'সঠিক ইমেইল ঠিকানা লিখুন।';
    const cleanedPhone = form.phone.replace(/[-\s]/g, '');
    if (!cleanedPhone) {
      next.phone = 'মোবাইল নম্বর লিখুন।';
    } else if (!/^01\d{9}$/.test(cleanedPhone)) {
      next.phone = '১১ ডিজিটের বাংলাদেশি মোবাইল নম্বর দিন (যেমন: 017XXXXXXXX)।';
    }
    if (form.password.length < 8) next.password = 'পাসওয়ার্ড কমপক্ষে ৮ অক্ষরের হতে হবে।';
    if (form.confirmPassword !== form.password) {
      next.confirmPassword = 'পাসওয়ার্ড দুটি মিলছে না।';
    }
    setErrors(next);
    setAuthError(null);
    if (Object.keys(next).length > 0) return;

    setSubmitting(true);
    const result = await registerWithEmail({
      fullName: form.fullName,
      businessName: form.businessName,
      email: form.email,
      phone: cleanedPhone,
      password: form.password,
    });
    setSubmitting(false);

    if (result.ok) {
      setRegSuccess(true);
      const target = consumePendingReturnPath('/dashboard') as RoutePath;
      window.setTimeout(() => navigate(target), 240);
    } else {
      setAuthError(result.error || 'অ্যাকাউন্ট তৈরি করা যায়নি।');
    }
  };

  return (
    <AuthShell
      title="ফ্রি অ্যাকাউন্ট খুলুন"
      subtitle="প্রতিটি ইউজার পাবেন সম্পূর্ণ ফ্রেশ ও আলাদা ড্যাশবোর্ড এবং ৫০ টাকা ওয়েলকাম ব্যালেন্স।"
    >
      <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
        {sysStatus && (sysStatus.maintenanceMode || !sysStatus.registrationsOpen) && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2">
            <Info size={14} className="shrink-0 mt-0.5 text-amber-600" />
            <span>
              {sysStatus.maintenanceMode
                ? sysStatus.maintenanceMessageBn || 'সিস্টেমে সাময়িক রক্ষণাবেক্ষণ কাজ চলছে।'
                : 'নতুন রেজিস্ট্রেশন সাময়িকভাবে স্থগিত রাখা হয়েছে। অনুগ্রহ করে পরে আবার চেষ্টা করুন।'}
            </span>
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label htmlFor="reg-name" className="block text-sm font-medium text-gray-700 mb-1">
              পূর্ণ নাম
            </label>
            <input
              id="reg-name"
              type="text"
              autoComplete="name"
              value={form.fullName}
              onChange={(e) => setForm({ ...form, fullName: e.target.value })}
              placeholder="হাসানুর রহমান"
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-50/50 text-sm focus:bg-white focus:border-[#D9571A] outline-none"
            />
            {errors.fullName && <p className="mt-1 text-xs text-rose-600">{errors.fullName}</p>}
          </div>
          <div>
            <label htmlFor="reg-business" className="block text-sm font-medium text-gray-700 mb-1">
              ব্যবসার নাম
            </label>
            <input
              id="reg-business"
              type="text"
              value={form.businessName}
              onChange={(e) => setForm({ ...form, businessName: e.target.value })}
              placeholder="আমার স্টোর"
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-50/50 text-sm focus:bg-white focus:border-[#D9571A] outline-none"
            />
            {errors.businessName && (
              <p className="mt-1 text-xs text-rose-600">{errors.businessName}</p>
            )}
          </div>
        </div>

        <div>
          <label htmlFor="reg-email" className="block text-sm font-medium text-gray-700 mb-1">
            ইমেইল ঠিকানা
          </label>
          <input
            id="reg-email"
            type="email"
            autoComplete="email"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
            placeholder="owner@business.com"
            className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-50/50 text-sm focus:bg-white focus:border-[#D9571A] outline-none"
          />
          {errors.email && <p className="mt-1 text-xs text-rose-600">{errors.email}</p>}
        </div>

        <div>
          <label htmlFor="reg-phone" className="block text-sm font-medium text-gray-700 mb-1">
            মোবাইল নম্বর
          </label>
          <input
            id="reg-phone"
            type="tel"
            autoComplete="tel"
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
            placeholder="01711-000000"
            className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-50/50 text-sm tabular-nums focus:bg-white focus:border-[#D9571A] outline-none"
          />
          {errors.phone && <p className="mt-1 text-xs text-rose-600">{errors.phone}</p>}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label htmlFor="reg-password" className="block text-sm font-medium text-gray-700 mb-1">
              পাসওয়ার্ড
            </label>
            <div className="relative">
              <input
                id="reg-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                placeholder="কমপক্ষে ৮ অক্ষর"
                className="w-full px-3.5 py-2.5 pr-10 rounded-xl border border-gray-200 bg-gray-50/50 text-sm focus:bg-white focus:border-[#D9571A] outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'পাসওয়ার্ড লুকান' : 'পাসওয়ার্ড দেখুন'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
              >
                <PasswordToggleIcon visible={showPassword} />
              </button>
            </div>
            {errors.password && <p className="mt-1 text-xs text-rose-600">{errors.password}</p>}
          </div>
          <div>
            <label htmlFor="reg-confirm" className="block text-sm font-medium text-gray-700 mb-1">
              পাসওয়ার্ড নিশ্চিত করুন
            </label>
            <div className="relative">
              <input
                id="reg-confirm"
                type={showConfirmPassword ? 'text' : 'password'}
                autoComplete="new-password"
                value={form.confirmPassword}
                onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })}
                placeholder="পুনরায় লিখুন"
                className="w-full px-3.5 py-2.5 pr-10 rounded-xl border border-gray-200 bg-gray-50/50 text-sm focus:bg-white focus:border-[#D9571A] outline-none"
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword((v) => !v)}
                aria-label={showConfirmPassword ? 'পাসওয়ার্ড লুকান' : 'পাসওয়ার্ড দেখুন'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
              >
                <PasswordToggleIcon visible={showConfirmPassword} />
              </button>
            </div>
            {errors.confirmPassword && (
              <p className="mt-1 text-xs text-rose-600">{errors.confirmPassword}</p>
            )}
          </div>
        </div>

        <AnimatePresence>
          {authError && (
            <motion.div
              initial={{ opacity: 0, y: -6, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.2, ease: MOTION_EASE }}
              className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2 leading-relaxed"
            >
              <AlertCircle size={15} className="shrink-0 mt-0.5" />
              <span>{authError}</span>
            </motion.div>
          )}
        </AnimatePresence>

        <button
          type="submit"
          disabled={submitting || signingInGoogle || regSuccess}
          className={`w-full py-3 rounded-xl text-white font-semibold text-sm transition-colors mt-1 inline-flex items-center justify-center gap-2 disabled:opacity-75 ${
            regSuccess
              ? 'bg-emerald-600'
              : 'bg-[#D9571A] hover:bg-[#B8420E]'
          }`}
        >
          {regSuccess ? (
            <>
              <CheckCircle2 size={16} />
              অ্যাকাউন্ট তৈরি হয়েছে!
            </>
          ) : (
            <>
              {submitting && <Loader2 size={16} className="animate-spin" />}
              {submitting ? 'অ্যাকাউন্ট তৈরি হচ্ছে...' : 'অ্যাকাউন্ট তৈরি করুন'}
            </>
          )}
        </button>

        <div className="relative py-1">
          <div className="border-t border-gray-200" />
          <span className="absolute left-1/2 -translate-x-1/2 -top-1.5 bg-white px-2 text-xs text-gray-400">
            অথবা
          </span>
        </div>

        <button
          type="button"
          disabled={signingInGoogle || submitting}
          onClick={async () => {
            setSigningInGoogle(true);
            setAuthError(null);
            const ok = await signInWithGoogle(true);
            setSigningInGoogle(false);
            if (ok) {
              const target = consumePendingReturnPath('/dashboard') as RoutePath;
              navigate(target);
            }
          }}
          className="w-full py-2.5 px-4 rounded-xl border border-gray-200 hover:bg-gray-50 text-sm font-semibold text-gray-800 inline-flex items-center justify-center gap-2.5 transition-colors disabled:opacity-60"
        >
          <GoogleIcon />
          {signingInGoogle ? 'সাইন আপ হচ্ছে...' : 'Google দিয়ে দ্রুত শুরু করুন'}
        </button>

        <p className="text-center text-sm text-gray-600 pt-2">
          ইতিমধ্যে অ্যাকাউন্ট আছে?{' '}
          <AppLink
            to="/login"
            className="font-semibold text-[#D9571A] hover:underline"
          >
            লগইন করুন
          </AppLink>
        </p>
      </form>
    </AuthShell>
  );
}

export function ForgotPasswordPage() {
  const { sendResetPassword } = useApp();
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError('সঠিক ইমেইল ঠিকানা লিখুন।');
      setNotice('');
      return;
    }
    setError('');
    setNotice('');
    setSubmitting(true);
    const result = await sendResetPassword(email);
    setSubmitting(false);
    if (result.ok) {
      setNotice(
        'পাসওয়ার্ড রিসেট লিংক আপনার ইমেইলে পাঠানো হয়েছে। অনুগ্রহ করে ইনবক্স অথবা স্প্যাম ফোল্ডার চেক করুন।'
      );
    } else {
      setError(result.error || 'রিসেট লিংক পাঠানো যায়নি।');
    }
  };

  return (
    <AuthShell
      title="পাসওয়ার্ড রিসেট করুন"
      subtitle="আপনার নিবন্ধিত ইমেইল ঠিকানা লিখুন—আমরা রিসেট লিংক পাঠিয়ে দেব।"
    >
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <div>
          <label htmlFor="reset-email" className="block text-sm font-medium text-gray-700 mb-1.5">
            ইমেইল ঠিকানা
          </label>
          <input
            id="reset-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="owner@business.com"
            className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-50/50 text-sm focus:bg-white focus:border-[#D9571A] outline-none"
          />
          <AnimatePresence>
            {error && (
              <motion.p
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.18 }}
                className="mt-1 text-xs text-rose-600 flex items-center gap-1"
              >
                <AlertCircle size={13} /> {error}
              </motion.p>
            )}
          </AnimatePresence>
        </div>

        <AnimatePresence>
          {notice && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.2, ease: MOTION_EASE }}
              className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2 leading-relaxed"
            >
              <CheckCircle2 size={15} className="shrink-0 mt-0.5" />
              <span>{notice}</span>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-800 flex items-start gap-2 leading-relaxed">
          <Info size={15} className="shrink-0 mt-0.5" />
          <span>Google দিয়ে খোলা অ্যাকাউন্টের পাসওয়ার্ড Google অ্যাকাউন্ট সেটিংস থেকে পরিবর্তন করতে হয়।</span>
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="w-full py-3 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] disabled:opacity-60 text-white font-semibold text-sm transition-colors inline-flex items-center justify-center gap-2"
        >
          {submitting && <Loader2 size={16} className="animate-spin" />}
          {submitting ? 'পাঠানো হচ্ছে...' : 'রিসেট লিংক পাঠান'}
        </button>

        <p className="text-center text-sm text-gray-600 pt-1">
          <AppLink
            to="/login"
            className="font-semibold text-[#D9571A] hover:underline"
          >
            লগইন পেজে ফিরে যান
          </AppLink>
        </p>
      </form>
    </AuthShell>
  );
}
