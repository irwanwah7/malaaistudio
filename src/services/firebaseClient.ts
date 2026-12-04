import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const storage = getStorage(app);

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

export async function apiFetch<T = unknown>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const user = auth.currentUser;
  if (!user) {
    throw new ApiError(401, 'Sesi otentikasi tidak ditemukan. Silakan login kembali.');
  }
  const idToken = await user.getIdToken();

  const headers = new Headers(options.headers || {});
  headers.set('Authorization', `Bearer ${idToken}`);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const resp = await fetch(url, {
    ...options,
    headers,
  });

  const text = await resp.text();
  let parsed: Record<string, unknown> = {};
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = {};
    }
  }

  if (!resp.ok) {
    const errMsg =
      typeof parsed.error === 'string' && parsed.error
        ? parsed.error
        : `Permintaan gagal (${resp.status}).`;
    const errCode = typeof parsed.code === 'string' ? parsed.code : undefined;
    throw new ApiError(resp.status, errMsg, errCode);
  }

  return parsed as T;
}

export function toFriendlyIndonesianError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('auth/invalid-credential') || raw.includes('auth/wrong-password') || raw.includes('auth/user-not-found')) {
    return 'Email atau kata sandi salah.';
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
  if (raw.includes('auth/network-request-failed')) {
    return 'Koneksi ke server autentikasi gagal. Periksa jaringan internet Anda.';
  }
  if (raw.includes('auth/requires-recent-login')) {
    return 'Untuk keamanan, silakan masukkan kata sandi lama Anda untuk verifikasi ulang.';
  }
  if (raw.includes('storage/unauthorized')) {
    return 'Upload ditolak. Pastikan file berupa JPG/PNG/WebP maksimal 2 MB dan akun aktif.';
  }
  return raw;
}
