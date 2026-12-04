import React, { useState } from 'react';
import { EmailAuthProvider, reauthenticateWithCredential, updatePassword } from 'firebase/auth';
import { KeyRound, UserCheck } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { auth, toFriendlyIndonesianError } from '../../services/firebaseClient';
import { ajukanUsulanPerubahan, tarikUsulan } from '../../services/usulanService';
import { formatWitaReadable } from '../../utils/wita';
import { StatusText } from '../ui/DataTableControls';

export function ProfilSayaPage() {
  const { profile, usulan, pushToast, markLocalMutation, refreshData } = useApp();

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
      {/* Info Akun & Ubah Password */}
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
              <dd className="font-mono text-xs mt-0.5">{profile.email}</dd>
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
