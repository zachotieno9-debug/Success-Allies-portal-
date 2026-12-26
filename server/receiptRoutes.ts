import express, { type Request, type Response } from 'express';
import crypto from 'node:crypto';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { connectCorsMiddleware } from './connectRoutes';

const FIREBASE_PROJECT_ID = 'success-allies-2026-za';

// Ephemeral CSPRNG secret generated strictly in memory if server env secret is not yet configured.
// Production deployments must inject RECEIPT_SIGNING_SECRET via server environment configuration.
const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

export function resolveServerReceiptSigningSecret(): string {
  const configured = (
    process.env.RECEIPT_SIGNING_SECRET ||
    process.env.SESSION_SECRET ||
    ''
  ).trim();
  return configured.length >= 16 ? configured : EPHEMERAL_FALLBACK_SECRET;
}

export function isReceiptSigningSecretConfigured(): boolean {
  const configured = (
    process.env.RECEIPT_SIGNING_SECRET ||
    process.env.SESSION_SECRET ||
    ''
  ).trim();
  return configured.length >= 16;
}

function getAdminApp() {
  const existing = getApps().find((a) => a.name === 'receipt-admin');
  return (
    existing ||
    initializeApp(
      {
        projectId: FIREBASE_PROJECT_ID,
      },
      'receipt-admin'
    )
  );
}

function getAdminDb() {
  try {
    return getFirestore(getAdminApp());
  } catch {
    return null;
  }
}

function getAdminAuth() {
  try {
    return getAuth(getAdminApp());
  } catch {
    return null;
  }
}

export type BackendReceiptStatus = 'valid' | 'voided' | 'revoked';

export interface CanonicalReceiptFields {
  receiptNumber: string;
  transactionId: string;
  memberUid: string;
  memberName: string;
  memberCode: string;
  category: string;
  amountKes: number;
  paymentMethod: string;
  mpesaReference: string;
  receiptDate: string;
  issuedAtEat?: string;
  status: BackendReceiptStatus;
}

export interface StoredBackendReceiptRecord extends CanonicalReceiptFields {
  signature: string;
  shortSeal: string;
  qrPayload: string;
  issuedAt: string;
  issuedByUid: string;
  issuedByName: string;
  revokedAt?: string;
  revokedByUid?: string;
  revocationReason?: string;
}

export interface VerificationCheckItem {
  label: string;
  passed: boolean;
  detail: string;
}

export interface BackendReceiptVerifyResponse {
  verdict: 'authentic' | 'voided' | 'tampered' | 'not_found';
  headline: string;
  summary: string;
  receipt?: StoredBackendReceiptRecord;
  expectedSeal: string;
  checks: VerificationCheckItem[];
  fieldMismatches?: Array<{
    field: string;
    presented: string;
    official: string;
  }>;
}

// Persistent-backed in-memory state when Admin Firestore IAM is absent in local sandbox,
// synchronized with Firestore transactions whenever Admin Firestore is reachable.
let receiptCounter = 184;
const issuedMpesaRefRegistry = new Map<string, string>(); // normalized mpesaRef -> receiptNumber
const issuedReceiptRegistry = new Map<string, StoredBackendReceiptRecord>();

export function normalizeMpesaReference(ref?: string | null): string {
  const clean = (ref || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (!clean || clean === 'NA' || clean === 'NONE' || clean === 'CASH' || clean === 'REF') {
    return '';
  }
  return clean;
}

export function normalizeReceiptStatus(status?: unknown): BackendReceiptStatus {
  if (status === 'voided') return 'voided';
  if (status === 'revoked') return 'revoked';
  return 'valid';
}

export function formatEatDateTimeLabel(isoOrDate?: string): string {
  try {
    const raw = (isoOrDate || '').trim();
    const d = raw && !Number.isNaN(Date.parse(raw)) ? new Date(raw) : new Date();
    const formatted = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Nairobi',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(d);
    return `${formatted} EAT`.replace(/,/g, ' •');
  } catch {
    return `${isoOrDate || new Date().toISOString().slice(0, 10)} • EAT`;
  }
}

export function buildServerCanonicalString(f: CanonicalReceiptFields): string {
  const amountCents = Math.round(Number(f.amountKes || 0) * 100);
  return [
    'SA-HMAC-V2',
    (f.receiptNumber || '').trim().toUpperCase(),
    (f.transactionId || '').trim(),
    (f.memberUid || '').trim(),
    (f.memberName || '').trim().toUpperCase(),
    (f.memberCode || '').trim().toUpperCase(),
    (f.category || '').trim().toUpperCase(),
    String(amountCents),
    (f.paymentMethod || 'M-Pesa').trim().toUpperCase(),
    normalizeMpesaReference(f.mpesaReference),
    (f.receiptDate || '').trim(),
    'valid',
  ].join('|');
}

// Legacy V1 canonical format compatibility for previously issued V1 signatures
export function buildServerCanonicalStringV1(f: CanonicalReceiptFields): string {
  const amountCents = Math.round(Number(f.amountKes || 0) * 100);
  return [
    'SA-HMAC-V1',
    (f.receiptNumber || '').trim().toUpperCase(),
    (f.transactionId || '').trim(),
    (f.memberUid || '').trim(),
    (f.memberName || '').trim(),
    (f.memberCode || '').trim().toUpperCase(),
    (f.category || '').trim(),
    String(amountCents),
    (f.paymentMethod || 'M-Pesa').trim(),
    (f.mpesaReference || '').trim().toUpperCase(),
    (f.receiptDate || '').trim(),
    'valid',
  ].join('|');
}

export function computeReceiptHmacSha256(
  canonicalString: string,
  secret = resolveServerReceiptSigningSecret()
): string {
  return crypto.createHmac('sha256', secret).update(canonicalString).digest('hex').toUpperCase();
}

export function timingSafeHexEquals(a: string, b: string): boolean {
  const ca = (a || '').trim().toUpperCase();
  const cb = (b || '').trim().toUpperCase();
  if (!ca || !cb || ca.length !== cb.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(ca, 'utf8'), Buffer.from(cb, 'utf8'));
  } catch {
    return ca === cb;
  }
}

