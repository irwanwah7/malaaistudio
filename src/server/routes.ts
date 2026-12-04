import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { Router, type Response } from 'express';
import { and, asc, desc, eq, ne, or, inArray, isNull } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  absen_hadir,
  inventaris_non_perangkat,
  inventaris_perangkat,
  komentar_tugas,
  layanan_gangguan,
  mutasi_inventaris,
  pelanggan,
  pemasangan,
  pengaturan,
  pengaturan_rahasia,
  pengumuman,
  perbaikan,
  pesan_langsung,
  riwayat,
  tugas_lembur,
  users,
  usulan_aktif_lock,
  usulan_perubahan,
} from '../db/schema.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import {
  requireAdmin,
  requireAuth,
  requireActiveStaff,
  type AuthRequest,
} from '../middleware/auth.ts';
import {
  autoCatatAbsenDariTugasTx,
  buatMutasiInventarisTx,
  calculateOvertimeHoursServer,
  catatRiwayatTx,
  DomainError,
  getAppSettingsFromDb,
  getSecretFromDb,
  getWitaParts,
  sanitizeSnapshot,
  simpanPemasanganDenganSinkronTx,
  simpanPerbaikanDenganSinkronTx,
  tarikUsulanOtomatisSaatArsipTx,
  ubahStatusArsipAtauEditMutasiTx,
  type ArahPenyesuaian,
  type JenisMutasi,
  type ModulUsulanServer,
} from './helpers.ts';

const BOOTSTRAP_ADMIN_UID = 'wcXM5jCdu9SHG4RDxzXVfiibWO63';
const BOOTSTRAP_ADMIN_EMAIL = 'irwanwah7@gmail.com';
const TEN_MINUTES_MS = 10 * 60 * 1000;

function isBootstrapEligible(decoded?: AuthRequest['user']): boolean {
  if (!decoded) return false;
  if (decoded.uid === BOOTSTRAP_ADMIN_UID) return true;
  return (
    typeof decoded.email === 'string' &&
    decoded.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL &&
    decoded.email_verified === true
  );
}

function sendRouteError(res: Response, err: unknown, label: string) {
  if (err instanceof DomainError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  const pgCode =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  if (pgCode === '23505') {
    res.status(409).json({ error: 'Data duplikat terdeteksi. Periksa kembali isian unik Anda.' });
    return;
  }
  console.error(`[API Error] ${label}:`, err);
  res.status(500).json({ error: 'Terjadi kesalahan pada server. Silakan coba lagi.' });
}

// ==================== QR SECRET & TOKEN STORE ====================
const EPHEMERAL_QR_SECRET = crypto.randomBytes(32).toString('hex');
let adminConfiguredQrSecret = '';
let qrSecretLoadedFromDb = false;

async function ensureQrSecretLoaded() {
  if (qrSecretLoadedFromDb) return;
  try {
    const data = await getSecretFromDb('qr');
    const saved = typeof data.qr_secret === 'string' ? data.qr_secret.trim() : '';
    if (saved.length >= 16) {
      adminConfiguredQrSecret = saved;
    }
    qrSecretLoadedFromDb = true;
  } catch (err) {
    console.error('Failed loading QR secret lazily:', err);
  }
}

function getActiveQrSecret(): { secret: string; mode: 'admin' | 'env' | 'ephemeral' } {
  if (adminConfiguredQrSecret.length >= 16) {
    return { secret: adminConfiguredQrSecret, mode: 'admin' };
  }
  const envQr = process.env.QR_SECRET?.trim() || '';
  if (envQr.length >= 16) {
    return { secret: envQr, mode: 'env' };
  }
  return { secret: EPHEMERAL_QR_SECRET, mode: 'ephemeral' };
}

interface ActiveQrEntry {
  jti: string;
  expMs: number;
  issuedBy: string;
  used: boolean;
}

const activeQrTokens = new Map<string, ActiveQrEntry>();

function cleanupExpiredQrTokens() {
  const now = Date.now();
  for (const [key, entry] of activeQrTokens.entries()) {
    if (entry.expMs < now - 60_000) {
      activeQrTokens.delete(key);
    }
  }
}

function signQrPayload(payloadObj: { jti: string; iat: number; exp: number }): string {
  const { secret } = getActiveQrSecret();
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
  return `${payloadB64}.${sig}`;
}

function verifyQrSignature(token: string): { jti: string; iat: number; exp: number } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const { secret } = getActiveQrSecret();
  const expectedSig = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (typeof decoded?.jti !== 'string' || typeof decoded?.exp !== 'number') return null;
    return decoded;
  } catch {
    return null;
  }
}

// ==================== SSRF VALIDATION FOR WEBHOOK ====================
function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    return (
      lower === '::1' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe80')
    );
  }
  return true;
}

async function validateExternalHttpsUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new DomainError(400, 'Format URL webhook tidak valid.');
  }
  if (parsed.protocol !== 'https:') {
    throw new DomainError(400, 'URL webhook wajib menggunakan protokol HTTPS.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new DomainError(400, 'Host tujuan webhook tidak diizinkan.');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new DomainError(400, 'Alamat IP tujuan webhook tidak diizinkan.');
    }
  } else {
    try {
      const resolved = await dns.lookup(host, { all: true });
      for (const addr of resolved) {
        if (isPrivateIp(addr.address)) {
          throw new DomainError(400, 'Host webhook mengarah ke jaringan privat.');
        }
      }
    } catch (err) {
      if (err instanceof DomainError) throw err;
      throw new DomainError(400, 'Gagal memverifikasi domain webhook.');
    }
  }
  return parsed;
}

export const apiRouter = Router();

// ==================== HEALTH ====================
apiRouter.get('/health', (_req, res) => {
  res.json({ ok: true, wita: getWitaParts() });
});

// ==================== AUTH & BOOTSTRAP ====================
apiRouter.get('/auth/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const uid = req.user!.uid;
    const rows = await db.select().from(users).where(eq(users.id, uid)).limit(1);
    const staff = rows[0];
    if (!staff) {
      res.json({
        profile: null,
        reason: 'PROFILE_NOT_FOUND',
        allowBootstrap: isBootstrapEligible(req.user),
      });
      return;
    }
    if (!staff.aktif) {
      res.json({
        profile: null,
        reason: 'ACCOUNT_INACTIVE',
        allowBootstrap: false,
      });
      return;
    }
    res.json({
      profile: {
        ...staff,
        role: staff.role === 'admin' ? 'admin' : 'teknisi',
      },
      reason: null,
      allowBootstrap: false,
    });
  } catch (err) {
    sendRouteError(res, err, 'GET /api/auth/me');
  }
});

apiRouter.post('/auth/bootstrap', requireAuth, async (req: AuthRequest, res) => {
  try {
    const decoded = req.user!;
    if (!isBootstrapEligible(decoded)) {
      throw new DomainError(403, 'Akun Anda tidak memenuhi syarat bootstrap Admin.');
    }
    const now = new Date();
    const nama =
      (typeof req.body?.nama === 'string' && req.body.nama.trim()) ||
      decoded.name ||
      'Administrator Utama';
    const email = (decoded.email || BOOTSTRAP_ADMIN_EMAIL).toLowerCase();

    await db
      .insert(users)
      .values({
        id: decoded.uid,
        nama,
        email,
        telepon: null,
        role: 'admin',
        aktif: true,
        created_at: now,
        updated_at: now,
      })
      .onConflictDoNothing();

    const rows = await db.select().from(users).where(eq(users.id, decoded.uid)).limit(1);
    const staff = rows[0];
    if (!staff) {
      throw new DomainError(500, 'Gagal menginisialisasi akun admin.');
    }
    res.json({ profile: staff });
  } catch (err) {
    sendRouteError(res, err, 'POST /api/auth/bootstrap');
  }
});

// ==================== BOOTSTRAP DATA LOAD ====================
apiRouter.get('/bootstrap', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
  try {
    const staff = req.staffProfile!;
    const isAdmin = staff.role === 'admin';

    const [
      usersRows,
      pelangganRows,
      gangguanRows,
      absenRows,
      perbaikanRows,
      perangkatRows,
      nonPerangkatRows,
      pemasanganRows,
      mutasiRows,
      pengumumanRows,
      pesanRows,
      usulanRows,
      lemburRows,
      settings,
    ] = await Promise.all([
      db
        .select({
          id: users.id,
          nama: users.nama,
          role: users.role,
          aktif: users.aktif,
          updated_at: users.updated_at,
        })
        .from(users)
        .orderBy(asc(users.nama)),
      db.select().from(pelanggan).orderBy(asc(pelanggan.nama)),
      db.select().from(layanan_gangguan).orderBy(desc(layanan_gangguan.created_at)),
      db.select().from(absen_hadir).orderBy(desc(absen_hadir.tanggal)),
      db.select().from(perbaikan).orderBy(desc(perbaikan.created_at)),
      db.select().from(inventaris_perangkat).orderBy(asc(inventaris_perangkat.nama)),
      db.select().from(inventaris_non_perangkat).orderBy(asc(inventaris_non_perangkat.nama_barang)),
      db.select().from(pemasangan).orderBy(desc(pemasangan.created_at)),
      db.select().from(mutasi_inventaris).orderBy(desc(mutasi_inventaris.created_at)),
      isAdmin
        ? db.select().from(pengumuman).orderBy(desc(pengumuman.created_at))
        : db
            .select()
            .from(pengumuman)
            .where(eq(pengumuman.diarsipkan, false))
            .orderBy(desc(pengumuman.created_at)),
      isAdmin
        ? db.select().from(pesan_langsung).orderBy(desc(pesan_langsung.created_at))
        : db
            .select()
            .from(pesan_langsung)
            .where(
              or(
                eq(pesan_langsung.pengirim_id, staff.id),
                eq(pesan_langsung.penerima_id, staff.id)
              )
            )
            .orderBy(desc(pesan_langsung.created_at)),
      db.select().from(usulan_perubahan).orderBy(desc(usulan_perubahan.created_at)),
      db.select().from(tugas_lembur).orderBy(desc(tugas_lembur.created_at)),
      getAppSettingsFromDb(),
    ]);

    res.json({
      profile: staff,
      usersPublic: usersRows,
      pelanggan: pelangganRows,
      gangguan: gangguanRows,
      absen: absenRows,
      perbaikan: perbaikanRows,
      perangkat: perangkatRows,
      nonPerangkat: nonPerangkatRows,
      pemasangan: pemasanganRows,
      mutasi: mutasiRows,
      pengumuman: pengumumanRows,
      pesan: pesanRows,
      usulan: usulanRows,
      lembur: lemburRows,
      settings,
    });
  } catch (err) {
    sendRouteError(res, err, 'GET /api/bootstrap');
  }
});

