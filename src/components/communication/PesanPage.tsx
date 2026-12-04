import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, CheckCheck, Edit3, Paperclip, Send, Trash2 } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiFetch, toFriendlyIndonesianError } from '../../services/firebaseClient';
import { deleteStoragePhoto, uploadValidatedPhoto, validateImageFile } from '../../services/storageService';
import {
  formatCountdownMmSs,
  formatWitaReadable,
  getRemainingEditSeconds,
  timestampToMillis,
} from '../../utils/wita';
import type { PesanLangsung } from '../../types/malahotspot';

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
    refreshData,
  } = useApp();
  const [selectedUserId, setSelectedUserId] = useState<string>('');
  const [isi, setIsi] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(50);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [tick, setTick] = useState(0);
  const markedReadIdsRef = useRef<Set<string>>(new Set());

  const peers = useMemo(() => {
    if (!profile) return [];
    return usersPublic
      .filter((u) => u.id !== profile.id && u.aktif)
      .sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
  }, [profile, usersPublic]);

  useEffect(() => {
    if (navContextId && peers.some((p) => p.id === navContextId)) {
      setSelectedUserId(navContextId);
      setVisibleLimit(50);
      setNavContextId(null);
      return;
    }
    if (!selectedUserId && peers.length > 0) {
      const peerWithUnread = peers.find((peer) =>
        pesan.some((m) => m.pengirim_id === peer.id && m.penerima_id === profile?.id && !m.dibaca_pada)
      );
      setSelectedUserId((peerWithUnread ?? peers[0]).id);
    }
  }, [navContextId, peers, pesan, profile?.id, selectedUserId, setNavContextId]);

  useEffect(() => {
    setActiveChatPeerId(selectedUserId || null);
    return () => {
      setActiveChatPeerId(null);
    };
  }, [selectedUserId, setActiveChatPeerId]);

  const selectedPeer = peers.find((p) => p.id === selectedUserId) || null;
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

  // Tandai pesan masuk sebagai dibaca otomatis saat thread terbuka (maksimal sekali per pesan)
  useEffect(() => {
    if (!profile || !percakapanId) return;
    const unread = threadMessages.filter(
      (m) =>
        m.penerima_id === profile.id &&
        !m.dibaca_pada &&
        !markedReadIdsRef.current.has(m.id)
    );
    if (unread.length === 0) return;

    const ids = unread.map((m) => m.id);
    ids.forEach((id) => markedReadIdsRef.current.add(id));
    apiFetch('/api/pesan/mark-read', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    })
      .then(() => refreshData(true))
      .catch(() => {
        ids.forEach((id) => markedReadIdsRef.current.delete(id));
      });
  }, [percakapanId, profile, threadMessages, refreshData]);

  if (!profile) return null;

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPeer || (!isi.trim() && !photoFile)) return;
    setSending(true);
    try {
      markLocalMutation('pesan:*');
      let foto: string | null = null;
      let foto_path: string | null = null;
      if (photoFile) {
        const up = await uploadValidatedPhoto('pesan', percakapanId, photoFile);
        foto = up.url;
        foto_path = up.path;
      }

      await apiFetch('/api/pesan', {
        method: 'POST',
        body: JSON.stringify({
          penerima_id: selectedPeer.id,
          isi: isi.trim(),
          foto,
          foto_path,
        }),
      });

      await refreshData(true);
      setIsi('');
      setPhotoFile(null);
    } catch (err) {
      pushToast({ type: 'error', title: 'Gagal mengirim pesan', description: toFriendlyIndonesianError(err) });
    } finally {
      setSending(false);
    }
  };

  const handleSaveEdit = async (m: PesanLangsung) => {
    if (!editText.trim()) return;
    try {
      await apiFetch(`/api/pesan/${m.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isi: editText.trim() }),
      });
      await refreshData(true);
      setEditingId(null);
    } catch (err) {
      pushToast({ type: 'error', title: 'Gagal mengedit pesan', description: toFriendlyIndonesianError(err) });
    }
  };

  const handleDelete = async (m: PesanLangsung) => {
    try {
      const res = await apiFetch<{ ok: boolean; foto_path?: string | null }>(`/api/pesan/${m.id}`, {
        method: 'DELETE',
      });
      await deleteStoragePhoto(res.foto_path || m.foto_path);
      await refreshData(true);
    } catch (err) {
      pushToast({ type: 'error', title: 'Gagal menghapus pesan', description: toFriendlyIndonesianError(err) });
    }
  };

  void tick;

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden grid grid-cols-1 md:grid-cols-3 min-h-[540px]">
      {/* Daftar Kontak */}
      <div className="border-b md:border-b-0 md:border-r border-slate-200 dark:border-slate-800 p-3 space-y-1.5">
        <p className="px-2 py-1 text-xs font-semibold text-slate-500">Daftar Rekan Kerja</p>
        {peers.length === 0 ? (
          <p className="px-2 py-4 text-xs text-slate-500">Belum ada pengguna aktif lain.</p>
        ) : (
          peers.map((peer) => {
            const unreadCount = pesan.filter(
              (m) => m.pengirim_id === peer.id && m.penerima_id === profile.id && !m.dibaca_pada
            ).length;
            const active = peer.id === selectedUserId;
            return (
              <button
                key={peer.id}
                type="button"
                onClick={() => {
                  setSelectedUserId(peer.id);
                  setVisibleLimit(50);
                }}
                className={`w-full text-left px-3 py-2.5 rounded-lg flex items-center justify-between gap-2 transition-colors ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-sky-600'
                    : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium truncate">{peer.nama}</p>
                  <p className={`text-xs ${active ? 'text-white/80' : 'text-slate-500'}`}>
                    {peer.role === 'admin' ? 'Admin' : 'Teknisi'}
                  </p>
                </div>
                {unreadCount > 0 && (
                  <span className="px-1.5 py-0.5 text-xs font-mono rounded bg-rose-600 text-white tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>
            );
          })
        )}
      </div>

      {/* Thread Percakapan */}
      <div className="md:col-span-2 flex flex-col">
        {selectedPeer ? (
          <>
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold">{selectedPeer.nama}</h3>
                <p className="text-xs text-slate-500">
                  {selectedPeer.role === 'admin' ? 'Administrator' : 'Teknisi'} · Edit/hapus pesan 10 menit
                </p>
              </div>
              {threadMessages.length > visibleLimit && (
                <button
                  type="button"
                  onClick={() => setVisibleLimit((v) => v + 50)}
                  className="text-xs text-sky-600 dark:text-sky-400 hover:underline"
                >
                  Muat 50 pesan sebelumnya
                </button>
              )}
            </div>

            <div className="flex-1 p-4 space-y-3 overflow-y-auto max-h-[420px]">
              {displayedMessages.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-8">
                  Belum ada pesan dalam percakapan ini. Mulai kirim pesan di bawah.
                </p>
              ) : (
                displayedMessages.map((m) => {
                  const isMine = m.pengirim_id === profile.id;
                  const remainSec = isMine ? getRemainingEditSeconds(m.created_at, 10) : 0;
                  return (
                    <div
                      key={m.id}
                      className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                    >
                      <div
                        className={`max-w-[85%] rounded-xl px-3.5 py-2.5 space-y-1.5 border ${
                          isMine
                            ? 'bg-slate-900 text-white border-slate-900 dark:bg-sky-700 dark:border-sky-600'
                            : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {editingId === m.id ? (
                          <div className="flex gap-2">
                            <input
                              type="text"
                              value={editText}
                              onChange={(e) => setEditText(e.target.value)}
                              className="px-2 py-1 text-xs rounded bg-white text-slate-900"
                            />
                            <button
                              type="button"
                              onClick={() => handleSaveEdit(m)}
                              className="text-xs underline"
                            >
                              Simpan
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="text-xs opacity-75"
                            >
                              Batal
                            </button>
                          </div>
                        ) : (
                          <p className="text-sm whitespace-pre-wrap">{m.isi}</p>
                        )}

                        {m.foto && (
                          <a href={m.foto} target="_blank" rel="noopener noreferrer" className="block">
                            <img
                              src={m.foto}
                              alt="Lampiran pesan"
                              referrerPolicy="no-referrer"
                              className="max-h-44 rounded-lg object-cover"
                            />
                          </a>
                        )}

                        <div
                          className={`flex items-center justify-end gap-2 text-[11px] font-mono ${
                            isMine ? 'text-white/75' : 'text-slate-500'
                          }`}
                        >
                          <span>{formatWitaReadable(m.created_at)}</span>
                          {isMine && (
                            <>
                              {m.dibaca_pada ? (
                                <CheckCheck className="w-3.5 h-3.5 text-sky-300" />
                              ) : (
                                <Check className="w-3.5 h-3.5" />
                              )}
                              {remainSec > 0 && (
                                <>
                                  <span>{formatCountdownMmSs(remainSec)}</span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingId(m.id);
                                      setEditText(m.isi);
                                    }}
                                    title="Edit pesan"
                                  >
                                    <Edit3 className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDelete(m)}
                                    title="Hapus pesan"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <form
              onSubmit={handleSend}
              className="p-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap gap-2"
            >
              <input
                type="text"
                value={isi}
                onChange={(e) => setIsi(e.target.value)}
                placeholder={`Kirim pesan ke ${selectedPeer.nama}...`}
                className="flex-1 min-w-[180px] px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <label className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs cursor-pointer inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800">
                <Paperclip className="w-3.5 h-3.5" />
                <span>{photoFile ? photoFile.name.slice(0, 10) : 'Foto'}</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    try {
                      validateImageFile(f);
                      setPhotoFile(f);
                    } catch (err) {
                      pushToast({ type: 'error', title: err instanceof Error ? err.message : 'Foto tidak valid' });
                    }
                  }}
                />
              </label>
              <button
                type="submit"
                disabled={sending || (!isi.trim() && !photoFile)}
                className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-sky-600 text-white text-sm font-medium inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                Kirim
              </button>
            </form>
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center p-6 text-sm text-slate-500">
            Pilih rekan kerja di sebelah kiri untuk membuka percakapan.
          </div>
        )}
      </div>
    </div>
  );
}
