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
  signature?: string;
  status?: 'valid' | 'voided';
};

export function buildCanonicalReceiptFingerprintInput(receipt: ReceiptCoreFields): string {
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

export function formatShortVerificationSeal(fullHash: string): string {
  const clean = (fullHash || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 12);
  if (clean.length < 12) return `SA2-${clean.padEnd(12, '0')}`;
  return `SA2-${clean.slice(0, 4)}-${clean.slice(4, 8)}-${clean.slice(8, 12)}`;
}

export function getReceiptVerificationSeal(receipt: ReceiptCoreFields & { verificationHash?: string; signature?: string }): {
  fullHash: string;
  shortSeal: string;
} {
  if (receipt.signature && receipt.signature.length >= 16) {
    const fullHash = receipt.signature.toUpperCase();
    return {
      fullHash,
      shortSeal: formatShortVerificationSeal(fullHash),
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
  return `${origin}/verify?${params.toString()}`;
}

export function stampReceiptSecurityFields<T extends ReceiptCoreFields>(
  receipt: T,
  baseOrigin: string = PORTAL_VERIFY_BASE_URL
): T & { securityVersion: string; verificationHash: string; qrPayload: string } {
  const verificationHash = computeReceiptVerificationHash(receipt);
  const qrPayload = buildReceiptQrPayload({ ...receipt, verificationHash }, baseOrigin);
  return {
    ...receipt,
    securityVersion: 'SA-V2',
    verificationHash,
    qrPayload,
  };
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
  status?: 'valid' | 'voided';
}): Promise<{
  receiptNumber: string;
  signature?: string;
  shortSeal: string;
  qrPayload: string;
} | null> {
  if (typeof window === 'undefined') return null;
  try {
    const res = await fetch('/api/receipts/issue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(3000),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.receiptNumber) {
        return {
          receiptNumber: data.receiptNumber,
          signature: data.signature,
          shortSeal: data.shortSeal,
          qrPayload: data.qrPayload,
        };
      }
    }
  } catch {
    // Backend offline or timeout; graceful fallback to client issuance
  }
  return null;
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
}

export function parseReceiptVerificationInput(rawInput: string): ParsedReceiptVerificationQuery {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) {
    return { receiptNumber: '' };
  }

  // Handle full URL or query string scanned from QR code
  if (trimmed.includes('verifyReceipt=') || trimmed.includes('receipt=')) {
    try {
      const url = trimmed.startsWith('http')
        ? new URL(trimmed)
        : new URL(`https://success-allies-2026-za.web.app/?${trimmed.replace(/^\?/, '')}`);
      const receiptNumber = (url.searchParams.get('receipt') || url.searchParams.get('verifyReceipt') || '').trim().toUpperCase();
      const claimedSeal = (url.searchParams.get('seal') || '').trim().toUpperCase() || undefined;
      const rawAmt = url.searchParams.get('amt');
      const claimedAmountKes = rawAmt && !Number.isNaN(Number(rawAmt)) ? Number(rawAmt) : undefined;
      const claimedTxId = (url.searchParams.get('tx') || '').trim() || undefined;
      if (receiptNumber) {
        return {
          receiptNumber,
          claimedSeal,
          claimedAmountKes,
          claimedTxId,
        };
      }
    } catch {
      // Fall through to plain receipt token parsing
    }
  }

  return {
    receiptNumber: trimmed.toUpperCase(),
  };
}

export type ReceiptVerificationVerdict = 'authentic' | 'voided' | 'tampered' | 'not_found';

export interface ReceiptVerificationResult {
  verdict: ReceiptVerificationVerdict;
  headline: string;
  summary: string;
  matchedReceipt: DigitalReceipt | null;
  matchedTransaction: LedgerTransaction | null;
  matchedContribution: ContributionRecord | null;
  expectedShortSeal: string;
  checks: Array<{ label: string; passed: boolean; detail: string }>;
}

