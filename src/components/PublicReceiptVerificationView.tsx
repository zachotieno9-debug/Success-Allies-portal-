import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  AlertTriangle,
  ShieldCheck,
  ArrowLeft,
  RefreshCw,
  QrCode,
  Camera,
  WifiOff,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { ReceiptPreviewCard } from './ReceiptPreviewCard';
import { QrCodeScannerModal } from './QrCodeScannerModal';
import type { DigitalReceipt } from '../types/portal';
import {
  parseReceiptVerificationInput,
  verifyReceiptOfflineQrPreview,
  type ParsedReceiptVerificationQuery,
  type ReceiptVerificationResult,
} from '../lib/receiptSecurity';

interface PublicReceiptVerificationViewProps {
  onBackToPortal: () => void;
}

export function PublicReceiptVerificationView({ onBackToPortal }: PublicReceiptVerificationViewProps) {
  const [queryInput, setQueryInput] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [scannerOpen, setScannerOpen] = useState<boolean>(false);
  const [result, setResult] = useState<ReceiptVerificationResult | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const receiptParam =
      params.get('receipt') || params.get('verifyReceipt') || params.get('receiptNumber') || '';

    if (receiptParam) {
      const fullQuery = window.location.search;
      setQueryInput(receiptParam);
      void executeVerify(receiptParam, fullQuery);
    }
  }, []);

  const executeVerify = async (
    token: string,
    fullUrlQuery?: string,
    claimedOverrides?: Partial<ParsedReceiptVerificationQuery>
  ) => {
    const clean = (token || '').trim();
    if (!clean) return;
    setLoading(true);
    const parsed = parseReceiptVerificationInput(fullUrlQuery || clean);
    const effectiveReceipt = (
      parsed.receiptNumber ||
      claimedOverrides?.receiptNumber ||
      ''
    )
      .trim()
      .toUpperCase();

    if (
      parsed.receiptNumber &&
      claimedOverrides?.receiptNumber &&
      parsed.receiptNumber.trim().toUpperCase() !==
        claimedOverrides.receiptNumber.trim().toUpperCase()
    ) {
      setResult({
        verdict: 'tampered',
        headline: 'INVALID RECEIPT — FORGED OR ALTERED RECEIPT',
        summary: `Invalid receipt: Document receipt number (${claimedOverrides.receiptNumber}) conflicts with embedded QR receipt number (${parsed.receiptNumber}).`,
        matchedReceipt: null,
        matchedTransaction: null,
        matchedContribution: null,
        expectedShortSeal: parsed.claimedSeal || '',
        checks: [
          {
            label: 'Document vs QR Receipt Number Consistency',
            passed: false,
            detail: `Document claims ${claimedOverrides.receiptNumber}, QR claims ${parsed.receiptNumber}.`,
          },
        ],
        fieldMismatches: [
          {
            field: 'Receipt Number (Document vs QR)',
            presented: claimedOverrides.receiptNumber,
            official: parsed.receiptNumber,
          },
        ],
      });
      setLoading(false);
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setResult(verifyReceiptOfflineQrPreview(fullUrlQuery || clean));
      setLoading(false);
      return;
    }

    try {
      const search = new URLSearchParams({
        receipt: effectiveReceipt,
      });
      if (parsed.claimedSeal) search.set('seal', parsed.claimedSeal);
      const amt = claimedOverrides?.claimedAmountKes ?? parsed.claimedAmountKes;
      const tx = claimedOverrides?.claimedTxId ?? parsed.claimedTxId;
      const member = claimedOverrides?.claimedMemberName ?? parsed.claimedMemberName;
      const mid = claimedOverrides?.claimedMemberCode ?? parsed.claimedMemberCode;
      const cat = claimedOverrides?.claimedCategory ?? parsed.claimedCategory;
      if (amt !== undefined) search.set('amt', String(amt));
      if (tx) search.set('tx', tx);
      if (member) search.set('member', member);
      if (mid) search.set('mid', mid);
      if (cat) search.set('cat', cat);

      // Attach Firebase Auth ID token if user is already signed into the portal so verified lookup
      // can also query Firestore seamlessly
      const headers: Record<string, string> = {};
      try {
        const { auth } = await import('../lib/firebaseAuth');
        if (auth.currentUser) {
          const tok = await auth.currentUser.getIdToken();
          if (tok) headers.Authorization = `Bearer ${tok}`;
        }
      } catch {
        // Public unauthenticated check remains valid
      }

      const res = await fetch(`/api/receipts/verify?${search.toString()}`, {
        headers,
        signal: AbortSignal.timeout(5500),
      });

      if (res.ok) {
        const data = await res.json();
        const r: DigitalReceipt | null = data.receipt
          ? {
              receiptNumber: data.receipt.receiptNumber,
              transactionId: data.receipt.transactionId,
              memberUid: data.receipt.memberUid,
              memberName: data.receipt.memberName,
              memberCode: data.receipt.memberCode,
              category: data.receipt.category,
              amountKes: Number(data.receipt.amountKes || 0),
              growthSplitKes: Math.round(Number(data.receipt.amountKes || 0) * 0.25 * 100) / 100,
              savingsSplitKes: Math.round(Number(data.receipt.amountKes || 0) * 0.75 * 100) / 100,
              storageAccountLabel: 'Success Allies Official Ledger',
              paymentMethod: data.receipt.paymentMethod || 'M-Pesa',
              mpesaReference: data.receipt.mpesaReference || '',
              manualEntryNotice: 'Server-signed official receipt.',
              issuedByUid: data.receipt.issuedByUid || 'treasurer-system',
              issuedByName: data.receipt.issuedByName || 'Success Allies Finance Officer',
              receiptDate: data.receipt.receiptDate || new Date().toISOString().slice(0, 10),
              issuedAtEat: data.receipt.issuedAtEat,
              status: data.receipt.status,
              signature: data.receipt.signature,
              qrPayload: data.receipt.qrPayload,
              revocationReason: data.receipt.revocationReason,
              revokedByUid: data.receipt.revokedByUid,
              revokedAtIso: data.receipt.revokedAt,
            }
          : null;

        setResult({
          verdict: data.verdict,
          headline: data.headline,
          summary: data.summary,
          matchedReceipt: r,
          matchedTransaction: null,
          matchedContribution: null,
          expectedShortSeal: data.expectedSeal || '',
          checks: data.checks || [],
          fieldMismatches: data.fieldMismatches,
        });
      } else {
        const errJson = await res.json().catch(() => null);
        setResult({
          verdict: 'not_found',
          headline: errJson?.headline || 'INVALID RECEIPT — RECEIPT IS NOT VALID',
          summary:
            errJson?.summary ||
            `Invalid receipt: Receipt "${effectiveReceipt}" was not found in the official Success Allies registry.`,
          matchedReceipt: null,
          matchedTransaction: null,
          matchedContribution: null,
          expectedShortSeal: '',
          checks: errJson?.checks || [
            { label: 'Official Ledger Check', passed: false, detail: 'Receipt not found.' },
          ],
        });
      }
    } catch {
      // Network or server unreachable — explicitly warn offline scan is NOT verified
      setResult(verifyReceiptOfflineQrPreview(fullUrlQuery || clean));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAFAF8] dark:bg-[#0F1A13] text-[#14231B] dark:text-[#EAF2EC] flex flex-col justify-between font-sans">
      <header className="bg-[#0E6B38] border-b-4 border-[#C88A14] text-white px-6 py-4 shadow-sm flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="rounded-full border-2 border-[#E5B842] p-0.5 bg-[#0E6B38] shrink-0">
            <BrandLogo size="md" />
          </div>
          <div>
            <h1 className="font-display font-black text-lg sm:text-xl tracking-wide uppercase">
              SUCCESS ALLIES
            </h1>
            <p className="text-[11px] font-semibold tracking-widest text-emerald-100 uppercase">
              OFFICIAL RECEIPT VERIFICATION PORTAL
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onBackToPortal}
          className="px-3.5 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          Portal Home
        </button>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto px-4 py-8 space-y-6">
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-6 shadow-sm space-y-4">
          <div className="space-y-1">
            <h2 className="font-display font-bold text-lg flex items-center gap-2 text-[#0E6B38] dark:text-[#6EE7A0]">
              <ShieldCheck className="w-5 h-5" />
              Cryptographic Receipt Authenticity Desk
            </h2>
            <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
              Verify any Success Allies receipt number or scan a receipt QR code. Live checks confirm ledger existence, HMAC-SHA256 signature, member identity, amount, category, M-Pesa reference, and revocation status.
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void executeVerify(queryInput);
            }}
            className="flex flex-col sm:flex-row gap-2.5"
          >
            <div className="relative flex-1">
              <QrCode className="w-4 h-4 text-[#4B5E52] dark:text-[#9DB0A2] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={queryInput}
                onChange={(e) => setQueryInput(e.target.value)}
                placeholder="Enter Receipt Number (e.g. SA-2026-000185) or paste QR link..."
                className="w-full pl-9 pr-3 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-xs font-mono-num text-[#14231B] dark:text-[#EAF2EC]"
              />
            </div>
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="px-4 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] hover:bg-[#F3F6F3] text-xs font-bold text-[#14231B] dark:text-[#EAF2EC] inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
            >
              <Camera className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
              Scan QR
            </button>
            <button
              type="submit"
              disabled={loading || !queryInput.trim()}
              className="px-5 py-2.5 min-h-[44px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer shadow-xs shrink-0"
            >
              {loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
              Verify Authenticity
            </button>
          </form>

          {result && (
            <div className="space-y-6 pt-2">
              <div
                className={`rounded-xl border p-4 space-y-3 ${
                  result.verdict === 'authentic'
                    ? 'bg-emerald-50/80 dark:bg-emerald-950/40 border-[#0E6B38]/60 dark:border-emerald-600'
                    : result.verdict === 'voided' || result.verdict === 'offline_unverified'
                      ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-400 dark:border-amber-600'
                      : 'bg-red-50 dark:bg-red-950/40 border-red-500 dark:border-red-600'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {result.verdict === 'authentic' ? (
                      <CheckCircle2 className="w-6 h-6 text-[#0E6B38] dark:text-[#6EE7A0] shrink-0" />
                    ) : result.verdict === 'offline_unverified' ? (
                      <WifiOff className="w-6 h-6 text-[#A56D0A] dark:text-[#FBBF24] shrink-0" />
                    ) : result.verdict === 'voided' ? (
                      <AlertTriangle className="w-6 h-6 text-[#A56D0A] dark:text-[#FBBF24] shrink-0" />
                    ) : (
                      <XCircle className="w-6 h-6 text-red-600 dark:text-red-400 shrink-0" />
                    )}
                    <div>
                      <h3
                        className={`font-display font-bold text-sm sm:text-base ${
                          result.verdict === 'authentic'
                            ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                            : result.verdict === 'voided' || result.verdict === 'offline_unverified'
                              ? 'text-[#A56D0A] dark:text-[#FBBF24]'
                              : 'text-red-700 dark:text-red-400'
                        }`}
                      >
                        {result.headline}
                      </h3>
                      <p className="text-xs text-[#14231B] dark:text-[#EAF2EC] mt-0.5">
                        {result.summary}
                      </p>
                    </div>
                  </div>
                  {result.expectedShortSeal && (
                    <span className="px-3 py-1 rounded bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] font-mono-num text-xs font-bold text-[#14231B] dark:text-[#EAF2EC] shadow-2xs">
                      Seal: {result.expectedShortSeal}
                    </span>
                  )}
                </div>

                {result.offlinePreview && (
                  <div className="p-3 rounded-lg bg-white/80 dark:bg-[#142018] border border-amber-300 dark:border-amber-700 text-xs space-y-1">
                    <div className="font-bold text-[#8A5A00] dark:text-[#FBBF24]">
                      Decoded QR Preview (UNVERIFIED — Offline Device)
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <div>Receipt No: <strong>{result.offlinePreview.receiptNumber || '—'}</strong></div>
                      <div>Claimed Amount: <strong>{result.offlinePreview.claimedAmountKes !== undefined ? `KES ${result.offlinePreview.claimedAmountKes}` : '—'}</strong></div>
                      <div>Claimed Member: <strong>{result.offlinePreview.claimedMemberName || '—'}</strong></div>
                      <div>Claimed Ref: <strong>{result.offlinePreview.claimedTxId || '—'}</strong></div>
                    </div>
                  </div>
                )}

                {result.fieldMismatches && result.fieldMismatches.length > 0 && (
                  <div className="p-3 rounded-lg bg-white dark:bg-[#142018] border border-red-300 dark:border-red-700 text-xs space-y-2">
                    <div className="font-bold text-red-700 dark:text-red-400">
                      Detected Field Mismatches vs Official Ledger:
                    </div>
                    <table className="w-full text-left border-collapse text-[11px]">
                      <thead>
                        <tr className="border-b border-red-200 dark:border-red-800 text-[#4B5E52] dark:text-[#9DB0A2]">
                          <th className="py-1 pr-2">Field</th>
                          <th className="py-1 pr-2">Presented / Scanned</th>
                          <th className="py-1">Official Record</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-red-100 dark:divide-red-900/40">
                        {result.fieldMismatches.map((m) => (
                          <tr key={m.field}>
                            <td className="py-1 pr-2 font-semibold">{m.field}</td>
                            <td className="py-1 pr-2 text-red-700 dark:text-red-400 font-mono-num">
                              {m.presented || '—'}
                            </td>
                            <td className="py-1 text-[#0E6B38] dark:text-[#6EE7A0] font-mono-num font-bold">
                              {m.official}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {result.checks.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs pt-2 border-t border-black/5 dark:border-white/10">
                    {result.checks.map((chk, idx) => (
                      <div
                        key={idx}
                        className={`p-2.5 rounded-lg border flex items-start gap-2 ${
                          chk.passed
                            ? 'bg-white/70 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800'
                            : 'bg-white/70 dark:bg-red-950/20 border-red-200 dark:border-red-800'
                        }`}
                      >
                        {chk.passed ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        ) : (
                          <XCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                        )}
                        <div>
                          <div className="font-bold text-[#14231B] dark:text-[#EAF2EC]">{chk.label}</div>
                          <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                            {chk.detail}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {result.matchedReceipt && (
                <div className="space-y-2">
                  <h4 className="font-display font-bold text-xs uppercase tracking-wider text-[#4B5E52] dark:text-[#9DB0A2]">
                    Official Ledger Record
                  </h4>
                  <ReceiptPreviewCard receipt={result.matchedReceipt} />
                </div>
              )}
            </div>
          )}
        </div>
      </main>

      <footer className="bg-white dark:bg-[#18271D] border-t border-[#DCE5DC] dark:border-[#2A3D30] px-6 py-4 text-center text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
        Success Allies Secure Financial Portal • All rights reserved 2026
      </footer>

      <QrCodeScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={(payload, overrides) => {
          setQueryInput(payload);
          void executeVerify(payload, undefined, overrides);
        }}
      />
    </div>
  );
}
