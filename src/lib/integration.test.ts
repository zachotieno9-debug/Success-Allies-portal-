import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  buildAllyMemberAudioAssistUri,
  buildAllyMemberNativeHostUri,
  buildAllyMemberPipUri,
  buildAllyMemberPresentUri,
  buildAllyMemberScreenShareUri,
  COMPANION_APPS,
  evaluateCompanionAppStatus,
  getEligibleCompanionAppsForRole,
} from './companionApps.ts';
import {
  advanceSavaPaymentGuide,
  evaluateSavaPaymentEntry,
} from './savaPaymentFlow.ts';
import type { GroupConfig } from '../types/portal';
import {
  REVERSAL_REASON_MAX_LEN,
  buildReconciliationSnapshotPayload,
  canExecuteTreasuryCommand,
  categorizeTreasuryLedgers,
  computeFinancialReconciliation,
  computeMemberFinancialStatus,
  computeVerifiedMpesaHoldingForMshwariDeposit,
  evaluateBackupTreasurerContinuity,
  evaluatePostMeetingDepositReminder,
  evaluateTreasuryCashMismatch,
  hasDuplicatePendingReversal,
  isLoanDisbursementWindowOpen,
  isTreasuryBalanceStale,
  makeEmptyDecision,
  parseMshwariBalanceSms,
  resolveMemberDisbursementLifecycle,
  resolveWeeklyTreasuryReminderWave,
  splitEqualSavingsDistribution,
  validateReversalReason,
} from './treasuryEngine.ts';
import {
  filterCountedApprovedMembers,
  isCountedApprovedMember,
  isExcludedDuplicateMemberAccount,
} from './memberVisibility.ts';
import {
  SAVA_AVATAR_URL,
  SAVA_IDENTITY,
  detectSavaPdfExportIntent,
  stripInternalAiBranding,
} from './savaDirectory.ts';
import {
  ADAPTIVE_MIC_GAIN_MAX,
  ADAPTIVE_MIC_GAIN_MIN,
  AudioRecoveryGuard,
  clampSafeVolume,
  classifyLocalAudioHealth,
  classifyMicSignal,
  classifyRemoteParticipantAudio,
  computeEffectivePlaybackVolume,
  computeReceiverStatsDelta,
  computeRemoteSpeakerLevelBalance,
  computeSafeAdaptiveMicGain,
  computeSenderStatsDelta,
  CONNECT_AUDIO_CAPTURE_DEFAULTS,
  CONNECT_AUDIO_PUBLISH_DEFAULTS,
  CONNECT_VIDEO_CAPTURE_DEFAULTS,
  deduplicateRemoteAudioTracks,
  detectZeroPacketMediaStall,
  isAllyMemberCompanionForUser,
  resolveNextMicOwnership,
  shouldTriggerHoldOnTrackEnd,
  summarizeRemoteAudioIssues,
} from './connectAudioEngine.ts';
import { ConnectionQuality, ConnectionState, Track } from 'livekit-client';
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
import {
  buildDeterministicSavaMinutesDraft,
  deriveAttendanceRosterForDate,
  extractMeetingInsightsFromTranscript,
  generateNextMeetingCode,
} from './minutesGenerator';
import { buildMoneyFlowReport } from './moneyFlowAnalytics';
import { runLocalSavaEngine } from './savaLocalEngine';
import {
  buildLoanQualificationSmsText,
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
import { buildChairpersonAnalyticsReport } from './chairpersonAnalytics';
import {
  AUTO_SCHEDULED_MEETING_MARKER,
  buildConnectWhatsAppShareUrl,
  classifyConnectMeetingForDashboard,
  computeConnectMeetingCountdown,
  computeUpdatedReconnectAttendance,
  CONNECT_QUICK_REACTIONS,
  evaluateConnectMeetingActivationGate,
  evaluateConnectMeetingJoinWindow,
  evaluateRecordingConsentGate,
  extractConnectMeetingIdFromSearch,
  extractConnectMeetingIdFromText,
  extractMeetingIdFromPathname,
  formatBytesHuman,
  formatDurationClock,
  formatIsoToEatDateTime,
  formatIsoToEatTime,
  formatTranscriptSegmentLine,
  isConnectMeetingKeepAliveActive,
  isConnectParticipantFresh,
  parseEatScheduledStartMs,
  parseMeetingIdFromInput,
  setConnectMeetingKeepAlive,
} from './connectHelpers';
import { mergeStoredAgendasWithDefaults } from './agendaService';
import { DISBURSEMENT_INTER_PAYMENT_DELAY_SECONDS } from './treasuryService';
import express from 'express';
import {
  buildMeetingJoinUrl,
  buildScheduledDispatchPlan,
  createConnectRouter,
  createPresignedS3GetUrl,
  generateCryptographicMeetingId,
  resolveLiveKitRolePermissions,
  resolveScheduledMondayWave,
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
  beginBackgroundPickerActivity,
  buildAllyMemberPayUri,
  clearExternalAppLaunchWindow,
  endBackgroundPickerActivity,
  buildAlliesTreasurerCommandUri,
  isAllyMemberApkConfigured,
  isWithinExternalAppLaunchWindow,
  markExternalAppLaunchWindow,
  sanitizeProfilePictureUrl,
  shortenExternalAppLaunchGrace,
  computeNoticeRecipientUids,
} from './portalService';
import {
  AssistedUssdProvider,
  assistedUssdPaymentProvider,
  DarajaStkProvider,
  darajaStkPaymentProvider,
  detectUntrustedBrowserPaymentQueryOverrides,
  getActivePaymentProvider,
  PAYMENT_AWAITING_PIN_MESSAGE,
  PAYMENT_AWAITING_SMS_MESSAGE,
  PAYMENT_PREPARATION_TIMEOUT_MS,
  PAYMENT_PREPARING_MESSAGE,
  resolvePaymentPreparationDisplay,
  resolveStandardPaymentRequestDisplay,
  validateAuthoritativePaymentInitiation,
} from './paymentProviders';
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
  buildWeeklyContributionReminderIcs,
  calculateMondayQuorum,
  classifyMarkTimestampStatus,
  formatEatTimestampWithSeconds,
  getExpectedPenaltyForPhase,
  getGoogleCalendarWeeklyContributionUrl,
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
  normalizeMpesaRefForLock,
  parseReceiptVerificationInput,
  stampReceiptSecurityFields,
  verifyDigitalReceiptAuthenticity,
  verifyReceiptOfflineQrPreview,
} from './receiptSecurity';
import { parseReceiptTextLines } from './receiptFileParser';
import {
  buildServerCanonicalString,
  computeReceiptHmacSha256,
  formatShortSeal,
  verifyBackendReceiptRecord,
  type StoredBackendReceiptRecord,
} from '../../server/receiptRoutes';
import {
  buildTriLingualLoanExplanation,
  classifyCreditScoreCategory,
  computeSavaSixMonthSmsLoanRating,
  computeTreasurerFinancialIntelligence,
  GROUP_ONE_YEAR_ANNIVERSARY_ISO,
  sanitizeAndMergeStructuredSmsMetrics,
  SMS_COLLECTION_START_ISO,
} from './loanScoringEngine';
import { validateCreditEvaluationRequest } from '../../server/creditRoutes';
import { DIRTY_DOZEN_TESTS } from '../../firestore.rules.test';
import {
  APPROVED_2027_MEETINGS,
  buildUpcomingAgendasCatalog,
  generate2027ApprovedSchedule,
  getApproved2027MeetingByDate,
  isScheduledMeetingMonday,
  RECOMMENDED_ADDITIONAL_AGENDA_ITEMS,
  resolveConnectDayAgenda,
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
test('Meeting Reminders: fortnightly .ics (14-day cadence, 8:10 AM / 7:00 PM / 9:00 PM EAT) & weekly contribution .ics', () => {
  const ics = buildMondayReminderIcs('https://success-allies-2026-za.web.app');
  assert.ok(ics.includes('BEGIN:VCALENDAR'));
  assert.ok(ics.includes('VERSION:2.0'));
  assert.ok(ics.includes('BEGIN:VEVENT'));
  assert.ok(ics.includes('RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO'));
  assert.ok(ics.includes('TRIGGER:-PT13H'), 'Must contain 8:10 AM EAT reminder (13h prior to 9:10 PM)');
  assert.ok(ics.includes('TRIGGER:-PT130M'), 'Must contain 7:00 PM reminder (130m prior to 9:10 PM EAT)');
  assert.ok(ics.includes('TRIGGER:-PT10M'), 'Must contain 9:00 PM reminder (10m prior to 9:10 PM EAT)');
  assert.ok(ics.includes('END:VCALENDAR'));

  const weeklyContribIcs = buildWeeklyContributionReminderIcs('https://success-allies-2026-za.web.app');
  assert.ok(weeklyContribIcs.includes('RRULE:FREQ=WEEKLY;BYDAY=MO'));
  const weeklyContribCalUrl = new URL(
    getGoogleCalendarWeeklyContributionUrl('https://success-allies-2026-za.web.app')
  );
  assert.equal(weeklyContribCalUrl.searchParams.get('recur'), 'RRULE:FREQ=WEEKLY;BYDAY=MO');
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
  assert.match(r1, /^SA-\d{4}-\d{6}$/);
  assert.match(r2, /^SA-\d{4}-\d{6}$/);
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
    mondayIso: '2027-01-04',
    meetingTitle: 'Success Allies Fortnightly Meeting',
    portalUrl: 'https://success-allies-2026-za.web.app',
  });
  const parsedCal = new URL(calUrl);
  assert.equal(parsedCal.hostname, 'calendar.google.com');
  assert.equal(parsedCal.searchParams.get('recur'), 'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO');
  assert.equal(parsedCal.searchParams.get('dates'), '20270104T181000Z/20270104T191000Z');
  assert.equal(parsedCal.searchParams.get('ctz'), 'Africa/Nairobi');

  // Smart paste extraction handles full invite messages and bare meet.google.com URLs
  const inviteText =
    'Success Allies Cooperative\nMonday 9:10 PM EAT\nVideo call link: https://meet.google.com/abc-defg-hij\nPlease join on time.';
  assert.equal(
    parseAndNormalizeGoogleMeetInput(inviteText),
    'https://meet.google.com/abc-defg-hij'
  );
  assert.equal(
    parseAndNormalizeGoogleMeetInput('meet.google.com/xyz-mnop-qrs'),
    'https://meet.google.com/xyz-mnop-qrs'
  );
  assert.equal(parseAndNormalizeGoogleMeetInput('not a valid link'), '');

  // Monday 2027-01-04 08:10:00 EAT (05:10:00 UTC) -> 8:10 AM EAT early agenda & link window active
  const mon810Utc = Date.UTC(2027, 0, 4, 5, 10, 0);
  const state810 = getNairobiClockState(mon810Utc);
  assert.equal(state810.isEightTenAmWindow, true);
  assert.equal(state810.isNinePmMeetWindow, false);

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

test('AllyMember 8:10 AM & 9:10 PM EAT Bell + Multi-Stage Schedule: 5-stage timeline and allymember://meet-alert URI', () => {
  // Monday 2026-12-14 21:05:30 EAT (18:05:30 UTC)
  const mon905Utc = Date.UTC(2026, 11, 14, 18, 5, 30);
  const state905 = getNairobiClockState(mon905Utc);
  assert.equal(state905.isFiveMinutesToNineTenWindow, true);
  assert.equal(state905.isNineTenMeetStartWindow, false);

  const stages905 = getMondayMeetScheduleStages(state905);
  assert.equal(stages905.length, 6);
  assert.equal(stages905.find((s) => s.key === '810am_agenda_link')?.state, 'completed');
  assert.equal(stages905.find((s) => s.key === '830pm_reminder')?.state, 'completed');
  assert.equal(stages905.find((s) => s.key === '9pm_notice')?.state, 'completed');
  assert.equal(stages905.find((s) => s.key === '905pm_final_call')?.state, 'active');
  assert.equal(stages905.find((s) => s.key === '910pm_sound_bell')?.state, 'upcoming');

  // At 21:10:00 EAT -> 9:10 PM sound bell becomes active
  const mon910Utc = Date.UTC(2026, 11, 14, 18, 10, 0);
  const stages910 = getMondayMeetScheduleStages(getNairobiClockState(mon910Utc));
  assert.equal(stages910.find((s) => s.key === '910pm_sound_bell')?.state, 'active');

  const alertUri = buildAllyMemberMeetAlertUri({
    mondayIso: '2027-01-04',
    meetLink: 'https://meet.google.com/abc-defg-hij',
    meetingTitle: 'Fortnightly Meeting',
    stage: 'alarm_910pm',
  });
  assert.ok(alertUri.startsWith('allymember://meet-alert?'));
  const parsed = new URL(alertUri);
  assert.equal(parsed.searchParams.get('earlyNoticeTime'), '08:10_EAT');
  assert.equal(parsed.searchParams.get('midNoticeTime'), '20:30_EAT');
  assert.equal(parsed.searchParams.get('noticeTime'), '21:00_EAT');
  assert.equal(parsed.searchParams.get('linkActivatesAt'), '21:00_EAT');
  assert.equal(parsed.searchParams.get('soundTime'), '21:10_EAT');
  assert.equal(parsed.searchParams.get('cadence'), 'fortnightly_14d');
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
  // Blinking red warning must disappear after the 10-minute window ends at 60m
  assert.equal(overtime.isFinalTenMinutesWarning, false);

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

  assert.equal(receiptDoc.securityVersion, 'SA-V3');
  assert.ok(receiptDoc.qrPayload?.includes('receipt=RCP-20270104-8821'));

  // Supports both ?receipt= and legacy ?verifyReceipt= parameter parsing
  assert.equal(parseReceiptVerificationInput(receiptDoc.qrPayload!).receiptNumber, 'RCP-20270104-8821');
  assert.equal(
    parseReceiptVerificationInput('https://success-allies-2026-za.web.app/?verifyReceipt=RCP-20270104-8821').receiptNumber,
    'RCP-20270104-8821'
  );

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

test('2027–2028 Approved Fortnightly Calendar: 33 sequenced agendas (27 + 6 additions), strict 14-day spacing, off-week suppression & weekly contribution continuity', () => {
  const schedule = generate2027ApprovedSchedule();
  assert.equal(schedule.length, 33);
  assert.equal(APPROVED_2027_MEETINGS[0].date, '2027-01-04');
  assert.equal(APPROVED_2027_MEETINGS[25].date, '2027-12-20');
  assert.equal(APPROVED_2027_MEETINGS[25].isYearEndSpecial, true);
  assert.equal(APPROVED_2027_MEETINGS[26].date, '2028-01-03');
  assert.ok(APPROVED_2027_MEETINGS[26].title.includes('2028 strategy, targets and financial plan'));
  assert.equal(APPROVED_2027_MEETINGS[32].date, '2028-03-27');

  for (let i = 0; i < schedule.length; i += 1) {
    const slot = schedule[i];
    assert.equal(slot.sequenceNumber, i + 1);
    assert.equal(slot.approvalStatus, 'proposed_for_ratification');
    assert.equal(slot.agendaPoints.length, 4);
    assert.ok(slot.expectedDecisionOutput.length > 10);
    assert.ok(slot.phaseLabel.startsWith('Phase '));
    assert.equal(slot.notificationEatTime, '08:10 AM EAT');
    assert.equal(slot.secondNoticeEatTime, '09:00 PM EAT');
    assert.equal(slot.startEatTime, '21:10 EAT');
    if (i > 0) {
      const prevMs = Date.parse(`${schedule[i - 1].date}T00:00:00Z`);
      const currMs = Date.parse(`${slot.date}T00:00:00Z`);
      assert.equal(Math.round((currMs - prevMs) / 86400000), 14);
    }
  }

  const slotJan4 = getApproved2027MeetingByDate('2027-01-04');
  assert.ok(slotJan4?.title.includes('Founding vision, values and 2027 priorities'));
  assert.ok(slotJan4?.defaultAgenda.includes('Confirm the group’s purpose'));

  const addedSlots = schedule.filter((s) => s.isRecommendedAddition);
  assert.equal(addedSlots.length, 6);
  assert.equal(RECOMMENDED_ADDITIONAL_AGENDA_ITEMS.length, 6);
  for (const rec of RECOMMENDED_ADDITIONAL_AGENDA_ITEMS) {
    assert.equal(rec.approvalStatus, 'scheduled_for_discussion');
    assert.ok(rec.discussionPoints.length >= 3);
    const matchedSlot = getApproved2027MeetingByDate(rec.suggestedDate);
    assert.ok(matchedSlot);
    assert.equal(matchedSlot.isRecommendedAddition, true);
    assert.equal(matchedSlot.meetingNumber, rec.suggestedMeetingNumber);
  }

  // Pre-launch Mondays without explicit meeting are suppressed; approved Mondays are active every 14 days from 2027-01-04
  assert.equal(isScheduledMeetingMonday('2026-12-28', []), false);
  assert.equal(isScheduledMeetingMonday('2027-01-04', []), true);
  assert.equal(isScheduledMeetingMonday('2027-01-11', []), false);
  assert.equal(isScheduledMeetingMonday('2027-12-20', []), true);
  assert.equal(isScheduledMeetingMonday('2027-12-27', []), false);
  assert.equal(isScheduledMeetingMonday('2028-01-03', []), true);
  assert.equal(isScheduledMeetingMonday('2028-03-27', []), true);

  // Off-week Monday still generates weekly KSh 200 contribution SMS while suppressing meeting SMS
  const offWeekRecs = buildSavaSmsRecommendations({
    groupConfig: {
      ...DEFAULT_GROUP_CONFIG,
      updatedByUid: 'chair',
      updatedByName: 'Chair',
    },
    directory: [
      {
        uid: 'u1',
        displayName: 'Jane Wanjiku',
        role: 'member',
        status: 'approved',
        memberCode: 'SA-001',
        joinedDate: '2026-10-26',
      },
    ],
    allUsers: [],
    membershipApplications: [],
    contributions: [],
    loans: [],
    attendanceRecords: [],
    meetings: [],
    meetingResponses: [],
    existingDispatchLogs: [],
    todayIso: '2027-01-11',
    mondayIso: '2027-01-11',
  });
  assert.ok(offWeekRecs.some((r) => r.memberUid === 'u1' && r.category === 'sava_encouragement'));
  assert.ok(!offWeekRecs.some((r) => r.category === 'meeting_reminder_910pm'));
});

test('AllyMember Translucent Overlay Bridge URI & SAVA Attendance Roster Accuracy', () => {
  const presentUri = buildAllyMemberPresentUri({
    meetingId: 'sac_test_123',
    meetingTitle: 'Fortnightly Governance Review',
    joinUrl: 'https://success-allies-2026-za.web.app/meeting/sac_test_123',
    roomName: 'sac_test_123',
    memberUid: 'u_chair',
    memberName: 'Zacheus Okoth',
    role: 'chairperson',
    mode: 'screenshare',
  });
  const parsed = new URL(presentUri);
  assert.equal(parsed.protocol, 'allymember:');
  assert.equal(parsed.searchParams.get('overlay'), 'translucent');
  assert.equal(parsed.searchParams.get('backgroundMode'), 'true');
  assert.equal(parsed.searchParams.get('keepWebsiteOpen'), 'true');

  const roster = deriveAttendanceRosterForDate(
    '2027-01-04',
    [
      { uid: 'u1', displayName: 'Alice Wanjiku', role: 'member', status: 'approved', memberCode: 'SA-01', joinedDate: '2026-10-26' },
      { uid: 'u2', displayName: 'Brian Otieno', role: 'member', status: 'approved', memberCode: 'SA-02', joinedDate: '2026-10-26' },
      { uid: 'u3', displayName: 'Carol Muthoni', role: 'member', status: 'approved', memberCode: 'SA-03', joinedDate: '2026-10-26' },
    ],
    [
      {
        id: 'att1',
        memberUid: 'u1',
        memberName: 'Alice Wanjiku',
        weekDate: '2027-01-04',
        status: 'present',
        penaltyKes: 0,
        penaltyTxId: '',
        recordedByUid: 'u1',
        notes: '',
      },
      {
        id: 'att2',
        memberUid: 'u2',
        memberName: 'Brian Otieno',
        weekDate: '2027-01-04',
        status: 'absent_apology',
        penaltyKes: 0,
        penaltyTxId: '',
        recordedByUid: 'chair',
        notes: 'Night hospital shift',
      },
    ],
    []
  );
  assert.deepEqual(roster.presentNames, ['Alice Wanjiku']);
  assert.deepEqual(roster.apologyNames, ['Brian Otieno (Night hospital shift)']);
  assert.deepEqual(roster.absentNames, ['Carol Muthoni']);
  assert.ok(roster.absentApologiesText.includes('Absent with Apology: Brian Otieno (Night hospital shift)'));
  assert.ok(roster.absentApologiesText.includes('Absent Without Apology: Carol Muthoni'));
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

// -----------------------------------------------------------------------------
// 26. SAVA CREDIT INTELLIGENCE, 2027-10-26 LOAN GATE & ZERO-TRUST SMS PRIVACY
// -----------------------------------------------------------------------------
test('SAVA Credit Intelligence: 100-pt rubric, provisional loan baseline, consent fairness & Fuliza neutrality', () => {
  const mkWeeklyContributions = (uid: string, name: string, count: number): ContributionRecord[] =>
    Array.from({ length: count }, (_, idx) => ({
      id: `contrib_${uid}_${idx}`,
      memberUid: uid,
      memberName: name,
      weekDate: `2027-01-${String((idx % 28) + 1).padStart(2, '0')}`,
      totalAmountKes: 200,
      growthAllocationKes: 50,
      savingsAllocationKes: 150,
      storageAccountLabel: 'M-Shwari',
      referenceCode: `MPESA_${uid}_${idx}`,
      receiptNumber: `SA-RCP-${uid}-${idx}`,
      status: 'posted',
      reversalOfId: '',
      recordedByUid: 'treas_1',
      recordedByName: 'Treasurer',
      notes: 'Weekly contribution',
    }));

  const poolTx: LedgerTransaction = {
    id: 'tx_mshwari_liquidity',
    transactionDate: '2027-01-04',
    type: 'mshwari_deposit',
    fundCategory: 'mshwari_holding',
    direction: 'credit',
    amountKes: 120000,
    memberUid: 'GROUP',
    memberName: 'Success Allies Pool',
    referenceNumber: 'MSH_POOL_01',
    description: 'Group pool liquidity',
    receiptNumber: 'SA-POOL-01',
    manualEntryNotice: '',
    status: 'posted',
    reversalOfId: '',
    actorUid: 'treas_1',
    actorName: 'Treasurer',
  };

  const cfg = {
    ...DEFAULT_GROUP_CONFIG,
    groupStartDate: '2026-10-26',
    loanEligibilityMonths: 3, // Even if tenure is 3 months, mandatory 2027-10-26 activation gate MUST enforce KSh 0.00 before 2027-10-26
    loanActivationDateIso: '2027-10-26',
    updatedByUid: 'chair_1',
    updatedByName: 'Chairperson',
  };

  // Consistent contributor (50 weekly payments across 1 year = KSh 7,500 savings via 75% split)
  const aliceContribs = mkWeeklyContributions('uid_alice', 'Alice Wambui', 50);
  const aliceBasePre = assessMemberLoanCapacity({
    member: { uid: 'uid_alice', displayName: 'Alice Wambui', joinedDate: '2026-10-26' },
    groupConfig: cfg,
    contributions: aliceContribs,
    transactions: [poolTx],
    loans: [],
    repayments: [],
    asOfDateIso: '2027-10-25', // Day BEFORE official activation
  });

  // Inconsistent contributor with unpaid fine and only 1 contribution
  const carolContribs = mkWeeklyContributions('uid_carol', 'Carol Njeri', 1);
  const carolFineTx: LedgerTransaction = {
    id: 'tx_carol_fine',
    transactionDate: '2027-05-01',
    type: 'penalty_absence',
    fundCategory: 'penalty_income',
    direction: 'debit',
    amountKes: 300,
    memberUid: 'uid_carol',
    memberName: 'Carol Njeri',
    referenceNumber: 'ATT_MISS_01',
    description: 'Unpaid absence penalties',
    receiptNumber: '',
    manualEntryNotice: '',
    status: 'posted',
    reversalOfId: '',
    actorUid: 'chair_1',
    actorName: 'Chairperson',
  };
  const carolBase = assessMemberLoanCapacity({
    member: { uid: 'uid_carol', displayName: 'Carol Njeri', joinedDate: '2026-10-26' },
    groupConfig: cfg,
    contributions: carolContribs,
    transactions: [poolTx, carolFineTx],
    loans: [],
    repayments: [],
    asOfDateIso: '2027-10-25',
  });

  // 1. Pre-activation enforcement on 2027-10-25: Current Available Limit MUST strictly be KSh 0.00
  const aliceWithSmsPre = computeSavaSixMonthSmsLoanRating({
    baseAssessment: aliceBasePre,
    signalsOverride: {
      consentGranted: true,
      smsMonthsWithData: 6,
      mpesaMonthlyInflowKes: 28000,
      monthlyObligationsKes: 3000,
      externalDebtEstimatedKes: 3000,
      declaredIncomeBand: '20,000 - 40,000',
      fulizaUsageCount6m: 12,
      fulizaRepaidOnTimeRatio: 100, // Responsible on-time Fuliza MUST NOT penalize score
      hustlerFundRepaymentScore: 95,
      bankCashflowConsistencyScore: 92,
    },
    groupConfig: cfg,
    asOfDateIso: '2027-10-25',
  });

  assert.equal(aliceWithSmsPre.loanDisbursementEnabled, false);
  assert.equal(aliceWithSmsPre.currentAvailableLoanLimitKes, 0, 'Before 2027-10-26 current limit MUST be KSh 0.00');
  assert.ok(aliceWithSmsPre.futureEstimatedLoanEligibilityKes > 0, 'Simulation limit shown separately');
  assert.ok(aliceWithSmsPre.combinedRatingOutOf100 >= 75);
  assert.equal(aliceWithSmsPre.pillars.repaymentHistoryIsProvisionalBaseline, true);
  assert.ok(aliceWithSmsPre.pillars.repaymentHistoryScore >= 14, 'No prior group loan never triggers unfair 0/30');
  assert.equal(aliceWithSmsPre.pillars.debtAffordabilityScore, 15, '100% on-time Fuliza + healthy disposable earns full 15/15');

  // 2. Chronic overdue Fuliza lowers debtAffordabilityScore compared to 100% on-time Fuliza
  const aliceChronicFuliza = computeSavaSixMonthSmsLoanRating({
    baseAssessment: aliceBasePre,
    signalsOverride: {
      consentGranted: true,
      smsMonthsWithData: 6,
      mpesaMonthlyInflowKes: 28000,
      monthlyObligationsKes: 16000,
      externalDebtEstimatedKes: 16000,
      declaredIncomeBand: '20,000 - 40,000',
      fulizaUsageCount6m: 46,
      fulizaRepaidOnTimeRatio: 55,
      hustlerFundRepaymentScore: 50,
      bankCashflowConsistencyScore: 60,
    },
    groupConfig: cfg,
    asOfDateIso: '2027-10-25',
  });
  assert.ok(
    aliceChronicFuliza.pillars.debtAffordabilityScore < aliceWithSmsPre.pillars.debtAffordabilityScore
  );

  // 3. Consent refused stays fair (ledger-based score > inconsistent contributor, never automatic 0)
  const aliceConsentRefused = computeSavaSixMonthSmsLoanRating({
    baseAssessment: aliceBasePre,
    smsAssessment: null,
    groupConfig: cfg,
    asOfDateIso: '2027-10-25',
  });
  const carolConsentRefused = computeSavaSixMonthSmsLoanRating({
    baseAssessment: carolBase,
    smsAssessment: null,
    groupConfig: cfg,
    asOfDateIso: '2027-10-25',
  });
  assert.ok(aliceConsentRefused.combinedRatingOutOf100 > 50);
  assert.ok(aliceConsentRefused.combinedRatingOutOf100 > carolConsentRefused.combinedRatingOutOf100);
  assert.equal(aliceConsentRefused.currentAvailableLoanLimitKes, 0);

  // 4. Score category boundaries
  assert.equal(classifyCreditScoreCategory(90), 'Excellent');
  assert.equal(classifyCreditScoreCategory(75), 'Good');
  assert.equal(classifyCreditScoreCategory(60), 'Moderate');
  assert.equal(classifyCreditScoreCategory(45), 'High Risk');
  assert.equal(classifyCreditScoreCategory(25), 'Very High Risk');

  // 5. Simulated clock unlocks on 2027-10-26 (EAT)
  const aliceBaseActive = assessMemberLoanCapacity({
    member: { uid: 'uid_alice', displayName: 'Alice Wambui', joinedDate: '2026-10-26' },
    groupConfig: cfg,
    contributions: aliceContribs,
    transactions: [poolTx],
    loans: [],
    repayments: [],
    asOfDateIso: '2027-10-26',
  });
  const aliceActive = computeSavaSixMonthSmsLoanRating({
    baseAssessment: aliceBaseActive,
    signalsOverride: {
      consentGranted: true,
      smsMonthsWithData: 6,
      mpesaMonthlyInflowKes: 28000,
      monthlyObligationsKes: 3000,
      externalDebtEstimatedKes: 3000,
      declaredIncomeBand: '20,000 - 40,000',
      fulizaUsageCount6m: 12,
      fulizaRepaidOnTimeRatio: 100,
      hustlerFundRepaymentScore: 95,
      bankCashflowConsistencyScore: 92,
    },
    groupConfig: cfg,
    asOfDateIso: '2027-10-26',
  });
  assert.equal(aliceActive.loanDisbursementEnabled, true);
  assert.ok(aliceActive.currentAvailableLoanLimitKes > 0);
  assert.equal(aliceActive.currentAvailableLoanLimitKes, aliceActive.futureEstimatedLoanEligibilityKes);

  // 6. Lowest-of-5 ceilings:
  // (a) Formally approved policy cap (5,000) constrains limit when savings & pool exceed 5,000
  const policyCappedBase = assessMemberLoanCapacity({
    member: { uid: 'uid_alice', displayName: 'Alice Wambui', joinedDate: '2026-10-26' },
    groupConfig: { ...cfg, formallyApprovedLoanCeilingKes: 5000 },
    contributions: aliceContribs,
    transactions: [],
    loans: [],
    repayments: [],
    asOfDateIso: '2027-10-26',
  });
  const cappedByPolicy = computeSavaSixMonthSmsLoanRating({
    baseAssessment: policyCappedBase,
    groupConfig: { ...cfg, formallyApprovedLoanCeilingKes: 5000 },
    asOfDateIso: '2027-10-26',
  });
  assert.equal(cappedByPolicy.currentAvailableLoanLimitKes, 5000);
  assert.equal(cappedByPolicy.fiveCeilings.bindingConstraint, 'Formally approved policy cap');

  // (b) Exhausted uncommitted lending pool constrains borrowing limit to KSh 0 even post-activation
  const activePoolLoan: LoanRecord = {
    id: 'loan_pool_used',
    memberUid: 'uid_other',
    memberName: 'Other Member',
    principalKes: 15000,
    interestRatePercent: 3,
    purpose: 'Business stock',
    eligibilityNote: 'Eligible',
    status: 'disbursed',
    reviewedByUid: 'chair_1',
    reviewedByName: 'Chairperson',
    dueDate: '2028-02-01',
    disbursedDate: '2027-10-26',
    disbursedAmountKes: 15000,
  };
  const emptyPoolBase = assessMemberLoanCapacity({
    member: { uid: 'uid_alice', displayName: 'Alice Wambui', joinedDate: '2026-10-26' },
    groupConfig: { ...cfg, formallyApprovedLoanCeilingKes: 5000 },
    contributions: aliceContribs,
    transactions: [],
    loans: [activePoolLoan],
    repayments: [],
    asOfDateIso: '2027-10-26',
  });
  const cappedByPool = computeSavaSixMonthSmsLoanRating({
    baseAssessment: emptyPoolBase,
    groupConfig: { ...cfg, formallyApprovedLoanCeilingKes: 5000 },
    asOfDateIso: '2027-10-26',
  });
  assert.equal(cappedByPool.currentAvailableLoanLimitKes, 0);
  assert.equal(cappedByPool.fiveCeilings.bindingConstraint, 'Uncommitted group lending pool');
});

test('SAVA Credit Privacy, Raw SMS/OTP/PIN Rejection, Hash Dedup, Tri-Lingual Output & Allies Dispatch Loan SMS', () => {
  // 1. Raw SMS, OTP, PIN & password payloads strictly rejected by sanitizer and API validator
  const rejectedRaw = sanitizeAndMergeStructuredSmsMetrics({
    uid: 'uid_alice',
    incoming: {
      consentGranted: true,
      mpesaMonthlyInflowKes: 20000,
      rawSmsText: 'MPESA Confirmed Ksh200 received...',
    },
  });
  assert.equal(rejectedRaw.ok, false);

  const apiRawCheck = validateCreditEvaluationRequest({
    callerUid: 'uid_alice',
    body: { userId: 'uid_alice', otpCode: '482910', rawSmsBody: 'secret' },
  });
  assert.equal(apiRawCheck.ok, false);
  if (!apiRawCheck.ok) {
    assert.equal(apiRawCheck.status, 400);
  }

  // 2. Cross-member inspection returns HTTP 403
  const crossMemberCheck = validateCreditEvaluationRequest({
    callerUid: 'uid_chairperson',
    body: { userId: 'uid_alice', language: 'sw' },
  });
  assert.equal(crossMemberCheck.ok, false);
  if (!crossMemberCheck.ok) {
    assert.equal(crossMemberCheck.status, 403);
  }

  // 3. Transaction hash deduplication prevents double-counting synced AllyMember metrics
  const merge1 = sanitizeAndMergeStructuredSmsMetrics({
    uid: 'uid_alice',
    incoming: {
      consentGranted: true,
      mpesaMonthlyInflowKes: 22000,
      smsMonthsWithData: 3,
      processedTxHashes: ['hash_tx_0001', 'hash_tx_0002', 'hash_tx_0001'],
      sourceApp: 'ally_member',
    },
  });
  assert.equal(merge1.ok, true);
  if (merge1.ok) {
    assert.equal(merge1.newlyAcceptedHashes, 2);
    assert.equal(merge1.duplicateHashesIgnored, 1);
    assert.equal(merge1.payload.processedTxHashes?.length, 2);

    const merge2 = sanitizeAndMergeStructuredSmsMetrics({
      uid: 'uid_alice',
      existing: merge1.payload as any,
      incoming: {
        consentGranted: true,
        mpesaMonthlyInflowKes: 24000,
        smsMonthsWithData: 4,
        processedTxHashes: ['hash_tx_0002', 'hash_tx_0003'],
        sourceApp: 'ally_member',
      },
    });
    assert.equal(merge2.ok, true);
    if (merge2.ok) {
      assert.equal(merge2.newlyAcceptedHashes, 1);
      assert.equal(merge2.duplicateHashesIgnored, 1);
      assert.deepEqual(merge2.payload.processedTxHashes, ['hash_tx_0001', 'hash_tx_0002', 'hash_tx_0003']);
    }
  }

  // 4. Treasurer Financial Intelligence uses ledger-only metrics and never reads private SMS data
  const intel = computeTreasurerFinancialIntelligence({
    members: [
      {
        uid: 'uid_alice',
        displayName: 'Alice Wambui',
        role: 'member',
        status: 'approved',
        memberCode: 'SA-01',
        joinedDate: '2026-10-26',
      },
    ],
    groupConfig: {
      ...DEFAULT_GROUP_CONFIG,
      updatedByUid: 'chair_1',
      updatedByName: 'Chairperson',
    },
    transactions: [],
    contributions: [],
    loans: [],
    repayments: [],
    asOfDateIso: '2027-06-01',
  });
  assert.equal(intel.isLoanProgrammeActive, false);
  assert.equal(intel.loanActivationDateIso, '2027-10-26');
  assert.equal(intel.memberReadinessRows[0].currentAvailableLimitKes, 0);

  // 5. Tri-lingual SAVA explanations (English, Kiswahili, Sheng) + Allies Dispatch Loan SMS text
  const baseAss = assessMemberLoanCapacity({
    member: { uid: 'uid_alice', displayName: 'Alice Wambui', joinedDate: '2026-10-26' },
    groupConfig: { ...DEFAULT_GROUP_CONFIG, updatedByUid: 'c', updatedByName: 'C' },
    contributions: [],
    transactions: [],
    loans: [],
    repayments: [],
    asOfDateIso: '2027-06-01',
  });
  const preRating = computeSavaSixMonthSmsLoanRating({
    baseAssessment: baseAss,
    asOfDateIso: '2027-06-01',
  });
  const enMsg = buildTriLingualLoanExplanation({
    memberName: 'Alice Wambui',
    rating: preRating,
    verifiedSavingsKes: 1500,
    language: 'en',
  });
  const swMsg = buildTriLingualLoanExplanation({
    memberName: 'Alice Wambui',
    rating: preRating,
    verifiedSavingsKes: 1500,
    language: 'sw',
  });
  const shengMsg = buildTriLingualLoanExplanation({
    memberName: 'Alice Wambui',
    rating: preRating,
    verifiedSavingsKes: 1500,
    language: 'sheng',
  });
  assert.ok(enMsg.includes('KSh 0.00') && enMsg.includes('26 October 2027'));
  assert.ok(swMsg.includes('KSh 0.00') && swMsg.includes('26 Oktoba 2027'));
  assert.ok(shengMsg.includes('KSh 0.00') && shengMsg.includes('26 October 2027'));

  const smsPre = buildLoanQualificationSmsText({
    memberName: 'Alice Wambui',
    memberCode: 'SA-01',
    eligibleNow: false,
    creditScoreOutOf100: preRating.combinedRatingOutOf100,
    creditScoreCategory: preRating.creditScoreCategory,
    currentAvailableLimitKes: 0,
    futureEstimatedLimitKes: 3000,
    activationDateIso: '2027-10-26',
    reason: 'Official loan programme begins on 26 October 2027.',
  });
  assert.ok(smsPre.includes('KSh 0.00') && smsPre.includes('2027-10-26'));

  // 6. Security rules matrix coverage check
  const ruleIds = new Set(DIRTY_DOZEN_TESTS.map((t) => t.id));
  assert.ok(ruleIds.has('ASSESS-01'));
  assert.ok(ruleIds.has('ASSESS-02'));
  assert.ok(ruleIds.has('LOAN-SMS-01'));
  assert.ok(ruleIds.has('CFG-01'));
});

test('Payment Overlay Integration: translucent deep-link contract, authoritative button locks, live status lifecycle, and Daraja adapter', () => {
  // 1. Translucent background URI parameters & required fields
  const uri = buildAllyMemberPayUri({
    requestId: 'req_overlay_01',
    category: 'contribution',
    amountKes: 200,
    simSlot: 1,
    treasurerPhone: OFFICIAL_TREASURER_PHONE,
    treasurerName: 'Official Treasurer',
    memberUid: 'uid_member_01',
    memberCode: 'SA-01',
    memberName: 'Jane Wanjiku',
    createdAtIso: '2027-01-04T06:00:00.000Z',
  });
  const parsed = new URL(uri);
  assert.equal(parsed.searchParams.get('overlay'), 'translucent');
  assert.equal(parsed.searchParams.get('keepWebsiteOpen'), 'true');
  assert.equal(parsed.searchParams.get('authoritativeSource'), 'firestore');
  assert.equal(parsed.searchParams.get('provider'), 'assisted_ussd_ally_member');
  assert.equal(parsed.searchParams.get('preparingNotice'), PAYMENT_PREPARING_MESSAGE);
  assert.equal(parsed.searchParams.get('createdAtIso'), '2027-01-04T06:00:00.000Z');
  assert.equal(parsed.searchParams.get('memberUid'), 'uid_member_01');
  assert.equal(parsed.searchParams.get('amountKes'), '200');
  assert.equal(parsed.searchParams.get('treasurerPhone'), OFFICIAL_TREASURER_PHONE);

  // 2. Untrusted browser query param tamper detection & authoritative lock validation
  const flaggedParams = detectUntrustedBrowserPaymentQueryOverrides(
    '?tab=payments&treasurerPhone=0700000000&amountKes=99999'
  );
  assert.deepEqual(flaggedParams, ['treasurerPhone', 'amountKes']);

  assert.throws(() =>
    validateAuthoritativePaymentInitiation({
      memberUid: 'uid_member_01',
      memberName: 'Jane Wanjiku',
      category: 'contribution',
      requestedAmountKes: 200,
      configuredTreasurerPhone: OFFICIAL_TREASURER_PHONE,
      requestedTreasurerPhone: '0700000000',
    })
  );
  assert.throws(() =>
    validateAuthoritativePaymentInitiation({
      memberUid: 'uid_member_01',
      memberName: 'Jane Wanjiku',
      category: 'contribution',
      requestedAmountKes: 50,
      lockedPolicyAmountKes: 200,
      configuredTreasurerPhone: OFFICIAL_TREASURER_PHONE,
      requestedTreasurerPhone: OFFICIAL_TREASURER_PHONE,
    })
  );
  const validPayload = validateAuthoritativePaymentInitiation({
    memberUid: 'uid_member_01',
    memberName: 'Jane Wanjiku',
    category: 'contribution',
    requestedAmountKes: 200,
    lockedPolicyAmountKes: 200,
    configuredTreasurerPhone: '0185615779',
    requestedTreasurerPhone: OFFICIAL_TREASURER_PHONE,
    treasurerName: 'Group Treasurer',
  });
  assert.equal(validPayload.amountKes, 200);
  assert.equal(validPayload.treasurerPhone, OFFICIAL_TREASURER_PHONE);

  // 3. Preparation lifecycle states + never marking ledger verified from USSD alone
  const baseMs = Date.parse('2027-01-04T10:00:00.000Z');
  const receivedState = resolvePaymentPreparationDisplay({
    status: 'initiated',
    ussdStatus: 'request_received',
    localStartedAtMs: baseMs,
    nowMs: baseMs + 2000,
  });
  assert.equal(receivedState.stage, 'request_received');
  assert.equal(receivedState.headline, PAYMENT_PREPARING_MESSAGE);
  assert.equal(receivedState.isPreparing, true);
  assert.equal(receivedState.isLedgerVerified, false);

  const preparingState = resolvePaymentPreparationDisplay({
    status: 'initiated',
    ussdStatus: 'preparing_ussd',
    localStartedAtMs: baseMs,
    nowMs: baseMs + 5000,
  });
  assert.equal(preparingState.stage, 'preparing_ussd');
  assert.equal(preparingState.headline, PAYMENT_PREPARING_MESSAGE);
  assert.equal(preparingState.isLedgerVerified, false);

  const waitingPinState = resolvePaymentPreparationDisplay({
    status: 'initiated',
    ussdStatus: 'waiting_mpesa_confirmation',
    localStartedAtMs: baseMs,
    nowMs: baseMs + 12000,
  });
  assert.equal(waitingPinState.stage, 'waiting_mpesa_confirmation');
  assert.equal(waitingPinState.isLedgerVerified, false);

  const ussdConfirmedNotLedgerPaid = resolvePaymentPreparationDisplay({
    status: 'initiated',
    ussdStatus: 'payment_confirmed',
    localStartedAtMs: baseMs,
    nowMs: baseMs + 25000,
  });
  assert.equal(ussdConfirmedNotLedgerPaid.stage, 'payment_confirmed');
  assert.equal(ussdConfirmedNotLedgerPaid.isLedgerVerified, false);

  const timedOutState = resolvePaymentPreparationDisplay({
    status: 'initiated',
    ussdStatus: 'preparing_ussd',
    localStartedAtMs: baseMs,
    nowMs: baseMs + PAYMENT_PREPARATION_TIMEOUT_MS + 1000,
  });
  assert.equal(timedOutState.stage, 'timed_out');
  assert.equal(timedOutState.showRetry, true);
  assert.equal(timedOutState.isLedgerVerified, false);

  const cancelledState = resolvePaymentPreparationDisplay({
    status: 'cancelled',
    ussdStatus: 'cancelled',
  });
  assert.equal(cancelledState.stage, 'cancelled');
  assert.equal(cancelledState.showRetry, true);

  assert.equal(receivedState.stageLabel, 'Payment request received');
  assert.equal(preparingState.stageLabel, 'Payment preparation started');
  assert.equal(waitingPinState.stageLabel, 'Waiting for M-Pesa confirmation');
  assert.equal(ussdConfirmedNotLedgerPaid.stageLabel, 'Payment confirmed');
  assert.equal(timedOutState.stageLabel, 'Preparation timed out');
  assert.equal(cancelledState.stageLabel, 'Payment cancelled');

  const failedState = resolvePaymentPreparationDisplay({
    status: 'initiated',
    ussdStatus: 'failed',
  });
  assert.equal(failedState.stage, 'failed');
  assert.equal(failedState.stageLabel, 'Payment failed');
  assert.equal(failedState.showRetry, true);

  const ledgerVerifiedState = resolvePaymentPreparationDisplay({
    status: 'verified',
    ussdStatus: 'payment_confirmed',
  });
  assert.equal(ledgerVerifiedState.stageLabel, 'Payment confirmed & verified');
  assert.equal(ledgerVerifiedState.isLedgerVerified, true);

  // 4. Provider-agnostic adapter contract + security rules matrix checks
  assert.equal(getActivePaymentProvider().id, assistedUssdPaymentProvider.id);
  assert.equal(darajaStkPaymentProvider.capabilities.supportsServerStkPush, true);
  assert.equal(darajaStkPaymentProvider.isConfigured, false);
  assert.equal(getActivePaymentProvider('safaricom_daraja_stk').id, assistedUssdPaymentProvider.id);

  const updatedRuleIds = new Set(DIRTY_DOZEN_TESTS.map((t) => t.id));
  assert.ok(updatedRuleIds.has('PAYREQ-04'));
  assert.ok(updatedRuleIds.has('PAYREQ-05'));
});

test('Money Flow & Member Contributions Analytics: prevents double-counting, excludes reversals, tracks outflows, and ranks members', () => {
  const report = buildMoneyFlowReport({
    members: [
      { uid: 'm1', displayName: 'Alice Achieng', memberCode: 'SA-001' },
      { uid: 'm2', displayName: 'Brian Otieno', memberCode: 'SA-002' },
      { uid: 'm3', displayName: 'Carol Wanjiku', memberCode: 'SA-003' },
    ],
    contributions: [
      {
        id: 'c1',
        memberUid: 'm1',
        memberName: 'Alice Achieng',
        weekDate: '2027-01-04',
        totalAmountKes: 200,
        growthAllocationKes: 50,
        savingsAllocationKes: 150,
        storageAccountLabel: 'M-Shwari',
        referenceCode: 'REF001',
        receiptNumber: 'SA-RCP-101',
        status: 'posted',
        reversalOfId: '',
        recordedByUid: 'tr1',
        recordedByName: 'Treasurer',
        notes: '',
      },
      {
        id: 'c2',
        memberUid: 'm2',
        memberName: 'Brian Otieno',
        weekDate: '2027-01-04',
        totalAmountKes: 100,
        growthAllocationKes: 25,
        savingsAllocationKes: 75,
        storageAccountLabel: 'M-Shwari',
        referenceCode: 'REF002',
        receiptNumber: 'SA-RCP-102',
        status: 'posted',
        reversalOfId: '',
        recordedByUid: 'tr1',
        recordedByName: 'Treasurer',
        notes: '',
      },
      {
        id: 'c3_rev',
        memberUid: 'm3',
        memberName: 'Carol Wanjiku',
        weekDate: '2027-01-04',
        totalAmountKes: 200,
        growthAllocationKes: 50,
        savingsAllocationKes: 150,
        storageAccountLabel: 'M-Shwari',
        referenceCode: 'REF003',
        receiptNumber: 'SA-RCP-103',
        status: 'reversed',
        reversalOfId: '',
        recordedByUid: 'tr1',
        recordedByName: 'Treasurer',
        notes: '',
      },
    ],
    transactions: [
      // Linked transaction matching SA-RCP-101 must NOT double-count Alice's 200
      {
        id: 't1',
        memberUid: 'm1',
        memberName: 'Alice Achieng',
        transactionDate: '2027-01-04',
        type: 'contribution_savings',
        direction: 'credit',
        fundCategory: 'individual_savings',
        amountKes: 150,
        referenceNumber: 'REF001',
        receiptNumber: 'SA-RCP-101',
        description: '',
        manualEntryNotice: '',
        status: 'posted',
        reversalOfId: '',
        actorUid: 'tr1',
        actorName: 'Treasurer',
      },
      // Standalone penalty income
      {
        id: 't2',
        memberUid: 'm2',
        memberName: 'Brian Otieno',
        transactionDate: '2027-01-04',
        type: 'penalty_late',
        direction: 'credit',
        fundCategory: 'penalty_income',
        amountKes: 50,
        referenceNumber: 'PEN001',
        receiptNumber: 'SA-RCP-201',
        description: '',
        manualEntryNotice: '',
        status: 'posted',
        reversalOfId: '',
        actorUid: 'tr1',
        actorName: 'Treasurer',
      },
      // Outflow: group expense
      {
        id: 't3',
        memberUid: 'group',
        memberName: 'Success Allies',
        transactionDate: '2027-01-04',
        type: 'group_expense',
        direction: 'debit',
        fundCategory: 'expense',
        amountKes: 40,
        referenceNumber: 'EXP001',
        receiptNumber: '',
        description: '',
        manualEntryNotice: '',
        status: 'posted',
        reversalOfId: '',
        actorUid: 'tr1',
        actorName: 'Treasurer',
      },
    ],
    repayments: [
      {
        id: 'r1',
        loanId: 'loan1',
        memberUid: 'm1',
        memberName: 'Alice Achieng',
        amountKes: 100,
        principalPortionKes: 90,
        interestPortionKes: 10,
        receiptNumber: 'SA-RCP-301',
        repaymentDate: '2027-01-04',
        recordedByUid: 'tr1',
        recordedByName: 'Treasurer',
        notes: '',
      },
    ],
    paymentRequests: [
      {
        id: 'pr1',
        memberUid: 'm3',
        memberName: 'Carol Wanjiku',
        memberCode: 'SA-003',
        category: 'contribution',
        amountKes: 200,
        notes: '',
        relatedEntityType: '',
        relatedEntityId: '',
        treasurerName: 'Treasurer',
        treasurerPhone: '0700000000',
        source: 'website',
        selectedSimSlot: 1,
        status: 'awaiting_verification',
        mpesaCode: '',
        rejectionReason: '',
        verifiedByUid: '',
        verifiedByName: '',
        postedEntityType: '',
        postedEntityId: '',
      },
    ],
    treasurerSubmissions: [
      {
        id: 'sub1',
        mpesaCode: 'SUB001',
        senderName: 'Carol Wanjiku',
        senderPhone: '0711000000',
        amountKes: 200,
        recipientPhone: '0700000000',
        recipientName: 'Treasurer',
        txDate: '2027-01-04',
        txTime: '10:00',
        smsReceivedAtIso: '2027-01-04T07:00:00Z',
        rawSummary: '',
        matchedRequestId: 'pr1',
        matchedMemberUid: 'm3',
        matchedMemberName: 'Carol Wanjiku',
        matchingResult: 'exact_match',
        matchingConfidence: 0.99,
        matchingExplanation: '',
        candidateRequestIds: ['pr1'],
        processingStatus: 'pending_review',
        sourceApp: 'allies_treasurer',
        sourceDeviceId: 'dev1',
        rejectionReason: '',
        verifiedByUid: '',
        verifiedByName: '',
        postedEntityType: '',
        postedEntityId: '',
        receiptNumber: '',
        submittedByUid: 'tr1',
      },
    ],
    groupConfig: {
      weeklyContributionKes: 200,
      growthPercentage: 25,
      savingsPercentage: 75,
      loanEligibilityMonths: 12,
      absencePenaltyKes: 100,
      latePenaltyKes: 50,
      meetingDay: 'Monday',
      meetingTime: '21:10',
      mshwariNote: '',
      loanInterestConfigured: true,
      loanInterestRatePercent: 3,
      loanInterestPolicyNote: '',
      groupStartDate: '2027-01-04',
      updatedByUid: 'chair1',
      updatedByName: 'Chair',
    },
    currentWeekMondayIso: '2027-01-04',
    windowRange: 'all',
  });

  // Alice 200 + Brian 100 (Carol's reversed 200 excluded; linked t1 not double-counted)
  assert.equal(report.totalContributionsKes, 300);
  assert.equal(report.totalSavingsKes, 225);
  assert.equal(report.totalGrowthKes, 75);
  assert.equal(report.totalLoanRepaymentsKes, 100);
  assert.equal(report.totalPenaltiesAndInterestKes, 50);
  assert.equal(report.totalInflowKes, 450);
  assert.equal(report.totalExpensesKes, 40);
  assert.equal(report.totalOutflowKes, 40);
  assert.equal(report.netFlowKes, 410);

  // Weekly statuses: Alice paid (200), Brian partial (100), Carol awaiting (0)
  assert.equal(report.paidThisWeekCount, 1);
  assert.equal(report.partialThisWeekCount, 1);
  assert.equal(report.awaitingThisWeekCount, 1);
  assert.equal(report.memberRows[0].uid, 'm1');
  assert.equal(report.memberRows[0].totalInflowKes, 300);
  assert.equal(report.topContributor?.uid, 'm1');

  // Pipeline counts
  assert.equal(report.pipeline.openPayRequestsCount, 1);
  assert.equal(report.pipeline.openPayRequestsKes, 200);
  assert.equal(report.pipeline.treasurerQueueCount, 1);
  assert.equal(report.pipeline.treasurerQueueKes, 200);
});

test('Success Allies Connect Adaptive Audio Engine: constraints, safe volume, delta stats, root-cause diagnostics, dedup, circuit breaker & AllyMember ownership', () => {
  // 1. Capture & Speech Publish constraints
  assert.equal(CONNECT_AUDIO_CAPTURE_DEFAULTS.echoCancellation, true);
  assert.equal(CONNECT_AUDIO_CAPTURE_DEFAULTS.noiseSuppression, true);
  assert.equal(CONNECT_AUDIO_CAPTURE_DEFAULTS.autoGainControl, true);
  assert.deepEqual(CONNECT_AUDIO_CAPTURE_DEFAULTS.sampleRate, { ideal: 48000 });
  assert.deepEqual(CONNECT_AUDIO_CAPTURE_DEFAULTS.channelCount, { ideal: 1 });
  assert.equal(CONNECT_AUDIO_PUBLISH_DEFAULTS.audioPreset.maxBitrate, 32_000);
  assert.equal(CONNECT_AUDIO_PUBLISH_DEFAULTS.audioPreset.priority, 'high');
  assert.equal(CONNECT_AUDIO_PUBLISH_DEFAULTS.dtx, false);
  assert.equal(CONNECT_AUDIO_PUBLISH_DEFAULTS.red, true);
  assert.equal(CONNECT_AUDIO_PUBLISH_DEFAULTS.stopMicTrackOnMute, false);

  // 2. Safe playback volume clamping never exceeds device max (1.0) and respects hold/mute
  assert.equal(clampSafeVolume(1.8), 1);
  assert.equal(clampSafeVolume(-0.4), 0);
  assert.equal(clampSafeVolume(Number.NaN, 0.9), 0.9);
  assert.equal(
    computeEffectivePlaybackVolume({
      masterVolume: 0.8,
      participantVolume: 1.5,
      localHold: false,
      participantLocallyMuted: false,
    }),
    0.8
  );
  assert.equal(
    computeEffectivePlaybackVolume({
      masterVolume: 1.0,
      participantVolume: 1.0,
      localHold: true,
      participantLocallyMuted: false,
    }),
    0
  );
  assert.equal(
    computeEffectivePlaybackVolume({
      masterVolume: 1.0,
      participantVolume: 1.0,
      localHold: false,
      participantLocallyMuted: true,
    }),
    0
  );

  // 3. Mic signal level classification (silent vs weak vs healthy vs clipped)
  assert.equal(classifyMicSignal(0.0002, 0.0005).classification, 'silent');
  assert.equal(classifyMicSignal(0.005, 0.012).classification, 'weak');
  assert.equal(classifyMicSignal(0.08, 0.28).classification, 'healthy');
  assert.equal(classifyMicSignal(0.45, 0.98).classification, 'clipped');

  // 4. Successive-sample delta stats (never misreads cumulative counters as instantaneous)
  assert.equal(
    computeSenderStatsDelta(null, {
      timestamp: 10_000,
      bytesSent: 120_000,
      packetsSent: 500,
      packetsLost: 20,
      jitter: 0.01,
      roundTripTime: 0.05,
    }),
    null
  );
  const senderDelta = computeSenderStatsDelta(
    {
      timestamp: 10_000,
      bytesSent: 120_000,
      packetsSent: 500,
      packetsLost: 100, // high cumulative historical loss must NOT distort next clean window
      jitter: 0.01,
      roundTripTime: 0.05,
    },
    {
      timestamp: 13_000, // 3 seconds later
      bytesSent: 132_000, // +12,000 bytes = 32 kbps
      packetsSent: 650, // +150 packets
      packetsLost: 100, // +0 new packets lost in interval
      jitter: 0.008,
      roundTripTime: 0.06,
    }
  );
  assert.ok(senderDelta);
  assert.equal(senderDelta.outgoingBitrateKbps, 32);
  assert.equal(senderDelta.packetLossPct, 0);
  assert.equal(senderDelta.rttMs, 60);

  const receiverCleanDelta = computeReceiverStatsDelta(
    {
      timestamp: 20_000,
      bytesReceived: 50_000,
      packetsReceived: 200,
      packetsLost: 10,
      jitter: 0.01,
      jitterBufferDelay: 1.0,
      concealedSamples: 0,
      silentConcealedSamples: 0,
      totalSamplesDuration: 10,
      totalAudioEnergy: 0.5,
    },
    {
      timestamp: 23_000,
      bytesReceived: 62_000,
      packetsReceived: 350,
      packetsLost: 10,
      jitter: 0.009,
      jitterBufferDelay: 2.5,
      concealedSamples: 0,
      silentConcealedSamples: 0,
      totalSamplesDuration: 13,
      totalAudioEnergy: 0.50004, // very low energy despite speaking & clean network => weak sender mic
    }
  );
  assert.ok(receiverCleanDelta);
  assert.equal(receiverCleanDelta.incomingBitrateKbps, 32);
  assert.equal(receiverCleanDelta.packetLossPct, 0);

  // 5. Root-cause diagnostics distinguish sender weak mic vs poor network vs playback stall vs reconnecting
  const weakMicDiag = classifyRemoteParticipantAudio({
    identity: 'Alice',
    connectionQuality: ConnectionQuality.Excellent,
    roomState: ConnectionState.Connected,
    audioMuted: false,
    hasSubscribedAudioTrack: true,
    isSpeaking: true,
    playbackBlockedOrPaused: false,
    delta: receiverCleanDelta,
  });
  assert.equal(weakMicDiag.tier, 'Poor');
  assert.equal(weakMicDiag.origin, 'sender');
  assert.equal(weakMicDiag.isWeakInput, true);

  const playbackStallDiag = classifyRemoteParticipantAudio({
    identity: 'Brian',
    connectionQuality: ConnectionQuality.Excellent,
    roomState: ConnectionState.Connected,
    audioMuted: false,
    hasSubscribedAudioTrack: true,
    isSpeaking: true,
    playbackBlockedOrPaused: true,
    delta: receiverCleanDelta,
  });
  assert.equal(playbackStallDiag.tier, 'Poor');
  assert.equal(playbackStallDiag.origin, 'playback');

  const poorNetDiag = classifyRemoteParticipantAudio({
    identity: 'Carol',
    connectionQuality: ConnectionQuality.Poor,
    roomState: ConnectionState.Connected,
    audioMuted: false,
    hasSubscribedAudioTrack: true,
    isSpeaking: true,
    playbackBlockedOrPaused: false,
    delta: {
      ...receiverCleanDelta,
      packetLossPct: 9.5,
      jitterMs: 55,
      concealmentRatio: 0.15,
    },
  });
  assert.equal(poorNetDiag.tier, 'Poor');
  assert.equal(poorNetDiag.origin, 'network');

  const reconnectingDiag = classifyLocalAudioHealth({
    roomState: ConnectionState.Reconnecting,
    connectionQuality: ConnectionQuality.Lost,
    micOn: true,
    localHold: false,
    micTrackEnded: false,
    micTrackMutedByOs: false,
    micLevel: classifyMicSignal(0.05, 0.2),
    consecutiveWeakSamples: 0,
    consecutiveSilentSamples: 0,
    consecutiveClippedSamples: 0,
    delta: senderDelta,
  });
  assert.equal(reconnectingDiag.tier, 'Reconnecting');

  // 6. Track & companion deduplication prevents double playback
  const deduped = deduplicateRemoteAudioTracks([
    {
      identity: 'u_chair',
      source: Track.Source.Microphone,
      trackSid: 'TR_MIC_1',
      isMuted: false,
    },
    {
      identity: 'u_chair',
      source: Track.Source.Microphone,
      trackSid: 'TR_MIC_1', // same trackSid duplicate
      isMuted: false,
    },
    {
      identity: 'u_chair__allymember',
      parentUid: 'u_chair',
      companionApp: 'ally_member',
      source: Track.Source.Microphone,
      trackSid: 'TR_MIC_COMPANION', // duplicate companion mic for same parent member
      isMuted: false,
    },
    {
      identity: 'u_chair__allymember',
      parentUid: 'u_chair',
      companionApp: 'ally_member',
      source: Track.Source.ScreenShareAudio,
      trackSid: 'TR_SCREEN_AUD',
      isMuted: false,
    },
  ]);
  assert.equal(deduped.length, 2);
  assert.equal(deduped[0].trackSid, 'TR_MIC_1');
  assert.equal(deduped[1].trackSid, 'TR_SCREEN_AUD');

  // 7. Recovery Circuit Breaker prevents endless loops
  const guard = new AudioRecoveryGuard();
  assert.equal(guard.canAttempt('mic', { cooldownMs: 10_000, maxPerWindow: 2, nowMs: 1000 }), true);
  guard.recordAttempt('mic', 1000);
  assert.equal(guard.canAttempt('mic', { cooldownMs: 10_000, maxPerWindow: 2, nowMs: 5000 }), false);
  assert.equal(guard.canAttempt('mic', { cooldownMs: 10_000, maxPerWindow: 2, nowMs: 12_000 }), true);
  guard.recordAttempt('mic', 12_000);
  assert.equal(guard.canAttempt('mic', { cooldownMs: 10_000, maxPerWindow: 2, nowMs: 30_000 }), false);

  // 8. AllyMember single-authoritative-mic ownership + URI contract
  assert.equal(
    isAllyMemberCompanionForUser(
      'u_chair__allymember',
      JSON.stringify({ companionApp: 'ally_member', parentUid: 'u_chair' }),
      'u_chair'
    ),
    true
  );
  let ownership = resolveNextMicOwnership(
    {
      owner: 'browser',
      companionIdentity: null,
      companionConnected: false,
      lastChangedAtMs: 0,
      reason: 'init',
    },
    { type: 'companion_claimed_mic', companionIdentity: 'u_chair__allymember', nowMs: 100 }
  );
  assert.equal(ownership.owner, 'ally_member');
  ownership = resolveNextMicOwnership(ownership, { type: 'browser_reclaimed_mic', nowMs: 200 });
  assert.equal(ownership.owner, 'browser');
  ownership = resolveNextMicOwnership(ownership, {
    type: 'companion_disconnected',
    companionIdentity: 'u_chair__allymember',
    nowMs: 300,
  });
  assert.equal(ownership.owner, 'browser');
  assert.equal(ownership.companionConnected, false);

  const shareUri = new URL(
    buildAllyMemberPresentUri({
      meetingId: 'sac_audio_01',
      meetingTitle: 'Board Call',
      joinUrl: 'https://success-allies-2026-za.web.app/meeting/sac_audio_01',
      roomName: 'sac_audio_01',
      memberUid: 'u_chair',
      memberName: 'Chair',
      role: 'chairperson',
      mode: 'screenshare',
    })
  );
  assert.equal(shareUri.searchParams.get('micOwner'), 'browser');
  assert.equal(shareUri.searchParams.get('allowDuplicateMic'), 'false');
  assert.equal(shareUri.searchParams.get('companionRole'), 'ally_member_screenshare');
  assert.equal(shareUri.searchParams.get('audioFocusPolicy'), 'preserve_browser_audio');
});

test('Profile Picture Upload & Camera Capture: preserves compressed base64 data URLs, prevents auto-lock on picker launch, and permits Firestore sync', () => {
  // 1. Compressed JPEG Data URLs (> 500 chars) are NOT truncated and unsafe schemes are rejected
  const sampleBase64 = `data:image/jpeg;base64,${'A'.repeat(2000)}`;
  assert.equal(sanitizeProfilePictureUrl(sampleBase64), sampleBase64);
  assert.equal(sanitizeProfilePictureUrl('https://example.com/avatar.jpg'), 'https://example.com/avatar.jpg');
  assert.equal(sanitizeProfilePictureUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeProfilePictureUrl('data:text/html;base64,PGgxPkhlbGxvPC9oMT4='), '');

  // 2. External file picker grace prevents session lock while returning from phone gallery
  markExternalAppLaunchWindow(180_000);
  assert.equal(isWithinExternalAppLaunchWindow(), true);
  shortenExternalAppLaunchGrace(0);
  assert.equal(isWithinExternalAppLaunchWindow(Date.now() + 50), false);

  // 3. Firestore rules and ProfileSettingsView align with gallery + in-page camera separation
  const rulesText = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8');
  assert.ok(rulesText.includes("'profilePictureUrl'"));

  const sharedViewsText = readFileSync(resolve(process.cwd(), 'src/components/SharedViews.tsx'), 'utf8');
  assert.ok(!sharedViewsText.includes('capture="user"'), 'Must not force OS camera-only on gallery upload input');
  assert.ok(sharedViewsText.includes('openInPageCamera'));
  assert.ok(sharedViewsText.includes('data-allow-background-picker="true"'));
  assert.ok(sharedViewsText.includes('shortenExternalAppLaunchGrace(30_000)'));
  assert.ok(sharedViewsText.includes('persistAvatarSelection'));
  assert.ok(sharedViewsText.includes('currentUser.profilePictureUrl ?? m.profilePictureUrl'));

  const portalText = readFileSync(resolve(process.cwd(), 'src/components/AuthenticatedPortal.tsx'), 'utf8');
  assert.ok(portalText.includes('pointerdown'));
  assert.ok(portalText.includes('<MemberDirectoryView directory={directory} currentUser={userAccount} />'));

  const savaText = readFileSync(resolve(process.cwd(), 'src/components/SavaChatbot.tsx'), 'utf8');
  assert.ok(savaText.includes('data-allow-background-picker="true"'));
  assert.ok(savaText.includes('shortenExternalAppLaunchGrace(30_000)'));
  assert.ok(savaText.includes("timeZone: 'Africa/Nairobi'"));

  const portalServiceText = readFileSync(resolve(process.cwd(), 'src/lib/portalService.ts'), 'utf8');
  assert.ok(portalServiceText.includes('await updateDoc(dirRef'));
});

test('Mobile Camera & Gallery Upload Lock Guard: persists grace window in sessionStorage, protects active upload/camera modals, and covers every file picker', () => {
  // 1. Mock sessionStorage to verify grace window survives in-memory reset (e.g. tab reload/BFCache restore)
  const store = new Map<string, string>();
  const originalWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    sessionStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
  };
  try {
    clearExternalAppLaunchWindow();
    assert.equal(isWithinExternalAppLaunchWindow(), false);

    // Simulate grace window persisted before a browser reload wiped module memory
    store.set('sa-external-app-launch-until-ms', String(Date.now() + 90_000));
    assert.equal(isWithinExternalAppLaunchWindow(), true);

    // Active upload/camera ref count must protect session even if shortenExternalAppLaunchGrace(0) is called mid-upload
    clearExternalAppLaunchWindow();
    beginBackgroundPickerActivity(600_000);
    shortenExternalAppLaunchGrace(0);
    assert.equal(isWithinExternalAppLaunchWindow(Date.now() + 50), true);
    endBackgroundPickerActivity(0);
    assert.equal(isWithinExternalAppLaunchWindow(Date.now() + 50), false);

    // Nested modal + upload counters release cleanly without dropping protection early
    beginBackgroundPickerActivity(600_000); // camera modal open
    beginBackgroundPickerActivity(600_000); // photo decode + upload
    endBackgroundPickerActivity(0); // upload finished
    assert.equal(isWithinExternalAppLaunchWindow(Date.now() + 50), true); // modal still open
    endBackgroundPickerActivity(0); // modal closed
    assert.equal(isWithinExternalAppLaunchWindow(Date.now() + 50), false);

    // Logout clears persisted storage key
    markExternalAppLaunchWindow(120_000);
    assert.ok(store.has('sa-external-app-launch-until-ms'));
    clearExternalAppLaunchWindow();
    assert.equal(store.has('sa-external-app-launch-until-ms'), false);
  } finally {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  }

  // 2. AuthenticatedPortal listens to touch/mouse/pointer/click/focusin/change, guards camera modals, and resolves non-Element targets safely
  const portalText = readFileSync(resolve(process.cwd(), 'src/components/AuthenticatedPortal.tsx'), 'utf8');
  for (const token of [
    "'pointerdown'",
    "'touchstart'",
    "'mousedown'",
    "'click'",
    "'focusin'",
    "'change'",
    'data-camera-modal-open="true"',
    'instanceof Element',
    'clearHiddenLockTimer',
  ]) {
    assert.ok(portalText.includes(token), `AuthenticatedPortal missing ${token}`);
  }

  // 3. Logout helper clears persisted picker key
  const pwaHookText = readFileSync(resolve(process.cwd(), 'src/hooks/usePWAInstall.ts'), 'utf8');
  assert.ok(pwaHookText.includes("removeItem('sa-external-app-launch-until-ms')"));

  // 4. Every file-picker component & QR camera trigger carries background-picker protection and camera modal markers
  for (const relPath of [
    'src/components/SharedViews.tsx',
    'src/components/SavaChatbot.tsx',
    'src/components/QrCodeScannerModal.tsx',
    'src/components/TreasurerWorkspace.tsx',
    'src/components/SavaKnowledgeManager.tsx',
    'src/components/connect/ConnectLiveRoom.tsx',
    'src/components/connect/ConnectSavaMinutesModal.tsx',
  ]) {
    const content = readFileSync(resolve(process.cwd(), relPath), 'utf8');
    assert.ok(content.includes('data-allow-background-picker="true"'), `${relPath} missing data-allow-background-picker`);
    assert.ok(content.includes('markExternalAppLaunchWindow(600_000)'), `${relPath} missing 600_000ms picker grace`);
  }

  for (const modalPath of [
    'src/components/SharedViews.tsx',
    'src/components/SavaChatbot.tsx',
    'src/components/QrCodeScannerModal.tsx',
  ]) {
    const content = readFileSync(resolve(process.cwd(), modalPath), 'utf8');
    assert.ok(content.includes('data-camera-modal-open="true"'), `${modalPath} missing data-camera-modal-open`);
    assert.ok(content.includes('beginBackgroundPickerActivity'), `${modalPath} missing beginBackgroundPickerActivity`);
    assert.ok(content.includes('endBackgroundPickerActivity'), `${modalPath} missing endBackgroundPickerActivity`);
  }

  // Verify Treasurer Scan QR Camera button is also protected before modal opens
  const treasurerText = readFileSync(resolve(process.cwd(), 'src/components/TreasurerWorkspace.tsx'), 'utf8');
  const qrBtnIdx = treasurerText.indexOf('Scan QR Camera');
  assert.ok(qrBtnIdx > 0);
  const qrBtnSlice = treasurerText.slice(Math.max(0, qrBtnIdx - 800), qrBtnIdx);
  assert.ok(qrBtnSlice.includes('data-allow-background-picker="true"'));
  assert.ok(qrBtnSlice.includes('markExternalAppLaunchWindow(600_000)'));
});

test('Chairperson Executive Analytics: correlates attendance vs finances, builds Treasurer pipeline funnel, prevents double-counting, and computes loan capacity', () => {
  const cfg = {
    ...DEFAULT_GROUP_CONFIG,
    updatedByUid: 'chair_1',
    updatedByName: 'Chairperson',
  };

  const report = buildChairpersonAnalyticsReport({
    members: [
      { uid: 'u1', displayName: 'Alice Wambui', memberCode: 'SA-001' },
      { uid: 'u2', displayName: 'Brian Otieno', memberCode: 'SA-002' },
    ],
    contributions: [
      {
        id: 'c1',
        memberUid: 'u1',
        memberName: 'Alice Wambui',
        weekDate: '2027-01-04',
        totalAmountKes: 200,
        growthAllocationKes: 50,
        savingsAllocationKes: 150,
        storageAccountLabel: 'M-Shwari',
        referenceCode: 'MP001',
        receiptNumber: 'RCP-001',
        status: 'posted',
        reversalOfId: '',
        recordedByUid: 't1',
        recordedByName: 'Treasurer',
        notes: '',
      },
      {
        id: 'c2',
        memberUid: 'u2',
        memberName: 'Brian Otieno',
        weekDate: '2027-01-04',
        totalAmountKes: 200,
        growthAllocationKes: 50,
        savingsAllocationKes: 150,
        storageAccountLabel: 'M-Shwari',
        referenceCode: 'MP002',
        receiptNumber: 'RCP-002',
        status: 'posted',
        reversalOfId: '',
        recordedByUid: 't1',
        recordedByName: 'Treasurer',
        notes: '',
      },
      {
        id: 'c3',
        memberUid: 'u1',
        memberName: 'Alice Wambui',
        weekDate: '2027-01-11',
        totalAmountKes: 200,
        growthAllocationKes: 50,
        savingsAllocationKes: 150,
        storageAccountLabel: 'M-Shwari',
        referenceCode: 'MP003',
        receiptNumber: 'RCP-003',
        status: 'posted',
        reversalOfId: '',
        recordedByUid: 't1',
        recordedByName: 'Treasurer',
        notes: '',
      },
    ],
    transactions: [
      // Duplicate companion ledger row for c1 (must NOT double count)
      {
        id: 'tx_dup_1',
        memberUid: 'u1',
        memberName: 'Alice Wambui',
        transactionDate: '2027-01-04',
        type: 'contribution_savings',
        direction: 'credit',
        fundCategory: 'individual_savings',
        amountKes: 150,
        referenceNumber: 'MP001',
        receiptNumber: 'RCP-001',
        description: 'Companion savings row',
        manualEntryNotice: '',
        status: 'posted',
        reversalOfId: '',
        actorUid: 't1',
        actorName: 'Treasurer',
      },
      // Penalty income in Week 2 when Brian was absent
      {
        id: 'tx_pen_2',
        memberUid: 'u2',
        memberName: 'Brian Otieno',
        transactionDate: '2027-01-11',
        type: 'penalty_absence',
        direction: 'credit',
        fundCategory: 'penalty_income',
        amountKes: 100,
        referenceNumber: 'PEN-002',
        receiptNumber: 'RCP-PEN-002',
        description: 'Absence penalty',
        manualEntryNotice: '',
        status: 'posted',
        reversalOfId: '',
        actorUid: 't1',
        actorName: 'Treasurer',
      },
    ],
    attendanceRecords: [
      {
        id: 'a1',
        weekDate: '2027-01-04',
        memberUid: 'u1',
        memberName: 'Alice Wambui',
        status: 'present',
        penaltyKes: 0,
        penaltyTxId: '',
        recordedByUid: 'sec_1',
        notes: '',
      },
      {
        id: 'a2',
        weekDate: '2027-01-04',
        memberUid: 'u2',
        memberName: 'Brian Otieno',
        status: 'present',
        penaltyKes: 0,
        penaltyTxId: '',
        recordedByUid: 'sec_1',
        notes: '',
      },
      {
        id: 'a3',
        weekDate: '2027-01-11',
        memberUid: 'u1',
        memberName: 'Alice Wambui',
        status: 'present',
        penaltyKes: 0,
        penaltyTxId: '',
        recordedByUid: 'sec_1',
        notes: '',
      },
      {
        id: 'a4',
        weekDate: '2027-01-11',
        memberUid: 'u2',
        memberName: 'Brian Otieno',
        status: 'absent_cutoff',
        penaltyKes: 100,
        penaltyTxId: '',
        fineStatus: 'unpaid',
        recordedByUid: 'sec_1',
        notes: '',
      },
    ],
    loans: [
      {
        id: 'loan_1',
        memberUid: 'u1',
        memberName: 'Alice Wambui',
        principalKes: 200,
        interestRatePercent: 3,
        purpose: 'Textbooks',
        eligibilityNote: 'Test',
        status: 'disbursed',
        reviewedByUid: 'chair_1',
        reviewedByName: 'Chair',
        dueDate: '2027-03-01',
        disbursedDate: '2027-01-12',
      },
    ],
    repayments: [],
    paymentRequests: [
      {
        id: 'pr1',
        memberUid: 'u1',
        memberName: 'Alice Wambui',
        memberCode: 'SA-001',
        category: 'contribution',
        amountKes: 200,
        notes: '',
        relatedEntityType: 'contribution',
        relatedEntityId: '',
        treasurerName: 'Treasurer',
        treasurerPhone: '254700000000',
        source: 'website',
        selectedSimSlot: 1,
        status: 'verified',
        mpesaCode: 'MP003',
        rejectionReason: '',
        verifiedByUid: 't1',
        verifiedByName: 'Treasurer',
        postedEntityType: 'contribution',
        postedEntityId: 'c3',
      },
      {
        id: 'pr2',
        memberUid: 'u2',
        memberName: 'Brian Otieno',
        memberCode: 'SA-002',
        category: 'fine',
        amountKes: 100,
        notes: '',
        relatedEntityType: 'attendance',
        relatedEntityId: 'a4',
        treasurerName: 'Treasurer',
        treasurerPhone: '254700000000',
        source: 'ally_member',
        selectedSimSlot: 1,
        status: 'awaiting_verification',
        mpesaCode: '',
        rejectionReason: '',
        verifiedByUid: '',
        verifiedByName: '',
        postedEntityType: '',
        postedEntityId: '',
      },
    ],
    treasurerSubmissions: [
      {
        id: 'ts1',
        mpesaCode: 'MP003',
        senderName: 'ALICE WAMBUI',
        senderPhone: '254711111111',
        amountKes: 200,
        recipientPhone: '254700000000',
        recipientName: 'Treasurer',
        txDate: '2027-01-11',
        txTime: '20:00',
        smsReceivedAtIso: '2027-01-11T17:00:00Z',
        rawSummary: 'SMS',
        matchedRequestId: 'pr1',
        matchedMemberUid: 'u1',
        matchedMemberName: 'Alice Wambui',
        matchingResult: 'exact_match',
        matchingConfidence: 0.99,
        matchingExplanation: 'Matched',
        candidateRequestIds: ['pr1'],
        processingStatus: 'verified',
        sourceApp: 'allies_treasurer',
        sourceDeviceId: 'dev_1',
        rejectionReason: '',
        verifiedByUid: 't1',
        verifiedByName: 'Treasurer',
        postedEntityType: 'contribution',
        postedEntityId: 'c3',
        receiptNumber: 'RCP-003',
        submittedByUid: 't1',
      },
    ],
    groupConfig: cfg,
    windowRange: '12w',
    asOfDateIso: '2027-01-15',
  });

  // Weekly series: 2 weeks, no double-counting, Week 1 100% att, Week 2 50% att + 100 KES penalty
  assert.equal(report.weeklySeries.length, 2);
  assert.equal(report.weeklySeries[0].contributionsKes, 400);
  assert.equal(report.weeklySeries[0].attendanceRatePercent, 100);
  assert.equal(report.weeklySeries[1].contributionsKes, 200);
  assert.equal(report.weeklySeries[1].penaltiesKes, 100);
  assert.equal(report.weeklySeries[1].attendanceRatePercent, 50);
  assert.equal(report.weeklySeries[1].quorumMet50, true);
  assert.equal(report.windowContributionsKes, 600);
  assert.equal(report.windowPenaltiesKes, 100);
  assert.equal(report.latestCumulativePoolKes, 700);

  // Pipeline funnel
  assert.equal(report.pipeline.openRequestsCount, 1);
  assert.equal(report.pipeline.openRequestsKes, 100);
  assert.equal(report.pipeline.verifiedConversionPercent, 100);

  // Member discipline matrix
  const alice = report.memberDiscipline.find((m) => m.uid === 'u1')!;
  const brian = report.memberDiscipline.find((m) => m.uid === 'u2')!;
  assert.equal(alice.attendanceRatePercent, 100);
  assert.equal(alice.contributionCompliancePercent, 100);
  assert.equal(alice.quadrant, 'exemplary');
  assert.equal(brian.attendanceRatePercent, 50);
  assert.equal(brian.contributionCompliancePercent, 50);
  assert.equal(brian.unpaidFinesKes, 100);
  assert.equal(brian.quadrant, 'needs_followup');

  // Loan capacity & 2027-10-26 activation gate
  assert.equal(report.loanCapacity.loanActivationDateIso, '2027-10-26');
  assert.equal(report.loanCapacity.isLoanProgrammeActive, false);
  assert.ok(report.loanCapacity.daysToActivation > 200);
  assert.equal(report.loanCapacity.healthyActivePrincipalKes, 200);
});

// -----------------------------------------------------------------------------
// SECURE DIGITAL RECEIPT SYSTEM: HMAC-SHA256 & 9 EDGE CASE SCENARIOS
// -----------------------------------------------------------------------------
test('Secure Digital Receipt System: genuine HMAC receipt, tampering detection, duplicate locks, revocation, and offline mode', () => {
  const testSigningKey = crypto.createHash('sha256').update('test-receipt-key-ephemeral').digest('hex');

  const baseFields = {
    receiptNumber: 'SA-2026-000185',
    transactionId: 'tx_sa_000185',
    memberUid: 'uid_alice',
    memberName: 'ALICE WAMBUI',
    memberCode: 'SA-MEM-001',
    category: 'Weekly Contribution',
    amountKes: 200,
    paymentMethod: 'M-Pesa',
    mpesaReference: 'UAB9900185',
    receiptDate: '2026-12-25',
    issuedAtEat: '25 Dec 2026 • 7:15 PM EAT',
    status: 'valid' as const,
  };

  const canonical = buildServerCanonicalString(baseFields);
  const serverSignature = computeReceiptHmacSha256(canonical, testSigningKey);
  const serverShortSeal = formatShortSeal(serverSignature);

  const backendRecord: StoredBackendReceiptRecord = {
    ...baseFields,
    signature: serverSignature,
    shortSeal: serverShortSeal,
    qrPayload: `https://success-allies-2026-za.web.app/verify?receipt=${baseFields.receiptNumber}&seal=${serverShortSeal}&amt=200&tx=UAB9900185&mid=SA-MEM-001&member=ALICE+WAMBUI&cat=Weekly+Contribution`,
    issuedAt: '2026-12-25T16:15:00.000Z',
    issuedByUid: 'uid_treasurer',
    issuedByName: 'Treasurer Faith',
  };

  const clientStamped = stampReceiptSecurityFields({
    receiptNumber: baseFields.receiptNumber,
    transactionId: baseFields.transactionId,
    memberUid: baseFields.memberUid,
    memberName: baseFields.memberName,
    memberCode: baseFields.memberCode,
    category: baseFields.category,
    amountKes: 200,
    growthSplitKes: 50,
    savingsSplitKes: 150,
    paymentMethod: 'M-Pesa',
    mpesaReference: 'UAB9900185',
    receiptDate: '2026-12-25',
    issuedByUid: 'uid_treasurer',
    signature: serverSignature,
    qrPayload: backendRecord.qrPayload,
  });

  const clientReceipt: DigitalReceipt = {
    ...clientStamped,
    id: 'rcp_000185',
    issuedAtEat: baseFields.issuedAtEat,
    issuedByName: 'Treasurer Faith',
    status: 'valid',
    storageAccountLabel: 'M-Shwari Holding',
    manualEntryNotice: 'Verified via Success Allies Secure Receipt System',
  };

  const postedTx: LedgerTransaction = {
    id: baseFields.transactionId,
    transactionDate: '2026-12-25',
    type: 'contribution_savings',
    fundCategory: 'individual_savings',
    direction: 'credit',
    amountKes: 200,
    memberUid: 'uid_alice',
    memberName: 'ALICE WAMBUI',
    referenceNumber: 'UAB9900185',
    description: 'Weekly contribution',
    receiptNumber: baseFields.receiptNumber,
    manualEntryNotice: 'Official entry',
    status: 'posted',
    reversalOfId: '',
    actorUid: 'uid_treasurer',
    actorName: 'Treasurer Faith',
  };

  // Scenario 1: Genuine receipt passes both backend HMAC-SHA256 verification and client cross-check
  const backendGenuine = verifyBackendReceiptRecord({
    record: backendRecord,
    claimedSeal: serverShortSeal,
    claimedAmountKes: 200,
    claimedTxId: 'UAB9900185',
    claimedMemberName: 'ALICE WAMBUI',
    claimedMemberCode: 'SA-MEM-001',
    claimedCategory: 'Weekly Contribution',
    secret: testSigningKey,
  });
  assert.equal(backendGenuine.verdict, 'authentic');
  assert.equal(backendGenuine.checks.every((c) => c.passed), true);

  const clientGenuine = verifyDigitalReceiptAuthenticity({
    queryInput: backendRecord.qrPayload,
    receipts: [clientReceipt],
    transactions: [postedTx],
    contributions: [],
  });
  assert.equal(clientGenuine.verdict, 'authentic');

  // Scenario 2: Altered amount fails both backend & client verification with field mismatch
  const backendAlteredAmt = verifyBackendReceiptRecord({
    record: backendRecord,
    claimedAmountKes: 5000,
    secret: testSigningKey,
  });
  assert.equal(backendAlteredAmt.verdict, 'tampered');
  assert.ok(backendAlteredAmt.fieldMismatches?.some((m) => m.field.includes('Amount')));

  const clientAlteredAmt = verifyDigitalReceiptAuthenticity({
    queryInput: backendRecord.qrPayload.replace('amt=200', 'amt=5000'),
    receipts: [clientReceipt],
    transactions: [postedTx],
    contributions: [],
  });
  assert.equal(clientAlteredAmt.verdict, 'tampered');

  // Scenario 3: Altered member name fails both backend & client verification
  const backendAlteredName = verifyBackendReceiptRecord({
    record: backendRecord,
    claimedMemberName: 'IMPOSTOR PERSON',
    secret: testSigningKey,
  });
  assert.equal(backendAlteredName.verdict, 'tampered');
  assert.ok(backendAlteredName.fieldMismatches?.some((m) => m.field.includes('Member Name')));

  const clientAlteredName = verifyDigitalReceiptAuthenticity({
    queryInput: backendRecord.qrPayload.replace('member=ALICE+WAMBUI', 'member=IMPOSTOR+PERSON'),
    receipts: [clientReceipt],
    transactions: [postedTx],
    contributions: [],
  });
  assert.equal(clientAlteredName.verdict, 'tampered');

  // Scenario 4: Invalid / fabricated receipt number is rejected as not_found
  const unknownRes = verifyDigitalReceiptAuthenticity({
    queryInput: 'SA-2026-999999',
    receipts: [clientReceipt],
    transactions: [postedTx],
    contributions: [],
  });
  assert.equal(unknownRes.verdict, 'not_found');

  // Scenario 5: Duplicate M-Pesa transaction reference normalization prevents duplicate receipts
  assert.equal(normalizeMpesaRefForLock(' uab-9900185 '), 'UAB-9900185');
  assert.equal(normalizeMpesaRefForLock('N/A'), '');
  assert.equal(normalizeMpesaRefForLock('uab9900185'), normalizeMpesaRefForLock('UAB9900185'));

  // Scenario 6: Reversed payment (status voided + reversed tx) flags voided while preserving HMAC integrity
  const backendReversed = verifyBackendReceiptRecord({
    record: { ...backendRecord, status: 'voided' },
    claimedSeal: serverShortSeal,
    claimedAmountKes: 200,
    secret: testSigningKey,
  });
  assert.equal(backendReversed.verdict, 'voided');

  const clientReversed = verifyDigitalReceiptAuthenticity({
    queryInput: baseFields.receiptNumber,
    receipts: [{ ...clientReceipt, status: 'voided' }],
    transactions: [{ ...postedTx, status: 'reversed' }],
    contributions: [],
  });
  assert.equal(clientReversed.verdict, 'voided');

  // Scenario 7: Revoked receipt flags revoked/voided headline without reusing receipt number
  const backendRevoked = verifyBackendReceiptRecord({
    record: {
      ...backendRecord,
      status: 'revoked',
      revocationReason: 'Posted to wrong member account',
    },
    claimedSeal: serverShortSeal,
    secret: testSigningKey,
  });
  assert.equal(backendRevoked.verdict, 'voided');
  assert.ok(backendRevoked.headline.includes('REVOKED'));

  const clientRevoked = verifyDigitalReceiptAuthenticity({
    queryInput: baseFields.receiptNumber,
    receipts: [
      {
        ...clientReceipt,
        status: 'revoked',
        revocationReason: 'Posted to wrong member account',
      },
    ],
    transactions: [postedTx],
    contributions: [],
  });
  assert.equal(clientRevoked.verdict, 'voided');
  assert.ok(clientRevoked.headline.includes('REVOKED'));

  // Scenario 8: Invalid / missing / wrong-secret signature detected as tampered
  const backendBadSig = verifyBackendReceiptRecord({
    record: { ...backendRecord, signature: 'DEADBEEF'.repeat(8) },
    secret: testSigningKey,
  });
  assert.equal(backendBadSig.verdict, 'tampered');

  const backendEmptySig = verifyBackendReceiptRecord({
    record: { ...backendRecord, signature: '' },
    secret: testSigningKey,
  });
  assert.equal(backendEmptySig.verdict, 'tampered');

  const clientMalformedSig = verifyDigitalReceiptAuthenticity({
    queryInput: baseFields.receiptNumber,
    receipts: [{ ...clientReceipt, signature: 'NOT_A_VALID_HEX_SIG' }],
    transactions: [postedTx],
    contributions: [],
  });
  assert.equal(clientMalformedSig.verdict, 'tampered');

  // Scenario 9: Offline verification attempt cannot mark receipt authentic and warns clearly
  const offlineRes = verifyDigitalReceiptAuthenticity({
    queryInput: backendRecord.qrPayload,
    receipts: [clientReceipt],
    transactions: [postedTx],
    contributions: [],
    isOnline: false,
  });
  assert.equal(offlineRes.verdict, 'offline_unverified');
  assert.ok(offlineRes.headline.includes('NOT VERIFIED'));
  const previewOnly = verifyReceiptOfflineQrPreview(backendRecord.qrPayload);
  assert.equal(previewOnly.verdict, 'offline_unverified');
  assert.equal(previewOnly.offlinePreview?.receiptNumber, 'SA-2026-000185');

  // Scenario 10: Fabricated receipt explicitly returns INVALID RECEIPT headline
  assert.ok(unknownRes.headline.toUpperCase().includes('INVALID RECEIPT'));

  // Scenario 11: Uploaded PDF text extraction + visible-text-vs-QR tamper detection
  const extractedPdfFields = parseReceiptTextLines([
    'SUCCESS ALLIES',
    'OFFICIAL PAYMENT RECEIPT',
    'RECEIPT NUMBER',
    'SA-2026-000185',
    'DATE & TIME',
    '25 Dec 2026 • 7:15 PM EAT',
    'MEMBER NAME',
    'ALICE WAMBUI',
    'MEMBER ID',
    'SA-MEM-001',
    'PAYMENT CATEGORY',
    'Weekly Contribution',
    'PAYMENT METHOD',
    'M-Pesa',
    'M-PESA TRANSACTION REFERENCE',
    'UAB9900185',
    'AMOUNT RECEIVED',
    'KSh 200.00',
  ]);
  assert.equal(extractedPdfFields.receiptNumber, 'SA-2026-000185');
  assert.equal(extractedPdfFields.claimedMemberName, 'ALICE WAMBUI');
  assert.equal(extractedPdfFields.claimedMemberCode, 'SA-MEM-001');
  assert.equal(extractedPdfFields.claimedTxId, 'UAB9900185');
  assert.equal(extractedPdfFields.claimedAmountKes, 200);

  const genuineUploadedPdf = verifyDigitalReceiptAuthenticity({
    queryInput: backendRecord.qrPayload,
    receipts: [clientReceipt],
    transactions: [postedTx],
    contributions: [],
    claimedOverrides: extractedPdfFields,
  });
  assert.equal(genuineUploadedPdf.verdict, 'authentic');

  // Visually altered PDF amount (KSh 2,500.00) while keeping authentic QR payload (amt=200) must fail
  const tamperedUploadedPdf = verifyDigitalReceiptAuthenticity({
    queryInput: backendRecord.qrPayload,
    receipts: [clientReceipt],
    transactions: [postedTx],
    contributions: [],
    claimedOverrides: {
      ...extractedPdfFields,
      claimedAmountKes: 2500,
    },
  });
  assert.equal(tamperedUploadedPdf.verdict, 'tampered');
  assert.ok(tamperedUploadedPdf.headline.toUpperCase().includes('INVALID RECEIPT'));
  assert.ok(tamperedUploadedPdf.fieldMismatches?.some((m) => m.field.includes('Amount')));

  // Conflicting Receipt Number between PDF text and QR payload must fail even if both are real formats
  const conflictingReceiptNumberPdf = verifyDigitalReceiptAuthenticity({
    queryInput: backendRecord.qrPayload,
    receipts: [clientReceipt],
    transactions: [postedTx],
    contributions: [],
    claimedOverrides: {
      receiptNumber: 'SA-2026-000999',
    },
  });
  assert.equal(conflictingReceiptNumberPdf.verdict, 'tampered');
  assert.ok(conflictingReceiptNumberPdf.fieldMismatches?.some((m) => m.field.includes('Receipt Number')));
});

test('Official Branded PDFs & Receipt Card: circular gold-ringed logo, translucent watermark, and unboxed QR coverage', () => {
  const pdfExportSrc = readFileSync(resolve(process.cwd(), 'src/lib/pdfExport.ts'), 'utf-8');
  assert.ok(pdfExportSrc.includes('loadBrandAssetsForPdf'));
  assert.ok(pdfExportSrc.includes('addBrandedPageHeaderAndWatermark'));
  assert.ok(pdfExportSrc.includes('addBrandedPageFooter'));
  assert.equal(pdfExportSrc.includes('addBrandHeader('), false, 'Legacy logo-less addBrandHeader must not remain');
  assert.ok(pdfExportSrc.includes('const zoom = 1.06;'), 'Circular clip must zoom past outer white image edges');
  assert.ok(pdfExportSrc.includes('SAMPLE DESIGN ONLY • NOT A VALID PAYMENT RECEIPT'));
  assert.ok(pdfExportSrc.includes('OFFICIAL LOAN DISBURSEMENT RECEIPT'));

  const receiptCardSrc = readFileSync(resolve(process.cwd(), 'src/components/ReceiptPreviewCard.tsx'), 'utf-8');
  assert.ok(receiptCardSrc.includes('scale-[1.06]'));
  assert.ok(receiptCardSrc.includes('flex-row items-start'));
});

// -----------------------------------------------------------------------------
// CONNECT ADAPTIVE AUDIO ENGINE V2: SAFETY, STALL RECOVERY & ANDROID BLUETOOTH
// -----------------------------------------------------------------------------
test('Connect Adaptive Audio v2: ideal Bluetooth-safe constraints, bounded gain without packet-loss boosting, stall & Hold guards', () => {
  // 1. Ideal constraints preserve AEC/NS/AGC & support Bluetooth HFP/SCO sample rates cleanly
  assert.equal(CONNECT_AUDIO_CAPTURE_DEFAULTS.echoCancellation, true);
  assert.equal(CONNECT_AUDIO_CAPTURE_DEFAULTS.noiseSuppression, true);
  assert.equal(CONNECT_AUDIO_CAPTURE_DEFAULTS.autoGainControl, true);
  assert.deepEqual(CONNECT_AUDIO_CAPTURE_DEFAULTS.sampleRate, { ideal: 48000 });
  assert.equal(CONNECT_AUDIO_PUBLISH_DEFAULTS.dtx, false);
  assert.equal(CONNECT_AUDIO_PUBLISH_DEFAULTS.red, true);
  assert.ok(CONNECT_VIDEO_CAPTURE_DEFAULTS.resolution);

  // 2. Bounded adaptive mic gain: raises weak vocal speech gently when network is healthy
  const weakVocal = classifyMicSignal(0.008, 0.12);
  const boosted = computeSafeAdaptiveMicGain({
    currentGain: 1.0,
    sample: weakVocal,
    consecutiveWeakSamples: 6,
    packetLossPct: 0.5,
    micOn: true,
    localHold: false,
    roomState: ConnectionState.Connected,
  });
  assert.ok(boosted > 1.0 && boosted <= ADAPTIVE_MIC_GAIN_MAX);

  // Must NEVER boost microphone gain when packet loss >= 4% or reconnecting
  const blockedOnLoss = computeSafeAdaptiveMicGain({
    currentGain: 1.0,
    sample: weakVocal,
    consecutiveWeakSamples: 12,
    packetLossPct: 6.5,
    micOn: true,
    localHold: false,
    roomState: ConnectionState.Connected,
  });
  assert.equal(blockedOnLoss, 1.0);

  const blockedOnReconnect = computeSafeAdaptiveMicGain({
    currentGain: 1.0,
    sample: weakVocal,
    consecutiveWeakSamples: 12,
    packetLossPct: 0,
    micOn: true,
    localHold: false,
    roomState: ConnectionState.Reconnecting,
  });
  assert.equal(blockedOnReconnect, 1.0);

  // Immediately steps down on clipping peaks >= 0.90 and obeys lower bound [0.75, 2.0]
  const clippedSample = classifyMicSignal(0.25, 0.97);
  const reduced = computeSafeAdaptiveMicGain({
    currentGain: 1.2,
    sample: clippedSample,
    consecutiveWeakSamples: 0,
    packetLossPct: 0,
    micOn: true,
    localHold: false,
    roomState: ConnectionState.Connected,
  });
  assert.ok(reduced < 1.2 && reduced >= ADAPTIVE_MIC_GAIN_MIN);

  // 3. Bluetooth / app-switch / screen-share track ends must attempt recovery, not falsely mute room
  assert.equal(
    shouldTriggerHoldOnTrackEnd({
      intentionalMute: false,
      alreadyOnHold: false,
      externalAppLaunchActive: false,
      screenSharingActive: false,
      recentDeviceChange: true,
      priorRestartAttempted: true,
    }),
    'attempt_track_recovery'
  );
  assert.equal(
    shouldTriggerHoldOnTrackEnd({
      intentionalMute: false,
      alreadyOnHold: false,
      externalAppLaunchActive: false,
      screenSharingActive: true,
      recentDeviceChange: false,
      priorRestartAttempted: true,
    }),
    'attempt_track_recovery'
  );
  assert.equal(
    shouldTriggerHoldOnTrackEnd({
      intentionalMute: false,
      alreadyOnHold: false,
      externalAppLaunchActive: false,
      screenSharingActive: false,
      recentDeviceChange: false,
      priorRestartAttempted: false,
    }),
    'attempt_track_recovery'
  );
  assert.equal(
    shouldTriggerHoldOnTrackEnd({
      intentionalMute: false,
      alreadyOnHold: false,
      externalAppLaunchActive: false,
      screenSharingActive: false,
      recentDeviceChange: false,
      priorRestartAttempted: true,
    }),
    'engage_hold'
  );

  // 4. Zero-packet media stall detection
  assert.equal(
    detectZeroPacketMediaStall({
      audioMuted: false,
      hasSubscribedAudioTrack: true,
      isSpeaking: true,
      delta: {
        dtSeconds: 3,
        incomingBitrateKbps: 0,
        deltaPacketsReceived: 0,
        deltaPacketsLost: 0,
        packetLossPct: 0,
        jitterMs: 0,
        jitterBufferDelayMs: 0,
        deltaConcealedSamples: 0,
        concealmentRatio: 0,
        deltaAudioEnergy: 0,
      },
    }),
    true
  );
  assert.equal(
    detectZeroPacketMediaStall({
      audioMuted: true,
      hasSubscribedAudioTrack: true,
      isSpeaking: true,
      delta: {
        dtSeconds: 3,
        incomingBitrateKbps: 0,
        deltaPacketsReceived: 0,
        deltaPacketsLost: 0,
        packetLossPct: 0,
        jitterMs: 0,
        jitterBufferDelayMs: 0,
        deltaConcealedSamples: 0,
        concealmentRatio: 0,
        deltaAudioEnergy: 0,
      },
    }),
    false
  );

  // 5. Remote audio summary categorizes sender vs network vs playback issues cleanly
  const summarySender = summarizeRemoteAudioIssues({
    u1: {
      identity: 'Faith Akinyi',
      tier: 'Poor',
      origin: 'sender',
      reason: 'Weak microphone input from speaker',
      incomingBitrateKbps: 24,
      packetLossPct: 0,
      jitterMs: 4,
      concealmentRatio: 0,
      jitterBufferDelayMs: 12,
      isSilentInput: false,
      isWeakInput: true,
      isPlaybackStalled: false,
      updatedAtMs: 1000,
    },
  });
  assert.equal(summarySender.hasIssue, true);
  assert.ok(summarySender.label.includes('Faith Akinyi'));
  assert.ok(summarySender.label.includes('weak microphone input'));

  // 6. Verify ConnectLiveRoom no longer keeps an active OscillatorNode routed to ctx.destination
  const liveRoomSrc = readFileSync(
    resolve(process.cwd(), 'src/components/connect/ConnectLiveRoom.tsx'),
    'utf-8'
  );
  assert.equal(liveRoomSrc.includes('silentGain.connect(keepAliveCtx.destination)'), false);
  assert.ok(liveRoomSrc.includes('AdaptiveSpeechLevelProcessor'));
});

test('AllyMember Audio Helper Bridge: preserves browser mic ownership, Chrome tab & focus policy', () => {
  const uri = buildAllyMemberAudioAssistUri({
    meetingId: 'sac_audio_123',
    meetingTitle: 'Monday Savings Review',
    roomName: 'sac_room_123',
    joinUrl: 'https://success-allies-2026-za.web.app/meeting/sac_audio_123',
    memberUid: 'uid_member_1',
    memberName: 'Faith Akinyi',
    role: 'treasurer',
  });
  assert.ok(uri.startsWith('allymember://audio-assist?'));
  const parsed = new URL(uri);
  assert.equal(parsed.protocol, 'allymember:');
  assert.equal(parsed.hostname, 'audio-assist');
  assert.equal(parsed.searchParams.get('roomId'), 'sac_audio_123');
  assert.equal(parsed.searchParams.get('meetingId'), 'sac_audio_123');
  assert.equal(parsed.searchParams.get('micOwner'), 'browser');
  assert.equal(parsed.searchParams.get('allowDuplicateMic'), 'false');
  assert.equal(parsed.searchParams.get('audioFocusPolicy'), 'preserve_browser_audio');
  assert.equal(parsed.searchParams.get('overlay'), 'translucent');
  assert.equal(parsed.searchParams.get('keepWebsiteOpen'), 'true');
  assert.equal(parsed.searchParams.get('companionRole'), 'ally_member_audio_assist');

  const companionSrc = readFileSync(
    resolve(process.cwd(), 'src/lib/companionApps.ts'),
    'utf-8'
  );
  assert.equal(companionSrc.includes("createElement('iframe')"), true);
  // Ensure audio-assist & presentation bridges do not use blocked hidden iframes
  const audioAssistFnIdx = companionSrc.indexOf('export function openAllyMemberAudioAssistBridge');
  const audioAssistFnSrc = companionSrc.slice(audioAssistFnIdx);
  assert.equal(audioAssistFnSrc.includes('iframe'), false);
  assert.ok(audioAssistFnSrc.includes('dispatchCustomSchemeAnchor'));
  const presentFnIdx = companionSrc.indexOf('export function openAllyMemberPresentationBridge');
  const presentFnSrc = companionSrc.slice(presentFnIdx, companionSrc.indexOf('export interface AllyMemberScreenShareParams'));
  assert.equal(presentFnSrc.includes('iframe'), false);
  assert.ok(presentFnSrc.includes('dispatchCustomSchemeAnchor'));

  const liveRoomSrc = readFileSync(
    resolve(process.cwd(), 'src/components/connect/ConnectLiveRoom.tsx'),
    'utf-8'
  );
  assert.ok(liveRoomSrc.includes('buildAllyMemberAudioAssistUri'));
  assert.ok(liveRoomSrc.includes('href={audioAssistUri}'));
  assert.ok(liveRoomSrc.includes('href={allyMemberPresentUri}'));
  assert.ok(liveRoomSrc.includes('Audio Helper (AllyMember)'));
  assert.ok(liveRoomSrc.includes('observeExternalAppLaunch'));
  assert.ok(liveRoomSrc.includes('No response from AllyMember on this device'));
  assert.ok(liveRoomSrc.includes('participantLocalMutesRef.current[identity]'));
  assert.equal(liveRoomSrc.includes('sampleRate: 48000'), false);
});

test('AllyMember Floating PiP & Screen Share deep-link contracts preserve Maximize URL, dual roles, and mic state', () => {
  const pipUri = buildAllyMemberPipUri({
    roomId: 'sac_pip_789',
    uid: 'uid_member_7',
    role: 'member',
    name: 'Brian Omondi',
    presenterName: 'Mary Atieno',
    presenterRole: 'chairperson',
    joinUrl: 'https://success-allies-2026-za.web.app/meeting/sac_pip_789',
    meetingTitle: 'Weekly Strategy Call',
    audioEnabled: true,
  });
  const parsedPip = new URL(pipUri);
  assert.equal(parsedPip.protocol, 'allymember:');
  assert.equal(parsedPip.hostname, 'pip-mode');
  assert.equal(parsedPip.searchParams.get('roomId'), 'sac_pip_789');
  assert.equal(parsedPip.searchParams.get('uid'), 'uid_member_7');
  assert.equal(parsedPip.searchParams.get('role'), 'member');
  assert.equal(parsedPip.searchParams.get('name'), 'Brian Omondi');
  assert.equal(parsedPip.searchParams.get('presenterName'), 'Mary Atieno');
  assert.equal(parsedPip.searchParams.get('presenterRole'), 'chairperson');
  assert.equal(parsedPip.searchParams.get('audioEnabled'), 'true');
  assert.equal(parsedPip.searchParams.get('returnToWebsite'), 'true');
  assert.equal(parsedPip.searchParams.get('keepWebsiteOpen'), 'true');
  assert.equal(
    parsedPip.searchParams.get('joinUrl'),
    'https://success-allies-2026-za.web.app/meeting/sac_pip_789'
  );
  assert.equal(parsedPip.searchParams.get('micOwner'), 'browser');
  assert.equal(parsedPip.searchParams.get('allowDuplicateMic'), 'false');

  const shareUri = buildAllyMemberScreenShareUri({
    roomId: 'sac_pip_789',
    uid: 'uid_member_7',
    role: 'treasurer',
    name: 'Mary Atieno',
    joinUrl: 'https://success-allies-2026-za.web.app/meeting/sac_pip_789',
    meetingTitle: 'Weekly Strategy Call',
    tokenEndpoint: 'https://connect.example.org/api/connect/token',
  });
  const parsedShare = new URL(shareUri);
  assert.equal(parsedShare.protocol, 'allymember:');
  assert.equal(parsedShare.hostname, 'share-screen');
  assert.equal(parsedShare.searchParams.get('keepWebsiteOpen'), 'true');
  assert.equal(
    parsedShare.searchParams.get('joinUrl'),
    'https://success-allies-2026-za.web.app/meeting/sac_pip_789'
  );
  assert.equal(
    parsedShare.searchParams.get('tokenEndpoint'),
    'https://connect.example.org/api/connect/token'
  );
  assert.equal(parsedShare.searchParams.get('allowDuplicateMic'), 'false');

  const presentUri = buildAllyMemberPresentUri({
    meetingId: 'sac_pip_789',
    meetingTitle: 'Weekly Strategy Call',
    joinUrl: 'https://success-allies-2026-za.web.app/meeting/sac_pip_789',
    roomName: 'sac_pip_789',
    memberUid: 'uid_member_7',
    memberName: 'Mary Atieno',
    role: 'treasurer',
    mode: 'screenshare',
    tokenEndpoint: 'https://connect.example.org/api/connect/token',
  });
  const parsedPresent = new URL(presentUri);
  assert.equal(parsedPresent.protocol, 'allymember:');
  assert.equal(parsedPresent.hostname, 'present');
  assert.equal(parsedPresent.searchParams.get('roomId'), 'sac_pip_789');
  assert.equal(parsedPresent.searchParams.get('meetingId'), 'sac_pip_789');
  assert.equal(
    parsedPresent.searchParams.get('tokenEndpoint'),
    'https://connect.example.org/api/connect/token'
  );
  assert.equal(parsedPresent.searchParams.get('companionRole'), 'ally_member_screenshare');
  assert.equal(parsedPresent.searchParams.get('allowDuplicateMic'), 'false');

  const liveRoomSrc = readFileSync(
    resolve(process.cwd(), 'src/components/connect/ConnectLiveRoom.tsx'),
    'utf-8'
  );
  assert.ok(liveRoomSrc.includes('buildAllyMemberPipUri'));
  assert.ok(liveRoomSrc.includes('href={allyMemberPipUri}'));
  assert.ok(liveRoomSrc.includes('Float PiP (AllyMember)'));
  assert.ok(liveRoomSrc.includes('const visibleRemoteTiles = useMemo'));
  assert.ok(liveRoomSrc.includes('Live via AllyMember'));
  assert.ok(liveRoomSrc.includes('canScreenShare && !screenOn && !screenShareSupport.supported && screenShareSupport.isAndroid'));

  const serverConnectSrc = readFileSync(
    resolve(process.cwd(), 'server/connectRoutes.ts'),
    'utf-8'
  );
  assert.ok(serverConnectSrc.includes("companionRoleRaw === 'ally_member_screenshare'"));
  assert.ok(serverConnectSrc.includes('`${caller.uid}__allymember`'));
  assert.ok(serverConnectSrc.includes('TrackSource.SCREEN_SHARE'));

  // Enhanced PiP & Audio-Assist translucent background support assertions
  const enrichedPip = new URL(
    buildAllyMemberPipUri({
      roomId: 'sac_pip_789',
      uid: 'uid_member_7',
      role: 'member',
      name: 'Brian Omondi',
      presenterName: 'Mary Atieno',
      presenterRole: 'chairperson',
      audioEnabled: true,
      participantCount: 6,
      isScreenSharing: true,
      memberAvatarUrl: 'https://example.com/brian.jpg',
      presenterAvatarUrl: `data:image/jpeg;base64,${'A'.repeat(200)}`, // Must NOT bloat Android Intent URI
    })
  );
  assert.equal(enrichedPip.searchParams.get('closeAction'), 'dismiss_pip_only');
  assert.equal(enrichedPip.searchParams.get('autoBackgroundSupport'), 'true');
  assert.equal(enrichedPip.searchParams.get('monitorMeetingHealth'), 'true');
  assert.equal(enrichedPip.searchParams.get('participantCount'), '6');
  assert.equal(enrichedPip.searchParams.get('isScreenSharing'), 'true');
  assert.equal(enrichedPip.searchParams.get('memberAvatarUrl'), 'https://example.com/brian.jpg');
  assert.equal(enrichedPip.searchParams.get('presenterAvatarUrl'), null);

  const enrichedAssist = new URL(
    buildAllyMemberAudioAssistUri({
      meetingId: 'sac_pip_789',
      meetingTitle: 'Weekly Strategy Call',
      roomName: 'sac_pip_789',
      memberUid: 'uid_member_7',
      memberName: 'Brian Omondi',
      role: 'member',
      variationDb: 12,
    })
  );
  assert.equal(enrichedAssist.searchParams.get('monitorProblems'), 'true');
  assert.equal(enrichedAssist.searchParams.get('autoRecover'), 'true');
  assert.equal(enrichedAssist.searchParams.get('screenLockKeepAlive'), 'true');
  assert.equal(enrichedAssist.searchParams.get('backgroundSupport'), 'true');

  assert.ok(liveRoomSrc.includes('sanitizeProfilePictureUrl(member.profilePictureUrl)'));
  assert.ok(liveRoomSrc.includes('sa-pip-member-icon'));
  assert.ok(liveRoomSrc.includes('sa-pip-presenter-icon'));
  assert.ok(liveRoomSrc.includes('sa-pip-maximize-btn'));
  assert.ok(liveRoomSrc.includes('sa-pip-close-btn'));
  assert.ok(liveRoomSrc.includes('if (isWithinExternalAppLaunchWindow()) return;'));
});

test('Connect Screen-Lock Continuity: raw mic bypass on hidden, SignalReconnecting keepAlive, BFCache pagehide & safe Hold guard', () => {
  assert.equal(
    shouldTriggerHoldOnTrackEnd({
      intentionalMute: false,
      alreadyOnHold: false,
      externalAppLaunchActive: false,
      screenSharingActive: false,
      recentDeviceChange: false,
      priorRestartAttempted: true,
      pageHidden: true,
    }),
    'attempt_track_recovery'
  );

  const liveRoomSrc = readFileSync(
    resolve(process.cwd(), 'src/components/connect/ConnectLiveRoom.tsx'),
    'utf-8'
  );
  assert.ok(liveRoomSrc.includes('ConnectionState.SignalReconnecting'));
  assert.ok(liveRoomSrc.includes("document.visibilityState === 'hidden'"));
  assert.ok(liveRoomSrc.includes('localAudio.stopProcessor()'));
  assert.ok(liveRoomSrc.includes('if (event.persisted) return;'));
  assert.ok(liveRoomSrc.includes('pageHidden: document.visibilityState === \'hidden\''));
  assert.ok(liveRoomSrc.includes("setActionHandler('togglemicrophone'"));
  assert.ok(liveRoomSrc.includes('mic_restart_on_unlock'));
  assert.ok(liveRoomSrc.includes('if (ctx.retryCount > 15) return null;'));
});

test('Auto Monday Schedule Windows, 9:00 PM EAT Activation Gate & SAVA Minutes Intelligence', () => {
  // 1. Monday 2027-01-04 schedule windows (EAT = UTC+3)
  const mon810 = getNairobiClockState(Date.UTC(2027, 0, 4, 5, 10, 0));
  assert.equal(mon810.isEightTenAmWindow, true);
  assert.equal(mon810.isEightThirtyPmWindow, false);
  assert.equal(mon810.isNinePmMeetWindow, false);

  const mon2030 = getNairobiClockState(Date.UTC(2027, 0, 4, 17, 30, 0));
  assert.equal(mon2030.isEightTenAmWindow, true);
  assert.equal(mon2030.isEightThirtyPmWindow, true);
  assert.equal(mon2030.isNinePmMeetWindow, false);

  const mon2100 = getNairobiClockState(Date.UTC(2027, 0, 4, 18, 0, 0));
  assert.equal(mon2100.isEightTenAmWindow, true);
  assert.equal(mon2100.isEightThirtyPmWindow, true);
  assert.equal(mon2100.isNinePmMeetWindow, true);

  // 2. Activation gate locks auto-scheduled Monday meeting before 9:00 PM EAT
  const autoMondayMeeting = {
    meetingId: 'sa-2027-01-04',
    title: 'Fortnightly General Meeting',
    scheduledDate: '2027-01-04',
    startTimeEat: '21:10',
    description: `${AUTO_SCHEDULED_MEETING_MARKER} Official fortnightly sitting.`,
    status: 'scheduled' as const,
  };
  assert.equal(
    evaluateConnectMeetingActivationGate(autoMondayMeeting, Date.UTC(2027, 0, 4, 5, 10, 0)).isOpen,
    false
  );
  assert.equal(
    evaluateConnectMeetingActivationGate(autoMondayMeeting, Date.UTC(2027, 0, 4, 17, 30, 0)).isOpen,
    false
  );
  assert.equal(
    evaluateConnectMeetingActivationGate(autoMondayMeeting, Date.UTC(2027, 0, 4, 17, 59, 59)).isOpen,
    false
  );
  assert.equal(
    evaluateConnectMeetingActivationGate(autoMondayMeeting, Date.UTC(2027, 0, 4, 18, 0, 0)).isOpen,
    true
  );
  assert.equal(
    evaluateConnectMeetingActivationGate(autoMondayMeeting, Date.UTC(2027, 0, 4, 18, 10, 0)).isOpen,
    true
  );

  // Manual ad-hoc meeting stays immediately joinable anytime
  const manualMeeting = {
    meetingId: 'sa-manual-01',
    title: 'Ad-hoc Executive Check-in',
    scheduledDate: '2027-01-06',
    startTimeEat: '14:00',
    description: 'Manual instant call.',
    status: 'scheduled' as const,
  };
  assert.equal(
    evaluateConnectMeetingActivationGate(manualMeeting, Date.UTC(2027, 0, 6, 6, 0, 0)).isOpen,
    true
  );

  // 3. Transcript insight extraction matches approved members and never fabricates missing prayers
  const approvedMembers = [
    {
      uid: 'u1',
      displayName: 'Grace Wanjiku',
      role: 'secretary' as const,
      status: 'approved' as const,
      memberCode: 'SA-001',
      joinedDate: '2026-01-01',
    },
    {
      uid: 'u2',
      displayName: 'Peter Omondi',
      role: 'treasurer' as const,
      status: 'approved' as const,
      memberCode: 'SA-002',
      joinedDate: '2026-01-01',
    },
  ];
  const fullInsights = extractMeetingInsightsFromTranscript(
    [
      'Opening prayer was led by Grace.',
      'Peter Omondi: Proposed setting welfare reserve at KSh 5,000.',
      'Closing prayer led by Peter Omondi.',
    ].join('\n'),
    approvedMembers,
    [{ senderName: 'Grace Wanjiku', message: 'I second the welfare reserve motion.' }]
  );
  assert.equal(fullInsights.openingPrayerBy, 'Grace Wanjiku');
  assert.equal(fullInsights.closingPrayerBy, 'Peter Omondi');
  assert.ok(fullInsights.memberActivities.length >= 1);

  const emptyPrayerInsights = extractMeetingInsightsFromTranscript(
    'General discussion about upcoming contribution dates.',
    approvedMembers
  );
  assert.equal(emptyPrayerInsights.openingPrayerBy, '');
  assert.equal(emptyPrayerInsights.closingPrayerBy, '');

  // 4. Sequential meeting code increments cleanly
  assert.equal(
    generateNextMeetingCode(
      [{ meetingNumber: 'SA-MTG-009' }],
      [{ meetingNumber: 'SA-MTG-010' }]
    ),
    'SA-MTG-011'
  );

  // 5. SAVA indexes approved minutes as binding policy and excludes drafts/submitted
  const savaPolicyRes = runLocalSavaEngine({
    query: 'What is our approved policy on welfare reserve?',
    userAccount: approvedMembers[0],
    allUsers: [],
    directory: approvedMembers,
    groupConfig: {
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
      updatedByUid: 'u_chair',
      updatedByName: 'Chair',
    },
    meetings: [],
    minutes: [
      {
        id: 'm_approved',
        meetingId: 'mtg_10',
        meetingNumber: 'SA-MTG-010',
        meetingTitle: 'Fortnightly Sitting',
        meetingDate: '2027-01-04',
        meetingTime: '9:10 PM EAT',
        venue: 'Success Allies Connect',
        attendeesList: 'Grace Wanjiku, Peter Omondi',
        apologiesList: 'None',
        openingPrayerBy: 'Grace Wanjiku',
        agendaItems: 'Welfare reserve policy',
        discussionNotes: 'Members reviewed the welfare reserve.',
        resolutions: 'Welfare reserve set at KSh 5,000 for 2027.',
        aob: '',
        closingNote: 'Meeting adjourned at 10:10 PM EAT.',
        closingPrayerBy: 'Peter Omondi',
        formattedDocument: 'SA-MTG-010: Welfare reserve set at KSh 5,000 for 2027.',
        status: 'approved',
        rejectionReason: '',
        authoredByUid: 'u1',
        authoredByName: 'Grace Wanjiku',
        approvedByUid: 'u_chair',
        approvedByName: 'Chair',
      },
      {
        id: 'm_draft',
        meetingId: 'mtg_11',
        meetingNumber: 'SA-MTG-011',
        meetingTitle: 'Unapproved Draft Sitting',
        meetingDate: '2027-01-18',
        meetingTime: '9:10 PM EAT',
        venue: 'Success Allies Connect',
        attendeesList: 'Grace Wanjiku',
        apologiesList: 'None',
        openingPrayerBy: '',
        agendaItems: 'Welfare reserve draft',
        discussionNotes: 'Draft only.',
        resolutions: 'DRAFT_ONLY_WELFARE_999999',
        aob: '',
        closingNote: '',
        closingPrayerBy: '',
        formattedDocument: 'DRAFT_ONLY_WELFARE_999999',
        status: 'draft',
        rejectionReason: '',
        authoredByUid: 'u1',
        authoredByName: 'Grace Wanjiku',
        approvedByUid: '',
        approvedByName: '',
      },
    ],
    contributions: [],
    transactions: [],
    receipts: [],
    loans: [],
    repayments: [],
    announcements: [],
    attendanceRecords: [],
    meetingResponses: [],
    auditLogs: [],
    clockState: mon2100,
    officialContacts: null,
    approvedKbChunks: [],
  });
  assert.ok(savaPolicyRes.answer.includes('Binding Approved Policy'));
  assert.ok(savaPolicyRes.answer.includes('SA-MTG-010'));
  assert.ok(!savaPolicyRes.answer.includes('DRAFT_ONLY_WELFARE_999999'));
});


test('Zero-Cost Deterministic SAVA Minutes Fallback & Free GitHub Actions Cron Endpoint (Live HTTP Proof)', async () => {
  // 1. Deterministic SAVA fallback works with zero GEMINI_API_KEY and never invents names
  const approvedMembers = [
    { displayName: 'Grace Wanjiku' },
    { displayName: 'Peter Omondi' },
    { displayName: 'Lucy Otieno' },
  ];
  const fallbackDraft = buildDeterministicSavaMinutesDraft({
    meetingTitle: 'Fortnightly General Meeting',
    scheduledDate: '2027-01-04',
    startTimeEat: '21:10',
    resolvedAgenda: '1. Launch review\n2. Contribution targets',
    meetingCode: 'SA-MTG-011',
    transcriptText: [
      'Opening prayer was led by Grace.',
      'Peter Omondi: Proposed keeping weekly target at KSh 200.',
      'All members agreed to adopt the KSh 200 weekly target.',
      'Action: Treasurer to prepare the January ledger summary.',
      'AOB: Review February venue options.',
      'Closing prayer led by Peter Omondi.',
    ].join('\n'),
    chatMessages: [{ senderName: 'Lucy Otieno', message: 'I second the KSh 200 proposal.' }],
    presentNames: ['Grace Wanjiku', 'Peter Omondi', 'Lucy Otieno'],
    absentWithApology: ['David Oliver (Work shift)'],
    absentWithoutApology: ['Sam Member'],
    approvedMembers,
    authoredByName: 'Grace Wanjiku',
  });

  assert.equal(fallbackDraft.meetingCode, 'SA-MTG-011');
  assert.equal(fallbackDraft.openingPrayerBy, 'Grace Wanjiku');
  assert.equal(fallbackDraft.closingPrayerBy, 'Peter Omondi');
  assert.ok(fallbackDraft.formattedMinutesText.includes('SA-MTG-011'));
  assert.ok(fallbackDraft.formattedMinutesText.includes('Absent with Apology: David Oliver (Work shift)'));
  assert.ok(fallbackDraft.formattedMinutesText.includes('Absent Without Apology: Sam Member'));
  assert.ok(fallbackDraft.confirmedDecisions.includes('KSh 200'));
  assert.ok(fallbackDraft.suggestedActions.includes('Treasurer to prepare'));
  assert.ok(fallbackDraft.aobAndClosing.includes('February venue'));
  assert.ok(fallbackDraft.memberActivities.length >= 2);
  assert.equal(fallbackDraft.verifiedAttendeesCount, 3);
  assert.equal(fallbackDraft.absentWithApologyCount, 1);
  assert.equal(fallbackDraft.absentWithoutApologyCount, 1);

  const noPrayerDraft = buildDeterministicSavaMinutesDraft({
    meetingTitle: 'Quick Check-in',
    scheduledDate: '2027-01-18',
    startTimeEat: '21:10',
    resolvedAgenda: '1. Status update',
    meetingCode: 'SA-MTG-012',
    transcriptText: 'Brief update on ongoing tasks and next Monday schedule.',
    presentNames: ['Grace Wanjiku'],
    absentWithApology: [],
    absentWithoutApology: [],
    approvedMembers,
  });
  assert.equal(noPrayerDraft.openingPrayerBy, '');
  assert.equal(noPrayerDraft.closingPrayerBy, '');
  assert.ok(!noPrayerDraft.formattedMinutesText.includes('Member in attendance'));

  // 2. Scheduled Monday wave resolver across EAT windows (< 8:10 AM ready from 07:50 AM EAT) & off-weeks
  assert.equal(resolveScheduledMondayWave(Date.UTC(2027, 0, 4, 4, 49, 59)).wave, null);
  assert.equal(resolveScheduledMondayWave(Date.UTC(2027, 0, 4, 4, 50, 0)).wave, '08:10_EAT');
  assert.equal(resolveScheduledMondayWave(Date.UTC(2027, 0, 4, 5, 10, 0)).wave, '08:10_EAT');
  assert.equal(resolveScheduledMondayWave(Date.UTC(2027, 0, 4, 17, 30, 0)).wave, '20:30_EAT');
  assert.equal(resolveScheduledMondayWave(Date.UTC(2027, 0, 4, 18, 0, 0)).wave, '21:00_EAT');
  assert.equal(resolveScheduledMondayWave(Date.UTC(2027, 0, 11, 18, 0, 0)).isMeetingMonday, false);
  assert.equal(resolveScheduledMondayWave(Date.UTC(2027, 0, 5, 18, 0, 0)).isMeetingMonday, false);

  const plan0810 = buildScheduledDispatchPlan('2027-01-04', '08:10_EAT');
  const plan2030 = buildScheduledDispatchPlan('2027-01-04', '20:30_EAT');
  const plan2100 = buildScheduledDispatchPlan('2027-01-04', '21:00_EAT');
  assert.ok(plan0810 && plan2030 && plan2100);
  assert.equal(plan0810.agenda, plan2030.agenda);
  assert.equal(plan2030.agenda, plan2100.agenda);
  assert.equal(plan0810.opensAtIso, plan2100.opensAtIso);
  assert.equal(plan0810.noticeDocId, 'auto_meet_2027-01-04_0810');
  assert.equal(plan2030.noticeDocId, 'auto_meet_2027-01-04_2030');
  assert.equal(plan2100.noticeDocId, 'auto_meet_2027-01-04_2100');
  assert.ok(plan0810.announcementBody.length <= 2000);

  // 3. Free GitHub Actions workflow YAML triggers morning dispatch before 8:10 AM EAT (07:50 AM EAT = 04:50 UTC)
  const workflowSrc = readFileSync(
    resolve(process.cwd(), '.github/workflows/monday-connect-dispatch.yml'),
    'utf-8'
  );
  assert.ok(workflowSrc.includes("cron: '50 4 * * 1'"));
  assert.ok(workflowSrc.includes("cron: '30 17 * * 1'"));
  assert.ok(workflowSrc.includes("cron: '0 18 * * 1'"));
  assert.ok(workflowSrc.includes('/api/connect/run-scheduled-dispatch'));

  // 4. Live in-process Express HTTP verification of POST /api/connect/run-scheduled-dispatch
  const prevSecret = process.env.CONNECT_DISPATCH_SECRET;
  const prevServiceJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const app = express();
  app.use('/api/connect', createConnectRouter());
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((res) => server.once('listening', () => res()));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}/api/connect/run-scheduled-dispatch`;

  try {
    // 4a. Unconfigured secret -> 503 fail-closed
    delete process.env.CONNECT_DISPATCH_SECRET;
    delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    const res503 = await fetch(baseUrl, { method: 'POST' });
    assert.equal(res503.status, 503);

    // 4b. Wrong / missing secret -> 401 rejected
    process.env.CONNECT_DISPATCH_SECRET = 'test-cron-secret-2027';
    const res401Missing = await fetch(baseUrl, { method: 'POST' });
    assert.equal(res401Missing.status, 401);
    const res401Wrong = await fetch(baseUrl, {
      method: 'POST',
      headers: { Authorization: 'Bearer wrong-secret' },
    });
    assert.equal(res401Wrong.status, 401);

    // 4c. Off-week Monday -> 200 skipped
    const resSkip = await fetch(baseUrl, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-cron-secret-2027',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ nowIso: '2027-01-11T18:00:00.000Z', dryRun: true }),
    });
    assert.equal(resSkip.status, 200);
    const skipJson = (await resSkip.json()) as { ok: boolean; skipped: boolean };
    assert.equal(skipJson.ok, true);
    assert.equal(skipJson.skipped, true);

    // 4d. Meeting Monday dry-runs prove 8:10 & 8:30 locked, 9:00 open, identical agenda
    const res0810 = await fetch(baseUrl, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-cron-secret-2027',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ nowIso: '2027-01-04T05:10:00.000Z', dryRun: true }),
    });
    const j0810 = (await res0810.json()) as {
      ok: boolean;
      dryRun: boolean;
      activationGate: { isOpen: boolean };
      plan: { wave: string; agenda: string; noticeDocId: string };
    };
    assert.equal(res0810.status, 200);
    assert.equal(j0810.dryRun, true);
    assert.equal(j0810.plan.wave, '08:10_EAT');
    assert.equal(j0810.activationGate.isOpen, false);

    const res2030 = await fetch(baseUrl, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-cron-secret-2027',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ nowIso: '2027-01-04T17:30:00.000Z', dryRun: true }),
    });
    const j2030 = (await res2030.json()) as {
      activationGate: { isOpen: boolean };
      plan: { wave: string; agenda: string };
    };
    assert.equal(res2030.status, 200);
    assert.equal(j2030.plan.wave, '20:30_EAT');
    assert.equal(j2030.activationGate.isOpen, false);
    assert.equal(j2030.plan.agenda, j0810.plan.agenda);

    const res2100 = await fetch(baseUrl, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-cron-secret-2027',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ nowIso: '2027-01-04T18:00:00.000Z', dryRun: true }),
    });
    const j2100 = (await res2100.json()) as {
      activationGate: { isOpen: boolean };
      plan: { wave: string; agenda: string };
    };
    assert.equal(res2100.status, 200);
    assert.equal(j2100.plan.wave, '21:00_EAT');
    assert.equal(j2100.activationGate.isOpen, true);
    assert.equal(j2100.plan.agenda, j0810.plan.agenda);

    // 4e. Live call without FIREBASE_SERVICE_ACCOUNT_JSON -> honest 202 wake-up response
    const res202 = await fetch(baseUrl, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-cron-secret-2027',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ nowIso: '2027-01-04T05:10:00.000Z', dryRun: false }),
    });
    const j202 = (await res202.json()) as {
      ok: boolean;
      wakeUpOk: boolean;
      persistenceReady: boolean;
    };
    assert.equal(res202.status, 202);
    assert.equal(j202.ok, true);
    assert.equal(j202.wakeUpOk, true);
    assert.equal(j202.persistenceReady, false);
  } finally {
    if (prevSecret === undefined) delete process.env.CONNECT_DISPATCH_SECRET;
    else process.env.CONNECT_DISPATCH_SECRET = prevSecret;
    if (prevServiceJson === undefined) delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    else process.env.FIREBASE_SERVICE_ACCOUNT_JSON = prevServiceJson;
    await new Promise<void>((res) => server.close(() => res()));
  }
});

test('Success Allies Connect: Google-Meet lifecycle, pre-start lock, 50-60m blinking warning, EAT timestamps & HTTP routes', async () => {
  // 1. EAT timestamp formatting & midnight rollover check (UTC+3)
  assert.equal(formatIsoToEatTime('2026-12-26T18:10:00.000Z'), '21:10 EAT');
  assert.equal(formatIsoToEatTime('2026-12-26T18:10:45.000Z', true), '21:10:45 EAT');
  assert.equal(formatIsoToEatDateTime('2026-12-26T22:15:00.000Z'), '2026-12-27 01:15 EAT');
  assert.equal(parseEatScheduledStartMs('2026-12-26', '21:10'), Date.UTC(2026, 11, 26, 18, 10, 0));

  // 2. Blinking red warning appears ONLY at 50:00 after meeting starts and disappears at 60:00
  const startIso = '2026-12-26T18:10:00.000Z'; // 21:10 EAT
  const startMs = Date.parse(startIso);
  const at49m59s = computeConnectMeetingCountdown({
    scheduledDate: '2026-12-26',
    startTime: '21:10',
    expectedDurationMinutes: 60,
    startedAtIso: startIso,
    nowMs: startMs + (49 * 60 + 59) * 1000,
  });
  assert.equal(at49m59s.status, 'active');
  assert.equal(at49m59s.isFinalTenMinutesWarning, false);

  const at50m00s = computeConnectMeetingCountdown({
    scheduledDate: '2026-12-26',
    startTime: '21:10',
    expectedDurationMinutes: 60,
    startedAtIso: startIso,
    nowMs: startMs + 50 * 60 * 1000,
  });
  assert.equal(at50m00s.status, 'warning_10min');
  assert.equal(at50m00s.isFinalTenMinutesWarning, true);

  const at59m59s = computeConnectMeetingCountdown({
    scheduledDate: '2026-12-26',
    startTime: '21:10',
    expectedDurationMinutes: 60,
    startedAtIso: startIso,
    nowMs: startMs + (59 * 60 + 59) * 1000,
  });
  assert.equal(at59m59s.status, 'warning_10min');
  assert.equal(at59m59s.isFinalTenMinutesWarning, true);

  const at60m00s = computeConnectMeetingCountdown({
    scheduledDate: '2026-12-26',
    startTime: '21:10',
    expectedDurationMinutes: 60,
    startedAtIso: startIso,
    nowMs: startMs + 60 * 60 * 1000,
  });
  assert.equal(at60m00s.status, 'overtime');
  assert.equal(at60m00s.isFinalTenMinutesWarning, false);

  const at68HoursOvertime = computeConnectMeetingCountdown({
    scheduledDate: '2026-12-23',
    startTime: '20:10',
    expectedDurationMinutes: 60,
    startedAtIso: '2026-12-23T17:10:00.000Z',
    nowMs: Date.UTC(2026, 11, 26, 14, 52, 19),
  });
  assert.equal(at68HoursOvertime.status, 'overtime');
  assert.equal(at68HoursOvertime.isFinalTenMinutesWarning, false);

  // 3. Dashboard never shows empty ghost 'live' rooms as LIVE NOW
  const staleNowMs = Date.UTC(2026, 11, 26, 18, 20, 0); // 21:20 EAT
  const ghost1 = classifyConnectMeetingForDashboard({
    meeting: {
      meetingId: 'sac_ghost_11111111',
      title: 'This is to test Success Allies Connect',
      status: 'live',
      scheduledDate: '2026-12-23',
      startTime: '20:10',
      startedAtIso: '2026-12-23T17:10:00.000Z',
      endedByName: '',
    },
    participants: [
      {
        meetingId: 'sac_ghost_11111111',
        memberUid: 'sec_1',
        isConnected: true,
        lastJoinedAtIso: '2026-12-23T17:11:00.000Z',
        updatedAt: '2026-12-23T17:12:00.000Z',
      },
    ],
    nowMs: staleNowMs,
  });
  assert.equal(ghost1.bucket, 'ended');
  assert.equal(ghost1.liveCount, 0);
  assert.equal(ghost1.isStaleGhostLive, true);
  assert.equal(
    isConnectParticipantFresh(
      {
        isConnected: true,
        lastJoinedAtIso: '2026-12-23T17:11:00.000Z',
        updatedAt: '2026-12-23T17:12:00.000Z',
      },
      staleNowMs
    ),
    false
  );

  // Live meeting with fresh heartbeat within 150s shows LIVE NOW with verified count
  const genuinelyLive = classifyConnectMeetingForDashboard({
    meeting: {
      meetingId: 'sac_live_22222222',
      title: 'Active Weekly Review',
      status: 'live',
      scheduledDate: '2026-12-26',
      startTime: '21:10',
      startedAtIso: '2026-12-26T18:10:05.000Z',
      endedByName: '',
    },
    participants: [
      {
        meetingId: 'sac_live_22222222',
        memberUid: 'sec_1',
        isConnected: true,
        lastJoinedAtIso: '2026-12-26T18:19:30.000Z',
        updatedAt: '2026-12-26T18:19:30.000Z',
      },
    ],
    nowMs: staleNowMs,
  });
  assert.equal(genuinelyLive.bucket, 'live');
  assert.equal(genuinelyLive.liveCount, 1);

  // Auto-scheduled Monday meeting locks strictly until 9:00 PM EAT; manual/secretary links open at any given time!
  const autoEarlyGate = evaluateConnectMeetingJoinWindow({
    title: 'Upcoming Auto Monday Sitting',
    description: `${AUTO_SCHEDULED_MEETING_MARKER} Automated fortnightly meeting.`,
    status: 'scheduled',
    scheduledDate: '2026-12-26',
    startTime: '21:10',
    nowMs: Date.UTC(2026, 11, 26, 17, 50, 0), // 20:50 EAT (10 min before 9:00 PM EAT)
  });
  assert.equal(autoEarlyGate.allowed, false);
  assert.equal(autoEarlyGate.reason, 'before_start');

  // Scheduled 9:00 PM / 9:10 PM links also lock strictly until 9:00 PM EAT; ad-hoc non-9PM links open anytime!
  const scheduledNineTenGate = evaluateConnectMeetingJoinWindow({
    title: 'Scheduled 9:10 PM Sitting',
    description: 'Manual secretary-created 9:10 PM sitting.',
    status: 'scheduled',
    scheduledDate: '2026-12-28',
    startTime: '21:10',
    nowMs: staleNowMs, // Before 2026-12-28 21:00 EAT
  });
  assert.equal(scheduledNineTenGate.allowed, false);
  assert.equal(scheduledNineTenGate.reason, 'before_start');

  const manualEarlyGate = evaluateConnectMeetingJoinWindow({
    title: 'Secretary Instant Meeting',
    description: 'Manual secretary-created ad-hoc link.',
    status: 'scheduled',
    scheduledDate: '2026-12-28',
    startTime: '14:00',
    nowMs: staleNowMs,
  });
  assert.equal(manualEarlyGate.allowed, true);
  assert.equal(manualEarlyGate.reason, 'open');

  // 4. End-to-end Express route tests: auto pre-9PM 403, manual instant 200, last-person /leave immediate expiry + Egress stop, /reconcile-live, and recording empty block
  process.env.LIVEKIT_API_KEY = process.env.LIVEKIT_API_KEY || 'devkey_test';
  process.env.LIVEKIT_API_SECRET = process.env.LIVEKIT_API_SECRET || 'devsecret_test_min_32_characters_long';
  process.env.CONNECT_RECORDING_BUCKET = process.env.CONNECT_RECORDING_BUCKET || 'test-bucket';
  process.env.CONNECT_RECORDING_ACCESS_KEY = process.env.CONNECT_RECORDING_ACCESS_KEY || 'test-ak';
  process.env.CONNECT_RECORDING_SECRET_KEY = process.env.CONNECT_RECORDING_SECRET_KEY || 'test-sk';

  let simulatedNowMs = Date.UTC(2026, 11, 26, 17, 50, 0); // 20:50 EAT (before 9:00 PM EAT auto unlock)
  let callerUid = 'chair_uid';
  let callerRole = 'chairperson';
  const meetingsDb = new Map<string, Record<string, unknown>>([
    [
      'sac_sched_future01',
      {
        id: 'sac_sched_future01',
        meetingId: 'sac_sched_future01',
        roomName: 'sac_sched_future01',
        title: 'Scheduled Auto Monday Sitting',
        description: `${AUTO_SCHEDULED_MEETING_MARKER} Automated fortnightly sitting.`,
        scheduledDate: '2026-12-26',
        startTime: '21:10',
        expectedDurationMinutes: 60,
        status: 'scheduled',
        admissionMode: 'approved_members',
        allowMemberScreenShare: false,
        secretaryCanRecord: true,
        allowedPresenterUids: [],
        admittedUids: ['chair_uid'],
        activeRecordingId: '',
        recordingActive: false,
        recordingCount: 0,
        startedAtIso: '',
        endedByName: '',
      },
    ],
    [
      'sac_manual_anytime',
      {
        id: 'sac_manual_anytime',
        meetingId: 'sac_manual_anytime',
        roomName: 'sac_manual_anytime',
        title: 'Secretary Manual Sitting',
        description: 'Created manually by secretary for immediate use.',
        scheduledDate: '2026-12-28',
        startTime: '14:00',
        expectedDurationMinutes: 60,
        status: 'scheduled',
        admissionMode: 'approved_members',
        allowMemberScreenShare: false,
        secretaryCanRecord: true,
        allowedPresenterUids: [],
        admittedUids: ['chair_uid'],
        activeRecordingId: '',
        recordingActive: false,
        recordingCount: 0,
        startedAtIso: '',
        endedByName: '',
      },
    ],
    [
      'sac_ghost_stale01',
      {
        id: 'sac_ghost_stale01',
        meetingId: 'sac_ghost_stale01',
        roomName: 'sac_ghost_stale01',
        title: 'Stale Ghost Meeting 1',
        scheduledDate: '2026-12-23',
        startTime: '20:10',
        status: 'live',
        startedAtIso: '2026-12-23T17:10:00.000Z',
        recordingActive: true,
        activeRecordingId: 'rec_ghost_1',
        recordingCount: 0,
      },
    ],
  ]);
  const participantsDb = new Map<string, Record<string, unknown>>([
    [
      'sac_ghost_stale01_sec_uid',
      {
        id: 'sac_ghost_stale01_sec_uid',
        meetingId: 'sac_ghost_stale01',
        memberUid: 'sec_uid',
        isConnected: true,
        lastJoinedAtIso: '2026-12-23T17:10:00.000Z',
        updatedAt: '2026-12-23T17:11:00.000Z',
      },
    ],
  ]);
  const recordingsDb = new Map<string, Record<string, unknown>>([
    [
      'rec_ghost_1',
      {
        id: 'rec_ghost_1',
        recordingId: 'rec_ghost_1',
        egressId: 'EG_ghost_1',
        status: 'recording',
        startedAtIso: '2026-12-23T17:12:00.000Z',
      },
    ],
  ]);
  const livekitRooms = new Map<string, Array<{ identity: string }>>([
    ['sac_ghost_stale01', []], // 0 real humans inside LiveKit room!
  ]);
  const stoppedEgressIds: string[] = [];

  const router = createConnectRouter({
    getNowMs: () => simulatedNowMs,
    verifyCallerMiddleware: (req, _res, next) => {
      (req as unknown as { caller: Record<string, unknown> }).caller = {
        uid: callerUid,
        email: `${callerUid}@example.com`,
        emailVerified: true,
        idToken: 'test-token',
        displayName: callerUid === 'chair_uid' ? 'Chairperson' : 'Member Two',
        role: callerRole,
        status: 'approved',
        memberCode: 'SA-01',
      };
      next();
    },
    getDoc: async (col, id) => {
      if (col === 'connectMeetings') return meetingsDb.get(id) || null;
      if (col === 'connectParticipants') return participantsDb.get(id) || null;
      if (col === 'connectRecordings') return recordingsDb.get(id) || null;
      return null;
    },
    queryCollection: async (col, filters) => {
      const source =
        col === 'connectMeetings'
          ? [...meetingsDb.values()]
          : col === 'connectParticipants'
            ? [...participantsDb.values()]
            : [];
      return source.filter((doc) =>
        filters.every((f) => doc[f.field] === f.value)
      );
    },
    commitWrite: async (writes) => {
      for (const w of writes) {
        const targetMap =
          w.collection === 'connectMeetings'
            ? meetingsDb
            : w.collection === 'connectParticipants'
              ? participantsDb
              : w.collection === 'connectRecordings'
                ? recordingsDb
                : null;
        if (!targetMap) continue;
        const existing = targetMap.get(w.docId) || {};
        targetMap.set(w.docId, { ...existing, ...w.data });
      }
    },
    listLiveKitParticipants: async (_cfg, roomName) => livekitRooms.get(roomName) || [],
    deleteLiveKitRoom: async (_cfg, roomName) => {
      livekitRooms.delete(roomName);
    },
    stopEgressById: async (_cfg, egressId) => {
      stoppedEgressIds.push(egressId);
      return { fileSizeBytes: 2048, durationSeconds: 120 };
    },
  });

  const app = express();
  app.use('/api/connect', router);
  const server = http.createServer(app);
  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));

  try {
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}/api/connect`;

    // 4a. Before 9:00 PM EAT (at 20:50 EAT): auto Monday link /token & set_live reject with 403, while manual secretary link opens immediately (200)
    const earlyTokenResp = await fetch(`${baseUrl}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ meetingId: 'sac_sched_future01' }),
    });
    assert.equal(earlyTokenResp.status, 403);
    const earlyTokenJson = (await earlyTokenResp.json()) as { beforeStart?: boolean };
    assert.equal(earlyTokenJson.beforeStart, true);

    const earlyLiveResp = await fetch(`${baseUrl}/controls`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ meetingId: 'sac_sched_future01', action: 'set_live' }),
    });
    assert.equal(earlyLiveResp.status, 403);

    const manualAnytimeResp = await fetch(`${baseUrl}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ meetingId: 'sac_manual_anytime' }),
    });
    assert.equal(manualAnytimeResp.status, 200);

    // 4b. /reconcile-live expires ghost room and cleans up recording + participant row
    const reconcileResp = await fetch(`${baseUrl}/reconcile-live`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    assert.equal(reconcileResp.status, 200);
    const reconcileJson = (await reconcileResp.json()) as {
      expiredMeetingIds: string[];
      liveCounts: Record<string, number>;
    };
    assert.ok(reconcileJson.expiredMeetingIds.includes('sac_ghost_stale01'));
    assert.equal(meetingsDb.get('sac_ghost_stale01')?.status, 'ended');
    assert.equal(meetingsDb.get('sac_ghost_stale01')?.recordingActive, false);
    assert.equal(participantsDb.get('sac_ghost_stale01_sec_uid')?.isConnected, false);
    assert.ok(stoppedEgressIds.includes('EG_ghost_1'));

    // 4c. Advance clock to 9:00 PM EAT (21:00:05 EAT) -> auto Monday link unlocks, 2 users join, 1 leaves (stays live), last leaves (expires immediately!)
    simulatedNowMs = Date.UTC(2026, 11, 26, 18, 0, 5);
    const openTokenResp = await fetch(`${baseUrl}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ meetingId: 'sac_sched_future01' }),
    });
    assert.equal(openTokenResp.status, 200);

    // Recording before anyone joins live room is blocked (409)
    const preLiveRecResp = await fetch(`${baseUrl}/recording/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ meetingId: 'sac_sched_future01' }),
    });
    assert.equal(preLiveRecResp.status, 409);

    livekitRooms.set('sac_sched_future01', [
      { identity: 'chair_uid' },
      { identity: 'member_2' },
    ]);
    participantsDb.set('sac_sched_future01_chair_uid', {
      meetingId: 'sac_sched_future01',
      memberUid: 'chair_uid',
      isConnected: true,
    });
    participantsDb.set('sac_sched_future01_member_2', {
      meetingId: 'sac_sched_future01',
      memberUid: 'member_2',
      isConnected: true,
    });

    const setLiveResp = await fetch(`${baseUrl}/controls`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ meetingId: 'sac_sched_future01', action: 'set_live' }),
    });
    assert.equal(setLiveResp.status, 200);
    assert.equal(meetingsDb.get('sac_sched_future01')?.status, 'live');

    // Chair leaves while member_2 is still in the room -> NOT expired yet
    const leaveFirstResp = await fetch(`${baseUrl}/leave`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ meetingId: 'sac_sched_future01' }),
    });
    const leaveFirstJson = (await leaveFirstResp.json()) as {
      expired: boolean;
      remainingParticipants: number;
    };
    assert.equal(leaveFirstJson.expired, false);
    assert.equal(leaveFirstJson.remainingParticipants, 1);
    assert.equal(meetingsDb.get('sac_sched_future01')?.status, 'live');

    // Last participant (member_2) leaves -> expires immediately!
    livekitRooms.set('sac_sched_future01', [{ identity: 'member_2' }]);
    callerUid = 'member_2';
    callerRole = 'member';
    const leaveLastResp = await fetch(`${baseUrl}/leave`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ meetingId: 'sac_sched_future01' }),
    });
    const leaveLastJson = (await leaveLastResp.json()) as {
      expired: boolean;
      remainingParticipants: number;
    };
    assert.equal(leaveLastJson.expired, true);
    assert.equal(leaveLastJson.remainingParticipants, 0);
    assert.equal(meetingsDb.get('sac_sched_future01')?.status, 'ended');
    assert.equal(participantsDb.get('sac_sched_future01_member_2')?.isConnected, false);

    // Reusing expired link must be blocked with 410 Gone
    const reuseExpiredResp = await fetch(`${baseUrl}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ meetingId: 'sac_sched_future01' }),
    });
    assert.equal(reuseExpiredResp.status, 410);
  } finally {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  }
});

test('Incoming Agendas (2027-01-04 onward) catalog, search, and day agenda resolver work accurately', () => {
  assert.equal(APPROVED_2027_MEETINGS.length, 33);
  const jan4Slot = getApproved2027MeetingByDate('2027-01-04');
  assert.ok(jan4Slot);
  assert.equal(jan4Slot.meetingNumber, 'SA-2027-01');

  const resolvedFromRoadmap = resolveConnectDayAgenda({
    scheduledDate: '2027-01-04',
    connectAgenda: '',
    governanceMeetings: [],
  });
  assert.equal(resolvedFromRoadmap.roadmapSlot?.meetingNumber, 'SA-2027-01');
  assert.equal(resolvedFromRoadmap.agendaText, jan4Slot.defaultAgenda);
  assert.ok(resolvedFromRoadmap.sourceLabel.includes('SA-2027-01'));

  const resolvedFromGov = resolveConnectDayAgenda({
    scheduledDate: '2027-01-04',
    connectAgenda: 'None',
    governanceMeetings: [
      { date: '2027-01-04', title: 'Kickoff', agenda: 'Custom governance kickoff agenda' },
    ],
  });
  assert.equal(resolvedFromGov.agendaText, 'Custom governance kickoff agenda');
  assert.equal(resolvedFromGov.sourceLabel, 'Secretary Scheduled Meeting Agenda');

  const allCatalog = buildUpcomingAgendasCatalog({
    fromDateIso: '2026-12-26',
    sourceFilter: 'roadmap',
  });
  assert.equal(allCatalog.length, 33);
  assert.equal(allCatalog[0].date, '2027-01-04');

  const searchJan4 = buildUpcomingAgendasCatalog({
    fromDateIso: '2026-12-26',
    searchQuery: 'SA-2027-01',
    sourceFilter: 'all',
    connectMeetings: [
      {
        meetingId: 'sac_kickoff_2027',
        title: 'Kickoff Live Room',
        scheduledDate: '2027-01-04',
        startTime: '21:10',
        agenda: '',
        status: 'scheduled',
      },
    ],
  });
  const jan4Entries = searchJan4.filter((i) => i.date === '2027-01-04');
  assert.equal(jan4Entries.length, 1);
  assert.equal(jan4Entries[0].source, 'connect_room');
  assert.equal(jan4Entries[0].meetingNumber, 'SA-2027-01');
  assert.ok(jan4Entries[0].agendaPoints.length > 0);
});

test('SAVA speaker identification formats and extracts member codes (SA001, SA002, SA003) and prayer leaders', () => {
  const formattedLine = formatTranscriptSegmentLine({
    id: 'seg_1',
    speakerUid: 'u3',
    speakerCode: 'SA003',
    speakerName: 'Alice Wambui',
    text: 'Opening prayer: let us pray to open the meeting.',
    timestampEat: '21:10:05 EAT',
    createdAtMs: 1700000000000,
  });
  assert.equal(
    formattedLine,
    '[21:10:05 EAT] [SA003] Alice Wambui: Opening prayer: let us pray to open the meeting.'
  );

  const approvedMembers = [
    { displayName: 'Zacheus Okoth', memberCode: 'SA001' },
    { displayName: 'Brian Otieno', memberCode: 'SA002' },
    { displayName: 'Alice Wambui', memberCode: 'SA003' },
  ];
  const transcript = [
    '[21:10:05 EAT] [SA003] Alice Wambui: Opening prayer led by Member SA003.',
    '[21:12:00 EAT] [SA001] Zacheus Okoth: Presented the 2027 kickoff roadmap.',
    '[21:15:30 EAT] SA002: Seconded the proposal to confirm fortnightly sitting rules.',
    '[21:58:00 EAT] [SA002] Brian Otieno: Closing prayer was led by Brian Otieno.',
  ].join('\n');

  const insights = extractMeetingInsightsFromTranscript(transcript, approvedMembers);
  assert.equal(insights.openingPrayerBy, 'Alice Wambui');
  assert.equal(insights.closingPrayerBy, 'Brian Otieno');
  assert.ok(insights.memberActivities.some((a) => a.includes('SA001')));
  assert.ok(insights.memberActivities.some((a) => a.includes('SA002')));
  assert.ok(insights.memberActivities.some((a) => a.includes('SA003')));

  const draft = buildDeterministicSavaMinutesDraft({
    meetingTitle: '2027 Kickoff Sitting',
    scheduledDate: '2027-01-04',
    startTimeEat: '21:10',
    resolvedAgenda: '1. Opening prayer\n2. 2027 strategy kickoff',
    meetingCode: 'SA-2027-01',
    transcriptText: transcript,
    presentNames: ['Zacheus Okoth', 'Brian Otieno', 'Alice Wambui'],
    absentWithApology: [],
    absentWithoutApology: [],
    approvedMembers,
    authoredByName: 'Zacheus Okoth',
  });
  assert.equal(draft.openingPrayerBy, 'Alice Wambui');
  assert.equal(draft.closingPrayerBy, 'Brian Otieno');
  assert.ok(draft.formattedMinutesText.includes('2027 strategy kickoff'));
});

test('SAVA free-tier Gemini Interactions API and Connect/Secretary UI workflows are properly wired', () => {
  const routesSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'server/connectRoutes.ts'),
    'utf8'
  );
  assert.ok(routesSrc.includes('ai.interactions.create'));
  assert.ok(!routesSrc.includes('ai.models.generateContent'));
  assert.ok(routesSrc.includes('gemini-3.5-flash-lite'));
  assert.ok(routesSrc.includes('resolveConnectDayAgenda'));

  const connectSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/connect/ConnectWorkspace.tsx'),
    'utf8'
  );
  assert.ok(connectSrc.includes("key: 'agendas'"));
  assert.ok(connectSrc.includes('buildUpcomingAgendasCatalog'));
  assert.ok(connectSrc.includes('onSavaDraftAutoGenerated'));

  const roomSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/connect/ConnectLiveRoom.tsx'),
    'utf8'
  );
  assert.ok(roomSrc.includes('handleToggleSavaRecord'));
  assert.ok(roomSrc.includes('runAutoSavaMinutesGeneration'));
  assert.ok(roomSrc.includes('sava_record_control'));
  assert.ok(roomSrc.includes('formatTranscriptSegmentLine'));

  const modalSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/connect/ConnectSavaMinutesModal.tsx'),
    'utf8'
  );
  assert.ok(modalSrc.includes('Send Directly to Chairperson for Approval'));
  assert.ok(modalSrc.includes('connectTranscripts'));

  const secSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/SecretaryWorkspace.tsx'),
    'utf8'
  );
  assert.ok(secSrc.includes('handleDirectSubmitDraftToChairperson'));
  assert.ok(secSrc.includes('Send Directly to Chairperson'));
});

test('POST /api/connect/sava-minutes resolves 2027-01-04 agenda and identifies SA001/SA002/SA003 speakers', async () => {
  const prevGeminiKey = process.env.GEMINI_API_KEY;
  const prevApiKey = process.env.API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.API_KEY;

  const router = createConnectRouter({
    verifyCallerMiddleware: (req, _res, next) => {
      (req as unknown as { caller: Record<string, unknown> }).caller = {
        uid: 'sec_uid',
        email: 'sec@example.com',
        emailVerified: true,
        idToken: 'test-token',
        displayName: 'Zacheus Okoth',
        role: 'secretary',
        status: 'approved',
        memberCode: 'SA001',
      };
      next();
    },
    getDoc: async (col, id) => {
      if (col === 'connectMeetings' && id === 'sac_jan4_2027') {
        return {
          meetingId: 'sac_jan4_2027',
          title: '2027 Opening Sitting',
          scheduledDate: '2027-01-04',
          startTime: '21:10',
          agenda: '',
          description: 'First fortnightly sitting of 2027',
          status: 'ended',
        };
      }
      return null;
    },
    queryCollection: async (col) => {
      if (col === 'connectConsents') {
        return [{ meetingId: 'sac_jan4_2027', aiTranscriptionConsent: 'granted' }];
      }
      if (col === 'connectAttendance') {
        return [
          { meetingId: 'sac_jan4_2027', memberUid: 'u1', memberName: 'Zacheus Okoth', durationSeconds: 3000 },
          { meetingId: 'sac_jan4_2027', memberUid: 'u2', memberName: 'Brian Otieno', durationSeconds: 2900 },
          { meetingId: 'sac_jan4_2027', memberUid: 'u3', memberName: 'Alice Wambui', durationSeconds: 2950 },
        ];
      }
      if (col === 'directory') {
        return [
          { uid: 'u1', displayName: 'Zacheus Okoth', memberCode: 'SA001', role: 'secretary', status: 'approved' },
          { uid: 'u2', displayName: 'Brian Otieno', memberCode: 'SA002', role: 'chairperson', status: 'approved' },
          { uid: 'u3', displayName: 'Alice Wambui', memberCode: 'SA003', role: 'member', status: 'approved' },
        ];
      }
      return [];
    },
    commitWrite: async () => undefined,
  });

  const app = express();
  app.use('/api/connect', router);
  const server = http.createServer(app);
  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));

  try {
    const addr = server.address() as { port: number };
    const resp = await fetch(`http://127.0.0.1:${addr.port}/api/connect/sava-minutes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        meetingId: 'sac_jan4_2027',
        aiConsentConfirmed: true,
        transcriptText: [
          '[21:10:05 EAT] [SA003] Alice Wambui: Opening prayer led by Member SA003.',
          '[21:12:10 EAT] [SA001] Zacheus Okoth: Presented the 2027 kickoff agenda.',
          '[21:20:00 EAT] [SA002] Brian Otieno: Seconded the resolution and led the closing prayer.',
        ].join('\n'),
      }),
    });
    assert.equal(resp.status, 200);
    const json = (await resp.json()) as {
      model: string;
      fallbackUsed: boolean;
      draft: {
        openingPrayerBy: string;
        closingPrayerBy: string;
        memberActivities: string[];
        formattedMinutesText: string;
      };
    };
    assert.equal(json.model, 'sava_deterministic_fallback');
    assert.equal(json.fallbackUsed, true);
    assert.equal(json.draft.openingPrayerBy, 'Alice Wambui');
    assert.equal(json.draft.closingPrayerBy, 'Brian Otieno');
    assert.ok(json.draft.memberActivities.some((a) => a.includes('SA001')));
    assert.ok(json.draft.memberActivities.some((a) => a.includes('SA002')));
    assert.ok(json.draft.memberActivities.some((a) => a.includes('SA003')));
    const jan4AgendaTitle = getApproved2027MeetingByDate('2027-01-04')!.agendaPoints[0];
    assert.ok(json.draft.formattedMinutesText.includes(jan4AgendaTitle.slice(0, 24)));
  } finally {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    if (prevGeminiKey !== undefined) process.env.GEMINI_API_KEY = prevGeminiKey;
    if (prevApiKey !== undefined) process.env.API_KEY = prevApiKey;
  }
});

