import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { eq, and, asc, ne } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  absen_hadir,
  inventaris_non_perangkat,
  inventaris_perangkat,
  mutasi_inventaris,
  odp_tiang,
  pelanggan,
  pemasangan,
  pengaturan,
  pengaturan_rahasia,
  perbaikan,
  riwayat,
  tugas_lembur,
  usulan_aktif_lock,
  usulan_perubahan,
  type MaterialDipakaiRow,
} from '../db/schema.ts';
import type { StaffProfileRow } from '../middleware/auth.ts';

export interface ActorRef {
  id: string;
  nama: string;
}

export class DomainError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'DomainError';
    this.statusCode = statusCode;
  }
}

export class ValidationError extends DomainError {
  constructor(message: string) {
    super(400, message);
    this.name = 'ValidationError';
  }
}

export class ForbiddenError extends DomainError {
  constructor(message: string) {
    super(403, message);
    this.name = 'ForbiddenError';
  }
}

export class NotFoundError extends DomainError {
  constructor(message: string) {
    super(404, message);
    this.name = 'NotFoundError';
  }
}

export class ConflictError extends DomainError {
  constructor(message: string) {
    super(409, message);
    this.name = 'ConflictError';
  }
}

export class TooManyRequestsError extends DomainError {
  constructor(message: string) {
    super(429, message);
    this.name = 'TooManyRequestsError';
  }
}

export function rethrowDbOrDomainError(err: unknown, contextLabel: string): never {
  if (err instanceof DomainError) {
    throw err;
  }
  console.error(`[PostgreSQL Error] ${contextLabel}:`, err);
  throw new Error('Operasi database gagal. Silakan coba lagi.', { cause: err });
}

export function sanitizeSnapshot(
  obj: Record<string, unknown> | null | undefined
): Record<string, unknown> | null {
  if (!obj) return null;
  const clean: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (val === undefined) continue;
    if (key.includes('token') || key === 'password' || key.includes('secret')) continue;
    clean[key] = val;
  }
  return clean;
}

export function getWitaParts(date = new Date()) {
  const witaMs = date.getTime() + 8 * 60 * 60 * 1000;
  const wita = new Date(witaMs);
  const year = wita.getUTCFullYear();
  const month = String(wita.getUTCMonth() + 1).padStart(2, '0');
  const day = String(wita.getUTCDate()).padStart(2, '0');
  const hour = String(wita.getUTCHours()).padStart(2, '0');
  const minute = String(wita.getUTCMinutes()).padStart(2, '0');
  const second = String(wita.getUTCSeconds()).padStart(2, '0');
  return {
    tanggalWita: `${year}-${month}-${day}`,
    jamWita: `${hour}:${minute}`,
    waktuLengkapWita: `${year}-${month}-${day} ${hour}:${minute}:${second}`,
  };
}

export function calculateOvertimeHoursServer(jamMulai: string, jamSelesai: string): number {
  const [h1, m1] = jamMulai.split(':').map(Number);
  const [h2, m2] = jamSelesai.split(':').map(Number);
  if ([h1, m1, h2, m2].some((n) => Number.isNaN(n))) return 0;
  const startMin = h1 * 60 + m1;
  let endMin = h2 * 60 + m2;
  if (endMin <= startMin) {
    endMin += 24 * 60;
  }
  return Math.round(((endMin - startMin) / 60) * 100) / 100;
}

export type DbExecutor = Pick<
  typeof db,
  'select' | 'insert' | 'update' | 'delete'
>;

export async function catatRiwayatTx(
  executor: DbExecutor,
  input: {
    aktor_id: string;
    aktor_nama: string;
    aksi:
      | 'tambah'
      | 'ubah'
      | 'arsip'
      | 'pulihkan'
      | 'setujui'
      | 'tolak'
      | 'tarik'
      | 'mutasi'
      | 'hapus'
      | 'ambil_tugas'
      | 'absen';
    modul: string;
    record_id: string;
    nilai_lama?: Record<string, unknown> | null;
    nilai_baru?: Record<string, unknown> | null;
    catatan?: string | null;
  }
): Promise<void> {
  await executor.insert(riwayat).values({
    id: crypto.randomUUID(),
    waktu: new Date(),
    aktor_id: input.aktor_id,
    aktor_nama: input.aktor_nama,
    aksi: input.aksi,
    modul: input.modul,
    record_id: input.record_id,
    nilai_lama: sanitizeSnapshot(input.nilai_lama),
    nilai_baru: sanitizeSnapshot(input.nilai_baru),
    catatan: input.catatan ?? null,
  });
}

export interface ParsedAppSettings {
  interval_qr: number;
  jam_tutup_absen: string;
  jam_batas_siang: string;
  interval_sinkron_sheets: number;
  app_nama: string;
  app_logo_url: string;
  sheets_last_sync: {
    status: 'success' | 'skipped' | 'error';
    at: string;
    lastRunAtMs?: number;
    mode?: 'auto' | 'manual';
    message?: string;
    totalRows?: number;
  } | null;
  riwayat_auto_cleanup_enabled: boolean;
  riwayat_retention_days: number;
  riwayat_cleanup_interval_hours: number;
  riwayat_last_cleanup: {
    status: 'success' | 'error';
    at: string;
    lastRunAtMs?: number;
    deletedCount: number;
    retentionDays: number;
    mode?: 'auto' | 'manual';
    message?: string;
  } | null;
}

function isPrivateIp(ip: string): boolean {
  const cleanIp = ip.trim().toLowerCase();
  if (cleanIp.startsWith('::ffff:')) {
    const mappedV4 = cleanIp.slice(7);
    if (net.isIPv4(mappedV4)) {
      return isPrivateIp(mappedV4);
    }
  }
  if (net.isIPv4(cleanIp)) {
    const parts = cleanIp.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    if (parts[0] >= 224) return true;
    return false;
  }
  if (net.isIPv6(cleanIp)) {
    return (
      cleanIp === '::' ||
      cleanIp === '::1' ||
      cleanIp.startsWith('fc') ||
      cleanIp.startsWith('fd') ||
      cleanIp.startsWith('fe80')
    );
  }
  return true;
}

export async function validateExternalHttpsUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new DomainError(400, 'Format URL webhook tidak valid.');
  }
  if (parsed.protocol !== 'https:') {
    throw new DomainError(400, 'URL webhook wajib menggunakan protokol HTTPS.');
  }
  if (parsed.username || parsed.password) {
    throw new DomainError(400, 'URL webhook tidak boleh menyertakan kredensial.');
  }
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (
    !host ||
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new DomainError(400, 'Host tujuan webhook tidak diizinkan.');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new DomainError(400, 'Alamat IP tujuan webhook tidak diizinkan.');
    }
  } else {
    try {
      const resolved = await dns.lookup(host, { all: true });
      if (resolved.length === 0) {
        throw new DomainError(400, 'Host webhook tidak dapat diresolusi.');
      }
      for (const addr of resolved) {
        if (isPrivateIp(addr.address)) {
          throw new DomainError(400, 'Host webhook mengarah ke jaringan privat.');
        }
      }
    } catch (err) {
      if (err instanceof DomainError) throw err;
      throw new DomainError(400, 'Gagal memverifikasi domain webhook.');
    }
  }
  return parsed;
}

export function validateSafeMediaOrHttpsUrl(raw: unknown, fieldLabel = 'URL lampiran'): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/api/media/')) {
    return trimmed.slice(0, 512);
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new DomainError(400, `${fieldLabel} tidak valid.`);
  }
  if (parsed.protocol !== 'https:') {
    throw new DomainError(400, `${fieldLabel} wajib diawali https:// atau berasal dari unggahan aplikasi.`);
  }
  return trimmed.slice(0, 1024);
}

export async function getAppSettingsFromDb(executor: DbExecutor = db): Promise<ParsedAppSettings> {
  const rows = await executor.select().from(pengaturan);
  const map = new Map(rows.map((r) => [r.kunci, r.nilai]));
  let sheetsSync: ParsedAppSettings['sheets_last_sync'] = null;
  const rawSync = map.get('sheets_sync_status');
  if (rawSync) {
    try {
      sheetsSync = JSON.parse(rawSync);
    } catch {
      sheetsSync = null;
    }
  }
  let riwayatCleanup: ParsedAppSettings['riwayat_last_cleanup'] = null;
  const rawRiwayatCleanup = map.get('riwayat_cleanup_status');
  if (rawRiwayatCleanup) {
    try {
      riwayatCleanup = JSON.parse(rawRiwayatCleanup);
    } catch {
      riwayatCleanup = null;
    }
  }
  const intervalQr = Number(map.get('interval_qr'));
  const intervalSheets = Number(map.get('interval_sinkron_sheets'));
  const retentionDays = Number(map.get('riwayat_retention_days'));
  const cleanupHours = Number(map.get('riwayat_cleanup_interval_hours'));
  return {
    interval_qr: Number.isFinite(intervalQr) && intervalQr >= 10 ? intervalQr : 30,
    jam_tutup_absen: map.get('jam_tutup_absen') || '23:59',
    jam_batas_siang: map.get('jam_batas_siang') || '12:00',
    interval_sinkron_sheets:
      Number.isFinite(intervalSheets) && intervalSheets >= 1 ? intervalSheets : 15,
    app_nama: map.get('app_nama') || 'Malahotspot',
    app_logo_url: map.get('app_logo_url') || '',
    sheets_last_sync: sheetsSync,
    riwayat_auto_cleanup_enabled: map.get('riwayat_auto_cleanup_enabled') === 'true',
    riwayat_retention_days:
      Number.isFinite(retentionDays) && retentionDays >= 7
        ? Math.min(3650, Math.round(retentionDays))
        : 90,
    riwayat_cleanup_interval_hours:
      Number.isFinite(cleanupHours) && cleanupHours >= 1
        ? Math.min(720, Math.round(cleanupHours))
        : 24,
    riwayat_last_cleanup: riwayatCleanup,
  };
}

export async function getSecretFromDb(
  kunci: 'qr' | 'sheets' | 'vapid',
  executor: DbExecutor = db
): Promise<Record<string, unknown>> {
  const rows = await executor
    .select()
    .from(pengaturan_rahasia)
    .where(eq(pengaturan_rahasia.kunci, kunci))
    .limit(1);
  return rows[0]?.data ?? {};
}

