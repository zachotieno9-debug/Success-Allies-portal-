import type {
  ContributionRecord,
  GroupConfig,
  LedgerTransaction,
  PaymentRequestRecord,
  RepaymentRecord,
  TreasurerSubmissionRecord,
} from '../types/portal';
import { getIsoMonday } from './ledgerTrends';

export type MoneyFlowWindow = '8w' | '12w' | 'all';

export interface MoneyFlowMemberInput {
  uid: string;
  displayName: string;
  memberCode?: string;
}

export interface MoneyFlowWeeklyPoint {
  weekStartIso: string;
  label: string;
  inflowKes: number;
  outflowKes: number;
  netFlowKes: number;
  contributionsKes: number;
  repaymentsKes: number;
  penaltiesAndInterestKes: number;
  loansDisbursedKes: number;
  expensesAndWithdrawalsKes: number;
  cumulativeNetKes: number;
}

export interface MoneyFlowAllocationItem {
  key: string;
  label: string;
  amountKes: number;
  percent: number;
  colorKey: 'savings' | 'growth' | 'repayment' | 'penalty' | 'loan_out' | 'expense' | 'withdrawal';
}

export interface MemberContributionRow {
  uid: string;
  displayName: string;
  memberCode: string;
  savingsKes: number;
  growthKes: number;
  contributionTotalKes: number;
  finesAndRepaymentsKes: number;
  totalInflowKes: number;
  weeksContributed: number;
  currentWeekPaidKes: number;
  currentWeekStatus: 'paid' | 'partial' | 'awaiting';
  sharePercent: number;
  lastDate: string;
}

export interface PaymentPipelineSummary {
  openPayRequestsCount: number;
  openPayRequestsKes: number;
  treasurerQueueCount: number;
  treasurerQueueKes: number;
  verifiedSubmissionsCount: number;
  verifiedSubmissionsKes: number;
  blockedOrRejectedCount: number;
  blockedOrRejectedKes: number;
}

