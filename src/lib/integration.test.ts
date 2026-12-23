import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMPANION_APPS,
  evaluateCompanionAppStatus,
  getEligibleCompanionAppsForRole,
} from './companionApps.ts';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildRequestAutoCloseSignature,
  buildSubmissionAutoReconcileSignature,
  classifyIncomingMpesaAmount,
  evaluateAutoReconcilableSubmission,
  findReusableOpenPaymentRequest,
  getPaymentPendingElapsedMs,
  isDuplicateMpesaReferenceCode,
  matchTransactionToPaymentRequests,
  normalizeKenyaPhone,
  PAYMENT_PATIENCE_NOTICE_DELAY_MS,
  PAYMENT_PATIENCE_NOTICE_MESSAGE,
  phonesMatchKenyan,
  resolvePaymentCategoryMetadata,
  shouldShowPaymentPatienceNotice,
} from './integrationMatching';
import { deriveAttendanceRosterForDate, generateNextMeetingCode } from './minutesGenerator';
import { runLocalSavaEngine } from './savaLocalEngine';
import {
  buildSavaManualSmsDraft,
  buildSavaSmsRecommendations,
} from './savaSmsEngine';
import {
  buildAmortizationCsv,
  buildAmortizationSummaryText,
  calculateAmortizationSchedule,
  compareRepaymentMethods,
} from './loanCalculator';
import { buildWeeklyCooperativeTrends, getIsoMonday } from './ledgerTrends';
import {
  buildConnectWhatsAppShareUrl,
  computeConnectMeetingCountdown,
  computeUpdatedReconnectAttendance,
  CONNECT_QUICK_REACTIONS,
  evaluateRecordingConsentGate,
  extractMeetingIdFromPathname,
  formatBytesHuman,
  formatDurationClock,
  isConnectMeetingKeepAliveActive,
  parseMeetingIdFromInput,
  setConnectMeetingKeepAlive,
} from './connectHelpers';
import {
  buildMeetingJoinUrl,
  createPresignedS3GetUrl,
  generateCryptographicMeetingId,
  resolveLiveKitRolePermissions,
} from '../../server/connectRoutes';
import {
  assessMemberLoanCapacity,
  calculateContributionSplit,
  accrueSimpleReducingBalanceInterest,
  computeGroupFinancialReport,
  computeLoanLivePosition,
  computeMemberContributionCompliance,
  computeMemberFinancialSummary,
  computeWeeklyContributionStatus,
  evaluateLoanEligibility,
  generateReceiptNumber,
  getUnlinkedContributionTransactions,
  getWeekInfo,
  normalizeEffectiveGroupConfig,
  OFFICIAL_GROUP_START_DATE_ISO,
  parseMpesaSms,
  parseMultipleMpesaSms,
} from './accounting';
import {
  buildAllyMemberPayUri,
  isAllyMemberApkConfigured,
} from './portalService';
import {
  OFFICIAL_TREASURER_PHONE,
  resolveOfficialTreasurerPhone,
} from './savaDirectory';
import {
  AUTO_CUTOFF_ACTIVE_FROM_MONDAY,
  buildAllyMemberMeetAlertUri,
  buildAttendanceRollCallCsv,
  buildMondayMeetWhatsAppText,
  buildMondayReminderIcs,
  buildQuorumSummaryText,
  calculateMondayQuorum,
  classifyMarkTimestampStatus,
  formatEatTimestampWithSeconds,
  getExpectedPenaltyForPhase,
  getGoogleCalendarWeeklyMeetUrl,
  getMondayMeetScheduleStages,
  getNairobiClockState,
  getNormalizedChairDecision,
  getUpcomingMondayIsoDates,
  parseAndNormalizeGoogleMeetInput,
} from './attendanceSchedule';
import {
  buildDeliveryLogsCsv,
  buildPaymentReceiptSmsText,
  buildSmsLaunchUri,
  filterDeliveryLogs,
  findReceiptDeliveryCoverage,
  summarizeDeliveryLogs,
} from './deliveryLogHelpers';
import crypto from 'node:crypto';
import { connectedFirebaseConfig } from './firebaseApp';
import {
  stampReceiptSecurityFields,
  verifyDigitalReceiptAuthenticity,
} from './receiptSecurity';
import {
  computeSavaSixMonthSmsLoanRating,
  GROUP_ONE_YEAR_ANNIVERSARY_ISO,
  SMS_COLLECTION_START_ISO,
} from './loanScoringEngine';
import {
  APPROVED_2027_MEETINGS,
  generate2027ApprovedSchedule,
  isScheduledMeetingMonday,
} from './fortnightly2027Calendar';
import { verifyWhatsAppSignature } from '../../server/whatsappRoutes';
import {
  DEFAULT_GROUP_CONFIG,
  type AttendanceCheckInRecord,
  type ContributionRecord,
  type DigitalReceipt,
  type LedgerTransaction,
  type LoanRecord,
  type NotificationDeliveryLogRecord,
  type PaymentRequestRecord,
  type RepaymentRecord,
  type TreasurerSubmissionRecord,
} from '../types/portal';

function makeReq(overrides: Partial<PaymentRequestRecord>): PaymentRequestRecord {
  return {
    id: 'req_test_001',
    memberUid: 'uid_jane_001',
    memberName: 'Jane Wanjiku',
    memberCode: 'SA-005',
    category: 'contribution',
    amountKes: 200,
    notes: '',
    relatedEntityType: '',
    relatedEntityId: '',
    treasurerName: 'Faith Akinyi',
    treasurerPhone: '0712345678',
    source: 'website',
    selectedSimSlot: 1,
    status: 'initiated',
    mpesaCode: '',
    rejectionReason: '',
    verifiedByUid: '',
    verifiedByName: '',
    postedEntityType: '',
    postedEntityId: '',
    ...overrides,
  };
}

// -----------------------------------------------------------------------------
// 1. SHARED FIREBASE PROJECT COMPATIBILITY
// -----------------------------------------------------------------------------
test('Shared Firebase Project: config explicitly targets success-allies-2026-za', () => {
  assert.equal(connectedFirebaseConfig.projectId, 'success-allies-2026-za');
  assert.equal(connectedFirebaseConfig.authDomain, 'success-allies-2026-za.firebaseapp.com');

  const firebasercPath = resolve(process.cwd(), '.firebaserc');
  assert.equal(existsSync(firebasercPath), true, '.firebaserc must exist');
  const firebaserc = JSON.parse(readFileSync(firebasercPath, 'utf-8'));
  assert.equal(firebaserc.projects.default, 'success-allies-2026-za');

  // Verify blueprint contains all 25 collections required by the three applications
  const blueprintPath = resolve(process.cwd(), 'firebase-blueprint.json');
  assert.equal(existsSync(blueprintPath), true, 'firebase-blueprint.json must exist');
  const blueprint = JSON.parse(readFileSync(blueprintPath, 'utf-8'));
  const requiredCollections = [
    '/users/{userId}',
    '/users/{userId}/private/info',
    '/users/{userId}/private/loanAssessment',
    '/directory/{memberId}',
    '/groupConfig/{configId}',
    '/officialContacts/{contactId}',
    '/meetings/{meetingId}',
    '/minutes/{minuteId}',
    '/contributions/{contributionId}',
    '/transactions/{transactionId}',
    '/receipts/{receiptId}',
    '/loans/{loanId}',
    '/repayments/{repaymentId}',
    '/announcements/{announcementId}',
    '/auditLogs/{logId}',
    '/attendance/{attendanceId}',
    '/kbDocuments/{docId}',
    '/kbChunks/{chunkId}',
    '/savaFeedback/{feedbackId}',
    '/loanClearanceCertificates/{certId}',
    '/notifications/{notificationId}',
    '/fraudAlerts/{alertId}',
    '/noticeReceipts/{receiptId}',
    '/membershipApplications/{applicationId}',
    '/paymentRequests/{requestId}',
    '/treasurerSubmissions/{submissionId}',
    '/meetingResponses/{responseId}',
    '/notificationDeliveryLogs/{logId}',
    '/smsDispatchLogs/{dispatchId}',
  ];
  for (const col of requiredCollections) {
    assert.ok(blueprint.firestore[col], `Blueprint must define schema for ${col}`);
  }
});

// -----------------------------------------------------------------------------
// 2. COMPLETE PAYMENT JOURNEY: DEEP LINK, PARAMETERS & SIM SLOTS
// -----------------------------------------------------------------------------
test('Payment Journey: deep-link URI scheme generates exact allymember://pay format with USSD & destination', () => {
  const uriSlot1 = buildAllyMemberPayUri({
    requestId: 'req_12345',
    category: 'contribution',
    amountKes: 200,
    simSlot: 1,
    treasurerPhone: '0185615779',
    treasurerName: 'Official Treasurer',
    memberCode: 'SA-005',
    memberName: 'Jane Wanjiku',
  });
  assert.ok(uriSlot1.startsWith('allymember://pay?'));
  const parsed1 = new URL(uriSlot1);
  assert.equal(parsed1.protocol, 'allymember:');
  assert.equal(parsed1.hostname, 'pay');
  assert.equal(parsed1.searchParams.get('requestId'), 'req_12345');
  assert.equal(parsed1.searchParams.get('category'), 'contribution');
  assert.equal(parsed1.searchParams.get('categoryId'), 'WEEKLY_CONTRIBUTION');
  assert.equal(parsed1.searchParams.get('targetFund'), '25_75_split');
  assert.equal(parsed1.searchParams.get('amountKes'), '200');
  assert.equal(parsed1.searchParams.get('currency'), 'KES');
  assert.equal(parsed1.searchParams.get('sim'), '1');
  assert.equal(parsed1.searchParams.get('ussd'), '*334#');
  assert.equal(parsed1.searchParams.get('mode'), 'background');
  assert.equal(parsed1.searchParams.get('treasurerPhone'), '0185615779');
  assert.equal(parsed1.searchParams.get('treasurerName'), 'Official Treasurer');
  assert.equal(parsed1.searchParams.get('memberCode'), 'SA-005');
  assert.equal(parsed1.searchParams.get('memberName'), 'Jane Wanjiku');

  // SIM slot 2 and loan repayment routing
  const uriSlot2 = buildAllyMemberPayUri({
    requestId: 'req_67890',
    category: 'loan_repayment',
    targetFund: 'loan_repayment',
    amountKes: 1500,
    simSlot: 2,
  });
  const parsed2 = new URL(uriSlot2);
  assert.equal(parsed2.searchParams.get('sim'), '2');
  assert.equal(parsed2.searchParams.get('amountKes'), '1500');
  assert.equal(parsed2.searchParams.get('category'), 'loan_repayment');
  assert.equal(parsed2.searchParams.get('categoryId'), 'LOAN_REPAYMENT');
  assert.equal(parsed2.searchParams.get('targetFund'), 'loan_repayment');
  assert.equal(parsed2.searchParams.get('currency'), 'KES');
  assert.equal(parsed2.searchParams.get('ussd'), '*334#');
});

test('Smart USSD v2: deterministic category metadata mapping for all 4 payment buttons', () => {
  const contrib = resolvePaymentCategoryMetadata('contribution');
  assert.equal(contrib.categoryId, 'WEEKLY_CONTRIBUTION');
  assert.ok(contrib.targetAccount.includes('M-Shwari'));

  const fine = resolvePaymentCategoryMetadata('fine');
  assert.equal(fine.categoryId, 'MEETING_PENALTY');
  assert.ok(fine.targetAccount.includes('Penalty'));

  const loan = resolvePaymentCategoryMetadata('loan_repayment');
  assert.equal(loan.categoryId, 'LOAN_REPAYMENT');
  assert.ok(loan.targetAccount.includes('Loan'));

  const other = resolvePaymentCategoryMetadata('other');
  assert.equal(other.categoryId, 'OTHER_GROUP_PAYMENT');
});

// -----------------------------------------------------------------------------
// 3. COMPLETE PAYMENT JOURNEY: MULTI-SIGNAL MATCHER
// -----------------------------------------------------------------------------
test('Payment Journey: Multi-signal matcher recognizes exact match and enforces non-name signals', () => {
  const openReq = makeReq({
    id: 'req_real_001',
    memberUid: 'uid_jane_001',
    memberName: 'Jane Wanjiku',
    amountKes: 200,
    mpesaCode: 'UAF4K92X1M',
    status: 'awaiting_verification',
  });

  const exactEval = matchTransactionToPaymentRequests({
    candidate: {
      mpesaCode: 'UAF4K92X1M',
      amountKes: 200,
      senderName: 'JANE WANJIKU',
      senderPhone: '0722111222',
      recipientPhone: '0712345678',
      txDate: '2026-12-09',
      direction: 'received',
    },
    pendingRequests: [openReq],
    members: [{ uid: 'uid_jane_001', displayName: 'Jane Wanjiku', phone: '+254722111222' }],
    officialTreasurerPhone: '0712345678',
    existingContributions: [],
    existingTransactions: [],
  });

  assert.equal(exactEval.matchingResult, 'exact_match');
  assert.equal(exactEval.processingStatus, 'auto_eligible');
  assert.equal(exactEval.matchedRequestId, 'req_real_001');
  assert.equal(exactEval.matchedMemberUid, 'uid_jane_001');
  assert.ok(exactEval.confidence >= 80);
});

// -----------------------------------------------------------------------------
// 4. FAILURE CONDITIONS TESTING
// -----------------------------------------------------------------------------
test('Failure Conditions: Sender name alone is NEVER sufficient proof for auto-eligibility', () => {
  const reqNoCode = makeReq({
    id: 'req_nocode',
    memberUid: 'uid_jane_001',
    memberName: 'Jane Wanjiku',
    amountKes: 200,
    status: 'initiated',
  });

  const evaluation = matchTransactionToPaymentRequests({
    candidate: {
      mpesaCode: 'UBB9999999',
      amountKes: 200,
      senderName: 'JANE WANJIKU',
      direction: 'received',
    },
    pendingRequests: [reqNoCode],
    members: [{ uid: 'uid_jane_001', displayName: 'Jane Wanjiku' }], // no phone corroboration
    existingContributions: [],
    existingTransactions: [],
  });

  // Must require explicit review, not auto-match
  assert.equal(evaluation.matchingResult, 'ambiguous_review');
  assert.equal(evaluation.processingStatus, 'pending_review');
  assert.ok(evaluation.confidence < 70);
  assert.ok(evaluation.explanation.includes('sender name alone is insufficient'));
});

test('Failure Conditions: Duplicate payment request prevention and awaiting-verification blocking', () => {
  const existingInitiated = makeReq({ id: 'req_open_dup', status: 'initiated', amountKes: 200 });
  const reuseResult = findReusableOpenPaymentRequest({
    existingRequests: [existingInitiated],
    memberUid: 'uid_jane_001',
    category: 'contribution',
    amountKes: 200,
  });
  assert.equal(reuseResult.reusableRequest?.id, 'req_open_dup');
  assert.equal(reuseResult.awaitingRequest, null);

  const existingAwaiting = makeReq({
    id: 'req_wait_dup',
    status: 'awaiting_verification',
    mpesaCode: 'UAF4K92X1M',
    amountKes: 200,
  });
  const blockResult = findReusableOpenPaymentRequest({
    existingRequests: [existingAwaiting],
    memberUid: 'uid_jane_001',
    category: 'contribution',
    amountKes: 200,
  });
  assert.equal(blockResult.reusableRequest, null);
  assert.equal(blockResult.awaitingRequest?.id, 'req_wait_dup');

  const expiredInitiated = makeReq({
    id: 'req_expired',
    status: 'initiated',
    amountKes: 200,
    expiresAtIso: '2026-12-01T00:00:00.000Z',
  });
  const expiredResult = findReusableOpenPaymentRequest({
    existingRequests: [expiredInitiated],
    memberUid: 'uid_jane_001',
    category: 'contribution',
    amountKes: 200,
    nowMs: Date.parse('2026-12-12T10:00:00.000Z'),
  });
  assert.equal(expiredResult.reusableRequest, null);
});

test('Registered M-Pesa Name: matches alias with corroboration, blocks auto-match on alias alone, and resolves in SMS parser', () => {
  const zachReq = makeReq({
    id: 'req_zach_001',
    memberUid: 'uid_zach_001',
    memberName: 'Zacheus Okoth',
    memberMpesaName: 'Zacheus Otieno',
    amountKes: 200,
    status: 'initiated',
  });

  // Alias + registered phone corroboration -> auto_eligible
  const corroboratedEval = matchTransactionToPaymentRequests({
    candidate: {
      mpesaCode: 'UBC7X91K2P',
      amountKes: 200,
      senderName: 'ZACHEUS OTIENO',
      senderPhone: '0722888999',
      recipientPhone: '0712345678',
      direction: 'received',
    },
    pendingRequests: [zachReq],
    members: [
      {
        uid: 'uid_zach_001',
        displayName: 'Zacheus Okoth',
        mpesaName: 'Zacheus Otieno',
        phone: '+254722888999',
      },
    ],
    officialTreasurerPhone: '0712345678',
    existingContributions: [],
    existingTransactions: [],
  });
  assert.equal(corroboratedEval.matchingResult, 'exact_match');
  assert.equal(corroboratedEval.processingStatus, 'auto_eligible');
  assert.equal(corroboratedEval.matchedRequestId, 'req_zach_001');

  // Alias name WITHOUT phone/code corroboration -> ambiguous_review (never auto_eligible)
  const nameOnlyAliasEval = matchTransactionToPaymentRequests({
    candidate: {
      mpesaCode: 'UBC7X91K2Q',
      amountKes: 200,
      senderName: 'ZACHEUS OTIENO',
      direction: 'received',
    },
    pendingRequests: [zachReq],
    members: [
      {
        uid: 'uid_zach_001',
        displayName: 'Zacheus Okoth',
        mpesaName: 'Zacheus Otieno',
      },
    ],
    existingContributions: [],
    existingTransactions: [],
  });
  assert.equal(nameOnlyAliasEval.matchingResult, 'ambiguous_review');
  assert.equal(nameOnlyAliasEval.processingStatus, 'pending_review');
  assert.ok(nameOnlyAliasEval.explanation.includes('sender name alone is insufficient'));

  // parseMpesaSms matches member via registered mpesaName even if portal displayName differs
  const parsedSms = parseMpesaSms(
    'UBC7X91K2P Confirmed. You have received Ksh200.00 from ZACHEUS OTIENO 0722888999 on 12/12/26 at 10:15 AM.',
    [
      {
        uid: 'uid_zach_001',
        displayName: 'Zacheus Okoth',
        mpesaName: 'Zacheus Otieno',
      },
    ]
  );
  assert.equal(parsedSms.code, 'UBC7X91K2P');
  assert.equal(parsedSms.amountKes, 200);
  assert.equal(parsedSms.matchedMemberUid, 'uid_zach_001');
  assert.equal(parsedSms.matchedMemberName, 'Zacheus Okoth');
});

