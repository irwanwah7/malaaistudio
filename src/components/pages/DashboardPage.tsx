import React from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CalendarCheck,
  ClipboardList,
  GitPullRequest,
  Megaphone,
  Users,
  Wrench,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { formatWitaReadable, getTodayWita } from '../../utils/wita';

export function DashboardPage() {
  const {
    profile,
    pelanggan,
    gangguan,
    perbaikan,
    pemasangan,
    absen,
    nonPerangkat,
    usulan,
    pengumuman,
    setActivePage,
  } = useApp();

  if (!profile) return null;

  const todayWita = getTodayWita();
  const activePelanggan = pelanggan.filter((p) => !p.diarsipkan);
  const activeGangguan = gangguan.filter((g) => !g.diarsipkan);
  const gangguanTerbuka = activeGangguan.filter((g) => g.status !== 'Selesai');
  const activePerbaikan = perbaikan.filter((r) => !r.diarsipkan && r.status !== 'Selesai');
  const activePemasangan = pemasangan.filter((p) => !p.diarsipkan && p.status !== 'Selesai');
  const absenHariIni = absen.filter((a) => !a.diarsipkan && a.tanggal === todayWita);
  const stokMenipis = nonPerangkat.filter(
    (b) => !b.diarsipkan && b.stok_minimum !== null && b.stok_minimum !== undefined && b.stok <= b.stok_minimum
  );
  const usulanMenunggu = usulan.filter((u) => u.status === 'Menunggu');
  const latestPengumuman = pengumuman.filter((p) => !p.diarsipkan).slice(0, 3);

  const kpis = [
    {
      label: 'Pelanggan Aktif',
      value: activePelanggan.length,
      sub: 'Total pelanggan terlayani',
      icon: Users,
      page: 'pelanggan' as const,
    },
    {
      label: 'Gangguan Terbuka',
      value: gangguanTerbuka.length,
      sub: `${activeGangguan.filter((g) => g.status === 'Baru').length} berstatus Baru`,
      icon: Activity,
      page: 'layanan_gangguan' as const,
    },
    {
      label: 'Perbaikan Berjalan',
      value: activePerbaikan.length,
      sub: `${activePemasangan.length} pemasangan aktif`,
      icon: Wrench,
      page: 'perbaikan' as const,
    },
    {
      label: 'Absen Hari Ini (WITA)',
      value: absenHariIni.length,
      sub: `${todayWita}`,
      icon: CalendarCheck,
      page: 'absen_hadir' as const,
    },
  ];

  return (
    <div className="space-y-6">
      {/* KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {kpis.map((k) => {
          const Icon = k.icon;
          return (
            <button
              key={k.label}
              type="button"
              onClick={() => setActivePage(k.page)}
              className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 hover:border-slate-300 dark:hover:border-slate-700 transition-colors space-y-2"
            >
              <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                <span className="text-xs font-medium">{k.label}</span>
                <Icon className="w-4 h-4" />
              </div>
              <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {k.value}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">{k.sub}</p>
            </button>
          );
        })}
      </div>

      {/* Ringkasan Operasional & Pengumuman */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold">Antrean Gangguan & Pemasangan Terbaru</h3>
            <button
              type="button"
              onClick={() => setActivePage('tugas_saya')}
              className="text-xs font-medium text-sky-600 dark:text-sky-400 inline-flex items-center gap-1 hover:underline"
            >
              Buka Tugas Saya
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {gangguanTerbuka.length === 0 && activePemasangan.length === 0 ? (
            <p className="text-sm text-slate-500 py-6 text-center">
              Semua tiket gangguan dan pemasangan telah selesai ditangani.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {gangguanTerbuka.slice(0, 5).map((g) => (
                <div key={g.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">
                      Gangguan · {g.pelanggan_nama}
                    </p>
                    <p className="text-xs text-slate-500 truncate">
                      {g.keluhan} · {g.ditugaskan_ke_nama ? `Teknisi: ${g.ditugaskan_ke_nama}` : 'Belum ditugaskan'}
                    </p>
                  </div>
                  <span className="text-xs font-medium text-amber-700 dark:text-amber-400 shrink-0">
                    {g.status}
                  </span>
                </div>
              ))}
              {activePemasangan.slice(0, 3).map((p) => (
                <div key={p.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">
                      Pemasangan · {p.pelanggan_nama}
                    </p>
                    <p className="text-xs text-slate-500 truncate">
                      Tanggal {p.tanggal} · {p.ditugaskan_ke_nama ? `Teknisi: ${p.ditugaskan_ke_nama}` : 'Belum ditugaskan'}
                    </p>
                  </div>
                  <span className="text-xs font-medium text-sky-700 dark:text-sky-400 shrink-0">
                    {p.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        <div className="space-y-6">
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <Megaphone className="w-4 h-4 text-sky-600" />
                Pengumuman Terbaru
              </h3>
              <button
                type="button"
                onClick={() => setActivePage('pengumuman')}
                className="text-xs text-sky-600 dark:text-sky-400 hover:underline"
              >
                Semua
              </button>
            </div>
            {latestPengumuman.length === 0 ? (
              <p className="text-xs text-slate-500">Belum ada pengumuman aktif.</p>
            ) : (
              <div className="space-y-3">
                {latestPengumuman.map((p) => (
                  <div key={p.id} className="pb-2.5 border-b border-slate-100 dark:border-slate-800 last:border-b-0 last:pb-0">
                    <p className="text-sm font-medium">{p.judul}</p>
                    <p className="text-xs text-slate-500 font-mono mt-0.5">
                      {formatWitaReadable(p.created_at)}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-semibold">Perhatian Operasional</h3>
            <div className="space-y-2.5 text-sm">
              <button
                type="button"
                onClick={() => setActivePage('inventaris_non_perangkat')}
                className="w-full flex items-center justify-between p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50"
              >
                <span className="flex items-center gap-2 text-xs font-medium">
                  <AlertTriangle className="w-4 h-4 text-amber-600" />
                  Stok Material Menipis
                </span>
                <span className="font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                  {stokMenipis.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setActivePage('usulan_perubahan')}
                className="w-full flex items-center justify-between p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50"
              >
                <span className="flex items-center gap-2 text-xs font-medium">
                  <GitPullRequest className="w-4 h-4 text-sky-600" />
                  Usulan Menunggu Keputusan
                </span>
                <span className="font-mono font-semibold tabular-nums text-sky-700 dark:text-sky-400">
                  {usulanMenunggu.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setActivePage('pemasangan')}
                className="w-full flex items-center justify-between p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50"
              >
                <span className="flex items-center gap-2 text-xs font-medium">
                  <ClipboardList className="w-4 h-4 text-slate-500" />
                  Pemasangan Belum Selesai
                </span>
                <span className="font-mono font-semibold tabular-nums">
                  {activePemasangan.length}
                </span>
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
