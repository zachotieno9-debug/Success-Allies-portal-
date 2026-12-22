import type {
  AttendanceCheckInRecord,
  ContributionRecord,
  GroupConfig,
  LedgerTransaction,
  PaymentCategory,
  PaymentCategoryId,
  PaymentRequestRecord,
  TreasurerAllocationAccount,
  TreasurerAutoCategory,
  TreasurerMatchingResult,
  TreasurerProcessingStatus,
  TreasurerSubmissionRecord,
} from '../types/portal';

export interface IncomingMpesaClassification {
  autoCategory: TreasurerAutoCategory;
  defaultAllocation: TreasurerAllocationAccount | '';
  label: string;
  accountLabel: string;
  growthKes: number;
  savingsKes: number;
  requiresManualAllocation: boolean;
}

/**
 * Deterministic amount-based categorization for incoming M-Pesa transactions:
 * - Exact KSh 200 (or weeklyContributionKes) -> Weekly Contribution (25% Growth / 75% Savings split)
 * - Exact KSh 50 (or latePenaltyKes) -> Meeting Late Penalty
 * - Exact KSh 100 (or absencePenaltyKes) -> Meeting Absence Penalty
 * - Any other / partial amount -> Unclassified / Pending Treasurer Review
 */
export function classifyIncomingMpesaAmount(
  amountKes: number,
  groupConfig: Pick<
    GroupConfig,
    'weeklyContributionKes' | 'growthPercentage' | 'savingsPercentage' | 'latePenaltyKes' | 'absencePenaltyKes'
  >
): IncomingMpesaClassification {
  const rounded = Math.round((Number(amountKes) || 0) * 100) / 100;
  const weekly = Math.round((Number(groupConfig.weeklyContributionKes) || 200) * 100) / 100;
  const late = Math.round((Number(groupConfig.latePenaltyKes) || 50) * 100) / 100;
  const absence = Math.round((Number(groupConfig.absencePenaltyKes) || 100) * 100) / 100;

  if (weekly > 0 && Math.abs(rounded - weekly) < 0.01) {
    const growthPct = Number(groupConfig.growthPercentage) || 25;
    const growthKes = Math.round((rounded * growthPct) / 100);
    const savingsKes = Math.max(0, Math.round(rounded - growthKes));
    return {
      autoCategory: 'contribution',
      defaultAllocation: 'contribution',
      label: `Weekly Contribution (${growthPct}% Growth / ${100 - growthPct}% Savings)`,
      accountLabel: 'Weekly Contributions Account',
      growthKes,
      savingsKes,
      requiresManualAllocation: false,
    };
  }

  if (late > 0 && Math.abs(rounded - late) < 0.01) {
    return {
      autoCategory: 'penalty_late',
      defaultAllocation: 'penalty_late',
      label: 'Meeting Late Arrival Penalty Fee',
      accountLabel: 'Late Arrival Penalty Fee Account',
      growthKes: 0,
      savingsKes: 0,
      requiresManualAllocation: false,
    };
  }

  if (absence > 0 && Math.abs(rounded - absence) < 0.01) {
    return {
      autoCategory: 'penalty_absence',
      defaultAllocation: 'penalty_absence',
      label: 'Meeting Absence Penalty Fee',
      accountLabel: 'Meeting Absence Penalty Fee Account',
      growthKes: 0,
      savingsKes: 0,
      requiresManualAllocation: false,
    };
  }

  return {
    autoCategory: 'unclassified_partial',
    defaultAllocation: '',
    label: 'Other / Partial Amount — Pending Review',
    accountLabel: 'Awaiting Treasurer Account Selection',
    growthKes: 0,
    savingsKes: 0,
    requiresManualAllocation: true,
  };
}

export function resolvePaymentCategoryMetadata(category: PaymentCategory): {
  categoryId: PaymentCategoryId;
  categoryName: string;
  targetAccount: string;
} {
  switch (category) {
    case 'contribution':
      return {
        categoryId: 'WEEKLY_CONTRIBUTION',
        categoryName: 'Weekly Contribution (25% Growth / 75% Savings)',
        targetAccount: 'M-Shwari Holding & Member Contribution Ledger',
      };
    case 'fine':
      return {
        categoryId: 'MEETING_PENALTY',
        categoryName: 'Meeting Penalty / Fine',
        targetAccount: 'Group Penalty Income Ledger',
      };
    case 'loan_repayment':
      return {
        categoryId: 'LOAN_REPAYMENT',
        categoryName: 'Loan Repayment (Reducing Balance)',
        targetAccount: 'Group Loan Receivable & Growth Interest Ledger',
      };
    case 'other':
    default:
      return {
        categoryId: 'OTHER_GROUP_PAYMENT',
        categoryName: 'Other Approved Group Payment',
        targetAccount: 'Group Growth / Individual Savings Ledger',
      };
  }
}

/**
 * Normalizes Kenyan phone numbers (+2547..., 2547..., 07..., 01..., +2541...)
 * to canonical 12-digit form (e.g. "254712345678") when complete, or strips spaces/punctuation.
 */
