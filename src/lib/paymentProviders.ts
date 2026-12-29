import type {
  PaymentCategory,
  PaymentProviderId,
  PaymentRequestRecord,
  PaymentRequestStatus,
  PaymentSimSlot,
  UssdSessionStatus,
} from '../types/portal';
import { resolvePaymentCategoryMetadata } from './integrationMatching';
import { resolveOfficialTreasurerPhone } from './savaDirectory';

export const PAYMENT_PREPARING_MESSAGE = 'Preparing your M-Pesa payment. Please wait.';
export const PAYMENT_PREPARATION_TIMEOUT_MS = 60_000;

export type PaymentPreparationStage =
  | 'not_started'
  | 'request_received'
  | 'preparing_ussd'
  | 'waiting_mpesa_confirmation'
  | 'payment_confirmed'
  | 'cancelled'
  | 'failed'
  | 'timed_out';

export interface PaymentPreparationDisplay {
  stage: PaymentPreparationStage;
  stageLabel: string;
  headline: string;
  detail: string;
  tone: 'info' | 'waiting' | 'success' | 'warning' | 'error';
  isPreparing: boolean;
  isLedgerVerified: boolean;
  showRetry: boolean;
}

export interface PersistedPaymentSession {
  memberUid: string;
  requestId: string;
  startedAtMs: number;
  createdAtIso: string;
  activeSubTab?: string;
  wasBackgrounded?: boolean;
}

const ACTIVE_PAYMENT_SESSION_KEY = 'sa_active_payment_session_v1';

