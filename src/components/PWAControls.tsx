import { Download, Smartphone, WifiOff, X, Share } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function OfflineBanner({ isOnline }: { isOnline: boolean }) {
  if (isOnline) return null;
  return (
    <div
      role="status"
      className="bg-amber-50 dark:bg-amber-950/50 border-b border-amber-200 dark:border-amber-800 px-4 py-2 text-xs text-amber-900 dark:text-amber-200 flex items-center justify-center gap-2"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>
        <strong>You are offline.</strong> Cached portal shell is visible in read-only mode. Financial postings, approvals, and notice acknowledgements require an active internet connection.
      </span>
    </div>
  );
}

export function InstallGuideModal({
  open,
  isIosSafari,
  onClose,
}: {
  open: boolean;
  isIosSafari: boolean;
  onClose: () => void;
}) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pwa-install-guide-title"
    >
      <div className="bg-white dark:bg-[#17261D] border border-[#E2ECE5] dark:border-[#24392C] rounded-2xl max-w-md w-full p-5 shadow-xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#0E6B38]/10 text-[#0E6B38] dark:text-emerald-400 flex items-center justify-center">
              <Smartphone className="w-5 h-5" />
            </div>
            <div>
              <h3 id="pwa-install-guide-title" className="text-base font-bold text-[#14231B] dark:text-[#EDF4EE]">
                Install SuccessAlly App
              </h3>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                Add to your Home Screen for one-tap access and Android Share-to-PWA M-Pesa triage.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close install instructions"
            className="p-1.5 rounded-lg text-[#4B5E52] hover:bg-[#F3F7F4] dark:hover:bg-[#1E3126]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isIosSafari ? (
          <ol className="text-xs text-[#14231B] dark:text-[#EDF4EE] space-y-2.5 bg-[#FAFAF8] dark:bg-[#0F1A13] p-3.5 rounded-xl border border-[#E2ECE5] dark:border-[#24392C]">
            <li className="flex items-start gap-2">
              <span className="font-bold text-[#0E6B38]">1.</span>
              <span>
                Tap the <Share className="w-3.5 h-3.5 inline mx-0.5 text-[#0E6B38]" /> <strong>Share</strong> button in Safari&apos;s toolbar.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="font-bold text-[#0E6B38]">2.</span>
              <span>
                Scroll down and select <strong>Add to Home Screen</strong>.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="font-bold text-[#0E6B38]">3.</span>
              <span>
                Tap <strong>Add</strong> in the top corner to install <strong>SuccessAlly</strong>.
              </span>
            </li>
          </ol>
        ) : (
          <ol className="text-xs text-[#14231B] dark:text-[#EDF4EE] space-y-2.5 bg-[#FAFAF8] dark:bg-[#0F1A13] p-3.5 rounded-xl border border-[#E2ECE5] dark:border-[#24392C]">
            <li className="flex items-start gap-2">
              <span className="font-bold text-[#0E6B38]">1.</span>
              <span>
                Open your browser menu (<strong>⋮</strong> in Chrome, Edge, or Samsung Internet).
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="font-bold text-[#0E6B38]">2.</span>
              <span>
                Select <strong>Install app</strong> or <strong>Add to Home screen</strong>.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="font-bold text-[#0E6B38]">3.</span>
              <span>
                On Android, installing enables <strong>Share → SuccessAlly</strong> directly from M-Pesa/SMS apps for the Treasurer.
              </span>
            </li>
          </ol>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-[#0E6B38] text-white text-xs font-semibold hover:bg-[#09532B]"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}

export function PWAInstallButton({
  variant = 'outline',
  compact = false,
}: {
  variant?: 'outline' | 'solid';
  compact?: boolean;
}) {
  const { isInstalled, isIosSafari, showIosGuide, setShowIosGuide, triggerInstall } = usePWAInstall();

  if (isInstalled) {
    return null;
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void triggerInstall()}
        className={
          variant === 'solid'
            ? `inline-flex items-center gap-1.5 rounded-xl bg-[#0E6B38] text-white font-semibold hover:bg-[#09532B] transition-colors ${
                compact ? 'px-3 py-1.5 text-xs' : 'px-4 py-2.5 text-sm'
              }`
            : `inline-flex items-center gap-1.5 rounded-xl border border-[#D4E2D8] dark:border-[#24392C] bg-white dark:bg-[#17261D] text-[#14231B] dark:text-[#EDF4EE] font-semibold hover:bg-[#F3F7F4] dark:hover:bg-[#1E3126] transition-colors ${
                compact ? 'px-2.5 py-1.5 text-xs' : 'px-3.5 py-2 text-xs'
              }`
        }
        title="Install SuccessAlly on your phone or computer"
      >
        <Download className="w-3.5 h-3.5 text-[#0E6B38] dark:text-emerald-400 shrink-0" />
        <span>Install App</span>
      </button>
      <InstallGuideModal
        open={showIosGuide}
        isIosSafari={isIosSafari}
        onClose={() => setShowIosGuide(false)}
      />
    </>
  );
}