export function verifyDigitalReceiptAuthenticity(params: {
  queryInput: string;
  receipts: DigitalReceipt[];
  transactions: LedgerTransaction[];
  contributions: ContributionRecord[];
}): ReceiptVerificationResult {
  const parsed = parseReceiptVerificationInput(params.queryInput);
  if (!parsed.receiptNumber) {
    return {
      verdict: 'not_found',
      headline: 'Enter a Receipt Number or QR Payload',
      summary: 'Provide a receipt number (e.g. RCP-20270104-1234) or paste a scanned QR link.',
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
    null;

  if (!matchedReceipt) {
    return {
      verdict: 'not_found',
      headline: 'SUSPECTED FORGERY / NOT IN OFFICIAL LEDGER',
      summary: `No digital receipt matching "${parsed.receiptNumber}" exists in the official Success Allies Firestore ledger. Do NOT accept unverified screenshots or AI-edited PDFs.`,
      matchedReceipt: null,
      matchedTransaction: null,
      matchedContribution: null,
      expectedShortSeal: '',
      checks: [
        {
          label: 'Official Firestore Receipt Registry',
          passed: false,
          detail: `Receipt "${parsed.receiptNumber}" was not issued by any Success Allies Finance Officer.`,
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

  const computedHash = computeReceiptVerificationHash(matchedReceipt);
  const expectedShortSeal = formatShortVerificationSeal(computedHash);

  const storedHashOk =
    !matchedReceipt.verificationHash ||
    matchedReceipt.verificationHash.toUpperCase() === computedHash;
  const sealMatchOk =
    !parsed.claimedSeal ||
    parsed.claimedSeal === expectedShortSeal ||
    parsed.claimedSeal === computedHash;
  const amountMatchOk =
    parsed.claimedAmountKes === undefined ||
    Math.round(parsed.claimedAmountKes) === Math.round(matchedReceipt.amountKes);
  const txMatchOk =
    !parsed.claimedTxId || parsed.claimedTxId === matchedReceipt.transactionId;
  const ledgerTxPostedOk = Boolean(
    matchedTransaction && matchedTransaction.status === 'posted'
  );
  const statusValidOk = matchedReceipt.status === 'valid';

  const checks: ReceiptVerificationResult['checks'] = [
    {
      label: 'Official Receipt Record Exists',
      passed: true,
      detail: `${matchedReceipt.receiptNumber} issued to ${matchedReceipt.memberName} on ${matchedReceipt.receiptDate}.`,
    },
    {
      label: 'Receipt Status Active (Not Voided/Reversed)',
      passed: statusValidOk,
      detail: statusValidOk
        ? 'Receipt status is VALID.'
        : 'Receipt has been VOIDED / REVERSED in the group ledger.',
    },
    {
      label: 'Immutable Ledger Transaction Cross-Check',
      passed: ledgerTxPostedOk,
      detail: matchedTransaction
        ? `Ledger tx ${matchedTransaction.id || matchedTransaction.referenceNumber} status: ${matchedTransaction.status.toUpperCase()}.`
        : 'Linked ledger transaction could not be verified as posted.',
    },
    {
      label: 'Cryptographic Tamper Seal (SA-V2)',
      passed: storedHashOk && sealMatchOk,
      detail:
        storedHashOk && sealMatchOk
          ? `Cryptographic seal ${expectedShortSeal} verified cleanly.`
          : `Seal mismatch! Expected ${expectedShortSeal}, presented ${parsed.claimedSeal || matchedReceipt.verificationHash || 'invalid'}.`,
    },
  ];

  if (parsed.claimedAmountKes !== undefined || parsed.claimedTxId) {
    checks.push({
      label: 'QR Payload Field Integrity (Amount & Tx Ref)',
      passed: amountMatchOk && txMatchOk,
      detail:
        amountMatchOk && txMatchOk
          ? `Amount (KES ${matchedReceipt.amountKes}) and Transaction Ref match official ledger.`
          : `TAMPER DETECTED: Presented QR/amount (KES ${parsed.claimedAmountKes ?? '?'}) does not match official KES ${matchedReceipt.amountKes}.`,
    });
  }

  if (!storedHashOk || !sealMatchOk || !amountMatchOk || !txMatchOk) {
    return {
      verdict: 'tampered',
      headline: 'FORGED OR TAMPERED RECEIPT DETECTED',
      summary: `Receipt ${matchedReceipt.receiptNumber} exists in records, but presented seal or QR details do NOT match the immutable ledger. Treat as altered/forged until Treasurer inspects.`,
      matchedReceipt,
      matchedTransaction,
      matchedContribution,
      expectedShortSeal,
      checks,
    };
  }

  if (!statusValidOk || !ledgerTxPostedOk) {
    return {
      verdict: 'voided',
      headline: 'VOIDED / REVERSED RECEIPT',
      summary: `Receipt ${matchedReceipt.receiptNumber} is marked VOIDED or its underlying transaction was reversed. It is no longer valid proof of payment.`,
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
    summary: `Verified against live Success Allies Firestore ledger and cryptographic seal ${expectedShortSeal}.`,
    matchedReceipt,
    matchedTransaction,
    matchedContribution,
    expectedShortSeal,
    checks,
  };
}