export interface MoneyFlowReport {
  windowRange: MoneyFlowWindow;
  currentWeekMondayIso: string;
  weeklyTargetKes: number;
  weeklySeries: MoneyFlowWeeklyPoint[];
  totalInflowKes: number;
  totalOutflowKes: number;
  netFlowKes: number;
  totalContributionsKes: number;
  totalSavingsKes: number;
  totalGrowthKes: number;
  totalLoanRepaymentsKes: number;
  totalPenaltiesAndInterestKes: number;
  totalLoansDisbursedKes: number;
  totalExpensesKes: number;
  totalWithdrawalsKes: number;
  inflowBreakdown: MoneyFlowAllocationItem[];
  outflowBreakdown: MoneyFlowAllocationItem[];
  memberRows: MemberContributionRow[];
  paidThisWeekCount: number;
  partialThisWeekCount: number;
  awaitingThisWeekCount: number;
  averageContributionPerMemberKes: number;
  topContributor: MemberContributionRow | null;
  pipeline: PaymentPipelineSummary;
  hasAnyActivity: boolean;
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

function formatShortLabel(weekIso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(weekIso);
  if (!m) return weekIso;
  const monthIdx = Math.max(0, Math.min(11, Number(m[2]) - 1));
  return `${MONTH_SHORT[monthIdx]} ${Number(m[3])}`;
}

function computeShares(
  items: Array<Omit<MoneyFlowAllocationItem, 'percent'>>
): MoneyFlowAllocationItem[] {
  const total = items.reduce((s, i) => s + Math.max(0, i.amountKes), 0);
  if (total <= 0) return items.map((i) => ({ ...i, amountKes: round2(i.amountKes), percent: 0 }));
  return items.map((i) => ({
    ...i,
    amountKes: round2(i.amountKes),
    percent: round2((Math.max(0, i.amountKes) / total) * 100),
  }));
}

/**
 * Computes a double-entry-safe money flow, allocation, verification pipeline,
 * and member contribution report strictly from live posted portal records.
 * Reversed entries are excluded and linked Contribution/Repayment ledger rows
 * are deduplicated by receipt/reference number so totals never double-count.
 */
export function buildMoneyFlowReport(params: {
  members: MoneyFlowMemberInput[];
  contributions: ContributionRecord[];
  transactions: LedgerTransaction[];
  repayments?: RepaymentRecord[];
  paymentRequests?: PaymentRequestRecord[];
  treasurerSubmissions?: TreasurerSubmissionRecord[];
  groupConfig: GroupConfig;
  currentWeekMondayIso?: string;
  windowRange?: MoneyFlowWindow;
}): MoneyFlowReport {
  const windowRange = params.windowRange || '12w';
  const weeklyTargetKes = Math.max(0, Number(params.groupConfig.weeklyContributionKes) || 200);
  const repayments = params.repayments || [];
  const paymentRequests = params.paymentRequests || [];
  const treasurerSubmissions = params.treasurerSubmissions || [];

  const todayIso = new Date().toISOString().slice(0, 10);
  const currentWeekMondayIso =
    (params.currentWeekMondayIso && getIsoMonday(params.currentWeekMondayIso)) ||
    getIsoMonday(todayIso) ||
    todayIso;

  type WeekBucket = {
    contributionsKes: number;
    savingsKes: number;
    growthKes: number;
    repaymentsKes: number;
    penaltiesAndInterestKes: number;
    loansDisbursedKes: number;
    expensesKes: number;
    withdrawalsKes: number;
  };

  const buckets = new Map<string, WeekBucket>();
  const ensureBucket = (weekIso: string): WeekBucket => {
    let b = buckets.get(weekIso);
    if (!b) {
      b = {
        contributionsKes: 0,
        savingsKes: 0,
        growthKes: 0,
        repaymentsKes: 0,
        penaltiesAndInterestKes: 0,
        loansDisbursedKes: 0,
        expensesKes: 0,
        withdrawalsKes: 0,
      };
      buckets.set(weekIso, b);
    }
    return b;
  };

  type MemberAcc = {
    uid: string;
    displayName: string;
    memberCode: string;
    savingsKes: number;
    growthKes: number;
    finesAndRepaymentsKes: number;
    weekSet: Set<string>;
    currentWeekPaidKes: number;
    lastDate: string;
  };

  const memberMap = new Map<string, MemberAcc>();
  for (const m of params.members) {
    if (!m.uid) continue;
    memberMap.set(m.uid, {
      uid: m.uid,
      displayName: m.displayName || 'Member',
      memberCode: m.memberCode || '—',
      savingsKes: 0,
      growthKes: 0,
      finesAndRepaymentsKes: 0,
      weekSet: new Set<string>(),
      currentWeekPaidKes: 0,
      lastDate: '',
    });
  }

  const ensureMember = (uid: string, fallbackName: string): MemberAcc | null => {
    if (!uid) return null;
    let m = memberMap.get(uid);
    if (!m) {
      m = {
        uid,
        displayName: fallbackName || 'Member',
        memberCode: '—',
        savingsKes: 0,
        growthKes: 0,
        finesAndRepaymentsKes: 0,
        weekSet: new Set<string>(),
        currentWeekPaidKes: 0,
        lastDate: '',
      };
      memberMap.set(uid, m);
    }
    return m;
  };

  const contribKeys = new Set<string>();
  const repaymentKeys = new Set<string>();

  // 1) Posted Contributions (authoritative 75/25 split source)
  for (const c of params.contributions) {
    if (c.status !== 'posted') continue;
    const weekIso = getIsoMonday(c.weekDate);
    if (!weekIso) continue;
    if (c.receiptNumber) contribKeys.add(normKey(c.receiptNumber));
    if (c.referenceCode) contribKeys.add(normKey(c.referenceCode));

    const sav = Math.max(0, Number(c.savingsAllocationKes) || 0);
    const gro = Math.max(0, Number(c.growthAllocationKes) || 0);
    const tot = sav + gro > 0 ? sav + gro : Math.max(0, Number(c.totalAmountKes) || 0);

    const b = ensureBucket(weekIso);
    b.savingsKes += sav;
    b.growthKes += gro;
    b.contributionsKes += tot;

    const mem = ensureMember(c.memberUid, c.memberName);
    if (mem) {
      mem.savingsKes += sav;
      mem.growthKes += gro;
      mem.weekSet.add(weekIso);
      if (weekIso === currentWeekMondayIso) {
        mem.currentWeekPaidKes += tot;
      }
      if (!mem.lastDate || c.weekDate > mem.lastDate) {
        mem.lastDate = c.weekDate;
      }
    }
  }

  // 2) Posted Loan Repayments (authoritative repayment source)
  for (const r of repayments) {
    const weekIso = getIsoMonday(r.repaymentDate);
    if (!weekIso) continue;
    if (r.receiptNumber) repaymentKeys.add(normKey(r.receiptNumber));
    const amt = Math.max(0, Number(r.amountKes) || 0);
    if (amt <= 0) continue;

    const b = ensureBucket(weekIso);
    b.repaymentsKes += amt;

    const mem = ensureMember(r.memberUid, r.memberName);
    if (mem) {
      mem.finesAndRepaymentsKes += amt;
      if (!mem.lastDate || r.repaymentDate > mem.lastDate) {
        mem.lastDate = r.repaymentDate;
      }
    }
  }

  // 3) Posted Ledger Transactions (deduplicated against Contributions & Repayments)
  for (const tx of params.transactions) {
    if (tx.status !== 'posted') continue;
    const amt = Math.max(0, Number(tx.amountKes) || 0);
    if (amt <= 0) continue;
    if (tx.type === 'reversal') continue;

    const weekIso = getIsoMonday(tx.transactionDate);
    if (!weekIso) continue;

    const rcp = normKey(tx.receiptNumber);
    const ref = normKey(tx.referenceNumber);
    const isLinkedContrib = (rcp && contribKeys.has(rcp)) || (ref && contribKeys.has(ref));
    const isLinkedRepay = (rcp && repaymentKeys.has(rcp)) || (ref && repaymentKeys.has(ref));

    const b = ensureBucket(weekIso);

    if (tx.direction === 'credit') {
      if (tx.fundCategory === 'individual_savings' || tx.fundCategory === 'group_growth') {
        if (isLinkedContrib) continue;
        if (tx.fundCategory === 'individual_savings') {
          b.savingsKes += amt;
        } else {
          b.growthKes += amt;
        }
        b.contributionsKes += amt;

        const mem = ensureMember(tx.memberUid, tx.memberName);
        if (mem) {
          if (tx.fundCategory === 'individual_savings') mem.savingsKes += amt;
          else mem.growthKes += amt;
          mem.weekSet.add(weekIso);
          if (weekIso === currentWeekMondayIso) mem.currentWeekPaidKes += amt;
          if (!mem.lastDate || tx.transactionDate > mem.lastDate) {
            mem.lastDate = tx.transactionDate;
          }
        }
      } else if (tx.type === 'loan_repayment' || tx.fundCategory === 'loan_receivable') {
        if (isLinkedRepay) continue;
        b.repaymentsKes += amt;
        const mem = ensureMember(tx.memberUid, tx.memberName);
        if (mem) {
          mem.finesAndRepaymentsKes += amt;
          if (!mem.lastDate || tx.transactionDate > mem.lastDate) {
            mem.lastDate = tx.transactionDate;
          }
        }
      } else if (
        tx.type === 'fine' ||
        tx.type === 'penalty_absence' ||
        tx.type === 'penalty_late' ||
        tx.type === 'loan_interest' ||
        tx.fundCategory === 'penalty_income' ||
        tx.fundCategory === 'interest_income'
      ) {
        if (isLinkedRepay) continue;
        b.penaltiesAndInterestKes += amt;
        const mem = ensureMember(tx.memberUid, tx.memberName);
        if (mem) {
          mem.finesAndRepaymentsKes += amt;
          if (!mem.lastDate || tx.transactionDate > mem.lastDate) {
            mem.lastDate = tx.transactionDate;
          }
        }
      }
    } else if (tx.direction === 'debit') {
      if (tx.type === 'loan_disbursement') {
        b.loansDisbursedKes += amt;
      } else if (tx.type === 'group_expense' || tx.fundCategory === 'expense') {
        b.expensesKes += amt;
      } else if (tx.type === 'withdrawal') {
        b.withdrawalsKes += amt;
      }
    }
  }

  // Build sorted cumulative series, then slice to window
  const sortedWeeks = Array.from(buckets.keys()).sort((a, b) => a.localeCompare(b));
  let cumNet = 0;
  const fullSeries: MoneyFlowWeeklyPoint[] = sortedWeeks.map((weekStartIso) => {
    const b = buckets.get(weekStartIso)!;
    const inflowKes = round2(b.contributionsKes + b.repaymentsKes + b.penaltiesAndInterestKes);
    const expensesAndWithdrawalsKes = round2(b.expensesKes + b.withdrawalsKes);
    const outflowKes = round2(b.loansDisbursedKes + expensesAndWithdrawalsKes);
    const netFlowKes = round2(inflowKes - outflowKes);
    cumNet = round2(cumNet + netFlowKes);

    return {
      weekStartIso,
      label: formatShortLabel(weekStartIso),
      inflowKes,
      outflowKes,
      netFlowKes,
      contributionsKes: round2(b.contributionsKes),
      repaymentsKes: round2(b.repaymentsKes),
      penaltiesAndInterestKes: round2(b.penaltiesAndInterestKes),
      loansDisbursedKes: round2(b.loansDisbursedKes),
      expensesAndWithdrawalsKes,
      cumulativeNetKes: cumNet,
    };
  });

  const windowWeeks =
    windowRange === '8w'
      ? sortedWeeks.slice(-8)
      : windowRange === '12w'
        ? sortedWeeks.slice(-12)
        : sortedWeeks;
  const weeklySeries =
    windowRange === '8w'
      ? fullSeries.slice(-8)
      : windowRange === '12w'
        ? fullSeries.slice(-12)
        : fullSeries;

  let totalSavingsKes = 0;
  let totalGrowthKes = 0;
  let totalContributionsKes = 0;
  let totalLoanRepaymentsKes = 0;
  let totalPenaltiesAndInterestKes = 0;
  let totalLoansDisbursedKes = 0;
  let totalExpensesKes = 0;
  let totalWithdrawalsKes = 0;

  for (const w of windowWeeks) {
    const b = buckets.get(w)!;
    totalSavingsKes += b.savingsKes;
    totalGrowthKes += b.growthKes;
    totalContributionsKes += b.contributionsKes;
    totalLoanRepaymentsKes += b.repaymentsKes;
    totalPenaltiesAndInterestKes += b.penaltiesAndInterestKes;
    totalLoansDisbursedKes += b.loansDisbursedKes;
    totalExpensesKes += b.expensesKes;
    totalWithdrawalsKes += b.withdrawalsKes;
  }

  const totalInflowKes = round2(
    totalContributionsKes + totalLoanRepaymentsKes + totalPenaltiesAndInterestKes
  );
  const totalOutflowKes = round2(totalLoansDisbursedKes + totalExpensesKes + totalWithdrawalsKes);
  const netFlowKes = round2(totalInflowKes - totalOutflowKes);

  const inflowBreakdown = computeShares([
    {
      key: 'savings',
      label: `Individual Savings (${params.groupConfig.savingsPercentage}%)`,
      amountKes: totalSavingsKes,
      colorKey: 'savings',
    },
    {
      key: 'growth',
      label: `Group Growth (${params.groupConfig.growthPercentage}%)`,
      amountKes: totalGrowthKes,
      colorKey: 'growth',
    },
    {
      key: 'repayments',
      label: 'Loan Repayments',
      amountKes: totalLoanRepaymentsKes,
      colorKey: 'repayment',
    },
    {
      key: 'penalties',
      label: 'Penalties & Interest',
      amountKes: totalPenaltiesAndInterestKes,
      colorKey: 'penalty',
    },
  ]);

  const outflowBreakdown = computeShares([
    {
      key: 'loans_disbursed',
      label: 'Loans Disbursed',
      amountKes: totalLoansDisbursedKes,
      colorKey: 'loan_out',
    },
    {
      key: 'expenses',
      label: 'Group Expenses',
      amountKes: totalExpensesKes,
      colorKey: 'expense',
    },
    {
      key: 'withdrawals',
      label: 'Withdrawals',
      amountKes: totalWithdrawalsKes,
      colorKey: 'withdrawal',
    },
  ]);

  // Member ranking (always reflects lifetime contributions across approved roster)
  const rawMembers = Array.from(memberMap.values());
  const grandMemberContrib = rawMembers.reduce((s, m) => s + m.savingsKes + m.growthKes, 0);

  const memberRows: MemberContributionRow[] = rawMembers
    .map((m) => {
      const contributionTotalKes = round2(m.savingsKes + m.growthKes);
      const totalMemberInflow = round2(contributionTotalKes + m.finesAndRepaymentsKes);
      const paidWeek = round2(m.currentWeekPaidKes);
      const currentWeekStatus: MemberContributionRow['currentWeekStatus'] =
        paidWeek >= weeklyTargetKes
          ? 'paid'
          : paidWeek > 0
            ? 'partial'
            : 'awaiting';
      return {
        uid: m.uid,
        displayName: m.displayName,
        memberCode: m.memberCode,
        savingsKes: round2(m.savingsKes),
        growthKes: round2(m.growthKes),
        contributionTotalKes,
        finesAndRepaymentsKes: round2(m.finesAndRepaymentsKes),
        totalInflowKes: totalMemberInflow,
        weeksContributed: m.weekSet.size,
        currentWeekPaidKes: paidWeek,
        currentWeekStatus,
        sharePercent:
          grandMemberContrib > 0 ? round2((contributionTotalKes / grandMemberContrib) * 100) : 0,
        lastDate: m.lastDate,
      };
    })
    .sort((a, b) => {
      if (b.totalInflowKes !== a.totalInflowKes) return b.totalInflowKes - a.totalInflowKes;
      return a.displayName.localeCompare(b.displayName);
    });

  const paidThisWeekCount = memberRows.filter((r) => r.currentWeekStatus === 'paid').length;
  const partialThisWeekCount = memberRows.filter((r) => r.currentWeekStatus === 'partial').length;
  const awaitingThisWeekCount = memberRows.filter((r) => r.currentWeekStatus === 'awaiting').length;
  const averageContributionPerMemberKes =
    memberRows.length > 0 ? round2(grandMemberContrib / memberRows.length) : 0;
  const topContributor =
    memberRows.length > 0 && memberRows[0].totalInflowKes > 0 ? memberRows[0] : null;

  // Live Verification Pipeline
  const openReqs = paymentRequests.filter(
    (r) =>
      r.status === 'initiated' ||
      r.status === 'awaiting_verification' ||
      r.status === 'under_review'
  );
  const queueSubs = treasurerSubmissions.filter(
    (s) => s.processingStatus === 'pending_review' || s.processingStatus === 'auto_eligible'
  );
  const verifiedSubs = treasurerSubmissions.filter((s) => s.processingStatus === 'verified');
  const blockedSubs = treasurerSubmissions.filter(
    (s) => s.processingStatus === 'rejected' || s.processingStatus === 'duplicate_blocked'
  );

  const pipeline: PaymentPipelineSummary = {
    openPayRequestsCount: openReqs.length,
    openPayRequestsKes: round2(openReqs.reduce((s, r) => s + (Number(r.amountKes) || 0), 0)),
    treasurerQueueCount: queueSubs.length,
    treasurerQueueKes: round2(queueSubs.reduce((s, r) => s + (Number(r.amountKes) || 0), 0)),
    verifiedSubmissionsCount: verifiedSubs.length,
    verifiedSubmissionsKes: round2(verifiedSubs.reduce((s, r) => s + (Number(r.amountKes) || 0), 0)),
    blockedOrRejectedCount: blockedSubs.length,
    blockedOrRejectedKes: round2(blockedSubs.reduce((s, r) => s + (Number(r.amountKes) || 0), 0)),
  };

  return {
    windowRange,
    currentWeekMondayIso,
    weeklyTargetKes,
    weeklySeries,
    totalInflowKes,
    totalOutflowKes,
    netFlowKes,
    totalContributionsKes: round2(totalContributionsKes),
    totalSavingsKes: round2(totalSavingsKes),
    totalGrowthKes: round2(totalGrowthKes),
    totalLoanRepaymentsKes: round2(totalLoanRepaymentsKes),
    totalPenaltiesAndInterestKes: round2(totalPenaltiesAndInterestKes),
    totalLoansDisbursedKes: round2(totalLoansDisbursedKes),
    totalExpensesKes: round2(totalExpensesKes),
    totalWithdrawalsKes: round2(totalWithdrawalsKes),
    inflowBreakdown,
    outflowBreakdown,
    memberRows,
    paidThisWeekCount,
    partialThisWeekCount,
    awaitingThisWeekCount,
    averageContributionPerMemberKes,
    topContributor,
    pipeline,
    hasAnyActivity: fullSeries.length > 0,
  };
}