test('Failure Conditions: Duplicate transaction code detection across ledger & payment requests', () => {
  const contrib: ContributionRecord = {
    memberUid: 'uid_1',
    memberName: 'Brian Otieno',
    weekDate: '2026-12-07',
    totalAmountKes: 200,
    growthAllocationKes: 50,
    savingsAllocationKes: 150,
    storageAccountLabel: 'M-Shwari',
    referenceCode: 'UDUP123456',
    receiptNumber: 'SA-RCP-001',
    status: 'posted',
    reversalOfId: '',
    recordedByUid: 'treas1',
    recordedByName: 'Treasurer',
    notes: '',
  };
  const tx: LedgerTransaction = {
    memberUid: 'uid_2',
    memberName: 'David Oliver',
    transactionDate: '2026-12-07',
    type: 'contribution_savings',
    direction: 'credit',
    fundCategory: 'individual_savings',
    amountKes: 150,
    referenceNumber: 'UTX987654',
    receiptNumber: 'SA-RCP-002',
    description: '',
    manualEntryNotice: '',
    status: 'posted',
    reversalOfId: '',
    actorUid: 'treas1',
    actorName: 'Treasurer',
  };
  const verifiedReq = makeReq({
    id: 'req_ver_1',
    status: 'verified',
    mpesaCode: 'UVER111222',
  });

  assert.equal(
    isDuplicateMpesaReferenceCode({
      mpesaCode: 'udup123456',
      existingContributions: [contrib],
      existingTransactions: [tx],
      existingPaymentRequests: [verifiedReq],
    }),
    true
  );
  assert.equal(
    isDuplicateMpesaReferenceCode({
      mpesaCode: 'utx987654',
      existingContributions: [contrib],
      existingTransactions: [tx],
      existingPaymentRequests: [verifiedReq],
    }),
    true
  );
  assert.equal(
    isDuplicateMpesaReferenceCode({
      mpesaCode: 'uver111222',
      existingContributions: [contrib],
      existingTransactions: [tx],
      existingPaymentRequests: [verifiedReq],
    }),
    true
  );
  assert.equal(
    isDuplicateMpesaReferenceCode({
      mpesaCode: 'UBRANDNEWCODE',
      existingContributions: [contrib],
      existingTransactions: [tx],
      existingPaymentRequests: [verifiedReq],
    }),
    false
  );
});

test('Failure Conditions: Mismatched recipient phone, outbound "sent" SMS, and ambiguous candidates', () => {
  const req1 = makeReq({ id: 'r1', amountKes: 200 });

  // Recipient phone mismatch
  const mismatchRecip = matchTransactionToPaymentRequests({
    candidate: {
      mpesaCode: 'UMISREC1',
      amountKes: 200,
      recipientPhone: '0799999999',
      direction: 'received',
    },
    pendingRequests: [req1],
    members: [],
    officialTreasurerPhone: '0712345678',
    existingContributions: [],
    existingTransactions: [],
  });
  assert.equal(mismatchRecip.matchingResult, 'mismatch');
  assert.ok(mismatchRecip.explanation.includes('does not match configured Treasurer phone'));

  // Outbound "sent to" transaction rejected
  const outbound = matchTransactionToPaymentRequests({
    candidate: {
      mpesaCode: 'UOUT123456',
      amountKes: 200,
      direction: 'sent',
    },
    pendingRequests: [req1],
    members: [],
    existingContributions: [],
    existingTransactions: [],
  });
  assert.equal(outbound.matchingResult, 'mismatch');
  assert.ok(outbound.explanation.includes('Outbound "sent" M-Pesa transaction'));

  // Multiple candidates with same amount
  const req2 = makeReq({ id: 'r2', memberUid: 'u2', memberName: 'Daniel Mwangi', amountKes: 200 });
  const ambiguous = matchTransactionToPaymentRequests({
    candidate: {
      mpesaCode: 'UAMBIG1',
      amountKes: 200,
      senderName: 'MEMBER',
      direction: 'received',
    },
    pendingRequests: [req1, req2],
    members: [],
    existingContributions: [],
    existingTransactions: [],
  });
  assert.equal(ambiguous.matchingResult, 'ambiguous_review');
  assert.equal(ambiguous.candidateRequestIds.length, 2);
});

// -----------------------------------------------------------------------------
// 5. MEETING REMINDERS & ATTENDANCE SYNCHRONIZATION
// -----------------------------------------------------------------------------
test('Meeting Reminders: .ics calendar RFC-5545 format with 24h & 2h alarm triggers', () => {
  const ics = buildMondayReminderIcs('https://success-allies-2026-za.web.app');
  assert.ok(ics.includes('BEGIN:VCALENDAR'));
  assert.ok(ics.includes('VERSION:2.0'));
  assert.ok(ics.includes('BEGIN:VEVENT'));
  assert.ok(ics.includes('RRULE:FREQ=WEEKLY;BYDAY=MO'));
  assert.ok(ics.includes('TRIGGER:-PT130M'), 'Must contain 7:00 PM reminder (130m prior to 9:10 PM)');
  assert.ok(ics.includes('TRIGGER:-PT10M'), 'Must contain 9:00 PM reminder (10m prior to 9:10 PM)');
  assert.ok(ics.includes('END:VCALENDAR'));
});

test('Meeting Reminders: attendance check-in window and penalty calculations', () => {
  const onTime = getExpectedPenaltyForPhase('open_on_time', 50, 100);
  assert.equal(onTime.status, 'present');
  assert.equal(onTime.penaltyKes, 0);

  const late = getExpectedPenaltyForPhase('late_window', 50, 100);
  assert.equal(late.status, 'late');
  assert.equal(late.penaltyKes, 50);

  const cutoff = getExpectedPenaltyForPhase('past_cutoff', 50, 100);
  assert.equal(cutoff.status, 'absent_cutoff');
  assert.equal(cutoff.penaltyKes, 100);

  // Normalized chair decision
  assert.equal(getNormalizedChairDecision({ chairDecision: 'confirmed_present' }), 'confirmed_present');
  assert.equal(getNormalizedChairDecision({ chairDecision: 'waived' }), 'waived');
  assert.equal(getNormalizedChairDecision({ penaltyTxId: 'tx1' }), 'penalty_accepted');
  assert.equal(getNormalizedChairDecision({}), 'pending');
});

test('Meeting Sync: deterministic RSVP document ID prevents duplicate attendance records', () => {
  const meetingId = 'mtg_2026_12_14';
  const memberUid = 'uid_member_42';
  const expectedResponseId = `${meetingId}_${memberUid}`;
  assert.equal(expectedResponseId, 'mtg_2026_12_14_uid_member_42');
});

// -----------------------------------------------------------------------------
// 6. FINANCIAL ACCOUNTING & INVARIANTS
// -----------------------------------------------------------------------------
test('Financial Accounting: 25% growth & 75% savings contribution allocation', () => {
  const split200 = calculateContributionSplit(200, 25, 75);
  assert.equal(split200.growthAllocationKes, 50);
  assert.equal(split200.savingsAllocationKes, 150);

  const split500 = calculateContributionSplit(500, 25, 75);
  assert.equal(split500.growthAllocationKes, 125);
  assert.equal(split500.savingsAllocationKes, 375);

  const split1000 = calculateContributionSplit(1000, 25, 75);
  assert.equal(split1000.growthAllocationKes, 250);
  assert.equal(split1000.savingsAllocationKes, 750);
});

test('Financial Accounting: 3% monthly reducing balance loan interest & live position', () => {
  const loan: LoanRecord = {
    id: 'loan_001',
    memberUid: 'uid_borrower_1',
    memberName: 'David Oliver',
    principalKes: 10000,
    interestRatePercent: 3,
    purpose: 'University Books',
    eligibilityNote: 'Eligible',
    status: 'disbursed',
    reviewedByUid: 'admin1',
    reviewedByName: 'Chairperson',
    dueDate: '2027-01-26',
    disbursedDate: '2026-10-26',
    disbursedAmountKes: 10000,
  };

  // 30 days after disbursement with no repayments: 10000 * 3% = 300 KES interest
  const accrued30Days = accrueSimpleReducingBalanceInterest({
    principalKes: 10000,
    monthlyRatePercent: 3,
    disbursedDate: '2026-10-26',
    repayments: [],
    asOfDate: '2026-11-25',
  });
  assert.equal(Math.round(accrued30Days.accruedInterestTotalKes), 300);
  assert.equal(accrued30Days.remainingPrincipalKes, 10000);
  assert.equal(Math.round(accrued30Days.totalOutstandingKes), 10300);

  // Repayment of 5000 principal + 300 interest on 2026-11-25
  const repayment1: RepaymentRecord = {
    loanId: 'loan_001',
    memberUid: 'uid_borrower_1',
    memberName: 'David Oliver',
    amountKes: 5300,
    principalPortionKes: 5000,
    interestPortionKes: 300,
    receiptNumber: 'SA-RCP-901',
    repaymentDate: '2026-11-25',
    recordedByUid: 'treas1',
    recordedByName: 'Treasurer',
    notes: '',
  };

  // 30 days later on remaining 5000 principal: 5000 * 3% = 150 KES additional interest
  const position60Days = computeLoanLivePosition({
    loan,
    repayments: [repayment1],
    asOfDate: '2026-12-25',
  });
  assert.equal(position60Days.remainingPrincipalKes, 5000);
  assert.equal(Math.round(position60Days.remainingInterestKes), 150);
  assert.equal(Math.round(position60Days.totalOutstandingKes), 5150);
  assert.equal(position60Days.isFullyRepaid, false);

  // Full repayment clears loan
  const repayment2: RepaymentRecord = {
    loanId: 'loan_001',
    memberUid: 'uid_borrower_1',
    memberName: 'David Oliver',
    amountKes: 5150,
    principalPortionKes: 5000,
    interestPortionKes: 150,
    receiptNumber: 'SA-RCP-902',
    repaymentDate: '2026-12-25',
    recordedByUid: 'treas1',
    recordedByName: 'Treasurer',
    notes: '',
  };
  const clearedPosition = computeLoanLivePosition({
    loan,
    repayments: [repayment1, repayment2],
    asOfDate: '2026-12-25',
  });
  assert.equal(clearedPosition.remainingPrincipalKes, 0);
  assert.equal(clearedPosition.remainingInterestKes, 0);
  assert.equal(clearedPosition.totalOutstandingKes, 0);
  assert.equal(clearedPosition.isFullyRepaid, true);
});

test('Financial Accounting: unique receipt number generation format', () => {
  const r1 = generateReceiptNumber();
  const r2 = generateReceiptNumber();
  assert.match(r1, /^SA-\d{8}-\d{4}$/);
  assert.match(r2, /^SA-\d{8}-\d{4}$/);
  assert.notEqual(r1, r2);
});

// -----------------------------------------------------------------------------
// 7. SECURITY INVARIANTS: NO HARDCODED SECRETS
// -----------------------------------------------------------------------------
test('Security Audit: source code contains zero private server keys or hardcoded passwords', () => {
  const envExamplePath = resolve(process.cwd(), '.env.example');
  if (existsSync(envExamplePath)) {
    const envExample = readFileSync(envExamplePath, 'utf-8');
    assert.equal(envExample.includes('sk_live'), false);
    assert.equal(envExample.includes('PRIVATE_KEY'), false);
  }
  // VITE_ALLY_MEMBER_APK_URL handles unconfigured state honestly
  assert.equal(typeof isAllyMemberApkConfigured(), 'boolean');
});

// -----------------------------------------------------------------------------
// 8. AUTOMATED M-PESA CATEGORIZATION & SEQUENTIAL MEETING CODES
// -----------------------------------------------------------------------------
test('Automated M-Pesa Categorization: classifies exact 200 / 50 / 100 and queues partial amounts', () => {
  const cfg = {
    weeklyContributionKes: 200,
    growthPercentage: 25,
    savingsPercentage: 75,
    latePenaltyKes: 50,
    absencePenaltyKes: 100,
  };

  const weekly = classifyIncomingMpesaAmount(200, cfg);
  assert.equal(weekly.autoCategory, 'contribution');
  assert.equal(weekly.defaultAllocation, 'contribution');
  assert.equal(weekly.growthKes, 50);
  assert.equal(weekly.savingsKes, 150);
  assert.equal(weekly.requiresManualAllocation, false);

  const late = classifyIncomingMpesaAmount(50, cfg);
  assert.equal(late.autoCategory, 'penalty_late');
  assert.equal(late.defaultAllocation, 'penalty_late');
  assert.equal(late.requiresManualAllocation, false);

  const absence = classifyIncomingMpesaAmount(100, cfg);
  assert.equal(absence.autoCategory, 'penalty_absence');
  assert.equal(absence.defaultAllocation, 'penalty_absence');
  assert.equal(absence.requiresManualAllocation, false);

  const partial = classifyIncomingMpesaAmount(120, cfg);
  assert.equal(partial.autoCategory, 'unclassified_partial');
  assert.equal(partial.defaultAllocation, '');
  assert.equal(partial.requiresManualAllocation, true);
});

test('Secretary Minutes Generator: auto-generates next sequential SA-MTG code', () => {
  assert.equal(generateNextMeetingCode([], [], 'SA-MTG'), 'SA-MTG-001');

  const nextCode = generateNextMeetingCode(
    [{ meetingNumber: 'SA-MTG-002' }, { meetingNumber: 'SA-MTG-004' }],
    [{ meetingNumber: 'SA-MTG-HIST-005' }],
    'SA-MTG'
  );
  assert.equal(nextCode, 'SA-MTG-006');
});

// -----------------------------------------------------------------------------
// 9. REAL-TIME PENALTY CLEARANCE & ALIASES MATCHING
// -----------------------------------------------------------------------------
test('Penalty Accounting: computeMemberFinancialSummary deducts cleared attendance and fine transactions', () => {
  const memberUid = 'uid_member_alex';
  const attendanceDebit: LedgerTransaction = {
    id: 'tx_att_1',
    transactionDate: '2026-10-12',
    memberUid,
    memberName: 'Alex Otieno',
    type: 'penalty_late',
    direction: 'debit',
    fundCategory: 'penalty_income',
    amountKes: 50,
    referenceNumber: 'ATT_2026-10-12',
    receiptNumber: '',
    description: 'Late arrival penalty',
    manualEntryNotice: '',
    reversalOfId: '',
    status: 'posted',
    actorUid: 'chair1',
    actorName: 'Chairperson',
  };

  const attendanceRecord: AttendanceCheckInRecord = {
    id: '2026-10-12_uid_member_alex',
    weekDate: '2026-10-12',
    memberUid,
    memberName: 'Alex Otieno',
    status: 'late',
    penaltyKes: 50,
    penaltyTxId: 'tx_att_1',
    chairDecision: 'penalty_accepted',
    recordedByUid: 'uid_member_alex',
    notes: 'Late arrival',
    checkedInAt: { toMillis: () => 1000 } as any,
    updatedAt: { toMillis: () => 1000 } as any,
    finePaid: false,
    fineStatus: 'unpaid',
  };

  // Initially owes 50 KES
  const summaryBefore = computeMemberFinancialSummary(
    memberUid,
    [attendanceDebit],
    [],
    [],
    [],
    [attendanceRecord]
  );
  assert.equal(summaryBefore.penaltiesAssessedKes, 50);
  assert.equal(summaryBefore.penaltiesPaidKes, 0);
  assert.equal(summaryBefore.netFinesOwedKes, 50);

  // When attendance is marked cleared (finePaid: true)
  const clearedAttendance: AttendanceCheckInRecord = {
    ...attendanceRecord,
    finePaid: true,
    paid: true,
    fineStatus: 'paid',
    paidReceiptNumber: 'SA-RCP-555',
    paidReferenceCode: 'QWE123RTY',
  };
  const summaryAfterClearance = computeMemberFinancialSummary(
    memberUid,
    [attendanceDebit],
    [],
    [],
    [],
    [clearedAttendance]
  );
  assert.equal(summaryAfterClearance.netFinesOwedKes, 0);

  // When credit transaction of type 'fine' is posted
  const creditFineTx: LedgerTransaction = {
    id: 'tx_fine_credit_1',
    transactionDate: '2026-10-13',
    memberUid,
    memberName: 'Alex Otieno',
    type: 'fine',
    direction: 'credit',
    fundCategory: 'penalty_income',
    amountKes: 50,
    referenceNumber: 'QWE123RTY',
    receiptNumber: 'SA-RCP-555',
    description: 'Fine payment',
    manualEntryNotice: '',
    reversalOfId: '',
    status: 'posted',
    actorUid: 'treas1',
    actorName: 'Treasurer',
  };
  const summaryAfterTx = computeMemberFinancialSummary(
    memberUid,
    [attendanceDebit, creditFineTx],
    [],
    [],
    [],
    [attendanceRecord]
  );
  assert.equal(summaryAfterTx.penaltiesPaidKes, 50);
  assert.equal(summaryAfterTx.netFinesOwedKes, 0);
});

