import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { sendPasswordResetEmail } from 'firebase/auth';
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Database,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  HardDrive,
  KeyRound,
  Plus,
  RefreshCw,
  Trash2,
  Undo2,
  Users,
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
  const { profile, settings, setActivePage, pushToast } = useApp();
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
          <option value="hapus">hapus</option>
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

      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 text-xs">
        <div className="flex flex-wrap items-center gap-2 text-slate-600 dark:text-slate-300">
          <Clock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          {settings.riwayat_auto_cleanup_enabled ? (
            <span>
              <strong>Hapus Otomatis Aktif:</strong> log lebih lama dari{' '}
              <strong>{settings.riwayat_retention_days} hari</strong> dibersihkan tiap{' '}
              <strong>{settings.riwayat_cleanup_interval_hours} jam</strong>.
            </span>
          ) : (
            <span>
              Hapus riwayat otomatis terjadwal sedang <strong>nonaktif</strong>.
            </span>
          )}
          {settings.riwayat_last_cleanup && (
            <span className="font-mono text-[11px] text-slate-500">
              · Terakhir: {settings.riwayat_last_cleanup.at} WITA (
              {settings.riwayat_last_cleanup.deletedCount} dihapus)
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => setActivePage('pengaturan')}
          className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-medium hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
        >
          Atur Jadwal Hapus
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

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

const APPS_SCRIPT_TEMPLATE = `/**
 * Google Apps Script Web App untuk aplikasi Malahotspot:
 * 1. Sinkronisasi satu arah (Cloud SQL -> Google Sheets) mode retentif via kolom 'id'.
 * 2. Penyimpanan foto terkompresi ke Google Drive (15 GB gratis) di folder 'Malahotspot Foto'.
 */
function getOrCreateFolder_(parent, name) {
  var iter = parent.getFoldersByName(name);
  if (iter.hasNext()) return iter.next();
  return parent.createFolder(name);
}

function getMediaRootFolder_() {
  var customFolderId = PropertiesService.getScriptProperties().getProperty('DRIVE_FOLDER_ID') || '';
  if (customFolderId) {
    return DriveApp.getFolderById(customFolderId.trim());
  }
  return getOrCreateFolder_(DriveApp.getRootFolder(), 'Malahotspot Foto');
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  try {
    var payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var expectedToken = PropertiesService.getScriptProperties().getProperty('SYNC_TOKEN') || '';
    var incomingToken = payload.token || '';
    if (!expectedToken || incomingToken !== expectedToken) {
      return jsonOut_({ ok: false, error: 'Unauthorized' });
    }

    var action = String(payload.action || '');

    if (action === 'testDrive') {
      var root = getMediaRootFolder_();
      return jsonOut_({
        ok: true,
        driveOk: true,
        message: 'Koneksi Google Drive aktif (Folder: ' + root.getName() + ').',
      });
    }

    if (action === 'uploadMedia') {
      var allowedFolders = {
        pelanggan: true,
        perbaikan: true,
        inventaris_perangkat: true,
        komentar: true,
        pesan: true,
        pengumuman: true,
        branding: true,
      };
      var folderName = String(payload.folder || 'lainnya').trim();
      if (!allowedFolders[folderName]) folderName = 'lainnya';
      var rootFolder = getMediaRootFolder_();
      var subFolder = getOrCreateFolder_(rootFolder, folderName);
      var bytes = Utilities.base64Decode(String(payload.dataBase64 || ''));
      var mimeType = String(payload.mimeType || 'image/webp');
      var fileName = String(payload.fileName || 'foto.webp').replace(/[\\/:*?"<>|\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
      var blob = Utilities.newBlob(bytes, mimeType, fileName);
      var created = subFolder.createFile(blob);
      return jsonOut_({ ok: true, fileId: created.getId() });
    }

    if (action === 'getMedia') {
      var getFileId = String(payload.fileId || '').trim();
      if (!getFileId) return jsonOut_({ ok: false, error: 'Missing fileId' });
      var targetFile = DriveApp.getFileById(getFileId);
      if (targetFile.isTrashed()) return jsonOut_({ ok: false, error: 'File trashed' });
      var blobData = targetFile.getBlob();
      return jsonOut_({
        ok: true,
        mimeType: blobData.getContentType() || 'image/webp',
        dataBase64: Utilities.base64Encode(blobData.getBytes()),
      });
    }

    if (action === 'renameMedia') {
      var renFileId = String(payload.fileId || '').trim();
      var renFileName = String(payload.fileName || '').replace(/[\\/:*?"<>|\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
      if (!renFileId || !renFileName) {
        return jsonOut_({ ok: false, error: 'Missing fileId or fileName' });
      }
      var renFile = DriveApp.getFileById(renFileId);
      if (!renFile.isTrashed()) {
        renFile.setName(renFileName);
      }
      return jsonOut_({ ok: true, renamed: true, fileName: renFileName });
    }

    if (action === 'deleteMedia') {
      var delFileId = String(payload.fileId || '').trim();
      if (delFileId) {
        DriveApp.getFileById(delFileId).setTrashed(true);
      }
      return jsonOut_({ ok: true });
    }

    if (payload.testOnly) {
      return jsonOut_({ ok: true, message: 'Koneksi Apps Script aktif.' });
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var modules = payload.modules || [];
    if (!modules.length) {
      return jsonOut_({ ok: true, status: 'skipped' });
    }

    modules.forEach(function (mod) {
      var sheetName = String(mod.nama || mod.koleksi).slice(0, 99);
      var sheet = ss.getSheetByName(sheetName);
      if (!sheet) {
        sheet = ss.insertSheet(sheetName);
      }
      var headers = mod.headers || [];
      var rows = mod.rows || [];
      if (!headers.length) return;

      var existingLastRow = sheet.getLastRow();
      var existingLastCol = sheet.getLastColumn();
      var currentHeaders = existingLastRow >= 1 && existingLastCol >= 1
        ? sheet.getRange(1, 1, 1, existingLastCol).getValues()[0]
        : [];

      // Pertahankan kolom tambahan buatan user di sebelah kanan header modul
      for (var c = 0; c < headers.length; c++) {
        if (currentHeaders[c] !== headers[c]) {
          sheet.getRange(1, c + 1).setValue(headers[c]);
        }
      }

      var idColIdx = headers.indexOf('id');
      if (idColIdx === -1) return;

      var idMap = {};
      if (existingLastRow > 1) {
        var idValues = sheet.getRange(2, idColIdx + 1, existingLastRow - 1, 1).getValues();
        for (var r = 0; r < idValues.length; r++) {
          var existingId = String(idValues[r][0] || '').trim();
          if (existingId) {
            idMap[existingId] = r + 2;
          }
        }
      }

      rows.forEach(function (row) {
        var rowId = String(row[idColIdx] || '').trim();
        if (!rowId) return;
        if (idMap[rowId]) {
          sheet.getRange(idMap[rowId], 1, 1, headers.length).setValues([row]);
        } else {
          sheet.appendRow(row);
        }
      });
    });

    return jsonOut_({ ok: true, synced: modules.length });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err) });
  }
}`;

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
  const [riwayatAutoCleanup, setRiwayatAutoCleanup] = useState(settings.riwayat_auto_cleanup_enabled);
  const [riwayatRetentionDays, setRiwayatRetentionDays] = useState(
    String(settings.riwayat_retention_days)
  );
  const [riwayatCleanupIntervalHours, setRiwayatCleanupIntervalHours] = useState(
    String(settings.riwayat_cleanup_interval_hours)
  );
  const [cleanupPreview, setCleanupPreview] = useState<{
    retentionDays: number;
    totalRows: number;
    eligibleCount: number;
  } | null>(null);
  const [loadingCleanupPreview, setLoadingCleanupPreview] = useState(false);
  const [runningCleanup, setRunningCleanup] = useState(false);
  const [confirmManualCleanup, setConfirmManualCleanup] = useState(false);

  const [newQrSecret, setNewQrSecret] = useState('');
  const [maskedQrSecret, setMaskedQrSecret] = useState('');
  const [clearQrSecret, setClearQrSecret] = useState(false);

  const [webhookUrl, setWebhookUrl] = useState('');
  const [newWebhookToken, setNewWebhookToken] = useState('');
  const [maskedToken, setMaskedToken] = useState('');
  const [driveEnabled, setDriveEnabled] = useState(false);
  const [testingDrive, setTestingDrive] = useState(false);
  const [migratingDrive, setMigratingDrive] = useState(false);
  const [migrateProgress, setMigrateProgress] = useState('');
  const [renamingDrive, setRenamingDrive] = useState(false);
  const [renameProgress, setRenameProgress] = useState('');
  const [showWebhookToken, setShowWebhookToken] = useState(false);
  const [showSheetsGuide, setShowSheetsGuide] = useState(true);
  const [copiedScript, setCopiedScript] = useState(false);

  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const [quotaData, setQuotaData] = useState<{
    projectId: string;
    database: {
      usedBytes: number | null;
      limitBytes: number;
      totalRows: number;
      tables: { modul: string; rows: number }[];
    };
    auth: {
      totalUsers: number;
      activeUsers: number;
      inactiveUsers: number;
      mauLimit: number;
    };
    storage: {
      trackedPhotoCount: number;
      cloudSqlPhotoCount?: number;
      drivePhotoCount?: number;
      driveEnabled?: boolean;
    };
    measuredAt: string;
  } | null>(null);
  const [loadingQuota, setLoadingQuota] = useState(false);
  const [showTableBreakdown, setShowTableBreakdown] = useState(false);

  useEffect(() => {
    setAppNama(settings.app_nama);
    setAppLogoUrl(settings.app_logo_url);
    setIntervalQr(String(settings.interval_qr));
    setJamBatasSiang(settings.jam_batas_siang);
    setJamTutupAbsen(settings.jam_tutup_absen);
    setIntervalSheets(String(settings.interval_sinkron_sheets));
    setRiwayatAutoCleanup(settings.riwayat_auto_cleanup_enabled);
    setRiwayatRetentionDays(String(settings.riwayat_retention_days));
    setRiwayatCleanupIntervalHours(String(settings.riwayat_cleanup_interval_hours));
  }, [settings]);

  const profileId = profile?.id ?? null;
  const profileRole = profile?.role ?? null;

  const loadSecretsMeta = useCallback(async () => {
    if (!profileId || profileRole !== 'admin') return;
    try {
      const res = await apiFetch<{
        qr?: { has_secret?: boolean; qr_secret_masked?: string };
        sheets?: { webhook_url?: string; has_token?: boolean; token_masked?: string };
        drive?: { enabled?: boolean };
      }>('/api/pengaturan/secrets');
      setMaskedQrSecret(res.qr?.qr_secret_masked || '');
      setWebhookUrl(res.sheets?.webhook_url || '');
      setMaskedToken(res.sheets?.token_masked || '');
      setDriveEnabled(Boolean(res.drive?.enabled));
    } catch {
      // Abaikan jika gagal memuat metadata rahasia
    }
  }, [profileId, profileRole]);

  const loadQuota = useCallback(async () => {
    if (!profileId || profileRole !== 'admin') return;
    setLoadingQuota(true);
    try {
      const res = await apiFetch<NonNullable<typeof quotaData>>('/api/pengaturan/quota');
      setQuotaData(res);
    } catch {
      // Abaikan jika gagal memuat kuota
    } finally {
      setLoadingQuota(false);
    }
  }, [profileId, profileRole]);

  const loadCleanupPreview = useCallback(
    async (daysRaw: string) => {
      if (!profileId || profileRole !== 'admin') return;
      const days = Math.max(7, Math.min(3650, Math.round(Number(daysRaw) || 90)));
      setLoadingCleanupPreview(true);
      try {
        const res = await apiFetch<{
          retentionDays: number;
          totalRows: number;
          eligibleCount: number;
        }>(`/api/riwayat/cleanup-preview?retentionDays=${days}`);
        setCleanupPreview(res);
      } catch {
        // Abaikan jika gagal memuat pratinjau pembersihan
      } finally {
        setLoadingCleanupPreview(false);
      }
    },
    [profileId, profileRole]
  );

  useEffect(() => {
    void loadSecretsMeta();
    void loadQuota();
  }, [loadSecretsMeta, loadQuota]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadCleanupPreview(riwayatRetentionDays);
    }, 250);
    return () => clearTimeout(timer);
  }, [riwayatRetentionDays, loadCleanupPreview]);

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
      const retentionDaysVal = Math.max(7, Math.min(3650, Math.round(Number(riwayatRetentionDays) || 90)));
      const cleanupHoursVal = Math.max(
        1,
        Math.min(720, Math.round(Number(riwayatCleanupIntervalHours) || 24))
      );

      await apiFetch('/api/pengaturan', {
        method: 'PUT',
        body: JSON.stringify({
          app_nama: appNama.trim() || 'Malahotspot',
          app_logo_url: finalLogo,
          interval_qr: String(qrSec),
          jam_batas_siang: jamBatasSiang || '12:00',
          jam_tutup_absen: jamTutupAbsen || '23:59',
          interval_sinkron_sheets: String(sheetMin),
          riwayat_auto_cleanup_enabled: riwayatAutoCleanup,
          riwayat_retention_days: retentionDaysVal,
          riwayat_cleanup_interval_hours: cleanupHoursVal,
          ...(clearQrSecret
            ? { clear_qr_secret: true }
            : trimmedNewQr
              ? { qr_secret: trimmedNewQr }
              : {}),
          webhook_url: webhookUrl.trim(),
          ...(newWebhookToken.trim() ? { webhook_token: newWebhookToken.trim() } : {}),
          drive_enabled: driveEnabled,
        }),
      });

      setNewQrSecret('');
      setClearQrSecret(false);
      setNewWebhookToken('');
      await Promise.all([
        loadSecretsMeta(),
        loadQuota(),
        loadCleanupPreview(String(retentionDaysVal)),
        refreshData(true),
      ]);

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

  const handleRunManualRiwayatCleanup = async () => {
    const retentionDaysVal = Math.max(
      7,
      Math.min(3650, Math.round(Number(riwayatRetentionDays) || 90))
    );
    setRunningCleanup(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        deletedCount: number;
        retentionDays: number;
        at: string;
        message: string;
      }>('/api/riwayat/cleanup', {
        method: 'POST',
        body: JSON.stringify({ retention_days: retentionDaysVal }),
      });
      setConfirmManualCleanup(false);
      await Promise.all([
        loadCleanupPreview(String(retentionDaysVal)),
        loadQuota(),
        refreshData(true),
      ]);
      pushToast({
        type: 'success',
        title: 'Pembersihan riwayat selesai',
        description: res.message,
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal membersihkan riwayat',
        description: toFriendlyIndonesianError(err),
      });
    } finally {
      setRunningCleanup(false);
    }
  };

  const handleTestDrive = async () => {
    setTestingDrive(true);
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>('/api/pengaturan/drive/test', {
        method: 'POST',
        timeoutMs: 90_000,
        body: JSON.stringify({
          webhook_url: webhookUrl.trim(),
          webhook_token: newWebhookToken.trim(),
        }),
      });
      pushToast({
        type: 'success',
        title: 'Akses Google Drive Aktif',
        description: res.message,
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Uji Google Drive gagal',
        description: toFriendlyIndonesianError(err),
      });
    } finally {
      setTestingDrive(false);
    }
  };

  const handleMigrateDrive = async () => {
    setMigratingDrive(true);
    setMigrateProgress('Menyiapkan pemindahan...');
    let totalMoved = 0;
    try {
      for (let step = 0; step < 200; step++) {
        const res = await apiFetch<{
          ok: boolean;
          migrated: number;
          failed: number;
          remaining: number;
          error?: string | null;
        }>('/api/pengaturan/drive/migrate', {
          method: 'POST',
          timeoutMs: 90_000,
        });
        totalMoved += res.migrated;
        setMigrateProgress(
          res.remaining > 0
            ? `Dipindahkan ${totalMoved} · sisa ${res.remaining}...`
            : `Selesai (${totalMoved} foto)`
        );
        if (!res.ok && res.error) {
          throw new Error(res.error);
        }
        if (res.remaining === 0 || res.migrated === 0) {
          break;
        }
      }
      await loadQuota();
      pushToast({
        type: 'success',
        title: 'Migrasi foto selesai',
        description:
          totalMoved > 0
            ? `${totalMoved} foto lama berhasil dipindahkan ke Google Drive dan ruang Cloud SQL dibebaskan.`
            : 'Tidak ada foto lama di Cloud SQL yang perlu dipindahkan.',
      });
    } catch (err) {
      await loadQuota();
      pushToast({
        type: 'error',
        title:
          totalMoved > 0
            ? `Sebagian dipindahkan (${totalMoved} foto), namun terhenti`
            : 'Gagal memindahkan foto ke Drive',
        description: toFriendlyIndonesianError(err),
      });
    } finally {
      setMigratingDrive(false);
      setMigrateProgress('');
    }
  };

  const handleRenameDrivePhotos = async () => {
    setRenamingDrive(true);
    setRenameProgress('Menyiapkan pembaruan nama...');
    let totalRenamed = 0;
    let offset = 0;
    try {
      for (let step = 0; step < 200; step++) {
        const res = await apiFetch<{
          ok: boolean;
          renamed: number;
          skipped: number;
          total: number;
          nextOffset: number | null;
          remaining: number;
        }>('/api/pengaturan/drive/rename-existing', {
          method: 'POST',
          timeoutMs: 90_000,
          body: JSON.stringify({ offset }),
        });
        totalRenamed += res.renamed;
        setRenameProgress(
          res.remaining > 0
            ? `Diperbarui ${totalRenamed} · sisa ${res.remaining}...`
            : `Selesai (${totalRenamed} foto)`
        );
        if (res.nextOffset === null) {
          break;
        }
        offset = res.nextOffset;
      }
      pushToast({
        type: 'success',
        title: 'Nama foto Drive diperbarui',
        description:
          totalRenamed > 0
            ? `${totalRenamed} foto di Google Drive berhasil dinamai sesuai Nama - Alamat.`
            : 'Tidak ada foto pelanggan/perbaikan/perangkat di Google Drive yang perlu diubah.',
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title:
          totalRenamed > 0
            ? `Sebagian diperbarui (${totalRenamed} foto), namun terhenti`
            : 'Gagal memperbarui nama foto Drive',
        description: toFriendlyIndonesianError(err),
      });
    } finally {
      setRenamingDrive(false);
      setRenameProgress('');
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

  const dbUsedBytes = quotaData?.database.usedBytes ?? null;
  const dbLimitBytes = quotaData?.database.limitBytes || 1024 * 1024 * 1024;
  const dbPercent =
    dbUsedBytes !== null && dbLimitBytes > 0
      ? Math.min(100, (dbUsedBytes / dbLimitBytes) * 100)
      : 0;
  const dbUsedMb =
    dbUsedBytes !== null ? (dbUsedBytes / (1024 * 1024)).toFixed(2) : '-';
  const dbLimitMb = Math.round(dbLimitBytes / (1024 * 1024));
  const authPercent = quotaData
    ? Math.min(100, (quotaData.auth.totalUsers / quotaData.auth.mauLimit) * 100)
    : 0;
  const quotaProjectId = quotaData?.projectId || 'skilled-space-m91ww';

  return (
    <div className="max-w-3xl space-y-6">
      {/* Monitoring Kuota Free Tier (Khusus Admin) */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold">Monitoring Kuota Free Tier</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Pantau kapasitas database &amp; pengguna langsung dari aplikasi. Pemakaian Compute Units
              &amp; bandwidth resmi dapat dicek melalui Console Google.
            </p>
          </div>
          <button
            type="button"
            disabled={loadingQuota}
            onClick={() => void loadQuota()}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingQuota ? 'animate-spin' : ''}`} />
            Muat Ulang
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          {/* 1. Database Cloud SQL */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span className="font-medium text-slate-700 dark:text-slate-300 inline-flex items-center gap-1.5">
                <Database className="w-3.5 h-3.5 text-sky-600" />
                Database SQL
              </span>
              <span className="font-mono">
                {dbUsedBytes !== null ? `${dbPercent.toFixed(2)}%` : '-'}
              </span>
            </div>
            <div className="text-sm font-semibold font-mono tabular-nums">
              {dbUsedMb} MB{' '}
              <span className="text-xs font-normal text-slate-500">/ {dbLimitMb} MB</span>
            </div>
            <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  dbPercent >= 90
                    ? 'bg-rose-500'
                    : dbPercent >= 70
                    ? 'bg-amber-500'
                    : 'bg-emerald-500'
                }`}
                style={{ width: `${dbUsedBytes ? Math.max(1.5, dbPercent) : 0}%` }}
              />
            </div>
            <p className="text-[11px] text-slate-500">
              Total {quotaData ? quotaData.database.totalRows.toLocaleString('id-ID') : '-'} baris
              data tersimpan (batas gratis 1 GB).
            </p>
          </div>

          {/* 2. Akun Pengguna (Firebase Auth) */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span className="font-medium text-slate-700 dark:text-slate-300 inline-flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-sky-600" />
                Akun Login
              </span>
              <span className="font-mono">
                {quotaData ? `${authPercent.toFixed(3)}%` : '-'}
              </span>
            </div>
            <div className="text-sm font-semibold font-mono tabular-nums">
              {quotaData ? quotaData.auth.totalUsers.toLocaleString('id-ID') : '-'}{' '}
              <span className="text-xs font-normal text-slate-500">/ 50.000 MAU</span>
            </div>
            <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-sky-500 transition-all"
                style={{
                  width: `${quotaData && quotaData.auth.totalUsers > 0 ? Math.max(1.5, authPercent) : 0}%`,
                }}
              />
            </div>
            <p className="text-[11px] text-slate-500">
              {quotaData
                ? `${quotaData.auth.activeUsers} aktif · ${quotaData.auth.inactiveUsers} nonaktif.`
                : 'Memuat jumlah akun...'}
            </p>
          </div>

          {/* 3. Lampiran Foto (Cloud SQL / Google Drive) */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span className="font-medium text-slate-700 dark:text-slate-300 inline-flex items-center gap-1.5">
                <HardDrive className="w-3.5 h-3.5 text-sky-600" />
                Penyimpanan Foto
              </span>
              <span className="font-mono text-[11px]">
                {quotaData?.storage.driveEnabled ? 'Google Drive 15 GB' : 'Cloud SQL 1 GB'}
              </span>
            </div>
            <div className="text-sm font-semibold font-mono tabular-nums">
              {quotaData ? quotaData.storage.trackedPhotoCount.toLocaleString('id-ID') : '-'}{' '}
              <span className="text-xs font-normal text-slate-500">foto tercatat</span>
            </div>
            <p className="text-[11px] text-slate-500 pt-1">
              {quotaData
                ? `${quotaData.storage.drivePhotoCount ?? 0} di Google Drive · ${quotaData.storage.cloudSqlPhotoCount ?? 0} di Cloud SQL.`
                : 'Memuat ringkasan foto...'}
            </p>
            {(quotaData?.storage.cloudSqlPhotoCount ?? 0) > 0 && (
              <button
                type="button"
                disabled={migratingDrive || !quotaData?.storage.driveEnabled}
                onClick={() => void handleMigrateDrive()}
                title={
                  quotaData?.storage.driveEnabled
                    ? 'Pindahkan semua foto lama di Cloud SQL ke Google Drive tanpa merusak tautan foto'
                    : 'Aktifkan dan simpan Google Drive terlebih dahulu'
                }
                className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 text-[11px] font-medium hover:bg-emerald-100/70 dark:hover:bg-emerald-900/40 disabled:opacity-50"
              >
                {migratingDrive
                  ? migrateProgress || 'Memindahkan ke Drive...'
                  : `Pindahkan ${quotaData?.storage.cloudSqlPhotoCount} Foto Lama ke Drive`}
              </button>
            )}
            {(quotaData?.storage.drivePhotoCount ?? 0) > 0 && quotaData?.storage.driveEnabled && (
              <button
                type="button"
                disabled={renamingDrive || migratingDrive}
                onClick={() => void handleRenameDrivePhotos()}
                title="Ubah nama foto yang sudah ada di Google Drive menjadi format Nama - Alamat (butuh kode Apps Script terbaru)"
                className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 text-sky-700 dark:text-sky-300 text-[11px] font-medium hover:bg-sky-100/70 dark:hover:bg-sky-900/40 disabled:opacity-50"
              >
                {renamingDrive
                  ? renameProgress || 'Memperbarui nama foto...'
                  : 'Perbarui Nama Foto Drive (Nama - Alamat)'}
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setShowTableBreakdown((v) => !v)}
            className="text-xs font-medium text-slate-700 dark:text-slate-300 inline-flex items-center gap-1 hover:underline"
          >
            {showTableBreakdown ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
            {showTableBreakdown
              ? 'Sembunyikan Rincian Baris per Modul'
              : 'Lihat Rincian Baris per Modul'}
          </button>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <a
              href={`https://console.firebase.google.com/project/${encodeURIComponent(quotaProjectId)}/usage`}
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
            >
              Firebase Usage
              <ExternalLink className="w-3 h-3" />
            </a>
            <a
              href={`https://console.firebase.google.com/project/${encodeURIComponent(quotaProjectId)}/storage`}
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
            >
              Storage Bucket
              <ExternalLink className="w-3 h-3" />
            </a>
            <a
              href={`https://console.cloud.google.com/sql/instances?project=${encodeURIComponent(quotaProjectId)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
            >
              Cloud SQL Console
              <ExternalLink className="w-3 h-3" />
            </a>
            <a
              href={`https://console.cloud.google.com/iam-admin/quotas?project=${encodeURIComponent(quotaProjectId)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
            >
              Google Cloud Quotas
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>

        {showTableBreakdown && quotaData && (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
            {quotaData.database.tables.map((t) => (
              <div
                key={t.modul}
                className="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs"
              >
                <span className="text-slate-600 dark:text-slate-300 truncate pr-2">{t.modul}</span>
                <span className="font-mono font-semibold tabular-nums">
                  {t.rows.toLocaleString('id-ID')}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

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
              <h3 className="text-base font-semibold">
                Sinkronisasi Google Sheets &amp; Penyimpanan Foto Google Drive
              </h3>
              <p className="text-xs text-slate-500">
                Ekspor otomatis ke Google Sheets serta opsi menyimpan semua foto baru ke Google Drive
                (15 GB gratis) via satu Apps Script Web App.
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

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="block text-xs font-medium">
                Webhook Token Rahasia (SHEETS_WEBHOOK_TOKEN){' '}
                {maskedToken && (
                  <span className="font-mono text-emerald-600 dark:text-emerald-400">
                    (Tersimpan: {maskedToken})
                  </span>
                )}
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setNewWebhookToken(generateRandomQrSecret());
                    setShowWebhookToken(true);
                  }}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  Buat Token Acak
                </button>
                {newWebhookToken.trim() && (
                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await copyTextSafe(newWebhookToken.trim());
                      pushToast(
                        ok
                          ? { type: 'success', title: 'Token baru disalin ke clipboard.' }
                          : { type: 'error', title: 'Gagal menyalin otomatis. Silakan salin manual dari kotak input.' }
                      );
                    }}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium inline-flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Copy className="w-3 h-3" />
                    Salin Token
                  </button>
                )}
              </div>
            </div>
            <div className="relative">
              <input
                type={showWebhookToken ? 'text' : 'password'}
                value={newWebhookToken}
                onChange={(e) => setNewWebhookToken(e.target.value)}
                placeholder={
                  maskedToken
                    ? 'Kosongkan jika tidak mengubah token tersimpan'
                    : 'Masukkan token rahasia webhook (sama dengan SYNC_TOKEN di Apps Script)...'
                }
                className="w-full pl-3 pr-10 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <button
                type="button"
                onClick={() => setShowWebhookToken((v) => !v)}
                aria-label={showWebhookToken ? 'Sembunyikan token' : 'Tampilkan token'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                {showWebhookToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <label className="flex items-start gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={driveEnabled}
              onChange={(e) => setDriveEnabled(e.target.checked)}
              className="mt-0.5 rounded border-slate-300"
            />
            <div className="space-y-0.5 text-xs">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                Simpan Foto ke Google Drive (Gratis 15 GB via Apps Script)
              </div>
              <p className="text-slate-500">
                Jika dicentang, foto rumah pelanggan, perbaikan, inventaris, dan chat baru akan
                disimpan ke folder <span className="font-mono">Malahotspot Foto</span> di Google
                Drive Anda agar kuota 1 GB database SQL tetap hemat. Foto pelanggan otomatis dinamai{' '}
                <strong>Nama Pelanggan - Alamat</strong> (salin ulang &amp; deploy versi baru Apps
                Script agar spasi terbaca rapi dan fitur ubah nama foto lama aktif).
              </p>
            </div>
          </label>

          {settings.sheets_last_sync && (
            <div className="text-xs p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-0.5">
              <div>
                <span className="text-slate-500">Status Terakhir:</span>{' '}
                <strong className="uppercase">{settings.sheets_last_sync.status}</strong>{' '}
                {settings.sheets_last_sync.mode && (
                  <span className="text-slate-600 dark:text-slate-300 font-medium">
                    ({settings.sheets_last_sync.mode === 'auto' ? 'Otomatis Server' : 'Manual'})
                  </span>
                )}{' '}
                <span className="font-mono text-slate-500">({settings.sheets_last_sync.at} WITA)</span>
              </div>
              {settings.sheets_last_sync.message && (
                <p className="text-slate-600 dark:text-slate-400">{settings.sheets_last_sync.message}</p>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={syncing}
                onClick={() => handleSheetsAction(true)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                Uji Koneksi Sheets
              </button>
              <button
                type="button"
                disabled={testingDrive}
                onClick={() => void handleTestDrive()}
                className="px-3.5 py-2 rounded-lg border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
              >
                <HardDrive className={`w-3.5 h-3.5 ${testingDrive ? 'animate-pulse' : ''}`} />
                {testingDrive ? 'Menguji Drive...' : 'Uji Akses Drive'}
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
            <button
              type="button"
              onClick={() => setShowSheetsGuide((v) => !v)}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <BookOpen className="w-3.5 h-3.5 text-sky-600" />
              Panduan Spreadsheet &amp; Drive
              {showSheetsGuide ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          {showSheetsGuide && (
            <div className="rounded-xl border border-sky-200 dark:border-sky-900 bg-sky-50/50 dark:bg-sky-950/20 p-4 sm:p-5 space-y-4 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sky-200/70 dark:border-sky-900/70 pb-3">
                <div className="flex items-center gap-2 font-semibold text-sm text-slate-900 dark:text-slate-100">
                  <BookOpen className="w-4 h-4 text-sky-600 shrink-0" />
                  <span>Panduan Menautkan Google Spreadsheet &amp; Foto Google Drive (15 GB)</span>
                </div>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  Gratis · Tanpa OAuth Tambahan
                </span>
              </div>

              <ol className="space-y-3 list-decimal pl-4">
                <li>
                  <strong className="text-slate-900 dark:text-slate-100">
                    Buat File Google Spreadsheet Baru:
                  </strong>{' '}
                  Buka Google Sheets (<span className="font-mono">sheets.google.com</span>) lalu buat
                  spreadsheet kosong baru (misalnya bernama{' '}
                  <span className="font-mono">Rekap Operasional Malahotspot</span>). Anda{' '}
                  <strong>tidak perlu</strong> membuat tab sheet secara manual—skrip akan membuatkan
                  tab otomatis. Untuk foto, skrip juga otomatis membuat folder{' '}
                  <span className="font-mono">Malahotspot Foto</span> di Google Drive Anda.
                </li>

                <li>
                  <strong className="text-slate-900 dark:text-slate-100">
                    Pasang Kode di Google Apps Script:
                  </strong>{' '}
                  Di menu atas Google Spreadsheet, pilih{' '}
                  <strong>Ekstensi (Extensions) → Apps Script</strong>. Hapus seluruh isi bawaan di
                  editor (<span className="font-mono">Code.gs</span>), tempel kode di bawah ini, lalu
                  simpan (<span className="font-mono">Ctrl+S</span> / ikon disket).
                </li>

                <li>
                  <strong className="text-slate-900 dark:text-slate-100">
                    Tambahkan Token Keamanan (<span className="font-mono">SYNC_TOKEN</span>):
                  </strong>
                  <ul className="list-disc pl-4 mt-1 space-y-1 text-slate-600 dark:text-slate-400">
                    <li>
                      Di sidebar kiri editor Apps Script, klik ikon roda gigi{' '}
                      <strong>Setelan Proyek (Project Settings)</strong>.
                    </li>
                    <li>
                      Gulir ke bawah ke bagian <strong>Properti Skrip (Script Properties)</strong> →
                      klik <strong>Tambahkan properti skrip</strong>.
                    </li>
                    <li>
                      Isi <strong>Properti</strong> dengan <span className="font-mono">SYNC_TOKEN</span>{' '}
                      (huruf besar semua) dan isi <strong>Nilai</strong> dengan token rahasia Anda
                      (bisa pakai <strong>Buat Token Acak → Salin Token</strong> di form di atas).
                    </li>
                    <li>
                      <em>(Opsional)</em> Jika ingin menyimpan foto di folder Drive tertentu, tambah
                      properti <span className="font-mono">DRIVE_FOLDER_ID</span> berisi ID folder
                      Google Drive tujuan.
                    </li>
                  </ul>
                </li>

                <li>
                  <strong className="text-slate-900 dark:text-slate-100">
                    Deploy sebagai Aplikasi Web (Web App):
                  </strong>
                  <ul className="list-disc pl-4 mt-1 space-y-1 text-slate-600 dark:text-slate-400">
                    <li>
                      Klik tombol biru <strong>Terapkan (Deploy) → Deployment baru (New deployment)</strong>{' '}
                      di kanan atas.
                    </li>
                    <li>
                      Klik ikon roda gigi di sebelah <em>Pilih jenis</em> → pilih{' '}
                      <strong>Aplikasi web (Web app)</strong>.
                    </li>
                    <li>
                      <strong>Jalankan sebagai (Execute as):</strong> pilih{' '}
                      <strong>Saya (Me)</strong>.
                    </li>
                    <li>
                      <strong>Yang memiliki akses (Who has access):</strong> pilih{' '}
                      <strong>Siapa saja (Anyone)</strong>{' '}
                      <em>
                        (keamanan tetap dikunci oleh <span className="font-mono">SYNC_TOKEN</span>)
                      </em>
                      .
                    </li>
                    <li>
                      Klik <strong>Terapkan (Deploy)</strong> → <strong>Otorisasi akses → Tinjau
                      izin → Lanjutan (Advanced) → Buka proyek → Izinkan (Allow)</strong> agar izin
                      Sheets dan Google Drive aktif.
                    </li>
                    <li>
                      Salin <strong>URL Aplikasi Web</strong> yang berakhiran{' '}
                      <span className="font-mono">/exec</span>.
                    </li>
                  </ul>
                </li>

                <li>
                  <strong className="text-slate-900 dark:text-slate-100">
                    Hubungkan, Uji, &amp; Aktifkan Penyimpanan Foto Drive:
                  </strong>{' '}
                  Tempel URL <span className="font-mono">/exec</span> dan{' '}
                  <strong>Webhook Token Rahasia</strong> di atas, klik{' '}
                  <strong>Uji Koneksi Sheets</strong> dan <strong>Uji Akses Drive</strong>, lalu
                  centang <strong>Simpan Foto ke Google Drive</strong> dan klik{' '}
                  <strong>Simpan Semua Pengaturan</strong>.
                </li>
              </ol>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    Kode Apps Script (<span className="font-mono">Code.gs</span>)
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await copyTextSafe(APPS_SCRIPT_TEMPLATE);
                      if (ok) {
                        setCopiedScript(true);
                        pushToast({ type: 'success', title: 'Kode Apps Script berhasil disalin.' });
                        setTimeout(() => setCopiedScript(false), 2500);
                      } else {
                        pushToast({
                          type: 'error',
                          title: 'Gagal menyalin otomatis. Blok kode di bawah lalu salin manual (Ctrl+C).',
                        });
                      }
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-sky-600 text-white text-xs font-medium inline-flex items-center gap-1.5"
                  >
                    {copiedScript ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedScript ? 'Tersalin!' : 'Salin Kode Apps Script'}
                  </button>
                </div>
                <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 font-mono text-[11px] overflow-x-auto max-h-64 leading-normal border border-slate-800">
                  <code>{APPS_SCRIPT_TEMPLATE}</code>
                </pre>
              </div>

              <div className="rounded-lg bg-white/80 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 p-3 space-y-1 text-[11px] text-slate-600 dark:text-slate-400">
                <p className="font-semibold text-slate-800 dark:text-slate-200">
                  Catatan Penting &amp; Pemecahan Masalah:
                </p>
                <ul className="list-disc pl-4 space-y-0.5">
                  <li>
                    <strong>Mode Retentif:</strong> Data di Google Sheets dicocokkan melalui kolom{' '}
                    <span className="font-mono">id</span>. Baris lama tetap aman dan kolom tambahan
                    catatan Anda di sebelah kanan tabel tidak akan tertimpa.
                  </li>
                  <li>
                    <strong>Jika mengedit kode Apps Script nanti:</strong> wajib pilih{' '}
                    <em>Deploy → Kelola deployment → Edit (ikon pensil) → Versi baru → Deploy</em>{' '}
                    agar perubahan aktif.
                  </li>
                  <li>
                    <strong>Error Unauthorized:</strong> pastikan isi{' '}
                    <span className="font-mono">SYNC_TOKEN</span> di Script Properties Apps Script
                    sama persis dengan <strong>Webhook Token Rahasia</strong> (tanpa spasi di
                    awal/akhir).
                  </li>
                  <li>
                    <strong>Error status HTML / redirect:</strong> pastikan URL berakhiran{' '}
                    <span className="font-mono">/exec</span> (bukan{' '}
                    <span className="font-mono">/dev</span>) dan akses disetel ke{' '}
                    <strong>Siapa saja (Anyone)</strong>.
                  </li>
                </ul>
              </div>
            </div>
          )}
        </div>

        <div className="border-t border-slate-200 dark:border-slate-800 pt-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold">Hapus Riwayat Audit Otomatis Berjadwal</h3>
              <p className="text-xs text-slate-500">
                Menjaga ukuran database tetap ringan dengan menghapus log audit lama secara berkala
                sesuai masa simpan yang Anda tentukan.
              </p>
            </div>
            <span className="text-xs font-mono text-slate-500">
              {riwayatAutoCleanup
                ? `Aktif (> ${Math.max(7, Math.min(3650, Math.round(Number(riwayatRetentionDays) || 90)))} hr)`
                : 'Nonaktif'}
            </span>
          </div>

          <label className="flex items-start gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={riwayatAutoCleanup}
              onChange={(e) => setRiwayatAutoCleanup(e.target.checked)}
              className="mt-0.5 rounded border-slate-300"
            />
            <div className="space-y-0.5 text-xs">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                Aktifkan Penghapusan Riwayat Otomatis Berjadwal
              </div>
              <p className="text-slate-500">
                Penjadwal server akan memeriksa secara berkala dan menghapus log pada menu{' '}
                <strong>Riwayat Audit</strong> yang umurnya melewati batas hari simpan.
              </p>
            </div>
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium">Simpan Log Riwayat Selama (hari)</label>
              <input
                type="number"
                min={7}
                max={3650}
                value={riwayatRetentionDays}
                onChange={(e) => {
                  setRiwayatRetentionDays(e.target.value);
                  setConfirmManualCleanup(false);
                }}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <div className="flex flex-wrap gap-1.5">
                {[30, 60, 90, 180, 365].map((daysOption) => (
                  <button
                    key={daysOption}
                    type="button"
                    onClick={() => {
                      setRiwayatRetentionDays(String(daysOption));
                      setConfirmManualCleanup(false);
                    }}
                    className={`px-2 py-0.5 rounded-md border text-[11px] font-mono ${
                      Number(riwayatRetentionDays) === daysOption
                        ? 'border-sky-500 bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {daysOption} hr
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium">Jadwal Pengecekan Otomatis</label>
              <select
                value={riwayatCleanupIntervalHours}
                onChange={(e) => setRiwayatCleanupIntervalHours(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="12">Setiap 12 Jam</option>
                <option value="24">Setiap Hari (24 Jam)</option>
                <option value="72">Setiap 3 Hari (72 Jam)</option>
                <option value="168">Setiap Minggu (7 Hari)</option>
                <option value="720">Setiap Bulan (30 Hari)</option>
              </select>
              <p className="text-[11px] text-slate-500">
                Minimal masa simpan adalah 7 hari agar aktivitas audit terbaru tetap terjaga.
              </p>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="text-slate-700 dark:text-slate-200 font-medium">
                  {loadingCleanupPreview ? (
                    'Menghitung log riwayat lama...'
                  ) : cleanupPreview ? (
                    <>
                      Saat ini ada{' '}
                      <strong className="font-mono">
                        {cleanupPreview.eligibleCount.toLocaleString('id-ID')}
                      </strong>{' '}
                      dari{' '}
                      <strong className="font-mono">
                        {cleanupPreview.totalRows.toLocaleString('id-ID')}
                      </strong>{' '}
                      log riwayat yang lebih lama dari {cleanupPreview.retentionDays} hari.
                    </>
                  ) : (
                    'Pratinjau log riwayat belum tersedia.'
                  )}
                </div>
                {settings.riwayat_last_cleanup && (
                  <div className="text-[11px] text-slate-500">
                    Pembersihan terakhir:{' '}
                    <span className="font-mono">{settings.riwayat_last_cleanup.at} WITA</span> (
                    {settings.riwayat_last_cleanup.mode === 'auto' ? 'Otomatis' : 'Manual'} ·{' '}
                    {settings.riwayat_last_cleanup.deletedCount.toLocaleString('id-ID')} dihapus)
                    {settings.riwayat_last_cleanup.message
                      ? ` — ${settings.riwayat_last_cleanup.message}`
                      : ''}
                  </div>
                )}
              </div>

              {!confirmManualCleanup ? (
                <button
                  type="button"
                  disabled={runningCleanup || loadingCleanupPreview || (cleanupPreview?.eligibleCount ?? 0) === 0}
                  onClick={() => setConfirmManualCleanup(true)}
                  className="px-3 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50 whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Bersihkan Log Lama Sekarang
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    Hapus {cleanupPreview?.eligibleCount ?? 0} log lama secara permanen?
                  </span>
                  <button
                    type="button"
                    disabled={runningCleanup}
                    onClick={() => void handleRunManualRiwayatCleanup()}
                    className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-xs font-medium hover:bg-rose-700 disabled:opacity-50"
                  >
                    {runningCleanup ? 'Menghapus...' : 'Ya, Hapus Sekarang'}
                  </button>
                  <button
                    type="button"
                    disabled={runningCleanup}
                    onClick={() => setConfirmManualCleanup(false)}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Batal
                  </button>
                </div>
              )}
            </div>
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
