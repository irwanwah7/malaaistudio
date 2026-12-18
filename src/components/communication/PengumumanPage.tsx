import React, { useEffect, useState } from 'react';
import { Archive, ArchiveRestore, Edit3, Plus, Trash2 } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiFetch, toFriendlyIndonesianError } from '../../services/firebaseClient';
import { deleteStoragePhoto, uploadValidatedPhoto } from '../../services/storageService';
import { sanitizeSafeHref } from '../../utils/mapsLinks';
import { formatCountdownMmSs, formatWitaReadable, getRemainingEditSeconds } from '../../utils/wita';
import { ModalShell, PaginationBar, PhotoUploadField, SearchInput } from '../ui/DataTableControls';
import type { Pengumuman } from '../../types/malahotspot';

export function PengumumanPage() {
  const { pengumuman, profile, pushToast, markLocalMutation, refreshData } = useApp();
  const [search, setSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<Pengumuman | null>(null);
  const [judul, setJudul] = useState('');
  const [isi, setIsi] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [tick, setTick] = useState(0);

  const hasEditableAnnouncement = Boolean(
    profile &&
      pengumuman.some(
        (item) => item.pembuat_id === profile.id && getRemainingEditSeconds(item.created_at, 10) > 0
      )
  );

  useEffect(() => {
    if (!hasEditableAnnouncement) return;
    const t = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [hasEditableAnnouncement]);

  if (!profile) return null;
  const isAdmin = profile.role === 'admin';

  const filtered = pengumuman.filter((item) => {
    if (!showArchived && item.diarsipkan) return false;
    if (showArchived && !item.diarsipkan) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      item.judul.toLowerCase().includes(q) ||
      item.isi.toLowerCase().includes(q) ||
      item.pembuat_nama.toLowerCase().includes(q)
    );
  });

  const paginated = filtered.slice((page - 1) * 50, page * 50);

  const openNew = () => {
    setEditingItem(null);
    setJudul('');
    setIsi('');
    setPhotoFile(null);
    setModalOpen(true);
  };

  const openEdit = (item: Pengumuman) => {
    setEditingItem(item);
    setJudul(item.judul);
    setIsi(item.isi);
    setPhotoFile(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!judul.trim() || !isi.trim()) return;
    setSaving(true);
    try {
      markLocalMutation('pengumuman:*');
      if (editingItem) {
        let foto = editingItem.foto ?? null;
        let foto_path = editingItem.foto_path ?? null;
        if (photoFile) {
          const up = await uploadValidatedPhoto('pengumuman', editingItem.id, photoFile);
          foto = up.url;
          foto_path = up.path;
        }
        await apiFetch(`/api/pengumuman/${editingItem.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            judul: judul.trim(),
            isi: isi.trim(),
            foto,
            foto_path,
          }),
        });
        await refreshData(true);
        pushToast({ type: 'success', title: 'Pengumuman diperbarui.' });
      } else {
        const tempId = crypto.randomUUID();
        let foto: string | null = null;
        let foto_path: string | null = null;
        if (photoFile) {
          const up = await uploadValidatedPhoto('pengumuman', tempId, photoFile);
          foto = up.url;
          foto_path = up.path;
        }
        await apiFetch('/api/pengumuman', {
          method: 'POST',
          body: JSON.stringify({
            judul: judul.trim(),
            isi: isi.trim(),
            foto,
            foto_path,
          }),
        });
        await refreshData(true);
        pushToast({ type: 'success', title: 'Pengumuman dipublikasikan ke seluruh tim.' });
      }
      setModalOpen(false);
    } catch (err) {
      pushToast({ type: 'error', title: 'Gagal menyimpan pengumuman', description: toFriendlyIndonesianError(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleArchive = async (item: Pengumuman) => {
    try {
      const nextArchive = !item.diarsipkan;
      await apiFetch(`/api/pengumuman/${item.id}/archive`, {
        method: 'PATCH',
        body: JSON.stringify({ diarsipkan: nextArchive }),
      });
      await refreshData(true);
      pushToast({ type: 'success', title: nextArchive ? 'Pengumuman diarsipkan.' : 'Pengumuman dipulihkan.' });
    } catch (err) {
      pushToast({ type: 'error', title: 'Gagal mengubah status arsip', description: toFriendlyIndonesianError(err) });
    }
  };

  const handleDelete = async (item: Pengumuman) => {
    try {
      const res = await apiFetch<{ ok: boolean; foto_path?: string | null }>(
        `/api/pengumuman/${item.id}`,
        { method: 'DELETE' }
      );
      await deleteStoragePhoto(res.foto_path || item.foto_path);
      await refreshData(true);
      pushToast({ type: 'success', title: 'Pengumuman dihapus.' });
    } catch (err) {
      pushToast({ type: 'error', title: 'Gagal menghapus pengumuman', description: toFriendlyIndonesianError(err) });
    }
  };

  void tick;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SearchInput value={search} onChange={setSearch} placeholder="Cari judul, isi, atau pembuat..." />
        <div className="flex items-center gap-2 shrink-0">
          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => setShowArchived((v) => !v)}
                className={`px-3 py-2 text-xs font-medium rounded-lg border whitespace-nowrap ${
                  showArchived
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900'
                    : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {showArchived ? 'Data Aktif' : 'Data Nonaktif'}
              </button>
              <button
                type="button"
                onClick={openNew}
                className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-sky-600 text-white text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                Buat Pengumuman
              </button>
            </>
          )}
        </div>
      </div>

      {paginated.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-sm text-slate-500">
          Belum ada pengumuman {showArchived ? 'yang diarsipkan' : 'aktif'}.
        </div>
      ) : (
        <div className="space-y-3">
          {paginated.map((item) => {
            const remainSec = isAdmin ? getRemainingEditSeconds(item.created_at, 10) : 0;
            const canEditOrDelete = isAdmin && remainSec > 0;
            return (
              <article
                key={item.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      {item.judul}
                    </h3>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-1">
                      <span>Oleh {item.pembuat_nama}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{formatWitaReadable(item.created_at)}</span>
                      {item.diarsipkan && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-600 font-medium">Diarsipkan</span>
                        </>
                      )}
                    </div>
                  </div>
                  {isAdmin && (
                    <div className="flex items-center gap-2 shrink-0">
                      {canEditOrDelete && (
                        <>
                          <span className="text-xs font-mono text-amber-600 dark:text-amber-400">
                            Edit/Hapus: {formatCountdownMmSs(remainSec)}
                          </span>
                          <button
                            type="button"
                            onClick={() => openEdit(item)}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                            title="Edit pengumuman (batas 10 menit)"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(item)}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                            title="Hapus pengumuman (batas 10 menit)"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => handleToggleArchive(item)}
                        className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        {item.diarsipkan ? (
                          <>
                            <ArchiveRestore className="w-3.5 h-3.5" />
                            Pulihkan
                          </>
                        ) : (
                          <>
                            <Archive className="w-3.5 h-3.5" />
                            Arsipkan
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>

                <p className="text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                  {item.isi}
                </p>

                {sanitizeSafeHref(item.foto) && (
                  <a href={sanitizeSafeHref(item.foto)} target="_blank" rel="noopener noreferrer" className="inline-block">
                    <img
                      src={sanitizeSafeHref(item.foto)}
                      alt={item.judul}
                      referrerPolicy="no-referrer"
                      className="max-h-64 rounded-lg border border-slate-200 dark:border-slate-800 object-cover"
                    />
                  </a>
                )}
              </article>
            );
          })}
        </div>
      )}

      <PaginationBar page={page} totalItems={filtered.length} onPageChange={setPage} />

      <ModalShell
        open={modalOpen}
        title={editingItem ? 'Edit Pengumuman' : 'Buat Pengumuman Baru'}
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Judul Pengumuman *
            </label>
            <input
              type="text"
              required
              value={judul}
              onChange={(e) => setJudul(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Isi Pengumuman *
            </label>
            <textarea
              required
              rows={5}
              value={isi}
              onChange={(e) => setIsi(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <PhotoUploadField
            label="Foto Lampiran (Opsional)"
            currentUrl={editingItem?.foto}
            onFileSelected={setPhotoFile}
          />
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 dark:bg-sky-600 text-white disabled:opacity-50"
            >
              {saving ? 'Menyimpan...' : 'Simpan Pengumuman'}
            </button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
}
