import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Flag,
  Mail,
  Send,
  Trash2,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiFetch, toFriendlyIndonesianError } from '../../services/firebaseClient';
import { deleteStoragePhoto, uploadValidatedPhoto } from '../../services/storageService';
import { formatWitaReadable } from '../../utils/wita';
import { PhotoUploadField, StatusText } from '../ui/DataTableControls';
import type {
  KategoriLaporanDeveloper,
  LaporanDeveloper,
  StatusLaporanDeveloper,
} from '../../types/malahotspot';

const KATEGORI_OPTIONS: KategoriLaporanDeveloper[] = [
  'Bug / Error',
  'Saran Fitur',
  'Kendala Akun',
  'Lainnya',
];

const HALAMAN_OPTIONS = [
  'Umum / Semua Halaman',
  'Dashboard',
  'Tugas Saya',
  'Tugas Lembur',
  'QR Absen & Absen Hadir',
  'Pelanggan',
  'Layanan Gangguan',
  'Perbaikan',
  'Pemasangan',
  'Inventaris & Mutasi',
  'Pengumuman & Pesan',
  'Profil Saya / Login',
  'Pengaturan & Sheets',
];

export function LaporkanDeveloperPage() {
  const { profile, pushToast } = useApp();

  const [items, setItems] = useState<LaporanDeveloper[]>([]);
  const [developerEmail, setDeveloperEmail] = useState('irwanwah7@gmail.com');
  const [canManageAll, setCanManageAll] = useState(false);
  const [loadingList, setLoadingList] = useState(true);

  const [kategori, setKategori] = useState<KategoriLaporanDeveloper>('Saran Fitur');
  const [halamanTerkait, setHalamanTerkait] = useState('Umum / Semua Halaman');
  const [subjek, setSubjek] = useState('');
  const [pesan, setPesan] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoResetKey, setPhotoResetKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  const [lastMailtoDraft, setLastMailtoDraft] = useState<{
    href: string;
    emailSent: boolean;
    subjek: string;
  } | null>(null);

  const [statusFilter, setStatusFilter] = useState<string>('');
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [noteDrafts, setNoteDrafts] = useState<Map<string, string>>(new Map());

  const loadReports = useCallback(async () => {
    if (!profile) return;
    setLoadingList(true);
    try {
      const res = await apiFetch<{
        items: LaporanDeveloper[];
        developerEmail?: string;
        canManageAll?: boolean;
      }>('/api/laporan-developer');
      setItems(res.items || []);
      if (res.developerEmail) setDeveloperEmail(res.developerEmail);
      setCanManageAll(Boolean(res.canManageAll));
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal memuat riwayat laporan',
        description: toFriendlyIndonesianError(err),
      });
    } finally {
      setLoadingList(false);
    }
  }, [profile, pushToast]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const filteredItems = useMemo(() => {
    if (!statusFilter) return items;
    return items.filter((item) => item.status === statusFilter);
  }, [items, statusFilter]);

  if (!profile) return null;

  const buildMailtoHref = (params: {
    targetEmail: string;
    kategori: string;
    subjek: string;
    halaman: string;
    pesan: string;
    lampiranUrl?: string | null;
  }) => {
    const subject = `[Malahotspot - ${params.kategori}] ${params.subjek}`;
    const body = [
      `Kategori: ${params.kategori}`,
      `Halaman Terkait: ${params.halaman}`,
      `Pengirim: ${profile.nama} (${profile.role}) <${profile.email}>`,
      '',
      params.pesan,
      params.lampiranUrl ? `\nLampiran Foto: ${params.lampiranUrl}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    return `mailto:${encodeURIComponent(params.targetEmail)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanSubjek = subjek.trim();
    const cleanPesan = pesan.trim();
    if (cleanSubjek.length < 3) {
      pushToast({ type: 'error', title: 'Subjek minimal 3 karakter.' });
      return;
    }
    if (cleanPesan.length < 5) {
      pushToast({ type: 'error', title: 'Pesan laporan/saran minimal 5 karakter.' });
      return;
    }

    setSubmitting(true);
    let uploadedLampiranPath: string | null = null;
    try {
      const recordId = crypto.randomUUID();
      let lampiranUrl: string | null = null;

      if (photoFile) {
        const uploaded = await uploadValidatedPhoto(
          'komentar',
          `laporan_dev_${recordId}`,
          photoFile,
          false
        );
        lampiranUrl = uploaded.url;
        uploadedLampiranPath = uploaded.path;
      }

      const res = await apiFetch<{
        item: LaporanDeveloper;
        emailSent: boolean;
        developerEmail: string;
      }>('/api/laporan-developer', {
        method: 'POST',
        body: JSON.stringify({
          id: recordId,
          kategori,
          subjek: cleanSubjek,
          pesan: cleanPesan,
          halaman_terkait: halamanTerkait,
          lampiran_url: lampiranUrl,
          lampiran_path: uploadedLampiranPath,
        }),
      });

      const target = res.developerEmail || developerEmail;
      setLastMailtoDraft({
        href: buildMailtoHref({
          targetEmail: target,
          kategori,
          subjek: cleanSubjek,
          halaman: halamanTerkait,
          pesan: cleanPesan,
          lampiranUrl,
        }),
        emailSent: Boolean(res.emailSent),
        subjek: cleanSubjek,
      });

      setSubjek('');
      setPesan('');
      setPhotoFile(null);
      setPhotoResetKey((k) => k + 1);
      await loadReports();

      pushToast({
        type: 'success',
        title: res.emailSent
          ? `Laporan terkirim ke ${target}`
          : 'Laporan berhasil dikirim & disimpan untuk developer',
        description: res.emailSent
          ? 'Pesan juga tersimpan di daftar laporan aplikasi.'
          : 'Tersimpan di aplikasi. Anda juga dapat mengirim salinan lewat aplikasi email jika perlu.',
      });
    } catch (err) {
      if (uploadedLampiranPath) {
        await deleteStoragePhoto(uploadedLampiranPath);
      }
      pushToast({
        type: 'error',
        title: 'Gagal mengirim laporan',
        description: toFriendlyIndonesianError(err),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdateStatus = async (item: LaporanDeveloper, nextStatus: StatusLaporanDeveloper) => {
    setUpdatingId(item.id);
    try {
      const note =
        noteDrafts.has(item.id) ? noteDrafts.get(item.id) || '' : item.catatan_developer || '';
      await apiFetch(`/api/laporan-developer/${item.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: nextStatus,
          catatan_developer: note.trim() || null,
        }),
      });
      await loadReports();
      pushToast({ type: 'success', title: `Status laporan diubah menjadi ${nextStatus}.` });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal memperbarui status',
        description: toFriendlyIndonesianError(err),
      });
    } finally {
      setUpdatingId(null);
    }
  };

  const handleDeleteReport = async (item: LaporanDeveloper) => {
    setUpdatingId(item.id);
    try {
      const res = await apiFetch<{ lampiran_path?: string | null }>(
        `/api/laporan-developer/${item.id}`,
        { method: 'DELETE' }
      );
      if (res.lampiran_path) {
        await deleteStoragePhoto(res.lampiran_path);
      }
      await loadReports();
      pushToast({ type: 'info', title: 'Laporan dihapus.' });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal menghapus laporan',
        description: toFriendlyIndonesianError(err),
      });
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Form Kirim Laporan / Saran */}
      <section className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
            <Flag className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-base font-semibold">Laporkan Masalah atau Saran</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Kirim masukan fitur, kendala teknis, error, atau catatan apa pun langsung untuk
              developer (<span className="font-mono">{developerEmail}</span>).
            </p>
          </div>
        </div>

        {lastMailtoDraft && (
          <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 space-y-2 text-xs">
            <div className="flex items-center gap-2 font-semibold text-emerald-800 dark:text-emerald-200">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                {lastMailtoDraft.emailSent
                  ? `Terkirim ke ${developerEmail}: "${lastMailtoDraft.subjek}"`
                  : `Laporan tersimpan untuk developer: "${lastMailtoDraft.subjek}"`}
              </span>
            </div>
            {!lastMailtoDraft.emailSent && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-emerald-700 dark:text-emerald-300">
                  Ingin langsung buka aplikasi email di perangkat Anda?
                </span>
                <a
                  href={lastMailtoDraft.href}
                  className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-medium inline-flex items-center gap-1.5"
                >
                  <Mail className="w-3.5 h-3.5" />
                  Kirim via Email ({developerEmail})
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium mb-1.5">Kategori *</label>
            <div className="grid grid-cols-2 gap-2">
              {KATEGORI_OPTIONS.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setKategori(opt)}
                  className={`px-3 py-2 rounded-lg border text-xs font-medium text-left transition-colors ${
                    kategori === opt
                      ? 'bg-slate-900 text-white border-slate-900 dark:bg-sky-600 dark:border-sky-600'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {opt}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Halaman / Fitur Terkait</label>
            <select
              value={halamanTerkait}
              onChange={(e) => setHalamanTerkait(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {HALAMAN_OPTIONS.map((h) => (
                <option key={h} value={h}>
                  {h}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Subjek / Judul Singkat *</label>
            <input
              type="text"
              required
              maxLength={160}
              placeholder="Contoh: Tombol ekspor rekap tidak merespons / Saran filter tanggal"
              value={subjek}
              onChange={(e) => setSubjek(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Detail Laporan atau Saran *</label>
            <textarea
              required
              rows={5}
              maxLength={4000}
              placeholder="Ceritakan kronologi kendala, error yang muncul, atau ide perbaikan yang Anda harapkan..."
              value={pesan}
              onChange={(e) => setPesan(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          <PhotoUploadField
            key={photoResetKey}
            label="Lampiran Screenshot (Opsional)"
            currentUrl={null}
            onFileSelected={(f) => setPhotoFile(f)}
            onClear={() => setPhotoFile(null)}
          />

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Send className="w-4 h-4" />
            {submitting ? 'Mengirim Laporan...' : 'Kirim Laporan ke Developer'}
          </button>
        </form>
      </section>

      {/* Daftar Laporan Terkirim / Kotak Masuk Developer */}
      <section className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold">
              {canManageAll ? 'Kotak Masuk Laporan Pengguna' : 'Riwayat Laporan Saya'}
            </h3>
            <p className="text-xs text-slate-500">
              {canManageAll
                ? `Seluruh laporan dan saran yang masuk untuk developer (${developerEmail}).`
                : 'Pantau status tindak lanjut dari laporan atau saran yang pernah Anda kirim.'}
            </p>
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="">Semua Status</option>
            <option value="Baru">Baru</option>
            <option value="Diproses">Diproses</option>
            <option value="Selesai">Selesai</option>
          </select>
        </div>

        {loadingList ? (
          <p className="text-xs text-slate-500 py-8 text-center">Memuat daftar laporan...</p>
        ) : filteredItems.length === 0 ? (
          <p className="text-xs text-slate-500 py-8 text-center">
            Belum ada laporan atau saran pada filter ini.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredItems.map((item) => {
              const draftNote = noteDrafts.has(item.id)
                ? noteDrafts.get(item.id) || ''
                : item.catatan_developer || '';
              const canDelete =
                canManageAll || (item.pengirim_id === profile.id && item.status === 'Baru');
              return (
                <article key={item.id} className="py-4 first:pt-1 last:pb-1 space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                          {item.kategori}
                        </span>
                        {item.halaman_terkait && (
                          <span className="text-[11px] text-slate-500">{item.halaman_terkait}</span>
                        )}
                      </div>
                      <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {item.subjek}
                      </h4>
                      <p className="text-xs text-slate-500">
                        Dari <strong className="text-slate-700 dark:text-slate-300">{item.pengirim_nama}</strong>{' '}
                        (<span className="font-mono">{item.pengirim_email}</span>) ·{' '}
                        <span className="font-mono">{formatWitaReadable(item.created_at)}</span>
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <StatusText
                        label={item.status}
                        tone={
                          item.status === 'Selesai'
                            ? 'success'
                            : item.status === 'Diproses'
                            ? 'info'
                            : 'warning'
                        }
                      />
                      {canDelete && (
                        <button
                          type="button"
                          disabled={updatingId === item.id}
                          onClick={() => void handleDeleteReport(item)}
                          title="Hapus laporan"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800 rounded-lg p-3">
                    {item.pesan}
                  </p>

                  {item.lampiran_url &&
                    (item.lampiran_url.startsWith('https://') ||
                      item.lampiran_url.startsWith('/api/media/')) && (
                    <div>
                      <a
                        href={item.lampiran_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs text-sky-600 dark:text-sky-400 hover:underline"
                      >
                        Lihat Screenshot Lampiran
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  )}

                  {!canManageAll && item.catatan_developer && (
                    <div className="text-xs p-2.5 rounded-lg bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900 text-sky-900 dark:text-sky-200">
                      <strong>Tanggapan Developer:</strong> {item.catatan_developer}
                    </div>
                  )}

                  {canManageAll && (
                    <div className="pt-1 flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        placeholder="Catatan tindak lanjut developer (opsional)..."
                        value={draftNote}
                        onChange={(e) => {
                          const val = e.target.value;
                          setNoteDrafts((prev) => {
                            const next = new Map(prev);
                            next.set(item.id, val);
                            return next;
                          });
                        }}
                        className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      />
                      <div className="flex flex-wrap gap-1.5 shrink-0">
                        {(['Baru', 'Diproses', 'Selesai'] as StatusLaporanDeveloper[]).map((st) => (
                          <button
                            key={st}
                            type="button"
                            disabled={updatingId === item.id}
                            onClick={() => void handleUpdateStatus(item, st)}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border ${
                              item.status === st
                                ? 'bg-slate-900 text-white border-slate-900 dark:bg-sky-600 dark:border-sky-600'
                                : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                            }`}
                          >
                            {st}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
