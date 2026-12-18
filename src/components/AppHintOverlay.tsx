import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { HelpCircle, X } from 'lucide-react';

interface ActiveHint {
  title: string;
  description: string;
  rect: DOMRect;
  isTouch: boolean;
}

const HINT_SKIP_SELECTOR = '[data-no-hint="true"]';
const INTERACTIVE_SELECTOR =
  '[data-hint], button, a[href], [role="button"], select, label[for], label:has(input[type="file"])';

function normalizeText(raw: string | null | undefined): string {
  return (raw || '').replace(/\s+/g, ' ').trim();
}

function resolveSmartFallbackHint(labelText: string, el: HTMLElement): string {
  const lower = labelText.toLowerCase();

  if (!lower && !el.getAttribute('aria-label') && !el.getAttribute('title')) {
    return '';
  }

  if (lower.includes('export csv') || lower.includes('ekspor')) {
    return 'Unduh daftar data pada halaman ini ke file CSV (bisa dibuka di Excel / Spreadsheet).';
  }
  if (lower.includes('arsip')) {
    return lower.includes('tampil') || lower.includes('lihat') || lower.includes('sembunyi')
      ? 'Beralih antara melihat data aktif atau data yang sudah diarsipkan.'
      : 'Pindahkan data ini ke arsip agar tidak tampil di daftar aktif tanpa menghapus riwayat.';
  }
  if (lower.includes('pulih')) {
    return 'Kembalikan data dari arsip agar kembali aktif di daftar utama.';
  }
  if (lower.includes('tambah pelanggan')) {
    return 'Buka formulir untuk mendaftarkan data pelanggan baru beserta lokasi dan foto rumah.';
  }
  if (lower.includes('tambah') || lower.includes('buat baru') || lower.includes('catat')) {
    return 'Buka formulir untuk menambahkan catatan data baru ke modul ini.';
  }
  if (lower.includes('edit') || lower.includes('ubah')) {
    return 'Ubah rincian data yang dipilih (untuk Teknisi tertentu akan dikirim sebagai usulan ke Admin).';
  }
  if (lower.includes('hapus')) {
    return 'Hapus data atau lampiran yang dipilih.';
  }
  if (lower.includes('simpan')) {
    return 'Simpan perubahan yang sudah Anda isi ke database server.';
  }
  if (lower.includes('batal')) {
    return 'Tutup formulir atau batalkan perubahan yang belum disimpan.';
  }
  if (lower.includes('muat ulang') || lower.includes('refresh')) {
    return 'Ambil data terbaru langsung dari server.';
  }
  if (lower.includes('scan qr') || lower.includes('pindai')) {
    return 'Buka kamera HP untuk memindai QR Code absen harian.';
  }
  if (lower.includes('buat kunci acak') || lower.includes('buat token acak')) {
    return 'Buat kode rahasia acak yang kuat secara otomatis.';
  }
  if (lower.includes('salin')) {
    return 'Salin teks atau kode ini ke clipboard agar mudah ditempel.';
  }
  if (lower.includes('uji koneksi sheets')) {
    return 'Periksa apakah Webhook URL dan Token Apps Script sudah terhubung dengan Google Sheets.';
  }
  if (lower.includes('uji akses drive')) {
    return 'Pastikan Apps Script Anda sudah memakai kode terbaru dan memiliki izin akses Google Drive.';
  }
  if (lower.includes('pindahkan') && lower.includes('drive')) {
    return 'Pindahkan foto lama dari Cloud SQL ke Google Drive tanpa merusak tautan foto yang ada.';
  }
  if (lower.includes('sinkron')) {
    return 'Kirim data terbaru sekarang juga ke Google Spreadsheet Anda.';
  }
  if (lower.includes('kelola')) {
    return 'Buka halaman penuh modul ini untuk menambah, memperbarui, atau menugaskan teknisi.';
  }
  if (lower.includes('kirim')) {
    return 'Kirim data, pesan, atau laporan ini sekarang.';
  }
  if (lower.includes('setuju') || lower.includes('terima')) {
    return 'Setujui pengajuan ini agar perubahan langsung diterapkan ke sistem.';
  }
  if (lower.includes('tolak')) {
    return 'Tolak pengajuan ini dan sertakan alasan penolakan jika diperlukan.';
  }
  if (lower.includes('tarik')) {
    return 'Batalkan pengajuan usulan perubahan yang masih menunggu persetujuan.';
  }
  if (lower.includes('belum selesai')) {
    return 'Tampilkan hanya tugas yang masih aktif atau sedang berjalan.';
  }
  if (lower.includes('semua riwayat') || lower.includes('semua')) {
    return 'Tampilkan seluruh data termasuk yang sudah selesai.';
  }
  if (lower.includes('foto') || el.querySelector('input[type="file"]')) {
    return 'Pilih atau ambil foto (otomatis dikompres agar upload cepat dan hemat kuota).';
  }
  if (lower.includes('print') || lower.includes('cetak')) {
    return 'Cetak laporan atau simpan tampilan ini sebagai PDF.';
  }

  return '';
}

