import crypto from 'node:crypto';
import { Router } from 'express';
import { and, asc, desc, eq, ne, or, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  absen_hadir,
  inventaris_non_perangkat,
  inventaris_perangkat,
  layanan_gangguan,
  mutasi_inventaris,
  odp_tiang,
  pelanggan,
  pemasangan,
  pengumuman,
  perbaikan,
  pesan_langsung,
  tugas_lembur,
  users,
  usulan_perubahan,
} from '../../db/schema.ts';
import { firebaseConfig } from '../../lib/firebase-admin.ts';
import {
  requireActiveStaff,
  requireAdmin,
  requireAuth,
  type AuthRequest,
} from '../../middleware/auth.ts';
import {
  catatRiwayatTx,
  DomainError,
  getAppSettingsFromDb,
  getWitaParts,
} from '../helpers.ts';
import { loginRateLimiter } from '../services/loginRateLimiter.ts';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  EMAIL_REGEX,
  fetchWithTimeout,
  isBootstrapEligible,
  sendRouteError,
} from './common.ts';

function normalizeLoginName(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function getLoginRateKey(req: AuthRequest, normIdentifier: string): string {
  const fwd = req.headers['x-forwarded-for'];
  const clientIp =
    typeof fwd === 'string' && fwd.trim()
      ? fwd.split(',')[0].trim()
      : req.ip || 'unknown';
  return `${clientIp}|${normIdentifier}`;
}

async function verifyFirebasePasswordRest(
  apiKey: string,
  email: string,
  password: string
): Promise<{ ok: true } | { ok: false; code: string }> {
  const verifyResp = await fetchWithTimeout(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        password,
        returnSecureToken: false,
      }),
    },
    12_000
  );

  if (verifyResp.ok) {
    return { ok: true };
  }
  const errJson = (await verifyResp.json().catch(() => ({}))) as {
    error?: { message?: string };
  };
  return { ok: false, code: String(errJson?.error?.message || '') };
}

async function syncStaffVerifiedEmailIfNeeded<
  T extends { id: string; nama: string; email: string; pending_email: string | null; updated_at: Date }
>(staff: T, decoded?: AuthRequest['user']): Promise<T> {
  const tokenEmail =
    typeof decoded?.email === 'string' ? decoded.email.trim().toLowerCase() : '';
  if (!tokenEmail || tokenEmail === staff.email.toLowerCase()) {
    return staff;
  }
  const canSync =
    decoded?.email_verified === true ||
    (typeof staff.pending_email === 'string' &&
      staff.pending_email.trim().toLowerCase() === tokenEmail);
  if (!canSync) {
    return staff;
  }

  const now = new Date();
  await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({ email: tokenEmail, pending_email: null, updated_at: now })
      .where(eq(users.id, staff.id));
    await catatRiwayatTx(tx, {
      aktor_id: staff.id,
      aktor_nama: staff.nama,
      aksi: 'ubah',
      modul: 'users',
      record_id: staff.id,
      nilai_lama: { email: staff.email },
      nilai_baru: { email: tokenEmail },
      catatan: 'Sinkronisasi email baru setelah verifikasi',
    });
  });

  return {
    ...staff,
    email: tokenEmail,
    pending_email: null,
    updated_at: now,
  };
}

