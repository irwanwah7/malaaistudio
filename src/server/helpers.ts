import crypto from 'node:crypto';
import { eq, and, asc } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  absen_hadir,
  inventaris_non_perangkat,
  inventaris_perangkat,
  mutasi_inventaris,
  pemasangan,
  pengaturan,
  pengaturan_rahasia,
  perbaikan,
  riwayat,
  usulan_aktif_lock,
  usulan_perubahan,
  type MaterialDipakaiRow,
} from '../db/schema.ts';
import type { StaffProfileRow } from '../middleware/auth.ts';

export class DomainError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'DomainError';
    this.statusCode = statusCode;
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
    message?: string;
    totalRows?: number;
  } | null;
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
  const intervalQr = Number(map.get('interval_qr'));
  const intervalSheets = Number(map.get('interval_sinkron_sheets'));
  return {
    interval_qr: Number.isFinite(intervalQr) && intervalQr >= 10 ? intervalQr : 30,
    jam_tutup_absen: map.get('jam_tutup_absen') || '23:59',
    jam_batas_siang: map.get('jam_batas_siang') || '12:00',
    interval_sinkron_sheets:
      Number.isFinite(intervalSheets) && intervalSheets >= 1 ? intervalSheets : 15,
    app_nama: map.get('app_nama') || 'Malahotspot',
    app_logo_url: map.get('app_logo_url') || '',
    sheets_last_sync: sheetsSync,
  };
}

export async function getSecretFromDb(
  kunci: 'qr' | 'sheets',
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
  actor: StaffProfileRow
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
    actor: StaffProfileRow;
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
  }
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
}

export async function simpanPerbaikanDenganSinkronTx(
  tx: DbExecutor,
  payload: SimpanPerbaikanInput,
  actor: StaffProfileRow,
  settings: Pick<ParsedAppSettings, 'jam_tutup_absen' | 'jam_batas_siang'>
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

  const effectivePelangganNama =
    prevData && actor.role !== 'admin' ? prevData.pelanggan_nama : payload.pelanggan_nama;
  const effectiveTanggal =
    prevData && actor.role !== 'admin' ? prevData.tanggal : payload.tanggal;
  const perangkatIds = Array.isArray(payload.perangkat_ids) ? payload.perangkat_ids : [];
  const perangkatNames = Array.isArray(payload.perangkat_names) ? payload.perangkat_names : [];
  const now = new Date();

  if (payload.status === 'Selesai') {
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
    }

    if (!alreadyRecorded && finalMaterial.length > 0) {
      await terapkanMutasiTugasTx(tx, {
        modul: 'Perbaikan',
        recordId: targetId,
        tanggal: effectiveTanggal,
        pelangganNama: effectivePelangganNama,
        aggregatedMaterial: finalMaterial,
        actor,
      });
      nextMaterialTercatat = true;
    }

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
}

export async function simpanPemasanganDenganSinkronTx(
  tx: DbExecutor,
  payload: SimpanPemasanganInput,
  actor: StaffProfileRow,
  settings: Pick<ParsedAppSettings, 'jam_tutup_absen' | 'jam_batas_siang'>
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

  const effectivePelangganNama =
    prevData && actor.role !== 'admin' ? prevData.pelanggan_nama : payload.pelanggan_nama;
  const effectiveTanggal =
    prevData && actor.role !== 'admin' ? prevData.tanggal : payload.tanggal;
  const perangkatIds = Array.isArray(payload.perangkat_ids) ? payload.perangkat_ids : [];
  const perangkatNames = Array.isArray(payload.perangkat_names) ? payload.perangkat_names : [];
  const now = new Date();

  // Pemasangan melarang perangkat Rusak bahkan sebelum Selesai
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
      });
      nextMaterialTercatat = true;
    }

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
  actor: StaffProfileRow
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
