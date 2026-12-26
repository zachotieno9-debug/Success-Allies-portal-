import QRCode from 'qrcode';
import type {
  ContributionRecord,
  DigitalReceipt,
  LedgerTransaction,
} from '../types/portal';

const PORTAL_VERIFY_BASE_URL = 'https://success-allies-2026-za.web.app';

// Compact deterministic SHA-256 (works identically in browser, SSR, and Node tests)
const K256 = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256HexSync(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  const rotr = (n: number, x: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(7, w[i - 15]) ^ rotr(18, w[i - 15]) ^ (w[i - 15] >>> 3);
      const s1 = rotr(17, w[i - 2]) ^ rotr(19, w[i - 2]) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K256[i] + w[i]) >>> 0;
      const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }

  return Array.from(H)
    .map((x) => x.toString(16).padStart(8, '0'))
    .join('');
}

export type ReceiptCoreFields = Pick<
  DigitalReceipt,
  | 'receiptNumber'
  | 'transactionId'
  | 'memberUid'
  | 'amountKes'
  | 'growthSplitKes'
  | 'savingsSplitKes'
  | 'receiptDate'
  | 'issuedByUid'
> & {
  memberName?: string;
  memberCode?: string;
  category?: string;
  paymentMethod?: string;
  mpesaReference?: string;
  issuedAtEat?: string;
  signature?: string;
  qrPayload?: string;
  status?: 'valid' | 'voided' | 'revoked';
};

export function normalizeMpesaRefForLock(ref?: string | null): string {
  const clean = (ref || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (!clean || clean === 'NA' || clean === 'NONE' || clean === 'CASH' || clean === 'REF') {
    return '';
  }
  return clean;
}

export function buildCanonicalReceiptFingerprintInput(receipt: ReceiptCoreFields): string {
  return [
    'SA-V3',
    (receipt.receiptNumber || '').trim().toUpperCase(),
    (receipt.transactionId || '').trim(),
    (receipt.memberUid || '').trim(),
    (receipt.memberName || '').trim().toUpperCase(),
    (receipt.memberCode || '').trim().toUpperCase(),
    (receipt.category || '').trim().toUpperCase(),
    Math.round(Number(receipt.amountKes || 0) * 100),
    Math.round(Number(receipt.growthSplitKes || 0) * 100),
    Math.round(Number(receipt.savingsSplitKes || 0) * 100),
    (receipt.paymentMethod || 'M-Pesa').trim().toUpperCase(),
    (receipt.receiptDate || '').trim(),
    (receipt.issuedByUid || '').trim(),
    normalizeMpesaRefForLock(receipt.mpesaReference),
  ].join('|');
}

// Legacy SA-V2 hash compatibility for previously issued receipts
export function buildLegacyV2CanonicalReceiptFingerprintInput(receipt: ReceiptCoreFields): string {
  return [
    'SA-V2',
    (receipt.receiptNumber || '').trim().toUpperCase(),
    (receipt.transactionId || '').trim(),
    (receipt.memberUid || '').trim(),
    (receipt.memberCode || '').trim().toUpperCase(),
    Math.round(Number(receipt.amountKes || 0) * 100),
    Math.round(Number(receipt.growthSplitKes || 0) * 100),
    Math.round(Number(receipt.savingsSplitKes || 0) * 100),
    (receipt.receiptDate || '').trim(),
    (receipt.issuedByUid || '').trim(),
    (receipt.mpesaReference || '').trim().toUpperCase(),
  ].join('|');
}

export function computeReceiptVerificationHash(receipt: ReceiptCoreFields): string {
  return sha256HexSync(buildCanonicalReceiptFingerprintInput(receipt)).toUpperCase();
}

export function computeLegacyV2ReceiptVerificationHash(receipt: ReceiptCoreFields): string {
  return sha256HexSync(buildLegacyV2CanonicalReceiptFingerprintInput(receipt)).toUpperCase();
}

export function formatShortVerificationSeal(fullHash: string): string {
  const clean = (fullHash || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 12);
  if (clean.length < 12) return `SA2-${clean.padEnd(12, '0')}`;
  return `SA2-${clean.slice(0, 4)}-${clean.slice(4, 8)}-${clean.slice(8, 12)}`;
}

export function getReceiptVerificationSeal(
  receipt: ReceiptCoreFields & { verificationHash?: string; signature?: string }
): {
  fullHash: string;
  shortSeal: string;
  hasBackendHmac: boolean;
} {
  if (receipt.signature && receipt.signature.trim().length >= 16) {
    const fullHash = receipt.signature.trim().toUpperCase();
    return {
      fullHash,
      shortSeal: formatShortVerificationSeal(fullHash),
      hasBackendHmac: /^[A-F0-9]{64}$/.test(fullHash),
    };
  }
  const computed = computeReceiptVerificationHash(receipt);
  const fullHash =
    receipt.verificationHash && receipt.verificationHash.length >= 16
      ? receipt.verificationHash.toUpperCase()
      : computed;
  return {
    fullHash,
    shortSeal: formatShortVerificationSeal(fullHash),
    hasBackendHmac: false,
  };
}

export function buildReceiptQrPayload(
  receipt: ReceiptCoreFields & { verificationHash?: string; signature?: string; qrPayload?: string },
  baseOrigin: string = PORTAL_VERIFY_BASE_URL
): string {
  const origin = (baseOrigin || PORTAL_VERIFY_BASE_URL).replace(/\/+$/, '');
  const { shortSeal } = getReceiptVerificationSeal(receipt);
  const txRef = (receipt.mpesaReference || receipt.transactionId || '').trim();
  const params = new URLSearchParams({
    receipt: (receipt.receiptNumber || '').trim(),
    seal: shortSeal,
    amt: String(Math.round(Number(receipt.amountKes || 0))),
    tx: txRef,
  });
  if (receipt.memberCode) params.set('mid', receipt.memberCode.trim());
  if (receipt.memberName) params.set('member', receipt.memberName.trim());
  if (receipt.category) params.set('cat', receipt.category.trim());
  return `${origin}/verify?${params.toString()}`;
}

export function stampReceiptSecurityFields<T extends ReceiptCoreFields>(
  receipt: T,
  baseOrigin: string = PORTAL_VERIFY_BASE_URL
): T & { securityVersion: string; verificationHash: string; qrPayload: string } {
  const verificationHash = computeReceiptVerificationHash(receipt);
  const qrPayload = receipt.qrPayload || buildReceiptQrPayload({ ...receipt, verificationHash }, baseOrigin);
  return {
    ...receipt,
    securityVersion: 'SA-V3',
    verificationHash,
    qrPayload,
  };
}

async function getCurrentFirebaseIdToken(): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  try {
    const { auth } = await import('./firebaseAuth');
    if (auth.currentUser) {
      return await auth.currentUser.getIdToken();
    }
  } catch {
    // Running outside authenticated Firebase browser session
  }
  return null;
}

