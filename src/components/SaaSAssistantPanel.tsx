import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  AlertCircle,
  ChevronDown,
  Loader2,
  LogIn,
  MessageSquare,
  RotateCcw,
  Send,
  Ticket,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { isPrimaryAdminEmail } from '../services/adminClient';
import { AppLink } from './AppLink';
import {
  MOTION_EASE,
  MOTION_SPRING,
  TypingIndicator,
} from './motion/MotionPrimitives';
import {
  ASSISTANT_WELCOME_MESSAGE_BN,
  fetchAssistantHistory,
  fetchTenantSupportRequests,
  resetAssistantHistory,
  streamAssistantChat,
  type AssistantChatMessage,
  type AssistantUsageStats,
  type SupportRequestTicket,
} from '../services/assistantClient';

const ASSISTANT_ICON_SRC = '/assets/aistudio/image_a06f3b40.png';

const QUICK_PROMPTS_BN = [
  'আমার বর্তমান ক্রেডিট ব্যালেন্স ও প্যাকেজ দেখাও',
  'কোন কোন সাবস্ক্রিপশন প্যাকেজ আছে ও দাম কত?',
  'Facebook Page ও Webhook কীভাবে সেটআপ করবো?',
  'মানব সাপোর্ট টিমের জন্য একটি টিকিট খুলুন',
];

const QUICK_PROMPTS_EN = [
  'Show my current credit balance and plan',
  'What subscription plans and prices are available?',
  'How do I connect my Facebook Page & Webhook?',
  'Create a human support ticket for my account',
];

const LOGGED_OUT_FAQS_BN = [
  {
    q: 'SalesPilot AI কীভাবে কাজ করে?',
    a: 'আপনার Facebook Page ও Instagram-এ আসা কাস্টমার মেসেজ ও কমেন্টের ২৪/৭ বাংলা, ইংরেজি ও বাংলিশে উত্তর দেয়, পণ্যের দাম ও স্টক জানায় এবং অর্ডার কনফার্ম করে ড্যাশবোর্ডে সেভ করে।',
  },
  {
    q: 'শুরু করতে কী কী লাগবে?',
    a: 'লগইন করার পর ড্যাশবোর্ডের Pages মেনু থেকে আপনার Facebook Page সংযুক্ত করুন, Products-এ পণ্য যোগ করুন এবং AI Agent চালু করুন।',
  },
  {
    q: 'ক্রেডিট ও পেমেন্ট সিস্টেম কেমন?',
    a: 'নতুন অ্যাকাউন্টে ফ্রি ক্রেডিট থাকে। পরবর্তীতে Dashboard → Billing থেকে UddoktaPay বা bKash-এর মাধ্যমে যেকোনো সময় ক্রেডিট রিচার্জ করতে পারবেন।',
  },
];

const LOGGED_OUT_FAQS_EN = [
  {
    q: 'How does SalesPilot AI work?',
    a: 'It replies 24/7 to your Facebook Messenger and Instagram customer messages in Bengali, English, or Banglish, shares product prices/stock, and captures confirmed orders.',
  },
  {
    q: 'What do I need to get started?',
    a: 'Sign in, connect your Facebook Page from Dashboard → Pages, add your products, and enable your AI Sales Agent.',
  },
  {
    q: 'How do credits and billing work?',
    a: 'You can top up credits anytime via UddoktaPay or bKash inside Dashboard → Billing.',
  },
];

function formatTicketStatus(status: SupportRequestTicket['status'], language: 'bn' | 'en'): string {
  if (language === 'bn') {
    if (status === 'resolved') return 'সমাধান হয়েছে';
    if (status === 'in_progress') return 'কাজ চলছে';
    return 'খোলা';
  }
  if (status === 'resolved') return 'Resolved';
  if (status === 'in_progress') return 'In Progress';
  return 'Open';
}

