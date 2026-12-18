import { count, lt } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { pengaturan, riwayat } from '../../db/schema.ts';
import { catatRiwayatTx, getWitaParts } from '../helpers.ts';

export const RIWAYAT_CLEANUP_STATUS_KEY = 'riwayat_cleanup_status';

export interface RiwayatCleanupPreview {
  retentionDays: number;
  totalRows: number;
  eligibleCount: number;
  cutoffIso: string;
}

export interface RiwayatCleanupExecutionResult {
  ok: true;
  deletedCount: number;
  retentionDays: number;
  at: string;
  message: string;
}

export function clampRiwayatRetentionDays(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return 90;
  return Math.max(7, Math.min(3650, Math.round(num)));
}

export function clampRiwayatCleanupIntervalHours(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return 24;
  return Math.max(1, Math.min(720, Math.round(num)));
}

export async function previewRiwayatCleanup(rawRetentionDays?: unknown): Promise<RiwayatCleanupPreview> {
  const retentionDays = clampRiwayatRetentionDays(rawRetentionDays);
  const cutoff = new Date(Date.now() - retentionDays * 86_400_000);

  const [totalRow, eligibleRow] = await Promise.all([
    db.select({ c: count() }).from(riwayat),
    db.select({ c: count() }).from(riwayat).where(lt(riwayat.waktu, cutoff)),
  ]);

  return {
    retentionDays,
    totalRows: Number(totalRow[0]?.c || 0),
    eligibleCount: Number(eligibleRow[0]?.c || 0),
    cutoffIso: cutoff.toISOString(),
  };
}

export async function executeRiwayatCleanup(params: {
  retentionDays?: unknown;
  mode: 'auto' | 'manual';
  actorId: string;
  actorName: string;
}): Promise<RiwayatCleanupExecutionResult> {
  const retentionDays = clampRiwayatRetentionDays(params.retentionDays);
  const now = new Date();
  const cutoff = new Date(now.getTime() - retentionDays * 86_400_000);
  const wita = getWitaParts(now);

  try {
    const deletedCount = await db.transaction(async (tx) => {
      const deletedRows = await tx
        .delete(riwayat)
        .where(lt(riwayat.waktu, cutoff))
        .returning({ id: riwayat.id });

      const removed = deletedRows.length;
      const modeLabel = params.mode === 'auto' ? 'Otomatis' : 'Manual';
      const msg =
        removed > 0
          ? `${removed} log riwayat lebih lama dari ${retentionDays} hari berhasil dihapus (${modeLabel}).`
          : `Tidak ada log riwayat lebih lama dari ${retentionDays} hari yang perlu dihapus (${modeLabel}).`;

      if (removed > 0 || params.mode === 'manual') {
        await catatRiwayatTx(tx, {
          aktor_id: params.actorId,
          aktor_nama: params.actorName,
          aksi: 'hapus',
          modul: 'riwayat',
          record_id: 'riwayat_cleanup',
          nilai_baru: {
            mode: params.mode,
            retentionDays,
            deletedCount: removed,
            cutoffIso: cutoff.toISOString(),
          },
          catatan: msg,
        });
      }

      const statusPayload = JSON.stringify({
        status: 'success',
        at: wita.waktuLengkapWita,
        lastRunAtMs: now.getTime(),
        deletedCount: removed,
        retentionDays,
        mode: params.mode,
        message: msg,
      });

      await tx
        .insert(pengaturan)
        .values({
          kunci: RIWAYAT_CLEANUP_STATUS_KEY,
          nilai: statusPayload,
          updated_at: now,
          updated_by: params.actorId,
        })
        .onConflictDoUpdate({
          target: pengaturan.kunci,
          set: {
            nilai: statusPayload,
            updated_at: now,
            updated_by: params.actorId,
          },
        });

      return removed;
    });

    const modeLabel = params.mode === 'auto' ? 'Otomatis' : 'Manual';
    const message =
      deletedCount > 0
        ? `${deletedCount} log riwayat (> ${retentionDays} hari) telah dibersihkan (${modeLabel}).`
        : `Tidak ada log riwayat (> ${retentionDays} hari) untuk dihapus.`;

    return {
      ok: true,
      deletedCount,
      retentionDays,
      at: wita.waktuLengkapWita,
      message,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Gagal membersihkan log riwayat.';
    const errorPayload = JSON.stringify({
      status: 'error',
      at: wita.waktuLengkapWita,
      lastRunAtMs: now.getTime(),
      deletedCount: 0,
      retentionDays,
      mode: params.mode,
      message: errMsg,
    });

    await db
      .insert(pengaturan)
      .values({
        kunci: RIWAYAT_CLEANUP_STATUS_KEY,
        nilai: errorPayload,
        updated_at: now,
        updated_by: params.actorId,
      })
      .onConflictDoUpdate({
        target: pengaturan.kunci,
        set: {
          nilai: errorPayload,
          updated_at: now,
          updated_by: params.actorId,
        },
      })
      .catch(() => {});

    throw err;
  }
}
