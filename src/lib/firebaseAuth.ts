import {
  browserPopupRedirectResolver,
  getAuth,
  inMemoryPersistence,
  initializeAuth,
  sendEmailVerification,
  sendPasswordResetEmail,
  type ActionCodeSettings,
  type Auth,
  type User,
} from 'firebase/auth';
import { app, connectedFirebaseConfig } from './firebaseApp';

let authInstance: Auth;
try {
  authInstance = initializeAuth(app, {
    persistence: inMemoryPersistence,
    popupRedirectResolver: browserPopupRedirectResolver,
  });
} catch {
  authInstance = getAuth(app);
}

export const auth = authInstance;
export { connectedFirebaseConfig };

let portalActionSettingsSupported = true;

function getPortalActionCodeSettings(): ActionCodeSettings | null {
  if (!portalActionSettingsSupported) return null;
  if (typeof window === 'undefined' || !window.location?.origin) return null;
  return {
    url: window.location.origin,
    handleCodeInApp: true,
  };
}

export async function sendPortalPasswordResetEmail(email: string): Promise<void> {
  const cleanEmail = email.trim();
  const isRunAppPreview =
    typeof window !== 'undefined' && window.location?.hostname?.endsWith('.run.app');
  const settings = isRunAppPreview ? null : getPortalActionCodeSettings();
  if (!settings) {
    await sendPasswordResetEmail(auth, cleanEmail);
    return;
  }
  try {
    await sendPasswordResetEmail(auth, cleanEmail, settings);
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === 'auth/unauthorized-continue-uri' || code === 'auth/invalid-continue-uri') {
      portalActionSettingsSupported = false;
      await sendPasswordResetEmail(auth, cleanEmail);
      return;
    }
    throw err;
  }
}

export async function sendPortalEmailVerification(user: User): Promise<void> {
  const isRunAppPreview =
    typeof window !== 'undefined' && window.location?.hostname?.endsWith('.run.app');
  const settings = isRunAppPreview ? null : getPortalActionCodeSettings();
  if (!settings) {
    await sendEmailVerification(user);
    return;
  }
  try {
    await sendEmailVerification(user, settings);
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === 'auth/unauthorized-continue-uri' || code === 'auth/invalid-continue-uri') {
      portalActionSettingsSupported = false;
      await sendEmailVerification(user);
      return;
    }
    throw err;
  }
}

export function extractAuthActionParams(rawInput: string): {
  mode: string | null;
  oobCode: string | null;
} {
  const trimmed = rawInput.trim();
  if (!trimmed) return { mode: null, oobCode: null };

  try {
    const parsed = trimmed.includes('://')
      ? new URL(trimmed)
      : trimmed.includes('?') || trimmed.includes('oobCode=')
        ? new URL(`https://placeholder.local/${trimmed.startsWith('?') ? trimmed : `?${trimmed}`}`)
        : null;
    if (parsed) {
      const oobCode = parsed.searchParams.get('oobCode');
      const mode = parsed.searchParams.get('mode');
      if (oobCode) return { mode, oobCode };
    }
  } catch {
    // Fall back to regex/raw extraction below
  }

  const match = trimmed.match(/(?:^|[?&])oobCode=([^&\s]+)/);
  if (match?.[1]) {
    return { mode: 'resetPassword', oobCode: decodeURIComponent(match[1]) };
  }

  return { mode: 'resetPassword', oobCode: trimmed };
}
