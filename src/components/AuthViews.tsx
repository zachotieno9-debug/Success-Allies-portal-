import { useEffect, useState } from 'react';
import {
  applyActionCode,
  confirmPasswordReset,
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  linkWithPopup,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  verifyPasswordResetCode,
  type User,
} from 'firebase/auth';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  MailCheck,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import {
  auth,
  connectedFirebaseConfig,
  extractAuthActionParams,
  sendPortalEmailVerification,
  sendPortalPasswordResetEmail,
} from '../lib/firebaseAuth';
import type { UserAccount } from '../types/portal';
import { BrandLogo } from './BrandLogo';

interface AuthViewsProps {
  initialMode: 'login' | 'signup' | 'forgot';
  initialNotice?: string;
  onBackToLanding: () => void;
  onOpenPublicPage?: (page: 'about' | 'privacy' | 'apply') => void;
}

function mapAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  switch (code) {
    case 'auth/operation-not-allowed':
      return `Sign-in method is not enabled yet on Firebase project "${connectedFirebaseConfig.projectId}". Open Firebase Console → Authentication → Sign-in method → enable Email/Password and Google, then save.`;
    case 'auth/unauthorized-domain': {
      const host = typeof window !== 'undefined' ? window.location.hostname : 'this preview domain';
      return `Google Sign-In is already allowed on https://success-allies-2026-za.web.app/, but "${host}" is not listed under Firebase Console → Authentication → Settings → Authorized domains yet. Add "${host}" there to test in preview, or sign in on your live website.`;
    }
    case 'auth/popup-blocked':
      return 'Your browser blocked the Google sign-in window. Please allow popups for this site and tap Continue with Google again.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'The Google sign-in window was closed before completing. Please try again.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email. Sign in with your email and password first, then tap Verify Instantly with Google.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Please sign in or reset your password.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password. Please check your credentials and try again.';
    case 'auth/weak-password':
      return 'Password should be at least 6 characters long.';
    case 'auth/too-many-requests':
      return 'Too many email requests were sent in a short time. Firebase pauses sending new emails for a few minutes. Please check your Gmail Inbox, Updates, All Mail, AND Spam folder for an earlier email—or tap "Verify Instantly with Google" if you use Gmail.';
    case 'auth/network-request-failed':
      return 'Network connection to Firebase was interrupted (auth/network-request-failed). Check your mobile data or Wi-Fi, disable any ad-blocker/VPN, or open the preview in a full browser tab, then try again.';
    case 'auth/expired-action-code':
      return 'This link or code has expired (valid for 1 hour). Please request a new reset email once.';
    case 'auth/invalid-action-code':
      return 'This link or code is invalid, already used, or was replaced by a newer email.';
    default:
      return err instanceof Error ? err.message : 'Authentication request failed.';
  }
}

