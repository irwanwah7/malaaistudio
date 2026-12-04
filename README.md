# Malahotspot — Manajemen Layanan RT/RW Net

Aplikasi admin & teknisi lapangan berbasis **React + TypeScript + Tailwind CSS + Firebase** (Authentication, Cloud Firestore, Cloud Storage, Cloud Functions, dan Hosting) dengan zona waktu operasional **WITA (UTC+8)**.

---

## 1. Persiapan Firebase (Wajib Sebelum Login Pertama)

1. **Aktifkan Email/Password Authentication**:
   - Buka **Firebase Console** -> pilih proyek Anda -> **Authentication** -> **Sign-in method**.
   - Aktifkan penyedia **Email/Password**. (Tidak ada pendaftaran publik; akun dibuat oleh Admin).
2. **Aktifkan Cloud Storage**:
   - Buka **Storage** -> klik **Get Started** -> deploy aturan dari `storage.rules` (`firebase deploy --only storage`).
3. **Buat Akun Admin Pertama (Seed Awal)**:
   - Di **Authentication -> Users -> Add user**, buat akun admin pertama (mis. email `irwanwah7@gmail.com` atau email admin Anda, dan pastikan email terverifikasi atau gunakan script Admin SDK di bawah).
   - Di **Firestore Database** (database ID sesuai `firebase-applet-config.json`), buat dokumen di koleksi `users/{UID_ADMIN}`:
     ```json
     {
       "nama": "Admin Utama",
       "email": "admin@malahotspot.local",
       "telepon": "081234567890",
       "role": "admin",
       "aktif": true,
       "created_at": "<Server Timestamp>",
       "updated_at": "<Server Timestamp>"
     }
     ```
   - Buat juga dokumen sinkron di `users_public/{UID_ADMIN}`:
     ```json
     {
       "nama": "Admin Utama",
       "role": "admin",
       "aktif": true,
       "updated_at": "<Server Timestamp>"
     }
     ```
   - *(Opsional — Setup otomatis di aplikasi)*: Jika Anda login sebagai email admin bootstrap yang terverifikasi, aplikasi menyediakan tombol **"Inisialisasi Profil Admin Pertama"** untuk membuat `users/{uid}` dan `users_public/{uid}` secara otomatis.
   - *(Alternatif — Script Node Admin SDK lokal untuk development)*:
     ```js
     // Jalankan hanya secara lokal dengan kredensial Admin SDK
     const admin = require('firebase-admin');
     admin.initializeApp();
     // Buat user Auth lalu set db.collection('users').doc(user.uid).set(...)
     ```

---

## 2. Environment & Secret yang Perlu Disesuaikan

Periksa `.env.example` dan atur di environment server / Firebase Secrets:

- `QR_SECRET` — string acak minimal 32 karakter untuk menandatangani token QR Absen (HMAC-SHA256).
- `SHEETS_WEBHOOK_URL` — URL Web App Google Apps Script (`https://script.google.com/macros/s/.../exec`).
- `SHEETS_WEBHOOK_TOKEN` — token rahasia untuk otentikasi webhook Google Sheets.
- `FIRESTORE_DATABASE_ID` — (untuk Cloud Functions jika memakai database non-default seperti pada `firebase-applet-config.json`).

---

## 3. Deploy ke Firebase (Rules, Index, Functions, Hosting)

```bash
# 1. Login & pilih project
firebase login
firebase use <PROJECT_ID_ANDA>

# 2. Deploy Firestore Rules, Indexes, dan Storage Rules
firebase deploy --only firestore,storage

# 3. Install & build Cloud Functions, lalu deploy
cd functions && npm install && npm run build && cd ..
firebase deploy --only functions

# 4. Build frontend & deploy Hosting
npm run build
firebase deploy --only hosting
```

---

## 4. Menjalankan Secara Lokal

```bash
npm install
npm run dev
```

Aplikasi berjalan di `http://localhost:3000`. Untuk pengujian penuh bersama Firebase Emulator Suite:

```bash
firebase emulators:start --only auth,firestore,storage,functions
```
