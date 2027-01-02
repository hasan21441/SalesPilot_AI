import React, { useCallback, useEffect, useState } from 'react';
import { Layers, Package, Plus, RefreshCw, Save, Trash2 } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useSuperAdminIdentity } from '../../components/super-admin/SuperAdminLayout';
import {
  fetchSubscriptionPlans,
  fetchSuperAdminPackages,
  saveSubscriptionPlansApi,
  saveSuperAdminPackages,
  type CreditPackageItem,
  type SubscriptionPlanConfig,
} from '../../services/superAdminClient';

export function SuperAdminPackagesPage() {
  const { user, language, showToast } = useApp();
  const { canOperate } = useSuperAdminIdentity();
  const bn = language === 'bn';

  const [tab, setTab] = useState<'plans' | 'packages'>('plans');

  const [plans, setPlans] = useState<SubscriptionPlanConfig[]>([]);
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
      const [plansRes, pkgRes] = await Promise.all([
        fetchSubscriptionPlans(user),
        fetchSuperAdminPackages(user),
      ]);
      setPlans(plansRes.plans);
      setPackages(pkgRes.packages);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'প্ল্যান ও প্যাকেজ তালিকা লোড করা যায়নি।');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  const updatePlanField = <K extends keyof SubscriptionPlanConfig>(
    idx: number,
    key: K,
    value: SubscriptionPlanConfig[K]
  ) => {
    setPlans((prev) => prev.map((p, i) => (i === idx ? { ...p, [key]: value } : p)));
  };

  const handleAddPlan = () => {
    const id = `plan_${Date.now().toString(36)}`;
    setPlans((prev) => [
      ...prev,
      {
        planId: id,
        name: 'Custom Plan',
        nameBn: 'কাস্টম প্ল্যান',
        monthlyPriceBdt: 999,
        yearlyPriceBdt: 9990,
        includedCredits: 2000,
        durationDays: 30,
        maxFacebookPages: 2,
        aiMonthlyLimit: 2000,
        features: ['24/7 Groq AI Sales Agent', 'Order Detection'],
        popular: false,
        active: true,
        sortOrder: prev.length + 1,
      },
    ]);
  };

  const handleSavePlans = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !canOperate) return;
    setSaving(true);
    try {
      const res = await saveSubscriptionPlansApi(
        user,
        plans,
        reason.trim() || 'Super Admin updated subscription plans'
      );
      setPlans(res.plans);
      setReason('');
      showToast(bn ? 'সাবস্ক্রিপশন প্ল্যান সংরক্ষিত হয়েছে।' : 'Subscription plans saved successfully.');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'সংরক্ষণ ব্যর্থ হয়েছে।', 'warning');
    } finally {
      setSaving(false);
    }
  };

  const updatePkgField = <K extends keyof CreditPackageItem>(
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

  const handleSavePackages = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !canOperate) return;
    setSaving(true);
    try {
      const res = await saveSuperAdminPackages(
        user,
        packages,
        reason.trim() || 'Super Admin package configuration update'
      );
      setPackages(res.packages);
      setReason('');
      showToast(bn ? 'ক্রেডিট প্যাকেজ সংরক্ষিত হয়েছে।' : 'Credit packages saved successfully.');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'সংরক্ষণ ব্যর্থ হয়েছে।', 'warning');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-zinc-100">
            {bn ? 'সাবস্ক্রিপশন প্ল্যান ও ক্রেডিট প্যাকেজ' : 'Subscription Plans & Credit Packages'}
          </h1>
          <p className="text-sm text-gray-500 dark:text-zinc-400 mt-1">
            {bn
              ? 'সার্ভার-নিয়ন্ত্রিত মূল্য, ক্রেডিট কোটা, FB পেজ লিমিট ও প্রোমো অফার কনফিগার করুন।'
              : 'Configure server-enforced subscription tiers, included credits, page limits, and credit top-up bundles.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-1">
            <button
              type="button"
              onClick={() => setTab('plans')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                tab === 'plans' ? 'bg-[#D9571A] text-white' : 'text-gray-600 dark:text-zinc-300'
              }`}
            >
              <Layers size={13} />
              {bn ? 'সাবস্ক্রিপশন প্ল্যান' : 'Subscription Plans'}
            </button>
            <button
              type="button"
              onClick={() => setTab('packages')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                tab === 'packages' ? 'bg-[#D9571A] text-white' : 'text-gray-600 dark:text-zinc-300'
              }`}
            >
              <Package size={13} />
              {bn ? 'ক্রেডিট প্যাকেজ' : 'Credit Packages'}
            </button>
          </div>
          {canOperate && (
            <button
              type="button"
              onClick={tab === 'plans' ? handleAddPlan : handleAddPackage}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-gray-50 dark:hover:bg-zinc-800 text-xs font-semibold text-gray-700 dark:text-zinc-200"
            >
              <Plus size={14} />
              <span>{tab === 'plans' ? (bn ? 'নতুন প্ল্যান' : 'Add Plan') : bn ? 'নতুন প্যাকেজ' : 'Add Package'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void load()}
            className="p-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-gray-50 dark:hover:bg-zinc-800 text-gray-700 dark:text-zinc-200"
            aria-label="Refresh"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 rounded-2xl px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {tab === 'plans' ? (
        <form onSubmit={handleSavePlans} className="space-y-4">
          {plans.map((pl, idx) => (
            <div
              key={pl.planId}
              className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-5 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <input
                    type="text"
                    disabled={!canOperate}
                    value={pl.planId}
                    onChange={(e) => updatePlanField(idx, 'planId', e.target.value)}
                    className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs font-mono font-semibold w-36"
                  />
                  <label className="inline-flex items-center gap-2 text-xs font-medium">
                    <input
                      type="checkbox"
                      disabled={!canOperate}
                      checked={pl.active}
                      onChange={(e) => updatePlanField(idx, 'active', e.target.checked)}
                      className="accent-[#D9571A]"
                    />
                    {bn ? 'সক্রিয়' : 'Active'}
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs font-medium">
                    <input
                      type="checkbox"
                      disabled={!canOperate}
                      checked={Boolean(pl.popular)}
                      onChange={(e) => updatePlanField(idx, 'popular', e.target.checked)}
                      className="accent-[#D9571A]"
                    />
                    {bn ? 'জনপ্রিয়' : 'Popular'}
                  </label>
                </div>
                {canOperate && plans.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setPlans((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-2 rounded-lg text-gray-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 hover:text-rose-600"
                    aria-label="Delete plan"
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div>
                  <label className="block text-gray-500 mb-1">Name (EN)</label>
                  <input
                    type="text"
                    disabled={!canOperate}
                    value={pl.name}
                    onChange={(e) => updatePlanField(idx, 'name', e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-gray-500 mb-1">Name (BN)</label>
                  <input
                    type="text"
                    disabled={!canOperate}
                    value={pl.nameBn}
                    onChange={(e) => updatePlanField(idx, 'nameBn', e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-gray-500 mb-1">Monthly Price (BDT)</label>
                  <input
                    type="number"
                    min={0}
                    disabled={!canOperate}
                    value={pl.monthlyPriceBdt}
                    onChange={(e) => updatePlanField(idx, 'monthlyPriceBdt', Number(e.target.value) || 0)}
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-gray-500 mb-1">Yearly Price (BDT)</label>
                  <input
                    type="number"
                    min={0}
                    disabled={!canOperate}
                    value={pl.yearlyPriceBdt}
                    onChange={(e) => updatePlanField(idx, 'yearlyPriceBdt', Number(e.target.value) || 0)}
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-gray-500 mb-1">Included Credits</label>
                  <input
                    type="number"
                    min={0}
                    disabled={!canOperate}
                    value={pl.includedCredits}
                    onChange={(e) => updatePlanField(idx, 'includedCredits', Number(e.target.value) || 0)}
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-gray-500 mb-1">Duration (Days)</label>
                  <input
                    type="number"
                    min={1}
                    disabled={!canOperate}
                    value={pl.durationDays}
                    onChange={(e) => updatePlanField(idx, 'durationDays', Number(e.target.value) || 30)}
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-gray-500 mb-1">Max Facebook Pages</label>
                  <input
                    type="number"
                    min={1}
                    disabled={!canOperate}
                    value={pl.maxFacebookPages}
                    onChange={(e) => updatePlanField(idx, 'maxFacebookPages', Number(e.target.value) || 1)}
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-gray-500 mb-1">AI Monthly Limit</label>
                  <input
                    type="number"
                    min={0}
                    disabled={!canOperate}
                    value={pl.aiMonthlyLimit}
                    onChange={(e) => updatePlanField(idx, 'aiMonthlyLimit', Number(e.target.value) || 0)}
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm tabular-nums"
                  />
                </div>
              </div>

              <div className="text-xs">
                <label className="block text-gray-500 mb-1">Features (comma separated)</label>
                <input
                  type="text"
                  disabled={!canOperate}
                  value={pl.features.join(', ')}
                  onChange={(e) =>
                    updatePlanField(
                      idx,
                      'features',
                      e.target.value
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean)
                    )
                  }
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm"
                />
              </div>
            </div>
          ))}

          {canOperate && (
            <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-5 flex flex-wrap items-center gap-3">
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={bn ? 'পরিবর্তনের কারণ (অডিট লগের জন্য)...' : 'Audit note / reason for update...'}
                className="flex-1 min-w-[220px] px-3 py-2.5 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm"
              />
              <button
                type="submit"
                disabled={saving || plans.length === 0}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] disabled:opacity-60 text-white text-sm font-semibold"
              >
                <Save size={15} />
                <span>{saving ? (bn ? 'সংরক্ষণ হচ্ছে...' : 'Saving...') : bn ? 'সব প্ল্যান সংরক্ষণ' : 'Save Plans'}</span>
              </button>
            </div>
          )}
        </form>
      ) : (
        <form onSubmit={handleSavePackages} className="space-y-4">
          {packages.map((pkg, idx) => (
            <div
              key={pkg.packageId}
              className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-5 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <input
                    type="text"
                    disabled={!canOperate}
                    value={pkg.packageId}
                    onChange={(e) => updatePkgField(idx, 'packageId', e.target.value)}
                    className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-xs font-mono font-semibold w-36"
                  />
                  <label className="inline-flex items-center gap-2 text-xs font-medium">
                    <input
                      type="checkbox"
                      disabled={!canOperate}
                      checked={pkg.active}
                      onChange={(e) => updatePkgField(idx, 'active', e.target.checked)}
                      className="rounded accent-[#D9571A]"
                    />
                    {bn ? 'সক্রিয়' : 'Active'}
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs font-medium">
                    <input
                      type="checkbox"
                      disabled={!canOperate}
                      checked={Boolean(pkg.popular)}
                      onChange={(e) => updatePkgField(idx, 'popular', e.target.checked)}
                      className="rounded accent-[#D9571A]"
                    />
                    {bn ? 'জনপ্রিয়' : 'Popular'}
                  </label>
                </div>
                {canOperate && (
                  <button
                    type="button"
                    onClick={() => setPackages((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-2 rounded-lg text-gray-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 hover:text-rose-600"
                    aria-label="Delete package"
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-gray-500 mb-1">
                    {bn ? 'নাম' : 'Label'}
                  </label>
                  <input
                    type="text"
                    disabled={!canOperate}
                    value={pkg.label}
                    onChange={(e) => updatePkgField(idx, 'label', e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-gray-500 mb-1">
                    {bn ? 'ক্রেডিট' : 'Credits'}
                  </label>
                  <input
                    type="number"
                    min={1}
                    disabled={!canOperate}
                    value={pkg.credits}
                    onChange={(e) => updatePkgField(idx, 'credits', Number(e.target.value) || 0)}
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-gray-500 mb-1">
                    {bn ? 'মূল্য (BDT)' : 'Price (BDT)'}
                  </label>
                  <input
                    type="number"
                    min={1}
                    disabled={!canOperate}
                    value={pkg.priceBdt}
                    onChange={(e) => updatePkgField(idx, 'priceBdt', Number(e.target.value) || 0)}
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-gray-500 mb-1">
                    {bn ? 'পূর্বের দাম (BDT)' : 'Original Price'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    disabled={!canOperate}
                    value={pkg.originalPriceBdt || 0}
                    onChange={(e) => updatePkgField(idx, 'originalPriceBdt', Number(e.target.value) || 0)}
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-gray-500 mb-1">
                    {bn ? 'ডিসকাউন্ট %' : 'Discount %'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={95}
                    disabled={!canOperate}
                    value={pkg.discountPercent || 0}
                    onChange={(e) => updatePkgField(idx, 'discountPercent', Number(e.target.value) || 0)}
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-gray-500 mb-1">
                    {bn ? 'প্রোমো লেবেল' : 'Promo Label'}
                  </label>
                  <input
                    type="text"
                    disabled={!canOperate}
                    value={pkg.promoLabel || ''}
                    onChange={(e) => updatePkgField(idx, 'promoLabel', e.target.value)}
                    placeholder="e.g. Save 15%"
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-gray-500 mb-1">
                  {bn ? 'বিবরণ' : 'Description'}
                </label>
                <input
                  type="text"
                  disabled={!canOperate}
                  value={pkg.description || ''}
                  onChange={(e) => updatePkgField(idx, 'description', e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm"
                />
              </div>
            </div>
          ))}

          {canOperate && (
            <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200/90 dark:border-zinc-800 p-5 flex flex-wrap items-center gap-3">
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={bn ? 'পরিবর্তনের কারণ (অডিট লগের জন্য)...' : 'Audit note / reason for update...'}
                className="flex-1 min-w-[220px] px-3 py-2.5 rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm"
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
          )}
        </form>
      )}
    </div>
  );
}