export function formatShortSeal(signatureHex: string): string {
  const clean = (signatureHex || '').replace(/[^A-Fa-f0-9]/g, '').toUpperCase().slice(0, 12);
  if (clean.length < 12) return `SA2-${clean.padEnd(12, '0')}`;
  return `SA2-${clean.slice(0, 4)}-${clean.slice(4, 8)}-${clean.slice(8, 12)}`;
}

export function buildVerifyUrl(params: {
  origin: string;
  receiptNumber: string;
  shortSeal: string;
  amountKes: number;
  mpesaReference: string;
  transactionId: string;
  memberCode?: string;
  memberName?: string;
  category?: string;
}): string {
  const baseOrigin = (params.origin || `https://${FIREBASE_PROJECT_ID}.web.app`).replace(/\/+$/, '');
  const txRef = (params.mpesaReference || params.transactionId || '').trim();
  const search = new URLSearchParams({
    receipt: params.receiptNumber,
    seal: params.shortSeal,
    amt: String(Math.round(params.amountKes)),
    tx: txRef,
  });
  if (params.memberCode) search.set('mid', params.memberCode);
  if (params.memberName) search.set('member', params.memberName);
  if (params.category) search.set('cat', params.category);
  return `${baseOrigin}/verify?${search.toString()}`;
}

async function fetchUserRoleViaFirestoreRest(uid: string, idToken: string): Promise<{
  status?: string;
  role?: string;
  displayName?: string;
} | null> {
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/users/${encodeURIComponent(
      uid
    )}`;
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
      signal: AbortSignal.timeout(4000),
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as {
      fields?: Record<string, { stringValue?: string }>;
    };
    return {
      status: json.fields?.status?.stringValue,
      role: json.fields?.role?.stringValue,
      displayName: json.fields?.displayName?.stringValue,
    };
  } catch {
    return null;
  }
}

async function fetchReceiptViaFirestoreRest(
  receiptNumber: string,
  idToken?: string
): Promise<StoredBackendReceiptRecord | null> {
  if (!idToken) return null;
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents:runQuery`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'receipts' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'receiptNumber' },
              op: 'EQUAL',
              value: { stringValue: receiptNumber },
            },
          },
          limit: 1,
        },
      }),
      signal: AbortSignal.timeout(4000),
    });
    if (!resp.ok) return null;
    const rows = (await resp.json()) as Array<{
      document?: { fields?: Record<string, { stringValue?: string; doubleValue?: number; integerValue?: string; timestampValue?: string }> };
    }>;
    const docFields = rows.find((r) => r.document?.fields)?.document?.fields;
    if (!docFields) return null;

    const str = (k: string) => docFields[k]?.stringValue || '';
    const num = (k: string) =>
      typeof docFields[k]?.doubleValue === 'number'
        ? Number(docFields[k].doubleValue)
        : docFields[k]?.integerValue
          ? Number(docFields[k].integerValue)
          : 0;

    return {
      receiptNumber: str('receiptNumber'),
      transactionId: str('transactionId'),
      memberUid: str('memberUid'),
      memberName: str('memberName'),
      memberCode: str('memberCode'),
      category: str('category'),
      amountKes: num('amountKes'),
      paymentMethod: str('paymentMethod') || 'M-Pesa',
      mpesaReference: str('mpesaReference'),
      receiptDate: str('receiptDate'),
      issuedAtEat: str('issuedAtEat') || formatEatDateTimeLabel(docFields.createdAt?.timestampValue || str('receiptDate')),
      status: normalizeReceiptStatus(str('status')),
      signature: str('signature'),
      shortSeal: formatShortSeal(str('signature') || str('verificationHash')),
      qrPayload: str('qrPayload'),
      issuedAt: docFields.createdAt?.timestampValue || '',
      issuedByUid: str('issuedByUid'),
      issuedByName: str('issuedByName'),
      revokedByUid: str('revokedByUid') || undefined,
      revocationReason: str('revocationReason') || undefined,
      revokedAt: str('revokedAtIso') || undefined,
    };
  } catch {
    return null;
  }
}

