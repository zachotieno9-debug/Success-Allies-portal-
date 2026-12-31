import type {
  ContributionRecord,
  CreditScoreCategory,
  DirectoryMember,
  GroupConfig,
  LedgerTransaction,
  LoanAssessmentRecord,
  LoanRecord,
  RepaymentRecord,
  SavaCoachingLanguage,
} from '../types/portal';
import { filterCountedApprovedMembers } from './memberVisibility';
import {
  addCalendarMonthsIso,
  assessMemberLoanCapacity,
  computeGroupFinancialReport,
  daysBetweenIso,
  formatKes,
  getTodayNairobiIso,
  normalizeEffectiveGroupConfig,
  OFFICIAL_LOAN_ACTIVATION_DATE_ISO,
  type MemberLoanAssessment,
} from './accounting';

export const GROUP_FOUNDED_DATE_ISO = '2026-10-26';
export const GROUP_ONE_YEAR_ANNIVERSARY_ISO = OFFICIAL_LOAN_ACTIVATION_DATE_ISO;
export const SMS_COLLECTION_START_ISO = '2027-01-04';
export const SMS_ANALYSIS_WINDOW_MONTHS = 6;

const FORBIDDEN_RAW_SMS_KEY_RE =
  /rawsms|smsbody|smstext|rawmessage|messagebody|fulltext|otp|pin\b|mpesapin|password|passcode|secret/i;

export interface SmsFinancialSignalsInput {
  consentGranted: boolean;
  smsCollectionStartDate?: string;
  mpesaMonthlyInflowKes: number;
  externalDebtEstimatedKes?: number;
  averageNetMonthlyDisposableKes?: number;
  fulizaUsageCount6m: number;
  fulizaRepaidOnTimeRatio: number; // 0-100
  hustlerFundRepaymentScore: number; // 0-100
  bankCashflowConsistencyScore: number; // 0-100
  monthlyObligationsKes?: number;
  declaredIncomeBand?: string;
  smsMonthsWithData?: number;
  smsTransactionCount6m?: number;
  processedTxHashes?: string[];
}

export interface FiveCeilingBreakdown {
  savingsCeilingKes: number;
  affordabilityCeilingKes: number;
  availableUncommittedGroupFundsKes: number;
  remainingIndividualExposureCapKes: number;
  formallyApprovedCeilingKes: number;
  bindingConstraint: string;
}

export interface SavaCreditPillarBreakdown {
  repaymentHistoryScore: number; // /30
  repaymentHistoryIsProvisionalBaseline: boolean;
  repaymentHistoryLabel: string;
  savingsConsistencyScore: number; // /25
  weeklyContributionScore: number; // /20
  debtAffordabilityScore: number; // /15
  infoReliabilityScore: number; // /10
}

export interface SavaSixMonthSmsLoanRating {
  combinedRatingOutOf100: number;
  creditScoreCategory: CreditScoreCategory;
  pillars: SavaCreditPillarBreakdown;
  fiveCeilings: FiveCeilingBreakdown;
  cooperativeCoreScore: number; // compatibility /45
  smsBehaviorScore: number; // compatibility /55
  mpesaInflowScore: number; // /20
  fulizaDisciplineScore: number; // /15
  hustlerFundScore: number; // /10
  bankCashflowScore: number; // /10
  riskBand: 'Excellent' | 'Good' | 'Fair' | 'Building History';
  currentAvailableLoanLimitKes: number;
  futureEstimatedLoanEligibilityKes: number;
  recommendedLoanLimitKes: number; // simulation / post-activation ceiling
  loanDisbursementEnabled: boolean;
  anniversaryUnlockDate: string;
  isGroupAnniversaryCompleted: boolean;
  daysUntilAnniversaryUnlock: number;
  smsWindowActive: boolean;
  smsCollectionStartDate: string;
  analysisWindowStartIso: string;
  analysisWindowEndIso: string;
  whatImproved: string[];
  whatReduced: string[];
  missingInfo: string[];
  howToImprove: string[];
  privacySummary: string;
  reasoningSummary: string;
}

