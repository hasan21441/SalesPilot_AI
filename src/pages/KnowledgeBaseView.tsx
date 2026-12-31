import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Bot,
  Building2,
  CheckCircle2,
  CreditCard,
  Edit3,
  HelpCircle,
  MessageSquareText,
  Package,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { AppLink } from '../components/AppLink';
import { useAuth } from '../hooks/useAuth';
import { useApp } from '../context/AppContext';
import {
  calculateKnowledgeBaseCompletion,
  createDefaultAIPersonality,
  createDefaultDeliverySettings,
  createDefaultKnowledgeBaseBundle,
  createTenantFAQ,
  DEFAULT_AI_INSTRUCTIONS_PRESETS,
  deleteTenantFAQ,
  listTenantFAQs,
  loadAIPersonality,
  loadDeliverySettings,
  loadKnowledgeBaseBundle,
  saveAIPersonality,
  saveKnowledgeBaseAIInstructions,
  saveKnowledgeBaseBusiness,
  saveKnowledgeBaseDelivery,
  saveKnowledgeBasePaymentMethods,
  saveKnowledgeBaseReturnPolicy,
  updateTenantFAQ,
} from '../services/knowledgeService';
import type {
  AIPersonalitySettings,
  AIResponseLanguage,
  AIResponseLength,
  AISpeakingStyle,
  DeliverySettings,
  TenantFAQItem,
  TenantKnowledgeBaseBundle,
} from '../types/catalog';

type KBTab =
  | 'business'
  | 'delivery'
  | 'returnPolicy'
  | 'paymentMethods'
  | 'faqs'
  | 'aiInstructions'
  | 'personality';

const FAQ_CATEGORIES = ['সাধারণ', 'ডেলিভারি', 'পেমেন্ট', 'রিটার্ন', 'অর্ডার', 'পণ্য'];

const SPEAKING_STYLES: Array<{ value: AISpeakingStyle; label: string; desc: string }> = [
  { value: 'friendly', label: 'বন্ধুত্বপূর্ণ', desc: 'উষ্ণ, আন্তরিক ও সহজবোধ্য ভাষা' },
  { value: 'professional', label: 'পেশাদার', desc: 'মার্জিত, নির্ভরযোগ্য ও গোছানো উত্তর' },
  { value: 'casual', label: 'স্বাভাবিক / ক্যাজুয়াল', desc: 'সহজ দৈনন্দিন কথোপকথনের মতো' },
  { value: 'formal', label: 'আনুষ্ঠানিক', desc: 'সম্মানসূচক ও প্রথাগত উপস্থাপনা' },
  { value: 'sales_oriented', label: 'সেলস-ফোকাসড', desc: 'অর্ডার নিশ্চিত করতে উৎসাহী ও প্ররোচনামূলক' },
];

const RESPONSE_LANGUAGES: Array<{ value: AIResponseLanguage; label: string; desc: string }> = [
  { value: 'auto', label: 'অটো (কাস্টমারের ভাষা)', desc: 'বাংলা/বাংলিশ/ইংরেজি অনুযায়ী উত্তর' },
  { value: 'bn', label: 'বাংলা', desc: 'সবসময় শুদ্ধ বাংলায় উত্তর দেবে' },
  { value: 'banglish', label: 'বাংলিশ', desc: 'ইংরেজি অক্ষরে বাংলা ভাষায় উত্তর' },
  { value: 'en', label: 'English', desc: 'সবসময় ইংরেজিতে উত্তর দেবে' },
];

const RESPONSE_LENGTHS: Array<{ value: AIResponseLength; label: string; desc: string }> = [
  { value: 'short', label: 'সংক্ষিপ্ত', desc: '১–২ লাইনের সরাসরি উত্তর' },
  { value: 'medium', label: 'মাঝারি', desc: 'প্রয়োজনীয় তথ্যসহ ভারসাম্যপূর্ণ উত্তর' },
  { value: 'detailed', label: 'বিস্তারিত', desc: 'সম্পূর্ণ ব্যাখ্যা ও নির্দেশনাসহ' },
];

const TABS: Array<{
  key: KBTab;
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
}> = [
  { key: 'business', label: 'ব্যবসার তথ্য', icon: Building2 },
  { key: 'delivery', label: 'ডেলিভারি নীতি', icon: Truck },
  { key: 'returnPolicy', label: 'রিটার্ন ও রিফান্ড', icon: RotateCcw },
  { key: 'paymentMethods', label: 'পেমেন্ট মেথড', icon: CreditCard },
  { key: 'faqs', label: 'FAQ', icon: HelpCircle },
  { key: 'aiInstructions', label: 'অতিরিক্ত নির্দেশনা', icon: MessageSquareText },
  { key: 'personality', label: 'AI পার্সোনালিটি', icon: Bot },
];

