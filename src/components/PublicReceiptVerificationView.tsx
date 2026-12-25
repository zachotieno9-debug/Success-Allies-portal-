import { useEffect, useState } from 'react';
import { CheckCircle2, XCircle, AlertTriangle, ShieldCheck, ArrowLeft, RefreshCw, QrCode } from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { ReceiptPreviewCard } from './ReceiptPreviewCard';
import type { DigitalReceipt } from '../types/portal';
import { parseReceiptVerificationInput, type ReceiptVerificationResult } from '../lib/receiptSecurity';

interface PublicReceiptVerificationViewProps {
  onBackToPortal: () => void;
}

export function PublicReceiptVerificationView({ onBackToPortal }: PublicReceiptVerificationViewProps) {
  const [queryInput, setQueryInput] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [result, setResult] = useState<ReceiptVerificationResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string>('');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const receiptParam = params.get('receipt') || params.get('verifyReceipt') || '';
    const sealParam = params.get('seal') || '';
    const amtParam = params.get('amt') || '';
    const txParam = params.get('tx') || '';

    if (receiptParam) {
      const fullQuery = `receipt=${encodeURIComponent(receiptParam)}&seal=${encodeURIComponent(sealParam)}&amt=${encodeURIComponent(amtParam)}&tx=${encodeURIComponent(txParam)}`;
      setQueryInput(receiptParam);
      void executeVerify(receiptParam, fullQuery);
    }
  }, []);

  const executeVerify = async (token: string, fullUrlQuery?: string) => {
    const clean = (token || '').trim();
    if (!clean) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const parsed = parseReceiptVerificationInput(fullUrlQuery || clean);
      const res = await fetch(
        `/api/receipts/verify?receipt=${encodeURIComponent(parsed.receiptNumber)}&seal=${encodeURIComponent(
          parsed.claimedSeal || ''
        )}&amt=${parsed.claimedAmountKes || ''}&tx=${encodeURIComponent(parsed.claimedTxId || '')}`,
        { signal: AbortSignal.timeout(5000) }
      );
      if (res.ok) {
        const data = await res.json();
        setResult({
          verdict: data.verdict,
          headline: data.headline,
          summary: data.summary,
          matchedReceipt: data.receipt
            ? {
                receiptNumber: data.receipt.receiptNumber,
                transactionId: data.receipt.transactionId,
                memberUid: data.receipt.memberUid,
                memberName: data.receipt.memberName,
                memberCode: data.receipt.memberCode,
                category: data.receipt.category,
                amountKes: data.receipt.amountKes,
                growthSplitKes: Math.round(data.receipt.amountKes * 0.25 * 100) / 100,
                savingsSplitKes: Math.round(data.receipt.amountKes * 0.75 * 100) / 100,
                storageAccountLabel: 'Success Allies Official Ledger',
                paymentMethod: data.receipt.paymentMethod,
                mpesaReference: data.receipt.mpesaReference,
                manualEntryNotice: 'Server-signed official receipt.',
                issuedByUid: 'treasurer-system',
                issuedByName: 'Success Allies Finance Officer',
                receiptDate: data.receipt.receiptDate || new Date().toISOString().slice(0, 10),
                status: data.receipt.status,
                signature: data.receipt.signature,
              }
            : null,
          matchedTransaction: null,
          matchedContribution: null,
          expectedShortSeal: data.expectedSeal || '',
          checks: data.checks || [],
        });
      } else {
        const errJson = await res.json().catch(() => null);
        setResult({
          verdict: 'not_found',
          headline: errJson?.headline || 'NOT FOUND IN LEDGER',
          summary: errJson?.summary || `Receipt "${parsed.receiptNumber}" was not found in the official Success Allies registry.`,
          matchedReceipt: null,
          matchedTransaction: null,
          matchedContribution: null,
          expectedShortSeal: '',
          checks: errJson?.checks || [{ label: 'Official Ledger Check', passed: false, detail: 'Receipt not found.' }],
        });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Verification request failed.');
      setResult(null);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAFAF8] dark:bg-[#0F1A13] text-[#14231B] dark:text-[#EAF2EC] flex flex-col justify-between font-sans">
      {/* Top Bar */}
      <header className="bg-[#0E6B38] text-white px-6 py-4 shadow-sm flex items-center justify-between">
        <div className="flex items-center gap-3">
          <BrandLogo size="md" />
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

      {/* Main Container */}
      <main className="flex-1 max-w-3xl w-full mx-auto px-4 py-8 space-y-6">
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-6 shadow-sm space-y-4">
          <div className="space-y-1">
            <h2 className="font-display font-bold text-lg flex items-center gap-2 text-[#0E6B38] dark:text-[#6EE7A0]">
              <ShieldCheck className="w-5 h-5" />
              Cryptographic Receipt Authenticity Desk
            </h2>
            <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
              Verify any Success Allies receipt number instantly. All authentic receipts are signed using server-side HMAC-SHA256 keys to prevent alteration or AI forgery.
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
                placeholder="Enter Receipt Number (e.g. SA-2026-000184) or paste QR link..."
                className="w-full pl-9 pr-3 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-xs font-mono-num text-[#14231B] dark:text-[#EAF2EC]"
              />
            </div>
            <button
              type="submit"
              disabled={loading || !queryInput.trim()}
              className="px-5 py-2.5 min-h-[44px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer shadow-xs shrink-0"
            >
              {loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
              Verify Authenticity
            </button>
          </form>

          {errorMsg && (
            <div className="p-3 rounded-lg bg-red-50 text-red-700 text-xs font-semibold">
              {errorMsg}
            </div>
          )}

          {result && (
            <div className="space-y-6 pt-2">
              {/* Verdict Banner */}
              <div
                className={`rounded-xl border p-4 space-y-3 ${
                  result.verdict === 'authentic'
                    ? 'bg-emerald-50/80 dark:bg-emerald-950/40 border-[#0E6B38]/60 dark:border-emerald-600'
                    : result.verdict === 'voided'
                      ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-400 dark:border-amber-600'
                      : 'bg-red-50 dark:bg-red-950/40 border-red-500 dark:border-red-600'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {result.verdict === 'authentic' ? (
                      <CheckCircle2 className="w-6 h-6 text-[#0E6B38] dark:text-[#6EE7A0] shrink-0" />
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
                            : result.verdict === 'voided'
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

              {/* Render Official Receipt Preview Card if Matched */}
              {result.matchedReceipt && (
                <div className="space-y-2">
                  <h4 className="font-display font-bold text-xs uppercase tracking-wider text-[#4B5E52] dark:text-[#9DB0A2]">
                    Matched Official Receipt Record
                  </h4>
                  <ReceiptPreviewCard receipt={result.matchedReceipt} />
                </div>
              )}
            </div>
          )}
        </div>
      </main>

      {/* Footer */}
      <footer className="bg-white dark:bg-[#18271D] border-t border-[#DCE5DC] dark:border-[#2A3D30] px-6 py-4 text-center text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
        Success Allies Secure Financial Portal • All rights reserved 2026
      </footer>
    </div>
  );
}
