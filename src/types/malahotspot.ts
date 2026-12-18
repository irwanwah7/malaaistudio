export type Timestamp = string | Date | number | null;

export type UserRole = 'admin' | 'teknisi';
export type StatusGangguan = 'Baru' | 'Diproses' | 'Selesai';
export type StatusPerbaikan = 'Belum ditindak' | 'Diproses' | 'Selesai';
export type StatusPemasangan = 'Menunggu' | 'Dikerjakan' | 'Selesai';
export type KondisiPerangkat = 'Baik' | 'Terpasang' | 'Rusak' | 'Nonaktif';
export type KeteranganAbsen = 'Hadir' | 'Izin' | 'Sakit';
export type MetodeAbsen = 'QR' | 'Tugas' | 'Admin' | 'Mandiri';
export type SesiAbsen = 'Pagi' | 'Siang';
export type JenisMutasi = 'Pengadaan' | 'Pemakaian' | 'Penyesuaian';
export type ArahPenyesuaian = 'Tambah' | 'Kurang';
export type StatusUsulan = 'Menunggu' | 'Disetujui' | 'Ditolak' | 'Ditarik';
export type ModulUsulan = 'pelanggan' | 'inventaris_perangkat' | 'inventaris_non_perangkat' | 'users';
export type ModulKomentar = 'layanan_gangguan' | 'perbaikan' | 'pemasangan';

export type PageId =
  | 'dashboard'
  | 'rekap_bulanan'
  | 'tugas_saya'
  | 'tugas_lembur'
  | 'qr_absen'
  | 'pengumuman'
  | 'pesan'
  | 'profil_saya'
  | 'pelanggan'
  | 'odp'
  | 'peta_pelanggan'
  | 'layanan_gangguan'
  | 'absen_hadir'
  | 'perbaikan'
  | 'inventaris_perangkat'
  | 'inventaris_non_perangkat'
  | 'pemasangan'
  | 'mutasi_inventaris'
  | 'usulan_perubahan'
  | 'riwayat'
  | 'pengaturan'
  | 'pengguna'
  | 'laporkan_developer';

export interface UserProfile {
  id: string;
  nama: string;
  email: string;
  pending_email?: string | null;
  telepon?: string | null;
  role: UserRole;
  aktif: boolean;
  created_at?: Timestamp | null;
  updated_at?: Timestamp | null;
}

export interface UserPublic {
  id: string;
  nama: string;
  role: UserRole;
  aktif: boolean;
  updated_at?: Timestamp | null;
}

export interface Pelanggan {
  id: string;
  nama: string;
  nowa: string;
  sn_perangkat?: string | null;
  koneksi?: string | null;
  vlan?: string | null;
  teknisi_id?: string | null;
  teknisi_nama?: string | null;
  odp_id?: string | null;
  odp_nama?: string | null;
  port_odp?: number | null;
  link_maps?: string | null;
  keterangan_lokasi?: string | null;
  foto_rumah?: string | null;
  foto_rumah_path?: string | null;
  diarsipkan: boolean;
  diarsipkan_oleh?: string | null;
  diarsipkan_pada?: Timestamp | null;
  created_at?: Timestamp | null;
  updated_at?: Timestamp | null;
}

export interface OdpTiang {
  id: string;
  kode_odp: string;
  nama_odp: string;
  kapasitas_port: number;
  link_maps?: string | null;
  lokasi?: string | null;
  keterangan?: string | null;
  diarsipkan: boolean;
  diarsipkan_oleh?: string | null;
  diarsipkan_pada?: Timestamp | null;
  created_at?: Timestamp | null;
  updated_at?: Timestamp | null;
}

export interface LayananGangguan {
  id: string;
  pelanggan_id: string;
  pelanggan_nama: string;
  keluhan: string;
  status: StatusGangguan;
  ditugaskan_ke_id?: string | null;
  ditugaskan_ke_nama?: string | null;
  teknisi_pendamping_id?: string | null;
  teknisi_pendamping_nama?: string | null;
  diambil_pada?: Timestamp | null;
  diarsipkan: boolean;
  diarsipkan_oleh?: string | null;
  diarsipkan_pada?: Timestamp | null;
  created_at?: Timestamp | null;
  updated_at?: Timestamp | null;
}

