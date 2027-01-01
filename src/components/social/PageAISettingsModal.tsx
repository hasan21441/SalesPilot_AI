import React, { useEffect, useMemo, useState } from 'react';
import { type User } from 'firebase/auth';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Package,
  RefreshCw,
  Search,
  Sparkles,
  Webhook,
  X,
} from 'lucide-react';
import type { ConnectedFacebookPage, PageAISettings, PageWebhookStatus } from '../../types/meta';
import type { ProductItem } from '../../types/saas';
import { fetchMetaPageSettings, saveMetaPageSettings } from '../../services/metaService';

interface PageAISettingsModalProps {
  page: ConnectedFacebookPage;
  products: ProductItem[];
  webhookStatus?: PageWebhookStatus;
  user: User;
  bn: boolean;
  onClose: () => void;
  onSaved: (settings: PageAISettings) => void;
  showToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

const LANGUAGE_OPTIONS: Array<{
  value: PageAISettings['languageOverride'];
  labelBn: string;
  labelEn: string;
}> = [
  { value: 'inherit', labelBn: 'মূল AI Agent সেটিংস অনুসরণ করুন', labelEn: 'Inherit global AI Agent setting' },
  { value: 'auto', labelBn: 'স্বয়ংক্রিয় (কাস্টমারের ভাষা অনুযায়ী)', labelEn: 'Auto-detect customer language' },
  { value: 'bn', labelBn: 'বাংলা (Bengali)', labelEn: 'Bengali (বাংলা)' },
  { value: 'en', labelBn: 'English', labelEn: 'English' },
  { value: 'banglish', labelBn: 'Banglish (বাংলা + ইংরেজি)', labelEn: 'Banglish (Mixed)' },
];

export function PageAISettingsModal({
  page,
  products,
  webhookStatus,
  user,
  bn,
  onClose,
  onSaved,
  showToast,
}: PageAISettingsModalProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<PageAISettings | null>(null);
  const [productQuery, setProductQuery] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    fetchMetaPageSettings(user, page.pageId)
      .then((settings) => {
        if (!active) return;
        setDraft({
          ...settings,
          businessInfoOverride: settings.businessInfoOverride || '',
          languageOverride: settings.languageOverride || 'inherit',
          connectedProductIds: Array.isArray(settings.connectedProductIds)
            ? settings.connectedProductIds
            : [],
        });
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(
          err instanceof Error
            ? err.message
            : bn
            ? 'পেজ AI সেটিংস লোড করা যায়নি।'
            : 'Could not load page AI settings.'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user, page.pageId, bn]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, saving]);

  const filteredProducts = useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
    );
  }, [products, productQuery]);

  const selectedIds = draft?.connectedProductIds ?? [];
  const selectedCount = selectedIds.length;

  const toggleProduct = (productId: string) => {
    if (!draft) return;
    const exists = draft.connectedProductIds.includes(productId);
    const next = exists
      ? draft.connectedProductIds.filter((id) => id !== productId)
      : [...draft.connectedProductIds, productId].slice(0, 100);
    setDraft({ ...draft, connectedProductIds: next });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    setSaving(true);
    setLoadError(null);
    try {
      const saved = await saveMetaPageSettings(user, page.pageId, {
        businessNameOverride: draft.businessNameOverride,
        businessInfoOverride: draft.businessInfoOverride,
        languageOverride: draft.languageOverride,
        connectedProductIds: draft.connectedProductIds,
        welcomeMessage: draft.welcomeMessage,
        customInstructions: draft.customInstructions,
        autoReplyDelaySec: draft.autoReplyDelaySec,
        autoCollectOrderOverride: draft.autoCollectOrderOverride,
      });
      showToast(
        bn
          ? `“${page.pageName}”-এর Sales Agent সেটিংস সংরক্ষিত হয়েছে।`
          : `Saved Sales Agent settings for "${page.pageName}".`,
        'success'
      );
      onSaved(saved);
      onClose();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : bn
          ? 'পেজ AI সেটিংস সংরক্ষণ করা যায়নি।'
          : 'Failed to save page AI settings.';
      setLoadError(msg);
      showToast(msg, 'warning');
    } finally {
      setSaving(false);
    }
  };

  const isConnected = page.connectionStatus === 'Connected';
  const tokenOk = isConnected && Boolean(page.lastTokenValidationAt);
  const webhookOk = Boolean(webhookStatus?.subscribed);
  const agentActive = isConnected && page.aiAgentEnabled;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[3px] modal-backdrop-enter"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="page-ai-settings-title"
        className="bg-white dark:bg-[#171A21] rounded-2xl border border-gray-200 dark:border-gray-800 max-w-2xl w-full shadow-2xl modal-panel-enter max-h-[90vh] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-100 dark:border-gray-800 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3
              id="page-ai-settings-title"
              className="text-base font-bold text-gray-900 dark:text-gray-100 truncate"
            >
              {page.pageName} — {bn ? 'পেজভিত্তিক AI Sales Agent সেটিংস' : 'Page AI Sales Agent Settings'}
            </h3>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
              {bn
                ? 'খালি রাখলে আপনার ব্যবসার মূল নলেজ বেস, ক্যাটালগ ও AI Agent সেটিংস ব্যবহৃত হবে। মূল AI Assistant অপরিবর্তিত থাকে।'
                : 'Blank fields inherit your main workspace settings. Your dashboard AI Assistant remains independent.'}
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 shrink-0"
            aria-label={bn ? 'বন্ধ করুন' : 'Close'}
          >
            <X size={18} />
          </button>
        </div>

        {/* Live Automation Status Strip (unboxed, honest) */}
        <div className="px-6 py-2.5 bg-gray-50 dark:bg-[#11141B] border-b border-gray-100 dark:border-gray-800 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] shrink-0">
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2
              size={13}
              className={isConnected ? 'text-emerald-600' : 'text-amber-600'}
            />
            <span className="text-gray-500 dark:text-gray-400">{bn ? 'সংযোগ:' : 'Connection:'}</span>
            <span
              className={`font-semibold ${
                isConnected ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'
              }`}
            >
              {page.connectionStatus}
            </span>
          </span>
          <span className="text-gray-300 dark:text-gray-700">·</span>
          <span className="inline-flex items-center gap-1.5">
            <span className="text-gray-500 dark:text-gray-400">{bn ? 'টোকেন:' : 'Token:'}</span>
            <span
              className={`font-semibold ${
                tokenOk ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'
              }`}
            >
              {tokenOk
                ? bn
                  ? 'যাচাইকৃত'
                  : 'Verified'
                : bn
                ? 'যাচাই প্রয়োজন'
                : 'Unverified'}
            </span>
          </span>
          <span className="text-gray-300 dark:text-gray-700">·</span>
          <span className="inline-flex items-center gap-1.5">
            <Webhook size={12} className={webhookOk ? 'text-emerald-600' : 'text-gray-400'} />
            <span className="text-gray-500 dark:text-gray-400">Webhook:</span>
            <span
              className={`font-semibold ${
                webhookOk
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-amber-700 dark:text-amber-400'
              }`}
            >
              {webhookOk
                ? bn
                  ? 'সক্রিয়'
                  : 'Active'
                : bn
                ? 'সক্রিয় নয়'
                : 'Not Active'}
            </span>
          </span>
          <span className="text-gray-300 dark:text-gray-700">·</span>
          <span className="inline-flex items-center gap-1.5">
            <Sparkles size={12} className={agentActive ? 'text-emerald-600' : 'text-gray-400'} />
            <span className="text-gray-500 dark:text-gray-400">Sales Agent:</span>
            <span
              className={`font-semibold ${
                agentActive
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-gray-600 dark:text-gray-400'
              }`}
            >
              {agentActive
                ? bn
                  ? 'চালু'
                  : 'Enabled'
                : bn
                ? 'বন্ধ'
                : 'Disabled'}
            </span>
          </span>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {loadError && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
              <AlertCircle size={15} className="shrink-0 mt-0.5 text-rose-600" />
              <span>{loadError}</span>
            </div>
          )}

          {loading || !draft ? (
            <div className="py-12 flex items-center justify-center gap-2 text-sm text-gray-500 dark:text-gray-400">
              <RefreshCw size={16} className="animate-spin text-[#D9571A]" />
              <span>{bn ? 'সেটিংস লোড হচ্ছে...' : 'Loading settings...'}</span>
            </div>
          ) : (
            <form id="page-ai-settings-form" onSubmit={(e) => void handleSave(e)} className="space-y-5">
              {/* Row 1: Business Name + Language */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 dark:text-gray-200 mb-1.5">
                    {bn ? 'ব্যবসার নাম ওভাররাইড (ঐচ্ছিক)' : 'Business Name Override (Optional)'}
                  </label>
                  <input
                    type="text"
                    maxLength={160}
                    value={draft.businessNameOverride}
                    onChange={(e) =>
                      setDraft({ ...draft, businessNameOverride: e.target.value })
                    }
                    placeholder={page.pageName}
                    className="w-full px-3.5 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-[#11141B] text-sm text-gray-900 dark:text-gray-100 outline-none focus:bg-white dark:focus:bg-[#171A21] focus:border-[#D9571A]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-700 dark:text-gray-200 mb-1.5">
                    {bn ? 'উত্তরের ভাষা' : 'Response Language'}
                  </label>
                  <select
                    value={draft.languageOverride}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        languageOverride: e.target.value as PageAISettings['languageOverride'],
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-[#11141B] text-sm text-gray-900 dark:text-gray-100 outline-none focus:border-[#D9571A]"
                  >
                    {LANGUAGE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {bn ? opt.labelBn : opt.labelEn}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Row 2: Business Info Override */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-gray-700 dark:text-gray-200">
                    {bn ? 'এই পেজের ব্যবসার তথ্য (ঐচ্ছিক)' : 'Page Business Information (Optional)'}
                  </label>
                  <span className="text-[11px] text-gray-400 tabular-nums">
                    {draft.businessInfoOverride.length}/1500
                  </span>
                </div>
                <textarea
                  rows={3}
                  maxLength={1500}
                  value={draft.businessInfoOverride}
                  onChange={(e) =>
                    setDraft({ ...draft, businessInfoOverride: e.target.value })
                  }
                  placeholder={
                    bn
                      ? 'এই পেজের আলাদা ঠিকানা, ডেলিভারি সময়, পেমেন্ট তথ্য বা ব্র্যান্ড পরিচয় লিখুন...'
                      : 'Add page-specific address, delivery SLA, payment rules, or brand overview...'
                  }
                  className="w-full px-3.5 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-[#11141B] text-sm text-gray-900 dark:text-gray-100 outline-none focus:bg-white dark:focus:bg-[#171A21] focus:border-[#D9571A]"
                />
              </div>

              {/* Row 3: Connected Products Selector */}
              <div className="pt-4 border-t border-gray-100 dark:border-gray-800 space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-gray-800 dark:text-gray-100 inline-flex items-center gap-1.5">
                      <Package size={14} className="text-[#D9571A]" />
                      {bn ? 'সংযুক্ত প্রোডাক্টসমূহ' : 'Connected Products'}
                    </div>
                    <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 tabular-nums">
                      {selectedCount === 0
                        ? bn
                          ? 'কোনো নির্দিষ্ট প্রোডাক্ট বাছাই করা হয়নি — সব সক্রিয় প্রোডাক্ট ব্যবহার হবে।'
                          : 'No filter set — all active catalog products will be used.'
                        : bn
                        ? `${selectedCount}টি প্রোডাক্ট এই পেজের Sales Agent-এর সাথে যুক্ত।`
                        : `${selectedCount} product(s) scoped to this Page's Sales Agent.`}
                    </p>
                  </div>
                  {selectedCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setDraft({ ...draft, connectedProductIds: [] })}
                      className="text-xs font-semibold text-[#D9571A] hover:underline self-start sm:self-center whitespace-nowrap"
                    >
                      {bn ? 'সব প্রোডাক্ট ব্যবহার করুন' : 'Clear selection'}
                    </button>
                  )}
                </div>

                {products.length === 0 ? (
                  <p className="text-xs text-gray-500 dark:text-gray-400 py-3">
                    {bn
                      ? 'আপনার ক্যাটালগে এখনো কোনো প্রোডাক্ট নেই। প্রোডাক্ট যুক্ত করলে এখানে বাছাই করতে পারবেন।'
                      : 'No products found in your catalog yet. Add products to link them to this Page.'}
                  </p>
                ) : (
                  <div className="space-y-2">
                    <div className="relative">
                      <Search
                        size={14}
                        className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none"
                      />
                      <input
                        type="text"
                        value={productQuery}
                        onChange={(e) => setProductQuery(e.target.value)}
                        placeholder={
                          bn ? 'প্রোডাক্টের নাম, SKU বা ক্যাটাগরি খুঁজুন...' : 'Search by name, SKU, or category...'
                        }
                        className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#11141B] text-xs text-gray-900 dark:text-gray-100 outline-none focus:border-[#D9571A]"
                      />
                    </div>

                    <div className="max-h-48 overflow-y-auto divide-y divide-gray-100 dark:divide-gray-800 border border-gray-200 dark:border-gray-800 rounded-xl bg-white dark:bg-[#11141B]">
                      {filteredProducts.length === 0 ? (
                        <div className="px-3 py-4 text-center text-xs text-gray-500">
                          {bn ? 'মিলে যায় এমন কোনো প্রোডাক্ট পাওয়া যায়নি।' : 'No matching products.'}
                        </div>
                      ) : (
                        filteredProducts.map((product) => {
                          const checked = selectedIds.includes(product.id);
                          const effectivePrice =
                            product.discountPrice && product.discountPrice > 0
                              ? product.discountPrice
                              : product.regularPrice;
                          return (
                            <label
                              key={product.id}
                              className={`flex items-center gap-3 px-3 py-2.5 cursor-pointer transition-colors ${
                                checked
                                  ? 'bg-[#FFF5EE]/70 dark:bg-[#D9571A]/10'
                                  : 'hover:bg-gray-50 dark:hover:bg-gray-800/40'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleProduct(product.id)}
                                className="h-4 w-4 accent-[#D9571A] shrink-0"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="text-xs font-semibold text-gray-900 dark:text-gray-100 truncate">
                                  {product.name}
                                </div>
                                <div className="text-[11px] text-gray-500 dark:text-gray-400 truncate tabular-nums">
                                  {product.sku || '—'} · {product.category || 'General'} · ৳{effectivePrice.toLocaleString('en-US')}
                                  {product.stockStatus === 'out_of_stock'
                                    ? bn
                                      ? ' · স্টক শেষ'
                                      : ' · Out of stock'
                                    : ''}
                                </div>
                              </div>
                              {checked && <Check size={14} className="text-[#D9571A] shrink-0" />}
                            </label>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Row 4: Welcome & Instructions */}
              <div className="pt-4 border-t border-gray-100 dark:border-gray-800 space-y-4">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-semibold text-gray-700 dark:text-gray-200">
                      {bn ? 'পেজভিত্তিক ওয়েলকাম মেসেজ (ঐচ্ছিক)' : 'Welcome Message Override (Optional)'}
                    </label>
                    <span className="text-[11px] text-gray-400 tabular-nums">
                      {draft.welcomeMessage.length}/400
                    </span>
                  </div>
                  <textarea
                    rows={2}
                    maxLength={400}
                    value={draft.welcomeMessage}
                    onChange={(e) => setDraft({ ...draft, welcomeMessage: e.target.value })}
                    placeholder={
                      bn
                        ? 'আসসালামু আলাইকুম! আমাদের পেজে স্বাগতম, কীভাবে সাহায্য করতে পারি?'
                        : 'Hello! Welcome to our page. How can we help you today?'
                    }
                    className="w-full px-3.5 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-[#11141B] text-sm text-gray-900 dark:text-gray-100 outline-none focus:bg-white dark:focus:bg-[#171A21] focus:border-[#D9571A]"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-semibold text-gray-700 dark:text-gray-200">
                      {bn ? 'সেলস নির্দেশনা (Sales Instructions)' : 'Custom Sales Instructions'}
                    </label>
                    <span className="text-[11px] text-gray-400 tabular-nums">
                      {draft.customInstructions.length}/1000
                    </span>
                  </div>
                  <textarea
                    rows={3}
                    maxLength={1000}
                    value={draft.customInstructions}
                    onChange={(e) =>
                      setDraft({ ...draft, customInstructions: e.target.value })
                    }
                    placeholder={
                      bn
                        ? 'যেমন: ডিসকাউন্ট জিজ্ঞাসা করলে আগে বান্ডেল অফার জানাবে, অর্ডারের আগে ফোন নম্বর ও পূর্ণ ঠিকানা নিশ্চিত করবে।'
                        : 'e.g., Mention bundle offers before discounting, confirm phone & address before order placement.'
                    }
                    className="w-full px-3.5 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-[#11141B] text-sm text-gray-900 dark:text-gray-100 outline-none focus:bg-white dark:focus:bg-[#171A21] focus:border-[#D9571A]"
                  />
                </div>

                {/* Row 5: Delay + Auto Order */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 dark:text-gray-200 mb-1.5">
                      {bn ? 'রিপ্লাই বিলম্ব (Delay)' : 'Auto-Reply Delay'}
                    </label>
                    <select
                      value={String(draft.autoReplyDelaySec || 0)}
                      onChange={(e) =>
                        setDraft({ ...draft, autoReplyDelaySec: Number(e.target.value) || 0 })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-[#11141B] text-sm text-gray-900 dark:text-gray-100 outline-none focus:border-[#D9571A]"
                    >
                      <option value="0">{bn ? 'তাৎক্ষণিক (0 সেকেন্ড)' : 'Instant (0s)'}</option>
                      <option value="2">{bn ? '২ সেকেন্ড' : '2 seconds'}</option>
                      <option value="4">{bn ? '৪ সেকেন্ড' : '4 seconds'}</option>
                      <option value="6">{bn ? '৬ সেকেন্ড' : '6 seconds'}</option>
                      <option value="8">{bn ? '৮ সেকেন্ড' : '8 seconds'}</option>
                      <option value="15">{bn ? '১৫ সেকেন্ড' : '15 seconds'}</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-700 dark:text-gray-200 mb-1.5">
                      {bn ? 'অটো অর্ডার সংগ্রহ' : 'Auto-Order Collection'}
                    </label>
                    <select
                      value={
                        draft.autoCollectOrderOverride === undefined
                          ? 'inherit'
                          : draft.autoCollectOrderOverride
                          ? 'on'
                          : 'off'
                      }
                      onChange={(e) => {
                        const v = e.target.value;
                        setDraft({
                          ...draft,
                          autoCollectOrderOverride: v === 'inherit' ? undefined : v === 'on',
                        });
                      }}
                      className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-[#11141B] text-sm text-gray-900 dark:text-gray-100 outline-none focus:border-[#D9571A]"
                    >
                      <option value="inherit">{bn ? 'মূল সেটিংস অনুসরণ করুন' : 'Inherit global setting'}</option>
                      <option value="on">{bn ? 'এই পেজে চালু রাখুন' : 'Force enabled'}</option>
                      <option value="off">{bn ? 'এই পেজে বন্ধ রাখুন' : 'Force disabled'}</option>
                    </select>
                  </div>
                </div>
              </div>
            </form>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-gray-100 dark:border-gray-800 bg-gray-50/60 dark:bg-[#11141B] flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-700 text-sm font-semibold text-gray-700 dark:text-gray-200 hover:bg-white dark:hover:bg-gray-800 whitespace-nowrap"
          >
            {bn ? 'বাতিল' : 'Cancel'}
          </button>
          <button
            type="submit"
            form="page-ai-settings-form"
            disabled={saving || loading || !draft}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold disabled:opacity-60 whitespace-nowrap"
          >
            {saving && <RefreshCw size={14} className="animate-spin" />}
            {saving
              ? bn
                ? 'সংরক্ষণ হচ্ছে...'
                : 'Saving...'
              : bn
              ? 'সেটিংস সংরক্ষণ করুন'
              : 'Save settings'}
          </button>
        </div>
      </div>
    </div>
  );
}