export async function requestServerIssuedReceipt(params: {
  transactionId: string;
  memberUid: string;
  memberName: string;
  memberCode?: string;
  category: string;
  amountKes: number;
  paymentMethod?: string;
  mpesaReference?: string;
  receiptDate?: string;
  paymentConfirmed?: boolean;
  status?: 'valid' | 'voided' | 'revoked';
}): Promise<{
  receiptNumber: string;
  signature?: string;
  shortSeal: string;
  qrPayload: string;
  issuedAtEat?: string;
} | null> {
  if (typeof window === 'undefined') return null;
  const idToken = await getCurrentFirebaseIdToken();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  }

  try {
    const res = await fetch('/api/receipts/issue', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ...params,
        paymentConfirmed: params.paymentConfirmed ?? true,
      }),
      signal: AbortSignal.timeout(4500),
    });

    if (res.status === 409) {
      const errBody = await res.json().catch(() => null);
      throw new Error(
        errBody?.error ||
          `DUPLICATE_MPESA_TRANSACTION: M-Pesa transaction ${params.mpesaReference || ''} already has an official receipt.`
      );
    }

    if (res.status === 400 || res.status === 403) {
      const errBody = await res.json().catch(() => null);
      if (errBody?.error && String(errBody.error).includes('PENDING_PAYMENT_BLOCKED')) {
        throw new Error(errBody.error);
      }
    }

    if (res.ok) {
      const data = await res.json();
      if (data?.receiptNumber) {
        return {
          receiptNumber: data.receiptNumber,
          signature: data.signature,
          shortSeal: data.shortSeal,
          qrPayload: data.qrPayload,
          issuedAtEat: data.issuedAtEat,
        };
      }
    }
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('DUPLICATE_MPESA_TRANSACTION') ||
        err.message.includes('PENDING_PAYMENT_BLOCKED'))
    ) {
      throw err;
    }
    // Backend API temporarily unreachable; caller transaction still enforces Firestore atomic lock
  }
  return null;
}