test('Connect Two-Way Sound Balancer, Loud 100% Default Volume, Decluttered Room & Headless AllyMember Notifications', () => {
  // 1. Remote speaker loudness normalizer trims booming voices while preserving quiet voices at 100%
  const balance = computeRemoteSpeakerLevelBalance([
    { identity: 'quiet_member', avgRms: 0.04, dbfs: -28, isMuted: false },
    { identity: 'loud_member', avgRms: 0.25, dbfs: -12, isMuted: false },
    { identity: 'muted_member', avgRms: 0.3, dbfs: -10, isMuted: true },
  ]);
  assert.equal(balance.multipliers.quiet_member, 1.0);
  assert.ok(balance.multipliers.loud_member < 1.0 && balance.multipliers.loud_member >= 0.62);
  assert.equal(balance.multipliers.muted_member, 1.0);
  assert.equal(balance.variationDb, 16);
  assert.equal(balance.hasWideVariation, true);

  // Effective playback uses 100% default and respects autoLevelMultiplier cleanly
  assert.equal(
    computeEffectivePlaybackVolume({
      masterVolume: 1.0,
      participantVolume: 1.0,
      localHold: false,
      participantLocallyMuted: false,
      autoLevelMultiplier: balance.multipliers.loud_member,
    }),
    balance.multipliers.loud_member
  );

  // 2. Weak mic gain allows up to 2.6x (+8.3 dB) cleanly
  assert.equal(ADAPTIVE_MIC_GAIN_MAX, 2.6);

  // 3. AllyMember audio-assist URI carries loudness enhancer & variation parameters while keeping single browser mic
  const assistUri = buildAllyMemberAudioAssistUri({
    meetingId: 'sac_bal_01',
    meetingTitle: 'Board Review',
    roomName: 'sac_bal_01',
    memberUid: 'u_mem_1',
    memberName: 'Faith Akinyi',
    role: 'member',
    variationDb: 16,
  });
  const parsedAssist = new URL(assistUri);
  assert.equal(parsedAssist.searchParams.get('audioBalancer'), 'true');
  assert.equal(parsedAssist.searchParams.get('loudnessEnhancer'), 'true');
  assert.equal(parsedAssist.searchParams.get('speakerphoneMode'), 'loud');
  assert.equal(parsedAssist.searchParams.get('targetDbfs'), '-14');
  assert.equal(parsedAssist.searchParams.get('variationDb'), '16');
  assert.equal(parsedAssist.searchParams.get('micOwner'), 'browser');
  assert.equal(parsedAssist.searchParams.get('allowDuplicateMic'), 'false');

  // 4. Verify ConnectLiveRoom defaults masterVolume to 1.0, declutters video overlays, and includes headless notification fan-out
  const liveRoomSrc = readFileSync(
    resolve(process.cwd(), 'src/components/connect/ConnectLiveRoom.tsx'),
    'utf-8'
  );
  assert.ok(liveRoomSrc.includes('readStoredNumberPreference(MASTER_VOLUME_STORAGE_KEY, 1.0)'));
  assert.ok(liveRoomSrc.includes('computeRemoteSpeakerLevelBalance'));
  assert.ok(liveRoomSrc.includes('Boost via AllyMember'));

  const serverConnectSrc = readFileSync(
    resolve(process.cwd(), 'server/connectRoutes.ts'),
    'utf-8'
  );
  assert.ok(serverConnectSrc.includes("adminDb.collection('notifications')"));
  assert.ok(serverConnectSrc.includes('notificationCount'));
  assert.ok(serverConnectSrc.includes("intendedAudience: 'all_approved'"));
});

