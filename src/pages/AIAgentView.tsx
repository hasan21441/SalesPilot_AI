import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  Copy,
  GraduationCap,
  Loader2,
  Mic,
  Paperclip,
  Play,
  Plus,
  RotateCcw,
  Save,
  Share2,
  Smartphone,
} from 'lucide-react';
import { ToggleSwitch } from '../components/ToggleSwitch';
import { AppLink } from '../components/AppLink';
import {
  LivePulseDot,
  MOTION_EASE,
  MOTION_SPRING,
  TypingIndicator,
} from '../components/motion/MotionPrimitives';
import { useApp } from '../context/AppContext';
import { generateLiveAIReply, ingestMerchantKnowledge } from '../services/aiClient';
import { fetchMetaPagesStatusFromServer } from '../services/metaService';
import {
  fetchMessengerHealth,
  listLiveConversations,
  type MessengerWebhookHealth,
} from '../services/messengerClient';
import type { OrderRecord, TrainingChatItem } from '../types/saas';

interface PendingExtractedOrder {
  customerName: string;
  phone: string;
  address: string;
  productName: string;
  quantity: number;
}

export function AIAgentView() {
  const {
    user,
    tenant,
    aiConfig,
    setAiConfig,
    products,
    orders,
    knowledgeBase,
    setKnowledgeBase,
    setOrders,
    isCloudSynced,
    persistAIConfig,
    persistKnowledgeBase,
    persistOrder,
    showToast,
  } = useApp();

  const [mode, setMode] = useState<'test' | 'teach'>('teach');
  const [trainingItems, setTrainingItems] = useState<TrainingChatItem[]>([]);
  const [webhookHealth, setWebhookHealth] = useState<MessengerWebhookHealth | null>(null);
  const [connectedPageCount, setConnectedPageCount] = useState<number>(0);
  const [liveConvCount, setLiveConvCount] = useState<number>(0);

  useEffect(() => {
    setTrainingItems([]);
  }, [user?.uid]);

  useEffect(() => {
    if (!user || !isCloudSynced) {
      setWebhookHealth(null);
      setConnectedPageCount(0);
      setLiveConvCount(0);
      return;
    }
    let active = true;
    void Promise.all([
      fetchMessengerHealth().catch(() => null),
      fetchMetaPagesStatusFromServer(user).catch(() => ({ pages: [] })),
      listLiveConversations(user.uid).catch(() => []),
    ]).then(([health, pageRes, convs]) => {
      if (!active) return;
      if (health) setWebhookHealth(health);
      setConnectedPageCount(
        (pageRes.pages || []).filter((p) => p.connectionStatus === 'Connected').length
      );
      setLiveConvCount(convs.length);
    });
    return () => {
      active = false;
    };
  }, [user?.uid, isCloudSynced]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [pendingOrder, setPendingOrder] = useState<PendingExtractedOrder | null>(null);
  const [testMessages, setTestMessages] = useState<TrainingChatItem[]>([
    {
      id: 'ts_1',
      sender: 'ai',
      text: aiConfig.welcomeMessage,
      timestamp: 'এখন',
    },
  ]);

  const [savedNotice, setSavedNotice] = useState(false);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const sendingRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const activeList = mode === 'teach' ? trainingItems : testMessages;

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeList.length, loading, pendingOrder, mode]);

  const handleSend = async (overrideText?: string) => {
    const trimmed = (overrideText ?? draft).trim();
    if (!trimmed || loading || sendingRef.current) return;

    sendingRef.current = true;
    setErrorMsg('');
    setLastFailedPrompt(null);
    setPendingOrder(null);
    const localUserId = `u_${Date.now()}`;
    const nowMsg: TrainingChatItem = {
      id: localUserId,
      sender: 'merchant',
      text: trimmed,
      timestamp: mode === 'teach' ? 'মার্চেন্ট · এখন' : 'কাস্টমার · এখন',
    };

    const currentTestHistory = testMessages;
    if (mode === 'teach') {
      setTrainingItems((prev) => [...prev, nowMsg]);
    } else {
      setTestMessages((prev) => [...prev, nowMsg]);
    }
    if (overrideText === undefined) {
      setDraft('');
    }
    setLoading(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      if (mode === 'teach') {
        const result = await ingestMerchantKnowledge({
          businessName: tenant.businessName,
          instruction: trimmed,
          signal: controller.signal,
        });

        // Apply learned rule directly to store Knowledge Base
        let nextKb = knowledgeBase;
        if (result.category === 'returnPolicy') {
          nextKb = { ...knowledgeBase, returnPolicy: result.extractedValue };
        } else if (result.category === 'deliveryPolicy') {
          nextKb = { ...knowledgeBase, deliveryPolicy: result.extractedValue };
        } else if (result.category === 'paymentMethods') {
          nextKb = { ...knowledgeBase, paymentMethods: result.extractedValue };
        } else if (result.category === 'businessInfo') {
          nextKb = { ...knowledgeBase, businessInfo: result.extractedValue };
        } else if (result.category === 'faq' && result.faqQuestion && result.faqAnswer) {
          nextKb = {
            ...knowledgeBase,
            faqs: [
              ...knowledgeBase.faqs,
              {
                id: `faq_${Date.now()}`,
                question: result.faqQuestion,
                answer: result.faqAnswer,
              },
            ],
          };
        }
        setKnowledgeBase(nextKb);
        if (nextKb !== knowledgeBase) {
          void persistKnowledgeBase(nextKb);
        }

        setTrainingItems((prev) => [
          ...prev,
          {
            id: `a_${Date.now()}`,
            sender: 'ai',
            text: result.confirmation,
            timestamp: 'SalesPilot AI · এখন',
          },
        ]);
        showToast('নতুন নীতিমালা আপনার নলেজ বেসে সংরক্ষিত হয়েছে।');
      } else {
        const historyPayload = currentTestHistory.slice(-10).map((m) => ({
          sender: m.sender === 'merchant' ? ('customer' as const) : ('ai' as const),
          text: m.text,
        }));

        const result = await generateLiveAIReply({
          businessName: tenant.businessName,
          message: trimmed,
          aiConfig,
          products,
          knowledgeBase,
          history: historyPayload,
          signal: controller.signal,
        });

        setTestMessages((prev) => [
          ...prev,
          {
            id: `a_${Date.now()}`,
            sender: 'ai',
            text: result.reply,
            timestamp: result.needsHumanTakeover
              ? 'SalesPilot AI · হিউম্যান টেকওভার সুপারিশকৃত'
              : 'SalesPilot AI · এখন',
          },
        ]);

        if (result.needsHumanTakeover) {
          showToast(
            result.takeoverReason
              ? `হিউম্যান টেকওভার প্রয়োজন: ${result.takeoverReason}`
              : 'এই মেসেজে হিউম্যান টেকওভার সুপারিশ করা হয়েছে।',
            'warning'
          );
        }

        if (result.hasOrderDetails && result.extractedOrder) {
          setPendingOrder(result.extractedOrder);
        }
      }
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        if (mode === 'teach') {
          setTrainingItems((prev) => prev.filter((m) => m.id !== localUserId));
        } else {
          setTestMessages((prev) => prev.filter((m) => m.id !== localUserId));
        }
        const msg = err instanceof Error ? err.message : 'AI সার্ভারের সাথে সংযোগ ব্যর্থ হয়েছে।';
        setErrorMsg(msg);
        setLastFailedPrompt(trimmed);
      }
    } finally {
      sendingRef.current = false;
      abortRef.current = null;
      setLoading(false);
    }
  };

  const handleSaveExtractedOrder = () => {
    if (!pendingOrder) return;
    const matchedProduct = products.find((p) =>
      p.name.toLowerCase().includes(pendingOrder.productName.toLowerCase().slice(0, 10))
    );
    const unitPrice = matchedProduct
      ? matchedProduct.discountPrice ?? matchedProduct.regularPrice
      : 1400;
    const delivery = matchedProduct?.deliveryChargeInside ?? 80;
    const qty = Math.max(1, Number(pendingOrder.quantity) || 1);

    const created: OrderRecord = {
      id: `ord_ai_${Date.now()}`,
      tenantId: tenant.tenantId,
      orderNumber: String(Math.floor(1000 + Math.random() * 8999)),
      customerName: pendingOrder.customerName || 'কাস্টমার',
      phone: pendingOrder.phone || '01XXXXXXXXX',
      address: pendingOrder.address || 'ঢাকা',
      productSummary: matchedProduct?.name || pendingOrder.productName,
      quantity: qty,
      deliveryCharge: delivery,
      totalAmount: unitPrice * qty + delivery,
      status: 'Pending',
      channel: 'facebook',
      dateLabel: 'আজ',
      createdAt: new Date().toISOString().slice(0, 10),
    };

    setOrders((prev) => [created, ...prev]);
    void persistOrder(created, true);
    setPendingOrder(null);
    showToast(`AI থেকে অর্ডার #${created.orderNumber} সংরক্ষিত হয়েছে!`);
  };

  const handleSaveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    void persistAIConfig(aiConfig);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 2200);
    showToast(
      isCloudSynced ? 'AI এজেন্ট সেটিংস ক্লাউডে সংরক্ষিত হয়েছে।' : 'AI এজেন্ট সেটিংস সংরক্ষিত হয়েছে।'
    );
  };

  return (
    <div className="space-y-5">
      {/* Top Toolbar directly matching Screenshot 5 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className={`inline-flex items-center gap-3 px-4 py-2 rounded-full border transition-colors ${
            aiConfig.enabled
              ? 'bg-emerald-50/70 border-emerald-200'
              : 'bg-gray-100 border-gray-200'
          }`}
        >
          {aiConfig.enabled ? (
            <LivePulseDot tone="emerald" />
          ) : (
            <span className="w-2.5 h-2.5 rounded-full bg-gray-400" />
          )}
          <span className="text-sm font-bold text-gray-900 whitespace-nowrap">
            {aiConfig.enabled ? 'AI চালু' : 'AI বন্ধ'}
          </span>
          <ToggleSwitch
            checked={aiConfig.enabled}
            onChange={(val) => {
              const next = { ...aiConfig, enabled: val };
              setAiConfig(next);
              void persistAIConfig(next);
              showToast(val ? 'AI চালু করা হয়েছে।' : 'AI বন্ধ করা হয়েছে।');
            }}
            tone="emerald"
            size="sm"
            label="Toggle AI Agent"
          />
        </div>

        <div className="flex items-center gap-2">
          <AppLink
            to="/dashboard/products"
            title="প্রোডাক্ট ও নলেজ বেস"
            className="w-10 h-10 rounded-xl border border-gray-200 bg-white text-gray-600 hover:text-[#D9571A] hover:border-[#FBCBB0] inline-flex items-center justify-center transition-colors"
          >
            <BookOpen size={18} />
          </AppLink>
          <button
            type="button"
            onClick={() => showToast('ভয়েস রিপ্লাই পরবর্তী ধাপে যুক্ত হবে।', 'info')}
            title="ভয়েস রিপ্লাই"
            className="w-10 h-10 rounded-xl border border-gray-200 bg-white text-emerald-600 hover:bg-emerald-50 inline-flex items-center justify-center transition-colors"
          >
            <Mic size={18} />
          </button>
          <AppLink
            to="/dashboard/pages"
            title="চ্যানেল শেয়ার"
            className="w-10 h-10 rounded-xl border border-gray-200 bg-white text-gray-600 hover:bg-gray-50 inline-flex items-center justify-center transition-colors"
          >
            <Share2 size={18} />
          </AppLink>
          <button
            type="button"
            onClick={() => setMode('test')}
            title="টেস্ট চালান"
            className="w-10 h-10 rounded-xl border border-[#FBCBB0] bg-[#FFF5EE] text-[#D9571A] hover:bg-[#FDE7D8] inline-flex items-center justify-center transition-colors"
          >
            <Play size={16} fill="currentColor" />
          </button>
        </div>
      </div>

      {/* Phase 5: Live Messenger & Webhook Status Strip */}
      {user && isCloudSynced && (
        <div className="bg-white rounded-2xl border border-gray-200/90 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 flex-1">
            <div className="px-3 py-2 rounded-xl bg-gray-50 border border-gray-100">
              <div className="text-[11px] text-gray-500">সংযুক্ত পেজ</div>
              <div className="text-sm font-bold text-gray-900 tabular-nums mt-0.5">
                {connectedPageCount}টি
              </div>
            </div>
            <div className="px-3 py-2 rounded-xl bg-gray-50 border border-gray-100">
              <div className="text-[11px] text-gray-500">মোট চ্যাট</div>
              <div className="text-sm font-bold text-gray-900 tabular-nums mt-0.5">
                {liveConvCount}টি
              </div>
            </div>
            <div className="px-3 py-2 rounded-xl bg-gray-50 border border-gray-100">
              <div className="text-[11px] text-gray-500">AI অর্ডার</div>
              <div className="text-sm font-bold text-[#D9571A] tabular-nums mt-0.5">
                {orders.filter((o) => o.source === 'messenger_ai').length}টি
              </div>
            </div>
            <div className="px-3 py-2 rounded-xl bg-gray-50 border border-gray-100">
              <div className="text-[11px] text-gray-500">Webhook প্রস্তুতি</div>
              <div
                className={`text-xs font-bold mt-1 ${
                  webhookHealth?.metaVerifyTokenConfigured &&
                  webhookHealth?.metaAppSecretConfigured &&
                  webhookHealth?.adminFirestoreConfigured
                    ? 'text-emerald-700'
                    : 'text-amber-700'
                }`}
              >
                {webhookHealth?.metaVerifyTokenConfigured &&
                webhookHealth?.metaAppSecretConfigured &&
                webhookHealth?.adminFirestoreConfigured
                  ? 'সম্পূর্ণ প্রস্তুত'
                  : 'কনফিগারেশন বাকি'}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {webhookHealth?.webhookUrl && (
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(webhookHealth.webhookUrl);
                  showToast('Messenger Webhook URL কপি করা হয়েছে!');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700"
              >
                <Copy size={13} />
                Webhook URL কপি
              </button>
            )}
            <AppLink
              to="/dashboard/conversations"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#FBCBB0] bg-[#FFF5EE] hover:bg-[#FDE7D8] text-xs font-semibold text-[#D9571A]"
            >
              ইনবক্স দেখুন
            </AppLink>
          </div>
        </div>
      )}

      {/* Main Responsive Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Interactive Live SalesPilot Groq AI Chat Training Console */}
        <section className="xl:col-span-6 bg-white rounded-2xl border border-gray-200/90 flex flex-col min-h-[580px]">
          {/* Segmented Mode Toggle: টেস্ট | শেখান */}
          <div className="p-3 border-b border-gray-100">
            <div className="grid grid-cols-2 p-1 bg-gray-100 rounded-xl text-sm font-semibold">
              <button
                type="button"
                onClick={() => {
                  setMode('test');
                  setErrorMsg('');
                }}
                className={`relative py-2 rounded-lg inline-flex items-center justify-center gap-2 transition-colors ${
                  mode === 'test' ? 'text-gray-900' : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                {mode === 'test' && (
                  <motion.span
                    layoutId="ai-agent-mode-pill"
                    transition={MOTION_SPRING}
                    className="absolute inset-0 rounded-lg bg-white shadow-xs"
                  />
                )}
                <Smartphone size={15} className="relative z-10" />
                <span className="relative z-10">টেস্ট</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('teach');
                  setErrorMsg('');
                }}
                className={`relative py-2 rounded-lg inline-flex items-center justify-center gap-2 transition-colors ${
                  mode === 'teach' ? 'text-gray-900' : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                {mode === 'teach' && (
                  <motion.span
                    layoutId="ai-agent-mode-pill"
                    transition={MOTION_SPRING}
                    className="absolute inset-0 rounded-lg bg-white shadow-xs"
                  />
                )}
                <GraduationCap size={16} className="relative z-10" />
                <span className="relative z-10">শেখান</span>
              </button>
            </div>
          </div>

          {/* Chat Feed */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
            {activeList.map((item) => (
              <motion.div
                key={item.id}
                initial={{ opacity: 0, y: 10, scale: 0.985 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ duration: 0.22, ease: MOTION_EASE }}
                className={`flex flex-col ${
                  item.sender === 'merchant' ? 'items-end' : 'items-start'
                }`}
              >
                <div
                  className={`max-w-[90%] px-4 py-3 text-[14.5px] leading-relaxed rounded-2xl whitespace-pre-line ${
                    item.sender === 'merchant'
                      ? 'bg-white border border-gray-200 text-gray-900 rounded-tr-sm'
                      : 'bg-[#F4F4F6] text-gray-800 rounded-tl-sm'
                  }`}
                >
                  {item.text}
                </div>
                <span className="text-[11px] text-gray-400 mt-1 px-1">{item.timestamp}</span>
              </motion.div>
            ))}

            {loading && (
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                className="flex flex-col items-start"
              >
                <div className="px-4 py-3 rounded-2xl rounded-tl-sm bg-[#F4F4F6]">
                  <TypingIndicator
                    label={mode === 'teach' ? 'AI নীতিমালা বিশ্লেষণ করছে...' : 'AI উত্তর লিখছে...'}
                  />
                </div>
              </motion.div>
            )}

            {errorMsg && (
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 space-y-2"
              >
                <div className="flex items-start gap-2">
                  <AlertCircle size={15} className="shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
                {lastFailedPrompt && (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void handleSend(lastFailedPrompt)}
                    className="px-2.5 py-1 rounded-lg bg-white border border-rose-200 text-rose-700 font-semibold hover:bg-rose-100/60"
                  >
                    আবার চেষ্টা করুন
                  </button>
                )}
              </motion.div>
            )}

            <AnimatePresence>
              {pendingOrder && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.96, y: 8 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96, y: -6 }}
                  transition={{ duration: 0.22, ease: MOTION_EASE }}
                  className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-2.5"
                >
                  <div className="flex items-center gap-2 text-sm font-bold text-emerald-800">
                    <CheckCircle2 size={16} />
                    <span>অর্ডার তথ্য শনাক্ত হয়েছে!</span>
                  </div>
                  <div className="text-xs text-emerald-900 space-y-0.5">
                    <div>নাম: {pendingOrder.customerName}</div>
                    <div>ফোন: {pendingOrder.phone}</div>
                    <div>ঠিকানা: {pendingOrder.address}</div>
                    <div>
                      পণ্য: {pendingOrder.productName} × {pendingOrder.quantity}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleSaveExtractedOrder}
                    className="px-4 py-2 rounded-xl bg-[#059669] hover:bg-emerald-700 text-white text-xs font-semibold"
                  >
                    অর্ডার টেবিলে সংরক্ষণ করুন
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
            <div ref={chatEndRef} />

            {/* Quick Prompt Chips */}
            {mode === 'teach' ? (
              <div className="pt-2 flex flex-wrap gap-2">
                <AppLink
                  to="/dashboard/products"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-gray-200 bg-white hover:bg-gray-50 text-sm font-medium text-gray-700"
                >
                  <Plus size={15} />
                  আরেকটা প্রোডাক্ট যোগ করুন
                </AppLink>
                <button
                  type="button"
                  onClick={() => {
                    setTrainingItems([]);
                    setErrorMsg('');
                    showToast('ট্রেনিং হিস্ট্রি রিসেট হয়েছে।', 'info');
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-gray-200 bg-white hover:bg-gray-50 text-sm font-medium text-gray-700"
                >
                  <RotateCcw size={14} />
                  আবার শুরু করুন
                </button>
              </div>
            ) : (
              <div className="pt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setDraft('Electric kettle tar dam koto? Mirpur delivery charge koto?')}
                  className="px-3 py-1.5 rounded-full border border-gray-200 bg-white hover:bg-gray-50 text-xs font-medium text-gray-700"
                >
                  “Electric kettle tar dam koto?”
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setDraft('Ami 1 piece Prestige Electric Kettle order korbo. Name: Arif, Phone: 01712345678, Address: Dhanmondi 15, Dhaka.')
                  }
                  className="px-3 py-1.5 rounded-full border border-gray-200 bg-white hover:bg-gray-50 text-xs font-medium text-gray-700"
                >
                  অর্ডার টেস্ট করুন
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    setTestMessages([
                      {
                        id: `ts_${Date.now()}`,
                        sender: 'ai',
                        text: aiConfig.welcomeMessage,
                        timestamp: 'এখন',
                      },
                    ]);
                    setPendingOrder(null);
                    setErrorMsg('');
                    setLastFailedPrompt(null);
                    showToast('টেস্ট চ্যাট রিসেট হয়েছে।', 'info');
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full border border-gray-200 bg-white hover:bg-gray-50 text-xs font-medium text-gray-700 disabled:opacity-50"
                >
                  <RotateCcw size={13} />
                  চ্যাট ক্লিয়ার
                </button>
              </div>
            )}
          </div>

          {/* Composer Bar */}
          <div className="p-3.5 border-t border-gray-100">
            <div className="flex items-center gap-2 border border-gray-200 rounded-2xl bg-white px-3 py-2 focus-within:border-[#D9571A]">
              <button
                type="button"
                onClick={() => showToast('ফাইল আপলোড পরবর্তী ধাপে সক্রিয় হবে।', 'info')}
                className="text-gray-400 hover:text-gray-600 p-1"
                aria-label="Attach file"
              >
                <Paperclip size={18} />
              </button>
              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleSend();
                }}
                placeholder={
                  mode === 'teach'
                    ? 'আপনার ব্যবসার কথা লিখুন...'
                    : 'কাস্টমার হিসেবে একটি প্রশ্ন লিখুন...'
                }
                className="flex-1 text-sm bg-transparent outline-none text-gray-900 placeholder:text-gray-400"
              />
              <button
                type="button"
                disabled={loading || !draft.trim()}
                onClick={() => void handleSend()}
                aria-label="Send"
                className={`w-9 h-9 rounded-xl inline-flex items-center justify-center transition-colors ${
                  draft.trim() && !loading
                    ? 'bg-[#D9571A] text-white hover:bg-[#B8420E]'
                    : 'bg-gray-100 text-gray-400 cursor-not-allowed'
                }`}
              >
                {loading ? <Loader2 size={16} className="animate-spin" /> : <ArrowUp size={18} />}
              </button>
            </div>
            <p className="text-[11px] text-gray-400 text-center mt-2">
              আপনার প্রোডাক্ট ক্যাটালগ ও নীতিমালা ব্যবহার করে রিয়েল-টাইম AI রিপ্লাই তৈরি হয়।
            </p>
          </div>
        </section>

        {/* Full Configurable AI Agent Settings Panel */}
        <form
          onSubmit={handleSaveSettings}
          className="xl:col-span-6 bg-white rounded-2xl border border-gray-200/90 p-5 sm:p-6 space-y-5"
        >
          <div className="border-b border-gray-100 pb-3.5">
            <h2 className="text-lg font-bold text-gray-900">AI Agent সেটিংস</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              প্রাকৃতিক বাংলা, বাংলিশ ও ইংরেজি কথোপকথন এবং অর্ডার সংগ্রহের নিয়ম নির্ধারণ করুন।
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1.5">
                AI রেসপন্স ভাষা
              </label>
              <select
                value={aiConfig.language}
                onChange={(e) =>
                  setAiConfig({
                    ...aiConfig,
                    language: e.target.value as typeof aiConfig.language,
                  })
                }
                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-50/50 text-sm outline-none focus:border-[#D9571A]"
              >
                <option value="bn_en_banglish">বাংলা, বাংলিশ ও ইংরেজি (অটো)</option>
                <option value="bn_only">শুধুমাত্র বাংলা</option>
                <option value="en_only">শুধুমাত্র ইংরেজি</option>
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1.5">
                কথা বলার ধরন (Tone)
              </label>
              <select
                value={aiConfig.tone}
                onChange={(e) =>
                  setAiConfig({
                    ...aiConfig,
                    tone: e.target.value as typeof aiConfig.tone,
                  })
                }
                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-50/50 text-sm outline-none focus:border-[#D9571A]"
              >
                <option value="friendly">বন্ধুত্বপূর্ণ ও আন্তরিক</option>
                <option value="professional">পেশাদার ও সংক্ষিপ্ত</option>
                <option value="sales_focused">বিক্রয়মুখী (Sales-Focused)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">
              ওয়েলকাম মেসেজ
            </label>
            <textarea
              rows={2}
              value={aiConfig.welcomeMessage}
              onChange={(e) => setAiConfig({ ...aiConfig, welcomeMessage: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-50/50 text-sm outline-none focus:bg-white focus:border-[#D9571A]"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">
              ব্যবসার সংক্ষিপ্ত পরিচিতি
            </label>
            <textarea
              rows={2}
              value={aiConfig.businessSummary}
              onChange={(e) => setAiConfig({ ...aiConfig, businessSummary: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-50/50 text-sm outline-none focus:bg-white focus:border-[#D9571A]"
            />
          </div>

          {/* Toggle Groups */}
          <div className="divide-y divide-gray-100 border border-gray-100 rounded-xl overflow-hidden">
            <div className="px-4 py-3 flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-gray-900">স্বয়ংক্রিয় অর্ডার সংগ্রহ</div>
                <div className="text-xs text-gray-500">নাম, ফোন নম্বর ও ঠিকানা চাইবে</div>
              </div>
              <ToggleSwitch
                checked={aiConfig.autoCollectOrder}
                onChange={(val) => setAiConfig({ ...aiConfig, autoCollectOrder: val })}
                tone="orange"
                size="sm"
              />
            </div>
            <div className="px-4 py-3 flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-gray-900">হিউম্যান টেকওভার সাপোর্ট</div>
                <div className="text-xs text-gray-500">আপনি রিপ্লাই দিলে AI নিজে থেকে থামবে</div>
              </div>
              <ToggleSwitch
                checked={aiConfig.humanTakeoverEnabled}
                onChange={(val) => setAiConfig({ ...aiConfig, humanTakeoverEnabled: val })}
                tone="orange"
                size="sm"
              />
            </div>
            <div className="px-4 py-3 flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-gray-900">অটো ফলো-আপ মেসেজ</div>
                <div className="text-xs text-gray-500">৫ মিনিট পর কাস্টমারের খোঁজ নেওয়া</div>
              </div>
              <ToggleSwitch
                checked={aiConfig.followUpEnabled}
                onChange={(val) => setAiConfig({ ...aiConfig, followUpEnabled: val })}
                tone="emerald"
                size="sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">
              অটো-রিপ্লাই বিলম্ব (Reply Delay)
            </label>
            <select
              value={String(aiConfig.autoReplyDelaySec ?? 0)}
              onChange={(e) =>
                setAiConfig({
                  ...aiConfig,
                  autoReplyDelaySec: Number(e.target.value) || 0,
                })
              }
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-50/50 text-sm outline-none focus:border-[#D9571A]"
            >
              <option value="0">তাৎক্ষণিক (0 সেকেন্ড)</option>
              <option value="2">২ সেকেন্ড (স্বাভাবিক)</option>
              <option value="4">৪ সেকেন্ড</option>
              <option value="6">৬ সেকেন্ড</option>
              <option value="8">৮ সেকেন্ড</option>
              <option value="15">১৫ সেকেন্ড</option>
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">
              হিউম্যান টেকওভার কিওয়ার্ড (কমা দিয়ে আলাদা করুন)
            </label>
            <input
              type="text"
              value={aiConfig.takeoverKeywords}
              onChange={(e) => setAiConfig({ ...aiConfig, takeoverKeywords: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 bg-gray-50/50 text-sm outline-none focus:bg-white focus:border-[#D9571A]"
            />
          </div>

          <button
            type="submit"
            className={`w-full inline-flex items-center justify-center gap-2 py-3 rounded-xl text-white text-sm font-semibold transition-colors ${
              savedNotice ? 'bg-[#059669] hover:bg-emerald-700' : 'bg-[#D9571A] hover:bg-[#B8420E]'
            }`}
          >
            {savedNotice ? <CheckCircle2 size={16} /> : <Save size={16} />}
            {savedNotice ? 'সংরক্ষিত হয়েছে!' : 'সেটিংস সংরক্ষণ করুন'}
          </button>
        </form>
      </div>
    </div>
  );
}
