import {
  boolean,
  customType,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea';
  },
});

export interface MaterialDipakaiRow {
  barang_id: string;
  nama_barang: string;
  satuan: string;
  jumlah: number;
}

export const users = pgTable('users', {
  id: text('id').primaryKey(), // Firebase Auth UID
  nama: text('nama').notNull(),
  email: text('email').notNull(),
  pending_email: text('pending_email'),
  telepon: text('telepon'),
  role: text('role').notNull(), // 'admin' | 'teknisi'
  aktif: boolean('aktif').notNull().default(true),
  created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const pelanggan = pgTable('pelanggan', {
  id: text('id').primaryKey(),
  nama: text('nama').notNull(),
  nowa: text('nowa').notNull(),
  sn_perangkat: text('sn_perangkat'),
  koneksi: text('koneksi'),
  vlan: text('vlan'),
  teknisi_id: text('teknisi_id'),
  teknisi_nama: text('teknisi_nama'),
  odp_id: text('odp_id'),
  odp_nama: text('odp_nama'),
  port_odp: integer('port_odp'),
  link_maps: text('link_maps'),
  keterangan_lokasi: text('keterangan_lokasi'),
  foto_rumah: text('foto_rumah'),
  foto_rumah_path: text('foto_rumah_path'),
  diarsipkan: boolean('diarsipkan').notNull().default(false),
  diarsipkan_oleh: text('diarsipkan_oleh'),
  diarsipkan_pada: timestamp('diarsipkan_pada', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const odp_tiang = pgTable(
  'odp_tiang',
  {
    id: text('id').primaryKey(),
    kode_odp: text('kode_odp').notNull(),
    nama_odp: text('nama_odp').notNull(),
    kapasitas_port: integer('kapasitas_port').notNull().default(8),
    link_maps: text('link_maps'),
    lokasi: text('lokasi'),
    keterangan: text('keterangan'),
    diarsipkan: boolean('diarsipkan').notNull().default(false),
    diarsipkan_oleh: text('diarsipkan_oleh'),
    diarsipkan_pada: timestamp('diarsipkan_pada', { withTimezone: true }),
    created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_odp_kode').on(table.kode_odp)]
);

export const layanan_gangguan = pgTable(
  'layanan_gangguan',
  {
    id: text('id').primaryKey(),
    pelanggan_id: text('pelanggan_id').notNull(),
    pelanggan_nama: text('pelanggan_nama').notNull(),
    keluhan: text('keluhan').notNull(),
    status: text('status').notNull().default('Baru'), // 'Baru' | 'Diproses' | 'Selesai'
    ditugaskan_ke_id: text('ditugaskan_ke_id'),
    ditugaskan_ke_nama: text('ditugaskan_ke_nama'),
    teknisi_pendamping_id: text('teknisi_pendamping_id'),
    teknisi_pendamping_nama: text('teknisi_pendamping_nama'),
    diambil_pada: timestamp('diambil_pada', { withTimezone: true }),
    diarsipkan: boolean('diarsipkan').notNull().default(false),
    diarsipkan_oleh: text('diarsipkan_oleh'),
    diarsipkan_pada: timestamp('diarsipkan_pada', { withTimezone: true }),
    created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_gangguan_created_at').on(table.created_at)]
);

export const absen_hadir = pgTable(
  'absen_hadir',
  {
    id: text('id').primaryKey(), // ${teknisi_id}_${tanggal}_${sesi}
    teknisi_id: text('teknisi_id').notNull(),
    teknisi_nama: text('teknisi_nama').notNull(),
    tanggal: text('tanggal').notNull(), // YYYY-MM-DD WITA
    sesi: text('sesi').notNull(), // 'Pagi' | 'Siang'
    jam_masuk: text('jam_masuk').notNull(), // HH:MM WITA
    keterangan: text('keterangan').notNull(), // 'Hadir' | 'Izin' | 'Sakit'
    alasan: text('alasan'),
    metode: text('metode').notNull(), // 'QR' | 'Tugas' | 'Admin' | 'Mandiri'
    dicatat_oleh_id: text('dicatat_oleh_id').notNull(),
    dicatat_oleh_nama: text('dicatat_oleh_nama').notNull(),
    diarsipkan: boolean('diarsipkan').notNull().default(false),
    diarsipkan_oleh: text('diarsipkan_oleh'),
    diarsipkan_pada: timestamp('diarsipkan_pada', { withTimezone: true }),
    created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_absen_tanggal').on(table.tanggal)]
);

export const inventaris_perangkat = pgTable(
  'inventaris_perangkat',
  {
    id: text('id').primaryKey(),
    nama: text('nama').notNull(),
    tipe: text('tipe'),
    sn_serial: text('sn_serial'),
    sn_normalized: text('sn_normalized'),
    kondisi: text('kondisi').notNull().default('Baik'), // 'Baik' | 'Terpasang' | 'Rusak' | 'Nonaktif'
    lokasi_pemegang: text('lokasi_pemegang'),
    foto: text('foto'),
    foto_path: text('foto_path'),
    tanggal_beli: text('tanggal_beli'),
    garansi_sampai: text('garansi_sampai'),
    keterangan: text('keterangan'),
    diarsipkan: boolean('diarsipkan').notNull().default(false),
    diarsipkan_oleh: text('diarsipkan_oleh'),
    diarsipkan_pada: timestamp('diarsipkan_pada', { withTimezone: true }),
    created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('uniq_perangkat_sn_norm').on(table.sn_normalized)]
);

export const inventaris_non_perangkat = pgTable(
  'inventaris_non_perangkat',
  {
    id: text('id').primaryKey(),
    nama_barang: text('nama_barang').notNull(),
    nama_normalized: text('nama_normalized').notNull(),
    satuan: text('satuan').notNull(),
    stok: doublePrecision('stok').notNull().default(0),
    stok_minimum: doublePrecision('stok_minimum'),
    keterangan: text('keterangan'),
    diarsipkan: boolean('diarsipkan').notNull().default(false),
    diarsipkan_oleh: text('diarsipkan_oleh'),
    diarsipkan_pada: timestamp('diarsipkan_pada', { withTimezone: true }),
    created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('uniq_non_perangkat_nama_norm').on(table.nama_normalized)]
);

export const perbaikan = pgTable(
  'perbaikan',
  {
    id: text('id').primaryKey(),
    gangguan_id: text('gangguan_id'),
    pelanggan_id: text('pelanggan_id').notNull(),
    pelanggan_nama: text('pelanggan_nama').notNull(),
    tanggal: text('tanggal').notNull(),
    teknisi_id: text('teknisi_id').notNull(),
    teknisi_nama: text('teknisi_nama').notNull(),
    teknisi_pendamping_id: text('teknisi_pendamping_id'),
    teknisi_pendamping_nama: text('teknisi_pendamping_nama'),
    tindakan: text('tindakan').notNull(),
    status: text('status').notNull().default('Belum ditindak'),
    foto_sebelum: text('foto_sebelum'),
    foto_sebelum_path: text('foto_sebelum_path'),
    foto_sesudah: text('foto_sesudah'),
    foto_sesudah_path: text('foto_sesudah_path'),
    material: jsonb('material').$type<MaterialDipakaiRow[]>().notNull().default([]),
    material_tercatat: boolean('material_tercatat').notNull().default(false),
    perangkat_ids: jsonb('perangkat_ids').$type<string[]>().notNull().default([]),
    perangkat_names: jsonb('perangkat_names').$type<string[]>().notNull().default([]),
    diarsipkan: boolean('diarsipkan').notNull().default(false),
    diarsipkan_oleh: text('diarsipkan_oleh'),
    diarsipkan_pada: timestamp('diarsipkan_pada', { withTimezone: true }),
    created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_perbaikan_tanggal').on(table.tanggal),
    index('idx_perbaikan_gangguan_id').on(table.gangguan_id),
  ]
);

export const pemasangan = pgTable(
  'pemasangan',
  {
    id: text('id').primaryKey(),
    pelanggan_id: text('pelanggan_id').notNull(),
    pelanggan_nama: text('pelanggan_nama').notNull(),
    tanggal: text('tanggal').notNull(),
    status: text('status').notNull().default('Menunggu'),
    ditugaskan_ke_id: text('ditugaskan_ke_id'),
    ditugaskan_ke_nama: text('ditugaskan_ke_nama'),
    teknisi_pendamping_id: text('teknisi_pendamping_id'),
    teknisi_pendamping_nama: text('teknisi_pendamping_nama'),
    catatan: text('catatan'),
    material: jsonb('material').$type<MaterialDipakaiRow[]>().notNull().default([]),
    material_tercatat: boolean('material_tercatat').notNull().default(false),
    perangkat_ids: jsonb('perangkat_ids').$type<string[]>().notNull().default([]),
    perangkat_names: jsonb('perangkat_names').$type<string[]>().notNull().default([]),
    diarsipkan: boolean('diarsipkan').notNull().default(false),
    diarsipkan_oleh: text('diarsipkan_oleh'),
    diarsipkan_pada: timestamp('diarsipkan_pada', { withTimezone: true }),
    created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_pemasangan_tanggal').on(table.tanggal)]
);

export const mutasi_inventaris = pgTable(
  'mutasi_inventaris',
  {
    id: text('id').primaryKey(),
    barang_id: text('barang_id').notNull(),
    barang_nama: text('barang_nama').notNull(),
    barang_satuan: text('barang_satuan').notNull(),
    jenis: text('jenis').notNull(), // 'Pengadaan' | 'Pemakaian' | 'Penyesuaian'
    jumlah: doublePrecision('jumlah').notNull(),
    arah_penyesuaian: text('arah_penyesuaian'),
    stok_sebelum: doublePrecision('stok_sebelum').notNull(),
    stok_sesudah: doublePrecision('stok_sesudah').notNull(),
    tanggal: text('tanggal').notNull(),
    referensi_modul: text('referensi_modul'),
    referensi_id: text('referensi_id'),
    keterangan: text('keterangan'),
    dicatat_oleh_id: text('dicatat_oleh_id').notNull(),
    dicatat_oleh_nama: text('dicatat_oleh_nama').notNull(),
    diarsipkan: boolean('diarsipkan').notNull().default(false),
    diarsipkan_oleh: text('diarsipkan_oleh'),
    diarsipkan_pada: timestamp('diarsipkan_pada', { withTimezone: true }),
    created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_mutasi_barang_id').on(table.barang_id),
    index('idx_mutasi_tanggal').on(table.tanggal),
  ]
);

export const komentar_tugas = pgTable(
  'komentar_tugas',
  {
    id: text('id').primaryKey(),
    modul_referensi: text('modul_referensi').notNull(), // 'layanan_gangguan' | 'perbaikan' | 'pemasangan'
    referensi_id: text('referensi_id').notNull(),
    isi: text('isi').notNull(),
    foto: text('foto'),
    foto_path: text('foto_path'),
    pengirim_id: text('pengirim_id').notNull(),
    pengirim_nama: text('pengirim_nama').notNull(),
    teknisi_terkait_ids: jsonb('teknisi_terkait_ids').$type<string[]>().notNull().default([]),
    created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_komentar_ref').on(table.modul_referensi, table.referensi_id)]
);

export const pesan_langsung = pgTable(
  'pesan_langsung',
  {
    id: text('id').primaryKey(),
    percakapan_id: text('percakapan_id').notNull(),
    partisipan_ids: jsonb('partisipan_ids').$type<string[]>().notNull().default([]),
    pengirim_id: text('pengirim_id').notNull(),
    pengirim_nama: text('pengirim_nama').notNull(),
    penerima_id: text('penerima_id').notNull(),
    penerima_nama: text('penerima_nama').notNull(),
    isi: text('isi').notNull(),
    foto: text('foto'),
    foto_path: text('foto_path'),
    dibaca_pada: timestamp('dibaca_pada', { withTimezone: true }),
    created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_pesan_percakapan').on(table.percakapan_id),
    index('idx_pesan_created').on(table.created_at),
  ]
);

export const pengumuman = pgTable(
  'pengumuman',
  {
    id: text('id').primaryKey(),
    judul: text('judul').notNull(),
    isi: text('isi').notNull(),
    foto: text('foto'),
    foto_path: text('foto_path'),
    pembuat_id: text('pembuat_id').notNull(),
    pembuat_nama: text('pembuat_nama').notNull(),
    diarsipkan: boolean('diarsipkan').notNull().default(false),
    diarsipkan_oleh: text('diarsipkan_oleh'),
    diarsipkan_pada: timestamp('diarsipkan_pada', { withTimezone: true }),
    created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_pengumuman_created').on(table.created_at)]
);

export const usulan_perubahan = pgTable(
  'usulan_perubahan',
  {
    id: text('id').primaryKey(),
    modul: text('modul').notNull(),
    record_id: text('record_id').notNull(),
    record_label: text('record_label').notNull(),
    nilai_lama: jsonb('nilai_lama').$type<Record<string, unknown>>().notNull().default({}),
    nilai_usulan: jsonb('nilai_usulan').$type<Record<string, unknown>>().notNull().default({}),
    nilai_disetujui: jsonb('nilai_disetujui').$type<Record<string, unknown> | null>(),
    status: text('status').notNull().default('Menunggu'), // 'Menunggu' | 'Disetujui' | 'Ditolak' | 'Ditarik'
    pemohon_id: text('pemohon_id').notNull(),
    pemohon_nama: text('pemohon_nama').notNull(),
    peninjau_id: text('peninjau_id'),
    peninjau_nama: text('peninjau_nama'),
    alasan_tolak: text('alasan_tolak'),
    created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    diputuskan_pada: timestamp('diputuskan_pada', { withTimezone: true }),
  },
  (table) => [index('idx_usulan_modul_record').on(table.modul, table.record_id)]
);

export const usulan_aktif_lock = pgTable('usulan_aktif_lock', {
  lock_key: text('lock_key').primaryKey(), // ${modul}__${record_id}
  proposal_id: text('proposal_id').notNull(),
  modul: text('modul').notNull(),
  record_id: text('record_id').notNull(),
  pemohon_id: text('pemohon_id').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const riwayat = pgTable(
  'riwayat',
  {
    id: text('id').primaryKey(),
    waktu: timestamp('waktu', { withTimezone: true }).defaultNow().notNull(),
    aktor_id: text('aktor_id').notNull(),
    aktor_nama: text('aktor_nama').notNull(),
    aksi: text('aksi').notNull(),
    modul: text('modul').notNull(),
    record_id: text('record_id').notNull(),
    nilai_lama: jsonb('nilai_lama').$type<Record<string, unknown> | null>(),
    nilai_baru: jsonb('nilai_baru').$type<Record<string, unknown> | null>(),
    catatan: text('catatan'),
  },
  (table) => [index('idx_riwayat_waktu').on(table.waktu)]
);

export const tugas_lembur = pgTable(
  'tugas_lembur',
  {
    id: text('id').primaryKey(),
    teknisi_id: text('teknisi_id').notNull(),
    teknisi_nama: text('teknisi_nama').notNull(),
    tanggal: text('tanggal').notNull(),
    jam_mulai: text('jam_mulai').notNull(),
    jam_selesai: text('jam_selesai').notNull(),
    durasi_jam: doublePrecision('durasi_jam').notNull(),
    keterangan: text('keterangan').notNull(),
    status: text('status').notNull().default('Menunggu'), // 'Menunggu' | 'Disetujui' | 'Ditolak'
    disetujui_oleh_id: text('disetujui_oleh_id'),
    diarsipkan: boolean('diarsipkan').notNull().default(false),
    diarsipkan_oleh: text('diarsipkan_oleh'),
    diarsipkan_pada: timestamp('diarsipkan_pada', { withTimezone: true }),
    created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_lembur_tanggal').on(table.tanggal)]
);

export const pengaturan = pgTable('pengaturan', {
  kunci: text('kunci').primaryKey(),
  nilai: text('nilai').notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  updated_by: text('updated_by'),
});

export const pengaturan_rahasia = pgTable('pengaturan_rahasia', {
  kunci: text('kunci').primaryKey(), // 'qr' | 'sheets'
  data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
  updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  updated_by: text('updated_by'),
});

export const laporan_developer = pgTable(
  'laporan_developer',
  {
    id: text('id').primaryKey(),
    kategori: text('kategori').notNull(), // 'Bug / Error' | 'Saran Fitur' | 'Kendala Akun' | 'Lainnya'
    subjek: text('subjek').notNull(),
    pesan: text('pesan').notNull(),
    halaman_terkait: text('halaman_terkait'),
    lampiran_url: text('lampiran_url'),
    lampiran_path: text('lampiran_path'),
    pengirim_id: text('pengirim_id').notNull(),
    pengirim_nama: text('pengirim_nama').notNull(),
    pengirim_email: text('pengirim_email').notNull(),
    pengirim_role: text('pengirim_role').notNull(),
    status: text('status').notNull().default('Baru'), // 'Baru' | 'Diproses' | 'Selesai'
    catatan_developer: text('catatan_developer'),
    email_terkirim: boolean('email_terkirim').notNull().default(false),
    created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_laporan_developer_pengirim').on(table.pengirim_id),
    index('idx_laporan_developer_created').on(table.created_at),
  ]
);

export const media_files = pgTable(
  'media_files',
  {
    id: text('id').primaryKey(),
    folder: text('folder').notNull(),
    record_id: text('record_id').notNull(),
    mime_type: text('mime_type').notNull(),
    size_bytes: integer('size_bytes').notNull(),
    access_token: text('access_token').notNull(),
    drive_file_id: text('drive_file_id'),
    data: bytea('data').notNull(),
    uploaded_by: text('uploaded_by').notNull(),
    created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_media_files_folder_record').on(table.folder, table.record_id)]
);

export const push_subscriptions = pgTable(
  'push_subscriptions',
  {
    id: text('id').primaryKey(),
    user_id: text('user_id').notNull(),
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    user_agent: text('user_agent'),
    created_at: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updated_at: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_push_subscriptions_endpoint').on(table.endpoint),
    index('idx_push_subscriptions_user_id').on(table.user_id),
  ]
);

