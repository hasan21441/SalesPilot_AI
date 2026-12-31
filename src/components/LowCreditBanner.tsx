import React from 'react';
import { AlertTriangle, Coins, ShieldAlert } from 'lucide-react';
import { AppLink } from './AppLink';
import { useApp } from '../context/AppContext';

export function LowCreditBanner() {
  const { user, tenant, route, language } = useApp();

  // Only show for signed-in tenants outside the billing page when credits < 100
  if (!user || route === '/dashboard/billing') return null;

  const credits = Math.max(0, Math.floor(tenant.availableCredits || 0));
  if (credits >= 100) return null;

  const isZero = credits === 0;
  const isCritical = credits > 0 && credits < 25;

  const toneCls = isZero
    ? 'bg-rose-50 border-rose-200 text-rose-900'
    : isCritical
    ? 'bg-orange-50 border-orange-200 text-orange-950'
    : 'bg-amber-50 border-amber-200 text-amber-900';

  const iconCls = isZero
    ? 'text-rose-600'
    : isCritical
    ? 'text-[#D9571A]'
    : 'text-amber-600';

  const title = isZero
    ? language === 'bn'
      ? 'আপনার AI ক্রেডিট শেষ হয়ে গেছে!'
      : 'Your AI credits are exhausted!'
    : isCritical
    ? language === 'bn'
      ? 'জরুরি সতর্কতা: ক্রেডিট প্রায় শেষ!'
      : 'Critical: Very low credit balance!'
    : language === 'bn'
    ? 'সতর্কতা: আপনার ক্রেডিট কমে আসছে'
    : 'Low credit balance warning';

  const description = isZero
    ? language === 'bn'
      ? 'নতুন AI রিপ্লাই বন্ধ রয়েছে, তবে আপনি ম্যানুয়ালি কাস্টমারের সাথে চ্যাট চালিয়ে যেতে পারবেন। অটোমেশন চালু রাখতে ক্রেডিট কিনুন।'
      : 'AI auto-replies are paused, but manual human replies continue uninterrupted. Purchase credits to resume AI.'
    : language === 'bn'
    ? `বর্তমান ব্যালেন্স: ${credits.toLocaleString('en-US')} ক্রেডিট (আনুমানিক ${credits.toLocaleString('en-US')}টি AI রিপ্লাই বাকি)। নিরবচ্ছিন্ন সেবার জন্য রিচার্জ করুন।`
    : `Current balance: ${credits.toLocaleString('en-US')} credits (~${credits.toLocaleString('en-US')} AI replies remaining). Recharge soon to keep automation active.`;

  return (
    <div
      role="alert"
      className={`mb-5 p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${toneCls}`}
    >
      <div className="flex items-start gap-2.5 text-sm min-w-0">
        {isZero ? (
          <ShieldAlert size={19} className={`shrink-0 mt-0.5 ${iconCls}`} />
        ) : (
          <AlertTriangle size={19} className={`shrink-0 mt-0.5 ${iconCls}`} />
        )}
        <div className="min-w-0">
          <div className="font-semibold">{title}</div>
          <p className="text-xs opacity-90 mt-0.5 leading-relaxed">{description}</p>
        </div>
      </div>

      <AppLink
        to="/dashboard/billing"
        className={`inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-colors ${
          isZero
            ? 'bg-rose-600 hover:bg-rose-700 text-white'
            : 'bg-[#D9571A] hover:bg-[#B8420E] text-white'
        }`}
      >
        <Coins size={14} />
        {language === 'bn' ? 'ক্রেডিট কিনুন' : 'Buy Credits'}
      </AppLink>
    </div>
  );
}