export async function autoCatatAbsenDariTugasTx(
  tx: DbExecutor,
  actor: Pick<StaffProfileRow, 'id' | 'nama'>,
  settings: Pick<ParsedAppSettings, 'jam_tutup_absen' | 'jam_batas_siang'>
): Promise<{ created: boolean; message?: string }> {
  const wita = getWitaParts();
  const jamTutup = settings.jam_tutup_absen || '23:59';
  const jamBatasSiang = settings.jam_batas_siang || '12:00';

  if (wita.jamWita > jamTutup) {
    return {
      created: false,
      message: `Jam tutup absen (${jamTutup} WITA) sudah lewat; absen otomatis tidak dicatat.`,
    };
  }

  const sesi = wita.jamWita <= jamBatasSiang ? 'Pagi' : 'Siang';
  const absenId = `${actor.id}_${wita.tanggalWita}_${sesi}`;

  const existing = await tx
    .select({ id: absen_hadir.id })
    .from(absen_hadir)
    .where(eq(absen_hadir.id, absenId))
    .limit(1);

  if (existing.length > 0) {
    return { created: false };
  }

  const now = new Date();
  await tx.insert(absen_hadir).values({
    id: absenId,
    teknisi_id: actor.id,
    teknisi_nama: actor.nama,
    tanggal: wita.tanggalWita,
    sesi,
    jam_masuk: wita.jamWita,
    keterangan: 'Hadir',
    alasan: null,
    metode: 'Tugas',
    dicatat_oleh_id: actor.id,
    dicatat_oleh_nama: actor.nama,
    diarsipkan: false,
    diarsipkan_oleh: null,
    diarsipkan_pada: null,
    created_at: now,
    updated_at: now,
  });

  await catatRiwayatTx(tx, {
    aktor_id: actor.id,
    aktor_nama: actor.nama,
    aksi: 'absen',
    modul: 'absen_hadir',
    record_id: absenId,
    nilai_lama: null,
    nilai_baru: {
      tanggal: wita.tanggalWita,
      sesi,
      jam_masuk: wita.jamWita,
      metode: 'Tugas',
    },
    catatan: 'Absen Hadir otomatis dari pembaruan status tugas',
  });

  return { created: true };
}

export const AUTO_LEMBUR_CUTOFF_WITA = '17:30';

export interface AutoLemburResult {
  created: boolean;
  id?: string;
  tanggal?: string;
  jam_mulai?: string;
  jam_selesai?: string;
  durasi_jam?: number;
  keterangan?: string;
}

export async function autoCatatLemburDariTugasTx(
  tx: DbExecutor,
  params: {
    actor: Pick<StaffProfileRow, 'id' | 'nama'>;
    modul: 'layanan_gangguan' | 'perbaikan' | 'pemasangan';
    recordId: string;
    linkedGangguanId?: string | null;
    pelangganNama: string;
    now?: Date;
  }
): Promise<AutoLemburResult> {
  const now = params.now ?? new Date();
  const wita = getWitaParts(now);

  if (wita.jamWita <= AUTO_LEMBUR_CUTOFF_WITA) {
    return { created: false };
  }

  const dedupKey =
    params.modul === 'perbaikan' && params.linkedGangguanId
      ? `gangguan_${params.linkedGangguanId}`
      : `${params.modul}_${params.recordId}`;
  const lemburId = `auto_lembur_${params.actor.id}_${dedupKey}`;

  const existingSameTask = await tx
    .select({ id: tugas_lembur.id })
    .from(tugas_lembur)
    .where(eq(tugas_lembur.id, lemburId))
    .limit(1);

  if (existingSameTask.length > 0) {
    return { created: false };
  }

  const todayEntries = await tx
    .select({
      id: tugas_lembur.id,
      jam_selesai: tugas_lembur.jam_selesai,
      status: tugas_lembur.status,
      diarsipkan: tugas_lembur.diarsipkan,
    })
    .from(tugas_lembur)
    .where(and(eq(tugas_lembur.teknisi_id, params.actor.id), eq(tugas_lembur.tanggal, wita.tanggalWita)));

  let jamMulai = AUTO_LEMBUR_CUTOFF_WITA;
  for (const row of todayEntries) {
    if (row.diarsipkan || row.status === 'Ditolak') continue;
    if (!row.id.startsWith('auto_lembur_')) continue;
    if (row.jam_selesai >= wita.jamWita) {
      return { created: false };
    }
    if (row.jam_selesai > jamMulai) {
      jamMulai = row.jam_selesai;
    }
  }

  const durasiJam = calculateOvertimeHoursServer(jamMulai, wita.jamWita);
  if (durasiJam <= 0) {
    return { created: false };
  }

  const modulLabel =
    params.modul === 'layanan_gangguan'
      ? 'Gangguan'
      : params.modul === 'perbaikan'
        ? 'Perbaikan'
        : 'Pemasangan';
  const cleanCust = params.pelangganNama.trim() || 'Pelanggan';
  const keterangan = `Otomatis: Selesai ${modulLabel} (${cleanCust})`;

  await tx.insert(tugas_lembur).values({
    id: lemburId,
    teknisi_id: params.actor.id,
    teknisi_nama: params.actor.nama,
    tanggal: wita.tanggalWita,
    jam_mulai: jamMulai,
    jam_selesai: wita.jamWita,
    durasi_jam: durasiJam,
    keterangan,
    status: 'Menunggu',
    disetujui_oleh_id: null,
    diarsipkan: false,
    diarsipkan_oleh: null,
    diarsipkan_pada: null,
    created_at: now,
    updated_at: now,
  });

  await catatRiwayatTx(tx, {
    aktor_id: params.actor.id,
    aktor_nama: params.actor.nama,
    aksi: 'tambah',
    modul: 'tugas_lembur',
    record_id: lemburId,
    nilai_baru: {
      teknisi_nama: params.actor.nama,
      tanggal: wita.tanggalWita,
      jam_mulai: jamMulai,
      jam_selesai: wita.jamWita,
      durasi_jam: durasiJam,
      status: 'Menunggu',
      keterangan,
    },
    catatan: `Lembur otomatis karena tugas ${modulLabel} selesai di atas 17:30 WITA`,
  });

  return {
    created: true,
    id: lemburId,
    tanggal: wita.tanggalWita,
    jam_mulai: jamMulai,
    jam_selesai: wita.jamWita,
    durasi_jam: durasiJam,
    keterangan,
  };
}

export function agregasiMaterial(items: MaterialDipakaiRow[]): MaterialDipakaiRow[] {
  const map = new Map<string, MaterialDipakaiRow>();
  for (const item of items) {
    if (!item?.barang_id || !Number.isFinite(Number(item.jumlah)) || Number(item.jumlah) <= 0) {
      continue;
    }
    const jumlah = Number(item.jumlah);
    const existing = map.get(item.barang_id);
    if (existing) {
      existing.jumlah = Math.round((existing.jumlah + jumlah) * 1000) / 1000;
    } else {
      map.set(item.barang_id, {
        barang_id: item.barang_id,
        nama_barang: String(item.nama_barang || ''),
        satuan: String(item.satuan || ''),
        jumlah,
      });
    }
  }
  return Array.from(map.values());
}

export type JenisMutasi = 'Pengadaan' | 'Pemakaian' | 'Penyesuaian';
export type ArahPenyesuaian = 'Tambah' | 'Kurang';

export interface LowStockAlertItem {
  id: string;
  nama_barang: string;
  satuan: string;
  stok: number;
  stok_minimum: number;
}

export interface OldDeviceUpdateInput {
  id: string;
  kondisi: 'Baik' | 'Rusak';
}

export interface SimulasiMutasiRow {
  id: string;
  tanggal: string;
  createdAtMs: number;
  jenis: JenisMutasi;
  jumlah: number;
  arah_penyesuaian?: ArahPenyesuaian | null;
  diarsipkan: boolean;
}

export function hitungDeltaMutasi(
  jenis: JenisMutasi,
  jumlah: number,
  arah?: ArahPenyesuaian | null
): number {
  if (jenis === 'Pengadaan') return jumlah;
  if (jenis === 'Pemakaian') return -jumlah;
  return arah === 'Kurang' ? -jumlah : jumlah;
}

export function simulasikanUrutanKronologis(
  rows: SimulasiMutasiRow[],
  namaBarang: string
): {
  finalStok: number;
  computed: Map<string, { stok_sebelum: number; stok_sesudah: number }>;
} {
  const active = rows
    .filter((r) => !r.diarsipkan)
    .sort((a, b) => {
      if (a.tanggal !== b.tanggal) return a.tanggal < b.tanggal ? -1 : 1;
      if (a.createdAtMs !== b.createdAtMs) return a.createdAtMs - b.createdAtMs;
      return a.id < b.id ? -1 : 1;
    });

  let running = 0;
  const computed = new Map<string, { stok_sebelum: number; stok_sesudah: number }>();

  for (const row of active) {
    const before = running;
    const delta = hitungDeltaMutasi(row.jenis, row.jumlah, row.arah_penyesuaian);
    const after = Math.round((before + delta) * 1000) / 1000;
    if (after < 0) {
      throw new DomainError(
        400,
        `Stok "${namaBarang}" akan menjadi negatif (${after}) pada tanggal ${row.tanggal} (${row.jenis} ${row.jumlah}). Periksa urutan tanggal atau pengadaan sebelum melanjutkan.`
      );
    }
    computed.set(row.id, { stok_sebelum: before, stok_sesudah: after });
    running = after;
  }

  return { finalStok: running, computed };
}

