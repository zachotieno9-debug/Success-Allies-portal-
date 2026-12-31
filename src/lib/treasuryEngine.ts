import type {
  AttendanceCheckInRecord,
  ContributionRecord,
  DirectoryMember,
  DisbursementItemRecord,
  DisbursementItemStatus,
  FinancialReconciliationStatus,
  GroupConfig,
  LedgerTransaction,
  LoanRecord,
  ReconciliationSnapshotRecord,
  RepaymentRecord,
  ReversalDecisionRecord,
  ReversalRequestRecord,
  TreasuryAccountRecord,
  TreasuryCommandRecord,
} from '../types/portal';
import {
  OFFICIAL_LOAN_ACTIVATION_DATE_ISO,
  computeGroupFinancialReport,
  computeLoanLivePosition,
  computeMemberFinancialSummary,
  getTodayNairobiIso,
} from './accounting';
import { filterCountedApprovedMembers } from './memberVisibility';

export const REVERSAL_REASON_MAX_LEN = 150;
export const TREASURY_STALE_HOURS = 24;
export const COMMAND_DEFAULT_EXPIRY_HOURS = 24;
export const DISBURSEMENT_INTER_PAYMENT_DELAY_SECONDS = 60;

export function makeEmptyDecision(): ReversalDecisionRecord {
  return {
    status: 'pending',
    uid: '',
    name: '',
    role: '',
    note: '',
    decidedAtIso: '',
  };
}

