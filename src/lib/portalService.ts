import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentReference,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  filterCountedApprovedMembers,
  isExcludedDuplicateMemberAccount,
} from './memberVisibility';
import {
  DEFAULT_GROUP_CONFIG,
  SCHEMA_LIMITS,
  type AccountStatus,
  type AnnouncementCategory,
  type AnnouncementRecord,
  type AttendanceCheckInRecord,
  type AttendanceCheckInStatus,
  type AuditLogRecord,
  type ConnectMeetingRecord,
  type ContributionRecord,
  type DigitalReceipt,
  type DirectoryMember,
  type FraudAlertRecord,
  type FraudAlertStatus,
  type GroupConfig,
  type LedgerTransaction,
  type LoanAssessmentRecord,
  type LoanClearanceCertificateRecord,
  type LoanRecord,
  type MeetingRecord,
  type MeetingResponseRecord,
  type MeetingRsvpStatus,
  type MembershipApplicationRecord,
  type MembershipApplicationStatus,
  type MinutesRecord,
  type NoticeAudience,
  type NotificationCategory,
  type NotificationDeliveryChannel,
  type NotificationDeliveryLogRecord,
  type NotificationDeliverySourceApp,
  type NotificationDeliveryStatus,
  type SmsDispatchCategory,
  type SmsDispatchLogRecord,
  type SmsDispatchSource,
  type SmsDispatchStatus,
  type OfficialContactsSupportDoc,
  type PaymentCategory,
  type PaymentConfigRecord,
  type PaymentRequestRecord,
  type PaymentRequestSource,
  type PaymentSimSlot,
  type ReconciliationStatus,
  type RepaymentFrequency,
  type RepaymentRecord,
  type StandardPaymentCategory,
  type StandardPaymentRequestRecord,
  type StandardPaymentStatus,
  type TreasurerAllocationAccount,
  type TreasurerAutoCategory,
  type TreasurerLoanRecommendation,
  type TreasurerMatchingResult,
  type TreasurerProcessingStatus,
  type TreasurerSubmissionRecord,
  type TreasurerSubmissionSource,
  type UserAccount,
  type UserPrivateProfile,
  type UserRole,
  type CreditScoreCategory,
  type SavaCoachingLanguage,
  type PaymentProviderId,
  type UssdSessionStatus,
} from '../types/portal';
import {
  calculateContributionSplit,
  computeLoanLivePosition,
  evaluateLoanEligibility,
  formatKes,
  generateClearanceCertificateNumber,
  generateReceiptNumber,
  getTodayNairobiIso,
  OFFICIAL_LOAN_ACTIVATION_DATE_ISO,
  WAITING_PERIOD_POLICY_MESSAGE,
} from './accounting';
import {
  detectDoubleDisbursementAnomaly,
  detectDuplicateLoanApplicationAnomaly,
  detectDuplicateRepaymentRefAnomaly,
  detectLoanOverpaymentAttempt,
  makeAlertCode,
  type DetectedAnomalyPayload,
} from './fraudMonitor';
import {
  classifyIncomingMpesaAmount,
  findReusableOpenPaymentRequest,
  isDuplicateMpesaReferenceCode,
  PAYMENT_PATIENCE_NOTICE_DELAY_SEC,
  PAYMENT_PATIENCE_NOTICE_MESSAGE,
  resolvePaymentCategoryMetadata,
} from './integrationMatching';
import {
  getUpcomingMondayIsoDates,
  parseAndNormalizeGoogleMeetInput,
} from './attendanceSchedule';
import { generateNextMeetingCode } from './minutesGenerator';
import {
  normalizeMpesaRefForLock,
  notifyServerReceiptRevocation,
  requestServerIssuedReceipt,
  stampReceiptSecurityFields,
} from './receiptSecurity';
import {
  APPROVED_2027_MEETINGS,
  getApproved2027MeetingByDate,
  isScheduledMeetingMonday,
} from './fortnightly2027Calendar';
import {
  GROUP_ONE_YEAR_ANNIVERSARY_ISO,
  sanitizeAndMergeStructuredSmsMetrics,
  SMS_COLLECTION_START_ISO,
} from './loanScoringEngine';
import { buildLoanQualificationSmsText } from './savaSmsEngine';
import {
  mapStandardCategoryToLegacyCategory,
  PAYMENT_PREPARING_MESSAGE,
  validateAuthoritativePaymentInitiation,
} from './paymentProviders';
import { resolveOfficialTreasurerPhone } from './savaDirectory';

function clamp(val: string, max: number): string {
  return val.trim().slice(0, max);
}

function ensureSafeMemberName(name?: string | null): string {
  const cleaned = clamp(name || '', SCHEMA_LIMITS.DISPLAY_NAME_MAX);
  return cleaned.length >= 2 ? cleaned : 'Member';
}

function ensureSafeActorName(displayName?: string | null): string {
  const cleaned = clamp((displayName || '').trim(), SCHEMA_LIMITS.DISPLAY_NAME_MAX);
  return cleaned.length >= 2 ? cleaned : 'Treasurer';
}

const EXTERNAL_APP_LAUNCH_STORAGE_KEY = 'sa-external-app-launch-until-ms';
let externalAppLaunchUntilMs = 0;
let activeBackgroundPickerCount = 0;

