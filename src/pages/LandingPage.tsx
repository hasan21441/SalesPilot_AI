import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  Bot,
  BookOpen,
  Check,
  ChevronDown,
  Coins,
  Headphones,
  Layers,
  Languages,
  Menu,
  MessageSquareText,
  ShoppingBag,
  X,
} from 'lucide-react';
import { motion, useReducedMotion } from 'framer-motion';
import { BrandMark } from '../components/BrandMark';
import { AppLink } from '../components/AppLink';
import { ChannelGlyph } from '../components/ChannelGlyph';
import { platformFaqItems } from '../data/platformFaq';
import { useApp } from '../context/AppContext';
import {
  AnimatedCollapse,
  AnimatedModal,
  MOTION_EASE,
  ScrollReveal,
} from '../components/motion/MotionPrimitives';

interface PublicCreditPackage {
  packageId: string;
  label: string;
  labelBn: string;
  credits: number;
  priceBdt: number;
  descriptionBn: string;
  popular?: boolean;
}

const features = [
  {
    icon: MessageSquareText,
    title: 'AI Messenger Automation',
    desc: 'কাস্টমারের প্রতিটি মেসেজের উত্তর দিন স্বয়ংক্রিয়ভাবে—দিন-রাত ২৪ ঘণ্টা কোনো বিরতি ছাড়াই।',
  },
  {
    icon: Languages,
    title: 'বাংলা ও ইংরেজি সাপোর্ট',
    desc: 'প্রাকৃতিক বাংলা, বাংলিশ (Banglish) এবং ইংরেজিতে কাস্টমারের সাথে সাবলীল কথোপকথন।',
  },
  {
    icon: ShoppingBag,
    title: 'Automatic Order Collection',
    desc: 'চ্যাট থেকেই কাস্টমারের নাম, ফোন নম্বর, ঠিকানা ও পণ্যের পরিমাণ সংগ্রহ করে অর্ডার তৈরি করুন।',
  },
  {
    icon: BookOpen,
    title: 'Smart Product Knowledge',
    desc: 'আপনার পণ্যের দাম, স্টক, ডেলিভারি চার্জ ও রিটার্ন নীতি অনুযায়ী নির্ভুল উত্তর দেবে।',
  },
  {
    icon: Headphones,
    title: 'Human Takeover',
    desc: 'প্রয়োজন হলে এক ক্লিকেই AI থামিয়ে আপনি নিজেই সরাসরি কাস্টমারের সঙ্গে কথা বলুন।',
  },
  {
    icon: Layers,
    title: 'Multiple Facebook Pages',
    desc: 'একই ড্যাশবোর্ড থেকে একাধিক Facebook Page আলাদা প্রোডাক্ট ও নলেজসহ পরিচালনা করুন।',
  },
  {
    icon: Coins,
    title: 'Credit-Based Billing',
    desc: 'ব্যবহার অনুযায়ী ক্রেডিট খরচ। কোনো লুকানো চার্জ নেই—প্রয়োজনমতো রিচার্জ করুন।',
  },
  {
    icon: BarChart3,
    title: 'Real-Time Analytics',
    desc: 'দৈনিক মেসেজ, অর্ডার কনভার্সন এবং AI ব্যবহারের স্পষ্ট পরিসংখ্যান দেখুন এক নজরে।',
  },
];

const steps = [
  {
    num: '০১',
    title: 'অ্যাকাউন্ট তৈরি করুন',
    desc: 'আপনার নাম, ব্যবসার নাম ও মোবাইল নম্বর দিয়ে মাত্র ১ মিনিটে অ্যাকাউন্ট খুলুন।',
  },
  {
    num: '০২',
    title: 'Facebook Page কানেক্ট করুন',
    desc: 'আপনার বিজনেস পেজ যুক্ত করুন এবং ইনবক্স অটোমেশন চালু করতে প্রস্তুত হোন।',
  },
  {
    num: '০৩',
    title: 'পণ্যের তথ্য ও দাম যুক্ত করুন',
    desc: 'পণ্য, ডেলিভারি চার্জ, পেমেন্ট ও রিটার্ন নীতিমালা যুক্ত করে AI-কে প্রশিক্ষণ দিন।',
  },
  {
    num: '০৪',
    title: 'AI Sales Agent চালু করুন',
    desc: 'একটি সুইচ চালু করলেই আপনার ২৪/৭ ডিজিটাল সেলসম্যান কাস্টমার সামলাতে শুরু করবে।',
  },
];

