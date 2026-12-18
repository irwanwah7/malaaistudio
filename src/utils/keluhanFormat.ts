export interface ParsedKeluhanFields {
  nama: string;
  alamat: string;
  nomer: string;
  keluhan: string;
  hasStructuredFields: boolean;
}

export const DEFAULT_KELUHAN_TEMPLATE = [
  'nama    : ',
  'alamat  : ',
  'nomer   : ',
  'keluhan : ',
].join('\n');

export function formatKeluhanTemplate(fields: {
  nama?: string | null;
  alamat?: string | null;
  nomer?: string | null;
  keluhan?: string | null;
}): string {
  const clean = (v?: string | null) => (typeof v === 'string' ? v.trim() : '');
  return [
    `nama    : ${clean(fields.nama)}`,
    `alamat  : ${clean(fields.alamat)}`,
    `nomer   : ${clean(fields.nomer)}`,
    `keluhan : ${clean(fields.keluhan)}`,
  ].join('\n');
}

const KEY_LINE_RE =
  /^\s*(nama|name|pelanggan|alamat|lokasi|address|nomer|nomor|no\.?\s*wa|no\.?\s*hp|nowa|no|wa|hp|telp|telepon|keluhan|masalah|gangguan|keterangan)\s*[:=]\s*(.*)$/i;

function mapKeyToField(rawKey: string): 'nama' | 'alamat' | 'nomer' | 'keluhan' | null {
  const key = rawKey.trim().toLowerCase().replace(/\s+/g, ' ');
  if (key === 'nama' || key === 'name' || key === 'pelanggan') return 'nama';
  if (key === 'alamat' || key === 'lokasi' || key === 'address') return 'alamat';
  if (
    key === 'nomer' ||
    key === 'nomor' ||
    key === 'no' ||
    key === 'no wa' ||
    key === 'no. wa' ||
    key === 'no hp' ||
    key === 'no. hp' ||
    key === 'nowa' ||
    key === 'wa' ||
    key === 'hp' ||
    key === 'telp' ||
    key === 'telepon'
  ) {
    return 'nomer';
  }
  if (key === 'keluhan' || key === 'masalah' || key === 'gangguan' || key === 'keterangan') {
    return 'keluhan';
  }
  return null;
}

export function parseStructuredKeluhan(rawText?: string | null): ParsedKeluhanFields {
  if (!rawText || typeof rawText !== 'string') {
    return {
      nama: '',
      alamat: '',
      nomer: '',
      keluhan: '',
      hasStructuredFields: false,
    };
  }

  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  let nama = '';
  let alamat = '';
  let nomer = '';
  const keluhanLines: string[] = [];
  let hasStructuredFields = false;
  let activeField: 'nama' | 'alamat' | 'nomer' | 'keluhan' | null = null;

  for (const line of lines) {
    const match = line.match(KEY_LINE_RE);
    if (match) {
      const mapped = mapKeyToField(match[1]);
      const val = (match[2] || '').trim();
      if (mapped) {
        hasStructuredFields = true;
        activeField = mapped;
        if (mapped === 'nama') {
          nama = val;
        } else if (mapped === 'alamat') {
          alamat = val;
        } else if (mapped === 'nomer') {
          nomer = val;
        } else if (mapped === 'keluhan') {
          if (val) keluhanLines.push(val);
        }
        continue;
      }
    }

    const trimmedLine = line.trim();
    if (trimmedLine && activeField === 'keluhan') {
      keluhanLines.push(trimmedLine);
    }
  }

  return {
    nama: nama.trim(),
    alamat: alamat.trim(),
    nomer: nomer.trim(),
    keluhan: hasStructuredFields ? keluhanLines.join('\n').trim() : rawText.trim(),
    hasStructuredFields,
  };
}

export function isKeluhanTemplateEmpty(rawText?: string | null): boolean {
  const parsed = parseStructuredKeluhan(rawText);
  if (!parsed.hasStructuredFields) {
    return !(rawText || '').trim();
  }
  return !parsed.nama && !parsed.alamat && !parsed.nomer && !parsed.keluhan;
}

export function extractKeluhanSummary(rawText?: string | null): string {
  const parsed = parseStructuredKeluhan(rawText);
  if (parsed.keluhan) return parsed.keluhan.replace(/\n+/g, ' ');
  return (rawText || '').trim().replace(/\n+/g, ' ');
}

export function isPlaceholderPhoneValue(rawPhone?: string | null): boolean {
  const clean = (rawPhone || '').trim().toLowerCase();
  if (!clean) return true;
  if (/^[-x*0_.\s]+$/i.test(clean)) return true;
  return clean === 'n/a' || clean === 'tidak ada';
}
