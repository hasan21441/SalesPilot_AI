import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowLeft,
  Bot,
  Clock,
  Globe,
  Headphones,
  Loader2,
  MailWarning,
  MapPin,
  MessageCircle,
  MessageSquare,
  Phone,
  RefreshCw,
  Search,
  Send,
  ShoppingBag,
  Sparkles,
  Ticket,
  Wifi,
} from 'lucide-react';
import { ChannelGlyph } from '../components/ChannelGlyph';
import { AppLink } from '../components/AppLink';
import {
  LivePulseDot,
  MOTION_EASE,
  MOTION_SPRING,
  TypingIndicator,
} from '../components/motion/MotionPrimitives';
import { useApp } from '../context/AppContext';
import { generateLiveAIReply } from '../services/aiClient';
import {
  listLiveConversationMessages,
  listLiveConversations,
  sendManualMessengerReply,
  toggleConversationAI,
  type LiveMessengerConversation,
  type LiveMessengerMessage,
} from '../services/messengerClient';
import { fetchInstagramAccountsStatus } from '../services/metaService';
import type { ConnectedInstagramAccount } from '../types/meta';
import type { ChannelType, ChatMessage, ConversationThread } from '../types/saas';

type InboxTab = 'all' | 'messages' | 'pending' | 'tickets' | 'comments';

interface EnrichedChatMessage extends ChatMessage {
  aiGenerated?: boolean;
  deliveryStatus?: 'received' | 'sent' | 'failed' | 'pending';
  errorCode?: string;
  orderCreatedId?: string;
  timestampIso?: string;
}

interface EnrichedThread extends ConversationThread {
  livePageId?: string;
  aiEnabled?: boolean;
  pauseReason?: '' | 'human_takeover' | 'manual_pause' | 'global_disabled' | 'insufficient_credits';
  humanTakeoverUntil?: string;
  liveMessages?: EnrichedChatMessage[];
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'FC';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function formatTimeBn(iso: string): string {
  if (!iso) return 'এখন';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'এখন';
  return d.toLocaleTimeString('bn-BD', { hour: '2-digit', minute: '2-digit' });
}

function formatTakeoverCountdown(untilIso: string | undefined, nowMs: number): string | null {
  if (!untilIso) return null;
  const untilMs = Date.parse(untilIso);
  if (!Number.isFinite(untilMs) || untilMs <= nowMs) return null;
  const diffSec = Math.max(0, Math.ceil((untilMs - nowMs) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function ConversationsView() {
  const {
    user,
    isCloudSynced,
    tenant,
    facebookPages,
    conversations,
    setConversations,
    orders,
    products,
    knowledgeBase,
    aiConfig,
    showToast,
  } = useApp();

  const isLiveMode = Boolean(user && isCloudSynced);
  const [activeTab, setActiveTab] = useState<InboxTab>('messages');
  const [platformFilter, setPlatformFilter] = useState<'all' | ChannelType>('all');
  const [selectedPageId, setSelectedPageId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string>(conversations[0]?.id || '');
  const [mobileShowChat, setMobileShowChat] = useState(false);
  const [replyDraft, setReplyDraft] = useState('');
  const [aiDrafting, setAiDrafting] = useState(false);
  const [sendingReply, setSendingReply] = useState(false);
  const [togglingAI, setTogglingAI] = useState(false);

  // Live Firestore state (signed-in tenants only)
  const [liveConversations, setLiveConversations] = useState<LiveMessengerConversation[]>([]);
  const [liveMessagesMap, setLiveMessagesMap] = useState<Record<string, LiveMessengerMessage[]>>({});
  const [instagramAccounts, setInstagramAccounts] = useState<ConnectedInstagramAccount[]>([]);
  const [loadingLive, setLoadingLive] = useState(false);
  const [liveError, setLiveError] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const refreshLiveConversations = useCallback(async (opts?: { silent?: boolean }) => {
    if (!user || !isCloudSynced) return;
    if (!opts?.silent) {
      setLoadingLive(true);
      setLiveError('');
    }
    try {
      const list = await listLiveConversations(user.uid);
      setLiveConversations(list);
      setSelectedId((prev) => {
        if (prev && list.some((c) => c.conversationId === prev)) return prev;
        return list[0]?.conversationId || '';
      });
    } catch {
      if (!opts?.silent) {
        setLiveError('Messenger কথোপকথন লোড করা যায়নি। আবার চেষ্টা করুন।');
      }
    } finally {
      if (!opts?.silent) {
        setLoadingLive(false);
      }
    }
  }, [user, isCloudSynced]);

  useEffect(() => {
    if (isLiveMode && user) {
      void refreshLiveConversations();
      void fetchInstagramAccountsStatus(user)
        .then((res) => setInstagramAccounts(res.accounts || []))
        .catch(() => setInstagramAccounts([]));
    } else {
      setLiveConversations([]);
      setLiveMessagesMap({});
      setInstagramAccounts([]);
      setSelectedId(conversations[0]?.id || '');
    }
  }, [isLiveMode, user?.uid, refreshLiveConversations]);

  // Silent 12s auto-refresh + window focus sync in live mode
  useEffect(() => {
    if (!isLiveMode || !user) return;
    const poll = () => {
      void refreshLiveConversations({ silent: true });
      if (selectedId) {
        void listLiveConversationMessages(user.uid, selectedId)
          .then((msgs) => {
            setLiveMessagesMap((prev) => ({ ...prev, [selectedId]: msgs }));
          })
          .catch(() => {});
      }
    };
    const interval = window.setInterval(poll, 12000);
    const onFocus = () => poll();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, [isLiveMode, user, selectedId, refreshLiveConversations]);

  useEffect(() => {
    if (!isLiveMode || !user || !selectedId) return;
    let active = true;
    void listLiveConversationMessages(user.uid, selectedId)
      .then((msgs) => {
        if (active) {
          setLiveMessagesMap((prev) => ({ ...prev, [selectedId]: msgs }));
        }
      })
      .catch(() => {
        // Keep existing cached messages
      });
    return () => {
      active = false;
    };
  }, [isLiveMode, user, selectedId]);

  const pageMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of facebookPages) {
      if (p.pageId && p.pageName) map.set(p.pageId, p.pageName);
    }
    for (const ig of instagramAccounts) {
      if (ig.igUserId) map.set(ig.igUserId, `@${ig.username || ig.name || 'Instagram'}`);
    }
    return map;
  }, [facebookPages, instagramAccounts]);

  const availablePages = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of facebookPages) {
      if (p.pageId && p.connectionStatus !== 'Disconnected') {
        map.set(p.pageId, p.pageName || `Facebook Page (${p.pageId.slice(-6)})`);
      }
    }
    for (const ig of instagramAccounts) {
      if (ig.igUserId && ig.connectionStatus !== 'Disconnected') {
        map.set(ig.igUserId, `IG: @${ig.username || ig.name || ig.igUserId.slice(-6)}`);
      }
    }
    for (const c of liveConversations) {
      if (c.pageId && !map.has(c.pageId)) {
        const prefix = c.channel === 'instagram' ? 'Instagram' : 'Facebook Page';
        map.set(c.pageId, pageMap.get(c.pageId) || `${prefix} (${c.pageId.slice(-6)})`);
      }
    }
    return Array.from(map.entries()).map(([pageId, pageName]) => ({ pageId, pageName }));
  }, [facebookPages, instagramAccounts, liveConversations, pageMap]);