function resolveHintFromElement(target: EventTarget | null): {
  el: HTMLElement;
  title: string;
  description: string;
} | null {
  if (!(target instanceof Element)) return null;
  if (target.closest(HINT_SKIP_SELECTOR)) return null;

  const el = target.closest(INTERACTIVE_SELECTOR);
  if (!(el instanceof HTMLElement)) return null;
  if (el.closest(HINT_SKIP_SELECTOR)) return null;

  const explicit = normalizeText(el.getAttribute('data-hint'));
  const attrTitle = normalizeText(el.getAttribute('title'));
  const ariaLabel = normalizeText(el.getAttribute('aria-label'));
  const textLabel = normalizeText(el.textContent).slice(0, 60);
  const displayTitle = ariaLabel || textLabel || attrTitle || 'Tombol';

  if (explicit) {
    return { el, title: displayTitle, description: explicit };
  }
  if (attrTitle && attrTitle.length >= 6 && attrTitle.toLowerCase() !== textLabel.toLowerCase()) {
    return { el, title: displayTitle, description: attrTitle };
  }

  const fallback = resolveSmartFallbackHint(textLabel || ariaLabel, el);
  if (fallback) {
    return { el, title: displayTitle, description: fallback };
  }

  return null;
}

export function AppHintOverlay({ enabled }: { enabled: boolean }) {
  const [activeHint, setActiveHint] = useState<ActiveHint | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const touchTimerRef = useRef<number | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const longPressTriggeredRef = useRef<boolean>(false);
  const suppressClickUntilRef = useRef<number>(0);

  const clearTimers = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    if (touchTimerRef.current !== null) {
      window.clearTimeout(touchTimerRef.current);
      touchTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (!enabled) {
      clearTimers();
      longPressTriggeredRef.current = false;
      setActiveHint(null);
      return;
    }

    const onPointerOver = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const resolved = resolveHintFromElement(e.target);
      if (!resolved) return;

      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
      }
      const { el, title, description } = resolved;
      hoverTimerRef.current = window.setTimeout(() => {
        if (!document.body.contains(el)) return;
        setActiveHint({
          title,
          description,
          rect: el.getBoundingClientRect(),
          isTouch: false,
        });
      }, 360);
    };

    const onPointerOut = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const fromEl = e.target instanceof Element ? e.target.closest(INTERACTIVE_SELECTOR) : null;
      const toEl =
        e.relatedTarget instanceof Element ? e.relatedTarget.closest(INTERACTIVE_SELECTOR) : null;
      if (fromEl && fromEl === toEl) return;

      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
        hoverTimerRef.current = null;
      }
      setActiveHint((prev) => (prev && !prev.isTouch ? null : prev));
    };

    const onTouchStart = (e: TouchEvent) => {
      const touch = e.touches[0];
      if (!touch) return;
      if (e.target instanceof Element && e.target.closest('[data-hint-card="true"]')) {
        return;
      }

      longPressTriggeredRef.current = false;
      setActiveHint(null);
      const resolved = resolveHintFromElement(e.target);
      if (!resolved) return;

      touchStartRef.current = { x: touch.clientX, y: touch.clientY };
      if (touchTimerRef.current !== null) {
        window.clearTimeout(touchTimerRef.current);
      }

      const { el, title, description } = resolved;
      touchTimerRef.current = window.setTimeout(() => {
        if (!document.body.contains(el)) return;
        longPressTriggeredRef.current = true;
        suppressClickUntilRef.current = Date.now() + 800;
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate(15);
        }
        setActiveHint({
          title,
          description,
          rect: el.getBoundingClientRect(),
          isTouch: true,
        });
      }, 450);
    };

    const onTouchMove = (e: TouchEvent) => {
      const touch = e.touches[0];
      const start = touchStartRef.current;
      if (!touch || !start) return;
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      if (dx * dx + dy * dy > 100) {
        if (touchTimerRef.current !== null) {
          window.clearTimeout(touchTimerRef.current);
          touchTimerRef.current = null;
        }
      }
    };

    const onTouchEnd = () => {
      touchStartRef.current = null;
      if (touchTimerRef.current !== null) {
        window.clearTimeout(touchTimerRef.current);
        touchTimerRef.current = null;
      }
      if (longPressTriggeredRef.current) {
        suppressClickUntilRef.current = Date.now() + 450;
        longPressTriggeredRef.current = false;
      }
    };

    const onClickCapture = (e: MouseEvent) => {
      if (longPressTriggeredRef.current || Date.now() < suppressClickUntilRef.current) {
        e.preventDefault();
        e.stopPropagation();
        longPressTriggeredRef.current = false;
        suppressClickUntilRef.current = 0;
      } else if (!(e.target instanceof Element && e.target.closest('[data-hint-card="true"]'))) {
        setActiveHint(null);
      }
    };

    const onContextMenuCapture = (e: MouseEvent) => {
      if (longPressTriggeredRef.current || Date.now() < suppressClickUntilRef.current) {
        e.preventDefault();
      }
    };

    const onScrollOrKey = (e: Event) => {
      if (e.type === 'keydown' && (e as KeyboardEvent).key !== 'Escape') return;
      clearTimers();
      setActiveHint(null);
    };

    document.addEventListener('pointerover', onPointerOver, true);
    document.addEventListener('pointerout', onPointerOut, true);
    document.addEventListener('touchstart', onTouchStart, { passive: true, capture: true });
    document.addEventListener('touchmove', onTouchMove, { passive: true, capture: true });
    document.addEventListener('touchend', onTouchEnd, { passive: true, capture: true });
    document.addEventListener('touchcancel', onTouchEnd, { passive: true, capture: true });
    document.addEventListener('click', onClickCapture, true);
    document.addEventListener('contextmenu', onContextMenuCapture, true);
    window.addEventListener('scroll', onScrollOrKey, true);
    document.addEventListener('keydown', onScrollOrKey);

    return () => {
      clearTimers();
      document.removeEventListener('pointerover', onPointerOver, true);
      document.removeEventListener('pointerout', onPointerOut, true);
      document.removeEventListener('touchstart', onTouchStart, true);
      document.removeEventListener('touchmove', onTouchMove, true);
      document.removeEventListener('touchend', onTouchEnd, true);
      document.removeEventListener('touchcancel', onTouchEnd, true);
      document.removeEventListener('click', onClickCapture, true);
      document.removeEventListener('contextmenu', onContextMenuCapture, true);
      window.removeEventListener('scroll', onScrollOrKey, true);
      document.removeEventListener('keydown', onScrollOrKey);
    };
  }, [enabled]);

  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card || !activeHint) return;

    const cardRect = card.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 10;

    let x = activeHint.rect.left + activeHint.rect.width / 2 - cardRect.width / 2;
    x = Math.max(margin, Math.min(vw - cardRect.width - margin, x));

    let y = activeHint.rect.bottom + 8;
    if (y + cardRect.height > vh - margin) {
      y = activeHint.rect.top - cardRect.height - 8;
    }
    y = Math.max(margin, Math.min(vh - cardRect.height - margin, y));

    card.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
  }, [activeHint]);

  if (!enabled || !activeHint) return null;

  return (
    <div
      ref={cardRef}
      data-hint-card="true"
      role="status"
      aria-live="polite"
      className={`fixed top-0 left-0 z-[70] max-w-[290px] sm:max-w-xs rounded-xl bg-slate-900 text-slate-100 dark:bg-slate-800 border border-slate-700 shadow-xl px-3.5 py-2.5 text-xs leading-relaxed no-print ${
        activeHint.isTouch ? 'pointer-events-auto' : 'pointer-events-none'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-sky-300 min-w-0">
          <HelpCircle className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{activeHint.title}</span>
        </div>
        {activeHint.isTouch && (
          <button
            type="button"
            data-no-hint="true"
            onClick={() => setActiveHint(null)}
            aria-label="Tutup petunjuk"
            className="p-0.5 -mr-1 -mt-0.5 rounded text-slate-400 hover:text-white shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      <p className="mt-1 text-slate-200">{activeHint.description}</p>
      {activeHint.isTouch && (
        <p className="mt-1.5 text-[10px] text-slate-400">
          Ketuk area lain untuk menutup · Matikan lewat ikon (?) di atas
        </p>
      )}
    </div>
  );
}
