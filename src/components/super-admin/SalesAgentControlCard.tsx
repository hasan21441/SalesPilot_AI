import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { Bot, Save } from 'lucide-react';
import {
  fetchSuperAdminSalesConfig,
  saveSuperAdminSalesConfig,
  type SalesAgentControlConfig,
} from '../../services/superAdminClient';

interface Props {
  user: User;
  bn: boolean;
  showToast: (msg: string, tone?: 'success' | 'warning' | 'info') => void;
}

export function SalesAgentControlCard({ user, bn, showToast }: Props) {
  const [config, setConfig] = useState<SalesAgentControlConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [highIntentText, setHighIntentText] = useState('');
  const [escalationText, setEscalationText] = useState('');
  const [sourcesText, setSourcesText] = useState('');

  const showToastRef = React.useRef(showToast);
  showToastRef.current = showToast;

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchSuperAdminSalesConfig(user)
      .then((res) => {
        if (!active) return;
        setConfig(res.config);
        setHighIntentText(res.config.leadQualificationRules.highIntentKeywords.join(', '));
        setEscalationText(res.config.humanHandoffSettings.escalationKeywords.join(', '));
        setSourcesText(res.config.knowledgeSources.join(', '));
      })
      .catch(() => {
        if (active) {
          showToastRef.current(
            bn ? 'Sales Agent সেটিংস লোড করা যায়নি।' : 'Failed to load sales agent config.',
            'warning'
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user, bn]);

  const toggleLanguage = (lang: 'bn' | 'en' | 'banglish') => {
    if (!config) return;
    const exists = config.supportedLanguages.includes(lang);
    const next = exists
      ? config.supportedLanguages.filter((l) => l !== lang)
      : [...config.supportedLanguages, lang];
    if (next.length === 0) return;
    setConfig({ ...config, supportedLanguages: next });
  };

  const handleSave = async () => {
    if (!config) return;
    setSaving(true);
    try {
      const payload: Partial<SalesAgentControlConfig> & { reason: string } = {
        ...config,
        knowledgeSources: sourcesText.split(',').map((s) => s.trim()).filter(Boolean),
        leadQualificationRules: {
          ...config.leadQualificationRules,
          highIntentKeywords: highIntentText.split(',').map((s) => s.trim()).filter(Boolean),
        },
        humanHandoffSettings: {
          ...config.humanHandoffSettings,
          escalationKeywords: escalationText.split(',').map((s) => s.trim()).filter(Boolean),
        },
        reason: 'Super Admin updated autonomous AI Sales Agent controls',
      };
      const res = await saveSuperAdminSalesConfig(user, payload);
      setConfig(res.config);
      showToast(
        bn
          ? 'AI Sales Agent কন্ট্রোল সেটিংস সংরক্ষিত হয়েছে।'
          : 'AI Sales Agent control settings saved.',
        'success'
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : bn ? 'সংরক্ষণ ব্যর্থ হয়েছে।' : 'Failed to save.',
        'warning'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="bg-white rounded-2xl border border-gray-200/90 p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Bot size={18} className="text-[#D9571A]" />
          <div>
            <h2 className="text-sm font-bold text-gray-900">
              {bn ? 'AI Sales Agent গ্লোবাল কন্ট্রোল' : 'AI Sales Agent Global Control'}
            </h2>
            <p className="text-xs text-gray-500">
              {bn
                ? 'সেলস এজেন্টের নাম, ব্যক্তিত্ব, ভাষা, লিড কোয়ালিফিকেশন, ফলো-আপ এবং হিউম্যান হ্যান্ডঅফ নিয়ন্ত্রণ করুন।'
                : 'Configure agent personality, languages, lead qualification, follow-ups, and human handoff rules.'}
            </p>
          </div>
        </div>
        {config && (
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-gray-800 cursor-pointer">
            <input
              type="checkbox"
              checked={config.salesAgentEnabled}
              onChange={(e) => setConfig({ ...config, salesAgentEnabled: e.target.checked })}
              className="accent-[#D9571A] h-4 w-4"
            />
            {bn ? 'Sales Agent সক্রিয়' : 'Sales Agent Enabled'}
          </label>
        )}
      </div>

      {loading || !config ? (
        <div className="py-6 text-xs text-gray-500">
          {bn ? 'লোড হচ্ছে...' : 'Loading Sales Agent settings...'}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                {bn ? 'এজেন্টের নাম' : 'Agent Name'}
              </label>
              <input
                type="text"
                value={config.agentName}
                onChange={(e) => setConfig({ ...config, agentName: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                {bn ? 'ব্যক্তিত্বের ধরন' : 'Personality Style'}
              </label>
              <select
                value={config.personalityStyle}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    personalityStyle: e.target.value as SalesAgentControlConfig['personalityStyle'],
                  })
                }
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm bg-white outline-none focus:border-[#D9571A]"
              >
                <option value="consultative">Consultative Executive</option>
                <option value="warm_friendly">Warm & Friendly</option>
                <option value="executive_formal">Formal Executive</option>
                <option value="concise_direct">Concise & Direct</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                {bn ? 'সাপোর্টেড ভাষা' : 'Supported Languages'}
              </label>
              <div className="flex flex-wrap gap-3 pt-1">
                {(['bn', 'en', 'banglish'] as const).map((lang) => (
                  <label key={lang} className="inline-flex items-center gap-1.5 text-xs text-gray-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={config.supportedLanguages.includes(lang)}
                      onChange={() => toggleLanguage(lang)}
                      className="accent-[#D9571A]"
                    />
                    {lang === 'bn' ? 'বাংলা (BN)' : lang === 'en' ? 'English (EN)' : 'Banglish'}
                  </label>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                {bn ? 'নলেজ সোর্স (কমা দিয়ে)' : 'Knowledge Sources (comma-separated)'}
              </label>
              <input
                type="text"
                value={sourcesText}
                onChange={(e) => setSourcesText(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">
              {bn ? 'গ্লোবাল ব্যবসার তথ্য' : 'Global Business Context'}
            </label>
            <textarea
              rows={2}
              value={config.businessInfo}
              onChange={(e) => setConfig({ ...config, businessInfo: e.target.value })}
              className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
              placeholder={bn ? 'যেমন: ডেলিভারি ও কোয়ালিটি স্ট্যান্ডার্ড...' : 'Optional global business guidelines...'}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">
              {bn ? 'সেলস নির্দেশনা (System Instructions)' : 'Global Sales Instructions'}
            </label>
            <textarea
              rows={3}
              value={config.salesInstructions}
              onChange={(e) => setConfig({ ...config, salesInstructions: e.target.value })}
              className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-gray-100">
            <div className="space-y-2.5">
              <div className="text-xs font-bold text-gray-900">
                {bn ? 'লিড কোয়ালিফিকেশন' : 'Lead Qualification'}
              </div>
              <label className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.leadQualificationRules.requireConsent}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      leadQualificationRules: {
                        ...config.leadQualificationRules,
                        requireConsent: e.target.checked,
                      },
                    })
                  }
                  className="accent-[#D9571A]"
                />
                {bn ? 'লিড সেভ করতে সম্মতি বাধ্যতামূলক' : 'Require consent before saving'}
              </label>
              <div>
                <label className="block text-[11px] text-gray-500 mb-0.5">
                  {bn ? 'হাই-ইনটেন্ট মিনিমাম বাজেট (৳)' : 'High-intent min budget (৳)'}
                </label>
                <input
                  type="number"
                  min={0}
                  value={config.leadQualificationRules.minBudgetForHighIntent}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      leadQualificationRules: {
                        ...config.leadQualificationRules,
                        minBudgetForHighIntent: Number(e.target.value) || 0,
                      },
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 text-xs outline-none focus:border-[#D9571A]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-gray-500 mb-0.5">
                  {bn ? 'হাই-ইনটেন্ট কিওয়ার্ড' : 'High-intent keywords'}
                </label>
                <input
                  type="text"
                  value={highIntentText}
                  onChange={(e) => setHighIntentText(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 text-xs outline-none focus:border-[#D9571A]"
                />
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="text-xs font-bold text-gray-900">
                {bn ? 'ফলো-আপ অটোমেশন' : 'Follow-Up Settings'}
              </div>
              <label className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.followUpSettings.enabled}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      followUpSettings: { ...config.followUpSettings, enabled: e.target.checked },
                    })
                  }
                  className="accent-[#D9571A]"
                />
                {bn ? 'ফলো-আপ রিমাইন্ডার সক্রিয়' : 'Follow-ups enabled'}
              </label>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-gray-500 mb-0.5">
                    {bn ? 'ডিলে (মিনিট)' : 'Delay (min)'}
                  </label>
                  <input
                    type="number"
                    min={15}
                    value={config.followUpSettings.delayMinutes}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        followUpSettings: {
                          ...config.followUpSettings,
                          delayMinutes: Number(e.target.value) || 120,
                        },
                      })
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 text-xs outline-none focus:border-[#D9571A]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-gray-500 mb-0.5">
                    {bn ? 'সর্বোচ্চ সংখ্যা' : 'Max attempts'}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={config.followUpSettings.maxAttempts}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        followUpSettings: {
                          ...config.followUpSettings,
                          maxAttempts: Number(e.target.value) || 2,
                        },
                      })
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 text-xs outline-none focus:border-[#D9571A]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] text-gray-500 mb-0.5">
                  {bn ? 'কুলডাউন (ঘণ্টা)' : 'Cooldown (hours)'}
                </label>
                <input
                  type="number"
                  min={1}
                  value={config.followUpSettings.cooldownHours}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      followUpSettings: {
                        ...config.followUpSettings,
                        cooldownHours: Number(e.target.value) || 24,
                      },
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 text-xs outline-none focus:border-[#D9571A]"
                />
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="text-xs font-bold text-gray-900">
                {bn ? 'হিউম্যান হ্যান্ডঅফ' : 'Human Handoff'}
              </div>
              <label className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.humanHandoffSettings.autoEscalateOnDispute}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      humanHandoffSettings: {
                        ...config.humanHandoffSettings,
                        autoEscalateOnDispute: e.target.checked,
                      },
                    })
                  }
                  className="accent-[#D9571A]"
                />
                {bn ? 'অভিযোগে অটো-হ্যান্ডঅফ' : 'Auto-escalate disputes'}
              </label>
              <div>
                <label className="block text-[11px] text-gray-500 mb-0.5">
                  {bn ? 'AI পজ সময় (মিনিট)' : 'AI pause duration (min)'}
                </label>
                <input
                  type="number"
                  min={5}
                  value={config.humanHandoffSettings.pauseMinutes}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      humanHandoffSettings: {
                        ...config.humanHandoffSettings,
                        pauseMinutes: Number(e.target.value) || 30,
                      },
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 text-xs outline-none focus:border-[#D9571A]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-gray-500 mb-0.5">
                  {bn ? 'এস্কেলেশন কিওয়ার্ড' : 'Escalation keywords'}
                </label>
                <input
                  type="text"
                  value={escalationText}
                  onChange={(e) => setEscalationText(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 text-xs outline-none focus:border-[#D9571A]"
                />
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end pt-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#D9571A] hover:bg-[#c24d16] text-white text-xs font-semibold disabled:opacity-60"
            >
              <Save size={14} />
              {saving
                ? bn ? 'সংরক্ষণ হচ্ছে...' : 'Saving...'
                : bn ? 'Sales Agent সেটিংস সেভ করুন' : 'Save Sales Agent Settings'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
