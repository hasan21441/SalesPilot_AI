import {
  deleteObject,
  getDownloadURL,
  ref,
  uploadBytesResumable,
} from 'firebase/storage';
import { storage } from '../lib/firebase';

export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB per image
export const MAX_PRODUCT_IMAGES = 6;

export function validateProductImageFile(file: File): string | null {
  if (!(ALLOWED_IMAGE_TYPES as readonly string[]).includes(file.type)) {
    return 'শুধুমাত্র JPEG, PNG অথবা WebP ছবি আপলোড করা যাবে।';
  }
  if (file.size > MAX_IMAGE_SIZE_BYTES) {
    return 'ছবির আকার সর্বোচ্চ ৫ মেগাবাইট (5 MB) হতে পারবে।';
  }
  if (file.size === 0) {
    return 'ফাঁকা ফাইল আপলোড করা যাবে না।';
  }
  return null;
}

function sanitizeFileName(name: string): string {
  const base = name.toLowerCase().replace(/[^a-z0-9._-]/g, '_');
  return base.slice(0, 80) || 'product_image';
}

function safeSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120) || 'item';
}

export interface UploadProgressCallback {
  (progressPercent: number): void;
}

/**
 * Uploads a validated product image strictly under:
 * `tenants/{tenantId}/products/{productId}/{timestamp}_{fileName}`
 */
export async function uploadProductImage(
  tenantId: string,
  productId: string,
  file: File,
  onProgress?: UploadProgressCallback
): Promise<string> {
  const validationError = validateProductImageFile(file);
  if (validationError) {
    throw new Error(validationError);
  }

  const safeTenant = safeSegment(tenantId);
  const safeProduct = safeSegment(productId);
  const objectPath = `tenants/${safeTenant}/products/${safeProduct}/${Date.now()}_${sanitizeFileName(file.name)}`;
  const storageRef = ref(storage, objectPath);

  return new Promise<string>((resolve, reject) => {
    const task = uploadBytesResumable(storageRef, file, {
      contentType: file.type,
      cacheControl: 'public,max-age=31536000',
    });

    task.on(
      'state_changed',
      (snapshot) => {
        if (onProgress && snapshot.totalBytes > 0) {
          const pct = Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100);
          onProgress(pct);
        }
      },
      (err) => {
        const code = typeof err === 'object' && err !== null && 'code' in err ? String(err.code) : '';
        if (code === 'storage/unauthorized') {
          reject(
            new Error(
              'ছবি আপলোডের অনুমতি নেই। Firebase Storage rules ডিপ্লয় করা আছে এবং ইমেইল যাচাই হয়েছে কিনা নিশ্চিত করুন।'
            )
          );
        } else if (code === 'storage/canceled') {
          reject(new Error('ছবি আপলোড বাতিল করা হয়েছে।'));
        } else if (code === 'storage/retry-limit-exceeded') {
          reject(new Error('নেটওয়ার্ক সমস্যার কারণে ছবি আপলোড হয়নি। আবার চেষ্টা করুন।'));
        } else {
          reject(new Error('ছবি আপলোড করা যায়নি। Firebase Storage চালু আছে কিনা যাচাই করুন।'));
        }
      },
      async () => {
        try {
          const url = await getDownloadURL(task.snapshot.ref);
          resolve(url);
        } catch {
          reject(new Error('আপলোড করা ছবির URL পাওয়া যায়নি।'));
        }
      }
    );
  });
}

/**
 * Deletes an uploaded product image from Firebase Storage if it belongs to
 * the authenticated tenant's bucket path. Ignores external URLs safely.
 */
export async function deleteProductImageByUrl(url: string, tenantId: string): Promise<void> {
  if (!url || !url.includes('firebasestorage.googleapis.com')) return;
  if (!url.includes(`tenants%2F${encodeURIComponent(safeSegment(tenantId))}%2Fproducts%2F`)) {
    return;
  }
  try {
    const objectRef = ref(storage, url);
    await deleteObject(objectRef);
  } catch {
    // Do not block product update if remote file was already removed
  }
}
