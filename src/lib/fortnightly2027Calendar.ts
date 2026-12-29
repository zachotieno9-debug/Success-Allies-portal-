import type { MeetingRecord } from '../types/portal';
import { GOOGLE_MEET_NEW_URL } from './attendanceSchedule';

export type AgendaProposalStatus = 'proposed_for_ratification' | 'approved_policy';

export interface Approved2027MeetingSlot {
  meetingNumber: string;
  sequenceNumber: number;
  date: string; // YYYY-MM-DD (Monday)
  title: string;
  phaseLabel: string;
  notificationEatTime: string; // 08:10 AM EAT (automated agenda + link + Allies Dispatch SMS)
  midNoticeEatTime: string; // 08:30 PM EAT (evening reminder with same agenda + link)
  secondNoticeEatTime: string; // 09:00 PM EAT (final meeting link + agenda reminder; link activates)
  startEatTime: string; // 21:10 EAT (9:10 PM EAT official meeting start)
  checkInOpenEatTime: string; // 19:00 EAT
  cutoffEatTime: string; // 21:15 EAT
  isYearEndSpecial: boolean;
  isRecommendedAddition: boolean;
  approvalStatus: AgendaProposalStatus;
  version: string;
  agendaPoints: string[];
  expectedDecisionOutput: string;
  defaultAgenda: string;
}

export interface RecommendedAdditionalAgendaItem {
  id: string;
  title: string;
  suggestedMeetingNumber: string;
  suggestedDate: string;
  whyItMatters: string;
  discussionPoints: string[];
  expectedDecisionOutput: string;
  approvalStatus: 'scheduled_for_discussion';
}

interface RawRoadmapTopic {
  title: string;
  phaseLabel: string;
  points: [string, string, string, string];
  expectedDecisionOutput: string;
  isYearEndSpecial?: boolean;
  isRecommendedAddition?: boolean;
}

const FIRST_2027_MEETING_UTC = Date.UTC(2027, 0, 4); // Monday, 2027-01-04

/**
 * Complete 33-Sitting Fortnightly Discussion Roadmap (2027 -> Q1 2028, every 14 days from 2027-01-04).
 * Combines all 27 topics from the 2027 Roadmap PDF and all 6 approved governance/operational additions,
 * arranged in logical governance, financial-control, protection, lending, and 2028 growth order.
 *
 * Approval rule: Scheduled items remain proposals for discussion & member vote on their sitting day
 * and become binding group policy once quorum, vote, and minutes are ratified.
 */
