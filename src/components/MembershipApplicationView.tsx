import { useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Lock,
  Mail,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { submitMembershipApplication } from '../lib/portalService';

interface MembershipApplicationViewProps {
  isOnline: boolean;
  onBackToHome: () => void;
  onOpenPrivacy: () => void;
  onOpenAuth: (mode: 'login' | 'signup') => void;
}

const THROTTLE_WINDOW_MS = 15_000;

export function MembershipApplicationView({
  isOnline,
  onBackToHome,
  onOpenPrivacy,
  onOpenAuth,
}: MembershipApplicationViewProps) {
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [reason, setReason] = useState('');
  const [referrerName, setReferrerName] = useState('');
  const [referrerPhone, setReferrerPhone] = useState('');
  const [occupationOrStatus, setOccupationOrStatus] = useState('');
  const [monthlySavingsCommitmentKes, setMonthlySavingsCommitmentKes] = useState('');

  const [acceptedRules, setAcceptedRules] = useState(false);
  const [confirmedTruthfulness, setConfirmedTruthfulness] = useState(false);
  const [acceptedPrivacyDraft, setAcceptedPrivacyDraft] = useState(false);
  const [acknowledgedLoanTenureRule, setAcknowledgedLoanTenureRule] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [submittedRef, setSubmittedRef] = useState<string | null>(null);
  const [lastSubmittedAtMs, setLastSubmittedAtMs] = useState<number>(0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!isOnline) {
      setError('You appear to be offline. Reconnect to the internet before submitting your application.');
      return;
    }

    const nowMs = Date.now();
    if (lastSubmittedAtMs && nowMs - lastSubmittedAtMs < THROTTLE_WINDOW_MS) {
      setError('Please wait a moment before sending another application.');
      return;
    }

    if (fullName.trim().length < 2) {
      setError('Please enter your full name (at least 2 characters).');
      return;
    }
    if (phone.trim().length < 7) {
      setError('Please enter a valid Kenyan mobile phone number.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Please enter a valid email address.');
      return;
    }
    if (reason.trim().length < 10) {
      setError('Please explain why you would like to join Success Allies (at least 10 characters).');
      return;
    }
    if (referrerName.trim().length < 2) {
      setError('Please provide the name of the existing member who referred or introduced you.');
      return;
    }
    if (!acceptedRules || !confirmedTruthfulness || !acceptedPrivacyDraft || !acknowledgedLoanTenureRule) {
      setError('Please review and check all four membership acknowledgments before submitting.');
      return;
    }

    setBusy(true);
    try {
      const parsedMonthly = Number(monthlySavingsCommitmentKes);
      const id = await submitMembershipApplication({
        fullName: fullName.trim(),
        phone: phone.trim(),
        email: email.trim().toLowerCase(),
        reason: reason.trim(),
        referrerName: referrerName.trim(),
        referrerPhone: referrerPhone.trim(),
        occupationOrStatus: occupationOrStatus.trim(),
        monthlySavingsCommitmentKes:
          Number.isFinite(parsedMonthly) && parsedMonthly > 0 ? Math.round(parsedMonthly) : 0,
        acceptedRules,
        confirmedTruthfulness,
        acceptedPrivacyDraft,
        acknowledgedLoanTenureRule,
      });
      setLastSubmittedAtMs(Date.now());
      setSubmittedRef(id);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to submit your membership application right now. Please try again shortly.'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAFAF8] dark:bg-[#0F1A13] text-[#14231B] dark:text-[#EAF2EC] flex flex-col">
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#18271D]/95 backdrop-blur-sm border-b border-[#DCE5DC] dark:border-[#2A3D30]">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onBackToHome}
            className="flex items-center gap-2.5 cursor-pointer"
          >
            <BrandLogo size="sm" />
            <span className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
              Success Allies · Apply to Join
            </span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenPrivacy}
              className="hidden sm:inline-flex px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#0E6B38] dark:hover:text-[#6EE7A0] cursor-pointer"
            >
              Privacy Policy
            </button>
            <button
              type="button"
              onClick={() => onOpenAuth('login')}
              className="px-3.5 py-2 rounded-lg bg-[#0E6B38] text-white text-xs font-semibold hover:bg-[#0B572D] cursor-pointer"
            >
              Member Sign In
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-6">
        <button
          type="button"
          onClick={onBackToHome}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#0E6B38] dark:hover:text-[#6EE7A0] cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Public Home
        </button>

        {submittedRef ? (
          <div className="bg-white dark:bg-[#18271D] border border-emerald-300 dark:border-emerald-800 rounded-2xl p-6 sm:p-8 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-[#0E6B38] dark:text-[#6EE7A0] flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div>
                <h1 className="font-display text-xl font-bold text-[#14231B] dark:text-[#EAF2EC]">
                  Membership Application Received
                </h1>
                <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                  Reference ID: <code className="font-mono-num font-semibold">{submittedRef}</code>
                </p>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] text-xs text-[#4B5E52] dark:text-[#9DB0A2] space-y-2 leading-relaxed">
              <p>
                <strong>What happens next:</strong>
              </p>
              <ol className="list-decimal pl-5 space-y-1">
                <li>
                  Your application has been queued confidentially for the{' '}
                  <strong>Chairperson</strong> to verify your referrer and schedule member
                  screening.
                </li>
                <li>
                  <strong>Separate Portal Account Activation:</strong> Submitting this membership
                  request does <em>not</em> automatically create sign-in credentials or member portal
                  access. Once the Chairperson approves your admission, you will be instructed to
                  register and verify your email via Member Sign Up.
                </li>
                <li>
                  Questions? Contact{' '}
                  <a
                    href="mailto:help.successallies2026@gmail.com"
                    className="font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:underline"
                  >
                    help.successallies2026@gmail.com
                  </a>
                  .
                </li>
              </ol>
            </div>

            <div className="flex flex-wrap gap-3 pt-2">
              <button
                type="button"
                onClick={onBackToHome}
                className="px-4 py-2.5 min-h-[42px] rounded-lg bg-[#0E6B38] text-white text-xs font-semibold hover:bg-[#0B572D] cursor-pointer"
              >
                Return to Home
              </button>
              <button
                type="button"
                onClick={() => onOpenAuth('signup')}
                className="px-4 py-2.5 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
              >
                Already Invited? Register Portal Login
              </button>
            </div>
          </div>
        ) : (
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-2xl p-6 sm:p-8 space-y-6">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                <UserPlus className="w-4 h-4" />
                Prospective Member Screening Request
              </div>
              <h1 className="font-display text-2xl font-bold text-[#14231B] dark:text-[#EAF2EC]">
                Apply to Join Success Allies
              </h1>
              <p className="text-xs sm:text-sm text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
                Per the November 2, 2026 group terms and conditions, prospective members must be
                introduced by a trusted contact, state a clear reason for joining, and receive
                Chairperson approval before admission. We do <strong>not</strong> collect home
                addresses or external debt details on this form.
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-800 dark:text-red-200 flex items-start gap-2.5"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="app-fullname" className="block text-xs font-semibold mb-1">
                    Full Name <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="app-fullname"
                    type="text"
                    required
                    minLength={2}
                    maxLength={80}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g. Jane Wanjiku"
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018] text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="app-phone" className="block text-xs font-semibold mb-1">
                    Phone Number <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="app-phone"
                    type="tel"
                    required
                    minLength={7}
                    maxLength={32}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="07XX XXX XXX"
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018] text-sm font-mono-num"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="app-email" className="block text-xs font-semibold mb-1">
                    Email Address <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="app-email"
                    type="email"
                    required
                    maxLength={160}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018] text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="app-status" className="block text-xs font-semibold mb-1">
                    Occupation / Student Status <span className="text-[#4B5E52] dark:text-[#9DB0A2] font-normal">(Optional)</span>
                  </label>
                  <input
                    id="app-status"
                    type="text"
                    maxLength={100}
                    value={occupationOrStatus}
                    onChange={(e) => setOccupationOrStatus(e.target.value)}
                    placeholder="e.g. University Student, Trader"
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018] text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="app-ref-name" className="block text-xs font-semibold mb-1">
                    Referring / Introducing Member Name <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="app-ref-name"
                    type="text"
                    required
                    minLength={2}
                    maxLength={80}
                    value={referrerName}
                    onChange={(e) => setReferrerName(e.target.value)}
                    placeholder="Full name of member introducing you"
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018] text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="app-ref-phone" className="block text-xs font-semibold mb-1">
                    Referrer Phone <span className="text-[#4B5E52] dark:text-[#9DB0A2] font-normal">(Optional)</span>
                  </label>
                  <input
                    id="app-ref-phone"
                    type="tel"
                    maxLength={32}
                    value={referrerPhone}
                    onChange={(e) => setReferrerPhone(e.target.value)}
                    placeholder="07XX XXX XXX"
                    className="w-full px-3.5 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018] text-sm font-mono-num"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="app-monthly" className="block text-xs font-semibold mb-1">
                  Planned Monthly Savings Commitment (KES){' '}
                  <span className="text-[#4B5E52] dark:text-[#9DB0A2] font-normal">(Optional — baseline group contribution is KSh 200/week)</span>
                </label>
                <input
                  id="app-monthly"
                  type="number"
                  min={0}
                  max={1000000}
                  value={monthlySavingsCommitmentKes}
                  onChange={(e) => setMonthlySavingsCommitmentKes(e.target.value)}
                  placeholder="e.g. 800"
                  className="w-full sm:w-64 px-3.5 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018] text-sm font-mono-num"
                />
              </div>

              <div>
                <label htmlFor="app-reason" className="block text-xs font-semibold mb-1">
                  Reason for Joining Success Allies <span className="text-red-600">*</span>
                </label>
                <textarea
                  id="app-reason"
                  rows={3}
                  required
                  minLength={10}
                  maxLength={600}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Share your savings goals and how you heard about Success Allies..."
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018] text-sm"
                />
              </div>

              <div className="p-4 rounded-xl bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] space-y-2.5 text-xs">
                <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC] flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                  Required Membership Acknowledgments
                </div>
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={acceptedRules}
                    onChange={(e) => setAcceptedRules(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    I understand Success Allies requires disciplined weekly contributions (baseline
                    KSh 200/week split 75% savings / 25% group growth), Monday attendance rules, and
                    Chairperson approval before admission.
                  </span>
                </label>
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={acknowledgedLoanTenureRule}
                    onChange={(e) => setAcknowledgedLoanTenureRule(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    I acknowledge that submitting this application does not guarantee immediate
                    loans; loans require both 12 months of group operation and 12 months of
                    individual membership plus savings verification.
                  </span>
                </label>
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmedTruthfulness}
                    onChange={(e) => setConfirmedTruthfulness(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    I confirm that the details provided above—including my referring member—are true
                    and accurate.
                  </span>
                </label>
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={acceptedPrivacyDraft}
                    onChange={(e) => setAcceptedPrivacyDraft(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    I agree to the{' '}
                    <button
                      type="button"
                      onClick={onOpenPrivacy}
                      className="font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:underline cursor-pointer"
                    >
                      Success Allies Privacy Policy
                    </button>{' '}
                    for confidential screening by group leadership.
                  </span>
                </label>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
                <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-[#0E6B38] dark:text-[#6EE7A0] shrink-0" />
                  <span>Confidential: Reviewed only by Chairperson &amp; Admin.</span>
                </div>
                <button
                  type="submit"
                  disabled={busy || !isOnline}
                  className="px-6 py-3 min-h-[44px] rounded-lg bg-[#0E6B38] text-white text-xs font-semibold hover:bg-[#0B572D] disabled:opacity-50 cursor-pointer"
                >
                  {busy ? 'Submitting Application...' : 'Submit Membership Application'}
                </button>
              </div>
            </form>

            <div className="pt-4 border-t border-[#DCE5DC] dark:border-[#2A3D30] text-xs text-[#4B5E52] dark:text-[#9DB0A2] flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5" />
                Questions? Email{' '}
                <a
                  href="mailto:help.successallies2026@gmail.com"
                  className="font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:underline"
                >
                  help.successallies2026@gmail.com
                </a>
              </span>
              <button
                type="button"
                onClick={() => onOpenAuth('signup')}
                className="font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:underline cursor-pointer"
              >
                Already approved? Register Portal Account →
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