// ==================== USERS (ADMIN) ====================
apiRouter.get('/users', requireAuth, requireActiveStaff, requireAdmin, async (_req, res) => {
  try {
    const rows = await db.select().from(users).orderBy(asc(users.nama));
    res.json({ items: rows });
  } catch (err) {
    sendRouteError(res, err, 'GET /api/users');
  }
});

apiRouter.post('/users', requireAuth, requireActiveStaff, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const actor = req.staffProfile!;
    const nama = typeof req.body?.nama === 'string' ? req.body.nama.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const telepon = typeof req.body?.telepon === 'string' ? req.body.telepon.trim() || null : null;
    const role = req.body?.role === 'admin' ? 'admin' : 'teknisi';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!nama || !email || password.length < 6) {
      throw new DomainError(400, 'Nama, email, dan kata sandi (min. 6 karakter) wajib diisi.');
    }

    let createdUid = '';
    try {
      const userRecord = await adminAuth.createUser({
        email,
        password,
        displayName: nama,
      });
      createdUid = userRecord.uid;
    } catch (authErr: unknown) {
      const code =
        typeof authErr === 'object' && authErr !== null && 'code' in authErr
          ? String((authErr as { code?: unknown }).code)
          : '';
      if (code === 'auth/email-already-exists') {
        throw new DomainError(409, 'Email sudah terdaftar di Firebase Authentication.');
      }
      if (code === 'auth/invalid-email') {
        throw new DomainError(400, 'Format email tidak valid.');
      }
      if (code === 'auth/weak-password') {
        throw new DomainError(400, 'Kata sandi terlalu lemah (minimal 6 karakter).');
      }
      throw authErr;
    }

    const now = new Date();
    try {
      await db.transaction(async (tx) => {
        await tx.insert(users).values({
          id: createdUid,
          nama,
          email,
          telepon,
          role,
          aktif: true,
          created_at: now,
          updated_at: now,
        });
        await catatRiwayatTx(tx, {
          aktor_id: actor.id,
          aktor_nama: actor.nama,
          aksi: 'tambah',
          modul: 'users',
          record_id: createdUid,
          nilai_baru: { nama, email, role },
        });
      });
    } catch (dbErr) {
      await adminAuth.deleteUser(createdUid).catch(() => undefined);
      throw dbErr;
    }

    res.status(201).json({ id: createdUid });
  } catch (err) {
    sendRouteError(res, err, 'POST /api/users');
  }
});

apiRouter.patch(
  '/users/:id',
  requireAuth,
  requireActiveStaff,
  requireAdmin,
  async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const targetId = String(req.params.id || '');
      const nama = typeof req.body?.nama === 'string' ? req.body.nama.trim() : '';
      const telepon =
        typeof req.body?.telepon === 'string' ? req.body.telepon.trim() || null : null;
      const role = req.body?.role === 'admin' ? 'admin' : 'teknisi';
      const aktif = Boolean(req.body?.aktif);
      const reassignMode = req.body?.reassignMode === 'clear' ? 'clear' : 'reassign';
      const replacementId =
        typeof req.body?.replacementId === 'string' ? req.body.replacementId.trim() : '';

      if (!nama) {
        throw new DomainError(400, 'Nama pengguna wajib diisi.');
      }
      if (targetId === actor.id && !aktif) {
        throw new DomainError(400, 'Anda tidak dapat menonaktifkan akun Anda sendiri.');
      }
      if (targetId === actor.id && role !== actor.role) {
        throw new DomainError(400, 'Anda tidak dapat mengubah peran akun Anda sendiri.');
      }

      await db.transaction(async (tx) => {
        const targetRows = await tx
          .select()
          .from(users)
          .where(eq(users.id, targetId))
          .limit(1);
        const target = targetRows[0];
        if (!target) {
          throw new DomainError(404, 'Pengguna tidak ditemukan.');
        }

        const deactivating = target.aktif && !aktif;
        const now = new Date();
        let impactedCount = 0;

        if (deactivating) {
          const [gList, pList, rList] = await Promise.all([
            tx
              .select()
              .from(layanan_gangguan)
              .where(
                and(
                  eq(layanan_gangguan.diarsipkan, false),
                  ne(layanan_gangguan.status, 'Selesai'),
                  or(
                    eq(layanan_gangguan.ditugaskan_ke_id, targetId),
                    eq(layanan_gangguan.teknisi_pendamping_id, targetId)
                  )
                )
              ),
            tx
              .select()
              .from(pemasangan)
              .where(
                and(
                  eq(pemasangan.diarsipkan, false),
                  ne(pemasangan.status, 'Selesai'),
                  or(
                    eq(pemasangan.ditugaskan_ke_id, targetId),
                    eq(pemasangan.teknisi_pendamping_id, targetId)
                  )
                )
              ),
            tx
              .select()
              .from(perbaikan)
              .where(
                and(
                  eq(perbaikan.diarsipkan, false),
                  ne(perbaikan.status, 'Selesai'),
                  or(
                    eq(perbaikan.teknisi_id, targetId),
                    eq(perbaikan.teknisi_pendamping_id, targetId)
                  )
                )
              ),
          ]);

          impactedCount = gList.length + pList.length + rList.length;

          if (impactedCount > 0) {
            let repUser: typeof target | null = null;
            if (replacementId) {
              const repRows = await tx
                .select()
                .from(users)
                .where(and(eq(users.id, replacementId), eq(users.aktif, true)))
                .limit(1);
              repUser = repRows[0] ?? null;
            }
            if (repUser && repUser.id === targetId) {
              repUser = null;
            }
            if (reassignMode === 'reassign' && !repUser) {
              throw new DomainError(400, 'Pilih teknisi pengganti aktif untuk memindahkan tugas.');
            }
            const needsPerbaikanMain = rList.some((r) => r.teknisi_id === targetId);
            if (reassignMode === 'clear' && needsPerbaikanMain && !repUser) {
              throw new DomainError(
                400,
                'Tugas Perbaikan aktif membutuhkan teknisi utama pengganti.'
              );
            }

            for (const g of gList) {
              const patch: Partial<typeof layanan_gangguan.$inferInsert> = { updated_at: now };
              if (g.ditugaskan_ke_id === targetId) {
                patch.ditugaskan_ke_id = reassignMode === 'reassign' ? repUser!.id : null;
                patch.ditugaskan_ke_nama = reassignMode === 'reassign' ? repUser!.nama : null;
              }
              if (g.teknisi_pendamping_id === targetId) {
                const sameAsMain = g.ditugaskan_ke_id === repUser?.id;
                patch.teknisi_pendamping_id =
                  reassignMode === 'reassign' && !sameAsMain ? repUser!.id : null;
                patch.teknisi_pendamping_nama =
                  reassignMode === 'reassign' && !sameAsMain ? repUser!.nama : null;
              }
              await tx
                .update(layanan_gangguan)
                .set(patch)
                .where(eq(layanan_gangguan.id, g.id));
            }

            for (const p of pList) {
              const patch: Partial<typeof pemasangan.$inferInsert> = { updated_at: now };
              if (p.ditugaskan_ke_id === targetId) {
                patch.ditugaskan_ke_id = reassignMode === 'reassign' ? repUser!.id : null;
                patch.ditugaskan_ke_nama = reassignMode === 'reassign' ? repUser!.nama : null;
              }
              if (p.teknisi_pendamping_id === targetId) {
                const sameAsMain = p.ditugaskan_ke_id === repUser?.id;
                patch.teknisi_pendamping_id =
                  reassignMode === 'reassign' && !sameAsMain ? repUser!.id : null;
                patch.teknisi_pendamping_nama =
                  reassignMode === 'reassign' && !sameAsMain ? repUser!.nama : null;
              }
              await tx.update(pemasangan).set(patch).where(eq(pemasangan.id, p.id));
            }

            for (const r of rList) {
              const patch: Partial<typeof perbaikan.$inferInsert> = { updated_at: now };
              if (r.teknisi_id === targetId && repUser) {
                patch.teknisi_id = repUser.id;
                patch.teknisi_nama = repUser.nama;
              }
              if (r.teknisi_pendamping_id === targetId) {
                const sameAsMain = r.teknisi_id === repUser?.id;
                patch.teknisi_pendamping_id =
                  reassignMode === 'reassign' && repUser && !sameAsMain ? repUser.id : null;
                patch.teknisi_pendamping_nama =
                  reassignMode === 'reassign' && repUser && !sameAsMain ? repUser.nama : null;
              }
              await tx.update(perbaikan).set(patch).where(eq(perbaikan.id, r.id));
            }
          }
        }

        await tx
          .update(users)
          .set({
            nama,
            telepon,
            role,
            aktif,
            updated_at: now,
          })
          .where(eq(users.id, targetId));

        await catatRiwayatTx(tx, {
          aktor_id: actor.id,
          aktor_nama: actor.nama,
          aksi: 'ubah',
          modul: 'users',
          record_id: targetId,
          nilai_lama: { nama: target.nama, role: target.role, aktif: target.aktif },
          nilai_baru: { nama, role, aktif },
          catatan:
            deactivating && impactedCount > 0
              ? `Nonaktifkan user & selesaikan ${impactedCount} tugas aktif`
              : 'Pembaruan profil/peran pengguna',
        });
      });

      res.json({ ok: true });
    } catch (err) {
      sendRouteError(res, err, 'PATCH /api/users/:id');
    }
  }
);

