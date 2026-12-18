import crypto from 'node:crypto';
import { Router } from 'express';
import { and, desc, eq, inArray, ne } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  inventaris_non_perangkat,
  inventaris_perangkat,
  layanan_gangguan,
  odp_tiang,
  pelanggan,
  pemasangan,
  perbaikan,
  riwayat,
} from '../../db/schema.ts';
import {
  requireActiveStaff,
  requireAdmin,
  requireAuth,
  type AuthRequest,
} from '../../middleware/auth.ts';
import {
  buatMutasiInventarisTx,
  catatRiwayatTx,
  DomainError,
  normalizeIsoDateOnly,
  resolveCustomerOdpAssignmentTx,
  syncMissingCustomerRouters,
  syncPelangganSnFromPerangkatTx,
  syncPerangkatFromPelangganTx,
  tarikUsulanOtomatisSaatArsipTx,
  ubahStatusArsipAtauEditMutasiTx,
  validateSafeMediaOrHttpsUrl,
  type ArahPenyesuaian,
  type JenisMutasi,
  type LowStockAlertItem,
} from '../helpers.ts';
import { setArchiveStateTx } from '../services/archiveEntityTx.ts';
import { notifyLowStockAlerts, sendRouteError } from './common.ts';

export function createPelangganInventarisRouter(): Router {
  const router = Router();

  // ==================== PELANGGAN ====================
  router.post('/pelanggan', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const nama = typeof req.body?.nama === 'string' ? req.body.nama.trim() : '';
      const nowa = typeof req.body?.nowa === 'string' ? req.body.nowa.trim() : '';
      if (!nama || !nowa) {
        throw new DomainError(400, 'Nama pelanggan dan No. WA wajib diisi.');
      }

      const linkMapsRaw =
        typeof req.body?.link_maps === 'string' ? req.body.link_maps.trim() || null : null;
      if (linkMapsRaw && !/^https:\/\//i.test(linkMapsRaw)) {
        throw new DomainError(400, 'Link Google Maps wajib diawali https://');
      }

      const routerId =
        typeof req.body?.router_id === 'string' ? req.body.router_id.trim() || null : null;
      const routerNama =
        typeof req.body?.router_nama === 'string' ? req.body.router_nama.trim() || null : null;
      const routerTipe =
        typeof req.body?.router_tipe === 'string' ? req.body.router_tipe.trim() || null : null;
      const routerKeterangan =
        typeof req.body?.router_keterangan === 'string'
          ? req.body.router_keterangan.trim() || null
          : null;
      const routerFoto =
        req.body?.router_foto !== undefined
          ? validateSafeMediaOrHttpsUrl(req.body.router_foto, 'URL foto perangkat')
          : undefined;
      const routerFotoPath =
        typeof req.body?.router_foto_path === 'string'
          ? req.body.router_foto_path || null
          : undefined;
      const fotoRumah = validateSafeMediaOrHttpsUrl(req.body?.foto_rumah, 'URL foto rumah');

      const id = crypto.randomUUID();
      const now = new Date();
      const values = {
        id,
        nama,
        nowa,
        sn_perangkat:
          typeof req.body?.sn_perangkat === 'string' ? req.body.sn_perangkat.trim() || null : null,
        koneksi: typeof req.body?.koneksi === 'string' ? req.body.koneksi.trim() || null : null,
        vlan: typeof req.body?.vlan === 'string' ? req.body.vlan.trim() || null : null,
        teknisi_id:
          typeof req.body?.teknisi_id === 'string' ? req.body.teknisi_id.trim() || null : null,
        teknisi_nama:
          typeof req.body?.teknisi_nama === 'string' ? req.body.teknisi_nama.trim() || null : null,
        odp_id: null as string | null,
        odp_nama: null as string | null,
        port_odp: null as number | null,
        link_maps: linkMapsRaw,
        keterangan_lokasi:
          typeof req.body?.keterangan_lokasi === 'string'
            ? req.body.keterangan_lokasi.trim() || null
            : null,
        foto_rumah: fotoRumah,
        foto_rumah_path:
          typeof req.body?.foto_rumah_path === 'string' ? req.body.foto_rumah_path || null : null,
        diarsipkan: false,
        diarsipkan_oleh: null,
        diarsipkan_pada: null,
        created_at: now,
        updated_at: now,
      };

      let syncedDevice: typeof inventaris_perangkat.$inferSelect | null = null;

      await db.transaction(async (tx) => {
        const odpAssignment = await resolveCustomerOdpAssignmentTx(tx, {
          odpId: typeof req.body?.odp_id === 'string' ? req.body.odp_id : null,
          portOdp: req.body?.port_odp,
        });
        values.odp_id = odpAssignment.odp_id;
        values.odp_nama = odpAssignment.odp_nama;
        values.port_odp = odpAssignment.port_odp;

        await tx.insert(pelanggan).values(values);

        const syncRes = await syncPerangkatFromPelangganTx(tx, {
          customer: values,
          routerId,
          routerNama,
          routerTipe,
          routerKeterangan,
          routerFoto,
          routerFotoPath,
          actor,
          reason: `Terpasang otomatis saat tambah pelanggan "${nama}"`,
        });
        syncedDevice = syncRes.device;

        if (!values.sn_perangkat && syncRes.resolvedSn) {
          values.sn_perangkat = syncRes.resolvedSn;
          await tx
            .update(pelanggan)
            .set({ sn_perangkat: syncRes.resolvedSn })
            .where(eq(pelanggan.id, id));
        }

        await catatRiwayatTx(tx, {
          aktor_id: actor.id,
          aktor_nama: actor.nama,
          aksi: 'tambah',
          modul: 'pelanggan',
          record_id: id,
          nilai_baru: {
            nama,
            nowa,
            sn_perangkat: values.sn_perangkat,
            koneksi: values.koneksi,
            vlan: values.vlan,
            odp_nama: values.odp_nama,
            port_odp: values.port_odp,
          },
          catatan: `Menambahkan pelanggan ${nama}`,
        });
      });

      res.status(201).json({ id, customer: values, device: syncedDevice });
    } catch (err) {
      sendRouteError(res, err, 'POST /api/pelanggan');
    }
  });

  router.patch('/pelanggan/:id', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const id = String(req.params.id || '');
      const now = new Date();
      let syncedDevice: typeof inventaris_perangkat.$inferSelect | null = null;

      await db.transaction(async (tx) => {
        const existingRows = await tx
          .select()
          .from(pelanggan)
          .where(eq(pelanggan.id, id))
          .limit(1);
        const old = existingRows[0];
        if (!old) {
          throw new DomainError(404, 'Data pelanggan tidak ditemukan.');
        }
        if (old.diarsipkan) {
          throw new DomainError(400, 'Pelanggan yang diarsipkan tidak dapat diubah.');
        }

        if (actor.role === 'admin') {
          const nama = typeof req.body?.nama === 'string' ? req.body.nama.trim() : '';
          const nowa = typeof req.body?.nowa === 'string' ? req.body.nowa.trim() : '';
          if (!nama || !nowa) {
            throw new DomainError(400, 'Nama pelanggan dan No. WA wajib diisi.');
          }
          const linkMapsRaw =
            typeof req.body?.link_maps === 'string' ? req.body.link_maps.trim() || null : null;
          if (linkMapsRaw && !/^https:\/\//i.test(linkMapsRaw)) {
            throw new DomainError(400, 'Link Google Maps wajib diawali https://');
          }

          const odpAssignment = await resolveCustomerOdpAssignmentTx(tx, {
            odpId:
              req.body?.odp_id !== undefined
                ? typeof req.body.odp_id === 'string'
                  ? req.body.odp_id
                  : null
                : old.odp_id,
            portOdp: req.body?.port_odp !== undefined ? req.body.port_odp : old.port_odp,
            excludePelangganId: id,
          });

          const updateData = {
            nama,
            nowa,
            sn_perangkat:
              typeof req.body?.sn_perangkat === 'string'
                ? req.body.sn_perangkat.trim() || null
                : null,
            koneksi: typeof req.body?.koneksi === 'string' ? req.body.koneksi.trim() || null : null,
            vlan: typeof req.body?.vlan === 'string' ? req.body.vlan.trim() || null : null,
            teknisi_id:
              typeof req.body?.teknisi_id === 'string' ? req.body.teknisi_id.trim() || null : null,
            teknisi_nama:
              typeof req.body?.teknisi_nama === 'string'
                ? req.body.teknisi_nama.trim() || null
                : null,
            odp_id: odpAssignment.odp_id,
            odp_nama: odpAssignment.odp_nama,
            port_odp: odpAssignment.port_odp,
            link_maps: linkMapsRaw,
            keterangan_lokasi:
              typeof req.body?.keterangan_lokasi === 'string'
                ? req.body.keterangan_lokasi.trim() || null
                : null,
            foto_rumah: validateSafeMediaOrHttpsUrl(req.body?.foto_rumah, 'URL foto rumah'),
            foto_rumah_path:
              typeof req.body?.foto_rumah_path === 'string'
                ? req.body.foto_rumah_path || null
                : null,
            updated_at: now,
          };
          await tx.update(pelanggan).set(updateData).where(eq(pelanggan.id, id));

          const routerId =
            typeof req.body?.router_id === 'string' ? req.body.router_id.trim() || null : null;
          const routerNama =
            typeof req.body?.router_nama === 'string' ? req.body.router_nama.trim() || null : null;
          const routerTipe =
            typeof req.body?.router_tipe === 'string' ? req.body.router_tipe.trim() || null : null;
          const routerKeterangan =
            typeof req.body?.router_keterangan === 'string'
              ? req.body.router_keterangan.trim() || null
              : null;
          const routerFoto =
            req.body?.router_foto !== undefined
              ? validateSafeMediaOrHttpsUrl(req.body.router_foto, 'URL foto perangkat')
              : undefined;
          const routerFotoPath =
            typeof req.body?.router_foto_path === 'string'
              ? req.body.router_foto_path || null
              : undefined;

          const syncRes = await syncPerangkatFromPelangganTx(tx, {
            customer: { id, ...updateData },
            oldCustomerName: old.nama,
            routerId,
            routerNama,
            routerTipe,
            routerKeterangan,
            routerFoto,
            routerFotoPath,
            actor,
            reason: `Sinkron otomatis perangkat saat edit pelanggan "${nama}"`,
          });
          syncedDevice = syncRes.device;

          if (!updateData.sn_perangkat && syncRes.resolvedSn) {
            await tx
              .update(pelanggan)
              .set({ sn_perangkat: syncRes.resolvedSn })
              .where(eq(pelanggan.id, id));
          }

          await catatRiwayatTx(tx, {
            aktor_id: actor.id,
            aktor_nama: actor.nama,
            aksi: 'ubah',
            modul: 'pelanggan',
            record_id: id,
            nilai_lama: {
              nama: old.nama,
              nowa: old.nowa,
              koneksi: old.koneksi,
              vlan: old.vlan,
              odp_nama: old.odp_nama,
              port_odp: old.port_odp,
            },
            nilai_baru: {
              nama,
              nowa,
              koneksi: updateData.koneksi,
              vlan: updateData.vlan,
              odp_nama: updateData.odp_nama,
              port_odp: updateData.port_odp,
            },
            catatan: `Admin mengubah data pelanggan ${nama}`,
          });
        } else {
          const keterangan_lokasi =
            req.body?.keterangan_lokasi !== undefined
              ? typeof req.body.keterangan_lokasi === 'string'
                ? req.body.keterangan_lokasi.trim() || null
                : null
              : old.keterangan_lokasi;
          const foto_rumah =
            req.body?.foto_rumah !== undefined
              ? validateSafeMediaOrHttpsUrl(req.body.foto_rumah, 'URL foto rumah')
              : old.foto_rumah;
          const foto_rumah_path =
            req.body?.foto_rumah_path !== undefined
              ? typeof req.body.foto_rumah_path === 'string'
                ? req.body.foto_rumah_path || null
                : null
              : old.foto_rumah_path;

          await tx
            .update(pelanggan)
            .set({
              keterangan_lokasi,
              foto_rumah,
              foto_rumah_path,
              updated_at: now,
            })
            .where(eq(pelanggan.id, id));

          const syncRes = await syncPerangkatFromPelangganTx(tx, {
            customer: {
              ...old,
              keterangan_lokasi,
            },
            oldCustomerName: old.nama,
            actor,
            reason: `Pembaruan lokasi terpasang pada pelanggan "${old.nama}"`,
          });
          syncedDevice = syncRes.device;

          await catatRiwayatTx(tx, {
            aktor_id: actor.id,
            aktor_nama: actor.nama,
            aksi: 'ubah',
            modul: 'pelanggan',
            record_id: id,
            nilai_lama: { keterangan_lokasi: old.keterangan_lokasi, foto_rumah: old.foto_rumah },
            nilai_baru: { keterangan_lokasi, foto_rumah },
            catatan: 'Teknisi memperbarui keterangan lokasi / foto rumah',
          });
        }
      });

      res.json({ ok: true, device: syncedDevice });
    } catch (err) {
      sendRouteError(res, err, 'PATCH /api/pelanggan/:id');
    }
  });

  router.patch(
    '/pelanggan/:id/archive',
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
            table: pelanggan,
            id,
            modul: 'pelanggan',
            notFoundMessage: 'Data pelanggan tidak ditemukan.',
            nextArchived,
            actor,
            includeArchiveSnapshot: true,
            onFound: async () => {
              if (nextArchived) {
                await tarikUsulanOtomatisSaatArsipTx(tx, 'pelanggan', id, actor);
              }
            },
            catatan: (cur, archived) =>
              `${archived ? 'Mengarsipkan' : 'Memulihkan'} pelanggan ${cur.nama}`,
          });
        });

        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'PATCH /api/pelanggan/:id/archive');
      }
    }
  );

  router.get(
    '/pelanggan/:id/history',
    requireAuth,
    requireActiveStaff,
    async (req: AuthRequest, res) => {
      try {
        const id = String(req.params.id || '').trim();
        if (!id) throw new DomainError(400, 'ID pelanggan tidak valid.');

        const custRows = await db.select().from(pelanggan).where(eq(pelanggan.id, id)).limit(1);
        const cust = custRows[0];
        if (!cust) throw new DomainError(404, 'Data pelanggan tidak ditemukan.');

        const [gangguanRows, perbaikanRows, pemasanganRows, perangkatRows] = await Promise.all([
          db
            .select({ id: layanan_gangguan.id })
            .from(layanan_gangguan)
            .where(eq(layanan_gangguan.pelanggan_id, id)),
          db
            .select({ id: perbaikan.id, perangkat_ids: perbaikan.perangkat_ids })
            .from(perbaikan)
            .where(eq(perbaikan.pelanggan_id, id)),
          db
            .select({ id: pemasangan.id, perangkat_ids: pemasangan.perangkat_ids })
            .from(pemasangan)
            .where(eq(pemasangan.pelanggan_id, id)),
          db.select().from(inventaris_perangkat),
        ]);

        const recordIds = new Set<string>([id]);
        for (const g of gangguanRows) recordIds.add(g.id);
        for (const r of perbaikanRows) {
          recordIds.add(r.id);
          for (const devId of r.perangkat_ids || []) recordIds.add(devId);
        }
        for (const p of pemasanganRows) {
          recordIds.add(p.id);
          for (const devId of p.perangkat_ids || []) recordIds.add(devId);
        }

        const cleanCustName = cust.nama.trim().toLowerCase();
        const cleanCustSn = (cust.sn_perangkat || '').trim().toLowerCase();
        for (const d of perangkatRows) {
          if (
            (d.lokasi_pemegang || '').trim().toLowerCase() === cleanCustName ||
            (cleanCustSn && (d.sn_normalized || '').trim().toLowerCase() === cleanCustSn)
          ) {
            recordIds.add(d.id);
          }
        }

        const idList = Array.from(recordIds);
        const items =
          idList.length > 0
            ? await db
                .select()
                .from(riwayat)
                .where(inArray(riwayat.record_id, idList))
                .orderBy(desc(riwayat.waktu))
                .limit(120)
            : [];

        res.json({ items });
      } catch (err) {
        sendRouteError(res, err, 'GET /api/pelanggan/:id/history');
      }
    }
  );

  // ==================== INVENTARIS PERANGKAT ====================
  router.post(
    '/inventaris-perangkat',
    requireAuth,
    requireActiveStaff,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const nama = typeof req.body?.nama === 'string' ? req.body.nama.trim() : '';
        if (!nama) throw new DomainError(400, 'Nama perangkat wajib diisi.');

        const snSerial =
          typeof req.body?.sn_serial === 'string' ? req.body.sn_serial.trim() || null : null;
        const snNormalized = snSerial ? snSerial.toLowerCase() : null;
        const tanggalBeli = normalizeIsoDateOnly(req.body?.tanggal_beli, 'Tanggal beli');
        const garansiSampai = normalizeIsoDateOnly(req.body?.garansi_sampai, 'Garansi sampai');
        const id = crypto.randomUUID();
        const now = new Date();
        const deviceValues = {
          id,
          nama,
          tipe: typeof req.body?.tipe === 'string' ? req.body.tipe.trim() || null : null,
          sn_serial: snSerial,
          sn_normalized: snNormalized,
          kondisi: (req.body?.kondisi === 'Terpasang' ||
          req.body?.kondisi === 'Rusak' ||
          req.body?.kondisi === 'Nonaktif'
            ? req.body.kondisi
            : 'Baik') as 'Baik' | 'Terpasang' | 'Rusak' | 'Nonaktif',
          lokasi_pemegang:
            typeof req.body?.lokasi_pemegang === 'string'
              ? req.body.lokasi_pemegang.trim() || null
              : null,
          foto: validateSafeMediaOrHttpsUrl(req.body?.foto, 'URL foto perangkat'),
          foto_path: typeof req.body?.foto_path === 'string' ? req.body.foto_path || null : null,
          tanggal_beli: tanggalBeli,
          garansi_sampai: garansiSampai,
          keterangan:
            typeof req.body?.keterangan === 'string' ? req.body.keterangan.trim() || null : null,
          diarsipkan: false,
          diarsipkan_oleh: null,
          diarsipkan_pada: null,
          created_at: now,
          updated_at: now,
        };

        await db.transaction(async (tx) => {
          if (snNormalized) {
            const dup = await tx
              .select({ id: inventaris_perangkat.id })
              .from(inventaris_perangkat)
              .where(eq(inventaris_perangkat.sn_normalized, snNormalized))
              .limit(1);
            if (dup.length > 0) {
              throw new DomainError(
                409,
                `Serial Number "${snSerial}" sudah terdaftar pada perangkat lain.`
              );
            }
          }

          await tx.insert(inventaris_perangkat).values(deviceValues);

          await catatRiwayatTx(tx, {
            aktor_id: actor.id,
            aktor_nama: actor.nama,
            aksi: 'tambah',
            modul: 'inventaris_perangkat',
            record_id: id,
            nilai_baru: {
              nama,
              sn_serial: snSerial,
              kondisi: deviceValues.kondisi,
              tanggal_beli: tanggalBeli,
              garansi_sampai: garansiSampai,
            },
          });

          await syncPelangganSnFromPerangkatTx(tx, deviceValues, actor);
        });

        res.status(201).json({ id, device: deviceValues });
      } catch (err) {
        sendRouteError(res, err, 'POST /api/inventaris-perangkat');
      }
    }
  );

  router.patch(
    '/inventaris-perangkat/:id',
    requireAuth,
    requireActiveStaff,
    requireAdmin,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const id = String(req.params.id || '');
        const nama = typeof req.body?.nama === 'string' ? req.body.nama.trim() : '';
        if (!nama) throw new DomainError(400, 'Nama perangkat wajib diisi.');

        const snSerial =
          typeof req.body?.sn_serial === 'string' ? req.body.sn_serial.trim() || null : null;
        const snNormalized = snSerial ? snSerial.toLowerCase() : null;
        const now = new Date();

        await db.transaction(async (tx) => {
          const curRows = await tx
            .select()
            .from(inventaris_perangkat)
            .where(eq(inventaris_perangkat.id, id))
            .limit(1);
          const cur = curRows[0];
          if (!cur) throw new DomainError(404, 'Perangkat tidak ditemukan.');

          if (snNormalized) {
            const dup = await tx
              .select({ id: inventaris_perangkat.id })
              .from(inventaris_perangkat)
              .where(
                and(
                  eq(inventaris_perangkat.sn_normalized, snNormalized),
                  ne(inventaris_perangkat.id, id)
                )
              )
              .limit(1);
            if (dup.length > 0) {
              throw new DomainError(
                409,
                `Serial Number "${snSerial}" sudah terdaftar pada perangkat lain.`
              );
            }
          }

          const kondisi =
            req.body?.kondisi === 'Terpasang' ||
            req.body?.kondisi === 'Rusak' ||
            req.body?.kondisi === 'Nonaktif'
              ? req.body.kondisi
              : 'Baik';

          const lokasiPemegang =
            typeof req.body?.lokasi_pemegang === 'string'
              ? req.body.lokasi_pemegang.trim() || null
              : null;
          const tanggalBeli =
            req.body?.tanggal_beli !== undefined
              ? normalizeIsoDateOnly(req.body.tanggal_beli, 'Tanggal beli')
              : cur.tanggal_beli;
          const garansiSampai =
            req.body?.garansi_sampai !== undefined
              ? normalizeIsoDateOnly(req.body.garansi_sampai, 'Garansi sampai')
              : cur.garansi_sampai;

          await tx
            .update(inventaris_perangkat)
            .set({
              nama,
              tipe: typeof req.body?.tipe === 'string' ? req.body.tipe.trim() || null : null,
              sn_serial: snSerial,
              sn_normalized: snNormalized,
              kondisi,
              lokasi_pemegang: lokasiPemegang,
              foto: validateSafeMediaOrHttpsUrl(req.body?.foto, 'URL foto perangkat'),
              foto_path: typeof req.body?.foto_path === 'string' ? req.body.foto_path || null : null,
              tanggal_beli: tanggalBeli,
              garansi_sampai: garansiSampai,
              keterangan:
                typeof req.body?.keterangan === 'string' ? req.body.keterangan.trim() || null : null,
              updated_at: now,
            })
            .where(eq(inventaris_perangkat.id, id));

          await catatRiwayatTx(tx, {
            aktor_id: actor.id,
            aktor_nama: actor.nama,
            aksi: 'ubah',
            modul: 'inventaris_perangkat',
            record_id: id,
            nilai_lama: {
              nama: cur.nama,
              kondisi: cur.kondisi,
              tanggal_beli: cur.tanggal_beli,
              garansi_sampai: cur.garansi_sampai,
            },
            nilai_baru: {
              nama,
              kondisi,
              tanggal_beli: tanggalBeli,
              garansi_sampai: garansiSampai,
            },
          });

          await syncPelangganSnFromPerangkatTx(
            tx,
            {
              id,
              nama,
              kondisi,
              lokasi_pemegang: lokasiPemegang,
              sn_serial: snSerial,
              diarsipkan: cur.diarsipkan,
            },
            actor
          );
        });

        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'PATCH /api/inventaris-perangkat/:id');
      }
    }
  );

  router.patch(
    '/inventaris-perangkat/:id/archive',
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
            table: inventaris_perangkat,
            id,
            modul: 'inventaris_perangkat',
            notFoundMessage: 'Perangkat tidak ditemukan.',
            nextArchived,
            actor,
            onFound: async () => {
              if (nextArchived) {
                await tarikUsulanOtomatisSaatArsipTx(tx, 'inventaris_perangkat', id, actor);
              }
            },
          });
        });

        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'PATCH /api/inventaris-perangkat/:id/archive');
      }
    }
  );

  router.post(
    '/inventaris-perangkat/sync-pelanggan',
    requireAuth,
    requireActiveStaff,
    requireAdmin,
    async (_req: AuthRequest, res) => {
      try {
        const syncedCount = await syncMissingCustomerRouters();
        res.json({ ok: true, syncedCount });
      } catch (err) {
        sendRouteError(res, err, 'POST /api/inventaris-perangkat/sync-pelanggan');
      }
    }
  );

  // ==================== INVENTARIS NON-PERANGKAT ====================
  router.post(
    '/inventaris-non-perangkat',
    requireAuth,
    requireActiveStaff,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const namaBarang =
          typeof req.body?.nama_barang === 'string' ? req.body.nama_barang.trim() : '';
        const satuan = typeof req.body?.satuan === 'string' ? req.body.satuan.trim() : '';
        if (!namaBarang || !satuan) {
          throw new DomainError(400, 'Nama barang dan satuan wajib diisi.');
        }

        const namaNormalized = namaBarang.toLowerCase();
        const stokMinimum =
          req.body?.stok_minimum !== null &&
          req.body?.stok_minimum !== undefined &&
          req.body?.stok_minimum !== ''
            ? Number(req.body.stok_minimum)
            : null;
        const id = crypto.randomUUID();
        const now = new Date();

        await db.transaction(async (tx) => {
          const dup = await tx
            .select({ id: inventaris_non_perangkat.id })
            .from(inventaris_non_perangkat)
            .where(eq(inventaris_non_perangkat.nama_normalized, namaNormalized))
            .limit(1);
          if (dup.length > 0) {
            throw new DomainError(409, `Barang "${namaBarang}" sudah terdaftar.`);
          }

          await tx.insert(inventaris_non_perangkat).values({
            id,
            nama_barang: namaBarang,
            nama_normalized: namaNormalized,
            satuan,
            stok: 0,
            stok_minimum: Number.isFinite(stokMinimum) ? stokMinimum : null,
            keterangan:
              typeof req.body?.keterangan === 'string' ? req.body.keterangan.trim() || null : null,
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
            modul: 'inventaris_non_perangkat',
            record_id: id,
            nilai_baru: { nama_barang: namaBarang, satuan, stok: 0 },
          });
        });

        res.status(201).json({ id });
      } catch (err) {
        sendRouteError(res, err, 'POST /api/inventaris-non-perangkat');
      }
    }
  );

  router.patch(
    '/inventaris-non-perangkat/:id',
    requireAuth,
    requireActiveStaff,
    requireAdmin,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const id = String(req.params.id || '');
        const namaBarang =
          typeof req.body?.nama_barang === 'string' ? req.body.nama_barang.trim() : '';
        const satuan = typeof req.body?.satuan === 'string' ? req.body.satuan.trim() : '';
        if (!namaBarang || !satuan) {
          throw new DomainError(400, 'Nama barang dan satuan wajib diisi.');
        }

        const namaNormalized = namaBarang.toLowerCase();
        const stokMinimum =
          req.body?.stok_minimum !== null &&
          req.body?.stok_minimum !== undefined &&
          req.body?.stok_minimum !== ''
            ? Number(req.body.stok_minimum)
            : null;
        const now = new Date();

        await db.transaction(async (tx) => {
          const curRows = await tx
            .select()
            .from(inventaris_non_perangkat)
            .where(eq(inventaris_non_perangkat.id, id))
            .limit(1);
          const cur = curRows[0];
          if (!cur) throw new DomainError(404, 'Barang non-perangkat tidak ditemukan.');

          const dup = await tx
            .select({ id: inventaris_non_perangkat.id })
            .from(inventaris_non_perangkat)
            .where(
              and(
                eq(inventaris_non_perangkat.nama_normalized, namaNormalized),
                ne(inventaris_non_perangkat.id, id)
              )
            )
            .limit(1);
          if (dup.length > 0) {
            throw new DomainError(409, `Barang "${namaBarang}" sudah terdaftar.`);
          }

          await tx
            .update(inventaris_non_perangkat)
            .set({
              nama_barang: namaBarang,
              nama_normalized: namaNormalized,
              satuan,
              stok_minimum: Number.isFinite(stokMinimum) ? stokMinimum : null,
              keterangan:
                typeof req.body?.keterangan === 'string' ? req.body.keterangan.trim() || null : null,
              updated_at: now,
            })
            .where(eq(inventaris_non_perangkat.id, id));

          await catatRiwayatTx(tx, {
            aktor_id: actor.id,
            aktor_nama: actor.nama,
            aksi: 'ubah',
            modul: 'inventaris_non_perangkat',
            record_id: id,
            nilai_lama: { nama_barang: cur.nama_barang, satuan: cur.satuan },
            nilai_baru: { nama_barang: namaBarang, satuan },
          });
        });

        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'PATCH /api/inventaris-non-perangkat/:id');
      }
    }
  );

  router.patch(
    '/inventaris-non-perangkat/:id/archive',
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
            table: inventaris_non_perangkat,
            id,
            modul: 'inventaris_non_perangkat',
            notFoundMessage: 'Barang non-perangkat tidak ditemukan.',
            nextArchived,
            actor,
            onFound: async () => {
              if (nextArchived) {
                await tarikUsulanOtomatisSaatArsipTx(tx, 'inventaris_non_perangkat', id, actor);
              }
            },
          });
        });

        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'PATCH /api/inventaris-non-perangkat/:id/archive');
      }
    }
  );

  // ==================== MUTASI INVENTARIS ====================
  router.post('/mutasi', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const jenis = req.body?.jenis as JenisMutasi;
      if (!['Pengadaan', 'Pemakaian', 'Penyesuaian'].includes(jenis)) {
        throw new DomainError(400, 'Jenis mutasi tidak valid.');
      }
      const lowStockAlerts: LowStockAlertItem[] = [];
      const id = await db.transaction(async (tx) => {
        return buatMutasiInventarisTx(
          tx,
          {
            barang_id: String(req.body?.barang_id || ''),
            jenis,
            jumlah: Number(req.body?.jumlah),
            arah_penyesuaian: (req.body?.arah_penyesuaian as ArahPenyesuaian | null) ?? null,
            tanggal: String(req.body?.tanggal || ''),
            referensi_modul: req.body?.referensi_modul ?? '-',
            referensi_id: req.body?.referensi_id ?? null,
            keterangan: typeof req.body?.keterangan === 'string' ? req.body.keterangan : null,
          },
          actor,
          lowStockAlerts
        );
      });
      notifyLowStockAlerts(lowStockAlerts);
      res.status(201).json({ id });
    } catch (err) {
      sendRouteError(res, err, 'POST /api/mutasi');
    }
  });

  router.patch(
    '/mutasi/:id',
    requireAuth,
    requireActiveStaff,
    requireAdmin,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const id = String(req.params.id || '');
        await db.transaction(async (tx) => {
          await ubahStatusArsipAtauEditMutasiTx(tx, id, 'edit', actor, {
            jenis: req.body?.jenis,
            jumlah: req.body?.jumlah !== undefined ? Number(req.body.jumlah) : undefined,
            arah_penyesuaian: req.body?.arah_penyesuaian,
            tanggal: req.body?.tanggal,
            keterangan: req.body?.keterangan,
          });
        });
        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'PATCH /api/mutasi/:id');
      }
    }
  );

  router.patch(
    '/mutasi/:id/archive',
    requireAuth,
    requireActiveStaff,
    requireAdmin,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const id = String(req.params.id || '');
        const action = req.body?.diarsipkan ? 'arsip' : 'pulihkan';
        await db.transaction(async (tx) => {
          await ubahStatusArsipAtauEditMutasiTx(tx, id, action, actor);
        });
        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'PATCH /api/mutasi/:id/archive');
      }
    }
  );

  router.delete(
    '/mutasi/:id',
    requireAuth,
    requireActiveStaff,
    requireAdmin,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const id = String(req.params.id || '');
        await db.transaction(async (tx) => {
          await ubahStatusArsipAtauEditMutasiTx(tx, id, 'hapus', actor);
        });
        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'DELETE /api/mutasi/:id');
      }
    }
  );

  // ==================== ODP / TIANG DISTRIBUSI ====================
  router.post('/odp', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const kodeOdp = typeof req.body?.kode_odp === 'string' ? req.body.kode_odp.trim() : '';
      const namaOdp = typeof req.body?.nama_odp === 'string' ? req.body.nama_odp.trim() : '';
      if (!kodeOdp) {
        throw new DomainError(400, 'Kode ODP wajib diisi (misal: ODP-RT01-A).');
      }
      const kapasitasRaw = Number(req.body?.kapasitas_port ?? 8);
      if (kapasitasRaw !== 4 && kapasitasRaw !== 8) {
        throw new DomainError(
          400,
          'Jenis splitter ODP yang didukung adalah 1:4 (4 port) atau 1:8 (8 port).'
        );
      }
      const linkMapsRaw =
        typeof req.body?.link_maps === 'string' ? req.body.link_maps.trim() || null : null;
      if (linkMapsRaw && !/^https:\/\//i.test(linkMapsRaw)) {
        throw new DomainError(400, 'Link Google Maps ODP wajib diawali https://');
      }

      const id = crypto.randomUUID();
      const now = new Date();
      const finalNama = namaOdp || kodeOdp;
      const values = {
        id,
        kode_odp: kodeOdp,
        nama_odp: finalNama,
        kapasitas_port: kapasitasRaw,
        link_maps: linkMapsRaw,
        lokasi: typeof req.body?.lokasi === 'string' ? req.body.lokasi.trim() || null : null,
        keterangan:
          typeof req.body?.keterangan === 'string' ? req.body.keterangan.trim() || null : null,
        diarsipkan: false,
        diarsipkan_oleh: null,
        diarsipkan_pada: null,
        created_at: now,
        updated_at: now,
      };

      await db.transaction(async (tx) => {
        const activeOdps = await tx
          .select({ id: odp_tiang.id, kode_odp: odp_tiang.kode_odp })
          .from(odp_tiang)
          .where(eq(odp_tiang.diarsipkan, false));
        const dup = activeOdps.find(
          (o) => o.kode_odp.trim().toLowerCase() === kodeOdp.toLowerCase()
        );
        if (dup) {
          throw new DomainError(409, `Kode ODP "${kodeOdp}" sudah terdaftar dan aktif.`);
        }

        await tx.insert(odp_tiang).values(values);

        await catatRiwayatTx(tx, {
          aktor_id: actor.id,
          aktor_nama: actor.nama,
          aksi: 'tambah',
          modul: 'odp_tiang',
          record_id: id,
          nilai_baru: {
            kode_odp: kodeOdp,
            nama_odp: finalNama,
            kapasitas_port: kapasitasRaw,
            lokasi: values.lokasi,
          },
          catatan: `Menambahkan ODP / Tiang ${kodeOdp}`,
        });
      });

      res.status(201).json({ id, odp: values });
    } catch (err) {
      sendRouteError(res, err, 'POST /api/odp');
    }
  });

  router.patch(
    '/odp/:id',
    requireAuth,
    requireActiveStaff,
    requireAdmin,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const id = String(req.params.id || '').trim();
        const kodeOdp = typeof req.body?.kode_odp === 'string' ? req.body.kode_odp.trim() : '';
        const namaOdp = typeof req.body?.nama_odp === 'string' ? req.body.nama_odp.trim() : '';
        if (!kodeOdp) {
          throw new DomainError(400, 'Kode ODP wajib diisi.');
        }
        const kapasitasRaw = Number(req.body?.kapasitas_port ?? 8);
        if (!Number.isInteger(kapasitasRaw) || kapasitasRaw < 1 || kapasitasRaw > 128) {
          throw new DomainError(
            400,
            'Jenis splitter ODP yang didukung adalah 1:4 (4 port) atau 1:8 (8 port).'
          );
        }
        const linkMapsRaw =
          typeof req.body?.link_maps === 'string' ? req.body.link_maps.trim() || null : null;
        if (linkMapsRaw && !/^https:\/\//i.test(linkMapsRaw)) {
          throw new DomainError(400, 'Link Google Maps ODP wajib diawali https://');
        }

        const now = new Date();
        const finalNama = namaOdp || kodeOdp;
        const lokasi = typeof req.body?.lokasi === 'string' ? req.body.lokasi.trim() || null : null;
        const keterangan =
          typeof req.body?.keterangan === 'string' ? req.body.keterangan.trim() || null : null;

        await db.transaction(async (tx) => {
          const curRows = await tx
            .select()
            .from(odp_tiang)
            .where(eq(odp_tiang.id, id))
            .limit(1);
          const cur = curRows[0];
          if (!cur) throw new DomainError(404, 'Data ODP / Tiang tidak ditemukan.');
          if (cur.diarsipkan) {
            throw new DomainError(400, 'ODP yang diarsipkan tidak dapat diubah.');
          }
          if (kapasitasRaw !== 4 && kapasitasRaw !== 8 && kapasitasRaw !== cur.kapasitas_port) {
            throw new DomainError(
              400,
              'Jenis splitter ODP yang didukung adalah 1:4 (4 port) atau 1:8 (8 port).'
            );
          }

          const activeOdps = await tx
            .select({ id: odp_tiang.id, kode_odp: odp_tiang.kode_odp })
            .from(odp_tiang)
            .where(and(eq(odp_tiang.diarsipkan, false), ne(odp_tiang.id, id)));
          const dup = activeOdps.find(
            (o) => o.kode_odp.trim().toLowerCase() === kodeOdp.toLowerCase()
          );
          if (dup) {
            throw new DomainError(409, `Kode ODP "${kodeOdp}" sudah digunakan ODP lain.`);
          }

          const attachedCustomers = await tx
            .select({ id: pelanggan.id, port_odp: pelanggan.port_odp })
            .from(pelanggan)
            .where(and(eq(pelanggan.odp_id, id), eq(pelanggan.diarsipkan, false)));

          const maxPortUsed = attachedCustomers.reduce(
            (max, c) => (typeof c.port_odp === 'number' && c.port_odp > max ? c.port_odp : max),
            0
          );
          if (kapasitasRaw < maxPortUsed) {
            throw new DomainError(
              400,
              `Tidak dapat mengecilkan kapasitas ke ${kapasitasRaw} karena Port ${maxPortUsed} masih terisi pelanggan aktif.`
            );
          }

          await tx
            .update(odp_tiang)
            .set({
              kode_odp: kodeOdp,
              nama_odp: finalNama,
              kapasitas_port: kapasitasRaw,
              link_maps: linkMapsRaw,
              lokasi,
              keterangan,
              updated_at: now,
            })
            .where(eq(odp_tiang.id, id));

          const nextOdpLabel =
            finalNama && finalNama !== kodeOdp ? `${kodeOdp} · ${finalNama}` : kodeOdp;
          if (attachedCustomers.length > 0) {
            await tx
              .update(pelanggan)
              .set({ odp_nama: nextOdpLabel, updated_at: now })
              .where(eq(pelanggan.odp_id, id));
          }

          await catatRiwayatTx(tx, {
            aktor_id: actor.id,
            aktor_nama: actor.nama,
            aksi: 'ubah',
            modul: 'odp_tiang',
            record_id: id,
            nilai_lama: {
              kode_odp: cur.kode_odp,
              nama_odp: cur.nama_odp,
              kapasitas_port: cur.kapasitas_port,
            },
            nilai_baru: {
              kode_odp: kodeOdp,
              nama_odp: finalNama,
              kapasitas_port: kapasitasRaw,
            },
            catatan: `Memperbarui ODP ${kodeOdp}`,
          });
        });

        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'PATCH /api/odp/:id');
      }
    }
  );

  router.patch(
    '/odp/:id/archive',
    requireAuth,
    requireActiveStaff,
    requireAdmin,
    async (req: AuthRequest, res) => {
      try {
        const actor = req.staffProfile!;
        const id = String(req.params.id || '').trim();
        const nextArchived = Boolean(req.body?.diarsipkan);

        await db.transaction(async (tx) => {
          if (nextArchived) {
            const attached = await tx
              .select({ id: pelanggan.id })
              .from(pelanggan)
              .where(and(eq(pelanggan.odp_id, id), eq(pelanggan.diarsipkan, false)));
            if (attached.length > 0) {
              throw new DomainError(
                409,
                `Masih ada ${attached.length} pelanggan aktif terhubung ke ODP ini. Pindahkan ODP pelanggan tersebut sebelum mengarsipkan.`
              );
            }
          }

          await setArchiveStateTx(tx, {
            table: odp_tiang,
            id,
            modul: 'odp_tiang',
            notFoundMessage: 'Data ODP / Tiang tidak ditemukan.',
            nextArchived,
            actor,
            includeArchiveSnapshot: true,
            catatan: (cur, archived) =>
              `${archived ? 'Mengarsipkan' : 'Memulihkan'} ODP ${cur.kode_odp}`,
          });
        });

        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'PATCH /api/odp/:id/archive');
      }
    }
  );

  return router;
}
