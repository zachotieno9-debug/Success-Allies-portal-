import type { jsPDF as JsPdfType } from 'jspdf';
import type {
  DigitalReceipt,
  LedgerTransaction,
  LoanClearanceCertificateRecord,
  LoanRecord,
  MembershipApplicationRecord,
  MinutesRecord,
} from '../types/portal';
import { formatKes } from './accounting';
import {
  buildReceiptQrPayload,
  generateReceiptQrDataUrl,
  getReceiptVerificationSeal,
} from './receiptSecurity';

async function renderA4QrVerificationCard(params: {
  doc: JsPdfType;
  y: number;
  watermarkUrl: string | null;
  heading: string;
  docRef: string;
  seal: string;
  line1: string;
  line2: string;
  qrPayload: string;
}): Promise<number> {
  const { doc, watermarkUrl } = params;
  const cardHeight = 36;
  let cardY = Math.max(params.y + 8, 240);
  if (cardY + cardHeight > 282) {
    doc.addPage();
    if (watermarkUrl) {
      doc.addImage(watermarkUrl, 'PNG', 57.75, 107.25, 94.5, 94.5);
    }
    cardY = 20;
  }

  const qrDataUrl = await generateReceiptQrDataUrl(params.qrPayload).catch(() => null);

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(193, 224, 205);
  doc.setLineWidth(0.45);
  doc.roundedRect(14, cardY, 182, cardHeight, 2, 2, 'FD');

  if (qrDataUrl) {
    doc.addImage(qrDataUrl, 'PNG', 16.5, cardY + 2.5, 31, 31);
  }

  doc.setDrawColor(220, 229, 220);
  doc.setLineWidth(0.3);
  doc.line(51, cardY + 4, 51, cardY + cardHeight - 4);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.8);
  doc.setTextColor(14, 107, 56);
  doc.text(params.heading, 56, cardY + 8.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(20, 35, 27);
  doc.text(`Document ID: ${params.docRef}   •   Verification Seal: ${params.seal}`, 56, cardY + 14.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(75, 94, 82);
  doc.text(params.line1, 56, cardY + 20.5);
  doc.text(params.line2, 56, cardY + 25.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.6);
  doc.setTextColor(14, 107, 56);
  doc.text('A QR scan alone is not proof of payment — confirm live status inside the official portal.', 56, cardY + 31.2);

  return cardY + cardHeight;
}

async function loadCircularReceiptLogoDataUrl(options: {
  opacity: number;
  goldRing?: boolean;
}): Promise<string | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  return new Promise((resolve) => {
    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      const timer = window.setTimeout(() => resolve(null), 2500);
      img.onload = () => {
        window.clearTimeout(timer);
        try {
          const size = 360;
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(null);
            return;
          }
          ctx.clearRect(0, 0, size, size);
          const alpha = Math.max(0.04, Math.min(1.0, options.opacity));
          const cx = size / 2;
          const cy = size / 2;
          const outerRadius = size / 2 - (options.goldRing ? 8 : 2);

          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.beginPath();
          ctx.arc(cx, cy, outerRadius, 0, Math.PI * 2);
          ctx.closePath();
          ctx.clip();
          // Zoom 6% inside circular clip so outer white edges of the source asset never show
          const zoom = 1.06;
          const drawSize = size * zoom;
          const offset = (size - drawSize) / 2;
          ctx.drawImage(img, offset, offset, drawSize, drawSize);
          ctx.restore();

          if (options.goldRing) {
            ctx.save();
            ctx.strokeStyle = '#E5B842';
            ctx.lineWidth = 10;
            ctx.beginPath();
            ctx.arc(cx, cy, outerRadius, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }
          resolve(canvas.toDataURL('image/png'));
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => {
        window.clearTimeout(timer);
        resolve(null);
      };
      img.src = '/success-allies-logo.jpg';
    } catch {
      resolve(null);
    }
  });
}

async function loadBrandAssetsForPdf(): Promise<{
  headerLogoUrl: string | null;
  watermarkUrl: string | null;
}> {
  const [headerLogoUrl, watermarkUrl] = await Promise.all([
    loadCircularReceiptLogoDataUrl({ opacity: 1.0, goldRing: true }),
    loadCircularReceiptLogoDataUrl({ opacity: 0.075, goldRing: false }),
  ]);
  return { headerLogoUrl, watermarkUrl };
}

function addBrandedPageHeaderAndWatermark(params: {
  doc: JsPdfType;
  pageWidth?: number;
  pageHeight?: number;
  title: string;
  subtitle?: string;
  headerLogoUrl: string | null;
  watermarkUrl: string | null;
}): number {
  const pageWidth = params.pageWidth ?? 210;
  const pageHeight = params.pageHeight ?? 297;
  const { doc, title, subtitle, headerLogoUrl, watermarkUrl } = params;

  doc.setFillColor(14, 107, 56);
  doc.rect(0, 0, pageWidth, 26, 'F');
  doc.setFillColor(200, 138, 20);
  doc.rect(0, 26, pageWidth, 1.8, 'F');

  if (headerLogoUrl) {
    doc.addImage(headerLogoUrl, 'PNG', 12, 3.8, 18.4, 18.4);
  }
  const textX = headerLogoUrl ? 34 : 14;

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15.5);
  doc.text('SUCCESS ALLIES', textX, 12.2);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.2);
  doc.setTextColor(235, 248, 240);
  doc.text(title, textX, 18.8);

  if (watermarkUrl) {
    const wmSize = Math.min(pageWidth, pageHeight) * 0.45;
    doc.addImage(
      watermarkUrl,
      'PNG',
      (pageWidth - wmSize) / 2,
      (pageHeight - wmSize) / 2 + 6,
      wmSize,
      wmSize
    );
  }

  if (subtitle) {
    doc.setTextColor(20, 35, 27);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(subtitle, 14, 34.5);
    return 41.5;
  }
  return 34;
}

function addBrandedPageFooter(doc: JsPdfType, footerNote: string, pageWidth = 210, pageHeight = 297): void {
  const totalPages = doc.getNumberOfPages();
  const marginX = 14;
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(200, 138, 20);
    doc.setLineWidth(0.35);
    doc.line(marginX, pageHeight - 13, pageWidth - marginX, pageHeight - 13);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    doc.setTextColor(75, 94, 82);
    doc.text(footerNote, marginX, pageHeight - 8);
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - marginX, pageHeight - 8, { align: 'right' });
  }
}

export async function exportMinutesPdf(minute: MinutesRecord): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const { headerLogoUrl, watermarkUrl } = await loadBrandAssetsForPdf();
  let y = addBrandedPageHeaderAndWatermark({
    doc,
    title: 'OFFICIAL GROUP MEETING MINUTES',
    subtitle: `Ref: ${minute.meetingNumber}  |  Date: ${minute.meetingDate} (${minute.meetingTime})  |  Status: ${minute.status.toUpperCase()}`,
    headerLogoUrl,
    watermarkUrl,
  });

  const addSection = (heading: string, content: string) => {
    if (y > 268) {
      doc.addPage();
      y = 20;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(14, 107, 56);
    doc.text(heading, 14, y);
    y += 5;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(20, 35, 27);
    const wrapped = doc.splitTextToSize(content || 'Not recorded.', 182);
    for (const line of wrapped) {
      if (y > 276) {
        doc.addPage();
        y = 20;
      }
      doc.text(line, 14, y);
      y += 4.6;
    }
    y += 4;
  };

  addSection('Meeting Title & Venue', `${minute.meetingTitle}\nVenue: ${minute.venue}`);
  addSection(
    '1. Attendance & Apologies',
    `Present: ${minute.attendeesList || 'None recorded'}\nApologies: ${minute.apologiesList || 'None recorded'}`
  );
  addSection('2. Opening Prayer', minute.openingPrayerBy ? `Led by ${minute.openingPrayerBy}` : 'Not recorded');
  addSection('3. Agenda', minute.agendaItems);
  addSection('4. Discussion Notes', minute.discussionNotes);
  addSection('5. Resolutions', minute.resolutions);
  addSection('6. Any Other Business (AOB)', minute.aob || 'None recorded');
  addSection(
    '7. Closing & Signatories',
    `${minute.closingNote || 'Adjourned.'}\nClosing Prayer: ${minute.closingPrayerBy || 'Not recorded'}\nPrepared by Secretary: ${minute.authoredByName}\nApproved by Chairperson: ${minute.approvedByName || 'Pending approval'}`
  );

  addBrandedPageFooter(doc, `Success Allies Official Meeting Minutes • ${minute.meetingNumber}`);
  doc.save(`Success-Allies-Minutes-${minute.meetingNumber}-${minute.meetingDate}.pdf`);
}

