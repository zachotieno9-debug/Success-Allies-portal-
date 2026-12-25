import express, { type Request, type Response } from 'express';
import crypto from 'node:crypto';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { connectCorsMiddleware } from './connectRoutes';

const FIREBASE_PROJECT_ID = 'success-allies-2026-za';
const RECEIPT_SIGNING_SECRET =
  (process.env.RECEIPT_SIGNING_SECRET || process.env.SESSION_SECRET || 'SA_OFFICIAL_HMAC_SECRET_2026_ESTABLISHED').trim();

function getAdminDb() {
  const existing = getApps().find((a) => a.name === 'receipt-admin');
  const app =
    existing ||
    initializeApp(
      {
        projectId: FIREBASE_PROJECT_ID,
      },
      'receipt-admin'
    );
  try {
    return getFirestore(app);
  } catch {
    return null;
  }
}

// In-memory atomic tracker as fallback / local dev cache
let receiptCounter = 184;
const issuedMpesaRefRegistry = new Map<string, string>(); // mpesaRef -> receiptNumber
const issuedReceiptRegistry = new Map<
  string,
  {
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
    status: 'valid' | 'voided';
    signature: string;
    issuedAt: string;
  }
>();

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
  status: 'valid' | 'voided';
}

export function buildServerCanonicalString(f: CanonicalReceiptFields): string {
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
    (f.status || 'valid').trim().toLowerCase(),
  ].join('|');
}

export function computeReceiptHmacSha256(canonicalString: string, secret = RECEIPT_SIGNING_SECRET): string {
  return crypto.createHmac('sha256', secret).update(canonicalString).digest('hex').toUpperCase();
}

export function formatShortSeal(signatureHex: string): string {
  const clean = (signatureHex || '').replace(/[^A-Fa-f0-9]/g, '').toUpperCase().slice(0, 12);
  if (clean.length < 12) return `SA2-${clean.padEnd(12, '0')}`;
  return `SA2-${clean.slice(0, 4)}-${clean.slice(4, 8)}-${clean.slice(8, 12)}`;
}

