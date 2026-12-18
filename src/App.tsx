/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense, lazy, useEffect, useState } from 'react';
import { AppProvider, useApp } from './contexts/AppContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginView } from './components/LoginView';
import { AppShell } from './components/AppShell';
import { DashboardPage } from './components/pages/DashboardPage';

const TugasSayaPage = lazy(() =>
  import('./components/pages/TugasSayaPage').then((m) => ({ default: m.TugasSayaPage }))
);
const TugasLemburPage = lazy(() =>
  import('./components/pages/TugasLemburPage').then((m) => ({ default: m.TugasLemburPage }))
);
const PelangganPage = lazy(() =>
  import('./components/pages/PelangganPage').then((m) => ({ default: m.PelangganPage }))
);
const OdpPage = lazy(() =>
  import('./components/pages/OdpPage').then((m) => ({ default: m.OdpPage }))
);
const PetaPelangganPage = lazy(() =>
  import('./components/pages/PetaPelangganPage').then((m) => ({ default: m.PetaPelangganPage }))
);
const LayananGangguanPage = lazy(() =>
  import('./components/pages/LayananGangguanPage').then((m) => ({ default: m.LayananGangguanPage }))
);
const PerbaikanPage = lazy(() =>
  import('./components/pages/PerbaikanPage').then((m) => ({ default: m.PerbaikanPage }))
);
const PemasanganPage = lazy(() =>
  import('./components/pages/PemasanganPage').then((m) => ({ default: m.PemasanganPage }))
);
const InventarisPerangkatPage = lazy(() =>
  import('./components/pages/InventarisPage').then((m) => ({ default: m.InventarisPerangkatPage }))
);
const InventarisNonPerangkatPage = lazy(() =>
  import('./components/pages/InventarisPage').then((m) => ({
    default: m.InventarisNonPerangkatPage,
  }))
);
const MutasiInventarisPage = lazy(() =>
  import('./components/pages/MutasiInventarisPage').then((m) => ({
    default: m.MutasiInventarisPage,
  }))
);
const AbsenHadirPage = lazy(() =>
  import('./components/pages/AbsenPage').then((m) => ({ default: m.AbsenHadirPage }))
);
const QrAbsenPage = lazy(() =>
  import('./components/pages/AbsenPage').then((m) => ({ default: m.QrAbsenPage }))
);
const PengaturanPage = lazy(() =>
  import('./components/pages/AdminControlPages').then((m) => ({ default: m.PengaturanPage }))
);
const PenggunaPage = lazy(() =>
  import('./components/pages/AdminControlPages').then((m) => ({ default: m.PenggunaPage }))
);
const RiwayatPage = lazy(() =>
  import('./components/pages/AdminControlPages').then((m) => ({ default: m.RiwayatPage }))
);
const UsulanPerubahanPage = lazy(() =>
  import('./components/pages/AdminControlPages').then((m) => ({ default: m.UsulanPerubahanPage }))
);
const RekapBulananPage = lazy(() =>
  import('./components/pages/RekapBulananPage').then((m) => ({ default: m.RekapBulananPage }))
);
const PengumumanPage = lazy(() =>
  import('./components/communication/PengumumanPage').then((m) => ({ default: m.PengumumanPage }))
);
const PesanPage = lazy(() =>
  import('./components/communication/PesanPage').then((m) => ({ default: m.PesanPage }))
);
const ProfilSayaPage = lazy(() =>
  import('./components/communication/ProfilSayaPage').then((m) => ({ default: m.ProfilSayaPage }))
);
const LaporkanDeveloperPage = lazy(() =>
  import('./components/communication/LaporkanDeveloperPage').then((m) => ({
    default: m.LaporkanDeveloperPage,
  }))
);

function PageLoadingFallback() {
  return (
    <div className="flex items-center justify-center py-16">
      <div className="w-6 h-6 border-2 border-slate-300 dark:border-slate-700 border-t-slate-900 dark:border-t-sky-500 rounded-full animate-spin" />
    </div>
  );
}

function MainRouter() {
  const { profile, authLoading, activePage } = useApp();

  if (authLoading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <div className="w-8 h-8 border-2 border-slate-300 dark:border-slate-700 border-t-slate-900 dark:border-t-sky-500 rounded-full animate-spin mx-auto" />
          <p className="text-sm text-slate-600 dark:text-slate-400">Memuat sesi Malahotspot...</p>
        </div>
      </div>
    );
  }

  if (!profile) {
    return <LoginView />;
  }

  const renderPage = () => {
    switch (activePage) {
      case 'dashboard':
        return <DashboardPage />;
      case 'rekap_bulanan':
        return <RekapBulananPage />;
      case 'tugas_saya':
        return <TugasSayaPage />;
      case 'tugas_lembur':
        return <TugasLemburPage />;
      case 'qr_absen':
        return <QrAbsenPage />;
      case 'pengumuman':
        return <PengumumanPage />;
      case 'pesan':
        return <PesanPage />;
      case 'profil_saya':
        return <ProfilSayaPage />;
      case 'pelanggan':
        return <PelangganPage />;
      case 'odp':
        return <OdpPage />;
      case 'peta_pelanggan':
        return <PetaPelangganPage />;
      case 'layanan_gangguan':
        return <LayananGangguanPage />;
      case 'absen_hadir':
        return <AbsenHadirPage />;
      case 'perbaikan':
        return <PerbaikanPage />;
      case 'inventaris_perangkat':
        return <InventarisPerangkatPage />;
      case 'inventaris_non_perangkat':
        return <InventarisNonPerangkatPage />;
      case 'pemasangan':
        return <PemasanganPage />;
      case 'mutasi_inventaris':
        return <MutasiInventarisPage />;
      case 'usulan_perubahan':
        return <UsulanPerubahanPage />;
      case 'riwayat':
        return <RiwayatPage />;
      case 'pengaturan':
        return <PengaturanPage />;
      case 'pengguna':
        return <PenggunaPage />;
      case 'laporkan_developer':
        return <LaporkanDeveloperPage />;
      default:
        return <DashboardPage />;
    }
  };

  return (
    <AppShell>
      <Suspense fallback={<PageLoadingFallback />}>{renderPage()}</Suspense>
    </AppShell>
  );
}

export default function App() {
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  useEffect(() => {
    const handleQuotaExceeded = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuotaExceeded);
  }, []);

  return (
    <ErrorBoundary>
      {mapsQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm flex items-center justify-center gap-3">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
          <button
            type="button"
            onClick={() => setMapsQuotaExceeded(false)}
            className="text-xs font-medium underline shrink-0"
          >
            Tutup
          </button>
        </div>
      )}
      <AppProvider>
        <MainRouter />
      </AppProvider>
    </ErrorBoundary>
  );
}
