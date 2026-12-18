import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  Cable,
  Crosshair,
  Edit3,
  ExternalLink,
  Eye,
  Image as ImageIcon,
  Plus,
  Router,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiFetch, toFriendlyIndonesianError } from '../../services/firebaseClient';
import { uploadValidatedPhoto } from '../../services/storageService';
import { ajukanUsulanPerubahan } from '../../services/usulanService';
import { computeCustomerHealthMap } from '../../utils/deviceHealth';
import { sanitizeSafeHref } from '../../utils/mapsLinks';
import { ModalShell, PaginationBar, PhotoUploadField, SearchInput, StatusText } from '../ui/DataTableControls';
import { SnInputWithScan } from '../ui/BarcodeScannerModal';
import { SuggestionInput, type SuggestionOption } from '../ui/SuggestionInput';
import { PelangganDetailModal } from './PelangganDetailModal';
import type { InventarisPerangkat, Pelanggan } from '../../types/malahotspot';

const AUTO_DEVICE_NOTE_PREFIXES = [
  'Terpasang di:',
  'Alamat/Lokasi:',
  'Koneksi:',
  'Teknisi PJ:',
  'Maps:',
];

function extractCustomDeviceNoteClient(raw?: string | null): string {
  if (!raw) return '';
  const kept: string[] = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (AUTO_DEVICE_NOTE_PREFIXES.some((prefix) => line.startsWith(prefix))) continue;
    if (line.startsWith('Catatan:')) {
      const rest = line.slice('Catatan:'.length).trim();
      if (rest) kept.push(rest);
      continue;
    }
    kept.push(line);
  }
  return kept.join('\n').trim();
}