export async function buatMutasiInventarisTx(
  tx: DbExecutor,
  input: {
    barang_id: string;
    jenis: JenisMutasi;
    jumlah: number;
    arah_penyesuaian?: ArahPenyesuaian | null;
    tanggal: string;
    referensi_modul?: 'Perbaikan' | 'Pemasangan' | '-' | null;
    referensi_id?: string | null;
    keterangan?: string | null;
  },
  actor: StaffProfileRow,
  lowStockAlerts?: LowStockAlertItem[]
): Promise<string> {
  if (!input.barang_id) {
    throw new DomainError(400, 'Pilih barang non-perangkat terlebih dahulu.');
  }
  if (!Number.isFinite(input.jumlah) || input.jumlah <= 0) {
    throw new DomainError(400, 'Jumlah mutasi harus lebih besar dari 0.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.tanggal)) {
    throw new DomainError(400, 'Format tanggal mutasi tidak valid.');
  }
  if (input.jenis === 'Penyesuaian') {
    if (actor.role !== 'admin') {
      throw new DomainError(403, 'Mutasi Penyesuaian hanya boleh dicatat oleh Admin.');
    }
    if (!input.arah_penyesuaian) {
      throw new DomainError(400, 'Arah penyesuaian (Tambah/Kurang) wajib dipilih.');
    }
    if (!input.keterangan || !input.keterangan.trim()) {
      throw new DomainError(400, 'Keterangan wajib diisi untuk mutasi Penyesuaian.');
    }
  }

  const barangRows = await tx
    .select()
    .from(inventaris_non_perangkat)
    .where(eq(inventaris_non_perangkat.id, input.barang_id))
    .limit(1);
  const barang = barangRows[0];
  if (!barang) {
    throw new DomainError(404, 'Barang non-perangkat tidak ditemukan.');
  }
  if (barang.diarsipkan) {
    throw new DomainError(
      400,
      `Barang "${barang.nama_barang}" berstatus nonaktif/arsip dan tidak dapat dimutasi.`
    );
  }

  const existingMutasi = await tx
    .select()
    .from(mutasi_inventaris)
    .where(eq(mutasi_inventaris.barang_id, input.barang_id))
    .orderBy(asc(mutasi_inventaris.tanggal), asc(mutasi_inventaris.created_at));

  const newId = crypto.randomUUID();
  const maxMs = existingMutasi.reduce(
    (max, m) => Math.max(max, m.created_at?.getTime?.() ?? 0),
    0
  );
  const now = new Date(Math.max(Date.now(), maxMs + 1));

  const simRows: SimulasiMutasiRow[] = existingMutasi.map((m) => ({
    id: m.id,
    tanggal: m.tanggal,
    createdAtMs: m.created_at?.getTime?.() ?? 0,
    jenis: m.jenis as JenisMutasi,
    jumlah: m.jumlah,
    arah_penyesuaian: (m.arah_penyesuaian as ArahPenyesuaian | null) ?? null,
    diarsipkan: m.diarsipkan,
  }));

  simRows.push({
    id: newId,
    tanggal: input.tanggal,
    createdAtMs: now.getTime(),
    jenis: input.jenis,
    jumlah: input.jumlah,
    arah_penyesuaian: input.jenis === 'Penyesuaian' ? input.arah_penyesuaian ?? null : null,
    diarsipkan: false,
  });

  const { finalStok, computed } = simulasikanUrutanKronologis(simRows, barang.nama_barang);
  const newComputed = computed.get(newId)!;

  for (const oldData of existingMutasi) {
    const comp = computed.get(oldData.id);
    if (!comp) continue;
    if (
      oldData.stok_sebelum !== comp.stok_sebelum ||
      oldData.stok_sesudah !== comp.stok_sesudah
    ) {
      await tx
        .update(mutasi_inventaris)
        .set({
          stok_sebelum: comp.stok_sebelum,
          stok_sesudah: comp.stok_sesudah,
          updated_at: now,
        })
        .where(eq(mutasi_inventaris.id, oldData.id));
    }
  }

  await tx.insert(mutasi_inventaris).values({
    id: newId,
    barang_id: input.barang_id,
    barang_nama: barang.nama_barang,
    barang_satuan: barang.satuan,
    jenis: input.jenis,
    jumlah: input.jumlah,
    arah_penyesuaian: input.jenis === 'Penyesuaian' ? input.arah_penyesuaian ?? null : null,
    stok_sebelum: newComputed.stok_sebelum,
    stok_sesudah: newComputed.stok_sesudah,
    tanggal: input.tanggal,
    referensi_modul: input.referensi_modul ?? '-',
    referensi_id: input.referensi_id ?? null,
    keterangan: input.keterangan?.trim() || null,
    dicatat_oleh_id: actor.id,
    dicatat_oleh_nama: actor.nama,
    diarsipkan: false,
    diarsipkan_oleh: null,
    diarsipkan_pada: null,
    created_at: now,
    updated_at: now,
  });

  await tx
    .update(inventaris_non_perangkat)
    .set({
      stok: finalStok,
      updated_at: now,
    })
    .where(eq(inventaris_non_perangkat.id, input.barang_id));

  await catatRiwayatTx(tx, {
    aktor_id: actor.id,
    aktor_nama: actor.nama,
    aksi: 'mutasi',
    modul: 'mutasi_inventaris',
    record_id: newId,
    nilai_lama: { stok: barang.stok },
    nilai_baru: {
      barang_nama: barang.nama_barang,
      jenis: input.jenis,
      jumlah: input.jumlah,
      arah_penyesuaian: input.jenis === 'Penyesuaian' ? input.arah_penyesuaian ?? null : null,
      tanggal: input.tanggal,
      stok_sesudah: finalStok,
    },
    catatan: input.keterangan?.trim() || `Mutasi ${input.jenis} ${barang.nama_barang}`,
  });

  if (
    lowStockAlerts &&
    barang.stok_minimum !== null &&
    barang.stok_minimum !== undefined &&
    finalStok <= barang.stok_minimum &&
    (input.jenis === 'Pemakaian' ||
      (input.jenis === 'Penyesuaian' && input.arah_penyesuaian === 'Kurang'))
  ) {
    lowStockAlerts.push({
      id: barang.id,
      nama_barang: barang.nama_barang,
      satuan: barang.satuan,
      stok: finalStok,
      stok_minimum: barang.stok_minimum,
    });
  }

  return newId;
}

export async function ubahStatusArsipAtauEditMutasiTx(
  tx: DbExecutor,
  mutasiId: string,
  action: 'edit' | 'arsip' | 'pulihkan' | 'hapus',
  actor: StaffProfileRow,
  editValues?: {
    jenis?: JenisMutasi;
    jumlah?: number;
    arah_penyesuaian?: ArahPenyesuaian | null;
    tanggal?: string;
    keterangan?: string | null;
  }
): Promise<void> {
  if (actor.role !== 'admin') {
    throw new DomainError(
      403,
      'Hanya Admin yang diizinkan mengubah, mengarsipkan, memulihkan, atau menghapus mutasi.'
    );
  }

  const targetRows = await tx
    .select()
    .from(mutasi_inventaris)
    .where(eq(mutasi_inventaris.id, mutasiId))
    .limit(1);
  const targetOld = targetRows[0];
  if (!targetOld) {
    throw new DomainError(404, 'Data mutasi tidak ditemukan.');
  }

  const barangRows = await tx
    .select()
    .from(inventaris_non_perangkat)
    .where(eq(inventaris_non_perangkat.id, targetOld.barang_id))
    .limit(1);
  const barang = barangRows[0];
  if (!barang) {
    throw new DomainError(404, 'Barang terkait tidak ditemukan.');
  }

  const nextJenis = (editValues?.jenis ?? targetOld.jenis) as JenisMutasi;
  const nextJumlah = Number(editValues?.jumlah ?? targetOld.jumlah);
  const nextArah: ArahPenyesuaian | null =
    nextJenis === 'Penyesuaian'
      ? ((editValues?.arah_penyesuaian ??
          targetOld.arah_penyesuaian ??
          'Tambah') as ArahPenyesuaian)
      : null;
  const nextTanggal = editValues?.tanggal ?? targetOld.tanggal;
  const nextKet =
    editValues?.keterangan !== undefined ? editValues.keterangan : targetOld.keterangan ?? null;

  if (action === 'edit') {
    if (!Number.isFinite(nextJumlah) || nextJumlah <= 0) {
      throw new DomainError(400, 'Jumlah mutasi harus lebih besar dari 0.');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextTanggal)) {
      throw new DomainError(400, 'Format tanggal mutasi tidak valid.');
    }
    if (nextJenis === 'Penyesuaian' && (!nextKet || !nextKet.trim())) {
      throw new DomainError(400, 'Keterangan wajib diisi untuk mutasi Penyesuaian.');
    }
  }

  const siblings = await tx
    .select()
    .from(mutasi_inventaris)
    .where(eq(mutasi_inventaris.barang_id, targetOld.barang_id));

  const simRows: SimulasiMutasiRow[] = [];
  for (const m of siblings) {
    if (m.id === mutasiId) {
      if (action === 'hapus') continue;
      simRows.push({
        id: m.id,
        tanggal: action === 'edit' ? nextTanggal : m.tanggal,
        createdAtMs: m.created_at?.getTime?.() ?? 0,
        jenis: action === 'edit' ? nextJenis : (m.jenis as JenisMutasi),
        jumlah: action === 'edit' ? nextJumlah : m.jumlah,
        arah_penyesuaian:
          action === 'edit' ? nextArah : ((m.arah_penyesuaian as ArahPenyesuaian | null) ?? null),
        diarsipkan: action === 'arsip' ? true : action === 'pulihkan' ? false : m.diarsipkan,
      });
    } else {
      simRows.push({
        id: m.id,
        tanggal: m.tanggal,
        createdAtMs: m.created_at?.getTime?.() ?? 0,
        jenis: m.jenis as JenisMutasi,
        jumlah: m.jumlah,
        arah_penyesuaian: (m.arah_penyesuaian as ArahPenyesuaian | null) ?? null,
        diarsipkan: m.diarsipkan,
      });
    }
  }

  const { finalStok, computed } = simulasikanUrutanKronologis(simRows, barang.nama_barang);
  const now = new Date();

  for (const m of siblings) {
    if (m.id === mutasiId && action === 'hapus') {
      await tx.delete(mutasi_inventaris).where(eq(mutasi_inventaris.id, mutasiId));
      continue;
    }
    const comp = computed.get(m.id);
    if (m.id === mutasiId) {
      const patch: Partial<typeof mutasi_inventaris.$inferInsert> = {
        updated_at: now,
      };
      if (comp) {
        patch.stok_sebelum = comp.stok_sebelum;
        patch.stok_sesudah = comp.stok_sesudah;
      }
      if (action === 'edit') {
        patch.jenis = nextJenis;
        patch.jumlah = nextJumlah;
        patch.arah_penyesuaian = nextArah;
        patch.tanggal = nextTanggal;
        patch.keterangan = nextKet?.trim() || null;
      } else if (action === 'arsip') {
        patch.diarsipkan = true;
        patch.diarsipkan_oleh = actor.id;
        patch.diarsipkan_pada = now;
      } else if (action === 'pulihkan') {
        patch.diarsipkan = false;
        patch.diarsipkan_oleh = null;
        patch.diarsipkan_pada = null;
      }
      await tx.update(mutasi_inventaris).set(patch).where(eq(mutasi_inventaris.id, mutasiId));
    } else if (comp) {
      if (m.stok_sebelum !== comp.stok_sebelum || m.stok_sesudah !== comp.stok_sesudah) {
        await tx
          .update(mutasi_inventaris)
          .set({
            stok_sebelum: comp.stok_sebelum,
            stok_sesudah: comp.stok_sesudah,
            updated_at: now,
          })
          .where(eq(mutasi_inventaris.id, m.id));
      }
    }
  }

  await tx
    .update(inventaris_non_perangkat)
    .set({
      stok: finalStok,
      updated_at: now,
    })
    .where(eq(inventaris_non_perangkat.id, targetOld.barang_id));

  await catatRiwayatTx(tx, {
    aktor_id: actor.id,
    aktor_nama: actor.nama,
    aksi: action === 'edit' ? 'ubah' : action,
    modul: 'mutasi_inventaris',
    record_id: mutasiId,
    nilai_lama: {
      jenis: targetOld.jenis,
      jumlah: targetOld.jumlah,
      tanggal: targetOld.tanggal,
      diarsipkan: targetOld.diarsipkan,
    },
    nilai_baru:
      action === 'hapus'
        ? null
        : {
            jenis: action === 'edit' ? nextJenis : targetOld.jenis,
            jumlah: action === 'edit' ? nextJumlah : targetOld.jumlah,
            tanggal: action === 'edit' ? nextTanggal : targetOld.tanggal,
            diarsipkan:
              action === 'arsip' ? true : action === 'pulihkan' ? false : targetOld.diarsipkan,
            stok_barang_baru: finalStok,
          },
    catatan: `Aksi ${action} mutasi ${barang.nama_barang}`,
  });
}