export function SaaSAssistantPanel() {
  const { user, route, language, showToast } = useApp();
  const reducedMotion = useReducedMotion();

  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'chat' | 'tickets'>('chat');
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);

  const [messages, setMessages] = useState<AssistantChatMessage[]>([]);
  const [tickets, setTickets] = useState<SupportRequestTicket[]>([]);
  const [quota, setQuota] = useState<AssistantUsageStats>({
    dailyUsed: 0,
    dailyLimit: 50,
    monthlyUsed: 0,
    monthlyLimit: 500,
    quotaExceeded: false,
  });
  const [assistantEnabled, setAssistantEnabled] = useState(true);
  const [maintenanceMode, setMaintenanceMode] = useState(false);

  const [loading, setLoading] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [sending, setSending] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);
  const [input, setInput] = useState('');

  const listEndRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const sendingRef = useRef(false);

  const hasMobileBottomBar = Boolean(
    user && route.startsWith('/dashboard') && route !== '/dashboard/admin'
  );

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setErrorText(null);
    setErrorCode(null);
    try {
      const [historyRes, ticketsRes] = await Promise.all([
        fetchAssistantHistory(user),
        fetchTenantSupportRequests(user).catch(() => [] as SupportRequestTicket[]),
      ]);
      setMessages(historyRes.messages);
      setQuota(historyRes.quota);
      setAssistantEnabled(historyRes.assistantEnabled);
      setMaintenanceMode(historyRes.maintenanceMode);
      setTickets(ticketsRes);
    } catch (err) {
      setErrorText(
        err instanceof Error
          ? err.message
          : language === 'bn'
          ? 'সহায়ক চ্যাট লোড করা যায়নি।'
          : 'Failed to load assistant chat.'
      );
    } finally {
      setLoading(false);
    }
  }, [user, language]);

  useEffect(() => {
    if (!user) {
      setMessages([]);
      setTickets([]);
      setErrorText(null);
      setErrorCode(null);
      return;
    }
    void loadData();
    return () => {
      abortRef.current?.abort();
    };
  }, [user?.uid, loadData]);

  useEffect(() => {
    if (isOpen) {
      listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [isOpen, messages, streamingText, sending]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  const sendMessage = useCallback(
    async (rawText: string) => {
      if (!user || sending || sendingRef.current) return;
      const trimmed = rawText.trim();
      if (!trimmed) return;

      sendingRef.current = true;
      setActiveTab('chat');
      setErrorText(null);
      setErrorCode(null);
      setLastFailedPrompt(null);
      setInput('');
      setStreamingText('');
      setSending(true);

      const localUserId = `local_u_${Date.now()}`;
      const optimisticUserMsg: AssistantChatMessage = {
        messageId: localUserId,
        tenantId: user.uid,
        role: 'user',
        text: trimmed,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, optimisticUserMsg]);

      const controller = new AbortController();
      abortRef.current = controller;
      let streamedAccum = '';

      try {
        await streamAssistantChat({
          user,
          message: trimmed,
          signal: controller.signal,
          onDelta: (delta) => {
            streamedAccum += delta;
            setStreamingText(streamedAccum);
          },
          onDone: (payload) => {
            setStreamingText('');
            setQuota(payload.quota);
            const finalText = payload.replyText || streamedAccum;
            if (finalText) {
              setMessages((prev) => [
                ...prev,
                {
                  messageId: payload.requestId || `local_a_${Date.now()}`,
                  tenantId: user.uid,
                  role: 'assistant',
                  text: finalText,
                  toolsUsed: payload.toolsUsed,
                  createdAt: new Date().toISOString(),
                },
              ]);
            }
            if (payload.ticketCreated) {
              setTickets((prev) => [payload.ticketCreated!, ...prev]);
              showToast(
                language === 'bn'
                  ? `সাপোর্ট টিকিট #${payload.ticketCreated.ticketId.slice(-6)} তৈরি হয়েছে`
                  : `Support ticket #${payload.ticketCreated.ticketId.slice(-6)} created`,
                'info'
              );
            }
          },
          onError: (errPayload) => {
            setStreamingText('');
            setMessages((prev) => prev.filter((m) => m.messageId !== localUserId));
            if (errPayload.quota) {
              setQuota(errPayload.quota);
            }
            setErrorText(errPayload.error);
            setErrorCode(errPayload.errorCode || null);
            setLastFailedPrompt(trimmed);
          },
        });
      } catch (err) {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setStreamingText('');
          setMessages((prev) => prev.filter((m) => m.messageId !== localUserId));
          setErrorText(
            err instanceof Error
              ? err.message
              : language === 'bn'
              ? 'নেটওয়ার্ক ত্রুটি হয়েছে। আবার চেষ্টা করুন।'
              : 'Network error. Please retry.'
          );
          setErrorCode(null);
          setLastFailedPrompt(trimmed);
        }
      } finally {
        sendingRef.current = false;
        setSending(false);
        abortRef.current = null;
      }
    },
    [user, sending, language, showToast]
  );

  const handleReset = async () => {
    if (!user || resetting || sending) return;
    setResetting(true);
    setErrorText(null);
    setErrorCode(null);
    setLastFailedPrompt(null);
    try {
      const res = await resetAssistantHistory(user);
      setMessages([]);
      setStreamingText('');
      if (res.quota) setQuota(res.quota);
      showToast(
        language === 'bn' ? 'সহায়ক চ্যাট রিসেট হয়েছে।' : 'Assistant chat cleared.',
        'info'
      );
    } catch (err) {
      setErrorText(
        err instanceof Error
          ? err.message
          : language === 'bn'
          ? 'চ্যাট রিসেট করা যায়নি।'
          : 'Failed to clear chat.'
      );
    } finally {
      setResetting(false);
    }
  };

  const openTicketCount = useMemo(
    () => tickets.filter((t) => t.status !== 'resolved').length,
    [tickets]
  );

  const quickPrompts = language === 'bn' ? QUICK_PROMPTS_BN : QUICK_PROMPTS_EN;
  const loggedOutFaqs = language === 'bn' ? LOGGED_OUT_FAQS_BN : LOGGED_OUT_FAQS_EN;

  const bottomPositionClass = hasMobileBottomBar
    ? 'bottom-20 lg:bottom-5 right-4 sm:right-5'
    : 'bottom-4 sm:bottom-5 right-4 sm:right-5';

  return (
    <div className={`fixed ${bottomPositionClass} z-[60] flex flex-col items-end pointer-events-none`}>
      <AnimatePresence>
        {isOpen && (
          <motion.section
            key="salespilot-help-assistant-popover"
            role="dialog"
            aria-label="SalesPilot Help Assistant"
            initial={
              reducedMotion
                ? { opacity: 0 }
                : { opacity: 0, scale: 0.88, y: 18 }
            }
            animate={
              reducedMotion
                ? { opacity: 1 }
                : { opacity: 1, scale: 1, y: 0 }
            }
            exit={
              reducedMotion
                ? { opacity: 0 }
                : { opacity: 0, scale: 0.9, y: 14 }
            }
            transition={MOTION_SPRING}
            style={{ transformOrigin: 'bottom right' }}
            className="pointer-events-auto mb-3 w-[calc(100vw-2rem)] sm:w-[376px] h-[min(560px,calc(100dvh-7.5rem))] bg-white rounded-2xl border border-gray-200 shadow-[0_20px_50px_rgba(15,23,42,0.18)] flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="px-4 py-3 border-b border-gray-200/80 flex items-center justify-between gap-2 shrink-0 bg-white">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-full border border-gray-200 bg-white overflow-hidden flex items-center justify-center shrink-0">
                  <img
                    src={ASSISTANT_ICON_SRC}
                    alt="Help Assistant"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-gray-900 truncate">
                    {language === 'bn' ? 'SalesPilot হেল্প অ্যাসিস্ট্যান্ট' : 'SalesPilot Help Assistant'}
                  </div>
                  <div className="text-[11px] text-gray-500 tabular-nums truncate">
                    {user
                      ? language === 'bn'
                        ? `দৈনিক ${quota.dailyUsed}/${quota.dailyLimit} · মাসিক ${quota.monthlyUsed}/${quota.monthlyLimit}`
                        : `Daily ${quota.dailyUsed}/${quota.dailyLimit} · Monthly ${quota.monthlyUsed}/${quota.monthlyLimit}`
                      : language === 'bn'
                      ? 'সাবস্ক্রিপশন, সেটআপ ও সাপোর্ট সহায়তা'
                      : 'Setup, subscription & support guide'}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {user && messages.length > 0 && (
                  <button
                    type="button"
                    onClick={handleReset}
                    disabled={resetting || sending}
                    title={language === 'bn' ? 'নতুন চ্যাট' : 'New chat'}
                    aria-label={language === 'bn' ? 'নতুন চ্যাট' : 'New chat'}
                    className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-800 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D9571A]"
                  >
                    <RotateCcw size={15} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  aria-label={language === 'bn' ? 'হেল্প অ্যাসিস্ট্যান্ট বন্ধ করুন' : 'Close Help Assistant'}
                  className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D9571A]"
                >
                  <X size={17} />
                </button>
              </div>
            </div>

            {/* Sub-navigation when signed in */}
            {user && (
              <div className="px-3 py-2 border-b border-gray-100 flex items-center gap-1 bg-gray-50/70 shrink-0">
                <button
                  type="button"
                  onClick={() => setActiveTab('chat')}
                  className={`relative flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                    activeTab === 'chat' ? 'text-gray-900' : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  {activeTab === 'chat' && (
                    <motion.span
                      layoutId="assistant-bottom-right-tab"
                      transition={MOTION_SPRING}
                      className="absolute inset-0 rounded-lg bg-white border border-gray-200 shadow-xs"
                    />
                  )}
                  <MessageSquare size={13} className="relative z-10" />
                  <span className="relative z-10">
                    {language === 'bn' ? 'সাহায্য চ্যাট' : 'Help Chat'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('tickets')}
                  className={`relative flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap tabular-nums ${
                    activeTab === 'tickets' ? 'text-gray-900' : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  {activeTab === 'tickets' && (
                    <motion.span
                      layoutId="assistant-bottom-right-tab"
                      transition={MOTION_SPRING}
                      className="absolute inset-0 rounded-lg bg-white border border-gray-200 shadow-xs"
                    />
                  )}
                  <Ticket size={13} className="relative z-10" />
                  <span className="relative z-10">
                    {language === 'bn'
                      ? `টিকিট (${openTicketCount})`
                      : `Tickets (${openTicketCount})`}
                  </span>
                </button>
              </div>
            )}

            {/* Body */}
            {!user ? (
              <div className="flex-1 overflow-y-auto p-4 flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-gray-200/90 text-[13px] text-gray-800 leading-relaxed">
                    {ASSISTANT_WELCOME_MESSAGE_BN}
                  </div>

                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold text-gray-500 px-0.5">
                      {language === 'bn' ? 'সাধারণ প্রশ্নোত্তর' : 'Quick answers'}
                    </div>
                    {loggedOutFaqs.map((item, idx) => {
                      const expanded = openFaqIndex === idx;
                      return (
                        <div
                          key={item.q}
                          className="rounded-xl border border-gray-200 bg-white overflow-hidden"
                        >
                          <button
                            type="button"
                            onClick={() => setOpenFaqIndex(expanded ? null : idx)}
                            className="w-full px-3 py-2.5 text-left flex items-center justify-between gap-2 text-xs font-semibold text-gray-800 hover:bg-gray-50 transition-colors"
                          >
                            <span>{item.q}</span>
                            <ChevronDown
                              size={14}
                              className={`shrink-0 text-gray-400 transition-transform duration-200 ${
                                expanded ? 'rotate-180' : ''
                              }`}
                            />
                          </button>
                          <AnimatePresence initial={false}>
                            {expanded && (
                              <motion.div
                                initial={{ height: 0, opacity: 0 }}
                                animate={{ height: 'auto', opacity: 1 }}
                                exit={{ height: 0, opacity: 0 }}
                                transition={{ duration: 0.2, ease: MOTION_EASE }}
                                className="overflow-hidden"
                              >
                                <p className="px-3 pb-3 text-xs text-gray-600 leading-relaxed border-t border-gray-100 pt-2">
                                  {item.a}
                                </p>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="pt-2 border-t border-gray-100 space-y-2.5">
                  <p className="text-xs text-gray-500 leading-relaxed">
                    {language === 'bn'
                      ? 'আপনার অ্যাকাউন্টের ক্রেডিট, সাবস্ক্রিপশন ও সরাসরি AI সহায়তা পেতে লগইন করুন।'
                      : 'Sign in to chat live about your credits, plan, setup, or support tickets.'}
                  </p>
                  <div className="flex items-center gap-2">
                    <AppLink
                      to="/login"
                      onClick={() => setIsOpen(false)}
                      className="flex-1 inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold whitespace-nowrap transition-colors"
                    >
                      <LogIn size={16} />
                      <span>{language === 'bn' ? 'লগইন করুন' : 'Sign In'}</span>
                    </AppLink>
                    <AppLink
                      to="/register"
                      onClick={() => setIsOpen(false)}
                      className="inline-flex items-center justify-center min-h-[44px] px-4 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-gray-800 text-sm font-semibold whitespace-nowrap transition-colors"
                    >
                      {language === 'bn' ? 'নতুন অ্যাকাউন্ট' : 'Register'}
                    </AppLink>
                  </div>
                </div>
              </div>
            ) : activeTab === 'tickets' ? (
              <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
                {tickets.length === 0 ? (
                  <div className="py-12 px-4 text-center space-y-2">
                    <Ticket size={24} className="mx-auto text-gray-400" />
                    <p className="text-sm font-medium text-gray-700">
                      {language === 'bn'
                        ? 'এখনো কোনো সাপোর্ট বা আপগ্রেড টিকিট নেই'
                        : 'No support or upgrade tickets yet'}
                    </p>
                    <p className="text-xs text-gray-500">
                      {language === 'bn'
                        ? 'চ্যাটে লিখলে Assistant আপনার জন্য সরাসরি টিকিট তৈরি করে দেবে।'
                        : 'Ask in Help Chat to create a support or plan upgrade ticket.'}
                    </p>
                  </div>
                ) : (
                  tickets.map((t) => (
                    <div
                      key={t.ticketId}
                      className="p-3 rounded-xl border border-gray-200 bg-gray-50/50 space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-semibold text-gray-900 leading-snug">
                          {t.subject}
                        </span>
                        <span
                          className={`text-[11px] font-semibold shrink-0 ${
                            t.status === 'resolved'
                              ? 'text-emerald-700'
                              : t.status === 'in_progress'
                              ? 'text-amber-700'
                              : 'text-[#D9571A]'
                          }`}
                        >
                          {formatTicketStatus(t.status, language)}
                        </span>
                      </div>
                      <p className="text-xs text-gray-600 line-clamp-3">{t.details}</p>
                      {t.adminNote && (
                        <p className="text-[11px] text-gray-700 bg-white border border-gray-200 rounded-lg px-2.5 py-1.5">
                          <span className="font-semibold">Admin:</span> {t.adminNote}
                        </p>
                      )}
                      <div className="text-[11px] text-gray-400 tabular-nums">
                        #{t.ticketId.slice(-6)} · {t.createdAt.slice(0, 10)}
                      </div>
                    </div>
                  ))
                )}
              </div>
            ) : (
              <>
                <div className="flex-1 overflow-y-auto px-3.5 py-3.5 space-y-3">
                  {(!assistantEnabled || maintenanceMode) && (
                    <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-900">
                      {maintenanceMode
                        ? language === 'bn'
                          ? 'সিস্টেম রক্ষণাবেক্ষণ মোডে রয়েছে। Assistant সাময়িকভাবে বন্ধ।'
                          : 'System is under maintenance. Assistant is temporarily paused.'
                        : language === 'bn'
                        ? 'Super Admin দ্বারা AI Help Assistant সাময়িকভাবে বন্ধ রাখা হয়েছে।'
                        : 'AI Help Assistant is currently paused by the administrator.'}
                    </div>
                  )}

                  {loading ? (
                    <div className="space-y-3 py-4">
                      <div className="h-14 rounded-xl bg-gray-100 skeleton-shimmer" />
                      <div className="h-10 rounded-xl bg-gray-100 w-3/4 ml-auto skeleton-shimmer" />
                      <div className="h-16 rounded-xl bg-gray-100 skeleton-shimmer" />
                    </div>
                  ) : (
                    <>
                      <div className="p-3 rounded-xl bg-[#F8FAFC] border border-gray-200/90 text-[13px] text-gray-800 leading-relaxed">
                        {ASSISTANT_WELCOME_MESSAGE_BN}
                      </div>

                      {messages.length === 0 && !streamingText && (
                        <div className="space-y-1.5 pt-1">
                          <div className="text-[11px] font-semibold text-gray-500 px-0.5">
                            {language === 'bn' ? 'দ্রুত প্রশ্ন করুন' : 'Quick questions'}
                          </div>
                          <div className="space-y-1.5">
                            {quickPrompts.map((prompt) => (
                              <button
                                key={prompt}
                                type="button"
                                disabled={
                                  sending || !assistantEnabled || maintenanceMode || quota.quotaExceeded
                                }
                                onClick={() => void sendMessage(prompt)}
                                className="w-full text-left px-3 py-2 rounded-xl border border-gray-200 hover:border-[#D9571A]/50 hover:bg-[#FDF2EB]/40 text-xs font-medium text-gray-700 transition-colors disabled:opacity-50"
                              >
                                {prompt}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {messages.map((msg) => (
                        <motion.div
                          key={msg.messageId}
                          initial={{ opacity: 0, y: 10, scale: 0.98 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          transition={{ duration: 0.22, ease: MOTION_EASE }}
                          className={`flex flex-col ${
                            msg.role === 'user' ? 'items-end' : 'items-start'
                          }`}
                        >
                          <div
                            className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed whitespace-pre-wrap break-words ${
                              msg.role === 'user'
                                ? 'bg-[#D9571A] text-white'
                                : 'bg-gray-100 text-gray-900 border border-gray-200/60'
                            }`}
                          >
                            {msg.text}
                          </div>
                          {msg.role === 'assistant' &&
                            msg.toolsUsed &&
                            msg.toolsUsed.length > 0 && (
                              <div className="mt-1 px-1 text-[10px] text-gray-400 truncate max-w-full">
                                {msg.toolsUsed.join(' · ')}
                              </div>
                            )}
                        </motion.div>
                      ))}

                      {sending && (
                        <motion.div
                          initial={{ opacity: 0, y: 8 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ duration: 0.2, ease: MOTION_EASE }}
                          className="flex flex-col items-start"
                        >
                          <div className="max-w-[92%] rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed whitespace-pre-wrap break-words bg-gray-100 text-gray-900 border border-gray-200/60">
                            {streamingText ? (
                              streamingText
                            ) : (
                              <TypingIndicator
                                label={
                                  language === 'bn'
                                    ? 'তথ্য যাচাই ও উত্তর লেখা হচ্ছে...'
                                    : 'Checking & replying...'
                                }
                              />
                            )}
                          </div>
                        </motion.div>
                      )}
                    </>
                  )}

                  {errorText && (
                    <div className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-xs text-rose-800 space-y-2">
                      <div className="flex items-start gap-2">
                        <AlertCircle size={15} className="shrink-0 mt-0.5 text-rose-600" />
                        <span>{errorText}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {lastFailedPrompt && (
                          <button
                            type="button"
                            disabled={sending}
                            onClick={() => void sendMessage(lastFailedPrompt)}
                            className="px-2.5 py-1 rounded-lg bg-white border border-rose-200 text-rose-700 font-semibold hover:bg-rose-100/60"
                          >
                            {language === 'bn' ? 'আবার চেষ্টা করুন' : 'Retry'}
                          </button>
                        )}
                        {user &&
                          isPrimaryAdminEmail(user.email) &&
                          (errorCode === 'GROQ_AUTH_ERROR' ||
                            errorCode === 'GROQ_KEY_MISSING' ||
                            errorCode === 'OPENAI_AUTH_ERROR' ||
                            errorCode === 'OPENAI_KEY_MISSING' ||
                            errorCode === 'GEMINI_AUTH_ERROR' ||
                            errorCode === 'GEMINI_KEY_MISSING') && (
                            <AppLink
                              to="/super-admin/settings"
                              onClick={() => setIsOpen(false)}
                              className="px-2.5 py-1 rounded-lg bg-[#D9571A] text-white font-semibold hover:bg-[#B8420E]"
                            >
                              {language === 'bn' ? 'API ভল্ট ঠিক করুন →' : 'Fix API Vault →'}
                            </AppLink>
                          )}
                      </div>
                    </div>
                  )}

                  <div ref={listEndRef} />
                </div>

                {/* Input Composer */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void sendMessage(input);
                  }}
                  className="p-3 border-t border-gray-200/80 bg-white shrink-0 space-y-2"
                >
                  {quota.quotaExceeded && (
                    <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                      {quota.quotaReason ||
                        (language === 'bn'
                          ? 'আপনার AI Assistant ব্যবহারের সীমা পূর্ণ হয়েছে।'
                          : 'Assistant usage limit reached.')}
                    </div>
                  )}
                  <div className="flex items-end gap-2">
                    <textarea
                      rows={2}
                      value={input}
                      onChange={(e) => setInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          void sendMessage(input);
                        }
                      }}
                      disabled={
                        sending || !assistantEnabled || maintenanceMode || quota.quotaExceeded
                      }
                      placeholder={
                        language === 'bn'
                          ? 'সাবস্ক্রিপশন, ক্রেডিট বা সেটআপ নিয়ে প্রশ্ন লিখুন...'
                          : 'Ask about plans, credits, or setup...'
                      }
                      className="flex-1 resize-none rounded-xl border border-gray-200 bg-gray-50/60 px-3 py-2 text-[13px] text-gray-900 placeholder:text-gray-400 focus:bg-white focus:border-[#D9571A] focus:outline-none disabled:opacity-50"
                    />
                    <button
                      type="submit"
                      disabled={
                        sending ||
                        !input.trim() ||
                        !assistantEnabled ||
                        maintenanceMode ||
                        quota.quotaExceeded
                      }
                      aria-label={language === 'bn' ? 'পাঠান' : 'Send'}
                      className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white transition-colors disabled:opacity-40 shrink-0"
                    >
                      {sending ? <Loader2 size={17} className="animate-spin" /> : <Send size={17} />}
                    </button>
                  </div>
                  <div className="text-[10.5px] text-gray-400 text-center">
                    {language === 'bn'
                      ? 'এই সহায়ক চ্যাট আপনার Messenger AI ক্রেডিট কাটে না'
                      : 'Does not consume Messenger Sales Agent credits'}
                  </div>
                </form>
              </>
            )}
          </motion.section>
        )}
      </AnimatePresence>

      {/* Bottom-Right Animated Launcher Button (Only location, visible both logged in and logged out) */}
      <motion.div
        initial={reducedMotion ? false : { opacity: 0, scale: 0.72, y: 18 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={MOTION_SPRING}
        className="pointer-events-auto relative"
      >
        {!isOpen && !reducedMotion && (
          <motion.span
            aria-hidden="true"
            animate={{ scale: [1, 1.18, 1], opacity: [0.42, 0, 0.42] }}
            transition={{ duration: 2.6, repeat: Infinity, ease: 'easeInOut' }}
            className="absolute inset-0 rounded-full bg-[#D9571A]/30 pointer-events-none"
          />
        )}
        <motion.button
          type="button"
          onClick={() => setIsOpen((prev) => !prev)}
          whileHover={reducedMotion ? undefined : { scale: 1.07, y: -2 }}
          whileTap={reducedMotion ? undefined : { scale: 0.94 }}
          aria-expanded={isOpen}
          aria-label={
            isOpen
              ? language === 'bn'
                ? 'হেল্প অ্যাসিস্ট্যান্ট বন্ধ করুন'
                : 'Close Help Assistant'
              : language === 'bn'
              ? 'হেল্প অ্যাসিস্ট্যান্ট খুলুন'
              : 'Open Help Assistant'
          }
          title={language === 'bn' ? 'SalesPilot হেল্প অ্যাসিস্ট্যান্ট' : 'SalesPilot Help Assistant'}
          className="relative w-14 h-14 rounded-full bg-white border border-gray-200/90 shadow-[0_12px_30px_rgba(15,23,42,0.18)] flex items-center justify-center overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D9571A] focus-visible:ring-offset-2"
        >
          <AnimatePresence mode="wait" initial={false}>
            {isOpen ? (
              <motion.span
                key="assistant-close-icon"
                initial={reducedMotion ? { opacity: 0 } : { opacity: 0, rotate: -90, scale: 0.7 }}
                animate={reducedMotion ? { opacity: 1 } : { opacity: 1, rotate: 0, scale: 1 }}
                exit={reducedMotion ? { opacity: 0 } : { opacity: 0, rotate: 90, scale: 0.7 }}
                transition={{ duration: 0.18, ease: MOTION_EASE }}
                className="w-full h-full flex items-center justify-center bg-[#D9571A] text-white"
              >
                <X size={22} />
              </motion.span>
            ) : (
              <motion.span
                key="assistant-open-icon"
                initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.75 }}
                animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
                exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.75 }}
                transition={{ duration: 0.18, ease: MOTION_EASE }}
                className="w-full h-full p-1.5 flex items-center justify-center bg-white"
              >
                <img
                  src={ASSISTANT_ICON_SRC}
                  alt="Help Assistant"
                  className="w-full h-full object-contain"
                />
              </motion.span>
            )}
          </AnimatePresence>
        </motion.button>
      </motion.div>
    </div>
  );
}
