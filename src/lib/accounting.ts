import type {
  AttendanceCheckInRecord,
  AuditLogRecord,
  ContributionRecord,
  DigitalReceipt,
  FraudAlertSeverity,
  GroupConfig,
  LedgerTransaction,
  LoanRecord,
  MinutesRecord,
  RepaymentFrequency,
  RepaymentIncomeSource,
  RepaymentRecord,
  UserAccount,
} from '../types/portal';

export const REPAYMENT_INCOME_SOURCES: RepaymentIncomeSource[] = [
  'Family support',
  'HELB upkeep',
  'Small business income',
  'Casual work',
  'Other',
];

export const REPAYMENT_FREQUENCIES: Array<{ value: RepaymentFrequency; label: string; periodsPerMonth: number; approxDaysPerPeriod: number }> = [
  { value: 'weekly', label: 'Weekly', periodsPerMonth: 4.3333, approxDaysPerPeriod: 7 },
  { value: 'biweekly', label: 'Every 2 Weeks (Bi-weekly)', periodsPerMonth: 2.1667, approxDaysPerPeriod: 14 },
  { value: 'monthly', label: 'Monthly', periodsPerMonth: 1, approxDaysPerPeriod: 30 },
];

export const CONFIRMED_INAUGURAL_DATE_ISO = '2026-10-26';
export const OFFICIAL_GROUP_START_DATE_ISO = '2027-01-04';
export const OFFICIAL_LOAN_ACTIVATION_DATE_ISO = '2027-10-26';

export const WAITING_PERIOD_POLICY_MESSAGE =
  'Thank you for your interest in a Success Allies loan. According to our group policy, loan eligibility will begin only after the group has completed one full year of operation and the individual member has also completed one full year of membership (official loan programme activation: 26 October 2027). You may continue building your savings and contribution history while waiting for eligibility.';

/**
 * Normalizes group policy defaults and upgrades empty or legacy '2026-01-05' placeholders
 * to the official launch date ('2027-01-04'). Explicit dates (including '2027-01-04') are preserved.
 */
export function normalizeEffectiveGroupConfig(
  config: GroupConfig,
  _minutes?: MinutesRecord[]
): GroupConfig & { startDateCorrectedFromLegacy: boolean } {
  const isLegacyPlaceholder =
    !config.groupStartDate || config.groupStartDate === '2026-01-05';

  const effectiveStartDate = isLegacyPlaceholder
    ? OFFICIAL_GROUP_START_DATE_ISO
    : config.groupStartDate;

  const effectiveRate =
    Number.isFinite(config.loanInterestRatePercent) && config.loanInterestRatePercent > 0
      ? config.loanInterestRatePercent
      : 3;

  const parsedActivation = parseIsoDateParts(config.loanActivationDateIso);
  const effectiveActivationDate = parsedActivation
    ? config.loanActivationDateIso!.trim().slice(0, 10)
    : OFFICIAL_LOAN_ACTIVATION_DATE_ISO;

  return {
    ...config,
    groupStartDate: effectiveStartDate,
    loanActivationDateIso: effectiveActivationDate,
    loanActivationChangeReason: config.loanActivationChangeReason || '',
    loanEligibilityMonths: config.loanEligibilityMonths > 0 ? config.loanEligibilityMonths : 12,
    loanInterestConfigured: true,
    loanInterestRatePercent: effectiveRate,
    loanCalculationMethod:
      config.loanCalculationMethod || `${effectiveRate}% per month simple reducing balance`,
    provisionalLoanSavingsMultiplier:
      typeof config.provisionalLoanSavingsMultiplier === 'number' &&
      config.provisionalLoanSavingsMultiplier >= 0
        ? config.provisionalLoanSavingsMultiplier
        : 1,
    formallyApprovedLoanCeilingKes:
      typeof config.formallyApprovedLoanCeilingKes === 'number' &&
      config.formallyApprovedLoanCeilingKes >= 0
        ? config.formallyApprovedLoanCeilingKes
        : 0,
    startDateCorrectedFromLegacy: isLegacyPlaceholder && config.groupStartDate === '2026-01-05',
  };
}

