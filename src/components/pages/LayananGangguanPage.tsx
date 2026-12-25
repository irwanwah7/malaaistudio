import React, { useMemo, useState } from 'react';
import { AlertTriangle, Archive, ArchiveRestore, Cable, Check, Copy, Edit3, Hand, MessageSquare, Plus } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiFetch, toFriendlyIndonesianError } from '../../services/firebaseClient';
import { ambilTugasGangguanIdempoten } from '../../services/tugasService';
import { computeCustomerHealthMap } from '../../utils/deviceHealth';
import {
  DEFAULT_KELUHAN_TEMPLATE,
  formatKeluhanTemplate,
  isKeluhanTemplateEmpty,
  isPlaceholderPhoneValue,
  parseStructuredKeluhan,
} from '../../utils/keluhanFormat';
import { formatWitaReadable } from '../../utils/wita';
import { TaskCommentsPanel } from '../communication/TaskCommentsPanel';
import { ModalShell, PaginationBar, SearchInput, StatusText } from '../ui/DataTableControls';
import { QuickPelangganSelect } from '../ui/QuickPelangganSelect';
import {
  clearOfflineDraft,
  formatDraftTimeWita,
  useOfflineDraftAutoSave,
} from '../../hooks/useOfflineDraft';
import type { LayananGangguan, Pelanggan, StatusGangguan } from '../../types/malahotspot';

