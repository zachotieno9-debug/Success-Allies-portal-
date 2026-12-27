import express, { type Request, type Response } from 'express';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { connectCorsMiddleware } from './connectRoutes';
import { OFFICIAL_LOAN_ACTIVATION_DATE_ISO } from '../src/lib/accounting';
import {
  USSD_CODES,
  USSD_DEFAULT_WEEKLY_CONTRIBUTION_KES,
  USSD_FIXED_INATTENDANCE_PENALTY_KES,
  USSD_FIXED_LATE_PENALTY_KES,
  USSD_PAYMENT_CATEGORIES,
  isLoanProgrammeOpenOnDate,
  validateUssdLoanRequestSubmission,
  validateUssdPaymentSubmission,
} from '../src/lib/ussdSync';

const FIREBASE_PROJECT_ID = 'success-allies-2026-za';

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

export function createUssdRouter() {
  const router = express.Router();
  router.use(connectCorsMiddleware);
  router.use(express.json({ limit: '256kb' }));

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
        res.status(403).json({ error: 'Verified email required for AllyMember USSD sync.' });
        return null;
      }
      return decoded;
    } catch {
      res.status(401).json({ error: 'Invalid or expired Firebase ID token.' });
      return null;
    }
  };

  /**
   * GET /api/ussd/contract
   * Returns the official AllyMember Simulated USSD contract, paths, codes, and rules.
   */
  router.get('/contract', async (req, res) => {
    const caller = await verifyCaller(req, res);
    if (!caller) return;

    res.json({
      ussdCodes: [...USSD_CODES],
      memberUid: caller.uid,
      firestorePaths: {
        profileSummary: `users/${caller.uid}/ussdProfile/summary`,
        transactionsCollection: `users/${caller.uid}/ussdTransactions`,
        loanRequestsCollection: `users/${caller.uid}/ussdLoanRequests`,
      },
      paymentCategories: [
        { name: 'Weekly Contribution', defaultAmountKes: USSD_DEFAULT_WEEKLY_CONTRIBUTION_KES, fixed: false },
        { name: 'Inattendance Penalty Fee', defaultAmountKes: USSD_FIXED_INATTENDANCE_PENALTY_KES, fixed: true },
        { name: 'Late Penalty Fee', defaultAmountKes: USSD_FIXED_LATE_PENALTY_KES, fixed: true },
        { name: 'Full Loan Repayment', defaultAmountKes: 0, fixed: false },
        { name: 'Partial Loan Repayment', defaultAmountKes: 0, fixed: false },
      ],
      allowedCategories: [...USSD_PAYMENT_CATEGORIES],
      loanActivationDateIso: OFFICIAL_LOAN_ACTIVATION_DATE_ISO,
      isLoanProgrammeActive: isLoanProgrammeOpenOnDate(),
    });
  });

  /**
   * POST /api/ussd/validate-payment
   * Validates a payment initiated from AllyMember USSD before/while logging to Firestore.
   */
  router.post('/validate-payment', async (req, res) => {
    const caller = await verifyCaller(req, res);
    if (!caller) return;

    const body = (req.body || {}) as Record<string, unknown>;
    const memberName =
      typeof body.memberName === 'string' && body.memberName.trim()
        ? body.memberName.trim()
        : caller.name || caller.email || 'Member';

    const checked = validateUssdPaymentSubmission({
      memberUid: caller.uid,
      memberName,
      category: body.category,
      amountKes: body.amountKes,
      mpesaReference: body.mpesaReference,
      notes: body.notes,
      ussdCode: body.ussdCode,
      txId: body.txId,
    });

    if (!checked.ok) {
      res.status(400).json({ ok: false, error: checked.error });
      return;
    }

    res.json({
      ok: true,
      collectionPath: `users/${caller.uid}/ussdTransactions/${checked.payload.txId}`,
      payload: checked.payload,
    });
  });

  /**
   * POST /api/ussd/validate-loan-request
   * Enforces the 26 October 2027 anniversary gate and requestedAmount <= loanLimit.
   */
  router.post('/validate-loan-request', async (req, res) => {
    const caller = await verifyCaller(req, res);
    if (!caller) return;

    const body = (req.body || {}) as Record<string, unknown>;
    const memberName =
      typeof body.memberName === 'string' && body.memberName.trim()
        ? body.memberName.trim()
        : caller.name || caller.email || 'Member';

    const checked = validateUssdLoanRequestSubmission({
      memberUid: caller.uid,
      memberName,
      requestedAmount: body.requestedAmount,
      loanLimit: Number(body.loanLimit),
      repaymentPeriodMonths: body.repaymentPeriodMonths,
      interestRatePercent: body.interestRatePercent,
      purpose: body.purpose,
      ussdCode: body.ussdCode,
      reqId: body.reqId,
    });

    if (!checked.ok) {
      res.status(checked.status).json({ ok: false, error: checked.error });
      return;
    }

    res.json({
      ok: true,
      collectionPath: `users/${caller.uid}/ussdLoanRequests/${checked.payload.reqId}`,
      payload: checked.payload,
    });
  });

  return router;
}
