import {
  ArrowLeft,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  FileText,
  Lock,
  Mail,
  ShieldCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';

interface PublicPageNavProps {
  onBackToHome: () => void;
  onOpenAuth: (mode: 'login' | 'signup') => void;
  onNavigatePage: (page: 'about' | 'privacy' | 'apply') => void;
}

function PublicHeader({
  current,
  onBackToHome,
  onOpenAuth,
  onNavigatePage,
}: PublicPageNavProps & { current: 'about' | 'privacy' }) {
  return (
    <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#18271D]/95 backdrop-blur-sm border-b border-[#DCE5DC] dark:border-[#2A3D30]">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBackToHome}
          className="flex items-center gap-2.5 text-left cursor-pointer shrink-0"
        >
          <BrandLogo size="sm" />
          <span className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
            Success Allies
          </span>
        </button>

        <nav className="hidden md:flex items-center gap-5 text-xs font-semibold text-[#4B5E52] dark:text-[#9DB0A2]">
          <button
            type="button"
            onClick={onBackToHome}
            className="hover:text-[#0E6B38] dark:hover:text-[#6EE7A0] cursor-pointer"
          >
            Home
          </button>
          <button
            type="button"
            onClick={() => onNavigatePage('about')}
            className={`cursor-pointer ${
              current === 'about'
                ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                : 'hover:text-[#0E6B38] dark:hover:text-[#6EE7A0]'
            }`}
          >
            About Success Allies
          </button>
          <button
            type="button"
            onClick={() => onNavigatePage('apply')}
            className="hover:text-[#0E6B38] dark:hover:text-[#6EE7A0] cursor-pointer"
          >
            Apply to Join
          </button>
          <button
            type="button"
            onClick={() => onNavigatePage('privacy')}
            className={`cursor-pointer ${
              current === 'privacy'
                ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                : 'hover:text-[#0E6B38] dark:hover:text-[#6EE7A0]'
            }`}
          >
            Privacy Policy
          </button>
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigatePage('apply')}
            className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
          >
            Apply to Join
          </button>
          <button
            type="button"
            onClick={() => onOpenAuth('login')}
            className="px-4 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] text-white text-xs font-semibold hover:bg-[#0B572D] cursor-pointer"
          >
            Member Sign In
          </button>
        </div>
      </div>
    </header>
  );
}

