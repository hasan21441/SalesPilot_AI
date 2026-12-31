import React, { useRef, useState } from 'react';
import { AlertCircle, ImagePlus, Loader2, Trash2, UploadCloud } from 'lucide-react';
import {
  deleteProductImageByUrl,
  MAX_PRODUCT_IMAGES,
  uploadProductImage,
  validateProductImageFile,
} from '../../services/storageService';

interface PendingUpload {
  id: string;
  previewUrl: string;
  fileName: string;
  progress: number;
  error?: string;
}

interface ProductImageUploaderProps {
  tenantId: string;
  productId: string;
  images: string[];
  onChange: (nextImages: string[]) => void;
  canUploadCloud: boolean;
}

export function ProductImageUploader({
  tenantId,
  productId,
  images,
  onChange,
  canUploadCloud,
}: ProductImageUploaderProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const latestImagesRef = useRef<string[]>(images);
  latestImagesRef.current = images;
  const [uploads, setUploads] = useState<PendingUpload[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const remainingSlots = Math.max(0, MAX_PRODUCT_IMAGES - images.length);

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setErrorMsg(null);

    if (!canUploadCloud) {
      setErrorMsg(
        'ছবি আপলোড করতে অনুগ্রহ করে লগইন করুন এবং আপনার ইমেইল যাচাই সম্পন্ন করুন।'
      );
      return;
    }

    const files = Array.from(fileList);
    if (files.length > remainingSlots) {
      setErrorMsg(`সর্বোচ্চ ${MAX_PRODUCT_IMAGES}টি ছবি যুক্ত করা যাবে। আর ${remainingSlots}টি ছবি যোগ করা যাবে।`);
      return;
    }

    for (const file of files) {
      const validationErr = validateProductImageFile(file);
      if (validationErr) {
        setErrorMsg(validationErr);
        continue;
      }

      const uploadId = `upl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const previewUrl = URL.createObjectURL(file);
      setUploads((prev) => [
        ...prev,
        { id: uploadId, previewUrl, fileName: file.name, progress: 0 },
      ]);

      try {
        const downloadUrl = await uploadProductImage(tenantId, productId, file, (pct) => {
          setUploads((prev) =>
            prev.map((u) => (u.id === uploadId ? { ...u, progress: pct } : u))
          );
        });
        const nextList = [...latestImagesRef.current, downloadUrl].slice(0, MAX_PRODUCT_IMAGES);
        latestImagesRef.current = nextList;
        onChange(nextList);
        setUploads((prev) => prev.filter((u) => u.id !== uploadId));
        URL.revokeObjectURL(previewUrl);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'ছবি আপলোড ব্যর্থ হয়েছে। আবার চেষ্টা করুন।';
        setUploads((prev) =>
          prev.map((u) => (u.id === uploadId ? { ...u, error: message, progress: 0 } : u))
        );
        setErrorMsg(message);
      }
    }

    if (inputRef.current) {
      inputRef.current.value = '';
    }
  };

  const handleRemoveImage = async (urlToRemove: string) => {
    const next = images.filter((url) => url !== urlToRemove);
    onChange(next);
    if (canUploadCloud) {
      await deleteProductImageByUrl(urlToRemove, tenantId);
    }
  };

  const dismissFailedUpload = (uploadId: string, previewUrl: string) => {
    URL.revokeObjectURL(previewUrl);
    setUploads((prev) => prev.filter((u) => u.id !== uploadId));
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <label className="block text-xs font-semibold text-gray-700">
          পণ্যের ছবি ({images.length}/{MAX_PRODUCT_IMAGES})
        </label>
        <span className="text-[11px] text-gray-500">JPEG, PNG, WebP · সর্বোচ্চ ৫ MB</span>
      </div>

      {/* Existing & In-Progress Image Grid */}
      {(images.length > 0 || uploads.length > 0) && (
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
          {images.map((url, idx) => (
            <div
              key={`${url}_${idx}`}
              className="relative group aspect-square rounded-xl overflow-hidden border border-gray-200 bg-gray-50"
            >
              <img
                src={url}
                alt={`পণ্যের ছবি ${idx + 1}`}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <button
                type="button"
                onClick={() => void handleRemoveImage(url)}
                aria-label="ছবি মুছুন"
                className="absolute top-1.5 right-1.5 w-7 h-7 rounded-lg bg-black/65 hover:bg-rose-600 text-white flex items-center justify-center transition-colors"
              >
                <Trash2 size={13} />
              </button>
              {idx === 0 && (
                <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/60 text-white text-[10px] font-medium">
                  প্রধান
                </span>
              )}
            </div>
          ))}

          {uploads.map((u) => (
            <div
              key={u.id}
              className="relative aspect-square rounded-xl overflow-hidden border border-orange-200 bg-orange-50/40"
            >
              <img
                src={u.previewUrl}
                alt={u.fileName}
                className="w-full h-full object-cover opacity-55"
              />
              <div className="absolute inset-0 flex flex-col items-center justify-center p-2 bg-black/35 text-white text-center">
                {u.error ? (
                  <>
                    <AlertCircle size={18} className="text-rose-300 mb-1" />
                    <button
                      type="button"
                      onClick={() => dismissFailedUpload(u.id, u.previewUrl)}
                      className="text-[10px] font-semibold underline"
                    >
                      সরান
                    </button>
                  </>
                ) : (
                  <>
                    <Loader2 size={18} className="animate-spin mb-1" />
                    <span className="text-[11px] font-bold tabular-nums">{u.progress}%</span>
                    <div className="w-full h-1 bg-white/30 rounded-full mt-1 overflow-hidden">
                      <div
                        className="h-full bg-[#D9571A] transition-all"
                        style={{ width: `${u.progress}%` }}
                      />
                    </div>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Upload Drop Area */}
      {remainingSlots > 0 && (
        <div>
          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            className="hidden"
            onChange={(e) => void handleFilesSelected(e.target.files)}
          />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="w-full py-4 px-4 rounded-xl border-2 border-dashed border-gray-200 hover:border-[#D9571A]/60 hover:bg-[#FFF5EE]/40 transition-colors flex flex-col items-center justify-center gap-1.5 text-center"
          >
            {images.length === 0 ? (
              <UploadCloud size={22} className="text-[#D9571A]" />
            ) : (
              <ImagePlus size={20} className="text-[#D9571A]" />
            )}
            <span className="text-xs font-semibold text-gray-800">
              ছবি নির্বাচন করুন (একাধিক ছবি আপলোড করা যাবে)
            </span>
            <span className="text-[11px] text-gray-500">
              Firebase Storage-এ নিরাপদে সংরক্ষিত হবে — Base64 নয়
            </span>
          </button>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-start gap-2"
        >
          <AlertCircle size={14} className="shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}
    </div>
  );
}