export function normalizeKenyaPhone(raw: string): string {
  const cleaned = raw.trim().replace(/[\s\-().]/g, '');
  if (!cleaned) return '';
  if (cleaned.includes('*')) {
    return cleaned.replace(/^\+/, '');
  }
  const digits = cleaned.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('254') && digits.length === 12) {
    return digits;
  }
  if ((digits.startsWith('07') || digits.startsWith('01')) && digits.length === 10) {
    return `254${digits.slice(1)}`;
  }
  if ((digits.startsWith('7') || digits.startsWith('1')) && digits.length === 9) {
    return `254${digits}`;
  }
  return digits;
}

/**
 * Compares two phone strings supporting full canonical KE format (+254/07/01)
 * as well as masked M-Pesa phone formats like "254712***890" or "0712***890".
 */
export function phonesMatchKenyan(a: string, b: string): boolean {
  const na = normalizeKenyaPhone(a);
  const nb = normalizeKenyaPhone(b);
  if (!na || !nb) return false;
  if (!na.includes('*') && !nb.includes('*')) {
    return na === nb;
  }
  const checkMasked = (masked: string, full: string): boolean => {
    const cleanFull = full.replace(/^\+/, '');
    const mNorm = masked.startsWith('0') ? `254${masked.slice(1)}` : masked;
    const parts = mNorm.split(/\*+/).filter(Boolean);
    if (parts.length === 2) {
      return (
        cleanFull.startsWith(parts[0]) &&
        cleanFull.endsWith(parts[1]) &&
        cleanFull.length >= parts[0].length + parts[1].length
      );
    }
    if (parts.length === 1 && parts[0].length >= 3) {
      return cleanFull.endsWith(parts[0]) || cleanFull.startsWith(parts[0]);
    }
    return false;
  };
  if (na.includes('*') && !nb.includes('*')) return checkMasked(na, nb);
  if (nb.includes('*') && !na.includes('*')) return checkMasked(nb, na);
  return na === nb;
}