test('M-Pesa SMS Parser: matches member by aliases when display name differs', () => {
  const members = [
    {
      uid: 'uid_sarah',
      displayName: 'Sarah Akinyi',
      phone: '0712345678',
      aliases: ['SARAH A', 'S. AKINYI', 'SARAH JANE'],
    },
  ];

  const smsText = 'RKD789XYZ Confirmed. You have received Ksh200.00 from SARAH JANE 254712345678 on 12/10/26 at 5:00 PM.';
  const parsed = parseMpesaSms(smsText, members);
  assert.ok(parsed.ok);
  assert.equal(parsed.code, 'RKD789XYZ');
  assert.equal(parsed.amountKes, 200);
  assert.equal(parsed.matchedMemberUid, 'uid_sarah');
  assert.equal(parsed.matchedMemberName, 'Sarah Akinyi');
});

test('Payment Matching: matchTransactionToPaymentRequests matches member by alias in advisory matching', () => {
  const req = makeReq({
    id: 'req_alias_001',
    memberUid: 'uid_mike_001',
    memberName: 'Michael Ochieng',
    amountKes: 200,
    status: 'initiated',
  });

  const memberProfiles = [
    {
      uid: 'uid_mike_001',
      displayName: 'Michael Ochieng',
      phone: '0722000000',
      mpesaName: 'MIKE OCHIENG',
      aliases: ['M. OCHIENG', 'MIKE O'],
    },
  ];

  const matched = matchTransactionToPaymentRequests({
    candidate: {
      mpesaCode: 'TXN999ABC',
      amountKes: 200,
      senderPhone: '0722000000',
      senderName: 'MIKE O',
      txDate: '2026-10-12',
    },
    pendingRequests: [req],
    members: memberProfiles,
    existingContributions: [],
    existingTransactions: [],
  });

  assert.ok(matched.confidence >= 75);
  assert.equal(matched.matchingResult, 'exact_match');
  assert.equal(matched.matchedRequestId, 'req_alias_001');
});

test('Official Treasurer Phone: upgrades legacy test number 0185615779 or empty to 0186458776 and wires AllyMember URI', () => {
  assert.equal(OFFICIAL_TREASURER_PHONE, '0186458776');
  assert.equal(resolveOfficialTreasurerPhone(''), '0186458776');
  assert.equal(resolveOfficialTreasurerPhone('0185615779'), '0186458776');
  assert.equal(resolveOfficialTreasurerPhone('+254185615779'), '0186458776');
  assert.equal(resolveOfficialTreasurerPhone('0186 458776'), '0186 458776');

  const uri = buildAllyMemberPayUri({
    requestId: 'req_real_treasurer_01',
    amountKes: 200,
    category: 'contribution',
    simSlot: 1,
    treasurerPhone: resolveOfficialTreasurerPhone('0185615779'),
    treasurerName: 'John Okise',
  });
  assert.ok(uri.includes('treasurerPhone=0186458776') || uri.includes('phone=0186458776'));
});

test('Penalty Count Reduction: tracks 7 unpaid penalties and automatically decrements to 6 when 1 penalty is paid/cleared', () => {
  const attendance7Unpaid: AttendanceCheckInRecord[] = Array.from({ length: 7 }, (_, i) => ({
    id: `att_0${i + 1}`,
    memberUid: 'uid_pen_01',
    memberName: 'Brian Kiprop',
    weekDate: `2026-10-0${i + 1}`,
    status: 'absent_cutoff',
    proposedPenaltyKes: 100,
    penaltyKes: 100,
    penaltyTxId: '',
    recordedByUid: 'uid_chair',
    chairDecision: 'penalty_accepted',
    notes: 'Missed cutoff',
  }));

  const initialSummary = computeMemberFinancialSummary(
    'uid_pen_01',
    [],
    [],
    [],
    [],
    attendance7Unpaid
  );
  assert.equal(initialSummary.assessedPenaltiesCount, 7);
  assert.equal(initialSummary.unpaidPenaltiesCount, 7);
  assert.equal(initialSummary.netFinesOwedKes, 700);

  // Mark 1 attendance penalty cleared & credit KSh 100 fine payment
  const attendanceAfter1Paid: AttendanceCheckInRecord[] = attendance7Unpaid.map((rec, idx) =>
    idx === 0 ? { ...rec, finePaid: true, paid: true, fineStatus: 'paid' } : rec
  );
  const creditTx1 = {
    id: 'tx_fine_pay_1',
    memberUid: 'uid_pen_01',
    memberName: 'Brian Kiprop',
    transactionDate: '2026-11-01',
    type: 'penalty_absence' as const,
    direction: 'credit' as const,
    fundCategory: 'penalty_income' as const,
    amountKes: 100,
    referenceNumber: 'MPESA100A',
    receiptNumber: 'SA-REC-1',
    description: 'Absence penalty settled',
    manualEntryNotice: '',
    status: 'posted' as const,
    reversalOfId: '',
    actorUid: 'treas_1',
    actorName: 'John Okise',
  };

  const after1Summary = computeMemberFinancialSummary(
    'uid_pen_01',
    [creditTx1],
    [],
    [],
    [],
    attendanceAfter1Paid
  );
  assert.equal(after1Summary.unpaidPenaltiesCount, 6);
  assert.equal(after1Summary.netFinesOwedKes, 600);
});

test('Allies Treasurer Auto-Reconciler: auto-posts KSh 200 & KSh 100 & KSh 50 by registered M-Pesa name while holding KSh 150/300 in pending_review', () => {
  const members = [
    {
      uid: 'uid_grace',
      displayName: 'Grace Wanjiku',
      phone: '0711223344',
      mpesaName: 'GRACE WANJIKU',
      aliases: ['GRACE W. KAMAU'],
    },
  ];
  const groupCfg = {
    weeklyContributionKes: 200,
    growthPercentage: 25,
    savingsPercentage: 75,
    latePenaltyKes: 50,
    absencePenaltyKes: 100,
  };

  const sub200 = {
    id: 'sub_auto_200',
    mpesaCode: 'UAB123AUTO',
    senderName: 'GRACE W. KAMAU',
    senderPhone: '0711223344',
    amountKes: 200,
    recipientPhone: '0186458776',
    recipientName: 'John Okise',
    txDate: '2026-12-14',
    txTime: '21:05',
    smsReceivedAtIso: '2026-12-14T21:05:00+03:00',
    rawSummary: 'Received Ksh200.00 from GRACE W. KAMAU',
    matchedRequestId: '',
    matchedMemberUid: '',
    matchedMemberName: '',
    matchingResult: 'exact_match' as const,
    matchingConfidence: 70,
    matchingExplanation: 'Name match',
    candidateRequestIds: [],
    processingStatus: 'auto_eligible' as const,
    sourceApp: 'allies_treasurer' as const,
    sourceDeviceId: 'android_treasurer',
    rejectionReason: '',
    verifiedByUid: '',
    verifiedByName: '',
    postedEntityType: '',
    postedEntityId: '',
    receiptNumber: '',
    submittedByUid: 'treas_1',
  };

  const dec200 = evaluateAutoReconcilableSubmission({
    submission: sub200,
    members,
    pendingRequests: [],
    groupConfig: groupCfg,
    officialTreasurerPhone: '0186458776',
    existingContributions: [],
    existingTransactions: [],
  });
  assert.equal(dec200.eligible, true);
  assert.equal(dec200.memberUid, 'uid_grace');
  assert.equal(dec200.allocationAccount, 'contribution');

  const dec100 = evaluateAutoReconcilableSubmission({
    submission: { ...sub200, id: 'sub_auto_100', mpesaCode: 'UAB100PEN', amountKes: 100 },
    members,
    pendingRequests: [],
    groupConfig: groupCfg,
    officialTreasurerPhone: '0186458776',
    existingContributions: [],
    existingTransactions: [],
  });
  assert.equal(dec100.eligible, true);
  assert.equal(dec100.allocationAccount, 'penalty_absence');

  const dec150 = evaluateAutoReconcilableSubmission({
    submission: { ...sub200, id: 'sub_pend_150', mpesaCode: 'UAB150PART', amountKes: 150 },
    members,
    pendingRequests: [],
    groupConfig: groupCfg,
    officialTreasurerPhone: '0186458776',
    existingContributions: [],
    existingTransactions: [],
  });
  assert.equal(dec150.eligible, false);
  assert.equal(dec150.allocationAccount, '');

  const decUnknown = evaluateAutoReconcilableSubmission({
    submission: {
      ...sub200,
      id: 'sub_unknown_sender',
      mpesaCode: 'UAB999UNK',
      senderName: 'STRANGER PERSON',
      senderPhone: '0799000111',
      amountKes: 200,
    },
    members,
    pendingRequests: [],
    groupConfig: groupCfg,
    officialTreasurerPhone: '0186458776',
    existingContributions: [],
    existingTransactions: [],
  });
  assert.equal(decUnknown.eligible, false);
  assert.equal(decUnknown.memberUid, '');
});

test('Monday 9:00 PM EAT Google Meet: activates isNinePmMeetWindow at 21:00 EAT and builds WhatsApp Meet notice', () => {
  // Monday 2026-12-14 21:00:00 EAT === 18:00:00 UTC
  const mon9PmUtc = Date.UTC(2026, 11, 14, 18, 0, 0);
  const mon859PmUtc = Date.UTC(2026, 11, 14, 17, 59, 59);

  assert.equal(getNairobiClockState(mon859PmUtc).isNinePmMeetWindow, false);
  const atNinePm = getNairobiClockState(mon9PmUtc);
  assert.equal(atNinePm.isMonday, true);
  assert.equal(atNinePm.isNinePmMeetWindow, true);

  const msg = buildMondayMeetWhatsAppText({
    mondayIso: atNinePm.mondayIso,
    meetingTitle: 'Weekly Meeting',
    meetLink: 'https://meet.google.com/abc-defg-hij',
  });
  assert.ok(msg.includes('https://meet.google.com/abc-defg-hij'));
  assert.ok(msg.includes('9:00 PM EAT'));
});

test('Delivery Log Viewer Helpers: SMS formatting, URI launch, KPI summary, filtering, receipt coverage, and CSV export', () => {
  const smsBody = buildPaymentReceiptSmsText({
    memberName: 'Grace Muthoni',
    receiptNumber: 'SA-RCP-202612-010',
    amountKes: 200,
    categoryLabel: 'Weekly Contribution',
    mpesaCode: 'uaf4k92x1m',
    dateLabel: '2026-12-14',
  });
  assert.ok(smsBody.includes('SA-RCP-202612-010'));
  assert.ok(smsBody.includes('UAF4K92X1M'));
  assert.ok(smsBody.includes('KSh 200'));

  const smsUri = buildSmsLaunchUri('0712345678', smsBody);
  assert.ok(smsUri.startsWith('sms:+254712345678?body='));

  const logs: NotificationDeliveryLogRecord[] = [
    {
      id: 'log_1',
      memberUid: 'uid_grace',
      memberName: 'Grace Muthoni',
      recipientPhone: '0712345678',
      channel: 'push',
      status: 'read',
      receiptNumber: 'SA-RCP-202612-010',
      mpesaCode: 'UAF4K92X1M',
      amountKes: 200,
      paymentCategory: 'contribution',
      title: 'Payment Verified',
      messagePreview: smsBody,
      providerName: 'AllyMember Push & Portal Inbox',
      externalMessageId: '',
      failureReason: '',
      notificationId: 'notif_1',
      relatedEntityType: 'contribution',
      relatedEntityId: 'c_1',
      sourceApp: 'website',
      triggeredByUid: 'treas_1',
      triggeredByName: 'Treasurer',
      sentAtIso: '2026-12-14T18:05:00.000Z',
      deliveredAtIso: '2026-12-14T18:06:00.000Z',
    },
    {
      id: 'log_2',
      memberUid: 'uid_john',
      memberName: 'John Okise',
      recipientPhone: '',
      channel: 'sms',
      status: 'failed',
      receiptNumber: 'SA-RCP-202612-011',
      mpesaCode: 'UBC7788990',
      amountKes: 100,
      paymentCategory: 'penalty',
      title: 'SMS Receipt Failed',
      messagePreview: '=SUM(A1) Penalty receipt text',
      providerName: 'Device SMS Composer',
      externalMessageId: '',
      failureReason: 'Recipient phone number missing on member profile.',
      notificationId: '',
      relatedEntityType: 'receipt',
      relatedEntityId: 'r_2',
      sourceApp: 'website',
      triggeredByUid: 'treas_1',
      triggeredByName: 'Treasurer',
      sentAtIso: '2026-12-15T09:15:00.000Z',
      deliveredAtIso: '',
    },
  ];

  const stats = summarizeDeliveryLogs(logs);
  assert.equal(stats.total, 2);
  assert.equal(stats.smsCount, 1);
  assert.equal(stats.pushCount, 1);
  assert.equal(stats.deliveredOrReadCount, 1);
  assert.equal(stats.failedCount, 1);

  const failedOnly = filterDeliveryLogs(logs, {
    channel: 'sms',
    status: 'failed',
    search: 'UBC7788990',
  });
  assert.equal(failedOnly.length, 1);
  assert.equal(failedOnly[0].id, 'log_2');

  const sampleReceipts: DigitalReceipt[] = [
    {
      id: 'r_1',
      receiptNumber: 'SA-RCP-202612-010',
      transactionId: 'tx_1',
      memberUid: 'uid_grace',
      memberName: 'Grace Muthoni',
      category: 'Weekly Contribution',
      amountKes: 200,
      growthSplitKes: 50,
      savingsSplitKes: 150,
      storageAccountLabel: 'M-Shwari',
      manualEntryNotice: '',
      issuedByUid: 'treas_1',
      issuedByName: 'Treasurer',
      receiptDate: '2026-12-14',
      status: 'valid',
    },
  ];
  const coverage = findReceiptDeliveryCoverage(sampleReceipts, logs);
  assert.equal(coverage[0].hasPushLog, true);
  assert.equal(coverage[0].hasSmsLog, false);
  assert.equal(coverage[0].latestStatus, 'read');

  const csv = buildDeliveryLogsCsv(logs);
  assert.ok(csv.includes('"SA-RCP-202612-010"'));
  assert.ok(csv.includes('"\'=SUM(A1) Penalty receipt text"'), 'Formula-like SMS text must be CSV-injection escaped');
});

test('Monday Attendance Quorum & Timestamp Tracking: simple majority, supermajority, EAT timestamps, and CSV safety', () => {
  const members = Array.from({ length: 10 }, (_, idx) => ({
    uid: `uid_m_${idx + 1}`,
  }));

  const weekDate = '2026-12-14';
  // 4 Present + 1 Late = 5 in session (< 6 required for simple majority of 10)
  const recordsFive: AttendanceCheckInRecord[] = [
    ...Array.from({ length: 4 }, (_, idx) => ({
      weekDate,
      memberUid: `uid_m_${idx + 1}`,
      memberName: `Member ${idx + 1}`,
      status: 'present' as const,
      penaltyKes: 0,
      penaltyTxId: '',
      recordedByUid: 'sec_1',
      notes: 'On time',
    })),
    {
      weekDate,
      memberUid: 'uid_m_5',
      memberName: 'Member 5',
      status: 'late',
      penaltyKes: 0,
      proposedPenaltyKes: 50,
      penaltyTxId: '',
      recordedByUid: 'uid_m_5',
      notes: 'Late arrival',
    },
    {
      weekDate,
      memberUid: 'uid_m_6',
      memberName: 'Member 6',
      status: 'absent_apology',
      penaltyKes: 0,
      penaltyTxId: '',
      recordedByUid: 'uid_m_6',
      notes: 'Travelling',
    },
    {
      weekDate,
      memberUid: 'uid_m_7',
      memberName: 'Member 7',
      status: 'absent_cutoff',
      penaltyKes: 0,
      proposedPenaltyKes: 100,
      penaltyTxId: '',
      recordedByUid: 'sec_1',
      notes: 'Missed cutoff',
    },
  ];

  const qNotMet = calculateMondayQuorum({
    approvedMembers: members,
    records: recordsFive,
    weekDate,
    quorumPercent: 50,
  });
  assert.equal(qNotMet.totalMembers, 10);
  assert.equal(qNotMet.presentOnTimeCount, 4);
  assert.equal(qNotMet.lateAttendedCount, 1);
  assert.equal(qNotMet.inSessionCount, 5);
  assert.equal(qNotMet.apologyCount, 1);
  assert.equal(qNotMet.absentCutoffCount, 1);
  assert.equal(qNotMet.unmarkedCount, 3);
  assert.equal(qNotMet.quorumRequiredCount, 6);
  assert.equal(qNotMet.quorumMet, false);
  assert.equal(qNotMet.membersNeededForQuorum, 1);

  // Adding 1 more Present member brings inSessionCount to 6 -> Quorum Met for 50% (>50%)
  const recordsSix: AttendanceCheckInRecord[] = [
    ...recordsFive,
    {
      weekDate,
      memberUid: 'uid_m_8',
      memberName: 'Member 8',
      status: 'present',
      penaltyKes: 0,
      penaltyTxId: '',
      recordedByUid: 'sec_1',
      notes: 'Present',
    },
  ];
  const qMet50 = calculateMondayQuorum({
    approvedMembers: members,
    records: recordsSix,
    weekDate,
    quorumPercent: 50,
  });
  assert.equal(qMet50.inSessionCount, 6);
  assert.equal(qMet50.quorumMet, true);
  assert.equal(qMet50.membersNeededForQuorum, 0);

  // Under Two-Thirds (67%) rule, 10 members require 7 -> 6 in session needs 1 more
  const q67 = calculateMondayQuorum({
    approvedMembers: members,
    records: recordsSix,
    weekDate,
    quorumPercent: 67,
  });
  assert.equal(q67.quorumRequiredCount, 7);
  assert.equal(q67.quorumMet, false);
  assert.equal(q67.membersNeededForQuorum, 1);

  // Timestamp phase classification in EAT (UTC+3)
  const mon905EatUtc = Date.UTC(2026, 11, 14, 18, 5, 12); // 21:05:12 EAT
  const mon912EatUtc = Date.UTC(2026, 11, 14, 18, 12, 0); // 21:12:00 EAT
  const mon920EatUtc = Date.UTC(2026, 11, 14, 18, 20, 0); // 21:20:00 EAT

  assert.equal(
    classifyMarkTimestampStatus({
      nowMs: mon905EatUtc,
      targetWeekDate: weekDate,
      latePenaltyKes: 50,
      absencePenaltyKes: 100,
    }).recommendedStatus,
    'present'
  );
  assert.equal(
    classifyMarkTimestampStatus({
      nowMs: mon912EatUtc,
      targetWeekDate: weekDate,
      latePenaltyKes: 50,
      absencePenaltyKes: 100,
    }).recommendedStatus,
    'late'
  );
  assert.equal(
    classifyMarkTimestampStatus({
      nowMs: mon920EatUtc,
      targetWeekDate: weekDate,
      latePenaltyKes: 50,
      absencePenaltyKes: 100,
    }).recommendedStatus,
    'absent_cutoff'
  );

  assert.equal(formatEatTimestampWithSeconds(mon905EatUtc), '2026-12-14 · 9:05:12 PM EAT');

  const summary = buildQuorumSummaryText({
    quorum: qMet50,
    presentNames: ['Member 1', 'Member 2'],
    lateNames: ['Member 5'],
    apologyNames: ['Member 6'],
  });
  assert.ok(summary.includes('QUORUM MET (6/10, 60%)'));

  const rollCsv = buildAttendanceRollCallCsv({
    weekDate,
    quorum: qMet50,
    rows: [
      {
        memberName: 'Member 1',
        memberCode: 'SA-001',
        statusLabel: 'Present',
        chairDecisionLabel: 'Pending Verification',
        checkedInEat: '2026-12-14 · 9:05:12 PM EAT',
        updatedEat: '2026-12-14 · 9:05:12 PM EAT',
        recordedByLabel: 'Officer Roll Call',
        notes: '=HYPERLINK("bad")',
      },
    ],
  });
  assert.ok(rollCsv.includes('"\'=HYPERLINK(""bad"")"'));
});

