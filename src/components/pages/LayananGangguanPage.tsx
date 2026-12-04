import React, { useMemo, useState } from 'react';
import { Archive, ArchiveRestore, Edit3, Hand, MessageSquare, Plus } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiFetch, toFriendlyIndonesianError } from '../../services/firebaseClient';
import { ambilTugasGangguanIdempoten } from '../../services/tugasService';
import { formatWitaReadable } from '../../utils/wita';
import { TaskCommentsPanel } from '../communication/TaskCommentsPanel';
import { ModalShell, PaginationBar, SearchInput, StatusText } from '../ui/DataTableControls';
import type { LayananGangguan, StatusGangguan } from '../../types/malahotspot';

export function LayananGangguanPage() {
  const {
    profile,
    pelanggan,
    gangguan,
    usersPublic,
    settings,
    pushToast,
    markLocalMutation,
    refreshData,
  } = useApp();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [teknisiFilter, setTeknisiFilter] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<LayananGangguan | null>(null);
  const [detailItem, setDetailItem] = useState<LayananGangguan | null>(null);

  const [pelangganId, setPelangganId] = useState('');
  const [keluhan, setKeluhan] = useState('');
  const [status, setStatus] = useState<StatusGangguan>('Baru');
  const [ditugaskanId, setDitugaskanId] = useState('');
  const [pendampingId, setPendampingId] = useState('');
  const [saving, setSaving] = useState(false);

  const activePelanggan = useMemo(() => pelanggan.filter((p) => !p.diarsipkan), [pelanggan]);
  const inactivePelangganIds = useMemo(
    () => new Set(pelanggan.filter((p) => p.diarsipkan).map((p) => p.id)),
    [pelanggan]
  );
  const activeUsers = useMemo(() => usersPublic.filter((u) => u.aktif), [usersPublic]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return gangguan.filter((g) => {
      if (!showArchived && g.diarsipkan) return false;
      if (showArchived && !g.diarsipkan) return false;
      if (statusFilter && g.status !== statusFilter) return false;
      if (
        teknisiFilter &&
        g.ditugaskan_ke_id !== teknisiFilter &&
        g.teknisi_pendamping_id !== teknisiFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        g.pelanggan_nama.toLowerCase().includes(q) ||
        g.keluhan.toLowerCase().includes(q) ||
        (g.ditugaskan_ke_nama || '').toLowerCase().includes(q) ||
        (g.teknisi_pendamping_nama || '').toLowerCase().includes(q)
      );
    });
  }, [gangguan, search, showArchived, statusFilter, teknisiFilter]);

  if (!profile) return null;
  const isAdmin = profile.role === 'admin';
  const paginated = filtered.slice((page - 1) * 50, page * 50);

  const canEditItem = (g: LayananGangguan) => {
    if (g.diarsipkan) return false;
    if (isAdmin) return true;
    return (
      g.ditugaskan_ke_id !== null &&
      g.ditugaskan_ke_id !== undefined &&
      (g.ditugaskan_ke_id === profile.id || g.teknisi_pendamping_id === profile.id)
    );
  };

  const openNew = () => {
    setEditing(null);
    setPelangganId(activePelanggan[0]?.id || '');
    setKeluhan('');
    setStatus('Baru');
    setDitugaskanId('');
    setPendampingId('');
    setModalOpen(true);
  };

  const openEdit = (g: LayananGangguan) => {
    setEditing(g);
    setPelangganId(g.pelanggan_id);
    setKeluhan(g.keluhan);
    setStatus(g.status);
    setDitugaskanId(g.ditugaskan_ke_id || '');
    setPendampingId(g.teknisi_pendamping_id || '');
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!keluhan.trim()) return;

    setSaving(true);
    try {
      const cust = pelanggan.find((p) => p.id === pelangganId);
      if (!editing && (!cust || cust.diarsipkan)) {
        throw new Error('Pilih pelanggan aktif.');
      }

      const mainTek = usersPublic.find((u) => u.id === ditugaskanId);
      const partnerTek = usersPublic.find((u) => u.id === pendampingId);

      if (!editing) {
        markLocalMutation('layanan_gangguan:*');
        await apiFetch('/api/layanan-gangguan', {
          method: 'POST',
          body: JSON.stringify({
            pelanggan_id: cust!.id,
            keluhan: keluhan.trim(),
            status: isAdmin ? status : 'Baru',
            ditugaskan_ke_id: isAdmin && ditugaskanId ? ditugaskanId : null,
            teknisi_pendamping_id: isAdmin && pendampingId ? pendampingId : null,
          }),
        });
        await refreshData(true);
        pushToast({ type: 'success', title: 'Laporan gangguan dibuat.' });
      } else {
        markLocalMutation(`layanan_gangguan:${editing.id}`);
        await apiFetch(`/api/layanan-gangguan/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            keluhan: keluhan.trim(),
            status,
            ...(isAdmin
              ? {
                  ditugaskan_ke_id: ditugaskanId || null,
                  teknisi_pendamping_id: pendampingId || null,
                }
              : {}),
          }),
        });
        await refreshData(true);
        pushToast({ type: 'success', title: 'Layanan gangguan diperbarui.' });
      }
      setModalOpen(false);
    } catch (err) {
      pushToast({ type: 'error', title: 'Gagal menyimpan gangguan', description: toFriendlyIndonesianError(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleAmbilTugas = async (g: LayananGangguan) => {
    try {
      markLocalMutation(`layanan_gangguan:${g.id}`);
      markLocalMutation('perbaikan:*');
      const res = await ambilTugasGangguanIdempoten(g.id, profile, settings);
      await refreshData(true);
      pushToast({
        type: 'success',
        title: 'Tugas berhasil diambil',
        description: `Status menjadi Diproses dan catatan Perbaikan (${res.perbaikanId.slice(0, 6)}...) disiapkan.`,
      });
    } catch (err) {
      pushToast({ type: 'error', title: 'Gagal mengambil tugas', description: toFriendlyIndonesianError(err) });
    }
  };

  const handleToggleArchive = async (g: LayananGangguan) => {
    try {
      const next = !g.diarsipkan;
      await apiFetch(`/api/layanan-gangguan/${g.id}/archive`, {
        method: 'PATCH',
        body: JSON.stringify({ diarsipkan: next }),
      });
      await refreshData(true);
      pushToast({ type: 'success', title: next ? 'Gangguan diarsipkan.' : 'Gangguan dipulihkan.' });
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
            placeholder="Cari pelanggan, keluhan, atau teknisi..."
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
            <option value="Baru">Baru</option>
            <option value="Diproses">Diproses</option>
            <option value="Selesai">Selesai</option>
          </select>
          <select
            value={teknisiFilter}
            onChange={(e) => {
              setTeknisiFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <option value="">Semua Teknisi</option>
            {activeUsers.map((u) => (
              <option key={u.id} value={u.id}>
                {u.nama}
              </option>
            ))}
          </select>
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
            Lapor Gangguan
          </button>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-950 text-xs text-slate-500">
              <tr>
                <th className="text-left px-4 py-3 font-medium">Pelanggan</th>
                <th className="text-left px-4 py-3 font-medium">Keluhan</th>
                <th className="text-left px-4 py-3 font-medium">Status</th>
                <th className="text-left px-4 py-3 font-medium">Teknisi & Partner</th>
                <th className="text-left px-4 py-3 font-medium">Dibuat (WITA)</th>
                <th className="text-right px-4 py-3 font-medium">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {paginated.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    Tidak ada laporan gangguan.
                  </td>
                </tr>
              ) : (
                paginated.map((g) => (
                  <tr key={g.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-medium">
                      {g.pelanggan_nama}
                      {inactivePelangganIds.has(g.pelanggan_id) && (
                        <span className="ml-1.5 text-xs text-rose-600">(Nonaktif)</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300 max-w-xs truncate">
                      {g.keluhan}
                    </td>
                    <td className="px-4 py-3">
                      <StatusText
                        label={g.status}
                        tone={
                          g.status === 'Selesai'
                            ? 'success'
                            : g.status === 'Diproses'
                            ? 'info'
                            : 'warning'
                        }
                      />
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div>{g.ditugaskan_ke_nama || 'Belum ditugaskan'}</div>
                      {g.teknisi_pendamping_nama && (
                        <div className="text-slate-500">Partner: {g.teknisi_pendamping_nama}</div>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-500">
                      {formatWitaReadable(g.created_at)}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                      {!g.diarsipkan && !g.ditugaskan_ke_id && g.status === 'Baru' && (
                        <button
                          type="button"
                          onClick={() => handleAmbilTugas(g)}
                          title="Ambil tugas gangguan & buat draf perbaikan otomatis"
                          className="px-2.5 py-1 rounded border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 text-xs font-medium inline-flex items-center gap-1 hover:bg-sky-50 dark:hover:bg-sky-950/40"
                        >
                          <Hand className="w-3.5 h-3.5" />
                          Ambil Tugas
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setDetailItem(g)}
                        title="Lihat detail & komentar tugas"
                        className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                      </button>
                      {canEditItem(g) && (
                        <button
                          type="button"
                          onClick={() => openEdit(g)}
                          title="Edit tugas gangguan"
                          className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => handleToggleArchive(g)}
                          title={g.diarsipkan ? 'Pulihkan' : 'Arsipkan'}
                          className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          {g.diarsipkan ? <ArchiveRestore className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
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
        title={editing ? 'Edit Layanan Gangguan' : 'Buat Laporan Gangguan'}
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="block text-xs font-medium mb-1">Pelanggan *</label>
            <select
              required
              disabled={Boolean(editing)}
              value={pelangganId}
              onChange={(e) => setPelangganId(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
            >
              {editing ? (
                <option value={editing.pelanggan_id}>
                  {editing.pelanggan_nama}
                  {inactivePelangganIds.has(editing.pelanggan_id) ? ' (Nonaktif)' : ''}
                </option>
              ) : (
                activePelanggan.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nama} ({p.nowa})
                  </option>
                ))
              )}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Keluhan *</label>
            <textarea
              required
              rows={3}
              value={keluhan}
              onChange={(e) => setKeluhan(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          {(editing || isAdmin) && (
            <div>
              <label className="block text-xs font-medium mb-1">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as StatusGangguan)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="Baru">Baru</option>
                <option value="Diproses">Diproses</option>
                <option value="Selesai">Selesai</option>
              </select>
            </div>
          )}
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
              {saving ? 'Menyimpan...' : 'Simpan'}
            </button>
          </div>
        </form>
      </ModalShell>

      {/* Detail + Komentar Tugas */}
      <ModalShell
        open={Boolean(detailItem)}
        title={detailItem ? `Detail Gangguan · ${detailItem.pelanggan_nama}` : ''}
        onClose={() => setDetailItem(null)}
      >
        {detailItem && (
          <div className="space-y-4">
            <div className="text-sm space-y-1.5">
              <p>
                <span className="text-slate-500">Status:</span> <strong>{detailItem.status}</strong>
              </p>
              <p>
                <span className="text-slate-500">Teknisi:</span>{' '}
                {detailItem.ditugaskan_ke_nama || 'Belum ditugaskan'}
                {detailItem.teknisi_pendamping_nama
                  ? ` (Partner: ${detailItem.teknisi_pendamping_nama})`
                  : ''}
              </p>
              <p className="text-slate-700 dark:text-slate-300 whitespace-pre-wrap pt-1">
                {detailItem.keluhan}
              </p>
            </div>
            <TaskCommentsPanel
              modul="layanan_gangguan"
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