function normalizeNameTokens(name: string): string[] {
  return name
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

function scoreNameMatch(senderName: string, targetName: string): {
  score: number;
  exact: boolean;
  overlapCount: number;
} {
  const cleanA = senderName.trim().toUpperCase().replace(/\s+/g, ' ');
  const cleanB = targetName.trim().toUpperCase().replace(/\s+/g, ' ');
  if (!cleanA || !cleanB) return { score: 0, exact: false, overlapCount: 0 };
  if (cleanA === cleanB) return { score: 28, exact: true, overlapCount: normalizeNameTokens(cleanA).length };

  const tokensA = normalizeNameTokens(cleanA);
  const tokensB = normalizeNameTokens(cleanB);
  if (tokensA.length === 0 || tokensB.length === 0) {
    return { score: 0, exact: false, overlapCount: 0 };
  }

  let overlapCount = 0;
  for (const t of tokensA) {
    if (tokensB.includes(t)) overlapCount++;
  }
  const minLen = Math.min(tokensA.length, tokensB.length);
  if (overlapCount >= 2 && overlapCount === minLen) {
    return { score: 24, exact: false, overlapCount };
  }
  if (overlapCount >= 2) {
    return { score: 18, exact: false, overlapCount };
  }
  if (overlapCount === 1 && minLen === 1) {
    return { score: 10, exact: false, overlapCount };
  }
  return { score: overlapCount > 0 ? 6 : 0, exact: false, overlapCount };
}

export function isDuplicateMpesaReferenceCode(params: {
  mpesaCode: string;
  existingContributions?: ContributionRecord[];
  existingTransactions?: LedgerTransaction[];
  existingPaymentRequests?: PaymentRequestRecord[];
}): boolean {
  const clean = params.mpesaCode.trim().toUpperCase();
  if (!clean) return false;
  if (
    (params.existingContributions || []).some(
      (c) => c.status === 'posted' && (c.referenceCode || '').trim().toUpperCase() === clean
    )
  ) {
    return true;
  }
  if (
    (params.existingTransactions || []).some(
      (t) => t.status === 'posted' && (t.referenceNumber || '').trim().toUpperCase() === clean
    )
  ) {
    return true;
  }
  if (
    (params.existingPaymentRequests || []).some(
      (r) => r.status === 'verified' && (r.mpesaCode || '').trim().toUpperCase() === clean
    )
  ) {
    return true;
  }
  return false;
}

export function findReusableOpenPaymentRequest(params: {
  existingRequests: PaymentRequestRecord[];
  memberUid: string;
  category: PaymentCategory;
  amountKes: number;
  relatedEntityType?: '' | 'loan' | 'attendance' | 'contribution';
  relatedEntityId?: string;
  nowMs?: number;
  maxAgeMs?: number;
}): {
  reusableRequest: PaymentRequestRecord | null;
  awaitingRequest: PaymentRequestRecord | null;
} {
  const nowMs = params.nowMs ?? Date.now();
  const maxAgeMs = params.maxAgeMs ?? 12 * 60 * 60 * 1000;
  const roundedAmount = Math.round(params.amountKes);
  const relType = params.relatedEntityType || '';
  const relId = (params.relatedEntityId || '').trim();

  const matchesIntent = (r: PaymentRequestRecord) =>
    r.memberUid === params.memberUid &&
    r.category === params.category &&
    Math.round(r.amountKes) === roundedAmount &&
    (r.relatedEntityType || '') === relType &&
    (r.relatedEntityId || '').trim() === relId;

  const initiatedMatches = params.existingRequests.filter((r) => {
    if (r.status !== 'initiated' || !matchesIntent(r)) return false;
    if (r.expiresAtIso) {
      const expMs = Date.parse(r.expiresAtIso);
      if (Number.isFinite(expMs) && nowMs > expMs) return false;
    }
    const createdMs = r.createdAt?.toMillis?.();
    if (typeof createdMs === 'number' && nowMs - createdMs > maxAgeMs) return false;
    return true;
  });

  const awaitingMatches = params.existingRequests.filter(
    (r) =>
      (r.status === 'awaiting_verification' || r.status === 'under_review') &&
      matchesIntent(r)
  );

  return {
    reusableRequest: initiatedMatches[0] || null,
    awaitingRequest: awaitingMatches[0] || null,
  };
}

export interface MpesaCandidateInput {
  mpesaCode: string;
  amountKes: number;
  senderName?: string;
  senderPhone?: string;
  recipientPhone?: string;
  recipientName?: string;
  txDate?: string;
  txTime?: string;
  direction?: 'received' | 'sent' | 'unknown';
  preferredRequestId?: string;
}

export interface MemberMatchProfile {
  uid: string;
  displayName: string;
  mpesaName?: string;
  aliases?: string[];
  memberCode?: string;
  phone?: string;
}

export interface PaymentRequestMatchCandidate {
  requestId: string;
  memberUid: string;
  memberName: string;
  category: PaymentCategory;
  amountKes: number;
  score: number;
  signals: string[];
}

export interface MpesaRequestMatchEvaluation {
  matchingResult: TreasurerMatchingResult;
  processingStatus: TreasurerProcessingStatus;
  confidence: number;
  matchedRequestId: string;
  matchedMemberUid: string;
  matchedMemberName: string;
  candidateRequestIds: string[];
  candidates: PaymentRequestMatchCandidate[];
  explanation: string;
}

/**
 * Multi-signal correlation engine matching an M-Pesa confirmation candidate
 * against pending website/AllyMember paymentRequests.
 *
 * Security invariant: Sender name alone is NEVER considered sufficient proof for exact_match.
 */
export function matchTransactionToPaymentRequests(params: {
  candidate: MpesaCandidateInput;
  pendingRequests: PaymentRequestRecord[];
  members: MemberMatchProfile[];
  officialTreasurerPhone?: string;
  existingContributions: ContributionRecord[];
  existingTransactions: LedgerTransaction[];
  existingPaymentRequests?: PaymentRequestRecord[];
}): MpesaRequestMatchEvaluation {
  const cleanCode = params.candidate.mpesaCode.trim().toUpperCase();
  const roundedAmount = Math.round(Number(params.candidate.amountKes) || 0);
  const senderName = (params.candidate.senderName || '').trim();
  const senderPhone = (params.candidate.senderPhone || '').trim();
  const recipientPhone = (params.candidate.recipientPhone || '').trim();
  const officialPhone = (params.officialTreasurerPhone || '').trim();

  if (!cleanCode || cleanCode.length < 4 || roundedAmount <= 0) {
    return {
      matchingResult: 'mismatch',
      processingStatus: 'pending_review',
      confidence: 0,
      matchedRequestId: '',
      matchedMemberUid: '',
      matchedMemberName: '',
      candidateRequestIds: [],
      candidates: [],
      explanation: 'Missing valid M-Pesa transaction reference code or positive amount.',
    };
  }

  if (params.candidate.direction === 'sent') {
    return {
      matchingResult: 'mismatch',
      processingStatus: 'pending_review',
      confidence: 0,
      matchedRequestId: '',
      matchedMemberUid: '',
      matchedMemberName: '',
      candidateRequestIds: [],
      candidates: [],
      explanation: 'Outbound "sent" M-Pesa transaction cannot match an incoming member payment.',
    };
  }

  if (
    isDuplicateMpesaReferenceCode({
      mpesaCode: cleanCode,
      existingContributions: params.existingContributions,
      existingTransactions: params.existingTransactions,
      existingPaymentRequests: params.existingPaymentRequests,
    })
  ) {
    return {
      matchingResult: 'duplicate_reference',
      processingStatus: 'duplicate_blocked',
      confidence: 0,
      matchedRequestId: '',
      matchedMemberUid: '',
      matchedMemberName: '',
      candidateRequestIds: [],
      candidates: [],
      explanation: `M-Pesa reference ${cleanCode} is already posted in the ledger. Duplicate blocked.`,
    };
  }

  const recipientMismatch =
    Boolean(recipientPhone && officialPhone) && !phonesMatchKenyan(recipientPhone, officialPhone);
  if (recipientMismatch) {
    return {
      matchingResult: 'mismatch',
      processingStatus: 'pending_review',
      confidence: 10,
      matchedRequestId: '',
      matchedMemberUid: '',
      matchedMemberName: '',
      candidateRequestIds: [],
      candidates: [],
      explanation: `Recipient number (${recipientPhone}) does not match configured Treasurer phone (${officialPhone}).`,
    };
  }

  const openRequests = params.pendingRequests.filter(
    (r) =>
      r.id &&
      (r.status === 'initiated' ||
        r.status === 'awaiting_verification' ||
        r.status === 'under_review')
  );

  const memberByUid = new Map<string, MemberMatchProfile>();
  for (const m of params.members) {
    memberByUid.set(m.uid, m);
  }

  const evaluated: PaymentRequestMatchCandidate[] = [];

  for (const req of openRequests) {
    if (!req.id) continue;
    const reqAmount = Math.round(req.amountKes);
    if (reqAmount !== roundedAmount) continue;

    let score = 20; // exact KES amount match baseline
    const signals: string[] = [`Exact amount KSh ${roundedAmount}`];

    if (params.candidate.preferredRequestId && params.candidate.preferredRequestId === req.id) {
      score += 20;
      signals.push('Preferred request ID match');
    }

    const reqCode = (req.mpesaCode || '').trim().toUpperCase();
    const codeCorroborated = Boolean(reqCode && reqCode === cleanCode);
    if (codeCorroborated) {
      score += 55;
      signals.push('M-Pesa code matches member-submitted request');
    } else if (reqCode && reqCode !== cleanCode) {
      score -= 25;
      signals.push('Request already holds a different M-Pesa code');
    }

    const memberProfile = memberByUid.get(req.memberUid);
    const phoneMatch = Boolean(
      senderPhone && memberProfile?.phone && phonesMatchKenyan(senderPhone, memberProfile.phone)
    );
    if (phoneMatch) {
      score += 30;
      signals.push('Sender phone matches registered member');
    }

    const portalNameEval = scoreNameMatch(senderName, req.memberName);
    const aliasLabels = [
      memberProfile?.mpesaName || '',
      req.memberMpesaName || '',
      ...(memberProfile?.aliases || []),
    ]
      .map((s) => s.trim())
      .filter(Boolean);
    let mpesaNameEval = { score: 0, exact: false, overlapCount: 0 };
    for (const lbl of aliasLabels) {
      const ev = scoreNameMatch(senderName, lbl);
      if (ev.score > mpesaNameEval.score || (ev.score === mpesaNameEval.score && ev.exact)) {
        mpesaNameEval = ev;
      }
    }
    const bestNameEval =
      mpesaNameEval.score > portalNameEval.score ? mpesaNameEval : portalNameEval;
    const matchedViaMpesaAlias =
      mpesaNameEval.score > 0 && mpesaNameEval.score >= portalNameEval.score;

    if (bestNameEval.score > 0) {
      score += bestNameEval.score;
      if (matchedViaMpesaAlias) {
        signals.push(
          bestNameEval.exact
            ? 'Exact registered M-Pesa name / alias match'
            : `Registered M-Pesa name / alias token match (${bestNameEval.overlapCount} token(s))`
        );
      } else {
        signals.push(
          bestNameEval.exact
            ? 'Exact sender name match'
            : `Name token match (${bestNameEval.overlapCount} token(s))`
        );
      }
    }

    if (recipientPhone && req.treasurerPhone && phonesMatchKenyan(recipientPhone, req.treasurerPhone)) {
      score += 10;
      signals.push('Receiving Treasurer phone verified');
    }

    // Timing sanity check: payment should not predate request creation by > 1 day
    if (params.candidate.txDate && req.createdAt?.toMillis) {
      const txMs = Date.parse(`${params.candidate.txDate}T12:00:00+03:00`);
      const reqMs = req.createdAt.toMillis();
      if (Number.isFinite(txMs)) {
        const diffHours = (txMs - reqMs) / (1000 * 60 * 60);
        if (diffHours >= -24 && diffHours <= 168) {
          score += 10;
          signals.push('Within expected timing window');
        } else if (diffHours < -48) {
          score -= 20;
          signals.push('SMS date predates payment request');
        }
      }
    }

    // Enforce rule: Sender name alone must NEVER be sufficient proof
    const hasNonNameCorroboration =
      codeCorroborated ||
      phoneMatch ||
      Boolean(params.candidate.preferredRequestId && params.candidate.preferredRequestId === req.id);

    evaluated.push({
      requestId: req.id,
      memberUid: req.memberUid,
      memberName: req.memberName,
      category: req.category,
      amountKes: req.amountKes,
      score: hasNonNameCorroboration ? Math.min(100, Math.max(0, score)) : Math.min(68, Math.max(0, score)),
      signals,
    });
  }

  evaluated.sort((a, b) => b.score - a.score);

  if (evaluated.length === 0) {
    // Attempt advisory member identification (never auto-posted)
    const nameMatches = senderName
      ? params.members.filter(
          (m) =>
            scoreNameMatch(senderName, m.displayName).score >= 18 ||
            (m.mpesaName ? scoreNameMatch(senderName, m.mpesaName).score >= 18 : false) ||
            (m.aliases?.some((al) => scoreNameMatch(senderName, al).score >= 18) ?? false)
        )
      : [];
    const phoneMatches = senderPhone
      ? params.members.filter((m) => m.phone && phonesMatchKenyan(senderPhone, m.phone))
      : [];
    const uniqueMember =
      phoneMatches.length === 1
        ? phoneMatches[0]
        : nameMatches.length === 1
          ? nameMatches[0]
          : null;

    return {
      matchingResult: 'unmatched',
      processingStatus: 'pending_review',
      confidence: uniqueMember ? 35 : 0,
      matchedRequestId: '',
      matchedMemberUid: uniqueMember?.uid || '',
      matchedMemberName: uniqueMember?.displayName || '',
      candidateRequestIds: [],
      candidates: [],
      explanation: uniqueMember
        ? `No pending payment request of KSh ${roundedAmount} found, though sender resembles ${uniqueMember.displayName}. Review manually.`
        : `No pending payment request matches KSh ${roundedAmount} for Ref ${cleanCode}.`,
    };
  }

  const top = evaluated[0];
  const runnerUp = evaluated[1];
  const clearMargin = !runnerUp || top.score - runnerUp.score >= 15;

  // Determine whether top match has sufficient independent signals beyond name-only
  const topReq = openRequests.find((r) => r.id === top.requestId);
  const topHasCode = Boolean(topReq?.mpesaCode && topReq.mpesaCode.trim().toUpperCase() === cleanCode);
  const topMemberPhone = memberByUid.get(top.memberUid)?.phone || '';
  const topHasPhone = Boolean(senderPhone && topMemberPhone && phonesMatchKenyan(senderPhone, topMemberPhone));
  const topHasPreferred = Boolean(
    params.candidate.preferredRequestId && params.candidate.preferredRequestId === top.requestId
  );
  const singleActiveAmountMatch = evaluated.length === 1 && top.score >= 55;

  if (
    evaluated.length === 1 &&
    (topHasCode || topHasPhone || topHasPreferred || (singleActiveAmountMatch && top.signals.length >= 3)) &&
    top.score >= 70
  ) {
    return {
      matchingResult: 'exact_match',
      processingStatus: 'auto_eligible',
      confidence: top.score,
      matchedRequestId: top.requestId,
      matchedMemberUid: top.memberUid,
      matchedMemberName: top.memberName,
      candidateRequestIds: [top.requestId],
      candidates: evaluated,
      explanation: `Strong multi-signal match to ${top.memberName} (${top.signals.join('; ')}).`,
    };
  }

  if (evaluated.length > 1 && !clearMargin) {
    return {
      matchingResult: 'ambiguous_review',
      processingStatus: 'pending_review',
      confidence: Math.min(65, top.score),
      matchedRequestId: '',
      matchedMemberUid: '',
      matchedMemberName: '',
      candidateRequestIds: evaluated.slice(0, 15).map((c) => c.requestId),
      candidates: evaluated,
      explanation: `Ambiguous: ${evaluated.length} pending requests match KSh ${roundedAmount} (${evaluated
        .slice(0, 3)
        .map((c) => c.memberName)
        .join(', ')}). Treasurer selection required.`,
    };
  }

  // Single candidate, but only weak/name-only signal -> require explicit Treasurer review (never auto-match on name alone)
  return {
    matchingResult: 'ambiguous_review',
    processingStatus: 'pending_review',
    confidence: Math.min(68, top.score),
    matchedRequestId: top.requestId,
    matchedMemberUid: top.memberUid,
    matchedMemberName: top.memberName,
    candidateRequestIds: evaluated.slice(0, 15).map((c) => c.requestId),
    candidates: evaluated,
    explanation:
      'Candidate request identified, but lacks independent phone/code corroboration (sender name alone is insufficient). Confirm manually before posting.',
  };
}

export interface AutoReconcileDecision {
  eligible: boolean;
  memberUid: string;
  memberName: string;
  allocationAccount: TreasurerAllocationAccount | '';
  linkedRequest: PaymentRequestRecord | null;
  reason: string;
}

export function memberHasUnsettledPenalty(
  memberUid: string,
  existingTransactions: LedgerTransaction[],
  attendanceRecords: AttendanceCheckInRecord[]
): boolean {
  if (!memberUid) return false;
  const reversedOrigIds = new Set(
    existingTransactions.filter((t) => t.status === 'reversed' && t.id).map((t) => t.id!)
  );
  const postedTx = existingTransactions.filter(
    (t) =>
      t.memberUid === memberUid &&
      t.status === 'posted' &&
      !(t.type === 'reversal' && t.reversalOfId && reversedOrigIds.has(t.reversalOfId))
  );

  let assessedKes = 0;
  let paidKes = 0;
  const postedTxIds = new Set<string>();
  const postedFineCreditRefs = new Set<string>();

  for (const tx of postedTx) {
    if (tx.id) postedTxIds.add(tx.id);
    if (tx.type === 'penalty_absence' || tx.type === 'penalty_late' || tx.type === 'fine') {
      if (tx.direction === 'debit') {
        assessedKes += Number(tx.amountKes) || 0;
      } else {
        paidKes += Number(tx.amountKes) || 0;
        if (tx.referenceNumber) postedFineCreditRefs.add(tx.referenceNumber.trim().toUpperCase());
        if (tx.receiptNumber) postedFineCreditRefs.add(tx.receiptNumber.trim().toUpperCase());
      }
    }
  }

  let clearedWithDistinctRefKes = 0;
  let clearedUnlinkedRefKes = 0;
  for (const att of attendanceRecords) {
    if (att.memberUid !== memberUid) continue;
    const penaltyAmount = Number(att.penaltyKes) || 0;
    if (att.chairDecision !== 'penalty_accepted' || penaltyAmount <= 0) continue;

    const linkedTxId = (att.penaltyTxId || '').trim();
    if (!linkedTxId || !postedTxIds.has(linkedTxId)) {
      assessedKes += penaltyAmount;
    }

    const isCleared = att.finePaid === true || att.paid === true || att.fineStatus === 'paid';
    if (isCleared) {
      const attRef = (att.paidReferenceCode || '').trim().toUpperCase();
      const attRcpt = (att.paidReceiptNumber || '').trim().toUpperCase();
      const matchedCreditTx =
        (attRef && postedFineCreditRefs.has(attRef)) ||
        (attRcpt && postedFineCreditRefs.has(attRcpt));
      if (!matchedCreditTx) {
        if (attRef || attRcpt) {
          clearedWithDistinctRefKes += penaltyAmount;
        } else {
          clearedUnlinkedRefKes += penaltyAmount;
        }
      }
    }
  }

  const totalPaid = Math.max(
    paidKes + clearedWithDistinctRefKes,
    clearedUnlinkedRefKes + clearedWithDistinctRefKes
  );
  return Math.round((assessedKes - totalPaid) * 100) / 100 > 0;
}

/**
 * Evaluates whether an incoming `treasurerSubmissions` document can be automatically
 * verified and posted to both the Treasurer and Member ledgers:
 * 1. M-Pesa code must not be duplicated in posted contributions, transactions, or verified requests.
 * 2. Recipient phone (if captured) must match the configured official Treasurer phone.
 * 3. Member must be uniquely resolved (pre-matched UID/request, phone match, or unique M-Pesa Name/alias).
 * 4. When `attendanceRecords` is supplied, unlinked KSh 50 / KSh 100 payments only route to
 *    `penalty_late` / `penalty_absence` if the member actually owes an unsettled penalty; otherwise
 *    they route to `contribution` (25% Growth / 75% Individual Savings) so savings & overviews grow.
 */
export function evaluateAutoReconcilableSubmission(params: {
  submission: TreasurerSubmissionRecord;
  members: MemberMatchProfile[];
  pendingRequests: PaymentRequestRecord[];
  groupConfig: Pick<
    GroupConfig,
    'weeklyContributionKes' | 'growthPercentage' | 'savingsPercentage' | 'latePenaltyKes' | 'absencePenaltyKes'
  >;
  officialTreasurerPhone?: string;
  existingContributions: ContributionRecord[];
  existingTransactions: LedgerTransaction[];
  existingPaymentRequests?: PaymentRequestRecord[];
  attendanceRecords?: AttendanceCheckInRecord[];
}): AutoReconcileDecision {
  const { submission } = params;
  if (!submission.id) {
    return { eligible: false, memberUid: '', memberName: '', allocationAccount: '', linkedRequest: null, reason: 'Missing document ID.' };
  }
  if (
    submission.processingStatus === 'verified' ||
    submission.processingStatus === 'rejected' ||
    submission.processingStatus === 'duplicate_blocked'
  ) {
    return { eligible: false, memberUid: '', memberName: '', allocationAccount: '', linkedRequest: null, reason: `Status is ${submission.processingStatus}.` };
  }

  const cleanCode = (submission.mpesaCode || '').trim().toUpperCase();
  if (cleanCode.length < 4) {
    return { eligible: false, memberUid: '', memberName: '', allocationAccount: '', linkedRequest: null, reason: 'Invalid M-Pesa code.' };
  }
  if (
    isDuplicateMpesaReferenceCode({
      mpesaCode: cleanCode,
      existingContributions: params.existingContributions,
      existingTransactions: params.existingTransactions,
      existingPaymentRequests: params.existingPaymentRequests,
    })
  ) {
    return { eligible: false, memberUid: '', memberName: '', allocationAccount: '', linkedRequest: null, reason: 'Duplicate M-Pesa code blocked.' };
  }

  const memberByUid = new Map(params.members.map((m) => [m.uid, m]));
  const openReqs = params.pendingRequests.filter(
    (r) =>
      r.id &&
      (r.status === 'initiated' || r.status === 'awaiting_verification' || r.status === 'under_review')
  );

  // 1. Direct M-Pesa Confirmation Code Match against member's submitted payment request
  const codeMatchedReq = openReqs.find(
    (r) => r.mpesaCode && r.mpesaCode.trim().toUpperCase() === cleanCode
  );

  // Only enforce recipient phone mismatch when recipientPhone holds actual digits AND
  // the M-Pesa code wasn't already corroborated by an open member paymentRequest.
  const officialPhone = (params.officialTreasurerPhone || '').trim();
  const recipientDigits = (submission.recipientPhone || '').replace(/\D/g, '');
  if (
    !codeMatchedReq &&
    recipientDigits.length >= 7 &&
    officialPhone &&
    !phonesMatchKenyan(submission.recipientPhone, officialPhone)
  ) {
    return { eligible: false, memberUid: '', memberName: '', allocationAccount: '', linkedRequest: null, reason: 'Recipient phone mismatch.' };
  }

  let matchedMember: MemberMatchProfile | null = null;
  if (codeMatchedReq) {
    matchedMember =
      memberByUid.get(codeMatchedReq.memberUid) || {
        uid: codeMatchedReq.memberUid,
        displayName: codeMatchedReq.memberName,
      };
  } else if (submission.matchedMemberUid && memberByUid.has(submission.matchedMemberUid)) {
    matchedMember = memberByUid.get(submission.matchedMemberUid) || null;
  }

  // 2. Member resolution by phone, registered M-Pesa name / aliases, or open payment request corroboration
  if (!matchedMember) {
    const senderPhone = (submission.senderPhone || '').trim();
    const senderName = (submission.senderName || '').trim();
    if (senderPhone) {
      const phoneHits = params.members.filter((m) => m.phone && phonesMatchKenyan(senderPhone, m.phone));
      if (phoneHits.length === 1) {
        matchedMember = phoneHits[0];
      }
    }
    if (!matchedMember && senderName) {
      const exactOrStrongHits = params.members.filter((m) => {
        const candidates = [m.mpesaName || '', ...(m.aliases || []), m.displayName]
          .map((s) => s.trim())
          .filter(Boolean);
        return candidates.some((c) => {
          const ev = scoreNameMatch(senderName, c);
          return ev.exact || ev.score >= 24;
        });
      });
      if (exactOrStrongHits.length === 1) {
        matchedMember = exactOrStrongHits[0];
      }
    }
    if (!matchedMember && senderName) {
      const amtOpenReqs = openReqs.filter(
        (r) => Math.round(r.amountKes) === Math.round(submission.amountKes)
      );
      const tokenMatchedUids = new Set<string>();
      for (const req of amtOpenReqs) {
        const profile = memberByUid.get(req.memberUid) || {
          uid: req.memberUid,
          displayName: req.memberName,
        };
        const candidates = [
          profile.mpesaName || '',
          ...(profile.aliases || []),
          profile.displayName,
        ]
          .map((s) => s.trim())
          .filter(Boolean);
        const senderTokens = normalizeNameTokens(senderName).filter((t) => t.length >= 3);
        const sharesStrongToken = candidates.some((c) => {
          const candTokens = normalizeNameTokens(c).filter((t) => t.length >= 3);
          return senderTokens.some((t) => candTokens.includes(t));
        });
        if (sharesStrongToken) {
          tokenMatchedUids.add(req.memberUid);
        }
      }
      if (tokenMatchedUids.size === 1) {
        const onlyUid = Array.from(tokenMatchedUids)[0];
        const req = amtOpenReqs.find((r) => r.memberUid === onlyUid)!;
        matchedMember = memberByUid.get(onlyUid) || {
          uid: req.memberUid,
          displayName: req.memberName,
        };
      }
    }
  }

  // 3. Link to open payment request if available
  const linkedRequest =
    codeMatchedReq ||
    (submission.matchedRequestId && openReqs.find((r) => r.id === submission.matchedRequestId)) ||
    (matchedMember
      ? openReqs.find(
          (r) =>
            r.memberUid === matchedMember!.uid &&
            Math.round(r.amountKes) === Math.round(submission.amountKes)
        )
      : null) ||
    null;

  // If matched to an open payment request from the member's dashboard, resolve allocation directly from the request
  if (linkedRequest) {
    const resolvedMember =
      matchedMember ||
      memberByUid.get(linkedRequest.memberUid) || {
        uid: linkedRequest.memberUid,
        displayName: linkedRequest.memberName,
      };

    let targetAllocation: TreasurerAllocationAccount = 'contribution';
    if (linkedRequest.category === 'loan_repayment') {
      targetAllocation = 'loan_repayment';
    } else if (linkedRequest.category === 'fine') {
      targetAllocation =
        Math.round(linkedRequest.amountKes) <= (params.groupConfig.latePenaltyKes || 50)
          ? 'penalty_late'
          : 'penalty_absence';
    } else if (linkedRequest.category === 'other') {
      const notesStr = linkedRequest.notes || '';
      const explicitlyIndividual = /\[Target:\s*Individual Savings\]/i.test(notesStr);
      const explicitlyGrowth =
        !explicitlyIndividual &&
        /\[Target:\s*Group Growth Fund\]|group\s+growth/i.test(notesStr);
      targetAllocation = explicitlyGrowth ? 'group_growth' : 'individual_savings';
    } else {
      targetAllocation = 'contribution';
    }

    return {
      eligible: true,
      memberUid: resolvedMember.uid,
      memberName: resolvedMember.displayName,
      allocationAccount: targetAllocation,
      linkedRequest,
      reason: `Auto-reconciled linked ${linkedRequest.category.replace(/_/g, ' ')} request (${cleanCode}) for ${resolvedMember.displayName}.`,
    };
  }

  // Never credit an unmatched sender to an arbitrary member — leave for manual Treasurer review.
  if (!matchedMember) {
    return {
      eligible: false,
      memberUid: '',
      memberName: '',
      allocationAccount: '',
      linkedRequest: null,
      reason: `Sender "${submission.senderName || submission.senderPhone || cleanCode}" could not be uniquely matched to a registered member.`,
    };
  }

  // No linked payment request: strictly follow the cooperative's fixed-amount auto-rules:
  // - Exact weeklyContributionKes (default KSh 200) -> contribution (75% Individual Savings / 25% Group Growth)
  // - Exact absencePenaltyKes (default KSh 100) -> penalty_absence (Meeting Absence Penalty Fee)
  // - Exact latePenaltyKes (default KSh 50) -> penalty_late (Meeting Late Arrival Penalty Fee)
  // - Any other amount -> hold in pending_review so the Treasurer verifies & selects the account before posting.
  const classification = classifyIncomingMpesaAmount(submission.amountKes, params.groupConfig);
  if (!classification.defaultAllocation || classification.requiresManualAllocation) {
    return {
      eligible: false,
      memberUid: matchedMember.uid,
      memberName: matchedMember.displayName,
      allocationAccount: '',
      linkedRequest: null,
      reason: `Pending Treasurer verification: ${submission.amountKes} KES is not a standard rate (${params.groupConfig.weeklyContributionKes} / ${params.groupConfig.absencePenaltyKes} / ${params.groupConfig.latePenaltyKes}). Select an account and click Verify & Post.`,
    };
  }

  return {
    eligible: true,
    memberUid: matchedMember.uid,
    memberName: matchedMember.displayName,
    allocationAccount: classification.defaultAllocation,
    linkedRequest: null,
    reason: `Auto-posted Allies Treasurer payment (${cleanCode}) as ${classification.label} for ${matchedMember.displayName}.`,
  };
}

export const PAYMENT_PATIENCE_NOTICE_DELAY_SEC = 40;
export const PAYMENT_PATIENCE_NOTICE_DELAY_MS = PAYMENT_PATIENCE_NOTICE_DELAY_SEC * 1000;
export const PAYMENT_PATIENCE_NOTICE_MESSAGE =
  'Please be patient — your contribution/payment has been received and is being verified by the Treasurer. Your dashboard and digital receipt will update automatically once the Treasurer’s Allies Treasurer app comes online.';

export function getPaymentPendingElapsedMs(params: {
  status: PaymentRequestRecord['status'];
  startedAtMs?: number | null;
  submittedAtMs?: number | null;
  createdAtMs?: number | null;
  nowMs?: number;
}): number {
  if (
    params.status !== 'initiated' &&
    params.status !== 'awaiting_verification' &&
    params.status !== 'under_review'
  ) {
    return 0;
  }
  const nowMs = params.nowMs ?? Date.now();
  const candidates = [params.submittedAtMs, params.startedAtMs, params.createdAtMs].filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
  );
  if (candidates.length === 0) return 0;
  // Use the member's explicit submission/dial timestamp if present, else creation time
  const anchorMs = candidates[0];
  return Math.max(0, nowMs - anchorMs);
}

