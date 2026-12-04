import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  Bell,
  Box,
  CalendarCheck,
  CheckSquare,
  ClipboardList,
  Clock,
  FileBarChart2,
  GitPullRequest,
  History,
  LayoutDashboard,
  LogOut,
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
import type { PageId } from '../types/malahotspot';

interface NavItem {
  id: PageId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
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
};

export function AppShell({ children }: { children: React.ReactNode }) {
  const {
    profile,
    logout,
    theme,
    toggleTheme,
    activePage,
    setActivePage,
    settings,
    notifications,
    unreadNotifCount,
    unreadMessageCount,
    pendingProposalCount,
    markAllNotifRead,
    openNotification,
    requestBrowserNotificationPermission,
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
        { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
        { id: 'tugas_saya', label: 'Tugas Saya', icon: CheckSquare },
        { id: 'tugas_lembur', label: 'Tugas Lembur', icon: Clock },
        { id: 'rekap_bulanan', label: 'Rekap Bulanan', icon: FileBarChart2, adminOnly: true },
        { id: 'qr_absen', label: 'QR Absen', icon: QrCode },
      ],
    },
    {
      title: 'Operasional',
      items: [
        { id: 'pelanggan', label: 'Pelanggan', icon: Users },
        { id: 'layanan_gangguan', label: 'Layanan Gangguan', icon: Activity },
        { id: 'perbaikan', label: 'Perbaikan', icon: Wrench },
        { id: 'pemasangan', label: 'Pemasangan', icon: ClipboardList },
        { id: 'absen_hadir', label: 'Absen Hadir', icon: CalendarCheck },
      ],
    },
    {
      title: 'Inventaris',
      items: [
        { id: 'inventaris_perangkat', label: 'Perangkat (Aset)', icon: Router },
        { id: 'inventaris_non_perangkat', label: 'Non-Perangkat', icon: Box },
        { id: 'mutasi_inventaris', label: 'Mutasi Inventaris', icon: ArrowLeftRight },
      ],
    },
    {
      title: 'Komunikasi & Kontrol',
      items: [
        { id: 'pengumuman', label: 'Pengumuman', icon: Megaphone },
        { id: 'pesan', label: 'Pesan Langsung', icon: MessageSquare, badge: unreadMessageCount },
        {
          id: 'usulan_perubahan',
          label: 'Usulan Perubahan',
          icon: GitPullRequest,
          badge: isAdmin ? pendingProposalCount : undefined,
        },
        { id: 'riwayat', label: 'Riwayat Audit', icon: History, adminOnly: true },
        { id: 'pengguna', label: 'Kelola Pengguna', icon: UserCog, adminOnly: true },
        { id: 'pengaturan', label: 'Pengaturan', icon: Settings, adminOnly: true },
        { id: 'profil_saya', label: 'Profil Saya', icon: UserCircle },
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
            title="Keluar dari akun"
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
              {PAGE_TITLES[activePage]}
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              title={theme === 'dark' ? 'Ubah ke Mode Siang' : 'Ubah ke Mode Malam'}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <div ref={notifContainerRef} className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                title="Notifikasi aktivitas"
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
                      <button
                        type="button"
                        onClick={requestBrowserNotificationPermission}
                        className="text-xs text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap"
                      >
                        Izin Browser
                      </button>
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
    </div>
  );
}