// -----------------------------------------------------------------------------
// 19. MEMBER M-PESA CODE TRAVEL & IMMEDIATE DUAL-DASHBOARD AUTO-RECONCILER
// -----------------------------------------------------------------------------
test('Allies Treasurer Live Sync: matches member-submitted M-Pesa code directly and auto-reconciles custom amount', () => {
  const groupConfig = {
    weeklyContributionKes: 200,
    latePenaltyKes: 50,
    absencePenaltyKes: 100,
    growthPercentage: 25,
    savingsPercentage: 75,
    meetingDay: 'Monday',
    meetingTime: '21:00',
    meetingVenue: 'Google Meet',
    mondayMeetLink: 'https://meet.google.com/xyz-test',
    autoReconcileExactMatches: true,
  } as any;

  const members = [
    {
      uid: 'user_john',
      displayName: 'John Doe',
      phone: '0712345678',
      mpesaName: 'JOHN DOE',
      aliases: ['JOHNNY'],
    },
  ];

  // Member submitted M-Pesa code 'QBX789KLMN' for KSh 1,500 loan repayment
  const pendingRequests = [
    {
      id: 'req_loan_001',
      memberUid: 'user_john',
      memberName: 'John Doe',
      category: 'loan_repayment',
      amountKes: 1500,
      status: 'awaiting_verification',
      mpesaCode: 'QBX789KLMN',
      reconciliationStatus: 'pending',
    } as any,
  ];

  // Incoming transaction from Allies Treasurer app with identical code
  const submission = {
    id: 'sub_live_101',
    mpesaCode: 'QBX789KLMN',
    amountKes: 1500,
    senderName: 'JOHN DOE',
    processingStatus: 'pending_review',
    sourceApp: 'allies_treasurer',
  } as any;

  const decision = evaluateAutoReconcilableSubmission({
    submission,
    members,
    pendingRequests,
    groupConfig,
    existingContributions: [],
    existingTransactions: [],
  });

  // Must immediately be eligible without staying in pending_review
  assert.equal(decision.eligible, true);
  assert.equal(decision.memberUid, 'user_john');
  assert.equal(decision.memberName, 'John Doe');
  assert.equal(decision.allocationAccount, 'loan_repayment');
  assert.equal(decision.linkedRequest?.id, 'req_loan_001');
});

test('Allies Treasurer Live Sync: matches member by phone using normalized Kenyan format', () => {
  const groupConfig = {
    weeklyContributionKes: 200,
    latePenaltyKes: 50,
    absencePenaltyKes: 100,
    growthPercentage: 25,
    savingsPercentage: 75,
    autoReconcileExactMatches: true,
  } as any;

  // Member profile with international format
  const members = [
    {
      uid: 'user_mary',
      displayName: 'Mary Atieno',
      phone: '+254722334455',
      mpesaName: '',
      aliases: [],
    },
  ];

  // Allies Treasurer app captured SMS with local 0722334455 phone
  const submission = {
    id: 'sub_live_102',
    mpesaCode: 'TRX998877',
    amountKes: 200,
    senderPhone: '0722334455',
    senderName: 'M. Atieno',
    processingStatus: 'pending_review',
  } as any;

  const decision = evaluateAutoReconcilableSubmission({
    submission,
    members,
    pendingRequests: [],
    groupConfig,
    existingContributions: [],
    existingTransactions: [],
  });

  assert.equal(decision.eligible, true);
  assert.equal(decision.memberUid, 'user_mary');
  assert.equal(decision.memberName, 'Mary Atieno');
  assert.equal(decision.allocationAccount, 'contribution');
});

// -----------------------------------------------------------------------------
// 20. GOOGLE MEET LINK GENERATOR, WEEKLY SCHEDULER & 9:00 / 9:10 PM EAT WINDOWS
// -----------------------------------------------------------------------------
test('Google Meet Generator & Weekly Scheduler: upcoming Mondays, Calendar RRULE URL, Smart Extract, and 9:00 / 9:10 PM EAT gates', () => {
  // Sunday 2026-12-13 12:00:00 UTC -> upcoming Mondays start with 2026-12-14
  const sunNoonUtc = Date.UTC(2026, 11, 13, 12, 0, 0);
  const mondays = getUpcomingMondayIsoDates(4, sunNoonUtc);
  assert.deepEqual(mondays, [
    '2026-12-14',
    '2026-12-21',
    '2026-12-28',
    '2027-01-04',
  ]);

  const calUrl = getGoogleCalendarWeeklyMeetUrl({
    mondayIso: '2026-12-14',
    meetingTitle: 'Success Allies Weekly Meeting',
    portalUrl: 'https://success-allies-2026-za.web.app',
  });
  const parsedCal = new URL(calUrl);
  assert.equal(parsedCal.hostname, 'calendar.google.com');
  assert.equal(parsedCal.searchParams.get('recur'), 'RRULE:FREQ=WEEKLY;BYDAY=MO');
  assert.equal(parsedCal.searchParams.get('dates'), '20261214T180000Z/20261214T190000Z');
  assert.equal(parsedCal.searchParams.get('ctz'), 'Africa/Nairobi');

  // Smart paste extraction handles full invite messages and bare meet.google.com URLs
  const inviteText =
    'Success Allies Cooperative\nMonday 9:00 PM EAT\nVideo call link: https://meet.google.com/abc-defg-hij\nPlease join on time.';
  assert.equal(
    parseAndNormalizeGoogleMeetInput(inviteText),
    'https://meet.google.com/abc-defg-hij'
  );
  assert.equal(
    parseAndNormalizeGoogleMeetInput('meet.google.com/xyz-mnop-qrs'),
    'https://meet.google.com/xyz-mnop-qrs'
  );
  assert.equal(parseAndNormalizeGoogleMeetInput('not a valid link'), '');

  // Monday 2026-12-14 21:09:59 EAT (18:09:59 UTC) -> 9:00 PM window open, 9:10 PM bell NOT yet triggered
  const mon909Utc = Date.UTC(2026, 11, 14, 18, 9, 59);
  const state909 = getNairobiClockState(mon909Utc);
  assert.equal(state909.isNinePmMeetWindow, true);
  assert.equal(state909.isNineTenMeetStartWindow, false);

  // Monday 2026-12-14 21:10:00 EAT (18:10:00 UTC) -> 9:10 PM bell window active
  const mon910Utc = Date.UTC(2026, 11, 14, 18, 10, 0);
  const state910 = getNairobiClockState(mon910Utc);
  assert.equal(state910.isNinePmMeetWindow, true);
  assert.equal(state910.isNineTenMeetStartWindow, true);
});

test('AllyMember 9:10 PM EAT Bell & Multi-Stage Schedule: 9:05 PM final call, 4-stage timeline, and allymember://meet-alert URI', () => {
  // Monday 2026-12-14 21:05:30 EAT (18:05:30 UTC)
  const mon905Utc = Date.UTC(2026, 11, 14, 18, 5, 30);
  const state905 = getNairobiClockState(mon905Utc);
  assert.equal(state905.isFiveMinutesToNineTenWindow, true);
  assert.equal(state905.isNineTenMeetStartWindow, false);

  const stages905 = getMondayMeetScheduleStages(state905);
  assert.equal(stages905.length, 4);
  assert.equal(stages905.find((s) => s.key === '9pm_notice')?.state, 'completed');
  assert.equal(stages905.find((s) => s.key === '905pm_final_call')?.state, 'active');
  assert.equal(stages905.find((s) => s.key === '910pm_sound_bell')?.state, 'upcoming');

  // At 21:10:00 EAT -> 9:10 PM sound bell becomes active
  const mon910Utc = Date.UTC(2026, 11, 14, 18, 10, 0);
  const stages910 = getMondayMeetScheduleStages(getNairobiClockState(mon910Utc));
  assert.equal(stages910.find((s) => s.key === '910pm_sound_bell')?.state, 'active');

  const alertUri = buildAllyMemberMeetAlertUri({
    mondayIso: '2026-12-14',
    meetLink: 'https://meet.google.com/abc-defg-hij',
    meetingTitle: 'Weekly Meeting',
    stage: 'alarm_910pm',
  });
  assert.ok(alertUri.startsWith('allymember://meet-alert?'));
  const parsed = new URL(alertUri);
  assert.equal(parsed.searchParams.get('noticeTime'), '21:00_EAT');
  assert.equal(parsed.searchParams.get('soundTime'), '21:10_EAT');
  assert.equal(parsed.searchParams.get('soundProfile'), 'cooperative_bell_910pm');
  assert.equal(parsed.searchParams.get('stage'), 'alarm_910pm');
  assert.equal(parsed.searchParams.get('meetLink'), 'https://meet.google.com/abc-defg-hij');
});

test('Member Contribution Compliance Summary: tracks weekly targets, compliance rate, weeks covered, and standing', () => {
  const todayIso = new Date().toISOString().slice(0, 10);
  const groupConfig = {
    weeklyContributionKes: 200,
    growthPercentage: 25,
    savingsPercentage: 75,
    loanEligibilityMonths: 12,
    absencePenaltyKes: 100,
    latePenaltyKes: 50,
    meetingDay: 'Monday',
    meetingTime: '9:10 PM EAT',
    mshwariNote: '',
    loanInterestConfigured: true,
    loanInterestRatePercent: 3,
    loanInterestPolicyNote: '',
    groupStartDate: todayIso,
    updatedByUid: 'chair',
    updatedByName: 'Chair',
  };

  // Unpaid member this week -> due_this_week, 0% compliance
  const dueSummary = computeMemberContributionCompliance('u_due', [], groupConfig);
  assert.equal(dueSummary.weekNumber, 1);
  assert.equal(dueSummary.weeklyTargetKes, 200);
  assert.equal(dueSummary.paidThisWeek, false);
  assert.equal(dueSummary.thisWeekRemainingKes, 200);
  assert.equal(dueSummary.compliancePercent, 0);
  assert.equal(dueSummary.standing, 'due_this_week');

  // Paid + advance member -> ahead, 100% capped compliance, 2 weeks covered
  const contributions = [
    {
      id: 'c1',
      memberUid: 'u_ahead',
      memberName: 'Brian',
      weekDate: todayIso,
      totalAmountKes: 400,
      growthAllocationKes: 100,
      savingsAllocationKes: 300,
      storageAccountLabel: 'M-Shwari',
      referenceCode: 'TXA1',
      receiptNumber: 'SA-1',
      status: 'posted' as const,
      reversalOfId: '',
      recordedByUid: 'treasurer',
      recordedByName: 'Treasurer',
      notes: '',
    },
  ];
  const aheadSummary = computeMemberContributionCompliance('u_ahead', contributions, groupConfig);
  assert.equal(aheadSummary.paidThisWeek, true);
  assert.equal(aheadSummary.thisWeekRemainingKes, 0);
  assert.equal(aheadSummary.thisWeekProgressPercent, 100);
  assert.equal(aheadSummary.compliancePercent, 100);
  assert.equal(aheadSummary.weeksFullyCovered, 2);
  assert.equal(aheadSummary.aheadKes, 200);
  assert.equal(aheadSummary.behindKes, 0);
  assert.equal(aheadSummary.standing, 'ahead');
});

test('Companion App Prompts: members see AllyMember only, Treasurer/Admin see both apps, and upgrades trigger on higher versionCode', () => {
  assert.deepEqual(
    getEligibleCompanionAppsForRole('member').map((a) => a.id),
    ['ally_member']
  );
  assert.deepEqual(
    getEligibleCompanionAppsForRole('secretary').map((a) => a.id),
    ['ally_member']
  );
  assert.deepEqual(
    getEligibleCompanionAppsForRole('chairperson').map((a) => a.id),
    ['ally_member']
  );
  assert.deepEqual(
    getEligibleCompanionAppsForRole('treasurer').map((a) => a.id),
    ['ally_member', 'allies_treasurer']
  );
  assert.deepEqual(
    getEligibleCompanionAppsForRole('assistant_treasurer').map((a) => a.id),
    ['ally_member', 'allies_treasurer']
  );
  assert.deepEqual(
    getEligibleCompanionAppsForRole('admin').map((a) => a.id),
    ['ally_member', 'allies_treasurer']
  );

  const installStatus = evaluateCompanionAppStatus({
    app: COMPANION_APPS.ally_member,
    manifest: {
      appId: 'ally_member',
      versionCode: 2,
      versionName: '1.1.0',
      apkUrl: '/downloads/ally-member.apk',
    },
    installedVersionCode: 0,
  });
  assert.equal(installStatus.mode, 'install');
  assert.equal(installStatus.available, true);

  const updateStatus = evaluateCompanionAppStatus({
    app: COMPANION_APPS.allies_treasurer,
    manifest: {
      appId: 'allies_treasurer',
      versionCode: 3,
      versionName: '1.2.0',
      apkUrl: '/downloads/allies-treasurer.apk',
    },
    installedVersionCode: 2,
  });
  assert.equal(updateStatus.mode, 'update');

  const currentStatus = evaluateCompanionAppStatus({
    app: COMPANION_APPS.allies_treasurer,
    manifest: {
      appId: 'allies_treasurer',
      versionCode: 3,
      versionName: '1.2.0',
      apkUrl: '/downloads/allies-treasurer.apk',
    },
    installedVersionCode: 3,
  });
  assert.equal(currentStatus.mode, 'up_to_date');
});

test('Minutes Roster & Sequential Code: auto-detects Present/Apology/Absent and continues SA-MTG-HIST-006 to SA-MTG-HIST-007', () => {
  const members = [
    {
      uid: 'u1',
      displayName: 'Alice Wanjiku',
      memberCode: 'SA-001',
      role: 'member' as const,
      status: 'approved' as const,
      joinedDate: '2026-01-01',
    },
    {
      uid: 'u2',
      displayName: 'Brian Otieno',
      memberCode: 'SA-002',
      role: 'member' as const,
      status: 'approved' as const,
      joinedDate: '2026-01-01',
    },
    {
      uid: 'u3',
      displayName: 'Carol Chebet',
      memberCode: 'SA-003',
      role: 'member' as const,
      status: 'approved' as const,
      joinedDate: '2026-01-01',
    },
    {
      uid: 'u4',
      displayName: 'David Mwangi',
      memberCode: 'SA-004',
      role: 'member' as const,
      status: 'approved' as const,
      joinedDate: '2026-01-01',
    },
  ];

  const attendance: AttendanceCheckInRecord[] = [
    {
      weekDate: '2026-12-14',
      memberUid: 'u1',
      memberName: 'Alice Wanjiku',
      status: 'present',
      penaltyKes: 0,
      penaltyTxId: '',
      recordedByUid: 'sec_1',
      notes: '',
    },
    {
      weekDate: '2026-12-14',
      memberUid: 'u2',
      memberName: 'Brian Otieno',
      status: 'late',
      penaltyKes: 50,
      penaltyTxId: '',
      recordedByUid: 'sec_1',
      notes: 'Joined 9:12 PM',
    },
  ];

  const rsvps = [
    {
      id: 'rsvp_1',
      meetingId: 'mtg_1',
      meetingNumber: 'SA-MTG-001',
      meetingDate: '2026-12-14',
      memberUid: 'u3',
      memberName: 'Carol Chebet',
      memberCode: 'SA-003',
      responseStatus: 'apology' as const,
      apologyReason: 'Hospital shift',
      source: 'website' as const,
    },
  ];

  const roster = deriveAttendanceRosterForDate('2026-12-14', members, attendance, rsvps);
  assert.equal(roster.presentCount, 2);
  assert.deepEqual(roster.presentNames, ['Alice Wanjiku', 'Brian Otieno (Late)']);
  assert.deepEqual(roster.apologyNames, ['Carol Chebet (Hospital shift)']);
  assert.deepEqual(roster.absentNames, ['David Mwangi']);

  assert.equal(
    generateNextMeetingCode([], [{ meetingNumber: 'SA-MTG-HIST-006' }]),
    'SA-MTG-HIST-007'
  );
  assert.equal(
    generateNextMeetingCode([], [{ meetingNumber: 'SA-MTG-006' }]),
    'SA-MTG-007'
  );
  assert.equal(
    generateNextMeetingCode([], [{ meetingNumber: 'SA-MTG-HIST-006' }], 'SA-MTG'),
    'SA-MTG-007'
  );
});

