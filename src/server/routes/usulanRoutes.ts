import crypto from 'node:crypto';
import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { usulan_aktif_lock, usulan_perubahan } from '../../db/schema.ts';
import {
  requireActiveStaff,
  requireAdmin,
  requireAuth,
  type AuthRequest,
} from '../../middleware/auth.ts';
import {
  catatRiwayatTx,
  DomainError,
  sanitizeSnapshot,
  type ModulUsulanServer,
} from '../helpers.ts';
import { getUsulanStrategy } from '../services/usulanStrategies.ts';
import { dispatchWebPushSafe } from '../webPush.ts';
import { sendRouteError } from './common.ts';

const ALLOWED_MODUL_USULAN: ModulUsulanServer[] = [
  'pelanggan',
  'inventaris_perangkat',
  'inventaris_non_perangkat',
  'users',
];

export function createUsulanRouter(): Router {
  const router = Router();

  router.post('/usulan', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const modul = req.body?.modul as ModulUsulanServer;
      const recordId = typeof req.body?.record_id === 'string' ? req.body.record_id.trim() : '';
      const recordLabel =
        typeof req.body?.record_label === 'string' ? req.body.record_label.trim() : '';
      const nilaiLama =
        req.body?.nilai_lama && typeof req.body.nilai_lama === 'object' ? req.body.nilai_lama : {};
      const nilaiUsulan =
        req.body?.nilai_usulan && typeof req.body.nilai_usulan === 'object'
          ? req.body.nilai_usulan
          : {};

      if (!ALLOWED_MODUL_USULAN.includes(modul) || !recordId || !recordLabel) {
        throw new DomainError(400, 'Data usulan tidak lengkap.');
      }
      if (modul === 'users' && actor.role !== 'admin' && recordId !== actor.id) {
        throw new DomainError(403, 'Anda hanya dapat mengusulkan perubahan profil Anda sendiri.');
      }

      const lockKey = `${modul}__${recordId}`;
      const id = crypto.randomUUID();
      const now = new Date();

      await db.transaction(async (tx) => {
        const existingLock = await tx
          .select()
          .from(usulan_aktif_lock)
          .where(eq(usulan_aktif_lock.lock_key, lockKey))
          .limit(1);
        if (existingLock.length > 0) {
          throw new DomainError(
            409,
            'Sudah ada usulan berstatus Menunggu untuk data ini. Tunggu keputusan admin atau tarik usulan sebelumnya.'
          );
        }

        const cleanOld = sanitizeSnapshot(nilaiLama) || {};
        const cleanNew = sanitizeSnapshot(nilaiUsulan) || {};

        await tx.insert(usulan_perubahan).values({
          id,
          modul,
          record_id: recordId,
          record_label: recordLabel,
          nilai_lama: cleanOld,
          nilai_usulan: cleanNew,
          nilai_disetujui: null,
          status: 'Menunggu',
          pemohon_id: actor.id,
          pemohon_nama: actor.nama,
          peninjau_id: null,
          peninjau_nama: null,
          alasan_tolak: null,
          created_at: now,
          updated_at: now,
          diputuskan_pada: null,
        });

        await tx.insert(usulan_aktif_lock).values({
          lock_key: lockKey,
          proposal_id: id,
          modul,
          record_id: recordId,
          pemohon_id: actor.id,
          created_at: now,
        });

        await catatRiwayatTx(tx, {
          aktor_id: actor.id,
          aktor_nama: actor.nama,
          aksi: 'tambah',
          modul: 'usulan_perubahan',
          record_id: id,
          nilai_lama: cleanOld,
          nilai_baru: cleanNew,
          catatan: `Usulan ubah ${modul} (${recordLabel})`,
        });
      });

      dispatchWebPushSafe(
        { includeAdmins: true, excludeUserId: actor.id },
        {
          title: 'Usulan Perubahan Baru',
          body: `${actor.nama} mengajukan ubah ${modul} (${recordLabel})`,
          targetPage: 'usulan_perubahan',
          tag: `malahotspot-usulan-${id}`,
        }
      );

      res.status(201).json({ id });
    } catch (err) {
      sendRouteError(res, err, 'POST /api/usulan');
    }
  });

  router.post(
    '/usulan/:id/tarik',
    requireAuth,
    requireActiveStaff,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const id = String(req.params.id || '');
        const now = new Date();

        await db.transaction(async (tx) => {
          const rows = await tx
            .select()
            .from(usulan_perubahan)
            .where(eq(usulan_perubahan.id, id))
            .limit(1);
          const cur = rows[0];
          if (!cur) throw new DomainError(404, 'Usulan tidak ditemukan.');
          if (cur.status !== 'Menunggu') {
            throw new DomainError(400, 'Hanya usulan berstatus Menunggu yang dapat ditarik.');
          }
          if (cur.pemohon_id !== actor.id) {
            throw new DomainError(403, 'Hanya pemohon yang dapat menarik usulan miliknya.');
          }

          await tx
            .update(usulan_perubahan)
            .set({
              status: 'Ditarik',
              updated_at: now,
              diputuskan_pada: now,
            })
            .where(eq(usulan_perubahan.id, id));

          await tx
            .delete(usulan_aktif_lock)
            .where(eq(usulan_aktif_lock.lock_key, `${cur.modul}__${cur.record_id}`));

          await catatRiwayatTx(tx, {
            aktor_id: actor.id,
            aktor_nama: actor.nama,
            aksi: 'tarik',
            modul: 'usulan_perubahan',
            record_id: id,
            nilai_lama: { status: 'Menunggu' },
            nilai_baru: { status: 'Ditarik' },
            catatan: `Pemohon menarik usulan ${cur.record_label}`,
          });
        });

        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'POST /api/usulan/:id/tarik');
      }
    }
  );

  router.post(
    '/usulan/:id/putusan',
    requireAuth,
    requireActiveStaff,
    requireAdmin,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const id = String(req.params.id || '');
        const keputusan =
          req.body?.keputusan === 'Disetujui' || req.body?.keputusan === 'Ditolak'
            ? req.body.keputusan
            : null;
        const alasanTolak =
          typeof req.body?.alasan_tolak === 'string' ? req.body.alasan_tolak.trim() : '';

        if (!keputusan) throw new DomainError(400, 'Keputusan usulan tidak valid.');
        if (keputusan === 'Ditolak' && !alasanTolak) {
          throw new DomainError(400, 'Alasan penolakan wajib diisi.');
        }

        const now = new Date();
        await db.transaction(async (tx) => {
          const rows = await tx
            .select()
            .from(usulan_perubahan)
            .where(eq(usulan_perubahan.id, id))
            .limit(1);
          const cur = rows[0];
          if (!cur) throw new DomainError(404, 'Usulan tidak ditemukan.');
          if (cur.status !== 'Menunggu') {
            throw new DomainError(400, 'Usulan ini sudah diputuskan sebelumnya.');
          }

          const rawValues =
            req.body?.nilai_disetujui && typeof req.body.nilai_disetujui === 'object'
              ? req.body.nilai_disetujui
              : cur.nilai_usulan;
          const finalValues = sanitizeSnapshot(rawValues) || {};

          if (keputusan === 'Disetujui') {
            const strategy = getUsulanStrategy(cur.modul);
            if (strategy) {
              await strategy.applyApproval({
                tx,
                recordId: cur.record_id,
                finalValues,
                actor,
                now,
              });
            }
          }

          await tx
            .update(usulan_perubahan)
            .set({
              status: keputusan,
              nilai_disetujui: keputusan === 'Disetujui' ? finalValues : null,
              peninjau_id: actor.id,
              peninjau_nama: actor.nama,
              alasan_tolak: keputusan === 'Ditolak' ? alasanTolak : null,
              updated_at: now,
              diputuskan_pada: now,
            })
            .where(eq(usulan_perubahan.id, id));

          await tx
            .delete(usulan_aktif_lock)
            .where(eq(usulan_aktif_lock.lock_key, `${cur.modul}__${cur.record_id}`));

          await catatRiwayatTx(tx, {
            aktor_id: actor.id,
            aktor_nama: actor.nama,
            aksi: keputusan === 'Disetujui' ? 'setujui' : 'tolak',
            modul: 'usulan_perubahan',
            record_id: id,
            nilai_lama: cur.nilai_lama,
            nilai_baru:
              keputusan === 'Disetujui' ? finalValues : { alasan_tolak: alasanTolak },
            catatan:
              keputusan === 'Disetujui'
                ? `Admin menyetujui usulan pada ${cur.modul} (${cur.record_label})`
                : `Admin menolak usulan: ${alasanTolak}`,
          });
        });

        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'POST /api/usulan/:id/putusan');
      }
    }
  );

  return router;
}
