import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  MessageSquareReply,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { fetchMetaPagesStatusFromServer } from '../services/metaService';
import type { ConnectedFacebookPage } from '../types/meta';
import {
  fetchPagePostsFromServer,
  listCommentAutomations,
  listCommentLogs,
  saveCommentAutomation,
  type CommentAutomationRecord,
  type CommentKeywordRuleItem,
  type CommentLogRecord,
  type FacebookPostItem,
} from '../services/commentAutomationService';

function createEmptyRule(): CommentKeywordRuleItem {
  return {
    id: `rule_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    keywords: [],
    matchMode: 'contains',
    publicReply: 'ধন্যবাদ {name}! আপনার ইনবক্সে বিস্তারিত পাঠানো হয়েছে।',
    privateReply: 'আসসালামু আলাইকুম {name}! আমাদের পণ্যের দাম ও অর্ডার বিস্তারিত জানতে এখানে রিপ্লাই দিন।',
    useAI: false,
    enabled: true,
  };
}

function createDefaultConfig(tenantId: string, pageId: string, pageName: string): CommentAutomationRecord {
  return {
    automationId: `auto_${pageId}`,
    tenantId,
    pageId,
    pageName,
    enabled: false,
    selectedPostIds: [],
    publicReplyEnabled: true,
    publicReplyTemplate: 'ধন্যবাদ {name}! আপনার ইনবক্সে বিস্তারিত পাঠিয়ে দেওয়া হয়েছে।',
    privateReplyEnabled: true,
    privateReplyTemplate:
      'আসসালামু আলাইকুম {name}! আপনার কমেন্টের জন্য ধন্যবাদ। পণ্যের দাম, সাইজ ও অর্ডার কনফার্ম করতে দয়া করে আমাদের ইনবক্সে জানান।',
    aiReplyEnabled: false,
    keywordRules: [
      {
        id: 'rule_price_default',
        keywords: ['দাম', 'price', 'dam', 'কত', 'koto', 'details'],
        matchMode: 'contains',
        publicReply: 'ধন্যবাদ {name}! দাম ও বিস্তারিত আপনার ইনবক্সে পাঠানো হয়েছে।',
        privateReply:
          'আসসালামু আলাইকুম {name}! আমাদের পণ্যের বর্তমান দাম ও ডেলিভারি চার্জ জানতে আপনি কোন পণ্যটি নিতে চান জানান।',
        useAI: false,
        enabled: true,
      },
    ],
    fallbackPublicReply: 'ধন্যবাদ {name}! আমাদের টিম শীঘ্রই আপনাকে ইনবক্সে যোগাযোগ করবে।',
    fallbackPrivateReply:
      'আসসালামু আলাইকুম {name}! আপনার আগ্রহের জন্য ধন্যবাদ। আমরা কীভাবে সাহায্য করতে পারি?',
  };
}

export function CommentAutomationView() {
  const { user, isCloudSynced, navigate } = useApp();

  const [pages, setPages] = useState<ConnectedFacebookPage[]>([]);
  const [selectedPageId, setSelectedPageId] = useState<string>('');
  const [automations, setAutomations] = useState<CommentAutomationRecord[]>([]);
  const [form, setForm] = useState<CommentAutomationRecord | null>(null);
  const [isNewRecord, setIsNewRecord] = useState(true);

  const [posts, setPosts] = useState<FacebookPostItem[]>([]);
  const [loadingPosts, setLoadingPosts] = useState(false);
  const [postsNotice, setPostsNotice] = useState('');

  const [logs, setLogs] = useState<CommentLogRecord[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [keywordDrafts, setKeywordDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    async function loadInitial() {
      if (!user) {
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const [metaRes, autoList, logList] = await Promise.all([
          fetchMetaPagesStatusFromServer(user).catch(() => ({ pages: [] as ConnectedFacebookPage[] })),
          isCloudSynced ? listCommentAutomations(user.uid) : Promise.resolve([]),
          isCloudSynced ? listCommentLogs(user.uid, 30) : Promise.resolve([]),
        ]);
        if (!active) return;

        const connectedPages = (metaRes.pages || []).filter((p) => p.connectionStatus !== 'Disconnected');
        setPages(connectedPages);
        setAutomations(autoList);
        setLogs(logList);

        if (connectedPages.length > 0) {
          const first = connectedPages[0];
          setSelectedPageId(first.pageId);
          const existing = autoList.find((a) => a.pageId === first.pageId);
          if (existing) {
            setForm(existing);
            setIsNewRecord(false);
            const drafts: Record<string, string> = {};
            existing.keywordRules.forEach((r) => {
              drafts[r.id] = r.keywords.join(', ');
            });
            setKeywordDrafts(drafts);
          } else {
            const def = createDefaultConfig(user.uid, first.pageId, first.pageName);
            setForm(def);
            setIsNewRecord(true);
            setKeywordDrafts({ rule_price_default: def.keywordRules[0].keywords.join(', ') });
          }
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadInitial();
    return () => {
      active = false;
    };
  }, [user, isCloudSynced]);

  const handleSelectPage = (pageId: string) => {
    setSelectedPageId(pageId);
    setPosts([]);
    setPostsNotice('');
    setBanner(null);
    if (!user) return;
    const pg = pages.find((p) => p.pageId === pageId);
    const existing = automations.find((a) => a.pageId === pageId);
    if (existing) {
      setForm(existing);
      setIsNewRecord(false);
      const drafts: Record<string, string> = {};
      existing.keywordRules.forEach((r) => {
        drafts[r.id] = r.keywords.join(', ');
      });
      setKeywordDrafts(drafts);
    } else {
      const def = createDefaultConfig(user.uid, pageId, pg?.pageName || 'Facebook Page');
      setForm(def);
      setIsNewRecord(true);
      setKeywordDrafts({ rule_price_default: def.keywordRules[0].keywords.join(', ') });
    }
  };

  const handleLoadPosts = async () => {
    if (!user || !selectedPageId) return;
    setLoadingPosts(true);
    setPostsNotice('');
    const res = await fetchPagePostsFromServer(user, selectedPageId);
    setLoadingPosts(false);
    if (!res.ok) {
      setPostsNotice(res.error || 'পোস্ট তালিকা আনা যায়নি।');
      return;
    }
    setPosts(res.posts);
    if (res.posts.length === 0) {
      setPostsNotice('এই পেজে কোনো সাম্প্রতিক পোস্ট পাওয়া যায়নি।');
    }
  };

  const handleRefreshLogs = async () => {
    if (!user || !isCloudSynced) return;
    setLoadingLogs(true);
    const updated = await listCommentLogs(user.uid, 30);
    setLogs(updated);
    setLoadingLogs(false);
  };

  const togglePostSelection = (postId: string) => {
    if (!form) return;
    const exists = form.selectedPostIds.includes(postId);
    setForm({
      ...form,
      selectedPostIds: exists
        ? form.selectedPostIds.filter((id) => id !== postId)
        : [...form.selectedPostIds, postId],
    });
  };

  const handleAddRule = () => {
    if (!form) return;
    const next = createEmptyRule();
    setForm({ ...form, keywordRules: [...form.keywordRules, next] });
    setKeywordDrafts((prev) => ({ ...prev, [next.id]: '' }));
  };

  const handleUpdateRule = (id: string, patch: Partial<CommentKeywordRuleItem>) => {
    if (!form) return;
    setForm({
      ...form,
      keywordRules: form.keywordRules.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    });
  };

  const handleRemoveRule = (id: string) => {
    if (!form) return;
    setForm({ ...form, keywordRules: form.keywordRules.filter((r) => r.id !== id) });
  };

  const handleSave = async () => {
    if (!user || !form) return;
    if (!isCloudSynced) {
      setBanner({ type: 'err', text: 'সেটিংস সংরক্ষণ করতে আগে আপনার ইমেইল যাচাই করুন।' });
      return;
    }

    const syncedRules = form.keywordRules.map((r) => ({
      ...r,
      keywords: (keywordDrafts[r.id] ?? r.keywords.join(', '))
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean),
    }));

    setSaving(true);
    setBanner(null);
    try {
      const updatedRecord: CommentAutomationRecord = {
        ...form,
        keywordRules: syncedRules,
      };
      await saveCommentAutomation(user.uid, updatedRecord, isNewRecord);
      setForm(updatedRecord);
      setIsNewRecord(false);
      setAutomations((prev) => {
        const rest = prev.filter((a) => a.automationId !== updatedRecord.automationId);
        return [...rest, updatedRecord];
      });
      setBanner({ type: 'ok', text: 'কমেন্ট অটোমেশন সেটিংস সফলভাবে সংরক্ষণ করা হয়েছে।' });
    } catch {
      setBanner({ type: 'err', text: 'সেটিংস সংরক্ষণ করতে সমস্যা হয়েছে। আবার চেষ্টা করুন।' });
    } finally {
      setSaving(false);
    }
  };

  const statusLabel = (s: CommentLogRecord['privateReplyStatus']) => {
    switch (s) {
      case 'sent':
        return { text: 'পাঠানো হয়েছে', cls: 'bg-emerald-50 text-emerald-700' };
      case 'failed':
        return { text: 'ব্যর্থ', cls: 'bg-rose-50 text-rose-700' };
      case 'skipped_policy_expired':
        return { text: '৭ দিন অতিক্রান্ত', cls: 'bg-amber-50 text-amber-800' };
      case 'skipped_duplicate':
        return { text: 'ইতিমধ্যে পাঠানো', cls: 'bg-gray-100 text-gray-600' };
      default:
        return { text: 'বাদ দেওয়া', cls: 'bg-gray-100 text-gray-500' };
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2.5">
            <MessageSquareReply className="text-[#D9571A]" size={26} />
            কমেন্ট-টু-ইনবক্স অটোমেশন
          </h1>
          <p className="text-sm text-gray-600 mt-1">
            আপনার Facebook পেজের পোস্টে কাস্টমার কমেন্ট করলে স্বয়ংক্রিয়ভাবে পাবলিক রিপ্লাই ও ইনবক্সে প্রাইভেট মেসেজ পাঠান।
          </p>
        </div>
        {form && (
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold shadow-sm disabled:opacity-60"
          >
            <Save size={16} />
            {saving ? 'সংরক্ষণ হচ্ছে...' : 'সেটিংস সংরক্ষণ করুন'}
          </button>
        )}
      </div>

      {banner && (
        <div
          className={`p-3.5 rounded-xl border text-sm flex items-center gap-2.5 ${
            banner.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {banner.type === 'ok' ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
          <span>{banner.text}</span>
        </div>
      )}

      {/* Meta Policy Notice */}
      <div className="p-4 rounded-2xl bg-amber-50/80 border border-amber-200/80 text-amber-900 text-xs sm:text-sm space-y-1">
        <div className="font-semibold">Meta প্ল্যাটফর্ম নীতিমালা নোট:</div>
        <p className="text-amber-800 leading-relaxed">
          প্রতিটি কমেন্টে সর্বোচ্চ ১ বার প্রাইভেট ইনবক্স রিপ্লাই পাঠানো যায় এবং কমেন্ট করার ৭ দিনের মধ্যে তা পাঠাতে হয়। অটোমেশন চালু করতে Meta App-এ <span className="font-semibold">pages_read_engagement</span>, <span className="font-semibold">pages_manage_engagement</span>, <span className="font-semibold">pages_messaging</span> পারমিশন এবং <span className="font-semibold">feed</span> ওয়েবহুক সাবস্ক্রাইব করা থাকতে হবে।
        </p>
      </div>

      {loading ? (
        <div className="p-8 rounded-2xl bg-white border border-gray-200 text-center text-sm text-gray-500">
          লোড হচ্ছে...
        </div>
      ) : pages.length === 0 ? (
        <div className="p-8 rounded-2xl bg-white border border-gray-200 text-center space-y-3">
          <MessageSquareReply size={36} className="mx-auto text-gray-300" />
          <h2 className="text-lg font-bold text-gray-900">কোনো সংযুক্ত Facebook পেজ পাওয়া যায়নি</h2>
          <p className="text-sm text-gray-600 max-w-md mx-auto">
            কমেন্ট অটোমেশন সেটআপ করতে প্রথমে আপনার Facebook পেজটি SalesPilot AI-এর সাথে সংযোগ করুন।
          </p>
          <button
            type="button"
            onClick={() => navigate('/dashboard/pages')}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold"
          >
            Facebook পেজ সংযোগ করুন
          </button>
        </div>
      ) : (
        form && (
          <div className="space-y-6">
            {/* Page Selector & Global Toggle */}
            <div className="p-5 rounded-2xl bg-white border border-gray-200 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1.5 flex-1 max-w-md">
                <label className="block text-xs font-semibold text-gray-600">
                  Facebook পেজ নির্বাচন করুন
                </label>
                <select
                  value={selectedPageId}
                  onChange={(e) => handleSelectPage(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#D9571A]/30 focus:border-[#D9571A]"
                >
                  {pages.map((p) => (
                    <option key={p.pageId} value={p.pageId}>
                      {p.pageName} ({p.connectionStatus})
                    </option>
                  ))}
                </select>
              </div>

              <label className="flex items-center gap-3 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={form.enabled}
                  onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
                  className="sr-only peer"
                />
                <div className="w-11 h-6 bg-gray-200 peer-checked:bg-[#D9571A] rounded-full relative transition-colors">
                  <div
                    className={`w-5 h-5 bg-white rounded-full shadow-xs absolute top-0.5 transition-all ${
                      form.enabled ? 'left-[22px]' : 'left-0.5'
                    }`}
                  />
                </div>
                <span className="text-sm font-semibold text-gray-900">
                  {form.enabled ? 'অটোমেশন চালু আছে' : 'অটোমেশন বন্ধ আছে'}
                </span>
              </label>
            </div>

            {/* Reply Templates */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="p-5 rounded-2xl bg-white border border-gray-200 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-gray-900">পাবলিক কমেন্ট রিপ্লাই</h2>
                  <input
                    type="checkbox"
                    checked={form.publicReplyEnabled}
                    onChange={(e) => setForm({ ...form, publicReplyEnabled: e.target.checked })}
                    className="w-4 h-4 accent-[#D9571A]"
                  />
                </div>
                <p className="text-xs text-gray-500">
                  কাস্টমারের নাম দেখাতে <code className="px-1 py-0.5 bg-gray-100 rounded">{'{name}'}</code> ব্যবহার করুন।
                </p>
                <textarea
                  rows={3}
                  value={form.publicReplyTemplate}
                  onChange={(e) => setForm({ ...form, publicReplyTemplate: e.target.value })}
                  placeholder="যেমন: ধন্যবাদ {name}! আপনার ইনবক্সে বিস্তারিত পাঠানো হয়েছে।"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#D9571A]/30 focus:border-[#D9571A]"
                />
              </div>

              <div className="p-5 rounded-2xl bg-white border border-gray-200 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-gray-900">প্রাইভেট ইনবক্স রিপ্লাই</h2>
                  <input
                    type="checkbox"
                    checked={form.privateReplyEnabled}
                    onChange={(e) => setForm({ ...form, privateReplyEnabled: e.target.checked })}
                    className="w-4 h-4 accent-[#D9571A]"
                  />
                </div>
                <p className="text-xs text-gray-500">
                  সর্বোচ্চ ১ বার পাঠানো হবে (কমেন্টের ৭ দিনের মধ্যে)।
                </p>
                <textarea
                  rows={3}
                  value={form.privateReplyTemplate}
                  onChange={(e) => setForm({ ...form, privateReplyTemplate: e.target.value })}
                  placeholder="যেমন: আসসালামু আলাইকুম {name}! আমাদের পণ্যের দাম জানতে..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#D9571A]/30 focus:border-[#D9571A]"
                />
              </div>
            </div>

            {/* Optional Gemini AI Toggle */}
            <div className="p-5 rounded-2xl bg-white border border-gray-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#FDF2EB] text-[#D9571A] flex items-center justify-center shrink-0">
                  <Sparkles size={20} />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-gray-900">AI-সহায়তায় স্মার্ট কমেন্ট রিপ্লাই</h3>
                  <p className="text-xs text-gray-600 mt-0.5">
                    চালু থাকলে আপনার প্রোডাক্ট ক্যাটালগ ও নলেজ বেস অনুযায়ী বাংলা/বাংলিশ/ইংরেজিতে কমেন্ট অনুযায়ী কাস্টম রিপ্লাই তৈরি হবে। (costPrice কখনোই ব্যবহৃত হবে না)
                  </p>
                </div>
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={form.aiReplyEnabled}
                  onChange={(e) => setForm({ ...form, aiReplyEnabled: e.target.checked })}
                  className="w-4 h-4 accent-[#D9571A]"
                />
                <span className="text-sm font-semibold text-gray-800">সক্রিয় করুন</span>
              </label>
            </div>

            {/* Eligible Posts Selector */}
            <div className="p-5 rounded-2xl bg-white border border-gray-200 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-gray-900">নির্দিষ্ট পোস্ট নির্বাচন (ঐচ্ছিক)</h2>
                  <p className="text-xs text-gray-500 mt-0.5">
                    কোনো পোস্ট নির্বাচন না করলে পেজের সকল পোস্টে অটোমেশন কাজ করবে। বর্তমানে নির্বাচিত: {form.selectedPostIds.length} টি।
                  </p>
                </div>
                <button
                  type="button"
                  disabled={loadingPosts}
                  onClick={handleLoadPosts}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-gray-300 bg-white hover:bg-gray-50 text-xs font-semibold text-gray-700 disabled:opacity-60"
                >
                  <RefreshCw size={14} className={loadingPosts ? 'animate-spin' : ''} />
                  পোস্ট তালিকা লোড করুন
                </button>
              </div>
              {postsNotice && (
                <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-3">
                  {postsNotice}
                </div>
              )}
              {posts.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-72 overflow-y-auto pr-1">
                  {posts.map((post) => {
                    const selected = form.selectedPostIds.includes(post.id);
                    return (
                      <label
                        key={post.id}
                        className={`p-3 rounded-xl border cursor-pointer flex items-start gap-2.5 text-xs transition-colors ${
                          selected
                            ? 'border-[#D9571A] bg-[#FDF2EB]/60'
                            : 'border-gray-200 hover:bg-gray-50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={() => togglePostSelection(post.id)}
                          className="mt-0.5 accent-[#D9571A]"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-gray-900 line-clamp-2">{post.message}</div>
                          <div className="text-[11px] text-gray-500 mt-1 flex items-center gap-2">
                            <span>{post.createdTime ? post.createdTime.slice(0, 10) : post.id}</span>
                            {post.permalinkUrl && (
                              <a
                                href={post.permalinkUrl}
                                target="_blank"
                                rel="noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="inline-flex items-center gap-0.5 text-[#D9571A] hover:underline"
                              >
                                দেখুন <ExternalLink size={11} />
                              </a>
                            )}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Keyword Rules */}
            <div className="p-5 rounded-2xl bg-white border border-gray-200 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-gray-900">কীওয়ার্ড-ভিত্তিক নিয়ম (বাংলা / বাংলিশ / ইংরেজি)</h2>
                  <p className="text-xs text-gray-500 mt-0.5">
                    কমা (,) দিয়ে একাধিক কীওয়ার্ড লিখুন। যেমন: দাম, price, dam, কত
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleAddRule}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gray-900 hover:bg-gray-800 text-white text-xs font-semibold"
                >
                  <Plus size={14} /> নতুন নিয়ম
                </button>
              </div>

              <div className="space-y-4">
                {form.keywordRules.map((rule, idx) => (
                  <div
                    key={rule.id}
                    className="p-4 rounded-xl border border-gray-200 bg-gray-50/60 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-xs font-bold text-gray-700">নিয়ম #{idx + 1}</span>
                      <div className="flex items-center gap-3">
                        <label className="inline-flex items-center gap-1.5 text-xs text-gray-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={rule.useAI}
                            onChange={(e) => handleUpdateRule(rule.id, { useAI: e.target.checked })}
                            className="accent-[#D9571A]"
                          />
                          AI রিপ্লাই
                        </label>
                        <button
                          type="button"
                          onClick={() => handleRemoveRule(rule.id)}
                          className="text-rose-600 hover:text-rose-700 p-1 rounded-lg hover:bg-rose-50"
                          title="নিয়ম মুছুন"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div className="md:col-span-2">
                        <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                          কীওয়ার্ডসমূহ
                        </label>
                        <input
                          type="text"
                          value={keywordDrafts[rule.id] ?? rule.keywords.join(', ')}
                          onChange={(e) =>
                            setKeywordDrafts((prev) => ({ ...prev, [rule.id]: e.target.value }))
                          }
                          placeholder="দাম, price, dam, details"
                          className="w-full px-3 py-2 rounded-lg border border-gray-300 bg-white text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                          ম্যাচ মোড
                        </label>
                        <select
                          value={rule.matchMode}
                          onChange={(e) =>
                            handleUpdateRule(rule.id, {
                              matchMode: e.target.value === 'exact' ? 'exact' : 'contains',
                            })
                          }
                          className="w-full px-3 py-2 rounded-lg border border-gray-300 bg-white text-sm"
                        >
                          <option value="contains">শব্দ থাকলে (Contains)</option>
                          <option value="exact">হুবহু মিললে (Exact)</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                          পাবলিক রিপ্লাই টেমপ্লেট
                        </label>
                        <input
                          type="text"
                          value={rule.publicReply}
                          onChange={(e) => handleUpdateRule(rule.id, { publicReply: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg border border-gray-300 bg-white text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                          প্রাইভেট ইনবক্স রিপ্লাই টেমপ্লেট
                        </label>
                        <input
                          type="text"
                          value={rule.privateReply}
                          onChange={(e) => handleUpdateRule(rule.id, { privateReply: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg border border-gray-300 bg-white text-sm"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Fallback Responses */}
            <div className="p-5 rounded-2xl bg-white border border-gray-200 space-y-3">
              <h2 className="text-base font-bold text-gray-900">ডিফল্ট ফলব্যাক উত্তর (কোনো কীওয়ার্ড না মিললে)</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">
                    ফলব্যাক পাবলিক রিপ্লাই
                  </label>
                  <textarea
                    rows={2}
                    value={form.fallbackPublicReply}
                    onChange={(e) => setForm({ ...form, fallbackPublicReply: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">
                    ফলব্যাক প্রাইভেট রিপ্লাই
                  </label>
                  <textarea
                    rows={2}
                    value={form.fallbackPrivateReply}
                    onChange={(e) => setForm({ ...form, fallbackPrivateReply: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 text-sm"
                  />
                </div>
              </div>
            </div>

            {/* Activity Logs */}
            <div className="p-5 rounded-2xl bg-white border border-gray-200 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-gray-900">সাম্প্রতিক কমেন্ট অ্যাক্টিভিটি লগ</h2>
                <button
                  type="button"
                  disabled={loadingLogs}
                  onClick={handleRefreshLogs}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-300 text-xs font-semibold text-gray-700 hover:bg-gray-50"
                >
                  <RefreshCw size={13} className={loadingLogs ? 'animate-spin' : ''} />
                  রিফ্রেশ
                </button>
              </div>
              {logs.length === 0 ? (
                <div className="text-sm text-gray-500 py-6 text-center">
                  এখনো কোনো কমেন্ট অটোমেশন লগ জমা হয়নি। Facebook ওয়েবহুক থেকে কমেন্ট এলে এখানে দেখা যাবে।
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-gray-200 text-gray-500">
                        <th className="py-2 pr-3 font-semibold">কাস্টমার</th>
                        <th className="py-2 pr-3 font-semibold">কমেন্ট</th>
                        <th className="py-2 pr-3 font-semibold">ম্যাচ</th>
                        <th className="py-2 pr-3 font-semibold">পাবলিক</th>
                        <th className="py-2 pr-3 font-semibold">প্রাইভেট</th>
                        <th className="py-2 font-semibold">সময়</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {logs.map((log) => {
                        const pr = statusLabel(log.privateReplyStatus);
                        return (
                          <tr key={log.logId}>
                            <td className="py-2.5 pr-3 font-medium text-gray-900 whitespace-nowrap">
                              {log.commenterName}
                            </td>
                            <td className="py-2.5 pr-3 text-gray-700 max-w-[260px] truncate">
                              {log.commentText}
                            </td>
                            <td className="py-2.5 pr-3 text-gray-600">
                              {log.usedAI ? 'AI' : log.matchedKeyword || 'ফলব্যাক'}
                            </td>
                            <td className="py-2.5 pr-3">
                              <span
                                className={`px-2 py-0.5 rounded-md font-semibold ${
                                  log.publicReplyStatus === 'sent'
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : log.publicReplyStatus === 'failed'
                                    ? 'bg-rose-50 text-rose-700'
                                    : 'bg-gray-100 text-gray-500'
                                }`}
                              >
                                {log.publicReplyStatus === 'sent'
                                  ? 'সফল'
                                  : log.publicReplyStatus === 'failed'
                                  ? 'ব্যর্থ'
                                  : 'বাদ'}
                              </span>
                            </td>
                            <td className="py-2.5 pr-3">
                              <span className={`px-2 py-0.5 rounded-md font-semibold ${pr.cls}`}>
                                {pr.text}
                              </span>
                            </td>
                            <td className="py-2.5 text-gray-500 whitespace-nowrap">
                              {log.createdAt ? log.createdAt.slice(0, 16).replace('T', ' ') : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )
      )}
    </div>
  );
}
