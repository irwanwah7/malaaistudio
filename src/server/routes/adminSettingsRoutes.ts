import { Router } from 'express';
import { count, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  absen_hadir,
  inventaris_non_perangkat,
  inventaris_perangkat,
  komentar_tugas,
  laporan_developer,
  layanan_gangguan,
  media_files,
  mutasi_inventaris,
  odp_tiang,
  pelanggan,
  pemasangan,
  pengaturan,
  pengaturan_rahasia,
  pengumuman,
  perbaikan,
  pesan_langsung,
  riwayat,
  tugas_lembur,
  users,
  usulan_perubahan,
} from '../../db/schema.ts';
import { firebaseConfig } from '../../lib/firebase-admin.ts';
import {
  requireActiveStaff,
  requireAdmin,
  requireAuth,
  type AuthRequest,
} from '../../middleware/auth.ts';
import {
  catatRiwayatTx,
  DomainError,
  getAppSettingsFromDb,
  getSecretFromDb,
  validateExternalHttpsUrl,
  validateSafeMediaOrHttpsUrl,
} from '../helpers.ts';
import { qrTokenService } from '../services/qrTokenService.ts';
import {
  clampRiwayatCleanupIntervalHours,
  clampRiwayatRetentionDays,
  executeRiwayatCleanup,
  previewRiwayatCleanup,
} from '../services/riwayatCleanupService.ts';
import { executeSheetsSync } from '../sheetsSync.ts';
import { sendRouteError } from './common.ts';

