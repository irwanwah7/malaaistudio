import { and, eq, ne } from 'drizzle-orm';
import {
  inventaris_non_perangkat,
  inventaris_perangkat,
  pelanggan,
  users,
} from '../../db/schema.ts';
import {
  ConflictError,
  normalizeIsoDateOnly,
  NotFoundError,
  resolveCustomerOdpAssignmentTx,
  syncPelangganSnFromPerangkatTx,
  syncPerangkatFromPelangganTx,
  ValidationError,
  type ModulUsulanServer,
} from '../helpers.ts';
import type { UsulanApprovalContext, UsulanModuleStrategy } from './contracts.ts';

const pelangganUsulanStrategy: UsulanModuleStrategy = {
  modul: 'pelanggan',
  async applyApproval({ tx, recordId, finalValues, actor, now }: UsulanApprovalContext) {
    const targetRows = await tx
      .select()
      .from(pelanggan)
      .where(eq(pelanggan.id, recordId))
      .limit(1);
    const target = targetRows[0];
    if (!target) throw new NotFoundError('Data sasaran usulan sudah tidak ditemukan.');
    if (target.diarsipkan) throw new ValidationError('Data sasaran sudah diarsipkan.');

    const patch: Partial<typeof pelanggan.$inferInsert> = { updated_at: now };
    if (typeof finalValues.nama === 'string' && finalValues.nama.trim()) {
      patch.nama = finalValues.nama.trim();
    }
    if (typeof finalValues.nowa === 'string' && finalValues.nowa.trim()) {
      patch.nowa = finalValues.nowa.trim();
    }
    if ('sn_perangkat' in finalValues) {
      patch.sn_perangkat =
        typeof finalValues.sn_perangkat === 'string'
          ? finalValues.sn_perangkat.trim() || null
          : null;
    }
    if ('koneksi' in finalValues) {
      patch.koneksi =
        typeof finalValues.koneksi === 'string' ? finalValues.koneksi.trim() || null : null;
    }
    if ('vlan' in finalValues) {
      patch.vlan = typeof finalValues.vlan === 'string' ? finalValues.vlan.trim() || null : null;
    }
    if ('link_maps' in finalValues) {
      patch.link_maps =
        typeof finalValues.link_maps === 'string' ? finalValues.link_maps.trim() || null : null;
    }
    if ('keterangan_lokasi' in finalValues) {
      patch.keterangan_lokasi =
        typeof finalValues.keterangan_lokasi === 'string'
          ? finalValues.keterangan_lokasi.trim() || null
          : null;
    }
    if ('odp_id' in finalValues || 'port_odp' in finalValues) {
      const nextOdpId = 'odp_id' in finalValues
        ? typeof finalValues.odp_id === 'string'
          ? finalValues.odp_id.trim() || null
          : null
        : target.odp_id;
      const nextPort = 'port_odp' in finalValues ? finalValues.port_odp : target.port_odp;
      const resolvedOdp = await resolveCustomerOdpAssignmentTx(tx, {
        odpId: nextOdpId,
        portOdp: nextPort,
        excludePelangganId: recordId,
      });
      patch.odp_id = resolvedOdp.odp_id;
      patch.odp_nama = resolvedOdp.odp_nama;
      patch.port_odp = resolvedOdp.port_odp;
    }

    await tx.update(pelanggan).set(patch).where(eq(pelanggan.id, recordId));

    const mergedCustomer = {
      id: target.id,
      nama: patch.nama ?? target.nama,
      nowa: patch.nowa ?? target.nowa,
      sn_perangkat: 'sn_perangkat' in patch ? patch.sn_perangkat : target.sn_perangkat,
      koneksi: 'koneksi' in patch ? patch.koneksi : target.koneksi,
      vlan: 'vlan' in patch ? patch.vlan : target.vlan,
      teknisi_nama: target.teknisi_nama,
      link_maps: 'link_maps' in patch ? patch.link_maps : target.link_maps,
      keterangan_lokasi:
        'keterangan_lokasi' in patch ? patch.keterangan_lokasi : target.keterangan_lokasi,
    };

    await syncPerangkatFromPelangganTx(tx, {
      customer: mergedCustomer,
      oldCustomerName: target.nama,
      actor,
      reason: `Sinkron otomatis dari usulan perubahan pelanggan "${mergedCustomer.nama}" yang disetujui`,
    });
  },
};

