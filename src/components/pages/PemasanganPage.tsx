import React, { useMemo, useState } from 'react';
import { Archive, ArchiveRestore, Edit3, MessageSquare, Plus } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiFetch, toFriendlyIndonesianError } from '../../services/firebaseClient';
import { simpanPemasanganDenganSinkron } from '../../services/tugasService';
import { getTodayWita } from '../../utils/wita';
import { TaskCommentsPanel } from '../communication/TaskCommentsPanel';
import { TaskMaterialDeviceEditor } from './TaskMaterialDeviceEditor';
import { ModalShell, PaginationBar, SearchInput, StatusText } from '../ui/DataTableControls';
import type { MaterialDipakai, Pemasangan, StatusPemasangan } from '../../types/malahotspot';

export function PemasanganPage() {
  const {
    profile,
    pelanggan,
    pemasangan,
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
  const [editing, setEditing] = useState<Pemasangan | null>(null);
  const [detailItem, setDetailItem] = useState<Pemasangan | null>(null);

  const [pelangganId, setPelangganId] = useState('');
  const [tanggal, setTanggal] = useState(getTodayWita());
  const [status, setStatus] = useState<StatusPemasangan>('Menunggu');
  const [ditugaskanId, setDitugaskanId] = useState('');
  const [pendampingId, setPendampingId] = useState('');
  const [catatan, setCatatan] = useState('');
  const [material, setMaterial] = useState<MaterialDipakai[]>([]);
  const [perangkatIds, setPerangkatIds] = useState<string[]>([]);
  const [perangkatNames, setPerangkatNames] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const activePelanggan = useMemo(() => pelanggan.filter((p) => !p.diarsipkan), [pelanggan]);
  const inactivePelangganIds = useMemo(
    () => new Set(pelanggan.filter((p) => p.diarsipkan).map((p) => p.id)),
    [pelanggan]
  );
  const activeUsers = useMemo(() => usersPublic.filter((u) => u.aktif), [usersPublic]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return pemasangan.filter((p) => {
      if (!showArchived && p.diarsipkan) return false;
      if (showArchived && !p.diarsipkan) return false;
      if (statusFilter && p.status !== statusFilter) return false;
      if (tanggalFilter && p.tanggal !== tanggalFilter) return false;
      if (
        teknisiFilter &&
        p.ditugaskan_ke_id !== teknisiFilter &&
        p.teknisi_pendamping_id !== teknisiFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        p.pelanggan_nama.toLowerCase().includes(q) ||
        (p.catatan || '').toLowerCase().includes(q) ||
        (p.ditugaskan_ke_nama || '').toLowerCase().includes(q)
      );
    });
  }, [pemasangan, search, showArchived, statusFilter, tanggalFilter, teknisiFilter]);

  if (!profile) return null;
  const isAdmin = profile.role === 'admin';
  const paginated = filtered.slice((page - 1) * 50, page * 50);

  const canEditItem = (p: Pemasangan) => {
    if (p.diarsipkan) return false;
    if (isAdmin) return true;
    return (
      p.ditugaskan_ke_id !== null &&
      p.ditugaskan_ke_id !== undefined &&
      (p.ditugaskan_ke_id === profile.id || p.teknisi_pendamping_id === profile.id)
    );
  };

  const openNew = () => {
    setEditing(null);
    setPelangganId(activePelanggan[0]?.id || '');
    setTanggal(getTodayWita());
    setStatus('Menunggu');
    setDitugaskanId('');
    setPendampingId('');
    setCatatan('');
    setMaterial([]);
    setPerangkatIds([]);
    setPerangkatNames([]);
    setModalOpen(true);
  };

  const openEdit = (p: Pemasangan) => {
    setEditing(p);
    setPelangganId(p.pelanggan_id);
    setTanggal(p.tanggal);
    setStatus(p.status);
    setDitugaskanId(p.ditugaskan_ke_id || '');
    setPendampingId(p.teknisi_pendamping_id || '');
    setCatatan(p.catatan || '');
    setMaterial(p.material || []);
    setPerangkatIds(p.perangkat_ids || []);
    setPerangkatNames(p.perangkat_names || []);
    setModalOpen(true);
  };

  const selectedCust = pelanggan.find((p) => p.id === pelangganId);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing && (!selectedCust || selectedCust.diarsipkan)) {
      pushToast({ type: 'error', title: 'Pilih pelanggan aktif.' });
      return;
    }

    setSaving(true);
    try {
      const mainTek = usersPublic.find((u) => u.id === ditugaskanId);
      const partnerTek = usersPublic.find((u) => u.id === pendampingId);

      markLocalMutation('pemasangan:*');
      await simpanPemasanganDenganSinkron(
        {
          id: editing?.id,
          pelanggan_id: selectedCust ? selectedCust.id : editing!.pelanggan_id,
          pelanggan_nama: selectedCust ? selectedCust.nama : editing!.pelanggan_nama,
          tanggal,
          status: editing || isAdmin ? status : 'Menunggu',
          ditugaskan_ke_id: isAdmin ? mainTek?.id || null : editing?.ditugaskan_ke_id || null,
          ditugaskan_ke_nama: isAdmin ? mainTek?.nama || null : editing?.ditugaskan_ke_nama || null,
          teknisi_pendamping_id: isAdmin ? partnerTek?.id || null : editing?.teknisi_pendamping_id || null,
          teknisi_pendamping_nama: isAdmin ? partnerTek?.nama || null : editing?.teknisi_pendamping_nama || null,
          catatan: catatan.trim() || null,
          material,
          perangkat_ids: perangkatIds,
          perangkat_names: perangkatNames,
        },
        profile,
        settings
      );
      await refreshData(true);
      setModalOpen(false);
      pushToast({ type: 'success', title: 'Data pemasangan berhasil disimpan.' });
    } catch (err) {
      pushToast({ type: 'error', title: 'Gagal menyimpan pemasangan', description: toFriendlyIndonesianError(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleArchive = async (p: Pemasangan) => {
    try {
      const next = !p.diarsipkan;
      await apiFetch(`/api/pemasangan/${p.id}/archive`, {
        method: 'PATCH',
        body: JSON.stringify({ diarsipkan: next }),
      });
      await refreshData(true);
      pushToast({ type: 'success', title: next ? 'Pemasangan diarsipkan.' : 'Pemasangan dipulihkan.' });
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
            placeholder="Cari pelanggan, catatan, atau teknisi..."
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <option value="">Semua Status</option>
            <option value="Menunggu">Menunggu</option>
            <option value="Dikerjakan">Dikerjakan</option>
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
            Tambah Pemasangan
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
                <th className="text-left px-4 py-3 font-medium">Teknisi & Partner</th>
                <th className="text-left px-4 py-3 font-medium">Status</th>
                <th className="text-left px-4 py-3 font-medium">Material & Perangkat</th>
                <th className="text-right px-4 py-3 font-medium">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {paginated.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    Tidak ada jadwal pemasangan.
                  </td>
                </tr>
              ) : (
                paginated.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-mono text-xs">{p.tanggal}</td>
                    <td className="px-4 py-3 font-medium">
                      {p.pelanggan_nama}
                      {inactivePelangganIds.has(p.pelanggan_id) && (
                        <span className="ml-1.5 text-xs text-rose-600">(Nonaktif)</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div>{p.ditugaskan_ke_nama || 'Belum ditugaskan'}</div>
                      {p.teknisi_pendamping_nama && (
                        <div className="text-slate-500">Partner: {p.teknisi_pendamping_nama}</div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <StatusText
                        label={p.status}
                        tone={
                          p.status === 'Selesai'
                            ? 'success'
                            : p.status === 'Dikerjakan'
                            ? 'info'
                            : 'warning'
                        }
                      />
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {p.material.length} material · {p.perangkat_ids.length} perangkat
                      {p.material_tercatat ? ' · Tercatat' : ''}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                      <button
                        type="button"
                        onClick={() => setDetailItem(p)}
                        className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                        title="Detail & Komentar"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                      </button>
                      {canEditItem(p) && (
                        <button
                          type="button"
                          onClick={() => openEdit(p)}
                          className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                          title="Edit pemasangan"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => handleToggleArchive(p)}
                          className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                          title={p.diarsipkan ? 'Pulihkan' : 'Arsipkan'}
                        >
                          {p.diarsipkan ? <ArchiveRestore className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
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

      <ModalShell
        open={modalOpen}
        title={editing ? 'Edit Pemasangan' : 'Tambah Pemasangan Baru'}
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Pelanggan *</label>
              <select
                required
                disabled={Boolean(editing && !isAdmin)}
                value={pelangganId}
                onChange={(e) => setPelangganId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
              >
                {editing && inactivePelangganIds.has(editing.pelanggan_id) && (
                  <option value={editing.pelanggan_id}>{editing.pelanggan_nama} (Nonaktif)</option>
                )}
                {activePelanggan.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nama}
                  </option>
                ))}
              </select>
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
            {(editing || isAdmin) && (
              <div>
                <label className="block text-xs font-medium mb-1">Status *</label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as StatusPemasangan)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="Menunggu">Menunggu</option>
                  <option value="Dikerjakan">Dikerjakan</option>
                  <option value="Selesai">Selesai</option>
                </select>
              </div>
            )}
          </div>

          {isAdmin && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Ditugaskan Ke (Admin Only)</label>
                <select
                  value={ditugaskanId}
                  onChange={(e) => setDitugaskanId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="">-- Belum ditugaskan --</option>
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
                    .filter((u) => u.id !== ditugaskanId)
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
            <label className="block text-xs font-medium mb-1">Catatan Pemasangan</label>
            <textarea
              rows={2}
              value={catatan}
              onChange={(e) => setCatatan(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          <TaskMaterialDeviceEditor
            mode="pemasangan"
            pelangganNama={selectedCust?.nama || editing?.pelanggan_nama || ''}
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
              {saving ? 'Menyimpan...' : 'Simpan Pemasangan'}
            </button>
          </div>
        </form>
      </ModalShell>

      <ModalShell
        open={Boolean(detailItem)}
        title={detailItem ? `Detail Pemasangan · ${detailItem.pelanggan_nama}` : ''}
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
                <span className="text-slate-500">Teknisi:</span>{' '}
                {detailItem.ditugaskan_ke_nama || 'Belum ditugaskan'}
                {detailItem.teknisi_pendamping_nama
                  ? ` (Partner: ${detailItem.teknisi_pendamping_nama})`
                  : ''}
              </p>
              {detailItem.catatan && (
                <p className="text-slate-700 dark:text-slate-300">{detailItem.catatan}</p>
              )}
            </div>
            <TaskCommentsPanel
              modul="pemasangan"
              referensiId={detailItem.id}
              teknisiTerkaitIds={[
                detailItem.ditugaskan_ke_id || '',
                detailItem.teknisi_pendamping_id || '',
              ]}
            />
          </div>
        )}
      </ModalShell>
    </div>
  );
}
