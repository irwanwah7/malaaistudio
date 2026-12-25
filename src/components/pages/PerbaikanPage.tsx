import React, { useMemo, useState } from 'react';
import { Archive, ArchiveRestore, Edit3, Image as ImageIcon, MessageSquare, Plus } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiFetch, toFriendlyIndonesianError } from '../../services/firebaseClient';
import { uploadValidatedPhoto } from '../../services/storageService';
import { simpanPerbaikanDenganSinkron } from '../../services/tugasService';
import { sanitizeSafeHref } from '../../utils/mapsLinks';
import { getTodayWita } from '../../utils/wita';
import { TaskCommentsPanel } from '../communication/TaskCommentsPanel';
import { TaskMaterialDeviceEditor } from './TaskMaterialDeviceEditor';
import { ModalShell, PaginationBar, PhotoUploadField, SearchInput, StatusText } from '../ui/DataTableControls';
import { QuickPelangganSelect } from '../ui/QuickPelangganSelect';
import {
  clearOfflineDraft,
  formatDraftTimeWita,
  useOfflineDraftAutoSave,
} from '../../hooks/useOfflineDraft';
import type { MaterialDipakai, Perbaikan, StatusPerbaikan } from '../../types/malahotspot';

export function PerbaikanPage() {
  const {
    profile,
    pelanggan,
    gangguan,
    perbaikan,
    perangkat,
    nonPerangkat,
    usersPublic,
    settings,
    pushToast,
    markLocalMutation,
    refreshData,
  } = useApp();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [teknisiFilter, setTeknisiFilter] = useState('');
  const [tanggalFilter, setTanggalFilter] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Perbaikan | null>(null);
  const [detailItem, setDetailItem] = useState<Perbaikan | null>(null);

  const [gangguanId, setGangguanId] = useState('');
  const [pelangganId, setPelangganId] = useState('');
  const [tanggal, setTanggal] = useState(getTodayWita());
  const [teknisiId, setTeknisiId] = useState('');
  const [pendampingId, setPendampingId] = useState('');
  const [tindakan, setTindakan] = useState('');
  const [status, setStatus] = useState<StatusPerbaikan>('Belum ditindak');
  const [material, setMaterial] = useState<MaterialDipakai[]>([]);
  const [perangkatIds, setPerangkatIds] = useState<string[]>([]);
  const [perangkatNames, setPerangkatNames] = useState<string[]>([]);
  const [snPerangkatBaru, setSnPerangkatBaru] = useState('');
  const [oldDeviceUpdates, setOldDeviceUpdates] = useState<Record<string, 'Baik' | 'Rusak'>>({});
  const [beforeFile, setBeforeFile] = useState<File | null>(null);
  const [afterFile, setAfterFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);

  const draftKey = profile ? `${profile.id}_perbaikan_${editing?.id || 'new'}` : '';
  const draftSnapshot = useMemo(
    () => ({
      gangguanId,
      pelangganId,
      tanggal,
      teknisiId,
      pendampingId,
      tindakan,
      status,
      material,
      perangkatIds,
      perangkatNames,
      snPerangkatBaru,
      oldDeviceUpdates,
    }),
    [
      gangguanId,
      material,
      oldDeviceUpdates,
      pelangganId,
      pendampingId,
      perangkatIds,
      perangkatNames,
      snPerangkatBaru,
      status,
      tanggal,
      teknisiId,
      tindakan,
    ]
  );
  const { pendingDraft, dismissPendingDraft, markRestored } = useOfflineDraftAutoSave({
    draftKey,
    enabled: modalOpen && Boolean(profile),
    data: draftSnapshot,
    hasContent: Boolean(
      tindakan.trim() || material.length > 0 || perangkatIds.length > 0 || snPerangkatBaru.trim()
    ),
  });

  const activePelanggan = useMemo(() => pelanggan.filter((p) => !p.diarsipkan), [pelanggan]);
  const inactivePelangganIds = useMemo(
    () => new Set(pelanggan.filter((p) => p.diarsipkan).map((p) => p.id)),
    [pelanggan]
  );
  const activeUsers = useMemo(() => usersPublic.filter((u) => u.aktif), [usersPublic]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return perbaikan.filter((r) => {
      if (!showArchived && r.diarsipkan) return false;
      if (showArchived && !r.diarsipkan) return false;
      if (statusFilter && r.status !== statusFilter) return false;
      if (tanggalFilter && r.tanggal !== tanggalFilter) return false;
      if (
        teknisiFilter &&
        r.teknisi_id !== teknisiFilter &&
        r.teknisi_pendamping_id !== teknisiFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        r.pelanggan_nama.toLowerCase().includes(q) ||
        r.tindakan.toLowerCase().includes(q) ||
        r.teknisi_nama.toLowerCase().includes(q) ||
        (r.teknisi_pendamping_nama || '').toLowerCase().includes(q)
      );
    });
  }, [perbaikan, search, showArchived, statusFilter, tanggalFilter, teknisiFilter]);

  if (!profile) return null;
  const isAdmin = profile.role === 'admin';
  const paginated = filtered.slice((page - 1) * 50, page * 50);

  const canEditItem = (r: Perbaikan) => {
    if (r.diarsipkan) return false;
    if (isAdmin) return true;
    return r.teknisi_id === profile.id || r.teknisi_pendamping_id === profile.id;
  };

  const openNew = () => {
    setEditing(null);
    setGangguanId('');
    setPelangganId(activePelanggan[0]?.id || '');
    setTanggal(getTodayWita());
    setTeknisiId(profile.id);
    setPendampingId('');
    setTindakan('');
    setStatus('Belum ditindak');
    setMaterial([]);
    setPerangkatIds([]);
    setPerangkatNames([]);
    setSnPerangkatBaru('');
    setOldDeviceUpdates({});
    setBeforeFile(null);
    setAfterFile(null);
    setModalOpen(true);
  };

  const openEdit = (r: Perbaikan) => {
    setEditing(r);
    setGangguanId(r.gangguan_id || '');
    setPelangganId(r.pelanggan_id);
    setTanggal(r.tanggal);
    setTeknisiId(r.teknisi_id);
    setPendampingId(r.teknisi_pendamping_id || '');
    setTindakan(r.tindakan);
    setStatus(r.status);
    setMaterial(r.material || []);
    setPerangkatIds(r.perangkat_ids || []);
    setPerangkatNames(r.perangkat_names || []);
    setSnPerangkatBaru('');
    setOldDeviceUpdates({});
    setBeforeFile(null);
    setAfterFile(null);
    setModalOpen(true);
  };

  const selectedGangguan = gangguan.find((g) => g.id === gangguanId);
  const selectedCust = pelanggan.find(
    (p) => p.id === (selectedGangguan ? selectedGangguan.pelanggan_id : pelangganId)
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tindakan.trim()) return;
    if (!editing && (!selectedCust || selectedCust.diarsipkan)) {
      pushToast({ type: 'error', title: 'Pilih pelanggan yang aktif.' });
      return;
    }

    setSaving(true);
    try {
      const targetId = editing?.id || `temp_${Date.now()}`;
      const editingCust = editing ? pelanggan.find((p) => p.id === editing.pelanggan_id) : undefined;
      const custName = (selectedCust?.nama || editing?.pelanggan_nama || '').trim();
      const custAddr = (selectedCust?.keterangan_lokasi || editingCust?.keterangan_lokasi || '').trim();
      const beforeLabel = [custName, custAddr, 'Sebelum'].filter(Boolean).join(' - ');
      const afterLabel = [custName, custAddr, 'Sesudah'].filter(Boolean).join(' - ');

      let foto_sebelum = editing?.foto_sebelum ?? null;
      let foto_sebelum_path = editing?.foto_sebelum_path ?? null;
      let foto_sesudah = editing?.foto_sesudah ?? null;
      let foto_sesudah_path = editing?.foto_sesudah_path ?? null;

      if (beforeFile) {
        const up = await uploadValidatedPhoto('perbaikan', targetId, beforeFile, false, beforeLabel);
        foto_sebelum = up.url;
        foto_sebelum_path = up.path;
      }
      if (afterFile) {
        const up = await uploadValidatedPhoto('perbaikan', targetId, afterFile, false, afterLabel);
        foto_sesudah = up.url;
        foto_sesudah_path = up.path;
      }

      const mainTek = usersPublic.find((u) => u.id === teknisiId) || profile;
      const partnerTek = usersPublic.find((u) => u.id === pendampingId);

      const autoLemburRef: {
        current: { jam_mulai?: string; jam_selesai?: string; durasi_jam?: number } | null;
      } = { current: null };
      markLocalMutation('perbaikan:*');
      await simpanPerbaikanDenganSinkron(
        {
          id: editing?.id,
          gangguan_id: gangguanId || null,
          pelanggan_id: selectedCust ? selectedCust.id : editing!.pelanggan_id,
          pelanggan_nama: selectedCust ? selectedCust.nama : editing!.pelanggan_nama,
          tanggal,
          teknisi_id: isAdmin ? mainTek.id : editing ? editing.teknisi_id : profile.id,
          teknisi_nama: isAdmin ? mainTek.nama : editing ? editing.teknisi_nama : profile.nama,
          teknisi_pendamping_id: isAdmin ? partnerTek?.id || null : editing?.teknisi_pendamping_id || null,
          teknisi_pendamping_nama: isAdmin ? partnerTek?.nama || null : editing?.teknisi_pendamping_nama || null,
          tindakan: tindakan.trim(),
          status,
          foto_sebelum,
          foto_sebelum_path,
          foto_sesudah,
          foto_sesudah_path,
          material,
          perangkat_ids: perangkatIds,
          perangkat_names: perangkatNames,
          sn_perangkat_baru: snPerangkatBaru.trim() || null,
          old_device_updates: Object.entries(oldDeviceUpdates).map(([id, kondisi]) => ({
            id,
            kondisi,
          })),
        },
        profile,
        settings,
        (info) => {
          autoLemburRef.current = info;
        }
      );

      if (draftKey) clearOfflineDraft(draftKey);
      await refreshData(true);
      setModalOpen(false);
      pushToast({
        type: 'success',
        title: 'Data perbaikan berhasil disimpan.',
        description: autoLemburRef.current
          ? `Lembur otomatis dicatat (${autoLemburRef.current.jam_mulai}–${autoLemburRef.current.jam_selesai} WITA · ${autoLemburRef.current.durasi_jam} jam).`
          : undefined,
      });
    } catch (err) {
      pushToast({ type: 'error', title: 'Gagal menyimpan perbaikan', description: toFriendlyIndonesianError(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleArchive = async (r: Perbaikan) => {
    try {
      const next = !r.diarsipkan;
      await apiFetch(`/api/perbaikan/${r.id}/archive`, {
        method: 'PATCH',
        body: JSON.stringify({ diarsipkan: next }),
      });
      await refreshData(true);
      pushToast({ type: 'success', title: next ? 'Perbaikan diarsipkan.' : 'Perbaikan dipulihkan.' });
    } catch (err) {
      pushToast({ type: 'error', title: 'Gagal mengubah arsip', description: toFriendlyIndonesianError(err) });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <SearchInput
            value={search}
            onChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
            placeholder="Cari pelanggan, tindakan, atau teknisi..."
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <option value="">Semua Status</option>
            <option value="Belum ditindak">Belum ditindak</option>
            <option value="Diproses">Diproses</option>
            <option value="Selesai">Selesai</option>
          </select>
          <select
            value={teknisiFilter}
            onChange={(e) => setTeknisiFilter(e.target.value)}
            className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <option value="">Semua Teknisi</option>
            {activeUsers.map((u) => (
              <option key={u.id} value={u.id}>
                {u.nama}
              </option>
            ))}
          </select>
          <input
            type="date"
            value={tanggalFilter}
            onChange={(e) => setTanggalFilter(e.target.value)}
            className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          />
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isAdmin && (
            <button
              type="button"
              onClick={() => setShowArchived((v) => !v)}
              className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700"
            >
              {showArchived ? 'Data Aktif' : 'Data Nonaktif'}
            </button>
          )}
          <button
            type="button"
            onClick={openNew}
            className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-sky-600 text-white text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Tambah Perbaikan
          </button>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-950 text-xs text-slate-500">
              <tr>
                <th className="text-left px-4 py-3 font-medium">Tanggal</th>
                <th className="text-left px-4 py-3 font-medium">Pelanggan</th>
                <th className="text-left px-4 py-3 font-medium">Tindakan</th>
                <th className="text-left px-4 py-3 font-medium">Teknisi & Partner</th>
                <th className="text-left px-4 py-3 font-medium">Status</th>
                <th className="text-left px-4 py-3 font-medium">Material / Foto</th>
                <th className="text-right px-4 py-3 font-medium">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {paginated.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    Tidak ada catatan perbaikan.
                  </td>
                </tr>
              ) : (
                paginated.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-mono text-xs">{r.tanggal}</td>
                    <td className="px-4 py-3 font-medium">
                      {r.pelanggan_nama}
                      {inactivePelangganIds.has(r.pelanggan_id) && (
                        <span className="ml-1.5 text-xs text-rose-600">(Nonaktif)</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300 max-w-xs truncate">
                      {r.tindakan}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div>{r.teknisi_nama}</div>
                      {r.teknisi_pendamping_nama && (
                        <div className="text-slate-500">Partner: {r.teknisi_pendamping_nama}</div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <StatusText
                        label={r.status}
                        tone={
                          r.status === 'Selesai'
                            ? 'success'
                            : r.status === 'Diproses'
                            ? 'info'
                            : 'warning'
                        }
                      />
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500 space-y-0.5">
                      <div>
                        {r.material.length > 0 ? `${r.material.length} material` : '0 material'}
                        {r.material_tercatat ? ' · Tercatat' : ''}
                      </div>
                      <div className="flex items-center gap-2">
                        {sanitizeSafeHref(r.foto_sebelum) && (
                          <a href={sanitizeSafeHref(r.foto_sebelum)} target="_blank" rel="noopener noreferrer" className="text-sky-600 hover:underline inline-flex items-center gap-1">
                            <ImageIcon className="w-3 h-3" /> Sebelum
                          </a>
                        )}
                        {sanitizeSafeHref(r.foto_sesudah) && (
                          <a href={sanitizeSafeHref(r.foto_sesudah)} target="_blank" rel="noopener noreferrer" className="text-sky-600 hover:underline inline-flex items-center gap-1">
                            <ImageIcon className="w-3 h-3" /> Sesudah
                          </a>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                      <button
                        type="button"
                        onClick={() => setDetailItem(r)}
                        className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                        title="Detail & Komentar"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                      </button>
                      {canEditItem(r) && (
                        <button
                          type="button"
                          onClick={() => openEdit(r)}
                          className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                          title="Edit perbaikan"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => handleToggleArchive(r)}
                          className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                          title={r.diarsipkan ? 'Pulihkan' : 'Arsipkan'}
                        >
                          {r.diarsipkan ? <ArchiveRestore className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="px-4 pb-3">
          <PaginationBar page={page} totalItems={filtered.length} onPageChange={setPage} />
        </div>
      </div>

      {/* Form Modal */}
      <ModalShell
        open={modalOpen}
        title={editing ? 'Edit Perbaikan' : 'Catat Perbaikan Baru'}
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSave} className="space-y-4">
          {pendingDraft && (
            <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-amber-900 dark:text-amber-200">
                Draf lokal tersimpan ({formatDraftTimeWita(pendingDraft.savedAt)}). Muat ulang isian sebelumnya?
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const d = pendingDraft.data;
                    if (!editing) {
                      if (d.gangguanId !== undefined) setGangguanId(d.gangguanId);
                      if (d.pelangganId) setPelangganId(d.pelangganId);
                    }
                    if (d.tanggal) setTanggal(d.tanggal);
                    if (isAdmin) {
                      if (d.teknisiId) setTeknisiId(d.teknisiId);
                      if (d.pendampingId !== undefined) setPendampingId(d.pendampingId);
                    }
                    setTindakan(d.tindakan || '');
                    setStatus(d.status || 'Belum ditindak');
                    if (!editing?.material_tercatat && Array.isArray(d.material)) {
                      setMaterial(d.material);
                    }
                    if (Array.isArray(d.perangkatIds)) setPerangkatIds(d.perangkatIds);
                    if (Array.isArray(d.perangkatNames)) setPerangkatNames(d.perangkatNames);
                    setSnPerangkatBaru(d.snPerangkatBaru || '');
                    setOldDeviceUpdates(d.oldDeviceUpdates || {});
                    markRestored();
                  }}
                  className="px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-700 text-white font-medium"
                >
                  Muat Draf
                </button>
                <button
                  type="button"
                  onClick={dismissPendingDraft}
                  className="px-2.5 py-1 rounded border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200"
                >
                  Buang
                </button>
              </div>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium mb-1">Terkait Gangguan (Opsional)</label>
              <select
                disabled={Boolean(editing && !isAdmin)}
                value={gangguanId}
                onChange={(e) => {
                  const gId = e.target.value;
                  setGangguanId(gId);
                  setOldDeviceUpdates({});
                  const found = gangguan.find((g) => g.id === gId);
                  if (found) setPelangganId(found.pelanggan_id);
                }}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
              >
                <option value="">-- Tidak terkait gangguan --</option>
                {gangguan
                  .filter((g) => !g.diarsipkan)
                  .map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.pelanggan_nama} — {g.keluhan.slice(0, 40)}
                    </option>
                  ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <QuickPelangganSelect
                value={selectedGangguan ? selectedGangguan.pelanggan_id : pelangganId}
                onChange={(nextId) => {
                  setPelangganId(nextId);
                  setOldDeviceUpdates({});
                }}
                disabled={Boolean(gangguanId) || Boolean(editing && !isAdmin)}
                inactiveFallback={
                  (selectedGangguan || editing) &&
                  !activePelanggan.some(
                    (p) =>
                      p.id === (selectedGangguan ? selectedGangguan.pelanggan_id : editing!.pelanggan_id)
                  )
                    ? {
                        id: selectedGangguan ? selectedGangguan.pelanggan_id : editing!.pelanggan_id,
                        nama: selectedGangguan
                          ? selectedGangguan.pelanggan_nama
                          : editing!.pelanggan_nama,
                      }
                    : null
                }
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Tanggal (WITA) *</label>
              <input
                type="date"
                required
                disabled={Boolean(editing && !isAdmin)}
                value={tanggal}
                onChange={(e) => setTanggal(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Status *</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as StatusPerbaikan)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="Belum ditindak">Belum ditindak</option>
                <option value="Diproses">Diproses</option>
                <option value="Selesai">Selesai</option>
              </select>
            </div>
          </div>

          {isAdmin && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Teknisi Utama</label>
                <select
                  value={teknisiId}
                  onChange={(e) => setTeknisiId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {activeUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.nama}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Teknisi Pendamping (Partner)</label>
                <select
                  value={pendampingId}
                  onChange={(e) => setPendampingId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="">-- Tidak ada --</option>
                  {activeUsers
                    .filter((u) => u.id !== teknisiId)
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.nama}
                      </option>
                    ))}
                </select>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium mb-1">Deskripsi Tindakan *</label>
            <textarea
              required
              rows={3}
              value={tindakan}
              onChange={(e) => setTindakan(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <PhotoUploadField
              label="Foto Sebelum"
              currentUrl={editing?.foto_sebelum}
              onFileSelected={setBeforeFile}
            />
            <PhotoUploadField
              label="Foto Sesudah"
              currentUrl={editing?.foto_sesudah}
              onFileSelected={setAfterFile}
            />
          </div>

          <TaskMaterialDeviceEditor
            mode="perbaikan"
            pelangganNama={selectedCust?.nama || editing?.pelanggan_nama || ''}
            pelangganSn={selectedCust?.sn_perangkat || null}
            nonPerangkatList={nonPerangkat}
            perangkatList={perangkat}
            material={material}
            onChangeMaterial={setMaterial}
            materialLocked={editing?.material_tercatat === true}
            perangkatIds={perangkatIds}
            onChangePerangkatIds={(ids, names) => {
              setPerangkatIds(ids);
              setPerangkatNames(names);
            }}
            statusSelesai={status === 'Selesai'}
            snPerangkatBaru={snPerangkatBaru}
            onChangeSnPerangkatBaru={setSnPerangkatBaru}
            oldDeviceUpdates={oldDeviceUpdates}
            onChangeOldDeviceUpdates={setOldDeviceUpdates}
          />

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 dark:bg-sky-600 text-white disabled:opacity-50"
            >
              {saving ? 'Menyimpan...' : 'Simpan Perbaikan'}
            </button>
          </div>
        </form>
      </ModalShell>

      <ModalShell
        open={Boolean(detailItem)}
        title={detailItem ? `Detail Perbaikan · ${detailItem.pelanggan_nama}` : ''}
        onClose={() => setDetailItem(null)}
      >
        {detailItem && (
          <div className="space-y-4">
            <div className="text-sm space-y-1.5">
              <p>
                <span className="text-slate-500">Tanggal:</span>{' '}
                <span className="font-mono">{detailItem.tanggal}</span> ·{' '}
                <strong>{detailItem.status}</strong>
              </p>
              <p>
                <span className="text-slate-500">Teknisi:</span> {detailItem.teknisi_nama}
                {detailItem.teknisi_pendamping_nama
                  ? ` (Partner: ${detailItem.teknisi_pendamping_nama})`
                  : ''}
              </p>
              <p className="text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                {detailItem.tindakan}
              </p>
            </div>
            <TaskCommentsPanel
              modul="perbaikan"
              referensiId={detailItem.id}
              teknisiTerkaitIds={[
                detailItem.teknisi_id,
                detailItem.teknisi_pendamping_id || '',
              ]}
            />
          </div>
        )}
      </ModalShell>
    </div>
  );
}
