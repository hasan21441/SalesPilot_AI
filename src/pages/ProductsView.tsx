import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Edit3,
  Eye,
  Loader2,
  Lock,
  Package,
  Plus,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { AppLink } from '../components/AppLink';
import { ToggleSwitch } from '../components/ToggleSwitch';
import { ProductImageUploader } from '../components/products/ProductImageUploader';
import { useApp } from '../context/AppContext';
import { useAuth } from '../hooks/useAuth';
import {
  createTenantProduct,
  deleteTenantProduct,
  listTenantProducts,
  toggleTenantProductActive,
  updateTenantProduct,
} from '../services/productService';
import {
  calculateKnowledgeBaseCompletion,
  createDefaultDeliverySettings,
  listTenantFAQs,
  loadAIPersonality,
  loadDeliverySettings,
  loadKnowledgeBaseBundle,
  saveDeliverySettings,
} from '../services/knowledgeService';
import { deleteProductImageByUrl } from '../services/storageService';
import type { CatalogProduct, DeliverySettings, ProductStockStatus } from '../types/catalog';
import type { ProductItem } from '../types/saas';

const PRESET_CATEGORIES = [
  'কিচেন ইলেকট্রনিক্স',
  'ফ্যাশন ও পোশাক',
  'গ্যাজেট ও অ্যাক্সেসরিজ',
  'স্কিনকেয়ার ও বিউটি',
  'হোম ও লিভিং',
  'গ্রোসারি ও ফুড',
  'সাধারণ',
];

const STOCK_LABEL: Record<ProductStockStatus, { text: string; cls: string }> = {
  in_stock: { text: 'স্টকে আছে', cls: 'bg-emerald-50 text-emerald-700' },
  low_stock: { text: 'স্টক কম', cls: 'bg-amber-50 text-amber-700' },
  out_of_stock: { text: 'স্টক শেষ', cls: 'bg-rose-50 text-rose-700' },
};

function formatBdt(amount: number): string {
  return `৳${Math.max(0, amount).toLocaleString('en-US')}`;
}

function toLegacyProductItem(p: CatalogProduct): ProductItem {
  return {
    id: p.productId,
    tenantId: p.tenantId,
    name: p.productName,
    sku: p.sku,
    category: p.category,
    description: p.productDescription,
    regularPrice: p.regularPrice,
    discountPrice: p.discountPrice,
    deliveryChargeInside: p.deliveryChargeInside,
    deliveryChargeOutside: p.deliveryChargeOutside,
    stockStatus: p.stockStatus,
    stockQty: p.stockQuantity,
    imageUrl: p.productImages[0] || undefined,
    accentTone: p.accentTone,
    updatedAt: p.updatedAt,
  };
}

function ProductThumb({ item }: { item: CatalogProduct }) {
  const [imgFailed, setImgFailed] = useState(false);
  const firstImg = item.productImages[0];

  if (firstImg && !imgFailed) {
    return (
      <img
        src={firstImg}
        alt={item.productName}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className="w-16 h-16 rounded-2xl object-cover border border-gray-200 shrink-0"
      />
    );
  }

  return (
    <div
      className={`w-16 h-16 rounded-2xl flex items-center justify-center shrink-0 font-bold text-sm ${item.accentTone}`}
    >
      <Package size={24} />
    </div>
  );
}