const ROADMAP_2027_TOPICS: RawRoadmapTopic[] = [
  // Phase 1: Foundation, Membership & Governance Rules (Jan – Feb 2027)
  {
    title: 'Founding vision, values and 2027 priorities',
    phaseLabel: 'Phase 1: Foundation & Governance',
    points: [
      'Confirm the group’s purpose, long-term vision and measurable 2027 objectives.',
      'Agree the values that must guide every decision: honesty, unity, fairness, discipline and service.',
      'Separate the group’s immediate purpose (member welfare and savings) from its long-term ambition (a larger cooperative/investment institution).',
      'Agree what success should look like by 31 December 2027.',
    ],
    expectedDecisionOutput: 'Adopt a one-page vision, mission, values and 2027 objectives.',
  },
  {
    title: 'Membership, eligibility and member responsibilities',
    phaseLabel: 'Phase 1: Foundation & Governance',
    points: [
      'Define who may join, the application and approval process, and the role of the Chairperson and members.',
      'Set a reasonable membership orientation period and explain all financial obligations before admission.',
      'Agree member rights, duties, privacy expectations and consequences of misconduct.',
      'Decide how members may resign, be suspended or be removed, with a fair appeal process.',
    ],
    expectedDecisionOutput:
      'Approve membership and exit rules; create a standard membership form and register.',
  },
  {
    title: 'Member Beneficiary / Next-of-Kin Nomination & Bereavement Claim Rule',
    phaseLabel: 'Phase 1: Foundation & Governance',
    isRecommendedAddition: true,
    points: [
      'Require every approved member to maintain up-to-date verified Next-of-Kin & relationship details.',
      'Define documentation needed before releasing deceased/incapacitated member savings (death certificate/official letter + two-officer verification).',
      'Clarify how any outstanding loan or penalty is offset strictly against member savings before payout.',
      'Review and update beneficiary records annually alongside membership register checks.',
    ],
    expectedDecisionOutput:
      'Approve a Next-of-Kin nomination & bereavement settlement clause in the membership policy.',
  },
  {
    title: 'Constitution, governance and decision-making',
    phaseLabel: 'Phase 1: Foundation & Governance',
    points: [
      'Review leadership roles, powers and limits of the Chairperson, Secretary and Treasurer.',
      'Consider a supervisory/audit function separate from the officers handling money.',
      'Set quorum, voting thresholds, conflict-of-interest declarations and minute-approval rules.',
      'Decide how policies are proposed, reviewed, amended and recorded.',
    ],
    expectedDecisionOutput:
      'Approve a constitution/bylaws drafting team and a timetable for member ratification.',
  },

  // Phase 2: Fortnightly Rhythm, Weekly Savings & Member Communications (Mar – Apr 2027)
  {
    title: 'Attendance, meeting access and member participation',
    phaseLabel: 'Phase 2: Meetings, Savings & Comms',
    points: [
      'Review complaints about inability to attend weekly Monday meetings.',
      'Approve the proposed fortnightly formal meeting rhythm, with optional monthly/quarterly alternatives if members prefer.',
      'Agree meeting notice, agenda publication, attendance, apologies, quorum, remote access and minutes.',
      'Allow members to submit questions or written views before meetings.',
    ],
    expectedDecisionOutput:
      'Vote on the meeting frequency and adopt a clear attendance and participation policy.',
  },
  {
    title: 'Contributions, savings and group-growth fund',
    phaseLabel: 'Phase 2: Meetings, Savings & Comms',
    points: [
      'Confirm whether the KSh 200 weekly contribution and 25% growth / 75% member-savings split remain suitable.',
      'Define due dates, payment references, late payments, missed contributions and hardship arrangements.',
      'Clarify whether savings are withdrawable, when they can be accessed and how balances are calculated.',
      'Decide whether the contribution amount can change and what member vote is required.',
    ],
    expectedDecisionOutput:
      'Approve a written contribution and savings policy, including treatment of arrears.',
  },
  {
    title: 'Weekly KSh 200 Contribution Tracking Alongside Fortnightly (14-Day) Meetings',
    phaseLabel: 'Phase 2: Meetings, Savings & Comms',
    isRecommendedAddition: true,
    points: [
      'Reconfirm KSh 200 every Monday (or by Sunday midnight) even on non-meeting Mondays.',
      'Clarify whether missed weekly deadlines on non-meeting Mondays carry a separate grace period before fortnightly arrears review.',
      'Verify Secretary fortnightly meeting report checks both weeks since the prior sitting.',
      'Align AllyMember contribution reminders and SAVA weekly encouragement messages with the fortnightly meeting calendar.',
    ],
    expectedDecisionOutput:
      'Confirm two-week reconciliation table for weekly savings during fortnightly meetings.',
  },
  {
    title: 'Allies Dispatch SMS Bundle Budget & Notification Channel Policy',
    phaseLabel: 'Phase 2: Meetings, Savings & Comms',
    isRecommendedAddition: true,
    points: [
      'Allocate a dedicated monthly airtime/SMS bundle budget line for Allies Dispatch.',
      'Define fallback procedure when SIM dispatch fails (Portal Notice + AllyMember Push + WhatsApp Notice).',
      'Audit phone-number privacy so member numbers stay masked ("PROTECTED") in web logs.',
      'Review quarterly delivery logs to confirm every active member receives 8:10 AM EAT, 9:00 PM EAT, and weekly savings alerts reliably.',
    ],
    expectedDecisionOutput:
      'Approve monthly Allies Dispatch communication budget and delivery SLA.',
  },

  // Phase 3: Financial Records, Safeguarding Funds, Custody & Budgets (Apr – Jul 2027)
  {
    title: 'Financial records, receipts and monthly reporting',
    phaseLabel: 'Phase 3: Records, Custody & Controls',
    points: [
      'Agree the records required for every transaction: date, member, amount, category, reference and approver.',
      'Set up member statements, cashbook, ledger, bank/mobile-money reconciliation and receipt procedures.',
      'Require monthly reports showing opening balance, money received, money spent, closing balance and member balances.',
      'Set correction procedures so entries are never silently deleted or altered.',
    ],
    expectedDecisionOutput: 'Approve a standard monthly financial report and reconciliation checklist.',
  },
  {
    title: 'Quarterly Anti-Forged Receipt & Ledger Audit Checkpoint',
    phaseLabel: 'Phase 3: Records, Custody & Controls',
    isRecommendedAddition: true,
    points: [
      'Appoint an internal reviewer (non-Treasurer) to verify random receipt numbers using the Treasurer QR/Receipt Verifier.',
      'Confirm exact handling procedure when a receipt verification returns "TAMPERED" or "NOT FOUND".',
      'Confirm retention policy for voided receipts (never deleted; stamped VOIDED in ledger).',
      'Publish quarterly verification pass/flag totals in the member portal summary without exposing private phone numbers.',
    ],
    expectedDecisionOutput:
      'Approve a quarterly receipt & ledger spot-audit checklist.',
  },
  {
    title: 'Safeguarding group funds and financial controls',
    phaseLabel: 'Phase 3: Records, Custody & Controls',
    points: [
      'Agree who can initiate, approve and confirm payments, and introduce dual approval where practical.',
      'Set limits for routine expenses and require member approval for exceptional spending.',
      'Prohibit personal use of group funds and undocumented cash handling.',
      'Agree secure access, password/2FA practices, transaction alerts and backup records.',
    ],
    expectedDecisionOutput: 'Adopt financial-control rules and a transaction-approval matrix.',
  },
  {
    title: 'Banking arrangements, custody and signatories',
    phaseLabel: 'Phase 3: Records, Custody & Controls',
    points: [
      'Review the current M-Shwari Locked Savings arrangement and its risks, access conditions and fees.',
      'Compare suitable regulated account options and establish whose names/signatures may operate the account.',
      'Require account statements and regular reconciliation; agree what happens if a treasurer changes.',
      'Do not collect public deposits or describe the group as a bank or licensed SACCO without the required legal status.',
    ],
    expectedDecisionOutput:
      'Approve a safe interim custody arrangement and assign due diligence on formal account options.',
  },
  {
    title: 'Treasurer Device / M-Shwari SIM Escrow & Anti-Single-Point-of-Failure Protocol',
    phaseLabel: 'Phase 3: Records, Custody & Controls',
    isRecommendedAddition: true,
    points: [
      'Document sealed dual-custody backup credentials (with Chairperson/Supervisory member) in a physical or encrypted vault.',
      'Verify Safaricom SIM ownership registration aligns with the group’s formal registration path.',
      'Conduct a quarterly continuity drill confirming Assistant Treasurer or Secretary handover readiness.',
      'Update handover checklists immediately whenever a Treasurer, Assistant Treasurer, or Signatory role changes.',
    ],
    expectedDecisionOutput:
      'Adopt a SIM & M-Shwari continuity escrow protocol with sealed emergency handover.',
  },
  {
    title: 'Budgeting, operating costs and financial sustainability',
    phaseLabel: 'Phase 3: Records, Custody & Controls',
    points: [
      'Prepare a realistic annual budget for communication, administration, registration, audit and other costs.',
      'Decide which expenses may be paid from the growth fund and which require a special vote.',
      'Set a minimum reserve and a process for approving withdrawals from it.',
      'Compare expected contributions with planned costs and avoid commitments the group cannot afford.',
    ],
    expectedDecisionOutput: 'Approve a 2027 budget, reserve target and spending limits.',
  },

  // Phase 4: Technology, Privacy, Risk & Oversight (Jul – Sep 2027)
  {
    title: 'Technology, website and data protection',
    phaseLabel: 'Phase 4: Tech, Risk & Oversight',
    points: [
      'Review the Success Allies website, member portal, payment workflow and automated meeting notices.',
      'Define who may view, edit, approve and export financial/member information.',
      'Set consent, privacy notices, secure authentication, backups, access logs and breach reporting.',
      'Ensure automated records are traceable and that a human officer approves high-impact financial actions.',
    ],
    expectedDecisionOutput:
      'Approve a technology and data-protection checklist with named system administrators.',
  },
  {
    title: 'Success Allies Connect Recording, AI Consent & Member Exit Privacy Policy',
    phaseLabel: 'Phase 4: Tech, Risk & Oversight',
    isRecommendedAddition: true,
    points: [
      'Confirm automated Connect link expiration once all participants exit so stale links cannot be reused.',
      'Confirm how long consented recordings vs. anonymized text minutes are retained.',
      'Establish consent rules before any member shares sensitive personal or financial documents during live screen sharing.',
      'Restrict access to any consented recordings and audit AI minutes drafts before Secretary submission to the Chairperson.',
    ],
    expectedDecisionOutput:
      'Approve live room recording consent, retention period, and link-security standard.',
  },
  {
    title: 'Risk management, fraud prevention and complaints',
    phaseLabel: 'Phase 4: Tech, Risk & Oversight',
    points: [
      'Identify risks: theft, fraud, mistaken transfers, default, data loss, disputes and leadership failure.',
      'Agree reporting channels, investigation steps, evidence preservation and protection against retaliation.',
      'Set a complaints and dispute-resolution process with time limits and an appeal route.',
      'Review emergency access and continuity arrangements if an officer becomes unavailable.',
    ],
    expectedDecisionOutput:
      'Adopt a risk register, complaints procedure and incident-response process.',
  },
  {
    title: 'Member protection, ethics and conflict resolution',
    phaseLabel: 'Phase 4: Tech, Risk & Oversight',
    points: [
      'Adopt a code of conduct covering honesty, confidentiality, respectful communication and conflicts of interest.',
      'Set rules for related-party loans, procurement and decisions involving officers or relatives.',
      'Agree mediation and escalation steps for disputes.',
      'Protect members from pressure, discrimination, intimidation and misleading financial claims.',
    ],
    expectedDecisionOutput: 'Approve a member-protection and ethics policy.',
  },
  {
    title: 'Transparency, audit and independent oversight',
    phaseLabel: 'Phase 4: Tech, Risk & Oversight',
    points: [
      'Decide who checks the Treasurer’s records and how often.',
      'Agree monthly reconciliations, quarterly internal reviews and an annual independent review/audit appropriate to the group’s legal form.',
      'Set document retention, access rights and procedures for reporting suspected irregularities.',
      'Require officers to hand over records, devices, passwords and assets through a documented process.',
    ],
    expectedDecisionOutput: 'Establish an oversight function and annual assurance calendar.',
  },

  // Phase 5: Welfare & Pre-Anniversary Loan Readiness (Sep – Nov 2027)
  {
    title: 'Member welfare, emergencies and support',
    phaseLabel: 'Phase 5: Welfare & Loan Readiness',
    points: [
      'Define what qualifies for emergency or welfare support and the evidence required.',
      'Separate welfare grants from loans and from members’ withdrawable savings.',
      'Set fair limits, approval procedures, repayment expectations where applicable and privacy safeguards.',
      'Ensure support decisions do not unfairly favour leaders, relatives or close friends.',
    ],
    expectedDecisionOutput: 'Approve a member-welfare and emergency-support framework.',
  },
  {
    title: 'Loan policy readiness and responsible lending',
    phaseLabel: 'Phase 5: Welfare & Loan Readiness',
    points: [
      'Review the proposed 3% loan interest: clarify whether it is flat or reducing-balance, per month or per year, and all fees.',
      'Define eligibility, maximum loan-to-savings ratio, guarantors/security, purpose and affordability checks.',
      'Set application, approval, disbursement, repayment schedule, early repayment and default procedures.',
      'Do not issue loans until the one-year operating and membership conditions have been met and the policy is approved.',
    ],
    expectedDecisionOutput:
      'Approve a loan-policy draft for legal/financial review; no loan launch by this meeting.',
  },
  {
    title: 'Loan default, arrears and fair recovery',
    phaseLabel: 'Phase 5: Welfare & Loan Readiness',
    points: [
      'Define reminders, grace periods, restructuring and hardship assessment.',
      'Clarify the existing rule on deductions from savings and ensure deductions follow approved rules and member notice.',
      'Set limits on penalties and prohibit harassment, public shaming or unauthorised access to personal property.',
      'Create a loan register and monthly portfolio report before any lending begins.',
    ],
    expectedDecisionOutput:
      'Approve a fair arrears and recovery procedure and loan-monitoring templates.',
  },

  // Phase 6: 2027 Accountability, Succession, Policy Consolidation & Annual Review (Nov – Dec 2027)
  {
    title: 'Performance review: savings, participation and controls',
    phaseLabel: 'Phase 6: 2027 Review & Ratification',
    points: [
      'Review contribution consistency, member balances, operating expenses and growth-fund performance.',
      'Review attendance, member participation, complaints, reconciliations and control failures.',
      'Compare actual results with the 2027 targets and explain variances.',
      'Agree corrective actions, responsible persons and deadlines.',
    ],
    expectedDecisionOutput: 'Approve a performance report and corrective-action tracker.',
  },
  {
    title: 'Leadership, succession and accountability',
    phaseLabel: 'Phase 6: 2027 Review & Ratification',
    points: [
      'Review whether officer roles and workload remain appropriate as the group grows.',
      'Set election/rotation rules, term limits if appropriate, eligibility and handover requirements.',
      'Discuss removal, suspension or resignation of officers through a fair documented process.',
      'Build leadership capacity so the group does not depend on one individual.',
    ],
    expectedDecisionOutput: 'Approve leadership succession and officer handover procedures.',
  },
  {
    title: 'Policy consolidation and member ratification',
    phaseLabel: 'Phase 6: 2027 Review & Ratification',
    points: [
      'Review all policies approved during 2027 and identify contradictions or missing provisions.',
      'Confirm which decisions are binding policies and which remain proposals.',
      'Approve the consolidated policy register, version date and amendment procedure.',
      'Confirm records, balances, outstanding actions and handover arrangements for year-end.',
    ],
    expectedDecisionOutput:
      'Ratify the 2027 policy pack and publish the approved version to all members.',
  },
  {
    title: 'Annual general review, accountability and 2028 launch',
    phaseLabel: 'Phase 6: 2027 Review & Ratification',
    points: [
      'Present the annual financial and governance report, including income, expenditure, balances and unresolved issues.',
      'Review achievements, failures, lessons, member feedback and officer performance.',
      'Confirm the 2028 meeting calendar, priorities, budget and responsible persons.',
      'Close the year with a transparent statement of the group’s financial position and next steps.',
    ],
    expectedDecisionOutput: 'Adopt the annual review minutes and launch the approved 2028 plan.',
    isYearEndSpecial: true,
  },

  // Phase 7: Q1 2028 — Capacity Building, Expansion, Investments & Legal Transformation (Jan – Mar 2028)
  {
    title: '2028 strategy, targets and financial plan',
    phaseLabel: 'Phase 7 (2028): Expansion & Legal Roadmap',
    points: [
      'Set realistic 2028 targets for membership, contributions, reserves, governance and training.',
      'Prepare a draft 2028 budget and calendar of meetings, reviews and compliance tasks.',
      'Decide which projects are ready to proceed and which need more research.',
      'Assign each target to an accountable officer or committee.',
    ],
    expectedDecisionOutput:
      'Approve a draft 2028 strategic plan and budget for final member ratification.',
  },
  {
    title: 'Financial literacy and member capacity building',
    phaseLabel: 'Phase 7 (2028): Expansion & Legal Roadmap',
    points: [
      'Train members on budgeting, saving, interest, inflation, debt, risk and responsible borrowing.',
      'Explain the group’s statements and financial reports so every member can question them.',
      'Assign short learning presentations to members and record attendance/completion.',
      'Identify skills needed in accounting, law, technology, cooperative management and investment.',
    ],
    expectedDecisionOutput: 'Adopt a quarterly member-training programme.',
  },
  {
    title: 'Growth strategy and responsible member recruitment',
    phaseLabel: 'Phase 7 (2028): Expansion & Legal Roadmap',
    points: [
      'Set a controlled growth target based on the group’s ability to manage members and records.',
      'Decide whether to expand beyond the original friends and what screening and orientation will apply.',
      'Assess the effect of growth on governance, capital, workload and trust.',
      'Prohibit recruitment promises of guaranteed profits, loans or investment returns.',
    ],
    expectedDecisionOutput: 'Approve a measured recruitment plan and membership-capacity limits.',
  },
  {
    title: 'Investment policy and use of the growth fund',
    phaseLabel: 'Phase 7 (2028): Expansion & Legal Roadmap',
    points: [
      'Distinguish member savings from the group’s own growth capital; do not mix the two.',
      'Set investment objectives, permitted products, risk limits, liquidity needs and approval thresholds.',
      'Require independent research, written proposals and disclosure of conflicts before investing.',
      'Avoid speculative schemes, guaranteed-return claims and investing money needed for near-term obligations.',
    ],
    expectedDecisionOutput:
      'Approve investment principles and a due-diligence checklist; defer actual investments until authorised.',
  },
  {
    title: 'Partnerships, income generation and enterprise opportunities',
    phaseLabel: 'Phase 7 (2028): Expansion & Legal Roadmap',
    points: [
      'Identify realistic group-owned income opportunities that match members’ skills and available capital.',
      'Require business cases covering costs, market demand, risks, expected cash flow and exit options.',
      'Set rules for partnerships, procurement, related-party transactions and signing contracts.',
      'Start with small, testable projects rather than committing all group funds.',
    ],
    expectedDecisionOutput:
      'Select at most one or two opportunities for feasibility study, not immediate investment.',
  },
  {
    title: 'Legal structure: group, self-help group, cooperative or SACCO',
    phaseLabel: 'Phase 7 (2028): Expansion & Legal Roadmap',
    points: [
      'Compare possible legal forms and what each permits the group to do.',
      'Identify registration, governance, reporting, tax and member-protection obligations.',
      'Seek guidance from the relevant Kenyan authorities and a qualified cooperative/legal adviser.',
      'Do not assume that operating informally gives the group authority to conduct regulated financial business.',
    ],
    expectedDecisionOutput:
      'Select a preferred legal-structure option for professional verification before registration.',
  },
  {
    title: 'Regulatory pathway and long-term institution roadmap',
    phaseLabel: 'Phase 7 (2028): Expansion & Legal Roadmap',
    points: [
      'Map the difference between a member savings group, an investment cooperative, a regulated SACCO and a bank.',
      'Review SASRA requirements for applicable SACCO activities and CBK licensing requirements for banking business.',
      'Discuss capital, governance, risk management, audited accounts, management capacity and compliance costs.',
      'Treat becoming a bank as a long-term possibility, not a 2027 operational promise.',
    ],
    expectedDecisionOutput:
      'Adopt a staged 3–5 year feasibility-study plan, subject to expert and regulator guidance.',
  },
];

