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

export function buildTriLingualGeminiPrompt(params: {
  memberName: string;
  rating: SavaSixMonthSmsLoanRating;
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
  return [
    `Write a concise, practical, encouraging 3-4 sentence SAVA credit coaching explanation in ${langName} for ${params.memberName}.`,
    `STRICT RULES:`,
    `- NEVER invent or recalculate scores. Use ONLY these exact deterministic facts:`,
    `  * Overall Score: ${params.rating.combinedRatingOutOf100}/100 (${params.rating.creditScoreCategory})`,
    `  * Pillars: Repayment History ${p.repaymentHistoryScore}/30${p.repaymentHistoryIsProvisionalBaseline ? ' (fair provisional baseline — no prior group loan yet)' : ''}, Savings Consistency ${p.savingsConsistencyScore}/25, Weekly Contribution Reliability ${p.weeklyContributionScore}/20, Debt & Affordability ${p.debtAffordabilityScore}/15, Info Reliability ${p.infoReliabilityScore}/10.`,
    `  * Verified 75% Group Savings: KES ${Math.round(params.verifiedSavingsKes)}`,
    `  * Official Loan Programme Activation Date: ${params.rating.anniversaryUnlockDate} (26 October 2027, EAT)`,
    `  * Current Available Loan Limit TODAY: KES ${params.rating.loanDisbursementEnabled ? params.rating.currentAvailableLoanLimitKes : '0.00 (MUST explicitly state KSh 0.00 before 26 October 2027)'}`,
    `  * Future Estimated Eligibility (Simulation Only): KES ${params.rating.futureEstimatedLoanEligibilityKes} (binding ceiling: ${params.rating.fiveCeilings.bindingConstraint})`,
    `  * Top Improvement Action: ${params.rating.howToImprove[0] || 'Keep steady weekly KSh 200 contributions and timely repayments.'}`,
    `- Confirm clearly that private SMS summaries stay strictly private to the member and officers cannot see them.`,
  ].join('\n');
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

  // Evaluate deterministic 100-pt score + tri-lingual Gemini coaching explanation (English / Kiswahili / Sheng)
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

    const verifiedSavingsKes = Math.max(0, Number(body.verifiedSavingsKes ?? 0) || 0);
    const availablePoolKes = Math.max(verifiedSavingsKes, Number(body.availablePoolKes ?? 0) || 0);

    const syntheticBase =
      typeof body.baseAssessment === 'object' && body.baseAssessment
        ? (body.baseAssessment as ReturnType<typeof assessMemberLoanCapacity>)
        : assessMemberLoanCapacity({
            member: {
              uid: decoded.uid,
              displayName: memberName,
              joinedDate,
            },
            groupConfig: cfg,
            transactions: verifiedSavingsKes > 0
              ? [
                  {
                    memberUid: decoded.uid,
                    memberName,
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
                          memberUid: decoded.uid,
                          memberName,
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
            declaredMonthlyCapacityKes: Number(body.declaredMonthlyCapacityKes ?? 0) || 0,
            asOfDateIso: getTodayNairobiIso(),
          });

    const smsAssessment =
      (typeof body.smsAssessment === 'object' && body.smsAssessment
        ? (body.smsAssessment as LoanAssessmentRecord)
        : null);

    const rating = computeSavaSixMonthSmsLoanRating({
      baseAssessment: syntheticBase,
      smsAssessment,
      groupConfig: cfg,
      asOfDateIso: getTodayNairobiIso(),
    });

    const deterministicExplanation = buildTriLingualLoanExplanation({
      memberName,
      rating,
      verifiedSavingsKes: syntheticBase.verifiedIndividualSavingsKes,
      language: validation.language,
    });

    const geminiKey = cleanEnv(process.env.GEMINI_API_KEY || process.env.API_KEY);
    if (!geminiKey) {
      res.json({
        rating,
        language: validation.language,
        explanation: deterministicExplanation,
        model: 'sava-deterministic',
      });
      return;
    }

    const ai = new GoogleGenAI({
      apiKey: geminiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const prompt = buildTriLingualGeminiPrompt({
      memberName,
      rating,
      verifiedSavingsKes: syntheticBase.verifiedIndividualSavingsKes,
      language: validation.language,
    });

    for (const model of ['gemini-3.5-flash-lite', 'gemini-helium'] as const) {
      try {
        const interaction = await ai.interactions.create({
          model,
          input: prompt,
          system_instruction:
            'You are SAVA, the Success Allies Virtual Assistant. You explain deterministic financial readiness scores accurately in English, Kiswahili, or Kenyan Sheng without ever inventing numbers or disclosing private data to third parties.',
          store: false,
        });
        const text = interaction.output_text?.trim();
        if (text) {
          res.json({
            rating,
            language: validation.language,
            explanation: text.slice(0, 1400),
            model,
          });
          return;
        }
      } catch {
        // Fail over to next model or deterministic fallback
      }
    }

    res.json({
      rating,
      language: validation.language,
      explanation: deterministicExplanation,
      model: 'sava-deterministic',
    });
  });

  return router;
}
