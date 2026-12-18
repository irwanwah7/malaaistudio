import { apiFetch, firebaseApp } from './firebaseClient';

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_PICK_BYTES = 15 * 1024 * 1024; // 15 MB foto mentah kamera HP sebelum dikompres
const MAX_UPLOAD_BYTES = 1024 * 1024 - 1; // Ketat di bawah 1 MB (< 1.048.576 byte)

export function validateImageFile(file: File): void {
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    throw new Error('Format foto wajib JPG, PNG, atau WebP.');
  }
  if (file.size > MAX_PICK_BYTES) {
    throw new Error('Ukuran file foto mentah maksimal 15 MB.');
  }
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mime, quality);
  });
}

async function renderScaledCanvasBlob(
  img: HTMLImageElement,
  maxDim: number,
  mime: string,
  quality: number
): Promise<Blob | null> {
  let { width, height } = img;
  if (width > maxDim || height > maxDim) {
    const scale = Math.min(maxDim / width, maxDim / height);
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, width, height);
  return canvasToBlob(canvas, mime, quality);
}

export async function compressImageForUpload(file: File, isLogo = false): Promise<File> {
  validateImageFile(file);
  const targetMaxBytes = isLogo ? 180 * 1024 : 260 * 1024;
  const initialMaxDim = isLogo ? 512 : 1200;

  if (file.size <= targetMaxBytes && !isLogo) {
    return file;
  }

  return new Promise((resolve, reject) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);

    img.onload = async () => {
      URL.revokeObjectURL(objectUrl);
      try {
        const dimSteps = isLogo
          ? [initialMaxDim, 384, 256]
          : [initialMaxDim, 960, 768, 600];
        const qualitySteps = isLogo ? [0.84, 0.72, 0.6, 0.48] : [0.76, 0.66, 0.56, 0.45, 0.35];

        let bestBlob: Blob | null = null;

        for (const maxDim of dimSteps) {
          for (const q of qualitySteps) {
            let blob = await renderScaledCanvasBlob(img, maxDim, 'image/webp', q);
            if (!blob || blob.type !== 'image/webp') {
              blob = await renderScaledCanvasBlob(img, maxDim, 'image/jpeg', Math.min(0.9, q + 0.04));
            }
            if (!blob) continue;

            if (!bestBlob || blob.size < bestBlob.size) {
              bestBlob = blob;
            }

            if (blob.size <= targetMaxBytes) {
              const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
              resolve(new File([blob], `photo.${ext}`, { type: blob.type }));
              return;
            }
          }
        }

        if (bestBlob && bestBlob.size <= MAX_UPLOAD_BYTES) {
          if (bestBlob.size >= file.size && file.size <= MAX_UPLOAD_BYTES) {
            resolve(file);
            return;
          }
          const ext = bestBlob.type === 'image/webp' ? 'webp' : 'jpg';
          resolve(new File([bestBlob], `photo.${ext}`, { type: bestBlob.type }));
          return;
        }

        if (file.size <= MAX_UPLOAD_BYTES) {
          resolve(file);
          return;
        }

        reject(new Error('Gagal mengompres foto hingga di bawah 1 MB. Pilih foto lain yang lebih kecil.'));
      } catch (err) {
        reject(err instanceof Error ? err : new Error('Gagal memproses gambar.'));
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('File gambar tidak dapat dibaca.'));
    };

    img.src = objectUrl;
  });
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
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
  isLogo = false,
  fileLabel?: string | null
): Promise<{ url: string; path: string }> {
  const finalFile = await compressImageForUpload(file, isLogo);
  if (!ALLOWED_IMAGE_TYPES.has(finalFile.type)) {
    throw new Error('Format foto wajib JPG, PNG, atau WebP.');
  }
  if (finalFile.size > MAX_UPLOAD_BYTES) {
    throw new Error('Ukuran foto setelah kompresi masih di atas 1 MB. Pilih foto yang lebih kecil.');
  }

  const cleanLabel = typeof fileLabel === 'string' ? fileLabel.trim().slice(0, 160) : '';
  const dataBase64 = arrayBufferToBase64(await finalFile.arrayBuffer());
  const res = await apiFetch<{ id: string; url: string; path: string }>('/api/media', {
    method: 'POST',
    timeoutMs: 75_000,
    body: JSON.stringify({
      folder,
      recordId,
      mimeType: finalFile.type,
      dataBase64,
      ...(cleanLabel ? { fileLabel: cleanLabel } : {}),
    }),
  });

  return { url: res.url, path: res.path };
}

export async function deleteStoragePhoto(storagePath?: string | null): Promise<void> {
  if (!storagePath) return;
  try {
    if (storagePath.startsWith('media_db:')) {
      const id = storagePath.slice('media_db:'.length);
      if (id) {
        await apiFetch(`/api/media/${encodeURIComponent(id)}`, { method: 'DELETE' });
      }
      return;
    }
    const { deleteObject, getStorage, ref } = await import('firebase/storage');
    await deleteObject(ref(getStorage(firebaseApp), storagePath));
  } catch {
    // Abaikan jika file sudah tidak ada
  }
}
