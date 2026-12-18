import React, { useState } from 'react';
import { Lock, User, Router, ShieldCheck, AlertCircle, LogOut } from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { toFriendlyIndonesianError } from '../services/firebaseClient';

export function LoginView() {
  const {
    loginWithIdentifier,
    authError,
    clearAuthError,
    needsBootstrapAdmin,
    bootstrapAdminProfile,
    firebaseUser,
    logout,
    settings,
  } = useApp();

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [adminNama, setAdminNama] = useState('Administrator Malahotspot');
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();
    if (!identifier.trim() || !password) {
      setLocalError('Masukkan nama atau email dan kata sandi Anda.');
      return;
    }
    setSubmitting(true);
    try {
      await loginWithIdentifier(identifier, password);
    } catch (err) {
      setLocalError(toFriendlyIndonesianError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleBootstrapAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setSubmitting(true);
    try {
      await bootstrapAdminProfile(adminNama);
    } catch (err) {
      setLocalError(toFriendlyIndonesianError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const displayedError = localError || authError;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col justify-center items-center p-4 sm:p-6">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8 space-y-6">
        <div className="flex items-center gap-3">
          {settings.app_logo_url ? (
            <img
              src={settings.app_logo_url}
              alt="Logo Malahotspot"
              referrerPolicy="no-referrer"
              className="w-10 h-10 rounded-lg object-cover border border-slate-200 dark:border-slate-700"
            />
          ) : (
            <div className="w-10 h-10 rounded-lg bg-slate-900 dark:bg-sky-600 text-white flex items-center justify-center shrink-0">
              <Router className="w-5 h-5" />
            </div>
          )}
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              {settings.app_nama || 'Malahotspot'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Sistem Operasional RT/RW Net · WITA (UTC+8)
            </p>
          </div>
        </div>

        {displayedError && (
          <div className="flex items-start gap-2.5 p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-sm">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{displayedError}</span>
          </div>
        )}

        {needsBootstrapAdmin && firebaseUser ? (
          <form onSubmit={handleBootstrapAdmin} className="space-y-4">
            <div className="p-3 rounded-lg bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-sm text-sky-900 dark:text-sky-200 space-y-1">
              <div className="flex items-center gap-2 font-semibold">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>Inisialisasi Profil Admin Pertama</span>
              </div>
              <p className="text-xs opacity-90">
                Akun Auth <span className="font-mono">{firebaseUser.email || firebaseUser.uid}</span>{' '}
                berhasil masuk sebagai admin awal tetapi belum memiliki profil di sistem. Lengkapi
                nama admin untuk mulai menggunakan aplikasi.
              </p>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Nama Lengkap Admin
              </label>
              <input
                type="text"
                required
                value={adminNama}
                onChange={(e) => setAdminNama(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>
            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 py-2.5 px-4 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                {submitting ? 'Menyimpan...' : 'Aktifkan Profil Admin'}
              </button>
              <button
                type="button"
                onClick={logout}
                className="py-2.5 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm inline-flex items-center gap-1.5"
              >
                <LogOut className="w-4 h-4" />
                Keluar
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Nama atau Email Akun
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  autoComplete="username"
                  placeholder="Nama lengkap atau email@domain.com"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  className="w-full pl-10 pr-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Kata Sandi
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-10 pr-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-700 text-white text-sm font-semibold transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              {submitting ? 'Memeriksa Akun...' : 'Masuk ke Malahotspot'}
            </button>

            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed pt-2 border-t border-slate-100 dark:border-slate-800">
              Tidak ada pendaftaran mandiri. Akun teknisi & admin dibuat oleh administrator melalui
              panel pengguna.
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