async function terapkanMutasiTugasTx(
  tx: DbExecutor,
  params: {
    modul: 'Perbaikan' | 'Pemasangan';
    recordId: string;
    tanggal: string;
    pelangganNama: string;
    aggregatedMaterial: MaterialDipakaiRow[];
    actor: ActorRef;
    lowStockAlerts?: LowStockAlertItem[];
  }
) {
  for (const item of params.aggregatedMaterial) {
    const barangRows = await tx
      .select()
      .from(inventaris_non_perangkat)
      .where(eq(inventaris_non_perangkat.id, item.barang_id))
      .limit(1);
    const barang = barangRows[0];
    if (!barang) {
      throw new DomainError(404, `Barang "${item.nama_barang}" tidak ditemukan.`);
    }
    if (barang.diarsipkan) {
      throw new DomainError(
        400,
        `Barang "${barang.nama_barang}" berstatus nonaktif dan tidak dapat dipakai.`
      );
    }

    const siblings = await tx
      .select()
      .from(mutasi_inventaris)
      .where(eq(mutasi_inventaris.barang_id, item.barang_id));

    const newMutasiId = crypto.randomUUID();
    const maxMs = siblings.reduce(
      (max, m) => Math.max(max, m.created_at?.getTime?.() ?? 0),
      0
    );
    const now = new Date(Math.max(Date.now(), maxMs + 1));

    const simRows: SimulasiMutasiRow[] = siblings.map((m) => ({
      id: m.id,
      tanggal: m.tanggal,
      createdAtMs: m.created_at?.getTime?.() ?? 0,
      jenis: m.jenis as JenisMutasi,
      jumlah: m.jumlah,
      arah_penyesuaian: (m.arah_penyesuaian as ArahPenyesuaian | null) ?? null,
      diarsipkan: m.diarsipkan,
    }));

    simRows.push({
      id: newMutasiId,
      tanggal: params.tanggal,
      createdAtMs: now.getTime(),
      jenis: 'Pemakaian',
      jumlah: item.jumlah,
      arah_penyesuaian: null,
      diarsipkan: false,
    });

    const { finalStok, computed } = simulasikanUrutanKronologis(simRows, barang.nama_barang);
    const newComp = computed.get(newMutasiId)!;

    for (const s of siblings) {
      const comp = computed.get(s.id);
      if (!comp) continue;
      if (s.stok_sebelum !== comp.stok_sebelum || s.stok_sesudah !== comp.stok_sesudah) {
        await tx
          .update(mutasi_inventaris)
          .set({
            stok_sebelum: comp.stok_sebelum,
            stok_sesudah: comp.stok_sesudah,
            updated_at: now,
          })
          .where(eq(mutasi_inventaris.id, s.id));
      }
    }

    await tx.insert(mutasi_inventaris).values({
      id: newMutasiId,
      barang_id: item.barang_id,
      barang_nama: barang.nama_barang,
      barang_satuan: barang.satuan,
      jenis: 'Pemakaian',
      jumlah: item.jumlah,
      arah_penyesuaian: null,
      stok_sebelum: newComp.stok_sebelum,
      stok_sesudah: newComp.stok_sesudah,
      tanggal: params.tanggal,
      referensi_modul: params.modul,
      referensi_id: params.recordId,
      keterangan: `Pemakaian otomatis ${params.modul} (${params.pelangganNama})`,
      dicatat_oleh_id: params.actor.id,
      dicatat_oleh_nama: params.actor.nama,
      diarsipkan: false,
      diarsipkan_oleh: null,
      diarsipkan_pada: null,
      created_at: now,
      updated_at: now,
    });

    await tx
      .update(inventaris_non_perangkat)
      .set({
        stok: finalStok,
        updated_at: now,
      })
      .where(eq(inventaris_non_perangkat.id, item.barang_id));

    if (
      params.lowStockAlerts &&
      barang.stok_minimum !== null &&
      barang.stok_minimum !== undefined &&
      finalStok <= barang.stok_minimum
    ) {
      params.lowStockAlerts.push({
        id: barang.id,
        nama_barang: barang.nama_barang,
        satuan: barang.satuan,
        stok: finalStok,
        stok_minimum: barang.stok_minimum,
      });
    }
  }
}

async function applyOldDeviceReplacementsTx(
  tx: DbExecutor,
  params: {
    updates?: OldDeviceUpdateInput[];
    excludedIds: string[];
    effectivePelangganNama: string;
    actor: ActorRef;
    reasonPrefix: string;
    now: Date;
  }
): Promise<void> {
  if (!Array.isArray(params.updates) || params.updates.length === 0) return;
  const excludedSet = new Set(params.excludedIds);
  const seen = new Set<string>();
  const targetCustomerLower = params.effectivePelangganNama.trim().toLowerCase();

  for (const upd of params.updates) {
    if (!upd?.id || excludedSet.has(upd.id) || seen.has(upd.id)) continue;
    if (upd.kondisi !== 'Baik' && upd.kondisi !== 'Rusak') {
      throw new DomainError(400, 'Status perangkat lama harus "Baik" atau "Rusak".');
    }
    seen.add(upd.id);

    const rows = await tx
      .select()
      .from(inventaris_perangkat)
      .where(eq(inventaris_perangkat.id, upd.id))
      .limit(1);
    const dev = rows[0];
    if (!dev) {
      throw new DomainError(404, 'Perangkat lama yang akan diganti tidak ditemukan.');
    }
    if (dev.diarsipkan) {
      throw new DomainError(400, `Perangkat "${dev.nama}" sudah diarsipkan.`);
    }
    if (
      dev.kondisi !== 'Terpasang' ||
      (dev.lokasi_pemegang || '').trim().toLowerCase() !== targetCustomerLower
    ) {
      throw new DomainError(
        400,
        `Perangkat "${dev.nama}" saat ini tidak berstatus Terpasang pada ${params.effectivePelangganNama}.`
      );
    }

    await tx
      .update(inventaris_perangkat)
      .set({
        kondisi: upd.kondisi,
        lokasi_pemegang: null,
        updated_at: params.now,
      })
      .where(eq(inventaris_perangkat.id, dev.id));

    await catatRiwayatTx(tx, {
      aktor_id: params.actor.id,
      aktor_nama: params.actor.nama,
      aksi: 'ubah',
      modul: 'inventaris_perangkat',
      record_id: dev.id,
      nilai_lama: { kondisi: dev.kondisi, lokasi_pemegang: dev.lokasi_pemegang },
      nilai_baru: { kondisi: upd.kondisi, lokasi_pemegang: null },
      catatan: `${params.reasonPrefix}: perangkat lama "${dev.nama}" ditandai ${upd.kondisi}`,
    });
  }
}

const ROUTER_NAME_HINT_REGEX =
  /router|ont|onu|modem|mikrotik|zte|huawei|tp-link|tplink|tenda|hg8|wifi|cpe/i;

function pickPreferredRouterSn(
  devices: (typeof inventaris_perangkat.$inferSelect)[],
  prevPerangkatIds: string[]
): string | null {
  const withSn = devices.filter(
    (d) => typeof d.sn_serial === 'string' && d.sn_serial.trim().length > 0
  );
  if (withSn.length === 0) return null;

  const chooseFrom = (list: (typeof inventaris_perangkat.$inferSelect)[]): string | null => {
    if (list.length === 0) return null;
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const d = list[i];
      if (ROUTER_NAME_HINT_REGEX.test(`${d.nama} ${d.tipe || ''}`)) {
        return d.sn_serial!.trim();
      }
    }
    return list[list.length - 1].sn_serial!.trim();
  };

  const prevSet = new Set(prevPerangkatIds);
  const newlyAdded = withSn.filter((d) => !prevSet.has(d.id));
  if (newlyAdded.length > 0) {
    return chooseFrom(newlyAdded);
  }
  return chooseFrom(withSn);
}

export async function syncPelangganSnTx(
  tx: DbExecutor,
  params: {
    pelangganId: string;
    nextSn: string;
    actor: ActorRef;
    reason: string;
  }
): Promise<void> {
  const cleanSn = params.nextSn.trim().slice(0, 120);
  if (!cleanSn || !params.pelangganId) return;

  const custRows = await tx
    .select()
    .from(pelanggan)
    .where(eq(pelanggan.id, params.pelangganId))
    .limit(1);
  const cust = custRows[0];
  if (!cust || cust.diarsipkan) return;
  if ((cust.sn_perangkat || '').trim() === cleanSn) return;

  await tx
    .update(pelanggan)
    .set({
      sn_perangkat: cleanSn,
      updated_at: new Date(),
    })
    .where(eq(pelanggan.id, cust.id));

  await catatRiwayatTx(tx, {
    aktor_id: params.actor.id,
    aktor_nama: params.actor.nama,
    aksi: 'ubah',
    modul: 'pelanggan',
    record_id: cust.id,
    nilai_lama: { sn_perangkat: cust.sn_perangkat ?? null },
    nilai_baru: { sn_perangkat: cleanSn },
    catatan: params.reason,
  });
}

export async function syncPelangganSnFromPerangkatTx(
  tx: DbExecutor,
  device: Pick<
    typeof inventaris_perangkat.$inferSelect,
    'id' | 'nama' | 'kondisi' | 'lokasi_pemegang' | 'sn_serial' | 'diarsipkan'
  >,
  actor: ActorRef
): Promise<void> {
  if (device.diarsipkan || device.kondisi !== 'Terpasang') return;
  const cleanSn = typeof device.sn_serial === 'string' ? device.sn_serial.trim() : '';
  const cleanHolder =
    typeof device.lokasi_pemegang === 'string' ? device.lokasi_pemegang.trim().toLowerCase() : '';
  if (!cleanSn || !cleanHolder) return;

  const activeCusts = await tx
    .select({
      id: pelanggan.id,
      nama: pelanggan.nama,
    })
    .from(pelanggan)
    .where(eq(pelanggan.diarsipkan, false));

  const matches = activeCusts.filter((c) => c.nama.trim().toLowerCase() === cleanHolder);
  if (matches.length !== 1) return;

  await syncPelangganSnTx(tx, {
    pelangganId: matches[0].id,
    nextSn: cleanSn,
    actor,
    reason: `Sinkron otomatis SN perangkat dari perubahan aset "${device.nama}"`,
  });
}

export interface InstalledDeviceCustomerInfo {
  id: string;
  nama: string;
  nowa: string;
  sn_perangkat?: string | null;
  koneksi?: string | null;
  vlan?: string | null;
  teknisi_nama?: string | null;
  link_maps?: string | null;
  keterangan_lokasi?: string | null;
}