export function roundKes(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

export function makeUniqueFinancialId(prefix: string): string {
  const stamp = Date.now().toString(36).toUpperCase();
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `${prefix}-${stamp}-${rand}`;
}

export function normalizeMpesaCode(value?: string): string {
  return (value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function isTreasuryBalanceStale(
  account: TreasuryAccountRecord | undefined,
  nowMs: number = Date.now(),
  maxAgeHours: number = TREASURY_STALE_HOURS
): boolean {
  if (!account || !account.hasConfirmedBalance || !account.lastConfirmedAtIso) {
    return true;
  }
  const ts = Date.parse(account.lastConfirmedAtIso);
  if (Number.isNaN(ts)) return true;
  return nowMs - ts > maxAgeHours * 3600 * 1000;
}

export function validateReversalReason(reason: string): {
  valid: boolean;
  trimmed: string;
  length: number;
  error?: string;
} {
  const trimmed = (reason || '').trim();
  if (!trimmed) {
    return {
      valid: false,
      trimmed: '',
      length: 0,
      error: 'Reason for reversal is mandatory.',
    };
  }
  if (trimmed.length > REVERSAL_REASON_MAX_LEN) {
    return {
      valid: false,
      trimmed,
      length: trimmed.length,
      error: `Reason must be ${REVERSAL_REASON_MAX_LEN} characters or fewer.`,
    };
  }
  return { valid: true, trimmed, length: trimmed.length };
}

export function hasDuplicatePendingReversal(
  existingRequests: ReversalRequestRecord[],
  originalEntityType: ReversalRequestRecord['originalEntityType'],
  originalEntityId: string
): boolean {
  return existingRequests.some(
    (req) =>
      req.originalEntityType === originalEntityType &&
      req.originalEntityId === originalEntityId &&
      (req.status === 'PENDING' ||
        req.status === 'APPROVED' ||
        req.status === 'PROCESSING' ||
        req.status === 'REFUNDED')
  );
}

export function isLoanDisbursementWindowOpen(
  groupConfig?: GroupConfig,
  asOfDateIso: string = getTodayNairobiIso()
): { open: boolean; activationDateIso: string; message: string } {
  const activationDateIso =
    (groupConfig?.loanActivationDateIso || '').trim().slice(0, 10) ||
    OFFICIAL_LOAN_ACTIVATION_DATE_ISO;
  const open = asOfDateIso >= activationDateIso;
  return {
    open,
    activationDateIso,
    message: open
      ? `Loan disbursement window is active (effective ${activationDateIso}).`
      : `Ordinary loan disbursement is locked until ${activationDateIso} (first anniversary).`,
  };
}

export function isCommandExpired(
  cmd: TreasuryCommandRecord,
  nowMs: number = Date.now()
): boolean {
  if (!cmd.expiresAtIso) return false;
  const expiryMs = Date.parse(cmd.expiresAtIso);
  if (Number.isNaN(expiryMs)) return false;
  return nowMs > expiryMs;
}

export function canExecuteTreasuryCommand(
  cmd: TreasuryCommandRecord,
  nowMs: number = Date.now()
): { allowed: boolean; reason?: string } {
  if (cmd.status === 'CANCELLED') {
    return { allowed: false, reason: 'Command has been cancelled.' };
  }
  if (cmd.status === 'EXPIRED' || isCommandExpired(cmd, nowMs)) {
    return { allowed: false, reason: 'Command has expired and requires a fresh request.' };
  }
  if (cmd.status === 'COMPLETED') {
    return { allowed: false, reason: 'Command is already completed.' };
  }
  if (cmd.requiresDualApproval) {
    if (
      cmd.chairpersonDecision?.status !== 'approved' ||
      cmd.secretaryDecision?.status !== 'approved'
    ) {
      return {
        allowed: false,
        reason: 'Independent Chairperson AND Secretary approvals are required before execution.',
      };
    }
    if (cmd.chairpersonDecision.uid && cmd.chairpersonDecision.uid === cmd.secretaryDecision.uid) {
      return {
        allowed: false,
        reason: 'Chairperson and Secretary approvals must be completed by two distinct accounts.',
      };
    }
  }
  if (
    cmd.status !== 'APPROVED' &&
    cmd.status !== 'QUEUED' &&
    cmd.status !== 'RECEIVED_BY_DEVICE' &&
    cmd.status !== 'PROCESSING' &&
    cmd.status !== 'AWAITING_PIN' &&
    cmd.status !== 'AWAITING_CONFIRMATION'
  ) {
    return { allowed: false, reason: `Command status ${cmd.status} is not approved for execution.` };
  }
  return { allowed: true };
}

export type MemberDisbursementLifecycleStage =
  | 'NOT_QUEUED'
  | 'ALLOCATION'
  | 'VERIFIED'
  | 'IN_PROGRESS'
  | 'DISBURSED'
  | 'REJECTED'
  | 'FAILED';

export interface MemberDisbursementLifecycleInfo {
  stage: MemberDisbursementLifecycleStage;
  label: string;
  stepIndex: number; // 0 none/halt, 1 Allocation, 2 Verified, 3 Disbursement in Progress, 4 Disbursed
}

export function resolveMemberDisbursementLifecycle(
  item?: Pick<
    DisbursementItemRecord,
    'status' | 'phoneVerifiedByTreasurer' | 'amountKes' | 'verifiedMpesaCode' | 'recipientPhone'
  > | null
): MemberDisbursementLifecycleInfo {
  if (!item) {
    return { stage: 'NOT_QUEUED', label: 'Not Queued', stepIndex: 0 };
  }
  if (item.status === 'COMPLETED' || item.status === 'DISBURSED') {
    return { stage: 'DISBURSED', label: 'Disbursed', stepIndex: 4 };
  }
  if (item.status === 'PROCESSING') {
    return { stage: 'IN_PROGRESS', label: 'Disbursement in Progress', stepIndex: 3 };
  }
  if (item.status === 'REJECTED') {
    return { stage: 'REJECTED', label: 'Rejected', stepIndex: 0 };
  }
  if (item.status === 'FAILED') {
    return { stage: 'FAILED', label: 'Failed — Review', stepIndex: 0 };
  }
  if (item.phoneVerifiedByTreasurer) {
    return { stage: 'VERIFIED', label: 'Verified (Phone Confirmed)', stepIndex: 2 };
  }
  return { stage: 'ALLOCATION', label: 'Allocation (Savings Identified)', stepIndex: 1 };
}

export interface MemberFinancialStatusSummary {
  totalVerifiedContributionsKes: number;
  currentSavingsBalanceKes: number;
  approvedRefundsKes: number;
  pendingReversalCount: number;
  pendingReversalAmountKes: number;
  outstandingLoanBalanceKes: number;
  loanRepaymentStatus: string;
  savingsDisbursementStatus: DisbursementItemStatus | 'NONE';
  loanDisbursementStatus: DisbursementItemStatus | 'NONE';
  latestSavingsDisbursement?: DisbursementItemRecord | null;
  latestLoanDisbursement?: DisbursementItemRecord | null;
  reversals: ReversalRequestRecord[];
  disbursements: DisbursementItemRecord[];
  recentTransactions: LedgerTransaction[];
}

export function computeMemberFinancialStatus(params: {
  memberUid: string;
  transactions: LedgerTransaction[];
  contributions: ContributionRecord[];
  loans: LoanRecord[];
  repayments: RepaymentRecord[];
  attendance: AttendanceCheckInRecord[];
  reversalRequests: ReversalRequestRecord[];
  disbursementItems: DisbursementItemRecord[];
}): MemberFinancialStatusSummary {
  const {
    memberUid,
    transactions,
    contributions,
    loans,
    repayments,
    attendance,
    reversalRequests,
    disbursementItems,
  } = params;

  const summary = computeMemberFinancialSummary(
    memberUid,
    transactions,
    contributions,
    loans,
    repayments,
    attendance
  );

  const memberReversals = reversalRequests
    .filter((r) => r.memberUid === memberUid)
    .sort((a, b) => (b.originalDate || '').localeCompare(a.originalDate || ''));

  const approvedRefundsKes = roundKes(
    memberReversals
      .filter((r) => r.status === 'REFUNDED')
      .reduce((acc, r) => acc + (Number(r.originalAmountKes) || 0), 0)
  );

  const pendingReversals = memberReversals.filter(
    (r) => r.status === 'PENDING' || r.status === 'APPROVED' || r.status === 'PROCESSING'
  );
  const pendingReversalAmountKes = roundKes(
    pendingReversals.reduce((acc, r) => acc + (Number(r.originalAmountKes) || 0), 0)
  );

  const memberLoans = loans.filter((l) => l.memberUid === memberUid);
  const activeLoan = memberLoans.find(
    (l) => l.status === 'disbursed' || l.status === 'overdue'
  );
  let loanRepaymentStatus = 'No active loan';
  if (activeLoan) {
    const pos = computeLoanLivePosition({ loan: activeLoan, repayments });
    if (pos.isOverdue) loanRepaymentStatus = `Overdue (${pos.daysPastDue}d)`;
    else if (pos.isFullyRepaid) loanRepaymentStatus = 'Clearance Pending';
    else loanRepaymentStatus = 'Active — Repaying';
  } else if (memberLoans.some((l) => l.status === 'approved')) {
    loanRepaymentStatus = 'Approved — Awaiting Disbursement';
  } else if (memberLoans.some((l) => l.status === 'pending_treasurer_review' || l.status === 'pending_chairperson_review' || l.status === 'pending_review')) {
    loanRepaymentStatus = 'Application Pending Review';
  } else if (memberLoans.some((l) => l.status === 'cleared' || l.status === 'repaid')) {
    loanRepaymentStatus = 'Previous Loan Cleared';
  }

  const memberDisbursements = disbursementItems.filter((d) => d.memberUid === memberUid);
  const latestSavingsDisb = memberDisbursements.find((d) => d.batchType === 'savings');
  const latestLoanDisb = memberDisbursements.find((d) => d.batchType === 'loan');

  const recentTransactions = transactions
    .filter((t) => t.memberUid === memberUid)
    .sort((a, b) => (b.transactionDate || '').localeCompare(a.transactionDate || ''))
    .slice(0, 20);

  return {
    totalVerifiedContributionsKes: summary.totalContributedKes,
    currentSavingsBalanceKes: summary.individualSavingsBalanceKes,
    approvedRefundsKes,
    pendingReversalCount: pendingReversals.length,
    pendingReversalAmountKes,
    outstandingLoanBalanceKes: summary.outstandingLoanKes,
    loanRepaymentStatus,
    savingsDisbursementStatus: latestSavingsDisb ? latestSavingsDisb.status : 'NONE',
    loanDisbursementStatus: latestLoanDisb ? latestLoanDisb.status : 'NONE',
    latestSavingsDisbursement: latestSavingsDisb || null,
    latestLoanDisbursement: latestLoanDisb || null,
    reversals: memberReversals,
    disbursements: memberDisbursements,
    recentTransactions,
  };
}

export interface EqualDistributionAllocation {
  memberUid: string;
  amountKes: number;
}

export function splitEqualSavingsDistribution(
  totalPoolKes: number,
  recipients: Array<{ memberUid: string; eligibleSavingsKes: number }>
): EqualDistributionAllocation[] {
  if (recipients.length === 0 || totalPoolKes <= 0) return [];
  const totalCents = Math.round(totalPoolKes * 100);
  const baseCents = Math.floor(totalCents / recipients.length);
  let remainderCents = totalCents - baseCents * recipients.length;

  return recipients.map((r) => {
    const extra = remainderCents > 0 ? 1 : 0;
    if (remainderCents > 0) remainderCents -= 1;
    const proposedKes = (baseCents + extra) / 100;
    return {
      memberUid: r.memberUid,
      amountKes: roundKes(Math.min(proposedKes, Math.max(0, r.eligibleSavingsKes))),
    };
  });
}

export interface TreasuryLedgerBuckets {
  mpesaMovements: LedgerTransaction[];
  mshwariMovements: LedgerTransaction[];
  memberSavingsMovements: LedgerTransaction[];
  loanDisbursementMovements: LedgerTransaction[];
  refundMovements: LedgerTransaction[];
  otherMovements: LedgerTransaction[];
}

export function categorizeTreasuryLedgers(
  transactions: LedgerTransaction[]
): TreasuryLedgerBuckets {
  const mpesaMovements: LedgerTransaction[] = [];
  const mshwariMovements: LedgerTransaction[] = [];
  const memberSavingsMovements: LedgerTransaction[] = [];
  const loanDisbursementMovements: LedgerTransaction[] = [];
  const refundMovements: LedgerTransaction[] = [];
  const otherMovements: LedgerTransaction[] = [];

  for (const tx of transactions) {
    const desc = (tx.description || '').toLowerCase();
    if (
      tx.fundCategory === 'mshwari_holding' ||
      tx.type === 'mshwari_deposit' ||
      (tx.fundCategory === 'interest_income' && desc.includes('m-shwari'))
    ) {
      mshwariMovements.push(tx);
    } else if (tx.type === 'reversal' || desc.includes('refund')) {
      refundMovements.push(tx);
    } else if (tx.type === 'loan_disbursement') {
      loanDisbursementMovements.push(tx);
    } else if (tx.fundCategory === 'individual_savings') {
      memberSavingsMovements.push(tx);
    } else if (
      tx.type === 'contribution_growth' ||
      tx.type === 'loan_repayment' ||
      tx.type === 'loan_interest' ||
      tx.type === 'fine' ||
      tx.type === 'penalty_absence' ||
      tx.type === 'penalty_late'
    ) {
      mpesaMovements.push(tx);
    } else {
      otherMovements.push(tx);
    }
  }

  return {
    mpesaMovements,
    mshwariMovements,
    memberSavingsMovements,
    loanDisbursementMovements,
    refundMovements,
    otherMovements,
  };
}

export interface ComputedReconciliation {
  asOfDate: string;
  internalMemberContributionsKes: number;
  internalMemberSavingsKes: number;
  internalGroupGrowthKes: number;
  internalVerifiedDepositsKes: number;
  internalVerifiedWithdrawalsKes: number;
  internalRefundsKes: number;
  internalLoanDisbursementsKes: number;
  internalSavingsDisbursementsKes: number;
  internalMshwariInterestKes: number;
  expectedExternalTotalKes: number;
  confirmedMpesaBalanceKes: number;
  confirmedMshwariBalanceKes: number;
  actualConfirmedTotalKes: number;
  differenceKes: number;
  hasConfirmedExternal: boolean;
  mpesaStale: boolean;
  mshwariStale: boolean;
  status: FinancialReconciliationStatus;
}

export function computeFinancialReconciliation(params: {
  transactions: LedgerTransaction[];
  contributions: ContributionRecord[];
  loans: LoanRecord[];
  repayments: RepaymentRecord[];
  treasuryAccounts: TreasuryAccountRecord[];
  reversalRequests: ReversalRequestRecord[];
  disbursementItems: DisbursementItemRecord[];
  treasuryCommands: TreasuryCommandRecord[];
  asOfDate?: string;
}): ComputedReconciliation {
  const asOfDate = params.asOfDate || getTodayNairobiIso();
  const groupReport = computeGroupFinancialReport(
    params.transactions,
    params.loans,
    params.repayments,
    undefined,
    asOfDate,
    params.contributions
  );

  const internalMemberContributionsKes = roundKes(
    params.contributions
      .filter((c) => c.status === 'posted')
      .reduce((sum, c) => sum + (Number(c.totalAmountKes) || 0), 0)
  );

  const internalVerifiedDepositsKes = roundKes(
    params.treasuryCommands
      .filter((c) => c.commandType === 'DEPOSIT_TO_MSHWARI' && c.status === 'COMPLETED')
      .reduce((sum, c) => sum + (Number(c.amountKes) || 0), 0)
  );

  const internalVerifiedWithdrawalsKes = roundKes(
    params.treasuryCommands
      .filter((c) => c.commandType === 'WITHDRAW_FROM_MSHWARI' && c.status === 'COMPLETED')
      .reduce((sum, c) => sum + (Number(c.amountKes) || 0), 0)
  );

  const internalRefundsKes = roundKes(
    params.reversalRequests
      .filter((r) => r.status === 'REFUNDED')
      .reduce((sum, r) => sum + (Number(r.originalAmountKes) || 0), 0)
  );

  const internalLoanDisbursementsKes = roundKes(
    params.disbursementItems
      .filter((d) => d.batchType === 'loan' && (d.status === 'DISBURSED' || d.status === 'COMPLETED'))
      .reduce((sum, d) => sum + (Number(d.amountKes) || 0), 0) +
      params.transactions
        .filter(
          (t) =>
            t.status === 'posted' &&
            t.type === 'loan_disbursement' &&
            !(t.description || '').includes('[Disbursement Batch')
        )
        .reduce((sum, t) => sum + (Number(t.amountKes) || 0), 0)
  );

  const internalSavingsDisbursementsKes = roundKes(
    params.disbursementItems
      .filter((d) => d.batchType === 'savings' && (d.status === 'DISBURSED' || d.status === 'COMPLETED'))
      .reduce((sum, d) => sum + (Number(d.amountKes) || 0), 0)
  );

  const internalMshwariInterestKes = roundKes(
    params.transactions
      .filter(
        (t) =>
          t.status === 'posted' &&
          t.fundCategory === 'interest_income' &&
          t.direction === 'credit' &&
          (t.description || '').toLowerCase().includes('m-shwari')
      )
      .reduce((sum, t) => sum + (Number(t.amountKes) || 0), 0)
  );

  const mpesaAcc = params.treasuryAccounts.find((a) => a.accountId === 'mpesa_main');
  const mshwariAcc = params.treasuryAccounts.find((a) => a.accountId === 'mshwari_savings');

  const mpesaStale = isTreasuryBalanceStale(mpesaAcc);
  const mshwariStale = isTreasuryBalanceStale(mshwariAcc);

  const hasConfirmedExternal = Boolean(
    (mpesaAcc && mpesaAcc.hasConfirmedBalance) ||
      (mshwariAcc && mshwariAcc.hasConfirmedBalance)
  );

  const confirmedMpesaBalanceKes = mpesaAcc?.hasConfirmedBalance
    ? roundKes(mpesaAcc.confirmedBalanceKes)
    : 0;
  const confirmedMshwariBalanceKes = mshwariAcc?.hasConfirmedBalance
    ? roundKes(mshwariAcc.confirmedBalanceKes)
    : 0;
  const actualConfirmedTotalKes = roundKes(
    confirmedMpesaBalanceKes + confirmedMshwariBalanceKes
  );

  // Expected total external liquidity derived from internal ledger (never overwrites external balances)
  const expectedExternalTotalKes = roundKes(groupReport.closingBalanceKes);
  const differenceKes = hasConfirmedExternal
    ? roundKes(actualConfirmedTotalKes - expectedExternalTotalKes)
    : 0;

  let status: FinancialReconciliationStatus = 'UNVERIFIED_EXTERNAL';
  if (hasConfirmedExternal) {
    status = Math.abs(differenceKes) <= 1 ? 'BALANCED' : 'DISCREPANCY';
  }

  return {
    asOfDate,
    internalMemberContributionsKes,
    internalMemberSavingsKes: groupReport.totalIndividualSavingsPoolKes,
    internalGroupGrowthKes: groupReport.totalGroupGrowthFundKes,
    internalVerifiedDepositsKes,
    internalVerifiedWithdrawalsKes,
    internalRefundsKes,
    internalLoanDisbursementsKes,
    internalSavingsDisbursementsKes,
    internalMshwariInterestKes,
    expectedExternalTotalKes,
    confirmedMpesaBalanceKes,
    confirmedMshwariBalanceKes,
    actualConfirmedTotalKes,
    differenceKes,
    hasConfirmedExternal,
    mpesaStale,
    mshwariStale,
    status,
  };
}

export function buildReconciliationSnapshotPayload(
  rec: ComputedReconciliation,
  actor: { uid: string; name: string },
  note: string
): Omit<ReconciliationSnapshotRecord, 'id' | 'createdAt'> {
  return {
    snapshotId: makeUniqueFinancialId('REC'),
    asOfDate: rec.asOfDate,
    internalMemberContributionsKes: rec.internalMemberContributionsKes,
    internalMemberSavingsKes: rec.internalMemberSavingsKes,
    internalGroupGrowthKes: rec.internalGroupGrowthKes,
    internalVerifiedDepositsKes: rec.internalVerifiedDepositsKes,
    internalVerifiedWithdrawalsKes: rec.internalVerifiedWithdrawalsKes,
    internalRefundsKes: rec.internalRefundsKes,
    internalLoanDisbursementsKes: rec.internalLoanDisbursementsKes,
    internalSavingsDisbursementsKes: rec.internalSavingsDisbursementsKes,
    expectedExternalTotalKes: rec.expectedExternalTotalKes,
    confirmedMpesaBalanceKes: rec.confirmedMpesaBalanceKes,
    confirmedMshwariBalanceKes: rec.confirmedMshwariBalanceKes,
    actualConfirmedTotalKes: rec.actualConfirmedTotalKes,
    differenceKes: rec.differenceKes,
    hasConfirmedExternal: rec.hasConfirmedExternal,
    status: rec.status,
    note: (note || '').trim().slice(0, 400),
    recordedByUid: actor.uid,
    recordedByName: actor.name,
  };
}

export function computePendingDisbursementTotal(
  items: DisbursementItemRecord[]
): number {
  return roundKes(
    items
      .filter((i) => i.status === 'PENDING' || i.status === 'AWAITING_APPROVAL' || i.status === 'PROCESSING')
      .reduce((sum, i) => sum + (Number(i.amountKes) || 0), 0)
  );
}

export function computePendingRefundsTotal(
  reversals: ReversalRequestRecord[]
): number {
  return roundKes(
    reversals
      .filter((r) => r.status === 'PENDING' || r.status === 'APPROVED' || r.status === 'PROCESSING')
      .reduce((sum, r) => sum + (Number(r.originalAmountKes) || 0), 0)
  );
}

export interface ParsedMshwariSmsResult {
  ok: true;
  mpesaCode: string;
  balanceKes: number;
  transactionCostKes: number;
  messageKind: 'balance_inquiry' | 'deposit_confirmation' | 'withdrawal_confirmation';
  summary: string;
}

export interface ParsedMshwariSmsError {
  ok: false;
  error: string;
}

/**
 * Parses official Safaricom M-Shwari balance & confirmation SMS messages, e.g.:
 * "ULTH27AN1C Confirmed . Your M-Shwari Deposit Account balance is Ksh0.00 .Transaction cost Ksh 0.00."
 */
export function parseMshwariBalanceSms(
  rawText: string
): ParsedMshwariSmsResult | ParsedMshwariSmsError {
  const cleaned = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    return { ok: false, error: 'Paste the Safaricom M-Shwari SMS message first.' };
  }

  const codeMatch = cleaned.match(/^([A-Z0-9]{8,14})\s+Confirmed\b/i) ||
    cleaned.match(/\b([A-Z0-9]{10})\b/);
  if (!codeMatch) {
    return {
      ok: false,
      error: 'Could not find a valid M-Pesa confirmation code (e.g. ULTH27AN1C) in the SMS.',
    };
  }
  const mpesaCode = normalizeMpesaCode(codeMatch[1]);

  if (!/m[\s-]?shwari/i.test(cleaned)) {
    return {
      ok: false,
      error: 'This message does not appear to be an M-Shwari SMS message.',
    };
  }

  const balMatch =
    cleaned.match(/M[\s-]?Shwari\s+(?:Deposit\s+Account|Savings\s+Account|Lock\s+Savings)?\s*balance\s+is\s+(?:Ksh|KSh|KES)\.?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i) ||
    cleaned.match(/(?:new|updated|current)\s+M[\s-]?Shwari\s+balance\s+is\s+(?:Ksh|KSh|KES)\.?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i) ||
    cleaned.match(/balance\s+is\s+(?:Ksh|KSh|KES)\.?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i);

  if (!balMatch) {
    return {
      ok: false,
      error: 'Could not detect the M-Shwari balance amount (e.g. "balance is Ksh0.00") in this SMS.',
    };
  }

  const balanceKes = roundKes(Number(balMatch[1].replace(/,/g, '')));
  if (!Number.isFinite(balanceKes) || balanceKes < 0) {
    return { ok: false, error: 'Parsed M-Shwari balance is invalid.' };
  }

  const costMatch = cleaned.match(
    /Transaction\s+cost\s+(?:Ksh|KSh|KES)\.?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i
  );
  const transactionCostKes = costMatch
    ? roundKes(Number(costMatch[1].replace(/,/g, '')))
    : 0;

  let messageKind: ParsedMshwariSmsResult['messageKind'] = 'balance_inquiry';
  if (/transferred\s+to\s+M[\s-]?Shwari|deposited\s+to\s+M[\s-]?Shwari|sent\s+to\s+M[\s-]?Shwari/i.test(cleaned)) {
    messageKind = 'deposit_confirmation';
  } else if (/transferred\s+from\s+M[\s-]?Shwari|withdrawn\s+from\s+M[\s-]?Shwari/i.test(cleaned)) {
    messageKind = 'withdrawal_confirmation';
  }

  return {
    ok: true,
    mpesaCode,
    balanceKes,
    transactionCostKes,
    messageKind,
    summary: `Safaricom M-Shwari SMS (${mpesaCode})`,
  };
}

export interface VerifiedMpesaHoldingSummary {
  verifiedPaymentsTotalKes: number;
  verifiedPaymentsCount: number;
  alreadyDepositedToMshwariKes: number;
  pendingDepositToMshwariKes: number;
  suggestedDepositAmountKes: number;
}

/**
 * Calculates how much verified money received in the Treasurer's M-Pesa (via Ally Treasurer)
 * is ready to be transferred to M-Shwari via *334#.
 */
export function computeVerifiedMpesaHoldingForMshwariDeposit(params: {
  contributions: ContributionRecord[];
  transactions: LedgerTransaction[];
  treasuryCommands: TreasuryCommandRecord[];
  treasurerSubmissions?: Array<{ processingStatus?: string; amountKes?: number; mpesaCode?: string }>;
}): VerifiedMpesaHoldingSummary {
  const postedContributions = params.contributions.filter((c) => c.status === 'posted');
  const contribTotal = roundKes(
    postedContributions.reduce((sum, c) => sum + (Number(c.totalAmountKes) || 0), 0)
  );

  // Also include verified Ally Treasurer submissions not already counted in posted contributions
  const postedCodes = new Set(
    postedContributions
      .map((c) => normalizeMpesaCode(c.referenceCode))
      .filter(Boolean)
  );
  const verifiedSubList = (params.treasurerSubmissions || []).filter(
    (s) => s.processingStatus === 'verified'
  );
  const extraVerifiedSubsTotal = roundKes(
    verifiedSubList
      .filter((s) => {
        const code = normalizeMpesaCode(s.mpesaCode);
        return !code || !postedCodes.has(code);
      })
      .reduce((sum, s) => sum + (Number(s.amountKes) || 0), 0)
  );

  const verifiedPaymentsTotalKes = roundKes(contribTotal + extraVerifiedSubsTotal);
  const verifiedPaymentsCount = postedContributions.length + verifiedSubList.filter((s) => {
    const code = normalizeMpesaCode(s.mpesaCode);
    return !code || !postedCodes.has(code);
  }).length;

  // Deduplicate completed M-Shwari deposits across commands and ledger transactions
  const completedDepositCmds = params.treasuryCommands.filter(
    (c) => c.commandType === 'DEPOSIT_TO_MSHWARI' && c.status === 'COMPLETED'
  );
  const cmdCodes = new Set(
    completedDepositCmds
      .map((c) => normalizeMpesaCode(c.verifiedMpesaCode))
      .filter(Boolean)
  );
  const cmdDepositsTotal = roundKes(
    completedDepositCmds.reduce((sum, c) => sum + (Number(c.amountKes) || 0), 0)
  );
  const extraTxDepositsTotal = roundKes(
    params.transactions
      .filter(
        (t) =>
          t.status === 'posted' &&
          t.type === 'mshwari_deposit' &&
          (!normalizeMpesaCode(t.referenceNumber) || !cmdCodes.has(normalizeMpesaCode(t.referenceNumber)))
      )
      .reduce((sum, t) => sum + (Number(t.amountKes) || 0), 0)
  );

  const alreadyDepositedToMshwariKes = roundKes(cmdDepositsTotal + extraTxDepositsTotal);
  const pendingDepositToMshwariKes = roundKes(
    Math.max(0, verifiedPaymentsTotalKes - alreadyDepositedToMshwariKes)
  );

  return {
    verifiedPaymentsTotalKes,
    verifiedPaymentsCount,
    alreadyDepositedToMshwariKes,
    pendingDepositToMshwariKes,
    suggestedDepositAmountKes: pendingDepositToMshwariKes,
  };
}

export interface PostMeetingDepositReminder {
  active: boolean;
  isPostMeetingCadence: boolean;
  dayName: string;
  pendingDepositKes: number;
  message: string;
}

/**
 * Checks whether Tuesday/Wednesday post-meeting reminder or M-Pesa holding reminder should fire.
 * Nairobi is UTC+3.
 */
export function evaluatePostMeetingDepositReminder(
  pendingDepositKes: number,
  nowMs: number = Date.now()
): PostMeetingDepositReminder {
  const eatOffsetMs = 3 * 60 * 60 * 1000;
  const eatDate = new Date(nowMs + eatOffsetMs);
  const dayOfWeek = eatDate.getUTCDay(); // 0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat
  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const dayName = dayNames[dayOfWeek];

  const pending = roundKes(Math.max(0, pendingDepositKes));
  const isPostMeetingCadence = dayOfWeek === 2 || dayOfWeek === 3; // Tuesday or Wednesday

  if (pending <= 0) {
    return {
      active: false,
      isPostMeetingCadence,
      dayName,
      pendingDepositKes: 0,
      message: 'All verified M-Pesa payments have been deposited to M-Shwari.',
    };
  }

  const message = isPostMeetingCadence
    ? `Post-Meeting Treasury Action (${dayName}): KSh ${pending.toLocaleString('en-KE')} in verified member payments remains in M-Pesa. Deposit to M-Shwari via *334# to secure group funds and earn deposit interest.`
    : `M-Pesa Cash Action: KSh ${pending.toLocaleString('en-KE')} in verified member payments is waiting to be moved to M-Shwari via *334#.`;

  return {
    active: true,
    isPostMeetingCadence,
    dayName,
    pendingDepositKes: pending,
    message,
  };
}

export interface TreasuryCashMismatchAlert {
  hasMismatch: boolean;
  differenceKes: number;
  direction: 'balanced' | 'shortage' | 'surplus';
  explanation: string;
}

/**
 * Checks whether ledger-expected cash matches confirmed Safaricom external holdings.
 */
export function evaluateTreasuryCashMismatch(params: {
  expectedLedgerTotalKes: number;
  actualConfirmedMshwariKes: number;
  pendingMpesaHoldingKes: number;
  hasConfirmedExternal: boolean;
}): TreasuryCashMismatchAlert {
  if (!params.hasConfirmedExternal) {
    return {
      hasMismatch: false,
      differenceKes: 0,
      direction: 'balanced',
      explanation: 'External Safaricom M-Shwari balance has not been confirmed yet. Auto-read SMS or check via *334#.',
    };
  }

  const totalHeldCashKes = roundKes(
    params.actualConfirmedMshwariKes + params.pendingMpesaHoldingKes
  );
  const diff = roundKes(params.expectedLedgerTotalKes - totalHeldCashKes);

  if (Math.abs(diff) < 1.0) {
    return {
      hasMismatch: false,
      differenceKes: 0,
      direction: 'balanced',
      explanation: 'All ledger records reconcile with confirmed external cash holdings.',
    };
  }

  const direction = diff > 0 ? 'shortage' : 'surplus';
  const explanation =
    direction === 'shortage'
      ? `Ledger records expect KSh ${params.expectedLedgerTotalKes.toLocaleString('en-KE')}, but actual cash holdings (M-Shwari KSh ${params.actualConfirmedMshwariKes.toLocaleString('en-KE')} + M-Pesa holding KSh ${params.pendingMpesaHoldingKes.toLocaleString('en-KE')}) total KSh ${totalHeldCashKes.toLocaleString('en-KE')}. Variance: -KSh ${Math.abs(diff).toLocaleString('en-KE')}.`
      : `Actual cash holdings (KSh ${totalHeldCashKes.toLocaleString('en-KE')}) exceed expected ledger balances (KSh ${params.expectedLedgerTotalKes.toLocaleString('en-KE')}) by KSh ${Math.abs(diff).toLocaleString('en-KE')}. Review recent unallocated transactions or fees.`;

  return {
    hasMismatch: true,
    differenceKes: Math.abs(diff),
    direction,
    explanation,
  };
}

export type WeeklyTreasuryReminderWave = 'monday_payment_reminder' | 'tuesday_mshwari_digest';

export interface ResolvedWeeklyReminderWave {
  shouldRun: boolean;
  wave: WeeklyTreasuryReminderWave | null;
  eatDateIso: string;
  eatTimeLabel: string;
  dayName: string;
  reason: string;
}

/**
 * Resolves whether the current UTC timestamp (mapped to Africa/Nairobi EAT, UTC+3)
 * matches the automated Monday 8:00 AM EAT member payment reminder or
 * Tuesday 9:00 AM EAT Treasurer M-Shwari transfer digest window.
 */
export function resolveWeeklyTreasuryReminderWave(
  nowMs: number = Date.now(),
  overrideWave?: string
): ResolvedWeeklyReminderWave {
  const eatOffsetMs = 3 * 60 * 60 * 1000;
  const eatDate = new Date(nowMs + eatOffsetMs);
  const eatDateIso = eatDate.toISOString().slice(0, 10);
  const hh = String(eatDate.getUTCHours()).padStart(2, '0');
  const mm = String(eatDate.getUTCMinutes()).padStart(2, '0');
  const eatTimeLabel = `${hh}:${mm} EAT`;
  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const dayIdx = eatDate.getUTCDay();
  const dayName = dayNames[dayIdx];

  const normalizedOverride = String(overrideWave || '').trim().toLowerCase();
  if (normalizedOverride === 'monday_payment_reminder') {
    return {
      shouldRun: true,
      wave: 'monday_payment_reminder',
      eatDateIso,
      eatTimeLabel,
      dayName,
      reason: 'Manual wave override: monday_payment_reminder.',
    };
  }
  if (normalizedOverride === 'tuesday_mshwari_digest') {
    return {
      shouldRun: true,
      wave: 'tuesday_mshwari_digest',
      eatDateIso,
      eatTimeLabel,
      dayName,
      reason: 'Manual wave override: tuesday_mshwari_digest.',
    };
  }

  // Monday 08:00–08:59 EAT (scheduled cron at 05:00 UTC)
  if (dayIdx === 1 && eatDate.getUTCHours() === 8) {
    return {
      shouldRun: true,
      wave: 'monday_payment_reminder',
      eatDateIso,
      eatTimeLabel,
      dayName,
      reason: 'Scheduled Monday 8:00 AM EAT weekly contribution reminder.',
    };
  }

  // Tuesday 09:00–09:59 EAT (scheduled cron at 06:00 UTC)
  if (dayIdx === 2 && eatDate.getUTCHours() === 9) {
    return {
      shouldRun: true,
      wave: 'tuesday_mshwari_digest',
      eatDateIso,
      eatTimeLabel,
      dayName,
      reason: 'Scheduled Tuesday 9:00 AM EAT Treasurer M-Shwari transfer digest.',
    };
  }

  return {
    shouldRun: false,
    wave: null,
    eatDateIso,
    eatTimeLabel,
    dayName,
    reason: `Outside scheduled reminder windows (${dayName} ${eatTimeLabel}).`,
  };
}

export interface BackupTreasurerContinuityReport {
  primaryTreasurers: DirectoryMember[];
  backupTreasurers: DirectoryMember[];
  eligibleCandidates: DirectoryMember[];
  hasPrimary: boolean;
  hasBackup: boolean;
  isProtected: boolean;
  statusLabel: string;
  recommendation: string;
}

/**
 * Evaluates primary vs backup (Assistant Treasurer) continuity from the approved directory
 * so collections, M-Shwari inquiries, and payouts never stall if one phone is offline.
 */
export function evaluateBackupTreasurerContinuity(
  directory: DirectoryMember[]
): BackupTreasurerContinuityReport {
  const approved = filterCountedApprovedMembers(directory);
  const primaryTreasurers = approved.filter((m) => m.role === 'treasurer');
  const backupTreasurers = approved.filter((m) => m.role === 'assistant_treasurer');
  const eligibleCandidates = approved.filter((m) => m.role === 'member');
  const hasPrimary = primaryTreasurers.length > 0;
  const hasBackup = backupTreasurers.length > 0;
  const isProtected = hasPrimary && hasBackup;

  let statusLabel = 'Protected — Backup Assigned';
  let recommendation =
    'Primary and Assistant Treasurer are active. Both accounts can verify M-Pesa inflows, check M-Shwari balances, and complete payouts.';

  if (!hasPrimary && !hasBackup) {
    statusLabel = 'Action Needed — No Treasurer Assigned';
    recommendation =
      'Assign a primary Treasurer and a backup Assistant Treasurer immediately so group payments and disbursements can proceed.';
  } else if (!hasBackup) {
    statusLabel = 'Backup Recommended';
    recommendation =
      'Assign an approved Assistant Treasurer synced with Ally Treasurer so collections and M-Shwari deposits never stall if the primary Treasurer is offline.';
  } else if (!hasPrimary) {
    statusLabel = 'Backup Active — Primary Needed';
    recommendation =
      'An Assistant Treasurer is active, but no primary Treasurer role is currently assigned.';
  }

  return {
    primaryTreasurers,
    backupTreasurers,
    eligibleCandidates,
    hasPrimary,
    hasBackup,
    isProtected,
    statusLabel,
    recommendation,
  };
}

