import crypto from 'node:crypto';
import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { layanan_gangguan, pelanggan, pemasangan, perbaikan, users } from '../../db/schema.ts';
import {
  requireActiveStaff,
  requireAdmin,
  requireAuth,
  type AuthRequest,
} from '../../middleware/auth.ts';
import {
  autoCatatAbsenDariTugasTx,
  autoCatatLemburDariTugasTx,
  catatRiwayatTx,
  DomainError,
  getAppSettingsFromDb,
  getWitaParts,
  simpanPemasanganDenganSinkronTx,
  simpanPerbaikanDenganSinkronTx,
  type AutoLemburResult,
  type LowStockAlertItem,
} from '../helpers.ts';
import {
  formatKeluhanTemplate,
  isPlaceholderPhoneValue,
  parseStructuredKeluhan,
} from '../../utils/keluhanFormat.ts';
import { setArchiveStateTx } from '../services/archiveEntityTx.ts';
import { dispatchWebPushSafe } from '../webPush.ts';
import { notifyLowStockAlerts, parseOldDeviceUpdates, sendRouteError } from './common.ts';

export function createOperasiRouter(): Router {
  const router = Router();

  // ==================== LAYANAN GANGGUAN ====================
  router.post('/layanan-gangguan', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const isAdmin = actor.role === 'admin';
      const pelangganId =
        typeof req.body?.pelanggan_id === 'string' ? req.body.pelanggan_id.trim() : '';
      const rawKeluhan = typeof req.body?.keluhan === 'string' ? req.body.keluhan.trim() : '';
      if (!rawKeluhan) {
        throw new DomainError(400, 'Keluhan wajib diisi.');
      }

      const parsedKeluhan = parseStructuredKeluhan(rawKeluhan);
      if (parsedKeluhan.hasStructuredFields && !parsedKeluhan.keluhan) {
        throw new DomainError(400, 'Isi baris "keluhan : ..." pada laporan gangguan.');
      }
      if (!pelangganId && !parsedKeluhan.nama) {
        throw new DomainError(
          400,
          'Pilih pelanggan yang sudah ada atau isi baris "nama : ..." pada format keluhan.'
        );
      }

      const id = crypto.randomUUID();
      const now = new Date();

      const txResult = await db.transaction(async (tx) => {
        let cust: typeof pelanggan.$inferSelect | undefined;
        let createdCustomer: typeof pelanggan.$inferSelect | null = null;

        if (pelangganId) {
          const custRows = await tx
            .select()
            .from(pelanggan)
            .where(eq(pelanggan.id, pelangganId))
            .limit(1);
          cust = custRows[0];
          if (!cust || cust.diarsipkan) {
            throw new DomainError(400, 'Pilih pelanggan aktif yang valid.');
          }
        } else {
          const targetNameLower = parsedKeluhan.nama.trim().toLowerCase();
          const activeCustRows = await tx
            .select()
            .from(pelanggan)
            .where(eq(pelanggan.diarsipkan, false));
          const sameNameCandidates = activeCustRows.filter(
            (p) => p.nama.trim().toLowerCase() === targetNameLower
          );
          const phoneProvided = !isPlaceholderPhoneValue(parsedKeluhan.nomer);
          const matchedExisting = phoneProvided
            ? sameNameCandidates.find(
                (p) => p.nowa.trim().toLowerCase() === parsedKeluhan.nomer.trim().toLowerCase()
              )
            : sameNameCandidates[0];

          if (matchedExisting) {
            cust = matchedExisting;
          } else {
            const newCustId = crypto.randomUUID();
            const newCustomerRow: typeof pelanggan.$inferInsert = {
              id: newCustId,
              nama: parsedKeluhan.nama.trim(),
              nowa: parsedKeluhan.nomer.trim() || '-',
              sn_perangkat: null,
              koneksi: null,
              vlan: null,
              teknisi_id: null,
              teknisi_nama: null,
              odp_id: null,
              odp_nama: null,
              port_odp: null,
              link_maps: null,
              keterangan_lokasi: parsedKeluhan.alamat.trim() || null,
              foto_rumah: null,
              foto_rumah_path: null,
              diarsipkan: false,
              diarsipkan_oleh: null,
              diarsipkan_pada: null,
              created_at: now,
              updated_at: now,
            };
            await tx.insert(pelanggan).values(newCustomerRow);
            await catatRiwayatTx(tx, {
              aktor_id: actor.id,
              aktor_nama: actor.nama,
              aksi: 'tambah',
              modul: 'pelanggan',
              record_id: newCustId,
              nilai_baru: {
                nama: newCustomerRow.nama,
                nowa: newCustomerRow.nowa,
                keterangan_lokasi: newCustomerRow.keterangan_lokasi,
              },
              catatan: 'Otomatis masuk ke data pelanggan dari laporan layanan gangguan',
            });
            cust = newCustomerRow as typeof pelanggan.$inferSelect;
            createdCustomer = cust;
          }
        }

        const finalKeluhan = parsedKeluhan.hasStructuredFields
          ? formatKeluhanTemplate({
              nama: parsedKeluhan.nama || cust.nama,
              alamat: parsedKeluhan.alamat || cust.keterangan_lokasi || '',
              nomer: parsedKeluhan.nomer || cust.nowa || '',
              keluhan: parsedKeluhan.keluhan,
            })
          : rawKeluhan;

        const ditugaskanId =
          isAdmin && typeof req.body?.ditugaskan_ke_id === 'string' && req.body.ditugaskan_ke_id
            ? req.body.ditugaskan_ke_id
            : null;
        const pendampingId =
          isAdmin &&
          typeof req.body?.teknisi_pendamping_id === 'string' &&
          req.body.teknisi_pendamping_id
            ? req.body.teknisi_pendamping_id
            : null;

        let mainName: string | null = null;
        let partnerName: string | null = null;
        if (ditugaskanId) {
          const u = await tx
            .select({ nama: users.nama })
            .from(users)
            .where(eq(users.id, ditugaskanId))
            .limit(1);
          mainName = u[0]?.nama ?? null;
        }
        if (pendampingId) {
          const u = await tx
            .select({ nama: users.nama })
            .from(users)
            .where(eq(users.id, pendampingId))
            .limit(1);
          partnerName = u[0]?.nama ?? null;
        }

        const status =
          isAdmin &&
          (req.body?.status === 'Baru' ||
            req.body?.status === 'Diproses' ||
            req.body?.status === 'Selesai')
            ? req.body.status
            : 'Baru';

        await tx.insert(layanan_gangguan).values({
          id,
          pelanggan_id: cust.id,
          pelanggan_nama: cust.nama,
          keluhan: finalKeluhan,
          status,
          ditugaskan_ke_id: ditugaskanId,
          ditugaskan_ke_nama: mainName,
          teknisi_pendamping_id: pendampingId,
          teknisi_pendamping_nama: partnerName,
          diambil_pada: null,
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
          modul: 'layanan_gangguan',
          record_id: id,
          nilai_baru: { pelanggan_nama: cust.nama, keluhan: finalKeluhan },
        });

        return {
          custNama: cust.nama,
          finalKeluhan,
          status,
          ditugaskanId,
          pendampingId,
          createdCustomer,
        };
      });

      dispatchWebPushSafe(
        { includeAdmins: true, excludeUserId: actor.id },
        {
          title: 'Laporan Gangguan Baru',
          body: `${txResult.custNama} · ${parsedKeluhan.keluhan.slice(0, 90)}`,
          targetPage: 'layanan_gangguan',
          tag: `malahotspot-gangguan-${id}`,
        }
      );
      if (txResult.ditugaskanId || txResult.pendampingId) {
        dispatchWebPushSafe(
          {
            userIds: [txResult.ditugaskanId, txResult.pendampingId],
            excludeUserId: actor.id,
          },
          {
            title: 'Tugas Gangguan Untuk Anda',
            body: `${txResult.custNama} · Status: ${txResult.status}`,
            targetPage: 'tugas_saya',
            tag: `malahotspot-gangguan-${id}`,
          }
        );
      }

      res.status(201).json({ id, createdCustomer: txResult.createdCustomer });
    } catch (err) {
      sendRouteError(res, err, 'POST /api/layanan-gangguan');
    }
  });

  router.post(
    '/layanan-gangguan/:id/ambil-tugas',
    requireAuth,
    requireActiveStaff,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const gangguanId = String(req.params.id || '');
        const settings = await getAppSettingsFromDb();
        const todayWita = getWitaParts().tanggalWita;

        const result = await db.transaction(async (tx) => {
          const gRows = await tx
            .select()
            .from(layanan_gangguan)
            .where(eq(layanan_gangguan.id, gangguanId))
            .limit(1);
          const gData = gRows[0];
          if (!gData) {
            throw new DomainError(404, 'Data layanan gangguan tidak ditemukan.');
          }
          if (gData.diarsipkan) {
            throw new DomainError(400, 'Data layanan gangguan sudah diarsipkan.');
          }
          if (gData.ditugaskan_ke_id && gData.ditugaskan_ke_id !== actor.id) {
            throw new DomainError(409, 'Tugas gangguan ini sudah ditugaskan ke teknisi lain.');
          }

          const existingPerbaikan = await tx
            .select({ id: perbaikan.id })
            .from(perbaikan)
            .where(eq(perbaikan.gangguan_id, gangguanId))
            .limit(1);

          const targetPerbaikanId = existingPerbaikan[0]?.id || crypto.randomUUID();
          const now = new Date();

          if (!gData.ditugaskan_ke_id || gData.status === 'Baru') {
            await tx
              .update(layanan_gangguan)
              .set({
                ditugaskan_ke_id: actor.id,
                ditugaskan_ke_nama: actor.nama,
                status: 'Diproses',
                diambil_pada: gData.diambil_pada ?? now,
                updated_at: now,
              })
              .where(eq(layanan_gangguan.id, gangguanId));
          }

          if (existingPerbaikan.length === 0) {
            await tx.insert(perbaikan).values({
              id: targetPerbaikanId,
              gangguan_id: gangguanId,
              pelanggan_id: gData.pelanggan_id,
              pelanggan_nama: gData.pelanggan_nama,
              tanggal: todayWita,
              teknisi_id: actor.id,
              teknisi_nama: actor.nama,
              teknisi_pendamping_id: gData.teknisi_pendamping_id ?? null,
              teknisi_pendamping_nama: gData.teknisi_pendamping_nama ?? null,
              tindakan: `Tindak lanjut gangguan: ${gData.keluhan}`,
              status: 'Diproses',
              foto_sebelum: null,
              foto_sebelum_path: null,
              foto_sesudah: null,
              foto_sesudah_path: null,
              material: [],
              material_tercatat: false,
              perangkat_ids: [],
              perangkat_names: [],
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
            aksi: 'ambil_tugas',
            modul: 'layanan_gangguan',
            record_id: gangguanId,
            nilai_lama: { status: gData.status, ditugaskan_ke_id: gData.ditugaskan_ke_id ?? null },
            nilai_baru: {
              status: 'Diproses',
              ditugaskan_ke_id: actor.id,
              perbaikan_id: targetPerbaikanId,
            },
            catatan: 'Ambil tugas gangguan secara idempoten',
          });

          await autoCatatAbsenDariTugasTx(tx, actor, settings);

          return { perbaikanId: targetPerbaikanId, pelangganNama: gData.pelanggan_nama };
        });

        dispatchWebPushSafe(
          { includeAdmins: true, excludeUserId: actor.id },
          {
            title: 'Tugas Gangguan Diambil',
            body: `${actor.nama} menangani gangguan ${result.pelangganNama}`,
            targetPage: 'layanan_gangguan',
            tag: `malahotspot-gangguan-${gangguanId}`,
          }
        );

        res.json({ perbaikanId: result.perbaikanId });
      } catch (err) {
        sendRouteError(res, err, 'POST /api/layanan-gangguan/:id/ambil-tugas');
      }
    }
  );

  router.patch(
    '/layanan-gangguan/:id',
    requireAuth,
    requireActiveStaff,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const isAdmin = actor.role === 'admin';
        const id = String(req.params.id || '');
        const keluhan = typeof req.body?.keluhan === 'string' ? req.body.keluhan.trim() : '';
        const status =
          req.body?.status === 'Baru' ||
          req.body?.status === 'Diproses' ||
          req.body?.status === 'Selesai'
            ? req.body.status
            : null;
        if (!keluhan || !status) {
          throw new DomainError(400, 'Keluhan dan status wajib valid.');
        }
        const settings = await getAppSettingsFromDb();

        const pushMeta = await db.transaction(async (tx) => {
          const rows = await tx
            .select()
            .from(layanan_gangguan)
            .where(eq(layanan_gangguan.id, id))
            .limit(1);
          const cur = rows[0];
          if (!cur) throw new DomainError(404, 'Data layanan gangguan tidak ditemukan.');
          if (cur.diarsipkan) throw new DomainError(400, 'Data layanan gangguan sudah diarsipkan.');

          const isAssigned =
            cur.ditugaskan_ke_id === actor.id || cur.teknisi_pendamping_id === actor.id;
          if (!isAdmin && !isAssigned) {
            throw new DomainError(403, 'Anda tidak memiliki izin mengubah laporan gangguan ini.');
          }

          const now = new Date();
          const patch: Partial<typeof layanan_gangguan.$inferInsert> = {
            keluhan,
            status,
            updated_at: now,
          };

          if (isAdmin) {
            const ditugaskanId =
              typeof req.body?.ditugaskan_ke_id === 'string' && req.body.ditugaskan_ke_id
                ? req.body.ditugaskan_ke_id
                : null;
            const pendampingId =
              typeof req.body?.teknisi_pendamping_id === 'string' && req.body.teknisi_pendamping_id
                ? req.body.teknisi_pendamping_id
                : null;

            let mainName: string | null = null;
            let partnerName: string | null = null;
            if (ditugaskanId) {
              const u = await tx
                .select({ nama: users.nama })
                .from(users)
                .where(eq(users.id, ditugaskanId))
                .limit(1);
              mainName = u[0]?.nama ?? null;
            }
            if (pendampingId) {
              const u = await tx
                .select({ nama: users.nama })
                .from(users)
                .where(eq(users.id, pendampingId))
                .limit(1);
              partnerName = u[0]?.nama ?? null;
            }
            patch.ditugaskan_ke_id = ditugaskanId;
            patch.ditugaskan_ke_nama = mainName;
            patch.teknisi_pendamping_id = pendampingId;
            patch.teknisi_pendamping_nama = partnerName;
          }

          await tx.update(layanan_gangguan).set(patch).where(eq(layanan_gangguan.id, id));

          await catatRiwayatTx(tx, {
            aktor_id: actor.id,
            aktor_nama: actor.nama,
            aksi: 'ubah',
            modul: 'layanan_gangguan',
            record_id: id,
            nilai_lama: { status: cur.status, ditugaskan_ke_id: cur.ditugaskan_ke_id ?? null },
            nilai_baru: {
              status,
              ditugaskan_ke_id: isAdmin
                ? patch.ditugaskan_ke_id ?? null
                : cur.ditugaskan_ke_id ?? null,
            },
          });

          if ((status === 'Diproses' || status === 'Selesai') && isAssigned) {
            await autoCatatAbsenDariTugasTx(tx, actor, settings);
          }

          let autoLembur: AutoLemburResult = { created: false };
          if (cur.status !== 'Selesai' && status === 'Selesai' && isAssigned) {
            autoLembur = await autoCatatLemburDariTugasTx(tx, {
              actor,
              modul: 'layanan_gangguan',
              recordId: id,
              pelangganNama: cur.pelanggan_nama,
            });
          }

          return {
            pelangganNama: cur.pelanggan_nama,
            ditugaskanId: isAdmin ? patch.ditugaskan_ke_id ?? null : cur.ditugaskan_ke_id ?? null,
            pendampingId: isAdmin
              ? patch.teknisi_pendamping_id ?? null
              : cur.teknisi_pendamping_id ?? null,
            autoLembur,
          };
        });

        dispatchWebPushSafe(
          { includeAdmins: true, excludeUserId: actor.id },
          {
            title: 'Pembaruan Gangguan',
            body: `${pushMeta.pelangganNama} · Status: ${status}`,
            targetPage: 'layanan_gangguan',
            tag: `malahotspot-gangguan-${id}`,
          }
        );
        if (pushMeta.ditugaskanId || pushMeta.pendampingId) {
          dispatchWebPushSafe(
            {
              userIds: [pushMeta.ditugaskanId, pushMeta.pendampingId],
              excludeUserId: actor.id,
            },
            {
              title: 'Pembaruan Tugas Gangguan',
              body: `${pushMeta.pelangganNama} · Status: ${status}`,
              targetPage: 'tugas_saya',
              tag: `malahotspot-gangguan-${id}`,
            }
          );
        }
        if (pushMeta.autoLembur.created) {
          dispatchWebPushSafe(
            { includeAdmins: true, excludeUserId: actor.id },
            {
              title: 'Lembur Otomatis Teknisi',
              body: `${actor.nama} selesai tugas pukul ${pushMeta.autoLembur.jam_selesai} WITA (${pushMeta.autoLembur.durasi_jam} jam)`,
              targetPage: 'tugas_lembur',
              tag: `malahotspot-lembur-${pushMeta.autoLembur.id}`,
            }
          );
        }

        res.json({
          ok: true,
          autoLembur: pushMeta.autoLembur.created ? pushMeta.autoLembur : null,
        });
      } catch (err) {
        sendRouteError(res, err, 'PATCH /api/layanan-gangguan/:id');
      }
    }
  );

  router.patch(
    '/layanan-gangguan/:id/archive',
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
            table: layanan_gangguan,
            id,
            modul: 'layanan_gangguan',
            notFoundMessage: 'Data layanan gangguan tidak ditemukan.',
            nextArchived,
            actor,
          });
        });

        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'PATCH /api/layanan-gangguan/:id/archive');
      }
    }
  );

  // ==================== PERBAIKAN ====================
  router.post('/perbaikan', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const settings = await getAppSettingsFromDb();
      const pelangganNama = String(req.body?.pelanggan_nama || 'Pelanggan');
      const teknisiId = String(req.body?.teknisi_id || actor.id);
      const pendampingId =
        typeof req.body?.teknisi_pendamping_id === 'string' ? req.body.teknisi_pendamping_id : null;
      const status =
        req.body?.status === 'Diproses' || req.body?.status === 'Selesai'
          ? req.body.status
          : 'Belum ditindak';

      const lowStockAlerts: LowStockAlertItem[] = [];
      const autoLembur: AutoLemburResult = { created: false };
      const oldDeviceUpdates = parseOldDeviceUpdates(req.body?.old_device_updates);

      const id = await db.transaction(async (tx) => {
        return simpanPerbaikanDenganSinkronTx(
          tx,
          {
            gangguan_id: req.body?.gangguan_id ?? null,
            pelanggan_id: String(req.body?.pelanggan_id || ''),
            pelanggan_nama: String(req.body?.pelanggan_nama || ''),
            tanggal: String(req.body?.tanggal || getWitaParts().tanggalWita),
            teknisi_id: teknisiId,
            teknisi_nama: String(req.body?.teknisi_nama || actor.nama),
            teknisi_pendamping_id: pendampingId,
            teknisi_pendamping_nama: req.body?.teknisi_pendamping_nama ?? null,
            tindakan: String(req.body?.tindakan || ''),
            status,
            foto_sebelum: req.body?.foto_sebelum ?? null,
            foto_sebelum_path: req.body?.foto_sebelum_path ?? null,
            foto_sesudah: req.body?.foto_sesudah ?? null,
            foto_sesudah_path: req.body?.foto_sesudah_path ?? null,
            material: Array.isArray(req.body?.material) ? req.body.material : [],
            perangkat_ids: Array.isArray(req.body?.perangkat_ids) ? req.body.perangkat_ids : [],
            perangkat_names: Array.isArray(req.body?.perangkat_names) ? req.body.perangkat_names : [],
            sn_perangkat_baru:
              typeof req.body?.sn_perangkat_baru === 'string' ? req.body.sn_perangkat_baru : null,
            old_device_updates: oldDeviceUpdates,
          },
          actor,
          settings,
          lowStockAlerts,
          autoLembur
        );
      });

      notifyLowStockAlerts(lowStockAlerts);

      dispatchWebPushSafe(
        { includeAdmins: true, excludeUserId: actor.id },
        {
          title: 'Perbaikan Baru Dicatat',
          body: `${pelangganNama} · ${status}`,
          targetPage: 'perbaikan',
          tag: `malahotspot-perbaikan-${id}`,
        }
      );
      dispatchWebPushSafe(
        { userIds: [teknisiId, pendampingId], excludeUserId: actor.id },
        {
          title: 'Tugas Perbaikan Baru',
          body: `${pelangganNama} · ${status}`,
          targetPage: 'tugas_saya',
          tag: `malahotspot-perbaikan-${id}`,
        }
      );
      if (autoLembur.created) {
        dispatchWebPushSafe(
          { includeAdmins: true, excludeUserId: actor.id },
          {
            title: 'Lembur Otomatis Teknisi',
            body: `${actor.nama} selesai perbaikan pukul ${autoLembur.jam_selesai} WITA (${autoLembur.durasi_jam} jam)`,
            targetPage: 'tugas_lembur',
            tag: `malahotspot-lembur-${autoLembur.id}`,
          }
        );
      }

      res.status(201).json({ id, autoLembur: autoLembur.created ? autoLembur : null });
    } catch (err) {
      sendRouteError(res, err, 'POST /api/perbaikan');
    }
  });

  router.put('/perbaikan/:id', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const id = String(req.params.id || '');
      const settings = await getAppSettingsFromDb();
      const pelangganNama = String(req.body?.pelanggan_nama || 'Pelanggan');
      const teknisiId = String(req.body?.teknisi_id || actor.id);
      const pendampingId =
        typeof req.body?.teknisi_pendamping_id === 'string' ? req.body.teknisi_pendamping_id : null;
      const status =
        req.body?.status === 'Diproses' || req.body?.status === 'Selesai'
          ? req.body.status
          : 'Belum ditindak';

      const lowStockAlerts: LowStockAlertItem[] = [];
      const autoLembur: AutoLemburResult = { created: false };
      const oldDeviceUpdates = parseOldDeviceUpdates(req.body?.old_device_updates);

      await db.transaction(async (tx) => {
        await simpanPerbaikanDenganSinkronTx(
          tx,
          {
            id,
            gangguan_id: req.body?.gangguan_id ?? null,
            pelanggan_id: String(req.body?.pelanggan_id || ''),
            pelanggan_nama: String(req.body?.pelanggan_nama || ''),
            tanggal: String(req.body?.tanggal || getWitaParts().tanggalWita),
            teknisi_id: teknisiId,
            teknisi_nama: String(req.body?.teknisi_nama || actor.nama),
            teknisi_pendamping_id: pendampingId,
            teknisi_pendamping_nama: req.body?.teknisi_pendamping_nama ?? null,
            tindakan: String(req.body?.tindakan || ''),
            status,
            foto_sebelum: req.body?.foto_sebelum ?? null,
            foto_sebelum_path: req.body?.foto_sebelum_path ?? null,
            foto_sesudah: req.body?.foto_sesudah ?? null,
            foto_sesudah_path: req.body?.foto_sesudah_path ?? null,
            material: Array.isArray(req.body?.material) ? req.body.material : [],
            perangkat_ids: Array.isArray(req.body?.perangkat_ids) ? req.body.perangkat_ids : [],
            perangkat_names: Array.isArray(req.body?.perangkat_names) ? req.body.perangkat_names : [],
            sn_perangkat_baru:
              typeof req.body?.sn_perangkat_baru === 'string' ? req.body.sn_perangkat_baru : null,
            old_device_updates: oldDeviceUpdates,
          },
          actor,
          settings,
          lowStockAlerts,
          autoLembur
        );
      });

      notifyLowStockAlerts(lowStockAlerts);

      dispatchWebPushSafe(
        { includeAdmins: true, excludeUserId: actor.id },
        {
          title: 'Status Perbaikan Diperbarui',
          body: `${pelangganNama} · ${status}`,
          targetPage: 'perbaikan',
          tag: `malahotspot-perbaikan-${id}`,
        }
      );
      dispatchWebPushSafe(
        { userIds: [teknisiId, pendampingId], excludeUserId: actor.id },
        {
          title: 'Pembaruan Tugas Perbaikan',
          body: `${pelangganNama} · ${status}`,
          targetPage: 'tugas_saya',
          tag: `malahotspot-perbaikan-${id}`,
        }
      );
      if (autoLembur.created) {
        dispatchWebPushSafe(
          { includeAdmins: true, excludeUserId: actor.id },
          {
            title: 'Lembur Otomatis Teknisi',
            body: `${actor.nama} selesai perbaikan pukul ${autoLembur.jam_selesai} WITA (${autoLembur.durasi_jam} jam)`,
            targetPage: 'tugas_lembur',
            tag: `malahotspot-lembur-${autoLembur.id}`,
          }
        );
      }

      res.json({ ok: true, autoLembur: autoLembur.created ? autoLembur : null });
    } catch (err) {
      sendRouteError(res, err, 'PUT /api/perbaikan/:id');
    }
  });

  router.patch(
    '/perbaikan/:id/archive',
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
            table: perbaikan,
            id,
            modul: 'perbaikan',
            notFoundMessage: 'Data perbaikan tidak ditemukan.',
            nextArchived,
            actor,
          });
        });

        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'PATCH /api/perbaikan/:id/archive');
      }
    }
  );

  // ==================== PEMASANGAN ====================
  router.post('/pemasangan', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const settings = await getAppSettingsFromDb();
      const pelangganNama = String(req.body?.pelanggan_nama || 'Pelanggan');
      const ditugaskanId =
        typeof req.body?.ditugaskan_ke_id === 'string' ? req.body.ditugaskan_ke_id : null;
      const pendampingId =
        typeof req.body?.teknisi_pendamping_id === 'string' ? req.body.teknisi_pendamping_id : null;
      const status =
        req.body?.status === 'Dikerjakan' || req.body?.status === 'Selesai'
          ? req.body.status
          : 'Menunggu';

      const lowStockAlerts: LowStockAlertItem[] = [];
      const autoLembur: AutoLemburResult = { created: false };
      const oldDeviceUpdates = parseOldDeviceUpdates(req.body?.old_device_updates);

      const id = await db.transaction(async (tx) => {
        return simpanPemasanganDenganSinkronTx(
          tx,
          {
            pelanggan_id: String(req.body?.pelanggan_id || ''),
            pelanggan_nama: String(req.body?.pelanggan_nama || ''),
            tanggal: String(req.body?.tanggal || getWitaParts().tanggalWita),
            status,
            ditugaskan_ke_id: ditugaskanId,
            ditugaskan_ke_nama: req.body?.ditugaskan_ke_nama ?? null,
            teknisi_pendamping_id: pendampingId,
            teknisi_pendamping_nama: req.body?.teknisi_pendamping_nama ?? null,
            catatan: req.body?.catatan ?? null,
            material: Array.isArray(req.body?.material) ? req.body.material : [],
            perangkat_ids: Array.isArray(req.body?.perangkat_ids) ? req.body.perangkat_ids : [],
            perangkat_names: Array.isArray(req.body?.perangkat_names) ? req.body.perangkat_names : [],
            sn_perangkat_baru:
              typeof req.body?.sn_perangkat_baru === 'string' ? req.body.sn_perangkat_baru : null,
            old_device_updates: oldDeviceUpdates,
          },
          actor,
          settings,
          lowStockAlerts,
          autoLembur
        );
      });

      notifyLowStockAlerts(lowStockAlerts);

      dispatchWebPushSafe(
        { includeAdmins: true, excludeUserId: actor.id },
        {
          title: 'Pemasangan Baru',
          body: `${pelangganNama} · ${status}`,
          targetPage: 'pemasangan',
          tag: `malahotspot-pemasangan-${id}`,
        }
      );
      if (ditugaskanId || pendampingId) {
        dispatchWebPushSafe(
          { userIds: [ditugaskanId, pendampingId], excludeUserId: actor.id },
          {
            title: 'Tugas Pemasangan Untuk Anda',
            body: `${pelangganNama} · ${status}`,
            targetPage: 'tugas_saya',
            tag: `malahotspot-pemasangan-${id}`,
          }
        );
      }
      if (autoLembur.created) {
        dispatchWebPushSafe(
          { includeAdmins: true, excludeUserId: actor.id },
          {
            title: 'Lembur Otomatis Teknisi',
            body: `${actor.nama} selesai pemasangan pukul ${autoLembur.jam_selesai} WITA (${autoLembur.durasi_jam} jam)`,
            targetPage: 'tugas_lembur',
            tag: `malahotspot-lembur-${autoLembur.id}`,
          }
        );
      }

      res.status(201).json({ id, autoLembur: autoLembur.created ? autoLembur : null });
    } catch (err) {
      sendRouteError(res, err, 'POST /api/pemasangan');
    }
  });

  router.put('/pemasangan/:id', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const id = String(req.params.id || '');
      const settings = await getAppSettingsFromDb();
      const pelangganNama = String(req.body?.pelanggan_nama || 'Pelanggan');
      const ditugaskanId =
        typeof req.body?.ditugaskan_ke_id === 'string' ? req.body.ditugaskan_ke_id : null;
      const pendampingId =
        typeof req.body?.teknisi_pendamping_id === 'string' ? req.body.teknisi_pendamping_id : null;
      const status =
        req.body?.status === 'Dikerjakan' || req.body?.status === 'Selesai'
          ? req.body.status
          : 'Menunggu';

      const lowStockAlerts: LowStockAlertItem[] = [];
      const autoLembur: AutoLemburResult = { created: false };
      const oldDeviceUpdates = parseOldDeviceUpdates(req.body?.old_device_updates);

      await db.transaction(async (tx) => {
        await simpanPemasanganDenganSinkronTx(
          tx,
          {
            id,
            pelanggan_id: String(req.body?.pelanggan_id || ''),
            pelanggan_nama: String(req.body?.pelanggan_nama || ''),
            tanggal: String(req.body?.tanggal || getWitaParts().tanggalWita),
            status,
            ditugaskan_ke_id: ditugaskanId,
            ditugaskan_ke_nama: req.body?.ditugaskan_ke_nama ?? null,
            teknisi_pendamping_id: pendampingId,
            teknisi_pendamping_nama: req.body?.teknisi_pendamping_nama ?? null,
            catatan: req.body?.catatan ?? null,
            material: Array.isArray(req.body?.material) ? req.body.material : [],
            perangkat_ids: Array.isArray(req.body?.perangkat_ids) ? req.body.perangkat_ids : [],
            perangkat_names: Array.isArray(req.body?.perangkat_names) ? req.body.perangkat_names : [],
            sn_perangkat_baru:
              typeof req.body?.sn_perangkat_baru === 'string' ? req.body.sn_perangkat_baru : null,
            old_device_updates: oldDeviceUpdates,
          },
          actor,
          settings,
          lowStockAlerts,
          autoLembur
        );
      });

      notifyLowStockAlerts(lowStockAlerts);

      dispatchWebPushSafe(
        { includeAdmins: true, excludeUserId: actor.id },
        {
          title: 'Pembaruan Pemasangan',
          body: `${pelangganNama} · ${status}`,
          targetPage: 'pemasangan',
          tag: `malahotspot-pemasangan-${id}`,
        }
      );
      if (ditugaskanId || pendampingId) {
        dispatchWebPushSafe(
          { userIds: [ditugaskanId, pendampingId], excludeUserId: actor.id },
          {
            title: 'Pembaruan Tugas Pemasangan',
            body: `${pelangganNama} · ${status}`,
            targetPage: 'tugas_saya',
            tag: `malahotspot-pemasangan-${id}`,
          }
        );
      }
      if (autoLembur.created) {
        dispatchWebPushSafe(
          { includeAdmins: true, excludeUserId: actor.id },
          {
            title: 'Lembur Otomatis Teknisi',
            body: `${actor.nama} selesai pemasangan pukul ${autoLembur.jam_selesai} WITA (${autoLembur.durasi_jam} jam)`,
            targetPage: 'tugas_lembur',
            tag: `malahotspot-lembur-${autoLembur.id}`,
          }
        );
      }

      res.json({ ok: true, autoLembur: autoLembur.created ? autoLembur : null });
    } catch (err) {
      sendRouteError(res, err, 'PUT /api/pemasangan/:id');
    }
  });

  router.patch(
    '/pemasangan/:id/archive',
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
            table: pemasangan,
            id,
            modul: 'pemasangan',
            notFoundMessage: 'Data pemasangan tidak ditemukan.',
            nextArchived,
            actor,
          });
        });

        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'PATCH /api/pemasangan/:id/archive');
      }
    }
  );

  return router;
}
