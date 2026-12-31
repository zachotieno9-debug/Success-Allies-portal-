import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import type { UserAccount } from './types/portal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { BrandLogo } from './components/BrandLogo';
import { LandingPage } from './components/LandingPage';
import { OfflineBanner } from './components/PWAControls';
import { clearNonStaticRuntimeStateOnLogout, usePWAInstall } from './hooks/usePWAInstall';
import {
  extractConnectMeetingIdFromSearch,
  extractMeetingIdFromPathname,
} from './lib/connectHelpers';
import { importWithRetry, lazyWithRetry } from './lib/moduleLoader';

const loadAuthViewsModule = (allowReload = true) =>
  importWithRetry(() => import('./components/AuthViews'), 2, allowReload);
const AuthViews = lazyWithRetry(() =>
  loadAuthViewsModule(true).then((m) => ({ default: m.AuthViews }))
);
const InPortalAuthActionView = lazyWithRetry(() =>
  loadAuthViewsModule(true).then((m) => ({ default: m.InPortalAuthActionView }))
);
const PendingApprovalGate = lazyWithRetry(() =>
  loadAuthViewsModule(true).then((m) => ({ default: m.PendingApprovalGate }))
);
const AuthenticatedPortal = lazyWithRetry(() =>
  import('./components/AuthenticatedPortal').then((m) => ({ default: m.AuthenticatedPortal }))
);
const AboutPage = lazyWithRetry(() =>
  import('./components/PublicInfoPages').then((m) => ({ default: m.AboutPage }))
);
const PrivacyPolicyPage = lazyWithRetry(() =>
  import('./components/PublicInfoPages').then((m) => ({ default: m.PrivacyPolicyPage }))
);
const MembershipApplicationView = lazyWithRetry(() =>
  import('./components/MembershipApplicationView').then((m) => ({
    default: m.MembershipApplicationView,
  }))
);
const PublicReceiptVerificationView = lazyWithRetry(() =>
  import('./components/PublicReceiptVerificationView').then((m) => ({
    default: m.PublicReceiptVerificationView,
  }))
);

type PublicRoute = 'landing' | 'about' | 'privacy' | 'apply' | 'login' | 'signup' | 'forgot';

function PortalLoadingCard({ label }: { label: string }) {
  return (
    <div className="min-h-screen bg-[#FAFAF8] dark:bg-[#0F1A13] flex items-center justify-center p-6">
      <div className="flex items-center gap-3 text-sm text-[#4B5E52] dark:text-[#9DB0A2]">
        <BrandLogo size="sm" />
        <div className="w-4 h-4 rounded-full border-2 border-[#0E6B38] border-t-transparent animate-spin shrink-0" />
        <span>{label}</span>
      </div>
    </div>
  );
}

function clearLegacySessionHint(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem('sa-has-session');
  } catch {
    // Ignore storage errors
  }
}

function extractShareTargetTextFromLocation(): { sharedText: string; shouldScrubUrl: boolean } {
  if (typeof window === 'undefined') return { sharedText: '', shouldScrubUrl: false };
  const { pathname, search } = window.location;
  const params = new URLSearchParams(search);
  const hasAuthCode = Boolean(params.get('oobCode') && params.get('mode'));
  const isShareRoute = pathname === '/share-mpesa';
  if (!isShareRoute && (hasAuthCode || !params.has('text'))) {
    return { sharedText: '', shouldScrubUrl: false };
  }
  const parts = [params.get('text'), params.get('title'), params.get('url')]
    .map((v) => (v || '').trim())
    .filter(Boolean);
  const deduped = parts.filter((part, idx) => parts.indexOf(part) === idx);
  return {
    sharedText: deduped.join('\n').trim(),
    shouldScrubUrl: isShareRoute || params.has('text') || params.has('title') || params.has('url'),
  };
}

function detectInitialPublicView(): PublicRoute {
  if (typeof window === 'undefined') return 'landing';
  const path = window.location.pathname.toLowerCase();
  if (
    extractMeetingIdFromPathname(window.location.pathname) ||
    extractConnectMeetingIdFromSearch(window.location.search)
  ) {
    return 'login';
  }
  if (path === '/about') return 'about';
  if (path === '/privacy') return 'privacy';
  if (path === '/apply') return 'apply';
  if (path === '/login') return 'login';
  if (path === '/signup') return 'signup';
  if (path === '/share-mpesa') return 'login';
  return 'landing';
}

