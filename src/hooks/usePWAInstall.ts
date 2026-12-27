import { useCallback, useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt: () => Promise<void>;
}

const DISMISS_STORAGE_KEY = 'sa-pwa-install-dismissed';

let cachedDeferredPrompt: BeforeInstallPromptEvent | null = null;

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    cachedDeferredPrompt = event as BeforeInstallPromptEvent;
    window.dispatchEvent(new CustomEvent('sa-pwa-prompt-ready'));
  });
  window.addEventListener('appinstalled', () => {
    cachedDeferredPrompt = null;
    window.dispatchEvent(new CustomEvent('sa-pwa-installed'));
  });
}

export function detectIsStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    nav.standalone === true
  );
}

export function detectIsIosSafari(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent || '';
  const isIosDevice = /iphone|ipad|ipod/i.test(ua);
  const isWebkit = /webkit/i.test(ua);
  const isOtherIosBrowser = /crios|fxios|edgios|opios/i.test(ua);
  return isIosDevice && isWebkit && !isOtherIosBrowser;
}

export async function clearNonStaticRuntimeStateOnLogout(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage?.removeItem('sa-external-app-launch-until-ms');
  } catch {
    // Ignore storage errors in restricted contexts
  }
  try {
    // Only clear transient caches outside Workbox precache if any exist; keep static app shell untouched.
    if ('caches' in window) {
      const cacheNames = await window.caches.keys();
      await Promise.all(
        cacheNames
          .filter((name) => !name.startsWith('workbox-precache'))
          .map((name) => window.caches.delete(name))
      );
    }
  } catch {
    // Ignore cache API failures in restricted contexts
  }
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(
    () => cachedDeferredPrompt
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(() => detectIsStandalone());
  const [isIosSafari] = useState<boolean>(() => detectIsIosSafari());
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [bannerDismissed, setBannerDismissed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem(DISMISS_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [showIosGuide, setShowIosGuide] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handlePromptReady = () => {
      setDeferredPrompt(cachedDeferredPrompt);
    };
    const handleInstalled = () => {
      cachedDeferredPrompt = null;
      setDeferredPrompt(null);
      setIsInstalled(true);
      setShowIosGuide(false);
    };
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    const mediaQuery = window.matchMedia?.('(display-mode: standalone)');
    const handleDisplayChange = () => setIsInstalled(detectIsStandalone());

    window.addEventListener('sa-pwa-prompt-ready', handlePromptReady);
    window.addEventListener('sa-pwa-installed', handleInstalled);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    mediaQuery?.addEventListener?.('change', handleDisplayChange);

    return () => {
      window.removeEventListener('sa-pwa-prompt-ready', handlePromptReady);
      window.removeEventListener('sa-pwa-installed', handleInstalled);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      mediaQuery?.removeEventListener?.('change', handleDisplayChange);
    };
  }, []);

  const triggerInstall = useCallback(async (): Promise<'installed' | 'dismissed' | 'ios_guide' | 'manual_instructions'> => {
    if (isInstalled) return 'installed';
    const activePrompt = cachedDeferredPrompt || deferredPrompt;
    if (activePrompt) {
      await activePrompt.prompt();
      const choice = await activePrompt.userChoice;
      if (choice.outcome === 'accepted') {
        cachedDeferredPrompt = null;
        setDeferredPrompt(null);
        setIsInstalled(true);
        return 'installed';
      }
      return 'dismissed';
    }
    setShowIosGuide(true);
    return isIosSafari ? 'ios_guide' : 'manual_instructions';
  }, [deferredPrompt, isInstalled, isIosSafari]);

  const dismissBanner = useCallback(() => {
    setBannerDismissed(true);
    try {
      window.localStorage.setItem(DISMISS_STORAGE_KEY, '1');
    } catch {
      // Ignore storage failures
    }
  }, []);

  return {
    canNativeInstall: Boolean(deferredPrompt),
    isInstalled,
    isIosSafari,
    isOnline,
    bannerDismissed,
    showIosGuide,
    setShowIosGuide,
    triggerInstall,
    dismissBanner,
  };
}
