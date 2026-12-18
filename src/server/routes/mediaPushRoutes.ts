import crypto from 'node:crypto';
import { Router } from 'express';
import { and, asc, count, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { media_files, push_subscriptions } from '../../db/schema.ts';
import {
  requireActiveStaff,
  requireAdmin,
  requireAuth,
  type AuthRequest,
} from '../../middleware/auth.ts';
import { DomainError, validateExternalHttpsUrl } from '../helpers.ts';
import {
  ALLOWED_MEDIA_FOLDERS,
  ALLOWED_MEDIA_MIMES,
  driveGateway,
  driveMediaCache,
  matchesImageMagicBytes,
  MAX_DRIVE_FETCH_BYTES,
  MAX_MEDIA_BYTES,
  resolveDriveMediaFileName,
  resolveRecordDriveLabel,
} from '../services/driveMediaGateway.ts';
import {
  getOrCreateVapidConfig,
  isValidPushKey,
  sendWebPushToUsers,
  upsertPushSubscription,
} from '../webPush.ts';
import { sendRouteError } from './common.ts';

export function createMediaPushRouter(): Router {
  const router = Router();

  // ==================== GOOGLE DRIVE MEDIA ADMIN TOOLS ====================
  router.post(
    '/pengaturan/drive/test',
    requireAuth,
    requireActiveStaff,
    requireAdmin,
    async (req, res) => {
      try {
        const cfg = await driveGateway.getConfig();
        const bodyUrl = typeof req.body?.webhook_url === 'string' ? req.body.webhook_url.trim() : '';
        const bodyToken =
          typeof req.body?.webhook_token === 'string' ? req.body.webhook_token.trim() : '';
        const targetUrl = bodyUrl || cfg.webhookUrl;
        const targetToken = bodyToken || cfg.webhookToken;

        if (!targetUrl || !targetToken) {
          throw new DomainError(
            400,
            'URL Web App dan Token Rahasia Apps Script wajib diisi untuk uji akses Google Drive.'
          );
        }

        const resp = await driveGateway.callEndpoint(targetUrl, targetToken, {
          action: 'testDrive',
        });

        if (!resp.driveOk) {
          throw new DomainError(
            400,
            'Apps Script terhubung, tetapi belum memiliki kode Google Drive terbaru. Salin ulang kode Apps Script terbaru lalu Deploy sebagai Versi baru dan izinkan akses Drive.'
          );
        }

        res.json({
          ok: true,
          message:
            typeof resp.message === 'string' && resp.message
              ? resp.message
              : 'Koneksi Google Drive melalui Apps Script berhasil.',
        });
      } catch (err) {
        sendRouteError(res, err, 'POST /api/pengaturan/drive/test');
      }
    }
  );

  router.post(
    '/pengaturan/drive/migrate',
    requireAuth,
    requireActiveStaff,
    requireAdmin,
    async (_req, res) => {
      try {
        const cfg = await driveGateway.getConfig();
        if (!cfg.driveEnabled) {
          throw new DomainError(
            400,
            'Aktifkan dan simpan dulu centang "Simpan Foto ke Google Drive" sebelum memindahkan foto lama.'
          );
        }
        if (!cfg.webhookUrl || !cfg.webhookToken) {
          throw new DomainError(
            400,
            'URL Web App dan Token Rahasia Apps Script belum dikonfigurasi.'
          );
        }

        const batch = await db
          .select({
            id: media_files.id,
            folder: media_files.folder,
            record_id: media_files.record_id,
            mime_type: media_files.mime_type,
            data: media_files.data,
          })
          .from(media_files)
          .where(and(isNull(media_files.drive_file_id), sql`octet_length(${media_files.data}) > 0`))
          .limit(10);

        let migrated = 0;
        let failed = 0;
        let lastError: string | null = null;

        for (const row of batch) {
          try {
            const buf = Buffer.isBuffer(row.data) ? row.data : Buffer.from(row.data);
            if (buf.length === 0) continue;
            const ext =
              row.mime_type === 'image/png'
                ? 'png'
                : row.mime_type === 'image/webp'
                  ? 'webp'
                  : 'jpg';
            const driveFileName = await resolveDriveMediaFileName(row.folder, row.record_id, ext, {
              mediaId: row.id,
              suffixFallback: `mig_${row.id.slice(0, 8)}`,
            });
            const driveResp = await driveGateway.callEndpoint(
              cfg.webhookUrl,
              cfg.webhookToken,
              {
                action: 'uploadMedia',
                folder: row.folder,
                recordId: row.record_id,
                fileName: driveFileName,
                mimeType: row.mime_type,
                dataBase64: buf.toString('base64'),
              },
              35_000
            );
            const returnedId =
              typeof driveResp.fileId === 'string' ? driveResp.fileId.trim() : '';
            if (!/^[a-zA-Z0-9_-]{10,120}$/.test(returnedId)) {
              throw new Error(
                'Apps Script tidak mengembalikan ID file Drive. Pastikan kode Apps Script sudah versi terbaru.'
              );
            }

            await db
              .update(media_files)
              .set({
                drive_file_id: returnedId,
                data: Buffer.alloc(0),
              })
              .where(and(eq(media_files.id, row.id), isNull(media_files.drive_file_id)));

            migrated += 1;
          } catch (err) {
            failed += 1;
            lastError = err instanceof Error ? err.message : String(err);
            break;
          }
        }

        const [remRow] = await db
          .select({ c: count() })
          .from(media_files)
          .where(and(isNull(media_files.drive_file_id), sql`octet_length(${media_files.data}) > 0`));
        const remaining = Number(remRow?.c || 0);

        if (remaining === 0 && migrated > 0) {
          await db.execute(sql`VACUUM ANALYZE media_files`).catch(() => undefined);
        }

        res.json({
          ok: failed === 0,
          migrated,
          failed,
          remaining,
          error: lastError,
        });
      } catch (err) {
        sendRouteError(res, err, 'POST /api/pengaturan/drive/migrate');
      }
    }
  );

  router.post(
    '/pengaturan/drive/rename-existing',
    requireAuth,
    requireActiveStaff,
    requireAdmin,
    async (req, res) => {
      try {
        const cfg = await driveGateway.getConfig();
        if (!cfg.driveEnabled) {
          throw new DomainError(
            400,
            'Aktifkan dan simpan dulu centang "Simpan Foto ke Google Drive".'
          );
        }
        if (!cfg.webhookUrl || !cfg.webhookToken) {
          throw new DomainError(
            400,
            'URL Web App dan Token Rahasia Apps Script belum dikonfigurasi.'
          );
        }

        const rawOffset = Number(req.body?.offset);
        const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;
        const batchSize = 15;
        const renameFolders = ['pelanggan', 'perbaikan', 'inventaris_perangkat'];

        const whereCond = and(
          isNotNull(media_files.drive_file_id),
          inArray(media_files.folder, renameFolders)
        );

        const [totalRow] = await db
          .select({ c: count() })
          .from(media_files)
          .where(whereCond);
        const total = Number(totalRow?.c || 0);

        const batch = await db
          .select({
            id: media_files.id,
            folder: media_files.folder,
            record_id: media_files.record_id,
            mime_type: media_files.mime_type,
            drive_file_id: media_files.drive_file_id,
          })
          .from(media_files)
          .where(whereCond)
          .orderBy(asc(media_files.created_at), asc(media_files.id))
          .limit(batchSize)
          .offset(offset);

        let renamed = 0;
        let skipped = 0;

        for (const row of batch) {
          if (!row.drive_file_id) {
            skipped += 1;
            continue;
          }
          const label = await resolveRecordDriveLabel(row.folder, row.record_id, row.id);
          if (!label) {
            skipped += 1;
            continue;
          }
          const ext =
            row.mime_type === 'image/png'
              ? 'png'
              : row.mime_type === 'image/webp'
                ? 'webp'
                : 'jpg';
          const targetName = `${label}.${ext}`;
          const driveResp = await driveGateway.callEndpoint(
            cfg.webhookUrl,
            cfg.webhookToken,
            {
              action: 'renameMedia',
              fileId: row.drive_file_id,
              fileName: targetName,
            },
            25_000
          );
          if (driveResp.renamed !== true) {
            throw new DomainError(
              400,
              'Kode Apps Script Google Drive Anda masih versi lama dan belum mendukung ubah nama otomatis. Salin ulang kode Apps Script terbaru di bawah, lalu Deploy sebagai Versi baru.'
            );
          }
          renamed += 1;
        }

        const processedTo = offset + batch.length;
        const hasMore = batch.length === batchSize && processedTo < total;
        const remaining = Math.max(0, total - processedTo);

        res.json({
          ok: true,
          renamed,
          skipped,
          total,
          nextOffset: hasMore ? processedTo : null,
          remaining,
        });
      } catch (err) {
        sendRouteError(res, err, 'POST /api/pengaturan/drive/rename-existing');
      }
    }
  );

  // ==================== MEDIA UPLOAD / SERVE / DELETE ====================
  router.post('/media', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const folder = typeof req.body?.folder === 'string' ? req.body.folder.trim() : '';
      const recordId =
        typeof req.body?.recordId === 'string' ? req.body.recordId.trim().slice(0, 120) : '';
      const mimeType =
        typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim().toLowerCase() : '';
      const dataBase64Raw =
        typeof req.body?.dataBase64 === 'string' ? req.body.dataBase64.trim() : '';
      const fileLabel =
        typeof req.body?.fileLabel === 'string' ? req.body.fileLabel.trim().slice(0, 160) : '';

      if (!ALLOWED_MEDIA_FOLDERS.has(folder)) {
        throw new DomainError(400, 'Folder penyimpanan foto tidak valid.');
      }
      if (folder === 'branding' && actor.role !== 'admin') {
        throw new DomainError(403, 'Hanya Admin yang dapat mengunggah logo aplikasi.');
      }
      if (!recordId || !/^[a-zA-Z0-9_-]{1,120}$/.test(recordId)) {
        throw new DomainError(400, 'ID referensi foto tidak valid.');
      }
      if (!ALLOWED_MEDIA_MIMES.has(mimeType)) {
        throw new DomainError(400, 'Format foto wajib JPG, PNG, atau WebP.');
      }
      if (!dataBase64Raw) {
        throw new DomainError(400, 'Data foto kosong.');
      }

      const cleanBase64 = dataBase64Raw.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
      const buffer = Buffer.from(cleanBase64, 'base64');
      if (buffer.length === 0 || buffer.length > MAX_MEDIA_BYTES) {
        throw new DomainError(400, 'Ukuran foto setelah kompresi harus di bawah 1 MB.');
      }
      if (!matchesImageMagicBytes(buffer, mimeType)) {
        throw new DomainError(400, 'Isi file tidak cocok dengan format gambar yang dipilih.');
      }

      const id = crypto.randomUUID();
      const accessToken = crypto.randomBytes(24).toString('hex');
      const driveCfg = await driveGateway.getConfig();

      let driveFileId: string | null = null;
      if (driveCfg.driveEnabled) {
        if (!driveCfg.webhookUrl || !driveCfg.webhookToken) {
          throw new DomainError(
            400,
            'Mode Google Drive aktif, tetapi URL/Token Apps Script belum disetel di Pengaturan Admin.'
          );
        }
        const ext =
          mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
        const driveFileName = await resolveDriveMediaFileName(folder, recordId, ext, {
          explicitLabel: fileLabel,
          mediaId: id,
          suffixFallback: String(Date.now()),
        });
        const driveResp = await driveGateway.callEndpoint(
          driveCfg.webhookUrl,
          driveCfg.webhookToken,
          {
            action: 'uploadMedia',
            folder,
            recordId,
            fileName: driveFileName,
            mimeType,
            dataBase64: buffer.toString('base64'),
          },
          35_000
        );
        const returnedId =
          typeof driveResp.fileId === 'string' ? driveResp.fileId.trim() : '';
        if (!/^[a-zA-Z0-9_-]{10,120}$/.test(returnedId)) {
          throw new DomainError(
            502,
            'Apps Script tidak mengembalikan ID file Google Drive. Pastikan kode Apps Script sudah versi terbaru.'
          );
        }
        driveFileId = returnedId;
        driveMediaCache.set(id, mimeType, buffer);
      }

      await db.insert(media_files).values({
        id,
        folder,
        record_id: recordId,
        mime_type: mimeType,
        size_bytes: buffer.length,
        access_token: accessToken,
        drive_file_id: driveFileId,
        data: driveFileId ? Buffer.alloc(0) : buffer,
        uploaded_by: actor.id,
        created_at: new Date(),
      });

      res.status(201).json({
        id,
        url: `/api/media/${id}?t=${accessToken}`,
        path: `media_db:${id}`,
        storageTarget: driveFileId ? 'google_drive' : 'cloud_sql',
        sizeBytes: buffer.length,
      });
    } catch (err) {
      sendRouteError(res, err, 'POST /api/media');
    }
  });

  router.get('/media/:id', async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      if (!/^[a-zA-Z0-9_-]{8,80}$/.test(id)) {
        res.status(404).end();
        return;
      }

      const rows = await db
        .select({
          folder: media_files.folder,
          mime_type: media_files.mime_type,
          access_token: media_files.access_token,
          drive_file_id: media_files.drive_file_id,
          data: media_files.data,
        })
        .from(media_files)
        .where(eq(media_files.id, id))
        .limit(1);

      const file = rows[0];
      if (!file) {
        res.status(404).end();
        return;
      }

      if (file.folder !== 'branding') {
        const providedToken = typeof req.query.t === 'string' ? req.query.t : '';
        const a = Buffer.from(providedToken, 'utf8');
        const b = Buffer.from(file.access_token, 'utf8');
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
          res.status(403).json({ error: 'Akses foto ditolak.' });
          return;
        }
      }

      let payload: Buffer;
      let outMime = file.mime_type;

      if (file.drive_file_id) {
        const cached = driveMediaCache.get(id);
        if (cached) {
          payload = cached.buf;
          outMime = cached.mimeType;
        } else {
          const driveCfg = await driveGateway.getConfig();
          if (!driveCfg.webhookUrl || !driveCfg.webhookToken) {
            res.status(502).json({ error: 'Konfigurasi Apps Script Google Drive tidak ditemukan.' });
            return;
          }
          const driveResp = await driveGateway.callEndpoint(
            driveCfg.webhookUrl,
            driveCfg.webhookToken,
            {
              action: 'getMedia',
              fileId: file.drive_file_id,
            },
            30_000
          );
          const b64 = typeof driveResp.dataBase64 === 'string' ? driveResp.dataBase64 : '';
          const fetchedBuf = Buffer.from(b64, 'base64');
          const remoteMime =
            typeof driveResp.mimeType === 'string' && ALLOWED_MEDIA_MIMES.has(driveResp.mimeType)
              ? driveResp.mimeType
              : file.mime_type;
          if (fetchedBuf.length === 0 || fetchedBuf.length > MAX_DRIVE_FETCH_BYTES) {
            res.status(404).end();
            return;
          }
          payload = fetchedBuf;
          outMime = remoteMime;
          driveMediaCache.set(id, outMime, payload);
        }
      } else {
        payload = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data);
      }

      const safeMime = ALLOWED_MEDIA_MIMES.has(outMime) ? outMime : 'image/webp';
      res.setHeader('Content-Type', safeMime);
      res.setHeader('Content-Disposition', 'inline');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Cache-Control',
        file.folder === 'branding'
          ? 'public, max-age=31536000, immutable'
          : 'private, max-age=31536000, immutable'
      );
      res.send(payload);
    } catch (err) {
      sendRouteError(res, err, 'GET /api/media/:id');
    }
  });

  router.delete('/media/:id', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const id = String(req.params.id || '').trim();
      if (!/^[a-zA-Z0-9_-]{8,80}$/.test(id)) {
        res.json({ ok: true });
        return;
      }

      const rows = await db
        .select({
          id: media_files.id,
          folder: media_files.folder,
          drive_file_id: media_files.drive_file_id,
          uploaded_by: media_files.uploaded_by,
        })
        .from(media_files)
        .where(eq(media_files.id, id))
        .limit(1);
      const existing = rows[0];
      if (!existing) {
        res.json({ ok: true });
        return;
      }

      if (actor.role !== 'admin' && existing.uploaded_by !== actor.id) {
        throw new DomainError(403, 'Anda tidak memiliki izin menghapus foto ini.');
      }

      if (existing.drive_file_id) {
        driveMediaCache.delete(id);
        try {
          const driveCfg = await driveGateway.getConfig();
          if (driveCfg.webhookUrl && driveCfg.webhookToken) {
            await driveGateway.callEndpoint(
              driveCfg.webhookUrl,
              driveCfg.webhookToken,
              {
                action: 'deleteMedia',
                fileId: existing.drive_file_id,
              },
              15_000
            );
          }
        } catch {
          // Tetap hapus metadata lokal jika file Drive sudah dihapus manual
        }
      }

      await db.delete(media_files).where(eq(media_files.id, id));
      res.json({ ok: true });
    } catch (err) {
      sendRouteError(res, err, 'DELETE /api/media/:id');
    }
  });

  // ==================== WEB PUSH NOTIFICATIONS ====================
  router.get('/push/status', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const [vapid, subRows] = await Promise.all([
        getOrCreateVapidConfig(),
        db
          .select({ endpoint: push_subscriptions.endpoint })
          .from(push_subscriptions)
          .where(eq(push_subscriptions.user_id, actor.id)),
      ]);

      res.json({
        configured: true,
        publicKey: vapid.publicKey,
        subscriptionCount: subRows.length,
      });
    } catch (err) {
      sendRouteError(res, err, 'GET /api/push/status');
    }
  });

  router.post(
    '/push/subscribe',
    requireAuth,
    requireActiveStaff,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : '';
        const keys = req.body?.keys && typeof req.body.keys === 'object' ? req.body.keys : {};
        const p256dh = (keys as { p256dh?: unknown }).p256dh;
        const authKey = (keys as { auth?: unknown }).auth;

        if (!endpoint || endpoint.length > 1024) {
          throw new DomainError(400, 'Endpoint push subscription tidak valid.');
        }
        await validateExternalHttpsUrl(endpoint);

        if (!isValidPushKey(p256dh) || !isValidPushKey(authKey)) {
          throw new DomainError(400, 'Kunci enkripsi push subscription tidak valid.');
        }

        const ua = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null;
        await upsertPushSubscription({
          userId: actor.id,
          endpoint,
          p256dh: p256dh.trim(),
          auth: authKey.trim(),
          userAgent: ua,
        });

        res.status(201).json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'POST /api/push/subscribe');
      }
    }
  );

  router.delete(
    '/push/unsubscribe',
    requireAuth,
    requireActiveStaff,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : '';
        if (endpoint) {
          await db
            .delete(push_subscriptions)
            .where(
              and(eq(push_subscriptions.user_id, actor.id), eq(push_subscriptions.endpoint, endpoint))
            );
        } else {
          await db.delete(push_subscriptions).where(eq(push_subscriptions.user_id, actor.id));
        }
        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'DELETE /api/push/unsubscribe');
      }
    }
  );

  router.post('/push/test', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const result = await sendWebPushToUsers(
        { userIds: [actor.id] },
        {
          title: 'Tes Notifikasi Malahotspot',
          body: 'Notifikasi latar belakang aktif! Anda tetap menerima kabar baru meski aplikasi ditutup.',
          targetPage: 'profil_saya',
          tag: `malahotspot-test-${Date.now()}`,
        }
      );

      if (result.sent === 0 && result.failed === 0) {
        throw new DomainError(
          400,
          'Perangkat ini belum terdaftar untuk notifikasi push. Aktifkan terlebih dahulu.'
        );
      }
      if (result.sent === 0) {
        throw new DomainError(
          502,
          'Gagal mengirim notifikasi tes ke layanan browser. Coba aktifkan ulang notifikasi.'
        );
      }

      res.json({ ok: true, sent: result.sent, removed: result.removed });
    } catch (err) {
      sendRouteError(res, err, 'POST /api/push/test');
    }
  });

  return router;
}
