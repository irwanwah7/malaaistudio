import { apiFetch } from './firebaseClient';
import type {
  ArahPenyesuaian,
  JenisMutasi,
  MutasiInventaris,
  UserProfile,
} from '../types/malahotspot';

export interface SimulasiMutasiRow {
  id: string;
  tanggal: string;
  createdAtMs: number;
  jenis: JenisMutasi;
  jumlah: number;
  arah_penyesuaian?: ArahPenyesuaian | null;
  diarsipkan: boolean;
  isTempNew?: boolean;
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
      throw new Error(
        `Stok "${namaBarang}" akan menjadi negatif (${after}) pada tanggal ${row.tanggal} (${row.jenis} ${row.jumlah}). Periksa urutan tanggal atau pengadaan sebelum melanjutkan.`
      );
    }
    computed.set(row.id, { stok_sebelum: before, stok_sesudah: after });
    running = after;
  }

  return { finalStok: running, computed };
}

export interface CatatMutasiInput {
  barang_id: string;
  jenis: JenisMutasi;
  jumlah: number;
  arah_penyesuaian?: ArahPenyesuaian | null;
  tanggal: string;
  referensi_modul?: 'Perbaikan' | 'Pemasangan' | '-' | null;
  referensi_id?: string | null;
  keterangan?: string | null;
}

export async function buatMutasiInventaris(
  input: CatatMutasiInput,
  actor: UserProfile
): Promise<string> {
  if (!input.barang_id) throw new Error('Pilih barang non-perangkat terlebih dahulu.');
  if (!Number.isFinite(input.jumlah) || input.jumlah <= 0) {
    throw new Error('Jumlah mutasi harus lebih besar dari 0.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.tanggal)) {
    throw new Error('Format tanggal mutasi tidak valid.');
  }
  if (input.jenis === 'Penyesuaian') {
    if (actor.role !== 'admin') {
      throw new Error('Mutasi Penyesuaian hanya boleh dicatat oleh Admin.');
    }
    if (!input.arah_penyesuaian) {
      throw new Error('Arah penyesuaian (Tambah/Kurang) wajib dipilih.');
    }
    if (!input.keterangan || !input.keterangan.trim()) {
      throw new Error('Keterangan wajib diisi untuk mutasi Penyesuaian.');
    }
  }

  const res = await apiFetch<{ id: string }>('/api/mutasi', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return res.id;
}

export async function ubahStatusArsipAtauEditMutasi(
  mutasiId: string,
  action: 'edit' | 'arsip' | 'pulihkan' | 'hapus',
  actor: UserProfile,
  editValues?: Partial<
    Pick<MutasiInventaris, 'jenis' | 'jumlah' | 'arah_penyesuaian' | 'tanggal' | 'keterangan'>
  >
): Promise<void> {
  if (actor.role !== 'admin') {
    throw new Error(
      'Hanya Admin yang diizinkan mengubah, mengarsipkan, memulihkan, atau menghapus mutasi.'
    );
  }

  if (action === 'edit') {
    await apiFetch(`/api/mutasi/${encodeURIComponent(mutasiId)}`, {
      method: 'PATCH',
      body: JSON.stringify(editValues || {}),
    });
  } else if (action === 'arsip' || action === 'pulihkan') {
    await apiFetch(`/api/mutasi/${encodeURIComponent(mutasiId)}/archive`, {
      method: 'PATCH',
      body: JSON.stringify({ diarsipkan: action === 'arsip' }),
    });
  } else {
    await apiFetch(`/api/mutasi/${encodeURIComponent(mutasiId)}`, {
      method: 'DELETE',
    });
  }
}