const AUTO_DEVICE_NOTE_PREFIXES = [
  'Terpasang di:',
  'Alamat/Lokasi:',
  'Koneksi:',
  'Teknisi PJ:',
  'Maps:',
];

export function extractCustomDeviceNote(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  const kept: string[] = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (AUTO_DEVICE_NOTE_PREFIXES.some((prefix) => line.startsWith(prefix))) {
      continue;
    }
    if (line.startsWith('Catatan:')) {
      const rest = line.slice('Catatan:'.length).trim();
      if (rest) kept.push(rest);
      continue;
    }
    kept.push(line);
  }
  return kept.join('\n').trim();
}

export function buildInstalledDeviceNotes(
  customer: InstalledDeviceCustomerInfo,
  extraNotes?: string | null
): string {
  const lines: string[] = [];
  const cleanNama = customer.nama.trim();
  const cleanWa = (customer.nowa || '').trim();
  lines.push(`Terpasang di: ${cleanNama}${cleanWa ? ` (WA: ${cleanWa})` : ''}`);

  const cleanLoc = (customer.keterangan_lokasi || '').trim();
  if (cleanLoc) {
    lines.push(`Alamat/Lokasi: ${cleanLoc}`);
  }

  const netParts = [
    (customer.koneksi || '').trim(),
    customer.vlan && customer.vlan.trim() ? `VLAN ${customer.vlan.trim()}` : '',
  ].filter(Boolean);
  if (netParts.length > 0) {
    lines.push(`Koneksi: ${netParts.join(' · ')}`);
  }

  const cleanTek = (customer.teknisi_nama || '').trim();
  if (cleanTek) {
    lines.push(`Teknisi PJ: ${cleanTek}`);
  }

  const cleanMaps = (customer.link_maps || '').trim();
  if (cleanMaps) {
    lines.push(`Maps: ${cleanMaps}`);
  }

  const customNote = extractCustomDeviceNote(extraNotes);
  if (customNote) {
    lines.push(`Catatan: ${customNote}`);
  }

  return lines.join('\n');
}

export interface SyncPerangkatFromPelangganInput {
  customer: InstalledDeviceCustomerInfo;
  oldCustomerName?: string | null;
  routerId?: string | null;
  routerNama?: string | null;
  routerTipe?: string | null;
  routerKeterangan?: string | null;
  routerFoto?: string | null;
  routerFotoPath?: string | null;
  actor: ActorRef;
  reason: string;
}

export async function syncPerangkatFromPelangganTx(
  tx: DbExecutor,
  params: SyncPerangkatFromPelangganInput
): Promise<{
  device: typeof inventaris_perangkat.$inferSelect | null;
  resolvedSn: string | null;
}> {
  const now = new Date();
  const cleanCustomerName = params.customer.nama.trim();
  const cleanOldName = (params.oldCustomerName || '').trim();
  const cleanSn =
    typeof params.customer.sn_perangkat === 'string'
      ? params.customer.sn_perangkat.trim().slice(0, 120)
      : '';
  const snNorm = cleanSn ? cleanSn.toLowerCase() : null;
  const cleanRouterId = typeof params.routerId === 'string' ? params.routerId.trim() : '';
  const cleanRouterNama = typeof params.routerNama === 'string' ? params.routerNama.trim() : '';
  const cleanRouterTipe = typeof params.routerTipe === 'string' ? params.routerTipe.trim() : '';
  const customNoteInput = extractCustomDeviceNote(params.routerKeterangan);

  const allowedHoldersLower = new Set<string>([cleanCustomerName.toLowerCase()]);
  if (cleanOldName) allowedHoldersLower.add(cleanOldName.toLowerCase());

  const isOwnedByCustomer = (holder?: string | null): boolean => {
    const h = (holder || '').trim().toLowerCase();
    return Boolean(h && allowedHoldersLower.has(h));
  };

  let primaryDevice: typeof inventaris_perangkat.$inferSelect | null = null;
  let resolvedSn: string | null = cleanSn || null;

  const refreshOtherAttachedDevices = async (excludeDeviceId?: string) => {
    const installedRows = await tx
      .select()
      .from(inventaris_perangkat)
      .where(
        and(
          eq(inventaris_perangkat.diarsipkan, false),
          eq(inventaris_perangkat.kondisi, 'Terpasang')
        )
      );

    for (const dev of installedRows) {
      if (excludeDeviceId && dev.id === excludeDeviceId) continue;
      if (!isOwnedByCustomer(dev.lokasi_pemegang)) continue;

      const nextNotes = buildInstalledDeviceNotes(
        params.customer,
        extractCustomDeviceNote(dev.keterangan)
      );
      if (
        (dev.lokasi_pemegang || '').trim() !== cleanCustomerName ||
        (dev.keterangan || '').trim() !== nextNotes.trim()
      ) {
        const [updated] = await tx
          .update(inventaris_perangkat)
          .set({
            lokasi_pemegang: cleanCustomerName,
            keterangan: nextNotes,
            updated_at: now,
          })
          .where(eq(inventaris_perangkat.id, dev.id))
          .returning();
        if (!primaryDevice && updated) {
          primaryDevice = updated;
        }
      } else if (!primaryDevice) {
        primaryDevice = dev;
      }
    }
  };

  if (cleanRouterId) {
    const rows = await tx
      .select()
      .from(inventaris_perangkat)
      .where(eq(inventaris_perangkat.id, cleanRouterId))
      .limit(1);
    const dev = rows[0];
    if (!dev) {
      throw new DomainError(404, 'Router/perangkat yang dipilih tidak ditemukan di inventaris.');
    }
    if (dev.diarsipkan || dev.kondisi === 'Nonaktif') {
      throw new DomainError(
        400,
        `Perangkat "${dev.nama}" berstatus Nonaktif/diarsipkan dan tidak bisa dipasang.`
      );
    }
    if (dev.kondisi === 'Rusak') {
      throw new DomainError(
        400,
        `Perangkat "${dev.nama}" berstatus Rusak dan tidak bisa dipasang.`
      );
    }
    if (dev.kondisi === 'Terpasang' && dev.lokasi_pemegang && !isOwnedByCustomer(dev.lokasi_pemegang)) {
      throw new DomainError(
        409,
        `Perangkat "${dev.nama}" sudah terpasang pada pelanggan lain (${dev.lokasi_pemegang}).`
      );
    }

    const nextSn = cleanSn || (dev.sn_serial ? dev.sn_serial.trim() : '') || null;
    const nextSnNorm = nextSn ? nextSn.toLowerCase() : null;
    if (nextSnNorm) {
      const dup = await tx
        .select({ id: inventaris_perangkat.id, nama: inventaris_perangkat.nama })
        .from(inventaris_perangkat)
        .where(
          and(
            eq(inventaris_perangkat.sn_normalized, nextSnNorm),
            ne(inventaris_perangkat.id, dev.id)
          )
        )
        .limit(1);
      if (dup.length > 0) {
        throw new DomainError(
          409,
          `Serial Number "${nextSn}" sudah terdaftar pada perangkat lain (${dup[0].nama}).`
        );
      }
    }

    const nextNama = cleanRouterNama || dev.nama;
    const nextTipe = cleanRouterTipe || dev.tipe || null;
    const mergedCustomNote = customNoteInput || extractCustomDeviceNote(dev.keterangan);
    const nextKet = buildInstalledDeviceNotes(params.customer, mergedCustomNote);

    const [updated] = await tx
      .update(inventaris_perangkat)
      .set({
        nama: nextNama,
        tipe: nextTipe,
        sn_serial: nextSn,
        sn_normalized: nextSnNorm,
        kondisi: 'Terpasang',
        lokasi_pemegang: cleanCustomerName,
        foto: params.routerFoto !== undefined ? params.routerFoto : dev.foto,
        foto_path: params.routerFotoPath !== undefined ? params.routerFotoPath : dev.foto_path,
        keterangan: nextKet,
        updated_at: now,
      })
      .where(eq(inventaris_perangkat.id, dev.id))
      .returning();

    await catatRiwayatTx(tx, {
      aktor_id: params.actor.id,
      aktor_nama: params.actor.nama,
      aksi: 'ubah',
      modul: 'inventaris_perangkat',
      record_id: dev.id,
      nilai_lama: {
        nama: dev.nama,
        kondisi: dev.kondisi,
        lokasi_pemegang: dev.lokasi_pemegang,
        sn_serial: dev.sn_serial,
      },
      nilai_baru: {
        nama: nextNama,
        kondisi: 'Terpasang',
        lokasi_pemegang: cleanCustomerName,
        sn_serial: nextSn,
      },
      catatan: params.reason,
    });

    primaryDevice = updated;
    resolvedSn = nextSn;
    await refreshOtherAttachedDevices(dev.id);
    return { device: primaryDevice, resolvedSn };
  }

  if (snNorm || cleanRouterNama) {
    if (snNorm) {
      const existingRows = await tx
        .select()
        .from(inventaris_perangkat)
        .where(eq(inventaris_perangkat.sn_normalized, snNorm))
        .limit(1);
      const existing = existingRows[0];

      if (existing) {
        if (existing.diarsipkan || existing.kondisi === 'Nonaktif') {
          throw new DomainError(
            400,
            `Router dengan SN "${cleanSn}" berstatus Nonaktif/diarsipkan dan tidak bisa dipasang.`
          );
        }
        if (existing.kondisi === 'Rusak') {
          throw new DomainError(
            400,
            `Router dengan SN "${cleanSn}" berstatus Rusak dan tidak bisa dipasang.`
          );
        }
        if (
          existing.kondisi === 'Terpasang' &&
          existing.lokasi_pemegang &&
          !isOwnedByCustomer(existing.lokasi_pemegang)
        ) {
          throw new DomainError(
            409,
            `Router dengan SN "${cleanSn}" sudah terpasang pada pelanggan lain (${existing.lokasi_pemegang}).`
          );
        }

        const nextNama = cleanRouterNama || existing.nama;
        const nextTipe = cleanRouterTipe || existing.tipe || null;
        const mergedCustomNote = customNoteInput || extractCustomDeviceNote(existing.keterangan);
        const nextKet = buildInstalledDeviceNotes(params.customer, mergedCustomNote);

        const [updated] = await tx
          .update(inventaris_perangkat)
          .set({
            nama: nextNama,
            tipe: nextTipe,
            sn_serial: cleanSn,
            sn_normalized: snNorm,
            kondisi: 'Terpasang',
            lokasi_pemegang: cleanCustomerName,
            foto: params.routerFoto !== undefined ? params.routerFoto : existing.foto,
            foto_path:
              params.routerFotoPath !== undefined ? params.routerFotoPath : existing.foto_path,
            keterangan: nextKet,
            updated_at: now,
          })
          .where(eq(inventaris_perangkat.id, existing.id))
          .returning();

        await catatRiwayatTx(tx, {
          aktor_id: params.actor.id,
          aktor_nama: params.actor.nama,
          aksi: 'ubah',
          modul: 'inventaris_perangkat',
          record_id: existing.id,
          nilai_lama: {
            kondisi: existing.kondisi,
            lokasi_pemegang: existing.lokasi_pemegang,
          },
          nilai_baru: {
            kondisi: 'Terpasang',
            lokasi_pemegang: cleanCustomerName,
          },
          catatan: params.reason,
        });

        primaryDevice = updated;
        resolvedSn = cleanSn;
        await refreshOtherAttachedDevices(existing.id);
        return { device: primaryDevice, resolvedSn };
      }
    }

    const newDevId = crypto.randomUUID();
    const resolvedNama =
      cleanRouterNama || (cleanRouterTipe ? `Router ${cleanRouterTipe}` : 'Router Pelanggan');
    const newDeviceValues: typeof inventaris_perangkat.$inferInsert = {
      id: newDevId,
      nama: resolvedNama,
      tipe: cleanRouterTipe || null,
      sn_serial: cleanSn || null,
      sn_normalized: snNorm,
      kondisi: 'Terpasang',
      lokasi_pemegang: cleanCustomerName,
      foto: params.routerFoto ?? null,
      foto_path: params.routerFotoPath ?? null,
      keterangan: buildInstalledDeviceNotes(params.customer, customNoteInput),
      diarsipkan: false,
      diarsipkan_oleh: null,
      diarsipkan_pada: null,
      created_at: now,
      updated_at: now,
    };

    const [inserted] = await tx
      .insert(inventaris_perangkat)
      .values(newDeviceValues)
      .returning();

    await catatRiwayatTx(tx, {
      aktor_id: params.actor.id,
      aktor_nama: params.actor.nama,
      aksi: 'tambah',
      modul: 'inventaris_perangkat',
      record_id: newDevId,
      nilai_baru: {
        nama: resolvedNama,
        tipe: cleanRouterTipe || null,
        sn_serial: cleanSn || null,
        kondisi: 'Terpasang',
        lokasi_pemegang: cleanCustomerName,
      },
      catatan: params.reason,
    });

    primaryDevice = inserted;
    resolvedSn = cleanSn || null;
    await refreshOtherAttachedDevices(newDevId);
    return { device: primaryDevice, resolvedSn };
  }

  await refreshOtherAttachedDevices();
  return { device: primaryDevice, resolvedSn };
}

