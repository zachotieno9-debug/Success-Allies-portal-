import type { GroupConfig, PaymentCategory } from '../types/portal';

export type SavaPaymentGuideStep =
  | 'select_category'
  | 'weekly_amount_choice'
  | 'weekly_custom_amount'
  | 'select_penalty_type'
  | 'custom_other_amount'
  | 'custom_loan_amount';

export interface SavaPaymentGuidePayload {
  step: SavaPaymentGuideStep;
  category?: PaymentCategory;
  defaultWeeklyKes: number;
  latePenaltyKes: number;
  absencePenaltyKes: number;
  netFinesOwedKes: number;
  outstandingLoanKes: number;
  resolved?: boolean;
}

export type SavaPaymentIntentDecision =
  | {
      kind: 'none';
    }
  | {
      kind: 'ask_category';
      guide: SavaPaymentGuidePayload;
      promptText: string;
    }
  | {
      kind: 'ask_weekly_choice';
      guide: SavaPaymentGuidePayload;
      promptText: string;
    }
  | {
      kind: 'ask_weekly_custom_amount';
      guide: SavaPaymentGuidePayload;
      promptText: string;
    }
  | {
      kind: 'ask_penalty_type';
      guide: SavaPaymentGuidePayload;
      promptText: string;
    }
  | {
      kind: 'ask_amount';
      guide: SavaPaymentGuidePayload;
      promptText: string;
    }
  | {
      kind: 'ready';
      category: PaymentCategory;
      amountKes: number;
      notes: string;
      immediateAllowed: boolean;
    };

