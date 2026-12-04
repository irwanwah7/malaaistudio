import React, { useMemo, useState } from 'react';
import { AlertTriangle, Archive, ArchiveRestore, Edit3, Image as ImageIcon, Plus } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiFetch, toFriendlyIndonesianError } from '../../services/firebaseClient';
import { uploadValidatedPhoto } from '../../services/storageService';
import { ajukanUsulanPerubahan } from '../../services/usulanService';
import { ModalShell, PaginationBar, PhotoUploadField, SearchInput, StatusText } from '../ui/DataTableControls';
import type { InventarisNonPerangkat, InventarisPerangkat, KondisiPerangkat } from '../../types/malahotspot';

export function InventarisPerangkatPage() {
  const { profile, perangkat, pushToast, markLocalMutation, refreshData } = useApp();
  const [search, setSearch] = useState('');
  const [kondisiFilter, setKondisiFilter] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<InventarisPerangkat | null>(null);
  const [nama, setNama] = useState('');
  const [tipe, setTipe] = useState('');
  const [snSerial, setSnSerial] = useState('');
  const [kondisi, setKondisi] = useState<KondisiPerangkat>('Baik');
  const [lokasi, setLokasi] = useState('');
  const [keterangan, setKeterangan] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return perangkat.filter((d) => {
      if (!showArchived && d.diarsipkan) return false;
      if (showArchived && !d.diarsipkan) return false;
      if (kondisiFilter && d.kondisi !== kondisiFilter) return false;
      if (!q) return true;
      return (
        d.nama.toLowerCase().includes(q) ||
        (d.tipe || '').toLowerCase().includes(q) ||
        (d.sn_serial || '').toLowerCase().includes(q) ||
        (d.lokasi_pemegang || '').toLowerCase().includes(q)
      );
    });
  }, [kondisiFilter, perangkat, search, showArchived]);

  if (!profile) return null;
  const isAdmin = profile.role === 'admin';
  const paginated = filtered.slice((page - 1) * 50, page * 50);

  const openNew = () => {
    setEditing(null);
    setNama('');
    setTipe('');
    setSnSerial('');
    setKondisi('Baik');
    setLokasi('');
    setKeterangan('');
    setPhotoFile(null);
    setModalOpen(true);
  };

  const openEdit = (d: InventarisPerangkat) => {
    setEditing(d);
    setNama(d.nama);
    setTipe(d.tipe || '');
    setSnSerial(d.sn_serial || '');
    setKondisi(d.kondisi);
    setLokasi(d.lokasi_pemegang || '');
    setKeterangan(d.keterangan || '');
    setPhotoFile(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nama.trim()) return;

    const cleanSn = snSerial.trim();
    const snNorm = cleanSn ? cleanSn.toLowerCase() : null;
    if (snNorm) {
      const dup = perangkat.find(
        (d) => d.id !== editing?.id && d.sn_normalized === snNorm
      );
      if (dup) {
        pushToast({ type: 'error', title: `SN/Serial "${cleanSn}" sudah terdaftar pada ${dup.nama}.` });
        return;
      }
    }

    setSaving(true);
    try {
      if (!editing) {
        const tempId = crypto.randomUUID();
        let foto: string | null = null;
        let foto_path: string | null = null;
        if (photoFile) {
          const up = await uploadValidatedPhoto('inventaris_perangkat', tempId, photoFile);
          foto = up.url;
          foto_path = up.path;
        }
        await apiFetch('/api/inventaris-perangkat', {
          method: 'POST',
          body: JSON.stringify({
            nama: nama.trim(),
            tipe: tipe.trim() || null,
            sn_serial: cleanSn || null,
            kondisi,
            lokasi_pemegang: lokasi.trim() || null,
            foto,
            foto_path,
            keterangan: keterangan.trim() || null,
          }),
        });
        await refreshData(true);
        pushToast({ type: 'success', title: 'Perangkat baru ditambahkan.' });
      } else if (isAdmin) {
        let foto = editing.foto ?? null;
        let foto_path = editing.foto_path ?? null;
        if (photoFile) {
          const up = await uploadValidatedPhoto('inventaris_perangkat', editing.id, photoFile);
          foto = up.url;
          foto_path = up.path;
        }
        await apiFetch(`/api/inventaris-perangkat/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            nama: nama.trim(),
            tipe: tipe.trim() || null,
            sn_serial: cleanSn || null,
            kondisi,
            lokasi_pemegang: lokasi.trim() || null,
            foto,
            foto_path,
            keterangan: keterangan.trim() || null,
          }),
        });
        await refreshData(true);
        pushToast({ type: 'success', title: 'Perangkat diperbarui.' });
      } else {
        // Teknisi -> ajukan usulan perubahan master
        const oldVals: Record<string, unknown> = {};
        const newVals: Record<string, unknown> = {};
        if (nama.trim() !== editing.nama) {
          oldVals.nama = editing.nama;
          newVals.nama = nama.trim();
        }
        if ((tipe.trim() || null) !== (editing.tipe || null)) {
          oldVals.tipe = editing.tipe || null;
          newVals.tipe = tipe.trim() || null;
        }
        if ((cleanSn || null) !== (editing.sn_serial || null)) {
          oldVals.sn_serial = editing.sn_serial || null;
          newVals.sn_serial = cleanSn || null;
        }
        if (kondisi !== editing.kondisi) {
          oldVals.kondisi = editing.kondisi;
          newVals.kondisi = kondisi;
        }
        if ((lokasi.trim() || null) !== (editing.lokasi_pemegang || null)) {
          oldVals.lokasi_pemegang = editing.lokasi_pemegang || null;
          newVals.lokasi_pemegang = lokasi.trim() || null;
        }
        if ((keterangan.trim() || null) !== (editing.keterangan || null)) {
          oldVals.keterangan = editing.keterangan || null;
          newVals.keterangan = keterangan.trim() || null;
        }

        if (Object.keys(newVals).length === 0) {
          pushToast({ type: 'info', title: 'Tidak ada perubahan yang diajukan.' });
          setModalOpen(false);
          return;
        }

        markLocalMutation('usulan:*');
        await ajukanUsulanPerubahan({
          modul: 'inventaris_perangkat',
          record_id: editing.id,
          record_label: editing.nama,
          nilai_lama: oldVals,
          nilai_usulan: newVals,
          actor: profile,
        });
        await refreshData(true);
        pushToast({ type: 'success', title: 'Usulan perubahan perangkat dikirim ke Admin.' });
      }
      setModalOpen(false);
    } catch (err) {
      pushToast({ type: 'error', title: 'Gagal menyimpan perangkat', description: toFriendlyIndonesianError(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleArchive = async (d: InventarisPerangkat) => {
    try {
      const next = !d.diarsipkan;
      await apiFetch(`/api/inventaris-perangkat/${d.id}/archive`, {
        method: 'PATCH',
        body: JSON.stringify({ diarsipkan: next }),
      });
      await refreshData(true);
      pushToast({ type: 'success', title: next ? 'Perangkat diarsipkan.' : 'Perangkat dipulihkan.' });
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
            placeholder="Cari nama perangkat, tipe, SN, atau lokasi/pemegang..."
          />
          <select
            value={kondisiFilter}
            onChange={(e) => setKondisiFilter(e.target.value)}
            className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <option value="">Semua Kondisi</option>
            <option value="Baik">Baik</option>
            <option value="Terpasang">Terpasang</option>
            <option value="Rusak">Rusak</option>
            <option value="Nonaktif">Nonaktif</option>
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
            Tambah Perangkat
          </button>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-950 text-xs text-slate-500">
              <tr>
                <th className="text-left px-4 py-3 font-medium">Nama Perangkat</th>
                <th className="text-left px-4 py-3 font-medium">Tipe</th>
                <th className="text-left px-4 py-3 font-medium">SN / Serial</th>
                <th className="text-left px-4 py-3 font-medium">Kondisi</th>
                <th className="text-left px-4 py-3 font-medium">Lokasi / Pemegang</th>
                <th className="text-right px-4 py-3 font-medium">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {paginated.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    Tidak ada perangkat terdaftar.
                  </td>
                </tr>
              ) : (
                paginated.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-medium">
                      <div className="flex items-center gap-2">
                        <span>{d.nama}</span>
                        {d.foto && (
                          <a href={d.foto} target="_blank" rel="noopener noreferrer" className="text-sky-600">
                            <ImageIcon className="w-3.5 h-3.5" />
                          </a>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">{d.tipe || '-'}</td>
                    <td className="px-4 py-3 font-mono text-xs">{d.sn_serial || '-'}</td>
                    <td className="px-4 py-3">
                      <StatusText
                        label={d.kondisi}
                        tone={
                          d.kondisi === 'Baik'
                            ? 'success'
                            : d.kondisi === 'Terpasang'
                            ? 'info'
                            : d.kondisi === 'Rusak'
                            ? 'danger'
                            : 'neutral'
                        }
                      />
                    </td>
                    <td className="px-4 py-3 text-xs">{d.lokasi_pemegang || '-'}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                      {!d.diarsipkan && (
                        <button
                          type="button"
                          onClick={() => openEdit(d)}
                          className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                          title={isAdmin ? 'Edit perangkat' : 'Ajukan usulan perubahan'}
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => handleToggleArchive(d)}
                          className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                          title={d.diarsipkan ? 'Pulihkan' : 'Arsipkan'}
                        >
                          {d.diarsipkan ? <ArchiveRestore className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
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
        title={
          editing
            ? isAdmin
              ? 'Edit Inventaris Perangkat'
              : 'Ajukan Usulan Ubah Perangkat'
            : 'Tambah Perangkat Baru (Per Unit)'
        }
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Nama Perangkat *</label>
              <input
                type="text"
                required
                value={nama}
                onChange={(e) => setNama(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Tipe / Model</label>
              <input
                type="text"
                value={tipe}
                onChange={(e) => setTipe(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">SN / Serial (Unik)</label>
              <input
                type="text"
                value={snSerial}
                onChange={(e) => setSnSerial(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Kondisi *</label>
              <select
                value={kondisi}
                onChange={(e) => setKondisi(e.target.value as KondisiPerangkat)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="Baik">Baik</option>
                <option value="Terpasang">Terpasang</option>
                <option value="Rusak">Rusak</option>
                <option value="Nonaktif">Nonaktif</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Lokasi / Pemegang</label>
            <input
              type="text"
              value={lokasi}
              onChange={(e) => setLokasi(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Keterangan</label>
            <textarea
              rows={2}
              value={keterangan}
              onChange={(e) => setKeterangan(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          {(!editing || isAdmin) && (
            <PhotoUploadField
              label="Foto Perangkat"
              currentUrl={editing?.foto}
              onFileSelected={setPhotoFile}
            />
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
              {saving ? 'Menyimpan...' : editing && !isAdmin ? 'Kirim Usulan' : 'Simpan'}
            </button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
}

export function InventarisNonPerangkatPage() {
  const { profile, nonPerangkat, pushToast, markLocalMutation, refreshData } = useApp();
  const [search, setSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<InventarisNonPerangkat | null>(null);
  const [namaBarang, setNamaBarang] = useState('');
  const [satuan, setSatuan] = useState('pcs');
  const [stokMin, setStokMin] = useState('5');
  const [keterangan, setKeterangan] = useState('');
  const [saving, setSaving] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return nonPerangkat.filter((b) => {
      if (!showArchived && b.diarsipkan) return false;
      if (showArchived && !b.diarsipkan) return false;
      if (!q) return true;
      return (
        b.nama_barang.toLowerCase().includes(q) ||
        b.satuan.toLowerCase().includes(q) ||
        (b.keterangan || '').toLowerCase().includes(q)
      );
    });
  }, [nonPerangkat, search, showArchived]);

  if (!profile) return null;
  const isAdmin = profile.role === 'admin';
  const paginated = filtered.slice((page - 1) * 50, page * 50);

  const openNew = () => {
    setEditing(null);
    setNamaBarang('');
    setSatuan('pcs');
    setStokMin('5');
    setKeterangan('');
    setModalOpen(true);
  };

  const openEdit = (b: InventarisNonPerangkat) => {
    setEditing(b);
    setNamaBarang(b.nama_barang);
    setSatuan(b.satuan);
    setStokMin(b.stok_minimum !== null && b.stok_minimum !== undefined ? String(b.stok_minimum) : '');
    setKeterangan(b.keterangan || '');
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = namaBarang.trim();
    const normName = cleanName.toLowerCase();
    if (!cleanName || !satuan.trim()) return;

    const dup = nonPerangkat.find((b) => b.id !== editing?.id && b.nama_normalized === normName);
    if (dup) {
      pushToast({ type: 'error', title: `Barang "${cleanName}" sudah ada di inventaris.` });
      return;
    }

    const parsedMin = stokMin.trim() === '' ? null : Number(stokMin);
    if (parsedMin !== null && (Number.isNaN(parsedMin) || parsedMin < 0)) {
      pushToast({ type: 'error', title: 'Stok minimum harus >= 0.' });
      return;
    }

    setSaving(true);
    try {
      if (!editing) {
        await apiFetch('/api/inventaris-non-perangkat', {
          method: 'POST',
          body: JSON.stringify({
            nama_barang: cleanName,
            satuan: satuan.trim(),
            stok_minimum: parsedMin,
            keterangan: keterangan.trim() || null,
          }),
        });
        await refreshData(true);
        pushToast({
          type: 'success',
          title: 'Barang non-perangkat dibuat (stok awal 0).',
          description: 'Gunakan menu Mutasi Inventaris (Pengadaan) untuk menambah stok.',
        });
      } else if (isAdmin) {
        await apiFetch(`/api/inventaris-non-perangkat/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            nama_barang: cleanName,
            satuan: satuan.trim(),
            stok_minimum: parsedMin,
            keterangan: keterangan.trim() || null,
          }),
        });
        await refreshData(true);
        pushToast({ type: 'success', title: 'Data barang diperbarui.' });
      } else {
        const oldVals: Record<string, unknown> = {};
        const newVals: Record<string, unknown> = {};
        if (cleanName !== editing.nama_barang) {
          oldVals.nama_barang = editing.nama_barang;
          newVals.nama_barang = cleanName;
        }
        if (satuan.trim() !== editing.satuan) {
          oldVals.satuan = editing.satuan;
          newVals.satuan = satuan.trim();
        }
        if (parsedMin !== (editing.stok_minimum ?? null)) {
          oldVals.stok_minimum = editing.stok_minimum ?? null;
          newVals.stok_minimum = parsedMin;
        }
        if ((keterangan.trim() || null) !== (editing.keterangan || null)) {
          oldVals.keterangan = editing.keterangan || null;
          newVals.keterangan = keterangan.trim() || null;
        }

        if (Object.keys(newVals).length === 0) {
          pushToast({ type: 'info', title: 'Tidak ada perubahan yang diajukan.' });
          setModalOpen(false);
          return;
        }
        markLocalMutation('usulan:*');
        await ajukanUsulanPerubahan({
          modul: 'inventaris_non_perangkat',
          record_id: editing.id,
          record_label: editing.nama_barang,
          nilai_lama: oldVals,
          nilai_usulan: newVals,
          actor: profile,
        });
        await refreshData(true);
        pushToast({ type: 'success', title: 'Usulan perubahan barang dikirim ke Admin.' });
      }
      setModalOpen(false);
    } catch (err) {
      pushToast({ type: 'error', title: 'Gagal menyimpan barang', description: toFriendlyIndonesianError(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleArchive = async (b: InventarisNonPerangkat) => {
    try {
      const next = !b.diarsipkan;
      await apiFetch(`/api/inventaris-non-perangkat/${b.id}/archive`, {
        method: 'PATCH',
        body: JSON.stringify({ diarsipkan: next }),
      });
      await refreshData(true);
      pushToast({ type: 'success', title: next ? 'Barang diarsipkan.' : 'Barang dipulihkan.' });
    } catch (err) {
      pushToast({ type: 'error', title: 'Gagal mengubah arsip', description: toFriendlyIndonesianError(err) });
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
          placeholder="Cari nama barang, satuan, atau keterangan..."
        />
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
            Tambah Barang
          </button>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-950 text-xs text-slate-500">
              <tr>
                <th className="text-left px-4 py-3 font-medium">Nama Barang</th>
                <th className="text-left px-4 py-3 font-medium">Satuan</th>
                <th className="text-right px-4 py-3 font-medium">Stok Saat Ini</th>
                <th className="text-right px-4 py-3 font-medium">Stok Min</th>
                <th className="text-left px-4 py-3 font-medium">Indikator</th>
                <th className="text-left px-4 py-3 font-medium">Keterangan</th>
                <th className="text-right px-4 py-3 font-medium">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {paginated.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    Tidak ada barang habis pakai.
                  </td>
                </tr>
              ) : (
                paginated.map((b) => {
                  const isLow =
                    b.stok_minimum !== null &&
                    b.stok_minimum !== undefined &&
                    b.stok <= b.stok_minimum;
                  return (
                    <tr key={b.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3 font-medium">{b.nama_barang}</td>
                      <td className="px-4 py-3 text-xs">{b.satuan}</td>
                      <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">
                        {b.stok}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs text-slate-500 tabular-nums">
                        {b.stok_minimum ?? '-'}
                      </td>
                      <td className="px-4 py-3">
                        {isLow ? (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            Stok Menipis
                          </span>
                        ) : (
                          <StatusText label="Aman" tone="success" />
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500 max-w-xs truncate">
                        {b.keterangan || '-'}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                        {!b.diarsipkan && (
                          <button
                            type="button"
                            onClick={() => openEdit(b)}
                            className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                            title={isAdmin ? 'Edit master barang' : 'Ajukan usulan perubahan'}
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => handleToggleArchive(b)}
                            className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                            title={b.diarsipkan ? 'Pulihkan' : 'Arsipkan'}
                          >
                            {b.diarsipkan ? <ArchiveRestore className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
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

      <ModalShell
        open={modalOpen}
        title={
          editing
            ? isAdmin
              ? 'Edit Barang Non-Perangkat'
              : 'Ajukan Usulan Ubah Barang'
            : 'Tambah Barang Non-Perangkat'
        }
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
            Stok awal wajib 0 dan tidak dapat diubah langsung di form master. Penambahan/pengurangan stok dilakukan melalui modul <strong>Mutasi Inventaris</strong>.
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Nama Barang *</label>
              <input
                type="text"
                required
                value={namaBarang}
                onChange={(e) => setNamaBarang(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Satuan *</label>
              <input
                type="text"
                required
                placeholder="meter, pcs, roll..."
                value={satuan}
                onChange={(e) => setSatuan(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Stok Minimum (Opsional)</label>
            <input
              type="number"
              min="0"
              value={stokMin}
              onChange={(e) => setStokMin(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Keterangan</label>
            <textarea
              rows={2}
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
              {saving ? 'Menyimpan...' : editing && !isAdmin ? 'Kirim Usulan' : 'Simpan'}
            </button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
}