export function PelangganPage() {
  const {
    profile,
    pelanggan,
    odp,
    gangguan,
    perbaikan,
    perangkat,
    usersPublic,
    pushToast,
    markLocalMutation,
    upsertPerangkatLocal,
    refreshData,
  } = useApp();
  const [search, setSearch] = useState('');
  const [teknisiFilter, setTeknisiFilter] = useState('');
  const [odpFilter, setOdpFilter] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [detailCustomer, setDetailCustomer] = useState<Pelanggan | null>(null);
  const [editing, setEditing] = useState<Pelanggan | null>(null);
  const [nama, setNama] = useState('');
  const [nowa, setNowa] = useState('');
  const [snPerangkat, setSnPerangkat] = useState('');
  const [koneksi, setKoneksi] = useState('');
  const [vlan, setVlan] = useState('');
  const [teknisiId, setTeknisiId] = useState('');
  const [odpId, setOdpId] = useState('');
  const [portOdp, setPortOdp] = useState('');
  const [linkMaps, setLinkMaps] = useState('');
  const [ketLokasi, setKetLokasi] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);

  const [routerMode, setRouterMode] = useState<'baru' | 'stok'>('baru');
  const [routerId, setRouterId] = useState('');
  const [routerNama, setRouterNama] = useState('');
  const [routerTipe, setRouterTipe] = useState('');
  const [routerKeterangan, setRouterKeterangan] = useState('');

  const [locatingGps, setLocatingGps] = useState(false);
  const [saving, setSaving] = useState(false);

  const activeOdps = useMemo(
    () => odp.filter((o) => !o.diarsipkan).sort((a, b) => a.kode_odp.localeCompare(b.kode_odp, 'id')),
    [odp]
  );

  const customerHealthMap = useMemo(
    () => computeCustomerHealthMap(pelanggan, gangguan, perbaikan, perangkat),
    [gangguan, pelanggan, perbaikan, perangkat]
  );

  const selectedOdpObj = useMemo(
    () => activeOdps.find((o) => o.id === odpId) || null,
    [activeOdps, odpId]
  );

  const portOccupantsByOdp = useMemo(() => {
    const map = new Map<string, Map<number, Pelanggan>>();
    for (const c of pelanggan) {
      if (c.diarsipkan || !c.odp_id || !c.port_odp) continue;
      let inner = map.get(c.odp_id);
      if (!inner) {
        inner = new Map();
        map.set(c.odp_id, inner);
      }
      inner.set(c.port_odp, c);
    }
    return map;
  }, [pelanggan]);

  const availableStockRouters = useMemo(
    () =>
      perangkat
        .filter((d) => !d.diarsipkan && d.kondisi === 'Baik')
        .sort((a, b) => a.nama.localeCompare(b.nama, 'id')),
    [perangkat]
  );

  const routerNameSuggestions = useMemo<SuggestionOption[]>(() => {
    const groups = new Map<
      string,
      { total: number; casingCounts: Map<string, number>; tipeCounts: Map<string, number> }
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

  const routerTipeSuggestions = useMemo<SuggestionOption[]>(() => {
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

  const findAttachedDevice = useMemo(() => {
    const activeInstalled = perangkat.filter((d) => !d.diarsipkan && d.kondisi === 'Terpasang');
    return (p: Pelanggan): InventarisPerangkat | undefined => {
      const cleanName = p.nama.trim().toLowerCase();
      const cleanSn = (p.sn_perangkat || '').trim().toLowerCase();
      return (
        activeInstalled.find(
          (d) => cleanSn && (d.sn_normalized || '').trim().toLowerCase() === cleanSn
        ) ||
        activeInstalled.find((d) => (d.lokasi_pemegang || '').trim().toLowerCase() === cleanName)
      );
    };
  }, [perangkat]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return pelanggan.filter((p) => {
      if (!showArchived && p.diarsipkan) return false;
      if (showArchived && !p.diarsipkan) return false;
      if (teknisiFilter && p.teknisi_id !== teknisiFilter) return false;
      if (odpFilter === '__none__' && p.odp_id) return false;
      if (odpFilter && odpFilter !== '__none__' && p.odp_id !== odpFilter) return false;
      if (!q) return true;
      const attached = findAttachedDevice(p);
      return (
        p.nama.toLowerCase().includes(q) ||
        p.nowa.toLowerCase().includes(q) ||
        (p.sn_perangkat || '').toLowerCase().includes(q) ||
        (attached?.nama || '').toLowerCase().includes(q) ||
        (attached?.tipe || '').toLowerCase().includes(q) ||
        (p.koneksi || '').toLowerCase().includes(q) ||
        (p.vlan || '').toLowerCase().includes(q) ||
        (p.odp_nama || '').toLowerCase().includes(q) ||
        (p.teknisi_nama || '').toLowerCase().includes(q) ||
        (p.keterangan_lokasi || '').toLowerCase().includes(q)
      );
    });
  }, [findAttachedDevice, odpFilter, pelanggan, search, showArchived, teknisiFilter]);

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
    setOdpId('');
    setPortOdp('');
    setLinkMaps('');
    setKetLokasi('');
    setPhotoFile(null);
    setRouterMode('baru');
    setRouterId('');
    setRouterNama('');
    setRouterTipe('');
    setRouterKeterangan('');
    setModalOpen(true);
  };

  const openEdit = (p: Pelanggan) => {
    const attached = findAttachedDevice(p);
    setEditing(p);
    setNama(p.nama);
    setNowa(p.nowa);
    setSnPerangkat(p.sn_perangkat || attached?.sn_serial || '');
    setKoneksi(p.koneksi || '');
    setVlan(p.vlan || '');
    setTeknisiId(p.teknisi_id || '');
    setOdpId(p.odp_id || '');
    setPortOdp(p.port_odp ? String(p.port_odp) : '');
    setLinkMaps(p.link_maps || '');
    setKetLokasi(p.keterangan_lokasi || '');
    setPhotoFile(null);
    setRouterMode('baru');
    setRouterId(attached?.id || '');
    setRouterNama(attached?.nama || '');
    setRouterTipe(attached?.tipe || '');
    setRouterKeterangan(extractCustomDeviceNoteClient(attached?.keterangan));
    setModalOpen(true);
  };

  const handleSelectStockRouter = (selectedId: string) => {
    setRouterId(selectedId);
    const dev = availableStockRouters.find((d) => d.id === selectedId);
    if (dev) {
      setRouterNama(dev.nama);
      setRouterTipe(dev.tipe || '');
      if (dev.sn_serial) {
        setSnPerangkat(dev.sn_serial);
      }
      setRouterKeterangan(extractCustomDeviceNoteClient(dev.keterangan));
    }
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
      const photoLabel = [nama.trim(), ketLokasi.trim()].filter(Boolean).join(' - ');

      if (!editing) {
        const tempId = crypto.randomUUID();
        let foto_rumah: string | null = null;
        let foto_rumah_path: string | null = null;
        if (photoFile) {
          const up = await uploadValidatedPhoto('pelanggan', tempId, photoFile, false, photoLabel);
          foto_rumah = up.url;
          foto_rumah_path = up.path;
        }
        const res = await apiFetch<{
          id: string;
          customer?: Pelanggan;
          device?: InventarisPerangkat | null;
        }>('/api/pelanggan', {
          method: 'POST',
          body: JSON.stringify({
            nama: nama.trim(),
            nowa: nowa.trim(),
            sn_perangkat: snPerangkat.trim() || null,
            koneksi: koneksi.trim() || null,
            vlan: vlan.trim() || null,
            teknisi_id: teknisiId || null,
            teknisi_nama: tekNama,
            odp_id: odpId || null,
            port_odp: odpId && portOdp ? Number(portOdp) : null,
            link_maps: linkMaps.trim() || null,
            keterangan_lokasi: ketLokasi.trim() || null,
            foto_rumah,
            foto_rumah_path,
            router_id: routerMode === 'stok' && routerId ? routerId : null,
            router_nama: routerNama.trim() || null,
            router_tipe: routerTipe.trim() || null,
            router_keterangan: routerKeterangan.trim() || null,
          }),
        });
        if (res.device?.id) {
          upsertPerangkatLocal(res.device);
        }
        await refreshData(true);
        pushToast({
          type: 'success',
          title: 'Pelanggan baru ditambahkan.',
          description: res.device
            ? `Router "${res.device.nama}" otomatis tercatat Terpasang di Daftar Perangkat.`
            : undefined,
        });
      } else if (isAdmin) {
        let foto_rumah = editing.foto_rumah ?? null;
        let foto_rumah_path = editing.foto_rumah_path ?? null;
        if (photoFile) {
          const up = await uploadValidatedPhoto('pelanggan', editing.id, photoFile, false, photoLabel);
          foto_rumah = up.url;
          foto_rumah_path = up.path;
        }
        const res = await apiFetch<{
          ok: boolean;
          device?: InventarisPerangkat | null;
        }>(`/api/pelanggan/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            nama: nama.trim(),
            nowa: nowa.trim(),
            sn_perangkat: snPerangkat.trim() || null,
            koneksi: koneksi.trim() || null,
            vlan: vlan.trim() || null,
            teknisi_id: teknisiId || null,
            teknisi_nama: tekNama,
            odp_id: odpId || null,
            port_odp: odpId && portOdp ? Number(portOdp) : null,
            link_maps: linkMaps.trim() || null,
            keterangan_lokasi: ketLokasi.trim() || null,
            foto_rumah,
            foto_rumah_path,
            router_id: routerId || null,
            router_nama: routerNama.trim() || null,
            router_tipe: routerTipe.trim() || null,
            router_keterangan: routerKeterangan.trim() || null,
          }),
        });
        if (res.device?.id) {
          upsertPerangkatLocal(res.device);
        }
        await refreshData(true);
        pushToast({ type: 'success', title: 'Data pelanggan & perangkat diperbarui.' });
      } else {
        // Teknisi: keterangan_lokasi & foto_rumah bisa langsung; field master lain lewat usulan!
        const directLocChanged = ketLokasi.trim() !== (editing.keterangan_lokasi || '');
        if (directLocChanged || photoFile) {
          let foto_rumah = editing.foto_rumah ?? null;
          let foto_rumah_path = editing.foto_rumah_path ?? null;
          if (photoFile) {
            const up = await uploadValidatedPhoto('pelanggan', editing.id, photoFile, false, photoLabel);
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
        const nextPortVal = odpId && portOdp ? Number(portOdp) : null;
        if ((odpId || null) !== (editing.odp_id || null)) {
          oldFields.odp_id = editing.odp_id || null;
          proposedFields.odp_id = odpId || null;
        }
        if (nextPortVal !== (editing.port_odp ?? null)) {
          oldFields.port_odp = editing.port_odp ?? null;
          proposedFields.port_odp = nextPortVal;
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

  const handleUseCurrentGps = () => {
    if (!navigator.geolocation) {
      pushToast({ type: 'error', title: 'Perangkat tidak mendukung GPS browser.' });
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude.toFixed(6);
        const lng = pos.coords.longitude.toFixed(6);
        setLinkMaps(`https://maps.google.com/?q=${lat},${lng}`);
        setLocatingGps(false);
        pushToast({ type: 'success', title: 'Koordinat GPS terisi', description: `${lat}, ${lng}` });
      },
      () => {
        setLocatingGps(false);
        pushToast({ type: 'error', title: 'Gagal mengambil lokasi GPS. Periksa izin lokasi browser.' });
      },
      { enableHighAccuracy: true, timeout: 10_000 }
    );
  };

  const canEditRouterDetails = !editing || isAdmin;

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
            placeholder="Cari nama, No/WA, SN, router, koneksi, VLAN, teknisi, atau lokasi..."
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
          {activeOdps.length > 0 && (
            <select
              value={odpFilter}
              onChange={(e) => {
                setOdpFilter(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <option value="">Semua ODP</option>
              <option value="__none__">Belum Terpetakan ODP</option>
              {activeOdps.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.kode_odp}
                </option>
              ))}
            </select>
          )}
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
                <th className="text-left px-4 py-3 font-medium">Router · SN · ODP · VLAN</th>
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
                paginated.map((p) => {
                  const attached = findAttachedDevice(p);
                  const health = customerHealthMap.get(p.id);
                  return (
                    <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => setDetailCustomer(p)}
                          className="font-medium text-left text-slate-900 dark:text-slate-100 hover:text-sky-600 dark:hover:text-sky-400 hover:underline"
                        >
                          {p.nama}
                        </button>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {p.diarsipkan && <StatusText label="Nonaktif" tone="danger" />}
                          {!p.diarsipkan && health?.level === 'berulang' && (
                            <span
                              title={`${health.incidentsLast30Days} gangguan/perbaikan dalam 30 hari terakhir`}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-[10px] font-semibold"
                            >
                              <AlertTriangle className="w-3 h-3" />
                              Berulang ({health.incidentsLast30Days}x / 30hr)
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs">{p.nowa}</td>
                      <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300 space-y-0.5">
                        {attached && (
                          <div className="font-medium text-slate-900 dark:text-slate-100">
                            {attached.nama}
                            {attached.tipe ? ` (${attached.tipe})` : ''}
                          </div>
                        )}
                        <div className="font-mono">
                          {[p.sn_perangkat || '-', p.koneksi || '-', p.vlan ? `VLAN ${p.vlan}` : '-'].join(' · ')}
                        </div>
                        {p.odp_nama && (
                          <div className="inline-flex items-center gap-1 text-[11px] text-violet-700 dark:text-violet-300 font-medium">
                            <Cable className="w-3 h-3" />
                            {p.odp_nama}
                            {p.port_odp ? ` · Port ${p.port_odp}` : ''}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs">{p.teknisi_nama || '-'}</td>
                      <td className="px-4 py-3 text-xs space-y-1">
                        {p.keterangan_lokasi && (
                          <p className="text-slate-600 dark:text-slate-300 max-w-xs truncate">
                            {p.keterangan_lokasi}
                          </p>
                        )}
                        <div className="flex items-center gap-3">
                          {sanitizeSafeHref(p.link_maps) && (
                            <a
                              href={sanitizeSafeHref(p.link_maps)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 hover:underline"
                            >
                              <ExternalLink className="w-3 h-3" />
                              Buka di Google Maps
                            </a>
                          )}
                          {sanitizeSafeHref(p.foto_rumah) && (
                            <a
                              href={sanitizeSafeHref(p.foto_rumah)}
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
                        <button
                          type="button"
                          onClick={() => setDetailCustomer(p)}
                          title="Lihat detail & riwayat teknis pelanggan"
                          className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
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
            <div className="sm:col-span-2">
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
            <div>
              <label className="block text-xs font-medium mb-1">ODP / Tiang Distribusi</label>
              <select
                value={odpId}
                onChange={(e) => {
                  setOdpId(e.target.value);
                  setPortOdp('');
                }}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">-- Belum dipetakan ke ODP --</option>
                {activeOdps.map((o) => {
                  const used = pelanggan.filter((c) => !c.diarsipkan && c.odp_id === o.id).length;
                  return (
                    <option key={o.id} value={o.id}>
                      {o.kode_odp} · 1:{o.kapasitas_port} ({used}/{o.kapasitas_port} port)
                    </option>
                  );
                })}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Nomor Port ODP</label>
              <select
                value={portOdp}
                disabled={!selectedOdpObj}
                onChange={(e) => setPortOdp(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-50"
              >
                <option value="">-- Tanpa nomor port --</option>
                {selectedOdpObj &&
                  Array.from({ length: selectedOdpObj.kapasitas_port }, (_, i) => i + 1).map((num) => {
                    const occupant = portOccupantsByOdp.get(selectedOdpObj.id)?.get(num);
                    const takenByOther = Boolean(occupant && occupant.id !== editing?.id);
                    return (
                      <option key={num} value={String(num)} disabled={takenByOther}>
                        Port {num}
                        {takenByOther ? ` (Dipakai: ${occupant!.nama})` : occupant ? ' (Port saat ini)' : ' (Kosong)'}
                      </option>
                    );
                  })}
              </select>
            </div>
          </div>

          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Router className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Data Router / Perangkat Terpasang
                </span>
              </div>
              {canEditRouterDetails && availableStockRouters.length > 0 && (
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setRouterMode('baru');
                      if (!editing) {
                        setRouterId('');
                      }
                    }}
                    className={`px-2.5 py-1 font-medium ${
                      routerMode === 'baru'
                        ? 'bg-slate-900 dark:bg-sky-600 text-white'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Input Router
                  </button>
                  <button
                    type="button"
                    onClick={() => setRouterMode('stok')}
                    className={`px-2.5 py-1 font-medium ${
                      routerMode === 'stok'
                        ? 'bg-slate-900 dark:bg-sky-600 text-white'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Pilih Stok ({availableStockRouters.length})
                  </button>
                </div>
              )}
            </div>

            {canEditRouterDetails && routerMode === 'stok' && availableStockRouters.length > 0 && (
              <div>
                <label className="block text-xs font-medium mb-1">Pilih Router dari Stok (Kondisi Baik)</label>
                <select
                  value={routerId}
                  onChange={(e) => handleSelectStockRouter(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="">-- Pilih unit router dari stok --</option>
                  {availableStockRouters.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.nama}
                      {d.tipe ? ` (${d.tipe})` : ''}
                      {d.sn_serial ? ` · SN: ${d.sn_serial}` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {canEditRouterDetails && (
                <>
                  <div>
                    <label className="block text-xs font-medium mb-1">Nama Router / Perangkat</label>
                    <SuggestionInput
                      value={routerNama}
                      onChange={setRouterNama}
                      suggestions={routerNameSuggestions}
                      onSelectSuggestion={(opt) => {
                        if (!routerTipe.trim() && opt.meta?.tipe) {
                          setRouterTipe(opt.meta.tipe);
                        }
                      }}
                      placeholder="Contoh: ONT ZTE F609, TP-Link WR840N..."
                      sectionTitle="Nama router yang pernah diisi"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Tipe / Model Router</label>
                    <SuggestionInput
                      value={routerTipe}
                      onChange={setRouterTipe}
                      suggestions={routerTipeSuggestions}
                      placeholder="Contoh: F609, HG8245H5..."
                      sectionTitle="Tipe / model yang pernah diisi"
                    />
                  </div>
                </>
              )}
              <div className={canEditRouterDetails ? 'sm:col-span-2' : 'sm:col-span-2'}>
                <label className="block text-xs font-medium mb-1">SN / Serial Router</label>
                <SnInputWithScan
                  value={snPerangkat}
                  onChange={setSnPerangkat}
                  placeholder="Ketik atau pindai SN router..."
                />
              </div>
              {canEditRouterDetails && (
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium mb-1">Catatan Tambahan Perangkat (Opsional)</label>
                  <input
                    type="text"
                    value={routerKeterangan}
                    onChange={(e) => setRouterKeterangan(e.target.value)}
                    placeholder="Misal: Password WiFi default, adaptor bawaan, posisi ruang tamu..."
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              )}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Router yang diisi atau dipilih otomatis masuk ke <strong>Daftar Perangkat</strong> dengan status{' '}
              <strong>Terpasang</strong> beserta nama pelanggan, WA, alamat lokasi, koneksi, teknisi, dan link Maps.
            </p>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Link Google Maps (HTTPS)</label>
            <div className="flex items-stretch gap-2">
              <input
                type="url"
                placeholder="https://maps.google.com/?q=..."
                value={linkMaps}
                onChange={(e) => setLinkMaps(e.target.value)}
                className="flex-1 min-w-0 px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <button
                type="button"
                disabled={locatingGps}
                onClick={handleUseCurrentGps}
                title="Isi otomatis dengan posisi GPS saat ini"
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50"
              >
                <Crosshair className={`w-3.5 h-3.5 text-sky-600 ${locatingGps ? 'animate-pulse' : ''}`} />
                <span className="hidden sm:inline">{locatingGps ? 'Mencari...' : 'Lokasi Saya'}</span>
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Keterangan Lokasi / Alamat Terpasang</label>
            <input
              type="text"
              placeholder="Misal: Jl. Merdeka Gang 3 No. 12 sebelah pagar hijau"
              value={ketLokasi}
              onChange={(e) => setKetLokasi(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          <PhotoUploadField
            key={`${modalOpen ? 'open' : 'closed'}-${editing?.id || 'new'}`}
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

      <PelangganDetailModal
        customer={detailCustomer}
        onClose={() => setDetailCustomer(null)}
        onEdit={(c) => openEdit(c)}
      />
    </div>
  );
}
