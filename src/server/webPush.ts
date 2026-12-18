import crypto from 'node:crypto';
import { generateVAPIDKeys, sendNotification } from 'web-push';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { pengaturan_rahasia, push_subscriptions, users } from '../db/schema.ts';
import { getSecretFromDb } from './helpers.ts';

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export interface WebPushPayload {
  title: string;
  body: string;
  targetPage: string;
  senderId?: string | null;
  tag?: string;
  url?: string;
}

export interface WebPushAudience {
  userIds?: Array<string | null | undefined>;
  includeAdmins?: boolean;
  includeAllActive?: boolean;
  excludeUserId?: string | null;
}

const DEFAULT_VAPID_SUBJECT = 'mailto:irwanwah7@gmail.com';
let cachedVapidConfig: VapidConfig | null = null;
let vapidLoadPromise: Promise<VapidConfig> | null = null;

function normalizeVapidSubject(raw?: string | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return DEFAULT_VAPID_SUBJECT;
  if (trimmed.startsWith('mailto:') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  return `mailto:${trimmed}`;
}

export async function getOrCreateVapidConfig(): Promise<VapidConfig> {
  if (cachedVapidConfig) return cachedVapidConfig;
  if (vapidLoadPromise) return vapidLoadPromise;

  vapidLoadPromise = (async () => {
    const envPublic = process.env.VAPID_PUBLIC_KEY?.trim() || '';
    const envPrivate = process.env.VAPID_PRIVATE_KEY?.trim() || '';
    const envSubject = normalizeVapidSubject(process.env.VAPID_SUBJECT);

    if (envPublic && envPrivate) {
      const cfg: VapidConfig = {
        publicKey: envPublic,
        privateKey: envPrivate,
        subject: envSubject,
      };
      cachedVapidConfig = cfg;
      return cfg;
    }

    const dbSecret = await getSecretFromDb('vapid');
    const existingPublic =
      typeof dbSecret.publicKey === 'string' ? dbSecret.publicKey.trim() : '';
    const existingPrivate =
      typeof dbSecret.privateKey === 'string' ? dbSecret.privateKey.trim() : '';
    const existingSubject = normalizeVapidSubject(
      typeof dbSecret.subject === 'string' ? dbSecret.subject : envSubject
    );

    if (existingPublic && existingPrivate) {
      const cfg: VapidConfig = {
        publicKey: existingPublic,
        privateKey: existingPrivate,
        subject: existingSubject,
      };
      cachedVapidConfig = cfg;
      return cfg;
    }

    const generated = generateVAPIDKeys();
    const now = new Date();
    await db
      .insert(pengaturan_rahasia)
      .values({
        kunci: 'vapid',
        data: {
          publicKey: generated.publicKey,
          privateKey: generated.privateKey,
          subject: envSubject,
        },
        updated_at: now,
        updated_by: 'system',
      })
      .onConflictDoNothing({ target: pengaturan_rahasia.kunci });

    // Re-read to stay consistent if two workers raced on first initialization
    const confirmed = await getSecretFromDb('vapid');
    const finalPublic =
      typeof confirmed.publicKey === 'string' && confirmed.publicKey.trim()
        ? confirmed.publicKey.trim()
        : generated.publicKey;
    const finalPrivate =
      typeof confirmed.privateKey === 'string' && confirmed.privateKey.trim()
        ? confirmed.privateKey.trim()
        : generated.privateKey;

    const cfg: VapidConfig = {
      publicKey: finalPublic,
      privateKey: finalPrivate,
      subject: envSubject,
    };
    cachedVapidConfig = cfg;
    return cfg;
  })();

  try {
    return await vapidLoadPromise;
  } finally {
    vapidLoadPromise = null;
  }
}

export function isValidPushKey(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return /^[A-Za-z0-9_-]{10,512}=*$/.test(trimmed);
}

export async function upsertPushSubscription(params: {
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string | null;
}) {
  const now = new Date();
  const id = crypto.randomUUID();
  await db
    .insert(push_subscriptions)
    .values({
      id,
      user_id: params.userId,
      endpoint: params.endpoint,
      p256dh: params.p256dh,
      auth: params.auth,
      user_agent: params.userAgent ? params.userAgent.slice(0, 300) : null,
      created_at: now,
      updated_at: now,
    })
    .onConflictDoUpdate({
      target: push_subscriptions.endpoint,
      set: {
        user_id: params.userId,
        p256dh: params.p256dh,
        auth: params.auth,
        user_agent: params.userAgent ? params.userAgent.slice(0, 300) : null,
        updated_at: now,
      },
    });
}

async function resolveActiveRecipientIds(audience: WebPushAudience): Promise<string[]> {
  const exclude = audience.excludeUserId || null;

  if (audience.includeAllActive) {
    const activeUsers = await db
      .select({ id: users.id })
      .from(users)
      .where(
        exclude
          ? and(eq(users.aktif, true), ne(users.id, exclude))
          : eq(users.aktif, true)
      );
    return activeUsers.map((u) => u.id);
  }

  const candidateIds = new Set<string>();
  for (const uid of audience.userIds || []) {
    if (typeof uid === 'string' && uid.trim() && uid !== exclude) {
      candidateIds.add(uid.trim());
    }
  }

  if (audience.includeAdmins) {
    const adminRows = await db
      .select({ id: users.id })
      .from(users)
      .where(
        exclude
          ? and(eq(users.aktif, true), eq(users.role, 'admin'), ne(users.id, exclude))
          : and(eq(users.aktif, true), eq(users.role, 'admin'))
      );
    for (const row of adminRows) {
      candidateIds.add(row.id);
    }
  }

  if (candidateIds.size === 0) return [];

  const activeMatching = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.aktif, true), inArray(users.id, Array.from(candidateIds))));

  return activeMatching.map((u) => u.id);
}

