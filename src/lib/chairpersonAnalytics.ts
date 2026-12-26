import type {
  AttendanceCheckInRecord,
  ContributionRecord,
  GroupConfig,
  LedgerTransaction,
  LoanRecord,
  PaymentRequestRecord,
  RepaymentRecord,
  TreasurerSubmissionRecord,
} from '../types/portal';
import {
  computeGroupFinancialReport,
  computeLoanLivePosition,
  daysBetweenIso,
  OFFICIAL_GROUP_START_DATE_ISO,
  OFFICIAL_LOAN_ACTIVATION_DATE_ISO,
} from './accounting';
import { getIsoMonday } from './ledgerTrends';

export type ChairpersonAnalyticsWindow = '8w' | '12w' | 'all';

export interface ChairpersonMemberInput {
  uid: string;
  displayName: string;
  memberCode?: string;
  profilePictureUrl?: string;
}

export interface AttendanceFinanceWeekPoint {
  weekStartIso: string;
  label: string;
  savingsKes: number;
  growthKes: number;
  contributionsKes: number;
  penaltiesKes: number;
  interestKes: number;
  expensesAndWithdrawalsKes: number;
  totalCollectedKes: number;
  cumulativeSavingsKes: number;
  cumulativeGrowthKes: number;
  cumulativeReservesKes: number;
  cumulativeTotalPoolKes: number;
  presentCount: number;
  lateCount: number;
  apologyCount: number;
  absentCount: number;
  attendanceRecordsCount: number;
  attendanceRatePercent: number | null;
  quorumMet50: boolean;
  quorumMetTwoThirds: boolean;
}

export interface PipelineStageMetric {
  key: 'requests' | 'detections' | 'review_queue' | 'verified';
  stepNumber: string;
  label: string;
  subtitle: string;
  count: number;
  amountKes: number;
  sharePercent: number;
  tone: 'neutral' | 'amber' | 'emerald' | 'blue';
}

export interface TreasurerPipelineSummary {
  stages: PipelineStageMetric[];
  openRequestsCount: number;
  openRequestsKes: number;
  autoEligibleCount: number;
  manualReviewCount: number;
  blockedOrRejectedCount: number;
  blockedOrRejectedKes: number;
  verifiedConversionPercent: number;
  postedLedgerContributionsAndRepaymentsKes: number;
}

export type MemberDisciplineQuadrant =
  | 'exemplary'
  | 'attends_pay_lag'
  | 'pays_misses_meetings'
  | 'needs_followup'
  | 'no_roll_call';

export interface MemberDisciplinePoint {
  uid: string;
  displayName: string;
  memberCode: string;
  profilePictureUrl?: string;
  recordedWeeks: number;
  presentCount: number;
  lateCount: number;
  apologyCount: number;
  absentCount: number;
  attendanceRatePercent: number | null;
  attendancePlotPercent: number;
  weeksContributed: number;
  contributionCompliancePercent: number;
  contributionTotalKes: number;
  unpaidFinesKes: number;
  quadrant: MemberDisciplineQuadrant;
}

export interface LoanCapacitySlice {
  key: 'available' | 'active_healthy' | 'overdue' | 'approved_reserved';
  label: string;
  amountKes: number;
  percent: number;
}

export interface LoanCapacityOverview {
  totalCapitalPoolKes: number;
  savingsPoolKes: number;
  growthFundKes: number;
  penaltiesAndInterestKes: number;
  manualMshwariHoldingsKes: number;
  healthyActivePrincipalKes: number;
  overdueExposureKes: number;
  pendingApprovedReservedKes: number;
  availableLiquidityKes: number;
  utilizationPercent: number;
  activeLoanCount: number;
  overdueLoanCount: number;
  slices: LoanCapacitySlice[];
  groupStartDateIso: string;
  loanActivationDateIso: string;
  daysToActivation: number;
  activationProgressPercent: number;
  isLoanProgrammeActive: boolean;
}

