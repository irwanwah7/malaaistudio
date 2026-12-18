import type {
  InventarisPerangkat,
  LayananGangguan,
  OdpTiang,
  Pelanggan,
  Perbaikan,
  Timestamp,
} from '../types/malahotspot';

export type WarrantyState = 'aktif' | 'segera_habis' | 'habis' | 'tanpa_data';

export interface WarrantyStatusInfo {
  state: WarrantyState;
  daysRemaining: number | null;
  label: string;
  badgeClass: string;
}

export type HealthLevel = 'sehat' | 'perhatian' | 'berulang' | 'rusak';

export interface CustomerHealthInfo {
  pelangganId: string;
  incidentsLast30Days: number;
  totalIncidents: number;
  activeGangguanCount: number;
  lastIncidentAtMs: number | null;
  level: Exclude<HealthLevel, 'rusak'>;
  attachedDevice: InventarisPerangkat | null;
  warranty: WarrantyStatusInfo;
}

export interface DeviceHealthInfo {
  deviceId: string;
  pelangganId: string | null;
  pelangganNama: string | null;
  incidentsLast30Days: number;
  totalIncidents: number;
  repairCount: number;
  activeGangguanCount: number;
  level: HealthLevel;
  warranty: WarrantyStatusInfo;
}

export interface OdpSummaryInfo {
  odp: OdpTiang;
  connectedCustomers: Pelanggan[];
  usedPortNumbers: Set<number>;
  usedCount: number;
  activeGangguanCount: number;
  affectedCustomers: Pelanggan[];
  occupancyPct: number;
  isNearFull: boolean;
  isFull: boolean;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const THIRTY_DAYS_MS = 30 * MS_PER_DAY;

function toEpochMs(value?: Timestamp | null): number | null {
  if (!value) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime();
  if (typeof value === 'string') {
    const clean = value.trim();
    if (!clean) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
      const parsedDate = Date.parse(`${clean}T00:00:00+08:00`);
      return Number.isNaN(parsedDate) ? null : parsedDate;
    }
    const parsed = Date.parse(clean);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function getTodayWitaYmd(nowMs: number): string {
  const witaDate = new Date(nowMs + 8 * 60 * 60 * 1000);
  return witaDate.toISOString().slice(0, 10);
}

export function parseWarrantyStatus(
  garansiSampai?: string | null,
  nowMs = Date.now()
): WarrantyStatusInfo {
  const clean = typeof garansiSampai === 'string' ? garansiSampai.trim() : '';
  if (!clean || !/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    return {
      state: 'tanpa_data',
      daysRemaining: null,
      label: 'Tanpa info garansi',
      badgeClass:
        'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
    };
  }

  const todayYmd = getTodayWitaYmd(nowMs);
  const todayUtc = Date.parse(`${todayYmd}T00:00:00Z`);
  const expiryUtc = Date.parse(`${clean}T00:00:00Z`);
  if (Number.isNaN(todayUtc) || Number.isNaN(expiryUtc)) {
    return {
      state: 'tanpa_data',
      daysRemaining: null,
      label: 'Tanggal garansi tidak valid',
      badgeClass:
        'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
    };
  }

  const diffDays = Math.round((expiryUtc - todayUtc) / MS_PER_DAY);
  if (diffDays < 0) {
    return {
      state: 'habis',
      daysRemaining: diffDays,
      label: `Garansi habis (${clean})`,
      badgeClass:
        'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-200 border border-rose-200 dark:border-rose-900',
    };
  }
  if (diffDays <= 30) {
    return {
      state: 'segera_habis',
      daysRemaining: diffDays,
      label: diffDays === 0 ? 'Garansi habis hari ini' : `Garansi sisa ${diffDays} hr`,
      badgeClass:
        'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200 border border-amber-200 dark:border-amber-900',
    };
  }
  return {
    state: 'aktif',
    daysRemaining: diffDays,
    label: `Garansi s.d. ${clean}`,
    badgeClass:
      'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-900',
  };
}

export function findAttachedDeviceForCustomer(
  customer: Pelanggan,
  perangkatList: InventarisPerangkat[]
): InventarisPerangkat | null {
  const cleanName = customer.nama.trim().toLowerCase();
  const cleanSn = (customer.sn_perangkat || '').trim().toLowerCase();
  const activeInstalled = perangkatList.filter(
    (d) => !d.diarsipkan && d.kondisi === 'Terpasang'
  );
  return (
    activeInstalled.find(
      (d) => cleanSn && (d.sn_normalized || '').trim().toLowerCase() === cleanSn
    ) ||
    activeInstalled.find(
      (d) => (d.lokasi_pemegang || '').trim().toLowerCase() === cleanName
    ) ||
    null
  );
}

export function computeCustomerHealthMap(
  pelangganList: Pelanggan[],
  gangguanList: LayananGangguan[],
  perbaikanList: Perbaikan[],
  perangkatList: InventarisPerangkat[],
  nowMs = Date.now()
): Map<string, CustomerHealthInfo> {
  const cutoffMs = nowMs - THIRTY_DAYS_MS;

  const gangguanByCust = new Map<string, LayananGangguan[]>();
  const seenGangguanIds = new Set<string>();
  for (const g of gangguanList) {
    if (g.diarsipkan) continue;
    seenGangguanIds.add(g.id);
    const list = gangguanByCust.get(g.pelanggan_id) || [];
    list.push(g);
    gangguanByCust.set(g.pelanggan_id, list);
  }

  const standalonePerbaikanByCust = new Map<string, Perbaikan[]>();
  for (const r of perbaikanList) {
    if (r.diarsipkan) continue;
    if (r.gangguan_id && seenGangguanIds.has(r.gangguan_id)) continue;
    const list = standalonePerbaikanByCust.get(r.pelanggan_id) || [];
    list.push(r);
    standalonePerbaikanByCust.set(r.pelanggan_id, list);
  }

  const result = new Map<string, CustomerHealthInfo>();
  for (const p of pelangganList) {
    const custG = gangguanByCust.get(p.id) || [];
    const custR = standalonePerbaikanByCust.get(p.id) || [];

    let incidentsLast30Days = 0;
    let activeGangguanCount = 0;
    let lastIncidentAtMs: number | null = null;

    for (const g of custG) {
      if (g.status !== 'Selesai') activeGangguanCount += 1;
      const ms = toEpochMs(g.created_at);
      if (ms !== null) {
        if (ms >= cutoffMs) incidentsLast30Days += 1;
        if (lastIncidentAtMs === null || ms > lastIncidentAtMs) lastIncidentAtMs = ms;
      }
    }

    for (const r of custR) {
      const ms = toEpochMs(r.created_at) ?? toEpochMs(r.tanggal);
      if (ms !== null) {
        if (ms >= cutoffMs) incidentsLast30Days += 1;
        if (lastIncidentAtMs === null || ms > lastIncidentAtMs) lastIncidentAtMs = ms;
      }
    }

    const totalIncidents = custG.length + custR.length;
    let level: Exclude<HealthLevel, 'rusak'> = 'sehat';
    if (incidentsLast30Days >= 2) {
      level = 'berulang';
    } else if (activeGangguanCount > 0 || totalIncidents >= 3) {
      level = 'perhatian';
    }

    const attachedDevice = findAttachedDeviceForCustomer(p, perangkatList);
    const warranty = parseWarrantyStatus(attachedDevice?.garansi_sampai, nowMs);

    result.set(p.id, {
      pelangganId: p.id,
      incidentsLast30Days,
      totalIncidents,
      activeGangguanCount,
      lastIncidentAtMs,
      level,
      attachedDevice,
      warranty,
    });
  }

  return result;
}

export function computeDeviceHealthMap(
  perangkatList: InventarisPerangkat[],
  pelangganList: Pelanggan[],
  gangguanList: LayananGangguan[],
  perbaikanList: Perbaikan[],
  nowMs = Date.now()
): Map<string, DeviceHealthInfo> {
  const customerHealth = computeCustomerHealthMap(
    pelangganList,
    gangguanList,
    perbaikanList,
    perangkatList,
    nowMs
  );

  const activeCustomers = pelangganList.filter((p) => !p.diarsipkan);
  const custBySn = new Map<string, Pelanggan>();
  const custByName = new Map<string, Pelanggan>();
  for (const c of activeCustomers) {
    const sn = (c.sn_perangkat || '').trim().toLowerCase();
    if (sn && !custBySn.has(sn)) custBySn.set(sn, c);
    const nm = c.nama.trim().toLowerCase();
    if (nm && !custByName.has(nm)) custByName.set(nm, c);
  }

  const repairCountByDevice = new Map<string, number>();
  for (const r of perbaikanList) {
    if (r.diarsipkan) continue;
    for (const devId of r.perangkat_ids || []) {
      repairCountByDevice.set(devId, (repairCountByDevice.get(devId) || 0) + 1);
    }
  }

  const result = new Map<string, DeviceHealthInfo>();
  for (const d of perangkatList) {
    const devSn = (d.sn_normalized || d.sn_serial || '').trim().toLowerCase();
    const devHolder = (d.lokasi_pemegang || '').trim().toLowerCase();
    const matchedCust =
      (devSn ? custBySn.get(devSn) : undefined) ||
      (devHolder ? custByName.get(devHolder) : undefined) ||
      null;

    const cHealth = matchedCust ? customerHealth.get(matchedCust.id) : undefined;
    const directRepairs = repairCountByDevice.get(d.id) || 0;
    const incidentsLast30Days = cHealth?.incidentsLast30Days ?? 0;
    const totalIncidents = Math.max(cHealth?.totalIncidents ?? 0, directRepairs);
    const activeGangguanCount = cHealth?.activeGangguanCount ?? 0;

    let level: HealthLevel = 'sehat';
    if (d.kondisi === 'Rusak') {
      level = 'rusak';
    } else if (incidentsLast30Days >= 2 || directRepairs >= 2) {
      level = 'berulang';
    } else if (activeGangguanCount > 0 || totalIncidents >= 3) {
      level = 'perhatian';
    }

    result.set(d.id, {
      deviceId: d.id,
      pelangganId: matchedCust?.id ?? null,
      pelangganNama: matchedCust?.nama ?? null,
      incidentsLast30Days,
      totalIncidents,
      repairCount: directRepairs,
      activeGangguanCount,
      level,
      warranty: parseWarrantyStatus(d.garansi_sampai, nowMs),
    });
  }

  return result;
}

export function computeOdpSummaries(
  odpList: OdpTiang[],
  pelangganList: Pelanggan[],
  gangguanList: LayananGangguan[]
): OdpSummaryInfo[] {
  const activeGangguanByCust = new Set<string>();
  for (const g of gangguanList) {
    if (!g.diarsipkan && g.status !== 'Selesai') {
      activeGangguanByCust.add(g.pelanggan_id);
    }
  }

  const customersByOdp = new Map<string, Pelanggan[]>();
  for (const p of pelangganList) {
    if (p.diarsipkan || !p.odp_id) continue;
    const list = customersByOdp.get(p.odp_id) || [];
    list.push(p);
    customersByOdp.set(p.odp_id, list);
  }

  return odpList.map((o) => {
    const connected = (customersByOdp.get(o.id) || []).slice().sort((a, b) => {
      const pa = a.port_odp ?? 9999;
      const pb = b.port_odp ?? 9999;
      if (pa !== pb) return pa - pb;
      return a.nama.localeCompare(b.nama, 'id');
    });
    const usedPortNumbers = new Set<number>();
    for (const c of connected) {
      if (typeof c.port_odp === 'number' && c.port_odp >= 1) {
        usedPortNumbers.add(c.port_odp);
      }
    }
    const usedCount = connected.length;
    const cap = Math.max(1, o.kapasitas_port || 8);
    const occupancyPct = Math.min(100, Math.round((usedCount / cap) * 100));
    const affectedCustomers = connected.filter((c) => activeGangguanByCust.has(c.id));

    return {
      odp: o,
      connectedCustomers: connected,
      usedPortNumbers,
      usedCount,
      activeGangguanCount: affectedCustomers.length,
      affectedCustomers,
      occupancyPct,
      isNearFull: usedCount >= Math.ceil(cap * 0.85) && usedCount < cap,
      isFull: usedCount >= cap,
    };
  });
}