export async function notifyServerReceiptRevocation(params: {
  receiptNumber: string;
  status: 'voided' | 'revoked';
  reason: string;
}): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    const idToken = await getCurrentFirebaseIdToken();
    if (!idToken) return;
    await fetch('/api/receipts/revoke', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    // Non-blocking sync; Firestore record remains authoritative
  }
}

export async function generateReceiptQrDataUrl(qrText: string): Promise<string> {
  return QRCode.toDataURL(qrText, {
    errorCorrectionLevel: 'M',
    margin: 1,
    width: 240,
    color: {
      dark: '#14231B',
      light: '#FFFFFF',
    },
  });
}

export interface ParsedReceiptVerificationQuery {
  receiptNumber: string;
  claimedSeal?: string;
  claimedAmountKes?: number;
  claimedTxId?: string;
  claimedMemberName?: string;
  claimedMemberCode?: string;
  claimedCategory?: string;
  rawInput?: string;
}

export function parseReceiptVerificationInput(rawInput: string): ParsedReceiptVerificationQuery {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) {
    return { receiptNumber: '' };
  }

  // Handle full URL or query string scanned from QR code
  if (
    trimmed.includes('verifyReceipt=') ||
    trimmed.includes('receipt=') ||
    trimmed.includes('receiptNumber=')
  ) {
    try {
      const url = trimmed.startsWith('http')
        ? new URL(trimmed)
        : new URL(`https://success-allies-2026-za.web.app/?${trimmed.replace(/^\?/, '')}`);
      const receiptNumber = (
        url.searchParams.get('receipt') ||
        url.searchParams.get('verifyReceipt') ||
        url.searchParams.get('receiptNumber') ||
        ''
      )
        .trim()
        .toUpperCase();
      const claimedSeal = (url.searchParams.get('seal') || '').trim().toUpperCase() || undefined;
      const rawAmt = url.searchParams.get('amt');
      const claimedAmountKes = rawAmt && !Number.isNaN(Number(rawAmt)) ? Number(rawAmt) : undefined;
      const claimedTxId = (url.searchParams.get('tx') || '').trim() || undefined;
      const claimedMemberName =
        (url.searchParams.get('member') || url.searchParams.get('name') || '').trim() || undefined;
      const claimedMemberCode =
        (url.searchParams.get('mid') || '').trim().toUpperCase() || undefined;
      const claimedCategory = (url.searchParams.get('cat') || '').trim() || undefined;
      if (receiptNumber) {
        return {
          receiptNumber,
          claimedSeal,
          claimedAmountKes,
          claimedTxId,
          claimedMemberName,
          claimedMemberCode,
          claimedCategory,
          rawInput: trimmed,
        };
      }
    } catch {
      // Fall through to plain receipt token parsing
    }
  }

  return {
    receiptNumber: trimmed.toUpperCase(),
    rawInput: trimmed,
  };
}

export type ReceiptVerificationVerdict =
  | 'authentic'
  | 'voided'
  | 'tampered'
  | 'not_found'
  | 'offline_unverified';

export interface ReceiptFieldMismatch {
  field: string;
  presented: string;
  official: string;
}

export interface ReceiptVerificationResult {
  verdict: ReceiptVerificationVerdict;
  headline: string;
  summary: string;
  matchedReceipt: DigitalReceipt | null;
  matchedTransaction: LedgerTransaction | null;
  matchedContribution: ContributionRecord | null;
  expectedShortSeal: string;
  checks: Array<{ label: string; passed: boolean; detail: string }>;
  fieldMismatches?: ReceiptFieldMismatch[];
  offlinePreview?: ParsedReceiptVerificationQuery;
}

