import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  AlertTriangle,
  Cable,
  ExternalLink,
  Eye,
  Layers,
  Maximize2,
  Navigation,
  Users,
  X,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { computeOdpSummaries, type OdpSummaryInfo } from '../../utils/deviceHealth';
import { buildGoogleMapsDirectionsUrl, parseCoordsFromMapsLink } from '../../utils/mapsLinks';
import { SearchInput, StatusText } from '../ui/DataTableControls';
import { PelangganDetailModal } from './PelangganDetailModal';
import type { LayananGangguan, Pelanggan, Pemasangan } from '../../types/malahotspot';

type MapFilterMode = 'semua' | 'gangguan' | 'pemasangan';
type BaseLayerMode = 'osm' | 'satellite';

interface MappedCustomerItem {
  customer: Pelanggan;
  coords: { lat: number; lng: number };
  activeGangguan: LayananGangguan[];
  activePemasangan: Pemasangan[];
  category: 'gangguan' | 'pemasangan' | 'normal';
}

interface MappedOdpItem {
  summary: OdpSummaryInfo;
  coords: { lat: number; lng: number };
}

const DEFAULT_INDONESIA_CENTER: [number, number] = [-2.5489, 118.0149];

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createCustomerPinIcon(category: MappedCustomerItem['category'], isSelected: boolean): L.DivIcon {
  const palette =
    category === 'gangguan'
      ? { bg: '#DC2626', border: '#991B1B' }
      : category === 'pemasangan'
      ? { bg: '#0284C7', border: '#075985' }
      : { bg: '#16A34A', border: '#166534' };

  const size = isSelected ? 26 : 20;
  const ring = isSelected ? 'box-shadow: 0 0 0 4px rgba(14,165,233,0.35), 0 3px 8px rgba(15,23,42,0.45);' : 'box-shadow: 0 2px 6px rgba(15,23,42,0.4);';

  return L.divIcon({
    className: 'malahotspot-pin-icon',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${palette.bg};border:2.5px solid #ffffff;outline:1.5px solid ${palette.border};${ring}display:flex;align-items:center;justify-content:center;transition:transform 150ms ease;"><span style="width:${Math.round(size * 0.34)}px;height:${Math.round(size * 0.34)}px;border-radius:9999px;background:#ffffff;display:block;"></span></div>`,
  });
}