export function saveActivePaymentSession(session: PersistedPaymentSession): void {
  if (typeof window === 'undefined' || !session.memberUid || !session.requestId) return;
  try {
    window.sessionStorage?.setItem(ACTIVE_PAYMENT_SESSION_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function readActivePaymentSession(memberUid: string): PersistedPaymentSession | null {
  if (typeof window === 'undefined' || !memberUid) return null;
  try {
    const raw = window.sessionStorage?.getItem(ACTIVE_PAYMENT_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedPaymentSession> | null;
    if (
      !parsed ||
      parsed.memberUid !== memberUid ||
      typeof parsed.requestId !== 'string' ||
      !parsed.requestId.trim()
    ) {
      return null;
    }
    const ageMs = Date.now() - Number(parsed.startedAtMs || 0);
    if (!Number.isFinite(ageMs) || ageMs > 12 * 60 * 60 * 1000) {
      clearActivePaymentSession();
      return null;
    }
    return {
      memberUid: parsed.memberUid,
      requestId: parsed.requestId,
      startedAtMs: Number(parsed.startedAtMs || Date.now()),
      createdAtIso: typeof parsed.createdAtIso === 'string' ? parsed.createdAtIso : '',
      activeSubTab: typeof parsed.activeSubTab === 'string' ? parsed.activeSubTab : undefined,
      wasBackgrounded: Boolean(parsed.wasBackgrounded),
    };
  } catch {
    return null;
  }
}

export function clearActivePaymentSession(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage?.removeItem(ACTIVE_PAYMENT_SESSION_KEY);
  } catch {
    // Ignore storage errors
  }
}

export interface AuthoritativePaymentInput {
  memberUid: string;
  memberName: string;
  category: PaymentCategory;
  requestedAmountKes: number;
  lockedPolicyAmountKes?: number | null;
  configuredTreasurerPhone?: string | null;
  requestedTreasurerPhone?: string | null;
  treasurerName?: string | null;
}

export interface ValidatedPaymentPayload {
  memberUid: string;
  memberName: string;
  category: PaymentCategory;
  categoryId: ReturnType<typeof resolvePaymentCategoryMetadata>['categoryId'];
  categoryName: string;
  targetAccount: string;
  amountKes: number;
  treasurerPhone: string;
  treasurerName: string;
}

const UNTRUSTED_PAYMENT_QUERY_KEYS = [
  'amountkes',
  'amount',
  'treasurerphone',
  'recipientphone',
  'paybill',
  'till',
  'phone',
  'treasurer',
];

/**
 * Inspects browser URL search params to detect any untrusted query parameter
 * attempting to alter payment amount or recipient. Browser query parameters are
 * never read as an authoritative payment source.
 */
export function detectUntrustedBrowserPaymentQueryOverrides(search?: string): string[] {
  const raw =
    typeof search === 'string'
      ? search
      : typeof window !== 'undefined'
        ? window.location.search
        : '';
  if (!raw) return [];
  const params = new URLSearchParams(raw.startsWith('?') ? raw.slice(1) : raw);
  const flagged: string[] = [];
  params.forEach((_val, key) => {
    if (UNTRUSTED_PAYMENT_QUERY_KEYS.includes(key.trim().toLowerCase())) {
      flagged.push(key);
    }
  });
  return flagged;
}

function normalizePhoneDigitsForCompare(raw: string): string {
  const cleaned = raw.trim().replace(/\D/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('254') && cleaned.length === 12) return cleaned;
  if ((cleaned.startsWith('07') || cleaned.startsWith('01')) && cleaned.length === 10) {
    return `254${cleaned.slice(1)}`;
  }
  if ((cleaned.startsWith('7') || cleaned.startsWith('1')) && cleaned.length === 9) {
    return `254${cleaned}`;
  }
  return cleaned;
}

/**
 * Enforces that every payment initiation uses an authenticated member identity,
 * positive whole-KES amount (respecting locked button amounts when provided),
 * and the official Treasurer M-Pesa phone number from group officialContacts/support.
 */
export function validateAuthoritativePaymentInitiation(
  input: AuthoritativePaymentInput
): ValidatedPaymentPayload {
  const uid = (input.memberUid || '').trim();
  const memberName = (input.memberName || '').trim();
  if (!uid || memberName.length < 2) {
    throw new Error('Authenticated member profile is required before initiating a payment.');
  }

  const lockedAmt =
    typeof input.lockedPolicyAmountKes === 'number' &&
    Number.isFinite(input.lockedPolicyAmountKes) &&
    input.lockedPolicyAmountKes > 0
      ? Math.round(input.lockedPolicyAmountKes)
      : null;

  const roundedAmount = Math.round(Number(input.requestedAmountKes));
  if (!Number.isFinite(roundedAmount) || roundedAmount <= 0 || roundedAmount > 10_000_000) {
    throw new Error('Enter a valid payment amount in KES above 0.');
  }
  if (lockedAmt !== null && roundedAmount !== lockedAmt) {
    throw new Error(
      `Selected button amount is fixed at KSh ${lockedAmt} and cannot be altered.`
    );
  }

  const officialPhone = resolveOfficialTreasurerPhone(input.configuredTreasurerPhone);
  const requestedPhone = (input.requestedTreasurerPhone || '').trim();
  if (requestedPhone) {
    const reqNorm = normalizePhoneDigitsForCompare(requestedPhone);
    const offNorm = normalizePhoneDigitsForCompare(officialPhone);
    const resolvedReq = resolveOfficialTreasurerPhone(requestedPhone);
    if (
      reqNorm &&
      offNorm &&
      reqNorm !== offNorm &&
      normalizePhoneDigitsForCompare(resolvedReq) !== offNorm
    ) {
      throw new Error(
        `Recipient M-Pesa number must match the approved Treasurer phone (${officialPhone}).`
      );
    }
  }

  const meta = resolvePaymentCategoryMetadata(input.category);
  return {
    memberUid: uid,
    memberName,
    category: input.category,
    categoryId: meta.categoryId,
    categoryName: meta.categoryName,
    targetAccount: meta.targetAccount,
    amountKes: lockedAmt ?? roundedAmount,
    treasurerPhone: officialPhone,
    treasurerName: (input.treasurerName || '').trim() || 'Official Treasurer',
  };
}

/**
 * Resolves the live member-facing payment preparation state from Firestore
 * `paymentRequests/{requestId}` telemetry without ever marking a contribution
 * or loan as verified before Treasurer SMS reconciliation.
 */
export function resolvePaymentPreparationDisplay(params: {
  status: PaymentRequestStatus;
  ussdStatus?: UssdSessionStatus | string;
  preparationNote?: string;
  mpesaCode?: string;
  createdAtMs?: number | null;
  localStartedAtMs?: number | null;
  nowMs?: number;
  timeoutMs?: number;
}): PaymentPreparationDisplay {
  const note = (params.preparationNote || '').trim();
  const ussd = (params.ussdStatus || 'not_started') as UssdSessionStatus;
  const nowMs = params.nowMs ?? Date.now();
  const timeoutMs = params.timeoutMs ?? PAYMENT_PREPARATION_TIMEOUT_MS;

  if (params.status === 'verified') {
    return {
      stage: 'payment_confirmed',
      stageLabel: 'Payment confirmed & verified',
      headline: 'Verified & Posted to Ledger',
      detail: 'Confirmed by Treasurer M-Pesa SMS verification and posted to your account.',
      tone: 'success',
      isPreparing: false,
      isLedgerVerified: true,
      showRetry: false,
    };
  }

  if (params.status === 'rejected') {
    return {
      stage: 'failed',
      stageLabel: 'Payment failed',
      headline: 'Payment Verification Rejected',
      detail: note || 'The Treasurer marked this payment request as rejected.',
      tone: 'error',
      isPreparing: false,
      isLedgerVerified: false,
      showRetry: true,
    };
  }

  if (params.status === 'cancelled' || ussd === 'cancelled') {
    return {
      stage: 'cancelled',
      stageLabel: 'Payment cancelled',
      headline: 'Payment cancelled',
      detail:
        note ||
        'Payment preparation was cancelled before M-Pesa confirmation. Nothing was posted to your ledger.',
      tone: 'warning',
      isPreparing: false,
      isLedgerVerified: false,
      showRetry: true,
    };
  }

  if (ussd === 'failed') {
    return {
      stage: 'failed',
      stageLabel: 'Payment failed',
      headline: 'Payment failed',
      detail:
        note ||
        'AllyMember could not complete *334# preparation. Tap Retry below or dial *334# manually on your phone.',
      tone: 'error',
      isPreparing: false,
      isLedgerVerified: false,
      showRetry: true,
    };
  }

  const anchorMs =
    typeof params.localStartedAtMs === 'number' && params.localStartedAtMs > 0
      ? params.localStartedAtMs
      : typeof params.createdAtMs === 'number' && params.createdAtMs > 0
        ? params.createdAtMs
        : null;
  const isPrepInProgress =
    params.status === 'initiated' &&
    (ussd === 'ussd_triggered' || ussd === 'request_received' || ussd === 'preparing_ussd');
  const elapsedMs = anchorMs ? Math.max(0, nowMs - anchorMs) : 0;

  if (ussd === 'timed_out' || (isPrepInProgress && anchorMs !== null && elapsedMs >= timeoutMs)) {
    return {
      stage: 'timed_out',
      stageLabel: 'Preparation timed out',
      headline: 'Preparation timed out',
      detail:
        note ||
        'AllyMember USSD preparation timed out after waiting for a response. If you already completed the M-Pesa PIN prompt, paste your M-Pesa code or wait for Treasurer SMS matching; otherwise tap Retry.',
      tone: 'warning',
      isPreparing: false,
      isLedgerVerified: false,
      showRetry: true,
    };
  }

  if (
    ussd === 'payment_confirmed' ||
    params.status === 'awaiting_verification' ||
    params.status === 'under_review'
  ) {
    return {
      stage: 'payment_confirmed',
      stageLabel: 'Payment confirmed',
      headline: 'Payment confirmed — awaiting Treasurer verification',
      detail:
        note ||
        'Your M-Pesa confirmation step was completed. Your contribution or loan ledger only updates after Treasurer SMS verification.',
      tone: 'info',
      isPreparing: false,
      isLedgerVerified: false,
      showRetry: false,
    };
  }

  if (ussd === 'waiting_mpesa_confirmation' || ussd === 'member_confirmed') {
    return {
      stage: 'waiting_mpesa_confirmation',
      stageLabel: 'Waiting for M-Pesa confirmation',
      headline: 'Waiting for M-Pesa confirmation',
      detail:
        note ||
        'Enter your M-Pesa PIN inside Safaricom’s prompt on your phone. Never enter or store your PIN on any website.',
      tone: 'waiting',
      isPreparing: false,
      isLedgerVerified: false,
      showRetry: false,
    };
  }

  if (ussd === 'preparing_ussd' || ussd === 'ussd_triggered') {
    return {
      stage: 'preparing_ussd',
      stageLabel: 'Payment preparation started',
      headline: PAYMENT_PREPARING_MESSAGE,
      detail:
        note ||
        'Payment preparation started in AllyMember. Wait while *334# prepares your M-Pesa confirmation prompt.',
      tone: 'waiting',
      isPreparing: true,
      isLedgerVerified: false,
      showRetry: false,
    };
  }

  if (ussd === 'request_received') {
    return {
      stage: 'request_received',
      stageLabel: 'Payment request received',
      headline: PAYMENT_PREPARING_MESSAGE,
      detail:
        note ||
        'Payment request received by AllyMember. Preparing *334# USSD payment.',
      tone: 'waiting',
      isPreparing: true,
      isLedgerVerified: false,
      showRetry: false,
    };
  }

  return {
    stage: 'not_started',
    stageLabel: 'Ready',
    headline: 'Ready to launch AllyMember',
    detail: 'Tap the payment button to open AllyMember *334# payment preparation.',
    tone: 'info',
    isPreparing: false,
    isLedgerVerified: false,
    showRetry: true,
  };
}

export interface PaymentProviderCapabilities {
  supportsTranslucentBackgroundHelper: boolean;
  requiresClientAppBridge: boolean;
  supportsServerStkPush: boolean;
  requiresTreasurerSmsVerification: boolean;
}

export interface PaymentProviderLaunchContext {
  requestId: string;
  category: PaymentCategory;
  targetFund?: string;
  amountKes: number;
  simSlot: PaymentSimSlot;
  treasurerPhone: string;
  treasurerName: string;
  memberUid: string;
  memberCode?: string;
  memberName: string;
  createdAtIso: string;
}

export interface PaymentProviderAdapter {
  id: PaymentProviderId;
  displayName: string;
  isConfigured: boolean;
  capabilities: PaymentProviderCapabilities;
  describePreparation: (req: Pick<
    PaymentRequestRecord,
    'status' | 'ussdStatus' | 'preparationNote'
  > & {
    mpesaCode?: string;
    createdAtMs?: number | null;
    localStartedAtMs?: number | null;
    nowMs?: number;
  }) => PaymentPreparationDisplay;
}

/**
 * Current production provider: Website initiates authenticated Firestore
 * `paymentRequests/{requestId}` + `allymember://pay` translucent background bridge,
 * while AllyMember drives *334# Accessibility USSD and Treasurer SMS verifies ledger posting.
 */
export const assistedUssdPaymentProvider: PaymentProviderAdapter = {
  id: 'assisted_ussd_ally_member',
  displayName: 'AllyMember Assisted *334# USSD',
  isConfigured: true,
  capabilities: {
    supportsTranslucentBackgroundHelper: true,
    requiresClientAppBridge: true,
    supportsServerStkPush: false,
    requiresTreasurerSmsVerification: true,
  },
  describePreparation: (req) =>
    resolvePaymentPreparationDisplay({
      status: req.status,
      ussdStatus: req.ussdStatus,
      preparationNote: req.preparationNote,
      mpesaCode: req.mpesaCode,
      createdAtMs: req.createdAtMs,
      localStartedAtMs: req.localStartedAtMs,
      nowMs: req.nowMs,
    }),
};

/**
 * Future-ready adapter contract for Safaricom Daraja STK Push.
 * Allows swapping the initiation channel cleanly once Daraja Business Shortcode,
 * Passkey, and signed callback webhook are configured on the Render backend,
 * without redesigning payment buttons, categories, or ledger reconciliation.
 */
export const darajaStkPaymentProvider: PaymentProviderAdapter = {
  id: 'safaricom_daraja_stk',
  displayName: 'Safaricom Daraja STK Push (Future)',
  isConfigured: false,
  capabilities: {
    supportsTranslucentBackgroundHelper: false,
    requiresClientAppBridge: false,
    supportsServerStkPush: true,
    requiresTreasurerSmsVerification: false,
  },
  describePreparation: (req) =>
    resolvePaymentPreparationDisplay({
      status: req.status,
      ussdStatus: req.ussdStatus,
      preparationNote: req.preparationNote,
      mpesaCode: req.mpesaCode,
      createdAtMs: req.createdAtMs,
      localStartedAtMs: req.localStartedAtMs,
      nowMs: req.nowMs,
    }),
};

export function getActivePaymentProvider(
  preferredProvider?: PaymentProviderId
): PaymentProviderAdapter {
  if (preferredProvider === 'safaricom_daraja_stk' && darajaStkPaymentProvider.isConfigured) {
    return darajaStkPaymentProvider;
  }
  return assistedUssdPaymentProvider;
}