export function parseIsoDateParts(iso?: string): { year: number; month: number; day: number } | null {
  if (!iso) return null;
  const match = iso.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

export function addCalendarMonthsIso(iso: string, months: number): string {
  const p = parseIsoDateParts(iso);
  if (!p) return iso;
  const totalMonths = (p.year * 12 + (p.month - 1)) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  const maxDayInMonth = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  const clampedDay = Math.min(p.day, maxDayInMonth);
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

export function daysBetweenIso(fromIso: string, toIso: string): number {
  const a = parseIsoDateParts(fromIso);
  const b = parseIsoDateParts(toIso);
  if (!a || !b) return 0;
  const msA = Date.UTC(a.year, a.month - 1, a.day);
  const msB = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((msB - msA) / 86400000);
}

export function completedCalendarMonthsBetween(startIso?: string, asOfIso?: string): number | null {
  const start = parseIsoDateParts(startIso);
  const end = parseIsoDateParts(asOfIso);
  if (!start || !end) return null;
  let months = (end.year - start.year) * 12 + (end.month - start.month);
  if (end.day < start.day) {
    months -= 1;
  }
  return Math.max(0, months);
}

/**
 * Simple 3% per month reducing-balance accrued interest engine.
 * - Interest accrues ONLY on remaining unpaid principal over elapsed days (30 days = 1 month).
 * - Unpaid interest is NEVER compounded into principal.
 * - Repaid principal immediately stops accruing future interest.
 */
export function accrueSimpleReducingBalanceInterest(params: {
  principalKes: number;
  disbursedDate: string;
  monthlyRatePercent: number;
  repayments: RepaymentRecord[];
  asOfDate: string;
}): {
  accruedInterestTotalKes: number;
  principalRepaidKes: number;
  interestRepaidKes: number;
  remainingPrincipalKes: number;
  remainingInterestKes: number;
  totalOutstandingKes: number;
} {
  const principal = Math.max(0, Number(params.principalKes) || 0);
  const rate = Math.max(0, Number(params.monthlyRatePercent) || 0);
  const startIso = params.disbursedDate || params.asOfDate;
  const endIso = params.asOfDate >= startIso ? params.asOfDate : startIso;

  const sortedRepayments = [...params.repayments].sort((a, b) =>
    a.repaymentDate.localeCompare(b.repaymentDate)
  );

  let currentPrincipal = principal;
  let cursorDate = startIso;
  let accruedInterest = 0;
  let principalRepaid = 0;
  let interestRepaid = 0;

  for (const rep of sortedRepayments) {
    const repDate = rep.repaymentDate || cursorDate;
    if (repDate > cursorDate && currentPrincipal > 0) {
      const elapsedDays = Math.max(0, daysBetweenIso(cursorDate, repDate));
      accruedInterest += currentPrincipal * (rate / 100) * (elapsedDays / 30);
      cursorDate = repDate;
    }
    const pPaid = Math.max(0, Number(rep.principalPortionKes) || 0);
    const iPaid = Math.max(0, Number(rep.interestPortionKes) || 0);
    principalRepaid += pPaid;
    interestRepaid += iPaid;
    currentPrincipal = Math.max(0, principal - principalRepaid);
  }

  if (endIso > cursorDate && currentPrincipal > 0) {
    const elapsedDays = Math.max(0, daysBetweenIso(cursorDate, endIso));
    accruedInterest += currentPrincipal * (rate / 100) * (elapsedDays / 30);
  }

  const roundedAccrued = Math.round(accruedInterest * 100) / 100;
  const remainingPrincipal = Math.max(0, Math.round((principal - principalRepaid) * 100) / 100);
  const remainingInterest = Math.max(
    0,
    Math.round((roundedAccrued - interestRepaid) * 100) / 100
  );
  const totalOutstanding = Math.round((remainingPrincipal + remainingInterest) * 100) / 100;

  return {
    accruedInterestTotalKes: roundedAccrued,
    principalRepaidKes: Math.round(principalRepaid * 100) / 100,
    interestRepaidKes: Math.round(interestRepaid * 100) / 100,
    remainingPrincipalKes: remainingPrincipal,
    remainingInterestKes: remainingInterest,
    totalOutstandingKes: totalOutstanding,
  };
}

export interface LoanLivePosition {
  originalPrincipalKes: number;
  accruedInterestToDateKes: number;
  principalRepaidKes: number;
  interestRepaidKes: number;
  totalRepaidKes: number;
  remainingPrincipalKes: number;
  remainingInterestKes: number;
  totalOutstandingKes: number;
  isFullyRepaid: boolean;
  isClearancePending: boolean;
  nextDueDate: string;
  nextInstallmentKes: number;
  isOverdue: boolean;
  daysPastDue: number;
  dueReminderKind: 'upcoming_3_days' | 'due_today' | 'overdue' | null;
}

export function computeLoanLivePosition(params: {
  loan: LoanRecord;
  repayments: RepaymentRecord[];
  asOfDate?: string;
}): LoanLivePosition {
  const { loan } = params;
  const asOf = params.asOfDate || new Date().toISOString().slice(0, 10);
  const loanRepayments = params.repayments.filter((r) => r.loanId === loan.id);

  const accrued = accrueSimpleReducingBalanceInterest({
    principalKes: loan.principalKes,
    disbursedDate: loan.disbursedDate || loan.dueDate || asOf,
    monthlyRatePercent: loan.interestRatePercent || 3,
    repayments: loanRepayments,
    asOfDate:
      loan.status === 'cleared' || loan.status === 'repaid' || loan.status === 'repaid_clearance_pending'
        ? loan.clearanceDate ||
          loanRepayments.map((r) => r.repaymentDate).sort().slice(-1)[0] ||
          asOf
        : asOf,
  });

  const isActiveLifecycle =
    loan.status === 'disbursed' ||
    loan.status === 'overdue' ||
    loan.status === 'repaid_clearance_pending' ||
    loan.status === 'repaid' ||
    loan.status === 'cleared';

  const isFullyRepaid =
    isActiveLifecycle &&
    accrued.remainingPrincipalKes <= 0.01 &&
    accrued.remainingInterestKes <= 0.01;

  const isClearancePending =
    loan.status === 'repaid_clearance_pending' ||
    (loan.status === 'repaid' && !loan.clearanceCertificateId) ||
    ((loan.status === 'disbursed' || loan.status === 'overdue') && isFullyRepaid);

  const nextDue = loan.nextDueDate || loan.dueDate || '';
  const hasOutstanding = (loan.status === 'disbursed' || loan.status === 'overdue') && accrued.totalOutstandingKes > 0.01;

  let isOverdue = false;
  let daysPastDue = 0;
  let dueReminderKind: LoanLivePosition['dueReminderKind'] = null;

  if (hasOutstanding && nextDue) {
    const deltaDays = daysBetweenIso(asOf, nextDue); // positive if due date is in future
    if (deltaDays < 0 || loan.status === 'overdue') {
      isOverdue = true;
      daysPastDue = Math.max(1, Math.abs(deltaDays));
      dueReminderKind = 'overdue';
    } else if (deltaDays === 0) {
      dueReminderKind = 'due_today';
    } else if (deltaDays <= 3) {
      dueReminderKind = 'upcoming_3_days';
    }
  } else if (loan.status === 'overdue' && hasOutstanding) {
    isOverdue = true;
    daysPastDue = 1;
    dueReminderKind = 'overdue';
  }

  const nextInstallmentKes =
    accrued.totalOutstandingKes <= 0
      ? 0
      : Math.min(
          accrued.totalOutstandingKes,
          loan.nextInstallmentKes || loan.proposedInstallmentKes || accrued.totalOutstandingKes
        );

  return {
    originalPrincipalKes: loan.principalKes,
    accruedInterestToDateKes: accrued.accruedInterestTotalKes,
    principalRepaidKes: accrued.principalRepaidKes,
    interestRepaidKes: accrued.interestRepaidKes,
    totalRepaidKes: Math.round((accrued.principalRepaidKes + accrued.interestRepaidKes) * 100) / 100,
    remainingPrincipalKes: accrued.remainingPrincipalKes,
    remainingInterestKes: accrued.remainingInterestKes,
    totalOutstandingKes: accrued.totalOutstandingKes,
    isFullyRepaid,
    isClearancePending,
    nextDueDate: nextDue,
    nextInstallmentKes: Math.round(nextInstallmentKes * 100) / 100,
    isOverdue,
    daysPastDue,
    dueReminderKind,
  };
}

export interface ReducingBalanceScheduleRow {
  period: number;
  label: string;
  beginningPrincipalKes: number;
  interestKes: number;
  principalPaidKes: number;
  installmentKes: number;
  endingPrincipalKes: number;
}

export interface LoanRepaymentSimulation {
  principalKes: number;
  monthlyRatePercent: number;
  frequency: RepaymentFrequency;
  installmentKes: number;
  firstMonthInterestKes: number;
  firstPeriodInterestKes: number;
  isAffordable: boolean;
  affordabilityFlag: 'affordable' | 'tight' | 'unaffordable_review_required';
  estimatedPeriods: number;
  estimatedDurationMonths: number;
  estimatedTotalInterestKes: number;
  estimatedTotalRepaymentKes: number;
  estimatedPayoffDateIso: string;
  calculationMethod: string;
  warningMessage: string;
  schedule: ReducingBalanceScheduleRow[];
}

export function simulateReducingBalanceSchedule(params: {
  principalKes: number;
  monthlyRatePercent: number;
  installmentKes: number;
  frequency: RepaymentFrequency;
  declaredMonthlyCapacityKes?: number;
  startDateIso?: string;
}): LoanRepaymentSimulation {
  const principal = Math.max(0, Number(params.principalKes) || 0);
  const monthlyRate = Math.max(0, Number(params.monthlyRatePercent) || 3);
  const freqMeta =
    REPAYMENT_FREQUENCIES.find((f) => f.value === params.frequency) || REPAYMENT_FREQUENCIES[2];

  const firstMonthInterest = Math.round(principal * (monthlyRate / 100) * 100) / 100;
  const periodRate = (monthlyRate / 100) * (freqMeta.approxDaysPerPeriod / 30);
  const firstPeriodInterest = Math.round(principal * periodRate * 100) / 100;

  const rawInstallment = Math.max(0, Number(params.installmentKes) || 0);
  const monthlyEquivalentPayment = rawInstallment * freqMeta.periodsPerMonth;

  const isNegativeAmortizing =
    principal > 0 && (rawInstallment <= firstPeriodInterest || monthlyEquivalentPayment <= firstMonthInterest);

  const methodText = `${monthlyRate}% per month simple reducing balance on remaining outstanding principal (unpaid interest does not compound)`;

  if (principal <= 0 || rawInstallment <= 0 || isNegativeAmortizing) {
    return {
      principalKes: principal,
      monthlyRatePercent: monthlyRate,
      frequency: params.frequency,
      installmentKes: rawInstallment,
      firstMonthInterestKes: firstMonthInterest,
      firstPeriodInterestKes: firstPeriodInterest,
      isAffordable: false,
      affordabilityFlag: 'unaffordable_review_required',
      estimatedPeriods: 0,
      estimatedDurationMonths: 0,
      estimatedTotalInterestKes: 0,
      estimatedTotalRepaymentKes: 0,
      estimatedPayoffDateIso: '',
      calculationMethod: methodText,
      warningMessage:
        principal > 0
          ? `Proposed payment (${formatKes(rawInstallment)} / ${freqMeta.label.toLowerCase()}) does not exceed first-period interest (${formatKes(firstPeriodInterest)}). Principal would not reduce. Flagged for Treasurer & Chairperson review.`
          : 'Enter a positive loan amount and proposed repayment to preview the reducing-balance schedule.',
      schedule: [],
    };
  }

  const maxPeriods = freqMeta.value === 'weekly' ? 260 : freqMeta.value === 'biweekly' ? 130 : 60;
  const schedule: ReducingBalanceScheduleRow[] = [];
  let balance = principal;
  let totalInterest = 0;
  let totalPaid = 0;
  let period = 0;

  while (balance > 0.01 && period < maxPeriods) {
    period += 1;
    const interest = Math.round(balance * periodRate * 100) / 100;
    const maxPayNeeded = Math.round((balance + interest) * 100) / 100;
    const actualInstallment = Math.min(rawInstallment, maxPayNeeded);
    const principalPaid = Math.max(0, Math.round((actualInstallment - interest) * 100) / 100);
    const endingBalance = Math.max(0, Math.round((balance - principalPaid) * 100) / 100);

    totalInterest += interest;
    totalPaid += actualInstallment;

    if (schedule.length < 36) {
      schedule.push({
        period,
        label:
          freqMeta.value === 'weekly'
            ? `Week ${period}`
            : freqMeta.value === 'biweekly'
              ? `Period ${period} (2 wks)`
              : `Month ${period}`,
        beginningPrincipalKes: Math.round(balance * 100) / 100,
        interestKes: interest,
        principalPaidKes: principalPaid,
        installmentKes: Math.round(actualInstallment * 100) / 100,
        endingPrincipalKes: endingBalance,
      });
    }

    balance = endingBalance;
  }

  const estimatedMonths = Math.max(
    1,
    Math.round(((period * freqMeta.approxDaysPerPeriod) / 30) * 10) / 10
  );

  const exceedsDeclaredCapacity =
    typeof params.declaredMonthlyCapacityKes === 'number' &&
    params.declaredMonthlyCapacityKes > 0 &&
    monthlyEquivalentPayment > params.declaredMonthlyCapacityKes * 1.15;

  const isLongHorizonOrTight =
    balance > 0.01 || exceedsDeclaredCapacity || estimatedMonths > 24;

  const affordabilityFlag: LoanRepaymentSimulation['affordabilityFlag'] =
    balance > 0.01 || exceedsDeclaredCapacity
      ? 'unaffordable_review_required'
      : isLongHorizonOrTight
        ? 'tight'
        : 'affordable';

  const warningMessage =
    affordabilityFlag === 'unaffordable_review_required'
      ? exceedsDeclaredCapacity
        ? `Proposed schedule (~${formatKes(Math.round(monthlyEquivalentPayment))}/month) exceeds declared monthly repayment capacity (${formatKes(params.declaredMonthlyCapacityKes || 0)}). Flagged for officer review and amendment.`
        : 'Loan would exceed 60 months to clear at this instalment. Flagged for Treasurer & Chairperson review.'
      : affordabilityFlag === 'tight'
        ? `Repayment horizon (~${estimatedMonths} months) is extended; officers may advise on an amended schedule.`
        : '';

  const baseIso = parseIsoDateParts(params.startDateIso || getTodayNairobiIso());
  const estimatedPayoffDateIso = baseIso
    ? new Date(
        Date.UTC(baseIso.year, baseIso.month - 1, baseIso.day) +
          Math.round(period * freqMeta.approxDaysPerPeriod) * 86400000
      )
        .toISOString()
        .slice(0, 10)
    : '';

  return {
    principalKes: principal,
    monthlyRatePercent: monthlyRate,
    frequency: params.frequency,
    installmentKes: rawInstallment,
    firstMonthInterestKes: firstMonthInterest,
    firstPeriodInterestKes: firstPeriodInterest,
    isAffordable: affordabilityFlag !== 'unaffordable_review_required',
    affordabilityFlag,
    estimatedPeriods: period,
    estimatedDurationMonths: estimatedMonths,
    estimatedTotalInterestKes: Math.round(totalInterest * 100) / 100,
    estimatedTotalRepaymentKes: Math.round(totalPaid * 100) / 100,
    estimatedPayoffDateIso,
    calculationMethod: methodText,
    warningMessage,
    schedule,
  };
}

export interface SavaLoanRatingBreakdown {
  totalScore: number;
  isPreliminaryLabel: string;
  consistencyScore: number; // max 35
  savingsScore: number; // max 25
  repaymentScore: number; // max 30
  tenureScore: number; // max 10
  hasPriorLoanHistory: boolean;
  repaymentHistoryLabel: string;
  explanation: string;
}

export interface MemberLoanAssessment {
  memberUid: string;
  memberName: string;
  joinedDate: string;
  groupStartDate: string;
  eligible: boolean;
  waitingPeriodMessage: string;
  eligibilityNote: string;
  groupMonthsCompleted: number;
  memberMonthsCompleted: number;
  groupAnniversaryIso: string;
  memberAnniversaryIso: string;
  effectiveEligibilityDateIso: string;
  daysRemainingUntilEligible: number;
  verifiedIndividualSavingsKes: number;
  totalPostedContributionsCount: number;
  totalPostedContributedKes: number;
  netPenaltiesOwedKes: number;
  outstandingLoanKes: number;
  availableUncommittedLendingFundsKes: number;
  provisionalSavingsMultiplier: number;
  savingsBasedMaxKes: number;
  affordabilityBasedMaxKes: number;
  formallyApprovedCeilingKes: number;
  recommendedCeilingKes: number;
  currentAvailableLoanLimitKes: number;
  loanActivationDateIso: string;
  isLoanProgrammeActive: boolean;
  ceilingDisclaimer: string;
  rating: SavaLoanRatingBreakdown;
}

export function evaluateLoanEligibility(
  groupConfig: GroupConfig,
  memberJoinedDate?: string,
  asOfDateIso?: string
): {
  eligible: boolean;
  monthsActive: number;
  groupMonthsCompleted: number;
  memberMonthsCompleted: number;
  groupAnniversaryIso: string;
  memberAnniversaryIso: string;
  effectiveEligibilityDateIso: string;
  loanActivationDateIso: string;
  isLoanProgrammeActive: boolean;
  daysRemaining: number;
  note: string;
  waitingPeriodMessage: string;
} {
  const effectiveConfig = normalizeEffectiveGroupConfig(groupConfig);
  const asOf = (asOfDateIso || getTodayNairobiIso()).slice(0, 10);
  const required = effectiveConfig.loanEligibilityMonths || 12;
  const loanActivationDateIso =
    effectiveConfig.loanActivationDateIso || OFFICIAL_LOAN_ACTIVATION_DATE_ISO;
  const isLoanProgrammeActive = asOf >= loanActivationDateIso;

  const groupStart = effectiveConfig.groupStartDate || OFFICIAL_GROUP_START_DATE_ISO;
  const effectiveMemberStart =
    memberJoinedDate && memberJoinedDate > groupStart
      ? memberJoinedDate
      : memberJoinedDate
        ? groupStart
        : undefined;
  const groupMonths = completedCalendarMonthsBetween(groupStart, asOf);
  const memberMonths = completedCalendarMonthsBetween(effectiveMemberStart, asOf);

  const groupAnniversaryIso = addCalendarMonthsIso(groupStart, required);
  const memberAnniversaryIso = effectiveMemberStart
    ? addCalendarMonthsIso(effectiveMemberStart, required)
    : groupAnniversaryIso;

  const effectiveEligibilityDateIso =
    effectiveMemberStart && memberAnniversaryIso > groupAnniversaryIso
      ? memberAnniversaryIso
      : groupAnniversaryIso;

  const overallUnlockIso =
    effectiveEligibilityDateIso > loanActivationDateIso
      ? effectiveEligibilityDateIso
      : loanActivationDateIso;

  if (groupMonths === null) {
    return {
      eligible: false,
      monthsActive: 0,
      groupMonthsCompleted: 0,
      memberMonthsCompleted: 0,
      groupAnniversaryIso,
      memberAnniversaryIso,
      effectiveEligibilityDateIso,
      loanActivationDateIso,
      isLoanProgrammeActive,
      daysRemaining: Math.max(0, daysBetweenIso(asOf, overallUnlockIso)),
      note: `Loan programme activates on ${loanActivationDateIso}. Requires ${required} full months of group operation and ${required} full months of member tenure before loan eligibility.`,
      waitingPeriodMessage: WAITING_PERIOD_POLICY_MESSAGE,
    };
  }

  if (memberMonths === null) {
    return {
      eligible: false,
      monthsActive: groupMonths,
      groupMonthsCompleted: groupMonths,
      memberMonthsCompleted: 0,
      groupAnniversaryIso,
      memberAnniversaryIso: 'Pending join date',
      effectiveEligibilityDateIso: groupAnniversaryIso,
      loanActivationDateIso,
      isLoanProgrammeActive,
      daysRemaining: Math.max(0, daysBetweenIso(asOf, overallUnlockIso)),
      note: `Group completed ${groupMonths}/${required} months (anniversary ${groupAnniversaryIso}; official programme activation ${loanActivationDateIso}). Member join date must also be confirmed to complete 1 full year.`,
      waitingPeriodMessage: WAITING_PERIOD_POLICY_MESSAGE,
    };
  }

  const effectiveMonths = Math.min(groupMonths, memberMonths);
  const eligible =
    isLoanProgrammeActive &&
    groupMonths >= required &&
    memberMonths >= required &&
    asOf >= overallUnlockIso;
  const daysRemaining = eligible ? 0 : Math.max(0, daysBetweenIso(asOf, overallUnlockIso));
  const memberTenureBasis = effectiveMemberStart || groupStart;

  return {
    eligible,
    monthsActive: effectiveMonths,
    groupMonthsCompleted: groupMonths,
    memberMonthsCompleted: memberMonths,
    groupAnniversaryIso,
    memberAnniversaryIso,
    effectiveEligibilityDateIso,
    loanActivationDateIso,
    isLoanProgrammeActive,
    daysRemaining,
    note: eligible
      ? `Eligibility met on ${overallUnlockIso} (Group: ${groupMonths} mos since ${groupStart}; Member: ${memberMonths} mos since ${memberTenureBasis}).`
      : !isLoanProgrammeActive
        ? `Loan disbursements begin on ${loanActivationDateIso} (${Math.max(0, daysBetweenIso(asOf, loanActivationDateIso))} day(s) remaining). Current available loan limit: KSh 0.00.`
        : `Not yet eligible (${daysRemaining} day(s) left until ${overallUnlockIso}). Group: ${groupMonths}/${required} mos since ${groupStart}; Member: ${memberMonths}/${required} mos since ${memberTenureBasis}.`,
    waitingPeriodMessage: eligible ? '' : WAITING_PERIOD_POLICY_MESSAGE,
  };
}

export function assessMemberLoanCapacity(params: {
  member: Pick<UserAccount, 'uid' | 'displayName' | 'joinedDate'>;
  groupConfig: GroupConfig;
  transactions: LedgerTransaction[];
  contributions: ContributionRecord[];
  loans: LoanRecord[];
  repayments: RepaymentRecord[];
  minutes?: MinutesRecord[];
  declaredMonthlyCapacityKes?: number;
  asOfDateIso?: string;
}): MemberLoanAssessment {
  const effectiveConfig = normalizeEffectiveGroupConfig(params.groupConfig, params.minutes);
  const asOf = (params.asOfDateIso || getTodayNairobiIso()).slice(0, 10);
  const elig = evaluateLoanEligibility(effectiveConfig, params.member.joinedDate, asOf);

  const memberSummary = computeMemberFinancialSummary(
    params.member.uid,
    params.transactions,
    params.contributions,
    params.loans,
    params.repayments
  );
  const groupRep = computeGroupFinancialReport(
    params.transactions,
    params.loans,
    params.repayments,
    undefined,
    undefined,
    params.contributions
  );

  // Verified 75% Individual Savings only (never 25% growth, never unposted deposits)
  const verifiedSavings = Math.max(0, memberSummary.individualSavingsBalanceKes);
  const netPenaltiesOwed = Math.max(
    0,
    memberSummary.penaltiesAssessedKes - memberSummary.penaltiesPaidKes
  );

  // Available uncommitted lending funds: cash pool + growth + interest - principal already out - approved awaiting payout
  const disbursedPrincipalOut = params.loans
    .filter((l) => l.status === 'disbursed' || l.status === 'overdue')
    .reduce((sum, l) => {
      const pos = computeLoanLivePosition({ loan: l, repayments: params.repayments, asOfDate: asOf });
      return sum + pos.remainingPrincipalKes;
    }, 0);
  const approvedCommittedNotDisbursed = params.loans
    .filter((l) => l.status === 'approved')
    .reduce((sum, l) => sum + (Number(l.principalKes) || 0), 0);

  const grossLoanablePool =
    groupRep.totalIndividualSavingsPoolKes +
    groupRep.totalGroupGrowthFundKes +
    groupRep.totalInterestIncomeKes +
    groupRep.totalPenaltyIncomeKes -
    groupRep.totalGroupExpensesKes;

  const availableUncommittedFunds = Math.max(
    0,
    Math.round((grossLoanablePool - disbursedPrincipalOut - approvedCommittedNotDisbursed) * 100) /
      100
  );

  // 1. Contribution Consistency (35 points)
  const memberStartIso =
    params.member.joinedDate && params.member.joinedDate > effectiveConfig.groupStartDate
      ? params.member.joinedDate
      : effectiveConfig.groupStartDate;
  const elapsedWeeks =
    asOf < effectiveConfig.groupStartDate
      ? 0
      : Math.max(1, Math.floor(Math.max(0, daysBetweenIso(memberStartIso, asOf)) / 7) + 1);
  const expectedCumulative = elapsedWeeks * Math.max(1, effectiveConfig.weeklyContributionKes || 200);
  const contributionRatio = Math.min(
    1,
    expectedCumulative > 0 ? memberSummary.totalContributedKes / expectedCumulative : 0
  );
  const consistencyScore = Math.round(contributionRatio * 35);

  // 2. Savings Behaviour (25 points) — rewards positive verified individual savings & low net penalties
  const savingsTargetBaseline = Math.max(
    1,
    expectedCumulative * ((effectiveConfig.savingsPercentage || 75) / 100)
  );
  const savingsFillRatio = Math.min(1, verifiedSavings / savingsTargetBaseline);
  const penaltyDeduction = netPenaltiesOwed > 0 ? Math.min(6, Math.ceil(netPenaltiesOwed / 100) * 2) : 0;
  const savingsScore = Math.max(0, Math.round(savingsFillRatio * 25) - penaltyDeduction);

  // 3. Repayment History (30 points) — Neutral baseline if no previous loans
  const priorLoans = params.loans.filter(
    (l) =>
      l.memberUid === params.member.uid &&
      (l.status === 'disbursed' ||
        l.status === 'overdue' ||
        l.status === 'repaid' ||
        l.status === 'repaid_clearance_pending' ||
        l.status === 'cleared')
  );
  const hasPriorLoanHistory = priorLoans.length > 0;
  let repaymentScore = 20; // neutral fair baseline (never penalizes first-time applicants)
  let repaymentHistoryLabel = 'No previous loan history (neutral baseline: 20/30)';

  if (hasPriorLoanHistory) {
    const overdueCount = priorLoans.filter((l) => {
      if (l.status === 'overdue') return true;
      const pos = computeLoanLivePosition({ loan: l, repayments: params.repayments, asOfDate: asOf });
      return pos.isOverdue;
    }).length;
    const clearedCount = priorLoans.filter(
      (l) => l.status === 'cleared' || l.status === 'repaid' || l.status === 'repaid_clearance_pending'
    ).length;
    const unapprovedRecovery = priorLoans.some((l) => l.recoveryStatus === 'executed');

    if (overdueCount > 0 || unapprovedRecovery) {
      repaymentScore = Math.max(6, 22 - overdueCount * 10 - (unapprovedRecovery ? 6 : 0));
      repaymentHistoryLabel = `${overdueCount} overdue or recovery-assisted loan(s) recorded`;
    } else if (clearedCount > 0) {
      repaymentScore = Math.min(30, 24 + clearedCount * 3);
      repaymentHistoryLabel = `${clearedCount} loan(s) repaid/cleared in good standing`;
    } else {
      repaymentScore = 22;
      repaymentHistoryLabel = `${priorLoans.length} active loan(s) currently servicing on time`;
    }
  }

  // 4. Membership Tenure (10 points)
  const requiredMonths = Math.max(1, effectiveConfig.loanEligibilityMonths || 12);
  const tenureScore = Math.min(10, Math.round((elig.memberMonthsCompleted / requiredMonths) * 10));

  const totalScore = Math.max(
    0,
    Math.min(100, consistencyScore + savingsScore + repaymentScore + tenureScore)
  );

  const rating: SavaLoanRatingBreakdown = {
    totalScore,
    isPreliminaryLabel:
      'Preliminary SAVA assessment score (configurable; pending formal group approval)',
    consistencyScore,
    savingsScore,
    repaymentScore,
    tenureScore,
    hasPriorLoanHistory,
    repaymentHistoryLabel,
    explanation: `Consistency ${consistencyScore}/35 + Savings ${savingsScore}/25 + Repayment ${repaymentScore}/30 (${hasPriorLoanHistory ? repaymentHistoryLabel : 'No previous loan history'}) + Tenure ${tenureScore}/10 = ${totalScore}/100.`,
  };

  const multiplier = effectiveConfig.provisionalLoanSavingsMultiplier ?? 1;
  const savingsBasedMaxKes = Math.max(0, Math.floor(verifiedSavings * multiplier));

  // If member declares monthly repayment capacity, estimate sustainable 12-month amortization ceiling safely
  const declaredMonthly = Math.max(0, Number(params.declaredMonthlyCapacityKes) || 0);
  const rateFrac = (effectiveConfig.loanInterestRatePercent || 3) / 100;
  // Rough affordable principal over up to 12 months at simple reducing balance (~principal*(1/12 + 0.65*rate) <= capacity)
  const affordabilityBasedMaxKes =
    declaredMonthly > 0
      ? Math.max(0, Math.floor(declaredMonthly / (1 / 12 + 0.65 * rateFrac)))
      : savingsBasedMaxKes;

  const formallyApprovedCeilingKes = effectiveConfig.formallyApprovedLoanCeilingKes || 0;
  const remainingIndividualExposureCapKes = Math.max(
    0,
    Math.floor(savingsBasedMaxKes - memberSummary.outstandingLoanKes)
  );

  const candidateCaps = [
    savingsBasedMaxKes,
    availableUncommittedFunds,
    remainingIndividualExposureCapKes,
    ...(declaredMonthly > 0 ? [affordabilityBasedMaxKes] : []),
    ...(formallyApprovedCeilingKes > 0 ? [formallyApprovedCeilingKes] : []),
  ];

  const recommendedCeilingKes = Math.max(0, Math.floor(Math.min(...candidateCaps)));
  const currentAvailableLoanLimitKes = elig.eligible ? recommendedCeilingKes : 0;

  return {
    memberUid: params.member.uid,
    memberName: params.member.displayName,
    joinedDate: params.member.joinedDate || 'Not set',
    groupStartDate: effectiveConfig.groupStartDate,
    eligible: elig.eligible,
    waitingPeriodMessage: elig.waitingPeriodMessage,
    eligibilityNote: elig.note,
    groupMonthsCompleted: elig.groupMonthsCompleted,
    memberMonthsCompleted: elig.memberMonthsCompleted,
    groupAnniversaryIso: elig.groupAnniversaryIso,
    memberAnniversaryIso: elig.memberAnniversaryIso,
    effectiveEligibilityDateIso: elig.effectiveEligibilityDateIso,
    daysRemainingUntilEligible: elig.daysRemaining,
    verifiedIndividualSavingsKes: verifiedSavings,
    totalPostedContributionsCount: memberSummary.postedContributionCount,
    totalPostedContributedKes: memberSummary.totalContributedKes,
    netPenaltiesOwedKes: netPenaltiesOwed,
    outstandingLoanKes: memberSummary.outstandingLoanKes,
    availableUncommittedLendingFundsKes: availableUncommittedFunds,
    provisionalSavingsMultiplier: multiplier,
    savingsBasedMaxKes,
    affordabilityBasedMaxKes,
    formallyApprovedCeilingKes,
    recommendedCeilingKes,
    currentAvailableLoanLimitKes,
    loanActivationDateIso: elig.loanActivationDateIso,
    isLoanProgrammeActive: elig.isLoanProgrammeActive,
    ceilingDisclaimer: `${elig.isLoanProgrammeActive ? 'Active' : `Pre-activation simulation (current limit KSh 0.00 until ${elig.loanActivationDateIso})`}: 5-ceiling cap uses min of ${multiplier}x verified individual savings (${formatKes(savingsBasedMaxKes)}), affordability, available uncommitted funds (${formatKes(availableUncommittedFunds)}), remaining individual exposure (${formatKes(remainingIndividualExposureCapKes)})${formallyApprovedCeilingKes > 0 ? `, and approved policy cap (${formatKes(formallyApprovedCeilingKes)})` : ''}.`,
    rating,
  };
}

export function formatKes(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `KSh ${safe.toLocaleString('en-KE', {
    minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

const PORTAL_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const PORTAL_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

export function formatPortalDateEat(isoOrDate?: string): string {
  const raw = (isoOrDate || '').trim();
  if (!raw) return 'Date TBD';
  const parts = parseIsoDateParts(raw);
  if (!parts) return raw;
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  if (Number.isNaN(d.getTime())) return raw;
  const weekday = PORTAL_WEEKDAYS[d.getUTCDay()];
  const month = PORTAL_MONTHS[d.getUTCMonth()];
  return `${weekday}, ${parts.day} ${month} ${parts.year}`;
}

export function formatPortalDateTimeEat(isoOrDate?: string, timeStr?: string): string {
  const dateLabel = formatPortalDateEat(isoOrDate);
  const cleanedTime = (timeStr || '').trim();
  if (!cleanedTime) return dateLabel;
  const hasEat = /\bEAT\b/i.test(cleanedTime);
  const normalizedTime = hasEat ? cleanedTime : `${cleanedTime} EAT`;
  return dateLabel === 'Date TBD' ? normalizedTime : `${dateLabel} · ${normalizedTime}`;
}

export function calculateContributionSplit(
  totalAmountKes: number,
  growthPercentage: number,
  _savingsPercentage: number
): { growthAllocationKes: number; savingsAllocationKes: number } {
  const safeTotal = Math.max(0, Math.round(totalAmountKes * 100) / 100);
  const growth = Math.round(safeTotal * (growthPercentage / 100) * 100) / 100;
  const savings = Math.round((safeTotal - growth) * 100) / 100;
  return {
    growthAllocationKes: growth,
    savingsAllocationKes: savings,
  };
}

export interface MemberFinancialSummary {
  individualSavingsBalanceKes: number;
  totalContributedKes: number;
  growthAllocatedFromMemberKes: number;
  penaltiesAssessedKes: number;
  penaltiesPaidKes: number;
  netFinesOwedKes: number;
  assessedPenaltiesCount: number;
  unpaidPenaltiesCount: number;
  activeLoanPrincipalKes: number;
  totalRepaidPrincipalKes: number;
  totalRepaidInterestKes: number;
  outstandingLoanKes: number;
  postedContributionCount: number;
}

export function computeMemberFinancialSummary(
  memberUid: string,
  transactions: LedgerTransaction[],
  contributions: ContributionRecord[],
  loans: LoanRecord[],
  repayments: RepaymentRecord[],
  attendanceRecords: AttendanceCheckInRecord[] = []
): MemberFinancialSummary {
  const reversedOrigIds = new Set(
    transactions.filter((t) => t.status === 'reversed' && t.id).map((t) => t.id!)
  );
  const postedTx = transactions.filter(
    (t) =>
      t.memberUid === memberUid &&
      t.status === 'posted' &&
      !(t.type === 'reversal' && t.reversalOfId && reversedOrigIds.has(t.reversalOfId))
  );

  let individualSavingsBalanceKes = 0;
  let penaltiesAssessedKes = 0;
  let penaltiesPaidKes = 0;
  const postedDebitTxIds = new Set<string>();
  const postedFineCreditRefs = new Set<string>();

  for (const tx of postedTx) {
    if (tx.id) postedDebitTxIds.add(tx.id);
    if (tx.fundCategory === 'individual_savings') {
      individualSavingsBalanceKes += tx.direction === 'credit' ? tx.amountKes : -tx.amountKes;
    }
    if (tx.type === 'penalty_absence' || tx.type === 'penalty_late' || tx.type === 'fine') {
      if (tx.direction === 'debit') {
        penaltiesAssessedKes += tx.amountKes;
      } else {
        penaltiesPaidKes += tx.amountKes;
        if (tx.referenceNumber) postedFineCreditRefs.add(tx.referenceNumber.trim().toUpperCase());
        if (tx.receiptNumber) postedFineCreditRefs.add(tx.receiptNumber.trim().toUpperCase());
      }
    }
  }

  // Reconcile confirmed attendance penalties and cleared attendance fine statuses
  let clearedWithDistinctRefKes = 0;
  let clearedUnlinkedRefKes = 0;
  for (const att of attendanceRecords) {
    if (att.memberUid !== memberUid) continue;
    const penaltyAmount = Number(att.penaltyKes) || 0;
    if (att.chairDecision !== 'penalty_accepted' || penaltyAmount <= 0) continue;

    // If Chairperson confirmed a penalty on attendance without a corresponding posted debit tx, count it as assessed
    const linkedTxId = (att.penaltyTxId || '').trim();
    const hasDebitTx = Boolean(linkedTxId && postedDebitTxIds.has(linkedTxId));
    if (!hasDebitTx) {
      penaltiesAssessedKes += penaltyAmount;
    }

    const isCleared = att.finePaid === true || att.paid === true || att.fineStatus === 'paid';
    if (isCleared) {
      const attRef = (att.paidReferenceCode || '').trim().toUpperCase();
      const attRcpt = (att.paidReceiptNumber || '').trim().toUpperCase();
      const matchedExistingCreditTx =
        (attRef && postedFineCreditRefs.has(attRef)) ||
        (attRcpt && postedFineCreditRefs.has(attRcpt));
      if (!matchedExistingCreditTx) {
        if (attRef || attRcpt) {
          clearedWithDistinctRefKes += penaltyAmount;
        } else {
          clearedUnlinkedRefKes += penaltyAmount;
        }
      }
    }
  }

  penaltiesPaidKes = Math.max(penaltiesPaidKes + clearedWithDistinctRefKes, clearedUnlinkedRefKes + clearedWithDistinctRefKes);

  const postedContributions = contributions.filter(
    (c) => c.memberUid === memberUid && c.status === 'posted'
  );

  const normalizeKey = (val?: string): string => (val || '').trim().toUpperCase();
  const contribKeys = new Set<string>();
  const savingsTxKeys = new Set<string>();
  const txSavingsRefCheck = new Set<string>();

  for (const tx of postedTx) {
    if (tx.direction === 'credit' && tx.fundCategory === 'individual_savings') {
      const rcp = normalizeKey(tx.receiptNumber);
      const ref = normalizeKey(tx.referenceNumber);
      if (rcp) txSavingsRefCheck.add(rcp);
      if (ref) txSavingsRefCheck.add(ref);
    }
  }

  let totalContributedKes = 0;
  let growthAllocatedFromMemberKes = 0;
  const depositBatchKeys = new Set<string>();

  for (const c of postedContributions) {
    totalContributedKes += c.totalAmountKes;
    growthAllocatedFromMemberKes += c.growthAllocationKes;
    const rcp = normalizeKey(c.receiptNumber);
    const ref = normalizeKey(c.referenceCode);
    if (rcp) contribKeys.add(rcp);
    if (ref) contribKeys.add(ref);
    depositBatchKeys.add(rcp || ref || c.id || `c_${depositBatchKeys.size}`);

    // Fallback reconciliation: if a posted contribution record lacks its companion
    // contribution_savings ledger row, still credit the member's Individual Savings.
    const hasMatchingSavingsTx =
      (rcp && txSavingsRefCheck.has(rcp)) || (ref && txSavingsRefCheck.has(ref));
    if (!hasMatchingSavingsTx && c.savingsAllocationKes > 0) {
      individualSavingsBalanceKes += c.savingsAllocationKes;
    }
  }

  // Include standalone savings / growth / top-up deposits (e.g. direct individual_savings,
  // group_growth, or approved "Other" deposits) so Overview totals match Receipts & Statements.
  for (const tx of postedTx) {
    if (tx.direction !== 'credit') continue;
    if (tx.fundCategory !== 'individual_savings' && tx.fundCategory !== 'group_growth') continue;
    if (
      tx.type !== 'contribution_savings' &&
      tx.type !== 'contribution_growth' &&
      tx.type !== 'adjustment'
    ) {
      continue;
    }
    const rcp = normalizeKey(tx.receiptNumber);
    const ref = normalizeKey(tx.referenceNumber);
    const matchedContrib = (rcp && contribKeys.has(rcp)) || (ref && contribKeys.has(ref));
    if (matchedContrib) continue;

    if (rcp) savingsTxKeys.add(rcp);
    if (ref) savingsTxKeys.add(ref);
    totalContributedKes += tx.amountKes;
    if (tx.fundCategory === 'group_growth') {
      growthAllocatedFromMemberKes += tx.amountKes;
    }
    depositBatchKeys.add(rcp || ref || tx.id || `tx_${depositBatchKeys.size}`);
  }

  const activeOrHistoricalLoans = loans.filter(
    (l) =>
      l.memberUid === memberUid &&
      (l.status === 'disbursed' ||
        l.status === 'overdue' ||
        l.status === 'repaid' ||
        l.status === 'repaid_clearance_pending' ||
        l.status === 'cleared')
  );
  const activeLoanPrincipalKes = activeOrHistoricalLoans.reduce((acc, l) => acc + l.principalKes, 0);

  const memberRepayments = repayments.filter((r) => r.memberUid === memberUid);
  const totalRepaidPrincipalKes = memberRepayments.reduce(
    (acc, r) => acc + r.principalPortionKes,
    0
  );
  const totalRepaidInterestKes = memberRepayments.reduce(
    (acc, r) => acc + r.interestPortionKes,
    0
  );

  const asOf = getTodayNairobiIso();
  const outstandingLoanKes = activeOrHistoricalLoans.reduce((acc, l) => {
    const pos = computeLoanLivePosition({ loan: l, repayments, asOfDate: asOf });
    return acc + pos.totalOutstandingKes;
  }, 0);

  const netFinesOwed = Math.max(0, Math.round((penaltiesAssessedKes - penaltiesPaidKes) * 100) / 100);

  // Compute unsettled penalty count accurately (FIFO deduction against unlinked penalty credits)
  const acceptedAttendancePenalties = attendanceRecords
    .filter((att) => att.memberUid === memberUid && att.chairDecision === 'penalty_accepted' && (Number(att.penaltyKes) || 0) > 0)
    .sort((a, b) => (a.weekDate || '').localeCompare(b.weekDate || ''));
  const assessedPenaltyDebitTxs = postedTx.filter(
    (tx) =>
      tx.direction === 'debit' &&
      (tx.type === 'penalty_absence' || tx.type === 'penalty_late' || tx.type === 'fine')
  );
  const assessedPenaltiesCount = Math.max(
    acceptedAttendancePenalties.length,
    assessedPenaltyDebitTxs.length
  );

  let unpaidPenaltiesCount = 0;
  if (netFinesOwed > 0) {
    if (acceptedAttendancePenalties.length > 0) {
      let unlinkedPaidPool = Math.max(
        0,
        penaltiesPaidKes -
          acceptedAttendancePenalties
            .filter((att) => att.finePaid === true || att.paid === true || att.fineStatus === 'paid')
            .reduce((sum, att) => sum + (Number(att.penaltyKes) || 0), 0)
      );
      for (const att of acceptedAttendancePenalties) {
        const isDocCleared = att.finePaid === true || att.paid === true || att.fineStatus === 'paid';
        if (isDocCleared) continue;
        const amt = Number(att.penaltyKes) || 0;
        if (unlinkedPaidPool >= amt && amt > 0) {
          unlinkedPaidPool -= amt;
        } else {
          unpaidPenaltiesCount += 1;
        }
      }
      // Account for any standalone penalty debit tx beyond attendance records
      const extraDebitCount = Math.max(0, assessedPenaltyDebitTxs.length - acceptedAttendancePenalties.length);
      unpaidPenaltiesCount += extraDebitCount;
    } else {
      // Fallback: count remaining unpaid standalone debit transactions FIFO
      let remainingCredits = penaltiesPaidKes;
      const sortedDebits = [...assessedPenaltyDebitTxs].sort((a, b) =>
        (a.transactionDate || '').localeCompare(b.transactionDate || '')
      );
      for (const d of sortedDebits) {
        if (remainingCredits >= d.amountKes && d.amountKes > 0) {
          remainingCredits -= d.amountKes;
        } else {
          unpaidPenaltiesCount += 1;
        }
      }
    }
    if (unpaidPenaltiesCount === 0) {
      unpaidPenaltiesCount = 1;
    }
  }

  return {
    individualSavingsBalanceKes: Math.round(individualSavingsBalanceKes * 100) / 100,
    totalContributedKes: Math.round(totalContributedKes * 100) / 100,
    growthAllocatedFromMemberKes: Math.round(growthAllocatedFromMemberKes * 100) / 100,
    penaltiesAssessedKes: Math.round(penaltiesAssessedKes * 100) / 100,
    penaltiesPaidKes: Math.round(penaltiesPaidKes * 100) / 100,
    netFinesOwedKes: netFinesOwed,
    assessedPenaltiesCount,
    unpaidPenaltiesCount,
    activeLoanPrincipalKes: Math.round(activeLoanPrincipalKes * 100) / 100,
    totalRepaidPrincipalKes: Math.round(totalRepaidPrincipalKes * 100) / 100,
    totalRepaidInterestKes: Math.round(totalRepaidInterestKes * 100) / 100,
    outstandingLoanKes: Math.round(outstandingLoanKes * 100) / 100,
    postedContributionCount: Math.max(postedContributions.length, depositBatchKeys.size),
  };
}

export interface GroupFinancialReport {
  openingBalanceKes: number;
  periodCreditsKes: number;
  periodDebitsKes: number;
  closingBalanceKes: number;
  totalIndividualSavingsPoolKes: number;
  totalGroupGrowthFundKes: number;
  manualMshwariHoldingsKes: number;
  totalOutstandingLoansKes: number;
  availableUncommittedLendingFundsKes: number;
  totalPenaltyIncomeKes: number;
  totalInterestIncomeKes: number;
  totalGroupExpensesKes: number;
  filteredTransactions: LedgerTransaction[];
}

export function computeGroupFinancialReport(
  transactions: LedgerTransaction[],
  loans: LoanRecord[],
  repayments: RepaymentRecord[],
  startDate?: string,
  endDate?: string,
  contributions: ContributionRecord[] = []
): GroupFinancialReport {
  const reversedOrigIds = new Set(
    transactions.filter((t) => t.status === 'reversed' && t.id).map((t) => t.id!)
  );
  const posted = transactions
    .filter((t) => t.status === 'posted')
    .sort((a, b) => a.transactionDate.localeCompare(b.transactionDate));

  const isShadowReversal = (tx: LedgerTransaction): boolean =>
    tx.type === 'reversal' && Boolean(tx.reversalOfId) && reversedOrigIds.has(tx.reversalOfId);

  const isCashFlowTx = (tx: LedgerTransaction): boolean => {
    if (isShadowReversal(tx)) return false;
    if (tx.fundCategory === 'mshwari_holding' || tx.fundCategory === 'loan_receivable') {
      return false;
    }
    if (tx.fundCategory === 'penalty_income' && tx.direction === 'debit') {
      return false;
    }
    return true;
  };

  const netEffect = (tx: LedgerTransaction): number => {
    if (!isCashFlowTx(tx)) {
      return 0;
    }
    return tx.direction === 'credit' ? tx.amountKes : -tx.amountKes;
  };

  let openingBalanceKes = 0;
  let periodCreditsKes = 0;
  let periodDebitsKes = 0;

  let totalIndividualSavingsPoolKes = 0;
  let totalGroupGrowthFundKes = 0;
  let manualMshwariHoldingsKes = 0;
  let totalPenaltyIncomeKes = 0;
  let totalInterestIncomeKes = 0;
  let totalGroupExpensesKes = 0;

  const filteredTransactions: LedgerTransaction[] = [];
  const normKey = (val?: string) => (val || '').trim().toUpperCase();
  const savingsTxKeysByMember = new Set<string>();
  const growthTxKeysByMember = new Set<string>();

  for (const tx of posted) {
    const shadowRev = isShadowReversal(tx);
    if (!shadowRev) {
      const mRcp = normKey(tx.receiptNumber);
      const mRef = normKey(tx.referenceNumber);
      if (tx.fundCategory === 'individual_savings') {
        totalIndividualSavingsPoolKes += tx.direction === 'credit' ? tx.amountKes : -tx.amountKes;
        if (tx.direction === 'credit') {
          if (mRcp) savingsTxKeysByMember.add(`${tx.memberUid}|${mRcp}`);
          if (mRef) savingsTxKeysByMember.add(`${tx.memberUid}|${mRef}`);
        }
      } else if (tx.fundCategory === 'group_growth') {
        totalGroupGrowthFundKes += tx.direction === 'credit' ? tx.amountKes : -tx.amountKes;
        if (tx.direction === 'credit') {
          if (mRcp) growthTxKeysByMember.add(`${tx.memberUid}|${mRcp}`);
          if (mRef) growthTxKeysByMember.add(`${tx.memberUid}|${mRef}`);
        }
      } else if (tx.fundCategory === 'mshwari_holding') {
        manualMshwariHoldingsKes += tx.direction === 'credit' ? tx.amountKes : -tx.amountKes;
      } else if (tx.fundCategory === 'penalty_income') {
        if (tx.direction === 'credit') {
          totalPenaltyIncomeKes += tx.amountKes;
        }
      } else if (tx.fundCategory === 'interest_income') {
        totalInterestIncomeKes += tx.direction === 'credit' ? tx.amountKes : -tx.amountKes;
      } else if (tx.fundCategory === 'expense') {
        totalGroupExpensesKes += tx.direction === 'debit' ? tx.amountKes : -tx.amountKes;
      }
    }

    const txDate = tx.transactionDate;
    if (startDate && txDate < startDate) {
      openingBalanceKes += netEffect(tx);
      continue;
    }
    if (endDate && txDate > endDate) {
      continue;
    }

    filteredTransactions.push(tx);
    if (isCashFlowTx(tx)) {
      if (tx.direction === 'credit') {
        periodCreditsKes += tx.amountKes;
      } else {
        periodDebitsKes += tx.amountKes;
      }
    }
  }

  // Fallback reconciliation: include any posted contributions missing companion ledger tx rows
  for (const c of contributions) {
    if (c.status !== 'posted') continue;
    const mRcp = normKey(c.receiptNumber);
    const mRef = normKey(c.referenceCode);
    const hasSavingsTx =
      (mRcp && savingsTxKeysByMember.has(`${c.memberUid}|${mRcp}`)) ||
      (mRef && savingsTxKeysByMember.has(`${c.memberUid}|${mRef}`));
    const hasGrowthTx =
      (mRcp && growthTxKeysByMember.has(`${c.memberUid}|${mRcp}`)) ||
      (mRef && growthTxKeysByMember.has(`${c.memberUid}|${mRef}`));

    let unlinkedDelta = 0;
    if (!hasSavingsTx && c.savingsAllocationKes > 0) {
      totalIndividualSavingsPoolKes += c.savingsAllocationKes;
      unlinkedDelta += c.savingsAllocationKes;
    }
    if (!hasGrowthTx && c.growthAllocationKes > 0) {
      totalGroupGrowthFundKes += c.growthAllocationKes;
      unlinkedDelta += c.growthAllocationKes;
    }
    if (unlinkedDelta > 0) {
      if (startDate && c.weekDate < startDate) {
        openingBalanceKes += unlinkedDelta;
      } else if (!endDate || c.weekDate <= endDate) {
        periodCreditsKes += unlinkedDelta;
      }
    }
  }

  const closingBalanceKes = openingBalanceKes + periodCreditsKes - periodDebitsKes;

  const asOf = getTodayNairobiIso();
  const activeLoans = loans.filter(
    (l) =>
      l.status === 'disbursed' ||
      l.status === 'overdue' ||
      l.status === 'repaid' ||
      l.status === 'repaid_clearance_pending' ||
      l.status === 'cleared'
  );
  const totalOutstandingLoansKes = activeLoans.reduce((acc, l) => {
    const pos = computeLoanLivePosition({ loan: l, repayments, asOfDate: asOf });
    return acc + pos.totalOutstandingKes;
  }, 0);

  const disbursedPrincipalOut = loans
    .filter((l) => l.status === 'disbursed' || l.status === 'overdue')
    .reduce((sum, l) => {
      const pos = computeLoanLivePosition({ loan: l, repayments, asOfDate: asOf });
      return sum + pos.remainingPrincipalKes;
    }, 0);
  const approvedCommittedNotDisbursed = loans
    .filter((l) => l.status === 'approved')
    .reduce((sum, l) => sum + (Number(l.principalKes) || 0), 0);
  const grossLoanablePool =
    totalIndividualSavingsPoolKes +
    totalGroupGrowthFundKes +
    totalInterestIncomeKes +
    totalPenaltyIncomeKes -
    totalGroupExpensesKes;
  const availableUncommittedLendingFundsKes = Math.max(
    0,
    Math.round((grossLoanablePool - disbursedPrincipalOut - approvedCommittedNotDisbursed) * 100) /
      100
  );

  return {
    openingBalanceKes: Math.round(openingBalanceKes * 100) / 100,
    periodCreditsKes: Math.round(periodCreditsKes * 100) / 100,
    periodDebitsKes: Math.round(periodDebitsKes * 100) / 100,
    closingBalanceKes: Math.round(closingBalanceKes * 100) / 100,
    totalIndividualSavingsPoolKes: Math.round(totalIndividualSavingsPoolKes * 100) / 100,
    totalGroupGrowthFundKes: Math.round(totalGroupGrowthFundKes * 100) / 100,
    manualMshwariHoldingsKes: Math.round(manualMshwariHoldingsKes * 100) / 100,
    totalOutstandingLoansKes: Math.round(totalOutstandingLoansKes * 100) / 100,
    availableUncommittedLendingFundsKes,
    totalPenaltyIncomeKes: Math.round(totalPenaltyIncomeKes * 100) / 100,
    totalInterestIncomeKes: Math.round(totalInterestIncomeKes * 100) / 100,
    totalGroupExpensesKes: Math.round(totalGroupExpensesKes * 100) / 100,
    filteredTransactions,
  };
}

let _localReceiptCounter = 184;

export function generateReceiptNumber(): string {
  const y = new Date().getFullYear();
  _localReceiptCounter += 1;
  const seq = String(_localReceiptCounter).padStart(6, '0');
  return `SA-${y}-${seq}`;
}

export function generateClearanceCertificateNumber(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `SA-LCC-${y}${m}${d}-${rand}`;
}

export function getTodayNairobiIso(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Nairobi',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export interface WeeklyContributionStatus {
  weekNumber: number;
  weekStartIso: string;
  paidThisWeekKes: number;
  totalPostedKes: number;
  expectedToDateKes: number;
  behindKes: number;
  paidThisWeek: boolean;
}

export function getWeekInfo(groupStartDate: string): {
  weekNumber: number;
  weekStartIso: string;
} {
  const MS_PER_WEEK = 604800000;
  const resolvedStart =
    !groupStartDate || groupStartDate === '2026-01-05'
      ? OFFICIAL_GROUP_START_DATE_ISO
      : groupStartDate;
  const startMs = new Date(`${resolvedStart}T00:00:00`).getTime();
  const todayMs = new Date(`${getTodayNairobiIso()}T00:00:00`).getTime();
  if (Number.isNaN(startMs)) {
    return { weekNumber: 1, weekStartIso: resolvedStart || getTodayNairobiIso() };
  }
  if (todayMs < startMs) {
    return { weekNumber: 0, weekStartIso: resolvedStart };
  }
  const weekNumber = Math.max(1, Math.floor((todayMs - startMs) / MS_PER_WEEK) + 1);
  const weekStartIso = new Date(startMs + (weekNumber - 1) * MS_PER_WEEK)
    .toISOString()
    .slice(0, 10);
  return { weekNumber, weekStartIso };
}

export function getUnlinkedContributionTransactions(
  memberUid: string,
  contributions: ContributionRecord[],
  transactions: LedgerTransaction[]
): LedgerTransaction[] {
  const normKey = (val?: string) => (val || '').trim().toUpperCase();
  const contribKeys = new Set<string>();
  for (const c of contributions) {
    if (c.memberUid !== memberUid || c.status !== 'posted') continue;
    const rcp = normKey(c.receiptNumber);
    const ref = normKey(c.referenceCode);
    if (rcp) contribKeys.add(rcp);
    if (ref) contribKeys.add(ref);
  }
  return transactions.filter((tx) => {
    if (tx.memberUid !== memberUid || tx.status !== 'posted' || tx.direction !== 'credit') {
      return false;
    }
    if (tx.fundCategory !== 'individual_savings' && tx.fundCategory !== 'group_growth') {
      return false;
    }
    if (
      tx.type !== 'contribution_savings' &&
      tx.type !== 'contribution_growth' &&
      tx.type !== 'adjustment'
    ) {
      return false;
    }
    const rcp = normKey(tx.receiptNumber);
    const ref = normKey(tx.referenceNumber);
    return !((rcp && contribKeys.has(rcp)) || (ref && contribKeys.has(ref)));
  });
}

export function computeWeeklyContributionStatus(
  memberUid: string,
  contributions: ContributionRecord[],
  groupConfig: GroupConfig,
  transactions: LedgerTransaction[] = []
): WeeklyContributionStatus {
  const effectiveConfig = normalizeEffectiveGroupConfig(groupConfig);
  const { weekNumber, weekStartIso } = getWeekInfo(effectiveConfig.groupStartDate);
  const weeklyTarget = Math.max(1, effectiveConfig.weeklyContributionKes || 200);
  const posted = contributions.filter(
    (c) => c.memberUid === memberUid && c.status === 'posted'
  );
  const standaloneDeposits = getUnlinkedContributionTransactions(
    memberUid,
    contributions,
    transactions
  );

  let totalPostedKes = 0;
  let paidThisWeekKes = 0;
  for (const c of posted) {
    totalPostedKes += c.totalAmountKes;
    if (c.weekDate >= weekStartIso) {
      paidThisWeekKes += c.totalAmountKes;
    }
  }
  for (const tx of standaloneDeposits) {
    totalPostedKes += tx.amountKes;
    if (tx.transactionDate >= weekStartIso) {
      paidThisWeekKes += tx.amountKes;
    }
  }

  const expectedToDateKes = weekNumber <= 0 ? 0 : weekNumber * weeklyTarget;
  const behindKes = Math.max(0, expectedToDateKes - totalPostedKes);

  return {
    weekNumber,
    weekStartIso,
    paidThisWeekKes,
    totalPostedKes,
    expectedToDateKes,
    behindKes,
    paidThisWeek: paidThisWeekKes >= weeklyTarget,
  };
}

export interface MemberContributionComplianceSummary extends WeeklyContributionStatus {
  weeklyTargetKes: number;
  thisWeekRemainingKes: number;
  thisWeekProgressPercent: number;
  aheadKes: number;
  compliancePercent: number;
  weeksFullyCovered: number;
  postedCount: number;
  lastPaidDate: string;
  standing: 'ahead' | 'on_track' | 'due_this_week' | 'behind';
  standingLabel: string;
}

export function computeMemberContributionCompliance(
  memberUid: string,
  contributions: ContributionRecord[],
  groupConfig: GroupConfig,
  transactions: LedgerTransaction[] = []
): MemberContributionComplianceSummary {
  const effectiveConfig = normalizeEffectiveGroupConfig(groupConfig);
  const weeklyTargetKes = Math.max(1, effectiveConfig.weeklyContributionKes || 200);
  const weeklyStatus = computeWeeklyContributionStatus(
    memberUid,
    contributions,
    effectiveConfig,
    transactions
  );
  const posted = contributions
    .filter((c) => c.memberUid === memberUid && c.status === 'posted')
    .sort((a, b) => (b.weekDate || '').localeCompare(a.weekDate || ''));
  const standaloneDeposits = getUnlinkedContributionTransactions(
    memberUid,
    contributions,
    transactions
  );
  const uniqueDepositKeys = new Set<string>();
  let latestDate = posted[0]?.weekDate || '';
  for (const c of posted) {
    const k = (c.receiptNumber || c.referenceCode || c.id || '').trim().toUpperCase();
    uniqueDepositKeys.add(k || `c_${uniqueDepositKeys.size}`);
    if (c.weekDate && c.weekDate > latestDate) latestDate = c.weekDate;
  }
  for (const tx of standaloneDeposits) {
    const k = (tx.receiptNumber || tx.referenceNumber || tx.id || '').trim().toUpperCase();
    uniqueDepositKeys.add(k || `tx_${uniqueDepositKeys.size}`);
    if (tx.transactionDate && tx.transactionDate > latestDate) latestDate = tx.transactionDate;
  }

  const thisWeekRemainingKes = Math.max(0, weeklyTargetKes - weeklyStatus.paidThisWeekKes);
  const thisWeekProgressPercent = Math.min(
    100,
    Math.round((weeklyStatus.paidThisWeekKes / weeklyTargetKes) * 100)
  );
  const aheadKes = Math.max(0, weeklyStatus.totalPostedKes - weeklyStatus.expectedToDateKes);
  const isPreLaunch = weeklyStatus.weekNumber <= 0;
  const compliancePercent = isPreLaunch
    ? 0
    : Math.min(
        100,
        Math.round(
          (weeklyStatus.totalPostedKes / Math.max(1, weeklyStatus.expectedToDateKes)) * 100
        )
      );
  const weeksFullyCovered = Math.floor(weeklyStatus.totalPostedKes / weeklyTargetKes);

  let standing: MemberContributionComplianceSummary['standing'] = 'on_track';
  let standingLabel = isPreLaunch
    ? `Starts ${weeklyStatus.weekStartIso}`
    : 'Up to Date · Target Met';
  if (isPreLaunch) {
    if (aheadKes > 0) {
      standing = 'ahead';
      standingLabel = `Ahead by ${formatKes(aheadKes)} (Starts ${weeklyStatus.weekStartIso})`;
    }
  } else if (weeklyStatus.behindKes > 0) {
    if (!weeklyStatus.paidThisWeek && weeklyStatus.behindKes <= thisWeekRemainingKes) {
      standing = 'due_this_week';
      standingLabel = `Week ${weeklyStatus.weekNumber} Due (${formatKes(thisWeekRemainingKes)} remaining)`;
    } else {
      standing = 'behind';
      standingLabel = `Behind Target by ${formatKes(weeklyStatus.behindKes)}`;
    }
  } else if (aheadKes > 0) {
    standing = 'ahead';
    standingLabel = `Ahead by ${formatKes(aheadKes)}`;
  }

  return {
    ...weeklyStatus,
    weeklyTargetKes,
    thisWeekRemainingKes,
    thisWeekProgressPercent,
    aheadKes,
    compliancePercent,
    weeksFullyCovered,
    postedCount: Math.max(posted.length, uniqueDepositKeys.size),
    lastPaidDate: latestDate,
    standing,
    standingLabel,
  };
}

export interface MonthlyMatrixResult {
  months: Array<{ ym: string; label: string; expectedPerMemberKes: number }>;
  rows: Array<{
    uid: string;
    displayName: string;
    byMonth: Record<string, number>;
    totalPaidKes: number;
  }>;
}

export function computeMonthlyContributionMatrix(
  members: Array<{ uid: string; displayName: string }>,
  contributions: ContributionRecord[],
  groupConfig: GroupConfig,
  transactions: LedgerTransaction[] = []
): MonthlyMatrixResult {
  const effectiveConfig = normalizeEffectiveGroupConfig(groupConfig);
  const startDate = new Date(`${effectiveConfig.groupStartDate}T00:00:00`);
  const today = new Date(`${getTodayNairobiIso()}T23:59:59`);
  const weeklyTarget = Math.max(1, effectiveConfig.weeklyContributionKes || 200);
  const months: Array<{ ym: string; label: string; expectedPerMemberKes: number }> = [];

  if (!Number.isNaN(startDate.getTime())) {
    let cursor = new Date(startDate.getFullYear(), startDate.getMonth(), 1);
    const limitEnd = new Date(today.getFullYear(), today.getMonth(), 1);
    let safety = 0;
    while (cursor <= limitEnd && safety < 24) {
      safety++;
      const ym = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}`;
      const label = cursor.toLocaleDateString('en-KE', { month: 'short', year: '2-digit' });
      const mStart = new Date(cursor.getFullYear(), cursor.getMonth(), 1).getTime();
      const mEnd = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1).getTime();
      const capEnd = Math.min(mEnd, today.getTime());

      let expectedWeeks = 0;
      const W = 604800000;
      for (let t = startDate.getTime(); t < capEnd; t += W) {
        if (t >= mStart) expectedWeeks++;
      }
      months.push({ ym, label, expectedPerMemberKes: expectedWeeks * weeklyTarget });
      cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
    }
  }

  const visibleMonths = months.slice(-6);
  const posted = contributions.filter((c) => c.status === 'posted');

  const rows = members.map((m) => {
    const byMonth: Record<string, number> = {};
    let totalPaidKes = 0;
    for (const mo of visibleMonths) {
      byMonth[mo.ym] = 0;
    }
    for (const c of posted) {
      if (c.memberUid !== m.uid) continue;
      const ym = c.weekDate.slice(0, 7);
      totalPaidKes += c.totalAmountKes;
      if (ym in byMonth) {
        byMonth[ym] += c.totalAmountKes;
      }
    }
    const standalone = getUnlinkedContributionTransactions(m.uid, contributions, transactions);
    for (const tx of standalone) {
      const ym = tx.transactionDate.slice(0, 7);
      totalPaidKes += tx.amountKes;
      if (ym in byMonth) {
        byMonth[ym] += tx.amountKes;
      }
    }
    return {
      uid: m.uid,
      displayName: m.displayName,
      byMonth,
      totalPaidKes,
    };
  });

  return { months: visibleMonths, rows };
}

