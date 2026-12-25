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

async function loadTranslucentLogoDataUrl(alpha: number = 0.09): Promise<string | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  return new Promise((resolve) => {
    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      const timer = window.setTimeout(() => resolve(null), 2500);
      img.onload = () => {
        window.clearTimeout(timer);
        try {
          const size = 320;
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(null);
            return;
          }
          ctx.clearRect(0, 0, size, size);
          ctx.globalAlpha = Math.max(0.04, Math.min(0.25, alpha));
          ctx.drawImage(img, 0, 0, size, size);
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

function addBrandHeader(doc: JsPdfType, title: string, subtitle: string): number {
  doc.setFillColor(14, 107, 56);
  doc.rect(0, 0, 210, 26, 'F');
  doc.setFillColor(200, 138, 20);
  doc.rect(0, 26, 210, 2, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text('SUCCESS ALLIES', 14, 12);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(title, 14, 19);

  doc.setTextColor(20, 35, 27);
  doc.setFontSize(9);
  doc.text(subtitle, 14, 35);
  return 42;
}

export async function exportMinutesPdf(minute: MinutesRecord): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  let y = addBrandHeader(
    doc,
    'OFFICIAL GROUP MEETING MINUTES',
    `Ref: ${minute.meetingNumber}  |  Date: ${minute.meetingDate} (${minute.meetingTime})  |  Status: ${minute.status.toUpperCase()}`
  );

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

  doc.save(`Success-Allies-Minutes-${minute.meetingNumber}-${minute.meetingDate}.pdf`);
}

export async function exportReceiptPdf(receipt: DigitalReceipt): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a5' }); // 148 x 210 mm
  const { shortSeal } = getReceiptVerificationSeal(receipt);
  const qrPayload = receipt.qrPayload || buildReceiptQrPayload(receipt);

  const [watermarkUrl, headerLogoUrl, qrDataUrl] = await Promise.all([
    loadTranslucentLogoDataUrl(0.08),
    loadTranslucentLogoDataUrl(1.0),
    generateReceiptQrDataUrl(qrPayload).catch(() => null),
  ]);

  // 1. Forest Green Header Banner (Width: 148mm, Height: 26mm)
  doc.setFillColor(14, 107, 56);
  doc.rect(0, 0, 148, 25, 'F');

  if (headerLogoUrl) {
    doc.addImage(headerLogoUrl, 'PNG', 10, 4, 17, 17);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(255, 255, 255);
  doc.text('SUCCESS ALLIES', 31, 12);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(230, 245, 235);
  doc.text('OFFICIAL PAYMENT RECEIPT', 31, 18);

  // 2. Status Banner
  const isVoided = receipt.status === 'voided';
  if (isVoided) {
    doc.setFillColor(254, 242, 242);
    doc.setDrawColor(239, 68, 68);
    doc.roundedRect(10, 29, 128, 7.5, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(185, 28, 28);
    doc.text('VOIDED / REVERSED • NOT VALID PROOF OF PAYMENT', 74, 34, { align: 'center' });
  } else {
    doc.setFillColor(244, 249, 245);
    doc.setDrawColor(14, 107, 56);
    doc.roundedRect(10, 29, 128, 7.5, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(14, 107, 56);
    doc.text('CONFIRMED & SEALED • OFFICIAL DIGITAL RECEIPT', 74, 34, { align: 'center' });
  }

  // 3. Receipt Details Header & Gold Line
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(14, 107, 56);
  doc.text('RECEIPT DETAILS', 10, 43);

  doc.setDrawColor(200, 138, 20);
  doc.setLineWidth(0.4);
  doc.line(10, 44.5, 138, 44.5);

  // Centered Translucent Watermark behind fields
  if (watermarkUrl) {
    doc.addImage(watermarkUrl, 'PNG', 44, 60, 60, 60);
  }

  // 4. Form Fields Stack (Labels above values)
  const memberCode = receipt.memberCode || 'SA-MEM-001';
  const paymentMethod = receipt.paymentMethod || 'M-Pesa';
  const mpesaRef = receipt.mpesaReference || receipt.transactionId || 'DEMO123456';
  const eatDateTime = `${receipt.receiptDate} • 7:15 PM EAT`;

  const fields: Array<[string, string, boolean]> = [
    ['RECEIPT NUMBER', receipt.receiptNumber, true],
    ['DATE & TIME', eatDateTime, false],
    ['MEMBER NAME', receipt.memberName.toUpperCase(), true],
    ['MEMBER ID', memberCode, true],
    ['PAYMENT CATEGORY', receipt.category, false],
    ['PAYMENT METHOD', paymentMethod, false],
    ['M-PESA TRANSACTION CODE', mpesaRef, true],
  ];

  let fy = 50;
  for (const [label, val, isMono] of fields) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(92, 114, 101);
    doc.text(label, 10, fy);

    doc.setFont('helvetica', isMono ? 'bold' : 'normal');
    doc.setFontSize(label === 'RECEIPT NUMBER' ? 9.5 : 8.5);
    doc.setTextColor(20, 35, 27);
    doc.text(String(val).slice(0, 50), 10, fy + 4.2);
    fy += 10.5;
  }

  // 5. Amount Received Box (Mint container with large KSh amount)
  const amountBoxY = fy + 1;
  doc.setFillColor(242, 248, 244);
  doc.setDrawColor(193, 224, 205);
  doc.setLineWidth(0.35);
  doc.roundedRect(10, amountBoxY, 128, 17, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.setTextColor(14, 107, 56);
  doc.text('AMOUNT RECEIVED', 14, amountBoxY + 4.8);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(20, 35, 27);
  doc.text(
    `KSh ${receipt.amountKes.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
    14,
    amountBoxY + 12.5
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(75, 94, 82);
  doc.text('KES', 128, amountBoxY + 12.5);

  // 6. QR Code & Verification Block
  const qrY = amountBoxY + 21;
  if (qrDataUrl) {
    doc.setDrawColor(220, 229, 220);
    doc.rect(9.5, qrY - 0.5, 23, 23);
    doc.addImage(qrDataUrl, 'PNG', 10, qrY, 22, 22);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(14, 107, 56);
  doc.text('SCAN TO VERIFY LIVE DATA', 36, qrY + 4);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  doc.setTextColor(75, 94, 82);
  doc.text(
    'This QR code is cryptographically linked directly to the official Success Allies ledger.',
    36,
    qrY + 8.5
  );
  doc.text(
    'Live receipts must verify online against a server-signed, immutable ledger record.',
    36,
    qrY + 12.5
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.8);
  doc.setTextColor(14, 107, 56);
  doc.text(`HMAC Seal: ${shortSeal}`, 36, qrY + 17.5);

  // 7. Gold Bottom Divider & Footer Disclaimers
  const footY = 196;
  doc.setDrawColor(200, 138, 20);
  doc.setLineWidth(0.4);
  doc.line(10, footY - 3, 138, footY - 3);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.6);
  doc.setTextColor(92, 114, 101);
  doc.text('Issued by Success Allies • Keep this receipt for your records', 10, footY + 1);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.6);
  doc.setTextColor(14, 107, 56);
  doc.text('A QR scan alone is not proof of payment. Verify status in the official portal.', 10, footY + 5);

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
  const doc = new jsPDF({ unit: 'mm', format: 'a5' });
  let y = addBrandHeader(
    doc,
    'OFFICIAL LOAN DISBURSEMENT RECEIPT',
    `Receipt No: ${params.receiptNumber}  |  Disbursed: ${params.disbursedDate}`
  );

  doc.setDrawColor(14, 107, 56);
  doc.rect(14, y, 120, 92);

  const rows: Array<[string, string]> = [
    ['Borrower Name', params.loan.memberName],
    ['Member Code', params.memberCode || 'Verified Member'],
    ['Loan Reference ID', params.loan.id || 'N/A'],
    ['Disbursed Principal', formatKes(params.disbursedAmountKes)],
    ['Interest Policy', `${params.loan.interestRatePercent || 3}% / mo reducing balance`],
    ['Repayment Plan', `${params.loan.repaymentFrequency || 'monthly'} (${formatKes(params.loan.nextInstallmentKes || params.loan.proposedInstallmentKes || params.disbursedAmountKes)})`],
    ['First / Next Due Date', params.loan.nextDueDate || params.loan.dueDate || 'As agreed'],
    ['Payout Reference', params.disbursementRef],
    ['Issued By (Treasurer)', params.treasurerName],
  ];

  let ry = y + 8;
  for (const [label, val] of rows) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.3);
    doc.setTextColor(75, 94, 82);
    doc.text(label, 18, ry);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(20, 35, 27);
    doc.text(String(val).slice(0, 44), 66, ry);
    ry += 9;
  }

  y += 100;
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(7.8);
  doc.setTextColor(95, 108, 100);
  const notice = doc.splitTextToSize(
    'This official receipt confirms loan payout recorded in the Success Allies portal ledger. Simple reducing-balance interest accrues only on remaining principal.',
    120
  );
  doc.text(notice, 14, y);

  doc.save(`Success-Allies-Loan-Disbursement-${params.receiptNumber}.pdf`);
}

export async function exportLoanClearanceCertificatePdf(
  cert: LoanClearanceCertificateRecord
): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });

  let y = addBrandHeader(
    doc,
    'OFFICIAL LOAN CLEARANCE CERTIFICATE',
    `Certificate Ref: ${cert.certificateNumber}  |  Clearance Date: ${cert.clearanceDate}${cert.isReissue ? '  |  AUTHORIZED REISSUE' : ''}`
  );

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

  doc.save(`Success-Allies-Loan-Clearance-${cert.certificateNumber}.pdf`);
}

export async function exportMembershipApplicationPdf(
  app: MembershipApplicationRecord
): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });

  let y = addBrandHeader(
    doc,
    'PROSPECTIVE MEMBERSHIP APPLICATION RECORD',
    `Applicant: ${app.fullName}  |  Status: ${app.status.replace(/_/g, ' ').toUpperCase()}`
  );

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
  let y = addBrandHeader(doc, params.title, `Period: ${params.dateRangeLabel}  |  Currency: KES`);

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

  for (const tx of params.transactions) {
    if (y > 276) {
      doc.addPage();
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

  let y = addBrandHeader(
    doc,
    'OFFICIAL PORTAL, 7:00 PM MEETING REMINDER & SAVA USER MANUAL',
    `${roleText}Live Portal: https://success-allies-2026-za.web.app/  |  Updated: ${generatedDate}`
  );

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
  let y = addBrandHeader(
    doc,
    params.title,
    `Period: ${params.periodLabel}  |  Target: ${formatKes(params.targetKes)}  |  Currency: KES`
  );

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
    if (y > 276) {
      doc.addPage();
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

  const safeSlug = params.periodLabel.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40) || 'standings';
  doc.save(`Success-Allies-Paid-Unpaid-${safeSlug}.pdf`);
}