export async function syncMissingCustomerRouters(): Promise<number> {
  return db.transaction(async (tx) => {
    const [activeCustomers, allDevices] = await Promise.all([
      tx.select().from(pelanggan).where(eq(pelanggan.diarsipkan, false)),
      tx.select().from(inventaris_perangkat),
    ]);

    const bySnNorm = new Map<string, typeof inventaris_perangkat.$inferSelect>();
    for (const d of allDevices) {
      if (d.sn_normalized) {
        bySnNorm.set(d.sn_normalized.trim().toLowerCase(), d);
      }
    }

    const activeCustomersByLower = new Map<string, (typeof pelanggan.$inferSelect)[]>();
    for (const c of activeCustomers) {
      const key = c.nama.trim().toLowerCase();
      if (!key) continue;
      const list = activeCustomersByLower.get(key) || [];
      list.push(c);
      activeCustomersByLower.set(key, list);
    }

    const now = new Date();
    let syncedCount = 0;

    for (const c of activeCustomers) {
      const cleanSn = (c.sn_perangkat || '').trim().slice(0, 120);
      const snNorm = cleanSn ? cleanSn.toLowerCase() : '';
      if (!snNorm) continue;

      const existing = bySnNorm.get(snNorm);
      if (!existing) {
        const newId = crypto.randomUUID();
        const insertRow: typeof inventaris_perangkat.$inferInsert = {
          id: newId,
          nama: 'Router Pelanggan',
          tipe: null,
          sn_serial: cleanSn,
          sn_normalized: snNorm,
          kondisi: 'Terpasang',
          lokasi_pemegang: c.nama.trim(),
          foto: null,
          foto_path: null,
          keterangan: buildInstalledDeviceNotes(c),
          diarsipkan: false,
          diarsipkan_oleh: null,
          diarsipkan_pada: null,
          created_at: now,
          updated_at: now,
        };
        const [created] = await tx.insert(inventaris_perangkat).values(insertRow).returning();
        bySnNorm.set(snNorm, created);
        await catatRiwayatTx(tx, {
          aktor_id: 'system_sync',
          aktor_nama: 'Sistem Sinkronisasi',
          aksi: 'tambah',
          modul: 'inventaris_perangkat',
          record_id: newId,
          nilai_baru: {
            nama: 'Router Pelanggan',
            sn_serial: cleanSn,
            kondisi: 'Terpasang',
            lokasi_pemegang: c.nama.trim(),
          },
          catatan: `Sinkron otomatis router pelanggan lama (${c.nama}) ke daftar perangkat`,
        });
        syncedCount += 1;
      } else if (!existing.diarsipkan) {
        const sameHolder =
          (existing.lokasi_pemegang || '').trim().toLowerCase() === c.nama.trim().toLowerCase();
        if (existing.kondisi === 'Baik' && !existing.lokasi_pemegang) {
          const nextKet = buildInstalledDeviceNotes(c, extractCustomDeviceNote(existing.keterangan));
          const [updated] = await tx
            .update(inventaris_perangkat)
            .set({
              kondisi: 'Terpasang',
              lokasi_pemegang: c.nama.trim(),
              keterangan: nextKet,
              updated_at: now,
            })
            .where(eq(inventaris_perangkat.id, existing.id))
            .returning();
          bySnNorm.set(snNorm, updated);
          syncedCount += 1;
        } else if (
          existing.kondisi === 'Terpasang' &&
          sameHolder &&
          !(existing.keterangan || '').includes('Terpasang di:')
        ) {
          const nextKet = buildInstalledDeviceNotes(c, extractCustomDeviceNote(existing.keterangan));
          const [updated] = await tx
            .update(inventaris_perangkat)
            .set({
              keterangan: nextKet,
              updated_at: now,
            })
            .where(eq(inventaris_perangkat.id, existing.id))
            .returning();
          bySnNorm.set(snNorm, updated);
          syncedCount += 1;
        }
      }
    }

    for (const d of allDevices) {
      if (d.diarsipkan || d.kondisi !== 'Terpasang') continue;
      if ((d.keterangan || '').includes('Terpasang di:')) continue;
      const holderLower = (d.lokasi_pemegang || '').trim().toLowerCase();
      if (!holderLower) continue;
      const matched = activeCustomersByLower.get(holderLower);
      if (!matched || matched.length !== 1) continue;

      const nextKet = buildInstalledDeviceNotes(matched[0], extractCustomDeviceNote(d.keterangan));
      await tx
        .update(inventaris_perangkat)
        .set({
          keterangan: nextKet,
          updated_at: now,
        })
        .where(eq(inventaris_perangkat.id, d.id));
      syncedCount += 1;
    }

    return syncedCount;
  });
}

export interface SimpanPerbaikanInput {
  id?: string;
  gangguan_id?: string | null;
  pelanggan_id: string;
  pelanggan_nama: string;
  tanggal: string;
  teknisi_id: string;
  teknisi_nama: string;
  teknisi_pendamping_id?: string | null;
  teknisi_pendamping_nama?: string | null;
  tindakan: string;
  status: 'Belum ditindak' | 'Diproses' | 'Selesai';
  foto_sebelum?: string | null;
  foto_sebelum_path?: string | null;
  foto_sesudah?: string | null;
  foto_sesudah_path?: string | null;
  material: MaterialDipakaiRow[];
  perangkat_ids: string[];
  perangkat_names: string[];
  sn_perangkat_baru?: string | null;
  old_device_updates?: OldDeviceUpdateInput[];
}