async function allocateCounterAndMpesaLockViaFirestoreRest(params: {
  year: number;
  officerUid: string;
  cleanMpesa: string;
  isExemptDemoRef: boolean;
  memberUid: string;
  amountKes: number;
  idToken: string;
}): Promise<{ receiptNumber: string; duplicateReceiptNumber?: string } | null> {
  const docBase = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents`;
  const authHeaders = {
    Authorization: `Bearer ${params.idToken}`,
    'Content-Type': 'application/json',
  };

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      if (params.cleanMpesa && !params.isExemptDemoRef) {
        const lockUrl = `${docBase}/mpesaReceiptLocks/${encodeURIComponent(params.cleanMpesa)}`;
        const lockResp = await fetch(lockUrl, {
          headers: { Authorization: `Bearer ${params.idToken}` },
          signal: AbortSignal.timeout(3500),
        });
        if (lockResp.ok) {
          const lockJson = (await lockResp.json()) as {
            fields?: { receiptNumber?: { stringValue?: string } };
          };
          return {
            receiptNumber: '',
            duplicateReceiptNumber: lockJson.fields?.receiptNumber?.stringValue || 'EXISTING',
          };
        }
      }

      const counterUrl = `${docBase}/receiptCounters/global`;
      const counterResp = await fetch(counterUrl, {
        headers: { Authorization: `Bearer ${params.idToken}` },
        signal: AbortSignal.timeout(3500),
      });

      let currentSeq = Math.max(184, receiptCounter);
      let counterPrecondition: { exists?: boolean; updateTime?: string } = { exists: false };

      if (counterResp.ok) {
        const cJson = (await counterResp.json()) as {
          updateTime?: string;
          fields?: { lastSequence?: { integerValue?: string; doubleValue?: number } };
        };
        const persistedSeq = Number(
          cJson.fields?.lastSequence?.integerValue ?? cJson.fields?.lastSequence?.doubleValue ?? 184
        );
        currentSeq = Math.max(184, Number.isFinite(persistedSeq) ? persistedSeq : 184, receiptCounter);
        if (cJson.updateTime) {
          counterPrecondition = { updateTime: cJson.updateTime };
        }
      } else if (counterResp.status !== 404) {
        return null;
      }

      const nextSeq = currentSeq + 1;
      const nextReceiptNumber = `SA-${params.year}-${String(nextSeq).padStart(6, '0')}`;
      const docPrefix = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents`;

      const writes: Array<Record<string, unknown>> = [
        {
          update: {
            name: `${docPrefix}/receiptCounters/global`,
            fields: {
              lastSequence: { integerValue: String(nextSeq) },
              lastReceiptNumber: { stringValue: nextReceiptNumber },
              updatedByUid: { stringValue: params.officerUid },
            },
          },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
          currentDocument: counterPrecondition,
        },
      ];

      if (params.cleanMpesa && !params.isExemptDemoRef) {
        writes.push({
          update: {
            name: `${docPrefix}/mpesaReceiptLocks/${params.cleanMpesa}`,
            fields: {
              mpesaReference: { stringValue: params.cleanMpesa },
              receiptNumber: { stringValue: nextReceiptNumber },
              memberUid: { stringValue: params.memberUid },
              amountKes: { doubleValue: Math.round(params.amountKes * 100) / 100 },
              issuedByUid: { stringValue: params.officerUid },
            },
          },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          currentDocument: { exists: false },
        });
      }

      const commitResp = await fetch(`${docBase}:commit`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ writes }),
        signal: AbortSignal.timeout(4000),
      });

      if (commitResp.ok) {
        receiptCounter = Math.max(receiptCounter, nextSeq);
        return { receiptNumber: nextReceiptNumber };
      }

      if (commitResp.status === 409) {
        // Re-check M-Pesa lock first in case the conflict was a concurrent duplicate M-Pesa commit
        if (params.cleanMpesa && !params.isExemptDemoRef) {
          const recheck = await fetch(
            `${docBase}/mpesaReceiptLocks/${encodeURIComponent(params.cleanMpesa)}`,
            {
              headers: { Authorization: `Bearer ${params.idToken}` },
              signal: AbortSignal.timeout(2500),
            }
          );
          if (recheck.ok) {
            const lockJson = (await recheck.json()) as {
              fields?: { receiptNumber?: { stringValue?: string } };
            };
            return {
              receiptNumber: '',
              duplicateReceiptNumber: lockJson.fields?.receiptNumber?.stringValue || 'EXISTING',
            };
          }
        }
        continue;
      }

      return null;
    } catch {
      return null;
    }
  }

  return null;
}

async function authorizeFinanceOfficer(req: Request, res: Response): Promise<{
  uid: string;
  role: string;
  displayName: string;
  idToken: string;
} | null> {
  const authHeader = req.header('authorization') || '';
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!idToken) {
    res.status(401).json({ error: 'Authentication required. Sign in with an approved Finance Officer account.' });
    return null;
  }

  const adminAuth = getAdminAuth();
  if (!adminAuth) {
    res.status(503).json({ error: 'Firebase Auth verifier unavailable on server.' });
    return null;
  }

  let decoded: { uid: string; email_verified?: boolean; name?: string; role?: string };
  try {
    decoded = await adminAuth.verifyIdToken(idToken);
  } catch {
    res.status(401).json({ error: 'Invalid or expired Firebase authentication token.' });
    return null;
  }

  if (decoded.email_verified !== true) {
    res.status(403).json({ error: 'Verified email required before issuing or managing official receipts.' });
    return null;
  }

  let userData: { status?: string; role?: string; displayName?: string } | null = null;
  const db = getAdminDb();
  if (db) {
    try {
      const snap = await db.collection('users').doc(decoded.uid).get();
      if (snap.exists) {
        const d = snap.data() as { status?: string; role?: string; displayName?: string };
        userData = d;
      }
    } catch {
      // Fallback to caller-token Firestore REST lookup when container lacks Admin IAM
    }
  }

  if (!userData) {
    userData = await fetchUserRoleViaFirestoreRest(decoded.uid, idToken);
  }

  if (!userData) {
    res.status(403).json({ error: 'Unable to verify officer account permissions.' });
    return null;
  }

  const allowedRoles = new Set(['treasurer', 'assistant_treasurer', 'chairperson', 'admin']);
  if (userData.status !== 'approved' || !allowedRoles.has(userData.role || '')) {
    res.status(403).json({
      error: 'Forbidden: Only approved Finance Officers (Treasurer, Assistant Treasurer, Chairperson, or Admin) may perform this receipt operation.',
    });
    return null;
  }

  return {
    uid: decoded.uid,
    role: userData.role || 'treasurer',
    displayName: userData.displayName || decoded.name || 'Success Allies Officer',
    idToken,
  };
}