export async function exportReceiptPdf(
  receipt: DigitalReceipt,
  options?: { isSampleDemo?: boolean }
): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a5' }); // 148 x 210 mm
  const { shortSeal, hasBackendHmac } = getReceiptVerificationSeal(receipt);
  const qrPayload = receipt.qrPayload || buildReceiptQrPayload(receipt);
  const isSampleDemo = Boolean(
    options?.isSampleDemo || receipt.receiptNumber.startsWith('SA-DEMO-')
  );

  const [watermarkUrl, headerLogoUrl, qrDataUrl] = await Promise.all([
    loadCircularReceiptLogoDataUrl({ opacity: 0.08, goldRing: false }),
    loadCircularReceiptLogoDataUrl({ opacity: 1.0, goldRing: true }),
    generateReceiptQrDataUrl(qrPayload).catch(() => null),
  ]);

  // 1. Forest Green Header Banner (Width: 148mm, Height: 24mm) + Gold Accent Line
  doc.setFillColor(14, 107, 56);
  doc.rect(0, 0, 148, 24, 'F');
  doc.setFillColor(200, 138, 20);
  doc.rect(0, 24, 148, 1.3, 'F');

  if (headerLogoUrl) {
    doc.addImage(headerLogoUrl, 'PNG', 9, 3.2, 17.6, 17.6);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15.5);
  doc.setTextColor(255, 255, 255);
  doc.text('SUCCESS ALLIES', 30, 11.8);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(235, 248, 240);
  doc.text('OFFICIAL PAYMENT RECEIPT', 30, 17.6);

  // 2. Payment Status Banner
  const isRevoked = receipt.status === 'revoked';
  const isVoided = receipt.status === 'voided' || isRevoked;
  const statusLabel = isSampleDemo
    ? 'SAMPLE DESIGN ONLY'
    : isRevoked
      ? 'REVOKED'
      : receipt.status === 'voided'
        ? 'VOIDED / REVERSED'
        : 'CONFIRMED & VALID';

  if (isSampleDemo) {
    doc.setFillColor(254, 249, 237);
    doc.setDrawColor(200, 138, 20);
    doc.roundedRect(10, 28, 128, 6.8, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    doc.setTextColor(138, 90, 0);
    doc.text('SAMPLE DESIGN ONLY • NOT A VALID PAYMENT RECEIPT', 74, 32.5, { align: 'center' });
  } else if (isVoided) {
    doc.setFillColor(254, 242, 242);
    doc.setDrawColor(239, 68, 68);
    doc.roundedRect(10, 28, 128, 6.8, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    doc.setTextColor(185, 28, 28);
    doc.text(`${statusLabel} • NOT VALID PROOF OF PAYMENT`, 74, 32.5, { align: 'center' });
  } else {
    doc.setFillColor(244, 249, 245);
    doc.setDrawColor(14, 107, 56);
    doc.roundedRect(10, 28, 128, 6.8, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(14, 107, 56);
    doc.text('CONFIRMED & VALID • OFFICIAL DIGITAL RECEIPT', 74, 32.5, { align: 'center' });
  }

  // 3. Receipt Details Header & Gold Line
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(14, 107, 56);
  doc.text('RECEIPT DETAILS', 10, 41);

  doc.setDrawColor(200, 138, 20);
  doc.setLineWidth(0.45);
  doc.line(10, 42.5, 138, 42.5);

  // Centered Translucent Watermark behind fields & upper Amount box
  if (watermarkUrl) {
    doc.addImage(watermarkUrl, 'PNG', 41, 66, 66, 66);
  }

  // Compute accurate Nairobi EAT Timestamp
  let eatDateTime = receipt.issuedAtEat || '';
  if (!eatDateTime) {
    try {
      const tsDate = receipt.createdAt?.toDate?.();
      const rawDate =
        tsDate ||
        (receipt.receiptDate
          ? new Date(
              /^\d{4}-\d{2}-\d{2}$/.test(receipt.receiptDate.trim())
                ? `${receipt.receiptDate.trim()}T12:00:00Z`
                : receipt.receiptDate
            )
          : new Date());
      eatDateTime = `${new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Africa/Nairobi',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      }).format(rawDate)} EAT`.replace(/,/g, ' •');
    } catch {
      eatDateTime = `${receipt.receiptDate} • EAT`;
    }
  }

  // 4. All Official Receipt Fields Stacked Vertically (Exact Sample Layout)
  const memberCode = receipt.memberCode || 'SA-MEM-001';
  const paymentMethod = receipt.paymentMethod || 'M-Pesa';
  const mpesaRef = receipt.mpesaReference || receipt.transactionId || 'N/A';

  const fields: Array<{ label: string; val: string; bold: boolean; color?: [number, number, number] }> = [
    { label: 'RECEIPT NUMBER', val: receipt.receiptNumber, bold: true },
    { label: 'DATE & TIME (EAST AFRICA TIME)', val: eatDateTime, bold: true },
    { label: 'MEMBER NAME', val: receipt.memberName.toUpperCase(), bold: true },
    { label: 'MEMBER ID', val: memberCode, bold: true },
    { label: 'PAYMENT CATEGORY', val: receipt.category, bold: true },
    { label: 'PAYMENT METHOD', val: paymentMethod, bold: true },
    { label: 'M-PESA TRANSACTION REFERENCE', val: mpesaRef, bold: true },
    {
      label: 'PAYMENT STATUS',
      val: statusLabel,
      bold: true,
      color: isVoided ? [185, 28, 28] : [14, 107, 56],
    },
  ];

  let fy = 47.4;
  for (const field of fields) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.4);
    doc.setTextColor(92, 114, 101);
    doc.text(field.label, 10, fy);

    doc.setFont('helvetica', field.bold ? 'bold' : 'normal');
    doc.setFontSize(field.label === 'RECEIPT NUMBER' ? 9.5 : 8.3);
    if (field.color) {
      doc.setTextColor(field.color[0], field.color[1], field.color[2]);
    } else {
      doc.setTextColor(20, 35, 27);
    }
    doc.text(String(field.val).slice(0, 58), 10, fy + 3.7);
    fy += 8.8;
  }

  // 5. Prominent Amount Received Mint Box
  const amountBoxY = fy + 0.4;
  const hasSplitNote = receipt.savingsSplitKes > 0 || receipt.growthSplitKes > 0;
  const amountBoxHeight = hasSplitNote ? 20.5 : 17.2;
  doc.setFillColor(242, 248, 244);
  doc.setDrawColor(193, 224, 205);
  doc.setLineWidth(0.4);
  doc.roundedRect(10, amountBoxY, 128, amountBoxHeight, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.0);
  doc.setTextColor(14, 107, 56);
  doc.text('AMOUNT RECEIVED', 14, amountBoxY + 4.7);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16.5);
  doc.setTextColor(20, 35, 27);
  doc.text(
    `KSh ${receipt.amountKes.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
    14,
    amountBoxY + 12.4
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.8);
  doc.setTextColor(75, 94, 82);
  doc.text('KES', 127, amountBoxY + 12.4);

  if (hasSplitNote) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(75, 94, 82);
    doc.text(
      `Savings Allocation: ${formatKes(receipt.savingsSplitKes)}   •   Group Growth Allocation: ${formatKes(
        receipt.growthSplitKes
      )}`,
      14,
      amountBoxY + 17.7
    );
  }

  // 6. Redesigned High-Contrast Scannable QR Verification Card (Pure White Quiet Zone)
  const qrY = amountBoxY + amountBoxHeight + 4;
  const qrCardSize = 34;
  const qrImgSize = 30;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(193, 224, 205);
  doc.setLineWidth(0.45);
  doc.roundedRect(10, qrY, 128, qrCardSize, 2, 2, 'FD');

  if (qrDataUrl) {
    doc.addImage(qrDataUrl, 'PNG', 12, qrY + 2, qrImgSize, qrImgSize);
  }

  doc.setDrawColor(220, 229, 220);
  doc.setLineWidth(0.3);
  doc.line(44.5, qrY + 3, 44.5, qrY + qrCardSize - 3);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.0);
  doc.setTextColor(14, 107, 56);
  doc.text(isSampleDemo ? 'SCAN TO VIEW DEMO DATA' : 'SCAN TO VERIFY LIVE DATA', 48, qrY + 6.4);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.8);
  doc.setTextColor(20, 35, 27);
  doc.text(`Receipt ID: ${receipt.receiptNumber}   •   Seal: ${shortSeal}`, 48, qrY + 11.2);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.3);
  doc.setTextColor(75, 94, 82);
  doc.text(
    isSampleDemo
      ? 'This sample QR is NOT connected to the live Success Allies ledger.'
      : 'Unique QR links directly to the official Success Allies verification portal.',
    48,
    qrY + 15.6
  );
  doc.text(
    'Upload this PDF in the Treasurer Verification Desk or scan with any QR reader.',
    48,
    qrY + 19.6
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  if (isSampleDemo) {
    doc.setTextColor(138, 90, 0);
    doc.text('Status: UNVERIFIED SAMPLE • NOT SIGNED', 48, qrY + 25.0);
  } else if (isVoided) {
    doc.setTextColor(185, 28, 28);
    doc.text(`Status: ${statusLabel} (${shortSeal})`, 48, qrY + 25.0);
  } else {
    doc.setTextColor(14, 107, 56);
    doc.text(
      `Status: ${hasBackendHmac ? 'VERIFIED HMAC-SHA256 SEAL' : 'IMMUTABLE LEDGER SEAL'}`,
      48,
      qrY + 25.0
    );
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(5.7);
  doc.setTextColor(92, 114, 101);
  doc.text('Verify online before accepting — QR scan alone is not proof of payment.', 48, qrY + 29.4);

  // 7. Gold Bottom Divider & Footer Disclaimers
  const footY = Math.max(195, qrY + qrCardSize + 5.5);
  doc.setDrawColor(200, 138, 20);
  doc.setLineWidth(0.4);
  doc.line(10, footY - 3.2, 138, footY - 3.2);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.setTextColor(92, 114, 101);
  doc.text(
    `Issued by Success Allies (${receipt.issuedByName || 'Treasurer'}) • Keep this receipt for your records`,
    10,
    footY + 0.8
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.setTextColor(14, 107, 56);
  doc.text('A QR scan alone is not proof of payment. Verify status in the official portal.', 10, footY + 4.8);

  doc.save(`Success-Allies-Receipt-${receipt.receiptNumber}.pdf`);
}

export async function exportLoanDisbursementReceiptPdf(params: {
  receiptNumber: string;
  loan: LoanRecord;
  memberCode?: string;
  disbursedDate: string;
  disbursedAmountKes: number;
  disbursementRef: string;
  treasurerName: string;
}): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a5' }); // 148 x 210 mm

  const loanReceiptCore = {
    receiptNumber: params.receiptNumber,
    transactionId: params.disbursementRef,
    mpesaReference: params.disbursementRef,
    memberUid: params.loan.memberUid,
    memberName: params.loan.memberName,
    memberCode: params.memberCode || '',
    category: 'Loan Disbursement',
    amountKes: params.disbursedAmountKes,
    receiptDate: params.disbursedDate,
    savingsSplitKes: 0,
    growthSplitKes: 0,
    issuedByUid: params.treasurerName,
    status: 'valid' as const,
  };
  const { shortSeal: loanSeal } = getReceiptVerificationSeal(loanReceiptCore);
  const verifyPayload = buildReceiptQrPayload(
    loanReceiptCore,
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : undefined
  );

  const [watermarkUrl, headerLogoUrl, qrDataUrl] = await Promise.all([
    loadCircularReceiptLogoDataUrl({ opacity: 0.08, goldRing: false }),
    loadCircularReceiptLogoDataUrl({ opacity: 1.0, goldRing: true }),
    generateReceiptQrDataUrl(verifyPayload).catch(() => null),
  ]);

  // 1. Forest Green Header + Circular Gold-Ringed Logo + Gold Accent Bar
  doc.setFillColor(14, 107, 56);
  doc.rect(0, 0, 148, 24, 'F');
  doc.setFillColor(200, 138, 20);
  doc.rect(0, 24, 148, 1.3, 'F');

  if (headerLogoUrl) {
    doc.addImage(headerLogoUrl, 'PNG', 9, 3.2, 17.6, 17.6);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15.5);
  doc.setTextColor(255, 255, 255);
  doc.text('SUCCESS ALLIES', 30, 11.8);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(235, 248, 240);
  doc.text('OFFICIAL LOAN DISBURSEMENT RECEIPT', 30, 17.6);

  // 2. Confirmed Status Banner
  doc.setFillColor(244, 249, 245);
  doc.setDrawColor(14, 107, 56);
  doc.roundedRect(10, 28, 128, 6.8, 1.5, 1.5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  doc.setTextColor(14, 107, 56);
  doc.text('CONFIRMED & VALID • OFFICIAL LOAN DISBURSEMENT RECEIPT', 74, 32.5, { align: 'center' });

  // 3. Details Heading & Gold Rule
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(14, 107, 56);
  doc.text('DISBURSEMENT DETAILS', 10, 41);

  doc.setDrawColor(200, 138, 20);
  doc.setLineWidth(0.45);
  doc.line(10, 42.5, 138, 42.5);

  // Centered Translucent Success Allies Watermark
  if (watermarkUrl) {
    doc.addImage(watermarkUrl, 'PNG', 41, 66, 66, 66);
  }

  const fields: Array<{ label: string; val: string; color?: [number, number, number] }> = [
    { label: 'DISBURSEMENT RECEIPT NUMBER', val: params.receiptNumber },
    { label: 'DISBURSED DATE (EAST AFRICA TIME)', val: `${params.disbursedDate} • EAT` },
    { label: 'BORROWER FULL NAME', val: params.loan.memberName.toUpperCase() },
    { label: 'MEMBER ID', val: params.memberCode || 'Verified Member' },
    { label: 'LOAN REFERENCE & POLICY', val: `${params.loan.id || 'N/A'} • ${params.loan.interestRatePercent || 3}% / mo reducing balance` },
    {
      label: 'REPAYMENT PLAN & FIRST / NEXT DUE DATE',
      val: `${params.loan.repaymentFrequency || 'monthly'} (${formatKes(
        params.loan.nextInstallmentKes || params.loan.proposedInstallmentKes || params.disbursedAmountKes
      )}) • Due ${params.loan.nextDueDate || params.loan.dueDate || 'As agreed'}`,
    },
    { label: 'PAYOUT REFERENCE CODE', val: params.disbursementRef },
    { label: 'DISBURSEMENT STATUS', val: 'DISBURSED & POSTED TO LEDGER', color: [14, 107, 56] },
  ];

  let fy = 47.4;
  for (const field of fields) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.4);
    doc.setTextColor(92, 114, 101);
    doc.text(field.label, 10, fy);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(field.label === 'DISBURSEMENT RECEIPT NUMBER' ? 9.5 : 8.1);
    if (field.color) {
      doc.setTextColor(field.color[0], field.color[1], field.color[2]);
    } else {
      doc.setTextColor(20, 35, 27);
    }
    doc.text(String(field.val).slice(0, 62), 10, fy + 3.7);
    fy += 8.8;
  }

  // 5. Mint Amount Disbursed Box
  const amountBoxY = fy + 0.4;
  doc.setFillColor(242, 248, 244);
  doc.setDrawColor(193, 224, 205);
  doc.setLineWidth(0.4);
  doc.roundedRect(10, amountBoxY, 128, 17.5, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.0);
  doc.setTextColor(14, 107, 56);
  doc.text('AMOUNT DISBURSED', 14, amountBoxY + 4.7);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16.5);
  doc.setTextColor(20, 35, 27);
  doc.text(
    `KSh ${params.disbursedAmountKes.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
    14,
    amountBoxY + 12.4
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.8);
  doc.setTextColor(75, 94, 82);
  doc.text('KES', 127, amountBoxY + 12.4);

  // 6. Redesigned High-Contrast Scannable QR Verification Card
  const qrY = amountBoxY + 21.5;
  const qrCardSize = 34;
  const qrImgSize = 30;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(193, 224, 205);
  doc.setLineWidth(0.45);
  doc.roundedRect(10, qrY, 128, qrCardSize, 2, 2, 'FD');

  if (qrDataUrl) {
    doc.addImage(qrDataUrl, 'PNG', 12, qrY + 2, qrImgSize, qrImgSize);
  }

  doc.setDrawColor(220, 229, 220);
  doc.setLineWidth(0.3);
  doc.line(44.5, qrY + 3, 44.5, qrY + qrCardSize - 3);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.0);
  doc.setTextColor(14, 107, 56);
  doc.text('OFFICIAL LEDGER RECORD', 48, qrY + 6.4);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.8);
  doc.setTextColor(20, 35, 27);
  doc.text(`Receipt ID: ${params.receiptNumber}   •   Seal: ${loanSeal}`, 48, qrY + 11.2);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.3);
  doc.setTextColor(75, 94, 82);
  doc.text(
    'This official receipt confirms loan payout recorded in the Success Allies ledger.',
    48,
    qrY + 15.6
  );
  doc.text(
    'Simple reducing-balance interest accrues only on remaining unpaid principal.',
    48,
    qrY + 19.6
  );
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.setTextColor(14, 107, 56);
  doc.text(`Issued by Treasurer: ${params.treasurerName}`, 48, qrY + 25.0);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(5.7);
  doc.setTextColor(92, 114, 101);
  doc.text('Upload this PDF in the Treasurer Verification Desk or scan with any QR reader.', 48, qrY + 29.4);

  // 7. Gold Bottom Divider & Official Disclaimer
  const footY = Math.max(195, qrY + qrCardSize + 5.5);
  doc.setDrawColor(200, 138, 20);
  doc.setLineWidth(0.4);
  doc.line(10, footY - 3.2, 138, footY - 3.2);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.setTextColor(92, 114, 101);
  doc.text(
    `Issued by Success Allies (${params.treasurerName}) • Keep this receipt for your records`,
    10,
    footY + 0.8
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.setTextColor(14, 107, 56);
  doc.text('Verify loan balances and repayment schedules directly in your official portal.', 10, footY + 4.8);

  doc.save(`Success-Allies-Loan-Disbursement-${params.receiptNumber}.pdf`);
}

