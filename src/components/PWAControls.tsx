import React, { useState } from 'react';
import { Download, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton({
  compact = false,
  showFallbackTrigger = false,
}: {
  compact?: boolean;
  showFallbackTrigger?: boolean;
}) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuideModal(true);
  };

  if (!isInstallable && !isIOS && !showFallbackTrigger) {
    return null;
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        data-hint="Pasang Malahotspot ke layar utama HP atau desktop agar terbuka layar penuh seperti aplikasi."
        className={
          compact
            ? 'px-2.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors'
            : 'px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors'
        }
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>{isIOS ? 'Pasang di iPhone' : 'Pasang App'}</span>
      </button>

      {showGuideModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
          onClick={() => setShowGuideModal(false)}
        >
          <div
            className="w-full max-w-sm rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2">
                <Smartphone className="w-5 h-5 text-emerald-600 shrink-0" />
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {isIOS ? 'Pasang di iPhone / iPad' : 'Pasang ke Layar Utama HP'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                aria-label="Tutup panduan instalasi"
                className="p-1 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="text-xs text-slate-600 dark:text-slate-300 space-y-2 list-decimal pl-4 leading-relaxed">
                <li>
                  Buka halaman ini menggunakan browser <strong>Safari</strong> di iPhone/iPad.
                </li>
                <li>
                  Ketuk ikon <Share className="inline w-3.5 h-3.5 mx-0.5 text-sky-600" />{' '}
                  <strong>Bagikan (Share)</strong> di bilah bawah/atas Safari.
                </li>
                <li>
                  Gulir ke bawah lalu pilih <strong>Tambahkan ke Layar Utama (Add to Home Screen)</strong>.
                </li>
              </ol>
            ) : (
              <ol className="text-xs text-slate-600 dark:text-slate-300 space-y-2 list-decimal pl-4 leading-relaxed">
                <li>
                  Buka alamat aplikasi langsung di tab baru browser <strong>Chrome / Edge</strong>{' '}
                  (bukan di dalam preview bingkai).
                </li>
                <li>
                  Ketuk menu titik tiga (<strong>⋮</strong>) di pojok kanan atas browser.
                </li>
                <li>
                  Pilih <strong>Instal aplikasi</strong> atau <strong>Tambahkan ke layar utama</strong>.
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuideModal(false)}
              className="w-full py-2 rounded-lg bg-slate-900 dark:bg-sky-600 text-white text-xs font-medium hover:opacity-90"
            >
              Mengerti
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-medium text-white shadow-lg no-print"
    >
      <WifiOff className="w-4 h-4 shrink-0" />
      <span>Offline — Koneksi terputus, perubahan menunggu jaringan kembali.</span>
    </div>
  );
}
