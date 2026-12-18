import React, { useCallback, useEffect, useState } from 'react';
import { Edit3, Paperclip, Send, Trash2 } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiFetch, toFriendlyIndonesianError } from '../../services/firebaseClient';
import { deleteStoragePhoto, uploadValidatedPhoto, validateImageFile } from '../../services/storageService';
import { sanitizeSafeHref } from '../../utils/mapsLinks';
import { formatCountdownMmSs, formatWitaReadable, getRemainingEditSeconds } from '../../utils/wita';
import type { KomentarTugas, ModulKomentar } from '../../types/malahotspot';

export function TaskCommentsPanel({
  modul,
  referensiId,
  teknisiTerkaitIds,
}: {
  modul: ModulKomentar;
  referensiId: string;
  teknisiTerkaitIds: string[];
}) {
  const { profile, pushToast } = useApp();
  const [comments, setComments] = useState<KomentarTugas[]>([]);
  const [isi, setIsi] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [tick, setTick] = useState(0);

  const isAllowed =
    profile &&
    (profile.role === 'admin' || teknisiTerkaitIds.includes(profile.id));

  const hasEditableComment = Boolean(
    profile &&
      comments.some(
        (c) => c.pengirim_id === profile.id && getRemainingEditSeconds(c.created_at, 10) > 0
      )
  );

  useEffect(() => {
    if (!hasEditableComment) return;
    const timer = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(timer);
  }, [hasEditableComment]);

  const loadComments = useCallback(async () => {
    if (!profile || !isAllowed || !referensiId) return;
    try {
      const res = await apiFetch<{ items: KomentarTugas[] }>(
        `/api/komentar-tugas?modul=${encodeURIComponent(modul)}&referensi_id=${encodeURIComponent(referensiId)}`
      );
      setComments(res.items || []);
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal memuat komentar tugas',
        description: toFriendlyIndonesianError(err),
      });
    }
  }, [isAllowed, modul, profile, referensiId, pushToast]);

  useEffect(() => {
    if (!profile || !isAllowed || !referensiId) return;
    void loadComments();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadComments();
      }
    }, 10_000);
    return () => clearInterval(timer);
  }, [isAllowed, loadComments, profile, referensiId]);

  if (!profile) return null;
  if (!isAllowed) {
    return (
      <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 text-xs text-slate-500">
        Komentar tugas hanya dapat diakses oleh Admin dan teknisi yang ditugaskan pada tugas ini.
      </div>
    );
  }

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isi.trim() && !photoFile) return;
    setSending(true);
    try {
      const tempId = crypto.randomUUID();
      let foto: string | null = null;
      let foto_path: string | null = null;
      if (photoFile) {
        const up = await uploadValidatedPhoto('komentar', tempId, photoFile);
        foto = up.url;
        foto_path = up.path;
      }

      await apiFetch('/api/komentar-tugas', {
        method: 'POST',
        body: JSON.stringify({
          modul_referensi: modul,
          referensi_id: referensiId,
          isi: isi.trim(),
          foto,
          foto_path,
        }),
      });

      setIsi('');
      setPhotoFile(null);
      await loadComments();
    } catch (err) {
      pushToast({ type: 'error', title: 'Gagal mengirim komentar', description: toFriendlyIndonesianError(err) });
    } finally {
      setSending(false);
    }
  };

  const handleSaveEdit = async (c: KomentarTugas) => {
    if (!editText.trim()) return;
    try {
      await apiFetch(`/api/komentar-tugas/${c.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isi: editText.trim() }),
      });
      setEditingId(null);
      await loadComments();
    } catch (err) {
      pushToast({ type: 'error', title: 'Gagal mengedit komentar', description: toFriendlyIndonesianError(err) });
    }
  };

  const handleDelete = async (c: KomentarTugas) => {
    try {
      const res = await apiFetch<{ ok: boolean; foto_path?: string | null }>(
        `/api/komentar-tugas/${c.id}`,
        { method: 'DELETE' }
      );
      await deleteStoragePhoto(res.foto_path || c.foto_path);
      await loadComments();
    } catch (err) {
      pushToast({ type: 'error', title: 'Gagal menghapus komentar', description: toFriendlyIndonesianError(err) });
    }
  };

  void tick;

  return (
    <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800">
      <div className="flex items-center justify-between">
        <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Komentar Tugas ({comments.length})
        </h4>
        <span className="text-xs text-slate-500">Edit/hapus berlaku 10 menit</span>
      </div>

      <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
        {comments.length === 0 ? (
          <p className="text-xs text-slate-500 py-3">Belum ada komentar pada tugas ini.</p>
        ) : (
          comments.map((c) => {
            const remainSec = c.pengirim_id === profile.id ? getRemainingEditSeconds(c.created_at, 10) : 0;
            const canMutate = remainSec > 0;

            return (
              <div
                key={c.id}
                className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                      {c.pengirim_nama}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{formatWitaReadable(c.created_at)}</span>
                  </div>
                  {canMutate && (
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-[11px] text-amber-600 dark:text-amber-400">
                        {formatCountdownMmSs(remainSec)}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(c.id);
                          setEditText(c.isi);
                        }}
                        className="text-slate-500 hover:text-sky-600"
                        title="Edit komentar"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(c)}
                        className="text-slate-500 hover:text-rose-600"
                        title="Hapus komentar"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {editingId === c.id ? (
                  <div className="flex gap-2 pt-1">
                    <input
                      type="text"
                      value={editText}
                      onChange={(e) => setEditText(e.target.value)}
                      className="flex-1 px-2.5 py-1.5 text-sm rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => handleSaveEdit(c)}
                      className="px-3 py-1.5 text-xs font-medium rounded bg-sky-600 text-white"
                    >
                      Simpan
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700"
                    >
                      Batal
                    </button>
                  </div>
                ) : (
                  <p className="text-sm text-slate-800 dark:text-slate-200 whitespace-pre-wrap">{c.isi}</p>
                )}

                {sanitizeSafeHref(c.foto) && (
                  <a href={sanitizeSafeHref(c.foto)} target="_blank" rel="noopener noreferrer" className="inline-block pt-1">
                    <img
                      src={sanitizeSafeHref(c.foto)}
                      alt="Lampiran komentar"
                      referrerPolicy="no-referrer"
                      className="max-h-36 rounded-lg border border-slate-200 dark:border-slate-700 object-cover"
                    />
                  </a>
                )}
              </div>
            );
          })
        )}
      </div>

      <form onSubmit={handleSend} className="flex flex-col sm:flex-row gap-2">
        <input
          type="text"
          value={isi}
          onChange={(e) => setIsi(e.target.value)}
          placeholder="Tulis komentar tugas..."
          className="flex-1 px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
        />
        <div className="flex items-center gap-2 shrink-0">
          <label
            title="Lampirkan foto (JPG/PNG/WebP, maks 2 MB)"
            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
          >
            <Paperclip className="w-3.5 h-3.5" />
            <span>{photoFile ? photoFile.name.slice(0, 12) : 'Foto'}</span>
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
            className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-sky-600 text-white text-sm font-medium inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
          >
            <Send className="w-3.5 h-3.5" />
            Kirim
          </button>
        </div>
      </form>
    </div>
  );
}