export type MpesaMemberMatchStatus = 'exact' | 'unambiguous' | 'ambiguous' | 'unmatched';

export type MpesaSmsDirection = 'received' | 'sent' | 'unknown';

export type MpesaAnomalyFlag =
  | 'DUPLICATE TRANSACTION CODE'
  | 'POSSIBLE DUPLICATE MESSAGE'
  | 'AMOUNT MISMATCH'
  | 'MEMBER IDENTITY AMBIGUOUS'
  | 'SENDER NOT MATCHED'
  | 'MANUAL VERIFICATION REQUIRED';

export const MPESA_VERIFICATION_DISCLAIMER =
  'SAVA M-Pesa check performs pattern extraction, anomaly screening, and duplicate detection against portal records. This is not definitive Safaricom verification—please confirm against official M-Pesa / M-Shwari records before posting.';

export interface ParsedMpesaSms {
  ok: boolean;
  code: string;
  amountKes: number | null;
  senderName: string;
  senderPhone: string;
  txDate: string | null;
  txTime: string | null;
  direction?: MpesaSmsDirection;
  rawText?: string;
  matchStatus: MpesaMemberMatchStatus;
  matchedMemberUid: string | null;
  matchedMemberName: string | null;
  candidateMembers: Array<{ uid: string; displayName: string }>;
}

