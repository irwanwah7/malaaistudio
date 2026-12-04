# Spesifikasi Keamanan & Invarian Data Malahotspot

## 1. Invarian Data Utama
1. **Isolasi Akun Nonaktif**: Pengguna dengan `aktif === false` atau tanpa dokumen `users/{uid}` ditolak semua akses baca/tulis Firestore dan Storage.
2. **Isolasi PII**: `users/{uid}` (berisi `email`, `telepon`) hanya dapat dibaca pemilik atau admin; daftar staf umum menggunakan `users_public/{uid}` tanpa PII.
3. **Integritas Data Master**: Teknisi tidak dapat mengubah langsung field master `pelanggan` (kecuali `keterangan_lokasi` & `foto_rumah`), `inventaris_perangkat` (kecuali transisi `Terpasang` saat menyelesaikan tugas), atau `inventaris_non_perangkat` (`stok` wajib `0` saat dibuat dan tidak boleh diubah langsung lewat form master). Perubahan master oleh teknisi wajib melalui `usulan_perubahan` dengan kunci keunikan `usulan_aktif_lock/{modul}__{record_id}`.
4. **Penugasan & Tugas Harian**: Hanya admin yang dapat menetapkan atau memindahkan `ditugaskan_ke_id` / `teknisi_pendamping_id`. Teknisi dapat mengambil tugas `layanan_gangguan` berstatus `Baru` yang belum ditugaskan secara idempoten.
5. **Absen Unik Sesi & Metode**: ID dokumen `absen_hadir` dikunci menjadi `{teknisi_id}_{tanggal}_{sesi}`. Teknisi tidak bisa memilih metode `Admin` dan tidak bisa mencatat `Hadir` dengan metode `Mandiri`.
6. **Immutabilitas Riwayat**: Dokumen `riwayat` hanya dapat dibuat (`create`) oleh staf aktif dengan `aktor_id == request.auth.uid` dan `waktu == request.time`, hanya dibaca oleh admin, dan ditolak mutlak untuk `update`/`delete`.
7. **Privasi Komunikasi**: `pesan_langsung` hanya dapat dibaca oleh anggota `partisipan_ids`. Pengirim hanya dapat mengedit/menghapus `komentar_tugas` atau `pesan_langsung` dalam 10 menit sejak `created_at`.

## 2. Skenario Uji Penolakan ("Dirty Dozen" Payloads)
1. **Shadow Field Injection**: Mengirim `{ ..., isAdmin: true }` saat membuat `pelanggan` atau `users` -> `PERMISSION_DENIED` (`hasOnly`).
2. **Self-Role Escalation**: Teknisi mengubah `users/{uid}` dengan `{ role: 'admin' }` -> `PERMISSION_DENIED`.
3. **Unverified Admin Email Spoof**: Login email `irwanwah7@gmail.com` dengan `email_verified: false` mencoba menulis `users` -> `PERMISSION_DENIED`.
4. **PII Read Leak**: Teknisi memanggil `get` atau `list` pada `/users/{otherUid}` -> `PERMISSION_DENIED`.
5. **Non-Zero Initial Stock**: Teknisi membuat `inventaris_non_perangkat` dengan `stok: 100` -> `PERMISSION_DENIED`.
6. **Teknisi Penyesuaian Stok**: Teknisi membuat `mutasi_inventaris` dengan `jenis: 'Penyesuaian'` -> `PERMISSION_DENIED`.
7. **Hadir Mandiri Bypass**: Teknisi membuat `absen_hadir` dengan `keterangan: 'Hadir', metode: 'Mandiri'` -> `PERMISSION_DENIED`.
8. **Duplicate Session Absen**: Teknisi membuat dokumen `absen_hadir` dengan ID acak yang tidak sesuai pola `{teknisi_id}_{tanggal}_{sesi}` -> `PERMISSION_DENIED`.
9. **Unauthorized Assignment Hijack**: Teknisi mengubah `ditugaskan_ke_id` pada `layanan_gangguan` yang sudah ditugaskan ke teknisi lain -> `PERMISSION_DENIED`.
10. **Audit Log Tampering**: Admin atau teknisi mencoba `update` atau `delete` pada `/riwayat/{id}` -> `PERMISSION_DENIED`.
11. **Direct Message Eavesdrop**: Pengguna C memanggil `get` atau `list` `pesan_langsung` di mana `uid` tidak ada dalam `partisipan_ids` -> `PERMISSION_DENIED`.
12. **Late Comment Edit**: Pengirim mengedit `komentar_tugas` setelah lewat 10 menit dari `created_at` -> `PERMISSION_DENIED`.
