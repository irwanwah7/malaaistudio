import React, { useEffect, useRef, useState } from 'react';
import { Camera, RefreshCw, ScanBarcode, X } from 'lucide-react';
import type { IScannerControls } from '@zxing/browser';

export function BarcodeScannerModal({
  open,
  title = 'Pindai Barcode / QR Serial Number',
  onDetected,
  onClose,
}: {
  open: boolean;
  title?: string;
  onDetected: (value: string) => void;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const stopCamera = () => {
    try {
      controlsRef.current?.stop();
    } catch {
      // Abaikan
    }
    controlsRef.current = null;
    const video = videoRef.current;
    if (video && video.srcObject) {
      const stream = video.srcObject as MediaStream;
      stream.getTracks().forEach((track) => track.stop());
      video.srcObject = null;
    }
  };

  useEffect(() => {
    if (!open) {
      stopCamera();
      return;
    }

    let cancelled = false;

    const startScanner = async () => {
      setError(null);
      setStarting(true);

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setError('Browser atau perangkat ini tidak mendukung akses kamera.');
        setStarting(false);
        return;
      }

      try {
        const { BrowserMultiFormatReader } = await import('@zxing/browser');
        if (cancelled) return;

        const reader = new BrowserMultiFormatReader();
        const list = await BrowserMultiFormatReader.listVideoInputDevices().catch(() => []);
        if (!cancelled) {
          setDevices(list);
        }

        const videoEl = videoRef.current;
        if (!videoEl || cancelled) {
          setStarting(false);
          return;
        }

        let handled = false;
        const handleResult = (rawText: string) => {
          if (handled || cancelled) return;
          const cleaned = rawText.trim();
          if (!cleaned) return;
          handled = true;
          stopCamera();
          onDetectedRef.current(cleaned);
          onCloseRef.current();
        };

        const controls = selectedDeviceId
          ? await reader.decodeFromVideoDevice(selectedDeviceId, videoEl, (result) => {
              if (result) {
                handleResult(result.getText());
              }
            })
          : await reader.decodeFromConstraints(
              {
                video: {
                  facingMode: { ideal: 'environment' },
                },
              },
              videoEl,
              (result) => {
                if (result) {
                  handleResult(result.getText());
                }
              }
            );

        if (cancelled) {
          controls.stop();
          return;
        }
        controlsRef.current = controls;
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : '';
          if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('denied')) {
            setError('Izin kamera ditolak. Izinkan akses kamera pada browser untuk memindai SN.');
          } else {
            setError('Kamera tidak dapat dibuka. Pastikan tidak sedang dipakai aplikasi lain.');
          }
        }
      } finally {
        if (!cancelled) {
          setStarting(false);
        }
      }
    };

    void startScanner();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [open, selectedDeviceId]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            <ScanBarcode className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            <span>{title}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          {devices.length > 1 && (
            <div className="flex items-center gap-2">
              <Camera className="w-4 h-4 text-slate-500 shrink-0" />
              <select
                value={selectedDeviceId}
                onChange={(e) => setSelectedDeviceId(e.target.value)}
                className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">Kamera Belakang Otomatis</option>
                {devices.map((dev, idx) => (
                  <option key={dev.deviceId} value={dev.deviceId}>
                    {dev.label || `Kamera ${idx + 1}`}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="relative aspect-[4/3] w-full rounded-xl overflow-hidden bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-center">
            <video
              ref={videoRef}
              muted
              playsInline
              autoPlay
              className="w-full h-full object-cover"
            />
            {starting && !error && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950/70 text-white text-xs">
                <RefreshCw className="w-5 h-5 animate-spin" />
                <span>Membuka kamera...</span>
              </div>
            )}
            {!error && (
              <div className="pointer-events-none absolute inset-x-8 top-1/2 -translate-y-1/2 h-24 border-2 border-sky-400/80 rounded-lg" />
            )}
          </div>

          {error ? (
            <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          ) : (
            <p className="text-xs text-slate-500 text-center">
              Arahkan kamera ke stiker barcode atau QR Serial Number pada bagian belakang router/ONT.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

export function SnInputWithScan({
  value,
  onChange,
  onKeyDown,
  placeholder = 'SN / Serial router...',
  disabled = false,
  className = 'w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950',
  scanTitle = 'Pindai Barcode / QR Serial Number',
  compact = false,
}: {
  value: string;
  onChange: (next: string) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  scanTitle?: string;
  compact?: boolean;
}) {
  const [scannerOpen, setScannerOpen] = useState(false);

  return (
    <>
      <div className="flex items-stretch gap-1.5">
        <input
          type="text"
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          className={`flex-1 min-w-0 ${className}`}
        />
        {!disabled && (
          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            title="Scan Barcode / QR SN lewat kamera"
            className={`${
              compact ? 'px-2 py-1 text-xs' : 'px-2.5 py-2 text-xs'
            } rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 shrink-0`}
          >
            <ScanBarcode className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            <span className="hidden sm:inline">Scan</span>
          </button>
        )}
      </div>

      <BarcodeScannerModal
        open={scannerOpen}
        title={scanTitle}
        onDetected={(val) => onChange(val)}
        onClose={() => setScannerOpen(false)}
      />
    </>
  );
}
