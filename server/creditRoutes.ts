import express, { type Request, type Response } from 'express';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { GoogleGenAI } from '@google/genai';
import { connectCorsMiddleware } from './connectRoutes';
import {
  buildTriLingualLoanExplanation,
  computeSavaSixMonthSmsLoanRating,
  detectForbiddenRawSmsFields,
  sanitizeAndMergeStructuredSmsMetrics,
  type SavaSixMonthSmsLoanRating,
} from '../src/lib/loanScoringEngine';
import { assessMemberLoanCapacity, getTodayNairobiIso } from '../src/lib/accounting';
import {
  DEFAULT_GROUP_CONFIG,
  type GroupConfig,
  type LoanAssessmentRecord,
  type SavaCoachingLanguage,
} from '../src/types/portal';

const FIREBASE_PROJECT_ID = 'success-allies-2026-za';

export type PaymentBehaviourProfile =
  | 'Consistent Saver & Repayer'
  | 'Responsible Short-Term User'
  | 'Seasonal / Irregular Cashflow'
  | 'High Short-Term Debt Reliance'
  | 'Building History';

export type BehaviourRiskLevel = 'Low' | 'Moderate' | 'Elevated' | 'Pending History';

export interface SavaLoanBehaviourAnalysis {
  paymentBehaviourProfile: PaymentBehaviourProfile;
  riskLevel: BehaviourRiskLevel;
  recommendedMaxPostUnlockKes: number;
  currentAvailableLoanLimitKes: number;
  safeMonthlyInstallmentKes: number;
  multiplierRationale: string;
  behaviouralSignals: string[];
  sixMonthActionPlan: string[];
  explanation: string;
  analysisSource: 'gemini_live' | 'deterministic_fallback';
  model: string;
  aiStatus: 'gemini_live' | 'deterministic_fallback' | 'quota_limited';
  aiNote?: string;
}

const VALID_PROFILES: PaymentBehaviourProfile[] = [
  'Consistent Saver & Repayer',
  'Responsible Short-Term User',
  'Seasonal / Irregular Cashflow',
  'High Short-Term Debt Reliance',
  'Building History',
];

const VALID_RISK_LEVELS: BehaviourRiskLevel[] = [
  'Low',
  'Moderate',
  'Elevated',
  'Pending History',
];

const LOAN_BEHAVIOUR_JSON_SCHEMA = {
  type: 'object',
  properties: {
    explanation: {
      type: 'string',
      description: '3-4 concise encouraging sentences in the requested language using ONLY the supplied facts.',
    },
    paymentBehaviourProfile: {
      type: 'string',
      enum: VALID_PROFILES,
    },
    riskLevel: {
      type: 'string',
      enum: VALID_RISK_LEVELS,
    },
    recommendedMaxPostUnlockKes: {
      type: 'integer',
      description: 'Safe post-26-Oct-2027 loan ceiling in KES. MUST be <= futureEstimatedLoanEligibilityKes.',
    },
    safeMonthlyInstallmentKes: {
      type: 'integer',
      description: 'Estimated affordable monthly repayment installment in KES.',
    },
    multiplierRationale: {
      type: 'string',
      description: 'One short sentence explaining why the member sits in their current savings multiplier tier.',
    },
    behaviouralSignals: {
      type: 'array',
      items: { type: 'string' },
      description: '2 to 4 concise factual observations from the trailing 6-month SMS summary and verified ledger.',
    },
    sixMonthActionPlan: {
      type: 'array',
      items: { type: 'string' },
      description: '2 to 4 concrete actions to strengthen payment behaviour before/after 26 October 2027.',
    },
  },
  required: [
    'explanation',
    'paymentBehaviourProfile',
    'riskLevel',
    'recommendedMaxPostUnlockKes',
    'safeMonthlyInstallmentKes',
    'multiplierRationale',
    'behaviouralSignals',
    'sixMonthActionPlan',
  ],
};

