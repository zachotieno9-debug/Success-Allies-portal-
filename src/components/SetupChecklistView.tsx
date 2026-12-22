import { useState } from 'react';
import { ArrowLeft, CheckCircle2, Circle, Lock, ShieldCheck, ServerCrash } from 'lucide-react';
import { connectedFirebaseConfig } from '../lib/firebase';
import { DIRTY_DOZEN_TESTS } from '../../firestore.rules.test';
import { BrandLogo } from './BrandLogo';

interface SetupChecklistViewProps {
  onBack: () => void;
}

const FUNCTIONAL_CHECKLIST = [
  'Register 4 test accounts (David Oliver, John Okise, Zacheus Okoth, Raymax) using test emails you control.',
  'Confirm every new registration starts with Pending status and cannot access privileged tabs, and that Rejected accounts see the blocked screen.',
  'Verify email address for each test account before testing Firestore writes.',
  'Activate Administrator / Chairperson and assign single-holder roles (Chairperson, Treasurer, Secretary, Member).',
  'Record a dummy KSh 200 contribution (including M-Pesa SMS paste-to-fill) and verify automatic split: KSh 50 Growth (25%) + KSh 150 Savings (75%).',
  'Download a numbered digital receipt PDF and verify M-Shwari manual-entry notice and WhatsApp share summary work.',
  'Record a draft meeting with Late/Absent attendance, optionally post owed fines, submit minutes, and approve as Chairperson.',
  'Sign in as Raymax (Member) on Android mobile browser, test Light/Dark switcher + bottom navigation bar, and confirm only own statements and approved minutes are visible.',
  'Confirm Treasurer cannot delete posted transactions and must use linked Reversal entries.',
  'Confirm all dummy test transactions are purged or separated before entering live KES balances.',
];