export const RECOMMENDED_ADDITIONAL_AGENDA_ITEMS: RecommendedAdditionalAgendaItem[] = [
  {
    id: 'rec_next_of_kin_estate',
    title: 'Member Beneficiary / Next-of-Kin Nomination & Bereavement Claim Rule',
    suggestedMeetingNumber: 'SA-2027-03',
    suggestedDate: '2027-02-01',
    whyItMatters:
      'Integrated directly after Membership & Eligibility: specifies who inherits a member’s 75% savings balance upon demise or permanent incapacitation and what verification documents are required.',
    discussionPoints: [
      'Require every approved member to maintain up-to-date verified Next-of-Kin & relationship details.',
      'Define documentation needed before releasing deceased/incapacitated member savings (death certificate/official letter + two-officer verification).',
      'Clarify how any outstanding loan or penalty is offset strictly against member savings before payout.',
      'Review and update beneficiary records annually alongside membership register checks.',
    ],
    expectedDecisionOutput:
      'Approve a Next-of-Kin nomination & bereavement settlement clause in the membership policy.',
    approvalStatus: 'scheduled_for_discussion',
  },
  {
    id: 'rec_weekly_contribution_fortnightly_sync',
    title: 'Weekly KSh 200 Contribution Tracking Alongside Fortnightly (14-Day) Meetings',
    suggestedMeetingNumber: 'SA-2027-07',
    suggestedDate: '2027-03-29',
    whyItMatters:
      'Integrated directly after Contributions & Savings: aligns weekly Monday contributions with the 14-day meeting review cycle so members track both weeks between sittings.',
    discussionPoints: [
      'Reconfirm KSh 200 every Monday (or by Sunday midnight) even on non-meeting Mondays.',
      'Clarify whether missed weekly deadlines on non-meeting Mondays carry a separate grace period before fortnightly arrears review.',
      'Verify Secretary fortnightly meeting report checks both weeks since the prior sitting.',
      'Align AllyMember contribution reminders and SAVA weekly encouragement messages with the fortnightly meeting calendar.',
    ],
    expectedDecisionOutput:
      'Confirm two-week reconciliation table for weekly savings during fortnightly meetings.',
    approvalStatus: 'scheduled_for_discussion',
  },
  {
    id: 'rec_dispatch_sms_budget_optout',
    title: 'Allies Dispatch SMS Bundle Budget & Notification Channel Policy',
    suggestedMeetingNumber: 'SA-2027-08',
    suggestedDate: '2027-04-12',
    whyItMatters:
      'Scheduled right after Weekly Savings Alignment: ensures Allies Dispatch airtime/SMS bundles and fallback portal/AllyMember alerts stay funded year-round.',
    discussionPoints: [
      'Allocate a dedicated monthly airtime/SMS bundle budget line for Allies Dispatch.',
      'Define fallback procedure when SIM dispatch fails (Portal Notice + AllyMember Push + WhatsApp Notice).',
      'Audit phone-number privacy so member numbers stay masked ("PROTECTED") in web logs.',
      'Review quarterly delivery logs to confirm every active member receives 8:10 AM EAT, 9:00 PM EAT, and weekly savings alerts reliably.',
    ],
    expectedDecisionOutput:
      'Approve monthly Allies Dispatch communication budget and delivery SLA.',
    approvalStatus: 'scheduled_for_discussion',
  },
  {
    id: 'rec_digital_receipt_audit_qr',
    title: 'Quarterly Anti-Forged Receipt & Ledger Audit Checkpoint',
    suggestedMeetingNumber: 'SA-2027-10',
    suggestedDate: '2027-05-10',
    whyItMatters:
      'Integrated right after Financial Records & Receipts: establishes non-Treasurer quarterly spot checks using the website’s cryptographic QR receipt verifier.',
    discussionPoints: [
      'Appoint an internal reviewer (non-Treasurer) to verify random receipt numbers using the Treasurer QR/Receipt Verifier.',
      'Confirm exact handling procedure when a receipt verification returns "TAMPERED" or "NOT FOUND".',
      'Confirm retention policy for voided receipts (never deleted; stamped VOIDED in ledger).',
      'Publish quarterly verification pass/flag totals in the member portal summary without exposing private phone numbers.',
    ],
    expectedDecisionOutput:
      'Approve a quarterly receipt & ledger spot-audit checklist.',
    approvalStatus: 'scheduled_for_discussion',
  },
  {
    id: 'rec_dual_custody_sim_recovery',
    title: 'Treasurer Device / M-Shwari SIM Escrow & Anti-Single-Point-of-Failure Protocol',
    suggestedMeetingNumber: 'SA-2027-13',
    suggestedDate: '2027-06-21',
    whyItMatters:
      'Integrated right after Banking Arrangements & Signatories: eliminates single-phone failure risks on M-Shwari Locked Savings and Allies Treasurer/Dispatch SIMs.',
    discussionPoints: [
      'Document sealed dual-custody backup credentials (with Chairperson/Supervisory member) in a physical or encrypted vault.',
      'Verify Safaricom SIM ownership registration aligns with the group’s formal registration path.',
      'Conduct a quarterly continuity drill confirming Assistant Treasurer or Secretary handover readiness.',
      'Update handover checklists immediately whenever a Treasurer, Assistant Treasurer, or Signatory role changes.',
    ],
    expectedDecisionOutput:
      'Adopt a SIM & M-Shwari continuity escrow protocol with sealed emergency handover.',
    approvalStatus: 'scheduled_for_discussion',
  },
  {
    id: 'rec_connect_privacy_retention',
    title: 'Success Allies Connect Recording, AI Consent & Member Exit Privacy Policy',
    suggestedMeetingNumber: 'SA-2027-16',
    suggestedDate: '2027-08-02',
    whyItMatters:
      'Paired with Technology, Website & Data Protection: formalizes Connect recording consent, SAVA transcript retention, screen-sharing safeguards, and automatic link expiry.',
    discussionPoints: [
      'Confirm automated Connect link expiration once all participants exit so stale links cannot be reused.',
      'Confirm how long consented recordings vs. anonymized text minutes are retained.',
      'Establish consent rules before any member shares sensitive personal or financial documents during live screen sharing.',
      'Restrict access to any consented recordings and audit AI minutes drafts before Secretary submission to the Chairperson.',
    ],
    expectedDecisionOutput:
      'Approve live room recording consent, retention period, and link-security standard.',
    approvalStatus: 'scheduled_for_discussion',
  },
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatUtcIsoDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function formatSlotAgendaText(topic: RawRoadmapTopic): string {
  const lines = topic.points.map((pt, idx) => `${idx + 1}. ${pt}`);
  lines.push(`Expected decision/output: ${topic.expectedDecisionOutput}`);
  return lines.join('\n');
}

export function generate2027ApprovedSchedule(): Approved2027MeetingSlot[] {
  return ROADMAP_2027_TOPICS.map((topic, i) => {
    const seq = i + 1;
    const isSpecial = Boolean(topic.isYearEndSpecial);
    const isoDate = formatUtcIsoDate(FIRST_2027_MEETING_UTC + i * 14 * 86400000);
    const yearPrefix = isoDate.slice(0, 4);
    const numStr = `SA-${yearPrefix}-${pad2(seq)}`;
    return {
      meetingNumber: numStr,
      sequenceNumber: seq,
      date: isoDate,
      title: topic.title,
      phaseLabel: topic.phaseLabel,
      notificationEatTime: '08:10 AM EAT',
      midNoticeEatTime: '08:30 PM EAT',
      secondNoticeEatTime: '09:00 PM EAT',
      startEatTime: '21:10 EAT',
      checkInOpenEatTime: '19:00 EAT',
      cutoffEatTime: '21:15 EAT',
      isYearEndSpecial: isSpecial,
      isRecommendedAddition: Boolean(topic.isRecommendedAddition),
      approvalStatus: 'proposed_for_ratification',
      version: '2027-2028.2-sequenced',
      agendaPoints: [...topic.points],
      expectedDecisionOutput: topic.expectedDecisionOutput,
      defaultAgenda: formatSlotAgendaText(topic),
    };
  });
}

export const APPROVED_2027_MEETINGS: Approved2027MeetingSlot[] = generate2027ApprovedSchedule();
export const APPROVED_FORTNIGHTLY_ROADMAP: Approved2027MeetingSlot[] = APPROVED_2027_MEETINGS;

const APPROVED_2027_DATE_SET = new Set(APPROVED_2027_MEETINGS.map((m) => m.date));
const APPROVED_2027_BY_DATE = new Map(APPROVED_2027_MEETINGS.map((m) => [m.date, m]));

export function isApproved2027MeetingDate(isoDate: string): boolean {
  return APPROVED_2027_DATE_SET.has((isoDate || '').slice(0, 10));
}

export function getApproved2027MeetingByDate(isoDate: string): Approved2027MeetingSlot | null {
  return APPROVED_2027_BY_DATE.get((isoDate || '').slice(0, 10)) || null;
}

/**
 * Checks whether an ISO date falls strictly on the fortnightly (14-day) Monday cadence
 * anchored at Monday 2027-01-04 (continuing seamlessly through 2027, 2028, and beyond).
 */
export function isFortnightlyCadenceMonday(isoDate: string): boolean {
  const normalized = (isoDate || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return false;
  const [y, m, d] = normalized.split('-').map(Number);
  const utc = Date.UTC(y, m - 1, d);
  const diffDays = Math.round((utc - FIRST_2027_MEETING_UTC) / 86400000);
  if (diffDays < 0) return false;
  return diffDays % 14 === 0;
}

/**
 * Determines whether a given Monday (YYYY-MM-DD in EAT) is an active meeting Monday.
 * - Starting 2027-01-04: True every 14 days (across all 33 sequenced 2027–2028 meetings and ongoing biweekly Mondays),
 *   OR if an explicit scheduled meeting exists in Firestore.
 * - Off-week Mondays without an explicit Firestore meeting return false so reminders, auto links,
 *   Allies Dispatch meeting SMS, and cutoff penalties are suppressed while weekly contributions stay weekly.
 */
export function isScheduledMeetingMonday(
  mondayIso: string,
  meetings: Array<Pick<MeetingRecord, 'date' | 'status'>> = []
): boolean {
  const normalized = (mondayIso || '').slice(0, 10);
  if (!normalized) return false;

  const hasExplicitFirestoreMeeting = meetings.some(
    (m) => m.date === normalized && m.status !== 'archived'
  );
  if (hasExplicitFirestoreMeeting) return true;

  // Strictly fortnightly starting Monday 2027-01-04; suppress pre-launch & off-week Mondays.
  if (normalized < '2027-01-04') {
    return false;
  }

  return isFortnightlyCadenceMonday(normalized);
}

/**
 * Returns the next scheduled fortnightly Monday meeting date (YYYY-MM-DD, anchored at 2027-01-04)
 * on or after `fromIso`.
 */
export function getNextFortnightlyMeetingDateIso(fromIso: string): string {
  const normalized = (fromIso || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized) || normalized <= '2027-01-04') {
    return '2027-01-04';
  }
  const [y, m, d] = normalized.split('-').map(Number);
  const utc = Date.UTC(y, m - 1, d);
  const diffDays = Math.ceil((utc - FIRST_2027_MEETING_UTC) / 86400000);
  const steps = Math.ceil(diffDays / 14);
  const nextUtc = FIRST_2027_MEETING_UTC + steps * 14 * 86400000;
  const dt = new Date(nextUtc);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

export function getNextApproved2027Meeting(fromIsoDate: string): Approved2027MeetingSlot | null {
  const normalized = (fromIsoDate || '').slice(0, 10);
  return APPROVED_2027_MEETINGS.find((m) => m.date >= normalized) || null;
}

export interface ResolvedConnectDayAgenda {
  agendaText: string;
  sourceLabel: string;
  roadmapSlot: Approved2027MeetingSlot | null;
}

export function resolveConnectDayAgenda(params: {
  scheduledDate?: string;
  connectAgenda?: string;
  governanceMeetings?: Array<Pick<MeetingRecord, 'date' | 'agenda' | 'title'>>;
}): ResolvedConnectDayAgenda {
  const normalizedDate = (params.scheduledDate || '').slice(0, 10);
  const roadmapSlot = normalizedDate ? getApproved2027MeetingByDate(normalizedDate) : null;
  const isGenericEmpty = (txt: string) => !txt || /^none(\s+specified)?$/i.test(txt.trim());

  const cleanConnect = (params.connectAgenda || '').trim();
  if (!isGenericEmpty(cleanConnect)) {
    return {
      agendaText: cleanConnect,
      sourceLabel: 'Scheduled Connect Room Agenda',
      roadmapSlot,
    };
  }

  const matchingGov = (params.governanceMeetings || []).find(
    (m) => (m.date || '').slice(0, 10) === normalizedDate && !isGenericEmpty(m.agenda || '')
  );
  if (matchingGov?.agenda) {
    return {
      agendaText: matchingGov.agenda.trim(),
      sourceLabel: 'Secretary Scheduled Meeting Agenda',
      roadmapSlot,
    };
  }

  if (roadmapSlot) {
    return {
      agendaText: roadmapSlot.defaultAgenda,
      sourceLabel: `Stored 2027–2028 Agenda (${roadmapSlot.meetingNumber})`,
      roadmapSlot,
    };
  }

  return {
    agendaText: '',
    sourceLabel: '',
    roadmapSlot: null,
  };
}

export interface UpcomingAgendaCatalogItem {
  key: string;
  source: 'connect_room' | 'governance_meeting' | 'stored_2027_roadmap';
  sourceLabel: string;
  meetingNumber: string;
  date: string;
  startTimeEat: string;
  title: string;
  phaseLabel: string;
  agendaText: string;
  agendaPoints: string[];
  expectedDecisionOutput: string;
  isRecommendedAddition?: boolean;
  isYearEndSpecial?: boolean;
}

export function dedupeMeetingsByDate(meetings: MeetingRecord[]): MeetingRecord[] {
  const rankStatus = (status: MeetingRecord['status']): number => {
    if (status === 'completed') return 3;
    if (status === 'scheduled') return 2;
    return 1; // archived
  };
  const scoreMeeting = (m: MeetingRecord): number => {
    let score = rankStatus(m.status) * 100;
    if (m.id && /^monday_\d{4}_\d{4}-\d{2}-\d{2}$/.test(m.id)) score += 20;
    if (m.agenda && m.agenda.trim() && !/^none(\s+specified)?$/i.test(m.agenda.trim())) score += 10;
    if (m.meetLink && m.meetLink.trim()) score += 5;
    if ((m.attendeesCount || 0) > 0) score += 5;
    return score;
  };

  const result: MeetingRecord[] = [];
  const indexByDate = new Map<string, number>();

  for (const m of meetings) {
    const dateKey = (m.date || '').slice(0, 10);
    if (!dateKey) {
      result.push(m);
      continue;
    }
    const existingIdx = indexByDate.get(dateKey);
    if (existingIdx === undefined) {
      indexByDate.set(dateKey, result.length);
      result.push(m);
    } else if (scoreMeeting(m) > scoreMeeting(result[existingIdx])) {
      result[existingIdx] = m;
    }
  }

  return result;
}

export function buildUpcomingAgendasCatalog(params: {
  fromDateIso: string;
  searchQuery?: string;
  sourceFilter?: 'all' | 'scheduled' | 'roadmap';
  connectMeetings?: Array<{
    meetingId: string;
    title: string;
    scheduledDate: string;
    startTime: string;
    agenda?: string;
    status: string;
  }>;
  governanceMeetings?: Array<
    Pick<MeetingRecord, 'id' | 'meetingNumber' | 'title' | 'date' | 'time' | 'agenda' | 'status'>
  >;
}): UpcomingAgendaCatalogItem[] {
  const fromDate = (params.fromDateIso || '').slice(0, 10);
  const filterMode = params.sourceFilter || 'all';
  const sourceRank: Record<UpcomingAgendaCatalogItem['source'], number> = {
    connect_room: 0,
    governance_meeting: 1,
    stored_2027_roadmap: 2,
  };
  const isMeaningfulAgenda = (text?: string): boolean =>
    Boolean(text && text.trim() && !/^none(\s+specified)?$/i.test(text.trim()));

  const itemsByKey = new Map<string, UpcomingAgendaCatalogItem>();
  const keyByDate = new Map<string, string>();

  const upsertCatalogItem = (candidate: UpcomingAgendaCatalogItem) => {
    const dateKey = (candidate.date || '').slice(0, 10);
    if (!dateKey) {
      if (!itemsByKey.has(candidate.key)) {
        itemsByKey.set(candidate.key, candidate);
      }
      return;
    }

    const dateSourceKey = `${candidate.source}:${dateKey}`;
    const existingKey = keyByDate.get(dateSourceKey);
    if (!existingKey) {
      keyByDate.set(dateSourceKey, candidate.key);
      itemsByKey.set(candidate.key, candidate);
      return;
    }

    const existing = itemsByKey.get(existingKey)!;
    const candidateWins = sourceRank[candidate.source] < sourceRank[existing.source];
    const winner = candidateWins ? candidate : existing;
    const fallback = candidateWins ? existing : candidate;

    const merged: UpcomingAgendaCatalogItem = {
      ...winner,
      meetingNumber:
        winner.meetingNumber && winner.meetingNumber !== 'CONNECT' && winner.meetingNumber !== 'MTG'
          ? winner.meetingNumber
          : fallback.meetingNumber || winner.meetingNumber,
      phaseLabel:
        winner.phaseLabel &&
        winner.phaseLabel !== 'Scheduled Connect Session' &&
        winner.phaseLabel !== 'Scheduled Governance Sitting'
          ? winner.phaseLabel
          : fallback.phaseLabel || winner.phaseLabel,
      agendaText: isMeaningfulAgenda(winner.agendaText)
        ? winner.agendaText
        : fallback.agendaText || winner.agendaText,
      agendaPoints: winner.agendaPoints.length > 0 ? winner.agendaPoints : fallback.agendaPoints,
      expectedDecisionOutput:
        winner.expectedDecisionOutput || fallback.expectedDecisionOutput || '',
      isRecommendedAddition: winner.isRecommendedAddition ?? fallback.isRecommendedAddition,
      isYearEndSpecial: winner.isYearEndSpecial ?? fallback.isYearEndSpecial,
    };

    if (candidateWins) {
      itemsByKey.delete(existingKey);
      keyByDate.set(dateSourceKey, merged.key);
      itemsByKey.set(merged.key, merged);
    } else {
      itemsByKey.set(existingKey, merged);
    }
  };

  if (filterMode === 'all' || filterMode === 'scheduled') {
    for (const cm of params.connectMeetings || []) {
      const date = (cm.scheduledDate || '').slice(0, 10);
      if (cm.status === 'ended' || cm.status === 'expired' || cm.status === 'cancelled') continue;
      if (fromDate && date && date < fromDate) continue;
      const roadmapMatch = getApproved2027MeetingByDate(date);
      const agendaText = isMeaningfulAgenda(cm.agenda)
        ? cm.agenda!.trim()
        : roadmapMatch?.defaultAgenda || cm.title;
      upsertCatalogItem({
        key: `connect_${cm.meetingId}`,
        source: 'connect_room',
        sourceLabel: 'Upcoming Connect Room',
        meetingNumber: roadmapMatch?.meetingNumber || 'CONNECT',
        date,
        startTimeEat: cm.startTime ? `${cm.startTime.replace(/\s*EAT$/i, '')} EAT` : '21:10 EAT',
        title: cm.title,
        phaseLabel: roadmapMatch?.phaseLabel || 'Scheduled Connect Session',
        agendaText,
        agendaPoints: roadmapMatch?.agendaPoints ? [...roadmapMatch.agendaPoints] : [],
        expectedDecisionOutput: roadmapMatch?.expectedDecisionOutput || '',
        isRecommendedAddition: roadmapMatch?.isRecommendedAddition,
        isYearEndSpecial: roadmapMatch?.isYearEndSpecial,
      });
    }

    for (const gm of params.governanceMeetings || []) {
      const date = (gm.date || '').slice(0, 10);
      if (gm.status === 'completed' || gm.status === 'archived') continue;
      if (fromDate && date && date < fromDate) continue;
      const roadmapMatch = getApproved2027MeetingByDate(date);
      const agendaText = isMeaningfulAgenda(gm.agenda)
        ? gm.agenda!.trim()
        : roadmapMatch?.defaultAgenda || gm.title;
      upsertCatalogItem({
        key: `gov_${gm.id || `${gm.meetingNumber}_${date}`}`,
        source: 'governance_meeting',
        sourceLabel: 'Secretary Scheduled Meeting',
        meetingNumber: gm.meetingNumber || roadmapMatch?.meetingNumber || 'MTG',
        date,
        startTimeEat: gm.time || '21:10 EAT',
        title: gm.title,
        phaseLabel: roadmapMatch?.phaseLabel || 'Scheduled Governance Sitting',
        agendaText,
        agendaPoints: roadmapMatch?.agendaPoints ? [...roadmapMatch.agendaPoints] : [],
        expectedDecisionOutput: roadmapMatch?.expectedDecisionOutput || '',
        isRecommendedAddition: roadmapMatch?.isRecommendedAddition,
        isYearEndSpecial: roadmapMatch?.isYearEndSpecial,
      });
    }
  }

  if (filterMode === 'all' || filterMode === 'roadmap') {
    for (const slot of APPROVED_2027_MEETINGS) {
      if (filterMode !== 'roadmap' && fromDate && slot.date < fromDate && !params.searchQuery?.trim()) {
        // In 'all' mode, show future roadmap agendas; in 'roadmap' mode, always show all 33 agendas
        continue;
      }
      upsertCatalogItem({
        key: `roadmap_${slot.meetingNumber}_${slot.date}`,
        source: 'stored_2027_roadmap',
        sourceLabel: 'Stored 2027–2028 Agenda',
        meetingNumber: slot.meetingNumber,
        date: slot.date,
        startTimeEat: slot.startEatTime,
        title: slot.title,
        phaseLabel: slot.phaseLabel,
        agendaText: slot.defaultAgenda,
        agendaPoints: [...slot.agendaPoints],
        expectedDecisionOutput: slot.expectedDecisionOutput,
        isRecommendedAddition: slot.isRecommendedAddition,
        isYearEndSpecial: slot.isYearEndSpecial,
      });
    }
  }

  const items = Array.from(itemsByKey.values());
  const q = (params.searchQuery || '').trim().toLowerCase();
  const filtered = q
    ? items.filter((item) => {
        const haystack = [
          item.meetingNumber,
          item.date,
          item.title,
          item.phaseLabel,
          item.sourceLabel,
          item.agendaText,
          item.expectedDecisionOutput,
          ...item.agendaPoints,
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(q);
      })
    : items;

  filtered.sort((a, b) => {
    const d = (a.date || '').localeCompare(b.date || '');
    if (d !== 0) return d;
    if (a.source !== b.source) {
      return sourceRank[a.source] - sourceRank[b.source];
    }
    return a.meetingNumber.localeCompare(b.meetingNumber);
  });

  return filtered;
}

export function build2027FortnightlyMeetingsIcs(params: {
  portalUrl?: string;
  defaultMeetLink?: string;
}): string {
  const portal = (params.portalUrl || 'https://success-allies-2026-za.web.app').trim();
  const meet = (params.defaultMeetLink || GOOGLE_MEET_NEW_URL).trim();

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Success Allies//2027-2028 Fortnightly Meetings//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    'UID:success-allies-fortnightly-2027-2028@success-allies-2026-za.web.app',
    'DTSTAMP:20270104T051000Z',
    // 21:10 EAT = 18:10 UTC; 22:10 EAT = 19:10 UTC (33 sittings from 2027-01-04 through 2028-03-27)
    'DTSTART:20270104T181000Z',
    'DTEND:20270104T191000Z',
    'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO;UNTIL=20280327T235959Z',
    'SUMMARY:Success Allies Fortnightly Meeting (9:10 PM EAT)',
    `DESCRIPTION:Success Allies Fortnightly Monday Meeting every 14 days from 4 Jan 2027 through 27 Mar 2028 (33 sequenced agendas) at 9:10 PM EAT. 8:10 AM EAT agenda & link notice + SMS, 8:30 PM EAT evening reminder, 9:00 PM EAT link activation & final call. Connect/Meet: ${meet} · Portal: ${portal}`,
    `URL:${portal}`,
    // 8:10 AM EAT morning agenda & link notice (13 hours before 9:10 PM EAT)
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:8:10 AM EAT: Success Allies fortnightly meeting tonight at 9:10 PM EAT. Review uploaded agenda & meeting link (activates 9:00 PM EAT) on Portal/AllyMember.',
    'TRIGGER:-PT13H',
    'END:VALARM',
    // 7:00 PM EAT check-in alarm (130 minutes before 9:10 PM EAT)
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:7:00 PM EAT: Attendance check-in is now open for tonight 9:10 PM EAT meeting.',
    'TRIGGER:-PT130M',
    'END:VALARM',
    // 8:30 PM EAT evening agenda & link reminder (40 minutes before 9:10 PM EAT)
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:8:30 PM EAT: Fortnightly meeting starts at 9:10 PM EAT. Review agenda now; link activates at 9:00 PM EAT.',
    'TRIGGER:-PT40M',
    'END:VALARM',
    // 9:00 PM EAT final reminder & link activation (10 minutes before 9:10 PM EAT start)
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:9:00 PM EAT: Meeting link is now ACTIVE! Meeting starts in 10 minutes (9:10 PM EAT).',
    'TRIGGER:-PT10M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}
