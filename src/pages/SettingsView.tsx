import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Info,
  Loader2,
  Lock,
  Save,
  Truck,
} from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { ToggleSwitch } from '../components/ToggleSwitch';
import { AppLink } from '../components/AppLink';
import { useApp } from '../context/AppContext';
import { useAuth } from '../hooks/useAuth';
import { changeUserPassword, mapFirebaseAuthError } from '../services/authService';
import { MOTION_EASE, StaggerContainer, StaggerItem } from '../components/motion/MotionPrimitives';

export function SettingsView() {
  const { currentUser, userProfile } = useAuth();
  const {
    tenant,
    setTenant,
    generalSettings,
    isCloudSynced,
    persistProfile,
    showToast,
  } = useApp();

  const [ownerName, setOwnerName] = useState(userProfile?.fullName || tenant.ownerName);
  const [businessName, setBusinessName] = useState(
    userProfile?.businessName || tenant.businessName
  );
  const [phone, setPhone] = useState(userProfile?.phone || tenant.phone);
  const [businessDescription, setBusinessDescription] = useState(
    generalSettings?.businessDescription || ''
  );
  const [address, setAddress] = useState(generalSettings?.address || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [savedProfile, setSavedProfile] = useState(false);

  const registeredEmail = currentUser?.email || userProfile?.email || tenant.email;
  const isPasswordProvider = Boolean(
    currentUser?.providerData?.some((p) => p.providerId === 'password')
  );

  useEffect(() => {
    setOwnerName(userProfile?.fullName || tenant.ownerName);
    setBusinessName(userProfile?.businessName || tenant.businessName);
    setPhone(userProfile?.phone ?? tenant.phone);
  }, [
    userProfile?.fullName,
    userProfile?.businessName,
    userProfile?.phone,
    tenant.ownerName,
    tenant.businessName,
    tenant.phone,
  ]);

  useEffect(() => {
    setBusinessDescription(generalSettings?.businessDescription || '');
    setAddress(generalSettings?.address || '');
  }, [generalSettings?.businessDescription, generalSettings?.address]);

  const [pwForm, setPwForm] = useState({ current: '', next: '', confirm: '' });
  const [showPw, setShowPw] = useState({ current: false, next: false, confirm: false });
  const [pwError, setPwError] = useState('');
  const [pwNotice, setPwNotice] = useState('');
  const [updatingPw, setUpdatingPw] = useState(false);
  const [notifications, setNotifications] = useState({
    newOrder: true,
    lowCredit: true,
    humanTakeover: true,
    weeklyReport: false,
  });

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ownerName.trim() || !businessName.trim()) {
      showToast('ব্যবসা ও মালিকের নাম ফাঁকা রাখা যাবে না।', 'warning');
      return;
    }
    const cleanedPhone = phone.replace(/[-\s]/g, '');
    if (cleanedPhone && !/^01\d{9}$/.test(cleanedPhone)) {
      showToast('১১ ডিজিটের সঠিক বাংলাদেশি মোবাইল নম্বর লিখুন (যেমন: 017XXXXXXXX)।', 'warning');
      return;
    }

    setSavingProfile(true);
    const patch = {
      ownerName: ownerName.trim(),
      businessName: businessName.trim(),
      phone: cleanedPhone,
      email: registeredEmail,
      businessDescription: businessDescription.trim(),
      address: address.trim(),
    };
    const ok = await persistProfile(patch);
    setSavingProfile(false);

    if (ok) {
      setTenant((prev) => ({
        ...prev,
        ownerName: patch.ownerName,
        businessName: patch.businessName,
        phone: patch.phone,
      }));
      setSavedProfile(true);
      window.setTimeout(() => setSavedProfile(false), 1800);
      showToast(
        isCloudSynced
          ? 'প্রোফাইল তথ্য Firestore-এ নিরাপদে সংরক্ষিত হয়েছে।'
          : 'প্রোফাইল তথ্য সংরক্ষিত হয়েছে। ইমেইল যাচাই হলে ক্লাউডে সিঙ্ক হবে।'
      );
    }
  };

  const handlePasswordUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isPasswordProvider) {
      setPwError('');
      setPwNotice(
        'আপনি Google দিয়ে লগইন করেছেন। পাসওয়ার্ড পরিবর্তন করতে আপনার Google অ্যাকাউন্ট সেটিংস ব্যবহার করুন।'
      );
      return;
    }
    if (!pwForm.current) {
      setPwError('বর্তমান পাসওয়ার্ড লিখুন।');
      setPwNotice('');
      return;
    }
    if (pwForm.next.length < 8) {
      setPwError('নতুন পাসওয়ার্ড কমপক্ষে ৮ অক্ষরের হতে হবে।');
      setPwNotice('');
      return;
    }
    if (pwForm.next !== pwForm.confirm) {
      setPwError('নতুন পাসওয়ার্ড দুটি মিলছে না।');
      setPwNotice('');
      return;
    }
    setPwError('');
    setPwNotice('');
    setUpdatingPw(true);
    try {
      await changeUserPassword(pwForm.current, pwForm.next);
      setPwNotice('আপনার পাসওয়ার্ড সফলভাবে আপডেট হয়েছে।');
      setPwForm({ current: '', next: '', confirm: '' });
    } catch (error) {
      setPwError(mapFirebaseAuthError(error));
    } finally {
      setUpdatingPw(false);
    }
  };

  return (
    <StaggerContainer className="space-y-5 max-w-4xl">
      <StaggerItem>
        <h1 className="text-2xl font-bold text-gray-900">সেটিংস</h1>
        <p className="text-sm text-gray-500 mt-0.5">
          আপনার ব্যবসার প্রোফাইল, নিরাপত্তা ও নোটিফিকেশন পছন্দসমূহ।
        </p>
      </StaggerItem>

      {/* Steadfast Courier Settings Quick Link */}
      <StaggerItem>
        <AppLink
          to="/dashboard/settings/courier"
          className="flex items-center justify-between gap-4 bg-white rounded-2xl border border-gray-200/90 hover:border-[#D9571A]/50 p-4 sm:p-5 transition-colors card-lift group"
        >
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-[#FDF2EB] text-[#D9571A] flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105">
              <Truck size={20} />
            </div>
            <div>
              <div className="text-sm font-bold text-gray-900">কুরিয়ার সেটিংস (Steadfast Courier)</div>
              <div className="text-xs text-gray-500 mt-0.5">
                API Key, Secret Key ও ডিফল্ট পিকআপ ঠিকানা নিরাপদে সংরক্ষণ করুন।
              </div>
            </div>
          </div>
          <ArrowRight size={18} className="text-gray-400 shrink-0 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-[#D9571A]" />
        </AppLink>
      </StaggerItem>

      {/* Business & Personal Profile */}
      <StaggerItem>
        <form
          onSubmit={handleSaveProfile}
          className="bg-white rounded-2xl border border-gray-200/90 p-5 sm:p-6 space-y-4"
        >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-3">
          <h2 className="text-base font-bold text-gray-900">ব্যবসা ও ব্যক্তিগত তথ্য</h2>
          <span className="text-[11px] font-mono text-gray-400">
            tenantId: {tenant.tenantId}
          </span>
        </div>

        {/* Read-only protected account metadata */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-gray-50 border border-gray-100">
            <div className="text-gray-500">রোল</div>
            <div className="font-semibold text-gray-900 mt-0.5 inline-flex items-center gap-1">
              <Lock size={12} className="text-gray-400" />
              {userProfile?.role === 'owner' ? 'মালিক (Owner)' : 'মালিক'}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-gray-50 border border-gray-100">
            <div className="text-gray-500">সাবস্ক্রিপশন প্ল্যান</div>
            <div className="font-semibold text-gray-900 mt-0.5 uppercase">{tenant.planId}</div>
          </div>
          <div className="p-3 rounded-xl bg-gray-50 border border-gray-100">
            <div className="text-gray-500">উপলব্ধ ক্রেডিট</div>
            <div className="font-semibold text-[#D9571A] mt-0.5 tabular-nums">
              {tenant.availableCredits}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-gray-50 border border-gray-100">
            <div className="text-gray-500">অ্যাকাউন্ট স্ট্যাটাস</div>
            <div className="font-semibold text-emerald-700 mt-0.5">
              {isCloudSynced ? 'সক্রিয় ও সিঙ্কড' : 'ইমেইল যাচাই বাকি'}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">ব্যবসার নাম</label>
            <input
              type="text"
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              maxLength={160}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">মালিকের নাম</label>
            <input
              type="text"
              value={ownerName}
              onChange={(e) => setOwnerName(e.target.value)}
              maxLength={120}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">মোবাইল নম্বর</label>
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="017XXXXXXXX"
              maxLength={32}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              নিবন্ধিত ইমেইল (পরিবর্তনযোগ্য নয়)
            </label>
            <input
              type="email"
              value={registeredEmail}
              readOnly
              disabled
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-100 text-gray-600 text-sm cursor-not-allowed"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-sm font-medium text-gray-700 mb-1">
              ব্যবসার ঠিকানা (ঐচ্ছিক)
            </label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="যেমন: মিরপুর ১০, ঢাকা"
              maxLength={300}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-sm font-medium text-gray-700 mb-1">
              ব্যবসার সংক্ষিপ্ত বিবরণ (ঐচ্ছিক)
            </label>
            <textarea
              value={businessDescription}
              onChange={(e) => setBusinessDescription(e.target.value)}
              placeholder="আপনার দোকান ও পণ্য সম্পর্কে সংক্ষেপে লিখুন..."
              maxLength={600}
              rows={2}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A] resize-none"
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="submit"
            disabled={savingProfile}
            className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-xl disabled:opacity-60 text-white text-sm font-semibold transition-colors ${
              savedProfile
                ? 'bg-emerald-600'
                : 'bg-[#D9571A] hover:bg-[#B8420E]'
            }`}
          >
            {savingProfile ? (
              <Loader2 size={16} className="animate-spin" />
            ) : savedProfile ? (
              <CheckCircle2 size={16} />
            ) : (
              <Save size={16} />
            )}
            {savingProfile
              ? 'সংরক্ষণ হচ্ছে...'
              : savedProfile
              ? 'সংরক্ষিত হয়েছে!'
              : 'পরিবর্তন সংরক্ষণ করুন'}
          </button>
          <span className="text-xs text-gray-500">
            রোল, টেন্যান্ট ID, প্ল্যান ও ক্রেডিট ফিল্ড নিরাপত্তার জন্য সুরক্ষিত।
          </span>
        </div>
        </form>
      </StaggerItem>

      {/* Password Change with Real Firebase Auth */}
      <StaggerItem>
        <form
          onSubmit={handlePasswordUpdate}
          className="bg-white rounded-2xl border border-gray-200/90 p-5 sm:p-6 space-y-4"
        >
        <h2 className="text-base font-bold text-gray-900 border-b border-gray-100 pb-3">
          পাসওয়ার্ড পরিবর্তন
        </h2>
        {!isPasswordProvider ? (
          <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-800 flex items-start gap-2">
            <Info size={14} className="shrink-0 mt-0.5" />
            <span>
              আপনি Google দিয়ে লগইন করেছেন। পাসওয়ার্ড পরিবর্তন করতে আপনার Google অ্যাকাউন্ট সেটিংস
              ব্যবহার করুন।
            </span>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              {(
                [
                  {
                    field: 'current' as const,
                    placeholder: 'বর্তমান পাসওয়ার্ড',
                    autoComplete: 'current-password',
                  },
                  {
                    field: 'next' as const,
                    placeholder: 'নতুন পাসওয়ার্ড (৮+ অক্ষর)',
                    autoComplete: 'new-password',
                  },
                  {
                    field: 'confirm' as const,
                    placeholder: 'নিশ্চিত করুন',
                    autoComplete: 'new-password',
                  },
                ]
              ).map((item) => (
                <div key={item.field} className="relative">
                  <input
                    type={showPw[item.field] ? 'text' : 'password'}
                    value={pwForm[item.field]}
                    onChange={(e) => setPwForm({ ...pwForm, [item.field]: e.target.value })}
                    placeholder={item.placeholder}
                    autoComplete={item.autoComplete}
                    className="w-full px-3.5 py-2.5 pr-10 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw((prev) => ({ ...prev, [item.field]: !prev[item.field] }))}
                    aria-label={showPw[item.field] ? 'পাসওয়ার্ড লুকান' : 'পাসওয়ার্ড দেখুন'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
                  >
                    {showPw[item.field] ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              ))}
            </div>
            <AnimatePresence>
              {pwError && (
                <motion.p
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.18, ease: MOTION_EASE }}
                  className="text-xs text-rose-600 flex items-center gap-1.5"
                >
                  <AlertCircle size={14} /> {pwError}
                </motion.p>
              )}
            </AnimatePresence>
            <AnimatePresence>
              {pwNotice && (
                <motion.div
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.2, ease: MOTION_EASE }}
                  className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2"
                >
                  <CheckCircle2 size={14} className="shrink-0 mt-0.5" />
                  <span>{pwNotice}</span>
                </motion.div>
              )}
            </AnimatePresence>
            <button
              type="submit"
              disabled={updatingPw}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border border-gray-200 hover:bg-gray-50 disabled:opacity-60 text-sm font-semibold text-gray-800 transition-colors"
            >
              {updatingPw && <Loader2 size={15} className="animate-spin" />}
              {updatingPw ? 'আপডেট হচ্ছে...' : 'পাসওয়ার্ড আপডেট করুন'}
            </button>
          </>
        )}
        </form>
      </StaggerItem>

      {/* Notification Preferences */}
      <StaggerItem className="bg-white rounded-2xl border border-gray-200/90 p-5 sm:p-6">
        <h2 className="text-base font-bold text-gray-900 border-b border-gray-100 pb-3 mb-2">
          নোটিফিকেশন পছন্দসমূহ
        </h2>
        <div className="divide-y divide-gray-100">
          {[
            {
              key: 'newOrder' as const,
              title: 'নতুন অর্ডার অ্যালার্ট',
              desc: 'AI নতুন অর্ডার সংগ্রহ করলে সাথে সাথে জানান।',
            },
            {
              key: 'lowCredit' as const,
              title: 'ক্রেডিট কমে যাওয়ার সতর্কতা',
              desc: 'ব্যালেন্স ৫০ টাকার নিচে নামলে রিমাইন্ডার দিন।',
            },
            {
              key: 'humanTakeover' as const,
              title: 'হিউম্যান টেকওভার অনুরোধ',
              desc: 'কাস্টমার সরাসরি কথা বলতে চাইলে নোটিফিকেশন দিন।',
            },
            {
              key: 'weeklyReport' as const,
              title: 'সাপ্তাহিক ইমেইল রিপোর্ট',
              desc: 'প্রতি সপ্তাহে অর্ডার ও সেলস সারাংশ পাঠান।',
            },
          ].map((item) => (
            <div key={item.key} className="py-3.5 flex items-center justify-between gap-4">
              <div>
                <div className="text-sm font-semibold text-gray-900">{item.title}</div>
                <div className="text-xs text-gray-500">{item.desc}</div>
              </div>
              <ToggleSwitch
                checked={notifications[item.key]}
                onChange={(val) => {
                  setNotifications((prev) => ({ ...prev, [item.key]: val }));
                  showToast('নোটিফিকেশন সেটিং আপডেট হয়েছে।');
                }}
                tone="orange"
                size="sm"
              />
            </div>
          ))}
        </div>
      </StaggerItem>
    </StaggerContainer>
  );
}
