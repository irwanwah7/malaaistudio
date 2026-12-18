import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const firebaseApp = getApps().length ? getApp() : initializeApp(firebaseConfig);

export const auth = getAuth(firebaseApp);
auth.languageCode = 'id';

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export interface ApiFetchOptions extends RequestInit {
  timeoutMs?: number;
}

export async function apiFetch<T = unknown>(
  url: string,
  options: ApiFetchOptions = {}
): Promise<T> {
  const user = auth.currentUser;
  if (!user) {
    throw new ApiError(401, 'Sesi otentikasi tidak ditemukan. Silakan login kembali.');
  }
  const idToken = await user.getIdToken();

  const { timeoutMs = 30_000, signal: externalSignal, ...fetchOptions } = options;
  const headers = new Headers(fetchOptions.headers || {});
  headers.set('Authorization', `Bearer ${idToken}`);
  if (fetchOptions.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  let resp: globalThis.Response;
  try {
    resp = await fetch(url, {
      ...fetchOptions,
      headers,
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut) {
      throw new ApiError(408, 'Waktu tunggu koneksi ke server habis. Periksa jaringan Anda lalu coba lagi.');
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError(499, 'Permintaan dibatalkan.');
    }
    throw new ApiError(0, 'Gagal terhubung ke server. Periksa koneksi internet Anda.');
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }

  const text = await resp.text();
  let parsed: Record<string, unknown> | null = null;
  if (text) {
    try {
      const rawParsed = JSON.parse(text);
      if (rawParsed && typeof rawParsed === 'object' && !Array.isArray(rawParsed)) {
        parsed = rawParsed as Record<string, unknown>;
      }
    } catch {
      parsed = null;
    }
  }

  if (!resp.ok) {
    const errMsg =
      parsed && typeof parsed.error === 'string' && parsed.error
        ? parsed.error
        : `Permintaan gagal (${resp.status}).`;
    const errCode = parsed && typeof parsed.code === 'string' ? parsed.code : undefined;
    throw new ApiError(resp.status, errMsg, errCode);
  }

  if (text && parsed === null) {
    throw new ApiError(502, 'Respon server tidak valid. Silakan coba beberapa saat lagi.');
  }

  return (parsed ?? {}) as T;
}

export function toFriendlyIndonesianError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('auth/invalid-credential') || raw.includes('auth/wrong-password') || raw.includes('auth/user-not-found')) {
    return 'Nama/email atau kata sandi salah.';
  }
  if (raw.includes('auth/too-many-requests')) {
    return 'Terlalu banyak percobaan login. Silakan tunggu beberapa saat lalu coba lagi.';
  }
  if (raw.includes('auth/email-already-in-use')) {
    return 'Email sudah terdaftar di Firebase Authentication.';
  }
  if (raw.includes('auth/weak-password')) {
    return 'Kata sandi terlalu lemah (minimal 6 karakter).';
  }
  if (raw.includes('auth/operation-not-allowed')) {
    return 'Metode login Email/Password belum diaktifkan di Firebase Console (Authentication -> Sign-in method).';
  }
  if (raw.includes('auth/invalid-email')) {
    return 'Format email tidak valid.';
  }
  if (
    raw.includes('auth/network-request-failed') ||
    raw === 'Failed to fetch' ||
    raw.includes('NetworkError') ||
    raw === 'Load failed'
  ) {
    return 'Koneksi ke server gagal. Periksa jaringan internet Anda.';
  }
  if (raw.includes('auth/requires-recent-login')) {
    return 'Untuk keamanan, silakan masukkan kata sandi lama Anda untuk verifikasi ulang.';
  }
  if (raw.includes('storage/unauthorized')) {
    return 'Upload ditolak. Pastikan file berupa JPG/PNG/WebP maksimal 1 MB dan akun aktif.';
  }
  return raw;
}
