import type { SesiAbsen, Timestamp } from '../types/malahotspot';

const WITA_OFFSET_MS = 8 * 60 * 60 * 1000;

export function getWitaDateObj(date = new Date()): Date {
  return new Date(date.getTime() + WITA_OFFSET_MS);
}

export function getTodayWita(): string {
  const d = getWitaDateObj();
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getCurrentMonthWita(): string {
  return getTodayWita().slice(0, 7);
}

export function getCurrentTimeWita(): string {
  const d = getWitaDateObj();
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function resolveSesiWita(jamHHMM: string, jamBatasSiang = '12:00'): SesiAbsen {
  return jamHHMM <= jamBatasSiang ? 'Pagi' : 'Siang';
}

export function timestampToDate(ts: Timestamp | Date | undefined): Date | null {
  if (!ts) return null;
  if (ts instanceof Date) return Number.isNaN(ts.getTime()) ? null : ts;
  if (typeof ts === 'string' || typeof ts === 'number') {
    const parsed = new Date(ts);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

export function timestampToMillis(ts: Timestamp | Date | undefined): number {
  const d = timestampToDate(ts);
  return d ? d.getTime() : 0;
}

export function formatWitaDate(ts: Timestamp | Date | null | undefined): string {
  const d = timestampToDate(ts);
  if (!d) return '-';
  const w = getWitaDateObj(d);
  const y = w.getUTCFullYear();
  const m = String(w.getUTCMonth() + 1).padStart(2, '0');
  const day = String(w.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatWitaDateTime(ts: Timestamp | Date | null | undefined): string {
  const d = timestampToDate(ts);
  if (!d) return '-';
  const w = getWitaDateObj(d);
  const y = w.getUTCFullYear();
  const m = String(w.getUTCMonth() + 1).padStart(2, '0');
  const day = String(w.getUTCDate()).padStart(2, '0');
  const hh = String(w.getUTCHours()).padStart(2, '0');
  const mm = String(w.getUTCMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

export function formatWitaReadable(ts: Timestamp | Date | null | undefined): string {
  const s = formatWitaDateTime(ts);
  return s === '-' ? '-' : `${s} WITA`;
}

export function getRemainingEditSeconds(
  createdAt: Timestamp | Date | null | undefined,
  windowMinutes = 10
): number {
  const d = timestampToDate(createdAt);
  if (!d) return 0;
  const elapsedMs = Date.now() - d.getTime();
  const remainMs = windowMinutes * 60 * 1000 - elapsedMs;
  return remainMs > 0 ? Math.ceil(remainMs / 1000) : 0;
}

export function isWithinEditWindow(
  createdAt: Timestamp | Date | null | undefined,
  windowMinutes = 10
): boolean {
  return getRemainingEditSeconds(createdAt, windowMinutes) > 0;
}

export function formatCountdownMmSs(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export function getDaysInMonth(yyyyMm: string): string[] {
  const [yStr, mStr] = yyyyMm.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  if (!year || !month) return [];
  const totalDays = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const result: string[] = [];
  for (let day = 1; day <= totalDays; day++) {
    result.push(`${yyyyMm}-${String(day).padStart(2, '0')}`);
  }
  return result;
}

export function calculateOvertimeHours(jamMulai: string, jamSelesai: string): number {
  const [h1, m1] = jamMulai.split(':').map(Number);
  const [h2, m2] = jamSelesai.split(':').map(Number);
  if ([h1, m1, h2, m2].some((n) => Number.isNaN(n))) return 0;
  let startMin = h1 * 60 + m1;
  let endMin = h2 * 60 + m2;
  if (endMin <= startMin) {
    endMin += 24 * 60; // lintas tengah malam
  }
  return Math.round(((endMin - startMin) / 60) * 100) / 100;
}
