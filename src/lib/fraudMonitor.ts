import type {
  ContributionRecord,
  DigitalReceipt,
  FraudAlertRecord,
  FraudAlertSeverity,
  GroupConfig,
  LedgerTransaction,
  LoanRecord,
  RepaymentRecord,
  UserAccount,
} from '../types/portal';
import {
  buildFraudAlertSummary,
  computeLoanLivePosition,
  formatKes,
  getTodayNairobiIso,
} from './accounting';

export function makeAlertCode(): string {
  const datePart = getTodayNairobiIso().replace(/-/g, '');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `FRD-${datePart}-${rand}`;
}

export interface DetectedAnomalyPayload {
  anomalyType: string;
  severity: FraudAlertSeverity;
  title: string;
  explanation: string;
  recommendedAction: string;
  relatedEntityType: FraudAlertRecord['relatedEntityType'];
  relatedEntityId: string;
  memberUid: string;
  memberName: string;
}

export function detectMpesaDuplicateCodeAnomaly(params: {
  code: string;
  memberUid: string;
  memberName: string;
}): DetectedAnomalyPayload {
  return {
    anomalyType: 'DUPLICATE_TRANSACTION_CODE',
    severity: 'high',
    title: `Duplicate M-Pesa Reference Blocked (${params.code})`,
    explanation: `Attempted to post M-Pesa reference code ${params.code} which already exists in recorded ledger entries.`,
    recommendedAction: 'Review existing ledger transaction with this M-Pesa code before taking any action.',
    relatedEntityType: 'mpesa_sms',
    relatedEntityId: params.code,
    memberUid: params.memberUid,
    memberName: params.memberName,
  };
}

export function detectDoubleDisbursementAnomaly(params: {
  loan: LoanRecord;
}): DetectedAnomalyPayload {
  return {
    anomalyType: 'DOUBLE_DISBURSEMENT_ATTEMPT',
    severity: 'critical',
    title: `Blocked Second Disbursement Attempt (${params.loan.memberName})`,
    explanation: `A disbursement was attempted on loan ${params.loan.id || ''} (${formatKes(params.loan.principalKes)}), whose current status is already "${params.loan.status}".`,
    recommendedAction: 'Confirm actual payout ref and disbursement receipt on record; no second payout should occur.',
    relatedEntityType: 'loan',
    relatedEntityId: params.loan.id || '',
    memberUid: params.loan.memberUid,
    memberName: params.loan.memberName,
  };
}

export function detectLoanOverpaymentAttempt(params: {
  loan: LoanRecord;
  attemptedAmountKes: number;
  remainingTotalKes: number;
}): DetectedAnomalyPayload {
  return {
    anomalyType: 'LOAN_BALANCE_OVERPAYMENT_ATTEMPT',
    severity: 'medium',
    title: `Repayment Exceeding Outstanding Balance Blocked (${params.loan.memberName})`,
    explanation: `Attempted to post ${formatKes(params.attemptedAmountKes)} on loan ${params.loan.id || ''}, which exceeds remaining outstanding balance (${formatKes(params.remainingTotalKes)}).`,
    recommendedAction: 'Verify the exact repayment amount and split remaining principal/interest accurately.',
    relatedEntityType: 'repayment',
    relatedEntityId: params.loan.id || '',
    memberUid: params.loan.memberUid,
    memberName: params.loan.memberName,
  };
}

export function detectDuplicateRepaymentRefAnomaly(params: {
  loan: LoanRecord;
  referenceCode: string;
}): DetectedAnomalyPayload {
  return {
    anomalyType: 'DUPLICATE_REPAYMENT_REF',
    severity: 'high',
    title: `Duplicate Repayment Reference Blocked (${params.referenceCode})`,
    explanation: `Repayment reference ${params.referenceCode} already exists in posted repayments or ledger transactions for ${params.loan.memberName}.`,
    recommendedAction: 'Confirm whether this repayment was already posted to prevent double crediting.',
    relatedEntityType: 'repayment',
    relatedEntityId: params.loan.id || params.referenceCode,
    memberUid: params.loan.memberUid,
    memberName: params.loan.memberName,
  };
}

