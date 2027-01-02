import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, CheckCircle2, Info } from 'lucide-react';
import { type User } from 'firebase/auth';
import type {
  AIAgentConfig,
  AppLanguage,
  ConnectedChannel,
  ConversationThread,
  KnowledgeBaseData,
  OrderRecord,
  ProductItem,
  RoutePath,
  TenantProfile,
} from '../types/saas';
import type { TenantGeneralSettings, TenantOverviewStats } from '../types/tenant';
import {
  createFreshAIConfig,
  createFreshChannels,
  createFreshKnowledgeBase,
  createFreshTenantProfile,
} from '../data/freshDefaults';
import {
  deleteOrderFromFirestore,
  deleteProductFromFirestore,
  ensureTenantWorkspace,
  loadTenantWorkspace,
  saveAIConfigToFirestore,
  saveKnowledgeBaseToFirestore,
  saveOrderToFirestore,
  saveProductToFirestore,
  subscribeTenantOrders,
  subscribeTenantRealtimeSync,
} from '../services/firestoreSync';
import { subscribeLiveConversations } from '../services/messengerClient';
import {
  getTenantGeneralSettings,
  getTenantOverviewStats,
  syncTenantOrderCount,
} from '../services/firestoreService';
import {
  fetchMetaPagesStatusFromServer,
  listConnectedFacebookPagesFromFirestore,
} from '../services/metaService';
import type { ConnectedFacebookPage } from '../types/meta';
import { useAuth } from '../hooks/useAuth';
import { readPendingProfile } from './AuthContext';
import { getRouteTitle, resolveRoute } from '../config/routes';
import { clearPendingReturnPath } from '../lib/authedFetch';

export interface RegisterEmailInput {
  fullName: string;
  businessName: string;
  email: string;
  phone: string;
  password: string;
}

export interface AuthActionResult {
  ok: boolean;
  error?: string;
  needsVerification?: boolean;
}

interface AppContextValue {
  route: RoutePath;
  navigate: (to: RoutePath) => void;
  language: AppLanguage;
  setLanguage: (lang: AppLanguage) => void;
  user: User | null;
  authReady: boolean;
  isCloudSynced: boolean;
  dashboardLoading: boolean;
  dashboardError: string | null;
  overviewStats: TenantOverviewStats | null;
  generalSettings: TenantGeneralSettings | null;
  reloadWorkspace: () => Promise<void>;
  signInWithGoogle: (rememberMe?: boolean) => Promise<boolean>;
  registerWithEmail: (input: RegisterEmailInput) => Promise<AuthActionResult>;
  loginWithEmail: (email: string, password: string, rememberMe?: boolean) => Promise<AuthActionResult>;
  sendResetPassword: (email: string) => Promise<AuthActionResult>;
  resendVerificationEmail: () => Promise<AuthActionResult>;
  refreshAuthUser: () => Promise<boolean>;
  signOutUser: () => Promise<void>;
  tenant: TenantProfile;
  setTenant: React.Dispatch<React.SetStateAction<TenantProfile>>;
  channels: ConnectedChannel[];
  setChannels: React.Dispatch<React.SetStateAction<ConnectedChannel[]>>;
  facebookPages: ConnectedFacebookPage[];
  refreshFacebookPages: () => Promise<void>;
  products: ProductItem[];
  setProducts: React.Dispatch<React.SetStateAction<ProductItem[]>>;
  knowledgeBase: KnowledgeBaseData;
  setKnowledgeBase: React.Dispatch<React.SetStateAction<KnowledgeBaseData>>;
  orders: OrderRecord[];
  setOrders: React.Dispatch<React.SetStateAction<OrderRecord[]>>;
  conversations: ConversationThread[];
  setConversations: React.Dispatch<React.SetStateAction<ConversationThread[]>>;
  aiConfig: AIAgentConfig;
  setAiConfig: React.Dispatch<React.SetStateAction<AIAgentConfig>>;
  activePageId: string;
  setActivePageId: (id: string) => void;
  persistProduct: (item: ProductItem, isNew: boolean) => Promise<void>;
  removeProductCloud: (id: string) => Promise<void>;
  persistOrder: (order: OrderRecord, isNew: boolean) => Promise<void>;
  removeOrderCloud: (id: string) => Promise<void>;
  persistProfile: (
    patch: Pick<TenantProfile, 'ownerName' | 'businessName' | 'email' | 'phone'> & {
      businessDescription?: string;
      address?: string;
    }
  ) => Promise<boolean>;
  persistAIConfig: (cfg: AIAgentConfig) => Promise<void>;
  persistKnowledgeBase: (kb: KnowledgeBaseData) => Promise<void>;
  toast: { id: number; text: string; tone: 'success' | 'info' | 'warning' } | null;
  showToast: (text: string, tone?: 'success' | 'info' | 'warning') => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const {
    currentUser,
    userProfile,
    loading: authLoading,
    login,
    register,
    loginWithGoogle,
    logout,
    resetPassword,
    resendVerification,
    refreshUser,
    updateProfileInfo,
  } = useAuth();

