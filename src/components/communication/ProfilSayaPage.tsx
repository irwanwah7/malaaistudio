import React, { useState } from 'react';
import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword,
  verifyBeforeUpdateEmail,
} from 'firebase/auth';
import { BellRing, HelpCircle, KeyRound, Mail, Smartphone, UserCheck, X } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiFetch, auth, toFriendlyIndonesianError } from '../../services/firebaseClient';
import { ajukanUsulanPerubahan, tarikUsulan } from '../../services/usulanService';
import { formatWitaReadable } from '../../utils/wita';
import { PWAInstallButton } from '../PWAControls';
import { StatusText } from '../ui/DataTableControls';

export function ProfilSayaPage() {
  const {
    profile,
    usulan,
    pushToast,
    markLocalMutation,
    refreshData,
    hintsEnabled,
    setHintsEnabled,
    pushStatus,
    pushBusy,
    enablePushNotifications,
    disablePushNotifications,
    sendTestPushNotification,
  } = useApp();

  const [newEmail, setNewEmail] = useState('');
  const [emailPassword, setEmailPassword] = useState('');
  const [changingEmail, setChangingEmail] = useState(false);

  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPass, setChangingPass] = useState(false);

  const [proposedName, setProposedName] = useState('');
  const [submittingName, setSubmittingName] = useState(false);

  if (!profile) return null;

  const myNameProposals = usulan.filter(
    (u) => u.modul === 'users' && u.record_id === profile.id
  );
  const hasWaitingProposal = myNameProposals.some((u) => u.status === 'Menunggu');

  const handleChangeEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser || !auth.currentUser.email) return;
    const targetEmail = newEmail.trim().toLowerCase();
    if (!targetEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
      pushToast({ type: 'error', title: 'Masukkan alamat email baru yang valid.' });
      return;
    }
    if (targetEmail === profile.email.toLowerCase()) {
      pushToast({ type: 'info', title: 'Email baru sama dengan email Anda saat ini.' });
      return;
    }
    if (!emailPassword) {
      pushToast({ type: 'error', title: 'Masukkan kata sandi saat ini untuk verifikasi.' });
      return;
    }

    setChangingEmail(true);
    try {
      await apiFetch('/api/auth/email-change/check', {
        method: 'POST',
        body: JSON.stringify({ new_email: targetEmail }),
      });

      const cred = EmailAuthProvider.credential(auth.currentUser.email, emailPassword);
      await reauthenticateWithCredential(auth.currentUser, cred);
      await verifyBeforeUpdateEmail(auth.currentUser, targetEmail);

      await apiFetch('/api/auth/pending-email', {
        method: 'POST',
        body: JSON.stringify({ pending_email: targetEmail }),
      });
      await refreshData(true);

      setNewEmail('');
      setEmailPassword('');
      pushToast({
        type: 'success',
        title: 'Tautan verifikasi email dikirim',
        description: `Buka kotak masuk ${targetEmail} dan klik tautan verifikasi untuk mengaktifkan email baru.`,
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal mengganti email',
        description: toFriendlyIndonesianError(err),
      });
    } finally {
      setChangingEmail(false);
    }
  };

  const handleCancelPendingEmail = async () => {
    try {
      await apiFetch('/api/auth/pending-email', { method: 'DELETE' });
      await refreshData(true);
      pushToast({ type: 'info', title: 'Pengajuan penggantian email dibatalkan.' });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal membatalkan',
        description: toFriendlyIndonesianError(err),
      });
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser || !auth.currentUser.email) return;
    if (newPassword.length < 6) {
      pushToast({ type: 'error', title: 'Kata sandi baru minimal 6 karakter.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      pushToast({ type: 'error', title: 'Konfirmasi kata sandi tidak cocok.' });
      return;
    }
    setChangingPass(true);
    try {
      const cred = EmailAuthProvider.credential(auth.currentUser.email, oldPassword);
      await reauthenticateWithCredential(auth.currentUser, cred);
      await updatePassword(auth.currentUser, newPassword);
      setOldPassword('');
      setNewPassword('');
      setConfirmPassword('');
      pushToast({ type: 'success', title: 'Kata sandi berhasil diperbarui.' });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal mengubah kata sandi',
        description: toFriendlyIndonesianError(err),
      });
    } finally {
      setChangingPass(false);
    }
  };

  const handleProposeName = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = proposedName.trim();
    if (!trimmed) return;
    if (trimmed === profile.nama) {
      pushToast({ type: 'info', title: 'Nama usulan sama dengan nama saat ini.' });
      return;
    }
    setSubmittingName(true);
    try {
      markLocalMutation('usulan:*');
      await ajukanUsulanPerubahan({
        modul: 'users',
        record_id: profile.id,
        record_label: profile.nama,
        nilai_lama: { nama: profile.nama },
        nilai_usulan: { nama: trimmed },
        actor: profile,
      });
      await refreshData(true);
      setProposedName('');
      pushToast({
        type: 'success',
        title: 'Usulan perubahan nama dikirim',
        description: 'Menunggu persetujuan administrator.',
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal mengajukan perubahan nama',
        description: toFriendlyIndonesianError(err),
      });
    } finally {
      setSubmittingName(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* Info Akun, Ubah Email & Ubah Password */}
      <div className="space-y-6">
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2.5">
            <UserCheck className="w-5 h-5 text-sky-600" />
            <h3 className="text-base font-semibold">Informasi Profil</h3>
          </div>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <div>
              <dt className="text-xs text-slate-500">Nama Lengkap</dt>
              <dd className="font-medium mt-0.5">{profile.nama}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Email Login</dt>
              <dd className="font-mono text-xs mt-0.5 break-all">{profile.email}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Peran</dt>
              <dd className="font-medium mt-0.5">
                {profile.role === 'admin' ? 'Administrator' : 'Teknisi'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Telepon</dt>
              <dd className="font-mono text-xs mt-0.5">{profile.telepon || '-'}</dd>
            </div>
          </dl>
        </section>

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <HelpCircle className="w-5 h-5 text-sky-600" />
                <h3 className="text-base font-semibold">Petunjuk Aplikasi Interaktif</h3>
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                Menampilkan balon penjelasan saat kursor diarahkan ke tombol (komputer) atau saat
                tombol ditekan dan ditahan sebentar (HP). Status saat ini:{' '}
                <strong className="text-slate-700 dark:text-slate-200">
                  {hintsEnabled ? 'Aktif' : 'Nonaktif'}
                </strong>
                .
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                const next = !hintsEnabled;
                setHintsEnabled(next);
                pushToast({
                  type: 'info',
                  title: next ? 'Petunjuk aplikasi diaktifkan' : 'Petunjuk aplikasi dimatikan',
                });
              }}
              aria-pressed={hintsEnabled}
              className={`px-3.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                hintsEnabled
                  ? 'bg-sky-600 text-white hover:bg-sky-700'
                  : 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {hintsEnabled ? 'Nonaktifkan' : 'Aktifkan'}
            </button>
          </div>
        </section>

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Smartphone className="w-5 h-5 text-emerald-600" />
                <h3 className="text-base font-semibold">Pasang di Layar Utama HP (PWA)</h3>
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                Pasang Malahotspot di layar utama Android/iPhone agar tampil layar penuh seperti
                aplikasi dan cepat dibuka di lapangan.
              </p>
            </div>
            <PWAInstallButton showFallbackTrigger />
          </div>
        </section>

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <BellRing className="w-5 h-5 text-sky-600" />
                <h3 className="text-base font-semibold">Notifikasi Latar Belakang (Push)</h3>
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                Terima pemberitahuan gangguan, tugas baru, pesan langsung, pengumuman, dan usulan
                secara langsung di HP atau komputer meskipun aplikasi sedang ditutup. Status saat
                ini:{' '}
                <strong className="text-slate-700 dark:text-slate-200">
                  {pushStatus.isSubscribed
                    ? 'Aktif di perangkat ini'
                    : pushStatus.permission === 'denied'
                    ? 'Izin diblokir browser'
                    : 'Belum aktif'}
                </strong>
                .
              </p>
              {pushStatus.isIOS && !pushStatus.isStandalone && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300 leading-relaxed">
                  Pengguna iPhone/iPad (iOS 16.4+): pasang aplikasi ke Layar Utama melalui Safari →
                  Bagikan → Tambahkan ke Layar Utama terlebih dahulu agar push notification aktif.
                </p>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              {pushStatus.isSubscribed ? (
                <>
                  <button
                    type="button"
                    disabled={pushBusy}
                    onClick={() => void sendTestPushNotification()}
                    className="px-3 py-2 rounded-lg border border-sky-300 dark:border-sky-700 bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 text-xs font-medium hover:bg-sky-100 dark:hover:bg-sky-900/60 whitespace-nowrap disabled:opacity-50 transition-colors"
                  >
                    {pushBusy ? 'Mengirim...' : 'Kirim Tes Notif'}
                  </button>
                  <button
                    type="button"
                    disabled={pushBusy}
                    onClick={() => void disablePushNotifications()}
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap disabled:opacity-50 transition-colors"
                  >
                    Matikan
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={pushBusy}
                  onClick={() => void enablePushNotifications()}
                  className="px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium whitespace-nowrap disabled:opacity-50 transition-colors"
                >
                  {pushBusy ? 'Mengaktifkan...' : 'Aktifkan Notifikasi'}
                </button>
              )}
            </div>
          </div>
        </section>

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2.5">
            <Mail className="w-5 h-5 text-sky-600" />
            <h3 className="text-base font-semibold">Ubah Email Login</h3>
          </div>
          <p className="text-xs text-slate-500">
            Jika akun awal memakai email sementara/palsu, masukkan email aktif Anda di bawah ini.
            Tautan verifikasi hanya dikirim ke email baru yang aktif (tidak perlu membuka email
            lama).
          </p>
          {profile.pending_email && (
            <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200 flex items-start justify-between gap-2">
              <div>
                <p className="font-medium">Menunggu verifikasi email baru:</p>
                <p className="font-mono mt-0.5 break-all">{profile.pending_email}</p>
              </div>
              <button
                type="button"
                onClick={handleCancelPendingEmail}
                title="Batalkan penggantian email"
                className="p-1 rounded hover:bg-amber-200/50 dark:hover:bg-amber-900/60 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          <form onSubmit={handleChangeEmail} className="space-y-3">
            <div>
              <label className="block text-xs font-medium mb-1">Email Baru *</label>
              <input
                type="email"
                required
                placeholder="emailbaru@domain.com"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">
                Kata Sandi Saat Ini (Verifikasi) *
              </label>
              <input
                type="password"
                required
                placeholder="••••••••"
                value={emailPassword}
                onChange={(e) => setEmailPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <button
              type="submit"
              disabled={changingEmail}
              className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-sky-600 text-white text-sm font-medium disabled:opacity-50"
            >
              {changingEmail ? 'Mengirim Verifikasi...' : 'Kirim Verifikasi Email Baru'}
            </button>
          </form>
        </section>

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2.5">
            <KeyRound className="w-5 h-5 text-sky-600" />
            <h3 className="text-base font-semibold">Ubah Kata Sandi</h3>
          </div>
          <form onSubmit={handleChangePassword} className="space-y-3">
            <div>
              <label className="block text-xs font-medium mb-1">Kata Sandi Lama *</label>
              <input
                type="password"
                required
                value={oldPassword}
                onChange={(e) => setOldPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Kata Sandi Baru *</label>
              <input
                type="password"
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Konfirmasi Kata Sandi Baru *</label>
              <input
                type="password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <button
              type="submit"
              disabled={changingPass}
              className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-sky-600 text-white text-sm font-medium disabled:opacity-50"
            >
              {changingPass ? 'Memverifikasi...' : 'Simpan Kata Sandi Baru'}
            </button>
          </form>
        </section>
      </div>

      {/* Ajukan Perubahan Nama & Riwayat Usulan */}
      <div className="space-y-6">
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <h3 className="text-base font-semibold">Ajukan Perubahan Nama</h3>
          <p className="text-xs text-slate-500">
            Perubahan nama profil memerlukan persetujuan Admin. Anda tidak dapat mengubah role atau
            status aktif secara langsung.
          </p>
          <form onSubmit={handleProposeName} className="space-y-3">
            <div>
              <label className="block text-xs font-medium mb-1">Nama Baru yang Diusulkan</label>
              <input
                type="text"
                required
                disabled={hasWaitingProposal}
                placeholder={profile.nama}
                value={proposedName}
                onChange={(e) => setProposedName(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-50"
              />
            </div>
            <button
              type="submit"
              disabled={submittingName || hasWaitingProposal}
              className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-sky-600 text-white text-sm font-medium disabled:opacity-50"
            >
              {hasWaitingProposal
                ? 'Masih Ada Usulan Menunggu'
                : submittingName
                ? 'Mengajukan...'
                : 'Ajukan Perubahan Nama'}
            </button>
          </form>
        </section>

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <h3 className="text-base font-semibold">Riwayat Usulan Nama Saya</h3>
          {myNameProposals.length === 0 ? (
            <p className="text-xs text-slate-500">Belum pernah mengajukan perubahan nama.</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {myNameProposals.map((u) => (
                <div key={u.id} className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium">
                      {String(u.nilai_lama?.nama || '')} → {String(u.nilai_usulan?.nama || '')}
                    </p>
                    <p className="text-xs text-slate-500 font-mono">
                      {formatWitaReadable(u.created_at)}
                    </p>
                    {u.alasan_tolak && (
                      <p className="text-xs text-rose-600 mt-0.5">Alasan: {u.alasan_tolak}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusText
                      label={u.status}
                      tone={
                        u.status === 'Disetujui'
                          ? 'success'
                          : u.status === 'Ditolak'
                          ? 'danger'
                          : u.status === 'Ditarik'
                          ? 'neutral'
                          : 'warning'
                      }
                    />
                    {u.status === 'Menunggu' && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await tarikUsulan(u, profile);
                            await refreshData(true);
                            pushToast({ type: 'success', title: 'Usulan nama ditarik.' });
                          } catch (err) {
                            pushToast({
                              type: 'error',
                              title: 'Gagal menarik usulan',
                              description: toFriendlyIndonesianError(err),
                            });
                          }
                        }}
                        className="text-xs text-rose-600 hover:underline"
                      >
                        Tarik
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
