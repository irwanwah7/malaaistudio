import * as crypto from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';

const app = initializeApp();
const db = process.env.FIRESTORE_DATABASE_ID
  ? getFirestore(app, process.env.FIRESTORE_DATABASE_ID)
  : getFirestore(app);

async function getQrSecret(): Promise<string> {
  const qrSnap = await db.collection('pengaturan_rahasia').doc('qr').get();
  const docSecret = typeof qrSnap.data()?.qr_secret === 'string' ? qrSnap.data()?.qr_secret.trim() : '';
  const secret = docSecret || process.env.QR_SECRET?.trim() || '';
  if (!secret || secret.length < 16) {
    throw new HttpsError(
      'failed-precondition',
      'Secret QR_SECRET belum dikonfigurasi di Menu Pengaturan (atau environment Cloud Functions).'
    );
  }
  return secret;
}

function getWitaParts(date = new Date()) {
  const wita = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  const y = wita.getUTCFullYear();
  const m = String(wita.getUTCMonth() + 1).padStart(2, '0');
  const d = String(wita.getUTCDate()).padStart(2, '0');
  const hh = String(wita.getUTCHours()).padStart(2, '0');
  const mm = String(wita.getUTCMinutes()).padStart(2, '0');
  return {
    tanggalWita: `${y}-${m}-${d}`,
    jamWita: `${hh}:${mm}`,
    bulanWita: `${y}-${m}`,
    waktuLengkapWita: `${y}-${m}-${d} ${hh}:${mm}`,
  };
}

function formatWitaFromTimestamp(ts: unknown): string {
  if (!ts) return '';
  let date: Date | null = null;
  if (ts instanceof Timestamp) {
    date = ts.toDate();
  } else if (typeof (ts as { toDate?: () => Date }).toDate === 'function') {
    date = (ts as { toDate: () => Date }).toDate();
  }
  if (!date) return '';
  return getWitaParts(date).waktuLengkapWita;
}

async function requireActiveStaff(uid: string | undefined) {
  if (!uid) {
    throw new HttpsError('unauthenticated', 'Pengguna harus login terlebih dahulu.');
  }
  const snap = await db.collection('users').doc(uid).get();
  if (!snap.exists) {
    throw new HttpsError('permission-denied', 'Profil pengguna tidak ditemukan.');
  }
  const data = snap.data() as { nama: string; role: 'admin' | 'teknisi'; aktif: boolean };
  if (!data.aktif) {
    throw new HttpsError('permission-denied', 'Akun pengguna tidak aktif.');
  }
  return { uid, ...data };
}

async function requireAdmin(uid: string | undefined) {
  const staff = await requireActiveStaff(uid);
  if (staff.role !== 'admin') {
    throw new HttpsError('permission-denied', 'Hanya admin yang diizinkan melakukan aksi ini.');
  }
  return staff;
}

async function getSetting(kunci: string, fallback: string): Promise<string> {
  const doc = await db.collection('pengaturan').doc(kunci).get();
  if (!doc.exists) return fallback;
  const val = doc.data()?.nilai;
  return typeof val === 'string' && val.trim() ? val.trim() : fallback;
}

// 1. Generate signed single-use QR token (Admin)
export const generateQrToken = onCall(async (request) => {
  const admin = await requireAdmin(request.auth?.uid);
  const intervalStr = await getSetting('interval_qr', '30');
  const intervalSec = Math.max(10, Math.min(300, Number(intervalStr) || 30));
  const jti = crypto.randomUUID();
  const iat = Date.now();
  const exp = iat + (intervalSec + 5) * 1000;

  const payloadB64 = Buffer.from(JSON.stringify({ jti, iat, exp }), 'utf8').toString('base64url');
  const qrSecret = await getQrSecret();
  const sig = crypto.createHmac('sha256', qrSecret).update(payloadB64).digest('base64url');

  await db.collection('qr_tokens').doc(jti).set({
    jti,
    issued_by: admin.uid,
    used: false,
    exp_ms: exp,
    created_at: FieldValue.serverTimestamp(),
  });

  return { token: `${payloadB64}.${sig}`, jti, intervalSec, expiresAtMs: exp };
});