export async function simpanPerbaikanDenganSinkronTx(
  tx: DbExecutor,
  payload: SimpanPerbaikanInput,
  actor: StaffProfileRow,
  settings: Pick<ParsedAppSettings, 'jam_tutup_absen' | 'jam_batas_siang'>,
  lowStockAlerts?: LowStockAlertItem[],
  autoLemburOut?: AutoLemburResult
): Promise<string> {
  const aggregatedMaterial = agregasiMaterial(payload.material || []);
  const targetId = payload.id || crypto.randomUUID();
  const prevRows = payload.id
    ? await tx.select().from(perbaikan).where(eq(perbaikan.id, payload.id)).limit(1)
    : [];
  const prevData = prevRows[0] ?? null;

  if (payload.id && !prevData) {
    throw new DomainError(404, 'Data perbaikan tidak ditemukan.');
  }
  if (prevData) {
    if (prevData.diarsipkan) {
      throw new DomainError(400, 'Data perbaikan sudah diarsipkan dan tidak dapat diubah.');
    }
    const isAssigned =
      prevData.teknisi_id === actor.id || prevData.teknisi_pendamping_id === actor.id;
    if (actor.role !== 'admin' && !isAssigned) {
      throw new DomainError(403, 'Anda tidak memiliki izin mengubah data perbaikan ini.');
    }
  }

  const alreadyRecorded = prevData?.material_tercatat === true;
  const finalMaterial = alreadyRecorded ? prevData!.material : aggregatedMaterial;
  let nextMaterialTercatat = alreadyRecorded;

  const effectivePelangganId =
    prevData && actor.role !== 'admin' ? prevData.pelanggan_id : payload.pelanggan_id;
  const effectivePelangganNama =
    prevData && actor.role !== 'admin' ? prevData.pelanggan_nama : payload.pelanggan_nama;
  const effectiveTanggal =
    prevData && actor.role !== 'admin' ? prevData.tanggal : payload.tanggal;
  const perangkatIds = Array.isArray(payload.perangkat_ids) ? payload.perangkat_ids : [];
  const perangkatNames = Array.isArray(payload.perangkat_names) ? payload.perangkat_names : [];
  const now = new Date();

  if (payload.status === 'Selesai') {
    const selectedDevices: (typeof inventaris_perangkat.$inferSelect)[] = [];
    for (const pId of perangkatIds) {
      const pRows = await tx
        .select()
        .from(inventaris_perangkat)
        .where(eq(inventaris_perangkat.id, pId))
        .limit(1);
      const pData = pRows[0];
      if (!pData) {
        throw new DomainError(404, 'Salah satu perangkat yang dipilih tidak ditemukan.');
      }
      if (pData.diarsipkan || pData.kondisi === 'Nonaktif') {
        throw new DomainError(
          400,
          `Perangkat "${pData.nama}" berstatus Nonaktif/diarsipkan dan tidak bisa dipilih.`
        );
      }
      if (
        pData.kondisi === 'Terpasang' &&
        pData.lokasi_pemegang &&
        pData.lokasi_pemegang.trim().toLowerCase() !== effectivePelangganNama.trim().toLowerCase()
      ) {
        throw new DomainError(
          400,
          `Perangkat "${pData.nama}" sudah terpasang pada pelanggan lain (${pData.lokasi_pemegang}).`
        );
      }
      selectedDevices.push(pData);
    }

    if (!alreadyRecorded && finalMaterial.length > 0) {
      await terapkanMutasiTugasTx(tx, {
        modul: 'Perbaikan',
        recordId: targetId,
        tanggal: effectiveTanggal,
        pelangganNama: effectivePelangganNama,
        aggregatedMaterial: finalMaterial,
        actor,
        lowStockAlerts,
      });
      nextMaterialTercatat = true;
    }

    await applyOldDeviceReplacementsTx(tx, {
      updates: payload.old_device_updates,
      excludedIds: perangkatIds,
      effectivePelangganNama,
      actor,
      reasonPrefix: `Penggantian perangkat pada Perbaikan (${targetId})`,
      now,
    });

    for (const pId of perangkatIds) {
      await tx
        .update(inventaris_perangkat)
        .set({
          kondisi: 'Terpasang',
          lokasi_pemegang: effectivePelangganNama,
          updated_at: now,
        })
        .where(eq(inventaris_perangkat.id, pId));
    }

    const prevPerangkatIds = prevData?.perangkat_ids || [];
    const perangkatChanged =
      prevPerangkatIds.length !== perangkatIds.length ||
      perangkatIds.some((id, idx) => prevPerangkatIds[idx] !== id);
    const explicitSn =
      typeof payload.sn_perangkat_baru === 'string'
        ? payload.sn_perangkat_baru.trim().slice(0, 120)
        : '';

    if (explicitSn || prevData?.status !== 'Selesai' || perangkatChanged) {
      const resolvedSn = explicitSn || pickPreferredRouterSn(selectedDevices, prevPerangkatIds);
      if (resolvedSn && effectivePelangganId) {
        await syncPelangganSnTx(tx, {
          pelangganId: effectivePelangganId,
          nextSn: resolvedSn,
          actor,
          reason: `Sinkron otomatis SN perangkat dari Perbaikan (${targetId})`,
        });
      }
    }
  }

  const effTeknisiId = prevData
    ? actor.role === 'admin'
      ? payload.teknisi_id
      : prevData.teknisi_id
    : actor.role === 'teknisi'
      ? actor.id
      : payload.teknisi_id;
  const effPendampingId = prevData
    ? actor.role === 'admin'
      ? payload.teknisi_pendamping_id ?? null
      : prevData.teknisi_pendamping_id
    : payload.teknisi_pendamping_id ?? null;

  if (prevData) {
    const updateBody: Partial<typeof perbaikan.$inferInsert> = {
      tindakan: payload.tindakan,
      status: payload.status,
      foto_sebelum: payload.foto_sebelum ?? null,
      foto_sebelum_path: payload.foto_sebelum_path ?? null,
      foto_sesudah: payload.foto_sesudah ?? null,
      foto_sesudah_path: payload.foto_sesudah_path ?? null,
      material: finalMaterial,
      material_tercatat: nextMaterialTercatat,
      perangkat_ids: perangkatIds,
      perangkat_names: perangkatNames,
      updated_at: now,
    };
    if (actor.role === 'admin') {
      updateBody.gangguan_id = payload.gangguan_id ?? null;
      updateBody.pelanggan_id = payload.pelanggan_id;
      updateBody.pelanggan_nama = payload.pelanggan_nama;
      updateBody.tanggal = payload.tanggal;
      updateBody.teknisi_id = payload.teknisi_id;
      updateBody.teknisi_nama = payload.teknisi_nama;
      updateBody.teknisi_pendamping_id = payload.teknisi_pendamping_id ?? null;
      updateBody.teknisi_pendamping_nama = payload.teknisi_pendamping_nama ?? null;
    }
    await tx.update(perbaikan).set(updateBody).where(eq(perbaikan.id, targetId));
  } else {
    await tx.insert(perbaikan).values({
      id: targetId,
      gangguan_id: payload.gangguan_id ?? null,
      pelanggan_id: payload.pelanggan_id,
      pelanggan_nama: payload.pelanggan_nama,
      tanggal: payload.tanggal,
      teknisi_id: actor.role === 'teknisi' ? actor.id : payload.teknisi_id,
      teknisi_nama: actor.role === 'teknisi' ? actor.nama : payload.teknisi_nama,
      teknisi_pendamping_id: payload.teknisi_pendamping_id ?? null,
      teknisi_pendamping_nama: payload.teknisi_pendamping_nama ?? null,
      tindakan: payload.tindakan,
      status: payload.status,
      foto_sebelum: payload.foto_sebelum ?? null,
      foto_sebelum_path: payload.foto_sebelum_path ?? null,
      foto_sesudah: payload.foto_sesudah ?? null,
      foto_sesudah_path: payload.foto_sesudah_path ?? null,
      material: finalMaterial,
      material_tercatat: nextMaterialTercatat,
      perangkat_ids: perangkatIds,
      perangkat_names: perangkatNames,
      diarsipkan: false,
      diarsipkan_oleh: null,
      diarsipkan_pada: null,
      created_at: now,
      updated_at: now,
    });
  }

  await catatRiwayatTx(tx, {
    aktor_id: actor.id,
    aktor_nama: actor.nama,
    aksi: prevData ? 'ubah' : 'tambah',
    modul: 'perbaikan',
    record_id: targetId,
    nilai_lama: prevData ? { status: prevData.status, tindakan: prevData.tindakan } : null,
    nilai_baru: {
      pelanggan_nama: effectivePelangganNama,
      status: payload.status,
      material_tercatat: nextMaterialTercatat,
    },
    catatan: prevData ? 'Memperbarui data perbaikan' : 'Menambah data perbaikan baru',
  });

  if (
    (payload.status === 'Diproses' || payload.status === 'Selesai') &&
    (actor.id === effTeknisiId || actor.id === effPendampingId)
  ) {
    await autoCatatAbsenDariTugasTx(tx, actor, settings);
  }

  if (
    prevData?.status !== 'Selesai' &&
    payload.status === 'Selesai' &&
    (actor.id === effTeknisiId || actor.id === effPendampingId)
  ) {
    const lemburRes = await autoCatatLemburDariTugasTx(tx, {
      actor,
      modul: 'perbaikan',
      recordId: targetId,
      linkedGangguanId: prevData ? prevData.gangguan_id : payload.gangguan_id ?? null,
      pelangganNama: effectivePelangganNama,
    });
    if (autoLemburOut && lemburRes.created) {
      Object.assign(autoLemburOut, lemburRes);
    }
  }

  return targetId;
}

export interface SimpanPemasanganInput {
  id?: string;
  pelanggan_id: string;
  pelanggan_nama: string;
  tanggal: string;
  status: 'Menunggu' | 'Dikerjakan' | 'Selesai';
  ditugaskan_ke_id?: string | null;
  ditugaskan_ke_nama?: string | null;
  teknisi_pendamping_id?: string | null;
  teknisi_pendamping_nama?: string | null;
  catatan?: string | null;
  material: MaterialDipakaiRow[];
  perangkat_ids: string[];
  perangkat_names: string[];
  sn_perangkat_baru?: string | null;
  old_device_updates?: OldDeviceUpdateInput[];
}

