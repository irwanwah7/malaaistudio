import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  Bell,
  Box,
  Cable,
  CalendarCheck,
  CheckSquare,
  ClipboardList,
  Clock,
  FileBarChart2,
  Flag,
  GitPullRequest,
  HelpCircle,
  History,
  LayoutDashboard,
  LogOut,
  MapPin,
  Megaphone,
  Menu,
  MessageSquare,
  Moon,
  QrCode,
  Router,
  Settings,
  Sun,
  UserCircle,
  Users,
  UserCog,
  Wrench,
  X,
} from 'lucide-react';
import { useApp } from '../contexts/AppContext';
import { AppHintOverlay } from './AppHintOverlay';
import { OfflineIndicator, PWAInstallButton } from './PWAControls';
import type { PageId } from '../types/malahotspot';

interface NavItem {
  id: PageId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  hint: string;
  adminOnly?: boolean;
  badge?: number;
}

const PAGE_TITLES: Record<PageId, string> = {
  dashboard: 'Dashboard Operasional',
  rekap_bulanan: 'Rekap Bulanan',
  tugas_saya: 'Tugas Saya',
  tugas_lembur: 'Tugas Lembur',
  qr_absen: 'QR Absen Teknisi',
  pengumuman: 'Pengumuman Internal',
  pesan: 'Pesan Langsung',
  profil_saya: 'Profil Saya',
  pelanggan: 'Data Pelanggan',
  odp: 'ODP / Tiang Distribusi',
  peta_pelanggan: 'Peta Pelanggan & Tugas',
  layanan_gangguan: 'Layanan Gangguan',
  absen_hadir: 'Absen Hadir',
  perbaikan: 'Perbaikan Lapangan',
  inventaris_perangkat: 'Inventaris Perangkat',
  inventaris_non_perangkat: 'Inventaris Non-Perangkat',
  pemasangan: 'Pemasangan Baru',
  mutasi_inventaris: 'Mutasi Inventaris',
  usulan_perubahan: 'Usulan Perubahan',
  riwayat: 'Riwayat Audit',
  pengaturan: 'Pengaturan Sistem',
  pengguna: 'Kelola Pengguna',
  laporkan_developer: 'Laporkan & Saran ke Developer',
};