export function AboutPage(props: PublicPageNavProps) {
  return (
    <div className="min-h-screen bg-[#FAFAF8] dark:bg-[#0F1A13] text-[#14231B] dark:text-[#EAF2EC] flex flex-col">
      <PublicHeader current="about" {...props} />

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-8">
        <button
          type="button"
          onClick={props.onBackToHome}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#0E6B38] dark:hover:text-[#6EE7A0] cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Public Home
        </button>

        <section className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-2xl p-6 sm:p-8 space-y-4">
          <div className="text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
            Success Allies 2026 · Member-Owned Cooperative Savings Group
          </div>
          <h1 className="font-display text-2xl sm:text-4xl font-bold text-[#14231B] dark:text-[#EAF2EC]">
            About Success Allies
          </h1>
          <p className="text-sm sm:text-base text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
            Success Allies (Success Allies 2026) is a trusted member-owned cooperative savings and
            empowerment group founded on <strong>26 October 2026</strong>. Our mission is to
            cultivate disciplined weekly saving habits, maintain transparent individual and group
            accounting, uphold respectful weekly governance meetings, and build a fair internal
            credit support path once tenure and operational milestones are satisfied.
          </p>
        </section>

        <section className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-sm font-bold text-[#14231B] dark:text-[#EAF2EC]">
              <CheckCircle2 className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
              Approved Founding Structure (Oct–Nov 2026)
            </div>
            <ul className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] space-y-2 leading-relaxed">
              <li>
                <strong>Weekly Contributions:</strong> Baseline KSh 200 per week split{' '}
                <strong>75% Individual Savings</strong> (member reserve) and{' '}
                <strong>25% Group Growth Fund</strong>.
              </li>
              <li>
                <strong>Temporary Storage:</strong> Contributions are held transparently in a
                dedicated M-Shwari Locked Savings Account under Treasurer stewardship until a group
                bank account is established.
              </li>
              <li>
                <strong>Weekly Meetings:</strong> Monday evenings on Google Meet (link shared 9:00 PM
                EAT; formal start 9:10 PM EAT; portal check-in alerts open at 7:00 PM EAT).
              </li>
              <li>
                <strong>One-Year Credit Waiting Period:</strong> Both the group (from inaugural
                meeting 26 October 2026) and an individual member must complete 12 full months
                before internal loan applications open.
              </li>
            </ul>
          </div>

          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-sm font-bold text-[#14231B] dark:text-[#EAF2EC]">
              <BookOpen className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
              Governance, Transparency &amp; Accountability
            </div>
            <ul className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] space-y-2 leading-relaxed">
              <li>
                <strong>Role-Separated Leadership:</strong> Chairperson (approvals, policy &amp; final
                loan/minutes sign-off), Treasurer (ledger, receipts, M-Shwari records &amp; Stage 1
                loan review), and Secretary (meetings, roll-call &amp; official minutes).
              </li>
              <li>
                <strong>Immutable Financial Ledger:</strong> Every contribution generates a numbered
                receipt, and corrections require an audited reversal entry—no silent deletions.
              </li>
              <li>
                <strong>Private Member Protection:</strong> Individual balances, personal contact
                details, and loan files stay isolated behind verified member authentication.
              </li>
            </ul>
          </div>
        </section>

        <section className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-lg font-bold text-[#14231B] dark:text-[#EAF2EC] flex items-center gap-2">
              <Users className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
              Interested in Joining Success Allies?
            </h2>
            <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
              Submit a prospective membership application for Chairperson and referee screening, or
              review our Privacy Policy before sharing any personal details.
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => props.onNavigatePage('privacy')}
              className="px-4 py-2.5 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
            >
              Privacy Policy
            </button>
            <button
              type="button"
              onClick={() => props.onNavigatePage('apply')}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] rounded-lg bg-[#0E6B38] text-white text-xs font-semibold hover:bg-[#0B572D] cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Apply to Join
            </button>
          </div>
        </section>
      </main>
    </div>
  );
}