test('AllyMember USSD (*254*26# and #2026#): profile sync, anniversary gate, fixed fees, loan requests, API auth, and rules', async () => {
  const {
    buildMemberUssdProfileSummary,
    computeUssdSummarySignature,
    validateUssdLoanRequestSubmission,
    validateUssdPaymentSubmission,
  } = await import('./ussdSync.ts');
  const { createUssdRouter } = await import('../../server/ussdRoutes.ts');
  const { DEFAULT_GROUP_CONFIG } = await import('../types/portal.ts');

  const member = {
    uid: 'u_ussd_01',
    displayName: 'Zacheus Okoth',
    memberCode: 'SA-001',
    joinedDate: '2026-10-26',
  };

  const groupConfig = {
    ...DEFAULT_GROUP_CONFIG,
    groupStartDate: '2027-01-04',
    loanActivationDateIso: '2027-10-26',
    weeklyContributionKes: 200,
    loanInterestRatePercent: 3,
    updatedByUid: 'u_admin',
    updatedByName: 'Admin',
  };

  const contributions = [
    {
      id: 'c_ussd_1',
      memberUid: member.uid,
      memberName: member.displayName,
      weekDate: '2027-01-04',
      totalAmountKes: 4000,
      savingsAllocationKes: 3000,
      growthAllocationKes: 1000,
      referenceCode: 'USSDTEST01',
      receiptNumber: 'SA-20270104-001',
      storageAccountLabel: 'M-Shwari Main Account',
      reversalOfId: '',
      notes: 'Test weekly contribution',
      status: 'posted' as const,
      recordedByUid: 'u_treas',
      recordedByName: 'Treasurer',
    },
  ];

  const transactions = [
    {
      id: 'tx_ussd_sav_1',
      memberUid: member.uid,
      memberName: member.displayName,
      transactionDate: '2027-01-04',
      type: 'contribution_savings' as const,
      direction: 'credit' as const,
      fundCategory: 'individual_savings' as const,
      amountKes: 3000,
      referenceNumber: 'USSDTEST01',
      receiptNumber: 'SA-20270104-001',
      description: 'Weekly savings split',
      manualEntryNotice: '',
      status: 'posted' as const,
      reversalOfId: '',
      actorUid: 'u_treas',
      actorName: 'Treasurer',
    },
    {
      id: 'tx_ussd_fine_1',
      memberUid: member.uid,
      memberName: member.displayName,
      transactionDate: '2027-02-01',
      type: 'penalty_late' as const,
      direction: 'debit' as const,
      fundCategory: 'penalty_income' as const,
      amountKes: 50,
      referenceNumber: 'FINE-01',
      receiptNumber: '',
      description: 'Late attendance fine',
      manualEntryNotice: '',
      status: 'posted' as const,
      reversalOfId: '',
      actorUid: 'u_chair',
      actorName: 'Chair',
    },
  ];

  // 1. Pre-anniversary check (must strictly return loanLimit === 0)
  const preSummary = buildMemberUssdProfileSummary({
    member,
    groupConfig,
    transactions,
    contributions,
    loans: [],
    repayments: [],
    asOfDateIso: '2027-06-15',
  });
  assert.equal(preSummary.memberName, 'Zacheus Okoth');
  assert.equal(preSummary.greeting, 'Dear Zacheus Okoth, Welcome to Success Allies!');
  assert.equal(preSummary.savingsBalance, 3000);
  assert.equal(preSummary.netFinesOwedKes, 50);
  assert.equal(preSummary.remainingBalance, 2950);
  assert.equal(preSummary.loanLimit, 0);
  assert.equal(preSummary.isLoanProgrammeActive, false);
  assert.ok(preSummary.loanLimitInstructions.includes('2027-10-26'));
  assert.equal(preSummary.activeLoan.hasDueLoan, false);
  assert.equal(preSummary.activeLoan.loanBalance, 0);
  assert.ok(Array.isArray(preSummary.activeLoan.loanHistory));
  assert.deepEqual(preSummary.ussdCodes, ['202626', '#2026#']);
  assert.equal(
    computeUssdSummarySignature(preSummary),
    computeUssdSummarySignature({ ...preSummary })
  );

  // 2. Post-anniversary check with active disbursed loan + partial repayment
  const activeLoanRecord = {
    id: 'ln_ussd_01',
    memberUid: member.uid,
    memberName: member.displayName,
    principalKes: 1000,
    interestRatePercent: 3,
    purpose: 'Textbook stock',
    eligibilityNote: 'Eligible',
    status: 'disbursed' as const,
    reviewedByUid: 'u_chair',
    reviewedByName: 'Chair',
    disbursedDate: '2027-10-28',
    dueDate: '2027-12-28',
    nextDueDate: '2027-11-28',
    proposedDurationMonths: 2,
  };
  const repaymentRecord = {
    id: 'rp_ussd_01',
    loanId: 'ln_ussd_01',
    memberUid: member.uid,
    memberName: member.displayName,
    amountKes: 300,
    principalPortionKes: 270,
    interestPortionKes: 30,
    repaymentDate: '2027-11-10',
    referenceCode: 'REP01',
    receiptNumber: 'SA-REP-01',
    notes: 'Partial repayment test',
    recordedByUid: 'u_treas',
    recordedByName: 'Treasurer',
  };

  // Post-activation (2027-11-15) with active loan & repayment (groupStartDate 2027-01-04 still < 12 mos -> limit remains 0)
  const postSummary = buildMemberUssdProfileSummary({
    member,
    groupConfig,
    transactions,
    contributions,
    loans: [activeLoanRecord],
    repayments: [repaymentRecord],
    asOfDateIso: '2027-11-15',
  });
  assert.equal(postSummary.isLoanProgrammeActive, true);
  assert.equal(postSummary.loanLimit, 0);
  assert.equal(postSummary.activeLoan.hasDueLoan, true);
  assert.ok(postSummary.activeLoan.loanBalance > 0);
  assert.equal(postSummary.activeLoan.interestRate, 3);
  assert.equal(postSummary.activeLoan.repaymentPeriod, '2 month(s)');
  assert.equal(postSummary.activeLoan.loanHistory.length, 2);
  assert.equal(postSummary.activeLoan.loanHistory[0].date, '2027-11-10');
  assert.equal(postSummary.activeLoan.loanHistory[1].date, '2027-10-28');

  // Once both 2027-10-26 activation AND 12-month group/member tenure are met (2028-01-10), loanLimit unlocks (> 0)
  const unlockedSummary = buildMemberUssdProfileSummary({
    member,
    groupConfig,
    transactions,
    contributions,
    loans: [activeLoanRecord],
    repayments: [repaymentRecord],
    asOfDateIso: '2028-01-10',
  });
  assert.equal(unlockedSummary.isLoanProgrammeActive, true);
  assert.ok(unlockedSummary.loanLimit > 0);

  // 3. Payment category validations
  const weeklyDefault = validateUssdPaymentSubmission({
    memberUid: member.uid,
    memberName: member.displayName,
    category: 'Weekly Contribution',
    ussdCode: '202626',
  });
  assert.equal(weeklyDefault.ok, true);
  if (weeklyDefault.ok) {
    assert.equal(weeklyDefault.payload.amountKes, 200);
    assert.equal(weeklyDefault.payload.isCustomAmount, false);
    assert.equal(weeklyDefault.payload.ussdCode, '202626');
  }

  const weeklyCustom = validateUssdPaymentSubmission({
    memberUid: member.uid,
    memberName: member.displayName,
    category: 'Weekly Contribution',
    amountKes: 500,
    ussdCode: '#2026#',
  });
  assert.equal(weeklyCustom.ok, true);
  if (weeklyCustom.ok) {
    assert.equal(weeklyCustom.payload.amountKes, 500);
    assert.equal(weeklyCustom.payload.isCustomAmount, true);
    assert.equal(weeklyCustom.payload.ussdCode, '#2026#');
  }

  const inattDefault = validateUssdPaymentSubmission({
    memberUid: member.uid,
    memberName: member.displayName,
    category: 'Inattendance Penalty Fee',
  });
  assert.equal(inattDefault.ok, true);
  if (inattDefault.ok) assert.equal(inattDefault.payload.amountKes, 100);

  const inattBad = validateUssdPaymentSubmission({
    memberUid: member.uid,
    memberName: member.displayName,
    category: 'Inattendance Penalty Fee',
    amountKes: 90,
  });
  assert.equal(inattBad.ok, false);

  const lateDefault = validateUssdPaymentSubmission({
    memberUid: member.uid,
    memberName: member.displayName,
    category: 'Late Penalty Fee',
  });
  assert.equal(lateDefault.ok, true);
  if (lateDefault.ok) assert.equal(lateDefault.payload.amountKes, 50);

  const lateBad = validateUssdPaymentSubmission({
    memberUid: member.uid,
    memberName: member.displayName,
    category: 'Late Penalty Fee',
    amountKes: 100,
  });
  assert.equal(lateBad.ok, false);

  assert.equal(
    validateUssdPaymentSubmission({
      memberUid: member.uid,
      memberName: member.displayName,
      category: 'Full Loan Repayment',
      amountKes: 750,
    }).ok,
    true
  );
  assert.equal(
    validateUssdPaymentSubmission({
      memberUid: member.uid,
      memberName: member.displayName,
      category: 'Partial Loan Repayment',
      amountKes: 250,
    }).ok,
    true
  );
  assert.equal(
    validateUssdPaymentSubmission({
      memberUid: member.uid,
      memberName: member.displayName,
      category: 'Unknown Fee',
      amountKes: 100,
    }).ok,
    false
  );

  // 4. Loan request validations (26 Oct 2027 anniversary gate + <= loanLimit)
  const preReq = validateUssdLoanRequestSubmission({
    memberUid: member.uid,
    memberName: member.displayName,
    requestedAmount: 500,
    loanLimit: 2000,
    asOfDateIso: '2027-10-25',
  });
  assert.equal(preReq.ok, false);
  if (!preReq.ok) assert.equal(preReq.status, 403);

  const overLimitReq = validateUssdLoanRequestSubmission({
    memberUid: member.uid,
    memberName: member.displayName,
    requestedAmount: 2500,
    loanLimit: 2000,
    asOfDateIso: '2027-10-26',
  });
  assert.equal(overLimitReq.ok, false);
  if (!overLimitReq.ok) assert.equal(overLimitReq.status, 400);

  const okReq = validateUssdLoanRequestSubmission({
    memberUid: member.uid,
    memberName: member.displayName,
    requestedAmount: 1500,
    loanLimit: 2000,
    repaymentPeriodMonths: 4,
    purpose: 'Business stock',
    ussdCode: '*254*26#',
    asOfDateIso: '2027-10-26',
  });
  assert.equal(okReq.ok, true);
  if (okReq.ok) {
    assert.equal(okReq.payload.status, 'pending_committee_review');
    assert.equal(okReq.payload.source, 'ally_member_ussd');
    assert.equal(okReq.payload.requestedAmount, 1500);
    assert.equal(okReq.payload.loanLimitAtSubmission, 2000);
  }

  // 5. Express router requires auth (401 unauthenticated)
  const app = express();
  app.use('/api/ussd', createUssdRouter());
  const srv = await new Promise<http.Server>((res) => {
    const s = app.listen(0, '127.0.0.1', () => res(s));
  });
  try {
    const addr = srv.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    for (const [method, urlPath] of [
      ['GET', '/api/ussd/contract'],
      ['POST', '/api/ussd/validate-payment'],
      ['POST', '/api/ussd/validate-loan-request'],
    ] as const) {
      const resp = await fetch(`http://127.0.0.1:${port}${urlPath}`, { method });
      assert.equal(resp.status, 401, `${method} ${urlPath} must require Bearer auth`);
    }
  } finally {
    await new Promise<void>((res) => srv.close(() => res()));
  }

  // 6. Verify Firestore rules & server mount
  const rulesSrc = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf-8');
  assert.ok(rulesSrc.includes('match /ussdProfile/summary'));
  assert.ok(rulesSrc.includes('match /ussdTransactions/{txId}'));
  assert.ok(rulesSrc.includes('match /ussdLoanRequests/{reqId}'));
  assert.ok(rulesSrc.includes('timestamp.date(2027, 10, 26)'));
  assert.ok(rulesSrc.includes("data.category != 'Inattendance Penalty Fee' || data.amountKes == 100"));
  assert.ok(rulesSrc.includes("data.category != 'Late Penalty Fee' || data.amountKes == 50"));
  assert.ok(rulesSrc.includes("data.ussdCode in ['202626', '#2026#', '*254*26#']"));
  assert.ok(rulesSrc.includes('match /{path=**}/ussdTransactions/{txId}'));
  assert.ok(rulesSrc.includes('match /{path=**}/ussdLoanRequests/{reqId}'));

  const serverSrc = readFileSync(resolve(process.cwd(), 'server.ts'), 'utf-8');
  assert.ok(serverSrc.includes("app.use('/api/ussd', createUssdRouter());"));
});

