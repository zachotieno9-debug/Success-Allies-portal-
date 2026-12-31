import type { Timestamp } from 'firebase/firestore';

export type UserRole =
  | 'pending'
  | 'member'
  | 'secretary'
  | 'treasurer'
  | 'assistant_treasurer'
  | 'chairperson'
  | 'admin';
export type AccountStatus = 'pending' | 'approved' | 'rejected' | 'suspended';

export interface UserAccount {
  uid: string;
  displayName: string;
  mpesaName?: string;
  profilePictureUrl?: string;
  role: UserRole;
  status: AccountStatus;
  memberCode: string;
  joinedDate: string;
  excludeFromGroupCounts?: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface UserPrivateProfile {
  uid: string;
  email: string;
  phone: string;
  nextOfKin: string;
  mpesaName?: string;
  profilePictureUrl?: string;
  updatedAt?: Timestamp;
}

export interface DirectoryMember {
  id?: string;
  uid: string;
  displayName: string;
  mpesaName?: string;
  profilePictureUrl?: string;
  aliases?: string[];
  role: Exclude<UserRole, 'pending'>;
  status: Exclude<AccountStatus, 'pending' | 'rejected'>;
  memberCode: string;
  joinedDate: string;
  excludeFromGroupCounts?: boolean;
  updatedAt?: Timestamp;
}

export interface GroupConfig {
  weeklyContributionKes: number;
  growthPercentage: number;
  savingsPercentage: number;
  loanEligibilityMonths: number;
  absencePenaltyKes: number;
  latePenaltyKes: number;
  meetingDay: string;
  meetingTime: string;
  mshwariNote: string;
  loanInterestConfigured: boolean;
  loanInterestRatePercent: number;
  loanInterestPolicyNote: string;
  groupStartDate: string;
  provisionalLoanSavingsMultiplier?: number;
  formallyApprovedLoanCeilingKes?: number;
  loanCalculationMethod?: string;
  loanActivationDateIso?: string;
  loanActivationChangeReason?: string;
  mondayMeetLink?: string;
  updatedByUid: string;
  updatedByName: string;
  updatedAt?: Timestamp;
}

export interface OfficialContactsSupportDoc {
  chairpersonName: string;
  chairpersonPhone: string;
  secretaryName: string;
  secretaryPhone: string;
  treasurerName: string;
  treasurerPhone: string;
  treasurerWhatsappEnabled: boolean;
  technicalEmail: string;
  note: string;
  updatedByUid: string;
  updatedByName: string;
  updatedAt?: Timestamp;
}

export type MeetingStatus = 'scheduled' | 'completed' | 'archived';

export interface MeetingRecord {
  id?: string;
  meetingNumber: string;
  title: string;
  date: string;
  time: string;
  venue: string;
  status: MeetingStatus;
  chairpersonName: string;
  secretaryName: string;
  openingPrayerBy: string;
  closingPrayerBy: string;
  agenda: string;
  attendeesCount: number;
  apologiesNote: string;
  meetLink?: string;
  createdByUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type MinutesStatus = 'draft' | 'submitted' | 'approved' | 'rejected' | 'archived';

export interface MinutesRecord {
  id?: string;
  meetingId: string;
  meetingNumber: string;
  meetingTitle: string;
  meetingDate: string;
  meetingTime: string;
  venue: string;
  attendeesList: string;
  apologiesList: string;
  openingPrayerBy: string;
  agendaItems: string;
  discussionNotes: string;
  resolutions: string;
  aob: string;
  closingNote: string;
  closingPrayerBy: string;
  formattedDocument: string;
  status: MinutesStatus;
  rejectionReason: string;
  authoredByUid: string;
  authoredByName: string;
  approvedByUid: string;
  approvedByName: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ContributionRecord {
  id?: string;
  memberUid: string;
  memberName: string;
  weekDate: string;
  totalAmountKes: number;
  growthAllocationKes: number;
  savingsAllocationKes: number;
  storageAccountLabel: string;
  referenceCode: string;
  receiptNumber: string;
  status: 'posted' | 'reversed';
  reversalOfId: string;
  recordedByUid: string;
  recordedByName: string;
  notes: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type TransactionType =
  | 'contribution_savings'
  | 'contribution_growth'
  | 'mshwari_deposit'
  | 'withdrawal'
  | 'group_expense'
  | 'loan_disbursement'
  | 'loan_repayment'
  | 'loan_interest'
  | 'fine'
  | 'penalty_absence'
  | 'penalty_late'
  | 'reversal'
  | 'adjustment';

export type TransactionDirection = 'credit' | 'debit';

export type FundCategory =
  | 'individual_savings'
  | 'group_growth'
  | 'mshwari_holding'
  | 'loan_receivable'
  | 'penalty_income'
  | 'interest_income'
  | 'expense';

export interface LedgerTransaction {
  id?: string;
  memberUid: string;
  memberName: string;
  transactionDate: string;
  type: TransactionType;
  direction: TransactionDirection;
  fundCategory: FundCategory;
  amountKes: number;
  referenceNumber: string;
  receiptNumber: string;
  description: string;
  manualEntryNotice: string;
  status: 'posted' | 'reversed';
  reversalOfId: string;
  actorUid: string;
  actorName: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface DigitalReceipt {
  id?: string;
  receiptNumber: string;
  transactionId: string;
  memberUid: string;
  memberName: string;
  memberCode?: string;
  category: string;
  amountKes: number;
  growthSplitKes: number;
  savingsSplitKes: number;
  storageAccountLabel: string;
  paymentMethod?: string;
  mpesaReference?: string;
  manualEntryNotice: string;
  issuedByUid: string;
  issuedByName: string;
  receiptDate: string;
  issuedAtEat?: string;
  status: 'valid' | 'voided' | 'revoked';
  securityVersion?: string;
  verificationHash?: string;
  signature?: string;
  qrPayload?: string;
  revocationReason?: string;
  revokedByUid?: string;
  revokedByName?: string;
  revokedAtIso?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type LoanStatus =
  | 'pending_review'
  | 'pending_treasurer_review'
  | 'clarification_requested'
  | 'pending_chairperson_review'
  | 'approved'
  | 'disbursed'
  | 'overdue'
  | 'repaid'
  | 'repaid_clearance_pending'
  | 'cleared'
  | 'rejected';

export type RepaymentIncomeSource =
  | 'Family support'
  | 'HELB upkeep'
  | 'Small business income'
  | 'Casual work'
  | 'Other';

export type RepaymentFrequency = 'weekly' | 'biweekly' | 'monthly';

export type TreasurerLoanRecommendation =
  | ''
  | 'recommend_approve'
  | 'clarification_requested'
  | 'recommend_reject';

export type LoanRecoveryStatus =
  | ''
  | 'none'
  | 'requested_by_treasurer'
  | 'requested_by_chairperson'
  | 'executed';

export interface LoanRecord {
  id?: string;
  memberUid: string;
  memberName: string;
  principalKes: number;
  interestRatePercent: number;
  purpose: string;
  eligibilityNote: string;
  status: LoanStatus;
  reviewedByUid: string;
  reviewedByName: string;
  dueDate: string;
  repaymentSourceCategory?: string;
  declaredMonthlyCapacityKes?: number;
  repaymentFrequency?: RepaymentFrequency;
  proposedInstallmentKes?: number;
  proposedDurationMonths?: number;
  calculationMethod?: string;
  affordabilityFlag?: 'affordable' | 'tight' | 'unaffordable_review_required';
  savaRatingScore?: number;
  savaRatingSummary?: string;
  recommendedCeilingKes?: number;
  treasurerRecommendation?: TreasurerLoanRecommendation;
  treasurerNote?: string;
  treasurerReviewedByUid?: string;
  treasurerReviewedByName?: string;
  treasurerReviewedAtIso?: string;
  chairNote?: string;
  disbursedDate?: string;
  disbursedAmountKes?: number;
  disbursementRef?: string;
  disbursementReceiptNumber?: string;
  disbursedByUid?: string;
  disbursedByName?: string;
  nextDueDate?: string;
  nextInstallmentKes?: number;
  followUpDecision?: string;
  followUpUpdatedByName?: string;
  recoveryStatus?: LoanRecoveryStatus;
  recoveryAmountKes?: number;
  recoveryRequestedByUid?: string;
  recoveryRequestedByName?: string;
  recoveryApprovedByUid?: string;
  recoveryApprovedByName?: string;
  recoveryNote?: string;
  clearanceCertificateId?: string;
  clearanceDate?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface LoanClearanceCertificateRecord {
  id?: string;
  certificateNumber: string;
  loanId: string;
  memberUid: string;
  memberName: string;
  memberCode: string;
  originalPrincipalKes: number;
  totalInterestPaidKes: number;
  totalAmountRepaidKes: number;
  disbursementDate: string;
  finalRepaymentDate: string;
  clearanceDate: string;
  authorizedByUid: string;
  authorizedByName: string;
  authorizedByRole: string;
  isReissue: boolean;
  reissueReason: string;
  createdAt?: Timestamp;
}

export type NotificationCategory =
  | 'loan_application'
  | 'loan_review'
  | 'loan_decision'
  | 'loan_disbursement'
  | 'loan_repayment'
  | 'loan_reminder'
  | 'loan_overdue'
  | 'loan_clearance'
  | 'fraud_alert'
  | 'compliance_alert'
  | 'system';

export interface InAppNotificationRecord {
  id?: string;
  targetUid: string;
  targetRole: UserRole | 'all';
  senderUid: string;
  senderName: string;
  category: NotificationCategory;
  title: string;
  message: string;
  relatedEntityType: string;
  relatedEntityId: string;
  dedupeKey: string;
  read: boolean;
  createdAt?: Timestamp;
}

export type NotificationDeliveryChannel = 'sms' | 'push' | 'in_app';
export type NotificationDeliveryStatus = 'queued' | 'sent' | 'delivered' | 'read' | 'failed';
export type NotificationDeliverySourceApp =
  | 'website'
  | 'allies_treasurer'
  | 'ally_member'
  | 'allies_dispatch';

export type SmsDispatchCategory =
  | 'meeting_reminder_910pm'
  | 'contribution_overdue'
  | 'penalty_overdue'
  | 'loan_overdue'
  | 'consistency_praise'
  | 'onboarding_interview_link'
  | 'onboarding_submitted'
  | 'onboarding_approved'
  | 'sava_encouragement'
  | 'sava_congratulation'
  | 'payment_pending_patience'
  | 'loan_qualification_status'
  | 'manual_broadcast';

export type SmsDispatchSource =
  | 'allies_dispatch'
  | 'sava_web'
  | 'secretary_web'
  | 'treasurer_web'
  | 'chairperson_web'
  | 'member_web';

export type SmsDispatchStatus = 'queued' | 'sent' | 'delivered' | 'failed' | 'skipped';

export interface SmsDispatchLogRecord {
  id?: string;
  eventKey: string;
  memberUid: string;
  memberName: string;
  memberCode: string;
  category: SmsDispatchCategory;
  message: string;
  source: SmsDispatchSource;
  status: SmsDispatchStatus;
  triggeredByUid: string;
  triggeredByName: string;
  scheduledForIso: string;
  sentAtIso: string;
  failureReason: string;
  relatedEntityType?: string;
  relatedEntityId?: string;
  simSlot?: PaymentSimSlot;
  recipientPhone?: '' | 'PROTECTED';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface NotificationDeliveryLogRecord {
  id?: string;
  memberUid: string;
  memberName: string;
  recipientPhone: string;
  channel: NotificationDeliveryChannel;
  status: NotificationDeliveryStatus;
  receiptNumber: string;
  mpesaCode: string;
  amountKes: number;
  paymentCategory: string;
  title: string;
  messagePreview: string;
  providerName: string;
  externalMessageId: string;
  failureReason: string;
  notificationId: string;
  relatedEntityType: string;
  relatedEntityId: string;
  sourceApp: NotificationDeliverySourceApp;
  triggeredByUid: string;
  triggeredByName: string;
  sentAtIso: string;
  deliveredAtIso: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type FraudAlertStatus = 'OPEN' | 'UNDER_REVIEW' | 'RESOLVED' | 'FALSE_POSITIVE';
export type FraudAlertSeverity = 'low' | 'medium' | 'high' | 'critical';

export interface FraudAlertRecord {
  id?: string;
  alertCode: string;
  relatedEntityType:
    | 'mpesa_sms'
    | 'contribution'
    | 'loan'
    | 'repayment'
    | 'receipt'
    | 'user'
    | 'access';
  relatedEntityId: string;
  memberUid: string;
  memberName: string;
  anomalyType: string;
  severity: FraudAlertSeverity;
  title: string;
  explanation: string;
  recommendedAction: string;
  status: FraudAlertStatus;
  resolutionNote: string;
  detectedByUid: string;
  detectedByName: string;
  resolvedByUid: string;
  resolvedByName: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface RepaymentRecord {
  id?: string;
  loanId: string;
  memberUid: string;
  memberName: string;
  amountKes: number;
  principalPortionKes: number;
  interestPortionKes: number;
  receiptNumber: string;
  repaymentDate: string;
  recordedByUid: string;
  recordedByName: string;
  notes: string;
  createdAt?: Timestamp;
}

export type AnnouncementCategory = 'general' | 'finance' | 'meeting' | 'policy';
export type NoticeAudience = 'all_approved' | 'officers_only' | 'members_only';
export type NoticeStatus = 'active' | 'archived';

export interface AnnouncementRecord {
  id?: string;
  title: string;
  body: string;
  category: AnnouncementCategory;
  pinned: boolean;
  authorUid: string;
  authorName: string;
  authorRole: string;
  intendedAudience?: NoticeAudience;
  recipientUids?: string[];
  publishedAtIso?: string;
  publishedAtEatLabel?: string;
  status?: NoticeStatus;
  archivedAtIso?: string;
  archivedByUid?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface NoticeReceiptRecord {
  id?: string;
  noticeId: string;
  uid: string;
  readerName: string;
  acknowledgedAtIso: string;
  acknowledgedAt?: Timestamp;
}

export type MembershipApplicationStatus =
  | 'pending_review'
  | 'clarification_requested'
  | 'approved_for_onboarding'
  | 'rejected';

export type MembershipApplicationReferrerStatus = 'pending' | 'verified' | 'unconfirmed';
export type MembershipApplicationInterviewStatus = 'not_scheduled' | 'scheduled' | 'completed';

export interface MembershipApplicationRecord {
  id?: string;
  fullName: string;
  phone: string;
  email: string;
  reason: string;
  referrerName: string;
  referrerPhone: string;
  occupationOrStatus: string;
  monthlySavingsCommitmentKes: number;
  acceptedRules: boolean;
  confirmedTruthfulness: boolean;
  acceptedPrivacyDraft: boolean;
  acknowledgedLoanTenureRule: boolean;
  status: MembershipApplicationStatus;
  referrerVerificationStatus: MembershipApplicationReferrerStatus;
  interviewStatus: MembershipApplicationInterviewStatus;
  interviewNotes: string;
  decisionReason: string;
  reviewedByUid: string;
  reviewedByName: string;
  reviewedAtIso: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type AttendanceCheckInStatus = 'present' | 'late' | 'absent_cutoff' | 'absent_apology';
export type AttendanceChairDecision =
  | 'pending'
  | 'confirmed_present'
  | 'penalty_accepted'
  | 'waived';

export type AttendanceFineStatus = 'unpaid' | 'paid' | 'waived';

export interface AttendanceCheckInRecord {
  id?: string;
  weekDate: string;
  memberUid: string;
  memberName: string;
  status: AttendanceCheckInStatus;
  penaltyKes: number;
  proposedPenaltyKes?: number;
  penaltyTxId: string;
  chairDecision?: AttendanceChairDecision;
  reviewedByUid?: string;
  reviewedByName?: string;
  reviewNote?: string;
  recordedByUid: string;
  notes: string;
  finePaid?: boolean;
  paid?: boolean;
  fineStatus?: AttendanceFineStatus;
  paidReceiptNumber?: string;
  paidReferenceCode?: string;
  paidAt?: Timestamp | string | null;
  checkedInAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AuditLogRecord {
  id?: string;
  action: string;
  entityType:
    | 'user'
    | 'directory'
    | 'groupConfig'
    | 'meeting'
    | 'minutes'
    | 'contribution'
    | 'transaction'
    | 'receipt'
    | 'loan'
    | 'repayment'
    | 'loanClearance'
    | 'fraudAlert'
    | 'notification'
    | 'announcement'
    | 'noticeReceipt'
    | 'membershipApplication'
    | 'attendance'
    | 'kbDocument'
    | 'officialContacts'
    | 'paymentRequest'
    | 'treasurerSubmission'
    | 'meetingResponse'
    | 'notificationDeliveryLog';
  entityId: string;
  summary: string;
  actorUid: string;
  actorName: string;
  actorRole: string;
  createdAt?: Timestamp;
}

export type KbVisibility = 'public' | 'member_approved' | 'restricted';
export type KbApprovalStatus = 'draft' | 'approved' | 'archived';
export type KbCategory =
  | 'general'
  | 'governance'
  | 'contributions'
  | 'loans'
  | 'meetings'
  | 'portal_guide'
  | 'faq';
export type KbSourceType = 'text' | 'pdf';

export interface KbDocumentRecord {
  id?: string;
  title: string;
  category: KbCategory;
  approvalStatus: KbApprovalStatus;
  dateApproved: string;
  version: number;
  visibility: KbVisibility;
  sourceType: KbSourceType;
  fileName: string;
  summary: string;
  rawText: string;
  chunkCount: number;
  createdByUid: string;
  createdByName: string;
  approvedByUid: string;
  approvedByName: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface KbChunkRecord {
  id?: string;
  docId: string;
  docTitle: string;
  sectionTitle: string;
  category: KbCategory;
  visibility: KbVisibility;
  approvalStatus: KbApprovalStatus;
  version: number;
  chunkIndex: number;
  content: string;
  keywords: string;
  updatedAt?: Timestamp;
}

export interface SavaFeedbackRecord {
  id?: string;
  rating: 'helpful' | 'not_helpful';
  questionSummary: string;
  responseExcerpt: string;
  citedDocs: string;
  routedContact: string;
  callerRole: string;
  callerUid: string;
  resolvedByOfficial: boolean;
  createdAt?: Timestamp;
}

export const SCHEMA_LIMITS = {
  DISPLAY_NAME_MIN: 2,
  DISPLAY_NAME_MAX: 80,
  MEMBER_CODE_MAX: 24,
  DATE_MAX: 20,
  EMAIL_MAX: 160,
  PHONE_MAX: 32,
  NEXT_OF_KIN_MAX: 120,
  TITLE_MIN: 3,
  TITLE_MAX: 140,
  VENUE_MAX: 140,
  AGENDA_MAX: 2000,
  DISCUSSION_MAX: 4000,
  RESOLUTIONS_MAX: 2000,
  AOB_MAX: 1500,
  FORMATTED_DOC_MAX: 8000,
  NOTE_MAX: 300,
  REF_MAX: 64,
  RECEIPT_MAX: 40,
  BODY_MAX: 2000,
  AUDIT_SUMMARY_MAX: 400,
  KB_FILE_NAME_MAX: 160,
  KB_SUMMARY_MAX: 400,
  KB_RAW_TEXT_MAX: 24000,
  KB_SECTION_MAX: 140,
  KB_CHUNK_CONTENT_MAX: 1500,
  KB_KEYWORDS_MAX: 500,
  FEEDBACK_QUESTION_MAX: 300,
  FEEDBACK_RESPONSE_MAX: 400,
  PAYMENT_NOTES_MAX: 300,
  PAYMENT_REJECTION_MAX: 300,
  MPESA_CODE_MAX: 40,
  RAW_SUMMARY_MAX: 300,
  APOLOGY_REASON_MAX: 300,
} as const;

export type PaymentCategory = 'contribution' | 'fine' | 'loan_repayment' | 'other';
export type PaymentCategoryId =
  | 'WEEKLY_CONTRIBUTION'
  | 'MEETING_PENALTY'
  | 'LOAN_REPAYMENT'
  | 'OTHER_GROUP_PAYMENT';
export type PaymentProviderId = 'assisted_ussd_ally_member' | 'safaricom_daraja_stk';
export type UssdSessionStatus =
  | 'not_started'
  | 'ussd_triggered'
  | 'request_received'
  | 'preparing_ussd'
  | 'waiting_mpesa_confirmation'
  | 'payment_confirmed'
  | 'member_confirmed'
  | 'cancelled'
  | 'failed'
  | 'timed_out';
export type ReconciliationStatus =
  | 'pending'
  | 'sms_detected'
  | 'matched_needs_review'
  | 'verified_posted'
  | 'rejected'
  | 'expired';
export type PaymentRequestSource = 'website' | 'ally_member';
export type PaymentRequestStatus =
  | 'initiated'
  | 'awaiting_verification'
  | 'under_review'
  | 'verified'
  | 'rejected'
  | 'cancelled';
export type PaymentSimSlot = 0 | 1 | 2;

export interface PaymentRequestRecord {
  id?: string;
  memberUid: string;
  memberName: string;
  memberCode: string;
  category: PaymentCategory;
  categoryId?: PaymentCategoryId;
  categoryName?: string;
  amountKes: number;
  currency?: string;
  memberMpesaName?: string;
  targetAccount?: string;
  expiresAtIso?: string;
  schemaVersion?: string;
  paymentProvider?: PaymentProviderId;
  ussdStatus?: UssdSessionStatus;
  preparationNote?: string;
  requestCreatedAtIso?: string;
  reconciliationStatus?: ReconciliationStatus;
  notes: string;
  relatedEntityType: '' | 'loan' | 'attendance' | 'contribution';
  relatedEntityId: string;
  treasurerName: string;
  treasurerPhone: string;
  source: PaymentRequestSource;
  selectedSimSlot: PaymentSimSlot;
  status: PaymentRequestStatus;
  mpesaCode: string;
  rejectionReason: string;
  submittedAt?: Timestamp | null;
  verifiedByUid: string;
  verifiedByName: string;
  verifiedAt?: Timestamp | null;
  postedEntityType: string;
  postedEntityId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type StandardPaymentCategory =
  | 'Weekly Contribution'
  | 'Inattendance Penalty Fee'
  | 'Late Penalty Fee'
  | 'Full Loan Repayment'
  | 'Partial Loan Repayment';

export type StandardPaymentSource = 'website' | 'allymember_ussd';

export type StandardPaymentStatus =
  | 'pending_device'
  | 'received'
  | 'preparing'
  | 'awaiting_pin'
  | 'awaiting_sms_verification'
  | 'confirmed'
  | 'cancelled'
  | 'failed'
  | 'timed_out';

export interface PaymentConfigRecord {
  treasurerPhoneNumber: string;
  treasurerName?: string;
  defaultWeeklyContributionKes?: number;
  inattendancePenaltyKes?: number;
  latePenaltyKes?: number;
  updatedByUid?: string;
  updatedByName?: string;
  updatedAt?: Timestamp;
}

export interface StandardPaymentRequestRecord {
  id?: string;
  requestId: string;
  source: StandardPaymentSource;
  memberId: string;
  memberName: string;
  category: StandardPaymentCategory;
  amount: number;
  treasurerPhone: string;
  status: StandardPaymentStatus;
  treasurerName?: string;
  providerId?: PaymentProviderId;
  selectedSimSlot?: PaymentSimSlot;
  legacyRequestId?: string;
  notes?: string;
  preparationNote?: string;
  statusReason?: string;
  mpesaCode?: string;
  relatedEntityType?: '' | 'loan' | 'attendance' | 'contribution';
  relatedEntityId?: string;
  verifiedByUid?: string;
  verifiedByName?: string;
  verifiedAt?: Timestamp | null;
  postedEntityType?: string;
  postedEntityId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type TreasurerMatchingResult =
  | 'exact_match'
  | 'ambiguous_review'
  | 'unmatched'
  | 'duplicate_reference'
  | 'mismatch';

export type TreasurerProcessingStatus =
  | 'pending_review'
  | 'auto_eligible'
  | 'verified'
  | 'rejected'
  | 'duplicate_blocked';

export type TreasurerSubmissionSource = 'allies_treasurer' | 'website_sms_import';

export type TreasurerAllocationAccount =
  | 'contribution'
  | 'penalty_late'
  | 'penalty_absence'
  | 'loan_repayment'
  | 'group_growth'
  | 'individual_savings';

export type TreasurerAutoCategory =
  | 'contribution'
  | 'penalty_late'
  | 'penalty_absence'
  | 'unclassified_partial';

export interface TreasurerSubmissionRecord {
  id?: string;
  mpesaCode: string;
  senderName: string;
  senderPhone: string;
  amountKes: number;
  recipientPhone: string;
  recipientName: string;
  txDate: string;
  txTime: string;
  smsReceivedAtIso: string;
  rawSummary: string;
  autoCategory?: TreasurerAutoCategory;
  allocatedCategory?: TreasurerAllocationAccount;
  matchedRequestId: string;
  matchedMemberUid: string;
  matchedMemberName: string;
  matchingResult: TreasurerMatchingResult;
  matchingConfidence: number;
  matchingExplanation: string;
  candidateRequestIds: string[];
  processingStatus: TreasurerProcessingStatus;
  sourceApp: TreasurerSubmissionSource;
  sourceDeviceId: string;
  rejectionReason: string;
  verifiedByUid: string;
  verifiedByName: string;
  verifiedAt?: Timestamp | null;
  postedEntityType: string;
  postedEntityId: string;
  receiptNumber: string;
  submittedByUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type MeetingRsvpStatus = 'attending' | 'apology' | 'tentative';

export interface MeetingResponseRecord {
  id?: string;
  meetingId: string;
  meetingNumber: string;
  meetingDate: string;
  memberUid: string;
  memberName: string;
  memberCode: string;
  responseStatus: MeetingRsvpStatus;
  apologyReason: string;
  source: PaymentRequestSource;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type CreditScoreCategory =
  | 'Excellent'
  | 'Good'
  | 'Moderate'
  | 'High Risk'
  | 'Very High Risk';

export type SavaCoachingLanguage = 'en' | 'sw' | 'sheng';

export interface LoanAssessmentRecord {
  id?: string;
  userId: string;
  consentGranted: boolean;
  consentUpdatedAtIso?: string;
  consentMethod?: 'website' | 'ally_member' | 'revoked';
  cashflowStabilityScore: number;
  declaredIncomeBand?: string;
  monthlyObligationsKes?: number;
  notes?: string;
  smsCollectionStartDate?: string;
  analysisWindowMonths?: number;
  smsMonthsWithData?: number;
  smsTransactionCount6m?: number;
  processedTxHashes?: string[];
  mpesaMonthlyInflowKes?: number;
  externalDebtEstimatedKes?: number;
  averageNetMonthlyDisposableKes?: number;
  fulizaUsageCount6m?: number;
  fulizaRepaidOnTimeRatio?: number;
  hustlerFundRepaymentScore?: number;
  bankCashflowConsistencyScore?: number;
  savaCombinedLoanRating?: number;
  creditScoreOutOf100?: number;
  creditScoreCategory?: CreditScoreCategory;
  recommendedLoanLimitKes?: number;
  anniversaryUnlockDate?: string;
  preferredExplanationLanguage?: SavaCoachingLanguage;
  savaReasoningSummary?: string;
  lastSmsSyncAtIso?: string;
  sourceApp?: 'ally_member' | 'website';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export const DEFAULT_GROUP_CONFIG: Omit<GroupConfig, 'updatedByUid' | 'updatedByName' | 'updatedAt'> = {
  weeklyContributionKes: 200,
  growthPercentage: 25,
  savingsPercentage: 75,
  loanEligibilityMonths: 12,
  absencePenaltyKes: 100,
  latePenaltyKes: 50,
  meetingDay: 'Monday',
  meetingTime: '9:10 PM EAT',
  mshwariNote:
    'M-Shwari serves as the temporary savings-storage account. Balances shown are manually recorded by the Treasurer and reconciled separately from member entitlement ledgers.',
  loanInterestConfigured: true,
  loanInterestRatePercent: 3,
  loanInterestPolicyNote:
    'DRAFT / Operational Default (Pending Formal Approval): 3% per month simple reducing balance on remaining principal. Approved Oct 26, 2026 policy directs loan interest to Group Growth.',
  groupStartDate: '2027-01-04',
  provisionalLoanSavingsMultiplier: 1,
  formallyApprovedLoanCeilingKes: 0,
  loanCalculationMethod: '3% per month simple reducing balance (draft operational default)',
  loanActivationDateIso: '2027-10-26',
  loanActivationChangeReason: '',
  mondayMeetLink: '',
};

// -----------------------------------------------------------------------------
// Success Allies Connect (Video Conferencing, Consent, Recording & SAVA Minutes)
// -----------------------------------------------------------------------------

export type ConnectMeetingStatus = 'scheduled' | 'live' | 'ended' | 'cancelled';
export type ConnectAdmissionMode = 'approved_members' | 'chairperson_approval';
export type ConnectConsentDecision = 'pending' | 'granted' | 'declined' | 'withdrawn';
export type ConnectRecordingStatus = 'starting' | 'recording' | 'completed' | 'failed' | 'deleted';

export interface ConnectMeetingRecord {
  id?: string;
  meetingId: string;
  roomName: string;
  joinUrl: string;
  title: string;
  description: string;
  agenda: string;
  scheduledDate: string;
  startTime: string;
  expectedDurationMinutes: number;
  status: ConnectMeetingStatus;
  admissionMode: ConnectAdmissionMode;
  allowMemberScreenShare: boolean;
  secretaryCanRecord: boolean;
  allowedPresenterUids: string[];
  admittedUids: string[];
  activeRecordingId: string;
  recordingActive: boolean;
  recordingCount: number;
  minutesGenerated: boolean;
  linkedMinutesId: string;
  linkedGroupMeetingId?: string;
  createdByUid: string;
  createdByName: string;
  createdByRole: string;
  createdAtIso: string;
  startedAtIso: string;
  endedAtIso: string;
  endedByUid: string;
  endedByName: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ConnectParticipantRecord {
  id?: string;
  meetingId: string;
  memberUid: string;
  memberName: string;
  memberCode: string;
  role: string;
  isConnected: boolean;
  audioEnabled: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
  waitingAdmission: boolean;
  admitted: boolean;
  lastJoinedAtIso: string;
  lastLeftAtIso: string;
  reconnectCount: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ConnectAttendanceRecord {
  id?: string;
  meetingId: string;
  meetingTitle: string;
  meetingDate: string;
  memberUid: string;
  memberName: string;
  memberCode: string;
  memberRole: string;
  firstJoinedAtIso: string;
  lastJoinedAtIso: string;
  lastLeftAtIso: string;
  totalDurationSeconds: number;
  sessionCount: number;
  status: 'in_meeting' | 'left' | 'completed';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ConnectConsentRecord {
  id?: string;
  meetingId: string;
  memberUid: string;
  memberName: string;
  recordingConsent: ConnectConsentDecision;
  aiTranscriptionConsent: ConnectConsentDecision;
  consentUpdatedAtIso: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ConnectChatMessageRecord {
  id?: string;
  meetingId: string;
  senderUid: string;
  senderName: string;
  senderRole: string;
  message: string;
  messageType: 'text' | 'system' | 'agenda_note';
  sentAtIso: string;
  createdAt?: Timestamp;
}

export interface ConnectRecordingRecord {
  id?: string;
  recordingId: string;
  meetingId: string;
  meetingTitle: string;
  roomName: string;
  egressId: string;
  storageBucket: string;
  storageKey: string;
  format: string;
  status: ConnectRecordingStatus;
  durationSeconds: number;
  fileSizeBytes: number;
  startedByUid: string;
  startedByName: string;
  startedAtIso: string;
  endedAtIso: string;
  consentedMemberUids: string[];
  deletedByUid: string;
  deletedAtIso: string;
  deleteReason: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ConnectTranscriptRecord {
  id?: string;
  meetingId: string;
  meetingTitle: string;
  transcriptText: string;
  source: 'secretary_upload' | 'browser_captions' | 'post_meeting_notes';
  aiConsentVerified: boolean;
  submittedByUid: string;
  submittedByName: string;
  savaModelUsed: string;
  generatedMinutesDraft: string;
  linkedMinutesId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ConnectStorageSummary {
  usedBytes: number;
  quotaBytes: number;
  quotaMb: number;
  recordingCount: number;
  warningLevel: 'ok' | 'warning' | 'critical';
}

export interface ConnectReadinessStatus {
  livekitConfigured: boolean;
  egressStorageConfigured: boolean;
  geminiConfigured: boolean;
  missingRequirements: string[];
  storage: ConnectStorageSummary;
}

export interface ConnectSavaMinutesDraft {
  meetingSummary: string;
  agendaItemsCovered: string;
  confirmedDecisions: string;
  suggestedActions: string;
  aobAndClosing: string;
  formattedMinutesText: string;
  verifiedAttendeesCount: number;
  resolvedAgenda?: string;
  absentWithApologyCount?: number;
  absentWithoutApologyCount?: number;
  openingPrayerBy?: string;
  closingPrayerBy?: string;
  memberActivities?: string[];
  meetingCode?: string;
}

// =============================================================================
// Comprehensive Financial Management Upgrade Types
// (Website + Ally Treasurer Command Queue Contract)
// =============================================================================

export type ReversalRequestStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'PROCESSING'
  | 'REFUNDED'
  | 'FAILED';

export type GovernanceDecisionStatus = 'pending' | 'approved' | 'rejected';

export interface ReversalDecisionRecord {
  status: GovernanceDecisionStatus;
  uid: string;
  name: string;
  role: string;
  note: string;
  decidedAtIso: string;
}

export type ReversalOriginalEntityType = 'contribution' | 'transaction' | 'payment_request';

export interface ReversalRequestRecord {
  id?: string;
  reversalId: string;
  memberUid: string;
  memberName: string;
  memberCode: string;
  originalEntityType: ReversalOriginalEntityType;
  originalEntityId: string;
  originalTxRef: string;
  originalAmountKes: number;
  originalCategory: string;
  originalDate: string;
  reason: string; // Mandatory, 1..150 characters
  status: ReversalRequestStatus;
  treasurerDecision: ReversalDecisionRecord;
  chairpersonDecision: ReversalDecisionRecord;
  rejectionReason: string;
  authorizationId: string;
  commandId: string;
  linkedRefundTxId: string;
  refundMpesaCode: string;
  refundRecipientPhone: string;
  failureReason: string;
  decisionHistorySummary: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type TreasuryAccountId = 'mpesa_main' | 'mshwari_savings';

export type TreasuryInquiryStatus = 'unverified' | 'confirmed' | 'failed' | 'pending';

export interface TreasuryAccountRecord {
  id?: string;
  accountId: TreasuryAccountId;
  accountLabel: string;
  confirmedBalanceKes: number;
  hasConfirmedBalance: boolean;
  source: string;
  lastConfirmedAtIso: string;
  confirmedByUid: string;
  confirmedByName: string;
  lastInquiryStatus: TreasuryInquiryStatus;
  lastWarning: string;
  lastCommandId: string;
  lastMpesaCode: string;
  updatedAt?: Timestamp;
}

export type TreasuryCommandType =
  | 'DEPOSIT_TO_MSHWARI'
  | 'CHECK_MSHWARI_BALANCE'
  | 'WITHDRAW_FROM_MSHWARI'
  | 'REFUND_MEMBER'
  | 'DISBURSE_SAVINGS'
  | 'DISBURSE_LOAN';

export type TreasuryCommandStatus =
  | 'CREATED'
  | 'AWAITING_APPROVAL'
  | 'APPROVED'
  | 'QUEUED'
  | 'RECEIVED_BY_DEVICE'
  | 'PROCESSING'
  | 'AWAITING_PIN'
  | 'AWAITING_CONFIRMATION'
  | 'COMPLETED'
  | 'FAILED'
  | 'EXPIRED'
  | 'CANCELLED';

export interface TreasuryCommandRecord {
  id?: string;
  commandId: string;
  commandType: TreasuryCommandType;
  status: TreasuryCommandStatus;
  amountKes: number;
  recipientUid: string;
  recipientName: string;
  recipientPhone: string;
  purpose: string;
  authorizationId: string;
  requestedByUid: string;
  requestedByName: string;
  requestedByRole: string;
  chairpersonDecision: ReversalDecisionRecord;
  secretaryDecision: ReversalDecisionRecord;
  requiresDualApproval: boolean;
  expiresAtIso: string;
  deviceAckAtIso: string;
  deviceIdLabel: string;
  verifiedMpesaCode: string;
  reportedBalanceKes: number;
  linkedEntityType: string;
  linkedEntityId: string;
  linkedBatchId: string;
  linkedTxId: string;
  failureReason: string;
  reviewNote: string;
  sequenceIndex?: number;
  delayAfterPrevSeconds?: number;
  scheduledAtIso?: string;
  phoneVerifiedByTreasurer?: boolean;
  phoneVerifiedAtIso?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type DisbursementBatchType = 'savings' | 'loan';
export type DisbursementDistributionMode = 'equal' | 'individual' | 'approved_loan';
export type DisbursementItemStatus =
  | 'PENDING'
  | 'AWAITING_APPROVAL'
  | 'PROCESSING'
  | 'DISBURSED'
  | 'COMPLETED'
  | 'REJECTED'
  | 'FAILED';

export interface DisbursementBatchRecord {
  id?: string;
  batchId: string;
  batchType: DisbursementBatchType;
  distributionMode: DisbursementDistributionMode;
  title: string;
  totalAmountKes: number;
  recipientCount: number;
  availableFundsSnapshotKes: number;
  authorizationId: string;
  authorizationNote: string;
  status: DisbursementItemStatus;
  createdByUid: string;
  createdByName: string;
  chairpersonDecision: ReversalDecisionRecord;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface DisbursementItemRecord {
  id?: string;
  itemId: string;
  batchId: string;
  batchType: DisbursementBatchType;
  memberUid: string;
  memberName: string;
  memberCode: string;
  recipientPhone: string;
  amountKes: number;
  loanId: string;
  commandId: string;
  status: DisbursementItemStatus;
  verifiedMpesaCode: string;
  linkedTxId: string;
  failureReason: string;
  reviewedByUid: string;
  reviewedByName: string;
  sequenceIndex?: number;
  delayAfterPrevSeconds?: number;
  scheduledAtIso?: string;
  phoneVerifiedByTreasurer?: boolean;
  phoneVerifiedAtIso?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type FinancialReconciliationStatus =
  | 'BALANCED'
  | 'DISCREPANCY'
  | 'UNVERIFIED_EXTERNAL';

export interface ReconciliationSnapshotRecord {
  id?: string;
  snapshotId: string;
  asOfDate: string;
  internalMemberContributionsKes: number;
  internalMemberSavingsKes: number;
  internalGroupGrowthKes: number;
  internalVerifiedDepositsKes: number;
  internalVerifiedWithdrawalsKes: number;
  internalRefundsKes: number;
  internalLoanDisbursementsKes: number;
  internalSavingsDisbursementsKes: number;
  expectedExternalTotalKes: number;
  confirmedMpesaBalanceKes: number;
  confirmedMshwariBalanceKes: number;
  actualConfirmedTotalKes: number;
  differenceKes: number;
  hasConfirmedExternal: boolean;
  status: FinancialReconciliationStatus;
  note: string;
  recordedByUid: string;
  recordedByName: string;
  createdAt?: Timestamp;
}

export interface StoredAgendaRecord {
  id?: string;
  agendaId: string;
  meetingNumber: string;
  date: string;
  startEatTime: string;
  title: string;
  phaseLabel: string;
  agendaPoints: string[];
  expectedDecisionOutput: string;
  isCustom?: boolean;
  updatedByUid: string;
  updatedByName: string;
  updatedAtIso?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}