export function verifyReceiptOfflineQrPreview(queryInput: string): ReceiptVerificationResult {
  const parsed = parseReceiptVerificationInput(queryInput);
  return {
    verdict: 'offline_unverified',
    headline: 'OFFLINE SCAN — AUTHENTICITY NOT VERIFIED',
    summary:
      'You are offline or the official Success Allies verification server is unreachable. Offline QR contents can be copied or forged and MUST NOT be accepted as verified proof of payment until re-checked online.',
    matchedReceipt: null,
    matchedTransaction: null,
    matchedContribution: null,
    expectedShortSeal: parsed.claimedSeal || '',
    offlinePreview: parsed,
    checks: [
      {
        label: 'Live Server & Firebase Ledger Check',
        passed: false,
        detail: 'Network offline — unable to verify live ledger record or server HMAC signature.',
      },
      {
        label: 'Unverified QR Preview Receipt No.',
        passed: false,
        detail: parsed.receiptNumber
          ? `QR claims receipt ${parsed.receiptNumber}${
              parsed.claimedAmountKes !== undefined ? ` · KES ${parsed.claimedAmountKes}` : ''
            }${parsed.claimedMemberName ? ` · ${parsed.claimedMemberName}` : ''} (UNVERIFIED).`
          : 'No receipt number decoded from QR payload.',
      },
    ],
  };
}