// ==================== PELANGGAN ====================
apiRouter.post('/pelanggan', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
  try {
    const actor = req.staffProfile!;
    const nama = typeof req.body?.nama === 'string' ? req.body.nama.trim() : '';
    const nowa = typeof req.body?.nowa === 'string' ? req.body.nowa.trim() : '';
    if (!nama || !nowa) {
      throw new DomainError(400, 'Nama pelanggan dan No. WA wajib diisi.');
    }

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
      link_maps:
        typeof req.body?.link_maps === 'string' ? req.body.link_maps.trim() || null : null,
      keterangan_lokasi:
        typeof req.body?.keterangan_lokasi === 'string'
          ? req.body.keterangan_lokasi.trim() || null
          : null,
      foto_rumah: typeof req.body?.foto_rumah === 'string' ? req.body.foto_rumah || null : null,
      foto_rumah_path:
        typeof req.body?.foto_rumah_path === 'string' ? req.body.foto_rumah_path || null : null,
      diarsipkan: false,
      diarsipkan_oleh: null,
      diarsipkan_pada: null,
      created_at: now,
      updated_at: now,
    };

    await db.transaction(async (tx) => {
      await tx.insert(pelanggan).values(values);
      await catatRiwayatTx(tx, {
        aktor_id: actor.id,
        aktor_nama: actor.nama,
        aksi: 'tambah',
        modul: 'pelanggan',
        record_id: id,
        nilai_baru: { nama, nowa, koneksi: values.koneksi, vlan: values.vlan },
        catatan: `Menambahkan pelanggan ${nama}`,
      });
    });

    res.status(201).json({ id });
  } catch (err) {
    sendRouteError(res, err, 'POST /api/pelanggan');
  }
});

apiRouter.patch('/pelanggan/:id', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
  try {
    const actor = req.staffProfile!;
    const id = String(req.params.id || '');
    const now = new Date();

    await db.transaction(async (tx) => {
      const existingRows = await tx.select().from(pelanggan).where(eq(pelanggan.id, id)).limit(1);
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
        const updateData = {
          nama,
          nowa,
          sn_perangkat:
            typeof req.body?.sn_perangkat === 'string' ? req.body.sn_perangkat.trim() || null : null,
          koneksi: typeof req.body?.koneksi === 'string' ? req.body.koneksi.trim() || null : null,
          vlan: typeof req.body?.vlan === 'string' ? req.body.vlan.trim() || null : null,
          teknisi_id:
            typeof req.body?.teknisi_id === 'string' ? req.body.teknisi_id.trim() || null : null,
          teknisi_nama:
            typeof req.body?.teknisi_nama === 'string'
              ? req.body.teknisi_nama.trim() || null
              : null,
          link_maps:
            typeof req.body?.link_maps === 'string' ? req.body.link_maps.trim() || null : null,
          keterangan_lokasi:
            typeof req.body?.keterangan_lokasi === 'string'
              ? req.body.keterangan_lokasi.trim() || null
              : null,
          foto_rumah: typeof req.body?.foto_rumah === 'string' ? req.body.foto_rumah || null : null,
          foto_rumah_path:
            typeof req.body?.foto_rumah_path === 'string'
              ? req.body.foto_rumah_path || null
              : null,
          updated_at: now,
        };
        await tx.update(pelanggan).set(updateData).where(eq(pelanggan.id, id));
        await catatRiwayatTx(tx, {
          aktor_id: actor.id,
          aktor_nama: actor.nama,
          aksi: 'ubah',
          modul: 'pelanggan',
          record_id: id,
          nilai_lama: { nama: old.nama, nowa: old.nowa, koneksi: old.koneksi, vlan: old.vlan },
          nilai_baru: { nama, nowa, koneksi: updateData.koneksi, vlan: updateData.vlan },
          catatan: `Admin mengubah data pelanggan ${nama}`,
        });
      } else {
        const keterangan_lokasi =
          typeof req.body?.keterangan_lokasi === 'string'
            ? req.body.keterangan_lokasi.trim() || null
            : null;
        const foto_rumah =
          typeof req.body?.foto_rumah === 'string' ? req.body.foto_rumah || null : null;
        const foto_rumah_path =
          typeof req.body?.foto_rumah_path === 'string' ? req.body.foto_rumah_path || null : null;

        await tx
          .update(pelanggan)
          .set({
            keterangan_lokasi,
            foto_rumah,
            foto_rumah_path,
            updated_at: now,
          })
          .where(eq(pelanggan.id, id));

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

    res.json({ ok: true });
  } catch (err) {
    sendRouteError(res, err, 'PATCH /api/pelanggan/:id');
  }
});

apiRouter.patch(
  '/pelanggan/:id/archive',
  requireAuth,
  requireActiveStaff,
  requireAdmin,
  async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const id = String(req.params.id || '');
      const nextArchived = Boolean(req.body?.diarsipkan);
      const now = new Date();

      await db.transaction(async (tx) => {
        const rows = await tx.select().from(pelanggan).where(eq(pelanggan.id, id)).limit(1);
        const cur = rows[0];
        if (!cur) throw new DomainError(404, 'Data pelanggan tidak ditemukan.');

        await tx
          .update(pelanggan)
          .set({
            diarsipkan: nextArchived,
            diarsipkan_oleh: nextArchived ? actor.id : null,
            diarsipkan_pada: nextArchived ? now : null,
            updated_at: now,
          })
          .where(eq(pelanggan.id, id));

        if (nextArchived) {
          await tarikUsulanOtomatisSaatArsipTx(tx, 'pelanggan', id, actor);
        }

        await catatRiwayatTx(tx, {
          aktor_id: actor.id,
          aktor_nama: actor.nama,
          aksi: nextArchived ? 'arsip' : 'pulihkan',
          modul: 'pelanggan',
          record_id: id,
          nilai_lama: { diarsipkan: cur.diarsipkan },
          nilai_baru: { diarsipkan: nextArchived },
          catatan: `${nextArchived ? 'Mengarsipkan' : 'Memulihkan'} pelanggan ${cur.nama}`,
        });
      });

      res.json({ ok: true });
    } catch (err) {
      sendRouteError(res, err, 'PATCH /api/pelanggan/:id/archive');
    }
  }
);

// ==================== INVENTARIS PERANGKAT ====================
apiRouter.post(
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
      const id = crypto.randomUUID();
      const now = new Date();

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

        const kondisi =
          req.body?.kondisi === 'Terpasang' ||
          req.body?.kondisi === 'Rusak' ||
          req.body?.kondisi === 'Nonaktif'
            ? req.body.kondisi
            : 'Baik';

        await tx.insert(inventaris_perangkat).values({
          id,
          nama,
          tipe: typeof req.body?.tipe === 'string' ? req.body.tipe.trim() || null : null,
          sn_serial: snSerial,
          sn_normalized: snNormalized,
          kondisi,
          lokasi_pemegang:
            typeof req.body?.lokasi_pemegang === 'string'
              ? req.body.lokasi_pemegang.trim() || null
              : null,
          foto: typeof req.body?.foto === 'string' ? req.body.foto || null : null,
          foto_path: typeof req.body?.foto_path === 'string' ? req.body.foto_path || null : null,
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
          modul: 'inventaris_perangkat',
          record_id: id,
          nilai_baru: { nama, sn_serial: snSerial, kondisi },
        });
      });

      res.status(201).json({ id });
    } catch (err) {
      sendRouteError(res, err, 'POST /api/inventaris-perangkat');
    }
  }
);

apiRouter.patch(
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

        await tx
          .update(inventaris_perangkat)
          .set({
            nama,
            tipe: typeof req.body?.tipe === 'string' ? req.body.tipe.trim() || null : null,
            sn_serial: snSerial,
            sn_normalized: snNormalized,
            kondisi,
            lokasi_pemegang:
              typeof req.body?.lokasi_pemegang === 'string'
                ? req.body.lokasi_pemegang.trim() || null
                : null,
            foto: typeof req.body?.foto === 'string' ? req.body.foto || null : null,
            foto_path: typeof req.body?.foto_path === 'string' ? req.body.foto_path || null : null,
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
          nilai_lama: { nama: cur.nama, kondisi: cur.kondisi },
          nilai_baru: { nama, kondisi },
        });
      });

      res.json({ ok: true });
    } catch (err) {
      sendRouteError(res, err, 'PATCH /api/inventaris-perangkat/:id');
    }
  }
);

apiRouter.patch(
  '/inventaris-perangkat/:id/archive',
  requireAuth,
  requireActiveStaff,
  requireAdmin,
  async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const id = String(req.params.id || '');
      const nextArchived = Boolean(req.body?.diarsipkan);
      const now = new Date();

      await db.transaction(async (tx) => {
        const curRows = await tx
          .select()
          .from(inventaris_perangkat)
          .where(eq(inventaris_perangkat.id, id))
          .limit(1);
        const cur = curRows[0];
        if (!cur) throw new DomainError(404, 'Perangkat tidak ditemukan.');

        await tx
          .update(inventaris_perangkat)
          .set({
            diarsipkan: nextArchived,
            diarsipkan_oleh: nextArchived ? actor.id : null,
            diarsipkan_pada: nextArchived ? now : null,
            updated_at: now,
          })
          .where(eq(inventaris_perangkat.id, id));

        if (nextArchived) {
          await tarikUsulanOtomatisSaatArsipTx(tx, 'inventaris_perangkat', id, actor);
        }

        await catatRiwayatTx(tx, {
          aktor_id: actor.id,
          aktor_nama: actor.nama,
          aksi: nextArchived ? 'arsip' : 'pulihkan',
          modul: 'inventaris_perangkat',
          record_id: id,
        });
      });

      res.json({ ok: true });
    } catch (err) {
      sendRouteError(res, err, 'PATCH /api/inventaris-perangkat/:id/archive');
    }
  }
);

// ==================== INVENTARIS NON-PERANGKAT ====================
apiRouter.post(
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

apiRouter.patch(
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

apiRouter.patch(
  '/inventaris-non-perangkat/:id/archive',
  requireAuth,
  requireActiveStaff,
  requireAdmin,
  async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const id = String(req.params.id || '');
      const nextArchived = Boolean(req.body?.diarsipkan);
      const now = new Date();

      await db.transaction(async (tx) => {
        const curRows = await tx
          .select()
          .from(inventaris_non_perangkat)
          .where(eq(inventaris_non_perangkat.id, id))
          .limit(1);
        const cur = curRows[0];
        if (!cur) throw new DomainError(404, 'Barang non-perangkat tidak ditemukan.');

        await tx
          .update(inventaris_non_perangkat)
          .set({
            diarsipkan: nextArchived,
            diarsipkan_oleh: nextArchived ? actor.id : null,
            diarsipkan_pada: nextArchived ? now : null,
            updated_at: now,
          })
          .where(eq(inventaris_non_perangkat.id, id));

        if (nextArchived) {
          await tarikUsulanOtomatisSaatArsipTx(tx, 'inventaris_non_perangkat', id, actor);
        }

        await catatRiwayatTx(tx, {
          aktor_id: actor.id,
          aktor_nama: actor.nama,
          aksi: nextArchived ? 'arsip' : 'pulihkan',
          modul: 'inventaris_non_perangkat',
          record_id: id,
        });
      });

      res.json({ ok: true });
    } catch (err) {
      sendRouteError(res, err, 'PATCH /api/inventaris-non-perangkat/:id/archive');
    }
  }
);

