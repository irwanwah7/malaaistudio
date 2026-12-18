import type { Response } from 'express';
import type { AuthRequest } from '../../middleware/auth.ts';
import {
  DomainError,
  type LowStockAlertItem,
  type OldDeviceUpdateInput,
} from '../helpers.ts';
import { dispatchWebPushSafe } from '../webPush.ts';

export const BOOTSTRAP_ADMIN_UID = 'wcXM5jCdu9SHG4RDxzXVfiibWO63';
export const BOOTSTRAP_ADMIN_EMAIL = 'irwanwah7@gmail.com';
export const TEN_MINUTES_MS = 10 * 60 * 1000;
export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isBootstrapEligible(decoded?: AuthRequest['user']): boolean {
  if (!decoded) return false;
  if (decoded.uid === BOOTSTRAP_ADMIN_UID) return true;
  return (
    typeof decoded.email === 'string' &&
    decoded.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL &&
    decoded.email_verified === true
  );
}

export function isDeveloperReviewer(staff: AuthRequest['staffProfile']): boolean {
  if (!staff) return false;
  return (
    staff.role === 'admin' ||
    staff.id === BOOTSTRAP_ADMIN_UID ||
    staff.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL
  );
}

export function sendRouteError(res: Response, err: unknown, label: string): void {
  if (err instanceof DomainError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  const pgCode =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  if (pgCode === '23505') {
    res.status(409).json({ error: 'Data duplikat terdeteksi. Periksa kembali isian unik Anda.' });
    return;
  }
  console.error(`[API Error] ${label}:`, err);
  res.status(500).json({ error: 'Terjadi kesalahan pada server. Silakan coba lagi.' });
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 12_000
): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function parseOldDeviceUpdates(raw: unknown): OldDeviceUpdateInput[] {
  if (!Array.isArray(raw)) return [];
  const result: OldDeviceUpdateInput[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id =
      typeof (item as { id?: unknown }).id === 'string'
        ? (item as { id: string }).id.trim()
        : '';
    const kondisi = (item as { kondisi?: unknown }).kondisi;
    if (id && (kondisi === 'Baik' || kondisi === 'Rusak')) {
      result.push({ id, kondisi });
    }
  }
  return result;
}

export function notifyLowStockAlerts(alerts: LowStockAlertItem[]): void {
  if (!alerts.length) return;
  const dedup = new Map<string, LowStockAlertItem>();
  for (const item of alerts) {
    dedup.set(item.id, item);
  }
  for (const item of dedup.values()) {
    dispatchWebPushSafe(
      { includeAdmins: true },
      {
        title: 'Peringatan Stok Material Menipis',
        body: `${item.nama_barang}: sisa ${item.stok} ${item.satuan} (batas min: ${item.stok_minimum})`,
        targetPage: 'inventaris_non_perangkat',
        tag: `malahotspot-stok-${item.id}`,
      }
    );
  }
}
