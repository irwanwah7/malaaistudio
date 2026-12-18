import { and, eq, isNull, lte } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { layanan_gangguan, pengaturan } from '../db/schema.ts';
import { getAppSettingsFromDb, getSecretFromDb, syncMissingCustomerRouters } from './helpers.ts';
import {
  clampRiwayatCleanupIntervalHours,
  clampRiwayatRetentionDays,
  executeRiwayatCleanup,
} from './services/riwayatCleanupService.ts';
import { executeSheetsSync } from './sheetsSync.ts';
import { sendWebPushToUsers } from './webPush.ts';

const SCHEDULER_TICK_MS = 60_000;
const INITIAL_DELAY_MS = 20_000;
const SLA_UNCLAIMED_MINUTES = 60;
const SLA_ALERTED_SETTING_KEY = 'sla_alerted_gangguan';
const MAX_TRACKED_SLA_ALERTS = 250;

let schedulerTimer: NodeJS.Timeout | null = null;
let initialTimer: NodeJS.Timeout | null = null;
let routerBackfillTimer: NodeJS.Timeout | null = null;
let isTickRunning = false;

function parseWitaDateTimeToMs(witaStr?: string): number {
  if (!witaStr || typeof witaStr !== 'string') return 0;
  const match = witaStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return 0;
  const [, y, m, d, hh, mm, ss = '00'] = match;
  // WITA is UTC+8 -> convert to UTC epoch ms
  return Date.UTC(Number(y), Number(m) - 1, Number(d), Number(hh) - 8, Number(mm), Number(ss));
}

async function runAutoSheetsSyncTick(): Promise<void> {
  const [settings, sheetsSecret] = await Promise.all([
    getAppSettingsFromDb(),
    getSecretFromDb('sheets'),
  ]);

  const webhookUrl =
    (typeof sheetsSecret.webhook_url === 'string' ? sheetsSecret.webhook_url.trim() : '') ||
    process.env.SHEETS_WEBHOOK_URL?.trim() ||
    '';
  const webhookToken =
    (typeof sheetsSecret.webhook_token === 'string' ? sheetsSecret.webhook_token.trim() : '') ||
    process.env.SHEETS_WEBHOOK_TOKEN?.trim() ||
    '';

  if (!webhookUrl || !webhookToken) {
    return;
  }

  const intervalMin = Math.max(1, Math.min(1440, settings.interval_sinkron_sheets || 15));
  const intervalMs = intervalMin * 60_000;

  const lastRunAtMs =
    typeof settings.sheets_last_sync?.lastRunAtMs === 'number' &&
    Number.isFinite(settings.sheets_last_sync.lastRunAtMs)
      ? settings.sheets_last_sync.lastRunAtMs
      : parseWitaDateTimeToMs(settings.sheets_last_sync?.at);

  const nowMs = Date.now();
  if (lastRunAtMs > 0 && nowMs - lastRunAtMs < intervalMs) {
    return;
  }

  try {
    const result = await executeSheetsSync({
      mode: 'auto',
      actorId: 'system_scheduler',
    });
    if (result.status === 'success') {
      console.log(
        `[AutoSheetsSync] Berhasil (${result.totalRows} baris ke ${result.syncedModules} tab pada ${result.wita} WITA)`
      );
    }
  } catch (err) {
    console.error('[AutoSheetsSync] Gagal:', err instanceof Error ? err.message : err);
  }
}

