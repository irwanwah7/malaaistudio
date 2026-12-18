import { eq, or } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { inventaris_perangkat, pelanggan, perbaikan } from '../../db/schema.ts';
import { DomainError, getSecretFromDb, validateExternalHttpsUrl } from '../helpers.ts';
import type { AppsScriptDriveConfig, DriveWebhookGateway } from './contracts.ts';

export const ALLOWED_MEDIA_FOLDERS = new Set([
  'pelanggan',
  'perbaikan',
  'inventaris_perangkat',
  'komentar',
  'pesan',
  'pengumuman',
  'branding',
]);

export const ALLOWED_MEDIA_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const MAX_MEDIA_BYTES = 1024 * 1024 - 1;
export const MAX_DRIVE_FETCH_BYTES = 4 * 1024 * 1024;

const DRIVE_MEDIA_CACHE_TTL_MS = 10 * 60 * 1000;
const DRIVE_MEDIA_CACHE_MAX = 40;

class InMemoryMediaCache {
  private readonly cache = new Map<string, { mimeType: string; buf: Buffer; at: number }>();

  set(id: string, mimeType: string, buf: Buffer): void {
    if (this.cache.size >= DRIVE_MEDIA_CACHE_MAX) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) this.cache.delete(oldestKey);
    }
    this.cache.set(id, { mimeType, buf, at: Date.now() });
  }

  get(id: string): { mimeType: string; buf: Buffer } | null {
    const entry = this.cache.get(id);
    if (!entry) return null;
    if (Date.now() - entry.at > DRIVE_MEDIA_CACHE_TTL_MS) {
      this.cache.delete(id);
      return null;
    }
    return { mimeType: entry.mimeType, buf: entry.buf };
  }

  delete(id: string): void {
    this.cache.delete(id);
  }
}

export const driveMediaCache = new InMemoryMediaCache();