export async function simpanPemasanganDenganSinkronTx(
  tx: DbExecutor,
  payload: SimpanPemasanganInput,
  actor: StaffProfileRow,
  settings: Pick<ParsedAppSettings, 'jam_tutup_absen' | 'jam_batas_siang'>,
  lowStockAlerts?: LowStockAlertItem[],
  autoLemburOut?: AutoLemburResult
): Promise<string> {
  const aggregatedMaterial = agregasiMaterial(payload.material || []);
  const targetId = payload.id || crypto.randomUUID();
  const prevRows = payload.id
    ? await tx.select().from(pemasangan).where(eq(pemasangan.id, payload.id)).limit(1)
    : [];
  const prevData = prevRows[0] ?? null;

  if (payload.id && !prevData) {
    throw new DomainError(404, 'Data pemasangan tidak ditemukan.');
  }
  if (prevData) {
    if (prevData.diarsipkan) {
      throw new DomainError(400, 'Data pemasangan sudah diarsipkan dan tidak dapat diubah.');
    }
    const isAssigned =
      prevData.ditugaskan_ke_id === actor.id || prevData.teknisi_pendamping_id === actor.id;
    if (actor.role !== 'admin' && !isAssigned) {
      throw new DomainError(403, 'Anda tidak memiliki izin mengubah data pemasangan ini.');
    }
  }

  const alreadyRecorded = prevData?.material_tercatat === true;
  const finalMaterial = alreadyRecorded ? prevData!.material : aggregatedMaterial;
  let nextMaterialTercatat = alreadyRecorded;

  const effectivePelangganId =
    prevData && actor.role !== 'admin' ? prevData.pelanggan_id : payload.pelanggan_id;
  const effectivePelangganNama =
    prevData && actor.role !== 'admin' ? prevData.pelanggan_nama : payload.pelanggan_nama;
  const effectiveTanggal =
    prevData && actor.role !== 'admin' ? prevData.tanggal : payload.tanggal;
  const perangkatIds = Array.isArray(payload.perangkat_ids) ? payload.perangkat_ids : [];
  const perangkatNames = Array.isArray(payload.perangkat_names) ? payload.perangkat_names : [];
  const now = new Date();

  // Pemasangan melarang perangkat Rusak bahkan sebelum Selesai
  const selectedDevices: (typeof inventaris_perangkat.$inferSelect)[] = [];
  for (const pId of perangkatIds) {
    const pRows = await tx
      .select()
      .from(inventaris_perangkat)
      .where(eq(inventaris_perangkat.id, pId))
      .limit(1);
    const pData = pRows[0];
    if (!pData) {
      throw new DomainError(404, 'Perangkat yang dipilih tidak ditemukan.');
    }
    if (pData.diarsipkan || pData.kondisi === 'Nonaktif') {
      throw new DomainError(
        400,
        `Perangkat "${pData.nama}" berstatus Nonaktif/diarsipkan dan tidak bisa dipilih.`
      );
    }
    if (pData.kondisi === 'Rusak') {
      throw new DomainError(
        400,
        `Perangkat "${pData.nama}" berstatus Rusak dan tidak dapat dipilih untuk Pemasangan.`
      );
    }
    if (
      pData.kondisi === 'Terpasang' &&
      pData.lokasi_pemegang &&
      pData.lokasi_pemegang.trim().toLowerCase() !== effectivePelangganNama.trim().toLowerCase()
    ) {
      throw new DomainError(
        400,
        `Perangkat "${pData.nama}" sudah terpasang pada pelanggan lain (${pData.lokasi_pemegang}).`
      );
    }
    selectedDevices.push(pData);
  }

  if (payload.status === 'Selesai') {
    if (!alreadyRecorded && finalMaterial.length > 0) {
      await terapkanMutasiTugasTx(tx, {
        modul: 'Pemasangan',
        recordId: targetId,
        tanggal: effectiveTanggal,
        pelangganNama: effectivePelangganNama,
        aggregatedMaterial: finalMaterial,
        actor,
        lowStockAlerts,
      });
      nextMaterialTercatat = true;
    }

    await applyOldDeviceReplacementsTx(tx, {
      updates: payload.old_device_updates,
      excludedIds: perangkatIds,
      effectivePelangganNama,
      actor,
      reasonPrefix: `Penggantian perangkat pada Pemasangan (${targetId})`,
      now,
    });

    for (const pId of perangkatIds) {
      await tx
        .update(inventaris_perangkat)
        .set({
          kondisi: 'Terpasang',
          lokasi_pemegang: effectivePelangganNama,
          updated_at: now,
        })
        .where(eq(inventaris_perangkat.id, pId));
    }

    const prevPerangkatIds = prevData?.perangkat_ids || [];
    const perangkatChanged =
      prevPerangkatIds.length !== perangkatIds.length ||
      perangkatIds.some((id, idx) => prevPerangkatIds[idx] !== id);
    const explicitSn =
      typeof payload.sn_perangkat_baru === 'string'
        ? payload.sn_perangkat_baru.trim().slice(0, 120)
        : '';

    if (explicitSn || prevData?.status !== 'Selesai' || perangkatChanged) {
      const resolvedSn = explicitSn || pickPreferredRouterSn(selectedDevices, prevPerangkatIds);
      if (resolvedSn && effectivePelangganId) {
        await syncPelangganSnTx(tx, {
          pelangganId: effectivePelangganId,
          nextSn: resolvedSn,
          actor,
          reason: `Sinkron otomatis SN perangkat dari Pemasangan (${targetId})`,
        });
      }
    }
  }

  const effDitugaskanId = prevData
    ? actor.role === 'admin'
      ? payload.ditugaskan_ke_id ?? null
      : prevData.ditugaskan_ke_id
    : actor.role === 'admin'
      ? payload.ditugaskan_ke_id ?? null
      : null;
  const effPendampingId = prevData
    ? actor.role === 'admin'
      ? payload.teknisi_pendamping_id ?? null
      : prevData.teknisi_pendamping_id
    : actor.role === 'admin'
      ? payload.teknisi_pendamping_id ?? null
      : null;

  if (prevData) {
    const updateBody: Partial<typeof pemasangan.$inferInsert> = {
      status: payload.status,
      catatan: payload.catatan?.trim() || null,
      material: finalMaterial,
      material_tercatat: nextMaterialTercatat,
      perangkat_ids: perangkatIds,
      perangkat_names: perangkatNames,
      updated_at: now,
    };
    if (actor.role === 'admin') {
      updateBody.pelanggan_id = payload.pelanggan_id;
      updateBody.pelanggan_nama = payload.pelanggan_nama;
      updateBody.tanggal = payload.tanggal;
      updateBody.ditugaskan_ke_id = payload.ditugaskan_ke_id ?? null;
      updateBody.ditugaskan_ke_nama = payload.ditugaskan_ke_nama ?? null;
      updateBody.teknisi_pendamping_id = payload.teknisi_pendamping_id ?? null;
      updateBody.teknisi_pendamping_nama = payload.teknisi_pendamping_nama ?? null;
    }
    await tx.update(pemasangan).set(updateBody).where(eq(pemasangan.id, targetId));
  } else {
    await tx.insert(pemasangan).values({
      id: targetId,
      pelanggan_id: payload.pelanggan_id,
      pelanggan_nama: payload.pelanggan_nama,
      tanggal: payload.tanggal,
      status: payload.status,
      ditugaskan_ke_id: actor.role === 'admin' ? payload.ditugaskan_ke_id ?? null : null,
      ditugaskan_ke_nama: actor.role === 'admin' ? payload.ditugaskan_ke_nama ?? null : null,
      teknisi_pendamping_id: actor.role === 'admin' ? payload.teknisi_pendamping_id ?? null : null,
      teknisi_pendamping_nama:
        actor.role === 'admin' ? payload.teknisi_pendamping_nama ?? null : null,
      catatan: payload.catatan?.trim() || null,
      material: finalMaterial,
      material_tercatat: nextMaterialTercatat,
      perangkat_ids: perangkatIds,
      perangkat_names: perangkatNames,
      diarsipkan: false,
      diarsipkan_oleh: null,
      diarsipkan_pada: null,
      created_at: now,
      updated_at: now,
    });
  }

  await catatRiwayatTx(tx, {
    aktor_id: actor.id,
    aktor_nama: actor.nama,
    aksi: prevData ? 'ubah' : 'tambah',
    modul: 'pemasangan',
    record_id: targetId,
    nilai_lama: prevData ? { status: prevData.status } : null,
    nilai_baru: {
      pelanggan_nama: effectivePelangganNama,
      status: payload.status,
      material_tercatat: nextMaterialTercatat,
    },
    catatan: prevData ? 'Memperbarui data pemasangan' : 'Menambah data pemasangan baru',
  });

  if (
    (payload.status === 'Dikerjakan' || payload.status === 'Selesai') &&
    (actor.id === effDitugaskanId || actor.id === effPendampingId)
  ) {
    await autoCatatAbsenDariTugasTx(tx, actor, settings);
  }

  if (
    prevData?.status !== 'Selesai' &&
    payload.status === 'Selesai' &&
    (actor.id === effDitugaskanId ||
      actor.id === effPendampingId ||
      (actor.role === 'teknisi' && !prevData))
  ) {
    const lemburRes = await autoCatatLemburDariTugasTx(tx, {
      actor,
      modul: 'pemasangan',
      recordId: targetId,
      pelangganNama: effectivePelangganNama,
    });
    if (autoLemburOut && lemburRes.created) {
      Object.assign(autoLemburOut, lemburRes);
    }
  }

  return targetId;
}

export type ModulUsulanServer =
  | 'pelanggan'
  | 'inventaris_perangkat'
  | 'inventaris_non_perangkat'
  | 'users';

export async function tarikUsulanOtomatisSaatArsipTx(
  tx: DbExecutor,
  modul: ModulUsulanServer,
  recordId: string,
  actor: ActorRef
): Promise<void> {
  const waitingRows = await tx
    .select()
    .from(usulan_perubahan)
    .where(
      and(
        eq(usulan_perubahan.modul, modul),
        eq(usulan_perubahan.record_id, recordId),
        eq(usulan_perubahan.status, 'Menunggu')
      )
    );

  const lockKey = `${modul}__${recordId}`;
  await tx.delete(usulan_aktif_lock).where(eq(usulan_aktif_lock.lock_key, lockKey));

  if (waitingRows.length === 0) return;

  const now = new Date();
  for (const row of waitingRows) {
    await tx
      .update(usulan_perubahan)
      .set({
        status: 'Ditarik',
        updated_at: now,
        diputuskan_pada: now,
        alasan_tolak: 'Otomatis ditarik karena data sasaran dinonaktifkan/diarsipkan.',
      })
      .where(eq(usulan_perubahan.id, row.id));

    await catatRiwayatTx(tx, {
      aktor_id: actor.id,
      aktor_nama: actor.nama,
      aksi: 'tarik',
      modul: 'usulan_perubahan',
      record_id: row.id,
      nilai_lama: { status: 'Menunggu' },
      nilai_baru: { status: 'Ditarik' },
      catatan: `Usulan otomatis ditarik saat ${modul} diarsipkan`,
    });
  }
}

export function normalizeIsoDateOnly(
  raw: unknown,
  fieldLabel: string
): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') {
    throw new DomainError(400, `${fieldLabel} tidak valid (format YYYY-MM-DD).`);
  }
  const clean = raw.trim();
  if (!clean) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    throw new DomainError(400, `${fieldLabel} harus menggunakan format tanggal YYYY-MM-DD.`);
  }
  const [y, m, d] = clean.split('-').map((n) => Number(n));
  const check = new Date(Date.UTC(y, m - 1, d));
  if (
    Number.isNaN(check.getTime()) ||
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== m - 1 ||
    check.getUTCDate() !== d
  ) {
    throw new DomainError(400, `${fieldLabel} tidak merupakan tanggal kalender yang valid.`);
  }
  return clean;
}

export async function resolveCustomerOdpAssignmentTx(
  tx: DbExecutor,
  params: {
    odpId: string | null | undefined;
    portOdp: unknown;
    excludePelangganId?: string;
  }
): Promise<{ odp_id: string | null; odp_nama: string | null; port_odp: number | null }> {
  const cleanOdpId = typeof params.odpId === 'string' ? params.odpId.trim() : '';
  const hasPortInput =
    params.portOdp !== undefined && params.portOdp !== null && String(params.portOdp).trim() !== '';

  if (!cleanOdpId) {
    if (hasPortInput) {
      throw new DomainError(400, 'Pilih ODP / Tiang terlebih dahulu sebelum menentukan nomor port.');
    }
    return { odp_id: null, odp_nama: null, port_odp: null };
  }

  const odpRows = await tx
    .select()
    .from(odp_tiang)
    .where(eq(odp_tiang.id, cleanOdpId))
    .limit(1);
  const odp = odpRows[0];
  if (!odp) {
    throw new DomainError(404, 'Data ODP / Tiang yang dipilih tidak ditemukan.');
  }
  if (odp.diarsipkan) {
    throw new DomainError(400, `ODP "${odp.kode_odp}" sedang diarsipkan dan tidak bisa dipilih.`);
  }

  let portNum: number | null = null;
  if (hasPortInput) {
    const parsed = Number(params.portOdp);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > odp.kapasitas_port) {
      throw new DomainError(
        400,
        `Nomor Port ODP harus antara 1 sampai ${odp.kapasitas_port} untuk ${odp.kode_odp}.`
      );
    }
    portNum = parsed;

    const conflicting = await tx
      .select({ id: pelanggan.id, nama: pelanggan.nama })
      .from(pelanggan)
      .where(
        and(
          eq(pelanggan.odp_id, cleanOdpId),
          eq(pelanggan.port_odp, portNum),
          eq(pelanggan.diarsipkan, false)
        )
      )
      .limit(2);

    const occupiedByOther = conflicting.find((c) => c.id !== params.excludePelangganId);
    if (occupiedByOther) {
      throw new DomainError(
        409,
        `Port ${portNum} pada ${odp.kode_odp} sudah digunakan oleh pelanggan "${occupiedByOther.nama}".`
      );
    }
  }

  const odpLabel = odp.nama_odp && odp.nama_odp !== odp.kode_odp
    ? `${odp.kode_odp} · ${odp.nama_odp}`
    : odp.kode_odp;

  return {
    odp_id: odp.id,
    odp_nama: odpLabel,
    port_odp: portNum,
  };
}