export interface AbsenHadir {
  id: string;
  teknisi_id: string;
  teknisi_nama: string;
  tanggal: string; // YYYY-MM-DD WITA
  sesi: SesiAbsen;
  jam_masuk: string; // HH:MM WITA
  keterangan: KeteranganAbsen;
  alasan?: string | null;
  metode: MetodeAbsen;
  dicatat_oleh_id: string;
  dicatat_oleh_nama: string;
  diarsipkan: boolean;
  diarsipkan_oleh?: string | null;
  diarsipkan_pada?: Timestamp | null;
  created_at?: Timestamp | null;
  updated_at?: Timestamp | null;
}

export interface MaterialDipakai {
  barang_id: string;
  nama_barang: string;
  satuan: string;
  jumlah: number;
}

export interface Perbaikan {
  id: string;
  gangguan_id?: string | null;
  pelanggan_id: string;
  pelanggan_nama: string;
  tanggal: string;
  teknisi_id: string;
  teknisi_nama: string;
  teknisi_pendamping_id?: string | null;
  teknisi_pendamping_nama?: string | null;
  tindakan: string;
  status: StatusPerbaikan;
  foto_sebelum?: string | null;
  foto_sebelum_path?: string | null;
  foto_sesudah?: string | null;
  foto_sesudah_path?: string | null;
  material: MaterialDipakai[];
  material_tercatat: boolean;
  perangkat_ids: string[];
  perangkat_names: string[];
  diarsipkan: boolean;
  diarsipkan_oleh?: string | null;
  diarsipkan_pada?: Timestamp | null;
  created_at?: Timestamp | null;
  updated_at?: Timestamp | null;
}

export interface InventarisPerangkat {
  id: string;
  nama: string;
  tipe?: string | null;
  sn_serial?: string | null;
  sn_normalized?: string | null;
  kondisi: KondisiPerangkat;
  lokasi_pemegang?: string | null;
  foto?: string | null;
  foto_path?: string | null;
  tanggal_beli?: string | null;
  garansi_sampai?: string | null;
  keterangan?: string | null;
  diarsipkan: boolean;
  diarsipkan_oleh?: string | null;
  diarsipkan_pada?: Timestamp | null;
  created_at?: Timestamp | null;
  updated_at?: Timestamp | null;
}

export interface InventarisNonPerangkat {
  id: string;
  nama_barang: string;
  nama_normalized: string;
  satuan: string;
  stok: number;
  stok_minimum?: number | null;
  keterangan?: string | null;
  diarsipkan: boolean;
  diarsipkan_oleh?: string | null;
  diarsipkan_pada?: Timestamp | null;
  created_at?: Timestamp | null;
  updated_at?: Timestamp | null;
}

export interface Pemasangan {
  id: string;
  pelanggan_id: string;
  pelanggan_nama: string;
  tanggal: string;
  status: StatusPemasangan;
  ditugaskan_ke_id?: string | null;
  ditugaskan_ke_nama?: string | null;
  teknisi_pendamping_id?: string | null;
  teknisi_pendamping_nama?: string | null;
  catatan?: string | null;
  material: MaterialDipakai[];
  material_tercatat: boolean;
  perangkat_ids: string[];
  perangkat_names: string[];
  diarsipkan: boolean;
  diarsipkan_oleh?: string | null;
  diarsipkan_pada?: Timestamp | null;
  created_at?: Timestamp | null;
  updated_at?: Timestamp | null;
}

export interface MutasiInventaris {
  id: string;
  barang_id: string;
  barang_nama: string;
  barang_satuan: string;
  jenis: JenisMutasi;
  jumlah: number;
  arah_penyesuaian?: ArahPenyesuaian | null;
  stok_sebelum: number;
  stok_sesudah: number;
  tanggal: string;
  referensi_modul?: 'Perbaikan' | 'Pemasangan' | '-' | null;
  referensi_id?: string | null;
  keterangan?: string | null;
  dicatat_oleh_id: string;
  dicatat_oleh_nama: string;
  diarsipkan: boolean;
  diarsipkan_oleh?: string | null;
  diarsipkan_pada?: Timestamp | null;
  created_at?: Timestamp | null;
  updated_at?: Timestamp | null;
}

export interface KomentarTugas {
  id: string;
  modul_referensi: ModulKomentar;
  referensi_id: string;
  isi: string;
  foto?: string | null;
  foto_path?: string | null;
  pengirim_id: string;
  pengirim_nama: string;
  teknisi_terkait_ids: string[];
  created_at?: Timestamp | null;
  updated_at?: Timestamp | null;
}