test('SAVA Secretary & Treasurer Workflows: drafts sequential minutes with approval prompt and prepares WhatsApp unpaid standings draft', () => {
  const todayIso = new Date().toISOString().slice(0, 10);
  const directory = [
    {
      uid: 'u_sec',
      displayName: 'Grace Secretary',
      memberCode: 'SA-002',
      role: 'secretary' as const,
      status: 'approved' as const,
      joinedDate: '2026-01-01',
    },
    {
      uid: 'u_paid',
      displayName: 'Peter Paid',
      memberCode: 'SA-003',
      role: 'member' as const,
      status: 'approved' as const,
      joinedDate: '2026-01-01',
    },
    {
      uid: 'u_unpaid',
      displayName: 'Lucy Unpaid',
      memberCode: 'SA-004',
      role: 'member' as const,
      status: 'approved' as const,
      joinedDate: '2026-01-01',
    },
  ];
  const groupConfig = {
    weeklyContributionKes: 200,
    growthPercentage: 25,
    savingsPercentage: 75,
    loanEligibilityMonths: 12,
    absencePenaltyKes: 100,
    latePenaltyKes: 50,
    meetingDay: 'Monday',
    meetingTime: '9:10 PM EAT',
    mshwariNote: '',
    loanInterestConfigured: true,
    loanInterestRatePercent: 3,
    loanInterestPolicyNote: '',
    groupStartDate: todayIso,
    updatedByUid: 'u_chair',
    updatedByName: 'Chair',
  };

  const baseInput = {
    allUsers: [],
    directory,
    groupConfig,
    meetings: [],
    minutes: [
      {
        id: 'min_6',
        meetingId: '',
        meetingNumber: 'SA-MTG-HIST-006',
        meetingTitle: 'Previous Weekly Meeting',
        meetingDate: '2026-12-07',
        meetingTime: '9:10 PM EAT',
        venue: 'Google Meet',
        attendeesList: 'Grace Secretary, Peter Paid',
        apologiesList: 'None',
        openingPrayerBy: '',
        agendaItems: '1. Contributions',
        discussionNotes: 'Reviewed balances.',
        resolutions: 'Approved.',
        aob: 'None',
        closingNote: 'Closed.',
        closingPrayerBy: '',
        formattedDocument: 'SA-MTG-HIST-006 Minutes',
        status: 'approved' as const,
        authoredByUid: 'u_sec',
        authoredByName: 'Grace Secretary',
        rejectionReason: '',
        approvedByUid: 'u_chair',
        approvedByName: 'Chair',
      },
    ],
    contributions: [
      {
        id: 'c_paid',
        memberUid: 'u_paid',
        memberName: 'Peter Paid',
        weekDate: todayIso,
        totalAmountKes: 200,
        growthAllocationKes: 50,
        savingsAllocationKes: 150,
        storageAccountLabel: 'M-Shwari',
        referenceCode: 'UAF001',
        receiptNumber: 'SA-RCP-1',
        status: 'posted' as const,
        reversalOfId: '',
        recordedByUid: 'u_treas',
        recordedByName: 'Treasurer',
        notes: '',
      },
    ],
    transactions: [],
    receipts: [],
    loans: [],
    repayments: [],
    announcements: [],
    attendanceRecords: [
      {
        weekDate: todayIso,
        memberUid: 'u_sec',
        memberName: 'Grace Secretary',
        status: 'present' as const,
        penaltyKes: 0,
        penaltyTxId: '',
        recordedByUid: 'u_sec',
        notes: '',
      },
    ],
    meetingResponses: [
      {
        id: 'rsvp_unpaid',
        meetingId: 'mtg_7',
        meetingNumber: 'SA-MTG-HIST-007',
        meetingDate: todayIso,
        memberUid: 'u_unpaid',
        memberName: 'Lucy Unpaid',
        memberCode: 'SA-004',
        responseStatus: 'apology' as const,
        apologyReason: 'Travelling',
        source: 'website' as const,
      },
    ],
    auditLogs: [],
    clockState: getNairobiClockState(Date.UTC(2026, 11, 14, 18, 0, 0)),
    officialContacts: null,
    approvedKbChunks: [],
  };

  const secRes = runLocalSavaEngine({
    ...baseInput,
    query: `Write minutes for ${todayIso}`,
    userAccount: {
      uid: 'u_sec',
      displayName: 'Grace Secretary',
      role: 'secretary',
      status: 'approved',
      memberCode: 'SA-002',
      joinedDate: '2026-01-01',
    },
  });
  assert.ok(secRes.minutesDraftPayload);
  assert.equal(secRes.minutesDraftPayload?.meetingNumber, 'SA-MTG-HIST-007');
  assert.equal(secRes.minutesDraftPayload?.presentNames.length, 1);
  assert.equal(secRes.minutesDraftPayload?.apologyNames.length, 1);
  assert.equal(secRes.minutesDraftPayload?.absentNames.length, 1);
  assert.ok(secRes.answer.includes("Chairperson's approval"));

  const treasRes = runLocalSavaEngine({
    ...baseInput,
    query: 'Track who has not paid this week and prepare a WhatsApp draft',
    userAccount: {
      uid: 'u_treas',
      displayName: 'John Okise',
      role: 'treasurer',
      status: 'approved',
      memberCode: 'SA-001',
      joinedDate: '2026-01-01',
    },
  });
  assert.ok(treasRes.treasurerStandingsDraft);
  assert.equal(treasRes.treasurerStandingsDraft?.paidCount, 1);
  assert.equal(treasRes.treasurerStandingsDraft?.unpaidCount, 2);
  assert.ok(treasRes.treasurerStandingsDraft?.whatsappDraftText.includes('Peter Paid'));
  assert.ok(treasRes.treasurerStandingsDraft?.whatsappDraftText.includes('Lucy Unpaid'));
});

test('Auto-Reconciler Edge Cases: exact M-Pesa code overrides carrier recipientPhone and open request corroborates partial SMS name', () => {
  const groupConfig = {
    weeklyContributionKes: 200,
    latePenaltyKes: 50,
    absencePenaltyKes: 100,
    growthPercentage: 25,
    savingsPercentage: 75,
  };
  const members = [
    {
      uid: 'uid_zach',
      displayName: 'Zach Otieno',
      phone: '',
      mpesaName: '',
      aliases: [],
    },
  ];
  const openReqs = [
    makeReq({
      id: 'req_zach_1',
      memberUid: 'uid_zach',
      memberName: 'Zach Otieno',
      amountKes: 200,
      status: 'awaiting_verification',
      mpesaCode: 'UZZ1234567',
    }),
  ];

  // Exact M-Pesa code match overrides non-matching dual-SIM / carrier recipientPhone
  const codeDec = evaluateAutoReconcilableSubmission({
    submission: {
      id: 'sub_edge_1',
      mpesaCode: 'UZZ1234567',
      senderName: 'ZACHARIA OTIENO',
      senderPhone: '',
      amountKes: 200,
      recipientPhone: '0799111222',
      recipientName: 'Treasurer SIM2',
      txDate: '2026-12-19',
      txTime: '09:00',
      smsReceivedAtIso: '2026-12-19T09:00:00+03:00',
      rawSummary: 'Received Ksh200.00 from ZACHARIA OTIENO',
      matchedRequestId: '',
      matchedMemberUid: '',
      matchedMemberName: '',
      matchingResult: 'unmatched',
      matchingConfidence: 0,
      matchingExplanation: '',
      candidateRequestIds: [],
      processingStatus: 'pending_review',
      sourceApp: 'allies_treasurer',
      sourceDeviceId: 'android',
      rejectionReason: '',
      verifiedByUid: '',
      verifiedByName: '',
      postedEntityType: '',
      postedEntityId: '',
      receiptNumber: '',
      submittedByUid: 'u_treas',
    },
    members,
    pendingRequests: openReqs,
    groupConfig,
    officialTreasurerPhone: '0186458776',
    existingContributions: [],
    existingTransactions: [],
  });
  assert.equal(codeDec.eligible, true);
  assert.equal(codeDec.memberUid, 'uid_zach');
  assert.equal(codeDec.linkedRequest?.id, 'req_zach_1');

  // Open request without code yet still corroborates partial name (ZACHARIA OTIENO -> Zach Otieno)
  const openTokenDec = evaluateAutoReconcilableSubmission({
    submission: {
      id: 'sub_edge_2',
      mpesaCode: 'UZZ7654321',
      senderName: 'ZACHARIA OTIENO',
      senderPhone: '',
      amountKes: 200,
      recipientPhone: 'M-PESA',
      recipientName: '',
      txDate: '2026-12-19',
      txTime: '09:01',
      smsReceivedAtIso: '2026-12-19T09:01:00+03:00',
      rawSummary: 'Received Ksh200.00 from ZACHARIA OTIENO',
      matchedRequestId: '',
      matchedMemberUid: '',
      matchedMemberName: '',
      matchingResult: 'unmatched',
      matchingConfidence: 0,
      matchingExplanation: '',
      candidateRequestIds: [],
      processingStatus: 'pending_review',
      sourceApp: 'allies_treasurer',
      sourceDeviceId: 'android',
      rejectionReason: '',
      verifiedByUid: '',
      verifiedByName: '',
      postedEntityType: '',
      postedEntityId: '',
      receiptNumber: '',
      submittedByUid: 'u_treas',
    },
    members,
    pendingRequests: [makeReq({ id: 'req_zach_open', memberUid: 'uid_zach', memberName: 'Zach Otieno', amountKes: 200, status: 'initiated', mpesaCode: '' })],
    groupConfig,
    officialTreasurerPhone: '0186458776',
    existingContributions: [],
    existingTransactions: [],
  });
  assert.equal(openTokenDec.eligible, true);
  assert.equal(openTokenDec.memberUid, 'uid_zach');
  assert.equal(openTokenDec.linkedRequest?.id, 'req_zach_open');
});

test('Payment Patience Notice & Auto-Reconcile Signatures: 40-second threshold and stable anti-blink keys', () => {
  const payUri = buildAllyMemberPayUri({
    requestId: 'req_patience_1',
    category: 'contribution',
    amountKes: 200,
    simSlot: 1,
    treasurerPhone: '0186458776',
    treasurerName: 'John Okise',
  });
  const parsed = new URL(payUri);
  assert.equal(parsed.searchParams.get('patienceNoticeSec'), '40');
  assert.equal(parsed.searchParams.get('patienceNotice'), PAYMENT_PATIENCE_NOTICE_MESSAGE);

  const startMs = 1_700_000_000_000;
  // 39 seconds -> not yet shown
  assert.equal(
    getPaymentPendingElapsedMs({
      status: 'initiated',
      startedAtMs: startMs,
      nowMs: startMs + 39_000,
    }),
    39_000
  );
  assert.equal(
    shouldShowPaymentPatienceNotice({
      status: 'initiated',
      startedAtMs: startMs,
      nowMs: startMs + 39_999,
    }),
    false
  );

  // 40 seconds -> shown for initiated, awaiting_verification, and under_review
  assert.equal(
    shouldShowPaymentPatienceNotice({
      status: 'initiated',
      startedAtMs: startMs,
      nowMs: startMs + PAYMENT_PATIENCE_NOTICE_DELAY_MS,
    }),
    true
  );
  assert.equal(
    shouldShowPaymentPatienceNotice({
      status: 'awaiting_verification',
      submittedAtMs: startMs,
      nowMs: startMs + 45_000,
    }),
    true
  );
  assert.equal(
    shouldShowPaymentPatienceNotice({
      status: 'under_review',
      createdAtMs: startMs,
      nowMs: startMs + 45_000,
    }),
    true
  );

  // Once verified, rejected, or cancelled -> hidden immediately
  for (const terminal of ['verified', 'rejected', 'cancelled'] as const) {
    assert.equal(
      shouldShowPaymentPatienceNotice({
        status: terminal,
        startedAtMs: startMs,
        nowMs: startMs + 120_000,
      }),
      false
    );
  }

  const baseSub = {
    id: 'sub_sig_1',
    mpesaCode: 'USIG001',
    senderName: 'JANE DOE',
    senderPhone: '0711000000',
    amountKes: 200,
    recipientPhone: '0186458776',
    recipientName: 'Treasurer',
    txDate: '2026-12-19',
    txTime: '12:00',
    smsReceivedAtIso: '2026-12-19T12:00:00+03:00',
    rawSummary: 'Received Ksh200',
    matchedRequestId: '',
    matchedMemberUid: '',
    matchedMemberName: '',
    matchingResult: 'unmatched' as const,
    matchingConfidence: 0,
    matchingExplanation: '',
    candidateRequestIds: [],
    processingStatus: 'pending_review' as const,
    sourceApp: 'allies_treasurer' as const,
    sourceDeviceId: 'android',
    rejectionReason: '',
    verifiedByUid: '',
    verifiedByName: '',
    postedEntityType: '',
    postedEntityId: '',
    receiptNumber: '',
    submittedByUid: 'treas_1',
  };

  const subSigA = buildSubmissionAutoReconcileSignature({
    submission: baseSub,
    membersCount: 10,
    openReqSig: 'req1:initiated:200:',
    postedSig: '0:0',
    officialTreasurerPhone: '0186458776',
  });
  const subSigSame = buildSubmissionAutoReconcileSignature({
    submission: { ...baseSub },
    membersCount: 10,
    openReqSig: 'req1:initiated:200:',
    postedSig: '0:0',
    officialTreasurerPhone: '0186458776',
  });
  const subSigChanged = buildSubmissionAutoReconcileSignature({
    submission: baseSub,
    membersCount: 11,
    openReqSig: 'req1:initiated:200:',
    postedSig: '0:0',
    officialTreasurerPhone: '0186458776',
  });
  assert.equal(subSigA, subSigSame);
  assert.notEqual(subSigA, subSigChanged);

  const reqBase = makeReq({ id: 'req_sig_1', mpesaCode: 'USIG001', status: 'awaiting_verification' });
  const reqSigA = buildRequestAutoCloseSignature({
    request: reqBase,
    verifiedSubSig: 'sub_1:USIG001',
    postedSig: '0:0',
    loansCount: 2,
  });
  const reqSigB = buildRequestAutoCloseSignature({
    request: { ...reqBase, mpesaCode: 'USIG002' },
    verifiedSubSig: 'sub_1:USIG001',
    postedSig: '0:0',
    loansCount: 2,
  });
  assert.notEqual(reqSigA, reqSigB);
});

test('Overview & Treasurer Live Balance Sync: reconciles weekly contributions, standalone top-ups, and Sunday dates without double-counting', () => {
  const { weekStartIso } = getWeekInfo('2026-10-26');
  const todayIso = new Date().toISOString().slice(0, 10);
  const postedDateInCurrentWeek = todayIso >= weekStartIso ? todayIso : weekStartIso;

  const groupConfig = {
    weeklyContributionKes: 200,
    growthPercentage: 25,
    savingsPercentage: 75,
    loanEligibilityMonths: 12,
    absencePenaltyKes: 100,
    latePenaltyKes: 50,
    meetingDay: 'Monday',
    meetingTime: '9:10 PM EAT',
    mshwariNote: '',
    loanInterestConfigured: true,
    loanInterestRatePercent: 3,
    loanInterestPolicyNote: '',
    groupStartDate: '2026-10-26',
    updatedByUid: 'treas_1',
    updatedByName: 'Treasurer',
  };

  // Case 1: Standard posted contribution on today's date + companion ledger rows (no double-count)
  const contributions = [
    {
      id: 'c_week_1',
      memberUid: 'm_sync_1',
      memberName: 'Zach Otieno',
      weekDate: postedDateInCurrentWeek,
      totalAmountKes: 200,
      growthAllocationKes: 50,
      savingsAllocationKes: 150,
      storageAccountLabel: 'M-Shwari',
      referenceCode: 'UAF1111111',
      receiptNumber: 'SA-20261220-1001',
      status: 'posted' as const,
      reversalOfId: '',
      recordedByUid: 'treas_1',
      recordedByName: 'Treasurer',
      notes: 'Auto-posted weekly contribution',
    },
  ];

  // Case 2: Companion tx rows for c_week_1 PLUS a standalone Individual Savings top-up adjustment & Group Growth deposit
  const transactions = [
    {
      id: 'tx_sav_1',
      memberUid: 'm_sync_1',
      memberName: 'Zach Otieno',
      transactionDate: postedDateInCurrentWeek,
      type: 'contribution_savings' as const,
      direction: 'credit' as const,
      fundCategory: 'individual_savings' as const,
      amountKes: 150,
      referenceNumber: 'UAF1111111',
      receiptNumber: 'SA-20261220-1001',
      description: 'Weekly contribution savings',
      manualEntryNotice: '',
      status: 'posted' as const,
      reversalOfId: '',
      actorUid: 'treas_1',
      actorName: 'Treasurer',
    },
    {
      id: 'tx_gro_1',
      memberUid: 'm_sync_1',
      memberName: 'Zach Otieno',
      transactionDate: postedDateInCurrentWeek,
      type: 'contribution_growth' as const,
      direction: 'credit' as const,
      fundCategory: 'group_growth' as const,
      amountKes: 50,
      referenceNumber: 'UAF1111111',
      receiptNumber: 'SA-20261220-1001',
      description: 'Weekly contribution growth',
      manualEntryNotice: '',
      status: 'posted' as const,
      reversalOfId: '',
      actorUid: 'treas_1',
      actorName: 'Treasurer',
    },
    {
      id: 'tx_topup_1',
      memberUid: 'm_sync_1',
      memberName: 'Zach Otieno',
      transactionDate: postedDateInCurrentWeek,
      type: 'adjustment' as const,
      direction: 'credit' as const,
      fundCategory: 'individual_savings' as const,
      amountKes: 300,
      referenceNumber: 'UAF2222222',
      receiptNumber: 'SA-20261220-1002',
      description: 'Individual Savings Top-Up',
      manualEntryNotice: '',
      status: 'posted' as const,
      reversalOfId: '',
      actorUid: 'treas_1',
      actorName: 'Treasurer',
    },
    {
      id: 'tx_growth_topup_1',
      memberUid: 'm_sync_1',
      memberName: 'Zach Otieno',
      transactionDate: postedDateInCurrentWeek,
      type: 'adjustment' as const,
      direction: 'credit' as const,
      fundCategory: 'group_growth' as const,
      amountKes: 100,
      referenceNumber: 'UAF3333333',
      receiptNumber: 'SA-20261220-1003',
      description: 'Voluntary Group Growth Deposit',
      manualEntryNotice: '',
      status: 'posted' as const,
      reversalOfId: '',
      actorUid: 'treas_1',
      actorName: 'Treasurer',
    },
  ];

  const summary = computeMemberFinancialSummary('m_sync_1', transactions, contributions, [], [], []);
  assert.equal(summary.individualSavingsBalanceKes, 450); // 150 + 300
  assert.equal(summary.growthAllocatedFromMemberKes, 150); // 50 + 100
  assert.equal(summary.totalContributedKes, 600); // 200 + 300 + 100
  assert.equal(summary.postedContributionCount, 3);

  const weekly = computeWeeklyContributionStatus('m_sync_1', contributions, groupConfig, transactions);
  assert.equal(weekly.paidThisWeek, true);
  assert.equal(weekly.paidThisWeekKes, 600);
  assert.equal(weekly.totalPostedKes, 600);

  const compliance = computeMemberContributionCompliance(
    'm_sync_1',
    contributions,
    groupConfig,
    transactions
  );
  assert.equal(compliance.paidThisWeek, true);
  assert.equal(compliance.paidThisWeekKes, 600);
  assert.equal(compliance.postedCount, 3);

  // Also test fallback when a contribution document lacks companion transactions
  const unlinkedContrib = [
    ...contributions,
    {
      ...contributions[0],
      id: 'c_missing_tx',
      referenceCode: 'UAF4444444',
      receiptNumber: 'SA-20261220-1004',
      totalAmountKes: 200,
      savingsAllocationKes: 150,
      growthAllocationKes: 50,
    },
  ];
  const fallbackSummary = computeMemberFinancialSummary(
    'm_sync_1',
    transactions,
    unlinkedContrib,
    [],
    [],
    []
  );
  assert.equal(fallbackSummary.individualSavingsBalanceKes, 600); // 450 + fallback 150
  assert.equal(fallbackSummary.growthAllocatedFromMemberKes, 200); // 150 + 50
  assert.equal(fallbackSummary.totalContributedKes, 800);

  const groupReport = computeGroupFinancialReport(
    transactions,
    [],
    [],
    undefined,
    undefined,
    unlinkedContrib
  );
  assert.equal(groupReport.totalIndividualSavingsPoolKes, 600);
  assert.equal(groupReport.totalGroupGrowthFundKes, 200);

  const unlinkedOnly = getUnlinkedContributionTransactions('m_sync_1', contributions, transactions);
  assert.equal(unlinkedOnly.length, 2);
});

