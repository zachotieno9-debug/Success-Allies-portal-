import { useEffect, useState } from 'react';
import { Download, QrCode, Share2, ShieldCheck } from 'lucide-react';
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
  groupConfig: GroupConfig;
  compact?: boolean;
  onInspectSeal?: (receipt: DigitalReceipt) => void;
}

export function ReceiptPreviewCard({
  receipt,
  groupConfig,
  compact = false,
  onInspectSeal,
}: ReceiptPreviewCardProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const { shortSeal } = getReceiptVerificationSeal(receipt);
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

  const waReceiptText = [
    `*SUCCESS ALLIES TAMPER-EVIDENT RECEIPT*`,
    `Receipt: ${receipt.receiptNumber} (${receipt.status.toUpperCase()})`,
    `Member: ${receipt.memberName}`,
    `Date: ${receipt.receiptDate} · ${receipt.category}`,
    `Amount: ${formatKes(receipt.amountKes)}`,
    receipt.savingsSplitKes > 0
      ? `Savings (${groupConfig.savingsPercentage}%): ${formatKes(receipt.savingsSplitKes)} · Growth (${groupConfig.growthPercentage}%): ${formatKes(receipt.growthSplitKes)}`
      : '',
    `Security Seal: ${shortSeal}`,
    `Verify online: ${qrPayload}`,
  ]
    .filter(Boolean)
    .join('\n');

  return (
    <div className="relative overflow-hidden rounded-xl border-2 border-[#0E6B38]/30 dark:border-[#6EE7A0]/30 bg-[#FAFAF8] dark:bg-[#132018] p-4 shadow-xs">
      {/* Subtle decorative inner frame */}
      <div className="pointer-events-none absolute inset-1.5 rounded-lg border border-[#C88A14]/30 dark:border-[#FBBF24]/25" />

      {/* Centered translucent Success Allies watermark */}
      <img
        src="/success-allies-logo.jpg"
        alt=""
        aria-hidden="true"
        className="pointer-events-none select-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-40 h-40 object-contain opacity-[0.09] dark:opacity-[0.11] rounded-full"
      />

      {receipt.status === 'voided' && (
        <div className="pointer-events-none select-none absolute inset-0 flex items-center justify-center">
          <span className="-rotate-12 px-4 py-1 border-2 border-red-700/70 text-red-700/70 dark:border-red-400/70 dark:text-red-400/70 font-display text-lg font-extrabold tracking-widest uppercase">
            VOIDED / REVERSED
          </span>
        </div>
      )}

      <div className="relative z-10 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#0E6B38] dark:text-[#6EE7A0]">
              <ShieldCheck className="w-3.5 h-3.5" />
              Tamper-Evident Receipt
            </div>
            <div className="font-mono-num font-bold text-sm text-[#14231B] dark:text-[#EAF2EC]">
              {receipt.receiptNumber}
            </div>
            <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
              {receipt.receiptDate} · Status:{' '}
              <span
                className={
                  receipt.status === 'valid'
                    ? 'font-semibold text-[#0E6B38] dark:text-[#6EE7A0] uppercase'
                    : 'font-semibold text-red-700 dark:text-red-400 uppercase'
                }
              >
                {receipt.status}
              </span>
            </div>
          </div>

          <div className="shrink-0 flex flex-col items-center">
            {qrDataUrl ? (
              <div className="p-1 rounded-lg bg-white border border-[#DCE5DC] shadow-2xs">
                <img
                  src={qrDataUrl}
                  alt={`QR Verification for ${receipt.receiptNumber}`}
                  className={compact ? 'w-14 h-14' : 'w-16 h-16'}
                />
              </div>
            ) : (
              <div className="w-16 h-16 rounded-lg bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] flex items-center justify-center text-[#4B5E52]">
                <QrCode className="w-6 h-6" />
              </div>
            )}
            <span className="mt-1 font-mono-num text-[9px] font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
              {shortSeal}
            </span>
          </div>
        </div>

        <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] space-y-1 border-t border-b border-[#DCE5DC]/80 dark:border-[#2A3D30] py-2">
          <div className="flex justify-between gap-2">
            <span>Member</span>
            <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC] text-right">
              {receipt.memberName}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span>Category</span>
            <span className="font-medium text-[#14231B] dark:text-[#EAF2EC] text-right">
              {receipt.category}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span>Total Paid</span>
            <span className="font-mono-num font-bold text-[#14231B] dark:text-[#EAF2EC]">
              {formatKes(receipt.amountKes)}
            </span>
          </div>
          {receipt.savingsSplitKes > 0 && (
            <div className="flex justify-between gap-2">
              <span>
                Savings ({groupConfig.savingsPercentage}%) / Growth ({groupConfig.growthPercentage}%)
              </span>
              <span className="font-mono-num">
                {formatKes(receipt.savingsSplitKes)} / {formatKes(receipt.growthSplitKes)}
              </span>
            </div>
          )}
          <div className="flex justify-between gap-2">
            <span>Ledger Ref</span>
            <span className="font-mono-num text-[11px] truncate max-w-[170px]">
              {receipt.transactionId}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span>Issued By</span>
            <span className="text-[#14231B] dark:text-[#EAF2EC]">{receipt.issuedByName}</span>
          </div>
        </div>

        <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
          {receipt.manualEntryNotice}
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void exportReceiptPdf(receipt)}
            className="flex-1 py-2 px-3 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Tamper-Evident PDF
          </button>
          <a
            href={getWhatsAppShareUrl(waReceiptText)}
            target="_blank"
            rel="noopener noreferrer"
            className="px-3.5 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-xs font-semibold text-[#A56D0A] dark:text-[#FBBF24] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] inline-flex items-center justify-center gap-1.5"
          >
            <Share2 className="w-3.5 h-3.5" />
            WhatsApp
          </a>
          {onInspectSeal && (
            <button
              type="button"
              onClick={() => onInspectSeal(receipt)}
              className="px-3 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Verify
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