async function getBootstrapSyncVersion(staffId: string, isAdmin: boolean): Promise<string> {
  const pesanFilter = isAdmin
    ? sql`TRUE`
    : sql`(pengirim_id = ${staffId} OR penerima_id = ${staffId})`;
  const pengumumanFilter = isAdmin ? sql`TRUE` : sql`diarsipkan = FALSE`;

  const result = await db.execute(sql`
    SELECT string_agg(sig, '|') AS version FROM (
      SELECT 'u:' || COUNT(*)::text || ':' || COALESCE(MAX(FLOOR(EXTRACT(EPOCH FROM updated_at) * 1000))::bigint, 0)::text AS sig FROM users
      UNION ALL SELECT 'p:' || COUNT(*)::text || ':' || COALESCE(MAX(FLOOR(EXTRACT(EPOCH FROM updated_at) * 1000))::bigint, 0)::text FROM pelanggan
      UNION ALL SELECT 'o:' || COUNT(*)::text || ':' || COALESCE(MAX(FLOOR(EXTRACT(EPOCH FROM updated_at) * 1000))::bigint, 0)::text FROM odp_tiang
      UNION ALL SELECT 'g:' || COUNT(*)::text || ':' || COALESCE(MAX(FLOOR(EXTRACT(EPOCH FROM updated_at) * 1000))::bigint, 0)::text FROM layanan_gangguan
      UNION ALL SELECT 'a:' || COUNT(*)::text || ':' || COALESCE(MAX(FLOOR(EXTRACT(EPOCH FROM updated_at) * 1000))::bigint, 0)::text FROM absen_hadir
      UNION ALL SELECT 'r:' || COUNT(*)::text || ':' || COALESCE(MAX(FLOOR(EXTRACT(EPOCH FROM updated_at) * 1000))::bigint, 0)::text FROM perbaikan
      UNION ALL SELECT 'd:' || COUNT(*)::text || ':' || COALESCE(MAX(FLOOR(EXTRACT(EPOCH FROM updated_at) * 1000))::bigint, 0)::text FROM inventaris_perangkat
      UNION ALL SELECT 'n:' || COUNT(*)::text || ':' || COALESCE(MAX(FLOOR(EXTRACT(EPOCH FROM updated_at) * 1000))::bigint, 0)::text FROM inventaris_non_perangkat
      UNION ALL SELECT 'm:' || COUNT(*)::text || ':' || COALESCE(MAX(FLOOR(EXTRACT(EPOCH FROM updated_at) * 1000))::bigint, 0)::text FROM pemasangan
      UNION ALL SELECT 'x:' || COUNT(*)::text || ':' || COALESCE(MAX(FLOOR(EXTRACT(EPOCH FROM updated_at) * 1000))::bigint, 0)::text FROM mutasi_inventaris
      UNION ALL SELECT 'b:' || COUNT(*)::text || ':' || COALESCE(MAX(FLOOR(EXTRACT(EPOCH FROM updated_at) * 1000))::bigint, 0)::text FROM pengumuman WHERE ${pengumumanFilter}
      UNION ALL SELECT 'c:' || COUNT(*)::text || ':' || COALESCE(MAX(FLOOR(EXTRACT(EPOCH FROM updated_at) * 1000))::bigint, 0)::text FROM pesan_langsung WHERE ${pesanFilter}
      UNION ALL SELECT 's:' || COUNT(*)::text || ':' || COALESCE(MAX(FLOOR(EXTRACT(EPOCH FROM updated_at) * 1000))::bigint, 0)::text FROM usulan_perubahan
      UNION ALL SELECT 'l:' || COUNT(*)::text || ':' || COALESCE(MAX(FLOOR(EXTRACT(EPOCH FROM updated_at) * 1000))::bigint, 0)::text FROM tugas_lembur
      UNION ALL SELECT 'k:' || COUNT(*)::text || ':' || COALESCE(MAX(FLOOR(EXTRACT(EPOCH FROM updated_at) * 1000))::bigint, 0)::text FROM pengaturan
    ) t
  `);

  const rows = result.rows as Array<{ version?: string | null }>;
  const raw = rows[0]?.version || '';
  return crypto.createHash('sha1').update(raw).digest('base64url');
}

