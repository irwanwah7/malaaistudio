/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { AppProvider, useApp } from './contexts/AppContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginView } from './components/LoginView';
import { AppShell } from './components/AppShell';
import { DashboardPage } from './components/pages/DashboardPage';
import { TugasSayaPage } from './components/pages/TugasSayaPage';
import { TugasLemburPage } from './components/pages/TugasLemburPage';
import { PelangganPage } from './components/pages/PelangganPage';
import { LayananGangguanPage } from './components/pages/LayananGangguanPage';
import { PerbaikanPage } from './components/pages/PerbaikanPage';
import { PemasanganPage } from './components/pages/PemasanganPage';
import {
  InventarisNonPerangkatPage,
  InventarisPerangkatPage,
} from './components/pages/InventarisPage';
import { MutasiInventarisPage } from './components/pages/MutasiInventarisPage';
import { AbsenHadirPage, QrAbsenPage } from './components/pages/AbsenPage';
import {
  PengaturanPage,
  PenggunaPage,
  RiwayatPage,
  UsulanPerubahanPage,
} from './components/pages/AdminControlPages';
import { RekapBulananPage } from './components/pages/RekapBulananPage';
import { PengumumanPage } from './components/communication/PengumumanPage';
import { PesanPage } from './components/communication/PesanPage';
import { ProfilSayaPage } from './components/communication/ProfilSayaPage';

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
      default:
        return <DashboardPage />;
    }
  };

  return <AppShell>{renderPage()}</AppShell>;
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppProvider>
        <MainRouter />
      </AppProvider>
    </ErrorBoundary>
  );
}
