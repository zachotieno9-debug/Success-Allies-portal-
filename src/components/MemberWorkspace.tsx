import { useEffect, useMemo, useRef, useState } from 'react';
import { filterCountedApprovedMembers } from '../lib/memberVisibility';
import {
  ArrowUpCircle,
  Bell,
  BellOff,
  Calculator,
  Calendar,
  CalendarPlus,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  FileText,
  Landmark,
  Lock,
  Receipt,
  RefreshCw,
  Search,
  Share2,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Users,
  Video,
  Wallet,
  X,
} from 'lucide-react';
import type {
  AnnouncementRecord,
  AttendanceCheckInRecord,
  ContributionRecord,
  DigitalReceipt,
  DirectoryMember,
  GroupConfig,
  LedgerTransaction,
  LoanAssessmentRecord,
  LoanClearanceCertificateRecord,
  LoanRecord,
  MeetingRecord,
  MeetingResponseRecord,
  MeetingRsvpStatus,
  MinutesRecord,
  OfficialContactsSupportDoc,
  PaymentCategory,
  PaymentConfigRecord,
  PaymentRequestRecord,
  PaymentSimSlot,
  RepaymentFrequency,
  RepaymentIncomeSource,
  RepaymentRecord,
  SavaCoachingLanguage,
  StandardPaymentCategory,
  StandardPaymentRequestRecord,
  UserAccount,
} from '../types/portal';
import type {
  DisbursementItemRecord,
  ReversalRequestRecord,
} from '../types/portal';
import {
  assessMemberLoanCapacity,
  calculateContributionSplit,
  computeLoanLivePosition,
  computeMemberContributionCompliance,
  computeMemberFinancialSummary,
  evaluateLoanEligibility,
  formatKes,
  formatPortalDateEat,
  getWhatsAppShareUrl,
  REPAYMENT_FREQUENCIES,
  REPAYMENT_INCOME_SOURCES,
  simulateReducingBalanceSchedule,
  WAITING_PERIOD_POLICY_MESSAGE,
} from '../lib/accounting';
import {
  CollapsibleSection,
  MobileRecordCard,
  PortalEmptyState,
  StatusIndicator,
} from './PortalUI';
import {
  buildMondayReminderIcs,
  getExpectedPenaltyForPhase,
  getGoogleCalendarReminderUrl,
  getNormalizedChairDecision,
  normalizeGoogleMeetUrl,
  type NairobiClockState,
} from '../lib/attendanceSchedule';
import { auth } from '../lib/firebase';
import {
  ALLY_MEMBER_APK_URL,
  applyForLoan,
  buildAllyMemberPayUri,
  buildLoanApprovedMessage,
  cancelPaymentRequest,
  cancelStandardPaymentRequest,
  createPaymentRequest,
  generatePaymentRequestId,
  getOwnPrivateLoanAssessment,
  isAllyMemberApkConfigured,
  launchAllyMemberApp,
  LOAN_REJECTED_MESSAGE,
  markExternalAppLaunchWindow,
  markStandardPaymentRequestTimedOut,
  resubmitClarifiedLoan,
  saveOwnPrivateLoanAssessment,
  subscribeOwnPrivateLoanAssessment,
  queueLoanQualificationSms,
  submitMeetingResponse,
  submitPaymentMpesaCode,
  submitSelfAttendanceCheckIn,
  submitStandardPaymentMpesaCode,
  updatePaymentRequestUssdStatus,
} from '../lib/portalService';
import { dedupeMeetingsByDate } from '../lib/fortnightly2027Calendar';
import {
  clearActivePaymentSession,
  detectUntrustedBrowserPaymentQueryOverrides,
  FIXED_INATTENDANCE_PENALTY_KES,
  FIXED_LATE_PENALTY_KES,
  getActivePaymentProvider,
  PAYMENT_PREPARATION_TIMEOUT_MS,
  PAYMENT_PREPARING_MESSAGE,
  readActivePaymentSession,
  resolveStandardPaymentRequestDisplay,
  saveActivePaymentSession,
} from '../lib/paymentProviders';
import { MemberAvatar } from './MemberAvatar';
import {
  buildTriLingualLoanExplanation,
  computeSavaSixMonthSmsLoanRating,
  GROUP_ONE_YEAR_ANNIVERSARY_ISO,
  SMS_COLLECTION_START_ISO,
} from '../lib/loanScoringEngine';
import {
  getNextFortnightlyMeetingDateIso,
  isScheduledMeetingMonday,
} from '../lib/fortnightly2027Calendar';
import {
  findReusableOpenPaymentRequest,
  PAYMENT_PATIENCE_NOTICE_MESSAGE,
  shouldShowPaymentPatienceNotice,
} from '../lib/integrationMatching';
import {
  exportLoanClearanceCertificatePdf,
  exportLoanDisbursementReceiptPdf,
  exportMinutesPdf,
  exportReceiptPdf,
  exportStatementPdf,
} from '../lib/pdfExport';
import {
  OFFICIAL_WHATSAPP_GROUP_URL,
  resolveOfficialTreasurerPhone,
} from '../lib/savaDirectory';
import { formatWhatsAppMinutes, getMinutesStatusLabel } from '../lib/minutesGenerator';
import {
  COMPANION_APPS,
  evaluateCompanionAppStatus,
  fetchCompanionAppVersion,
  readInstalledVersionCode,
  saveInstalledVersionCode,
  type CompanionAppStatus,
} from '../lib/companionApps';
import { PWAInstallButton } from './PWAControls';
import { ReceiptPreviewCard } from './ReceiptPreviewCard';
import { MemberFinancialStatusPanel } from './MemberFinancialStatusPanel';

interface MemberWorkspaceProps {
  currentUser: UserAccount;
  groupConfig: GroupConfig;
  contributions: ContributionRecord[];
  transactions: LedgerTransaction[];
  receipts: DigitalReceipt[];
  loans: LoanRecord[];
  repayments: RepaymentRecord[];
  clearanceCertificates?: LoanClearanceCertificateRecord[];
  directory?: DirectoryMember[];
  approvedMinutes: MinutesRecord[];
  meetings: MeetingRecord[];
  announcements: AnnouncementRecord[];
  attendanceRecords: AttendanceCheckInRecord[];
  officialContacts?: OfficialContactsSupportDoc | null;
  paymentConfig?: PaymentConfigRecord | null;
  paymentRequests?: PaymentRequestRecord[];
  standardPaymentRequests?: StandardPaymentRequestRecord[];
  meetingResponses?: MeetingResponseRecord[];
  clockState: NairobiClockState;
  alertsEnabled: boolean;
  onToggleAlerts: () => void | Promise<void>;
  activeSubTab: 'overview' | 'statement' | 'receipts' | 'loans' | 'minutes';
  onChangeSubTab: (tab: 'overview' | 'statement' | 'receipts' | 'loans' | 'minutes') => void;
  onOpenProfile?: () => void;
  onOpenLoanCalculator?: () => void;
  reversalRequests?: ReversalRequestRecord[];
  disbursementItems?: DisbursementItemRecord[];
  memberPhone?: string;
  payFocusTick?: number;
}

const PAYMENT_CATEGORY_LABELS: Record<PaymentCategory, string> = {
  contribution: 'Weekly Contribution',
  fine: 'Fines / Penalties',
  loan_repayment: 'Loan Repayment',
  other: 'Other Approved Payment',
};

const PAYMENT_STATUS_META: Record<
  PaymentRequestRecord['status'],
  { label: string; className: string }
> = {
  initiated: {
    label: 'Payment initiated',
    className:
      'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-[#A56D0A] dark:text-[#FBBF24]',
  },
  awaiting_verification: {
    label: 'Awaiting verification',
    className:
      'bg-sky-50 dark:bg-sky-950/40 border-sky-200 dark:border-sky-800 text-sky-800 dark:text-sky-300',
  },
  under_review: {
    label: 'Under review',
    className:
      'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-[#A56D0A] dark:text-[#FBBF24]',
  },
  verified: {
    label: 'Verified',
    className:
      'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-[#0E6B38] dark:text-[#6EE7A0]',
  },
  rejected: {
    label: 'Rejected',
    className:
      'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300',
  },
  cancelled: {
    label: 'Cancelled',
    className:
      'bg-[#F3F6F3] dark:bg-[#132018] border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2]',
  },
};