export interface ChairpersonAnalyticsReport {
  windowRange: ChairpersonAnalyticsWindow;
  weeklySeries: AttendanceFinanceWeekPoint[];
  avgAttendanceRatePercent: number | null;
  quorumMet50Count: number;
  rollCallWeeksCount: number;
  windowContributionsKes: number;
  windowPenaltiesKes: number;
  highAttendanceAvgCollectionKes: number | null;
  lowAttendanceAvgCollectionKes: number | null;
  latestCumulativePoolKes: number;
  pipeline: TreasurerPipelineSummary;
  memberDiscipline: MemberDisciplinePoint[];
  activeContributionWeeksCount: number;
  quadrantCounts: Record<MemberDisciplineQuadrant, number>;
  loanCapacity: LoanCapacityOverview;
}

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function normKey(v?: string): string {
  return (v || '').trim().toUpperCase();
}

function formatWeekLabel(weekStartIso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(weekStartIso);
  if (!m) return weekStartIso;
  const monthIdx = Math.max(0, Math.min(11, Number(m[2]) - 1));
  return `${MONTH_SHORT[monthIdx]} ${Number(m[3])}`;
}

/**
 * Pure analytics builder powering the Chairperson's 5 executive visualizations:
 * 1. Attendance & Quorum vs. Weekly Collections
 * 2. Treasurer-to-Ledger Money Pipeline Funnel
 * 3. Cumulative Cooperative Pool Growth & Fund Allocation
 * 4. Member Attendance Discipline vs. Contribution Compliance Matrix
 * 5. Lending Pool Liquidity & 2027-10-26 Activation Readiness
 */
