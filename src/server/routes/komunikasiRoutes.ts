import crypto from 'node:crypto';
import { Router } from 'express';
import { and, asc, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  komentar_tugas,
  laporan_developer,
  layanan_gangguan,
  pemasangan,
  pengumuman,
  perbaikan,
  pesan_langsung,
  users,
} from '../../db/schema.ts';
import {
  requireActiveStaff,
  requireAdmin,
  requireAuth,
  type AuthRequest,
} from '../../middleware/auth.ts';
import { catatRiwayatTx, DomainError, getWitaParts } from '../helpers.ts';
import { setArchiveStateTx } from '../services/archiveEntityTx.ts';
import { developerMailer } from '../services/developerReportMailer.ts';
import { dispatchWebPushSafe } from '../webPush.ts';
import { isDeveloperReviewer, sendRouteError, TEN_MINUTES_MS } from './common.ts';

const KATEGORI_LAPORAN_SET = new Set(['Bug / Error', 'Saran Fitur', 'Kendala Akun', 'Lainnya']);
const STATUS_LAPORAN_SET = new Set(['Baru', 'Diproses', 'Selesai']);

async function resolveTaskParticipants(
  modul: string,
  referensiId: string
): Promise<string[] | null> {
  if (modul === 'layanan_gangguan') {
    const rows = await db
      .select()
      .from(layanan_gangguan)
      .where(eq(layanan_gangguan.id, referensiId))
      .limit(1);
    const r = rows[0];
    if (!r) return null;
    return [r.ditugaskan_ke_id, r.teknisi_pendamping_id].filter(Boolean) as string[];
  }
  if (modul === 'perbaikan') {
    const rows = await db.select().from(perbaikan).where(eq(perbaikan.id, referensiId)).limit(1);
    const r = rows[0];
    if (!r) return null;
    return [r.teknisi_id, r.teknisi_pendamping_id].filter(Boolean) as string[];
  }
  if (modul === 'pemasangan') {
    const rows = await db
      .select()
      .from(pemasangan)
      .where(eq(pemasangan.id, referensiId))
      .limit(1);
    const r = rows[0];
    if (!r) return null;
    return [r.ditugaskan_ke_id, r.teknisi_pendamping_id].filter(Boolean) as string[];
  }
  return null;
}

