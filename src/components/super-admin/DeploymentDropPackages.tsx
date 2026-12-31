import React, { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  FolderArchive,
  RefreshCw,
  Triangle,
} from 'lucide-react';
import {
  downloadNetlifyDropZip,
  downloadVercelDropZip,
  fetchPackageInfo,
  formatBytes,
  rebuildNetlifyPackage,
  type PackageInfoResponse,
} from '../../services/adminClient';

interface DeploymentDropPackagesProps {
  user: User;
  bn: boolean;
  showToast: (text: string, tone?: 'success' | 'info' | 'warning') => void;
  onPackageLoaded?: (info: PackageInfoResponse) => void;
}

export function DeploymentDropPackages({
  user,
  bn,
  showToast,
  onPackageLoaded,
}: DeploymentDropPackagesProps) {
  const [pkgInfo, setPkgInfo] = useState<PackageInfoResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [rebuilding, setRebuilding] = useState(false);
  const [downloadingTarget, setDownloadingTarget] = useState<'netlify' | 'vercel' | null>(null);
  const [showManifest, setShowManifest] = useState(false);
  const [manifestTab, setManifestTab] = useState<'netlify' | 'vercel'>('netlify');

  const loadInfo = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const info = await fetchPackageInfo(user);
      setPkgInfo(info);
      onPackageLoaded?.(info);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'প্যাকেজ তথ্য লোড করা যায়নি।');
    } finally {
      setLoading(false);
    }
  }, [user, onPackageLoaded]);

  useEffect(() => {
    void loadInfo();
  }, [loadInfo]);

  const handleRebuild = async () => {
    setRebuilding(true);
    setError('');
    try {
      const info = await rebuildNetlifyPackage(user);
      setPkgInfo(info);
      onPackageLoaded?.(info);
      showToast(
        bn
          ? 'নতুন প্রোডাকশন বিল্ড তৈরি হয়েছে (Netlify ও Vercel প্রস্তুত)।'
          : 'Fresh production build is ready for both Netlify and Vercel.'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'বিল্ড তৈরি ব্যর্থ হয়েছে।';
      setError(msg);
      showToast(msg, 'warning');
    } finally {
      setRebuilding(false);
    }
  };

  const handleDownload = async (target: 'netlify' | 'vercel') => {
    setDownloadingTarget(target);
    setError('');
    try {
      const result =
        target === 'netlify'
          ? await downloadNetlifyDropZip(user)
          : await downloadVercelDropZip(user);
      const label = target === 'netlify' ? 'Netlify Drop' : 'Vercel Drop';
      showToast(
        bn
          ? `${label} ZIP ডাউনলোড শুরু হয়েছে (${result.fileCount} ফাইল, ${formatBytes(result.sizeBytes)})`
          : `Downloaded ${result.filename} (${result.fileCount} files)`
      );
      void loadInfo();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ZIP ডাউনলোড ব্যর্থ হয়েছে।';
      setError(msg);
      showToast(msg, 'warning');
    } finally {
      setDownloadingTarget(null);
    }
  };

  const builtAtLabel = pkgInfo?.builtAt
    ? new Date(pkgInfo.builtAt).toLocaleString(bn ? 'bn-BD' : 'en-US', {
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : bn
    ? 'এখনো বিল্ড হয়নি'
    : 'Not built yet';

  const netlifyCount = pkgInfo?.fileCount ?? 0;
  const netlifyBytes = pkgInfo?.totalBytes ?? 0;
  const vercelCount = pkgInfo?.vercel?.fileCount ?? (netlifyCount > 0 ? Math.max(0, netlifyCount - 1) : 0);
  const vercelBytes = pkgInfo?.vercel?.totalBytes ?? netlifyBytes;
  const manifestFiles =
    manifestTab === 'vercel'
      ? pkgInfo?.vercel?.files || pkgInfo?.files || []
      : pkgInfo?.files || [];

  return (
    <section className="bg-white rounded-2xl border border-gray-200/90 p-5 sm:p-6 space-y-5">
      {/* Header + Shared Rebuild Action */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1.5 max-w-2xl">
          <div className="flex items-center gap-2.5 text-[#D9571A]">
            <FolderArchive size={20} />
            <h2 className="text-base sm:text-lg font-bold text-gray-900">
              {bn
                ? 'Netlify ও Vercel Drop ডিপ্লয়মেন্ট প্যাকেজ'
                : 'Netlify & Vercel Drop Deployment Packages'}
            </h2>
          </div>
          <p className="text-xs sm:text-sm text-gray-600 leading-relaxed">
            {bn
              ? 'সরাসরি Netlify Drop অথবা Vercel-এ ডিপ্লয় করার জন্য প্রস্তুত স্ট্যাটিক প্রোডাকশন ZIP প্যাকেজ। প্রতিটি প্যাকেজে SPA রাউটিং আগে থেকেই যুক্ত থাকে এবং কোনো গোপন API Key বা .env অন্তর্ভুক্ত হয় না।'
              : 'Pre-built static production ZIP archives for Netlify Drop and Vercel. Both include SPA routing and exclude all secret environment keys.'}
          </p>
          <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500 pt-0.5 tabular-nums">
            {loading ? (
              <span>{bn ? 'প্যাকেজ স্ট্যাটাস লোড হচ্ছে...' : 'Checking package status...'}</span>
            ) : pkgInfo ? (
              <>
                <span className="font-semibold text-gray-900">
                  {pkgInfo.ready
                    ? bn
                      ? 'প্রোডাকশন বিল্ড প্রস্তুত'
                      : 'Build Ready'
                    : bn
                    ? 'প্রথমবার ডাউনলোডে অটো-বিল্ড হবে'
                    : 'Auto-builds on download'}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {bn ? 'সর্বশেষ বিল্ড:' : 'Built:'} {builtAtLabel}
                </span>
              </>
            ) : null}
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleRebuild()}
          disabled={rebuilding || downloadingTarget !== null}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 disabled:opacity-60 text-xs sm:text-sm font-semibold text-gray-800 transition-colors whitespace-nowrap shrink-0 self-start lg:self-center"
        >
          <RefreshCw size={15} className={rebuilding ? 'animate-spin' : ''} />
          <span>
            {rebuilding
              ? bn
                ? 'নতুন বিল্ড তৈরি হচ্ছে...'
                : 'Rebuilding...'
              : bn
              ? 'নতুন প্রোডাকশন বিল্ড তৈরি করুন'
              : 'Rebuild Production Build'}
          </span>
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
          <AlertCircle size={15} className="shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Side-by-Side Netlify Drop & Vercel Drop Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Netlify Drop Card */}
        <div className="rounded-2xl border border-gray-200 bg-gray-50/40 p-4 sm:p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="w-7 h-7 rounded-lg bg-[#00AD9F]/10 text-[#007C72] flex items-center justify-center">
                    <FolderArchive size={15} />
                  </span>
                  <h3 className="text-sm sm:text-base font-bold text-gray-900">
                    {bn ? 'Netlify Drop প্যাকেজ' : 'Netlify Drop Package'}
                  </h3>
                </div>
                <p className="text-xs text-gray-500 mt-1">
                  {bn
                    ? 'অন্তর্ভুক্ত: index.html, assets/, _redirects ও netlify.toml'
                    : 'Includes index.html, assets/, _redirects & netlify.toml'}
                </p>
              </div>
              <a
                href="https://app.netlify.com/drop"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#D9571A] hover:underline whitespace-nowrap shrink-0"
              >
                <span>app.netlify.com/drop</span>
                <ExternalLink size={12} />
              </a>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs text-gray-600 tabular-nums">
              <span>
                {netlifyCount} {bn ? 'টি ফাইল' : 'files'}
              </span>
              <span aria-hidden="true">·</span>
              <span>{formatBytes(netlifyBytes)}</span>
            </div>

            <ol className="text-xs text-gray-600 space-y-1.5 list-decimal list-inside leading-relaxed">
              <li>
                {bn
                  ? 'নিচের বাটন থেকে ZIP ডাউনলোড করুন (আনজিপ করতে হবে না)।'
                  : 'Download the ZIP archive below (no unzip needed).'}
              </li>
              <li>
                {bn
                  ? 'app.netlify.com/drop ওপেন করে ZIP ফাইলটি ড্র্যাগ করে ছেড়ে দিন।'
                  : 'Drag and drop the ZIP onto app.netlify.com/drop.'}
              </li>
              <li>
                {bn
                  ? 'নতুন .netlify.app ডোমেইনটি Firebase Authorized domains-এ যোগ করুন।'
                  : 'Add your .netlify.app domain in Firebase Authorized domains.'}
              </li>
            </ol>
          </div>

          <button
            type="button"
            onClick={() => void handleDownload('netlify')}
            disabled={downloadingTarget !== null || rebuilding}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] disabled:opacity-60 text-white text-sm font-semibold transition-colors"
          >
            <Download size={16} />
            <span>
              {downloadingTarget === 'netlify'
                ? bn
                  ? 'Netlify ZIP তৈরি হচ্ছে...'
                  : 'Preparing Netlify ZIP...'
                : bn
                ? 'Netlify Drop ZIP ডাউনলোড'
                : 'Download Netlify Drop ZIP'}
            </span>
          </button>
        </div>

        {/* Vercel Drop Card */}
        <div className="rounded-2xl border border-gray-200 bg-gray-50/40 p-4 sm:p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="w-7 h-7 rounded-lg bg-gray-900 text-white flex items-center justify-center">
                    <Triangle size={12} fill="currentColor" />
                  </span>
                  <h3 className="text-sm sm:text-base font-bold text-gray-900">
                    {bn ? 'Vercel Drop প্যাকেজ' : 'Vercel Drop Package'}
                  </h3>
                </div>
                <p className="text-xs text-gray-500 mt-1">
                  {bn
                    ? 'অন্তর্ভুক্ত: index.html, assets/, vercel.json (SPA Rewrites)'
                    : 'Includes index.html, assets/ & vercel.json (SPA Rewrites)'}
                </p>
              </div>
              <a
                href="https://vercel.com/new"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-semibold text-gray-800 hover:text-[#D9571A] hover:underline whitespace-nowrap shrink-0"
              >
                <span>vercel.com/new</span>
                <ExternalLink size={12} />
              </a>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs text-gray-600 tabular-nums">
              <span>
                {vercelCount} {bn ? 'টি ফাইল' : 'files'}
              </span>
              <span aria-hidden="true">·</span>
              <span>{formatBytes(vercelBytes)}</span>
            </div>

            <ol className="text-xs text-gray-600 space-y-1.5 list-decimal list-inside leading-relaxed">
              <li>
                {bn
                  ? 'Vercel Drop ZIP ডাউনলোড করে একটি ফোল্ডারে Extract করুন।'
                  : 'Download and extract the Vercel Drop ZIP into a folder.'}
              </li>
              <li>
                {bn
                  ? 'ফোল্ডারটিতে `npx vercel --prod` চালান বা Vercel-এ স্ট্যাটিক ফোল্ডার ডিপ্লয় করুন।'
                  : 'Run `npx vercel --prod` in the folder or deploy as static output.'}
              </li>
              <li>
                {bn
                  ? 'নতুন .vercel.app ডোমেইনটি Firebase Authorized domains-এ যোগ করুন।'
                  : 'Add your .vercel.app domain in Firebase Authorized domains.'}
              </li>
            </ol>
          </div>

          <button
            type="button"
            onClick={() => void handleDownload('vercel')}
            disabled={downloadingTarget !== null || rebuilding}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gray-900 hover:bg-gray-800 disabled:opacity-60 text-white text-sm font-semibold transition-colors"
          >
            <Download size={16} />
            <span>
              {downloadingTarget === 'vercel'
                ? bn
                  ? 'Vercel ZIP তৈরি হচ্ছে...'
                  : 'Preparing Vercel ZIP...'
                : bn
                ? 'Vercel Drop ZIP ডাউনলোড'
                : 'Download Vercel Drop ZIP'}
            </span>
          </button>
        </div>
      </div>

      {/* Footer Security Notice + Manifest Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-gray-100">
        <button
          type="button"
          onClick={() => setShowManifest((prev) => !prev)}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-700 hover:text-gray-900 transition-colors"
        >
          {showManifest ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          <span>
            {showManifest
              ? bn
                ? 'ফাইল তালিকা লুকান'
                : 'Hide file manifest'
              : bn
              ? `প্যাকেজের ফাইল তালিকা দেখুন (${netlifyCount} / ${vercelCount})`
              : `View file manifest (${netlifyCount} / ${vercelCount})`}
          </span>
        </button>

        <span className="inline-flex items-center gap-1.5 text-xs text-gray-500">
          <CheckCircle2 size={14} className="text-emerald-600" />
          {bn
            ? 'কোনো সার্ভার সিক্রেট, .env বা API Key অন্তর্ভুক্ত নয়'
            : 'No server secrets, .env, or API keys bundled'}
        </span>
      </div>

      {showManifest && (
        <div className="border-t border-gray-100 pt-3 space-y-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setManifestTab('netlify')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                manifestTab === 'netlify'
                  ? 'bg-[#D9571A] text-white border-[#D9571A]'
                  : 'bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100'
              }`}
            >
              Netlify ({netlifyCount})
            </button>
            <button
              type="button"
              onClick={() => setManifestTab('vercel')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                manifestTab === 'vercel'
                  ? 'bg-gray-900 text-white border-gray-900'
                  : 'bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100'
              }`}
            >
              Vercel ({vercelCount})
            </button>
          </div>

          <div className="overflow-x-auto">
            {manifestFiles.length > 0 ? (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="text-gray-500 border-b border-gray-100">
                    <th className="py-2 font-medium">{bn ? 'ফাইল পাথ' : 'File Path'}</th>
                    <th className="py-2 font-medium text-right">{bn ? 'সাইজ' : 'Size'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {manifestFiles.map((file) => (
                    <tr key={file.path} className="hover:bg-gray-50/70">
                      <td className="py-2 font-mono text-gray-800">{file.path}</td>
                      <td className="py-2 text-right font-mono tabular-nums text-gray-500">
                        {formatBytes(file.size)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-xs text-gray-500 py-2">
                {bn
                  ? 'এখনো কোনো প্রোডাকশন বিল্ড পাওয়া যায়নি। "নতুন প্রোডাকশন বিল্ড তৈরি করুন" বাটনে ক্লিক করুন।'
                  : 'No build output found yet. Click "Rebuild Production Build" to generate dist/.'}
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
