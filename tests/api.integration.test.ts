// @vitest-environment node
import express from 'express';
import request from 'supertest';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../src/db/schema.ts';
import type { InMemoryDrizzleDb } from './helpers/inMemoryDrizzleDb.ts';

const { tokenMap, mockDispatchWebPush } = vi.hoisted(() => ({
  tokenMap: new Map<string, { uid: string; email?: string; name?: string; email_verified?: boolean }>(),
  mockDispatchWebPush: vi.fn(),
}));

vi.mock('../src/db/index.ts', async () => {
  const { InMemoryDrizzleDb: MemDb } = await import('./helpers/inMemoryDrizzleDb.ts');
  return {
    db: new MemDb(),
    closePool: vi.fn(async () => {}),
  };
});

vi.mock('../src/lib/firebase-admin.ts', () => ({
  firebaseConfig: {
    projectId: 'malahotspot-test',
    apiKey: 'test-public-firebase-key',
  },
  adminAuth: {
    verifyIdToken: vi.fn(async (token: string) => {
      const decoded = tokenMap.get(token);
      if (!decoded) {
        throw new Error('auth/invalid-id-token');
      }
      return decoded;
    }),
  },
}));

vi.mock('../src/server/webPush.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/server/webPush.ts')>();
  return {
    ...actual,
    dispatchWebPushSafe: mockDispatchWebPush,
    sendWebPushToUsers: vi.fn(async () => ({ sent: 0, failed: 0, removed: 0 })),
  };
});

import { db } from '../src/db/index.ts';
const memDb = db as unknown as InMemoryDrizzleDb;

import { apiRouter } from '../src/server/routes.ts';
import {
  agregasiMaterial,
  calculateOvertimeHoursServer,
  validateExternalHttpsUrl,
} from '../src/server/helpers.ts';
import { HmacQrTokenService } from '../src/server/services/qrTokenService.ts';
import { loginRateLimiter } from '../src/server/services/loginRateLimiter.ts';

function createTestApp() {
  const app = express();
  app.use(express.json());
  app.use('/api', apiRouter);
  return app;
}

