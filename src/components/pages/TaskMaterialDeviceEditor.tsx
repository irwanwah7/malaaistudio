import React from 'react';
import { Lock, Plus, Trash2 } from 'lucide-react';
import type {
  InventarisNonPerangkat,
  InventarisPerangkat,
  MaterialDipakai,
} from '../../types/malahotspot';

export function TaskMaterialDeviceEditor({
  mode,
  pelangganNama,
  nonPerangkatList,
  perangkatList,
  material,
  onChangeMaterial,
  materialLocked,
  perangkatIds,
  onChangePerangkatIds,
}: {
  mode: 'perbaikan' | 'pemasangan';
  pelangganNama: string;
  nonPerangkatList: InventarisNonPerangkat[];
  perangkatList: InventarisPerangkat[];
  material: MaterialDipakai[];
  onChangeMaterial: (next: MaterialDipakai[]) => void;
  materialLocked: boolean;
  perangkatIds: string[];
  onChangePerangkatIds: (ids: string[], names: string[]) => void;
}) {
  const activeGoods = nonPerangkatList.filter((b) => !b.diarsipkan);

  // Perangkat aktif yang boleh dipilih:
  // - Tidak diarsipkan dan bukan Nonaktif
  // - Untuk Pemasangan: kondisi Rusak dilarang
  // - Tidak sedang Terpasang di pelanggan lain
  const selectableDevices = perangkatList.filter((d) => {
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
  });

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
        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
          Perangkat Aset Terlibat
        </label>
        <p className="text-[11px] text-slate-500">
          Saat status Selesai, perangkat terpilih otomatis diset Terpasang di lokasi pelanggan. Jika dihapus dari daftar setelah Selesai, kondisi perangkat tidak dikembalikan otomatis (ubah manual oleh Admin).
        </p>
        {selectableDevices.length === 0 ? (
          <p className="text-xs text-slate-500">Tidak ada perangkat yang tersedia untuk dipilih.</p>
        ) : (
          <div className="max-h-36 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
            {selectableDevices.map((d) => {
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
    </div>
  );
}
