import React, { useMemo, useState } from 'react';
import { Crosshair, Router, UserPlus, X } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiFetch, toFriendlyIndonesianError } from '../../services/firebaseClient';
import { SnInputWithScan } from './BarcodeScannerModal';
import { SuggestionInput, type SuggestionOption } from './SuggestionInput';
import type { InventarisPerangkat, Pelanggan } from '../../types/malahotspot';

interface QuickPelangganSelectProps {
  value: string;
  onChange: (pelangganId: string) => void;
  disabled?: boolean;
  inactiveFallback?: { id: string; nama: string } | null;
  label?: string;
  allowEmpty?: boolean;
  emptyOptionLabel?: string;
}

export function QuickPelangganSelect({
  value,
  onChange,
  disabled = false,
  inactiveFallback = null,
  label = 'Pelanggan *',
  allowEmpty = false,
  emptyOptionLabel = '-- Kosongkan (pelapor belum ada di data pelanggan) --',
}: QuickPelangganSelectProps) {
  const {
    pelanggan,
    perangkat,
    pushToast,
    upsertPelangganLocal,
    upsertPerangkatLocal,
    refreshData,
  } = useApp();

  const [filterText, setFilterText] = useState('');
  const [adding, setAdding] = useState(false);
  const [newNama, setNewNama] = useState('');
  const [newNowa, setNewNowa] = useState('');
  const [newSn, setNewSn] = useState('');
  const [newKoneksi, setNewKoneksi] = useState('');
  const [newVlan, setNewVlan] = useState('');
  const [newLokasi, setNewLokasi] = useState('');
  const [newLinkMaps, setNewLinkMaps] = useState('');
  const [routerMode, setRouterMode] = useState<'baru' | 'stok'>('baru');
  const [routerId, setRouterId] = useState('');
  const [newRouterNama, setNewRouterNama] = useState('');
  const [newRouterTipe, setNewRouterTipe] = useState('');
  const [locatingGps, setLocatingGps] = useState(false);
  const [savingCustomer, setSavingCustomer] = useState(false);

  const activePelanggan = useMemo(
    () => pelanggan.filter((p) => !p.diarsipkan),
    [pelanggan]
  );

  const availableStockRouters = useMemo(
    () =>
      perangkat
        .filter((d) => !d.diarsipkan && d.kondisi === 'Baik')
        .sort((a, b) => a.nama.localeCompare(b.nama, 'id')),
    [perangkat]
  );

  const routerNameSuggestions = useMemo<SuggestionOption[]>(() => {
    const map = new Map<string, { label: string; tipe?: string; total: number }>();
    for (const d of perangkat) {
      const clean = d.nama.trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.total += 1;
        if (!existing.tipe && d.tipe) existing.tipe = d.tipe;
      } else {
        map.set(key, { label: clean, tipe: d.tipe || undefined, total: 1 });
      }
    }
    return Array.from(map.values())
      .map((item) => ({
        value: item.label,
        hint: item.tipe ? `${item.total} unit · ${item.tipe}` : `${item.total} unit`,
        meta: item.tipe ? { tipe: item.tipe } : undefined,
      }))
      .sort((a, b) => a.value.localeCompare(b.value, 'id'));
  }, [perangkat]);

  const routerTipeSuggestions = useMemo<SuggestionOption[]>(() => {
    const map = new Map<string, { label: string; total: number }>();
    for (const d of perangkat) {
      const clean = (d.tipe || '').trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      const existing = map.get(key);
      if (existing) existing.total += 1;
      else map.set(key, { label: clean, total: 1 });
    }
    return Array.from(map.values())
      .map((item) => ({ value: item.label, hint: `${item.total} unit` }))
      .sort((a, b) => a.value.localeCompare(b.value, 'id'));
  }, [perangkat]);

  const filteredPelanggan = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return activePelanggan;
    return activePelanggan.filter(
      (p) =>
        p.nama.toLowerCase().includes(q) ||
        p.nowa.toLowerCase().includes(q) ||
        (p.sn_perangkat || '').toLowerCase().includes(q) ||
        (p.koneksi || '').toLowerCase().includes(q)
    );
  }, [activePelanggan, filterText]);

  const resetQuickForm = () => {
    setNewNama('');
    setNewNowa('');
    setNewSn('');
    setNewKoneksi('');
    setNewVlan('');
    setNewLokasi('');
    setNewLinkMaps('');
    setRouterMode('baru');
    setRouterId('');
    setNewRouterNama('');
    setNewRouterTipe('');
  };

  const handleSelectStockRouter = (selectedId: string) => {
    setRouterId(selectedId);
    const dev = availableStockRouters.find((d) => d.id === selectedId);
    if (dev) {
      setNewRouterNama(dev.nama);
      setNewRouterTipe(dev.tipe || '');
      if (dev.sn_serial) setNewSn(dev.sn_serial);
    }
  };

  const handleUseGpsQuick = () => {
    if (!navigator.geolocation) {
      pushToast({ type: 'error', title: 'Perangkat tidak mendukung GPS browser.' });
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude.toFixed(6);
        const lng = pos.coords.longitude.toFixed(6);
        setNewLinkMaps(`https://maps.google.com/?q=${lat},${lng}`);
        setLocatingGps(false);
      },
      () => {
        setLocatingGps(false);
        pushToast({ type: 'error', title: 'Gagal mengambil lokasi GPS.' });
      },
      { enableHighAccuracy: true, timeout: 10_000 }
    );
  };

  const handleQuickCreate = async () => {
    const nama = newNama.trim();
    const nowa = newNowa.trim();
    if (!nama || !nowa) {
      pushToast({
        type: 'error',
        title: 'Nama pelanggan dan No. WA wajib diisi.',
      });
      return;
    }
    if (newLinkMaps.trim() && !newLinkMaps.trim().startsWith('https://')) {
      pushToast({ type: 'error', title: 'Link Google Maps wajib diawali https://' });
      return;
    }

    setSavingCustomer(true);
    try {
      const res = await apiFetch<{
        id: string;
        customer?: Pelanggan;
        device?: InventarisPerangkat | null;
      }>('/api/pelanggan', {
        method: 'POST',
        body: JSON.stringify({
          nama,
          nowa,
          sn_perangkat: newSn.trim() || null,
          koneksi: newKoneksi.trim() || null,
          vlan: newVlan.trim() || null,
          keterangan_lokasi: newLokasi.trim() || null,
          link_maps: newLinkMaps.trim() || null,
          router_id: routerMode === 'stok' && routerId ? routerId : null,
          router_nama: newRouterNama.trim() || null,
          router_tipe: newRouterTipe.trim() || null,
        }),
      });

      if (res.customer && res.customer.id) {
        upsertPelangganLocal(res.customer);
      }
      if (res.device && res.device.id) {
        upsertPerangkatLocal(res.device);
      }
      if (!res.customer?.id) {
        await refreshData(true);
      }

      onChange(res.id);
      setFilterText('');
      resetQuickForm();
      setAdding(false);
      pushToast({
        type: 'success',
        title: 'Pelanggan baru ditambahkan',
        description: res.device
          ? `${nama} dipilih & router "${res.device.nama}" otomatis tercatat Terpasang.`
          : `${nama} otomatis dipilih pada form ini.`,
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal menambah pelanggan',
        description: toFriendlyIndonesianError(err),
      });
    } finally {
      setSavingCustomer(false);
    }
  };

  const handleKeyDownQuick = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      void handleQuickCreate();
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label className="block text-xs font-medium">{label}</label>
        {!disabled && (
          <button
            type="button"
            onClick={() => setAdding((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap"
          >
            {adding ? (
              <>
                <X className="w-3.5 h-3.5" />
                Tutup Form Pelanggan Baru
              </>
            ) : (
              <>
                <UserPlus className="w-3.5 h-3.5" />
                + Pelanggan Baru
              </>
            )}
          </button>
        )}
      </div>

      {!disabled && !adding && (
        <input
          type="search"
          value={filterText}
          onChange={(e) => {
            const next = e.target.value;
            setFilterText(next);
            const q = next.trim().toLowerCase();
            if (q) {
              const firstMatch = activePelanggan.find(
                (p) =>
                  p.nama.toLowerCase().includes(q) ||
                  p.nowa.toLowerCase().includes(q) ||
                  (p.sn_perangkat || '').toLowerCase().includes(q) ||
                  (p.koneksi || '').toLowerCase().includes(q)
              );
              if (firstMatch && firstMatch.id !== value) {
                onChange(firstMatch.id);
              } else if (!firstMatch && allowEmpty && value) {
                onChange('');
              }
            } else if (allowEmpty && value) {
              onChange('');
            }
          }}
          placeholder="Cari nama, No. WA, atau SN pelanggan..."
          className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
        />
      )}

      <select
        required={!adding && !allowEmpty}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
      >
        {inactiveFallback && (
          <option value={inactiveFallback.id}>{inactiveFallback.nama} (Nonaktif)</option>
        )}
        {!inactiveFallback && allowEmpty && (
          <option value="">{emptyOptionLabel}</option>
        )}
        {!inactiveFallback && !allowEmpty && filteredPelanggan.length === 0 && (
          <option value="">
            {activePelanggan.length === 0
              ? '-- Belum ada pelanggan, klik "+ Pelanggan Baru" --'
              : '-- Tidak ada pelanggan cocok, klik "+ Pelanggan Baru" --'}
          </option>
        )}
        {filteredPelanggan.map((p) => (
          <option key={p.id} value={p.id}>
            {p.nama} ({p.nowa})
          </option>
        ))}
      </select>

      {adding && !disabled && (
        <div
          role="group"
          aria-label="Form tambah pelanggan baru cepat"
          className="rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/50 dark:bg-sky-950/30 p-3.5 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Tambah Pelanggan Baru
            </p>
            <button
              type="button"
              onClick={() => {
                setAdding(false);
                resetQuickForm();
              }}
              className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            >
              Batal
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                Nama Pelanggan *
              </label>
              <input
                type="text"
                value={newNama}
                onChange={(e) => setNewNama(e.target.value)}
                onKeyDown={handleKeyDownQuick}
                placeholder="Nama lengkap pelanggan"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                No. WhatsApp *
              </label>
              <input
                type="text"
                value={newNowa}
                onChange={(e) => setNewNowa(e.target.value)}
                onKeyDown={handleKeyDownQuick}
                placeholder="08xxxxxxxxxx"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                Koneksi / PPPoE (Opsional)
              </label>
              <input
                type="text"
                value={newKoneksi}
                onChange={(e) => setNewKoneksi(e.target.value)}
                onKeyDown={handleKeyDownQuick}
                placeholder="PPPoE / Hotspot / Static"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                VLAN (Opsional)
              </label>
              <input
                type="text"
                value={newVlan}
                onChange={(e) => setNewVlan(e.target.value)}
                onKeyDown={handleKeyDownQuick}
                placeholder="Mis. 101"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                Keterangan Lokasi / Alamat
              </label>
              <input
                type="text"
                value={newLokasi}
                onChange={(e) => setNewLokasi(e.target.value)}
                onKeyDown={handleKeyDownQuick}
                placeholder="Alamat / patokan rumah"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                Link Google Maps (Opsional)
              </label>
              <div className="flex items-stretch gap-1.5">
                <input
                  type="url"
                  value={newLinkMaps}
                  onChange={(e) => setNewLinkMaps(e.target.value)}
                  onKeyDown={handleKeyDownQuick}
                  placeholder="https://maps.google.com/?q=..."
                  className="flex-1 min-w-0 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <button
                  type="button"
                  disabled={locatingGps}
                  onClick={handleUseGpsQuick}
                  title="Ambil GPS saat ini"
                  className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs shrink-0 disabled:opacity-50"
                >
                  <Crosshair className={`w-3.5 h-3.5 text-sky-600 ${locatingGps ? 'animate-pulse' : ''}`} />
                </button>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/70 p-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                <Router className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                Router Terpasang (otomatis ke Daftar Perangkat)
              </span>
              {availableStockRouters.length > 0 && (
                <div className="inline-flex rounded border border-slate-200 dark:border-slate-700 overflow-hidden text-[11px]">
                  <button
                    type="button"
                    onClick={() => {
                      setRouterMode('baru');
                      setRouterId('');
                    }}
                    className={`px-2 py-0.5 font-medium ${
                      routerMode === 'baru'
                        ? 'bg-slate-900 dark:bg-sky-600 text-white'
                        : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Input Baru
                  </button>
                  <button
                    type="button"
                    onClick={() => setRouterMode('stok')}
                    className={`px-2 py-0.5 font-medium ${
                      routerMode === 'stok'
                        ? 'bg-slate-900 dark:bg-sky-600 text-white'
                        : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Stok ({availableStockRouters.length})
                  </button>
                </div>
              )}
            </div>

            {routerMode === 'stok' && availableStockRouters.length > 0 && (
              <select
                value={routerId}
                onChange={(e) => handleSelectStockRouter(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">-- Pilih router stok Baik --</option>
                {availableStockRouters.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.nama}
                    {d.tipe ? ` (${d.tipe})` : ''}
                    {d.sn_serial ? ` · ${d.sn_serial}` : ''}
                  </option>
                ))}
              </select>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Nama Router
                </label>
                <SuggestionInput
                  value={newRouterNama}
                  onChange={setNewRouterNama}
                  suggestions={routerNameSuggestions}
                  onSelectSuggestion={(opt) => {
                    if (!newRouterTipe.trim() && opt.meta?.tipe) {
                      setNewRouterTipe(opt.meta.tipe);
                    }
                  }}
                  placeholder="ONT ZTE F609..."
                  inputClassName="w-full px-2.5 py-1.5 pr-8 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Tipe / Model
                </label>
                <SuggestionInput
                  value={newRouterTipe}
                  onChange={setNewRouterTipe}
                  suggestions={routerTipeSuggestions}
                  placeholder="F609, WR840N..."
                  inputClassName="w-full px-2.5 py-1.5 pr-8 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  SN Router
                </label>
                <SnInputWithScan
                  compact
                  value={newSn}
                  onChange={setNewSn}
                  onKeyDown={handleKeyDownQuick}
                  placeholder="Serial Number"
                  className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={savingCustomer}
              onClick={() => void handleQuickCreate()}
              className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium disabled:opacity-50"
            >
              {savingCustomer ? 'Menyimpan...' : 'Simpan & Pilih Pelanggan'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
