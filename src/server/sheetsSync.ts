import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  absen_hadir,
  inventaris_non_perangkat,
  inventaris_perangkat,
  layanan_gangguan,
  mutasi_inventaris,
  odp_tiang,
  pelanggan,
  pemasangan,
  pengaturan,
  perbaikan,
  tugas_lembur,
  users,
} from '../db/schema.ts';
import {
  DomainError,
  getSecretFromDb,
  getWitaParts,
  validateExternalHttpsUrl,
} from './helpers.ts';

export interface ServerSheetsModuleExport {
  koleksi: string;
  nama: string;
  headers: string[];
  rows: (string | number)[][];
}

function formatDateWitaServer(value: Date | string | number | null | undefined): string {
  if (!value) return '-';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return getWitaParts(d).tanggalWita;
}

function formatDateTimeWitaServer(value: Date | string | number | null | undefined): string {
  if (!value) return '-';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  const parts = getWitaParts(d);
  return `${parts.tanggalWita} ${parts.jamWita}`;
}

function getDaysInMonthServer(yyyyMm: string): string[] {
  const [yStr, mStr] = yyyyMm.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  if (!year || !month) return [];
  const totalDays = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const result: string[] = [];
  for (let day = 1; day <= totalDays; day++) {
    result.push(`${yyyyMm}-${String(day).padStart(2, '0')}`);
  }
  return result;
}

