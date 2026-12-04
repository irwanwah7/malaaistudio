import React, { useMemo, useState } from 'react';
import { Archive, ArchiveRestore, Edit3, Plus, Trash2 } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { toFriendlyIndonesianError } from '../../services/firebaseClient';
import { buatMutasiInventaris, ubahStatusArsipAtauEditMutasi } from '../../services/mutasiService';
import { getTodayWita } from '../../utils/wita';
import { ModalShell, PaginationBar, SearchInput, StatusText } from '../ui/DataTableControls';
import type { ArahPenyesuaian, JenisMutasi, MutasiInventaris } from '../../types/malahotspot';

export function MutasiInventarisPage() {
  const { profile, nonPerangkat, mutasi, pushToast, refreshData } = useApp();
  const [search, setSearch] = useState('');
  const [jenisFilter, setJenisFilter] = useState('');
  const [tanggalFilter, setTanggalFilter] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<MutasiInventaris | null>(null);
  const [barangId, setBarangId] = useState('');
  const [jenis, setJenis] = useState<JenisMutasi>('Pengadaan');
  const [arah, setArah] = useState<ArahPenyesuaian>('Tambah');
  const [jumlah, setJumlah] = useState('1');
  const [tanggal, setTanggal] = useState(getTodayWita());
  const [keterangan, setKeterangan] = useState('');
  const [saving, setSaving] = useState(false);

  const activeGoods = useMemo(() => nonPerangkat.filter((b) => !b.diarsipkan), [nonPerangkat]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return mutasi.filter((m) => {
      if (!showArchived && m.diarsipkan) return false;
      if (showArchived && !m.diarsipkan) return false;
      if (jenisFilter && m.jenis !== jenisFilter) return false;
      if (tanggalFilter && m.tanggal !== tanggalFilter) return false;
      if (!q) return true;
      return (
        m.barang_nama.toLowerCase().includes(q) ||
        m.dicatat_oleh_nama.toLowerCase().includes(q) ||
        (m.keterangan || '').toLowerCase().includes(q) ||
        (m.referensi_modul || '').toLowerCase().includes(q)
      );
    });
  }, [jenisFilter, mutasi, search, showArchived, tanggalFilter]);

  if (!profile) return null;
  const isAdmin = profile.role === 'admin';
  const paginated = filtered.slice((page - 1) * 50, page * 50);

  const openNew = () => {
    setEditing(null);
    setBarangId(activeGoods[0]?.id || '');
    setJenis('Pengadaan');
    setArah('Tambah');
    setJumlah('1');
    setTanggal(getTodayWita());
    setKeterangan('');
    setModalOpen(true);
  };

  const openEdit = (m: MutasiInventaris) => {
    setEditing(m);
    setBarangId(m.barang_id);
    setJenis(m.jenis);
    setArah(m.arah_penyesuaian || 'Tambah');
    setJumlah(String(m.jumlah));
    setTanggal(m.tanggal);
    setKeterangan(m.keterangan || '');
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(jumlah);
    if (!Number.isFinite(num) || num <= 0) {
      pushToast({ type: 'error', title: 'Jumlah mutasi harus > 0.' });
      return;
    }

    setSaving(true);
    try {
      if (!editing) {
        await buatMutasiInventaris(
          {
            barang_id: barangId,
            jenis,
            jumlah: num,
            arah_penyesuaian: jenis === 'Penyesuaian' ? arah : null,
            tanggal,
            referensi_modul: '-',
            referensi_id: null,
            keterangan: keterangan.trim() || null,
          },
          profile
        );
        pushToast({ type: 'success', title: 'Mutasi inventaris tercatat dan stok dihitung ulang.' });
      } else {
        await ubahStatusArsipAtauEditMutasi(editing.id, 'edit', profile, {
          jenis,
          jumlah: num,
          arah_penyesuaian: jenis === 'Penyesuaian' ? arah : null,
          tanggal,
          keterangan: keterangan.trim() || null,
        });
        pushToast({ type: 'success', title: 'Mutasi diperbarui & stok kronologis dihitung ulang.' });
      }
      await refreshData(true);
      setModalOpen(false);
    } catch (err) {
      pushToast({ type: 'error', title: 'Mutasi ditolak', description: toFriendlyIndonesianError(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleAction = async (m: MutasiInventaris, action: 'arsip' | 'pulihkan' | 'hapus') => {
    try {
      await ubahStatusArsipAtauEditMutasi(m.id, action, profile);
      await refreshData(true);
      pushToast({
        type: 'success',
        title:
          action === 'arsip'
            ? 'Mutasi diarsipkan.'
            : action === 'pulihkan'
            ? 'Mutasi dipulihkan.'
            : 'Mutasi dihapus & stok dihitung ulang.',
      });
    } catch (err) {
      pushToast({ type: 'error', title: 'Aksi ditolak', description: toFriendlyIndonesianError(err) });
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
            placeholder="Cari barang, pencatat, referensi, atau keterangan..."
          />
          <select
            value={jenisFilter}
            onChange={(e) => setJenisFilter(e.target.value)}
            className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <option value="">Semua Jenis</option>
            <option value="Pengadaan">Pengadaan</option>
            <option value="Pemakaian">Pemakaian</option>
            <option value="Penyesuaian">Penyesuaian</option>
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
            disabled={activeGoods.length === 0}
            className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-sky-600 text-white text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            Catat Mutasi
          </button>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-950 text-xs text-slate-500">
              <tr>
                <th className="text-left px-4 py-3 font-medium">Tanggal</th>
                <th className="text-left px-4 py-3 font-medium">Barang</th>
                <th className="text-left px-4 py-3 font-medium">Jenis</th>
                <th className="text-right px-4 py-3 font-medium">Jumlah</th>
                <th className="text-right px-4 py-3 font-medium">Stok Sblm → Ssdh</th>
                <th className="text-left px-4 py-3 font-medium">Referensi & Keterangan</th>
                <th className="text-left px-4 py-3 font-medium">Dicatat Oleh</th>
                {isAdmin && <th className="text-right px-4 py-3 font-medium">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {paginated.length === 0 ? (
                <tr>
                  <td colSpan={isAdmin ? 8 : 7} className="px-4 py-8 text-center text-slate-500">
                    Belum ada riwayat mutasi inventaris.
                  </td>
                </tr>
              ) : (
                paginated.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-mono text-xs">{m.tanggal}</td>
                    <td className="px-4 py-3 font-medium">{m.barang_nama}</td>
                    <td className="px-4 py-3">
                      <StatusText
                        label={
                          m.jenis === 'Penyesuaian'
                            ? `Penyesuaian (${m.arah_penyesuaian})`
                            : m.jenis
                        }
                        tone={
                          m.jenis === 'Pengadaan'
                            ? 'success'
                            : m.jenis === 'Pemakaian'
                            ? 'warning'
                            : 'info'
                        }
                      />
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {m.jumlah} {m.barang_satuan}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                      {m.stok_sebelum} → {m.stok_sesudah}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500 max-w-xs truncate">
                      {m.referensi_modul && m.referensi_modul !== '-'
                        ? `${m.referensi_modul} · `
                        : ''}
                      {m.keterangan || '-'}
                    </td>
                    <td className="px-4 py-3 text-xs">{m.dicatat_oleh_nama}</td>
                    {isAdmin && (
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                        {!m.diarsipkan && (
                          <button
                            type="button"
                            onClick={() => openEdit(m)}
                            className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                            title="Edit mutasi"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleAction(m, m.diarsipkan ? 'pulihkan' : 'arsip')}
                          className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                          title={m.diarsipkan ? 'Pulihkan' : 'Arsipkan'}
                        >
                          {m.diarsipkan ? <ArchiveRestore className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAction(m, 'hapus')}
                          className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          title="Hapus mutasi"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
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

      <ModalShell
        open={modalOpen}
        title={editing ? 'Edit Mutasi Inventaris' : 'Catat Mutasi Inventaris'}
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="block text-xs font-medium mb-1">Barang Non-Perangkat *</label>
            <select
              required
              disabled={Boolean(editing)}
              value={barangId}
              onChange={(e) => setBarangId(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
            >
              {activeGoods.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.nama_barang} (Stok: {g.stok} {g.satuan})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Jenis Mutasi *</label>
              <select
                value={jenis}
                onChange={(e) => setJenis(e.target.value as JenisMutasi)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="Pengadaan">Pengadaan (+)</option>
                <option value="Pemakaian">Pemakaian (-)</option>
                {isAdmin && <option value="Penyesuaian">Penyesuaian (Admin)</option>}
              </select>
            </div>
            {jenis === 'Penyesuaian' && (
              <div>
                <label className="block text-xs font-medium mb-1">Arah Selisih *</label>
                <select
                  value={arah}
                  onChange={(e) => setArah(e.target.value as ArahPenyesuaian)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="Tambah">Tambah (+)</option>
                  <option value="Kurang">Kurang (-)</option>
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs font-medium mb-1">
                {jenis === 'Penyesuaian' ? 'Jumlah Selisih *' : 'Jumlah *'}
              </label>
              <input
                type="number"
                required
                min="0.01"
                step="any"
                value={jumlah}
                onChange={(e) => setJumlah(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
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
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">
              Keterangan {jenis === 'Penyesuaian' ? '*' : '(Disarankan diisi)'}
            </label>
            <textarea
              rows={2}
              required={jenis === 'Penyesuaian'}
              placeholder={
                jenis === 'Penyesuaian'
                  ? 'Contoh: Selisih opname gudang'
                  : 'Catatan pemakaian atau pembelian'
              }
              value={keterangan}
              onChange={(e) => setKeterangan(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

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
              {saving ? 'Memvalidasi...' : 'Simpan Mutasi'}
            </button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
}
