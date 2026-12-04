import { ref, uploadBytes, getDownloadURL, deleteObject } from 'firebase/storage';
import { storage } from './firebaseClient';

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_PHOTO_BYTES = 2 * 1024 * 1024; // 2 MB

export function validateImageFile(file: File): void {
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    throw new Error('Format foto wajib JPG, PNG, atau WebP.');
  }
  if (file.size > MAX_PHOTO_BYTES) {
    throw new Error('Ukuran foto maksimal 2 MB.');
  }
}

export async function compressLogoIfNeeded(file: File): Promise<File> {
  validateImageFile(file);
  if (file.size <= 350 * 1024) return file;

  return new Promise((resolve) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      const maxDim = 512;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const scale = Math.min(maxDim / width, maxDim / height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(file);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            resolve(file);
            return;
          }
          resolve(new File([blob], 'logo.webp', { type: 'image/webp' }));
        },
        'image/webp',
        0.85
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(file);
    };
    img.src = objectUrl;
  });
}

export async function uploadValidatedPhoto(
  folder:
    | 'pelanggan'
    | 'perbaikan'
    | 'inventaris_perangkat'
    | 'komentar'
    | 'pesan'
    | 'pengumuman'
    | 'branding',
  recordId: string,
  file: File,
  isLogo = false
): Promise<{ url: string; path: string }> {
  const finalFile = isLogo ? await compressLogoIfNeeded(file) : file;
  validateImageFile(finalFile);

  const ext =
    finalFile.type === 'image/png'
      ? 'png'
      : finalFile.type === 'image/webp'
      ? 'webp'
      : 'jpg';
  const safeName = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const storagePath =
    folder === 'branding' ? `branding/${safeName}` : `${folder}/${recordId}/${safeName}`;

  const fileRef = ref(storage, storagePath);
  await uploadBytes(fileRef, finalFile, {
    contentType: finalFile.type,
    customMetadata: { uploadedByApp: 'malahotspot' },
  });
  const url = await getDownloadURL(fileRef);
  return { url, path: storagePath };
}

export async function deleteStoragePhoto(storagePath?: string | null): Promise<void> {
  if (!storagePath) return;
  try {
    await deleteObject(ref(storage, storagePath));
  } catch {
    // Abaikan jika file sudah tidak ada
  }
}
