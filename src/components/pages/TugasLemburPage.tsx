import React, { useState } from 'react';
import { Archive, ArchiveRestore, Check, Plus, X } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiFetch, toFriendlyIndonesianError } from '../../services/firebaseClient';
import { calculateOvertimeHours, getTodayWita } from '../../utils/wita';
import { ModalShell, PaginationBar, SearchInput, StatusText } from '../ui/DataTableControls';

export function TugasLemburPage() {
  const { profile, usersPublic, lembur, pushToast, refreshData } = useApp();
  const [search, setSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [teknisiId, setTeknisiId] = useState('');
  const [tanggal, setTanggal] = useState(getTodayWita());
  const [jamMulai, setJamMulai] = useState('18:00');
  const [jamSelesai, setJamSelesai] = useState('21:00');
  const [keterangan, setKeterangan] = useState('');
  const [saving, setSaving] = useState(false);

  if (!profile) return null;
  const isAdmin = profile.role === 'admin';

  const filtered = lembur.filter((item) => {
    if (!showArchived && item.diarsipkan) return false;
    if (showArchived && !item.diarsipkan) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      item.teknisi_nama.toLowerCase().includes(q) ||
      item.keterangan.toLowerCase().includes(q) ||
      item.tanggal.includes(q)
    );
  });

  const paginated = filtered.slice((page - 1) * 50, page * 50);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const durasi = calculateOvertimeHours(jamMulai, jamSelesai);
    if (durasi <= 0) {
      pushToast({ type: 'error', title: 'Durasi jam lembur tidak valid.' });
      return;
    }
    const targetId = isAdmin && teknisiId ? teknisiId : profile.id;

    setSaving(true);
    try {
      await apiFetch('/api/tugas-lembur', {
        method: 'POST',
        body: JSON.stringify({
          teknisi_id: targetId,
          tanggal,
          jam_mulai: jamMulai,
          jam_selesai: jamSelesai,
          keterangan: keterangan.trim(),
          status: isAdmin ? 'Disetujui' : 'Menunggu',
        }),
      });
      await refreshData(true);
      setModalOpen(false);
      setKeterangan('');
      pushToast({ type: 'success', title: 'Catatan lembur disimpan.' });
    } catch (err) {
      pushToast({ type: 'error', title: 'Gagal menyimpan lembur', description: toFriendlyIndonesianError(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleDecision = async (id: string, status: 'Disetujui' | 'Ditolak') => {
    try {
      await apiFetch(`/api/tugas-lembur/${id}/decision`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await refreshData(true);
      pushToast({ type: 'success', title: `Lembur ${status.toLowerCase()}.` });
    } catch (err) {
      pushToast({ type: 'error', title: 'Gagal memperbarui status', description: toFriendlyIndonesianError(err) });
    }
  };

  const handleToggleArchive = async (id: string, archived: boolean) => {
    try {
      const next = !archived;
      await apiFetch(`/api/tugas-lembur/${id}/archive`, {
        method: 'PATCH',
        body: JSON.stringify({ diarsipkan: next }),
      });
      await refreshData(true);
      pushToast({ type: 'success', title: next ? 'Data diarsipkan.' : 'Data dipulihkan.' });
    } catch (err) {
      pushToast({ type: 'error', title: 'Gagal mengarsipkan', description: toFriendlyIndonesianError(err) });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SearchInput value={search} onChange={setSearch} placeholder="Cari teknisi, tanggal, atau keterangan lembur..." />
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
            onClick={() => {
              setTeknisiId(profile.id);
              setModalOpen(true);
            }}
            className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-sky-600 text-white text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Catat Lembur
          </button>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-950 text-xs text-slate-500">
              <tr>
                <th className="text-left px-4 py-3 font-medium">Tanggal</th>
                <th className="text-left px-4 py-3 font-medium">Teknisi</th>
                <th className="text-left px-4 py-3 font-medium">Jam (WITA)</th>
                <th className="text-right px-4 py-3 font-medium">Durasi</th>
                <th className="text-left px-4 py-3 font-medium">Keterangan</th>
                <th className="text-left px-4 py-3 font-medium">Status</th>
                {isAdmin && <th className="text-right px-4 py-3 font-medium">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {paginated.length === 0 ? (
                <tr>
                  <td colSpan={isAdmin ? 7 : 6} className="px-4 py-8 text-center text-slate-500">
                    Belum ada catatan tugas lembur.
                  </td>
                </tr>
              ) : (
                paginated.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-2.5 font-mono text-xs">{item.tanggal}</td>
                    <td className="px-4 py-2.5 font-medium">{item.teknisi_nama}</td>
                    <td className="px-4 py-2.5 font-mono text-xs">
                      {item.jam_mulai}–{item.jam_selesai}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {item.durasi_jam} jam
                    </td>
                    <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300 max-w-xs truncate">
                      {item.keterangan}
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusText
                        label={item.status}
                        tone={
                          item.status === 'Disetujui'
                            ? 'success'
                            : item.status === 'Ditolak'
                            ? 'danger'
                            : 'warning'
                        }
                      />
                    </td>
                    {isAdmin && (
                      <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-1.5">
                        {item.status === 'Menunggu' && !item.diarsipkan && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleDecision(item.id, 'Disetujui')}
                              className="p-1.5 rounded border border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                              title="Setujui lembur"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDecision(item.id, 'Ditolak')}
                              className="p-1.5 rounded border border-rose-200 text-rose-700 hover:bg-rose-50"
                              title="Tolak lembur"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => handleToggleArchive(item.id, item.diarsipkan)}
                          className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                          title={item.diarsipkan ? 'Pulihkan' : 'Arsipkan'}
                        >
                          {item.diarsipkan ? <ArchiveRestore className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                        </button>
                      </td>
                    )}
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

      <ModalShell open={modalOpen} title="Catat Tugas Lembur" onClose={() => setModalOpen(false)}>
        <form onSubmit={handleCreate} className="space-y-4">
          {isAdmin && (
            <div>
              <label className="block text-xs font-medium mb-1">Teknisi</label>
              <select
                value={teknisiId}
                onChange={(e) => setTeknisiId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {usersPublic
                  .filter((u) => u.aktif)
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.nama} ({u.role})
                    </option>
                  ))}
              </select>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Tanggal (WITA) *</label>
              <input
                type="date"
                required
                value={tanggal}
                onChange={(e) => setTanggal(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Jam Mulai *</label>
              <input
                type="time"
                required
                value={jamMulai}
                onChange={(e) => setJamMulai(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Jam Selesai *</label>
              <input
                type="time"
                required
                value={jamSelesai}
                onChange={(e) => setJamSelesai(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Keterangan Pekerjaan *</label>
            <textarea
              required
              rows={3}
              value={keterangan}
              onChange={(e) => setKeterangan(e.target.value)}
              placeholder="Misal: Perbaikan FO putus di Jalur RT 04"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div className="flex justify-end gap-2">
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
              className="px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 dark:bg-sky-600 text-white"
            >
              {saving ? 'Menyimpan...' : 'Simpan'}
            </button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
}
