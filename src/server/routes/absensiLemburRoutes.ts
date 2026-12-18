import crypto from 'node:crypto';
import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { absen_hadir, tugas_lembur, users } from '../../db/schema.ts';
import {
  requireActiveStaff,
  requireAdmin,
  requireAuth,
  type AuthRequest,
} from '../../middleware/auth.ts';
import {
  calculateOvertimeHoursServer,
  catatRiwayatTx,
  DomainError,
  getAppSettingsFromDb,
  getWitaParts,
} from '../helpers.ts';
import { setArchiveStateTx } from '../services/archiveEntityTx.ts';
import { qrTokenService } from '../services/qrTokenService.ts';
import { sendRouteError } from './common.ts';

export function createAbsensiLemburRouter(): Router {
  const router = Router();

  // ==================== QR & ABSENSI ====================
  router.post(
    '/qr/config',
    requireAuth,
    requireActiveStaff,
    requireAdmin,
    async (req: AuthRequest, res) => {
      try {
        await qrTokenService.ensureSecretLoaded();
        const rawSecret = typeof req.body?.qr_secret === 'string' ? req.body.qr_secret.trim() : '';
        if (rawSecret.length > 0 && rawSecret.length < 16) {
          throw new DomainError(400, 'QR_SECRET minimal 16 karakter.');
        }
        const mode = qrTokenService.applyConfiguredSecret(rawSecret);
        res.json({ ok: true, mode });
      } catch (err) {
        sendRouteError(res, err, 'POST /api/qr/config');
      }
    }
  );

  router.post(
    '/qr/token',
    requireAuth,
    requireActiveStaff,
    requireAdmin,
    async (req: AuthRequest, res) => {
      try {
        await qrTokenService.ensureSecretLoaded();
        const settings = await getAppSettingsFromDb();
        const intervalRaw = Number(req.body?.interval_qr ?? settings.interval_qr ?? 30);
        const issued = qrTokenService.issueToken(req.staffProfile!.id, intervalRaw);
        const wita = getWitaParts();
        res.json({
          token: issued.token,
          jti: issued.jti,
          intervalSec: issued.intervalSec,
          expiresAtMs: issued.expiresAtMs,
          wita,
          secretMode: issued.secretMode,
        });
      } catch (err) {
        sendRouteError(res, err, 'POST /api/qr/token');
      }
    }
  );

  router.get(
    '/qr/status/:jti',
    requireAuth,
    requireActiveStaff,
    requireAdmin,
    (req: AuthRequest, res) => {
      const jti = String(req.params.jti || '');
      res.json(qrTokenService.getStatus(jti));
    }
  );

  router.post('/absen/qr', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
    try {
      await qrTokenService.ensureSecretLoaded();
      const actor = req.staffProfile!;
      const rawToken = typeof req.body?.token === 'string' ? req.body.token : '';
      const ticket = qrTokenService.verifyAndAcquireTicket(rawToken);

      let wita = getWitaParts();
      let sesi: 'Pagi' | 'Siang' = 'Pagi';
      let absenId = '';

      try {
        const settings = await getAppSettingsFromDb();
        const jamTutup = settings.jam_tutup_absen || '23:59';
        const jamBatasSiang = settings.jam_batas_siang || '12:00';
        wita = getWitaParts();

        if (wita.jamWita > jamTutup) {
          throw new DomainError(
            403,
            `Batas jam tutup absen (${jamTutup} WITA) sudah lewat. Hubungi admin untuk pencatatan manual.`
          );
        }

        sesi = wita.jamWita <= jamBatasSiang ? 'Pagi' : 'Siang';
        absenId = `${actor.id}_${wita.tanggalWita}_${sesi}`;

        await db.transaction(async (tx) => {
          const existing = await tx
            .select()
            .from(absen_hadir)
            .where(eq(absen_hadir.id, absenId))
            .limit(1);
          if (existing[0]) {
            if (!existing[0].diarsipkan) {
              throw new DomainError(
                409,
                `Anda sudah tercatat absen untuk sesi ${sesi} hari ini (${wita.tanggalWita}).`
              );
            }
            throw new DomainError(
              409,
              `Data absen sesi ${sesi} hari ini sudah pernah ada (diarsipkan). Hubungi admin untuk pemulihan.`
            );
          }

          const now = new Date();
          await tx.insert(absen_hadir).values({
            id: absenId,
            teknisi_id: actor.id,
            teknisi_nama: actor.nama,
            tanggal: wita.tanggalWita,
            sesi,
            jam_masuk: wita.jamWita,
            keterangan: 'Hadir',
            alasan: null,
            metode: 'QR',
            dicatat_oleh_id: actor.id,
            dicatat_oleh_nama: actor.nama,
            diarsipkan: false,
            diarsipkan_oleh: null,
            diarsipkan_pada: null,
            created_at: now,
            updated_at: now,
          });

          await catatRiwayatTx(tx, {
            aktor_id: actor.id,
            aktor_nama: actor.nama,
            aksi: 'absen',
            modul: 'absen_hadir',
            record_id: absenId,
            nilai_baru: {
              tanggal: wita.tanggalWita,
              sesi,
              jam_masuk: wita.jamWita,
              metode: 'QR',
            },
            catatan: `Absen QR ${sesi} berhasil`,
          });

          ticket.markUsed();
        });
      } finally {
        ticket.releaseLock();
      }

      res.status(201).json({
        id: absenId,
        tanggalWita: wita.tanggalWita,
        jamWita: wita.jamWita,
        sesi,
      });
    } catch (err) {
      sendRouteError(res, err, 'POST /api/absen/qr');
    }
  });

  router.post('/absen/mandiri', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const keterangan =
        req.body?.keterangan === 'Izin' || req.body?.keterangan === 'Sakit'
          ? req.body.keterangan
          : null;
      const alasan = typeof req.body?.alasan === 'string' ? req.body.alasan.trim() : '';
      if (!keterangan) {
        throw new DomainError(400, 'Pilih keterangan Izin atau Sakit.');
      }
      if (!alasan) {
        throw new DomainError(400, 'Alasan Izin/Sakit wajib diisi.');
      }

      const settings = await getAppSettingsFromDb();
      const jamTutup = settings.jam_tutup_absen || '23:59';
      const jamBatasSiang = settings.jam_batas_siang || '12:00';
      const wita = getWitaParts();

      if (wita.jamWita > jamTutup) {
        throw new DomainError(
          403,
          `Batas jam tutup absen (${jamTutup} WITA) sudah lewat. Hubungi admin untuk pencatatan manual.`
        );
      }

      const sesi = wita.jamWita <= jamBatasSiang ? 'Pagi' : 'Siang';
      const absenId = `${actor.id}_${wita.tanggalWita}_${sesi}`;

      await db.transaction(async (tx) => {
        const existing = await tx
          .select()
          .from(absen_hadir)
          .where(eq(absen_hadir.id, absenId))
          .limit(1);
        if (existing[0]) {
          throw new DomainError(
            409,
            `Anda sudah memiliki catatan absen untuk sesi ${sesi} hari ini (${wita.tanggalWita}).`
          );
        }

        const now = new Date();
        await tx.insert(absen_hadir).values({
          id: absenId,
          teknisi_id: actor.id,
          teknisi_nama: actor.nama,
          tanggal: wita.tanggalWita,
          sesi,
          jam_masuk: wita.jamWita,
          keterangan,
          alasan,
          metode: 'Mandiri',
          dicatat_oleh_id: actor.id,
          dicatat_oleh_nama: actor.nama,
          diarsipkan: false,
          diarsipkan_oleh: null,
          diarsipkan_pada: null,
          created_at: now,
          updated_at: now,
        });

        await catatRiwayatTx(tx, {
          aktor_id: actor.id,
          aktor_nama: actor.nama,
          aksi: 'absen',
          modul: 'absen_hadir',
          record_id: absenId,
          nilai_baru: { tanggal: wita.tanggalWita, sesi, keterangan, alasan },
          catatan: `Catat mandiri ${keterangan}`,
        });
      });

      res.status(201).json({ id: absenId, tanggalWita: wita.tanggalWita, sesi });
    } catch (err) {
      sendRouteError(res, err, 'POST /api/absen/mandiri');
    }
  });

  router.post(
    '/absen/admin',
    requireAuth,
    requireActiveStaff,
    requireAdmin,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const teknisiId =
          typeof req.body?.teknisi_id === 'string' ? req.body.teknisi_id.trim() : '';
        const tanggal = typeof req.body?.tanggal === 'string' ? req.body.tanggal.trim() : '';
        const sesi = req.body?.sesi === 'Siang' ? 'Siang' : 'Pagi';
        const jamMasuk = typeof req.body?.jam_masuk === 'string' ? req.body.jam_masuk.trim() : '';
        const keterangan =
          req.body?.keterangan === 'Izin' || req.body?.keterangan === 'Sakit'
            ? req.body.keterangan
            : 'Hadir';
        const alasan =
          keterangan === 'Hadir'
            ? null
            : typeof req.body?.alasan === 'string'
              ? req.body.alasan.trim() || null
              : null;

        if (!teknisiId || !/^\d{4}-\d{2}-\d{2}$/.test(tanggal) || !jamMasuk) {
          throw new DomainError(400, 'Teknisi, tanggal, sesi, dan jam masuk wajib diisi.');
        }

        const absenId = `${teknisiId}_${tanggal}_${sesi}`;
        await db.transaction(async (tx) => {
          const techRows = await tx.select().from(users).where(eq(users.id, teknisiId)).limit(1);
          const tech = techRows[0];
          if (!tech) throw new DomainError(404, 'Teknisi tidak ditemukan.');

          const existingRows = await tx
            .select()
            .from(absen_hadir)
            .where(eq(absen_hadir.id, absenId))
            .limit(1);
          const existing = existingRows[0];
          const now = new Date();

          if (existing) {
            await tx
              .update(absen_hadir)
              .set({
                teknisi_nama: tech.nama,
                jam_masuk: jamMasuk,
                keterangan,
                alasan,
                metode: 'Admin',
                dicatat_oleh_id: actor.id,
                dicatat_oleh_nama: actor.nama,
                diarsipkan: false,
                diarsipkan_oleh: null,
                diarsipkan_pada: null,
                updated_at: now,
              })
              .where(eq(absen_hadir.id, absenId));
          } else {
            await tx.insert(absen_hadir).values({
              id: absenId,
              teknisi_id: tech.id,
              teknisi_nama: tech.nama,
              tanggal,
              sesi,
              jam_masuk: jamMasuk,
              keterangan,
              alasan,
              metode: 'Admin',
              dicatat_oleh_id: actor.id,
              dicatat_oleh_nama: actor.nama,
              diarsipkan: false,
              diarsipkan_oleh: null,
              diarsipkan_pada: null,
              created_at: now,
              updated_at: now,
            });
          }

          await catatRiwayatTx(tx, {
            aktor_id: actor.id,
            aktor_nama: actor.nama,
            aksi: existing ? 'ubah' : 'absen',
            modul: 'absen_hadir',
            record_id: absenId,
            nilai_lama: existing
              ? { keterangan: existing.keterangan, jam_masuk: existing.jam_masuk }
              : null,
            nilai_baru: { tanggal, sesi, keterangan, jam_masuk: jamMasuk, metode: 'Admin' },
            catatan: `Admin mencatat/mengoreksi absen ${tech.nama}`,
          });
        });

        res.json({ id: absenId });
      } catch (err) {
        sendRouteError(res, err, 'POST /api/absen/admin');
      }
    }
  );

  router.patch(
    '/absen/:id/archive',
    requireAuth,
    requireActiveStaff,
    requireAdmin,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const id = String(req.params.id || '');
        const nextArchived = Boolean(req.body?.diarsipkan);

        await db.transaction(async (tx) => {
          await setArchiveStateTx(tx, {
            table: absen_hadir,
            id,
            modul: 'absen_hadir',
            notFoundMessage: 'Data absen tidak ditemukan.',
            nextArchived,
            actor,
          });
        });

        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'PATCH /api/absen/:id/archive');
      }
    }
  );

  // ==================== TUGAS LEMBUR ====================
  router.post('/tugas-lembur', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const isAdmin = actor.role === 'admin';
      const tanggal = typeof req.body?.tanggal === 'string' ? req.body.tanggal.trim() : '';
      const jamMulai = typeof req.body?.jam_mulai === 'string' ? req.body.jam_mulai.trim() : '';
      const jamSelesai =
        typeof req.body?.jam_selesai === 'string' ? req.body.jam_selesai.trim() : '';
      const keterangan =
        typeof req.body?.keterangan === 'string' ? req.body.keterangan.trim() : '';

      if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal) || !jamMulai || !jamSelesai || !keterangan) {
        throw new DomainError(
          400,
          'Tanggal, jam mulai, jam selesai, dan keterangan lembur wajib diisi.'
        );
      }

      const durasi = calculateOvertimeHoursServer(jamMulai, jamSelesai);
      if (durasi <= 0) {
        throw new DomainError(400, 'Durasi lembur tidak valid.');
      }

      const id = crypto.randomUUID();
      const now = new Date();

      await db.transaction(async (tx) => {
        let targetTekId = actor.id;
        let targetTekNama = actor.nama;
        let status: 'Menunggu' | 'Disetujui' = 'Menunggu';

        if (isAdmin) {
          const reqTekId =
            typeof req.body?.teknisi_id === 'string' ? req.body.teknisi_id.trim() : '';
          if (reqTekId) {
            const u = await tx.select().from(users).where(eq(users.id, reqTekId)).limit(1);
            if (!u[0]) throw new DomainError(404, 'Teknisi tidak ditemukan.');
            targetTekId = u[0].id;
            targetTekNama = u[0].nama;
          }
          if (req.body?.status === 'Disetujui') status = 'Disetujui';
        }

        await tx.insert(tugas_lembur).values({
          id,
          teknisi_id: targetTekId,
          teknisi_nama: targetTekNama,
          tanggal,
          jam_mulai: jamMulai,
          jam_selesai: jamSelesai,
          durasi_jam: durasi,
          keterangan,
          status,
          disetujui_oleh_id: status === 'Disetujui' ? actor.id : null,
          diarsipkan: false,
          diarsipkan_oleh: null,
          diarsipkan_pada: null,
          created_at: now,
          updated_at: now,
        });

        await catatRiwayatTx(tx, {
          aktor_id: actor.id,
          aktor_nama: actor.nama,
          aksi: 'tambah',
          modul: 'tugas_lembur',
          record_id: id,
          nilai_baru: { teknisi_nama: targetTekNama, tanggal, durasi_jam: durasi, status },
        });
      });

      res.status(201).json({ id });
    } catch (err) {
      sendRouteError(res, err, 'POST /api/tugas-lembur');
    }
  });

  router.patch(
    '/tugas-lembur/:id/decision',
    requireAuth,
    requireActiveStaff,
    requireAdmin,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const id = String(req.params.id || '');
        const status =
          req.body?.status === 'Disetujui' || req.body?.status === 'Ditolak'
            ? req.body.status
            : null;
        if (!status) throw new DomainError(400, 'Status keputusan lembur tidak valid.');

        const now = new Date();
        await db.transaction(async (tx) => {
          const rows = await tx.select().from(tugas_lembur).where(eq(tugas_lembur.id, id)).limit(1);
          const cur = rows[0];
          if (!cur) throw new DomainError(404, 'Data lembur tidak ditemukan.');

          await tx
            .update(tugas_lembur)
            .set({
              status,
              disetujui_oleh_id: actor.id,
              updated_at: now,
            })
            .where(eq(tugas_lembur.id, id));

          await catatRiwayatTx(tx, {
            aktor_id: actor.id,
            aktor_nama: actor.nama,
            aksi: status === 'Disetujui' ? 'setujui' : 'tolak',
            modul: 'tugas_lembur',
            record_id: id,
            nilai_lama: { status: cur.status },
            nilai_baru: { status },
          });
        });

        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'PATCH /api/tugas-lembur/:id/decision');
      }
    }
  );

  router.patch(
    '/tugas-lembur/:id/archive',
    requireAuth,
    requireActiveStaff,
    requireAdmin,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const id = String(req.params.id || '');
        const nextArchived = Boolean(req.body?.diarsipkan);

        await db.transaction(async (tx) => {
          await setArchiveStateTx(tx, {
            table: tugas_lembur,
            id,
            modul: 'tugas_lembur',
            notFoundMessage: 'Data lembur tidak ditemukan.',
            nextArchived,
            actor,
          });
        });

        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'PATCH /api/tugas-lembur/:id/archive');
      }
    }
  );

  return router;
}