export const UNALLOCATED_GROUP_POOL_SENTINEL = '__UNALLOCATED_GROUP_POOL__';

export type MpesaBatchScreeningStatus =
  | 'ready'
  | 'needs_review'
  | 'duplicate'
  | 'invalid'
  | 'outbound';

export interface MultiMpesaSmsEntry extends ParsedMpesaSms {
  rowIndex: number;
  rawText: string;
  direction: MpesaSmsDirection;
  screeningStatus: MpesaBatchScreeningStatus;
  selectedDisposition: 'member' | 'unallocated_non_member';
  flags: MpesaAnomalyFlag[];
  flagReasons: string[];
  canAutoPost: boolean;
  selectedMemberUid: string;
  includeForPost: boolean;
}

function normalizePersonTokens(name: string): string[] {
  return name
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

function parseKenyaDateToIso(rawDate: string): string | null {
  const m = rawDate.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  let year = Number(m[3]);
  if (m[3].length === 2) {
    year += 2000;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 2020 || year > 2099) {
    return null;
  }
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
}

export function parseMpesaSms(
  rawSms: string,
  members: Array<{ uid: string; displayName: string; mpesaName?: string; aliases?: string[] }>
): ParsedMpesaSms {
  const clean = rawSms.trim();
  const codeMatch = clean.match(/([A-Z0-9]{8,12})\s+confirmed/i);
  const amtMatch = clean.match(/Ksh\.?\s?([\d,]+(?:\.\d+)?)/i);

  const isSent = /\b(sent\s+to|paid\s+to|give\s+cash\s+to|withdrawn)\b/i.test(clean);
  const isReceived = /\b(you\s+have\s+received|received\s+from)\b/i.test(clean);
  const direction: MpesaSmsDirection = isSent ? 'sent' : isReceived ? 'received' : 'unknown';

  const fromWithPhoneMatch = clean.match(
    /(?:received\s+from|from|paid\s+to|sent\s+to)\s+([A-Za-z][A-Za-z .'-]{1,60}?)\s+((?:\+?254|0)[\d*]{6,12})(?=\s|$|[.,;])/i
  );
  const fromWithoutPhoneMatch = !fromWithPhoneMatch
    ? clean.match(
        /(?:received\s+from|from|paid\s+to|sent\s+to)\s+([A-Za-z][A-Za-z .'-]{1,60}?)(?=\s+\bon\s+\d{1,2}\/\d{1,2}\/\d{2,4}\b|\s*$)/i
      )
    : null;
  const fromMatch = fromWithPhoneMatch || fromWithoutPhoneMatch;
  const phoneFallback = clean.match(/(?:\+?254|0)[\d*]{6,12}(?=\s|$|[.,;])/);
  const dateMatch = clean.match(/\bon\s+(\d{1,2}\/\d{1,2}\/\d{2,4})\b/i);
  const timeMatch = clean.match(/\bat\s+(\d{1,2}:\d{2}\s*(?:AM|PM)?)\b/i);

  if (!codeMatch || !amtMatch) {
    return {
      ok: false,
      code: '',
      amountKes: null,
      senderName: '',
      senderPhone: '',
      txDate: null,
      txTime: null,
      direction,
      rawText: clean,
      matchStatus: 'unmatched',
      matchedMemberUid: null,
      matchedMemberName: null,
      candidateMembers: [],
    };
  }

  const code = codeMatch[1].toUpperCase();
  const parsedAmount = Math.round(parseFloat(amtMatch[1].replace(/,/g, '')) * 100) / 100;
  const amountKes = Number.isFinite(parsedAmount) && parsedAmount > 0 ? parsedAmount : null;
  const senderName = fromMatch ? fromMatch[1].trim().replace(/\s+/g, ' ') : '';
  const senderPhone = (fromWithPhoneMatch?.[2] || phoneFallback?.[0] || '').trim();
  const txDate = dateMatch ? parseKenyaDateToIso(dateMatch[1]) : null;
  const txTime = timeMatch ? timeMatch[1].trim().replace(/\s+/g, ' ').toUpperCase() : null;

  const senderTokens = normalizePersonTokens(senderName);
  const senderCompact = senderTokens.join('');

  if (senderTokens.length === 0) {
    return {
      ok: true,
      code,
      amountKes,
      senderName,
      senderPhone,
      txDate,
      txTime,
      direction,
      rawText: clean,
      matchStatus: 'unmatched',
      matchedMemberUid: null,
      matchedMemberName: null,
      candidateMembers: [],
    };
  }

  // 1. Check exact normalized full name match (displayName, mpesaName, or any registered alias)
  const getMemberNameLabels = (m: { displayName: string; mpesaName?: string; aliases?: string[] }) =>
    [m.displayName, m.mpesaName || '', ...(m.aliases || [])].filter((s) => s && s.trim().length > 0);

  const exactMatches = members.filter((m) => {
    const senderJoined = senderTokens.join(' ');
    return getMemberNameLabels(m).some((lbl) => {
      const toks = normalizePersonTokens(lbl);
      return toks.length > 0 && toks.join(' ') === senderJoined;
    });
  });

  if (exactMatches.length === 1) {
    return {
      ok: true,
      code,
      amountKes,
      senderName,
      senderPhone,
      txDate,
      txTime,
      direction,
      rawText: clean,
      matchStatus: 'exact',
      matchedMemberUid: exactMatches[0].uid,
      matchedMemberName: exactMatches[0].displayName,
      candidateMembers: [exactMatches[0]],
    };
  }

  if (exactMatches.length > 1) {
    return {
      ok: true,
      code,
      amountKes,
      senderName,
      senderPhone,
      txDate,
      txTime,
      direction,
      rawText: clean,
      matchStatus: 'ambiguous',
      matchedMemberUid: null,
      matchedMemberName: null,
      candidateMembers: exactMatches,
    };
  }

  // 2. Token-level scoring across both displayName and registered mpesaName
  const scoreTokensForLabel = (label: string) => {
    const mTokens = normalizePersonTokens(label);
    if (mTokens.length === 0) return { score: 0, hasSubstantiveToken: false };
    const mTokenSet = new Set(mTokens);
    const matchedTokens = senderTokens.filter((tok) => mTokenSet.has(tok));
    const overlap = matchedTokens.length;
    const compactMatch = mTokens.join('') === senderCompact ? mTokens.length : 0;
    const score = Math.max(overlap, compactMatch);
    const hasSubstantiveToken =
      compactMatch > 0 || matchedTokens.some((tok) => tok.length >= 3);
    return { score, hasSubstantiveToken };
  };

  const scored = members
    .map((m) => {
      let best = { score: 0, hasSubstantiveToken: false };
      for (const lbl of getMemberNameLabels(m)) {
        const evalRes = scoreTokensForLabel(lbl);
        if (evalRes.score > best.score || (evalRes.score === best.score && evalRes.hasSubstantiveToken)) {
          best = evalRes;
        }
      }
      return { member: m, score: best.score, hasSubstantiveToken: best.hasSubstantiveToken };
    })
    .filter((entry) => entry.score > 0 && entry.hasSubstantiveToken)
    .sort((a, b) => b.score - a.score);

  if (scored.length === 0) {
    return {
      ok: true,
      code,
      amountKes,
      senderName,
      senderPhone,
      txDate,
      txTime,
      direction,
      rawText: clean,
      matchStatus: 'unmatched',
      matchedMemberUid: null,
      matchedMemberName: null,
      candidateMembers: [],
    };
  }

  const topScore = scored[0].score;
  const topCandidates = scored.filter((s) => s.score === topScore).map((s) => s.member);

  if (topCandidates.length === 1) {
    const winner = topCandidates[0];
    return {
      ok: true,
      code,
      amountKes,
      senderName,
      senderPhone,
      txDate,
      txTime,
      direction,
      rawText: clean,
      matchStatus: 'unambiguous',
      matchedMemberUid: winner.uid,
      matchedMemberName: winner.displayName,
      candidateMembers: [winner],
    };
  }

  return {
    ok: true,
    code,
    amountKes,
    senderName,
    senderPhone,
    txDate,
    txTime,
    direction,
    rawText: clean,
    matchStatus: 'ambiguous',
    matchedMemberUid: null,
    matchedMemberName: null,
    candidateMembers: topCandidates,
  };
}

/**
 * Splits a multi-SMS pasted block into distinct SMS messages safely without splitting
 * single multi-line SMS confirmations on unrelated line breaks.
 */
export function splitMpesaSmsBatch(rawBatch: string): string[] {
  const normalized = rawBatch.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  // Look for boundaries right before "<MPESA_CODE> Confirmed"
  const headerRx = /(?:^|\n|\s{2,})([A-Z0-9]{8,12}\s+Confirmed\b)/gi;
  const chunks: string[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  const positions: number[] = [];

  while ((match = headerRx.exec(normalized)) !== null) {
    const codeChunk = match[1] || '';
    const startPos = match.index + (match[0].length - codeChunk.length);
    if (positions.length === 0 || startPos > positions[positions.length - 1] + 5) {
      positions.push(startPos);
    }
  }

  if (positions.length >= 2) {
    for (let i = 0; i < positions.length; i++) {
      const start = i === 0 ? Math.min(lastIndex, positions[i]) : positions[i];
      const end = i + 1 < positions.length ? positions[i + 1] : normalized.length;
      const seg = normalized.slice(start, end).trim();
      if (seg) chunks.push(seg);
      lastIndex = end;
    }
    return chunks;
  }

  // Fallback: split on blank lines or individual lines if each line looks like a separate SMS
  const byBlank = normalized
    .split(/\n{2,}/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (byBlank.length > 1) return byBlank;

  const byLine = normalized
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  if (byLine.length > 1 && byLine.every((l) => /Ksh\.?|Confirmed/i.test(l))) {
    return byLine;
  }

  return [normalized];
}

export function parseMultipleMpesaSms(params: {
  rawBatchText: string;
  members: Array<{ uid: string; displayName: string; mpesaName?: string; aliases?: string[] }>;
  existingContributions: ContributionRecord[];
  existingTransactions: LedgerTransaction[];
  expectedWeeklyKes?: number;
}): MultiMpesaSmsEntry[] {
  const segments = splitMpesaSmsBatch(params.rawBatchText);
  const weeklyTarget = params.expectedWeeklyKes || 200;

  const postedCodes = new Set<string>();
  const postedSignatureCounts = new Set<string>();
  for (const c of params.existingContributions) {
    if (c.status !== 'posted') continue;
    if (c.referenceCode) postedCodes.add(c.referenceCode.trim().toUpperCase());
    if (c.memberUid && c.weekDate) {
      postedSignatureCounts.add(`${c.memberUid}|${c.weekDate}|${c.totalAmountKes}`);
    }
  }
  for (const t of params.existingTransactions) {
    if (t.status !== 'posted') continue;
    if (t.referenceNumber) postedCodes.add(t.referenceNumber.trim().toUpperCase());
  }

  const batchCodesSeen = new Map<string, number>();
  const batchFingerprintsSeen = new Map<string, number>();

  return segments.map((seg, idx) => {
    const parsed = parseMpesaSms(seg, params.members);
    const flags: MpesaAnomalyFlag[] = [];
    const flagReasons: string[] = [];

    const codeUpper = (parsed.code || '').trim().toUpperCase();
    const normSig = `${parsed.senderName.toUpperCase()}|${parsed.amountKes ?? ''}|${parsed.txDate ?? ''}`;

    if (!parsed.ok || !codeUpper || !parsed.amountKes) {
      flags.push('MANUAL VERIFICATION REQUIRED');
      flagReasons.push('Missing standard M-Pesa confirmation code or KES amount.');
    }

    if (parsed.direction === 'sent' || parsed.direction === 'unknown') {
      flags.push('MANUAL VERIFICATION REQUIRED');
      flagReasons.push(
        parsed.direction === 'sent'
          ? 'Message appears to be an outbound/sent transfer rather than received contribution.'
          : 'Message direction (received vs sent) could not be confirmed automatically.'
      );
    }

    if (codeUpper) {
      if (postedCodes.has(codeUpper)) {
        flags.push('DUPLICATE TRANSACTION CODE');
        flagReasons.push(`M-Pesa code ${codeUpper} already exists in posted portal records.`);
      } else if (batchCodesSeen.has(codeUpper)) {
        flags.push('DUPLICATE TRANSACTION CODE');
        flagReasons.push(`M-Pesa code ${codeUpper} is repeated within this pasted batch.`);
      }
      batchCodesSeen.set(codeUpper, (batchCodesSeen.get(codeUpper) || 0) + 1);
    }

    if (parsed.senderName && parsed.amountKes) {
      if (batchFingerprintsSeen.has(normSig)) {
        flags.push('POSSIBLE DUPLICATE MESSAGE');
        flagReasons.push('Same sender, amount, and date appear multiple times in pasted messages.');
      } else if (
        parsed.matchedMemberUid &&
        parsed.txDate &&
        postedSignatureCounts.has(`${parsed.matchedMemberUid}|${parsed.txDate}|${parsed.amountKes}`)
      ) {
        flags.push('POSSIBLE DUPLICATE MESSAGE');
        flagReasons.push(
          `A posted contribution of ${formatKes(parsed.amountKes)} already exists for ${parsed.matchedMemberName} on ${parsed.txDate}.`
        );
      }
      batchFingerprintsSeen.set(normSig, (batchFingerprintsSeen.get(normSig) || 0) + 1);
    }

    if (
      parsed.amountKes !== null &&
      weeklyTarget > 0 &&
      parsed.amountKes !== weeklyTarget &&
      parsed.amountKes % weeklyTarget !== 0
    ) {
      flags.push('AMOUNT MISMATCH');
      flagReasons.push(
        `Amount ${formatKes(parsed.amountKes)} differs from standard weekly contribution (${formatKes(weeklyTarget)}). Verify whether partial/loan/other payment.`
      );
    }

    if (parsed.matchStatus === 'ambiguous') {
      flags.push('MEMBER IDENTITY AMBIGUOUS');
      flagReasons.push(
        `Multiple members match "${parsed.senderName}": ${parsed.candidateMembers.map((c) => c.displayName).join(' or ')}. Select the exact member.`
      );
    } else if (parsed.matchStatus === 'unmatched') {
      flags.push('SENDER NOT MATCHED');
      flagReasons.push(
        parsed.senderName
          ? `Sender "${parsed.senderName}" did not match any approved member directory name.`
          : 'Could not extract a sender name from this message.'
      );
    }

    const dedupedFlags = Array.from(new Set(flags));
    const hasBlockingFlag = dedupedFlags.some(
      (f) =>
        f === 'DUPLICATE TRANSACTION CODE' ||
        f === 'MEMBER IDENTITY AMBIGUOUS' ||
        f === 'SENDER NOT MATCHED' ||
        f === 'MANUAL VERIFICATION REQUIRED'
    );

    const canAutoPost =
      parsed.ok &&
      Boolean(parsed.matchedMemberUid) &&
      !hasBlockingFlag &&
      !dedupedFlags.includes('POSSIBLE DUPLICATE MESSAGE') &&
      !dedupedFlags.includes('AMOUNT MISMATCH');

    const screeningStatus: MpesaBatchScreeningStatus = dedupedFlags.includes(
      'DUPLICATE TRANSACTION CODE'
    )
      ? 'duplicate'
      : parsed.direction === 'sent'
        ? 'outbound'
        : !parsed.ok || !codeUpper || !parsed.amountKes
          ? 'invalid'
          : dedupedFlags.length > 0 || !parsed.matchedMemberUid
            ? 'needs_review'
            : 'ready';

    return {
      ...parsed,
      rowIndex: idx + 1,
      rawText: seg,
      direction: parsed.direction || 'unknown',
      screeningStatus,
      selectedDisposition: 'member',
      flags: dedupedFlags,
      flagReasons,
      canAutoPost,
      selectedMemberUid: parsed.matchedMemberUid || '',
      includeForPost:
        parsed.ok &&
        Boolean(parsed.matchedMemberUid) &&
        !dedupedFlags.includes('DUPLICATE TRANSACTION CODE') &&
        !dedupedFlags.includes('MANUAL VERIFICATION REQUIRED'),
    };
  });
}

export function getWhatsAppShareUrl(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

export function buildAnomalyExplanationNote(params: {
  anomalyType: string;
  severity: FraudAlertSeverity;
  memberName: string;
  detail: string;
}): string {
  return `[${params.severity.toUpperCase()}] ${params.anomalyType} (${params.memberName}): ${params.detail}`;
}

export function buildFraudAlertSummary(
  transactions: LedgerTransaction[],
  contributions: ContributionRecord[],
  loans: LoanRecord[],
  repayments: RepaymentRecord[],
  receipts: DigitalReceipt[],
  auditLogs: AuditLogRecord[],
  actor: UserAccount
): Array<{
  anomalyType: string;
  severity: FraudAlertSeverity;
  title: string;
  explanation: string;
  recommendedAction: string;
  relatedEntityType: 'mpesa_sms' | 'contribution' | 'loan' | 'repayment' | 'receipt' | 'user' | 'access';
  relatedEntityId: string;
  memberUid: string;
  memberName: string;
}> {
  const findings: Array<{
    anomalyType: string;
    severity: FraudAlertSeverity;
    title: string;
    explanation: string;
    recommendedAction: string;
    relatedEntityType: 'mpesa_sms' | 'contribution' | 'loan' | 'repayment' | 'receipt' | 'user' | 'access';
    relatedEntityId: string;
    memberUid: string;
    memberName: string;
  }> = [];

  // 1. Repeated M-Pesa / contribution reference codes across posted contributions
  const codeMap = new Map<string, ContributionRecord[]>();
  for (const c of contributions) {
    if (c.status !== 'posted') continue;
    const code = (c.referenceCode || '').trim().toUpperCase();
    if (!code || code === 'CASH' || code === 'MANUAL') continue;
    const list = codeMap.get(code) || [];
    list.push(c);
    codeMap.set(code, list);
  }
  for (const [code, list] of codeMap.entries()) {
    if (list.length > 1) {
      findings.push({
        anomalyType: 'DUPLICATE_TRANSACTION_CODE',
        severity: 'high',
        title: `Repeated M-Pesa Reference Code (${code})`,
        explanation: `Reference code ${code} appears on ${list.length} posted contributions (${list.map((c) => c.memberName).join(', ')}).`,
        recommendedAction: 'Review ledger entries and reverse any accidental duplicate posting.',
        relatedEntityType: 'contribution',
        relatedEntityId: list[0].id || code,
        memberUid: list[0].memberUid,
        memberName: list[0].memberName,
      });
    }
  }

  // 2. Multiple active or pending loan requests for same member
  const openLoanMap = new Map<string, LoanRecord[]>();
  for (const l of loans) {
    if (
      l.status === 'pending_review' ||
      l.status === 'pending_treasurer_review' ||
      l.status === 'pending_chairperson_review' ||
      l.status === 'approved' ||
      l.status === 'disbursed' ||
      l.status === 'overdue'
    ) {
      const list = openLoanMap.get(l.memberUid) || [];
      list.push(l);
      openLoanMap.set(l.memberUid, list);
    }
  }
  for (const [uid, list] of openLoanMap.entries()) {
    if (list.length > 1) {
      findings.push({
        anomalyType: 'DUPLICATE_LOAN_APPLICATION',
        severity: 'medium',
        title: `Multiple Open/Pending Loans (${list[0].memberName})`,
        explanation: `${list[0].memberName} has ${list.length} active or pending loan records simultaneously.`,
        recommendedAction: 'Verify whether duplicate submission should be closed or consolidated before approval.',
        relatedEntityType: 'loan',
        relatedEntityId: list[0].id || uid,
        memberUid: uid,
        memberName: list[0].memberName,
      });
    }
  }

  // 3. Reversal & repost clusters on same member/date
  const reversals = transactions.filter((t) => t.type === 'reversal');
  const revCountByMember = new Map<string, number>();
  for (const r of reversals) {
    revCountByMember.set(r.memberUid, (revCountByMember.get(r.memberUid) || 0) + 1);
  }
  for (const [uid, count] of revCountByMember.entries()) {
    if (count >= 3) {
      const sample = reversals.find((r) => r.memberUid === uid);
      findings.push({
        anomalyType: 'REVERSAL_REPOST_LOOP',
        severity: 'medium',
        title: `Frequent Ledger Reversals (${sample?.memberName || uid})`,
        explanation: `${count} reversal transactions recorded for ${sample?.memberName || uid}.`,
        recommendedAction: 'Audit underlying receipts and M-Pesa statement to ensure clean reconciliation.',
        relatedEntityType: 'contribution',
        relatedEntityId: sample?.id || uid,
        memberUid: uid,
        memberName: sample?.memberName || 'Member',
      });
    }
  }

  // 4. Inconsistent / duplicate receipt numbers
  const receiptNoMap = new Map<string, DigitalReceipt[]>();
  for (const rec of receipts) {
    if (rec.status !== 'valid') continue;
    const key = (rec.receiptNumber || '').trim().toUpperCase();
    if (!key) continue;
    const list = receiptNoMap.get(key) || [];
    list.push(rec);
    receiptNoMap.set(key, list);
  }
  for (const [num, list] of receiptNoMap.entries()) {
    if (list.length > 1) {
      findings.push({
        anomalyType: 'INCONSISTENT_RECEIPT_NUMBER',
        severity: 'high',
        title: `Duplicate Valid Receipt Number (${num})`,
        explanation: `Receipt number ${num} is attached to ${list.length} valid receipt documents.`,
        recommendedAction: 'Inspect receipt sequence and void duplicate issuance if confirmed erroneous.',
        relatedEntityType: 'receipt',
        relatedEntityId: list[0].id || num,
        memberUid: list[0].memberUid,
        memberName: list[0].memberName,
      });
    }
  }

  // 5. Duplicate repayment receipt / notes overlap
  const repByRef = new Map<string, RepaymentRecord[]>();
  for (const rp of repayments) {
    const k = `${rp.loanId}|${rp.repaymentDate}|${rp.amountKes}`;
    const list = repByRef.get(k) || [];
    list.push(rp);
    repByRef.set(k, list);
  }
  for (const [, list] of repByRef.entries()) {
    if (list.length > 1) {
      findings.push({
        anomalyType: 'DUPLICATE_REPAYMENT_ENTRY',
        severity: 'medium',
        title: `Same-Day Identical Loan Repayment (${list[0].memberName})`,
        explanation: `${list.length} repayments of ${formatKes(list[0].amountKes)} recorded on ${list[0].repaymentDate} for loan ${list[0].loanId}.`,
        recommendedAction: 'Confirm whether borrower made two separate same-day payments or one entry was duplicated.',
        relatedEntityType: 'repayment',
        relatedEntityId: list[0].id || list[0].loanId,
        memberUid: list[0].memberUid,
        memberName: list[0].memberName,
      });
    }
  }

  // Suppress empty unused parameter warning if actor passed for context
  void actor;
  void auditLogs;

  return findings;
}
