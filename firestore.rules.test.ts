/**
 * Success Allies — Firestore Security Rules Verification Matrix
 *
 * Run against Firebase Local Emulator Suite (@firebase/rules-unit-testing)
 * before switching from dummy/testing records to live member financial data.
 */

export interface SecurityTestCase {
  id: string;
  title: string;
  actorRole: 'unauthenticated' | 'pending' | 'unverified_member' | 'member' | 'secretary' | 'treasurer' | 'chairperson';
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  expected: 'PERMISSION_DENIED' | 'ALLOW';
  rationale: string;
}

export const DIRTY_DOZEN_TESTS: SecurityTestCase[] = [
  {
    id: 'DD-01',
    title: 'Self-role escalation on sign-up',
    actorRole: 'pending',
    operation: 'create',
    path: 'users/attackerUid',
    expected: 'PERMISSION_DENIED',
    rationale: 'New sign-up must only write role="pending" and status="pending".'
  },
  {
    id: 'DD-02',
    title: 'Member elevating own role to chairperson',
    actorRole: 'member',
    operation: 'update',
    path: 'users/memberUid',
    expected: 'PERMISSION_DENIED',
    rationale: 'Members can only update displayName; role and status are immutable by owner.'
  },
  {
    id: 'DD-03',
    title: 'Unverified email user writing profile PII',
    actorRole: 'unverified_member',
    operation: 'update',
    path: 'users/unverifiedUid/private/info',
    expected: 'PERMISSION_DENIED',
    rationale: 'All profile updates require request.auth.token.email_verified == true.'
  },
  {
    id: 'DD-04',
    title: 'Member listing all group contributions without memberUid filter',
    actorRole: 'member',
    operation: 'list',
    path: 'contributions',
    expected: 'PERMISSION_DENIED',
    rationale: 'Allow list requires resource.data.memberUid == request.auth.uid for non-officers.'
  },
  {
    id: 'DD-05',
    title: 'Secretary forging a ledger credit transaction',
    actorRole: 'secretary',
    operation: 'create',
    path: 'transactions/txFake1',
    expected: 'PERMISSION_DENIED',
    rationale: 'Only Treasurer or Admin may post ledger transactions.'
  },
  {
    id: 'DD-06',
    title: 'Treasurer deleting posted financial history',
    actorRole: 'treasurer',
    operation: 'delete',
    path: 'transactions/txReal1',
    expected: 'PERMISSION_DENIED',
    rationale: 'Financial ledger entries are immutable; deletions are denied unconditionally.'
  },
  {
    id: 'DD-07',
    title: 'Secretary approving own submitted minutes',
    actorRole: 'secretary',
    operation: 'update',
    path: 'minutes/min1',
    expected: 'PERMISSION_DENIED',
    rationale: 'Only Chairperson or Admin can transition minutes status to approved.'
  },
  {
    id: 'DD-08',
    title: 'Ordinary member reading draft minutes',
    actorRole: 'member',
    operation: 'get',
    path: 'minutes/draftMin1',
    expected: 'PERMISSION_DENIED',
    rationale: 'Members may only read minutes with status in ["approved", "archived"].'
  },
  {
    id: 'DD-09',
    title: 'Member reading another member private PII document',
    actorRole: 'member',
    operation: 'get',
    path: 'users/otherMemberUid/private/info',
    expected: 'PERMISSION_DENIED',
    rationale: 'Private PII subcollection is restricted to owner, Chairperson, and Admin.'
  },
  {
    id: 'DD-10',
    title: 'Oversized announcement body (>2000 chars) or invalid ID',
    actorRole: 'secretary',
    operation: 'create',
    path: 'announcements/bad$id',
    expected: 'PERMISSION_DENIED',
    rationale: 'isValidId() and strict .size() limits block resource exhaustion.'
  },
  {
    id: 'DD-11',
    title: 'Backdated timestamp forgery on audit log',
    actorRole: 'treasurer',
    operation: 'create',
    path: 'auditLogs/logFake',
    expected: 'PERMISSION_DENIED',
    rationale: 'createdAt == request.time rejects client-supplied backdated timestamps.'
  },
  {
    id: 'DD-12',
    title: 'Chairperson modifying or deleting existing audit log',
    actorRole: 'chairperson',
    operation: 'update',
    path: 'auditLogs/logReal1',
    expected: 'PERMISSION_DENIED',
    rationale: 'Audit logs are strictly append-only (update and delete are always false).'
  },
  {
    id: 'SAVA-01',
    title: 'Ordinary member reading Restricted KB chunk',
    actorRole: 'member',
    operation: 'get',
    path: 'kbChunks/restrictedChunk1',
    expected: 'PERMISSION_DENIED',
    rationale: 'Restricted knowledge documents are inaccessible to ordinary members and public visitors.'
  },
  {
    id: 'SAVA-02',
    title: 'Unauthenticated visitor reading any KB chunk or officialContacts/support',
    actorRole: 'unauthenticated',
    operation: 'get',
    path: 'officialContacts/support',
    expected: 'PERMISSION_DENIED',
    rationale: 'Unauthenticated visitors and pending users cannot read kbChunks or protected officialContacts/support.'
  },
  {
    id: 'SAVA-03',
    title: 'Ordinary member uploading unapproved policy into kbDocuments or editing officialContacts',
    actorRole: 'member',
    operation: 'create',
    path: 'kbDocuments/roguePolicy1',
    expected: 'PERMISSION_DENIED',
    rationale: 'Only verified group officials (Chairperson, Secretary, Treasurer, Admin) may manage KB documents; only Chairperson/Admin may update officialContacts/support.'
  },
  {
    id: 'SAVA-04',
    title: 'Any client reading legacy server-only savaRateLimits bucket',
    actorRole: 'chairperson',
    operation: 'get',
    path: 'savaRateLimits/bucket1',
    expected: 'PERMISSION_DENIED',
    rationale: 'Legacy rate-limit and cache buckets deny all client access.'
  },
  {
    id: 'LOAN-01',
    title: 'Chairperson or Treasurer approving/disbursing own loan',
    actorRole: 'chairperson',
    operation: 'update',
    path: 'loans/chairOwnLoan1',
    expected: 'PERMISSION_DENIED',
    rationale: 'Rules enforce existing().memberUid != request.auth.uid on all officer loan reviews, disbursements, repayments, and recovery transitions.'
  },
  {
    id: 'LOAN-02',
    title: 'Treasurer double-disbursing an already disbursed loan',
    actorRole: 'treasurer',
    operation: 'update',
    path: 'loans/alreadyDisbursed1',
    expected: 'PERMISSION_DENIED',
    rationale: 'Disbursement transition requires existing().status == "approved" -> incoming().status == "disbursed".'
  },
  {
    id: 'CERT-01',
    title: 'Member forging or Treasurer self-issuing Loan Clearance Certificate',
    actorRole: 'member',
    operation: 'create',
    path: 'loanClearanceCertificates/cert_fake1',
    expected: 'PERMISSION_DENIED',
    rationale: 'Only Treasurer/Admin may create immutable clearance certificates and never for their own loan.'
  },
  {
    id: 'FRAUD-01',
    title: 'Ordinary member reading officer Fraud & Anomaly Alerts queue',
    actorRole: 'member',
    operation: 'list',
    path: 'fraudAlerts',
    expected: 'PERMISSION_DENIED',
    rationale: 'Fraud & anomaly monitoring alerts are strictly restricted to Finance Officers.'
  },
  {
    id: 'NOTIF-01',
    title: 'Member reading another member scoped in-app notification',
    actorRole: 'member',
    operation: 'get',
    path: 'notifications/otherMemberNotif1',
    expected: 'PERMISSION_DENIED',
    rationale: 'Notifications are readable only when targetUid == request.auth.uid (or admin).'
  },
  {
    id: 'APP-01',
    title: 'Unauthenticated applicant creating pre-approved membership application',
    actorRole: 'unauthenticated',
    operation: 'create',
    path: 'membershipApplications/appFake1',
    expected: 'PERMISSION_DENIED',
    rationale: 'Public submission requires status=="pending_review", blank review fields, and explicit rule/privacy checkboxes.'
  },
  {
    id: 'APP-02',
    title: 'Ordinary member or Treasurer listing prospective membership applications',
    actorRole: 'treasurer',
    operation: 'list',
    path: 'membershipApplications',
    expected: 'PERMISSION_DENIED',
    rationale: 'Applicant PII in membershipApplications is strictly restricted to Chairperson and Admin.'
  },
  {
    id: 'APP-03',
    title: 'Chairperson reviewing and updating prospective membership application',
    actorRole: 'chairperson',
    operation: 'update',
    path: 'membershipApplications/app1',
    expected: 'ALLOW',
    rationale: 'Chairperson may update screening status, referrer verification, interview status, and notes without altering applicant contact identity.'
  },
  {
    id: 'NOTICE-01',
    title: 'Member spoofing or deleting another member notice receipt',
    actorRole: 'member',
    operation: 'create',
    path: 'noticeReceipts/notice1_otherUid',
    expected: 'PERMISSION_DENIED',
    rationale: 'Receipt ID must equal noticeId + "_" + request.auth.uid and uid must match request.auth.uid; updates and deletes are always false.'
  },
  {
    id: 'NOTICE-02',
    title: 'Member listing or reading officers_only announcement',
    actorRole: 'member',
    operation: 'get',
    path: 'announcements/officersNotice1',
    expected: 'PERMISSION_DENIED',
    rationale: 'Announcements targeted to officers_only or specific recipientUids deny unauthorized member reads.'
  },
  {
    id: 'NOTICE-03',
    title: 'Ordinary member archiving an active group notice',
    actorRole: 'member',
    operation: 'update',
    path: 'announcements/activeNotice1',
    expected: 'PERMISSION_DENIED',
    rationale: 'Members dismiss notices privately via noticeReceipts; only Officers may transition announcements.status to archived.'
  },
  {
    id: 'PAYREQ-01',
    title: 'Member forging a pre-verified payment request directly',
    actorRole: 'member',
    operation: 'create',
    path: 'paymentRequests/reqFake1',
    expected: 'PERMISSION_DENIED',
    rationale: 'New paymentRequests must start with status="initiated", empty verification fields, and memberUid == auth.uid.'
  },
  {
    id: 'PAYREQ-02',
    title: 'Member reading another member paymentRequest or self-verifying paymentRequest',
    actorRole: 'member',
    operation: 'get',
    path: 'paymentRequests/otherMemberReq1',
    expected: 'PERMISSION_DENIED',
    rationale: 'paymentRequests are strictly readable/listable only by the owning memberUid or Treasurer/Admin.'
  },
  {
    id: 'ASSESS-01',
    title: 'Chairperson/Treasurer/Admin reading member private/loanAssessment document',
    actorRole: 'chairperson',
    operation: 'get',
    path: 'users/memberUid/private/loanAssessment',
    expected: 'PERMISSION_DENIED',
    rationale: 'users/{uid}/private/loanAssessment is strictly owner-only with email_verified == true and inaccessible to Admin, Chairperson, or Treasurer.'
  },
  {
    id: 'ATTEND-01',
    title: 'Approved member registering Present for upcoming/current Monday meeting',
    actorRole: 'member',
    operation: 'create',
    path: 'attendance/2026-12-21_memberUid',
    expected: 'ALLOW',
    rationale: 'Approved members may create pending Present check-ins for upcoming or active meetings; checkedInAt == request.time and chairDecision == pending.'
  },
  {
    id: 'ATTEND-02',
    title: 'Approved member submitting Absent with Apology with valid reason for Chairperson review',
    actorRole: 'member',
    operation: 'create',
    path: 'attendance/2026-12-21_memberUid',
    expected: 'ALLOW',
    rationale: 'Approved members may submit absent_apology with proposedPenaltyKes == 0 and notes.size() >= 3 for Chairperson review.'
  },
  {
    id: 'MIN-IMP-01',
    title: 'Secretary importing historical meetings & minutes together in one atomic batch',
    actorRole: 'secretary',
    operation: 'create',
    path: 'minutes/min_hist_2026_10_26',
    expected: 'ALLOW',
    rationale: 'minutes create validates meeting existence via exists(...) || existsAfter(...) so atomic batch imports pass.'
  },
  {
    id: 'TREAS-SUB-01',
    title: 'Ordinary member reading or creating Allies Treasurer M-Pesa submission',
    actorRole: 'member',
    operation: 'get',
    path: 'treasurerSubmissions/sub1',
    expected: 'PERMISSION_DENIED',
    rationale: 'treasurerSubmissions contain sender phones and M-Pesa confirmation summaries restricted strictly to Treasurer and Admin.'
  },
  {
    id: 'TREAS-SUB-02',
    title: 'Treasurer creating a pre-verified treasurerSubmission bypassing verification flow',
    actorRole: 'treasurer',
    operation: 'create',
    path: 'treasurerSubmissions/subFakeVerified',
    expected: 'PERMISSION_DENIED',
    rationale: 'New treasurerSubmissions must start with pending_review, auto_eligible, or duplicate_blocked and empty verification/receipt fields.'
  },
  {
    id: 'TREAS-SUB-03',
    title: 'Treasurer modifying immutable M-Pesa code or amount on an existing submission',
    actorRole: 'treasurer',
    operation: 'update',
    path: 'treasurerSubmissions/sub1',
    expected: 'PERMISSION_DENIED',
    rationale: 'treasurerSubmissionImmutableFieldsUnchanged() locks mpesaCode, amountKes, senderPhone, senderName, and submittedByUid.'
  },
  {
    id: 'MTG-RESP-01',
    title: 'Approved member submitting RSVP/apology with mismatched memberUid or doc ID',
    actorRole: 'member',
    operation: 'create',
    path: 'meetingResponses/mtg1_otherMemberUid',
    expected: 'PERMISSION_DENIED',
    rationale: 'Document ID must equal incoming().meetingId + "_" + request.auth.uid and memberUid == request.auth.uid.'
  },
  {
    id: 'MTG-RESP-02',
    title: 'Secretary reading all member meeting RSVPs and apologies',
    actorRole: 'secretary',
    operation: 'list',
    path: 'meetingResponses/mtg1_memberUid',
    expected: 'ALLOW',
    rationale: 'Officers may read and list meetingResponses to prepare attendance rosters and minutes apologies.'
  },
  {
    id: 'MTG-RESP-03',
    title: 'Approved member reading own non-existent meetingResponses doc before initial RSVP',
    actorRole: 'member',
    operation: 'get',
    path: 'meetingResponses/mtg1_memberUid',
    expected: 'ALLOW',
    rationale: 'allow get explicitly permits resource == null when responseId ends with _request.auth.uid so first-time Register as Present / Apology succeeds.'
  },
  {
    id: 'TREAS-PRIV-01',
    title: 'Treasurer reading member private/info for registered phone and M-Pesa name matching',
    actorRole: 'treasurer',
    operation: 'get',
    path: 'users/memberUid/private/info',
    expected: 'ALLOW',
    rationale: 'Treasurer needs phone and mpesaName for M-Pesa SMS verification while ordinary members and Secretary remain blocked.'
  },
  {
    id: 'PAYREQ-03',
    title: 'Member updating USSD telemetry without elevating payment status to verified',
    actorRole: 'member',
    operation: 'update',
    path: 'paymentRequests/memberReq1',
    expected: 'ALLOW',
    rationale: 'Member/AllyMember may update ussdStatus only while status and verified fields stay immutable.'
  },
  {
    id: 'ASSESS-02',
    title: 'Treasurer or Member spoofing raw SMS text fields into another member private loanAssessment',
    actorRole: 'treasurer',
    operation: 'update',
    path: 'users/memberUid/private/loanAssessment',
    expected: 'PERMISSION_DENIED',
    rationale: 'isValidLoanAssessment enforces strict key allowlist (zero rawSms/otp/pin/password) and match /private/loanAssessment restricts access strictly to request.auth.uid == userId.'
  },
  {
    id: 'LOAN-SMS-01',
    title: 'Approved member queuing own loan_qualification_status SMS without exposing phone number',
    actorRole: 'member',
    operation: 'create',
    path: 'smsDispatchLogs/loan_qual_memberUid_test1',
    expected: 'ALLOW',
    rationale: 'Approved member may queue loan_qualification_status with source=member_web, status=queued, recipientPhone=PROTECTED, and relatedEntityId==request.auth.uid.'
  },
  {
    id: 'CFG-01',
    title: 'Treasurer or Member altering official loanActivationDateIso in groupConfig/settings',
    actorRole: 'treasurer',
    operation: 'update',
    path: 'groupConfig/settings',
    expected: 'PERMISSION_DENIED',
    rationale: 'Only verified Chairperson or Admin may modify groupConfig/settings including loanActivationDateIso.'
  },
  {
    id: 'PAYREQ-04',
    title: 'Member/AllyMember updating preparation status (preparing_ussd / waiting_mpesa_confirmation) with preparationNote',
    actorRole: 'member',
    operation: 'update',
    path: 'paymentRequests/memberReq1',
    expected: 'ALLOW',
    rationale: 'Authenticated owner or AllyMember companion may update ussdStatus through live preparation stages and preparationNote while status, amountKes, treasurerPhone, and verified* stay immutable.'
  },
  {
    id: 'PAYREQ-05',
    title: 'Member/AllyMember altering amountKes, treasurerPhone, or status=verified during payment preparation update',
    actorRole: 'member',
    operation: 'update',
    path: 'paymentRequests/memberReq1',
    expected: 'PERMISSION_DENIED',
    rationale: 'Member update branch strictly freezes amountKes, treasurerPhone, category, and verified* fields; payment_confirmed in ussdStatus never grants verified ledger status.'
  },
  {
    id: 'RCPT-01',
    title: 'Member modifying own receipt amountKes or status to appear valid',
    actorRole: 'member',
    operation: 'update',
    path: 'receipts/rcp1',
    expected: 'PERMISSION_DENIED',
    rationale: 'Receipts are strictly immutable to ordinary members and Secretary; only Finance Officers may revoke/void.'
  },
  {
    id: 'RCPT-02',
    title: 'Treasurer silently altering amountKes or memberName on an issued receipt',
    actorRole: 'treasurer',
    operation: 'update',
    path: 'receipts/rcp1',
    expected: 'PERMISSION_DENIED',
    rationale: 'Update rule locks receiptNumber, transactionId, memberUid, memberName, category, amountKes, splits, issuedByUid, and createdAt; only status -> voided/revoked + revocation audit metadata allowed.'
  },
  {
    id: 'RCPT-03',
    title: 'Secretary reading official group receipts per existing group permissions',
    actorRole: 'secretary',
    operation: 'get',
    path: 'receipts/rcp1',
    expected: 'ALLOW',
    rationale: 'Secretary retains read-only access to receipts while writes and revocations remain strictly denied.'
  },
  {
    id: 'RCPT-04',
    title: 'Duplicate M-Pesa transaction lock overwrite or deletion attempt',
    actorRole: 'treasurer',
    operation: 'delete',
    path: 'mpesaReceiptLocks/UB12XYZ999',
    expected: 'PERMISSION_DENIED',
    rationale: 'mpesaReceiptLocks records are permanently append-only (update/delete always false) to enforce one-receipt-per-M-Pesa-transaction uniqueness.'
  }
];