export async function exportLoanClearanceCertificatePdf(
  cert: LoanClearanceCertificateRecord
): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const { headerLogoUrl, watermarkUrl } = await loadBrandAssetsForPdf();

  let y = addBrandedPageHeaderAndWatermark({
    doc,
    title: 'OFFICIAL LOAN CLEARANCE CERTIFICATE',
    subtitle: `Certificate Ref: ${cert.certificateNumber}  |  Clearance Date: ${cert.clearanceDate}${cert.isReissue ? '  |  AUTHORIZED REISSUE' : ''}`,
    headerLogoUrl,
    watermarkUrl,
  });

  // Outer formal certificate frame
  doc.setDrawColor(200, 138, 20);
  doc.setLineWidth(0.8);
  doc.rect(12, y - 2, 186, 210);
  doc.setDrawColor(14, 107, 56);
  doc.setLineWidth(0.3);
  doc.rect(14.5, y + 0.5, 181, 205);

  y += 14;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(14, 107, 56);
  doc.text('CERTIFICATE OF FULL LOAN CLEARANCE', 105, y, { align: 'center' });

  y += 8;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(75, 94, 82);
  const intro = doc.splitTextToSize(
    `This is to formally certify that the Success Allies loan detailed below has been fully repaid and cleared in good standing with an outstanding principal and interest balance of KSh 0.`,
    162
  );
  doc.text(intro, 105, y, { align: 'center' });
  y += 18;

  const detailRows: Array<[string, string]> = [
    ['Member Full Name', cert.memberName],
    ['Member Code', cert.memberCode || 'Verified Member'],
    ['Loan Reference ID', cert.loanId],
    ['Certificate Reference No.', cert.certificateNumber],
    ['Original Principal Disbursed', formatKes(cert.originalPrincipalKes)],
    ['Total Interest Paid', formatKes(cert.totalInterestPaidKes)],
    ['Total Amount Repaid', formatKes(cert.totalAmountRepaidKes)],
    ['Disbursement Date', cert.disbursementDate || 'Recorded'],
    ['Final Repayment Date', cert.finalRepaymentDate || cert.clearanceDate],
    ['Official Clearance Date', cert.clearanceDate],
    ['Remaining Balance', 'KSh 0 (Cleared in Full)'],
    ['Authorized Issuing Officer', `${cert.authorizedByName} (${cert.authorizedByRole.toUpperCase()})`],
  ];

  doc.setFillColor(246, 249, 246);
  doc.rect(22, y - 4, 166, detailRows.length * 10.5 + 8, 'F');
  doc.setDrawColor(220, 229, 220);
  doc.rect(22, y - 4, 166, detailRows.length * 10.5 + 8);

  let ry = y + 4;
  for (const [label, value] of detailRows) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(75, 94, 82);
    doc.text(label, 28, ry);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(20, 35, 27);
    doc.text(String(value).slice(0, 58), 96, ry);
    ry += 10.5;
  }

  y = ry + 10;

  if (cert.isReissue && cert.reissueReason) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(165, 109, 10);
    doc.text(`Reissue Note: ${cert.reissueReason}`, 22, y);
    y += 8;
  }

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(8.5);
  doc.setTextColor(75, 94, 82);
  const foot = doc.splitTextToSize(
    'Verified against immutable Success Allies Firestore repayment and ledger records. Keep this certificate for your official group and personal financial records.',
    166
  );
  doc.text(foot, 22, y);

  const certCore = {
    receiptNumber: cert.certificateNumber,
    transactionId: cert.loanId,
    mpesaReference: cert.certificateNumber,
    memberUid: cert.memberUid || cert.memberName,
    memberName: cert.memberName,
    memberCode: cert.memberCode || '',
    category: 'Loan Clearance Certificate',
    amountKes: cert.totalAmountRepaidKes,
    receiptDate: cert.clearanceDate,
    savingsSplitKes: 0,
    growthSplitKes: 0,
    issuedByUid: cert.authorizedByUid || cert.authorizedByName,
    status: 'valid' as const,
  };
  const { shortSeal: certSeal } = getReceiptVerificationSeal(certCore);
  const certQrPayload = buildReceiptQrPayload(
    certCore,
    typeof window !== 'undefined' && window.location?.origin ? window.location.origin : undefined
  );
  await renderA4QrVerificationCard({
    doc,
    y: Math.max(y + 6, 238),
    watermarkUrl,
    heading: 'SCAN TO VERIFY CERTIFICATE',
    docRef: cert.certificateNumber,
    seal: certSeal,
    line1: `Certifies full loan clearance (${formatKes(cert.totalAmountRepaidKes)} repaid, balance KSh 0).`,
    line2: 'Upload this PDF in the Treasurer Verification Desk or scan with any QR reader.',
    qrPayload: certQrPayload,
  });

  addBrandedPageFooter(doc, `Success Allies Official Loan Clearance Certificate • ${cert.certificateNumber}`);
  doc.save(`Success-Allies-Loan-Clearance-${cert.certificateNumber}.pdf`);
}

