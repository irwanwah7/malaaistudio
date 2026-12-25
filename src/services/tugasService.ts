import { apiFetch } from './firebaseClient';
import type {
  AppSettingsMap,
  MaterialDipakai,
  UserProfile,
} from '../types/malahotspot';

export function agregasiMaterial(items: MaterialDipakai[]): MaterialDipakai[] {
  const map = new Map<string, MaterialDipakai>();
  for (const item of items) {
    if (!item.barang_id || !Number.isFinite(item.jumlah) || item.jumlah <= 0) continue;
    const existing = map.get(item.barang_id);
    if (existing) {
      existing.jumlah = Math.round((existing.jumlah + item.jumlah) * 1000) / 1000;
    } else {
      map.set(item.barang_id, {
        barang_id: item.barang_id,
        nama_barang: item.nama_barang,
        satuan: item.satuan,
        jumlah: item.jumlah,
      });
    }
  }
  return Array.from(map.values());
}

export async function ambilTugasGangguanIdempoten(
  gangguanId: string,
  _actor: UserProfile,
  _settings: Pick<AppSettingsMap, 'jam_tutup_absen' | 'jam_batas_siang'>
): Promise<{ perbaikanId: string }> {
  return apiFetch<{ perbaikanId: string }>(
    `/api/layanan-gangguan/${encodeURIComponent(gangguanId)}/ambil-tugas`,
    { method: 'POST' }
  );
}

export interface OldDeviceUpdatePayload {
  id: string;
  kondisi: 'Baik' | 'Rusak';
}

export interface SimpanPerbaikanPayload {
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
  material: MaterialDipakai[];
  perangkat_ids: string[];
  perangkat_names: string[];
  sn_perangkat_baru?: string | null;
  old_device_updates?: OldDeviceUpdatePayload[];
}

export interface AutoLemburNotice {
  created: boolean;
  id?: string;
  tanggal?: string;
  jam_mulai?: string;
  jam_selesai?: string;
  durasi_jam?: number;
  keterangan?: string;
}

export async function simpanPerbaikanDenganSinkron(
  payload: SimpanPerbaikanPayload,
  _actor: UserProfile,
  _settings: Pick<AppSettingsMap, 'jam_tutup_absen' | 'jam_batas_siang'>,
  onAutoLembur?: (info: AutoLemburNotice) => void
): Promise<string> {
  if (payload.id) {
    const res = await apiFetch<{ ok: boolean; autoLembur?: AutoLemburNotice | null }>(
      `/api/perbaikan/${encodeURIComponent(payload.id)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    );
    if (res.autoLembur?.created) {
      onAutoLembur?.(res.autoLembur);
    }
    return payload.id;
  }
  const res = await apiFetch<{ id: string; autoLembur?: AutoLemburNotice | null }>('/api/perbaikan', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (res.autoLembur?.created) {
    onAutoLembur?.(res.autoLembur);
  }
  return res.id;
}

export interface SimpanPemasanganPayload {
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
  material: MaterialDipakai[];
  perangkat_ids: string[];
  perangkat_names: string[];
  sn_perangkat_baru?: string | null;
  old_device_updates?: OldDeviceUpdatePayload[];
}

export async function simpanPemasanganDenganSinkron(
  payload: SimpanPemasanganPayload,
  _actor: UserProfile,
  _settings: Pick<AppSettingsMap, 'jam_tutup_absen' | 'jam_batas_siang'>,
  onAutoLembur?: (info: AutoLemburNotice) => void
): Promise<string> {
  if (payload.id) {
    const res = await apiFetch<{ ok: boolean; autoLembur?: AutoLemburNotice | null }>(
      `/api/pemasangan/${encodeURIComponent(payload.id)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    );
    if (res.autoLembur?.created) {
      onAutoLembur?.(res.autoLembur);
    }
    return payload.id;
  }
  const res = await apiFetch<{ id: string; autoLembur?: AutoLemburNotice | null }>('/api/pemasangan', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (res.autoLembur?.created) {
    onAutoLembur?.(res.autoLembur);
  }
  return res.id;
}