async function runUnclaimedGangguanSlaTick(): Promise<void> {
  const cutoff = new Date(Date.now() - SLA_UNCLAIMED_MINUTES * 60_000);
  const overdueRows = await db
    .select({
      id: layanan_gangguan.id,
      pelanggan_nama: layanan_gangguan.pelanggan_nama,
      keluhan: layanan_gangguan.keluhan,
      created_at: layanan_gangguan.created_at,
    })
    .from(layanan_gangguan)
    .where(
      and(
        eq(layanan_gangguan.diarsipkan, false),
        eq(layanan_gangguan.status, 'Baru'),
        isNull(layanan_gangguan.diambil_pada),
        lte(layanan_gangguan.created_at, cutoff)
      )
    );

  if (overdueRows.length === 0) return;

  const settingRow = await db
    .select()
    .from(pengaturan)
    .where(eq(pengaturan.kunci, SLA_ALERTED_SETTING_KEY))
    .limit(1);

  let alertedEntries: Array<{ id: string; at: number }> = [];
  if (settingRow[0]?.nilai) {
    try {
      const parsed = JSON.parse(settingRow[0].nilai);
      if (Array.isArray(parsed)) {
        alertedEntries = parsed.filter(
          (item): item is { id: string; at: number } =>
            typeof item?.id === 'string' && typeof item?.at === 'number'
        );
      }
    } catch {
      alertedEntries = [];
    }
  }

  const alertedSet = new Set(alertedEntries.map((e) => e.id));
  const freshOverdue = overdueRows.filter((row) => !alertedSet.has(row.id));
  if (freshOverdue.length === 0) return;

  const nowMs = Date.now();
  for (const row of freshOverdue) {
    const snippet = row.keluhan.trim().slice(0, 80);
    await sendWebPushToUsers(
      { includeAllActive: true },
      {
        title: `Gangguan Belum Diambil (> ${SLA_UNCLAIMED_MINUTES} mnt)`,
        body: `${row.pelanggan_nama}: ${snippet}`,
        targetPage: 'layanan_gangguan',
        tag: `malahotspot-sla-${row.id}`,
      }
    ).catch((err) => {
      console.error('[SLA Alert] Gagal mengirim push gangguan:', err);
    });
    alertedEntries.push({ id: row.id, at: nowMs });
  }

  const pruned = alertedEntries.slice(-MAX_TRACKED_SLA_ALERTS);
  const now = new Date();
  await db
    .insert(pengaturan)
    .values({
      kunci: SLA_ALERTED_SETTING_KEY,
      nilai: JSON.stringify(pruned),
      updated_at: now,
      updated_by: 'system_scheduler',
    })
    .onConflictDoUpdate({
      target: pengaturan.kunci,
      set: {
        nilai: JSON.stringify(pruned),
        updated_at: now,
        updated_by: 'system_scheduler',
      },
    });
}

async function runAutoRiwayatCleanupTick(): Promise<void> {
  const settings = await getAppSettingsFromDb();
  if (!settings.riwayat_auto_cleanup_enabled) {
    return;
  }

  const intervalHours = clampRiwayatCleanupIntervalHours(settings.riwayat_cleanup_interval_hours);
  const intervalMs = intervalHours * 3_600_000;
  const retentionDays = clampRiwayatRetentionDays(settings.riwayat_retention_days);

  const lastRunAtMs =
    typeof settings.riwayat_last_cleanup?.lastRunAtMs === 'number' &&
    Number.isFinite(settings.riwayat_last_cleanup.lastRunAtMs)
      ? settings.riwayat_last_cleanup.lastRunAtMs
      : parseWitaDateTimeToMs(settings.riwayat_last_cleanup?.at);

  const nowMs = Date.now();
  if (lastRunAtMs > 0 && nowMs - lastRunAtMs < intervalMs) {
    return;
  }

  try {
    const result = await executeRiwayatCleanup({
      retentionDays,
      mode: 'auto',
      actorId: 'system_scheduler',
      actorName: 'Penjadwal Sistem',
    });
    if (result.deletedCount > 0) {
      console.log(
        `[AutoRiwayatCleanup] ${result.deletedCount} log audit (> ${result.retentionDays} hari) dihapus pada ${result.at} WITA`
      );
    }
  } catch (err) {
    console.error('[AutoRiwayatCleanup] Gagal:', err instanceof Error ? err.message : err);
  }
}

async function runSchedulerCycle(): Promise<void> {
  if (isTickRunning) return;
  isTickRunning = true;
  try {
    await runAutoSheetsSyncTick();
    await runAutoRiwayatCleanupTick();
    await runUnclaimedGangguanSlaTick();
  } catch (err) {
    console.error('[Scheduler] Kesalahan siklus latar belakang:', err);
  } finally {
    isTickRunning = false;
  }
}

export function startBackgroundSchedulers(): void {
  if (!routerBackfillTimer) {
    routerBackfillTimer = setTimeout(() => {
      void syncMissingCustomerRouters()
        .then((count) => {
          if (count > 0) {
            console.log(`[RouterSync] ${count} router pelanggan disinkronkan ke daftar perangkat.`);
          }
        })
        .catch((err) => {
          console.error('[RouterSync] Gagal menyinkronkan router pelanggan:', err instanceof Error ? err.message : err);
        });
    }, 3_000);
    routerBackfillTimer.unref?.();
  }

  if (schedulerTimer || initialTimer) return;
  initialTimer = setTimeout(() => {
    void runSchedulerCycle();
    schedulerTimer = setInterval(() => {
      void runSchedulerCycle();
    }, SCHEDULER_TICK_MS);
    schedulerTimer.unref?.();
  }, INITIAL_DELAY_MS);
  initialTimer.unref?.();
}

export function stopBackgroundSchedulers(): void {
  if (routerBackfillTimer) {
    clearTimeout(routerBackfillTimer);
    routerBackfillTimer = null;
  }
  if (initialTimer) {
    clearTimeout(initialTimer);
    initialTimer = null;
  }
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}