function cleanEnv(val?: string): string {
  return (val || '').replace(/^['"\s]+|['"\s]+$/g, '').trim();
}

function getVerifierAuth() {
  const existing = getApps().find((a) => a.name === 'connect-verifier');
  const app =
    existing ||
    initializeApp(
      {
        projectId: FIREBASE_PROJECT_ID,
      },
      'connect-verifier'
    );
  return getAuth(app);
}

export function normalizeCoachingLanguage(lang?: unknown): SavaCoachingLanguage {
  if (lang === 'sw' || lang === 'kiswahili' || lang === 'swahili') return 'sw';
  if (lang === 'sheng' || lang === 'kenyan_sheng') return 'sheng';
  return 'en';
}

export function validateCreditEvaluationRequest(params: {
  callerUid: string;
  body: Record<string, unknown>;
}):
  | { ok: true; targetUid: string; language: SavaCoachingLanguage }
  | { ok: false; status: number; error: string } {
  const forbidden = detectForbiddenRawSmsFields(params.body);
  if (forbidden.length > 0) {
    return {
      ok: false,
      status: 400,
      error: `Zero-trust privacy guard: raw SMS text, personal chat logs, OTPs, PINs, or passwords are never accepted (${forbidden.join(', ')}).`,
    };
  }

  const targetUid =
    typeof params.body.userId === 'string' && params.body.userId.trim()
      ? params.body.userId.trim()
      : params.callerUid;

  if (targetUid !== params.callerUid) {
    return {
      ok: false,
      status: 403,
      error: 'Cross-member privacy violation: private credit telemetry and SMS profiles are accessible only to the owning member.',
    };
  }

  return {
    ok: true,
    targetUid,
    language: normalizeCoachingLanguage(params.body.language),
  };
}

export function buildDeterministicBehaviourAnalysis(params: {
  memberName: string;
  rating: SavaSixMonthSmsLoanRating;
  smsAssessment?: LoanAssessmentRecord | null;
  verifiedSavingsKes: number;
  language: SavaCoachingLanguage;
  aiStatus?: 'deterministic_fallback' | 'quota_limited';
  aiNote?: string;
}): SavaLoanBehaviourAnalysis {
  const r = params.rating;
  const sms = params.smsAssessment;
  const consent = Boolean(sms?.consentGranted);
  const fulizaUses = Number(sms?.fulizaUsageCount6m || 0);
  const fulizaOnTime = Number(sms?.fulizaRepaidOnTimeRatio ?? 100);
  const inflow = Math.max(0, Number(sms?.mpesaMonthlyInflowKes || 0));
  const obligations = Math.max(0, Number(sms?.monthlyObligationsKes || 0));
  const netDisposable = Math.max(0, inflow - obligations);

  let paymentBehaviourProfile: PaymentBehaviourProfile = 'Building History';
  let riskLevel: BehaviourRiskLevel = 'Pending History';

  if (consent && fulizaUses > 30 && fulizaOnTime < 90) {
    paymentBehaviourProfile = 'High Short-Term Debt Reliance';
    riskLevel = 'Elevated';
  } else if (r.combinedRatingOutOf100 >= 80) {
    paymentBehaviourProfile = 'Consistent Saver & Repayer';
    riskLevel = 'Low';
  } else if (consent && fulizaUses > 0 && fulizaOnTime >= 90) {
    paymentBehaviourProfile = 'Responsible Short-Term User';
    riskLevel = r.combinedRatingOutOf100 >= 65 ? 'Low' : 'Moderate';
  } else if (consent && inflow > 0 && Number(sms?.bankCashflowConsistencyScore || 0) < 60) {
    paymentBehaviourProfile = 'Seasonal / Irregular Cashflow';
    riskLevel = 'Moderate';
  } else if (r.combinedRatingOutOf100 >= 65) {
    paymentBehaviourProfile = 'Consistent Saver & Repayer';
    riskLevel = 'Low';
  } else if (r.combinedRatingOutOf100 >= 50) {
    paymentBehaviourProfile = 'Seasonal / Irregular Cashflow';
    riskLevel = 'Moderate';
  }

  const multiplierLabel =
    r.combinedRatingOutOf100 >= 85
      ? '1.5×'
      : r.combinedRatingOutOf100 >= 70
        ? '1.25×'
        : r.combinedRatingOutOf100 >= 55
          ? '1.0×'
          : '0.75×';

  const safeMonthlyInstallmentKes = consent && netDisposable > 0
    ? Math.max(0, Math.round(Math.min(netDisposable * 0.35, r.futureEstimatedLoanEligibilityKes / 3)))
    : Math.max(0, Math.round(r.futureEstimatedLoanEligibilityKes / 6));

  const currentAvailableLoanLimitKes = r.loanDisbursementEnabled
    ? r.currentAvailableLoanLimitKes
    : 0;

  const signals = [
    ...r.whatImproved.slice(0, 2),
    ...r.whatReduced.slice(0, 2),
  ].slice(0, 4);
  if (signals.length === 0) {
    signals.push('Building verified contribution and repayment history.');
  }

  const plan = r.howToImprove.slice(0, 4);
  if (plan.length === 0) {
    plan.push('Keep weekly KSh 200 contributions verified on time every Monday.');
  }

  const explanation = buildTriLingualLoanExplanation({
    memberName: params.memberName,
    rating: r,
    verifiedSavingsKes: params.verifiedSavingsKes,
    language: params.language,
  });

  return {
    paymentBehaviourProfile,
    riskLevel,
    recommendedMaxPostUnlockKes: r.futureEstimatedLoanEligibilityKes,
    currentAvailableLoanLimitKes,
    safeMonthlyInstallmentKes,
    multiplierRationale: `Score ${r.combinedRatingOutOf100}/100 places you in the ${multiplierLabel} savings ceiling tier (${r.fiveCeilings.bindingConstraint}).`,
    behaviouralSignals: signals,
    sixMonthActionPlan: plan,
    explanation,
    analysisSource: 'deterministic_fallback',
    model: 'sava-deterministic',
    aiStatus: params.aiStatus || 'deterministic_fallback',
    ...(params.aiNote ? { aiNote: params.aiNote } : {}),
  };
}

export function buildTriLingualGeminiPrompt(params: {
  memberName: string;
  rating: SavaSixMonthSmsLoanRating;
  smsAssessment?: LoanAssessmentRecord | null;
  verifiedSavingsKes: number;
  language: SavaCoachingLanguage;
}): string {
  const langName =
    params.language === 'sw'
      ? 'Kiswahili (natural Kenyan Swahili)'
      : params.language === 'sheng'
        ? 'Kenyan Sheng (friendly, clear everyday Nairobi youth/student tone)'
        : 'Clear simple English';

  const p = params.rating.pillars;
  const sms = params.smsAssessment;
  const smsContext = sms?.consentGranted
    ? [
        `- Trailing 6-month SMS telemetry (consented, aggregated on phone — zero raw SMS stored):`,
        `  * Months with data: ${sms.smsMonthsWithData ?? 0}/6 (${sms.smsTransactionCount6m ?? 0} deduplicated tx hashes)`,
        `  * Avg monthly M-Pesa inflow: KES ${Math.round(Number(sms.mpesaMonthlyInflowKes || 0))}`,
        `  * Avg monthly obligations/external debt: KES ${Math.round(Number(sms.monthlyObligationsKes || 0))}`,
        `  * Fuliza uses (6m): ${Number(sms.fulizaUsageCount6m || 0)}, on-time repayment: ${Number(sms.fulizaRepaidOnTimeRatio ?? 100)}%`,
        `  * Hustler Fund score: ${Number(sms.hustlerFundRepaymentScore ?? 70)}/100`,
        `  * Bank cashflow consistency: ${Number(sms.bankCashflowConsistencyScore ?? 65)}/100`,
      ].join('\n')
    : `- Optional 6-month AllyMember SMS telemetry: NOT enabled yet (evaluate fairly from verified cooperative ledger only).`;

  return [
    `Analyze the member's 6-month financial behaviour and write the structured JSON evaluation in ${langName} for ${params.memberName}.`,
    `STRICT RULES:`,
    `- NEVER invent or change the overall 100-point score or pillar scores. Use ONLY these exact deterministic facts:`,
    `  * Overall Score: ${params.rating.combinedRatingOutOf100}/100 (${params.rating.creditScoreCategory})`,
    `  * Pillars: Repayment History ${p.repaymentHistoryScore}/30${p.repaymentHistoryIsProvisionalBaseline ? ' (fair provisional baseline — no prior group loan yet)' : ''}, Savings Consistency ${p.savingsConsistencyScore}/25, Weekly Contribution Reliability ${p.weeklyContributionScore}/20, Debt & Affordability ${p.debtAffordabilityScore}/15, Info Reliability ${p.infoReliabilityScore}/10.`,
    `  * Verified 75% Group Savings: KES ${Math.round(params.verifiedSavingsKes)}`,
    `  * Official Loan Programme Activation Date: ${params.rating.anniversaryUnlockDate} (26 October 2027, EAT)`,
    `  * Current Available Loan Limit TODAY: KES ${params.rating.loanDisbursementEnabled ? params.rating.currentAvailableLoanLimitKes : '0.00 (MUST explicitly state KSh 0.00 before 26 October 2027)'}`,
    `  * Hard Maximum Future Estimated Eligibility (5-ceiling cap): KES ${params.rating.futureEstimatedLoanEligibilityKes} (binding ceiling: ${params.rating.fiveCeilings.bindingConstraint})`,
    `  * recommendedMaxPostUnlockKes MUST be an integer <= ${params.rating.futureEstimatedLoanEligibilityKes}.`,
    `  * Analysis window: ${params.rating.analysisWindowStartIso} to ${params.rating.analysisWindowEndIso} (trailing 6 months).`,
    smsContext,
    `- Never penalize responsible Fuliza usage with >=90% on-time repayment.`,
    `- Confirm clearly that private SMS summaries stay strictly private to the member and officers cannot see them.`,
  ].join('\n');
}

export function clampGeminiBehaviourOutput(params: {
  rawJson: Record<string, unknown>;
  fallback: SavaLoanBehaviourAnalysis;
  rating: SavaSixMonthSmsLoanRating;
  model: string;
}): SavaLoanBehaviourAnalysis {
  const { rawJson, fallback, rating, model } = params;
  const maxFuture = Math.max(0, Math.floor(rating.futureEstimatedLoanEligibilityKes));

  const profileRaw = String(rawJson.paymentBehaviourProfile || '');
  const paymentBehaviourProfile = VALID_PROFILES.includes(profileRaw as PaymentBehaviourProfile)
    ? (profileRaw as PaymentBehaviourProfile)
    : fallback.paymentBehaviourProfile;

  const riskRaw = String(rawJson.riskLevel || '');
  const riskLevel = VALID_RISK_LEVELS.includes(riskRaw as BehaviourRiskLevel)
    ? (riskRaw as BehaviourRiskLevel)
    : fallback.riskLevel;

  const rawMaxKes = Number(rawJson.recommendedMaxPostUnlockKes);
  const recommendedMaxPostUnlockKes = Number.isFinite(rawMaxKes)
    ? Math.max(0, Math.min(maxFuture, Math.round(rawMaxKes)))
    : maxFuture;

  const rawInstKes = Number(rawJson.safeMonthlyInstallmentKes);
  const safeMonthlyInstallmentKes = Number.isFinite(rawInstKes)
    ? Math.max(0, Math.min(Math.max(maxFuture, fallback.safeMonthlyInstallmentKes), Math.round(rawInstKes)))
    : fallback.safeMonthlyInstallmentKes;

  const explanation =
    typeof rawJson.explanation === 'string' && rawJson.explanation.trim().length >= 20
      ? rawJson.explanation.trim().slice(0, 1400)
      : fallback.explanation;

  const multiplierRationale =
    typeof rawJson.multiplierRationale === 'string' && rawJson.multiplierRationale.trim()
      ? rawJson.multiplierRationale.trim().slice(0, 300)
      : fallback.multiplierRationale;

  const behaviouralSignals = Array.isArray(rawJson.behaviouralSignals)
    ? rawJson.behaviouralSignals
        .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        .map((s) => s.trim().slice(0, 220))
        .slice(0, 4)
    : fallback.behaviouralSignals;

  const sixMonthActionPlan = Array.isArray(rawJson.sixMonthActionPlan)
    ? rawJson.sixMonthActionPlan
        .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        .map((s) => s.trim().slice(0, 220))
        .slice(0, 4)
    : fallback.sixMonthActionPlan;

  return {
    paymentBehaviourProfile,
    riskLevel,
    recommendedMaxPostUnlockKes,
    // Strict anniversary lock: NEVER allow Gemini to override KSh 0.00 before 26 October 2027
    currentAvailableLoanLimitKes: rating.loanDisbursementEnabled
      ? Math.min(rating.currentAvailableLoanLimitKes, recommendedMaxPostUnlockKes)
      : 0,
    safeMonthlyInstallmentKes,
    multiplierRationale,
    behaviouralSignals: behaviouralSignals.length > 0 ? behaviouralSignals : fallback.behaviouralSignals,
    sixMonthActionPlan: sixMonthActionPlan.length > 0 ? sixMonthActionPlan : fallback.sixMonthActionPlan,
    explanation,
    analysisSource: 'gemini_live',
    model,
    aiStatus: 'gemini_live',
  };
}

async function runGeminiBehaviourAnalysis(params: {
  memberName: string;
  rating: SavaSixMonthSmsLoanRating;
  smsAssessment?: LoanAssessmentRecord | null;
  verifiedSavingsKes: number;
  language: SavaCoachingLanguage;
}): Promise<SavaLoanBehaviourAnalysis> {
  const fallback = buildDeterministicBehaviourAnalysis({
    memberName: params.memberName,
    rating: params.rating,
    smsAssessment: params.smsAssessment,
    verifiedSavingsKes: params.verifiedSavingsKes,
    language: params.language,
  });

  const geminiKey = cleanEnv(process.env.GEMINI_API_KEY || process.env.API_KEY);
  if (!geminiKey) {
    return {
      ...fallback,
      aiNote: 'GEMINI_API_KEY is not configured on the server; showing deterministic analysis.',
    };
  }

  const ai = new GoogleGenAI({
    apiKey: geminiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const prompt = buildTriLingualGeminiPrompt({
    memberName: params.memberName,
    rating: params.rating,
    smsAssessment: params.smsAssessment,
    verifiedSavingsKes: params.verifiedSavingsKes,
    language: params.language,
  });

  let sawRateLimit = false;
  let lastErrorMsg = '';

  // Strictly free-tier Gemini models only (no paid-tier models)
  for (const model of ['gemini-helium', 'gemini-3.5-flash-lite'] as const) {
    try {
      const interaction = await ai.interactions.create({
        model,
        input: prompt,
        system_instruction:
          'You are SAVA, the Success Allies Virtual Assistant for cooperative credit readiness. Analyze the member’s trailing 6-month structured SMS financial behaviour and verified ledger metrics. Output valid JSON strictly adhering to the schema. Never invent scores, never exceed the deterministic 5-ceiling cap, and enforce KSh 0.00 current limit before 26 October 2027.',
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: LOAN_BEHAVIOUR_JSON_SCHEMA,
        },
        store: false,
      });

      const rawText = (interaction.output_text || '').trim();
      if (!rawText) continue;

      const jsonMatch =
        rawText.match(/```json\s*([\s\S]*?)\s*```/) ||
        rawText.match(/(\{[\s\S]*\})/);
      const parsed = JSON.parse(jsonMatch ? jsonMatch[1] : rawText) as Record<string, unknown>;
      return clampGeminiBehaviourOutput({
        rawJson: parsed,
        fallback,
        rating: params.rating,
        model,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      lastErrorMsg = msg;
      if (/429|RESOURCE_EXHAUSTED|quota/i.test(msg)) {
        sawRateLimit = true;
      }
    }
  }

  return {
    ...fallback,
    aiStatus: sawRateLimit ? 'quota_limited' : 'deterministic_fallback',
    aiNote: sawRateLimit
      ? 'Free-tier Gemini quota temporarily reached; showing deterministic analysis.'
      : lastErrorMsg
        ? `Gemini temporarily unavailable (${lastErrorMsg.slice(0, 120)}); showing deterministic analysis.`
        : 'Showing deterministic analysis.',
  };
}

function buildBaseAssessmentFromBody(params: {
  uid: string;
  memberName: string;
  joinedDate: string;
  cfg: GroupConfig;
  body: Record<string, unknown>;
}) {
  if (typeof params.body.baseAssessment === 'object' && params.body.baseAssessment) {
    return params.body.baseAssessment as ReturnType<typeof assessMemberLoanCapacity>;
  }

  const verifiedSavingsKes = Math.max(0, Number(params.body.verifiedSavingsKes ?? 0) || 0);
  const availablePoolKes = Math.max(verifiedSavingsKes, Number(params.body.availablePoolKes ?? 0) || 0);

  return assessMemberLoanCapacity({
    member: {
      uid: params.uid,
      displayName: params.memberName,
      joinedDate: params.joinedDate,
    },
    groupConfig: params.cfg,
    transactions: verifiedSavingsKes > 0
      ? [
          {
            memberUid: params.uid,
            memberName: params.memberName,
            transactionDate: getTodayNairobiIso(),
            type: 'contribution_savings',
            direction: 'credit',
            fundCategory: 'individual_savings',
            amountKes: verifiedSavingsKes,
            referenceNumber: 'VERIFIED_LEDGER',
            receiptNumber: 'VERIFIED',
            description: 'Verified member savings',
            manualEntryNotice: '',
            status: 'posted',
            reversalOfId: '',
            actorUid: 'system',
            actorName: 'System',
          },
          ...(availablePoolKes > verifiedSavingsKes
            ? [
                {
                  memberUid: params.uid,
                  memberName: params.memberName,
                  transactionDate: getTodayNairobiIso(),
                  type: 'mshwari_deposit' as const,
                  fundCategory: 'mshwari_holding' as const,
                  direction: 'credit' as const,
                  amountKes: availablePoolKes - verifiedSavingsKes,
                  referenceNumber: 'POOL',
                  receiptNumber: 'POOL',
                  description: 'Group pool',
                  manualEntryNotice: '',
                  status: 'posted' as const,
                  reversalOfId: '',
                  actorUid: 'system',
                  actorName: 'System',
                },
              ]
            : []),
        ]
      : [],
    contributions: [],
    loans: [],
    repayments: [],
    declaredMonthlyCapacityKes: Number(params.body.declaredMonthlyCapacityKes ?? 0) || 0,
    asOfDateIso: getTodayNairobiIso(),
  });
}

export function createCreditRouter() {
  const router = express.Router();
  router.use(connectCorsMiddleware);
  router.use(express.json({ limit: '512kb' }));

  const verifyCaller = async (req: Request, res: Response) => {
    const authHeader = req.header('authorization') || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return null;
    }
    try {
      const decoded = await getVerifierAuth().verifyIdToken(token);
      if (!decoded.email_verified) {
        res.status(403).json({ error: 'Verified email required for SAVA Credit Intelligence.' });
        return null;
      }
      return decoded;
    } catch (err) {
      res.status(401).json({
        error: err instanceof Error ? err.message : 'Unable to verify Firebase ID token.',
      });
      return null;
    }
  };

  // Validate and deduplicate structured financial telemetry from AllyMember (ZERO raw SMS allowed)
  router.post('/sms-summary', async (req: Request, res: Response) => {
    const decoded = await verifyCaller(req, res);
    if (!decoded) return;

    const body = (req.body || {}) as Record<string, unknown>;
    const validation = validateCreditEvaluationRequest({
      callerUid: decoded.uid,
      body,
    });
    if (!validation.ok) {
      res.status(validation.status).json({ error: validation.error });
      return;
    }

    const result = sanitizeAndMergeStructuredSmsMetrics({
      existing: (body.existingAssessment as LoanAssessmentRecord | undefined) || null,
      incoming: body,
      uid: decoded.uid,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }

    res.json({
      sanitizedAssessment: result.payload,
      newlyAcceptedHashes: result.newlyAcceptedHashes,
      duplicateHashesIgnored: result.duplicateHashesIgnored,
    });
  });

  // Unified AllyMember SAVA -> Portal Loan System bridge (Spark-compatible, zero raw SMS storage)
  // Receives trailing 6-month structured SMS metrics from AllyMember, sanitizes & deduplicates them,
  // computes deterministic 100-pt score + 5-ceiling limits (strictly KSh 0.00 before 2027-10-26),
  // runs free-tier Gemini structured behavioural analysis, and returns the exact document payload
  // AllyMember writes to /users/{uid}/private/loanAssessment (which updates the portal live via onSnapshot).
  router.post('/allymember-sync', async (req: Request, res: Response) => {
    const decoded = await verifyCaller(req, res);
    if (!decoded) return;

    const body = (req.body || {}) as Record<string, unknown>;
    const validation = validateCreditEvaluationRequest({
      callerUid: decoded.uid,
      body,
    });
    if (!validation.ok) {
      res.status(validation.status).json({ error: validation.error });
      return;
    }

    const sanitized = sanitizeAndMergeStructuredSmsMetrics({
      existing: (body.existingAssessment as LoanAssessmentRecord | undefined) || null,
      incoming: {
        ...body,
        sourceApp: 'ally_member',
      },
      uid: decoded.uid,
    });
    if (!sanitized.ok) {
      res.status(400).json({ error: sanitized.error });
      return;
    }

    const memberName =
      typeof body.memberName === 'string' && body.memberName.trim()
        ? body.memberName.trim().slice(0, 80)
        : decoded.name || 'Success Allies Member';
    const joinedDate =
      typeof body.joinedDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(body.joinedDate)
        ? body.joinedDate.slice(0, 10)
        : '2026-10-26';

    const cfg: GroupConfig = {
      ...DEFAULT_GROUP_CONFIG,
      updatedByUid: 'system',
      updatedByName: 'System',
      ...((typeof body.groupConfig === 'object' && body.groupConfig) || {}),
    };

    const syntheticBase = buildBaseAssessmentFromBody({
      uid: decoded.uid,
      memberName,
      joinedDate,
      cfg,
      body,
    });

    const smsRecord = sanitized.payload as LoanAssessmentRecord;
    const rating = computeSavaSixMonthSmsLoanRating({
      baseAssessment: syntheticBase,
      smsAssessment: smsRecord,
      groupConfig: cfg,
      asOfDateIso: getTodayNairobiIso(),
    });

    const behaviourAnalysis = await runGeminiBehaviourAnalysis({
      memberName,
      rating,
      smsAssessment: smsRecord,
      verifiedSavingsKes: syntheticBase.verifiedIndividualSavingsKes,
      language: validation.language,
    });

    res.json({
      sanitizedAssessment: {
        ...sanitized.payload,
        savaCombinedLoanRating: rating.combinedRatingOutOf100,
        creditScoreOutOf100: rating.combinedRatingOutOf100,
        creditScoreCategory: rating.creditScoreCategory,
        recommendedLoanLimitKes: behaviourAnalysis.recommendedMaxPostUnlockKes,
        anniversaryUnlockDate: rating.anniversaryUnlockDate,
        preferredExplanationLanguage: validation.language,
        savaReasoningSummary: behaviourAnalysis.explanation.slice(0, 1500),
        sourceApp: 'ally_member',
      },
      newlyAcceptedHashes: sanitized.newlyAcceptedHashes,
      duplicateHashesIgnored: sanitized.duplicateHashesIgnored,
      rating,
      behaviourAnalysis,
      currentAvailableLoanLimitKes: rating.loanDisbursementEnabled
        ? rating.currentAvailableLoanLimitKes
        : 0,
      language: validation.language,
      explanation: behaviourAnalysis.explanation,
      model: behaviourAnalysis.model,
    });
  });

  // Evaluate deterministic 100-pt score + structured Gemini free-tier payment behaviour analysis
  router.post('/evaluate', async (req: Request, res: Response) => {
    const decoded = await verifyCaller(req, res);
    if (!decoded) return;

    const body = (req.body || {}) as Record<string, unknown>;
    const validation = validateCreditEvaluationRequest({
      callerUid: decoded.uid,
      body,
    });
    if (!validation.ok) {
      res.status(validation.status).json({ error: validation.error });
      return;
    }

    const memberName =
      typeof body.memberName === 'string' && body.memberName.trim()
        ? body.memberName.trim().slice(0, 80)
        : decoded.name || 'Success Allies Member';
    const joinedDate =
      typeof body.joinedDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(body.joinedDate)
        ? body.joinedDate.slice(0, 10)
        : '2026-10-26';

    const cfg: GroupConfig = {
      ...DEFAULT_GROUP_CONFIG,
      updatedByUid: 'system',
      updatedByName: 'System',
      ...((typeof body.groupConfig === 'object' && body.groupConfig) || {}),
    };

    const syntheticBase = buildBaseAssessmentFromBody({
      uid: decoded.uid,
      memberName,
      joinedDate,
      cfg,
      body,
    });

    const smsAssessment =
      typeof body.smsAssessment === 'object' && body.smsAssessment
        ? (body.smsAssessment as LoanAssessmentRecord)
        : null;

    const rating = computeSavaSixMonthSmsLoanRating({
      baseAssessment: syntheticBase,
      smsAssessment,
      groupConfig: cfg,
      asOfDateIso: getTodayNairobiIso(),
    });

    const behaviourAnalysis = await runGeminiBehaviourAnalysis({
      memberName,
      rating,
      smsAssessment,
      verifiedSavingsKes: syntheticBase.verifiedIndividualSavingsKes,
      language: validation.language,
    });

    res.json({
      rating,
      behaviourAnalysis,
      language: validation.language,
      explanation: behaviourAnalysis.explanation,
      model: behaviourAnalysis.model,
      aiStatus: behaviourAnalysis.aiStatus,
      ...(behaviourAnalysis.aiNote ? { aiNote: behaviourAnalysis.aiNote } : {}),
    });
  });

  return router;
}
