import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  ApiError,
  apiFetch,
  auth,
  toFriendlyIndonesianError,
} from '../services/firebaseClient';
import type {
  AbsenHadir,
  AppSettingsMap,
  InAppNotification,
  InventarisNonPerangkat,
  InventarisPerangkat,
  LayananGangguan,
  MutasiInventaris,
  PageId,
  Pelanggan,
  Pemasangan,
  Pengumuman,
  Perbaikan,
  PesanLangsung,
  TugasLembur,
  UserProfile,
  UserPublic,
  UsulanPerubahan,
} from '../types/malahotspot';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  title: string;
  description?: string;
}

interface BootstrapResponse {
  profile: UserProfile;
  usersPublic: UserPublic[];
  pelanggan: Pelanggan[];
  gangguan: LayananGangguan[];
  absen: AbsenHadir[];
  perbaikan: Perbaikan[];
  perangkat: InventarisPerangkat[];
  nonPerangkat: InventarisNonPerangkat[];
  pemasangan: Pemasangan[];
  mutasi: MutasiInventaris[];
  pengumuman: Pengumuman[];
  pesan: PesanLangsung[];
  usulan: UsulanPerubahan[];
  lembur: TugasLembur[];
  settings: AppSettingsMap;
}

interface AppContextValue {
  firebaseUser: FirebaseUser | null;
  profile: UserProfile | null;
  authLoading: boolean;
  authError: string | null;
  needsBootstrapAdmin: boolean;
  bootstrapAdminProfile: (nama: string) => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  clearAuthError: () => void;

  theme: 'light' | 'dark';
  toggleTheme: () => void;
  activePage: PageId;
  setActivePage: (page: PageId) => void;
  navContextId: string | null;
  setNavContextId: (id: string | null) => void;

  usersPublic: UserPublic[];
  pelanggan: Pelanggan[];
  gangguan: LayananGangguan[];
  absen: AbsenHadir[];
  perbaikan: Perbaikan[];
  perangkat: InventarisPerangkat[];
  nonPerangkat: InventarisNonPerangkat[];
  pemasangan: Pemasangan[];
  mutasi: MutasiInventaris[];
  pengumuman: Pengumuman[];
  pesan: PesanLangsung[];
  usulan: UsulanPerubahan[];
  lembur: TugasLembur[];
  settings: AppSettingsMap;
  dataLoading: boolean;
  refreshData: (silent?: boolean) => Promise<void>;

  notifications: InAppNotification[];
  unreadNotifCount: number;
  unreadMessageCount: number;
  pendingProposalCount: number;
  markAllNotifRead: () => void;
  openNotification: (n: InAppNotification) => void;

  toasts: ToastMessage[];
  pushToast: (t: Omit<ToastMessage, 'id'>) => void;
  dismissToast: (id: string) => void;
  markLocalMutation: (key: string) => void;
  setActiveChatPeerId: (peerId: string | null) => void;
  requestBrowserNotificationPermission: () => Promise<void>;
}