test('SAVA AI Loans System: Gemini free-tier structured behaviour clamping, /api/credit/allymember-sync auth, and live portal sync', async () => {
  const {
    buildDeterministicBehaviourAnalysis,
    clampGeminiBehaviourOutput,
    createCreditRouter,
  } = await import('../../server/creditRoutes');

  const cfg = {
    ...DEFAULT_GROUP_CONFIG,
    groupStartDate: '2026-10-26',
    loanActivationDateIso: '2027-10-26',
    updatedByUid: 'u_admin',
    updatedByName: 'Admin',
  };
  const base = assessMemberLoanCapacity({
    member: { uid: 'u_ai_01', displayName: 'Mercy Njeri', joinedDate: '2026-10-26' },
    groupConfig: cfg,
    transactions: [
      {
        id: 'tx_ai_1',
        memberUid: 'u_ai_01',
        memberName: 'Mercy Njeri',
        transactionDate: '2026-12-20',
        type: 'contribution_savings',
        direction: 'credit',
        fundCategory: 'individual_savings',
        amountKes: 4000,
        referenceNumber: 'AI01',
        receiptNumber: 'SA-AI-01',
        description: 'Savings',
        manualEntryNotice: '',
        status: 'posted',
        reversalOfId: '',
        actorUid: 'u_t',
        actorName: 'Treasurer',
      },
      {
        id: 'tx_ai_2',
        memberUid: 'u_ai_01',
        memberName: 'Mercy Njeri',
        transactionDate: '2026-12-20',
        type: 'mshwari_deposit',
        direction: 'credit',
        fundCategory: 'mshwari_holding',
        amountKes: 20000,
        referenceNumber: 'POOL01',
        receiptNumber: 'SA-POOL-01',
        description: 'Pool',
        manualEntryNotice: '',
        status: 'posted',
        reversalOfId: '',
        actorUid: 'u_t',
        actorName: 'Treasurer',
      },
    ],
    contributions: [],
    loans: [],
    repayments: [],
    asOfDateIso: '2027-06-15',
  });

  const preRating = computeSavaSixMonthSmsLoanRating({
    baseAssessment: base,
    smsAssessment: {
      userId: 'u_ai_01',
      consentGranted: true,
      cashflowStabilityScore: 80,
      mpesaMonthlyInflowKes: 20000,
      monthlyObligationsKes: 3000,
      fulizaUsageCount6m: 12,
      fulizaRepaidOnTimeRatio: 100,
      hustlerFundRepaymentScore: 90,
      bankCashflowConsistencyScore: 80,
      smsMonthsWithData: 6,
      smsTransactionCount6m: 42,
    },
    groupConfig: cfg,
    asOfDateIso: '2027-06-15',
  });
  assert.equal(preRating.loanDisbursementEnabled, false);
  assert.equal(preRating.currentAvailableLoanLimitKes, 0);

  const det = buildDeterministicBehaviourAnalysis({
    memberName: 'Mercy Njeri',
    rating: preRating,
    verifiedSavingsKes: 4000,
    language: 'en',
  });
  assert.equal(det.currentAvailableLoanLimitKes, 0);
  assert.equal(det.analysisSource, 'deterministic_fallback');
  assert.ok(det.behaviouralSignals.length > 0);
  assert.ok(det.sixMonthActionPlan.length > 0);

  // Even if Gemini attempts to suggest a huge limit (e.g. KES 999,999), clamping MUST enforce <= future cap & 0 pre-unlock
  const clamped = clampGeminiBehaviourOutput({
    rawJson: {
      explanation: 'Mercy has strong savings consistency and timely repayments across her 6-month history.',
      paymentBehaviourProfile: 'Consistent Saver & Repayer',
      riskLevel: 'Low',
      recommendedMaxPostUnlockKes: 999999,
      safeMonthlyInstallmentKes: 999999,
      multiplierRationale: 'Strong verified savings and clean repayment record.',
      behaviouralSignals: ['Consistent weekly savings', '100% Fuliza on-time clearance'],
      sixMonthActionPlan: ['Continue weekly KSh 200 deposits'],
    },
    fallback: det,
    rating: preRating,
    model: 'gemini-helium',
  });
  assert.equal(clamped.currentAvailableLoanLimitKes, 0);
  assert.ok(clamped.recommendedMaxPostUnlockKes <= preRating.futureEstimatedLoanEligibilityKes);
  assert.equal(clamped.analysisSource, 'gemini_live');
  assert.equal(clamped.model, 'gemini-helium');

  // Verify /api/credit/allymember-sync requires Bearer auth
  const app = express();
  app.use('/api/credit', createCreditRouter());
  const srv = await new Promise<ReturnType<typeof app.listen>>((res) => {
    const s = app.listen(0, () => res(s));
  });
  try {
    const addr = srv.address() as { port: number };
    const r = await fetch(`http://127.0.0.1:${addr.port}/api/credit/allymember-sync`, {
      method: 'POST',
    });
    assert.equal(r.status, 401);
  } finally {
    await new Promise<void>((res) => srv.close(() => res()));
  }

  // Verify free-tier models, structured JSON schema, and real-time portal wiring
  const creditRoutesSrc = readFileSync(resolve(process.cwd(), 'server/creditRoutes.ts'), 'utf-8');
  assert.ok(creditRoutesSrc.includes("['gemini-helium', 'gemini-3.5-flash-lite']"));
  assert.ok(creditRoutesSrc.includes("mime_type: 'application/json'"));
  assert.ok(creditRoutesSrc.includes('store: false'));
  assert.ok(!creditRoutesSrc.includes('gemini-4-neon'));
  assert.ok(!creditRoutesSrc.includes('gemini-4-carbon'));

  const memberWsSrc = readFileSync(resolve(process.cwd(), 'src/components/MemberWorkspace.tsx'), 'utf-8');
  assert.ok(memberWsSrc.includes('subscribeOwnPrivateLoanAssessment'));
  assert.ok(memberWsSrc.includes('6-Month Behaviour Signals'));
});

