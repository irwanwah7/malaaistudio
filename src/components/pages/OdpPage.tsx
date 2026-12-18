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
  MapPin,
  Plus,
  Users,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiFetch, toFriendlyIndonesianError } from '../../services/firebaseClient';
import { computeOdpSummaries, type OdpSummaryInfo } from '../../utils/deviceHealth';
import { sanitizeSafeHref } from '../../utils/mapsLinks';
import { ModalShell, PaginationBar, SearchInput } from '../ui/DataTableControls';
import { PelangganDetailModal } from './PelangganDetailModal';
import type { OdpTiang, Pelanggan } from '../../types/malahotspot';

export function OdpPage() {
  const {
    profile,
    odp,
    pelanggan,
    gangguan,
    setActivePage,
    setNavContextId,
    pushToast,
    refreshData,
  } = useApp();

  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'semua' | 'gangguan' | 'hampir_penuh'>('semua');
  const [splitterFilter, setSplitterFilter] = useState<'semua' | '4' | '8'>('semua');
  const [showArchived, setShowArchived] = useState(false);
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<OdpTiang | null>(null);
  const [kodeOdp, setKodeOdp] = useState('');
  const [namaOdp, setNamaOdp] = useState('');
  const [kapasitasPort, setKapasitasPort] = useState('8');
  const [lokasi, setLokasi] = useState('');
  const [linkMaps, setLinkMaps] = useState('');
  const [keterangan, setKeterangan] = useState('');
  const [locatingGps, setLocatingGps] = useState(false);
  const [saving, setSaving] = useState(false);

  const [detailOdpId, setDetailOdpId] = useState<string | null>(null);
  const [detailCustomer, setDetailCustomer] = useState<Pelanggan | null>(null);

  const summaries = useMemo(
    () => computeOdpSummaries(odp, pelanggan, gangguan),
    [odp, pelanggan, gangguan]
  );

  const activeSummaries = useMemo(
    () => summaries.filter((s) => !s.odp.diarsipkan),
    [summaries]
  );

  const stats = useMemo(() => {
    const totalOdp = activeSummaries.length;
    const totalKapasitas = activeSummaries.reduce((acc, s) => acc + (s.odp.kapasitas_port || 0), 0);
    const totalTerpakai = activeSummaries.reduce((acc, s) => acc + s.usedCount, 0);
    const odpPenuhAtauHampir = activeSummaries.filter((s) => s.isFull || s.isNearFull).length;
    const odpGangguan = activeSummaries.filter((s) => s.activeGangguanCount > 0).length;
    return { totalOdp, totalKapasitas, totalTerpakai, odpPenuhAtauHampir, odpGangguan };
  }, [activeSummaries]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return summaries.filter((s) => {
      if (!showArchived && s.odp.diarsipkan) return false;
      if (showArchived && !s.odp.diarsipkan) return false;
      if (filterMode === 'gangguan' && s.activeGangguanCount === 0) return false;
      if (filterMode === 'hampir_penuh' && !s.isFull && !s.isNearFull) return false;
      if (splitterFilter !== 'semua' && String(s.odp.kapasitas_port) !== splitterFilter) return false;
      if (!q) return true;
      return (
        s.odp.kode_odp.toLowerCase().includes(q) ||
        s.odp.nama_odp.toLowerCase().includes(q) ||
        (s.odp.lokasi || '').toLowerCase().includes(q) ||
        (s.odp.keterangan || '').toLowerCase().includes(q) ||
        s.connectedCustomers.some((c) => c.nama.toLowerCase().includes(q))
      );
    });
  }, [filterMode, search, showArchived, splitterFilter, summaries]);

  const detailSummary: OdpSummaryInfo | null = useMemo(
    () => (detailOdpId ? summaries.find((s) => s.odp.id === detailOdpId) || null : null),
    [detailOdpId, summaries]
  );

  if (!profile) return null;
  const isAdmin = profile.role === 'admin';
  const paginated = filtered.slice((page - 1) * 30, page * 30);

  const openNew = () => {
    setEditing(null);
    setKodeOdp('');
    setNamaOdp('');
    setKapasitasPort('8');
    setLokasi('');
    setLinkMaps('');
    setKeterangan('');
    setModalOpen(true);
  };

  const openEdit = (item: OdpTiang) => {
    setEditing(item);
    setKodeOdp(item.kode_odp);
    setNamaOdp(item.nama_odp);
    setKapasitasPort(String(item.kapasitas_port || 8));
    setLokasi(item.lokasi || '');
    setLinkMaps(item.link_maps || '');
    setKeterangan(item.keterangan || '');
    setModalOpen(true);
  };

  const handleUseCurrentGps = () => {
    if (!navigator.geolocation) {
      pushToast({ type: 'error', title: 'GPS tidak tersedia di perangkat ini.' });
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude.toFixed(6);
        const lng = pos.coords.longitude.toFixed(6);
        setLinkMaps(`https://maps.google.com/?q=${lat},${lng}`);
        setLocatingGps(false);
        pushToast({ type: 'success', title: 'Koordinat ODP diisi dari GPS saat ini.' });
      },
      (err) => {
        setLocatingGps(false);
        pushToast({
          type: 'error',
          title: 'Gagal membaca GPS',
          description: err.message || 'Pastikan izin lokasi aktif.',
        });
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!kodeOdp.trim()) return;
    if (linkMaps.trim() && !linkMaps.trim().startsWith('https://')) {
      pushToast({ type: 'error', title: 'Link Google Maps ODP wajib diawali https://' });
      return;
    }
    const cap = Number(kapasitasPort);
    const isAllowedCap = cap === 4 || cap === 8 || (editing && cap === editing.kapasitas_port);
    if (!Number.isInteger(cap) || !isAllowedCap) {
      pushToast({ type: 'error', title: 'Pilih jenis splitter 1:4 (4 port) atau 1:8 (8 port).' });
      return;
    }

    setSaving(true);
    try {
      const payload = {
        kode_odp: kodeOdp.trim(),
        nama_odp: namaOdp.trim() || kodeOdp.trim(),
        kapasitas_port: cap,
        lokasi: lokasi.trim() || null,
        link_maps: linkMaps.trim() || null,
        keterangan: keterangan.trim() || null,
      };
      if (!editing) {
        await apiFetch('/api/odp', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        await refreshData(true);
        pushToast({ type: 'success', title: `ODP "${payload.kode_odp}" ditambahkan.` });
      } else {
        await apiFetch(`/api/odp/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        await refreshData(true);
        pushToast({ type: 'success', title: `ODP "${payload.kode_odp}" diperbarui.` });
      }
      setModalOpen(false);
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal menyimpan data ODP',
        description: toFriendlyIndonesianError(err),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleArchive = async (item: OdpTiang) => {
    try {
      await apiFetch(`/api/odp/${item.id}/archive`, {
        method: 'PATCH',
        body: JSON.stringify({ diarsipkan: !item.diarsipkan }),
      });
      await refreshData(true);
      pushToast({
        type: 'success',
        title: !item.diarsipkan ? `ODP "${item.kode_odp}" diarsipkan.` : `ODP "${item.kode_odp}" dipulihkan.`,
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal memperbarui status ODP',
        description: toFriendlyIndonesianError(err),
      });
    }
  };

  const openOnMap = (odpId: string) => {
    setNavContextId(`odp:${odpId}`);
    setActivePage('peta_pelanggan');
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Total ODP / Tiang Aktif</div>
          <div className="text-xl font-bold text-slate-900 dark:text-slate-100 mt-0.5">
            {stats.totalOdp}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Okupansi Port Splitter</div>
          <div className="text-xl font-bold text-sky-600 dark:text-sky-400 mt-0.5">
            {stats.totalTerpakai} / {stats.totalKapasitas}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-slate-500">ODP Penuh / Hampir Penuh</div>
          <div className="text-xl font-bold text-amber-600 dark:text-amber-400 mt-0.5">
            {stats.odpPenuhAtauHampir}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <div className="text-[11px] font-medium text-slate-500">ODP Ada Gangguan Aktif</div>
          <div className="text-xl font-bold text-rose-600 dark:text-rose-400 mt-0.5">
            {stats.odpGangguan}
          </div>
        </div>
      </div>

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <SearchInput
            value={search}
            onChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
            placeholder="Cari kode ODP, area, atau nama pelanggan..."
          />
          <select
            value={filterMode}
            onChange={(e) => {
              setFilterMode(e.target.value as 'semua' | 'gangguan' | 'hampir_penuh');
              setPage(1);
            }}
            className="px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
          >
            <option value="semua">Semua Kondisi ODP</option>
            <option value="gangguan">Ada Gangguan Aktif ({stats.odpGangguan})</option>
            <option value="hampir_penuh">Penuh / Hampir Penuh ({stats.odpPenuhAtauHampir})</option>
          </select>
          <select
            value={splitterFilter}
            onChange={(e) => {
              setSplitterFilter(e.target.value as 'semua' | '4' | '8');
              setPage(1);
            }}
            className="px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
          >
            <option value="semua">Semua Splitter</option>
            <option value="4">Splitter 1:4 (4 Port)</option>
            <option value="8">Splitter 1:8 (8 Port)</option>
          </select>
          {isAdmin && (
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(e) => {
                  setShowArchived(e.target.checked);
                  setPage(1);
                }}
                className="rounded"
              />
              Arsip
            </label>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setActivePage('peta_pelanggan')}
            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5"
          >
            <MapPin className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
            Lihat di Peta
          </button>
          <button
            type="button"
            onClick={openNew}
            className="px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-sky-600 text-white text-sm font-medium inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" /> Tambah ODP
          </button>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800">
                <th className="px-4 py-3 font-medium">ODP / Tiang</th>
                <th className="px-4 py-3 font-medium">Kapasitas Port</th>
                <th className="px-4 py-3 font-medium">Area / Lokasi</th>
                <th className="px-4 py-3 font-medium">Status Layanan</th>
                <th className="px-4 py-3 font-medium text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {paginated.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-sm text-slate-500">
                    {odp.length === 0
                      ? 'Belum ada data ODP / Tiang distribusi. Klik "Tambah ODP" untuk mulai memetakan port pelanggan.'
                      : 'Tidak ada data ODP sesuai filter.'}
                  </td>
                </tr>
              ) : (
                paginated.map((s) => {
                  const o = s.odp;
                  const safeMaps = sanitizeSafeHref(o.link_maps);
                  const barColor = s.isFull
                    ? 'bg-rose-500'
                    : s.isNearFull
                      ? 'bg-amber-500'
                      : 'bg-emerald-500';
                  return (
                    <tr
                      key={o.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                    >
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => setDetailOdpId(o.id)}
                          className="text-left font-semibold text-slate-900 dark:text-slate-100 hover:underline flex items-center gap-1.5"
                        >
                          <Cable className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
                          {o.kode_odp}
                        </button>
                        {o.nama_odp && o.nama_odp !== o.kode_odp && (
                          <div className="text-xs text-slate-500">{o.nama_odp}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 min-w-[170px]">
                        <div className="flex items-center justify-between text-xs mb-1 gap-2">
                          <span className="font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5">
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-200">
                              1:{o.kapasitas_port}
                            </span>
                            {s.usedCount} / {o.kapasitas_port} port
                          </span>
                          <span className="text-slate-500">{s.occupancyPct}%</span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${barColor}`}
                            style={{ width: `${s.occupancyPct}%` }}
                          />
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300 max-w-xs">
                        <div className="truncate">{o.lokasi || '-'}</div>
                        {safeMaps && (
                          <button
                            type="button"
                            onClick={() => openOnMap(o.id)}
                            className="inline-flex items-center gap-1 text-[11px] text-violet-600 dark:text-violet-400 hover:underline mt-0.5"
                          >
                            <MapPin className="w-3 h-3" /> Fokus di Peta
                          </button>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {s.activeGangguanCount > 0 ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
                            <AlertTriangle className="w-3 h-3" />
                            {s.activeGangguanCount} gangguan aktif
                          </span>
                        ) : s.usedCount === 0 ? (
                          <span className="text-xs text-slate-400">Belum ada pelanggan</span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200">
                            Normal ({s.usedCount} aktif)
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setDetailOdpId(o.id)}
                            title="Detail port & daftar pelanggan"
                            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          {isAdmin && !o.diarsipkan && (
                            <button
                              type="button"
                              onClick={() => openEdit(o)}
                              title="Edit ODP"
                              className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                          )}
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => handleToggleArchive(o)}
                              title={o.diarsipkan ? 'Pulihkan ODP' : 'Arsipkan ODP'}
                              className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                            >
                              {o.diarsipkan ? (
                                <ArchiveRestore className="w-4 h-4 text-emerald-600" />
                              ) : (
                                <Archive className="w-4 h-4 text-rose-600" />
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <div className="px-4 pb-3">
          <PaginationBar
            page={page}
            pageSize={30}
            totalItems={filtered.length}
            onPageChange={setPage}
          />
        </div>
      </div>

      <ModalShell
        open={modalOpen}
        title={editing ? `Edit ODP · ${editing.kode_odp}` : 'Tambah ODP / Tiang Distribusi'}
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Kode ODP *</label>
              <input
                type="text"
                required
                placeholder="Misal: ODP-RT01-A"
                value={kodeOdp}
                onChange={(e) => setKodeOdp(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Jenis Splitter ODP *</label>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { value: '4', label: 'Splitter 1:4', sub: '4 Port' },
                  { value: '8', label: 'Splitter 1:8', sub: '8 Port' },
                ].map((opt) => {
                  const selected = kapasitasPort === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setKapasitasPort(opt.value)}
                      className={`px-3 py-2 rounded-lg border text-left transition-colors ${
                        selected
                          ? 'border-violet-600 bg-violet-50 text-violet-900 dark:border-violet-400 dark:bg-violet-950/50 dark:text-violet-100'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900'
                      }`}
                    >
                      <div className="text-xs font-semibold">{opt.label}</div>
                      <div className="text-[11px] opacity-75">{opt.sub}</div>
                    </button>
                  );
                })}
              </div>
              {editing && editing.kapasitas_port !== 4 && editing.kapasitas_port !== 8 && (
                <p className="text-[11px] text-amber-600 mt-1">
                  ODP ini sebelumnya menggunakan {editing.kapasitas_port} port; pilih 1:4 atau 1:8 bila ingin menyesuaikan.
                </p>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Nama / Label Tambahan ODP</label>
            <input
              type="text"
              placeholder="Misal: Tiang Depan Masjid Al-Ikhlas"
              value={namaOdp}
              onChange={(e) => setNamaOdp(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Area / Patokan Lokasi</label>
            <input
              type="text"
              placeholder="Misal: Jl. Melati Gang 2 sudut utara"
              value={lokasi}
              onChange={(e) => setLokasi(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Link Google Maps Titik Tiang (HTTPS)</label>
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
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50"
              >
                <Crosshair className={`w-3.5 h-3.5 text-sky-600 ${locatingGps ? 'animate-pulse' : ''}`} />
                <span className="hidden sm:inline">{locatingGps ? 'Mencari...' : 'Lokasi Saya'}</span>
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Keterangan Teknis (Opsional)</label>
            <textarea
              rows={2}
              placeholder="Misal: Redaman -17 dBm dari ODC Barat, core biru..."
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
              {saving ? 'Menyimpan...' : 'Simpan'}
            </button>
          </div>
        </form>
      </ModalShell>

      <ModalShell
        open={Boolean(detailSummary)}
        title={
          detailSummary
            ? `Port & Pelanggan · ${detailSummary.odp.kode_odp}`
            : 'Detail ODP'
        }
        onClose={() => setDetailOdpId(null)}
      >
        {detailSummary && (() => {
          const o = detailSummary.odp;
          const cap = Math.max(1, o.kapasitas_port || 8);
          const portSlots = Array.from({ length: cap }, (_, idx) => idx + 1);
          const customerByPort = new Map<number, Pelanggan>();
          const unnumberedCustomers: Pelanggan[] = [];
          for (const c of detailSummary.connectedCustomers) {
            if (typeof c.port_odp === 'number' && c.port_odp >= 1 && c.port_odp <= cap) {
              customerByPort.set(c.port_odp, c);
            } else {
              unnumberedCustomers.push(c);
            }
          }
          const affectedIds = new Set(detailSummary.affectedCustomers.map((c) => c.id));
          const safeMaps = sanitizeSafeHref(o.link_maps);

          return (
            <div className="space-y-4 text-sm">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">Kode / Nama</div>
                  <div className="font-semibold text-xs text-slate-900 dark:text-slate-100">
                    {o.kode_odp}
                    {o.nama_odp && o.nama_odp !== o.kode_odp ? ` · ${o.nama_odp}` : ''}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500">Splitter &amp; Port Terisi</div>
                  <div className="font-semibold text-xs text-slate-900 dark:text-slate-100">
                    1:{cap} · {detailSummary.usedCount} / {cap} ({detailSummary.occupancyPct}%)
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 col-span-2 sm:col-span-1">
                  <div className="text-[11px] text-slate-500">Gangguan Aktif</div>
                  <div
                    className={`font-semibold text-xs ${
                      detailSummary.activeGangguanCount > 0 ? 'text-rose-600' : 'text-emerald-600'
                    }`}
                  >
                    {detailSummary.activeGangguanCount > 0
                      ? `${detailSummary.activeGangguanCount} pelanggan terdampak`
                      : 'Tidak ada gangguan'}
                  </div>
                </div>
              </div>

              {(o.lokasi || o.keterangan || safeMaps) && (
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1">
                  {o.lokasi && (
                    <div>
                      <span className="text-slate-500">Lokasi:</span> {o.lokasi}
                    </div>
                  )}
                  {o.keterangan && (
                    <div>
                      <span className="text-slate-500">Catatan:</span> {o.keterangan}
                    </div>
                  )}
                  {safeMaps && (
                    <div className="flex flex-wrap gap-3 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setDetailOdpId(null);
                          openOnMap(o.id);
                        }}
                        className="inline-flex items-center gap-1 text-violet-600 dark:text-violet-400 font-medium hover:underline"
                      >
                        <MapPin className="w-3.5 h-3.5" /> Fokus di Peta Aplikasi
                      </button>
                      <a
                        href={safeMaps}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 hover:underline"
                      >
                        <ExternalLink className="w-3.5 h-3.5" /> Buka Google Maps
                      </a>
                    </div>
                  )}
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-2">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-violet-600" />
                    Slot Port Splitter 1:{cap} (Port 1 – {cap})
                  </div>
                  <span className="text-[11px] text-slate-500">
                    Klik nama untuk detail pelanggan
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 max-h-64 overflow-y-auto pr-1">
                  {portSlots.map((portNum) => {
                    const cust = customerByPort.get(portNum);
                    const hasIssue = cust ? affectedIds.has(cust.id) : false;
                    return (
                      <div
                        key={portNum}
                        className={`p-2 rounded-lg border text-xs ${
                          cust
                            ? hasIssue
                              ? 'border-rose-300 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30'
                              : 'border-sky-200 dark:border-sky-800 bg-sky-50/50 dark:bg-sky-950/20'
                            : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                          <span>Port {portNum}</span>
                          {hasIssue && <AlertTriangle className="w-3 h-3 text-rose-600" />}
                        </div>
                        {cust ? (
                          <button
                            type="button"
                            onClick={() => setDetailCustomer(cust)}
                            className="mt-1 font-medium text-slate-900 dark:text-slate-100 hover:underline text-left truncate block w-full"
                          >
                            {cust.nama}
                          </button>
                        ) : (
                          <div className="mt-1 text-slate-400 italic">Kosong</div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {unnumberedCustomers.length > 0 && (
                <div className="p-2.5 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/20 text-xs">
                  <div className="font-medium text-amber-800 dark:text-amber-300 mb-1">
                    Pelanggan terhubung tanpa nomor port ({unnumberedCustomers.length}):
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {unnumberedCustomers.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setDetailCustomer(c)}
                        className="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 hover:underline font-medium"
                      >
                        {c.nama}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setDetailOdpId(null)}
                  className="px-4 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Tutup
                </button>
                {isAdmin && !o.diarsipkan && (
                  <button
                    type="button"
                    onClick={() => {
                      setDetailOdpId(null);
                      openEdit(o);
                    }}
                    className="px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 dark:bg-sky-600 text-white"
                  >
                    Edit ODP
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