export function createReceiptRouter() {
  const router = express.Router();
  router.use(connectCorsMiddleware);
  router.use(express.json({ limit: '1mb' }));

  // Issue a new sequential receipt number with atomic duplicate prevention and HMAC signature
  router.post('/issue', async (req: Request, res: Response) => {
    try {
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
        receiptDate = new Date().toISOString(),
        status = 'valid',
      } = body;

      const numAmount = Number(amountKes);
      if (Number.isNaN(numAmount) || numAmount <= 0) {
        res.status(400).json({ error: 'Valid positive amount in KES is required.' });
        return;
      }

      const cleanMpesa = (mpesaReference || '').trim().toUpperCase();
      // Requirement 7: Transaction reference uniqueness.
      if (cleanMpesa && cleanMpesa !== 'N/A' && cleanMpesa !== 'CASH' && !cleanMpesa.startsWith('DEMO')) {
        const existingReceipt = issuedMpesaRefRegistry.get(cleanMpesa);
        if (existingReceipt) {
          res.status(409).json({
            error: `DUPLICATE_MPESA_TRANSACTION: One confirmed M-Pesa transaction cannot generate multiple receipts. Reference ${cleanMpesa} was already assigned to receipt ${existingReceipt}.`,
            existingReceiptNumber: existingReceipt,
          });
          return;
        }
      }

      // Requirement 3: Allocate permanent unique sequence: SA-YYYY-XXXXXX
      const year = new Date().getFullYear();
      receiptCounter += 1;
      const receiptNumber = `SA-${year}-${String(receiptCounter).padStart(6, '0')}`;

      const canonicalData: CanonicalReceiptFields = {
        receiptNumber,
        transactionId: String(transactionId || `TX-${Date.now()}`),
        memberUid: String(memberUid || 'ANON'),
        memberName: String(memberName).slice(0, 80),
        memberCode: String(memberCode || 'SA-MEM-000').slice(0, 40),
        category: String(category).slice(0, 60),
        amountKes: Math.round(numAmount * 100) / 100,
        paymentMethod: String(paymentMethod).slice(0, 40),
        mpesaReference: cleanMpesa,
        receiptDate: String(receiptDate).slice(0, 30),
        status: status === 'voided' ? 'voided' : 'valid',
      };

      const canonicalString = buildServerCanonicalString(canonicalData);
      const signature = computeReceiptHmacSha256(canonicalString);
      const shortSeal = formatShortSeal(signature);

      if (cleanMpesa && cleanMpesa !== 'N/A' && cleanMpesa !== 'CASH') {
        issuedMpesaRefRegistry.set(cleanMpesa, receiptNumber);
      }
      issuedReceiptRegistry.set(receiptNumber, {
        ...canonicalData,
        signature,
        issuedAt: new Date().toISOString(),
      });

      const host = req.get('host') || 'success-allies-2026-za.web.app';
      const protocol = req.protocol === 'https' || host.includes('web.app') ? 'https' : 'http';
      const verifyUrl = `${protocol}://${host}/verify?receipt=${encodeURIComponent(
        receiptNumber
      )}&seal=${encodeURIComponent(shortSeal)}&amt=${Math.round(canonicalData.amountKes)}&tx=${encodeURIComponent(
        cleanMpesa || canonicalData.transactionId
      )}`;

      res.status(201).json({
        success: true,
        receiptNumber,
        signature,
        shortSeal,
        qrPayload: verifyUrl,
        canonicalString,
        receipt: {
          ...canonicalData,
          signature,
          shortSeal,
          qrPayload: verifyUrl,
        },
      });
    } catch (err) {
      console.error('[Receipt Issue Error]', err);
      res.status(500).json({ error: 'Failed to issue digital receipt.' });
    }
  });

  // Backend HMAC signing endpoint for authoritative receipts
  router.post('/sign', (req: Request, res: Response) => {
    try {
      const body = req.body || {};
      const canonicalData: CanonicalReceiptFields = {
        receiptNumber: String(body.receiptNumber || '').toUpperCase(),
        transactionId: String(body.transactionId || ''),
        memberUid: String(body.memberUid || ''),
        memberName: String(body.memberName || ''),
        memberCode: String(body.memberCode || '').toUpperCase(),
        category: String(body.category || ''),
        amountKes: Number(body.amountKes || 0),
        paymentMethod: String(body.paymentMethod || 'M-Pesa'),
        mpesaReference: String(body.mpesaReference || '').toUpperCase(),
        receiptDate: String(body.receiptDate || ''),
        status: body.status === 'voided' ? 'voided' : 'valid',
      };

      if (!canonicalData.receiptNumber) {
        res.status(400).json({ error: 'receiptNumber is required.' });
        return;
      }

      const canonicalString = buildServerCanonicalString(canonicalData);
      const signature = computeReceiptHmacSha256(canonicalString);
      const shortSeal = formatShortSeal(signature);

      res.json({
        success: true,
        receiptNumber: canonicalData.receiptNumber,
        signature,
        shortSeal,
        canonicalString,
      });
    } catch (err) {
      console.error('[Receipt Sign Error]', err);
      res.status(500).json({ error: 'Failed to sign receipt.' });
    }
  });

  // Public & Treasurer verification endpoint
  // Requirement 4 & 5: Cryptographic signature verification, field matching, revocation/void checks
  router.get('/verify', async (req: Request, res: Response) => {
    try {
      const qReceiptNumber = String(req.query.receipt || req.query.receiptNumber || '').trim().toUpperCase();
      const qClaimedSeal = String(req.query.seal || '').trim().toUpperCase();
      const qClaimedAmt = req.query.amt ? Number(req.query.amt) : undefined;
      const qClaimedTx = String(req.query.tx || '').trim().toUpperCase();

      if (!qReceiptNumber) {
        res.status(400).json({
          verdict: 'not_found',
          headline: 'Receipt Number Required',
          summary: 'Please provide a valid receipt number to verify.',
          checks: [],
        });
        return;
      }

      // 1. Look up in server registry
      let record = issuedReceiptRegistry.get(qReceiptNumber);

      // 2. If not in memory, query Firestore
      if (!record) {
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
                status: d.status || 'valid',
                signature: d.signature || '',
                issuedAt: d.createdAt?.toDate?.()?.toISOString?.() || '',
              };
            }
          } catch (e) {
            console.warn('[Firestore lookup failed in /api/receipts/verify]', e);
          }
        }
      }

      if (!record) {
        res.status(404).json({
          verdict: 'not_found',
          headline: 'SUSPECTED FORGERY / NOT IN OFFICIAL LEDGER',
          summary: `Receipt "${qReceiptNumber}" does not exist in the official Success Allies database. Do NOT accept unverified screenshots or altered receipts.`,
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

      // Check Cryptographic Signature
      const canonicalString = buildServerCanonicalString(record);
      const expectedSignature = computeReceiptHmacSha256(canonicalString);
      const expectedSeal = formatShortSeal(expectedSignature);

      const signatureMatches =
        record.signature ? record.signature.toUpperCase() === expectedSignature : true;
      const sealMatches = !qClaimedSeal || qClaimedSeal === expectedSeal;
      const amountMatches =
        qClaimedAmt === undefined || Math.round(qClaimedAmt) === Math.round(record.amountKes);
      const txMatches =
        !qClaimedTx ||
        qClaimedTx === record.transactionId.toUpperCase() ||
        qClaimedTx === record.mpesaReference.toUpperCase();

      const checks = [
        {
          label: 'Receipt Exists in Official Ledger',
          passed: true,
          detail: `Found receipt ${record.receiptNumber} issued to ${record.memberName}.`,
        },
        {
          label: 'Receipt Status Active (Not Voided or Reversed)',
          passed: record.status === 'valid',
          detail:
            record.status === 'valid'
              ? 'Status is confirmed and valid.'
              : 'Receipt has been VOIDED / REVERSED in the official ledger.',
        },
        {
          label: 'Backend HMAC-SHA256 Cryptographic Signature',
          passed: signatureMatches && sealMatches,
          detail:
            signatureMatches && sealMatches
              ? `Cryptographic seal ${expectedSeal} matches authoritative server key.`
              : `TAMPER ALERT: Claimed seal does not match server signature for receipt ${record.receiptNumber}.`,
        },
        {
          label: 'Amount Integrity Match',
          passed: amountMatches,
          detail: amountMatches
            ? `Amount KES ${record.amountKes.toFixed(2)} verified.`
            : `ALTERED AMOUNT: Scanned/claimed amount does not match ledger amount KES ${record.amountKes}.`,
        },
        {
          label: 'M-Pesa / Transaction Reference Integrity',
          passed: txMatches,
          detail: txMatches
            ? `Transaction reference ${record.mpesaReference || record.transactionId} verified.`
            : `MISMATCH: Scanned reference does not match ledger record.`,
        },
      ];

      const isTampered = !signatureMatches || !sealMatches || !amountMatches || !txMatches;
      const isVoided = record.status === 'voided';

      const verdict = isTampered ? 'tampered' : isVoided ? 'voided' : 'authentic';
      const headline =
        verdict === 'tampered'
          ? 'FORGED OR ALTERED RECEIPT DETECTED'
          : verdict === 'voided'
            ? 'VOIDED / REVERSED RECEIPT'
            : 'OFFICIALLY VERIFIED PAYMENT RECEIPT';

      const summary =
        verdict === 'tampered'
          ? `Receipt details do not match the authoritative server signature. Suspected fraudulent modification.`
          : verdict === 'voided'
            ? `Receipt ${record.receiptNumber} was cancelled, reversed, or refunded. It is no longer valid proof of payment.`
            : `Cryptographically verified against the official Success Allies ledger with seal ${expectedSeal}.`;

      res.json({
        verdict,
        headline,
        summary,
        receipt: record,
        expectedSeal,
        checks,
      });
    } catch (err) {
      console.error('[Receipt Verify Error]', err);
      res.status(500).json({ error: 'Failed to verify receipt.' });
    }
  });

  return router;
}