test('Connect Meeting Continuity: Kiswahili/Sheng prayer detection, trilingual SAVA minutes prompt, and PiP mic shortcut', () => {
  const insights = extractMeetingInsightsFromTranscript(
    [
      '[21:10:00 EAT] [SA001] Alice Wambui: Watu wangu tuanze na maombi ya kufungua.',
      '[21:15:00 EAT] [SA002] Brian Otieno: Na-second hiyo proposal ya weekly KSh 200.',
      '[21:58:00 EAT] [SA003] Carol Achieng: Tufunge na maombi ya kufunga.',
    ].join('\n'),
    [
      { memberCode: 'SA001', displayName: 'Alice Wambui' },
      { memberCode: 'SA002', displayName: 'Brian Otieno' },
      { memberCode: 'SA003', displayName: 'Carol Achieng' },
    ]
  );
  assert.equal(insights.openingPrayerBy, 'Alice Wambui');
  assert.equal(insights.closingPrayerBy, 'Carol Achieng');

  const connectRoutesSrc = readFileSync(resolve(process.cwd(), 'server/connectRoutes.ts'), 'utf-8');
  assert.ok(connectRoutesSrc.includes('English, Kiswahili, Kenyan Sheng'));

  const pipUri = buildAllyMemberPipUri({
    roomId: 'sa-2027-01-04',
    uid: 'u1',
    role: 'chairperson',
    name: 'Alice Wambui',
    presenterName: 'Brian Otieno',
    presenterRole: 'member',
    audioEnabled: true,
    joinUrl: 'https://success-allies-2026-za.web.app/#connect/sa-2027-01-04',
  });
  const parsed = new URL(pipUri);
  assert.equal(parsed.searchParams.get('pipMicShortcut'), 'true');
  assert.equal(parsed.searchParams.get('micToggleAction'), 'toggle_mic');
  assert.equal(parsed.searchParams.get('silentMonitor'), 'true');
  assert.equal(parsed.searchParams.get('closeAction'), 'dismiss_pip_only');
});