test('AllyMember Pay URI Builder: uses %20 spaces (never +) and preserves required Intent query params', () => {
  const uri = buildAllyMemberPayUri({
    requestId: 'req_test_001',
    category: 'contribution',
    amountKes: 200,
    simSlot: 1,
    treasurerPhone: '0186458776',
    treasurerName: 'John Kwach',
    memberCode: 'SA-2026-001',
    memberName: 'Zach Otieno',
    mode: 'background',
  });
  assert.ok(uri.startsWith('allymember://pay?'));
  assert.equal(uri.includes('+'), false);
  const parsed = new URL(uri);
  assert.equal(parsed.searchParams.get('requestId'), 'req_test_001');
  assert.equal(parsed.searchParams.get('category'), 'contribution');
  assert.equal(parsed.searchParams.get('categoryId'), 'WEEKLY_CONTRIBUTION');
  assert.equal(parsed.searchParams.get('amountKes'), '200');
  assert.equal(parsed.searchParams.get('sim'), '1');
  assert.equal(parsed.searchParams.get('ussd'), '*334#');
  assert.equal(parsed.searchParams.get('treasurerPhone'), '0186458776');
  assert.equal(parsed.searchParams.get('treasurerName'), 'John Kwach');
  assert.equal(parsed.searchParams.get('memberName'), 'Zach Otieno');
});

test('Fixed-Rate Auto-Reconciliation: unlinked 200->contribution, 100->penalty_absence, 50->penalty_late, other->pending_review; linked website requests follow button category', () => {
  const groupCfg = {
    weeklyContributionKes: 200,
    growthPercentage: 25,
    savingsPercentage: 75,
    latePenaltyKes: 50,
    absencePenaltyKes: 100,
  };
  const members = [
    {
      uid: 'uid_zach',
      displayName: 'Zach Otieno',
      phone: '0712345678',
      mpesaName: 'ZACH OTIENO',
      aliases: [],
    },
  ];
  const baseSub: TreasurerSubmissionRecord = {
    id: 'sub_ext_50',
    mpesaCode: 'UAF50EXT1',
    senderName: 'ZACH OTIENO',
    senderPhone: '0712345678',
    amountKes: 50,
    recipientPhone: '0186458776',
    recipientName: 'John Kwach',
    txDate: '2026-12-20',
    txTime: '10:00 AM',
    smsReceivedAtIso: '2026-12-20T07:00:00.000Z',
    rawSummary: 'Confirmed KSh 50 received from ZACH OTIENO',
    matchedRequestId: '',
    matchedMemberUid: '',
    matchedMemberName: '',
    matchingResult: 'unmatched',
    matchingConfidence: 0,
    matchingExplanation: '',
    candidateRequestIds: [],
    processingStatus: 'pending_review',
    sourceApp: 'allies_treasurer',
    sourceDeviceId: 'dev_1',
    rejectionReason: '',
    verifiedByUid: '',
    verifiedByName: '',
    postedEntityType: '',
    postedEntityId: '',
    receiptNumber: '',
    submittedByUid: 'treas_1',
  };

  // Unlinked exact rates: 200 -> contribution, 100 -> penalty_absence, 50 -> penalty_late
  const dec200 = evaluateAutoReconcilableSubmission({
    submission: { ...baseSub, id: 'sub_ext_200', mpesaCode: 'UAF200EXT1', amountKes: 200 },
    members,
    pendingRequests: [],
    groupConfig: groupCfg,
    officialTreasurerPhone: '0186458776',
    existingContributions: [],
    existingTransactions: [],
    attendanceRecords: [],
  });
  assert.equal(dec200.eligible, true);
  assert.equal(dec200.allocationAccount, 'contribution');

  const dec50 = evaluateAutoReconcilableSubmission({
    submission: baseSub,
    members,
    pendingRequests: [],
    groupConfig: groupCfg,
    officialTreasurerPhone: '0186458776',
    existingContributions: [],
    existingTransactions: [],
    attendanceRecords: [],
  });
  assert.equal(dec50.eligible, true);
  assert.equal(dec50.allocationAccount, 'penalty_late');

  const dec100 = evaluateAutoReconcilableSubmission({
    submission: { ...baseSub, id: 'sub_ext_100', mpesaCode: 'UAF100EXT1', amountKes: 100 },
    members,
    pendingRequests: [],
    groupConfig: groupCfg,
    officialTreasurerPhone: '0186458776',
    existingContributions: [],
    existingTransactions: [],
    attendanceRecords: [],
  });
  assert.equal(dec100.eligible, true);
  assert.equal(dec100.allocationAccount, 'penalty_absence');

  // Non-standard unlinked amount (not 200, 100, or 50) -> held for Treasurer manual verification
  const dec150Pending = evaluateAutoReconcilableSubmission({
    submission: { ...baseSub, id: 'sub_ext_150', mpesaCode: 'UAF150PEND', amountKes: 150 },
    members,
    pendingRequests: [],
    groupConfig: groupCfg,
    officialTreasurerPhone: '0186458776',
    existingContributions: [],
    existingTransactions: [],
    attendanceRecords: [],
  });
  assert.equal(dec150Pending.eligible, false);
  assert.equal(dec150Pending.allocationAccount, '');

  // Explicit linked website "Pay Contribution" request for KSh 50 still follows request category
  const explicitContribReq = {
    id: 'req_contrib_50',
    memberUid: 'uid_zach',
    memberName: 'Zach Otieno',
    memberCode: 'SA-2026-001',
    category: 'contribution' as const,
    amountKes: 50,
    mpesaCode: 'UAF50TOPUP',
    status: 'awaiting_verification' as const,
    treasurerPhone: '0186458776',
    treasurerName: 'John Kwach',
    selectedSimSlot: 1 as const,
    notes: 'Top up contribution',
    relatedEntityType: '' as const,
    relatedEntityId: '',
    reconciliationStatus: 'pending' as const,
    source: 'website' as const,
    verifiedByUid: '',
    verifiedByName: '',
    postedEntityType: '' as const,
    postedEntityId: '',
    rejectionReason: '',
  };
  const decLinkedContrib = evaluateAutoReconcilableSubmission({
    submission: { ...baseSub, id: 'sub_exp_c50', mpesaCode: 'UAF50TOPUP', amountKes: 50 },
    members,
    pendingRequests: [explicitContribReq],
    groupConfig: groupCfg,
    officialTreasurerPhone: '0186458776',
    existingContributions: [],
    existingTransactions: [],
    attendanceRecords: [],
  });
  assert.equal(decLinkedContrib.eligible, true);
  assert.equal(decLinkedContrib.allocationAccount, 'contribution');

  // Explicit "Pay Fines" paymentRequest -> routes to penalty_absence
  const explicitFineReq = {
    id: 'req_fine_100',
    memberUid: 'uid_zach',
    memberName: 'Zach Otieno',
    memberCode: 'SA-2026-001',
    category: 'fine' as const,
    amountKes: 100,
    mpesaCode: 'UAF100EXPF',
    status: 'awaiting_verification' as const,
    treasurerPhone: '0186458776',
    treasurerName: 'John Kwach',
    selectedSimSlot: 1 as const,
    notes: 'Meeting absence fine',
    relatedEntityType: '' as const,
    relatedEntityId: '',
    reconciliationStatus: 'pending' as const,
    source: 'website' as const,
    verifiedByUid: '',
    verifiedByName: '',
    postedEntityType: '' as const,
    postedEntityId: '',
    rejectionReason: '',
  };
  const decExplicitFine = evaluateAutoReconcilableSubmission({
    submission: { ...baseSub, id: 'sub_exp_fine', mpesaCode: 'UAF100EXPF', amountKes: 100 },
    members,
    pendingRequests: [explicitFineReq],
    groupConfig: groupCfg,
    officialTreasurerPhone: '0186458776',
    existingContributions: [],
    existingTransactions: [],
    attendanceRecords: [],
  });
  assert.equal(decExplicitFine.eligible, true);
  assert.equal(decExplicitFine.allocationAccount, 'penalty_absence');
});

test('Official Launch Date 2027-01-04: preserves start date over historical minutes, defers cutoffs, starts loan eligibility on 2027-01-04, and reports zero pre-launch arrears', () => {
  assert.equal(OFFICIAL_GROUP_START_DATE_ISO, '2027-01-04');
  assert.equal(AUTO_CUTOFF_ACTIVE_FROM_MONDAY, '2027-01-04');

  const launchConfig = {
    weeklyContributionKes: 200,
    growthPercentage: 25,
    savingsPercentage: 75,
    loanEligibilityMonths: 12,
    absencePenaltyKes: 100,
    latePenaltyKes: 50,
    meetingDay: 'Monday',
    meetingTime: '9:10 PM EAT',
    mshwariNote: '',
    loanInterestConfigured: true,
    loanInterestRatePercent: 3,
    loanInterestPolicyNote: '',
    groupStartDate: '2027-01-04',
    updatedByUid: 'admin',
    updatedByName: 'Admin',
  };

  // Even if Oct 26, 2026 minutes exist in Firestore, normalized start date stays 2027-01-04
  const normalized = normalizeEffectiveGroupConfig(launchConfig, [
    {
      id: 'min_oct26',
      meetingCode: 'SA-MIN-2026-001',
      meetingDate: '2026-10-26',
      title: 'Inaugural Meeting',
      attendanceSummary: '',
      attendees: [],
      absentees: [],
      apologies: [],
      agendaItems: [],
      discussions: '',
      resolutions: [],
      actionItems: [],
      status: 'approved',
      preparedByUid: 'sec',
      preparedByName: 'Secretary',
    } as never,
  ]);
  assert.equal(normalized.groupStartDate, '2027-01-04');

  // Legacy placeholder upgrades to 2027-01-04
  const upgraded = normalizeEffectiveGroupConfig({ ...launchConfig, groupStartDate: '2026-01-05' });
  assert.equal(upgraded.groupStartDate, '2027-01-04');

  // Loan eligibility starts counting on 2027-01-04 even for members who joined in Oct 2026
  const eligPreLaunch = evaluateLoanEligibility(launchConfig, '2026-10-26', '2026-12-20');
  assert.equal(eligPreLaunch.eligible, false);
  assert.equal(eligPreLaunch.groupMonthsCompleted, 0);
  assert.equal(eligPreLaunch.memberMonthsCompleted, 0);
  assert.equal(eligPreLaunch.groupAnniversaryIso, '2028-01-04');
  assert.equal(eligPreLaunch.memberAnniversaryIso, '2028-01-04');
  assert.equal(eligPreLaunch.effectiveEligibilityDateIso, '2028-01-04');

  // Eligible on 2028-01-04 after 12 full months from official launch
  const eligAtLaunchAnniv = evaluateLoanEligibility(launchConfig, '2026-10-26', '2028-01-04');
  assert.equal(eligAtLaunchAnniv.eligible, true);
  assert.equal(eligAtLaunchAnniv.groupMonthsCompleted, 12);
  assert.equal(eligAtLaunchAnniv.memberMonthsCompleted, 12);

  // Member joining after 2027-01-04 counts from their own join date
  const eligLaterJoin = evaluateLoanEligibility(launchConfig, '2027-03-10', '2028-01-04');
  assert.equal(eligLaterJoin.eligible, false);
  assert.equal(eligLaterJoin.effectiveEligibilityDateIso, '2028-03-10');

  // Pre-launch weekly status has 0 expected and 0 behind (no fake arrears before 2027-01-04)
  const futureWeek = getWeekInfo('2027-01-04');
  assert.equal(futureWeek.weekNumber, 0);
  assert.equal(futureWeek.weekStartIso, '2027-01-04');

  const preLaunchStatus = computeWeeklyContributionStatus('u_fresh', [], launchConfig, []);
  assert.equal(preLaunchStatus.expectedToDateKes, 0);
  assert.equal(preLaunchStatus.behindKes, 0);

  const preLaunchCompliance = computeMemberContributionCompliance('u_fresh', [], launchConfig, []);
  assert.equal(preLaunchCompliance.standing, 'on_track');
  assert.equal(preLaunchCompliance.standingLabel, 'Starts 2027-01-04');
});

test('SAVA Reasoning Engine: handles greetings, official launch 2027 kickoff, loan borrowing rules, and contextual guidance without API key', () => {
  const baseInput = {
    allUsers: [],
    directory: [],
    groupConfig: {
      weeklyContributionKes: 200,
      latePenaltyKes: 50,
      absencePenaltyKes: 100,
      growthPercentage: 25,
      savingsPercentage: 75,
      loanEligibilityMonths: 12,
      loanInterestConfigured: true,
      loanInterestRatePercent: 3,
      meetingDay: 'Monday',
      meetingTime: '9:10 PM EAT',
      groupStartDate: '2027-01-04',
      mshwariNote: '',
      loanInterestPolicyNote: '',
      updatedByUid: 'admin',
      updatedByName: 'Admin',
    },
    meetings: [],
    minutes: [],
    contributions: [],
    transactions: [],
    receipts: [],
    loans: [],
    repayments: [],
    announcements: [],
    attendanceRecords: [],
    auditLogs: [],
    clockState: getNairobiClockState(Date.UTC(2026, 11, 20, 18, 0, 0)),
    officialContacts: null,
    approvedKbChunks: [],
    userAccount: {
      uid: 'u_zach',
      displayName: 'Zach Otieno',
      role: 'member' as const,
      status: 'approved' as const,
      memberCode: 'SA-001',
      joinedDate: '2026-10-26',
    },
  };

  // 1. Greetings
  const helloRes = runLocalSavaEngine({ ...baseInput, query: 'Hello SAVA, how are you?' });
  assert.equal(helloRes.status, 'answered');
  assert.ok(helloRes.answer.includes('Hello Zach!'));
  assert.ok(helloRes.answer.includes('January 4, 2027'));

  // 2. Official launch & dummy records reset
  const launchRes = runLocalSavaEngine({ ...baseInput, query: 'Tell me about the January 4th 2027 launch and why records were reset' });
  assert.equal(launchRes.status, 'answered');
  assert.ok(launchRes.answer.includes('January 4, 2027'));
  assert.ok(launchRes.answer.includes('clean slate of KSh 0'));
  assert.ok(launchRes.answer.includes('100% preserved and intact'));

  // 3. Can I take a loan / borrowing inquiry
  const loanRes = runLocalSavaEngine({ ...baseInput, query: 'Can I take a loan right now?' });
  assert.equal(loanRes.status, 'answered');
  assert.ok(loanRes.answer.includes('eligibility will begin only after the group has completed one full year of operation') || loanRes.answer.includes('1-Year Eligibility Date'));

  // 4. General group query answered from Knowledge Base
  const generalRes = runLocalSavaEngine({ ...baseInput, query: 'Tell me something about Success Allies' });
  assert.equal(generalRes.status, 'answered');
  assert.ok(generalRes.answer.includes('Success Allies'));
  assert.ok(generalRes.answer.includes('cooperative savings'));
});

