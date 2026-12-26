import { useEffect, useState } from 'react';
import {
  Download,
  QrCode,
  Share2,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  Printer,
  Lock,
  ExternalLink,
} from 'lucide-react';
import type { DigitalReceipt, GroupConfig } from '../types/portal';
import { formatKes, getWhatsAppShareUrl } from '../lib/accounting';
import {
  buildReceiptQrPayload,
  generateReceiptQrDataUrl,
  getReceiptVerificationSeal,
} from '../lib/receiptSecurity';
import { exportReceiptPdf } from '../lib/pdfExport';

interface ReceiptPreviewCardProps {
  receipt: DigitalReceipt;
  groupConfig?: GroupConfig;
  compact?: boolean;
  onInspectSeal?: (receipt: DigitalReceipt) => void;
  isSampleDemo?: boolean;
}

export function formatEatDateTime(
  dateStr?: string,
  timestamp?: { toDate?: () => Date } | null,
  explicitEatLabel?: string
): string {
  if (explicitEatLabel && explicitEatLabel.trim()) {
    return explicitEatLabel.trim();
  }
  try {
    let d: Date;
    if (timestamp && typeof timestamp.toDate === 'function') {
      d = timestamp.toDate();
    } else if (dateStr && !Number.isNaN(Date.parse(dateStr))) {
      // Append midday UTC when date-only string so Nairobi EAT never rolls back a calendar day
      const normalized = /^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())
        ? `${dateStr.trim()}T12:00:00Z`
        : dateStr;
      d = new Date(normalized);
    } else {
      d = new Date();
    }

    const options: Intl.DateTimeFormatOptions = {
      timeZone: 'Africa/Nairobi',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    };
    const formatted = new Intl.DateTimeFormat('en-GB', options).format(d);
    return `${formatted} EAT`.replace(/,/g, ' •');
  } catch {
    return `${dateStr || 'N/A'} • EAT`;
  }
}

