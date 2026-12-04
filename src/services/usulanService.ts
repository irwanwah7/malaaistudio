import { apiFetch } from './firebaseClient';
import type { ModulUsulan, UserProfile, UsulanPerubahan } from '../types/malahotspot';

export async function ajukanUsulanPerubahan(params: {
  modul: ModulUsulan;
  record_id: string;
  record_label: string;
  nilai_lama: Record<string, unknown>;
  nilai_usulan: Record<string, unknown>;
  actor: UserProfile;
}): Promise<string> {
  const res = await apiFetch<{ id: string }>('/api/usulan', {
    method: 'POST',
    body: JSON.stringify({
      modul: params.modul,
      record_id: params.record_id,
      record_label: params.record_label,
      nilai_lama: params.nilai_lama,
      nilai_usulan: params.nilai_usulan,
    }),
  });
  return res.id;
}

export async function tarikUsulan(usulan: UsulanPerubahan, actor: UserProfile): Promise<void> {
  if (usulan.status !== 'Menunggu') {
    throw new Error('Hanya usulan berstatus Menunggu yang dapat ditarik.');
  }
  if (usulan.pemohon_id !== actor.id) {
    throw new Error('Hanya pemohon yang dapat menarik usulan miliknya.');
  }
  await apiFetch(`/api/usulan/${encodeURIComponent(usulan.id)}/tarik`, {
    method: 'POST',
  });
}

export async function putuskanUsulan(params: {
  usulan: UsulanPerubahan;
  keputusan: 'Disetujui' | 'Ditolak';
  nilaiDisetujui?: Record<string, unknown>;
  alasanTolak?: string;
  actor: UserProfile;
}): Promise<void> {
  if (params.actor.role !== 'admin') {
    throw new Error('Hanya Admin yang dapat menyetujui atau menolak usulan.');
  }
  if (params.keputusan === 'Ditolak' && (!params.alasanTolak || !params.alasanTolak.trim())) {
    throw new Error('Alasan penolakan wajib diisi.');
  }
  await apiFetch(`/api/usulan/${encodeURIComponent(params.usulan.id)}/putusan`, {
    method: 'POST',
    body: JSON.stringify({
      keputusan: params.keputusan,
      nilai_disetujui: params.nilaiDisetujui,
      alasan_tolak: params.alasanTolak,
    }),
  });
}