const inventarisPerangkatUsulanStrategy: UsulanModuleStrategy = {
  modul: 'inventaris_perangkat',
  async applyApproval({ tx, recordId, finalValues, actor, now }: UsulanApprovalContext) {
    const targetRows = await tx
      .select()
      .from(inventaris_perangkat)
      .where(eq(inventaris_perangkat.id, recordId))
      .limit(1);
    const target = targetRows[0];
    if (!target) throw new NotFoundError('Data sasaran usulan sudah tidak ditemukan.');
    if (target.diarsipkan) throw new ValidationError('Data sasaran sudah diarsipkan.');

    const patch: Partial<typeof inventaris_perangkat.$inferInsert> = { updated_at: now };
    if (typeof finalValues.nama === 'string' && finalValues.nama.trim()) {
      patch.nama = finalValues.nama.trim();
    }
    if ('tipe' in finalValues) {
      patch.tipe = typeof finalValues.tipe === 'string' ? finalValues.tipe.trim() || null : null;
    }
    if ('sn_serial' in finalValues) {
      const nextSn =
        typeof finalValues.sn_serial === 'string' ? finalValues.sn_serial.trim() || null : null;
      const nextSnNorm = nextSn ? nextSn.toLowerCase() : null;
      if (nextSnNorm) {
        const dup = await tx
          .select({ id: inventaris_perangkat.id })
          .from(inventaris_perangkat)
          .where(
            and(
              eq(inventaris_perangkat.sn_normalized, nextSnNorm),
              ne(inventaris_perangkat.id, recordId)
            )
          )
          .limit(1);
        if (dup.length > 0) {
          throw new ConflictError(`Serial Number "${nextSn}" sudah digunakan perangkat lain.`);
        }
      }
      patch.sn_serial = nextSn;
      patch.sn_normalized = nextSnNorm;
    }
    if (
      finalValues.kondisi === 'Baik' ||
      finalValues.kondisi === 'Terpasang' ||
      finalValues.kondisi === 'Rusak' ||
      finalValues.kondisi === 'Nonaktif'
    ) {
      patch.kondisi = finalValues.kondisi;
    }
    if ('lokasi_pemegang' in finalValues) {
      patch.lokasi_pemegang =
        typeof finalValues.lokasi_pemegang === 'string'
          ? finalValues.lokasi_pemegang.trim() || null
          : null;
    }
    if ('keterangan' in finalValues) {
      patch.keterangan =
        typeof finalValues.keterangan === 'string' ? finalValues.keterangan.trim() || null : null;
    }
    if ('tanggal_beli' in finalValues) {
      patch.tanggal_beli = normalizeIsoDateOnly(finalValues.tanggal_beli, 'Tanggal beli');
    }
    if ('garansi_sampai' in finalValues) {
      patch.garansi_sampai = normalizeIsoDateOnly(finalValues.garansi_sampai, 'Garansi sampai');
    }

    await tx
      .update(inventaris_perangkat)
      .set(patch)
      .where(eq(inventaris_perangkat.id, recordId));

    await syncPelangganSnFromPerangkatTx(
      tx,
      {
        id: recordId,
        nama: patch.nama ?? target.nama,
        kondisi: patch.kondisi ?? target.kondisi,
        lokasi_pemegang:
          'lokasi_pemegang' in patch ? (patch.lokasi_pemegang ?? null) : target.lokasi_pemegang,
        sn_serial: 'sn_serial' in patch ? (patch.sn_serial ?? null) : target.sn_serial,
        diarsipkan: target.diarsipkan,
      },
      actor
    );
  },
};