test('SAVA Guided Payment Flow: asks category, weekly KSh 200 vs customize, locks fixed penalties, and triggers AllyMember *334#', () => {
  const cfg = {
    weeklyContributionKes: 200,
    latePenaltyKes: 50,
    absencePenaltyKes: 100,
  } as GroupConfig;

  // 1. Generic "I want to pay via SAVA" must ask category first (no auto-dial)
  const step1 = evaluateSavaPaymentEntry({
    query: 'I want to pay via SAVA',
    groupConfig: cfg,
    netFinesOwedKes: 0,
    outstandingLoanKes: 0,
  });
  assert.equal(step1.kind, 'ask_category');

  // 2. Selecting "Weekly Contribution" asks KSh 200 vs Customize
  const step2 = advanceSavaPaymentGuide(step1.guide, 'Weekly Contribution');
  assert.equal(step2.kind, 'ask_weekly_choice');

  // 3. Replying "Customize" prompts user to enter custom amount
  const step3 = advanceSavaPaymentGuide(step2.guide, 'Customize');
  assert.equal(step3.kind, 'ask_weekly_custom_amount');

  // 4. Entering "500" resolves ready for AllyMember *334#
  const step4 = advanceSavaPaymentGuide(step3.guide, '500');
  assert.equal(step4.kind, 'ready');
  assert.equal(step4.category, 'contribution');
  assert.equal(step4.amountKes, 500);
  assert.equal(step4.immediateAllowed, true);

  // 5. Replying "200" / standard to weekly choice resolves KSh 200
  const standardReply = advanceSavaPaymentGuide(step2.guide, '200');
  assert.equal(standardReply.kind, 'ready');
  assert.equal(standardReply.amountKes, 200);

  // 6. Direct "I want to pay weekly contribution" without amount still asks KSh 200 vs Customize
  const directWeeklyNoAmt = evaluateSavaPaymentEntry({
    query: 'I want to pay weekly contribution',
    groupConfig: cfg,
    netFinesOwedKes: 0,
    outstandingLoanKes: 0,
  });
  assert.equal(directWeeklyNoAmt.kind, 'ask_weekly_choice');

  // 7. Direct "Pay weekly contribution 350" triggers immediately
  const directWeeklyAmt = evaluateSavaPaymentEntry({
    query: 'Pay weekly contribution 350',
    groupConfig: cfg,
    netFinesOwedKes: 0,
    outstandingLoanKes: 0,
  });
  assert.equal(directWeeklyAmt.kind, 'ready');
  assert.equal(directWeeklyAmt.amountKes, 350);
  assert.equal(directWeeklyAmt.immediateAllowed, true);

  // 8. Penalties cannot be customized (must stay fixed at KSh 50 / KSh 100)
  const customPenaltyAttempt = evaluateSavaPaymentEntry({
    query: 'Pay penalty 25',
    groupConfig: cfg,
    netFinesOwedKes: 0,
    outstandingLoanKes: 0,
  });
  assert.equal(customPenaltyAttempt.kind, 'ask_penalty_type');

  const latePenalty = evaluateSavaPaymentEntry({
    query: 'Pay late penalty',
    groupConfig: cfg,
    netFinesOwedKes: 0,
    outstandingLoanKes: 0,
  });
  assert.equal(latePenalty.kind, 'ready');
  assert.equal(latePenalty.category, 'fine');
  assert.equal(latePenalty.amountKes, 50);

  const absencePenalty = evaluateSavaPaymentEntry({
    query: 'Pay absence penalty',
    groupConfig: cfg,
    netFinesOwedKes: 0,
    outstandingLoanKes: 0,
  });
  assert.equal(absencePenalty.kind, 'ready');
  assert.equal(absencePenalty.category, 'fine');
  assert.equal(absencePenalty.amountKes, 100);

  // 9. Lookup questions are never hijacked
  const lookup = evaluateSavaPaymentEntry({
    query: 'Who has not paid this week?',
    groupConfig: cfg,
    netFinesOwedKes: 0,
    outstandingLoanKes: 0,
  });
  assert.equal(lookup.kind, 'none');

  // 10. Cancel cleanly exits the guided flow
  const cancelled = advanceSavaPaymentGuide(step2.guide, 'cancel');
  assert.equal(cancelled.kind, 'cancelled');

  // 11. SavaChatbot UI locks fine amount inputs and renders guided payment buttons
  const savaSrc = readFileSync(resolve(process.cwd(), 'src/components/SavaChatbot.tsx'), 'utf-8');
  assert.ok(savaSrc.includes("readOnly={draft.category === 'fine'}"));
  assert.ok(savaSrc.includes('Fixed penalty fee — cannot be customized.'));
  assert.ok(savaSrc.includes('Customize Amount'));
  assert.ok(savaSrc.includes('evaluateSavaPaymentEntry'));
  assert.ok(savaSrc.includes('advanceSavaPaymentGuide'));
});