// ==================== MUTASI INVENTARIS ====================
apiRouter.post('/mutasi', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
  try {
    const actor = req.staffProfile!;
    const jenis = req.body?.jenis as JenisMutasi;
    if (!['Pengadaan', 'Pemakaian', 'Penyesuaian'].includes(jenis)) {
      throw new DomainError(400, 'Jenis mutasi tidak valid.');
    }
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
        actor
      );
    });
    res.status(201).json({ id });
  } catch (err) {
    sendRouteError(res, err, 'POST /api/mutasi');
  }
});

apiRouter.patch(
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

apiRouter.patch(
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

apiRouter.delete(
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

// ==================== LAYANAN GANGGUAN ====================
apiRouter.post('/layanan-gangguan', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
  try {
    const actor = req.staffProfile!;
    const isAdmin = actor.role === 'admin';
    const pelangganId = typeof req.body?.pelanggan_id === 'string' ? req.body.pelanggan_id.trim() : '';
    const keluhan = typeof req.body?.keluhan === 'string' ? req.body.keluhan.trim() : '';
    if (!pelangganId || !keluhan) {
      throw new DomainError(400, 'Pelanggan aktif dan keluhan wajib diisi.');
    }

    const id = crypto.randomUUID();
    const now = new Date();

    await db.transaction(async (tx) => {
      const custRows = await tx
        .select()
        .from(pelanggan)
        .where(eq(pelanggan.id, pelangganId))
        .limit(1);
      const cust = custRows[0];
      if (!cust || cust.diarsipkan) {
        throw new DomainError(400, 'Pilih pelanggan aktif yang valid.');
      }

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
        const u = await tx.select({ nama: users.nama }).from(users).where(eq(users.id, ditugaskanId)).limit(1);
        mainName = u[0]?.nama ?? null;
      }
      if (pendampingId) {
        const u = await tx.select({ nama: users.nama }).from(users).where(eq(users.id, pendampingId)).limit(1);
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
        keluhan,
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
        nilai_baru: { pelanggan_nama: cust.nama, keluhan },
      });
    });

    res.status(201).json({ id });
  } catch (err) {
    sendRouteError(res, err, 'POST /api/layanan-gangguan');
  }
});

apiRouter.post(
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

        return { perbaikanId: targetPerbaikanId };
      });

      res.json(result);
    } catch (err) {
      sendRouteError(res, err, 'POST /api/layanan-gangguan/:id/ambil-tugas');
    }
  }
);

apiRouter.patch(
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

      await db.transaction(async (tx) => {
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
            ditugaskan_ke_id: isAdmin ? patch.ditugaskan_ke_id ?? null : cur.ditugaskan_ke_id ?? null,
          },
        });

        if ((status === 'Diproses' || status === 'Selesai') && isAssigned) {
          await autoCatatAbsenDariTugasTx(tx, actor, settings);
        }
      });

      res.json({ ok: true });
    } catch (err) {
      sendRouteError(res, err, 'PATCH /api/layanan-gangguan/:id');
    }
  }
);

apiRouter.patch(
  '/layanan-gangguan/:id/archive',
  requireAuth,
  requireActiveStaff,
  requireAdmin,
  async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const id = String(req.params.id || '');
      const nextArchived = Boolean(req.body?.diarsipkan);
      const now = new Date();

      await db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(layanan_gangguan)
          .where(eq(layanan_gangguan.id, id))
          .limit(1);
        if (!rows[0]) throw new DomainError(404, 'Data layanan gangguan tidak ditemukan.');

        await tx
          .update(layanan_gangguan)
          .set({
            diarsipkan: nextArchived,
            diarsipkan_oleh: nextArchived ? actor.id : null,
            diarsipkan_pada: nextArchived ? now : null,
            updated_at: now,
          })
          .where(eq(layanan_gangguan.id, id));

        await catatRiwayatTx(tx, {
          aktor_id: actor.id,
          aktor_nama: actor.nama,
          aksi: nextArchived ? 'arsip' : 'pulihkan',
          modul: 'layanan_gangguan',
          record_id: id,
        });
      });

      res.json({ ok: true });
    } catch (err) {
      sendRouteError(res, err, 'PATCH /api/layanan-gangguan/:id/archive');
    }
  }
);

// ==================== PERBAIKAN ====================
apiRouter.post('/perbaikan', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
  try {
    const actor = req.staffProfile!;
    const settings = await getAppSettingsFromDb();
    const id = await db.transaction(async (tx) => {
      return simpanPerbaikanDenganSinkronTx(
        tx,
        {
          gangguan_id: req.body?.gangguan_id ?? null,
          pelanggan_id: String(req.body?.pelanggan_id || ''),
          pelanggan_nama: String(req.body?.pelanggan_nama || ''),
          tanggal: String(req.body?.tanggal || getWitaParts().tanggalWita),
          teknisi_id: String(req.body?.teknisi_id || actor.id),
          teknisi_nama: String(req.body?.teknisi_nama || actor.nama),
          teknisi_pendamping_id: req.body?.teknisi_pendamping_id ?? null,
          teknisi_pendamping_nama: req.body?.teknisi_pendamping_nama ?? null,
          tindakan: String(req.body?.tindakan || ''),
          status:
            req.body?.status === 'Diproses' || req.body?.status === 'Selesai'
              ? req.body.status
              : 'Belum ditindak',
          foto_sebelum: req.body?.foto_sebelum ?? null,
          foto_sebelum_path: req.body?.foto_sebelum_path ?? null,
          foto_sesudah: req.body?.foto_sesudah ?? null,
          foto_sesudah_path: req.body?.foto_sesudah_path ?? null,
          material: Array.isArray(req.body?.material) ? req.body.material : [],
          perangkat_ids: Array.isArray(req.body?.perangkat_ids) ? req.body.perangkat_ids : [],
          perangkat_names: Array.isArray(req.body?.perangkat_names) ? req.body.perangkat_names : [],
        },
        actor,
        settings
      );
    });
    res.status(201).json({ id });
  } catch (err) {
    sendRouteError(res, err, 'POST /api/perbaikan');
  }
});

apiRouter.put('/perbaikan/:id', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
  try {
    const actor = req.staffProfile!;
    const id = String(req.params.id || '');
    const settings = await getAppSettingsFromDb();
    await db.transaction(async (tx) => {
      await simpanPerbaikanDenganSinkronTx(
        tx,
        {
          id,
          gangguan_id: req.body?.gangguan_id ?? null,
          pelanggan_id: String(req.body?.pelanggan_id || ''),
          pelanggan_nama: String(req.body?.pelanggan_nama || ''),
          tanggal: String(req.body?.tanggal || getWitaParts().tanggalWita),
          teknisi_id: String(req.body?.teknisi_id || actor.id),
          teknisi_nama: String(req.body?.teknisi_nama || actor.nama),
          teknisi_pendamping_id: req.body?.teknisi_pendamping_id ?? null,
          teknisi_pendamping_nama: req.body?.teknisi_pendamping_nama ?? null,
          tindakan: String(req.body?.tindakan || ''),
          status:
            req.body?.status === 'Diproses' || req.body?.status === 'Selesai'
              ? req.body.status
              : 'Belum ditindak',
          foto_sebelum: req.body?.foto_sebelum ?? null,
          foto_sebelum_path: req.body?.foto_sebelum_path ?? null,
          foto_sesudah: req.body?.foto_sesudah ?? null,
          foto_sesudah_path: req.body?.foto_sesudah_path ?? null,
          material: Array.isArray(req.body?.material) ? req.body.material : [],
          perangkat_ids: Array.isArray(req.body?.perangkat_ids) ? req.body.perangkat_ids : [],
          perangkat_names: Array.isArray(req.body?.perangkat_names) ? req.body.perangkat_names : [],
        },
        actor,
        settings
      );
    });
    res.json({ ok: true });
  } catch (err) {
    sendRouteError(res, err, 'PUT /api/perbaikan/:id');
  }
});

apiRouter.patch(
  '/perbaikan/:id/archive',
  requireAuth,
  requireActiveStaff,
  requireAdmin,
  async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const id = String(req.params.id || '');
      const nextArchived = Boolean(req.body?.diarsipkan);
      const now = new Date();

      await db.transaction(async (tx) => {
        const rows = await tx.select().from(perbaikan).where(eq(perbaikan.id, id)).limit(1);
        if (!rows[0]) throw new DomainError(404, 'Data perbaikan tidak ditemukan.');

        await tx
          .update(perbaikan)
          .set({
            diarsipkan: nextArchived,
            diarsipkan_oleh: nextArchived ? actor.id : null,
            diarsipkan_pada: nextArchived ? now : null,
            updated_at: now,
          })
          .where(eq(perbaikan.id, id));

        await catatRiwayatTx(tx, {
          aktor_id: actor.id,
          aktor_nama: actor.nama,
          aksi: nextArchived ? 'arsip' : 'pulihkan',
          modul: 'perbaikan',
          record_id: id,
        });
      });

      res.json({ ok: true });
    } catch (err) {
      sendRouteError(res, err, 'PATCH /api/perbaikan/:id/archive');
    }
  }
);

// ==================== PEMASANGAN ====================
apiRouter.post('/pemasangan', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
  try {
    const actor = req.staffProfile!;
    const settings = await getAppSettingsFromDb();
    const id = await db.transaction(async (tx) => {
      return simpanPemasanganDenganSinkronTx(
        tx,
        {
          pelanggan_id: String(req.body?.pelanggan_id || ''),
          pelanggan_nama: String(req.body?.pelanggan_nama || ''),
          tanggal: String(req.body?.tanggal || getWitaParts().tanggalWita),
          status:
            req.body?.status === 'Dikerjakan' || req.body?.status === 'Selesai'
              ? req.body.status
              : 'Menunggu',
          ditugaskan_ke_id: req.body?.ditugaskan_ke_id ?? null,
          ditugaskan_ke_nama: req.body?.ditugaskan_ke_nama ?? null,
          teknisi_pendamping_id: req.body?.teknisi_pendamping_id ?? null,
          teknisi_pendamping_nama: req.body?.teknisi_pendamping_nama ?? null,
          catatan: req.body?.catatan ?? null,
          material: Array.isArray(req.body?.material) ? req.body.material : [],
          perangkat_ids: Array.isArray(req.body?.perangkat_ids) ? req.body.perangkat_ids : [],
          perangkat_names: Array.isArray(req.body?.perangkat_names) ? req.body.perangkat_names : [],
        },
        actor,
        settings
      );
    });
    res.status(201).json({ id });
  } catch (err) {
    sendRouteError(res, err, 'POST /api/pemasangan');
  }
});