export async function sendWebPushToUsers(
  audience: WebPushAudience,
  payload: WebPushPayload
): Promise<{ sent: number; failed: number; removed: number }> {
  const targetUserIds = await resolveActiveRecipientIds(audience);
  if (targetUserIds.length === 0) {
    return { sent: 0, failed: 0, removed: 0 };
  }

  const subs = await db
    .select()
    .from(push_subscriptions)
    .where(inArray(push_subscriptions.user_id, targetUserIds));

  if (subs.length === 0) {
    return { sent: 0, failed: 0, removed: 0 };
  }

  const vapid = await getOrCreateVapidConfig();
  const bodyString = JSON.stringify({
    title: payload.title,
    body: payload.body,
    targetPage: payload.targetPage,
    senderId: payload.senderId ?? null,
    tag: payload.tag || `malahotspot-${payload.targetPage}`,
    url:
      payload.url ||
      `/?page=${encodeURIComponent(payload.targetPage)}${
        payload.senderId ? `&sender=${encodeURIComponent(payload.senderId)}` : ''
      }`,
  });

  const staleIds: string[] = [];
  let sent = 0;
  let failed = 0;

  await Promise.allSettled(
    subs.map(async (sub) => {
      try {
        await sendNotification(
          {
            endpoint: sub.endpoint,
            keys: {
              p256dh: sub.p256dh,
              auth: sub.auth,
            },
          },
          bodyString,
          {
            TTL: 60 * 60 * 12,
            vapidDetails: {
              subject: vapid.subject,
              publicKey: vapid.publicKey,
              privateKey: vapid.privateKey,
            },
          }
        );
        sent += 1;
      } catch (err) {
        failed += 1;
        const statusCode =
          typeof err === 'object' && err !== null && 'statusCode' in err
            ? Number((err as { statusCode?: unknown }).statusCode)
            : 0;
        if (statusCode === 404 || statusCode === 410) {
          staleIds.push(sub.id);
        }
      }
    })
  );

  if (staleIds.length > 0) {
    await db.delete(push_subscriptions).where(inArray(push_subscriptions.id, staleIds));
  }

  return { sent, failed, removed: staleIds.length };
}

export function dispatchWebPushSafe(audience: WebPushAudience, payload: WebPushPayload): void {
  void sendWebPushToUsers(audience, payload).catch((err) => {
    console.error('[WebPush] Failed dispatching background notification:', err);
  });
}