const DEFAULT_SETTINGS: AppSettingsMap = {
  interval_qr: 30,
  jam_tutup_absen: '23:59',
  jam_batas_siang: '12:00',
  interval_sinkron_sheets: 15,
  app_nama: 'Malahotspot',
  app_logo_url: '',
  sheets_last_sync: null,
};

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [needsBootstrapAdmin, setNeedsBootstrapAdmin] = useState(false);

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('malahotspot_theme');
    return saved === 'dark' ? 'dark' : 'light';
  });

  const [activePage, setActivePage] = useState<PageId>('dashboard');
  const [navContextId, setNavContextId] = useState<string | null>(null);

  const [usersPublic, setUsersPublic] = useState<UserPublic[]>([]);
  const [pelanggan, setPelanggan] = useState<Pelanggan[]>([]);
  const [gangguan, setGangguan] = useState<LayananGangguan[]>([]);
  const [absen, setAbsen] = useState<AbsenHadir[]>([]);
  const [perbaikan, setPerbaikan] = useState<Perbaikan[]>([]);
  const [perangkat, setPerangkat] = useState<InventarisPerangkat[]>([]);
  const [nonPerangkat, setNonPerangkat] = useState<InventarisNonPerangkat[]>([]);
  const [pemasangan, setPemasangan] = useState<Pemasangan[]>([]);
  const [mutasi, setMutasi] = useState<MutasiInventaris[]>([]);
  const [pengumuman, setPengumuman] = useState<Pengumuman[]>([]);
  const [pesan, setPesan] = useState<PesanLangsung[]>([]);
  const [usulan, setUsulan] = useState<UsulanPerubahan[]>([]);
  const [lembur, setLembur] = useState<TugasLembur[]>([]);
  const [settings, setSettings] = useState<AppSettingsMap>(DEFAULT_SETTINGS);
  const [dataLoading, setDataLoading] = useState(false);

  const [notifications, setNotifications] = useState<InAppNotification[]>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const localMutationTimestampsRef = useRef<Map<string, number>>(new Map());
  const initialDataSeededRef = useRef(false);
  const seenGangguanRef = useRef<Map<string, string>>(new Map());
  const seenPerbaikanRef = useRef<Map<string, string>>(new Map());
  const seenPemasanganRef = useRef<Map<string, string>>(new Map());
  const seenPengumumanRef = useRef<Set<string>>(new Set());
  const seenPesanRef = useRef<Set<string>>(new Set());
  const seenUsulanRef = useRef<Set<string>>(new Set());

  const activePageRef = useRef<PageId>(activePage);
  const activeChatPeerIdRef = useRef<string | null>(null);
  const refreshInFlightRef = useRef<Promise<void> | null>(null);

  useEffect(() => {
    activePageRef.current = activePage;
  }, [activePage]);

  const setActiveChatPeerId = useCallback((peerId: string | null) => {
    activeChatPeerIdRef.current = peerId;
  }, []);

  const navigateToPage = useCallback((page: PageId) => {
    setActivePage(page);
    setNotifications((prev) =>
      prev.some((n) => !n.read && n.targetPage === page)
        ? prev.map((n) => (n.targetPage === page ? { ...n, read: true } : n))
        : prev
    );
  }, []);

  const markLocalMutation = useCallback((key: string) => {
    localMutationTimestampsRef.current.set(key, Date.now());
  }, []);

  const wasRecentLocalMutation = useCallback((key: string) => {
    const t = localMutationTimestampsRef.current.get(key);
    if (!t) return false;
    return Date.now() - t < 10_000;
  }, []);

  const pushToast = useCallback((t: Omit<ToastMessage, 'id'>) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [{ id, ...t }, ...prev].slice(0, 5));
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 5500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushEventNotification = useCallback(
    (n: Omit<InAppNotification, 'id' | 'createdAtMs' | 'read'>) => {
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const notif: InAppNotification = {
        ...n,
        id,
        createdAtMs: Date.now(),
        read: false,
      };
      setNotifications((prev) => [notif, ...prev].slice(0, 40));
      pushToast({ type: 'info', title: n.title, description: n.body });

      if (
        typeof document !== 'undefined' &&
        document.hidden &&
        'Notification' in window &&
        Notification.permission === 'granted'
      ) {
        try {
          const browserNotif = new Notification(n.title, { body: n.body });
          browserNotif.onclick = () => {
            window.focus();
            if (n.targetPage === 'pesan' && n.senderId) {
              setNavContextId(n.senderId);
            }
            navigateToPage(n.targetPage);
            browserNotif.close();
          };
        } catch {
          // Abaikan jika browser memblokir
        }
      }
    },
    [navigateToPage, pushToast]
  );

  const requestBrowserNotificationPermission = useCallback(async () => {
    if (!('Notification' in window)) {
      pushToast({ type: 'info', title: 'Browser tidak mendukung notifikasi desktop.' });
      return;
    }
    const result = await Notification.requestPermission();
    if (result === 'granted') {
      pushToast({ type: 'success', title: 'Notifikasi browser diaktifkan.' });
    } else {
      pushToast({ type: 'info', title: 'Izin notifikasi browser tidak diberikan.' });
    }
  }, [pushToast]);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    localStorage.setItem('malahotspot_theme', theme);
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  const resetSeenRefs = useCallback(() => {
    initialDataSeededRef.current = false;
    seenGangguanRef.current.clear();
    seenPerbaikanRef.current.clear();
    seenPemasanganRef.current.clear();
    seenPengumumanRef.current.clear();
    seenPesanRef.current.clear();
    seenUsulanRef.current.clear();
  }, []);

  const clearAllCollections = useCallback(() => {
    setUsersPublic([]);
    setPelanggan([]);
    setGangguan([]);
    setAbsen([]);
    setPerbaikan([]);
    setPerangkat([]);
    setNonPerangkat([]);
    setPemasangan([]);
    setMutasi([]);
    setPengumuman([]);
    setPesan([]);
    setUsulan([]);
    setLembur([]);
    setSettings(DEFAULT_SETTINGS);
  }, []);

  // Monitor Firebase Auth + validasi profil via API PostgreSQL
  useEffect(() => {
    const authUnsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setNeedsBootstrapAdmin(false);

      if (!user) {
        setProfile(null);
        setAuthLoading(false);
        resetSeenRefs();
        clearAllCollections();
        return;
      }

      setAuthLoading(true);
      try {
        const me = await apiFetch<{
          profile: UserProfile | null;
          reason: 'PROFILE_NOT_FOUND' | 'ACCOUNT_INACTIVE' | null;
          allowBootstrap: boolean;
        }>('/api/auth/me');

        if (!me.profile) {
          if (me.reason === 'PROFILE_NOT_FOUND' && me.allowBootstrap) {
            setNeedsBootstrapAdmin(true);
            setProfile(null);
            setAuthError(null);
            setAuthLoading(false);
            return;
          }
          await signOut(auth);
          setProfile(null);
          setAuthError(
            me.reason === 'ACCOUNT_INACTIVE'
              ? 'Akun Anda berstatus nonaktif. Hubungi admin untuk mengaktifkan kembali.'
              : 'Profil akun tidak ditemukan di sistem. Hubungi admin untuk pembuatan akun.'
          );
          setAuthLoading(false);
          return;
        }

        setProfile(me.profile);
        setAuthError(null);
        setAuthLoading(false);
      } catch (err) {
        await signOut(auth);
        setProfile(null);
        setAuthError(toFriendlyIndonesianError(err));
        setAuthLoading(false);
      }
    });

    return () => authUnsub();
  }, [clearAllCollections, resetSeenRefs]);

  const bootstrapAdminProfile = useCallback(async (nama: string) => {
    if (!auth.currentUser) throw new Error('Belum login.');
    const trimmed = nama.trim();
    if (!trimmed) throw new Error('Nama admin wajib diisi.');

    const res = await apiFetch<{ profile: UserProfile }>('/api/auth/bootstrap', {
      method: 'POST',
      body: JSON.stringify({ nama: trimmed }),
    });
    setProfile(res.profile);
    setNeedsBootstrapAdmin(false);
    setAuthError(null);
  }, []);

  const loginWithEmail = useCallback(async (email: string, password: string) => {
    setAuthError(null);
    await signInWithEmailAndPassword(auth, email.trim(), password);
  }, []);

  const logout = useCallback(async () => {
    await signOut(auth);
    setProfile(null);
    setNotifications([]);
    setNavContextId(null);
    setActivePage('dashboard');
    resetSeenRefs();
    clearAllCollections();
  }, [clearAllCollections, resetSeenRefs]);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const profileId = profile?.id ?? null;
  const profileRole = profile?.role ?? null;

  const processNotificationsFromSnapshot = useCallback(
    (data: BootstrapResponse, curUid: string, curRole: 'admin' | 'teknisi') => {
      if (!initialDataSeededRef.current) {
        data.gangguan.forEach((g) => seenGangguanRef.current.set(g.id, g.status));
        data.perbaikan.forEach((r) => seenPerbaikanRef.current.set(r.id, r.status));
        data.pemasangan.forEach((p) => seenPemasanganRef.current.set(p.id, p.status));
        data.pengumuman.forEach((p) => seenPengumumanRef.current.add(p.id));
        data.pesan.forEach((p) => seenPesanRef.current.add(p.id));
        data.usulan.forEach((u) => seenUsulanRef.current.add(u.id));
        initialDataSeededRef.current = true;
        return;
      }

      // 1. Gangguan
      for (const g of data.gangguan) {
        const prevStatus = seenGangguanRef.current.get(g.id);
        const isNew = prevStatus === undefined;
        const isChanged = !isNew && prevStatus !== g.status;
        if (isNew || isChanged) {
          seenGangguanRef.current.set(g.id, g.status);
          if (
            !wasRecentLocalMutation(`layanan_gangguan:${g.id}`) &&
            !wasRecentLocalMutation('layanan_gangguan:*')
          ) {
            if (curRole === 'admin') {
              pushEventNotification({
                title: isNew ? 'Laporan Gangguan Baru' : 'Pembaruan Gangguan',
                body: `Pelanggan ${g.pelanggan_nama} · Status: ${g.status}`,
                targetPage: 'layanan_gangguan',
              });
            } else if (g.ditugaskan_ke_id === curUid || g.teknisi_pendamping_id === curUid) {
              pushEventNotification({
                title: 'Tugas Gangguan Untuk Anda',
                body: `${g.pelanggan_nama} · Status: ${g.status}`,
                targetPage: 'tugas_saya',
              });
            }
          }
        }
      }

      // 2. Perbaikan
      for (const r of data.perbaikan) {
        const prevStatus = seenPerbaikanRef.current.get(r.id);
        const isNew = prevStatus === undefined;
        const isChanged = !isNew && prevStatus !== r.status;
        if (isNew || isChanged) {
          seenPerbaikanRef.current.set(r.id, r.status);
          if (
            !wasRecentLocalMutation(`perbaikan:${r.id}`) &&
            !wasRecentLocalMutation('perbaikan:*')
          ) {
            if (curRole === 'admin') {
              pushEventNotification({
                title: isNew ? 'Perbaikan Baru Dicatat' : 'Status Perbaikan Diperbarui',
                body: `${r.pelanggan_nama} · ${r.status}`,
                targetPage: 'perbaikan',
              });
            } else if (r.teknisi_id === curUid || r.teknisi_pendamping_id === curUid) {
              pushEventNotification({
                title: 'Pembaruan Tugas Perbaikan',
                body: `${r.pelanggan_nama} · ${r.status}`,
                targetPage: 'tugas_saya',
              });
            }
          }
        }
      }

      // 3. Pemasangan
      for (const p of data.pemasangan) {
        const prevStatus = seenPemasanganRef.current.get(p.id);
        const isNew = prevStatus === undefined;
        const isChanged = !isNew && prevStatus !== p.status;
        if (isNew || isChanged) {
          seenPemasanganRef.current.set(p.id, p.status);
          if (
            !wasRecentLocalMutation(`pemasangan:${p.id}`) &&
            !wasRecentLocalMutation('pemasangan:*')
          ) {
            if (curRole === 'admin') {
              pushEventNotification({
                title: isNew ? 'Pemasangan Baru' : 'Pembaruan Pemasangan',
                body: `${p.pelanggan_nama} · ${p.status}`,
                targetPage: 'pemasangan',
              });
            } else if (p.ditugaskan_ke_id === curUid || p.teknisi_pendamping_id === curUid) {
              pushEventNotification({
                title: 'Tugas Pemasangan Untuk Anda',
                body: `${p.pelanggan_nama} · ${p.status}`,
                targetPage: 'tugas_saya',
              });
            }
          }
        }
      }

      // 4. Pengumuman
      for (const p of data.pengumuman) {
        if (!seenPengumumanRef.current.has(p.id)) {
          seenPengumumanRef.current.add(p.id);
          if (p.pembuat_id !== curUid && !wasRecentLocalMutation('pengumuman:*')) {
            pushEventNotification({
              title: 'Pengumuman Baru',
              body: p.judul,
              targetPage: 'pengumuman',
            });
          }
        }
      }

      // 5. Pesan Langsung
      for (const msg of data.pesan) {
        if (!seenPesanRef.current.has(msg.id)) {
          seenPesanRef.current.add(msg.id);
          if (
            msg.penerima_id === curUid &&
            !msg.dibaca_pada &&
            !wasRecentLocalMutation(`pesan:${msg.id}`) &&
            !wasRecentLocalMutation('pesan:*')
          ) {
            const viewingThisChat =
              activePageRef.current === 'pesan' &&
              activeChatPeerIdRef.current === msg.pengirim_id &&
              (typeof document === 'undefined' || !document.hidden);
            if (!viewingThisChat) {
              pushEventNotification({
                title: 'Pesan Baru Masuk',
                body: `Dari ${msg.pengirim_nama}`,
                targetPage: 'pesan',
                senderId: msg.pengirim_id,
              });
            }
          }
        }
      }

      // 6. Usulan
      for (const u of data.usulan) {
        if (!seenUsulanRef.current.has(u.id)) {
          seenUsulanRef.current.add(u.id);
          if (
            curRole === 'admin' &&
            u.pemohon_id !== curUid &&
            !wasRecentLocalMutation('usulan:*')
          ) {
            pushEventNotification({
              title: 'Usulan Perubahan Baru',
              body: `${u.pemohon_nama} mengajukan ubah ${u.modul}`,
              targetPage: 'usulan_perubahan',
            });
          }
        }
      }
    },
    [pushEventNotification, wasRecentLocalMutation]
  );

  const refreshData = useCallback(
    async (silent = false) => {
      if (!profileId || !profileRole || !auth.currentUser) return;
      if (refreshInFlightRef.current) {
        await refreshInFlightRef.current;
        return;
      }

      const promise = (async () => {
        if (!silent) setDataLoading(true);
        try {
          const data = await apiFetch<BootstrapResponse>('/api/bootstrap');
          setProfile((prev) => {
            if (
              prev &&
              prev.nama === data.profile.nama &&
              prev.role === data.profile.role &&
              prev.aktif === data.profile.aktif &&
              prev.telepon === data.profile.telepon
            ) {
              return prev;
            }
            return data.profile;
          });
          setUsersPublic(data.usersPublic);
          setPelanggan(data.pelanggan);
          setGangguan(data.gangguan);
          setAbsen(data.absen);
          setPerbaikan(data.perbaikan);
          setPerangkat(data.perangkat);
          setNonPerangkat(data.nonPerangkat);
          setPemasangan(data.pemasangan);
          setMutasi(data.mutasi);
          setPengumuman(data.pengumuman);
          setPesan(data.pesan);
          setUsulan(data.usulan);
          setLembur(data.lembur);
          setSettings(data.settings);
          processNotificationsFromSnapshot(data, profileId, profileRole);
        } catch (err) {
          if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
            await signOut(auth);
            setProfile(null);
            setAuthError(err.message);
          } else if (!silent) {
            console.error('Failed loading operational data:', err);
          }
        } finally {
          setDataLoading(false);
          refreshInFlightRef.current = null;
        }
      })();

      refreshInFlightRef.current = promise;
      await promise;
    },
    [processNotificationsFromSnapshot, profileId, profileRole]
  );

  // Muat data awal + polling ringan tiap 15 detik saat tab aktif + refresh saat window fokus
  useEffect(() => {
    if (!profileId || !profileRole) return;
    refreshData(false);

    const pollTimer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        refreshData(true);
      }
    }, 15_000);

    const onFocusOrVisible = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        refreshData(true);
      }
    };

    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);

    return () => {
      clearInterval(pollTimer);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [profileId, profileRole, refreshData]);

  const unreadMessageCount = useMemo(() => {
    if (!profile) return 0;
    return pesan.filter((p) => p.penerima_id === profile.id && !p.dibaca_pada).length;
  }, [pesan, profile]);

  const pendingProposalCount = useMemo(
    () => usulan.filter((u) => u.status === 'Menunggu').length,
    [usulan]
  );

  const unreadNotifCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const markAllNotifRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }, []);

  const openNotification = useCallback((n: InAppNotification) => {
    setNotifications((prev) =>
      prev.map((x) =>
        x.id === n.id || x.targetPage === n.targetPage ? { ...x, read: true } : x
      )
    );
    if (n.targetPage === 'pesan' && n.senderId) {
      setNavContextId(n.senderId);
    }
    setActivePage(n.targetPage);
  }, []);

  const value: AppContextValue = {
    firebaseUser,
    profile,
    authLoading,
    authError,
    needsBootstrapAdmin,
    bootstrapAdminProfile,
    loginWithEmail,
    logout,
    clearAuthError,
    theme,
    toggleTheme,
    activePage,
    setActivePage: navigateToPage,
    navContextId,
    setNavContextId,
    usersPublic,
    pelanggan,
    gangguan,
    absen,
    perbaikan,
    perangkat,
    nonPerangkat,
    pemasangan,
    mutasi,
    pengumuman,
    pesan,
    usulan,
    lembur,
    settings,
    dataLoading,
    refreshData,
    notifications,
    unreadNotifCount,
    unreadMessageCount,
    pendingProposalCount,
    markAllNotifRead,
    openNotification,
    toasts,
    pushToast,
    dismissToast,
    markLocalMutation,
    setActiveChatPeerId,
    requestBrowserNotificationPermission,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp harus digunakan di dalam AppProvider');
  return ctx;
}
