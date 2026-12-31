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
      dialCodes: ['*254*26#', '#2026#', '202626'],
      memberUid: caller.uid,
      firestorePaths: {
        profileSummary: `users/${caller.uid}/ussdProfile/summary`,
        transactionsCollection: `users/${caller.uid}/ussdTransactions`,
        loanRequestsCollection: `users/${caller.uid}/ussdLoanRequests`,
        paymentConfigDocument: 'config/payment',
        standardPaymentRequestsCollection: 'payment_requests',
      },
      standardPaymentStatuses: [
        'pending_device',
        'received',
        'preparing',
        'awaiting_pin',
        'awaiting_sms_verification',
        'confirmed',
        'cancelled',
        'failed',
        'timed_out',
      ],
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

  /**
   * GET /api/ussd/treasury-contract
   * Read-only schema contract consumed by Ally Treasurer Android app.
   */
  router.get('/treasury-contract', (_req, res) => {
    res.json({
      ok: true,
      projectId: 'success-allies-2026-za',
      collections: {
        reversalRequests: 'reversalRequests/{reversalId}',
        treasuryAccounts: 'treasuryAccounts/{mpesa_main|mshwari_savings}',
        treasuryCommands: 'treasuryCommands/{commandId}',
        disbursementBatches: 'disbursementBatches/{batchId}',
        disbursementItems: 'disbursementItems/{itemId}',
        reconciliationSnapshots: 'reconciliationSnapshots/{snapshotId}',
        mpesaReceiptLocks: 'mpesaReceiptLocks/{mpesaRef}',
      },
      weeklyRemindersEndpoint: '/api/connect/run-weekly-treasury-reminders',
      commandTypes: [
        'DEPOSIT_TO_MSHWARI',
        'CHECK_MSHWARI_BALANCE',
        'WITHDRAW_FROM_MSHWARI',
        'REFUND_MEMBER',
        'DISBURSE_SAVINGS',
        'DISBURSE_LOAN',
      ],
      commandStatuses: [
        'CREATED',
        'AWAITING_APPROVAL',
        'APPROVED',
        'QUEUED',
        'RECEIVED_BY_DEVICE',
        'PROCESSING',
        'AWAITING_PIN',
        'AWAITING_CONFIRMATION',
        'COMPLETED',
        'FAILED',
        'EXPIRED',
        'CANCELLED',
      ],
      loanActivationDateIso: '2027-10-26',
      disbursementPacing: {
        interPaymentDelaySeconds: 60,
        sequentialExecution: true,
        executionMode: 'background_overlay',
        backgroundDeepLink: 'allytreasurer://disburse',
        phoneSource: 'users/{uid}/private/info.phone',
        requireMemberProfilePhoneVerification: true,
        mirrorMpesaReceiptLock: true,
      },
      mshwariIntegration: {
        ussdCode: '*334#',
        balanceTargetDocument: 'treasuryAccounts/mshwari_savings',
        sampleBalanceSms:
          'ULTH27AN1C Confirmed . Your M-Shwari Deposit Account balance is Ksh0.00 .Transaction cost Ksh 0.00.',
        smsCodeRegex: '^([A-Z0-9]{8,14})\\s+Confirmed\\b',
        smsBalanceRegex:
          'M[\\s-]?Shwari\\s+(?:Deposit\\s+Account|Savings\\s+Account|Lock\\s+Savings)?\\s*balance\\s+is\\s+(?:Ksh|KSh|KES)\\.?\\s*([0-9][0-9,]*(?:\\.[0-9]{1,2})?)',
        smsCostRegex:
          'Transaction\\s+cost\\s+(?:Ksh|KSh|KES)\\.?\\s*([0-9][0-9,]*(?:\\.[0-9]{1,2})?)',
        depositFlow: [
          'Read QUEUED DEPOSIT_TO_MSHWARI command from treasuryCommands/{commandId} (amountKes = verified M-Pesa holding total).',
          'Dial *334# and show translucent overlay while navigating to M-Shwari -> Deposit and entering amountKes.',
          'Hide/dismiss overlay strictly BEFORE the M-Pesa PIN screen so the Treasurer enters the PIN manually.',
          'Detect confirmation SMS, update treasuryAccounts/mshwari_savings, and mark command COMPLETED with verifiedMpesaCode.',
        ],
        balanceInquiryFlow: [
          'When Treasurer checks M-Shwari balance (or on CHECK_MSHWARI_BALANCE command), listen for Safaricom M-Shwari SMS.',
          'Parse confirmation code, deposit account balance, and transaction cost.',
          'Update treasuryAccounts/mshwari_savings with confirmedBalanceKes, hasConfirmedBalance=true, lastInquiryStatus=confirmed, lastMpesaCode, source, and updatedAt.',
        ],
      },
      safetyInvariants: {
        neverCaptureOrStorePin: true,
        neverAutoExecuteOnReconnect: true,
        mshwariWithdrawalRequiresDualApproval: ['chairperson', 'secretary'],
        reversalRequiresDualApproval: ['treasurer', 'chairperson'],
        deduplicateByMpesaReference: true,
        lockDisbursementMpesaCodes: true,
        neverDeleteOriginalTransactions: true,
        interPaymentDelaySeconds: 60,
        requireMemberProfilePhoneVerification: true,
      },
    });
  });

  return router;
}