const inventarisNonPerangkatUsulanStrategy: UsulanModuleStrategy = {
  modul: 'inventaris_non_perangkat',
  async applyApproval({ tx, recordId, finalValues, now }: UsulanApprovalContext) {
    const targetRows = await tx
      .select()
      .from(inventaris_non_perangkat)
      .where(eq(inventaris_non_perangkat.id, recordId))
      .limit(1);
    const target = targetRows[0];
    if (!target) throw new NotFoundError('Data sasaran usulan sudah tidak ditemukan.');
    if (target.diarsipkan) throw new ValidationError('Data sasaran sudah diarsipkan.');

    delete finalValues.stok;
    const patch: Partial<typeof inventaris_non_perangkat.$inferInsert> = { updated_at: now };
    if (typeof finalValues.nama_barang === 'string' && finalValues.nama_barang.trim()) {
      const nextName = finalValues.nama_barang.trim();
      const nextNorm = nextName.toLowerCase();
      const dup = await tx
        .select({ id: inventaris_non_perangkat.id })
        .from(inventaris_non_perangkat)
        .where(
          and(
            eq(inventaris_non_perangkat.nama_normalized, nextNorm),
            ne(inventaris_non_perangkat.id, recordId)
          )
        )
        .limit(1);
      if (dup.length > 0) {
        throw new ConflictError(`Nama barang "${nextName}" sudah digunakan.`);
      }
      patch.nama_barang = nextName;
      patch.nama_normalized = nextNorm;
    }
    if (typeof finalValues.satuan === 'string' && finalValues.satuan.trim()) {
      patch.satuan = finalValues.satuan.trim();
    }
    if ('stok_minimum' in finalValues) {
      const sMin =
        finalValues.stok_minimum === null || finalValues.stok_minimum === ''
          ? null
          : Number(finalValues.stok_minimum);
      patch.stok_minimum = sMin !== null && Number.isFinite(sMin) ? sMin : null;
    }
    if ('keterangan' in finalValues) {
      patch.keterangan =
        typeof finalValues.keterangan === 'string' ? finalValues.keterangan.trim() || null : null;
    }

    await tx
      .update(inventaris_non_perangkat)
      .set(patch)
      .where(eq(inventaris_non_perangkat.id, recordId));
  },
};

const usersUsulanStrategy: UsulanModuleStrategy = {
  modul: 'users',
  async applyApproval({ tx, recordId, finalValues, now }: UsulanApprovalContext) {
    const targetRows = await tx.select().from(users).where(eq(users.id, recordId)).limit(1);
    const target = targetRows[0];
    if (!target) throw new NotFoundError('Akun pengguna sasaran tidak ditemukan.');
    if (!target.aktif) throw new ValidationError('Akun pengguna sasaran nonaktif.');
    if (typeof finalValues.nama !== 'string' || !finalValues.nama.trim()) {
      throw new ValidationError('Nama usulan tidak valid.');
    }
    await tx
      .update(users)
      .set({ nama: finalValues.nama.trim(), updated_at: now })
      .where(eq(users.id, recordId));
  },
};

/**
 * OCP Registry mapping each ModulUsulanServer to an interchangeable UsulanModuleStrategy (LSP).
 * Adding support for a new module only registers a new strategy here.
 */
export const USULAN_STRATEGIES = new Map<ModulUsulanServer, UsulanModuleStrategy>([
  ['pelanggan', pelangganUsulanStrategy],
  ['inventaris_perangkat', inventarisPerangkatUsulanStrategy],
  ['inventaris_non_perangkat', inventarisNonPerangkatUsulanStrategy],
  ['users', usersUsulanStrategy],
]);

export function getUsulanStrategy(modul: string): UsulanModuleStrategy | undefined {
  return USULAN_STRATEGIES.get(modul as ModulUsulanServer);
}