export function detectDuplicateLoanApplicationAnomaly(params: {
  memberUid: string;
  memberName: string;
  existingLoanId: string;
}): DetectedAnomalyPayload {
  return {
    anomalyType: 'DUPLICATE_LOAN_APPLICATION',
    severity: 'medium',
    title: `Concurrent Loan Application Submitted (${params.memberName})`,
    explanation: `${params.memberName} submitted a new loan request while existing loan ${params.existingLoanId} is still pending review or active.`,
    recommendedAction: 'Review open loan queue to confirm whether to merge, clarify, or reject duplicate request.',
    relatedEntityType: 'loan',
    relatedEntityId: params.existingLoanId,
    memberUid: params.memberUid,
    memberName: params.memberName,
  };
}

export function detectUnusualRoleChangeAnomaly(params: {
  targetUser: UserAccount;
  newRole: string;
  newStatus: string;
  actor: UserAccount;
}): DetectedAnomalyPayload {
  return {
    anomalyType: 'UNUSUAL_ROLE_OR_STATUS_CHANGE',
    severity: 'medium',
    title: `Officer Role / Account Change (${params.targetUser.displayName})`,
    explanation: `${params.actor.displayName} updated ${params.targetUser.displayName} from role="${params.targetUser.role}", status="${params.targetUser.status}" to role="${params.newRole}", status="${params.newStatus}".`,
    recommendedAction: 'Verify leadership authorization for office-holder or suspension status changes.',
    relatedEntityType: 'user',
    relatedEntityId: params.targetUser.uid,
    memberUid: params.targetUser.uid,
    memberName: params.targetUser.displayName,
  };
}

export function scanLivePortfolioAnomalies(params: {
  transactions: LedgerTransaction[];
  contributions: ContributionRecord[];
  loans: LoanRecord[];
  repayments: RepaymentRecord[];
  receipts: DigitalReceipt[];
  existingAlerts: FraudAlertRecord[];
  actor: UserAccount;
  groupConfig?: GroupConfig;
}): DetectedAnomalyPayload[] {
  const baseFindings = buildFraudAlertSummary(
    params.transactions,
    params.contributions,
    params.loans,
    params.repayments,
    params.receipts,
    [],
    params.actor
  );

  // Also check any disbursed loan whose total repayments exceed principal + reasonable accrued interest (possible tampering)
  for (const loan of params.loans) {
    if (!loan.id) continue;
    const pos = computeLoanLivePosition({ loan, repayments: params.repayments });
    if (pos.principalRepaidKes > loan.principalKes + 1) {
      baseFindings.push({
        anomalyType: 'LOAN_BALANCE_ANOMALY',
        severity: 'high',
        title: `Principal Repaid Exceeds Disbursed Principal (${loan.memberName})`,
        explanation: `Loan ${loan.id} has ${formatKes(pos.principalRepaidKes)} principal repaid against ${formatKes(loan.principalKes)} disbursed.`,
        recommendedAction: 'Audit repayment postings and reverse any duplicate repayment transaction.',
        relatedEntityType: 'loan',
        relatedEntityId: loan.id,
        memberUid: loan.memberUid,
        memberName: loan.memberName,
      });
    }
  }

  // Deduplicate against alerts already saved in Firestore (OPEN or UNDER_REVIEW or RESOLVED)
  const existingSignatures = new Set(
    params.existingAlerts.map((a) => `${a.anomalyType}|${a.relatedEntityId}|${a.memberUid}`)
  );

  return baseFindings.filter(
    (f) => !existingSignatures.has(`${f.anomalyType}|${f.relatedEntityId}|${f.memberUid}`)
  );
}