export function buildChairpersonAnalyticsReport(params: {
  members: ChairpersonMemberInput[];
  contributions: ContributionRecord[];
  transactions: LedgerTransaction[];
  attendanceRecords: AttendanceCheckInRecord[];
  loans: LoanRecord[];
  repayments: RepaymentRecord[];
  paymentRequests: PaymentRequestRecord[];
  treasurerSubmissions: TreasurerSubmissionRecord[];
  groupConfig: GroupConfig;
  windowRange?: ChairpersonAnalyticsWindow;
  asOfDateIso?: string;
}): ChairpersonAnalyticsReport {
  const windowRange = params.windowRange || '12w';
  const asOfDateIso = params.asOfDateIso || new Date().toISOString().slice(0, 10);
  const approvedMemberCount = params.members.length;

  const reversedOrigIds = new Set(
    params.transactions.filter((t) => t.status === 'reversed' && t.id).map((t) => t.id!)
  );
  const isShadowReversal = (tx: LedgerTransaction): boolean =>
    tx.type === 'reversal' && Boolean(tx.reversalOfId) && reversedOrigIds.has(tx.reversalOfId);

  type WeekBucket = {
    savingsKes: number;
    growthKes: number;
    penaltiesKes: number;
    interestKes: number;
    expensesAndWithdrawalsKes: number;
    presentCount: number;
    lateCount: number;
    apologyCount: number;
    absentCount: number;
    attendanceRecordsCount: number;
    seenAttendanceKeys: Set<string>;
  };

  const buckets = new Map<string, WeekBucket>();
  const ensureBucket = (weekIso: string): WeekBucket => {
    let b = buckets.get(weekIso);
    if (!b) {
      b = {
        savingsKes: 0,
        growthKes: 0,
        penaltiesKes: 0,
        interestKes: 0,
        expensesAndWithdrawalsKes: 0,
        presentCount: 0,
        lateCount: 0,
        apologyCount: 0,
        absentCount: 0,
        attendanceRecordsCount: 0,
        seenAttendanceKeys: new Set<string>(),
      };
      buckets.set(weekIso, b);
    }
    return b;
  };

  // Track member contribution weeks & deduplication keys
  const contribKeys = new Set<string>();
  const contribKeysByMember = new Set<string>();
  const activeContribWeeks = new Set<string>();
  const memberContribTotals = new Map<string, number>();
  const memberContribWeeks = new Map<string, Set<string>>();

  const recordMemberContrib = (uid: string, weekIso: string, amountKes: number) => {
    if (!uid) return;
    memberContribTotals.set(uid, round2((memberContribTotals.get(uid) || 0) + amountKes));
    let wSet = memberContribWeeks.get(uid);
    if (!wSet) {
      wSet = new Set<string>();
      memberContribWeeks.set(uid, wSet);
    }
    wSet.add(weekIso);
  };

  for (const c of params.contributions) {
    if (c.status !== 'posted') continue;
    const weekIso = getIsoMonday(c.weekDate);
    if (!weekIso) continue;
    activeContribWeeks.add(weekIso);
    const rcp = normKey(c.receiptNumber);
    const ref = normKey(c.referenceCode);
    if (rcp) {
      contribKeys.add(rcp);
      contribKeysByMember.add(`${c.memberUid}|${rcp}`);
    }
    if (ref) {
      contribKeys.add(ref);
      contribKeysByMember.add(`${c.memberUid}|${ref}`);
    }

    const sKes = Number(c.savingsAllocationKes) || 0;
    const gKes = Number(c.growthAllocationKes) || 0;
    const b = ensureBucket(weekIso);
    b.savingsKes += sKes;
    b.growthKes += gKes;
    recordMemberContrib(c.memberUid, weekIso, sKes + gKes);
  }

  for (const tx of params.transactions) {
    if (tx.status !== 'posted' || isShadowReversal(tx)) continue;
    const weekIso = getIsoMonday(tx.transactionDate);
    if (!weekIso) continue;

    const rcp = normKey(tx.receiptNumber);
    const ref = normKey(tx.referenceNumber);
    const b = ensureBucket(weekIso);

    if (
      tx.direction === 'credit' &&
      (tx.fundCategory === 'individual_savings' || tx.fundCategory === 'group_growth')
    ) {
      const alreadyCounted =
        (rcp && (contribKeys.has(rcp) || contribKeysByMember.has(`${tx.memberUid}|${rcp}`))) ||
        (ref && (contribKeys.has(ref) || contribKeysByMember.has(`${tx.memberUid}|${ref}`)));
      if (alreadyCounted) continue;

      const amt = Number(tx.amountKes) || 0;
      if (tx.fundCategory === 'individual_savings') {
        b.savingsKes += amt;
      } else {
        b.growthKes += amt;
      }
      activeContribWeeks.add(weekIso);
      recordMemberContrib(tx.memberUid, weekIso, amt);
    } else if (tx.fundCategory === 'penalty_income' && tx.direction === 'credit') {
      b.penaltiesKes += Number(tx.amountKes) || 0;
    } else if (tx.fundCategory === 'interest_income' && tx.direction === 'credit') {
      b.interestKes += Number(tx.amountKes) || 0;
    } else if (
      tx.direction === 'debit' &&
      (tx.fundCategory === 'expense' ||
        tx.type === 'group_expense' ||
        tx.type === 'withdrawal')
    ) {
      b.expensesAndWithdrawalsKes += Number(tx.amountKes) || 0;
    }
  }

  // Per-member attendance accumulator
  type MemberAttAcc = {
    seenWeeks: Set<string>;
    presentCount: number;
    lateCount: number;
    apologyCount: number;
    absentCount: number;
    unpaidFinesKes: number;
  };
  const memberAttMap = new Map<string, MemberAttAcc>();
  const ensureMemberAtt = (uid: string): MemberAttAcc => {
    let a = memberAttMap.get(uid);
    if (!a) {
      a = {
        seenWeeks: new Set<string>(),
        presentCount: 0,
        lateCount: 0,
        apologyCount: 0,
        absentCount: 0,
        unpaidFinesKes: 0,
      };
      memberAttMap.set(uid, a);
    }
    return a;
  };

  for (const rec of params.attendanceRecords) {
    const weekIso = getIsoMonday(rec.weekDate);
    if (!weekIso) continue;
    const b = ensureBucket(weekIso);
    const dedupeKey = rec.memberUid || rec.id || `${rec.memberName}_${weekIso}`;
    if (!b.seenAttendanceKeys.has(dedupeKey)) {
      b.seenAttendanceKeys.add(dedupeKey);
      b.attendanceRecordsCount += 1;
      if (rec.chairDecision === 'confirmed_present' || rec.status === 'present') {
        b.presentCount += 1;
      } else if (rec.status === 'late') {
        b.lateCount += 1;
      } else if (rec.status === 'absent_apology') {
        b.apologyCount += 1;
      } else {
        b.absentCount += 1;
      }
    }

    if (rec.memberUid) {
      const ma = ensureMemberAtt(rec.memberUid);
      if (!ma.seenWeeks.has(weekIso)) {
        ma.seenWeeks.add(weekIso);
        if (rec.chairDecision === 'confirmed_present' || rec.status === 'present') {
          ma.presentCount += 1;
        } else if (rec.status === 'late') {
          ma.lateCount += 1;
        } else if (rec.status === 'absent_apology') {
          ma.apologyCount += 1;
        } else {
          ma.absentCount += 1;
        }
      }

      const penaltyAmt = Number(rec.penaltyKes) || 0;
      const isSettled =
        Boolean(rec.finePaid) ||
        Boolean(rec.paid) ||
        rec.fineStatus === 'paid' ||
        rec.fineStatus === 'waived' ||
        rec.chairDecision === 'confirmed_present' ||
        rec.chairDecision === 'waived';
      if (penaltyAmt > 0 && !isSettled) {
        ma.unpaidFinesKes = round2(ma.unpaidFinesKes + penaltyAmt);
      }
    }
  }

  const sortedWeeks = Array.from(buckets.keys()).sort((a, b) => a.localeCompare(b));
  let cumSavings = 0;
  let cumGrowth = 0;
  let cumReserves = 0;
  let cumPool = 0;

  const fullSeries: AttendanceFinanceWeekPoint[] = sortedWeeks.map((weekStartIso) => {
    const b = buckets.get(weekStartIso)!;
    const savingsKes = round2(b.savingsKes);
    const growthKes = round2(b.growthKes);
    const contributionsKes = round2(savingsKes + growthKes);
    const penaltiesKes = round2(b.penaltiesKes);
    const interestKes = round2(b.interestKes);
    const expensesAndWithdrawalsKes = round2(b.expensesAndWithdrawalsKes);
    const totalCollectedKes = round2(contributionsKes + penaltiesKes + interestKes);

    cumSavings = round2(cumSavings + savingsKes);
    cumGrowth = round2(cumGrowth + growthKes);
    cumReserves = round2(cumReserves + penaltiesKes + interestKes);
    cumPool = round2(
      Math.max(0, cumSavings + cumGrowth + cumReserves - expensesAndWithdrawalsKes)
    );

    const attended = b.presentCount + b.lateCount;
    const effectiveDenom =
      approvedMemberCount > 0
        ? Math.max(approvedMemberCount, b.attendanceRecordsCount)
        : b.attendanceRecordsCount;
    const attendanceRatePercent =
      b.attendanceRecordsCount > 0 && effectiveDenom > 0
        ? Math.min(100, Math.round((attended / effectiveDenom) * 100))
        : null;

    return {
      weekStartIso,
      label: formatWeekLabel(weekStartIso),
      savingsKes,
      growthKes,
      contributionsKes,
      penaltiesKes,
      interestKes,
      expensesAndWithdrawalsKes,
      totalCollectedKes,
      cumulativeSavingsKes: cumSavings,
      cumulativeGrowthKes: cumGrowth,
      cumulativeReservesKes: cumReserves,
      cumulativeTotalPoolKes: cumPool,
      presentCount: b.presentCount,
      lateCount: b.lateCount,
      apologyCount: b.apologyCount,
      absentCount: b.absentCount,
      attendanceRecordsCount: b.attendanceRecordsCount,
      attendanceRatePercent,
      quorumMet50: attendanceRatePercent !== null && attendanceRatePercent >= 50,
      quorumMetTwoThirds: attendanceRatePercent !== null && attendanceRatePercent >= 67,
    };
  });

  const weeklySeries =
    windowRange === '8w'
      ? fullSeries.slice(-8)
      : windowRange === '12w'
        ? fullSeries.slice(-12)
        : fullSeries;

  const rollCallPoints = weeklySeries.filter((p) => p.attendanceRatePercent !== null);
  const avgAttendanceRatePercent =
    rollCallPoints.length > 0
      ? Math.round(
          rollCallPoints.reduce((s, p) => s + (p.attendanceRatePercent || 0), 0) /
            rollCallPoints.length
        )
      : null;
  const quorumMet50Count = rollCallPoints.filter((p) => p.quorumMet50).length;
  const windowContributionsKes = round2(
    weeklySeries.reduce((s, p) => s + p.contributionsKes, 0)
  );
  const windowPenaltiesKes = round2(weeklySeries.reduce((s, p) => s + p.penaltiesKes, 0));

  const highAttPoints = rollCallPoints.filter((p) => (p.attendanceRatePercent || 0) >= 67);
  const lowAttPoints = rollCallPoints.filter((p) => (p.attendanceRatePercent || 0) < 67);
  const highAttendanceAvgCollectionKes =
    highAttPoints.length > 0
      ? round2(
          highAttPoints.reduce((s, p) => s + p.totalCollectedKes, 0) / highAttPoints.length
        )
      : null;
  const lowAttendanceAvgCollectionKes =
    lowAttPoints.length > 0
      ? round2(
          lowAttPoints.reduce((s, p) => s + p.totalCollectedKes, 0) / lowAttPoints.length
        )
      : null;
  const latestCumulativePoolKes =
    fullSeries.length > 0 ? fullSeries[fullSeries.length - 1].cumulativeTotalPoolKes : 0;

  // 2. Treasurer-to-Ledger Pipeline Funnel
  const totalReqCount = params.paymentRequests.length;
  const totalReqKes = round2(
    params.paymentRequests.reduce((s, r) => s + (Number(r.amountKes) || 0), 0)
  );
  const openRequests = params.paymentRequests.filter(
    (r) =>
      r.status === 'initiated' ||
      r.status === 'awaiting_verification' ||
      r.status === 'under_review'
  );
  const openRequestsKes = round2(
    openRequests.reduce((s, r) => s + (Number(r.amountKes) || 0), 0)
  );

  const totalSubCount = params.treasurerSubmissions.length;
  const totalSubKes = round2(
    params.treasurerSubmissions.reduce((s, sub) => s + (Number(sub.amountKes) || 0), 0)
  );
  const autoEligibleSubs = params.treasurerSubmissions.filter(
    (s) => s.processingStatus === 'auto_eligible'
  );
  const manualReviewSubs = params.treasurerSubmissions.filter(
    (s) => s.processingStatus === 'pending_review'
  );
  const queueSubs = [...autoEligibleSubs, ...manualReviewSubs];
  const queueKes = round2(queueSubs.reduce((s, sub) => s + (Number(sub.amountKes) || 0), 0));

  const verifiedSubs = params.treasurerSubmissions.filter(
    (s) => s.processingStatus === 'verified'
  );
  const verifiedSubKes = round2(
    verifiedSubs.reduce((s, sub) => s + (Number(sub.amountKes) || 0), 0)
  );
  const blockedSubs = params.treasurerSubmissions.filter(
    (s) => s.processingStatus === 'rejected' || s.processingStatus === 'duplicate_blocked'
  );
  const blockedSubKes = round2(
    blockedSubs.reduce((s, sub) => s + (Number(sub.amountKes) || 0), 0)
  );

  const postedContribsKes = params.contributions
    .filter((c) => c.status === 'posted')
    .reduce((s, c) => s + (Number(c.totalAmountKes) || 0), 0);
  const postedRepayKes = params.repayments.reduce(
    (s, r) => s + (Number(r.amountKes) || 0),
    0
  );
  const postedLedgerContributionsAndRepaymentsKes = round2(postedContribsKes + postedRepayKes);

  const maxPipelineCount = Math.max(1, totalReqCount, totalSubCount, verifiedSubs.length);
  const pctOfMax = (count: number) => Math.min(100, Math.round((count / maxPipelineCount) * 100));

  const pipeline: TreasurerPipelineSummary = {
    stages: [
      {
        key: 'requests',
        stepNumber: '01',
        label: 'Member Pay Requests',
        subtitle: `${openRequests.length} open awaiting M-Pesa / Treasurer`,
        count: totalReqCount,
        amountKes: totalReqKes,
        sharePercent: pctOfMax(totalReqCount),
        tone: 'neutral',
      },
      {
        key: 'detections',
        stepNumber: '02',
        label: 'Allies Treasurer Detections',
        subtitle: 'Incoming M-Pesa SMS captured for reconciliation',
        count: totalSubCount,
        amountKes: totalSubKes,
        sharePercent: pctOfMax(totalSubCount),
        tone: 'blue',
      },
      {
        key: 'review_queue',
        stepNumber: '03',
        label: 'Treasurer Action Queue',
        subtitle: `${autoEligibleSubs.length} auto-matched · ${manualReviewSubs.length} manual review`,
        count: queueSubs.length,
        amountKes: queueKes,
        sharePercent: pctOfMax(queueSubs.length),
        tone: 'amber',
      },
      {
        key: 'verified',
        stepNumber: '04',
        label: 'Verified & Posted to Ledger',
        subtitle: 'Cleared into 75% Savings / 25% Growth or Loans',
        count: verifiedSubs.length,
        amountKes: verifiedSubKes,
        sharePercent: pctOfMax(verifiedSubs.length),
        tone: 'emerald',
      },
    ],
    openRequestsCount: openRequests.length,
    openRequestsKes,
    autoEligibleCount: autoEligibleSubs.length,
    manualReviewCount: manualReviewSubs.length,
    blockedOrRejectedCount: blockedSubs.length,
    blockedOrRejectedKes: blockedSubKes,
    verifiedConversionPercent:
      totalSubCount > 0 ? Math.round((verifiedSubs.length / totalSubCount) * 100) : 0,
    postedLedgerContributionsAndRepaymentsKes,
  };

  // 4. Member Discipline Matrix
  const activeContributionWeeksCount = activeContribWeeks.size;
  const quadrantCounts: Record<MemberDisciplineQuadrant, number> = {
    exemplary: 0,
    attends_pay_lag: 0,
    pays_misses_meetings: 0,
    needs_followup: 0,
    no_roll_call: 0,
  };

  const memberDiscipline: MemberDisciplinePoint[] = params.members
    .map((member) => {
      const ma = memberAttMap.get(member.uid);
      const recordedWeeks = ma ? ma.seenWeeks.size : 0;
      const presentCount = ma ? ma.presentCount : 0;
      const lateCount = ma ? ma.lateCount : 0;
      const apologyCount = ma ? ma.apologyCount : 0;
      const absentCount = ma ? ma.absentCount : 0;
      const unpaidFinesKes = ma ? ma.unpaidFinesKes : 0;

      const attendanceRatePercent =
        recordedWeeks > 0
          ? Math.min(100, Math.round(((presentCount + lateCount) / recordedWeeks) * 100))
          : null;

      const weeksContributed = memberContribWeeks.get(member.uid)?.size || 0;
      const contributionTotalKes = round2(memberContribTotals.get(member.uid) || 0);
      const contributionCompliancePercent =
        activeContributionWeeksCount > 0
          ? Math.min(100, Math.round((weeksContributed / activeContributionWeeksCount) * 100))
          : 0;

      let quadrant: MemberDisciplineQuadrant;
      if (attendanceRatePercent === null) {
        quadrant = 'no_roll_call';
      } else if (attendanceRatePercent >= 75 && contributionCompliancePercent >= 75) {
        quadrant = 'exemplary';
      } else if (attendanceRatePercent >= 75) {
        quadrant = 'attends_pay_lag';
      } else if (contributionCompliancePercent >= 75) {
        quadrant = 'pays_misses_meetings';
      } else {
        quadrant = 'needs_followup';
      }
      quadrantCounts[quadrant] += 1;

      return {
        uid: member.uid,
        displayName: member.displayName,
        memberCode: member.memberCode || '—',
        profilePictureUrl: member.profilePictureUrl,
        recordedWeeks,
        presentCount,
        lateCount,
        apologyCount,
        absentCount,
        attendanceRatePercent,
        attendancePlotPercent: attendanceRatePercent ?? 0,
        weeksContributed,
        contributionCompliancePercent,
        contributionTotalKes,
        unpaidFinesKes,
        quadrant,
      };
    })
    .sort((a, b) => {
      const scoreA = (a.attendanceRatePercent ?? -1) + a.contributionCompliancePercent;
      const scoreB = (b.attendanceRatePercent ?? -1) + b.contributionCompliancePercent;
      if (scoreB !== scoreA) return scoreB - scoreA;
      return a.displayName.localeCompare(b.displayName);
    });

  // 5. Lending Pool Liquidity & 2027-10-26 Activation Readiness
  const groupFin = computeGroupFinancialReport(
    params.transactions,
    params.loans,
    params.repayments,
    undefined,
    undefined,
    params.contributions
  );

  const totalCapitalPoolKes = round2(
    Math.max(
      0,
      groupFin.totalIndividualSavingsPoolKes +
        groupFin.totalGroupGrowthFundKes +
        groupFin.totalPenaltyIncomeKes +
        groupFin.totalInterestIncomeKes -
        groupFin.totalGroupExpensesKes
    )
  );

  let healthyActivePrincipalKes = 0;
  let overdueExposureKes = 0;
  let activeLoanCount = 0;
  let overdueLoanCount = 0;

  for (const loan of params.loans) {
    if (loan.status === 'disbursed' || loan.status === 'overdue') {
      activeLoanCount += 1;
      const pos = computeLoanLivePosition({
        loan,
        repayments: params.repayments,
        asOfDate: asOfDateIso,
      });
      if (loan.status === 'overdue' || pos.isOverdue) {
        overdueLoanCount += 1;
        overdueExposureKes = round2(overdueExposureKes + pos.remainingPrincipalKes);
      } else {
        healthyActivePrincipalKes = round2(
          healthyActivePrincipalKes + pos.remainingPrincipalKes
        );
      }
    }
  }

  const pendingApprovedReservedKes = round2(
    params.loans
      .filter((l) => l.status === 'approved')
      .reduce((s, l) => s + (Number(l.principalKes) || 0), 0)
  );

  const committedTotalKes = round2(
    healthyActivePrincipalKes + overdueExposureKes + pendingApprovedReservedKes
  );
  const availableLiquidityKes = round2(Math.max(0, totalCapitalPoolKes - committedTotalKes));
  const utilizationPercent =
    totalCapitalPoolKes > 0
      ? Math.min(100, round2((committedTotalKes / totalCapitalPoolKes) * 100))
      : 0;

  const sliceDenom = Math.max(1, availableLiquidityKes + committedTotalKes);
  const rawSlices: Array<Omit<LoanCapacitySlice, 'percent'>> = [
    {
      key: 'available',
      label: 'Available Lending Liquidity',
      amountKes: availableLiquidityKes,
    },
    {
      key: 'active_healthy',
      label: 'Active Disbursed Principal',
      amountKes: healthyActivePrincipalKes,
    },
    {
      key: 'overdue',
      label: 'Overdue Principal Exposure',
      amountKes: overdueExposureKes,
    },
    {
      key: 'approved_reserved',
      label: 'Approved Awaiting Disbursement',
      amountKes: pendingApprovedReservedKes,
    },
  ];
  const slices: LoanCapacitySlice[] = rawSlices.map((sl) => ({
    ...sl,
    percent:
      availableLiquidityKes + committedTotalKes > 0
        ? round2((sl.amountKes / sliceDenom) * 100)
        : 0,
  }));

  const groupStartDateIso =
    params.groupConfig.groupStartDate || OFFICIAL_GROUP_START_DATE_ISO;
  const loanActivationDateIso =
    params.groupConfig.loanActivationDateIso || OFFICIAL_LOAN_ACTIVATION_DATE_ISO;
  const isLoanProgrammeActive = asOfDateIso >= loanActivationDateIso;
  const daysToActivation = isLoanProgrammeActive
    ? 0
    : Math.max(0, daysBetweenIso(asOfDateIso, loanActivationDateIso));
  const totalRunwayDays = Math.max(1, daysBetweenIso(groupStartDateIso, loanActivationDateIso));
  const elapsedRunwayDays = Math.max(
    0,
    Math.min(totalRunwayDays, daysBetweenIso(groupStartDateIso, asOfDateIso))
  );
  const activationProgressPercent = isLoanProgrammeActive
    ? 100
    : Math.round((elapsedRunwayDays / totalRunwayDays) * 100);

  return {
    windowRange,
    weeklySeries,
    avgAttendanceRatePercent,
    quorumMet50Count,
    rollCallWeeksCount: rollCallPoints.length,
    windowContributionsKes,
    windowPenaltiesKes,
    highAttendanceAvgCollectionKes,
    lowAttendanceAvgCollectionKes,
    latestCumulativePoolKes,
    pipeline,
    memberDiscipline,
    activeContributionWeeksCount,
    quadrantCounts,
    loanCapacity: {
      totalCapitalPoolKes,
      savingsPoolKes: round2(groupFin.totalIndividualSavingsPoolKes),
      growthFundKes: round2(groupFin.totalGroupGrowthFundKes),
      penaltiesAndInterestKes: round2(
        groupFin.totalPenaltyIncomeKes + groupFin.totalInterestIncomeKes
      ),
      manualMshwariHoldingsKes: round2(groupFin.manualMshwariHoldingsKes),
      healthyActivePrincipalKes,
      overdueExposureKes,
      pendingApprovedReservedKes,
      availableLiquidityKes,
      utilizationPercent,
      activeLoanCount,
      overdueLoanCount,
      slices,
      groupStartDateIso,
      loanActivationDateIso,
      daysToActivation,
      activationProgressPercent,
      isLoanProgrammeActive,
    },
  };
}