// 2. Verify QR scan and atomically write absen_hadir (WITA + single-use + session check)
export const verifyQrAbsen = onCall(async (request) => {
  const staff = await requireActiveStaff(request.auth?.uid);
  const rawToken = typeof request.data?.token === 'string' ? request.data.token.trim() : '';
  const parts = rawToken.split('.');
  if (parts.length !== 2) {
    throw new HttpsError('invalid-argument', 'Format token QR tidak valid.');
  }
  const [payloadB64, sig] = parts;
  const qrSecret = await getQrSecret();
  const expectedSig = crypto.createHmac('sha256', qrSecret).update(payloadB64).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    throw new HttpsError('invalid-argument', 'Tanda tangan QR tidak valid.');
  }
  const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
    jti: string;
    exp: number;
  };
  if (Date.now() > decoded.exp) {
    throw new HttpsError('deadline-exceeded', 'QR Code telah kedaluwarsa.');
  }

  const jamTutup = await getSetting('jam_tutup_absen', '23:59');
  const jamBatasSiang = await getSetting('jam_batas_siang', '12:00');
  const wita = getWitaParts();
  if (wita.jamWita > jamTutup) {
    throw new HttpsError('failed-precondition', `Jam tutup absen (${jamTutup} WITA) sudah lewat.`);
  }

  const sesi = wita.jamWita <= jamBatasSiang ? 'Pagi' : 'Siang';
  const absenId = `${staff.uid}_${wita.tanggalWita}_${sesi}`;

  await db.runTransaction(async (tx) => {
    const qrRef = db.collection('qr_tokens').doc(decoded.jti);
    const qrSnap = await tx.get(qrRef);
    if (!qrSnap.exists || qrSnap.data()?.used === true) {
      throw new HttpsError('already-exists', 'QR Code ini sudah digunakan atau tidak aktif.');
    }

    const absenRef = db.collection('absen_hadir').doc(absenId);
    const absenSnap = await tx.get(absenRef);
    if (absenSnap.exists) {
      throw new HttpsError('already-exists', `Anda sudah memiliki catatan absen sesi ${sesi} hari ini.`);
    }

    tx.update(qrRef, { used: true, used_by: staff.uid, used_at: FieldValue.serverTimestamp() });
    tx.set(absenRef, {
      teknisi_id: staff.uid,
      teknisi_nama: staff.nama,
      tanggal: wita.tanggalWita,
      sesi,
      jam_masuk: wita.jamWita,
      keterangan: 'Hadir',
      alasan: null,
      metode: 'QR',
      dicatat_oleh_id: staff.uid,
      dicatat_oleh_nama: staff.nama,
      diarsipkan: false,
      diarsipkan_oleh: null,
      diarsipkan_pada: null,
      created_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
    });

    const riwayatRef = db.collection('riwayat').doc();
    tx.set(riwayatRef, {
      waktu: FieldValue.serverTimestamp(),
      aktor_id: staff.uid,
      aktor_nama: staff.nama,
      aksi: 'absen',
      modul: 'absen_hadir',
      record_id: absenId,
      nilai_lama: null,
      nilai_baru: { tanggal: wita.tanggalWita, sesi, jam_masuk: wita.jamWita, metode: 'QR' },
      catatan: 'Absen Hadir melalui QR Code',
    });
  });

  return { ok: true, absenId, tanggalWita: wita.tanggalWita, jamWita: wita.jamWita, sesi };
});

// 3. Ambil tugas gangguan secara idempoten (membuat max 1 Perbaikan per gangguan)
export const ambilTugasGangguan = onCall(async (request) => {
  const staff = await requireActiveStaff(request.auth?.uid);
  const gangguanId = typeof request.data?.gangguan_id === 'string' ? request.data.gangguan_id.trim() : '';
  if (!gangguanId) {
    throw new HttpsError('invalid-argument', 'ID layanan gangguan wajib diisi.');
  }

  const wita = getWitaParts();
  let createdPerbaikanId: string | null = null;

  await db.runTransaction(async (tx) => {
    const gRef = db.collection('layanan_gangguan').doc(gangguanId);
    const gSnap = await tx.get(gRef);
    if (!gSnap.exists) {
      throw new HttpsError('not-found', 'Data layanan gangguan tidak ditemukan.');
    }
    const gData = gSnap.data()!;
    if (gData.diarsipkan) {
      throw new HttpsError('failed-precondition', 'Layanan gangguan sudah diarsipkan.');
    }
    if (gData.ditugaskan_ke_id && gData.ditugaskan_ke_id !== staff.uid) {
      throw new HttpsError('failed-precondition', 'Tugas sudah ditugaskan ke teknisi lain.');
    }

    const existingPerbaikan = await tx.get(
      db.collection('perbaikan').where('gangguan_id', '==', gangguanId).limit(1)
    );

    if (gData.status === 'Baru' || !gData.ditugaskan_ke_id) {
      tx.update(gRef, {
        ditugaskan_ke_id: staff.uid,
        ditugaskan_ke_nama: staff.nama,
        status: 'Diproses',
        diambil_pada: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      });
    }

    if (existingPerbaikan.empty) {
      const pRef = db.collection('perbaikan').doc();
      createdPerbaikanId = pRef.id;
      tx.set(pRef, {
        gangguan_id: gangguanId,
        pelanggan_id: gData.pelanggan_id,
        pelanggan_nama: gData.pelanggan_nama,
        tanggal: wita.tanggalWita,
        teknisi_id: staff.uid,
        teknisi_nama: staff.nama,
        teknisi_pendamping_id: gData.teknisi_pendamping_id || null,
        teknisi_pendamping_nama: gData.teknisi_pendamping_nama || null,
        tindakan: `Menindaklanjuti keluhan: ${gData.keluhan}`,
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
        created_at: FieldValue.serverTimestamp(),
        updated_at: FieldValue.serverTimestamp(),
      });
    } else {
      createdPerbaikanId = existingPerbaikan.docs[0].id;
    }

    tx.set(db.collection('riwayat').doc(), {
      waktu: FieldValue.serverTimestamp(),
      aktor_id: staff.uid,
      aktor_nama: staff.nama,
      aksi: 'ambil_tugas',
      modul: 'layanan_gangguan',
      record_id: gangguanId,
      nilai_lama: { status: gData.status, ditugaskan_ke_id: gData.ditugaskan_ke_id || null },
      nilai_baru: { status: 'Diproses', ditugaskan_ke_id: staff.uid, perbaikan_id: createdPerbaikanId },
      catatan: 'Teknisi mengambil tugas gangguan secara idempoten',
    });
  });

  return { ok: true, gangguanId, perbaikanId: createdPerbaikanId };
});

