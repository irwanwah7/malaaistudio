import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { sendPasswordResetEmail } from 'firebase/auth';
import {
  AlertTriangle,
  Check,
  Edit3,
  KeyRound,
  Plus,
  RefreshCw,
  Undo2,
  X,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiFetch, auth, toFriendlyIndonesianError } from '../../services/firebaseClient';
import { jalankanSinkronSheetsManual } from '../../services/sheetsSyncService';
import { uploadValidatedPhoto } from '../../services/storageService';
import { putuskanUsulan, tarikUsulan } from '../../services/usulanService';
import { formatWitaReadable } from '../../utils/wita';
import { ModalShell, PaginationBar, PhotoUploadField, SearchInput, StatusText } from '../ui/DataTableControls';
import type {
  KondisiPerangkat,
  RiwayatItem,
  StatusUsulan,
  UserProfile,
  UserRole,
  UsulanPerubahan,
} from '../../types/malahotspot';

// ==================== 1. USULAN PERUBAHAN ====================
export function UsulanPerubahanPage() {
  const { profile, usulan, pushToast, markLocalMutation, refreshData } = useApp();
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [reviewItem, setReviewItem] = useState<UsulanPerubahan | null>(null);
  const [editedValues, setEditedValues] = useState<Record<string, unknown>>({});
  const [rejectReason, setRejectReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return usulan.filter((u) => {
      if (statusFilter && u.status !== statusFilter) return false;
      if (!q) return true;
      return (
        u.record_label.toLowerCase().includes(q) ||
        u.pemohon_nama.toLowerCase().includes(q) ||
        u.modul.toLowerCase().includes(q)
      );
    });
  }, [usulan, statusFilter, search]);

  if (!profile) return null;
  const isAdmin = profile.role === 'admin';
  const paginated = filtered.slice((page - 1) * 50, page * 50);

  const openReview = (u: UsulanPerubahan) => {
    setReviewItem(u);
    setEditedValues({ ...u.nilai_usulan });
    setRejectReason('');
  };

  const handleTarik = async (u: UsulanPerubahan) => {
    try {
      markLocalMutation('usulan:*');
      await tarikUsulan(u, profile);
      await refreshData(true);
      pushToast({ type: 'success', title: 'Usulan berhasil ditarik.' });
    } catch (err) {
      pushToast({ type: 'error', title: 'Gagal menarik usulan', description: toFriendlyIndonesianError(err) });
    }
  };

  const handleDecision = async (keputusan: 'Disetujui' | 'Ditolak') => {
    if (!reviewItem) return;
    setSubmitting(true);
    try {
      markLocalMutation('usulan:*');
      await putuskanUsulan({
        usulan: reviewItem,
        keputusan,
        nilaiDisetujui: keputusan === 'Disetujui' ? editedValues : undefined,
        alasanTolak: keputusan === 'Ditolak' ? rejectReason : undefined,
        actor: profile,
      });
      await refreshData(true);
      setReviewItem(null);
      pushToast({
        type: 'success',
        title: keputusan === 'Disetujui' ? 'Usulan disetujui & diterapkan.' : 'Usulan ditolak.',
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal memproses keputusan',
        description: toFriendlyIndonesianError(err),
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Cari modul, data sasaran, atau pemohon..."
        />
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
        >
          <option value="">Semua Status</option>
          <option value="Menunggu">Menunggu</option>
          <option value="Disetujui">Disetujui</option>
          <option value="Ditolak">Ditolak</option>
          <option value="Ditarik">Ditarik</option>
        </select>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-950 text-xs text-slate-500">
              <tr>
                <th className="text-left px-4 py-3 font-medium">Modul & Sasaran</th>
                <th className="text-left px-4 py-3 font-medium">Pemohon</th>
                <th className="text-left px-4 py-3 font-medium">Ringkasan Usulan</th>
                <th className="text-left px-4 py-3 font-medium">Status</th>
                <th className="text-left px-4 py-3 font-medium">Waktu (WITA)</th>
                <th className="text-right px-4 py-3 font-medium">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {paginated.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    Tidak ada usulan perubahan.
                  </td>
                </tr>
              ) : (
                paginated.map((u) => {
                  const toneMap: Record<StatusUsulan, 'warning' | 'success' | 'danger' | 'neutral'> = {
                    Menunggu: 'warning',
                    Disetujui: 'success',
                    Ditolak: 'danger',
                    Ditarik: 'neutral',
                  };
                  return (
                    <tr key={u.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3">
                        <div className="font-medium">{u.record_label}</div>
                        <div className="text-xs font-mono text-slate-500">{u.modul}</div>
                      </td>
                      <td className="px-4 py-3 text-xs">{u.pemohon_nama}</td>
                      <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300 max-w-xs">
                        {Object.entries(u.nilai_usulan)
                          .slice(0, 3)
                          .map(([k, v]) => `${k}: ${String(v ?? '-')}`)
                          .join(' · ')}
                        {u.alasan_tolak && (
                          <div className="text-rose-600 mt-1">Alasan: {u.alasan_tolak}</div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <StatusText label={u.status} tone={toneMap[u.status]} />
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-500">
                        {formatWitaReadable(u.created_at)}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                        {u.status === 'Menunggu' && u.pemohon_id === profile.id && (
                          <button
                            type="button"
                            onClick={() => handleTarik(u)}
                            className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-xs inline-flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Undo2 className="w-3.5 h-3.5" />
                            Tarik
                          </button>
                        )}
                        {isAdmin && u.status === 'Menunggu' && (
                          <button
                            type="button"
                            onClick={() => openReview(u)}
                            className="px-3 py-1 rounded bg-slate-900 dark:bg-sky-600 text-white text-xs font-medium whitespace-nowrap"
                          >
                            Tinjau
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <div className="px-4 pb-3">
          <PaginationBar page={page} totalItems={filtered.length} onPageChange={setPage} />
        </div>
      </div>

      {/* Modal Review Admin (Setujui / Edit-lalu-Setujui / Tolak) */}
      <ModalShell
        open={Boolean(reviewItem)}
        title={reviewItem ? `Tinjau Usulan · ${reviewItem.record_label}` : ''}
        onClose={() => setReviewItem(null)}
      >
        {reviewItem && (
          <div className="space-y-4">
            <div className="text-xs text-slate-500 flex flex-wrap gap-3">
              <span>Modul: {reviewItem.modul}</span>
              <span>·</span>
              <span>Pemohon: {reviewItem.pemohon_nama}</span>
            </div>

            <div className="space-y-3 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Perbandingan Nilai Lama vs Nilai Usulan (Admin dapat mengedit sebelum menyetujui)
              </p>
              {Object.keys(reviewItem.nilai_usulan).map((key) => {
                const oldVal = reviewItem.nilai_lama[key];
                const curVal = editedValues[key];
                return (
                  <div key={key} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                    <label className="sm:col-span-3 text-xs font-mono text-slate-500">{key}</label>
                    <div className="sm:col-span-4 text-xs bg-slate-50 dark:bg-slate-950 px-2.5 py-2 rounded border border-slate-200 dark:border-slate-800 truncate">
                      Lama: {String(oldVal ?? '-')}
                    </div>
                    <div className="sm:col-span-5">
                      {key === 'kondisi' && reviewItem.modul === 'inventaris_perangkat' ? (
                        <select
                          value={String(curVal ?? 'Baik')}
                          onChange={(e) =>
                            setEditedValues((prev) => ({
                              ...prev,
                              [key]: e.target.value as KondisiPerangkat,
                            }))
                          }
                          className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        >
                          <option value="Baik">Baik</option>
                          <option value="Terpasang">Terpasang</option>
                          <option value="Rusak">Rusak</option>
                          <option value="Nonaktif">Nonaktif</option>
                        </select>
                      ) : key === 'stok_minimum' ? (
                        <input
                          type="number"
                          min={0}
                          value={curVal === null || curVal === undefined ? '' : Number(curVal)}
                          onChange={(e) =>
                            setEditedValues((prev) => ({
                              ...prev,
                              [key]: e.target.value === '' ? null : Number(e.target.value),
                            }))
                          }
                          className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                      ) : (
                        <input
                          type="text"
                          value={String(curVal ?? '')}
                          onChange={(e) =>
                            setEditedValues((prev) => ({ ...prev, [key]: e.target.value }))
                          }
                          className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-3">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                Alasan Penolakan (wajib jika menolak usulan)
              </label>
              <input
                type="text"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Isi alasan jika usulan ditolak..."
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleDecision('Ditolak')}
                className="px-4 py-2 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 text-sm font-medium inline-flex items-center gap-1.5"
              >
                <X className="w-4 h-4" />
                Tolak
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleDecision('Disetujui')}
                className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-medium inline-flex items-center gap-1.5"
              >
                <Check className="w-4 h-4" />
                {submitting ? 'Memproses...' : 'Setujui & Terapkan'}
              </button>
            </div>
          </div>
        )}
      </ModalShell>
    </div>
  );
}

// ==================== 2. RIWAYAT AUDIT (ADMIN ONLY) ====================
export function RiwayatPage() {
  const { profile, pushToast } = useApp();
  const [items, setItems] = useState<RiwayatItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [modulFilter, setModulFilter] = useState('');
  const [aksiFilter, setAksiFilter] = useState('');
  const [page, setPage] = useState(1);
  const [riwayatLimit, setRiwayatLimit] = useState(200);

  const profileId = profile?.id ?? null;
  const profileRole = profile?.role ?? null;

  const fetchRiwayat = useCallback(async () => {
    if (!profileId || profileRole !== 'admin') return;
    setLoading(true);
    try {
      const res = await apiFetch<{ items: RiwayatItem[] }>(`/api/riwayat?limit=${riwayatLimit}`);
      setItems(res.items || []);
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal memuat riwayat',
        description: toFriendlyIndonesianError(err),
      });
    } finally {
      setLoading(false);
    }
  }, [profileId, profileRole, riwayatLimit, pushToast]);

  useEffect(() => {
    void fetchRiwayat();
  }, [fetchRiwayat]);

  const modulOptions = useMemo(() => {
    return Array.from(new Set(items.map((i) => i.modul))).sort();
  }, [items]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((r) => {
      if (modulFilter && r.modul !== modulFilter) return false;
      if (aksiFilter && r.aksi !== aksiFilter) return false;
      if (!q) return true;
      return (
        r.aktor_nama.toLowerCase().includes(q) ||
        r.modul.toLowerCase().includes(q) ||
        r.record_id.toLowerCase().includes(q) ||
        (r.catatan || '').toLowerCase().includes(q)
      );
    });
  }, [items, search, modulFilter, aksiFilter]);

  if (!profile || profile.role !== 'admin') {
    return <p className="text-sm text-rose-600">Halaman ini khusus Administrator.</p>;
  }

  const paginated = filtered.slice((page - 1) * 50, page * 50);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Cari aktor, record ID, atau catatan audit..."
        />
        <select
          value={modulFilter}
          onChange={(e) => {
            setModulFilter(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
        >
          <option value="">Semua Modul</option>
          {modulOptions.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <select
          value={aksiFilter}
          onChange={(e) => {
            setAksiFilter(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
        >
          <option value="">Semua Aksi</option>
          <option value="tambah">tambah</option>
          <option value="ubah">ubah</option>
          <option value="arsip">arsip</option>
          <option value="pulihkan">pulihkan</option>
          <option value="setujui">setujui</option>
          <option value="tolak">tolak</option>
          <option value="tarik">tarik</option>
          <option value="mutasi">mutasi</option>
          <option value="ambil_tugas">ambil_tugas</option>
          <option value="absen">absen</option>
        </select>
        <button
          type="button"
          onClick={() => void fetchRiwayat()}
          disabled={loading}
          className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Muat Ulang
        </button>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-950 text-xs text-slate-500">
              <tr>
                <th className="text-left px-4 py-3 font-medium">Waktu (WITA)</th>
                <th className="text-left px-4 py-3 font-medium">Aktor</th>
                <th className="text-left px-4 py-3 font-medium">Aksi & Modul</th>
                <th className="text-left px-4 py-3 font-medium">Catatan</th>
                <th className="text-left px-4 py-3 font-medium">Snapshot</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                    Memuat riwayat audit...
                  </td>
                </tr>
              ) : paginated.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                    Tidak ada log riwayat.
                  </td>
                </tr>
              ) : (
                paginated.map((r) => (
                  <tr key={r.id} className="align-top hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-mono text-xs whitespace-nowrap text-slate-500">
                      {formatWitaReadable(r.waktu)}
                    </td>
                    <td className="px-4 py-3 text-xs font-medium">{r.aktor_nama}</td>
                    <td className="px-4 py-3 text-xs">
                      <span className="font-semibold">{r.aksi}</span> ·{' '}
                      <span className="font-mono text-slate-500">{r.modul}</span>
                      <div className="font-mono text-[11px] text-slate-400">{r.record_id}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                      {r.catatan || '-'}
                    </td>
                    <td className="px-4 py-3 text-[11px] font-mono text-slate-500 max-w-sm">
                      {r.nilai_lama && (
                        <div className="truncate">Lama: {JSON.stringify(r.nilai_lama)}</div>
                      )}
                      {r.nilai_baru && (
                        <div className="truncate">Baru: {JSON.stringify(r.nilai_baru)}</div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="px-4 pb-3 flex flex-wrap items-center justify-between gap-2">
          <PaginationBar page={page} totalItems={filtered.length} onPageChange={setPage} />
          {items.length >= riwayatLimit && (
            <button
              type="button"
              onClick={() => setRiwayatLimit((prev) => prev + 200)}
              className="mt-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Muat 200 log lebih lama
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ==================== 3. KELOLA PENGGUNA (ADMIN ONLY) ====================
export function PenggunaPage() {
  const { profile, gangguan, pemasangan, perbaikan, pushToast, refreshData } = useApp();
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [createOpen, setCreateOpen] = useState(false);
  const [newNama, setNewNama] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newTelepon, setNewTelepon] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('teknisi');
  const [newPassword, setNewPassword] = useState('');
  const [creating, setCreating] = useState(false);

  const [editTarget, setEditTarget] = useState<UserProfile | null>(null);
  const [editNama, setEditNama] = useState('');
  const [editTelepon, setEditTelepon] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('teknisi');
  const [editAktif, setEditAktif] = useState(true);
  const [reassignMode, setReassignMode] = useState<'reassign' | 'clear'>('reassign');
  const [replacementId, setReplacementId] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const profileId = profile?.id ?? null;
  const profileRole = profile?.role ?? null;

  const loadUsers = useCallback(async () => {
    if (!profileId || profileRole !== 'admin') return;
    try {
      const res = await apiFetch<{ items: UserProfile[] }>('/api/users');
      setUsers((res.items || []).sort((a, b) => a.nama.localeCompare(b.nama, 'id')));
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal memuat daftar pengguna',
        description: toFriendlyIndonesianError(err),
      });
    }
  }, [profileId, profileRole, pushToast]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const activeOthers = useMemo(
    () => users.filter((u) => u.aktif && u.id !== editTarget?.id),
    [users, editTarget?.id]
  );

  const impactedTasks = useMemo(() => {
    if (!editTarget || editAktif || !editTarget.aktif) {
      return { gangguanList: [], pemasanganList: [], perbaikanList: [] };
    }
    const uid = editTarget.id;
    return {
      gangguanList: gangguan.filter(
        (g) =>
          !g.diarsipkan &&
          g.status !== 'Selesai' &&
          (g.ditugaskan_ke_id === uid || g.teknisi_pendamping_id === uid)
      ),
      pemasanganList: pemasangan.filter(
        (p) =>
          !p.diarsipkan &&
          p.status !== 'Selesai' &&
          (p.ditugaskan_ke_id === uid || p.teknisi_pendamping_id === uid)
      ),
      perbaikanList: perbaikan.filter(
        (r) =>
          !r.diarsipkan &&
          r.status !== 'Selesai' &&
          (r.teknisi_id === uid || r.teknisi_pendamping_id === uid)
      ),
    };
  }, [editTarget, editAktif, gangguan, pemasangan, perbaikan]);

  const totalImpacted =
    impactedTasks.gangguanList.length +
    impactedTasks.pemasanganList.length +
    impactedTasks.perbaikanList.length;

  const needsPerbaikanReplacement = useMemo(() => {
    if (!editTarget) return false;
    return impactedTasks.perbaikanList.some((r) => r.teknisi_id === editTarget.id);
  }, [impactedTasks.perbaikanList, editTarget]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (!q) return true;
      return (
        u.nama.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q)
      );
    });
  }, [users, search]);

  if (!profile || profile.role !== 'admin') {
    return <p className="text-sm text-rose-600">Halaman ini khusus Administrator.</p>;
  }

  const paginated = filtered.slice((page - 1) * 50, page * 50);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNama.trim() || !newEmail.trim() || newPassword.length < 6) {
      pushToast({ type: 'error', title: 'Nama, email, dan kata sandi (min 6 karakter) wajib diisi.' });
      return;
    }

    setCreating(true);
    try {
      await apiFetch('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          nama: newNama.trim(),
          email: newEmail.trim().toLowerCase(),
          telepon: newTelepon.trim() || null,
          role: newRole,
          password: newPassword,
        }),
      });
      await Promise.all([loadUsers(), refreshData(true)]);

      setCreateOpen(false);
      setNewNama('');
      setNewEmail('');
      setNewTelepon('');
      setNewPassword('');
      pushToast({ type: 'success', title: 'Akun pengguna baru berhasil dibuat.' });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal membuat akun pengguna',
        description: toFriendlyIndonesianError(err),
      });
    } finally {
      setCreating(false);
    }
  };

  const openEditUser = (u: UserProfile) => {
    setEditTarget(u);
    setEditNama(u.nama);
    setEditTelepon(u.telepon || '');
    setEditRole(u.role);
    setEditAktif(u.aktif);
    setReassignMode('reassign');
    const firstOther = users.find((x) => x.aktif && x.id !== u.id);
    setReplacementId(firstOther?.id || '');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget || !editNama.trim()) return;
    if (editTarget.id === profile.id && !editAktif) {
      pushToast({ type: 'error', title: 'Anda tidak dapat menonaktifkan akun Anda sendiri.' });
      return;
    }

    const deactivating = editTarget.aktif && !editAktif;
    if (deactivating && totalImpacted > 0) {
      if (reassignMode === 'reassign' && !replacementId) {
        pushToast({ type: 'error', title: 'Pilih teknisi pengganti untuk memindahkan tugas aktif.' });
        return;
      }
      if (reassignMode === 'clear' && needsPerbaikanReplacement && !replacementId) {
        pushToast({
          type: 'error',
          title: 'Tugas Perbaikan aktif membutuhkan teknisi utama pengganti.',
        });
        return;
      }
    }

    setSavingEdit(true);
    try {
      await apiFetch(`/api/users/${editTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          nama: editNama.trim(),
          telepon: editTelepon.trim() || null,
          role: editRole,
          aktif: editAktif,
          reassignMode,
          replacementId: replacementId || undefined,
        }),
      });
      await Promise.all([loadUsers(), refreshData(true)]);
      setEditTarget(null);
      pushToast({ type: 'success', title: 'Data pengguna berhasil diperbarui.' });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal memperbarui pengguna',
        description: toFriendlyIndonesianError(err),
      });
    } finally {
      setSavingEdit(false);
    }
  };

  const handleResetPassword = async (email: string) => {
    try {
      await sendPasswordResetEmail(auth, email);
      pushToast({ type: 'success', title: `Tautan atur ulang kata sandi dikirim ke ${email}.` });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal mengirim email reset sandi',
        description: toFriendlyIndonesianError(err),
      });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Cari nama, email, atau peran..."
        />
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-sky-600 text-white text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          Tambah Pengguna
        </button>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-950 text-xs text-slate-500">
              <tr>
                <th className="text-left px-4 py-3 font-medium">Nama</th>
                <th className="text-left px-4 py-3 font-medium">Email & Telepon</th>
                <th className="text-left px-4 py-3 font-medium">Peran</th>
                <th className="text-left px-4 py-3 font-medium">Status</th>
                <th className="text-right px-4 py-3 font-medium">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {paginated.map((u) => (
                <tr key={u.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-3 font-medium">{u.nama}</td>
                  <td className="px-4 py-3 text-xs">
                    <div>{u.email}</div>
                    <div className="text-slate-500 font-mono">{u.telepon || '-'}</div>
                  </td>
                  <td className="px-4 py-3 text-xs capitalize">{u.role}</td>
                  <td className="px-4 py-3">
                    <StatusText label={u.aktif ? 'Aktif' : 'Nonaktif'} tone={u.aktif ? 'success' : 'danger'} />
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                    <button
                      type="button"
                      onClick={() => handleResetPassword(u.email)}
                      title="Kirim email atur ulang kata sandi"
                      className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditUser(u)}
                      title="Edit pengguna"
                      className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="px-4 pb-3">
          <PaginationBar page={page} totalItems={filtered.length} onPageChange={setPage} />
        </div>
      </div>

      {/* Modal Tambah Pengguna */}
      <ModalShell open={createOpen} title="Tambah Akun Pengguna" onClose={() => setCreateOpen(false)} maxWidth="max-w-lg">
        <form onSubmit={handleCreateUser} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Nama Lengkap *</label>
              <input
                type="text"
                required
                value={newNama}
                onChange={(e) => setNewNama(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Peran *</label>
              <select
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as UserRole)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="teknisi">Teknisi</option>
                <option value="admin">Admin</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Email Login *</label>
              <input
                type="email"
                required
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">No. Telepon / WA</label>
              <input
                type="text"
                value={newTelepon}
                onChange={(e) => setNewTelepon(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Kata Sandi Awal (min. 6 karakter) *</label>
            <input
              type="password"
              required
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={creating}
              className="px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 dark:bg-sky-600 text-white disabled:opacity-50"
            >
              {creating ? 'Membuat...' : 'Buat Akun'}
            </button>
          </div>
        </form>
      </ModalShell>

      {/* Modal Edit Pengguna & Penonaktifan Aman */}
      <ModalShell
        open={Boolean(editTarget)}
        title={editTarget ? `Edit Pengguna · ${editTarget.nama}` : ''}
        onClose={() => setEditTarget(null)}
        maxWidth="max-w-lg"
      >
        {editTarget && (
          <form onSubmit={handleSaveEdit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Nama *</label>
                <input
                  type="text"
                  required
                  value={editNama}
                  onChange={(e) => setEditNama(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Telepon</label>
                <input
                  type="text"
                  value={editTelepon}
                  onChange={(e) => setEditTelepon(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Peran</label>
                <select
                  value={editRole}
                  onChange={(e) => setEditRole(e.target.value as UserRole)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="teknisi">Teknisi</option>
                  <option value="admin">Admin</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Status Akun</label>
                <select
                  value={editAktif ? 'aktif' : 'nonaktif'}
                  onChange={(e) => setEditAktif(e.target.value === 'aktif')}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="aktif">Aktif</option>
                  <option value="nonaktif">Nonaktif</option>
                </select>
              </div>
            </div>

            {editTarget.aktif && !editAktif && totalImpacted > 0 && (
              <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 space-y-3">
                <div className="flex items-start gap-2 text-xs text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">
                      Pengguna ini masih memiliki {totalImpacted} tugas aktif belum selesai!
                    </p>
                    <p className="mt-0.5">
                      Gangguan: {impactedTasks.gangguanList.length} · Pemasangan:{' '}
                      {impactedTasks.pemasanganList.length} · Perbaikan:{' '}
                      {impactedTasks.perbaikanList.length}
                    </p>
                  </div>
                </div>

                <div className="space-y-2 text-xs">
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="reassignMode"
                      checked={reassignMode === 'reassign'}
                      onChange={() => setReassignMode('reassign')}
                    />
                    <span>Pindahkan semua tugas aktif ke teknisi pengganti</span>
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="reassignMode"
                      checked={reassignMode === 'clear'}
                      onChange={() => setReassignMode('clear')}
                    />
                    <span>
                      Kosongkan penugasan Gangguan & Pemasangan (Perbaikan tetap butuh pengganti)
                    </span>
                  </label>
                </div>

                {(reassignMode === 'reassign' || needsPerbaikanReplacement) && (
                  <div>
                    <label className="block text-xs font-medium mb-1">Teknisi Pengganti *</label>
                    <select
                      required
                      value={replacementId}
                      onChange={(e) => setReplacementId(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="">-- Pilih Pengganti Aktif --</option>
                      {activeOthers.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.nama} ({o.role})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 dark:bg-sky-600 text-white disabled:opacity-50"
              >
                {savingEdit ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </form>
        )}
      </ModalShell>
    </div>
  );
}

// ==================== 4. PENGATURAN SISTEM & SHEETS (ADMIN ONLY) ====================
function generateRandomQrSecret(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function PengaturanPage() {
  const {
    profile,
    settings,
    pelanggan,
    gangguan,
    absen,
    perbaikan,
    perangkat,
    nonPerangkat,
    pemasangan,
    mutasi,
    lembur,
    usersPublic,
    pushToast,
    refreshData,
  } = useApp();

  const [appNama, setAppNama] = useState(settings.app_nama);
  const [appLogoUrl, setAppLogoUrl] = useState(settings.app_logo_url);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [intervalQr, setIntervalQr] = useState(String(settings.interval_qr));
  const [jamBatasSiang, setJamBatasSiang] = useState(settings.jam_batas_siang);
  const [jamTutupAbsen, setJamTutupAbsen] = useState(settings.jam_tutup_absen);
  const [intervalSheets, setIntervalSheets] = useState(String(settings.interval_sinkron_sheets));

  const [newQrSecret, setNewQrSecret] = useState('');
  const [maskedQrSecret, setMaskedQrSecret] = useState('');
  const [clearQrSecret, setClearQrSecret] = useState(false);

  const [webhookUrl, setWebhookUrl] = useState('');
  const [newWebhookToken, setNewWebhookToken] = useState('');
  const [maskedToken, setMaskedToken] = useState('');

  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    setAppNama(settings.app_nama);
    setAppLogoUrl(settings.app_logo_url);
    setIntervalQr(String(settings.interval_qr));
    setJamBatasSiang(settings.jam_batas_siang);
    setJamTutupAbsen(settings.jam_tutup_absen);
    setIntervalSheets(String(settings.interval_sinkron_sheets));
  }, [settings]);

  const profileId = profile?.id ?? null;
  const profileRole = profile?.role ?? null;

  const loadSecretsMeta = useCallback(async () => {
    if (!profileId || profileRole !== 'admin') return;
    try {
      const res = await apiFetch<{
        qr?: { has_secret?: boolean; qr_secret_masked?: string };
        sheets?: { webhook_url?: string; has_token?: boolean; token_masked?: string };
      }>('/api/pengaturan/secrets');
      setMaskedQrSecret(res.qr?.qr_secret_masked || '');
      setWebhookUrl(res.sheets?.webhook_url || '');
      setMaskedToken(res.sheets?.token_masked || '');
    } catch {
      // Abaikan jika gagal memuat metadata rahasia
    }
  }, [profileId, profileRole]);

  useEffect(() => {
    void loadSecretsMeta();
  }, [loadSecretsMeta]);

  if (!profile || profile.role !== 'admin') {
    return <p className="text-sm text-rose-600">Halaman ini khusus Administrator.</p>;
  }

  const handleSaveAll = async (e: React.FormEvent) => {
    e.preventDefault();

    const trimmedNewQr = newQrSecret.trim();
    if (!clearQrSecret && trimmedNewQr.length > 0 && trimmedNewQr.length < 16) {
      pushToast({
        type: 'error',
        title: 'QR_SECRET minimal 16 karakter',
        description: 'Gunakan tombol Buat Kunci Acak untuk membuat kunci aman secara otomatis.',
      });
      return;
    }

    setSaving(true);
    try {
      let finalLogo = appLogoUrl;
      if (logoFile) {
        const uploaded = await uploadValidatedPhoto('branding', 'logo', logoFile, true);
        finalLogo = uploaded.url;
        setAppLogoUrl(finalLogo);
        setLogoFile(null);
      }

      const qrSec = Math.max(10, Math.min(300, Number(intervalQr) || 30));
      const sheetMin = Math.max(1, Math.min(1440, Number(intervalSheets) || 5));

      await apiFetch('/api/pengaturan', {
        method: 'PUT',
        body: JSON.stringify({
          app_nama: appNama.trim() || 'Malahotspot',
          app_logo_url: finalLogo,
          interval_qr: String(qrSec),
          jam_batas_siang: jamBatasSiang || '12:00',
          jam_tutup_absen: jamTutupAbsen || '23:59',
          interval_sinkron_sheets: String(sheetMin),
          ...(clearQrSecret
            ? { clear_qr_secret: true }
            : trimmedNewQr
              ? { qr_secret: trimmedNewQr }
              : {}),
          webhook_url: webhookUrl.trim(),
          ...(newWebhookToken.trim() ? { webhook_token: newWebhookToken.trim() } : {}),
        }),
      });

      setNewQrSecret('');
      setClearQrSecret(false);
      setNewWebhookToken('');
      await Promise.all([loadSecretsMeta(), refreshData(true)]);

      pushToast({ type: 'success', title: 'Pengaturan berhasil disimpan.' });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal menyimpan pengaturan',
        description: toFriendlyIndonesianError(err),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSheetsAction = async (testOnly: boolean) => {
    setSyncing(true);
    try {
      const res = await jalankanSinkronSheetsManual({
        webhook_url: webhookUrl.trim(),
        webhook_token: newWebhookToken.trim(),
        testOnly,
        actorUid: profile.id,
        cachedData: {
          pelanggan,
          gangguan,
          absen,
          perbaikan,
          perangkat,
          nonPerangkat,
          pemasangan,
          mutasi,
          lembur,
          usersPublic,
        },
      });
      await refreshData(true);
      pushToast({
        type: res.status === 'success' ? 'success' : 'info',
        title: testOnly ? 'Hasil Uji Koneksi' : 'Hasil Sinkronisasi Sheets',
        description: res.message,
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Sinkronisasi Sheets gagal',
        description: toFriendlyIndonesianError(err),
      });
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <form
        onSubmit={handleSaveAll}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6"
      >
        <div className="space-y-4">
          <h3 className="text-base font-semibold">Identitas Aplikasi</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Nama Aplikasi</label>
              <input
                type="text"
                value={appNama}
                onChange={(e) => setAppNama(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <PhotoUploadField
                label="Logo Aplikasi (otomatis dikompres)"
                currentUrl={appLogoUrl}
                onFileSelected={(f) => setLogoFile(f)}
                onClear={() => {
                  setLogoFile(null);
                  setAppLogoUrl('');
                }}
              />
            </div>
          </div>
        </div>

        <div className="border-t border-slate-200 dark:border-slate-800 pt-5 space-y-4">
          <h3 className="text-base font-semibold">Aturan Absensi & QR (WITA)</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Interval Rotasi QR (detik)</label>
              <input
                type="number"
                min={10}
                max={300}
                value={intervalQr}
                onChange={(e) => setIntervalQr(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Batas Sesi Pagi / Siang</label>
              <input
                type="time"
                value={jamBatasSiang}
                onChange={(e) => setJamBatasSiang(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Jam Tutup Absen</label>
              <input
                type="time"
                value={jamTutupAbsen}
                onChange={(e) => setJamTutupAbsen(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Kunci Rahasia QR (QR_SECRET){' '}
                  {maskedQrSecret && !clearQrSecret ? (
                    <span className="font-mono text-emerald-600 dark:text-emerald-400">
                      (Tersimpan: {maskedQrSecret})
                    </span>
                  ) : (
                    <span className="text-slate-500 font-normal">
                      (Default server sementara)
                    </span>
                  )}
                </label>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Opsional di preview, wajib minimal 16 karakter untuk mengunci tanda tangan HMAC QR produksi.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setClearQrSecret(false);
                    setNewQrSecret(generateRandomQrSecret());
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  Buat Kunci Acak
                </button>
                {maskedQrSecret && !clearQrSecret && (
                  <button
                    type="button"
                    onClick={() => {
                      setClearQrSecret(true);
                      setNewQrSecret('');
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 text-xs whitespace-nowrap"
                  >
                    Reset Default
                  </button>
                )}
              </div>
            </div>
            <input
              type="password"
              value={newQrSecret}
              onChange={(e) => {
                setClearQrSecret(false);
                setNewQrSecret(e.target.value);
              }}
              placeholder={
                clearQrSecret
                  ? 'Akan direset ke kunci default server saat disimpan'
                  : maskedQrSecret
                  ? 'Kosongkan jika tidak mengubah QR_SECRET tersimpan'
                  : 'Masukkan minimal 16 karakter atau klik Buat Kunci Acak...'
              }
              className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
          </div>
        </div>

        <div className="border-t border-slate-200 dark:border-slate-800 pt-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold">Sinkronisasi Google Sheets (1 Arah)</h3>
              <p className="text-xs text-slate-500">
                Ekspor otomatis berbasis retensi ke Apps Script Web App tanpa menyertakan foto atau log chat.
              </p>
            </div>
            <span className="text-xs font-mono text-slate-500">
              Interval: {settings.interval_sinkron_sheets} mnt
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium mb-1">
                Webhook URL Apps Script (SHEETS_WEBHOOK_URL)
              </label>
              <input
                type="url"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="https://script.google.com/macros/s/.../exec"
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Interval Sinkron (menit)</label>
              <input
                type="number"
                min={1}
                max={1440}
                value={intervalSheets}
                onChange={(e) => setIntervalSheets(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">
              Webhook Token Rahasia (SHEETS_WEBHOOK_TOKEN){' '}
              {maskedToken && (
                <span className="font-mono text-emerald-600 dark:text-emerald-400">
                  (Tersimpan: {maskedToken})
                </span>
              )}
            </label>
            <input
              type="password"
              value={newWebhookToken}
              onChange={(e) => setNewWebhookToken(e.target.value)}
              placeholder={
                maskedToken
                  ? 'Kosongkan jika tidak mengubah token tersimpan'
                  : 'Masukkan token rahasia webhook...'
              }
              className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          {settings.sheets_last_sync && (
            <div className="text-xs p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-0.5">
              <div>
                <span className="text-slate-500">Status Terakhir:</span>{' '}
                <strong className="uppercase">{settings.sheets_last_sync.status}</strong>{' '}
                <span className="font-mono text-slate-500">({settings.sheets_last_sync.at} WITA)</span>
              </div>
              {settings.sheets_last_sync.message && (
                <p className="text-slate-600 dark:text-slate-400">{settings.sheets_last_sync.message}</p>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={syncing}
              onClick={() => handleSheetsAction(true)}
              className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              Uji Koneksi
            </button>
            <button
              type="button"
              disabled={syncing}
              onClick={() => handleSheetsAction(false)}
              className="px-3.5 py-2 rounded-lg border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-sky-50 dark:hover:bg-sky-950/40"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              Sinkronkan Sekarang
            </button>
          </div>
        </div>

        <div className="border-t border-slate-200 dark:border-slate-800 pt-4 flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 rounded-lg bg-slate-900 dark:bg-sky-600 text-white text-sm font-medium disabled:opacity-50"
          >
            {saving ? 'Menyimpan...' : 'Simpan Semua Pengaturan'}
          </button>
        </div>
      </form>
    </div>
  );
}