apiRouter.put('/pemasangan/:id', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
  try {
    const actor = req.staffProfile!;
    const id = String(req.params.id || '');
    const settings = await getAppSettingsFromDb();
    await db.transaction(async (tx) => {
      await simpanPemasanganDenganSinkronTx(
        tx,
        {
          id,
          pelanggan_id: String(req.body?.pelanggan_id || ''),
          pelanggan_nama: String(req.body?.pelanggan_nama || ''),
          tanggal: String(req.body?.tanggal || getWitaParts().tanggalWita),
          status:
            req.body?.status === 'Dikerjakan' || req.body?.status === 'Selesai'
              ? req.body.status
              : 'Menunggu',
          ditugaskan_ke_id: req.body?.ditugaskan_ke_id ?? null,
          ditugaskan_ke_nama: req.body?.ditugaskan_ke_nama ?? null,
          teknisi_pendamping_id: req.body?.teknisi_pendamping_id ?? null,
          teknisi_pendamping_nama: req.body?.teknisi_pendamping_nama ?? null,
          catatan: req.body?.catatan ?? null,
          material: Array.isArray(req.body?.material) ? req.body.material : [],
          perangkat_ids: Array.isArray(req.body?.perangkat_ids) ? req.body.perangkat_ids : [],
          perangkat_names: Array.isArray(req.body?.perangkat_names) ? req.body.perangkat_names : [],
        },
        actor,
        settings
      );
    });
    res.json({ ok: true });
  } catch (err) {
    sendRouteError(res, err, 'PUT /api/pemasangan/:id');
  }
});

apiRouter.patch(
  '/pemasangan/:id/archive',
  requireAuth,
  requireActiveStaff,
  requireAdmin,
  async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const id = String(req.params.id || '');
      const nextArchived = Boolean(req.body?.diarsipkan);
      const now = new Date();

      await db.transaction(async (tx) => {
        const rows = await tx.select().from(pemasangan).where(eq(pemasangan.id, id)).limit(1);
        if (!rows[0]) throw new DomainError(404, 'Data pemasangan tidak ditemukan.');

        await tx
          .update(pemasangan)
          .set({
            diarsipkan: nextArchived,
            diarsipkan_oleh: nextArchived ? actor.id : null,
            diarsipkan_pada: nextArchived ? now : null,
            updated_at: now,
          })
          .where(eq(pemasangan.id, id));

        await catatRiwayatTx(tx, {
          aktor_id: actor.id,
          aktor_nama: actor.nama,
          aksi: nextArchived ? 'arsip' : 'pulihkan',
          modul: 'pemasangan',
          record_id: id,
        });
      });

      res.json({ ok: true });
    } catch (err) {
      sendRouteError(res, err, 'PATCH /api/pemasangan/:id/archive');
    }
  }
);

// ==================== QR & ABSENSI ====================
apiRouter.post('/qr/config', requireAuth, requireActiveStaff, requireAdmin, async (req: AuthRequest, res) => {
  try {
    await ensureQrSecretLoaded();
    const rawSecret = typeof req.body?.qr_secret === 'string' ? req.body.qr_secret.trim() : '';
    if (rawSecret.length > 0 && rawSecret.length < 16) {
      throw new DomainError(400, 'QR_SECRET minimal 16 karakter.');
    }
    if (rawSecret !== adminConfiguredQrSecret) {
      adminConfiguredQrSecret = rawSecret;
      for (const [key, entry] of activeQrTokens.entries()) {
        if (!entry.used) activeQrTokens.delete(key);
      }
    }
    qrSecretLoadedFromDb = true;
    const { mode } = getActiveQrSecret();
    res.json({ ok: true, mode });
  } catch (err) {
    sendRouteError(res, err, 'POST /api/qr/config');
  }
});

apiRouter.post('/qr/token', requireAuth, requireActiveStaff, requireAdmin, async (req: AuthRequest, res) => {
  try {
    await ensureQrSecretLoaded();
    cleanupExpiredQrTokens();
    const settings = await getAppSettingsFromDb();
    const intervalRaw = Number(req.body?.interval_qr ?? settings.interval_qr ?? 30);
    const intervalSec = Number.isFinite(intervalRaw)
      ? Math.max(10, Math.min(300, Math.round(intervalRaw)))
      : 30;

    for (const [key, entry] of activeQrTokens.entries()) {
      if (entry.issuedBy === req.staffProfile!.id && !entry.used) {
        activeQrTokens.delete(key);
      }
    }

    const jti = crypto.randomUUID();
    const iat = Date.now();
    const exp = iat + (intervalSec + 5) * 1000;
    activeQrTokens.set(jti, {
      jti,
      expMs: exp,
      issuedBy: req.staffProfile!.id,
      used: false,
    });

    const token = signQrPayload({ jti, iat, exp });
    const wita = getWitaParts();
    const { mode } = getActiveQrSecret();
    res.json({
      token,
      jti,
      intervalSec,
      expiresAtMs: exp,
      wita,
      secretMode: mode,
    });
  } catch (err) {
    sendRouteError(res, err, 'POST /api/qr/token');
  }
});

apiRouter.get(
  '/qr/status/:jti',
  requireAuth,
  requireActiveStaff,
  requireAdmin,
  (req: AuthRequest, res) => {
    const jti = String(req.params.jti || '');
    const entry = activeQrTokens.get(jti);
    if (!entry) {
      res.json({ active: false, used: false, expired: true });
      return;
    }
    res.json({
      active: !entry.used && entry.expMs > Date.now(),
      used: entry.used,
      expired: entry.expMs <= Date.now(),
    });
  }
);

apiRouter.post('/absen/qr', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
  try {
    await ensureQrSecretLoaded();
    cleanupExpiredQrTokens();
    const actor = req.staffProfile!;
    const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!rawToken) {
      throw new DomainError(400, 'Token QR tidak boleh kosong.');
    }

    const decoded = verifyQrSignature(rawToken);
    if (!decoded) {
      throw new DomainError(400, 'QR Code tidak valid atau tanda tangan tidak cocok.');
    }
    if (Date.now() > decoded.exp) {
      throw new DomainError(400, 'QR Code sudah kedaluwarsa. Silakan pindai QR terbaru.');
    }

    const entry = activeQrTokens.get(decoded.jti);
    if (!entry || entry.used) {
      throw new DomainError(400, 'QR Code ini sudah pernah digunakan atau sudah diganti.');
    }

    const settings = await getAppSettingsFromDb();
    const jamTutup = settings.jam_tutup_absen || '23:59';
    const jamBatasSiang = settings.jam_batas_siang || '12:00';
    const wita = getWitaParts();

    if (wita.jamWita > jamTutup) {
      throw new DomainError(
        403,
        `Batas jam tutup absen (${jamTutup} WITA) sudah lewat. Hubungi admin untuk pencatatan manual.`
      );
    }

    const sesi = wita.jamWita <= jamBatasSiang ? 'Pagi' : 'Siang';
    const absenId = `${actor.id}_${wita.tanggalWita}_${sesi}`;

    await db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(absen_hadir)
        .where(eq(absen_hadir.id, absenId))
        .limit(1);
      if (existing[0]) {
        if (!existing[0].diarsipkan) {
          throw new DomainError(
            409,
            `Anda sudah tercatat absen untuk sesi ${sesi} hari ini (${wita.tanggalWita}).`
          );
        }
        throw new DomainError(
          409,
          `Data absen sesi ${sesi} hari ini sudah pernah ada (diarsipkan). Hubungi admin untuk pemulihan.`
        );
      }

      if (entry.used) {
        throw new DomainError(400, 'QR Code ini sudah pernah digunakan.');
      }
      entry.used = true;

      const now = new Date();
      await tx.insert(absen_hadir).values({
        id: absenId,
        teknisi_id: actor.id,
        teknisi_nama: actor.nama,
        tanggal: wita.tanggalWita,
        sesi,
        jam_masuk: wita.jamWita,
        keterangan: 'Hadir',
        alasan: null,
        metode: 'QR',
        dicatat_oleh_id: actor.id,
        dicatat_oleh_nama: actor.nama,
        diarsipkan: false,
        diarsipkan_oleh: null,
        diarsipkan_pada: null,
        created_at: now,
        updated_at: now,
      });

      await catatRiwayatTx(tx, {
        aktor_id: actor.id,
        aktor_nama: actor.nama,
        aksi: 'absen',
        modul: 'absen_hadir',
        record_id: absenId,
        nilai_baru: {
          tanggal: wita.tanggalWita,
          sesi,
          jam_masuk: wita.jamWita,
          metode: 'QR',
        },
        catatan: `Absen QR ${sesi} berhasil`,
      });
    });

    res.status(201).json({
      id: absenId,
      tanggalWita: wita.tanggalWita,
      jamWita: wita.jamWita,
      sesi,
    });
  } catch (err) {
    sendRouteError(res, err, 'POST /api/absen/qr');
  }
});