export async function buildServerSheetsModules(): Promise<ServerSheetsModuleExport[]> {
  const [
    pelangganRows,
    odpRows,
    gangguanRows,
    absenRows,
    perbaikanRows,
    perangkatRows,
    nonPerangkatRows,
    pemasanganRows,
    mutasiRows,
    lemburRows,
    usersRows,
  ] = await Promise.all([
    db.select().from(pelanggan).where(eq(pelanggan.diarsipkan, false)),
    db.select().from(odp_tiang).where(eq(odp_tiang.diarsipkan, false)),
    db.select().from(layanan_gangguan).where(eq(layanan_gangguan.diarsipkan, false)),
    db.select().from(absen_hadir).where(eq(absen_hadir.diarsipkan, false)),
    db.select().from(perbaikan).where(eq(perbaikan.diarsipkan, false)),
    db.select().from(inventaris_perangkat).where(eq(inventaris_perangkat.diarsipkan, false)),
    db.select().from(inventaris_non_perangkat).where(eq(inventaris_non_perangkat.diarsipkan, false)),
    db.select().from(pemasangan).where(eq(pemasangan.diarsipkan, false)),
    db.select().from(mutasi_inventaris).where(eq(mutasi_inventaris.diarsipkan, false)),
    db.select().from(tugas_lembur).where(eq(tugas_lembur.diarsipkan, false)),
    db
      .select({
        id: users.id,
        nama: users.nama,
        role: users.role,
        aktif: users.aktif,
      })
      .from(users),
  ]);

  const modules: ServerSheetsModuleExport[] = [];

  if (pelangganRows.length > 0) {
    modules.push({
      koleksi: 'pelanggan',
      nama: 'pelanggan',
      headers: [
        'Nama',
        'No/WA',
        'SN Perangkat',
        'Koneksi',
        'VLAN',
        'ODP / Tiang',
        'Port ODP',
        'Teknisi',
        'Link Maps',
        'Keterangan Lokasi',
        'Dibuat (WITA)',
        'id',
      ],
      rows: pelangganRows.map((p) => [
        p.nama,
        p.nowa,
        p.sn_perangkat || '',
        p.koneksi || '',
        p.vlan || '',
        p.odp_nama || '',
        p.port_odp ?? '',
        p.teknisi_nama || '',
        p.link_maps || '',
        p.keterangan_lokasi || '',
        formatDateTimeWitaServer(p.created_at),
        p.id,
      ]),
    });
  }

  if (odpRows.length > 0) {
    const usedPortByOdp = new Map<string, number>();
    for (const c of pelangganRows) {
      if (c.odp_id) {
        usedPortByOdp.set(c.odp_id, (usedPortByOdp.get(c.odp_id) || 0) + 1);
      }
    }
    modules.push({
      koleksi: 'odp_tiang',
      nama: 'odp_tiang',
      headers: [
        'Kode ODP',
        'Nama ODP',
        'Port Terpakai',
        'Kapasitas Port',
        'Lokasi / Area',
        'Link Maps',
        'Keterangan',
        'id',
      ],
      rows: odpRows.map((o) => [
        o.kode_odp,
        o.nama_odp,
        usedPortByOdp.get(o.id) || 0,
        o.kapasitas_port,
        o.lokasi || '',
        o.link_maps || '',
        o.keterangan || '',
        o.id,
      ]),
    });
  }

  if (gangguanRows.length > 0) {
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
      rows: gangguanRows.map((g) => [
        g.pelanggan_nama,
        g.keluhan,
        g.status,
        g.ditugaskan_ke_nama || '',
        g.teknisi_pendamping_nama || '',
        formatDateTimeWitaServer(g.created_at),
        g.id,
      ]),
    });
  }

  if (absenRows.length > 0) {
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
      rows: absenRows.map((a) => [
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

  if (perbaikanRows.length > 0) {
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
      rows: perbaikanRows.map((r) => [
        r.tanggal,
        r.pelanggan_nama,
        r.teknisi_nama,
        r.teknisi_pendamping_nama || '',
        r.tindakan,
        r.status,
        (r.material || []).map((m) => `${m.nama_barang} (${m.jumlah} ${m.satuan})`).join(', '),
        (r.perangkat_names || []).join(', '),
        r.id,
      ]),
    });
  }

  if (perangkatRows.length > 0) {
    modules.push({
      koleksi: 'inventaris_perangkat',
      nama: 'inventaris_perangkat',
      headers: [
        'Nama',
        'Tipe',
        'SN/Serial',
        'Kondisi',
        'Lokasi/Pemegang',
        'Tanggal Beli',
        'Garansi Sampai',
        'Keterangan',
        'id',
      ],
      rows: perangkatRows.map((d) => [
        d.nama,
        d.tipe || '',
        d.sn_serial || '',
        d.kondisi,
        d.lokasi_pemegang || '',
        d.tanggal_beli || '',
        d.garansi_sampai || '',
        d.keterangan || '',
        d.id,
      ]),
    });
  }

  if (nonPerangkatRows.length > 0) {
    modules.push({
      koleksi: 'inventaris_non_perangkat',
      nama: 'inventaris_non_perangkat',
      headers: ['Nama Barang', 'Satuan', 'Stok', 'Stok Minimum', 'Keterangan', 'id'],
      rows: nonPerangkatRows.map((b) => [
        b.nama_barang,
        b.satuan,
        b.stok,
        b.stok_minimum ?? 0,
        b.keterangan || '',
        b.id,
      ]),
    });
  }

  if (pemasanganRows.length > 0) {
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
      rows: pemasanganRows.map((p) => [
        p.tanggal,
        p.pelanggan_nama,
        p.status,
        p.ditugaskan_ke_nama || '',
        p.teknisi_pendamping_nama || '',
        (p.material || []).map((m) => `${m.nama_barang} (${m.jumlah} ${m.satuan})`).join(', '),
        (p.perangkat_names || []).join(', '),
        p.catatan || '',
        p.id,
      ]),
    });
  }

  if (mutasiRows.length > 0) {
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
      rows: mutasiRows.map((m) => [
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
  pelangganRows.forEach((p) => {
    const d = formatDateWitaServer(p.created_at);
    if (d !== '-') monthSet.add(d.slice(0, 7));
  });
  gangguanRows.forEach((g) => {
    const d = formatDateWitaServer(g.created_at);
    if (d !== '-') monthSet.add(d.slice(0, 7));
  });
  absenRows.forEach((a) => monthSet.add(a.tanggal.slice(0, 7)));
  perbaikanRows.forEach((r) => monthSet.add(r.tanggal.slice(0, 7)));
  pemasanganRows.forEach((p) => monthSet.add(p.tanggal.slice(0, 7)));
  mutasiRows.forEach((m) => monthSet.add(m.tanggal.slice(0, 7)));
  lemburRows.forEach((l) => monthSet.add(l.tanggal.slice(0, 7)));

  const sortedMonths = Array.from(monthSet).sort();
  for (const yyyyMm of sortedMonths) {
    const gMonth = gangguanRows.filter((g) => formatDateWitaServer(g.created_at).startsWith(yyyyMm));
    const pMonth = pemasanganRows.filter((p) => p.tanggal.startsWith(yyyyMm));
    const rMonth = perbaikanRows.filter((r) => r.tanggal.startsWith(yyyyMm));
    const aMonth = absenRows.filter((a) => a.tanggal.startsWith(yyyyMm));
    const mMonth = mutasiRows.filter((m) => m.tanggal.startsWith(yyyyMm));
    const cMonth = pelangganRows.filter((c) => formatDateWitaServer(c.created_at).startsWith(yyyyMm));
    const lMonth = lemburRows.filter((l) => l.tanggal.startsWith(yyyyMm));

    const stokKritis = nonPerangkatRows.filter(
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
          `${perangkatRows.filter((d) => d.kondisi === 'Baik').length} / ${perangkatRows.filter((d) => d.kondisi === 'Terpasang').length} / ${perangkatRows.filter((d) => d.kondisi === 'Rusak').length}`,
          'Snapshot kondisi aset perangkat',
          `perangkat_${yyyyMm}`,
        ],
        [
          'Barang Stok Kritis / Aman',
          `${stokKritis} / ${nonPerangkatRows.length - stokKritis}`,
          'Perbandingan terhadap stok_minimum',
          `stok_${yyyyMm}`,
        ],
      ],
    });

    const days = getDaysInMonthServer(yyyyMm);
    const teknisiList = usersRows.filter(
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

export async function saveSheetsSyncStatus(
  statusObj: {
    status: 'success' | 'skipped' | 'error';
    at: string;
    lastRunAtMs: number;
    mode: 'auto' | 'manual';
    message: string;
    totalRows?: number;
  },
  actorId: string
): Promise<void> {
  const now = new Date();
  await db
    .insert(pengaturan)
    .values({
      kunci: 'sheets_sync_status',
      nilai: JSON.stringify(statusObj),
      updated_at: now,
      updated_by: actorId,
    })
    .onConflictDoUpdate({
      target: pengaturan.kunci,
      set: {
        nilai: JSON.stringify(statusObj),
        updated_at: now,
        updated_by: actorId,
      },
    });
}

export async function executeSheetsSync(params: {
  webhookUrl?: string;
  webhookToken?: string;
  testOnly?: boolean;
  modules?: ServerSheetsModuleExport[];
  mode: 'auto' | 'manual';
  actorId: string;
}): Promise<{
  status: 'success' | 'skipped' | 'unconfigured';
  syncedModules: number;
  totalRows: number;
  wita: string;
  message: string;
  remote?: Record<string, unknown>;
}> {
  const savedSheets = await getSecretFromDb('sheets');
  const savedUrl = typeof savedSheets.webhook_url === 'string' ? savedSheets.webhook_url.trim() : '';
  const savedToken =
    typeof savedSheets.webhook_token === 'string' ? savedSheets.webhook_token.trim() : '';

  const envUrl = process.env.SHEETS_WEBHOOK_URL?.trim() || '';
  const envToken = process.env.SHEETS_WEBHOOK_TOKEN?.trim() || '';

  const targetUrl = (params.webhookUrl || '').trim() || savedUrl || envUrl;
  const targetToken = (params.webhookToken || '').trim() || savedToken || envToken;

  if (!targetUrl || !targetToken) {
    if (params.mode === 'auto') {
      return {
        status: 'unconfigured',
        syncedModules: 0,
        totalRows: 0,
        wita: getWitaParts().waktuLengkapWita,
        message: 'Webhook Google Sheets belum dikonfigurasi.',
      };
    }
    if (!targetUrl) {
      throw new DomainError(400, 'URL webhook Google Sheets belum dikonfigurasi.');
    }
    throw new DomainError(400, 'Token webhook Google Sheets belum dikonfigurasi.');
  }

  const parsedUrl = await validateExternalHttpsUrl(targetUrl);
  const isTestOnly = Boolean(params.testOnly);

  let modules: ServerSheetsModuleExport[] = [];
  if (!isTestOnly) {
    modules =
      Array.isArray(params.modules) && params.modules.length > 0
        ? params.modules
        : await buildServerSheetsModules();
  }

  const totalRows = modules.reduce((sum, mod) => {
    return sum + (Array.isArray(mod?.rows) ? mod.rows.length : 0);
  }, 0);

  const nowMs = Date.now();
  const witaStr = getWitaParts(new Date(nowMs)).waktuLengkapWita;

  if (!isTestOnly && totalRows === 0) {
    const msg = 'Tidak ada data aktif untuk disinkronkan. Sheet tidak diubah.';
    await saveSheetsSyncStatus(
      {
        status: 'skipped',
        at: witaStr,
        lastRunAtMs: nowMs,
        mode: params.mode,
        message: msg,
        totalRows: 0,
      },
      params.actorId
    );
    return {
      status: 'skipped',
      syncedModules: 0,
      totalRows: 0,
      wita: witaStr,
      message: msg,
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25_000);
  let response: Response;
  try {
    response = await fetch(parsedUrl.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${targetToken}`,
      },
      body: JSON.stringify({
        token: targetToken,
        retention: true,
        testOnly: isTestOnly,
        autoSync: params.mode === 'auto',
        modules,
      }),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timeout);
    const errText = err instanceof Error ? err.message : 'Koneksi gagal';
    await saveSheetsSyncStatus(
      {
        status: 'error',
        at: witaStr,
        lastRunAtMs: nowMs,
        mode: params.mode,
        message: `Gagal menghubungi webhook Google Sheets: ${errText}`,
      },
      params.actorId
    );
    throw new DomainError(502, `Gagal menghubungi webhook Google Sheets: ${errText}`);
  }
  clearTimeout(timeout);

  const text = await response.text();
  let parsedResp: Record<string, unknown> = {};
  try {
    parsedResp = JSON.parse(text);
  } catch {
    parsedResp = { raw: text.slice(0, 300) };
  }

  if (!response.ok || parsedResp?.ok === false) {
    const remoteErr =
      typeof parsedResp?.error === 'string' && parsedResp.error.trim()
        ? parsedResp.error.trim()
        : `HTTP ${response.status}`;
    const errMsg =
      remoteErr === 'Unauthorized'
        ? 'Apps Script menolak koneksi (Unauthorized). Pastikan Webhook Token sama persis dengan SYNC_TOKEN di Apps Script.'
        : `Apps Script mengembalikan error: ${remoteErr}`;
    await saveSheetsSyncStatus(
      {
        status: 'error',
        at: witaStr,
        lastRunAtMs: nowMs,
        mode: params.mode,
        message: errMsg,
      },
      params.actorId
    );
    const err = new DomainError(502, errMsg);
    (err as DomainError & { detail?: Record<string, unknown> }).detail = parsedResp;
    throw err;
  }

  const successMsg = isTestOnly
    ? `Uji koneksi ke Google Sheets berhasil pada ${witaStr} WITA.`
    : params.mode === 'auto'
      ? `Sinkronisasi otomatis selesai: ${totalRows} baris dikirim ke ${modules.length} tab sheet.`
      : `Sinkronisasi manual selesai: ${totalRows} baris dikirim ke ${modules.length} tab sheet.`;

  await saveSheetsSyncStatus(
    {
      status: 'success',
      at: witaStr,
      lastRunAtMs: nowMs,
      mode: params.mode,
      totalRows,
      message: successMsg,
    },
    params.actorId
  );

  return {
    status: 'success',
    syncedModules: modules.length,
    totalRows,
    wita: witaStr,
    message: successMsg,
    remote: parsedResp,
  };
}
