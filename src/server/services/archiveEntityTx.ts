import { eq } from 'drizzle-orm';
import type { PgColumn, PgTable, PgTableWithColumns, TableConfig } from 'drizzle-orm/pg-core';
import { catatRiwayatTx, NotFoundError, type ActorRef, type DbExecutor } from '../helpers.ts';

interface ArchiveableTableConfig extends TableConfig {
  columns: {
    id: PgColumn;
    diarsipkan: PgColumn;
    diarsipkan_oleh: PgColumn;
    diarsipkan_pada: PgColumn;
    updated_at: PgColumn;
  };
}

interface ArchiveableTableColumns {
  id: PgColumn;
  diarsipkan: PgColumn;
  diarsipkan_oleh: PgColumn;
  diarsipkan_pada: PgColumn;
  updated_at: PgColumn;
}

/**
 * SRP reusable transactional archive/restore handler for entities that implement
 * the standard archive columns (LSP structural contract).
 */
export async function setArchiveStateTx<TTable extends PgTableWithColumns<ArchiveableTableConfig>>(
  tx: DbExecutor,
  opts: {
    table: TTable;
    id: string;
    modul: string;
    notFoundMessage: string;
    nextArchived: boolean;
    actor: ActorRef;
    onFound?: (row: TTable['$inferSelect']) => Promise<void>;
    catatan?: (row: TTable['$inferSelect'], nextArchived: boolean) => string | undefined;
    includeArchiveSnapshot?: boolean;
  }
): Promise<void> {
  const tableRef = opts.table as unknown as PgTable;
  const cols = opts.table as unknown as ArchiveableTableColumns;

  const rows = await tx.select().from(tableRef).where(eq(cols.id, opts.id)).limit(1);
  const cur = rows[0] as TTable['$inferSelect'] | undefined;
  if (!cur) {
    throw new NotFoundError(opts.notFoundMessage);
  }

  const now = new Date();
  await tx
    .update(tableRef)
    .set({
      diarsipkan: opts.nextArchived,
      diarsipkan_oleh: opts.nextArchived ? opts.actor.id : null,
      diarsipkan_pada: opts.nextArchived ? now : null,
      updated_at: now,
    } as Record<string, unknown>)
    .where(eq(cols.id, opts.id));

  if (opts.onFound) {
    await opts.onFound(cur);
  }

  await catatRiwayatTx(tx, {
    aktor_id: opts.actor.id,
    aktor_nama: opts.actor.nama,
    aksi: opts.nextArchived ? 'arsip' : 'pulihkan',
    modul: opts.modul,
    record_id: opts.id,
    ...(opts.includeArchiveSnapshot
      ? {
          nilai_lama: {
            diarsipkan: Boolean((cur as unknown as { diarsipkan?: boolean }).diarsipkan),
          },
          nilai_baru: { diarsipkan: opts.nextArchived },
        }
      : {}),
    ...(opts.catatan ? { catatan: opts.catatan(cur, opts.nextArchived) } : {}),
  });
}
