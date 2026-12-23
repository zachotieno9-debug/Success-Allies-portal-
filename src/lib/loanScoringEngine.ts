import type { LoanAssessmentRecord } from '../types/portal';
import { addCalendarMonthsIso, daysBetweenIso, type MemberLoanAssessment } from './accounting';

export const GROUP_FOUNDED_DATE_ISO = '2026-10-26';
export const GROUP_ONE_YEAR_ANNIVERSARY_ISO = '2027-10-26';
export const SMS_COLLECTION_START_ISO = '2027-01-04';
export const SMS_ANALYSIS_WINDOW_MONTHS = 6;

export interface SmsFinancialSignalsInput {
  consentGranted: boolean;
  smsCollectionStartDate?: string;
  mpesaMonthlyInflowKes: number;
  fulizaUsageCount6m: number;
  fulizaRepaidOnTimeRatio: number; // 0-100
  hustlerFundRepaymentScore: number; // 0-100
  bankCashflowConsistencyScore: number; // 0-100
  monthlyObligationsKes?: number;
  declaredIncomeBand?: string;
}

export interface SavaSixMonthSmsLoanRating {
  combinedRatingOutOf100: number;
  cooperativeCoreScore: number; // /45
  smsBehaviorScore: number; // /55
  mpesaInflowScore: number; // /20
  fulizaDisciplineScore: number; // /15
  hustlerFundScore: number; // /10
  bankCashflowScore: number; // /10
  riskBand: 'Excellent' | 'Good' | 'Fair' | 'Building History';
  recommendedLoanLimitKes: number;
  anniversaryUnlockDate: string;
  isGroupAnniversaryCompleted: boolean;
  daysUntilAnniversaryUnlock: number;
  smsWindowActive: boolean;
  smsCollectionStartDate: string;
  analysisWindowStartIso: string;
  analysisWindowEndIso: string;
  privacySummary: string;
  reasoningSummary: string;
}