export function SetupChecklistView({ onBack }: SetupChecklistViewProps) {
  const [checkedItems, setCheckedItems] = useState<Record<string, boolean>>({});

  const toggle = (key: string) => {
    setCheckedItems((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="min-h-screen bg-[#FAFAF8] dark:bg-[#0F1A13] text-[#14231B] dark:text-[#EAF2EC] py-8 px-4 sm:px-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 px-3 py-2 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-sm font-medium text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Return
          </button>
          <div className="flex items-center gap-2.5">
            <BrandLogo size="sm" />
            <span className="font-display font-bold text-sm sm:text-base text-[#14231B] dark:text-[#EAF2EC]">
              Success Allies · Setup & Security Verification
            </span>
          </div>
        </div>

        {/* Dummy Data Notice */}
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded-xl p-5 space-y-1.5">
          <div className="flex items-center gap-2 font-display font-semibold text-sm text-amber-900 dark:text-amber-200">
            <Lock className="w-4 h-4 shrink-0" />
            Testing Mode Policy: Use Dummy Records Only Until Security Checks Pass
          </div>
          <p className="text-xs text-amber-900/90 dark:text-amber-200/90 leading-relaxed">
            Do not enter real member savings, M-Shwari balances, or live loans until authentication,
            deployed Firestore Security Rules, role assignment, and cross-account privacy checks below
            have been verified.
          </p>
        </div>

        {/* Connected vs Not Connected Services */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-6 space-y-3">
            <div className="flex items-center gap-2 font-display font-semibold text-base text-[#0E6B38] dark:text-[#6EE7A0]">
              <ShieldCheck className="w-5 h-5" />
              Connected Firebase Services
            </div>
            <ul className="space-y-2 text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
              <li>
                <strong className="text-[#14231B] dark:text-[#EAF2EC]">Connected Project ID:</strong>{' '}
                <span className="font-mono-num">{connectedFirebaseConfig.projectId}</span>
              </li>
              <li>
                <strong className="text-[#14231B] dark:text-[#EAF2EC]">Firestore Database ID:</strong>{' '}
                <span className="font-mono-num">{connectedFirebaseConfig.firestoreDatabaseId}</span>
              </li>
              <li>
                <strong className="text-[#14231B] dark:text-[#EAF2EC]">Cloud Firestore:</strong> Wired to{' '}
                <code className="font-mono-num">(default)</code> in <code className="font-mono-num">africa-south1</code>.
                Publish <code className="font-mono-num">firestore.rules</code> in Firebase Console →
                Firestore Database → Rules before signing in.
              </li>
              <li>
                <strong className="text-[#14231B] dark:text-[#EAF2EC]">Firebase Authentication SDK:</strong> Wired for
                Email/Password sign-up, login, email verification, and password reset.
              </li>
            </ul>
          </div>

          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-6 space-y-3">
            <div className="flex items-center gap-2 font-display font-semibold text-base text-[#A56D0A] dark:text-[#FBBF24]">
              <ServerCrash className="w-5 h-5" />
              Not Connected / Manual Console Steps
            </div>
            <ul className="space-y-2 text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
              <li>
                <strong className="text-[#14231B] dark:text-[#EAF2EC]">Publish Firestore Rules:</strong> Paste the contents
                of <code className="font-mono-num">firestore.rules</code> into Firebase Console → Build →
                Firestore Database → <code className="font-mono-num">(default)</code> → Rules and click Publish.
              </li>
              <li>
                <strong className="text-[#14231B] dark:text-[#EAF2EC]">Email/Password Sign-In Provider:</strong> Confirmed
                enabled on <span className="font-mono-num">{connectedFirebaseConfig.projectId}</span>.
              </li>
              <li>
                <strong className="text-[#14231B] dark:text-[#EAF2EC]">Firebase Storage:</strong> Intentionally NOT enabled
                (logo is served locally from <code className="font-mono-num">public/success-allies-logo.jpg</code>).
              </li>
              <li>
                <strong className="text-[#14231B] dark:text-[#EAF2EC]">Cloud Functions / Custom Auth Claims:</strong> Not
                provisioned on Spark free tier; RBAC is enforced in <code className="font-mono-num">firestore.rules</code> via
                server-verified <code className="font-mono-num">/users/{'{uid}'}</code> lookups.
              </li>
              <li>
                <strong className="text-[#14231B] dark:text-[#EAF2EC]">M-Shwari / Safaricom API:</strong> Not connected; all
                M-Shwari balances are manually recorded by the Treasurer.
              </li>
            </ul>
          </div>
        </div>

        {/* Functional Test Checklist */}
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-6 space-y-4">
          <div>
            <h2 className="font-display text-lg font-bold text-[#14231B] dark:text-[#EAF2EC]">
              1. Functional & Mobile Acceptance Checklist (Laptop + Android Browser)
            </h2>
            <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-1">
              Walk through every step with dummy test data before group launch.
            </p>
          </div>
          <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg">
            {FUNCTIONAL_CHECKLIST.map((item, idx) => {
              const key = `func-${idx}`;
              const done = Boolean(checkedItems[key]);
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => toggle(key)}
                  className="w-full text-left px-4 py-3 min-h-[44px] flex items-start gap-3 hover:bg-[#FAFAF8] dark:hover:bg-[#1E3125] cursor-pointer"
                >
                  {done ? (
                    <CheckCircle2 className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0] shrink-0 mt-0.5" />
                  ) : (
                    <Circle className="w-4 h-4 text-[#4B5E52] dark:text-[#9DB0A2] shrink-0 mt-0.5" />
                  )}
                  <span
                    className={`text-xs leading-relaxed ${
                      done
                        ? 'line-through text-[#4B5E52] dark:text-[#7B9182]'
                        : 'text-[#14231B] dark:text-[#EAF2EC]'
                    }`}
                  >
                    {item}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Dirty Dozen Security Test Matrix */}
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-6 space-y-4">
          <div>
            <h2 className="font-display text-lg font-bold text-[#14231B] dark:text-[#EAF2EC]">
              2. Security Rules Verification Matrix (12 Adversarial Cases)
            </h2>
            <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-1">
              Verify these 12 denial scenarios in Firebase Console Rules Playground or Local Emulator Suite
              (<code className="font-mono-num">firestore.rules.test.ts</code>).
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2]">
                  <th className="py-2.5 pr-3 font-semibold">ID</th>
                  <th className="py-2.5 pr-3 font-semibold">Scenario</th>
                  <th className="py-2.5 pr-3 font-semibold">Actor</th>
                  <th className="py-2.5 pr-3 font-semibold">Expected</th>
                  <th className="py-2.5 font-semibold">Rule Rationale</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                {DIRTY_DOZEN_TESTS.map((t) => (
                  <tr key={t.id} className="hover:bg-[#FAFAF8] dark:hover:bg-[#1E3125]">
                    <td className="py-2.5 pr-3 font-mono-num font-semibold text-[#14231B] dark:text-[#EAF2EC] whitespace-nowrap">
                      {t.id}
                    </td>
                    <td className="py-2.5 pr-3 font-medium text-[#14231B] dark:text-[#EAF2EC]">
                      {t.title}
                    </td>
                    <td className="py-2.5 pr-3 text-[#4B5E52] dark:text-[#9DB0A2] whitespace-nowrap">
                      {t.actorRole}
                    </td>
                    <td className="py-2.5 pr-3 font-mono-num font-semibold text-red-700 dark:text-red-400 whitespace-nowrap">
                      {t.expected}
                    </td>
                    <td className="py-2.5 text-[#4B5E52] dark:text-[#9DB0A2]">{t.rationale}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