describe('Malahotspot API Integration, Security & Business Logic Tests', () => {
  const app = createTestApp();

  beforeAll(() => {
    process.env.QR_SECRET = 'test-qr-secret-key-minimum-16-chars';
  });

  beforeEach(() => {
    memDb.reset();
    tokenMap.clear();
    mockDispatchWebPush.mockClear();

    tokenMap.set('tok-admin', {
      uid: 'admin-1',
      email: 'admin@malahotspot.test',
      name: 'Admin Utama',
      email_verified: true,
    });
    tokenMap.set('tok-tek-1', {
      uid: 'tek-1',
      email: 'budi@malahotspot.test',
      name: 'Teknisi Budi',
      email_verified: true,
    });
    tokenMap.set('tok-tek-2', {
      uid: 'tek-2',
      email: 'andi@malahotspot.test',
      name: 'Teknisi Andi',
      email_verified: true,
    });
    tokenMap.set('tok-inactive', {
      uid: 'tek-inactive',
      email: 'nonaktif@malahotspot.test',
      name: 'Eks Teknisi',
      email_verified: true,
    });
    tokenMap.set('tok-orphan', {
      uid: 'uid-orphan',
      email: 'baru@malahotspot.test',
      name: 'User Tanpa Profil',
      email_verified: true,
    });

    memDb.seed(schema.users, [
      {
        id: 'admin-1',
        nama: 'Admin Utama',
        email: 'admin@malahotspot.test',
        pending_email: null,
        telepon: '08111111111',
        role: 'admin',
        aktif: true,
      },
      {
        id: 'tek-1',
        nama: 'Teknisi Budi',
        email: 'budi@malahotspot.test',
        pending_email: null,
        telepon: '08222222222',
        role: 'teknisi',
        aktif: true,
      },
      {
        id: 'tek-2',
        nama: 'Teknisi Andi',
        email: 'andi@malahotspot.test',
        pending_email: null,
        telepon: '08333333333',
        role: 'teknisi',
        aktif: true,
      },
      {
        id: 'tek-inactive',
        nama: 'Eks Teknisi',
        email: 'nonaktif@malahotspot.test',
        pending_email: null,
        telepon: null,
        role: 'teknisi',
        aktif: false,
      },
    ]);

    memDb.seed(schema.pengaturan, [
      { kunci: 'interval_qr', nilai: '30', updated_by: 'system' },
      { kunci: 'jam_tutup_absen', nilai: '23:59', updated_by: 'system' },
      { kunci: 'jam_batas_siang', nilai: '12:00', updated_by: 'system' },
    ]);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe('1 & 8. Autentikasi, Otorisasi, RBAC & Keamanan API', () => {
    it('menjawab health check dan koneksi DB dengan 200', async () => {
      const res = await request(app).get('/api/health?deep=1');
      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.db).toBe('connected');
    });

    it('menolak semua endpoint terproteksi tanpa token autentikasi (401)', async () => {
      const checks = await Promise.all([
        request(app).get('/api/bootstrap'),
        request(app).get('/api/users'),
        request(app).post('/api/pelanggan').send({ nama: 'A', nowa: '0812' }),
        request(app).post('/api/layanan-gangguan').send({ keluhan: 'LOS' }),
        request(app).post('/api/tugas-lembur').send({}),
      ]);

      for (const res of checks) {
        expect(res.status).toBe(401);
      }
    });

    it('menolak token tidak valid dengan 401', async () => {
      const res = await request(app)
        .get('/api/bootstrap')
        .set('Authorization', 'Bearer invalid-token-123');
      expect(res.status).toBe(401);
    });

    it('menolak akun tanpa profil staf (403 PROFILE_NOT_FOUND) dan akun nonaktif (403 ACCOUNT_INACTIVE)', async () => {
      const orphanRes = await request(app)
        .get('/api/bootstrap')
        .set('Authorization', 'Bearer tok-orphan');
      expect(orphanRes.status).toBe(403);
      expect(orphanRes.body.code).toBe('PROFILE_NOT_FOUND');

      const inactiveRes = await request(app)
        .get('/api/bootstrap')
        .set('Authorization', 'Bearer tok-inactive');
      expect(inactiveRes.status).toBe(403);
      expect(inactiveRes.body.code).toBe('ACCOUNT_INACTIVE');

      const meInactive = await request(app)
        .get('/api/auth/me')
        .set('Authorization', 'Bearer tok-inactive');
      expect(meInactive.status).toBe(200);
      expect(meInactive.body.profile).toBeNull();
      expect(meInactive.body.reason).toBe('ACCOUNT_INACTIVE');
    });

    it('menolak teknisi mengakses endpoint khusus admin (403)', async () => {
      const checks = await Promise.all([
        request(app).get('/api/users').set('Authorization', 'Bearer tok-tek-1'),
        request(app)
          .post('/api/users')
          .set('Authorization', 'Bearer tok-tek-1')
          .send({ nama: 'X', email: 'x@test.id', password: 'password123', role: 'admin' }),
        request(app)
          .patch('/api/pelanggan/p-1/archive')
          .set('Authorization', 'Bearer tok-tek-1')
          .send({ diarsipkan: true }),
        request(app).post('/api/qr/token').set('Authorization', 'Bearer tok-tek-1'),
        request(app)
          .patch('/api/tugas-lembur/l-1/decision')
          .set('Authorization', 'Bearer tok-tek-1')
          .send({ status: 'Disetujui' }),
      ]);

      for (const res of checks) {
        expect(res.status).toBe(403);
      }
    });

    it('membatasi brute-force login gagal melalui loginRateLimiter', () => {
      const key = '10.0.0.1|budi';
      loginRateLimiter.clear(key);
      for (let i = 0; i < 10; i += 1) {
        loginRateLimiter.assertAllowed(key);
        loginRateLimiter.recordFailure(key);
      }
      expect(() => loginRateLimiter.assertAllowed(key)).toThrowError(/Terlalu banyak percobaan/);
      loginRateLimiter.clear(key);
    });
  });

  describe('2 & 3. Bootstrap Dashboard & Manajemen Pengguna', () => {
    it('admin dapat melihat daftar pengguna, menambah teknisi/admin, mengedit, dan menonaktifkan pengguna', async () => {
      const listRes = await request(app).get('/api/users').set('Authorization', 'Bearer tok-admin');
      expect(listRes.status).toBe(200);
      expect(listRes.body.items).toHaveLength(4);

      const fetchMock = vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ localId: 'uid-baru-1', idToken: 'temp-id-tok' }),
      }));
      vi.stubGlobal('fetch', fetchMock);

      const addTekRes = await request(app)
        .post('/api/users')
        .set('Authorization', 'Bearer tok-admin')
        .send({
          nama: 'Teknisi Citra',
          email: 'citra@malahotspot.test',
          telepon: '08555555555',
          role: 'teknisi',
          password: 'password123',
        });
      expect(addTekRes.status).toBe(201);
      expect(addTekRes.body.id).toBe('uid-baru-1');

      const editRes = await request(app)
        .patch('/api/users/uid-baru-1')
        .set('Authorization', 'Bearer tok-admin')
        .send({
          nama: 'Admin Citra',
          telepon: '08555555559',
          role: 'admin',
          aktif: false,
        });
      expect(editRes.status).toBe(200);

      const usersRows = memDb.tableRows('users');
      const updated = usersRows.find((u) => u.id === 'uid-baru-1');
      expect(updated?.nama).toBe('Admin Citra');
      expect(updated?.role).toBe('admin');
      expect(updated?.aktif).toBe(false);

      const selfDeactivate = await request(app)
        .patch('/api/users/admin-1')
        .set('Authorization', 'Bearer tok-admin')
        .send({ nama: 'Admin Utama', role: 'admin', aktif: false });
      expect(selfDeactivate.status).toBe(400);
    });
  });

  describe('4. Data Pelanggan & Validasi Input', () => {
    it('menolak input kosong atau link maps non-HTTPS (400)', async () => {
      const emptyRes = await request(app)
        .post('/api/pelanggan')
        .set('Authorization', 'Bearer tok-admin')
        .send({ nama: '', nowa: '' });
      expect(emptyRes.status).toBe(400);

      const badUrlRes = await request(app)
        .post('/api/pelanggan')
        .set('Authorization', 'Bearer tok-admin')
        .send({ nama: 'Samsul', nowa: '08123456789', link_maps: 'http://maps.google.com/?q=1,2' });
      expect(badUrlRes.status).toBe(400);
    });

    it('menambah, mengedit, dan mengarsipkan pelanggan dengan sinkron perangkat & riwayat', async () => {
      const createRes = await request(app)
        .post('/api/pelanggan')
        .set('Authorization', 'Bearer tok-admin')
        .send({
          nama: 'Samsul Bahri',
          nowa: '081234567890',
          sn_perangkat: 'ZTEG12345678',
          router_nama: 'ONT ZTE F609',
          koneksi: 'PPPoE',
          vlan: '101',
          keterangan_lokasi: 'Dasan Agung',
        });
      expect(createRes.status).toBe(201);
      const custId = createRes.body.id as string;
      expect(memDb.tableRows('pelanggan')).toHaveLength(1);
      expect(memDb.tableRows('inventaris_perangkat')).toHaveLength(1);

      const editRes = await request(app)
        .patch(`/api/pelanggan/${custId}`)
        .set('Authorization', 'Bearer tok-admin')
        .send({
          nama: 'Samsul Bahri',
          nowa: '081234567899',
          sn_perangkat: 'ZTEG12345678',
          koneksi: 'PPPoE',
          vlan: '102',
          keterangan_lokasi: 'Dasan Agung Barat',
        });
      expect(editRes.status).toBe(200);
      expect(memDb.tableRows('pelanggan')[0].nowa).toBe('081234567899');

      const archiveRes = await request(app)
        .patch(`/api/pelanggan/${custId}/archive`)
        .set('Authorization', 'Bearer tok-admin')
        .send({ diarsipkan: true });
      expect(archiveRes.status).toBe(200);
      expect(memDb.tableRows('pelanggan')[0].diarsipkan).toBe(true);
      expect(memDb.tableRows('riwayat').length).toBeGreaterThanOrEqual(3);
    });
  });

  describe('5 & 6. Gangguan, Perbaikan, Stok Material & Mutasi Inventaris', () => {
    it('membuat pelanggan otomatis dari format keluhan, ambil tugas, perbaikan mengurangi stok & memicu peringatan stok minimum', async () => {
      memDb.seed(schema.inventaris_non_perangkat, [
        {
          id: 'brg-kabel',
          nama_barang: 'Kabel Dropcore 1 Core',
          nama_normalized: 'kabel dropcore 1 core',
          satuan: 'meter',
          stok: 120,
          stok_minimum: 50,
          diarsipkan: false,
        },
      ]);
      memDb.seed(schema.mutasi_inventaris, [
        {
          id: 'mut-awal',
          barang_id: 'brg-kabel',
          barang_nama: 'Kabel Dropcore 1 Core',
          barang_satuan: 'meter',
          jenis: 'Pengadaan',
          jumlah: 120,
          arah_penyesuaian: null,
          stok_sebelum: 0,
          stok_sesudah: 120,
          tanggal: '2020-01-01',
          referensi_modul: '-',
          referensi_id: null,
          keterangan: 'Stok awal uji',
          dicatat_oleh_id: 'admin-1',
          dicatat_oleh_nama: 'Admin Utama',
          diarsipkan: false,
          created_at: new Date('2020-01-01T00:00:00Z'),
          updated_at: new Date('2020-01-01T00:00:00Z'),
        },
      ]);

      const gRes = await request(app)
        .post('/api/layanan-gangguan')
        .set('Authorization', 'Bearer tok-admin')
        .send({
          pelanggan_id: '',
          keluhan: 'nama : samsul\nalamat : dasan agung\nnomer : 08199999999\nkeluhan : los merah',
        });
      expect(gRes.status).toBe(201);
      expect(gRes.body.createdCustomer?.nama).toBe('samsul');
      const gangguanId = gRes.body.id as string;

      const ambilRes = await request(app)
        .post(`/api/layanan-gangguan/${gangguanId}/ambil-tugas`)
        .set('Authorization', 'Bearer tok-tek-1');
      expect(ambilRes.status).toBe(200);
      const perbaikanId = ambilRes.body.perbaikanId as string;

      const gRow = memDb.tableRows('layanan_gangguan')[0];
      expect(gRow.status).toBe('Diproses');
      expect(gRow.ditugaskan_ke_id).toBe('tek-1');

      const finishPerbaikan = await request(app)
        .put(`/api/perbaikan/${perbaikanId}`)
        .set('Authorization', 'Bearer tok-tek-1')
        .send({
          gangguan_id: gangguanId,
          pelanggan_id: gRow.pelanggan_id,
          pelanggan_nama: gRow.pelanggan_nama,
          tanggal: '2026-12-18',
          teknisi_id: 'tek-1',
          teknisi_nama: 'Teknisi Budi',
          tindakan: 'Splicing ulang kabel putus',
          status: 'Selesai',
          material: [
            {
              barang_id: 'brg-kabel',
              nama_barang: 'Kabel Dropcore 1 Core',
              satuan: 'meter',
              jumlah: 80,
            },
          ],
          perangkat_ids: [],
          perangkat_names: [],
        });
      expect(finishPerbaikan.status).toBe(200);

      const brg = memDb.tableRows('inventaris_non_perangkat')[0];
      expect(brg.stok).toBe(40); // 120 - 80 = 40 <= stok_minimum (50)
      const mutasi = memDb.tableRows('mutasi_inventaris');
      expect(mutasi).toHaveLength(2);
      const pemakaianMut = mutasi.find((m) => m.jenis === 'Pemakaian');
      expect(pemakaianMut).toBeDefined();
      expect(pemakaianMut?.stok_sebelum).toBe(120);
      expect(pemakaianMut?.stok_sesudah).toBe(40);
    });

    it('agregasiMaterial menggabungkan item duplikat dan mengabaikan jumlah <= 0', () => {
      const aggregated = agregasiMaterial([
        { barang_id: 'b1', nama_barang: 'Konektor SC', satuan: 'pcs', jumlah: 2 },
        { barang_id: 'b1', nama_barang: 'Konektor SC', satuan: 'pcs', jumlah: 3 },
        { barang_id: 'b2', nama_barang: 'Klem', satuan: 'pcs', jumlah: 0 },
      ]);
      expect(aggregated).toEqual([
        { barang_id: 'b1', nama_barang: 'Konektor SC', satuan: 'pcs', jumlah: 5 },
      ]);
    });
  });

  describe('Lembur Otomatis > 17:30 WITA saat Teknisi Selesai Tugas', () => {
    beforeEach(() => {
      memDb.seed(schema.pelanggan, [
        {
          id: 'cust-1',
          nama: 'Pak Herman',
          nowa: '0811223344',
          diarsipkan: false,
        },
        {
          id: 'cust-2',
          nama: 'Ibu Ani',
          nowa: '0811223355',
          diarsipkan: false,
        },
      ]);
      memDb.seed(schema.layanan_gangguan, [
        {
          id: 'g-siang',
          pelanggan_id: 'cust-1',
          pelanggan_nama: 'Pak Herman',
          keluhan: 'Modem red',
          status: 'Diproses',
          ditugaskan_ke_id: 'tek-1',
          ditugaskan_ke_nama: 'Teknisi Budi',
          teknisi_pendamping_id: null,
          teknisi_pendamping_nama: null,
          diarsipkan: false,
        },
        {
          id: 'g-sore',
          pelanggan_id: 'cust-1',
          pelanggan_nama: 'Pak Herman',
          keluhan: 'Putus FO tiang 3',
          status: 'Diproses',
          ditugaskan_ke_id: 'tek-1',
          ditugaskan_ke_nama: 'Teknisi Budi',
          teknisi_pendamping_id: null,
          teknisi_pendamping_nama: null,
          diarsipkan: false,
        },
      ]);
      memDb.seed(schema.pemasangan, [
        {
          id: 'psb-malam',
          pelanggan_id: 'cust-2',
          pelanggan_nama: 'Ibu Ani',
          tanggal: '2026-12-18',
          status: 'Dikerjakan',
          ditugaskan_ke_id: 'tek-1',
          ditugaskan_ke_nama: 'Teknisi Budi',
          teknisi_pendamping_id: null,
          teknisi_pendamping_nama: null,
          material: [],
          material_tercatat: false,
          perangkat_ids: [],
          perangkat_names: [],
          diarsipkan: false,
        },
      ]);
    });

    it('TIDAK mencatat lembur jika tugas selesai tepat 17:30 WITA atau sebelumnya', async () => {
      vi.useFakeTimers();
      // 09:30 UTC = 17:30 WITA (UTC+8)
      vi.setSystemTime(new Date('2026-12-18T09:30:00Z'));

      const res = await request(app)
        .patch('/api/layanan-gangguan/g-siang')
        .set('Authorization', 'Bearer tok-tek-1')
        .send({ keluhan: 'Modem red', status: 'Selesai' });

      expect(res.status).toBe(200);
      expect(res.body.autoLembur).toBeNull();
      expect(memDb.tableRows('tugas_lembur')).toHaveLength(0);
    });

    it('OTOMATIS mencatat ke tugas_lembur jika selesai di atas 17:30 WITA, idempoten, dan tidak menumpuk jam antar tugas', async () => {
      vi.useFakeTimers();
      // 10:15 UTC = 18:15 WITA
      vi.setSystemTime(new Date('2026-12-18T10:15:00Z'));

      const res1 = await request(app)
        .patch('/api/layanan-gangguan/g-sore')
        .set('Authorization', 'Bearer tok-tek-1')
        .send({ keluhan: 'Putus FO tiang 3', status: 'Selesai' });

      expect(res1.status).toBe(200);
      expect(res1.body.autoLembur).toMatchObject({
        created: true,
        tanggal: '2026-12-18',
        jam_mulai: '17:30',
        jam_selesai: '18:15',
        durasi_jam: 0.75,
      });

      let lemburRows = memDb.tableRows('tugas_lembur');
      expect(lemburRows).toHaveLength(1);
      expect(lemburRows[0].status).toBe('Menunggu');
      expect(lemburRows[0].teknisi_id).toBe('tek-1');
      expect(String(lemburRows[0].keterangan)).toContain('Pak Herman');
      expect(mockDispatchWebPush).toHaveBeenCalled();

      // Idempoten: simpan ulang tiket perbaikan yang terhubung ke g-sore tidak boleh menduplikasi lembur
      const resDup = await request(app)
        .post('/api/perbaikan')
        .set('Authorization', 'Bearer tok-tek-1')
        .send({
          gangguan_id: 'g-sore',
          pelanggan_id: 'cust-1',
          pelanggan_nama: 'Pak Herman',
          tanggal: '2026-12-18',
          teknisi_id: 'tek-1',
          teknisi_nama: 'Teknisi Budi',
          tindakan: 'Selesai splicing',
          status: 'Selesai',
          material: [],
          perangkat_ids: [],
          perangkat_names: [],
        });
      expect(resDup.status).toBe(201);
      expect(resDup.body.autoLembur).toBeNull();
      expect(memDb.tableRows('tugas_lembur')).toHaveLength(1);

      // Tugas kedua (pemasangan) selesai pukul 19:00 WITA (11:00 UTC) -> mulai dari 18:15 hingga 19:00 (0.75 jam)
      vi.setSystemTime(new Date('2026-12-18T11:00:00Z'));
      const res2 = await request(app)
        .put('/api/pemasangan/psb-malam')
        .set('Authorization', 'Bearer tok-tek-1')
        .send({
          pelanggan_id: 'cust-2',
          pelanggan_nama: 'Ibu Ani',
          tanggal: '2026-12-18',
          status: 'Selesai',
          material: [],
          perangkat_ids: [],
          perangkat_names: [],
        });
      expect(res2.status).toBe(200);
      expect(res2.body.autoLembur).toMatchObject({
        created: true,
        jam_mulai: '18:15',
        jam_selesai: '19:00',
        durasi_jam: 0.75,
      });

      lemburRows = memDb.tableRows('tugas_lembur');
      expect(lemburRows).toHaveLength(2);
    });
  });

  describe('7. QR HMAC-SHA256, Absensi, Komunikasi, Usulan & Keamanan SSRF', () => {
    it('QR HMAC-SHA256 mencegah pemalsuan, kadaluarsa, dan penggunaan ganda (replay)', async () => {
      const qrRes = await request(app).post('/api/qr/token').set('Authorization', 'Bearer tok-admin');
      expect(qrRes.status).toBe(200);
      const { token, jti } = qrRes.body as { token: string; jti: string };

      const statusBefore = await request(app)
        .get(`/api/qr/status/${jti}`)
        .set('Authorization', 'Bearer tok-admin');
      expect(statusBefore.body.active).toBe(true);

      const tampered = `${token.slice(0, -2)}xx`;
      const badScan = await request(app)
        .post('/api/absen/qr')
        .set('Authorization', 'Bearer tok-tek-1')
        .send({ token: tampered });
      expect(badScan.status).toBe(400);

      const okScan = await request(app)
        .post('/api/absen/qr')
        .set('Authorization', 'Bearer tok-tek-1')
        .send({ token });
      expect(okScan.status).toBe(201);
      expect(memDb.tableRows('absen_hadir')).toHaveLength(1);

      const replayScan = await request(app)
        .post('/api/absen/qr')
        .set('Authorization', 'Bearer tok-tek-2')
        .send({ token });
      expect(replayScan.status).toBe(400);
    });

    it('HmacQrTokenService mengunci token saat inFlight dan melepas lock jika transaksi gagal', () => {
      let nowMs = 1_700_000_000_000;
      const svc = new HmacQrTokenService({ now: () => new Date(nowMs), nowMs: () => nowMs });
      const issued = svc.issueToken('admin-1', 30);

      const ticket1 = svc.verifyAndAcquireTicket(issued.token);
      expect(() => svc.verifyAndAcquireTicket(issued.token)).toThrowError(/sedang diproses/);
      ticket1.releaseLock();

      nowMs += 40_000;
      expect(() => svc.verifyAndAcquireTicket(issued.token)).toThrowError(/kedaluwarsa/);
    });

    it('pengumuman, pesan langsung, dan usulan perubahan berjalan end-to-end', async () => {
      const annRes = await request(app)
        .post('/api/pengumuman')
        .set('Authorization', 'Bearer tok-admin')
        .send({ judul: 'Maintenance OLT', isi: 'Pukul 23:00 WITA' });
      expect(annRes.status).toBe(201);

      const msgRes = await request(app)
        .post('/api/pesan')
        .set('Authorization', 'Bearer tok-tek-1')
        .send({ penerima_id: 'admin-1', isi: 'Pak, kabel kurang 20m' });
      expect(msgRes.status).toBe(201);

      memDb.seed(schema.pelanggan, [
        { id: 'cust-u', nama: 'Pelanggan Lama', nowa: '08111', diarsipkan: false },
      ]);
      const propRes = await request(app)
        .post('/api/usulan')
        .set('Authorization', 'Bearer tok-tek-1')
        .send({
          modul: 'pelanggan',
          record_id: 'cust-u',
          record_label: 'Pelanggan Lama',
          nilai_lama: { nowa: '08111' },
          nilai_usulan: { nowa: '0899999' },
        });
      expect(propRes.status).toBe(201);
      const propId = propRes.body.id as string;

      const approveRes = await request(app)
        .post(`/api/usulan/${propId}/putusan`)
        .set('Authorization', 'Bearer tok-admin')
        .send({ keputusan: 'Disetujui', nilai_disetujui: { nowa: '0899999' } });
      expect(approveRes.status).toBe(200);
      expect(memDb.tableRows('pelanggan')[0].nowa).toBe('0899999');
    });

    it('validasi URL webhook Google Sheets memblokir HTTP dan IP privat (anti-SSRF)', async () => {
      await expect(validateExternalHttpsUrl('http://script.google.com/exec')).rejects.toThrowError(/HTTPS/);
      await expect(validateExternalHttpsUrl('https://127.0.0.1/exec')).rejects.toThrowError(/tidak diizinkan/);
      await expect(validateExternalHttpsUrl('https://192.168.1.10/exec')).rejects.toThrowError(/tidak diizinkan/);
      await expect(validateExternalHttpsUrl('https://169.254.169.254/latest')).rejects.toThrowError(/tidak diizinkan/);
      expect(calculateOvertimeHoursServer('17:30', '19:00')).toBe(1.5);
    });
  });
});