  const effectiveConversations: EnrichedThread[] = useMemo(() => {
    if (!isLiveMode) {
      return conversations.map((c) => ({
        ...c,
        liveMessages: c.messages,
      }));
    }
    return liveConversations.map((c) => {
      const msgs = liveMessagesMap[c.conversationId] || [];
      const countdown = formatTakeoverCountdown(c.humanTakeoverUntil, nowMs);
      const isTakeover = Boolean(countdown);
      const isPaused = !c.aiEnabled || isTakeover;
      const isIg = c.channel === 'instagram';
      const resolvedPageName =
        pageMap.get(c.pageId) ||
        (c.pageId
          ? `${isIg ? 'Instagram' : 'Facebook Page'} (${c.pageId.slice(-6)})`
          : isIg
            ? 'Instagram'
            : 'Facebook Page');
      return {
        id: c.conversationId,
        tenantId: c.tenantId,
        customerName: c.customerName,
        avatarInitials: getInitials(c.customerName),
        avatarColor: isIg ? 'bg-[#C13584]' : 'bg-[#1877F2]',
        phone: c.phone || 'এখনো পাওয়া যায়নি',
        address: c.address || 'এখনো পাওয়া যায়নি',
        channel: (isIg ? 'instagram' : 'facebook') as ChannelType,
        pageName: resolvedPageName,
        lastMessage: c.lastMessageText || 'কোনো মেসেজ নেই',
        timeLabel: formatTimeBn(c.lastMessageAt),
        unreadCount: c.unreadCount,
        category: c.unreadCount > 0 ? 'pending' : 'messages',
        aiMode: isPaused ? 'human_takeover' : 'active',
        totalOrdersCount: 0,
        totalSpentBdt: 0,
        messages: msgs.map((m) => ({
          id: m.messageId,
          sender: m.senderType === 'ai' ? 'ai' : m.senderType === 'human' ? 'agent' : 'customer',
          text: m.text,
          timestamp: formatTimeBn(m.timestamp),
        })),
        liveMessages: msgs.map((m) => ({
          id: m.messageId,
          sender: m.senderType === 'ai' ? 'ai' : m.senderType === 'human' ? 'agent' : 'customer',
          text: m.text,
          timestamp: formatTimeBn(m.timestamp),
          timestampIso: m.timestamp,
          aiGenerated: m.aiGenerated,
          deliveryStatus: m.deliveryStatus,
          errorCode: m.errorCode,
          orderCreatedId: m.orderCreatedId,
        })),
        livePageId: c.pageId,
        aiEnabled: c.aiEnabled,
        pauseReason: c.pauseReason,
        humanTakeoverUntil: c.humanTakeoverUntil,
      };
    });
  }, [isLiveMode, conversations, liveConversations, liveMessagesMap, nowMs, pageMap]);