export function AuthViews({
  initialMode,
  initialNotice = '',
  onBackToLanding,
  onOpenPublicPage,
}: AuthViewsProps) {
  const [mode, setMode] = useState<'login' | 'signup' | 'forgot'>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [nextOfKin, setNextOfKin] = useState('');
  const [pastedCodeInput, setPastedCodeInput] = useState('');
  const [manualResetCode, setManualResetCode] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState(initialNotice);

  useEffect(() => {
    if (initialNotice) {
      setMode('login');
      setError('');
      setInfo(initialNotice);
    }
  }, [initialNotice]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setLoading(true);
    try {
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      const { createInitialUserRecords } = await import('../lib/portalService');
      await createInitialUserRecords({
        uid: cred.user.uid,
        displayName: cred.user.displayName || email.split('@')[0] || 'Member',
        email: cred.user.email || email.trim(),
        phone: '',
        nextOfKin: '',
      });
      if (!cred.user.emailVerified) {
        try {
          await sendPortalEmailVerification(cred.user);
        } catch {
          // Non-fatal if Firebase rate-limits; PendingApprovalGate offers Resend + Google instant verification
        }
      }
    } catch (err) {
      setError(mapAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError('');
    setInfo('');
    setLoading(true);
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const cred = await signInWithPopup(auth, provider);
      const { createInitialUserRecords } = await import('../lib/portalService');
      await createInitialUserRecords({
        uid: cred.user.uid,
        displayName: cred.user.displayName || cred.user.email?.split('@')[0] || 'Member',
        email: cred.user.email || '',
        phone: '',
        nextOfKin: '',
      });
    } catch (err) {
      setError(mapAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    if (displayName.trim().length < 2) {
      setError('Please enter your full name (at least 2 characters).');
      return;
    }
    setLoading(true);
    try {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      await updateProfile(cred.user, { displayName: displayName.trim() });
      const { createInitialUserRecords } = await import('../lib/portalService');
      await createInitialUserRecords({
        uid: cred.user.uid,
        displayName: displayName.trim(),
        email: email.trim(),
        phone: phone.trim(),
        nextOfKin: nextOfKin.trim(),
      });
      await sendPortalEmailVerification(cred.user);
      setInfo('Account created and verification email sent. Please verify your email address.');
    } catch (err) {
      setError(mapAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setLoading(true);
    try {
      await sendPortalPasswordResetEmail(email);
      setInfo(
        'Password reset email sent. Open the newest email in your inbox within 1 hour to create your new password inside the portal (or paste the link below).'
      );
    } catch (err) {
      setError(mapAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleOpenPastedCode = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    const { oobCode } = extractAuthActionParams(pastedCodeInput);
    if (!oobCode || oobCode.length < 10) {
      setError('Please paste the full reset link from your email or a valid reset code.');
      return;
    }
    setManualResetCode(oobCode);
  };

  if (manualResetCode) {
    return (
      <InPortalAuthActionView
        mode="resetPassword"
        initialOobCode={manualResetCode}
        onDone={(nextMode) => {
          setManualResetCode(null);
          setPastedCodeInput('');
          setMode(nextMode);
          setError('');
          setInfo(
            nextMode === 'login'
              ? 'Password updated successfully. Sign in below with your new password.'
              : ''
          );
        }}
        onCancel={() => {
          setManualResetCode(null);
          setMode('forgot');
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#FAFAF8] dark:bg-[#0F1A13] flex flex-col justify-center px-4 py-8">
      <div className="max-w-md w-full mx-auto space-y-5">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={onBackToLanding}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#0E6B38] dark:hover:text-[#6EE7A0] cursor-pointer min-h-[44px]"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Home
          </button>
        </div>

        <div className="bg-white border border-[#DCE5DC] rounded-xl p-6 sm:p-8 space-y-6">
          <div className="flex items-center gap-4">
            <BrandLogo size="md" />
            <div>
              <h1 className="font-display text-xl font-bold text-[#14231B]">
                {mode === 'login' && 'Member Sign-In'}
                {mode === 'signup' && 'Register Group Account'}
                {mode === 'forgot' && 'Reset Password'}
              </h1>
              <p className="text-xs text-[#4B5E52] mt-0.5">
                Success Allies · Email & Password Portal
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1 p-1 bg-[#F3F6F3] rounded-lg border border-[#DCE5DC]">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
                setInfo('');
              }}
              className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                mode === 'login' ? 'bg-white text-[#14231B] shadow-xs' : 'text-[#4B5E52] hover:text-[#14231B]'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setError('');
                setInfo('');
              }}
              className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                mode === 'signup' ? 'bg-white text-[#14231B] shadow-xs' : 'text-[#4B5E52] hover:text-[#14231B]'
              }`}
            >
              Sign Up
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('forgot');
                setError('');
                setInfo('');
              }}
              className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                mode === 'forgot' ? 'bg-white text-[#14231B] shadow-xs' : 'text-[#4B5E52] hover:text-[#14231B]'
              }`}
            >
              Reset
            </button>
          </div>

          {error && (
            <div role="alert" className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="leading-relaxed">{error}</span>
            </div>
          )}

          {info && (
            <div role="status" className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="leading-relaxed">{info}</span>
            </div>
          )}

          {(mode === 'login' || mode === 'signup') && (
            <div className="space-y-3">
              <button
                type="button"
                disabled={loading}
                onClick={() => void handleGoogleSignIn()}
                className="w-full py-2.5 px-4 min-h-[44px] rounded-lg border border-[#DCE5DC] bg-white hover:bg-[#F3F6F3] text-sm font-semibold text-[#14231B] flex items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:opacity-60"
              >
                <svg aria-hidden="true" viewBox="0 0 24 24" className="w-4 h-4 shrink-0">
                  <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
                  <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z" />
                  <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z" />
                  <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z" />
                </svg>
                Continue with Google
              </button>
              <div className="relative flex items-center py-1">
                <div className="flex-grow border-t border-[#DCE5DC]" />
                <span className="shrink mx-3 text-[11px] font-medium text-[#4B5E52]">
                  or use email &amp; password
                </span>
                <div className="flex-grow border-t border-[#DCE5DC]" />
              </div>
            </div>
          )}

          {mode === 'login' && (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label htmlFor="login-email" className="block text-xs font-semibold text-[#14231B] mb-1.5">
                  Email Address
                </label>
                <input
                  id="login-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="member@example.com"
                  className="w-full px-3.5 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] text-sm focus:outline-none focus:ring-2 focus:ring-[#0E6B38]"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="login-password" className="block text-xs font-semibold text-[#14231B]">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('forgot');
                      setError('');
                      setInfo('');
                    }}
                    className="text-xs font-medium text-[#0E6B38] hover:underline cursor-pointer"
                  >
                    Forgot password?
                  </button>
                </div>
                <input
                  id="login-password"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full px-3.5 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] text-sm focus:outline-none focus:ring-2 focus:ring-[#0E6B38]"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 min-h-[44px] rounded-lg bg-[#0E6B38] text-white text-sm font-semibold hover:bg-[#0B572D] disabled:opacity-60 transition-colors cursor-pointer"
              >
                {loading ? 'Signing In...' : 'Sign In'}
              </button>
            </form>
          )}

          {mode === 'signup' && (
            <form onSubmit={handleSignup} className="space-y-3.5">
              <div>
                <label htmlFor="signup-name" className="block text-xs font-semibold text-[#14231B] mb-1">
                  Full Name
                </label>
                <input
                  id="signup-name"
                  type="text"
                  required
                  maxLength={80}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="e.g. Jane Wanjiku"
                  className="w-full px-3.5 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] text-sm focus:outline-none focus:ring-2 focus:ring-[#0E6B38]"
                />
              </div>
              <div>
                <label htmlFor="signup-email" className="block text-xs font-semibold text-[#14231B] mb-1">
                  Email Address
                </label>
                <input
                  id="signup-email"
                  type="email"
                  required
                  maxLength={160}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full px-3.5 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] text-sm focus:outline-none focus:ring-2 focus:ring-[#0E6B38]"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="signup-phone" className="block text-xs font-semibold text-[#14231B] mb-1">
                    Phone (Private)
                  </label>
                  <input
                    id="signup-phone"
                    type="tel"
                    maxLength={32}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="07XX XXX XXX"
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] text-sm focus:outline-none focus:ring-2 focus:ring-[#0E6B38]"
                  />
                </div>
                <div>
                  <label htmlFor="signup-kin" className="block text-xs font-semibold text-[#14231B] mb-1">
                    Next of Kin (Optional)
                  </label>
                  <input
                    id="signup-kin"
                    type="text"
                    maxLength={120}
                    value={nextOfKin}
                    onChange={(e) => setNextOfKin(e.target.value)}
                    placeholder="Contact name"
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] text-sm focus:outline-none focus:ring-2 focus:ring-[#0E6B38]"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="signup-password" className="block text-xs font-semibold text-[#14231B] mb-1">
                  Password (min 6 chars)
                </label>
                <input
                  id="signup-password"
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Create a strong password"
                  className="w-full px-3.5 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] text-sm focus:outline-none focus:ring-2 focus:ring-[#0E6B38]"
                />
              </div>
              <p className="text-xs text-[#4B5E52]">
                New accounts start as <strong>Pending Approval</strong> with no privileged access until
                approved by the Chairperson or administrator.
              </p>
              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 min-h-[44px] rounded-lg bg-[#0E6B38] text-white text-sm font-semibold hover:bg-[#0B572D] disabled:opacity-60 transition-colors cursor-pointer"
              >
                {loading ? 'Creating Account...' : 'Create Pending Account'}
              </button>
            </form>
          )}

          {mode === 'forgot' && (
            <div className="space-y-5">
              <form onSubmit={handleForgot} className="space-y-4">
                <div>
                  <label htmlFor="reset-email" className="block text-xs font-semibold text-[#14231B] mb-1.5">
                    Registered Email Address
                  </label>
                  <input
                    id="reset-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="member@example.com"
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] text-sm focus:outline-none focus:ring-2 focus:ring-[#0E6B38]"
                  />
                </div>
                <p className="text-xs text-[#4B5E52] leading-relaxed">
                  Request the email <strong>once</strong>, then open the <strong>newest</strong> email
                  within 1 hour. Sending a new request invalidates older reset links.
                </p>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3 min-h-[44px] rounded-lg bg-[#0E6B38] text-white text-sm font-semibold hover:bg-[#0B572D] disabled:opacity-60 transition-colors cursor-pointer inline-flex items-center justify-center gap-2"
                >
                  <KeyRound className="w-4 h-4" />
                  {loading ? 'Sending Link...' : 'Send Password Reset Email'}
                </button>
              </form>

              <form onSubmit={handleOpenPastedCode} className="pt-4 border-t border-[#DCE5DC] space-y-2.5">
                <label htmlFor="paste-reset-link" className="block text-xs font-semibold text-[#14231B]">
                  Already received the reset email? Paste the link or code here
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    id="paste-reset-link"
                    type="text"
                    value={pastedCodeInput}
                    onChange={(e) => setPastedCodeInput(e.target.value)}
                    placeholder="Paste reset link or oobCode..."
                    className="flex-1 px-3 py-2 min-h-[42px] rounded-lg border border-[#DCE5DC] text-xs focus:outline-none focus:ring-2 focus:ring-[#0E6B38]"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 min-h-[42px] rounded-lg border border-[#DCE5DC] bg-[#F3F6F3] text-xs font-semibold text-[#14231B] hover:bg-[#E7EFE7] cursor-pointer whitespace-nowrap"
                  >
                    Continue In Portal
                  </button>
                </div>
              </form>
            </div>
          )}

          <div className="pt-4 border-t border-[#DCE5DC] text-center text-xs text-[#4B5E52] space-y-2">
            <div>
              Need help signing in or joining the group? Email{' '}
              <a
                href="mailto:help.successallies2026@gmail.com?subject=Success%20Allies%20Sign-In%20Help"
                className="font-semibold text-[#0E6B38] hover:underline"
              >
                help.successallies2026@gmail.com
              </a>
            </div>
            {onOpenPublicPage && (
              <div className="flex flex-wrap items-center justify-center gap-3 pt-1 text-[11px]">
                <button
                  type="button"
                  onClick={() => onOpenPublicPage('apply')}
                  className="font-semibold text-[#0E6B38] hover:underline cursor-pointer"
                >
                  Apply to Join
                </button>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => onOpenPublicPage('about')}
                  className="hover:text-[#0E6B38] cursor-pointer"
                >
                  About Success Allies
                </button>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => onOpenPublicPage('privacy')}
                  className="hover:text-[#0E6B38] cursor-pointer"
                >
                  Privacy Policy
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

interface InPortalAuthActionProps {
  mode: 'resetPassword' | 'verifyEmail';
  initialOobCode: string;
  onDone: (nextMode: 'login' | 'forgot') => void;
  onCancel: () => void;
  onEmailVerified?: () => Promise<void>;
}

export function InPortalAuthActionView({
  mode,
  initialOobCode,
  onDone,
  onCancel,
  onEmailVerified,
}: InPortalAuthActionProps) {
  const [oobCode] = useState(initialOobCode);
  const [checking, setChecking] = useState(true);
  const [verifiedEmail, setVerifiedEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function verifyCode() {
      setChecking(true);
      setError('');
      try {
        if (mode === 'resetPassword') {
          const emailForCode = await verifyPasswordResetCode(auth, oobCode);
          if (!cancelled) {
            setVerifiedEmail(emailForCode);
          }
        } else {
          await applyActionCode(auth, oobCode);
          if (auth.currentUser) {
            await auth.currentUser.reload();
            await auth.currentUser.getIdToken(true);
          }
          if (onEmailVerified) {
            await onEmailVerified();
          }
          if (!cancelled) {
            setCompleted(true);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(mapAuthError(err));
        }
      } finally {
        if (!cancelled) {
          setChecking(false);
        }
      }
    }
    void verifyCode();
    return () => {
      cancelled = true;
    };
  }, [mode, oobCode, onEmailVerified]);

  const handleConfirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (newPassword.length < 6) {
      setError('New password must be at least 6 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match. Please enter the same password twice.');
      return;
    }
    setSubmitting(true);
    try {
      await confirmPasswordReset(auth, oobCode, newPassword);
      if (auth.currentUser) {
        await signOut(auth);
      }
      setCompleted(true);
    } catch (err) {
      setError(mapAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAFAF8] flex flex-col justify-center px-4 py-8">
      <div className="max-w-md w-full mx-auto space-y-5">
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#4B5E52] hover:text-[#0E6B38] cursor-pointer min-h-[40px]"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Portal
        </button>

        <div className="bg-white border border-[#DCE5DC] rounded-xl p-6 sm:p-8 space-y-5">
          <div className="flex items-center gap-4">
            <BrandLogo size="md" />
            <div>
              <h1 className="font-display text-xl font-bold text-[#14231B]">
                {mode === 'resetPassword' ? 'Create New Password' : 'Email Verification'}
              </h1>
              <p className="text-xs text-[#4B5E52] mt-0.5">
                Success Allies · In-Portal Security Check
              </p>
            </div>
          </div>

          {checking && (
            <div className="p-4 rounded-lg bg-[#F3F6F3] border border-[#DCE5DC] text-xs text-[#4B5E52]">
              Validating your security link...
            </div>
          )}

          {!checking && error && (
            <div className="space-y-4">
              <div role="alert" className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="space-y-1 leading-relaxed">
                  <div className="font-semibold">Unable to use this link</div>
                  <div>{error}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onDone(mode === 'resetPassword' ? 'forgot' : 'login')}
                className="w-full py-3 min-h-[44px] rounded-lg bg-[#0E6B38] text-white text-sm font-semibold hover:bg-[#0B572D] cursor-pointer"
              >
                {mode === 'resetPassword' ? 'Request a Fresh Reset Email' : 'Return to Sign In'}
              </button>
            </div>
          )}

          {!checking && !error && completed && (
            <div className="space-y-4">
              <div role="status" className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="space-y-1 leading-relaxed">
                  <div className="font-semibold">
                    {mode === 'resetPassword' ? 'Password updated' : 'Email verified'}
                  </div>
                  <div>
                    {mode === 'resetPassword'
                      ? `Your new password for ${verifiedEmail} is ready.`
                      : 'Your email address has been verified for Success Allies.'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onDone('login')}
                className="w-full py-3 min-h-[44px] rounded-lg bg-[#0E6B38] text-white text-sm font-semibold hover:bg-[#0B572D] cursor-pointer"
              >
                {mode === 'resetPassword' ? 'Sign In With New Password' : 'Continue to Portal'}
              </button>
            </div>
          )}

          {!checking && !error && !completed && mode === 'resetPassword' && (
            <form onSubmit={handleConfirmReset} className="space-y-4">
              <div className="p-3 rounded-lg bg-[#F3F6F3] border border-[#DCE5DC] text-xs text-[#14231B]">
                Account: <strong>{verifiedEmail}</strong>
              </div>

              <div>
                <label htmlFor="new-portal-password" className="block text-xs font-semibold text-[#14231B] mb-1.5">
                  New Password (min 6 characters)
                </label>
                <div className="relative">
                  <input
                    id="new-portal-password"
                    type={showPasswords ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Enter new password"
                    className="w-full pl-3.5 pr-11 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] text-sm focus:outline-none focus:ring-2 focus:ring-[#0E6B38]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPasswords(!showPasswords)}
                    aria-label={showPasswords ? 'Hide passwords' : 'Show passwords'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-[#4B5E52] hover:text-[#14231B] cursor-pointer"
                  >
                    {showPasswords ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="confirm-portal-password" className="block text-xs font-semibold text-[#14231B] mb-1.5">
                  Confirm New Password
                </label>
                <input
                  id="confirm-portal-password"
                  type={showPasswords ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter new password"
                  className="w-full px-3.5 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] text-sm focus:outline-none focus:ring-2 focus:ring-[#0E6B38]"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3 min-h-[44px] rounded-lg bg-[#0E6B38] text-white text-sm font-semibold hover:bg-[#0B572D] disabled:opacity-60 transition-colors cursor-pointer inline-flex items-center justify-center gap-2"
              >
                <KeyRound className="w-4 h-4" />
                {submitting ? 'Updating Password...' : 'Save New Password'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

interface PendingGateProps {
  firebaseUser: User;
  userAccount: UserAccount | null;
  onRefreshUser: () => Promise<void>;
}

export function PendingApprovalGate({
  firebaseUser,
  userAccount,
  onRefreshUser,
}: PendingGateProps) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [cooldownSec, setCooldownSec] = useState(0);
  const [pastedVerifyInput, setPastedVerifyInput] = useState('');

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSec((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSec]);

  useEffect(() => {
    if (firebaseUser.emailVerified) return;
    const handleFocus = () => {
      void firebaseUser
        .reload()
        .then(async () => {
          if (auth.currentUser?.emailVerified) {
            await auth.currentUser.getIdToken(true);
            await onRefreshUser();
          }
        })
        .catch(() => {
          // Ignore passive reload errors
        });
    };
    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, [firebaseUser, onRefreshUser]);

  const handleResendVerification = async () => {
    if (cooldownSec > 0) return;
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      await sendPortalEmailVerification(firebaseUser);
      setCooldownSec(60);
      setMsg(
        'Verification email sent. Check your Gmail Inbox and Spam folder, click the link once, then tap "I Clicked the Link — Check Status".'
      );
    } catch (e) {
      const code = (e as { code?: string })?.code;
      if (code === 'auth/too-many-requests') {
        setCooldownSec(60);
      }
      setErr(mapAuthError(e));
    } finally {
      setBusy(false);
    }
  };

  const handleRefresh = async () => {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      await firebaseUser.reload();
      if (auth.currentUser?.emailVerified) {
        await auth.currentUser.getIdToken(true);
      }
      await onRefreshUser();
      setMsg(
        auth.currentUser?.emailVerified
          ? 'Email verified status confirmed.'
          : 'Not verified yet. Open the verification email in your Inbox or Spam folder and click the link inside it (or paste the link below).'
      );
    } catch (e) {
      setErr(mapAuthError(e));
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyFromPastedLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    const { oobCode } = extractAuthActionParams(pastedVerifyInput);
    if (!oobCode || oobCode.length < 10) {
      setErr('Paste the full verification link from your email (from Inbox or Spam).');
      return;
    }
    setBusy(true);
    try {
      await applyActionCode(auth, oobCode);
      await firebaseUser.reload();
      await firebaseUser.getIdToken(true);
      await onRefreshUser();
      setPastedVerifyInput('');
      setMsg('Email verified successfully inside the portal.');
    } catch (error) {
      setErr(mapAuthError(error));
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyWithGoogle = async () => {
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({
        prompt: 'select_account',
        ...(firebaseUser.email ? { login_hint: firebaseUser.email } : {}),
      });
      try {
        await linkWithPopup(firebaseUser, provider);
      } catch (linkErr) {
        const code = (linkErr as { code?: string })?.code;
        if (code === 'auth/credential-already-in-use') {
          await signInWithPopup(auth, provider);
        } else if (code !== 'auth/provider-already-linked') {
          throw linkErr;
        }
      }
      if (auth.currentUser) {
        await auth.currentUser.reload();
        await auth.currentUser.getIdToken(true);
      }
      await onRefreshUser();
      if (auth.currentUser?.emailVerified) {
        setMsg('Email verified instantly with Google.');
      } else {
        setErr(
          `Please select the exact Gmail account (${firebaseUser.email || 'matching your portal email'}) when signing in with Google.`
        );
      }
    } catch (e) {
      setErr(mapAuthError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAFAF8] dark:bg-[#0F1A13] flex items-center justify-center p-4">
      <div className="max-w-lg w-full bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-6 sm:p-8 space-y-6">
        <div className="flex items-center gap-4">
          <BrandLogo size="md" />
          <div>
            <h1 className="font-display text-xl font-bold text-[#14231B] dark:text-[#EAF2EC]">
              {!firebaseUser.emailVerified
                ? 'Verify Your Email Address'
                : userAccount?.status === 'rejected'
                  ? 'Request Not Approved'
                  : userAccount?.status === 'suspended'
                    ? 'Account Suspended'
                    : 'Pending Chairperson Approval'}
            </h1>
            <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
              Signed in as {firebaseUser.email}
            </p>
          </div>
        </div>

        {!firebaseUser.emailVerified ? (
          <div className="space-y-4">
            <div className="p-4 rounded-lg bg-emerald-50/70 dark:bg-[#132018] border border-emerald-200 dark:border-[#2A3D30] space-y-2.5">
              <div className="text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                Fastest Option (Recommended for Gmail Users)
              </div>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
                Verify <strong>{firebaseUser.email}</strong> instantly without waiting for an email
                link:
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleVerifyWithGoogle()}
                className="w-full py-2.5 px-4 min-h-[44px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
              >
                Verify Instantly with Google
              </button>
            </div>

            <div className="p-4 rounded-lg bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] space-y-2 text-sm text-[#14231B] dark:text-[#EAF2EC]">
              <div className="flex items-center gap-2 font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                <MailCheck className="w-4 h-4 shrink-0" />
                Or Verify Using the Email Link
              </div>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
                A verification email is sent automatically to <strong>{firebaseUser.email}</strong>{' '}
                when you sign up or sign in. Open Gmail and check <strong>Primary</strong>,{' '}
                <strong>All Mail</strong>, <strong>Updates</strong>, and <strong>Spam</strong> for an
                email from{' '}
                <code className="font-mono-num">noreply@success-allies-2026-za.firebaseapp.com</code>
                , click the link inside it, then tap <strong>I Clicked the Link — Check Status</strong>.
              </p>
              <p className="text-[11px] text-[#A56D0A] dark:text-[#FBBF24] leading-relaxed">
                If you do not see an email after 2 minutes, tap <strong>Resend Verification Email</strong>{' '}
                once (do not tap repeatedly).
              </p>
            </div>

            <form
              onSubmit={handleVerifyFromPastedLink}
              className="p-3.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] space-y-2"
            >
              <label
                htmlFor="paste-verify-link"
                className="block text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC]"
              >
                Or paste the verification link from your email here:
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  id="paste-verify-link"
                  type="text"
                  value={pastedVerifyInput}
                  onChange={(e) => setPastedVerifyInput(e.target.value)}
                  placeholder="https://success-allies-2026-za.firebaseapp.com/__/auth/action?..."
                  className="flex-1 px-3 py-2 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-xs text-[#14231B] dark:text-[#EAF2EC]"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 min-h-[44px] rounded-lg border border-[#0E6B38] text-[#0E6B38] dark:text-[#6EE7A0] dark:border-[#6EE7A0] text-xs font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] whitespace-nowrap cursor-pointer disabled:opacity-60"
                >
                  Verify Link
                </button>
              </div>
            </form>
          </div>
        ) : userAccount?.status === 'rejected' ? (
          <div className="p-4 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 space-y-2 text-sm text-red-900 dark:text-red-200">
            <div className="flex items-center gap-2 font-semibold">
              <ShieldAlert className="w-4 h-4" />
              Membership Request Not Approved
            </div>
            <p className="text-xs leading-relaxed">
              Your membership request was not approved by the Chairperson. Please contact the
              Chairperson or Secretary if you believe this was in error.
            </p>
          </div>
        ) : userAccount?.status === 'suspended' ? (
          <div className="p-4 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 space-y-2 text-sm text-red-900 dark:text-red-200">
            <div className="flex items-center gap-2 font-semibold">
              <ShieldAlert className="w-4 h-4" />
              Access Restricted
            </div>
            <p className="text-xs leading-relaxed">
              Your account has been suspended by group leadership. Please contact the Chairperson or
              Secretary for review.
            </p>
          </div>
        ) : (
          <div className="p-4 rounded-lg bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] space-y-2 text-sm text-[#14231B] dark:text-[#EAF2EC]">
            <div className="flex items-center gap-2 font-semibold text-[#A56D0A] dark:text-[#FBBF24]">
              <Clock className="w-4 h-4" />
              Step 2 of 2: Awaiting Role Assignment
            </div>
            <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
              Your email is verified, and your account status is <strong>Pending</strong>. To protect
              group financial records, only the Chairperson or administrator can approve your account
              and assign your role (Member, Secretary, Treasurer, or Chairperson).
            </p>
          </div>
        )}

        {msg && (
          <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200">
            {msg}
          </div>
        )}
        {err && (
          <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-800 dark:text-red-200 leading-relaxed">
            {err}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={handleRefresh}
            className={`inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-60 ${
              !firebaseUser.emailVerified
                ? 'bg-[#0E6B38] text-white hover:bg-[#0B572D]'
                : 'border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018] text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125]'
            }`}
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {!firebaseUser.emailVerified ? 'I Clicked the Link — Check Status' : 'Refresh Status'}
          </button>
          {!firebaseUser.emailVerified && (
            <button
              type="button"
              disabled={busy || cooldownSec > 0}
              onClick={handleResendVerification}
              className="px-4 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018] text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] disabled:opacity-60 cursor-pointer"
            >
              {cooldownSec > 0 ? `Resend Email (${cooldownSec}s)` : 'Resend Verification Email'}
            </button>
          )}
          <button
            type="button"
            onClick={() => void signOut(auth)}
            className="ml-auto px-4 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold text-[#4B5E52] dark:text-[#9DB0A2] hover:text-red-700 dark:hover:text-red-400 cursor-pointer"
          >
            Sign Out
          </button>
        </div>

        <div className="pt-4 border-t border-[#DCE5DC] dark:border-[#2A3D30] text-center text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
          Need assistance with verification or approval? Email{' '}
          <a
            href="mailto:help.successallies2026@gmail.com?subject=Success%20Allies%20Verification%20Help"
            className="font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:underline"
          >
            help.successallies2026@gmail.com
          </a>
        </div>
      </div>
    </div>
  );
}
