import React, { useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { StatusText } from '../ui/DataTableControls';

export function TugasSayaPage() {
  const {
    profile,
    usersPublic,
    gangguan,
    perbaikan,
    pemasangan,
    setActivePage,
  } = useApp();

  const [filterTeknisiId, setFilterTeknisiId] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'aktif' | 'semua'>('aktif');

  if (!profile) return null;
  const isAdmin = profile.role === 'admin';
  const targetUid = isAdmin ? filterTeknisiId : profile.id;

  const myGangguan = useMemo(() => {
    return gangguan.filter((g) => {
      if (g.diarsipkan) return false;
      if (statusFilter === 'aktif' && g.status === 'Selesai') return false;
      if (targetUid) {
        return g.ditugaskan_ke_id === targetUid || g.teknisi_pendamping_id === targetUid;
      }
      return Boolean(g.ditugaskan_ke_id);
    });
  }, [gangguan, statusFilter, targetUid]);

  const myPerbaikan = useMemo(() => {
    return perbaikan.filter((r) => {
      if (r.diarsipkan) return false;
      if (statusFilter === 'aktif' && r.status === 'Selesai') return false;
      if (targetUid) {
        return r.teknisi_id === targetUid || r.teknisi_pendamping_id === targetUid;
      }
      return true;
    });
  }, [perbaikan, statusFilter, targetUid]);

  const myPemasangan = useMemo(() => {
    return pemasangan.filter((p) => {
      if (p.diarsipkan) return false;
      if (statusFilter === 'aktif' && p.status === 'Selesai') return false;
      if (targetUid) {
        return p.ditugaskan_ke_id === targetUid || p.teknisi_pendamping_id === targetUid;
      }
      return Boolean(p.ditugaskan_ke_id);
    });
  }, [pemasangan, statusFilter, targetUid]);

  const teknisiList = usersPublic.filter((u) => u.aktif);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
          <button
            type="button"
            onClick={() => setStatusFilter('aktif')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md ${
              statusFilter === 'aktif'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            Belum Selesai
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('semua')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md ${
              statusFilter === 'semua'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            Semua Riwayat Tugas
          </button>
        </div>

        {isAdmin && (
          <select
            value={filterTeknisiId}
            onChange={(e) => setFilterTeknisiId(e.target.value)}
            className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <option value="">Semua Teknisi (Ringkasan)</option>
            {teknisiList.map((t) => (
              <option key={t.id} value={t.id}>
                {t.nama} ({t.role})
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Ringkasan Per Teknisi untuk Admin */}
      {isAdmin && !filterTeknisiId && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
            <h3 className="text-sm font-semibold">Ringkasan Beban Tugas Aktif per Teknisi</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-950 text-xs text-slate-500">
                <tr>
                  <th className="text-left px-4 py-2.5 font-medium">Teknisi</th>
                  <th className="text-right px-4 py-2.5 font-medium">Gangguan</th>
                  <th className="text-right px-4 py-2.5 font-medium">Perbaikan</th>
                  <th className="text-right px-4 py-2.5 font-medium">Pemasangan</th>
                  <th className="text-right px-4 py-2.5 font-medium">Total Aktif</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {teknisiList.map((t) => {
                  const gCnt = gangguan.filter(
                    (g) => !g.diarsipkan && g.status !== 'Selesai' && (g.ditugaskan_ke_id === t.id || g.teknisi_pendamping_id === t.id)
                  ).length;
                  const rCnt = perbaikan.filter(
                    (r) => !r.diarsipkan && r.status !== 'Selesai' && (r.teknisi_id === t.id || r.teknisi_pendamping_id === t.id)
                  ).length;
                  const pCnt = pemasangan.filter(
                    (p) => !p.diarsipkan && p.status !== 'Selesai' && (p.ditugaskan_ke_id === t.id || p.teknisi_pendamping_id === t.id)
                  ).length;
                  return (
                    <tr
                      key={t.id}
                      onClick={() => setFilterTeknisiId(t.id)}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                    >
                      <td className="px-4 py-2.5 font-medium">{t.nama}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">{gCnt}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">{rCnt}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">{pCnt}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums">
                        {gCnt + rCnt + pCnt}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Daftar Gabungan 3 Seksi */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Gangguan */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Layanan Gangguan ({myGangguan.length})</h3>
            <button
              type="button"
              onClick={() => setActivePage('layanan_gangguan')}
              className="text-xs text-sky-600 dark:text-sky-400 inline-flex items-center gap-1 hover:underline"
            >
              Kelola <ArrowRight className="w-3 h-3" />
            </button>
          </div>
          {myGangguan.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">Tidak ada tugas gangguan.</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {myGangguan.map((g) => (
                <div key={g.id} className="py-2.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium truncate">{g.pelanggan_nama}</span>
                    <StatusText
                      label={g.status}
                      tone={g.status === 'Selesai' ? 'success' : g.status === 'Diproses' ? 'info' : 'warning'}
                    />
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 whitespace-pre-line leading-relaxed">{g.keluhan}</p>
                  <p className="text-[11px] text-slate-500">
                    Utama: {g.ditugaskan_ke_nama || '-'}
                    {g.teknisi_pendamping_nama ? ` · Partner: ${g.teknisi_pendamping_nama}` : ''}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Perbaikan */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Perbaikan ({myPerbaikan.length})</h3>
            <button
              type="button"
              onClick={() => setActivePage('perbaikan')}
              className="text-xs text-sky-600 dark:text-sky-400 inline-flex items-center gap-1 hover:underline"
            >
              Kelola <ArrowRight className="w-3 h-3" />
            </button>
          </div>
          {myPerbaikan.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">Tidak ada tugas perbaikan.</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {myPerbaikan.map((r) => (
                <div key={r.id} className="py-2.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium truncate">{r.pelanggan_nama}</span>
                    <StatusText
                      label={r.status}
                      tone={r.status === 'Selesai' ? 'success' : r.status === 'Diproses' ? 'info' : 'warning'}
                    />
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">{r.tindakan}</p>
                  <p className="text-[11px] text-slate-500 font-mono">
                    {r.tanggal} · {r.teknisi_nama}
                    {r.teknisi_pendamping_nama ? ` + ${r.teknisi_pendamping_nama}` : ''}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Pemasangan */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Pemasangan ({myPemasangan.length})</h3>
            <button
              type="button"
              onClick={() => setActivePage('pemasangan')}
              className="text-xs text-sky-600 dark:text-sky-400 inline-flex items-center gap-1 hover:underline"
            >
              Kelola <ArrowRight className="w-3 h-3" />
            </button>
          </div>
          {myPemasangan.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">Tidak ada tugas pemasangan.</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {myPemasangan.map((p) => (
                <div key={p.id} className="py-2.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium truncate">{p.pelanggan_nama}</span>
                    <StatusText
                      label={p.status}
                      tone={p.status === 'Selesai' ? 'success' : p.status === 'Dikerjakan' ? 'info' : 'warning'}
                    />
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                    {p.catatan || 'Pemasangan layanan baru'}
                  </p>
                  <p className="text-[11px] text-slate-500 font-mono">
                    {p.tanggal} · {p.ditugaskan_ke_nama || '-'}
                    {p.teknisi_pendamping_nama ? ` + ${p.teknisi_pendamping_nama}` : ''}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