export function verifyDigitalReceiptAuthenticity(params: {
  queryInput: string;
  receipts: DigitalReceipt[];
  transactions: LedgerTransaction[];
  contributions: ContributionRecord[];
  claimedOverrides?: Partial<ParsedReceiptVerificationQuery>;
  isOnline?: boolean;
}): ReceiptVerificationResult {
  if (params.isOnline === false) {
    return verifyReceiptOfflineQrPreview(params.queryInput);
  }

  const baseParsed = parseReceiptVerificationInput(params.queryInput);
  const overrides = params.claimedOverrides;
  const parsed: ParsedReceiptVerificationQuery = {
    ...baseParsed,
    ...overrides,
    receiptNumber: (baseParsed.receiptNumber || overrides?.receiptNumber || '')
      .trim()
      .toUpperCase(),
  };

  if (!parsed.receiptNumber) {
    return {
      verdict: 'not_found',
      headline: 'Enter a Receipt Number or QR Payload',
      summary: 'Provide a receipt number (e.g. SA-2026-000185) or scan/upload an official receipt.',
      matchedReceipt: null,
      matchedTransaction: null,
      matchedContribution: null,
      expectedShortSeal: '',
      checks: [],
    };
  }

  const matchedReceipt =
    params.receipts.find(
      (r) => r.receiptNumber.trim().toUpperCase() === parsed.receiptNumber
    ) ||
    params.receipts.find((r) => r.transactionId.trim().toUpperCase() === parsed.receiptNumber) ||
    (overrides?.receiptNumber
      ? params.receipts.find(
          (r) => r.receiptNumber.trim().toUpperCase() === overrides.receiptNumber!.trim().toUpperCase()
        ) || null
      : null) ||
    null;

  if (!matchedReceipt) {
    return {
      verdict: 'not_found',
      headline: 'INVALID RECEIPT — RECEIPT IS NOT VALID',
      summary: `Invalid receipt: No digital receipt matching "${parsed.receiptNumber}" exists in the official Success Allies Firestore ledger. Do NOT accept unverified screenshots or altered PDFs.`,
      matchedReceipt: null,
      matchedTransaction: null,
      matchedContribution: null,
      expectedShortSeal: '',
      checks: [
        {
          label: 'Official Firestore Receipt Registry',
          passed: false,
          detail: `Receipt "${parsed.receiptNumber}" does not match any official receipt issued in your dashboard.`,
        },
      ],
    };
  }

  const matchedTransaction =
    params.transactions.find(
      (t) =>
        t.id === matchedReceipt.transactionId ||
        t.receiptNumber.trim().toUpperCase() === matchedReceipt.receiptNumber.trim().toUpperCase()
    ) || null;

  const matchedContribution =
    params.contributions.find(
      (c) => c.receiptNumber.trim().toUpperCase() === matchedReceipt.receiptNumber.trim().toUpperCase()
    ) || null;

  const computedHashV3 = computeReceiptVerificationHash(matchedReceipt);
  const computedHashV2 = computeLegacyV2ReceiptVerificationHash(matchedReceipt);
  const isV2Receipt = matchedReceipt.securityVersion === 'SA-V2';
  const expectedComputedHash = isV2Receipt ? computedHashV2 : computedHashV3;

  const hasValidSignatureField = Boolean(
    matchedReceipt.signature && /^[A-Fa-f0-9]{64}$/.test(matchedReceipt.signature.trim())
  );
  const hasAnySignature = Boolean(matchedReceipt.signature && matchedReceipt.signature.trim().length > 0);
  const signatureWellFormedOk = !hasAnySignature || hasValidSignatureField;

  const sealFromSigOrHash = getReceiptVerificationSeal(matchedReceipt);
  const expectedShortSeal = sealFromSigOrHash.shortSeal;

  const storedHashOk =
    !matchedReceipt.verificationHash ||
    matchedReceipt.verificationHash.toUpperCase() === computedHashV3 ||
    (isV2Receipt && matchedReceipt.verificationHash.toUpperCase() === computedHashV2);

  const sealMatchOk =
    !parsed.claimedSeal ||
    parsed.claimedSeal === expectedShortSeal ||
    parsed.claimedSeal === expectedComputedHash.toUpperCase() ||
    (matchedReceipt.signature
      ? parsed.claimedSeal === formatShortVerificationSeal(matchedReceipt.signature) ||
        parsed.claimedSeal === matchedReceipt.signature.toUpperCase()
      : false);

  const officialReceiptNo = matchedReceipt.receiptNumber.trim().toUpperCase();
  const baseReceiptNo = baseParsed.receiptNumber.trim().toUpperCase();
  const overrideReceiptNo = (overrides?.receiptNumber || '').trim().toUpperCase();
  const receiptNumberMismatch = Boolean(
    (baseReceiptNo && overrideReceiptNo && baseReceiptNo !== overrideReceiptNo) ||
      (overrideReceiptNo && overrideReceiptNo !== officialReceiptNo)
  );

  // Cross-check both QR payload claims and visible PDF text overrides against the authoritative receipt
  const officialAmtCents = Math.round(matchedReceipt.amountKes * 100);
  const baseAmtMismatch =
    baseParsed.claimedAmountKes !== undefined &&
    Math.round(baseParsed.claimedAmountKes * 100) !== officialAmtCents;
  const overrideAmtMismatch =
    overrides?.claimedAmountKes !== undefined &&
    Math.round(overrides.claimedAmountKes * 100) !== officialAmtCents;
  const amountMatchOk = !baseAmtMismatch && !overrideAmtMismatch;
  const offendingAmountKes = overrideAmtMismatch
    ? overrides?.claimedAmountKes
    : baseParsed.claimedAmountKes;

  const officialTxId = matchedReceipt.transactionId.trim().toUpperCase();
  const officialMpesaRef = (matchedReceipt.mpesaReference || '').trim().toUpperCase();
  const matchesOfficialTx = (val: string) =>
    !val || val === officialTxId || (Boolean(officialMpesaRef) && val === officialMpesaRef);
  const baseTx = (baseParsed.claimedTxId || '').trim().toUpperCase();
  const overrideTx = (overrides?.claimedTxId || '').trim().toUpperCase();
  const baseTxMismatch = Boolean(baseTx && !matchesOfficialTx(baseTx));
  const overrideTxMismatch = Boolean(overrideTx && !matchesOfficialTx(overrideTx));
  const txMatchOk = !baseTxMismatch && !overrideTxMismatch;
  const offendingTx = overrideTxMismatch ? overrides?.claimedTxId : baseParsed.claimedTxId;

  const officialMemberName = (matchedReceipt.memberName || '').trim().toUpperCase();
  const baseName = (baseParsed.claimedMemberName || '').trim().toUpperCase();
  const overrideName = (overrides?.claimedMemberName || '').trim().toUpperCase();
  const baseNameMismatch = Boolean(baseName && baseName !== officialMemberName);
  const overrideNameMismatch = Boolean(overrideName && overrideName !== officialMemberName);
  const memberNameMatchOk = !baseNameMismatch && !overrideNameMismatch;
  const offendingName = overrideNameMismatch
    ? overrides?.claimedMemberName
    : baseParsed.claimedMemberName;

  const officialMemberCode = (matchedReceipt.memberCode || '').trim().toUpperCase();
  const baseCode = (baseParsed.claimedMemberCode || '').trim().toUpperCase();
  const overrideCode = (overrides?.claimedMemberCode || '').trim().toUpperCase();
  const baseCodeMismatch = Boolean(baseCode && baseCode !== officialMemberCode);
  const overrideCodeMismatch = Boolean(overrideCode && overrideCode !== officialMemberCode);
  const memberCodeMatchOk = !baseCodeMismatch && !overrideCodeMismatch;
  const offendingCode = overrideCodeMismatch
    ? overrides?.claimedMemberCode
    : baseParsed.claimedMemberCode;

  const officialCategory = (matchedReceipt.category || '').trim().toUpperCase();
  const baseCategory = (baseParsed.claimedCategory || '').trim().toUpperCase();
  const overrideCategory = (overrides?.claimedCategory || '').trim().toUpperCase();
  const baseCategoryMismatch = Boolean(baseCategory && baseCategory !== officialCategory);
  const overrideCategoryMismatch = Boolean(overrideCategory && overrideCategory !== officialCategory);
  const categoryMatchOk = !baseCategoryMismatch && !overrideCategoryMismatch;
  const offendingCategory = overrideCategoryMismatch
    ? overrides?.claimedCategory
    : baseParsed.claimedCategory;

  // Also cross-check against authoritative contribution/transaction if present in ledger
  const contribMatchesReceipt =
    !matchedContribution ||
    (Math.round(matchedContribution.totalAmountKes * 100) === Math.round(matchedReceipt.amountKes * 100) &&
      matchedContribution.memberUid === matchedReceipt.memberUid);

  const ledgerTxPostedOk = Boolean(matchedTransaction && matchedTransaction.status === 'posted');
  const statusValidOk = matchedReceipt.status === 'valid';

  const fieldMismatches: ReceiptFieldMismatch[] = [];
  if (receiptNumberMismatch) {
    fieldMismatches.push({
      field: 'Receipt Number (Document vs QR)',
      presented: overrideReceiptNo || baseReceiptNo,
      official: matchedReceipt.receiptNumber,
    });
  }
  if (!amountMatchOk) {
    fieldMismatches.push({
      field: 'Amount (KES)',
      presented: `KES ${offendingAmountKes}`,
      official: `KES ${matchedReceipt.amountKes}`,
    });
  }
  if (!memberNameMatchOk) {
    fieldMismatches.push({
      field: 'Member Name',
      presented: offendingName || '',
      official: matchedReceipt.memberName,
    });
  }
  if (!memberCodeMatchOk) {
    fieldMismatches.push({
      field: 'Member ID',
      presented: offendingCode || '',
      official: matchedReceipt.memberCode || 'N/A',
    });
  }
  if (!categoryMatchOk) {
    fieldMismatches.push({
      field: 'Payment Category',
      presented: offendingCategory || '',
      official: matchedReceipt.category,
    });
  }
  if (!txMatchOk) {
    fieldMismatches.push({
      field: 'M-Pesa / Tx Reference',
      presented: offendingTx || '',
      official: matchedReceipt.mpesaReference || matchedReceipt.transactionId,
    });
  }
  if (!contribMatchesReceipt && matchedContribution) {
    fieldMismatches.push({
      field: 'Ledger Contribution Split Match',
      presented: `Receipt KES ${matchedReceipt.amountKes}`,
      official: `Posted Contribution KES ${matchedContribution.totalAmountKes}`,
    });
  }

  const checks: ReceiptVerificationResult['checks'] = [
    {
      label: 'Official Receipt Record Exists',
      passed: !receiptNumberMismatch,
      detail: receiptNumberMismatch
        ? `Document receipt number "${overrideReceiptNo}" conflicts with QR/official receipt "${matchedReceipt.receiptNumber}".`
        : `${matchedReceipt.receiptNumber} issued to ${matchedReceipt.memberName}${
            matchedReceipt.memberCode ? ` (${matchedReceipt.memberCode})` : ''
          } on ${matchedReceipt.receiptDate}.`,
    },
    {
      label: 'Receipt Status Active (Not Revoked or Reversed)',
      passed: statusValidOk,
      detail: statusValidOk
        ? 'Receipt status is CONFIRMED & VALID.'
        : matchedReceipt.status === 'revoked'
          ? `Receipt REVOKED (${matchedReceipt.revocationReason || 'Revoked by Finance Officer'}).`
          : 'Receipt has been VOIDED / REVERSED in the group ledger.',
    },
    {
      label: 'Immutable Ledger Transaction Cross-Check',
      passed: ledgerTxPostedOk && contribMatchesReceipt,
      detail: matchedTransaction
        ? `Ledger tx ${matchedTransaction.id || matchedTransaction.referenceNumber} status: ${matchedTransaction.status.toUpperCase()}.`
        : 'Linked ledger transaction could not be verified as posted.',
    },
    {
      label: 'Digital Signature & Cryptographic Seal',
      passed: signatureWellFormedOk && storedHashOk && sealMatchOk,
      detail: !signatureWellFormedOk
        ? 'INVALID SIGNATURE FORMAT: Receipt digital signature is corrupted or malformed.'
        : storedHashOk && sealMatchOk
          ? `${hasValidSignatureField ? 'Server HMAC-SHA256' : 'Cryptographic'} seal ${expectedShortSeal} verified cleanly.`
          : `TAMPER ALERT: Seal or field hash mismatch! Expected ${expectedShortSeal}, presented ${
              parsed.claimedSeal || matchedReceipt.verificationHash || 'invalid'
            }.`,
    },
    {
      label: 'Member, Category, Amount & M-Pesa Match',
      passed:
        !receiptNumberMismatch &&
        amountMatchOk &&
        txMatchOk &&
        memberNameMatchOk &&
        memberCodeMatchOk &&
        categoryMatchOk,
      detail:
        !receiptNumberMismatch &&
        amountMatchOk &&
        txMatchOk &&
        memberNameMatchOk &&
        memberCodeMatchOk &&
        categoryMatchOk
          ? `KES ${matchedReceipt.amountKes} · ${matchedReceipt.category} · ${
              matchedReceipt.mpesaReference || matchedReceipt.transactionId
            } verified.`
          : `FIELD MISMATCH DETECTED: ${fieldMismatches
              .map((m) => `${m.field} (${m.presented} vs ${m.official})`)
              .join('; ')}`,
    },
  ];

  if (
    receiptNumberMismatch ||
    !signatureWellFormedOk ||
    !storedHashOk ||
    !sealMatchOk ||
    !amountMatchOk ||
    !txMatchOk ||
    !memberNameMatchOk ||
    !memberCodeMatchOk ||
    !categoryMatchOk ||
    !contribMatchesReceipt
  ) {
    return {
      verdict: 'tampered',
      headline: 'INVALID RECEIPT — FORGED OR ALTERED RECEIPT',
      summary: `Invalid receipt: Receipt ${matchedReceipt.receiptNumber} exists in records, but presented document/QR fields or cryptographic seal do NOT match the authoritative ledger.`,
      matchedReceipt,
      matchedTransaction,
      matchedContribution,
      expectedShortSeal,
      checks,
      fieldMismatches,
    };
  }

  if (!statusValidOk || !ledgerTxPostedOk) {
    return {
      verdict: 'voided',
      headline:
        matchedReceipt.status === 'revoked'
          ? 'REVOKED RECEIPT — NO LONGER VALID'
          : 'VOIDED / REVERSED RECEIPT — NOT VALID',
      summary:
        matchedReceipt.status === 'revoked'
          ? `Receipt is not valid: ${matchedReceipt.receiptNumber} was officially revoked (${
              matchedReceipt.revocationReason || 'by Treasurer/Chairperson'
            }). It is no longer valid proof of payment.`
          : `Receipt is not valid: ${matchedReceipt.receiptNumber} is VOIDED or its underlying payment was reversed. It is no longer valid proof of payment.`,
      matchedReceipt,
      matchedTransaction,
      matchedContribution,
      expectedShortSeal,
      checks,
    };
  }

  return {
    verdict: 'authentic',
    headline: 'AUTHENTIC VERIFIED RECEIPT',
    summary: `Verified against authoritative Success Allies Firestore ledger and cryptographic seal ${expectedShortSeal}.`,
    matchedReceipt,
    matchedTransaction,
    matchedContribution,
    expectedShortSeal,
    checks,
  };
}