export function KnowledgeBaseView() {
  const { currentUser, isEmailVerified, userProfile } = useAuth();
  const { tenant, showToast } = useApp();

  const tenantId = userProfile?.tenantId || currentUser?.uid || tenant.tenantId || 'demo';
  const canWriteCloud = Boolean(currentUser && isEmailVerified);

  const [activeTab, setActiveTab] = useState<KBTab>('business');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [savingSection, setSavingSection] = useState<string | null>(null);

  const [bundle, setBundle] = useState<TenantKnowledgeBaseBundle>(() =>
    createDefaultKnowledgeBaseBundle(tenantId, {
      businessName: tenant.businessName,
      phone: tenant.phone,
    })
  );
  const [deliverySettings, setDeliverySettings] = useState<DeliverySettings>(() =>
    createDefaultDeliverySettings(tenantId)
  );
  const [personality, setPersonality] = useState<AIPersonalitySettings>(() =>
    createDefaultAIPersonality(tenantId, tenant.businessName)
  );
  const [faqs, setFaqs] = useState<TenantFAQItem[]>([]);

  // FAQ UI state
  const [faqSearch, setFaqSearch] = useState('');
  const [faqModalOpen, setFaqModalOpen] = useState(false);
  const [editingFaq, setEditingFaq] = useState<TenantFAQItem | null>(null);
  const [faqQuestion, setFaqQuestion] = useState('');
  const [faqAnswer, setFaqAnswer] = useState('');
  const [faqCategory, setFaqCategory] = useState('সাধারণ');
  const [faqFormError, setFaqFormError] = useState<string | null>(null);
  const [faqSaving, setFaqSaving] = useState(false);
  const [deletingFaq, setDeletingFaq] = useState<TenantFAQItem | null>(null);
  const [faqDeleting, setFaqDeleting] = useState(false);

  const fetchAll = useCallback(async () => {
    if (!currentUser) {
      setBundle(
        createDefaultKnowledgeBaseBundle(tenantId, {
          businessName: tenant.businessName,
          phone: tenant.phone,
        })
      );
      setDeliverySettings(createDefaultDeliverySettings(tenantId));
      setPersonality(createDefaultAIPersonality(tenantId, tenant.businessName));
      setFaqs([]);
      setLoadError(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setLoadError(null);
    try {
      const [kbData, faqData, delivData, personaData] = await Promise.all([
        loadKnowledgeBaseBundle(tenantId, {
          businessName: userProfile?.businessName || tenant.businessName,
          phone: userProfile?.phone || tenant.phone,
        }),
        listTenantFAQs(tenantId),
        loadDeliverySettings(tenantId),
        loadAIPersonality(tenantId, userProfile?.businessName || tenant.businessName),
      ]);
      setBundle(kbData);
      setFaqs(faqData);
      setDeliverySettings(delivData);
      setPersonality(personaData);
    } catch {
      setLoadError('নলেজ বেসের তথ্য লোড করা যায়নি। ইন্টারনেট সংযোগ ও অনুমতি যাচাই করে আবার চেষ্টা করুন।');
    } finally {
      setLoading(false);
    }
  }, [currentUser, tenantId, tenant.businessName, tenant.phone, userProfile?.businessName, userProfile?.phone]);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  const completion = useMemo(
    () =>
      calculateKnowledgeBaseCompletion({
        bundle,
        faqsCount: faqs.length,
        personality,
      }),
    [bundle, faqs.length, personality]
  );

  const filteredFaqs = useMemo(() => {
    const q = faqSearch.trim().toLowerCase();
    if (!q) return faqs;
    return faqs.filter(
      (item) =>
        item.question.toLowerCase().includes(q) ||
        item.answer.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
    );
  }, [faqs, faqSearch]);

  const guardCloudWrite = (): boolean => {
    if (!currentUser) {
      showToast('ক্লাউডে সেভ করতে অনুগ্রহ করে আগে লগইন করুন।');
      return false;
    }
    if (!isEmailVerified) {
      showToast('তথ্য সেভ করতে আগে আপনার ইমেইল ঠিকানা যাচাই করুন।');
      return false;
    }
    return true;
  };

  const handleSaveBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!guardCloudWrite()) return;
    if (!bundle.business.businessName.trim()) {
      showToast('অনুগ্রহ করে ব্যবসার নাম লিখুন।');
      return;
    }
    setSavingSection('business');
    try {
      await saveKnowledgeBaseBusiness(tenantId, bundle.business);
      showToast('ব্যবসার তথ্য সফলভাবে সংরক্ষণ করা হয়েছে।');
    } catch {
      showToast('ব্যবসার তথ্য সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।');
    } finally {
      setSavingSection(null);
    }
  };

  const handleSaveDelivery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!guardCloudWrite()) return;
    setSavingSection('delivery');
    try {
      await saveKnowledgeBaseDelivery(tenantId, bundle.delivery);
      showToast('ডেলিভারি নীতি সফলভাবে সংরক্ষণ করা হয়েছে।');
    } catch {
      showToast('ডেলিভারি নীতি সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।');
    } finally {
      setSavingSection(null);
    }
  };

  const handleSaveReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!guardCloudWrite()) return;
    setSavingSection('returnPolicy');
    try {
      await saveKnowledgeBaseReturnPolicy(tenantId, bundle.returnPolicy);
      showToast('রিটার্ন ও রিফান্ড নীতি সংরক্ষণ করা হয়েছে।');
    } catch {
      showToast('রিটার্ন নীতি সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।');
    } finally {
      setSavingSection(null);
    }
  };

  const handleSavePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!guardCloudWrite()) return;
    setSavingSection('paymentMethods');
    try {
      await saveKnowledgeBasePaymentMethods(tenantId, bundle.paymentMethods);
      showToast('পেমেন্ট মেথড সফলভাবে সংরক্ষণ করা হয়েছে।');
    } catch {
      showToast('পেমেন্ট মেথড সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।');
    } finally {
      setSavingSection(null);
    }
  };

  const handleSaveInstructions = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!guardCloudWrite()) return;
    setSavingSection('aiInstructions');
    try {
      await saveKnowledgeBaseAIInstructions(tenantId, bundle.aiInstructions);
      showToast('অতিরিক্ত AI নির্দেশনা সংরক্ষণ করা হয়েছে।');
    } catch {
      showToast('নির্দেশনা সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।');
    } finally {
      setSavingSection(null);
    }
  };

  const handleSavePersonality = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!guardCloudWrite()) return;
    if (!personality.agentName.trim()) {
      showToast('অনুগ্রহ করে AI এজেন্টের নাম লিখুন।');
      return;
    }
    setSavingSection('personality');
    try {
      await saveAIPersonality(tenantId, personality);
      showToast('AI পার্সোনালিটি সেটিংস সংরক্ষণ করা হয়েছে।');
    } catch {
      showToast('AI পার্সোনালিটি সেটিংস সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।');
    } finally {
      setSavingSection(null);
    }
  };

  const appendPresetInstruction = (preset: string) => {
    setBundle((prev) => {
      const current = prev.aiInstructions.instructions.trim();
      if (current.includes(preset)) {
        showToast('এই নির্দেশনাটি ইতিমধ্যেই যুক্ত আছে।');
        return prev;
      }
      return {
        ...prev,
        aiInstructions: {
          ...prev.aiInstructions,
          instructions: current ? `${current}\n${preset}` : preset,
        },
      };
    });
  };

  const openAddFaq = () => {
    setEditingFaq(null);
    setFaqQuestion('');
    setFaqAnswer('');
    setFaqCategory('সাধারণ');
    setFaqFormError(null);
    setFaqModalOpen(true);
  };

  const openEditFaq = (item: TenantFAQItem) => {
    setEditingFaq(item);
    setFaqQuestion(item.question);
    setFaqAnswer(item.answer);
    setFaqCategory(item.category || 'সাধারণ');
    setFaqFormError(null);
    setFaqModalOpen(true);
  };

  const handleSaveFaq = async (e: React.FormEvent) => {
    e.preventDefault();
    setFaqFormError(null);
    if (!guardCloudWrite()) return;
    if (faqQuestion.trim().length < 3) {
      setFaqFormError('অনুগ্রহ করে একটি স্পষ্ট প্রশ্ন লিখুন।');
      return;
    }
    if (faqAnswer.trim().length < 3) {
      setFaqFormError('অনুগ্রহ করে প্রশ্নের সঠিক উত্তর লিখুন।');
      return;
    }

    setFaqSaving(true);
    try {
      if (editingFaq) {
        await updateTenantFAQ(tenantId, editingFaq.faqId, {
          question: faqQuestion.trim(),
          answer: faqAnswer.trim(),
          category: faqCategory,
        });
        setFaqs((prev) =>
          prev.map((f) =>
            f.faqId === editingFaq.faqId
              ? {
                  ...f,
                  question: faqQuestion.trim(),
                  answer: faqAnswer.trim(),
                  category: faqCategory,
                  updatedAt: new Date().toISOString().slice(0, 10),
                }
              : f
          )
        );
        showToast('FAQ সফলভাবে আপডেট করা হয়েছে।');
      } else {
        const created = await createTenantFAQ(tenantId, {
          question: faqQuestion.trim(),
          answer: faqAnswer.trim(),
          category: faqCategory,
        });
        setFaqs((prev) => [created, ...prev]);
        showToast('নতুন FAQ সফলভাবে যুক্ত হয়েছে।');
      }
      setFaqModalOpen(false);
    } catch {
      setFaqFormError('FAQ সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।');
    } finally {
      setFaqSaving(false);
    }
  };

  const handleConfirmDeleteFaq = async () => {
    if (!deletingFaq) return;
    if (!guardCloudWrite()) {
      setDeletingFaq(null);
      return;
    }
    setFaqDeleting(true);
    try {
      await deleteTenantFAQ(tenantId, deletingFaq.faqId);
      setFaqs((prev) => prev.filter((f) => f.faqId !== deletingFaq.faqId));
      showToast('FAQ সফলভাবে মুছে ফেলা হয়েছে।');
      setDeletingFaq(null);
    } catch {
      showToast('FAQ মুছে ফেলা যায়নি। আবার চেষ্টা করুন।');
    } finally {
      setFaqDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 tracking-tight flex items-center gap-2.5">
            <BookOpen className="text-[#D9571A]" size={24} />
            নলেজ বেস ও AI পার্সোনালিটি
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            আপনার ব্যবসার নীতিমালা, FAQ এবং AI এজেন্টের কথা বলার ধরন এখানে সাজিয়ে রাখুন।
          </p>
        </div>

        <AppLink
          to="/dashboard/products"
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-sm font-semibold text-gray-700 transition-colors whitespace-nowrap shrink-0"
        >
          <Package size={16} className="text-[#D9571A]" />
          প্রোডাক্ট ক্যাটালগ
        </AppLink>
      </div>

      {/* Completion Progress Card */}
      <div className="bg-white rounded-2xl border border-gray-200/80 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Sparkles size={17} className="text-[#D9571A]" />
            <h2 className="text-base font-bold text-gray-900">নলেজ বেস প্রস্তুতি</h2>
            <span className="px-2.5 py-0.5 rounded-full bg-[#FDF2EB] text-[#C2410C] text-xs font-bold tabular-nums">
              {completion.percent}%
            </span>
          </div>
          <p className="text-xs text-gray-500">
            {completion.totalSections}টির মধ্যে {completion.completedSections}টি সেকশন সম্পন্ন হয়েছে।
            সকল তথ্য দিলে AI আরও নির্ভুলভাবে উত্তর দিতে পারবে।
          </p>
        </div>

        <div className="w-full sm:w-64 shrink-0">
          <div className="h-2.5 w-full rounded-full bg-gray-100 overflow-hidden">
            <div
              className="h-full rounded-full bg-[#D9571A] transition-all duration-300"
              style={{ width: `${completion.percent}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] text-gray-500 mt-1.5 tabular-nums">
            <span>{completion.completedSections}/{completion.totalSections} সেকশন</span>
            <span>{faqs.length}টি FAQ</span>
          </div>
        </div>
      </div>

      {/* Read-only notice when cloud writes aren't allowed */}
      {!canWriteCloud && (
        <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs sm:text-sm flex items-start gap-2.5">
          <AlertCircle size={17} className="shrink-0 mt-0.5 text-amber-700" />
          <span>
            {currentUser
              ? 'ক্লাউডে পরিবর্তন সংরক্ষণ করতে অনুগ্রহ করে উপরের ব্যানার থেকে আপনার ইমেইল ঠিকানা যাচাই করুন।'
              : 'আপনি এখন প্রিভিউ মোডে আছেন। নলেজ বেস ক্লাউডে সংরক্ষণ করতে আপনার অ্যাকাউন্টে লগইন করুন।'}
          </span>
        </div>
      )}

      {/* Load error banner */}
      {loadError && (
        <div
          role="alert"
          className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 text-sm">
            <AlertCircle size={18} className="shrink-0 mt-0.5 text-rose-600" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void fetchAll()}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-rose-200 hover:bg-rose-100/60 text-xs font-semibold text-rose-800 whitespace-nowrap shrink-0"
          >
            <RefreshCw size={14} />
            আবার চেষ্টা করুন
          </button>
        </div>
      )}

      {/* Tabs Bar */}
      <div className="bg-white rounded-2xl border border-gray-200/80 p-1.5 overflow-x-auto">
        <div className="flex items-center gap-1 min-w-max">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={`inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl text-sm font-semibold transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#FDF2EB] text-[#C2410C]'
                    : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'
                }`}
              >
                <Icon size={16} className={active ? 'text-[#D9571A]' : 'text-gray-400'} />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Content Card */}
      {loading ? (
        <div className="bg-white rounded-2xl border border-gray-200/80 p-6 space-y-4">
          <div className="h-6 w-48 rounded-lg bg-gray-100 skeleton-shimmer" />
          <div className="h-11 w-full rounded-xl bg-gray-100 skeleton-shimmer" />
          <div className="h-28 w-full rounded-xl bg-gray-100 skeleton-shimmer" />
          <div className="h-11 w-40 rounded-xl bg-orange-50 skeleton-shimmer" />
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-gray-200/80 p-5 sm:p-6">
          {/* TAB 1: ব্যবসার তথ্য */}
          {activeTab === 'business' && (
            <form onSubmit={handleSaveBusiness} className="space-y-4 max-w-3xl">
              <div>
                <h2 className="text-lg font-bold text-gray-900">ব্যবসার পরিচিতি</h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  কাস্টমার আপনার পেজ, ঠিকানা, যোগাযোগ নম্বর বা সময়সূচি জানতে চাইলে AI এই তথ্য ব্যবহার করবে।
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-semibold text-gray-800 mb-1.5">
                    ব্যবসার নাম <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={bundle.business.businessName}
                    onChange={(e) =>
                      setBundle((p) => ({
                        ...p,
                        business: { ...p.business, businessName: e.target.value },
                      }))
                    }
                    placeholder="যেমন: নূর ফ্যাশন বিডি"
                    className="w-full rounded-xl border border-gray-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#D9571A] focus:ring-2 focus:ring-orange-100"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-gray-800 mb-1.5">
                    যোগাযোগের ফোন নম্বর
                  </label>
                  <input
                    type="text"
                    value={bundle.business.contactPhone}
                    onChange={(e) =>
                      setBundle((p) => ({
                        ...p,
                        business: { ...p.business, contactPhone: e.target.value },
                      }))
                    }
                    placeholder="যেমন: 017XXXXXXXX"
                    className="w-full rounded-xl border border-gray-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#D9571A] focus:ring-2 focus:ring-orange-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-800 mb-1.5">
                  ব্যবসার বিবরণ
                </label>
                <textarea
                  rows={4}
                  value={bundle.business.businessDescription}
                  onChange={(e) =>
                    setBundle((p) => ({
                      ...p,
                      business: { ...p.business, businessDescription: e.target.value },
                    }))
                  }
                  placeholder="আপনারা কী ধরনের পণ্য বিক্রি করেন, পণ্যের বিশেষত্ব ও মান সম্পর্কে সংক্ষেপে লিখুন..."
                  className="w-full rounded-xl border border-gray-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#D9571A] focus:ring-2 focus:ring-orange-100"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-semibold text-gray-800 mb-1.5">
                    শপ বা অফিসের ঠিকানা
                  </label>
                  <input
                    type="text"
                    value={bundle.business.businessAddress}
                    onChange={(e) =>
                      setBundle((p) => ({
                        ...p,
                        business: { ...p.business, businessAddress: e.target.value },
                      }))
                    }
                    placeholder="যেমন: মিরপুর ১০, ঢাকা"
                    className="w-full rounded-xl border border-gray-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#D9571A] focus:ring-2 focus:ring-orange-100"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-gray-800 mb-1.5">
                    অপারেশনাল সময়সূচি
                  </label>
                  <input
                    type="text"
                    value={bundle.business.operatingHours}
                    onChange={(e) =>
                      setBundle((p) => ({
                        ...p,
                        business: { ...p.business, operatingHours: e.target.value },
                      }))
                    }
                    placeholder="যেমন: প্রতিদিন সকাল ৯:০০ – রাত ১১:০০"
                    className="w-full rounded-xl border border-gray-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#D9571A] focus:ring-2 focus:ring-orange-100"
                  />
                </div>
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={savingSection === 'business'}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold transition-colors disabled:opacity-60"
                >
                  <Save size={16} />
                  {savingSection === 'business' ? 'সংরক্ষণ হচ্ছে...' : 'ব্যবসার তথ্য সংরক্ষণ করুন'}
                </button>
              </div>
            </form>
          )}

          {/* TAB 2: ডেলিভারি নীতি */}
          {activeTab === 'delivery' && (
            <div className="space-y-5 max-w-3xl">
              {/* Read-only configured delivery charges summary */}
              <div className="p-4 rounded-2xl bg-[#FDF2EB] border border-orange-200/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-sm font-bold text-[#9A3412] flex items-center gap-1.5">
                    <Truck size={15} />
                    নির্ধারিত ডেলিভারি চার্জ (সিস্টেম সেটিংস)
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#C2410C] font-medium tabular-nums">
                    <span>ঢাকার ভেতরে: ৳{deliverySettings.insideDhakaCharge}</span>
                    <span>ঢাকার বাইরে: ৳{deliverySettings.outsideDhakaCharge}</span>
                    <span>ডিফল্ট: ৳{deliverySettings.defaultDeliveryCharge}</span>
                    {deliverySettings.freeDeliveryThreshold && (
                      <span>ফ্রি ডেলিভারি: ৳{deliverySettings.freeDeliveryThreshold}+ অর্ডারে</span>
                    )}
                  </div>
                </div>
                <AppLink
                  to="/dashboard/products"
                  className="px-3.5 py-2 rounded-xl bg-white border border-orange-200 hover:bg-orange-50 text-xs font-semibold text-[#C2410C] whitespace-nowrap shrink-0 self-start sm:self-center"
                >
                  চার্জ পরিবর্তন করুন
                </AppLink>
              </div>

              <form onSubmit={handleSaveDelivery} className="space-y-4">
                <div>
                  <h2 className="text-lg font-bold text-gray-900">ডেলিভারি নীতিমালা</h2>
                  <p className="text-xs text-gray-500 mt-0.5">
                    ডেলিভারি সময়, এলাকা ও কুরিয়ার সংক্রান্ত বিস্তারিত তথ্য লিখুন।
                  </p>
                </div>

                <div>
                  <label className="block text-sm font-semibold text-gray-800 mb-1.5">
                    ডেলিভারি এলাকা
                  </label>
                  <input
                    type="text"
                    value={bundle.delivery.deliveryLocations}
                    onChange={(e) =>
                      setBundle((p) => ({
                        ...p,
                        delivery: { ...p.delivery, deliveryLocations: e.target.value },
                      }))
                    }
                    placeholder="যেমন: ঢাকা ও সারাদেশে ৬৪ জেলায় হোম ডেলিভারি"
                    className="w-full rounded-xl border border-gray-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#D9571A] focus:ring-2 focus:ring-orange-100"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-semibold text-gray-800 mb-1.5">
                      আনুমানিক ডেলিভারি সময়
                    </label>
                    <input
                      type="text"
                      value={bundle.delivery.deliveryTime}
                      onChange={(e) =>
                        setBundle((p) => ({
                          ...p,
                          delivery: { ...p.delivery, deliveryTime: e.target.value },
                        }))
                      }
                      placeholder="যেমন: ঢাকার ভেতরে ১–২ দিন, ঢাকার বাইরে ২–৪ দিন"
                      className="w-full rounded-xl border border-gray-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#D9571A] focus:ring-2 focus:ring-orange-100"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-800 mb-1.5">
                      কুরিয়ার সার্ভিস
                    </label>
                    <input
                      type="text"
                      value={bundle.delivery.courierInfo}
                      onChange={(e) =>
                        setBundle((p) => ({
                          ...p,
                          delivery: { ...p.delivery, courierInfo: e.target.value },
                        }))
                      }
                      placeholder="যেমন: Steadfast / Pathao / RedX"
                      className="w-full rounded-xl border border-gray-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#D9571A] focus:ring-2 focus:ring-orange-100"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-semibold text-gray-800 mb-1.5">
                    ডেলিভারি চার্জ সংক্রান্ত অতিরিক্ত বিবরণ
                  </label>
                  <textarea
                    rows={3}
                    value={bundle.delivery.deliveryChargesInfo}
                    onChange={(e) =>
                      setBundle((p) => ({
                        ...p,
                        delivery: { ...p.delivery, deliveryChargesInfo: e.target.value },
                      }))
                    }
                    placeholder="যেমন: ঢাকার বাইরে অর্ডার নিশ্চিত করতে ডেলিভারি চার্জ অগ্রিম প্রযোজ্য..."
                    className="w-full rounded-xl border border-gray-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#D9571A] focus:ring-2 focus:ring-orange-100"
                  />
                </div>

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={savingSection === 'delivery'}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold transition-colors disabled:opacity-60"
                  >
                    <Save size={16} />
                    {savingSection === 'delivery' ? 'সংরক্ষণ হচ্ছে...' : 'ডেলিভারি নীতি সংরক্ষণ করুন'}
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* TAB 3: রিটার্ন ও রিফান্ড */}
          {activeTab === 'returnPolicy' && (
            <form onSubmit={handleSaveReturn} className="space-y-4 max-w-3xl">
              <div>
                <h2 className="text-lg font-bold text-gray-900">রিটার্ন, রিফান্ড ও এক্সচেঞ্জ নীতি</h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  কাস্টমার পণ্য ফেরত বা পরিবর্তন সম্পর্কে জানতে চাইলে AI এই শর্তগুলো জানাবে।
                </p>
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-800 mb-1.5">
                  রিটার্ন শর্তাবলি
                </label>
                <textarea
                  rows={3}
                  value={bundle.returnPolicy.returnConditions}
                  onChange={(e) =>
                    setBundle((p) => ({
                      ...p,
                      returnPolicy: { ...p.returnPolicy, returnConditions: e.target.value },
                    }))
                  }
                  placeholder="কখন এবং কীভাবে পণ্য রিটার্ন করা যাবে তা লিখুন..."
                  className="w-full rounded-xl border border-gray-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#D9571A] focus:ring-2 focus:ring-orange-100"
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-800 mb-1.5">
                  রিফান্ড নীতি
                </label>
                <textarea
                  rows={3}
                  value={bundle.returnPolicy.refundPolicy}
                  onChange={(e) =>
                    setBundle((p) => ({
                      ...p,
                      returnPolicy: { ...p.returnPolicy, refundPolicy: e.target.value },
                    }))
                  }
                  placeholder="টাকা ফেরত দেওয়ার প্রক্রিয়া ও সময়সীমা লিখুন..."
                  className="w-full rounded-xl border border-gray-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#D9571A] focus:ring-2 focus:ring-orange-100"
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-800 mb-1.5">
                  এক্সচেঞ্জ নীতি
                </label>
                <textarea
                  rows={3}
                  value={bundle.returnPolicy.exchangePolicy}
                  onChange={(e) =>
                    setBundle((p) => ({
                      ...p,
                      returnPolicy: { ...p.returnPolicy, exchangePolicy: e.target.value },
                    }))
                  }
                  placeholder="সাইজ, রঙ বা অন্য পণ্যের সাথে পরিবর্তনের নিয়ম লিখুন..."
                  className="w-full rounded-xl border border-gray-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#D9571A] focus:ring-2 focus:ring-orange-100"
                />
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={savingSection === 'returnPolicy'}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold transition-colors disabled:opacity-60"
                >
                  <Save size={16} />
                  {savingSection === 'returnPolicy' ? 'সংরক্ষণ হচ্ছে...' : 'রিটার্ন নীতি সংরক্ষণ করুন'}
                </button>
              </div>
            </form>
          )}

          {/* TAB 4: পেমেন্ট মেথড */}
          {activeTab === 'paymentMethods' && (
            <form onSubmit={handleSavePayment} className="space-y-4 max-w-3xl">
              <div>
                <h2 className="text-lg font-bold text-gray-900">গ্রহণযোগ্য পেমেন্ট মেথড</h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  যে পেমেন্ট মাধ্যমগুলো চালু করবেন ও নোট লিখবেন, কাস্টমারকে শুধু সেগুলোই জানানো হবে।
                </p>
              </div>

              <div className="space-y-3">
                {/* COD */}
                <label className="flex items-start gap-3 p-4 rounded-xl border border-gray-200 hover:bg-gray-50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={bundle.paymentMethods.cashOnDelivery}
                    onChange={(e) =>
                      setBundle((p) => ({
                        ...p,
                        paymentMethods: { ...p.paymentMethods, cashOnDelivery: e.target.checked },
                      }))
                    }
                    className="mt-1 h-4 w-4 accent-[#D9571A]"
                  />
                  <div>
                    <div className="text-sm font-bold text-gray-900">ক্যাশ অন ডেলিভারি (Cash on Delivery)</div>
                    <div className="text-xs text-gray-500 mt-0.5">পণ্য হাতে পেয়ে মূল্য পরিশোধ করার সুবিধা</div>
                  </div>
                </label>

                {/* bKash */}
                <div className="p-4 rounded-xl border border-gray-200 space-y-2.5">
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={bundle.paymentMethods.bkash}
                      onChange={(e) =>
                        setBundle((p) => ({
                          ...p,
                          paymentMethods: { ...p.paymentMethods, bkash: e.target.checked },
                        }))
                      }
                      className="h-4 w-4 accent-[#D9571A]"
                    />
                    <span className="text-sm font-bold text-gray-900">বিকাশ (bKash)</span>
                  </label>
                  {bundle.paymentMethods.bkash && (
                    <input
                      type="text"
                      value={bundle.paymentMethods.bkashNote}
                      onChange={(e) =>
                        setBundle((p) => ({
                          ...p,
                          paymentMethods: { ...p.paymentMethods, bkashNote: e.target.value },
                        }))
                      }
                      placeholder="নির্দেশনা লিখুন (যেমন: পার্সোনাল/মার্চেন্ট — 017XXXXXXXX)"
                      className="w-full rounded-xl border border-gray-200 px-3.5 py-2 text-sm outline-none focus:border-[#D9571A] focus:ring-2 focus:ring-orange-100"
                    />
                  )}
                </div>

                {/* Nagad */}
                <div className="p-4 rounded-xl border border-gray-200 space-y-2.5">
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={bundle.paymentMethods.nagad}
                      onChange={(e) =>
                        setBundle((p) => ({
                          ...p,
                          paymentMethods: { ...p.paymentMethods, nagad: e.target.checked },
                        }))
                      }
                      className="h-4 w-4 accent-[#D9571A]"
                    />
                    <span className="text-sm font-bold text-gray-900">নগদ (Nagad)</span>
                  </label>
                  {bundle.paymentMethods.nagad && (
                    <input
                      type="text"
                      value={bundle.paymentMethods.nagadNote}
                      onChange={(e) =>
                        setBundle((p) => ({
                          ...p,
                          paymentMethods: { ...p.paymentMethods, nagadNote: e.target.value },
                        }))
                      }
                      placeholder="নির্দেশনা লিখুন (যেমন: সেন্ড মানি / পেমেন্ট নম্বর)"
                      className="w-full rounded-xl border border-gray-200 px-3.5 py-2 text-sm outline-none focus:border-[#D9571A] focus:ring-2 focus:ring-orange-100"
                    />
                  )}
                </div>

                {/* Bank Transfer */}
                <div className="p-4 rounded-xl border border-gray-200 space-y-2.5">
                  <label className="flex items-center gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={bundle.paymentMethods.bankTransfer}
                      onChange={(e) =>
                        setBundle((p) => ({
                          ...p,
                          paymentMethods: { ...p.paymentMethods, bankTransfer: e.target.checked },
                        }))
                      }
                      className="h-4 w-4 accent-[#D9571A]"
                    />
                    <span className="text-sm font-bold text-gray-900">ব্যাংক ট্রান্সফার (Bank Transfer)</span>
                  </label>
                  {bundle.paymentMethods.bankTransfer && (
                    <input
                      type="text"
                      value={bundle.paymentMethods.bankTransferNote}
                      onChange={(e) =>
                        setBundle((p) => ({
                          ...p,
                          paymentMethods: { ...p.paymentMethods, bankTransferNote: e.target.value },
                        }))
                      }
                      placeholder="ব্যাংকের নাম, অ্যাকাউন্ট নম্বর ও শাখার তথ্য"
                      className="w-full rounded-xl border border-gray-200 px-3.5 py-2 text-sm outline-none focus:border-[#D9571A] focus:ring-2 focus:ring-orange-100"
                    />
                  )}
                </div>

                {/* Other methods */}
                <div>
                  <label className="block text-sm font-semibold text-gray-800 mb-1.5">
                    অন্যান্য পেমেন্ট মাধ্যম (ঐচ্ছিক)
                  </label>
                  <input
                    type="text"
                    value={bundle.paymentMethods.otherMethods}
                    onChange={(e) =>
                      setBundle((p) => ({
                        ...p,
                        paymentMethods: { ...p.paymentMethods, otherMethods: e.target.value },
                      }))
                    }
                    placeholder="যেমন: রকেট, উপায়, ভিসা/মাস্টারকার্ড"
                    className="w-full rounded-xl border border-gray-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#D9571A] focus:ring-2 focus:ring-orange-100"
                  />
                </div>
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={savingSection === 'paymentMethods'}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold transition-colors disabled:opacity-60"
                >
                  <Save size={16} />
                  {savingSection === 'paymentMethods' ? 'সংরক্ষণ হচ্ছে...' : 'পেমেন্ট মেথড সংরক্ষণ করুন'}
                </button>
              </div>
            </form>
          )}

          {/* TAB 5: FAQ */}
          {activeTab === 'faqs' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-gray-900">সাধারণ প্রশ্নোত্তর (FAQ)</h2>
                  <p className="text-xs text-gray-500 mt-0.5">
                    কাস্টমারদের বারবার জিজ্ঞাসা করা প্রশ্ন ও সঠিক উত্তর যুক্ত করে রাখুন।
                  </p>
                </div>

                <button
                  type="button"
                  onClick={openAddFaq}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus size={16} />
                  নতুন FAQ যুক্ত করুন
                </button>
              </div>

              <div className="relative max-w-md">
                <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  value={faqSearch}
                  onChange={(e) => setFaqSearch(e.target.value)}
                  placeholder="প্রশ্ন, উত্তর বা ক্যাটাগরি খুঁজুন..."
                  className="w-full rounded-xl border border-gray-200 pl-10 pr-3.5 py-2.5 text-sm outline-none focus:border-[#D9571A] focus:ring-2 focus:ring-orange-100"
                />
              </div>

              {filteredFaqs.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-gray-200 p-10 text-center space-y-2">
                  <HelpCircle size={28} className="mx-auto text-gray-300" />
                  <div className="text-sm font-semibold text-gray-800">
                    {faqs.length === 0 ? 'এখনো কোনো FAQ যুক্ত করা হয়নি' : 'কোনো ফলাফল পাওয়া যায়নি'}
                  </div>
                  <p className="text-xs text-gray-500">
                    {faqs.length === 0
                      ? 'প্রথম প্রশ্নোত্তর যুক্ত করে AI-কে আরও স্মার্ট করুন।'
                      : 'অন্য কোনো শব্দ দিয়ে খুঁজে দেখুন।'}
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredFaqs.map((item) => (
                    <div
                      key={item.faqId}
                      className="rounded-xl border border-gray-200/80 p-4 hover:border-orange-200 transition-colors"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-1.5 min-w-0">
                          <span className="inline-block px-2 py-0.5 rounded-md bg-gray-100 text-gray-600 text-[11px] font-semibold">
                            {item.category}
                          </span>
                          <h3 className="text-sm font-bold text-gray-900">{item.question}</h3>
                          <p className="text-sm text-gray-600 whitespace-pre-line">{item.answer}</p>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => openEditFaq(item)}
                            aria-label="FAQ সম্পাদনা"
                            className="p-2 rounded-lg text-gray-500 hover:text-[#D9571A] hover:bg-orange-50 transition-colors"
                          >
                            <Edit3 size={16} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingFaq(item)}
                            aria-label="FAQ মুছুন"
                            className="p-2 rounded-lg text-gray-500 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 6: অতিরিক্ত নির্দেশনা */}
          {activeTab === 'aiInstructions' && (
            <form onSubmit={handleSaveInstructions} className="space-y-4 max-w-3xl">
              <div>
                <h2 className="text-lg font-bold text-gray-900">অতিরিক্ত AI নির্দেশনা</h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  কাস্টমারদের সাথে কথা বলার সময় AI কী মেনে চলবে তা নিচে লিখুন। নিচের রেডিমেড চিপসে ক্লিক করে সহজেই যুক্ত করতে পারেন।
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                {DEFAULT_AI_INSTRUCTIONS_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => appendPresetInstruction(preset)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-orange-200 bg-[#FDF2EB] hover:bg-orange-100 text-xs font-medium text-[#C2410C] transition-colors text-left"
                  >
                    <Plus size={12} className="shrink-0" />
                    <span>{preset}</span>
                  </button>
                ))}
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-800 mb-1.5">
                  আপনার কাস্টম নির্দেশনাসমূহ
                </label>
                <textarea
                  rows={8}
                  value={bundle.aiInstructions.instructions}
                  onChange={(e) =>
                    setBundle((p) => ({
                      ...p,
                      aiInstructions: { ...p.aiInstructions, instructions: e.target.value },
                    }))
                  }
                  placeholder="প্রতি লাইনে একটি করে নির্দেশনা লিখুন..."
                  className="w-full rounded-xl border border-gray-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#D9571A] focus:ring-2 focus:ring-orange-100 leading-relaxed"
                />
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={savingSection === 'aiInstructions'}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold transition-colors disabled:opacity-60"
                >
                  <Save size={16} />
                  {savingSection === 'aiInstructions' ? 'সংরক্ষণ হচ্ছে...' : 'নির্দেশনা সংরক্ষণ করুন'}
                </button>
              </div>
            </form>
          )}

          {/* TAB 7: AI পার্সোনালিটি */}
          {activeTab === 'personality' && (
            <form onSubmit={handleSavePersonality} className="space-y-5 max-w-3xl">
              <div>
                <h2 className="text-lg font-bold text-gray-900">AI পার্সোনালিটি ও টোন</h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  আপনার AI সেলস এজেন্টের নাম, ভাষা এবং উত্তর দেওয়ার ভঙ্গি নির্ধারণ করুন।
                </p>
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-800 mb-1.5">
                  AI এজেন্টের নাম <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={personality.agentName}
                  onChange={(e) => setPersonality((p) => ({ ...p, agentName: e.target.value }))}
                  placeholder="যেমন: নূর শপ অ্যাসিস্ট্যান্ট"
                  className="w-full rounded-xl border border-gray-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#D9571A] focus:ring-2 focus:ring-orange-100"
                />
              </div>

              {/* Speaking Style */}
              <div className="space-y-2">
                <label className="block text-sm font-semibold text-gray-800">কথা বলার ধরন</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {SPEAKING_STYLES.map((opt) => {
                    const selected = personality.speakingStyle === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setPersonality((p) => ({ ...p, speakingStyle: opt.value }))}
                        className={`p-3 rounded-xl border text-left transition-colors ${
                          selected
                            ? 'border-[#D9571A] bg-[#FDF2EB]'
                            : 'border-gray-200 hover:bg-gray-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className={`text-sm font-bold ${selected ? 'text-[#C2410C]' : 'text-gray-900'}`}>
                            {opt.label}
                          </span>
                          {selected && <CheckCircle2 size={15} className="text-[#D9571A] shrink-0" />}
                        </div>
                        <p className="text-[11px] text-gray-500 mt-1">{opt.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Language */}
              <div className="space-y-2">
                <label className="block text-sm font-semibold text-gray-800">উত্তরের ভাষা</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {RESPONSE_LANGUAGES.map((opt) => {
                    const selected = personality.responseLanguage === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setPersonality((p) => ({ ...p, responseLanguage: opt.value }))}
                        className={`p-3 rounded-xl border text-left transition-colors ${
                          selected
                            ? 'border-[#D9571A] bg-[#FDF2EB]'
                            : 'border-gray-200 hover:bg-gray-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className={`text-sm font-bold ${selected ? 'text-[#C2410C]' : 'text-gray-900'}`}>
                            {opt.label}
                          </span>
                          {selected && <CheckCircle2 size={15} className="text-[#D9571A] shrink-0" />}
                        </div>
                        <p className="text-[11px] text-gray-500 mt-1">{opt.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Response Length */}
              <div className="space-y-2">
                <label className="block text-sm font-semibold text-gray-800">উত্তরের দৈর্ঘ্য</label>
                <div className="grid grid-cols-3 gap-2.5">
                  {RESPONSE_LENGTHS.map((opt) => {
                    const selected = personality.responseLength === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setPersonality((p) => ({ ...p, responseLength: opt.value }))}
                        className={`p-3 rounded-xl border text-left transition-colors ${
                          selected
                            ? 'border-[#D9571A] bg-[#FDF2EB]'
                            : 'border-gray-200 hover:bg-gray-50'
                        }`}
                      >
                        <div className={`text-sm font-bold ${selected ? 'text-[#C2410C]' : 'text-gray-900'}`}>
                          {opt.label}
                        </div>
                        <p className="text-[11px] text-gray-500 mt-0.5 hidden sm:block">{opt.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-800 mb-1.5">
                  স্বাগতম মেসেজ (Greeting Message)
                </label>
                <textarea
                  rows={2}
                  value={personality.greetingMessage}
                  onChange={(e) => setPersonality((p) => ({ ...p, greetingMessage: e.target.value }))}
                  placeholder="আসসালামু আলাইকুম! আমাদের পেজে স্বাগতম..."
                  className="w-full rounded-xl border border-gray-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#D9571A] focus:ring-2 focus:ring-orange-100"
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-800 mb-1.5">
                  ব্যক্তিগত আচরণ নির্দেশনা (ঐচ্ছিক)
                </label>
                <textarea
                  rows={4}
                  value={personality.customInstructions}
                  onChange={(e) => setPersonality((p) => ({ ...p, customInstructions: e.target.value }))}
                  placeholder="বিশেষ কোনো অভিবাদন, ব্র্যান্ডের স্বাতন্ত্র্য বা কথোপকথনের নিয়ম এখানে লিখুন..."
                  className="w-full rounded-xl border border-gray-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#D9571A] focus:ring-2 focus:ring-orange-100"
                />
              </div>

              {/* Security Notice */}
              <div className="p-3.5 rounded-xl bg-gray-50 border border-gray-200 flex items-start gap-2.5 text-xs text-gray-600">
                <ShieldAlert size={16} className="shrink-0 mt-0.5 text-[#D9571A]" />
                <span>
                  নিরাপত্তা নোট: এখানে লেখা নির্দেশনা কখনোই সিস্টেমের মূল নিরাপত্তা নিয়ম অতিক্রম করতে পারবে না
                  এবং পণ্যের আসল দাম, স্টক বা ক্রয়মূল্য সম্পর্কে ভুল/গোপন তথ্য দেওয়ার অনুমতি দেবে না।
                </span>
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={savingSection === 'personality'}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold transition-colors disabled:opacity-60"
                >
                  <Save size={16} />
                  {savingSection === 'personality' ? 'সংরক্ষণ হচ্ছে...' : 'পার্সোনালিটি সংরক্ষণ করুন'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* FAQ Add / Edit Modal */}
      {faqModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-[3px] modal-backdrop-enter">
          <div className="w-full max-w-lg rounded-2xl bg-white shadow-2xl border border-gray-200 overflow-hidden modal-panel-enter">
            <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
              <h3 className="text-base font-bold text-gray-900">
                {editingFaq ? 'FAQ সম্পাদনা করুন' : 'নতুন FAQ যুক্ত করুন'}
              </h3>
              <button
                type="button"
                onClick={() => setFaqModalOpen(false)}
                className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100"
                aria-label="বন্ধ করুন"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveFaq} className="p-5 space-y-4">
              {faqFormError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
                  {faqFormError}
                </div>
              )}

              <div>
                <label className="block text-sm font-semibold text-gray-800 mb-1.5">ক্যাটাগরি</label>
                <select
                  value={faqCategory}
                  onChange={(e) => setFaqCategory(e.target.value)}
                  className="w-full rounded-xl border border-gray-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#D9571A]"
                >
                  {FAQ_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-800 mb-1.5">
                  প্রশ্ন <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={faqQuestion}
                  onChange={(e) => setFaqQuestion(e.target.value)}
                  placeholder="যেমন: ঢাকার বাইরে ডেলিভারি চার্জ কত?"
                  className="w-full rounded-xl border border-gray-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#D9571A] focus:ring-2 focus:ring-orange-100"
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-800 mb-1.5">
                  উত্তর <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={4}
                  required
                  value={faqAnswer}
                  onChange={(e) => setFaqAnswer(e.target.value)}
                  placeholder="কাস্টমারকে AI যে উত্তরটি দেবে তা স্পষ্টভাবে লিখুন..."
                  className="w-full rounded-xl border border-gray-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#D9571A] focus:ring-2 focus:ring-orange-100"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setFaqModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700 hover:bg-gray-50"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  disabled={faqSaving}
                  className="px-4 py-2 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold disabled:opacity-60"
                >
                  {faqSaving ? 'সংরক্ষণ হচ্ছে...' : editingFaq ? 'আপডেট করুন' : 'যুক্ত করুন'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* FAQ Delete Confirmation Modal */}
      {deletingFaq && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-[3px] modal-backdrop-enter">
          <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl border border-gray-200 p-5 space-y-4 modal-panel-enter">
            <div className="space-y-1">
              <h3 className="text-base font-bold text-gray-900">FAQ মুছে ফেলবেন?</h3>
              <p className="text-sm text-gray-600">
                "{deletingFaq.question}" প্রশ্নোত্তরটি স্থায়ীভাবে মুছে ফেলা হবে।
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeletingFaq(null)}
                disabled={faqDeleting}
                className="px-4 py-2 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700 hover:bg-gray-50"
              >
                না, থাক
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeleteFaq()}
                disabled={faqDeleting}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold disabled:opacity-60"
              >
                {faqDeleting ? 'মুছে ফেলা হচ্ছে...' : 'হ্যাঁ, মুছে ফেলুন'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