apiRouter.post('/absen/mandiri', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
  try {
    const actor = req.staffProfile!;
    const keterangan =
      req.body?.keterangan === 'Izin' || req.body?.keterangan === 'Sakit'
        ? req.body.keterangan
        : null;
    const alasan = typeof req.body?.alasan === 'string' ? req.body.alasan.trim() : '';
    if (!keterangan) {
      throw new DomainError(400, 'Pilih keterangan Izin atau Sakit.');
    }
    if (!alasan) {
      throw new DomainError(400, 'Alasan Izin/Sakit wajib diisi.');
    }

    const settings = await getAppSettingsFromDb();
    const jamTutup = settings.jam_tutup_absen || '23:59';
    const jamBatasSiang = settings.jam_batas_siang || '12:00';
    const wita = getWitaParts();

    if (wita.jamWita > jamTutup) {
      throw new DomainError(
        403,
        `Batas jam tutup absen (${jamTutup} WITA) sudah lewat. Hubungi admin untuk pencatatan manual.`
      );
    }

    const sesi = wita.jamWita <= jamBatasSiang ? 'Pagi' : 'Siang';
    const absenId = `${actor.id}_${wita.tanggalWita}_${sesi}`;

    await db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(absen_hadir)
        .where(eq(absen_hadir.id, absenId))
        .limit(1);
      if (existing[0]) {
        throw new DomainError(
          409,
          `Anda sudah memiliki catatan absen untuk sesi ${sesi} hari ini (${wita.tanggalWita}).`
        );
      }

      const now = new Date();
      await tx.insert(absen_hadir).values({
        id: absenId,
        teknisi_id: actor.id,
        teknisi_nama: actor.nama,
        tanggal: wita.tanggalWita,
        sesi,
        jam_masuk: wita.jamWita,
        keterangan,
        alasan,
        metode: 'Mandiri',
        dicatat_oleh_id: actor.id,
        dicatat_oleh_nama: actor.nama,
        diarsipkan: false,
        diarsipkan_oleh: null,
        diarsipkan_pada: null,
        created_at: now,
        updated_at: now,
      });

      await catatRiwayatTx(tx, {
        aktor_id: actor.id,
        aktor_nama: actor.nama,
        aksi: 'absen',
        modul: 'absen_hadir',
        record_id: absenId,
        nilai_baru: { tanggal: wita.tanggalWita, sesi, keterangan, alasan },
        catatan: `Catat mandiri ${keterangan}`,
      });
    });

    res.status(201).json({ id: absenId, tanggalWita: wita.tanggalWita, sesi });
  } catch (err) {
    sendRouteError(res, err, 'POST /api/absen/mandiri');
  }
});

apiRouter.post(
  '/absen/admin',
  requireAuth,
  requireActiveStaff,
  requireAdmin,
  async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const teknisiId = typeof req.body?.teknisi_id === 'string' ? req.body.teknisi_id.trim() : '';
      const tanggal = typeof req.body?.tanggal === 'string' ? req.body.tanggal.trim() : '';
      const sesi = req.body?.sesi === 'Siang' ? 'Siang' : 'Pagi';
      const jamMasuk = typeof req.body?.jam_masuk === 'string' ? req.body.jam_masuk.trim() : '';
      const keterangan =
        req.body?.keterangan === 'Izin' || req.body?.keterangan === 'Sakit'
          ? req.body.keterangan
          : 'Hadir';
      const alasan =
        keterangan === 'Hadir'
          ? null
          : typeof req.body?.alasan === 'string'
            ? req.body.alasan.trim() || null
            : null;

      if (!teknisiId || !/^\d{4}-\d{2}-\d{2}$/.test(tanggal) || !jamMasuk) {
        throw new DomainError(400, 'Teknisi, tanggal, sesi, dan jam masuk wajib diisi.');
      }

      const absenId = `${teknisiId}_${tanggal}_${sesi}`;
      await db.transaction(async (tx) => {
        const techRows = await tx.select().from(users).where(eq(users.id, teknisiId)).limit(1);
        const tech = techRows[0];
        if (!tech) throw new DomainError(404, 'Teknisi tidak ditemukan.');

        const existingRows = await tx
          .select()
          .from(absen_hadir)
          .where(eq(absen_hadir.id, absenId))
          .limit(1);
        const existing = existingRows[0];
        const now = new Date();

        if (existing) {
          await tx
            .update(absen_hadir)
            .set({
              teknisi_nama: tech.nama,
              jam_masuk: jamMasuk,
              keterangan,
              alasan,
              metode: 'Admin',
              dicatat_oleh_id: actor.id,
              dicatat_oleh_nama: actor.nama,
              diarsipkan: false,
              diarsipkan_oleh: null,
              diarsipkan_pada: null,
              updated_at: now,
            })
            .where(eq(absen_hadir.id, absenId));
        } else {
          await tx.insert(absen_hadir).values({
            id: absenId,
            teknisi_id: tech.id,
            teknisi_nama: tech.nama,
            tanggal,
            sesi,
            jam_masuk: jamMasuk,
            keterangan,
            alasan,
            metode: 'Admin',
            dicatat_oleh_id: actor.id,
            dicatat_oleh_nama: actor.nama,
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
          aksi: existing ? 'ubah' : 'absen',
          modul: 'absen_hadir',
          record_id: absenId,
          nilai_lama: existing ? { keterangan: existing.keterangan, jam_masuk: existing.jam_masuk } : null,
          nilai_baru: { tanggal, sesi, keterangan, jam_masuk: jamMasuk, metode: 'Admin' },
          catatan: `Admin mencatat/mengoreksi absen ${tech.nama}`,
        });
      });

      res.json({ id: absenId });
    } catch (err) {
      sendRouteError(res, err, 'POST /api/absen/admin');
    }
  }
);

apiRouter.patch(
  '/absen/:id/archive',
  requireAuth,
  requireActiveStaff,
  requireAdmin,
  async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const id = String(req.params.id || '');
      const nextArchived = Boolean(req.body?.diarsipkan);
      const now = new Date();

      await db.transaction(async (tx) => {
        const rows = await tx.select().from(absen_hadir).where(eq(absen_hadir.id, id)).limit(1);
        if (!rows[0]) throw new DomainError(404, 'Data absen tidak ditemukan.');

        await tx
          .update(absen_hadir)
          .set({
            diarsipkan: nextArchived,
            diarsipkan_oleh: nextArchived ? actor.id : null,
            diarsipkan_pada: nextArchived ? now : null,
            updated_at: now,
          })
          .where(eq(absen_hadir.id, id));

        await catatRiwayatTx(tx, {
          aktor_id: actor.id,
          aktor_nama: actor.nama,
          aksi: nextArchived ? 'arsip' : 'pulihkan',
          modul: 'absen_hadir',
          record_id: id,
        });
      });

      res.json({ ok: true });
    } catch (err) {
      sendRouteError(res, err, 'PATCH /api/absen/:id/archive');
    }
  }
);

// ==================== TUGAS LEMBUR ====================
apiRouter.post('/tugas-lembur', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
  try {
    const actor = req.staffProfile!;
    const isAdmin = actor.role === 'admin';
    const tanggal = typeof req.body?.tanggal === 'string' ? req.body.tanggal.trim() : '';
    const jamMulai = typeof req.body?.jam_mulai === 'string' ? req.body.jam_mulai.trim() : '';
    const jamSelesai = typeof req.body?.jam_selesai === 'string' ? req.body.jam_selesai.trim() : '';
    const keterangan = typeof req.body?.keterangan === 'string' ? req.body.keterangan.trim() : '';

    if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal) || !jamMulai || !jamSelesai || !keterangan) {
      throw new DomainError(400, 'Tanggal, jam mulai, jam selesai, dan keterangan lembur wajib diisi.');
    }

    const durasi = calculateOvertimeHoursServer(jamMulai, jamSelesai);
    if (durasi <= 0) {
      throw new DomainError(400, 'Durasi lembur tidak valid.');
    }

    const id = crypto.randomUUID();
    const now = new Date();

    await db.transaction(async (tx) => {
      let targetTekId = actor.id;
      let targetTekNama = actor.nama;
      let status: 'Menunggu' | 'Disetujui' = 'Menunggu';

      if (isAdmin) {
        const reqTekId = typeof req.body?.teknisi_id === 'string' ? req.body.teknisi_id.trim() : '';
        if (reqTekId) {
          const u = await tx.select().from(users).where(eq(users.id, reqTekId)).limit(1);
          if (!u[0]) throw new DomainError(404, 'Teknisi tidak ditemukan.');
          targetTekId = u[0].id;
          targetTekNama = u[0].nama;
        }
        if (req.body?.status === 'Disetujui') status = 'Disetujui';
      }

      await tx.insert(tugas_lembur).values({
        id,
        teknisi_id: targetTekId,
        teknisi_nama: targetTekNama,
        tanggal,
        jam_mulai: jamMulai,
        jam_selesai: jamSelesai,
        durasi_jam: durasi,
        keterangan,
        status,
        disetujui_oleh_id: status === 'Disetujui' ? actor.id : null,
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
        modul: 'tugas_lembur',
        record_id: id,
        nilai_baru: { teknisi_nama: targetTekNama, tanggal, durasi_jam: durasi, status },
      });
    });

    res.status(201).json({ id });
  } catch (err) {
    sendRouteError(res, err, 'POST /api/tugas-lembur');
  }
});

apiRouter.patch(
  '/tugas-lembur/:id/decision',
  requireAuth,
  requireActiveStaff,
  requireAdmin,
  async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const id = String(req.params.id || '');
      const status =
        req.body?.status === 'Disetujui' || req.body?.status === 'Ditolak'
          ? req.body.status
          : null;
      if (!status) throw new DomainError(400, 'Status keputusan lembur tidak valid.');

      const now = new Date();
      await db.transaction(async (tx) => {
        const rows = await tx.select().from(tugas_lembur).where(eq(tugas_lembur.id, id)).limit(1);
        const cur = rows[0];
        if (!cur) throw new DomainError(404, 'Data lembur tidak ditemukan.');

        await tx
          .update(tugas_lembur)
          .set({
            status,
            disetujui_oleh_id: actor.id,
            updated_at: now,
          })
          .where(eq(tugas_lembur.id, id));

        await catatRiwayatTx(tx, {
          aktor_id: actor.id,
          aktor_nama: actor.nama,
          aksi: status === 'Disetujui' ? 'setujui' : 'tolak',
          modul: 'tugas_lembur',
          record_id: id,
          nilai_lama: { status: cur.status },
          nilai_baru: { status },
        });
      });

      res.json({ ok: true });
    } catch (err) {
      sendRouteError(res, err, 'PATCH /api/tugas-lembur/:id/decision');
    }
  }
);