export function verifyBackendReceiptRecord(params: {
  record: StoredBackendReceiptRecord;
  claimedSeal?: string;
  claimedAmountKes?: number;
  claimedTxId?: string;
  claimedMemberName?: string;
  claimedMemberCode?: string;
  claimedCategory?: string;
  secret?: string;
}): BackendReceiptVerifyResponse {
  const { record } = params;
  const secret = params.secret || resolveServerReceiptSigningSecret();

  // Compute expected HMAC-SHA256 for V2 and check V1 backwards-compatibility if legacy V1 record
  const canonicalV2 = buildServerCanonicalString(record);
  const expectedSigV2 = computeReceiptHmacSha256(canonicalV2, secret);
  const expectedSealV2 = formatShortSeal(expectedSigV2);

  const canonicalV1 = buildServerCanonicalStringV1(record);
  const expectedSigV1 = computeReceiptHmacSha256(canonicalV1, secret);
  const expectedSealV1 = formatShortSeal(expectedSigV1);

  const storedSig = (record.signature || '').trim().toUpperCase();
  const hasStoredSignature = storedSig.length >= 16;

  // Reject missing/empty signatures and reject mismatches (no silent pass!)
  const signatureMatchesV2 = hasStoredSignature && timingSafeHexEquals(storedSig, expectedSigV2);
  const signatureMatchesV1 = hasStoredSignature && timingSafeHexEquals(storedSig, expectedSigV1);
  const signatureValid = signatureMatchesV2 || signatureMatchesV1;

  const activeSeal = signatureMatchesV1 && !signatureMatchesV2 ? expectedSealV1 : expectedSealV2;
  const activeSignature = signatureMatchesV1 && !signatureMatchesV2 ? expectedSigV1 : expectedSigV2;

  const qSeal = (params.claimedSeal || '').trim().toUpperCase();
  const sealMatches =
    !qSeal ||
    qSeal === activeSeal ||
    qSeal === expectedSealV2 ||
    timingSafeHexEquals(qSeal, activeSignature);

  const amountMatches =
    params.claimedAmountKes === undefined ||
    Number.isNaN(params.claimedAmountKes) ||
    Math.round(params.claimedAmountKes * 100) === Math.round(Number(record.amountKes) * 100);

  const qTx = (params.claimedTxId || '').trim().toUpperCase();
  const officialMpesa = normalizeMpesaReference(record.mpesaReference);
  const officialTxId = (record.transactionId || '').trim().toUpperCase();
  const txMatches =
    !qTx ||
    qTx === officialTxId ||
    (Boolean(officialMpesa) && qTx === officialMpesa);

  const qMemberName = (params.claimedMemberName || '').trim().toUpperCase();
  const memberNameMatches =
    !qMemberName || qMemberName === (record.memberName || '').trim().toUpperCase();

  const qMemberCode = (params.claimedMemberCode || '').trim().toUpperCase();
  const memberCodeMatches =
    !qMemberCode || qMemberCode === (record.memberCode || '').trim().toUpperCase();

  const qCategory = (params.claimedCategory || '').trim().toUpperCase();
  const categoryMatches =
    !qCategory || qCategory === (record.category || '').trim().toUpperCase();

  const statusActive = record.status === 'valid';

  const fieldMismatches: Array<{ field: string; presented: string; official: string }> = [];
  if (!amountMatches) {
    fieldMismatches.push({
      field: 'Amount (KES)',
      presented: `KES ${params.claimedAmountKes}`,
      official: `KES ${record.amountKes}`,
    });
  }
  if (!memberNameMatches) {
    fieldMismatches.push({
      field: 'Member Name',
      presented: params.claimedMemberName || '',
      official: record.memberName,
    });
  }
  if (!memberCodeMatches) {
    fieldMismatches.push({
      field: 'Member ID',
      presented: params.claimedMemberCode || '',
      official: record.memberCode,
    });
  }
  if (!categoryMatches) {
    fieldMismatches.push({
      field: 'Payment Category',
      presented: params.claimedCategory || '',
      official: record.category,
    });
  }
  if (!txMatches) {
    fieldMismatches.push({
      field: 'M-Pesa / Transaction Ref',
      presented: params.claimedTxId || '',
      official: record.mpesaReference || record.transactionId,
    });
  }

  const checks: VerificationCheckItem[] = [
    {
      label: 'Receipt Exists in Official Ledger',
      passed: true,
      detail: `Found receipt ${record.receiptNumber} issued to ${record.memberName} (${record.memberCode || record.memberUid}).`,
    },
    {
      label: 'Backend HMAC-SHA256 Cryptographic Signature',
      passed: signatureValid && sealMatches,
      detail: !hasStoredSignature
        ? 'MISSING SIGNATURE: Receipt lacks a valid server HMAC-SHA256 cryptographic signature.'
        : signatureValid && sealMatches
          ? `Cryptographic seal ${activeSeal} verified cleanly against server secret.`
          : `SIGNATURE MISMATCH: Tampered fields or invalid cryptographic signature detected for ${record.receiptNumber}.`,
    },
    {
      label: 'Payment Confirmed & Not Revoked / Reversed',
      passed: statusActive,
      detail: statusActive
        ? 'Payment confirmed and receipt status is VALID.'
        : record.status === 'revoked'
          ? `Receipt REVOKED (${record.revocationReason || 'Revoked by Finance Officer'}).`
          : 'Receipt has been VOIDED / REVERSED in the official ledger.',
    },
    {
      label: 'Member Identity Match (Name & Member ID)',
      passed: memberNameMatches && memberCodeMatches,
      detail:
        memberNameMatches && memberCodeMatches
          ? `Member verified: ${record.memberName}${record.memberCode ? ` (${record.memberCode})` : ''}.`
          : `MEMBER MISMATCH: Presented details do not match official member ${record.memberName} (${record.memberCode}).`,
    },
    {
      label: 'Payment Amount & Category Integrity',
      passed: amountMatches && categoryMatches,
      detail:
        amountMatches && categoryMatches
          ? `Amount KES ${record.amountKes.toFixed(2)} for ${record.category} verified.`
          : `ALTERED PAYMENT DETAILS: Presented values conflict with ledger record (KES ${record.amountKes.toFixed(2)} · ${record.category}).`,
    },
    {
      label: 'M-Pesa / Transaction Reference Integrity',
      passed: txMatches,
      detail: txMatches
        ? `Reference ${record.mpesaReference || record.transactionId} confirmed.`
        : `REFERENCE MISMATCH: Presented reference "${params.claimedTxId}" does not match "${record.mpesaReference || record.transactionId}".`,
    },
  ];

  const isTampered =
    !signatureValid ||
    !sealMatches ||
    !amountMatches ||
    !txMatches ||
    !memberNameMatches ||
    !memberCodeMatches ||
    !categoryMatches;
  const isInactive = record.status === 'voided' || record.status === 'revoked';

  const verdict = isTampered ? 'tampered' : isInactive ? 'voided' : 'authentic';
  const headline =
    verdict === 'tampered'
      ? 'INVALID RECEIPT — FORGED OR ALTERED RECEIPT'
      : record.status === 'revoked'
        ? 'REVOKED RECEIPT — NO LONGER VALID'
        : verdict === 'voided'
          ? 'VOIDED / REVERSED RECEIPT — NOT VALID'
          : 'OFFICIALLY VERIFIED PAYMENT RECEIPT';

  const summary =
    verdict === 'tampered'
      ? 'Receipt information or digital signature failed verification against the authoritative server record. Suspect tampering or counterfeit.'
      : verdict === 'voided'
        ? `Receipt ${record.receiptNumber} was ${record.status === 'revoked' ? 'revoked' : 'voided/reversed'} in the official ledger. Do NOT accept as valid proof of payment.`
        : `Cryptographically verified against the official Success Allies ledger with server HMAC seal ${activeSeal}.`;

  return {
    verdict,
    headline,
    summary,
    receipt: record,
    expectedSeal: activeSeal,
    checks,
    fieldMismatches: fieldMismatches.length > 0 ? fieldMismatches : undefined,
  };
}