export async function exportMembershipApplicationPdf(
  app: MembershipApplicationRecord
): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const { headerLogoUrl, watermarkUrl } = await loadBrandAssetsForPdf();

  let y = addBrandedPageHeaderAndWatermark({
    doc,
    title: 'PROSPECTIVE MEMBERSHIP APPLICATION RECORD',
    subtitle: `Applicant: ${app.fullName}  |  Status: ${app.status.replace(/_/g, ' ').toUpperCase()}`,
    headerLogoUrl,
    watermarkUrl,
  });

  const rows: Array<[string, string]> = [
    ['Applicant Full Name', app.fullName],
    ['Phone Number', app.phone],
    ['Email Address', app.email],
    ['Occupation / Status', app.occupationOrStatus || 'Not specified'],
    [
      'Planned Monthly Savings',
      app.monthlySavingsCommitmentKes > 0
        ? formatKes(app.monthlySavingsCommitmentKes)
        : 'Not specified',
    ],
    ['Referrer Name', app.referrerName || 'Not specified'],
    ['Referrer Phone', app.referrerPhone || 'Not specified'],
    ['Referrer Verification', app.referrerVerificationStatus.replace(/_/g, ' ').toUpperCase()],
    ['Interview Status', app.interviewStatus.replace(/_/g, ' ').toUpperCase()],
    ['Rules & Policies Accepted', app.acceptedRules ? 'Yes' : 'No'],
    ['12-Month Loan Gate Accepted', app.acknowledgedLoanTenureRule ? 'Yes' : 'No'],
    ['Accuracy Confirmed', app.confirmedTruthfulness ? 'Yes' : 'No'],
    ['Privacy Policy Accepted', app.acceptedPrivacyDraft ? 'Yes' : 'No'],
  ];

  doc.setFillColor(246, 249, 246);
  doc.rect(14, y - 3, 182, rows.length * 8 + 6, 'F');
  doc.setDrawColor(220, 229, 220);
  doc.rect(14, y - 3, 182, rows.length * 8 + 6);

  let ry = y + 3;
  for (const [label, value] of rows) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(75, 94, 82);
    doc.text(label, 18, ry);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(20, 35, 27);
    doc.text(String(value).slice(0, 62), 78, ry);
    ry += 8;
  }

  y = ry + 8;

  const addTextBlock = (heading: string, content: string) => {
    if (y > 266) {
      doc.addPage();
      y = 20;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(14, 107, 56);
    doc.text(heading, 14, y);
    y += 5;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.2);
    doc.setTextColor(20, 35, 27);
    const wrapped = doc.splitTextToSize(content || 'None recorded.', 182);
    for (const line of wrapped) {
      if (y > 276) {
        doc.addPage();
        y = 20;
      }
      doc.text(line, 14, y);
      y += 4.6;
    }
    y += 4;
  };

  addTextBlock('Reason for Joining Success Allies', app.reason);
  addTextBlock('Chairperson Screening & Interview Notes', app.interviewNotes || 'No screening notes recorded yet.');
  addTextBlock(
    'Decision Summary',
    `${app.decisionReason || 'Pending decision.'}${app.reviewedByName ? `\nReviewed by: ${app.reviewedByName} (${app.reviewedAtIso || ''})` : ''}`
  );

  const safeSlug = app.fullName.trim().replace(/[^a-zA-Z0-9]+/g, '-').slice(0, 32) || 'Applicant';
  addBrandedPageFooter(doc, `Success Allies Membership Application • ${app.fullName}`);
  doc.save(`Success-Allies-Application-${safeSlug}.pdf`);
}

export async function exportStatementPdf(params: {
  title: string;
  dateRangeLabel: string;
  openingBalanceKes: number;
  creditsKes: number;
  debitsKes: number;
  closingBalanceKes: number;
  outstandingLoansKes: number;
  transactions: LedgerTransaction[];
}): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const { headerLogoUrl, watermarkUrl } = await loadBrandAssetsForPdf();
  let y = addBrandedPageHeaderAndWatermark({
    doc,
    title: params.title,
    subtitle: `Period: ${params.dateRangeLabel}  |  Currency: KES`,
    headerLogoUrl,
    watermarkUrl,
  });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Summary Balances (Derived from Posted Ledger)', 14, y);
  y += 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  const summaryLines = [
    `Opening Balance: ${formatKes(params.openingBalanceKes)}    |    Period Credits: ${formatKes(params.creditsKes)}`,
    `Period Debits: ${formatKes(params.debitsKes)}    |    Closing Balance: ${formatKes(params.closingBalanceKes)}`,
    `Outstanding Loans: ${formatKes(params.outstandingLoansKes)}`,
  ];
  for (const line of summaryLines) {
    doc.text(line, 14, y);
    y += 5.5;
  }

  y += 4;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(14, 107, 56);
  doc.text('Date', 14, y);
  doc.text('Member', 38, y);
  doc.text('Type / Category', 76, y);
  doc.text('Ref', 124, y);
  doc.text('Amount (KES)', 166, y);
  y += 2;
  doc.setDrawColor(220, 229, 220);
  doc.line(14, y, 196, y);
  y += 5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(20, 35, 27);

  if (params.transactions.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(9);
    doc.setTextColor(92, 114, 101);
    doc.text(
      'No posted ledger transactions recorded for this period yet.',
      105,
      y + 6,
      { align: 'center' }
    );
    y += 14;
  } else {
    for (const tx of params.transactions) {
      if (y > 232) {
        doc.addPage();
        if (watermarkUrl) {
          doc.addImage(watermarkUrl, 'PNG', 57.75, 107.25, 94.5, 94.5);
        }
        y = 20;
      }
      const sign = tx.direction === 'credit' ? '+' : '-';
      doc.text(tx.transactionDate, 14, y);
      doc.text(tx.memberName.slice(0, 18), 38, y);
      doc.text(`${tx.type}`.slice(0, 24), 76, y);
      doc.text((tx.receiptNumber || tx.referenceNumber).slice(0, 18), 124, y);
      doc.text(`${sign}${formatKes(tx.amountKes)}`, 166, y);
      y += 5.5;
    }
  }

  const stmtDateStamp = params.dateRangeLabel.replace(/[^0-9]/g, '').slice(0, 8) || new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const stmtRef = `SA-STMT-${stmtDateStamp}-${String(params.transactions.length).padStart(3, '0')}${String(
    Math.abs(Math.round(params.closingBalanceKes)) % 1000
  ).padStart(3, '0')}`;
  const stmtCore = {
    receiptNumber: stmtRef,
    transactionId: `${stmtDateStamp}-${params.transactions.length}`,
    mpesaReference: stmtRef,
    memberUid: params.title.slice(0, 48),
    memberName: params.title.slice(0, 64),
    category: 'Financial Statement',
    amountKes: params.closingBalanceKes,
    receiptDate: params.dateRangeLabel.slice(0, 20),
    savingsSplitKes: params.creditsKes,
    growthSplitKes: params.debitsKes,
    issuedByUid: 'success_allies_ledger',
    status: 'valid' as const,
  };
  const { shortSeal: stmtSeal } = getReceiptVerificationSeal(stmtCore);
  const stmtQrPayload = buildReceiptQrPayload(
    stmtCore,
    typeof window !== 'undefined' && window.location?.origin ? window.location.origin : undefined
  );
  await renderA4QrVerificationCard({
    doc,
    y,
    watermarkUrl,
    heading: 'SCAN TO VERIFY OFFICIAL STATEMENT',
    docRef: stmtRef,
    seal: stmtSeal,
    line1: `Derived from posted ledger (${params.transactions.length} tx · Closing: ${formatKes(params.closingBalanceKes)}).`,
    line2: 'Each statement carries a unique ID & QR seal. Verify live balances inside the portal.',
    qrPayload: stmtQrPayload,
  });

  addBrandedPageFooter(
    doc,
    `Success Allies Official Financial Statement • Ref: ${stmtRef} • Period: ${params.dateRangeLabel}`
  );
  doc.save(`Success-Allies-Statement-${params.dateRangeLabel.replace(/\s+/g, '_')}.pdf`);
}

