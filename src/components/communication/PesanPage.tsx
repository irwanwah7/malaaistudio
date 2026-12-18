import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCheck,
  Clock,
  Edit3,
  ImagePlus,
  MessageSquare,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiFetch, toFriendlyIndonesianError } from '../../services/firebaseClient';
import { deleteStoragePhoto, uploadValidatedPhoto, validateImageFile } from '../../services/storageService';
import {
  formatCountdownMmSs,
  formatWitaDate,
  formatWitaDateTime,
  getRemainingEditSeconds,
  getTodayWita,
  getWitaDateObj,
  timestampToMillis,
} from '../../utils/wita';
import type { PesanLangsung, UserPublic } from '../../types/malahotspot';

const MONTH_SHORT_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

function getYesterdayWita(): string {
  const yesterday = getWitaDateObj(new Date(Date.now() - 24 * 60 * 60 * 1000));
  const y = yesterday.getUTCFullYear();
  const m = String(yesterday.getUTCMonth() + 1).padStart(2, '0');
  const d = String(yesterday.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatWitaChatDateLabel(dateKey: string): string {
  if (!dateKey || dateKey === '-') return '';
  if (dateKey === getTodayWita()) return 'Hari ini';
  if (dateKey === getYesterdayWita()) return 'Kemarin';
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  return `${String(d).padStart(2, '0')} ${MONTH_SHORT_ID[m - 1] || m} ${y}`;
}

function formatWitaShortTime(ts: PesanLangsung['created_at']): string {
  const dt = formatWitaDateTime(ts);
  if (dt === '-') return '';
  return dt.slice(11, 16);
}

function formatPeerListTime(ts: PesanLangsung['created_at']): string {
  const dateKey = formatWitaDate(ts);
  if (dateKey === '-') return '';
  if (dateKey === getTodayWita()) return formatWitaShortTime(ts);
  if (dateKey === getYesterdayWita()) return 'Kemarin';
  const [y, m, d] = dateKey.split('-');
  if (!y || !m || !d) return dateKey;
  return `${d}/${m}/${y.slice(-2)}`;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function getAvatarColorClass(peer: UserPublic): string {
  if (peer.role === 'admin') {
    return 'bg-emerald-700 text-white dark:bg-emerald-600';
  }
  const palette = [
    'bg-sky-700 text-white dark:bg-sky-600',
    'bg-teal-700 text-white dark:bg-teal-600',
    'bg-indigo-700 text-white dark:bg-indigo-600',
    'bg-amber-700 text-white dark:bg-amber-600',
  ];
  let hash = 0;
  for (let i = 0; i < peer.id.length; i++) {
    hash = (hash * 31 + peer.id.charCodeAt(i)) >>> 0;
  }
  return palette[hash % palette.length];
}

export function PesanPage() {
  const {
    profile,
    usersPublic,
    pesan,
    pushToast,
    markLocalMutation,
    navContextId,
    setNavContextId,
    setActiveChatPeerId,
    upsertPesanMessage,
    replacePesanMessage,
    removePesanMessage,
    markPesanReadLocal,
    syncPesanOnly,
  } = useApp();

  const [selectedUserId, setSelectedUserId] = useState<string>('');
  const [mobileShowChat, setMobileShowChat] = useState(false);
  const [contactSearch, setContactSearch] = useState('');
  const [isi, setIsi] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(50);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const markedReadIdsRef = useRef<Set<string>>(new Set());
  const messagesScrollRef = useRef<HTMLDivElement | null>(null);
  const prevThreadInfoRef = useRef<{ percakapanId: string; lastMsgId: string | null }>({
    percakapanId: '',
    lastMsgId: null,
  });

  useEffect(() => {
    if (!photoFile) {
      setPhotoPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(photoFile);
    setPhotoPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [photoFile]);

  const peerSummaries = useMemo(() => {
    if (!profile) return [];
    const activePeers = usersPublic.filter((u) => u.id !== profile.id && u.aktif);

    const summaries = activePeers.map((peer) => {
      const convId = [profile.id, peer.id].sort().join('__');
      let latestMsg: PesanLangsung | null = null;
      let latestTs = 0;
      let unreadCount = 0;

      for (const m of pesan) {
        if (m.percakapan_id !== convId) continue;
        const ts = timestampToMillis(m.created_at);
        if (ts >= latestTs) {
          latestTs = ts;
          latestMsg = m;
        }
        if (m.pengirim_id === peer.id && m.penerima_id === profile.id && !m.dibaca_pada) {
          unreadCount += 1;
        }
      }

      return {
        peer,
        convId,
        latestMsg,
        latestTs,
        unreadCount,
      };
    });

    return summaries.sort((a, b) => {
      if (a.latestTs !== b.latestTs) return b.latestTs - a.latestTs;
      return a.peer.nama.localeCompare(b.peer.nama, 'id');
    });
  }, [pesan, profile, usersPublic]);

  const filteredPeerSummaries = useMemo(() => {
    const q = contactSearch.trim().toLowerCase();
    if (!q) return peerSummaries;
    return peerSummaries.filter(
      ({ peer }) =>
        peer.nama.toLowerCase().includes(q) ||
        (peer.role === 'admin' ? 'admin' : 'teknisi').includes(q)
    );
  }, [contactSearch, peerSummaries]);

  useEffect(() => {
    if (navContextId && peerSummaries.some((s) => s.peer.id === navContextId)) {
      setSelectedUserId(navContextId);
      setMobileShowChat(true);
      setVisibleLimit(50);
      setNavContextId(null);
      return;
    }
    if (!selectedUserId && peerSummaries.length > 0) {
      const withUnread = peerSummaries.find((s) => s.unreadCount > 0);
      setSelectedUserId((withUnread ?? peerSummaries[0]).peer.id);
    }
  }, [navContextId, peerSummaries, selectedUserId, setNavContextId]);

  useEffect(() => {
    setActiveChatPeerId(selectedUserId || null);
    return () => {
      setActiveChatPeerId(null);
    };
  }, [selectedUserId, setActiveChatPeerId]);

  const selectedPeer = peerSummaries.find((s) => s.peer.id === selectedUserId)?.peer || null;
  const percakapanId =
    profile && selectedPeer ? [profile.id, selectedPeer.id].sort().join('__') : '';

  const threadMessages = useMemo(() => {
    if (!percakapanId) return [];
    return pesan
      .filter((m) => m.percakapan_id === percakapanId)
      .sort((a, b) => timestampToMillis(a.created_at) - timestampToMillis(b.created_at));
  }, [percakapanId, pesan]);

  const displayedMessages = threadMessages.slice(Math.max(0, threadMessages.length - visibleLimit));

  const hasEditableMessage = useMemo(
    () =>
      Boolean(
        profile &&
          displayedMessages.some(
            (m) => m.pengirim_id === profile.id && getRemainingEditSeconds(m.created_at, 10) > 0
          )
      ),
    [displayedMessages, profile]
  );

  useEffect(() => {
    if (!hasEditableMessage) return;
    const t = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [hasEditableMessage]);

  useEffect(() => {
    if (!lightboxUrl) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxUrl(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [lightboxUrl]);

  // Auto-scroll ke pesan terbawah saat membuka thread baru atau ada pesan baru
  useEffect(() => {
    const el = messagesScrollRef.current;
    if (!el) return;
    const lastId = displayedMessages[displayedMessages.length - 1]?.id ?? null;
    const prev = prevThreadInfoRef.current;
    if (prev.percakapanId !== percakapanId || prev.lastMsgId !== lastId) {
      el.scrollTop = el.scrollHeight;
      prevThreadInfoRef.current = { percakapanId, lastMsgId: lastId };
    }
  }, [displayedMessages, percakapanId, mobileShowChat]);

  // Polling cepat khusus pesan tiap 5 detik saat layar Obrolan terbuka
  useEffect(() => {
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void syncPesanOnly();
      }
    }, 5_000);
    return () => clearInterval(timer);
  }, [syncPesanOnly]);

  // Tandai pesan masuk sebagai dibaca otomatis saat thread terbuka (tanpa memuat ulang seluruh database)
  useEffect(() => {
    if (!profile || !percakapanId) return;
    const unread = threadMessages.filter(
      (m) =>
        m.penerima_id === profile.id &&
        !m.dibaca_pada &&
        !m.id.startsWith('temp_') &&
        !markedReadIdsRef.current.has(m.id)
    );
    if (unread.length === 0) return;

    const ids = unread.map((m) => m.id);
    ids.forEach((id) => markedReadIdsRef.current.add(id));
    markPesanReadLocal(ids, new Date().toISOString());

    apiFetch('/api/pesan/mark-read', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    }).catch(() => {
      ids.forEach((id) => markedReadIdsRef.current.delete(id));
    });
  }, [markPesanReadLocal, percakapanId, profile, threadMessages]);

  if (!profile) return null;

  const submitMessage = async () => {
    const textToSend = isi.trim();
    const fileToSend = photoFile;
    if (!selectedPeer || (!textToSend && !fileToSend)) return;

    const targetPeer = selectedPeer;
    const convId = percakapanId;
    const tempId = `temp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const nowIso = new Date().toISOString();
    const localPreview = fileToSend ? URL.createObjectURL(fileToSend) : null;

    // Bersihkan input dan tampilkan gelembung pesan seketika (Optimistic UI)
    setIsi('');
    setPhotoFile(null);
    markLocalMutation('pesan:*');
    upsertPesanMessage({
      id: tempId,
      percakapan_id: convId,
      partisipan_ids: [profile.id, targetPeer.id].sort(),
      pengirim_id: profile.id,
      pengirim_nama: profile.nama,
      penerima_id: targetPeer.id,
      penerima_nama: targetPeer.nama,
      isi: textToSend,
      foto: localPreview,
      foto_path: null,
      dibaca_pada: null,
      created_at: nowIso,
      updated_at: nowIso,
    });

    try {
      let foto: string | null = null;
      let foto_path: string | null = null;
      if (fileToSend) {
        const up = await uploadValidatedPhoto('pesan', convId, fileToSend);
        foto = up.url;
        foto_path = up.path;
      }

      const res = await apiFetch<{ id: string; message?: PesanLangsung }>('/api/pesan', {
        method: 'POST',
        body: JSON.stringify({
          penerima_id: targetPeer.id,
          isi: textToSend,
          foto,
          foto_path,
        }),
      });

      if (res.message && res.message.id) {
        replacePesanMessage(tempId, res.message);
      } else {
        removePesanMessage(tempId);
        await syncPesanOnly();
      }
    } catch (err) {
      removePesanMessage(tempId);
      setIsi((prev) => (prev ? prev : textToSend));
      pushToast({
        type: 'error',
        title: 'Gagal mengirim pesan',
        description: toFriendlyIndonesianError(err),
      });
    } finally {
      if (localPreview) {
        URL.revokeObjectURL(localPreview);
      }
    }
  };

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    void submitMessage();
  };

  const handleSaveEdit = async (m: PesanLangsung) => {
    const trimmed = editText.trim();
    if (!trimmed) return;
    const previousIsi = m.isi;
    upsertPesanMessage({ ...m, isi: trimmed, updated_at: new Date().toISOString() });
    setEditingId(null);
    try {
      await apiFetch(`/api/pesan/${m.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isi: trimmed }),
      });
    } catch (err) {
      upsertPesanMessage({ ...m, isi: previousIsi });
      pushToast({
        type: 'error',
        title: 'Gagal mengedit pesan',
        description: toFriendlyIndonesianError(err),
      });
    }
  };

  const handleDelete = async (m: PesanLangsung) => {
    removePesanMessage(m.id);
    try {
      const res = await apiFetch<{ ok: boolean; foto_path?: string | null }>(`/api/pesan/${m.id}`, {
        method: 'DELETE',
      });
      await deleteStoragePhoto(res.foto_path || m.foto_path);
    } catch (err) {
      upsertPesanMessage(m);
      pushToast({
        type: 'error',
        title: 'Gagal menghapus pesan',
        description: toFriendlyIndonesianError(err),
      });
    }
  };

  void tick;
  const textareaRows = Math.min(4, Math.max(1, isi.split('\n').length));

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex h-[calc(100vh-7.5rem)] lg:h-[calc(100vh-8.5rem)] min-h-[500px]">
      {/* Panel Kiri: Daftar Chat (Model WhatsApp) */}
      <aside
        className={`${
          mobileShowChat ? 'hidden md:flex' : 'flex'
        } w-full md:w-[320px] lg:w-[340px] shrink-0 border-r border-slate-200 dark:border-slate-800 flex-col bg-white dark:bg-slate-900`}
      >
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 space-y-2.5 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Obrolan Tim
            </h3>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {peerSummaries.length} kontak
            </span>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={contactSearch}
              onChange={(e) => setContactSearch(e.target.value)}
              placeholder="Cari nama atau role..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-transparent focus:border-emerald-500 focus:bg-white dark:focus:bg-slate-950 focus:outline-none text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
          {filteredPeerSummaries.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-slate-500">
              {peerSummaries.length === 0
                ? 'Belum ada rekan kerja aktif lainnya.'
                : 'Tidak ada kontak yang cocok dengan pencarian.'}
            </div>
          ) : (
            filteredPeerSummaries.map(({ peer, latestMsg, unreadCount }) => {
              const active = peer.id === selectedUserId;
              const isLastMine = latestMsg?.pengirim_id === profile.id;
              const previewText = latestMsg
                ? latestMsg.foto && !latestMsg.isi
                  ? 'Foto'
                  : latestMsg.foto
                  ? `Foto · ${latestMsg.isi}`
                  : latestMsg.isi
                : peer.role === 'admin'
                ? 'Administrator'
                : 'Teknisi Lapangan';

              return (
                <button
                  key={peer.id}
                  type="button"
                  onClick={() => {
                    setSelectedUserId(peer.id);
                    setMobileShowChat(true);
                    setVisibleLimit(50);
                    setEditingId(null);
                  }}
                  className={`w-full text-left px-3.5 py-3 min-h-[64px] flex items-center gap-3 transition-colors ${
                    active
                      ? 'bg-emerald-50/90 dark:bg-slate-800'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div
                    className={`w-10 h-10 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${getAvatarColorClass(
                      peer
                    )}`}
                  >
                    {getInitials(peer.nama)}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {peer.nama}
                      </p>
                      {latestMsg && (
                        <span
                          className={`text-[11px] font-mono tabular-nums shrink-0 ${
                            unreadCount > 0
                              ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                              : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          {formatPeerListTime(latestMsg.created_at)}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 mt-0.5">
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate flex items-center gap-1 min-w-0">
                        {isLastMine && latestMsg && (
                          latestMsg.dibaca_pada ? (
                            <CheckCheck className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                          ) : (
                            <Check className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          )
                        )}
                        <span className="truncate">{previewText}</span>
                      </p>

                      {unreadCount > 0 && (
                        <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-emerald-600 text-white text-[11px] font-mono font-semibold flex items-center justify-center tabular-nums shrink-0">
                          {unreadCount > 99 ? '99+' : unreadCount}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Panel Kanan: Ruang Percakapan (Model WhatsApp) */}
      <section
        className={`${
          mobileShowChat ? 'flex' : 'hidden md:flex'
        } flex-1 flex-col min-w-0 bg-[#efeae2] dark:bg-[#0b141a]`}
      >
        {selectedPeer ? (
          <>
            {/* Header Chat */}
            <div className="h-14 px-3 sm:px-4 bg-[#f0f2f5] dark:bg-[#202c33] border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => setMobileShowChat(false)}
                  aria-label="Kembali ke daftar chat"
                  className="md:hidden min-w-[40px] min-h-[40px] -ml-1 rounded-full flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 shrink-0"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <div
                  className={`w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${getAvatarColorClass(
                    selectedPeer
                  )}`}
                >
                  {getInitials(selectedPeer.nama)}
                </div>
                <div className="min-w-0">
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {selectedPeer.nama}
                  </h4>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {selectedPeer.role === 'admin' ? 'Administrator' : 'Teknisi'} · Edit/hapus 10 menit
                  </p>
                </div>
              </div>

              {threadMessages.length > visibleLimit && (
                <button
                  type="button"
                  onClick={() => setVisibleLimit((v) => v + 50)}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100/60 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  Muat 50 lama
                </button>
              )}
            </div>

            {/* Area Gelembung Pesan */}
            <div
              ref={messagesScrollRef}
              className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 space-y-1"
            >
              {displayedMessages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center px-4 py-10">
                  <div className="bg-white/90 dark:bg-[#202c33]/95 border border-slate-200/80 dark:border-slate-700/60 rounded-xl px-5 py-4 max-w-xs space-y-1.5 shadow-xs">
                    <MessageSquare className="w-6 h-6 text-emerald-600 dark:text-emerald-400 mx-auto" />
                    <p className="text-xs font-medium text-slate-800 dark:text-slate-200">
                      Belum ada percakapan dengan {selectedPeer.nama}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Tulis pesan atau kirim foto lapangan melalui kolom di bawah.
                    </p>
                  </div>
                </div>
              ) : (
                displayedMessages.map((m, idx) => {
                  const isMine = m.pengirim_id === profile.id;
                  const remainSec = isMine ? getRemainingEditSeconds(m.created_at, 10) : 0;
                  const curDateKey = formatWitaDate(m.created_at);
                  const prevMsg = idx > 0 ? displayedMessages[idx - 1] : null;
                  const prevDateKey = prevMsg ? formatWitaDate(prevMsg.created_at) : null;
                  const showDateDivider = curDateKey !== prevDateKey;
                  const isGroupStart =
                    showDateDivider || !prevMsg || prevMsg.pengirim_id !== m.pengirim_id;

                  return (
                    <React.Fragment key={m.id}>
                      {showDateDivider && (
                        <div className="flex justify-center py-2">
                          <span className="px-3 py-1 rounded-lg bg-white/90 dark:bg-[#182229] text-[11px] font-medium text-slate-600 dark:text-slate-300 shadow-xs">
                            {formatWitaChatDateLabel(curDateKey)}
                          </span>
                        </div>
                      )}

                      <div
                        className={`flex ${isMine ? 'justify-end' : 'justify-start'} ${
                          isGroupStart ? 'pt-2' : 'pt-0.5'
                        }`}
                      >
                        <div
                          className={`group max-w-[84%] sm:max-w-[70%] rounded-xl px-3 py-2 shadow-xs space-y-1 ${
                            isMine
                              ? `bg-[#d9fdd3] text-slate-900 dark:bg-[#005c4b] dark:text-slate-100 ${
                                  isGroupStart ? 'rounded-tr-xs' : ''
                                }`
                              : `bg-white text-slate-900 dark:bg-[#202c33] dark:text-slate-100 ${
                                  isGroupStart ? 'rounded-tl-xs' : ''
                                }`
                          }`}
                        >
                          {m.foto && (
                            <button
                              type="button"
                              onClick={() => setLightboxUrl(m.foto!)}
                              className="block rounded-lg overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                            >
                              <img
                                src={m.foto}
                                alt="Lampiran foto pesan"
                                referrerPolicy="no-referrer"
                                className="max-h-64 w-auto rounded-lg object-cover"
                              />
                            </button>
                          )}

                          {editingId === m.id ? (
                            <div className="flex flex-wrap items-center gap-2 pt-0.5">
                              <input
                                type="text"
                                value={editText}
                                onChange={(e) => setEditText(e.target.value)}
                                className="flex-1 min-w-[160px] px-2.5 py-1.5 text-xs rounded-md bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700"
                              />
                              <button
                                type="button"
                                onClick={() => handleSaveEdit(m)}
                                className="px-2.5 py-1 rounded bg-emerald-600 text-white text-xs font-medium"
                              >
                                Simpan
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="px-2 py-1 text-xs text-slate-600 dark:text-slate-300"
                              >
                                Batal
                              </button>
                            </div>
                          ) : (
                            m.isi && (
                              <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                                {m.isi}
                              </p>
                            )
                          )}

                          <div
                            className={`flex items-center justify-end gap-1.5 text-[11px] font-mono tabular-nums ${
                              isMine
                                ? 'text-slate-600/80 dark:text-emerald-100/75'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {isMine && !m.id.startsWith('temp_') && remainSec > 0 && (
                              <span className="inline-flex items-center gap-1 mr-1">
                                <span className="text-[10px] opacity-75">
                                  {formatCountdownMmSs(remainSec)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingId(m.id);
                                    setEditText(m.isi);
                                  }}
                                  title="Edit pesan"
                                  className="p-1 rounded hover:bg-black/10 dark:hover:bg-white/10"
                                >
                                  <Edit3 className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDelete(m)}
                                  title="Hapus pesan"
                                  className="p-1 rounded hover:bg-rose-500/15 hover:text-rose-600 dark:hover:text-rose-300"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </span>
                            )}
                            <span>{formatWitaShortTime(m.created_at)}</span>
                            {isMine &&
                              (m.id.startsWith('temp_') ? (
                                <Clock className="w-3 h-3 opacity-65" aria-label="Mengirim" />
                              ) : m.dibaca_pada ? (
                                <CheckCheck
                                  className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400"
                                  aria-label="Sudah dibaca"
                                />
                              ) : (
                                <Check className="w-3.5 h-3.5 opacity-75" aria-label="Terkirim" />
                              ))}
                          </div>
                        </div>
                      </div>
                    </React.Fragment>
                  );
                })
              )}
            </div>

            {/* Pratinjau Foto Sebelum Dikirim */}
            {photoFile && photoPreviewUrl && (
              <div className="px-3 sm:px-4 py-2 bg-[#f0f2f5] dark:bg-[#202c33] border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  <img
                    src={photoPreviewUrl}
                    alt="Pratinjau foto akan dikirim"
                    className="w-12 h-12 rounded-lg object-cover border border-slate-300 dark:border-slate-700 shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                      {photoFile.name}
                    </p>
                    <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                      {(photoFile.size / 1024).toFixed(0)} KB · Siap dikirim
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPhotoFile(null)}
                  aria-label="Batalkan foto"
                  className="min-w-[36px] min-h-[36px] rounded-full flex items-center justify-center text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Bar Input Pesan Bawah (Model WhatsApp) */}
            <form
              onSubmit={handleSend}
              className="px-2.5 sm:px-4 py-2.5 bg-[#f0f2f5] dark:bg-[#202c33] border-t border-slate-200 dark:border-slate-800 flex items-end gap-2 shrink-0"
            >
              <label
                title="Lampirkan foto"
                className="min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-700 cursor-pointer shrink-0 transition-colors"
              >
                <ImagePlus className="w-5 h-5" />
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (!f) return;
                    try {
                      validateImageFile(f);
                      setPhotoFile(f);
                    } catch (err) {
                      pushToast({
                        type: 'error',
                        title: err instanceof Error ? err.message : 'Foto tidak valid',
                      });
                    }
                  }}
                />
              </label>

              <textarea
                rows={textareaRows}
                value={isi}
                onChange={(e) => setIsi(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void submitMessage();
                  }
                }}
                placeholder={`Ketik pesan untuk ${selectedPeer.nama}...`}
                className="flex-1 min-w-0 px-4 py-2.5 text-sm rounded-2xl bg-white dark:bg-[#2a3942] border border-slate-200/80 dark:border-slate-700/60 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 resize-none leading-snug"
              />

              <button
                type="submit"
                disabled={!isi.trim() && !photoFile}
                aria-label="Kirim pesan"
                className="min-w-[44px] min-h-[44px] rounded-full bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center disabled:opacity-40 transition-colors shrink-0"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-2">
            <div className="w-14 h-14 rounded-full bg-white/80 dark:bg-slate-800/80 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
              <MessageSquare className="w-7 h-7" />
            </div>
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              Pesan Langsung Malahotspot
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs">
              Pilih rekan kerja di daftar obrolan sebelah kiri untuk mulai berkirim pesan dan foto lapangan.
            </p>
          </div>
        )}
      </section>

      {/* Lightbox Foto Pesan */}
      {lightboxUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setLightboxUrl(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxUrl(null)}
            aria-label="Tutup pratinjau foto"
            className="absolute top-4 right-4 min-w-[44px] min-h-[44px] rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxUrl}
            alt="Foto ukuran penuh"
            referrerPolicy="no-referrer"
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[88vh] rounded-lg object-contain"
          />
        </div>
      )}
    </div>
  );
}
