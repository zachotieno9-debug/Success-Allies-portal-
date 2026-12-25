import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Circle,
  ExternalLink,
  Lock,
  ShieldCheck,
  ServerCrash,
  Smartphone,
} from 'lucide-react';
import { connectedFirebaseConfig } from '../lib/firebase';
import {
  COMPANION_APPS,
  fetchCompanionAppVersion,
  type CompanionAppId,
  type CompanionAppManifest,
} from '../lib/companionApps';
import { DIRTY_DOZEN_TESTS } from '../../firestore.rules.test';
import { BrandLogo } from './BrandLogo';

interface SetupChecklistViewProps {
  onBack: () => void;
}

const FUNCTIONAL_CHECKLIST = [
  'Register test accounts using test emails you control and confirm every new registration starts with Pending status and cannot access privileged tabs, while Rejected accounts see the blocked screen.',
  'Verify email address for each test account before testing Firestore writes.',
  'Activate Administrator / Chairperson and assign single-holder roles (Chairperson, Treasurer, Secretary, Member).',
  'Test Quick Weekly contribution button: confirms fixed KSh 200 policy amount cannot be altered from browser URL parameters, while Custom/Fine/Loan categories remain editable.',
  'Verify AllyMember translucent *334# payment overlay displays "Preparing your M-Pesa payment. Please wait." with the 40s patience notice and 60s retry option — and never credits the ledger before Treasurer SMS verification.',
  'Confirm Allies Treasurer offline SMS queue stores incoming M-Pesa messages locally when offline and auto-posts once connectivity returns, splitting KSh 200 into KSh 50 Growth (25%) + KSh 150 Savings (75%).',
  'Download a numbered digital receipt PDF and verify M-Shwari manual-entry notice and WhatsApp share summary work.',
  'Verify fortnightly Monday meetings (every 14 days from 4 January 2027, 8:10 AM EAT agenda/link, 9:10 PM EAT bell), submit minutes, and approve as Chairperson.',
  'Sign in as Member on Android mobile browser, test Light/Dark switcher, bottom navigation bar, and Profile → Official Companion Apps download cards.',
  'Confirm Treasurer cannot delete posted transactions and must use linked Reversal entries.',
  'Confirm production Firebase project (success-allies-2026-za) has latest firestore.rules, firestore.indexes.json, and built dist/ deployed before entering live KES balances.',
];

const COMPANION_APP_LIST = [COMPANION_APPS.ally_member, COMPANION_APPS.allies_treasurer];