type ManualScopeRole = 'all' | 'member' | 'treasurer' | 'secretary' | 'chairperson' | 'admin';

interface ManualBlock {
  type: 'section' | 'subheading' | 'paragraph' | 'bullet' | 'callout';
  text: string;
  title?: string;
  roles?: ManualScopeRole[];
}

const USER_MANUAL_BLOCKS: ManualBlock[] = [
  {
    type: 'callout',
    title: 'QUICK START & PORTAL SECURITY',
    text:
      'Portal URL: https://success-allies-2026-za.web.app/  |  Timezone: Africa/Nairobi (EAT, UTC+3).\n' +
      'Security Auto-Lock: Whenever you switch away from or leave the portal tab, your session automatically locks and requires signing in again so your private savings, receipts, and minutes stay protected. Only verified, Chairperson-approved accounts can access dashboards and SAVA.',
  },
  { type: 'section', text: '1. PORTAL NAVIGATION & ACCOUNT BASICS' },
  {
    type: 'paragraph',
    text:
      'After signing in with your verified email and password, the portal displays only the workspaces permitted for your assigned role. On desktop, use the left sidebar; on mobile, use the bottom bar or top-left menu icon.',
  },
  {
    type: 'bullet',
    text: 'All Approved Members see: My Member Account, Announcements & Calendar, Member Directory, and Profile & Security.',
  },
  {
    type: 'bullet',
    roles: ['treasurer', 'secretary', 'chairperson', 'admin'],
    text: 'Officers additionally see their dedicated desk: Treasurer Finance (Treasurer), Secretary Desk (Secretary), and Chairperson Oversight (Chairperson). SAVA Knowledge Base Management is restricted exclusively to the Web Admin.',
  },
  {
    type: 'bullet',
    text: 'Dark / Light Mode & Sign Out: Use the Sun/Moon button in the top header to switch themes, and Sign Out in the sidebar or mobile header when finished.',
  },

  { type: 'section', text: '2. MONDAY 7:00 PM MEETING REMINDER & CHECK-IN GUIDE' },
  {
    type: 'paragraph',
    text:
      'Success Allies meets weekly on Mondays at 9:10 PM EAT (Africa/Nairobi) on Google Meet (link shared at 9:00 PM EAT). Portal self check-in opens automatically at 7:00 PM EAT every Monday and tracks attendance in East Africa Time:',
  },
  {
    type: 'bullet',
    text: '7:00 PM – 9:10 PM EAT (On-Time Window): Tap "Register as Present (KSh 0)" inside My Overview. Zero penalty.',
  },
  {
    type: 'bullet',
    text: '9:10:01 PM – 9:15:00 PM EAT (Late Window): Button turns amber ("Register Late"). Proposed fine KSh 50 (configurable by Chairperson).',
  },
  {
    type: 'bullet',
    text: 'Past 9:15:00 PM EAT (Cutoff): Unchecked members are flagged as Missed Cutoff (proposed fine KSh 100).',
  },
  {
    type: 'callout',
    title: 'CHAIRPERSON VERIFICATION GUARD (NO BLIND AUTO-FINES)',
    text:
      'Proposed late or cutoff penalties are NEVER charged immediately to your financial ledger. Every self check-in and cutoff record stays pending until the Chairperson verifies real meeting attendance and confirms or waives the penalty.',
  },
  { type: 'subheading', text: 'How to Set Up Automatic 7:00 PM EAT Reminders' },
  {
    type: 'paragraph',
    text:
      'Use any (or all) of these four built-in reminder tools found under My Member Account -> My Overview (inside the Monday Meeting Check-In & 7:00 PM EAT Alerts card) or under Announcements & Calendar:',
  },
  {
    type: 'bullet',
    text: 'Option A — Phone Alarm Calendar File (.ics) [Recommended]: Tap "Phone Alarm (.ics)" to download success-allies-monday-reminder.ics, then open it on Android, iPhone, Outlook, or Apple Calendar and tap Add/Save. It creates a weekly repeating Monday event with TWO built-in alarms: Alarm 1 at 7:00 PM EAT (130 minutes before the 9:10 PM meeting) and Alarm 2 at 9:00 PM EAT (10 minutes before the Present deadline).',
  },
  {
    type: 'bullet',
    text: 'Option B — Google Calendar Weekly 7:00 PM Reminder: Tap "Google Calendar". A recurring weekly Monday event from 7:00 PM to 7:15 PM EAT ("Success Allies Reminder: Meeting at 9:10 PM EAT") opens pre-filled with the portal link. Tap Save in Google Calendar and make sure your phone/desktop Google Calendar notifications are turned on.',
  },
  {
    type: 'bullet',
    text: 'Option C — In-Portal 7:00 PM Browser Alerts: On the Monday Check-In card, tap "Enable 7:00 PM Alerts" and click Allow when your browser asks for notification permission. Once enabled, keeping the portal open or opening it after 7:00 PM EAT on Monday shows both a top reminder banner ("Go to Check-In") and a system notification.',
  },
  {
    type: 'bullet',
    roles: ['secretary', 'chairperson', 'admin'],
    text: 'Option D — Secretary 7:00 PM WhatsApp Reminder: In Secretary Desk -> Meetings & Attendance, the Secretary can tap "Share 7 PM Reminder" to send the ready-made WhatsApp reminder to the group.',
  },

  { type: 'section', text: '3. MY MEMBER ACCOUNT DASHBOARD (ALL MEMBERS)' },
  {
    type: 'paragraph',
    text:
      'Every approved member lands on My Member Account. All balances are computed live from immutable posted ledger transactions. Use the top-right "Export My Statement PDF" button anytime for an A4 statement.',
  },
  {
    type: 'bullet',
    text: 'My Overview: Shows 4 live cards—My Individual Savings (75% default share), Total Contributed (including 25% Group Growth share), Outstanding Loan Balance & eligibility status, and Digital Receipts count & Net Fines Owed—plus the Monday Check-In card, Weekly Contribution Progress bar, Recent Announcements, and Upcoming Meeting details.',
  },
  {
    type: 'bullet',
    text: 'Statement & Contributions: Displays your complete personal ledger table (date, type, description, receipt/reference, status, +/- KES amount) and a "Download PDF Statement" button.',
  },
  {
    type: 'bullet',
    text: 'Digital Receipts: Lists your numbered receipts (SA-YYYYMMDD-XXXX) with 75% Savings / 25% Growth breakdown. Tap "Receipt PDF" for an official A5 PDF or "WhatsApp" to share receipt details.',
  },
  {
    type: 'bullet',
    text: 'Loans & Eligibility: Checks both the group inaugural year (from 26 October 2026 -> eligible 26 October 2027) and your individual 12-month membership anniversary, displays your preliminary SAVA /100 Loan Rating, 3% per month simple reducing-balance interest simulator, irregular student repayment source options (e.g., Family support, HELB upkeep, Small business, Casual work), active balances, Loan Disbursement Receipt PDFs, and Loan Clearance Certificate PDFs.',
  },
  {
    type: 'bullet',
    text: 'Approved Minutes: Search Chairperson-published minutes by title, meeting number, date, or resolution. Open any record to read it or download its Official Minutes PDF / share via WhatsApp.',
  },

  { type: 'section', roles: ['treasurer', 'admin'], text: '4. TREASURER FINANCE DASHBOARD (TREASURER)' },
  {
    type: 'paragraph',
    roles: ['treasurer', 'admin'],
    text:
      'The Treasurer manages weekly contributions, M-Shwari manual holding logs, ledger integrity, Stage 1 loan financial assessments, disbursements, repayments, clearance certificates, and anomaly alerts.',
  },
  {
    type: 'bullet',
    roles: ['treasurer', 'admin'],
    text: 'Weekly Contributions & Multi-SMS M-Pesa Screening: Paste one or multiple Safaricom M-Pesa confirmation SMS messages. SAVA extracts codes, KES amounts, dates/times, inbound vs outbound ("sent") direction, masked phone numbers, and member matches—auto-selecting unique first-name matches while forcing manual choice when names are shared (e.g., multiple Zacheus members). Review any duplicate code or mismatch flags in the batch table before posting the 75% Savings / 25% Growth split.',
  },
  {
    type: 'bullet',
    roles: ['treasurer', 'admin'],
    text: 'Standalone Group Entries: Record M-Shwari deposits/transfers, group expenses, member savings withdrawals, or manual adjustments inside the Weekly Contributions tab.',
  },
  {
    type: 'bullet',
    roles: ['treasurer', 'admin'],
    text: 'Member Balances: Inspect every approved member’s individual savings, growth contribution, and weekly paid/behind status, with one-click shortcut to record a contribution.',
  },
  {
    type: 'bullet',
    roles: ['treasurer', 'admin'],
    text: 'Ledger & Reversals: Filter all transactions. Direct deletions are blocked for audit integrity. To fix an error, tap Reverse, enter a mandatory reason, and confirm—companion 75%/25% split lines and the linked digital receipt are automatically voided.',
  },
  {
    type: 'bullet',
    roles: ['treasurer', 'admin'],
    text: 'Loans & SAVA Assessment Centre: Perform Stage 1 loan reviews (verified 75% savings, SAVA /100 rating, uncommitted funds, 3% reducing-balance affordability), forward recommendations to Chairperson, disburse Chairperson-approved loans with Loan Disbursement Receipt PDFs, record repayments, initiate/counter-approve dual-officer savings recovery on defaults, and generate official Loan Clearance Certificate PDFs once balance reaches KSh 0.',
  },
  {
    type: 'bullet',
    roles: ['treasurer', 'admin'],
    text: 'Alerts & Statements: Screen portfolio transactions for duplicate codes or inconsistencies in the Alerts tab (non-accusatory screening), and export A4 Financial Statement PDFs.',
  },

  { type: 'section', roles: ['secretary', 'admin'], text: '5. SECRETARY DESK DASHBOARD (SECRETARY)' },
  {
    type: 'bullet',
    roles: ['secretary', 'admin'],
    text: 'Meetings & Attendance: Schedule or edit weekly meetings (configurable date, time, Google Meet link/venue, prayers, agenda). Use the Member Attendance Roll Call (Present / Late / Apology / Absent), monitor live Monday check-ins, tap "Share 7 PM Reminder" for WhatsApp, or tap "Flag 9:15 PM Cutoff" to send unchecked members to the Chairperson.',
  },
  {
    type: 'bullet',
    roles: ['secretary', 'admin'],
    text: 'Minutes Studio & Archive: Link a scheduled meeting, enter attendees, apologies, prayers, agenda, discussion notes, resolutions, and AOB, preview fact-preserving formatted minutes, Save Draft, or Submit to Chairperson. Use "Import Oct–Nov 2026 Archive" to load historical minutes for Chairperson sign-off, and export Official A4 Minutes PDFs or WhatsApp summaries.',
  },

  { type: 'section', roles: ['chairperson', 'admin'], text: '6. CHAIRPERSON OVERSIGHT DASHBOARD (CHAIRPERSON)' },
  {
    type: 'bullet',
    roles: ['chairperson', 'admin'],
    text: 'Members & Roles: Approve or reject new member registrations, assign Member Codes (SA-XXX), suspend or reactivate accounts, and assign roles (protected by the single-office guard so only one Chairperson, Treasurer, and Secretary hold office at a time).',
  },
  {
    type: 'bullet',
    roles: ['chairperson', 'admin'],
    text: 'Attendance & Penalties: Verify Monday check-ins and missed cutoffs. Choose Confirm Present (KSh 0), Confirm Penalty (posts fine to member ledger), or Waive Penalty (KSh 0).',
  },
  {
    type: 'bullet',
    roles: ['chairperson', 'admin'],
    text: 'Minutes Review: Inspect submitted minutes (including historical archives), Approve & Publish (which makes them visible to members and indexes them into SAVA), Return with revision notes, or Archive.',
  },
  {
    type: 'bullet',
    roles: ['chairperson', 'admin'],
    text: 'Loan Approvals & Alerts: Exercise Stage 2 final approval authority after Treasurer Stage 1 assessment, set approved terms (3% per month reducing balance), oversee overdue loans and dual-officer savings recovery, review Fraud & Anomaly Alerts, and download clearance certificates.',
  },
  {
    type: 'bullet',
    roles: ['chairperson', 'admin'],
    text: 'Group Policy Rules & Official Contacts: Update weekly contribution target, 75%/25% split ratios, provisional loan multiplier, late/absence penalty amounts, meeting day/time, confirmed inaugural date (2026-10-26), loan interest policy, and protected Official Support Contacts.',
  },
  {
    type: 'bullet',
    roles: ['chairperson', 'admin'],
    text: 'Audit Log: Inspect immutable chronological logs of approvals, postings, reversals, clearances, anomaly resolutions, policy changes, and governance actions.',
  },

  { type: 'section', text: '7. SHARED PORTAL TOOLS (NOTIFICATIONS, KNOWLEDGE & PROFILE)' },
  {
    type: 'bullet',
    text: 'Top-Header Notification Bell & Reminders: Receive deduplicated in-app alerts for loan stage transitions, upcoming/overdue repayments, clearance certificates, and anomaly flags.',
  },
  {
    type: 'bullet',
    text: 'Announcements & Calendar: Read or pin group notices (officers can publish) and access the Monday 7:00 PM .ics and Google Calendar reminder tools.',
  },
  {
    type: 'bullet',
    text: 'Member Directory: View approved members, Member Codes, roles, and join dates. Personal phone numbers, emails, and savings remain private.',
  },
  {
    type: 'bullet',
    text: 'Profile & Security: Update your display name, private phone, and next of kin; send a password reset email; or change your password directly under "Change Your Password Directly".',
  },
  {
    type: 'bullet',
    roles: ['admin'],
    text: 'Chatbot Knowledge (Web Admin Only): Upload PDF/text guides or official minutes to SAVA’s Knowledge Base (sensitive credentials/passwords are automatically redacted before storage).',
  },

  { type: 'section', text: 'HOW TO USE SAVA (SUCCESS ALLIES VIRTUAL ASSISTANT)' },
  {
    type: 'paragraph',
    text:
      'SAVA appears as a small floating button in the bottom-right corner ONLY after you sign in with a verified, approved account. SAVA runs privately inside the portal using deterministic rules, role-scoped manuals, and your approved Firebase records—zero paid external AI APIs are used, and member privacy boundaries are strictly enforced.',
  },
  {
    type: 'bullet',
    text: 'Chat Tab: Ask natural questions like "Hello SAVA", "How much loan can I get?", "What is the latest group announcement?", "How do I register for a meeting?", or "How do I download my statement?". SAVA enforces role-scoped manual boundaries and never exposes another member’s private balances or officer-only instructions to ordinary members.',
  },
  {
    type: 'bullet',
    text: 'Contacts Tab: View protected Official Support Contacts with one-tap Call buttons for Chairperson, Secretary, and Treasurer, optional WhatsApp for the Treasurer, and email for Technical Support (help.successallies2026@gmail.com).',
  },
  {
    type: 'bullet',
    roles: ['treasurer', 'admin'],
    text: 'Treasurer Finance Wizards (Treasurer Only): Switch to "Finance Wizards" inside SAVA for the M-Pesa SMS Wizard or Ledger Reversal Wizard.',
  },
  {
    type: 'bullet',
    roles: ['secretary', 'admin'],
    text: 'Secretary Minutes Wizard (Secretary Only): Switch to "Minutes Wizard" inside SAVA to run the 13-Step Guided Minutes Interview, import the Oct–Nov 2026 archive, preview formal minutes, save/submit to the Chairperson, and export PDF or WhatsApp summaries.',
  },
];

