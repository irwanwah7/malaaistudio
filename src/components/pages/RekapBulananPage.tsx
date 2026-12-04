import React, { useMemo, useState } from 'react';
import { Printer } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { formatWitaDate, getCurrentMonthWita, getDaysInMonth } from '../../utils/wita';

export function RekapBulananPage() {
  const {
    profile,
    usersPublic,
    pelanggan,
    gangguan,
    absen,
    perbaikan,
    perangkat,
    nonPerangkat,
    pemasangan,
    mutasi,
    lembur,
    settings,
  } = useApp();

  const [bulan, setBulan] = useState(getCurrentMonthWita());
  const days = useMemo(() => getDaysInMonth(bulan), [bulan]);

  const data = useMemo(() => {
    const activePelanggan = pelanggan.filter((p) => !p.diarsipkan);
    const activeGangguan = gangguan.filter((g) => !g.diarsipkan);
    const activePerbaikan = perbaikan.filter((r) => !r.diarsipkan);
    const activePemasangan = pemasangan.filter((p) => !p.diarsipkan);
    const activeAbsen = absen.filter((a) => !a.diarsipkan);
    const activeMutasi = mutasi.filter((m) => !m.diarsipkan);
    const activePerangkat = perangkat.filter((d) => !d.diarsipkan);
    const activeNonPerangkat = nonPerangkat.filter((b) => !b.diarsipkan);
    const activeLembur = lembur.filter((l) => !l.diarsipkan);

    const pelBaru = activePelanggan.filter((p) => formatWitaDate(p.created_at).startsWith(bulan));
    const gMonth = activeGangguan.filter((g) => formatWitaDate(g.created_at).startsWith(bulan));
    const pMonth = activePemasangan.filter((p) => p.tanggal.startsWith(bulan));
    const rMonth = activePerbaikan.filter((r) => r.tanggal.startsWith(bulan));
    const aMonth = activeAbsen.filter((a) => a.tanggal.startsWith(bulan));
    const mMonth = activeMutasi.filter((m) => m.tanggal.startsWith(bulan));
    const dMonth = activePerangkat.filter((d) => formatWitaDate(d.created_at).startsWith(bulan));
    const lMonth = activeLembur.filter((l) => l.tanggal.startsWith(bulan) && l.status === 'Disetujui');

    const staffList = usersPublic
      .filter((u) => u.role === 'teknisi' || aMonth.some((a) => a.teknisi_id === u.id))
      .sort((a, b) => a.nama.localeCompare(b.nama, 'id'));

    const perTeknisi = staffList.map((u) => {
      const ua = aMonth.filter((a) => a.teknisi_id === u.id);
      const pag = ua.filter((a) => a.sesi === 'Pagi').length;
      const sia = ua.filter((a) => a.sesi === 'Siang').length;
      const had = ua.filter((a) => a.keterangan === 'Hadir').length;
      const iz = ua.filter((a) => a.keterangan === 'Izin').length;
      const sak = ua.filter((a) => a.keterangan === 'Sakit').length;

      const gUser = gMonth.filter((g) => g.ditugaskan_ke_id === u.id || g.teknisi_pendamping_id === u.id);
      const pUser = pMonth.filter((p) => p.ditugaskan_ke_id === u.id || p.teknisi_pendamping_id === u.id);
      const rUser = rMonth.filter((r) => r.teknisi_id === u.id || r.teknisi_pendamping_id === u.id);
      const lemburJam = lMonth
        .filter((l) => l.teknisi_id === u.id)
        .reduce((sum, x) => sum + x.durasi_jam, 0);

      const gridCells = days.map((dayStr) => {
        const rows = ua.filter((a) => a.tanggal === dayStr);
        if (rows.length === 0) return '-';
        return rows.map((o) => `${o.sesi[0]}:${o.keterangan[0]}`).join('/');
      });

      return {
        user: u,
        pagi: pag,
        siang: sia,
        hadir: had,
        izin: iz,
        sakit: sak,
        gangguanTotal: gUser.length,
        gangguanSelesai: gUser.filter((x) => x.status === 'Selesai').length,
        pemasanganTotal: pUser.length,
        pemasanganSelesai: pUser.filter((x) => x.status === 'Selesai').length,
        perbaikanTotal: rUser.length,
        perbaikanSelesai: rUser.filter((x) => x.status === 'Selesai').length,
        lemburJam: Math.round(lemburJam * 100) / 100,
        gridCells,
      };
    });

    const stokKritis = activeNonPerangkat.filter(
      (b) => b.stok_minimum !== null && b.stok_minimum !== undefined && b.stok <= b.stok_minimum
    );

    const kondisiCount = {
      Baik: activePerangkat.filter((d) => d.kondisi === 'Baik').length,
      Terpasang: activePerangkat.filter((d) => d.kondisi === 'Terpasang').length,
      Rusak: activePerangkat.filter((d) => d.kondisi === 'Rusak').length,
      Nonaktif: activePerangkat.filter((d) => d.kondisi === 'Nonaktif').length,
    };

    const mutasiCount = {
      Pengadaan: mMonth.filter((m) => m.jenis === 'Pengadaan').length,
      Pemakaian: mMonth.filter((m) => m.jenis === 'Pemakaian').length,
      Penyesuaian: mMonth.filter((m) => m.jenis === 'Penyesuaian').length,
    };

    return {
      pelBaru,
      gMonth,
      pMonth,
      rMonth,
      mMonth,
      dMonth,
      lMonth,
      perTeknisi,
      stokKritis,
      stokAmanCount: activeNonPerangkat.length - stokKritis.length,
      kondisiCount,
      mutasiCount,
    };
  }, [
    bulan,
    days,
    usersPublic,
    pelanggan,
    gangguan,
    absen,
    perbaikan,
    perangkat,
    nonPerangkat,
    pemasangan,
    mutasi,
    lembur,
  ]);

  if (!profile || profile.role !== 'admin') {
    return <p className="text-sm text-rose-600">Halaman Rekap Bulanan khusus Administrator.</p>;
  }

  return (
    <div className="space-y-6">
      {/* Header Kontrol (disembunyikan saat print) */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex items-center gap-3">
          <label className="text-sm font-medium text-slate-700 dark:text-slate-300">
            Periode Bulan (WITA):
          </label>
          <input
            type="month"
            value={bulan}
            onChange={(e) => setBulan(e.target.value)}
            className="px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          />
        </div>

        <button
          type="button"
          onClick={() => window.print()}
          className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-sky-600 text-white text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap"
        >
          <Printer className="w-4 h-4" />
          Cetak / Simpan PDF (A4 Lanskap)
        </button>
      </div>

      {/* Judul Cetak */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="border-b border-slate-200 dark:border-slate-800 pb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold tracking-tight">
              Laporan Rekap Operasional · {settings.app_nama || 'Malahotspot'}
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Periode WITA: <span className="font-mono font-semibold">{bulan}</span> · Dicetak oleh:{' '}
              {profile.nama}
            </p>
          </div>
          <div className="text-xs text-slate-500">
            Seluruh data aktif pada bulan terpilih (tanpa batas 50 baris)
          </div>
        </div>

        {/* Ringkasan Angka Operasional */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
          <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
            <p className="text-xs text-slate-500">Pelanggan Baru</p>
            <p className="text-2xl font-bold font-mono tabular-nums mt-1">{data.pelBaru.length}</p>
          </div>
          <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
            <p className="text-xs text-slate-500">Gangguan (Selesai)</p>
            <p className="text-2xl font-bold font-mono tabular-nums mt-1">
              {data.gMonth.length}{' '}
              <span className="text-sm font-normal text-emerald-600">
                ({data.gMonth.filter((x) => x.status === 'Selesai').length})
              </span>
            </p>
          </div>
          <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
            <p className="text-xs text-slate-500">Perbaikan (Selesai)</p>
            <p className="text-2xl font-bold font-mono tabular-nums mt-1">
              {data.rMonth.length}{' '}
              <span className="text-sm font-normal text-emerald-600">
                ({data.rMonth.filter((x) => x.status === 'Selesai').length})
              </span>
            </p>
          </div>
          <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
            <p className="text-xs text-slate-500">Pemasangan (Selesai)</p>
            <p className="text-2xl font-bold font-mono tabular-nums mt-1">
              {data.pMonth.length}{' '}
              <span className="text-sm font-normal text-emerald-600">
                ({data.pMonth.filter((x) => x.status === 'Selesai').length})
              </span>
            </p>
          </div>
          <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
            <p className="text-xs text-slate-500">Mutasi Stok</p>
            <p className="text-2xl font-bold font-mono tabular-nums mt-1">{data.mMonth.length}</p>
            <p className="text-[11px] text-slate-500">
              +{data.mutasiCount.Pengadaan} · -{data.mutasiCount.Pemakaian} · ±
              {data.mutasiCount.Penyesuaian}
            </p>
          </div>
          <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
            <p className="text-xs text-slate-500">Perangkat Baru</p>
            <p className="text-2xl font-bold font-mono tabular-nums mt-1">{data.dMonth.length}</p>
          </div>
        </div>

        {/* Ringkasan Kinerja & Absensi per Teknisi */}
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">Rekap Kehadiran, Tugas & Lembur per Teknisi</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs border border-slate-200 dark:border-slate-800">
              <thead className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400">
                <tr>
                  <th className="text-left px-3 py-2 border-b border-slate-200 dark:border-slate-800">
                    Teknisi
                  </th>
                  <th className="text-right px-2 py-2 border-b border-slate-200 dark:border-slate-800">
                    Pagi
                  </th>
                  <th className="text-right px-2 py-2 border-b border-slate-200 dark:border-slate-800">
                    Siang
                  </th>
                  <th className="text-right px-2 py-2 border-b border-slate-200 dark:border-slate-800">
                    Hadir
                  </th>
                  <th className="text-right px-2 py-2 border-b border-slate-200 dark:border-slate-800">
                    Izin
                  </th>
                  <th className="text-right px-2 py-2 border-b border-slate-200 dark:border-slate-800">
                    Sakit
                  </th>
                  <th className="text-right px-2 py-2 border-b border-slate-200 dark:border-slate-800">
                    Gangguan (Sls)
                  </th>
                  <th className="text-right px-2 py-2 border-b border-slate-200 dark:border-slate-800">
                    Perbaikan (Sls)
                  </th>
                  <th className="text-right px-2 py-2 border-b border-slate-200 dark:border-slate-800">
                    Pasang (Sls)
                  </th>
                  <th className="text-right px-3 py-2 border-b border-slate-200 dark:border-slate-800">
                    Lembur (Jam)
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.perTeknisi.map((row) => (
                  <tr key={row.user.id}>
                    <td className="px-3 py-2 font-medium">{row.user.nama}</td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums">{row.pagi}</td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums">{row.siang}</td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                      {row.hadir}
                    </td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums">{row.izin}</td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums">{row.sakit}</td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums">
                      {row.gangguanTotal} ({row.gangguanSelesai})
                    </td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums">
                      {row.perbaikanTotal} ({row.perbaikanSelesai})
                    </td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums">
                      {row.pemasanganTotal} ({row.pemasanganSelesai})
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{row.lemburJam}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Matriks Harian Absen 01..31 */}
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">
            Matriks Absen Harian ({bulan}) · Keterangan: P=Pagi, S=Siang · H=Hadir, I=Izin, S=Sakit
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-[10px] border border-slate-200 dark:border-slate-800">
              <thead className="bg-slate-50 dark:bg-slate-950">
                <tr>
                  <th className="text-left px-2 py-1.5 border-b border-r border-slate-200 dark:border-slate-800 min-w-[110px]">
                    Teknisi
                  </th>
                  {days.map((d) => (
                    <th
                      key={d}
                      className="text-center px-1 py-1.5 border-b border-slate-200 dark:border-slate-800 font-mono"
                    >
                      {d.slice(8, 10)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.perTeknisi.map((row) => (
                  <tr key={row.user.id}>
                    <td className="px-2 py-1.5 font-medium border-r border-slate-200 dark:border-slate-800 truncate">
                      {row.user.nama}
                    </td>
                    {row.gridCells.map((cell, idx) => (
                      <td
                        key={idx}
                        className={`px-1 py-1.5 text-center font-mono ${
                          cell === '-' ? 'text-slate-300 dark:text-slate-700' : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Inventaris Snapshot */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">Ringkasan Kondisi Perangkat (Aset)</h3>
            <div className="grid grid-cols-4 gap-2 text-xs">
              {Object.entries(data.kondisiCount).map(([kondisi, total]) => (
                <div key={kondisi} className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500">{kondisi}</div>
                  <div className="text-lg font-bold font-mono tabular-nums">{total}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-semibold">
              Stok Non-Perangkat (Kritis: {data.stokKritis.length} · Aman: {data.stokAmanCount})
            </h3>
            {data.stokKritis.length === 0 ? (
              <p className="text-xs text-emerald-700 dark:text-emerald-400">
                Seluruh barang non-perangkat berada di atas batas minimum.
              </p>
            ) : (
              <div className="text-xs space-y-1">
                {data.stokKritis.map((b) => (
                  <div key={b.id} className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                    <span>{b.nama_barang}</span>
                    <span className="font-mono text-rose-600 font-semibold">
                      {b.stok} / min {b.stok_minimum} {b.satuan}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