apiRouter.patch(
  '/tugas-lembur/:id/archive',
  requireAuth,
  requireActiveStaff,
  requireAdmin,
  async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const id = String(req.params.id || '');
      const nextArchived = Boolean(req.body?.diarsipkan);
      const now = new Date();

      await db.transaction(async (tx) => {
        const rows = await tx.select().from(tugas_lembur).where(eq(tugas_lembur.id, id)).limit(1);
        if (!rows[0]) throw new DomainError(404, 'Data lembur tidak ditemukan.');

        await tx
          .update(tugas_lembur)
          .set({
            diarsipkan: nextArchived,
            diarsipkan_oleh: nextArchived ? actor.id : null,
            diarsipkan_pada: nextArchived ? now : null,
            updated_at: now,
          })
          .where(eq(tugas_lembur.id, id));

        await catatRiwayatTx(tx, {
          aktor_id: actor.id,
          aktor_nama: actor.nama,
          aksi: nextArchived ? 'arsip' : 'pulihkan',
          modul: 'tugas_lembur',
          record_id: id,
        });
      });

      res.json({ ok: true });
    } catch (err) {
      sendRouteError(res, err, 'PATCH /api/tugas-lembur/:id/archive');
    }
  }
);

// ==================== USULAN PERUBAHAN ====================
const ALLOWED_MODUL_USULAN: ModulUsulanServer[] = [
  'pelanggan',
  'inventaris_perangkat',
  'inventaris_non_perangkat',
  'users',
];

apiRouter.post('/usulan', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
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

    res.status(201).json({ id });
  } catch (err) {
    sendRouteError(res, err, 'POST /api/usulan');
  }
});

apiRouter.post('/usulan/:id/tarik', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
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
});

apiRouter.post(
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
          if (cur.modul === 'pelanggan') {
            const targetRows = await tx
              .select()
              .from(pelanggan)
              .where(eq(pelanggan.id, cur.record_id))
              .limit(1);
            const target = targetRows[0];
            if (!target) throw new DomainError(404, 'Data sasaran usulan sudah tidak ditemukan.');
            if (target.diarsipkan) throw new DomainError(400, 'Data sasaran sudah diarsipkan.');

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
              patch.vlan =
                typeof finalValues.vlan === 'string' ? finalValues.vlan.trim() || null : null;
            }
            if ('link_maps' in finalValues) {
              patch.link_maps =
                typeof finalValues.link_maps === 'string'
                  ? finalValues.link_maps.trim() || null
                  : null;
            }
            if ('keterangan_lokasi' in finalValues) {
              patch.keterangan_lokasi =
                typeof finalValues.keterangan_lokasi === 'string'
                  ? finalValues.keterangan_lokasi.trim() || null
                  : null;
            }
            await tx.update(pelanggan).set(patch).where(eq(pelanggan.id, cur.record_id));
          } else if (cur.modul === 'inventaris_perangkat') {
            const targetRows = await tx
              .select()
              .from(inventaris_perangkat)
              .where(eq(inventaris_perangkat.id, cur.record_id))
              .limit(1);
            const target = targetRows[0];
            if (!target) throw new DomainError(404, 'Data sasaran usulan sudah tidak ditemukan.');
            if (target.diarsipkan) throw new DomainError(400, 'Data sasaran sudah diarsipkan.');

            const patch: Partial<typeof inventaris_perangkat.$inferInsert> = { updated_at: now };
            if (typeof finalValues.nama === 'string' && finalValues.nama.trim()) {
              patch.nama = finalValues.nama.trim();
            }
            if ('tipe' in finalValues) {
              patch.tipe =
                typeof finalValues.tipe === 'string' ? finalValues.tipe.trim() || null : null;
            }
            if ('sn_serial' in finalValues) {
              const nextSn =
                typeof finalValues.sn_serial === 'string'
                  ? finalValues.sn_serial.trim() || null
                  : null;
              const nextSnNorm = nextSn ? nextSn.toLowerCase() : null;
              if (nextSnNorm) {
                const dup = await tx
                  .select({ id: inventaris_perangkat.id })
                  .from(inventaris_perangkat)
                  .where(
                    and(
                      eq(inventaris_perangkat.sn_normalized, nextSnNorm),
                      ne(inventaris_perangkat.id, cur.record_id)
                    )
                  )
                  .limit(1);
                if (dup.length > 0) {
                  throw new DomainError(409, `Serial Number "${nextSn}" sudah digunakan perangkat lain.`);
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
                typeof finalValues.keterangan === 'string'
                  ? finalValues.keterangan.trim() || null
                  : null;
            }
            await tx
              .update(inventaris_perangkat)
              .set(patch)
              .where(eq(inventaris_perangkat.id, cur.record_id));
          } else if (cur.modul === 'inventaris_non_perangkat') {
            const targetRows = await tx
              .select()
              .from(inventaris_non_perangkat)
              .where(eq(inventaris_non_perangkat.id, cur.record_id))
              .limit(1);
            const target = targetRows[0];
            if (!target) throw new DomainError(404, 'Data sasaran usulan sudah tidak ditemukan.');
            if (target.diarsipkan) throw new DomainError(400, 'Data sasaran sudah diarsipkan.');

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
                    ne(inventaris_non_perangkat.id, cur.record_id)
                  )
                )
                .limit(1);
              if (dup.length > 0) {
                throw new DomainError(409, `Nama barang "${nextName}" sudah digunakan.`);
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
                typeof finalValues.keterangan === 'string'
                  ? finalValues.keterangan.trim() || null
                  : null;
            }
            await tx
              .update(inventaris_non_perangkat)
              .set(patch)
              .where(eq(inventaris_non_perangkat.id, cur.record_id));
          } else if (cur.modul === 'users') {
            const targetRows = await tx
              .select()
              .from(users)
              .where(eq(users.id, cur.record_id))
              .limit(1);
            const target = targetRows[0];
            if (!target) throw new DomainError(404, 'Akun pengguna sasaran tidak ditemukan.');
            if (!target.aktif) throw new DomainError(400, 'Akun pengguna sasaran nonaktif.');
            if (typeof finalValues.nama !== 'string' || !finalValues.nama.trim()) {
              throw new DomainError(400, 'Nama usulan tidak valid.');
            }
            await tx
              .update(users)
              .set({ nama: finalValues.nama.trim(), updated_at: now })
              .where(eq(users.id, cur.record_id));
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

// ==================== KOMENTAR TUGAS ====================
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
    const rows = await db.select().from(pemasangan).where(eq(pemasangan.id, referensiId)).limit(1);
    const r = rows[0];
    if (!r) return null;
    return [r.ditugaskan_ke_id, r.teknisi_pendamping_id].filter(Boolean) as string[];
  }
  return null;
}

