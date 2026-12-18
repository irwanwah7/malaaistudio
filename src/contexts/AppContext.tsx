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
import {
  detectIOSStandalone,
  disableBrowserPush,
  enableBrowserPush,
  getCurrentPushState,
  isPushNotificationSupported,
  sendTestBrowserPush,
  syncOrSubscribePush,
  type PushStatusInfo,
} from '../hooks/usePushNotifications';
import type {
  AbsenHadir,
  AppSettingsMap,
  InAppNotification,
  InventarisNonPerangkat,
  InventarisPerangkat,
  LayananGangguan,
  MutasiInventaris,
  OdpTiang,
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
  syncVersion?: string;
  profile: UserProfile;
  usersPublic: UserPublic[];
  pelanggan: Pelanggan[];
  odp: OdpTiang[];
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

function sameEntityList<T extends { id: string; updated_at?: unknown }>(prev: T[], next: T[]): boolean {
  if (prev === next) return true;
  if (prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i += 1) {
    if (prev[i].id !== next[i].id || prev[i].updated_at !== next[i].updated_at) {
      return false;
    }
  }
  return true;
}

export interface AuthSessionSlice {
  firebaseUser: FirebaseUser | null;
  profile: UserProfile | null;
  authLoading: boolean;
  authError: string | null;
  needsBootstrapAdmin: boolean;
  bootstrapAdminProfile: (nama: string) => Promise<void>;
  loginWithIdentifier: (identifier: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  clearAuthError: () => void;
}

export interface AppUiSlice {
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  hintsEnabled: boolean;
  setHintsEnabled: (enabled: boolean) => void;
  toggleHints: () => void;
  activePage: PageId;
  setActivePage: (page: PageId) => void;
  navContextId: string | null;
  setNavContextId: (id: string | null) => void;
}

export interface OperationalDataSlice {
  usersPublic: UserPublic[];
  pelanggan: Pelanggan[];
  odp: OdpTiang[];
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
  upsertPesanMessage: (msg: PesanLangsung) => void;
  replacePesanMessage: (tempId: string, realMsg: PesanLangsung) => void;
  removePesanMessage: (id: string) => void;
  markPesanReadLocal: (ids: string[], readAtIso: string) => void;
  syncPesanOnly: () => Promise<void>;
  upsertPelangganLocal: (cust: Pelanggan) => void;
  upsertPerangkatLocal: (dev: InventarisPerangkat) => void;
}

export interface NotificationCenterSlice {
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
  pushStatus: PushStatusInfo;
  pushBusy: boolean;
  enablePushNotifications: () => Promise<void>;
  disablePushNotifications: () => Promise<void>;
  sendTestPushNotification: () => Promise<void>;
}

export interface AppContextValue
  extends AuthSessionSlice,
    AppUiSlice,
    OperationalDataSlice,
    NotificationCenterSlice {}

const DEFAULT_SETTINGS: AppSettingsMap = {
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

  const [hintsEnabled, setHintsEnabledState] = useState<boolean>(() => {
    const saved = localStorage.getItem('malahotspot_hints_enabled');
    return saved !== 'false';
  });

  const [activePage, setActivePage] = useState<PageId>('dashboard');
  const [navContextId, setNavContextId] = useState<string | null>(null);

  const [usersPublic, setUsersPublic] = useState<UserPublic[]>([]);
  const [pelanggan, setPelanggan] = useState<Pelanggan[]>([]);
  const [odp, setOdp] = useState<OdpTiang[]>([]);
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
  const [pushBusy, setPushBusy] = useState(false);
  const [pushStatus, setPushStatus] = useState<PushStatusInfo>(() => {
    const { isIOS, isStandalone } = detectIOSStandalone();
    return {
      supported: isPushNotificationSupported(),
      permission:
        typeof window !== 'undefined' && 'Notification' in window
          ? Notification.permission
          : 'unsupported',
      isSubscribed: false,
      isIOS,
      isStandalone,
    };
  });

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
  const lastBootstrapAtRef = useRef<number>(0);
  const lastSyncVersionRef = useRef<string | null>(null);
  const lastVersionCheckAtRef = useRef<number>(0);
  const pesanSyncInFlightRef = useRef<Promise<void> | null>(null);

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

  const refreshPushState = useCallback(async () => {
    const state = await getCurrentPushState();
    setPushStatus(state);
    return state;
  }, []);

  const enablePushNotifications = useCallback(async () => {
    setPushBusy(true);
    try {
      localStorage.removeItem('malahotspot_push_opted_out');
      const res = await enableBrowserPush();
      await refreshPushState();
      if (res.ok) {
        pushToast({
          type: 'success',
          title: 'Notifikasi latar belakang aktif',
          description: 'Anda akan tetap menerima pemberitahuan meski aplikasi sedang ditutup.',
        });
      } else if (res.reason === 'unsupported') {
        const { isIOS, isStandalone } = detectIOSStandalone();
        pushToast({
          type: 'info',
          title: isIOS && !isStandalone ? 'Pasang ke Layar Utama iPhone dahulu' : 'Browser belum mendukung Push',
          description:
            isIOS && !isStandalone
              ? 'Di iPhone/iPad (iOS 16.4+), ketuk Bagikan → Tambahkan ke Layar Utama agar notifikasi aktif.'
              : 'Gunakan browser Chrome, Edge, atau Firefox versi terbaru.',
        });
      } else if (res.reason === 'denied') {
        pushToast({
          type: 'error',
          title: 'Izin notifikasi diblokir',
          description: 'Aktifkan izin Notifikasi untuk situs ini di pengaturan browser Anda.',
        });
      } else {
        pushToast({
          type: 'error',
          title: 'Service Worker belum siap',
          description: 'Muat ulang halaman sebentar lalu coba aktifkan kembali.',
        });
      }
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal mengaktifkan notifikasi',
        description: toFriendlyIndonesianError(err),
      });
    } finally {
      setPushBusy(false);
    }
  }, [pushToast, refreshPushState]);

  const disablePushNotifications = useCallback(async () => {
    setPushBusy(true);
    try {
      localStorage.setItem('malahotspot_push_opted_out', 'true');
      await disableBrowserPush();
      await refreshPushState();
      pushToast({
        type: 'info',
        title: 'Notifikasi latar belakang dimatikan',
        description: 'Perangkat ini tidak lagi menerima push notification saat aplikasi ditutup.',
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal mematikan notifikasi',
        description: toFriendlyIndonesianError(err),
      });
    } finally {
      setPushBusy(false);
    }
  }, [pushToast, refreshPushState]);

  const sendTestPushNotification = useCallback(async () => {
    setPushBusy(true);
    try {
      await sendTestBrowserPush();
      pushToast({
        type: 'success',
        title: 'Tes notifikasi dikirim',
        description: 'Periksa bilah notifikasi perangkat Anda.',
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal mengirim tes notifikasi',
        description: toFriendlyIndonesianError(err),
      });
    } finally {
      setPushBusy(false);
    }
  }, [pushToast]);

  const requestBrowserNotificationPermission = useCallback(async () => {
    await enablePushNotifications();
  }, [enablePushNotifications]);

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

  const setHintsEnabled = useCallback((enabled: boolean) => {
    setHintsEnabledState(enabled);
    localStorage.setItem('malahotspot_hints_enabled', enabled ? 'true' : 'false');
  }, []);

  const toggleHints = useCallback(() => {
    setHintsEnabledState((prev) => {
      const next = !prev;
      localStorage.setItem('malahotspot_hints_enabled', next ? 'true' : 'false');
      return next;
    });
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
    setOdp([]);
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

  const normalizeAndApplyBootstrap = useCallback(
    (
      data: BootstrapResponse,
      overrideUid?: string,
      overrideRole?: 'admin' | 'teknisi'
    ): UserProfile => {
      const nextProfile = data?.profile;
      if (!nextProfile || typeof nextProfile.id !== 'string') {
        throw new ApiError(502, 'Data operasional belum lengkap. Mengulangi sinkronisasi...');
      }

      const normalizedData: BootstrapResponse = {
        profile: nextProfile,
        usersPublic: Array.isArray(data.usersPublic) ? data.usersPublic : [],
        pelanggan: Array.isArray(data.pelanggan) ? data.pelanggan : [],
        odp: Array.isArray(data.odp) ? data.odp : [],
        gangguan: Array.isArray(data.gangguan) ? data.gangguan : [],
        absen: Array.isArray(data.absen) ? data.absen : [],
        perbaikan: Array.isArray(data.perbaikan) ? data.perbaikan : [],
        perangkat: Array.isArray(data.perangkat) ? data.perangkat : [],
        nonPerangkat: Array.isArray(data.nonPerangkat) ? data.nonPerangkat : [],
        pemasangan: Array.isArray(data.pemasangan) ? data.pemasangan : [],
        mutasi: Array.isArray(data.mutasi) ? data.mutasi : [],
        pengumuman: Array.isArray(data.pengumuman) ? data.pengumuman : [],
        pesan: Array.isArray(data.pesan) ? data.pesan : [],
        usulan: Array.isArray(data.usulan) ? data.usulan : [],
        lembur: Array.isArray(data.lembur) ? data.lembur : [],
        settings: data.settings && typeof data.settings === 'object' ? data.settings : DEFAULT_SETTINGS,
      };

      setProfile((prev) => {
        if (
          prev &&
          prev.id === nextProfile.id &&
          prev.nama === nextProfile.nama &&
          prev.email === nextProfile.email &&
          (prev.pending_email ?? null) === (nextProfile.pending_email ?? null) &&
          prev.role === nextProfile.role &&
          prev.aktif === nextProfile.aktif &&
          prev.telepon === nextProfile.telepon
        ) {
          return prev;
        }
        return nextProfile;
      });
      setUsersPublic((prev) =>
        sameEntityList(prev, normalizedData.usersPublic) ? prev : normalizedData.usersPublic
      );
      setPelanggan((prev) =>
        sameEntityList(prev, normalizedData.pelanggan) ? prev : normalizedData.pelanggan
      );
      setOdp((prev) => (sameEntityList(prev, normalizedData.odp) ? prev : normalizedData.odp));
      setGangguan((prev) =>
        sameEntityList(prev, normalizedData.gangguan) ? prev : normalizedData.gangguan
      );
      setAbsen((prev) =>
        sameEntityList(prev, normalizedData.absen) ? prev : normalizedData.absen
      );
      setPerbaikan((prev) =>
        sameEntityList(prev, normalizedData.perbaikan) ? prev : normalizedData.perbaikan
      );
      setPerangkat((prev) =>
        sameEntityList(prev, normalizedData.perangkat) ? prev : normalizedData.perangkat
      );
      setNonPerangkat((prev) =>
        sameEntityList(prev, normalizedData.nonPerangkat) ? prev : normalizedData.nonPerangkat
      );
      setPemasangan((prev) =>
        sameEntityList(prev, normalizedData.pemasangan) ? prev : normalizedData.pemasangan
      );
      setMutasi((prev) =>
        sameEntityList(prev, normalizedData.mutasi) ? prev : normalizedData.mutasi
      );
      setPengumuman((prev) =>
        sameEntityList(prev, normalizedData.pengumuman) ? prev : normalizedData.pengumuman
      );
      setPesan((prev) => {
        const pendingOptimistic = prev.filter((m) => m.id.startsWith('temp_'));
        const nextList =
          pendingOptimistic.length === 0
            ? normalizedData.pesan
            : [...pendingOptimistic, ...normalizedData.pesan];
        return sameEntityList(prev, nextList) ? prev : nextList;
      });
      setUsulan((prev) =>
        sameEntityList(prev, normalizedData.usulan) ? prev : normalizedData.usulan
      );
      setLembur((prev) =>
        sameEntityList(prev, normalizedData.lembur) ? prev : normalizedData.lembur
      );
      setSettings((prev) =>
        JSON.stringify(prev) === JSON.stringify(normalizedData.settings)
          ? prev
          : normalizedData.settings
      );
      if (typeof data.syncVersion === 'string') {
        lastSyncVersionRef.current = data.syncVersion;
      }
      lastBootstrapAtRef.current = Date.now();
      lastVersionCheckAtRef.current = Date.now();
      return nextProfile;
    },
    []
  );

  // Monitor Firebase Auth + muat bootstrap langsung dalam 1 round-trip
  useEffect(() => {
    const authUnsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setNeedsBootstrapAdmin(false);

      if (!user) {
        setProfile(null);
        setAuthLoading(false);
        lastBootstrapAtRef.current = 0;
        lastSyncVersionRef.current = null;
        lastVersionCheckAtRef.current = 0;
        resetSeenRefs();
        clearAllCollections();
        return;
      }

      setAuthLoading(true);
      try {
        const boot = await apiFetch<BootstrapResponse>('/api/bootstrap');
        const nextProfile = normalizeAndApplyBootstrap(boot);
        // Seed initial notification state cleanly on first boot
        seenGangguanRef.current.clear();
        seenPerbaikanRef.current.clear();
        seenPemasanganRef.current.clear();
        seenPengumumanRef.current.clear();
        seenPesanRef.current.clear();
        seenUsulanRef.current.clear();
        (boot.gangguan || []).forEach((g) => seenGangguanRef.current.set(g.id, g.status));
        (boot.perbaikan || []).forEach((r) => seenPerbaikanRef.current.set(r.id, r.status));
        (boot.pemasangan || []).forEach((p) => seenPemasanganRef.current.set(p.id, p.status));
        (boot.pengumuman || []).forEach((p) => seenPengumumanRef.current.add(p.id));
        (boot.pesan || []).forEach((p) => seenPesanRef.current.add(p.id));
        (boot.usulan || []).forEach((u) => seenUsulanRef.current.add(u.id));
        initialDataSeededRef.current = true;
        setAuthError(null);
        setAuthLoading(false);
        void nextProfile;
      } catch (err) {
        if (err instanceof ApiError && err.status === 403 && err.code === 'PROFILE_NOT_FOUND') {
          try {
            const me = await apiFetch<{
              profile: UserProfile | null;
              reason: 'PROFILE_NOT_FOUND' | 'ACCOUNT_INACTIVE' | null;
              allowBootstrap: boolean;
            }>('/api/auth/me');
            if (!me.profile && me.reason === 'PROFILE_NOT_FOUND' && me.allowBootstrap) {
              setNeedsBootstrapAdmin(true);
              setProfile(null);
              setAuthError(null);
              setAuthLoading(false);
              return;
            }
          } catch {
            // Fall through ke signOut
          }
        }
        await signOut(auth);
        setProfile(null);
        setAuthError(toFriendlyIndonesianError(err));
        setAuthLoading(false);
      }
    });

    return () => authUnsub();
  }, [clearAllCollections, normalizeAndApplyBootstrap, resetSeenRefs]);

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

  const loginWithIdentifier = useCallback(async (identifier: string, password: string) => {
    setAuthError(null);
    const trimmed = identifier.trim();
    if (!trimmed || !password) {
      throw new Error('Masukkan nama atau email dan kata sandi Anda.');
    }

    let resolvedEmail = trimmed;
    if (!trimmed.includes('@')) {
      const resp = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: trimmed, password }),
      });
      const text = await resp.text();
      let parsed: Record<string, unknown> = {};
      if (text) {
        try {
          parsed = JSON.parse(text) as Record<string, unknown>;
        } catch {
          parsed = {};
        }
      }
      if (!resp.ok) {
        const msg =
          typeof parsed.error === 'string' && parsed.error
            ? parsed.error
            : `Permintaan gagal (${resp.status}).`;
        throw new ApiError(resp.status, msg);
      }
      if (typeof parsed.email !== 'string' || !parsed.email) {
        throw new Error('Gagal memverifikasi akun.');
      }
      resolvedEmail = parsed.email;
    }

    await signInWithEmailAndPassword(auth, resolvedEmail, password);
  }, []);

  const logout = useCallback(async () => {
    try {
      if (isPushNotificationSupported() && auth.currentUser) {
        const reg = await navigator.serviceWorker.ready.catch(() => null);
        const sub = reg ? await reg.pushManager.getSubscription().catch(() => null) : null;
        if (sub?.endpoint) {
          await apiFetch('/api/push/unsubscribe', {
            method: 'DELETE',
            body: JSON.stringify({ endpoint: sub.endpoint }),
          }).catch(() => undefined);
        }
      }
    } catch {
      // Abaikan kegagalan cleanup push saat logout
    }
    await signOut(auth);
    setProfile(null);
    setNotifications([]);
    setNavContextId(null);
    setActivePage('dashboard');
    lastSyncVersionRef.current = null;
    lastVersionCheckAtRef.current = 0;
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
          const nextProfile = normalizeAndApplyBootstrap(data);
          const normalizedData: BootstrapResponse = {
            profile: nextProfile,
            usersPublic: Array.isArray(data.usersPublic) ? data.usersPublic : [],
            odp: Array.isArray(data.odp) ? data.odp : [],
            pelanggan: Array.isArray(data.pelanggan) ? data.pelanggan : [],
            gangguan: Array.isArray(data.gangguan) ? data.gangguan : [],
            absen: Array.isArray(data.absen) ? data.absen : [],
            perbaikan: Array.isArray(data.perbaikan) ? data.perbaikan : [],
            perangkat: Array.isArray(data.perangkat) ? data.perangkat : [],
            nonPerangkat: Array.isArray(data.nonPerangkat) ? data.nonPerangkat : [],
            pemasangan: Array.isArray(data.pemasangan) ? data.pemasangan : [],
            mutasi: Array.isArray(data.mutasi) ? data.mutasi : [],
            pengumuman: Array.isArray(data.pengumuman) ? data.pengumuman : [],
            pesan: Array.isArray(data.pesan) ? data.pesan : [],
            usulan: Array.isArray(data.usulan) ? data.usulan : [],
            lembur: Array.isArray(data.lembur) ? data.lembur : [],
            settings: data.settings && typeof data.settings === 'object' ? data.settings : DEFAULT_SETTINGS,
          };
          processNotificationsFromSnapshot(normalizedData, profileId, profileRole);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
            await signOut(auth);
            setProfile(null);
            setAuthError(err.message);
          } else if (
            msg.includes('auth/user-token-expired') ||
            msg.includes('auth/invalid-user-token')
          ) {
            await signOut(auth);
            setProfile(null);
            setAuthError('Sesi akun diperbarui. Silakan masuk kembali dengan email baru atau nama Anda.');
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
    [normalizeAndApplyBootstrap, processNotificationsFromSnapshot, profileId, profileRole]
  );

  const upsertPesanMessage = useCallback((msg: PesanLangsung) => {
    seenPesanRef.current.add(msg.id);
    setPesan((prev) => {
      const idx = prev.findIndex((item) => item.id === msg.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = msg;
        return next;
      }
      return [msg, ...prev];
    });
  }, []);

  const replacePesanMessage = useCallback((tempId: string, realMsg: PesanLangsung) => {
    seenPesanRef.current.add(realMsg.id);
    setPesan((prev) => {
      const filtered = prev.filter((item) => item.id !== tempId && item.id !== realMsg.id);
      return [realMsg, ...filtered];
    });
  }, []);

  const removePesanMessage = useCallback((id: string) => {
    setPesan((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const markPesanReadLocal = useCallback((ids: string[], readAtIso: string) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    setPesan((prev) =>
      prev.map((m) => (idSet.has(m.id) && !m.dibaca_pada ? { ...m, dibaca_pada: readAtIso } : m))
    );
  }, []);

  const upsertPelangganLocal = useCallback((cust: Pelanggan) => {
    setPelanggan((prev) => {
      const filtered = prev.filter((item) => item.id !== cust.id);
      return [...filtered, cust].sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
    });
  }, []);

  const upsertPerangkatLocal = useCallback((dev: InventarisPerangkat) => {
    setPerangkat((prev) => {
      const filtered = prev.filter((item) => item.id !== dev.id);
      return [...filtered, dev].sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
    });
  }, []);

  const syncPesanOnly = useCallback(async () => {
    if (!profileId || !auth.currentUser) return;
    if (pesanSyncInFlightRef.current) {
      await pesanSyncInFlightRef.current;
      return;
    }

    const promise = (async () => {
      try {
        const res = await apiFetch<{ items: PesanLangsung[] }>('/api/pesan');
        const items = Array.isArray(res.items) ? res.items : [];

        if (initialDataSeededRef.current) {
          for (const msg of items) {
            if (!seenPesanRef.current.has(msg.id)) {
              seenPesanRef.current.add(msg.id);
              if (
                msg.penerima_id === profileId &&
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
        }

        setPesan((prev) => {
          const pendingOptimistic = prev.filter((m) => m.id.startsWith('temp_'));
          const next = pendingOptimistic.length > 0 ? [...pendingOptimistic, ...items] : items;
          if (
            prev.length === next.length &&
            prev.every(
              (m, i) =>
                m.id === next[i].id &&
                m.isi === next[i].isi &&
                m.dibaca_pada === next[i].dibaca_pada &&
                m.updated_at === next[i].updated_at
            )
          ) {
            return prev;
          }
          return next;
        });
      } catch {
        // Abaikan error sementara saat polling pesan ringan
      } finally {
        pesanSyncInFlightRef.current = null;
      }
    })();

    pesanSyncInFlightRef.current = promise;
    await promise;
  }, [profileId, pushEventNotification, wasRecentLocalMutation]);

  const checkBackgroundSync = useCallback(async () => {
    if (!profileId || !profileRole || !auth.currentUser) return;
    if (refreshInFlightRef.current) return;
    const now = Date.now();
    if (now - lastVersionCheckAtRef.current < 8_000) return;
    lastVersionCheckAtRef.current = now;

    try {
      const res = await apiFetch<{ version?: string }>('/api/sync-version');
      if (
        res.version &&
        lastSyncVersionRef.current &&
        res.version === lastSyncVersionRef.current
      ) {
        return;
      }
      await refreshData(true);
    } catch {
      // Abaikan error jaringan sementara saat cek sinkronisasi latar belakang
    }
  }, [profileId, profileRole, refreshData]);

  // Muat data awal (hanya jika belum dimuat saat login) + cek sinkronisasi ringan tiap 30 detik
  useEffect(() => {
    if (!profileId || !profileRole) return;
    if (Date.now() - lastBootstrapAtRef.current > 3_000) {
      refreshData(false);
    }

    const pollTimer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void checkBackgroundSync();
      }
    }, 30_000);

    const onFocusOrVisible = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void checkBackgroundSync();
      }
    };

    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);

    return () => {
      clearInterval(pollTimer);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [checkBackgroundSync, profileId, profileRole, refreshData]);

  // Sinkronisasi status Web Push saat login & tangani klik notifikasi Service Worker
  useEffect(() => {
    if (!profileId || !profileRole) return;
    let cancelled = false;

    const runSync = async () => {
      const optedOut = localStorage.getItem('malahotspot_push_opted_out') === 'true';
      if (
        !optedOut &&
        isPushNotificationSupported() &&
        Notification.permission === 'granted'
      ) {
        await syncOrSubscribePush(true).catch(() => false);
      }
      if (!cancelled) {
        await refreshPushState();
      }
    };
    void runSync();

    // Tangani deep-link ?page=...&sender=... saat membuka aplikasi dari notifikasi tertutup
    if (typeof window !== 'undefined' && window.location.search) {
      const params = new URLSearchParams(window.location.search);
      const targetPage = params.get('page') as PageId | null;
      const sender = params.get('sender');
      if (targetPage) {
        if (targetPage === 'pesan' && sender) {
          setNavContextId(sender);
        }
        navigateToPage(targetPage);
        params.delete('page');
        params.delete('sender');
        const cleaned = params.toString();
        const nextUrl = `${window.location.pathname}${cleaned ? `?${cleaned}` : ''}${window.location.hash}`;
        window.history.replaceState({}, '', nextUrl);
      }
    }

    const handleSwMessage = (event: MessageEvent) => {
      const data = event.data as
        | { type?: string; targetPage?: PageId; senderId?: string | null }
        | undefined;
      if (data?.type === 'MALAHOTSPOT_OPEN_NOTIFICATION' && data.targetPage) {
        if (data.targetPage === 'pesan' && data.senderId) {
          setNavContextId(data.senderId);
        }
        navigateToPage(data.targetPage);
      }
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage);
    }

    return () => {
      cancelled = true;
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage);
      }
    };
  }, [navigateToPage, profileId, profileRole, refreshPushState]);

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

  const value = useMemo<AppContextValue>(
    () => ({
      firebaseUser,
      profile,
      authLoading,
      authError,
      needsBootstrapAdmin,
      bootstrapAdminProfile,
      loginWithIdentifier,
      logout,
      clearAuthError,
      theme,
      toggleTheme,
      hintsEnabled,
      setHintsEnabled,
      toggleHints,
      activePage,
      setActivePage: navigateToPage,
      navContextId,
      setNavContextId,
      usersPublic,
      pelanggan,
      odp,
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
      upsertPesanMessage,
      replacePesanMessage,
      removePesanMessage,
      markPesanReadLocal,
      syncPesanOnly,
      upsertPelangganLocal,
      upsertPerangkatLocal,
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
      pushStatus,
      pushBusy,
      enablePushNotifications,
      disablePushNotifications,
      sendTestPushNotification,
    }),
    [
      firebaseUser,
      profile,
      authLoading,
      authError,
      needsBootstrapAdmin,
      bootstrapAdminProfile,
      loginWithIdentifier,
      logout,
      clearAuthError,
      theme,
      toggleTheme,
      hintsEnabled,
      setHintsEnabled,
      toggleHints,
      activePage,
      navigateToPage,
      navContextId,
      usersPublic,
      pelanggan,
      odp,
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
      upsertPesanMessage,
      replacePesanMessage,
      removePesanMessage,
      markPesanReadLocal,
      syncPesanOnly,
      upsertPelangganLocal,
      upsertPerangkatLocal,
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
      pushStatus,
      pushBusy,
      enablePushNotifications,
      disablePushNotifications,
      sendTestPushNotification,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp harus digunakan di dalam AppProvider');
  return ctx;
}

export function useAuthSession(): AuthSessionSlice {
  return useApp();
}

export function useAppUi(): AppUiSlice {
  return useApp();
}

export function useOperationalData(): OperationalDataSlice {
  return useApp();
}

export function useNotificationCenter(): NotificationCenterSlice {
  return useApp();
}