export function shouldShowPaymentPatienceNotice(params: {
  status: PaymentRequestRecord['status'];
  startedAtMs?: number | null;
  submittedAtMs?: number | null;
  createdAtMs?: number | null;
  nowMs?: number;
  delayMs?: number;
}): boolean {
  const delayMs = params.delayMs ?? PAYMENT_PATIENCE_NOTICE_DELAY_MS;
  return (
    getPaymentPendingElapsedMs({
      status: params.status,
      startedAtMs: params.startedAtMs,
      submittedAtMs: params.submittedAtMs,
      createdAtMs: params.createdAtMs,
      nowMs: params.nowMs,
    }) >= delayMs
  );
}

export function buildSubmissionAutoReconcileSignature(params: {
  submission: TreasurerSubmissionRecord;
  membersCount: number;
  openReqSig: string;
  postedSig: string;
  officialTreasurerPhone: string;
  attendanceSig?: string;
}): string {
  const s = params.submission;
  return [
    s.id || '',
    s.processingStatus,
    (s.mpesaCode || '').trim().toUpperCase(),
    Math.round(Number(s.amountKes) || 0),
    s.matchedRequestId || '',
    s.matchedMemberUid || '',
    s.allocatedCategory || '',
    (s.senderPhone || '').trim(),
    (s.senderName || '').trim().toUpperCase(),
    params.membersCount,
    params.openReqSig,
    params.postedSig,
    (params.officialTreasurerPhone || '').trim(),
    params.attendanceSig || '',
  ].join('|');
}

export function buildRequestAutoCloseSignature(params: {
  request: PaymentRequestRecord;
  verifiedSubSig: string;
  postedSig: string;
  loansCount: number;
}): string {
  const r = params.request;
  return [
    r.id || '',
    r.status,
    r.reconciliationStatus || '',
    (r.mpesaCode || '').trim().toUpperCase(),
    Math.round(Number(r.amountKes) || 0),
    r.category,
    r.relatedEntityId || '',
    params.verifiedSubSig,
    params.postedSig,
    params.loansCount,
  ].join('|');
}