export function matchesImageMagicBytes(buf: Buffer, mimeType: string): boolean {
  if (mimeType === 'image/jpeg') {
    return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return (
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (mimeType === 'image/webp') {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

export function sanitizeDriveBaseName(raw: string): string {
  return raw
    .replace(/[\\/:*?"<>|\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 140)
    .trim();
}

type DriveLabelResolver = (recordId: string, mediaPath: string | null) => Promise<string | null>;

/**
 * OCP Registry: adding Drive filename formatting for a new folder only
 * requires registering a resolver entry here without editing core upload/rename code.
 */
const DRIVE_LABEL_RESOLVERS = new Map<string, DriveLabelResolver>([
  [
    'pelanggan',
    async (recordId, mediaPath) => {
      const cond = mediaPath
        ? or(eq(pelanggan.id, recordId), eq(pelanggan.foto_rumah_path, mediaPath))
        : eq(pelanggan.id, recordId);
      const [row] = await db
        .select({
          nama: pelanggan.nama,
          keterangan_lokasi: pelanggan.keterangan_lokasi,
        })
        .from(pelanggan)
        .where(cond)
        .limit(1);
      if (!row) return null;
      const combined = [row.nama, row.keterangan_lokasi]
        .map((s) => (s || '').trim())
        .filter(Boolean)
        .join(' - ');
      return sanitizeDriveBaseName(combined) || null;
    },
  ],
  [
    'perbaikan',
    async (recordId, mediaPath) => {
      const cond = mediaPath
        ? or(
            eq(perbaikan.id, recordId),
            eq(perbaikan.foto_sebelum_path, mediaPath),
            eq(perbaikan.foto_sesudah_path, mediaPath)
          )
        : eq(perbaikan.id, recordId);
      const [row] = await db
        .select({
          pelanggan_id: perbaikan.pelanggan_id,
          pelanggan_nama: perbaikan.pelanggan_nama,
          foto_sebelum_path: perbaikan.foto_sebelum_path,
          foto_sesudah_path: perbaikan.foto_sesudah_path,
        })
        .from(perbaikan)
        .where(cond)
        .limit(1);
      if (!row) return null;

      let custAddr = '';
      if (row.pelanggan_id) {
        const [cust] = await db
          .select({ keterangan_lokasi: pelanggan.keterangan_lokasi })
          .from(pelanggan)
          .where(eq(pelanggan.id, row.pelanggan_id))
          .limit(1);
        custAddr = (cust?.keterangan_lokasi || '').trim();
      }

      const phaseTag =
        mediaPath && row.foto_sebelum_path === mediaPath
          ? 'Sebelum'
          : mediaPath && row.foto_sesudah_path === mediaPath
            ? 'Sesudah'
            : 'Perbaikan';

      const combined = [row.pelanggan_nama, custAddr, phaseTag]
        .map((s) => (s || '').trim())
        .filter(Boolean)
        .join(' - ');
      return sanitizeDriveBaseName(combined) || null;
    },
  ],
  [
    'inventaris_perangkat',
    async (recordId, mediaPath) => {
      const cond = mediaPath
        ? or(eq(inventaris_perangkat.id, recordId), eq(inventaris_perangkat.foto_path, mediaPath))
        : eq(inventaris_perangkat.id, recordId);
      const [row] = await db
        .select({
          nama: inventaris_perangkat.nama,
          lokasi_pemegang: inventaris_perangkat.lokasi_pemegang,
        })
        .from(inventaris_perangkat)
        .where(cond)
        .limit(1);
      if (!row) return null;
      const combined = [row.nama, row.lokasi_pemegang]
        .map((s) => (s || '').trim())
        .filter(Boolean)
        .join(' - ');
      return sanitizeDriveBaseName(combined) || null;
    },
  ],
]);

export async function resolveRecordDriveLabel(
  folder: string,
  recordId: string,
  mediaId?: string
): Promise<string | null> {
  const resolver = DRIVE_LABEL_RESOLVERS.get(folder);
  if (!resolver) return null;
  const mediaPath = mediaId ? `media_db:${mediaId}` : null;
  return resolver(recordId, mediaPath);
}

export async function resolveDriveMediaFileName(
  folder: string,
  recordId: string,
  ext: string,
  options?: {
    explicitLabel?: string;
    mediaId?: string;
    suffixFallback?: string;
  }
): Promise<string> {
  const cleanExplicit =
    typeof options?.explicitLabel === 'string'
      ? sanitizeDriveBaseName(options.explicitLabel)
      : '';
  if (cleanExplicit) {
    return `${cleanExplicit}.${ext}`;
  }

  const dbLabel = await resolveRecordDriveLabel(folder, recordId, options?.mediaId);
  if (dbLabel) {
    return `${dbLabel}.${ext}`;
  }

  if (folder === 'branding') {
    return `logo_aplikasi.${ext}`;
  }

  const safeRec = sanitizeDriveBaseName(recordId) || 'foto';
  const suffix = options?.suffixFallback || String(Date.now());
  return `${safeRec}_${suffix}.${ext}`;
}

export class AppsScriptDriveGateway implements DriveWebhookGateway {
  async getConfig(): Promise<AppsScriptDriveConfig> {
    const savedSheets = await getSecretFromDb('sheets');
    const webhookUrl =
      (typeof savedSheets.webhook_url === 'string' ? savedSheets.webhook_url.trim() : '') ||
      process.env.SHEETS_WEBHOOK_URL?.trim() ||
      '';
    const webhookToken =
      (typeof savedSheets.webhook_token === 'string' ? savedSheets.webhook_token.trim() : '') ||
      process.env.SHEETS_WEBHOOK_TOKEN?.trim() ||
      '';
    return {
      driveEnabled: Boolean(savedSheets.drive_enabled),
      webhookUrl,
      webhookToken,
    };
  }

  async callEndpoint(
    targetUrl: string,
    targetToken: string,
    payload: Record<string, unknown>,
    timeoutMs = 30_000
  ): Promise<Record<string, unknown>> {
    const parsedUrl = await validateExternalHttpsUrl(targetUrl);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(parsedUrl.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${targetToken}`,
        },
        body: JSON.stringify({
          token: targetToken,
          ...payload,
        }),
        signal: controller.signal,
      });
      const text = await response.text();
      let parsedResp: Record<string, unknown> = {};
      try {
        parsedResp = JSON.parse(text);
      } catch {
        parsedResp = { raw: text.slice(0, 300) };
      }
      if (!response.ok || parsedResp?.ok === false) {
        const remoteErr =
          typeof parsedResp?.error === 'string' && parsedResp.error.trim()
            ? parsedResp.error.trim()
            : `HTTP ${response.status}`;
        if (remoteErr === 'Unauthorized') {
          throw new DomainError(
            502,
            'Apps Script menolak token (Unauthorized). Pastikan Webhook Token sama dengan SYNC_TOKEN.'
          );
        }
        throw new DomainError(502, `Apps Script Drive error: ${remoteErr}`);
      }
      return parsedResp;
    } finally {
      clearTimeout(timeout);
    }
  }
}

export const driveGateway: DriveWebhookGateway = new AppsScriptDriveGateway();
