import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  Edit3,
  ExternalLink,
  Eye,
  Image as ImageIcon,
  MapPin,
  Phone,
  Plus,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiFetch, toFriendlyIndonesianError } from '../../services/firebaseClient';
import { uploadValidatedPhoto } from '../../services/storageService';
import { ajukanUsulanPerubahan } from '../../services/usulanService';
import { computeDeviceHealthMap } from '../../utils/deviceHealth';
import { sanitizeSafeHref } from '../../utils/mapsLinks';
import { ModalShell, PaginationBar, PhotoUploadField, SearchInput, StatusText } from '../ui/DataTableControls';
import { SnInputWithScan } from '../ui/BarcodeScannerModal';
import { SuggestionInput, type SuggestionOption } from '../ui/SuggestionInput';
import { PelangganDetailModal } from './PelangganDetailModal';
import type {
  InventarisNonPerangkat,
  InventarisPerangkat,
  KondisiPerangkat,
  Pelanggan,
} from '../../types/malahotspot';

export function InventarisPerangkatPage() {
  const {
    profile,
    perangkat,
    pelanggan,
    gangguan,
    perbaikan,
    pushToast,
    markLocalMutation,
    refreshData,
  } = useApp();
  const [search, setSearch] = useState('');
  const [kondisiFilter, setKondisiFilter] = useState('');
  const [healthFilter, setHealthFilter] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<InventarisPerangkat | null>(null);
  const [nama, setNama] = useState('');
  const [tipe, setTipe] = useState('');
  const [snSerial, setSnSerial] = useState('');
  const [kondisi, setKondisi] = useState<KondisiPerangkat>('Baik');
  const [lokasi, setLokasi] = useState('');
  const [tanggalBeli, setTanggalBeli] = useState('');
  const [garansiSampai, setGaransiSampai] = useState('');
  const [keterangan, setKeterangan] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);

  const [detailDevice, setDetailDevice] = useState<InventarisPerangkat | null>(null);
  const [detailCustomer, setDetailCustomer] = useState<Pelanggan | null>(null);
  const [syncingPelanggan, setSyncingPelanggan] = useState(false);

  const deviceHealthMap = useMemo(
    () => computeDeviceHealthMap(perangkat, pelanggan, gangguan, perbaikan),
    [gangguan, pelanggan, perbaikan, perangkat]
  );

  const customerLookup = useMemo(() => {
    const activeBySn = new Map<string, Pelanggan>();
    const activeByName = new Map<string, Pelanggan>();
    const anyBySn = new Map<string, Pelanggan>();
    const anyByName = new Map<string, Pelanggan>();

    for (const c of pelanggan) {
      const nameKey = c.nama.trim().toLowerCase();
      const snKey = (c.sn_perangkat || '').trim().toLowerCase();
      if (nameKey && !anyByName.has(nameKey)) anyByName.set(nameKey, c);
      if (snKey && !anyBySn.has(snKey)) anyBySn.set(snKey, c);
      if (!c.diarsipkan) {
        if (nameKey && !activeByName.has(nameKey)) activeByName.set(nameKey, c);
        if (snKey && !activeBySn.has(snKey)) activeBySn.set(snKey, c);
      }
    }

    return (d: InventarisPerangkat): Pelanggan | undefined => {
      const snKey = (d.sn_normalized || d.sn_serial || '').trim().toLowerCase();
      const holderKey = (d.lokasi_pemegang || '').trim().toLowerCase();
      if (snKey) {
        const hit = activeBySn.get(snKey) || anyBySn.get(snKey);
        if (hit) return hit;
      }
      if (holderKey) {
        return activeByName.get(holderKey) || anyByName.get(holderKey);
      }
      return undefined;
    };
  }, [pelanggan]);

  const missingSyncCount = useMemo(() => {
    const deviceSnSet = new Set<string>();
    for (const d of perangkat) {
      const snKey = (d.sn_normalized || d.sn_serial || '').trim().toLowerCase();
      if (snKey) deviceSnSet.add(snKey);
    }
    let count = 0;
    for (const c of pelanggan) {
      if (c.diarsipkan) continue;
      const snKey = (c.sn_perangkat || '').trim().toLowerCase();
      if (snKey && !deviceSnSet.has(snKey)) count += 1;
    }
    return count;
  }, [pelanggan, perangkat]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return perangkat.filter((d) => {
      if (!showArchived && d.diarsipkan) return false;
      if (showArchived && !d.diarsipkan) return false;
      if (kondisiFilter && d.kondisi !== kondisiFilter) return false;
      if (healthFilter) {
        const h = deviceHealthMap.get(d.id);
        if (healthFilter === 'berulang' && h?.level !== 'berulang') return false;
        if (
          healthFilter === 'garansi_kritis' &&
          h?.warranty.state !== 'habis' &&
          h?.warranty.state !== 'segera_habis'
        ) {
          return false;
        }
        if (healthFilter === 'garansi_aktif' && h?.warranty.state !== 'aktif') return false;
      }
      if (!q) return true;
      const cust = customerLookup(d);
      return (
        d.nama.toLowerCase().includes(q) ||
        (d.tipe || '').toLowerCase().includes(q) ||
        (d.sn_serial || '').toLowerCase().includes(q) ||
        (d.lokasi_pemegang || '').toLowerCase().includes(q) ||
        (d.keterangan || '').toLowerCase().includes(q) ||
        (cust?.nowa || '').toLowerCase().includes(q) ||
        (cust?.keterangan_lokasi || '').toLowerCase().includes(q) ||
        (cust?.koneksi || '').toLowerCase().includes(q) ||
        (cust?.vlan || '').toLowerCase().includes(q) ||
        (cust?.teknisi_nama || '').toLowerCase().includes(q)
      );
    });
  }, [customerLookup, deviceHealthMap, healthFilter, kondisiFilter, perangkat, search, showArchived]);

  const perangkatNameSuggestions = useMemo<SuggestionOption[]>(() => {
    const groups = new Map<
      string,
      {
        total: number;
        casingCounts: Map<string, number>;
        tipeCounts: Map<string, number>;
      }
    >();

    for (const d of perangkat) {
      const cleanNama = d.nama.trim();
      if (!cleanNama) continue;
      const key = cleanNama.toLowerCase();
      let g = groups.get(key);
      if (!g) {
        g = { total: 0, casingCounts: new Map(), tipeCounts: new Map() };
        groups.set(key, g);
      }
      g.total += 1;
      g.casingCounts.set(cleanNama, (g.casingCounts.get(cleanNama) || 0) + 1);
      const cleanTipe = (d.tipe || '').trim();
      if (cleanTipe) {
        g.tipeCounts.set(cleanTipe, (g.tipeCounts.get(cleanTipe) || 0) + 1);
      }
    }

    const pickTop = (counts: Map<string, number>): string => {
      let best = '';
      let max = -1;
      for (const [label, cnt] of counts.entries()) {
        if (cnt > max) {
          max = cnt;
          best = label;
        }
      }
      return best;
    };

    return Array.from(groups.values())
      .map((g) => {
        const canonicalNama = pickTop(g.casingCounts);
        const topTipe = pickTop(g.tipeCounts);
        return {
          value: canonicalNama,
          hint: topTipe ? `${g.total} unit · ${topTipe}` : `${g.total} unit`,
          meta: topTipe ? { tipe: topTipe } : undefined,
        };
      })
      .sort((a, b) => a.value.localeCompare(b.value, 'id'));
  }, [perangkat]);

  const perangkatTipeSuggestions = useMemo<SuggestionOption[]>(() => {
    const groups = new Map<string, { total: number; casingCounts: Map<string, number> }>();
    for (const d of perangkat) {
      const cleanTipe = (d.tipe || '').trim();
      if (!cleanTipe) continue;
      const key = cleanTipe.toLowerCase();
      let g = groups.get(key);
      if (!g) {
        g = { total: 0, casingCounts: new Map() };
        groups.set(key, g);
      }
      g.total += 1;
      g.casingCounts.set(cleanTipe, (g.casingCounts.get(cleanTipe) || 0) + 1);
    }

    return Array.from(groups.values())
      .map((g) => {
        let best = '';
        let max = -1;
        for (const [label, cnt] of g.casingCounts.entries()) {
          if (cnt > max) {
            max = cnt;
            best = label;
          }
        }
        return { value: best, hint: `${g.total} unit` };
      })
      .sort((a, b) => a.value.localeCompare(b.value, 'id'));
  }, [perangkat]);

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
    setTanggalBeli('');
    setGaransiSampai('');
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
    setTanggalBeli(d.tanggal_beli || '');
    setGaransiSampai(d.garansi_sampai || '');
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
      const deviceLabel = [nama.trim(), lokasi.trim()].filter(Boolean).join(' - ');
      if (!editing) {
        const tempId = crypto.randomUUID();
        let foto: string | null = null;
        let foto_path: string | null = null;
        if (photoFile) {
          const up = await uploadValidatedPhoto('inventaris_perangkat', tempId, photoFile, false, deviceLabel);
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
            tanggal_beli: tanggalBeli || null,
            garansi_sampai: garansiSampai || null,
            keterangan: keterangan.trim() || null,
          }),
        });
        await refreshData(true);
        pushToast({ type: 'success', title: 'Perangkat baru ditambahkan.' });
      } else if (isAdmin) {
        let foto = editing.foto ?? null;
        let foto_path = editing.foto_path ?? null;
        if (photoFile) {
          const up = await uploadValidatedPhoto('inventaris_perangkat', editing.id, photoFile, false, deviceLabel);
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
            tanggal_beli: tanggalBeli || null,
            garansi_sampai: garansiSampai || null,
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
        if ((tanggalBeli || null) !== (editing.tanggal_beli || null)) {
          oldVals.tanggal_beli = editing.tanggal_beli || null;
          newVals.tanggal_beli = tanggalBeli || null;
        }
        if ((garansiSampai || null) !== (editing.garansi_sampai || null)) {
          oldVals.garansi_sampai = editing.garansi_sampai || null;
          newVals.garansi_sampai = garansiSampai || null;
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

  const handleSyncCustomerRouters = async () => {
    setSyncingPelanggan(true);
    try {
      const res = await apiFetch<{ ok: boolean; syncedCount: number }>(
        '/api/inventaris-perangkat/sync-pelanggan',
        { method: 'POST' }
      );
      await refreshData(true);
      pushToast({
        type: 'success',
        title:
          res.syncedCount > 0
            ? `${res.syncedCount} router pelanggan berhasil disinkronkan.`
            : 'Semua router pelanggan sudah tersinkron.',
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal menyinkronkan router pelanggan',
        description: toFriendlyIndonesianError(err),
      });
    } finally {
      setSyncingPelanggan(false);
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
            placeholder="Cari nama perangkat, tipe, SN, pelanggan, alamat, atau koneksi..."
          />
          <select
            value={kondisiFilter}
            onChange={(e) => {
              setKondisiFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <option value="">Semua Kondisi</option>
            <option value="Baik">Baik</option>
            <option value="Terpasang">Terpasang</option>
            <option value="Rusak">Rusak</option>
            <option value="Nonaktif">Nonaktif</option>
          </select>
          <select
            value={healthFilter}
            onChange={(e) => {
              setHealthFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <option value="">Semua Kesehatan &amp; Garansi</option>
            <option value="berulang">Gangguan Berulang (30 Hr)</option>
            <option value="garansi_kritis">Garansi Segera Habis / Habis</option>
            <option value="garansi_aktif">Garansi Aktif</option>
          </select>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isAdmin && missingSyncCount > 0 && (
            <button
              type="button"
              disabled={syncingPelanggan}
              onClick={() => void handleSyncCustomerRouters()}
              className="px-3 py-2 text-xs font-medium rounded-lg border border-sky-300 dark:border-sky-700 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingPelanggan ? 'animate-spin' : ''}`} />
              Sinkron Router ({missingSyncCount})
            </button>
          )}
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
                <th className="text-left px-4 py-3 font-medium">Lokasi / Pemegang & Detail Terpasang</th>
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
                paginated.map((d) => {
                  const matchedCustomer = customerLookup(d);
                  const health = deviceHealthMap.get(d.id);
                  const metaLine = [
                    matchedCustomer?.koneksi || '',
                    matchedCustomer?.vlan ? `VLAN ${matchedCustomer.vlan}` : '',
                    matchedCustomer?.teknisi_nama ? `PJ: ${matchedCustomer.teknisi_nama}` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ');

                  return (
                    <tr key={d.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 align-top">
                      <td className="px-4 py-3 font-medium">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setDetailDevice(d)}
                            className="text-left hover:text-sky-600 dark:hover:text-sky-400 hover:underline"
                          >
                            {d.nama}
                          </button>
                          {sanitizeSafeHref(d.foto) && (
                            <a href={sanitizeSafeHref(d.foto)} target="_blank" rel="noopener noreferrer" className="text-sky-600">
                              <ImageIcon className="w-3.5 h-3.5" />
                            </a>
                          )}
                        </div>
                        {health && health.warranty.state !== 'tanpa_data' && (
                          <div className="mt-1">
                            <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium ${health.warranty.badgeClass}`}>
                              <ShieldCheck className="w-3 h-3" />
                              {health.warranty.label}
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500">{d.tipe || '-'}</td>
                      <td className="px-4 py-3 font-mono text-xs">{d.sn_serial || '-'}</td>
                      <td className="px-4 py-3 space-y-1">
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
                        {health && health.level === 'berulang' && (
                          <div>
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-[10px] font-semibold">
                              <AlertTriangle className="w-3 h-3" />
                              Berulang ({Math.max(health.incidentsLast30Days, health.repairCount)}x)
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs space-y-1 max-w-sm">
                        <div className="flex flex-wrap items-center gap-2">
                          {matchedCustomer ? (
                            <button
                              type="button"
                              onClick={() => setDetailCustomer(matchedCustomer)}
                              className="font-medium text-sky-700 dark:text-sky-400 hover:underline text-left"
                            >
                              {matchedCustomer.nama}
                            </button>
                          ) : (
                            <span className="font-medium text-slate-700 dark:text-slate-200">
                              {d.lokasi_pemegang || '-'}
                            </span>
                          )}
                          {matchedCustomer?.nowa && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-500">
                              <Phone className="w-3 h-3" />
                              {matchedCustomer.nowa}
                            </span>
                          )}
                        </div>

                        {matchedCustomer?.keterangan_lokasi && (
                          <p
                            className="text-[11px] text-slate-600 dark:text-slate-300 flex items-start gap-1"
                            title={matchedCustomer.keterangan_lokasi}
                          >
                            <MapPin className="w-3 h-3 mt-0.5 shrink-0 text-slate-400" />
                            <span className="line-clamp-2">{matchedCustomer.keterangan_lokasi}</span>
                          </p>
                        )}

                        {(metaLine || sanitizeSafeHref(matchedCustomer?.link_maps)) && (
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                            {metaLine && <span>{metaLine}</span>}
                            {sanitizeSafeHref(matchedCustomer?.link_maps) && (
                              <a
                                href={sanitizeSafeHref(matchedCustomer?.link_maps)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 hover:underline"
                              >
                                <ExternalLink className="w-3 h-3" />
                                Maps
                              </a>
                            )}
                          </div>
                        )}

                        {!matchedCustomer && d.keterangan && (
                          <p
                            className="text-[11px] text-slate-500 whitespace-pre-line line-clamp-2"
                            title={d.keterangan}
                          >
                            {d.keterangan}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                        <button
                          type="button"
                          onClick={() => setDetailDevice(d)}
                          className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                          title="Lihat detail & lokasi terpasang"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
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
              <SuggestionInput
                required
                value={nama}
                onChange={setNama}
                suggestions={perangkatNameSuggestions}
                onSelectSuggestion={(opt) => {
                  if (!tipe.trim() && opt.meta?.tipe) {
                    setTipe(opt.meta.tipe);
                  }
                }}
                placeholder="Contoh: ONT ZTE F609, Router TP-Link..."
                sectionTitle="Nama perangkat yang pernah diisi"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Tipe / Model</label>
              <SuggestionInput
                value={tipe}
                onChange={setTipe}
                suggestions={perangkatTipeSuggestions}
                placeholder="Contoh: F609, WR840N..."
                sectionTitle="Tipe / model yang pernah diisi"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">SN / Serial (Unik)</label>
              <SnInputWithScan
                value={snSerial}
                onChange={setSnSerial}
                placeholder="Ketik atau pindai SN router..."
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
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Tanggal Beli (Opsional)</label>
              <input
                type="date"
                value={tanggalBeli}
                onChange={(e) => setTanggalBeli(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Garansi Sampai (Opsional)</label>
              <input
                type="date"
                value={garansiSampai}
                onChange={(e) => setGaransiSampai(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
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

      <ModalShell
        open={Boolean(detailDevice)}
        title={detailDevice ? `Detail Perangkat · ${detailDevice.nama}` : 'Detail Perangkat'}
        onClose={() => setDetailDevice(null)}
      >
        {detailDevice &&
          (() => {
            const matched = customerLookup(detailDevice);
            const detailHealth = deviceHealthMap.get(detailDevice.id);
            return (
              <div className="space-y-4 text-sm">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
                  <div>
                    <div className="text-[11px] text-slate-500">Nama Perangkat</div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      {detailDevice.nama}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Tipe / Model</div>
                    <div className="font-medium">{detailDevice.tipe || '-'}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">SN / Serial</div>
                    <div className="font-mono text-xs">{detailDevice.sn_serial || '-'}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Status / Kondisi</div>
                    <div className="mt-0.5">
                      <StatusText
                        label={detailDevice.kondisi}
                        tone={
                          detailDevice.kondisi === 'Baik'
                            ? 'success'
                            : detailDevice.kondisi === 'Terpasang'
                            ? 'info'
                            : detailDevice.kondisi === 'Rusak'
                            ? 'danger'
                            : 'neutral'
                        }
                      />
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Tanggal Beli</div>
                    <div className="font-mono text-xs">{detailDevice.tanggal_beli || '-'}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Status Garansi</div>
                    <div className="mt-0.5">
                      {detailHealth ? (
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium ${detailHealth.warranty.badgeClass}`}>
                          <ShieldCheck className="w-3.5 h-3.5" />
                          {detailHealth.warranty.label}
                        </span>
                      ) : (
                        '-'
                      )}
                    </div>
                  </div>
                  <div className="sm:col-span-2">
                    <div className="text-[11px] text-slate-500">Lokasi / Pemegang</div>
                    <div className="font-medium">{detailDevice.lokasi_pemegang || '-'}</div>
                  </div>
                  {detailHealth && (
                    <div className="sm:col-span-2 pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-3 text-xs">
                      <span>
                        Gangguan 30 hari: <strong>{detailHealth.incidentsLast30Days}x</strong>
                      </span>
                      <span>
                        Total riwayat perbaikan: <strong>{detailHealth.repairCount}x</strong>
                      </span>
                      {detailHealth.level === 'berulang' && (
                        <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-semibold">
                          <AlertTriangle className="w-3.5 h-3.5" /> Perangkat/pelanggan terdeteksi gangguan berulang
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {matched && (
                  <div className="p-3.5 rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/50 dark:bg-sky-950/30 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Lokasi Terpasang (Data Pelanggan)
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setDetailDevice(null);
                          setDetailCustomer(matched);
                        }}
                        className="text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
                      >
                        Buka Profil Lengkap
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                      <div>
                        <span className="text-slate-500">Pelanggan: </span>
                        <span className="font-medium">{matched.nama}</span>
                      </div>
                      <div>
                        <span className="text-slate-500">No. WA: </span>
                        <span className="font-mono">{matched.nowa}</span>
                      </div>
                      <div className="sm:col-span-2">
                        <span className="text-slate-500">Alamat / Lokasi: </span>
                        <span>{matched.keterangan_lokasi || '-'}</span>
                      </div>
                      <div>
                        <span className="text-slate-500">Koneksi / VLAN: </span>
                        <span className="font-mono">
                          {[matched.koneksi || '-', matched.vlan ? `VLAN ${matched.vlan}` : '-'].join(' · ')}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500">Teknisi PJ: </span>
                        <span>{matched.teknisi_nama || '-'}</span>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
                      {sanitizeSafeHref(matched.link_maps) && (
                        <a
                          href={sanitizeSafeHref(matched.link_maps)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 hover:underline"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          Buka di Google Maps
                        </a>
                      )}
                      {sanitizeSafeHref(matched.foto_rumah) && (
                        <a
                          href={sanitizeSafeHref(matched.foto_rumah)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:underline"
                        >
                          <ImageIcon className="w-3.5 h-3.5" />
                          Foto Rumah Pelanggan
                        </a>
                      )}
                    </div>
                  </div>
                )}

                {detailDevice.keterangan && (
                  <div>
                    <div className="text-xs font-medium text-slate-500 mb-1">
                      Catatan / Keterangan Lengkap Perangkat
                    </div>
                    <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs whitespace-pre-line text-slate-700 dark:text-slate-200">
                      {detailDevice.keterangan}
                    </div>
                  </div>
                )}

                {sanitizeSafeHref(detailDevice.foto) && (
                  <div>
                    <a
                      href={sanitizeSafeHref(detailDevice.foto)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs text-sky-600 dark:text-sky-400 hover:underline"
                    >
                      <ImageIcon className="w-3.5 h-3.5" />
                      Lihat Foto Perangkat
                    </a>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setDetailDevice(null)}
                    className="px-4 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700"
                  >
                    Tutup
                  </button>
                  {!detailDevice.diarsipkan && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = detailDevice;
                        setDetailDevice(null);
                        openEdit(target);
                      }}
                      className="px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 dark:bg-sky-600 text-white"
                    >
                      {isAdmin ? 'Edit Perangkat' : 'Ajukan Ubah'}
                    </button>
                  )}
                </div>
              </div>
            );
          })()}
      </ModalShell>

      <PelangganDetailModal
        customer={detailCustomer}
        onClose={() => setDetailCustomer(null)}
      />
    </div>
  );
}

export function InventarisNonPerangkatPage() {
  const { profile, nonPerangkat, mutasi, pushToast, markLocalMutation, refreshData } = useApp();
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

  const barangNameSuggestions = useMemo<SuggestionOption[]>(() => {
    const map = new Map<string, SuggestionOption>();

    for (const b of nonPerangkat) {
      const clean = b.nama_barang.trim();
      if (!clean) continue;
      map.set(clean.toLowerCase(), {
        value: clean,
        hint: b.diarsipkan
          ? `Diarsipkan · ${b.satuan}`
          : `Sudah terdaftar · Stok ${b.stok} ${b.satuan}`,
        meta: { satuan: b.satuan },
      });
    }

    for (const m of mutasi) {
      const clean = (m.barang_nama || '').trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          value: clean,
          hint: m.barang_satuan ? `Riwayat · ${m.barang_satuan}` : 'Riwayat mutasi',
          meta: m.barang_satuan ? { satuan: m.barang_satuan } : undefined,
        });
      }
    }

    return Array.from(map.values()).sort((a, b) => a.value.localeCompare(b.value, 'id'));
  }, [mutasi, nonPerangkat]);

  const satuanSuggestions = useMemo<SuggestionOption[]>(() => {
    const counts = new Map<string, { label: string; total: number }>();
    for (const b of nonPerangkat) {
      const clean = b.satuan.trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      const existing = counts.get(key);
      if (existing) {
        existing.total += 1;
      } else {
        counts.set(key, { label: clean, total: 1 });
      }
    }

    const defaults = ['pcs', 'meter', 'roll', 'unit', 'box', 'pack'];
    for (const def of defaults) {
      if (!counts.has(def)) {
        counts.set(def, { label: def, total: 0 });
      }
    }

    return Array.from(counts.values())
      .map((item) => ({
        value: item.label,
        hint: item.total > 0 ? `${item.total} barang` : 'Umum',
      }))
      .sort((a, b) => a.value.localeCompare(b.value, 'id'));
  }, [nonPerangkat]);

  const duplicateBarangMatch = useMemo(() => {
    const norm = namaBarang.trim().toLowerCase();
    if (!norm) return null;
    return nonPerangkat.find((b) => b.id !== editing?.id && b.nama_normalized === norm) || null;
  }, [editing?.id, namaBarang, nonPerangkat]);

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
              <SuggestionInput
                required
                value={namaBarang}
                onChange={setNamaBarang}
                suggestions={barangNameSuggestions}
                onSelectSuggestion={(opt) => {
                  if (opt.meta?.satuan) {
                    setSatuan(opt.meta.satuan);
                  }
                }}
                placeholder="Contoh: Kabel Dropcore 1 Core, Konektor SC..."
                sectionTitle="Nama barang yang pernah diisi"
              />
              {duplicateBarangMatch && (
                <p className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">
                  "{duplicateBarangMatch.nama_barang}" sudah terdaftar ({duplicateBarangMatch.diarsipkan ? 'Diarsipkan' : `Stok ${duplicateBarangMatch.stok} ${duplicateBarangMatch.satuan}`}). Tambahkan pembeda bila ini varian baru, atau catat stok lewat Mutasi Inventaris.
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Satuan *</label>
              <SuggestionInput
                required
                value={satuan}
                onChange={setSatuan}
                suggestions={satuanSuggestions}
                placeholder="meter, pcs, roll..."
                sectionTitle="Satuan yang pernah dipakai"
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