function readStoredExternalAppLaunchUntilMs(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = window.sessionStorage?.getItem(EXTERNAL_APP_LAUNCH_STORAGE_KEY);
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function writeStoredExternalAppLaunchUntilMs(untilMs: number): void {
  if (typeof window === 'undefined') return;
  try {
    if (untilMs > Date.now()) {
      window.sessionStorage?.setItem(EXTERNAL_APP_LAUNCH_STORAGE_KEY, String(untilMs));
    } else {
      window.sessionStorage?.removeItem(EXTERNAL_APP_LAUNCH_STORAGE_KEY);
    }
  } catch {
    // Ignore storage failures in restricted contexts
  }
}

export function markExternalAppLaunchWindow(durationMs = 180_000): void {
  const nextUntil = Math.max(
    externalAppLaunchUntilMs,
    readStoredExternalAppLaunchUntilMs(),
    Date.now() + durationMs
  );
  externalAppLaunchUntilMs = nextUntil;
  writeStoredExternalAppLaunchUntilMs(nextUntil);
}

export function shortenExternalAppLaunchGrace(graceMs = 2_000): void {
  const currentUntil = Math.max(externalAppLaunchUntilMs, readStoredExternalAppLaunchUntilMs());
  const nextUntil = Math.min(currentUntil, Date.now() + graceMs);
  externalAppLaunchUntilMs = nextUntil;
  writeStoredExternalAppLaunchUntilMs(nextUntil);
}

export function clearExternalAppLaunchWindow(): void {
  externalAppLaunchUntilMs = 0;
  activeBackgroundPickerCount = 0;
  writeStoredExternalAppLaunchUntilMs(0);
}

export function beginBackgroundPickerActivity(minGraceMs = 600_000): void {
  activeBackgroundPickerCount += 1;
  markExternalAppLaunchWindow(minGraceMs);
}

export function endBackgroundPickerActivity(trailingGraceMs = 30_000): void {
  activeBackgroundPickerCount = Math.max(0, activeBackgroundPickerCount - 1);
  if (activeBackgroundPickerCount === 0) {
    shortenExternalAppLaunchGrace(Math.max(0, trailingGraceMs));
  }
}

export function isWithinExternalAppLaunchWindow(nowMs = Date.now()): boolean {
  if (activeBackgroundPickerCount > 0) return true;
  const effectiveUntil = Math.max(externalAppLaunchUntilMs, readStoredExternalAppLaunchUntilMs());
  if (effectiveUntil > externalAppLaunchUntilMs) {
    externalAppLaunchUntilMs = effectiveUntil;
  }
  return nowMs < effectiveUntil;
}

export function sanitizeProfilePictureUrl(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (/^https:\/\/.+/i.test(trimmed)) {
    return trimmed.slice(0, 1000);
  }
  if (/^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed.length <= 60_000 ? trimmed : '';
  }
  return '';
}

function makeAuditRef(): DocumentReference {
  return doc(collection(db, 'auditLogs'));
}

export function buildLoanApprovedMessage(principalKes: number, interestRatePercent: number): string {
  return `Congratulations! Your Success Allies loan application has been approved. Your approved principal is ${formatKes(principalKes)}, with an interest rate of ${interestRatePercent}% per month on the reducing outstanding balance. Your repayment schedule and due date are available in your Loans section. The Treasurer will contact you regarding disbursement.`;
}

export const LOAN_REJECTED_MESSAGE =
  'Your loan application was not approved at this time. Please review the assessment explanation or contact the Treasurer for clarification.';

export function getOfficerUidsFromDirectory(
  directory: DirectoryMember[],
  roles: Array<DirectoryMember['role']>
): Array<{ uid: string; role: DirectoryMember['role']; displayName: string }> {
  return directory.filter((m) => m.status === 'approved' && roles.includes(m.role));
}

export async function createNotificationDeliveryLog(
  params: Omit<NotificationDeliveryLogRecord, 'id' | 'createdAt' | 'updatedAt'> & {
    customLogId?: string;
  }
): Promise<string> {
  if (!params.memberUid || !params.triggeredByUid) return '';
  const safeCustom = params.customLogId
    ? params.customLogId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128)
    : '';
  const logRef = safeCustom
    ? doc(db, 'notificationDeliveryLogs', safeCustom)
    : doc(collection(db, 'notificationDeliveryLogs'));
  const nowIso = new Date().toISOString();
  try {
    await setDoc(logRef, {
      memberUid: clamp(params.memberUid, 128),
      memberName: clamp(params.memberName || 'Member', SCHEMA_LIMITS.DISPLAY_NAME_MAX) || 'Member',
      recipientPhone: clamp(params.recipientPhone || '', SCHEMA_LIMITS.PHONE_MAX),
      channel: params.channel,
      status: params.status,
      receiptNumber: clamp(params.receiptNumber || '', SCHEMA_LIMITS.RECEIPT_MAX),
      mpesaCode: clamp(params.mpesaCode || '', SCHEMA_LIMITS.MPESA_CODE_MAX),
      amountKes: Number.isFinite(params.amountKes) ? Math.max(0, Math.round(params.amountKes)) : 0,
      paymentCategory: clamp(params.paymentCategory || 'other', 40),
      title: clamp(params.title || 'Payment Alert', 140) || 'Payment Alert',
      messagePreview: clamp(params.messagePreview || 'Payment receipt alert', 600) || 'Payment receipt alert',
      providerName: clamp(params.providerName || 'Portal In-App Alert', 80) || 'Portal In-App Alert',
      externalMessageId: clamp(params.externalMessageId || '', 128),
      failureReason: clamp(params.failureReason || '', 300),
      notificationId: clamp(params.notificationId || '', 128),
      relatedEntityType: clamp(params.relatedEntityType || '', 40),
      relatedEntityId: clamp(params.relatedEntityId || '', 128),
      sourceApp: params.sourceApp || 'website',
      triggeredByUid: clamp(params.triggeredByUid, 128),
      triggeredByName: clamp(params.triggeredByName || 'System', SCHEMA_LIMITS.DISPLAY_NAME_MAX) || 'System',
      sentAtIso: clamp(params.sentAtIso || nowIso, 40),
      deliveredAtIso: clamp(params.deliveredAtIso || '', 40),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return logRef.id;
  } catch (err) {
    console.warn('Notification delivery log skipped:', err);
    return '';
  }
}

export async function updateNotificationDeliveryLogStatus(params: {
  logId: string;
  status: NotificationDeliveryStatus;
  recipientPhone?: string;
  providerName?: string;
  externalMessageId?: string;
  failureReason?: string;
  deliveredAtIso?: string;
}): Promise<void> {
  if (!params.logId) return;
  const payload: Record<string, unknown> = {
    status: params.status,
    updatedAt: serverTimestamp(),
  };
  if (params.recipientPhone !== undefined) {
    payload.recipientPhone = clamp(params.recipientPhone, SCHEMA_LIMITS.PHONE_MAX);
  }
  if (params.providerName !== undefined) {
    payload.providerName = clamp(params.providerName, 80) || 'Portal In-App Alert';
  }
  if (params.externalMessageId !== undefined) {
    payload.externalMessageId = clamp(params.externalMessageId, 128);
  }
  if (params.failureReason !== undefined) {
    payload.failureReason = clamp(params.failureReason, 300);
  }
  if (params.deliveredAtIso !== undefined) {
    payload.deliveredAtIso = clamp(params.deliveredAtIso, 40);
  } else if (params.status === 'delivered' || params.status === 'read') {
    payload.deliveredAtIso = new Date().toISOString();
  }
  try {
    await updateDoc(doc(db, 'notificationDeliveryLogs', params.logId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notificationDeliveryLogs/${params.logId}`);
  }
}

export async function fetchMemberPhonesForOfficer(
  memberUids: string[]
): Promise<Record<string, string>> {
  const unique = Array.from(new Set(memberUids.filter((u) => u && u !== 'GROUP')));
  const out: Record<string, string> = {};
  await Promise.all(
    unique.map(async (uid) => {
      try {
        const snap = await getDoc(doc(db, 'users', uid, 'private', 'info'));
        if (snap.exists()) {
          const phone = String((snap.data() as UserPrivateProfile).phone || '').trim();
          if (phone) out[uid] = phone;
        }
      } catch {
        // Ignore individual profile permission gaps
      }
    })
  );
  return out;
}

export async function createInAppNotification(params: {
  targetUid: string;
  targetRole: UserAccount['role'] | 'all';
  senderUid: string;
  senderName: string;
  category: NotificationCategory;
  title: string;
  message: string;
  relatedEntityType: string;
  relatedEntityId: string;
  dedupeKey?: string;
  deliveryLog?: {
    memberName: string;
    recipientPhone?: string;
    channel?: NotificationDeliveryChannel;
    status?: NotificationDeliveryStatus;
    receiptNumber?: string;
    mpesaCode?: string;
    amountKes?: number;
    paymentCategory?: string;
    providerName?: string;
    sourceApp?: NotificationDeliverySourceApp;
  };
}): Promise<string> {
  if (!params.targetUid) return '';
  const docRef = params.dedupeKey
    ? doc(db, 'notifications', params.dedupeKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128))
    : doc(collection(db, 'notifications'));
  try {
    if (params.dedupeKey) {
      const existing = await getDoc(docRef);
      if (existing.exists()) return docRef.id;
    }
    await setDoc(docRef, {
      targetUid: params.targetUid,
      targetRole: params.targetRole,
      senderUid: params.senderUid,
      senderName: clamp(params.senderName, SCHEMA_LIMITS.DISPLAY_NAME_MAX) || 'System',
      category: params.category,
      title: clamp(params.title, 140),
      message: clamp(params.message, 600),
      relatedEntityType: clamp(params.relatedEntityType, 40),
      relatedEntityId: clamp(params.relatedEntityId, 128),
      dedupeKey: clamp(params.dedupeKey || docRef.id, 128),
      read: false,
      createdAt: serverTimestamp(),
    });

    if (params.deliveryLog) {
      let resolvedPhone = params.deliveryLog.recipientPhone || '';
      if (!resolvedPhone && params.targetUid !== 'GROUP') {
        try {
          const privSnap = await getDoc(doc(db, 'users', params.targetUid, 'private', 'info'));
          if (privSnap.exists()) {
            resolvedPhone = String((privSnap.data() as UserPrivateProfile).phone || '').trim();
          }
        } catch {
          // Non-blocking PII lookup
        }
      }
      await createNotificationDeliveryLog({
        customLogId: `push_${docRef.id}`,
        memberUid: params.targetUid,
        memberName: params.deliveryLog.memberName,
        recipientPhone: resolvedPhone,
        channel: params.deliveryLog.channel || 'push',
        status: params.deliveryLog.status || 'sent',
        receiptNumber: params.deliveryLog.receiptNumber || '',
        mpesaCode: params.deliveryLog.mpesaCode || '',
        amountKes: params.deliveryLog.amountKes ?? 0,
        paymentCategory: params.deliveryLog.paymentCategory || params.relatedEntityType || 'payment',
        title: params.title,
        messagePreview: params.message,
        providerName: params.deliveryLog.providerName || 'AllyMember Push & Portal Inbox',
        externalMessageId: '',
        failureReason: '',
        notificationId: docRef.id,
        relatedEntityType: params.relatedEntityType,
        relatedEntityId: params.relatedEntityId,
        sourceApp: params.deliveryLog.sourceApp || 'website',
        triggeredByUid: params.senderUid,
        triggeredByName: params.senderName,
        sentAtIso: new Date().toISOString(),
        deliveredAtIso: '',
      });
    }
    return docRef.id;
  } catch (err) {
    // Do not break user flows if notification rules are pending deployment
    console.warn('In-app notification skipped:', err);
    return '';
  }
}

export function buildMshwariTransferReminderPayload(params: {
  amountKes: number;
  mpesaCode: string;
  memberName: string;
  sourceLabel: string;
}): { title: string; message: string; dedupeSuffix: string } {
  const rounded = Math.max(0, Math.round(Number(params.amountKes) || 0));
  const cleanCode = clamp(
    String(params.mpesaCode || 'MPESA')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, ''),
    SCHEMA_LIMITS.MPESA_CODE_MAX
  ) || 'MPESA';
  const safeName = clamp(params.memberName || 'Member', SCHEMA_LIMITS.DISPLAY_NAME_MAX) || 'Member';
  const safeSource = clamp(params.sourceLabel || 'Verified M-Pesa Inflow', 80);
  return {
    title: `M-Shwari Transfer Needed: ${formatKes(rounded)}`,
    message: `Verified M-Pesa inflow of ${formatKes(rounded)} from ${safeName} (Ref: ${cleanCode} · ${safeSource}) is held on your M-Pesa wallet. Open Treasury Desk and tap Deposit to M-Shwari (*334#).`,
    dedupeSuffix: cleanCode,
  };
}

export async function notifyTreasurersMshwariTransferNeeded(params: {
  amountKes: number;
  mpesaCode: string;
  memberName: string;
  sourceLabel: string;
  relatedEntityType: string;
  relatedEntityId: string;
  actor: UserAccount;
  directory?: DirectoryMember[];
}): Promise<number> {
  const rounded = Math.round(Number(params.amountKes) || 0);
  if (rounded <= 0) return 0;

  try {
    const payload = buildMshwariTransferReminderPayload({
      amountKes: rounded,
      mpesaCode: params.mpesaCode,
      memberName: params.memberName,
      sourceLabel: params.sourceLabel,
    });

    const treasurerUids = new Set<string>();
    if (Array.isArray(params.directory) && params.directory.length > 0) {
      for (const m of params.directory) {
        if (
          (m.role === 'treasurer' || m.role === 'assistant_treasurer') &&
          m.status === 'approved' &&
          m.uid
        ) {
          treasurerUids.add(m.uid);
        }
      }
    }

    if (treasurerUids.size === 0) {
      const snap = await getDocs(
        query(collection(db, 'directory'), where('role', 'in', ['treasurer', 'assistant_treasurer']))
      );
      for (const d of snap.docs) {
        const data = d.data() as DirectoryMember;
        if (data.status === 'approved') {
          treasurerUids.add(data.uid || d.id);
        }
      }
    }

    if (treasurerUids.size === 0 && (params.actor.role === 'treasurer' || params.actor.role === 'assistant_treasurer')) {
      treasurerUids.add(params.actor.uid);
    }

    let sent = 0;
    for (const targetUid of treasurerUids) {
      const notifId = await createInAppNotification({
        targetUid,
        targetRole: 'treasurer',
        senderUid: params.actor.uid,
        senderName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX) || 'System',
        category: 'system',
        title: payload.title,
        message: payload.message,
        relatedEntityType: params.relatedEntityType,
        relatedEntityId: params.relatedEntityId,
        dedupeKey: `mshwari_transfer_${targetUid}_${payload.dedupeSuffix}`,
      });
      if (notifId) sent += 1;
    }
    return sent;
  } catch (err) {
    console.warn('Treasurer M-Shwari transfer notification skipped:', err);
    return 0;
  }
}

export async function dispatchReceiptAlertAndLog(params: {
  memberUid: string;
  memberName: string;
  recipientPhone: string;
  channel: NotificationDeliveryChannel;
  receiptNumber: string;
  mpesaCode: string;
  amountKes: number;
  paymentCategory: string;
  title: string;
  message: string;
  providerName: string;
  status?: NotificationDeliveryStatus;
  relatedEntityType?: string;
  relatedEntityId?: string;
  actor: UserAccount;
}): Promise<{ logId: string; notificationId: string }> {
  let notificationId = '';
  if (params.channel === 'push' || params.channel === 'in_app') {
    const notifRef = doc(collection(db, 'notifications'));
    try {
      await setDoc(notifRef, {
        targetUid: params.memberUid,
        targetRole: 'member',
        senderUid: params.actor.uid,
        senderName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX) || 'Treasurer',
        category: 'system',
        title: clamp(params.title, 140),
        message: clamp(params.message, 600),
        relatedEntityType: clamp(params.relatedEntityType || 'receipt', 40),
        relatedEntityId: clamp(params.relatedEntityId || params.receiptNumber, 128),
        dedupeKey: clamp(notifRef.id, 128),
        read: false,
        createdAt: serverTimestamp(),
      });
      notificationId = notifRef.id;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Notification dispatch failed';
      const failedLogId = await createNotificationDeliveryLog({
        memberUid: params.memberUid,
        memberName: params.memberName,
        recipientPhone: params.recipientPhone,
        channel: params.channel,
        status: 'failed',
        receiptNumber: params.receiptNumber,
        mpesaCode: params.mpesaCode,
        amountKes: params.amountKes,
        paymentCategory: params.paymentCategory,
        title: params.title,
        messagePreview: params.message,
        providerName: params.providerName,
        externalMessageId: '',
        failureReason: msg,
        notificationId: '',
        relatedEntityType: params.relatedEntityType || 'receipt',
        relatedEntityId: params.relatedEntityId || params.receiptNumber,
        sourceApp: 'website',
        triggeredByUid: params.actor.uid,
        triggeredByName: params.actor.displayName,
        sentAtIso: new Date().toISOString(),
        deliveredAtIso: '',
      });
      return { logId: failedLogId, notificationId: '' };
    }
  }

  const nowIso = new Date().toISOString();
  const statusToWrite: NotificationDeliveryStatus =
    params.status || (params.channel === 'sms' && !params.recipientPhone.trim() ? 'failed' : 'sent');
  const failureReason =
    params.channel === 'sms' && !params.recipientPhone.trim()
      ? 'Recipient phone number missing on member profile.'
      : '';

  const logId = await createNotificationDeliveryLog({
    customLogId: notificationId ? `push_${notificationId}` : undefined,
    memberUid: params.memberUid,
    memberName: params.memberName,
    recipientPhone: params.recipientPhone,
    channel: params.channel,
    status: statusToWrite,
    receiptNumber: params.receiptNumber,
    mpesaCode: params.mpesaCode,
    amountKes: params.amountKes,
    paymentCategory: params.paymentCategory,
    title: params.title,
    messagePreview: params.message,
    providerName: params.providerName,
    externalMessageId: '',
    failureReason,
    notificationId,
    relatedEntityType: params.relatedEntityType || 'receipt',
    relatedEntityId: params.relatedEntityId || params.receiptNumber,
    sourceApp: 'website',
    triggeredByUid: params.actor.uid,
    triggeredByName: params.actor.displayName,
    sentAtIso: nowIso,
    deliveredAtIso: statusToWrite === 'delivered' || statusToWrite === 'read' ? nowIso : '',
  });
  return { logId, notificationId };
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  if (!notificationId) return;
  try {
    await updateDoc(doc(db, 'notifications', notificationId), {
      read: true,
    });
    try {
      await updateDoc(doc(db, 'notificationDeliveryLogs', `push_${notificationId}`), {
        status: 'read',
        deliveredAtIso: new Date().toISOString(),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Delivery log doc may not exist for legacy notifications
    }
  } catch (err) {
    console.warn('Could not mark notification read:', err);
  }
}

export async function createFraudAlert(params: {
  payload: DetectedAnomalyPayload;
  actor: UserAccount;
  dedupeId?: string;
}): Promise<string> {
  const safeId = params.dedupeId
    ? params.dedupeId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128)
    : undefined;
  const alertRef = safeId ? doc(db, 'fraudAlerts', safeId) : doc(collection(db, 'fraudAlerts'));
  try {
    if (safeId) {
      const existing = await getDoc(alertRef);
      if (existing.exists()) return alertRef.id;
    }
    await setDoc(alertRef, {
      alertCode: makeAlertCode(),
      relatedEntityType: params.payload.relatedEntityType,
      relatedEntityId: clamp(params.payload.relatedEntityId, 128),
      memberUid: clamp(params.payload.memberUid, 128),
      memberName: clamp(params.payload.memberName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      anomalyType: clamp(params.payload.anomalyType, 64),
      severity: params.payload.severity,
      title: clamp(params.payload.title, 140),
      explanation: clamp(params.payload.explanation, 600),
      recommendedAction: clamp(params.payload.recommendedAction, 300),
      status: 'OPEN',
      resolutionNote: '',
      detectedByUid: params.actor.uid,
      detectedByName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX) || 'System',
      resolvedByUid: '',
      resolvedByName: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return alertRef.id;
  } catch (err) {
    console.warn('Fraud alert persistence skipped:', err);
    return '';
  }
}

export async function resolveFraudAlert(params: {
  alert: FraudAlertRecord;
  status: FraudAlertStatus;
  resolutionNote: string;
  actor: UserAccount;
}): Promise<void> {
  if (!params.alert.id) return;
  const alertRef = doc(db, 'fraudAlerts', params.alert.id);
  const auditRef = makeAuditRef();
  try {
    const batch = writeBatch(db);
    batch.update(alertRef, {
      status: params.status,
      resolutionNote: clamp(params.resolutionNote || `Marked ${params.status}`, 400),
      resolvedByUid: params.actor.uid,
      resolvedByName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      updatedAt: serverTimestamp(),
    });
    batch.set(auditRef, {
      action: `FRAUD_ALERT_${params.status}`,
      entityType: 'fraudAlert',
      entityId: params.alert.id,
      summary: clamp(
        `Updated anomaly alert ${params.alert.alertCode} (${params.alert.anomalyType}) to ${params.status}: ${params.resolutionNote}`,
        SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
      ),
      actorUid: params.actor.uid,
      actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      actorRole: params.actor.role,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `fraudAlerts/${params.alert.id}`);
  }
}

export async function createInitialUserRecords(params: {
  uid: string;
  displayName: string;
  email: string;
  phone: string;
  nextOfKin: string;
}): Promise<void> {
  const userRef = doc(db, 'users', params.uid);
  const privateRef = doc(db, 'users', params.uid, 'private', 'info');

  try {
    const existing = await getDoc(userRef);
    if (existing.exists()) {
      return;
    }

    const rawName = clamp(params.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX);
    const safeName = rawName.length >= 2 ? rawName : 'Group Member';

    const batch = writeBatch(db);
    batch.set(userRef, {
      uid: params.uid,
      displayName: safeName,
      role: 'pending',
      status: 'pending',
      memberCode: 'PENDING',
      joinedDate: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(privateRef, {
      uid: params.uid,
      email: clamp(params.email, SCHEMA_LIMITS.EMAIL_MAX),
      phone: clamp(params.phone, SCHEMA_LIMITS.PHONE_MAX),
      nextOfKin: clamp(params.nextOfKin, SCHEMA_LIMITS.NEXT_OF_KIN_MAX),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${params.uid}`);
  }
}

export async function promoteBootstrappedAdminSelf(params: {
  uid: string;
  displayName: string;
  email: string;
}): Promise<void> {
  const userRef = doc(db, 'users', params.uid);
  const dirRef = doc(db, 'directory', params.uid);
  const configRef = doc(db, 'groupConfig', 'settings');
  const auditRef = makeAuditRef();
  const rawName = clamp(params.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX);
  const safeName = rawName.length >= 2 ? rawName : 'Zacheus Okoth';
  const today = new Date().toISOString().slice(0, 10);

  let existingUserSnap;
  try {
    existingUserSnap = await getDoc(userRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${params.uid}`);
  }

  try {
    if (!existingUserSnap.exists()) {
      await setDoc(userRef, {
        uid: params.uid,
        displayName: safeName,
        role: 'admin',
        status: 'approved',
        memberCode: 'SA-ADM',
        joinedDate: today,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(userRef, {
        role: 'admin',
        status: 'approved',
        memberCode: 'SA-ADM',
        joinedDate: existingUserSnap.data().joinedDate || today,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${params.uid}`);
  }

  try {
    const existingDirSnap = await getDoc(dirRef);
    if (!existingDirSnap.exists()) {
      await setDoc(dirRef, {
        uid: params.uid,
        displayName: safeName,
        role: 'admin',
        status: 'approved',
        memberCode: 'SA-ADM',
        joinedDate: today,
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(dirRef, {
        displayName: safeName,
        role: 'admin',
        status: 'approved',
        memberCode: 'SA-ADM',
        joinedDate: existingDirSnap.data().joinedDate || today,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `directory/${params.uid}`);
  }

  try {
    const configSnap = await getDoc(configRef);
    if (!configSnap.exists()) {
      await setDoc(configRef, {
        ...DEFAULT_GROUP_CONFIG,
        meetingDay: clamp(DEFAULT_GROUP_CONFIG.meetingDay, 24),
        meetingTime: clamp(DEFAULT_GROUP_CONFIG.meetingTime, 24),
        mshwariNote: clamp(DEFAULT_GROUP_CONFIG.mshwariNote, 300),
        loanInterestPolicyNote: clamp(DEFAULT_GROUP_CONFIG.loanInterestPolicyNote, 300),
        groupStartDate: clamp(DEFAULT_GROUP_CONFIG.groupStartDate, 20),
        updatedByUid: params.uid,
        updatedByName: safeName,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'groupConfig/settings');
  }

  try {
    await setDoc(auditRef, {
      action: 'BOOTSTRAP_ADMIN_ACTIVATED',
      entityType: 'user',
      entityId: params.uid,
      summary: clamp(
        `Bootstrapped admin activated for verified account (${params.email}).`,
        SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
      ),
      actorUid: params.uid,
      actorName: safeName,
      actorRole: 'admin',
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `auditLogs/${auditRef.id}`);
  }
}

export async function updateOwnProfileAvatar(params: {
  uid: string;
  profilePictureUrl: string;
}): Promise<void> {
  const rawTrimmed = (params.profilePictureUrl || '').trim();
  const safePictureUrl = sanitizeProfilePictureUrl(rawTrimmed);
  if (rawTrimmed && !safePictureUrl) {
    throw new Error('Selected photo is too large or unsupported. Please try a smaller JPG or PNG photo.');
  }
  const userRef = doc(db, 'users', params.uid);
  const privateRef = doc(db, 'users', params.uid, 'private', 'info');
  const dirRef = doc(db, 'directory', params.uid);

  try {
    await updateDoc(userRef, {
      profilePictureUrl: safePictureUrl,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${params.uid}`);
  }

  // Best-effort sync to isolated private profile and approved member directory
  const privateSnap = await getDoc(privateRef).catch(() => null);
  if (privateSnap?.exists()) {
    try {
      await updateDoc(privateRef, {
        profilePictureUrl: safePictureUrl,
        updatedAt: serverTimestamp(),
      });
    } catch (privErr) {
      console.warn('Private profile avatar sync notice:', privErr);
    }
  }

  const dirSnap = await getDoc(dirRef).catch(() => null);
  if (dirSnap?.exists()) {
    try {
      await updateDoc(dirRef, {
        profilePictureUrl: safePictureUrl,
        updatedAt: serverTimestamp(),
      });
    } catch (dirErr) {
      console.warn('Directory avatar sync notice:', dirErr);
    }
  }
}

export async function updateOwnProfile(params: {
  uid: string;
  displayName: string;
  phone: string;
  nextOfKin: string;
  mpesaName?: string;
  profilePictureUrl?: string;
  email?: string;
}): Promise<void> {
  const userRef = doc(db, 'users', params.uid);
  const privateRef = doc(db, 'users', params.uid, 'private', 'info');
  const safeDisplayName = clamp(params.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX);
  if (safeDisplayName.length < SCHEMA_LIMITS.DISPLAY_NAME_MIN) {
    throw new Error('Display name must be at least 2 characters.');
  }
  const safeMpesaName = clamp(params.mpesaName || '', SCHEMA_LIMITS.DISPLAY_NAME_MAX);
  const safePictureUrl = sanitizeProfilePictureUrl(params.profilePictureUrl);

  try {
    await updateDoc(userRef, {
      displayName: safeDisplayName,
      mpesaName: safeMpesaName,
      profilePictureUrl: safePictureUrl,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${params.uid}`);
  }

  try {
    const privateSnap = await getDoc(privateRef);
    if (privateSnap.exists()) {
      await updateDoc(privateRef, {
        phone: clamp(params.phone, SCHEMA_LIMITS.PHONE_MAX),
        nextOfKin: clamp(params.nextOfKin, SCHEMA_LIMITS.NEXT_OF_KIN_MAX),
        mpesaName: safeMpesaName,
        profilePictureUrl: safePictureUrl,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(privateRef, {
        uid: params.uid,
        email: clamp(params.email || `${params.uid}@member.local`, SCHEMA_LIMITS.EMAIL_MAX),
        phone: clamp(params.phone, SCHEMA_LIMITS.PHONE_MAX),
        nextOfKin: clamp(params.nextOfKin, SCHEMA_LIMITS.NEXT_OF_KIN_MAX),
        mpesaName: safeMpesaName,
        profilePictureUrl: safePictureUrl,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${params.uid}/private/info`);
  }

  // Sync avatar to public member directory so meetings, announcements, attendance & directory reflect it immediately
  const dirRef = doc(db, 'directory', params.uid);
  const dirSnap = await getDoc(dirRef).catch(() => null);
  if (dirSnap?.exists()) {
    try {
      await updateDoc(dirRef, {
        profilePictureUrl: safePictureUrl,
        updatedAt: serverTimestamp(),
      });
    } catch (dirErr) {
      console.warn('Directory avatar sync notice:', dirErr);
    }
  }
}

export async function approveOrUpdateMemberRole(params: {
  targetUser: UserAccount;
  newRole: Exclude<UserRole, 'pending'>;
  newStatus: Exclude<AccountStatus, 'pending'>;
  memberCode: string;
  joinedDate: string;
  actor: UserAccount;
}): Promise<void> {
  const userRef = doc(db, 'users', params.targetUser.uid);
  const dirRef = doc(db, 'directory', params.targetUser.uid);
  const auditRef = makeAuditRef();
  const safeCode = clamp(
    params.newStatus === 'rejected' ? 'REJECTED' : params.memberCode || 'SA-MEM',
    SCHEMA_LIMITS.MEMBER_CODE_MAX
  );
  const safeDate = clamp(
    params.joinedDate || new Date().toISOString().slice(0, 10),
    SCHEMA_LIMITS.DATE_MAX
  );

  try {
    const batch = writeBatch(db);
    batch.update(userRef, {
      role: params.newRole,
      status: params.newStatus,
      memberCode: safeCode,
      joinedDate: safeDate,
      updatedAt: serverTimestamp(),
    });

    if (params.newStatus === 'approved' || params.newStatus === 'suspended') {
      batch.set(dirRef, {
        uid: params.targetUser.uid,
        displayName: clamp(params.targetUser.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
        role: params.newRole,
        status: params.newStatus,
        memberCode: safeCode,
        joinedDate: safeDate,
        updatedAt: serverTimestamp(),
      });
    } else if (params.newStatus === 'rejected') {
      const existingDir = await getDoc(dirRef);
      if (existingDir.exists()) {
        batch.update(dirRef, {
          status: 'suspended',
          updatedAt: serverTimestamp(),
        });
      }
    }

    batch.set(auditRef, {
      action: params.newStatus === 'rejected' ? 'MEMBER_REJECTED' : 'MEMBER_ROLE_UPDATED',
      entityType: 'user',
      entityId: params.targetUser.uid,
      summary: `Updated ${params.targetUser.displayName} to role=${params.newRole}, status=${params.newStatus}, code=${safeCode}.`,
      actorUid: params.actor.uid,
      actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      actorRole: params.actor.role,
      createdAt: serverTimestamp(),
    });
    await batch.commit();

    // Flag unusual leadership role change or suspension for officer review
    if (
      params.newRole !== params.targetUser.role &&
      (['treasurer', 'assistant_treasurer', 'chairperson', 'secretary', 'admin'].includes(params.newRole) ||
        ['treasurer', 'assistant_treasurer', 'chairperson', 'secretary', 'admin'].includes(params.targetUser.role) ||
        params.newStatus === 'suspended')
    ) {
      await createFraudAlert({
        actor: params.actor,
        payload: {
          anomalyType: 'UNUSUAL_ROLE_OR_STATUS_CHANGE',
          severity: 'medium',
          title: `Leadership / Account Status Updated (${params.targetUser.displayName})`,
          explanation: `${params.actor.displayName} changed ${params.targetUser.displayName} from ${params.targetUser.role}/${params.targetUser.status} to ${params.newRole}/${params.newStatus}.`,
          recommendedAction: 'Confirm this change matches approved leadership minutes.',
          relatedEntityType: 'user',
          relatedEntityId: params.targetUser.uid,
          memberUid: params.targetUser.uid,
          memberName: params.targetUser.displayName,
        },
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${params.targetUser.uid}`);
  }
}

export async function saveGroupConfig(
  config: Omit<GroupConfig, 'updatedByUid' | 'updatedByName' | 'updatedAt'>,
  actor: UserAccount
): Promise<void> {
  if (actor.role !== 'chairperson' && actor.role !== 'admin') {
    throw new Error('Only authorized Chairperson or Admin can change group loan policy or activation date.');
  }

  const nextActivationDate =
    config.loanActivationDateIso && /^\d{4}-\d{2}-\d{2}$/.test(config.loanActivationDateIso.trim())
      ? config.loanActivationDateIso.trim()
      : OFFICIAL_LOAN_ACTIVATION_DATE_ISO;
  const activationReason = clamp(config.loanActivationChangeReason || '', 300);

  const ref = doc(db, 'groupConfig', 'settings');
  const existingSnap = await getDoc(ref);
  const prevActivationDate = existingSnap.exists()
    ? String(
        (existingSnap.data() as Partial<GroupConfig>).loanActivationDateIso ||
          OFFICIAL_LOAN_ACTIVATION_DATE_ISO
      )
    : OFFICIAL_LOAN_ACTIVATION_DATE_ISO;

  if (nextActivationDate !== prevActivationDate && activationReason.length < 8) {
    throw new Error(
      'Changing the official Loan Programme Activation Date requires a clear policy-change reason (at least 8 characters).'
    );
  }

  const auditRef = makeAuditRef();
  try {
    const batch = writeBatch(db);
    batch.set(ref, {
      weeklyContributionKes: config.weeklyContributionKes,
      growthPercentage: config.growthPercentage,
      savingsPercentage: config.savingsPercentage,
      loanEligibilityMonths: config.loanEligibilityMonths,
      absencePenaltyKes: config.absencePenaltyKes,
      latePenaltyKes: config.latePenaltyKes,
      meetingDay: clamp(config.meetingDay, 24),
      meetingTime: clamp(config.meetingTime, 24),
      mshwariNote: clamp(config.mshwariNote, 300),
      loanInterestConfigured: Boolean(config.loanInterestConfigured),
      loanInterestRatePercent: Number(config.loanInterestRatePercent) || 0,
      loanInterestPolicyNote: clamp(config.loanInterestPolicyNote, 300),
      groupStartDate: clamp(config.groupStartDate, 20),
      provisionalLoanSavingsMultiplier:
        typeof config.provisionalLoanSavingsMultiplier === 'number'
          ? config.provisionalLoanSavingsMultiplier
          : 1,
      formallyApprovedLoanCeilingKes:
        typeof config.formallyApprovedLoanCeilingKes === 'number'
          ? config.formallyApprovedLoanCeilingKes
          : 0,
      loanCalculationMethod: clamp(
        config.loanCalculationMethod ||
          `${config.loanInterestRatePercent || 3}% per month simple reducing balance`,
        120
      ),
      loanActivationDateIso: nextActivationDate,
      loanActivationChangeReason: activationReason,
      mondayMeetLink: clamp(config.mondayMeetLink || '', 200),
      updatedByUid: actor.uid,
      updatedByName: clamp(actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      updatedAt: serverTimestamp(),
    });
    batch.set(auditRef, {
      action:
        nextActivationDate !== prevActivationDate
          ? 'LOAN_ACTIVATION_DATE_UPDATED'
          : 'GROUP_CONFIG_UPDATED',
      entityType: 'groupConfig',
      entityId: 'settings',
      summary: clamp(
        nextActivationDate !== prevActivationDate
          ? `Loan activation date changed from ${prevActivationDate} to ${nextActivationDate} by ${actor.displayName}. Reason: ${activationReason}`
          : `Updated group policy: KSh ${config.weeklyContributionKes} weekly (${config.growthPercentage}%/${config.savingsPercentage}%), start ${config.groupStartDate}, loan activation ${nextActivationDate}, loan interest ${config.loanInterestRatePercent}% reducing balance.`,
        SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
      ),
      actorUid: actor.uid,
      actorName: clamp(actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      actorRole: actor.role,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'groupConfig/settings');
  }
}

export async function saveMeeting(
  meeting: Omit<MeetingRecord, 'id' | 'createdByUid' | 'createdAt' | 'updatedAt'>,
  actor: UserAccount,
  existingId?: string
): Promise<string> {
  const ref = existingId ? doc(db, 'meetings', existingId) : doc(collection(db, 'meetings'));
  const auditRef = makeAuditRef();
  try {
    const batch = writeBatch(db);
    if (existingId) {
      batch.update(ref, {
        meetingNumber: clamp(meeting.meetingNumber, 24),
        title: clamp(meeting.title, SCHEMA_LIMITS.TITLE_MAX),
        date: clamp(meeting.date, SCHEMA_LIMITS.DATE_MAX),
        time: clamp(meeting.time, 24),
        venue: clamp(meeting.venue, SCHEMA_LIMITS.VENUE_MAX),
        status: meeting.status,
        chairpersonName: clamp(meeting.chairpersonName, 80),
        secretaryName: clamp(meeting.secretaryName, 80),
        openingPrayerBy: clamp(meeting.openingPrayerBy, 80),
        closingPrayerBy: clamp(meeting.closingPrayerBy, 80),
        agenda: clamp(meeting.agenda, SCHEMA_LIMITS.AGENDA_MAX),
        attendeesCount: Number(meeting.attendeesCount) || 0,
        apologiesNote: clamp(meeting.apologiesNote, 500),
        meetLink: clamp(meeting.meetLink || '', 200),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(ref, {
        meetingNumber: clamp(meeting.meetingNumber, 24),
        title: clamp(meeting.title, SCHEMA_LIMITS.TITLE_MAX),
        date: clamp(meeting.date, SCHEMA_LIMITS.DATE_MAX),
        time: clamp(meeting.time, 24),
        venue: clamp(meeting.venue, SCHEMA_LIMITS.VENUE_MAX),
        status: meeting.status,
        chairpersonName: clamp(meeting.chairpersonName, 80),
        secretaryName: clamp(meeting.secretaryName, 80),
        openingPrayerBy: clamp(meeting.openingPrayerBy, 80),
        closingPrayerBy: clamp(meeting.closingPrayerBy, 80),
        agenda: clamp(meeting.agenda, SCHEMA_LIMITS.AGENDA_MAX),
        attendeesCount: Number(meeting.attendeesCount) || 0,
        apologiesNote: clamp(meeting.apologiesNote, 500),
        meetLink: clamp(meeting.meetLink || '', 200),
        createdByUid: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    batch.set(auditRef, {
      action: existingId ? 'MEETING_UPDATED' : 'MEETING_CREATED',
      entityType: 'meeting',
      entityId: ref.id,
      summary: `${existingId ? 'Updated' : 'Created'} meeting ${meeting.meetingNumber}: ${meeting.title} (${meeting.date}).`,
      actorUid: actor.uid,
      actorName: clamp(actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      actorRole: actor.role,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `meetings/${ref.id}`);
  }
}

export async function autoScheduleWeeklyMeetings(params: {
  weeksCount?: number;
  meetLink?: string;
  existingMeetings: MeetingRecord[];
  directory: DirectoryMember[];
  actor: UserAccount;
}): Promise<{ createdCount: number; updatedCount: number; dates: string[] }> {
  const weeksCount = Math.max(1, Math.min(8, Math.floor(params.weeksCount ?? 4)));
  const cleanMeetLink = parseAndNormalizeGoogleMeetInput(params.meetLink);
  const targetMondays = getUpcomingMondayIsoDates(weeksCount);

  const chairName =
    params.directory.find((d) => d.status === 'approved' && d.role === 'chairperson')
      ?.displayName || 'Chairperson';
  const secName =
    params.directory.find((d) => d.status === 'approved' && d.role === 'secretary')?.displayName ||
    clamp(params.actor.displayName, 80) ||
    'Secretary';

  const workingMeetings = [...params.existingMeetings];
  let createdCount = 0;
  let updatedCount = 0;
  const touchedDates: string[] = [];

  for (const mondayIso of targetMondays) {
    if (!isScheduledMeetingMonday(mondayIso, workingMeetings)) {
      continue;
    }
    const approved2027Slot = getApproved2027MeetingByDate(mondayIso);
    const existingForDate = workingMeetings.find((m) => m.date === mondayIso);
    if (existingForDate) {
      if (existingForDate.id && existingForDate.status === 'scheduled') {
        const needsLinkUpdate =
          !parseAndNormalizeGoogleMeetInput(existingForDate.meetLink) && Boolean(cleanMeetLink);
        const needs2027AgendaBackfill =
          Boolean(approved2027Slot) &&
          (!existingForDate.agenda ||
            existingForDate.agenda.includes('Opening Prayer & Quorum Roll Call') ||
            existingForDate.title.startsWith('Weekly Cooperative Meeting'));
        if (needsLinkUpdate || needs2027AgendaBackfill) {
          try {
            await updateDoc(doc(db, 'meetings', existingForDate.id), {
              ...(needsLinkUpdate ? { meetLink: clamp(cleanMeetLink, 200) } : {}),
              ...(needs2027AgendaBackfill && approved2027Slot
                ? {
                    meetingNumber: clamp(approved2027Slot.meetingNumber, 24),
                    title: clamp(approved2027Slot.title, SCHEMA_LIMITS.TITLE_MAX),
                    time: '9:10 PM EAT',
                    agenda: clamp(approved2027Slot.defaultAgenda, SCHEMA_LIMITS.AGENDA_MAX),
                  }
                : {}),
              updatedAt: serverTimestamp(),
            });
            updatedCount += 1;
            touchedDates.push(mondayIso);
          } catch (err) {
            handleFirestoreError(err, OperationType.UPDATE, `meetings/${existingForDate.id}`);
          }
        }
      }
      continue;
    }

    const deterministicRef = doc(
      db,
      'meetings',
      approved2027Slot ? `monday_${mondayIso.slice(0, 4)}_${mondayIso}` : `monday_mtg_${mondayIso}`
    );
    try {
      const existingDoc = await getDoc(deterministicRef);
      if (existingDoc.exists()) continue;
      if (approved2027Slot && mondayIso.slice(0, 4) !== '2027') {
        const legacyRef = doc(db, 'meetings', `monday_2027_${mondayIso}`);
        const legacyDoc = await getDoc(legacyRef);
        if (legacyDoc.exists()) continue;
      }
    } catch {
      // Proceed cleanly
    }

    const nextCode =
      approved2027Slot?.meetingNumber || generateNextMeetingCode(workingMeetings, [], 'SA-MTG');
    const newRecord = {
      meetingNumber: clamp(nextCode, 24),
      title: clamp(
        approved2027Slot?.title || `Fortnightly Cooperative Meeting (${mondayIso})`,
        SCHEMA_LIMITS.TITLE_MAX
      ),
      date: clamp(mondayIso, SCHEMA_LIMITS.DATE_MAX),
      time: '9:10 PM EAT',
      venue: cleanMeetLink
        ? 'Success Allies Connect / Google Meet'
        : 'Success Allies Connect (Online)',
      status: 'scheduled' as const,
      chairpersonName: clamp(chairName, 80),
      secretaryName: clamp(secName, 80),
      openingPrayerBy: '',
      closingPrayerBy: '',
      agenda: clamp(
        approved2027Slot?.defaultAgenda ||
          '1. Opening Prayer & Quorum Roll Call (9:10 PM EAT)\n2. Weekly Contributions & M-Shwari Report\n3. Scheduled Fortnightly Policy & Governance Review\n4. General Matters & Closing',
        SCHEMA_LIMITS.AGENDA_MAX
      ),
      attendeesCount: 0,
      apologiesNote: '',
      meetLink: clamp(cleanMeetLink, 200),
    };

    try {
      const batch = writeBatch(db);
      batch.set(deterministicRef, {
        ...newRecord,
        createdByUid: params.actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(makeAuditRef(), {
        action: 'MEETING_CREATED',
        entityType: 'meeting',
        entityId: deterministicRef.id,
        summary: clamp(
          `Auto-scheduled fortnightly Monday meeting ${newRecord.meetingNumber} for ${mondayIso}${
            cleanMeetLink ? ' with Google Meet link' : ''
          }.`,
          SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
        ),
        actorUid: params.actor.uid,
        actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
        actorRole: params.actor.role,
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      workingMeetings.push({
        id: deterministicRef.id,
        ...newRecord,
        createdByUid: params.actor.uid,
      });
      createdCount += 1;
      touchedDates.push(mondayIso);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `meetings/${deterministicRef.id}`);
    }
  }

  return { createdCount, updatedCount, dates: touchedDates };
}

export async function postSecretaryAttendanceFines(params: {
  meetingNumber: string;
  meetingDate: string;
  fines: Array<{
    memberUid: string;
    memberName: string;
    kind: 'late' | 'absent';
    amountKes: number;
  }>;
  actor: UserAccount;
}): Promise<number> {
  if (params.fines.length === 0) return 0;
  try {
    const batch = writeBatch(db);
    for (const fine of params.fines) {
      if (fine.amountKes <= 0) continue;
      const txRef = doc(collection(db, 'transactions'));
      const auditRef = makeAuditRef();
      const txType = fine.kind === 'late' ? 'penalty_late' : 'penalty_absence';
      const label =
        fine.kind === 'late'
          ? `Fine owed: late joining (${params.meetingNumber})`
          : `Fine owed: absent without apology (${params.meetingNumber})`;

      batch.set(txRef, {
        memberUid: fine.memberUid,
        memberName: clamp(fine.memberName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
        transactionDate: clamp(params.meetingDate, SCHEMA_LIMITS.DATE_MAX),
        type: txType,
        direction: 'debit',
        fundCategory: 'penalty_income',
        amountKes: fine.amountKes,
        referenceNumber: clamp(`ATT-${params.meetingNumber}-${fine.kind.toUpperCase()}`, SCHEMA_LIMITS.REF_MAX),
        receiptNumber: '',
        description: clamp(label, 300),
        manualEntryNotice: 'Attendance fine recorded as owed by Secretary.',
        status: 'posted',
        reversalOfId: '',
        actorUid: params.actor.uid,
        actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(auditRef, {
        action: 'ATTENDANCE_FINE_POSTED',
        entityType: 'transaction',
        entityId: txRef.id,
        summary: `Secretary recorded ${fine.kind} fine KSh ${fine.amountKes} owed by ${fine.memberName} for ${params.meetingNumber}.`,
        actorUid: params.actor.uid,
        actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
        actorRole: params.actor.role,
        createdAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return params.fines.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'transactions');
  }
}

export async function saveMinutes(
  minutes: Omit<
    MinutesRecord,
    'id' | 'authoredByUid' | 'authoredByName' | 'approvedByUid' | 'approvedByName' | 'createdAt' | 'updatedAt'
  >,
  actor: UserAccount,
  existingId?: string,
  directory?: DirectoryMember[]
): Promise<string> {
  const ref = existingId ? doc(db, 'minutes', existingId) : doc(collection(db, 'minutes'));
  const auditRef = makeAuditRef();
  try {
    const batch = writeBatch(db);
    const payload = {
      meetingId: minutes.meetingId,
      meetingNumber: clamp(minutes.meetingNumber, 24),
      meetingTitle: clamp(minutes.meetingTitle, SCHEMA_LIMITS.TITLE_MAX),
      meetingDate: clamp(minutes.meetingDate, SCHEMA_LIMITS.DATE_MAX),
      meetingTime: clamp(minutes.meetingTime, 24),
      venue: clamp(minutes.venue, SCHEMA_LIMITS.VENUE_MAX),
      attendeesList: clamp(minutes.attendeesList, 600),
      apologiesList: clamp(minutes.apologiesList, 400),
      openingPrayerBy: clamp(minutes.openingPrayerBy, 80),
      agendaItems: clamp(minutes.agendaItems, SCHEMA_LIMITS.AGENDA_MAX),
      discussionNotes: clamp(minutes.discussionNotes, SCHEMA_LIMITS.DISCUSSION_MAX),
      resolutions: clamp(minutes.resolutions, SCHEMA_LIMITS.RESOLUTIONS_MAX),
      aob: clamp(minutes.aob, SCHEMA_LIMITS.AOB_MAX),
      closingNote: clamp(minutes.closingNote, 500),
      closingPrayerBy: clamp(minutes.closingPrayerBy, 80),
      formattedDocument: clamp(minutes.formattedDocument, SCHEMA_LIMITS.FORMATTED_DOC_MAX),
      status: minutes.status,
      rejectionReason: clamp(minutes.rejectionReason, 500),
    };

    if (existingId) {
      const { meetingId: _ignored, ...updatable } = payload;
      batch.update(ref, {
        ...updatable,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(ref, {
        ...payload,
        authoredByUid: actor.uid,
        authoredByName: clamp(actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
        approvedByUid: '',
        approvedByName: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(auditRef, {
      action: minutes.status === 'submitted' ? 'MINUTES_SUBMITTED' : 'MINUTES_SAVED',
      entityType: 'minutes',
      entityId: ref.id,
      summary: `${minutes.status === 'submitted' ? 'Submitted' : 'Saved draft'} minutes for ${minutes.meetingNumber} (${minutes.meetingDate}).`,
      actorUid: actor.uid,
      actorName: clamp(actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      actorRole: actor.role,
      createdAt: serverTimestamp(),
    });
    await batch.commit();

    if (minutes.status === 'submitted' && directory && directory.length > 0) {
      const chairOfficers = getOfficerUidsFromDirectory(directory, ['chairperson', 'admin']);
      for (const officer of chairOfficers) {
        if (officer.uid === actor.uid) continue;
        await createInAppNotification({
          targetUid: officer.uid,
          targetRole: officer.role,
          senderUid: actor.uid,
          senderName: actor.displayName,
          category: 'system',
          title: `Minutes Awaiting Approval: ${minutes.meetingNumber}`,
          message: `Secretary ${actor.displayName} submitted minutes ${minutes.meetingNumber} (${minutes.meetingDate} — ${minutes.meetingTitle}) for Chairperson review & approval. [ALLYMEMBER_MINUTES_APPROVAL | CODE=${minutes.meetingNumber} | ACTION=REVIEW]`,
          relatedEntityType: 'minutes',
          relatedEntityId: ref.id,
        });
      }
    }

    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `minutes/${ref.id}`);
  }
}

export async function reviewMinutes(params: {
  minute: MinutesRecord;
  decision: 'approved' | 'rejected' | 'archived';
  rejectionReason: string;
  actor: UserAccount;
  directory?: DirectoryMember[];
}): Promise<void> {
  if (!params.minute.id) return;
  const ref = doc(db, 'minutes', params.minute.id);
  const auditRef = makeAuditRef();
  try {
    const batch = writeBatch(db);
    batch.update(ref, {
      status: params.decision,
      rejectionReason: params.decision === 'rejected' ? clamp(params.rejectionReason, 500) : '',
      approvedByUid: params.actor.uid,
      approvedByName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      updatedAt: serverTimestamp(),
    });
    batch.set(auditRef, {
      action: `MINUTES_${params.decision.toUpperCase()}`,
      entityType: 'minutes',
      entityId: params.minute.id,
      summary: `Minutes ${params.minute.meetingNumber} marked ${params.decision} by ${params.actor.displayName}.`,
      actorUid: params.actor.uid,
      actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      actorRole: params.actor.role,
      createdAt: serverTimestamp(),
    });
    await batch.commit();

    if (params.decision === 'approved' || params.decision === 'rejected') {
      const targetMap = new Map<string, UserRole>();
      if (params.minute.authoredByUid && params.minute.authoredByUid !== params.actor.uid) {
        targetMap.set(params.minute.authoredByUid, 'secretary');
      }
      if (params.directory && params.directory.length > 0) {
        for (const sec of getOfficerUidsFromDirectory(params.directory, ['secretary'])) {
          if (sec.uid !== params.actor.uid && !targetMap.has(sec.uid)) {
            targetMap.set(sec.uid, sec.role);
          }
        }
      }

      for (const [targetUid, targetRole] of targetMap.entries()) {
        await createInAppNotification({
          targetUid,
          targetRole,
          senderUid: params.actor.uid,
          senderName: params.actor.displayName,
          category: 'system',
          title:
            params.decision === 'approved'
              ? `Minutes Approved & Ready for WhatsApp (${params.minute.meetingNumber})`
              : `Minutes Returned for Revision (${params.minute.meetingNumber})`,
          message:
            params.decision === 'approved'
              ? `Chairperson ${params.actor.displayName} approved minutes ${params.minute.meetingNumber} (${params.minute.meetingDate}). They are stored for future reference, active in SAVA knowledge, and ready to post & share to WhatsApp! [ALLYMEMBER_MINUTES_APPROVED | CODE=${params.minute.meetingNumber} | SHARE_WHATSAPP=YES]`
              : `Chairperson ${params.actor.displayName} returned minutes ${params.minute.meetingNumber} (${params.minute.meetingDate}) for revision. Note: ${params.rejectionReason || 'Please review and resubmit.'}`,
          relatedEntityType: 'minutes',
          relatedEntityId: params.minute.id,
        });

        try {
          const secDir = params.directory?.find((d) => d.uid === targetUid);
          await queueSmsDispatchLog({
            eventKey: `min_review_${params.minute.id}_${params.decision}_${targetUid.slice(0, 12)}`,
            memberUid: targetUid,
            memberName: secDir?.displayName || params.minute.authoredByName || 'Secretary',
            memberCode: secDir?.memberCode || 'SEC',
            category: 'manual_broadcast',
            message:
              params.decision === 'approved'
                ? `Success Allies: Chairperson ${params.actor.displayName} APPROVED Minutes ${params.minute.meetingNumber} (${params.minute.meetingDate}). Stored permanently & active in SAVA. Open portal to share to WhatsApp.`
                : `Success Allies: Chairperson ${params.actor.displayName} returned Minutes ${params.minute.meetingNumber} for revision. Note: ${(params.rejectionReason || 'Check portal').slice(0, 120)}`,
            source: params.actor.role === 'chairperson' ? 'chairperson_web' : 'sava_web',
            scheduledForIso: new Date().toISOString().slice(0, 10),
            relatedEntityType: 'minutes',
            relatedEntityId: params.minute.id,
            actor: params.actor,
          });
        } catch {
          // Non-blocking if SMS dispatch queue unavailable
        }
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `minutes/${params.minute.id}`);
  }
}

async function resolveMemberCodeForReceipt(
  memberUid: string,
  explicitCode?: string,
  directory?: DirectoryMember[]
): Promise<string> {
  if (explicitCode && explicitCode.trim()) {
    return clamp(explicitCode.trim().toUpperCase(), 40);
  }
  const fromDir = directory?.find((m) => m.uid === memberUid)?.memberCode;
  if (fromDir && fromDir.trim()) {
    return clamp(fromDir.trim().toUpperCase(), 40);
  }
  if (memberUid && memberUid !== 'GROUP') {
    try {
      const snap = await getDoc(doc(db, 'users', memberUid));
      if (snap.exists()) {
        const code = (snap.data() as { memberCode?: string })?.memberCode;
        if (code && code.trim()) return clamp(code.trim().toUpperCase(), 40);
      }
    } catch {
      // Fallback safely below
    }
  }
  return 'SA-MEM-001';
}

function formatLocalEatTimestampLabel(): string {
  try {
    const formatted = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Nairobi',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(new Date());
    return `${formatted} EAT`.replace(/,/g, ' •');
  } catch {
    return `${getTodayNairobiIso()} • EAT`;
  }
}

async function resolveAuthoritativeReceiptDetails(params: {
  transactionId: string;
  memberUid: string;
  memberName: string;
  memberCode?: string;
  category: string;
  amountKes: number;
  paymentMethod?: string;
  mpesaReference?: string;
  receiptDate: string;
  directory?: DirectoryMember[];
}): Promise<{
  receiptNumber: string;
  memberCode: string;
  signature?: string;
  qrPayload?: string;
  issuedAtEat: string;
}> {
  const memberCode = await resolveMemberCodeForReceipt(
    params.memberUid,
    params.memberCode,
    params.directory
  );
  const serverIssued = await requestServerIssuedReceipt({
    transactionId: params.transactionId,
    memberUid: params.memberUid,
    memberName: params.memberName,
    memberCode,
    category: params.category,
    amountKes: params.amountKes,
    paymentMethod: params.paymentMethod || 'M-Pesa',
    mpesaReference: params.mpesaReference || '',
    receiptDate: params.receiptDate,
    paymentConfirmed: true,
  });

  if (serverIssued) {
    return {
      receiptNumber: serverIssued.receiptNumber,
      memberCode,
      signature: serverIssued.signature,
      qrPayload: serverIssued.qrPayload,
      issuedAtEat: serverIssued.issuedAtEat || formatLocalEatTimestampLabel(),
    };
  }

  return {
    receiptNumber: generateReceiptNumber(),
    memberCode,
    issuedAtEat: formatLocalEatTimestampLabel(),
  };
}

export async function postContributionWithLedger(params: {
  memberUid: string;
  memberName: string;
  memberCode?: string;
  weekDate: string;
  totalAmountKes: number;
  config: GroupConfig;
  storageAccountLabel: string;
  referenceCode: string;
  paymentMethod?: string;
  notes: string;
  actor: UserAccount;
  directory?: DirectoryMember[];
}): Promise<string> {
  const { growthAllocationKes, savingsAllocationKes } = calculateContributionSplit(
    params.totalAmountKes,
    params.config.growthPercentage,
    params.config.savingsPercentage
  );
  const contribRef = doc(collection(db, 'contributions'));
  const savingsTxRef = doc(collection(db, 'transactions'));
  const growthTxRef = doc(collection(db, 'transactions'));
  const receiptRef = doc(collection(db, 'receipts'));
  const auditRef = makeAuditRef();

  const manualNotice = 'Manually recorded by Treasurer; external wallet/bank sync is not enabled.';
  const safeMemberName = ensureSafeMemberName(params.memberName);
  const safeActorName = ensureSafeActorName(params.actor.displayName);
  const cleanMpesaLockKey = normalizeMpesaRefForLock(params.referenceCode);
  const receiptDateStr = clamp(params.weekDate, SCHEMA_LIMITS.DATE_MAX);
  const paymentMethodStr = clamp(params.paymentMethod || 'M-Pesa', 40);

  const authReceipt = await resolveAuthoritativeReceiptDetails({
    transactionId: contribRef.id,
    memberUid: params.memberUid,
    memberName: safeMemberName,
    memberCode: params.memberCode,
    category: 'Weekly Contribution',
    amountKes: params.totalAmountKes,
    paymentMethod: paymentMethodStr,
    mpesaReference: clamp(params.referenceCode, SCHEMA_LIMITS.REF_MAX),
    receiptDate: receiptDateStr,
    directory: params.directory,
  });
  const receiptNumber = authReceipt.receiptNumber;

  try {
    await runTransaction(db, async (tx) => {
      if (cleanMpesaLockKey) {
        const lockRef = doc(db, 'mpesaReceiptLocks', cleanMpesaLockKey);
        const lockSnap = await tx.get(lockRef);
        if (lockSnap.exists()) {
          const existing = lockSnap.data() as { receiptNumber?: string };
          throw new Error(
            `DUPLICATE_MPESA_TRANSACTION: M-Pesa code ${cleanMpesaLockKey} was already used for receipt ${
              existing.receiptNumber || 'EXISTING'
            }. One transaction cannot generate multiple receipts.`
          );
        }
        tx.set(lockRef, {
          mpesaReference: cleanMpesaLockKey,
          receiptNumber,
          memberUid: params.memberUid,
          amountKes: params.totalAmountKes,
          issuedByUid: params.actor.uid,
          createdAt: serverTimestamp(),
        });
      }

      tx.set(contribRef, {
        memberUid: params.memberUid,
        memberName: safeMemberName,
        weekDate: receiptDateStr,
        totalAmountKes: params.totalAmountKes,
        growthAllocationKes,
        savingsAllocationKes,
        storageAccountLabel: clamp(params.storageAccountLabel || 'M-Shwari (Temporary Storage)', 80),
        referenceCode: clamp(params.referenceCode, SCHEMA_LIMITS.REF_MAX),
        receiptNumber,
        status: 'posted',
        reversalOfId: '',
        recordedByUid: params.actor.uid,
        recordedByName: safeActorName,
        notes: clamp(params.notes, SCHEMA_LIMITS.NOTE_MAX),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (savingsAllocationKes > 0) {
        tx.set(savingsTxRef, {
          memberUid: params.memberUid,
          memberName: safeMemberName,
          transactionDate: receiptDateStr,
          type: 'contribution_savings',
          direction: 'credit',
          fundCategory: 'individual_savings',
          amountKes: savingsAllocationKes,
          referenceNumber: clamp(params.referenceCode, SCHEMA_LIMITS.REF_MAX),
          receiptNumber,
          description: clamp(`Weekly contribution (${params.config.savingsPercentage}% Individual Savings)`, 300),
          manualEntryNotice: manualNotice,
          status: 'posted',
          reversalOfId: '',
          actorUid: params.actor.uid,
          actorName: safeActorName,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if (growthAllocationKes > 0) {
        tx.set(growthTxRef, {
          memberUid: params.memberUid,
          memberName: safeMemberName,
          transactionDate: receiptDateStr,
          type: 'contribution_growth',
          direction: 'credit',
          fundCategory: 'group_growth',
          amountKes: growthAllocationKes,
          referenceNumber: clamp(params.referenceCode, SCHEMA_LIMITS.REF_MAX),
          receiptNumber,
          description: clamp(`Weekly contribution (${params.config.growthPercentage}% Group Growth Fund)`, 300),
          manualEntryNotice: manualNotice,
          status: 'posted',
          reversalOfId: '',
          actorUid: params.actor.uid,
          actorName: safeActorName,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(
        receiptRef,
        stampReceiptSecurityFields({
          receiptNumber,
          transactionId: contribRef.id,
          memberUid: params.memberUid,
          memberName: safeMemberName,
          memberCode: authReceipt.memberCode,
          category: 'Weekly Contribution',
          amountKes: params.totalAmountKes,
          growthSplitKes: growthAllocationKes,
          savingsSplitKes: savingsAllocationKes,
          storageAccountLabel: clamp(params.storageAccountLabel || 'M-Shwari (Temporary Storage)', 80),
          paymentMethod: paymentMethodStr,
          mpesaReference: clamp(params.referenceCode, SCHEMA_LIMITS.REF_MAX),
          manualEntryNotice: manualNotice,
          issuedByUid: params.actor.uid,
          issuedByName: safeActorName,
          receiptDate: receiptDateStr,
          issuedAtEat: authReceipt.issuedAtEat,
          signature: authReceipt.signature || '',
          qrPayload: authReceipt.qrPayload || '',
          status: 'valid' as const,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );

      tx.set(auditRef, {
        action: 'CONTRIBUTION_POSTED',
        entityType: 'contribution',
        entityId: contribRef.id,
        summary: clamp(
          `Posted KSh ${params.totalAmountKes} contribution for ${safeMemberName} (Growth KSh ${growthAllocationKes}, Savings KSh ${savingsAllocationKes}) · Receipt ${receiptNumber}.`,
          SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
        ),
        actorUid: params.actor.uid,
        actorName: safeActorName,
        actorRole: params.actor.role,
        createdAt: serverTimestamp(),
      });
    });

    if (params.memberUid !== 'GROUP') {
      await createInAppNotification({
        targetUid: params.memberUid,
        targetRole: 'member',
        senderUid: params.actor.uid,
        senderName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
        category: 'system',
        title: `Contribution Receipt Issued (${receiptNumber})`,
        message: `Your weekly contribution of ${formatKes(params.totalAmountKes)} (${params.weekDate}) has been posted (Savings ${formatKes(savingsAllocationKes)}, Growth ${formatKes(growthAllocationKes)}). Receipt: ${receiptNumber}.`,
        relatedEntityType: 'contribution',
        relatedEntityId: contribRef.id,
        deliveryLog: {
          memberName: params.memberName,
          receiptNumber,
          mpesaCode: params.referenceCode,
          amountKes: params.totalAmountKes,
          paymentCategory: 'contribution',
          providerName: 'AllyMember Push & Portal Inbox',
          sourceApp: 'website',
        },
      });
    }

    if (
      params.totalAmountKes > 0 &&
      /m-?pesa/i.test(paymentMethodStr) &&
      params.memberUid !== 'GROUP'
    ) {
      await notifyTreasurersMshwariTransferNeeded({
        amountKes: params.totalAmountKes,
        mpesaCode: params.referenceCode || receiptNumber,
        memberName: safeMemberName,
        sourceLabel: 'Weekly Contribution',
        relatedEntityType: 'contribution',
        relatedEntityId: contribRef.id,
        actor: params.actor,
        directory: params.directory,
      });
    }

    return receiptNumber;
  } catch (err) {
    if (err instanceof Error && err.message.includes('DUPLICATE_MPESA_TRANSACTION')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, 'contributions');
  }
}

export async function postStandaloneTransaction(params: {
  memberUid: string;
  memberName: string;
  memberCode?: string;
  transactionDate: string;
  type: LedgerTransaction['type'];
  direction: LedgerTransaction['direction'];
  fundCategory: LedgerTransaction['fundCategory'];
  amountKes: number;
  referenceNumber: string;
  paymentMethod?: string;
  description: string;
  issueReceipt: boolean;
  actor: UserAccount;
  directory?: DirectoryMember[];
}): Promise<string> {
  const txRef = doc(collection(db, 'transactions'));
  const auditRef = makeAuditRef();
  const manualNotice = 'Manually recorded by Treasurer; external wallet/bank sync is not enabled.';
  const safeMemberName = ensureSafeMemberName(params.memberName || 'Success Allies Group');
  const safeActorName = ensureSafeActorName(params.actor.displayName);
  const txDateStr = clamp(params.transactionDate, SCHEMA_LIMITS.DATE_MAX);
  const cleanMpesaLockKey = normalizeMpesaRefForLock(params.referenceNumber);
  const categoryLabel =
    params.type === 'penalty_late'
      ? 'Late Arrival Penalty'
      : params.type === 'penalty_absence'
        ? 'Meeting Absence Penalty'
        : params.type === 'contribution_savings'
          ? 'Individual Savings Deposit'
          : params.type === 'contribution_growth'
            ? 'Group Growth Deposit'
            : params.type.replace(/_/g, ' ');

  const shouldCreateReceipt = Boolean(params.issueReceipt && params.memberUid !== 'GROUP');
  const authReceipt = shouldCreateReceipt
    ? await resolveAuthoritativeReceiptDetails({
        transactionId: txRef.id,
        memberUid: params.memberUid,
        memberName: safeMemberName,
        memberCode: params.memberCode,
        category: categoryLabel,
        amountKes: params.amountKes,
        paymentMethod: params.paymentMethod || 'M-Pesa',
        mpesaReference: clamp(params.referenceNumber, SCHEMA_LIMITS.REF_MAX),
        receiptDate: txDateStr,
        directory: params.directory,
      })
    : null;
  const receiptNumber = authReceipt?.receiptNumber || '';

  try {
    await runTransaction(db, async (tx) => {
      if (shouldCreateReceipt && cleanMpesaLockKey) {
        const lockRef = doc(db, 'mpesaReceiptLocks', cleanMpesaLockKey);
        const lockSnap = await tx.get(lockRef);
        if (lockSnap.exists()) {
          const existing = lockSnap.data() as { receiptNumber?: string };
          throw new Error(
            `DUPLICATE_MPESA_TRANSACTION: M-Pesa code ${cleanMpesaLockKey} was already assigned to receipt ${
              existing.receiptNumber || 'EXISTING'
            }. Duplicate receipt blocked.`
          );
        }
        tx.set(lockRef, {
          mpesaReference: cleanMpesaLockKey,
          receiptNumber,
          memberUid: params.memberUid,
          amountKes: params.amountKes,
          issuedByUid: params.actor.uid,
          createdAt: serverTimestamp(),
        });
      }

      tx.set(txRef, {
        memberUid: params.memberUid || 'GROUP',
        memberName: safeMemberName,
        transactionDate: txDateStr,
        type: params.type,
        direction: params.direction,
        fundCategory: params.fundCategory,
        amountKes: params.amountKes,
        referenceNumber: clamp(params.referenceNumber || 'REF', SCHEMA_LIMITS.REF_MAX) || 'REF',
        receiptNumber,
        description: clamp(params.description || 'Verified transaction', 300),
        manualEntryNotice: manualNotice,
        status: 'posted',
        reversalOfId: '',
        actorUid: params.actor.uid,
        actorName: safeActorName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (shouldCreateReceipt && authReceipt) {
        const receiptRef = doc(collection(db, 'receipts'));
        tx.set(
          receiptRef,
          stampReceiptSecurityFields({
            receiptNumber,
            transactionId: txRef.id,
            memberUid: params.memberUid,
            memberName: safeMemberName,
            memberCode: authReceipt.memberCode,
            category: categoryLabel,
            amountKes: params.amountKes,
            growthSplitKes: params.fundCategory === 'group_growth' ? params.amountKes : 0,
            savingsSplitKes: params.fundCategory === 'individual_savings' ? params.amountKes : 0,
            storageAccountLabel:
              params.fundCategory === 'mshwari_holding' ? 'M-Shwari Holding Account' : 'Internal Group Ledger',
            paymentMethod: clamp(params.paymentMethod || 'M-Pesa', 40),
            mpesaReference: clamp(params.referenceNumber, SCHEMA_LIMITS.REF_MAX),
            manualEntryNotice: manualNotice,
            issuedByUid: params.actor.uid,
            issuedByName: safeActorName,
            receiptDate: txDateStr,
            issuedAtEat: authReceipt.issuedAtEat,
            signature: authReceipt.signature || '',
            qrPayload: authReceipt.qrPayload || '',
            status: 'valid' as const,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      }

      tx.set(auditRef, {
        action: 'LEDGER_TX_POSTED',
        entityType: 'transaction',
        entityId: txRef.id,
        summary: clamp(
          `Posted ${params.type} (${params.direction}) KSh ${params.amountKes} for ${safeMemberName}${
            receiptNumber ? ` · Receipt ${receiptNumber}` : ''
          }.`,
          SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
        ),
        actorUid: params.actor.uid,
        actorName: safeActorName,
        actorRole: params.actor.role,
        createdAt: serverTimestamp(),
      });
    });

    const methodStr = String(params.paymentMethod || 'M-Pesa');
    if (
      params.direction === 'credit' &&
      params.fundCategory !== 'mshwari_holding' &&
      params.amountKes > 0 &&
      /m-?pesa/i.test(methodStr)
    ) {
      await notifyTreasurersMshwariTransferNeeded({
        amountKes: params.amountKes,
        mpesaCode: params.referenceNumber || receiptNumber || txRef.id,
        memberName: safeMemberName,
        sourceLabel: params.type.replace(/_/g, ' '),
        relatedEntityType: 'transaction',
        relatedEntityId: txRef.id,
        actor: params.actor,
        directory: params.directory,
      });
    }

    return receiptNumber || txRef.id;
  } catch (err) {
    if (err instanceof Error && err.message.includes('DUPLICATE_MPESA_TRANSACTION')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, 'transactions');
  }
}

export async function revokeDigitalReceipt(params: {
  receipt: DigitalReceipt;
  reason: string;
  actor: UserAccount;
  status?: 'revoked' | 'voided';
}): Promise<void> {
  if (!params.receipt.id) {
    throw new Error('Receipt document ID is required to revoke this receipt.');
  }
  const cleanReason = clamp(params.reason, 280);
  if (cleanReason.length < 3) {
    throw new Error('Enter a clear audit reason (at least 3 characters) before revoking a receipt.');
  }
  if (params.receipt.status !== 'valid') {
    throw new Error(`Receipt ${params.receipt.receiptNumber} is already ${params.receipt.status.toUpperCase()}.`);
  }

  const nextStatus: 'revoked' | 'voided' = params.status === 'voided' ? 'voided' : 'revoked';
  const safeActorName = ensureSafeActorName(params.actor.displayName);
  const nowIso = new Date().toISOString();
  const receiptRef = doc(db, 'receipts', params.receipt.id);
  const auditRef = makeAuditRef();

  try {
    const batch = writeBatch(db);
    batch.update(receiptRef, {
      status: nextStatus,
      revocationReason: cleanReason,
      revokedByUid: params.actor.uid,
      revokedByName: safeActorName,
      revokedAtIso: nowIso,
      updatedAt: serverTimestamp(),
    });
    batch.set(auditRef, {
      action: 'RECEIPT_REVOKED',
      entityType: 'receipt',
      entityId: params.receipt.id,
      summary: clamp(
        `${nextStatus.toUpperCase()} digital receipt ${params.receipt.receiptNumber} (Member: ${params.receipt.memberName}, KSh ${params.receipt.amountKes}) — Reason: ${cleanReason}`,
        SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
      ),
      actorUid: params.actor.uid,
      actorName: safeActorName,
      actorRole: params.actor.role,
      createdAt: serverTimestamp(),
    });
    await batch.commit();

    await notifyServerReceiptRevocation({
      receiptNumber: params.receipt.receiptNumber,
      status: nextStatus,
      reason: cleanReason,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `receipts/${params.receipt.id}`);
  }
}

export async function reverseTransaction(params: {
  tx: LedgerTransaction;
  companionTxs?: LedgerTransaction[];
  reason: string;
  actor: UserAccount;
  linkedContributionId?: string;
  linkedReceiptId?: string;
}): Promise<void> {
  if (!params.tx.id) return;
  const targets = [params.tx, ...(params.companionTxs || [])].filter(
    (t): t is LedgerTransaction & { id: string } => Boolean(t.id) && t.status === 'posted'
  );
  if (targets.length === 0) return;

  const auditRef = makeAuditRef();
  const today = new Date().toISOString().slice(0, 10);
  const safeActorName = ensureSafeActorName(params.actor.displayName);
  const nowIso = new Date().toISOString();

  try {
    const batch = writeBatch(db);
    for (const target of targets) {
      const origRef = doc(db, 'transactions', target.id);
      const revRef = doc(collection(db, 'transactions'));
      const oppositeDirection = target.direction === 'credit' ? 'debit' : 'credit';

      batch.update(origRef, {
        status: 'reversed',
        updatedAt: serverTimestamp(),
      });
      batch.set(revRef, {
        memberUid: target.memberUid,
        memberName: target.memberName,
        transactionDate: today,
        type: 'reversal',
        direction: oppositeDirection,
        fundCategory: target.fundCategory,
        amountKes: target.amountKes,
        referenceNumber: `REV-${target.referenceNumber}`.slice(0, 64),
        receiptNumber: target.receiptNumber,
        description: clamp(`Reversal of ${target.id}: ${params.reason}`, 300),
        manualEntryNotice: 'Correction reversal entry recorded by Treasurer.',
        status: 'posted',
        reversalOfId: target.id,
        actorUid: params.actor.uid,
        actorName: safeActorName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    if (params.linkedContributionId) {
      batch.update(doc(db, 'contributions', params.linkedContributionId), {
        status: 'reversed',
        notes: clamp(`Reversed: ${params.reason}`, SCHEMA_LIMITS.NOTE_MAX),
        updatedAt: serverTimestamp(),
      });
    }

    if (params.linkedReceiptId) {
      batch.update(doc(db, 'receipts', params.linkedReceiptId), {
        status: 'voided',
        revocationReason: clamp(`Payment reversed: ${params.reason}`, 280),
        revokedByUid: params.actor.uid,
        revokedByName: safeActorName,
        revokedAtIso: nowIso,
        updatedAt: serverTimestamp(),
      });
    }

    const totalReversedKes = targets.reduce((sum, t) => sum + t.amountKes, 0);
    batch.set(auditRef, {
      action: 'LEDGER_TX_REVERSED',
      entityType: 'transaction',
      entityId: params.tx.id,
      summary: clamp(
        `Reversed ${targets.length} transaction(s) totaling KSh ${totalReversedKes}${
          params.tx.receiptNumber ? ` (Voided receipt ${params.tx.receiptNumber})` : ''
        }: ${params.reason}`,
        SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
      ),
      actorUid: params.actor.uid,
      actorName: safeActorName,
      actorRole: params.actor.role,
      createdAt: serverTimestamp(),
    });
    await batch.commit();

    if (params.tx.receiptNumber) {
      await notifyServerReceiptRevocation({
        receiptNumber: params.tx.receiptNumber,
        status: 'voided',
        reason: params.reason,
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `transactions/${params.tx.id}`);
  }
}

export async function applyForLoan(params: {
  member: UserAccount;
  principalKes: number;
  interestRatePercent?: number;
  purpose: string;
  eligibilityNote: string;
  groupConfig?: GroupConfig;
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
  directory?: DirectoryMember[];
  existingOpenLoanId?: string;
}): Promise<string> {
  const effectiveCfg =
    params.groupConfig || {
      ...DEFAULT_GROUP_CONFIG,
      updatedByUid: 'system',
      updatedByName: 'System',
    };
  const elig = evaluateLoanEligibility(effectiveCfg, params.member.joinedDate, getTodayNairobiIso());
  if (!elig.isLoanProgrammeActive || !elig.eligible) {
    throw new Error(WAITING_PERIOD_POLICY_MESSAGE);
  }
  const loanRef = doc(collection(db, 'loans'));
  try {
    await setDoc(loanRef, {
      memberUid: params.member.uid,
      memberName: clamp(params.member.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      principalKes: params.principalKes,
      interestRatePercent: Number(params.interestRatePercent) || 3,
      purpose: clamp(params.purpose, 300),
      eligibilityNote: clamp(params.eligibilityNote, 240),
      status: 'pending_treasurer_review',
      reviewedByUid: '',
      reviewedByName: '',
      dueDate: '',
      repaymentSourceCategory: clamp(params.repaymentSourceCategory || 'Other', 60),
      declaredMonthlyCapacityKes: Math.max(0, Number(params.declaredMonthlyCapacityKes) || 0),
      repaymentFrequency: params.repaymentFrequency || 'monthly',
      proposedInstallmentKes: Math.max(0, Number(params.proposedInstallmentKes) || 0),
      proposedDurationMonths: Math.max(1, Math.min(60, Math.round(Number(params.proposedDurationMonths) || 3))),
      calculationMethod: clamp(
        params.calculationMethod || '3% per month simple reducing balance',
        120
      ),
      affordabilityFlag: params.affordabilityFlag || 'affordable',
      savaRatingScore: Math.max(0, Math.min(100, Math.round(Number(params.savaRatingScore) || 0))),
      savaRatingSummary: clamp(params.savaRatingSummary || '', 300),
      recommendedCeilingKes: Math.max(0, Number(params.recommendedCeilingKes) || 0),
      treasurerRecommendation: '',
      treasurerNote: '',
      treasurerReviewedByUid: '',
      treasurerReviewedByName: '',
      treasurerReviewedAtIso: '',
      chairNote: '',
      recoveryStatus: 'none',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // Notify Treasurer(s) and Admin(s)
    if (params.directory && params.directory.length > 0) {
      const treasurers = getOfficerUidsFromDirectory(params.directory, ['treasurer', 'assistant_treasurer', 'admin']);
      for (const officer of treasurers) {
        if (officer.uid === params.member.uid) continue;
        await createInAppNotification({
          targetUid: officer.uid,
          targetRole: officer.role,
          senderUid: params.member.uid,
          senderName: params.member.displayName,
          category: 'loan_application',
          title: `New Loan Application: ${params.member.displayName}`,
          message: `${params.member.displayName} applied for ${formatKes(params.principalKes)} (${params.repaymentSourceCategory || 'Member plan'}). Stage 1 Treasurer assessment required.`,
          relatedEntityType: 'loan',
          relatedEntityId: loanRef.id,
        });
      }
    }

    // Notify Borrower confirmation
    await createInAppNotification({
      targetUid: params.member.uid,
      targetRole: params.member.role,
      senderUid: params.member.uid,
      senderName: params.member.displayName,
      category: 'loan_application',
      title: 'Loan Application Submitted',
      message: `Your loan application for ${formatKes(params.principalKes)} has been received and routed to the Treasurer for Stage 1 financial assessment.`,
      relatedEntityType: 'loan',
      relatedEntityId: loanRef.id,
    });

    // If duplicate concurrent open/pending loan exists, log an anomaly alert for officer review
    if (params.existingOpenLoanId) {
      await createFraudAlert({
        actor: params.member,
        payload: detectDuplicateLoanApplicationAnomaly({
          memberUid: params.member.uid,
          memberName: params.member.displayName,
          existingLoanId: params.existingOpenLoanId,
        }),
      });
    }

    return loanRef.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'loans');
  }
}

export async function resubmitClarifiedLoan(params: {
  loan: LoanRecord;
  member: UserAccount;
  purpose: string;
  repaymentSourceCategory: string;
  declaredMonthlyCapacityKes: number;
  repaymentFrequency: RepaymentFrequency;
  proposedInstallmentKes: number;
  proposedDurationMonths: number;
  affordabilityFlag: 'affordable' | 'tight' | 'unaffordable_review_required';
  directory?: DirectoryMember[];
}): Promise<void> {
  if (!params.loan.id) return;
  if (params.loan.memberUid !== params.member.uid) {
    throw new Error('Only the loan applicant may resubmit a clarification update.');
  }
  const loanRef = doc(db, 'loans', params.loan.id);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(loanRef);
      if (!snap.exists()) throw new Error('Loan record not found.');
      const cur = snap.data() as LoanRecord;
      if (cur.status !== 'clarification_requested') {
        throw new Error('Only loans with clarification requested can be resubmitted.');
      }
      tx.update(loanRef, {
        purpose: clamp(params.purpose, 300),
        repaymentSourceCategory: clamp(params.repaymentSourceCategory, 60),
        declaredMonthlyCapacityKes: Math.max(0, Number(params.declaredMonthlyCapacityKes) || 0),
        repaymentFrequency: params.repaymentFrequency,
        proposedInstallmentKes: Math.max(0, Number(params.proposedInstallmentKes) || 0),
        proposedDurationMonths: Math.max(1, Math.min(60, Math.round(params.proposedDurationMonths || 3))),
        affordabilityFlag: params.affordabilityFlag,
        status: 'pending_treasurer_review',
        updatedAt: serverTimestamp(),
      });
    });

    if (params.directory && params.directory.length > 0) {
      const treasurers = getOfficerUidsFromDirectory(params.directory, ['treasurer', 'assistant_treasurer', 'admin']);
      for (const officer of treasurers) {
        if (officer.uid === params.member.uid) continue;
        await createInAppNotification({
          targetUid: officer.uid,
          targetRole: officer.role,
          senderUid: params.member.uid,
          senderName: params.member.displayName,
          category: 'loan_application',
          title: `Loan Clarification Resubmitted: ${params.member.displayName}`,
          message: `${params.member.displayName} updated their repayment plan (${formatKes(params.proposedInstallmentKes)} / ${params.repaymentFrequency}) and resubmitted for Stage 1 Treasurer review.`,
          relatedEntityType: 'loan',
          relatedEntityId: params.loan.id,
        });
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `loans/${params.loan.id}`);
  }
}

export async function submitTreasurerLoanReview(params: {
  loan: LoanRecord;
  recommendation: Exclude<TreasurerLoanRecommendation, ''>;
  treasurerNote: string;
  amendedPrincipalKes?: number;
  amendedInstallmentKes?: number;
  amendedDurationMonths?: number;
  proposedDueDate?: string;
  actor: UserAccount;
  directory?: DirectoryMember[];
}): Promise<void> {
  if (!params.loan.id) return;
  if (params.loan.memberUid === params.actor.uid) {
    throw new Error('Conflict of interest guard: You cannot review your own loan application.');
  }
  const loanRef = doc(db, 'loans', params.loan.id);
  const auditRef = makeAuditRef();
  const nextStatus =
    params.recommendation === 'clarification_requested'
      ? 'clarification_requested'
      : 'pending_chairperson_review';
  const nowIso = new Date().toISOString().slice(0, 19);

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(loanRef);
      if (!snap.exists()) throw new Error('Loan record not found.');
      const cur = snap.data() as LoanRecord;
      if (cur.memberUid === params.actor.uid) {
        throw new Error('You cannot review your own loan application.');
      }
      if (
        cur.status !== 'pending_treasurer_review' &&
        cur.status !== 'pending_review' &&
        cur.status !== 'clarification_requested'
      ) {
        throw new Error(`Loan is currently "${cur.status}" and is no longer awaiting Stage 1 Treasurer review.`);
      }

      tx.update(loanRef, {
        status: nextStatus,
        principalKes:
          typeof params.amendedPrincipalKes === 'number' && params.amendedPrincipalKes > 0
            ? params.amendedPrincipalKes
            : cur.principalKes,
        proposedInstallmentKes:
          typeof params.amendedInstallmentKes === 'number' && params.amendedInstallmentKes > 0
            ? params.amendedInstallmentKes
            : cur.proposedInstallmentKes || 0,
        proposedDurationMonths:
          typeof params.amendedDurationMonths === 'number' && params.amendedDurationMonths >= 1
            ? params.amendedDurationMonths
            : cur.proposedDurationMonths || 3,
        dueDate: clamp(params.proposedDueDate ?? cur.dueDate ?? '', SCHEMA_LIMITS.DATE_MAX),
        treasurerRecommendation: params.recommendation,
        treasurerNote: clamp(params.treasurerNote, 400),
        treasurerReviewedByUid: params.actor.uid,
        treasurerReviewedByName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
        treasurerReviewedAtIso: nowIso,
        updatedAt: serverTimestamp(),
      });

      tx.set(auditRef, {
        action: `LOAN_TREASURER_${params.recommendation.toUpperCase()}`,
        entityType: 'loan',
        entityId: params.loan.id!,
        summary: clamp(
          `Treasurer Stage 1 review for ${cur.memberName} (${formatKes(params.amendedPrincipalKes || cur.principalKes)}): ${params.recommendation}. ${params.treasurerNote}`,
          SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
        ),
        actorUid: params.actor.uid,
        actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
        actorRole: params.actor.role,
        createdAt: serverTimestamp(),
      });
    });

    if (params.directory && nextStatus === 'pending_chairperson_review') {
      const chairs = getOfficerUidsFromDirectory(params.directory, ['chairperson', 'admin']);
      for (const chair of chairs) {
        if (chair.uid === params.loan.memberUid) continue;
        await createInAppNotification({
          targetUid: chair.uid,
          targetRole: chair.role,
          senderUid: params.actor.uid,
          senderName: params.actor.displayName,
          category: 'loan_review',
          title: `Loan Ready for Final Decision: ${params.loan.memberName}`,
          message: `Treasurer ${params.actor.displayName} submitted recommendation (${params.recommendation.replace(/_/g, ' ')}) for ${formatKes(params.amendedPrincipalKes || params.loan.principalKes)}.`,
          relatedEntityType: 'loan',
          relatedEntityId: params.loan.id,
        });
      }
    }

    await createInAppNotification({
      targetUid: params.loan.memberUid,
      targetRole: 'member',
      senderUid: params.actor.uid,
      senderName: params.actor.displayName,
      category: 'loan_review',
      title:
        nextStatus === 'clarification_requested'
          ? 'Loan Clarification Requested by Treasurer'
          : 'Loan Forwarded to Chairperson for Final Decision',
      message:
        nextStatus === 'clarification_requested'
          ? `The Treasurer requested clarification on your loan request: ${params.treasurerNote || 'Please update your repayment plan.'}`
          : `The Treasurer has completed financial assessment on your loan application and forwarded it to the Chairperson for final review.`,
      relatedEntityType: 'loan',
      relatedEntityId: params.loan.id,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `loans/${params.loan.id}`);
  }
}

export async function reviewLoanApplication(params: {
  loan: LoanRecord;
  decision: 'approved' | 'rejected' | 'clarification_requested';
  interestRatePercent: number;
  dueDate: string;
  eligibilityNote: string;
  chairNote?: string;
  amendedPrincipalKes?: number;
  amendedInstallmentKes?: number;
  nextDueDate?: string;
  actor: UserAccount;
  directory?: DirectoryMember[];
}): Promise<void> {
  if (!params.loan.id) return;
  if (params.loan.memberUid === params.actor.uid) {
    throw new Error('Conflict of interest guard: You cannot approve or reject your own loan.');
  }
  const loanRef = doc(db, 'loans', params.loan.id);
  const auditRef = makeAuditRef();
  const finalRate = Number(params.interestRatePercent) || 3;
  const finalPrincipal =
    typeof params.amendedPrincipalKes === 'number' && params.amendedPrincipalKes > 0
      ? params.amendedPrincipalKes
      : params.loan.principalKes;

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(loanRef);
      if (!snap.exists()) throw new Error('Loan record not found.');
      const cur = snap.data() as LoanRecord;
      if (cur.memberUid === params.actor.uid) {
        throw new Error('You cannot approve or reject your own loan.');
      }
      if (
        cur.status !== 'pending_chairperson_review' &&
        cur.status !== 'pending_treasurer_review' &&
        cur.status !== 'pending_review' &&
        cur.status !== 'clarification_requested'
      ) {
        throw new Error(`Loan is currently "${cur.status}" and cannot be decided again.`);
      }

      tx.update(loanRef, {
        status: params.decision,
        principalKes: finalPrincipal,
        reviewedByUid: params.actor.uid,
        reviewedByName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
        interestRatePercent: finalRate,
        dueDate: clamp(params.dueDate, SCHEMA_LIMITS.DATE_MAX),
        nextDueDate: clamp(params.nextDueDate || params.dueDate, SCHEMA_LIMITS.DATE_MAX),
        nextInstallmentKes:
          typeof params.amendedInstallmentKes === 'number' && params.amendedInstallmentKes > 0
            ? params.amendedInstallmentKes
            : cur.proposedInstallmentKes || finalPrincipal,
        eligibilityNote: clamp(params.eligibilityNote, 240),
        chairNote: clamp(params.chairNote || params.eligibilityNote, 400),
        updatedAt: serverTimestamp(),
      });

      tx.set(auditRef, {
        action: `LOAN_${params.decision.toUpperCase()}`,
        entityType: 'loan',
        entityId: params.loan.id!,
        summary: clamp(
          `Chairperson ${params.decision} loan of ${formatKes(finalPrincipal)} for ${cur.memberName} (interest ${finalRate}%/mo reducing balance). ${params.chairNote || ''}`,
          SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
        ),
        actorUid: params.actor.uid,
        actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
        actorRole: params.actor.role,
        createdAt: serverTimestamp(),
      });
    });

    // Exact Phase 5 Member Notification
    if (params.decision === 'approved') {
      await createInAppNotification({
        targetUid: params.loan.memberUid,
        targetRole: 'member',
        senderUid: params.actor.uid,
        senderName: params.actor.displayName,
        category: 'loan_decision',
        title: 'Success Allies Loan Approved',
        message: buildLoanApprovedMessage(finalPrincipal, finalRate),
        relatedEntityType: 'loan',
        relatedEntityId: params.loan.id,
      });

      if (params.directory) {
        const treasurers = getOfficerUidsFromDirectory(params.directory, ['treasurer', 'assistant_treasurer', 'admin']);
        for (const t of treasurers) {
          if (t.uid === params.loan.memberUid) continue;
          await createInAppNotification({
            targetUid: t.uid,
            targetRole: t.role,
            senderUid: params.actor.uid,
            senderName: params.actor.displayName,
            category: 'loan_decision',
            title: `Loan Approved for Disbursement: ${params.loan.memberName}`,
            message: `Chairperson ${params.actor.displayName} approved ${formatKes(finalPrincipal)} for ${params.loan.memberName}. Please disburse and generate the disbursement receipt once paid out.`,
            relatedEntityType: 'loan',
            relatedEntityId: params.loan.id,
          });
        }
      }
    } else if (params.decision === 'rejected') {
      await createInAppNotification({
        targetUid: params.loan.memberUid,
        targetRole: 'member',
        senderUid: params.actor.uid,
        senderName: params.actor.displayName,
        category: 'loan_decision',
        title: 'Loan Application Not Approved',
        message: LOAN_REJECTED_MESSAGE,
        relatedEntityType: 'loan',
        relatedEntityId: params.loan.id,
      });
    } else {
      await createInAppNotification({
        targetUid: params.loan.memberUid,
        targetRole: 'member',
        senderUid: params.actor.uid,
        senderName: params.actor.displayName,
        category: 'loan_decision',
        title: 'Chairperson Requested Loan Clarification',
        message: params.chairNote || 'Please update your proposed repayment schedule in My Loans.',
        relatedEntityType: 'loan',
        relatedEntityId: params.loan.id,
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `loans/${params.loan.id}`);
  }
}

export async function disburseApprovedLoan(params: {
  loan: LoanRecord;
  disburseDate: string;
  referenceCode: string;
  nextDueDate?: string;
  nextInstallmentKes?: number;
  groupConfig?: GroupConfig;
  actor: UserAccount;
  directory?: DirectoryMember[];
}): Promise<{ receiptNumber: string }> {
  if (!params.loan.id) return { receiptNumber: '' };
  if (params.loan.memberUid === params.actor.uid) {
    throw new Error('Conflict of interest guard: You cannot disburse your own loan.');
  }
  const activationDateIso =
    params.groupConfig?.loanActivationDateIso &&
    /^\d{4}-\d{2}-\d{2}$/.test(params.groupConfig.loanActivationDateIso)
      ? params.groupConfig.loanActivationDateIso
      : OFFICIAL_LOAN_ACTIVATION_DATE_ISO;
  const todayEat = getTodayNairobiIso();
  if (todayEat < activationDateIso) {
    throw new Error(
      `Loan disbursements are locked until ${activationDateIso} (26 October 2027, Africa/Nairobi). Current available limit is KSh 0.00.`
    );
  }

  const loanRef = doc(db, 'loans', params.loan.id);
  const txRef = doc(collection(db, 'transactions'));
  const receiptRef = doc(collection(db, 'receipts'));
  const auditRef = makeAuditRef();
  const disbursedAmount = params.loan.principalKes;
  const disburseDateStr = clamp(params.disburseDate, SCHEMA_LIMITS.DATE_MAX);
  const cleanMpesaLockKey = normalizeMpesaRefForLock(params.referenceCode);

  const authReceipt = await resolveAuthoritativeReceiptDetails({
    transactionId: txRef.id,
    memberUid: params.loan.memberUid,
    memberName: params.loan.memberName,
    category: 'Loan Disbursement',
    amountKes: disbursedAmount,
    paymentMethod: 'M-Pesa',
    mpesaReference: clamp(params.referenceCode, SCHEMA_LIMITS.REF_MAX),
    receiptDate: disburseDateStr,
    directory: params.directory,
  });
  const receiptNumber = authReceipt.receiptNumber;

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(loanRef);
      if (!snap.exists()) throw new Error('Loan record not found.');
      const cur = snap.data() as LoanRecord;

      if (cur.status !== 'approved') {
        throw new Error(
          `DOUBLE_DISBURSEMENT_BLOCKED: Loan status is "${cur.status}" (must be "approved" before disbursement).`
        );
      }

      if (cleanMpesaLockKey) {
        const lockRef = doc(db, 'mpesaReceiptLocks', cleanMpesaLockKey);
        const lockSnap = await tx.get(lockRef);
        if (lockSnap.exists()) {
          const existing = lockSnap.data() as { receiptNumber?: string };
          throw new Error(
            `DUPLICATE_MPESA_TRANSACTION: M-Pesa code ${cleanMpesaLockKey} was already assigned to receipt ${
              existing.receiptNumber || 'EXISTING'
            }.`
          );
        }
        tx.set(lockRef, {
          mpesaReference: cleanMpesaLockKey,
          receiptNumber,
          memberUid: cur.memberUid,
          amountKes: cur.principalKes,
          issuedByUid: params.actor.uid,
          createdAt: serverTimestamp(),
        });
      }

      const defaultFirstDue =
        params.nextDueDate ||
        cur.nextDueDate ||
        cur.dueDate ||
        params.disburseDate;

      tx.update(loanRef, {
        status: 'disbursed',
        dueDate: cur.dueDate || defaultFirstDue,
        disbursedDate: disburseDateStr,
        disbursedAmountKes: cur.principalKes,
        disbursementRef: clamp(params.referenceCode, SCHEMA_LIMITS.REF_MAX),
        disbursementReceiptNumber: receiptNumber,
        disbursedByUid: params.actor.uid,
        disbursedByName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
        nextDueDate: clamp(defaultFirstDue, SCHEMA_LIMITS.DATE_MAX),
        nextInstallmentKes:
          typeof params.nextInstallmentKes === 'number' && params.nextInstallmentKes > 0
            ? params.nextInstallmentKes
            : cur.nextInstallmentKes || cur.proposedInstallmentKes || cur.principalKes,
        updatedAt: serverTimestamp(),
      });

      tx.set(txRef, {
        memberUid: cur.memberUid,
        memberName: cur.memberName,
        transactionDate: disburseDateStr,
        type: 'loan_disbursement',
        direction: 'debit',
        fundCategory: 'loan_receivable',
        amountKes: cur.principalKes,
        referenceNumber: clamp(params.referenceCode, SCHEMA_LIMITS.REF_MAX),
        receiptNumber,
        description: clamp(`Loan disbursed (${cur.purpose}) · Receipt ${receiptNumber}`, 300),
        manualEntryNotice: 'Manually recorded disbursement by Treasurer.',
        status: 'posted',
        reversalOfId: '',
        actorUid: params.actor.uid,
        actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.set(
        receiptRef,
        stampReceiptSecurityFields({
          receiptNumber,
          transactionId: txRef.id,
          memberUid: cur.memberUid,
          memberName: cur.memberName,
          memberCode: authReceipt.memberCode,
          category: 'Loan Disbursement',
          amountKes: cur.principalKes,
          growthSplitKes: 0,
          savingsSplitKes: 0,
          storageAccountLabel: clamp(`Payout Ref: ${params.referenceCode}`, 80),
          paymentMethod: 'M-Pesa',
          mpesaReference: clamp(params.referenceCode, SCHEMA_LIMITS.REF_MAX),
          manualEntryNotice: 'Official Loan Disbursement Receipt recorded by Treasurer.',
          issuedByUid: params.actor.uid,
          issuedByName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
          receiptDate: disburseDateStr,
          issuedAtEat: authReceipt.issuedAtEat,
          signature: authReceipt.signature || '',
          qrPayload: authReceipt.qrPayload || '',
          status: 'valid' as const,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );

      tx.set(auditRef, {
        action: 'LOAN_DISBURSED',
        entityType: 'loan',
        entityId: params.loan.id!,
        summary: `Disbursed loan ${formatKes(cur.principalKes)} to ${cur.memberName} on ${params.disburseDate} (Ref ${params.referenceCode}, Receipt ${receiptNumber}).`,
        actorUid: params.actor.uid,
        actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
        actorRole: params.actor.role,
        createdAt: serverTimestamp(),
      });
    });

    await createInAppNotification({
      targetUid: params.loan.memberUid,
      targetRole: 'member',
      senderUid: params.actor.uid,
      senderName: params.actor.displayName,
      category: 'loan_disbursement',
      title: 'Loan Disbursed & Receipt Ready',
      message: `Your approved loan of ${formatKes(disbursedAmount)} has been disbursed (Ref: ${params.referenceCode}). Official Disbursement Receipt ${receiptNumber} is ready in your Loans & Receipts tabs.`,
      relatedEntityType: 'loan',
      relatedEntityId: params.loan.id,
    });

    return { receiptNumber };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('DOUBLE_DISBURSEMENT_BLOCKED')) {
      await createFraudAlert({
        actor: params.actor,
        payload: detectDoubleDisbursementAnomaly({ loan: params.loan }),
      });
      throw new Error(msg.replace('DOUBLE_DISBURSEMENT_BLOCKED: ', ''));
    }
    handleFirestoreError(err, OperationType.UPDATE, `loans/${params.loan.id}`);
  }
}

export async function recordLoanRepayment(params: {
  loan: LoanRecord;
  principalPortionKes: number;
  interestPortionKes: number;
  repaymentDate: string;
  referenceCode: string;
  notes: string;
  markRepaid?: boolean;
  existingRepayments?: RepaymentRecord[];
  existingTransactions?: LedgerTransaction[];
  nextDueDate?: string;
  actor: UserAccount;
  directory?: DirectoryMember[];
}): Promise<{ receiptNumber: string; fullyRepaid: boolean }> {
  if (!params.loan.id) return { receiptNumber: '', fullyRepaid: false };
  const total = Math.round((params.principalPortionKes + params.interestPortionKes) * 100) / 100;
  if (total <= 0) {
    throw new Error('Repayment total must be greater than KSh 0.');
  }

  // Guard duplicate repayment reference
  const cleanRef = params.referenceCode.trim().toUpperCase();
  if (
    cleanRef &&
    cleanRef !== 'CASH' &&
    params.existingTransactions?.some(
      (t) => t.status === 'posted' && (t.referenceNumber || '').trim().toUpperCase() === cleanRef
    )
  ) {
    await createFraudAlert({
      actor: params.actor,
      payload: detectDuplicateRepaymentRefAnomaly({ loan: params.loan, referenceCode: cleanRef }),
    });
    throw new Error(`Duplicate repayment reference "${cleanRef}" detected and blocked.`);
  }

  const position = computeLoanLivePosition({
    loan: params.loan,
    repayments: params.existingRepayments || [],
    asOfDate: params.repaymentDate,
  });

  if (total > position.totalOutstandingKes + 2 && position.totalOutstandingKes > 0) {
    await createFraudAlert({
      actor: params.actor,
      payload: detectLoanOverpaymentAttempt({
        loan: params.loan,
        attemptedAmountKes: total,
        remainingTotalKes: position.totalOutstandingKes,
      }),
    });
    throw new Error(
      `Repayment (${formatKes(total)}) exceeds remaining principal + accrued interest (${formatKes(position.totalOutstandingKes)}).`
    );
  }

  const repayRef = doc(collection(db, 'repayments'));
  const loanRef = doc(db, 'loans', params.loan.id);
  const receiptRef = doc(collection(db, 'receipts'));
  const auditRef = makeAuditRef();
  const repayDateStr = clamp(params.repaymentDate, SCHEMA_LIMITS.DATE_MAX);
  const cleanMpesaLockKey = normalizeMpesaRefForLock(params.referenceCode);

  const authReceipt = await resolveAuthoritativeReceiptDetails({
    transactionId: repayRef.id,
    memberUid: params.loan.memberUid,
    memberName: params.loan.memberName,
    category: 'Loan Repayment',
    amountKes: total,
    paymentMethod: 'M-Pesa',
    mpesaReference: clamp(params.referenceCode, SCHEMA_LIMITS.REF_MAX),
    receiptDate: repayDateStr,
    directory: params.directory,
  });
  const receiptNumber = authReceipt.receiptNumber;

  const remainingPrincipalAfter = Math.max(
    0,
    position.remainingPrincipalKes - params.principalPortionKes
  );
  const remainingInterestAfter = Math.max(
    0,
    position.remainingInterestKes - params.interestPortionKes
  );
  const autoCleared = remainingPrincipalAfter <= 0.5 && remainingInterestAfter <= 0.5;
  const shouldMarkClearancePending = Boolean(params.markRepaid || autoCleared);

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(loanRef);
      if (!snap.exists()) throw new Error('Loan record not found.');
      const cur = snap.data() as LoanRecord;
      if (cur.status !== 'disbursed' && cur.status !== 'overdue') {
        throw new Error(`Cannot post repayment against loan with status "${cur.status}".`);
      }

      if (cleanMpesaLockKey) {
        const lockRef = doc(db, 'mpesaReceiptLocks', cleanMpesaLockKey);
        const lockSnap = await tx.get(lockRef);
        if (lockSnap.exists()) {
          const existing = lockSnap.data() as { receiptNumber?: string };
          throw new Error(
            `DUPLICATE_MPESA_TRANSACTION: M-Pesa code ${cleanMpesaLockKey} was already assigned to receipt ${
              existing.receiptNumber || 'EXISTING'
            }. Duplicate receipt blocked.`
          );
        }
        tx.set(lockRef, {
          mpesaReference: cleanMpesaLockKey,
          receiptNumber,
          memberUid: cur.memberUid,
          amountKes: total,
          issuedByUid: params.actor.uid,
          createdAt: serverTimestamp(),
        });
      }

      tx.set(repayRef, {
        loanId: params.loan.id!,
        memberUid: cur.memberUid,
        memberName: cur.memberName,
        amountKes: total,
        principalPortionKes: params.principalPortionKes,
        interestPortionKes: params.interestPortionKes,
        receiptNumber,
        repaymentDate: repayDateStr,
        recordedByUid: params.actor.uid,
        recordedByName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
        notes: clamp(params.notes, SCHEMA_LIMITS.NOTE_MAX),
        createdAt: serverTimestamp(),
      });

      if (params.principalPortionKes > 0) {
        const pTxRef = doc(collection(db, 'transactions'));
        tx.set(pTxRef, {
          memberUid: cur.memberUid,
          memberName: cur.memberName,
          transactionDate: repayDateStr,
          type: 'loan_repayment',
          direction: 'credit',
          fundCategory: 'loan_receivable',
          amountKes: params.principalPortionKes,
          referenceNumber: clamp(params.referenceCode, SCHEMA_LIMITS.REF_MAX),
          receiptNumber,
          description: clamp(`Loan principal repayment for loan ${params.loan.id}`, 300),
          manualEntryNotice: 'Manually recorded loan repayment by Treasurer.',
          status: 'posted',
          reversalOfId: '',
          actorUid: params.actor.uid,
          actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if (params.interestPortionKes > 0) {
        const iTxRef = doc(collection(db, 'transactions'));
        tx.set(iTxRef, {
          memberUid: cur.memberUid,
          memberName: cur.memberName,
          transactionDate: repayDateStr,
          type: 'loan_interest',
          direction: 'credit',
          fundCategory: 'interest_income',
          amountKes: params.interestPortionKes,
          referenceNumber: clamp(params.referenceCode, SCHEMA_LIMITS.REF_MAX),
          receiptNumber,
          description: clamp(`Loan interest repayment (to Group Growth pool) for loan ${params.loan.id}`, 300),
          manualEntryNotice: 'Manually recorded loan interest by Treasurer.',
          status: 'posted',
          reversalOfId: '',
          actorUid: params.actor.uid,
          actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(
        receiptRef,
        stampReceiptSecurityFields({
          receiptNumber,
          transactionId: repayRef.id,
          memberUid: cur.memberUid,
          memberName: cur.memberName,
          memberCode: authReceipt.memberCode,
          category: 'Loan Repayment',
          amountKes: total,
          growthSplitKes: params.interestPortionKes,
          savingsSplitKes: 0,
          storageAccountLabel: 'Internal Group Ledger',
          paymentMethod: 'M-Pesa',
          mpesaReference: clamp(params.referenceCode, SCHEMA_LIMITS.REF_MAX),
          manualEntryNotice: 'Manually recorded loan repayment by Treasurer.',
          issuedByUid: params.actor.uid,
          issuedByName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
          receiptDate: repayDateStr,
          issuedAtEat: authReceipt.issuedAtEat,
          signature: authReceipt.signature || '',
          qrPayload: authReceipt.qrPayload || '',
          status: 'valid' as const,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );

      if (shouldMarkClearancePending) {
        tx.update(loanRef, {
          status: 'repaid_clearance_pending',
          nextInstallmentKes: 0,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.update(loanRef, {
          status: 'disbursed',
          nextDueDate: clamp(params.nextDueDate || cur.nextDueDate || cur.dueDate, SCHEMA_LIMITS.DATE_MAX),
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(auditRef, {
        action: shouldMarkClearancePending
          ? 'LOAN_REPAID_CLEARANCE_PENDING'
          : 'LOAN_REPAYMENT_RECORDED',
        entityType: 'repayment',
        entityId: repayRef.id,
        summary: clamp(
          `Recorded repayment ${formatKes(total)} (Principal ${formatKes(params.principalPortionKes)}, Interest ${formatKes(params.interestPortionKes)}) for ${cur.memberName}. ${shouldMarkClearancePending ? 'Balance is now KSh 0 — awaiting Loan Clearance Certificate.' : ''}`,
          SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
        ),
        actorUid: params.actor.uid,
        actorName: ensureSafeActorName(params.actor.displayName),
        actorRole: params.actor.role,
        createdAt: serverTimestamp(),
      });
    });

    await createInAppNotification({
      targetUid: params.loan.memberUid,
      targetRole: 'member',
      senderUid: params.actor.uid,
      senderName: params.actor.displayName,
      category: shouldMarkClearancePending ? 'loan_clearance' : 'loan_repayment',
      title: shouldMarkClearancePending
        ? 'Loan Fully Repaid — Clearance Certificate Pending'
        : 'Loan Repayment Receipt Issued',
      message: shouldMarkClearancePending
        ? `Your repayment of ${formatKes(total)} (Receipt ${receiptNumber}) has cleared your loan balance to KSh 0. The Treasurer can now issue your official Loan Clearance Certificate.`
        : `Your loan repayment of ${formatKes(total)} was recorded (Receipt ${receiptNumber}). Estimated remaining balance: ${formatKes(remainingPrincipalAfter + remainingInterestAfter)}.`,
      relatedEntityType: 'loan',
      relatedEntityId: params.loan.id,
      deliveryLog: {
        memberName: params.loan.memberName,
        receiptNumber,
        mpesaCode: params.referenceCode,
        amountKes: total,
        paymentCategory: 'loan_repayment',
        providerName: 'AllyMember Push & Portal Inbox',
        sourceApp: 'website',
      },
    });

    if (shouldMarkClearancePending && params.directory) {
      const officers = getOfficerUidsFromDirectory(params.directory, ['treasurer', 'assistant_treasurer', 'chairperson', 'admin']);
      for (const off of officers) {
        if (off.uid === params.loan.memberUid) continue;
        await createInAppNotification({
          targetUid: off.uid,
          targetRole: off.role,
          senderUid: params.actor.uid,
          senderName: params.actor.displayName,
          category: 'loan_clearance',
          title: `Ready for Loan Clearance Certificate: ${params.loan.memberName}`,
          message: `Loan ${params.loan.id} has reached zero balance. Use "Generate Loan Clearance Certificate" in the Treasurer Loan Centre.`,
          relatedEntityType: 'loan',
          relatedEntityId: params.loan.id,
        });
      }
    }

    return { receiptNumber, fullyRepaid: shouldMarkClearancePending };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'repayments');
  }
}

export async function generateLoanClearanceCertificate(params: {
  loan: LoanRecord;
  repayments: RepaymentRecord[];
  memberCode: string;
  actor: UserAccount;
  isReissue?: boolean;
  reissueReason?: string;
  directory?: DirectoryMember[];
}): Promise<LoanClearanceCertificateRecord> {
  if (!params.loan.id) {
    throw new Error('Loan ID is required to generate a clearance certificate.');
  }
  if (params.loan.memberUid === params.actor.uid) {
    throw new Error('Conflict of interest guard: You cannot issue your own Loan Clearance Certificate.');
  }
  if (params.isReissue && !params.reissueReason?.trim()) {
    throw new Error('Provide an authorization reason before reissuing a duplicate clearance certificate.');
  }

  const loanId = params.loan.id;
  const certId = params.isReissue ? `cert_${loanId}_re_${Date.now()}` : `cert_${loanId}`;
  const certRef = doc(db, 'loanClearanceCertificates', certId);
  const loanRef = doc(db, 'loans', loanId);
  const auditRef = makeAuditRef();

  const position = computeLoanLivePosition({
    loan: params.loan,
    repayments: params.repayments,
  });

  if (position.remainingPrincipalKes > 0.5 || position.remainingInterestKes > 0.5) {
    throw new Error(
      `Loan still has an outstanding balance of ${formatKes(position.totalOutstandingKes)}. Clearance certificate requires zero balance.`
    );
  }

  const clearanceDate = getTodayNairobiIso();
  const finalRepayDate =
    params.repayments
      .filter((r) => r.loanId === loanId)
      .map((r) => r.repaymentDate)
      .sort()
      .slice(-1)[0] || clearanceDate;
  const certificateNumber = generateClearanceCertificateNumber();

  const certRecord: Omit<LoanClearanceCertificateRecord, 'createdAt'> = {
    id: certId,
    certificateNumber,
    loanId,
    memberUid: params.loan.memberUid,
    memberName: clamp(params.loan.memberName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
    memberCode: clamp(params.memberCode || 'Verified', 24),
    originalPrincipalKes: params.loan.principalKes,
    totalInterestPaidKes: position.interestRepaidKes,
    totalAmountRepaidKes: position.totalRepaidKes,
    disbursementDate: params.loan.disbursedDate || 'Recorded',
    finalRepaymentDate: finalRepayDate,
    clearanceDate,
    authorizedByUid: params.actor.uid,
    authorizedByName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
    authorizedByRole: params.actor.role,
    isReissue: Boolean(params.isReissue),
    reissueReason: clamp(params.reissueReason || '', 300),
  };

  try {
    await runTransaction(db, async (tx) => {
      const existingCertSnap = await tx.get(certRef);
      if (existingCertSnap.exists()) {
        throw new Error(
          'A primary Loan Clearance Certificate has already been generated for this loan. Duplicate issuance requires explicit authorized reissue.'
        );
      }

      const loanSnap = await tx.get(loanRef);
      if (!loanSnap.exists()) throw new Error('Loan record not found.');
      const curLoan = loanSnap.data() as LoanRecord;

      const { id: _idIgnored, ...firestoreCertPayload } = certRecord;
      tx.set(certRef, {
        ...firestoreCertPayload,
        createdAt: serverTimestamp(),
      });

      if (curLoan.status !== 'cleared') {
        tx.update(loanRef, {
          status: 'cleared',
          clearanceCertificateId: certId,
          clearanceDate,
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(auditRef, {
        action: params.isReissue ? 'LOAN_CLEARANCE_CERT_REISSUED' : 'LOAN_CLEARANCE_CERT_ISSUED',
        entityType: 'loanClearance',
        entityId: certId,
        summary: clamp(
          `${params.isReissue ? 'Reissued' : 'Issued'} Loan Clearance Certificate ${certificateNumber} for ${params.loan.memberName} (Loan ${loanId}, Repaid ${formatKes(position.totalRepaidKes)}).`,
          SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
        ),
        actorUid: params.actor.uid,
        actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
        actorRole: params.actor.role,
        createdAt: serverTimestamp(),
      });
    });

    await createInAppNotification({
      targetUid: params.loan.memberUid,
      targetRole: 'member',
      senderUid: params.actor.uid,
      senderName: params.actor.displayName,
      category: 'loan_clearance',
      title: 'Official Loan Clearance Certificate Ready',
      message: `Your official Loan Clearance Certificate (${certificateNumber}) for loan ${loanId} has been issued by ${params.actor.displayName}. You can download the PDF anytime in My Loans.`,
      relatedEntityType: 'loanClearance',
      relatedEntityId: certId,
    });

    if (params.directory) {
      const chairs = getOfficerUidsFromDirectory(params.directory, ['chairperson', 'admin']);
      for (const ch of chairs) {
        if (ch.uid === params.actor.uid || ch.uid === params.loan.memberUid) continue;
        await createInAppNotification({
          targetUid: ch.uid,
          targetRole: ch.role,
          senderUid: params.actor.uid,
          senderName: params.actor.displayName,
          category: 'loan_clearance',
          title: `Loan Cleared: ${params.loan.memberName}`,
          message: `Treasurer ${params.actor.displayName} issued Loan Clearance Certificate ${certificateNumber} for ${params.loan.memberName}.`,
          relatedEntityType: 'loanClearance',
          relatedEntityId: certId,
        });
      }
    }

    return certRecord;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `loanClearanceCertificates/${certId}`);
  }
}

export async function recordOverdueFollowUp(params: {
  loan: LoanRecord;
  followUpDecision: string;
  markOverdue?: boolean;
  actor: UserAccount;
}): Promise<void> {
  if (!params.loan.id) return;
  const loanRef = doc(db, 'loans', params.loan.id);
  const auditRef = makeAuditRef();
  try {
    const batch = writeBatch(db);
    batch.update(loanRef, {
      status: params.markOverdue ? 'overdue' : params.loan.status,
      followUpDecision: clamp(params.followUpDecision, 300),
      followUpUpdatedByName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      updatedAt: serverTimestamp(),
    });
    batch.set(auditRef, {
      action: 'LOAN_OVERDUE_FOLLOWUP',
      entityType: 'loan',
      entityId: params.loan.id,
      summary: clamp(
        `Overdue follow-up for ${params.loan.memberName}: ${params.followUpDecision}`,
        SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
      ),
      actorUid: params.actor.uid,
      actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      actorRole: params.actor.role,
      createdAt: serverTimestamp(),
    });
    await batch.commit();

    await createInAppNotification({
      targetUid: params.loan.memberUid,
      targetRole: 'member',
      senderUid: params.actor.uid,
      senderName: params.actor.displayName,
      category: 'loan_overdue',
      title: 'Loan Repayment Follow-Up Notice',
      message: `${params.actor.displayName} recorded an overdue follow-up note on your loan: ${params.followUpDecision}`,
      relatedEntityType: 'loan',
      relatedEntityId: params.loan.id,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `loans/${params.loan.id}`);
  }
}

export async function initiateSavingsRecovery(params: {
  loan: LoanRecord;
  recoveryAmountKes: number;
  recoveryNote: string;
  actor: UserAccount;
  directory?: DirectoryMember[];
}): Promise<void> {
  if (!params.loan.id) return;
  if (params.loan.memberUid === params.actor.uid) {
    throw new Error('You cannot initiate savings recovery on your own loan.');
  }
  const loanRef = doc(db, 'loans', params.loan.id);
  const auditRef = makeAuditRef();
  const reqStatus =
    params.actor.role === 'chairperson'
      ? 'requested_by_chairperson'
      : 'requested_by_treasurer';

  try {
    const batch = writeBatch(db);
    batch.update(loanRef, {
      status: 'overdue',
      recoveryStatus: reqStatus,
      recoveryAmountKes: Math.max(1, params.recoveryAmountKes),
      recoveryRequestedByUid: params.actor.uid,
      recoveryRequestedByName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      recoveryApprovedByUid: '',
      recoveryApprovedByName: '',
      recoveryNote: clamp(params.recoveryNote, 300),
      updatedAt: serverTimestamp(),
    });
    batch.set(auditRef, {
      action: 'LOAN_RECOVERY_REQUESTED',
      entityType: 'loan',
      entityId: params.loan.id,
      summary: clamp(
        `${params.actor.displayName} (${params.actor.role}) initiated dual-officer savings recovery of ${formatKes(params.recoveryAmountKes)} for ${params.loan.memberName}: ${params.recoveryNote}`,
        SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
      ),
      actorUid: params.actor.uid,
      actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      actorRole: params.actor.role,
      createdAt: serverTimestamp(),
    });
    await batch.commit();

    if (params.directory) {
      const partnerRole = reqStatus === 'requested_by_treasurer' ? 'chairperson' : 'treasurer';
      const partners = getOfficerUidsFromDirectory(params.directory, [partnerRole, 'admin']);
      for (const p of partners) {
        if (p.uid === params.actor.uid || p.uid === params.loan.memberUid) continue;
        await createInAppNotification({
          targetUid: p.uid,
          targetRole: p.role,
          senderUid: params.actor.uid,
          senderName: params.actor.displayName,
          category: 'loan_overdue',
          title: `Dual-Officer Recovery Authorization Needed: ${params.loan.memberName}`,
          message: `${params.actor.displayName} proposed recovering ${formatKes(params.recoveryAmountKes)} from member savings. Counter-approval required.`,
          relatedEntityType: 'loan',
          relatedEntityId: params.loan.id,
        });
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `loans/${params.loan.id}`);
  }
}

export async function executeDualOfficerSavingsRecovery(params: {
  loan: LoanRecord;
  principalPortionKes: number;
  interestPortionKes: number;
  actor: UserAccount;
  markClearedIfZero?: boolean;
}): Promise<string> {
  if (!params.loan.id) return '';
  if (params.loan.memberUid === params.actor.uid) {
    throw new Error('You cannot approve savings recovery on your own loan.');
  }
  if (params.loan.recoveryRequestedByUid === params.actor.uid) {
    throw new Error('Dual-officer guard: A different officer must counter-approve this savings recovery.');
  }

  const total = Math.round((params.principalPortionKes + params.interestPortionKes) * 100) / 100;
  const today = getTodayNairobiIso();
  const loanRef = doc(db, 'loans', params.loan.id);
  const withdrawTxRef = doc(collection(db, 'transactions'));
  const repayRef = doc(collection(db, 'repayments'));
  const auditRef = makeAuditRef();
  const authReceipt = await resolveAuthoritativeReceiptDetails({
    transactionId: repayRef.id,
    memberUid: params.loan.memberUid,
    memberName: params.loan.memberName,
    category: 'Loan Savings Recovery',
    amountKes: total,
    paymentMethod: 'Savings Offset',
    mpesaReference: 'CASH',
    receiptDate: today,
  });
  const receiptNumber = authReceipt.receiptNumber;

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(loanRef);
      if (!snap.exists()) throw new Error('Loan record not found.');
      const cur = snap.data() as LoanRecord;
      if (cur.recoveryRequestedByUid === params.actor.uid) {
        throw new Error('Dual-officer approval requires a second authorized officer.');
      }

      tx.set(withdrawTxRef, {
        memberUid: cur.memberUid,
        memberName: cur.memberName,
        transactionDate: today,
        type: 'withdrawal',
        direction: 'debit',
        fundCategory: 'individual_savings',
        amountKes: total,
        referenceNumber: clamp(`REC-${receiptNumber}`, SCHEMA_LIMITS.REF_MAX),
        receiptNumber,
        description: clamp(
          `Dual-officer approved savings recovery for overdue loan ${params.loan.id}`,
          300
        ),
        manualEntryNotice: 'Authorized by two officers per group recovery policy.',
        status: 'posted',
        reversalOfId: '',
        actorUid: params.actor.uid,
        actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.set(repayRef, {
        loanId: params.loan.id!,
        memberUid: cur.memberUid,
        memberName: cur.memberName,
        amountKes: total,
        principalPortionKes: params.principalPortionKes,
        interestPortionKes: params.interestPortionKes,
        receiptNumber,
        repaymentDate: today,
        recordedByUid: params.actor.uid,
        recordedByName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
        notes: clamp(`Savings recovery approved by ${cur.recoveryRequestedByName || 'Officer'} + ${params.actor.displayName}`, 300),
        createdAt: serverTimestamp(),
      });

      if (params.principalPortionKes > 0) {
        tx.set(doc(collection(db, 'transactions')), {
          memberUid: cur.memberUid,
          memberName: cur.memberName,
          transactionDate: today,
          type: 'loan_repayment',
          direction: 'credit',
          fundCategory: 'loan_receivable',
          amountKes: params.principalPortionKes,
          referenceNumber: clamp(`REC-${receiptNumber}`, SCHEMA_LIMITS.REF_MAX),
          receiptNumber,
          description: clamp(`Loan principal recovered from savings (${params.loan.id})`, 300),
          manualEntryNotice: 'Dual-officer approved savings recovery.',
          status: 'posted',
          reversalOfId: '',
          actorUid: params.actor.uid,
          actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if (params.interestPortionKes > 0) {
        tx.set(doc(collection(db, 'transactions')), {
          memberUid: cur.memberUid,
          memberName: cur.memberName,
          transactionDate: today,
          type: 'loan_interest',
          direction: 'credit',
          fundCategory: 'interest_income',
          amountKes: params.interestPortionKes,
          referenceNumber: clamp(`REC-${receiptNumber}`, SCHEMA_LIMITS.REF_MAX),
          receiptNumber,
          description: clamp(`Loan interest recovered from savings (${params.loan.id})`, 300),
          manualEntryNotice: 'Dual-officer approved savings recovery.',
          status: 'posted',
          reversalOfId: '',
          actorUid: params.actor.uid,
          actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      tx.update(loanRef, {
        status: params.markClearedIfZero ? 'repaid_clearance_pending' : 'disbursed',
        recoveryStatus: 'executed',
        recoveryApprovedByUid: params.actor.uid,
        recoveryApprovedByName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
        updatedAt: serverTimestamp(),
      });

      tx.set(auditRef, {
        action: 'LOAN_SAVINGS_RECOVERY_EXECUTED',
        entityType: 'loan',
        entityId: params.loan.id!,
        summary: clamp(
          `Executed dual-officer savings recovery of ${formatKes(total)} for ${cur.memberName} (Requested by ${cur.recoveryRequestedByName}, Approved by ${params.actor.displayName}).`,
          SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
        ),
        actorUid: params.actor.uid,
        actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
        actorRole: params.actor.role,
        createdAt: serverTimestamp(),
      });
    });

    await createInAppNotification({
      targetUid: params.loan.memberUid,
      targetRole: 'member',
      senderUid: params.actor.uid,
      senderName: params.actor.displayName,
      category: 'loan_overdue',
      title: 'Savings Recovery Executed on Overdue Loan',
      message: `${formatKes(total)} from your individual savings was applied toward overdue loan ${params.loan.id} under dual-officer authorization (Receipt ${receiptNumber}).`,
      relatedEntityType: 'loan',
      relatedEntityId: params.loan.id,
    });

    return receiptNumber;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `loans/${params.loan.id}`);
  }
}

export async function emitDeduplicatedRepaymentReminders(params: {
  loans: LoanRecord[];
  repayments: RepaymentRecord[];
  userAccount: UserAccount;
  directory: DirectoryMember[];
}): Promise<void> {
  const today = getTodayNairobiIso();
  const isOfficer = ['treasurer', 'assistant_treasurer', 'chairperson', 'admin'].includes(params.userAccount.role);
  const officers = getOfficerUidsFromDirectory(params.directory, ['treasurer', 'assistant_treasurer', 'chairperson', 'admin']);

  for (const loan of params.loans) {
    if (!loan.id) continue;
    if (loan.status !== 'disbursed' && loan.status !== 'overdue') continue;
    if (!isOfficer && loan.memberUid !== params.userAccount.uid) continue;

    const pos = computeLoanLivePosition({
      loan,
      repayments: params.repayments,
      asOfDate: today,
    });
    if (!pos.dueReminderKind || pos.totalOutstandingKes <= 0.5) continue;

    if (loan.memberUid === params.userAccount.uid) {
      const dedupeKey = `rem_${loan.id}_${pos.dueReminderKind}_${pos.nextDueDate || today}`;
      const title =
        pos.dueReminderKind === 'overdue'
          ? 'Overdue Loan Repayment Alert'
          : pos.dueReminderKind === 'due_today'
            ? 'Loan Repayment Due Today'
            : 'Upcoming Loan Repayment Reminder';
      const message =
        pos.dueReminderKind === 'overdue'
          ? `Your loan repayment of ${formatKes(pos.nextInstallmentKes)} was due on ${pos.nextDueDate} (${pos.daysPastDue} day(s) overdue). Outstanding balance: ${formatKes(pos.totalOutstandingKes)}.`
          : pos.dueReminderKind === 'due_today'
            ? `Your loan instalment of ${formatKes(pos.nextInstallmentKes)} is due today (${pos.nextDueDate}). Outstanding balance: ${formatKes(pos.totalOutstandingKes)}.`
            : `Friendly reminder: Your next loan instalment (${formatKes(pos.nextInstallmentKes)}) is due on ${pos.nextDueDate}.`;

      await createInAppNotification({
        targetUid: loan.memberUid,
        targetRole: 'member',
        senderUid: params.userAccount.uid,
        senderName: 'Success Allies Reminder',
        category: pos.dueReminderKind === 'overdue' ? 'loan_overdue' : 'loan_reminder',
        title,
        message,
        relatedEntityType: 'loan',
        relatedEntityId: loan.id,
        dedupeKey,
      });
    }

    if (isOfficer && pos.dueReminderKind === 'overdue') {
      for (const off of officers) {
        if (off.uid !== params.userAccount.uid) continue;
        await createInAppNotification({
          targetUid: off.uid,
          targetRole: off.role,
          senderUid: params.userAccount.uid,
          senderName: 'Success Allies Overdue Monitor',
          category: 'loan_overdue',
          title: `Overdue Loan Notice: ${loan.memberName}`,
          message: `${loan.memberName} has an overdue loan (${pos.daysPastDue} day(s) past ${pos.nextDueDate}). Remaining balance: ${formatKes(pos.totalOutstandingKes)}.`,
          relatedEntityType: 'loan',
          relatedEntityId: loan.id,
          dedupeKey: `off_ovd_${loan.id}_${off.uid}_${today}`,
        });
      }
    }
  }
}

const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;

export function getNairobiIsoTimestamp(nowMs: number = Date.now()): string {
  const eatDate = new Date(nowMs + EAT_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${eatDate.getUTCFullYear()}-${pad(eatDate.getUTCMonth() + 1)}-${pad(
    eatDate.getUTCDate()
  )}T${pad(eatDate.getUTCHours())}:${pad(eatDate.getUTCMinutes())}:${pad(
    eatDate.getUTCSeconds()
  )}+03:00`;
}

export function formatNairobiDateTimeLabel(
  input?: number | string | { toMillis?: () => number } | null
): string {
  let nowMs = Date.now();
  if (typeof input === 'number' && Number.isFinite(input)) {
    nowMs = input;
  } else if (typeof input === 'string' && input.trim()) {
    const parsed = Date.parse(input);
    if (Number.isFinite(parsed)) nowMs = parsed;
  } else if (input && typeof input === 'object' && typeof input.toMillis === 'function') {
    const ms = input.toMillis();
    if (Number.isFinite(ms)) nowMs = ms;
  }
  const eatDate = new Date(nowMs + EAT_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, '0');
  const ymd = `${eatDate.getUTCFullYear()}-${pad(eatDate.getUTCMonth() + 1)}-${pad(
    eatDate.getUTCDate()
  )}`;
  const h24 = eatDate.getUTCHours();
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  return `${ymd} · ${h12}:${pad(eatDate.getUTCMinutes())} ${ampm} EAT`;
}

export function computeNoticeRecipientUids(
  audience: NoticeAudience,
  directory: DirectoryMember[],
  authorUid: string
): string[] {
  const approved = filterCountedApprovedMembers(directory);
  const targeted = approved.filter((m) => {
    if (audience === 'officers_only') {
      return ['secretary', 'treasurer', 'assistant_treasurer', 'chairperson', 'admin'].includes(m.role);
    }
    if (audience === 'members_only') {
      return m.role === 'member';
    }
    return true;
  });
  const uidSet = new Set(targeted.map((m) => m.uid));
  if (audience !== 'members_only' && authorUid) {
    uidSet.add(authorUid);
  }
  return Array.from(uidSet).slice(0, 150);
}

export async function postAnnouncement(params: {
  title: string;
  body: string;
  category: AnnouncementCategory;
  pinned: boolean;
  actor: UserAccount;
  intendedAudience?: NoticeAudience;
  directory?: DirectoryMember[];
}): Promise<string> {
  const ref = doc(collection(db, 'announcements'));
  const auditRef = makeAuditRef();
  const audience: NoticeAudience = params.intendedAudience || 'all_approved';
  const nowMs = Date.now();
  const publishedAtIso = getNairobiIsoTimestamp(nowMs);
  const publishedAtEatLabel = formatNairobiDateTimeLabel(nowMs);
  const recipientUids = computeNoticeRecipientUids(
    audience,
    params.directory || [],
    params.actor.uid
  );

  try {
    const batch = writeBatch(db);
    batch.set(ref, {
      title: clamp(params.title, SCHEMA_LIMITS.TITLE_MAX),
      body: clamp(params.body, SCHEMA_LIMITS.BODY_MAX),
      category: params.category,
      pinned: params.pinned,
      authorUid: params.actor.uid,
      authorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      authorRole: params.actor.role,
      intendedAudience: audience,
      recipientUids,
      publishedAtIso,
      publishedAtEatLabel,
      status: 'active',
      archivedAtIso: '',
      archivedByUid: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(auditRef, {
      action: 'ANNOUNCEMENT_PUBLISHED',
      entityType: 'announcement',
      entityId: ref.id,
      summary: clamp(
        `Published notice "${clamp(params.title, 70)}" (${audience}, ${publishedAtEatLabel}, ${recipientUids.length} recipient(s)).`,
        SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
      ),
      actorUid: params.actor.uid,
      actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      actorRole: params.actor.role,
      createdAt: serverTimestamp(),
    });
    await batch.commit();

    // Fan out unique per-member notifications so AllyMember syncs notices & alerts
    // directly to each targeted member's device even when they do not visit the website.
    const roleByUid = new Map<string, UserAccount['role']>();
    for (const d of params.directory || []) {
      roleByUid.set(d.uid, d.role);
    }
    const cleanNoticeTitle = clamp(params.title, 100);
    const cleanNoticeBody = clamp(params.body, 400);
    const fanOutUids = recipientUids.filter((uid) => uid && uid !== params.actor.uid);
    if (fanOutUids.length > 0) {
      await Promise.allSettled(
        fanOutUids.map((targetUid) =>
          createInAppNotification({
            targetUid,
            targetRole: roleByUid.get(targetUid) || 'member',
            senderUid: params.actor.uid,
            senderName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX) || 'Official Notice',
            category: 'system',
            title: clamp(`Notice (${params.category}): ${cleanNoticeTitle}`, 140),
            message: clamp(`${cleanNoticeBody} — Published ${publishedAtEatLabel}`, 600),
            relatedEntityType: 'announcement',
            relatedEntityId: ref.id,
            dedupeKey: `ann_${ref.id}_${targetUid}`,
          })
        )
      );
    }

    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'announcements');
  }
}

export async function broadcastMondayMeetNotifications(params: {
  mondayIso: string;
  meetingId?: string;
  meetingTitle?: string;
  meetLink: string;
  agendaSummary?: string;
  approvedMembers: DirectoryMember[];
  actor: UserAccount;
}): Promise<number> {
  const cleanLink = clamp(params.meetLink || '', 200);
  if (!cleanLink) return 0;
  const targets = filterCountedApprovedMembers(params.approvedMembers).filter((m) => Boolean(m.uid));
  const approvedSlot = getApproved2027MeetingByDate(params.mondayIso);
  const resolvedAgenda = clamp(
    params.agendaSummary || approvedSlot?.defaultAgenda || '',
    420
  );
  const title = clamp(
    `Monday 9:00 PM EAT Agenda & Meeting Link (${params.mondayIso})`,
    140
  );
  const agendaLine = resolvedAgenda ? ` Agenda: ${resolvedAgenda.replace(/\s+/g, ' ').slice(0, 180)} ·` : '';
  const message = clamp(
    `${params.meetingTitle ? `${params.meetingTitle} — ` : ''}Meeting Link ready (9:00 PM EAT Notice): ${cleanLink} ·${agendaLine} Official Start & Bell: 9:10 PM EAT. [ALLYMEMBER_SCHEDULE | NOTICE=21:00_EAT | SOUND_ALERT=21:10_EAT | PROFILE=COOP_BELL_2X | CADENCE=FORTNIGHTLY_14D]`,
    600
  );

  // 1. Publish deterministic Official Meeting Notice in `announcements` at 9:00 PM EAT
  //    so AllyMember picks up the notice and schedules its 9:10 PM EAT alarm sound.
  const canPublishNotice = [
    'secretary',
    'chairperson',
    'treasurer',
    'assistant_treasurer',
    'admin',
  ].includes(params.actor.role);
  if (canPublishNotice) {
    const noticeId = `monday_meet_${params.mondayIso.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const noticeRef = doc(db, 'announcements', noticeId);
    try {
      const existingNotice = await getDoc(noticeRef);
      if (!existingNotice.exists()) {
        const nowMs = Date.now();
        const publishedAtIso = getNairobiIsoTimestamp(nowMs);
        const publishedAtEatLabel = formatNairobiDateTimeLabel(nowMs);
        const recipientUids = computeNoticeRecipientUids(
          'all_approved',
          targets,
          params.actor.uid
        );
        const noticeBody = clamp(
          `Official Fortnightly Monday Meeting Notice (${params.mondayIso}) — Starts 9:10 PM EAT.\n\n` +
            `Meeting Title: ${params.meetingTitle || approvedSlot?.title || 'Fortnightly Members Meeting'}\n` +
            `Join Meeting Link (Connect / Meet): ${cleanLink}\n` +
            (resolvedAgenda ? `\nScheduled Agenda:\n${resolvedAgenda}\n` : '') +
            `\n5-Minute Final Call: 9:05 PM EAT\n` +
            `Meeting Start & AllyMember Sound Alert: 9:10 PM EAT\n` +
            `Please join on time and register as Present before 9:10 PM EAT.\n` +
            `[ALLYMEMBER_SCHEDULE | NOTICE=21:00_EAT | SOUND_ALERT=21:10_EAT | PROFILE=COOP_BELL_2X | CADENCE=FORTNIGHTLY_14D]`,
          SCHEMA_LIMITS.BODY_MAX
        );
        const batch = writeBatch(db);
        batch.set(noticeRef, {
          title: clamp(`Monday 9:00 PM EAT Meeting Link & Agenda (${params.mondayIso})`, SCHEMA_LIMITS.TITLE_MAX),
          body: noticeBody,
          category: 'meeting',
          pinned: true,
          authorUid: params.actor.uid,
          authorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX) || 'Secretary',
          authorRole: params.actor.role,
          intendedAudience: 'all_approved',
          recipientUids,
          publishedAtIso,
          publishedAtEatLabel,
          status: 'active',
          archivedAtIso: '',
          archivedByUid: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.set(makeAuditRef(), {
          action: 'ANNOUNCEMENT_PUBLISHED',
          entityType: 'announcement',
          entityId: noticeId,
          summary: clamp(
            `Published automated 9:00 PM EAT Google Meet notice for ${params.mondayIso} (9:10 PM EAT alarm, ${recipientUids.length} member(s)).`,
            SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
          ),
          actorUid: params.actor.uid,
          actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
          actorRole: params.actor.role,
          createdAt: serverTimestamp(),
        });
        await batch.commit();
      }
    } catch {
      // Proceed to per-member notifications even if notice creation hits a duplicate race
    }
  }

  // 2. Fan out per-member 9:00 PM EAT notification for AllyMember app sync
  const results = await Promise.allSettled(
    targets.map((m) =>
      createInAppNotification({
        targetUid: m.uid,
        targetRole: m.role,
        senderUid: params.actor.uid,
        senderName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX) || 'Secretary',
        category: 'system',
        title,
        message,
        relatedEntityType: 'meeting',
        relatedEntityId: clamp(params.meetingId || params.mondayIso, 128),
        dedupeKey: `monday_meet_9pm_${params.mondayIso}_${m.uid}`,
      })
    )
  );

  // 3. Dedicated 9:00 PM EAT WhatsApp-share action notice for Chairperson, Secretary & Admin
  //    so AllyMember prompts leadership to tap and share the Meet link into the WhatsApp group.
  const shareLeaders = targets.filter((m) =>
    ['chairperson', 'secretary', 'admin'].includes(m.role)
  );
  if (shareLeaders.length > 0) {
    const shareTitle = clamp(
      `Tap to Share Monday Meet Link to WhatsApp (${params.mondayIso})`,
      140
    );
    const shareMessage = clamp(
      `It is 9:00 PM EAT. Tap to share tonight's Google Meet link (${cleanLink}) to the Success Allies WhatsApp group so members can join for the 9:10 PM EAT meeting via WhatsApp, Website, or AllyMember. [ALLYMEMBER_WHATSAPP_SHARE=YES | MEET_URL=${cleanLink} | START=21:10_EAT]`,
      600
    );
    await Promise.allSettled(
      shareLeaders.map((m) =>
        createInAppNotification({
          targetUid: m.uid,
          targetRole: m.role,
          senderUid: params.actor.uid,
          senderName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX) || 'Secretary',
          category: 'system',
          title: shareTitle,
          message: shareMessage,
          relatedEntityType: 'meeting',
          relatedEntityId: clamp(params.meetingId || params.mondayIso, 128),
          dedupeKey: `monday_meet_whatsapp_share_${params.mondayIso}_${m.uid}`,
        })
      )
    );
  }

  return results.filter((r) => r.status === 'fulfilled').length;
}

export async function broadcastNineTenMeetBellNotifications(params: {
  mondayIso: string;
  meetingId?: string;
  meetingTitle?: string;
  meetLink: string;
  approvedMembers: DirectoryMember[];
  actor: UserAccount;
}): Promise<number> {
  const cleanLink = clamp(params.meetLink || '', 200);
  if (!cleanLink) return 0;
  const targets = filterCountedApprovedMembers(params.approvedMembers).filter((m) => Boolean(m.uid));
  const title = clamp(
    `9:10 PM EAT Meeting Starting Now — Ring Alert (${params.mondayIso})`,
    140
  );
  const message = clamp(
    `It is 9:10 PM EAT! ${params.meetingTitle ? `${params.meetingTitle} is starting now. ` : ''}Tap to join Google Meet: ${cleanLink} — Register Present immediately to avoid the 9:15 PM cutoff fee. [ALLYMEMBER_ALARM_NOW=21:10_EAT | SOUND=COOP_BELL_2X]`,
    600
  );

  const results = await Promise.allSettled(
    targets.map((m) =>
      createInAppNotification({
        targetUid: m.uid,
        targetRole: m.role,
        senderUid: params.actor.uid,
        senderName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX) || 'Secretary',
        category: 'compliance_alert',
        title,
        message,
        relatedEntityType: 'meeting_bell_910pm',
        relatedEntityId: clamp(params.meetingId || params.mondayIso, 128),
        dedupeKey: `monday_meet_910pm_bell_${params.mondayIso}_${m.uid}`,
      })
    )
  );
  return results.filter((r) => r.status === 'fulfilled').length;
}

export async function acknowledgeNoticeRead(params: {
  notice: AnnouncementRecord;
  actor: UserAccount;
}): Promise<void> {
  if (!params.notice.id || !params.actor.uid) return;
  const receiptId = `${params.notice.id}_${params.actor.uid}`;
  const receiptRef = doc(db, 'noticeReceipts', receiptId);
  const nowMs = Date.now();
  try {
    await setDoc(
      receiptRef,
      {
        noticeId: params.notice.id,
        uid: params.actor.uid,
        readerName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX) || 'Member',
        acknowledgedAtIso: getNairobiIsoTimestamp(nowMs),
        acknowledgedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `noticeReceipts/${receiptId}`);
  }
}

export async function archiveNoticeManually(params: {
  noticeId: string;
  actor: UserAccount;
}): Promise<void> {
  if (!params.noticeId) return;
  const isOfficerUser = ['secretary', 'treasurer', 'assistant_treasurer', 'chairperson', 'admin'].includes(params.actor.role);
  if (!isOfficerUser) {
    await acknowledgeNoticeRead({ notice: { id: params.noticeId } as any, actor: params.actor });
    return;
  }
  const ref = doc(db, 'announcements', params.noticeId);
  const auditRef = makeAuditRef();
  const archivedAtIso = getNairobiIsoTimestamp();
  try {
    const batch = writeBatch(db);
    batch.update(ref, {
      status: 'archived',
      archivedAtIso,
      archivedByUid: params.actor.uid,
      updatedAt: serverTimestamp(),
    });
    batch.set(auditRef, {
      action: 'NOTICE_ARCHIVED',
      entityType: 'announcement',
      entityId: params.noticeId,
      summary: `Archived notice ${params.noticeId} at ${archivedAtIso}.`,
      actorUid: params.actor.uid,
      actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      actorRole: params.actor.role,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `announcements/${params.noticeId}`);
  }
}

export async function archiveCompletedNoticesForOfficer(params: {
  notices: AnnouncementRecord[];
  receipts: Array<{ noticeId: string; uid: string }>;
  actor: UserAccount;
}): Promise<number> {
  if (!['secretary', 'treasurer', 'assistant_treasurer', 'chairperson', 'admin'].includes(params.actor.role)) {
    return 0;
  }
  const receiptsByNotice = new Map<string, Set<string>>();
  for (const r of params.receipts) {
    if (!r.noticeId || !r.uid) continue;
    const set = receiptsByNotice.get(r.noticeId) || new Set<string>();
    set.add(r.uid);
    receiptsByNotice.set(r.noticeId, set);
  }

  let count = 0;
  const nowIso = getNairobiIsoTimestamp();
  for (const notice of params.notices) {
    if (!notice.id || notice.status === 'archived') continue;
    const recipients = notice.recipientUids || [];
    if (recipients.length === 0) continue;
    const ackedSet = receiptsByNotice.get(notice.id);
    if (!ackedSet) continue;
    const allViewed = recipients.every((uid) => ackedSet.has(uid));
    if (!allViewed) continue;

    try {
      await updateDoc(doc(db, 'announcements', notice.id), {
        status: 'archived',
        archivedAtIso: nowIso,
        archivedByUid: params.actor.uid,
        updatedAt: serverTimestamp(),
      });
      count += 1;
    } catch {
      // Idempotent best-effort archive on Spark client
    }
  }
  return count;
}

export async function submitMembershipApplication(params: {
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
}): Promise<string> {
  const ref = doc(collection(db, 'membershipApplications'));
  const payload: Omit<MembershipApplicationRecord, 'id' | 'createdAt' | 'updatedAt'> = {
    fullName: clamp(params.fullName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
    phone: clamp(params.phone, SCHEMA_LIMITS.PHONE_MAX),
    email: clamp(params.email.toLowerCase(), SCHEMA_LIMITS.EMAIL_MAX),
    reason: clamp(params.reason, 600),
    referrerName: clamp(params.referrerName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
    referrerPhone: clamp(params.referrerPhone || '', SCHEMA_LIMITS.PHONE_MAX),
    occupationOrStatus: clamp(params.occupationOrStatus || '', 100),
    monthlySavingsCommitmentKes: Math.max(0, Math.round(params.monthlySavingsCommitmentKes || 0)),
    acceptedRules: Boolean(params.acceptedRules),
    confirmedTruthfulness: Boolean(params.confirmedTruthfulness),
    acceptedPrivacyDraft: Boolean(params.acceptedPrivacyDraft),
    acknowledgedLoanTenureRule: Boolean(params.acknowledgedLoanTenureRule),
    status: 'pending_review',
    referrerVerificationStatus: 'pending',
    interviewStatus: 'not_scheduled',
    interviewNotes: '',
    decisionReason: '',
    reviewedByUid: '',
    reviewedByName: '',
    reviewedAtIso: '',
  };

  try {
    await setDoc(ref, {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'membershipApplications');
  }
}

export async function reviewMembershipApplication(params: {
  application: MembershipApplicationRecord;
  status: MembershipApplicationStatus;
  referrerVerificationStatus: 'pending' | 'verified' | 'unconfirmed';
  interviewStatus: 'not_scheduled' | 'scheduled' | 'completed';
  interviewNotes: string;
  decisionReason: string;
  actor: UserAccount;
}): Promise<void> {
  if (!params.application.id) return;
  const appRef = doc(db, 'membershipApplications', params.application.id);
  const auditRef = makeAuditRef();
  const reviewedAtIso = getNairobiIsoTimestamp();
  try {
    const batch = writeBatch(db);
    batch.update(appRef, {
      status: params.status,
      referrerVerificationStatus: params.referrerVerificationStatus,
      interviewStatus: params.interviewStatus,
      interviewNotes: clamp(params.interviewNotes, 500),
      decisionReason: clamp(params.decisionReason, 400),
      reviewedByUid: params.actor.uid,
      reviewedByName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      reviewedAtIso,
      updatedAt: serverTimestamp(),
    });
    batch.set(auditRef, {
      action: `MEMBERSHIP_APP_${params.status.toUpperCase()}`,
      entityType: 'membershipApplication',
      entityId: params.application.id,
      summary: clamp(
        `Updated membership application for ${params.application.fullName} to "${params.status}" (referrer=${params.referrerVerificationStatus}, interview=${params.interviewStatus}).`,
        SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
      ),
      actorUid: params.actor.uid,
      actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      actorRole: params.actor.role,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.UPDATE,
      `membershipApplications/${params.application.id}`
    );
  }
}

export async function getOwnPrivateProfile(uid: string): Promise<UserPrivateProfile | null> {
  const ref = doc(db, 'users', uid, 'private', 'info');
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    return snap.data() as UserPrivateProfile;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${uid}/private/info`);
  }
}

export async function updateAnnouncementPin(
  id: string,
  pinned: boolean
): Promise<void> {
  try {
    await updateDoc(doc(db, 'announcements', id), {
      pinned,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `announcements/${id}`);
  }
}

export async function submitSelfAttendanceCheckIn(params: {
  member: UserAccount;
  weekDate: string;
  status: AttendanceCheckInStatus;
  proposedPenaltyKes: number;
  notes?: string;
}): Promise<string> {
  const attendanceId = `${params.weekDate}_${params.member.uid}`;
  const attRef = doc(db, 'attendance', attendanceId);

  try {
    const existing = await getDoc(attRef);
    const rawName = clamp(params.member.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX);
    const safeName = rawName.length >= 2 ? rawName : 'Member';
    const proposedPenalty =
      params.status === 'present' || params.status === 'absent_apology'
        ? 0
        : Math.max(0, params.proposedPenaltyKes);

    const defaultNote =
      params.status === 'present'
        ? 'Registered as Present for meeting (awaiting Chairperson confirmation).'
        : params.status === 'absent_apology'
          ? 'Absent with apology submitted for Chairperson review.'
          : params.status === 'late'
            ? 'Checked in between 9:10 PM and 9:15 PM EAT (late fee awaiting Chairperson confirmation).'
            : 'Checked in past 9:15 PM EAT cutoff (absence fee awaiting Chairperson confirmation).';

    const cleanNotes = clamp(params.notes?.trim() || defaultNote, 200);

    if (existing.exists()) {
      const prev = existing.data() as AttendanceCheckInRecord;
      const isPending = !prev.chairDecision || prev.chairDecision === 'pending';
      const isMemberSwitchable =
        (params.status === 'present' || params.status === 'absent_apology') &&
        (prev.status !== params.status || cleanNotes !== prev.notes);
      if (isPending && !prev.penaltyTxId && isMemberSwitchable) {
        await updateDoc(attRef, {
          status: params.status,
          proposedPenaltyKes: proposedPenalty,
          chairDecision: 'pending',
          notes: cleanNotes,
          updatedAt: serverTimestamp(),
        });
      }
      return attendanceId;
    }

    await setDoc(attRef, {
      weekDate: clamp(params.weekDate, SCHEMA_LIMITS.DATE_MAX),
      memberUid: params.member.uid,
      memberName: safeName,
      status: params.status,
      penaltyKes: 0,
      proposedPenaltyKes: proposedPenalty,
      penaltyTxId: '',
      chairDecision: 'pending',
      reviewedByUid: '',
      reviewedByName: '',
      reviewNote: '',
      recordedByUid: params.member.uid,
      notes: cleanNotes,
      checkedInAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    return attendanceId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `attendance/${attendanceId}`);
  }
}

export async function applyMissedCutoffPenalties(params: {
  weekDate: string;
  missingMembers: Array<{ uid: string; displayName: string }>;
  absencePenaltyKes: number;
  meetingResponses?: MeetingResponseRecord[];
  actor: UserAccount;
}): Promise<number> {
  const eligibleMissing = params.missingMembers.filter(
    (m) => !isExcludedDuplicateMemberAccount(m)
  );
  if (eligibleMissing.length === 0) return 0;

  try {
    const batch = writeBatch(db);
    let appliedCount = 0;
    const appliedNames: string[] = [];
    const safePenalty = Math.max(0, params.absencePenaltyKes);

    for (const member of eligibleMissing) {
      const attendanceId = `${params.weekDate}_${member.uid}`;
      const attRef = doc(db, 'attendance', attendanceId);
      const existing = await getDoc(attRef);
      if (existing.exists()) {
        continue;
      }

      const priorApology = (params.meetingResponses || []).find(
        (r) =>
          r.memberUid === member.uid &&
          r.meetingDate === params.weekDate &&
          r.responseStatus === 'apology'
      );

      const safeMemberName = clamp(member.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX) || 'Member';
      const status: AttendanceCheckInStatus = priorApology ? 'absent_apology' : 'absent_cutoff';
      const proposedPenalty = priorApology ? 0 : safePenalty;
      const notes = priorApology
        ? clamp(`Absent with prior apology: ${priorApology.apologyReason || 'Reason recorded'}`, 200)
        : 'Missed 9:15 PM EAT check-in cutoff (awaiting Chairperson confirmation).';

      batch.set(attRef, {
        weekDate: clamp(params.weekDate, SCHEMA_LIMITS.DATE_MAX),
        memberUid: member.uid,
        memberName: safeMemberName,
        status,
        penaltyKes: 0,
        proposedPenaltyKes: proposedPenalty,
        penaltyTxId: '',
        chairDecision: 'pending',
        reviewedByUid: '',
        reviewedByName: '',
        reviewNote: '',
        recordedByUid: params.actor.uid,
        notes,
        checkedInAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      appliedCount += 1;
      appliedNames.push(safeMemberName);
    }

    if (appliedCount === 0) return 0;

    const auditRef = makeAuditRef();
    batch.set(auditRef, {
      action: 'ATTENDANCE_CUTOFF_FLAGGED',
      entityType: 'meeting',
      entityId: clamp(params.weekDate, 128),
      summary: clamp(
        `Flagged ${appliedCount} unchecked member(s) after 9:15 PM EAT on ${params.weekDate} for Chairperson penalty confirmation (proposed KSh ${safePenalty}): ${appliedNames.join(', ')}.`,
        SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
      ),
      actorUid: params.actor.uid,
      actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      actorRole: params.actor.role,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    return appliedCount;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `attendance/${params.weekDate}`);
  }
}

export async function markMemberMondayAttendance(params: {
  weekDate: string;
  member: { uid: string; displayName: string };
  status: AttendanceCheckInStatus;
  config: GroupConfig;
  notes?: string;
  actor: UserAccount;
}): Promise<string> {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(params.weekDate)) {
    throw new Error('Invalid Monday session date format (expected YYYY-MM-DD).');
  }
  const attendanceId = `${params.weekDate}_${params.member.uid}`;
  const attRef = doc(db, 'attendance', attendanceId);
  const safeActorName = clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX) || 'Officer';
  const rawMemberName = clamp(params.member.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX);
  const safeMemberName = rawMemberName.length >= 2 ? rawMemberName : 'Member';

  const proposedPenaltyKes =
    params.status === 'late'
      ? Math.max(0, params.config.latePenaltyKes)
      : params.status === 'absent_cutoff'
        ? Math.max(0, params.config.absencePenaltyKes)
        : 0;

  const defaultNote =
    params.status === 'present'
      ? `Marked Present during Monday roll call by ${safeActorName}.`
      : params.status === 'late'
        ? `Marked Late (9:10–9:15 PM EAT) during roll call by ${safeActorName} (awaiting Chair verification).`
        : params.status === 'absent_apology'
          ? `Absent with apology logged during roll call by ${safeActorName}.`
          : `Marked Absent / Missed 9:15 PM cutoff during roll call by ${safeActorName} (awaiting Chair verification).`;

  const cleanNotes = clamp(params.notes?.trim() || defaultNote, 200);

  try {
    const existing = await getDoc(attRef);
    if (existing.exists()) {
      const prev = existing.data() as AttendanceCheckInRecord;
      throw new Error(
        `${safeMemberName} already has a recorded attendance status (${prev.status.replace(/_/g, ' ')}) for ${params.weekDate}.`
      );
    }

    const batch = writeBatch(db);
    batch.set(attRef, {
      weekDate: clamp(params.weekDate, SCHEMA_LIMITS.DATE_MAX),
      memberUid: params.member.uid,
      memberName: safeMemberName,
      status: params.status,
      penaltyKes: 0,
      proposedPenaltyKes,
      penaltyTxId: '',
      chairDecision: 'pending',
      reviewedByUid: '',
      reviewedByName: '',
      reviewNote: '',
      recordedByUid: params.actor.uid,
      notes: cleanNotes,
      checkedInAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const auditRef = makeAuditRef();
    batch.set(auditRef, {
      action: 'ATTENDANCE_MARKED_BY_OFFICER',
      entityType: 'meeting',
      entityId: attendanceId,
      summary: clamp(
        `${safeActorName} (${params.actor.role}) marked ${safeMemberName} as ${params.status.replace(/_/g, ' ')} for Monday session ${params.weekDate} (proposed fee KSh ${proposedPenaltyKes}).`,
        SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
      ),
      actorUid: params.actor.uid,
      actorName: safeActorName,
      actorRole: params.actor.role,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    return attendanceId;
  } catch (err) {
    if (err instanceof Error && err.message.includes('already has a recorded attendance status')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `attendance/${attendanceId}`);
  }
}

export async function markBatchPresentMondayAttendance(params: {
  weekDate: string;
  members: Array<{ uid: string; displayName: string }>;
  notes?: string;
  actor: UserAccount;
}): Promise<number> {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(params.weekDate)) {
    throw new Error('Invalid Monday session date format (expected YYYY-MM-DD).');
  }
  if (params.members.length === 0) return 0;

  const safeActorName = clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX) || 'Officer';
  const cleanNotes = clamp(
    params.notes?.trim() || `Marked Present in Monday roll call by ${safeActorName}.`,
    200
  );

  try {
    const batch = writeBatch(db);
    let markedCount = 0;
    const markedNames: string[] = [];

    for (const member of params.members) {
      const attendanceId = `${params.weekDate}_${member.uid}`;
      const attRef = doc(db, 'attendance', attendanceId);
      const existing = await getDoc(attRef);
      if (existing.exists()) continue;

      const rawName = clamp(member.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX);
      const safeMemberName = rawName.length >= 2 ? rawName : 'Member';

      batch.set(attRef, {
        weekDate: clamp(params.weekDate, SCHEMA_LIMITS.DATE_MAX),
        memberUid: member.uid,
        memberName: safeMemberName,
        status: 'present',
        penaltyKes: 0,
        proposedPenaltyKes: 0,
        penaltyTxId: '',
        chairDecision: 'pending',
        reviewedByUid: '',
        reviewedByName: '',
        reviewNote: '',
        recordedByUid: params.actor.uid,
        notes: cleanNotes,
        checkedInAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      markedCount += 1;
      markedNames.push(safeMemberName);
    }

    if (markedCount === 0) return 0;

    const auditRef = makeAuditRef();
    batch.set(auditRef, {
      action: 'ATTENDANCE_BATCH_PRESENT_MARKED',
      entityType: 'meeting',
      entityId: clamp(params.weekDate, 128),
      summary: clamp(
        `${safeActorName} (${params.actor.role}) marked ${markedCount} member(s) Present on ${params.weekDate}: ${markedNames.join(', ')}.`,
        SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
      ),
      actorUid: params.actor.uid,
      actorName: safeActorName,
      actorRole: params.actor.role,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    return markedCount;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `attendance/${params.weekDate}`);
  }
}

export async function confirmAttendanceDecision(params: {
  record: AttendanceCheckInRecord;
  outcome: 'confirmed_present' | 'waived' | 'charge_late' | 'charge_absent';
  config: GroupConfig;
  reviewNote: string;
  actor: UserAccount;
}): Promise<void> {
  const attendanceId = params.record.id || `${params.record.weekDate}_${params.record.memberUid}`;
  const attRef = doc(db, 'attendance', attendanceId);
  const auditRef = makeAuditRef();
  const safeActorName = clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX) || 'Chairperson';
  const safeMemberName = clamp(params.record.memberName, SCHEMA_LIMITS.DISPLAY_NAME_MAX) || 'Member';
  const safeNote = clamp(params.reviewNote, 200);

  const isCharge = params.outcome === 'charge_late' || params.outcome === 'charge_absent';
  const targetStatus: AttendanceCheckInStatus =
    params.outcome === 'confirmed_present'
      ? 'present'
      : params.outcome === 'charge_late'
        ? 'late'
        : params.outcome === 'charge_absent'
          ? 'absent_cutoff'
          : params.record.status;

  const chairDecision =
    params.outcome === 'confirmed_present'
      ? 'confirmed_present'
      : params.outcome === 'waived'
        ? 'waived'
        : 'penalty_accepted';

  const penaltyAmount =
    params.outcome === 'charge_late'
      ? Math.max(0, params.config.latePenaltyKes)
      : params.outcome === 'charge_absent'
        ? Math.max(0, params.config.absencePenaltyKes)
        : 0;

  const penaltyTxId = isCharge && penaltyAmount > 0 ? `att_${attendanceId}` : '';

  try {
    const existingSnap = await getDoc(attRef);
    if (!existingSnap.exists()) {
      await setDoc(attRef, {
        weekDate: clamp(params.record.weekDate, SCHEMA_LIMITS.DATE_MAX),
        memberUid: params.record.memberUid,
        memberName: safeMemberName,
        status: params.record.status,
        penaltyKes: 0,
        proposedPenaltyKes:
          typeof params.record.proposedPenaltyKes === 'number'
            ? Math.max(0, params.record.proposedPenaltyKes)
            : params.record.status === 'late'
              ? Math.max(0, params.config.latePenaltyKes)
              : params.record.status === 'absent_cutoff'
                ? Math.max(0, params.config.absencePenaltyKes)
                : 0,
        penaltyTxId: '',
        chairDecision: 'pending',
        reviewedByUid: '',
        reviewedByName: '',
        reviewNote: '',
        recordedByUid: params.actor.uid,
        notes: clamp(params.record.notes || 'Synced from meeting response / RSVP.', 200),
        checkedInAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const prev = existingSnap.data() as AttendanceCheckInRecord;
      if (prev.chairDecision && prev.chairDecision !== 'pending') {
        throw new Error(
          `Attendance for ${safeMemberName} (${params.record.weekDate}) has already been verified (${prev.chairDecision.replace(/_/g, ' ')}).`
        );
      }
      if (prev.penaltyTxId) {
        throw new Error(
          `A penalty ledger entry (${prev.penaltyTxId}) is already recorded for ${safeMemberName}.`
        );
      }
    }

    const batch = writeBatch(db);

    batch.update(attRef, {
      status: targetStatus,
      penaltyKes: penaltyAmount,
      proposedPenaltyKes:
        typeof params.record.proposedPenaltyKes === 'number'
          ? Math.max(0, params.record.proposedPenaltyKes)
          : params.record.status === 'present'
            ? 0
            : penaltyAmount,
      penaltyTxId,
      chairDecision,
      reviewedByUid: params.actor.uid,
      reviewedByName: safeActorName,
      reviewNote: safeNote,
      updatedAt: serverTimestamp(),
    });

    if (penaltyTxId && penaltyAmount > 0) {
      const txRef = doc(db, 'transactions', penaltyTxId);
      const txType = targetStatus === 'late' ? 'penalty_late' : 'penalty_absence';
      const desc =
        targetStatus === 'late'
          ? `Chairperson-confirmed late attendance fee (${params.record.weekDate})${safeNote ? ` — ${safeNote}` : ''}`
          : params.record.status === 'present'
            ? `Chairperson-confirmed no-show penalty after portal check-in (${params.record.weekDate})${safeNote ? ` — ${safeNote}` : ''}`
            : `Chairperson-confirmed missed meeting penalty (${params.record.weekDate})${safeNote ? ` — ${safeNote}` : ''}`;

      batch.set(txRef, {
        memberUid: params.record.memberUid,
        memberName: safeMemberName,
        transactionDate: clamp(params.record.weekDate, SCHEMA_LIMITS.DATE_MAX),
        type: txType,
        direction: 'debit',
        fundCategory: 'penalty_income',
        amountKes: penaltyAmount,
        referenceNumber: clamp(`CHAIR-${params.record.weekDate}`, SCHEMA_LIMITS.REF_MAX),
        receiptNumber: '',
        description: clamp(desc, 300),
        manualEntryNotice: 'Confirmed by Chairperson following Monday meeting attendance verification.',
        status: 'posted',
        reversalOfId: '',
        actorUid: params.actor.uid,
        actorName: safeActorName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const actionName =
      chairDecision === 'confirmed_present'
        ? 'ATTENDANCE_CONFIRMED_PRESENT'
        : chairDecision === 'waived'
          ? 'ATTENDANCE_PENALTY_WAIVED'
          : 'ATTENDANCE_PENALTY_CONFIRMED';

    const summaryText =
      chairDecision === 'confirmed_present'
        ? `Chairperson confirmed ${safeMemberName} actually attended ${params.record.weekDate} meeting (KSh 0).`
        : chairDecision === 'waived'
          ? `Chairperson waived ${params.record.weekDate} attendance penalty for ${safeMemberName} (KSh 0)${safeNote ? `: ${safeNote}` : '.'}`
          : `Chairperson accepted KSh ${penaltyAmount} (${targetStatus}) penalty for ${safeMemberName} on ${params.record.weekDate}${safeNote ? `: ${safeNote}` : '.'}`;

    batch.set(auditRef, {
      action: actionName,
      entityType: 'meeting',
      entityId: attendanceId,
      summary: clamp(summaryText, SCHEMA_LIMITS.AUDIT_SUMMARY_MAX),
      actorUid: params.actor.uid,
      actorName: safeActorName,
      actorRole: params.actor.role,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `attendance/${attendanceId}`);
  }

  const notifTitle =
    chairDecision === 'confirmed_present'
      ? `Attendance Confirmed (${params.record.weekDate})`
      : chairDecision === 'waived'
        ? `Meeting Apology Approved (${params.record.weekDate})`
        : `Attendance Fine Confirmed (${formatKes(penaltyAmount)})`;
  const notifMessage =
    chairDecision === 'confirmed_present'
      ? `The Chairperson confirmed you as Present for the ${params.record.weekDate} meeting (KSh 0).`
      : chairDecision === 'waived'
        ? `The Chairperson approved your apology/waiver for the ${params.record.weekDate} meeting (KSh 0)${safeNote ? `: ${safeNote}` : '.'}`
        : `The Chairperson confirmed a ${formatKes(penaltyAmount)} attendance fine for ${params.record.weekDate}${safeNote ? `: ${safeNote}` : '.'}`;

  await createInAppNotification({
    targetUid: params.record.memberUid,
    targetRole: 'member',
    senderUid: params.actor.uid,
    senderName: safeActorName || 'Chairperson',
    category: 'system',
    title: notifTitle,
    message: notifMessage,
    relatedEntityType: 'attendance',
    relatedEntityId: attendanceId,
    dedupeKey: `att_${attendanceId}_${chairDecision}_${penaltyAmount}`,
  });
}

export async function saveOfficialContacts(
  contacts: Omit<OfficialContactsSupportDoc, 'updatedByUid' | 'updatedByName' | 'updatedAt'>,
  actor: UserAccount
): Promise<void> {
  const ref = doc(db, 'officialContacts', 'support');
  const payConfigRef = doc(db, 'config', 'payment');
  const auditRef = makeAuditRef();
  const resolvedPhone = resolveOfficialTreasurerPhone(contacts.treasurerPhone);
  const resolvedTreasName = clamp(contacts.treasurerName, SCHEMA_LIMITS.DISPLAY_NAME_MAX);
  const safeActorName = clamp(actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX);
  try {
    const batch = writeBatch(db);
    batch.set(ref, {
      chairpersonName: clamp(contacts.chairpersonName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      chairpersonPhone: clamp(contacts.chairpersonPhone, SCHEMA_LIMITS.PHONE_MAX),
      secretaryName: clamp(contacts.secretaryName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      secretaryPhone: clamp(contacts.secretaryPhone, SCHEMA_LIMITS.PHONE_MAX),
      treasurerName: resolvedTreasName,
      treasurerPhone: resolvedPhone,
      treasurerWhatsappEnabled: Boolean(contacts.treasurerWhatsappEnabled),
      technicalEmail: clamp(contacts.technicalEmail, SCHEMA_LIMITS.EMAIL_MAX),
      note: clamp(contacts.note, 240),
      updatedByUid: actor.uid,
      updatedByName: safeActorName,
      updatedAt: serverTimestamp(),
    });
    batch.set(payConfigRef, {
      treasurerPhoneNumber: clamp(resolvedPhone, SCHEMA_LIMITS.PHONE_MAX),
      treasurerName: resolvedTreasName || 'Official Treasurer',
      defaultWeeklyContributionKes: 200,
      inattendancePenaltyKes: 100,
      latePenaltyKes: 50,
      updatedByUid: actor.uid,
      updatedByName: safeActorName,
      updatedAt: serverTimestamp(),
    });
    batch.set(auditRef, {
      action: 'OFFICIAL_CONTACTS_UPDATED',
      entityType: 'officialContacts',
      entityId: 'support',
      summary: clamp(
        `Updated protected Official Support Contacts and config/payment (Treasurer WhatsApp=${Boolean(contacts.treasurerWhatsappEnabled)}).`,
        SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
      ),
      actorUid: actor.uid,
      actorName: safeActorName,
      actorRole: actor.role,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'officialContacts/support');
  }
}

export async function syncPaymentConfigFromContacts(params: {
  treasurerPhoneNumber: string;
  treasurerName?: string;
  defaultWeeklyContributionKes?: number;
  inattendancePenaltyKes?: number;
  latePenaltyKes?: number;
  actor: UserAccount;
}): Promise<void> {
  const payConfigRef = doc(db, 'config', 'payment');
  const resolvedPhone = resolveOfficialTreasurerPhone(params.treasurerPhoneNumber);
  const safeActorName = clamp(params.actor.displayName || 'Chairperson', SCHEMA_LIMITS.DISPLAY_NAME_MAX);
  await setDoc(payConfigRef, {
    treasurerPhoneNumber: clamp(resolvedPhone, SCHEMA_LIMITS.PHONE_MAX),
    treasurerName: clamp(params.treasurerName || 'Official Treasurer', SCHEMA_LIMITS.DISPLAY_NAME_MAX),
    defaultWeeklyContributionKes: Math.max(1, Math.round(params.defaultWeeklyContributionKes || 200)),
    inattendancePenaltyKes: Math.max(0, Math.round(params.inattendancePenaltyKes || 100)),
    latePenaltyKes: Math.max(0, Math.round(params.latePenaltyKes || 50)),
    updatedByUid: params.actor.uid,
    updatedByName: safeActorName,
    updatedAt: serverTimestamp(),
  });
}

export async function fetchAuthoritativePaymentConfig(): Promise<PaymentConfigRecord | null> {
  try {
    const snap = await getDoc(doc(db, 'config', 'payment'));
    if (snap.exists()) {
      return snap.data() as PaymentConfigRecord;
    }
  } catch {
    // Fall back gracefully if offline or before bootstrap
  }
  return null;
}

const configuredApkUrl = ((typeof import.meta !== 'undefined' && import.meta.env?.VITE_ALLY_MEMBER_APK_URL) || '').trim();
export const ALLY_MEMBER_APK_URL =
  configuredApkUrl ||
  'https://github.com/zachotieno9-debug/Success-allies-apps/releases/download/v1.3.4/AllyMember.apk';

export function isAllyMemberApkConfigured(): boolean {
  return ALLY_MEMBER_APK_URL.startsWith('https://');
}

export function buildAllyMemberPayUri(params: {
  requestId: string;
  category: PaymentCategory;
  amountKes: number;
  simSlot: PaymentSimSlot;
  treasurerPhone?: string;
  treasurerName?: string;
  memberUid?: string;
  memberCode?: string;
  memberName?: string;
  targetFund?: string;
  mode?: 'background' | 'foreground';
  createdAtIso?: string;
  provider?: PaymentProviderId;
}): string {
  const categoryMeta = resolvePaymentCategoryMetadata(params.category);
  const inferredTargetFund =
    params.targetFund ||
    (params.category === 'contribution'
      ? '25_75_split'
      : params.category === 'fine'
        ? 'penalty_income'
        : params.category === 'loan_repayment'
          ? 'loan_repayment'
          : 'individual_savings');

  const qs = new URLSearchParams({
    requestId: params.requestId,
    category: params.category,
    categoryId: categoryMeta.categoryId,
    categoryName: categoryMeta.categoryName,
    targetFund: inferredTargetFund,
    amountKes: String(Math.round(params.amountKes)),
    currency: 'KES',
    sim: String(params.simSlot),
    ussd: '*334#',
    mode: params.mode || 'background',
    backgroundMode: params.mode === 'foreground' ? 'false' : 'true',
    autoDial: 'true',
    autoStartUssd: 'true',
    allowRespond: 'true',
    overlay: 'translucent',
    keepWebsiteOpen: 'true',
    returnToWebsite: 'true',
    portal: 'https://success-allies-2026-za.web.app',
    authoritativeSource: 'firestore',
    provider: params.provider || 'assisted_ussd_ally_member',
    preparingNotice: PAYMENT_PREPARING_MESSAGE,
    createdAtIso: params.createdAtIso || new Date().toISOString(),
    patienceNoticeSec: String(PAYMENT_PATIENCE_NOTICE_DELAY_SEC),
    patienceNotice: PAYMENT_PATIENCE_NOTICE_MESSAGE,
  });
  if (params.treasurerPhone?.trim()) {
    qs.set('treasurerPhone', params.treasurerPhone.trim());
  }
  if (params.treasurerName?.trim()) {
    qs.set('treasurerName', params.treasurerName.trim());
  }
  if (params.memberUid?.trim()) {
    qs.set('memberUid', params.memberUid.trim());
  }
  if (params.memberCode?.trim()) {
    qs.set('memberCode', params.memberCode.trim());
  }
  if (params.memberName?.trim()) {
    qs.set('memberName', params.memberName.trim());
  }
  return `allymember://pay?${qs.toString().replace(/\+/g, '%20')}`;
}

export function launchAllyMemberApp(uri: string): void {
  if (typeof window === 'undefined' || !uri) return;
  markExternalAppLaunchWindow(600_000);
  try {
    // Top-level custom-scheme assignment inside a user gesture is the most reliable
    // way for Android Chrome and installed PWAs to invoke AllyMember without blocking
    // synthetic offscreen anchors or navigating away from the SPA session.
    window.location.assign(uri);
  } catch {
    try {
      const anchor = document.createElement('a');
      anchor.href = uri;
      anchor.rel = 'noopener';
      document.body.appendChild(anchor);
      anchor.click();
      window.setTimeout(() => {
        try {
          anchor.remove();
        } catch {
          // Ignore cleanup errors
        }
      }, 1500);
    } catch {
      // Browser blocked custom scheme; direct clickable link remains rendered in the card/modal
    }
  }
}

export function buildAlliesTreasurerCommandUri(params: {
  commandId: string;
  commandType:
    | 'DEPOSIT_TO_MSHWARI'
    | 'CHECK_MSHWARI_BALANCE'
    | 'WITHDRAW_FROM_MSHWARI'
    | 'REFUND_MEMBER'
    | 'DISBURSE_SAVINGS'
    | 'DISBURSE_LOAN';
  amountKes: number;
  purpose?: string;
  recipientPhone?: string;
  recipientName?: string;
  authorizationId?: string;
  mode?: 'background' | 'foreground';
  createdAtIso?: string;
}): string {
  const qs = new URLSearchParams({
    commandId: params.commandId,
    commandType: params.commandType,
    amountKes: String(Math.max(0, Math.round(params.amountKes || 0))),
    currency: 'KES',
    ussd: '*334#',
    mode: params.mode || 'background',
    backgroundMode: params.mode === 'foreground' ? 'false' : 'true',
    autoDial: 'true',
    autoStartUssd: 'true',
    allowRespond: 'true',
    overlay: 'translucent',
    keepWebsiteOpen: 'true',
    returnToWebsite: 'true',
    pinEntry: 'manual_treasurer_only',
    portal: 'https://success-allies-2026-za.web.app',
    authoritativeSource: 'firestore',
    createdAtIso: params.createdAtIso || new Date().toISOString(),
  });
  if (params.purpose?.trim()) {
    qs.set('purpose', params.purpose.trim().slice(0, 160));
  }
  if (params.recipientPhone?.trim()) {
    qs.set('recipientPhone', params.recipientPhone.trim());
  }
  if (params.recipientName?.trim()) {
    qs.set('recipientName', params.recipientName.trim().slice(0, 80));
  }
  if (params.authorizationId?.trim()) {
    qs.set('authorizationId', params.authorizationId.trim());
  }
  return `alliestreasurer://command?${qs.toString().replace(/\+/g, '%20')}`;
}

export function launchAlliesTreasurerApp(uri: string): void {
  if (typeof window === 'undefined' || !uri) return;
  markExternalAppLaunchWindow(600_000);
  try {
    window.location.assign(uri);
  } catch {
    try {
      const anchor = document.createElement('a');
      anchor.href = uri;
      anchor.rel = 'noopener';
      document.body.appendChild(anchor);
      anchor.click();
      window.setTimeout(() => {
        try {
          anchor.remove();
        } catch {
          // Ignore cleanup errors
        }
      }, 1500);
    } catch {
      // Browser blocked custom scheme; direct clickable link remains rendered in the panel
    }
  }
}

export function generatePaymentRequestId(): string {
  return doc(collection(db, 'paymentRequests')).id;
}

function mapUssdStatusToStandardStatus(ussdStatus: UssdSessionStatus): StandardPaymentStatus {
  switch (ussdStatus) {
    case 'request_received':
      return 'received';
    case 'preparing_ussd':
      return 'preparing';
    case 'waiting_mpesa_confirmation':
      return 'awaiting_pin';
    case 'payment_confirmed':
    case 'member_confirmed':
      return 'awaiting_sms_verification';
    case 'cancelled':
      return 'cancelled';
    case 'failed':
      return 'failed';
    case 'timed_out':
      return 'timed_out';
    default:
      return 'pending_device';
  }
}

async function syncStandardPaymentDocNonFatal(
  requestId: string,
  payload: Record<string, unknown>
): Promise<void> {
  if (!requestId) return;
  try {
    const stdRef = doc(db, 'payment_requests', requestId);
    const snap = await getDoc(stdRef);
    if (!snap.exists()) return;
    await updateDoc(stdRef, {
      ...payload,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn(`Non-fatal sync skipped for payment_requests/${requestId}:`, err);
  }
}

const inFlightPaymentRequestKeys = new Set<string>();

export async function createPaymentRequest(params: {
  actor: UserAccount;
  category: PaymentCategory;
  standardCategory?: StandardPaymentCategory;
  amountKes: number;
  lockedPolicyAmountKes?: number | null;
  outstandingLoanBalanceKes?: number | null;
  configuredTreasurerPhone?: string | null;
  notes: string;
  relatedEntityType?: '' | 'loan' | 'attendance' | 'contribution';
  relatedEntityId?: string;
  treasurerName: string;
  treasurerPhone: string;
  selectedSimSlot: PaymentSimSlot;
  paymentProvider?: PaymentProviderId;
  requestCreatedAtIso?: string;
  existingRequests?: PaymentRequestRecord[];
  customRequestId?: string;
}): Promise<{ requestId: string; reusedExisting: boolean }> {
  const safeName = ensureSafeMemberName(params.actor.displayName);
  // Use live-subscribed authoritative Treasurer phone immediately so Firestore writes
  // complete before AllyMember responds; fetch only if not already provided.
  const preConfiguredPhone = params.configuredTreasurerPhone?.trim() || '';
  const livePaymentConfig = preConfiguredPhone ? null : await fetchAuthoritativePaymentConfig();
  const authoritativeConfiguredPhone =
    livePaymentConfig?.treasurerPhoneNumber?.trim() ||
    preConfiguredPhone ||
    params.treasurerPhone;
  const authoritativeTreasName =
    livePaymentConfig?.treasurerName?.trim() || params.treasurerName;

  const validated = validateAuthoritativePaymentInitiation({
    memberUid: params.actor.uid,
    memberName: safeName,
    category: params.category,
    standardCategory: params.standardCategory,
    requestedAmountKes: params.amountKes,
    lockedPolicyAmountKes: params.lockedPolicyAmountKes,
    outstandingLoanBalanceKes: params.outstandingLoanBalanceKes,
    configuredTreasurerPhone: authoritativeConfiguredPhone,
    requestedTreasurerPhone: params.treasurerPhone,
    treasurerName: authoritativeTreasName,
  });
  const roundedAmount = validated.amountKes;
  const relType = params.relatedEntityType || '';
  const relId = clamp(params.relatedEntityId || '', 128);

  if (params.existingRequests && params.existingRequests.length > 0) {
    const { reusableRequest, awaitingRequest } = findReusableOpenPaymentRequest({
      existingRequests: params.existingRequests,
      memberUid: params.actor.uid,
      category: params.category,
      amountKes: roundedAmount,
      relatedEntityType: relType,
      relatedEntityId: relId,
    });
    if (reusableRequest?.id) {
      try {
        await updateDoc(doc(db, 'paymentRequests', reusableRequest.id), {
          ussdStatus: 'ussd_triggered',
          preparationNote: '',
          updatedAt: serverTimestamp(),
        });
        await syncStandardPaymentDocNonFatal(reusableRequest.id, {
          status: 'pending_device',
          preparationNote: '',
        });
      } catch {
        // Non-fatal if doc is unchanged or temporarily offline
      }
      return { requestId: reusableRequest.id, reusedExisting: true };
    }
    if (awaitingRequest?.id) {
      throw new Error(
        `You already have an active ${params.category.replace(/_/g, ' ')} request for ${formatKes(roundedAmount)} awaiting Treasurer verification (Ref: ${awaitingRequest.mpesaCode || awaitingRequest.id}). Cancel it or wait for verification before creating a duplicate.`
      );
    }
  }

  const flightKey = `${params.actor.uid}|${params.category}|${roundedAmount}|${relType}|${relId}`;
  if (inFlightPaymentRequestKeys.has(flightKey)) {
    throw new Error('Payment request is already being created. Please wait a moment.');
  }
  inFlightPaymentRequestKeys.add(flightKey);

  const customId = params.customRequestId?.trim();
  const reqRef = customId ? doc(db, 'paymentRequests', customId) : doc(collection(db, 'paymentRequests'));
  const categoryMeta = resolvePaymentCategoryMetadata(params.category);
  const safeMpesaName = clamp(params.actor.mpesaName || '', SCHEMA_LIMITS.DISPLAY_NAME_MAX);
  const nowIso = params.requestCreatedAtIso || new Date().toISOString();
  const expiresAtIso = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();
  const providerId = params.paymentProvider || 'assisted_ussd_ally_member';

  try {
    await setDoc(reqRef, {
      memberUid: params.actor.uid,
      memberName: safeName,
      memberCode: clamp(params.actor.memberCode || 'MEMBER', SCHEMA_LIMITS.MEMBER_CODE_MAX),
      category: params.category,
      categoryId: categoryMeta.categoryId,
      categoryName: categoryMeta.categoryName,
      amountKes: roundedAmount,
      currency: 'KES',
      memberMpesaName: safeMpesaName,
      targetAccount: categoryMeta.targetAccount,
      expiresAtIso,
      schemaVersion: '2.1',
      paymentProvider: providerId,
      ussdStatus: 'ussd_triggered',
      preparationNote: '',
      requestCreatedAtIso: clamp(nowIso, 40),
      reconciliationStatus: 'pending',
      notes: clamp(params.notes || '', SCHEMA_LIMITS.PAYMENT_NOTES_MAX),
      relatedEntityType: relType,
      relatedEntityId: relId,
      treasurerName: clamp(validated.treasurerName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      treasurerPhone: clamp(validated.treasurerPhone, SCHEMA_LIMITS.PHONE_MAX),
      source: 'website',
      selectedSimSlot: params.selectedSimSlot,
      status: 'initiated',
      mpesaCode: '',
      rejectionReason: '',
      submittedAt: null,
      verifiedByUid: '',
      verifiedByName: '',
      verifiedAt: null,
      postedEntityType: '',
      postedEntityId: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (validated.standardCategory) {
      try {
        await setDoc(doc(db, 'payment_requests', reqRef.id), {
          requestId: reqRef.id,
          source: 'website',
          memberId: params.actor.uid,
          memberName: safeName,
          category: validated.standardCategory,
          amount: roundedAmount,
          treasurerPhone: clamp(validated.treasurerPhone, SCHEMA_LIMITS.PHONE_MAX),
          status: 'pending_device',
          treasurerName: clamp(validated.treasurerName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
          providerId,
          selectedSimSlot: params.selectedSimSlot,
          legacyRequestId: reqRef.id,
          notes: clamp(params.notes || '', SCHEMA_LIMITS.PAYMENT_NOTES_MAX),
          preparationNote: '',
          statusReason: '',
          mpesaCode: '',
          relatedEntityType: relType,
          relatedEntityId: relId,
          verifiedByUid: '',
          verifiedByName: '',
          verifiedAt: null,
          postedEntityType: '',
          postedEntityId: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (stdErr) {
        console.warn(`Non-fatal payment_requests/${reqRef.id} create mirror skipped:`, stdErr);
      }
    }

    return { requestId: reqRef.id, reusedExisting: false };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `paymentRequests/${reqRef.id}`);
  } finally {
    inFlightPaymentRequestKeys.delete(flightKey);
  }
}

export async function updatePaymentRequestUssdStatus(params: {
  requestId: string;
  ussdStatus: UssdSessionStatus;
  preparationNote?: string;
}): Promise<void> {
  try {
    const payload: Record<string, unknown> = {
      ussdStatus: params.ussdStatus,
      updatedAt: serverTimestamp(),
    };
    if (typeof params.preparationNote === 'string') {
      payload.preparationNote = clamp(params.preparationNote, 200);
    }
    await updateDoc(doc(db, 'paymentRequests', params.requestId), payload);
    const stdPayload: Record<string, unknown> = {
      status: mapUssdStatusToStandardStatus(params.ussdStatus),
    };
    if (typeof params.preparationNote === 'string') {
      stdPayload.preparationNote = clamp(params.preparationNote, 200);
    }
    await syncStandardPaymentDocNonFatal(params.requestId, stdPayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `paymentRequests/${params.requestId}`);
  }
}

export async function markStandardPaymentRequestTimedOut(requestId: string): Promise<void> {
  if (!requestId) return;
  try {
    const stdRef = doc(db, 'payment_requests', requestId);
    const snap = await getDoc(stdRef);
    if (snap.exists()) {
      const data = snap.data() as StandardPaymentRequestRecord;
      if (
        data.status === 'pending_device' ||
        data.status === 'received' ||
        data.status === 'preparing'
      ) {
        await updateDoc(stdRef, {
          status: 'timed_out',
          statusReason: 'Timed out after 60 seconds waiting for AllyMember response.',
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (err) {
    console.warn(`Unable to mark payment_requests/${requestId} timed_out:`, err);
  }

  try {
    const legRef = doc(db, 'paymentRequests', requestId);
    const legSnap = await getDoc(legRef);
    if (legSnap.exists()) {
      const legData = legSnap.data() as PaymentRequestRecord;
      if (
        legData.status === 'initiated' &&
        (legData.ussdStatus === 'ussd_triggered' ||
          legData.ussdStatus === 'request_received' ||
          legData.ussdStatus === 'preparing_ussd')
      ) {
        await updateDoc(legRef, {
          ussdStatus: 'timed_out',
          preparationNote: 'Timed out after 60 seconds waiting for AllyMember response.',
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch {
    // Non-fatal mirror timeout update
  }
}

export async function cancelStandardPaymentRequest(requestId: string): Promise<void> {
  if (!requestId) return;
  try {
    const stdRef = doc(db, 'payment_requests', requestId);
    const snap = await getDoc(stdRef);
    if (snap.exists()) {
      const data = snap.data() as StandardPaymentRequestRecord;
      if (data.status !== 'confirmed' && data.status !== 'cancelled') {
        await updateDoc(stdRef, {
          status: 'cancelled',
          statusReason: 'Cancelled by member.',
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `payment_requests/${requestId}`);
  }
  try {
    const legRef = doc(db, 'paymentRequests', requestId);
    const legSnap = await getDoc(legRef);
    if (legSnap.exists()) {
      const legData = legSnap.data() as PaymentRequestRecord;
      if (legData.status === 'initiated' || legData.status === 'awaiting_verification') {
        await updateDoc(legRef, {
          status: 'cancelled',
          ussdStatus: 'cancelled',
          reconciliationStatus: 'rejected',
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch {
    // Non-fatal if USSD request has no legacy doc
  }
}

export async function submitStandardPaymentMpesaCode(params: {
  requestId: string;
  mpesaCode: string;
}): Promise<void> {
  const normalized = clamp(
    params.mpesaCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, ''),
    SCHEMA_LIMITS.MPESA_CODE_MAX
  );
  if (normalized.length < 4) {
    throw new Error('Enter a valid M-Pesa confirmation code (at least 4 characters).');
  }
  try {
    const stdRef = doc(db, 'payment_requests', params.requestId);
    const snap = await getDoc(stdRef);
    if (snap.exists()) {
      await updateDoc(stdRef, {
        mpesaCode: normalized,
        status: 'awaiting_sms_verification',
        preparationNote: 'M-Pesa reference submitted. Waiting for Treasurer SMS verification.',
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `payment_requests/${params.requestId}`);
  }
  try {
    const legRef = doc(db, 'paymentRequests', params.requestId);
    const legSnap = await getDoc(legRef);
    if (legSnap.exists()) {
      const legData = legSnap.data() as PaymentRequestRecord;
      if (legData.status === 'initiated' || legData.status === 'awaiting_verification') {
        await updateDoc(legRef, {
          mpesaCode: normalized,
          submittedAt: serverTimestamp(),
          status: 'awaiting_verification',
          ussdStatus: 'member_confirmed',
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch {
    // Non-fatal if standard USSD request has no legacy doc
  }
}

export async function submitPaymentMpesaCode(params: {
  requestId: string;
  mpesaCode: string;
}): Promise<void> {
  const normalized = clamp(
    params.mpesaCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, ''),
    SCHEMA_LIMITS.MPESA_CODE_MAX
  );
  if (normalized.length < 4) {
    throw new Error('Enter a valid M-Pesa confirmation code (at least 4 characters).');
  }
  try {
    await updateDoc(doc(db, 'paymentRequests', params.requestId), {
      mpesaCode: normalized,
      submittedAt: serverTimestamp(),
      status: 'awaiting_verification',
      ussdStatus: 'member_confirmed',
      updatedAt: serverTimestamp(),
    });
    await syncStandardPaymentDocNonFatal(params.requestId, {
      mpesaCode: normalized,
      status: 'awaiting_sms_verification',
      preparationNote: 'M-Pesa reference submitted. Waiting for Treasurer SMS verification.',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `paymentRequests/${params.requestId}`);
  }
}

function findMatchingExistingLedgerPost(params: {
  mpesaCode: string;
  memberUid: string;
  amountKes: number;
  existingContributions?: ContributionRecord[];
  existingTransactions?: LedgerTransaction[];
}): { postedEntityType: 'contribution' | 'transaction'; postedEntityId: string } | null {
  const clean = params.mpesaCode.trim().toUpperCase();
  if (!clean || !params.memberUid) return null;
  const targetAmt = Math.round(params.amountKes);

  const matchedContrib = (params.existingContributions || []).find(
    (c) =>
      c.status === 'posted' &&
      c.memberUid === params.memberUid &&
      Math.round(c.totalAmountKes) === targetAmt &&
      (c.referenceCode || '').trim().toUpperCase() === clean
  );
  if (matchedContrib) {
    const id = matchedContrib.receiptNumber || matchedContrib.id || '';
    if (id) return { postedEntityType: 'contribution', postedEntityId: id };
  }

  const matchedTx = (params.existingTransactions || []).find(
    (t) =>
      t.status === 'posted' &&
      t.memberUid === params.memberUid &&
      Math.round(t.amountKes) === targetAmt &&
      (t.referenceNumber || '').trim().toUpperCase() === clean
  );
  if (matchedTx) {
    const id = matchedTx.receiptNumber || matchedTx.id || '';
    if (id) return { postedEntityType: 'transaction', postedEntityId: id };
  }

  return null;
}

export async function finalizeMatchedPaymentRequestAsVerified(params: {
  request: PaymentRequestRecord;
  mpesaCode: string;
  postedEntityType: 'contribution' | 'repayment' | 'transaction';
  postedEntityId: string;
  actor: UserAccount;
  reason?: string;
}): Promise<boolean> {
  const req = params.request;
  if (!req.id) return false;
  const cleanCode = clamp(
    params.mpesaCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, ''),
    SCHEMA_LIMITS.MPESA_CODE_MAX
  );
  if (cleanCode.length < 4 || !params.postedEntityId.trim()) return false;

  const reqRef = doc(db, 'paymentRequests', req.id);
  const liveSnap = await getDoc(reqRef);
  if (!liveSnap.exists()) return false;
  const liveReq = liveSnap.data() as PaymentRequestRecord;
  if (
    liveReq.status !== 'initiated' &&
    liveReq.status !== 'awaiting_verification' &&
    liveReq.status !== 'under_review'
  ) {
    return false;
  }

  const safeActorName = ensureSafeActorName(params.actor.displayName);
  const auditRef = makeAuditRef();
  try {
    const batch = writeBatch(db);
    batch.update(reqRef, {
      status: 'verified',
      reconciliationStatus: 'verified_posted',
      mpesaCode: cleanCode,
      verifiedByUid: params.actor.uid,
      verifiedByName: safeActorName,
      verifiedAt: serverTimestamp(),
      postedEntityType: params.postedEntityType,
      postedEntityId: clamp(params.postedEntityId, 128),
      updatedAt: serverTimestamp(),
    });
    batch.set(auditRef, {
      action: 'PAYMENT_REQUEST_VERIFIED',
      entityType: 'paymentRequest',
      entityId: req.id,
      summary: clamp(
        params.reason ||
          `Auto-closed matched ${req.category} request (${formatKes(req.amountKes)}) for ${req.memberName} (Ref: ${cleanCode}, Posted: ${params.postedEntityType} ${params.postedEntityId}).`,
        SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
      ),
      actorUid: params.actor.uid,
      actorName: safeActorName,
      actorRole: params.actor.role,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `paymentRequests/${req.id}`);
  }

  await syncStandardPaymentDocNonFatal(req.id, {
    status: 'confirmed',
    mpesaCode: cleanCode,
    verifiedByUid: params.actor.uid,
    verifiedByName: safeActorName,
    verifiedAt: serverTimestamp(),
    postedEntityType: params.postedEntityType,
    postedEntityId: clamp(params.postedEntityId, 128),
  });

  await createInAppNotification({
    targetUid: req.memberUid,
    targetRole: 'member',
    senderUid: params.actor.uid,
    senderName: safeActorName,
    category: 'system',
    title: 'Payment Verified & Posted to Ledger',
    message: `Your ${req.category.replace(/_/g, ' ')} payment of ${formatKes(req.amountKes)} (M-Pesa ${cleanCode}) has been verified and posted (${params.postedEntityId}).`,
    relatedEntityType: params.postedEntityType,
    relatedEntityId: params.postedEntityId,
    deliveryLog: {
      memberName: req.memberName,
      receiptNumber: params.postedEntityId,
      mpesaCode: cleanCode,
      amountKes: req.amountKes,
      paymentCategory: req.category,
      providerName:
        req.source === 'ally_member' ? 'AllyMember Push & Portal Inbox' : 'Portal In-App Alert',
      sourceApp: req.source === 'ally_member' ? 'ally_member' : 'website',
    },
  });

  return true;
}

export async function cancelPaymentRequest(requestId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'paymentRequests', requestId), {
      status: 'cancelled',
      ussdStatus: 'cancelled',
      reconciliationStatus: 'rejected',
      updatedAt: serverTimestamp(),
    });
    await syncStandardPaymentDocNonFatal(requestId, {
      status: 'cancelled',
      statusReason: 'Cancelled by member.',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `paymentRequests/${requestId}`);
  }
}

export async function markPaymentRequestUnderReview(
  requestId: string,
  reconciliationStatus: Extract<
    ReconciliationStatus,
    'pending' | 'sms_detected' | 'matched_needs_review'
  > = 'matched_needs_review'
): Promise<void> {
  try {
    await updateDoc(doc(db, 'paymentRequests', requestId), {
      status: 'under_review',
      reconciliationStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `paymentRequests/${requestId}`);
  }
}

export async function rejectPaymentRequest(params: {
  request: PaymentRequestRecord;
  reason: string;
  treasurerSubmissionId?: string;
  actor: UserAccount;
}): Promise<void> {
  if (!params.request.id) return;
  const cleanReason = clamp(params.reason, SCHEMA_LIMITS.PAYMENT_REJECTION_MAX);
  if (cleanReason.length < 2) {
    throw new Error('Please enter a short rejection reason for the member.');
  }
  const reqRef = doc(db, 'paymentRequests', params.request.id);
  const auditRef = makeAuditRef();
  const safeActorName = clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX);
  try {
    const batch = writeBatch(db);
    batch.update(reqRef, {
      status: 'rejected',
      reconciliationStatus: 'rejected',
      rejectionReason: cleanReason,
      verifiedByUid: params.actor.uid,
      verifiedByName: safeActorName,
      updatedAt: serverTimestamp(),
    });
    if (params.treasurerSubmissionId) {
      batch.update(doc(db, 'treasurerSubmissions', params.treasurerSubmissionId), {
        processingStatus: 'rejected',
        rejectionReason: cleanReason,
        verifiedByUid: params.actor.uid,
        verifiedByName: safeActorName,
        updatedAt: serverTimestamp(),
      });
    }
    batch.set(auditRef, {
      action: 'PAYMENT_REQUEST_REJECTED',
      entityType: 'paymentRequest',
      entityId: params.request.id,
      summary: clamp(
        `Rejected ${params.request.category} payment request (${formatKes(params.request.amountKes)}) for ${params.request.memberName}: ${cleanReason}`,
        SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
      ),
      actorUid: params.actor.uid,
      actorName: safeActorName,
      actorRole: params.actor.role,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `paymentRequests/${params.request.id}`);
  }

  await syncStandardPaymentDocNonFatal(params.request.id, {
    status: 'failed',
    statusReason: cleanReason,
    verifiedByUid: params.actor.uid,
    verifiedByName: safeActorName,
  });
}

export async function verifyAndPostPaymentRequest(params: {
  request: PaymentRequestRecord;
  mpesaCode: string;
  paymentDate?: string;
  notes?: string;
  groupConfig: GroupConfig;
  existingContributions: ContributionRecord[];
  existingTransactions: LedgerTransaction[];
  existingPaymentRequests?: PaymentRequestRecord[];
  loan?: LoanRecord | null;
  existingRepayments?: RepaymentRecord[];
  directory?: DirectoryMember[];
  principalPortionKes?: number;
  interestPortionKes?: number;
  otherFundCategory?: 'group_growth' | 'individual_savings';
  treasurerSubmissionId?: string;
  actor: UserAccount;
}): Promise<{ postedEntityType: 'contribution' | 'repayment' | 'transaction'; postedEntityId: string; mpesaCode: string }> {
  const req = params.request;
  if (!req.id) {
    throw new Error('Payment request ID is missing.');
  }
  const cleanCode = clamp(
    params.mpesaCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, ''),
    SCHEMA_LIMITS.MPESA_CODE_MAX
  );
  if (cleanCode.length < 4) {
    throw new Error('Enter a valid M-Pesa confirmation code (at least 4 characters) before verifying.');
  }

  // Live Firestore idempotency check to prevent double-verification between Website & Allies Treasurer
  const reqRef = doc(db, 'paymentRequests', req.id);
  const liveSnap = await getDoc(reqRef);
  if (!liveSnap.exists()) {
    throw new Error('Payment request record no longer exists.');
  }
  const liveReq = liveSnap.data() as PaymentRequestRecord;
  if (liveReq.status === 'verified') {
    throw new Error(
      `This payment request has already been verified (${liveReq.postedEntityId || liveReq.mpesaCode}). Duplicate posting blocked.`
    );
  }
  if (liveReq.status === 'rejected' || liveReq.status === 'cancelled') {
    throw new Error(`Cannot verify payment request because its status is "${liveReq.status}".`);
  }

  const existingSameMemberPost = findMatchingExistingLedgerPost({
    mpesaCode: cleanCode,
    memberUid: req.memberUid,
    amountKes: req.amountKes,
    existingContributions: params.existingContributions,
    existingTransactions: params.existingTransactions,
  });

  if (
    !existingSameMemberPost &&
    isDuplicateMpesaReferenceCode({
      mpesaCode: cleanCode,
      existingContributions: params.existingContributions,
      existingTransactions: params.existingTransactions,
      existingPaymentRequests: params.existingPaymentRequests,
    })
  ) {
    throw new Error(`M-Pesa reference "${cleanCode}" is already recorded in the ledger. Duplicate posting blocked.`);
  }

  const payDate = clamp(params.paymentDate || getTodayNairobiIso(), SCHEMA_LIMITS.DATE_MAX);
  const extraNote = clamp(params.notes || req.notes || '', SCHEMA_LIMITS.NOTE_MAX);

  let postedEntityType: 'contribution' | 'repayment' | 'transaction' = 'contribution';
  let postedEntityId = '';

  if (existingSameMemberPost) {
    postedEntityType = existingSameMemberPost.postedEntityType;
    postedEntityId = existingSameMemberPost.postedEntityId;
  } else if (req.category === 'contribution') {
    const receiptNumber = await postContributionWithLedger({
      memberUid: req.memberUid,
      memberName: req.memberName,
      memberCode: req.memberCode,
      weekDate: payDate,
      totalAmountKes: req.amountKes,
      storageAccountLabel: 'M-Shwari (Temporary Storage)',
      referenceCode: cleanCode,
      notes: extraNote || `Verified member payment request ${req.id}`,
      config: params.groupConfig,
      actor: params.actor,
      directory: params.directory,
    });
    postedEntityType = 'contribution';
    postedEntityId = receiptNumber;
  } else if (req.category === 'loan_repayment') {
    if (!params.loan || !params.loan.id) {
      throw new Error('Select the active disbursed/overdue loan to apply this loan repayment to.');
    }
    const existingRepays = params.existingRepayments || [];
    const pos = computeLoanLivePosition({
      loan: params.loan,
      repayments: existingRepays,
      asOfDate: payDate,
    });
    let interestPortionKes =
      typeof params.interestPortionKes === 'number'
        ? Math.max(0, Math.round(params.interestPortionKes))
        : Math.min(req.amountKes, Math.round(pos.remainingInterestKes));
    let principalPortionKes =
      typeof params.principalPortionKes === 'number'
        ? Math.max(0, Math.round(params.principalPortionKes))
        : req.amountKes - interestPortionKes;
    if (principalPortionKes + interestPortionKes !== req.amountKes) {
      interestPortionKes = Math.min(req.amountKes, Math.max(0, interestPortionKes));
      principalPortionKes = req.amountKes - interestPortionKes;
    }
    const res = await recordLoanRepayment({
      loan: params.loan,
      existingRepayments: existingRepays,
      existingTransactions: params.existingTransactions,
      principalPortionKes,
      interestPortionKes,
      repaymentDate: payDate,
      referenceCode: cleanCode,
      notes: extraNote || `Verified member payment request ${req.id}`,
      actor: params.actor,
      directory: params.directory,
    });
    postedEntityType = 'repayment';
    postedEntityId = res.receiptNumber;
  } else if (req.category === 'fine') {
    const txId = await postStandaloneTransaction({
      memberUid: req.memberUid,
      memberName: req.memberName,
      memberCode: req.memberCode,
      transactionDate: payDate,
      type: 'penalty_absence',
      direction: 'credit',
      fundCategory: 'penalty_income',
      amountKes: req.amountKes,
      referenceNumber: cleanCode,
      description: extraNote || `Verified fine/penalty payment (${cleanCode})`,
      issueReceipt: true,
      actor: params.actor,
      directory: params.directory,
    });
    postedEntityType = 'transaction';
    postedEntityId = txId;
  } else {
    const notesStr = req.notes || '';
    const explicitlyIndividual = /\[Target:\s*Individual Savings\]/i.test(notesStr);
    const resolvedOtherFund: 'individual_savings' | 'group_growth' =
      params.otherFundCategory ||
      (!explicitlyIndividual && /\[Target:\s*Group Growth Fund\]|group\s+growth/i.test(notesStr)
        ? 'group_growth'
        : 'individual_savings');
    const txId = await postStandaloneTransaction({
      memberUid: req.memberUid,
      memberName: req.memberName,
      memberCode: req.memberCode,
      transactionDate: payDate,
      type: 'adjustment',
      direction: 'credit',
      fundCategory: resolvedOtherFund,
      amountKes: req.amountKes,
      referenceNumber: cleanCode,
      description: extraNote || `Verified approved member payment (${cleanCode})`,
      issueReceipt: true,
      actor: params.actor,
      directory: params.directory,
    });
    postedEntityType = 'transaction';
    postedEntityId = txId;
  }

  const auditRef = makeAuditRef();
  const safeActorName = ensureSafeActorName(params.actor.displayName);
  try {
    const batch = writeBatch(db);
    batch.update(reqRef, {
      status: 'verified',
      reconciliationStatus: 'verified_posted',
      mpesaCode: cleanCode,
      verifiedByUid: params.actor.uid,
      verifiedByName: safeActorName,
      verifiedAt: serverTimestamp(),
      postedEntityType,
      postedEntityId: clamp(postedEntityId, 128),
      updatedAt: serverTimestamp(),
    });
    batch.set(auditRef, {
      action: 'PAYMENT_REQUEST_VERIFIED',
      entityType: 'paymentRequest',
      entityId: req.id,
      summary: clamp(
        `Verified & posted ${req.category} payment of ${formatKes(req.amountKes)} for ${req.memberName} (Ref: ${cleanCode}, Posted: ${postedEntityType} ${postedEntityId}).`,
        SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
      ),
      actorUid: params.actor.uid,
      actorName: safeActorName,
      actorRole: params.actor.role,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `paymentRequests/${req.id}`);
  }

  // Secondary updates run in isolated try/catch blocks so a legacy attendance doc
  // or already-verified treasurerSubmission can never abort paymentRequest verification.
  if (req.category === 'fine') {
    try {
      const attBatch = writeBatch(db);
      let attCount = 0;
      if (req.relatedEntityType === 'attendance' && req.relatedEntityId) {
        attBatch.update(doc(db, 'attendance', req.relatedEntityId), {
          finePaid: true,
          paid: true,
          fineStatus: 'paid',
          paidReceiptNumber: clamp(postedEntityId, SCHEMA_LIMITS.RECEIPT_MAX),
          paidReferenceCode: cleanCode,
          paidAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        attCount += 1;
      } else {
        const attSnap = await getDocs(
          query(collection(db, 'attendance'), where('memberUid', '==', req.memberUid))
        );
        const unsettled = attSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as AttendanceCheckInRecord) }))
          .filter(
            (a) =>
              a.chairDecision === 'penalty_accepted' &&
              (Number(a.penaltyKes) || 0) > 0 &&
              a.finePaid !== true &&
              a.paid !== true &&
              a.fineStatus !== 'paid'
          )
          .sort((a, b) => (a.weekDate || '').localeCompare(b.weekDate || ''));
        const exactIdx = unsettled.findIndex(
          (a) => Math.round(Number(a.penaltyKes)) === Math.round(req.amountKes)
        );
        const ordered =
          exactIdx >= 0
            ? [unsettled[exactIdx], ...unsettled.filter((_, idx) => idx !== exactIdx)]
            : unsettled;
        let budget = Math.round(req.amountKes);
        for (const rec of ordered) {
          const pAmt = Math.round(Number(rec.penaltyKes) || 0);
          if (pAmt <= 0 || budget < pAmt) continue;
          attBatch.update(doc(db, 'attendance', rec.id), {
            finePaid: true,
            paid: true,
            fineStatus: 'paid',
            paidReceiptNumber: clamp(postedEntityId, SCHEMA_LIMITS.RECEIPT_MAX),
            paidReferenceCode: cleanCode,
            paidAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          attCount += 1;
          budget -= pAmt;
        }
      }
      if (attCount > 0) {
        await attBatch.commit();
      }
    } catch (e) {
      console.warn('Could not auto-clear attendance fine doc (attendance)', e);
    }
  }

  if (params.treasurerSubmissionId) {
    try {
      const subRef = doc(db, 'treasurerSubmissions', params.treasurerSubmissionId);
      const subSnap = await getDoc(subRef);
      if (subSnap.exists()) {
        const subData = subSnap.data() as TreasurerSubmissionRecord;
        if (
          subData.processingStatus === 'pending_review' ||
          subData.processingStatus === 'auto_eligible' ||
          subData.processingStatus === 'duplicate_blocked'
        ) {
          await updateDoc(subRef, {
            matchedRequestId: req.id,
            matchedMemberUid: req.memberUid,
            matchedMemberName: clamp(req.memberName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
            matchingResult: 'exact_match',
            matchingConfidence: 100,
            matchingExplanation: clamp(`Verified and posted to ${postedEntityType} (${postedEntityId})`, 300),
            processingStatus: 'verified',
            verifiedByUid: params.actor.uid,
            verifiedByName: safeActorName,
            verifiedAt: serverTimestamp(),
            postedEntityType,
            postedEntityId: clamp(postedEntityId, 128),
            receiptNumber: clamp(postedEntityId, SCHEMA_LIMITS.RECEIPT_MAX),
            updatedAt: serverTimestamp(),
          });
        }
      }
    } catch (e) {
      console.warn(`Could not finalize treasurerSubmissions/${params.treasurerSubmissionId}`, e);
    }
  }

  await createInAppNotification({
    targetUid: req.memberUid,
    targetRole: 'member',
    senderUid: params.actor.uid,
    senderName: safeActorName,
    category: 'system',
    title: 'Payment Verified & Posted to Ledger',
    message: `Your ${req.category.replace(/_/g, ' ')} payment of ${formatKes(req.amountKes)} (M-Pesa ${cleanCode}) has been verified and posted by the Treasurer (${postedEntityId}).`,
    relatedEntityType: postedEntityType,
    relatedEntityId: postedEntityId,
    deliveryLog: {
      memberName: req.memberName,
      receiptNumber: postedEntityId,
      mpesaCode: cleanCode,
      amountKes: req.amountKes,
      paymentCategory: req.category,
      providerName: req.source === 'ally_member' ? 'AllyMember Push & Portal Inbox' : 'Portal In-App Alert',
      sourceApp: req.source === 'ally_member' ? 'ally_member' : 'website',
    },
  });

  await notifyTreasurersMshwariTransferNeeded({
    amountKes: req.amountKes,
    mpesaCode: cleanCode,
    memberName: req.memberName,
    sourceLabel: `Verified ${req.category.replace(/_/g, ' ')}`,
    relatedEntityType: postedEntityType,
    relatedEntityId: postedEntityId,
    actor: params.actor,
    directory: params.directory,
  });

  return { postedEntityType, postedEntityId, mpesaCode: cleanCode };
}

export async function submitTreasurerSubmission(params: {
  mpesaCode: string;
  senderName: string;
  senderPhone: string;
  amountKes: number;
  recipientPhone: string;
  recipientName: string;
  txDate: string;
  txTime: string;
  smsReceivedAtIso?: string;
  rawSummary: string;
  autoCategory?: TreasurerAutoCategory;
  groupConfig?: Pick<
    GroupConfig,
    'weeklyContributionKes' | 'growthPercentage' | 'savingsPercentage' | 'latePenaltyKes' | 'absencePenaltyKes'
  >;
  matchedRequestId: string;
  matchedMemberUid: string;
  matchedMemberName: string;
  matchingResult: TreasurerMatchingResult;
  matchingConfidence: number;
  matchingExplanation: string;
  candidateRequestIds: string[];
  processingStatus: Exclude<TreasurerProcessingStatus, 'verified' | 'rejected'>;
  sourceApp: TreasurerSubmissionSource;
  sourceDeviceId?: string;
  actor: UserAccount;
}): Promise<string> {
  const cleanCode = clamp(
    params.mpesaCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, ''),
    SCHEMA_LIMITS.MPESA_CODE_MAX
  );
  if (cleanCode.length < 4) {
    throw new Error('M-Pesa transaction code must be at least 4 characters.');
  }
  const roundedAmount = Math.round(Number(params.amountKes));
  if (!Number.isFinite(roundedAmount) || roundedAmount <= 0) {
    throw new Error('Amount must be greater than KES 0.');
  }

  const resolvedAutoCategory: TreasurerAutoCategory =
    params.autoCategory ||
    (params.groupConfig
      ? classifyIncomingMpesaAmount(roundedAmount, params.groupConfig).autoCategory
      : roundedAmount === 200
        ? 'contribution'
        : roundedAmount === 50
          ? 'penalty_late'
          : roundedAmount === 100
            ? 'penalty_absence'
            : 'unclassified_partial');

  const subRef = doc(collection(db, 'treasurerSubmissions'));
  try {
    await setDoc(subRef, {
      mpesaCode: cleanCode,
      senderName: clamp(params.senderName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      senderPhone: clamp(params.senderPhone, SCHEMA_LIMITS.PHONE_MAX),
      amountKes: roundedAmount,
      recipientPhone: clamp(params.recipientPhone, SCHEMA_LIMITS.PHONE_MAX),
      recipientName: clamp(params.recipientName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      txDate: clamp(params.txDate || getTodayNairobiIso(), SCHEMA_LIMITS.DATE_MAX),
      txTime: clamp(params.txTime || '', 20),
      smsReceivedAtIso: clamp(params.smsReceivedAtIso || new Date().toISOString(), 40),
      rawSummary: clamp(params.rawSummary || '', SCHEMA_LIMITS.RAW_SUMMARY_MAX),
      autoCategory: resolvedAutoCategory,
      matchedRequestId: clamp(params.matchedRequestId || '', 128),
      matchedMemberUid: clamp(params.matchedMemberUid || '', 128),
      matchedMemberName: clamp(params.matchedMemberName || '', SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      matchingResult: params.matchingResult,
      matchingConfidence: Math.min(100, Math.max(0, Math.round(params.matchingConfidence))),
      matchingExplanation: clamp(params.matchingExplanation || '', 300),
      candidateRequestIds: params.candidateRequestIds.slice(0, 15),
      processingStatus: params.processingStatus,
      sourceApp: params.sourceApp,
      sourceDeviceId: clamp(params.sourceDeviceId || 'web_treasurer_console', 128),
      rejectionReason: '',
      verifiedByUid: '',
      verifiedByName: '',
      verifiedAt: null,
      postedEntityType: '',
      postedEntityId: '',
      receiptNumber: '',
      submittedByUid: params.actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return subRef.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `treasurerSubmissions/${subRef.id}`);
  }
}

export async function verifyAndPostTreasurerSubmissionDirect(params: {
  submission: TreasurerSubmissionRecord;
  allocationAccount: TreasurerAllocationAccount;
  memberUid: string;
  memberName: string;
  groupConfig: GroupConfig;
  existingContributions: ContributionRecord[];
  existingTransactions: LedgerTransaction[];
  existingPaymentRequests?: PaymentRequestRecord[];
  linkedPaymentRequest?: PaymentRequestRecord | null;
  loan?: LoanRecord | null;
  existingRepayments?: RepaymentRecord[];
  directory?: DirectoryMember[];
  attendanceId?: string;
  notes?: string;
  actor: UserAccount;
}): Promise<{ postedEntityType: 'contribution' | 'repayment' | 'transaction'; postedEntityId: string }> {
  const sub = params.submission;
  if (!sub.id) {
    throw new Error('Submission ID is missing.');
  }

  // If paired with an open paymentRequest and matching category, delegate to verifyAndPostPaymentRequest
  // when allocation matches the request category; otherwise post cleanly and close both docs.
  if (
    params.linkedPaymentRequest?.id &&
    (params.linkedPaymentRequest.status === 'initiated' ||
      params.linkedPaymentRequest.status === 'awaiting_verification' ||
      params.linkedPaymentRequest.status === 'under_review')
  ) {
    const reqCat = params.linkedPaymentRequest.category;
    const compatible =
      (reqCat === 'contribution' && params.allocationAccount === 'contribution') ||
      (reqCat === 'fine' &&
        (params.allocationAccount === 'penalty_late' || params.allocationAccount === 'penalty_absence')) ||
      (reqCat === 'loan_repayment' && params.allocationAccount === 'loan_repayment') ||
      (reqCat === 'other' &&
        (params.allocationAccount === 'group_growth' || params.allocationAccount === 'individual_savings'));
    if (compatible) {
      const res = await verifyAndPostPaymentRequest({
        request: params.linkedPaymentRequest,
        mpesaCode: sub.mpesaCode,
        paymentDate: sub.txDate || getTodayNairobiIso(),
        notes: params.notes,
        groupConfig: params.groupConfig,
        existingContributions: params.existingContributions,
        existingTransactions: params.existingTransactions,
        existingPaymentRequests: params.existingPaymentRequests,
        loan: params.loan,
        existingRepayments: params.existingRepayments,
        directory: params.directory,
        otherFundCategory:
          params.allocationAccount === 'individual_savings' ? 'individual_savings' : 'group_growth',
        treasurerSubmissionId: sub.id,
        actor: params.actor,
      });
      return {
        postedEntityType: res.postedEntityType,
        postedEntityId: res.postedEntityId,
      };
    }
  }

  const cleanCode = clamp(
    sub.mpesaCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, ''),
    SCHEMA_LIMITS.MPESA_CODE_MAX
  );
  if (cleanCode.length < 4) {
    throw new Error('Submission M-Pesa code is invalid.');
  }

  const subRef = doc(db, 'treasurerSubmissions', sub.id);
  const liveSnap = await getDoc(subRef);
  if (!liveSnap.exists()) {
    throw new Error('Treasurer submission record no longer exists.');
  }
  const liveSub = liveSnap.data() as TreasurerSubmissionRecord;
  if (liveSub.processingStatus === 'verified') {
    throw new Error(`Submission ${cleanCode} is already verified and posted (${liveSub.receiptNumber || liveSub.postedEntityId}).`);
  }
  if (liveSub.processingStatus === 'rejected') {
    throw new Error('Rejected submissions cannot be posted.');
  }

  const targetUid = params.memberUid.trim();
  const targetName = clamp(params.memberName || 'Member', SCHEMA_LIMITS.DISPLAY_NAME_MAX);
  if (!targetUid) {
    throw new Error('Select the paying member before verifying and posting.');
  }

  const existingSameMemberPost = findMatchingExistingLedgerPost({
    mpesaCode: cleanCode,
    memberUid: targetUid,
    amountKes: sub.amountKes,
    existingContributions: params.existingContributions,
    existingTransactions: params.existingTransactions,
  });

  if (
    !existingSameMemberPost &&
    isDuplicateMpesaReferenceCode({
      mpesaCode: cleanCode,
      existingContributions: params.existingContributions,
      existingTransactions: params.existingTransactions,
      existingPaymentRequests: params.existingPaymentRequests,
    })
  ) {
    throw new Error(`M-Pesa reference "${cleanCode}" is already posted in the ledger. Duplicate blocked.`);
  }

  const txDate = clamp(sub.txDate || getTodayNairobiIso(), SCHEMA_LIMITS.DATE_MAX);
  const extraNote = clamp(
    params.notes || `Allies Treasurer auto-categorized M-Pesa ${cleanCode} (${sub.senderName || targetName})`,
    SCHEMA_LIMITS.NOTE_MAX
  );

  let postedEntityType: 'contribution' | 'repayment' | 'transaction' = 'contribution';
  let postedEntityId = '';

  if (existingSameMemberPost) {
    postedEntityType = existingSameMemberPost.postedEntityType;
    postedEntityId = existingSameMemberPost.postedEntityId;
  } else if (params.allocationAccount === 'contribution') {
    postedEntityId = await postContributionWithLedger({
      memberUid: targetUid,
      memberName: targetName,
      weekDate: txDate,
      totalAmountKes: sub.amountKes,
      storageAccountLabel: 'M-Shwari (Temporary Storage)',
      referenceCode: cleanCode,
      notes: extraNote,
      config: params.groupConfig,
      actor: params.actor,
      directory: params.directory,
    });
    postedEntityType = 'contribution';
  } else if (params.allocationAccount === 'penalty_late' || params.allocationAccount === 'penalty_absence') {
    postedEntityId = await postStandaloneTransaction({
      memberUid: targetUid,
      memberName: targetName,
      transactionDate: txDate,
      type: params.allocationAccount,
      direction: 'credit',
      fundCategory: 'penalty_income',
      amountKes: sub.amountKes,
      referenceNumber: cleanCode,
      description:
        params.allocationAccount === 'penalty_late'
          ? `Late arrival penalty payment verified (${cleanCode})`
          : `Meeting absence penalty payment verified (${cleanCode})`,
      issueReceipt: true,
      actor: params.actor,
      directory: params.directory,
    });
    postedEntityType = 'transaction';
  } else if (params.allocationAccount === 'loan_repayment') {
    if (!params.loan?.id) {
      throw new Error(`No active disbursed/overdue loan selected for ${targetName}.`);
    }
    const existingRepays = params.existingRepayments || [];
    const pos = computeLoanLivePosition({
      loan: params.loan,
      repayments: existingRepays,
      asOfDate: txDate,
    });
    const interestPortionKes = Math.min(sub.amountKes, Math.max(0, Math.round(pos.remainingInterestKes)));
    const principalPortionKes = Math.max(0, sub.amountKes - interestPortionKes);
    const res = await recordLoanRepayment({
      loan: params.loan,
      existingRepayments: existingRepays,
      existingTransactions: params.existingTransactions,
      principalPortionKes,
      interestPortionKes,
      repaymentDate: txDate,
      referenceCode: cleanCode,
      notes: extraNote,
      actor: params.actor,
      directory: params.directory,
    });
    postedEntityType = 'repayment';
    postedEntityId = res.receiptNumber;
  } else if (params.allocationAccount === 'individual_savings') {
    postedEntityId = await postStandaloneTransaction({
      memberUid: targetUid,
      memberName: targetName,
      transactionDate: txDate,
      type: 'contribution_savings',
      direction: 'credit',
      fundCategory: 'individual_savings',
      amountKes: sub.amountKes,
      referenceNumber: cleanCode,
      description: extraNote || `Allocated to Individual Savings (${cleanCode})`,
      issueReceipt: true,
      actor: params.actor,
      directory: params.directory,
    });
    postedEntityType = 'transaction';
  } else {
    postedEntityId = await postStandaloneTransaction({
      memberUid: targetUid,
      memberName: targetName,
      transactionDate: txDate,
      type: 'contribution_growth',
      direction: 'credit',
      fundCategory: 'group_growth',
      amountKes: sub.amountKes,
      referenceNumber: cleanCode,
      description: extraNote || `Allocated to Group Growth Fund (${cleanCode})`,
      issueReceipt: true,
      actor: params.actor,
      directory: params.directory,
    });
    postedEntityType = 'transaction';
  }

  const safeActorName = ensureSafeActorName(params.actor.displayName);
  const auditRef = makeAuditRef();

  try {
    const batch = writeBatch(db);
    batch.update(subRef, {
      allocatedCategory: params.allocationAccount,
      matchedRequestId: params.linkedPaymentRequest?.id || sub.matchedRequestId || '',
      matchedMemberUid: targetUid,
      matchedMemberName: targetName,
      matchingResult: 'exact_match',
      matchingConfidence: Math.max(95, sub.matchingConfidence || 95),
      matchingExplanation: clamp(
        `Verified & posted to ${params.allocationAccount.replace(/_/g, ' ')} (${postedEntityId})`,
        300
      ),
      processingStatus: 'verified',
      verifiedByUid: params.actor.uid,
      verifiedByName: safeActorName,
      verifiedAt: serverTimestamp(),
      postedEntityType,
      postedEntityId: clamp(postedEntityId, 128),
      receiptNumber: clamp(postedEntityId, SCHEMA_LIMITS.RECEIPT_MAX),
      updatedAt: serverTimestamp(),
    });
    batch.set(auditRef, {
      action: 'TREASURER_SUBMISSION_POSTED',
      entityType: 'treasurerSubmission',
      entityId: sub.id,
      summary: clamp(
        `Posted Allies Treasurer M-Pesa ${cleanCode} (${formatKes(sub.amountKes)}) for ${targetName} as ${params.allocationAccount.replace(/_/g, ' ')} (${postedEntityId}).`,
        SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
      ),
      actorUid: params.actor.uid,
      actorName: safeActorName,
      actorRole: params.actor.role,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `treasurerSubmissions/${sub.id}`);
  }

  // Secondary updates run in isolated try/catch blocks so legacy docs or already-verified
  // paymentRequests cannot fail the primary submission verification with a masked path.
  if (
    params.linkedPaymentRequest?.id &&
    (params.linkedPaymentRequest.status === 'initiated' ||
      params.linkedPaymentRequest.status === 'awaiting_verification' ||
      params.linkedPaymentRequest.status === 'under_review')
  ) {
    try {
      const reqRef = doc(db, 'paymentRequests', params.linkedPaymentRequest.id);
      const reqSnap = await getDoc(reqRef);
      if (reqSnap.exists()) {
        const reqData = reqSnap.data() as PaymentRequestRecord;
        if (
          reqData.status === 'initiated' ||
          reqData.status === 'awaiting_verification' ||
          reqData.status === 'under_review'
        ) {
          await updateDoc(reqRef, {
            status: 'verified',
            reconciliationStatus: 'verified_posted',
            mpesaCode: cleanCode,
            verifiedByUid: params.actor.uid,
            verifiedByName: safeActorName,
            verifiedAt: serverTimestamp(),
            postedEntityType,
            postedEntityId: clamp(postedEntityId, 128),
            updatedAt: serverTimestamp(),
          });
        }
      }
    } catch (e) {
      console.warn(`Could not close linked paymentRequests/${params.linkedPaymentRequest.id}`, e);
    }
    await syncStandardPaymentDocNonFatal(params.linkedPaymentRequest.id, {
      status: 'confirmed',
      mpesaCode: cleanCode,
      verifiedByUid: params.actor.uid,
      verifiedByName: safeActorName,
      verifiedAt: serverTimestamp(),
      postedEntityType,
      postedEntityId: clamp(postedEntityId, 128),
    });
  }

  if (params.attendanceId) {
    try {
      await updateDoc(doc(db, 'attendance', params.attendanceId), {
        finePaid: true,
        paid: true,
        fineStatus: 'paid',
        paidReceiptNumber: clamp(postedEntityId, SCHEMA_LIMITS.RECEIPT_MAX),
        paidReferenceCode: cleanCode,
        paidAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (e) {
      console.warn(`Could not mark attendance/${params.attendanceId} paid`, e);
    }
  } else if (
    params.allocationAccount === 'penalty_late' ||
    params.allocationAccount === 'penalty_absence'
  ) {
    try {
      const attBatch = writeBatch(db);
      let attCount = 0;
      const attSnap = await getDocs(
        query(collection(db, 'attendance'), where('memberUid', '==', targetUid))
      );
      const unsettled = attSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as AttendanceCheckInRecord) }))
        .filter(
          (a) =>
            a.chairDecision === 'penalty_accepted' &&
            (Number(a.penaltyKes) || 0) > 0 &&
            a.finePaid !== true &&
            a.paid !== true &&
            a.fineStatus !== 'paid'
        )
        .sort((a, b) => (a.weekDate || '').localeCompare(b.weekDate || ''));
      const preferredStatus =
        params.allocationAccount === 'penalty_late' ? 'late' : 'absent_cutoff';
      const exactIdx = unsettled.findIndex(
        (a) =>
          a.status === preferredStatus &&
          Math.round(Number(a.penaltyKes)) === Math.round(sub.amountKes)
      );
      const fallbackIdx =
        exactIdx >= 0
          ? exactIdx
          : unsettled.findIndex((a) => Math.round(Number(a.penaltyKes)) === Math.round(sub.amountKes));
      const ordered =
        fallbackIdx >= 0
          ? [unsettled[fallbackIdx], ...unsettled.filter((_, idx) => idx !== fallbackIdx)]
          : unsettled;
      let budget = Math.round(sub.amountKes);
      for (const rec of ordered) {
        const pAmt = Math.round(Number(rec.penaltyKes) || 0);
        if (pAmt <= 0 || budget < pAmt) continue;
        attBatch.update(doc(db, 'attendance', rec.id), {
          finePaid: true,
          paid: true,
          fineStatus: 'paid',
          paidReceiptNumber: clamp(postedEntityId, SCHEMA_LIMITS.RECEIPT_MAX),
          paidReferenceCode: cleanCode,
          paidAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        attCount += 1;
        budget -= pAmt;
      }
      if (attCount > 0) {
        await attBatch.commit();
      }
    } catch (e) {
      console.warn('Could not auto-clear unsettled attendance penalties FIFO', e);
    }
  }

  if (targetUid !== 'GROUP') {
    await createInAppNotification({
      targetUid,
      targetRole: 'member',
      senderUid: params.actor.uid,
      senderName: safeActorName,
      category: 'system',
      title: 'M-Pesa Payment Credited to Your Account',
      message: `Your M-Pesa payment of ${formatKes(sub.amountKes)} (Ref: ${cleanCode}) has been verified as ${params.allocationAccount.replace(/_/g, ' ')} and posted (${postedEntityId}).`,
      relatedEntityType: postedEntityType,
      relatedEntityId: postedEntityId,
      deliveryLog: {
        memberName: targetName,
        recipientPhone: sub.senderPhone || '',
        receiptNumber: postedEntityId,
        mpesaCode: cleanCode,
        amountKes: sub.amountKes,
        paymentCategory: params.allocationAccount,
        providerName:
          sub.sourceApp === 'allies_treasurer'
            ? 'Allies Treasurer + AllyMember Push'
            : 'AllyMember Push & Portal Inbox',
        sourceApp: sub.sourceApp === 'allies_treasurer' ? 'allies_treasurer' : 'website',
      },
    });
  }

  await notifyTreasurersMshwariTransferNeeded({
    amountKes: sub.amountKes,
    mpesaCode: cleanCode,
    memberName: targetName,
    sourceLabel: `Verified ${params.allocationAccount.replace(/_/g, ' ')}`,
    relatedEntityType: postedEntityType,
    relatedEntityId: postedEntityId,
    actor: params.actor,
    directory: params.directory,
  });

  return { postedEntityType, postedEntityId };
}

/**
 * Posts an AllyMember Simulated USSD (`payment_requests/{requestId}`) payment
 * ONLY after Treasurer SMS verification confirms a real M-Pesa transaction code.
 */
export async function verifyAndPostStandardPaymentRequest(params: {
  request: StandardPaymentRequestRecord;
  mpesaCode: string;
  paymentDate?: string;
  notes?: string;
  groupConfig: GroupConfig;
  existingContributions: ContributionRecord[];
  existingTransactions: LedgerTransaction[];
  existingPaymentRequests?: PaymentRequestRecord[];
  loan?: LoanRecord | null;
  existingRepayments?: RepaymentRecord[];
  directory?: DirectoryMember[];
  actor: UserAccount;
}): Promise<{ postedEntityType: 'contribution' | 'repayment' | 'transaction'; postedEntityId: string; mpesaCode: string }> {
  const stdReq = params.request;
  const reqId = stdReq.requestId || stdReq.id;
  if (!reqId) {
    throw new Error('Standard payment request ID is missing.');
  }

  const cleanCode = clamp(
    params.mpesaCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, ''),
    SCHEMA_LIMITS.MPESA_CODE_MAX
  );
  if (cleanCode.length < 4) {
    throw new Error('Enter a valid M-Pesa confirmation code (at least 4 characters) before verifying.');
  }

  const stdRef = doc(db, 'payment_requests', reqId);
  const liveSnap = await getDoc(stdRef);
  if (!liveSnap.exists()) {
    throw new Error('Payment request record no longer exists.');
  }
  const liveStd = liveSnap.data() as StandardPaymentRequestRecord;
  if (liveStd.status === 'confirmed') {
    throw new Error(
      `This payment request is already confirmed (${liveStd.postedEntityId || liveStd.mpesaCode}). Duplicate posting blocked.`
    );
  }
  if (liveStd.status === 'cancelled') {
    throw new Error('Cancelled payment requests cannot be confirmed.');
  }

  const roundedAmount = Math.round(Number(liveStd.amount) || Number(stdReq.amount) || 0);
  if (roundedAmount <= 0) {
    throw new Error('Payment request amount must be greater than KES 0.');
  }

  const existingSameMemberPost = findMatchingExistingLedgerPost({
    mpesaCode: cleanCode,
    memberUid: liveStd.memberId,
    amountKes: roundedAmount,
    existingContributions: params.existingContributions,
    existingTransactions: params.existingTransactions,
  });

  if (
    !existingSameMemberPost &&
    isDuplicateMpesaReferenceCode({
      mpesaCode: cleanCode,
      existingContributions: params.existingContributions,
      existingTransactions: params.existingTransactions,
      existingPaymentRequests: params.existingPaymentRequests,
    })
  ) {
    throw new Error(`M-Pesa reference "${cleanCode}" is already recorded in the ledger. Duplicate posting blocked.`);
  }

  const payDate = clamp(params.paymentDate || getTodayNairobiIso(), SCHEMA_LIMITS.DATE_MAX);
  const extraNote = clamp(
    params.notes || liveStd.notes || `Verified ${liveStd.source === 'allymember_ussd' ? 'AllyMember USSD' : 'Website'} ${liveStd.category} (${cleanCode})`,
    SCHEMA_LIMITS.NOTE_MAX
  );

  let postedEntityType: 'contribution' | 'repayment' | 'transaction' = 'contribution';
  let postedEntityId = '';

  if (existingSameMemberPost) {
    postedEntityType = existingSameMemberPost.postedEntityType;
    postedEntityId = existingSameMemberPost.postedEntityId;
  } else if (liveStd.category === 'Weekly Contribution') {
    postedEntityId = await postContributionWithLedger({
      memberUid: liveStd.memberId,
      memberName: liveStd.memberName,
      weekDate: payDate,
      totalAmountKes: roundedAmount,
      storageAccountLabel: 'M-Shwari (Temporary Storage)',
      referenceCode: cleanCode,
      notes: extraNote,
      config: params.groupConfig,
      actor: params.actor,
      directory: params.directory,
    });
    postedEntityType = 'contribution';
  } else if (
    liveStd.category === 'Inattendance Penalty Fee' ||
    liveStd.category === 'Late Penalty Fee'
  ) {
    const penaltyType =
      liveStd.category === 'Late Penalty Fee' ? 'penalty_late' : 'penalty_absence';
    postedEntityId = await postStandaloneTransaction({
      memberUid: liveStd.memberId,
      memberName: liveStd.memberName,
      transactionDate: payDate,
      type: penaltyType,
      direction: 'credit',
      fundCategory: 'penalty_income',
      amountKes: roundedAmount,
      referenceNumber: cleanCode,
      description:
        liveStd.category === 'Late Penalty Fee'
          ? `Verified Late Penalty Fee payment (${cleanCode})`
          : `Verified Inattendance Penalty Fee payment (${cleanCode})`,
      issueReceipt: true,
      actor: params.actor,
      directory: params.directory,
    });
    postedEntityType = 'transaction';
  } else {
    if (!params.loan?.id) {
      throw new Error(`Select an active disbursed/overdue loan for ${liveStd.memberName} before posting loan repayment.`);
    }
    const existingRepays = params.existingRepayments || [];
    const pos = computeLoanLivePosition({
      loan: params.loan,
      repayments: existingRepays,
      asOfDate: payDate,
    });
    const interestPortionKes = Math.min(roundedAmount, Math.max(0, Math.round(pos.remainingInterestKes)));
    const principalPortionKes = Math.max(0, roundedAmount - interestPortionKes);
    const res = await recordLoanRepayment({
      loan: params.loan,
      existingRepayments: existingRepays,
      existingTransactions: params.existingTransactions,
      principalPortionKes,
      interestPortionKes,
      repaymentDate: payDate,
      referenceCode: cleanCode,
      notes: extraNote,
      actor: params.actor,
      directory: params.directory,
    });
    postedEntityType = 'repayment';
    postedEntityId = res.receiptNumber;
  }

  const safeActorName = ensureSafeActorName(params.actor.displayName);
  const auditRef = makeAuditRef();
  try {
    const batch = writeBatch(db);
    batch.update(stdRef, {
      status: 'confirmed',
      mpesaCode: cleanCode,
      verifiedByUid: params.actor.uid,
      verifiedByName: safeActorName,
      verifiedAt: serverTimestamp(),
      postedEntityType,
      postedEntityId: clamp(postedEntityId, 128),
      updatedAt: serverTimestamp(),
    });
    batch.set(auditRef, {
      action: 'STANDARD_PAYMENT_REQUEST_VERIFIED',
      entityType: 'paymentRequest',
      entityId: reqId,
      summary: clamp(
        `Verified & posted ${liveStd.category} (${formatKes(roundedAmount)}) from ${liveStd.source} for ${liveStd.memberName} (Ref: ${cleanCode}, Posted: ${postedEntityType} ${postedEntityId}).`,
        SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
      ),
      actorUid: params.actor.uid,
      actorName: safeActorName,
      actorRole: params.actor.role,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `payment_requests/${reqId}`);
  }

  // Also close linked legacy paymentRequests/{reqId} if one exists
  try {
    const legRef = doc(db, 'paymentRequests', reqId);
    const legSnap = await getDoc(legRef);
    if (legSnap.exists()) {
      const legData = legSnap.data() as PaymentRequestRecord;
      if (legData.status !== 'verified') {
        await updateDoc(legRef, {
          status: 'verified',
          reconciliationStatus: 'verified_posted',
          mpesaCode: cleanCode,
          verifiedByUid: params.actor.uid,
          verifiedByName: safeActorName,
          verifiedAt: serverTimestamp(),
          postedEntityType,
          postedEntityId: clamp(postedEntityId, 128),
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch {
    // Non-fatal if USSD request had no legacy doc
  }

  // Clear matching unsettled attendance penalty if penalty fee verified
  if (
    liveStd.category === 'Late Penalty Fee' ||
    liveStd.category === 'Inattendance Penalty Fee'
  ) {
    try {
      const attSnap = await getDocs(
        query(collection(db, 'attendance'), where('memberUid', '==', liveStd.memberId))
      );
      const unsettled = attSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as AttendanceCheckInRecord) }))
        .filter(
          (a) =>
            a.chairDecision === 'penalty_accepted' &&
            (Number(a.penaltyKes) || 0) > 0 &&
            a.finePaid !== true &&
            a.paid !== true &&
            a.fineStatus !== 'paid'
        )
        .sort((a, b) => (a.weekDate || '').localeCompare(b.weekDate || ''));
      const preferredStatus =
        liveStd.category === 'Late Penalty Fee' ? 'late' : 'absent_cutoff';
      const exactIdx = unsettled.findIndex(
        (a) =>
          a.status === preferredStatus &&
          Math.round(Number(a.penaltyKes)) === roundedAmount
      );
      const fallbackIdx =
        exactIdx >= 0
          ? exactIdx
          : unsettled.findIndex((a) => Math.round(Number(a.penaltyKes)) === roundedAmount);
      if (fallbackIdx >= 0) {
        await updateDoc(doc(db, 'attendance', unsettled[fallbackIdx].id), {
          finePaid: true,
          paid: true,
          fineStatus: 'paid',
          paidReceiptNumber: clamp(postedEntityId, SCHEMA_LIMITS.RECEIPT_MAX),
          paidReferenceCode: cleanCode,
          paidAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // Non-fatal attendance fine clearing
    }
  }

  await createInAppNotification({
    targetUid: liveStd.memberId,
    targetRole: 'member',
    senderUid: params.actor.uid,
    senderName: safeActorName,
    category: 'system',
    title: 'M-Pesa Payment Verified & Posted',
    message: `Your ${liveStd.category} payment of ${formatKes(roundedAmount)} (M-Pesa ${cleanCode}) has been verified and posted (${postedEntityId}).`,
    relatedEntityType: postedEntityType,
    relatedEntityId: postedEntityId,
    deliveryLog: {
      memberName: liveStd.memberName,
      receiptNumber: postedEntityId,
      mpesaCode: cleanCode,
      amountKes: roundedAmount,
      paymentCategory: liveStd.category,
      providerName:
        liveStd.source === 'allymember_ussd'
          ? 'AllyMember USSD + Portal Inbox'
          : 'AllyMember Push & Portal Inbox',
      sourceApp: liveStd.source === 'allymember_ussd' ? 'ally_member' : 'website',
    },
  });

  await notifyTreasurersMshwariTransferNeeded({
    amountKes: roundedAmount,
    mpesaCode: cleanCode,
    memberName: liveStd.memberName,
    sourceLabel: `Verified ${liveStd.category}`,
    relatedEntityType: postedEntityType,
    relatedEntityId: postedEntityId,
    actor: params.actor,
    directory: params.directory,
  });

  return { postedEntityType, postedEntityId, mpesaCode: cleanCode };
}

export async function sendComplianceAlertNotification(params: {
  memberUid: string;
  memberName: string;
  periodLabel: string;
  missingWeeklyKes: number;
  unpaidPenaltyKes: number;
  actor: UserAccount;
  dedupeSuffix?: string;
}): Promise<void> {
  if (!params.memberUid) return;
  const parts: string[] = [];
  if (params.missingWeeklyKes > 0) {
    parts.push(`weekly contribution balance of ${formatKes(params.missingWeeklyKes)}`);
  }
  if (params.unpaidPenaltyKes > 0) {
    parts.push(`confirmed attendance penalty fee of ${formatKes(params.unpaidPenaltyKes)}`);
  }
  if (parts.length === 0) return;

  const dedupeKey = params.dedupeSuffix
    ? `compliance_${params.memberUid}_${params.dedupeSuffix}`
    : undefined;

  await createInAppNotification({
    targetUid: params.memberUid,
    targetRole: 'member',
    senderUid: params.actor.uid,
    senderName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
    category: 'compliance_alert',
    title: `SAVA Payment Reminder (${params.periodLabel})`,
    message: `Hello ${params.memberName}, please clear your pending ${parts.join(' and ')} for ${params.periodLabel} using the Pay buttons on your dashboard.`,
    relatedEntityType: 'contribution',
    relatedEntityId: params.periodLabel.slice(0, 64),
    dedupeKey,
    deliveryLog: {
      memberName: params.memberName,
      amountKes: params.missingWeeklyKes + params.unpaidPenaltyKes,
      paymentCategory: 'compliance_alert',
      providerName: 'AllyMember Push & Portal Inbox',
      sourceApp: 'website',
    },
  });
}

export async function pairTreasurerSubmissionToRequest(params: {
  submission: TreasurerSubmissionRecord;
  request: PaymentRequestRecord;
}): Promise<void> {
  if (!params.submission.id || !params.request.id) return;
  try {
    await updateDoc(doc(db, 'treasurerSubmissions', params.submission.id), {
      matchedRequestId: params.request.id,
      matchedMemberUid: params.request.memberUid,
      matchedMemberName: clamp(params.request.memberName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      matchingResult: 'exact_match',
      matchingConfidence: 95,
      matchingExplanation: clamp(
        `Manually paired by Treasurer to ${params.request.memberName} (${params.request.category}, ${formatKes(params.request.amountKes)})`,
        300
      ),
      candidateRequestIds: [params.request.id],
      processingStatus: 'pending_review',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `treasurerSubmissions/${params.submission.id}`);
  }
}

export async function rejectTreasurerSubmission(params: {
  submission: TreasurerSubmissionRecord;
  reason: string;
  processingStatus?: 'rejected' | 'duplicate_blocked';
  actor: UserAccount;
}): Promise<void> {
  if (!params.submission.id) return;
  const cleanReason = clamp(params.reason, SCHEMA_LIMITS.PAYMENT_REJECTION_MAX);
  if (cleanReason.length < 2) {
    throw new Error('Provide a short reason before rejecting or blocking this submission.');
  }
  const subRef = doc(db, 'treasurerSubmissions', params.submission.id);
  const auditRef = makeAuditRef();
  const safeActorName = clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX);
  const nextStatus = params.processingStatus || 'rejected';
  try {
    const batch = writeBatch(db);
    batch.update(subRef, {
      processingStatus: nextStatus,
      rejectionReason: cleanReason,
      verifiedByUid: params.actor.uid,
      verifiedByName: safeActorName,
      updatedAt: serverTimestamp(),
    });
    batch.set(auditRef, {
      action:
        nextStatus === 'duplicate_blocked'
          ? 'TREASURER_SUBMISSION_DUPLICATE_BLOCKED'
          : 'TREASURER_SUBMISSION_REJECTED',
      entityType: 'treasurerSubmission',
      entityId: params.submission.id,
      summary: clamp(
        `${nextStatus === 'duplicate_blocked' ? 'Blocked duplicate' : 'Rejected'} M-Pesa submission ${params.submission.mpesaCode} (${formatKes(params.submission.amountKes)}): ${cleanReason}`,
        SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
      ),
      actorUid: params.actor.uid,
      actorName: safeActorName,
      actorRole: params.actor.role,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `treasurerSubmissions/${params.submission.id}`);
  }
}

export async function submitMeetingResponse(params: {
  meeting: MeetingRecord;
  member: UserAccount;
  responseStatus: MeetingRsvpStatus;
  apologyReason?: string;
  source?: PaymentRequestSource;
}): Promise<string> {
  if (!params.meeting.id) {
    throw new Error('Meeting ID is missing.');
  }
  const cleanReason = clamp(params.apologyReason || '', SCHEMA_LIMITS.APOLOGY_REASON_MAX);
  if (params.responseStatus === 'apology' && cleanReason.length < 3) {
    throw new Error('Please enter a short apology reason for the Secretary.');
  }
  const responseId = `${params.meeting.id}_${params.member.uid}`;
  const respRef = doc(db, 'meetingResponses', responseId);
  const safeMeetingNumber = clamp(params.meeting.meetingNumber || 'MTG', 24) || 'MTG';
  const safeMeetingDate = clamp(params.meeting.date || getTodayNairobiIso(), SCHEMA_LIMITS.DATE_MAX);
  const rawName = clamp(params.member.displayName || 'Member', SCHEMA_LIMITS.DISPLAY_NAME_MAX);
  const safeMemberName = rawName.length >= 2 ? rawName : 'Member';
  const safeMemberCode = clamp(params.member.memberCode || 'MEMBER', SCHEMA_LIMITS.MEMBER_CODE_MAX) || 'MEMBER';

  try {
    const snap = await getDoc(respRef);
    if (snap.exists()) {
      await updateDoc(respRef, {
        meetingNumber: safeMeetingNumber,
        meetingDate: safeMeetingDate,
        memberName: safeMemberName,
        memberCode: safeMemberCode,
        responseStatus: params.responseStatus,
        apologyReason: cleanReason,
        source: params.source || 'website',
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(respRef, {
        meetingId: params.meeting.id,
        meetingNumber: safeMeetingNumber,
        meetingDate: safeMeetingDate,
        memberUid: params.member.uid,
        memberName: safeMemberName,
        memberCode: safeMemberCode,
        responseStatus: params.responseStatus,
        apologyReason: cleanReason,
        source: params.source || 'website',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return responseId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `meetingResponses/${responseId}`);
  }
}

export async function updateDirectoryMpesaAliases(params: {
  memberUid: string;
  mpesaName?: string;
  aliases?: string[];
  actor: UserAccount;
}): Promise<void> {
  if (!params.memberUid) throw new Error('Missing member UID.');
  const dirRef = doc(db, 'directory', params.memberUid);
  const cleanMpesaName = clamp((params.mpesaName || '').trim(), 80);
  const cleanAliases = Array.from(
    new Set(
      (params.aliases || [])
        .map((a) => (typeof a === 'string' ? a.trim() : ''))
        .filter((a) => a.length >= 1 && a.length <= 80)
    )
  ).slice(0, 15);

  const auditRef = makeAuditRef();
  try {
    const batch = writeBatch(db);
    batch.update(dirRef, {
      mpesaName: cleanMpesaName,
      aliases: cleanAliases,
      updatedAt: serverTimestamp(),
    });
    batch.set(auditRef, {
      action: 'DIRECTORY_MPESA_ALIASES_UPDATED',
      entityType: 'directory',
      entityId: params.memberUid,
      summary: `Updated M-Pesa aliases for ${params.memberUid}: M-Pesa Name="${cleanMpesaName}", Aliases=[${cleanAliases.join(', ')}]`,
      actorUid: params.actor.uid,
      actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      actorRole: params.actor.role,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `directory/${params.memberUid}`);
  }
}

export async function markAttendancePenaltyCleared(params: {
  attendanceId: string;
  paidReceiptNumber?: string;
  paidReferenceCode?: string;
  actor: UserAccount;
}): Promise<void> {
  const attRef = doc(db, 'attendance', params.attendanceId);
  const auditRef = makeAuditRef();
  const safeReceipt = clamp(params.paidReceiptNumber || '', SCHEMA_LIMITS.RECEIPT_MAX);
  const safeRefCode = clamp(params.paidReferenceCode || '', SCHEMA_LIMITS.MPESA_CODE_MAX);

  try {
    const batch = writeBatch(db);
    batch.update(attRef, {
      finePaid: true,
      paid: true,
      fineStatus: 'paid',
      paidReceiptNumber: safeReceipt,
      paidReferenceCode: safeRefCode,
      paidAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(auditRef, {
      action: 'ATTENDANCE_PENALTY_CLEARED',
      entityType: 'attendance',
      entityId: params.attendanceId,
      summary: `Cleared penalty for attendance ${params.attendanceId} (Receipt: ${safeReceipt || 'None'}, Ref: ${safeRefCode || 'None'}).`,
      actorUid: params.actor.uid,
      actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      actorRole: params.actor.role,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `attendance/${params.attendanceId}`);
  }
}

export async function queueSmsDispatchLog(params: {
  eventKey: string;
  memberUid: string;
  memberName: string;
  memberCode: string;
  category: SmsDispatchCategory;
  message: string;
  source: SmsDispatchSource;
  scheduledForIso: string;
  relatedEntityType?: string;
  relatedEntityId?: string;
  simSlot?: PaymentSimSlot;
  actor: UserAccount;
}): Promise<string> {
  const safeId = params.eventKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  if (!safeId || safeId.length < 3) {
    throw new Error('Invalid SMS event key.');
  }
  const ref = doc(db, 'smsDispatchLogs', safeId);
  try {
    await setDoc(ref, {
      eventKey: safeId,
      memberUid: clamp(params.memberUid, 128),
      memberName: clamp(params.memberName || 'Member', SCHEMA_LIMITS.DISPLAY_NAME_MAX) || 'Member',
      memberCode: clamp(params.memberCode || 'PENDING', SCHEMA_LIMITS.MEMBER_CODE_MAX) || 'PENDING',
      category: params.category,
      message: clamp(params.message, 640),
      source: params.source,
      status: 'queued' as SmsDispatchStatus,
      triggeredByUid: clamp(params.actor.uid, 128),
      triggeredByName: clamp(params.actor.displayName || 'System', SCHEMA_LIMITS.DISPLAY_NAME_MAX) || 'System',
      scheduledForIso: clamp(params.scheduledForIso || getTodayNairobiIso(), 40),
      sentAtIso: '',
      failureReason: '',
      relatedEntityType: clamp(params.relatedEntityType || '', 40),
      relatedEntityId: clamp(params.relatedEntityId || '', 128),
      simSlot: params.simSlot ?? 0,
      recipientPhone: 'PROTECTED',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return safeId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `smsDispatchLogs/${safeId}`);
    return '';
  }
}

export async function queueSavaSmsBatch(params: {
  items: Array<{
    eventKey: string;
    memberUid: string;
    memberName: string;
    memberCode: string;
    category: SmsDispatchCategory;
    message: string;
    scheduledForIso: string;
    relatedEntityType?: string;
    relatedEntityId?: string;
  }>;
  source?: SmsDispatchSource;
  simSlot?: PaymentSimSlot;
  actor: UserAccount;
}): Promise<number> {
  if (params.items.length === 0) return 0;
  const source: SmsDispatchSource = params.source || 'sava_web';
  let queuedCount = 0;

  // Firestore writeBatch limit is 500; chunk safely at 200
  for (let i = 0; i < params.items.length; i += 200) {
    const chunk = params.items.slice(i, i + 200);
    const batch = writeBatch(db);
    let chunkWrites = 0;
    for (const item of chunk) {
      const safeId = item.eventKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
      if (!safeId || safeId.length < 3 || !item.memberUid || item.message.trim().length < 3) {
        continue;
      }
      const ref = doc(db, 'smsDispatchLogs', safeId);
      batch.set(ref, {
        eventKey: safeId,
        memberUid: clamp(item.memberUid, 128),
        memberName: clamp(item.memberName || 'Member', SCHEMA_LIMITS.DISPLAY_NAME_MAX) || 'Member',
        memberCode: clamp(item.memberCode || 'PENDING', SCHEMA_LIMITS.MEMBER_CODE_MAX) || 'PENDING',
        category: item.category,
        message: clamp(item.message, 640),
        source,
        status: 'queued' as SmsDispatchStatus,
        triggeredByUid: clamp(params.actor.uid, 128),
        triggeredByName: clamp(params.actor.displayName || 'SAVA', SCHEMA_LIMITS.DISPLAY_NAME_MAX) || 'SAVA',
        scheduledForIso: clamp(item.scheduledForIso || getTodayNairobiIso(), 40),
        sentAtIso: '',
        failureReason: '',
        relatedEntityType: clamp(item.relatedEntityType || '', 40),
        relatedEntityId: clamp(item.relatedEntityId || '', 128),
        simSlot: params.simSlot ?? 0,
        recipientPhone: 'PROTECTED',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      chunkWrites += 1;
    }
    if (chunkWrites > 0) {
      try {
        await batch.commit();
        queuedCount += chunkWrites;
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'smsDispatchLogs');
      }
    }
  }
  return queuedCount;
}

export async function updateSmsDispatchStatus(params: {
  dispatchId: string;
  status: SmsDispatchStatus;
  failureReason?: string;
}): Promise<void> {
  if (!params.dispatchId) return;
  try {
    await updateDoc(doc(db, 'smsDispatchLogs', params.dispatchId), {
      status: params.status,
      ...(params.status === 'sent' || params.status === 'delivered'
        ? { sentAtIso: new Date().toISOString() }
        : {}),
      ...(params.failureReason !== undefined
        ? { failureReason: clamp(params.failureReason, 300) }
        : {}),
      recipientPhone: 'PROTECTED',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `smsDispatchLogs/${params.dispatchId}`);
  }
}

export async function queuePendingPaymentPatienceSms(params: {
  request: PaymentRequestRecord;
  actor: UserAccount;
}): Promise<string> {
  if (!params.request.id || !params.request.memberUid) return '';
  if (params.request.status !== 'initiated' && params.request.status !== 'awaiting_verification') {
    return '';
  }

  const safeId = `patience_${params.request.id}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  const ref = doc(db, 'smsDispatchLogs', safeId);

  try {
    // Check idempotency so Allies Dispatch only queues one patience SMS per payment request
    const existing = await getDoc(ref);
    if (existing.exists()) {
      return safeId;
    }

    const isMemberSelf = params.actor.uid === params.request.memberUid;
    const isOfficerActor = ['treasurer', 'assistant_treasurer', 'secretary', 'chairperson', 'admin'].includes(
      params.actor.role
    );
    const source: SmsDispatchSource = isOfficerActor && !isMemberSelf ? 'treasurer_web' : 'member_web';

    const refPart = params.request.mpesaCode
      ? ` (Ref ${params.request.mpesaCode})`
      : '';
    const msg = `Success Allies: Hello ${params.request.memberName}, your ${formatKes(
      params.request.amountKes
    )} payment${refPart} has been received and queued. Please be patient while our Treasurer finishes verification so your dashboard & digital receipt update automatically.`;

    await setDoc(ref, {
      eventKey: safeId,
      memberUid: clamp(params.request.memberUid, 128),
      memberName: ensureSafeMemberName(params.request.memberName),
      memberCode: clamp(params.request.memberCode || 'MEMBER', SCHEMA_LIMITS.MEMBER_CODE_MAX) || 'MEMBER',
      category: 'payment_pending_patience' as SmsDispatchCategory,
      message: clamp(msg, 640),
      source,
      status: 'queued' as SmsDispatchStatus,
      triggeredByUid: clamp(params.actor.uid, 128),
      triggeredByName: ensureSafeActorName(params.actor.displayName),
      scheduledForIso: getTodayNairobiIso(),
      sentAtIso: '',
      failureReason: '',
      relatedEntityType: 'payment_request',
      relatedEntityId: clamp(params.request.id, 128),
      simSlot: params.request.selectedSimSlot ?? 0,
      recipientPhone: 'PROTECTED',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return safeId;
  } catch {
    // Best-effort auto patience queueing: never fail payment flow
    return '';
  }
}

export async function queueLoanQualificationSms(params: {
  member: UserAccount;
  eligibleNow: boolean;
  creditScoreOutOf100: number;
  creditScoreCategory: string;
  currentAvailableLimitKes: number;
  futureEstimatedLimitKes: number;
  activationDateIso: string;
  reason: string;
  eventTag?: string;
}): Promise<string> {
  if (!params.member.uid) return '';
  const todayEat = getTodayNairobiIso();
  const safeTag = (params.eventTag || `${todayEat}_${Math.floor(Date.now() / 60000)}`)
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 40);
  const safeId = `loan_qual_${params.member.uid}_${safeTag}`.slice(0, 128);
  const ref = doc(db, 'smsDispatchLogs', safeId);

  const msg = buildLoanQualificationSmsText({
    memberName: params.member.displayName,
    memberCode: params.member.memberCode || 'MEMBER',
    eligibleNow: params.eligibleNow,
    creditScoreOutOf100: params.creditScoreOutOf100,
    creditScoreCategory: params.creditScoreCategory,
    currentAvailableLimitKes: params.currentAvailableLimitKes,
    futureEstimatedLimitKes: params.futureEstimatedLimitKes,
    activationDateIso: params.activationDateIso,
    reason: params.reason,
  });

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      return safeId;
    }

    await setDoc(ref, {
      eventKey: safeId,
      memberUid: clamp(params.member.uid, 128),
      memberName: ensureSafeMemberName(params.member.displayName),
      memberCode: clamp(params.member.memberCode || 'MEMBER', SCHEMA_LIMITS.MEMBER_CODE_MAX) || 'MEMBER',
      category: 'loan_qualification_status' as SmsDispatchCategory,
      message: clamp(msg, 640),
      source: 'member_web' as SmsDispatchSource,
      status: 'queued' as SmsDispatchStatus,
      triggeredByUid: clamp(params.member.uid, 128),
      triggeredByName: ensureSafeActorName(params.member.displayName),
      scheduledForIso: todayEat,
      sentAtIso: '',
      failureReason: '',
      relatedEntityType: 'loan_assessment',
      relatedEntityId: clamp(params.member.uid, 128),
      simSlot: 0,
      recipientPhone: 'PROTECTED',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return safeId;
  } catch {
    return '';
  }
}

export async function getOwnPrivateLoanAssessment(
  uid: string
): Promise<LoanAssessmentRecord | null> {
  if (!uid) return null;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'private', 'loanAssessment'));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<LoanAssessmentRecord, 'id'>) };
  } catch {
    return null;
  }
}

/**
 * Real-time owner-only listener on /users/{uid}/private/loanAssessment so 6-month
 * SMS financial summaries pushed by AllyMember update the website SAVA loan system instantly.
 */
export function subscribeOwnPrivateLoanAssessment(
  uid: string,
  onData: (record: LoanAssessmentRecord | null) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  if (!uid) return () => {};
  return onSnapshot(
    doc(db, 'users', uid, 'private', 'loanAssessment'),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData({ id: snap.id, ...(snap.data() as Omit<LoanAssessmentRecord, 'id'>) });
    },
    (err) => onError?.(err)
  );
}

export async function saveOwnPrivateLoanAssessment(params: {
  uid: string;
  existing?: LoanAssessmentRecord | null;
  consentGranted: boolean;
  consentMethod?: 'website' | 'ally_member' | 'revoked';
  cashflowStabilityScore: number;
  declaredIncomeBand?: string;
  monthlyObligationsKes?: number;
  externalDebtEstimatedKes?: number;
  averageNetMonthlyDisposableKes?: number;
  notes?: string;
  smsMonthsWithData?: number;
  smsTransactionCount6m?: number;
  processedTxHashes?: string[];
  mpesaMonthlyInflowKes?: number;
  fulizaUsageCount6m?: number;
  fulizaRepaidOnTimeRatio?: number;
  hustlerFundRepaymentScore?: number;
  bankCashflowConsistencyScore?: number;
  savaCombinedLoanRating?: number;
  creditScoreOutOf100?: number;
  creditScoreCategory?: CreditScoreCategory;
  recommendedLoanLimitKes?: number;
  preferredExplanationLanguage?: SavaCoachingLanguage;
  savaReasoningSummary?: string;
  sourceApp?: 'ally_member' | 'website';
}): Promise<void> {
  if (!params.uid) throw new Error('User ID is required.');
  const ref = doc(db, 'users', params.uid, 'private', 'loanAssessment');
  const existing = params.existing ?? (await getOwnPrivateLoanAssessment(params.uid));

  const sanitized = sanitizeAndMergeStructuredSmsMetrics({
    existing,
    uid: params.uid,
    incoming: {
      consentGranted: params.consentGranted,
      cashflowStabilityScore: params.cashflowStabilityScore,
      declaredIncomeBand: params.declaredIncomeBand,
      monthlyObligationsKes: params.monthlyObligationsKes,
      externalDebtEstimatedKes: params.externalDebtEstimatedKes,
      averageNetMonthlyDisposableKes: params.averageNetMonthlyDisposableKes,
      notes: params.notes,
      smsMonthsWithData: params.smsMonthsWithData,
      smsTransactionCount6m: params.smsTransactionCount6m,
      processedTxHashes: params.processedTxHashes,
      mpesaMonthlyInflowKes: params.mpesaMonthlyInflowKes,
      fulizaUsageCount6m: params.fulizaUsageCount6m,
      fulizaRepaidOnTimeRatio: params.fulizaRepaidOnTimeRatio,
      hustlerFundRepaymentScore: params.hustlerFundRepaymentScore,
      bankCashflowConsistencyScore: params.bankCashflowConsistencyScore,
      sourceApp: params.sourceApp,
    },
  });
  if (!sanitized.ok) {
    throw new Error(sanitized.error);
  }

  const basePayload = sanitized.payload;
  const payload = {
    ...basePayload,
    consentMethod:
      params.consentMethod ||
      (params.consentGranted ? (params.sourceApp === 'ally_member' ? 'ally_member' : 'website') : 'revoked'),
    ...(params.savaCombinedLoanRating !== undefined
      ? { savaCombinedLoanRating: Math.max(0, Math.min(100, Math.round(params.savaCombinedLoanRating))) }
      : {}),
    ...(params.creditScoreOutOf100 !== undefined
      ? { creditScoreOutOf100: Math.max(0, Math.min(100, Math.round(params.creditScoreOutOf100))) }
      : {}),
    ...(params.creditScoreCategory !== undefined
      ? { creditScoreCategory: params.creditScoreCategory }
      : {}),
    ...(params.recommendedLoanLimitKes !== undefined
      ? { recommendedLoanLimitKes: Math.max(0, Math.round(params.recommendedLoanLimitKes)) }
      : {}),
    ...(params.preferredExplanationLanguage !== undefined
      ? { preferredExplanationLanguage: params.preferredExplanationLanguage }
      : {}),
    anniversaryUnlockDate: GROUP_ONE_YEAR_ANNIVERSARY_ISO,
    ...(params.savaReasoningSummary !== undefined
      ? { savaReasoningSummary: clamp(params.savaReasoningSummary, 1500) }
      : {}),
    smsCollectionStartDate: existing?.smsCollectionStartDate || SMS_COLLECTION_START_ISO,
    updatedAt: serverTimestamp(),
  };

  try {
    if (existing) {
      await setDoc(ref, { ...payload, createdAt: existing.createdAt || serverTimestamp() });
    } else {
      await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${params.uid}/private/loanAssessment`);
  }
}

export async function seedApproved2027FortnightlyMeetings(params: {
  existingMeetings: MeetingRecord[];
  directory: DirectoryMember[];
  meetLink?: string;
  actor: UserAccount;
}): Promise<{ createdCount: number; updatedCount: number; skippedCount: number }> {
  const cleanMeetLink = parseAndNormalizeGoogleMeetInput(params.meetLink);
  const existingByDate = new Map(params.existingMeetings.map((m) => [m.date, m]));
  const chairName =
    params.directory.find((d) => d.status === 'approved' && d.role === 'chairperson')
      ?.displayName || 'Chairperson';
  const secName =
    params.directory.find((d) => d.status === 'approved' && d.role === 'secretary')?.displayName ||
    ensureSafeActorName(params.actor.displayName);

  const batch = writeBatch(db);
  let createdCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;

  for (const slot of APPROVED_2027_MEETINGS) {
    const existing = existingByDate.get(slot.date);
    if (existing) {
      const normalizedAgenda = clamp(slot.defaultAgenda, SCHEMA_LIMITS.AGENDA_MAX);
      const needsSync =
        Boolean(existing.id) &&
        existing.status === 'scheduled' &&
        (existing.agenda !== normalizedAgenda ||
          existing.time !== '9:10 PM EAT' ||
          existing.meetingNumber !== clamp(slot.meetingNumber, 24) ||
          existing.title !== clamp(slot.title, SCHEMA_LIMITS.TITLE_MAX));
      if (needsSync && existing.id) {
        batch.update(doc(db, 'meetings', existing.id), {
          meetingNumber: clamp(slot.meetingNumber, 24),
          title: clamp(slot.title, SCHEMA_LIMITS.TITLE_MAX),
          time: '9:10 PM EAT',
          agenda: normalizedAgenda,
          ...(cleanMeetLink && !parseAndNormalizeGoogleMeetInput(existing.meetLink)
            ? { meetLink: clamp(cleanMeetLink, 200) }
            : {}),
          updatedAt: serverTimestamp(),
        });
        updatedCount += 1;
      } else {
        skippedCount += 1;
      }
      continue;
    }
    const ref = doc(db, 'meetings', `monday_${slot.date.slice(0, 4)}_${slot.date}`);
    batch.set(ref, {
      meetingNumber: clamp(slot.meetingNumber, 24),
      title: clamp(slot.title, SCHEMA_LIMITS.TITLE_MAX),
      date: slot.date,
      time: '9:10 PM EAT',
      venue: cleanMeetLink
        ? 'Success Allies Connect / Google Meet'
        : 'Success Allies Connect (Online)',
      status: 'scheduled' as const,
      chairpersonName: clamp(chairName, 80),
      secretaryName: clamp(secName, 80),
      openingPrayerBy: '',
      closingPrayerBy: '',
      agenda: clamp(slot.defaultAgenda, SCHEMA_LIMITS.AGENDA_MAX),
      attendeesCount: 0,
      apologiesNote: '',
      meetLink: clamp(cleanMeetLink, 200),
      createdByUid: params.actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    createdCount += 1;
  }

  if (createdCount > 0 || updatedCount > 0) {
    batch.set(makeAuditRef(), {
      action: 'MEETINGS_2027_CALENDAR_SYNCED',
      entityType: 'meeting',
      entityId: 'calendar_2027_2028',
      summary: clamp(
        `Synced 2027–2028 fortnightly calendar (33 sittings): created ${createdCount}, updated ${updatedCount} agenda(s), preserved ${skippedCount}.`,
        SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
      ),
      actorUid: params.actor.uid,
      actorName: ensureSafeActorName(params.actor.displayName),
      actorRole: params.actor.role,
      createdAt: serverTimestamp(),
    });
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'meetings');
    }
  }

  return { createdCount, updatedCount, skippedCount };
}

/**
 * Automates the 8:10 AM EAT and 9:00 PM EAT scheduled fortnightly Monday meeting dispatch:
 * 1) Ensures the unique meeting link (Connect Room or Google Meet) and day's 2027 agenda exist,
 * 2) Publishes the dashboard notice to all approved members (`announcements`),
 * 3) Sends per-member push/in-app notifications for AllyMember app sync,
 * 4) Automatically queues Allies Dispatch SMS to all approved members cleanly without duplicating already-logged keys.
 */
export async function ensureAndBroadcastFortnightlyMeetingNotice(params: {
  wave: '08:10_EAT' | '20:30_EAT' | '21:00_EAT';
  mondayIso: string;
  approvedMembers: DirectoryMember[];
  meetings: MeetingRecord[];
  connectMeetings?: ConnectMeetingRecord[];
  existingDispatchLogs?: SmsDispatchLogRecord[];
  groupConfig: GroupConfig;
  actor: UserAccount;
  portalUrl?: string;
  ensureConnectMeeting?: (input: {
    title: string;
    description: string;
    agenda: string;
    scheduledDate: string;
    startTime: string;
  }) => Promise<{ meeting: ConnectMeetingRecord; joinUrl: string } | null>;
}): Promise<{
  skippedOffWeek: boolean;
  link: string;
  agenda: string;
  noticePublished: boolean;
  notificationCount: number;
  smsQueuedCount: number;
}> {
  if (!isScheduledMeetingMonday(params.mondayIso, params.meetings)) {
    return {
      skippedOffWeek: true,
      link: '',
      agenda: '',
      noticePublished: false,
      notificationCount: 0,
      smsQueuedCount: 0,
    };
  }

  const portal = (params.portalUrl || 'https://success-allies-2026-za.web.app').replace(/\/+$/, '');
  const approvedSlot = getApproved2027MeetingByDate(params.mondayIso);
  const activeGovMeeting =
    params.meetings.find((m) => m.date === params.mondayIso && m.status === 'scheduled') ||
    params.meetings.find((m) => m.date === params.mondayIso) ||
    null;

  const meetingTitle = clamp(
    activeGovMeeting?.title || approvedSlot?.title || 'Success Allies Fortnightly Meeting',
    140
  );
  const resolvedAgenda = clamp(
    activeGovMeeting?.agenda ||
      approvedSlot?.defaultAgenda ||
      '1. Roll Call & Quorum (9:10 PM EAT)\n2. Weekly Savings & Financial Position\n3. Scheduled Group Business\n4. AOB & Closing',
    SCHEMA_LIMITS.AGENDA_MAX
  );

  // Resolve or auto-generate unique live Connect meeting link (reused identically across 8:10 AM, 8:30 PM & 9:00 PM EAT)
  let connectMeeting = (params.connectMeetings || []).find(
    (cm) =>
      cm.scheduledDate === params.mondayIso &&
      cm.status !== 'ended' &&
      cm.status !== 'cancelled'
  );
  let connectJoinUrl = connectMeeting?.joinUrl || '';

  const canAutoCreateConnect =
    ['chairperson', 'secretary', 'admin'].includes(params.actor.role) &&
    Boolean(params.ensureConnectMeeting);

  if (!connectJoinUrl && canAutoCreateConnect && params.ensureConnectMeeting) {
    try {
      const created = await params.ensureConnectMeeting({
        title: meetingTitle,
        description: `[AUTO_SCHEDULED_MONDAY] Automated ${params.wave.replace('_', ' ')} fortnightly schedule (${params.mondayIso}; link activates at 9:00 PM EAT for 9:10 PM EAT start).`,
        agenda: resolvedAgenda,
        scheduledDate: params.mondayIso,
        startTime: '21:10',
      });
      if (created?.joinUrl) {
        connectMeeting = created.meeting;
        connectJoinUrl = created.joinUrl;
      }
    } catch {
      // Non-fatal: fall back cleanly to Google Meet / portal Connect link
    }
  }

  const standingMeetLink =
    parseAndNormalizeGoogleMeetInput(activeGovMeeting?.meetLink) ||
    parseAndNormalizeGoogleMeetInput(params.groupConfig.mondayMeetLink);
  const primaryLink = clamp(
    connectJoinUrl || standingMeetLink || `${portal}/?connect=1`,
    220
  );

  const targets = filterCountedApprovedMembers(params.approvedMembers).filter((m) => Boolean(m.uid));
  const waveSlug =
    params.wave === '08:10_EAT' ? '0810' : params.wave === '20:30_EAT' ? '2030' : '2100';
  const dateSlug = params.mondayIso.replace(/[^a-zA-Z0-9_-]/g, '_');
  const isOfficerActor = [
    'chairperson',
    'secretary',
    'treasurer',
    'assistant_treasurer',
    'admin',
  ].includes(params.actor.role);

  const waveHeader =
    params.wave === '08:10_EAT'
      ? `8:10 AM EAT Meeting Notice, Agenda & Link — Tonight 9:10 PM EAT (${params.mondayIso})`
      : params.wave === '20:30_EAT'
        ? `8:30 PM EAT Agenda & Link Reminder — Link Activates 9:00 PM EAT (${params.mondayIso})`
        : `9:00 PM EAT Final Agenda & Active Link — Meeting Starts 9:10 PM EAT (${params.mondayIso})`;

  const activationLine =
    params.wave === '21:00_EAT'
      ? 'Meeting Link Status: ACTIVE NOW (early entry open; official start 9:10 PM EAT)'
      : 'Meeting Link Status: Locked until 9:00 PM EAT (early entry from 9:00 PM EAT; official start 9:10 PM EAT)';

  let noticePublished = false;
  if (isOfficerActor) {
    const noticeId = `monday_notice_${waveSlug}_${dateSlug}`;
    const cronNoticeId = `auto_meet_${params.mondayIso}_${waveSlug}`;
    const noticeRef = doc(db, 'announcements', noticeId);
    const cronNoticeRef = doc(db, 'announcements', cronNoticeId);
    try {
      const [existing, existingCronNotice] = await Promise.all([
        getDoc(noticeRef),
        getDoc(cronNoticeRef),
      ]);
      if (!existing.exists() && !existingCronNotice.exists()) {
        const nowMs = Date.now();
        const publishedAtIso = getNairobiIsoTimestamp(nowMs);
        const publishedAtEatLabel = formatNairobiDateTimeLabel(nowMs);
        const recipientUids = computeNoticeRecipientUids(
          'all_approved',
          targets,
          params.actor.uid
        );
        const fallbackLine =
          standingMeetLink && standingMeetLink !== primaryLink
            ? `\nGoogle Meet Backup: ${standingMeetLink}`
            : '';
        const noticeBody = clamp(
          `Official Success Allies Fortnightly Meeting Notice (${params.mondayIso}).\n` +
            `Meeting Start Time: 9:10 PM EAT\n` +
            `${activationLine}\n` +
            `Topic: ${meetingTitle}\n` +
            `Unique Meeting Link: ${primaryLink}${fallbackLine}\n\n` +
            `Scheduled Agenda (Prepare Ahead):\n${resolvedAgenda}\n\n` +
            `Note: Weekly KSh 200 contributions remain weekly every Monday.\n` +
            `[ALLYMEMBER_MEETING_NOTICE | WAVE=${params.wave} | OPENS=21:00_EAT | START=21:10_EAT | LINK=${primaryLink} | CADENCE=FORTNIGHTLY_14D]`,
          SCHEMA_LIMITS.BODY_MAX
        );
        const batch = writeBatch(db);
        batch.set(noticeRef, {
          title: clamp(waveHeader, SCHEMA_LIMITS.TITLE_MAX),
          body: noticeBody,
          category: 'meeting',
          pinned: true,
          authorUid: params.actor.uid,
          authorName: ensureSafeActorName(params.actor.displayName),
          authorRole: params.actor.role,
          intendedAudience: 'all_approved',
          recipientUids,
          publishedAtIso,
          publishedAtEatLabel,
          status: 'active',
          archivedAtIso: '',
          archivedByUid: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.set(makeAuditRef(), {
          action: 'ANNOUNCEMENT_PUBLISHED',
          entityType: 'announcement',
          entityId: noticeId,
          summary: clamp(
            `Published automated ${params.wave.replace('_', ' ')} meeting agenda & link notice for ${params.mondayIso} (${recipientUids.length} member(s)).`,
            SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
          ),
          actorUid: params.actor.uid,
          actorName: ensureSafeActorName(params.actor.displayName),
          actorRole: params.actor.role,
          createdAt: serverTimestamp(),
        });
        await batch.commit();
        noticePublished = true;
      }
    } catch {
      // Non-fatal
    }
  }

  // 2. Per-member AllyMember notification dispatch
  const agendaCompact = resolvedAgenda.replace(/\s+/g, ' ').slice(0, 220);
  const notifMessage = clamp(
    `${meetingTitle} (${params.mondayIso}) starts at 9:10 PM EAT (${params.wave === '21:00_EAT' ? 'link active now' : 'link activates 9:00 PM EAT'}). Link: ${primaryLink} · Agenda: ${agendaCompact} [ALLYMEMBER_MEETING_NOTICE | WAVE=${params.wave} | OPENS=21:00_EAT | START=21:10_EAT | SOUND_ALERT=21:10_EAT | LINK=${primaryLink} | CADENCE=FORTNIGHTLY_14D]`,
    600
  );

  const notifTargets = isOfficerActor
    ? targets
    : targets.filter((m) => m.uid === params.actor.uid);

  const notifResults = await Promise.allSettled(
    notifTargets.map((m) =>
      createInAppNotification({
        targetUid: m.uid,
        targetRole: m.role,
        senderUid: params.actor.uid,
        senderName: ensureSafeActorName(params.actor.displayName),
        category: 'system',
        title: clamp(waveHeader, 140),
        message: notifMessage,
        relatedEntityType: 'meeting',
        relatedEntityId: clamp(
          connectMeeting?.meetingId || activeGovMeeting?.id || params.mondayIso,
          128
        ),
        dedupeKey: `monday_meet_${waveSlug}_${params.mondayIso}_${m.uid}`,
      })
    )
  );

  // 3. Automatically queue Allies Dispatch SMS to all approved members (officers only, skip already-queued/sent keys)
  let smsQueuedCount = 0;
  if (isOfficerActor && targets.length > 0) {
    const existingKeys = new Set(
      (params.existingDispatchLogs || []).map((l) => l.eventKey)
    );
    const shortAgendaTopic = meetingTitle.slice(0, 80);
    const itemsToQueue = targets
      .map((m) => {
        const firstName = (m.displayName || 'Member').trim().split(/\s+/)[0] || 'Member';
        const eventKey = `sms_${waveSlug}_${dateSlug}_${m.uid}`
          .replace(/[^a-zA-Z0-9_-]/g, '_')
          .slice(0, 128);
        const smsText =
          params.wave === '08:10_EAT'
            ? `Success Allies (${params.mondayIso}): Hi ${firstName}, our fortnightly meeting holds tonight at 9:10 PM EAT (link activates 9:00 PM EAT). Topic: ${shortAgendaTopic}. Agenda & link: ${primaryLink}`
            : params.wave === '20:30_EAT'
              ? `Success Allies 8:30 PM Reminder: Hi ${firstName}, tonight's meeting "${shortAgendaTopic}" starts at 9:10 PM EAT. Link activates at 9:00 PM EAT: ${primaryLink}`
              : `Success Allies 9:00 PM EAT Alert: Hi ${firstName}, meeting link is now ACTIVE for "${shortAgendaTopic}" (starts 9:10 PM EAT). Join now: ${primaryLink}`;
        return {
          eventKey,
          memberUid: m.uid,
          memberName: m.displayName,
          memberCode: m.memberCode || 'MEMBER',
          category: 'meeting_reminder_910pm' as SmsDispatchCategory,
          message: smsText,
          scheduledForIso: params.mondayIso,
          relatedEntityType: 'meeting',
          relatedEntityId: connectMeeting?.meetingId || activeGovMeeting?.id || params.mondayIso,
        };
      })
      .filter((item) => !existingKeys.has(item.eventKey));

    if (itemsToQueue.length > 0) {
      smsQueuedCount = await queueSavaSmsBatch({
        items: itemsToQueue,
        source: 'allies_dispatch',
        actor: params.actor,
      });
    }
  }

  return {
    skippedOffWeek: false,
    link: primaryLink,
    agenda: resolvedAgenda,
    noticePublished,
    notificationCount: notifResults.filter((r) => r.status === 'fulfilled').length,
    smsQueuedCount,
  };
}

export type { AttendanceCheckInRecord, AuditLogRecord };