function PortalApp() {
  const { isOnline } = usePWAInstall();
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [, setAuthRefreshTick] = useState(0);
  const [userAccount, setUserAccount] = useState<UserAccount | null>(null);
  const [publicView, setPublicView] = useState<PublicRoute>(() => detectInitialPublicView());
  const [sessionLockNotice, setSessionLockNotice] = useState('');
  const [forceProfileNavTick, setForceProfileNavTick] = useState(0);

  const [pendingConnectMeetingId, setPendingConnectMeetingId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return (
      extractMeetingIdFromPathname(window.location.pathname) ||
      extractConnectMeetingIdFromSearch(window.location.search)
    );
  });

  const [initialShareExtraction] = useState(() => extractShareTargetTextFromLocation());
  const [pendingSharedMpesaText, setPendingSharedMpesaText] = useState<string>(
    () => initialShareExtraction.sharedText
  );

  const [authAction, setAuthAction] = useState<{
    mode: 'resetPassword' | 'verifyEmail';
    oobCode: string;
  } | null>(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    const mode = params.get('mode');
    const oobCode = params.get('oobCode');
    if ((mode === 'resetPassword' || mode === 'verifyEmail') && oobCode) {
      return { mode, oobCode };
    }
    return null;
  });
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      const saved = window.localStorage.getItem('sa-theme');
      if (saved === 'dark') return true;
      if (saved === 'light') return false;
      return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
    } catch {
      return false;
    }
  });

  const authListenerStartedRef = useRef(false);
  const authUnsubRef = useRef<(() => void) | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    clearLegacySessionHint();
    return () => {
      mountedRef.current = false;
      authUnsubRef.current?.();
      authUnsubRef.current = null;
    };
  }, []);

  useEffect(() => {
    // Register PWA Service Worker cleanly (static shell precache only)
    import('virtual:pwa-register')
      .then(({ registerSW }) => {
        registerSW({ immediate: true });
      })
      .catch(() => {
        // Ignore in dev or unsupported contexts
      });
  }, []);

  useEffect(() => {
    if (initialShareExtraction.shouldScrubUrl && typeof window !== 'undefined') {
      window.history.replaceState({}, '', '/');
    }
  }, [initialShareExtraction.shouldScrubUrl]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      window.localStorage.setItem('sa-theme', darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage errors
    }
  }, [darkMode]);

  useEffect(() => {
    if (authAction && typeof window !== 'undefined' && window.location.search) {
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [authAction]);

  const fetchUserDoc = useCallback(async (uid: string) => {
    const [{ doc, getDoc }, { db, handleFirestoreError, OperationType }] = await Promise.all([
      importWithRetry(() => import('firebase/firestore')),
      importWithRetry(() => import('./lib/firebase')),
    ]);
    try {
      const snap = await getDoc(doc(db, 'users', uid));
      if (!mountedRef.current) return;
      if (snap.exists()) {
        setUserAccount(snap.data() as UserAccount);
      } else {
        setUserAccount(null);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `users/${uid}`);
    }
  }, []);

  const startAuthListener = useCallback(() => {
    if (authListenerStartedRef.current) return;
    authListenerStartedRef.current = true;

    void Promise.all([
      importWithRetry(() => import('firebase/auth'), 2, false),
      importWithRetry(() => import('./lib/firebaseAuth'), 2, false),
    ])
      .then(([{ onAuthStateChanged }, { auth }]) => {
        if (!mountedRef.current) return;
        authUnsubRef.current = onAuthStateChanged(auth, async (u) => {
          if (!mountedRef.current) return;
          setFirebaseUser(u);
          if (u) {
            setSessionLockNotice('');
            await fetchUserDoc(u.uid);
          } else {
            setUserAccount(null);
          }
        });
      })
      .catch(() => {
        authListenerStartedRef.current = false;
      });
  }, [fetchUserDoc]);

  useEffect(() => {
    const needsAuthListener =
      publicView === 'login' ||
      publicView === 'signup' ||
      publicView === 'forgot' ||
      authAction !== null ||
      Boolean(pendingSharedMpesaText) ||
      Boolean(pendingConnectMeetingId);
    if (needsAuthListener) {
      startAuthListener();
    }
  }, [
    authAction,
    pendingConnectMeetingId,
    pendingSharedMpesaText,
    publicView,
    startAuthListener,
  ]);

  const handleOpenAuth = useCallback(
    (mode: 'login' | 'signup') => {
      void loadAuthViewsModule(true).catch(() => undefined);
      startAuthListener();
      setSessionLockNotice('');
      setPublicView(mode);
    },
    [startAuthListener]
  );

  const handleOpenPublicPage = useCallback((page: 'about' | 'privacy' | 'apply') => {
    setSessionLockNotice('');
    setPublicView(page);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  const handlePreloadAuth = useCallback(() => {
    void loadAuthViewsModule(false).catch(() => undefined);
    startAuthListener();
  }, [startAuthListener]);

  const handleLockSession = useCallback((reason: string) => {
    setFirebaseUser(null);
    setUserAccount(null);
    setPendingSharedMpesaText('');
    setSessionLockNotice(reason);
    setPublicView('login');
    void clearNonStaticRuntimeStateOnLogout();
    void loadAuthViewsModule(false).catch(() => undefined);
    void Promise.all([
      importWithRetry(() => import('firebase/auth'), 1, false),
      importWithRetry(() => import('./lib/firebaseAuth'), 1, false),
    ])
      .then(([{ signOut }, { auth }]) => signOut(auth))
      .catch(() => {
        // State is already locked locally; ignore transient teardown errors
      });
  }, []);

  const handleExplicitSignOut = useCallback(async () => {
    setFirebaseUser(null);
    setUserAccount(null);
    setPendingSharedMpesaText('');
    setPendingConnectMeetingId(null);
    setSessionLockNotice('');
    setPublicView('landing');
    await clearNonStaticRuntimeStateOnLogout();
    try {
      const [{ signOut }, { auth }] = await Promise.all([
        importWithRetry(() => import('firebase/auth'), 1, false),
        importWithRetry(() => import('./lib/firebaseAuth'), 1, false),
      ]);
      await signOut(auth);
    } catch {
      // Ignore transient teardown errors
    }
  }, []);

  const [isVerifyRoute, setIsVerifyRoute] = useState(() => {
    if (typeof window === 'undefined') return false;
    const p = window.location.pathname.toLowerCase();
    const s = window.location.search;
    return p === '/verify' || s.includes('receipt=') || s.includes('verifyReceipt=');
  });

  const isApprovedVerified = Boolean(
    firebaseUser &&
      firebaseUser.emailVerified &&
      userAccount?.status === 'approved' &&
      userAccount.role !== 'pending'
  );

  let viewContent: React.ReactNode;

  if (isVerifyRoute) {
    viewContent = (
      <Suspense fallback={<PortalLoadingCard label="Loading receipt verification..." />}>
        <PublicReceiptVerificationView
          onBackToPortal={() => {
            setIsVerifyRoute(false);
            if (typeof window !== 'undefined') {
              window.history.replaceState({}, '', '/');
            }
          }}
        />
      </Suspense>
    );
  } else if (authAction) {
    viewContent = (
      <Suspense fallback={<PortalLoadingCard label="Preparing account verification..." />}>
        <InPortalAuthActionView
          mode={authAction.mode}
          initialOobCode={authAction.oobCode}
          onEmailVerified={async () => {
            const { auth } = await importWithRetry(() => import('./lib/firebaseAuth'));
            if (auth.currentUser) {
              setFirebaseUser(auth.currentUser);
              setAuthRefreshTick((t) => t + 1);
              await fetchUserDoc(auth.currentUser.uid);
            }
          }}
          onDone={async (nextMode) => {
            setAuthAction(null);
            setPublicView(nextMode);
            const { auth } = await importWithRetry(() => import('./lib/firebaseAuth'));
            if (auth.currentUser && nextMode === 'forgot') {
              setForceProfileNavTick((t) => t + 1);
            }
          }}
          onCancel={() => {
            setAuthAction(null);
            setPublicView('landing');
          }}
        />
      </Suspense>
    );
  } else if (!firebaseUser) {
    if (publicView === 'login' || publicView === 'signup' || publicView === 'forgot') {
      const effectiveNotice =
        sessionLockNotice ||
        (pendingConnectMeetingId
          ? 'Sign in with your approved Success Allies account to join the Success Allies Connect meeting.'
          : pendingSharedMpesaText
            ? 'Sign in with your Treasurer account to screen and post the shared M-Pesa message.'
            : '');
      viewContent = (
        <Suspense fallback={<PortalLoadingCard label="Loading sign-in..." />}>
          <AuthViews
            initialMode={publicView}
            initialNotice={effectiveNotice}
            onBackToLanding={() => {
              setSessionLockNotice('');
              setPublicView('landing');
            }}
            onOpenPublicPage={handleOpenPublicPage}
          />
        </Suspense>
      );
    } else if (publicView === 'about') {
      viewContent = (
        <Suspense fallback={<PortalLoadingCard label="Loading About Success Allies..." />}>
          <AboutPage
            onBackToHome={() => setPublicView('landing')}
            onOpenAuth={handleOpenAuth}
            onNavigatePage={handleOpenPublicPage}
          />
        </Suspense>
      );
    } else if (publicView === 'privacy') {
      viewContent = (
        <Suspense fallback={<PortalLoadingCard label="Loading Privacy Policy..." />}>
          <PrivacyPolicyPage
            onBackToHome={() => setPublicView('landing')}
            onOpenAuth={handleOpenAuth}
            onNavigatePage={handleOpenPublicPage}
          />
        </Suspense>
      );
    } else if (publicView === 'apply') {
      viewContent = (
        <Suspense fallback={<PortalLoadingCard label="Loading Membership Application..." />}>
          <MembershipApplicationView
            isOnline={isOnline}
            onBackToHome={() => setPublicView('landing')}
            onOpenPrivacy={() => handleOpenPublicPage('privacy')}
            onOpenAuth={handleOpenAuth}
          />
        </Suspense>
      );
    } else {
      viewContent = (
        <LandingPage
          onOpenAuth={handleOpenAuth}
          onOpenPublicPage={handleOpenPublicPage}
          onPreloadAuth={handlePreloadAuth}
        />
      );
    }
  } else if (!isApprovedVerified || !userAccount) {
    viewContent = (
      <Suspense fallback={<PortalLoadingCard label="Checking account status..." />}>
        <PendingApprovalGate
          firebaseUser={firebaseUser}
          userAccount={userAccount}
          onRefreshUser={async () => {
            const { auth } = await importWithRetry(() => import('./lib/firebaseAuth'));
            if (auth.currentUser) {
              setFirebaseUser(auth.currentUser);
              setAuthRefreshTick((t) => t + 1);
              await fetchUserDoc(auth.currentUser.uid);
            } else {
              await fetchUserDoc(firebaseUser.uid);
            }
          }}
        />
      </Suspense>
    );
  } else {
    viewContent = (
      <Suspense fallback={<PortalLoadingCard label="Opening your Success Allies dashboard..." />}>
        <AuthenticatedPortal
          firebaseUser={firebaseUser}
          initialUserAccount={userAccount}
          darkMode={darkMode}
          onToggleDarkMode={() => setDarkMode((d) => !d)}
          onRefreshUserDoc={() => fetchUserDoc(firebaseUser.uid)}
          onLockSession={handleLockSession}
          onExplicitSignOut={handleExplicitSignOut}
          forceProfileNavTick={forceProfileNavTick}
          pendingSharedMpesaText={pendingSharedMpesaText}
          onClearSharedMpesaText={() => setPendingSharedMpesaText('')}
          pendingConnectMeetingId={pendingConnectMeetingId}
          onClearPendingConnectMeetingId={() => {
            setPendingConnectMeetingId(null);
            if (typeof window !== 'undefined') {
              const hasMeetingPath = Boolean(extractMeetingIdFromPathname(window.location.pathname));
              const hasConnectQuery = Boolean(extractConnectMeetingIdFromSearch(window.location.search));
              if (hasMeetingPath || hasConnectQuery) {
                window.history.replaceState({}, '', '/');
              }
            }
          }}
          isOnline={isOnline}
        />
      </Suspense>
    );
  }

  return (
    <>
      <OfflineBanner isOnline={isOnline} />
      {viewContent}
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <PortalApp />
    </ErrorBoundary>
  );
}