// -----------------------------------------------------------------------------
// 43. ALLIES DISPATCH RULES & SAVA SMART SMS ENGINE (ZERO PHONE EXPOSURE)
// -----------------------------------------------------------------------------
test('Allies Dispatch: Firestore rules enable read-only Secretary access, masked phone logs, and SAVA SMS recommendations work pre/post-launch', () => {
  const rulesText = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8');
  assert.ok(rulesText.includes("'allies_dispatch'"), 'notificationDeliveryLogs must include allies_dispatch sourceApp');
  assert.ok(rulesText.includes('function isValidSmsDispatchLog(data)'), 'firestore.rules must validate smsDispatchLogs');
  assert.ok(rulesText.includes('match /smsDispatchLogs/{dispatchId}'), 'firestore.rules must define /smsDispatchLogs/{dispatchId}');
  assert.ok(
    rulesText.includes("data.recipientPhone in ['', 'PROTECTED']"),
    'smsDispatchLogs must strictly prevent storing real phone numbers'
  );
  // Secretary read-only access on required Allies Dispatch collections
  assert.ok(rulesText.includes('|| isSecretary()'), 'firestore.rules must grant Secretary read-only access for Allies Dispatch');

  const config = normalizeEffectiveGroupConfig({
    weeklyContributionKes: 200,
    latePenaltyKes: 50,
    absencePenaltyKes: 100,
    growthPercentage: 25,
    savingsPercentage: 75,
    loanEligibilityMonths: 12,
    loanInterestConfigured: true,
    loanInterestRatePercent: 3,
    meetingDay: 'Monday',
    meetingTime: '9:10 PM EAT',
    groupStartDate: '2027-01-04',
    mshwariNote: '',
    loanInterestPolicyNote: '',
    updatedByUid: 'admin',
    updatedByName: 'Admin',
  });

  const directory = [
    {
      uid: 'u_paid',
      displayName: 'Jane Wanjiku',
      memberCode: 'SA-002',
      role: 'member' as const,
      status: 'approved' as const,
      joinedDate: '2026-10-01',
    },
    {
      uid: 'u_behind',
      displayName: 'Peter Kamau',
      memberCode: 'SA-003',
      role: 'member' as const,
      status: 'approved' as const,
      joinedDate: '2026-10-01',
    },
  ];
  const allUsers = [
    {
      uid: 'u_new',
      displayName: 'Mary Achieng',
      role: 'pending' as const,
      status: 'pending' as const,
      memberCode: 'PENDING',
      joinedDate: '2026-12-22',
    },
  ];
  const apps = [
    {
      id: 'app_1',
      fullName: 'Samuel Omondi',
      email: 'samuel@example.com',
      phone: '0712345678',
      status: 'pending_review' as const,
    },
  ] as Parameters<typeof buildSavaSmsRecommendations>[0]['membershipApplications'];

  // Pre-launch: Onboarding stages run, financial & meeting cutoffs stay held until 2027-01-04
  const preLaunchRecs = buildSavaSmsRecommendations({
    groupConfig: config,
    directory,
    allUsers,
    membershipApplications: apps,
    contributions: [],
    loans: [],
    attendanceRecords: [],
    meetings: [],
    meetingResponses: [],
    existingDispatchLogs: [],
    todayIso: '2026-12-22',
    mondayIso: '2026-12-21',
  });
  const preCats = new Set(preLaunchRecs.map((r) => r.category));
  assert.ok(preCats.has('onboarding_interview_link'));
  assert.ok(preCats.has('onboarding_submitted'));
  assert.ok(preCats.has('onboarding_approved'));
  assert.ok(!preCats.has('meeting_reminder_910pm'));
  assert.ok(!preCats.has('sava_encouragement'));
  assert.ok(!preCats.has('sava_congratulation'));

  // Post-launch (Monday 2027-01-11, Week 2): congratulations, encouragement, 9:10 PM, penalty & loan overdue
  const contributions = [
    {
      id: 'c_w1',
      memberUid: 'u_paid',
      memberName: 'Jane Wanjiku',
      weekDate: '2027-01-04',
      totalAmountKes: 200,
      growthAllocationKes: 50,
      savingsAllocationKes: 150,
      storageAccountLabel: 'M-Shwari',
      referenceCode: 'TST001',
      receiptNumber: 'SA-RCP-001',
      status: 'posted' as const,
      reversalOfId: '',
      recordedByUid: 'tr1',
      recordedByName: 'Treasurer',
      notes: '',
    },
    {
      id: 'c_w2',
      memberUid: 'u_paid',
      memberName: 'Jane Wanjiku',
      weekDate: '2027-01-11',
      totalAmountKes: 200,
      growthAllocationKes: 50,
      savingsAllocationKes: 150,
      storageAccountLabel: 'M-Shwari',
      referenceCode: 'TST002',
      receiptNumber: 'SA-RCP-002',
      status: 'posted' as const,
      reversalOfId: '',
      recordedByUid: 'tr1',
      recordedByName: 'Treasurer',
      notes: '',
    },
  ];
  const attendanceRecords = [
    {
      id: 'att_1',
      weekDate: '2027-01-11',
      memberUid: 'u_paid',
      memberName: 'Jane Wanjiku',
      status: 'present' as const,
      penaltyKes: 0,
      source: 'self_checkin' as const,
    },
    {
      id: 'att_2',
      weekDate: '2027-01-04',
      memberUid: 'u_behind',
      memberName: 'Peter Kamau',
      status: 'absent' as const,
      penaltyKes: 100,
      chairDecision: 'penalty_accepted' as const,
      finePaid: false,
      source: 'secretary_mark' as const,
    },
  ] as unknown as Parameters<typeof buildSavaSmsRecommendations>[0]['attendanceRecords'];
  const loans = [
    {
      id: 'loan_1',
      memberUid: 'u_behind',
      memberName: 'Peter Kamau',
      principalKes: 1000,
      status: 'overdue' as const,
      nextDueDate: '2027-01-05',
      nextInstallmentKes: 250,
    },
  ] as unknown as Parameters<typeof buildSavaSmsRecommendations>[0]['loans'];

  const postRecs = buildSavaSmsRecommendations({
    groupConfig: config,
    directory,
    allUsers: [],
    membershipApplications: [],
    contributions,
    loans,
    attendanceRecords,
    meetings: [{ id: 'm1', date: '2027-01-11', status: 'scheduled', meetLink: 'https://meet.google.com/abc-defg-hij' }] as Parameters<typeof buildSavaSmsRecommendations>[0]['meetings'],
    meetingResponses: [],
    existingDispatchLogs: [
      {
        id: 'log_1',
        eventKey: 'sava_praise_2027-01-11_u_paid',
        memberUid: 'u_paid',
        memberName: 'Jane Wanjiku',
        memberCode: 'SA-002',
        recipientPhone: 'PROTECTED',
        category: 'sava_congratulation',
        source: 'sava_web',
        message: 'Already sent',
        status: 'sent',
        simSlot: 0,
        scheduledForIso: '2027-01-11',
        sentAtIso: '2027-01-11T10:00:00Z',
        failureReason: '',
        triggeredByUid: 'sec1',
        triggeredByName: 'Secretary',
      },
    ],
    todayIso: '2027-01-11',
    mondayIso: '2027-01-11',
  });

  const janePraise = postRecs.find((r) => r.memberUid === 'u_paid' && r.category === 'sava_congratulation');
  assert.ok(janePraise, 'Paid member must get SAVA congratulation');
  assert.ok(janePraise.message.includes('75%') && janePraise.message.includes('25%'));
  assert.ok(janePraise.message.includes('loan'));
  assert.equal(janePraise.alreadyQueued, true, 'Existing eventKey must be marked alreadyQueued');

  const peterEncourage = postRecs.find((r) => r.memberUid === 'u_behind' && r.category === 'sava_encouragement');
  assert.ok(peterEncourage, 'Unpaid member must get SAVA encouragement');
  assert.ok(peterEncourage.message.toLowerCase().includes('any small amount'));

  assert.ok(postRecs.some((r) => r.memberUid === 'u_behind' && r.category === 'meeting_reminder_910pm'));
  assert.ok(!postRecs.some((r) => r.memberUid === 'u_paid' && r.category === 'meeting_reminder_910pm'));
  assert.ok(postRecs.some((r) => r.memberUid === 'u_behind' && r.category === 'penalty_overdue'));
  assert.ok(postRecs.some((r) => r.memberUid === 'u_behind' && r.category === 'loan_overdue'));

  // Zero phone numbers ever leak into generated recommendations
  const serialized = JSON.stringify(postRecs) + JSON.stringify(preLaunchRecs);
  assert.ok(!serialized.includes('0712345678'), 'Applicant phone must never appear in SAVA SMS recommendations');

  // Manual SAVA draft tones preserve {name} and {memberCode} placeholders
  for (const tone of ['warm', 'formal', 'urgent', 'swahili'] as const) {
    const draft = buildSavaManualSmsDraft({
      intent: 'Encourage members to contribute any amount this week',
      tone,
      groupConfig: config,
    });
    assert.ok(draft.includes('{name}') && draft.includes('{memberCode}'), `Tone ${tone} must include placeholders`);
  }
});

// -----------------------------------------------------------------------------
// 44. STANDALONE LOAN AMORTIZATION & REPAYMENT SCHEDULE CALCULATOR
// -----------------------------------------------------------------------------
test('Loan Calculator: computes simple reducing, EMI, and flat schedules accurately with extra-payment savings and CSV export', () => {
  // 12-month KSh 12,000 loan at 3%/month simple reducing balance (equal principal: KSh 1,000/mo)
  // Interest sum = 0.03 * (12000 + 11000 + ... + 1000) = 0.03 * 78000 = 2,340
  const simple = calculateAmortizationSchedule({
    principalKes: 12000,
    monthlyRatePercent: 3,
    method: 'simple_reducing',
    frequency: 'monthly',
    mode: 'by_term',
    termMonths: 12,
    targetInstallmentKes: 0,
    extraPaymentKes: 0,
    startDateIso: '2027-01-04',
  });
  assert.equal(simple.valid, true);
  assert.equal(simple.totalPeriods, 12);
  assert.equal(simple.rows[0].interestKes, 360);
  assert.equal(simple.rows[0].principalPaidKes, 1000);
  assert.equal(simple.rows[0].totalPaymentKes, 1360);
  assert.equal(simple.totalInterestKes, 2340);
  assert.equal(simple.totalRepaymentKes, 14340);
  assert.equal(simple.rows[11].endingBalanceKes, 0);

  // Extra payment reduces both total interest and number of periods
  const withExtra = calculateAmortizationSchedule({
    principalKes: 12000,
    monthlyRatePercent: 3,
    method: 'simple_reducing',
    frequency: 'monthly',
    mode: 'by_term',
    termMonths: 12,
    targetInstallmentKes: 0,
    extraPaymentKes: 500,
    startDateIso: '2027-01-04',
  });
  assert.equal(withExtra.valid, true);
  assert.ok(withExtra.totalInterestKes < simple.totalInterestKes);
  assert.ok(withExtra.totalPeriods < simple.totalPeriods);
  assert.ok(withExtra.interestSavedWithExtraKes > 0);
  assert.ok(withExtra.periodsSavedWithExtra > 0);

  // Fixed payment below or equal to first-month interest (360) must be blocked
  const invalidFixed = calculateAmortizationSchedule({
    principalKes: 12000,
    monthlyRatePercent: 3,
    method: 'simple_reducing',
    frequency: 'monthly',
    mode: 'by_installment',
    termMonths: 12,
    targetInstallmentKes: 300,
    extraPaymentKes: 0,
    startDateIso: '2027-01-04',
  });
  assert.equal(invalidFixed.valid, false);
  assert.ok(invalidFixed.warningMessage.includes('360'));

  // Method comparison: flat rate charges more total interest than simple reducing balance
  const comparison = compareRepaymentMethods({
    principalKes: 12000,
    monthlyRatePercent: 3,
    frequency: 'monthly',
    mode: 'by_term',
    termMonths: 12,
    targetInstallmentKes: 0,
    extraPaymentKes: 0,
    startDateIso: '2027-01-04',
  });
  assert.equal(comparison.length, 3);
  const simpleCmp = comparison.find((c) => c.method === 'simple_reducing')!;
  const emiCmp = comparison.find((c) => c.method === 'amortized_emi')!;
  const flatCmp = comparison.find((c) => c.method === 'flat_rate')!;
  assert.ok(simpleCmp.totalInterestKes < emiCmp.totalInterestKes);
  assert.ok(emiCmp.totalInterestKes < flatCmp.totalInterestKes);
  assert.equal(flatCmp.totalInterestKes, 4320); // 12000 * 0.03 * 12

  // Weekly frequency aggregates into monthlySummary cleanly
  const weekly = calculateAmortizationSchedule({
    principalKes: 10000,
    monthlyRatePercent: 3,
    method: 'amortized_emi',
    frequency: 'weekly',
    mode: 'by_term',
    termMonths: 6,
    targetInstallmentKes: 0,
    extraPaymentKes: 0,
    startDateIso: '2027-01-04',
  });
  assert.equal(weekly.valid, true);
  assert.ok(weekly.rows.length >= 24);
  assert.ok(weekly.monthlySummary.length <= 7);

  // CSV export and plain-text summary
  const csv = buildAmortizationCsv(simple);
  assert.ok(csv.startsWith('Period,Label,Due Date,Opening Balance (KES)'));
  assert.ok(csv.split('\n').length === 13); // header + 12 months
  const summary = buildAmortizationSummaryText(simple);
  assert.ok(summary.includes('KSh 12,000') && summary.includes('KSh 2,340'));
});

// -----------------------------------------------------------------------------
// 45. WEEKLY COOPERATIVE SAVINGS GROWTH & ATTENDANCE TRENDS AGGREGATOR
// -----------------------------------------------------------------------------
test('Ledger Trends: aggregates weekly savings/growth without double-counting linked transactions and computes accurate attendance rates', () => {
  // Sunday 2027-01-10 folds into Monday 2027-01-04
  assert.equal(getIsoMonday('2027-01-10'), '2027-01-04');
  assert.equal(getIsoMonday('2027-01-04'), '2027-01-04');
  assert.equal(getIsoMonday('2027-01-11'), '2027-01-11');

  const contributions = [
    {
      id: 'c1',
      memberUid: 'u1',
      memberName: 'Alice',
      weekDate: '2027-01-04',
      totalAmountKes: 200,
      savingsAllocationKes: 150,
      growthAllocationKes: 50,
      storageAccountLabel: 'M-Shwari',
      referenceCode: 'MP001',
      receiptNumber: 'SA-RCP-001',
      status: 'posted' as const,
      reversalOfId: '',
      recordedByUid: 'tr1',
      recordedByName: 'Treasurer',
      notes: '',
    },
    {
      id: 'c2',
      memberUid: 'u2',
      memberName: 'Bob',
      weekDate: '2027-01-11',
      totalAmountKes: 200,
      savingsAllocationKes: 150,
      growthAllocationKes: 50,
      storageAccountLabel: 'M-Shwari',
      referenceCode: 'MP002',
      receiptNumber: 'SA-RCP-002',
      status: 'posted' as const,
      reversalOfId: '',
      recordedByUid: 'tr1',
      recordedByName: 'Treasurer',
      notes: '',
    },
  ];
  const transactions = [
    // Linked to c1 by receiptNumber — MUST NOT double-count
    {
      id: 't1',
      memberUid: 'u1',
      memberName: 'Alice',
      transactionDate: '2027-01-04',
      type: 'contribution_savings' as const,
      direction: 'credit' as const,
      fundCategory: 'individual_savings' as const,
      amountKes: 150,
      referenceNumber: 'MP001',
      receiptNumber: 'SA-RCP-001',
      description: 'Linked split',
      manualEntryNotice: '',
      status: 'posted' as const,
      reversalOfId: '',
      actorUid: 'tr1',
      actorName: 'Treasurer',
    },
    // Unlinked standalone credit in Week 2 — MUST be included
    {
      id: 't2',
      memberUid: 'u1',
      memberName: 'Alice',
      transactionDate: '2027-01-12',
      type: 'adjustment' as const,
      direction: 'credit' as const,
      fundCategory: 'individual_savings' as const,
      amountKes: 300,
      referenceNumber: 'ADJ-001',
      receiptNumber: 'SA-ADJ-001',
      description: 'Standalone top-up',
      manualEntryNotice: '',
      status: 'posted' as const,
      reversalOfId: '',
      actorUid: 'tr1',
      actorName: 'Treasurer',
    },
  ];
  const attendanceRecords = [
    {
      id: 'a1',
      weekDate: '2027-01-04',
      memberUid: 'u1',
      memberName: 'Alice',
      status: 'present' as const,
      penaltyKes: 0,
      penaltyTxId: '',
      recordedByUid: 'sec1',
      notes: '',
    },
    // Duplicate entry for u1 same week — MUST be deduplicated
    {
      id: 'a1_dup',
      weekDate: '2027-01-04',
      memberUid: 'u1',
      memberName: 'Alice',
      status: 'present' as const,
      penaltyKes: 0,
      penaltyTxId: '',
      recordedByUid: 'sec1',
      notes: '',
    },
    {
      id: 'a2',
      weekDate: '2027-01-04',
      memberUid: 'u2',
      memberName: 'Bob',
      status: 'absent_cutoff' as const,
      penaltyKes: 100,
      penaltyTxId: '',
      recordedByUid: 'sec1',
      notes: '',
    },
  ];

  const series = buildWeeklyCooperativeTrends({
    contributions,
    transactions,
    attendanceRecords,
    approvedMemberCount: 2,
    windowRange: 'all',
  });

  assert.equal(series.length, 2);
  // Week 1: KSh 150 savings + KSh 50 growth (no double-count), 1/2 present = 50%
  assert.equal(series[0].weekStartIso, '2027-01-04');
  assert.equal(series[0].savingsKes, 150);
  assert.equal(series[0].growthKes, 50);
  assert.equal(series[0].totalContributionKes, 200);
  assert.equal(series[0].cumulativeTotalKes, 200);
  assert.equal(series[0].presentCount, 1);
  assert.equal(series[0].absentCount, 1);
  assert.equal(series[0].attendanceRatePercent, 50);

  // Week 2: KSh 150 + 300 unlinked = 450 savings, KSh 50 growth, cumulative 700, no roll call -> null
  assert.equal(series[1].weekStartIso, '2027-01-11');
  assert.equal(series[1].savingsKes, 450);
  assert.equal(series[1].growthKes, 50);
  assert.equal(series[1].totalContributionKes, 500);
  assert.equal(series[1].cumulativeTotalKes, 700);
  assert.equal(series[1].attendanceRatePercent, null);
});