export function LandingPage() {
  const reduced = useReducedMotion();
  const { user, authReady } = useApp();
  const isSignedIn = Boolean(authReady && user);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [legalModal, setLegalModal] = useState<'privacy' | 'terms' | null>(null);
  const [packages, setPackages] = useState<PublicCreditPackage[]>([]);
  const [packagesLoading, setPackagesLoading] = useState(true);

  useEffect(() => {
    let active = true;
    fetch('/api/billing/packages', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('load_failed'))))
      .then((data: { packages?: PublicCreditPackage[] }) => {
        if (!active) return;
        setPackages(Array.isArray(data.packages) ? data.packages : []);
      })
      .catch(() => {
        if (!active) return;
        setPackages([]);
      })
      .finally(() => {
        if (active) setPackagesLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const navItems = [
    { label: 'হোম', href: '#home' },
    { label: 'ফিচারসমূহ', href: '#features' },
    { label: 'কীভাবে কাজ করে', href: '#how-it-works' },
    { label: 'প্যাকেজ', href: '#pricing' },
    { label: 'FAQ', href: '#faq' },
  ];

  return (
    <div id="home" className="min-h-screen bg-[#F7F7F8] text-[#111827]">
      {/* Clean 3-Zone Top Header */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-gray-200/80">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-6">
          <AppLink
            to="/"
            className="whitespace-nowrap shrink-0"
            aria-label="SalesPilot AI Home"
          >
            <BrandMark />
          </AppLink>

          <nav className="hidden lg:flex items-center gap-7 text-[15px] font-medium text-gray-600">
            {navItems.map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="hover:text-[#D9571A] transition-colors whitespace-nowrap shrink-0"
              >
                {item.label}
              </a>
            ))}
          </nav>

          <div className="hidden sm:flex items-center gap-3 shrink-0">
            {isSignedIn ? (
              <AppLink
                to="/dashboard"
                className="px-4 py-2.5 text-sm font-semibold text-white bg-[#D9571A] hover:bg-[#B8420E] rounded-xl transition-colors whitespace-nowrap shrink-0 shadow-sm inline-flex items-center gap-1.5"
              >
                ড্যাশবোর্ডে যান
                <ArrowRight size={15} />
              </AppLink>
            ) : (
              <>
                <AppLink
                  to="/login"
                  className="px-4 py-2 text-sm font-semibold text-gray-700 hover:text-[#D9571A] transition-colors whitespace-nowrap shrink-0"
                >
                  লগইন
                </AppLink>
                <AppLink
                  to="/register"
                  className="px-4 py-2.5 text-sm font-semibold text-white bg-[#D9571A] hover:bg-[#B8420E] rounded-xl transition-colors whitespace-nowrap shrink-0 shadow-sm"
                >
                  বিনামূল্যে শুরু করুন
                </AppLink>
              </>
            )}
          </div>

          <button
            type="button"
            className="lg:hidden min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-gray-700 hover:bg-gray-100"
            onClick={() => setMobileMenuOpen((o) => !o)}
            aria-label="Toggle Menu"
          >
            {mobileMenuOpen ? <X size={22} /> : <Menu size={22} />}
          </button>
        </div>

        <AnimatedCollapse open={mobileMenuOpen} className="lg:hidden border-t border-gray-200 bg-white">
          <div className="px-4 py-4 space-y-2">
            {navItems.map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={() => setMobileMenuOpen(false)}
                className="block py-2.5 px-3 rounded-xl text-base font-medium text-gray-700 hover:bg-[#FFF5EE] hover:text-[#D9571A] transition-colors"
              >
                {item.label}
              </a>
            ))}
            <div className="pt-3 mt-2 border-t border-gray-100 grid grid-cols-2 gap-2.5">
              {isSignedIn ? (
                <AppLink
                  to="/dashboard"
                  onClick={() => setMobileMenuOpen(false)}
                  className="col-span-2 py-2.5 px-4 rounded-xl bg-[#D9571A] text-white text-sm font-semibold text-center"
                >
                  ড্যাশবোর্ডে যান
                </AppLink>
              ) : (
                <>
                  <AppLink
                    to="/login"
                    onClick={() => setMobileMenuOpen(false)}
                    className="py-2.5 px-4 rounded-xl border border-gray-200 text-sm font-semibold text-gray-800 text-center"
                  >
                    লগইন
                  </AppLink>
                  <AppLink
                    to="/register"
                    onClick={() => setMobileMenuOpen(false)}
                    className="py-2.5 px-4 rounded-xl bg-[#D9571A] text-white text-sm font-semibold text-center"
                  >
                    শুরু করুন
                  </AppLink>
                </>
              )}
            </div>
          </div>
        </AnimatedCollapse>
      </header>

      {/* Hero Section with Reference-Inspired Dashboard Preview Mockup */}
      <section className="ambient-hero-bg border-b border-gray-200/70">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 lg:py-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            <motion.div
              initial={reduced ? false : { opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: reduced ? 0 : 0.42, ease: MOTION_EASE }}
              className="lg:col-span-6 space-y-6"
            >
              <p className="text-sm font-semibold text-[#D9571A] tracking-wide">
                বাংলাদেশি F-commerce ও ই-কমার্স ব্যবসার জন্য
              </p>
              <h1
                className="font-bold text-gray-900 leading-[1.18] tracking-tight"
                style={{ fontSize: 'clamp(2.1rem, 4.2vw, 3.45rem)', textWrap: 'balance' }}
              >
                আপনার ফেসবুক পেজের জন্য ২৪/৭ AI সেলসম্যান!
              </h1>
              <p className="text-[17px] leading-relaxed text-gray-600 max-w-xl">
                কাস্টমারের প্রতিটি মেসেজের উত্তর দিন স্বয়ংক্রিয়ভাবে। পণ্যের তথ্য জানান, অর্ডার সংগ্রহ
                করুন এবং ব্যবসা পরিচালনা করুন একটি স্মার্ট AI Sales Agent দিয়ে।
              </p>

              <div className="flex flex-col sm:flex-row gap-3.5 pt-1">
                {isSignedIn ? (
                  <AppLink
                    to="/dashboard"
                    className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white font-semibold text-base transition-colors shadow-sm whitespace-nowrap group"
                  >
                    ড্যাশবোর্ডে যান
                    <ArrowRight size={18} className="transition-transform duration-200 group-hover:translate-x-0.5" />
                  </AppLink>
                ) : (
                  <>
                    <AppLink
                      to="/register"
                      className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white font-semibold text-base transition-colors shadow-sm whitespace-nowrap group"
                    >
                      ফ্রি অ্যাকাউন্ট খুলুন
                      <ArrowRight size={18} className="transition-transform duration-200 group-hover:translate-x-0.5" />
                    </AppLink>
                    <AppLink
                      to="/login"
                      className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-white border border-gray-200 hover:border-[#D9571A]/40 hover:bg-[#FFF5EE] text-gray-800 font-semibold text-base transition-colors whitespace-nowrap"
                    >
                      লগইন করুন
                    </AppLink>
                  </>
                )}
              </div>

              <div className="pt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-gray-500">
                <span>বাংলা · বাংলিশ · ইংরেজি</span>
                <span aria-hidden="true">·</span>
                <span>মাল্টি-টেন্যান্ট সুরক্ষা</span>
                <span aria-hidden="true">·</span>
                <span>স্বয়ংক্রিয় অর্ডার ও হ্যান্ডঅফ</span>
              </div>
            </motion.div>

            {/* Platform Workflow Showcase Card (Zero fabricated metrics or store names) */}
            <motion.div
              initial={reduced ? false : { opacity: 0, y: 20, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: reduced ? 0 : 0.46, delay: reduced ? 0 : 0.1, ease: MOTION_EASE }}
              className="lg:col-span-6"
            >
              <div className="rounded-3xl bg-[#F7F7F8] border border-gray-200 p-4 sm:p-5 shadow-sm card-lift">
                <div className="hero-orange-card rounded-2xl p-5 text-white relative overflow-hidden">
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -right-12 -top-12 w-56 h-56 rounded-full border border-white/15"
                  />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -right-4 top-6 w-40 h-40 rounded-full border border-white/10"
                  />
                  <div className="relative flex items-center justify-between gap-2 mb-4">
                    <div className="px-3.5 py-2 rounded-full border border-white/30 bg-white/10 text-sm font-semibold truncate">
                      আপনার সংযুক্ত Facebook Page
                    </div>
                    <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full border border-white/30 bg-white/15 text-xs font-semibold whitespace-nowrap shrink-0">
                      <span>২৪/৭ AI সেলসম্যান</span>
                    </div>
                  </div>

                  <div className="relative space-y-1.5 mb-5">
                    <div className="text-xs text-orange-100">স্বচ্ছ ক্রেডিট হিসাব ও রিয়েল-টাইম অটোমেশন</div>
                    <div className="text-2xl sm:text-[26px] font-bold font-display leading-snug">
                      ১ ডেলিভারড AI উত্তর = ১ ক্রেডিট
                    </div>
                  </div>

                  <div className="relative grid grid-cols-3 rounded-xl border border-white/25 bg-white/10 divide-x divide-white/20 text-center py-3">
                    <div className="px-2">
                      <div className="text-sm font-bold">ক্যাটালগ যাচাই</div>
                      <div className="text-[11px] text-orange-100 mt-0.5">সঠিক দাম ও স্টক</div>
                    </div>
                    <div className="px-2">
                      <div className="text-sm font-bold">অর্ডার তৈরি</div>
                      <div className="text-[11px] text-orange-100 mt-0.5">কনফার্মেশনের পর</div>
                    </div>
                    <div className="px-2">
                      <div className="text-sm font-bold">হ্যান্ডঅফ</div>
                      <div className="text-[11px] text-orange-100 mt-0.5">৩০ মি: হিউম্যান মোড</div>
                    </div>
                  </div>
                </div>

                {/* Authentic Sales Agent Workflow Sample */}
                <div className="mt-4 bg-white rounded-2xl border border-gray-200/80 p-4 space-y-3">
                  <div className="flex items-center justify-between text-xs text-gray-500 pb-2 border-b border-gray-100">
                    <div className="flex items-center gap-2">
                      <ChannelGlyph channel="facebook" size="xs" />
                      <span className="font-semibold text-gray-800">Facebook Messenger কাস্টমার ইনবক্স</span>
                    </div>
                    <span className="text-[#059669] font-medium">টুল-চালিত AI উত্তর</span>
                  </div>
                  <div className="space-y-2.5 text-sm">
                    <motion.div
                      initial={reduced ? false : { opacity: 0, x: -8 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ duration: reduced ? 0 : 0.3, delay: reduced ? 0 : 0.28, ease: MOTION_EASE }}
                      className="flex justify-start"
                    >
                      <div className="bg-gray-100 text-gray-800 px-3.5 py-2 rounded-2xl rounded-tl-sm max-w-[88%]">
                        আপনাদের পণ্যের দাম ও ডেলিভারি চার্জ কত?
                      </div>
                    </motion.div>
                    <motion.div
                      initial={reduced ? false : { opacity: 0, x: 8 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ duration: reduced ? 0 : 0.32, delay: reduced ? 0 : 0.42, ease: MOTION_EASE }}
                      className="flex justify-end"
                    >
                      <div className="bg-[#FFF5EE] border border-[#FBCBB0] text-gray-900 px-3.5 py-2 rounded-2xl rounded-tr-sm max-w-[88%]">
                        AI আপনার পণ্যের ক্যাটালগ থেকে আসল দাম, স্টক ও এলাকাভিত্তিক ডেলিভারি চার্জ দেখে নির্ভুল উত্তর দেয় এবং অর্ডার কনফার্ম করে।
                      </div>
                    </motion.div>
                  </div>
                  <div className="pt-2 border-t border-gray-100 flex items-center justify-between text-xs text-gray-500">
                    <span>অতিরিক্ত বা ব্যর্থ উত্তরে কোনো ক্রেডিট কাটে না</span>
                    <span className="font-semibold text-[#D9571A]">সার্ভার-ভেরিফাইড অর্ডার</span>
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        </div>
      </section>

      {/* Features Section */}
      <section id="features" className="py-16 lg:py-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <ScrollReveal className="max-w-2xl mb-12">
            <p className="text-sm font-semibold text-[#D9571A] mb-2">মূল ফিচারসমূহ</p>
            <h2
              className="text-3xl sm:text-4xl font-bold text-gray-900 tracking-tight"
              style={{ textWrap: 'balance' }}
            >
              মেসেঞ্জার সেলস থেকে অর্ডার ম্যানেজমেন্ট—সব এক ড্যাশবোর্ডে
            </h2>
          </ScrollReveal>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {features.map((feat, idx) => {
              const Icon = feat.icon;
              return (
                <ScrollReveal key={feat.title} delay={Math.min(idx * 0.045, 0.28)} y={14}>
                  <div className="h-full bg-white rounded-2xl border border-gray-200/90 p-6 hover:border-[#FBCBB0] card-lift flex flex-col group">
                    <div className="w-11 h-11 rounded-xl bg-[#FFF5EE] text-[#D9571A] flex items-center justify-center mb-4 transition-transform duration-200 group-hover:scale-105">
                      <Icon size={21} />
                    </div>
                    <h3 className="text-[17px] font-bold text-gray-900 mb-2 font-display">
                      {feat.title}
                    </h3>
                    <p className="text-sm leading-relaxed text-gray-600">{feat.desc}</p>
                  </div>
                </ScrollReveal>
              );
            })}
          </div>
        </div>
      </section>

      {/* How It Works Section */}
      <section id="how-it-works" className="py-16 lg:py-20 bg-white border-y border-gray-200/70">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <ScrollReveal className="max-w-2xl mb-12">
            <p className="text-sm font-semibold text-[#D9571A] mb-2">কীভাবে কাজ করে</p>
            <h2 className="text-3xl sm:text-4xl font-bold text-gray-900 tracking-tight">
              মাত্র ৪টি সহজ ধাপে চালু করুন SalesPilot AI
            </h2>
          </ScrollReveal>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {steps.map((step, idx) => (
              <ScrollReveal key={step.num} delay={idx * 0.06} y={14}>
                <div className="h-full relative p-6 rounded-2xl bg-[#F7F7F8] border border-gray-200/80 card-lift">
                  <div className="text-2xl font-bold text-[#D9571A] tabular-nums mb-3 font-display">
                    {step.num}
                  </div>
                  <h3 className="text-lg font-bold text-gray-900 mb-2">{step.title}</h3>
                  <p className="text-sm leading-relaxed text-gray-600">{step.desc}</p>
                </div>
              </ScrollReveal>
            ))}
          </div>
        </div>
      </section>

      {/* Pricing Section (Live Server Credit Packages) */}
      <section id="pricing" className="py-16 lg:py-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <ScrollReveal className="max-w-2xl mb-12">
            <p className="text-sm font-semibold text-[#D9571A] mb-2">ক্রেডিট প্যাকেজ ও মূল্য তালিকা</p>
            <h2 className="text-3xl sm:text-4xl font-bold text-gray-900 tracking-tight">
              আপনার ব্যবসার প্রয়োজন অনুযায়ী ক্রেডিট প্যাকেজ বেছে নিন
            </h2>
            <p className="mt-3 text-sm text-gray-500">
              সার্ভার থেকে লাইভ ক্রেডিট প্যাকেজের মূল্য দেখানো হচ্ছে। কোনো মাসিক বা লুকানো চার্জ ছাড়াই পে-অ্যাজ-ইউ-গো ক্রেডিট ব্যবহার করুন।
            </p>
          </ScrollReveal>

          {packagesLoading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
              {[1, 2, 3, 4].map((idx) => (
                <div
                  key={idx}
                  className="h-72 rounded-2xl border border-gray-200 bg-white p-6 skeleton-shimmer"
                />
              ))}
            </div>
          ) : packages.length === 0 ? (
            <div className="rounded-2xl border border-gray-200 bg-white p-8 text-center space-y-2">
              <p className="text-sm font-semibold text-gray-800">
                বর্তমানে কোনো সক্রিয় ক্রেডিট প্যাকেজ পাওয়া যায়নি।
              </p>
              <p className="text-xs text-gray-500">
                অ্যাকাউন্টে লগইন করে ড্যাশবোর্ডের ক্রেডিট ও বিলিং পেজ থেকে প্যাকেজ দেখুন।
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 items-stretch">
              {packages.map((pkg, idx) => {
                const perCredit = (pkg.priceBdt / Math.max(1, pkg.credits)).toFixed(2);
                return (
                  <ScrollReveal key={pkg.packageId} delay={idx * 0.055} y={14}>
                  <div
                    className={`h-full rounded-2xl p-6 bg-white flex flex-col border card-lift ${
                      pkg.popular
                        ? 'border-[#D9571A] shadow-md ring-1 ring-[#D9571A]/15'
                        : 'border-gray-200'
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-2 mb-1">
                      <h3 className="text-xl font-bold text-gray-900 font-display">{pkg.labelBn || pkg.label}</h3>
                      {pkg.popular && (
                        <span className="text-xs font-semibold text-[#D9571A]">জনপ্রিয়</span>
                      )}
                    </div>
                    <p className="text-sm text-gray-500 mb-5">{pkg.descriptionBn}</p>

                    <div className="flex items-baseline gap-1.5 mb-2">
                      <span className="text-3xl font-bold text-gray-900 tabular-nums font-display">
                        ৳{pkg.priceBdt.toLocaleString('en-US')}
                      </span>
                      <span className="text-xs text-gray-500 tabular-nums">
                        · ৳{perCredit} / ক্রেডিট
                      </span>
                    </div>

                    <div className="text-xs font-medium text-gray-500 pb-4 mb-4 border-b border-gray-100 tabular-nums">
                      {pkg.credits.toLocaleString('en-US')}টি AI রিপ্লাই ক্রেডিট
                    </div>

                    <ul className="space-y-2.5 text-sm text-gray-700 mb-7 flex-1">
                      <li className="flex items-start gap-2">
                        <Check size={15} className="text-[#059669] shrink-0 mt-0.5" />
                        <span>শুধু ডেলিভারড উত্তরে ১ ক্রেডিট</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <Check size={15} className="text-[#059669] shrink-0 mt-0.5" />
                        <span>বাংলা, বাংলিশ ও ইংরেজি AI সেলস</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <Check size={15} className="text-[#059669] shrink-0 mt-0.5" />
                        <span>ফ্রি SaaS AI Help Assistant</span>
                      </li>
                    </ul>

                    <AppLink
                      to="/register"
                      className={`block text-center w-full py-3 px-4 rounded-xl text-sm font-semibold transition-colors ${
                        pkg.popular
                          ? 'bg-[#D9571A] hover:bg-[#B8420E] text-white'
                          : 'bg-[#F7F7F8] hover:bg-[#FFF5EE] hover:text-[#D9571A] text-gray-900 border border-gray-200'
                      }`}
                    >
                      শুরু করুন
                    </AppLink>
                  </div>
                  </ScrollReveal>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* FAQ Section */}
      <section id="faq" className="py-16 lg:py-20 bg-white border-t border-gray-200/70">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
          <ScrollReveal className="mb-10">
            <p className="text-sm font-semibold text-[#D9571A] mb-2">সাধারণ জিজ্ঞাসা</p>
            <h2 className="text-3xl font-bold text-gray-900 tracking-tight">FAQ</h2>
          </ScrollReveal>

          <ScrollReveal delay={0.05}>
            <div className="divide-y divide-gray-200 border border-gray-200 rounded-2xl bg-white overflow-hidden">
              {platformFaqItems.map((item, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div key={item.q}>
                    <button
                      type="button"
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                      className="w-full px-6 py-4.5 text-left flex items-center justify-between gap-4 hover:bg-gray-50 transition-colors"
                      aria-expanded={isOpen}
                    >
                      <span className="text-[16px] font-semibold text-gray-900">{item.q}</span>
                      <ChevronDown
                        size={18}
                        className={`text-gray-500 shrink-0 transition-transform duration-200 ${
                          isOpen ? 'rotate-180 text-[#D9571A]' : ''
                        }`}
                      />
                    </button>
                    <AnimatedCollapse open={isOpen}>
                      <div className="px-6 pb-5 text-sm leading-relaxed text-gray-600">{item.a}</div>
                    </AnimatedCollapse>
                  </div>
                );
              })}
            </div>
          </ScrollReveal>
        </div>
      </section>

      {/* Dark Espresso CTA Banner */}
      <section className="py-12 px-4 sm:px-6 lg:px-8 bg-white">
        <ScrollReveal>
          <div className="max-w-7xl mx-auto espresso-promo-banner rounded-3xl p-8 sm:p-12 text-white flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
            <div className="max-w-xl">
              <div className="inline-flex items-center gap-2 text-orange-200 text-sm font-medium mb-2">
                <Bot size={18} />
                <span>SalesPilot AI কন্ট্রোল ড্যাশবোর্ড</span>
              </div>
              <h2 className="text-2xl sm:text-3xl font-bold leading-snug">
                আপনার ব্যবসা এখন হাতের মুঠোয় — আজই শুরু করুন আপনার ২৪/৭ AI সেলসম্যান
              </h2>
            </div>
            <AppLink
              to="/register"
              className="inline-flex items-center gap-2 px-6 py-3.5 rounded-xl bg-white text-[#2B1206] hover:bg-orange-50 font-semibold text-sm transition-colors whitespace-nowrap shrink-0 group"
            >
              অ্যাকাউন্ট খুলুন
              <ArrowRight size={16} className="transition-transform duration-200 group-hover:translate-x-0.5" />
            </AppLink>
          </div>
        </ScrollReveal>
      </section>

      {/* Footer */}
      <footer className="bg-white border-t border-gray-200 py-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div>
            <BrandMark />
            <p className="text-sm text-gray-500 mt-2">
              আপনার ফেসবুক পেজের ২৪/৭ AI সেলসম্যান · বাংলাদেশি ব্যবসার জন্য নির্মিত।
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-gray-600">
            <a href="#home" className="hover:text-[#D9571A]">About Us</a>
            <a href="#features" className="hover:text-[#D9571A]">Features</a>
            <a href="#pricing" className="hover:text-[#D9571A]">Pricing</a>
            <button
              type="button"
              onClick={() => setLegalModal('privacy')}
              className="hover:text-[#D9571A]"
            >
              Privacy Policy
            </button>
            <button
              type="button"
              onClick={() => setLegalModal('terms')}
              className="hover:text-[#D9571A]"
            >
              Terms & Conditions
            </button>
            <a href="mailto:support@salespilot.ai" className="hover:text-[#D9571A]">
              Contact
            </a>
          </div>
        </div>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-8 pt-6 border-t border-gray-100 text-xs text-gray-400">
          © ২০২৬ SalesPilot AI. সর্বস্বত্ব সংরক্ষিত।
        </div>
      </footer>

      <AnimatedModal
        open={legalModal !== null}
        onClose={() => setLegalModal(null)}
        maxWidthClass="max-w-lg"
        ariaLabel={legalModal === 'privacy' ? 'Privacy Policy' : 'Terms & Conditions'}
      >
        <div className="bg-white rounded-2xl border border-gray-200 w-full p-6 shadow-xl space-y-4">
          <div className="flex items-center justify-between border-b border-gray-100 pb-3">
            <h3 className="text-lg font-bold text-gray-900">
              {legalModal === 'privacy' ? 'Privacy Policy' : 'Terms & Conditions'}
            </h3>
            <button
              type="button"
              onClick={() => setLegalModal(null)}
              className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 transition-colors"
              aria-label="Close legal modal"
            >
              <X size={18} />
            </button>
          </div>
          {legalModal === 'privacy' ? (
            <div className="text-sm text-gray-600 space-y-2.5 leading-relaxed">
              <p>
                SalesPilot AI প্রতিটি ব্যবসার তথ্য আলাদা মাল্টি-টেন্যান্ট আইডির (tenantId) মাধ্যমে
                পৃথকভাবে সংরক্ষণের জন্য ডিজাইন করা হয়েছে।
              </p>
              <p>
                ভবিষ্যতে সংযুক্ত Meta Page Access Token, কাস্টমার মেসেজ এবং অর্ডার তথ্য শুধুমাত্র
                অনুমোদিত সার্ভার-সাইড API-এর মাধ্যমে নিরাপদভাবে প্রক্রিয়াজাত হবে।
              </p>
            </div>
          ) : (
            <div className="text-sm text-gray-600 space-y-2.5 leading-relaxed">
              <p>
                SalesPilot AI একটি ক্রেডিট-ভিত্তিক SaaS প্ল্যাটফর্ম যেখানে প্রতিটি সফলভাবে ডেলিভার হওয়া AI মেসেঞ্জার উত্তরে ১ ক্রেডিট ব্যবহৃত হয়।
              </p>
              <p>
                Firebase Authentication, Firestore, Meta Graph API এবং অনুমোদিত পেমেন্ট গেটওয়ের মাধ্যমে প্রোডাকশন সেবা শর্তাবলি প্রযোজ্য হয়।
              </p>
            </div>
          )}
          <button
            type="button"
            onClick={() => setLegalModal(null)}
            className="w-full py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold transition-colors"
          >
            বন্ধ করুন
          </button>
        </div>
      </AnimatedModal>
    </div>
  );
}