function clampNum(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

export function computeSavaSixMonthSmsLoanRating(params: {
  baseAssessment: MemberLoanAssessment;
  smsAssessment?: LoanAssessmentRecord | null;
  signalsOverride?: Partial<SmsFinancialSignalsInput>;
  asOfDateIso?: string;
}): SavaSixMonthSmsLoanRating {
  const asOf = (params.asOfDateIso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const startIso =
    params.signalsOverride?.smsCollectionStartDate ||
    params.smsAssessment?.smsCollectionStartDate ||
    SMS_COLLECTION_START_ISO;

  const isGroupAnniversaryCompleted = asOf >= GROUP_ONE_YEAR_ANNIVERSARY_ISO;
  const daysUntilAnniversaryUnlock = isGroupAnniversaryCompleted
    ? 0
    : Math.max(0, daysBetweenIso(asOf, GROUP_ONE_YEAR_ANNIVERSARY_ISO));

  const smsWindowActive = asOf >= startIso;
  const rawWindowStart = addCalendarMonthsIso(asOf, -SMS_ANALYSIS_WINDOW_MONTHS);
  const analysisWindowStartIso = rawWindowStart < startIso ? startIso : rawWindowStart;

  const consentGranted =
    params.signalsOverride?.consentGranted ?? params.smsAssessment?.consentGranted ?? false;

  // Cooperative core (scaled cleanly from 100 -> 45 pts)
  const coopRating = params.baseAssessment.rating;
  const cooperativeCoreScore = Math.round(
    (clampNum(coopRating.consistencyScore, 0, 35) / 35) * 20 +
      (clampNum(coopRating.savingsScore, 0, 25) / 25) * 15 +
      (clampNum(coopRating.repaymentScore, 0, 30) / 30) * 10
  );

  // Private 6-month SMS behavior metrics (defaults to neutral baseline until AllyMember syncs from 2027-01-04)
  const mpesaMonthlyInflowKes = Math.max(
    0,
    Number(
      params.signalsOverride?.mpesaMonthlyInflowKes ??
        params.smsAssessment?.mpesaMonthlyInflowKes ??
        0
    ) || 0
  );
  const fulizaUsageCount6m = Math.max(
    0,
    Number(
      params.signalsOverride?.fulizaUsageCount6m ?? params.smsAssessment?.fulizaUsageCount6m ?? 0
    ) || 0
  );
  const fulizaRepaidOnTimeRatio = clampNum(
    Number(
      params.signalsOverride?.fulizaRepaidOnTimeRatio ??
        params.smsAssessment?.fulizaRepaidOnTimeRatio ??
        100
    ),
    0,
    100
  );
  const hustlerFundRepaymentScore = clampNum(
    Number(
      params.signalsOverride?.hustlerFundRepaymentScore ??
        params.smsAssessment?.hustlerFundRepaymentScore ??
        70
    ),
    0,
    100
  );
  const bankCashflowConsistencyScore = clampNum(
    Number(
      params.signalsOverride?.bankCashflowConsistencyScore ??
        params.smsAssessment?.bankCashflowConsistencyScore ??
        params.smsAssessment?.cashflowStabilityScore ??
        65
    ),
    0,
    100
  );

  let mpesaInflowScore = 10; // Neutral starter before SMS sync
  let fulizaDisciplineScore = 10;
  let hustlerFundScore = 6;
  let bankCashflowScore = 6;

  if (consentGranted) {
    // M-Pesa inflow stability (/20): student-friendly tiers from KSh 1,500/mo up to KSh 25,000+/mo
    mpesaInflowScore = Math.round(clampNum(mpesaMonthlyInflowKes / 18000, 0.25, 1) * 20);

    // Fuliza discipline (/15): rewards timely clearance, mildly penalizes heavy unpaid cycles (>30/6mo)
    const cyclePenalty = fulizaUsageCount6m > 30 ? Math.min(5, Math.floor((fulizaUsageCount6m - 30) / 8)) : 0;
    fulizaDisciplineScore = Math.max(
      2,
      Math.round((fulizaRepaidOnTimeRatio / 100) * 15) - cyclePenalty
    );

    // Hustler Fund / digital credit repayment (/10)
    hustlerFundScore = Math.round((hustlerFundRepaymentScore / 100) * 10);

    // Bank / Mobile Wallet consistency (/10)
    bankCashflowScore = Math.round((bankCashflowConsistencyScore / 100) * 10);
  }

  const smsBehaviorScore = clampNum(
    mpesaInflowScore + fulizaDisciplineScore + hustlerFundScore + bankCashflowScore,
    0,
    55
  );
  const combinedRatingOutOf100 = clampNum(cooperativeCoreScore + smsBehaviorScore, 0, 100);

  const riskBand: SavaSixMonthSmsLoanRating['riskBand'] =
    combinedRatingOutOf100 >= 80
      ? 'Excellent'
      : combinedRatingOutOf100 >= 65
        ? 'Good'
        : combinedRatingOutOf100 >= 45
          ? 'Fair'
          : 'Building History';

  // Recommended loan ceiling: anchored strictly to verified 75% savings + pool cap + rating factor
  const baseSavingsCap = Math.max(0, params.baseAssessment.verifiedIndividualSavingsKes);
  const ratingMultiplier =
    combinedRatingOutOf100 >= 80
      ? 1.5
      : combinedRatingOutOf100 >= 65
        ? 1.25
        : combinedRatingOutOf100 >= 45
          ? 1.0
          : 0.75;

  const smsAdjustedSavingsCap = Math.floor(baseSavingsCap * ratingMultiplier);
  const monthlyObligations = Math.max(
    0,
    Number(
      params.signalsOverride?.monthlyObligationsKes ??
        params.smsAssessment?.monthlyObligationsKes ??
        0
    ) || 0
  );
  const netFreeMonthlyCashflow = Math.max(0, mpesaMonthlyInflowKes - monthlyObligations);
  const smsCashflowCap =
    consentGranted && mpesaMonthlyInflowKes > 0
      ? Math.floor(netFreeMonthlyCashflow * 3.5)
      : smsAdjustedSavingsCap;

  const rawRecommended = Math.min(
    smsAdjustedSavingsCap,
    params.baseAssessment.availableUncommittedLendingFundsKes,
    smsCashflowCap > 0 ? smsCashflowCap : smsAdjustedSavingsCap
  );
  const formallyApprovedCeiling = params.baseAssessment.formallyApprovedCeilingKes;
  const recommendedLoanLimitKes =
    formallyApprovedCeiling > 0
      ? Math.min(rawRecommended, formallyApprovedCeiling)
      : Math.max(0, rawRecommended);

  const privacySummary =
    'Zero-Trust Privacy: Raw M-Pesa, Fuliza, Bank, and Hustler Fund SMS messages stay exclusively on your device and inside your encrypted owner-only vault (/users/{uid}/private/loanAssessment). No member, Treasurer, Secretary, Chairperson, or Admin can read your financial SMS data.';

  const reasoningSummary = consentGranted
    ? `SAVA analyzed your trailing 6-month financial SMS window (${analysisWindowStartIso} to ${asOf}) alongside your verified cooperative ledger: Cooperative Core ${cooperativeCoreScore}/45 + Private SMS Behavior ${smsBehaviorScore}/55 = ${combinedRatingOutOf100}/100 (${riskBand}). Estimated post-${GROUP_ONE_YEAR_ANNIVERSARY_ISO} loan limit: KES ${recommendedLoanLimitKes.toLocaleString('en-KE')}.`
    : `Preliminary cooperative score is ${cooperativeCoreScore}/45 plus neutral SMS baseline (${smsBehaviorScore}/55) = ${combinedRatingOutOf100}/100. Enable private financial SMS sync in AllyMember (collecting from ${SMS_COLLECTION_START_ISO}) to refine your full 6-month SAVA credit limit ahead of the ${GROUP_ONE_YEAR_ANNIVERSARY_ISO} 1-year anniversary.`;

  return {
    combinedRatingOutOf100,
    cooperativeCoreScore,
    smsBehaviorScore,
    mpesaInflowScore,
    fulizaDisciplineScore,
    hustlerFundScore,
    bankCashflowScore,
    riskBand,
    recommendedLoanLimitKes,
    anniversaryUnlockDate: GROUP_ONE_YEAR_ANNIVERSARY_ISO,
    isGroupAnniversaryCompleted,
    daysUntilAnniversaryUnlock,
    smsWindowActive,
    smsCollectionStartDate: startIso,
    analysisWindowStartIso,
    analysisWindowEndIso: asOf,
    privacySummary,
    reasoningSummary,
  };
}