export function PrivacyPolicyPage(props: PublicPageNavProps) {
  return (
    <div className="min-h-screen bg-[#FAFAF8] dark:bg-[#0F1A13] text-[#14231B] dark:text-[#EAF2EC] flex flex-col">
      <PublicHeader current="privacy" {...props} />

      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-6">
        <button
          type="button"
          onClick={props.onBackToHome}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#0E6B38] dark:hover:text-[#6EE7A0] cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Public Home
        </button>

        <div className="bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 rounded-xl p-4 text-xs text-emerald-950 dark:text-emerald-200 flex items-start gap-2.5">
          <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-[#0E6B38] dark:text-[#6EE7A0]" />
          <div className="space-y-1">
            <div className="font-bold">
              APPROVED PRIVACY POLICY (Version 1.0 · Effective Date: 2026-12-05)
            </div>
            <p className="leading-relaxed">
              This Privacy Policy governs how the Success Allies Group Management Portal collects,
              secures, and restricts access to member and applicant information.
            </p>
          </div>
        </div>

        <article className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-2xl p-6 sm:p-8 space-y-6 text-xs sm:text-sm text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
          <header className="space-y-2 border-b border-[#DCE5DC] dark:border-[#2A3D30] pb-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
              <FileText className="w-4 h-4" />
              Success Allies (Success Allies 2026) · Kenya
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#14231B] dark:text-[#EAF2EC]">
              Privacy Policy &amp; Data Protection Notice
            </h1>
            <p className="text-xs">
              Version 1.0 · Effective / Last Updated: 2026-12-05 · Contact:{' '}
              <a
                href="mailto:help.successallies2026@gmail.com"
                className="font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:underline"
              >
                help.successallies2026@gmail.com
              </a>
            </p>
          </header>

          <section className="space-y-2">
            <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
              1. Who Operates This Portal
            </h2>
            <p>
              This portal serves <strong>Success Allies (Success Allies 2026)</strong>, a member-led
              cooperative savings group in Kenya. It is not a commercial bank, SACCO deposit-taking
              corporation, or third-party data broker. Leadership officers (Chairperson, Treasurer,
              Secretary, and Portal Administrator) administer records strictly for group operations.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
              2. Information Collected
            </h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>Membership Applications:</strong> Full name, phone number, email address,
                reason for joining, referrer/existing member name (plus optional monthly savings
                commitment, occupation/student status, and referrer contact) submitted via the Apply
                to Join form. Home physical addresses and external debt balances are{' '}
                <strong>not</strong> collected.
              </li>
              <li>
                <strong>Member Account &amp; Private Profile:</strong> Verified email, display name,
                member code, role, join date, private phone number, and optional next of kin.
              </li>
              <li>
                <strong>Group Financial, Attendance &amp; Governance Records:</strong> Weekly
                contributions, M-Pesa confirmation reference codes (entered manually by the
                Treasurer or pasted/shared by the Treasurer for screening), digital receipts,
                reducing-balance loan records and repayment schedules, Monday attendance check-ins,
                meeting minutes, official announcements, and immutable read acknowledgements
                (receipts showing when a member viewed a notice).
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
              3. Infrastructure, Zero-Cost Client Architecture &amp; Local Storage
            </h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>Firebase Authentication &amp; Cloud Firestore:</strong> Accounts and records
                are hosted on Google Firebase (Authentication and Firestore database) and governed by
                role-scoped Security Rules. No external AI APIs or paid server cloud functions are
                used to process member records; SAVA answers questions locally inside your signed-in
                browser session using approved records and rules.
              </li>
              <li>
                <strong>PWA App Shell Caching:</strong> When installed as a Progressive Web App
                (SuccessAlly), only static application files (scripts, styles, icons) are cached for
                faster loading and offline read-only shell access. Private Firestore financial
                documents and member records are <strong>never</strong> cached in Service Worker
                runtime caches.
              </li>
              <li>
                <strong>Share-to-PWA Intake Privacy:</strong> When an authorized Treasurer shares an
                M-Pesa confirmation SMS from Android into SuccessAlly, the shared text is kept in
                temporary memory only to prefill the contribution parser, scrubbed immediately from
                the browser URL, and cleared when signed out or locked.
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
              4. Access Controls &amp; Confidentiality
            </h2>
            <p>
              Ordinary members can only read their own private profile, savings ledger, receipts,
              loans, clearance certificates, and attendance records. Personal emails and phone
              numbers are excluded from the shared Member Directory. Prospective membership
              applications are visible strictly to the Chairperson and Portal Administrator for
              screening. Financial postings, approvals, and notice views generate audit logs or
              read-receipt timestamps for accountability.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
              5. Your Choices, Session Auto-Lock &amp; Corrections
            </h2>
            <p>
              To protect private financial balances on shared or mobile devices, authenticated
              portal sessions automatically lock when the tab or app loses visibility. Members can
              update permitted profile fields under <em>Profile &amp; Security</em> or email{' '}
              <a
                href="mailto:help.successallies2026@gmail.com"
                className="font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:underline"
              >
                help.successallies2026@gmail.com
              </a>{' '}
              or contact the Chairperson/Secretary to request data corrections or closure inquiries.
            </p>
          </section>

          <div className="pt-4 border-t border-[#DCE5DC] dark:border-[#2A3D30] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs">
              <ShieldCheck className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
              <span>Approved Success Allies Privacy Policy · Version 1.0</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => props.onNavigatePage('apply')}
                className="px-4 py-2 rounded-lg bg-[#0E6B38] text-white text-xs font-semibold hover:bg-[#0B572D] cursor-pointer"
              >
                Apply to Join
              </button>
              <button
                type="button"
                onClick={props.onBackToHome}
                className="px-4 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
              >
                Return Home
              </button>
            </div>
          </div>
        </article>
      </main>
    </div>
  );
}
