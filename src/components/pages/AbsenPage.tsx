import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Camera,
  CheckCircle2,
  Clock,
  Edit3,
  Plus,
  QrCode,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiFetch, auth, toFriendlyIndonesianError } from '../../services/firebaseClient';
import {
  formatWitaReadable,
  getCurrentTimeWita,
  getTodayWita,
  resolveSesiWita,
  timestampToDate,
} from '../../utils/wita';
import { ModalShell, PaginationBar, SearchInput, StatusText } from '../ui/DataTableControls';
import type { AbsenHadir, KeteranganAbsen } from '../../types/malahotspot';

interface BarcodeDetectorLike {
  detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
}

function getBarcodeDetectorCtor():
  | (new (opts: { formats: string[] }) => BarcodeDetectorLike)
  | null {
  const w = window as unknown as {
    BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike;
  };
  return typeof w.BarcodeDetector === 'function' ? w.BarcodeDetector : null;
}

export function QrAbsenPage() {
  const { profile, absen, settings, pushToast, setActivePage, refreshData } = useApp();
  const isAdmin = profile?.role === 'admin';

  // Admin QR generator states
  const [qrToken, setQrToken] = useState<string>('');
  const [qrJti, setQrJti] = useState<string>('');
  const [qrImageUrl, setQrImageUrl] = useState<string>('');
  const [countdown, setCountdown] = useState<number>(settings.interval_qr || 30);
  const [secretMode, setSecretMode] = useState<'admin' | 'env' | 'ephemeral'>('ephemeral');
  const [qrLoading, setQrLoading] = useState(false);
  const [qrError, setQrError] = useState<string | null>(null);

  // Admin quick schedule settings
  const [intervalQrInput, setIntervalQrInput] = useState(String(settings.interval_qr));
  const [jamTutupInput, setJamTutupInput] = useState(settings.jam_tutup_absen);
  const [jamBatasSiangInput, setJamBatasSiangInput] = useState(settings.jam_batas_siang);
  const [savingConfig, setSavingConfig] = useState(false);

  // Technician QR scanner states
  const [scannerOpen, setScannerOpen] = useState(false);
  const [manualToken, setManualToken] = useState('');
  const [submittingScan, setSubmittingScan] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanRafRef = useRef<number | null>(null);
  const scanBusyRef = useRef(false);

  useEffect(() => {
    setIntervalQrInput(String(settings.interval_qr));
    setJamTutupInput(settings.jam_tutup_absen);
    setJamBatasSiangInput(settings.jam_batas_siang);
  }, [settings.interval_qr, settings.jam_tutup_absen, settings.jam_batas_siang]);

  const fetchingQrRef = useRef(false);

  const fetchNewQrToken = useCallback(async () => {
    if (!auth.currentUser || !isAdmin || fetchingQrRef.current) return;
    fetchingQrRef.current = true;
    setQrLoading(true);
    setQrError(null);
    try {
      const idToken = await auth.currentUser.getIdToken();
      const resp = await fetch('/api/qr/token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ interval_qr: settings.interval_qr }),
      });
      const data = (await resp.json()) as {
        token?: string;
        jti?: string;
        intervalSec?: number;
        secretMode?: 'admin' | 'env' | 'ephemeral';
        error?: string;
      };
      if (!resp.ok || !data.token || !data.jti) {
        throw new Error(data.error || 'Gagal membuat token QR.');
      }
      const { default: QRCode } = await import('qrcode');
      const dataUrl = await QRCode.toDataURL(data.token, {
        width: 280,
        margin: 2,
        color: { dark: '#0f172a', light: '#ffffff' },
      });
      setQrToken(data.token);
      setQrJti(data.jti);
      setQrImageUrl(dataUrl);
      if (data.secretMode) setSecretMode(data.secretMode);
      setCountdown(data.intervalSec || settings.interval_qr || 30);
    } catch (err) {
      setQrError(err instanceof Error ? err.message : 'Gagal memuat QR Code.');
    } finally {
      fetchingQrRef.current = false;
      setQrLoading(false);
    }
  }, [isAdmin, settings.interval_qr]);

  // Initial QR generation + countdown & auto-rotation for admin
  useEffect(() => {
    if (!isAdmin) return;
    fetchNewQrToken();
  }, [isAdmin, fetchNewQrToken]);

  useEffect(() => {
    if (!isAdmin || !qrJti) return;
    const tick = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          queueMicrotask(() => {
            fetchNewQrToken();
          });
          return settings.interval_qr || 30;
        }
        return prev - 1;
      });
    }, 1000);

    const statusPoll = setInterval(async () => {
      if (!auth.currentUser || fetchingQrRef.current) return;
      try {
        const idToken = await auth.currentUser.getIdToken();
        const resp = await fetch(`/api/qr/status/${encodeURIComponent(qrJti)}`, {
          headers: { Authorization: `Bearer ${idToken}` },
        });
        if (!resp.ok) return;
        const st = (await resp.json()) as { used?: boolean; expired?: boolean };
        if (st.used || st.expired) {
          fetchNewQrToken();
        }
      } catch {
        // Abaikan error polling sementara
      }
    }, 2000);

    return () => {
      clearInterval(tick);
      clearInterval(statusPoll);
    };
  }, [isAdmin, qrJti, fetchNewQrToken, settings.interval_qr]);

  const stopCamera = useCallback(() => {
    if (scanRafRef.current !== null) {
      cancelAnimationFrame(scanRafRef.current);
      scanRafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setScannerOpen(false);
  }, []);

  useEffect(() => {
    return () => {
      if (scanRafRef.current !== null) cancelAnimationFrame(scanRafRef.current);
      if (streamRef.current) streamRef.current.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const submitQrToken = useCallback(
    async (rawToken: string) => {
      if (!profile || !auth.currentUser || scanBusyRef.current) return;
      const cleanToken = rawToken.trim();
      if (!cleanToken) return;

      scanBusyRef.current = true;
      setSubmittingScan(true);
      try {
        const resData = await apiFetch<{
          id: string;
          tanggalWita: string;
          jamWita: string;
          sesi: 'Pagi' | 'Siang';
        }>('/api/absen/qr', {
          method: 'POST',
          body: JSON.stringify({ token: cleanToken }),
        });

        await refreshData(true);
        stopCamera();
        setManualToken('');
        pushToast({
          type: 'success',
          title: 'Absen QR berhasil dicatat',
          description: `${resData.tanggalWita} · Sesi ${resData.sesi} · Jam ${resData.jamWita} WITA`,
        });
      } catch (err) {
        pushToast({
          type: 'error',
          title: 'Gagal mencatat absen QR',
          description: toFriendlyIndonesianError(err),
        });
      } finally {
        scanBusyRef.current = false;
        setSubmittingScan(false);
      }
    },
    [profile, stopCamera, pushToast, refreshData]
  );

  const startScanner = async () => {
    setCameraError(null);
    setScannerOpen(true);

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Browser tidak mendukung akses kamera. Gunakan kolom tempel token QR di bawah.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      const Detector = getBarcodeDetectorCtor();
      if (!Detector) {
        setCameraError(
          'Browser ini belum mendukung pemindai BarcodeDetector bawaan. Silakan gunakan pemindai QR kamera HP lalu tempel token QR ke kolom di bawah.'
        );
        return;
      }

      const detector = new Detector({ formats: ['qr_code'] });
      const loop = async () => {
        if (!videoRef.current || !streamRef.current) return;
        try {
          if (videoRef.current.readyState >= 2 && !scanBusyRef.current) {
            const codes = await detector.detect(videoRef.current);
            const raw = codes[0]?.rawValue;
            if (raw) {
              await submitQrToken(raw);
              return;
            }
          }
        } catch {
          // Lanjutkan frame berikutnya
        }
        scanRafRef.current = requestAnimationFrame(loop);
      };
      scanRafRef.current = requestAnimationFrame(loop);
    } catch {
      setCameraError('Izin kamera ditolak atau kamera tidak ditemukan. Gunakan kolom tempel token QR.');
    }
  };

  const handleSaveScheduleConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !isAdmin) return;
    setSavingConfig(true);
    try {
      const numInterval = Math.max(10, Math.min(300, Number(intervalQrInput) || 30));
      await apiFetch('/api/pengaturan', {
        method: 'PUT',
        body: JSON.stringify({
          interval_qr: String(numInterval),
          jam_tutup_absen: jamTutupInput || '23:59',
          jam_batas_siang: jamBatasSiangInput || '12:00',
        }),
      });
      await refreshData(true);
      pushToast({ type: 'success', title: 'Pengaturan waktu absen & QR disimpan.' });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal menyimpan pengaturan',
        description: toFriendlyIndonesianError(err),
      });
    } finally {
      setSavingConfig(false);
    }
  };

  const todayWita = getTodayWita();
  const todayAbsen = useMemo(() => {
    return absen
      .filter((a) => !a.diarsipkan && a.tanggal === todayWita)
      .sort((a, b) => {
        const ta = timestampToDate(a.created_at)?.getTime() || 0;
        const tb = timestampToDate(b.created_at)?.getTime() || 0;
        if (tb !== ta) return tb - ta;
        return b.jam_masuk.localeCompare(a.jam_masuk);
      });
  }, [absen, todayWita]);

  if (!profile) return null;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Panel QR Utama */}
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          {isAdmin ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    QR Code Absensi Dinamis
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Berlaku 1x pindai · Rotasi otomatis tiap{' '}
                    <span className="font-mono font-semibold">{settings.interval_qr} detik</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={fetchNewQrToken}
                  disabled={qrLoading}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${qrLoading ? 'animate-spin' : ''}`} />
                  Putar QR
                </button>
              </div>

              <div className="flex flex-col items-center justify-center py-4 bg-slate-50 dark:bg-slate-950 rounded-xl border border-slate-200 dark:border-slate-800">
                {qrError ? (
                  <p className="text-xs text-rose-600 px-4 text-center">{qrError}</p>
                ) : qrImageUrl ? (
                  <img
                    src={qrImageUrl}
                    alt="QR Absen Dinamis"
                    className="w-60 h-60 rounded-lg bg-white p-2 border border-slate-200"
                  />
                ) : (
                  <div className="w-60 h-60 flex items-center justify-center text-xs text-slate-400">
                    Membuat QR...
                  </div>
                )}

                <div className="mt-3 flex items-center gap-3 text-xs text-slate-600 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                    <Clock className="w-3.5 h-3.5" />
                    Rotasi dalam {countdown} dtk
                  </span>
                  <span>·</span>
                  <span className="font-mono">{todayWita} WITA</span>
                </div>
                <p className="mt-1.5 text-[11px] text-slate-500">
                  Kunci QR:{' '}
                  {secretMode === 'admin'
                    ? 'Kustom Admin (Pengaturan)'
                    : secretMode === 'env'
                    ? 'Environment Server'
                    : 'Default Sementara'}{' '}
                  ·{' '}
                  <button
                    type="button"
                    onClick={() => setActivePage('pengaturan')}
                    className="text-sky-600 dark:text-sky-400 hover:underline"
                  >
                    Ubah di Pengaturan
                  </button>
                </p>

                {qrToken && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(qrToken);
                      pushToast({ type: 'info', title: 'Token QR disalin ke clipboard (untuk uji cepat).' });
                    }}
                    className="mt-2 text-[11px] text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 underline"
                  >
                    Salin Token Uji
                  </button>
                )}
              </div>

              <form onSubmit={handleSaveScheduleConfig} className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Aturan Sesi & Batas Absen (WITA)
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Interval QR (dtk)</label>
                    <input
                      type="number"
                      min={10}
                      max={300}
                      value={intervalQrInput}
                      onChange={(e) => setIntervalQrInput(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Batas Siang</label>
                    <input
                      type="time"
                      value={jamBatasSiangInput}
                      onChange={(e) => setJamBatasSiangInput(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Jam Tutup</label>
                    <input
                      type="time"
                      value={jamTutupInput}
                      onChange={(e) => setJamTutupInput(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={savingConfig}
                  className="w-full py-2 rounded-lg bg-slate-900 dark:bg-sky-600 text-white text-xs font-medium disabled:opacity-50"
                >
                  {savingConfig ? 'Menyimpan...' : 'Simpan Pengaturan Absen'}
                </button>
              </form>
            </>
          ) : (
            <>
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Absen QR Teknisi
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Pindai QR yang ditampilkan admin untuk mencatat kehadiran sesi saat ini. Batas tutup absen:{' '}
                  <span className="font-mono font-medium">{settings.jam_tutup_absen} WITA</span>.
                </p>
              </div>

              {!scannerOpen ? (
                <button
                  type="button"
                  onClick={startScanner}
                  className="w-full py-3 rounded-xl bg-slate-900 dark:bg-sky-600 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 hover:opacity-95"
                >
                  <Camera className="w-4 h-4" />
                  Pindai QR
                </button>
              ) : (
                <div className="space-y-3">
                  <div className="relative rounded-xl overflow-hidden bg-slate-950 border border-slate-800 aspect-square max-h-72 mx-auto">
                    <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
                    <button
                      type="button"
                      onClick={stopCamera}
                      className="absolute top-2 right-2 p-1.5 rounded-lg bg-slate-900/80 text-white"
                      aria-label="Tutup kamera"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  {cameraError && (
                    <p className="text-xs text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 p-2.5 rounded-lg">
                      {cameraError}
                    </p>
                  )}
                </div>
              )}

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Atau Tempel Token QR
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={manualToken}
                    onChange={(e) => setManualToken(e.target.value)}
                    placeholder="Tempel kode token QR..."
                    className="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <button
                    type="button"
                    disabled={submittingScan || !manualToken.trim()}
                    onClick={() => submitQrToken(manualToken)}
                    className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-sky-600 text-white text-xs font-medium disabled:opacity-50 whitespace-nowrap"
                  >
                    {submittingScan ? 'Memproses...' : 'Kirim'}
                  </button>
                </div>
              </div>

              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => setActivePage('absen_hadir')}
                  className="text-xs text-sky-600 dark:text-sky-400 hover:underline"
                >
                  Butuh catat Izin / Sakit mandiri? Buka halaman Absen Hadir →
                </button>
              </div>
            </>
          )}
        </div>

        {/* Daftar Absen Hari Ini (WITA) */}
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Daftar Absen Hari Ini (WITA)
              </h3>
              <p className="text-xs text-slate-500 font-mono mt-0.5">
                {todayWita} · Sesi saat ini:{' '}
                {resolveSesiWita(getCurrentTimeWita(), settings.jam_batas_siang)}
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
              {todayAbsen.length} catatan
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-950 text-xs text-slate-500">
                <tr>
                  <th className="text-left px-3 py-2.5 font-medium">Teknisi</th>
                  <th className="text-left px-3 py-2.5 font-medium">Sesi</th>
                  <th className="text-left px-3 py-2.5 font-medium">Jam (WITA)</th>
                  <th className="text-left px-3 py-2.5 font-medium">Keterangan</th>
                  <th className="text-left px-3 py-2.5 font-medium">Metode</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {todayAbsen.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-3 py-8 text-center text-slate-500">
                      Belum ada absensi tercatat hari ini ({todayWita}).
                    </td>
                  </tr>
                ) : (
                  todayAbsen.map((item) => (
                    <tr key={item.id}>
                      <td className="px-3 py-2.5 font-medium">{item.teknisi_nama}</td>
                      <td className="px-3 py-2.5 text-xs">{item.sesi}</td>
                      <td className="px-3 py-2.5 font-mono text-xs tabular-nums">{item.jam_masuk}</td>
                      <td className="px-3 py-2.5">
                        <StatusText
                          label={item.keterangan}
                          tone={
                            item.keterangan === 'Hadir'
                              ? 'success'
                              : item.keterangan === 'Izin'
                              ? 'warning'
                              : 'danger'
                          }
                        />
                        {item.alasan && (
                          <p className="text-xs text-slate-500 mt-0.5">{item.alasan}</p>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-xs text-slate-500">{item.metode}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

export function AbsenHadirPage() {
  const { profile, absen, usersPublic, settings, pushToast, setActivePage, refreshData } = useApp();

  const [search, setSearch] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [ketFilter, setKetFilter] = useState('');
  const [metodeFilter, setMetodeFilter] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [page, setPage] = useState(1);

  // Teknisi mandiri form (Izin / Sakit saja)
  const [mandiriModalOpen, setMandiriModalOpen] = useState(false);
  const [mandiriKet, setMandiriKet] = useState<'Izin' | 'Sakit'>('Izin');
  const [mandiriAlasan, setMandiriAlasan] = useState('');
  const [mandiriSaving, setMandiriSaving] = useState(false);

  // Admin Catat / Koreksi Absen
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [editingAbsen, setEditingAbsen] = useState<AbsenHadir | null>(null);
  const [admTeknisiId, setAdmTeknisiId] = useState('');
  const [admTanggal, setAdmTanggal] = useState(getTodayWita());
  const [admJamMasuk, setAdmJamMasuk] = useState(getCurrentTimeWita());
  const [admKeterangan, setAdmKeterangan] = useState<KeteranganAbsen>('Hadir');
  const [admAlasan, setAdmAlasan] = useState('');
  const [admSaving, setAdmSaving] = useState(false);

  const activeStaff = useMemo(() => usersPublic.filter((u) => u.aktif), [usersPublic]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return absen.filter((a) => {
      if (!showArchived && a.diarsipkan) return false;
      if (showArchived && !a.diarsipkan) return false;
      if (dateFilter && a.tanggal !== dateFilter) return false;
      if (ketFilter && a.keterangan !== ketFilter) return false;
      if (metodeFilter && a.metode !== metodeFilter) return false;
      if (!q) return true;
      return (
        a.teknisi_nama.toLowerCase().includes(q) ||
        a.dicatat_oleh_nama.toLowerCase().includes(q) ||
        (a.alasan || '').toLowerCase().includes(q)
      );
    });
  }, [absen, search, showArchived, dateFilter, ketFilter, metodeFilter]);

  if (!profile) return null;
  const isAdmin = profile.role === 'admin';
  const paginated = filtered.slice((page - 1) * 50, page * 50);

  const handleMandiriSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser) return;
    if (!mandiriAlasan.trim()) {
      pushToast({ type: 'error', title: 'Alasan Izin / Sakit wajib diisi.' });
      return;
    }

    setMandiriSaving(true);
    try {
      await apiFetch('/api/absen/mandiri', {
        method: 'POST',
        body: JSON.stringify({
          keterangan: mandiriKet,
          alasan: mandiriAlasan.trim(),
        }),
      });
      await refreshData(true);
      setMandiriModalOpen(false);
      setMandiriAlasan('');
      pushToast({
        type: 'success',
        title: `Catatan ${mandiriKet} berhasil dikirim.`,
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal mencatat absen mandiri',
        description: toFriendlyIndonesianError(err),
      });
    } finally {
      setMandiriSaving(false);
    }
  };

  const openAdminNew = () => {
    setEditingAbsen(null);
    setAdmTeknisiId(activeStaff[0]?.id || profile.id);
    setAdmTanggal(getTodayWita());
    setAdmJamMasuk(getCurrentTimeWita());
    setAdmKeterangan('Hadir');
    setAdmAlasan('');
    setAdminModalOpen(true);
  };

  const openAdminEdit = (item: AbsenHadir) => {
    setEditingAbsen(item);
    setAdmTeknisiId(item.teknisi_id);
    setAdmTanggal(item.tanggal);
    setAdmJamMasuk(item.jam_masuk);
    setAdmKeterangan(item.keterangan);
    setAdmAlasan(item.alasan || '');
    setAdminModalOpen(true);
  };

  const handleAdminSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    if ((admKeterangan === 'Izin' || admKeterangan === 'Sakit') && !admAlasan.trim()) {
      pushToast({ type: 'error', title: 'Alasan wajib diisi untuk Izin atau Sakit.' });
      return;
    }

    const tech = usersPublic.find((u) => u.id === admTeknisiId);
    if (!tech) {
      pushToast({ type: 'error', title: 'Pilih teknisi/staf.' });
      return;
    }

    const sesi = editingAbsen
      ? editingAbsen.sesi
      : resolveSesiWita(admJamMasuk, settings.jam_batas_siang);

    setAdmSaving(true);
    try {
      await apiFetch('/api/absen/admin', {
        method: 'POST',
        body: JSON.stringify({
          teknisi_id: tech.id,
          tanggal: admTanggal,
          sesi,
          jam_masuk: admJamMasuk,
          keterangan: admKeterangan,
          alasan: admKeterangan === 'Hadir' ? null : admAlasan.trim(),
        }),
      });
      await refreshData(true);
      setAdminModalOpen(false);
      pushToast({ type: 'success', title: 'Data absensi berhasil disimpan.' });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal menyimpan absen',
        description: toFriendlyIndonesianError(err),
      });
    } finally {
      setAdmSaving(false);
    }
  };

  const handleToggleArchive = async (item: AbsenHadir) => {
    if (!isAdmin) return;
    try {
      const next = !item.diarsipkan;
      await apiFetch(`/api/absen/${item.id}/archive`, {
        method: 'PATCH',
        body: JSON.stringify({ diarsipkan: next }),
      });
      await refreshData(true);
      pushToast({ type: 'success', title: next ? 'Absen diarsipkan.' : 'Absen dipulihkan.' });
    } catch (err) {
      pushToast({ type: 'error', title: 'Gagal mengubah status arsip', description: toFriendlyIndonesianError(err) });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <SearchInput
            value={search}
            onChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
            placeholder="Cari teknisi, pencatat, atau alasan..."
          />
          <input
            type="date"
            value={dateFilter}
            onChange={(e) => {
              setDateFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          />
          <select
            value={ketFilter}
            onChange={(e) => {
              setKetFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <option value="">Semua Keterangan</option>
            <option value="Hadir">Hadir</option>
            <option value="Izin">Izin</option>
            <option value="Sakit">Sakit</option>
          </select>
          <select
            value={metodeFilter}
            onChange={(e) => {
              setMetodeFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <option value="">Semua Metode</option>
            <option value="QR">QR</option>
            <option value="Tugas">Tugas</option>
            <option value="Admin">Admin</option>
            <option value="Mandiri">Mandiri</option>
          </select>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isAdmin && (
            <button
              type="button"
              onClick={() => setShowArchived((v) => !v)}
              className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700"
            >
              {showArchived ? 'Data Aktif' : 'Data Nonaktif'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setActivePage('qr_absen')}
            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <QrCode className="w-3.5 h-3.5" />
            QR Absen
          </button>
          {!isAdmin && (
            <button
              type="button"
              onClick={() => setMandiriModalOpen(true)}
              className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-sky-600 text-white text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <ShieldAlert className="w-4 h-4" />
              Catat Izin / Sakit
            </button>
          )}
          {isAdmin && (
            <button
              type="button"
              onClick={openAdminNew}
              className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-sky-600 text-white text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Catat / Koreksi Absen
            </button>
          )}
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-950 text-xs text-slate-500">
              <tr>
                <th className="text-left px-4 py-3 font-medium">Teknisi</th>
                <th className="text-left px-4 py-3 font-medium">Tanggal</th>
                <th className="text-left px-4 py-3 font-medium">Sesi</th>
                <th className="text-left px-4 py-3 font-medium">Jam (WITA)</th>
                <th className="text-left px-4 py-3 font-medium">Keterangan</th>
                <th className="text-left px-4 py-3 font-medium">Metode</th>
                <th className="text-left px-4 py-3 font-medium">Dicatat Oleh</th>
                {isAdmin && <th className="text-right px-4 py-3 font-medium">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {paginated.length === 0 ? (
                <tr>
                  <td colSpan={isAdmin ? 8 : 7} className="px-4 py-8 text-center text-slate-500">
                    Tidak ada catatan absensi.
                  </td>
                </tr>
              ) : (
                paginated.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-medium">{a.teknisi_nama}</td>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums">{a.tanggal}</td>
                    <td className="px-4 py-3 text-xs">{a.sesi}</td>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums">{a.jam_masuk}</td>
                    <td className="px-4 py-3">
                      <StatusText
                        label={a.keterangan}
                        tone={
                          a.keterangan === 'Hadir'
                            ? 'success'
                            : a.keterangan === 'Izin'
                            ? 'warning'
                            : 'danger'
                        }
                      />
                      {a.alasan && <p className="text-xs text-slate-500 mt-0.5">{a.alasan}</p>}
                    </td>
                    <td className="px-4 py-3 text-xs">{a.metode}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      <div>{a.dicatat_oleh_nama}</div>
                      <div className="font-mono text-[11px]">{formatWitaReadable(a.updated_at)}</div>
                    </td>
                    {isAdmin && (
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                        {!a.diarsipkan && (
                          <button
                            type="button"
                            onClick={() => openAdminEdit(a)}
                            title="Koreksi absensi"
                            className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleToggleArchive(a)}
                          title={a.diarsipkan ? 'Pulihkan' : 'Arsipkan'}
                          className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          {a.diarsipkan ? (
                            <ArchiveRestore className="w-3.5 h-3.5" />
                          ) : (
                            <Archive className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="px-4 pb-3">
          <PaginationBar page={page} totalItems={filtered.length} onPageChange={setPage} />
        </div>
      </div>

      {/* Modal Teknisi Mandiri (Izin / Sakit saja) */}
      <ModalShell
        open={mandiriModalOpen}
        title="Catat Izin / Sakit Mandiri"
        onClose={() => setMandiriModalOpen(false)}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleMandiriSubmit} className="space-y-4">
          <p className="text-xs text-slate-500">
            Catatan Hadir hanya melalui pindai QR atau pengerjaan tugas. Form ini khusus untuk pengajuan Izin atau Sakit sebelum jam tutup absen ({settings.jam_tutup_absen} WITA).
          </p>
          <div>
            <label className="block text-xs font-medium mb-1">Keterangan *</label>
            <select
              value={mandiriKet}
              onChange={(e) => setMandiriKet(e.target.value as 'Izin' | 'Sakit')}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="Izin">Izin</option>
              <option value="Sakit">Sakit</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Alasan *</label>
            <textarea
              required
              rows={3}
              value={mandiriAlasan}
              onChange={(e) => setMandiriAlasan(e.target.value)}
              placeholder="Tuliskan alasan izin atau kondisi sakit..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setMandiriModalOpen(false)}
              className="px-4 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={mandiriSaving}
              className="px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 dark:bg-sky-600 text-white disabled:opacity-50"
            >
              {mandiriSaving ? 'Mengirim...' : 'Kirim Catatan'}
            </button>
          </div>
        </form>
      </ModalShell>

      {/* Modal Admin Catat / Koreksi Absen */}
      <ModalShell
        open={adminModalOpen}
        title={editingAbsen ? 'Koreksi Absen Teknisi' : 'Catat Absen Manual (Admin)'}
        onClose={() => setAdminModalOpen(false)}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleAdminSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Teknisi / Staf *</label>
              <select
                required
                disabled={Boolean(editingAbsen)}
                value={admTeknisiId}
                onChange={(e) => setAdmTeknisiId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
              >
                {activeStaff.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.nama} ({u.role})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Tanggal (WITA) *</label>
              <input
                type="date"
                required
                disabled={Boolean(editingAbsen)}
                value={admTanggal}
                onChange={(e) => setAdmTanggal(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Jam Masuk (WITA) *</label>
              <input
                type="time"
                required
                value={admJamMasuk}
                onChange={(e) => setAdmJamMasuk(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Sesi otomatis: {resolveSesiWita(admJamMasuk, settings.jam_batas_siang)}
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Keterangan *</label>
              <select
                value={admKeterangan}
                onChange={(e) => setAdmKeterangan(e.target.value as KeteranganAbsen)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="Hadir">Hadir</option>
                <option value="Izin">Izin</option>
                <option value="Sakit">Sakit</option>
              </select>
            </div>
          </div>

          {admKeterangan !== 'Hadir' && (
            <div>
              <label className="block text-xs font-medium mb-1">Alasan *</label>
              <textarea
                required
                rows={2}
                value={admAlasan}
                onChange={(e) => setAdmAlasan(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          )}

          <div className="flex items-center gap-2 text-xs text-slate-500">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              Jika absen sesi tersebut sudah pernah tercatat, data akan dikoreksi tanpa membuat baris duplikat.
            </span>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setAdminModalOpen(false)}
              className="px-4 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={admSaving}
              className="px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 dark:bg-sky-600 text-white disabled:opacity-50"
            >
              {admSaving ? 'Menyimpan...' : 'Simpan Absen'}
            </button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
}