export function AppShell({ children }: { children: React.ReactNode }) {
  const {
    profile,
    logout,
    theme,
    toggleTheme,
    hintsEnabled,
    toggleHints,
    pushToast,
    activePage,
    setActivePage,
    settings,
    notifications,
    unreadNotifCount,
    unreadMessageCount,
    pendingProposalCount,
    markAllNotifRead,
    openNotification,
    pushStatus,
    pushBusy,
    enablePushNotifications,
    sendTestPushNotification,
    toasts,
    dismissToast,
  } = useApp();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const notifContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!notifOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (notifContainerRef.current && !notifContainerRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNotifOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [notifOpen]);

  if (!profile) return null;
  const isAdmin = profile.role === 'admin';

  const navSections: Array<{ title: string; items: NavItem[] }> = [
    {
      title: 'Utama',
      items: [
        {
          id: 'dashboard',
          label: 'Dashboard',
          icon: LayoutDashboard,
          hint: 'Ringkasan status operasional hari ini, jumlah gangguan terbuka, perbaikan, dan absen.',
        },
        {
          id: 'tugas_saya',
          label: isAdmin ? 'Tugas Teknisi' : 'Tugas Saya',
          icon: CheckSquare,
          hint: isAdmin
            ? 'Pantau beban dan daftar tugas gangguan, perbaikan, dan pemasangan per teknisi.'
            : 'Lihat semua tugas gangguan, perbaikan, dan pemasangan yang ditugaskan kepada Anda.',
        },
        {
          id: 'tugas_lembur',
          label: 'Tugas Lembur',
          icon: Clock,
          hint: 'Catat atau kelola jadwal dan hitungan jam tugas lembur tim teknisi.',
        },
        {
          id: 'rekap_bulanan',
          label: 'Rekap Bulanan',
          icon: FileBarChart2,
          hint: 'Lihat laporan bulanan kehadiran, lembur, gangguan, dan pemasangan serta cetak rekap.',
          adminOnly: true,
        },
        {
          id: 'qr_absen',
          label: 'QR Absen',
          icon: QrCode,
          hint: isAdmin
            ? 'Tampilkan QR Code absen dinamis agar teknisi dapat memindai kehadiran sesi Pagi/Siang.'
            : 'Pindai QR Code dari Admin untuk mencatat absen kehadiran kerja secara cepat.',
        },
      ],
    },
    {
      title: 'Operasional',
      items: [
        {
          id: 'pelanggan',
          label: 'Pelanggan',
          icon: Users,
          hint: 'Database pelanggan RT/RW Net: nama, WA, SN perangkat, VLAN, lokasi Maps, dan foto rumah.',
        },
        {
          id: 'odp',
          label: 'ODP / Tiang',
          icon: Cable,
          hint: 'Kelola daftar ODP / Tiang distribusi, kapasitas port splitter, dan pelanggan yang terhubung.',
        },
        {
          id: 'peta_pelanggan',
          label: 'Peta Pelanggan',
          icon: MapPin,
          hint: 'Peta sebaran lokasi pelanggan beserta penanda gangguan dan pemasangan aktif.',
        },
        {
          id: 'layanan_gangguan',
          label: 'Layanan Gangguan',
          icon: Activity,
          hint: 'Catat tiket gangguan pelanggan, tugaskan teknisi utama/pendamping, dan pantau penyelesaian.',
        },
        {
          id: 'perbaikan',
          label: 'Perbaikan',
          icon: Wrench,
          hint: 'Dokumentasi perbaikan lapangan lengkap dengan foto sebelum & sesudah pengerjaan.',
        },
        {
          id: 'pemasangan',
          label: 'Pemasangan',
          icon: ClipboardList,
          hint: 'Jadwal dan progres pemasangan pelanggan baru beserta teknisi yang bertugas.',
        },
        {
          id: 'absen_hadir',
          label: 'Absen Hadir',
          icon: CalendarCheck,
          hint: 'Daftar catatan kehadiran staf harian (sesi Pagi dan Siang zona waktu WITA).',
        },
      ],
    },
    {
      title: 'Inventaris',
      items: [
        {
          id: 'inventaris_perangkat',
          label: 'Perangkat (Aset)',
          icon: Router,
          hint: 'Data aset perangkat bernomor seri (ONT, router, ODP/switch) beserta foto dan pemegangnya.',
        },
        {
          id: 'inventaris_non_perangkat',
          label: 'Non-Perangkat',
          icon: Box,
          hint: 'Stok bahan habis pakai seperti kabel dropcore, konektor, klem, dan batas stok minimum.',
        },
        {
          id: 'mutasi_inventaris',
          label: 'Mutasi Inventaris',
          icon: ArrowLeftRight,
          hint: 'Catatan barang masuk, keluar, pemasangan, atau pengembalian perangkat dan bahan.',
        },
      ],
    },
    {
      title: 'Komunikasi & Kontrol',
      items: [
        {
          id: 'pengumuman',
          label: 'Pengumuman',
          icon: Megaphone,
          hint: 'Papan informasi dan pengumuman resmi internal untuk seluruh teknisi dan admin.',
        },
        {
          id: 'pesan',
          label: 'Pesan Langsung',
          icon: MessageSquare,
          hint: 'Chat langsung antar rekan kerja (gaya WhatsApp) lengkap dengan kirim foto lapangan.',
          badge: unreadMessageCount,
        },
        {
          id: 'usulan_perubahan',
          label: 'Usulan Perubahan',
          icon: GitPullRequest,
          hint: 'Tinjau atau ajukan usulan koreksi data dan pengarsipan sebelum diterapkan permanen.',
          badge: isAdmin ? pendingProposalCount : undefined,
        },
        {
          id: 'riwayat',
          label: 'Riwayat Audit',
          icon: History,
          hint: 'Log jejak perubahan seluruh aktivitas tambah, ubah, arsip, dan persetujuan.',
          adminOnly: true,
        },
        {
          id: 'pengguna',
          label: 'Kelola Pengguna',
          icon: UserCog,
          hint: 'Tambah akun teknisi/admin baru, ubah peran, atau nonaktifkan akses akun staf.',
          adminOnly: true,
        },
        {
          id: 'pengaturan',
          label: 'Pengaturan',
          icon: Settings,
          hint: 'Monitoring kuota free tier, identitas app, QR secret, Google Sheets, dan foto Google Drive.',
          adminOnly: true,
        },
        {
          id: 'profil_saya',
          label: 'Profil Saya',
          icon: UserCircle,
          hint: 'Ubah email login, kata sandi, notifikasi latar belakang, dan petunjuk aplikasi.',
        },
      ],
    },
    {
      title: 'Bantuan & Masukan',
      items: [
        {
          id: 'laporkan_developer',
          label: 'Laporkan / Saran',
          icon: Flag,
          hint: 'Kirim laporan bug, kendala, atau saran fitur baru langsung ke developer.',
        },
      ],
    },
  ];

  const handleSelectPage = (id: PageId) => {
    setActivePage(id);
    setMobileMenuOpen(false);
  };

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full">
      <div className="h-14 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          {settings.app_logo_url ? (
            <img
              src={settings.app_logo_url}
              alt="Logo"
              referrerPolicy="no-referrer"
              className="w-7 h-7 rounded-md object-cover border border-slate-200 dark:border-slate-700 shrink-0"
            />
          ) : (
            <div className="w-7 h-7 rounded-md bg-slate-900 dark:bg-sky-600 text-white flex items-center justify-center shrink-0">
              <Router className="w-4 h-4" />
            </div>
          )}
          <span className="font-bold text-base tracking-tight text-slate-900 dark:text-slate-100 truncate">
            {settings.app_nama || 'Malahotspot'}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          aria-label="Tutup menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {navSections.map((sec) => {
          const visibleItems = sec.items.filter((i) => !i.adminOnly || isAdmin);
          if (visibleItems.length === 0) return null;
          return (
            <div key={sec.title} className="space-y-1">
              <p className="px-2.5 text-xs font-medium text-slate-400 dark:text-slate-500">
                {sec.title}
              </p>
              {visibleItems.map((item) => {
                const Icon = item.icon;
                const active = activePage === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-hint={item.hint}
                    onClick={() => handleSelectPage(item.id)}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-sm font-medium transition-colors ${
                      active
                        ? 'bg-slate-900 text-white dark:bg-sky-600 dark:text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.badge !== undefined && item.badge > 0 && (
                      <span
                        className={`text-xs font-mono tabular-nums px-1.5 py-0.5 rounded ${
                          active
                            ? 'bg-white/20 text-white'
                            : 'bg-sky-100 text-sky-700 dark:bg-sky-900/60 dark:text-sky-300'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          );
        })}
      </nav>

      <div className="p-3 border-t border-slate-200 dark:border-slate-800 shrink-0">
        <div className="flex items-center justify-between gap-2 px-2 py-1.5">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {profile.nama}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {isAdmin ? 'Administrator' : 'Teknisi Lapangan'}
            </p>
          </div>
          <button
            type="button"
            onClick={logout}
            data-hint="Keluar dari akun Malahotspot Anda di perangkat ini."
            aria-label="Keluar dari akun"
            className="p-2 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 sticky top-0 h-screen no-print">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden no-print">
          <div
            className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="fixed inset-y-0 left-0 w-72 max-w-[85vw] bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 z-10">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 sticky top-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 px-4 lg:px-6 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-1 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Buka navigasi"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h2 className="text-base sm:text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100 truncate">
              {activePage === 'tugas_saya' && isAdmin ? 'Tugas Teknisi' : PAGE_TITLES[activePage]}
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton compact />

            <button
              type="button"
              onClick={() => {
                const next = !hintsEnabled;
                toggleHints();
                pushToast({
                  type: 'info',
                  title: next ? 'Petunjuk aplikasi diaktifkan' : 'Petunjuk aplikasi dimatikan',
                  description: next
                    ? 'Arahkan kursor (desktop) atau tekan & tahan tombol (HP) untuk melihat fungsi tombol.'
                    : 'Anda dapat mengaktifkannya kembali kapan saja lewat ikon (?) ini atau di Profil Saya.',
                });
              }}
              data-hint={
                hintsEnabled
                  ? 'Petunjuk aplikasi sedang AKTIF. Ketuk untuk mematikan balon petunjuk tombol.'
                  : 'Petunjuk aplikasi sedang MATI. Ketuk untuk mengaktifkan balon petunjuk tombol.'
              }
              aria-label={hintsEnabled ? 'Matikan petunjuk aplikasi' : 'Aktifkan petunjuk aplikasi'}
              aria-pressed={hintsEnabled}
              className={`px-2.5 py-2 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                hintsEnabled
                  ? 'border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-700 dark:bg-sky-950/60 dark:text-sky-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <HelpCircle className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline whitespace-nowrap">
                {hintsEnabled ? 'Petunjuk: On' : 'Petunjuk: Off'}
              </span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              data-hint={
                theme === 'dark'
                  ? 'Ubah tampilan aplikasi kembali ke Mode Siang (terang).'
                  : 'Ubah tampilan aplikasi ke Mode Malam (gelap) agar nyaman di mata.'
              }
              aria-label={theme === 'dark' ? 'Ubah ke Mode Siang' : 'Ubah ke Mode Malam'}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <div ref={notifContainerRef} className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                data-hint="Lihat pemberitahuan terbaru untuk tugas, pesan masuk, dan usulan perubahan."
                aria-label="Notifikasi aktivitas"
                className="relative p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <Bell className="w-4 h-4" />
                {unreadNotifCount > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-5 h-5 px-1 rounded-full bg-rose-600 text-white text-[11px] font-mono font-semibold flex items-center justify-center tabular-nums">
                    {unreadNotifCount > 99 ? '99+' : unreadNotifCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 max-w-[90vw] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-lg z-40 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold">Notifikasi</span>
                    <div className="flex items-center gap-2">
                      {notifications.length > 0 && (
                        <button
                          type="button"
                          onClick={markAllNotifRead}
                          className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white whitespace-nowrap"
                        >
                          Tandai dibaca
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                    {pushStatus.isSubscribed ? (
                      <>
                        <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                          Notif latar belakang aktif
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={pushBusy}
                            onClick={() => void sendTestPushNotification()}
                            className="text-[11px] font-medium text-sky-600 dark:text-sky-400 hover:underline disabled:opacity-50"
                          >
                            Kirim Tes
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setNotifOpen(false);
                              setActivePage('profil_saya');
                            }}
                            className="text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                          >
                            Atur
                          </button>
                        </div>
                      </>
                    ) : pushStatus.isIOS && !pushStatus.isStandalone ? (
                      <span className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
                        Di iPhone: pasang ke Layar Utama dulu lewat tombol Bagikan untuk aktifkan notif.
                      </span>
                    ) : (
                      <>
                        <span className="text-[11px] text-slate-600 dark:text-slate-400">
                          {pushStatus.permission === 'denied'
                            ? 'Izin notif diblokir browser'
                            : 'Terima notif walau app ditutup'}
                        </span>
                        <button
                          type="button"
                          disabled={pushBusy}
                          onClick={() => void enablePushNotifications()}
                          className="text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap disabled:opacity-50"
                        >
                          {pushBusy ? 'Memproses...' : 'Aktifkan'}
                        </button>
                      </>
                    )}
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {notifications.length === 0 ? (
                      <p className="p-4 text-xs text-slate-500 text-center">
                        Belum ada notifikasi baru di sesi ini.
                      </p>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => {
                            openNotification(n);
                            setNotifOpen(false);
                          }}
                          className={`w-full text-left px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors ${
                            n.read ? 'opacity-70' : 'bg-sky-50/40 dark:bg-sky-950/20'
                          }`}
                        >
                          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {n.title}
                          </p>
                          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 line-clamp-2">
                            {n.body}
                          </p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>

      {/* In-App Toast Stack */}
      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-80 max-w-[calc(100vw-2rem)] pointer-events-none no-print">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="pointer-events-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3.5 shadow-lg flex items-start justify-between gap-3"
          >
            <div className="min-w-0">
              <p
                className={`text-sm font-semibold ${
                  t.type === 'error'
                    ? 'text-rose-600 dark:text-rose-400'
                    : t.type === 'success'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-900 dark:text-slate-100'
                }`}
              >
                {t.title}
              </p>
              {t.description && (
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">{t.description}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 shrink-0"
              aria-label="Tutup notifikasi"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>

      <AppHintOverlay enabled={hintsEnabled} />
      <OfflineIndicator />
    </div>
  );
}
