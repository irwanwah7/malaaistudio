// @vitest-environment jsdom
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppContextValue } from '../src/contexts/AppContext';
import type {
  InventarisNonPerangkat,
  LayananGangguan,
  Pelanggan,
  TugasLembur,
  UserProfile,
} from '../src/types/malahotspot';

const mockAppState = vi.hoisted(() => ({
  value: null as unknown as AppContextValue,
}));

vi.mock('../src/contexts/AppContext', () => ({
  useApp: () => mockAppState.value,
  AppProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { LoginView } from '../src/components/LoginView';
import { AppShell } from '../src/components/AppShell';
import { DashboardPage } from '../src/components/pages/DashboardPage';
import { PelangganPage } from '../src/components/pages/PelangganPage';
import { LayananGangguanPage } from '../src/components/pages/LayananGangguanPage';
import { InventarisNonPerangkatPage } from '../src/components/pages/InventarisPage';
import { TugasLemburPage } from '../src/components/pages/TugasLemburPage';

function makeAppContext(overrides: Partial<AppContextValue> = {}): AppContextValue {
  const adminProfile: UserProfile = {
    id: 'admin-1',
    nama: 'Admin Utama',
    email: 'admin@malahotspot.test',
    role: 'admin',
    aktif: true,
    created_at: new Date(),
  };

  return {
    firebaseUser: null,
    profile: adminProfile,
    authLoading: false,
    authError: null,
    needsBootstrapAdmin: false,
    bootstrapAdminProfile: vi.fn(async () => {}),
    loginWithIdentifier: vi.fn(async () => {}),
    logout: vi.fn(async () => {}),
    clearAuthError: vi.fn(),
    theme: 'light',
    toggleTheme: vi.fn(),
    hintsEnabled: false,
    setHintsEnabled: vi.fn(),
    toggleHints: vi.fn(),
    activePage: 'dashboard',
    setActivePage: vi.fn(),
    navContextId: null,
    setNavContextId: vi.fn(),
    usersPublic: [
      { id: 'admin-1', nama: 'Admin Utama', role: 'admin', aktif: true },
      { id: 'tek-1', nama: 'Teknisi Budi', role: 'teknisi', aktif: true },
    ],
    pelanggan: [],
    odp: [],
    gangguan: [],
    absen: [],
    perbaikan: [],
    perangkat: [],
    nonPerangkat: [],
    pemasangan: [],
    mutasi: [],
    pengumuman: [],
    pesan: [],
    usulan: [],
    lembur: [],
    settings: {
      interval_qr: 30,
      jam_tutup_absen: '23:59',
      jam_batas_siang: '12:00',
      interval_sinkron_sheets: 15,
      app_nama: 'Malahotspot',
      app_logo_url: '',
      sheets_last_sync: null,
      riwayat_auto_cleanup_enabled: false,
      riwayat_retention_days: 90,
      riwayat_cleanup_interval_hours: 24,
      riwayat_last_cleanup: null,
    },
    dataLoading: false,
    refreshData: vi.fn(async () => {}),
    upsertPesanMessage: vi.fn(),
    replacePesanMessage: vi.fn(),
    removePesanMessage: vi.fn(),
    markPesanReadLocal: vi.fn(),
    syncPesanOnly: vi.fn(async () => {}),
    upsertPelangganLocal: vi.fn(),
    upsertPerangkatLocal: vi.fn(),
    notifications: [],
    unreadNotifCount: 0,
    unreadMessageCount: 0,
    pendingProposalCount: 0,
    markAllNotifRead: vi.fn(),
    openNotification: vi.fn(),
    toasts: [],
    pushToast: vi.fn(),
    dismissToast: vi.fn(),
    markLocalMutation: vi.fn(),
    setActiveChatPeerId: vi.fn(),
    requestBrowserNotificationPermission: vi.fn(async () => {}),
    pushStatus: {
      supported: false,
      permission: 'unsupported',
      isSubscribed: false,
      isIOS: false,
      isStandalone: false,
    },
    pushBusy: false,
    enablePushNotifications: vi.fn(async () => {}),
    disablePushNotifications: vi.fn(async () => {}),
    sendTestPushNotification: vi.fn(async () => {}),
    ...overrides,
  };
}

describe('Malahotspot UI Integration Tests', () => {
  beforeAll(() => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    Object.defineProperty(window, 'isSecureContext', {
      writable: true,
      value: true,
    });

    Object.defineProperty(navigator, 'clipboard', {
      writable: true,
      value: {
        writeText: vi.fn(async () => {}),
      },
    });
  });

  beforeEach(() => {
    mockAppState.value = makeAppContext();
  });

  describe('1. Halaman LoginView', () => {
    it('menampilkan form login dengan benar dan memanggil loginWithIdentifier saat submit valid', async () => {
      const loginMock = vi.fn(async () => {});
      mockAppState.value = makeAppContext({
        profile: null,
        loginWithIdentifier: loginMock,
      });

      render(<LoginView />);
      expect(screen.getByText('Malahotspot')).toBeInTheDocument();

      const idInput = screen.getByPlaceholderText('Nama lengkap atau email@domain.com');
      const pwInput = screen.getByPlaceholderText('••••••••');
      fireEvent.change(idInput, { target: { value: 'admin@malahotspot.test' } });
      fireEvent.change(pwInput, { target: { value: 'rahasia123' } });
      fireEvent.submit(idInput.closest('form')!);

      await waitFor(() => {
        expect(loginMock).toHaveBeenCalledWith('admin@malahotspot.test', 'rahasia123');
      });
    });

    it('menampilkan pesan error autentikasi ketika akun nonaktif atau password ditolak', () => {
      mockAppState.value = makeAppContext({
        profile: null,
        authError: 'Akun Anda berstatus nonaktif. Hubungi admin untuk mengaktifkan kembali.',
      });

      render(<LoginView />);
      expect(screen.getByText(/berstatus nonaktif/i)).toBeInTheDocument();
    });
  });

  describe('2 & 8. Dashboard, Statistik & Kontrol Akses Sidebar (RBAC UI)', () => {
    it('menampilkan KPI sesuai database dan memperbarui statistik ketika data berubah', () => {
      const customers: Pelanggan[] = [
        { id: 'c1', nama: 'Samsul', nowa: '08111', diarsipkan: false, created_at: new Date() },
        { id: 'c2', nama: 'Budi', nowa: '08222', diarsipkan: false, created_at: new Date() },
        { id: 'c3', nama: 'Arsip', nowa: '08333', diarsipkan: true, created_at: new Date() },
      ];
      const issues: LayananGangguan[] = [
        {
          id: 'g1',
          pelanggan_id: 'c1',
          pelanggan_nama: 'Samsul',
          keluhan: 'LOS merah',
          status: 'Baru',
          diarsipkan: false,
          created_at: new Date(),
        },
      ];

      mockAppState.value = makeAppContext({ pelanggan: customers, gangguan: issues });
      const { rerender } = render(<DashboardPage />);

      expect(screen.getByText('Pelanggan Aktif')).toBeInTheDocument();
      const pelBtn = screen.getByText('Pelanggan Aktif').closest('button')!;
      expect(pelBtn).toHaveTextContent('2');
      expect(screen.getByText('Gangguan Terbuka').closest('button')!).toHaveTextContent('1');

      // Simulasi data bertambah
      mockAppState.value = makeAppContext({
        pelanggan: [
          ...customers,
          { id: 'c4', nama: 'Citra', nowa: '08444', diarsipkan: false, created_at: new Date() },
        ],
        gangguan: issues,
      });
      rerender(<DashboardPage />);
      expect(screen.getByText('Pelanggan Aktif').closest('button')!).toHaveTextContent('3');
    });

    it('menyembunyikan menu khusus admin dari teknisi dan mengizinkan navigasi sidebar', () => {
      const setActivePage = vi.fn();
      mockAppState.value = makeAppContext({
        profile: {
          id: 'tek-1',
          nama: 'Teknisi Budi',
          email: 'budi@malahotspot.test',
          role: 'teknisi',
          aktif: true,
          created_at: new Date(),
        },
        setActivePage,
      });

      render(
        <AppShell>
          <div>Konten Halaman</div>
        </AppShell>
      );

      expect(screen.queryByText('Kelola Pengguna')).not.toBeInTheDocument();
      expect(screen.queryByText('Riwayat Audit')).not.toBeInTheDocument();
      expect(screen.queryByText('Pengaturan')).not.toBeInTheDocument();
      expect(screen.queryByText('Rekap Bulanan')).not.toBeInTheDocument();

      fireEvent.click(screen.getAllByRole('button', { name: 'Pelanggan' })[0]);
      expect(setActivePage).toHaveBeenCalledWith('pelanggan');
    });
  });

  describe('4, 5, 6, 7. Halaman Pelanggan, Gangguan (Salin), Inventaris (Stok Min) & Tugas Lembur', () => {
    it('pencarian pelanggan memfilter daftar pelanggan dengan benar', () => {
      mockAppState.value = makeAppContext({
        pelanggan: [
          { id: 'c1', nama: 'Samsul Bahri', nowa: '08111', diarsipkan: false, created_at: new Date() },
          { id: 'c2', nama: 'Dewi Lestari', nowa: '08222', diarsipkan: false, created_at: new Date() },
        ],
      });

      render(<PelangganPage />);
      expect(screen.getByText('Samsul Bahri')).toBeInTheDocument();
      expect(screen.getByText('Dewi Lestari')).toBeInTheDocument();

      fireEvent.change(screen.getByPlaceholderText(/Cari nama, No\/WA/i), {
        target: { value: 'Samsul' },
      });
      expect(screen.getByText('Samsul Bahri')).toBeInTheDocument();
      expect(screen.queryByText('Dewi Lestari')).not.toBeInTheDocument();
    });

    it('halaman layanan gangguan menyalin keluhan sesuai format ke bawah dengan titik dua sejajar', async () => {
      mockAppState.value = makeAppContext({
        pelanggan: [
          {
            id: 'c1',
            nama: 'samsul',
            nowa: '0812345',
            keterangan_lokasi: 'dasan agung',
            diarsipkan: false,
            created_at: new Date(),
          },
        ],
        gangguan: [
          {
            id: 'g1',
            pelanggan_id: 'c1',
            pelanggan_nama: 'samsul',
            keluhan: 'nama : samsul\nalamat : dasan agung\nnomer : 0812345\nkeluhan : los',
            status: 'Baru',
            diarsipkan: false,
            created_at: new Date(),
          },
        ],
      });

      render(<LayananGangguanPage />);
      const salinBtn = screen.getByRole('button', { name: /Salin/i });
      fireEvent.click(salinBtn);

      await waitFor(() => {
        expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
          'nama    : samsul\nalamat  : dasan agung\nnomer   : 0812345\nkeluhan : los'
        );
      });
    });

    it('inventaris non-perangkat menampilkan peringatan Stok Menipis ketika stok <= stok_minimum', () => {
      const items: InventarisNonPerangkat[] = [
        {
          id: 'b1',
          nama_barang: 'Kabel Dropcore',
          nama_normalized: 'kabel dropcore',
          satuan: 'meter',
          stok: 20,
          stok_minimum: 50,
          diarsipkan: false,
          created_at: new Date(),
        },
        {
          id: 'b2',
          nama_barang: 'Konektor SC',
          nama_normalized: 'konektor sc',
          satuan: 'pcs',
          stok: 80,
          stok_minimum: 20,
          diarsipkan: false,
          created_at: new Date(),
        },
      ];
      mockAppState.value = makeAppContext({ nonPerangkat: items });

      render(<InventarisNonPerangkatPage />);
      expect(screen.getByText('Stok Menipis')).toBeInTheDocument();
      expect(screen.getByText('Aman')).toBeInTheDocument();
    });

    it('halaman tugas lembur menampilkan lembur otomatis dan tombol persetujuan hanya untuk Admin', () => {
      const lemburList: TugasLembur[] = [
        {
          id: 'auto_lembur_tek-1_gangguan_g1',
          teknisi_id: 'tek-1',
          teknisi_nama: 'Teknisi Budi',
          tanggal: '2026-12-18',
          jam_mulai: '17:30',
          jam_selesai: '18:15',
          durasi_jam: 0.75,
          keterangan: 'Otomatis: Selesai Gangguan (Samsul)',
          status: 'Menunggu',
          diarsipkan: false,
          created_at: new Date(),
        },
      ];

      mockAppState.value = makeAppContext({ lembur: lemburList });
      const { rerender } = render(<TugasLemburPage />);
      expect(screen.getByText('Otomatis: Selesai Gangguan (Samsul)')).toBeInTheDocument();
      expect(screen.getByTitle('Setujui lembur')).toBeInTheDocument();

      mockAppState.value = makeAppContext({
        profile: {
          id: 'tek-1',
          nama: 'Teknisi Budi',
          email: 'budi@malahotspot.test',
          role: 'teknisi',
          aktif: true,
          created_at: new Date(),
        },
        lembur: lemburList,
      });
      rerender(<TugasLemburPage />);
      expect(screen.queryByTitle('Setujui lembur')).not.toBeInTheDocument();
    });
  });
});