// 4. Nonaktifkan teknisi dengan validasi penugasan aktif (Admin only)
export const nonaktifkanTeknisiSafe = onCall(async (request) => {
  const admin = await requireAdmin(request.auth?.uid);
  const targetUid = typeof request.data?.target_uid === 'string' ? request.data.target_uid.trim() : '';
  const actionMode = request.data?.mode === 'clear' ? 'clear' : 'reassign';
  const replacementUid = typeof request.data?.replacement_uid === 'string' ? request.data.replacement_uid.trim() : '';

  if (!targetUid || targetUid === admin.uid) {
    throw new HttpsError('invalid-argument', 'Target teknisi tidak valid.');
  }

  let replacementNama: string | null = null;
  if (actionMode === 'reassign') {
    if (!replacementUid || replacementUid === targetUid) {
      throw new HttpsError('invalid-argument', 'Pilih teknisi pengganti yang aktif.');
    }
    const repSnap = await db.collection('users').doc(replacementUid).get();
    if (!repSnap.exists || !repSnap.data()?.aktif) {
      throw new HttpsError('failed-precondition', 'Teknisi pengganti tidak ditemukan atau tidak aktif.');
    }
    replacementNama = repSnap.data()!.nama;
  }

  await db.runTransaction(async (tx) => {
    const targetRef = db.collection('users').doc(targetUid);
    const targetSnap = await tx.get(targetRef);
    if (!targetSnap.exists) {
      throw new HttpsError('not-found', 'Pengguna tidak ditemukan.');
    }

    const gQuery = await tx.get(
      db.collection('layanan_gangguan')
        .where('ditugaskan_ke_id', '==', targetUid)
        .where('diarsipkan', '==', false)
    );
    const pQuery = await tx.get(
      db.collection('pemasangan')
        .where('ditugaskan_ke_id', '==', targetUid)
        .where('diarsipkan', '==', false)
    );
    const rQuery = await tx.get(
      db.collection('perbaikan')
        .where('teknisi_id', '==', targetUid)
        .where('diarsipkan', '==', false)
    );

    const activeG = gQuery.docs.filter((d) => d.data().status !== 'Selesai');
    const activeP = pQuery.docs.filter((d) => d.data().status !== 'Selesai');
    const activeR = rQuery.docs.filter((d) => d.data().status !== 'Selesai');

    if (activeR.length > 0 && actionMode === 'clear') {
      throw new HttpsError(
        'failed-precondition',
        'Perbaikan aktif wajib dialihkan ke teknisi aktif lain sebelum menonaktifkan akun.'
      );
    }

    for (const docSnap of activeG) {
      tx.update(docSnap.ref, {
        ditugaskan_ke_id: actionMode === 'reassign' ? replacementUid : null,
        ditugaskan_ke_nama: actionMode === 'reassign' ? replacementNama : null,
        updated_at: FieldValue.serverTimestamp(),
      });
    }
    for (const docSnap of activeP) {
      tx.update(docSnap.ref, {
        ditugaskan_ke_id: actionMode === 'reassign' ? replacementUid : null,
        ditugaskan_ke_nama: actionMode === 'reassign' ? replacementNama : null,
        updated_at: FieldValue.serverTimestamp(),
      });
    }
    for (const docSnap of activeR) {
      tx.update(docSnap.ref, {
        teknisi_id: replacementUid,
        teknisi_nama: replacementNama,
        updated_at: FieldValue.serverTimestamp(),
      });
    }

    tx.update(targetRef, { aktif: false, updated_at: FieldValue.serverTimestamp() });
    tx.update(db.collection('users_public').doc(targetUid), {
      aktif: false,
      updated_at: FieldValue.serverTimestamp(),
    });

    tx.set(db.collection('riwayat').doc(), {
      waktu: FieldValue.serverTimestamp(),
      aktor_id: admin.uid,
      aktor_nama: admin.nama,
      aksi: 'ubah',
      modul: 'users',
      record_id: targetUid,
      nilai_lama: { aktif: true },
      nilai_baru: { aktif: false, mode: actionMode, replacement_uid: replacementUid || null },
      catatan: 'Menonaktifkan akun teknisi beserta penyelesaian penugasan aktif',
    });
  });

  return { ok: true };
});

