import { apiFetch } from './firebaseClient';
import { formatWitaDate, formatWitaDateTime, getDaysInMonth } from '../utils/wita';
import type {
  AbsenHadir,
  InventarisNonPerangkat,
  InventarisPerangkat,
  LayananGangguan,
  MutasiInventaris,
  Pelanggan,
  Pemasangan,
  Perbaikan,
  TugasLembur,
  UserPublic,
} from '../types/malahotspot';

export interface SheetsModuleExport {
  koleksi: string;
  nama: string;
  headers: string[];
  rows: (string | number)[][];
}

export interface SheetsCachedCollections {
  pelanggan: Pelanggan[];
  gangguan: LayananGangguan[];
  absen: AbsenHadir[];
  perbaikan: Perbaikan[];
  perangkat: InventarisPerangkat[];
  nonPerangkat: InventarisNonPerangkat[];
  pemasangan: Pemasangan[];
  mutasi: MutasiInventaris[];
  lembur: TugasLembur[];
  usersPublic: UserPublic[];
}

export function buildSheetsExportPayload(
  cached: SheetsCachedCollections
): SheetsModuleExport[] {
  const pelanggan = cached.pelanggan.filter((x) => !x.diarsipkan);
  const gangguan = cached.gangguan.filter((x) => !x.diarsipkan);
  const absen = cached.absen.filter((x) => !x.diarsipkan);
  const perbaikan = cached.perbaikan.filter((x) => !x.diarsipkan);
  const perangkat = cached.perangkat.filter((x) => !x.diarsipkan);
  const nonPerangkat = cached.nonPerangkat.filter((x) => !x.diarsipkan);
  const pemasangan = cached.pemasangan.filter((x) => !x.diarsipkan);
  const mutasi = cached.mutasi.filter((x) => !x.diarsipkan);
  const lembur = cached.lembur.filter((x) => !x.diarsipkan);
  const users = cached.usersPublic;

  const modules: SheetsModuleExport[] = [];

  if (pelanggan.length > 0) {
    modules.push({
      koleksi: 'pelanggan',
      nama: 'pelanggan',
      headers: [
        'Nama',
        'No/WA',
        'SN Perangkat',
        'Koneksi',
        'VLAN',
        'Teknisi',
        'Link Maps',
        'Keterangan Lokasi',
        'Dibuat (WITA)',
        'id',
      ],
      rows: pelanggan.map((p) => [
        p.nama,
        p.nowa,
        p.sn_perangkat || '',
        p.koneksi || '',
        p.vlan || '',
        p.teknisi_nama || '',
        p.link_maps || '',
        p.keterangan_lokasi || '',
        formatWitaDateTime(p.created_at),
        p.id,
      ]),
    });
  }

  if (gangguan.length > 0) {
    modules.push({
      koleksi: 'layanan_gangguan',
      nama: 'layanan_gangguan',
      headers: [
        'Pelanggan',
        'Keluhan',
        'Status',
        'Ditugaskan Ke',
        'Teknisi Pendamping',
        'Dibuat (WITA)',
        'id',
      ],
      rows: gangguan.map((g) => [
        g.pelanggan_nama,
        g.keluhan,
        g.status,
        g.ditugaskan_ke_nama || '',
        g.teknisi_pendamping_nama || '',
        formatWitaDateTime(g.created_at),
        g.id,
      ]),
    });
  }

  if (absen.length > 0) {
    modules.push({
      koleksi: 'absen_hadir',
      nama: 'absen_hadir',
      headers: [
        'Teknisi',
        'Tanggal',
        'Sesi',
        'Jam Masuk (WITA)',
        'Keterangan',
        'Alasan',
        'Metode',
        'Dicatat Oleh',
        'id',
      ],
      rows: absen.map((a) => [
        a.teknisi_nama,
        a.tanggal,
        a.sesi,
        a.jam_masuk,
        a.keterangan,
        a.alasan || '',
        a.metode,
        a.dicatat_oleh_nama,
        a.id,
      ]),
    });
  }

  if (perbaikan.length > 0) {
    modules.push({
      koleksi: 'perbaikan',
      nama: 'perbaikan',
      headers: [
        'Tanggal',
        'Pelanggan',
        'Teknisi',
        'Partner',
        'Tindakan',
        'Status',
        'Material',
        'Perangkat',
        'id',
      ],
      rows: perbaikan.map((r) => [
        r.tanggal,
        r.pelanggan_nama,
        r.teknisi_nama,
        r.teknisi_pendamping_nama || '',
        r.tindakan,
        r.status,
        r.material.map((m) => `${m.nama_barang} (${m.jumlah} ${m.satuan})`).join(', '),
        r.perangkat_names.join(', '),
        r.id,
      ]),
    });
  }

  if (perangkat.length > 0) {
    modules.push({
      koleksi: 'inventaris_perangkat',
      nama: 'inventaris_perangkat',
      headers: ['Nama', 'Tipe', 'SN/Serial', 'Kondisi', 'Lokasi/Pemegang', 'Keterangan', 'id'],
      rows: perangkat.map((d) => [
        d.nama,
        d.tipe || '',
        d.sn_serial || '',
        d.kondisi,
        d.lokasi_pemegang || '',
        d.keterangan || '',
        d.id,
      ]),
    });
  }

  if (nonPerangkat.length > 0) {
    modules.push({
      koleksi: 'inventaris_non_perangkat',
      nama: 'inventaris_non_perangkat',
      headers: ['Nama Barang', 'Satuan', 'Stok', 'Stok Minimum', 'Keterangan', 'id'],
      rows: nonPerangkat.map((b) => [
        b.nama_barang,
        b.satuan,
        b.stok,
        b.stok_minimum ?? 0,
        b.keterangan || '',
        b.id,
      ]),
    });
  }

  if (pemasangan.length > 0) {
    modules.push({
      koleksi: 'pemasangan',
      nama: 'pemasangan',
      headers: [
        'Tanggal',
        'Pelanggan',
        'Status',
        'Ditugaskan Ke',
        'Partner',
        'Material',
        'Perangkat',
        'Catatan',
        'id',
      ],
      rows: pemasangan.map((p) => [
        p.tanggal,
        p.pelanggan_nama,
        p.status,
        p.ditugaskan_ke_nama || '',
        p.teknisi_pendamping_nama || '',
        p.material.map((m) => `${m.nama_barang} (${m.jumlah} ${m.satuan})`).join(', '),
        p.perangkat_names.join(', '),
        p.catatan || '',
        p.id,
      ]),
    });
  }

  if (mutasi.length > 0) {
    modules.push({
      koleksi: 'mutasi_inventaris',
      nama: 'mutasi_inventaris',
      headers: [
        'Tanggal',
        'Barang',
        'Jenis',
        'Arah',
        'Jumlah',
        'Stok Sebelum',
        'Stok Sesudah',
        'Referensi',
        'Keterangan',
        'Dicatat Oleh',
        'id',
      ],
      rows: mutasi.map((m) => [
        m.tanggal,
        m.barang_nama,
        m.jenis,
        m.arah_penyesuaian || '',
        m.jumlah,
        m.stok_sebelum,
        m.stok_sesudah,
        m.referensi_modul && m.referensi_modul !== '-'
          ? `${m.referensi_modul} (${m.referensi_id || '-'})`
          : '-',
        m.keterangan || '',
        m.dicatat_oleh_nama,
        m.id,
      ]),
    });
  }

  const monthSet = new Set<string>();
  pelanggan.forEach((p) => {
    const d = formatWitaDate(p.created_at);
    if (d !== '-') monthSet.add(d.slice(0, 7));
  });
  gangguan.forEach((g) => {
    const d = formatWitaDate(g.created_at);
    if (d !== '-') monthSet.add(d.slice(0, 7));
  });
  absen.forEach((a) => monthSet.add(a.tanggal.slice(0, 7)));
  perbaikan.forEach((r) => monthSet.add(r.tanggal.slice(0, 7)));
  pemasangan.forEach((p) => monthSet.add(p.tanggal.slice(0, 7)));
  mutasi.forEach((m) => monthSet.add(m.tanggal.slice(0, 7)));
  lembur.forEach((l) => monthSet.add(l.tanggal.slice(0, 7)));

  const sortedMonths = Array.from(monthSet).sort();
  for (const yyyyMm of sortedMonths) {
    const gMonth = gangguan.filter((g) => formatWitaDate(g.created_at).startsWith(yyyyMm));
    const pMonth = pemasangan.filter((p) => p.tanggal.startsWith(yyyyMm));
    const rMonth = perbaikan.filter((r) => r.tanggal.startsWith(yyyyMm));
    const aMonth = absen.filter((a) => a.tanggal.startsWith(yyyyMm));
    const mMonth = mutasi.filter((m) => m.tanggal.startsWith(yyyyMm));
    const cMonth = pelanggan.filter((c) => formatWitaDate(c.created_at).startsWith(yyyyMm));
    const lMonth = lembur.filter((l) => l.tanggal.startsWith(yyyyMm));

    const stokKritis = nonPerangkat.filter(
      (b) => b.stok_minimum !== null && b.stok_minimum !== undefined && b.stok <= b.stok_minimum
    ).length;

    modules.push({
      koleksi: `rekap_${yyyyMm}`,
      nama: `Rekap ${yyyyMm}`,
      headers: ['Indikator', 'Nilai', 'Keterangan', 'id'],
      rows: [
        ['Periode Rekap (WITA)', yyyyMm, 'Ringkasan bulanan operasional', `periode_${yyyyMm}`],
        [
          'Pelanggan Baru',
          cMonth.length,
          'Pelanggan aktif terdaftar pada bulan ini',
          `pelanggan_baru_${yyyyMm}`,
        ],
        [
          'Gangguan Masuk / Selesai',
          `${gMonth.length} / ${gMonth.filter((x) => x.status === 'Selesai').length}`,
          'Total laporan & selesai',
          `gangguan_${yyyyMm}`,
        ],
        [
          'Perbaikan Masuk / Selesai',
          `${rMonth.length} / ${rMonth.filter((x) => x.status === 'Selesai').length}`,
          'Total perbaikan & selesai',
          `perbaikan_${yyyyMm}`,
        ],
        [
          'Pemasangan Masuk / Selesai',
          `${pMonth.length} / ${pMonth.filter((x) => x.status === 'Selesai').length}`,
          'Total pemasangan & selesai',
          `pemasangan_${yyyyMm}`,
        ],
        [
          'Total Absen Hadir / Izin / Sakit',
          `${aMonth.filter((x) => x.keterangan === 'Hadir').length} / ${aMonth.filter((x) => x.keterangan === 'Izin').length} / ${aMonth.filter((x) => x.keterangan === 'Sakit').length}`,
          'Rekap absensi teknisi',
          `absen_${yyyyMm}`,
        ],
        [
          'Total Jam Lembur Disetujui',
          lMonth.filter((l) => l.status === 'Disetujui').reduce((s, l) => s + l.durasi_jam, 0),
          'Akumulasi jam lembur',
          `lembur_${yyyyMm}`,
        ],
        ['Total Mutasi Stok', mMonth.length, 'Pengadaan, Pemakaian, Penyesuaian', `mutasi_${yyyyMm}`],
        [
          'Perangkat Baik / Terpasang / Rusak',
          `${perangkat.filter((d) => d.kondisi === 'Baik').length} / ${perangkat.filter((d) => d.kondisi === 'Terpasang').length} / ${perangkat.filter((d) => d.kondisi === 'Rusak').length}`,
          'Snapshot kondisi aset perangkat',
          `perangkat_${yyyyMm}`,
        ],
        [
          'Barang Stok Kritis / Aman',
          `${stokKritis} / ${nonPerangkat.length - stokKritis}`,
          'Perbandingan terhadap stok_minimum',
          `stok_${yyyyMm}`,
        ],
      ],
    });

    const days = getDaysInMonth(yyyyMm);
    const teknisiList = users.filter(
      (u) => u.role === 'teknisi' || aMonth.some((a) => a.teknisi_id === u.id)
    );
    if (teknisiList.length > 0 && days.length > 0) {
      const matrixHeaders = [
        'Teknisi',
        ...days.map((d) => d.slice(8, 10)),
        'Hadir',
        'Izin',
        'Sakit',
        'id',
      ];
      const matrixRows = teknisiList.map((u) => {
        const userAbsen = aMonth.filter((a) => a.teknisi_id === u.id);
        const dayCells = days.map((dayStr) => {
          const onDay = userAbsen.filter((a) => a.tanggal === dayStr);
          if (onDay.length === 0) return '-';
          return onDay.map((o) => `${o.sesi[0]}:${o.keterangan[0]}`).join('|');
        });
        return [
          u.nama,
          ...dayCells,
          userAbsen.filter((a) => a.keterangan === 'Hadir').length,
          userAbsen.filter((a) => a.keterangan === 'Izin').length,
          userAbsen.filter((a) => a.keterangan === 'Sakit').length,
          `${yyyyMm}_${u.id}`,
        ];
      });
      modules.push({
        koleksi: `rekap_absen_${yyyyMm}`,
        nama: `Rekap Absen ${yyyyMm}`,
        headers: matrixHeaders,
        rows: matrixRows,
      });
    }
  }

  return modules;
}

export async function jalankanSinkronSheetsManual(params: {
  webhook_url?: string;
  webhook_token?: string;
  testOnly?: boolean;
  actorUid: string;
  cachedData: SheetsCachedCollections;
}): Promise<{ status: 'success' | 'skipped' | 'error'; message: string; totalRows?: number }> {
  const modules = params.testOnly ? [] : buildSheetsExportPayload(params.cachedData);

  const data = await apiFetch<{
    status?: 'success' | 'skipped';
    message?: string;
    totalRows?: number;
  }>('/api/sheets/sync', {
    method: 'POST',
    timeoutMs: 75_000,
    body: JSON.stringify({
      webhook_url: params.webhook_url || '',
      webhook_token: params.webhook_token || '',
      testOnly: Boolean(params.testOnly),
      modules,
    }),
  });

  const finalStatus = data.status === 'skipped' ? 'skipped' : 'success';
  const finalMsg =
    data.message ||
    (params.testOnly
      ? 'Koneksi webhook Google Sheets berhasil terverifikasi.'
      : `Berhasil menyinkronkan ${data.totalRows ?? 0} baris ke ${modules.length} tab sheet.`);

  return { status: finalStatus, message: finalMsg, totalRows: data.totalRows };
}