export function ReceiptPreviewCard({
  receipt,
  groupConfig,
  compact = false,
  onInspectSeal,
  isSampleDemo = false,
}: ReceiptPreviewCardProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const { shortSeal, hasBackendHmac } = getReceiptVerificationSeal(receipt);
  const qrPayload = receipt.qrPayload || buildReceiptQrPayload(receipt);

  useEffect(() => {
    let active = true;
    void generateReceiptQrDataUrl(qrPayload)
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [qrPayload]);

  const eatDateTime = formatEatDateTime(receipt.receiptDate, receipt.createdAt, receipt.issuedAtEat);
  const memberCode = receipt.memberCode || 'SA-MEM-001';
  const paymentMethod = receipt.paymentMethod || 'M-Pesa';
  const mpesaRef = receipt.mpesaReference || receipt.transactionId || 'N/A';
  const isRevoked = receipt.status === 'revoked';
  const isVoided = receipt.status === 'voided' || isRevoked;

  const statusText = isRevoked
    ? 'REVOKED'
    : receipt.status === 'voided'
      ? 'VOIDED / REVERSED'
      : 'CONFIRMED & VALID';

  const digitalSignatureStatusLabel = isSampleDemo
    ? 'UNVERIFIED SAMPLE • NOT SIGNED'
    : isVoided
      ? `${statusText} • SIGNATURE INVALIDATED`
      : hasBackendHmac
        ? `VERIFIED HMAC-SHA256 SERVER SEAL (${shortSeal})`
        : `IMMUTABLE LEDGER SEAL (${shortSeal})`;

  const waReceiptText = [
    `*SUCCESS ALLIES – OFFICIAL PAYMENT RECEIPT*`,
    `Receipt No: ${receipt.receiptNumber}`,
    `Status: ${statusText}`,
    `Member: ${receipt.memberName} (${memberCode})`,
    `Date & Time: ${eatDateTime}`,
    `Category: ${receipt.category}`,
    `Method: ${paymentMethod} (Ref: ${mpesaRef})`,
    `Amount: ${formatKes(receipt.amountKes)}`,
    groupConfig && receipt.savingsSplitKes > 0
      ? `Split: Savings KSh ${receipt.savingsSplitKes} (${groupConfig.savingsPercentage}%) / Growth KSh ${receipt.growthSplitKes} (${groupConfig.growthPercentage}%)`
      : '',
    `Digital Signature: ${digitalSignatureStatusLabel}`,
    `Verify Authenticity: ${qrPayload}`,
  ]
    .filter(Boolean)
    .join('\n');

  return (
    <div className="w-full max-w-[540px] mx-auto space-y-3 font-sans">
      {/* Official Financial Receipt Canvas matching Sample Design Reference */}
      <div className="relative overflow-hidden rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142018] shadow-md print:shadow-none print:border-[#0E6B38]">
        {/* 1. Forest Green (#0E6B38) Header + Circular Gold-Ringed Emblem + Gold Accent Bar (#C88A14) */}
        <div className="bg-[#0E6B38] px-5 py-4 sm:py-5 flex items-center gap-3.5 sm:gap-4 text-white">
          <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-[#0E6B38] ring-2 ring-[#E5B842] shrink-0 overflow-hidden flex items-center justify-center shadow-sm">
            <img
              src="/success-allies-logo.jpg"
              alt="Success Allies Official Logo"
              className="w-full h-full object-cover scale-[1.06] rounded-full"
            />
          </div>
          <div className="leading-tight">
            <h1 className="text-xl sm:text-2xl font-black uppercase tracking-wider text-white">
              SUCCESS ALLIES
            </h1>
            <p className="text-[11px] sm:text-xs font-semibold tracking-widest text-white/95 uppercase mt-0.5">
              OFFICIAL PAYMENT RECEIPT
            </p>
          </div>
        </div>
        <div className="h-[3.5px] w-full bg-[#C88A14]" />

        {/* 2. Payment Status Banner */}
        <div className="px-5 pt-4">
          {isSampleDemo ? (
            <div className="rounded-lg border-2 border-[#C88A14] bg-[#FEF9ED] px-4 py-2 text-center text-[#8A5A00] font-bold text-xs sm:text-sm tracking-wide uppercase shadow-2xs">
              SAMPLE DESIGN ONLY • NOT A VALID PAYMENT RECEIPT
            </div>
          ) : isVoided ? (
            <div className="rounded-lg border-2 border-red-500 bg-red-50 dark:bg-red-950/40 px-4 py-2 text-center text-red-700 dark:text-red-300 font-bold text-xs sm:text-sm tracking-wide uppercase shadow-2xs flex flex-col items-center justify-center gap-0.5">
              <span className="inline-flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                {statusText} • NOT VALID PROOF OF PAYMENT
              </span>
              {receipt.revocationReason && (
                <span className="text-[11px] font-medium normal-case text-red-700/90 dark:text-red-300/90">
                  Reason: {receipt.revocationReason}
                </span>
              )}
            </div>
          ) : (
            <div className="rounded-lg border-2 border-[#0E6B38]/35 dark:border-[#10B981]/50 bg-[#F4F9F5] dark:bg-[#0E2819] px-4 py-2 text-center text-[#0E6B38] dark:text-[#6EE7A0] font-bold text-xs sm:text-sm tracking-wide uppercase shadow-2xs flex items-center justify-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              CONFIRMED &amp; VALID • OFFICIAL DIGITAL RECEIPT
            </div>
          )}
        </div>

        {/* Receipt Content Body with Centered Translucent Watermark */}
        <div className="relative px-5 sm:px-6 py-4 space-y-4">
          <div className="pointer-events-none select-none absolute left-1/2 top-[48%] -translate-x-1/2 -translate-y-1/2 w-64 h-64 sm:w-72 sm:h-72 opacity-[0.075] dark:opacity-[0.09] flex items-center justify-center overflow-hidden rounded-full">
            <img
              src="/success-allies-logo.jpg"
              alt=""
              aria-hidden="true"
              className="w-full h-full object-cover scale-[1.06] rounded-full"
            />
          </div>

          {/* 3. Section Title & Gold Line */}
          <div className="relative z-10 pt-1">
            <h2 className="text-[#0E6B38] dark:text-[#6EE7A0] font-black text-sm tracking-wide uppercase">
              RECEIPT DETAILS
            </h2>
            <div className="h-[1.5px] w-full bg-[#C88A14] mt-1.5" />
          </div>

          {/* 4. Official Receipt Fields — Single-Column Institution Layout Matching Sample */}
          <div className="relative z-10 space-y-3 text-left">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#5C7265] dark:text-[#9DB0A2]">
                RECEIPT NUMBER
              </div>
              <div className="font-mono-num font-black text-base sm:text-lg text-[#14231B] dark:text-[#EAF2EC] tracking-tight mt-0.5">
                {receipt.receiptNumber}
              </div>
            </div>

            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#5C7265] dark:text-[#9DB0A2]">
                DATE &amp; TIME (EAST AFRICA TIME)
              </div>
              <div className="font-bold text-sm sm:text-[15px] text-[#14231B] dark:text-[#EAF2EC] mt-0.5">
                {eatDateTime}
              </div>
            </div>

            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#5C7265] dark:text-[#9DB0A2]">
                MEMBER NAME
              </div>
              <div className="font-black text-sm sm:text-[15px] text-[#14231B] dark:text-[#EAF2EC] uppercase mt-0.5">
                {receipt.memberName}
              </div>
            </div>

            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#5C7265] dark:text-[#9DB0A2]">
                MEMBER ID
              </div>
              <div className="font-bold font-mono-num text-sm sm:text-[15px] text-[#14231B] dark:text-[#EAF2EC] mt-0.5">
                {memberCode}
              </div>
            </div>

            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#5C7265] dark:text-[#9DB0A2]">
                PAYMENT CATEGORY
              </div>
              <div className="font-bold text-sm sm:text-[15px] text-[#14231B] dark:text-[#EAF2EC] mt-0.5">
                {receipt.category}
              </div>
            </div>

            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#5C7265] dark:text-[#9DB0A2]">
                PAYMENT METHOD
              </div>
              <div className="font-bold text-sm sm:text-[15px] text-[#14231B] dark:text-[#EAF2EC] mt-0.5">
                {paymentMethod}
              </div>
            </div>

            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#5C7265] dark:text-[#9DB0A2]">
                M-PESA TRANSACTION REFERENCE
              </div>
              <div className="font-mono-num font-bold text-sm sm:text-[15px] text-[#14231B] dark:text-[#EAF2EC] uppercase mt-0.5">
                {mpesaRef}
              </div>
            </div>

            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#5C7265] dark:text-[#9DB0A2]">
                PAYMENT STATUS
              </div>
              <div
                className={`font-extrabold text-xs sm:text-sm uppercase mt-0.5 ${
                  isVoided
                    ? 'text-red-700 dark:text-red-400'
                    : 'text-[#0E6B38] dark:text-[#6EE7A0]'
                }`}
              >
                {statusText}
              </div>
            </div>
          </div>

          {/* 5. Prominent Amount Received Box */}
          <div className="relative z-10 rounded-xl border-2 border-[#C1E0CD] dark:border-[#2D4F37] bg-[#F2F8F4]/95 dark:bg-[#112317] p-4 sm:p-5">
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#0E6B38] dark:text-[#6EE7A0]">
              AMOUNT RECEIVED
            </div>
            <div className="flex items-baseline justify-between mt-1">
              <span className="font-display font-black text-3xl sm:text-4xl text-[#14231B] dark:text-[#EAF2EC] tracking-tight">
                KSh{' '}
                {receipt.amountKes.toLocaleString('en-KE', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </span>
              <span className="text-sm sm:text-base font-bold text-[#4B5E52] dark:text-[#9DB0A2]">
                KES
              </span>
            </div>
            {groupConfig && receipt.savingsSplitKes > 0 && (
              <div className="mt-2.5 pt-2 border-t border-[#C1E0CD]/80 dark:border-[#2D4F37] text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] flex flex-wrap justify-between gap-1">
                <span>
                  Individual Savings ({groupConfig.savingsPercentage}%):{' '}
                  <strong>{formatKes(receipt.savingsSplitKes)}</strong>
                </span>
                <span>
                  Group Growth ({groupConfig.growthPercentage}%):{' '}
                  <strong>{formatKes(receipt.growthSplitKes)}</strong>
                </span>
              </div>
            )}
          </div>

          {/* 6. QR Code & Digital Signature Verification Block */}
          <div className="relative z-10 flex flex-row items-start gap-3.5 sm:gap-4 pt-1">
            <div className="shrink-0 bg-white rounded">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt={`QR Verification for ${receipt.receiptNumber}`}
                  className="w-24 h-24 sm:w-28 sm:h-28"
                />
              ) : (
                <div className="w-24 h-24 sm:w-28 sm:h-28 bg-[#FAFAF8] flex items-center justify-center text-[#4B5E52]">
                  <QrCode className="w-8 h-8" />
                </div>
              )}
            </div>
            <div className="flex-1 min-w-0 text-left space-y-1.5">
              <h3 className="font-extrabold text-xs sm:text-sm text-[#0E6B38] dark:text-[#6EE7A0] uppercase tracking-wide">
                {isSampleDemo ? 'SCAN TO VIEW DEMO DATA' : 'SCAN TO VERIFY LIVE DATA'}
              </h3>
              <p className="text-[11px] sm:text-xs text-[#4B5E52] dark:text-[#9DB0A2] leading-snug">
                {isSampleDemo
                  ? 'This sample QR is NOT connected to the live Success Allies ledger. Live receipts must verify online against a server-signed, immutable ledger record.'
                  : 'This QR code links directly to the official Success Allies verification portal. Live receipts must verify online against a server-signed, immutable ledger record.'}
              </p>

              {/* Digital Signature Verification Status Pill */}
              <div
                className={`inline-flex items-center gap-1.5 font-mono-num text-[10px] font-bold px-2.5 py-1 rounded border ${
                  isVoided
                    ? 'bg-red-50 dark:bg-red-950/40 border-red-300 dark:border-red-800 text-red-700 dark:text-red-300'
                    : hasBackendHmac
                      ? 'bg-[#F4F9F5] dark:bg-[#1A2D21] border-[#0E6B38]/40 dark:border-[#2D4F37] text-[#0E6B38] dark:text-[#6EE7A0]'
                      : 'bg-[#FEF9ED] dark:bg-[#232015] border-[#C88A14]/50 text-[#8A5A00] dark:text-[#FBBF24]'
                }`}
              >
                <Lock className="w-3 h-3 shrink-0" />
                <span>SIGNATURE: {digitalSignatureStatusLabel}</span>
              </div>

              <div className="pt-0.5">
                <a
                  href={`/verify?receipt=${encodeURIComponent(receipt.receiptNumber)}&seal=${encodeURIComponent(
                    shortSeal
                  )}&amt=${Math.round(receipt.amountKes)}&tx=${encodeURIComponent(mpesaRef)}`}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0E6B38] dark:text-[#6EE7A0] hover:underline print:hidden"
                >
                  Open Verification Portal
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          </div>

          {/* 7. Bottom Gold Divider & Official Disclaimer */}
          <div className="relative z-10 pt-2 space-y-2">
            <div className="h-[1.5px] w-full bg-[#C88A14]" />
            <div className="text-[10px] sm:text-[11px] space-y-0.5 text-left">
              <p className="text-[#5C7265] dark:text-[#9DB0A2]">
                Issued by Success Allies ({receipt.issuedByName || 'Official Treasurer'}) • Keep this receipt for your records
              </p>
              <p className="font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
                A QR scan alone is not proof of payment. Verify status in the official portal.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Action Buttons (PDF, Print, WhatsApp, Ledger Verify) */}
      {!compact && (
        <div className="flex flex-wrap gap-2 print:hidden">
          <button
            type="button"
            onClick={() => void exportReceiptPdf(receipt, { isSampleDemo })}
            className="flex-1 min-h-[42px] px-4 py-2 rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer shadow-xs transition-colors"
          >
            <Download className="w-4 h-4" />
            Download PDF
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-[42px] px-3.5 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-xs font-bold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
          >
            <Printer className="w-4 h-4" />
            Print
          </button>
          <a
            href={getWhatsAppShareUrl(waReceiptText)}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[42px] px-3.5 py-2 rounded-lg border-2 border-[#C88A14] bg-[#FEF9ED] dark:bg-[#1F1E16] text-xs font-bold text-[#A56D0A] dark:text-[#FBBF24] hover:bg-[#FDF3DE] inline-flex items-center justify-center gap-1.5 transition-colors"
          >
            <Share2 className="w-4 h-4" />
            WhatsApp
          </a>
          {onInspectSeal && (
            <button
              type="button"
              onClick={() => onInspectSeal(receipt)}
              className="min-h-[42px] px-3.5 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-xs font-bold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <ShieldCheck className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
              Verify
            </button>
          )}
        </div>
      )}
    </div>
  );
}