export function LayananGangguanPage() {
  const {
    profile,
    pelanggan,
    gangguan,
    perbaikan,
    perangkat,
    usersPublic,
    settings,
    pushToast,
    markLocalMutation,
    upsertPelangganLocal,
    refreshData,
  } = useApp();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [teknisiFilter, setTeknisiFilter] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<LayananGangguan | null>(null);
  const [detailItem, setDetailItem] = useState<LayananGangguan | null>(null);

  const [pelangganId, setPelangganId] = useState('');
  const [keluhan, setKeluhan] = useState('');
  const [status, setStatus] = useState<StatusGangguan>('Baru');
  const [ditugaskanId, setDitugaskanId] = useState('');
  const [pendampingId, setPendampingId] = useState('');
  const [saving, setSaving] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const draftKey = profile
    ? `${profile.id}_gangguan_${editing?.id || 'new'}`
    : '';
  const draftSnapshot = useMemo(
    () => ({
      pelangganId,
      keluhan,
      status,
      ditugaskanId,
      pendampingId,
    }),
    [ditugaskanId, keluhan, pelangganId, pendampingId, status]
  );
  const { pendingDraft, dismissPendingDraft, markRestored } = useOfflineDraftAutoSave({
    draftKey,
    enabled: modalOpen && Boolean(profile),
    data: draftSnapshot,
    hasContent: !isKeluhanTemplateEmpty(keluhan),
  });

  const activePelanggan = useMemo(() => pelanggan.filter((p) => !p.diarsipkan), [pelanggan]);
  const pelangganById = useMemo(() => {
    const map = new Map<string, Pelanggan>();
    for (const p of pelanggan) map.set(p.id, p);
    return map;
  }, [pelanggan]);
  const customerHealthMap = useMemo(
    () => computeCustomerHealthMap(pelanggan, gangguan, perbaikan, perangkat),
    [gangguan, pelanggan, perbaikan, perangkat]
  );
  const inactivePelangganIds = useMemo(
    () => new Set(pelanggan.filter((p) => p.diarsipkan).map((p) => p.id)),
    [pelanggan]
  );
  const activeUsers = useMemo(() => usersPublic.filter((u) => u.aktif), [usersPublic]);
  const parsedKeluhanInput = useMemo(() => parseStructuredKeluhan(keluhan), [keluhan]);
  const matchedCustomerFromKeluhan = useMemo(() => {
    if (editing || pelangganId || !parsedKeluhanInput.nama) return null;
    const targetNameLower = parsedKeluhanInput.nama.trim().toLowerCase();
    const candidates = activePelanggan.filter(
      (p) => p.nama.trim().toLowerCase() === targetNameLower
    );
    if (candidates.length === 0) return null;
    if (!isPlaceholderPhoneValue(parsedKeluhanInput.nomer)) {
      return (
        candidates.find(
          (p) => p.nowa.trim().toLowerCase() === parsedKeluhanInput.nomer.trim().toLowerCase()
        ) || null
      );
    }
    return candidates[0];
  }, [activePelanggan, editing, parsedKeluhanInput.nama, parsedKeluhanInput.nomer, pelangganId]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return gangguan.filter((g) => {
      if (!showArchived && g.diarsipkan) return false;
      if (showArchived && !g.diarsipkan) return false;
      if (statusFilter && g.status !== statusFilter) return false;
      if (
        teknisiFilter &&
        g.ditugaskan_ke_id !== teknisiFilter &&
        g.teknisi_pendamping_id !== teknisiFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        g.pelanggan_nama.toLowerCase().includes(q) ||
        g.keluhan.toLowerCase().includes(q) ||
        (g.ditugaskan_ke_nama || '').toLowerCase().includes(q) ||
        (g.teknisi_pendamping_nama || '').toLowerCase().includes(q)
      );
    });
  }, [gangguan, search, showArchived, statusFilter, teknisiFilter]);

  if (!profile) return null;
  const isAdmin = profile.role === 'admin';
  const paginated = filtered.slice((page - 1) * 50, page * 50);

  const canEditItem = (g: LayananGangguan) => {
    if (g.diarsipkan) return false;
    if (isAdmin) return true;
    return (
      g.ditugaskan_ke_id !== null &&
      g.ditugaskan_ke_id !== undefined &&
      (g.ditugaskan_ke_id === profile.id || g.teknisi_pendamping_id === profile.id)
    );
  };

  const openNew = () => {
    setEditing(null);
    setPelangganId('');
    setKeluhan(DEFAULT_KELUHAN_TEMPLATE);
    setStatus('Baru');
    setDitugaskanId('');
    setPendampingId('');
    setModalOpen(true);
  };

  const handleSelectPelangganChange = (nextId: string) => {
    const prevId = pelangganId;
    setPelangganId(nextId);
    if (editing) return;

    const parsed = parseStructuredKeluhan(keluhan);
    if (nextId) {
      const cust = pelangganById.get(nextId);
      if (cust) {
        setKeluhan(
          formatKeluhanTemplate({
            nama: cust.nama,
            alamat: cust.keterangan_lokasi || '',
            nomer: cust.nowa || '',
            keluhan: parsed.keluhan,
          })
        );
      }
      return;
    }

    const prevCust = prevId ? pelangganById.get(prevId) : undefined;
    if (prevCust && parsed.nama.trim().toLowerCase() === prevCust.nama.trim().toLowerCase()) {
      setKeluhan(
        formatKeluhanTemplate({
          nama: '',
          alamat: '',
          nomer: '',
          keluhan: parsed.keluhan,
        })
      );
    }
  };

  const openEdit = (g: LayananGangguan) => {
    setEditing(g);
    setPelangganId(g.pelanggan_id);
    setKeluhan(g.keluhan);
    setStatus(g.status);
    setDitugaskanId(g.ditugaskan_ke_id || '');
    setPendampingId(g.teknisi_pendamping_id || '');
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseStructuredKeluhan(keluhan);
    if (isKeluhanTemplateEmpty(keluhan) || (parsed.hasStructuredFields && !parsed.keluhan.trim())) {
      pushToast({
        type: 'error',
        title: 'Isi keluhan gangguan terlebih dahulu (baris "keluhan : ...").',
      });
      return;
    }

    const cust = pelangganId ? pelanggan.find((p) => p.id === pelangganId) : undefined;
    if (!editing && pelangganId && (!cust || cust.diarsipkan)) {
      pushToast({ type: 'error', title: 'Pilih pelanggan aktif yang valid.' });
      return;
    }
    if (!editing && !cust && !parsed.nama.trim()) {
      pushToast({
        type: 'error',
        title: 'Pilih pelanggan atau isi baris "nama : ..." pada format keluhan.',
      });
      return;
    }

    const finalKeluhan = parsed.hasStructuredFields
      ? formatKeluhanTemplate({
          nama: parsed.nama || cust?.nama || '',
          alamat: parsed.alamat || cust?.keterangan_lokasi || '',
          nomer: parsed.nomer || cust?.nowa || '',
          keluhan: parsed.keluhan,
        })
      : keluhan.trim();

    setSaving(true);
    try {
      if (!editing) {
        markLocalMutation('layanan_gangguan:*');
        const res = await apiFetch<{ id: string; createdCustomer?: Pelanggan | null }>(
          '/api/layanan-gangguan',
          {
            method: 'POST',
            body: JSON.stringify({
              pelanggan_id: cust ? cust.id : null,
              keluhan: finalKeluhan,
              status: isAdmin ? status : 'Baru',
              ditugaskan_ke_id: isAdmin && ditugaskanId ? ditugaskanId : null,
              teknisi_pendamping_id: isAdmin && pendampingId ? pendampingId : null,
            }),
          }
        );
        if (res.createdCustomer) {
          markLocalMutation('pelanggan:*');
          upsertPelangganLocal(res.createdCustomer);
        }
        await refreshData(true);
        pushToast({
          type: 'success',
          title: res.createdCustomer
            ? `Laporan dibuat & "${res.createdCustomer.nama}" masuk ke Data Pelanggan.`
            : 'Laporan gangguan dibuat.',
        });
      } else {
        markLocalMutation(`layanan_gangguan:${editing.id}`);
        const patchRes = await apiFetch<{
          ok: boolean;
          autoLembur?: { jam_mulai?: string; jam_selesai?: string; durasi_jam?: number } | null;
        }>(`/api/layanan-gangguan/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            keluhan: finalKeluhan,
            status,
            ...(isAdmin
              ? {
                  ditugaskan_ke_id: ditugaskanId || null,
                  teknisi_pendamping_id: pendampingId || null,
                }
              : {}),
          }),
        });
        await refreshData(true);
        pushToast({
          type: 'success',
          title: 'Layanan gangguan diperbarui.',
          description: patchRes.autoLembur
            ? `Lembur otomatis dicatat (${patchRes.autoLembur.jam_mulai}–${patchRes.autoLembur.jam_selesai} WITA · ${patchRes.autoLembur.durasi_jam} jam).`
            : undefined,
        });
      }
      if (draftKey) clearOfflineDraft(draftKey);
      setModalOpen(false);
    } catch (err) {
      pushToast({ type: 'error', title: 'Gagal menyimpan gangguan', description: toFriendlyIndonesianError(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleAmbilTugas = async (g: LayananGangguan) => {
    try {
      markLocalMutation(`layanan_gangguan:${g.id}`);
      markLocalMutation('perbaikan:*');
      const res = await ambilTugasGangguanIdempoten(g.id, profile, settings);
      await refreshData(true);
      pushToast({
        type: 'success',
        title: 'Tugas berhasil diambil',
        description: `Status menjadi Diproses dan catatan Perbaikan (${res.perbaikanId.slice(0, 6)}...) disiapkan.`,
      });
    } catch (err) {
      pushToast({ type: 'error', title: 'Gagal mengambil tugas', description: toFriendlyIndonesianError(err) });
    }
  };

  const handleToggleArchive = async (g: LayananGangguan) => {
    try {
      const next = !g.diarsipkan;
      await apiFetch(`/api/layanan-gangguan/${g.id}/archive`, {
        method: 'PATCH',
        body: JSON.stringify({ diarsipkan: next }),
      });
      await refreshData(true);
      pushToast({ type: 'success', title: next ? 'Gangguan diarsipkan.' : 'Gangguan dipulihkan.' });
    } catch (err) {
      pushToast({ type: 'error', title: 'Gagal mengubah arsip', description: toFriendlyIndonesianError(err) });
    }
  };

  const handleCopyKeluhan = async (g: LayananGangguan) => {
    const cust = pelangganById.get(g.pelanggan_id);
    const parsed = parseStructuredKeluhan(g.keluhan);
    const textToCopy = formatKeluhanTemplate({
      nama: parsed.nama || cust?.nama || g.pelanggan_nama,
      alamat: parsed.alamat || cust?.keterangan_lokasi || '',
      nomer: parsed.nomer || cust?.nowa || '',
      keluhan: parsed.keluhan || g.keluhan,
    });

    let copied = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(textToCopy);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = textToCopy;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      setCopiedId(g.id);
      pushToast({ type: 'success', title: 'Format keluhan berhasil disalin.' });
      setTimeout(() => {
        setCopiedId((cur) => (cur === g.id ? null : cur));
      }, 2000);
    } else {
      pushToast({ type: 'error', title: 'Gagal menyalin teks ke clipboard.' });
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
            placeholder="Cari pelanggan, keluhan, atau teknisi..."
          />
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <option value="">Semua Status</option>
            <option value="Baru">Baru</option>
            <option value="Diproses">Diproses</option>
            <option value="Selesai">Selesai</option>
          </select>
          <select
            value={teknisiFilter}
            onChange={(e) => {
              setTeknisiFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <option value="">Semua Teknisi</option>
            {activeUsers.map((u) => (
              <option key={u.id} value={u.id}>
                {u.nama}
              </option>
            ))}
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
            onClick={openNew}
            className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-sky-600 text-white text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Lapor Gangguan
          </button>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-950 text-xs text-slate-500">
              <tr>
                <th className="text-left px-4 py-3 font-medium">Pelanggan</th>
                <th className="text-left px-4 py-3 font-medium">Keluhan</th>
                <th className="text-left px-4 py-3 font-medium">Status</th>
                <th className="text-left px-4 py-3 font-medium">Teknisi & Partner</th>
                <th className="text-left px-4 py-3 font-medium">Dibuat (WITA)</th>
                <th className="text-right px-4 py-3 font-medium">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {paginated.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    Tidak ada laporan gangguan.
                  </td>
                </tr>
              ) : (
                paginated.map((g) => {
                  const cust = pelangganById.get(g.pelanggan_id);
                  const health = customerHealthMap.get(g.pelanggan_id);
                  return (
                  <tr key={g.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3 font-medium">
                      <div>
                        {g.pelanggan_nama}
                        {inactivePelangganIds.has(g.pelanggan_id) && (
                          <span className="ml-1.5 text-xs text-rose-600">(Nonaktif)</span>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1 mt-1">
                        {cust?.odp_nama && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-violet-100 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300 text-[10px] font-medium">
                            <Cable className="w-3 h-3" />
                            {cust.odp_nama}
                            {cust.port_odp ? ` · P${cust.port_odp}` : ''}
                          </span>
                        )}
                        {health?.level === 'berulang' && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-[10px] font-semibold">
                            <AlertTriangle className="w-3 h-3" />
                            Berulang ({health.incidentsLast30Days}x / 30hr)
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300 max-w-xs">
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <span className="truncate min-w-0">
                          {g.keluhan.replace(/\s*\n+\s*/g, ' ')}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyKeluhan(g)}
                          title="Salin format keluhan"
                          className={`shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-medium transition-colors ${
                            copiedId === g.id
                              ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          {copiedId === g.id ? (
                            <>
                              <Check className="w-3 h-3" />
                              Disalin
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              Salin
                            </>
                          )}
                        </button>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <StatusText
                        label={g.status}
                        tone={
                          g.status === 'Selesai'
                            ? 'success'
                            : g.status === 'Diproses'
                            ? 'info'
                            : 'warning'
                        }
                      />
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div>{g.ditugaskan_ke_nama || 'Belum ditugaskan'}</div>
                      {g.teknisi_pendamping_nama && (
                        <div className="text-slate-500">Partner: {g.teknisi_pendamping_nama}</div>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-500">
                      {formatWitaReadable(g.created_at)}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                      {!g.diarsipkan && !g.ditugaskan_ke_id && g.status === 'Baru' && (
                        <button
                          type="button"
                          onClick={() => handleAmbilTugas(g)}
                          title="Ambil tugas gangguan & buat draf perbaikan otomatis"
                          className="px-2.5 py-1 rounded border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 text-xs font-medium inline-flex items-center gap-1 hover:bg-sky-50 dark:hover:bg-sky-950/40"
                        >
                          <Hand className="w-3.5 h-3.5" />
                          Ambil Tugas
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setDetailItem(g)}
                        title="Lihat detail & komentar tugas"
                        className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                      </button>
                      {canEditItem(g) && (
                        <button
                          type="button"
                          onClick={() => openEdit(g)}
                          title="Edit tugas gangguan"
                          className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => handleToggleArchive(g)}
                          title={g.diarsipkan ? 'Pulihkan' : 'Arsipkan'}
                          className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          {g.diarsipkan ? <ArchiveRestore className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                        </button>
                      )}
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <div className="px-4 pb-3">
          <PaginationBar page={page} totalItems={filtered.length} onPageChange={setPage} />
        </div>
      </div>

      {/* Form Modal */}
      <ModalShell
        open={modalOpen}
        title={editing ? 'Edit Layanan Gangguan' : 'Buat Laporan Gangguan'}
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSave} className="space-y-4">
          {pendingDraft && (
            <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-amber-900 dark:text-amber-200">
                Draf lokal tersimpan ({formatDraftTimeWita(pendingDraft.savedAt)}). Muat ulang isian sebelumnya?
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const d = pendingDraft.data;
                    if (!editing && d.pelangganId) setPelangganId(d.pelangganId);
                    setKeluhan(d.keluhan || '');
                    setStatus(d.status || 'Baru');
                    setDitugaskanId(d.ditugaskanId || '');
                    setPendampingId(d.pendampingId || '');
                    markRestored();
                  }}
                  className="px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-700 text-white font-medium"
                >
                  Muat Draf
                </button>
                <button
                  type="button"
                  onClick={dismissPendingDraft}
                  className="px-2.5 py-1 rounded border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200"
                >
                  Buang
                </button>
              </div>
            </div>
          )}
          <QuickPelangganSelect
            value={pelangganId}
            onChange={handleSelectPelangganChange}
            disabled={Boolean(editing)}
            allowEmpty={!editing}
            label={editing ? 'Pelanggan *' : 'Pelanggan (Kosongkan jika pelapor belum terdaftar)'}
            inactiveFallback={
              editing && !activePelanggan.some((p) => p.id === editing.pelanggan_id)
                ? { id: editing.pelanggan_id, nama: editing.pelanggan_nama }
                : null
            }
          />
          {!editing && pelangganId && (() => {
            const selCust = pelangganById.get(pelangganId);
            const selHealth = customerHealthMap.get(pelangganId);
            if (!selCust?.odp_nama && selHealth?.level !== 'berulang') return null;
            return (
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1">
                {selCust?.odp_nama && (
                  <div className="flex items-center gap-1.5 text-violet-700 dark:text-violet-300 font-medium">
                    <Cable className="w-3.5 h-3.5" />
                    ODP: {selCust.odp_nama}
                    {selCust.port_odp ? ` · Port ${selCust.port_odp}` : ''}
                  </div>
                )}
                {selHealth?.level === 'berulang' && (
                  <div className="flex items-center gap-1.5 text-rose-700 dark:text-rose-300 font-medium">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Pelanggan ini sudah mengalami {selHealth.incidentsLast30Days} gangguan/perbaikan dalam 30 hari terakhir.
                  </div>
                )}
              </div>
            );
          })()}
          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label className="block text-xs font-medium">Keluhan *</label>
              {!parsedKeluhanInput.hasStructuredFields && (
                <button
                  type="button"
                  onClick={() => {
                    const selCust = pelangganId ? pelangganById.get(pelangganId) : undefined;
                    setKeluhan(
                      formatKeluhanTemplate({
                        nama: selCust?.nama || '',
                        alamat: selCust?.keterangan_lokasi || '',
                        nomer: selCust?.nowa || '',
                        keluhan: keluhan.trim(),
                      })
                    );
                  }}
                  className="text-[11px] font-medium text-sky-600 dark:text-sky-400 hover:underline"
                >
                  Pakai Format Daftar
                </button>
              )}
            </div>
            <textarea
              required
              rows={5}
              placeholder={'nama    : samsul\nalamat  : dasan agung\nnomer   : xxxxx\nkeluhan : los'}
              value={keluhan}
              onChange={(e) => setKeluhan(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono leading-relaxed rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            {!editing && !pelangganId && (
              <div className="mt-1.5 text-[11px]">
                {matchedCustomerFromKeluhan ? (
                  <div className="p-2 rounded-lg bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-sky-800 dark:text-sky-200 flex items-center justify-between gap-2">
                    <span>
                      Pelapor <strong>{matchedCustomerFromKeluhan.nama}</strong> ({matchedCustomerFromKeluhan.nowa}) sudah ada di Data Pelanggan dan akan ditautkan otomatis.
                    </span>
                    <button
                      type="button"
                      onClick={() => handleSelectPelangganChange(matchedCustomerFromKeluhan.id)}
                      className="px-2 py-0.5 rounded bg-sky-600 text-white font-medium shrink-0"
                    >
                      Pilih
                    </button>
                  </div>
                ) : parsedKeluhanInput.nama ? (
                  <p className="text-emerald-700 dark:text-emerald-400">
                    Nama <strong>{parsedKeluhanInput.nama}</strong> belum ada di daftar pelanggan — akan otomatis masuk ke tabel Pelanggan saat disimpan.
                  </p>
                ) : (
                  <p className="text-slate-500">
                    Jika pelapor belum ada di Data Pelanggan, kosongkan pilihan pelanggan dan isi baris <strong>nama</strong>, <strong>alamat</strong>, <strong>nomer</strong>, dan <strong>keluhan</strong> di atas.
                  </p>
                )}
              </div>
            )}
          </div>
          {(editing || isAdmin) && (
            <div>
              <label className="block text-xs font-medium mb-1">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as StatusGangguan)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="Baru">Baru</option>
                <option value="Diproses">Diproses</option>
                <option value="Selesai">Selesai</option>
              </select>
            </div>
          )}
          {isAdmin && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Ditugaskan Ke (Admin Only)</label>
                <select
                  value={ditugaskanId}
                  onChange={(e) => setDitugaskanId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="">-- Belum ditugaskan --</option>
                  {activeUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.nama}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Teknisi Pendamping (Partner)</label>
                <select
                  value={pendampingId}
                  onChange={(e) => setPendampingId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="">-- Tidak ada --</option>
                  {activeUsers
                    .filter((u) => u.id !== ditugaskanId)
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.nama}
                      </option>
                    ))}
                </select>
              </div>
            </div>
          )}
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
              {saving ? 'Menyimpan...' : 'Simpan'}
            </button>
          </div>
        </form>
      </ModalShell>

      {/* Detail + Komentar Tugas */}
      <ModalShell
        open={Boolean(detailItem)}
        title={detailItem ? `Detail Gangguan · ${detailItem.pelanggan_nama}` : ''}
        onClose={() => setDetailItem(null)}
      >
        {detailItem && (
          <div className="space-y-4">
            <div className="text-sm space-y-1.5">
              <p>
                <span className="text-slate-500">Status:</span> <strong>{detailItem.status}</strong>
              </p>
              <p>
                <span className="text-slate-500">Teknisi:</span>{' '}
                {detailItem.ditugaskan_ke_nama || 'Belum ditugaskan'}
                {detailItem.teknisi_pendamping_nama
                  ? ` (Partner: ${detailItem.teknisi_pendamping_nama})`
                  : ''}
              </p>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-500">Keluhan</span>
                  <button
                    type="button"
                    onClick={() => void handleCopyKeluhan(detailItem)}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-medium transition-colors ${
                      copiedId === detailItem.id
                        ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {copiedId === detailItem.id ? (
                      <>
                        <Check className="w-3 h-3" />
                        Disalin
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        Salin Keluhan
                      </>
                    )}
                  </button>
                </div>
                <p className="text-slate-700 dark:text-slate-300 whitespace-pre-wrap font-mono text-xs leading-relaxed">
                  {detailItem.keluhan}
                </p>
              </div>
            </div>
            <TaskCommentsPanel
              modul="layanan_gangguan"
              referensiId={detailItem.id}
              teknisiTerkaitIds={[
                detailItem.ditugaskan_ke_id || '',
                detailItem.teknisi_pendamping_id || '',
              ]}
            />
          </div>
        )}
      </ModalShell>
    </div>
  );
}