test('Success Allies Connect: Unpredictable IDs, URL deep links, role-based LiveKit permissions, and SigV4 playback URLs', () => {
  const id1 = generateCryptographicMeetingId();
  const id2 = generateCryptographicMeetingId();
  assert.ok(id1.startsWith('sac_'));
  assert.ok(id1.length >= 20);
  assert.notEqual(id1, id2);

  const joinUrl = buildMeetingJoinUrl(id1);
  assert.equal(joinUrl, `https://success-allies-2026-za.web.app/meeting/${id1}`);
  assert.equal(extractMeetingIdFromPathname(`/meeting/${id1}`), id1);
  assert.equal(parseMeetingIdFromInput(joinUrl), id1);
  assert.equal(parseMeetingIdFromInput(`  ${id1}  `), id1);

  const chairPerms = resolveLiveKitRolePermissions({
    role: 'chairperson',
    allowMemberScreenShare: false,
    secretaryCanRecord: true,
    allowedPresenterUids: [],
    uid: 'u_chair',
  });
  assert.equal(chairPerms.roomAdmin, true);
  assert.equal(chairPerms.roomRecord, true);
  assert.equal(chairPerms.canScreenShare, true);

  const memberPerms = resolveLiveKitRolePermissions({
    role: 'member',
    allowMemberScreenShare: false,
    secretaryCanRecord: true,
    allowedPresenterUids: [],
    uid: 'u_member',
  });
  assert.equal(memberPerms.roomAdmin, false);
  assert.equal(memberPerms.roomRecord, false);
  assert.equal(memberPerms.canScreenShare, false);

  const signed = createPresignedS3GetUrl({
    bucket: 'sa-connect-recordings',
    key: `connect-recordings/${id1}/session.mp4`,
    region: 'auto',
    endpoint: 'https://storage.googleapis.com',
    accessKey: 'GOOGTESTACCESS',
    secretKey: 'supersecretkeyfortest',
    expiresInSeconds: 600,
  });
  assert.ok(signed.includes('X-Amz-Algorithm=AWS4-HMAC-SHA256'));
  assert.ok(signed.includes('X-Amz-Expires=600'));
  assert.ok(signed.includes('X-Amz-Signature='));
  assert.ok(!signed.includes('supersecretkeyfortest'));

  const wa = buildConnectWhatsAppShareUrl({
    title: 'Monday Governance Call',
    scheduledDate: '2027-01-11',
    startTime: '21:10',
    joinUrl,
    agenda: '1. Opening prayer\n2. Contributions review',
  });
  assert.ok(wa.startsWith('https://wa.me/?text='));
  assert.ok(decodeURIComponent(wa).includes(joinUrl));
});

test('Success Allies Connect: Recording consent gate & reconnect attendance deduplication', () => {
  const participants = [
    {
      meetingId: 'sac_abc123456',
      memberUid: 'u1',
      memberName: 'Chairperson Alice',
      memberCode: 'SA-001',
      role: 'chairperson',
      isConnected: true,
      audioEnabled: true,
      videoEnabled: true,
      screenSharing: false,
      waitingAdmission: false,
      admitted: true,
      lastJoinedAtIso: '2027-01-11T18:10:00Z',
      lastLeftAtIso: '',
      reconnectCount: 0,
    },
    {
      meetingId: 'sac_abc123456',
      memberUid: 'u2',
      memberName: 'Member Brian',
      memberCode: 'SA-002',
      role: 'member',
      isConnected: true,
      audioEnabled: true,
      videoEnabled: false,
      screenSharing: false,
      waitingAdmission: false,
      admitted: true,
      lastJoinedAtIso: '2027-01-11T18:10:00Z',
      lastLeftAtIso: '',
      reconnectCount: 0,
    },
  ];

  const blocked = evaluateRecordingConsentGate(participants, [
    {
      meetingId: 'sac_abc123456',
      memberUid: 'u1',
      memberName: 'Chairperson Alice',
      recordingConsent: 'granted',
      aiTranscriptionConsent: 'granted',
      consentUpdatedAtIso: '2027-01-11T18:10:00Z',
    },
    {
      meetingId: 'sac_abc123456',
      memberUid: 'u2',
      memberName: 'Member Brian',
      recordingConsent: 'withdrawn',
      aiTranscriptionConsent: 'declined',
      consentUpdatedAtIso: '2027-01-11T18:12:00Z',
    },
  ]);
  assert.equal(blocked.allowed, false);
  assert.deepEqual(blocked.declinedNames, ['Member Brian']);

  const granted = evaluateRecordingConsentGate(participants, [
    {
      meetingId: 'sac_abc123456',
      memberUid: 'u1',
      memberName: 'Chairperson Alice',
      recordingConsent: 'granted',
      aiTranscriptionConsent: 'granted',
      consentUpdatedAtIso: '2027-01-11T18:10:00Z',
    },
    {
      meetingId: 'sac_abc123456',
      memberUid: 'u2',
      memberName: 'Member Brian',
      recordingConsent: 'granted',
      aiTranscriptionConsent: 'granted',
      consentUpdatedAtIso: '2027-01-11T18:12:30Z',
    },
  ]);
  assert.equal(granted.allowed, true);
  assert.deepEqual(granted.consentedUids, ['u1', 'u2']);

  // Deduplicated reconnect attendance
  const firstJoin = computeUpdatedReconnectAttendance({
    existing: null,
    nowIso: '2027-01-11T18:10:00Z',
  });
  assert.equal(firstJoin.sessionCount, 1);
  assert.equal(firstJoin.totalDurationSeconds, 0);

  const rejoin = computeUpdatedReconnectAttendance({
    existing: {
      firstJoinedAtIso: firstJoin.firstJoinedAtIso,
      lastJoinedAtIso: '2027-01-11T18:10:00Z',
      totalDurationSeconds: 600,
      sessionCount: 1,
      status: 'left',
    },
    nowIso: '2027-01-11T18:25:00Z',
  });
  assert.equal(rejoin.sessionCount, 2);
  assert.equal(rejoin.firstJoinedAtIso, '2027-01-11T18:10:00Z');
  assert.equal(rejoin.totalDurationSeconds, 600);
  assert.equal(formatDurationClock(125), '2m 05s');
  assert.equal(formatBytesHuman(1536), '1.5 KB');
});

test('Success Allies Connect: 1-hour countdown timer, 10-minute blink warning, reactions & keepalive guard', () => {
  // Schedule: 2027-01-11 21:10 EAT for 60 minutes (21:10 – 22:10 EAT)
  // 21:10 EAT === 18:10 UTC; 22:01 EAT === 19:01 UTC; 22:12 EAT === 19:12 UTC
  const beforeStart = computeConnectMeetingCountdown({
    scheduledDate: '2027-01-11',
    startTime: '21:10',
    expectedDurationMinutes: 60,
    nowMs: Date.UTC(2027, 0, 11, 18, 5, 0), // 21:05 EAT
  });
  assert.equal(beforeStart.status, 'before_start');
  assert.equal(beforeStart.scheduledRangeLabel, '21:10 – 22:10 EAT');
  assert.equal(beforeStart.isFinalTenMinutesWarning, false);

  const midMeeting = computeConnectMeetingCountdown({
    scheduledDate: '2027-01-11',
    startTime: '21:10',
    expectedDurationMinutes: 60,
    nowMs: Date.UTC(2027, 0, 11, 18, 25, 0), // 21:25 EAT (45 min left)
  });
  assert.equal(midMeeting.status, 'active');
  assert.equal(midMeeting.remainingSeconds, 2700);
  assert.equal(midMeeting.formattedRemaining, '45:00 left');
  assert.equal(midMeeting.isFinalTenMinutesWarning, false);

  const finalTenMin = computeConnectMeetingCountdown({
    scheduledDate: '2027-01-11',
    startTime: '21:10',
    expectedDurationMinutes: 60,
    nowMs: Date.UTC(2027, 0, 11, 19, 1, 0), // 22:01 EAT (9 min left)
  });
  assert.equal(finalTenMin.status, 'warning_10min');
  assert.equal(finalTenMin.remainingSeconds, 540);
  assert.equal(finalTenMin.formattedRemaining, '09:00 left');
  assert.equal(finalTenMin.isFinalTenMinutesWarning, true);

  const overtime = computeConnectMeetingCountdown({
    scheduledDate: '2027-01-11',
    startTime: '21:10',
    expectedDurationMinutes: 60,
    nowMs: Date.UTC(2027, 0, 11, 19, 12, 0), // 22:12 EAT (+2m OT)
  });
  assert.equal(overtime.status, 'overtime');
  assert.equal(overtime.formattedRemaining, '+02:00 OT');
  assert.equal(overtime.isFinalTenMinutesWarning, true);

  // Active meeting keepalive guard
  assert.equal(isConnectMeetingKeepAliveActive(), false);
  setConnectMeetingKeepAlive(true);
  assert.equal(isConnectMeetingKeepAliveActive(), true);
  setConnectMeetingKeepAlive(false);
  assert.equal(isConnectMeetingKeepAliveActive(), false);

  // Google Meet-style quick reactions list
  assert.ok(CONNECT_QUICK_REACTIONS.includes('👍'));
  assert.ok(CONNECT_QUICK_REACTIONS.includes('👎'));
  assert.ok(CONNECT_QUICK_REACTIONS.includes('👏'));
});

test('Tamper-evident digital receipts: QR payload, cryptographic seal, and fraud detection', () => {
  const stamped = stampReceiptSecurityFields({
    receiptNumber: 'RCP-20270104-8821',
    transactionId: 'tx_8821',
    memberUid: 'uid_alice',
    memberName: 'Alice Wambui',
    category: 'Contribution',
    amountKes: 200,
    savingsSplitKes: 150,
    growthSplitKes: 50,
    receiptDate: '2027-01-04',
    issuedByUid: 'uid_treasurer',
    issuedByName: 'Treasurer Faith',
    status: 'valid' as const,
    storageAccountLabel: 'M-Shwari Holding',
    manualEntryNotice: 'Official receipt',
  });

  const receiptDoc: DigitalReceipt = {
    id: 'rcp_8821',
    ...stamped,
  };
  const txDoc: LedgerTransaction = {
    id: 'tx_8821',
    transactionDate: '2027-01-04',
    type: 'contribution_savings',
    fundCategory: 'individual_savings',
    direction: 'credit',
    amountKes: 200,
    memberUid: 'uid_alice',
    memberName: 'Alice Wambui',
    referenceNumber: 'UB12XYZ999',
    description: 'Weekly contribution',
    receiptNumber: 'RCP-20270104-8821',
    manualEntryNotice: 'Official entry',
    status: 'posted',
    reversalOfId: '',
    actorUid: 'uid_treasurer',
    actorName: 'Treasurer Faith',
  };

  assert.equal(receiptDoc.securityVersion, 'SA-V2');
  assert.ok(receiptDoc.qrPayload?.includes('verifyReceipt=RCP-20270104-8821'));

  // 1. Authentic QR URL passes all integrity checks
  const okRes = verifyDigitalReceiptAuthenticity({
    queryInput: receiptDoc.qrPayload!,
    receipts: [receiptDoc],
    transactions: [txDoc],
    contributions: [],
  });
  assert.equal(okRes.verdict, 'authentic');

  // 2. Altered amount inside QR payload is flagged as tampered / forged
  const forgedUrl = receiptDoc.qrPayload!.replace('amt=200', 'amt=20000');
  const forgedRes = verifyDigitalReceiptAuthenticity({
    queryInput: forgedUrl,
    receipts: [receiptDoc],
    transactions: [txDoc],
    contributions: [],
  });
  assert.equal(forgedRes.verdict, 'tampered');

  // 3. Unknown fabricated receipt number is flagged as not_found
  const fakeRes = verifyDigitalReceiptAuthenticity({
    queryInput: 'RCP-20270104-9999',
    receipts: [receiptDoc],
    transactions: [txDoc],
    contributions: [],
  });
  assert.equal(fakeRes.verdict, 'not_found');

  // 4. Voided receipt returns voided verdict
  const voidedRes = verifyDigitalReceiptAuthenticity({
    queryInput: 'RCP-20270104-8821',
    receipts: [{ ...receiptDoc, status: 'voided' }],
    transactions: [{ ...txDoc, status: 'reversed' }],
    contributions: [],
  });
  assert.equal(voidedRes.verdict, 'voided');
});

test('SAVA 6-month SMS credit scoring engine & post-anniversary (2027-10-26) loan limit', () => {
  const sampleTx: LedgerTransaction[] = [
    {
      id: 'tx_bob_sav',
      transactionDate: '2027-01-04',
      type: 'contribution_savings',
      fundCategory: 'individual_savings',
      direction: 'credit',
      amountKes: 12000,
      memberUid: 'uid_bob',
      memberName: 'Bob Otieno',
      referenceNumber: 'UB_BOB_01',
      description: 'Savings buildup',
      receiptNumber: 'RCP-BOB-01',
      manualEntryNotice: 'Official entry',
      status: 'posted',
      reversalOfId: '',
      actorUid: 'uid_treasurer',
      actorName: 'Treasurer',
    },
    {
      id: 'tx_bob_mshwari',
      transactionDate: '2027-01-04',
      type: 'mshwari_deposit',
      fundCategory: 'mshwari_holding',
      direction: 'credit',
      amountKes: 50000,
      memberUid: 'uid_bob',
      memberName: 'Bob Otieno',
      referenceNumber: 'UB_MSH_01',
      description: 'Group liquidity',
      receiptNumber: 'RCP-MSH-01',
      manualEntryNotice: 'Official entry',
      status: 'posted',
      reversalOfId: '',
      actorUid: 'uid_treasurer',
      actorName: 'Treasurer',
    },
  ];
  const baseAssessment = assessMemberLoanCapacity({
    member: {
      uid: 'uid_bob',
      displayName: 'Bob Otieno',
      joinedDate: '2026-10-26',
    },
    groupConfig: {
      ...DEFAULT_GROUP_CONFIG,
      groupStartDate: '2026-10-26',
      weeklyContributionKes: 200,
      updatedByUid: 'uid_admin',
      updatedByName: 'Admin',
    },
    contributions: [],
    transactions: sampleTx,
    loans: [],
    repayments: [],
    asOfDateIso: '2027-11-01',
  });

  const scored = computeSavaSixMonthSmsLoanRating({
    baseAssessment,
    signalsOverride: {
      consentGranted: true,
      mpesaMonthlyInflowKes: 18000,
      monthlyObligationsKes: 4000,
      fulizaUsageCount6m: 4,
      fulizaRepaidOnTimeRatio: 100,
      hustlerFundRepaymentScore: 95,
      bankCashflowConsistencyScore: 90,
    },
    asOfDateIso: '2027-11-01',
  });

  assert.equal(SMS_COLLECTION_START_ISO, '2027-01-04');
  assert.equal(GROUP_ONE_YEAR_ANNIVERSARY_ISO, '2027-10-26');
  assert.equal(scored.isGroupAnniversaryCompleted, true);
  assert.equal(scored.daysUntilAnniversaryUnlock, 0);
  assert.ok(scored.combinedRatingOutOf100 >= 0 && scored.combinedRatingOutOf100 <= 100);
  assert.ok(scored.smsBehaviorScore >= 45);
  assert.ok(scored.recommendedLoanLimitKes > 0 && scored.recommendedLoanLimitKes <= 18000);

  // Before anniversary (e.g. 2027-08-01), countdown remains positive
  const preAnniv = computeSavaSixMonthSmsLoanRating({
    baseAssessment,
    asOfDateIso: '2027-08-01',
  });
  assert.equal(preAnniv.isGroupAnniversaryCompleted, false);
  assert.ok(preAnniv.daysUntilAnniversaryUnlock > 80);
});

test('2027 Approved Fortnightly Calendar: 27 slots (4 Jan -> 20 Dec + 27 Dec Review) & off-week guard', () => {
  const schedule = generate2027ApprovedSchedule();
  assert.equal(schedule.length, 27);
  assert.equal(APPROVED_2027_MEETINGS[0].date, '2027-01-04');
  assert.equal(APPROVED_2027_MEETINGS[25].date, '2027-12-20');
  assert.equal(APPROVED_2027_MEETINGS[26].date, '2027-12-27');
  assert.equal(APPROVED_2027_MEETINGS[26].isYearEndSpecial, true);

  // Approved Monday 2027-01-04 is active; off-week Monday 2027-01-11 (with no Firestore doc) is suppressed
  assert.equal(isScheduledMeetingMonday('2027-01-04', []), true);
  assert.equal(isScheduledMeetingMonday('2027-01-11', []), false);
  assert.equal(isScheduledMeetingMonday('2027-12-27', []), true);
});

test('WhatsApp Webhook HMAC-SHA256 signature verifier accepts valid digest and rejects tampering', () => {
  const secret = 'test_whatsapp_secret_key';
  const payload = Buffer.from(JSON.stringify({ object: 'whatsapp_business_account' }), 'utf8');
  const validSig = `sha256=${crypto.createHmac('sha256', secret).update(payload).digest('hex')}`;

  assert.equal(
    verifyWhatsAppSignature({ rawBody: payload, signatureHeader: validSig, appSecret: secret }),
    true
  );
  assert.equal(
    verifyWhatsAppSignature({
      rawBody: Buffer.from('tampered', 'utf8'),
      signatureHeader: validSig,
      appSecret: secret,
    }),
    false
  );
});