export function MemberWorkspace({
  currentUser,
  groupConfig,
  contributions,
  transactions,
  receipts,
  loans,
  repayments,
  clearanceCertificates = [],
  directory = [],
  approvedMinutes,
  meetings,
  announcements,
  attendanceRecords,
  officialContacts = null,
  paymentConfig = null,
  paymentRequests = [],
  standardPaymentRequests = [],
  meetingResponses = [],
  clockState,
  alertsEnabled,
  onToggleAlerts,
  activeSubTab,
  onChangeSubTab,
  onOpenProfile,
  onOpenLoanCalculator,
  reversalRequests = [],
  disbursementItems = [],
  memberPhone = '',
  payFocusTick = 0,
}: MemberWorkspaceProps) {
  const [paySectionHighlighted, setPaySectionHighlighted] = useState(false);

  useEffect(() => {
    if (!payFocusTick) return;
    let attempts = 0;
    let cancelled = false;
    let highlightTimer: number | undefined;
    let retryTimer: number | undefined;

    const tryScrollToPay = () => {
      if (cancelled) return;
      const el = document.getElementById('pay-contribution-section');
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        setPaySectionHighlighted(true);
        highlightTimer = window.setTimeout(() => {
          if (!cancelled) setPaySectionHighlighted(false);
        }, 2200);
        return;
      }
      attempts += 1;
      if (attempts < 25) {
        retryTimer = window.setTimeout(tryScrollToPay, 60);
      }
    };

    retryTimer = window.setTimeout(tryScrollToPay, 40);
    return () => {
      cancelled = true;
      if (retryTimer) window.clearTimeout(retryTimer);
      if (highlightTimer) window.clearTimeout(highlightTimer);
    };
  }, [payFocusTick, activeSubTab]);
  const approvedGroupDirectory = useMemo(
    () => filterCountedApprovedMembers(directory),
    [directory]
  );
  const [minuteQuery, setMinuteQuery] = useState('');
  const [selectedMinute, setSelectedMinute] = useState<MinutesRecord | null>(null);
  const [loanAmount, setLoanAmount] = useState('');
  const [loanPurpose, setLoanPurpose] = useState('');
  const [incomeSource, setIncomeSource] = useState<RepaymentIncomeSource>('HELB upkeep');
  const [monthlyCapacityKes, setMonthlyCapacityKes] = useState('');
  const [repaymentFrequency, setRepaymentFrequency] = useState<RepaymentFrequency>('monthly');
  const [proposedInstallmentKes, setProposedInstallmentKes] = useState('');
  const [loanBusy, setLoanBusy] = useState(false);
  const [loanMsg, setLoanMsg] = useState('');
  const [loanErr, setLoanErr] = useState('');
  const [clarifyLoanId, setClarifyLoanId] = useState<string | null>(null);
  const [clarifyPurpose, setClarifyPurpose] = useState('');
  const [clarifyInstallment, setClarifyInstallment] = useState('');
  const [clarifyCapacity, setClarifyCapacity] = useState('');
  const [clarifyFrequency, setClarifyFrequency] = useState<RepaymentFrequency>('monthly');
  const [clarifySource, setClarifySource] = useState<RepaymentIncomeSource>('HELB upkeep');
  const [clarifyBusy, setClarifyBusy] = useState(false);
  const [checkInBusy, setCheckInBusy] = useState(false);
  const [checkInMsg, setCheckInMsg] = useState('');
  const [checkInErr, setCheckInErr] = useState('');
  const [checkInApologyOpen, setCheckInApologyOpen] = useState(false);
  const [checkInApologyText, setCheckInApologyText] = useState('');
  const [showSampleReceipt, setShowSampleReceipt] = useState(false);

  // Member Payment Initiation & Verification Modal State
  const [payModalOpen, setPayModalOpen] = useState(false);
  const [payCategory, setPayCategory] = useState<PaymentCategory>('contribution');
  const [payFineType, setPayFineType] = useState<'Inattendance Penalty Fee' | 'Late Penalty Fee'>(
    'Inattendance Penalty Fee'
  );
  const [payLoanType, setPayLoanType] = useState<'Full Loan Repayment' | 'Partial Loan Repayment'>(
    'Partial Loan Repayment'
  );
  const [payAmount, setPayAmount] = useState(String(groupConfig.weeklyContributionKes || 200));
  const [payNotes, setPayNotes] = useState('');
  const [payLoanId, setPayLoanId] = useState('');
  const [payOtherFund, setPayOtherFund] = useState<'individual_savings' | 'group_growth'>(
    'individual_savings'
  );
  const [paySimSlot, setPaySimSlot] = useState<PaymentSimSlot>(0);
  const [payConfirmed, setPayConfirmed] = useState(false);
  const [payBusy, setPayBusy] = useState(false);
  const [payErr, setPayErr] = useState('');
  const [payMsg, setPayMsg] = useState('');
  const [activeRequestId, setActiveRequestId] = useState<string | null>(null);
  const [dismissedBannerReqId, setDismissedBannerReqId] = useState<string | null>(null);
  const [mpesaCodeDraft, setMpesaCodeDraft] = useState('');
  const timedOutMarkedRef = useRef<Set<string>>(new Set());
  const [copiedField, setCopiedField] = useState<'phone' | 'amount' | null>(null);
  const [localPayStartByReqId, setLocalPayStartByReqId] = useState<Record<string, number>>({});
  const [payNowMs, setPayNowMs] = useState<number>(() => Date.now());
  const [wasBackgroundedDuringPay, setWasBackgroundedDuringPay] = useState(false);
  const [quickWeeklyReqId, setQuickWeeklyReqId] = useState<string>(() =>
    generatePaymentRequestId()
  );
  const [quickWeeklyCreatedIso, setQuickWeeklyCreatedIso] = useState<string>(() =>
    new Date().toISOString()
  );
  const [modalDraftReqId, setModalDraftReqId] = useState<string>(() =>
    generatePaymentRequestId()
  );
  const [modalDraftCreatedIso, setModalDraftCreatedIso] = useState<string>(() =>
    new Date().toISOString()
  );
  const activePaymentProvider = useMemo(() => getActivePaymentProvider(), []);
  const untrustedPaymentQueryFlags = useMemo(
    () => detectUntrustedBrowserPaymentQueryOverrides(),
    []
  );
  const [allyMemberStatus, setAllyMemberStatus] = useState<CompanionAppStatus>(() =>
    evaluateCompanionAppStatus({
      app: COMPANION_APPS.ally_member,
      manifest: null,
      installedVersionCode: readInstalledVersionCode('ally_member'),
    })
  );
  const [checkingAllyUpdate, setCheckingAllyUpdate] = useState(false);
  const [allyUpdateNote, setAllyUpdateNote] = useState('');

  // Private Financial SMS Vault (strictly owner-only: M-Pesa, Fuliza, Hustler Fund, Bank metrics)
  const [privateAssessment, setPrivateAssessment] = useState<LoanAssessmentRecord | null>(null);
  const [smsConsent, setSmsConsent] = useState(false);
  const [smsMpesaInflow, setSmsMpesaInflow] = useState('0');
  const [smsMonthlyObligations, setSmsMonthlyObligations] = useState('0');
  const [smsFulizaCount, setSmsFulizaCount] = useState('0');
  const [smsFulizaRepaidRatio, setSmsFulizaRepaidRatio] = useState('100');
  const [smsHustlerScore, setSmsHustlerScore] = useState('70');
  const [smsBankConsistency, setSmsBankConsistency] = useState('65');
  const [smsVaultBusy, setSmsVaultBusy] = useState(false);
  const [smsVaultMsg, setSmsVaultMsg] = useState('');
  const [smsVaultErr, setSmsVaultErr] = useState('');
  const [savaAiAnalysis, setSavaAiAnalysis] = useState('');
  const [savaBehaviourResult, setSavaBehaviourResult] = useState<{
    paymentBehaviourProfile: string;
    riskLevel: string;
    recommendedMaxPostUnlockKes: number;
    currentAvailableLoanLimitKes: number;
    safeMonthlyInstallmentKes: number;
    multiplierRationale: string;
    behaviouralSignals: string[];
    sixMonthActionPlan: string[];
    analysisSource: 'gemini_live' | 'deterministic_fallback';
    model: string;
    aiStatus: 'gemini_live' | 'deterministic_fallback' | 'quota_limited';
    aiNote?: string;
  } | null>(null);
  const [coachingLang, setCoachingLang] = useState<SavaCoachingLanguage>('en');
  const [smsDeclaredIncomeBand, setSmsDeclaredIncomeBand] = useState('');
  const [smsDispatchBusy, setSmsDispatchBusy] = useState(false);
  const [smsDispatchMsg, setSmsDispatchMsg] = useState('');

  useEffect(() => {
    const unsubscribe = subscribeOwnPrivateLoanAssessment(currentUser.uid, (docRecord) => {
      if (!docRecord) return;
      setPrivateAssessment(docRecord);
      setSmsConsent(Boolean(docRecord.consentGranted));
      if (docRecord.declaredIncomeBand !== undefined) {
        setSmsDeclaredIncomeBand(docRecord.declaredIncomeBand);
      }
      if (docRecord.preferredExplanationLanguage) {
        setCoachingLang(docRecord.preferredExplanationLanguage);
      }
      if (docRecord.mpesaMonthlyInflowKes !== undefined) {
        setSmsMpesaInflow(String(docRecord.mpesaMonthlyInflowKes));
      }
      if (docRecord.monthlyObligationsKes !== undefined) {
        setSmsMonthlyObligations(String(docRecord.monthlyObligationsKes));
      }
      if (docRecord.fulizaUsageCount6m !== undefined) {
        setSmsFulizaCount(String(docRecord.fulizaUsageCount6m));
      }
      if (docRecord.fulizaRepaidOnTimeRatio !== undefined) {
        setSmsFulizaRepaidRatio(String(docRecord.fulizaRepaidOnTimeRatio));
      }
      if (docRecord.hustlerFundRepaymentScore !== undefined) {
        setSmsHustlerScore(String(docRecord.hustlerFundRepaymentScore));
      }
      if (docRecord.bankCashflowConsistencyScore !== undefined) {
        setSmsBankConsistency(String(docRecord.bankCashflowConsistencyScore));
      }
      if (docRecord.savaReasoningSummary) {
        setSavaAiAnalysis(docRecord.savaReasoningSummary);
      }
    });
    return () => {
      unsubscribe();
    };
  }, [currentUser.uid]);

  useEffect(() => {
    let cancelled = false;
    void fetchCompanionAppVersion(COMPANION_APPS.ally_member).then((manifest) => {
      if (cancelled) return;
      setAllyMemberStatus(
        evaluateCompanionAppStatus({
          app: COMPANION_APPS.ally_member,
          manifest,
          installedVersionCode: readInstalledVersionCode('ally_member'),
        })
      );
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleCheckAllyMemberUpdate = async () => {
    setCheckingAllyUpdate(true);
    setAllyUpdateNote('');
    const manifest = await fetchCompanionAppVersion(COMPANION_APPS.ally_member);
    const next = evaluateCompanionAppStatus({
      app: COMPANION_APPS.ally_member,
      manifest,
      installedVersionCode: readInstalledVersionCode('ally_member'),
    });
    setAllyMemberStatus(next);
    setCheckingAllyUpdate(false);
    if (next.mode === 'update') {
      setAllyUpdateNote(
        `New AllyMember update ${next.latestVersionName} is available. Tap Update APK below to install.`
      );
    } else if (next.latestVersionName) {
      setAllyUpdateNote(
        next.mode === 'up_to_date'
          ? `AllyMember is marked up to date (${next.latestVersionName}).`
          : `Latest AllyMember release is ${next.latestVersionName}. Tap Download APK below to install.`
      );
    } else {
      setAllyUpdateNote('Unable to check version manifest right now. The download link below stays available.');
    }
  };

  const handleMarkAllyMemberVersion = () => {
    const targetVc =
      allyMemberStatus.latestVersionCode && allyMemberStatus.latestVersionCode > 0
        ? allyMemberStatus.latestVersionCode
        : 1;
    saveInstalledVersionCode('ally_member', targetVc);
    setAllyMemberStatus((prev) => ({
      ...prev,
      installedVersionCode: targetVc,
      mode: 'up_to_date',
    }));
    setAllyUpdateNote(
      `Saved ${allyMemberStatus.latestVersionName || `v${targetVc}`} as installed on this device.`
    );
  };

  // Pre-Meeting Attendance Confirmation / Apology State
  const [rsvpApologyOpen, setRsvpApologyOpen] = useState(false);
  const [rsvpApologyText, setRsvpApologyText] = useState('');
  const [rsvpBusy, setRsvpBusy] = useState(false);
  const [rsvpMsg, setRsvpMsg] = useState('');
  const [rsvpErr, setRsvpErr] = useState('');

  const summary = useMemo(
    () =>
      computeMemberFinancialSummary(
        currentUser.uid,
        transactions,
        contributions,
        loans,
        repayments,
        attendanceRecords
      ),
    [currentUser.uid, transactions, contributions, loans, repayments, attendanceRecords]
  );

  const contributionCompliance = useMemo(
    () =>
      computeMemberContributionCompliance(
        currentUser.uid,
        contributions,
        groupConfig,
        transactions
      ),
    [currentUser.uid, contributions, groupConfig, transactions]
  );
  const weeklyStatus = contributionCompliance;

  const netFinesOwedKes = useMemo(
    () => Math.max(0, summary.penaltiesAssessedKes - summary.penaltiesPaidKes),
    [summary.penaltiesAssessedKes, summary.penaltiesPaidKes]
  );

  const eligibility = useMemo(
    () => evaluateLoanEligibility(groupConfig, currentUser.joinedDate),
    [groupConfig, currentUser.joinedDate]
  );

  const loanAssessment = useMemo(
    () =>
      assessMemberLoanCapacity({
        member: currentUser,
        groupConfig,
        transactions,
        contributions,
        loans,
        repayments,
        minutes: approvedMinutes,
        declaredMonthlyCapacityKes: Number(monthlyCapacityKes) || 0,
      }),
    [
      approvedMinutes,
      contributions,
      currentUser,
      groupConfig,
      loans,
      monthlyCapacityKes,
      repayments,
      transactions,
    ]
  );

  const loanSimulation = useMemo(
    () =>
      simulateReducingBalanceSchedule({
        principalKes: Number(loanAmount) || 0,
        monthlyRatePercent: groupConfig.loanInterestRatePercent || 3,
        installmentKes: Number(proposedInstallmentKes) || 0,
        frequency: repaymentFrequency,
        declaredMonthlyCapacityKes: Number(monthlyCapacityKes) || 0,
      }),
    [
      groupConfig.loanInterestRatePercent,
      loanAmount,
      monthlyCapacityKes,
      proposedInstallmentKes,
      repaymentFrequency,
    ]
  );

  const myTransactions = useMemo(
    () =>
      transactions
        .filter((t) => t.memberUid === currentUser.uid)
        .sort((a, b) => b.transactionDate.localeCompare(a.transactionDate)),
    [transactions, currentUser.uid]
  );

  const myReceipts = useMemo(
    () =>
      receipts
        .filter((r) => r.memberUid === currentUser.uid)
        .sort((a, b) => b.receiptDate.localeCompare(a.receiptDate)),
    [receipts, currentUser.uid]
  );

  const myContributions = useMemo(
    () =>
      contributions
        .filter((c) => c.memberUid === currentUser.uid && c.status === 'posted')
        .sort((a, b) => b.weekDate.localeCompare(a.weekDate)),
    [contributions, currentUser.uid]
  );

  const recentMpesaActivities = useMemo(() => {
    type ActivityItem = {
      id: string;
      referenceCode: string;
      receiptNumber?: string;
      date: string;
      category: string;
      amountKes: number;
      savingsPortionKes?: number;
      growthPortionKes?: number;
      notes?: string;
    };
    const items: ActivityItem[] = [];

    const receiptMap = new Map<string, DigitalReceipt>();
    for (const r of myReceipts) {
      if (r.receiptNumber) receiptMap.set(r.receiptNumber, r);
      if (r.transactionId) receiptMap.set(r.transactionId, r);
    }

    for (const c of myContributions) {
      const matchedReceipt = receiptMap.get(c.receiptNumber) || (c.referenceCode ? receiptMap.get(c.referenceCode) : undefined);
      items.push({
        id: c.id || `c_${c.receiptNumber}`,
        referenceCode: c.referenceCode,
        receiptNumber: c.receiptNumber || matchedReceipt?.receiptNumber,
        date: c.weekDate,
        category: 'Weekly Contribution',
        amountKes: c.totalAmountKes,
        savingsPortionKes: c.savingsAllocationKes,
        growthPortionKes: c.growthAllocationKes,
        notes: c.notes,
      });
    }

    for (const tx of myTransactions) {
      if (tx.status !== 'posted') continue;
      if (tx.type === 'contribution_savings' || tx.type === 'contribution_growth') {
        const isAlreadyInContribution = myContributions.some(
          (c) =>
            (tx.referenceNumber && c.referenceCode === tx.referenceNumber) ||
            (tx.receiptNumber && c.receiptNumber === tx.receiptNumber) ||
            c.receiptNumber === tx.referenceNumber
        );
        if (isAlreadyInContribution) continue;
      }
      const matchedReceipt =
        (tx.receiptNumber ? receiptMap.get(tx.receiptNumber) : undefined) ||
        (tx.referenceNumber ? receiptMap.get(tx.referenceNumber) : undefined);
      const catLabel =
        tx.type === 'contribution_savings'
          ? 'Individual Savings Top-Up'
          : tx.type === 'contribution_growth'
            ? 'Group Growth Deposit'
            : tx.type === 'penalty_late'
              ? 'Late Arrival Penalty'
              : tx.type === 'penalty_absence'
                ? 'Meeting Absence Penalty'
                : tx.type === 'fine'
                  ? 'Fine / Penalty'
                  : tx.type === 'loan_repayment'
                    ? 'Loan Principal Repayment'
                    : tx.type === 'loan_interest'
                      ? 'Loan Interest Repayment'
                      : tx.type === 'adjustment'
                        ? tx.fundCategory === 'individual_savings'
                          ? 'Individual Savings Deposit'
                          : tx.fundCategory === 'group_growth'
                            ? 'Group Growth Fund Deposit'
                            : 'Account Adjustment'
                        : 'Other Payment';

      items.push({
        id: tx.id || `tx_${tx.referenceNumber}`,
        referenceCode: tx.referenceNumber,
        receiptNumber: tx.receiptNumber || matchedReceipt?.receiptNumber,
        date: tx.transactionDate,
        category: catLabel,
        amountKes: tx.amountKes,
        savingsPortionKes: tx.fundCategory === 'individual_savings' ? tx.amountKes : undefined,
        growthPortionKes: tx.fundCategory === 'group_growth' ? tx.amountKes : undefined,
        notes: tx.description,
      });
    }

    items.sort((a, b) => b.date.localeCompare(a.date));
    return items.slice(0, 5);
  }, [myContributions, myTransactions, myReceipts]);

  const myLoans = useMemo(
    () => loans.filter((l) => l.memberUid === currentUser.uid),
    [loans, currentUser.uid]
  );

  const activeRepayableLoans = useMemo(
    () => myLoans.filter((l) => l.status === 'disbursed' || l.status === 'overdue'),
    [myLoans]
  );

  const myPaymentRequests = useMemo(() => {
    const list = paymentRequests.filter((r) => r.memberUid === currentUser.uid);
    list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
    return list;
  }, [paymentRequests, currentUser.uid]);

  const myStandardPaymentRequests = useMemo(() => {
    const list = standardPaymentRequests.filter((r) => r.memberId === currentUser.uid);
    list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
    return list;
  }, [standardPaymentRequests, currentUser.uid]);

  const activePaymentRequest = useMemo(
    () => (activeRequestId ? myPaymentRequests.find((r) => r.id === activeRequestId) || null : null),
    [activeRequestId, myPaymentRequests]
  );

  const activeStandardRequest = useMemo(
    () =>
      activeRequestId
        ? myStandardPaymentRequests.find(
            (r) => r.requestId === activeRequestId || r.id === activeRequestId
          ) || null
        : null,
    [activeRequestId, myStandardPaymentRequests]
  );

  const hasOpenPaymentRequest = useMemo(
    () =>
      myPaymentRequests.some(
        (r) =>
          r.status === 'initiated' ||
          r.status === 'awaiting_verification' ||
          r.status === 'under_review'
      ) ||
      myStandardPaymentRequests.some(
        (r) =>
          r.status === 'pending_device' ||
          r.status === 'received' ||
          r.status === 'preparing' ||
          r.status === 'awaiting_pin' ||
          r.status === 'awaiting_sms_verification'
      ),
    [myPaymentRequests, myStandardPaymentRequests]
  );

  const liveBannerStandardRequest = useMemo(() => {
    const open = myStandardPaymentRequests.find(
      (r) =>
        r.status === 'pending_device' ||
        r.status === 'received' ||
        r.status === 'preparing' ||
        r.status === 'awaiting_pin' ||
        r.status === 'awaiting_sms_verification'
    );
    if (open) return open;
    const latest = myStandardPaymentRequests[0] || null;
    if (!latest) return null;
    const latestId = latest.requestId || latest.id || '';
    if (dismissedBannerReqId && latestId === dismissedBannerReqId) return null;
    const updatedMs =
      latest.updatedAt?.toMillis?.() ?? latest.createdAt?.toMillis?.() ?? null;
    if (updatedMs && Date.now() - updatedMs > 15 * 60 * 1000) {
      return null;
    }
    return latest;
  }, [dismissedBannerReqId, myStandardPaymentRequests]);

  useEffect(() => {
    if (!hasOpenPaymentRequest && Object.keys(localPayStartByReqId).length === 0) return;
    setPayNowMs(Date.now());
    const timer = window.setInterval(() => {
      setPayNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasOpenPaymentRequest, localPayStartByReqId]);

  // Enforce 60-second auto-timeout if AllyMember does not pick up or finish *334# preparation
  useEffect(() => {
    for (const req of myStandardPaymentRequests) {
      const reqId = req.requestId || req.id;
      if (!reqId) continue;
      if (
        req.status !== 'pending_device' &&
        req.status !== 'received' &&
        req.status !== 'preparing'
      ) {
        continue;
      }
      if (timedOutMarkedRef.current.has(reqId)) continue;
      const anchorMs =
        localPayStartByReqId[reqId] ?? req.createdAt?.toMillis?.() ?? null;
      if (!anchorMs) continue;
      if (payNowMs - anchorMs >= PAYMENT_PREPARATION_TIMEOUT_MS) {
        timedOutMarkedRef.current.add(reqId);
        void markStandardPaymentRequestTimedOut(reqId);
      }
    }
  }, [localPayStartByReqId, myStandardPaymentRequests, payNowMs]);

  // Restore active payment session if Android Chrome reloaded or returned from AllyMember / *334#
  useEffect(() => {
    const saved = readActivePaymentSession(currentUser.uid);
    if (!saved) return;
    const matched = myPaymentRequests.find((r) => r.id === saved.requestId);
    if (
      matched &&
      (matched.status === 'verified' ||
        matched.status === 'cancelled' ||
        matched.status === 'rejected')
    ) {
      clearActivePaymentSession();
      return;
    }
    setLocalPayStartByReqId((prev) =>
      prev[saved.requestId] ? prev : { ...prev, [saved.requestId]: saved.startedAtMs }
    );
    if (!activeRequestId) {
      setActiveRequestId(saved.requestId);
      setPayModalOpen(true);
    }
    if (saved.wasBackgrounded) {
      setWasBackgroundedDuringPay(true);
    }
  }, [activeRequestId, currentUser.uid, myPaymentRequests]);

  // Track when Android brings AllyMember or Safaricom USSD to the foreground vs returning to the browser
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const isPaymentActive = Boolean(activeRequestId || hasOpenPaymentRequest || payModalOpen);
    if (!isPaymentActive) return;

    const handleVisibilityOrPageShow = () => {
      if (document.visibilityState === 'hidden') {
        setWasBackgroundedDuringPay(true);
        if (activeRequestId) {
          saveActivePaymentSession({
            memberUid: currentUser.uid,
            requestId: activeRequestId,
            startedAtMs: localPayStartByReqId[activeRequestId] || Date.now(),
            createdAtIso: modalDraftCreatedIso,
            activeSubTab,
            wasBackgrounded: true,
          });
        }
      } else if (document.visibilityState === 'visible') {
        setPayNowMs(Date.now());
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityOrPageShow);
    window.addEventListener('pageshow', handleVisibilityOrPageShow);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityOrPageShow);
      window.removeEventListener('pageshow', handleVisibilityOrPageShow);
    };
  }, [
    activeRequestId,
    activeSubTab,
    currentUser.uid,
    hasOpenPaymentRequest,
    localPayStartByReqId,
    modalDraftCreatedIso,
    payModalOpen,
  ]);

  const officialTreasurerName =
    paymentConfig?.treasurerName?.trim() ||
    officialContacts?.treasurerName?.trim() ||
    'Official Treasurer';
  const officialTreasurerPhone = resolveOfficialTreasurerPhone(
    paymentConfig?.treasurerPhoneNumber || officialContacts?.treasurerPhone
  );

  const visibleDashboardAnnouncements = useMemo(() => {
    return announcements.filter((a) => {
      if (a.status === 'archived') return false;
      if (a.recipientUids && a.recipientUids.length > 0) {
        return a.recipientUids.includes(currentUser.uid);
      }
      if (a.intendedAudience === 'officers_only') return false;
      if (a.intendedAudience === 'members_only') return currentUser.role === 'member';
      return true;
    });
  }, [announcements, currentUser.uid, currentUser.role]);

  const quickWeeklyPaymentMeta = useMemo(() => {
    const weeklyAmt = Math.max(1, Math.round(groupConfig.weeklyContributionKes || 200));
    const { reusableRequest, awaitingRequest } = findReusableOpenPaymentRequest({
      existingRequests: myPaymentRequests,
      memberUid: currentUser.uid,
      category: 'contribution',
      amountKes: weeklyAmt,
      relatedEntityType: '',
      relatedEntityId: '',
    });
    const reqId = reusableRequest?.id || quickWeeklyReqId;
    const directUri =
      officialTreasurerPhone && !awaitingRequest?.id
        ? buildAllyMemberPayUri({
            requestId: reqId,
            category: 'contribution',
            targetFund: '25_75_split',
            amountKes: weeklyAmt,
            simSlot: 0,
            treasurerPhone: officialTreasurerPhone,
            treasurerName: officialTreasurerName,
            memberUid: currentUser.uid,
            memberCode: currentUser.memberCode,
            memberName: currentUser.displayName,
            mode: 'background',
            createdAtIso: quickWeeklyCreatedIso,
            provider: activePaymentProvider.id,
          })
        : '';
    return {
      weeklyAmt,
      reqId,
      reusableRequest,
      awaitingRequest,
      directUri,
    };
  }, [
    activePaymentProvider.id,
    currentUser.displayName,
    currentUser.memberCode,
    currentUser.uid,
    groupConfig.weeklyContributionKes,
    myPaymentRequests,
    officialTreasurerName,
    officialTreasurerPhone,
    quickWeeklyCreatedIso,
    quickWeeklyReqId,
  ]);

  const modalPayMeta = useMemo(() => {
    const num = Math.round(Number(payAmount));
    const validAmount = Number.isFinite(num) && num > 0;
    const relType: '' | 'loan' | 'attendance' =
      payCategory === 'loan_repayment' && payLoanId
        ? 'loan'
        : payCategory === 'fine' && payLoanId
          ? 'attendance'
          : '';
    const relId = payLoanId || '';
    const { reusableRequest, awaitingRequest } = validAmount
      ? findReusableOpenPaymentRequest({
          existingRequests: myPaymentRequests,
          memberUid: currentUser.uid,
          category: payCategory,
          amountKes: num,
          relatedEntityType: relType,
          relatedEntityId: relId,
        })
      : { reusableRequest: undefined, awaitingRequest: undefined };
    const reqId = reusableRequest?.id || modalDraftReqId;
    const resolvedTargetFund =
      payCategory === 'contribution'
        ? '25_75_split'
        : payCategory === 'fine'
          ? 'penalty_income'
          : payCategory === 'loan_repayment'
            ? 'loan_repayment'
            : payOtherFund;
    const canLaunchDirectly =
      validAmount &&
      Boolean(officialTreasurerPhone) &&
      payConfirmed &&
      !payBusy &&
      !awaitingRequest?.id;
    const directUri = canLaunchDirectly
      ? buildAllyMemberPayUri({
          requestId: reqId,
          category: payCategory,
          targetFund: resolvedTargetFund,
          amountKes: num,
          simSlot: paySimSlot,
          treasurerPhone: officialTreasurerPhone,
          treasurerName: officialTreasurerName,
          memberUid: currentUser.uid,
          memberCode: currentUser.memberCode,
          memberName: currentUser.displayName,
          mode: 'background',
          createdAtIso: modalDraftCreatedIso,
          provider: activePaymentProvider.id,
        })
      : '';
    return {
      num,
      validAmount,
      relType,
      relId,
      reqId,
      reusableRequest,
      awaitingRequest,
      resolvedTargetFund,
      canLaunchDirectly,
      directUri,
    };
  }, [
    activePaymentProvider.id,
    currentUser.displayName,
    currentUser.memberCode,
    currentUser.uid,
    modalDraftCreatedIso,
    modalDraftReqId,
    myPaymentRequests,
    officialTreasurerName,
    officialTreasurerPhone,
    payAmount,
    payBusy,
    payCategory,
    payConfirmed,
    payLoanId,
    payOtherFund,
    paySimSlot,
  ]);

  const activeLoanOutstandingKes = useMemo(() => {
    const target =
      payCategory === 'loan_repayment'
        ? activeRepayableLoans.find((l) => l.id === payLoanId) || activeRepayableLoans[0]
        : null;
    if (!target) return null;
    const pos = computeLoanLivePosition({ loan: target, repayments });
    return Math.max(0, Math.round(pos.totalOutstandingKes));
  }, [activeRepayableLoans, payCategory, payLoanId, repayments]);

  const selectedStandardCategory = useMemo<StandardPaymentCategory | undefined>(() => {
    if (payCategory === 'contribution') return 'Weekly Contribution';
    if (payCategory === 'fine') return payFineType;
    if (payCategory === 'loan_repayment') return payLoanType;
    return undefined;
  }, [payCategory, payFineType, payLoanType]);

  const openPaymentModal = (category: PaymentCategory, prefillLoan?: LoanRecord) => {
    setPayErr('');
    setPayMsg('');
    setActiveRequestId(null);
    setWasBackgroundedDuringPay(false);
    setMpesaCodeDraft('');
    setPayConfirmed(true);
    setModalDraftReqId(generatePaymentRequestId());
    setModalDraftCreatedIso(new Date().toISOString());
    setPayCategory(category);
    setPayOtherFund('individual_savings');
    setPaySimSlot(0);
    if (category === 'contribution') {
      setPayAmount(String(groupConfig.weeklyContributionKes || 200));
      setPayNotes(`Weekly contribution (${groupConfig.growthPercentage}% growth / ${groupConfig.savingsPercentage}% savings)`);
      setPayLoanId('');
    } else if (category === 'fine') {
      const preferLate =
        thisWeekCheckIn?.status === 'late' || netFinesOwedKes === FIXED_LATE_PENALTY_KES;
      const defaultFineType = preferLate ? 'Late Penalty Fee' : 'Inattendance Penalty Fee';
      setPayFineType(defaultFineType);
      setPayAmount(
        String(
          defaultFineType === 'Late Penalty Fee'
            ? FIXED_LATE_PENALTY_KES
            : FIXED_INATTENDANCE_PENALTY_KES
        )
      );
      setPayNotes(`Payment for ${defaultFineType}`);
      setPayLoanId(thisWeekCheckIn?.id || (thisWeekCheckIn ? `${thisWeekCheckIn.weekDate}_${currentUser.uid}` : ''));
    } else if (category === 'loan_repayment') {
      const targetLoan = prefillLoan || activeRepayableLoans[0];
      if (targetLoan) {
        const pos = computeLoanLivePosition({ loan: targetLoan, repayments });
        const totalOut = Math.max(1, Math.round(pos.totalOutstandingKes || targetLoan.principalKes));
        const nextInst = Number(targetLoan.nextInstallmentKes) || 0;
        const hasInstallment = nextInst > 0 && nextInst < totalOut;
        const suggested = hasInstallment ? nextInst : totalOut;
        setPayLoanId(targetLoan.id || '');
        setPayLoanType(hasInstallment ? 'Partial Loan Repayment' : 'Full Loan Repayment');
        setPayAmount(String(Math.max(1, Math.round(suggested))));
        setPayNotes(`Loan repayment for ${formatKes(targetLoan.principalKes)} loan`);
      } else {
        setPayLoanId('');
        setPayLoanType('Partial Loan Repayment');
        setPayAmount('');
        setPayNotes('Loan repayment');
      }
    } else {
      setPayLoanId('');
      setPayAmount('');
      setPayNotes('');
    }
    setPayModalOpen(true);
  };

  const openExistingRequestModal = (req: PaymentRequestRecord) => {
    setPayErr('');
    setPayMsg('');
    setActiveRequestId(req.id || null);
    setMpesaCodeDraft(req.mpesaCode || '');
    setPayModalOpen(true);
  };

  const handleQuickWeeklyTrigger = async (e?: React.MouseEvent) => {
    if (!officialTreasurerPhone) {
      e?.preventDefault();
      openPaymentModal('contribution');
      return;
    }
    if (quickWeeklyPaymentMeta.awaitingRequest?.id) {
      e?.preventDefault();
      openExistingRequestModal(quickWeeklyPaymentMeta.awaitingRequest);
      setPayMsg(
        `Request ${quickWeeklyPaymentMeta.awaitingRequest.id} is already awaiting Treasurer verification.`
      );
      return;
    }

    const reqId = quickWeeklyPaymentMeta.reqId;
    const num = quickWeeklyPaymentMeta.weeklyAmt;
    const startedAtMs = Date.now();
    const createdIso = quickWeeklyCreatedIso || new Date(startedAtMs).toISOString();
    setWasBackgroundedDuringPay(false);
    saveActivePaymentSession({
      memberUid: currentUser.uid,
      requestId: reqId,
      startedAtMs,
      createdAtIso: createdIso,
      activeSubTab,
      wasBackgrounded: false,
    });
    // Keep the clicked <a href="allymember://..."> mounted and unobstructed until
    // Android Chrome / PWA finishes dispatching the custom-scheme Intent.
    markExternalAppLaunchWindow(600_000);
    window.setTimeout(() => {
      setLocalPayStartByReqId((prev) => ({
        ...prev,
        [reqId]: prev[reqId] || startedAtMs,
      }));
      setPayNowMs(startedAtMs);
      setPayCategory('contribution');
      setPayAmount(String(num));
      setPayNotes(
        `Weekly contribution (${groupConfig.growthPercentage}% growth / ${groupConfig.savingsPercentage}% savings)`
      );
      setPayConfirmed(true);
      setPayErr('');
      setActiveRequestId(reqId);
      setMpesaCodeDraft('');
      setPayModalOpen(true);
      setPayBusy(true);
    }, 250);

    try {
      const { requestId, reusedExisting } = await createPaymentRequest({
        actor: currentUser,
        category: 'contribution',
        standardCategory: 'Weekly Contribution',
        amountKes: num,
        lockedPolicyAmountKes: num,
        configuredTreasurerPhone:
          paymentConfig?.treasurerPhoneNumber || officialContacts?.treasurerPhone,
        notes: `Weekly contribution (${groupConfig.growthPercentage}% growth / ${groupConfig.savingsPercentage}% savings)`,
        relatedEntityType: '',
        relatedEntityId: '',
        treasurerName: officialTreasurerName,
        treasurerPhone: officialTreasurerPhone,
        selectedSimSlot: 0,
        paymentProvider: activePaymentProvider.id,
        requestCreatedAtIso: createdIso,
        existingRequests: myPaymentRequests,
        customRequestId: reqId,
      });
      setActiveRequestId(requestId);
      saveActivePaymentSession({
        memberUid: currentUser.uid,
        requestId,
        startedAtMs,
        createdAtIso: createdIso,
        activeSubTab,
        wasBackgrounded: false,
      });
      setQuickWeeklyReqId(generatePaymentRequestId());
      setQuickWeeklyCreatedIso(new Date().toISOString());
      setPayMsg(
        reusedExisting
          ? `${PAYMENT_PREPARING_MESSAGE} Request ${requestId} is live for AllyMember (*334# · ${formatKes(num)} to ${officialTreasurerPhone}).`
          : `${PAYMENT_PREPARING_MESSAGE} AllyMember *334# triggered for ${formatKes(num)} to ${officialTreasurerPhone}. Complete the Safaricom M-Pesa PIN prompt when it appears.`
      );
    } catch (err) {
      setPayErr(err instanceof Error ? err.message : 'Unable to initiate payment request.');
    } finally {
      window.setTimeout(() => setPayBusy(false), 260);
    }
  };

  const persistModalPaymentRequest = async (opts?: { skipBrowserLaunch?: boolean }) => {
    setPayErr('');
    setPayMsg('');
    const num = modalPayMeta.num;
    if (!modalPayMeta.validAmount) {
      setPayErr('Enter a valid amount in KES greater than 0.');
      return;
    }
    if (!officialTreasurerPhone) {
      setPayErr(
        'Official Treasurer phone number is not yet configured in Official Contacts. Ask the Chairperson or Admin to set it before initiating a payment.'
      );
      return;
    }
    if (!payConfirmed) {
      setPayErr('Confirm the recipient, category, and amount before creating a payment request.');
      return;
    }
    if (modalPayMeta.awaitingRequest?.id) {
      setPayErr(
        `You already have an active ${payCategory.replace(/_/g, ' ')} request for ${formatKes(num)} awaiting Treasurer verification (Ref: ${modalPayMeta.awaitingRequest.mpesaCode || modalPayMeta.awaitingRequest.id}). Cancel it or wait for verification before creating a duplicate.`
      );
      return;
    }

    const trimmedNotes = payNotes.trim();
    const targetPrefix =
      payCategory === 'other'
        ? payOtherFund === 'individual_savings'
          ? '[Target: Individual Savings]'
          : '[Target: Group Growth Fund]'
        : '';
    const combinedNotes = targetPrefix
      ? trimmedNotes
        ? `${targetPrefix} ${trimmedNotes}`
        : targetPrefix
      : trimmedNotes;

    const preRequestId = modalPayMeta.reqId;
    const startedAtMs = Date.now();
    const createdIso = modalDraftCreatedIso || new Date(startedAtMs).toISOString();
    const allyUri =
      modalPayMeta.directUri ||
      buildAllyMemberPayUri({
        requestId: preRequestId,
        category: payCategory,
        targetFund: modalPayMeta.resolvedTargetFund,
        amountKes: num,
        simSlot: paySimSlot,
        treasurerPhone: officialTreasurerPhone,
        treasurerName: officialTreasurerName,
        memberUid: currentUser.uid,
        memberCode: currentUser.memberCode,
        memberName: currentUser.displayName,
        mode: 'background',
        createdAtIso: createdIso,
        provider: activePaymentProvider.id,
      });

    setWasBackgroundedDuringPay(false);
    saveActivePaymentSession({
      memberUid: currentUser.uid,
      requestId: preRequestId,
      startedAtMs,
      createdAtIso: createdIso,
      activeSubTab,
      wasBackgrounded: false,
    });
    markExternalAppLaunchWindow(600_000);
    if (!opts?.skipBrowserLaunch) {
      launchAllyMemberApp(allyUri);
    }

    const applyPendingModalState = () => {
      setLocalPayStartByReqId((prev) => ({
        ...prev,
        [preRequestId]: prev[preRequestId] || startedAtMs,
      }));
      setPayNowMs(startedAtMs);
      setActiveRequestId(preRequestId);
      setPayBusy(true);
    };

    // Defer unmounting the clicked <a href="allymember://..."> when Android Chrome
    // is dispatching the native custom-scheme Intent from the anchor tap.
    if (opts?.skipBrowserLaunch) {
      window.setTimeout(applyPendingModalState, 250);
    } else {
      applyPendingModalState();
    }

    try {
      const { requestId, reusedExisting } = await createPaymentRequest({
        actor: currentUser,
        category: payCategory,
        standardCategory: selectedStandardCategory,
        amountKes: num,
        lockedPolicyAmountKes:
          selectedStandardCategory === 'Inattendance Penalty Fee'
            ? FIXED_INATTENDANCE_PENALTY_KES
            : selectedStandardCategory === 'Late Penalty Fee'
              ? FIXED_LATE_PENALTY_KES
              : undefined,
        outstandingLoanBalanceKes: activeLoanOutstandingKes,
        configuredTreasurerPhone:
          paymentConfig?.treasurerPhoneNumber || officialContacts?.treasurerPhone,
        notes: combinedNotes,
        relatedEntityType: modalPayMeta.relType,
        relatedEntityId: modalPayMeta.relId,
        treasurerName: officialTreasurerName,
        treasurerPhone: officialTreasurerPhone,
        selectedSimSlot: paySimSlot,
        paymentProvider: activePaymentProvider.id,
        requestCreatedAtIso: createdIso,
        existingRequests: myPaymentRequests,
        customRequestId: preRequestId,
      });
      setActiveRequestId(requestId);
      saveActivePaymentSession({
        memberUid: currentUser.uid,
        requestId,
        startedAtMs,
        createdAtIso: createdIso,
        activeSubTab,
        wasBackgrounded: false,
      });
      setModalDraftReqId(generatePaymentRequestId());
      setModalDraftCreatedIso(new Date().toISOString());
      setMpesaCodeDraft('');
      const simText = paySimSlot === 1 ? 'SIM 1' : paySimSlot === 2 ? 'SIM 2' : 'your phone SIM prompt';
      setPayMsg(
        reusedExisting
          ? `${PAYMENT_PREPARING_MESSAGE} Request ${requestId} is live for AllyMember (${simText} · *334# · ${formatKes(num)} to ${officialTreasurerPhone}).`
          : `${PAYMENT_PREPARING_MESSAGE} Synced for AllyMember (${simText} · *334# · ${formatKes(num)} to ${officialTreasurerPhone}).`
      );
    } catch (err) {
      setPayErr(err instanceof Error ? err.message : 'Unable to initiate payment request.');
    } finally {
      window.setTimeout(() => setPayBusy(false), opts?.skipBrowserLaunch ? 260 : 0);
    }
  };

  const handleCreatePaymentRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    await persistModalPaymentRequest({ skipBrowserLaunch: false });
  };

  const handleSubmitMpesaCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetReqId =
      activePaymentRequest?.id ||
      activeStandardRequest?.requestId ||
      activeStandardRequest?.id;
    if (!targetReqId) return;
    setPayErr('');
    setPayMsg('');
    setPayBusy(true);
    try {
      if (activePaymentRequest?.id) {
        await submitPaymentMpesaCode({
          requestId: activePaymentRequest.id,
          mpesaCode: mpesaCodeDraft,
        });
      } else {
        await submitStandardPaymentMpesaCode({
          requestId: targetReqId,
          mpesaCode: mpesaCodeDraft,
        });
      }
      setPayMsg(
        'M-Pesa confirmation code submitted! Your payment is now waiting for Treasurer M-Pesa SMS verification.'
      );
    } catch (err) {
      setPayErr(err instanceof Error ? err.message : 'Unable to submit confirmation code.');
    } finally {
      setPayBusy(false);
    }
  };

  const handleCancelRequest = async (requestId: string) => {
    setPayErr('');
    setPayMsg('');
    setPayBusy(true);
    try {
      if (activePaymentRequest?.id === requestId || myPaymentRequests.some((r) => r.id === requestId)) {
        await cancelPaymentRequest(requestId);
      } else {
        await cancelStandardPaymentRequest(requestId);
      }
      clearActivePaymentSession();
      setPayMsg('Payment request cancelled. Nothing was posted to your ledger.');
    } catch (err) {
      setPayErr(err instanceof Error ? err.message : 'Unable to cancel payment request.');
    } finally {
      setPayBusy(false);
    }
  };

  const handleCopyText = async (value: string, field: 'phone' | 'amount') => {
    if (!value || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // Clipboard blocked in some webviews
    }
  };

  const filteredMinutes = useMemo(() => {
    const q = minuteQuery.trim().toLowerCase();
    if (!q) return approvedMinutes;
    return approvedMinutes.filter(
      (m) =>
        m.meetingTitle.toLowerCase().includes(q) ||
        m.meetingNumber.toLowerCase().includes(q) ||
        m.meetingDate.includes(q) ||
        m.resolutions.toLowerCase().includes(q)
    );
  }, [approvedMinutes, minuteQuery]);

  const upcomingMeeting = useMemo(
    () => meetings.find((m) => m.status === 'scheduled') || meetings[0],
    [meetings]
  );

  const activeMeetLink = useMemo(
    () =>
      normalizeGoogleMeetUrl(upcomingMeeting?.meetLink) ||
      normalizeGoogleMeetUrl(
        meetings.find((m) => m.status === 'scheduled' && normalizeGoogleMeetUrl(m.meetLink))
          ?.meetLink
      ) ||
      normalizeGoogleMeetUrl(groupConfig.mondayMeetLink),
    [upcomingMeeting?.meetLink, meetings, groupConfig.mondayMeetLink]
  );

  const myUpcomingRsvp = useMemo(() => {
    if (!upcomingMeeting?.id) return null;
    return (
      meetingResponses.find(
        (r) => r.meetingId === upcomingMeeting.id && r.memberUid === currentUser.uid
      ) || null
    );
  }, [meetingResponses, upcomingMeeting, currentUser.uid]);

  const handleMeetingRsvp = async (status: MeetingRsvpStatus) => {
    if (!upcomingMeeting?.id) return;
    setRsvpErr('');
    setRsvpMsg('');
    const reason = rsvpApologyText.trim();
    if (status === 'apology' && reason.length < 3) {
      setRsvpErr('Please write a brief apology reason for the Chairperson and Secretary.');
      return;
    }
    setRsvpBusy(true);
    try {
      await submitMeetingResponse({
        meeting: upcomingMeeting,
        member: currentUser,
        responseStatus: status,
        apologyReason: status === 'apology' ? reason : '',
        source: 'website',
      });
      // Sync to attendance register so Chairperson sees Present or Absent with Apology immediately
      if (upcomingMeeting.date) {
        await submitSelfAttendanceCheckIn({
          member: currentUser,
          weekDate: upcomingMeeting.date,
          status: status === 'apology' ? 'absent_apology' : 'present',
          proposedPenaltyKes: 0,
          notes:
            status === 'apology'
              ? reason
              : `Registered as Present for ${upcomingMeeting.meetingNumber} (${upcomingMeeting.date}) — awaiting Chairperson confirmation.`,
        });
      }
      if (status === 'attending') {
        setRsvpApologyOpen(false);
        setRsvpMsg('Registered as Present and synced to Chairperson & Secretary dashboards.');
      } else {
        setRsvpApologyOpen(false);
        setRsvpMsg('Absent with Apology recorded and sent to Chairperson for review.');
      }
    } catch (err) {
      setRsvpErr(err instanceof Error ? err.message : 'Unable to save meeting response.');
    } finally {
      setRsvpBusy(false);
    }
  };

  const myAttendanceHistory = useMemo(
    () =>
      attendanceRecords
        .filter((a) => a.memberUid === currentUser.uid)
        .sort((a, b) => b.weekDate.localeCompare(a.weekDate)),
    [attendanceRecords, currentUser.uid]
  );

  const isMeetingCheckInDayToday =
    clockState.isMonday &&
    clockState.isoDate >= '2027-01-04' &&
    isScheduledMeetingMonday(clockState.mondayIso, meetings);

  const nextMeetingMondayIso = useMemo(
    () => getNextFortnightlyMeetingDateIso(clockState.isoDate),
    [clockState.isoDate]
  );

  const activeAttendanceDate = isMeetingCheckInDayToday
    ? clockState.isoDate
    : upcomingMeeting?.status === 'scheduled' && upcomingMeeting.date >= '2027-01-04'
      ? upcomingMeeting.date
      : nextMeetingMondayIso;

  const thisWeekCheckIn = useMemo(
    () =>
      myAttendanceHistory.find((a) => a.weekDate === activeAttendanceDate) ||
      myAttendanceHistory.find((a) => a.weekDate === clockState.mondayIso) ||
      null,
    [myAttendanceHistory, activeAttendanceDate, clockState.mondayIso]
  );

  const expectedCheckInOutcome = useMemo(() => {
    if (!clockState.isCheckInOpen) {
      return { status: 'present' as const, penaltyKes: 0 };
    }
    return getExpectedPenaltyForPhase(
      clockState.phase,
      groupConfig.latePenaltyKes,
      groupConfig.absencePenaltyKes
    );
  }, [
    clockState.isCheckInOpen,
    clockState.phase,
    groupConfig.latePenaltyKes,
    groupConfig.absencePenaltyKes,
  ]);

  const handleSelfCheckIn = async (mode: 'checkin' | 'apology' = 'checkin') => {
    setCheckInErr('');
    setCheckInMsg('');
    const reason = checkInApologyText.trim();
    if (mode === 'apology' && reason.length < 3) {
      setCheckInErr('Please enter a brief reason for your apology (at least 3 characters).');
      return;
    }
    setCheckInBusy(true);
    try {
      const targetStatus = mode === 'apology' ? 'absent_apology' : expectedCheckInOutcome.status;
      const targetPenalty = mode === 'apology' ? 0 : expectedCheckInOutcome.penaltyKes;
      await submitSelfAttendanceCheckIn({
        member: currentUser,
        weekDate: activeAttendanceDate,
        status: targetStatus,
        proposedPenaltyKes: targetPenalty,
        notes: mode === 'apology' ? reason : undefined,
      });
      if (upcomingMeeting?.id && upcomingMeeting.status === 'scheduled') {
        await submitMeetingResponse({
          meeting: upcomingMeeting,
          member: currentUser,
          responseStatus: mode === 'apology' ? 'apology' : 'attending',
          apologyReason: mode === 'apology' ? reason : '',
          source: 'website',
        });
      }
      if (mode === 'apology') {
        setCheckInApologyOpen(false);
        setCheckInApologyText('');
        setCheckInMsg(
          'Absent with Apology recorded and sent to the Chairperson dashboard for review.'
        );
      } else {
        setCheckInMsg(
          expectedCheckInOutcome.status === 'present'
            ? 'Registered as Present — awaiting Chairperson verification in the meeting.'
            : `Check-in flagged (${expectedCheckInOutcome.status.replace('_', ' ')}, proposed ${formatKes(
                expectedCheckInOutcome.penaltyKes
              )}) — sent to Chairperson for penalty confirmation.`
        );
      }
    } catch (err) {
      setCheckInErr(
        err instanceof Error ? err.message : 'Unable to record attendance right now.'
      );
    } finally {
      setCheckInBusy(false);
    }
  };

  const handleDownloadIcs = () => {
    const origin =
      typeof window !== 'undefined'
        ? window.location.origin
        : 'https://success-allies-2026-za.web.app';
    const ics = buildMondayReminderIcs(origin);
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'success-allies-monday-reminder.ics';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleLoanSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoanMsg('');
    setLoanErr('');
    const preRating = computeSavaSixMonthSmsLoanRating({
      baseAssessment: loanAssessment,
      smsAssessment: privateAssessment,
      groupConfig,
      asOfDateIso: clockState.isoDate,
    });
    if (!eligibility.isLoanProgrammeActive || !eligibility.eligible) {
      void queueLoanQualificationSms({
        member: currentUser,
        eligibleNow: false,
        creditScoreOutOf100: preRating.combinedRatingOutOf100,
        creditScoreCategory: preRating.creditScoreCategory,
        currentAvailableLimitKes: 0,
        futureEstimatedLimitKes: preRating.futureEstimatedLoanEligibilityKes,
        activationDateIso: eligibility.loanActivationDateIso,
        reason: `Loan programme activates on ${eligibility.loanActivationDateIso} (26 October 2027 EAT).`,
      });
      setLoanErr(
        `${WAITING_PERIOD_POLICY_MESSAGE} Allies Dispatch has queued an automatic loan qualification status SMS to your phone.`
      );
      return;
    }
    const num = Number(loanAmount);
    const installmentNum = Number(proposedInstallmentKes);
    const capacityNum = Number(monthlyCapacityKes) || 0;
    if (!Number.isFinite(num) || num <= 0) {
      setLoanErr('Enter a valid loan amount in KES.');
      return;
    }
    if (!Number.isFinite(installmentNum) || installmentNum <= 0) {
      setLoanErr('Enter your proposed repayment instalment amount in KES.');
      return;
    }
    if (loanPurpose.trim().length < 3) {
      setLoanErr('Please enter the purpose of the loan request.');
      return;
    }
    const existingOpen = myLoans.find(
      (l) =>
        l.status === 'pending_treasurer_review' ||
        l.status === 'pending_chairperson_review' ||
        l.status === 'pending_review' ||
        l.status === 'clarification_requested' ||
        l.status === 'approved' ||
        l.status === 'disbursed' ||
        l.status === 'overdue'
    );

    setLoanBusy(true);
    try {
      await applyForLoan({
        member: currentUser,
        principalKes: num,
        interestRatePercent: groupConfig.loanInterestRatePercent || 3,
        purpose: loanPurpose.trim(),
        eligibilityNote: eligibility.note,
        groupConfig,
        repaymentSourceCategory: incomeSource,
        declaredMonthlyCapacityKes: capacityNum,
        repaymentFrequency,
        proposedInstallmentKes: installmentNum,
        proposedDurationMonths: Math.max(1, Math.ceil(loanSimulation.estimatedDurationMonths || 3)),
        calculationMethod: loanSimulation.calculationMethod,
        affordabilityFlag: loanSimulation.affordabilityFlag,
        savaRatingScore: preRating.combinedRatingOutOf100,
        savaRatingSummary: preRating.reasoningSummary,
        recommendedCeilingKes: preRating.currentAvailableLoanLimitKes,
        directory,
        existingOpenLoanId: existingOpen?.id,
      });
      await queueLoanQualificationSms({
        member: currentUser,
        eligibleNow: true,
        creditScoreOutOf100: preRating.combinedRatingOutOf100,
        creditScoreCategory: preRating.creditScoreCategory,
        currentAvailableLimitKes: preRating.currentAvailableLoanLimitKes,
        futureEstimatedLimitKes: preRating.futureEstimatedLoanEligibilityKes,
        activationDateIso: eligibility.loanActivationDateIso,
        reason: `Application of ${formatKes(num)} received for Stage 1 Treasurer assessment.`,
      });
      setLoanAmount('');
      setLoanPurpose('');
      setProposedInstallmentKes('');
      setLoanMsg(
        'Loan application submitted and Allies Dispatch status SMS queued! Stage 1: Routed to Treasurer for financial review, followed by Chairperson final decision.'
      );
    } catch (err) {
      setLoanErr(err instanceof Error ? err.message : 'Unable to submit loan application.');
    } finally {
      setLoanBusy(false);
    }
  };

  const handleOpenClarification = (loan: LoanRecord) => {
    setClarifyLoanId(loan.id || null);
    setClarifyPurpose(loan.purpose || '');
    setClarifyInstallment(String(loan.proposedInstallmentKes || ''));
    setClarifyCapacity(String(loan.declaredMonthlyCapacityKes || ''));
    setClarifyFrequency((loan.repaymentFrequency as RepaymentFrequency) || 'monthly');
    setClarifySource((loan.repaymentSourceCategory as RepaymentIncomeSource) || 'HELB upkeep');
    setLoanErr('');
    setLoanMsg('');
  };

  const handleSubmitClarification = async (loan: LoanRecord) => {
    const inst = Number(clarifyInstallment);
    const cap = Number(clarifyCapacity) || 0;
    if (!Number.isFinite(inst) || inst <= 0 || clarifyPurpose.trim().length < 3) {
      setLoanErr('Provide updated purpose and a valid proposed instalment in KES.');
      return;
    }
    const sim = simulateReducingBalanceSchedule({
      principalKes: loan.principalKes,
      monthlyRatePercent: loan.interestRatePercent || groupConfig.loanInterestRatePercent || 3,
      installmentKes: inst,
      frequency: clarifyFrequency,
      declaredMonthlyCapacityKes: cap,
    });
    setClarifyBusy(true);
    setLoanErr('');
    try {
      await resubmitClarifiedLoan({
        loan,
        member: currentUser,
        purpose: clarifyPurpose.trim(),
        repaymentSourceCategory: clarifySource,
        declaredMonthlyCapacityKes: cap,
        repaymentFrequency: clarifyFrequency,
        proposedInstallmentKes: inst,
        proposedDurationMonths: Math.max(1, Math.ceil(sim.estimatedDurationMonths || 3)),
        affordabilityFlag: sim.affordabilityFlag,
        directory,
      });
      setClarifyLoanId(null);
      setLoanMsg('Clarification submitted! Loan returned to Stage 1 Treasurer review.');
    } catch (err) {
      setLoanErr(err instanceof Error ? err.message : 'Unable to resubmit loan clarification.');
    } finally {
      setClarifyBusy(false);
    }
  };

  const handleDownloadOwnStatement = () => {
    const posted = myTransactions.filter((t) => t.status === 'posted');
    const credits = posted
      .filter((t) => t.direction === 'credit')
      .reduce((acc, t) => acc + t.amountKes, 0);
    const debits = posted
      .filter((t) => t.direction === 'debit')
      .reduce((acc, t) => acc + t.amountKes, 0);

    exportStatementPdf({
      title: `MEMBER FINANCIAL STATEMENT — ${currentUser.displayName.toUpperCase()}`,
      dateRangeLabel: `Up to ${new Date().toISOString().slice(0, 10)}`,
      openingBalanceKes: 0,
      creditsKes: credits,
      debitsKes: debits,
      closingBalanceKes: summary.individualSavingsBalanceKes,
      outstandingLoansKes: summary.outstandingLoanKes,
      transactions: posted,
    });
  };

  return (
    <div className="space-y-6">
      {/* Personal Member Executive Header */}
      <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
            Personal Member Portal · {currentUser.memberCode} · Joined {currentUser.joinedDate || 'Pending'}
          </div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-[#14231B] dark:text-[#EAF2EC]">
            Welcome, {currentUser.displayName}
          </h1>
          <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] max-w-2xl">
            Your private savings ledger ({groupConfig.savingsPercentage}% of weekly{' '}
            {formatKes(groupConfig.weeklyContributionKes)}), numbered digital receipts, loan
            eligibility, and Chairperson-approved group minutes.
          </p>
        </div>
        <button
          type="button"
          onClick={handleDownloadOwnStatement}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg bg-[#0E6B38] text-white text-xs font-semibold hover:bg-[#0B572D] whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-4 h-4" />
          Export My Statement PDF
        </button>
      </div>

      {/* Segmented Navigation */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg w-fit max-w-full overflow-x-auto">
        {(
          [
            ['overview', 'My Overview'],
            ['statement', 'Statement & Contributions'],
            ['receipts', `Digital Receipts (${myReceipts.length})`],
            ['loans', 'Loans & Eligibility'],
            ['minutes', `Approved Minutes (${approvedMinutes.length})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => onChangeSubTab(key)}
            className={`px-3.5 py-2 min-h-[44px] rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              activeSubTab === key
                ? 'bg-white dark:bg-[#1E3125] text-[#14231B] dark:text-[#EAF2EC] shadow-xs'
                : 'text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#14231B] dark:hover:text-[#EAF2EC]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {activeSubTab === 'overview' && (
        <div className="space-y-6">
          <MemberFinancialStatusPanel
            currentUser={currentUser}
            memberPhone={memberPhone}
            contributions={contributions}
            transactions={transactions}
            loans={loans}
            repayments={repayments}
            attendance={attendanceRecords}
            reversalRequests={reversalRequests}
            disbursementItems={disbursementItems}
          />
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              <MemberAvatar
                src={currentUser.profilePictureUrl}
                name={currentUser.displayName}
                size="lg"
              />
              <div className="min-w-0">
                <div className="font-display text-base sm:text-lg font-bold text-[#14231B] dark:text-[#EAF2EC] truncate">
                  Welcome back, {currentUser.displayName}
                </div>
                <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] flex flex-wrap items-center gap-2 mt-0.5">
                  <span className="font-mono-num font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                    {currentUser.memberCode}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="capitalize">{currentUser.role.replace(/_/g, ' ')}</span>
                  {currentUser.joinedDate && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Joined {currentUser.joinedDate}</span>
                    </>
                  )}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenProfile}
              className="px-3 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] hover:bg-[#F3F6F3] dark:hover:bg-[#223528] text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0] cursor-pointer shrink-0"
            >
              {currentUser.profilePictureUrl ? 'Update Photo & Profile' : 'Add Profile Photo'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5">
              <div className="flex items-center justify-between text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                <span>My Individual Savings ({groupConfig.savingsPercentage}%)</span>
                <Wallet className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
              </div>
              <div className="font-mono-num text-2xl font-bold text-[#0E6B38] dark:text-[#6EE7A0] mt-2">
                {formatKes(summary.individualSavingsBalanceKes)}
              </div>
              <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-1">
                Derived from {summary.postedContributionCount} posted contributions
              </div>
            </div>

            <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5">
              <div className="flex items-center justify-between text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                <span>Total Contributed</span>
                <Landmark className="w-4 h-4 text-[#A56D0A] dark:text-[#FBBF24]" />
              </div>
              <div className="font-mono-num text-2xl font-bold text-[#14231B] dark:text-[#EAF2EC] mt-2">
                {formatKes(summary.totalContributedKes)}
              </div>
              <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-1">
                Includes {formatKes(summary.growthAllocatedFromMemberKes)} to Group Growth ({groupConfig.growthPercentage}%)
              </div>
            </div>

            <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5">
              <div className="flex items-center justify-between text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                <span>Outstanding Loan Balance</span>
                <FileText className="w-4 h-4 text-[#4B5E52] dark:text-[#9DB0A2]" />
              </div>
              <div className="font-mono-num text-2xl font-bold text-[#14231B] dark:text-[#EAF2EC] mt-2">
                {formatKes(summary.outstandingLoanKes)}
              </div>
              <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-1">
                {eligibility.eligible ? 'Loan window open' : `Eligible after ${groupConfig.loanEligibilityMonths} months`}
              </div>
            </div>

            <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5">
              <div className="flex items-center justify-between text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                <span>Receipts & Fines Owed</span>
                <Receipt className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
              </div>
              <div className="font-mono-num text-2xl font-bold text-[#14231B] dark:text-[#EAF2EC] mt-2">
                {myReceipts.length}{' '}
                <span className="text-xs font-normal text-[#4B5E52] dark:text-[#9DB0A2]">receipts</span>
              </div>
              <div
                className={`text-xs mt-1 ${
                  netFinesOwedKes > 0
                    ? 'text-red-700 dark:text-red-400 font-semibold'
                    : 'text-[#4B5E52] dark:text-[#9DB0A2]'
                }`}
              >
                {netFinesOwedKes > 0
                  ? `${summary.unpaidPenaltiesCount} unpaid penalty fee(s) · Owed: ${formatKes(netFinesOwedKes)}`
                  : '0 unpaid penalties · Fines cleared'}
              </div>
            </div>
          </div>

          {/* Individual Contribution Compliance & Weekly Targets Summary Card */}
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                  Contribution Compliance &amp; Weekly Targets
                </h2>
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                  <span>
                    {contributionCompliance.weekNumber > 0
                      ? `Week ${contributionCompliance.weekNumber}`
                      : 'Pre-Launch'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-num">
                    Weekly target {formatKes(contributionCompliance.weeklyTargetKes)}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {contributionCompliance.weekNumber > 0
                      ? `Cycle since ${groupConfig.groupStartDate}`
                      : `Starts ${groupConfig.groupStartDate}`}
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <span
                  className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                    contributionCompliance.standing === 'behind'
                      ? 'text-red-700 dark:text-red-400'
                      : contributionCompliance.standing === 'due_this_week'
                        ? 'text-[#A56D0A] dark:text-[#FBBF24]'
                        : 'text-[#0E6B38] dark:text-[#6EE7A0]'
                  }`}
                >
                  {contributionCompliance.standing === 'behind' ||
                  contributionCompliance.standing === 'due_this_week' ? (
                    <Clock className="w-4 h-4 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  )}
                  <span>{contributionCompliance.standingLabel}</span>
                </span>
                {quickWeeklyPaymentMeta.directUri ? (
                  <a
                    href={quickWeeklyPaymentMeta.directUri}
                    onClick={(e) => {
                      void handleQuickWeeklyTrigger(e);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Wallet className="w-3.5 h-3.5 shrink-0" />
                    {contributionCompliance.paidThisWeek
                      ? 'Top Up Contribution'
                      : 'Pay Weekly Target'}
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => openPaymentModal('contribution')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Wallet className="w-3.5 h-3.5 shrink-0" />
                    {contributionCompliance.paidThisWeek
                      ? 'Top Up Contribution'
                      : 'Pay Weekly Target'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openPaymentModal('contribution')}
                  className="inline-flex items-center gap-1 px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] text-[#14231B] dark:text-[#EAF2EC] text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Custom Amount
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pt-3 border-t border-[#DCE5DC] dark:border-[#2A3D30]">
              <div>
                <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                  Cumulative Compliance
                </div>
                <div className="font-mono-num text-xl font-bold text-[#14231B] dark:text-[#EAF2EC] mt-0.5">
                  {contributionCompliance.compliancePercent}%
                </div>
                <div className="text-[11px] font-mono-num text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                  {formatKes(contributionCompliance.totalPostedKes)} /{' '}
                  {formatKes(contributionCompliance.expectedToDateKes)}
                </div>
              </div>

              <div>
                <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                  Weeks Covered
                </div>
                <div className="font-mono-num text-xl font-bold text-[#14231B] dark:text-[#EAF2EC] mt-0.5">
                  {contributionCompliance.weeksFullyCovered}{' '}
                  <span className="text-xs font-normal text-[#4B5E52] dark:text-[#9DB0A2]">
                    / {contributionCompliance.weekNumber} wks
                  </span>
                </div>
                <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                  {contributionCompliance.postedCount} verified deposit
                  {contributionCompliance.postedCount === 1 ? '' : 's'}
                </div>
              </div>

              <div>
                <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                  {contributionCompliance.weekNumber > 0
                    ? `Week ${contributionCompliance.weekNumber} Target`
                    : 'Pre-Launch Cycle'}
                </div>
                <div
                  className={`font-mono-num text-xl font-bold mt-0.5 ${
                    contributionCompliance.paidThisWeek || contributionCompliance.weekNumber <= 0
                      ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                      : 'text-[#A56D0A] dark:text-[#FBBF24]'
                  }`}
                >
                  {formatKes(contributionCompliance.paidThisWeekKes)}
                </div>
                <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                  {contributionCompliance.weekNumber <= 0
                    ? `Official start ${contributionCompliance.weekStartIso}`
                    : contributionCompliance.paidThisWeek
                      ? `Target ${formatKes(contributionCompliance.weeklyTargetKes)} met`
                      : `${formatKes(contributionCompliance.thisWeekRemainingKes)} remaining this week`}
                </div>
              </div>

              <div>
                <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                  Target Variance
                </div>
                <div
                  className={`font-mono-num text-xl font-bold mt-0.5 ${
                    contributionCompliance.behindKes > 0
                      ? 'text-red-700 dark:text-red-400'
                      : 'text-[#0E6B38] dark:text-[#6EE7A0]'
                  }`}
                >
                  {contributionCompliance.behindKes > 0
                    ? `-${formatKes(contributionCompliance.behindKes)}`
                    : contributionCompliance.aheadKes > 0
                      ? `+${formatKes(contributionCompliance.aheadKes)}`
                      : 'KSh 0'}
                </div>
                <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                  {contributionCompliance.lastPaidDate
                    ? `Last posted ${contributionCompliance.lastPaidDate}`
                    : 'No verified contributions yet'}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#4B5E52] dark:text-[#9DB0A2]">
                    Overall Cycle Compliance
                  </span>
                  <span className="font-mono-num font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                    {contributionCompliance.compliancePercent}%
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-[#F3F6F3] dark:bg-[#132018] overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      contributionCompliance.compliancePercent >= 100
                        ? 'bg-[#0E6B38] dark:bg-[#6EE7A0]'
                        : contributionCompliance.compliancePercent >= 60
                          ? 'bg-[#A56D0A] dark:bg-[#FBBF24]'
                          : 'bg-red-600 dark:bg-red-500'
                    }`}
                    style={{ width: `${contributionCompliance.compliancePercent}%` }}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#4B5E52] dark:text-[#9DB0A2]">
                    This Week&apos;s Target ({formatKes(contributionCompliance.weeklyTargetKes)})
                  </span>
                  <span className="font-mono-num font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                    {contributionCompliance.thisWeekProgressPercent}%
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-[#F3F6F3] dark:bg-[#132018] overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      contributionCompliance.paidThisWeek
                        ? 'bg-[#0E6B38] dark:bg-[#6EE7A0]'
                        : 'bg-[#A56D0A] dark:bg-[#FBBF24]'
                    }`}
                    style={{ width: `${contributionCompliance.thisWeekProgressPercent}%` }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Non-intrusive Live M-Pesa Payment Preparation Banner (payment_requests/{requestId}) */}
          {liveBannerStandardRequest && (() => {
            const reqId = liveBannerStandardRequest.requestId || liveBannerStandardRequest.id || '';
            const stdDisplay = resolveStandardPaymentRequestDisplay({
              status: liveBannerStandardRequest.status,
              preparationNote: liveBannerStandardRequest.preparationNote,
              statusReason: liveBannerStandardRequest.statusReason,
              mpesaCode: liveBannerStandardRequest.mpesaCode,
              createdAtMs: liveBannerStandardRequest.createdAt?.toMillis?.() ?? null,
              localStartedAtMs: reqId ? localPayStartByReqId[reqId] : undefined,
              nowMs: payNowMs,
            });
            const bannerClass =
              stdDisplay.tone === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/35 border-emerald-200 dark:border-emerald-800 text-[#0E6B38] dark:text-[#6EE7A0]'
                : stdDisplay.tone === 'error'
                  ? 'bg-red-50 dark:bg-red-950/35 border-red-200 dark:border-red-800 text-red-900 dark:text-red-200'
                  : stdDisplay.tone === 'warning'
                    ? 'bg-amber-50 dark:bg-amber-950/35 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                    : 'bg-sky-50 dark:bg-sky-950/35 border-sky-200 dark:border-sky-800 text-sky-900 dark:text-sky-200';
            const isTerminal =
              liveBannerStandardRequest.status === 'confirmed' ||
              liveBannerStandardRequest.status === 'cancelled' ||
              liveBannerStandardRequest.status === 'failed' ||
              liveBannerStandardRequest.status === 'timed_out' ||
              stdDisplay.stage === 'timed_out';
            return (
              <div
                role="status"
                aria-live="polite"
                className={`rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${bannerClass}`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                    <Smartphone className="w-4 h-4 shrink-0" />
                    <span>{stdDisplay.headline}</span>
                    <span className="font-mono-num text-[10px] px-2 py-0.5 rounded bg-white/80 dark:bg-[#121F17] border border-current/20">
                      {liveBannerStandardRequest.category} · {formatKes(liveBannerStandardRequest.amount)}
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/70 dark:bg-[#121F17] uppercase">
                      {liveBannerStandardRequest.source === 'allymember_ussd'
                        ? 'AllyMember USSD'
                        : 'Website'}
                    </span>
                  </div>
                  <p className="text-[11px] opacity-90">{stdDisplay.detail}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {reqId && (
                    <button
                      type="button"
                      onClick={() => {
                        setPayErr('');
                        setPayMsg('');
                        setActiveRequestId(reqId);
                        setMpesaCodeDraft(liveBannerStandardRequest.mpesaCode || '');
                        setPayModalOpen(true);
                      }}
                      className="px-3 py-1.5 min-h-[36px] rounded-lg bg-white dark:bg-[#121F17] border border-current/25 text-xs font-semibold cursor-pointer"
                    >
                      View Status / Code
                    </button>
                  )}
                  {isTerminal && reqId && (
                    <button
                      type="button"
                      onClick={() => setDismissedBannerReqId(reqId)}
                      aria-label="Dismiss payment status notice"
                      className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })()}

          {/* Member Payment Initiation Center */}
          <div
            id="pay-contribution-section"
            className={`portal-card p-5 space-y-4 scroll-mt-20 transition-all duration-300 ${
              paySectionHighlighted
                ? 'ring-2 ring-[#0E6B38] dark:ring-[#6EE7A0] shadow-md'
                : ''
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC] flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                  Make a Member Payment
                </h2>
                <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                  Initiate a payment request to {officialTreasurerName} ({officialTreasurerPhone}),
                  dial *334# via AllyMember, and route each button directly to its matching ledger fund.
                </p>
              </div>
              {!(currentUser.mpesaName || '').trim() && onOpenProfile && (
                <button
                  type="button"
                  onClick={onOpenProfile}
                  className="px-3 py-1.5 min-h-[34px] rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 text-[11px] font-semibold hover:bg-amber-100 dark:hover:bg-amber-950/50 shrink-0 cursor-pointer"
                >
                  Set Registered M-Pesa Name
                </button>
              )}
            </div>

            {untrustedPaymentQueryFlags.length > 0 && (
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200">
                Security lock active: Untrusted URL parameters ({untrustedPaymentQueryFlags.join(', ')}) were ignored. Payments only route to the verified group Treasurer ({officialTreasurerPhone}).
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {quickWeeklyPaymentMeta.directUri ? (
                <a
                  href={quickWeeklyPaymentMeta.directUri}
                  onClick={(e) => {
                    void handleQuickWeeklyTrigger(e);
                  }}
                  className="px-4 py-3 min-h-[54px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs text-left flex items-center justify-between gap-2 cursor-pointer"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-semibold">
                      Pay Weekly Contribution ({formatKes(groupConfig.weeklyContributionKes)})
                    </div>
                    <div className="text-[11px] text-emerald-100/90">
                      Routes {groupConfig.savingsPercentage}% Savings · {groupConfig.growthPercentage}% Group Growth
                    </div>
                  </div>
                  <Wallet className="w-4 h-4 shrink-0" />
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => openPaymentModal('contribution')}
                  className="px-4 py-3 min-h-[54px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs text-left flex items-center justify-between gap-2 cursor-pointer"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-semibold">
                      Pay Weekly Contribution ({formatKes(groupConfig.weeklyContributionKes)})
                    </div>
                    <div className="text-[11px] text-emerald-100/90">
                      Routes {groupConfig.savingsPercentage}% Savings · {groupConfig.growthPercentage}% Group Growth
                    </div>
                  </div>
                  <Wallet className="w-4 h-4 shrink-0" />
                </button>
              )}
              <button
                type="button"
                onClick={() => openPaymentModal('fine')}
                className="px-4 py-3 min-h-[54px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] text-[#14231B] dark:text-[#EAF2EC] text-xs text-left flex items-center justify-between gap-2 cursor-pointer"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="font-semibold">
                    Pay Fines
                    {netFinesOwedKes > 0
                      ? ` (${summary.unpaidPenaltiesCount} unpaid · ${formatKes(netFinesOwedKes)})`
                      : ''}
                  </div>
                  <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                    Auto-reduces unpaid penalty count · Treasurer Penalty Income
                  </div>
                </div>
                <Receipt className="w-4 h-4 text-[#A56D0A] dark:text-[#FBBF24] shrink-0" />
              </button>
              <button
                type="button"
                onClick={() => openPaymentModal('loan_repayment')}
                className="px-4 py-3 min-h-[54px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] text-[#14231B] dark:text-[#EAF2EC] text-xs text-left flex items-center justify-between gap-2 cursor-pointer"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="font-semibold">Pay Loan Repayment</div>
                  <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                    Reduces Loan Balance · Interest Income &amp; Principal
                  </div>
                </div>
                <Landmark className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0] shrink-0" />
              </button>
              <button
                type="button"
                onClick={() => openPaymentModal('other')}
                className="px-4 py-3 min-h-[54px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] text-[#14231B] dark:text-[#EAF2EC] text-xs text-left flex items-center justify-between gap-2 cursor-pointer"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="font-semibold">Other Payment</div>
                  <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                    Choose Individual Savings or Group Growth Fund
                  </div>
                </div>
                <CreditCard className="w-4 h-4 text-[#4B5E52] dark:text-[#9DB0A2] shrink-0" />
              </button>
            </div>

            {(allyMemberStatus.available || isAllyMemberApkConfigured()) && (
              <div className="pt-3 border-t border-[#DCE5DC] dark:border-[#2A3D30] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex items-center gap-2 text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                  <Smartphone className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0] shrink-0" />
                  <span>
                    Need the companion dialer for automatic <strong className="text-[#14231B] dark:text-[#EAF2EC]">*334#</strong> background payments? Download{' '}
                    <strong className="text-[#14231B] dark:text-[#EAF2EC]">
                      AllyMember {allyMemberStatus.latestVersionName || 'v1.3.4'}
                    </strong>{' '}
                    for Android.
                  </span>
                </div>
                <a
                  href={allyMemberStatus.apkUrl || ALLY_MEMBER_APK_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  download="AllyMember.apk"
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download AllyMember APK ({allyMemberStatus.latestVersionName || 'v1.3.4'})
                </a>
              </div>
            )}
          </div>

          {/* Monday Meeting Attendance & 7:00 PM EAT Alerts Card */}
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                  <Clock className="w-4 h-4 shrink-0" />
                  <span>Fortnightly Monday Meeting Check-In (From 4 Jan 2027)</span>
                  <span className="font-mono-num text-[#14231B] dark:text-[#EAF2EC]">
                    · {clockState.isoDate} · {clockState.timeFormatted}
                  </span>
                </div>
                <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                  {isMeetingCheckInDayToday
                    ? `Today is a Fortnightly Meeting Monday (${activeAttendanceDate}) — 9:10 PM EAT`
                    : `Next Fortnightly Meeting Monday: ${activeAttendanceDate} (9:10 PM EAT)`}
                </h2>
                <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                  {isMeetingCheckInDayToday
                    ? clockState.countdownLabel
                    : `Check-in reminders appear only on fortnightly Monday meeting days starting 4 January 2027 (every 14 days). Weekly KSh 200 contributions stay weekly.`}
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {activeMeetLink && (
                    <a
                      href={activeMeetLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold"
                    >
                      <Video className="w-3.5 h-3.5" />
                      Join Monday Google Meet (9:00 PM EAT)
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                  <a
                    href={OFFICIAL_WHATSAPP_GROUP_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#0E6B38] dark:text-[#6EE7A0] text-xs font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125]"
                  >
                    Official WhatsApp Group
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {thisWeekCheckIn ? (
                  (() => {
                    const isCleared = Boolean(
                      thisWeekCheckIn.finePaid ||
                      thisWeekCheckIn.paid ||
                      thisWeekCheckIn.fineStatus === 'paid'
                    );
                    const decision = getNormalizedChairDecision(thisWeekCheckIn);
                    const proposed =
                      thisWeekCheckIn.proposedPenaltyKes ?? thisWeekCheckIn.penaltyKes;
                    const badgeClass =
                      isCleared || decision === 'confirmed_present' || decision === 'waived'
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-[#0E6B38] dark:text-[#6EE7A0]'
                        : decision === 'penalty_accepted'
                          ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
                          : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-[#A56D0A] dark:text-[#FBBF24]';

                    const badgeText =
                      isCleared
                        ? 'Penalty Paid / Cleared (KSh 0)'
                        : decision === 'confirmed_present'
                          ? 'Present Confirmed by Chairperson (KSh 0)'
                          : decision === 'waived'
                            ? thisWeekCheckIn.status === 'absent_apology'
                              ? 'Apology Approved by Chairperson (KSh 0)'
                              : 'Penalty Waived by Chairperson (KSh 0)'
                            : decision === 'penalty_accepted'
                              ? `Penalty Confirmed by Chairperson (${formatKes(
                                  thisWeekCheckIn.penaltyKes
                                )})`
                              : thisWeekCheckIn.status === 'present'
                                ? 'Registered Present · Awaiting Chairperson Confirmation'
                                : thisWeekCheckIn.status === 'absent_apology'
                                  ? 'Absent with Apology · Pending Chairperson Review'
                                  : thisWeekCheckIn.status === 'late'
                                    ? `Late Check-In (${formatKes(proposed)}) · Awaiting Chairperson Confirmation`
                                    : `Missed 9:15 PM Cutoff (${formatKes(proposed)}) · Awaiting Chairperson Confirmation`;

                    return (
                      <div className="flex flex-wrap items-center gap-2">
                        <div
                          className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[44px] rounded-lg border text-xs font-semibold ${badgeClass}`}
                        >
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>{badgeText}</span>
                        </div>
                        {decision === 'pending' && thisWeekCheckIn.status === 'present' && (
                          <button
                            type="button"
                            disabled={checkInBusy}
                            onClick={() => setCheckInApologyOpen((v) => !v)}
                            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 min-h-[44px] rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 text-xs font-semibold cursor-pointer"
                          >
                            Switch to Absent with Apology
                          </button>
                        )}
                        {decision === 'pending' && thisWeekCheckIn.status === 'absent_apology' && (
                          <button
                            type="button"
                            disabled={checkInBusy}
                            onClick={() => void handleSelfCheckIn('checkin')}
                            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 min-h-[44px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer"
                          >
                            Switch to Register Present
                          </button>
                        )}
                        {(netFinesOwedKes > 0 ||
                          (decision === 'penalty_accepted' && thisWeekCheckIn.penaltyKes > 0 && !isCleared)) && (
                          <button
                            type="button"
                            onClick={() => openPaymentModal('fine')}
                            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-semibold cursor-pointer"
                          >
                            <CreditCard className="w-4 h-4 shrink-0" />
                            Pay Penalty ({formatKes(netFinesOwedKes > 0 ? netFinesOwedKes : thisWeekCheckIn.penaltyKes)})
                          </button>
                        )}
                      </div>
                    );
                  })()
                ) : isMeetingCheckInDayToday ? (
                  <>
                    <button
                      type="button"
                      disabled={checkInBusy}
                      onClick={() => void handleSelfCheckIn('checkin')}
                      className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg text-white text-xs font-semibold cursor-pointer disabled:opacity-60 ${
                        expectedCheckInOutcome.status === 'present'
                          ? 'bg-[#0E6B38] hover:bg-[#0B572D]'
                          : expectedCheckInOutcome.status === 'late'
                            ? 'bg-amber-700 hover:bg-amber-800'
                            : 'bg-red-700 hover:bg-red-800'
                      }`}
                    >
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      {checkInBusy
                        ? 'Recording...'
                        : expectedCheckInOutcome.status === 'present'
                          ? 'Register as Present (KSh 0)'
                          : expectedCheckInOutcome.status === 'late'
                            ? `Register Late (${formatKes(groupConfig.latePenaltyKes)} Proposed)`
                            : `Record Past-9:15 PM Cutoff (${formatKes(groupConfig.absencePenaltyKes)} Proposed)`}
                    </button>
                    <button
                      type="button"
                      disabled={checkInBusy}
                      onClick={() => {
                        setCheckInApologyOpen((v) => !v);
                        setCheckInErr('');
                      }}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 hover:bg-amber-100 dark:hover:bg-amber-950/50 text-amber-900 dark:text-amber-200 text-xs font-semibold cursor-pointer disabled:opacity-60"
                    >
                      Absent with Apology
                    </button>
                    {!clockState.isReminderActive && isMeetingCheckInDayToday && (
                      <span className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] self-center">
                        (Check-in open today · Link opens at 9:00 PM EAT for 9:10 PM EAT start)
                      </span>
                    )}
                  </>
                ) : (
                  <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] py-2">
                    Check-in opens strictly on fortnightly meeting Mondays (next:{' '}
                    <strong className="font-mono-num text-[#14231B] dark:text-[#EAF2EC]">
                      {nextMeetingMondayIso}
                    </strong>
                    ). Off-week Mondays have no meeting check-in.
                  </div>
                )}
              </div>
            </div>

            {checkInApologyOpen && (
              <div className="p-3.5 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/20 space-y-2 text-xs">
                <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                  Submit Absent with Apology (Sent to Chairperson Dashboard for Review)
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    maxLength={200}
                    value={checkInApologyText}
                    onChange={(e) => setCheckInApologyText(e.target.value)}
                    placeholder="Reason for absence (e.g. Evening class, work shift, family commitment)..."
                    className="flex-1 px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                  />
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={checkInBusy}
                      onClick={() => void handleSelfCheckIn('apology')}
                      className="px-4 py-2 min-h-[40px] rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-semibold cursor-pointer disabled:opacity-60 whitespace-nowrap"
                    >
                      {checkInBusy ? 'Submitting...' : 'Submit Apology'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCheckInApologyOpen(false);
                        setCheckInApologyText('');
                      }}
                      className="px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#14231B] text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </div>
            )}

            {checkInErr && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-800 dark:text-red-200">
                {checkInErr}
              </div>
            )}
            {checkInMsg && (
              <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-xs text-emerald-900 dark:text-emerald-200">
                {checkInMsg}
              </div>
            )}

            <div className="border-t border-[#DCE5DC] dark:border-[#2A3D30] pt-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                <strong className="text-[#14231B] dark:text-[#EAF2EC]">Rule:</strong> Present before{' '}
                <strong className="text-[#14231B] dark:text-[#EAF2EC]">9:10 PM EAT</strong> (KSh 0) · Late{' '}
                <strong className="text-[#14231B] dark:text-[#EAF2EC]">9:10–9:15 PM</strong> (
                {formatKes(groupConfig.latePenaltyKes)}) · Past{' '}
                <strong className="text-[#14231B] dark:text-[#EAF2EC]">9:15 PM EAT cutoff (operational default)</strong> (
                {formatKes(groupConfig.absencePenaltyKes)}). All check-ins &amp; penalty fees require Chairperson confirmation against real meeting attendance.
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void onToggleAlerts()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
                >
                  {alertsEnabled ? (
                    <>
                      <Bell className="w-3.5 h-3.5 text-[#0E6B38] dark:text-[#6EE7A0]" />
                      7:00 PM Alerts: On
                    </>
                  ) : (
                    <>
                      <BellOff className="w-3.5 h-3.5 text-[#4B5E52] dark:text-[#9DB0A2]" />
                      Enable 7:00 PM Alerts
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadIcs}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  14-Day Meeting (.ics)
                </button>
                <a
                  href={getGoogleCalendarReminderUrl(
                    typeof window !== 'undefined'
                      ? window.location.origin
                      : 'https://success-allies-2026-za.web.app'
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125]"
                >
                  <CalendarPlus className="w-3.5 h-3.5" />
                  Meeting Calendar
                </a>
              </div>
            </div>

            {myAttendanceHistory.length > 0 && (
              <div className="border-t border-[#DCE5DC] dark:border-[#2A3D30] pt-3 space-y-1.5 text-xs">
                <div className="font-semibold text-[#4B5E52] dark:text-[#9DB0A2]">
                  Recent Monday Check-In History
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                  {myAttendanceHistory.slice(0, 4).map((rec) => {
                    const isCleared = Boolean(rec.finePaid || rec.paid || rec.fineStatus === 'paid');
                    const decision = getNormalizedChairDecision(rec);
                    return (
                      <div
                        key={rec.id || rec.weekDate}
                        className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] px-3 py-2 flex items-center justify-between gap-2"
                      >
                        <span className="font-mono-num text-[#14231B] dark:text-[#EAF2EC]">
                          {rec.weekDate}
                        </span>
                        <span
                          className={`font-semibold ${
                            isCleared || decision === 'confirmed_present' || decision === 'waived'
                              ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                              : decision === 'penalty_accepted'
                                ? 'text-red-700 dark:text-red-400'
                                : 'text-[#A56D0A] dark:text-[#FBBF24]'
                          }`}
                        >
                          {isCleared
                            ? 'Penalty Paid / Cleared (KSh 0)'
                            : decision === 'confirmed_present'
                              ? 'Confirmed Present'
                              : decision === 'waived'
                                ? 'Waived (KSh 0)'
                                : decision === 'penalty_accepted'
                                  ? `Fined ${formatKes(rec.penaltyKes)}`
                                  : 'Pending Chair'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Recent Verified M-Pesa Activity */}
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC] flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                  Recent Verified M-Pesa Activity
                </h2>
                <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                  Live auto-reconciled transactions detected by Allies Treasurer and official receipts issued to your account.
                </p>
              </div>
              <span className="text-[11px] font-semibold text-[#0E6B38] dark:text-[#6EE7A0] bg-emerald-50 dark:bg-emerald-950/40 px-2.5 py-1 rounded-md border border-emerald-200 dark:border-emerald-800 w-fit">
                Live Sync Active
              </span>
            </div>

            {recentMpesaActivities.length === 0 ? (
              <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] py-6 text-center border border-dashed border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg">
                No verified M-Pesa payments recorded for your account yet. When you pay via M-Pesa, details will appear here immediately upon receipt.
              </div>
            ) : (
              <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg overflow-hidden">
                {recentMpesaActivities.map((act) => (
                  <div
                    key={act.id}
                    className="p-3.5 bg-white dark:bg-[#18271D] hover:bg-[#FAFAF8] dark:hover:bg-[#1E3125] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-[#14231B] dark:text-[#EAF2EC]">
                          {act.category}
                        </span>
                        {act.referenceCode && (
                          <span className="font-mono text-[11px] bg-[#F3F6F3] dark:bg-[#121F17] text-[#0E6B38] dark:text-[#6EE7A0] px-2 py-0.5 rounded border border-[#DCE5DC] dark:border-[#2A3D30]">
                            M-Pesa: {act.referenceCode}
                          </span>
                        )}
                        {act.receiptNumber && (
                          <span className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] bg-gray-100 dark:bg-gray-800 px-2 py-0.5 rounded">
                            Receipt #{act.receiptNumber}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] flex flex-wrap items-center gap-x-3 gap-y-0.5">
                        <span>Date: {act.date}</span>
                        {typeof act.savingsPortionKes === 'number' && typeof act.growthPortionKes === 'number' && (
                          <span>
                            Split: {formatKes(act.savingsPortionKes)} Savings ({groupConfig.savingsPercentage}%) · {formatKes(act.growthPortionKes)} Growth ({groupConfig.growthPercentage}%)
                          </span>
                        )}
                        {act.notes && <span className="truncate max-w-xs">{act.notes}</span>}
                      </div>
                    </div>
                    <div className="text-right sm:shrink-0">
                      <span className="font-mono-num font-bold text-sm text-[#0E6B38] dark:text-[#6EE7A0]">
                        +{formatKes(act.amountKes)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* My Payment Requests (Clearly Separated from Verified Ledger & Official Receipts) */}
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                  My Payment Requests ({myPaymentRequests.length})
                </h2>
                <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                  Initiated payment tracking only. Entries are added to your savings ledger &amp;
                  official receipts strictly after Treasurer verification.
                </p>
              </div>
            </div>

            {myPaymentRequests.length === 0 ? (
              <PortalEmptyState
                icon={CreditCard}
                title="No payment requests yet"
                description="Use the payment buttons above when sending a contribution, penalty, or repayment to the Treasurer."
              />
            ) : (
              <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                {myPaymentRequests.slice(0, 12).map((req) => {
                  const meta = PAYMENT_STATUS_META[req.status];
                  const canAction =
                    req.status === 'initiated' || req.status === 'awaiting_verification';
                  const showPatienceNotice = shouldShowPaymentPatienceNotice({
                    status: req.status,
                    startedAtMs: req.id ? localPayStartByReqId[req.id] : undefined,
                    submittedAtMs: req.submittedAt?.toMillis?.() ?? null,
                    createdAtMs: req.createdAt?.toMillis?.() ?? null,
                    nowMs: payNowMs,
                  });
                  const prepDisplay = getActivePaymentProvider(req.paymentProvider).describePreparation({
                    status: req.status,
                    ussdStatus: req.ussdStatus,
                    preparationNote: req.preparationNote,
                    mpesaCode: req.mpesaCode,
                    createdAtMs: req.createdAt?.toMillis?.() ?? null,
                    localStartedAtMs: req.id ? localPayStartByReqId[req.id] : undefined,
                    nowMs: payNowMs,
                  });
                  return (
                    <div
                      key={req.id}
                      className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                            {req.categoryName || PAYMENT_CATEGORY_LABELS[req.category]}
                          </span>
                          <span className="font-mono-num font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
                            {formatKes(req.amountKes)}
                          </span>
                          {req.categoryId && (
                            <span className="px-1.5 py-0.5 rounded bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] text-[10px] font-mono-num text-[#4B5E52] dark:text-[#9DB0A2]">
                              {req.categoryId}
                            </span>
                          )}
                          <span
                            className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${meta.className}`}
                          >
                            {meta.label}
                          </span>
                        </div>
                        <div className="text-[#4B5E52] dark:text-[#9DB0A2] space-x-2">
                          <span>Recipient: {req.treasurerName} ({req.treasurerPhone || 'Unconfigured'})</span>
                          <span>· Source: {req.source === 'ally_member' ? 'AllyMember App' : 'Portal'}</span>
                          {req.targetAccount && <span>· Dest: {req.targetAccount}</span>}
                          {req.mpesaCode && (
                            <span className="font-mono-num text-[#14231B] dark:text-[#EAF2EC]">
                              · Code: {req.mpesaCode}
                            </span>
                          )}
                        </div>
                        {req.notes && (
                          <div className="text-[#4B5E52] dark:text-[#9DB0A2]">{req.notes}</div>
                        )}
                        {canAction && (
                          <div
                            className={`mt-1 px-2.5 py-1.5 rounded-lg border text-[11px] ${
                              prepDisplay.tone === 'error'
                                ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
                                : prepDisplay.tone === 'warning'
                                  ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                                  : 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-[#0E6B38] dark:text-[#6EE7A0]'
                            }`}
                          >
                            <span className="font-semibold">{prepDisplay.headline}</span>
                            {prepDisplay.detail ? ` — ${prepDisplay.detail}` : ''}
                          </div>
                        )}
                        {showPatienceNotice && (
                          <div className="mt-1.5 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200 flex items-start gap-2">
                            <Clock className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#A56D0A] dark:text-[#FBBF24]" />
                            <span>{PAYMENT_PATIENCE_NOTICE_MESSAGE}</span>
                          </div>
                        )}
                        {req.status === 'verified' && req.postedEntityId && (
                          <div className="text-[#0E6B38] dark:text-[#6EE7A0] font-semibold">
                            Posted to ledger ({req.postedEntityType}: {req.postedEntityId}) by {req.verifiedByName}
                          </div>
                        )}
                        {req.status === 'rejected' && req.rejectionReason && (
                          <div className="text-red-700 dark:text-red-400">
                            Rejection reason: {req.rejectionReason}
                          </div>
                        )}
                      </div>
                      {canAction && req.id && (
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => openExistingRequestModal(req)}
                            className="px-3 py-2 min-h-[38px] rounded-lg bg-[#0E6B38] text-white font-semibold hover:bg-[#0B572D] cursor-pointer"
                          >
                            {req.mpesaCode ? 'Update M-Pesa Code' : 'Complete / Submit Code'}
                          </button>
                          <button
                            type="button"
                            disabled={payBusy}
                            onClick={() => void handleCancelRequest(req.id!)}
                            className="px-3 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2] hover:text-red-700 font-semibold cursor-pointer disabled:opacity-50"
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                  Recent Active Notices
                </h2>
                <span className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                  {visibleDashboardAnnouncements.length} active
                </span>
              </div>
              {visibleDashboardAnnouncements.length === 0 ? (
                <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] py-4">
                  No active group notices for your account right now.
                </p>
              ) : (
                <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                  {visibleDashboardAnnouncements.slice(0, 3).map((a) => (
                    <div key={a.id} className="py-3 space-y-1">
                      <div className="text-sm font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                        {a.title}
                      </div>
                      <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                        {a.category} · Posted by {a.authorName} ({a.authorRole})
                        {a.publishedAtEatLabel ? ` · ${a.publishedAtEatLabel}` : ''}
                      </div>
                      <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] line-clamp-2">
                        {a.body}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                  <Calendar className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                  Meeting Schedule & Attendance Summary
                </h2>
                <span className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                  {groupConfig.meetingDay}s · {groupConfig.meetingTime}
                </span>
              </div>
              {upcomingMeeting ? (
                <div className="space-y-3">
                  <div className="space-y-1.5 text-xs text-[#4B5E52] dark:text-[#9DB0A2] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg p-4 bg-[#FAFAF8] dark:bg-[#132018]">
                    <div className="font-semibold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                      {upcomingMeeting.meetingNumber} — {upcomingMeeting.title}
                    </div>
                    <div>
                      Date: <strong className="text-[#14231B] dark:text-[#EAF2EC]">{upcomingMeeting.date}</strong> · Time:{' '}
                      <strong className="text-[#14231B] dark:text-[#EAF2EC]">{upcomingMeeting.time}</strong>
                    </div>
                    <div>Venue: {upcomingMeeting.venue}</div>
                    {(normalizeGoogleMeetUrl(upcomingMeeting.meetLink) || activeMeetLink) && (
                      <div className="pt-1">
                        <a
                          href={normalizeGoogleMeetUrl(upcomingMeeting.meetLink) || activeMeetLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold"
                        >
                          <Video className="w-3.5 h-3.5" />
                          Join Google Meet (9:00 PM EAT)
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    )}
                    <div>
                      Status: <span className="capitalize">{upcomingMeeting.status}</span> · Attendees:{' '}
                      {upcomingMeeting.attendeesCount}
                    </div>
                    {upcomingMeeting.apologiesNote && (
                      <div className="text-[11px] text-[#A56D0A] dark:text-[#FBBF24]">
                        {upcomingMeeting.apologiesNote}
                      </div>
                    )}

                    {/* Synced Meeting Attendance Confirmation / Apology (Website + AllyMember) */}
                    {upcomingMeeting.status === 'scheduled' && (
                      <div className="pt-2.5 mt-2.5 border-t border-[#DCE5DC] dark:border-[#2A3D30] space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                            Your RSVP:{' '}
                            {myUpcomingRsvp ? (
                              <span
                                className={
                                  myUpcomingRsvp.responseStatus === 'attending'
                                    ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                                    : 'text-[#A56D0A] dark:text-[#FBBF24]'
                                }
                              >
                                {myUpcomingRsvp.responseStatus === 'attending'
                                  ? 'Confirmed Attending'
                                  : `Apology Sent (${myUpcomingRsvp.apologyReason})`}
                              </span>
                            ) : (
                              <span className="text-[#4B5E52] dark:text-[#9DB0A2]">No response yet</span>
                            )}
                          </span>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={rsvpBusy}
                              onClick={() => void handleMeetingRsvp('attending')}
                              className="px-2.5 py-1.5 min-h-[34px] rounded-lg bg-[#0E6B38] text-white text-[11px] font-semibold hover:bg-[#0B572D] disabled:opacity-50 cursor-pointer"
                            >
                              {rsvpBusy ? 'Saving...' : 'Register as Present'}
                            </button>
                            <button
                              type="button"
                              disabled={rsvpBusy}
                              onClick={() => {
                                setRsvpApologyOpen((v) => !v);
                                setRsvpErr('');
                              }}
                              className="px-2.5 py-1.5 min-h-[34px] rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 text-[11px] font-semibold hover:bg-amber-100 dark:hover:bg-amber-950/50 cursor-pointer"
                            >
                              Absent with Apology
                            </button>
                          </div>
                        </div>

                        {rsvpApologyOpen && (
                          <div className="flex flex-col sm:flex-row gap-2 pt-1">
                            <input
                              type="text"
                              maxLength={300}
                              value={rsvpApologyText}
                              onChange={(e) => setRsvpApologyText(e.target.value)}
                              placeholder="Short reason for apology (e.g. Exam, travel, family duty)..."
                              className="flex-1 px-2.5 py-1.5 min-h-[36px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                            />
                            <button
                              type="button"
                              disabled={rsvpBusy}
                              onClick={() => void handleMeetingRsvp('apology')}
                              className="px-3 py-1.5 min-h-[36px] rounded-lg bg-amber-700 text-white text-xs font-semibold hover:bg-amber-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                            >
                              Submit Apology
                            </button>
                          </div>
                        )}

                        {rsvpErr && (
                          <div className="text-[11px] text-red-700 dark:text-red-300">{rsvpErr}</div>
                        )}
                        {rsvpMsg && (
                          <div className="text-[11px] text-[#0E6B38] dark:text-[#6EE7A0]">{rsvpMsg}</div>
                        )}
                      </div>
                    )}
                  </div>
                  {dedupeMeetingsByDate(meetings).length > 1 && (
                    <div className="space-y-1.5 text-xs">
                      <div className="font-semibold text-[#4B5E52] dark:text-[#9DB0A2]">
                        Recent Meetings
                      </div>
                      {dedupeMeetingsByDate(meetings).slice(0, 3).map((m) => (
                        <div
                          key={m.id}
                          className="flex items-center justify-between gap-2 py-1 border-b border-[#DCE5DC] dark:border-[#2A3D30] last:border-b-0"
                        >
                          <span className="text-[#14231B] dark:text-[#EAF2EC] truncate">
                            {m.meetingNumber} · {m.title}
                          </span>
                          <span className="font-mono-num text-[#4B5E52] dark:text-[#9DB0A2] shrink-0">
                            {formatPortalDateEat(m.date)} · {m.attendeesCount} present
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <PortalEmptyState
                  icon={Calendar}
                  title="No meetings scheduled yet"
                  description="Check back once the Secretary publishes the next fortnightly Monday sitting."
                />
              )}
            </div>
          </div>

          {/* Approved Group Members & Roles (Strictly Non-PII) */}
          <CollapsibleSection
            title="Approved Group Members & Roles"
            badgeText={`${approvedGroupDirectory.length} members`}
            summary="Verified roster and official leadership roles. Personal phones, emails, and savings balances stay private."
            defaultOpen={false}
          >
            {approvedGroupDirectory.length === 0 ? (
              <PortalEmptyState
                icon={Users}
                title="Directory syncing"
                description="Approved group members will appear here once synced."
              />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {approvedGroupDirectory.map((m) => (
                  <div
                    key={m.uid}
                    className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] px-3.5 py-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#14231B] dark:text-[#EAF2EC] truncate">
                        {m.displayName}
                      </div>
                      <div className="text-[11px] font-mono-num text-[#4B5E52] dark:text-[#9DB0A2]">
                        {m.memberCode}
                      </div>
                    </div>
                    <span className="text-[11px] font-semibold text-[#0E6B38] dark:text-[#6EE7A0] capitalize shrink-0">
                      {m.role}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CollapsibleSection>

          {/* AllyMember Android App & Website PWA Companion Guide */}
          <CollapsibleSection
            title="AllyMember Android App & Website PWA"
            badgeText={allyMemberStatus.latestVersionName ? `Latest ${allyMemberStatus.latestVersionName}` : undefined}
            summary="Install the Website PWA on any device or upgrade the Android APK for *334# dual-SIM dialing and meeting alarms."
            defaultOpen={true}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                <Smartphone className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0] shrink-0" />
                <span>Manage browser installation or check for AllyMember APK updates.</span>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <PWAInstallButton variant="outline" compact />
                <button
                  type="button"
                  onClick={() => void handleCheckAllyMemberUpdate()}
                  disabled={checkingAllyUpdate}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018] text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${checkingAllyUpdate ? 'animate-spin' : ''}`} />
                  {checkingAllyUpdate ? 'Checking...' : 'Check Updates'}
                </button>
                {(allyMemberStatus.available || isAllyMemberApkConfigured()) && (
                  <a
                    href={allyMemberStatus.apkUrl || ALLY_MEMBER_APK_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    download="AllyMember.apk"
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-xl text-white text-xs font-semibold ${
                      allyMemberStatus.mode === 'update'
                        ? 'bg-[#C88A14] hover:bg-[#A56D0A]'
                        : 'bg-[#0E6B38] hover:bg-[#0B572D]'
                    }`}
                  >
                    {allyMemberStatus.mode === 'update' ? (
                      <ArrowUpCircle className="w-3.5 h-3.5" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    {allyMemberStatus.mode === 'update'
                      ? `Update to ${allyMemberStatus.latestVersionName}`
                      : 'Download AllyMember APK'}
                  </a>
                )}
              </div>
            </div>

            {allyMemberStatus.mode === 'update' && (
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-800 text-xs text-amber-950 dark:text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <strong>Upgrade Available ({allyMemberStatus.latestVersionName}):</strong>{' '}
                  {allyMemberStatus.releaseNotes || 'A newer AllyMember APK is ready to install.'}
                </div>
                <button
                  type="button"
                  onClick={handleMarkAllyMemberVersion}
                  className="px-2.5 py-1.5 rounded-lg border border-amber-400 dark:border-amber-700 bg-white dark:bg-[#18271D] text-[11px] font-semibold text-[#14231B] dark:text-[#EAF2EC] shrink-0 cursor-pointer"
                >
                  Mark Updated
                </button>
              </div>
            )}

            {allyUpdateNote && allyMemberStatus.mode !== 'update' && (
              <div className="p-2.5 rounded-lg bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] text-xs text-[#4B5E52] dark:text-[#9DB0A2] flex items-center justify-between gap-2">
                <span>{allyUpdateNote}</span>
                {allyMemberStatus.mode !== 'up_to_date' && (
                  <button
                    type="button"
                    onClick={handleMarkAllyMemberVersion}
                    className="text-[11px] font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:underline shrink-0 cursor-pointer"
                  >
                    Mark Installed
                  </button>
                )}
              </div>
            )}

            {!allyMemberStatus.available && !isAllyMemberApkConfigured() && (
              <div className="p-3 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                Verified APK download URL (<code className="font-mono-num">VITE_ALLY_MEMBER_APK_URL</code>) is not configured yet by group leadership. You can still install the Website PWA right now or dial M-Pesa *334# manually from the Make a Payment dialog.
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-3.5 space-y-1.5">
                <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                  Website PWA (Android, iPhone &amp; Desktop)
                </div>
                <ul className="space-y-1 text-[#4B5E52] dark:text-[#9DB0A2] list-disc pl-4">
                  <li>Full member statements, PDF receipts, loan simulator &amp; minutes archive.</li>
                  <li>Installs directly from browser with zero APK sideloading.</li>
                  <li>Payment requests + manual M-Pesa confirmation submission.</li>
                </ul>
              </div>
              <div className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-3.5 space-y-1.5">
                <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                  Native AllyMember Android App (<code className="font-mono-num">allymember://pay</code>)
                </div>
                <ul className="space-y-1 text-[#4B5E52] dark:text-[#9DB0A2] list-disc pl-4">
                  <li>Opens directly from Website Pay buttons with request ID &amp; SIM slot.</li>
                  <li>Launches Safaricom *334# M-Pesa USSD on your device when supported.</li>
                  <li>Fortnightly Monday meeting alarms, translucent *334# payment overlay &amp; offline-queued RSVP/apology sync.</li>
                </ul>
              </div>
            </div>
          </CollapsibleSection>
        </div>
      )}

      {activeSubTab === 'statement' && (
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                My Ledger Statement
              </h2>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                Balances are calculated directly from immutable posted ledger entries.
              </p>
            </div>
            <button
              type="button"
              onClick={handleDownloadOwnStatement}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] text-white text-xs font-semibold hover:bg-[#0B572D] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Download PDF Statement
            </button>
          </div>

          {myTransactions.length === 0 ? (
            <PortalEmptyState
              icon={FileText}
              title="No ledger entries yet"
              description="Verified contributions, penalties, and loan transactions will appear here automatically starting January 2027."
              actionLabel="Go to Payment Center"
              onAction={() => onChangeSubTab('overview')}
            />
          ) : (
            <>
              <div className="md:hidden divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                {myTransactions.map((tx) => (
                  <MobileRecordCard
                    key={tx.id}
                    title={tx.type.replace(/_/g, ' ')}
                    subtitle={formatPortalDateEat(tx.transactionDate)}
                    amount={`${tx.direction === 'credit' ? '+' : '-'}${formatKes(tx.amountKes)}`}
                    status={
                      <StatusIndicator
                        tone={tx.status === 'reversed' ? 'rose' : 'emerald'}
                        label={tx.status === 'reversed' ? 'Reversed' : 'Posted'}
                      />
                    }
                    meta={
                      <span>
                        {tx.description} · Ref:{' '}
                        <span className="font-mono-num">{tx.receiptNumber || tx.referenceNumber}</span>
                      </span>
                    }
                  />
                ))}
              </div>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2]">
                      <th className="py-2.5 pr-3 font-semibold">Date</th>
                      <th className="py-2.5 pr-3 font-semibold">Type</th>
                      <th className="py-2.5 pr-3 font-semibold">Description</th>
                      <th className="py-2.5 pr-3 font-semibold">Receipt / Ref</th>
                      <th className="py-2.5 pr-3 font-semibold">Status</th>
                      <th className="py-2.5 text-right font-semibold">Amount (KES)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                    {myTransactions.map((tx) => (
                      <tr key={tx.id} className="hover:bg-[#FAFAF8] dark:hover:bg-[#1E3125]">
                        <td className="py-2.5 pr-3 font-mono-num whitespace-nowrap text-[#14231B] dark:text-[#EAF2EC]">
                          {formatPortalDateEat(tx.transactionDate)}
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap text-[#14231B] dark:text-[#EAF2EC] capitalize">
                          {tx.type.replace(/_/g, ' ')}
                        </td>
                        <td className="py-2.5 pr-3 text-[#4B5E52] dark:text-[#9DB0A2] max-w-xs">
                          {tx.description}
                        </td>
                        <td className="py-2.5 pr-3 font-mono-num whitespace-nowrap text-[#4B5E52] dark:text-[#9DB0A2]">
                          {tx.receiptNumber || tx.referenceNumber}
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          <StatusIndicator
                            tone={tx.status === 'reversed' ? 'rose' : 'emerald'}
                            label={tx.status === 'reversed' ? 'Reversed' : 'Posted'}
                          />
                        </td>
                        <td
                          className={`py-2.5 text-right font-mono-num font-semibold whitespace-nowrap ${
                            tx.direction === 'credit'
                              ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                              : 'text-red-700 dark:text-red-400'
                          }`}
                        >
                          {tx.direction === 'credit' ? '+' : '-'}
                          {formatKes(tx.amountKes)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {activeSubTab === 'receipts' && (
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                My Tamper-Evident Digital Receipts
              </h2>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                Each official receipt features a unique verification QR code, SHA-256 tamper-evident seal, and translucent Success Allies security watermark.
              </p>
            </div>
          </div>
          {myReceipts.length === 0 ? (
            <div className="space-y-4">
              <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] py-8 px-4 text-center border border-dashed border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg space-y-3">
                <p>No digital receipts issued to your account yet.</p>
                <button
                  type="button"
                  onClick={() => setShowSampleReceipt((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#0E6B38]/40 dark:border-[#2D4F37] bg-[#F4F9F5] dark:bg-[#112317] text-[#0E6B38] dark:text-[#6EE7A0] text-xs font-bold hover:bg-[#E7F3EA] dark:hover:bg-[#183020] cursor-pointer transition-colors"
                >
                  <Receipt className="w-3.5 h-3.5" />
                  {showSampleReceipt
                    ? 'Hide Sample Official Receipt Format'
                    : 'Preview Official Receipt Format (Sample Only)'}
                </button>
              </div>
              {showSampleReceipt && (
                <ReceiptPreviewCard
                  isSampleDemo={true}
                  groupConfig={groupConfig}
                  receipt={{
                    id: 'sample_demo_receipt',
                    receiptNumber: 'SA-DEMO-2026-000184',
                    transactionId: 'DEMO123456',
                    memberUid: currentUser.uid,
                    memberName: currentUser.displayName || 'SAMPLE MEMBER',
                    memberCode: currentUser.memberCode || 'SA-MEM-DEMO-004',
                    category: 'Weekly Contribution',
                    paymentMethod: 'M-Pesa',
                    mpesaReference: 'DEMO123456',
                    amountKes: groupConfig.weeklyContributionKes || 200,
                    growthSplitKes: Math.round(
                      ((groupConfig.weeklyContributionKes || 200) * (groupConfig.growthPercentage || 25)) / 100
                    ),
                    savingsSplitKes:
                      (groupConfig.weeklyContributionKes || 200) -
                      Math.round(
                        ((groupConfig.weeklyContributionKes || 200) * (groupConfig.growthPercentage || 25)) / 100
                      ),
                    storageAccountLabel: 'M-Shwari Holding Account',
                    manualEntryNotice: '',
                    issuedByUid: 'sample_demo',
                    issuedByName: 'Official Treasurer',
                    receiptDate: '2026-12-25',
                    issuedAtEat: '25 Dec 2026 • 7:15 PM EAT',
                    status: 'valid',
                  }}
                />
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {myReceipts.map((rcp) => (
                <ReceiptPreviewCard
                  key={rcp.id || rcp.receiptNumber}
                  receipt={rcp}
                  groupConfig={groupConfig}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {activeSubTab === 'loans' && (
        <div className="space-y-6">
          {/* Pre-Activation Mandatory Credit Profile Notice (26 October 2027) */}
          {!eligibility.isLoanProgrammeActive && (
            <div className="bg-amber-50/90 dark:bg-amber-950/30 border-2 border-amber-300 dark:border-amber-800 rounded-xl p-5 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-display text-sm font-bold text-amber-950 dark:text-amber-200">
                  YOUR CREDIT PROFILE IS BEING PREPARED
                </div>
                <span className="px-2.5 py-1 rounded bg-amber-200/80 dark:bg-amber-900/60 text-amber-950 dark:text-amber-100 font-mono-num font-bold">
                  Current Available Loan Limit: KSh 0.00
                </span>
              </div>
              <p className="text-amber-950 dark:text-amber-100 leading-relaxed">
                Loan applications and disbursements are scheduled to begin on{' '}
                <strong>26 October 2027</strong> ({eligibility.loanActivationDateIso}). Right now, your{' '}
                <strong>Current Available Loan Limit is KSh 0.00</strong>. However, SAVA is already
                monitoring your verified group contributions and savings—and if you grant consent,
                permitted financial SMS summaries in AllyMember—to build your credit score ahead of
                launch. Consistent weekly contributions of KSh {groupConfig.weeklyContributionKes || 200} and
                disciplined savings today will strengthen your future loan limit.{' '}
                <strong>Together we grow, together we succeed.</strong>
              </p>
            </div>
          )}

          {/* Top Eligibility & SAVA 100-Point Credit Intelligence Grid */}
          {(() => {
            const smsRating = computeSavaSixMonthSmsLoanRating({
              baseAssessment: loanAssessment,
              smsAssessment: privateAssessment,
              signalsOverride: {
                consentGranted: smsConsent,
                declaredIncomeBand: smsDeclaredIncomeBand,
                mpesaMonthlyInflowKes: Number(smsMpesaInflow) || 0,
                monthlyObligationsKes: Number(smsMonthlyObligations) || 0,
                fulizaUsageCount6m: Number(smsFulizaCount) || 0,
                fulizaRepaidOnTimeRatio: Number(smsFulizaRepaidRatio) || 100,
                hustlerFundRepaymentScore: Number(smsHustlerScore) || 70,
                bankCashflowConsistencyScore: Number(smsBankConsistency) || 65,
              },
              groupConfig,
              asOfDateIso: clockState.isoDate,
            });

            const consistencyPct = Math.round((smsRating.pillars.weeklyContributionScore / 20) * 100);
            const fallbackTriLingual = buildTriLingualLoanExplanation({
              memberName: currentUser.displayName,
              rating: smsRating,
              verifiedSavingsKes: loanAssessment.verifiedIndividualSavingsKes,
              language: coachingLang,
            });

            const handleSaveAndAskSava = async (overrideLang?: SavaCoachingLanguage, overrideConsent?: boolean) => {
              const langToUse = overrideLang || coachingLang;
              const consentToUse = overrideConsent !== undefined ? overrideConsent : smsConsent;
              if (overrideLang) setCoachingLang(overrideLang);
              if (overrideConsent !== undefined) setSmsConsent(overrideConsent);
              setSmsVaultErr('');
              setSmsVaultMsg('');
              setSmsVaultBusy(true);
              try {
                let reasoningText = buildTriLingualLoanExplanation({
                  memberName: currentUser.displayName,
                  rating: smsRating,
                  verifiedSavingsKes: loanAssessment.verifiedIndividualSavingsKes,
                  language: langToUse,
                });
                const apiBase = (
                  typeof import.meta !== 'undefined' &&
                  typeof import.meta.env?.VITE_CONNECT_API_BASE === 'string' &&
                  import.meta.env.VITE_CONNECT_API_BASE.trim()
                    ? import.meta.env.VITE_CONNECT_API_BASE
                    : 'https://success-allies-portal-8.onrender.com'
                ).replace(/\/+$/, '');
                try {
                  const idToken = await auth.currentUser?.getIdToken();
                  if (idToken) {
                    const res = await fetch(`${apiBase}/api/credit/evaluate`, {
                      method: 'POST',
                      headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${idToken}`,
                      },
                      body: JSON.stringify({
                        userId: currentUser.uid,
                        memberName: currentUser.displayName,
                        joinedDate: currentUser.joinedDate,
                        language: langToUse,
                        baseAssessment: loanAssessment,
                        smsAssessment: {
                          ...privateAssessment,
                          userId: currentUser.uid,
                          consentGranted: consentToUse,
                          declaredIncomeBand: smsDeclaredIncomeBand,
                          mpesaMonthlyInflowKes: Number(smsMpesaInflow) || 0,
                          monthlyObligationsKes: Number(smsMonthlyObligations) || 0,
                          fulizaUsageCount6m: Number(smsFulizaCount) || 0,
                          fulizaRepaidOnTimeRatio: Number(smsFulizaRepaidRatio) || 100,
                          hustlerFundRepaymentScore: Number(smsHustlerScore) || 70,
                          bankCashflowConsistencyScore: Number(smsBankConsistency) || 65,
                        },
                        groupConfig,
                      }),
                    });
                    if (res.ok) {
                      const json = (await res.json()) as {
                        explanation?: string;
                        reasoning?: string;
                        behaviourAnalysis?: {
                          paymentBehaviourProfile: string;
                          riskLevel: string;
                          recommendedMaxPostUnlockKes: number;
                          currentAvailableLoanLimitKes: number;
                          safeMonthlyInstallmentKes: number;
                          multiplierRationale: string;
                          behaviouralSignals: string[];
                          sixMonthActionPlan: string[];
                          analysisSource: 'gemini_live' | 'deterministic_fallback';
                          model: string;
                          aiStatus: 'gemini_live' | 'deterministic_fallback' | 'quota_limited';
                          aiNote?: string;
                        };
                      };
                      const returned = (json.explanation || json.reasoning || '').trim();
                      if (returned) {
                        reasoningText = returned;
                      }
                      if (json.behaviourAnalysis) {
                        setSavaBehaviourResult(json.behaviourAnalysis);
                      }
                    } else {
                      setSavaBehaviourResult(null);
                    }
                  }
                } catch {
                  setSavaBehaviourResult(null);
                  // Deterministic tri-lingual SAVA explanation remains active offline
                }

                await saveOwnPrivateLoanAssessment({
                  uid: currentUser.uid,
                  existing: privateAssessment,
                  consentGranted: consentToUse,
                  consentMethod: consentToUse ? 'website' : 'revoked',
                  cashflowStabilityScore: Number(smsBankConsistency) || 65,
                  declaredIncomeBand: smsDeclaredIncomeBand,
                  monthlyObligationsKes: Number(smsMonthlyObligations) || 0,
                  externalDebtEstimatedKes: Number(smsMonthlyObligations) || 0,
                  averageNetMonthlyDisposableKes: Math.max(
                    0,
                    (Number(smsMpesaInflow) || 0) - (Number(smsMonthlyObligations) || 0)
                  ),
                  mpesaMonthlyInflowKes: Number(smsMpesaInflow) || 0,
                  fulizaUsageCount6m: Number(smsFulizaCount) || 0,
                  fulizaRepaidOnTimeRatio: Number(smsFulizaRepaidRatio) || 100,
                  hustlerFundRepaymentScore: Number(smsHustlerScore) || 70,
                  bankCashflowConsistencyScore: Number(smsBankConsistency) || 65,
                  savaCombinedLoanRating: smsRating.combinedRatingOutOf100,
                  creditScoreOutOf100: smsRating.combinedRatingOutOf100,
                  creditScoreCategory: smsRating.creditScoreCategory,
                  recommendedLoanLimitKes: smsRating.futureEstimatedLoanEligibilityKes,
                  preferredExplanationLanguage: langToUse,
                  savaReasoningSummary: reasoningText,
                  sourceApp: 'website',
                });

                const refreshed = await getOwnPrivateLoanAssessment(currentUser.uid);
                if (refreshed) setPrivateAssessment(refreshed);
                setSavaAiAnalysis(reasoningText);
                setSmsVaultMsg(
                  consentToUse
                    ? `Credit profile updated (${smsRating.combinedRatingOutOf100}/100 · ${smsRating.creditScoreCategory}). Strictly private to your account.`
                    : `Private SMS consent revoked — evaluated cleanly using verified ledger records only (${smsRating.combinedRatingOutOf100}/100 · ${smsRating.creditScoreCategory}).`
                );
              } catch (err) {
                setSmsVaultErr(
                  err instanceof Error ? err.message : 'Unable to save private credit metrics.'
                );
              } finally {
                setSmsVaultBusy(false);
              }
            };

            const handleCheckQualificationAndQueueSms = async () => {
              setSmsDispatchBusy(true);
              setSmsDispatchMsg('');
              try {
                const reason = smsRating.loanDisbursementEnabled
                  ? `Eligible — highest safe limit is ${formatKes(smsRating.currentAvailableLoanLimitKes)} (${smsRating.fiveCeilings.bindingConstraint}).`
                  : `Loan programme activates on ${smsRating.anniversaryUnlockDate} (26 October 2027 EAT).`;
                const docId = await queueLoanQualificationSms({
                  member: currentUser,
                  eligibleNow: smsRating.loanDisbursementEnabled,
                  creditScoreOutOf100: smsRating.combinedRatingOutOf100,
                  creditScoreCategory: smsRating.creditScoreCategory,
                  currentAvailableLimitKes: smsRating.currentAvailableLoanLimitKes,
                  futureEstimatedLimitKes: smsRating.futureEstimatedLoanEligibilityKes,
                  activationDateIso: smsRating.anniversaryUnlockDate,
                  reason,
                });
                setSmsDispatchMsg(
                  docId
                    ? `Allies Dispatch SMS queued (${docId}): Status ${smsRating.loanDisbursementEnabled ? 'QUALIFIED' : 'NOT YET ELIGIBLE'} · Current Limit ${smsRating.loanDisbursementEnabled ? formatKes(smsRating.currentAvailableLoanLimitKes) : 'KSh 0.00'}.`
                    : 'Unable to queue SMS right now. Please try again.'
                );
              } catch (err) {
                setSmsDispatchMsg(
                  err instanceof Error
                    ? err.message
                    : 'Unable to queue SMS right now. Please try again.'
                );
              } finally {
                setSmsDispatchBusy(false);
              }
            };

            return (
              <div className="space-y-6">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <div className="lg:col-span-6 bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                        Loan Activation &amp; Eligibility Status
                      </h2>
                      <span
                        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold ${
                          eligibility.eligible
                            ? 'bg-emerald-50 dark:bg-emerald-950/40 text-[#0E6B38] dark:text-[#6EE7A0]'
                            : 'bg-amber-50 dark:bg-amber-950/40 text-[#A56D0A] dark:text-[#FBBF24]'
                        }`}
                      >
                        {eligibility.eligible ? 'ELIGIBLE' : `${eligibility.daysRemaining} DAY(S) REMAINING`}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                      <div className="p-3 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30]">
                        <div className="text-[#4B5E52] dark:text-[#9DB0A2]">Current Available Limit</div>
                        <div className="font-mono-num text-base font-bold text-[#14231B] dark:text-[#EAF2EC] mt-0.5">
                          {smsRating.loanDisbursementEnabled
                            ? formatKes(smsRating.currentAvailableLoanLimitKes)
                            : 'KSh 0.00'}
                        </div>
                        <div className="text-[10px] text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                          Activates: {eligibility.loanActivationDateIso}
                        </div>
                      </div>
                      <div className="p-3 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30]">
                        <div className="text-[#4B5E52] dark:text-[#9DB0A2]">Future Est. (Simulation)</div>
                        <div className="font-mono-num text-base font-bold text-[#0E6B38] dark:text-[#6EE7A0] mt-0.5">
                          {formatKes(smsRating.futureEstimatedLoanEligibilityKes)}
                        </div>
                        <div className="text-[10px] text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                          {smsRating.fiveCeilings.bindingConstraint}
                        </div>
                      </div>
                      <div className="p-3 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] col-span-2 sm:col-span-1">
                        <div className="text-[#4B5E52] dark:text-[#9DB0A2]">Contribution Consistency</div>
                        <div className="font-mono-num text-base font-bold text-[#0E6B38] dark:text-[#6EE7A0] mt-0.5">
                          {consistencyPct}%
                        </div>
                        <div className="text-[10px] text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                          75% Savings: {formatKes(loanAssessment.verifiedIndividualSavingsKes)}
                        </div>
                      </div>
                    </div>

                    <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] space-y-1">
                      <div>
                        <strong className="text-[#14231B] dark:text-[#EAF2EC]">Official Activation Date:</strong>{' '}
                        26 October 2027 ({eligibility.loanActivationDateIso}, East Africa Time) · Group start: {loanAssessment.groupStartDate}
                      </div>
                      <div>
                        <strong className="text-[#14231B] dark:text-[#EAF2EC]">Interest Model (Operational Default):</strong>{' '}
                        {groupConfig.loanInterestRatePercent || 3}% per month simple reducing balance on remaining unpaid principal (no compounding).
                      </div>
                      <div>
                        <strong className="text-[#14231B] dark:text-[#EAF2EC]">Uncommitted Group Lending Pool:</strong>{' '}
                        <span className="font-mono-num font-semibold">
                          {formatKes(loanAssessment.availableUncommittedLendingFundsKes)}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        disabled={smsDispatchBusy}
                        onClick={() => void handleCheckQualificationAndQueueSms()}
                        className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        <Smartphone className="w-4 h-4" />
                        {smsDispatchBusy
                          ? 'Checking & Queuing SMS...'
                          : 'Check Loan Qualification & Send SMS'}
                      </button>
                      {onOpenLoanCalculator && (
                        <button
                          type="button"
                          onClick={onOpenLoanCalculator}
                          className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] whitespace-nowrap cursor-pointer"
                        >
                          <Calculator className="w-4 h-4" />
                          Loan Calculator
                        </button>
                      )}
                    </div>
                    {smsDispatchMsg && (
                      <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-[11px] text-emerald-900 dark:text-emerald-200">
                        {smsDispatchMsg}
                      </div>
                    )}
                  </div>

                  <div className="lg:col-span-6 bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                          Preliminary Credit Score (100-Point Rubric)
                        </h2>
                        <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                          Category: <strong>{smsRating.creditScoreCategory}</strong> · Fair deterministic scoring
                        </p>
                      </div>
                      <div className="text-right">
                        <div className="font-mono-num text-2xl font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
                          {smsRating.combinedRatingOutOf100}/100
                        </div>
                        <div className="text-[11px] font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                          {smsRating.creditScoreCategory}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                      <div className="p-2.5 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30]">
                        <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">A. Repayment History</div>
                        <strong className="font-mono-num">{smsRating.pillars.repaymentHistoryScore}/30</strong>
                        <div className="text-[10px] text-[#4B5E52] dark:text-[#9DB0A2] truncate">
                          {smsRating.pillars.repaymentHistoryIsProvisionalBaseline ? 'Provisional baseline' : 'Verified loans'}
                        </div>
                      </div>
                      <div className="p-2.5 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30]">
                        <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">B. Savings Consistency</div>
                        <strong className="font-mono-num">{smsRating.pillars.savingsConsistencyScore}/25</strong>
                      </div>
                      <div className="p-2.5 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30]">
                        <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">C. Weekly Reliability</div>
                        <strong className="font-mono-num">{smsRating.pillars.weeklyContributionScore}/20</strong>
                      </div>
                      <div className="p-2.5 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30]">
                        <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">D. Debt &amp; Affordability</div>
                        <strong className="font-mono-num">{smsRating.pillars.debtAffordabilityScore}/15</strong>
                      </div>
                      <div className="p-2.5 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] col-span-2">
                        <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">E. Information Reliability</div>
                        <strong className="font-mono-num">{smsRating.pillars.infoReliabilityScore}/10</strong>
                        <span className="text-[10px] text-[#4B5E52] dark:text-[#9DB0A2] ml-2">
                          ({smsConsent ? 'Ledger + Private SMS Consent' : 'Verified Ledger Only'})
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] pt-1">
                      <div className="p-2.5 rounded-lg bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/50">
                        <strong className="text-[#0E6B38] dark:text-[#6EE7A0]">What Helped:</strong>{' '}
                        {smsRating.whatImproved[0]}
                      </div>
                      <div className="p-2.5 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30]">
                        <strong className="text-[#14231B] dark:text-[#EAF2EC]">How to Improve:</strong>{' '}
                        {smsRating.howToImprove[0]}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Private Owner-Only Financial SMS Vault & Tri-Lingual SAVA Coach */}
                <div className="bg-white dark:bg-[#18271D] border-2 border-[#0E6B38]/30 dark:border-[#6EE7A0]/30 rounded-xl p-5 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#0E6B38] dark:text-[#6EE7A0]">
                        <Lock className="w-3.5 h-3.5" />
                        Private Owner-Only Financial Telemetry Vault (Zero Raw SMS Storage)
                      </div>
                      <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                        Ask SAVA About Your Future Loan Eligibility (English · Kiswahili · Kenyan Sheng)
                      </h2>
                      <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
                        Raw M-Pesa, Fuliza, Hustler Fund, and bank SMS text stays strictly on your phone. Grant or withdraw consent at any time — refusing SMS consent still evaluates you fairly using verified group ledger records.
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {(['en', 'sw', 'sheng'] as const).map((lang) => (
                        <button
                          key={lang}
                          type="button"
                          onClick={() => void handleSaveAndAskSava(lang)}
                          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                            coachingLang === lang
                              ? 'bg-[#0E6B38] text-white border-[#0E6B38]'
                              : 'bg-[#FAFAF8] dark:bg-[#132018] text-[#14231B] dark:text-[#EAF2EC] border-[#DCE5DC] dark:border-[#2A3D30]'
                          }`}
                        >
                          {lang === 'en' ? 'English' : lang === 'sw' ? 'Kiswahili' : 'Sheng'}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                    <div className="p-2.5 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30]">
                      <div className="text-[#4B5E52] dark:text-[#9DB0A2]">AllyMember Sync</div>
                      <strong className="text-[#14231B] dark:text-[#EAF2EC]">
                        {privateAssessment?.sourceApp === 'ally_member'
                          ? 'AllyMember Live'
                          : privateAssessment?.sourceApp === 'website'
                            ? 'Website Vault'
                            : 'Not Synced Yet'}
                      </strong>
                    </div>
                    <div className="p-2.5 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30]">
                      <div className="text-[#4B5E52] dark:text-[#9DB0A2]">6-Month SMS Window</div>
                      <strong className="font-mono-num text-[#14231B] dark:text-[#EAF2EC]">
                        {privateAssessment?.smsMonthsWithData ?? 0}/6 mo · {privateAssessment?.smsTransactionCount6m ?? 0} tx
                      </strong>
                    </div>
                    <div className="p-2.5 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30]">
                      <div className="text-[#4B5E52] dark:text-[#9DB0A2]">Last Synced</div>
                      <strong className="text-[#14231B] dark:text-[#EAF2EC] truncate block">
                        {privateAssessment?.lastSmsSyncAtIso
                          ? new Date(privateAssessment.lastSmsSyncAtIso).toLocaleDateString('en-KE', {
                              day: 'numeric',
                              month: 'short',
                              year: 'numeric',
                            })
                          : 'Waiting'}
                      </strong>
                    </div>
                    <div className="p-2.5 rounded-lg bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60">
                      <div className="text-[#8F650D] dark:text-[#FBBF24]">Active Limit Today</div>
                      <strong className="font-mono-num text-[#14231B] dark:text-[#EAF2EC]">
                        {smsRating.loanDisbursementEnabled
                          ? formatKes(smsRating.currentAvailableLoanLimitKes)
                          : 'KSh 0.00 (Locked)'}
                      </strong>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs">
                    <label className="flex items-start gap-2.5 cursor-pointer flex-1">
                      <input
                        type="checkbox"
                        checked={smsConsent}
                        onChange={(e) => setSmsConsent(e.target.checked)}
                        className="mt-0.5 rounded border-[#0E6B38] text-[#0E6B38]"
                      />
                      <span className="text-[#14231B] dark:text-[#EAF2EC]">
                        <strong>Explicit Financial SMS Telemetry Consent</strong> (trailing 6-month structured metrics only; collection window opened {SMS_COLLECTION_START_ISO}).
                      </span>
                    </label>
                    <button
                      type="button"
                      disabled={smsVaultBusy}
                      onClick={() => void handleSaveAndAskSava(undefined, !smsConsent)}
                      className="px-3 py-1.5 rounded-lg border border-[#0E6B38]/40 text-[#0E6B38] dark:text-[#6EE7A0] font-semibold text-[11px] cursor-pointer"
                    >
                      {smsConsent ? 'Withdraw Consent' : 'Grant Consent'}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 text-xs">
                    <div>
                      <label className="block text-[11px] font-semibold mb-1 text-[#4B5E52] dark:text-[#9DB0A2]">
                        Income Band
                      </label>
                      <input
                        type="text"
                        maxLength={80}
                        placeholder="e.g. KSh 10k-20k"
                        value={smsDeclaredIncomeBand}
                        onChange={(e) => setSmsDeclaredIncomeBand(e.target.value)}
                        className="w-full px-2.5 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold mb-1 text-[#4B5E52] dark:text-[#9DB0A2]">
                        Avg M-Pesa Inflow/mo
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={smsMpesaInflow}
                        onChange={(e) => setSmsMpesaInflow(e.target.value)}
                        className="w-full px-2.5 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold mb-1 text-[#4B5E52] dark:text-[#9DB0A2]">
                        Monthly Obligations
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={smsMonthlyObligations}
                        onChange={(e) => setSmsMonthlyObligations(e.target.value)}
                        className="w-full px-2.5 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold mb-1 text-[#4B5E52] dark:text-[#9DB0A2]">
                        Fuliza Uses (6 mo)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={smsFulizaCount}
                        onChange={(e) => setSmsFulizaCount(e.target.value)}
                        className="w-full px-2.5 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold mb-1 text-[#4B5E52] dark:text-[#9DB0A2]">
                        Fuliza On-Time (%)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={smsFulizaRepaidRatio}
                        onChange={(e) => setSmsFulizaRepaidRatio(e.target.value)}
                        className="w-full px-2.5 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold mb-1 text-[#4B5E52] dark:text-[#9DB0A2]">
                        Hustler Fund (0-100)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={smsHustlerScore}
                        onChange={(e) => setSmsHustlerScore(e.target.value)}
                        className="w-full px-2.5 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold mb-1 text-[#4B5E52] dark:text-[#9DB0A2]">
                        Bank Cashflow (0-100)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={smsBankConsistency}
                        onChange={(e) => setSmsBankConsistency(e.target.value)}
                        className="w-full px-2.5 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num"
                      />
                    </div>
                  </div>

                  <div className="p-3.5 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] text-xs text-[#14231B] dark:text-[#EAF2EC] leading-relaxed space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-semibold flex items-center gap-1.5 text-[#0E6B38] dark:text-[#6EE7A0]">
                        <Sparkles className="w-3.5 h-3.5" />
                        SAVA AI Credit Coach ({coachingLang === 'sw' ? 'Kiswahili' : coachingLang === 'sheng' ? 'Kenyan Sheng' : 'English'} · Activation: {smsRating.anniversaryUnlockDate})
                      </div>
                      {savaBehaviourResult && (
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                            savaBehaviourResult.analysisSource === 'gemini_live'
                              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-[#0E6B38] dark:text-[#6EE7A0] border-emerald-200 dark:border-emerald-800'
                              : 'bg-amber-50 dark:bg-amber-950/40 text-[#8F650D] dark:text-[#FBBF24] border-amber-200 dark:border-amber-800'
                          }`}
                        >
                          {savaBehaviourResult.analysisSource === 'gemini_live'
                            ? 'SAVA Smart Coach'
                            : savaBehaviourResult.aiStatus === 'quota_limited'
                              ? 'Standard Assessment Mode'
                              : 'Deterministic Fallback'}
                        </span>
                      )}
                    </div>
                    <p className="whitespace-pre-wrap">{savaAiAnalysis || fallbackTriLingual}</p>
                    {savaBehaviourResult && (
                      <div className="pt-2 border-t border-[#DCE5DC] dark:border-[#2A3D30] space-y-2">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                          <div className="p-2 rounded bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30]">
                            <div className="text-[#4B5E52] dark:text-[#9DB0A2]">Payment Behaviour</div>
                            <strong className="text-[#14231B] dark:text-[#EAF2EC]">
                              {savaBehaviourResult.paymentBehaviourProfile}
                            </strong>
                          </div>
                          <div className="p-2 rounded bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30]">
                            <div className="text-[#4B5E52] dark:text-[#9DB0A2]">Risk Level</div>
                            <strong className="text-[#14231B] dark:text-[#EAF2EC]">
                              {savaBehaviourResult.riskLevel}
                            </strong>
                          </div>
                          <div className="p-2 rounded bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30]">
                            <div className="text-[#4B5E52] dark:text-[#9DB0A2]">Safe Monthly Installment</div>
                            <strong className="font-mono-num text-[#0E6B38] dark:text-[#6EE7A0]">
                              {formatKes(savaBehaviourResult.safeMonthlyInstallmentKes)}
                            </strong>
                          </div>
                        </div>
                        <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                          <strong>Limit Tier Rationale:</strong> {savaBehaviourResult.multiplierRationale}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                          <div className="p-2 rounded bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30]">
                            <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC] mb-1">
                              6-Month Behaviour Signals
                            </div>
                            <ul className="list-disc list-inside space-y-0.5 text-[#4B5E52] dark:text-[#9DB0A2]">
                              {savaBehaviourResult.behaviouralSignals.map((sig, i) => (
                                <li key={i}>{sig}</li>
                              ))}
                            </ul>
                          </div>
                          <div className="p-2 rounded bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30]">
                            <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC] mb-1">
                              6-Month Action Plan
                            </div>
                            <ul className="list-disc list-inside space-y-0.5 text-[#4B5E52] dark:text-[#9DB0A2]">
                              {savaBehaviourResult.sixMonthActionPlan.map((step, i) => (
                                <li key={i}>{step}</li>
                              ))}
                            </ul>
                          </div>
                        </div>
                        {savaBehaviourResult.aiNote && (
                          <div className="text-[10px] text-[#8F650D] dark:text-[#FBBF24]">
                            {savaBehaviourResult.aiNote}
                          </div>
                        )}
                      </div>
                    )}
                    {smsRating.missingInfo.length > 0 && (
                      <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                        <strong>Missing Info:</strong> {smsRating.missingInfo.join(' ')}
                      </div>
                    )}
                  </div>

                  {smsVaultErr && (
                    <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-800 dark:text-red-200">
                      {smsVaultErr}
                    </div>
                  )}
                  {smsVaultMsg && (
                    <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-900 dark:text-emerald-200">
                      {smsVaultMsg}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-1.5 text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                      <ShieldCheck className="w-3.5 h-3.5 text-[#0E6B38] dark:text-[#6EE7A0]" />
                      <span>
                        {smsRating.loanDisbursementEnabled
                          ? `Loan programme active — current limit ${formatKes(smsRating.currentAvailableLoanLimitKes)}.`
                          : `${smsRating.daysUntilAnniversaryUnlock} days until 26 October 2027 loan programme activation (Current limit: KSh 0.00).`}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={smsVaultBusy}
                      onClick={() => void handleSaveAndAskSava()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold uppercase tracking-wide cursor-pointer disabled:opacity-50"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      {smsVaultBusy
                        ? 'Analyzing...'
                        : 'ASK SAVA ABOUT MY FUTURE LOAN ELIGIBILITY'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
              <div>
                <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                  Apply & Simulate Reducing-Balance Plan
                </h2>
                <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                  Designed for students with irregular income (no arbitrary 3-month limit). Reviewed by Treasurer then Chairperson.
                </p>
              </div>

              {loanErr && (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-800 dark:text-red-200">
                  {loanErr}
                </div>
              )}
              {loanMsg && (
                <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-xs text-emerald-900 dark:text-emerald-200">
                  {loanMsg}
                </div>
              )}

              <form onSubmit={handleLoanSubmit} className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="loan-amount"
                      className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]"
                    >
                      Requested Principal (KES)
                    </label>
                    <input
                      id="loan-amount"
                      type="number"
                      min={1}
                      required
                      value={loanAmount}
                      onChange={(e) => setLoanAmount(e.target.value)}
                      placeholder="e.g. 2000"
                      className="w-full px-3 py-2 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="loan-income-source"
                      className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]"
                    >
                      Repayment Source
                    </label>
                    <select
                      id="loan-income-source"
                      value={incomeSource}
                      onChange={(e) => setIncomeSource(e.target.value as RepaymentIncomeSource)}
                      className="w-full px-2.5 py-2 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                    >
                      {REPAYMENT_INCOME_SOURCES.map((src) => (
                        <option key={src} value={src}>
                          {src}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                      Monthly Capacity (KES)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={monthlyCapacityKes}
                      onChange={(e) => setMonthlyCapacityKes(e.target.value)}
                      placeholder="e.g. 600"
                      className="w-full px-2.5 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                      Frequency
                    </label>
                    <select
                      value={repaymentFrequency}
                      onChange={(e) => setRepaymentFrequency(e.target.value as RepaymentFrequency)}
                      className="w-full px-2 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                    >
                      {REPAYMENT_FREQUENCIES.map((f) => (
                        <option key={f.value} value={f.value}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                      Proposed Instalment
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={proposedInstallmentKes}
                      onChange={(e) => setProposedInstallmentKes(e.target.value)}
                      placeholder="e.g. 400"
                      className="w-full px-2.5 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                    />
                  </div>
                </div>

                {/* Live 3% Simple Reducing Balance Preview */}
                {Number(loanAmount) > 0 && Number(proposedInstallmentKes) > 0 && (
                  <div
                    className={`p-3 rounded-lg border text-xs space-y-1.5 ${
                      loanSimulation.affordabilityFlag === 'unaffordable_review_required'
                        ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800'
                        : 'bg-[#FAFAF8] dark:bg-[#132018] border-[#DCE5DC] dark:border-[#2A3D30]'
                    }`}
                  >
                    <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                      Live Reducing-Balance Estimate ({loanSimulation.monthlyRatePercent}% / mo · Operational Default)
                    </div>
                    <div className="grid grid-cols-2 gap-1 text-[11px]">
                      <span>Month 1 Interest: <strong>{formatKes(loanSimulation.firstMonthInterestKes)}</strong></span>
                      <span>Est. Payoff: <strong>{loanSimulation.estimatedDurationMonths || '—'} mo(s){loanSimulation.estimatedPayoffDateIso ? ` (~${loanSimulation.estimatedPayoffDateIso})` : ''}</strong></span>
                      <span>Total Interest: <strong>{formatKes(loanSimulation.estimatedTotalInterestKes)}</strong></span>
                      <span>Total Repay: <strong>{formatKes(loanSimulation.estimatedTotalRepaymentKes)}</strong></span>
                    </div>
                    {loanSimulation.warningMessage && (
                      <div className="text-[11px] text-amber-900 dark:text-amber-300 font-medium">
                        {loanSimulation.warningMessage}
                      </div>
                    )}
                  </div>
                )}

                <div>
                  <label
                    htmlFor="loan-purpose"
                    className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]"
                  >
                    Purpose &amp; Irregular Cashflow Notes
                  </label>
                  <textarea
                    id="loan-purpose"
                    rows={3}
                    required
                    maxLength={300}
                    value={loanPurpose}
                    onChange={(e) => setLoanPurpose(e.target.value)}
                    placeholder="State loan purpose and expected timing of HELB / family / business inflows..."
                    className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loanBusy || !eligibility.eligible}
                  className="w-full py-2.5 min-h-[44px] rounded-lg bg-[#0E6B38] text-white text-xs font-semibold hover:bg-[#0B572D] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                  {!eligibility.eligible
                    ? `Applications Locked Until ${eligibility.effectiveEligibilityDateIso} (${eligibility.daysRemaining}d left)`
                    : loanBusy
                      ? 'Submitting...'
                      : 'Submit Application (Treasurer -> Chairperson)'}
                </button>
              </form>
            </div>

            <div className="lg:col-span-7 bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
              <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                My Loan Records &amp; Certificates ({myLoans.length})
              </h2>
              {myLoans.length === 0 ? (
                <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] py-8 text-center border border-dashed border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg">
                  You have no loan applications on record.
                </p>
              ) : (
                <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                  {myLoans.map((loan) => {
                    const pos = computeLoanLivePosition({ loan, repayments });
                    const matchingCert = clearanceCertificates.find(
                      (c) => c.loanId === loan.id && !c.isReissue
                    ) || clearanceCertificates.find((c) => c.loanId === loan.id);

                    return (
                      <div key={loan.id} className="py-4 space-y-2 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="font-mono-num text-sm font-bold text-[#14231B] dark:text-[#EAF2EC]">
                              {formatKes(loan.principalKes)}
                            </span>
                            <span className="ml-2 text-[#4B5E52] dark:text-[#9DB0A2]">
                              ({loan.interestRatePercent || 3}% reducing balance · {loan.repaymentFrequency || 'monthly'})
                            </span>
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded font-semibold ${
                              loan.status === 'rejected' || loan.status === 'overdue'
                                ? 'bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                                : loan.status === 'cleared' || loan.status === 'approved'
                                  ? 'bg-emerald-50 dark:bg-emerald-950/30 text-[#0E6B38] dark:text-[#6EE7A0]'
                                  : 'bg-[#F3F6F3] dark:bg-[#132018] text-[#14231B] dark:text-[#EAF2EC]'
                            }`}
                          >
                            {loan.status.replace(/_/g, ' ').toUpperCase()}
                          </span>
                        </div>

                        <p className="text-[#4B5E52] dark:text-[#9DB0A2]">{loan.purpose}</p>

                        {loan.status === 'approved' && (
                          <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 text-emerald-900 dark:text-emerald-200">
                            {buildLoanApprovedMessage(loan.principalKes, loan.interestRatePercent || 3)}
                          </div>
                        )}
                        {loan.status === 'rejected' && (
                          <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 text-red-900 dark:text-red-200">
                            {LOAN_REJECTED_MESSAGE}
                            {loan.chairNote ? ` Note: ${loan.chairNote}` : ''}
                          </div>
                        )}
                        {loan.status === 'clarification_requested' && (
                          <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 space-y-2">
                            <div className="text-amber-950 dark:text-amber-200">
                              <strong>Clarification Requested:</strong>{' '}
                              {loan.chairNote || loan.treasurerNote || 'Please update your repayment plan and resubmit.'}
                            </div>
                            {clarifyLoanId === loan.id ? (
                              <div className="space-y-2 pt-1">
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                  <select
                                    value={clarifySource}
                                    onChange={(e) => setClarifySource(e.target.value as RepaymentIncomeSource)}
                                    className="px-2.5 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-xs"
                                  >
                                    {REPAYMENT_INCOME_SOURCES.map((src) => (
                                      <option key={src} value={src}>{src}</option>
                                    ))}
                                  </select>
                                  <select
                                    value={clarifyFrequency}
                                    onChange={(e) => setClarifyFrequency(e.target.value as RepaymentFrequency)}
                                    className="px-2.5 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-xs"
                                  >
                                    {REPAYMENT_FREQUENCIES.map((f) => (
                                      <option key={f.value} value={f.value}>{f.label}</option>
                                    ))}
                                  </select>
                                  <input
                                    type="number"
                                    min={1}
                                    value={clarifyInstallment}
                                    onChange={(e) => setClarifyInstallment(e.target.value)}
                                    placeholder="Updated instalment (KES)"
                                    className="px-2.5 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-xs font-mono-num"
                                  />
                                  <input
                                    type="number"
                                    min={0}
                                    value={clarifyCapacity}
                                    onChange={(e) => setClarifyCapacity(e.target.value)}
                                    placeholder="Monthly capacity (KES)"
                                    className="px-2.5 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-xs font-mono-num"
                                  />
                                </div>
                                <textarea
                                  rows={2}
                                  maxLength={300}
                                  value={clarifyPurpose}
                                  onChange={(e) => setClarifyPurpose(e.target.value)}
                                  className="w-full px-2.5 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-xs"
                                />
                                <div className="flex gap-2">
                                  <button
                                    type="button"
                                    disabled={clarifyBusy}
                                    onClick={() => void handleSubmitClarification(loan)}
                                    className="px-3 py-1.5 rounded-lg bg-[#0E6B38] text-white font-semibold cursor-pointer disabled:opacity-60"
                                  >
                                    {clarifyBusy ? 'Resubmitting...' : 'Resubmit to Treasurer'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setClarifyLoanId(null)}
                                    className="px-3 py-1.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] font-semibold cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleOpenClarification(loan)}
                                className="px-3 py-1.5 rounded-lg bg-[#A56D0A] text-white font-semibold cursor-pointer"
                              >
                                Update Plan &amp; Resubmit
                              </button>
                            )}
                          </div>
                        )}

                        {(loan.status === 'disbursed' ||
                          loan.status === 'overdue' ||
                          loan.status === 'repaid_clearance_pending' ||
                          loan.status === 'cleared') && (
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-2.5 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30]">
                            <div>
                              <div className="text-[10px] text-[#4B5E52] dark:text-[#9DB0A2]">Accrued Interest</div>
                              <div className="font-mono-num font-semibold">{formatKes(pos.accruedInterestToDateKes)}</div>
                            </div>
                            <div>
                              <div className="text-[10px] text-[#4B5E52] dark:text-[#9DB0A2]">Total Repaid</div>
                              <div className="font-mono-num font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">{formatKes(pos.totalRepaidKes)}</div>
                            </div>
                            <div>
                              <div className="text-[10px] text-[#4B5E52] dark:text-[#9DB0A2]">Outstanding Balance</div>
                              <div className="font-mono-num font-semibold">{formatKes(pos.totalOutstandingKes)}</div>
                            </div>
                            <div>
                              <div className="text-[10px] text-[#4B5E52] dark:text-[#9DB0A2]">Next Due</div>
                              <div className="font-mono-num font-semibold">{pos.nextDueDate || loan.dueDate || 'Agreed'}</div>
                            </div>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[#4B5E52] dark:text-[#9DB0A2]">
                          <span>
                            Treasurer Review: {loan.treasurerReviewedByName || 'Pending'} · Chairperson:{' '}
                            {loan.reviewedByName || 'Pending'}
                          </span>
                          <div className="flex flex-wrap gap-2">
                            {(loan.status === 'disbursed' || loan.status === 'overdue') && (
                              <button
                                type="button"
                                onClick={() => openPaymentModal('loan_repayment', loan)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#0E6B38] text-white font-semibold hover:bg-[#0B572D] cursor-pointer"
                              >
                                <CreditCard className="w-3 h-3" />
                                Pay Instalment
                              </button>
                            )}
                            {loan.disbursementReceiptNumber && (
                              <button
                                type="button"
                                onClick={() =>
                                  void exportLoanDisbursementReceiptPdf({
                                    receiptNumber: loan.disbursementReceiptNumber!,
                                    loan,
                                    memberCode: currentUser.memberCode,
                                    disbursedDate: loan.disbursedDate || 'Recorded',
                                    disbursedAmountKes: loan.disbursedAmountKes || loan.principalKes,
                                    disbursementRef: loan.disbursementRef || 'Recorded',
                                    treasurerName: loan.disbursedByName || 'Treasurer',
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-semibold cursor-pointer"
                              >
                                <Download className="w-3 h-3" />
                                Disbursement Receipt PDF
                              </button>
                            )}
                            {matchingCert && (
                              <button
                                type="button"
                                onClick={() => void exportLoanClearanceCertificatePdf(matchingCert)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#0E6B38] text-white font-semibold cursor-pointer"
                              >
                                <Download className="w-3 h-3" />
                                Clearance Certificate PDF
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {activeSubTab === 'minutes' && (
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                Approved Group Minutes
              </h2>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                Only Chairperson-approved minutes are published to members.
              </p>
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-[#4B5E52] dark:text-[#9DB0A2] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={minuteQuery}
                onChange={(e) => setMinuteQuery(e.target.value)}
                placeholder="Search minutes..."
                className="w-full pl-9 pr-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
              />
            </div>
          </div>

          {filteredMinutes.length === 0 ? (
            <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] py-8 text-center border border-dashed border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg">
              No approved minutes match your search.
            </p>
          ) : (
            <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
              {filteredMinutes.map((m) => (
                <div key={m.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="text-sm font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                      {m.meetingNumber} — {m.meetingTitle}
                    </div>
                    <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                      {m.meetingDate} · {m.meetingTime} · {getMinutesStatusLabel(m.status)} · Approved by{' '}
                      {m.approvedByName || 'Chairperson'}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setSelectedMinute(selectedMinute?.id === m.id ? null : m)}
                      className="px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#14231B] dark:text-[#EAF2EC] text-xs font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
                    >
                      {selectedMinute?.id === m.id ? 'Hide' : 'Read'}
                    </button>
                    <button
                      type="button"
                      onClick={() => exportMinutesPdf(m)}
                      className="inline-flex items-center gap-1 px-3 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] text-white text-xs font-semibold hover:bg-[#0B572D] cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      PDF
                    </button>
                    <a
                      href={getWhatsAppShareUrl(formatWhatsAppMinutes(m))}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#A56D0A] dark:text-[#FBBF24] text-xs font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125]"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      WhatsApp
                    </a>
                  </div>
                </div>
              ))}
            </div>
          )}

          {selectedMinute && (
            <div className="border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4 bg-[#FAFAF8] dark:bg-[#132018] space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="font-display font-bold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                  {selectedMinute.meetingNumber} · {selectedMinute.meetingTitle}
                </h3>
                <button
                  type="button"
                  onClick={() => exportMinutesPdf(selectedMinute)}
                  className="text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:underline cursor-pointer"
                >
                  Download Official PDF
                </button>
              </div>
              <pre className="whitespace-pre-wrap font-sans text-xs text-[#14231B] dark:text-[#EAF2EC] leading-relaxed">
                {selectedMinute.formattedDocument}
              </pre>
            </div>
          )}
        </div>
      )}

      {/* Payment Initiation & Confirmation Modal */}
      {payModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Member Payment Initiation and Confirmation"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="w-full sm:max-w-lg max-h-[92vh] overflow-y-auto bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-t-2xl sm:rounded-2xl p-5 sm:p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-bold text-[#14231B] dark:text-[#EAF2EC]">
                  {activePaymentRequest
                    ? 'Complete Payment & Submit M-Pesa Code'
                    : `Initiate ${PAYMENT_CATEGORY_LABELS[payCategory]}`}
                </h2>
                <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                  Member: {currentUser.displayName} ({currentUser.memberCode}) · UID:{' '}
                  <span className="font-mono-num">{currentUser.uid.slice(0, 8)}...</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  clearActivePaymentSession();
                  setPayModalOpen(false);
                }}
                aria-label="Close payment modal"
                className="p-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#14231B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {untrustedPaymentQueryFlags.length > 0 && (
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
                Security lock active: Browser URL parameter overrides ({untrustedPaymentQueryFlags.join(', ')}) were blocked. Only the official Treasurer number and validated amount are used.
              </div>
            )}
            {payErr && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-800 dark:text-red-200">
                {payErr}
              </div>
            )}
            {payMsg && (
              <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-xs text-emerald-900 dark:text-emerald-200">
                {payMsg}
              </div>
            )}

            {!activePaymentRequest && !activeStandardRequest ? (
              <form onSubmit={handleCreatePaymentRequest} className="space-y-4 text-xs">
                <div>
                  <label className="block font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                    Payment Category
                  </label>
                  <select
                    value={payCategory}
                    onChange={(e) => {
                      const nextCat = e.target.value as PaymentCategory;
                      setPayCategory(nextCat);
                      if (nextCat === 'contribution') {
                        setPayAmount(String(groupConfig.weeklyContributionKes || 200));
                      } else if (nextCat === 'fine') {
                        const preferLate =
                          thisWeekCheckIn?.status === 'late' ||
                          netFinesOwedKes === FIXED_LATE_PENALTY_KES;
                        const nextFineType = preferLate
                          ? 'Late Penalty Fee'
                          : 'Inattendance Penalty Fee';
                        setPayFineType(nextFineType);
                        setPayAmount(
                          String(
                            nextFineType === 'Late Penalty Fee'
                              ? FIXED_LATE_PENALTY_KES
                              : FIXED_INATTENDANCE_PENALTY_KES
                          )
                        );
                      } else if (nextCat === 'loan_repayment') {
                        const chosen =
                          activeRepayableLoans.find((l) => l.id === payLoanId) ||
                          activeRepayableLoans[0];
                        if (chosen) {
                          setPayLoanId(chosen.id || '');
                          const pos = computeLoanLivePosition({ loan: chosen, repayments });
                          const bal = Math.max(1, Math.round(pos.totalOutstandingKes));
                          if (payLoanType === 'Full Loan Repayment') {
                            setPayAmount(String(bal));
                          } else {
                            const sug =
                              chosen.nextInstallmentKes && chosen.nextInstallmentKes > 0
                                ? Math.min(chosen.nextInstallmentKes, bal)
                                : bal;
                            setPayAmount(String(Math.max(1, Math.round(sug))));
                          }
                        }
                      }
                    }}
                    className="w-full px-3 py-2.5 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC]"
                  >
                    <option value="contribution">Weekly Contribution</option>
                    <option value="fine">Fines / Penalties</option>
                    <option value="loan_repayment">Loan Repayment</option>
                    <option value="other">Other Approved Member Payment</option>
                  </select>
                </div>

                {payCategory === 'fine' && (
                  <div>
                    <label className="block font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                      Penalty Fee Type (Policy-Fixed Amount)
                    </label>
                    <select
                      value={payFineType}
                      onChange={(e) => {
                        const nextFine = e.target.value as
                          | 'Inattendance Penalty Fee'
                          | 'Late Penalty Fee';
                        setPayFineType(nextFine);
                        setPayAmount(
                          String(
                            nextFine === 'Late Penalty Fee'
                              ? FIXED_LATE_PENALTY_KES
                              : FIXED_INATTENDANCE_PENALTY_KES
                          )
                        );
                        setPayNotes(`Payment for ${nextFine}`);
                      }}
                      className="w-full px-3 py-2.5 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC]"
                    >
                      <option value="Inattendance Penalty Fee">
                        Inattendance Penalty Fee — Fixed KSh 100
                      </option>
                      <option value="Late Penalty Fee">
                        Late Penalty Fee — Fixed KSh 50
                      </option>
                    </select>
                  </div>
                )}

                {payCategory === 'loan_repayment' && (
                  <div className="space-y-3">
                    <div>
                      <label className="block font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                        Loan Repayment Type
                      </label>
                      <select
                        value={payLoanType}
                        onChange={(e) => {
                          const nextType = e.target.value as
                            | 'Full Loan Repayment'
                            | 'Partial Loan Repayment';
                          setPayLoanType(nextType);
                          if (
                            nextType === 'Full Loan Repayment' &&
                            activeLoanOutstandingKes &&
                            activeLoanOutstandingKes > 0
                          ) {
                            setPayAmount(String(activeLoanOutstandingKes));
                          }
                        }}
                        className="w-full px-3 py-2.5 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC]"
                      >
                        <option value="Partial Loan Repayment">Partial Loan Repayment</option>
                        <option value="Full Loan Repayment">
                          Full Loan Repayment
                          {activeLoanOutstandingKes && activeLoanOutstandingKes > 0
                            ? ` (${formatKes(activeLoanOutstandingKes)})`
                            : ''}
                        </option>
                      </select>
                    </div>
                    {activeRepayableLoans.length > 0 && (
                      <div>
                        <label className="block font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                          Linked Active Loan
                        </label>
                        <select
                          value={payLoanId}
                          onChange={(e) => {
                            setPayLoanId(e.target.value);
                            const chosen = activeRepayableLoans.find((l) => l.id === e.target.value);
                            if (chosen) {
                              const pos = computeLoanLivePosition({ loan: chosen, repayments });
                              const bal = Math.max(1, Math.round(pos.totalOutstandingKes));
                              const sug =
                                payLoanType === 'Full Loan Repayment'
                                  ? bal
                                  : chosen.nextInstallmentKes && chosen.nextInstallmentKes > 0
                                    ? Math.min(chosen.nextInstallmentKes, bal)
                                    : bal;
                              setPayAmount(String(Math.max(1, Math.round(sug))));
                            }
                          }}
                          className="w-full px-3 py-2.5 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC]"
                        >
                          {activeRepayableLoans.map((l) => {
                            const pos = computeLoanLivePosition({ loan: l, repayments });
                            return (
                              <option key={l.id} value={l.id}>
                                Principal {formatKes(l.principalKes)} · Outstanding {formatKes(pos.totalOutstandingKes)}
                              </option>
                            );
                          })}
                        </select>
                      </div>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                      Amount (KES)
                      {payCategory === 'fine' && (
                        <span className="ml-1.5 text-[10px] font-normal text-[#0E6B38] dark:text-[#6EE7A0]">
                          (Policy Locked)
                        </span>
                      )}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={
                        payCategory === 'loan_repayment' &&
                        activeLoanOutstandingKes &&
                        activeLoanOutstandingKes > 0
                          ? activeLoanOutstandingKes
                          : 10000000
                      }
                      required
                      readOnly={
                        payCategory === 'fine' ||
                        (payCategory === 'loan_repayment' &&
                          payLoanType === 'Full Loan Repayment' &&
                          Boolean(activeLoanOutstandingKes && activeLoanOutstandingKes > 0))
                      }
                      value={payAmount}
                      onChange={(e) => setPayAmount(e.target.value)}
                      className="w-full px-3 py-2.5 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num read-only:bg-[#F3F6F3] dark:read-only:bg-[#132018]"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                      Preferred SIM on Phone
                    </label>
                    <select
                      value={paySimSlot}
                      onChange={(e) => setPaySimSlot(Number(e.target.value) as PaymentSimSlot)}
                      className="w-full px-3 py-2.5 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC]"
                    >
                      <option value={1}>SIM 1</option>
                      <option value={2}>SIM 2</option>
                      <option value={0}>Ask on phone</option>
                    </select>
                  </div>
                </div>

                {payCategory === 'other' && (
                  <div>
                    <label className="block font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                      Target Destination Fund
                    </label>
                    <select
                      value={payOtherFund}
                      onChange={(e) =>
                        setPayOtherFund(
                          e.target.value as 'individual_savings' | 'group_growth'
                        )
                      }
                      className="w-full px-3 py-2.5 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC]"
                    >
                      <option value="individual_savings">
                        Member Individual Savings Account
                      </option>
                      <option value="group_growth">Group Growth Fund</option>
                    </select>
                  </div>
                )}

                <div>
                  <label className="block font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                    Description / Notes (Optional)
                  </label>
                  <input
                    maxLength={250}
                    value={payNotes}
                    onChange={(e) => setPayNotes(e.target.value)}
                    placeholder="e.g. Week contribution or fine reference"
                    className="w-full px-3 py-2.5 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC]"
                  />
                </div>

                {/* Explicit Dual-Dashboard Fund Routing Preview */}
                {(() => {
                  const previewAmount = Math.max(0, Math.round(Number(payAmount) || 0));
                  const split = calculateContributionSplit(
                    previewAmount,
                    groupConfig.growthPercentage,
                    groupConfig.savingsPercentage
                  );
                  const linkedLoan =
                    payCategory === 'loan_repayment'
                      ? activeRepayableLoans.find((l) => l.id === payLoanId) ||
                        activeRepayableLoans[0]
                      : undefined;
                  const loanPos = linkedLoan
                    ? computeLoanLivePosition({ loan: linkedLoan, repayments })
                    : null;
                  const interestPortion = loanPos
                    ? Math.min(previewAmount, Math.round(loanPos.remainingInterestKes))
                    : 0;
                  const principalPortion = Math.max(0, previewAmount - interestPortion);

                  return (
                    <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 space-y-2">
                      <div className="font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                        Where This Payment Goes (After Treasurer Verification)
                      </div>
                      {payCategory === 'contribution' && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                          <div className="p-2.5 rounded-lg bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] space-y-0.5">
                            <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                              Your Member Dashboard
                            </div>
                            <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                              +{formatKes(split.savingsAllocationKes)} to Individual Savings (
                              {groupConfig.savingsPercentage}%), +1 Digital Receipt, Weekly Progress
                              updated.
                            </div>
                          </div>
                          <div className="p-2.5 rounded-lg bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] space-y-0.5">
                            <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                              Treasurer Dashboard
                            </div>
                            <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                              +{formatKes(split.savingsAllocationKes)} Individual Savings Pool &amp; +
                              {formatKes(split.growthAllocationKes)} Group Growth Fund (
                              {groupConfig.growthPercentage}%).
                            </div>
                          </div>
                        </div>
                      )}
                      {payCategory === 'fine' && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                          <div className="p-2.5 rounded-lg bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] space-y-0.5">
                            <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                              Your Member Dashboard
                            </div>
                            <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                              -{formatKes(previewAmount)} off your Net Fines Owed &amp; Penalty
                              Receipt issued.
                            </div>
                          </div>
                          <div className="p-2.5 rounded-lg bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] space-y-0.5">
                            <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                              Treasurer Dashboard
                            </div>
                            <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                              +{formatKes(previewAmount)} posted to Group Penalty Income ledger.
                            </div>
                          </div>
                        </div>
                      )}
                      {payCategory === 'loan_repayment' && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                          <div className="p-2.5 rounded-lg bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] space-y-0.5">
                            <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                              Your Member Dashboard
                            </div>
                            <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                              Reduces your Outstanding Loan by {formatKes(previewAmount)} (
                              {formatKes(interestPortion)} interest, {formatKes(principalPortion)}{' '}
                              principal).
                            </div>
                          </div>
                          <div className="p-2.5 rounded-lg bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] space-y-0.5">
                            <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                              Treasurer Dashboard
                            </div>
                            <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                              +{formatKes(interestPortion)} to Interest Income &amp; -
                              {formatKes(principalPortion)} from Loan Receivable.
                            </div>
                          </div>
                        </div>
                      )}
                      {payCategory === 'other' && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                          <div className="p-2.5 rounded-lg bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] space-y-0.5">
                            <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                              Your Member Dashboard
                            </div>
                            <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                              {payOtherFund === 'individual_savings'
                                ? `+${formatKes(previewAmount)} credited to your Individual Savings & Receipt issued.`
                                : `${formatKes(previewAmount)} recorded on your Statement & Official Receipt issued.`}
                            </div>
                          </div>
                          <div className="p-2.5 rounded-lg bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] space-y-0.5">
                            <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                              Treasurer Dashboard
                            </div>
                            <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                              {payOtherFund === 'individual_savings'
                                ? `+${formatKes(previewAmount)} posted to Member Individual Savings Pool.`
                                : `+${formatKes(previewAmount)} posted to Group Growth Fund.`}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Official Recipient Box Loaded Dynamically from officialContacts/support */}
                <div className="p-3.5 rounded-xl bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] space-y-1.5">
                  <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                    Official Configured Success Allies Recipient
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Treasurer Name:</span>
                    <strong className="text-[#14231B] dark:text-[#EAF2EC]">{officialTreasurerName}</strong>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Treasurer Phone (M-Pesa):</span>
                    <strong className="font-mono-num text-[#0E6B38] dark:text-[#6EE7A0]">
                      {officialTreasurerPhone}
                    </strong>
                  </div>
                  <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] pt-1">
                    {groupConfig.mshwariNote}
                  </p>
                </div>

                <label className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={payConfirmed}
                    onChange={(e) => setPayConfirmed(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span className="text-[#14231B] dark:text-[#EAF2EC] leading-relaxed">
                    I confirm the recipient (<strong>{officialTreasurerName}</strong>{' '}
                    {officialTreasurerPhone || ''}), category (
                    <strong>{PAYMENT_CATEGORY_LABELS[payCategory]}</strong>), and amount (
                    <strong>{formatKes(Number(payAmount) || 0)}</strong>) are correct. Creating this
                    request does not mark money as received until the Treasurer verifies it.
                  </span>
                </label>

                <div className="flex flex-wrap justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setPayModalOpen(false)}
                    className="px-4 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold cursor-pointer"
                  >
                    Close
                  </button>
                  {modalPayMeta.canLaunchDirectly && modalPayMeta.directUri ? (
                    <a
                      href={modalPayMeta.directUri}
                      onClick={() => {
                        void persistModalPaymentRequest({ skipBrowserLaunch: true });
                      }}
                      className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 min-h-[44px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer"
                    >
                      <Smartphone className="w-4 h-4 shrink-0" />
                      <span>Initiate &amp; Dial *334# via AllyMember</span>
                    </a>
                  ) : (
                    <button
                      type="submit"
                      disabled={payBusy || !officialTreasurerPhone || !payConfirmed}
                      className="px-5 py-2.5 min-h-[44px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      {payBusy ? 'Signaling AllyMember...' : 'Initiate & Dial *334# via AllyMember'}
                    </button>
                  )}
                </div>
              </form>
            ) : activePaymentRequest ? (
              <div className="space-y-4 text-xs">
                <div className="p-3.5 rounded-xl bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                      {activeStandardRequest?.category ||
                        activePaymentRequest.categoryName ||
                        PAYMENT_CATEGORY_LABELS[activePaymentRequest.category]}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${
                        PAYMENT_STATUS_META[activePaymentRequest.status].className
                      }`}
                    >
                      {PAYMENT_STATUS_META[activePaymentRequest.status].label}
                    </span>
                  </div>
                  {activePaymentRequest.categoryId && (
                    <div className="flex items-center justify-between">
                      <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Category Routing ID:</span>
                      <span className="font-mono-num font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                        {activePaymentRequest.categoryId}
                      </span>
                    </div>
                  )}
                  {activePaymentRequest.targetAccount && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Target Account:</span>
                      <span className="text-right font-medium text-[#14231B] dark:text-[#EAF2EC]">
                        {activePaymentRequest.targetAccount}
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Recipient:</span>
                    <strong>
                      {activePaymentRequest.treasurerName} (
                      {activeStandardRequest?.treasurerPhone || activePaymentRequest.treasurerPhone})
                    </strong>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Amount to Send:</span>
                    <strong className="font-mono-num text-sm text-[#0E6B38] dark:text-[#6EE7A0]">
                      {formatKes(activePaymentRequest.amountKes)}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Chosen SIM to Dial:</span>
                    <strong className="text-[#14231B] dark:text-[#EAF2EC]">
                      {activePaymentRequest.selectedSimSlot === 1
                        ? 'SIM 1'
                        : activePaymentRequest.selectedSimSlot === 2
                          ? 'SIM 2'
                          : 'Ask on phone'}
                    </strong>
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {activePaymentRequest.treasurerPhone && (
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyText(activePaymentRequest.treasurerPhone, 'phone')
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] font-semibold cursor-pointer"
                      >
                        {copiedField === 'phone' ? (
                          <Check className="w-3.5 h-3.5 text-[#0E6B38]" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copiedField === 'phone' ? 'Number Copied' : 'Copy Treasurer Number'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopyText(String(activePaymentRequest.amountKes), 'amount')
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] font-semibold cursor-pointer"
                    >
                      {copiedField === 'amount' ? (
                        <Check className="w-3.5 h-3.5 text-[#0E6B38]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedField === 'amount' ? 'Amount Copied' : 'Copy Amount'}
                    </button>
                  </div>
                </div>

                {shouldShowPaymentPatienceNotice({
                  status: activePaymentRequest.status,
                  startedAtMs: activePaymentRequest.id
                    ? localPayStartByReqId[activePaymentRequest.id]
                    : undefined,
                  submittedAtMs: activePaymentRequest.submittedAt?.toMillis?.() ?? null,
                  createdAtMs: activePaymentRequest.createdAt?.toMillis?.() ?? null,
                  nowMs: payNowMs,
                }) && (
                  <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 space-y-1 text-[11px] text-amber-900 dark:text-amber-200">
                    <div className="font-semibold flex items-center gap-1.5 text-[#A56D0A] dark:text-[#FBBF24]">
                      <Clock className="w-3.5 h-3.5 shrink-0" />
                      Pending Treasurer Verification (40s+ Elapsed)
                    </div>
                    <p>{PAYMENT_PATIENCE_NOTICE_MESSAGE}</p>
                  </div>
                )}

                {(() => {
                  const activeProvider = getActivePaymentProvider(activePaymentRequest.paymentProvider);
                  const prepDisplay = activeProvider.describePreparation({
                    status: activePaymentRequest.status,
                    ussdStatus: activePaymentRequest.ussdStatus,
                    standardStatus: activeStandardRequest?.status,
                    preparationNote:
                      activeStandardRequest?.preparationNote || activePaymentRequest.preparationNote,
                    mpesaCode: activeStandardRequest?.mpesaCode || activePaymentRequest.mpesaCode,
                    createdAtMs:
                      activeStandardRequest?.createdAt?.toMillis?.() ??
                      activePaymentRequest.createdAt?.toMillis?.() ??
                      null,
                    localStartedAtMs: activePaymentRequest.id
                      ? localPayStartByReqId[activePaymentRequest.id]
                      : undefined,
                    nowMs: payNowMs,
                  });
                  const canActionOpenRequest =
                    activePaymentRequest.status === 'initiated' ||
                    activePaymentRequest.status === 'awaiting_verification';
                  const retryUri = buildAllyMemberPayUri({
                    requestId: activePaymentRequest.id!,
                    category: activePaymentRequest.category,
                    targetFund:
                      activePaymentRequest.category === 'contribution'
                        ? '25_75_split'
                        : activePaymentRequest.category === 'fine'
                          ? 'penalty_income'
                          : activePaymentRequest.category === 'loan_repayment'
                            ? 'loan_repayment'
                            : activePaymentRequest.notes?.includes('[Target: Individual Savings]')
                              ? 'individual_savings'
                              : 'group_growth',
                    amountKes: activePaymentRequest.amountKes,
                    simSlot: activePaymentRequest.selectedSimSlot,
                    treasurerPhone:
                      activeStandardRequest?.treasurerPhone || activePaymentRequest.treasurerPhone,
                    treasurerName: activePaymentRequest.treasurerName,
                    memberUid: activePaymentRequest.memberUid,
                    memberCode: activePaymentRequest.memberCode,
                    memberName: activePaymentRequest.memberName,
                    mode: 'background',
                    createdAtIso: activePaymentRequest.requestCreatedAtIso,
                    provider: activeProvider.id,
                  });
                  const boxToneClass =
                    prepDisplay.tone === 'error'
                      ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800 text-red-900 dark:text-red-200'
                      : prepDisplay.tone === 'warning'
                        ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                        : 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800';

                  return (
                  <>
                    <div className={`p-3.5 rounded-xl border space-y-2 text-[11px] ${boxToneClass}`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-bold text-xs text-[#0E6B38] dark:text-[#6EE7A0] flex items-center gap-1.5">
                          <Smartphone className="w-3.5 h-3.5 shrink-0" />
                          <span>{prepDisplay.headline}</span>
                        </div>
                        <span className="font-mono-num text-[10px] px-2 py-0.5 rounded bg-white/80 dark:bg-[#121F17] border border-[#DCE5DC] dark:border-[#2A3D30] text-[#14231B] dark:text-[#EAF2EC]">
                          {prepDisplay.stageLabel}
                        </span>
                      </div>
                      <p className="text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
                        {prepDisplay.detail}
                      </p>
                      {wasBackgroundedDuringPay && (
                        <div className="px-2.5 py-1.5 rounded bg-white/80 dark:bg-[#121F17] border border-[#DCE5DC] dark:border-[#2A3D30] text-[10px] text-[#14231B] dark:text-[#EAF2EC]">
                          Returned to Success Allies after AllyMember / Safaricom USSD moved to foreground. Live status synced from Firestore.
                        </div>
                      )}
                      <div className="grid grid-cols-4 gap-1 pt-1 text-[10px]">
                        <div className="px-1.5 py-1 rounded bg-white/80 dark:bg-[#121F17] border border-[#DCE5DC] dark:border-[#2A3D30] font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                          1. Sent
                        </div>
                        <div
                          className={`px-1.5 py-1 rounded border font-semibold ${
                            prepDisplay.stage !== 'not_started'
                              ? 'bg-white/80 dark:bg-[#121F17] border-[#0E6B38]/40 text-[#0E6B38] dark:text-[#6EE7A0]'
                              : 'bg-white/40 dark:bg-[#121F17]/50 border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2]'
                          }`}
                        >
                          2. *334# Prep
                        </div>
                        <div
                          className={`px-1.5 py-1 rounded border font-semibold ${
                            prepDisplay.stage === 'waiting_mpesa_confirmation' ||
                            prepDisplay.stage === 'payment_confirmed'
                              ? 'bg-white/80 dark:bg-[#121F17] border-[#0E6B38]/40 text-[#0E6B38] dark:text-[#6EE7A0]'
                              : 'bg-white/40 dark:bg-[#121F17]/50 border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2]'
                          }`}
                        >
                          3. PIN Prompt
                        </div>
                        <div
                          className={`px-1.5 py-1 rounded border font-semibold ${
                            prepDisplay.isLedgerVerified
                              ? 'bg-white/80 dark:bg-[#121F17] border-[#0E6B38]/40 text-[#0E6B38] dark:text-[#6EE7A0]'
                              : 'bg-white/40 dark:bg-[#121F17]/50 border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2]'
                          }`}
                        >
                          4. SMS Verified
                        </div>
                      </div>
                      <p className="text-[10px] text-[#4B5E52] dark:text-[#9DB0A2]">
                        Request ID:{' '}
                        <span className="font-mono-num font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                          {activePaymentRequest.id}
                        </span>{' '}
                        · If Android brings AllyMember or Safaricom&apos;s *334# prompt to the foreground, your browser session is preserved and updates automatically when you return.
                      </p>
                    </div>

                    {canActionOpenRequest ? (
                      <>
                        <a
                          href={retryUri}
                          onClick={() => {
                            markExternalAppLaunchWindow(600_000);
                            if (activePaymentRequest.id) {
                              const reqId = activePaymentRequest.id;
                              const nowTs = Date.now();
                              setLocalPayStartByReqId((prev) => ({
                                ...prev,
                                [reqId]: nowTs,
                              }));
                              setPayNowMs(nowTs);
                              saveActivePaymentSession({
                                memberUid: currentUser.uid,
                                requestId: reqId,
                                startedAtMs: nowTs,
                                createdAtIso: activePaymentRequest.requestCreatedAtIso || '',
                                activeSubTab,
                                wasBackgrounded: false,
                              });
                              void updatePaymentRequestUssdStatus({
                                requestId: reqId,
                                ussdStatus: 'ussd_triggered',
                                preparationNote: '',
                              });
                            }
                          }}
                          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white font-semibold text-center"
                        >
                          <Smartphone className="w-4 h-4 shrink-0" />
                          {prepDisplay.showRetry
                            ? 'Retry *334# via AllyMember'
                            : 'Dial *334# via AllyMember'}
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                        </a>

                        <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                          Complete the transfer inside Safaricom&apos;s official M-Pesa PIN prompt on your phone.
                          Never enter or share your M-Pesa PIN on any website.
                        </p>

                        <form onSubmit={handleSubmitMpesaCode} className="space-y-2.5 pt-2 border-t border-[#DCE5DC] dark:border-[#2A3D30]">
                          <label className="block font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                            Submit M-Pesa Confirmation Code
                          </label>
                          <div className="flex flex-col sm:flex-row gap-2">
                            <input
                              required
                              minLength={4}
                              maxLength={40}
                              value={mpesaCodeDraft}
                              onChange={(e) => setMpesaCodeDraft(e.target.value.toUpperCase())}
                              placeholder="e.g. UBA4X912PQ"
                              className="flex-1 px-3 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num uppercase"
                            />
                            <button
                              type="submit"
                              disabled={payBusy || mpesaCodeDraft.trim().length < 4}
                              className="px-4 py-2.5 min-h-[44px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white font-semibold disabled:opacity-50 cursor-pointer shrink-0"
                            >
                              {payBusy ? 'Submitting...' : 'Submit Code'}
                            </button>
                          </div>
                        </form>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                          <button
                            type="button"
                            disabled={payBusy}
                            onClick={() => void handleCancelRequest(activePaymentRequest.id!)}
                            className="px-3.5 py-2 min-h-[40px] rounded-lg border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300 font-semibold hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer disabled:opacity-50"
                          >
                            Cancel Payment Request
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              clearActivePaymentSession();
                              setPayModalOpen(false);
                            }}
                            className="px-4 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] font-semibold cursor-pointer"
                          >
                            Done
                          </button>
                        </div>
                        <div className="pt-1 text-right">
                          <a
                            href="tel:*334%23"
                            onClick={() => {
                              markExternalAppLaunchWindow(600_000);
                              if (activePaymentRequest.id) {
                                const reqId = activePaymentRequest.id;
                                setLocalPayStartByReqId((prev) => ({
                                  ...prev,
                                  [reqId]: prev[reqId] || Date.now(),
                                }));
                              }
                            }}
                            className="text-[11px] underline text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#14231B] dark:hover:text-[#EAF2EC]"
                          >
                            AllyMember not installed? Manual Phone fallback (*334#)
                          </a>
                        </div>
                      </>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                        {prepDisplay.showRetry && (
                          <button
                            type="button"
                            onClick={() => {
                              clearActivePaymentSession();
                              openPaymentModal(activePaymentRequest.category);
                            }}
                            className="px-4 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white font-semibold cursor-pointer"
                          >
                            Start New Payment Request
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            clearActivePaymentSession();
                            setPayModalOpen(false);
                          }}
                          className="px-4 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] font-semibold cursor-pointer ml-auto"
                        >
                          Close
                        </button>
                      </div>
                    )}
                  </>
                  );
                })()}
              </div>
            ) : activeStandardRequest ? (
              <div className="space-y-4 text-xs">
                {(() => {
                  const reqId = activeStandardRequest.requestId || activeStandardRequest.id || '';
                  const stdDisplay = resolveStandardPaymentRequestDisplay({
                    status: activeStandardRequest.status,
                    preparationNote: activeStandardRequest.preparationNote,
                    statusReason: activeStandardRequest.statusReason,
                    mpesaCode: activeStandardRequest.mpesaCode,
                    createdAtMs: activeStandardRequest.createdAt?.toMillis?.() ?? null,
                    localStartedAtMs: reqId ? localPayStartByReqId[reqId] : undefined,
                    nowMs: payNowMs,
                  });
                  const canAction =
                    activeStandardRequest.status !== 'confirmed' &&
                    activeStandardRequest.status !== 'cancelled' &&
                    activeStandardRequest.status !== 'failed';
                  return (
                    <>
                      <div className="p-3.5 rounded-xl bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                            {activeStandardRequest.category}
                          </span>
                          <span className="px-2 py-0.5 rounded border text-[11px] font-semibold bg-white dark:bg-[#121F17] border-[#DCE5DC] dark:border-[#2A3D30]">
                            {stdDisplay.stageLabel}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Source:</span>
                          <strong className="uppercase text-[11px]">
                            {activeStandardRequest.source === 'allymember_ussd'
                              ? 'AllyMember Simulated USSD (*254*26# / #2026#)'
                              : 'Website'}
                          </strong>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Recipient Treasurer:</span>
                          <strong className="font-mono-num">
                            {activeStandardRequest.treasurerPhone}
                          </strong>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Amount:</span>
                          <strong className="font-mono-num text-sm text-[#0E6B38] dark:text-[#6EE7A0]">
                            {formatKes(activeStandardRequest.amount)}
                          </strong>
                        </div>
                      </div>

                      <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 space-y-1.5 text-[11px]">
                        <div className="font-bold text-xs text-[#0E6B38] dark:text-[#6EE7A0] flex items-center gap-1.5">
                          <Smartphone className="w-3.5 h-3.5 shrink-0" />
                          <span>{stdDisplay.headline}</span>
                        </div>
                        <p className="text-[#4B5E52] dark:text-[#9DB0A2]">{stdDisplay.detail}</p>
                        <p className="text-[10px] text-[#4B5E52] dark:text-[#9DB0A2]">
                          Request ID: <span className="font-mono-num font-semibold">{reqId}</span>
                        </p>
                      </div>

                      {canAction && (
                        <form onSubmit={handleSubmitMpesaCode} className="space-y-2.5 pt-2 border-t border-[#DCE5DC] dark:border-[#2A3D30]">
                          <label className="block font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                            Submit M-Pesa Confirmation Code
                          </label>
                          <div className="flex flex-col sm:flex-row gap-2">
                            <input
                              required
                              minLength={4}
                              maxLength={40}
                              value={mpesaCodeDraft}
                              onChange={(e) => setMpesaCodeDraft(e.target.value.toUpperCase())}
                              placeholder="e.g. UBA4X912PQ"
                              className="flex-1 px-3 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num uppercase"
                            />
                            <button
                              type="submit"
                              disabled={payBusy || mpesaCodeDraft.trim().length < 4}
                              className="px-4 py-2.5 min-h-[44px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white font-semibold disabled:opacity-50 cursor-pointer shrink-0"
                            >
                              {payBusy ? 'Submitting...' : 'Submit Code'}
                            </button>
                          </div>
                        </form>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                        {canAction && reqId && (
                          <button
                            type="button"
                            disabled={payBusy}
                            onClick={() => void handleCancelRequest(reqId)}
                            className="px-3.5 py-2 min-h-[40px] rounded-lg border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300 font-semibold hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer disabled:opacity-50"
                          >
                            Cancel Request
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            clearActivePaymentSession();
                            setPayModalOpen(false);
                          }}
                          className="px-4 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] font-semibold cursor-pointer ml-auto"
                        >
                          Close
                        </button>
                      </div>
                    </>
                  );
                })()}
              </div>
            ) : activeRequestId ? (
              <div className="space-y-4 text-xs">
                <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 space-y-2">
                  <div className="font-bold text-xs text-[#0E6B38] dark:text-[#6EE7A0] flex items-center gap-1.5">
                    <Smartphone className="w-3.5 h-3.5 shrink-0" />
                    <span>{PAYMENT_PREPARING_MESSAGE}</span>
                  </div>
                  <p className="text-[#4B5E52] dark:text-[#9DB0A2]">
                    Syncing request <span className="font-mono-num font-semibold">{activeRequestId}</span>{' '}
                    to Firestore for AllyMember (*334#). Keep this page open while the AllyMember overlay prepares your transfer.
                  </p>
                </div>
                {modalPayMeta.directUri || quickWeeklyPaymentMeta.directUri ? (
                  <a
                    href={modalPayMeta.directUri || quickWeeklyPaymentMeta.directUri}
                    onClick={() => markExternalAppLaunchWindow(600_000)}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white font-semibold text-center"
                  >
                    <Smartphone className="w-4 h-4 shrink-0" />
                    <span>Dial *334# via AllyMember</span>
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  </a>
                ) : null}
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      clearActivePaymentSession();
                      setPayModalOpen(false);
                    }}
                    className="px-4 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] font-semibold cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