export function filterUserManualBlocksForRole(roleInput?: string): ManualBlock[] {
  const normalized = (roleInput || 'member').trim().toLowerCase() as ManualScopeRole;
  const resolvedRole: ManualScopeRole =
    normalized === 'treasurer' ||
    normalized === 'secretary' ||
    normalized === 'chairperson' ||
    normalized === 'admin'
      ? normalized
      : 'member';

  return USER_MANUAL_BLOCKS.filter((block) => {
    if (!block.roles || block.roles.length === 0) return true;
    return block.roles.includes('all') || block.roles.includes(resolvedRole);
  });
}

export async function buildUserManualPdfDoc(options?: {
  roleLabel?: string;
}): Promise<JsPdfType> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });

  const pageWidth = 210;
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  const maxY = 278;

  const roleText = options?.roleLabel
    ? `Prepared for Role: ${options.roleLabel.toUpperCase()}  |  `
    : '';
  const generatedDate = new Date().toISOString().slice(0, 10);

  const { headerLogoUrl, watermarkUrl } = await loadBrandAssetsForPdf();

  let y = addBrandedPageHeaderAndWatermark({
    doc,
    title: 'OFFICIAL PORTAL, 7:00 PM MEETING REMINDER & SAVA USER MANUAL',
    subtitle: `${roleText}Live Portal: https://success-allies-2026-za.web.app/  |  Updated: ${generatedDate}`,
    headerLogoUrl,
    watermarkUrl,
  });

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > maxY) {
      doc.addPage();
      doc.setFillColor(14, 107, 56);
      doc.rect(0, 0, pageWidth, 8, 'F');
      doc.setFillColor(200, 138, 20);
      doc.rect(0, 8, pageWidth, 1.2, 'F');
      y = 18;
    }
  };

  const blocksForRole = filterUserManualBlocksForRole(options?.roleLabel);

  for (const block of blocksForRole) {
    if (block.type === 'section') {
      ensureSpace(14);
      y += 2;
      doc.setFillColor(243, 246, 243);
      doc.rect(marginX, y - 4.5, contentWidth, 7.5, 'F');
      doc.setFillColor(14, 107, 56);
      doc.rect(marginX, y - 4.5, 2.2, 7.5, 'F');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.setTextColor(14, 107, 56);
      doc.text(block.text, marginX + 5, y + 0.5);
      y += 7;
    } else if (block.type === 'subheading') {
      ensureSpace(9);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(165, 109, 10);
      doc.text(block.text, marginX, y);
      y += 5;
    } else if (block.type === 'paragraph') {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(20, 35, 27);
      const lines = doc.splitTextToSize(block.text, contentWidth);
      ensureSpace(lines.length * 4.4 + 2);
      for (const line of lines) {
        ensureSpace(5);
        doc.text(line, marginX, y);
        y += 4.4;
      }
      y += 2;
    } else if (block.type === 'bullet') {
      doc.setFontSize(8.8);
      doc.setTextColor(20, 35, 27);
      const colonIdx = block.text.indexOf(':');
      const hasLead = colonIdx > 0 && colonIdx < 68;
      const lead = hasLead ? block.text.slice(0, colonIdx).trim() : '';
      const rest = hasLead ? block.text.slice(colonIdx + 1).trim() : block.text;

      doc.setFont('helvetica', 'normal');
      const wrappedRest = doc.splitTextToSize(rest, contentWidth - 6);
      const neededHeight = (hasLead ? 4.4 : 0) + wrappedRest.length * 4.2 + 2;
      ensureSpace(Math.min(neededHeight, 26));

      // Draw bullet dot aligned with first line
      doc.setFillColor(14, 107, 56);
      doc.circle(marginX + 1.8, y - 1.1, 0.8, 'F');

      if (hasLead) {
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(14, 107, 56);
        doc.text(lead, marginX + 5, y);
        y += 4.4;
      }

      doc.setFont('helvetica', 'normal');
      doc.setTextColor(20, 35, 27);
      for (const line of wrappedRest) {
        ensureSpace(5);
        doc.text(line, marginX + 5, y);
        y += 4.2;
      }
      y += 1.8;
    } else if (block.type === 'callout') {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.6);
      const bodyLines = doc.splitTextToSize(block.text, contentWidth - 8);
      const boxHeight = (block.title ? 6 : 0) + bodyLines.length * 4.2 + 5;
      ensureSpace(boxHeight + 3);

      doc.setFillColor(250, 250, 248);
      doc.setDrawColor(200, 138, 20);
      doc.roundedRect(marginX, y - 2, contentWidth, boxHeight, 1.5, 1.5, 'FD');

      let cy = y + 2.5;
      if (block.title) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.8);
        doc.setTextColor(165, 109, 10);
        doc.text(block.title, marginX + 4, cy);
        cy += 4.8;
      }
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.6);
      doc.setTextColor(20, 35, 27);
      for (const line of bodyLines) {
        doc.text(line, marginX + 4, cy);
        cy += 4.2;
      }
      y += boxHeight + 3;
    }
  }

  const totalPages = doc.getNumberOfPages();
  const scopeLabel = (options?.roleLabel || 'member').toLowerCase();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(220, 229, 220);
    doc.line(marginX, 285, pageWidth - marginX, 285);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(75, 94, 82);
    doc.text(
      `Success Allies Group Management Portal  ·  Role-Scoped User Manual (${scopeLabel.toUpperCase()})`,
      marginX,
      290
    );
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - marginX, 290, { align: 'right' });
  }

  return doc;
}