export function createAuthRouter(): Router {
  const router = Router();

  router.get('/health', async (req, res) => {
    const wita = getWitaParts();
    if (req.query.deep === '1') {
      try {
        await db.execute(sql`SELECT 1`);
        res.json({ ok: true, db: 'connected', wita });
      } catch {
        res.status(503).json({ ok: false, db: 'unavailable', wita });
      }
      return;
    }
    res.json({ ok: true, wita });
  });

  router.post('/auth/login', async (req: AuthRequest, res) => {
    try {
      const identifier = typeof req.body?.identifier === 'string' ? req.body.identifier.trim() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!identifier || !password) {
        throw new DomainError(400, 'Masukkan nama atau email dan kata sandi Anda.');
      }

      const norm = normalizeLoginName(identifier);
      const rateKey = getLoginRateKey(req, norm);
      loginRateLimiter.assertAllowed(rateKey);

      const apiKey = typeof firebaseConfig.apiKey === 'string' ? firebaseConfig.apiKey.trim() : '';
      if (!apiKey) {
        throw new DomainError(500, 'Konfigurasi API key autentikasi tidak ditemukan.');
      }

      let resolvedEmail = '';
      let pendingCandidateEmail = '';
      let targetStaff: {
        id: string;
        nama: string;
        email: string;
        pending_email: string | null;
        aktif: boolean;
      } | null = null;

      if (identifier.includes('@')) {
        resolvedEmail = identifier.toLowerCase();
      } else {
        const allUsers = await db
          .select({
            id: users.id,
            nama: users.nama,
            email: users.email,
            pending_email: users.pending_email,
            aktif: users.aktif,
          })
          .from(users);

        const matches = allUsers.filter((u) => normalizeLoginName(u.nama) === norm);
        if (matches.length === 0) {
          loginRateLimiter.recordFailure(rateKey);
          throw new DomainError(401, 'Nama/email atau kata sandi salah.');
        }

        const activeMatches = matches.filter((u) => u.aktif);
        if (activeMatches.length > 1) {
          throw new DomainError(
            409,
            'Terdapat lebih dari satu akun aktif dengan nama tersebut. Silakan masuk menggunakan email akun Anda.'
          );
        }

        targetStaff = activeMatches.length === 1 ? activeMatches[0] : matches[0];
        resolvedEmail = targetStaff.email;
        if (
          targetStaff.pending_email &&
          targetStaff.pending_email.trim().toLowerCase() !== targetStaff.email.toLowerCase()
        ) {
          pendingCandidateEmail = targetStaff.pending_email.trim().toLowerCase();
        }
      }

      let finalEmail = resolvedEmail;
      let verifyResult = await verifyFirebasePasswordRest(apiKey, resolvedEmail, password);

      if (
        !verifyResult.ok &&
        pendingCandidateEmail &&
        !verifyResult.code.startsWith('TOO_MANY_ATTEMPTS_TRY_LATER') &&
        !verifyResult.code.startsWith('USER_DISABLED')
      ) {
        const pendingVerify = await verifyFirebasePasswordRest(
          apiKey,
          pendingCandidateEmail,
          password
        );
        if (pendingVerify.ok) {
          verifyResult = pendingVerify;
          finalEmail = pendingCandidateEmail;
          if (targetStaff) {
            const now = new Date();
            const prevEmail = targetStaff.email;
            await db.transaction(async (tx) => {
              await tx
                .update(users)
                .set({ email: pendingCandidateEmail, pending_email: null, updated_at: now })
                .where(eq(users.id, targetStaff!.id));
              await catatRiwayatTx(tx, {
                aktor_id: targetStaff!.id,
                aktor_nama: targetStaff!.nama,
                aksi: 'ubah',
                modul: 'users',
                record_id: targetStaff!.id,
                nilai_lama: { email: prevEmail },
                nilai_baru: { email: pendingCandidateEmail },
                catatan: 'Sinkronisasi email baru setelah verifikasi saat login',
              });
            });
          }
        }
      }

      if (!verifyResult.ok) {
        const rawErr = verifyResult.code;
        if (rawErr.startsWith('TOO_MANY_ATTEMPTS_TRY_LATER')) {
          throw new DomainError(
            429,
            'Terlalu banyak percobaan login. Silakan tunggu beberapa saat lalu coba lagi.'
          );
        }
        if (rawErr.startsWith('USER_DISABLED')) {
          throw new DomainError(403, 'Akun Anda dinonaktifkan di sistem autentikasi.');
        }
        loginRateLimiter.recordFailure(rateKey);
        throw new DomainError(401, 'Nama/email atau kata sandi salah.');
      }

      if (targetStaff && targetStaff.aktif === false) {
        throw new DomainError(
          403,
          'Akun Anda berstatus nonaktif. Hubungi admin untuk mengaktifkan kembali.'
        );
      }

      loginRateLimiter.clear(rateKey);
      res.json({ email: finalEmail });
    } catch (err) {
      sendRouteError(res, err, 'POST /api/auth/login');
    }
  });

  router.post(
    '/auth/email-change/check',
    requireAuth,
    requireActiveStaff,
    async (req: AuthRequest, res) => {
      try {
        const staff = req.staffProfile!;
        const newEmail =
          typeof req.body?.new_email === 'string' ? req.body.new_email.trim().toLowerCase() : '';
        if (!newEmail || newEmail.length > 160 || !EMAIL_REGEX.test(newEmail)) {
          throw new DomainError(400, 'Format email baru tidak valid.');
        }
        if (newEmail === staff.email.toLowerCase()) {
          throw new DomainError(400, 'Email baru sama dengan email Anda saat ini.');
        }

        const others = await db
          .select({
            id: users.id,
            email: users.email,
            pending_email: users.pending_email,
          })
          .from(users)
          .where(ne(users.id, staff.id));

        const collision = others.some(
          (u) =>
            u.email.toLowerCase() === newEmail ||
            (typeof u.pending_email === 'string' && u.pending_email.toLowerCase() === newEmail)
        );
        if (collision) {
          throw new DomainError(
            409,
            'Email tersebut sudah digunakan atau sedang dalam verifikasi akun lain.'
          );
        }

        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'POST /api/auth/email-change/check');
      }
    }
  );

  router.post(
    '/auth/pending-email',
    requireAuth,
    requireActiveStaff,
    async (req: AuthRequest, res) => {
      try {
        const staff = req.staffProfile!;
        const pendingEmail =
          typeof req.body?.pending_email === 'string'
            ? req.body.pending_email.trim().toLowerCase()
            : '';
        if (!pendingEmail || pendingEmail.length > 160 || !EMAIL_REGEX.test(pendingEmail)) {
          throw new DomainError(400, 'Format email baru tidak valid.');
        }
        if (pendingEmail === staff.email.toLowerCase()) {
          throw new DomainError(400, 'Email baru sama dengan email Anda saat ini.');
        }

        const others = await db
          .select({
            id: users.id,
            email: users.email,
            pending_email: users.pending_email,
          })
          .from(users)
          .where(ne(users.id, staff.id));

        const collision = others.some(
          (u) =>
            u.email.toLowerCase() === pendingEmail ||
            (typeof u.pending_email === 'string' && u.pending_email.toLowerCase() === pendingEmail)
        );
        if (collision) {
          throw new DomainError(
            409,
            'Email tersebut sudah digunakan atau sedang dalam verifikasi akun lain.'
          );
        }

        const now = new Date();
        await db
          .update(users)
          .set({ pending_email: pendingEmail, updated_at: now })
          .where(eq(users.id, staff.id));

        res.json({ pending_email: pendingEmail });
      } catch (err) {
        sendRouteError(res, err, 'POST /api/auth/pending-email');
      }
    }
  );

  router.delete(
    '/auth/pending-email',
    requireAuth,
    requireActiveStaff,
    async (req: AuthRequest, res) => {
      try {
        const staff = req.staffProfile!;
        await db
          .update(users)
          .set({ pending_email: null, updated_at: new Date() })
          .where(eq(users.id, staff.id));
        res.json({ ok: true });
      } catch (err) {
        sendRouteError(res, err, 'DELETE /api/auth/pending-email');
      }
    }
  );

  router.get('/auth/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const rows = await db.select().from(users).where(eq(users.id, uid)).limit(1);
      let staff = rows[0];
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
      staff = await syncStaffVerifiedEmailIfNeeded(staff, req.user);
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

  router.post('/auth/bootstrap', requireAuth, async (req: AuthRequest, res) => {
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

  router.get('/sync-version', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
    try {
      const staff = req.staffProfile!;
      const version = await getBootstrapSyncVersion(staff.id, staff.role === 'admin');
      res.setHeader('Cache-Control', 'no-store');
      res.json({ version });
    } catch (err) {
      sendRouteError(res, err, 'GET /api/sync-version');
    }
  });

  router.get('/bootstrap', requireAuth, requireActiveStaff, async (req: AuthRequest, res) => {
    try {
      const staff = await syncStaffVerifiedEmailIfNeeded(req.staffProfile!, req.user);
      const isAdmin = staff.role === 'admin';

      const [
        usersRows,
        pelangganRows,
        odpRows,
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
        syncVersion,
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
        db.select().from(odp_tiang).orderBy(asc(odp_tiang.kode_odp)),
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
        getBootstrapSyncVersion(staff.id, isAdmin),
      ]);

      res.json({
        syncVersion,
        profile: staff,
        usersPublic: usersRows,
        pelanggan: pelangganRows,
        odp: odpRows,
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

  router.get('/users', requireAuth, requireActiveStaff, requireAdmin, async (_req, res) => {
    try {
      const rows = await db.select().from(users).orderBy(asc(users.nama));
      res.json({ items: rows });
    } catch (err) {
      sendRouteError(res, err, 'GET /api/users');
    }
  });

  router.post('/users', requireAuth, requireActiveStaff, requireAdmin, async (req: AuthRequest, res) => {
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

      const existingUsers = await db
        .select({ email: users.email, pending_email: users.pending_email })
        .from(users);
      if (
        existingUsers.some(
          (u) =>
            u.email.toLowerCase() === email ||
            (typeof u.pending_email === 'string' && u.pending_email.toLowerCase() === email)
        )
      ) {
        throw new DomainError(409, 'Email tersebut sudah terdaftar atau sedang digunakan akun lain.');
      }

      const apiKey = typeof firebaseConfig.apiKey === 'string' ? firebaseConfig.apiKey.trim() : '';
      if (!apiKey) {
        throw new DomainError(500, 'Konfigurasi API key autentikasi tidak ditemukan.');
      }

      let createdUid = '';
      let createdIdToken = '';
      const signUpResp = await fetchWithTimeout(
        `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email,
            password,
            displayName: nama,
            returnSecureToken: true,
          }),
        },
        15_000
      );
      const signUpJson = (await signUpResp.json().catch(() => ({}))) as {
        localId?: string;
        idToken?: string;
        error?: { message?: string };
      };

      if (!signUpResp.ok) {
        const rawErr = String(signUpJson?.error?.message || '');
        if (rawErr.startsWith('EMAIL_EXISTS')) {
          throw new DomainError(409, 'Email sudah terdaftar di Firebase Authentication.');
        }
        if (rawErr.startsWith('INVALID_EMAIL')) {
          throw new DomainError(400, 'Format email tidak valid.');
        }
        if (rawErr.startsWith('WEAK_PASSWORD')) {
          throw new DomainError(400, 'Kata sandi terlalu lemah (minimal 6 karakter).');
        }
        if (rawErr.startsWith('OPERATION_NOT_ALLOWED')) {
          throw new DomainError(
            400,
            'Metode login Email/Password belum diaktifkan di Firebase Console.'
          );
        }
        if (rawErr.startsWith('TOO_MANY_ATTEMPTS_TRY_LATER')) {
          throw new DomainError(429, 'Terlalu banyak percobaan. Silakan tunggu sebentar.');
        }
        throw new Error(`Firebase Identity Toolkit signUp failed (${signUpResp.status}): ${rawErr}`);
      }

      createdUid = typeof signUpJson.localId === 'string' ? signUpJson.localId : '';
      createdIdToken = typeof signUpJson.idToken === 'string' ? signUpJson.idToken : '';
      if (!createdUid) {
        throw new Error('Firebase Identity Toolkit signUp returned empty localId.');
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
        if (createdIdToken) {
          await fetchWithTimeout(
            `https://identitytoolkit.googleapis.com/v1/accounts:delete?key=${encodeURIComponent(apiKey)}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ idToken: createdIdToken }),
            },
            10_000
          ).catch(() => undefined);
        }
        throw dbErr;
      }

      res.status(201).json({ id: createdUid });
    } catch (err) {
      sendRouteError(res, err, 'POST /api/users');
    }
  });

  router.patch(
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

  return router;
}