export function SetupChecklistView({ onBack }: SetupChecklistViewProps) {
  const [checkedItems, setCheckedItems] = useState<Record<string, boolean>>({});
  const [manifests, setManifests] = useState<Partial<Record<CompanionAppId, CompanionAppManifest | null>>>({});
  const [loadingManifests, setLoadingManifests] = useState(true);

  useEffect(() => {
    let active = true;
    setLoadingManifests(true);
    Promise.all(
      COMPANION_APP_LIST.map(async (app) => {
        const manifest = await fetchCompanionAppVersion(app);
        return [app.id, manifest] as const;
      })
    )
      .then((entries) => {
        if (!active) return;
        const next: Partial<Record<CompanionAppId, CompanionAppManifest | null>> = {};
        for (const [id, manifest] of entries) {
          next[id] = manifest;
        }
        setManifests(next);
      })
      .finally(() => {
        if (active) setLoadingManifests(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const toggle = (key: string) => {
    setCheckedItems((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const isPreviewEnvironment =
    connectedFirebaseConfig.projectId !== 'success-allies-2026-za';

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
              Success Allies · Setup &amp; Security Verification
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
            have been verified on production (<code className="font-mono-num">success-allies-2026-za</code>).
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
                {isPreviewEnvironment && (
                  <span className="ml-1.5 text-amber-700 dark:text-amber-300 font-medium">
                    (Preview DB — production is <code className="font-mono-num">success-allies-2026-za</code>)
                  </span>
                )}
              </li>
              <li>
                <strong className="text-[#14231B] dark:text-[#EAF2EC]">Firestore Database ID:</strong>{' '}
                <span className="font-mono-num">{connectedFirebaseConfig.firestoreDatabaseId}</span>
              </li>
              <li>
                <strong className="text-[#14231B] dark:text-[#EAF2EC]">Cloud Firestore:</strong> Wired to{' '}
                <code className="font-mono-num">{connectedFirebaseConfig.firestoreDatabaseId || '(default)'}</code>.
                Deploy <code className="font-mono-num">firestore.rules</code> and{' '}
                <code className="font-mono-num">firestore.indexes.json</code> to production before launch.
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
                <strong className="text-[#14231B] dark:text-[#EAF2EC]">Deploy to Production:</strong> Run{' '}
                <code className="font-mono-num">firebase use success-allies-2026-za</code> then{' '}
                <code className="font-mono-num">firebase deploy --only firestore:rules,firestore:indexes,hosting</code>.
              </li>
              <li>
                <strong className="text-[#14231B] dark:text-[#EAF2EC]">Android APK Releases:</strong> Binaries are hosted
                externally on GitHub Releases (not bundled in this web repo). Update manifests below after uploading new APKs.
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
                <strong className="text-[#14231B] dark:text-[#EAF2EC]">M-Shwari / Safaricom Daraja API:</strong> Live STK
                adapter stubbed for future upgrade; current payments use assisted <code className="font-mono-num">*334#</code>{' '}
                overlay verified strictly by Treasurer M-Pesa SMS.
              </li>
            </ul>
          </div>
        </div>

        {/* Live Companion App Release Manifests */}
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Smartphone className="w-5 h-5 text-[#0E6B38] dark:text-[#6EE7A0]" />
            <div>
              <h2 className="font-display text-lg font-bold text-[#14231B] dark:text-[#EAF2EC]">
                Companion App Release Manifests
              </h2>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                Live metadata loaded from <code className="font-mono-num">/downloads/*-version.json</code>.
                Members and officers always see the latest APK links inside Profile &rarr; Official Companion Apps.
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2]">
                  <th className="py-2.5 pr-3 font-semibold">App</th>
                  <th className="py-2.5 pr-3 font-semibold">Audience</th>
                  <th className="py-2.5 pr-3 font-semibold">Version</th>
                  <th className="py-2.5 pr-3 font-semibold">Manifest Status</th>
                  <th className="py-2.5 font-semibold">APK URL</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                {COMPANION_APP_LIST.map((app) => {
                  const manifest = manifests[app.id] ?? null;
                  const apkUrl = manifest?.apkUrl || app.configuredApkUrl || app.defaultApkUrl;
                  return (
                    <tr key={app.id} className="hover:bg-[#FAFAF8] dark:hover:bg-[#1E3125]">
                      <td className="py-3 pr-3 font-semibold text-[#14231B] dark:text-[#EAF2EC] whitespace-nowrap">
                        {app.name}
                      </td>
                      <td className="py-3 pr-3 text-[#4B5E52] dark:text-[#9DB0A2] whitespace-nowrap">
                        {app.treasurerOnly ? 'Treasurer / Admin only' : 'All approved members'}
                      </td>
                      <td className="py-3 pr-3 font-mono-num text-[#14231B] dark:text-[#EAF2EC] whitespace-nowrap">
                        {loadingManifests
                          ? 'Loading…'
                          : manifest
                            ? `v${manifest.versionName} (build ${manifest.versionCode})`
                            : 'Manifest unavailable'}
                      </td>
                      <td className="py-3 pr-3 whitespace-nowrap">
                        {loadingManifests ? (
                          <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Checking…</span>
                        ) : manifest ? (
                          <span className="font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                            Manifest OK
                          </span>
                        ) : (
                          <span className="font-semibold text-amber-700 dark:text-amber-300">
                            Fallback URL
                          </span>
                        )}
                      </td>
                      <td className="py-3 text-[#4B5E52] dark:text-[#9DB0A2]">
                        {apkUrl ? (
                          <a
                            href={apkUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-mono-num text-[#0E6B38] dark:text-[#6EE7A0] hover:underline break-all"
                          >
                            {apkUrl}
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                        ) : (
                          'Not configured'
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Functional Test Checklist */}
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-6 space-y-4">
          <div>
            <h2 className="font-display text-lg font-bold text-[#14231B] dark:text-[#EAF2EC]">
              1. Functional &amp; Mobile Acceptance Checklist (Laptop + Android Browser)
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

        {/* Security Rules Test Matrix */}
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-6 space-y-4">
          <div>
            <h2 className="font-display text-lg font-bold text-[#14231B] dark:text-[#EAF2EC]">
              2. Security Rules Verification Matrix ({DIRTY_DOZEN_TESTS.length} Cases)
            </h2>
            <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-1">
              Verify these {DIRTY_DOZEN_TESTS.length} access-control and payment-integrity scenarios in
              automated tests (<code className="font-mono-num">firestore.rules.test.ts</code>) or Firebase
              Console Rules Playground.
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
                {DIRTY_DOZEN_TESTS.map((t) => {
                  const isAllow = t.expected === 'ALLOW';
                  return (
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
                      <td
                        className={`py-2.5 pr-3 font-mono-num font-semibold whitespace-nowrap ${
                          isAllow
                            ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                            : 'text-red-700 dark:text-red-400'
                        }`}
                      >
                        {t.expected}
                      </td>
                      <td className="py-2.5 text-[#4B5E52] dark:text-[#9DB0A2]">{t.rationale}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
