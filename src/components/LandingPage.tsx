import {
  ArrowRight,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Download,
  Lock,
  Mail,
  MessageCircle,
  Receipt,
  ShieldCheck,
  Smartphone,
  TrendingUp,
  Users,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { BrandLogo } from './BrandLogo';
import { PWAInstallButton } from './PWAControls';
import {
  COMPANION_APPS,
  evaluateCompanionAppStatus,
  fetchCompanionAppVersion,
  type CompanionAppStatus,
} from '../lib/companionApps';

const DEFAULT_SAVA_WHATSAPP_URL =
  'https://wa.me/254185615779?text=' +
  encodeURIComponent(
    'Hello SAVA, I am new to Success Allies and I would like guidance on joining, meetings, or contributions.'
  );

const SAVA_WHATSAPP_SUPPORT_URL =
  (typeof import.meta !== 'undefined' &&
    typeof import.meta.env?.VITE_WHATSAPP_SUPPORT_LINK === 'string' &&
    import.meta.env.VITE_WHATSAPP_SUPPORT_LINK.trim()) ||
  DEFAULT_SAVA_WHATSAPP_URL;

interface LandingPageProps {
  onOpenAuth: (mode: 'login' | 'signup') => void;
  onOpenPublicPage: (page: 'about' | 'privacy' | 'apply') => void;
  onPreloadAuth?: () => void;
}

const ADVANTAGES = [
  {
    icon: TrendingUp,
    title: 'Disciplined Weekly Saving & Shared Growth',
    description:
      'Consistent weekly contributions build both your personal savings reserve and a collective growth fund for future group milestones.',
  },
  {
    icon: Receipt,
    title: 'Verified Receipts & Personal Statements',
    description:
      'Every posted contribution and repayment receives a numbered digital receipt and appears in your private, downloadable statement.',
  },
  {
    icon: CalendarClock,
    title: 'Fortnightly Meetings & Automated Reminders',
    description:
      'Formal Monday meetings every 14 days at 9:10 PM EAT with 8:10 AM agendas and links—while weekly contributions stay on schedule.',
  },
  {
    icon: ShieldCheck,
    title: 'Role-Verified Governance & Privacy',
    description:
      'Financial balances, personal contacts, and loan records stay confidential—accessible only to you and authorized group leadership.',
  },
];

const MEMBERSHIP_PILLARS = [
  {
    icon: Users,
    heading: 'Mutual Support & Shared Purpose',
    detail: 'Pool resources together reliably while preserving clear individual savings ownership.',
  },
  {
    icon: BookOpen,
    heading: 'Approved Official Records',
    detail: 'Structured meeting minutes are reviewed and signed off before publication to members.',
  },
  {
    icon: CheckCircle2,
    heading: 'Transparent Credit Path',
    detail: 'Long-term contributing members qualify for structured internal loan applications under group policy.',
  },
];

const PUBLIC_FAQS = [
  {
    question: 'What is Success Allies (Success Allies 2026)?',
    answer:
      'Success Allies (Success Allies 2026) is a member-owned cooperative savings and empowerment group in Kenya designed to promote disciplined weekly savings, collective growth, structured governance meetings, and transparent member records.',
  },
  {
    question: 'What are the benefits of being a Success Allies member?',
    answer:
      'Members build personal savings alongside a shared group growth fund, receive numbered digital receipts and downloadable PDF statements, access structured internal loans after meeting tenure policy, and review Chairperson-approved meeting minutes.',
  },
  {
    question: 'How do members access the Success Allies 2026 portal?',
    answer:
      'Approved members sign in directly at https://success-allies-2026-za.web.app/. New applicants can submit a registration request, verify their email, and await Chairperson approval.',
  },
];

const AUTOMATION_STEPS = [
  {
    step: '01',
    title: 'Select Weekly Target or Payment',
    detail:
      'Tap Pay Weekly Contribution (KSh 200), Fines, Loan Repayment, or Custom Amount directly from your member portal.',
  },
  {
    step: '02',
    title: 'Assisted *334# Confirmation',
    detail:
      'AllyMember prepares the exact amount and Treasurer number in the background so you confirm privately with your M-Pesa PIN.',
  },
  {
    step: '03',
    title: 'Auto-Verified Split & Receipt',
    detail:
      'Allies Treasurer matches the M-Pesa SMS, splits 75% Individual Savings and 25% Group Growth, and issues a numbered PDF receipt.',
  },
  {
    step: '04',
    title: 'Fortnightly Meetings & Credit Path',
    detail:
      'Automated 8:10 AM EAT agendas, live video meetings every 14 days at 9:10 PM EAT, approved minutes, and loan-readiness tracking.',
  },
];

export function LandingPage({ onOpenAuth, onOpenPublicPage, onPreloadAuth }: LandingPageProps) {
  const [allyMemberStatus, setAllyMemberStatus] = useState<CompanionAppStatus>(() =>
    evaluateCompanionAppStatus({
      app: COMPANION_APPS.ally_member,
      manifest: null,
      installedVersionCode: 0,
    })
  );

  useEffect(() => {
    let cancelled = false;
    void fetchCompanionAppVersion(COMPANION_APPS.ally_member).then((manifest) => {
      if (!cancelled && manifest) {
        setAllyMemberStatus(
          evaluateCompanionAppStatus({
            app: COMPANION_APPS.ally_member,
            manifest,
            installedVersionCode: 0,
          })
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="min-h-screen bg-[#FAFAF8] dark:bg-[#0F1A13] text-[#14231B] dark:text-[#EAF2EC] flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#18271D]/95 backdrop-blur-sm border-b border-[#DCE5DC] dark:border-[#2A3D30]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3 sm:gap-6">
          <a href="#top" className="flex items-center gap-3 whitespace-nowrap shrink-0">
            <BrandLogo size="sm" />
            <span className="font-display text-lg font-bold tracking-tight text-[#14231B] dark:text-[#EAF2EC]">
              Success Allies
            </span>
          </a>

          <nav className="hidden lg:flex items-center gap-5 text-sm font-medium text-[#4B5E52] dark:text-[#9DB0A2]">
            <button
              type="button"
              onClick={() => onOpenPublicPage('about')}
              className="hover:text-[#0E6B38] dark:hover:text-[#6EE7A0] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              About
            </button>
            <a href="#advantages" className="hover:text-[#0E6B38] dark:hover:text-[#6EE7A0] transition-colors whitespace-nowrap shrink-0">
              Benefits
            </a>
            <button
              type="button"
              onClick={() => onOpenPublicPage('apply')}
              className="hover:text-[#0E6B38] dark:hover:text-[#6EE7A0] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Apply to Join
            </button>
            <button
              type="button"
              onClick={() => onOpenPublicPage('privacy')}
              className="hover:text-[#0E6B38] dark:hover:text-[#6EE7A0] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Privacy
            </button>
            <a href="#support" className="hover:text-[#0E6B38] dark:hover:text-[#6EE7A0] transition-colors whitespace-nowrap shrink-0">
              Support
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={() => onOpenPublicPage('apply')}
              className="hidden sm:inline-flex items-center justify-center px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Apply to Join
            </button>
            <button
              type="button"
              onMouseEnter={onPreloadAuth}
              onFocus={onPreloadAuth}
              onClick={() => onOpenAuth('login')}
              className="px-4 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] text-white text-xs sm:text-sm font-medium hover:bg-[#0B572D] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Member Sign In
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Hero Section */}
        <section id="about" className="max-w-6xl mx-auto px-4 sm:px-6 pt-10 pb-12 sm:pt-16 sm:pb-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
            <div className="lg:col-span-7 flex flex-col justify-center space-y-6">
              <div className="text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0] tracking-wide">
                Success Allies 2026 · Cooperative Savings & Empowerment Group
              </div>
              <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-[#14231B] dark:text-[#EAF2EC] leading-[1.12] text-balance">
                Growing together through disciplined savings, mutual trust, and shared accountability.
              </h1>
              <p className="text-base sm:text-lg text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed max-w-2xl">
                Success Allies (Success Allies 2026) is a member-owned cooperative group designed to
                help members contribute weekly, track personal and collective growth transparently,
                meet every 14 days for structured governance, and build reliable financial resilience together.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="button"
                  onMouseEnter={onPreloadAuth}
                  onFocus={onPreloadAuth}
                  onClick={() => onOpenAuth('login')}
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[44px] rounded-lg bg-[#0E6B38] text-white text-sm font-semibold hover:bg-[#0B572D] transition-colors cursor-pointer"
                >
                  Sign In to Member Portal
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenPublicPage('apply')}
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[44px] rounded-lg bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] text-[#14231B] dark:text-[#EAF2EC] text-sm font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] transition-colors cursor-pointer"
                >
                  Apply to Join
                </button>
                <button
                  type="button"
                  onMouseEnter={onPreloadAuth}
                  onFocus={onPreloadAuth}
                  onClick={() => onOpenAuth('signup')}
                  className="inline-flex items-center justify-center gap-2 px-4 py-3 min-h-[44px] rounded-lg text-sm font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:underline cursor-pointer"
                >
                  Invited? Register Login
                </button>
              </div>
            </div>

            <div className="lg:col-span-5 bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-6 sm:p-8 flex flex-col justify-between space-y-6">
              <div className="flex items-center gap-4">
                <BrandLogo size="lg" />
                <div>
                  <h2 className="font-display text-lg font-bold text-[#14231B] dark:text-[#EAF2EC]">
                    Why Success Allies?
                  </h2>
                  <p className="text-sm text-[#4B5E52] dark:text-[#9DB0A2] mt-1">
                    Unity, steady savings habits, and protected member records.
                  </p>
                </div>
              </div>

              <div className="border-t border-[#DCE5DC] dark:border-[#2A3D30] pt-5 space-y-4">
                {MEMBERSHIP_PILLARS.map((pillar) => {
                  const Icon = pillar.icon;
                  return (
                    <div key={pillar.heading} className="flex items-start gap-3">
                      <Icon className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0] shrink-0 mt-0.5" />
                      <div>
                        <div className="text-sm font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                          {pillar.heading}
                        </div>
                        <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5 leading-relaxed">
                          {pillar.detail}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* Advantages of Being in the Group */}
        <section
          id="advantages"
          className="border-t border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] py-14"
        >
          <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-8">
            <div className="max-w-2xl">
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#14231B] dark:text-[#EAF2EC]">
                Advantages of being a Success Allies member
              </h2>
              <p className="text-sm sm:text-base text-[#4B5E52] dark:text-[#9DB0A2] mt-2">
                Our portal brings structure, fairness, and clarity to every stage of group savings
                and meeting participation.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
              {ADVANTAGES.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.title}
                    className="border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-2.5 bg-[#FAFAF8] dark:bg-[#18271D]"
                  >
                    <Icon className="w-5 h-5 text-[#0E6B38] dark:text-[#6EE7A0]" />
                    <h3 className="font-display font-semibold text-base text-[#14231B] dark:text-[#EAF2EC]">
                      {item.title}
                    </h3>
                    <p className="text-sm text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
                      {item.description}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* How Automated Cooperative Operations Work */}
        <section
          id="how-it-works"
          className="border-t border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#0F1A13] py-14"
        >
          <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-8">
            <div className="max-w-2xl">
              <div className="text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0] tracking-wide">
                End-to-End Automated Operations
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#14231B] dark:text-[#EAF2EC] mt-1">
                From weekly payment to verified receipt in four calm steps
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8 border-t border-[#DCE5DC] dark:border-[#2A3D30] pt-8">
              {AUTOMATION_STEPS.map((item) => (
                <div key={item.step} className="space-y-2.5">
                  <div className="font-mono-num text-xs font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
                    {item.step}.
                  </div>
                  <h3 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                    {item.title}
                  </h3>
                  <p className="text-sm text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
                    {item.detail}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Official Companion Apps & Web Portal Ecosystem */}
        <section
          id="apps"
          className="border-t border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] py-14"
        >
          <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-8">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div className="max-w-2xl">
                <div className="text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0] tracking-wide">
                  Official Cooperative Ecosystem
                </div>
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#14231B] dark:text-[#EAF2EC] mt-1">
                  One connected portal with Android companion apps
                </h2>
              </div>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] max-w-xs">
                Members download AllyMember directly. Treasurer tools require verified leadership sign-in.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              <div className="border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-6 bg-[#FAFAF8] dark:bg-[#18271D] flex flex-col justify-between gap-5">
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#4B5E52] dark:text-[#9DB0A2]">
                    <BookOpen className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                    <span>Android · iPhone · Desktop</span>
                  </div>
                  <h3 className="font-display text-lg font-bold text-[#14231B] dark:text-[#EAF2EC]">
                    SuccessAlly Web App
                  </h3>
                  <p className="text-sm text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
                    Full member dashboard, PDF receipts, loan simulator, live Connect meetings, and SAVA guidance in one installable PWA.
                  </p>
                </div>
                <div className="pt-2">
                  <PWAInstallButton variant="outline" />
                </div>
              </div>

              <div className="border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-6 bg-[#FAFAF8] dark:bg-[#18271D] flex flex-col justify-between gap-5">
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#4B5E52] dark:text-[#9DB0A2]">
                    <Smartphone className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                    <span>
                      Android APK
                      {allyMemberStatus.latestVersionName
                        ? ` · v${allyMemberStatus.latestVersionName.replace(/^v/i, '')}`
                        : ''}
                    </span>
                  </div>
                  <h3 className="font-display text-lg font-bold text-[#14231B] dark:text-[#EAF2EC]">
                    AllyMember App
                  </h3>
                  <p className="text-sm text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
                    Translucent background *334# payment helper, exact button amount entry, fortnightly meeting alarms, and offline RSVP sync.
                  </p>
                </div>
                <div className="pt-2">
                  <a
                    href={allyMemberStatus.apkUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    download="AllyMember.apk"
                    className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download AllyMember APK
                  </a>
                </div>
              </div>

              <div className="border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-6 bg-[#FAFAF8] dark:bg-[#18271D] flex flex-col justify-between gap-5">
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#4B5E52] dark:text-[#9DB0A2]">
                    <ShieldCheck className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                    <span>Treasurer &amp; Admin Only</span>
                  </div>
                  <h3 className="font-display text-lg font-bold text-[#14231B] dark:text-[#EAF2EC]">
                    Allies Treasurer App
                  </h3>
                  <p className="text-sm text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
                    Detects incoming M-Pesa confirmations, queues entries safely offline, and auto-reconciles verified balances to both dashboards.
                  </p>
                </div>
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => onOpenAuth('login')}
                    className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] text-[#14231B] dark:text-[#EAF2EC] text-xs font-semibold hover:border-[#0E6B38] hover:text-[#0E6B38] dark:hover:text-[#6EE7A0] transition-colors cursor-pointer"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    Sign In for Officer Download
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* How Access & Security Work */}
        <section id="access" className="max-w-6xl mx-auto px-4 sm:px-6 py-14">
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="space-y-2 max-w-2xl">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                <Lock className="w-4 h-4" />
                Private Member Access Only
              </div>
              <h2 className="font-display text-xl sm:text-2xl font-bold text-[#14231B] dark:text-[#EAF2EC]">
                Member records remain protected until you sign in
              </h2>
              <p className="text-sm text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
                Group bylaws, member names, contribution figures, attendance schedules, and meeting
                minutes are strictly private to verified and leadership-approved members.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => onOpenAuth('login')}
                className="inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[44px] rounded-lg bg-[#0E6B38] text-white text-sm font-semibold hover:bg-[#0B572D] transition-colors cursor-pointer"
              >
                Sign In
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onOpenAuth('signup')}
                className="inline-flex items-center justify-center px-5 py-3 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#14231B] dark:text-[#EAF2EC] text-sm font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] transition-colors cursor-pointer"
              >
                Request Access
              </button>
            </div>
          </div>
        </section>
        {/* Public FAQ for Search & Discovery */}
        <section
          id="faq"
          className="border-t border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] py-12"
        >
          <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-6">
            <h2 className="font-display text-xl sm:text-2xl font-bold text-[#14231B] dark:text-[#EAF2EC]">
              Frequently Asked Questions about Success Allies 2026
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {PUBLIC_FAQS.map((faq) => (
                <div
                  key={faq.question}
                  className="border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-2 bg-[#FAFAF8] dark:bg-[#18271D]"
                >
                  <h3 className="font-display text-sm font-bold text-[#14231B] dark:text-[#EAF2EC]">
                    {faq.question}
                  </h3>
                  <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
                    {faq.answer}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Official Support & Inquiries */}
        <section id="support" className="max-w-6xl mx-auto px-4 sm:px-6 py-12">
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
            <div className="space-y-2 max-w-2xl">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                <Mail className="w-4 h-4" />
                Group Support &amp; Inquiries
              </div>
              <h2 className="font-display text-xl sm:text-2xl font-bold text-[#14231B] dark:text-[#EAF2EC]">
                Need help signing in or have a question about Success Allies?
              </h2>
              <p className="text-sm text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
                Whether you need assistance with registration, account verification, password access,
                or general inquiries about Success Allies 2026, chat with SAVA on WhatsApp or reach
                our support desk directly by email.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 shrink-0">
              <a
                href={SAVA_WHATSAPP_SUPPORT_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[44px] rounded-lg bg-[#0E6B38] text-white text-sm font-semibold hover:bg-[#0B572D] transition-colors whitespace-nowrap"
              >
                <MessageCircle className="w-4 h-4" />
                Chat with SAVA on WhatsApp
              </a>
              <a
                href="mailto:help.successallies2026@gmail.com?subject=Success%20Allies%202026%20Portal%20Support"
                className="inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-[#14231B] dark:text-[#EAF2EC] text-sm font-semibold hover:border-[#0E6B38] hover:text-[#0E6B38] dark:hover:text-[#6EE7A0] transition-colors whitespace-nowrap"
              >
                <Mail className="w-4 h-4" />
                help.successallies2026@gmail.com
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] py-6">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
          <div className="flex items-center gap-2">
            <Lock className="w-3.5 h-3.5 text-[#0E6B38] dark:text-[#6EE7A0]" />
            <span>Success Allies 2026 Cooperative · Private Member Portal</span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-4">
            <button
              type="button"
              onClick={() => onOpenPublicPage('about')}
              className="hover:text-[#0E6B38] dark:hover:text-[#6EE7A0] cursor-pointer"
            >
              About
            </button>
            <button
              type="button"
              onClick={() => onOpenPublicPage('apply')}
              className="hover:text-[#0E6B38] dark:hover:text-[#6EE7A0] cursor-pointer"
            >
              Apply to Join
            </button>
            <button
              type="button"
              onClick={() => onOpenPublicPage('privacy')}
              className="hover:text-[#0E6B38] dark:hover:text-[#6EE7A0] cursor-pointer"
            >
              Privacy Policy
            </button>
            <a
              href={SAVA_WHATSAPP_SUPPORT_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-[#0E6B38] dark:text-[#6EE7A0] font-semibold hover:underline"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              SAVA WhatsApp (0185615779)
            </a>
            <a
              href="mailto:help.successallies2026@gmail.com"
              className="inline-flex items-center gap-1.5 hover:text-[#0E6B38] dark:hover:text-[#6EE7A0]"
            >
              <Mail className="w-3.5 h-3.5" />
              help.successallies2026@gmail.com
            </a>
            <button
              type="button"
              onClick={() => onOpenAuth('login')}
              className="hover:text-[#0E6B38] dark:hover:text-[#6EE7A0] cursor-pointer"
            >
              Member Sign In
            </button>
            <button
              type="button"
              onClick={() => onOpenAuth('signup')}
              className="hover:text-[#0E6B38] dark:hover:text-[#6EE7A0] cursor-pointer"
            >
              Register
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
