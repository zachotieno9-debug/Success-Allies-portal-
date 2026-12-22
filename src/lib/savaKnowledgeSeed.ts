import type { KbCategory, KbSourceType, KbVisibility, UserRole } from '../types/portal';

export interface StarterKbDocSeed {
  id: string;
  title: string;
  category: KbCategory;
  visibility: KbVisibility;
  sourceType: KbSourceType;
  fileName: string;
  summary: string;
  allowedRoles: UserRole[];
  rawText: string;
}

export interface ChunkedSection {
  sectionTitle: string;
  content: string;
  keywords: string;
  chunkIndex: number;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'you', 'your',
  'our', 'can', 'will', 'how', 'what', 'when', 'who', 'where', 'have', 'has',
  'not', 'but', 'all', 'any', 'only', 'into', 'they', 'their', 'about', 'there',
]);

export function extractNormalizedKeywords(text: string, maxLen = 460): string {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));

  const seen = new Set<string>();
  const picked: string[] = [];
  let len = 0;

  for (const w of words) {
    if (seen.has(w)) continue;
    seen.add(w);
    const nextLen = len + w.length + 1;
    if (nextLen > maxLen) break;
    picked.push(w);
    len = nextLen;
  }
  return picked.join(' ');
}

export function chunkKnowledgeDocument(
  title: string,
  rawText: string,
  maxChunkChars = 1200
): ChunkedSection[] {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    return [
      {
        sectionTitle: title.slice(0, 120),
        content: title.slice(0, maxChunkChars),
        keywords: extractNormalizedKeywords(title),
        chunkIndex: 0,
      },
    ];
  }

  const lines = normalized.split('\n');
  const rawSections: Array<{ sectionTitle: string; bodyLines: string[] }> = [];
  let currentHeading = 'Overview';
  let currentLines: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    const isHeading =
      /^#{1,3}\s+.+/.test(trimmed) ||
      (/^[A-Z0-9][A-Za-z0-9 &/()-]{2,80}:$/.test(trimmed) && trimmed.length <= 80);

    if (isHeading) {
      if (currentLines.join('\n').trim().length > 0) {
        rawSections.push({ sectionTitle: currentHeading, bodyLines: currentLines });
      }
      currentHeading = trimmed.replace(/^#{1,3}\s+/, '').replace(/:$/, '').slice(0, 120);
      currentLines = [];
    } else {
      currentLines.push(line);
    }
  }

  if (currentLines.join('\n').trim().length > 0) {
    rawSections.push({ sectionTitle: currentHeading, bodyLines: currentLines });
  }

  if (rawSections.length === 0) {
    rawSections.push({ sectionTitle: 'Document Content', bodyLines: lines });
  }

  const chunks: ChunkedSection[] = [];
  let idx = 0;

  for (const sec of rawSections) {
    const body = sec.bodyLines.join('\n').trim();
    if (!body) continue;

    if (body.length <= maxChunkChars) {
      chunks.push({
        sectionTitle: sec.sectionTitle,
        content: body,
        keywords: extractNormalizedKeywords(`${title} ${sec.sectionTitle} ${body}`),
        chunkIndex: idx++,
      });
      continue;
    }

    const paragraphs = body.split(/\n{2,}/);
    let buffer = '';
    for (const para of paragraphs) {
      const p = para.trim();
      if (!p) continue;
      if (buffer && buffer.length + p.length + 2 > maxChunkChars) {
        chunks.push({
          sectionTitle: sec.sectionTitle,
          content: buffer.trim().slice(0, 1450),
          keywords: extractNormalizedKeywords(`${title} ${sec.sectionTitle} ${buffer}`),
          chunkIndex: idx++,
        });
        buffer = '';
      }
      if (p.length > maxChunkChars) {
        let start = 0;
        while (start < p.length && chunks.length < 48) {
          const slice = p.slice(start, start + maxChunkChars);
          chunks.push({
            sectionTitle: sec.sectionTitle,
            content: slice,
            keywords: extractNormalizedKeywords(`${title} ${sec.sectionTitle} ${slice}`),
            chunkIndex: idx++,
          });
          start += maxChunkChars - 120;
        }
      } else {
        buffer = buffer ? `${buffer}\n\n${p}` : p;
      }
      if (chunks.length >= 48) break;
    }
    if (buffer.trim() && chunks.length < 50) {
      chunks.push({
        sectionTitle: sec.sectionTitle,
        content: buffer.trim().slice(0, 1450),
        keywords: extractNormalizedKeywords(`${title} ${sec.sectionTitle} ${buffer}`),
        chunkIndex: idx++,
      });
    }
    if (chunks.length >= 50) break;
  }

  return chunks.slice(0, 50);
}

