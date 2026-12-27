import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, ImageUp, X, AlertTriangle } from 'lucide-react';
import { extractReceiptPayloadFromFile } from '../lib/receiptFileParser';
import type { ParsedReceiptVerificationQuery } from '../lib/receiptSecurity';
import {
  beginBackgroundPickerActivity,
  endBackgroundPickerActivity,
  markExternalAppLaunchWindow,
  shortenExternalAppLaunchGrace,
} from '../lib/portalService';

interface QrCodeScannerModalProps {
  open: boolean;
  onClose: () => void;
  onDetected: (payload: string, claimedOverrides?: Partial<ParsedReceiptVerificationQuery>) => void;
}

export function QrCodeScannerModal({ open, onClose, onDetected }: QrCodeScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraError, setCameraError] = useState<string>('');
  const [cameraActive, setCameraActive] = useState<boolean>(false);
  const [scanHint, setScanHint] = useState<string>(
    'Point your camera at a Success Allies receipt QR code, or upload a receipt image/PDF.'
  );

  useEffect(() => {
    if (!open) return;
    beginBackgroundPickerActivity(600_000);

    let cancelled = false;
    let rafId = 0;

    const stopStream = () => {
      if (rafId) cancelAnimationFrame(rafId);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      setCameraActive(false);
    };

    const startCamera = async () => {
      markExternalAppLaunchWindow(600_000);
      setCameraError('');
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setCameraError('Camera access is not available in this browser. Upload a receipt image, screenshot, or PDF below.');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
          setCameraActive(true);
        }

        const scanFrame = () => {
          if (cancelled) return;
          const video = videoRef.current;
          const canvas = canvasRef.current;
          if (video && canvas && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              canvas.width = video.videoWidth;
              canvas.height = video.videoHeight;
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const decoded = jsQR(imgData.data, imgData.width, imgData.height, {
                inversionAttempts: 'dontInvert',
              });
              if (decoded?.data) {
                stopStream();
                onDetected(decoded.data.trim());
                onClose();
                return;
              }
            }
          }
          rafId = requestAnimationFrame(scanFrame);
        };

        rafId = requestAnimationFrame(scanFrame);
      } catch {
        if (!cancelled) {
          setCameraError(
            'Unable to open camera (permission denied or unavailable). Upload a receipt image, screenshot, or PDF below instead.'
          );
        }
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      stopStream();
      endBackgroundPickerActivity(30_000);
    };
  }, [open, onClose, onDetected]);

  const handleFileUpload = async (file?: File | null) => {
    beginBackgroundPickerActivity(600_000);
    try {
      if (!file) return;
      setCameraError('');
      setScanHint('Decoding uploaded receipt file...');
      const extracted = await extractReceiptPayloadFromFile(file);
      if (extracted.queryInput) {
        onDetected(extracted.queryInput, extracted.claimedOverrides);
        onClose();
      } else {
        setCameraError(
          extracted.parseFailure ||
            'Invalid receipt or no readable QR code detected in that file. Try a clearer crop or enter the receipt number.'
        );
        setScanHint('Point your camera at a Success Allies receipt QR code, or upload a receipt image/PDF.');
      }
    } catch {
      setCameraError('Could not decode uploaded receipt file.');
    } finally {
      endBackgroundPickerActivity(60_000);
      shortenExternalAppLaunchGrace(60_000);
    }
  };

  if (!open) return null;

  return (
    <div
      data-camera-modal-open="true"
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
    >
      <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl max-w-md w-full p-5 space-y-4 shadow-xl">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Camera className="w-5 h-5 text-[#0E6B38] dark:text-[#6EE7A0]" />
            <h3 className="font-display font-bold text-sm text-[#14231B] dark:text-[#EAF2EC]">
              Scan Official Receipt QR Code
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] text-[#4B5E52] dark:text-[#9DB0A2] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">{scanHint}</p>

        <div className="relative rounded-xl overflow-hidden bg-black aspect-video flex items-center justify-center border border-[#DCE5DC] dark:border-[#2A3D30]">
          <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
          <canvas ref={canvasRef} className="hidden" />
          {!cameraActive && !cameraError && (
            <span className="absolute text-xs text-white/80">Starting camera scanner...</span>
          )}
          {cameraActive && (
            <div className="pointer-events-none absolute inset-6 border-2 border-[#6EE7A0]/70 rounded-xl" />
          )}
        </div>

        {cameraError && (
          <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{cameraError}</span>
          </div>
        )}

        <div className="flex flex-col sm:flex-row gap-2 pt-1">
          <label
            data-allow-background-picker="true"
            onPointerDown={() => markExternalAppLaunchWindow(600_000)}
            onTouchStart={() => markExternalAppLaunchWindow(600_000)}
            onClick={() => markExternalAppLaunchWindow(600_000)}
            className="flex-1 min-h-[42px] px-4 py-2 rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <ImageUp className="w-4 h-4" />
            Upload Receipt Image or PDF
            <input
              type="file"
              accept="image/*,application/pdf,.pdf"
              data-allow-background-picker="true"
              onClick={() => markExternalAppLaunchWindow(600_000)}
              className="sr-only"
              onChange={(e) => {
                void handleFileUpload(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] px-4 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] cursor-pointer"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