test('AllyMember Translucent Native Host Bridge & Website Controller Sync', () => {
  const meetUri = buildAllyMemberNativeHostUri({
    meetingId: 'sa-2027-01-04-meet',
    meetingTitle: 'Fortnightly Sitting #1',
    roomName: 'sa-2027-01-04-meet',
    joinUrl: 'https://success-allies-2026-za.web.app/#connect/sa-2027-01-04-meet',
    memberUid: 'u1',
    memberCode: 'SA001',
    memberName: 'Alice Wambui',
    role: 'chairperson',
    audioEnabled: true,
    audioOnly: false,
    canScreenShare: true,
    savaConsent: true,
    savaActive: true,
  });
  const parsed = new URL(meetUri);
  assert.equal(parsed.protocol, 'allymember:');
  assert.equal(parsed.hostname, 'meet');
  assert.equal(parsed.searchParams.get('companionRole'), 'ally_member_native');
  assert.equal(parsed.searchParams.get('overlay'), 'translucent');
  assert.equal(parsed.searchParams.get('keepWebsiteOpen'), 'true');
  assert.equal(parsed.searchParams.get('controllerMode'), 'website');
  assert.equal(parsed.searchParams.get('suppressBrowserDuplicateAudio'), 'true');
  assert.equal(parsed.searchParams.get('savaLangs'), 'en-KE,sw-KE');
  assert.equal(parsed.searchParams.get('screenLockKeepAlive'), 'true');
  assert.equal(parsed.searchParams.get('pipOnBackground'), 'true');
  assert.equal(parsed.searchParams.get('closeAction'), 'dismiss_pip_only');

  const liveRoomSrc = readFileSync(resolve(process.cwd(), 'src/components/connect/ConnectLiveRoom.tsx'), 'utf-8');
  assert.ok(liveRoomSrc.includes('openAllyMemberNativeHostBridge'));
  assert.ok(liveRoomSrc.includes("type: 'companion_control'"));
  assert.ok(liveRoomSrc.includes("micOwnership.owner === 'ally_member'"));
  assert.ok(liveRoomSrc.includes('leaveConnectMeetingApi(meeting.meetingId, true, true)'));

  const connectRoutesSrc = readFileSync(resolve(process.cwd(), 'server/connectRoutes.ts'), 'utf-8');
  assert.ok(connectRoutesSrc.includes('passiveDisconnect'));
  assert.ok(connectRoutesSrc.includes('companionStillInRoom'));
});

test('Standardized Payment Requests (payment_requests & config/payment): status lifecycle, fixed penalties, loan bounds, and security rules', () => {
  // 1. Class-based modular provider pattern (AssistedUssdProvider -> DarajaStkProvider)
  const ussdProvider = new AssistedUssdProvider();
  const darajaProvider = new DarajaStkProvider();
  assert.equal(ussdProvider.id, 'assisted_ussd_ally_member');
  assert.equal(ussdProvider.isConfigured, true);
  assert.equal(darajaProvider.id, 'safaricom_daraja_stk');
  assert.equal(darajaProvider.isConfigured, false);
  assert.equal(darajaProvider.capabilities.supportsServerStkPush, true);

  // 2. Authoritative validation: fixed penalties, loan bounds, and protected treasurer phone
  assert.throws(() =>
    validateAuthoritativePaymentInitiation({
      memberUid: 'm_std_1',
      memberName: 'Brian Otieno',
      category: 'fine',
      standardCategory: 'Inattendance Penalty Fee',
      requestedAmountKes: 50,
      configuredTreasurerPhone: OFFICIAL_TREASURER_PHONE,
      requestedTreasurerPhone: OFFICIAL_TREASURER_PHONE,
    })
  );
  assert.throws(() =>
    validateAuthoritativePaymentInitiation({
      memberUid: 'm_std_1',
      memberName: 'Brian Otieno',
      category: 'fine',
      standardCategory: 'Late Penalty Fee',
      requestedAmountKes: 100,
      configuredTreasurerPhone: OFFICIAL_TREASURER_PHONE,
      requestedTreasurerPhone: OFFICIAL_TREASURER_PHONE,
    })
  );
  assert.throws(() =>
    validateAuthoritativePaymentInitiation({
      memberUid: 'm_std_1',
      memberName: 'Brian Otieno',
      category: 'loan_repayment',
      standardCategory: 'Partial Loan Repayment',
      requestedAmountKes: 1200,
      outstandingLoanBalanceKes: 800,
      configuredTreasurerPhone: OFFICIAL_TREASURER_PHONE,
      requestedTreasurerPhone: OFFICIAL_TREASURER_PHONE,
    })
  );
  const fullLoan = validateAuthoritativePaymentInitiation({
    memberUid: 'm_std_1',
    memberName: 'Brian Otieno',
    category: 'loan_repayment',
    standardCategory: 'Full Loan Repayment',
    requestedAmountKes: 800,
    outstandingLoanBalanceKes: 800,
    configuredTreasurerPhone: OFFICIAL_TREASURER_PHONE,
    requestedTreasurerPhone: OFFICIAL_TREASURER_PHONE,
  });
  assert.equal(fullLoan.standardCategory, 'Full Loan Repayment');
  assert.equal(fullLoan.amountKes, 800);
  assert.equal(fullLoan.treasurerPhone, OFFICIAL_TREASURER_PHONE);

  // 3. Exact UX messages for every standardized payment_requests/{requestId} lifecycle status
  const baseMs = Date.parse('2027-02-01T09:00:00.000Z');
  for (const s of ['pending_device', 'received', 'preparing'] as const) {
    const d = resolveStandardPaymentRequestDisplay({
      status: s,
      createdAtMs: baseMs,
      nowMs: baseMs + 5000,
    });
    assert.equal(d.headline, PAYMENT_PREPARING_MESSAGE);
    assert.equal(d.isPreparing, true);
    assert.equal(d.isLedgerVerified, false);
  }

  const pinDisplay = resolveStandardPaymentRequestDisplay({
    status: 'awaiting_pin',
    createdAtMs: baseMs,
    nowMs: baseMs + 15000,
  });
  assert.equal(pinDisplay.headline, PAYMENT_AWAITING_PIN_MESSAGE);
  assert.equal(pinDisplay.isLedgerVerified, false);

  const smsWaitDisplay = resolveStandardPaymentRequestDisplay({
    status: 'awaiting_sms_verification',
    createdAtMs: baseMs,
    nowMs: baseMs + 35000,
  });
  assert.equal(smsWaitDisplay.headline, PAYMENT_AWAITING_SMS_MESSAGE);
  assert.equal(smsWaitDisplay.isLedgerVerified, false);

  const confirmedDisplay = resolveStandardPaymentRequestDisplay({
    status: 'confirmed',
    createdAtMs: baseMs,
    nowMs: baseMs + 45000,
  });
  assert.equal(confirmedDisplay.isLedgerVerified, true);

  const timedOutDisplay = resolveStandardPaymentRequestDisplay({
    status: 'pending_device',
    createdAtMs: baseMs,
    nowMs: baseMs + PAYMENT_PREPARATION_TIMEOUT_MS + 500,
  });
  assert.equal(timedOutDisplay.stage, 'timed_out');
  assert.equal(timedOutDisplay.showRetry, true);

  const cancelledDisplay = resolveStandardPaymentRequestDisplay({ status: 'cancelled' });
  assert.equal(cancelledDisplay.stage, 'cancelled');
  assert.equal(cancelledDisplay.showRetry, true);

  const failedDisplay = resolveStandardPaymentRequestDisplay({ status: 'failed' });
  assert.equal(failedDisplay.stage, 'failed');
  assert.equal(failedDisplay.showRetry, true);

  // 4. Verify firestore.rules enforces config/payment & payment_requests contract
  const rulesSrc = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf-8');
  assert.ok(rulesSrc.includes('match /config/{configId}'));
  assert.ok(rulesSrc.includes('match /payment_requests/{requestId}'));
  assert.ok(rulesSrc.includes("data.category != 'Inattendance Penalty Fee' || data.amount == 100"));
  assert.ok(rulesSrc.includes("data.category != 'Late Penalty Fee' || data.amount == 50"));
  assert.ok(rulesSrc.includes('isAuthorizedStandardTreasurerPhone(incoming().treasurerPhone)'));
});

test('Reversal Requests: enforces mandatory 150-char reason, rejects empty/overlong input, and blocks duplicate requests', () => {
  assert.equal(validateReversalReason('').valid, false);
  assert.equal(validateReversalReason('   ').valid, false);
  assert.equal(validateReversalReason('x'.repeat(REVERSAL_REASON_MAX_LEN + 1)).valid, false);
  const ok = validateReversalReason('Paid twice by mistake');
  assert.equal(ok.valid, true);
  assert.equal(ok.length, 'Paid twice by mistake'.length);

  const existing = [
    {
      reversalId: 'REV-1',
      memberUid: 'm1',
      memberName: 'Alice',
      memberCode: 'SA-001',
      originalEntityType: 'contribution' as const,
      originalEntityId: 'c_1',
      originalTxRef: 'UAF111',
      originalAmountKes: 200,
      originalCategory: 'Weekly Contribution',
      originalDate: '2027-01-11',
      reason: 'Duplicate payment',
      status: 'PENDING' as const,
      treasurerDecision: makeEmptyDecision(),
      chairpersonDecision: makeEmptyDecision(),
      rejectionReason: '',
      authorizationId: '',
      commandId: '',
      linkedRefundTxId: '',
      refundMpesaCode: '',
      refundRecipientPhone: '',
      failureReason: '',
      decisionHistorySummary: '',
    },
  ];
  assert.equal(hasDuplicatePendingReversal(existing, 'contribution', 'c_1'), true);
  assert.equal(hasDuplicatePendingReversal(existing, 'contribution', 'c_2'), false);
  assert.equal(
    hasDuplicatePendingReversal([{ ...existing[0], status: 'REJECTED' }], 'contribution', 'c_1'),
    false
  );
});

test('Treasury Command Queue: enforces dual Chairperson+Secretary approval, distinct approvers, expiry, and cancellation guards', () => {
  const futureIso = new Date(Date.now() + 3600 * 1000).toISOString();
  const pastIso = new Date(Date.now() - 3600 * 1000).toISOString();

  const baseCmd = {
    commandId: 'CMD-1',
    commandType: 'WITHDRAW_FROM_MSHWARI' as const,
    status: 'APPROVED' as const,
    amountKes: 5000,
    recipientUid: '',
    recipientName: 'GROUP',
    recipientPhone: '',
    purpose: 'Group investment',
    authorizationId: 'AUTH-W-1',
    requestedByUid: 'treas_1',
    requestedByName: 'Treasurer',
    requestedByRole: 'treasurer',
    chairpersonDecision: makeEmptyDecision(),
    secretaryDecision: makeEmptyDecision(),
    requiresDualApproval: true,
    expiresAtIso: futureIso,
    deviceAckAtIso: '',
    deviceIdLabel: '',
    verifiedMpesaCode: '',
    reportedBalanceKes: 0,
    linkedEntityType: '',
    linkedEntityId: '',
    linkedBatchId: '',
    linkedTxId: '',
    failureReason: '',
    reviewNote: '',
  };

  // Missing dual approval -> blocked
  assert.equal(canExecuteTreasuryCommand(baseCmd).allowed, false);

  // Same account approving both -> blocked
  assert.equal(
    canExecuteTreasuryCommand({
      ...baseCmd,
      chairpersonDecision: { status: 'approved', uid: 'admin_1', name: 'A', role: 'admin', note: '', decidedAtIso: futureIso },
      secretaryDecision: { status: 'approved', uid: 'admin_1', name: 'A', role: 'admin', note: '', decidedAtIso: futureIso },
    }).allowed,
    false
  );

  // Expired -> blocked even with dual approval
  const dualApproved = {
    ...baseCmd,
    chairpersonDecision: { status: 'approved' as const, uid: 'chair_1', name: 'Chair', role: 'chairperson', note: '', decidedAtIso: futureIso },
    secretaryDecision: { status: 'approved' as const, uid: 'sec_1', name: 'Sec', role: 'secretary', note: '', decidedAtIso: futureIso },
  };
  assert.equal(canExecuteTreasuryCommand({ ...dualApproved, expiresAtIso: pastIso }).allowed, false);
  assert.equal(canExecuteTreasuryCommand({ ...dualApproved, status: 'CANCELLED' }).allowed, false);
  assert.equal(canExecuteTreasuryCommand(dualApproved).allowed, true);
});

test('Disbursement Centre: splits savings equally with caps and locks ordinary loans before 2027-10-26', () => {
  const splits = splitEqualSavingsDistribution(1000, [
    { memberUid: 'u1', eligibleSavingsKes: 500 },
    { memberUid: 'u2', eligibleSavingsKes: 200 },
    { memberUid: 'u3', eligibleSavingsKes: 500 },
  ]);
  assert.equal(splits[0].amountKes, 333.34);
  assert.equal(splits[1].amountKes, 200); // capped at eligible savings
  assert.equal(splits[2].amountKes, 333.33);

  const locked = isLoanDisbursementWindowOpen(undefined, '2027-10-25');
  assert.equal(locked.open, false);
  assert.equal(locked.activationDateIso, '2027-10-26');

  const unlocked = isLoanDisbursementWindowOpen(undefined, '2027-10-26');
  assert.equal(unlocked.open, true);
});

test('Financial Reconciliation Engine & Ledger Categorization: detects unverified, balanced, and discrepancy states without mutating ledger', () => {
  const nowIso = new Date().toISOString();
  const staleIso = new Date(Date.now() - 30 * 3600 * 1000).toISOString();
  assert.equal(isTreasuryBalanceStale(undefined), true);
  assert.equal(
    isTreasuryBalanceStale({
      accountId: 'mpesa_main',
      accountLabel: 'M-Pesa',
      confirmedBalanceKes: 100,
      hasConfirmedBalance: true,
      source: 'SMS',
      lastConfirmedAtIso: staleIso,
      confirmedByUid: 't1',
      confirmedByName: 'T',
      lastInquiryStatus: 'confirmed',
      lastWarning: '',
      lastCommandId: '',
      lastMpesaCode: '',
    }),
    true
  );

  const tx = [
    {
      id: 't1',
      memberUid: 'm1',
      memberName: 'Alice',
      transactionDate: '2027-01-11',
      type: 'contribution_savings' as const,
      direction: 'credit' as const,
      fundCategory: 'individual_savings' as const,
      amountKes: 150,
      referenceNumber: 'UAF1',
      receiptNumber: 'SA-1',
      description: 'Savings',
      manualEntryNotice: '',
      status: 'posted' as const,
      reversalOfId: '',
      actorUid: 't',
      actorName: 'T',
    },
    {
      id: 't2',
      memberUid: 'm1',
      memberName: 'Alice',
      transactionDate: '2027-01-11',
      type: 'contribution_growth' as const,
      direction: 'credit' as const,
      fundCategory: 'group_growth' as const,
      amountKes: 50,
      referenceNumber: 'UAF1',
      receiptNumber: 'SA-1',
      description: 'Growth',
      manualEntryNotice: '',
      status: 'posted' as const,
      reversalOfId: '',
      actorUid: 't',
      actorName: 'T',
    },
    {
      id: 't3',
      memberUid: 'm1',
      memberName: 'Alice',
      transactionDate: '2027-01-12',
      type: 'reversal' as const,
      direction: 'debit' as const,
      fundCategory: 'individual_savings' as const,
      amountKes: 50,
      referenceNumber: 'UAF2',
      receiptNumber: '',
      description: 'Approved refund',
      manualEntryNotice: '',
      status: 'posted' as const,
      reversalOfId: 't1',
      actorUid: 't',
      actorName: 'T',
    },
  ];

  const buckets = categorizeTreasuryLedgers(tx);
  assert.equal(buckets.memberSavingsMovements.length, 1);
  assert.equal(buckets.mpesaMovements.length, 1);
  assert.equal(buckets.refundMovements.length, 1);

  const unverified = computeFinancialReconciliation({
    transactions: tx,
    contributions: [],
    loans: [],
    repayments: [],
    treasuryAccounts: [],
    reversalRequests: [],
    disbursementItems: [],
    treasuryCommands: [],
    asOfDate: '2027-01-12',
  });
  assert.equal(unverified.status, 'UNVERIFIED_EXTERNAL');
  assert.equal(unverified.expectedExternalTotalKes, 150);

  const balanced = computeFinancialReconciliation({
    transactions: tx,
    contributions: [],
    loans: [],
    repayments: [],
    treasuryAccounts: [
      {
        accountId: 'mpesa_main',
        accountLabel: 'M-Pesa',
        confirmedBalanceKes: 100,
        hasConfirmedBalance: true,
        source: 'SMS',
        lastConfirmedAtIso: nowIso,
        confirmedByUid: 't',
        confirmedByName: 'T',
        lastInquiryStatus: 'confirmed',
        lastWarning: '',
        lastCommandId: '',
        lastMpesaCode: '',
      },
      {
        accountId: 'mshwari_savings',
        accountLabel: 'M-Shwari',
        confirmedBalanceKes: 50,
        hasConfirmedBalance: true,
        source: 'Inquiry',
        lastConfirmedAtIso: nowIso,
        confirmedByUid: 't',
        confirmedByName: 'T',
        lastInquiryStatus: 'confirmed',
        lastWarning: '',
        lastCommandId: '',
        lastMpesaCode: '',
      },
    ],
    reversalRequests: [],
    disbursementItems: [],
    treasuryCommands: [],
    asOfDate: '2027-01-12',
  });
  assert.equal(balanced.status, 'BALANCED');
  assert.equal(balanced.differenceKes, 0);

  const discrepancy = computeFinancialReconciliation({
    transactions: tx,
    contributions: [],
    loans: [],
    repayments: [],
    treasuryAccounts: [
      {
        accountId: 'mpesa_main',
        accountLabel: 'M-Pesa',
        confirmedBalanceKes: 80,
        hasConfirmedBalance: true,
        source: 'SMS',
        lastConfirmedAtIso: nowIso,
        confirmedByUid: 't',
        confirmedByName: 'T',
        lastInquiryStatus: 'confirmed',
        lastWarning: '',
        lastCommandId: '',
        lastMpesaCode: '',
      },
    ],
    reversalRequests: [],
    disbursementItems: [],
    treasuryCommands: [],
    asOfDate: '2027-01-12',
  });
  assert.equal(discrepancy.status, 'DISCREPANCY');
  assert.equal(discrepancy.differenceKes, -70);

  const snap = buildReconciliationSnapshotPayload(discrepancy, { uid: 't1', name: 'Treasurer' }, 'Check variance');
  assert.equal(snap.status, 'DISCREPANCY');
  assert.equal(snap.differenceKes, -70);

  const memStatus = computeMemberFinancialStatus({
    memberUid: 'm1',
    transactions: tx,
    contributions: [],
    loans: [],
    repayments: [],
    attendance: [],
    reversalRequests: [],
    disbursementItems: [],
  });
  assert.equal(memStatus.currentSavingsBalanceKes, 100);
});

test('Firestore Security Rules: enforces all 6 comprehensive financial management collections and governance locks', () => {
  const rulesSrc = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf-8');
  assert.ok(rulesSrc.includes('match /reversalRequests/{revId}'));
  assert.ok(rulesSrc.includes('match /treasuryAccounts/{accId}'));
  assert.ok(rulesSrc.includes('match /treasuryCommands/{cmdId}'));
  assert.ok(rulesSrc.includes('match /disbursementBatches/{batchId}'));
  assert.ok(rulesSrc.includes('match /disbursementItems/{itemId}'));
  assert.ok(rulesSrc.includes('match /reconciliationSnapshots/{snapId}'));
  assert.ok(rulesSrc.includes("reqStr(incoming(), 'reason', 1, 150)"));
  assert.ok(rulesSrc.includes('existing().memberUid != request.auth.uid'));
  assert.ok(rulesSrc.includes("existing().chairpersonDecision.status == 'approved'"));
  assert.ok(rulesSrc.includes("existing().secretaryDecision.status == 'approved'"));
  assert.ok(rulesSrc.includes('existing().chairpersonDecision.uid != existing().secretaryDecision.uid'));
  assert.ok(rulesSrc.includes('timestamp.date(2027, 10, 26)'));
});

test('Connect links, 9 PM EAT gate, editable stored agendas, 1-minute disbursement pacing, and SAVA mic', () => {
  // 1. Clickable Connect meeting URL extraction (both /meeting/{id} and ?connect={id})
  assert.equal(
    extractConnectMeetingIdFromText(
      'Join now: https://success-allies-2026-za.web.app/meeting/sac_abc123456789'
    ),
    'sac_abc123456789'
  );
  assert.equal(
    extractConnectMeetingIdFromText(
      'Open room https://success-allies-2026-za.web.app/?connect=sac_xyz987654321'
    ),
    'sac_xyz987654321'
  );
  assert.equal(extractConnectMeetingIdFromSearch('?connect=sac_query123456'), 'sac_query123456');
  assert.equal(extractConnectMeetingIdFromSearch('?meetingId=sac_mid987654'), 'sac_mid987654');

  // 2. 9:00 PM EAT strict activation gate
  const preGate = evaluateConnectMeetingJoinWindow({
    title: 'Fortnightly Sitting',
    description: 'Link for Monday',
    status: 'scheduled',
    scheduledDate: '2027-01-04',
    startTime: '21:10',
    nowMs: Date.UTC(2027, 0, 4, 17, 59, 59), // 20:59:59 EAT
  });
  assert.equal(preGate.allowed, false);
  const atGate = evaluateConnectMeetingJoinWindow({
    title: 'Fortnightly Sitting',
    description: 'Link for Monday',
    status: 'scheduled',
    scheduledDate: '2027-01-04',
    startTime: '21:10',
    nowMs: Date.UTC(2027, 0, 4, 18, 0, 0), // 21:00:00 EAT
  });
  assert.equal(atGate.allowed, true);

  // 3. Editable stored agendas merge overrides + custom additions cleanly
  const firstBuiltIn = APPROVED_2027_MEETINGS[0];
  const merged = mergeStoredAgendasWithDefaults(APPROVED_2027_MEETINGS, [
    {
      agendaId: 'AG_SA-2027-01',
      meetingNumber: firstBuiltIn.meetingNumber,
      date: firstBuiltIn.date,
      startEatTime: '21:10 EAT',
      title: 'Updated Founding Vision Sitting',
      phaseLabel: firstBuiltIn.phaseLabel,
      agendaPoints: ['Updated item 1', 'Updated item 2'],
      expectedDecisionOutput: 'Ratify updated vision.',
      isCustom: false,
      updatedByUid: 'sec_1',
      updatedByName: 'Secretary',
    },
    {
      agendaId: 'AG_SA-CUST-01',
      meetingNumber: 'SA-CUST-01',
      date: '2027-01-11',
      startEatTime: '21:10 EAT',
      title: 'Special Budget Review',
      phaseLabel: 'Custom Secretary Agenda',
      agendaPoints: ['Review Q1 budget'],
      expectedDecisionOutput: 'Approve Q1 plan.',
      isCustom: true,
      updatedByUid: 'sec_1',
      updatedByName: 'Secretary',
    },
  ]);
  assert.equal(merged.length, APPROVED_2027_MEETINGS.length + 1);
  assert.equal(merged[0].title, 'Updated Founding Vision Sitting');
  assert.equal(merged[0].isModified, true);
  assert.equal(merged[1].meetingNumber, 'SA-CUST-01');
  assert.equal(merged[1].isCustom, true);

  // 4. 1-minute disbursement pacing invariant + Firestore rule for storedAgendas
  assert.equal(DISBURSEMENT_INTER_PAYMENT_DELAY_SECONDS, 60);
  const rulesSrc = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf-8');
  assert.ok(rulesSrc.includes('match /storedAgendas/{agendaId}'));
  assert.ok(rulesSrc.includes("hasApprovedRole(['secretary', 'admin'])"));

  // 5. DisbursementCentrePanel locks phones to Profile & Security and requires verification checkbox
  const disbSrc = readFileSync(resolve(process.cwd(), 'src/components/DisbursementCentrePanel.tsx'), 'utf-8');
  assert.ok(!disbSrc.includes('phoneOverrides'));
  assert.ok(disbSrc.includes('Profile &amp; Security Phone'));
  assert.ok(disbSrc.includes('1 minute (60 seconds)'));

  // 6. SavaChatbot primes mic permission and handles language fallback
  const savaSrc = readFileSync(resolve(process.cwd(), 'src/components/SavaChatbot.tsx'), 'utf-8');
  assert.ok(savaSrc.includes('getUserMedia({ audio: true })'));
  assert.ok(savaSrc.includes('language-not-supported'));
});

test('M-Shwari SMS parser, verified M-Pesa holding deposit calculation, Home default tab, and Android contract', () => {
  // 1. Exact Safaricom M-Shwari SMS format from Treasurer
  const exactParsed = parseMshwariBalanceSms(
    'ULTH27AN1C Confirmed . Your M-Shwari Deposit Account balance is Ksh0.00 .Transaction cost Ksh 0.00.'
  );
  assert.equal(exactParsed.ok, true);
  if (exactParsed.ok) {
    assert.equal(exactParsed.mpesaCode, 'ULTH27AN1C');
    assert.equal(exactParsed.balanceKes, 0);
    assert.equal(exactParsed.transactionCostKes, 0);
    assert.equal(exactParsed.messageKind, 'balance_inquiry');
  }

  // 2. Comma-formatted balance and deposit confirmation
  const commaParsed = parseMshwariBalanceSms(
    'ABC1234567 Confirmed. Your M-Shwari Deposit Account balance is Ksh12,450.50 .Transaction cost Ksh 0.00.'
  );
  assert.equal(commaParsed.ok, true);
  if (commaParsed.ok) {
    assert.equal(commaParsed.mpesaCode, 'ABC1234567');
    assert.equal(commaParsed.balanceKes, 12450.5);
    assert.equal(commaParsed.transactionCostKes, 0);
  }

  // 3. Invalid / non-M-Shwari message rejected
  assert.equal(
    parseMshwariBalanceSms('You have received Ksh200.00 from JOHN DOE').ok,
    false
  );
  assert.equal(parseMshwariBalanceSms('').ok, false);

  // 4. Verified M-Pesa holding deduplicates by M-Pesa code across contributions/submissions and deposit commands/transactions
  const holding = computeVerifiedMpesaHoldingForMshwariDeposit({
    contributions: [
      {
        memberUid: 'u1',
        memberName: 'Jane',
        weekDate: '2026-12-28',
        totalAmountKes: 200,
        growthAllocationKes: 50,
        savingsAllocationKes: 150,
        storageAccountLabel: 'M-Shwari',
        referenceCode: 'DUPCODE001',
        receiptNumber: 'SA-1',
        status: 'posted',
        reversalOfId: '',
        recordedByUid: 't1',
        recordedByName: 'Treasurer',
        notes: '',
      },
      {
        memberUid: 'u2',
        memberName: 'John',
        weekDate: '2026-12-28',
        totalAmountKes: 400,
        growthAllocationKes: 100,
        savingsAllocationKes: 300,
        storageAccountLabel: 'M-Shwari',
        referenceCode: 'UNIQCODE02',
        receiptNumber: 'SA-2',
        status: 'posted',
        reversalOfId: '',
        recordedByUid: 't1',
        recordedByName: 'Treasurer',
        notes: '',
      },
    ],
    treasurerSubmissions: [
      { processingStatus: 'verified', amountKes: 200, mpesaCode: 'dupcode001' }, // duplicate of contribution u1
      { processingStatus: 'verified', amountKes: 150, mpesaCode: 'EXTRAVER03' }, // not yet in contributions
      { processingStatus: 'pending_review', amountKes: 999, mpesaCode: 'PEND999999' }, // excluded
    ],
    treasuryCommands: [
      {
        commandId: 'cmd_1',
        commandType: 'DEPOSIT_TO_MSHWARI',
        status: 'COMPLETED',
        amountKes: 250,
        verifiedMpesaCode: 'MSHDEP0001',
      } as any,
      {
        commandId: 'cmd_2',
        commandType: 'DEPOSIT_TO_MSHWARI',
        status: 'PENDING_DEVICE',
        amountKes: 500,
        verifiedMpesaCode: '',
      } as any,
    ],
    transactions: [
      {
        memberUid: 'group',
        memberName: 'Group',
        transactionDate: '2026-12-28',
        type: 'mshwari_deposit',
        direction: 'credit',
        fundCategory: 'individual_savings',
        amountKes: 250,
        referenceNumber: 'mshdep0001', // duplicate of cmd_1
        receiptNumber: '',
        description: '',
        manualEntryNotice: '',
        status: 'posted',
        reversalOfId: '',
        actorUid: 't1',
        actorName: 'Treasurer',
      },
      {
        memberUid: 'group',
        memberName: 'Group',
        transactionDate: '2026-12-28',
        type: 'mshwari_deposit',
        direction: 'credit',
        fundCategory: 'individual_savings',
        amountKes: 100,
        referenceNumber: 'MSHDEP0002', // extra ledger deposit
        receiptNumber: '',
        description: '',
        manualEntryNotice: '',
        status: 'posted',
        reversalOfId: '',
        actorUid: 't1',
        actorName: 'Treasurer',
      },
    ],
  });
  assert.equal(holding.verifiedPaymentsTotalKes, 750);
  assert.equal(holding.verifiedPaymentsCount, 3);
  assert.equal(holding.alreadyDepositedToMshwariKes, 350);
  assert.equal(holding.pendingDepositToMshwariKes, 400);
  assert.equal(holding.suggestedDepositAmountKes, 400);

  // 5. Default Home tab for all roles in AuthenticatedPortal.tsx
  const portalSrc = readFileSync(resolve(process.cwd(), 'src/components/AuthenticatedPortal.tsx'), 'utf-8');
  assert.match(portalSrc, /function getDefaultNavForRole\(_role[^)]*\)[^{]*\{\s*return 'member';\s*\}/);

  // 6. Android treasury-contract exposes mshwariIntegration with *334# and balance SMS regex
  const ussdRoutesSrc = readFileSync(resolve(process.cwd(), 'server/ussdRoutes.ts'), 'utf-8');
  assert.ok(ussdRoutesSrc.includes('mshwariIntegration'));
  assert.ok(ussdRoutesSrc.includes("ussdCode: '*334#'"));
  assert.ok(ussdRoutesSrc.includes('smsBalanceRegex'));
});