// 5. Google Sheets retention sync helper & triggers
async function executeSheetsSync(triggeredBy: string) {
  const secretSnap = await db.collection('pengaturan_rahasia').doc('sheets').get();
  const webhookUrl =
    (typeof secretSnap.data()?.webhook_url === 'string' && secretSnap.data()?.webhook_url.trim()) ||
    process.env.SHEETS_WEBHOOK_URL?.trim() ||
    '';
  const webhookToken =
    (typeof secretSnap.data()?.webhook_token === 'string' && secretSnap.data()?.webhook_token.trim()) ||
    process.env.SHEETS_WEBHOOK_TOKEN?.trim() ||
    '';

  if (!webhookUrl || !webhookToken) {
    return { status: 'skipped', reason: 'Webhook URL atau token belum diatur.' };
  }

  const collections = [
    'pelanggan',
    'layanan_gangguan',
    'absen_hadir',
    'perbaikan',
    'inventaris_perangkat',
    'inventaris_non_perangkat',
    'pemasangan',
    'mutasi_inventaris',
  ];

  const modulesPayload: Array<{
    koleksi: string;
    nama: string;
    headers: string[];
    rows: unknown[][];
  }> = [];

  for (const col of collections) {
    const snap = await db.collection(col).where('diarsipkan', '==', false).get();
    if (snap.empty) continue;
    const rows = snap.docs.map((doc) => {
      const d = doc.data();
      return [
        d.nama || d.pelanggan_nama || d.teknisi_nama || d.barang_nama || '',
        d.status || d.kondisi || d.jenis || d.keterangan || '',
        d.tanggal || formatWitaFromTimestamp(d.created_at),
        doc.id,
      ];
    });
    modulesPayload.push({
      koleksi: col,
      nama: col,
      headers: ['Nama / Subjek', 'Status / Keterangan', 'Tanggal (WITA)', 'id'],
      rows,
    });
  }

  if (modulesPayload.length === 0) {
    await db.collection('pengaturan').doc('sheets_sync_status').set({
      kunci: 'sheets_sync_status',
      nilai: JSON.stringify({ status: 'skipped', at: getWitaParts().waktuLengkapWita }),
      updated_at: FieldValue.serverTimestamp(),
      updated_by: triggeredBy,
    });
    return { status: 'skipped', reason: 'Tidak ada data aktif.' };
  }

  const resp = await fetch(webhookUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${webhookToken}`,
    },
    body: JSON.stringify({
      token: webhookToken,
      retention: true,
      modules: modulesPayload,
    }),
  });

  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status}`);
  }

  await db.collection('pengaturan').doc('sheets_sync_status').set({
    kunci: 'sheets_sync_status',
    nilai: JSON.stringify({ status: 'success', at: getWitaParts().waktuLengkapWita }),
    updated_at: FieldValue.serverTimestamp(),
    updated_by: triggeredBy,
  });

  return { status: 'success', modules: modulesPayload.length };
}

export const syncSheetsManual = onCall(async (request) => {
  const admin = await requireAdmin(request.auth?.uid);
  return executeSheetsSync(admin.uid);
});

export const syncSheetsScheduled = onSchedule('every 5 minutes', async () => {
  const intervalStr = await getSetting('interval_sinkron_sheets', '5');
  const intervalMinutes = Math.max(1, Math.min(1440, Number(intervalStr) || 5));

  const statusSnap = await db.collection('pengaturan').doc('sheets_sync_status').get();
  const lastUpdated = statusSnap.data()?.updated_at as Timestamp | undefined;
  if (lastUpdated) {
    const diffMin = (Date.now() - lastUpdated.toMillis()) / 60000;
    if (diffMin < intervalMinutes) {
      return;
    }
  }

  try {
    await executeSheetsSync('scheduler');
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Error tidak diketahui';
    await db.collection('pengaturan').doc('sheets_sync_status').set({
      kunci: 'sheets_sync_status',
      nilai: JSON.stringify({ status: 'error', at: getWitaParts().waktuLengkapWita, error: msg }),
      updated_at: FieldValue.serverTimestamp(),
      updated_by: 'scheduler',
    });
  }
});