const ALL_APPROVED_ROLES: UserRole[] = [
  'member',
  'secretary',
  'treasurer',
  'chairperson',
  'admin',
];

export const STARTER_KNOWLEDGE_DOCS: StarterKbDocSeed[] = [
  {
    id: 'starter_public_overview_faq',
    title: 'Success Allies Overview & Official Governance Summary',
    category: 'faq',
    visibility: 'member_approved',
    sourceType: 'text',
    fileName: 'success-allies-overview-faq.md',
    summary: 'Approved group mission, portal access privacy, membership benefits, and support routing.',
    allowedRoles: ALL_APPROVED_ROLES,
    rawText: `# About Success Allies (Success Allies 2026)
Success Allies (also referred to as Success Allies 2026) is a member-owned cooperative savings and empowerment group in Kenya founded among trusted friends (inaugural meeting held on 26 October 2026) to support collective growth, disciplined weekly savings, fair member credit after tenure eligibility, and mutual accountability.

# Portal Access & Security Auto-Lock
The official Success Allies Group Management Portal is hosted at https://success-allies-2026-za.web.app/.
Financial balances, individual receipts, loan applications, member directories, meeting minutes, and SAVA operational assistance remain strictly protected behind verified, leadership-approved sign-in.
Whenever an authenticated user switches away from or leaves the portal tab, Success Allies automatically locks the session and requires sign-in again to protect private member records.

# Official Support Routing
Approved members can view verified officer contact buttons directly inside SAVA's Official Contacts tab:
- Chairperson: Membership approvals, governance, policy rules, final loan approvals, and penalty/minutes sign-off.
- Secretary: Meeting schedules, Monday attendance roll-call, and official meeting minutes.
- Treasurer: Contributions, individual savings, group growth reserves, M-Shwari records, receipts, loan assessments, disbursements, repayments, and clearance certificates.
- Technical Support: Website issues, sign-in, verification, and portal errors (help.successallies2026@gmail.com).`,
  },
  {
    id: 'starter_public_contributions_savings',
    title: 'Weekly Contributions, Savings Split & M-Shwari Policy',
    category: 'contributions',
    visibility: 'member_approved',
    sourceType: 'text',
    fileName: 'contributions-savings-policy.md',
    summary: 'Approved weekly contribution structure, 75%/25% savings allocation, digital receipts, and M-Shwari holding notice.',
    allowedRoles: ALL_APPROVED_ROLES,
    rawText: `# Weekly Contribution Structure
Success Allies members make weekly contributions in Kenyan Shillings (KES). The active contribution amount and split percentages are governed by the live Group Policy Rules configured by the Chairperson (current baseline: KSh 200 per week since inaugural meeting 2026-10-26).

# 75% Individual Savings / 25% Group Growth Split
Each posted weekly contribution is split automatically according to live Group Policy Rules:
- Individual Savings Portion (default 75%, or KSh 150 on KSh 200): Credited directly to the contributing member's personal Individual Savings Balance. Only verified individual savings serve as personal loan collateral benchmark.
- Group Growth Fund Portion (default 25%, or KSh 50 on KSh 200): Credited to the collective Success Allies Group Growth Fund.

# M-Shwari Temporary Holding & Digital Receipts
- M-Shwari serves as the temporary savings-storage account until a dedicated bank account is established.
- Balances recorded in M-Shwari ledger entries are manually entered by the Treasurer and reconciled separately from individual member entitlement ledgers (Safaricom/M-Shwari external API verification is not connected).
- Every posted contribution generates a numbered digital receipt (SA-YYYYMMDD-XXXX) downloadable as an A5 PDF.`,
  },
  {
    id: 'starter_public_loans_meetings',
    title: 'Group Loans Policy & Weekly Monday Meeting Rules',
    category: 'loans',
    visibility: 'member_approved',
    sourceType: 'text',
    fileName: 'loans-meetings-policy.md',
    summary: '1-year loan waiting period (from 2026-10-26), 3% per month simple reducing-balance interest (operational default pending approval), flexible student repayment plans, clearance certificates, and Monday meeting rules.',
    allowedRoles: ALL_APPROVED_ROLES,
    rawText: `# Group Loans, One-Year Eligibility & Operational Default Rules
- One-Year Eligibility Threshold (Approved 2026-11-02 Minutes): Both the group operation period (inaugural meeting 26 October 2026, 1-year anniversary 26 October 2027) and the applying member's active tenure must satisfy 12 completed calendar months before loan eligibility opens.
- Operational Default Interest Method (Pending Formal Committee Approval): 3% per month simple reducing balance calculated strictly on the remaining unpaid principal over elapsed days (unpaid interest is never compounded into principal).
- Student & Flexible Income Sources: Members may apply using flexible repayment income sources (Family support, HELB upkeep, Small business income, Casual work, or Other) and pick weekly, bi-weekly, or monthly repayment schedules without any artificial 3-month limit.
- Provisional Loan Ceiling & Rating (DRAFT — Pending Formal Approval): Preliminary SAVA capacity uses 1x verified Individual Savings (75% pool, capped by available uncommitted group funds) and a preliminary 100-point rating rubric (Consistency 35, Savings 25, Repayment History 30 [neutral 20/30 baseline when no prior loans exist], Tenure 10).
- Meta AI Draft Lending Proposals (UNAPPROVED DRAFT — NOT ENFORCED): Unratified draft suggestions (30% reserve liquidity floor, 2x/3x borrowing caps, guarantor rules, 8/12 meeting attendance requirement, escalating arrears penalty ladder, and single-active-loan restriction) remain pending formal committee approval and are NOT live rules.
- Two-Stage Approval & Receipts: Every loan goes through Stage 1 Treasurer assessment and Stage 2 Chairperson final decision (with anti-self-approval enforced). Approved loans must be separately disbursed by the Treasurer to generate an A5 Loan Disbursement Receipt PDF.
- Clearance Certificate & Default Recovery: Once remaining principal and accrued interest reach KSh 0, the loan enters Clearance Certificate Pending and the Treasurer issues an official Loan Clearance Certificate PDF (SA-LCC-...). Recovery from personal savings on overdue default (2026-11-02 principle) requires dual-officer initiation and counter-approval.

# Weekly Group Meetings & Self Check-In
- Current Live Schedule (2026-11-16 Minutes): Mondays at 9:10 PM EAT (Africa/Nairobi timezone) on Google Meet (link shared at 9:00 PM EAT for a 10-minute grace/introduction window).
- How to Register Attendance: Sign in on Monday between 7:00 PM EAT and 9:10 PM EAT and tap "Register as Present (KSh 0)" under My Member Account -> Overview.
- Check-In Windows (Nairobi Time):
  1. On-Time Window (7:00 PM – 9:10 PM EAT): Register Present with zero fee.
  2. Late Window (9:10 PM – 9:15 PM EAT): Flagged Late (KSh 50 ratified 2026-11-16).
  3. Past Cutoff (after 9:15 PM EAT — Operational Default Pending Formal Approval): Flagged Absent Cutoff (KSh 100 absence fee ratified 2026-11-16).
- Chairperson Confirmation Guard: Proposed late or absence penalties are NEVER auto-charged; they remain pending until the Chairperson confirms, modifies, or waives them.`,
  },
  {
    id: 'starter_historical_rule_comparison',
    title: 'Historical Rule Evolution (Oct–Nov 2026 Minutes vs Live Rules)',
    category: 'meetings',
    visibility: 'member_approved',
    sourceType: 'text',
    fileName: 'historical-rule-timeline-2026.md',
    summary: 'Factual timeline of policy evolution from Oct 26, Nov 2, Nov 16, and Nov 23, 2026 historical minutes compared against live Group Rules.',
    allowedRoles: ALL_APPROVED_ROLES,
    rawText: `# Policy Evolution Timeline (2026 Historical Minutes)
- 2026-10-26 (Inaugural Meeting): Group founded; established KSh 200 weekly contribution (25% group growth, 75% individual savings), emergency loans repaid with interest directed to group growth, and initial Monday meetings scheduled from 9:30 PM to 10:30 PM on Google Meet. Note: Inaugural minutes originally spelled the name "SUCCESS ALIES".
- 2026-11-02 (2nd Meeting — Terms & Conditions): Formalized punctuality expectations, respectful conduct, new member admission rules (Chairperson prior notification, trustworthiness, clear reason), 1-year group and member tenure for loans, savings-linked loan limits, and recovery from savings on default.
- 2026-11-16 Meeting: Updated meeting schedule so Google Meet link shares at 9:00 PM with a 10-minute joining allowance and official start at 9:10 PM EAT (moving forward from the Oct 26 9:30 PM time). Adopted penalties of KSh 100 for absence without prior apology/valid reason and KSh 50 for late joining ("This 50 shillings should be handled also before submitting absent with apology request.").
- 2026-11-23 Meeting: Decided to channel contributions through a new SIM registered by the Treasurer and hold funds temporarily in an M-Shwari Locked Savings Account before opening a bank account later. Note: Supplied source minutes for 2026-11-23 omit a Chairperson confirmation signature line.`,
  },
  {
    id: 'starter_guide_member',
    title: 'Member Workspace User Manual (Credential-Free Guide)',
    category: 'portal_guide',
    visibility: 'member_approved',
    sourceType: 'text',
    fileName: 'member-workspace-manual.md',
    summary: 'Step-by-step operational manual for ordinary members using Overview, Statements, Receipts, Loans, Clearance Certificates, Minutes, Notifications, and Check-In.',
    allowedRoles: ALL_APPROVED_ROLES,
    rawText: `# Member Workspace Capabilities
Approved members access five personal sub-tabs inside My Member Account:
1. Overview: Inspect live Individual Savings Balance (75%), Total Contributions, Group Growth Share (25%), Active/Outstanding Loan, Net Penalties Owed, Weekly Target Progress, and Monday Attendance Check-In (7:00 PM–9:15 PM EAT). Set 7:00 PM EAT alarms using "Enable 7:00 PM Alerts", "Phone Alarm (.ics)", or "Google Calendar".
2. Statement & Contributions: View personal posted transactions and click "Download PDF Statement" (or use "Export My Statement PDF" in the header) for a formatted A4 personal statement.
3. Digital Receipts: Inspect numbered digital receipts issued by the Treasurer and download A5 Receipt PDFs.
4. Loans & Eligibility: Check automated 12-month tenure countdown (group inaugural date 2026-10-26 -> 2027-10-26 plus individual join anniversary), preliminary SAVA Loan Rating (/100), conservative savings-based ceiling, 3% per month reducing-balance schedule simulator, live two-stage application status tracker, Loan Disbursement Receipt PDFs, and Loan Clearance Certificate PDFs.
5. Approved Minutes: Read and search Chairperson-approved official minutes and download Official Minutes PDFs.

# In-App Notification Bell & Privacy Boundaries
Tap the Notification Bell in the top header to review loan updates, upcoming 3-day/due-today/overdue repayment notices, and clearance updates. Members can strictly view their own financial ledgers, receipts, loans, certificates, notifications, and attendance records.`,
  },
  {
    id: 'starter_guide_secretary',
    title: 'Secretary Desk User Manual (Meetings, Minutes & Archive Guide)',
    category: 'portal_guide',
    visibility: 'member_approved',
    sourceType: 'text',
    fileName: 'secretary-desk-manual.md',
    summary: 'Role-restricted manual for the Secretary covering meeting scheduling, Monday attendance roll-call, guided minutes, and historical imports.',
    allowedRoles: ['secretary', 'admin'],
    rawText: `# Secretary Desk Workflows (Secretary Role Only)
1. Meetings & Attendance: Schedule or edit weekly meetings, run member attendance roll-call, share 7:00 PM WhatsApp meeting reminders, monitor live Monday check-ins, and flag missed 9:15 PM EAT cutoffs for Chairperson verification.
2. Minutes Studio: Draft structured meeting minutes linked to a meeting record, generate fact-preserving formatted minutes (never fabricating missing names or decisions), save drafts, or submit to the Chairperson for approval.
3. Guided SAVA Interview & Historical Import: Use SAVA's 13-Step Guided Minutes Interview inside the assistant drawer or import the Oct–Nov 2026 historical minutes directly into Submitted status awaiting Chairperson approval.
4. Export: Export formatted A4 Minutes PDFs and WhatsApp-ready minutes summaries.

# Confidentiality Rule
The Secretary desk does not expose member savings balances or loan financial accounts.`,
  },
  {
    id: 'starter_guide_treasurer',
    title: 'Treasurer Finance User Manual (Multi-SMS, Loans, Clearance & Fraud Alerts)',
    category: 'portal_guide',
    visibility: 'member_approved',
    sourceType: 'text',
    fileName: 'treasurer-finance-manual.md',
    summary: 'Role-restricted manual for the Treasurer covering Multi-SMS M-Pesa batch processing, 75%/25% contribution posting, Stage 1 loan assessment, disbursement, repayments, clearance certificates, and fraud alerts.',
    allowedRoles: ['treasurer', 'admin'],
    rawText: `# Treasurer Finance Workflows (Treasurer Role Only)
1. Multi-SMS M-Pesa Batch Parser & 75%/25% Contributions: Paste one or multiple M-Pesa confirmation SMS messages under Weekly Contributions. SAVA splits multiple SMS messages, auto-matches a unique member name (e.g. Zacheus if only one Zacheus exists), flags ambiguous shared names (e.g. Zacheus Okoth vs Zacheus Ochieng) for manual selection, flags sent/outbound messages and duplicate transaction codes or possible duplicate messages, and shows the screening disclaimer before posting valid entries with digital receipts.
2. Standalone Group Entries & Reversals: Record M-Shwari holding transfers, group expenses, withdrawals, or adjustments. Direct ledger deletions are blocked; corrections use Reversal with a mandatory audit reason (also voiding linked receipts).
3. Loan Assessment, Disbursement & Repayment Centre:
   - Stage 1 Review: Inspect member rating (/100), verified 75% savings, uncommitted funds, and reducing-balance affordability. Recommend Approve, Request Clarification, or Recommend Reject to Stage 2 Chairperson Review (self-review blocked).
   - Disbursement & Repayments: Disburse Chairperson-approved loans once (double-disbursement blocked) and download A5 Loan Disbursement Receipt PDFs. Post principal and 3% simple reducing-balance interest repayments while blocking duplicate references and excess overpayments.
   - Loan Clearance Certificate & Recovery: When loan balance reaches KSh 0 ("repaid_clearance_pending"), click "Generate Loan Clearance Certificate" to issue the official A4 certificate PDF (SA-LCC-...). Initiate overdue follow-ups or Stage 1 dual-officer savings recovery proposals for Chairperson counter-approval.
4. Fraud & Anomaly Alerts: Run portfolio anomaly scans and review flagged alerts (OPEN -> UNDER_REVIEW -> RESOLVED / FALSE_POSITIVE) with neutral screening audit notes.`,
  },
  {
    id: 'starter_guide_chairperson',
    title: 'Chairperson Oversight User Manual (Approvals, Two-Stage Loans, Recovery & Rules)',
    category: 'portal_guide',
    visibility: 'member_approved',
    sourceType: 'text',
    fileName: 'chairperson-oversight-manual.md',
    summary: 'Role-restricted manual for the Chairperson covering member onboarding, attendance penalty confirmation, minutes publishing, Stage 2 loan approvals, dual-officer recovery, fraud alerts, and policy rules.',
    allowedRoles: ['chairperson', 'admin'],
    rawText: `# Chairperson Governance Workflows (Chairperson Role Only)
1. Members & Roles: Approve or reject pending member accounts, assign Member Codes (SA-XXX), suspend/reactivate accounts, and enforce the single-office guard (one approved Chairperson, Treasurer, and Secretary at a time).
2. Attendance & Penalties: Verify Monday portal check-ins (Confirm Present KSh 0, Mark Late, No-Show, or Waive Penalty) before any penalty posts to the member's financial ledger.
3. Minutes Review: Inspect Secretary-submitted minutes (including imported Oct–Nov 2026 historical records), Approve & Publish them (which also updates the SAVA Knowledge Base), Return drafts with revision notes, or Archive published records.
4. Stage 2 Loan Approvals & Recovery Oversight: Inspect Stage 1 Treasurer recommendations, SAVA rating (/100), and reducing-balance affordability. Adjust approved principal, instalment, due date, or interest rate if needed, then Approve, Request Clarification, or Reject (anti-self-approval enforced). Counter-approve overdue Treasurer-initiated savings recovery requests under dual-officer control.
5. Fraud & Anomaly Alerts: Inspect flagged ledger/loan/M-Pesa anomalies and monitor resolution states alongside immutable Audit Logs.
6. Group Policy Rules & Official Contacts: Maintain inaugural operation date (2026-10-26), 12-month tenure policy, operational default rules pending formal approval (3% reducing balance rate, 1x provisional savings multiplier, 9:15 PM EAT cutoff), weekly split percentages, penalty fees, approved Privacy Policy, and protected Official Support Contacts.`,
  },
];
