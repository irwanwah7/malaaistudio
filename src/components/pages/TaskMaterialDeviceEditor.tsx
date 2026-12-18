import React, { useMemo, useState } from 'react';
import { Lock, Plus, Router, Trash2, X } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiFetch, toFriendlyIndonesianError } from '../../services/firebaseClient';
import { SnInputWithScan } from '../ui/BarcodeScannerModal';
import { SuggestionInput, type SuggestionOption } from '../ui/SuggestionInput';
import type {
  InventarisNonPerangkat,
  InventarisPerangkat,
  MaterialDipakai,
} from '../../types/malahotspot';

const ROUTER_HINT_REGEX =
  /router|ont|onu|modem|mikrotik|zte|huawei|tp-link|tplink|tenda|hg8|wifi|cpe/i;

export function TaskMaterialDeviceEditor({
  mode,
  pelangganNama,
  pelangganSn,
  nonPerangkatList,
  perangkatList,
  material,
  onChangeMaterial,
  materialLocked,
  perangkatIds,
  onChangePerangkatIds,
  statusSelesai = false,
  snPerangkatBaru = '',
  onChangeSnPerangkatBaru,
  oldDeviceUpdates = {},
  onChangeOldDeviceUpdates,
}: {
  mode: 'perbaikan' | 'pemasangan';
  pelangganNama: string;
  pelangganSn?: string | null;
  nonPerangkatList: InventarisNonPerangkat[];
  perangkatList: InventarisPerangkat[];
  material: MaterialDipakai[];
  onChangeMaterial: (next: MaterialDipakai[]) => void;
  materialLocked: boolean;
  perangkatIds: string[];
  onChangePerangkatIds: (ids: string[], names: string[]) => void;
  statusSelesai?: boolean;
  snPerangkatBaru?: string;
  onChangeSnPerangkatBaru?: (next: string) => void;
  oldDeviceUpdates?: Record<string, 'Baik' | 'Rusak'>;
  onChangeOldDeviceUpdates?: (next: Record<string, 'Baik' | 'Rusak'>) => void;
}) {
  const { pushToast, upsertPerangkatLocal, refreshData } = useApp();

  const [addingDevice, setAddingDevice] = useState(false);
  const [deviceSearch, setDeviceSearch] = useState('');
  const [newNama, setNewNama] = useState('');
  const [newTipe, setNewTipe] = useState('');
  const [newSn, setNewSn] = useState('');
  const [savingDevice, setSavingDevice] = useState(false);

  const activeGoods = nonPerangkatList.filter((b) => !b.diarsipkan);

  // Perangkat aktif yang boleh dipilih:
  // - Tidak diarsipkan dan bukan Nonaktif
  // - Untuk Pemasangan: kondisi Rusak dilarang
  // - Tidak sedang Terpasang di pelanggan lain
  const selectableDevices = useMemo(
    () =>
      perangkatList.filter((d) => {
        if (d.diarsipkan || d.kondisi === 'Nonaktif') return false;
        if (mode === 'pemasangan' && d.kondisi === 'Rusak') return false;
        if (
          d.kondisi === 'Terpasang' &&
          d.lokasi_pemegang &&
          pelangganNama &&
          d.lokasi_pemegang.trim().toLowerCase() !== pelangganNama.trim().toLowerCase()
        ) {
          return false;
        }
        return true;
      }),
    [mode, pelangganNama, perangkatList]
  );

  const filteredSelectableDevices = useMemo(() => {
    const q = deviceSearch.trim().toLowerCase();
    if (!q) return selectableDevices;
    return selectableDevices.filter(
      (d) =>
        d.nama.toLowerCase().includes(q) ||
        (d.sn_serial || '').toLowerCase().includes(q) ||
        (d.tipe || '').toLowerCase().includes(q)
    );
  }, [deviceSearch, selectableDevices]);

  const deviceNameSuggestions = useMemo<SuggestionOption[]>(() => {
    const groups = new Map<
      string,
      { total: number; casingCounts: Map<string, number>; tipeCounts: Map<string, number> }
    >();
    for (const d of perangkatList) {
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
    const pickTop = (counts: Map<string, number>) => {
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
        const canonical = pickTop(g.casingCounts);
        const topTipe = pickTop(g.tipeCounts);
        return {
          value: canonical,
          hint: topTipe ? `${g.total} unit · ${topTipe}` : `${g.total} unit`,
          meta: topTipe ? { tipe: topTipe } : undefined,
        };
      })
      .sort((a, b) => a.value.localeCompare(b.value, 'id'));
  }, [perangkatList]);

  const deviceTipeSuggestions = useMemo<SuggestionOption[]>(() => {
    const groups = new Map<string, { total: number; casingCounts: Map<string, number> }>();
    for (const d of perangkatList) {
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
  }, [perangkatList]);

  const autoDerivedSn = useMemo(() => {
    const selected = perangkatIds
      .map((id) => perangkatList.find((d) => d.id === id))
      .filter(
        (d): d is InventarisPerangkat =>
          Boolean(d && typeof d.sn_serial === 'string' && d.sn_serial.trim().length > 0)
      );
    if (selected.length === 0) return '';
    for (let i = selected.length - 1; i >= 0; i -= 1) {
      const d = selected[i];
      if (ROUTER_HINT_REGEX.test(`${d.nama} ${d.tipe || ''}`)) {
        return d.sn_serial!.trim();
      }
    }
    return selected[selected.length - 1].sn_serial!.trim();
  }, [perangkatIds, perangkatList]);

  const existingInstalledAtCustomer = useMemo(() => {
    const cleanTarget = pelangganNama.trim().toLowerCase();
    if (!cleanTarget) return [];
    const selectedSet = new Set(perangkatIds);
    return perangkatList.filter(
      (d) =>
        !d.diarsipkan &&
        d.kondisi === 'Terpasang' &&
        (d.lokasi_pemegang || '').trim().toLowerCase() === cleanTarget &&
        !selectedSet.has(d.id)
    );
  }, [pelangganNama, perangkatIds, perangkatList]);

  const addMaterialRow = () => {
    if (materialLocked || activeGoods.length === 0) return;
    const first = activeGoods[0];
    onChangeMaterial([
      ...material,
      {
        barang_id: first.id,
        nama_barang: first.nama_barang,
        satuan: first.satuan,
        jumlah: 1,
      },
    ]);
  };

  const updateMaterialRow = (index: number, patch: Partial<MaterialDipakai>) => {
    const next = material.map((row, idx) => {
      if (idx !== index) return row;
      if (patch.barang_id) {
        const found = activeGoods.find((g) => g.id === patch.barang_id);
        return {
          ...row,
          barang_id: patch.barang_id,
          nama_barang: found?.nama_barang || row.nama_barang,
          satuan: found?.satuan || row.satuan,
        };
      }
      return { ...row, ...patch };
    });
    onChangeMaterial(next);
  };

  const removeMaterialRow = (index: number) => {
    onChangeMaterial(material.filter((_, idx) => idx !== index));
  };

  const toggleDevice = (dev: InventarisPerangkat) => {
    const exists = perangkatIds.includes(dev.id);
    const nextIds = exists
      ? perangkatIds.filter((id) => id !== dev.id)
      : [...perangkatIds, dev.id];
    const nextNames = nextIds.map(
      (id) => perangkatList.find((d) => d.id === id)?.nama || id
    );
    onChangePerangkatIds(nextIds, nextNames);
  };

  const handleQuickCreateDevice = async () => {
    const cleanNama = newNama.trim();
    const cleanSn = newSn.trim();
    if (!cleanNama) {
      pushToast({ type: 'error', title: 'Nama perangkat wajib diisi.' });
      return;
    }
    if (cleanSn) {
      const dup = perangkatList.find((d) => d.sn_normalized === cleanSn.toLowerCase());
      if (dup) {
        pushToast({
          type: 'error',
          title: `SN "${cleanSn}" sudah terdaftar pada ${dup.nama}.`,
        });
        return;
      }
    }

    setSavingDevice(true);
    try {
      const res = await apiFetch<{ id: string; device?: InventarisPerangkat }>(
        '/api/inventaris-perangkat',
        {
          method: 'POST',
          body: JSON.stringify({
            nama: cleanNama,
            tipe: newTipe.trim() || null,
            sn_serial: cleanSn || null,
            kondisi: 'Baik',
            lokasi_pemegang: null,
          }),
        }
      );

      if (res.device && res.device.id) {
        upsertPerangkatLocal(res.device);
      } else {
        await refreshData(true);
      }

      const nextIds = [...perangkatIds, res.id];
      const nextNames = [
        ...perangkatIds.map((id) => perangkatList.find((d) => d.id === id)?.nama || id),
        cleanNama,
      ];
      onChangePerangkatIds(nextIds, nextNames);
      setNewNama('');
      setNewTipe('');
      setNewSn('');
      setAddingDevice(false);
      pushToast({
        type: 'success',
        title: 'Perangkat baru ditambahkan & dipilih',
        description: cleanSn
          ? `SN ${cleanSn} siap disinkronkan ke pelanggan saat status Selesai.`
          : undefined,
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal menambah perangkat',
        description: toFriendlyIndonesianError(err),
      });
    } finally {
      setSavingDevice(false);
    }
  };

  const handleKeyDownQuickDevice = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      void handleQuickCreateDevice();
    }
  };

  return (
    <div className="space-y-4 pt-2 border-t border-slate-200 dark:border-slate-800">
      {/* Material Non-Perangkat */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
            <span>Material Non-Perangkat yang Dipakai</span>
            {materialLocked && <Lock className="w-3.5 h-3.5 text-amber-600" />}
          </label>
          {!materialLocked && (
            <button
              type="button"
              onClick={addMaterialRow}
              disabled={activeGoods.length === 0}
              className="text-xs font-medium text-sky-600 dark:text-sky-400 inline-flex items-center gap-1 hover:underline disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" />
              Tambah Baris Material
            </button>
          )}
        </div>

        {materialLocked ? (
          <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300">
            Pemakaian material sudah tercatat ke Mutasi Inventaris dan terkunci. Koreksi stok dilakukan melalui Mutasi Inventaris oleh Admin.
          </div>
        ) : (
          <p className="text-[11px] text-slate-500">
            Baris barang yang sama dijumlahkan otomatis. Mutasi Pemakaian dicatat atomik saat status menjadi Selesai (sekali saja).
          </p>
        )}

        {material.map((row, idx) => (
          <div key={idx} className="flex flex-wrap items-center gap-2">
            <select
              disabled={materialLocked}
              value={row.barang_id}
              onChange={(e) => updateMaterialRow(idx, { barang_id: e.target.value })}
              className="flex-1 min-w-[180px] px-2.5 py-1.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
            >
              {activeGoods.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.nama_barang} (Stok: {g.stok} {g.satuan})
                </option>
              ))}
            </select>
            <input
              type="number"
              min="0.01"
              step="any"
              disabled={materialLocked}
              value={row.jumlah}
              onChange={(e) => updateMaterialRow(idx, { jumlah: Number(e.target.value) })}
              className="w-24 px-2.5 py-1.5 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
            />
            <span className="text-xs text-slate-500 w-14 truncate">{row.satuan}</span>
            {!materialLocked && (
              <button
                type="button"
                onClick={() => removeMaterialRow(idx)}
                className="p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        ))}
      </div>

      {/* Perangkat Aset */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
            Perangkat Aset Terlibat
          </label>
          <button
            type="button"
            onClick={() => setAddingDevice((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap"
          >
            {addingDevice ? (
              <>
                <X className="w-3.5 h-3.5" />
                Tutup Form Perangkat
              </>
            ) : (
              <>
                <Plus className="w-3.5 h-3.5" />
                + Perangkat Baru
              </>
            )}
          </button>
        </div>

        <p className="text-[11px] text-slate-500">
          Saat status Selesai, perangkat terpilih otomatis diset Terpasang di lokasi pelanggan dan SN router pelanggan diperbarui otomatis. Jika dihapus dari daftar setelah Selesai, kondisi perangkat tidak dikembalikan otomatis (ubah manual oleh Admin).
        </p>

        {addingDevice && (
          <div
            role="group"
            aria-label="Tambah perangkat baru cepat"
            className="rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/50 dark:bg-sky-950/30 p-3 space-y-2.5"
          >
            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Tambah Perangkat / Router Baru
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Nama Perangkat *
                </label>
                <SuggestionInput
                  value={newNama}
                  onChange={setNewNama}
                  suggestions={deviceNameSuggestions}
                  onSelectSuggestion={(opt) => {
                    if (!newTipe.trim() && opt.meta?.tipe) {
                      setNewTipe(opt.meta.tipe);
                    }
                  }}
                  placeholder="ONT ZTE F609..."
                  sectionTitle="Nama perangkat pernah diisi"
                  inputClassName="w-full px-2.5 py-1.5 pr-7 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Tipe / Model
                </label>
                <SuggestionInput
                  value={newTipe}
                  onChange={setNewTipe}
                  suggestions={deviceTipeSuggestions}
                  placeholder="F609, WR840N..."
                  sectionTitle="Tipe / model pernah diisi"
                  inputClassName="w-full px-2.5 py-1.5 pr-7 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  SN / Serial Router
                </label>
                <SnInputWithScan
                  compact
                  value={newSn}
                  onChange={setNewSn}
                  onKeyDown={handleKeyDownQuickDevice}
                  placeholder="SN unik perangkat"
                  className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAddingDevice(false)}
                className="px-2.5 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={savingDevice}
                onClick={() => void handleQuickCreateDevice()}
                className="px-3 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium disabled:opacity-50"
              >
                {savingDevice ? 'Menyimpan...' : 'Simpan & Pilih Perangkat'}
              </button>
            </div>
          </div>
        )}

        {selectableDevices.length === 0 ? (
          <p className="text-xs text-slate-500">
            Tidak ada perangkat yang tersedia untuk dipilih. Klik "+ Perangkat Baru" untuk menambah.
          </p>
        ) : (
          <div className="space-y-1.5">
            <SnInputWithScan
              compact
              value={deviceSearch}
              onChange={setDeviceSearch}
              placeholder="Cari atau scan SN, nama, atau tipe perangkat..."
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            {filteredSelectableDevices.length === 0 ? (
              <p className="text-xs text-slate-500 py-2 px-1">
                Tidak ada perangkat yang cocok dengan "{deviceSearch}".
              </p>
            ) : (
              <div className="max-h-36 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
                {filteredSelectableDevices.map((d) => {
                  const checked = perangkatIds.includes(d.id);
                  return (
                    <label
                      key={d.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleDevice(d)}
                          className="rounded border-slate-300"
                        />
                        <span className="font-medium truncate">{d.nama}</span>
                        {d.tipe && (
                          <span className="text-slate-400 truncate hidden sm:inline">
                            ({d.tipe})
                          </span>
                        )}
                        {d.sn_serial && (
                          <span className="font-mono text-slate-500">SN: {d.sn_serial}</span>
                        )}
                      </span>
                      <span className="text-slate-500 shrink-0">{d.kondisi}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {onChangeOldDeviceUpdates && existingInstalledAtCustomer.length > 0 && (
          <div className="p-2.5 rounded-lg bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 space-y-2">
            <div>
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Perangkat Lama Terpasang di {pelangganNama}
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                Jika router/perangkat lama diganti, tandai statusnya saat tugas selesai:
              </p>
            </div>
            <div className="space-y-1.5">
              {existingInstalledAtCustomer.map((oldDev) => {
                const currentChoice = oldDeviceUpdates[oldDev.id] || '';
                return (
                  <div
                    key={oldDev.id}
                    className="flex flex-wrap items-center justify-between gap-2 text-xs bg-white dark:bg-slate-900 px-2.5 py-1.5 rounded-lg border border-amber-200/70 dark:border-amber-900"
                  >
                    <div className="min-w-0">
                      <span className="font-medium text-slate-900 dark:text-slate-100">
                        {oldDev.nama}
                      </span>
                      {oldDev.sn_serial && (
                        <span className="ml-1.5 font-mono text-[11px] text-slate-500">
                          SN: {oldDev.sn_serial}
                        </span>
                      )}
                    </div>
                    <select
                      value={currentChoice}
                      onChange={(e) => {
                        const val = e.target.value;
                        const next = { ...oldDeviceUpdates };
                        if (val === 'Baik' || val === 'Rusak') {
                          next[oldDev.id] = val;
                        } else {
                          delete next[oldDev.id];
                        }
                        onChangeOldDeviceUpdates(next);
                      }}
                      className="px-2 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="">Tetap Terpasang</option>
                      <option value="Rusak">Cabut &amp; Tandai Rusak</option>
                      <option value="Baik">Cabut &amp; Kembali Baik (Gudang)</option>
                    </select>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {onChangeSnPerangkatBaru && (
          <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                <Router className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                SN Router Pelanggan saat ini:
              </span>
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                {pelangganSn || 'Belum diisi'}
              </span>
            </div>
            {autoDerivedSn && !snPerangkatBaru.trim() && (
              <p className="text-[11px] text-sky-700 dark:text-sky-300">
                {statusSelesai
                  ? `SN perangkat terpilih (${autoDerivedSn}) akan otomatis disimpan ke data pelanggan.`
                  : `Saat status diset Selesai, SN pelanggan akan otomatis berubah menjadi ${autoDerivedSn}.`}
              </p>
            )}
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">
                Ubah / Sesuaikan SN Router Pelanggan (Opsional)
              </label>
              <SnInputWithScan
                compact
                value={snPerangkatBaru}
                onChange={onChangeSnPerangkatBaru}
                placeholder={
                  autoDerivedSn
                    ? `Otomatis ikuti perangkat: ${autoDerivedSn} (isi jika berbeda)`
                    : 'Isi atau pindai SN router baru'
                }
                className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
