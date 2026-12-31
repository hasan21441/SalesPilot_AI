import type { User } from 'firebase/auth';
import { fetchWithFirebaseAuth } from '../lib/authedFetch';

export const PRIMARY_ADMIN_EMAIL = 'rahmanhasanur01@gmail.com';

export interface PackageFileEntry {
  path: string;
  size: number;
}

export interface PackageInfoResponse {
  ready: boolean;
  fileCount: number;
  totalBytes: number;
  builtAt: string | null;
  files: PackageFileEntry[];
  vercel?: {
    fileCount: number;
    totalBytes: number;
    files: PackageFileEntry[];
  };
  rebuilding: boolean;
  allowedAdminEmails: string[];
  adminEmail: string;
  adminUid: string;
}

export function isPrimaryAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return email.trim().toLowerCase() === PRIMARY_ADMIN_EMAIL.toLowerCase();
}

export async function fetchPackageInfo(user: User): Promise<PackageInfoResponse> {
  const res = await fetchWithFirebaseAuth(
    '/api/admin/package-info',
    {
      method: 'GET',
      cache: 'no-store',
    },
    { user }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'প্যাকেজ তথ্য লোড করা যায়নি।');
  }
  return data as PackageInfoResponse;
}

export async function rebuildNetlifyPackage(user: User): Promise<PackageInfoResponse> {
  const res = await fetchWithFirebaseAuth(
    '/api/admin/netlify-drop/rebuild',
    {
      method: 'POST',
    },
    { user }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'নতুন প্রোডাকশন বিল্ড তৈরি করা যায়নি।');
  }
  return data as PackageInfoResponse;
}

export async function downloadNetlifyDropZip(user: User): Promise<{
  filename: string;
  fileCount: number;
  sizeBytes: number;
}> {
  return downloadDropZipFromUrl(user, '/api/admin/netlify-drop', 'salespilot-ai-netlify-drop.zip', 'Netlify Drop');
}

export async function downloadVercelDropZip(user: User): Promise<{
  filename: string;
  fileCount: number;
  sizeBytes: number;
}> {
  return downloadDropZipFromUrl(user, '/api/admin/vercel-drop', 'salespilot-ai-vercel-drop.zip', 'Vercel Drop');
}

async function downloadDropZipFromUrl(
  user: User,
  endpoint: string,
  fallbackFilename: string,
  label: string
): Promise<{
  filename: string;
  fileCount: number;
  sizeBytes: number;
}> {
  const res = await fetchWithFirebaseAuth(
    endpoint,
    {
      method: 'GET',
      cache: 'no-store',
    },
    { user }
  );
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data?.error || `${label} প্যাকেজ ডাউনলোড করা যায়নি।`);
  }

  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = /filename="([^"]+)"/i.exec(disposition);
  const filename = match ? match[1] : fallbackFilename;
  const fileCount = Number(res.headers.get('X-Package-Files') || '0');

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);

  return { filename, fileCount, sizeBytes: blob.size };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