export function resetInMemoryReceiptRegistriesForTest() {
  receiptCounter = 184;
  issuedMpesaRefRegistry.clear();
  issuedReceiptRegistry.clear();
}

export function createReceiptRouter() {
  const router = express.Router();
  router.use(connectCorsMiddleware);
  router.use(express.json({ limit: '1mb' }));

  // Issue a new permanent unique receipt number with atomic duplicate prevention and HMAC-SHA256 signature
  router.post('/issue', async (req: Request, res: Response) => {
    try {
      const officer = await authorizeFinanceOfficer(req, res);
      if (!officer) return;

      const body = req.body || {};
      const {
        transactionId = '',
        memberUid = '',
        memberName = 'Success Allies Member',
        memberCode = '',
        category = 'Weekly Contribution',
        amountKes = 0,
        paymentMethod = 'M-Pesa',
        mpesaReference = '',
        receiptDate = new Date().toISOString().slice(0, 10),
        paymentConfirmed = true,
      } = body;

      if (paymentConfirmed === false) {
        res.status(400).json({
          error: 'PENDING_PAYMENT_BLOCKED: Confirmed payment receipts can only be issued after payment confirmation.',
        });
        return;
      }

      const numAmount = Number(amountKes);
      if (Number.isNaN(numAmount) || numAmount <= 0) {
        res.status(400).json({ error: 'Valid positive amount in KES is required.' });
        return;
      }

      if (!String(memberUid || '').trim()) {
        res.status(400).json({ error: 'memberUid is required.' });
        return;
      }

      const cleanMpesa = normalizeMpesaReference(mpesaReference);
      const isExemptDemoRef = cleanMpesa.startsWith('DEMO');
      const year = new Date().getFullYear();

      const host = req.get('host') || `${FIREBASE_PROJECT_ID}.web.app`;
      const protocol = req.protocol === 'https' || host.includes('web.app') || host.includes('run.app') ? 'https' : 'http';
      const origin = `${protocol}://${host}`;
      const issuedAtIso = new Date().toISOString();
      const issuedAtEat = formatEatDateTimeLabel(issuedAtIso);

      let receiptNumber = '';
      let signature = '';
      let shortSeal = '';
      let qrPayload = '';
      let canonicalData: CanonicalReceiptFields | null = null;

      // Attempt atomic Firestore counter + M-Pesa lock transaction when Admin Firestore IAM is active
      const db = getAdminDb();
      let handledByFirestoreAdmin = false;

      if (db) {
        try {
          await db.runTransaction(async (tx) => {
            if (cleanMpesa && !isExemptDemoRef) {
              const lockRef = db.collection('mpesaReceiptLocks').doc(cleanMpesa);
              const lockSnap = await tx.get(lockRef);
              if (lockSnap.exists) {
                const lockData = lockSnap.data() as { receiptNumber?: string };
                const conflictErr = new Error(
                  `DUPLICATE_MPESA_TRANSACTION: Reference ${cleanMpesa} already issued receipt ${lockData.receiptNumber || 'EXISTING'}.`
                ) as Error & { statusCode?: number; existingReceiptNumber?: string };
                conflictErr.statusCode = 409;
                conflictErr.existingReceiptNumber = lockData.receiptNumber;
                throw conflictErr;
              }
            }

            const counterRef = db.collection('receiptCounters').doc('global');
            const counterSnap = await tx.get(counterRef);
            const currentSeq = counterSnap.exists
              ? Math.max(184, Number((counterSnap.data() as { lastSequence?: number }).lastSequence || 184))
              : Math.max(184, receiptCounter);
            const nextSeq = currentSeq + 1;
            receiptCounter = nextSeq;
            receiptNumber = `SA-${year}-${String(nextSeq).padStart(6, '0')}`;

            canonicalData = {
              receiptNumber,
              transactionId: String(transactionId || `TX-${Date.now()}`).slice(0, 128),
              memberUid: String(memberUid).slice(0, 128),
              memberName: String(memberName).trim().slice(0, 80) || 'Success Allies Member',
              memberCode: String(memberCode || 'SA-MEM-000').trim().slice(0, 40),
              category: String(category).trim().slice(0, 60) || 'Weekly Contribution',
              amountKes: Math.round(numAmount * 100) / 100,
              paymentMethod: String(paymentMethod || 'M-Pesa').trim().slice(0, 40),
              mpesaReference: cleanMpesa,
              receiptDate: String(receiptDate).slice(0, 30),
              issuedAtEat,
              status: 'valid',
            };

            const canonicalString = buildServerCanonicalString(canonicalData);
            signature = computeReceiptHmacSha256(canonicalString);
            shortSeal = formatShortSeal(signature);
            qrPayload = buildVerifyUrl({
              origin,
              receiptNumber,
              shortSeal,
              amountKes: canonicalData.amountKes,
              mpesaReference: cleanMpesa,
              transactionId: canonicalData.transactionId,
              memberCode: canonicalData.memberCode,
              memberName: canonicalData.memberName,
              category: canonicalData.category,
            });

            tx.set(
              counterRef,
              {
                lastSequence: nextSeq,
                lastReceiptNumber: receiptNumber,
                updatedAt: FieldValue.serverTimestamp(),
              },
              { merge: true }
            );

            if (cleanMpesa && !isExemptDemoRef) {
              tx.set(db.collection('mpesaReceiptLocks').doc(cleanMpesa), {
                mpesaReference: cleanMpesa,
                receiptNumber,
                memberUid: canonicalData.memberUid,
                amountKes: canonicalData.amountKes,
                issuedByUid: officer.uid,
                createdAt: FieldValue.serverTimestamp(),
              });
            }
          });
          handledByFirestoreAdmin = true;
        } catch (adminErr) {
          const typed = adminErr as { statusCode?: number; existingReceiptNumber?: string; message?: string };
          if (typed.statusCode === 409) {
            res.status(409).json({
              error: typed.message,
              existingReceiptNumber: typed.existingReceiptNumber,
            });
            return;
          }
          // Non-conflict error (e.g. missing local IAM credentials): fall back to atomic in-memory lock
          // while client Firestore transaction enforces mpesaReceiptLocks/{cleanMpesa}
        }
      }

      if (!handledByFirestoreAdmin) {
        if (cleanMpesa && !isExemptDemoRef) {
          const existingReceipt = issuedMpesaRefRegistry.get(cleanMpesa);
          if (existingReceipt) {
            res.status(409).json({
              error: `DUPLICATE_MPESA_TRANSACTION: One confirmed M-Pesa transaction cannot generate multiple receipts. Reference ${cleanMpesa} was already assigned to receipt ${existingReceipt}.`,
              existingReceiptNumber: existingReceipt,
            });
            return;
          }
        }

        const restAllocated = await allocateCounterAndMpesaLockViaFirestoreRest({
          year,
          officerUid: officer.uid,
          cleanMpesa,
          isExemptDemoRef,
          memberUid: String(memberUid).slice(0, 128),
          amountKes: numAmount,
          idToken: officer.idToken,
        });

        if (restAllocated?.duplicateReceiptNumber) {
          res.status(409).json({
            error: `DUPLICATE_MPESA_TRANSACTION: Reference ${cleanMpesa} already issued receipt ${restAllocated.duplicateReceiptNumber}.`,
            existingReceiptNumber: restAllocated.duplicateReceiptNumber,
          });
          return;
        }

        if (restAllocated?.receiptNumber) {
          receiptNumber = restAllocated.receiptNumber;
        } else {
          receiptCounter += 1;
          receiptNumber = `SA-${year}-${String(receiptCounter).padStart(6, '0')}`;
        }

        canonicalData = {
          receiptNumber,
          transactionId: String(transactionId || `TX-${Date.now()}`).slice(0, 128),
          memberUid: String(memberUid).slice(0, 128),
          memberName: String(memberName).trim().slice(0, 80) || 'Success Allies Member',
          memberCode: String(memberCode || 'SA-MEM-000').trim().slice(0, 40),
          category: String(category).trim().slice(0, 60) || 'Weekly Contribution',
          amountKes: Math.round(numAmount * 100) / 100,
          paymentMethod: String(paymentMethod || 'M-Pesa').trim().slice(0, 40),
          mpesaReference: cleanMpesa,
          receiptDate: String(receiptDate).slice(0, 30),
          issuedAtEat,
          status: 'valid',
        };

        const canonicalString = buildServerCanonicalString(canonicalData);
        signature = computeReceiptHmacSha256(canonicalString);
        shortSeal = formatShortSeal(signature);
        qrPayload = buildVerifyUrl({
          origin,
          receiptNumber,
          shortSeal,
          amountKes: canonicalData.amountKes,
          mpesaReference: cleanMpesa,
          transactionId: canonicalData.transactionId,
          memberCode: canonicalData.memberCode,
          memberName: canonicalData.memberName,
          category: canonicalData.category,
        });
      }

      if (!canonicalData) {
        res.status(500).json({ error: 'Receipt canonical payload could not be constructed.' });
        return;
      }

      const storedRecord: StoredBackendReceiptRecord = {
        ...canonicalData,
        signature,
        shortSeal,
        qrPayload,
        issuedAt: issuedAtIso,
        issuedByUid: officer.uid,
        issuedByName: officer.displayName,
      };

      if (cleanMpesa && !isExemptDemoRef) {
        issuedMpesaRefRegistry.set(cleanMpesa, receiptNumber);
      }
      issuedReceiptRegistry.set(receiptNumber, storedRecord);

      res.status(201).json({
        success: true,
        receiptNumber,
        signature,
        shortSeal,
        qrPayload,
        issuedAtEat,
        signingMode: isReceiptSigningSecretConfigured() ? 'env-hmac-sha256' : 'ephemeral-hmac-sha256',
        receipt: storedRecord,
      });
    } catch (err) {
      console.error('[Receipt Issue Error]', err);
      res.status(500).json({ error: 'Failed to issue digital receipt.' });
    }
  });

  // Authoritative backend HMAC signing endpoint (authenticated Finance Officer only)
  router.post('/sign', async (req: Request, res: Response) => {
    try {
      const officer = await authorizeFinanceOfficer(req, res);
      if (!officer) return;

      const body = req.body || {};
      const canonicalData: CanonicalReceiptFields = {
        receiptNumber: String(body.receiptNumber || '').trim().toUpperCase(),
        transactionId: String(body.transactionId || '').trim(),
        memberUid: String(body.memberUid || '').trim(),
        memberName: String(body.memberName || '').trim(),
        memberCode: String(body.memberCode || '').trim().toUpperCase(),
        category: String(body.category || '').trim(),
        amountKes: Number(body.amountKes || 0),
        paymentMethod: String(body.paymentMethod || 'M-Pesa').trim(),
        mpesaReference: normalizeMpesaReference(body.mpesaReference),
        receiptDate: String(body.receiptDate || '').trim(),
        status: normalizeReceiptStatus(body.status),
      };

      if (!canonicalData.receiptNumber || canonicalData.amountKes <= 0) {
        res.status(400).json({ error: 'receiptNumber and positive amountKes are required.' });
        return;
      }

      const canonicalString = buildServerCanonicalString(canonicalData);
      const signature = computeReceiptHmacSha256(canonicalString);
      const shortSeal = formatShortSeal(signature);

      const host = req.get('host') || `${FIREBASE_PROJECT_ID}.web.app`;
      const protocol = req.protocol === 'https' || host.includes('web.app') || host.includes('run.app') ? 'https' : 'http';
      const qrPayload = buildVerifyUrl({
        origin: `${protocol}://${host}`,
        receiptNumber: canonicalData.receiptNumber,
        shortSeal,
        amountKes: canonicalData.amountKes,
        mpesaReference: canonicalData.mpesaReference,
        transactionId: canonicalData.transactionId,
        memberCode: canonicalData.memberCode,
        memberName: canonicalData.memberName,
        category: canonicalData.category,
      });

      const stored: StoredBackendReceiptRecord = {
        ...canonicalData,
        issuedAtEat: formatEatDateTimeLabel(canonicalData.receiptDate),
        signature,
        shortSeal,
        qrPayload,
        issuedAt: new Date().toISOString(),
        issuedByUid: officer.uid,
        issuedByName: officer.displayName,
      };
      issuedReceiptRegistry.set(canonicalData.receiptNumber, stored);
      if (canonicalData.mpesaReference) {
        issuedMpesaRefRegistry.set(canonicalData.mpesaReference, canonicalData.receiptNumber);
      }

      res.json({
        success: true,
        receiptNumber: canonicalData.receiptNumber,
        signature,
        shortSeal,
        qrPayload,
      });
    } catch (err) {
      console.error('[Receipt Sign Error]', err);
      res.status(500).json({ error: 'Failed to sign receipt.' });
    }
  });

  // Revoke / void status sync endpoint (preserves original immutable receipt fields, updates registry)
  router.post('/revoke', async (req: Request, res: Response) => {
    try {
      const officer = await authorizeFinanceOfficer(req, res);
      if (!officer) return;

      const receiptNumber = String(req.body?.receiptNumber || '').trim().toUpperCase();
      const reason = String(req.body?.reason || 'Reversed or revoked by Finance Officer').trim().slice(0, 240);
      const nextStatus: 'voided' | 'revoked' = req.body?.status === 'voided' ? 'voided' : 'revoked';
      if (!receiptNumber) {
        res.status(400).json({ error: 'receiptNumber is required.' });
        return;
      }

      const existing = issuedReceiptRegistry.get(receiptNumber);
      if (existing) {
        issuedReceiptRegistry.set(receiptNumber, {
          ...existing,
          status: nextStatus,
          revokedAt: new Date().toISOString(),
          revokedByUid: officer.uid,
          revocationReason: reason,
        });
      }

      res.json({ success: true, receiptNumber, status: nextStatus });
    } catch (err) {
      console.error('[Receipt Revoke Error]', err);
      res.status(500).json({ error: 'Failed to update server receipt revocation status.' });
    }
  });

  // Public & Treasurer live verification endpoint
  router.get('/verify', async (req: Request, res: Response) => {
    try {
      const qReceiptNumber = String(req.query.receipt || req.query.verifyReceipt || req.query.receiptNumber || '')
        .trim()
        .toUpperCase();
      const qClaimedSeal = String(req.query.seal || '').trim().toUpperCase();
      const qClaimedAmt = req.query.amt !== undefined && req.query.amt !== '' ? Number(req.query.amt) : undefined;
      const qClaimedTx = String(req.query.tx || '').trim().toUpperCase();
      const qClaimedMember = String(req.query.member || req.query.name || '').trim();
      const qClaimedMid = String(req.query.mid || '').trim().toUpperCase();
      const qClaimedCat = String(req.query.cat || '').trim();

      if (!qReceiptNumber) {
        res.status(400).json({
          verdict: 'not_found',
          headline: 'Receipt Number Required',
          summary: 'Please provide a valid receipt number (e.g. SA-2026-000185) or scan an official QR code.',
          expectedSeal: '',
          checks: [],
        });
        return;
      }

      let record: StoredBackendReceiptRecord | undefined = issuedReceiptRegistry.get(qReceiptNumber);

      // Lookup in authoritative Firestore ledger
      const db = getAdminDb();
      if (db) {
        try {
          const snap = await db.collection('receipts').where('receiptNumber', '==', qReceiptNumber).limit(1).get();
          if (!snap.empty) {
            const d = snap.docs[0].data();
            record = {
              receiptNumber: d.receiptNumber,
              transactionId: d.transactionId || '',
              memberUid: d.memberUid || '',
              memberName: d.memberName || '',
              memberCode: d.memberCode || '',
              category: d.category || '',
              amountKes: Number(d.amountKes || 0),
              paymentMethod: d.paymentMethod || 'M-Pesa',
              mpesaReference: d.mpesaReference || '',
              receiptDate: d.receiptDate || '',
              issuedAtEat: d.issuedAtEat || formatEatDateTimeLabel(d.createdAt?.toDate?.()?.toISOString?.() || d.receiptDate),
              status: normalizeReceiptStatus(d.status),
              signature: d.signature || '',
              shortSeal: formatShortSeal(d.signature || d.verificationHash || ''),
              qrPayload: d.qrPayload || '',
              issuedAt: d.createdAt?.toDate?.()?.toISOString?.() || '',
              issuedByUid: d.issuedByUid || '',
              issuedByName: d.issuedByName || '',
              revokedByUid: d.revokedByUid || undefined,
              revocationReason: d.revocationReason || undefined,
              revokedAt: d.revokedAtIso || undefined,
            };
          }
        } catch {
          // Fall back to authenticated REST query if caller supplied a Firebase ID token
        }
      }

      if (!record) {
        const authHeader = req.header('authorization') || '';
        const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
        if (idToken) {
          const restRecord = await fetchReceiptViaFirestoreRest(qReceiptNumber, idToken);
          if (restRecord) record = restRecord;
        }
      }

      if (!record) {
        res.status(404).json({
          verdict: 'not_found',
          headline: 'INVALID RECEIPT — RECEIPT IS NOT VALID',
          summary: `Invalid receipt: Receipt "${qReceiptNumber}" does not exist in the official Success Allies database. Do NOT accept unverified screenshots or altered receipts.`,
          expectedSeal: '',
          checks: [
            {
              label: 'Official Database Ledger Check',
              passed: false,
              detail: `Receipt "${qReceiptNumber}" was never issued by Success Allies.`,
            },
          ],
        });
        return;
      }

      const response = verifyBackendReceiptRecord({
        record,
        claimedSeal: qClaimedSeal,
        claimedAmountKes: qClaimedAmt,
        claimedTxId: qClaimedTx,
        claimedMemberName: qClaimedMember,
        claimedMemberCode: qClaimedMid,
        claimedCategory: qClaimedCat,
      });

      res.json(response);
    } catch (err) {
      console.error('[Receipt Verify Error]', err);
      res.status(500).json({ error: 'Failed to verify receipt.' });
    }
  });

  return router;
}