export function ProductsView() {
  const { currentUser, isEmailVerified } = useAuth();
  const { tenant, setProducts: setGlobalProducts, showToast } = useApp();

  const canCloudWrite = Boolean(currentUser && isEmailVerified);
  const activeTenantId = currentUser?.uid || tenant.tenantId;

  const [section, setSection] = useState<'products' | 'delivery'>('products');
  const [items, setItems] = useState<CatalogProduct[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [kbPercent, setKbPercent] = useState(0);
  const [delivery, setDelivery] = useState<DeliverySettings>(() =>
    createDefaultDeliverySettings(activeTenantId)
  );
  const [savingDelivery, setSavingDelivery] = useState(false);
  const [deliveryError, setDeliveryError] = useState<string | null>(null);
  const [deliveryThresholdText, setDeliveryThresholdText] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [stockFilter, setStockFilter] = useState<'all' | ProductStockStatus>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CatalogProduct | null>(null);
  const [draftProductId, setDraftProductId] = useState<string>('');
  const [savingProduct, setSavingProduct] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [viewing, setViewing] = useState<CatalogProduct | null>(null);
  const [deleting, setDeleting] = useState<CatalogProduct | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const [form, setForm] = useState({
    productName: '',
    category: 'কিচেন ইলেকট্রনিক্স',
    sku: '',
    productDescription: '',
    productImages: [] as string[],
    regularPrice: '',
    discountPrice: '',
    costPrice: '',
    deliveryCharge: '80',
    deliveryChargeInside: '80',
    deliveryChargeOutside: '130',
    stockStatus: 'in_stock' as ProductStockStatus,
    stockQuantity: '10',
    isActive: true,
  });

  const loadData = useCallback(async () => {
    if (!currentUser || !isEmailVerified) {
      setItems([]);
      setLoadError(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setLoadError(null);
    try {
      const [prodList, deliveryCfg, kbBundle, faqs, personality] = await Promise.all([
        listTenantProducts(currentUser.uid),
        loadDeliverySettings(currentUser.uid),
        loadKnowledgeBaseBundle(currentUser.uid, {
          businessName: tenant.businessName,
          phone: tenant.phone,
        }),
        listTenantFAQs(currentUser.uid),
        loadAIPersonality(currentUser.uid, tenant.businessName),
      ]);
      setItems(prodList);
      setGlobalProducts(prodList.map(toLegacyProductItem));
      setDelivery(deliveryCfg);
      setDeliveryThresholdText(
        deliveryCfg.freeDeliveryThreshold ? String(deliveryCfg.freeDeliveryThreshold) : ''
      );
      setKbPercent(
        calculateKnowledgeBaseCompletion({
          bundle: kbBundle,
          faqsCount: faqs.length,
          personality,
        }).percent
      );
    } catch {
      setLoadError('Firestore থেকে পণ্য ও ডেলিভারি তথ্য লোড করা যায়নি। আবার চেষ্টা করুন।');
    } finally {
      setLoading(false);
    }
  }, [currentUser, isEmailVerified, tenant.businessName, tenant.phone, setGlobalProducts]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const categories = useMemo(() => {
    const set = new Set<string>(PRESET_CATEGORIES);
    items.forEach((p) => {
      if (p.category) set.add(p.category);
    });
    return Array.from(set);
  }, [items]);

  const filteredProducts = useMemo(() => {
    return items.filter((p) => {
      if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
      if (stockFilter !== 'all' && p.stockStatus !== stockFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          p.productName.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [items, categoryFilter, stockFilter, searchQuery]);

  const activeCount = useMemo(() => items.filter((p) => p.isActive).length, [items]);
  const outOfStockCount = useMemo(
    () => items.filter((p) => p.stockStatus === 'out_of_stock' || p.stockQuantity <= 0).length,
    [items]
  );

  const openAddModal = () => {
    const newId = `prod_${Date.now()}`;
    setEditing(null);
    setDraftProductId(newId);
    setFormError(null);
    setForm({
      productName: '',
      category: 'কিচেন ইলেকট্রনিক্স',
      sku: `SP-${Math.floor(1000 + Math.random() * 8999)}`,
      productDescription: '',
      productImages: [],
      regularPrice: '',
      discountPrice: '',
      costPrice: '',
      deliveryCharge: String(delivery.defaultDeliveryCharge),
      deliveryChargeInside: String(delivery.insideDhakaCharge),
      deliveryChargeOutside: String(delivery.outsideDhakaCharge),
      stockStatus: 'in_stock',
      stockQuantity: '10',
      isActive: true,
    });
    setModalOpen(true);
  };

  const openEditModal = (item: CatalogProduct) => {
    setEditing(item);
    setDraftProductId(item.productId);
    setFormError(null);
    setForm({
      productName: item.productName,
      category: item.category,
      sku: item.sku,
      productDescription: item.productDescription,
      productImages: [...item.productImages],
      regularPrice: String(item.regularPrice),
      discountPrice: item.discountPrice !== undefined ? String(item.discountPrice) : '',
      costPrice: item.costPrice !== undefined ? String(item.costPrice) : '',
      deliveryCharge: String(item.deliveryCharge),
      deliveryChargeInside: String(item.deliveryChargeInside),
      deliveryChargeOutside: String(item.deliveryChargeOutside),
      stockStatus: item.stockStatus,
      stockQuantity: String(item.stockQuantity),
      isActive: item.isActive,
    });
    setModalOpen(true);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!form.productName.trim()) {
      setFormError('পণ্যের নাম লিখুন।');
      return;
    }
    const regularNum = Number(form.regularPrice);
    if (!Number.isFinite(regularNum) || regularNum <= 0) {
      setFormError('নিয়মিত মূল্য ০-এর বেশি একটি সঠিক সংখ্যা হতে হবে।');
      return;
    }
    const discountNum = form.discountPrice.trim() ? Number(form.discountPrice) : undefined;
    if (discountNum !== undefined && (!Number.isFinite(discountNum) || discountNum < 0)) {
      setFormError('অফার মূল্য সঠিক সংখ্যা হতে হবে।');
      return;
    }
    if (discountNum !== undefined && discountNum >= regularNum) {
      setFormError('অফার মূল্য অবশ্যই নিয়মিত মূল্যের চেয়ে কম হতে হবে।');
      return;
    }
    const costNum = form.costPrice.trim() ? Number(form.costPrice) : undefined;
    if (costNum !== undefined && (!Number.isFinite(costNum) || costNum < 0)) {
      setFormError('ক্রয় মূল্য সঠিক সংখ্যা হতে হবে।');
      return;
    }
    const qtyNum = Number(form.stockQuantity);
    if (!Number.isFinite(qtyNum) || qtyNum < 0) {
      setFormError('স্টক পরিমাণ ০ বা তার বেশি হতে হবে।');
      return;
    }
    const delCharge = Number(form.deliveryCharge);
    const delInside = Number(form.deliveryChargeInside);
    const delOutside = Number(form.deliveryChargeOutside);
    if (
      !Number.isFinite(delCharge) ||
      delCharge < 0 ||
      !Number.isFinite(delInside) ||
      delInside < 0 ||
      !Number.isFinite(delOutside) ||
      delOutside < 0
    ) {
      setFormError('ডেলিভারি চার্জ ০ বা তার বেশি সঠিক সংখ্যা হতে হবে।');
      return;
    }

    if (!canCloudWrite || !currentUser) {
      setFormError('পণ্য সংরক্ষণ করতে অনুগ্রহ করে লগইন ও ইমেইল যাচাই সম্পন্ন করুন।');
      return;
    }

    const inputPayload = {
      productId: editing?.productId || draftProductId,
      productName: form.productName.trim(),
      productDescription: form.productDescription.trim(),
      category: form.category.trim() || 'সাধারণ',
      sku: form.sku.trim() || `SP-${Math.floor(1000 + Math.random() * 8999)}`,
      productImages: form.productImages,
      regularPrice: regularNum,
      discountPrice: discountNum,
      costPrice: costNum,
      stockQuantity: Math.round(qtyNum),
      stockStatus: qtyNum <= 0 ? 'out_of_stock' : form.stockStatus,
      deliveryCharge: delCharge,
      deliveryChargeInside: delInside,
      deliveryChargeOutside: delOutside,
      isActive: form.isActive,
      accentTone: editing?.accentTone || 'bg-orange-50 text-orange-700',
    };

    setSavingProduct(true);
    try {
      if (editing) {
        await updateTenantProduct(currentUser.uid, editing.productId, inputPayload);
        const updated: CatalogProduct = {
          ...editing,
          ...inputPayload,
          productId: editing.productId,
          updatedAt: new Date().toISOString().slice(0, 10),
        };
        const nextList = items.map((p) => (p.productId === editing.productId ? updated : p));
        setItems(nextList);
        setGlobalProducts(nextList.map(toLegacyProductItem));
        showToast('পণ্যের তথ্য Firestore-এ সফলভাবে আপডেট হয়েছে।');
      } else {
        const created = await createTenantProduct(currentUser.uid, inputPayload);
        const nextList = [created, ...items];
        setItems(nextList);
        setGlobalProducts(nextList.map(toLegacyProductItem));
        showToast('নতুন পণ্য Firestore-এ সফলভাবে যুক্ত হয়েছে।');
      }
      setModalOpen(false);
    } catch {
      setFormError('পণ্য ক্লাউডে সংরক্ষণ করা যায়নি। অনুমতি ও সংযোগ যাচাই করে আবার চেষ্টা করুন।');
    } finally {
      setSavingProduct(false);
    }
  };

  const handleToggleActive = async (item: CatalogProduct, nextActive: boolean) => {
    if (!canCloudWrite || !currentUser) {
      showToast('স্ট্যাটাস পরিবর্তনের আগে ইমেইল যাচাই সম্পন্ন করুন।', 'warning');
      return;
    }
    try {
      await toggleTenantProductActive(currentUser.uid, item.productId, nextActive);
      const nextList = items.map((p) =>
        p.productId === item.productId ? { ...p, isActive: nextActive } : p
      );
      setItems(nextList);
      setGlobalProducts(nextList.map(toLegacyProductItem));
      showToast(nextActive ? 'পণ্যটি সক্রিয় করা হয়েছে।' : 'পণ্যটি নিষ্ক্রিয় করা হয়েছে।', 'info');
    } catch {
      showToast('পণ্যের স্ট্যাটাস আপডেট করা যায়নি।', 'warning');
    }
  };

  const confirmDeleteProduct = async () => {
    if (!deleting || !currentUser || !canCloudWrite) return;
    setDeletingBusy(true);
    try {
      await deleteTenantProduct(currentUser.uid, deleting.productId);
      for (const imgUrl of deleting.productImages) {
        await deleteProductImageByUrl(imgUrl, currentUser.uid);
      }
      const nextList = items.filter((p) => p.productId !== deleting.productId);
      setItems(nextList);
      setGlobalProducts(nextList.map(toLegacyProductItem));
      showToast('পণ্য তালিকা থেকে স্থায়ীভাবে মুছে ফেলা হয়েছে।', 'info');
      setDeleting(null);
    } catch {
      showToast('পণ্য মুছতে সমস্যা হয়েছে। আবার চেষ্টা করুন।', 'warning');
    } finally {
      setDeletingBusy(false);
    }
  };

  const handleSaveDelivery = async (e: React.FormEvent) => {
    e.preventDefault();
    setDeliveryError(null);

    if (!canCloudWrite || !currentUser) {
      setDeliveryError('ডেলিভারি চার্জ সংরক্ষণের আগে ইমেইল যাচাই সম্পন্ন করুন।');
      return;
    }

    const inside = Number(delivery.insideDhakaCharge);
    const outside = Number(delivery.outsideDhakaCharge);
    const def = Number(delivery.defaultDeliveryCharge);
    const threshold = deliveryThresholdText.trim() ? Number(deliveryThresholdText) : undefined;

    if (
      !Number.isFinite(inside) ||
      inside < 0 ||
      !Number.isFinite(outside) ||
      outside < 0 ||
      !Number.isFinite(def) ||
      def < 0 ||
      (threshold !== undefined && (!Number.isFinite(threshold) || threshold < 0))
    ) {
      setDeliveryError('সব ডেলিভারি চার্জ ০ বা তার বেশি সঠিক সংখ্যা হতে হবে।');
      return;
    }

    setSavingDelivery(true);
    try {
      await saveDeliverySettings(currentUser.uid, {
        insideDhakaCharge: inside,
        outsideDhakaCharge: outside,
        defaultDeliveryCharge: def,
        freeDeliveryThreshold: threshold,
      });
      setDelivery((prev) => ({
        ...prev,
        insideDhakaCharge: inside,
        outsideDhakaCharge: outside,
        defaultDeliveryCharge: def,
        freeDeliveryThreshold: threshold,
        updatedAt: new Date().toISOString().slice(0, 10),
      }));
      showToast('ডেলিভারি চার্জ সেটিংস Firestore-এ সংরক্ষিত হয়েছে।');
    } catch {
      setDeliveryError('ডেলিভারি চার্জ সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।');
    } finally {
      setSavingDelivery(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">প্রোডাক্ট ক্যাটালগ ও ডেলিভারি</h1>
          <p className="text-sm text-gray-500 mt-0.5">
            আপনার নিজস্ব পণ্যের দাম, ছবি, স্টক এবং ডেলিভারি চার্জ পরিচালনা করুন।
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <AppLink
            to="/dashboard/knowledge-base"
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-gray-800 text-sm font-semibold whitespace-nowrap"
          >
            <BookOpen size={16} />
            নলেজ বেস ({kbPercent}%)
          </AppLink>
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold whitespace-nowrap"
          >
            <Plus size={18} />
            নতুন প্রোডাক্ট যুক্ত করুন
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white rounded-2xl border border-gray-200/80 p-4">
          <div className="text-xs font-medium text-gray-500">মোট পণ্য</div>
          <div className="text-2xl font-bold font-display tabular-nums text-gray-900 mt-1">
            {loading ? '—' : items.length}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-gray-200/80 p-4">
          <div className="text-xs font-medium text-gray-500">সক্রিয় পণ্য</div>
          <div className="text-2xl font-bold font-display tabular-nums text-emerald-700 mt-1">
            {loading ? '—' : activeCount}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-gray-200/80 p-4">
          <div className="text-xs font-medium text-gray-500">স্টক শেষ</div>
          <div className="text-2xl font-bold font-display tabular-nums text-rose-600 mt-1">
            {loading ? '—' : outOfStockCount}
          </div>
        </div>
        <AppLink
          to="/dashboard/knowledge-base"
          className="bg-white rounded-2xl border border-gray-200/80 hover:border-[#D9571A]/40 p-4 transition-colors"
        >
          <div className="text-xs font-medium text-gray-500">নলেজ বেস সম্পূর্ণতা</div>
          <div className="text-2xl font-bold font-display tabular-nums text-[#D9571A] mt-1">
            {loading ? '—' : `${kbPercent}%`}
          </div>
        </AppLink>
      </div>

      {/* Error State */}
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
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-rose-200 text-xs font-semibold text-rose-800 whitespace-nowrap"
          >
            <RefreshCw size={14} /> আবার চেষ্টা করুন
          </button>
        </div>
      )}

      {/* Tabs + Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="inline-grid grid-cols-2 p-1 rounded-xl bg-gray-200/70 text-sm font-semibold w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setSection('products')}
            className={`px-5 py-2 rounded-lg inline-flex items-center justify-center gap-2 transition-all ${
              section === 'products' ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-600'
            }`}
          >
            <Package size={16} />
            পণ্যসমূহ ({items.length})
          </button>
          <button
            type="button"
            onClick={() => setSection('delivery')}
            className={`px-5 py-2 rounded-lg inline-flex items-center justify-center gap-2 transition-all ${
              section === 'delivery' ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-600'
            }`}
          >
            <Truck size={16} />
            ডেলিভারি চার্জ
          </button>
        </div>

        {section === 'products' && (
          <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
            <div className="relative">
              <Search
                size={15}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="পণ্য, SKU বা ক্যাটাগরি খুঁজুন..."
                className="w-full sm:w-56 bg-white border border-gray-200 rounded-xl pl-9 pr-3 py-2 text-sm outline-none focus:border-[#D9571A]"
              />
            </div>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              aria-label="Category filter"
              className="px-3 py-2 rounded-xl border border-gray-200 bg-white text-sm text-gray-700 outline-none focus:border-[#D9571A]"
            >
              <option value="all">সব ক্যাটাগরি</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
            <select
              value={stockFilter}
              onChange={(e) => setStockFilter(e.target.value as 'all' | ProductStockStatus)}
              aria-label="Stock status filter"
              className="px-3 py-2 rounded-xl border border-gray-200 bg-white text-sm text-gray-700 outline-none focus:border-[#D9571A]"
            >
              <option value="all">সব স্টক</option>
              <option value="in_stock">স্টকে আছে</option>
              <option value="low_stock">স্টক কম</option>
              <option value="out_of_stock">স্টক শেষ</option>
            </select>
          </div>
        )}
      </div>

      {/* Section Content */}
      {section === 'products' ? (
        loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="bg-white rounded-2xl border border-gray-200/80 p-5 space-y-3 skeleton-shimmer"
              >
                <div className="flex gap-3">
                  <div className="w-16 h-16 rounded-2xl bg-gray-100" />
                  <div className="flex-1 space-y-2">
                    <div className="h-4 bg-gray-100 rounded w-3/4" />
                    <div className="h-3 bg-gray-100 rounded w-1/2" />
                  </div>
                </div>
                <div className="h-3 bg-gray-100 rounded w-full" />
                <div className="h-6 bg-gray-100 rounded w-1/3" />
              </div>
            ))}
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="bg-white rounded-2xl border border-gray-200/90 p-10 text-center space-y-3">
            <Package size={34} className="mx-auto text-gray-300" />
            <h3 className="text-base font-bold text-gray-900">
              {items.length === 0 ? 'এখনো কোনো পণ্য যুক্ত করা হয়নি' : 'কোনো পণ্য পাওয়া যায়নি'}
            </h3>
            <p className="text-sm text-gray-500 max-w-md mx-auto">
              {items.length === 0
                ? 'আপনার দোকানের প্রথম পণ্যটি যোগ করুন—ভবিষ্যতের AI সেলস এজেন্ট এই তালিকা থেকেই দাম ও স্টক তথ্য জানাবে।'
                : 'সার্চ বা ফিল্টার পরিবর্তন করে আবার চেষ্টা করুন।'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {items.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setCategoryFilter('all');
                    setStockFilter('all');
                  }}
                  className="px-4 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-50"
                >
                  ফিল্টার রিসেট করুন
                </button>
              )}
              <button
                type="button"
                onClick={openAddModal}
                className="px-4 py-2 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-xs font-semibold"
              >
                + প্রথম পণ্য যুক্ত করুন
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filteredProducts.map((item) => {
              const stock = STOCK_LABEL[item.stockStatus];
              return (
                <div
                  key={item.productId}
                  className={`bg-white rounded-2xl border border-gray-200/90 p-5 flex flex-col gap-3.5 transition-opacity ${
                    item.isActive ? '' : 'opacity-70'
                  }`}
                >
                  <div className="flex items-start gap-3.5">
                    <ProductThumb item={item} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-[15px] font-bold text-gray-900 line-clamp-2">
                          {item.productName}
                        </h3>
                        <ToggleSwitch
                          checked={item.isActive}
                          onChange={(val) => void handleToggleActive(item, val)}
                          tone="orange"
                          size="sm"
                          label={`Toggle ${item.productName}`}
                        />
                      </div>
                      <p className="text-xs text-gray-500 mt-0.5 truncate">
                        {item.category} · {item.sku}
                      </p>
                    </div>
                  </div>

                  <p className="text-xs text-gray-600 leading-relaxed line-clamp-2 flex-1">
                    {item.productDescription || 'কোনো বিবরণ যুক্ত করা হয়নি।'}
                  </p>

                  <div className="flex items-center justify-between pt-2 border-t border-gray-100">
                    <div className="flex items-baseline gap-2">
                      <span className="text-lg font-bold text-gray-900 tabular-nums">
                        {formatBdt(item.discountPrice ?? item.regularPrice)}
                      </span>
                      {item.discountPrice !== undefined && item.discountPrice < item.regularPrice && (
                        <span className="text-xs text-gray-400 line-through tabular-nums">
                          {formatBdt(item.regularPrice)}
                        </span>
                      )}
                    </div>
                    <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${stock.cls}`}>
                      {stock.text}
                    </span>
                  </div>

                  <div className="text-[11px] text-gray-500 flex items-center justify-between gap-2">
                    <span>
                      ডেলিভারি: ঢাকা {formatBdt(item.deliveryChargeInside)} · বাইরে{' '}
                      {formatBdt(item.deliveryChargeOutside)}
                    </span>
                    <span className="tabular-nums shrink-0">স্টক: {item.stockQuantity}</span>
                  </div>

                  {item.costPrice !== undefined && (
                    <div className="text-[11px] text-gray-500 bg-gray-50 border border-gray-100 rounded-lg px-2.5 py-1 inline-flex items-center gap-1.5 self-start">
                      <Lock size={11} className="text-gray-400" />
                      ক্রয় মূল্য (গোপনীয়): {formatBdt(item.costPrice)}
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setViewing(item)}
                      className="py-2 rounded-xl border border-gray-200 hover:bg-gray-50 text-xs font-semibold text-gray-700 inline-flex items-center justify-center gap-1"
                    >
                      <Eye size={13} /> দেখুন
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(item)}
                      className="py-2 rounded-xl border border-gray-200 hover:bg-gray-50 text-xs font-semibold text-gray-700 inline-flex items-center justify-center gap-1"
                    >
                      <Edit3 size={13} /> এডিট
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleting(item)}
                      className="py-2 rounded-xl border border-rose-200 hover:bg-rose-50 text-xs font-semibold text-rose-600 inline-flex items-center justify-center gap-1"
                    >
                      <Trash2 size={13} /> মুছুন
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : (
        /* Delivery Charge Configuration */
        <form
          onSubmit={handleSaveDelivery}
          className="bg-white rounded-2xl border border-gray-200/90 p-5 sm:p-6 max-w-2xl space-y-4"
        >
          <div className="border-b border-gray-100 pb-3">
            <h2 className="text-lg font-bold text-gray-900">ডেলিভারি চার্জ কনফিগারেশন</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              এই চার্জগুলো নতুন পণ্য যোগ করার সময় ডিফল্ট হিসেবে ব্যবহৃত হবে এবং AI এজেন্টকে জানানো হবে।
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                ঢাকার ভেতরে ডেলিভারি চার্জ (৳)
              </label>
              <input
                type="number"
                min={0}
                value={delivery.insideDhakaCharge}
                onChange={(e) =>
                  setDelivery({ ...delivery, insideDhakaCharge: Number(e.target.value) })
                }
                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                ঢাকার বাইরে ডেলিভারি চার্জ (৳)
              </label>
              <input
                type="number"
                min={0}
                value={delivery.outsideDhakaCharge}
                onChange={(e) =>
                  setDelivery({ ...delivery, outsideDhakaCharge: Number(e.target.value) })
                }
                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                ডিফল্ট ডেলিভারি চার্জ (৳)
              </label>
              <input
                type="number"
                min={0}
                value={delivery.defaultDeliveryCharge}
                onChange={(e) =>
                  setDelivery({ ...delivery, defaultDeliveryCharge: Number(e.target.value) })
                }
                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                ফ্রি ডেলিভারি ন্যূনতম অর্ডার (৳ — ঐচ্ছিক)
              </label>
              <input
                type="number"
                min={0}
                value={deliveryThresholdText}
                onChange={(e) => setDeliveryThresholdText(e.target.value)}
                placeholder="যেমন: 2000"
                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
              />
            </div>
          </div>

          {deliveryError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-start gap-2">
              <AlertCircle size={14} className="shrink-0 mt-0.5" />
              <span>{deliveryError}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={savingDelivery}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] disabled:opacity-60 text-white text-sm font-semibold"
          >
            {savingDelivery ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
            {savingDelivery ? 'সংরক্ষণ হচ্ছে...' : 'ডেলিভারি চার্জ সংরক্ষণ করুন'}
          </button>
        </form>
      )}

      {/* Add / Edit Product Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-[3px] modal-backdrop-enter">
          <form
            onSubmit={handleSaveProduct}
            className="bg-white rounded-2xl border border-gray-200 max-w-2xl w-full p-6 space-y-4 shadow-xl max-h-[92vh] overflow-y-auto modal-panel-enter"
          >
            <div className="flex items-center justify-between pb-1 border-b border-gray-100">
              <h3 className="text-lg font-bold text-gray-900">
                {editing ? 'পণ্য এডিট করুন' : 'নতুন পণ্য যুক্ত করুন'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100"
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  পণ্যের নাম *
                </label>
                <input
                  type="text"
                  value={form.productName}
                  onChange={(e) => setForm({ ...form, productName: e.target.value })}
                  placeholder="যেমন: প্রিমিয়াম ইলেকট্রিক কেটলি ১.৮ লিটার"
                  maxLength={180}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">ক্যাটাগরি *</label>
                <input
                  type="text"
                  list="product-categories"
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                  maxLength={80}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
                />
                <datalist id="product-categories">
                  {categories.map((cat) => (
                    <option key={cat} value={cat} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">SKU কোড</label>
                <input
                  type="text"
                  value={form.sku}
                  onChange={(e) => setForm({ ...form, sku: e.target.value })}
                  placeholder="যেমন: SP-1024"
                  maxLength={64}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm font-mono outline-none focus:border-[#D9571A]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">পণ্যের বিবরণ</label>
              <textarea
                rows={3}
                value={form.productDescription}
                onChange={(e) => setForm({ ...form, productDescription: e.target.value })}
                placeholder="পণ্যের সাইজ, রঙ, উপাদান ও বিশেষ বৈশিষ্ট্য লিখুন..."
                maxLength={1200}
                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
              />
            </div>

            {/* Firebase Storage Multi-Image Uploader */}
            <ProductImageUploader
              tenantId={activeTenantId}
              productId={draftProductId}
              images={form.productImages}
              onChange={(next) => setForm((prev) => ({ ...prev, productImages: next }))}
              canUploadCloud={canCloudWrite}
            />

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  নিয়মিত মূল্য (৳) *
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={form.regularPrice}
                  onChange={(e) => setForm({ ...form, regularPrice: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  অফার মূল্য (৳)
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={form.discountPrice}
                  onChange={(e) => setForm({ ...form, discountPrice: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1 inline-flex items-center gap-1">
                  <Lock size={11} className="text-gray-400" />
                  ক্রয় মূল্য (৳ · গোপনীয়)
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={form.costPrice}
                  onChange={(e) => setForm({ ...form, costPrice: e.target.value })}
                  placeholder="AI-কে দেখানো হবে না"
                  className="w-full px-3 py-2.5 rounded-xl border border-gray-200 bg-gray-50/70 text-sm tabular-nums outline-none focus:border-[#D9571A]"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">স্টক পরিমাণ</label>
                <input
                  type="number"
                  min={0}
                  value={form.stockQuantity}
                  onChange={(e) => setForm({ ...form, stockQuantity: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">স্ট্যাটাস</label>
                <select
                  value={form.stockStatus}
                  onChange={(e) =>
                    setForm({ ...form, stockStatus: e.target.value as ProductStockStatus })
                  }
                  className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
                >
                  <option value="in_stock">স্টকে আছে</option>
                  <option value="low_stock">স্টক কম</option>
                  <option value="out_of_stock">স্টক শেষ</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">ঢাকা ভেতরে (৳)</label>
                <input
                  type="number"
                  min={0}
                  value={form.deliveryChargeInside}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      deliveryChargeInside: e.target.value,
                      deliveryCharge: e.target.value,
                    })
                  }
                  className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">ঢাকা বাইরে (৳)</label>
                <input
                  type="number"
                  min={0}
                  value={form.deliveryChargeOutside}
                  onChange={(e) => setForm({ ...form, deliveryChargeOutside: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
                />
              </div>
            </div>

            <div className="flex items-center justify-between p-3 rounded-xl bg-gray-50 border border-gray-100">
              <div>
                <div className="text-sm font-semibold text-gray-900">পণ্যটি সক্রিয় রাখুন</div>
                <div className="text-xs text-gray-500">
                  নিষ্ক্রিয় করলে ভবিষ্যতের AI এজেন্ট এই পণ্যটি কাস্টমারকে দেখাবে না।
                </div>
              </div>
              <ToggleSwitch
                checked={form.isActive}
                onChange={(val) => setForm({ ...form, isActive: val })}
                tone="orange"
                size="sm"
              />
            </div>

            {formError && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-start gap-2"
              >
                <AlertCircle size={14} className="shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}

            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="flex-1 py-2.5 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700"
              >
                বাতিল
              </button>
              <button
                type="submit"
                disabled={savingProduct}
                className="flex-1 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2"
              >
                {savingProduct && <Loader2 size={15} className="animate-spin" />}
                {savingProduct ? 'সংরক্ষণ হচ্ছে...' : 'সংরক্ষণ করুন'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* View Product Details Modal */}
      {viewing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-[3px] modal-backdrop-enter">
          <div className="bg-white rounded-2xl border border-gray-200 max-w-lg w-full p-6 space-y-4 shadow-xl max-h-[90vh] overflow-y-auto modal-panel-enter">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-lg font-bold text-gray-900">{viewing.productName}</h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  {viewing.category} · SKU: {viewing.sku}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewing(null)}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100"
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            {viewing.productImages.length > 0 && (
              <div className="grid grid-cols-3 gap-2">
                {viewing.productImages.map((img, i) => (
                  <img
                    key={`${img}_${i}`}
                    src={img}
                    alt={`${viewing.productName} ${i + 1}`}
                    referrerPolicy="no-referrer"
                    className="w-full aspect-square object-cover rounded-xl border border-gray-200"
                  />
                ))}
              </div>
            )}

            <p className="text-sm text-gray-700 leading-relaxed whitespace-pre-wrap">
              {viewing.productDescription || 'কোনো বিবরণ নেই।'}
            </p>

            <div className="grid grid-cols-2 gap-3 text-sm bg-gray-50 rounded-xl p-4 border border-gray-100">
              <div>
                <span className="text-xs text-gray-500 block">নিয়মিত মূল্য</span>
                <span className="font-bold tabular-nums">{formatBdt(viewing.regularPrice)}</span>
              </div>
              <div>
                <span className="text-xs text-gray-500 block">অফার মূল্য</span>
                <span className="font-bold text-[#D9571A] tabular-nums">
                  {viewing.discountPrice !== undefined ? formatBdt(viewing.discountPrice) : '—'}
                </span>
              </div>
              <div>
                <span className="text-xs text-gray-500 block">স্টক পরিমাণ</span>
                <span className="font-bold tabular-nums">{viewing.stockQuantity} টি</span>
              </div>
              <div>
                <span className="text-xs text-gray-500 block">ডেলিভারি (ঢাকা / বাইরে)</span>
                <span className="font-bold tabular-nums">
                  {formatBdt(viewing.deliveryChargeInside)} / {formatBdt(viewing.deliveryChargeOutside)}
                </span>
              </div>
              {viewing.costPrice !== undefined && (
                <div className="col-span-2 pt-2 border-t border-gray-200 flex items-center gap-1.5 text-xs text-gray-600">
                  <Lock size={12} className="text-gray-400" />
                  ক্রয় মূল্য (শুধু আপনি দেখতে পারবেন, AI-তে পাঠানো হবে না):{' '}
                  <strong className="tabular-nums">{formatBdt(viewing.costPrice)}</strong>
                </div>
              )}
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  const target = viewing;
                  setViewing(null);
                  openEditModal(target);
                }}
                className="flex-1 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold"
              >
                এডিট করুন
              </button>
              <button
                type="button"
                onClick={() => setViewing(null)}
                className="flex-1 py-2.5 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700"
              >
                বন্ধ করুন
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-[3px] modal-backdrop-enter">
          <div className="bg-white rounded-2xl border border-gray-200 max-w-sm w-full p-6 space-y-4 shadow-xl modal-panel-enter">
            <h3 className="text-base font-bold text-gray-900">পণ্য মুছে ফেলতে নিশ্চিত?</h3>
            <p className="text-sm text-gray-600 leading-relaxed">
              <strong>{deleting.productName}</strong> এবং এর আপলোড করা ছবিগুলো স্থায়ীভাবে মুছে যাবে।
            </p>
            <div className="flex gap-2.5">
              <button
                type="button"
                disabled={deletingBusy}
                onClick={() => setDeleting(null)}
                className="flex-1 py-2.5 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700"
              >
                বাতিল
              </button>
              <button
                type="button"
                disabled={deletingBusy}
                onClick={() => void confirmDeleteProduct()}
                className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5"
              >
                {deletingBusy && <Loader2 size={14} className="animate-spin" />}
                হ্যাঁ, মুছুন
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
