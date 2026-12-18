import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Cable,
  Edit3,
  ExternalLink,
  History,
  Image as ImageIcon,
  MapPin,
  Package,
  Phone,
  Router,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiFetch, toFriendlyIndonesianError } from '../../services/firebaseClient';
import { computeCustomerHealthMap, parseWarrantyStatus } from '../../utils/deviceHealth';
import { sanitizeSafeHref } from '../../utils/mapsLinks';
import { formatWitaReadable, timestampToMillis } from '../../utils/wita';
import { ModalShell, StatusText } from '../ui/DataTableControls';
import type { Pelanggan, RiwayatItem } from '../../types/malahotspot';

type DetailTab = 'ringkasan' | 'tugas' | 'riwayat';

export function PelangganDetailModal({
  customer,
  onClose,
  onEdit,
}: {
  customer: Pelanggan | null;
  onClose: () => void;
  onEdit?: (customer: Pelanggan) => void;
}) {
  const { pelanggan, perangkat, gangguan, perbaikan, pemasangan } = useApp();
  const [tab, setTab] = useState<DetailTab>('ringkasan');
  const [historyItems, setHistoryItems] = useState<RiwayatItem[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  useEffect(() => {
    if (!customer) {
      setHistoryItems([]);
      setHistoryError(null);
      return;
    }
    setTab('ringkasan');
    let cancelled = false;
    setLoadingHistory(true);
    setHistoryError(null);

    void apiFetch<{ items: RiwayatItem[] }>(
      `/api/pelanggan/${encodeURIComponent(customer.id)}/history`
    )
      .then((res) => {
        if (!cancelled) {
          setHistoryItems(Array.isArray(res.items) ? res.items : []);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setHistoryError(toFriendlyIndonesianError(err));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingHistory(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [customer]);

  const attachedDevices = useMemo(() => {
    if (!customer) return [];
    const cleanName = customer.nama.trim().toLowerCase();
    const cleanSn = (customer.sn_perangkat || '').trim().toLowerCase();
    return perangkat.filter(
      (d) =>
        !d.diarsipkan &&
        ((d.kondisi === 'Terpasang' &&
          (d.lokasi_pemegang || '').trim().toLowerCase() === cleanName) ||
          (cleanSn && (d.sn_normalized || '').trim().toLowerCase() === cleanSn))
    );
  }, [customer, perangkat]);

  const customerGangguan = useMemo(() => {
    if (!customer) return [];
    return gangguan
      .filter((g) => g.pelanggan_id === customer.id && !g.diarsipkan)
      .sort((a, b) => timestampToMillis(b.created_at) - timestampToMillis(a.created_at));
  }, [customer, gangguan]);

  const customerPerbaikan = useMemo(() => {
    if (!customer) return [];
    return perbaikan
      .filter((r) => r.pelanggan_id === customer.id && !r.diarsipkan)
      .sort((a, b) => b.tanggal.localeCompare(a.tanggal));
  }, [customer, perbaikan]);

  const customerPemasangan = useMemo(() => {
    if (!customer) return [];
    return pemasangan
      .filter((p) => p.pelanggan_id === customer.id && !p.diarsipkan)
      .sort((a, b) => b.tanggal.localeCompare(a.tanggal));
  }, [customer, pemasangan]);

  const consumedMaterials = useMemo(() => {
    const map = new Map<string, { nama_barang: string; satuan: string; total: number }>();
    const addRows = (rows: { barang_id: string; nama_barang: string; satuan: string; jumlah: number }[]) => {
      for (const m of rows) {
        const cur = map.get(m.barang_id);
        if (cur) {
          cur.total = Math.round((cur.total + m.jumlah) * 1000) / 1000;
        } else {
          map.set(m.barang_id, {
            nama_barang: m.nama_barang,
            satuan: m.satuan,
            total: m.jumlah,
          });
        }
      }
    };
    for (const r of customerPerbaikan) addRows(r.material || []);
    for (const p of customerPemasangan) addRows(p.material || []);
    return Array.from(map.values()).sort((a, b) => a.nama_barang.localeCompare(b.nama_barang, 'id'));
  }, [customerPemasangan, customerPerbaikan]);

  const totalTasks =
    customerGangguan.length + customerPerbaikan.length + customerPemasangan.length;

  const customerHealth = useMemo(() => {
    if (!customer) return null;
    const map = computeCustomerHealthMap([customer], gangguan, perbaikan, perangkat);
    return map.get(customer.id) || null;
  }, [customer, gangguan, perbaikan, perangkat]);

  const sameOdpWithIssue = useMemo(() => {
    if (!customer || !customer.odp_id) return [];
    const activeGangguanCustIds = new Set(
      gangguan.filter((g) => !g.diarsipkan && g.status !== 'Selesai').map((g) => g.pelanggan_id)
    );
    return pelanggan.filter(
      (p) =>
        !p.diarsipkan &&
        p.id !== customer.id &&
        p.odp_id === customer.odp_id &&
        activeGangguanCustIds.has(p.id)
    );
  }, [customer, gangguan, pelanggan]);

  return (
    <ModalShell
      open={Boolean(customer)}
      title={customer ? `Detail Pelanggan · ${customer.nama}` : ''}
      onClose={onClose}
      maxWidth="max-w-3xl"
    >
      {customer && (
        <div className="space-y-4">
          {/* Ringkasan Identitas & Lokasi */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    {customer.nama}
                  </h4>
                  <StatusText
                    label={customer.diarsipkan ? 'Nonaktif' : 'Aktif'}
                    tone={customer.diarsipkan ? 'danger' : 'success'}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                  <span className="inline-flex items-center gap-1 font-mono">
                    <Phone className="w-3.5 h-3.5 text-slate-400" />
                    {customer.nowa}
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono">
                    <Router className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                    SN: {customer.sn_perangkat || 'Belum diisi'}
                  </span>
                  {customer.koneksi && <span>Koneksi: {customer.koneksi}</span>}
                  {customer.vlan && <span className="font-mono">VLAN {customer.vlan}</span>}
                  {customer.odp_nama && (
                    <span className="inline-flex items-center gap-1 text-violet-700 dark:text-violet-300 font-medium">
                      <Cable className="w-3.5 h-3.5" />
                      {customer.odp_nama}
                      {customer.port_odp ? ` · Port ${customer.port_odp}` : ''}
                    </span>
                  )}
                  {customer.teknisi_nama && <span>PJ: {customer.teknisi_nama}</span>}
                </div>
              </div>

              {onEdit && !customer.diarsipkan && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onEdit(customer);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  Edit Pelanggan
                </button>
              )}
            </div>

            {(customer.keterangan_lokasi || customer.link_maps || customer.foto_rumah) && (
              <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-1 min-w-0 flex-1">
                  {customer.keterangan_lokasi && (
                    <p className="text-slate-700 dark:text-slate-300 flex items-start gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                      <span>{customer.keterangan_lokasi}</span>
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-3">
                    {sanitizeSafeHref(customer.link_maps) && (
                      <a
                        href={sanitizeSafeHref(customer.link_maps)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 hover:underline font-medium"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Buka Google Maps
                      </a>
                    )}
                    {sanitizeSafeHref(customer.foto_rumah) && (
                      <a
                        href={sanitizeSafeHref(customer.foto_rumah)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-300 hover:underline font-medium"
                      >
                        <ImageIcon className="w-3.5 h-3.5" />
                        Buka Foto Rumah
                      </a>
                    )}
                  </div>
                </div>
                {sanitizeSafeHref(customer.foto_rumah) && (
                  <a
                    href={sanitizeSafeHref(customer.foto_rumah)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 block w-20 h-14 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700"
                  >
                    <img
                      src={sanitizeSafeHref(customer.foto_rumah)}
                      alt={`Foto rumah ${customer.nama}`}
                      className="w-full h-full object-cover"
                    />
                  </a>
                )}
              </div>
            )}

            {customerHealth && customerHealth.level === 'berulang' && (
              <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>
                  <strong>Peringatan Gangguan Berulang:</strong> Pelanggan ini mengalami{' '}
                  <strong>{customerHealth.incidentsLast30Days} gangguan/perbaikan dalam 30 hari terakhir</strong>. Pertimbangkan evaluasi redaman kabel atau penggantian ONT/router.
                </span>
              </div>
            )}

            {sameOdpWithIssue.length > 0 && (
              <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                <Cable className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  <strong>{sameOdpWithIssue.length} pelanggan lain</strong> di ODP yang sama ({customer.odp_nama}) juga sedang mengalami gangguan aktif ({sameOdpWithIssue.map((c) => c.nama).join(', ')}).
                </span>
              </div>
            )}
          </div>

          {/* Tab Navigation */}
          <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setTab('ringkasan')}
              className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors ${
                tab === 'ringkasan'
                  ? 'border-sky-600 text-sky-700 dark:text-sky-400'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              Perangkat &amp; Material
            </button>
            <button
              type="button"
              onClick={() => setTab('tugas')}
              className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors ${
                tab === 'tugas'
                  ? 'border-sky-600 text-sky-700 dark:text-sky-400'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              Riwayat Tugas ({totalTasks})
            </button>
            <button
              type="button"
              onClick={() => setTab('riwayat')}
              className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors ${
                tab === 'riwayat'
                  ? 'border-sky-600 text-sky-700 dark:text-sky-400'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              Audit &amp; Pergantian SN ({historyItems.length})
            </button>
          </div>

          {tab === 'ringkasan' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                <h5 className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <Router className="w-3.5 h-3.5 text-sky-600" />
                  Perangkat Aset Terkait ({attachedDevices.length})
                </h5>
                {attachedDevices.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Belum ada perangkat aset inventaris berstatus Terpasang untuk pelanggan ini.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {attachedDevices.map((d) => {
                      const warranty = parseWarrantyStatus(d.garansi_sampai);
                      return (
                        <div
                          key={d.id}
                          className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium">{d.nama}</span>
                            <StatusText
                              label={d.kondisi}
                              tone={
                                d.kondisi === 'Terpasang'
                                  ? 'info'
                                  : d.kondisi === 'Baik'
                                  ? 'success'
                                  : 'danger'
                              }
                            />
                          </div>
                          <p className="text-slate-500 font-mono">
                            {d.tipe ? `${d.tipe} · ` : ''}SN: {d.sn_serial || '-'}
                          </p>
                          {(d.tanggal_beli || d.garansi_sampai) && (
                            <div className="flex flex-wrap items-center gap-2 pt-0.5">
                              {d.tanggal_beli && (
                                <span className="text-[11px] text-slate-500">
                                  Beli: {d.tanggal_beli}
                                </span>
                              )}
                              <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium ${warranty.badgeClass}`}>
                                <ShieldCheck className="w-3 h-3" />
                                {warranty.label}
                              </span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                <h5 className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <Package className="w-3.5 h-3.5 text-emerald-600" />
                  Akumulasi Material Terpakai ({consumedMaterials.length})
                </h5>
                {consumedMaterials.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Belum ada pemakaian material tercatat pada perbaikan/pemasangan pelanggan ini.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    {consumedMaterials.map((m) => (
                      <div
                        key={m.nama_barang}
                        className="py-1.5 flex items-center justify-between gap-2"
                      >
                        <span>{m.nama_barang}</span>
                        <span className="font-mono font-semibold tabular-nums">
                          {m.total} {m.satuan}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'tugas' && (
            <div className="space-y-3">
              {totalTasks === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">
                  Belum ada catatan gangguan, perbaikan, atau pemasangan untuk pelanggan ini.
                </p>
              ) : (
                <div className="space-y-2">
                  {customerGangguan.map((g) => (
                    <div
                      key={`g_${g.id}`}
                      className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold inline-flex items-center gap-1.5">
                          <Activity className="w-3.5 h-3.5 text-amber-600" />
                          Gangguan
                        </span>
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
                      </div>
                      <p className="text-slate-700 dark:text-slate-300 whitespace-pre-line">{g.keluhan}</p>
                      <p className="text-slate-500">
                        {formatWitaReadable(g.created_at)} · Teknisi:{' '}
                        {g.ditugaskan_ke_nama || 'Belum ditugaskan'}
                      </p>
                    </div>
                  ))}

                  {customerPerbaikan.map((r) => (
                    <div
                      key={`r_${r.id}`}
                      className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold inline-flex items-center gap-1.5">
                          <Wrench className="w-3.5 h-3.5 text-sky-600" />
                          Perbaikan ({r.tanggal})
                        </span>
                        <StatusText
                          label={r.status}
                          tone={
                            r.status === 'Selesai'
                              ? 'success'
                              : r.status === 'Diproses'
                              ? 'info'
                              : 'warning'
                          }
                        />
                      </div>
                      <p className="text-slate-700 dark:text-slate-300">{r.tindakan}</p>
                      <p className="text-slate-500">
                        Teknisi: {r.teknisi_nama}
                        {r.perangkat_names.length > 0
                          ? ` · Perangkat: ${r.perangkat_names.join(', ')}`
                          : ''}
                      </p>
                    </div>
                  ))}

                  {customerPemasangan.map((p) => (
                    <div
                      key={`p_${p.id}`}
                      className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">Pemasangan ({p.tanggal})</span>
                        <StatusText
                          label={p.status}
                          tone={
                            p.status === 'Selesai'
                              ? 'success'
                              : p.status === 'Dikerjakan'
                              ? 'info'
                              : 'warning'
                          }
                        />
                      </div>
                      {p.catatan && (
                        <p className="text-slate-700 dark:text-slate-300">{p.catatan}</p>
                      )}
                      <p className="text-slate-500">
                        Teknisi: {p.ditugaskan_ke_nama || 'Belum ditugaskan'}
                        {p.perangkat_names.length > 0
                          ? ` · Perangkat: ${p.perangkat_names.join(', ')}`
                          : ''}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'riwayat' && (
            <div className="space-y-2">
              {loadingHistory ? (
                <p className="text-xs text-slate-500 py-6 text-center">
                  Memuat riwayat teknis pelanggan...
                </p>
              ) : historyError ? (
                <p className="text-xs text-rose-600 py-4 text-center">{historyError}</p>
              ) : historyItems.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">
                  Belum ada catatan audit atau perubahan SN untuk pelanggan ini.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  {historyItems.map((h) => (
                    <div key={h.id} className="p-3 text-xs space-y-1 bg-white dark:bg-slate-900">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                          <History className="w-3.5 h-3.5 text-slate-400" />
                          {h.modul} · {h.aksi}
                        </span>
                        <span className="font-mono text-slate-500">
                          {formatWitaReadable(h.waktu)}
                        </span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300">
                        Oleh: <strong className="font-medium">{h.aktor_nama}</strong>
                        {h.catatan ? ` — ${h.catatan}` : ''}
                      </p>
                      {(h.nilai_lama || h.nilai_baru) && (
                        <div className="font-mono text-[11px] text-slate-500 bg-slate-50 dark:bg-slate-950 p-2 rounded border border-slate-200/70 dark:border-slate-800 overflow-x-auto">
                          {h.nilai_lama && <div>Lama: {JSON.stringify(h.nilai_lama)}</div>}
                          {h.nilai_baru && <div>Baru: {JSON.stringify(h.nilai_baru)}</div>}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </ModalShell>
  );
}
