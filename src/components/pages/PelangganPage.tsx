import React, { useMemo, useState } from 'react';
import { Archive, ArchiveRestore, Edit3, ExternalLink, Image as ImageIcon, Plus } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiFetch, toFriendlyIndonesianError } from '../../services/firebaseClient';
import { uploadValidatedPhoto } from '../../services/storageService';
import { ajukanUsulanPerubahan } from '../../services/usulanService';
import { ModalShell, PaginationBar, PhotoUploadField, SearchInput, StatusText } from '../ui/DataTableControls';
import type { Pelanggan } from '../../types/malahotspot';

export function PelangganPage() {
  const { profile, pelanggan, usersPublic, pushToast, markLocalMutation, refreshData } = useApp();
  const [search, setSearch] = useState('');
  const [teknisiFilter, setTeknisiFilter] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Pelanggan | null>(null);
  const [nama, setNama] = useState('');
  const [nowa, setNowa] = useState('');
  const [snPerangkat, setSnPerangkat] = useState('');
  const [koneksi, setKoneksi] = useState('');
  const [vlan, setVlan] = useState('');
  const [teknisiId, setTeknisiId] = useState('');
  const [linkMaps, setLinkMaps] = useState('');
  const [ketLokasi, setKetLokasi] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return pelanggan.filter((p) => {
      if (!showArchived && p.diarsipkan) return false;
      if (showArchived && !p.diarsipkan) return false;
      if (teknisiFilter && p.teknisi_id !== teknisiFilter) return false;
      if (!q) return true;
      return (
        p.nama.toLowerCase().includes(q) ||
        p.nowa.toLowerCase().includes(q) ||
        (p.sn_perangkat || '').toLowerCase().includes(q) ||
        (p.koneksi || '').toLowerCase().includes(q) ||
        (p.vlan || '').toLowerCase().includes(q) ||
        (p.teknisi_nama || '').toLowerCase().includes(q) ||
        (p.keterangan_lokasi || '').toLowerCase().includes(q)
      );
    });
  }, [pelanggan, search, showArchived, teknisiFilter]);

  if (!profile) return null;
  const isAdmin = profile.role === 'admin';
  const activeTeknisi = usersPublic.filter((u) => u.aktif);
  const paginated = filtered.slice((page - 1) * 50, page * 50);

  const openNew = () => {
    setEditing(null);
    setNama('');
    setNowa('');
    setSnPerangkat('');
    setKoneksi('');
    setVlan('');
    setTeknisiId('');
    setLinkMaps('');
    setKetLokasi('');
    setPhotoFile(null);
    setModalOpen(true);
  };

  const openEdit = (p: Pelanggan) => {
    setEditing(p);
    setNama(p.nama);
    setNowa(p.nowa);
    setSnPerangkat(p.sn_perangkat || '');
    setKoneksi(p.koneksi || '');
    setVlan(p.vlan || '');
    setTeknisiId(p.teknisi_id || '');
    setLinkMaps(p.link_maps || '');
    setKetLokasi(p.keterangan_lokasi || '');
    setPhotoFile(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nama.trim() || !nowa.trim()) return;
    if (linkMaps.trim() && !linkMaps.trim().startsWith('https://')) {
      pushToast({ type: 'error', title: 'Link Google Maps wajib diawali https://' });
      return;
    }

    setSaving(true);
    try {
      const tek = usersPublic.find((u) => u.id === teknisiId);
      const tekNama = tek?.nama || null;

      if (!editing) {
        const tempId = crypto.randomUUID();
        let foto_rumah: string | null = null;
        let foto_rumah_path: string | null = null;
        if (photoFile) {
          const up = await uploadValidatedPhoto('pelanggan', tempId, photoFile);
          foto_rumah = up.url;
          foto_rumah_path = up.path;
        }
        await apiFetch('/api/pelanggan', {
          method: 'POST',
          body: JSON.stringify({
            nama: nama.trim(),
            nowa: nowa.trim(),
            sn_perangkat: snPerangkat.trim() || null,
            koneksi: koneksi.trim() || null,
            vlan: vlan.trim() || null,
            teknisi_id: teknisiId || null,
            teknisi_nama: tekNama,
            link_maps: linkMaps.trim() || null,
            keterangan_lokasi: ketLokasi.trim() || null,
            foto_rumah,
            foto_rumah_path,
          }),
        });
        await refreshData(true);
        pushToast({ type: 'success', title: 'Pelanggan baru ditambahkan.' });
      } else if (isAdmin) {
        let foto_rumah = editing.foto_rumah ?? null;
        let foto_rumah_path = editing.foto_rumah_path ?? null;
        if (photoFile) {
          const up = await uploadValidatedPhoto('pelanggan', editing.id, photoFile);
          foto_rumah = up.url;
          foto_rumah_path = up.path;
        }
        await apiFetch(`/api/pelanggan/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            nama: nama.trim(),
            nowa: nowa.trim(),
            sn_perangkat: snPerangkat.trim() || null,
            koneksi: koneksi.trim() || null,
            vlan: vlan.trim() || null,
            teknisi_id: teknisiId || null,
            teknisi_nama: tekNama,
            link_maps: linkMaps.trim() || null,
            keterangan_lokasi: ketLokasi.trim() || null,
            foto_rumah,
            foto_rumah_path,
          }),
        });
        await refreshData(true);
        pushToast({ type: 'success', title: 'Data pelanggan diperbarui.' });
      } else {
        // Teknisi: keterangan_lokasi & foto_rumah bisa langsung; field master lain lewat usulan!
        const directLocChanged = ketLokasi.trim() !== (editing.keterangan_lokasi || '');
        if (directLocChanged || photoFile) {
          let foto_rumah = editing.foto_rumah ?? null;
          let foto_rumah_path = editing.foto_rumah_path ?? null;
          if (photoFile) {
            const up = await uploadValidatedPhoto('pelanggan', editing.id, photoFile);
            foto_rumah = up.url;
            foto_rumah_path = up.path;
          }
          await apiFetch(`/api/pelanggan/${editing.id}`, {
            method: 'PATCH',
            body: JSON.stringify({
              keterangan_lokasi: ketLokasi.trim() || null,
              foto_rumah,
              foto_rumah_path,
            }),
          });
        }

        const proposedFields: Record<string, unknown> = {};
        const oldFields: Record<string, unknown> = {};
        if (nama.trim() !== editing.nama) {
          oldFields.nama = editing.nama;
          proposedFields.nama = nama.trim();
        }
        if (nowa.trim() !== editing.nowa) {
          oldFields.nowa = editing.nowa;
          proposedFields.nowa = nowa.trim();
        }
        if ((snPerangkat.trim() || null) !== (editing.sn_perangkat || null)) {
          oldFields.sn_perangkat = editing.sn_perangkat || null;
          proposedFields.sn_perangkat = snPerangkat.trim() || null;
        }
        if ((koneksi.trim() || null) !== (editing.koneksi || null)) {
          oldFields.koneksi = editing.koneksi || null;
          proposedFields.koneksi = koneksi.trim() || null;
        }
        if ((vlan.trim() || null) !== (editing.vlan || null)) {
          oldFields.vlan = editing.vlan || null;
          proposedFields.vlan = vlan.trim() || null;
        }
        if ((teknisiId || null) !== (editing.teknisi_id || null)) {
          oldFields.teknisi_id = editing.teknisi_id || null;
          oldFields.teknisi_nama = editing.teknisi_nama || null;
          proposedFields.teknisi_id = teknisiId || null;
          proposedFields.teknisi_nama = tekNama;
        }
        if ((linkMaps.trim() || null) !== (editing.link_maps || null)) {
          oldFields.link_maps = editing.link_maps || null;
          proposedFields.link_maps = linkMaps.trim() || null;
        }

        if (Object.keys(proposedFields).length > 0) {
          markLocalMutation('usulan:*');
          await ajukanUsulanPerubahan({
            modul: 'pelanggan',
            record_id: editing.id,
            record_label: editing.nama,
            nilai_lama: oldFields,
            nilai_usulan: proposedFields,
            actor: profile,
          });
          await refreshData(true);
          pushToast({
            type: 'info',
            title: 'Usulan perubahan master dikirim',
            description: 'Field master pelanggan diajukan ke Admin. Lokasi/foto sudah tersimpan.',
          });
        } else {
          await refreshData(true);
          pushToast({ type: 'success', title: 'Lokasi / foto rumah pelanggan diperbarui.' });
        }
      }

      setModalOpen(false);
    } catch (err) {
      pushToast({ type: 'error', title: 'Gagal menyimpan pelanggan', description: toFriendlyIndonesianError(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleArchive = async (p: Pelanggan) => {
    try {
      const next = !p.diarsipkan;
      await apiFetch(`/api/pelanggan/${p.id}/archive`, {
        method: 'PATCH',
        body: JSON.stringify({ diarsipkan: next }),
      });
      await refreshData(true);
      pushToast({
        type: 'success',
        title: next ? 'Pelanggan diarsipkan (Nonaktif).' : 'Pelanggan dipulihkan.',
      });
    } catch (err) {
      pushToast({ type: 'error', title: 'Gagal mengubah status arsip', description: toFriendlyIndonesianError(err) });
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
            placeholder="Cari nama, No/WA, SN, koneksi, VLAN, teknisi, atau lokasi..."
          />
          <select
            value={teknisiFilter}
            onChange={(e) => {
              setTeknisiFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <option value="">Semua Teknisi</option>
            {activeTeknisi.map((t) => (
              <option key={t.id} value={t.id}>
                {t.nama}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {isAdmin && (
            <button
              type="button"
              onClick={() => {
                setShowArchived((v) => !v);
                setPage(1);
              }}
              className={`px-3 py-2 text-xs font-medium rounded-lg border whitespace-nowrap ${
                showArchived
                  ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900'
                  : 'border-slate-200 dark:border-slate-700'
              }`}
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
            Tambah Pelanggan
          </button>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-950 text-xs text-slate-500">
              <tr>
                <th className="text-left px-4 py-3 font-medium">Nama Pelanggan</th>
                <th className="text-left px-4 py-3 font-medium">No/WA</th>
                <th className="text-left px-4 py-3 font-medium">SN · Koneksi · VLAN</th>
                <th className="text-left px-4 py-3 font-medium">Teknisi</th>
                <th className="text-left px-4 py-3 font-medium">Lokasi & Foto</th>
                <th className="text-right px-4 py-3 font-medium">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {paginated.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    Tidak ada data pelanggan yang cocok.
                  </td>
                </tr>
              ) : (
                paginated.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{p.nama}</div>
                      {p.diarsipkan && <StatusText label="Nonaktif" tone="danger" />}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs">{p.nowa}</td>
                    <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300 font-mono">
                      {[p.sn_perangkat || '-', p.koneksi || '-', p.vlan ? `VLAN ${p.vlan}` : '-'].join(' · ')}
                    </td>
                    <td className="px-4 py-3 text-xs">{p.teknisi_nama || '-'}</td>
                    <td className="px-4 py-3 text-xs space-y-1">
                      {p.keterangan_lokasi && (
                        <p className="text-slate-600 dark:text-slate-300 max-w-xs truncate">
                          {p.keterangan_lokasi}
                        </p>
                      )}
                      <div className="flex items-center gap-3">
                        {p.link_maps && (
                          <a
                            href={p.link_maps}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 hover:underline"
                          >
                            <ExternalLink className="w-3 h-3" />
                            Buka di Google Maps
                          </a>
                        )}
                        {p.foto_rumah && (
                          <a
                            href={p.foto_rumah}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:underline"
                          >
                            <ImageIcon className="w-3 h-3" />
                            Foto Rumah
                          </a>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                      {!p.diarsipkan && (
                        <button
                          type="button"
                          onClick={() => openEdit(p)}
                          title={isAdmin ? 'Edit data pelanggan' : 'Update lokasi/foto atau ajukan usulan ubah master'}
                          className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => handleToggleArchive(p)}
                          title={p.diarsipkan ? 'Pulihkan pelanggan' : 'Arsipkan (Nonaktif)'}
                          className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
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
        title={
          editing
            ? isAdmin
              ? 'Edit Data Pelanggan'
              : 'Update Lokasi / Ajukan Ubah Master Pelanggan'
            : 'Tambah Pelanggan Baru'
        }
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSave} className="space-y-4">
          {editing && !isAdmin && (
            <div className="p-3 rounded-lg bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-xs text-sky-900 dark:text-sky-200">
              Perubahan <strong>Keterangan Lokasi</strong> dan <strong>Foto Rumah</strong> tersimpan langsung. Perubahan field master lain (Nama, No/WA, SN, Koneksi, VLAN, Link Maps) otomatis dikirim sebagai Usulan Perubahan ke Admin.
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Nama Pelanggan *</label>
              <input
                type="text"
                required
                value={nama}
                onChange={(e) => setNama(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">No / WhatsApp *</label>
              <input
                type="text"
                required
                value={nowa}
                onChange={(e) => setNowa(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">SN Perangkat</label>
              <input
                type="text"
                value={snPerangkat}
                onChange={(e) => setSnPerangkat(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Koneksi (PPPoE/Static/Hotspot)</label>
              <input
                type="text"
                value={koneksi}
                onChange={(e) => setKoneksi(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">VLAN</label>
              <input
                type="text"
                value={vlan}
                onChange={(e) => setVlan(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Teknisi Penanggung Jawab</label>
              <select
                value={teknisiId}
                onChange={(e) => setTeknisiId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">-- Tidak dipilih --</option>
                {activeTeknisi.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.nama}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Link Google Maps (HTTPS)</label>
            <input
              type="url"
              placeholder="https://maps.google.com/..."
              value={linkMaps}
              onChange={(e) => setLinkMaps(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Keterangan Lokasi</label>
            <input
              type="text"
              placeholder="Misal: Gang ketiga sebelah kiri pagar hijau"
              value={ketLokasi}
              onChange={(e) => setKetLokasi(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          <PhotoUploadField
            label="Foto Rumah Pelanggan"
            currentUrl={editing?.foto_rumah}
            onFileSelected={setPhotoFile}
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
              {saving ? 'Menyimpan...' : editing && !isAdmin ? 'Simpan / Kirim Usulan' : 'Simpan'}
            </button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
}
