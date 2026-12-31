import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  ShieldCheck,
  Trash2,
  Truck,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  disconnectSteadfastConfig,
  fetchSteadfastConfig,
  saveSteadfastConfig,
  type SafeCourierConfig,
} from '../services/courierClient';

export function CourierSettingsView() {
  const { user, isCloudSynced, navigate } = useApp();

  const [config, setConfig] = useState<SafeCourierConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  // Write-only secret inputs (never prefilled from backend)
  const [apiKey, setApiKey] = useState('');
  const [secretKey, setSecretKey] = useState('');

  // Metadata fields
  const [merchantId, setMerchantId] = useState('');
  const [storeId, setStoreId] = useState('');
  const [pickupAddress, setPickupAddress] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [pickupInfo, setPickupInfo] = useState('');

  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      if (!user) {
        setLoading(false);
        return;
      }
      setLoading(true);
      const res = await fetchSteadfastConfig(user);
      if (!active) return;
      if (res.ok && res.config) {
        setConfig(res.config);
        setMerchantId(res.config.merchantId || '');
        setStoreId(res.config.storeId || '');
        setPickupAddress(res.config.pickupAddress || '');
        setContactPhone(res.config.contactPhone || '');
        setPickupInfo(res.config.pickupInfo || '');
      }
      setLoading(false);
    }
    void load();
    return () => {
      active = false;
    };
  }, [user]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (!isCloudSynced) {
      setBanner({ type: 'err', text: 'কুরিয়ার সেটিংস সংরক্ষণ করতে আগে ইমেইল যাচাই করুন।' });
      return;
    }
    if (!config?.connected && (!apiKey.trim() || !secretKey.trim())) {
      setBanner({ type: 'err', text: 'Steadfast API Key এবং Secret Key উভয়ই প্রদান করুন।' });
      return;
    }

    setSaving(true);
    setBanner(null);
    const res = await saveSteadfastConfig(user, {
      apiKey: apiKey.trim() || undefined,
      secretKey: secretKey.trim() || undefined,
      merchantId: merchantId.trim(),
      storeId: storeId.trim(),
      pickupAddress: pickupAddress.trim(),
      contactPhone: contactPhone.trim(),
      pickupInfo: pickupInfo.trim(),
    });
    setSaving(false);

    if (!res.ok) {
      setBanner({ type: 'err', text: res.error || 'তথ্য সংরক্ষণ করা যায়নি।' });
      return;
    }
    if (res.config) setConfig(res.config);
    setApiKey('');
    setSecretKey('');
    setBanner({
      type: 'ok',
      text: res.message || 'Steadfast কুরিয়ার তথ্য নিরাপদে সংরক্ষণ করা হয়েছে।',
    });
  };

  const handleDisconnect = async () => {
    if (!user) return;
    setDisconnecting(true);
    setBanner(null);
    const res = await disconnectSteadfastConfig(user);
    setDisconnecting(false);
    if (!res.ok) {
      setBanner({ type: 'err', text: res.error || 'সংযোগ বিচ্ছিন্ন করা যায়নি।' });
      return;
    }
    if (res.config) setConfig(res.config);
    setApiKey('');
    setSecretKey('');
    setBanner({ type: 'ok', text: res.message || 'Steadfast সংযোগ বিচ্ছিন্ন হয়েছে।' });
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2.5">
            <Truck className="text-[#D9571A]" size={26} />
            কুরিয়ার সেটিংস (Steadfast Courier)
          </h1>
          <p className="text-sm text-gray-600 mt-1">
            প্রতিটি ব্যবসার নিজস্ব Steadfast API Key ও Secret Key নিরাপদে এনক্রিপ্ট করে সংরক্ষণ করা হয়।
          </p>
        </div>
        <button
          type="button"
          onClick={() => navigate('/dashboard/orders')}
          className="px-4 py-2 rounded-xl border border-gray-300 bg-white hover:bg-gray-50 text-sm font-semibold text-gray-700"
        >
          অর্ডার পেজে যান
        </button>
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

      {/* Connection Status Card */}
      <div className="p-5 rounded-2xl bg-white border border-gray-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div
            className={`w-11 h-11 rounded-xl flex items-center justify-center ${
              config?.connected
                ? 'bg-emerald-50 text-emerald-700'
                : 'bg-gray-100 text-gray-500'
            }`}
          >
            <ShieldCheck size={22} />
          </div>
          <div>
            <div className="text-sm font-bold text-gray-900">
              {loading
                ? 'যাচাই হচ্ছে...'
                : config?.connected
                ? 'Steadfast Courier সংযুক্ত'
                : 'সংযুক্ত নয়'}
            </div>
            <div className="text-xs text-gray-500 mt-0.5">
              {config?.connected
                ? `API Key শেষ ৪ অক্ষর: ••••${config.apiKeyLast4} • সর্বশেষ আপডেট: ${
                    config.updatedAt ? config.updatedAt.slice(0, 10) : '—'
                  }`
                : 'Steadfast পোর্টাল (portal.packzy.com) থেকে API Key ও Secret Key সংগ্রহ করুন।'}
            </div>
          </div>
        </div>
        {config?.connected && (
          <button
            type="button"
            disabled={disconnecting}
            onClick={handleDisconnect}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold disabled:opacity-60"
          >
            <Trash2 size={14} />
            {disconnecting ? 'বিচ্ছিন্ন হচ্ছে...' : 'সংযোগ বিচ্ছিন্ন করুন'}
          </button>
        )}
      </div>

      {/* Form */}
      <form
        onSubmit={handleSubmit}
        className="p-6 rounded-2xl bg-white border border-gray-200 space-y-5"
      >
        <div className="p-3.5 rounded-xl bg-gray-50 border border-gray-200 text-xs text-gray-600 flex items-start gap-2">
          <KeyRound size={16} className="shrink-0 text-[#D9571A] mt-0.5" />
          <span>
            নিরাপত্তার জন্য API Key ও Secret Key ব্রাউজারে কখনোই পুনরায় দেখানো হয় না। কী পরিবর্তন করতে চাইলে নতুন কী লিখে সংরক্ষণ করুন; শুধু ঠিকানা বা ফোন পরিবর্তন করতে চাইলে কী ঘর খালি রাখুন।
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">
              Steadfast API Key {!config?.connected && <span className="text-rose-500">*</span>}
            </label>
            <input
              type="password"
              autoComplete="off"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={config?.connected ? 'নতুন কী দিলে আপডেট হবে' : 'আপনার API Key লিখুন'}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#D9571A]/30 focus:border-[#D9571A]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">
              Steadfast Secret Key {!config?.connected && <span className="text-rose-500">*</span>}
            </label>
            <input
              type="password"
              autoComplete="off"
              value={secretKey}
              onChange={(e) => setSecretKey(e.target.value)}
              placeholder={config?.connected ? 'নতুন সিক্রেট দিলে আপডেট হবে' : 'আপনার Secret Key লিখুন'}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#D9571A]/30 focus:border-[#D9571A]"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">
              Merchant ID (ঐচ্ছিক)
            </label>
            <input
              type="text"
              value={merchantId}
              onChange={(e) => setMerchantId(e.target.value)}
              placeholder="যেমন: 123456"
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#D9571A]/30 focus:border-[#D9571A]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">
              Store ID (ঐচ্ছিক)
            </label>
            <input
              type="text"
              value={storeId}
              onChange={(e) => setStoreId(e.target.value)}
              placeholder="স্টোর আইডি (যদি থাকে)"
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#D9571A]/30 focus:border-[#D9571A]"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">
              পিকআপ যোগাযোগের ফোন নম্বর
            </label>
            <input
              type="text"
              value={contactPhone}
              onChange={(e) => setContactPhone(e.target.value)}
              placeholder="017XXXXXXXX"
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#D9571A]/30 focus:border-[#D9571A]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">
              ডিফল্ট পিকআপ / ডেলিভারি নোট
            </label>
            <input
              type="text"
              value={pickupInfo}
              onChange={(e) => setPickupInfo(e.target.value)}
              placeholder="যেমন: ভঙ্গুর পণ্য, সাবধানে ডেলিভারি করুন"
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#D9571A]/30 focus:border-[#D9571A]"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-gray-700 mb-1.5">
            ডিফল্ট পিকআপ ঠিকানা
          </label>
          <textarea
            rows={2}
            value={pickupAddress}
            onChange={(e) => setPickupAddress(e.target.value)}
            placeholder="হাউস, রোড, এলাকা, জেলা"
            className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#D9571A]/30 focus:border-[#D9571A]"
          />
        </div>

        <div className="pt-2 flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="px-6 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold shadow-sm disabled:opacity-60"
          >
            {saving ? 'সংরক্ষণ হচ্ছে...' : 'কুরিয়ার সেটিংস সংরক্ষণ করুন'}
          </button>
        </div>
      </form>
    </div>
  );
}