export async function exportUserManualPdf(options?: { roleLabel?: string }): Promise<void> {
  const doc = await buildUserManualPdfDoc(options);
  const roleSuffix = (options?.roleLabel || 'member').toLowerCase().replace(/[^a-z]/g, '');
  doc.save(`Success-Allies-${roleSuffix}-User-Manual.pdf`);
}

export interface ContributionStandingPdfRow {
  memberName: string;
  memberCode: string;
  paidAmountKes: number;
  missingAmountKes: number;
  unpaidPenaltyKes: number;
  statusLabel: string;
}

export async function exportContributionStandingsPdf(params: {
  title: string;
  periodLabel: string;
  targetKes: number;
  collectedKes: number;
  expectedKes: number;
  rows: ContributionStandingPdfRow[];
}): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const { headerLogoUrl, watermarkUrl } = await loadBrandAssetsForPdf();
  let y = addBrandedPageHeaderAndWatermark({
    doc,
    title: params.title,
    subtitle: `Period: ${params.periodLabel}  |  Target: ${formatKes(params.targetKes)}  |  Currency: KES`,
    headerLogoUrl,
    watermarkUrl,
  });

  const paidCount = params.rows.filter((r) => r.missingAmountKes <= 0).length;
  const unpaidCount = params.rows.length - paidCount;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(14, 107, 56);
  doc.text('Weekly / Period Collection Summary', 14, y);
  y += 5.5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.2);
  doc.setTextColor(20, 35, 27);
  doc.text(
    `Collected: ${formatKes(params.collectedKes)} / Expected: ${formatKes(params.expectedKes)}    |    Paid: ${paidCount}    |    Not Yet Paid: ${unpaidCount}`,
    14,
    y
  );
  y += 8;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.8);
  doc.setTextColor(14, 107, 56);
  doc.text('Member', 14, y);
  doc.text('Code', 68, y);
  doc.text('Paid', 92, y);
  doc.text('Missing / Behind', 120, y);
  doc.text('Fines Owed', 154, y);
  doc.text('Status', 178, y);
  y += 2;
  doc.setDrawColor(220, 229, 220);
  doc.line(14, y, 196, y);
  y += 5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);

  for (const row of params.rows) {
    if (y > 272) {
      doc.addPage();
      if (watermarkUrl) {
        doc.addImage(watermarkUrl, 'PNG', 57.75, 107.25, 94.5, 94.5);
      }
      y = 20;
    }
    doc.setTextColor(20, 35, 27);
    doc.text(row.memberName.slice(0, 25), 14, y);
    doc.text((row.memberCode || '-').slice(0, 10), 68, y);
    doc.text(formatKes(row.paidAmountKes), 92, y);
    doc.setTextColor(row.missingAmountKes > 0 ? 165 : 14, row.missingAmountKes > 0 ? 109 : 107, row.missingAmountKes > 0 ? 10 : 56);
    doc.text(formatKes(row.missingAmountKes), 120, y);
    doc.setTextColor(row.unpaidPenaltyKes > 0 ? 185 : 75, row.unpaidPenaltyKes > 0 ? 28 : 94, row.unpaidPenaltyKes > 0 ? 28 : 82);
    doc.text(formatKes(row.unpaidPenaltyKes), 154, y);
    doc.setTextColor(row.missingAmountKes > 0 ? 185 : 14, row.missingAmountKes > 0 ? 28 : 107, row.missingAmountKes > 0 ? 28 : 56);
    doc.text(row.statusLabel.slice(0, 14), 178, y);
    y += 5.8;
  }

  const stdDateStamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const stdRef = `SA-STD-${stdDateStamp}-${String(params.rows.length).padStart(2, '0')}${String(
    Math.abs(Math.round(params.collectedKes)) % 1000
  ).padStart(3, '0')}`;
  const stdCore = {
    receiptNumber: stdRef,
    transactionId: `${stdDateStamp}-${params.rows.length}`,
    mpesaReference: stdRef,
    memberUid: params.periodLabel.slice(0, 48),
    memberName: params.title.slice(0, 64),
    category: 'Contribution Standings',
    amountKes: params.collectedKes,
    receiptDate: params.periodLabel.slice(0, 20),
    savingsSplitKes: paidCount,
    growthSplitKes: unpaidCount,
    issuedByUid: 'success_allies_ledger',
    status: 'valid' as const,
  };
  const { shortSeal: stdSeal } = getReceiptVerificationSeal(stdCore);
  const stdQrPayload = buildReceiptQrPayload(
    stdCore,
    typeof window !== 'undefined' && window.location?.origin ? window.location.origin : undefined
  );
  await renderA4QrVerificationCard({
    doc,
    y,
    watermarkUrl,
    heading: 'SCAN TO VERIFY STANDINGS REPORT',
    docRef: stdRef,
    seal: stdSeal,
    line1: `Collected ${formatKes(params.collectedKes)} of ${formatKes(params.expectedKes)} (${paidCount} paid · ${unpaidCount} unpaid).`,
    line2: 'Unique QR seal ties this report snapshot to the Success Allies verification portal.',
    qrPayload: stdQrPayload,
  });

  addBrandedPageFooter(doc, `Success Allies Contribution Standings • Ref: ${stdRef} • Period: ${params.periodLabel}`);
  const safeSlug = params.periodLabel.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40) || 'standings';
  doc.save(`Success-Allies-Paid-Unpaid-${safeSlug}.pdf`);
}

export interface MonthlyTreasuryPackParams {
  periodLabel: string;
  treasurerName: string;
  treasurerPhone: string;
  secretaryName?: string;
  chairpersonName?: string;
  confirmedMshwariBalanceKes: number;
  lastMshwariMpesaCode?: string;
  lastMshwariConfirmedAt?: string;
  verifiedMpesaHoldingKes: number;
  pendingDepositToMshwariKes: number;
  totalContributionsPeriodKes: number;
  totalPenaltiesPeriodKes: number;
  totalLoanDisbursementsPeriodKes: number;
  totalLoanRepaymentsPeriodKes: number;
  expectedLedgerTotalKes: number;
  reconciliationStatus: string;
  reconciliationDifferenceKes: number;
  contributionRows: Array<{
    memberName: string;
    memberCode: string;
    totalPaidKes: number;
    growthKes: number;
    savingsKes: number;
    finesPaidKes: number;
    status: string;
  }>;
  disbursementRows?: Array<{
    recipientName: string;
    batchType: string;
    amountKes: number;
    mpesaCode?: string;
    status: string;
  }>;
}