  const filtered = useMemo(() => {
    return effectiveConversations.filter((c) => {
      if (platformFilter !== 'all' && c.channel !== platformFilter) return false;
      if (isLiveMode && selectedPageId !== 'all' && c.livePageId !== selectedPageId) return false;
      if (activeTab === 'pending' && c.unreadCount === 0 && c.category !== 'pending') return false;
      if (activeTab === 'tickets' && c.category !== 'tickets') return false;
      if (activeTab === 'comments' && c.category !== 'comments') return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          c.customerName.toLowerCase().includes(q) ||
          c.lastMessage.toLowerCase().includes(q) ||
          c.pageName.toLowerCase().includes(q) ||
          c.phone.includes(q)
        );
      }
      return true;
    });
  }, [effectiveConversations, activeTab, platformFilter, selectedPageId, isLiveMode, searchQuery]);

  const activeThread =
    effectiveConversations.find((c) => c.id === selectedId) || filtered[0] || effectiveConversations[0];

  const activeCountdown = formatTakeoverCountdown(activeThread?.humanTakeoverUntil, nowMs);
  const activeMessageCount = (activeThread?.liveMessages || activeThread?.messages || []).length;

  const isOutside24hWindow = useMemo(() => {
    if (!isLiveMode || !activeThread?.liveMessages?.length) return false;
    const lastCustomer = [...activeThread.liveMessages]
      .reverse()
      .find((m) => m.sender === 'customer' && m.timestampIso);
    if (!lastCustomer?.timestampIso) return false;
    const ts = Date.parse(lastCustomer.timestampIso);
    if (!Number.isFinite(ts)) return false;
    return nowMs - ts > 24 * 60 * 60 * 1000;
  }, [isLiveMode, activeThread, nowMs]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeThread?.id, activeMessageCount, aiDrafting]);

  const matchingOrders = useMemo(() => {
    if (!activeThread) return [];
    return orders.filter(
      (o) =>
        (activeThread.id && o.conversationId === activeThread.id) ||
        (activeThread.phone &&
          activeThread.phone !== 'এখনো পাওয়া যায়নি' &&
          o.phone === activeThread.phone) ||
        o.customerName.toLowerCase() === activeThread.customerName.toLowerCase()
    );
  }, [orders, activeThread]);

  const pendingBadgeCount = effectiveConversations.filter((c) => c.unreadCount > 0).length;
  const ticketsBadgeCount = effectiveConversations.filter((c) => c.category === 'tickets').length;

  const handleSelectConversation = (id: string) => {
    setSelectedId(id);
    setMobileShowChat(true);
    if (!isLiveMode) {
      setConversations((prev) =>
        prev.map((c) => (c.id === id && c.unreadCount > 0 ? { ...c, unreadCount: 0 } : c))
      );
    }
  };

  const handleToggleTakeover = async () => {
    if (!activeThread) return;
    if (!isLiveMode) {
      const nextMode = activeThread.aiMode === 'human_takeover' ? 'active' : 'human_takeover';
      setConversations((prev) =>
        prev.map((c) => (c.id === activeThread.id ? { ...c, aiMode: nextMode } : c))
      );
      showToast(
        nextMode === 'human_takeover'
          ? 'হিউম্যান টেকওভার চালু — AI এই চ্যাটে চুপ থাকবে।'
          : 'AI অটোমেশন এই চ্যাটে পুনরায় চালু হয়েছে।'
      );
      return;
    }

    const nextEnabled = activeThread.aiMode === 'human_takeover';
    setTogglingAI(true);
    try {
      await toggleConversationAI(activeThread.id, nextEnabled);
      setLiveConversations((prev) =>
        prev.map((c) =>
          c.conversationId === activeThread.id
            ? {
                ...c,
                aiEnabled: nextEnabled,
                pauseReason: nextEnabled ? '' : 'manual_pause',
                humanTakeoverUntil: nextEnabled ? '' : c.humanTakeoverUntil,
              }
            : c
        )
      );
      showToast(
        nextEnabled
          ? 'এই কথোপকথনে AI পুনরায় চালু হয়েছে।'
          : 'এই কথোপকথনে AI বন্ধ করা হয়েছে (হিউম্যান কন্ট্রোল)।'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'AI স্ট্যাটাস আপডেট করা যায়নি।', 'warning');
    } finally {
      setTogglingAI(false);
    }
  };

  const handleSendReply = async () => {
    const trimmed = replyDraft.trim();
    if (!trimmed || !activeThread || sendingReply) return;

    if (!isLiveMode) {
      setConversations((prev) =>
        prev.map((c) =>
          c.id === activeThread.id
            ? {
                ...c,
                aiMode: 'human_takeover',
                lastMessage: trimmed,
                timeLabel: 'এখন',
                messages: [
                  ...c.messages,
                  {
                    id: `msg_${Date.now()}`,
                    sender: 'agent',
                    text: trimmed,
                    timestamp: 'এখন',
                  },
                ],
              }
            : c
        )
      );
      setReplyDraft('');
      return;
    }

    setSendingReply(true);
    try {
      const res = await sendManualMessengerReply(activeThread.id, trimmed);
      setLiveMessagesMap((prev) => ({
        ...prev,
        [activeThread.id]: [...(prev[activeThread.id] || []), res.message],
      }));
      setLiveConversations((prev) =>
        prev.map((c) =>
          c.conversationId === activeThread.id
            ? {
                ...c,
                aiEnabled: false,
                pauseReason: 'human_takeover',
                humanTakeoverUntil: res.humanTakeoverUntil,
                lastMessageText: trimmed,
                lastMessageSender: 'human',
                lastMessageAt: res.message.timestamp || new Date().toISOString(),
                unreadCount: 0,
              }
            : c
        )
      );
      setReplyDraft('');
      showToast(
        activeThread.channel === 'instagram'
          ? 'মেসেজ Instagram DM-এ পাঠানো হয়েছে — ৩০ মিনিটের Human Takeover চালু হয়েছে।'
          : 'মেসেজ Messenger-এ পাঠানো হয়েছে — ৩০ মিনিটের Human Takeover চালু হয়েছে।'
      );
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : activeThread.channel === 'instagram'
            ? 'Instagram DM-এ মেসেজ পাঠানো যায়নি।'
            : 'Facebook Messenger-এ মেসেজ পাঠানো যায়নি।',
        'warning'
      );
    } finally {
      setSendingReply(false);
    }
  };

  const handleSuggestAIReply = async () => {
    if (!activeThread || aiDrafting) return;
    const lastCustomer =
      [...activeThread.messages].reverse().find((m) => m.sender === 'customer')?.text ||
      activeThread.lastMessage;
    setAiDrafting(true);
    try {
      const result = await generateLiveAIReply({
        businessName: tenant.businessName,
        message: lastCustomer,
        pageId: activeThread.livePageId,
        aiConfig,
        products,
        knowledgeBase,
        history: activeThread.messages.slice(-8).map((m) => ({
          sender: m.sender,
          text: m.text,
        })),
      });
      setReplyDraft(result.reply);
      showToast('AI রিপ্লাই ড্রাফট তৈরি হয়েছে — যাচাই করে পাঠান।');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'AI ড্রাফট তৈরি করা যায়নি।', 'warning');
    } finally {
      setAiDrafting(false);
    }
  };

  const tabs: Array<{
    id: InboxTab;
    label: string;
    icon: React.ComponentType<{ size?: number }>;
    badge?: number;
  }> = [
    { id: 'messages', label: 'মেসেজ', icon: MessageSquare },
    {
      id: 'pending',
      label: 'রিপ্লাই বাকি',
      icon: MailWarning,
      badge: pendingBadgeCount > 0 ? pendingBadgeCount : undefined,
    },
    {
      id: 'tickets',
      label: 'টিকেট',
      icon: Ticket,
      badge: ticketsBadgeCount > 0 ? ticketsBadgeCount : undefined,
    },
    { id: 'comments', label: 'কমেন্ট', icon: MessageCircle },
  ];

  return (
    <div className="bg-white rounded-2xl border border-gray-200/90 overflow-hidden flex flex-col min-h-[calc(100vh-140px)] lg:h-[calc(100vh-48px)]">
      {/* Screenshot 2 Top 4-Tab Bar */}
      <div className="grid grid-cols-4 border-b border-gray-200 bg-white shrink-0">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`relative py-3 px-1 flex flex-col items-center justify-center gap-1 text-xs font-semibold transition-colors ${
                active ? 'text-[#D9571A]' : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <span className="relative inline-flex">
                <Icon size={19} />
                {tab.badge !== undefined && (
                  <span className="absolute -top-1.5 -right-3 w-4.5 h-4.5 rounded-full bg-indigo-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                    {tab.badge}
                  </span>
                )}
              </span>
              <span className="whitespace-nowrap">{tab.label}</span>
              {active && (
                <motion.span
                  layoutId="inbox-tab-underline"
                  transition={MOTION_SPRING}
                  className="absolute bottom-0 left-0 right-0 h-[2.5px] bg-[#D9571A]"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* 3-Panel Messenger Workspace */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12">
        {/* Left Panel: Search + Platform Filters + Conversation List */}
        <div
          className={`lg:col-span-4 xl:col-span-3 border-r border-gray-200 flex flex-col min-h-0 ${
            mobileShowChat ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <div className="p-3 space-y-3 border-b border-gray-100 shrink-0">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search
                  size={16}
                  className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="চ্যাট সার্চ করুন..."
                  className="w-full bg-[#F3F4F6] rounded-full pl-9 pr-4 py-2 text-sm text-gray-900 placeholder:text-gray-500 outline-none focus:ring-2 focus:ring-[#D9571A]/30"
                />
              </div>
              {isLiveMode ? (
                <button
                  type="button"
                  onClick={() => void refreshLiveConversations()}
                  title="রিফ্রেশ করুন"
                  className="text-gray-500 hover:text-[#D9571A] p-1.5 rounded-lg hover:bg-gray-100 shrink-0"
                >
                  <RefreshCw size={16} className={loadingLive ? 'animate-spin' : ''} />
                </button>
              ) : (
                <span title="ইনবক্স সিঙ্ক স্ট্যাটাস" className="text-gray-400 p-1.5 shrink-0">
                  <Wifi size={17} />
                </span>
              )}
            </div>

            {isLiveMode && liveError && (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-1.5">
                <AlertCircle size={13} className="shrink-0" />
                <span>{liveError}</span>
              </div>
            )}

            {/* Platform filter buttons */}
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
              <button
                type="button"
                onClick={() => setPlatformFilter('all')}
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold shrink-0 transition-colors ${
                  platformFilter === 'all'
                    ? 'bg-gray-200 text-gray-900'
                    : 'bg-gray-50 text-gray-600 hover:bg-gray-100'
                }`}
              >
                সব
              </button>
              <button
                type="button"
                onClick={() => setPlatformFilter('facebook')}
                aria-label="Filter Facebook"
                className={`p-1.5 rounded-full shrink-0 border transition-colors ${
                  platformFilter === 'facebook'
                    ? 'border-[#1877F2] bg-blue-50'
                    : 'border-transparent hover:bg-gray-100'
                }`}
              >
                <ChannelGlyph channel="facebook" size="sm" />
              </button>
              <button
                type="button"
                onClick={() => setPlatformFilter('instagram')}
                aria-label="Filter Instagram"
                className={`p-1.5 rounded-full shrink-0 border transition-colors ${
                  platformFilter === 'instagram'
                    ? 'border-pink-400 bg-pink-50'
                    : 'border-transparent hover:bg-gray-100'
                }`}
              >
                <ChannelGlyph channel="instagram" size="sm" />
              </button>
              <button
                type="button"
                onClick={() => setPlatformFilter('whatsapp')}
                aria-label="Filter WhatsApp"
                className={`p-1.5 rounded-full shrink-0 border transition-colors ${
                  platformFilter === 'whatsapp'
                    ? 'border-emerald-400 bg-emerald-50'
                    : 'border-transparent hover:bg-gray-100'
                }`}
              >
                <ChannelGlyph channel="whatsapp" size="sm" />
              </button>
              <button
                type="button"
                onClick={() => setPlatformFilter('website')}
                aria-label="Filter Website"
                className={`p-1.5 rounded-full shrink-0 border transition-colors ${
                  platformFilter === 'website'
                    ? 'border-sky-400 bg-sky-50'
                    : 'border-transparent hover:bg-gray-100'
                }`}
              >
                <Globe size={18} className="text-sky-600" />
              </button>
              <button
                type="button"
                onClick={() => setPlatformFilter('phone')}
                aria-label="Filter Phone"
                className={`p-1.5 rounded-full shrink-0 border transition-colors ${
                  platformFilter === 'phone'
                    ? 'border-emerald-400 bg-emerald-50'
                    : 'border-transparent hover:bg-gray-100'
                }`}
              >
                <Phone size={17} className="text-emerald-600" />
              </button>
            </div>

            {/* Connected Page Filter (Unified Inbox across multiple pages) */}
            {isLiveMode && availablePages.length > 0 && (
              <div>
                <select
                  aria-label="Filter by connected Facebook Page"
                  value={selectedPageId}
                  onChange={(e) => setSelectedPageId(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-xl border border-gray-200 bg-gray-50 text-xs font-semibold text-gray-800 outline-none focus:border-[#D9571A]"
                >
                  <option value="all">সব সংযুক্ত পেজ ({availablePages.length}টি)</option>
                  {availablePages.map((p) => (
                    <option key={p.pageId} value={p.pageId}>
                      {p.pageName}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-gray-100">
            {loadingLive && filtered.length === 0 ? (
              <div className="p-8 text-center text-sm text-gray-500 flex items-center justify-center gap-2">
                <Loader2 size={16} className="animate-spin text-[#D9571A]" />
                <span>কথোপকথন লোড হচ্ছে...</span>
              </div>
            ) : filtered.length === 0 ? (
              <div className="p-8 text-center text-sm text-gray-500">
                {isLiveMode
                  ? 'এখনো কোনো Facebook Messenger মেসেজ আসেনি।'
                  : 'কোনো কথোপকথন পাওয়া যায়নি।'}
              </div>
            ) : (
              filtered.map((conv) => {
                const selected = conv.id === activeThread?.id;
                const convCountdown = formatTakeoverCountdown(conv.humanTakeoverUntil, nowMs);
                return (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => handleSelectConversation(conv.id)}
                    className={`w-full px-3.5 py-3.5 text-left flex items-center gap-3 transition-colors ${
                      selected ? 'bg-[#F3F4F6]' : 'hover:bg-gray-50'
                    }`}
                  >
                    <div
                      className={`w-11 h-11 rounded-full text-white text-sm font-bold flex items-center justify-center shrink-0 ${conv.avatarColor}`}
                    >
                      {conv.avatarInitials}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[15px] font-semibold text-gray-900 truncate">
                          {conv.customerName}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[11px] text-gray-500 whitespace-nowrap shrink-0">
                          <ChannelGlyph channel={conv.channel} size="xs" />
                          {conv.timeLabel}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <p className="text-xs text-gray-600 truncate">
                          {isLiveMode && availablePages.length > 1 ? (
                            <span className="text-[#1877F2] font-medium">{conv.pageName} · </span>
                          ) : null}
                          {conv.lastMessage}
                        </p>
                        {conv.pauseReason === 'insufficient_credits' ? (
                          <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-semibold shrink-0">
                            ক্রেডিট শেষ
                          </span>
                        ) : convCountdown ? (
                          <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-semibold tabular-nums shrink-0">
                            {convCountdown}
                          </span>
                        ) : conv.unreadCount > 0 ? (
                          <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#D9571A] text-white text-[10px] font-bold flex items-center justify-center shrink-0 tabular-nums">
                            {conv.unreadCount}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
            <div className="py-5 text-center text-xs text-gray-400">সব দেখা হয়ে গেছে</div>
          </div>
        </div>

        {/* Middle Panel: Chat Messages */}
        <div
          className={`lg:col-span-8 xl:col-span-6 flex flex-col min-h-0 bg-[#FAFAFB] ${
            mobileShowChat ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {activeThread ? (
            <>
              <div className="px-4 py-3 bg-white border-b border-gray-200 flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setMobileShowChat(false)}
                    className="lg:hidden p-1.5 rounded-lg hover:bg-gray-100 text-gray-600"
                    aria-label="Back to list"
                  >
                    <ArrowLeft size={18} />
                  </button>
                  <div
                    className={`w-9 h-9 rounded-full text-white text-xs font-bold flex items-center justify-center shrink-0 ${activeThread.avatarColor}`}
                  >
                    {activeThread.avatarInitials}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-gray-900 truncate">
                      {activeThread.customerName}
                    </div>
                    <div className="text-[11px] text-gray-500 truncate flex items-center gap-1.5">
                      <span>
                        {activeThread.pageName} ·{' '}
                        {isLiveMode
                          ? activeThread.channel === 'instagram'
                            ? 'লাইভ Instagram DM'
                            : 'লাইভ Messenger'
                          : 'স্থানীয় প্রিভিউ'}
                      </span>
                      {activeCountdown && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-semibold tabular-nums">
                          <Clock size={10} /> Takeover {activeCountdown}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={togglingAI}
                  onClick={() => void handleToggleTakeover()}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 ${
                    activeThread.aiMode === 'human_takeover'
                      ? 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100'
                      : 'bg-white border-[#D9571A]/40 text-[#D9571A] hover:bg-[#FFF5EE]'
                  }`}
                >
                  {togglingAI ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : activeThread.aiMode === 'human_takeover' ? (
                    <>
                      <Bot size={14} /> AI চালু করুন
                    </>
                  ) : (
                    <>
                      <Headphones size={14} /> Human Takeover
                    </>
                  )}
                </button>
              </div>

              {activeThread.pauseReason === 'insufficient_credits' && (
                <div className="px-4 py-2.5 bg-rose-50 border-b border-rose-200 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-800">
                  <span className="font-medium">
                    ক্রেডিট শেষ হওয়ায় এই চ্যাটে AI রিপ্লাই বন্ধ রয়েছে। আপনি সরাসরি ম্যানুয়ালি উত্তর দিতে পারবেন।
                  </span>
                  <AppLink
                    to="/dashboard/billing"
                    className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold whitespace-nowrap"
                  >
                    ক্রেডিট কিনুন
                  </AppLink>
                </div>
              )}

              {isOutside24hWindow && (
                <div className="px-4 py-2 bg-amber-50 border-b border-amber-200 flex items-center gap-2 text-xs text-amber-900">
                  <Clock size={14} className="shrink-0 text-amber-700" />
                  <span>
                    সতর্কতা: কাস্টমারের সর্বশেষ মেসেজের ২৪ ঘণ্টা পার হয়েছে। Meta নীতির কারণে সাধারণ Messenger রিপ্লাই ডেলিভারি নাও হতে পারে।
                  </span>
                </div>
              )}

              <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3.5">
                {(activeThread.liveMessages || activeThread.messages).map((msg) => {
                  const isCustomer = msg.sender === 'customer';
                  const enriched = msg as EnrichedChatMessage;
                  return (
                    <motion.div
                      key={msg.id}
                      initial={{ opacity: 0, y: 10, scale: 0.985 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      transition={{ duration: 0.22, ease: MOTION_EASE }}
                      className={`flex flex-col ${isCustomer ? 'items-start' : 'items-end'}`}
                    >
                      <div
                        className={`max-w-[82%] px-4 py-2.5 rounded-2xl text-sm leading-relaxed whitespace-pre-line ${
                          isCustomer
                            ? 'bg-white border border-gray-200 text-gray-900 rounded-tl-sm'
                            : msg.sender === 'agent'
                            ? 'bg-[#111827] text-white rounded-tr-sm'
                            : 'bg-[#FFF5EE] border border-[#FBCBB0] text-gray-900 rounded-tr-sm'
                        }`}
                      >
                        {msg.text}
                      </div>
                      <span className="text-[11px] text-gray-400 mt-1 px-1 flex items-center gap-1.5">
                        <span>
                          {isCustomer ? 'কাস্টমার' : msg.sender === 'agent' ? 'আপনি (ম্যানুয়াল)' : 'AI এজেন্ট'} ·{' '}
                          {msg.timestamp}
                        </span>
                        {enriched.deliveryStatus === 'failed' && (
                          <span className="text-rose-600 font-semibold">
                            · পাঠানো যায়নি{enriched.errorCode ? ` (${enriched.errorCode})` : ''}
                          </span>
                        )}
                        {enriched.orderCreatedId && (
                          <span className="text-emerald-700 font-semibold">· অর্ডার তৈরি হয়েছে</span>
                        )}
                      </span>
                    </motion.div>
                  );
                })}
                {aiDrafting && (
                  <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="flex flex-col items-end"
                  >
                    <div className="px-4 py-2.5 rounded-2xl rounded-tr-sm bg-[#FFF5EE] border border-[#FBCBB0]">
                      <TypingIndicator label="AI ড্রাফট তৈরি করছে..." />
                    </div>
                  </motion.div>
                )}
                <div ref={chatEndRef} />
              </div>

              <div className="p-3 bg-white border-t border-gray-200 shrink-0">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={aiDrafting}
                    onClick={() => void handleSuggestAIReply()}
                    title="AI ড্রাফট রিপ্লাই তৈরি করুন"
                    className="px-3 py-2.5 rounded-xl border border-[#FBCBB0] bg-[#FFF5EE] hover:bg-[#FDE7D8] text-[#D9571A] inline-flex items-center justify-center gap-1.5 text-xs font-semibold shrink-0 disabled:opacity-60"
                  >
                    {aiDrafting ? (
                      <Loader2 size={15} className="animate-spin" />
                    ) : (
                      <Sparkles size={15} />
                    )}
                    <span className="hidden sm:inline">AI ড্রাফট</span>
                  </button>
                  <input
                    type="text"
                    value={replyDraft}
                    onChange={(e) => setReplyDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleSendReply();
                    }}
                    placeholder={
                      isLiveMode
                        ? 'মেসেজ পাঠালে ৩০ মিনিটের Human Takeover চালু হবে...'
                        : 'মেসেজ লিখুন বা AI ড্রাফট নিন...'
                    }
                    className="flex-1 px-4 py-2.5 rounded-xl bg-gray-100 text-sm text-gray-900 placeholder:text-gray-500 outline-none focus:bg-white focus:ring-2 focus:ring-[#D9571A]/30"
                  />
                  <button
                    type="button"
                    disabled={sendingReply || !replyDraft.trim()}
                    onClick={() => void handleSendReply()}
                    aria-label="Send message"
                    className="px-4 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white inline-flex items-center justify-center gap-1.5 text-sm font-semibold shrink-0 disabled:opacity-60"
                  >
                    {sendingReply ? (
                      <Loader2 size={16} className="animate-spin" />
                    ) : (
                      <Send size={16} />
                    )}
                    <span className="hidden sm:inline">পাঠান</span>
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
              <div className="w-14 h-14 rounded-2xl bg-[#FFF5EE] text-[#D9571A] flex items-center justify-center mb-3">
                <MessageSquare size={26} />
              </div>
              <h3 className="text-base font-bold text-gray-900">এখনো কোনো কথোপকথন নেই</h3>
              <p className="text-sm text-gray-500 max-w-sm mt-1">
                আপনার Facebook Page সংযুক্ত করে Messenger Webhook সচল করলে কাস্টমারের মেসেজ ও AI রিপ্লাই এখানে দেখা যাবে।
              </p>
              <AppLink
                to="/dashboard/pages"
                className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold"
              >
                পেজ সংযুক্ত করুন
              </AppLink>
            </div>
          )}
        </div>

        {/* Right Panel: Customer Info & Linked Order History (Desktop) */}
        <aside className="hidden xl:flex xl:col-span-3 border-l border-gray-200 bg-white flex-col p-5 space-y-5 overflow-y-auto">
          {activeThread && (
            <>
              <div className="text-center pb-4 border-b border-gray-100">
                <div
                  className={`w-16 h-16 rounded-full text-white text-xl font-bold flex items-center justify-center mx-auto mb-3 ${activeThread.avatarColor}`}
                >
                  {activeThread.avatarInitials}
                </div>
                <h3 className="text-base font-bold text-gray-900">{activeThread.customerName}</h3>
                <p className="text-xs text-gray-500 mt-0.5">{activeThread.pageName}</p>
              </div>

              <div className="space-y-3 text-sm">
                <h4 className="text-xs font-semibold text-gray-500">কাস্টমার তথ্য</h4>
                {activeThread.phone && activeThread.phone !== 'এখনো পাওয়া যায়নি' ? (
                  <a
                    href={`tel:${activeThread.phone}`}
                    className="flex items-center gap-2.5 text-gray-700 hover:text-[#D9571A]"
                  >
                    <Phone size={15} className="text-gray-400 shrink-0" />
                    <span className="tabular-nums">{activeThread.phone}</span>
                  </a>
                ) : (
                  <div className="flex items-center gap-2.5 text-gray-400 text-xs">
                    <Phone size={15} className="shrink-0" />
                    <span>{activeThread.phone}</span>
                  </div>
                )}
                <div className="flex items-start gap-2.5 text-gray-700 text-xs">
                  <MapPin size={15} className="text-gray-400 shrink-0 mt-0.5" />
                  <span>{activeThread.address}</span>
                </div>
              </div>

              <div className="pt-4 border-t border-gray-100 space-y-2.5">
                <h4 className="text-xs font-semibold text-gray-500">AI স্ট্যাটাস</h4>
                <div
                  className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
                    activeCountdown
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : activeThread.aiMode === 'human_takeover'
                      ? 'bg-gray-50 border-gray-200 text-gray-700'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  }`}
                >
                  {!activeCountdown && activeThread.aiMode !== 'human_takeover' && (
                    <LivePulseDot tone="emerald" className="mt-1" />
                  )}
                  <span>
                    {activeCountdown
                      ? `৩০ মিনিটের Human Takeover সক্রিয় — AI পুনরায় চালু হতে বাকি: ${activeCountdown}`
                      : activeThread.aiMode === 'human_takeover'
                      ? 'এই চ্যাটে AI ম্যানুয়ালি বন্ধ রয়েছে।'
                      : 'AI এজেন্ট সক্রিয় — স্বয়ংক্রিয়ভাবে রিপ্লাই দিতে প্রস্তুত।'}
                  </span>
                </div>
              </div>

              <div className="pt-4 border-t border-gray-100 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold text-gray-500">অর্ডার হিস্ট্রি</h4>
                  <AppLink
                    to="/dashboard/orders"
                    className="text-[11px] font-semibold text-[#D9571A] hover:underline"
                  >
                    সব দেখুন
                  </AppLink>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="p-3 rounded-xl bg-gray-50 border border-gray-100">
                    <div className="text-lg font-bold tabular-nums text-gray-900">
                      {Math.max(activeThread.totalOrdersCount, matchingOrders.length)}
                    </div>
                    <div className="text-[11px] text-gray-500">মোট অর্ডার</div>
                  </div>
                  <div className="p-3 rounded-xl bg-gray-50 border border-gray-100">
                    <div className="text-lg font-bold tabular-nums text-[#D9571A]">
                      ৳
                      {(
                        matchingOrders.reduce((s, o) => s + o.totalAmount, 0) ||
                        activeThread.totalSpentBdt
                      ).toLocaleString('en-US')}
                    </div>
                    <div className="text-[11px] text-gray-500">মোট কেনাকাটা</div>
                  </div>
                </div>

                {matchingOrders.length > 0 ? (
                  <div className="space-y-2">
                    {matchingOrders.map((ord) => (
                      <AppLink
                        key={ord.id}
                        to="/dashboard/orders"
                        className="block w-full text-left p-2.5 rounded-xl border border-gray-200 hover:border-[#FBCBB0] bg-white transition-colors"
                      >
                        <div className="flex items-center justify-between text-xs font-semibold text-gray-900">
                          <span className="font-mono">#{ord.orderNumber}</span>
                          <span className="tabular-nums">
                            ৳{ord.totalAmount.toLocaleString('en-US')}
                          </span>
                        </div>
                        <div className="text-[11px] text-gray-500 truncate mt-0.5">
                          {ord.productSummary}
                        </div>
                      </AppLink>
                    ))}
                  </div>
                ) : (
                  <div className="text-xs text-gray-400">এই কাস্টমারের সাম্প্রতিক অর্ডার নেই।</div>
                )}

                <AppLink
                  to="/dashboard/orders"
                  className="w-full py-2 rounded-xl border border-[#D9571A]/35 text-[#D9571A] hover:bg-[#FFF5EE] text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                >
                  <ShoppingBag size={14} />
                  অর্ডার ম্যানেজমেন্টে যান
                </AppLink>
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