function createOdpPinIcon(hasOutage: boolean, isSelected: boolean): L.DivIcon {
  const palette = hasOutage
    ? { bg: '#D97706', border: '#92400E' }
    : { bg: '#7C3AED', border: '#4C1D95' };

  const size = isSelected ? 30 : 24;
  const ring = isSelected
    ? 'box-shadow: 0 0 0 4px rgba(124,58,237,0.35), 0 4px 10px rgba(15,23,42,0.45);'
    : 'box-shadow: 0 2px 6px rgba(15,23,42,0.45);';

  return L.divIcon({
    className: 'malahotspot-odp-icon',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<div style="width:${size}px;height:${size}px;border-radius:7px;background:${palette.bg};border:2px solid #ffffff;outline:1.5px solid ${palette.border};${ring}display:flex;align-items:center;justify-content:center;color:#ffffff;font-weight:700;font-size:${isSelected ? 12 : 10}px;font-family:system-ui,sans-serif;line-height:1;">O</div>`,
  });
}

export function PetaPelangganPage() {
  const {
    pelanggan,
    odp,
    gangguan,
    pemasangan,
    setActivePage,
    navContextId,
    setNavContextId,
  } = useApp();

  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<MapFilterMode>('semua');
  const [odpFilter, setOdpFilter] = useState('');
  const [showOdpPins, setShowOdpPins] = useState(true);
  const [baseLayerMode, setBaseLayerMode] = useState<BaseLayerMode>('osm');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedOdpId, setSelectedOdpId] = useState<string | null>(null);
  const [focusedCoords, setFocusedCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [detailCustomer, setDetailCustomer] = useState<Pelanggan | null>(null);
  const [showUnmapped, setShowUnmapped] = useState(false);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const lastFitKeyRef = useRef('');

  const odpSummaries = useMemo(
    () => computeOdpSummaries(odp.filter((o) => !o.diarsipkan), pelanggan, gangguan),
    [gangguan, odp, pelanggan]
  );

  const mappedOdps = useMemo<MappedOdpItem[]>(() => {
    const out: MappedOdpItem[] = [];
    for (const s of odpSummaries) {
      const coords = parseCoordsFromMapsLink(s.odp.link_maps);
      if (coords) {
        out.push({ summary: s, coords });
      }
    }
    return out;
  }, [odpSummaries]);

  const multiOutageOdps = useMemo(
    () => odpSummaries.filter((s) => s.activeGangguanCount >= 2),
    [odpSummaries]
  );

  useEffect(() => {
    if (!navContextId || !navContextId.startsWith('odp:')) return;
    const targetOdpId = navContextId.slice(4);
    const targetMapped = mappedOdps.find((m) => m.summary.odp.id === targetOdpId);
    setOdpFilter(targetOdpId);
    setShowOdpPins(true);
    if (targetMapped) {
      setSelectedOdpId(targetOdpId);
      setSelectedId(null);
      setFocusedCoords(targetMapped.coords);
    }
    setNavContextId(null);
  }, [mappedOdps, navContextId, setNavContextId]);

  const { mappedItems, unmappedCustomers } = useMemo(() => {
    const activeCust = pelanggan.filter((p) => !p.diarsipkan);
    const gangguanByCust: Record<string, LayananGangguan[]> = {};
    for (const g of gangguan) {
      if (g.diarsipkan || g.status === 'Selesai') continue;
      if (!gangguanByCust[g.pelanggan_id]) gangguanByCust[g.pelanggan_id] = [];
      gangguanByCust[g.pelanggan_id].push(g);
    }

    const pemasanganByCust: Record<string, Pemasangan[]> = {};
    for (const p of pemasangan) {
      if (p.diarsipkan || p.status === 'Selesai') continue;
      if (!pemasanganByCust[p.pelanggan_id]) pemasanganByCust[p.pelanggan_id] = [];
      pemasanganByCust[p.pelanggan_id].push(p);
    }

    const mapped: MappedCustomerItem[] = [];
    const unmapped: Pelanggan[] = [];

    for (const c of activeCust) {
      const coords = parseCoordsFromMapsLink(c.link_maps);
      if (!coords) {
        unmapped.push(c);
        continue;
      }
      const activeGangguan = gangguanByCust[c.id] || [];
      const activePemasangan = pemasanganByCust[c.id] || [];
      const category: MappedCustomerItem['category'] =
        activeGangguan.length > 0
          ? 'gangguan'
          : activePemasangan.length > 0
          ? 'pemasangan'
          : 'normal';
      mapped.push({
        customer: c,
        coords,
        activeGangguan,
        activePemasangan,
        category,
      });
    }

    mapped.sort((a, b) => a.customer.nama.localeCompare(b.customer.nama, 'id'));
    unmapped.sort((a, b) => a.nama.localeCompare(b.nama, 'id'));

    return { mappedItems: mapped, unmappedCustomers: unmapped };
  }, [gangguan, pelanggan, pemasangan]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return mappedItems.filter((item) => {
      if (filterMode === 'gangguan' && item.activeGangguan.length === 0) return false;
      if (filterMode === 'pemasangan' && item.activePemasangan.length === 0) return false;
      if (odpFilter && item.customer.odp_id !== odpFilter) return false;
      if (!q) return true;
      return (
        item.customer.nama.toLowerCase().includes(q) ||
        item.customer.nowa.toLowerCase().includes(q) ||
        (item.customer.sn_perangkat || '').toLowerCase().includes(q) ||
        (item.customer.odp_nama || '').toLowerCase().includes(q) ||
        (item.customer.keterangan_lokasi || '').toLowerCase().includes(q)
      );
    });
  }, [filterMode, mappedItems, odpFilter, search]);

  const visibleOdps = useMemo(() => {
    if (!showOdpPins) return [];
    if (odpFilter) {
      return mappedOdps.filter((m) => m.summary.odp.id === odpFilter);
    }
    return mappedOdps;
  }, [mappedOdps, odpFilter, showOdpPins]);

  const allPoints = useMemo(() => {
    return [
      ...filteredItems.map((i) => i.coords),
      ...visibleOdps.map((o) => o.coords),
    ];
  }, [filteredItems, visibleOdps]);

  const selectedCustomerItem = useMemo(
    () => (selectedId ? mappedItems.find((m) => m.customer.id === selectedId) || null : null),
    [mappedItems, selectedId]
  );

  const selectedOdpItem = useMemo(
    () => (selectedOdpId ? mappedOdps.find((m) => m.summary.odp.id === selectedOdpId) || null : null),
    [mappedOdps, selectedOdpId]
  );

  const stats = useMemo(() => {
    let gangguanCount = 0;
    let pemasanganCount = 0;
    for (const item of mappedItems) {
      if (item.activeGangguan.length > 0) gangguanCount += 1;
      if (item.activePemasangan.length > 0) pemasanganCount += 1;
    }
    return {
      mapped: mappedItems.length,
      unmapped: unmappedCustomers.length,
      gangguanCount,
      pemasanganCount,
      odpCount: mappedOdps.length,
    };
  }, [mappedItems, mappedOdps.length, unmappedCustomers.length]);

  const fitKey = `${filterMode}_${odpFilter}_${filteredItems.length}_${visibleOdps.length}_${filteredItems[0]?.customer.id || ''}`;

  // Inisialisasi Leaflet map sekali saat mount
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || mapInstanceRef.current) return;

    const map = L.map(container, {
      center: DEFAULT_INDONESIA_CENTER,
      zoom: 5,
      zoomControl: true,
    });

    const markersGroup = L.layerGroup().addTo(map);
    mapInstanceRef.current = map;
    markersLayerRef.current = markersGroup;

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapInstanceRef.current = null;
      tileLayerRef.current = null;
      markersLayerRef.current = null;
    };
  }, []);

  // Ganti base tile layer (OpenStreetMap jalan vs Esri Satelit — gratis tanpa API key/kuota)
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }

    const layer =
      baseLayerMode === 'satellite'
        ? L.tileLayer(
            'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
            {
              attribution: 'Citra Satelit &copy; Esri',
              maxZoom: 19,
            }
          )
        : L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            attribution: '&copy; OpenStreetMap contributors',
            maxZoom: 19,
          });

    layer.addTo(map);
    tileLayerRef.current = layer;
  }, [baseLayerMode]);

  // Sinkronkan pin ODP, pin pelanggan, dan garis relasi ODP ke pelanggan
  useEffect(() => {
    const map = mapInstanceRef.current;
    const layer = markersLayerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();

    // Gambar garis bantu dari ODP ke pelanggan yang terhubung saat ODP dipilih/difilter
    const activeOdpHighlightId = odpFilter || selectedOdpId;
    if (activeOdpHighlightId) {
      const targetOdp = mappedOdps.find((m) => m.summary.odp.id === activeOdpHighlightId);
      if (targetOdp) {
        for (const item of filteredItems) {
          if (item.customer.odp_id === activeOdpHighlightId) {
            L.polyline(
              [
                [targetOdp.coords.lat, targetOdp.coords.lng],
                [item.coords.lat, item.coords.lng],
              ],
              {
                color: item.category === 'gangguan' ? '#DC2626' : '#7C3AED',
                weight: 2,
                opacity: 0.65,
                dashArray: '5, 5',
              }
            ).addTo(layer);
          }
        }
      }
    }

    for (const o of visibleOdps) {
      const odpObj = o.summary.odp;
      const isSelected = selectedOdpId === odpObj.id;
      const hasOutage = o.summary.activeGangguanCount > 0;
      const marker = L.marker([o.coords.lat, o.coords.lng], {
        icon: createOdpPinIcon(hasOutage, isSelected),
        zIndexOffset: isSelected ? 700 : hasOutage ? 500 : 300,
      });

      marker.bindTooltip(
        `${escapeHtml(odpObj.kode_odp)} (1:${odpObj.kapasitas_port} · ${o.summary.usedCount}/${odpObj.kapasitas_port})`,
        { direction: 'top', offset: [0, -10] }
      );
      marker.on('click', () => {
        setSelectedOdpId(odpObj.id);
        setSelectedId(null);
        setFocusedCoords(o.coords);
      });
      marker.addTo(layer);
    }

    for (const item of filteredItems) {
      const isSelected = selectedId === item.customer.id;
      const marker = L.marker([item.coords.lat, item.coords.lng], {
        icon: createCustomerPinIcon(item.category, isSelected),
        zIndexOffset: isSelected ? 650 : item.category === 'gangguan' ? 400 : 200,
      });

      marker.bindTooltip(escapeHtml(item.customer.nama), {
        direction: 'top',
        offset: [0, -8],
      });
      marker.on('click', () => {
        setSelectedId(item.customer.id);
        setSelectedOdpId(null);
        setFocusedCoords(item.coords);
      });
      marker.addTo(layer);
    }
  }, [filteredItems, mappedOdps, odpFilter, selectedId, selectedOdpId, visibleOdps]);

  // Fit bounds otomatis saat filter / data peta berubah
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || allPoints.length === 0) return;
    if (lastFitKeyRef.current === fitKey) return;
    lastFitKeyRef.current = fitKey;

    if (allPoints.length === 1) {
      map.setView([allPoints[0].lat, allPoints[0].lng], 16, { animate: true });
      return;
    }

    const bounds = L.latLngBounds(allPoints.map((p) => [p.lat, p.lng] as [number, number]));
    map.fitBounds(bounds, { padding: [44, 44], maxZoom: 17 });
  }, [allPoints, fitKey]);

  // Fokus ke koordinat pilihan
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !focusedCoords) return;
    const currentZoom = map.getZoom();
    map.setView([focusedCoords.lat, focusedCoords.lng], currentZoom < 16 ? 16 : currentZoom, {
      animate: true,
    });
  }, [focusedCoords]);

  const handleFitAll = () => {
    const map = mapInstanceRef.current;
    if (!map || allPoints.length === 0) return;
    if (allPoints.length === 1) {
      map.setView([allPoints[0].lat, allPoints[0].lng], 16, { animate: true });
      return;
    }
    const bounds = L.latLngBounds(allPoints.map((p) => [p.lat, p.lng] as [number, number]));
    map.fitBounds(bounds, { padding: [44, 44], maxZoom: 17 });
  };

  return (
    <div className="space-y-4">
      {multiOutageOdps.length > 0 && (
        <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-start gap-2 text-amber-900 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">
                Indikasi Gangguan Terkelompok pada {multiOutageOdps.length} ODP:
              </p>
              <p className="mt-0.5">
                {multiOutageOdps
                  .map((s) => `${s.odp.kode_odp} (${s.activeGangguanCount} pelanggan gangguan)`)
                  .join(' · ')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              const first = multiOutageOdps[0];
              setOdpFilter(first.odp.id);
              const matched = mappedOdps.find((m) => m.summary.odp.id === first.odp.id);
              if (matched) {
                setSelectedOdpId(first.odp.id);
                setFocusedCoords(matched.coords);
              }
            }}
            className="px-3 py-1.5 rounded-lg bg-amber-600 text-white font-medium hover:bg-amber-700 shrink-0"
          >
            Fokus ODP Terdampak
          </button>
        </div>
      )}

      {/* Ringkasan & Filter */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <p className="text-xs text-slate-500">Pelanggan Terpetakan</p>
          <p className="text-xl font-bold font-mono tabular-nums mt-0.5 text-emerald-600 dark:text-emerald-400">
            {stats.mapped}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <p className="text-xs text-slate-500">ODP / Tiang di Peta</p>
          <p className="text-xl font-bold font-mono tabular-nums mt-0.5 text-violet-600 dark:text-violet-400">
            {stats.odpCount}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <p className="text-xs text-slate-500">Gangguan Aktif di Peta</p>
          <p className="text-xl font-bold font-mono tabular-nums mt-0.5 text-rose-600 dark:text-rose-400">
            {stats.gangguanCount}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
          <p className="text-xs text-slate-500">Belum Ada Koordinat</p>
          <p className="text-xl font-bold font-mono tabular-nums mt-0.5 text-amber-600 dark:text-amber-400">
            {stats.unmapped}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <SearchInput
            value={search}
            onChange={(v) => {
              setSearch(v);
              setSelectedId(null);
            }}
            placeholder="Cari pelanggan, ODP, SN router, atau lokasi..."
          />
          <select
            value={filterMode}
            onChange={(e) => {
              setFilterMode(e.target.value as MapFilterMode);
              setSelectedId(null);
            }}
            className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <option value="semua">Semua Pelanggan ({mappedItems.length})</option>
            <option value="gangguan">Gangguan Aktif ({stats.gangguanCount})</option>
            <option value="pemasangan">Pemasangan Aktif ({stats.pemasanganCount})</option>
          </select>
          {odpSummaries.length > 0 && (
            <select
              value={odpFilter}
              onChange={(e) => {
                setOdpFilter(e.target.value);
                setSelectedId(null);
                setSelectedOdpId(e.target.value || null);
              }}
              className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <option value="">Semua ODP ({odpSummaries.length})</option>
              {odpSummaries.map((s) => (
                <option key={s.odp.id} value={s.odp.id}>
                  {s.odp.kode_odp} · 1:{s.odp.kapasitas_port} ({s.usedCount}/{s.odp.kapasitas_port})
                </option>
              ))}
            </select>
          )}
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer px-2">
            <input
              type="checkbox"
              checked={showOdpPins}
              onChange={(e) => setShowOdpPins(e.target.checked)}
              className="rounded"
            />
            Pin ODP
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-600 inline-block" />
            Gangguan
          </span>
          <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
            <span className="w-2.5 h-2.5 rounded-full bg-sky-600 inline-block" />
            Pemasangan
          </span>
          <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 inline-block" />
            Normal
          </span>
          <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
            <span className="w-2.5 h-2.5 rounded bg-violet-600 inline-block" />
            ODP / Tiang
          </span>
        </div>
      </div>

      {/* Peta + Daftar Titik */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden relative isolate">
          <div ref={mapContainerRef} className="h-[460px] sm:h-[560px] w-full z-0" />

          {/* Kontrol Mode Peta & Fit Area */}
          <div className="absolute top-3 right-3 z-[500] flex items-center gap-1.5">
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur shadow-sm overflow-hidden text-xs">
              <button
                type="button"
                onClick={() => setBaseLayerMode('osm')}
                className={`px-2.5 py-1.5 font-medium inline-flex items-center gap-1 transition-colors ${
                  baseLayerMode === 'osm'
                    ? 'bg-slate-900 text-white dark:bg-sky-600'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                Peta Jalan
              </button>
              <button
                type="button"
                onClick={() => setBaseLayerMode('satellite')}
                className={`px-2.5 py-1.5 font-medium transition-colors ${
                  baseLayerMode === 'satellite'
                    ? 'bg-slate-900 text-white dark:bg-sky-600'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                Satelit
              </button>
            </div>
            {allPoints.length > 0 && (
              <button
                type="button"
                onClick={handleFitAll}
                title="Sesuaikan tampilan ke semua titik"
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur shadow-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Maximize2 className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Kartu Info Pin Pelanggan Terpilih */}
          {selectedCustomerItem && (
            <div className="absolute bottom-3 left-3 right-3 sm:right-auto sm:w-80 z-[500] bg-white/95 dark:bg-slate-900/95 backdrop-blur border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg p-3 text-xs space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-bold text-sm text-slate-900 dark:text-slate-100 truncate">
                    {selectedCustomerItem.customer.nama}
                  </p>
                  <p className="text-slate-600 dark:text-slate-300 font-mono">
                    {selectedCustomerItem.customer.nowa}
                  </p>
                  {selectedCustomerItem.customer.sn_perangkat && (
                    <p className="text-[11px] text-slate-500 font-mono">
                      SN: {selectedCustomerItem.customer.sn_perangkat}
                    </p>
                  )}
                  {selectedCustomerItem.customer.odp_nama && (
                    <p className="text-[11px] text-violet-700 dark:text-violet-300 font-medium mt-0.5">
                      ODP: {selectedCustomerItem.customer.odp_nama}
                      {selectedCustomerItem.customer.port_odp
                        ? ` · Port ${selectedCustomerItem.customer.port_odp}`
                        : ''}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  aria-label="Tutup info pin"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {selectedCustomerItem.customer.keterangan_lokasi && (
                <p className="text-slate-600 dark:text-slate-300 line-clamp-2">
                  {selectedCustomerItem.customer.keterangan_lokasi}
                </p>
              )}

              {selectedCustomerItem.activeGangguan.length > 0 && (
                <div className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 space-y-0.5">
                  <p className="font-semibold">
                    {selectedCustomerItem.activeGangguan.length} Gangguan Aktif (
                    {selectedCustomerItem.activeGangguan[0].status})
                  </p>
                  <p className="line-clamp-2">{selectedCustomerItem.activeGangguan[0].keluhan}</p>
                </div>
              )}

              {selectedCustomerItem.activePemasangan.length > 0 && (
                <div className="p-2 rounded-lg bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 text-sky-800 dark:text-sky-200 space-y-0.5">
                  <p className="font-semibold">
                    Pemasangan {selectedCustomerItem.activePemasangan[0].status} (
                    {selectedCustomerItem.activePemasangan[0].tanggal})
                  </p>
                  {selectedCustomerItem.activePemasangan[0].catatan && (
                    <p className="line-clamp-2">{selectedCustomerItem.activePemasangan[0].catatan}</p>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => setDetailCustomer(selectedCustomerItem.customer)}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-sky-600 text-white font-medium inline-flex items-center gap-1 hover:opacity-90"
                >
                  <Eye className="w-3.5 h-3.5" />
                  Detail
                </button>
                <a
                  href={buildGoogleMapsDirectionsUrl(
                    selectedCustomerItem.coords.lat,
                    selectedCustomerItem.coords.lng
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 font-medium inline-flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Navigation className="w-3.5 h-3.5" />
                  Rute Maps
                </a>
              </div>
            </div>
          )}

          {/* Kartu Info Pin ODP Terpilih */}
          {!selectedCustomerItem && selectedOdpItem && (
            <div className="absolute bottom-3 left-3 right-3 sm:right-auto sm:w-80 z-[500] bg-white/95 dark:bg-slate-900/95 backdrop-blur border border-violet-200 dark:border-violet-800 rounded-xl shadow-lg p-3 text-xs space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-bold text-sm text-violet-900 dark:text-violet-200 truncate">
                    {selectedOdpItem.summary.odp.kode_odp}
                    {selectedOdpItem.summary.odp.nama_odp &&
                    selectedOdpItem.summary.odp.nama_odp !== selectedOdpItem.summary.odp.kode_odp
                      ? ` · ${selectedOdpItem.summary.odp.nama_odp}`
                      : ''}
                  </p>
                  <p className="text-slate-600 dark:text-slate-300 mt-0.5">
                    Splitter <strong>1:{selectedOdpItem.summary.odp.kapasitas_port}</strong> · Port terisi:{' '}
                    <strong>
                      {selectedOdpItem.summary.usedCount} /{' '}
                      {selectedOdpItem.summary.odp.kapasitas_port}
                    </strong>{' '}
                    ({selectedOdpItem.summary.occupancyPct}%)
                  </p>
                  {selectedOdpItem.summary.odp.lokasi && (
                    <p className="text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                      {selectedOdpItem.summary.odp.lokasi}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedOdpId(null)}
                  className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  aria-label="Tutup info ODP"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {selectedOdpItem.summary.activeGangguanCount > 0 && (
                <div className="p-2 rounded-lg bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 space-y-0.5">
                  <p className="font-semibold">
                    {selectedOdpItem.summary.activeGangguanCount} pelanggan di ODP ini sedang gangguan
                  </p>
                  <p className="line-clamp-2">
                    {selectedOdpItem.summary.affectedCustomers.map((c) => c.nama).join(', ')}
                  </p>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setOdpFilter(selectedOdpItem.summary.odp.id);
                    setSelectedOdpId(null);
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-violet-700 text-white font-medium inline-flex items-center gap-1 hover:bg-violet-800"
                >
                  <Cable className="w-3.5 h-3.5" />
                  Filter Pelanggan ({selectedOdpItem.summary.usedCount})
                </button>
                <a
                  href={buildGoogleMapsDirectionsUrl(
                    selectedOdpItem.coords.lat,
                    selectedOdpItem.coords.lng
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 font-medium inline-flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Navigation className="w-3.5 h-3.5" />
                  Rute Maps
                </a>
              </div>
            </div>
          )}
        </div>

        {/* Panel Daftar Pelanggan di Peta */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col max-h-[560px]">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <span className="text-sm font-semibold">
              Daftar Titik ({filteredItems.length})
            </span>
            {unmappedCustomers.length > 0 && (
              <button
                type="button"
                onClick={() => setShowUnmapped((v) => !v)}
                className="text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline"
              >
                {showUnmapped
                  ? 'Lihat Titik Peta'
                  : `Tanpa Koordinat (${unmappedCustomers.length})`}
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {showUnmapped ? (
              unmappedCustomers.length === 0 ? (
                <p className="p-6 text-xs text-slate-500 text-center">
                  Semua pelanggan aktif sudah memiliki koordinat Maps.
                </p>
              ) : (
                unmappedCustomers.map((c) => (
                  <div key={c.id} className="p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {c.nama}
                      </span>
                      <button
                        type="button"
                        onClick={() => setDetailCustomer(c)}
                        className="text-sky-600 dark:text-sky-400 hover:underline font-medium"
                      >
                        Detail
                      </button>
                    </div>
                    <p className="text-slate-500">
                      {c.link_maps
                        ? 'Link Maps belum memuat koordinat @lat,lng (gunakan tombol "Lokasi Saya" di form Pelanggan).'
                        : 'Link Maps belum diisi.'}
                    </p>
                    <button
                      type="button"
                      onClick={() => setActivePage('pelanggan')}
                      className="text-slate-700 dark:text-slate-300 underline"
                    >
                      Lengkapi di Data Pelanggan
                    </button>
                  </div>
                ))
              )
            ) : filteredItems.length === 0 ? (
              <div className="p-6 text-center space-y-2">
                <Users className="w-6 h-6 text-slate-400 mx-auto" />
                <p className="text-xs text-slate-500">
                  Belum ada titik pelanggan dengan koordinat yang cocok dengan filter ini.
                </p>
              </div>
            ) : (
              filteredItems.map((item) => {
                const selected = selectedId === item.customer.id;
                return (
                  <div
                    key={item.customer.id}
                    className={`p-3 text-xs space-y-1.5 transition-colors ${
                      selected
                        ? 'bg-sky-50/70 dark:bg-sky-950/30'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedId(item.customer.id);
                          setSelectedOdpId(null);
                          setFocusedCoords(item.coords);
                        }}
                        className="text-left min-w-0 flex-1"
                      >
                        <p className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {item.customer.nama}
                        </p>
                        <p className="text-slate-500 font-mono">
                          {item.customer.nowa}
                          {item.customer.sn_perangkat ? ` · SN ${item.customer.sn_perangkat}` : ''}
                        </p>
                        {item.customer.odp_nama && (
                          <p className="text-[11px] text-violet-600 dark:text-violet-400 font-medium">
                            {item.customer.odp_nama}
                            {item.customer.port_odp ? ` · Port ${item.customer.port_odp}` : ''}
                          </p>
                        )}
                      </button>
                      <StatusText
                        label={
                          item.category === 'gangguan'
                            ? 'Gangguan'
                            : item.category === 'pemasangan'
                            ? 'Pemasangan'
                            : 'Normal'
                        }
                        tone={
                          item.category === 'gangguan'
                            ? 'danger'
                            : item.category === 'pemasangan'
                            ? 'info'
                            : 'success'
                        }
                      />
                    </div>

                    {item.customer.keterangan_lokasi && (
                      <p className="text-slate-600 dark:text-slate-300 line-clamp-1">
                        {item.customer.keterangan_lokasi}
                      </p>
                    )}

                    <div className="flex items-center gap-3 pt-0.5">
                      <button
                        type="button"
                        onClick={() => setDetailCustomer(item.customer)}
                        className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 hover:underline font-medium"
                      >
                        <Eye className="w-3 h-3" />
                        Detail &amp; Riwayat
                      </button>
                      <a
                        href={buildGoogleMapsDirectionsUrl(item.coords.lat, item.coords.lng)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:underline"
                      >
                        <ExternalLink className="w-3 h-3" />
                        Rute Maps
                      </a>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      <PelangganDetailModal
        customer={detailCustomer}
        onClose={() => setDetailCustomer(null)}
      />
    </div>
  );
}