export async function exportMonthlyTreasuryPackPdf(params: MonthlyTreasuryPackParams): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const { headerLogoUrl, watermarkUrl } = await loadBrandAssetsForPdf();

  let y = addBrandedPageHeaderAndWatermark({
    doc,
    title: 'MONTHLY TREASURY MANAGEMENT PACK & RECONCILIATION',
    subtitle: `Reporting Month: ${params.periodLabel}  |  Treasurer: ${params.treasurerName} (${params.treasurerPhone})  |  Currency: KES`,
    headerLogoUrl,
    watermarkUrl,
  });

  // Section 1: Executive Cash Holdings & Bank Storage Summary
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(14, 107, 56);
  doc.text('1. Cash Holdings & Safaricom M-Shwari Storage Summary', 14, y);
  y += 5.5;

  // 2-column key figures box
  doc.setFillColor(248, 250, 248);
  doc.setDrawColor(220, 229, 220);
  doc.roundedRect(14, y, 182, 34, 2, 2, 'FD');

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(75, 94, 82);
  doc.text('Confirmed M-Shwari Savings (Safaricom):', 18, y + 6);
  doc.text('Verified M-Pesa Holding (Ready for Deposit):', 18, y + 12);
  doc.text('Total Liquid Group Funds (M-Shwari + M-Pesa):', 18, y + 18);
  doc.text('Total Period Contributions Collected:', 18, y + 24);
  doc.text('Total Period Attendance Penalties Paid:', 18, y + 30);

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(20, 35, 27);
  doc.text(formatKes(params.confirmedMshwariBalanceKes), 105, y + 6);
  doc.text(formatKes(params.pendingDepositToMshwariKes), 105, y + 12);
  const totalLiquid = params.confirmedMshwariBalanceKes + params.pendingDepositToMshwariKes;
  doc.setTextColor(14, 107, 56);
  doc.text(formatKes(totalLiquid), 105, y + 18);
  doc.setTextColor(20, 35, 27);
  doc.text(formatKes(params.totalContributionsPeriodKes), 105, y + 24);
  doc.text(formatKes(params.totalPenaltiesPeriodKes), 105, y + 30);

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(75, 94, 82);
  doc.text('Expected Ledger Total:', 116, y + 6);
  doc.text('Reconciliation Status:', 116, y + 12);
  doc.text('Reconciliation Difference:', 116, y + 18);
  doc.text('Last M-Shwari SMS Code:', 116, y + 24);
  doc.text('Last SMS Confirmed At:', 116, y + 30);

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(20, 35, 27);
  doc.text(formatKes(params.expectedLedgerTotalKes), 190, y + 6, { align: 'right' });
  const isReconOk = params.reconciliationStatus === 'BALANCED';
  doc.setTextColor(isReconOk ? 14 : 185, isReconOk ? 107 : 28, isReconOk ? 56 : 28);
  doc.text(params.reconciliationStatus, 190, y + 12, { align: 'right' });
  doc.text(formatKes(params.reconciliationDifferenceKes), 190, y + 18, { align: 'right' });
  doc.setTextColor(20, 35, 27);
  doc.text(params.lastMshwariMpesaCode || 'Auto SMS', 190, y + 24, { align: 'right' });
  doc.text(params.lastMshwariConfirmedAt ? params.lastMshwariConfirmedAt.slice(0, 16).replace('T', ' ') : 'Pending', 190, y + 30, { align: 'right' });

  y += 40;

  // Section 2: Detailed Member Contributions & Standings Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(14, 107, 56);
  doc.text(`2. Member Contribution & Savings Roster (${params.contributionRows.length} members)`, 14, y);
  y += 5.5;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(14, 107, 56);
  doc.text('Member Name', 14, y);
  doc.text('Code', 66, y);
  doc.text('Total Paid', 88, y);
  doc.text('Growth (25%)', 116, y);
  doc.text('Savings (75%)', 144, y);
  doc.text('Fines Paid', 172, y);
  doc.text('Status', 196, y, { align: 'right' });
  y += 2;
  doc.setDrawColor(220, 229, 220);
  doc.line(14, y, 196, y);
  y += 4.5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);

  for (const row of params.contributionRows) {
    if (y > 230) {
      doc.addPage();
      if (watermarkUrl) {
        doc.addImage(watermarkUrl, 'PNG', 57.75, 107.25, 94.5, 94.5);
      }
      y = 20;
    }
    doc.setTextColor(20, 35, 27);
    doc.text(row.memberName.slice(0, 26), 14, y);
    doc.text(row.memberCode || '-', 66, y);
    doc.setFont('helvetica', 'bold');
    doc.text(formatKes(row.totalPaidKes), 88, y);
    doc.setFont('helvetica', 'normal');
    doc.text(formatKes(row.growthKes), 116, y);
    doc.text(formatKes(row.savingsKes), 144, y);
    doc.text(formatKes(row.finesPaidKes), 172, y);
    doc.setTextColor(row.status === 'Up to Date' || row.status === 'Active' ? 14 : 185, row.status === 'Up to Date' || row.status === 'Active' ? 107 : 28, 28);
    doc.text(row.status.slice(0, 12), 196, y, { align: 'right' });
    y += 5.2;
  }

  // Disbursements section if any
  if (params.disbursementRows && params.disbursementRows.length > 0) {
    y += 4;
    if (y > 220) {
      doc.addPage();
      if (watermarkUrl) {
        doc.addImage(watermarkUrl, 'PNG', 57.75, 107.25, 94.5, 94.5);
      }
      y = 20;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(14, 107, 56);
    doc.text(`3. Completed Disbursements (${params.disbursementRows.length})`, 14, y);
    y += 5;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    for (const d of params.disbursementRows.slice(0, 8)) {
      doc.setTextColor(20, 35, 27);
      doc.text(`${d.recipientName} • ${d.batchType} • ${formatKes(d.amountKes)} • Ref: ${d.mpesaCode || d.status}`, 14, y);
      y += 4.5;
    }
  }

  // Three-Officer Official Sign-Off Block
  y += 6;
  if (y > 215) {
    doc.addPage();
    if (watermarkUrl) {
      doc.addImage(watermarkUrl, 'PNG', 57.75, 107.25, 94.5, 94.5);
    }
    y = 20;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(14, 107, 56);
  doc.text('Official Governance Ratification & Three-Officer Sign-Off', 14, y);
  y += 4;

  const boxWidth = 58;
  const boxHeight = 26;
  const officers = [
    { title: 'Treasurer', name: params.treasurerName || 'Treasurer' },
    { title: 'Secretary', name: params.secretaryName || 'Secretary' },
    { title: 'Chairperson', name: params.chairpersonName || 'Chairperson' },
  ];

  officers.forEach((off, idx) => {
    const bx = 14 + idx * 62;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(200, 138, 20);
    doc.setLineWidth(0.35);
    doc.roundedRect(bx, y, boxWidth, boxHeight, 1.5, 1.5, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(14, 107, 56);
    doc.text(off.title.toUpperCase(), bx + 3, y + 5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(20, 35, 27);
    doc.text(`Name: ${off.name.slice(0, 22)}`, bx + 3, y + 10);

    doc.setDrawColor(220, 229, 220);
    doc.line(bx + 3, y + 19, bx + boxWidth - 3, y + 19);
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 105);
    doc.text('Signature & Date Stamp', bx + 3, y + 23);
  });

  y += boxHeight + 4;

  // Verification QR Seal Card
  const packDateStamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const packRef = `SA-TPK-${packDateStamp}-${String(params.contributionRows.length).padStart(2, '0')}`;
  const packCore = {
    receiptNumber: packRef,
    transactionId: `${packDateStamp}-TREASURY-PACK`,
    mpesaReference: params.lastMshwariMpesaCode || packRef,
    memberUid: 'group_treasury',
    memberName: `Treasury Pack ${params.periodLabel}`,
    category: 'Monthly Treasury Pack',
    amountKes: totalLiquid,
    receiptDate: params.periodLabel,
    savingsSplitKes: params.confirmedMshwariBalanceKes,
    growthSplitKes: params.pendingDepositToMshwariKes,
    issuedByUid: 'treasurer_command_desk',
    status: 'valid' as const,
  };
  const { shortSeal: packSeal } = getReceiptVerificationSeal(packCore);
  const packQrPayload = buildReceiptQrPayload(
    packCore,
    typeof window !== 'undefined' && window.location?.origin ? window.location.origin : undefined
  );

  await renderA4QrVerificationCard({
    doc,
    y,
    watermarkUrl,
    heading: 'SCAN TO VERIFY MONTHLY TREASURY PACK',
    docRef: packRef,
    seal: packSeal,
    line1: `Confirmed M-Shwari: ${formatKes(params.confirmedMshwariBalanceKes)} • M-Pesa: ${formatKes(params.pendingDepositToMshwariKes)} • Status: ${params.reconciliationStatus}`,
    line2: 'Tied to official Success Allies ledger and Safaricom M-Shwari statement records.',
    qrPayload: packQrPayload,
  });

  addBrandedPageFooter(doc, `Success Allies Monthly Treasury Pack • Ref: ${packRef} • ${params.periodLabel}`);
  const safeSlug = params.periodLabel.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40) || 'month';
  doc.save(`Success-Allies-Treasury-Pack-${safeSlug}.pdf`);
}

export interface SavaDraftPdfParams {
  title: string;
  subtitle?: string;
  body: string;
  memberName?: string;
  roleLabel?: string;
  filenameSlug?: string;
}

export async function exportSavaDraftPdf(params: SavaDraftPdfParams): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const { headerLogoUrl, watermarkUrl } = await loadBrandAssetsForPdf();

  const cleanTitle = (params.title || 'SAVA Official Draft & Summary').trim().slice(0, 90);
  const cleanSubtitle =
    params.subtitle?.trim() ||
    `Prepared via SAVA${params.memberName ? ` for ${params.memberName}` : ''}${params.roleLabel ? ` (${params.roleLabel.toUpperCase()})` : ''}  |  Date: ${new Date().toISOString().slice(0, 10)}`;

  let y = addBrandedPageHeaderAndWatermark({
    doc,
    title: cleanTitle.toUpperCase(),
    subtitle: cleanSubtitle,
    headerLogoUrl,
    watermarkUrl,
  });

  const stripMarkdown = (raw: string): string =>
    raw
      .replace(/\r\n/g, '\n')
      .replace(/\*\*(.*?)\*\*/g, '$1')
      .replace(/__(.*?)__/g, '$1')
      .replace(/`([^`]+)`/g, '$1');

  const lines = stripMarkdown(params.body || '').split('\n');
  const ensurePageSpace = (neededMm: number) => {
    if (y + neededMm > 276) {
      doc.addPage();
      if (watermarkUrl) {
        doc.addImage(watermarkUrl, 'PNG', 57.75, 107.25, 94.5, 94.5);
      }
      y = 20;
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      y += 3.2;
      continue;
    }
    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      ensurePageSpace(8);
      y += 1.5;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(headingMatch[1].length === 1 ? 11.5 : 10.2);
      doc.setTextColor(14, 107, 56);
      const wrappedHead = doc.splitTextToSize(headingMatch[2], 182);
      for (const hl of wrappedHead) {
        ensurePageSpace(5.5);
        doc.text(hl, 14, y);
        y += 5.2;
      }
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      ensurePageSpace(5);
      doc.setDrawColor(220, 229, 220);
      doc.setLineWidth(0.3);
      doc.line(14, y, 196, y);
      y += 4;
      continue;
    }
    const isBullet = /^[-*•]\s+/.test(trimmed);
    const displayText = isBullet ? `•  ${trimmed.replace(/^[-*•]\s+/, '')}` : trimmed;
    const xPos = isBullet ? 17 : 14;
    const wrapWidth = isBullet ? 179 : 182;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(20, 35, 27);
    const wrapped = doc.splitTextToSize(displayText, wrapWidth);
    for (const wl of wrapped) {
      ensurePageSpace(5);
      doc.text(wl, xPos, y);
      y += 4.7;
    }
  }

  const stamp = new Date().toISOString().slice(0, 10);
  addBrandedPageFooter(doc, `Success Allies • Generated via SAVA • ${stamp}`);
  const safeSlug = (params.filenameSlug || cleanTitle)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42) || 'sava-document';
  doc.save(`Success-Allies-${safeSlug}.pdf`);
}