  const [route, setRoute] = useState<RoutePath>(() => resolveRoute(window.location.pathname).route);
  const [language, setLanguage] = useState<AppLanguage>('bn');
  const [isCloudSynced, setIsCloudSynced] = useState(false);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [overviewStats, setOverviewStats] = useState<TenantOverviewStats | null>(null);
  const [generalSettings, setGeneralSettings] = useState<TenantGeneralSettings | null>(null);

  const [tenant, setTenant] = useState<TenantProfile>(() => ({
    ...createFreshTenantProfile('guest', '', {
      ownerName: 'SalesPilot Merchant',
      businessName: 'SalesPilot Store',
    }),
    balanceBdt: 0,
  }));
  const [channels, setChannels] = useState<ConnectedChannel[]>(() => createFreshChannels('guest'));
  const [facebookPages, setFacebookPages] = useState<ConnectedFacebookPage[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [knowledgeBase, setKnowledgeBase] = useState<KnowledgeBaseData>(() =>
    createFreshKnowledgeBase('guest')
  );
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [conversations, setConversations] = useState<ConversationThread[]>([]);
  const [aiConfig, setAiConfig] = useState<AIAgentConfig>(() => createFreshAIConfig('guest'));
  const [activePageId, setActivePageId] = useState<string>('ch_fb_default');
  const [toast, setToast] = useState<{
    id: number;
    text: string;
    tone: 'success' | 'info' | 'warning';
  } | null>(null);
  const knownOrderIdsRef = useRef<Set<string> | null>(null);

  const showToast = useCallback(
    (text: string, tone: 'success' | 'info' | 'warning' = 'success') => {
      const id = Date.now();
      setToast({ id, text, tone });
      window.setTimeout(() => {
        setToast((curr) => (curr?.id === id ? null : curr));
      }, 3600);
    },
    []
  );

  const buildSyncedChannels = useCallback(
    (
      baseChannels: ConnectedChannel[],
      pages: ConnectedFacebookPage[],
      uid: string,
      aiEnabled: boolean
    ): ConnectedChannel[] => {
      const nonFbChannels = baseChannels.filter((c) => c.platform !== 'facebook');
      const fallbackDefaults = createFreshChannels(uid);
      const otherChannels =
        nonFbChannels.length > 0
          ? nonFbChannels
          : fallbackDefaults.filter((c) => c.platform !== 'facebook');

      const activePages = pages.filter((p) => p.connectionStatus !== 'Disconnected');
      if (activePages.length === 0) {
        const defaultFb =
          baseChannels.find((c) => c.platform === 'facebook') ||
          fallbackDefaults.find((c) => c.platform === 'facebook')!;
        return [defaultFb, ...otherChannels];
      }

      const fbChannelRows: ConnectedChannel[] = activePages.map((p) => ({
        id: p.pageId,
        tenantId: p.tenantId || uid,
        platform: 'facebook',
        name: p.pageName,
        handle: p.pageCategory || 'Facebook Page',
        connected: p.connectionStatus === 'Connected',
        aiEnabled: aiEnabled || p.aiAgentEnabled,
        inboxReplyEnabled: p.connectionStatus === 'Connected',
        commentReplyEnabled: false,
        commentReplyLocked: true,
        statusNote:
          p.connectionStatus === 'Connected'
            ? 'সংযুক্ত · মেসেঞ্জার সক্রিয়'
            : p.connectionStatus === 'Token Expired'
            ? 'টোকেনের মেয়াদ শেষ — পুনঃসংযোগ প্রয়োজন'
            : 'পুনঃঅনুমোদন প্রয়োজন',
      }));

      return [...fbChannelRows, ...otherChannels];
    },
    []
  );

  const loadMergedFacebookPages = useCallback(async (nextUser: User): Promise<ConnectedFacebookPage[]> => {
    const [fsPages, serverRes] = await Promise.all([
      listConnectedFacebookPagesFromFirestore(nextUser.uid).catch(() => [] as ConnectedFacebookPage[]),
      fetchMetaPagesStatusFromServer(nextUser).catch(() => ({ pages: [] as ConnectedFacebookPage[] })),
    ]);

    const byId = new Map<string, ConnectedFacebookPage>();
    for (const p of fsPages) byId.set(p.pageId, p);
    for (const p of serverRes.pages || []) byId.set(p.pageId, p);

    return Array.from(byId.values()).sort((a, b) =>
      (b.updatedAt || '').localeCompare(a.updatedAt || '')
    );
  }, []);

  const hydrateFreshLocalWorkspace = useCallback((nextUser: User) => {
    const pending = readPendingProfile(nextUser.uid);
    const freshChannels = createFreshChannels(nextUser.uid);
    setTenant(
      createFreshTenantProfile(nextUser.uid, nextUser.email || '', {
        ownerName: pending?.ownerName || nextUser.displayName || undefined,
        businessName: pending?.businessName,
        phone: pending?.phone,
      })
    );
    setProducts([]);
    setOrders([]);
    setConversations([]);
    setFacebookPages([]);
    setChannels(freshChannels);
    setActivePageId(freshChannels[0].id);
    setAiConfig(createFreshAIConfig(nextUser.uid));
    setKnowledgeBase(createFreshKnowledgeBase(nextUser.uid));
    setOverviewStats({
      tenantId: nextUser.uid,
      ownerId: nextUser.uid,
      totalPages: 0,
      totalConversations: 0,
      totalOrders: 0,
      availableCredits: 0,
      updatedAt: new Date().toISOString().slice(0, 10),
    });
    setGeneralSettings(null);
  }, []);

  const syncUserWorkspace = useCallback(
    async (nextUser: User) => {
      setDashboardError(null);
      hydrateFreshLocalWorkspace(nextUser);

      if (!nextUser.emailVerified) {
        setIsCloudSynced(false);
        setDashboardLoading(false);
        return;
      }

      setDashboardLoading(true);
      try {
        const pending = readPendingProfile(nextUser.uid);
        await ensureTenantWorkspace(nextUser, {
          ownerName: pending?.ownerName || nextUser.displayName || undefined,
          businessName: pending?.businessName,
          phone: pending?.phone,
        });

        const [data, stats, general, mergedFbPages] = await Promise.all([
          loadTenantWorkspace(nextUser.uid),
          getTenantOverviewStats(nextUser.uid),
          getTenantGeneralSettings(nextUser.uid),
          loadMergedFacebookPages(nextUser),
        ]);

        if (data.tenant) setTenant(data.tenant);
        if (data.aiConfig) setAiConfig(data.aiConfig);
        if (data.knowledgeBase) setKnowledgeBase(data.knowledgeBase);
        setProducts(data.products);
        setOrders(data.orders);
        setConversations([]);

        const activeFbPages = mergedFbPages.filter((p) => p.connectionStatus !== 'Disconnected');
        setFacebookPages(mergedFbPages);

        const baseChannels =
          data.channels.length > 0 ? data.channels : createFreshChannels(nextUser.uid);
        const resolvedChannels = buildSyncedChannels(
          baseChannels,
          mergedFbPages,
          nextUser.uid,
          Boolean(data.aiConfig?.enabled)
        );
        setChannels(resolvedChannels);
        setActivePageId((prev) => {
          if (activeFbPages.some((p) => p.pageId === prev)) return prev;
          return activeFbPages[0]?.pageId || resolvedChannels[0]?.id || 'ch_fb_default';
        });

        const liveConnectedCount = activeFbPages.filter(
          (p) => p.connectionStatus === 'Connected'
        ).length || activeFbPages.length;

        setOverviewStats(
          stats
            ? {
                ...stats,
                totalPages: Math.max(stats.totalPages, liveConnectedCount),
              }
            : {
                tenantId: nextUser.uid,
                ownerId: nextUser.uid,
                totalPages: Math.max(
                  liveConnectedCount,
                  resolvedChannels.filter((c) => c.connected).length
                ),
                totalConversations: 0,
                totalOrders: data.orders.length,
                availableCredits: data.tenant?.availableCredits ?? 0,
                updatedAt: new Date().toISOString().slice(0, 10),
              }
        );
        setGeneralSettings(general);
        setIsCloudSynced(true);
      } catch (err) {
        console.error('Failed to sync tenant workspace:', err);
        setIsCloudSynced(false);
        setDashboardError('Firestore থেকে আপনার ড্যাশবোর্ডের তথ্য লোড করা যায়নি। আবার চেষ্টা করুন।');
      } finally {
        setDashboardLoading(false);
      }
    },
    [hydrateFreshLocalWorkspace, loadMergedFacebookPages, buildSyncedChannels]
  );

  // Sync workspace whenever AuthContext resolves a user change
  useEffect(() => {
    if (authLoading) return;
    if (currentUser) {
      void syncUserWorkspace(currentUser);
    } else {
      setIsCloudSynced(false);
      setDashboardLoading(false);
      setDashboardError(null);
      setOverviewStats(null);
      setGeneralSettings(null);
      setFacebookPages([]);
      setTenant({
        ...createFreshTenantProfile('guest', '', {
          ownerName: 'SalesPilot Merchant',
          businessName: 'SalesPilot Store',
        }),
        balanceBdt: 0,
      });
      setProducts([]);
      setOrders([]);
      setConversations([]);
      const freshGuestChannels = createFreshChannels('guest');
      setChannels(freshGuestChannels);
      setActivePageId(freshGuestChannels[0]?.id || 'ch_fb_default');
      setAiConfig(createFreshAIConfig('guest'));
      setKnowledgeBase(createFreshKnowledgeBase('guest'));
    }
  }, [authLoading, currentUser?.uid, currentUser?.emailVerified, syncUserWorkspace]);

  // Real-time Firestore listeners for conversations (sidebar unread count) & incoming Messenger AI orders
  useEffect(() => {
    knownOrderIdsRef.current = null;
    if (authLoading || !currentUser || !currentUser.emailVerified) {
      return;
    }

    const unsubConvs = subscribeLiveConversations(
      currentUser.uid,
      (liveList) => {
        const mapped: ConversationThread[] = liveList.map((c) => ({
          id: c.conversationId,
          tenantId: c.tenantId,
          customerName: c.customerName,
          avatarInitials: c.customerName.slice(0, 2).toUpperCase(),
          avatarColor: c.channel === 'instagram' ? 'bg-[#C13584]' : 'bg-[#1877F2]',
          phone: c.phone || '',
          address: c.address || '',
          channel: c.channel,
          pageName: c.pageId,
          lastMessage: c.lastMessageText,
          timeLabel: '',
          unreadCount: c.unreadCount,
          category: c.unreadCount > 0 ? 'pending' : 'messages',
          aiMode: c.aiEnabled === false ? 'human_takeover' : 'active',
          totalOrdersCount: 0,
          totalSpentBdt: 0,
          messages: [],
        }));
        setConversations(mapped);
        setOverviewStats((prev) =>
          prev ? { ...prev, totalConversations: liveList.length } : prev
        );
      },
      () => {
        // Non-blocking fallback
      }
    );

    const unsubOrders = subscribeTenantOrders(
      currentUser.uid,
      (liveOrders) => {
        if (knownOrderIdsRef.current === null) {
          knownOrderIdsRef.current = new Set(liveOrders.map((o) => o.id));
        } else {
          const newlyCreatedAiOrder = liveOrders.find(
            (o) => !knownOrderIdsRef.current!.has(o.id) && o.source === 'messenger_ai'
          );
          for (const o of liveOrders) {
            knownOrderIdsRef.current.add(o.id);
          }
          if (newlyCreatedAiOrder) {
            showToast(
              `নতুন Messenger AI অর্ডার #${newlyCreatedAiOrder.orderNumber} (${newlyCreatedAiOrder.customerName}) এসেছে!`,
              'success'
            );
          }
        }
        setOrders(liveOrders);
        setOverviewStats((prev) =>
          prev ? { ...prev, totalOrders: liveOrders.length } : prev
        );
      },
      () => {
        // Non-blocking fallback
      }
    );

    const unsubTenantSync = subscribeTenantRealtimeSync(
      currentUser.uid,
      (patch) => {
        setTenant((prev) => ({
          ...prev,
          ...patch,
          planId: patch.planId ?? prev.planId,
          availableCredits:
            typeof patch.availableCredits === 'number' ? patch.availableCredits : prev.availableCredits,
          totalCreditsUsed:
            typeof patch.totalCreditsUsed === 'number' ? patch.totalCreditsUsed : prev.totalCreditsUsed,
          status: patch.status ?? prev.status,
        }));
      },
      () => {
        // Non-blocking fallback
      }
    );

    return () => {
      unsubConvs();
      unsubOrders();
      unsubTenantSync();
    };
  }, [authLoading, currentUser?.uid, currentUser?.emailVerified, showToast]);

  // Keep visible tenant owner/business/phone aligned with AuthContext userProfile
  useEffect(() => {
    if (!currentUser || !userProfile) return;
    setTenant((prev) => ({
      ...prev,
      ownerName: userProfile.fullName || prev.ownerName,
      businessName: userProfile.businessName || prev.businessName,
      phone: userProfile.phone ?? prev.phone,
      email: userProfile.email || prev.email,
    }));
  }, [currentUser, userProfile]);

  const reloadWorkspace = useCallback(async () => {
    if (currentUser) {
      await syncUserWorkspace(currentUser);
    }
  }, [currentUser, syncUserWorkspace]);

  const refreshFacebookPages = useCallback(async () => {
    if (!currentUser) return;
    const mergedFbPages = await loadMergedFacebookPages(currentUser);
    const activeFbPages = mergedFbPages.filter((p) => p.connectionStatus !== 'Disconnected');
    setFacebookPages(mergedFbPages);
    setChannels((prev) =>
      buildSyncedChannels(prev, mergedFbPages, currentUser.uid, aiConfig.enabled)
    );
    setActivePageId((prev) => {
      if (activeFbPages.some((p) => p.pageId === prev)) return prev;
      return activeFbPages[0]?.pageId || 'ch_fb_default';
    });
    const liveCount =
      activeFbPages.filter((p) => p.connectionStatus === 'Connected').length ||
      activeFbPages.length;
    setOverviewStats((prev) =>
      prev
        ? { ...prev, totalPages: liveCount }
        : {
            tenantId: currentUser.uid,
            ownerId: currentUser.uid,
            totalPages: liveCount,
            totalConversations: 0,
            totalOrders: orders.length,
            availableCredits: tenant.availableCredits,
            updatedAt: new Date().toISOString().slice(0, 10),
          }
    );
  }, [
    currentUser,
    loadMergedFacebookPages,
    buildSyncedChannels,
    aiConfig.enabled,
    orders.length,
    tenant.availableCredits,
  ]);

  useEffect(() => {
    const initial = resolveRoute(window.location.pathname);
    if (initial.redirectedFromAlias && window.location.pathname !== initial.route) {
      window.history.replaceState({}, '', initial.route);
      setRoute(initial.route);
    }
  }, []);

  useEffect(() => {
    document.title = getRouteTitle(route, language);
  }, [route, language]);

  useEffect(() => {
    const onPopState = () => {
      const resolved = resolveRoute(window.location.pathname);
      if (resolved.redirectedFromAlias) {
        window.history.replaceState({}, '', resolved.route);
      }
      setRoute(resolved.route);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((to: RoutePath) => {
    if (window.location.pathname !== to) {
      window.history.pushState({}, '', to);
    }
    setRoute(to);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const signInWithGoogle = useCallback(
    async (rememberMe = true): Promise<boolean> => {
      const res = await loginWithGoogle(rememberMe);
      if (res.ok) {
        showToast('Google অ্যাকাউন্টে সফলভাবে লগইন হয়েছে!');
        return true;
      }
      showToast(res.error || 'Google লগইন সম্পন্ন হয়নি। আবার চেষ্টা করুন।', 'warning');
      return false;
    },
    [loginWithGoogle, showToast]
  );

  const registerWithEmail = useCallback(
    async (input: RegisterEmailInput): Promise<AuthActionResult> => {
      const res = await register(input);
      if (res.ok) {
        showToast('অ্যাকাউন্ট তৈরি হয়েছে! ইমেইল যাচাই করে ক্লাউড সিঙ্ক চালু করুন।');
      }
      return res;
    },
    [register, showToast]
  );

  const loginWithEmail = useCallback(
    async (email: string, password: string, rememberMe = true): Promise<AuthActionResult> => {
      const res = await login(email, password, rememberMe);
      if (res.ok) {
        showToast('সফলভাবে লগইন হয়েছে!');
      }
      return res;
    },
    [login, showToast]
  );

  const sendResetPassword = useCallback(
    async (email: string): Promise<AuthActionResult> => {
      return resetPassword(email);
    },
    [resetPassword]
  );

  const resendVerificationEmail = useCallback(async (): Promise<AuthActionResult> => {
    const res = await resendVerification();
    if (res.ok) {
      showToast('ভেরিফিকেশন ইমেইল আবার পাঠানো হয়েছে।');
    } else if (res.error) {
      showToast(res.error, 'warning');
    }
    return res;
  }, [resendVerification, showToast]);

  const refreshAuthUser = useCallback(async (): Promise<boolean> => {
    const verified = await refreshUser();
    if (verified) {
      showToast('ইমেইল যাচাই সফল! আপনার ক্লাউড ওয়ার্কস্পেস চালু হয়েছে।');
      return true;
    }
    showToast('ইমেইল এখনো যাচাই হয়নি। ইনবক্স/স্প্যাম ফোল্ডার চেক করে লিংকে ক্লিক করুন।', 'info');
    return false;
  }, [refreshUser, showToast]);

  const signOutUser = useCallback(async () => {
    clearPendingReturnPath();
    await logout();
    showToast('সফলভাবে লগআউট হয়েছেন।', 'info');
  }, [logout, showToast]);

  const persistProduct = useCallback(
    async (item: ProductItem, isNew: boolean) => {
      if (!currentUser || !currentUser.emailVerified) return;
      try {
        await saveProductToFirestore(currentUser.uid, item, isNew);
      } catch {
        showToast('প্রোডাক্ট ক্লাউডে সংরক্ষণে সমস্যা হয়েছে।', 'warning');
      }
    },
    [currentUser, showToast]
  );

  const removeProductCloud = useCallback(
    async (id: string) => {
      if (!currentUser || !currentUser.emailVerified) return;
      try {
        await deleteProductFromFirestore(currentUser.uid, id);
      } catch {
        showToast('প্রোডাক্ট ক্লাউড থেকে মুছতে সমস্যা হয়েছে।', 'warning');
      }
    },
    [currentUser, showToast]
  );

  const persistOrder = useCallback(
    async (order: OrderRecord, isNew: boolean) => {
      if (!currentUser || !currentUser.emailVerified) return;
      try {
        await saveOrderToFirestore(currentUser.uid, order, isNew);
        if (isNew) {
          const nextCount = (overviewStats?.totalOrders ?? orders.length) + 1;
          setOverviewStats((prev) => (prev ? { ...prev, totalOrders: nextCount } : prev));
          await syncTenantOrderCount(currentUser.uid, nextCount).catch(() => {});
        }
      } catch {
        showToast('অর্ডার ক্লাউডে সংরক্ষণে সমস্যা হয়েছে।', 'warning');
      }
    },
    [currentUser, orders.length, overviewStats?.totalOrders, showToast]
  );

  const removeOrderCloud = useCallback(
    async (id: string) => {
      if (!currentUser || !currentUser.emailVerified) return;
      try {
        await deleteOrderFromFirestore(currentUser.uid, id);
        const nextCount = Math.max(0, (overviewStats?.totalOrders ?? orders.length) - 1);
        setOverviewStats((prev) => (prev ? { ...prev, totalOrders: nextCount } : prev));
        await syncTenantOrderCount(currentUser.uid, nextCount).catch(() => {});
      } catch {
        showToast('অর্ডার ক্লাউড থেকে মুছতে সমস্যা হয়েছে।', 'warning');
      }
    },
    [currentUser, orders.length, overviewStats?.totalOrders, showToast]
  );

  const persistProfile = useCallback(
    async (
      patch: Pick<TenantProfile, 'ownerName' | 'businessName' | 'email' | 'phone'> & {
        businessDescription?: string;
        address?: string;
      }
    ): Promise<boolean> => {
      if (!currentUser) return false;
      const res = await updateProfileInfo({
        fullName: patch.ownerName,
        businessName: patch.businessName,
        phone: patch.phone,
        businessDescription: patch.businessDescription,
        address: patch.address,
      });
      if (!res.ok) {
        showToast(res.error || 'প্রোফাইল ক্লাউডে সংরক্ষণে সমস্যা হয়েছে।', 'warning');
        return false;
      }
      if (!res.needsVerification) {
        setGeneralSettings((prev) => ({
          tenantId: currentUser.uid,
          ownerId: currentUser.uid,
          businessName: patch.businessName,
          businessDescription: patch.businessDescription ?? prev?.businessDescription ?? '',
          phone: patch.phone,
          email: currentUser.email || prev?.email || '',
          address: patch.address ?? prev?.address ?? '',
          updatedAt: new Date().toISOString().slice(0, 10),
        }));
      }
      return true;
    },
    [currentUser, updateProfileInfo, showToast]
  );

  const persistAIConfig = useCallback(
    async (cfg: AIAgentConfig) => {
      if (!currentUser || !currentUser.emailVerified) return;
      try {
        await saveAIConfigToFirestore(currentUser.uid, cfg);
      } catch {
        showToast('AI সেটিংস ক্লাউডে সংরক্ষণে সমস্যা হয়েছে।', 'warning');
      }
    },
    [currentUser, showToast]
  );

  const persistKnowledgeBase = useCallback(
    async (kb: KnowledgeBaseData) => {
      if (!currentUser || !currentUser.emailVerified) return;
      try {
        await saveKnowledgeBaseToFirestore(currentUser.uid, kb);
      } catch {
        showToast('নলেজ বেস ক্লাউডে সংরক্ষণে সমস্যা হয়েছে।', 'warning');
      }
    },
    [currentUser, showToast]
  );

  return (
    <AppContext.Provider
      value={{
        route,
        navigate,
        language,
        setLanguage,
        user: currentUser,
        authReady: !authLoading,
        isCloudSynced,
        dashboardLoading,
        dashboardError,
        overviewStats,
        generalSettings,
        reloadWorkspace,
        signInWithGoogle,
        registerWithEmail,
        loginWithEmail,
        sendResetPassword,
        resendVerificationEmail,
        refreshAuthUser,
        signOutUser,
        tenant,
        setTenant,
        channels,
        setChannels,
        facebookPages,
        refreshFacebookPages,
        products,
        setProducts,
        knowledgeBase,
        setKnowledgeBase,
        orders,
        setOrders,
        conversations,
        setConversations,
        aiConfig,
        setAiConfig,
        activePageId,
        setActivePageId,
        persistProduct,
        removeProductCloud,
        persistOrder,
        removeOrderCloud,
        persistProfile,
        persistAIConfig,
        persistKnowledgeBase,
        toast,
        showToast,
      }}
    >
      {children}
      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast.id}
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: 18, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 460, damping: 34 }}
            className="fixed bottom-20 left-1/2 -translate-x-1/2 lg:bottom-24 lg:left-auto lg:right-5 lg:translate-x-0 z-50 px-4 py-2.5 rounded-xl text-sm font-medium shadow-lg border max-w-[92vw] flex items-center gap-2"
            style={{
              backgroundColor:
                toast.tone === 'warning' ? '#FFFBEB' : toast.tone === 'info' ? '#EFF6FF' : '#111827',
              color:
                toast.tone === 'warning' ? '#92400E' : toast.tone === 'info' ? '#1E40AF' : '#FFFFFF',
              borderColor:
                toast.tone === 'warning' ? '#FDE68A' : toast.tone === 'info' ? '#BFDBFE' : '#1F2937',
            }}
          >
            {toast.tone === 'warning' ? (
              <AlertCircle size={16} className="shrink-0 text-amber-600" />
            ) : toast.tone === 'info' ? (
              <Info size={16} className="shrink-0 text-blue-600" />
            ) : (
              <CheckCircle2 size={16} className="shrink-0 text-emerald-400" />
            )}
            <span className="truncate">{toast.text}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
