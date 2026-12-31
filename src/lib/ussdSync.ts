import {
  collection,
  collectionGroup,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from './firebase';
import {
  assessMemberLoanCapacity,
  computeLoanLivePosition,
  computeMemberFinancialSummary,
  getTodayNairobiIso,
  normalizeEffectiveGroupConfig,
  OFFICIAL_LOAN_ACTIVATION_DATE_ISO,
} from './accounting';
import { computeSavaSixMonthSmsLoanRating } from './loanScoringEngine';
import type {
  AttendanceCheckInRecord,
  ContributionRecord,
  GroupConfig,
  LedgerTransaction,
  LoanRecord,
  MinutesRecord,
  RepaymentRecord,
  UserAccount,
} from '../types/portal';

export const USSD_CODES = ['202626', '#2026#'] as const;
export type SupportedUssdCode = (typeof USSD_CODES)[number] | '*254*26#';

export const USSD_PAYMENT_CATEGORIES = [
  'Weekly Contribution',
  'Inattendance Penalty Fee',
  'Late Penalty Fee',
  'Full Loan Repayment',
  'Partial Loan Repayment',
] as const;
export type UssdPaymentCategory = (typeof USSD_PAYMENT_CATEGORIES)[number];

export const USSD_DEFAULT_WEEKLY_CONTRIBUTION_KES = 200;
export const USSD_FIXED_INATTENDANCE_PENALTY_KES = 100;
export const USSD_FIXED_LATE_PENALTY_KES = 50;
export const USSD_MAX_LOAN_HISTORY_ITEMS = 25;

export interface UssdLoanHistoryEntry {
  loanId: string;
  date: string;
  amountKes: number;
  status: string;
  balanceKes: number;
  type: 'loan' | 'repayment';
}

export interface UssdActiveLoanSnapshot {
  hasDueLoan: boolean;
  loanBalance: number;
  interestRate: number;
  repaymentPeriod: string;
  status: string;
  loanHistory: UssdLoanHistoryEntry[];
}

export interface MemberUssdProfileSummary {
  uid: string;
  memberName: string;
  memberCode: string;
  greeting: string;
  ussdCodes: string[];
  savingsBalance: number;
  remainingBalance: number;
  totalContributedKes: number;
  netFinesOwedKes: number;
  outstandingLoanKes: number;
  loanRating: string;
  loanRatingScore: number;
  loanLimit: number;
  futureEstimatedLoanLimit: number;
  isLoanProgrammeActive: boolean;
  loanActivationDateIso: string;
  loanLimitInstructions: string;
  activeLoan: UssdActiveLoanSnapshot;
  asOfDateIso: string;
}

export interface UssdTransactionLogRecord {
  txId: string;
  memberUid: string;
  memberName: string;
  category: UssdPaymentCategory;
  amountKes: number;
  defaultAmountKes: number;
  isCustomAmount: boolean;
  mpesaReference: string;
  notes: string;
  ussdCode: SupportedUssdCode;
  source: 'ally_member_ussd';
  status: 'pending_verification' | 'verified' | 'rejected';
  reviewedByUid: string;
  reviewedByName: string;
  reviewNote: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UssdLoanRequestRecord {
  reqId: string;
  memberUid: string;
  memberName: string;
  requestedAmount: number;
  loanLimitAtSubmission: number;
  repaymentPeriodMonths: number;
  interestRatePercent: number;
  purpose: string;
  ussdCode: SupportedUssdCode;
  source: 'ally_member_ussd';
  status: 'pending_committee_review' | 'approved' | 'rejected';
  loanActivationDateIso: string;
  reviewedByUid: string;
  reviewedByName: string;
  reviewNote: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

function roundKes(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

function sanitizeSafeId(raw: string, fallbackPrefix: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 96);
  if (cleaned.length >= 4) return cleaned;
  return `${fallbackPrefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function normalizeUssdCode(raw?: unknown): SupportedUssdCode {
  if (raw === '#2026#') return '#2026#';
  if (raw === '*254*26#') return '*254*26#';
  return '202626';
}

export function isLoanProgrammeOpenOnDate(asOfDateIso?: string): boolean {
  const iso = (asOfDateIso || getTodayNairobiIso()).slice(0, 10);
  return iso >= OFFICIAL_LOAN_ACTIVATION_DATE_ISO;
}

export function classifyLoanRatingStatus(params: {
  score: number;
  isLoanProgrammeActive: boolean;
}): string {
  const s = Math.max(0, Math.min(100, Math.round(params.score)));
  const tier =
    s >= 80
      ? 'Excellent'
      : s >= 65
        ? 'Good'
        : s >= 50
          ? 'Fair'
          : s >= 35
            ? 'Building'
            : 'Starter';
  return params.isLoanProgrammeActive
    ? `${tier} (${s}/100)`
    : `${tier} (${s}/100 — Pre-activation)`;
}

export function buildLoanLimitInstructions(params: {
  isLoanProgrammeActive: boolean;
  loanActivationDateIso: string;
  weeklyContributionKes: number;
  netFinesOwedKes: number;
  futureEstimatedLoanLimit: number;
  currentLoanLimit: number;
}): string {
  const weekly = Math.max(50, Math.round(params.weeklyContributionKes || USSD_DEFAULT_WEEKLY_CONTRIBUTION_KES));
  if (!params.isLoanProgrammeActive) {
    const fineHint =
      params.netFinesOwedKes > 0
        ? ` Clear your pending penalties (KES ${roundKes(params.netFinesOwedKes)}) first.`
        : '';
    return `Loans officially open on ${params.loanActivationDateIso} (1st Anniversary). Your current loan limit is KES 0. To grow your eligible limit (est. KES ${Math.round(params.futureEstimatedLoanLimit)} at launch): (1) save consistently via Weekly Contribution (KES ${weekly}+ every Monday), (2) keep 75% individual savings growing, (3) avoid late/inattendance penalties, and (4) maintain active membership tenure.${fineHint}`;
  }

  return `Current available loan limit: KES ${Math.round(params.currentLoanLimit)}. To increase it: (1) grow your verified 75% individual savings with regular Weekly Contributions (KES ${weekly}+), (2) repay active loans on time to boost your rating, and (3) clear any pending attendance or late penalties promptly.`;
}

export function buildMemberUssdProfileSummary(params: {
  member: Pick<UserAccount, 'uid' | 'displayName' | 'memberCode' | 'joinedDate'>;
  groupConfig: GroupConfig;
  transactions: LedgerTransaction[];
  contributions: ContributionRecord[];
  loans: LoanRecord[];
  repayments: RepaymentRecord[];
  attendanceRecords?: AttendanceCheckInRecord[];
  minutes?: MinutesRecord[];
  asOfDateIso?: string;
}): MemberUssdProfileSummary {
  const asOf = (params.asOfDateIso || getTodayNairobiIso()).slice(0, 10);
  const effectiveConfig = normalizeEffectiveGroupConfig(params.groupConfig, params.minutes);
  const memberName = (params.member.displayName || 'Member').trim().slice(0, 80) || 'Member';
  const memberCode = (params.member.memberCode || '').trim().slice(0, 32);

  const summary = computeMemberFinancialSummary(
    params.member.uid,
    params.transactions,
    params.contributions,
    params.loans,
    params.repayments,
    params.attendanceRecords || []
  );

  const assessment = assessMemberLoanCapacity({
    member: params.member,
    groupConfig: effectiveConfig,
    transactions: params.transactions,
    contributions: params.contributions,
    loans: params.loans,
    repayments: params.repayments,
    minutes: params.minutes,
    asOfDateIso: asOf,
  });

  // Unified SAVA 100-point credit rating (strictly ledger-only here so officers reading
  // ussdProfile/summary never see private SMS telemetry; keeps USSD and Portal aligned).
  const unifiedRating = computeSavaSixMonthSmsLoanRating({
    baseAssessment: assessment,
    smsAssessment: null,
    groupConfig: effectiveConfig,
    asOfDateIso: asOf,
  });

  // Strict business rule: loans are NOT issued before 26 October 2027 (anniversary gate).
  const isProgrammeOpen = isLoanProgrammeOpenOnDate(asOf);
  const enforcedLoanLimit =
    isProgrammeOpen && unifiedRating.loanDisbursementEnabled
      ? Math.max(0, Math.floor(unifiedRating.currentAvailableLoanLimitKes))
      : 0;

  const savingsBalance = Math.max(0, roundKes(summary.individualSavingsBalanceKes));
  const netFinesOwedKes = Math.max(0, roundKes(summary.netFinesOwedKes));
  const outstandingLoanKes = Math.max(0, roundKes(summary.outstandingLoanKes));
  const remainingBalance = Math.max(
    0,
    roundKes(savingsBalance - netFinesOwedKes - outstandingLoanKes)
  );

  // Build activeLoan object and bounded loanHistory array (with ISO dates)
  const memberLoans = params.loans
    .filter((l) => l.memberUid === params.member.uid)
    .slice()
    .sort((a, b) => {
      const aDate = a.disbursedDate || a.dueDate || '';
      const bDate = b.disbursedDate || b.dueDate || '';
      return bDate.localeCompare(aDate);
    });

  const dueLoans = memberLoans
    .map((loan) => ({
      loan,
      pos: computeLoanLivePosition({ loan, repayments: params.repayments, asOfDate: asOf }),
    }))
    .filter(
      ({ loan, pos }) =>
        (loan.status === 'disbursed' || loan.status === 'overdue') && pos.totalOutstandingKes > 0.01
    );

  const primaryDue = dueLoans[0] || null;
  const totalDueBalance = roundKes(
    dueLoans.reduce((sum, item) => sum + item.pos.totalOutstandingKes, 0)
  );

  const loanHistoryEntries: UssdLoanHistoryEntry[] = [];
  for (const loan of memberLoans) {
    const pos = computeLoanLivePosition({ loan, repayments: params.repayments, asOfDate: asOf });
    loanHistoryEntries.push({
      loanId: (loan.id || 'loan').slice(0, 64),
      date: (loan.disbursedDate || loan.dueDate || asOf).slice(0, 10),
      amountKes: roundKes(Number(loan.principalKes) || 0),
      status: String(loan.status || 'unknown').slice(0, 40),
      balanceKes: roundKes(pos.totalOutstandingKes),
      type: 'loan',
    });
  }

  const memberRepayments = params.repayments
    .filter((r) => r.memberUid === params.member.uid)
    .slice()
    .sort((a, b) => (b.repaymentDate || '').localeCompare(a.repaymentDate || ''));

  for (const rep of memberRepayments) {
    loanHistoryEntries.push({
      loanId: (rep.loanId || 'loan').slice(0, 64),
      date: (rep.repaymentDate || asOf).slice(0, 10),
      amountKes: roundKes(Number(rep.amountKes) || 0),
      status: 'repaid',
      balanceKes: 0,
      type: 'repayment',
    });
  }

  loanHistoryEntries.sort((a, b) => b.date.localeCompare(a.date));
  const boundedHistory = loanHistoryEntries.slice(0, USSD_MAX_LOAN_HISTORY_ITEMS);

  const activeLoan: UssdActiveLoanSnapshot = primaryDue
    ? {
        hasDueLoan: true,
        loanBalance: totalDueBalance,
        interestRate: Number(primaryDue.loan.interestRatePercent || effectiveConfig.loanInterestRatePercent || 3),
        repaymentPeriod:
          primaryDue.loan.proposedDurationMonths && primaryDue.loan.proposedDurationMonths > 0
            ? `${primaryDue.loan.proposedDurationMonths} month(s)`
            : primaryDue.loan.repaymentFrequency || 'monthly',
        status: primaryDue.pos.isOverdue ? 'overdue' : primaryDue.loan.status,
        loanHistory: boundedHistory,
      }
    : {
        hasDueLoan: false,
        loanBalance: 0,
        interestRate: Number(effectiveConfig.loanInterestRatePercent || 3),
        repaymentPeriod: 'N/A',
        status: isProgrammeOpen ? 'no_active_loan' : 'pre_activation',
        loanHistory: boundedHistory,
      };

  const loanRatingScore = Math.max(0, Math.min(100, Math.round(unifiedRating.combinedRatingOutOf100)));
  const loanRating = classifyLoanRatingStatus({
    score: loanRatingScore,
    isLoanProgrammeActive: isProgrammeOpen,
  });

  const loanLimitInstructions = buildLoanLimitInstructions({
    isLoanProgrammeActive: isProgrammeOpen,
    loanActivationDateIso: OFFICIAL_LOAN_ACTIVATION_DATE_ISO,
    weeklyContributionKes: effectiveConfig.weeklyContributionKes || USSD_DEFAULT_WEEKLY_CONTRIBUTION_KES,
    netFinesOwedKes,
    futureEstimatedLoanLimit: unifiedRating.futureEstimatedLoanEligibilityKes,
    currentLoanLimit: enforcedLoanLimit,
  });

  return {
    uid: params.member.uid,
    memberName,
    memberCode,
    greeting: `Dear ${memberName}, Welcome to Success Allies!`,
    ussdCodes: [...USSD_CODES],
    savingsBalance,
    remainingBalance,
    totalContributedKes: Math.max(0, roundKes(summary.totalContributedKes)),
    netFinesOwedKes,
    outstandingLoanKes,
    loanRating,
    loanRatingScore,
    loanLimit: enforcedLoanLimit,
    futureEstimatedLoanLimit: Math.max(0, Math.floor(unifiedRating.futureEstimatedLoanEligibilityKes)),
    isLoanProgrammeActive: isProgrammeOpen,
    loanActivationDateIso: OFFICIAL_LOAN_ACTIVATION_DATE_ISO,
    loanLimitInstructions,
    activeLoan,
    asOfDateIso: asOf,
  };
}

export function computeUssdSummarySignature(summary: MemberUssdProfileSummary): string {
  return JSON.stringify(summary);
}

export function validateUssdPaymentSubmission(params: {
  memberUid: string;
  memberName: string;
  category: unknown;
  amountKes?: unknown;
  mpesaReference?: unknown;
  notes?: unknown;
  ussdCode?: unknown;
  txId?: unknown;
}):
  | { ok: true; payload: Omit<UssdTransactionLogRecord, 'createdAt' | 'updatedAt'> }
  | { ok: false; error: string } {
  const category = String(params.category || '').trim() as UssdPaymentCategory;
  if (!USSD_PAYMENT_CATEGORIES.includes(category)) {
    return {
      ok: false,
      error: `Invalid payment category. Must be one of: ${USSD_PAYMENT_CATEGORIES.join(', ')}.`,
    };
  }

  let amountKes = Number(params.amountKes);
  let defaultAmountKes = 0;
  let isCustomAmount = false;

  if (category === 'Weekly Contribution') {
    defaultAmountKes = USSD_DEFAULT_WEEKLY_CONTRIBUTION_KES;
    if (params.amountKes === undefined || params.amountKes === null || params.amountKes === '') {
      amountKes = USSD_DEFAULT_WEEKLY_CONTRIBUTION_KES;
    } else if (!Number.isFinite(amountKes) || amountKes <= 0 || amountKes > 1_000_000) {
      return {
        ok: false,
        error: 'Weekly Contribution amount must be a positive number up to KES 1,000,000.',
      };
    }
    amountKes = roundKes(amountKes);
    isCustomAmount = amountKes !== USSD_DEFAULT_WEEKLY_CONTRIBUTION_KES;
  } else if (category === 'Inattendance Penalty Fee') {
    defaultAmountKes = USSD_FIXED_INATTENDANCE_PENALTY_KES;
    if (params.amountKes === undefined || params.amountKes === null || params.amountKes === '') {
      amountKes = USSD_FIXED_INATTENDANCE_PENALTY_KES;
    } else if (!Number.isFinite(amountKes) || roundKes(amountKes) !== USSD_FIXED_INATTENDANCE_PENALTY_KES) {
      return {
        ok: false,
        error: 'Inattendance Penalty Fee is strictly fixed at KES 100.',
      };
    }
    amountKes = USSD_FIXED_INATTENDANCE_PENALTY_KES;
  } else if (category === 'Late Penalty Fee') {
    defaultAmountKes = USSD_FIXED_LATE_PENALTY_KES;
    if (params.amountKes === undefined || params.amountKes === null || params.amountKes === '') {
      amountKes = USSD_FIXED_LATE_PENALTY_KES;
    } else if (!Number.isFinite(amountKes) || roundKes(amountKes) !== USSD_FIXED_LATE_PENALTY_KES) {
      return {
        ok: false,
        error: 'Late Penalty Fee is strictly fixed at KES 50.',
      };
    }
    amountKes = USSD_FIXED_LATE_PENALTY_KES;
  } else {
    // Full Loan Repayment or Partial Loan Repayment
    if (!Number.isFinite(amountKes) || amountKes <= 0 || amountKes > 1_000_000) {
      return {
        ok: false,
        error: `${category} amount must be a positive number up to KES 1,000,000.`,
      };
    }
    amountKes = roundKes(amountKes);
    isCustomAmount = true;
  }

  const mpesaReference = String(params.mpesaReference || '').trim().slice(0, 40);
  const notes = String(params.notes || '').trim().slice(0, 240);
  const memberName = (params.memberName || 'Member').trim().slice(0, 80) || 'Member';
  const txId = sanitizeSafeId(String(params.txId || ''), 'ussd_tx');

  return {
    ok: true,
    payload: {
      txId,
      memberUid: params.memberUid,
      memberName,
      category,
      amountKes,
      defaultAmountKes,
      isCustomAmount,
      mpesaReference,
      notes,
      ussdCode: normalizeUssdCode(params.ussdCode),
      source: 'ally_member_ussd',
      status: 'pending_verification',
      reviewedByUid: '',
      reviewedByName: '',
      reviewNote: '',
    },
  };
}

export function validateUssdLoanRequestSubmission(params: {
  memberUid: string;
  memberName: string;
  requestedAmount: unknown;
  loanLimit: number;
  repaymentPeriodMonths?: unknown;
  interestRatePercent?: unknown;
  purpose?: unknown;
  ussdCode?: unknown;
  reqId?: unknown;
  asOfDateIso?: string;
}):
  | { ok: true; payload: Omit<UssdLoanRequestRecord, 'createdAt' | 'updatedAt'> }
  | { ok: false; status: number; error: string } {
  const asOf = (params.asOfDateIso || getTodayNairobiIso()).slice(0, 10);
  if (!isLoanProgrammeOpenOnDate(asOf)) {
    return {
      ok: false,
      status: 403,
      error: `Loans are not yet available. Success Allies loans begin on ${OFFICIAL_LOAN_ACTIVATION_DATE_ISO} (1st Anniversary). Current loan limit is KES 0.`,
    };
  }

  const safeLimit = Math.max(0, roundKes(Number(params.loanLimit) || 0));
  if (safeLimit <= 0) {
    return {
      ok: false,
      status: 403,
      error: 'Your current available loan limit is KES 0. Continue saving weekly and keeping penalties clear to increase your limit.',
    };
  }

  const requestedAmount = roundKes(Number(params.requestedAmount));
  if (!Number.isFinite(requestedAmount) || requestedAmount <= 0) {
    return {
      ok: false,
      status: 400,
      error: 'Requested loan amount must be greater than KES 0.',
    };
  }

  if (requestedAmount > safeLimit) {
    return {
      ok: false,
      status: 400,
      error: `Requested amount (KES ${requestedAmount}) exceeds your current loan limit (KES ${safeLimit}).`,
    };
  }

  const rawMonths = Number(params.repaymentPeriodMonths);
  const repaymentPeriodMonths =
    Number.isFinite(rawMonths) && rawMonths >= 1 && rawMonths <= 12 ? Math.round(rawMonths) : 3;

  const rawRate = Number(params.interestRatePercent);
  const interestRatePercent =
    Number.isFinite(rawRate) && rawRate >= 0 && rawRate <= 20 ? roundKes(rawRate) : 3;

  const purpose = String(params.purpose || 'AllyMember USSD Loan Request').trim().slice(0, 240);
  const memberName = (params.memberName || 'Member').trim().slice(0, 80) || 'Member';
  const reqId = sanitizeSafeId(String(params.reqId || ''), 'ussd_loan');

  return {
    ok: true,
    payload: {
      reqId,
      memberUid: params.memberUid,
      memberName,
      requestedAmount,
      loanLimitAtSubmission: safeLimit,
      repaymentPeriodMonths,
      interestRatePercent,
      purpose: purpose || 'AllyMember USSD Loan Request',
      ussdCode: normalizeUssdCode(params.ussdCode),
      source: 'ally_member_ussd',
      status: 'pending_committee_review',
      loanActivationDateIso: OFFICIAL_LOAN_ACTIVATION_DATE_ISO,
      reviewedByUid: '',
      reviewedByName: '',
      reviewNote: '',
    },
  };
}

/**
 * Writes the authenticated member's real-time USSD profile snapshot to
 * users/{uid}/ussdProfile/summary for instant reading by the AllyMember Android app.
 */
export async function syncMemberUssdSummaryToFirestore(
  uid: string,
  summary: MemberUssdProfileSummary
): Promise<void> {
  if (!uid || summary.uid !== uid) return;
  await setDoc(doc(db, 'users', uid, 'ussdProfile', 'summary'), {
    ...summary,
    updatedAt: serverTimestamp(),
  });
}

/**
 * Logs a background USSD payment initiated from AllyMember into
 * users/{uid}/ussdTransactions/{txId}.
 */
export async function submitUssdTransactionLog(params: {
  memberUid: string;
  memberName: string;
  category: UssdPaymentCategory;
  amountKes?: number;
  mpesaReference?: string;
  notes?: string;
  ussdCode?: SupportedUssdCode;
  txId?: string;
}): Promise<{ ok: true; txId: string } | { ok: false; error: string }> {
  const checked = validateUssdPaymentSubmission(params);
  if (!checked.ok) return checked;
  await setDoc(doc(db, 'users', params.memberUid, 'ussdTransactions', checked.payload.txId), {
    ...checked.payload,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return { ok: true, txId: checked.payload.txId };
}

/**
 * Logs a background USSD loan request initiated from AllyMember into
 * users/{uid}/ussdLoanRequests/{reqId}. Enforces the 26 Oct 2027 gate and <= loanLimit.
 */
export async function submitUssdLoanRequest(params: {
  memberUid: string;
  memberName: string;
  requestedAmount: number;
  loanLimit: number;
  repaymentPeriodMonths?: number;
  interestRatePercent?: number;
  purpose?: string;
  ussdCode?: SupportedUssdCode;
  reqId?: string;
}): Promise<{ ok: true; reqId: string } | { ok: false; error: string }> {
  const checked = validateUssdLoanRequestSubmission(params);
  if (!checked.ok) return { ok: false, error: checked.error };
  await setDoc(doc(db, 'users', params.memberUid, 'ussdLoanRequests', checked.payload.reqId), {
    ...checked.payload,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return { ok: true, reqId: checked.payload.reqId };
}

// Real-time Firestore listener helpers (additive, reusable by companion clients or future views)
export function subscribeToMemberUssdSummary(
  uid: string,
  onData: (summary: MemberUssdProfileSummary | null) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'users', uid, 'ussdProfile', 'summary'),
    (snap) => {
      onData(snap.exists() ? (snap.data() as MemberUssdProfileSummary) : null);
    },
    (err) => onError?.(err)
  );
}

export function subscribeToMemberUssdTransactions(
  uid: string,
  onData: (items: UssdTransactionLogRecord[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'users', uid, 'ussdTransactions'), where('memberUid', '==', uid)),
    (snap) => onData(snap.docs.map((d) => d.data() as UssdTransactionLogRecord)),
    (err) => onError?.(err)
  );
}

export function subscribeToMemberUssdLoanRequests(
  uid: string,
  onData: (items: UssdLoanRequestRecord[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'users', uid, 'ussdLoanRequests'), where('memberUid', '==', uid)),
    (snap) => onData(snap.docs.map((d) => d.data() as UssdLoanRequestRecord)),
    (err) => onError?.(err)
  );
}

export function subscribeToAllUssdTransactionsForCommittee(
  onData: (items: UssdTransactionLogRecord[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    collectionGroup(db, 'ussdTransactions'),
    (snap) => onData(snap.docs.map((d) => d.data() as UssdTransactionLogRecord)),
    (err) => onError?.(err)
  );
}

export function subscribeToAllUssdLoanRequestsForCommittee(
  onData: (items: UssdLoanRequestRecord[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    collectionGroup(db, 'ussdLoanRequests'),
    (snap) => onData(snap.docs.map((d) => d.data() as UssdLoanRequestRecord)),
    (err) => onError?.(err)
  );
}