export function createAdminSettingsRouter(): Router {
  const router = Router();

  router.get('/riwayat', requireAuth, requireActiveStaff, requireAdmin, async (req, res) => {
    try {
      const rawLimit = Number(req.query?.limit ?? 200);
      const limitVal = Number.isFinite(rawLimit)
        ? Math.max(1, Math.min(1000, Math.round(rawLimit)))
        : 200;
      const rows = await db
        .select()
        .from(riwayat)
        .orderBy(desc(riwayat.waktu))
        .limit(limitVal);
      res.json({ items: rows });
    } catch (err) {
      sendRouteError(res, err, 'GET /api/riwayat');
    }
  });

  router.get(
    '/riwayat/cleanup-preview',
    requireAuth,
    requireActiveStaff,
    requireAdmin,
    async (req, res) => {
      try {
        const settings = await getAppSettingsFromDb();
        const rawDays = req.query?.retentionDays ?? settings.riwayat_retention_days;
        const preview = await previewRiwayatCleanup(rawDays);
        res.json(preview);
      } catch (err) {
        sendRouteError(res, err, 'GET /api/riwayat/cleanup-preview');
      }
    }
  );

  router.post(
    '/riwayat/cleanup',
    requireAuth,
    requireActiveStaff,
    requireAdmin,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const settings = await getAppSettingsFromDb();
        const rawDays = req.body?.retention_days ?? settings.riwayat_retention_days;
        const result = await executeRiwayatCleanup({
          retentionDays: rawDays,
          mode: 'manual',
          actorId: actor.id,
          actorName: actor.nama,
        });
        res.json(result);
      } catch (err) {
        sendRouteError(res, err, 'POST /api/riwayat/cleanup');
      }
    }
  );

  router.get(
    '/pengaturan/secrets',
    requireAuth,
    requireActiveStaff,
    requireAdmin,
    async (_req, res) => {
      try {
        const [qrData, sheetsData] = await Promise.all([
          getSecretFromDb('qr'),
          getSecretFromDb('sheets'),
        ]);
        res.json({
          qr: {
            has_secret: typeof qrData.qr_secret === 'string' && qrData.qr_secret.length >= 16,
            qr_secret_masked:
              typeof qrData.qr_secret_masked === 'string' ? qrData.qr_secret_masked : '',
          },
          sheets: {
            webhook_url: typeof sheetsData.webhook_url === 'string' ? sheetsData.webhook_url : '',
            has_token:
              typeof sheetsData.webhook_token === 'string' && sheetsData.webhook_token.length > 0,
            token_masked: typeof sheetsData.token_masked === 'string' ? sheetsData.token_masked : '',
          },
          drive: {
            enabled: Boolean(sheetsData.drive_enabled),
          },
        });
      } catch (err) {
        sendRouteError(res, err, 'GET /api/pengaturan/secrets');
      }
    }
  );

  router.get(
    '/pengaturan/quota',
    requireAuth,
    requireActiveStaff,
    requireAdmin,
    async (_req, res) => {
      try {
        let dbUsedBytes: number | null = null;
        try {
          const sizeResult = await db.execute(
            sql`SELECT pg_database_size(current_database())::bigint AS db_bytes`
          );
          const rawBytes = (sizeResult.rows?.[0] as { db_bytes?: unknown } | undefined)?.db_bytes;
          const parsed = Number(rawBytes);
          if (Number.isFinite(parsed) && parsed >= 0) {
            dbUsedBytes = parsed;
          }
        } catch {
          dbUsedBytes = null;
        }

        const [
          totalUsersRow,
          activeUsersRow,
          pelangganRow,
          odpRow,
          gangguanRow,
          perbaikanRow,
          pemasanganRow,
          absenRow,
          perangkatRow,
          nonPerangkatRow,
          mutasiRow,
          komentarRow,
          pesanRow,
          pengumumanRow,
          riwayatRow,
          usulanRow,
          lemburRow,
          laporanDevRow,
          fotoPelangganRow,
          fotoSebelumRow,
          fotoSesudahRow,
          fotoPerangkatRow,
          fotoKomentarRow,
          fotoPesanRow,
          fotoPengumumanRow,
          fotoLaporanDevRow,
          mediaCloudSqlRow,
          mediaDriveRow,
          sheetsConfigData,
        ] = await Promise.all([
          db.select({ c: count() }).from(users),
          db.select({ c: count() }).from(users).where(eq(users.aktif, true)),
          db.select({ c: count() }).from(pelanggan),
          db.select({ c: count() }).from(odp_tiang),
          db.select({ c: count() }).from(layanan_gangguan),
          db.select({ c: count() }).from(perbaikan),
          db.select({ c: count() }).from(pemasangan),
          db.select({ c: count() }).from(absen_hadir),
          db.select({ c: count() }).from(inventaris_perangkat),
          db.select({ c: count() }).from(inventaris_non_perangkat),
          db.select({ c: count() }).from(mutasi_inventaris),
          db.select({ c: count() }).from(komentar_tugas),
          db.select({ c: count() }).from(pesan_langsung),
          db.select({ c: count() }).from(pengumuman),
          db.select({ c: count() }).from(riwayat),
          db.select({ c: count() }).from(usulan_perubahan),
          db.select({ c: count() }).from(tugas_lembur),
          db.select({ c: count() }).from(laporan_developer),
          db.select({ c: count() }).from(pelanggan).where(isNotNull(pelanggan.foto_rumah)),
          db.select({ c: count() }).from(perbaikan).where(isNotNull(perbaikan.foto_sebelum)),
          db.select({ c: count() }).from(perbaikan).where(isNotNull(perbaikan.foto_sesudah)),
          db
            .select({ c: count() })
            .from(inventaris_perangkat)
            .where(isNotNull(inventaris_perangkat.foto)),
          db.select({ c: count() }).from(komentar_tugas).where(isNotNull(komentar_tugas.foto)),
          db.select({ c: count() }).from(pesan_langsung).where(isNotNull(pesan_langsung.foto)),
          db.select({ c: count() }).from(pengumuman).where(isNotNull(pengumuman.foto)),
          db
            .select({ c: count() })
            .from(laporan_developer)
            .where(isNotNull(laporan_developer.lampiran_url)),
          db.select({ c: count() }).from(media_files).where(isNull(media_files.drive_file_id)),
          db.select({ c: count() }).from(media_files).where(isNotNull(media_files.drive_file_id)),
          getSecretFromDb('sheets'),
        ]);

        const totalUsers = Number(totalUsersRow[0]?.c || 0);
        const activeUsers = Number(activeUsersRow[0]?.c || 0);
        const trackedPhotoCount =
          Number(fotoPelangganRow[0]?.c || 0) +
          Number(fotoSebelumRow[0]?.c || 0) +
          Number(fotoSesudahRow[0]?.c || 0) +
          Number(fotoPerangkatRow[0]?.c || 0) +
          Number(fotoKomentarRow[0]?.c || 0) +
          Number(fotoPesanRow[0]?.c || 0) +
          Number(fotoPengumumanRow[0]?.c || 0) +
          Number(fotoLaporanDevRow[0]?.c || 0);
        const cloudSqlPhotoCount = Number(mediaCloudSqlRow[0]?.c || 0);
        const drivePhotoCount = Number(mediaDriveRow[0]?.c || 0);
        const driveEnabled = Boolean(sheetsConfigData.drive_enabled);

        const tables = [
          { modul: 'Pelanggan', rows: Number(pelangganRow[0]?.c || 0) },
          { modul: 'ODP / Tiang', rows: Number(odpRow[0]?.c || 0) },
          { modul: 'Layanan Gangguan', rows: Number(gangguanRow[0]?.c || 0) },
          { modul: 'Perbaikan', rows: Number(perbaikanRow[0]?.c || 0) },
          { modul: 'Pemasangan', rows: Number(pemasanganRow[0]?.c || 0) },
          { modul: 'Absen Hadir', rows: Number(absenRow[0]?.c || 0) },
          { modul: 'Inventaris Perangkat', rows: Number(perangkatRow[0]?.c || 0) },
          { modul: 'Inventaris Non-Perangkat', rows: Number(nonPerangkatRow[0]?.c || 0) },
          { modul: 'Mutasi Inventaris', rows: Number(mutasiRow[0]?.c || 0) },
          { modul: 'Komentar Tugas', rows: Number(komentarRow[0]?.c || 0) },
          { modul: 'Pesan Langsung', rows: Number(pesanRow[0]?.c || 0) },
          { modul: 'Pengumuman', rows: Number(pengumumanRow[0]?.c || 0) },
          { modul: 'Riwayat Audit', rows: Number(riwayatRow[0]?.c || 0) },
          { modul: 'Usulan Perubahan', rows: Number(usulanRow[0]?.c || 0) },
          { modul: 'Tugas Lembur', rows: Number(lemburRow[0]?.c || 0) },
          { modul: 'Laporan Developer', rows: Number(laporanDevRow[0]?.c || 0) },
        ].sort((a, b) => b.rows - a.rows);

        res.json({
          projectId: firebaseConfig.projectId,
          database: {
            usedBytes: dbUsedBytes,
            limitBytes: 1024 * 1024 * 1024,
            totalRows: tables.reduce((acc, t) => acc + t.rows, 0) + totalUsers,
            tables,
          },
          auth: {
            totalUsers,
            activeUsers,
            inactiveUsers: Math.max(0, totalUsers - activeUsers),
            mauLimit: 50000,
          },
          storage: {
            trackedPhotoCount,
            cloudSqlPhotoCount,
            drivePhotoCount,
            driveEnabled,
          },
          measuredAt: new Date().toISOString(),
        });
      } catch (err) {
        sendRouteError(res, err, 'GET /api/pengaturan/quota');
      }
    }
  );

  router.put(
    '/pengaturan',
    requireAuth,
    requireActiveStaff,
    requireAdmin,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const now = new Date();
        const body = req.body || {};

        const allowedKeys = [
          'app_nama',
          'app_logo_url',
          'interval_qr',
          'jam_batas_siang',
          'jam_tutup_absen',
          'interval_sinkron_sheets',
          'riwayat_auto_cleanup_enabled',
          'riwayat_retention_days',
          'riwayat_cleanup_interval_hours',
        ] as const;

        const clearQrSecret = Boolean(body.clear_qr_secret);
        const newQrSecret = typeof body.qr_secret === 'string' ? body.qr_secret.trim() : undefined;
        if (
          !clearQrSecret &&
          newQrSecret !== undefined &&
          newQrSecret.length > 0 &&
          newQrSecret.length < 16
        ) {
          throw new DomainError(400, 'QR_SECRET minimal 16 karakter.');
        }

        const webhookUrlInput =
          typeof body.webhook_url === 'string' ? body.webhook_url.trim() : undefined;
        if (webhookUrlInput) {
          await validateExternalHttpsUrl(webhookUrlInput);
        }
        const newWebhookToken =
          typeof body.webhook_token === 'string' ? body.webhook_token.trim() : undefined;

        await db.transaction(async (tx) => {
          for (const key of allowedKeys) {
            if (body[key] === undefined) continue;
            let val = String(body[key]);
            if (key === 'interval_qr') {
              val = String(Math.max(10, Math.min(300, Number(val) || 30)));
            } else if (key === 'interval_sinkron_sheets') {
              val = String(Math.max(1, Math.min(1440, Number(val) || 15)));
            } else if (key === 'app_nama') {
              val = val.trim() || 'Malahotspot';
            } else if (key === 'app_logo_url') {
              val = validateSafeMediaOrHttpsUrl(val, 'URL logo aplikasi') || '';
            } else if (key === 'riwayat_auto_cleanup_enabled') {
              val = body[key] === true || val.trim().toLowerCase() === 'true' ? 'true' : 'false';
            } else if (key === 'riwayat_retention_days') {
              val = String(clampRiwayatRetentionDays(body[key]));
            } else if (key === 'riwayat_cleanup_interval_hours') {
              val = String(clampRiwayatCleanupIntervalHours(body[key]));
            }
            await tx
              .insert(pengaturan)
              .values({ kunci: key, nilai: val, updated_at: now, updated_by: actor.id })
              .onConflictDoUpdate({
                target: pengaturan.kunci,
                set: { nilai: val, updated_at: now, updated_by: actor.id },
              });
          }

          if (clearQrSecret || (newQrSecret !== undefined && newQrSecret.length >= 16)) {
            const activeSecret = clearQrSecret ? '' : newQrSecret!;
            const masked = activeSecret
              ? `${'•'.repeat(Math.max(8, activeSecret.length - 4))}${activeSecret.slice(-4)}`
              : '';
            await tx
              .insert(pengaturan_rahasia)
              .values({
                kunci: 'qr',
                data: { qr_secret: activeSecret, qr_secret_masked: masked },
                updated_at: now,
                updated_by: actor.id,
              })
              .onConflictDoUpdate({
                target: pengaturan_rahasia.kunci,
                set: {
                  data: { qr_secret: activeSecret, qr_secret_masked: masked },
                  updated_at: now,
                  updated_by: actor.id,
                },
              });
            qrTokenService.applyConfiguredSecret(activeSecret);
          }

          if (
            typeof body.drive_enabled === 'boolean' ||
            webhookUrlInput !== undefined ||
            (newWebhookToken !== undefined && newWebhookToken.length > 0)
          ) {
            const existingSheets = await getSecretFromDb('sheets', tx);
            const nextUrl =
              webhookUrlInput !== undefined
                ? webhookUrlInput
                : typeof existingSheets.webhook_url === 'string'
                  ? existingSheets.webhook_url
                  : '';
            const nextToken =
              newWebhookToken && newWebhookToken.length > 0
                ? newWebhookToken
                : typeof existingSheets.webhook_token === 'string'
                  ? existingSheets.webhook_token
                  : '';
            const nextDriveEnabled =
              typeof body.drive_enabled === 'boolean'
                ? body.drive_enabled
                : Boolean(existingSheets.drive_enabled);
            if (nextDriveEnabled && !(nextUrl || process.env.SHEETS_WEBHOOK_URL?.trim())) {
              throw new DomainError(
                400,
                'Isi URL Web App Apps Script terlebih dahulu sebelum mengaktifkan penyimpanan foto Google Drive.'
              );
            }
            if (nextDriveEnabled && !(nextToken || process.env.SHEETS_WEBHOOK_TOKEN?.trim())) {
              throw new DomainError(
                400,
                'Isi Token Rahasia Apps Script terlebih dahulu sebelum mengaktifkan penyimpanan foto Google Drive.'
              );
            }
            const nextMask = nextToken
              ? `${'•'.repeat(Math.max(4, nextToken.length - 4))}${nextToken.slice(-4)}`
              : '';
            const payloadData = {
              webhook_url: nextUrl,
              webhook_token: nextToken,
              token_masked: nextMask,
              drive_enabled: nextDriveEnabled,
            };
            await tx
              .insert(pengaturan_rahasia)
              .values({
                kunci: 'sheets',
                data: payloadData,
                updated_at: now,
                updated_by: actor.id,
              })
              .onConflictDoUpdate({
                target: pengaturan_rahasia.kunci,
                set: { data: payloadData, updated_at: now, updated_by: actor.id },
              });
          }

          await catatRiwayatTx(tx, {
            aktor_id: actor.id,
            aktor_nama: actor.nama,
            aksi: 'ubah',
            modul: 'pengaturan',
            record_id: 'system_settings',
            nilai_baru: {
              app_nama: body.app_nama,
              interval_qr: body.interval_qr,
              interval_sinkron_sheets: body.interval_sinkron_sheets,
              riwayat_auto_cleanup_enabled: body.riwayat_auto_cleanup_enabled,
              riwayat_retention_days: body.riwayat_retention_days,
              riwayat_cleanup_interval_hours: body.riwayat_cleanup_interval_hours,
            },
          });
        });

        res.json({ ok: true, qrSecretMode: qrTokenService.getSecretMode() });
      } catch (err) {
        sendRouteError(res, err, 'PUT /api/pengaturan');
      }
    }
  );

  router.post(
    '/sheets/sync',
    requireAuth,
    requireActiveStaff,
    requireAdmin,
    async (req: AuthRequest, res) => {
      const actor = req.staffProfile!;
      try {
        const bodyUrl =
          typeof req.body?.webhook_url === 'string' ? req.body.webhook_url.trim() : '';
        const bodyToken =
          typeof req.body?.webhook_token === 'string' ? req.body.webhook_token.trim() : '';
        const isTestOnly = Boolean(req.body?.testOnly);
        const modules = Array.isArray(req.body?.modules) ? req.body.modules : undefined;

        const result = await executeSheetsSync({
          webhookUrl: bodyUrl,
          webhookToken: bodyToken,
          testOnly: isTestOnly,
          modules,
          mode: 'manual',
          actorId: actor.id,
        });

        res.json(result);
      } catch (err) {
        if (err instanceof DomainError) {
          const detail = (err as DomainError & { detail?: Record<string, unknown> }).detail;
          res.status(err.statusCode).json(
            detail ? { error: err.message, detail } : { error: err.message }
          );
          return;
        }
        const msg = err instanceof Error ? err.message : 'Koneksi gagal';
        console.error('Google Sheets sync error:', msg);
        res.status(502).json({ error: `Gagal menghubungi webhook Google Sheets: ${msg}` });
      }
    }
  );

  return router;
}