function clampNum(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

export function classifyCreditScoreCategory(scoreOutOf100: number): CreditScoreCategory {
  const s = clampNum(Math.round(scoreOutOf100), 0, 100);
  if (s >= 85) return 'Excellent';
  if (s >= 70) return 'Good';
  if (s >= 55) return 'Moderate';
  if (s >= 40) return 'High Risk';
  return 'Very High Risk';
}

export function detectForbiddenRawSmsFields(payload: Record<string, unknown>): string[] {
  const flagged: string[] = [];
  for (const key of Object.keys(payload || {})) {
    if (FORBIDDEN_RAW_SMS_KEY_RE.test(key)) {
      flagged.push(key);
    }
  }
  return flagged;
}

/**
 * Deduplicates incoming AllyMember transaction hashes cleanly and merges ONLY structured numeric/summary
 * financial fields — NEVER raw SMS text, personal chat messages, OTPs, PINs, or passwords.
 */
export function sanitizeAndMergeStructuredSmsMetrics(params: {
  existing?: LoanAssessmentRecord | null;
  incoming: Record<string, unknown>;
  uid: string;
}): {
  ok: true;
  payload: Omit<LoanAssessmentRecord, 'id' | 'createdAt' | 'updatedAt'>;
  newlyAcceptedHashes: number;
  duplicateHashesIgnored: number;
} | {
  ok: false;
  error: string;
  rejectedKeys: string[];
} {
  const forbiddenKeys = detectForbiddenRawSmsFields(params.incoming);
  if (forbiddenKeys.length > 0) {
    return {
      ok: false,
      error: `Zero-trust rejection: raw SMS text, OTPs, PINs, or passwords must never leave the device (${forbiddenKeys.join(', ')}).`,
      rejectedKeys: forbiddenKeys,
    };
  }

  const prevHashes = Array.isArray(params.existing?.processedTxHashes)
    ? params.existing!.processedTxHashes.filter((h): h is string => typeof h === 'string' && h.length > 0)
    : [];
  const hashSet = new Set(prevHashes);
  const incomingHashes = Array.isArray(params.incoming.processedTxHashes)
    ? (params.incoming.processedTxHashes as unknown[])
        .filter((h): h is string => typeof h === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(h.trim()))
        .map((h) => h.trim())
    : [];

  let newlyAcceptedHashes = 0;
  let duplicateHashesIgnored = 0;
  for (const h of incomingHashes) {
    if (hashSet.has(h)) {
      duplicateHashesIgnored += 1;
    } else {
      hashSet.add(h);
      newlyAcceptedHashes += 1;
    }
  }
  // Keep latest 180 deduplicated fingerprints within Firestore document limits
  const mergedHashes = Array.from(hashSet).slice(-180);

  const consentGranted = Boolean(
    params.incoming.consentGranted ?? params.existing?.consentGranted ?? false
  );
  const inflow = Math.max(
    0,
    Math.round(
      Number(params.incoming.mpesaMonthlyInflowKes ?? params.existing?.mpesaMonthlyInflowKes ?? 0) || 0
    )
  );
  const obligations = Math.max(
    0,
    Math.round(
      Number(params.incoming.monthlyObligationsKes ?? params.existing?.monthlyObligationsKes ?? 0) || 0
    )
  );
  const externalDebt = Math.max(
    0,
    Math.round(
      Number(
        params.incoming.externalDebtEstimatedKes ?? params.existing?.externalDebtEstimatedKes ?? obligations
      ) || 0
    )
  );
  const disposable =
    typeof params.incoming.averageNetMonthlyDisposableKes === 'number'
      ? Math.max(0, Math.round(params.incoming.averageNetMonthlyDisposableKes))
      : Math.max(0, inflow - obligations);

  const smsMonthsWithData = clampNum(
    Math.round(
      Number(params.incoming.smsMonthsWithData ?? params.existing?.smsMonthsWithData ?? (consentGranted && inflow > 0 ? 1 : 0)) || 0
    ),
    0,
    12
  );
  const smsTransactionCount6m = Math.max(
    mergedHashes.length,
    Math.round(
      Number(params.incoming.smsTransactionCount6m ?? params.existing?.smsTransactionCount6m ?? mergedHashes.length) || 0
    )
  );

  return {
    ok: true,
    newlyAcceptedHashes,
    duplicateHashesIgnored,
    payload: {
      userId: params.uid,
      consentGranted,
      consentUpdatedAtIso: getTodayNairobiIso(),
      consentMethod: consentGranted
        ? params.incoming.sourceApp === 'ally_member'
          ? 'ally_member'
          : 'website'
        : 'revoked',
      cashflowStabilityScore: clampNum(
        Math.round(
          Number(
            params.incoming.cashflowStabilityScore ??
              params.incoming.bankCashflowConsistencyScore ??
              params.existing?.cashflowStabilityScore ??
              65
          )
        ),
        0,
        100
      ),
      declaredIncomeBand:
        typeof params.incoming.declaredIncomeBand === 'string'
          ? params.incoming.declaredIncomeBand.trim().slice(0, 80)
          : params.existing?.declaredIncomeBand || '',
      monthlyObligationsKes: obligations,
      externalDebtEstimatedKes: externalDebt,
      averageNetMonthlyDisposableKes: disposable,
      notes:
        typeof params.incoming.notes === 'string'
          ? params.incoming.notes.trim().slice(0, 400)
          : params.existing?.notes || '',
      smsCollectionStartDate:
        params.existing?.smsCollectionStartDate || SMS_COLLECTION_START_ISO,
      analysisWindowMonths: SMS_ANALYSIS_WINDOW_MONTHS,
      smsMonthsWithData,
      smsTransactionCount6m,
      processedTxHashes: mergedHashes,
      mpesaMonthlyInflowKes: inflow,
      fulizaUsageCount6m: Math.max(
        0,
        Math.round(Number(params.incoming.fulizaUsageCount6m ?? params.existing?.fulizaUsageCount6m ?? 0) || 0)
      ),
      fulizaRepaidOnTimeRatio: clampNum(
        Math.round(
          Number(
            params.incoming.fulizaRepaidOnTimeRatio ?? params.existing?.fulizaRepaidOnTimeRatio ?? 100
          )
        ),
        0,
        100
      ),
      hustlerFundRepaymentScore: clampNum(
        Math.round(
          Number(
            params.incoming.hustlerFundRepaymentScore ??
              params.existing?.hustlerFundRepaymentScore ??
              70
          )
        ),
        0,
        100
      ),
      bankCashflowConsistencyScore: clampNum(
        Math.round(
          Number(
            params.incoming.bankCashflowConsistencyScore ??
              params.existing?.bankCashflowConsistencyScore ??
              65
          )
        ),
        0,
        100
      ),
      anniversaryUnlockDate: GROUP_ONE_YEAR_ANNIVERSARY_ISO,
      lastSmsSyncAtIso: new Date().toISOString(),
      sourceApp: params.incoming.sourceApp === 'ally_member' ? 'ally_member' : 'website',
    },
  };
}

export function computeSavaSixMonthSmsLoanRating(params: {
  baseAssessment: MemberLoanAssessment;
  smsAssessment?: LoanAssessmentRecord | null;
  signalsOverride?: Partial<SmsFinancialSignalsInput>;
  groupConfig?: GroupConfig | null;
  asOfDateIso?: string;
}): SavaSixMonthSmsLoanRating {
  const asOf = (params.asOfDateIso || getTodayNairobiIso()).slice(0, 10);
  const startIso =
    params.signalsOverride?.smsCollectionStartDate ||
    params.smsAssessment?.smsCollectionStartDate ||
    SMS_COLLECTION_START_ISO;

  const activationDateIso =
    params.groupConfig?.loanActivationDateIso &&
    /^\d{4}-\d{2}-\d{2}$/.test(params.groupConfig.loanActivationDateIso)
      ? params.groupConfig.loanActivationDateIso
      : params.baseAssessment.loanActivationDateIso || GROUP_ONE_YEAR_ANNIVERSARY_ISO;

  const isGroupAnniversaryCompleted = asOf >= activationDateIso;
  const daysUntilAnniversaryUnlock = isGroupAnniversaryCompleted
    ? 0
    : Math.max(0, daysBetweenIso(asOf, activationDateIso));

  const smsWindowActive = asOf >= startIso;
  const rawWindowStart = addCalendarMonthsIso(asOf, -SMS_ANALYSIS_WINDOW_MONTHS);
  const analysisWindowStartIso = rawWindowStart < startIso ? startIso : rawWindowStart;

  const consentGranted =
    params.signalsOverride?.consentGranted ?? params.smsAssessment?.consentGranted ?? false;

  const coopRating = params.baseAssessment.rating;

  // Read private SMS signals (strictly optional/consented; non-consent never locks a member out of fair ledger assessment)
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
  const monthlyObligations = Math.max(
    0,
    Number(
      params.signalsOverride?.monthlyObligationsKes ??
        params.smsAssessment?.monthlyObligationsKes ??
        0
    ) || 0
  );
  const externalDebtEstimatedKes = Math.max(
    monthlyObligations,
    Number(
      params.signalsOverride?.externalDebtEstimatedKes ??
        params.smsAssessment?.externalDebtEstimatedKes ??
        monthlyObligations
    ) || 0
  );
  const smsMonthsWithData = clampNum(
    Number(
      params.signalsOverride?.smsMonthsWithData ??
        params.smsAssessment?.smsMonthsWithData ??
        (consentGranted && mpesaMonthlyInflowKes > 0 ? 6 : 0)
    ) || 0,
    0,
    12
  );

  // =========================================================================
  // DETERMINISTIC 100-POINT CREDIT RUBRIC (exact weights: 30 + 25 + 20 + 15 + 10)
  // =========================================================================

  // A. Loan repayment history (30 pts): provisional fair baseline if no prior group loan
  const hasPriorGroupLoan = coopRating.hasPriorLoanHistory;
  let repaymentHistoryScore = clampNum(Math.round(coopRating.repaymentScore), 0, 30);
  let repaymentHistoryIsProvisionalBaseline = false;
  let repaymentHistoryLabel = coopRating.repaymentHistoryLabel;

  if (!hasPriorGroupLoan) {
    repaymentHistoryIsProvisionalBaseline = true;
    // Never award unfair 0/30 when member has no prior group loan: baseline 20/30, refined up to 28 if external digital repayment is strong & consented
    if (consentGranted && smsMonthsWithData > 0) {
      const externalRepaymentAvg =
        fulizaRepaidOnTimeRatio * 0.55 + hustlerFundRepaymentScore * 0.45;
      repaymentHistoryScore = clampNum(Math.round(14 + (externalRepaymentAvg / 100) * 14), 14, 28);
      repaymentHistoryLabel = `Provisional baseline (${repaymentHistoryScore}/30): no prior group loan; supported by external repayment history`;
    } else {
      repaymentHistoryScore = 20;
      repaymentHistoryLabel =
        'Provisional baseline (20/30): no prior group loan history recorded yet';
    }
  } else if (consentGranted && smsMonthsWithData > 0 && fulizaRepaidOnTimeRatio < 70) {
    // Only adjust downward when external repayment punctuality is weak
    repaymentHistoryScore = Math.max(8, repaymentHistoryScore - 4);
  }

  // B. Savings consistency (25 pts)
  let savingsConsistencyScore = clampNum(Math.round(coopRating.savingsScore), 0, 25);
  if (consentGranted && smsMonthsWithData > 0 && mpesaMonthlyInflowKes > 0) {
    const bankBonus = Math.round(((bankCashflowConsistencyScore - 60) / 40) * 2);
    savingsConsistencyScore = clampNum(savingsConsistencyScore + bankBonus, 0, 25);
  }

  // C. Weekly contribution reliability (20 pts)
  const penaltyImpact =
    params.baseAssessment.netPenaltiesOwedKes > 0
      ? Math.min(4, Math.ceil(params.baseAssessment.netPenaltiesOwedKes / 100))
      : 0;
  const weeklyContributionScore = clampNum(
    Math.round((clampNum(coopRating.consistencyScore, 0, 35) / 35) * 20) - penaltyImpact,
    0,
    20
  );

  // D. Debt burden & repayment affordability (15 pts)
  // Responsible Fuliza usage (100% on-time repayment) MUST NOT be penalized!
  let debtAffordabilityScore = 10; // fair neutral baseline without private SMS telemetry
  const netDisposableKes = Math.max(0, mpesaMonthlyInflowKes - externalDebtEstimatedKes);
  if (consentGranted && mpesaMonthlyInflowKes > 0) {
    const debtToInflowRatio = externalDebtEstimatedKes / Math.max(1, mpesaMonthlyInflowKes);
    const affordabilityPoints =
      debtToInflowRatio <= 0.2
        ? 8
        : debtToInflowRatio <= 0.35
          ? 7
          : debtToInflowRatio <= 0.5
            ? 5
            : debtToInflowRatio <= 0.7
              ? 3
              : 1;
    // Chronic cycle risk only triggers if unpaid ratio is poor OR extreme repeat dependence (>30/6mo & <90% repaid)
    const fulizaResponsiblePoints = Math.round((fulizaRepaidOnTimeRatio / 100) * 7);
    const chronicCyclePenalty =
      fulizaUsageCount6m > 30 && fulizaRepaidOnTimeRatio < 90
        ? Math.min(4, Math.floor((fulizaUsageCount6m - 30) / 8))
        : fulizaRepaidOnTimeRatio < 65
          ? 2
          : 0;
    debtAffordabilityScore = clampNum(
      affordabilityPoints + fulizaResponsiblePoints - chronicCyclePenalty,
      0,
      15
    );
  } else if (params.baseAssessment.verifiedIndividualSavingsKes >= 2000 && params.baseAssessment.outstandingLoanKes === 0) {
    debtAffordabilityScore = 11;
  }

  // E. Financial information reliability (10 pts)
  const hasIncomeBand = Boolean(
    (params.signalsOverride?.declaredIncomeBand ?? params.smsAssessment?.declaredIncomeBand ?? '').trim()
  );
  const infoReliabilityScore = clampNum(
    (params.baseAssessment.totalPostedContributionsCount > 0 ? 3 : 1) +
      (hasIncomeBand ? 2 : 0) +
      (consentGranted ? Math.min(5, smsMonthsWithData >= 6 ? 5 : smsMonthsWithData >= 3 ? 4 : 3) : 1),
    0,
    10
  );

  const combinedRatingOutOf100 = clampNum(
    repaymentHistoryScore +
      savingsConsistencyScore +
      weeklyContributionScore +
      debtAffordabilityScore +
      infoReliabilityScore,
    0,
    100
  );
  const creditScoreCategory = classifyCreditScoreCategory(combinedRatingOutOf100);

  // Backwards-compatible sub-scores preserved for UI meters and legacy tests
  const cooperativeCoreScore = clampNum(
    Math.round(
      (clampNum(coopRating.consistencyScore, 0, 35) / 35) * 20 +
        (clampNum(coopRating.savingsScore, 0, 25) / 25) * 15 +
        (clampNum(coopRating.repaymentScore, 0, 30) / 30) * 10
    ),
    0,
    45
  );

  let mpesaInflowScore = 10;
  let fulizaDisciplineScore = 10;
  let hustlerFundScore = 6;
  let bankCashflowScore = 6;
  if (consentGranted) {
    mpesaInflowScore = Math.round(clampNum(mpesaMonthlyInflowKes / 18000, 0.25, 1) * 20);
    const fulizaChronicPenalty =
      fulizaUsageCount6m > 30 && fulizaRepaidOnTimeRatio < 90
        ? Math.min(5, Math.floor((fulizaUsageCount6m - 30) / 8))
        : 0;
    fulizaDisciplineScore = Math.max(
      2,
      Math.round((fulizaRepaidOnTimeRatio / 100) * 15) - fulizaChronicPenalty
    );
    hustlerFundScore = Math.round((hustlerFundRepaymentScore / 100) * 10);
    bankCashflowScore = Math.round((bankCashflowConsistencyScore / 100) * 10);
  }
  const smsBehaviorScore = clampNum(
    mpesaInflowScore + fulizaDisciplineScore + hustlerFundScore + bankCashflowScore,
    0,
    55
  );

  const riskBand: SavaSixMonthSmsLoanRating['riskBand'] =
    combinedRatingOutOf100 >= 85
      ? 'Excellent'
      : combinedRatingOutOf100 >= 70
        ? 'Good'
        : combinedRatingOutOf100 >= 55
          ? 'Fair'
          : 'Building History';

  // =========================================================================
  // 5-CEILING BORROWING LIMIT CALCULATION (lowest of 5 controls)
  // =========================================================================
  const baseSavingsKes = Math.max(0, params.baseAssessment.verifiedIndividualSavingsKes);
  const multiplier = clampNum(
    combinedRatingOutOf100 >= 85
      ? 1.5
      : combinedRatingOutOf100 >= 70
        ? 1.25
        : combinedRatingOutOf100 >= 55
          ? 1.0
          : 0.75,
    0.5,
    Math.max(1.5, params.baseAssessment.provisionalSavingsMultiplier || 1.5)
  );
  const savingsCeilingKes = Math.max(0, Math.floor(baseSavingsKes * multiplier));

  const rateFrac = ((params.groupConfig?.loanInterestRatePercent || 3) / 100);
  const affordabilityBasisKes =
    consentGranted && mpesaMonthlyInflowKes > 0
      ? netDisposableKes
      : params.baseAssessment.affordabilityBasedMaxKes;
  const affordabilityCeilingKes =
    consentGranted && mpesaMonthlyInflowKes > 0
      ? Math.max(0, Math.floor((netDisposableKes * 0.65) / (1 / 12 + 0.65 * rateFrac)))
      : Math.max(0, affordabilityBasisKes);

  const availableUncommittedGroupFundsKes = Math.max(
    0,
    Math.floor(params.baseAssessment.availableUncommittedLendingFundsKes)
  );
  const remainingIndividualExposureCapKes = Math.max(
    0,
    Math.floor(savingsCeilingKes - params.baseAssessment.outstandingLoanKes)
  );
  const formallyApprovedCeilingKes = Math.max(
    0,
    Math.floor(params.baseAssessment.formallyApprovedCeilingKes || 0)
  );

  const ceilingEntries: Array<{ label: string; cap: number }> = [
    { label: 'Savings multiplier ceiling', cap: savingsCeilingKes },
    { label: 'Repayment affordability ceiling', cap: affordabilityCeilingKes },
    { label: 'Uncommitted group lending pool', cap: availableUncommittedGroupFundsKes },
    { label: 'Remaining individual exposure cap', cap: remainingIndividualExposureCapKes },
    ...(formallyApprovedCeilingKes > 0
      ? [{ label: 'Formally approved policy cap', cap: formallyApprovedCeilingKes }]
      : []),
  ];

  const lowestCeiling = ceilingEntries.reduce(
    (best, cur) => (cur.cap < best.cap ? cur : best),
    ceilingEntries[0]
  );

  const futureEstimatedLoanEligibilityKes = Math.max(0, Math.floor(lowestCeiling.cap));
  const recommendedLoanLimitKes = futureEstimatedLoanEligibilityKes;
  const loanDisbursementEnabled =
    isGroupAnniversaryCompleted && params.baseAssessment.eligible;
  const currentAvailableLoanLimitKes = loanDisbursementEnabled
    ? futureEstimatedLoanEligibilityKes
    : 0;

  // Transparent diagnostic explanations
  const whatImproved: string[] = [];
  const whatReduced: string[] = [];
  const missingInfo: string[] = [];
  const howToImprove: string[] = [];

  if (weeklyContributionScore >= 16) {
    whatImproved.push(`Strong weekly KSh 200 contribution consistency (${weeklyContributionScore}/20).`);
  } else {
    whatReduced.push(`Contribution reliability is currently ${weeklyContributionScore}/20.`);
    howToImprove.push('Keep weekly KSh 200 deposits verified every week without missed weeks.');
  }

  if (savingsConsistencyScore >= 18) {
    whatImproved.push(`Healthy verified 75% individual savings (${formatKes(baseSavingsKes)} · ${savingsConsistencyScore}/25).`);
  } else {
    whatReduced.push(`Savings consistency score is ${savingsConsistencyScore}/25.`);
    howToImprove.push('Grow your verified 75% savings ledger and keep meeting attendance penalty-free.');
  }

  if (repaymentHistoryIsProvisionalBaseline) {
    missingInfo.push('No prior Success Allies loan history yet (fair provisional baseline applied).');
    whatImproved.push(repaymentHistoryLabel);
  } else if (repaymentHistoryScore >= 24) {
    whatImproved.push(`Verified loan repayment track record (${repaymentHistoryScore}/30).`);
  } else {
    whatReduced.push(`Loan repayment score affected by arrears/late history (${repaymentHistoryScore}/30).`);
    howToImprove.push('Clear any overdue loan balances on schedule to restore your 30-pt repayment pillar.');
  }

  if (params.baseAssessment.netPenaltiesOwedKes > 0) {
    whatReduced.push(`Unpaid attendance/group penalties of ${formatKes(params.baseAssessment.netPenaltiesOwedKes)}.`);
    howToImprove.push('Settle unpaid meeting penalties via Treasurer verification.');
  }

  if (consentGranted) {
    if (fulizaRepaidOnTimeRatio >= 95 && fulizaUsageCount6m > 0) {
      whatImproved.push(`Responsible Fuliza clearance (${fulizaRepaidOnTimeRatio}% repaid on time).`);
    } else if (fulizaRepaidOnTimeRatio < 85) {
      whatReduced.push(`External digital credit punctuality below 85% (${fulizaRepaidOnTimeRatio}% on-time).`);
      howToImprove.push('Clear Fuliza and Hustler Fund facilities on time before due dates.');
    }
    if (smsMonthsWithData < 6) {
      missingInfo.push(`AllyMember has ${smsMonthsWithData}/6 months of financial SMS telemetry so far.`);
      howToImprove.push('Keep AllyMember private SMS monitoring enabled through a full 6-month cycle.');
    }
  } else {
    missingInfo.push('Optional AllyMember financial SMS sync not enabled (assessed via verified ledger only).');
    howToImprove.push('Optionally grant private SMS telemetry consent in AllyMember to refine affordability accuracy.');
  }

  if (!hasIncomeBand) {
    missingInfo.push('Declared income band and monthly obligations not yet updated.');
    howToImprove.push('Update your declared monthly income band and obligations below for accurate affordability checks.');
  }

  if (whatImproved.length === 0) {
    whatImproved.push('Approved cooperative membership active and building savings toward 26 October 2027.');
  }
  if (howToImprove.length === 0) {
    howToImprove.push('Maintain your disciplined weekly savings and clean penalty record until loan activation.');
  }

  const privacySummary =
    'Zero-Trust Privacy: Raw M-Pesa, Fuliza, Bank, and Hustler Fund SMS messages, personal chats, OTPs, PINs, and passwords never leave your device. Only structured encrypted metrics sit in owner-only /users/{uid}/private/loanAssessment, inaccessible to officers or other members.';

  const reasoningSummary = !loanDisbursementEnabled
    ? `Pre-Activation Mode (opens ${activationDateIso}): Current Available Loan Limit is KSh 0.00. Preliminary Score: ${combinedRatingOutOf100}/100 (${creditScoreCategory}). Simulation-only estimated future post-${activationDateIso} ceiling: ${formatKes(futureEstimatedLoanEligibilityKes)}.`
    : `Active Programme Score: ${combinedRatingOutOf100}/100 (${creditScoreCategory}). Available Loan Limit: ${formatKes(currentAvailableLoanLimitKes)} (lowest of 5 controls: ${lowestCeiling.label}).`;

  return {
    combinedRatingOutOf100,
    creditScoreCategory,
    pillars: {
      repaymentHistoryScore,
      repaymentHistoryIsProvisionalBaseline,
      repaymentHistoryLabel,
      savingsConsistencyScore,
      weeklyContributionScore,
      debtAffordabilityScore,
      infoReliabilityScore,
    },
    fiveCeilings: {
      savingsCeilingKes,
      affordabilityCeilingKes,
      availableUncommittedGroupFundsKes,
      remainingIndividualExposureCapKes,
      formallyApprovedCeilingKes,
      bindingConstraint: lowestCeiling.label,
    },
    cooperativeCoreScore,
    smsBehaviorScore,
    mpesaInflowScore,
    fulizaDisciplineScore,
    hustlerFundScore,
    bankCashflowScore,
    riskBand,
    currentAvailableLoanLimitKes,
    futureEstimatedLoanEligibilityKes,
    recommendedLoanLimitKes,
    loanDisbursementEnabled,
    anniversaryUnlockDate: activationDateIso,
    isGroupAnniversaryCompleted,
    daysUntilAnniversaryUnlock,
    smsWindowActive,
    smsCollectionStartDate: startIso,
    analysisWindowStartIso,
    analysisWindowEndIso: asOf,
    whatImproved,
    whatReduced,
    missingInfo,
    howToImprove,
    privacySummary,
    reasoningSummary,
  };
}

/**
 * Deterministic tri-lingual explanation generator (English, Kiswahili, Kenyan Sheng)
 * strictly grounded in the deterministic 100-point rubric and 2027-10-26 activation gate.
 */
export function buildTriLingualLoanExplanation(params: {
  memberName: string;
  rating: SavaSixMonthSmsLoanRating;
  verifiedSavingsKes: number;
  language: SavaCoachingLanguage;
}): string {
  const first = (params.memberName || 'Member').trim().split(/\s+/)[0] || 'Member';
  const r = params.rating;
  const p = r.pillars;
  const futureLimit = formatKes(r.futureEstimatedLoanEligibilityKes);
  const currentLimit = r.loanDisbursementEnabled ? formatKes(r.currentAvailableLoanLimitKes) : 'KSh 0.00';

  if (params.language === 'sw') {
    return [
      `Habari ${first}! Alama yako ya sasa ya SAVA ni ${r.combinedRatingOutOf100}/100 (${r.creditScoreCategory}).`,
      `Mgawanyo: Historia ya Marejesho ${p.repaymentHistoryScore}/30${p.repaymentHistoryIsProvisionalBaseline ? ' (msingi wa haki bila mkopo wa awali)' : ''}, Uthabiti wa Akiba ${p.savingsConsistencyScore}/25, Michango ya Kila Wiki ${p.weeklyContributionScore}/20, Uwezo wa Kulipa ${p.debtAffordabilityScore}/15, na Uhakika wa Taarifa ${p.infoReliabilityScore}/10.`,
      !r.loanDisbursementEnabled
        ? `Ukomo wa mkopo unaopatikana sasa ni ${currentLimit} kwa sababu mpango rasmi wa mikopo ya Success Allies unaanza tarehe ${r.anniversaryUnlockDate} (26 Oktoba 2027). Kulingana na akiba yako ya ${formatKes(params.verifiedSavingsKes)}, makadirio ya baadaye (simulation pekee) ni ${futureLimit}.`
        : `Kiwango chako cha juu cha mkopo kinachopatikana sasa ni ${currentLimit} (kikomo kinachobana zaidi: ${r.fiveCeilings.bindingConstraint}).`,
      `Hatua ya kuboresha: ${r.howToImprove[0] || 'Endelea kuweka michango ya kila wiki kwa wakati.'}`,
    ].join(' ');
  }

  if (params.language === 'sheng') {
    return [
      `Sasa ${first}! Score yako ya SAVA saa hii ni ${r.combinedRatingOutOf100}/100 (${r.creditScoreCategory}).`,
      `Breakdown iko hivi: Loan Repayment ${p.repaymentHistoryScore}/30, Savings Consistency ${p.savingsConsistencyScore}/25, Weekly Contributions ${p.weeklyContributionScore}/20, Debt & Affordability ${p.debtAffordabilityScore}/15, na Data Reliability ${p.infoReliabilityScore}/10.`,
      !r.loanDisbursementEnabled
        ? `Saa hii available loan limit bado ni ${currentLimit} ju mikopo ya Success Allies inafunguka official tarehe 26 October 2027 (${r.daysUntilAnniversaryUnlock} days zimebaki). Lakini ukikaa hivi na savings zako za ${formatKes(params.verifiedSavingsKes)}, simulation inaonyesha future limit yako inaweza fika kama ${futureLimit}.`
        : `Available loan limit yako saa hii ni ${currentLimit} (capped by ${r.fiveCeilings.bindingConstraint}).`,
      `Tip ya ku-boost score: ${r.howToImprove[0] || 'Endelea kupiga KSh 200 weekly bila ku-skip na ku-clear Fuliza kwa time.'}`,
    ].join(' ');
  }

  return [
    `Hello ${first}, your SAVA Credit Intelligence score is ${r.combinedRatingOutOf100}/100 (${r.creditScoreCategory}).`,
    `Pillar breakdown: Repayment History ${p.repaymentHistoryScore}/30${p.repaymentHistoryIsProvisionalBaseline ? ' (fair provisional baseline — no prior group loan)' : ''}, Savings Consistency ${p.savingsConsistencyScore}/25, Weekly Contribution Reliability ${p.weeklyContributionScore}/20, Debt & Affordability ${p.debtAffordabilityScore}/15, and Information Reliability ${p.infoReliabilityScore}/10.`,
    !r.loanDisbursementEnabled
      ? `Your Current Available Loan Limit is strictly ${currentLimit} because the Success Allies loan programme officially activates on ${r.anniversaryUnlockDate} (26 October 2027). Based on your verified 75% savings of ${formatKes(params.verifiedSavingsKes)}, your simulation-only future estimated eligibility is ${futureLimit}.`
      : `Your Current Available Loan Limit is ${currentLimit} (lowest of the 5 borrowing controls; binding constraint: ${r.fiveCeilings.bindingConstraint}).`,
    `Next best step: ${r.howToImprove[0] || 'Maintain steady weekly KSh 200 contributions and timely repayments.'}`,
  ].join(' ');
}

export interface TreasurerMemberReadinessRow {
  memberUid: string;
  memberName: string;
  memberCode: string;
  verifiedSavingsKes: number;
  contributionReliabilityPct: number;
  netPenaltiesOwedKes: number;
  ledgerCreditScore: number;
  category: CreditScoreCategory;
  currentAvailableLimitKes: number;
  projectedPostActivationLimitKes: number;
  reviewFlag: 'Healthy' | 'Unpaid Penalties' | 'Irregular Contributions' | 'Low Info Baseline';
}

export interface TreasurerFinancialIntelligenceOverview {
  asOfDateIso: string;
  loanActivationDateIso: string;
  isLoanProgrammeActive: boolean;
  totalVerifiedSavingsPoolKes: number;
  totalGrowthFundKes: number;
  availableUncommittedLendingFundsKes: number;
  projectedTotalEligibleDemandKes: number;
  poolAdequacyRatioPct: number;
  categoryDistribution: Record<CreditScoreCategory, number>;
  flaggedMembersCount: number;
  memberReadinessRows: TreasurerMemberReadinessRow[];
}

/**
 * Computes Treasurer & Chairperson SAVA Financial Intelligence using ONLY verified cooperative
 * ledger records. NEVER reads or exposes any member's private SMS assessment data.
 */
export function computeTreasurerFinancialIntelligence(params: {
  members: DirectoryMember[];
  groupConfig: GroupConfig;
  transactions: LedgerTransaction[];
  contributions: ContributionRecord[];
  loans: LoanRecord[];
  repayments: RepaymentRecord[];
  asOfDateIso?: string;
}): TreasurerFinancialIntelligenceOverview {
  const effectiveConfig = normalizeEffectiveGroupConfig(params.groupConfig);
  const asOf = (params.asOfDateIso || getTodayNairobiIso()).slice(0, 10);
  const activationDateIso =
    effectiveConfig.loanActivationDateIso || GROUP_ONE_YEAR_ANNIVERSARY_ISO;
  const isLoanProgrammeActive = asOf >= activationDateIso;

  const groupRep = computeGroupFinancialReport(
    params.transactions,
    params.loans,
    params.repayments,
    undefined,
    undefined,
    params.contributions
  );

  const categoryDistribution: Record<CreditScoreCategory, number> = {
    Excellent: 0,
    Good: 0,
    Moderate: 0,
    'High Risk': 0,
    'Very High Risk': 0,
  };

  const approvedMembers = filterCountedApprovedMembers(params.members);
  const memberReadinessRows: TreasurerMemberReadinessRow[] = [];
  let availableUncommittedLendingFundsKes = 0;

  for (const member of approvedMembers) {
    const base = assessMemberLoanCapacity({
      member: {
        uid: member.uid,
        displayName: member.displayName,
        joinedDate: member.joinedDate,
      },
      groupConfig: effectiveConfig,
      transactions: params.transactions,
      contributions: params.contributions,
      loans: params.loans,
      repayments: params.repayments,
      asOfDateIso: asOf,
    });
    availableUncommittedLendingFundsKes = base.availableUncommittedLendingFundsKes;

    // Ledger-only evaluation (smsAssessment: null strictly guarantees zero private SMS access)
    const ledgerOnly = computeSavaSixMonthSmsLoanRating({
      baseAssessment: base,
      smsAssessment: null,
      groupConfig: effectiveConfig,
      asOfDateIso: asOf,
    });

    categoryDistribution[ledgerOnly.creditScoreCategory] += 1;
    const reliabilityPct = Math.round((ledgerOnly.pillars.weeklyContributionScore / 20) * 100);
    const reviewFlag: TreasurerMemberReadinessRow['reviewFlag'] =
      base.netPenaltiesOwedKes > 0
        ? 'Unpaid Penalties'
        : reliabilityPct < 55
          ? 'Irregular Contributions'
          : base.totalPostedContributionsCount === 0
            ? 'Low Info Baseline'
            : 'Healthy';

    memberReadinessRows.push({
      memberUid: member.uid,
      memberName: member.displayName,
      memberCode: member.memberCode,
      verifiedSavingsKes: base.verifiedIndividualSavingsKes,
      contributionReliabilityPct: reliabilityPct,
      netPenaltiesOwedKes: base.netPenaltiesOwedKes,
      ledgerCreditScore: ledgerOnly.combinedRatingOutOf100,
      category: ledgerOnly.creditScoreCategory,
      currentAvailableLimitKes: ledgerOnly.currentAvailableLoanLimitKes,
      projectedPostActivationLimitKes: ledgerOnly.futureEstimatedLoanEligibilityKes,
      reviewFlag,
    });
  }

  memberReadinessRows.sort((a, b) => b.ledgerCreditScore - a.ledgerCreditScore);
  const projectedTotalEligibleDemandKes = memberReadinessRows.reduce(
    (sum, r) => sum + r.projectedPostActivationLimitKes,
    0
  );
  const poolAdequacyRatioPct =
    projectedTotalEligibleDemandKes > 0
      ? Math.round((availableUncommittedLendingFundsKes / projectedTotalEligibleDemandKes) * 100)
      : 100;

  return {
    asOfDateIso: asOf,
    loanActivationDateIso: activationDateIso,
    isLoanProgrammeActive,
    totalVerifiedSavingsPoolKes: groupRep.totalIndividualSavingsPoolKes,
    totalGrowthFundKes: groupRep.totalGroupGrowthFundKes,
    availableUncommittedLendingFundsKes,
    projectedTotalEligibleDemandKes,
    poolAdequacyRatioPct,
    categoryDistribution,
    flaggedMembersCount: memberReadinessRows.filter((r) => r.reviewFlag !== 'Healthy').length,
    memberReadinessRows,
  };
}