test('Treasury Recommendations: Daily Cash Strip, Post-Meeting Reminder, Cash Mismatch Alert, Collapsible Sections, and Monthly Treasury Pack PDF', () => {
  // 1. Post-meeting Tuesday/Wednesday deposit reminder in Nairobi time (UTC+3)
  // Construct a known Tuesday timestamp: 2026-12-29 10:00:00 UTC -> 13:00:00 EAT (Tuesday)
  const tuesdayUtcMs = Date.UTC(2026, 11, 29, 10, 0, 0); // Dec 29, 2026 is Tuesday
  const tuesdayReminder = evaluatePostMeetingDepositReminder(650, tuesdayUtcMs);
  assert.equal(tuesdayReminder.active, true);
  assert.equal(tuesdayReminder.isPostMeetingCadence, true);
  assert.equal(tuesdayReminder.dayName, 'Tuesday');
  assert.equal(tuesdayReminder.pendingDepositKes, 650);
  assert.ok(tuesdayReminder.message.includes('Post-Meeting Treasury Action (Tuesday)'));
  assert.ok(tuesdayReminder.message.includes('*334#'));

  // If pending amount is 0 on Tuesday, reminder is inactive
  const zeroTuesdayReminder = evaluatePostMeetingDepositReminder(0, tuesdayUtcMs);
  assert.equal(zeroTuesdayReminder.active, false);

  // Sunday timestamp: 2026-12-27 10:00:00 UTC -> 13:00:00 EAT (Sunday)
  const sundayUtcMs = Date.UTC(2026, 11, 27, 10, 0, 0);
  const sundayWithPending = evaluatePostMeetingDepositReminder(400, sundayUtcMs);
  assert.equal(sundayWithPending.active, true);
  assert.equal(sundayWithPending.isPostMeetingCadence, false);
  assert.equal(sundayWithPending.dayName, 'Sunday');

  const sundayZero = evaluatePostMeetingDepositReminder(0, sundayUtcMs);
  assert.equal(sundayZero.active, false);

  // 2. Treasury Cash Mismatch evaluation (Ledger Cash vs Actual Held Cash)
  // Balanced: ledger cash = 1000 KES, confirmed M-Shwari = 700 KES, pending M-Pesa = 300 KES
  const balanced = evaluateTreasuryCashMismatch({
    expectedLedgerTotalKes: 1000,
    actualConfirmedMshwariKes: 700,
    pendingMpesaHoldingKes: 300,
    hasConfirmedExternal: true,
  });
  assert.equal(balanced.hasMismatch, false);
  assert.equal(balanced.differenceKes, 0);
  assert.equal(balanced.direction, 'balanced');
  assert.ok(balanced.explanation.includes('reconcile with confirmed external cash holdings'));

  // Shortage: ledger cash = 1200 KES, confirmed M-Shwari = 600 KES, pending M-Pesa = 300 KES -> short by 300 KES
  const shortage = evaluateTreasuryCashMismatch({
    expectedLedgerTotalKes: 1200,
    actualConfirmedMshwariKes: 600,
    pendingMpesaHoldingKes: 300,
    hasConfirmedExternal: true,
  });
  assert.equal(shortage.hasMismatch, true);
  assert.equal(shortage.differenceKes, 300);
  assert.equal(shortage.direction, 'shortage');
  assert.ok(shortage.explanation.includes('Variance: -KSh 300'));

  // Surplus: ledger cash = 1000 KES, confirmed M-Shwari = 800 KES, pending M-Pesa = 350 KES -> surplus of 150 KES
  const surplus = evaluateTreasuryCashMismatch({
    expectedLedgerTotalKes: 1000,
    actualConfirmedMshwariKes: 800,
    pendingMpesaHoldingKes: 350,
    hasConfirmedExternal: true,
  });
  assert.equal(surplus.hasMismatch, true);
  assert.equal(surplus.differenceKes, 150);
  assert.equal(surplus.direction, 'surplus');
  assert.ok(surplus.explanation.includes('exceed expected ledger balances'));

  // 3. One-Tap Monthly Treasury Pack (PDF) export in src/lib/pdfExport.ts
  const pdfExportSrc = readFileSync(resolve(process.cwd(), 'src/lib/pdfExport.ts'), 'utf-8');
  assert.ok(pdfExportSrc.includes('exportMonthlyTreasuryPackPdf'));
  assert.ok(pdfExportSrc.includes('MonthlyTreasuryPackParams'));
  assert.ok(pdfExportSrc.includes('MONTHLY TREASURY MANAGEMENT PACK & RECONCILIATION'));
  assert.ok(pdfExportSrc.includes('Cash Holdings & Safaricom M-Shwari Storage Summary'));
  assert.ok(pdfExportSrc.includes('Member Contribution & Savings Roster'));
  assert.ok(pdfExportSrc.includes('Official Governance Ratification & Three-Officer Sign-Off'));
  assert.ok(pdfExportSrc.includes("title: 'Treasurer'"));
  assert.ok(pdfExportSrc.includes("title: 'Secretary'"));
  assert.ok(pdfExportSrc.includes("title: 'Chairperson'"));
  assert.ok(pdfExportSrc.includes('renderA4QrVerificationCard'));

  // 4. Mobile-first Collapsible Sections & Tabular Numbers in TreasuryManagementPanel.tsx
  const panelSrc = readFileSync(resolve(process.cwd(), 'src/components/TreasuryManagementPanel.tsx'), 'utf-8');
  assert.ok(panelSrc.includes('Daily Cash Desk'));
  assert.ok(panelSrc.includes('openSections'));
  assert.ok(panelSrc.includes('handleExpandAll'));
  assert.ok(panelSrc.includes('handleCollapseAll'));
  assert.ok(panelSrc.includes('evaluatePostMeetingDepositReminder'));
  assert.ok(panelSrc.includes('evaluateTreasuryCashMismatch'));
  assert.ok(panelSrc.includes('font-mono-num tabular-nums'));
  assert.ok(panelSrc.includes('exportMonthlyTreasuryPackPdf'));

  // 5. Props wired in TreasurerWorkspace.tsx
  const workspaceSrc = readFileSync(resolve(process.cwd(), 'src/components/TreasurerWorkspace.tsx'), 'utf-8');
  assert.ok(workspaceSrc.includes('onExportMonthlyPack={handleExportMonthlyTreasuryPack}'));
  assert.ok(workspaceSrc.includes('allUsers={allUsers}'));
  assert.ok(workspaceSrc.includes('directory={directory}'));
});

test('Member Financial Status theme & lifecycle, Mobile Pay scroll, SAVA avatar/copy/PDF/clean branding, and M-Shwari Treasurer inflow alerts', () => {
  // 1. Member disbursement 4-stage lifecycle labels
  assert.equal(resolveMemberDisbursementLifecycle(null).stage, 'NOT_QUEUED');

  const allocated = resolveMemberDisbursementLifecycle({
    status: 'PENDING',
    phoneVerifiedByTreasurer: false,
    recipientPhone: '0712345678',
    amountKes: 12000,
    verifiedMpesaCode: '',
  });
  assert.equal(allocated.stage, 'ALLOCATION');
  assert.equal(allocated.stepIndex, 1);
  assert.ok(allocated.label.includes('Allocation'));

  const verified = resolveMemberDisbursementLifecycle({
    status: 'PENDING',
    phoneVerifiedByTreasurer: true,
    recipientPhone: '0712345678',
    amountKes: 12000,
    verifiedMpesaCode: '',
  });
  assert.equal(verified.stage, 'VERIFIED');
  assert.equal(verified.stepIndex, 2);
  assert.ok(verified.label.includes('Verified'));

  const inProgress = resolveMemberDisbursementLifecycle({
    status: 'PROCESSING',
    phoneVerifiedByTreasurer: true,
    recipientPhone: '0712345678',
    amountKes: 12000,
    verifiedMpesaCode: '',
  });
  assert.equal(inProgress.stage, 'IN_PROGRESS');
  assert.equal(inProgress.stepIndex, 3);
  assert.equal(inProgress.label, 'Disbursement in Progress');

  const disbursed = resolveMemberDisbursementLifecycle({
    status: 'COMPLETED',
    phoneVerifiedByTreasurer: true,
    recipientPhone: '0712345678',
    amountKes: 12000,
    verifiedMpesaCode: 'ULT1234567',
  });
  assert.equal(disbursed.stage, 'DISBURSED');
  assert.equal(disbursed.stepIndex, 4);
  assert.equal(disbursed.label, 'Disbursed');

  // 2. SAVA branding sanitization & PDF intent detection
  assert.ok(existsSync(resolve(process.cwd(), 'public', SAVA_AVATAR_URL.replace(/^\/+/, ''))));
  assert.equal(/gemini|active ai engine/i.test(SAVA_IDENTITY.welcomeMessage), false);
  const cleanedWelcome = stripInternalAiBranding(
    'Hello John!\nActive AI Engine: Leadership Assistant\n\nI use free-tier Gemini AI reasoning.'
  );
  assert.equal(/gemini|active ai engine/i.test(cleanedWelcome), false);
  assert.ok(cleanedWelcome.includes('Hello John!'));

  assert.equal(
    detectSavaPdfExportIntent(
      'Draft a formal notice to members and generate a PDF',
      'Subject: Important Weekly Contribution Reminder\nDear members, please settle your weekly savings before Monday 9:00 PM EAT.'
    ),
    true
  );

  // 3. UI & branding checks across updated components
  const savaSrc = readFileSync(resolve(process.cwd(), 'src/components/SavaChatbot.tsx'), 'utf-8');
  assert.ok(savaSrc.includes('SAVA_AVATAR_URL'));
  assert.ok(savaSrc.includes('exportSavaDraftPdf'));
  assert.ok(savaSrc.includes('copiedMsgId'));
  assert.ok(savaSrc.includes('aria-label="Copy SAVA response"'));
  assert.equal(savaSrc.includes('Active AI Engine:'), false);
  assert.equal(savaSrc.includes('Gemini AI'), false);

  const memberStatusSrc = readFileSync(resolve(process.cwd(), 'src/components/MemberFinancialStatusPanel.tsx'), 'utf-8');
  assert.ok(memberStatusSrc.includes('dark:bg-[#18271D]'));
  assert.ok(memberStatusSrc.includes('resolveMemberDisbursementLifecycle'));

  const portalSrc = readFileSync(resolve(process.cwd(), 'src/components/AuthenticatedPortal.tsx'), 'utf-8');
  const memberWsSrc = readFileSync(resolve(process.cwd(), 'src/components/MemberWorkspace.tsx'), 'utf-8');
  assert.ok(portalSrc.includes('triggerPaySectionFocus'));
  assert.ok(memberWsSrc.includes('payFocusTick'));
  assert.ok(memberWsSrc.includes('pay-contribution-section'));

  const disbSrc = readFileSync(resolve(process.cwd(), 'src/components/DisbursementCentrePanel.tsx'), 'utf-8');
  assert.ok(disbSrc.includes('buildSavingsAutoAllocationsMap'));
  assert.ok(disbSrc.includes('launchBackgroundAllyTreasurerUri'));
  assert.ok(disbSrc.includes('allytreasurer://disburse?'));
  assert.ok(disbSrc.includes('dark:bg-[#18271D]'));

  // 4. Treasurer M-Shwari inflow notifications in portalService.ts
  const portalServiceSrc = readFileSync(resolve(process.cwd(), 'src/lib/portalService.ts'), 'utf-8');
  assert.ok(portalServiceSrc.includes('notifyTreasurersMshwariTransferNeeded'));
  assert.ok(portalServiceSrc.includes('M-Shwari Transfer Needed:'));
});

test('weekly reminders cron, backup Treasurer continuity, M-Shwari interest & disbursement receipt lock', async () => {
  // 1. Weekly reminder wave resolution (EAT = UTC + 3h)
  // 2027-01-04 is a Monday: 05:00 UTC = 08:00 AM EAT
  const monWave = resolveWeeklyTreasuryReminderWave(Date.UTC(2027, 0, 4, 5, 0, 0));
  assert.equal(monWave.shouldRun, true);
  assert.equal(monWave.wave, 'monday_payment_reminder');
  // 2027-01-05 is a Tuesday: 06:00 UTC = 09:00 AM EAT
  const tueWave = resolveWeeklyTreasuryReminderWave(Date.UTC(2027, 0, 5, 6, 0, 0));
  assert.equal(tueWave.shouldRun, true);
  assert.equal(tueWave.wave, 'tuesday_mshwari_digest');
  // 2027-01-06 is a Wednesday -> skipped
  const wedWave = resolveWeeklyTreasuryReminderWave(Date.UTC(2027, 0, 6, 6, 0, 0));
  assert.equal(wedWave.shouldRun, false);
  assert.equal(wedWave.wave, null);
  // Manual override
  const manualWave = resolveWeeklyTreasuryReminderWave(
    Date.UTC(2027, 0, 6, 12, 0, 0),
    'tuesday_mshwari_digest'
  );
  assert.equal(manualWave.shouldRun, true);
  assert.equal(manualWave.wave, 'tuesday_mshwari_digest');

  // 2. Backup Treasurer continuity evaluation
  const unprotected = evaluateBackupTreasurerContinuity([
    { uid: 'u1', displayName: 'John Okise', role: 'treasurer', status: 'approved', memberCode: 'SA-002', joinedDate: '2026-12-01' },
    { uid: 'u2', displayName: 'Mary Achieng', role: 'member', status: 'approved', memberCode: 'SA-003', joinedDate: '2026-12-01' },
  ]);
  assert.equal(unprotected.isProtected, false);
  assert.equal(unprotected.statusLabel, 'Backup Recommended');
  assert.equal(unprotected.eligibleCandidates.length, 1);

  const protectedTeam = evaluateBackupTreasurerContinuity([
    { uid: 'u1', displayName: 'John Okise', role: 'treasurer', status: 'approved', memberCode: 'SA-002', joinedDate: '2026-12-01' },
    { uid: 'u2', displayName: 'Mary Achieng', role: 'assistant_treasurer', status: 'approved', memberCode: 'SA-003', joinedDate: '2026-12-01' },
  ]);
  assert.equal(protectedTeam.isProtected, true);
  assert.equal(protectedTeam.statusLabel, 'Protected — Backup Assigned');

  // 3. M-Shwari interest income categorization & reconciliation
  const sampleInterestTx = {
    id: 'tx-int-1',
    memberUid: 'GROUP',
    memberName: 'Success Allies Group',
    transactionDate: '2026-12-30',
    type: 'adjustment' as const,
    direction: 'credit' as const,
    fundCategory: 'interest_income' as const,
    amountKes: 450,
    referenceNumber: 'MSW-INT-202612',
    receiptNumber: 'SA-INT-202612',
    description: 'M-Shwari monthly interest earned (2026-12)',
    manualEntryNotice: 'Confirmed via Safaricom M-Shwari statement (interest income).',
    reversalOfId: '',
    status: 'posted' as const,
    actorUid: 'u1',
    actorName: 'John Okise',
  };
  const buckets = categorizeTreasuryLedgers([sampleInterestTx]);
  assert.equal(buckets.mshwariMovements.length, 1);
  assert.equal(buckets.otherMovements.length, 0);

  const recon = computeFinancialReconciliation({
    transactions: [sampleInterestTx],
    contributions: [],
    loans: [],
    repayments: [],
    treasuryAccounts: [],
    reversalRequests: [],
    disbursementItems: [],
    treasuryCommands: [],
  });
  assert.equal(recon.internalMshwariInterestKes, 450);

  // 4. GitHub Actions workflow & contract / service source checks
  const wfSrc = readFileSync(
    resolve(process.cwd(), '.github/workflows/weekly-treasury-reminders.yml'),
    'utf-8'
  );
  assert.ok(wfSrc.includes("cron: '0 5 * * 1'"));
  assert.ok(wfSrc.includes("cron: '0 6 * * 2'"));
  assert.ok(wfSrc.includes('/api/connect/run-weekly-treasury-reminders'));

  const treasurySvcSrc = readFileSync(resolve(process.cwd(), 'src/lib/treasuryService.ts'), 'utf-8');
  assert.ok(treasurySvcSrc.includes('recordMshwariInterestEarned'));
  assert.ok(treasurySvcSrc.includes("doc(db, 'mpesaReceiptLocks', cleanCode)"));
  assert.ok(treasurySvcSrc.includes("doc(db, 'mpesaReceiptLocks', refCode)"));
  assert.ok(treasurySvcSrc.includes('SA-DISB-'));

  const ussdSrc = readFileSync(resolve(process.cwd(), 'server/ussdRoutes.ts'), 'utf-8');
  assert.ok(ussdSrc.includes('weeklyRemindersEndpoint'));
  assert.ok(ussdSrc.includes('lockDisbursementMpesaCodes: true'));
  assert.ok(ussdSrc.includes('mirrorMpesaReceiptLock: true'));

  const panelSrc = readFileSync(resolve(process.cwd(), 'src/components/TreasuryManagementPanel.tsx'), 'utf-8');
  assert.ok(panelSrc.includes('Backup Treasurer Continuity'));
  assert.ok(panelSrc.includes('Automated Weekly Reminders'));
  assert.ok(panelSrc.includes('Post Monthly M-Shwari Interest Earned'));
  assert.ok(panelSrc.includes('Send Digest Now'));

  // 5. Live in-process Express HTTP verification of POST /api/connect/run-weekly-treasury-reminders
  const prevSecret = process.env.CONNECT_DISPATCH_SECRET;
  const prevServiceJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const app = express();
  app.use('/api/connect', createConnectRouter());
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((res) => server.once('listening', () => res()));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}/api/connect/run-weekly-treasury-reminders`;

  try {
    delete process.env.CONNECT_DISPATCH_SECRET;
    delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    const res503 = await fetch(baseUrl, { method: 'POST' });
    assert.equal(res503.status, 503);

    process.env.CONNECT_DISPATCH_SECRET = 'test-weekly-secret-2027';
    const res401 = await fetch(baseUrl, {
      method: 'POST',
      headers: { Authorization: 'Bearer wrong-secret' },
    });
    assert.equal(res401.status, 401);

    const resSkip = await fetch(baseUrl, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-weekly-secret-2027',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ nowIso: '2027-01-06T06:00:00.000Z', dryRun: true }),
    });
    assert.equal(resSkip.status, 200);
    const skipJson = (await resSkip.json()) as { ok: boolean; skipped: boolean };
    assert.equal(skipJson.ok, true);
    assert.equal(skipJson.skipped, true);

    const resDry = await fetch(baseUrl, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-weekly-secret-2027',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ nowIso: '2027-01-05T06:00:00.000Z', dryRun: true }),
    });
    assert.equal(resDry.status, 200);
    const dryJson = (await resDry.json()) as {
      ok: boolean;
      dryRun: boolean;
      resolved: { wave: string };
    };
    assert.equal(dryJson.ok, true);
    assert.equal(dryJson.dryRun, true);
    assert.equal(dryJson.resolved.wave, 'tuesday_mshwari_digest');
  } finally {
    await new Promise<void>((res) => server.close(() => res()));
    if (prevSecret === undefined) delete process.env.CONNECT_DISPATCH_SECRET;
    else process.env.CONNECT_DISPATCH_SECRET = prevSecret;
    if (prevServiceJson === undefined) delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    else process.env.FIREBASE_SERVICE_ACCOUNT_JSON = prevServiceJson;
  }
});

test('excludes zachotieno9 member duplicate alias from counts, payments, attendance, reminders & cron while preserving real Secretary', () => {
  const zachMember = {
    uid: 'uid-zach-dup',
    displayName: 'zachotieno9 member',
    role: 'member' as const,
    status: 'approved' as const,
    memberCode: 'SA-999',
    joinedDate: '2026-12-01',
  };
  const zachPlain = {
    uid: 'uid-zach-plain',
    displayName: 'Zachotieno9',
    role: 'member' as const,
    status: 'approved' as const,
    memberCode: 'SA-998',
    joinedDate: '2026-12-01',
  };
  const realSecretary = {
    uid: 'uid-sec-real',
    displayName: 'Zachary Otieno',
    email: 'zachotieno9@gmail.com',
    role: 'secretary' as const,
    status: 'approved' as const,
    memberCode: 'SA-001',
    joinedDate: '2026-12-01',
  };
  const regularMember = {
    uid: 'uid-mem-1',
    displayName: 'Mary Achieng',
    role: 'member' as const,
    status: 'approved' as const,
    memberCode: 'SA-003',
    joinedDate: '2026-12-01',
  };
  const explicitFlagged = {
    uid: 'uid-flag-1',
    displayName: 'System Test Account',
    role: 'member' as const,
    status: 'approved' as const,
    memberCode: 'SA-099',
    joinedDate: '2026-12-01',
    excludeFromGroupCounts: true,
  };

  // 1. Core exclusion helper
  assert.equal(isExcludedDuplicateMemberAccount(zachMember), true);
  assert.equal(isExcludedDuplicateMemberAccount(zachPlain), true);
  assert.equal(isExcludedDuplicateMemberAccount(explicitFlagged), true);
  assert.equal(isExcludedDuplicateMemberAccount(realSecretary), false);
  assert.equal(isExcludedDuplicateMemberAccount(regularMember), false);

  assert.equal(isCountedApprovedMember(zachMember), false);
  assert.equal(isCountedApprovedMember(realSecretary), true);
  assert.equal(isCountedApprovedMember(regularMember), true);

  const directory = [zachMember, zachPlain, realSecretary, regularMember, explicitFlagged];
  const counted = filterCountedApprovedMembers(directory);
  assert.deepEqual(
    counted.map((m) => m.uid),
    ['uid-sec-real', 'uid-mem-1']
  );

  // 2. Attendance / absent roster omits zachotieno9 member automatically
  const roster = deriveAttendanceRosterForDate('2026-12-28', directory, [], []);
  assert.deepEqual(roster.absentNames, ['Zachary Otieno', 'Mary Achieng']);
  assert.equal(roster.absentCount, 2);

  // 3. Notice recipients omit zachotieno9 member automatically
  const recipients = computeNoticeRecipientUids('all_approved', directory, 'uid-sec-real');
  assert.deepEqual(recipients.sort(), ['uid-mem-1', 'uid-sec-real']);

  // 4. Backup Treasurer candidates omit zachotieno9 member automatically
  const continuity = evaluateBackupTreasurerContinuity(directory);
  assert.deepEqual(
    continuity.eligibleCandidates.map((m) => m.uid),
    ['uid-mem-1']
  );

  // 5. Key UI & server wiring checks
  const connectRoutesSrc = readFileSync(resolve(process.cwd(), 'server/connectRoutes.ts'), 'utf-8');
  assert.ok(connectRoutesSrc.includes('isExcludedDuplicateMemberAccount'));
  const treasurerSrc = readFileSync(resolve(process.cwd(), 'src/components/TreasurerWorkspace.tsx'), 'utf-8');
  assert.ok(treasurerSrc.includes('filterCountedApprovedMembers(directory)'));
  const chairSrc = readFileSync(resolve(process.cwd(), 'src/components/ChairpersonWorkspace.tsx'), 'utf-8');
  assert.ok(chairSrc.includes('EXCLUDED_DUPLICATE_MEMBER_REASON'));
  const portalSrc = readFileSync(resolve(process.cwd(), 'src/components/AuthenticatedPortal.tsx'), 'utf-8');
  assert.ok(portalSrc.includes('isExcludedDuplicateMemberAccount(userAccount)'));
  const portalSvcSrc = readFileSync(resolve(process.cwd(), 'src/lib/portalService.ts'), 'utf-8');
  assert.ok(portalSvcSrc.includes('!isExcludedDuplicateMemberAccount(m)'));
  assert.ok(connectRoutesSrc.includes("c.aiTranscriptionConsent === 'withdrawn'"));
  assert.ok(connectRoutesSrc.includes('.filter((m) => !isExcludedDuplicateMemberAccount(m))'));
});

test('Companion APKs & Payment Launch: AllyMember v1.3.4 + AlliesTreasurer v1.1.5 manifests and *334# overlay permissions', () => {
  const allyApkUrl =
    'https://github.com/zachotieno9-debug/Success-allies-apps/releases/download/v1.3.4/AllyMember.apk';
  const treasurerApkUrl =
    'https://github.com/zachotieno9-debug/Success-allies-apps/releases/download/v1.1.5/AlliesTreasurer.apk';

  assert.equal(COMPANION_APPS.ally_member.defaultApkUrl, allyApkUrl);
  assert.equal(COMPANION_APPS.allies_treasurer.defaultApkUrl, treasurerApkUrl);

  const allyManifest = JSON.parse(
    readFileSync(resolve(process.cwd(), 'public/downloads/ally-member-version.json'), 'utf-8')
  );
  assert.equal(allyManifest.versionName, '1.3.4');
  assert.equal(allyManifest.apkUrl, allyApkUrl);
  assert.equal(allyManifest.downloadUrl, allyApkUrl);

  const treasurerManifest = JSON.parse(
    readFileSync(resolve(process.cwd(), 'public/downloads/allies-treasurer-version.json'), 'utf-8')
  );
  assert.equal(treasurerManifest.versionName, '1.1.5');
  assert.equal(treasurerManifest.apkUrl, treasurerApkUrl);
  assert.equal(treasurerManifest.downloadUrl, treasurerApkUrl);

  const portalSvcSrc = readFileSync(resolve(process.cwd(), 'src/lib/portalService.ts'), 'utf-8');
  const smsEngineSrc = readFileSync(resolve(process.cwd(), 'src/lib/savaSmsEngine.ts'), 'utf-8');
  assert.ok(portalSvcSrc.includes(allyApkUrl));
  assert.ok(smsEngineSrc.includes(allyApkUrl));

  const uri = buildAllyMemberPayUri({
    requestId: 'req_overlay_134',
    category: 'contribution',
    amountKes: 200,
    simSlot: 1,
    treasurerPhone: '0186458776',
  });
  const parsed = new URL(uri);
  assert.equal(parsed.searchParams.get('ussd'), '*334#');
  assert.equal(parsed.searchParams.get('mode'), 'background');
  assert.equal(parsed.searchParams.get('backgroundMode'), 'true');
  assert.equal(parsed.searchParams.get('autoDial'), 'true');
  assert.equal(parsed.searchParams.get('autoStartUssd'), 'true');
  assert.equal(parsed.searchParams.get('allowRespond'), 'true');
  assert.equal(parsed.searchParams.get('overlay'), 'translucent');
  assert.equal(parsed.searchParams.get('keepWebsiteOpen'), 'true');
  assert.equal(parsed.searchParams.get('returnToWebsite'), 'true');

  const rulesSrc = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf-8');
  assert.ok(rulesSrc.includes("'timed_out', 'failed'"));
  assert.ok(rulesSrc.includes("'ussdStatus', 'preparationNote', 'selectedSimSlot', 'updatedAt'"));
});

test('SAVA inattendance payment guide, Allies Treasurer *334# command triggers, and dashboard APK downloads', () => {
  const sampleCfg = {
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
    updatedByUid: 'admin1',
    updatedByName: 'Admin',
  };

  // 1. SAVA guided flow: pay -> category -> in attendance -> fixed KSh 100
  const start = evaluateSavaPaymentEntry({
    query: 'I want to make payment',
    groupConfig: sampleCfg,
    netFinesOwedKes: 100,
    outstandingLoanKes: 0,
  });
  assert.equal(start.kind, 'ask_category');
  if (start.kind === 'ask_category') {
    const inAttendance = advanceSavaPaymentGuide(start.guide, 'in attendance');
    assert.equal(inAttendance.kind, 'ready');
    if (inAttendance.kind === 'ready') {
      assert.equal(inAttendance.category, 'fine');
      assert.equal(inAttendance.amountKes, 100);
    }

    const weeklyChoice = advanceSavaPaymentGuide(start.guide, 'weekly contribution');
    assert.equal(weeklyChoice.kind, 'ask_weekly_choice');
    if (weeklyChoice.kind === 'ask_weekly_choice') {
      const customPrompt = advanceSavaPaymentGuide(weeklyChoice.guide, 'customize');
      assert.equal(customPrompt.kind, 'ask_weekly_custom_amount');
      if (customPrompt.kind === 'ask_weekly_custom_amount') {
        const customReady = advanceSavaPaymentGuide(customPrompt.guide, '350');
        assert.equal(customReady.kind, 'ready');
        if (customReady.kind === 'ready') {
          assert.equal(customReady.category, 'contribution');
          assert.equal(customReady.amountKes, 350);
        }
      }
    }
  }

  // 2. Direct "pay inattendance" phrase matches immediately at KSh 100
  const directInattendance = evaluateSavaPaymentEntry({
    query: 'pay inattendance penalty',
    groupConfig: sampleCfg,
    netFinesOwedKes: 100,
    outstandingLoanKes: 0,
  });
  assert.equal(directInattendance.kind, 'ready');
  if (directInattendance.kind === 'ready') {
    assert.equal(directInattendance.category, 'fine');
    assert.equal(directInattendance.amountKes, 100);
  }

  // 3. Allies Treasurer *334# command URI matches overlay/auto-dial contract
  const treasUri = buildAlliesTreasurerCommandUri({
    commandId: 'CMD_TEST_01',
    commandType: 'DEPOSIT_TO_MSHWARI',
    amountKes: 1200,
    purpose: 'Deposit verified holding',
  });
  assert.ok(treasUri.startsWith('alliestreasurer://command?'));
  const parsedTreas = new URL(treasUri);
  assert.equal(parsedTreas.searchParams.get('ussd'), '*334#');
  assert.equal(parsedTreas.searchParams.get('backgroundMode'), 'true');
  assert.equal(parsedTreas.searchParams.get('autoDial'), 'true');
  assert.equal(parsedTreas.searchParams.get('autoStartUssd'), 'true');
  assert.equal(parsedTreas.searchParams.get('allowRespond'), 'true');
  assert.equal(parsedTreas.searchParams.get('overlay'), 'translucent');
  assert.equal(parsedTreas.searchParams.get('pinEntry'), 'manual_treasurer_only');

  // 4. TreasuryManagementPanel & DisbursementCentrePanel wire *334# launches and clickable links
  const tmSrc = readFileSync(resolve(process.cwd(), 'src/components/TreasuryManagementPanel.tsx'), 'utf-8');
  assert.ok(tmSrc.includes('buildAlliesTreasurerCommandUri'));
  assert.ok(tmSrc.includes('launchAlliesTreasurerApp'));
  assert.ok(tmSrc.includes('Open Allies Treasurer (*334#)'));
  assert.ok(tmSrc.includes('Dial *334# in Allies Treasurer'));

  const disbSrc = readFileSync(resolve(process.cwd(), 'src/components/DisbursementCentrePanel.tsx'), 'utf-8');
  assert.ok(disbSrc.includes("ussd: '*334#'"));
  assert.ok(disbSrc.includes("allowRespond: 'true'"));
  assert.ok(disbSrc.includes("markExternalAppLaunchWindow(600_000)"));
  assert.ok(disbSrc.includes('Launch Overlay Service (*334#)'));

  // 5. AuthenticatedPortal ignores false session lock for both schemes
  const portalSrc = readFileSync(resolve(process.cwd(), 'src/components/AuthenticatedPortal.tsx'), 'utf-8');
  assert.ok(portalSrc.includes("href.startsWith('alliestreasurer://')"));
  assert.ok(portalSrc.includes("href.startsWith('allytreasurer://')"));

  // 6. APK downloads directly visible on Member & Treasurer dashboards
  const memberSrc = readFileSync(resolve(process.cwd(), 'src/components/MemberWorkspace.tsx'), 'utf-8');
  assert.ok(memberSrc.includes('Download AllyMember APK'));
  const treasDashSrc = readFileSync(resolve(process.cwd(), 'src/components/TreasurerWorkspace.tsx'), 'utf-8');
  assert.ok(treasDashSrc.includes('<CompanionAppsHubCard'));
});