export function createKomunikasiRouter(): Router {
  const router = Router();

  // ==================== KOMENTAR TUGAS ====================
  router.get('/komentar-tugas', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const modul = typeof req.query?.modul === 'string' ? req.query.modul : '';
      const refId = typeof req.query?.referensi_id === 'string' ? req.query.referensi_id : '';
      if (!['layanan_gangguan', 'perbaikan', 'pemasangan'].includes(modul) || !refId) {
        throw new DomainError(400, 'Parameter tugas tidak valid.');
      }

      const participants = await resolveTaskParticipants(modul, refId);
      if (!participants) {
        throw new DomainError(404, 'Data tugas terkait tidak ditemukan.');
      }
      if (actor.role !== 'admin' && !participants.includes(actor.id)) {
        throw new DomainError(403, 'Komentar tugas hanya dapat diakses Admin dan teknisi terkait.');
      }

      const rows = await db
        .select()
        .from(komentar_tugas)
        .where(
          and(eq(komentar_tugas.modul_referensi, modul), eq(komentar_tugas.referensi_id, refId))
        )
        .orderBy(asc(komentar_tugas.created_at));

      res.json({ items: rows });
    } catch (err) {
      sendRouteError(res, err, 'GET /api/komentar-tugas');
    }
  });

  router.post('/komentar-tugas', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const modul =
        typeof req.body?.modul_referensi === 'string' ? req.body.modul_referensi : '';
      const refId = typeof req.body?.referensi_id === 'string' ? req.body.referensi_id : '';
      const isi = typeof req.body?.isi === 'string' ? req.body.isi.trim() : '';
      const foto = typeof req.body?.foto === 'string' ? req.body.foto || null : null;
      const fotoPath = typeof req.body?.foto_path === 'string' ? req.body.foto_path || null : null;

      if (!['layanan_gangguan', 'perbaikan', 'pemasangan'].includes(modul) || !refId) {
        throw new DomainError(400, 'Referensi tugas tidak valid.');
      }
      if (!isi && !foto) {
        throw new DomainError(400, 'Isi komentar atau foto wajib disertakan.');
      }

      const participants = await resolveTaskParticipants(modul, refId);
      if (!participants) {
        throw new DomainError(404, 'Data tugas terkait tidak ditemukan.');
      }
      if (actor.role !== 'admin' && !participants.includes(actor.id)) {
        throw new DomainError(
          403,
          'Komentar tugas hanya dapat dikirim oleh Admin dan teknisi terkait.'
        );
      }

      const id = crypto.randomUUID();
      const now = new Date();

      await db.transaction(async (tx) => {
        await tx.insert(komentar_tugas).values({
          id,
          modul_referensi: modul,
          referensi_id: refId,
          isi,
          foto,
          foto_path: fotoPath,
          pengirim_id: actor.id,
          pengirim_nama: actor.nama,
          teknisi_terkait_ids: participants,
          created_at: now,
          updated_at: now,
        });

        await catatRiwayatTx(tx, {
          aktor_id: actor.id,
          aktor_nama: actor.nama,
          aksi: 'tambah',
          modul: 'komentar_tugas',
          record_id: id,
          nilai_baru: { modul_referensi: modul, referensi_id: refId },
        });
      });

      res.status(201).json({ id });
    } catch (err) {
      sendRouteError(res, err, 'POST /api/komentar-tugas');
    }
  });

  router.patch(
    '/komentar-tugas/:id',
    requireAuth,
    requireActiveStaff,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const id = String(req.params.id || '');
        const isi = typeof req.body?.isi === 'string' ? req.body.isi.trim() : '';

        await db.transaction(async (tx) => {
          const rows = await tx
            .select()
            .from(komentar_tugas)
            .where(eq(komentar_tugas.id, id))
            .limit(1);
          const cur = rows[0];
          if (!cur) throw new DomainError(404, 'Komentar tidak ditemukan.');
          if (cur.pengirim_id !== actor.id) {
            throw new DomainError(403, 'Hanya pengirim yang dapat mengedit komentarnya.');
          }
          if (Date.now() - cur.created_at.getTime() > TEN_MINUTES_MS) {
            throw new DomainError(403, 'Batas waktu edit komentar (10 menit) sudah berakhir.');
          }
          if (!isi && !cur.foto) {
            throw new DomainError(400, 'Isi komentar tidak boleh kosong.');
          }

          await tx
            .update(komentar_tugas)
            .set({ isi, updated_at: new Date() })
            .where(eq(komentar_tugas.id, id));

          await catatRiwayatTx(tx, {
            aktor_id: actor.id,
            aktor_nama: actor.nama,
            aksi: 'ubah',
            modul: 'komentar_tugas',
            record_id: id,
          });
        });

        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'PATCH /api/komentar-tugas/:id');
      }
    }
  );

  router.delete(
    '/komentar-tugas/:id',
    requireAuth,
    requireActiveStaff,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const id = String(req.params.id || '');
        let fotoPath: string | null = null;

        await db.transaction(async (tx) => {
          const rows = await tx
            .select()
            .from(komentar_tugas)
            .where(eq(komentar_tugas.id, id))
            .limit(1);
          const cur = rows[0];
          if (!cur) throw new DomainError(404, 'Komentar tidak ditemukan.');
          if (cur.pengirim_id !== actor.id) {
            throw new DomainError(403, 'Hanya pengirim yang dapat menghapus komentarnya.');
          }
          if (Date.now() - cur.created_at.getTime() > TEN_MINUTES_MS) {
            throw new DomainError(403, 'Batas waktu hapus komentar (10 menit) sudah berakhir.');
          }
          fotoPath = cur.foto_path ?? null;

          await tx.delete(komentar_tugas).where(eq(komentar_tugas.id, id));
          await catatRiwayatTx(tx, {
            aktor_id: actor.id,
            aktor_nama: actor.nama,
            aksi: 'hapus',
            modul: 'komentar_tugas',
            record_id: id,
          });
        });

        res.json({ ok: true, foto_path: fotoPath });
      } catch (err) {
        sendRouteError(res, err, 'DELETE /api/komentar-tugas/:id');
      }
    }
  );

  // ==================== PESAN LANGSUNG ====================
  router.get('/pesan', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const isAdmin = actor.role === 'admin';
      const rows = isAdmin
        ? await db.select().from(pesan_langsung).orderBy(desc(pesan_langsung.created_at))
        : await db
            .select()
            .from(pesan_langsung)
            .where(
              or(
                eq(pesan_langsung.pengirim_id, actor.id),
                eq(pesan_langsung.penerima_id, actor.id)
              )
            )
            .orderBy(desc(pesan_langsung.created_at));
      res.json({ items: rows });
    } catch (err) {
      sendRouteError(res, err, 'GET /api/pesan');
    }
  });

  router.post('/pesan', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const penerimaId =
        typeof req.body?.penerima_id === 'string' ? req.body.penerima_id.trim() : '';
      const isi = typeof req.body?.isi === 'string' ? req.body.isi.trim() : '';
      const foto = typeof req.body?.foto === 'string' ? req.body.foto || null : null;
      const fotoPath = typeof req.body?.foto_path === 'string' ? req.body.foto_path || null : null;

      if (!penerimaId || penerimaId === actor.id) {
        throw new DomainError(400, 'Pilih penerima pesan yang valid.');
      }
      if (!isi && !foto) {
        throw new DomainError(400, 'Tulis pesan atau lampirkan gambar terlebih dahulu.');
      }

      const id = crypto.randomUUID();
      const now = new Date();

      const createdMessage = await db.transaction(async (tx) => {
        const targetRows = await tx
          .select({ id: users.id, nama: users.nama })
          .from(users)
          .where(and(eq(users.id, penerimaId), eq(users.aktif, true)))
          .limit(1);
        const targetUser = targetRows[0];
        if (!targetUser) {
          throw new DomainError(404, 'Pengguna tujuan tidak ditemukan atau nonaktif.');
        }

        const participants = [actor.id, targetUser.id].sort();
        const percakapanId = participants.join('__');

        const record = {
          id,
          percakapan_id: percakapanId,
          partisipan_ids: participants,
          pengirim_id: actor.id,
          pengirim_nama: actor.nama,
          penerima_id: targetUser.id,
          penerima_nama: targetUser.nama,
          isi,
          foto,
          foto_path: fotoPath,
          dibaca_pada: null,
          created_at: now,
          updated_at: now,
        };

        await tx.insert(pesan_langsung).values(record);

        await catatRiwayatTx(tx, {
          aktor_id: actor.id,
          aktor_nama: actor.nama,
          aksi: 'tambah',
          modul: 'pesan_langsung',
          record_id: id,
          nilai_baru: { penerima_nama: targetUser.nama },
        });

        return record;
      });

      dispatchWebPushSafe(
        { userIds: [penerimaId] },
        {
          title: `Pesan dari ${actor.nama}`,
          body: isi ? isi.slice(0, 100) : 'Mengirim foto lampiran',
          targetPage: 'pesan',
          senderId: actor.id,
          tag: `malahotspot-pesan-${actor.id}`,
        }
      );

      res.status(201).json({ id, message: createdMessage });
    } catch (err) {
      sendRouteError(res, err, 'POST /api/pesan');
    }
  });

  router.post(
    '/pesan/mark-read',
    requireAuth,
    requireActiveStaff,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const ids = Array.isArray(req.body?.ids)
          ? req.body.ids.filter((x: unknown): x is string => typeof x === 'string' && x.length > 0)
          : [];
        if (ids.length === 0) {
          res.json({ ok: true, updated: 0 });
          return;
        }
        const now = new Date();
        await db
          .update(pesan_langsung)
          .set({ dibaca_pada: now })
          .where(
            and(
              inArray(pesan_langsung.id, ids.slice(0, 200)),
              eq(pesan_langsung.penerima_id, actor.id),
              isNull(pesan_langsung.dibaca_pada)
            )
          );

        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'POST /api/pesan/mark-read');
      }
    }
  );

  router.patch('/pesan/:id', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const id = String(req.params.id || '');
      const isi = typeof req.body?.isi === 'string' ? req.body.isi.trim() : '';

      await db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(pesan_langsung)
          .where(eq(pesan_langsung.id, id))
          .limit(1);
        const cur = rows[0];
        if (!cur) throw new DomainError(404, 'Pesan tidak ditemukan.');
        if (cur.pengirim_id !== actor.id) {
          throw new DomainError(403, 'Hanya pengirim yang dapat mengedit pesannya.');
        }
        if (Date.now() - cur.created_at.getTime() > TEN_MINUTES_MS) {
          throw new DomainError(403, 'Batas waktu edit pesan (10 menit) sudah berakhir.');
        }
        if (!isi && !cur.foto) {
          throw new DomainError(400, 'Isi pesan tidak boleh kosong.');
        }

        await tx
          .update(pesan_langsung)
          .set({ isi, updated_at: new Date() })
          .where(eq(pesan_langsung.id, id));

        await catatRiwayatTx(tx, {
          aktor_id: actor.id,
          aktor_nama: actor.nama,
          aksi: 'ubah',
          modul: 'pesan_langsung',
          record_id: id,
        });
      });

      res.json({ ok: true });
    } catch (err) {
      sendRouteError(res, err, 'PATCH /api/pesan/:id');
    }
  });

  router.delete('/pesan/:id', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const id = String(req.params.id || '');
      let fotoPath: string | null = null;

      await db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(pesan_langsung)
          .where(eq(pesan_langsung.id, id))
          .limit(1);
        const cur = rows[0];
        if (!cur) throw new DomainError(404, 'Pesan tidak ditemukan.');
        if (cur.pengirim_id !== actor.id) {
          throw new DomainError(403, 'Hanya pengirim yang dapat menghapus pesannya.');
        }
        if (Date.now() - cur.created_at.getTime() > TEN_MINUTES_MS) {
          throw new DomainError(403, 'Batas waktu hapus pesan (10 menit) sudah berakhir.');
        }
        fotoPath = cur.foto_path ?? null;

        await tx.delete(pesan_langsung).where(eq(pesan_langsung.id, id));
        await catatRiwayatTx(tx, {
          aktor_id: actor.id,
          aktor_nama: actor.nama,
          aksi: 'hapus',
          modul: 'pesan_langsung',
          record_id: id,
        });
      });

      res.json({ ok: true, foto_path: fotoPath });
    } catch (err) {
      sendRouteError(res, err, 'DELETE /api/pesan/:id');
    }
  });

  // ==================== PENGUMUMAN ====================
  router.post(
    '/pengumuman',
    requireAuth,
    requireActiveStaff,
    requireAdmin,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const judul = typeof req.body?.judul === 'string' ? req.body.judul.trim() : '';
        const isi = typeof req.body?.isi === 'string' ? req.body.isi.trim() : '';
        const foto = typeof req.body?.foto === 'string' ? req.body.foto || null : null;
        const fotoPath =
          typeof req.body?.foto_path === 'string' ? req.body.foto_path || null : null;

        if (!judul || !isi) {
          throw new DomainError(400, 'Judul dan isi pengumuman wajib diisi.');
        }

        const id = crypto.randomUUID();
        const now = new Date();
        await db.transaction(async (tx) => {
          await tx.insert(pengumuman).values({
            id,
            judul,
            isi,
            foto,
            foto_path: fotoPath,
            pembuat_id: actor.id,
            pembuat_nama: actor.nama,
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
            modul: 'pengumuman',
            record_id: id,
            nilai_baru: { judul },
          });
        });

        dispatchWebPushSafe(
          { includeAllActive: true, excludeUserId: actor.id },
          {
            title: 'Pengumuman Baru',
            body: judul,
            targetPage: 'pengumuman',
            tag: `malahotspot-pengumuman-${id}`,
          }
        );

        res.status(201).json({ id });
      } catch (err) {
        sendRouteError(res, err, 'POST /api/pengumuman');
      }
    }
  );

  router.patch(
    '/pengumuman/:id',
    requireAuth,
    requireActiveStaff,
    requireAdmin,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const id = String(req.params.id || '');
        const judul = typeof req.body?.judul === 'string' ? req.body.judul.trim() : '';
        const isi = typeof req.body?.isi === 'string' ? req.body.isi.trim() : '';
        if (!judul || !isi) {
          throw new DomainError(400, 'Judul dan isi pengumuman wajib diisi.');
        }

        await db.transaction(async (tx) => {
          const rows = await tx.select().from(pengumuman).where(eq(pengumuman.id, id)).limit(1);
          const cur = rows[0];
          if (!cur) throw new DomainError(404, 'Pengumuman tidak ditemukan.');
          if (Date.now() - cur.created_at.getTime() > TEN_MINUTES_MS) {
            throw new DomainError(
              403,
              'Batas waktu edit isi pengumuman (10 menit) sudah berakhir.'
            );
          }

          const foto = 'foto' in (req.body || {}) ? req.body.foto || null : cur.foto;
          const fotoPath =
            'foto_path' in (req.body || {}) ? req.body.foto_path || null : cur.foto_path;

          await tx
            .update(pengumuman)
            .set({
              judul,
              isi,
              foto,
              foto_path: fotoPath,
              updated_at: new Date(),
            })
            .where(eq(pengumuman.id, id));

          await catatRiwayatTx(tx, {
            aktor_id: actor.id,
            aktor_nama: actor.nama,
            aksi: 'ubah',
            modul: 'pengumuman',
            record_id: id,
            nilai_lama: { judul: cur.judul },
            nilai_baru: { judul },
          });
        });

        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'PATCH /api/pengumuman/:id');
      }
    }
  );

  router.patch(
    '/pengumuman/:id/archive',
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
            table: pengumuman,
            id,
            modul: 'pengumuman',
            notFoundMessage: 'Pengumuman tidak ditemukan.',
            nextArchived,
            actor,
          });
        });

        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'PATCH /api/pengumuman/:id/archive');
      }
    }
  );

  router.delete(
    '/pengumuman/:id',
    requireAuth,
    requireActiveStaff,
    requireAdmin,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const id = String(req.params.id || '');
        let fotoPath: string | null = null;

        await db.transaction(async (tx) => {
          const rows = await tx.select().from(pengumuman).where(eq(pengumuman.id, id)).limit(1);
          const cur = rows[0];
          if (!cur) throw new DomainError(404, 'Pengumuman tidak ditemukan.');
          if (Date.now() - cur.created_at.getTime() > TEN_MINUTES_MS) {
            throw new DomainError(403, 'Batas waktu hapus pengumuman (10 menit) sudah berakhir.');
          }
          fotoPath = cur.foto_path ?? null;

          await tx.delete(pengumuman).where(eq(pengumuman.id, id));
          await catatRiwayatTx(tx, {
            aktor_id: actor.id,
            aktor_nama: actor.nama,
            aksi: 'hapus',
            modul: 'pengumuman',
            record_id: id,
            nilai_lama: { judul: cur.judul },
          });
        });

        res.json({ ok: true, foto_path: fotoPath });
      } catch (err) {
        sendRouteError(res, err, 'DELETE /api/pengumuman/:id');
      }
    }
  );

  // ==================== LAPORAN & SARAN KE DEVELOPER ====================
  router.get('/laporan-developer', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
    try {
      const staff = req.staffProfile!;
      const canSeeAll = isDeveloperReviewer(staff);

      const items = canSeeAll
        ? await db
            .select()
            .from(laporan_developer)
            .orderBy(desc(laporan_developer.created_at))
            .limit(200)
        : await db
            .select()
            .from(laporan_developer)
            .where(eq(laporan_developer.pengirim_id, staff.id))
            .orderBy(desc(laporan_developer.created_at))
            .limit(100);

      res.json({
        items,
        developerEmail: developerMailer.getTargetEmail(),
        canManageAll: canSeeAll,
      });
    } catch (err) {
      sendRouteError(res, err, 'GET /api/laporan-developer');
    }
  });

  router.post(
    '/laporan-developer',
    requireAuth,
    requireActiveStaff,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const kategoriRaw = typeof req.body?.kategori === 'string' ? req.body.kategori.trim() : '';
        const kategori = KATEGORI_LAPORAN_SET.has(kategoriRaw) ? kategoriRaw : 'Lainnya';
        const subjek = typeof req.body?.subjek === 'string' ? req.body.subjek.trim() : '';
        const pesan = typeof req.body?.pesan === 'string' ? req.body.pesan.trim() : '';
        const halamanTerkait =
          typeof req.body?.halaman_terkait === 'string'
            ? req.body.halaman_terkait.trim().slice(0, 100) || null
            : null;
        const lampiranUrlRaw =
          typeof req.body?.lampiran_url === 'string' ? req.body.lampiran_url.trim() : '';
        const lampiranPath =
          typeof req.body?.lampiran_path === 'string'
            ? req.body.lampiran_path.trim().slice(0, 300) || null
            : null;

        if (subjek.length < 3 || subjek.length > 160) {
          throw new DomainError(400, 'Subjek wajib diisi (3 hingga 160 karakter).');
        }
        if (pesan.length < 5 || pesan.length > 4000) {
          throw new DomainError(400, 'Isi laporan/saran wajib diisi (5 hingga 4000 karakter).');
        }
        if (
          lampiranUrlRaw &&
          !lampiranUrlRaw.startsWith('https://') &&
          !lampiranUrlRaw.startsWith('/api/media/')
        ) {
          throw new DomainError(400, 'URL lampiran tidak valid.');
        }

        const id =
          typeof req.body?.id === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(req.body.id.trim())
            ? req.body.id.trim()
            : crypto.randomUUID();
        const now = new Date();
        const lampiranUrl = lampiranUrlRaw ? lampiranUrlRaw.slice(0, 1000) : null;

        await db.transaction(async (tx) => {
          await tx.insert(laporan_developer).values({
            id,
            kategori,
            subjek,
            pesan,
            halaman_terkait: halamanTerkait,
            lampiran_url: lampiranUrl,
            lampiran_path: lampiranPath,
            pengirim_id: actor.id,
            pengirim_nama: actor.nama,
            pengirim_email: actor.email,
            pengirim_role: actor.role,
            status: 'Baru',
            catatan_developer: null,
            email_terkirim: false,
            created_at: now,
            updated_at: now,
          });
          await catatRiwayatTx(tx, {
            aktor_id: actor.id,
            aktor_nama: actor.nama,
            aksi: 'tambah',
            modul: 'laporan_developer',
            record_id: id,
            nilai_baru: { kategori, subjek, halaman_terkait: halamanTerkait },
          });
        });

        const emailSent = await developerMailer.sendReport({
          id,
          kategori,
          subjek,
          pesan,
          halaman_terkait: halamanTerkait,
          lampiran_url: lampiranUrl,
          pengirim_nama: actor.nama,
          pengirim_email: actor.email,
          pengirim_role: actor.role,
          waktuWita: getWitaParts().waktuLengkapWita,
        });

        if (emailSent) {
          await db
            .update(laporan_developer)
            .set({ email_terkirim: true, updated_at: new Date() })
            .where(eq(laporan_developer.id, id));
        }

        const rows = await db
          .select()
          .from(laporan_developer)
          .where(eq(laporan_developer.id, id))
          .limit(1);

        res.status(201).json({
          item: rows[0],
          emailSent,
          developerEmail: developerMailer.getTargetEmail(),
        });
      } catch (err) {
        sendRouteError(res, err, 'POST /api/laporan-developer');
      }
    }
  );

  router.patch(
    '/laporan-developer/:id/status',
    requireAuth,
    requireActiveStaff,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        if (!isDeveloperReviewer(actor)) {
          throw new DomainError(403, 'Hanya admin/developer yang dapat mengubah status laporan.');
        }

        const id = String(req.params.id || '');
        const statusRaw = typeof req.body?.status === 'string' ? req.body.status.trim() : '';
        if (!STATUS_LAPORAN_SET.has(statusRaw)) {
          throw new DomainError(400, 'Status laporan tidak valid.');
        }
        const catatan =
          typeof req.body?.catatan_developer === 'string'
            ? req.body.catatan_developer.trim().slice(0, 1000) || null
            : null;

        const updated = await db.transaction(async (tx) => {
          const curRows = await tx
            .select()
            .from(laporan_developer)
            .where(eq(laporan_developer.id, id))
            .limit(1);
          const cur = curRows[0];
          if (!cur) throw new DomainError(404, 'Laporan tidak ditemukan.');

          const now = new Date();
          await tx
            .update(laporan_developer)
            .set({ status: statusRaw, catatan_developer: catatan, updated_at: now })
            .where(eq(laporan_developer.id, id));

          await catatRiwayatTx(tx, {
            aktor_id: actor.id,
            aktor_nama: actor.nama,
            aksi: 'ubah',
            modul: 'laporan_developer',
            record_id: id,
            nilai_lama: { status: cur.status, catatan_developer: cur.catatan_developer },
            nilai_baru: { status: statusRaw, catatan_developer: catatan },
          });

          return { ...cur, status: statusRaw, catatan_developer: catatan, updated_at: now };
        });

        res.json({ item: updated });
      } catch (err) {
        sendRouteError(res, err, 'PATCH /api/laporan-developer/:id/status');
      }
    }
  );

  router.delete(
    '/laporan-developer/:id',
    requireAuth,
    requireActiveStaff,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const id = String(req.params.id || '');

        const deleted = await db.transaction(async (tx) => {
          const curRows = await tx
            .select()
            .from(laporan_developer)
            .where(eq(laporan_developer.id, id))
            .limit(1);
          const cur = curRows[0];
          if (!cur) throw new DomainError(404, 'Laporan tidak ditemukan.');

          const canDelete =
            isDeveloperReviewer(actor) || (cur.pengirim_id === actor.id && cur.status === 'Baru');
          if (!canDelete) {
            throw new DomainError(403, 'Anda tidak memiliki izin menghapus laporan ini.');
          }

          await tx.delete(laporan_developer).where(eq(laporan_developer.id, id));
          await catatRiwayatTx(tx, {
            aktor_id: actor.id,
            aktor_nama: actor.nama,
            aksi: 'ubah',
            modul: 'laporan_developer',
            record_id: id,
            nilai_lama: { kategori: cur.kategori, subjek: cur.subjek },
            catatan: 'Laporan developer dihapus',
          });

          return cur;
        });

        res.json({ ok: true, lampiran_path: deleted.lampiran_path || null });
      } catch (err) {
        sendRouteError(res, err, 'DELETE /api/laporan-developer/:id');
      }
    }
  );

  return router;
}
