import { useEffect, useRef, useState } from 'react';
import { Camera, X } from 'lucide-react';
import jsQR from 'jsqr';

interface CameraQrScannerModalProps {
  onCode: (code: string) => void;
  onClose: () => void;
}

/**
 * Live camera QR scanning (Phase 5g): keeps scanning — every decoded code
 * is handed to onCode (POS adds it to the cart). Falls back gracefully when
 * camera permission is denied (USB scanner field in POS still works).
 */
export function CameraQrScannerModal({ onCode, onClose }: CameraQrScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [lastCode, setLastCode] = useState<string>('');

  useEffect(() => {
    let stream: MediaStream | null = null;
    let raf = 0;
    let cancelled = false;
    const lastSeen = new Map<string, number>();

    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: facing, width: { ideal: 720 } },
          audio: false,
        });
      } catch {
        if (!cancelled) setError('Camera kholna milena — permission allow garnuhos, wa USB scanner use garnuhos.');
        return;
      }
      if (cancelled) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      await video.play().catch(() => undefined);

      const tick = () => {
        if (cancelled) return;
        const v = videoRef.current;
        const canvas = canvasRef.current;
        if (v && canvas && v.readyState === v.HAVE_ENOUGH_DATA) {
          canvas.width = v.videoWidth;
          canvas.height = v.videoHeight;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
            const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const decoded = jsQR(imageData.data, imageData.width, imageData.height);
            if (decoded?.data) {
              const code = decoded.data.trim();
              const now = Date.now();
              if (code && now - (lastSeen.get(code) ?? 0) > 1200) {
                lastSeen.set(code, now);
                setLastCode(code);
                onCode(code);
              }
            }
          }
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    };

    void start();
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [facing, onCode]);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-lg w-full max-w-sm shadow-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Camera className="w-4 h-4" /> Scan QR / Barcode
          </h2>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700" aria-label="Close"><X className="w-4 h-4" /></button>
        </div>
        <div className="p-4 space-y-3">
          <div className="relative bg-slate-900 rounded-lg overflow-hidden aspect-[4/3]">
            <video ref={videoRef} className="w-full h-full object-cover" playsInline muted />
            <canvas ref={canvasRef} className="hidden" />
            {error && (
              <div className="absolute inset-0 flex items-center justify-center p-4 text-center">
                <p className="text-xs text-white">{error}</p>
              </div>
            )}
          </div>
          {lastCode && <p className="text-xs text-slate-600">Last scanned: <span className="font-mono font-semibold text-slate-900">{lastCode}</span> — cart ma add bhaisakyo hola.</p>}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setFacing((f) => (f === 'environment' ? 'user' : 'environment'))}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md"
            >
              Switch Camera
            </button>
            <button type="button" onClick={onClose} className="ml-auto px-4 py-2 text-xs font-semibold text-white bg-[#107c41] hover:bg-[#0d6835] rounded-md">
              Done
            </button>
          </div>
          <p className="text-[11px] text-slate-400">QR label ko SKU scan garda product cart ma add huncha. Scan gardai rahan sakinchha.</p>
        </div>
      </div>
    </div>
  );
}