export function extractPaymentAmountKes(query: string): number | null {
  const cleaned = query.replace(/\*?\s*334\s*#?/g, ' ');
  const match = cleaned.match(/\b(?:ksh\.?|kes\.?)?\s*(\d{1,6})\b/i);
  if (!match) return null;
  const val = Math.round(Number(match[1]));
  if (!Number.isFinite(val) || val <= 0 || val === 334) return null;
  return val;
}

export function isCancelPaymentGuide(query: string): boolean {
  return /^(cancel|stop|never\s*mind|exit|quit|no\s*thanks|hapana|acha)([.!?\s]*)$/i.test(
    query.trim()
  );
}

export function isCustomizeReply(query: string): boolean {
  return /\b(custom|customize|customise|other\s+amount|different\s+amount|change\s+amount|specify|my\s+own|enter\s+amount)\b/i.test(
    query.trim()
  );
}

export function buildPaymentGuideBase(params: {
  groupConfig: GroupConfig;
  netFinesOwedKes: number;
  outstandingLoanKes: number;
}): Omit<SavaPaymentGuidePayload, 'step'> {
  return {
    defaultWeeklyKes: Math.round(params.groupConfig.weeklyContributionKes || 200),
    latePenaltyKes: Math.round(params.groupConfig.latePenaltyKes || 50),
    absencePenaltyKes: Math.round(params.groupConfig.absencePenaltyKes || 100),
    netFinesOwedKes: Math.max(0, Math.round(params.netFinesOwedKes || 0)),
    outstandingLoanKes: Math.max(0, Math.round(params.outstandingLoanKes || 0)),
    resolved: false,
  };
}

/**
 * Evaluates a brand-new message for payment intent and returns whether SAVA should:
 * - ask which payment category first,
 * - ask KSh 200 vs Customize for weekly contributions,
 * - enforce fixed non-customizable penalty fees (KSh 50 late / KSh 100 absence),
 * - or trigger AllyMember *334# immediately when both category & valid amount are explicit.
 */
export function evaluateSavaPaymentEntry(params: {
  query: string;
  groupConfig: GroupConfig;
  netFinesOwedKes: number;
  outstandingLoanKes: number;
}): SavaPaymentIntentDecision {
  const q = params.query.trim().toLowerCase();
  const wantsPayment =
    /\b(pay|paying|payment|lipa|mpesa|m-pesa|ussd|ally\s*member|allymember|settle|contribute\s+now|send\s+money)\b/.test(
      q
    ) || /(?:^|\s)\*?334#?(?=\s|$|[.,!?])/.test(q);
  if (!wantsPayment) return { kind: 'none' };

  // Never hijack analytical / lookup questions.
  if (
    /\b(who\s+(has|have)\s+not\s+paid|who\s+paid|paid\s+vs|list\s+unpaid|show\s+unpaid|record\s+m-?pesa|open\s+m-?pesa|sms\s+wizard|how\s+do\s+i|how\s+to|why|when|status|balance|how\s+much)\b/.test(
      q
    )
  ) {
    return { kind: 'none' };
  }

  const base = buildPaymentGuideBase(params);
  const explicitAmount = extractPaymentAmountKes(q);
  const wantsCustomize = isCustomizeReply(q);

  const mentionsContribution = /\b(weekly|contribution|contribute|mchango|dues)\b/.test(q);
  const mentionsFine = /\b(fine|fines|penalty|penalties|late|absence|absent|inattendance|in[\s-]+attendance|missed\s+meeting)\b/.test(q);
  const mentionsLoan = /\b(loan|repay|repayment|installment)\b/.test(q);
  const mentionsOther = /\b(savings|growth|other|extra|top\s*up|deposit)\b/.test(q);

  // 1. Penalty / Fine — STRICTLY FIXED (never customizable)
  if (mentionsFine) {
    const isLate = /\blate\b/.test(q);
    const isAbsence = /\b(absence|absent|inattendance|in[\s-]+attendance|missed\s+meeting)\b/.test(q);
    if (isLate) {
      return {
        kind: 'ready',
        category: 'fine',
        amountKes: base.latePenaltyKes,
        notes: 'Fixed late arrival penalty settlement via SAVA *334#',
        immediateAllowed: !wantsCustomize,
      };
    }
    if (isAbsence) {
      return {
        kind: 'ready',
        category: 'fine',
        amountKes: base.absencePenaltyKes,
        notes: 'Fixed inattendance/absence penalty settlement via SAVA *334#',
        immediateAllowed: !wantsCustomize,
      };
    }
    if (
      explicitAmount !== null &&
      (explicitAmount === base.latePenaltyKes ||
        explicitAmount === base.absencePenaltyKes ||
        (base.netFinesOwedKes > 0 && explicitAmount === base.netFinesOwedKes))
    ) {
      return {
        kind: 'ready',
        category: 'fine',
        amountKes: explicitAmount,
        notes:
          explicitAmount === base.latePenaltyKes
            ? 'Fixed late arrival penalty settlement via SAVA *334#'
            : explicitAmount === base.absencePenaltyKes
              ? 'Fixed absence penalty settlement via SAVA *334#'
              : 'Attendance penalty balance settlement via SAVA *334#',
        immediateAllowed: true,
      };
    }
    return {
      kind: 'ask_penalty_type',
      guide: { ...base, step: 'select_penalty_type', category: 'fine' },
      promptText:
        explicitAmount !== null || wantsCustomize
          ? `Penalty fees are strictly fixed and cannot be customized. Please select the exact penalty to pay via AllyMember (*334#): Late Penalty (KSh ${base.latePenaltyKes}) or Absence Penalty (KSh ${base.absencePenaltyKes})${base.netFinesOwedKes > 0 ? `, or your owed penalty balance (KSh ${base.netFinesOwedKes})` : ''}.`
          : `Penalty fees are fixed and cannot be customized. Which penalty would you like to pay via AllyMember (*334#)?`,
    };
  }

  // 2. Weekly Contribution — ask KSh 200 vs Customize unless explicit amount given
  if (mentionsContribution) {
    if (wantsCustomize && explicitAmount === null) {
      return {
        kind: 'ask_weekly_custom_amount',
        guide: { ...base, step: 'weekly_custom_amount', category: 'contribution' },
        promptText:
          'Please enter the custom amount (in KSh) you would like to pay for your weekly contribution:',
      };
    }
    if (explicitAmount !== null && explicitAmount >= 10) {
      return {
        kind: 'ready',
        category: 'contribution',
        amountKes: explicitAmount,
        notes:
          explicitAmount === base.defaultWeeklyKes
            ? 'Weekly contribution via SAVA *334#'
            : `Custom weekly contribution (KSh ${explicitAmount}) via SAVA *334#`,
        immediateAllowed: true,
      };
    }
    return {
      kind: 'ask_weekly_choice',
      guide: { ...base, step: 'weekly_amount_choice', category: 'contribution' },
      promptText: `Do you want to pay KSh ${base.defaultWeeklyKes} as your weekly contribution, or customize the amount?`,
    };
  }

  // 3. Loan Repayment
  if (mentionsLoan) {
    if (explicitAmount !== null && explicitAmount >= 10) {
      return {
        kind: 'ready',
        category: 'loan_repayment',
        amountKes: explicitAmount,
        notes: 'Loan repayment via SAVA *334#',
        immediateAllowed: true,
      };
    }
    return {
      kind: 'ask_amount',
      guide: { ...base, step: 'custom_loan_amount', category: 'loan_repayment' },
      promptText:
        base.outstandingLoanKes > 0
          ? `How much (in KSh) would you like to repay toward your loan balance of KSh ${base.outstandingLoanKes}?`
          : 'Please enter the loan repayment amount (in KSh) you want to pay via AllyMember (*334#):',
    };
  }

  // 4. Other / Savings Deposit
  if (mentionsOther) {
    if (explicitAmount !== null && explicitAmount >= 10) {
      return {
        kind: 'ready',
        category: 'other',
        amountKes: explicitAmount,
        notes: 'Voluntary group/savings deposit via SAVA *334#',
        immediateAllowed: true,
      };
    }
    return {
      kind: 'ask_amount',
      guide: { ...base, step: 'custom_other_amount', category: 'other' },
      promptText:
        'Please enter the amount (in KSh) you would like to deposit into Other / Savings via AllyMember (*334#):',
    };
  }

  // 5. Generic "I want to pay via SAVA" — ask which category first!
  return {
    kind: 'ask_category',
    guide: { ...base, step: 'select_category' },
    promptText:
      'I can help you pay via AllyMember (*334#) with the translucent payment screen. Which category would you like to pay?',
  };
}

/**
 * Advances an open guided payment prompt when the user replies by text/voice.
 */
export function advanceSavaPaymentGuide(
  guide: SavaPaymentGuidePayload,
  query: string
): SavaPaymentIntentDecision | { kind: 'cancelled' } {
  const q = query.trim().toLowerCase();
  if (isCancelPaymentGuide(q)) {
    return { kind: 'cancelled' };
  }

  const explicitAmount = extractPaymentAmountKes(q);
  const wantsCustomize = isCustomizeReply(q);

  if (guide.step === 'select_category') {
    if (/\b(fine|fines|penalty|penalties|late|absence|absent|inattendance|in[\s-]+attendance|missed\s+meeting)\b/.test(q)) {
      if (/\blate\b/.test(q)) {
        return {
          kind: 'ready',
          category: 'fine',
          amountKes: guide.latePenaltyKes,
          notes: 'Fixed late arrival penalty settlement via SAVA *334#',
          immediateAllowed: true,
        };
      }
      if (/\b(absence|absent|inattendance|in[\s-]+attendance|missed\s+meeting)\b/.test(q)) {
        return {
          kind: 'ready',
          category: 'fine',
          amountKes: guide.absencePenaltyKes,
          notes: 'Fixed inattendance/absence penalty settlement via SAVA *334#',
          immediateAllowed: true,
        };
      }
      return {
        kind: 'ask_penalty_type',
        guide: { ...guide, step: 'select_penalty_type', category: 'fine', resolved: false },
        promptText:
          'Penalty fees are strictly fixed and cannot be customized. Which penalty would you like to pay via AllyMember (*334#)?',
      };
    }
    if (/\b(weekly|contribution|contribute|mchango|dues)\b/.test(q)) {
      if (explicitAmount !== null && explicitAmount >= 10) {
        return {
          kind: 'ready',
          category: 'contribution',
          amountKes: explicitAmount,
          notes:
            explicitAmount === guide.defaultWeeklyKes
              ? 'Weekly contribution via SAVA *334#'
              : `Custom weekly contribution (KSh ${explicitAmount}) via SAVA *334#`,
          immediateAllowed: true,
        };
      }
      return {
        kind: 'ask_weekly_choice',
        guide: { ...guide, step: 'weekly_amount_choice', category: 'contribution', resolved: false },
        promptText: `Do you want to pay KSh ${guide.defaultWeeklyKes} as your weekly contribution, or customize the amount?`,
      };
    }
    if (/\b(loan|repay|repayment|installment)\b/.test(q)) {
      if (explicitAmount !== null && explicitAmount >= 10) {
        return {
          kind: 'ready',
          category: 'loan_repayment',
          amountKes: explicitAmount,
          notes: 'Loan repayment via SAVA *334#',
          immediateAllowed: true,
        };
      }
      return {
        kind: 'ask_amount',
        guide: { ...guide, step: 'custom_loan_amount', category: 'loan_repayment', resolved: false },
        promptText:
          guide.outstandingLoanKes > 0
            ? `How much (in KSh) would you like to repay toward your loan balance of KSh ${guide.outstandingLoanKes}?`
            : 'Please enter the loan repayment amount (in KSh) you want to pay via AllyMember (*334#):',
      };
    }
    if (/\b(savings|growth|other|extra|top\s*up|deposit)\b/.test(q)) {
      if (explicitAmount !== null && explicitAmount >= 10) {
        return {
          kind: 'ready',
          category: 'other',
          amountKes: explicitAmount,
          notes: 'Voluntary group/savings deposit via SAVA *334#',
          immediateAllowed: true,
        };
      }
      return {
        kind: 'ask_amount',
        guide: { ...guide, step: 'custom_other_amount', category: 'other', resolved: false },
        promptText:
          'Please enter the amount (in KSh) you would like to deposit into Other / Savings via AllyMember (*334#):',
      };
    }
    return { kind: 'none' };
  }

  if (guide.step === 'weekly_amount_choice') {
    if (wantsCustomize && explicitAmount === null) {
      return {
        kind: 'ask_weekly_custom_amount',
        guide: { ...guide, step: 'weekly_custom_amount', category: 'contribution', resolved: false },
        promptText:
          'Please enter the custom amount (in KSh) you would like to pay for your weekly contribution:',
      };
    }
    if (explicitAmount !== null && explicitAmount >= 10) {
      return {
        kind: 'ready',
        category: 'contribution',
        amountKes: explicitAmount,
        notes:
          explicitAmount === guide.defaultWeeklyKes
            ? 'Weekly contribution via SAVA *334#'
            : `Custom weekly contribution (KSh ${explicitAmount}) via SAVA *334#`,
        immediateAllowed: true,
      };
    }
    if (/\b(standard|default|normal|yes|yeah|yep|ok|okay|sawa|ndio|200)\b/.test(q)) {
      return {
        kind: 'ready',
        category: 'contribution',
        amountKes: guide.defaultWeeklyKes,
        notes: 'Weekly contribution via SAVA *334#',
        immediateAllowed: true,
      };
    }
    return { kind: 'none' };
  }

  if (guide.step === 'weekly_custom_amount') {
    if (explicitAmount !== null && explicitAmount >= 10) {
      return {
        kind: 'ready',
        category: 'contribution',
        amountKes: explicitAmount,
        notes: `Custom weekly contribution (KSh ${explicitAmount}) via SAVA *334#`,
        immediateAllowed: true,
      };
    }
    return {
      kind: 'ask_weekly_custom_amount',
      guide: { ...guide, step: 'weekly_custom_amount', category: 'contribution', resolved: false },
      promptText:
        'Please enter a valid weekly contribution amount of at least KSh 10 (for example, 100, 150, 300, or 500), or reply "cancel" to exit.',
    };
  }

  if (guide.step === 'select_penalty_type') {
    if (wantsCustomize || (explicitAmount !== null && explicitAmount !== guide.latePenaltyKes && explicitAmount !== guide.absencePenaltyKes && !(guide.netFinesOwedKes > 0 && explicitAmount === guide.netFinesOwedKes))) {
      return {
        kind: 'ask_penalty_type',
        guide: { ...guide, step: 'select_penalty_type', category: 'fine', resolved: false },
        promptText: `Penalty fees are strictly fixed and cannot be customized. Choose Late Penalty (KSh ${guide.latePenaltyKes}) or Absence Penalty (KSh ${guide.absencePenaltyKes})${guide.netFinesOwedKes > 0 ? `, or your owed penalty balance (KSh ${guide.netFinesOwedKes})` : ''}.`,
      };
    }
    if (/\blate\b/.test(q) || explicitAmount === guide.latePenaltyKes) {
      return {
        kind: 'ready',
        category: 'fine',
        amountKes: guide.latePenaltyKes,
        notes: 'Fixed late arrival penalty settlement via SAVA *334#',
        immediateAllowed: true,
      };
    }
    if (/\b(absence|absent|inattendance|in[\s-]+attendance|missed\s+meeting)\b/.test(q) || explicitAmount === guide.absencePenaltyKes) {
      return {
        kind: 'ready',
        category: 'fine',
        amountKes: guide.absencePenaltyKes,
        notes: 'Fixed inattendance/absence penalty settlement via SAVA *334#',
        immediateAllowed: true,
      };
    }
    if (guide.netFinesOwedKes > 0 && (/\b(owed|balance|all|total)\b/.test(q) || explicitAmount === guide.netFinesOwedKes)) {
      return {
        kind: 'ready',
        category: 'fine',
        amountKes: guide.netFinesOwedKes,
        notes: 'Attendance penalty balance settlement via SAVA *334#',
        immediateAllowed: true,
      };
    }
    return { kind: 'none' };
  }

  if (guide.step === 'custom_loan_amount' || guide.step === 'custom_other_amount') {
    const category: PaymentCategory =
      guide.step === 'custom_loan_amount' ? 'loan_repayment' : 'other';
    if (explicitAmount !== null && explicitAmount >= 10) {
      return {
        kind: 'ready',
        category,
        amountKes: explicitAmount,
        notes:
          category === 'loan_repayment'
            ? 'Loan repayment via SAVA *334#'
            : 'Voluntary group/savings deposit via SAVA *334#',
        immediateAllowed: true,
      };
    }
    return {
      kind: 'ask_amount',
      guide: { ...guide, resolved: false },
      promptText: 'Please enter a valid amount of at least KSh 10, or reply "cancel" to exit.',
    };
  }

  return { kind: 'none' };
}