export interface PesanLangsung {
  id: string;
  percakapan_id: string;
  partisipan_ids: string[];
  pengirim_id: string;
  pengirim_nama: string;
  penerima_id: string;
  penerima_nama: string;
  isi: string;
  foto?: string | null;
  foto_path?: string | null;
  dibaca_pada?: Timestamp | null;
  created_at?: Timestamp | null;
  updated_at?: Timestamp | null;
}

export interface Pengumuman {
  id: string;
  judul: string;
  isi: string;
  foto?: string | null;
  foto_path?: string | null;
  pembuat_id: string;
  pembuat_nama: string;
  diarsipkan: boolean;
  diarsipkan_oleh?: string | null;
  diarsipkan_pada?: Timestamp | null;
  created_at?: Timestamp | null;
  updated_at?: Timestamp | null;
}

export interface UsulanPerubahan {
  id: string;
  modul: ModulUsulan;
  record_id: string;
  record_label: string;
  nilai_lama: Record<string, unknown>;
  nilai_usulan: Record<string, unknown>;
  nilai_disetujui?: Record<string, unknown> | null;
  status: StatusUsulan;
  pemohon_id: string;
  pemohon_nama: string;
  peninjau_id?: string | null;
  peninjau_nama?: string | null;
  alasan_tolak?: string | null;
  created_at?: Timestamp | null;
  updated_at?: Timestamp | null;
  diputuskan_pada?: Timestamp | null;
}

export interface RiwayatItem {
  id: string;
  waktu?: Timestamp | null;
  aktor_id: string;
  aktor_nama: string;
  aksi:
    | 'tambah'
    | 'ubah'
    | 'arsip'
    | 'pulihkan'
    | 'setujui'
    | 'tolak'
    | 'tarik'
    | 'mutasi'
    | 'hapus'
    | 'ambil_tugas'
    | 'absen';
  modul: string;
  record_id: string;
  nilai_lama?: Record<string, unknown> | null;
  nilai_baru?: Record<string, unknown> | null;
  catatan?: string | null;
}

export interface TugasLembur {
  id: string;
  teknisi_id: string;
  teknisi_nama: string;
  tanggal: string;
  jam_mulai: string;
  jam_selesai: string;
  durasi_jam: number;
  keterangan: string;
  status: 'Menunggu' | 'Disetujui' | 'Ditolak';
  disetujui_oleh_id?: string | null;
  diarsipkan: boolean;
  diarsipkan_oleh?: string | null;
  diarsipkan_pada?: Timestamp | null;
  created_at?: Timestamp | null;
  updated_at?: Timestamp | null;
}

export interface AppSettingsMap {
  interval_qr: number;
  jam_tutup_absen: string;
  jam_batas_siang: string;
  interval_sinkron_sheets: number;
  app_nama: string;
  app_logo_url: string;
  sheets_last_sync?: {
    status: 'success' | 'skipped' | 'error';
    at: string;
    lastRunAtMs?: number;
    mode?: 'auto' | 'manual';
    message?: string;
    totalRows?: number;
  } | null;
  riwayat_auto_cleanup_enabled: boolean;
  riwayat_retention_days: number;
  riwayat_cleanup_interval_hours: number;
  riwayat_last_cleanup?: {
    status: 'success' | 'error';
    at: string;
    lastRunAtMs?: number;
    deletedCount: number;
    retentionDays: number;
    mode?: 'auto' | 'manual';
    message?: string;
  } | null;
}

export interface InAppNotification {
  id: string;
  title: string;
  body: string;
  targetPage: PageId;
  createdAtMs: number;
  read: boolean;
  senderId?: string;
}

export type KategoriLaporanDeveloper = 'Bug / Error' | 'Saran Fitur' | 'Kendala Akun' | 'Lainnya';
export type StatusLaporanDeveloper = 'Baru' | 'Diproses' | 'Selesai';

export interface LaporanDeveloper {
  id: string;
  kategori: KategoriLaporanDeveloper;
  subjek: string;
  pesan: string;
  halaman_terkait?: string | null;
  lampiran_url?: string | null;
  lampiran_path?: string | null;
  pengirim_id: string;
  pengirim_nama: string;
  pengirim_email: string;
  pengirim_role: UserRole;
  status: StatusLaporanDeveloper;
  catatan_developer?: string | null;
  email_terkirim: boolean;
  created_at?: Timestamp | null;
  updated_at?: Timestamp | null;
}
