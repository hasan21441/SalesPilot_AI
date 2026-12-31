import React, { useCallback, useEffect, useState } from 'react';
import { Plus, RefreshCw, Save, Trash2 } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  fetchSuperAdminPackages,
  saveSuperAdminPackages,
  type CreditPackageItem,
} from '../../services/superAdminClient';

export function SuperAdminPackagesPage() {
  const { user, language, showToast } = useApp();
  const bn = language === 'bn';

  const [packages, setPackages] = useState<CreditPackageItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetchSuperAdminPackages(user);
      setPackages(res.packages);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'প্যাকেজ তালিকা লোড করা যায়নি।');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  const updateField = <K extends keyof CreditPackageItem>(
    idx: number,
    key: K,
    value: CreditPackageItem[K]
  ) => {
    setPackages((prev) => prev.map((p, i) => (i === idx ? { ...p, [key]: value } : p)));
  };

  const handleAddPackage = () => {
    const id = `custom_${Date.now().toString(36)}`;
    setPackages((prev) => [
      ...prev,
      {
        packageId: id,
        label: 'New Package',
        credits: 500,
        priceBdt: 499,
        description: '',
        active: true,
        popular: false,
        sortOrder: prev.length + 1,
        originalPriceBdt: 0,
        discountPercent: 0,
        promoLabel: '',
      },
    ]);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSaving(true);
    try {
      const res = await saveSuperAdminPackages(
        user,
        packages,
        reason.trim() || 'Super Admin package configuration update'
      );
      setPackages(res.packages);
      setReason('');
      showToast(bn ? 'প্যাকেজ কনফিগারেশন সংরক্ষিত হয়েছে।' : 'Packages saved successfully.');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'সংরক্ষণ ব্যর্থ হয়েছে।', 'warning');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">
            {bn ? 'ক্রেডিট প্যাকেজ ম্যানেজমেন্ট' : 'Credit Package Management'}
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            {bn
              ? 'সার্ভার-নিয়ন্ত্রিত মূল্য ও প্রোমো অফার। পুরোনো পেমেন্ট রেকর্ডে পূর্বের দাম ও ক্রেডিট অপরিবর্তিত থাকে।'
              : 'Server-controlled pricing & promos. Historical payment records retain their original values.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleAddPackage}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-sm font-medium text-gray-700"
          >
            <Plus size={15} />
            <span>{bn ? 'নতুন প্যাকেজ' : 'Add Package'}</span>
          </button>
          <button
            type="button"
            onClick={() => void load()}
            className="p-2 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-gray-700"
            aria-label="Refresh"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      <div className="space-y-4">
        {packages.map((pkg, idx) => (
          <div key={pkg.packageId} className="bg-white rounded-2xl border border-gray-200/90 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <input
                  type="text"
                  value={pkg.packageId}
                  onChange={(e) => updateField(idx, 'packageId', e.target.value)}
                  className="px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-mono font-semibold w-36 outline-none focus:border-[#D9571A]"
                />
                <label className="inline-flex items-center gap-2 text-xs font-medium text-gray-700">
                  <input
                    type="checkbox"
                    checked={pkg.active}
                    onChange={(e) => updateField(idx, 'active', e.target.checked)}
                    className="rounded accent-[#D9571A]"
                  />
                  {bn ? 'সক্রিয়' : 'Active'}
                </label>
                <label className="inline-flex items-center gap-2 text-xs font-medium text-gray-700">
                  <input
                    type="checkbox"
                    checked={Boolean(pkg.popular)}
                    onChange={(e) => updateField(idx, 'popular', e.target.checked)}
                    className="rounded accent-[#D9571A]"
                  />
                  {bn ? 'জনপ্রিয়' : 'Popular'}
                </label>
              </div>
              <button
                type="button"
                onClick={() => setPackages((prev) => prev.filter((_, i) => i !== idx))}
                className="p-2 rounded-lg text-gray-400 hover:bg-rose-50 hover:text-rose-600"
                aria-label="Delete package"
              >
                <Trash2 size={16} />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-gray-500 mb-1">
                  {bn ? 'নাম' : 'Label'}
                </label>
                <input
                  type="text"
                  value={pkg.label}
                  onChange={(e) => updateField(idx, 'label', e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-gray-500 mb-1">
                  {bn ? 'ক্রেডিট' : 'Credits'}
                </label>
                <input
                  type="number"
                  min={1}
                  value={pkg.credits}
                  onChange={(e) => updateField(idx, 'credits', Number(e.target.value) || 0)}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-gray-500 mb-1">
                  {bn ? 'মূল্য (BDT)' : 'Price (BDT)'}
                </label>
                <input
                  type="number"
                  min={1}
                  value={pkg.priceBdt}
                  onChange={(e) => updateField(idx, 'priceBdt', Number(e.target.value) || 0)}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-gray-500 mb-1">
                  {bn ? 'প্রোমো লেবেল (ঐচ্ছিক)' : 'Promo Label'}
                </label>
                <input
                  type="text"
                  value={pkg.promoLabel || ''}
                  onChange={(e) => updateField(idx, 'promoLabel', e.target.value)}
                  placeholder="e.g. Save 15%"
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-gray-500 mb-1">
                {bn ? 'বিবরণ' : 'Description'}
              </label>
              <input
                type="text"
                value={pkg.description || ''}
                onChange={(e) => updateField(idx, 'description', e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
              />
            </div>
          </div>
        ))}
      </div>

      <div className="bg-white rounded-2xl border border-gray-200/90 p-5 flex flex-wrap items-center gap-3">
        <input
          type="text"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={bn ? 'পরিবর্তনের কারণ (অডিট লগের জন্য)...' : 'Audit note / reason for update...'}
          className="flex-1 min-w-[220px] px-3 py-2.5 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
        />
        <button
          type="submit"
          disabled={saving || packages.length === 0}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] disabled:opacity-60 text-white text-sm font-semibold"
        >
          <Save size={15} />
          <span>{saving ? (bn ? 'সংরক্ষণ হচ্ছে...' : 'Saving...') : bn ? 'সব প্যাকেজ সংরক্ষণ' : 'Save Packages'}</span>
        </button>
      </div>
    </form>
  );
}