apiRouter.get('/komentar-tugas', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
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

apiRouter.post('/komentar-tugas', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
  try {
    const actor = req.staffProfile!;
    const modul = typeof req.body?.modul_referensi === 'string' ? req.body.modul_referensi : '';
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
      throw new DomainError(403, 'Komentar tugas hanya dapat dikirim oleh Admin dan teknisi terkait.');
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

apiRouter.patch(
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

apiRouter.delete(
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
apiRouter.post('/pesan', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
  try {
    const actor = req.staffProfile!;
    const penerimaId = typeof req.body?.penerima_id === 'string' ? req.body.penerima_id.trim() : '';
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

    await db.transaction(async (tx) => {
      const targetRows = await tx
        .select()
        .from(users)
        .where(and(eq(users.id, penerimaId), eq(users.aktif, true)))
        .limit(1);
      const targetUser = targetRows[0];
      if (!targetUser) {
        throw new DomainError(404, 'Pengguna tujuan tidak ditemukan atau nonaktif.');
      }

      const participants = [actor.id, targetUser.id].sort();
      const percakapanId = participants.join('__');

      await tx.insert(pesan_langsung).values({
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
      });

      await catatRiwayatTx(tx, {
        aktor_id: actor.id,
        aktor_nama: actor.nama,
        aksi: 'tambah',
        modul: 'pesan_langsung',
        record_id: id,
        nilai_baru: { penerima_nama: targetUser.nama },
      });
    });

    res.status(201).json({ id });
  } catch (err) {
    sendRouteError(res, err, 'POST /api/pesan');
  }
});

apiRouter.post('/pesan/mark-read', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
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
});

apiRouter.patch('/pesan/:id', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
  try {
    const actor = req.staffProfile!;
    const id = String(req.params.id || '');
    const isi = typeof req.body?.isi === 'string' ? req.body.isi.trim() : '';

    await db.transaction(async (tx) => {
      const rows = await tx.select().from(pesan_langsung).where(eq(pesan_langsung.id, id)).limit(1);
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

apiRouter.delete('/pesan/:id', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
  try {
    const actor = req.staffProfile!;
    const id = String(req.params.id || '');
    let fotoPath: string | null = null;

    await db.transaction(async (tx) => {
      const rows = await tx.select().from(pesan_langsung).where(eq(pesan_langsung.id, id)).limit(1);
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

// ==================== PENGUMUMAN (ADMIN WRITE) ====================
apiRouter.post(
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
      const fotoPath = typeof req.body?.foto_path === 'string' ? req.body.foto_path || null : null;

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

      res.status(201).json({ id });
    } catch (err) {
      sendRouteError(res, err, 'POST /api/pengumuman');
    }
  }
);

apiRouter.patch(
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
          throw new DomainError(403, 'Batas waktu edit isi pengumuman (10 menit) sudah berakhir.');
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

apiRouter.patch(
  '/pengumuman/:id/archive',
  requireAuth,
  requireActiveStaff,
  requireAdmin,
  async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const id = String(req.params.id || '');
      const nextArchived = Boolean(req.body?.diarsipkan);
      const now = new Date();

      await db.transaction(async (tx) => {
        const rows = await tx.select().from(pengumuman).where(eq(pengumuman.id, id)).limit(1);
        if (!rows[0]) throw new DomainError(404, 'Pengumuman tidak ditemukan.');

        await tx
          .update(pengumuman)
          .set({
            diarsipkan: nextArchived,
            diarsipkan_oleh: nextArchived ? actor.id : null,
            diarsipkan_pada: nextArchived ? now : null,
            updated_at: now,
          })
          .where(eq(pengumuman.id, id));

        await catatRiwayatTx(tx, {
          aktor_id: actor.id,
          aktor_nama: actor.nama,
          aksi: nextArchived ? 'arsip' : 'pulihkan',
          modul: 'pengumuman',
          record_id: id,
        });
      });

      res.json({ ok: true });
    } catch (err) {
      sendRouteError(res, err, 'PATCH /api/pengumuman/:id/archive');
    }
  }
);

apiRouter.delete(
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

// ==================== RIWAYAT & PENGATURAN (ADMIN) ====================
apiRouter.get('/riwayat', requireAuth, requireActiveStaff, requireAdmin, async (req, res) => {
  try {
    const rawLimit = Number(req.query?.limit ?? 200);
    const limitVal = Number.isFinite(rawLimit)
      ? Math.max(1, Math.min(1000, Math.round(rawLimit)))
      : 200;
    const rows = await db
      .select()
      .from(riwayat)
      .orderBy(desc(riwayat.waktu))
      .limit(limitVal);
    res.json({ items: rows });
  } catch (err) {
    sendRouteError(res, err, 'GET /api/riwayat');
  }
});

apiRouter.get(
  '/pengaturan/secrets',
  requireAuth,
  requireActiveStaff,
  requireAdmin,
  async (_req, res) => {
    try {
      const [qrData, sheetsData] = await Promise.all([
        getSecretFromDb('qr'),
        getSecretFromDb('sheets'),
      ]);
      res.json({
        qr: {
          has_secret: typeof qrData.qr_secret === 'string' && qrData.qr_secret.length >= 16,
          qr_secret_masked:
            typeof qrData.qr_secret_masked === 'string' ? qrData.qr_secret_masked : '',
        },
        sheets: {
          webhook_url: typeof sheetsData.webhook_url === 'string' ? sheetsData.webhook_url : '',
          has_token: typeof sheetsData.webhook_token === 'string' && sheetsData.webhook_token.length > 0,
          token_masked: typeof sheetsData.token_masked === 'string' ? sheetsData.token_masked : '',
        },
      });
    } catch (err) {
      sendRouteError(res, err, 'GET /api/pengaturan/secrets');
    }
  }
);

apiRouter.put(
  '/pengaturan',
  requireAuth,
  requireActiveStaff,
  requireAdmin,
  async (req: AuthRequest, res) => {
    try {
      const actor = req.staffProfile!;
      const now = new Date();
      const body = req.body || {};

      const allowedKeys = [
        'app_nama',
        'app_logo_url',
        'interval_qr',
        'jam_batas_siang',
        'jam_tutup_absen',
        'interval_sinkron_sheets',
      ] as const;

      const clearQrSecret = Boolean(body.clear_qr_secret);
      const newQrSecret = typeof body.qr_secret === 'string' ? body.qr_secret.trim() : undefined;
      if (!clearQrSecret && newQrSecret !== undefined && newQrSecret.length > 0 && newQrSecret.length < 16) {
        throw new DomainError(400, 'QR_SECRET minimal 16 karakter.');
      }

      const webhookUrlInput =
        typeof body.webhook_url === 'string' ? body.webhook_url.trim() : undefined;
      const newWebhookToken =
        typeof body.webhook_token === 'string' ? body.webhook_token.trim() : undefined;

      await db.transaction(async (tx) => {
        for (const key of allowedKeys) {
          if (body[key] === undefined) continue;
          let val = String(body[key]);
          if (key === 'interval_qr') {
            val = String(Math.max(10, Math.min(300, Number(val) || 30)));
          } else if (key === 'interval_sinkron_sheets') {
            val = String(Math.max(1, Math.min(1440, Number(val) || 15)));
          } else if (key === 'app_nama') {
            val = val.trim() || 'Malahotspot';
          }
          await tx
            .insert(pengaturan)
            .values({ kunci: key, nilai: val, updated_at: now, updated_by: actor.id })
            .onConflictDoUpdate({
              target: pengaturan.kunci,
              set: { nilai: val, updated_at: now, updated_by: actor.id },
            });
        }

        if (clearQrSecret || (newQrSecret !== undefined && newQrSecret.length >= 16)) {
          const activeSecret = clearQrSecret ? '' : newQrSecret!;
          const masked = activeSecret
            ? `${'•'.repeat(Math.max(8, activeSecret.length - 4))}${activeSecret.slice(-4)}`
            : '';
          await tx
            .insert(pengaturan_rahasia)
            .values({
              kunci: 'qr',
              data: { qr_secret: activeSecret, qr_secret_masked: masked },
              updated_at: now,
              updated_by: actor.id,
            })
            .onConflictDoUpdate({
              target: pengaturan_rahasia.kunci,
              set: {
                data: { qr_secret: activeSecret, qr_secret_masked: masked },
                updated_at: now,
                updated_by: actor.id,
              },
            });
          adminConfiguredQrSecret = activeSecret;
          qrSecretLoadedFromDb = true;
          for (const [key, entry] of activeQrTokens.entries()) {
            if (!entry.used) activeQrTokens.delete(key);
          }
        }

        if (webhookUrlInput !== undefined || (newWebhookToken !== undefined && newWebhookToken.length > 0)) {
          const existingSheets = await getSecretFromDb('sheets', tx);
          const nextUrl =
            webhookUrlInput !== undefined
              ? webhookUrlInput
              : typeof existingSheets.webhook_url === 'string'
                ? existingSheets.webhook_url
                : '';
          const nextToken =
            newWebhookToken && newWebhookToken.length > 0
              ? newWebhookToken
              : typeof existingSheets.webhook_token === 'string'
                ? existingSheets.webhook_token
                : '';
          const nextMask = nextToken
            ? `${'•'.repeat(Math.max(4, nextToken.length - 4))}${nextToken.slice(-4)}`
            : '';
          const payloadData = {
            webhook_url: nextUrl,
            webhook_token: nextToken,
            token_masked: nextMask,
          };
          await tx
            .insert(pengaturan_rahasia)
            .values({
              kunci: 'sheets',
              data: payloadData,
              updated_at: now,
              updated_by: actor.id,
            })
            .onConflictDoUpdate({
              target: pengaturan_rahasia.kunci,
              set: { data: payloadData, updated_at: now, updated_by: actor.id },
            });
        }

        await catatRiwayatTx(tx, {
          aktor_id: actor.id,
          aktor_nama: actor.nama,
          aksi: 'ubah',
          modul: 'pengaturan',
          record_id: 'system_settings',
          nilai_baru: {
            app_nama: body.app_nama,
            interval_qr: body.interval_qr,
            interval_sinkron_sheets: body.interval_sinkron_sheets,
          },
        });
      });

      res.json({ ok: true, qrSecretMode: getActiveQrSecret().mode });
    } catch (err) {
      sendRouteError(res, err, 'PUT /api/pengaturan');
    }
  }
);

// ==================== GOOGLE SHEETS SYNC PROXY ====================
apiRouter.post(
  '/sheets/sync',
  requireAuth,
  requireActiveStaff,
  requireAdmin,
  async (req: AuthRequest, res) => {
    const actor = req.staffProfile!;
    try {
      const savedSheets = await getSecretFromDb('sheets');
      const savedUrl = typeof savedSheets.webhook_url === 'string' ? savedSheets.webhook_url.trim() : '';
      const savedToken =
        typeof savedSheets.webhook_token === 'string' ? savedSheets.webhook_token.trim() : '';

      const envUrl = process.env.SHEETS_WEBHOOK_URL?.trim() || '';
      const envToken = process.env.SHEETS_WEBHOOK_TOKEN?.trim() || '';

      const bodyUrl = typeof req.body?.webhook_url === 'string' ? req.body.webhook_url.trim() : '';
      const bodyToken =
        typeof req.body?.webhook_token === 'string' ? req.body.webhook_token.trim() : '';
      const isTestOnly = Boolean(req.body?.testOnly);
      const modules = Array.isArray(req.body?.modules) ? req.body.modules : [];

      const targetUrl = bodyUrl || savedUrl || envUrl;
      const targetToken = bodyToken || savedToken || envToken;

      if (!targetUrl) {
        throw new DomainError(400, 'URL webhook Google Sheets belum dikonfigurasi.');
      }
      if (!targetToken) {
        throw new DomainError(400, 'Token webhook Google Sheets belum dikonfigurasi.');
      }

      const parsedUrl = await validateExternalHttpsUrl(targetUrl);

      const totalRows = modules.reduce((sum: number, mod: { rows?: unknown[] }) => {
        return sum + (Array.isArray(mod?.rows) ? mod.rows.length : 0);
      }, 0);

      const saveSyncStatus = async (statusObj: Record<string, unknown>) => {
        const now = new Date();
        await db
          .insert(pengaturan)
          .values({
            kunci: 'sheets_sync_status',
            nilai: JSON.stringify(statusObj),
            updated_at: now,
            updated_by: actor.id,
          })
          .onConflictDoUpdate({
            target: pengaturan.kunci,
            set: { nilai: JSON.stringify(statusObj), updated_at: now, updated_by: actor.id },
          });
      };

      if (!isTestOnly && totalRows === 0) {
        const msg = 'Tidak ada data aktif untuk disinkronkan. Sheet tidak diubah.';
        await saveSyncStatus({
          status: 'skipped',
          at: getWitaParts().waktuLengkapWita,
          message: msg,
          totalRows: 0,
        });
        res.json({ status: 'skipped', message: msg });
        return;
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 25_000);
      const response = await fetch(parsedUrl.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${targetToken}`,
        },
        body: JSON.stringify({
          token: targetToken,
          retention: true,
          testOnly: isTestOnly,
          modules,
        }),
        signal: controller.signal,
      });
      clearTimeout(timeout);

      const text = await response.text();
      let parsedResp: Record<string, unknown> = {};
      try {
        parsedResp = JSON.parse(text);
      } catch {
        parsedResp = { raw: text.slice(0, 300) };
      }

      if (!response.ok) {
        const errMsg = `Apps Script mengembalikan status ${response.status}.`;
        await saveSyncStatus({
          status: 'error',
          at: getWitaParts().waktuLengkapWita,
          message: errMsg,
        });
        res.status(502).json({ error: errMsg, detail: parsedResp });
        return;
      }

      const witaStr = getWitaParts().waktuLengkapWita;
      const successMsg = isTestOnly
        ? `Uji koneksi ke Google Sheets berhasil pada ${witaStr} WITA.`
        : `Sinkronisasi retensi selesai: ${totalRows} baris dikirim ke ${modules.length} tab sheet.`;

      await saveSyncStatus({
        status: 'success',
        at: witaStr,
        totalRows,
        message: successMsg,
      });

      res.json({
        status: 'success',
        syncedModules: modules.length,
        totalRows,
        wita: witaStr,
        message: successMsg,
        remote: parsedResp,
      });
    } catch (err) {
      if (err instanceof DomainError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Koneksi gagal';
      console.error('Google Sheets sync error:', msg);
      res.status(502).json({ error: `Gagal menghubungi webhook Google Sheets: ${msg}` });
    }
  }
);
