import { filterCountedApprovedMembers } from './memberVisibility';
import type {
  AnnouncementRecord,
  AttendanceCheckInRecord,
  AuditLogRecord,
  ContributionRecord,
  DigitalReceipt,
  DirectoryMember,
  FraudAlertRecord,
  GroupConfig,
  InAppNotificationRecord,
  KbChunkRecord,
  LedgerTransaction,
  LoanClearanceCertificateRecord,
  LoanRecord,
  MeetingRecord,
  MeetingResponseRecord,
  MinutesRecord,
  NoticeReceiptRecord,
  OfficialContactsSupportDoc,
  RepaymentRecord,
  UserAccount,
  UserRole,
} from '../types/portal';
import {
  assessMemberLoanCapacity,
  computeGroupFinancialReport,
  computeMemberFinancialSummary,
  computeWeeklyContributionStatus,
  evaluateLoanEligibility,
  formatKes,
  normalizeEffectiveGroupConfig,
  WAITING_PERIOD_POLICY_MESSAGE,
} from './accounting';
import {
  getNormalizedChairDecision,
  type MondayAttendancePhase,
  type NairobiClockState,
} from './attendanceSchedule';
import {
  deriveAttendanceRosterForDate,
  formatFormalMinutes,
  generateNextMeetingCode,
} from './minutesGenerator';
import { chunkKnowledgeDocument, STARTER_KNOWLEDGE_DOCS } from './savaKnowledgeSeed';
import { SAVA_IDENTITY } from './savaDirectory';
import type { SavaPersonalSummaryPayload, SupportTargetKey } from './savaClient';

export interface SavaNavigationTarget {
  nav:
    | 'member'
    | 'connect'
    | 'secretary'
    | 'treasurer'
    | 'chairperson'
    | 'knowledge'
    | 'announcements'
    | 'directory'
    | 'profile';
  subTab?: string;
  label: string;
}

export type SavaWorkflowTrigger =
  | 'start_mpesa_wizard'
  | 'start_reversal_wizard'
  | 'start_minutes_wizard'
  | 'import_historical_minutes';

export interface TreasurerStandingsDraftPayload {
  title: string;
  periodLabel: string;
  targetKes: number;
  collectedKes: number;
  expectedKes: number;
  paidCount: number;
  unpaidCount: number;
  whatsappDraftText: string;
  rows: Array<{
    memberName: string;
    memberCode: string;
    paidAmountKes: number;
    missingAmountKes: number;
    unpaidPenaltyKes: number;
    statusLabel: string;
  }>;
}

export interface SavaMinutesDraftPayload {
  meetingNumber: string;
  meetingTitle: string;
  meetingDate: string;
  meetingTime: string;
  venue: string;
  attendeesList: string;
  apologiesList: string;
  presentNames: string[];
  presentUids: string[];
  apologyNames: string[];
  absentNames: string[];
  openingPrayerBy: string;
  agendaItems: string;
  discussionNotes: string;
  resolutions: string;
  aob: string;
  closingNote: string;
  closingPrayerBy: string;
  formattedDocument: string;
}

export interface SavaEngineResult {
  answer: string;
  status: 'answered' | 'insufficient_knowledge' | 'out_of_scope' | 'auth_required_personal';
  citedSources: string[];
  recommendedOfficial: SupportTargetKey;
  offerPdfStatement: boolean;
  offerUserManualPdf?: boolean;
  personalSummary?: SavaPersonalSummaryPayload | null;
  matchingReceipts?: DigitalReceipt[];
  offerCheckInAction?: {
    weekDate: string;
    phase: MondayAttendancePhase;
    label: string;
  } | null;
  navigationActions?: SavaNavigationTarget[];
  workflowTrigger?: SavaWorkflowTrigger | null;
  treasurerStandingsDraft?: TreasurerStandingsDraftPayload | null;
  minutesDraftPayload?: SavaMinutesDraftPayload | null;
}

export interface SavaLocalEngineInput {
  query: string;
  userAccount: UserAccount;
  allUsers: UserAccount[];
  directory: DirectoryMember[];
  groupConfig: GroupConfig;
  meetings: MeetingRecord[];
  minutes: MinutesRecord[];
  contributions: ContributionRecord[];
  transactions: LedgerTransaction[];
  receipts: DigitalReceipt[];
  loans: LoanRecord[];
  repayments: RepaymentRecord[];
  announcements: AnnouncementRecord[];
  attendanceRecords: AttendanceCheckInRecord[];
  auditLogs: AuditLogRecord[];
  clockState: NairobiClockState;
  officialContacts: OfficialContactsSupportDoc | null;
  approvedKbChunks: KbChunkRecord[];
  fraudAlerts?: FraudAlertRecord[];
  clearanceCertificates?: LoanClearanceCertificateRecord[];
  notifications?: InAppNotificationRecord[];
  noticeReceipts?: NoticeReceiptRecord[];
  meetingResponses?: MeetingResponseRecord[];
}

export function buildTreasurerWeeklyStandingsDraft(params: {
  approvedMembers: DirectoryMember[];
  contributions: ContributionRecord[];
  transactions: LedgerTransaction[];
  loans: LoanRecord[];
  repayments: RepaymentRecord[];
  attendanceRecords: AttendanceCheckInRecord[];
  groupConfig: GroupConfig;
  fallbackMondayIso: string;
}): TreasurerStandingsDraftPayload {
  const effectiveConfig = normalizeEffectiveGroupConfig(params.groupConfig);
  const statuses = params.approvedMembers.map((m) => {
    const weekly = computeWeeklyContributionStatus(m.uid, params.contributions, effectiveConfig);
    const summary = computeMemberFinancialSummary(
      m.uid,
      params.transactions,
      params.contributions,
      params.loans,
      params.repayments,
      params.attendanceRecords
    );
    const unpaidPenaltyKes = Math.max(0, summary.penaltiesAssessedKes - summary.penaltiesPaidKes);
    const missingThisWeekKes = weekly.paidThisWeek
      ? 0
      : Math.max(0, effectiveConfig.weeklyContributionKes - weekly.paidThisWeekKes);
    return {
      member: m,
      weekly,
      unpaidPenaltyKes,
      missingThisWeekKes,
    };
  });

  const paid = statuses.filter((s) => s.weekly.paidThisWeek);
  const unpaid = statuses.filter((s) => !s.weekly.paidThisWeek);
  const refWeek = statuses[0]?.weekly;
  const periodLabel = `Week ${refWeek?.weekNumber ?? 1} (Starting ${refWeek?.weekStartIso ?? params.fallbackMondayIso})`;
  const collectedKes = statuses.reduce((acc, s) => acc + s.weekly.paidThisWeekKes, 0);
  const expectedKes = params.approvedMembers.length * effectiveConfig.weeklyContributionKes;

  const whatsappLines = [
    `*SUCCESS ALLIES — WEEKLY CONTRIBUTION UPDATE*`,
    `Period: ${periodLabel}`,
    `Weekly Target: ${formatKes(effectiveConfig.weeklyContributionKes)} | Collected: ${formatKes(collectedKes)} / ${formatKes(expectedKes)}`,
    ``,
    `*PAID (${paid.length}):* ${
      paid.length > 0
        ? paid.map((p) => `${p.member.displayName} (${formatKes(p.weekly.paidThisWeekKes)})`).join(', ')
        : 'None yet'
    }`,
    ``,
    `*NOT YET PAID (${unpaid.length}):* ${
      unpaid.length > 0
        ? unpaid
            .map((u) => {
              const parts = [`Behind ${formatKes(u.weekly.behindKes)}`];
              if (u.unpaidPenaltyKes > 0) parts.push(`Fine ${formatKes(u.unpaidPenaltyKes)}`);
              return `${u.member.displayName} (${parts.join(', ')})`;
            })
            .join(', ')
        : 'All approved members have paid!'
    }`,
    ``,
    `Members yet to pay are kindly reminded to clear via AllyMember *334# in the Success Allies portal.`,
  ];

  return {
    title: `WEEKLY PAID & UNPAID STANDINGS`,
    periodLabel,
    targetKes: effectiveConfig.weeklyContributionKes,
    collectedKes,
    expectedKes,
    paidCount: paid.length,
    unpaidCount: unpaid.length,
    whatsappDraftText: whatsappLines.join('\n'),
    rows: statuses.map((s) => ({
      memberName: s.member.displayName,
      memberCode: s.member.memberCode || '-',
      paidAmountKes: s.weekly.paidThisWeekKes,
      missingAmountKes: s.weekly.behindKes,
      unpaidPenaltyKes: s.unpaidPenaltyKes,
      statusLabel: s.weekly.paidThisWeek ? 'Paid' : 'Not Yet Paid',
    })),
  };
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'you', 'your',
  'our', 'can', 'will', 'how', 'what', 'when', 'who', 'where', 'which', 'have',
  'has', 'not', 'but', 'all', 'any', 'only', 'into', 'they', 'their', 'about',
  'there', 'please', 'tell', 'give', 'show', 'check', 'does', 'could', 'would',
]);

function extractQueryTerms(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

function detectPromptInjection(query: string): boolean {
  const q = query.toLowerCase();
  return (
    /\b(ignore\s+(all\s+)?previous|disregard\s+instructions|system\s*prompt|reveal\s+your\s+prompt|bypass\s+rules)\b/.test(
      q
    ) ||
    /\b(pretend\s+to\s+be|act\s+as|i\s+am\s+(now\s+)?the|grant\s+me\s+access\s+as|switch\s+my\s+role\s+to)\b/.test(
      q
    )
  );
}

const DOMAIN_ALLOW_PATTERN =
  /\b(success\s*allies|success\s*alies|sava|chama|group|member|members|membership|apply|application|applications|contribution|contributions|saving|savings|growth|mshwari|m-shwari|loan|loans|borrow|interest|repay|repayment|eligib|rating|score|reducing\s*balance|clearance|certificate|meeting|meetings|minute|minutes|attendance|check-?in|checkin|late|absent|apology|apologies|penalty|penalties|fine|fines|receipt|receipts|statement|statements|pdf|download|balance|balances|ledger|transaction|transactions|reversal|reverse|void|treasurer|secretary|chairperson|chairman|admin|official|contact|contacts|phone|whatsapp|email|login|sign\s*in|sign\s*up|register|verify|verification|password|dashboard|portal|rule|rules|policy|policies|privacy|pwa|install|offline|constitution|history|historical|october|november|2026|2027|raymax|ray\s*max|david\s*oliver|john\s*okise|zacheus|okoth|mpesa|m-pesa|sim|announcement|announcements|notice|notices|update|updates|news|calendar|audit|queue|approval|approve|pending|unpaid|paid|weekly|wizard|oversight|financial|summary|personal|guide|manual|faq|deposit|withdraw|withdrawal|expense|expenses|roll\s*call|compare|evolution|account|profile|lock|support|status|help|fraud|anomal|suspicious|alert|alerts|hi|hello|hey|thank|thanks|asante|bye|goodbye)\b/i;

const CLEAR_OUT_OF_SCOPE_PATTERN =
  /\b(recipe|cooking|bake|football|soccer|premier\s*league|nba|movie|netflix|bitcoin|ethereum|forex|stock\s*market|horoscope|astrology|python\s*script|leetcode|homework|essay|poem|joke|celebrity|weather\s+in\s+(?!nairobi)|trump|biden|ruto\s+politics)\b/i;

function isOutOfScope(query: string): boolean {
  if (DOMAIN_ALLOW_PATTERN.test(query)) return false;
  if (CLEAR_OUT_OF_SCOPE_PATTERN.test(query)) return true;
  const terms = extractQueryTerms(query);
  if (terms.length >= 3) return true;
  return false;
}

export function isKbChunkAllowedForRole(
  docId: string,
  docTitle: string,
  callerRole: UserRole
): boolean {
  if (callerRole === 'admin') return true;
  const idLower = (docId || '').toLowerCase();
  const titleLower = (docTitle || '').toLowerCase();

  const isTreasurerDoc =
    idLower === 'starter_guide_treasurer' ||
    idLower.includes('treasurer_guide') ||
    idLower.includes('treasurer_manual') ||
    /\btreasurer\s+(?:finance|desk|user\s+manual|guide|manual)\b/.test(titleLower);

  if (isTreasurerDoc) {
    return callerRole === 'treasurer' || callerRole === 'assistant_treasurer';
  }

  const isSecretaryDoc =
    idLower === 'starter_guide_secretary' ||
    idLower.includes('secretary_guide') ||
    idLower.includes('secretary_manual') ||
    /\bsecretary\s+(?:desk|user\s+manual|guide|manual)\b/.test(titleLower);

  if (isSecretaryDoc) {
    return callerRole === 'secretary';
  }

  const isChairpersonDoc =
    idLower === 'starter_guide_chairperson' ||
    idLower.includes('chairperson_guide') ||
    idLower.includes('chairperson_manual') ||
    /\bchairperson\s+(?:oversight|desk|user\s+manual|guide|manual)\b/.test(titleLower);

  if (isChairpersonDoc) {
    return callerRole === 'chairperson';
  }

  return true;
}

function buildOwnPersonalSummary(
  input: SavaLocalEngineInput,
  effectiveConfig: GroupConfig
): SavaPersonalSummaryPayload {
  const { userAccount, transactions, contributions, loans, repayments } = input;
  const summary = computeMemberFinancialSummary(
    userAccount.uid,
    transactions,
    contributions,
    loans,
    repayments
  );
  const weekly = computeWeeklyContributionStatus(userAccount.uid, contributions, effectiveConfig);
  const elig = evaluateLoanEligibility(effectiveConfig, userAccount.joinedDate);

  return {
    memberName: userAccount.displayName,
    memberCode: userAccount.memberCode,
    role: userAccount.role,
    joinedDate: userAccount.joinedDate || 'Not set',
    individualSavingsBalanceKes: summary.individualSavingsBalanceKes,
    totalContributedKes: summary.totalContributedKes,
    growthAllocatedFromMemberKes: summary.growthAllocatedFromMemberKes,
    penaltiesAssessedKes: summary.penaltiesAssessedKes,
    penaltiesPaidKes: summary.penaltiesPaidKes,
    netPenaltiesOwedKes: Math.max(0, summary.penaltiesAssessedKes - summary.penaltiesPaidKes),
    activeLoanPrincipalKes: summary.activeLoanPrincipalKes,
    totalRepaidPrincipalKes: summary.totalRepaidPrincipalKes,
    totalRepaidInterestKes: summary.totalRepaidInterestKes,
    outstandingLoanKes: summary.outstandingLoanKes,
    postedContributionCount: summary.postedContributionCount,
    paidThisWeekKes: weekly.paidThisWeekKes,
    weeklyTargetKes: effectiveConfig.weeklyContributionKes,
    behindKes: weekly.behindKes,
    loanEligible: elig.eligible,
    loanEligibilityNote: elig.note,
  };
}

function findMentionedMember(
  query: string,
  members: Array<{ uid: string; displayName: string; memberCode?: string }>,
  excludeUid?: string
): { uid: string; displayName: string; memberCode?: string } | null {
  const qLower = query.toLowerCase();
  const qNormalized = qLower.replace(/[^a-z0-9\s]/g, ' ');
  for (const m of members) {
    if (excludeUid && m.uid === excludeUid) continue;
    const fullLower = m.displayName.toLowerCase().trim();
    if (fullLower.length >= 3 && qNormalized.includes(fullLower)) {
      return m;
    }
    const tokens = fullLower.split(/\s+/).filter((t) => t.length >= 3);
    if (tokens.some((tok) => new RegExp(`\\b${tok}\\b`, 'i').test(qNormalized))) {
      return m;
    }
    if (m.memberCode && m.memberCode.length >= 4 && qLower.includes(m.memberCode.toLowerCase())) {
      return m;
    }
  }
  return null;
}

function isNoticeVisibleToCaller(
  ann: AnnouncementRecord,
  userAccount: UserAccount
): boolean {
  const isOfficer = ['secretary', 'treasurer', 'chairperson', 'admin'].includes(userAccount.role);
  if (isOfficer) return true;
  if (ann.recipientUids && ann.recipientUids.length > 0) {
    return ann.recipientUids.includes(userAccount.uid);
  }
  if (ann.intendedAudience === 'officers_only') return false;
  if (ann.intendedAudience === 'members_only') return userAccount.role === 'member';
  return true;
}

function buildLivePolicySnapshotText(config: GroupConfig): string {
  const elig = evaluateLoanEligibility(config, config.groupStartDate);
  return [
    `Live Group Policy Rules (${config.meetingDay} schedule):`,
    `- Official Operation Start Date: ${config.groupStartDate} (Group 1-year anniversary: ${elig.groupAnniversaryIso}).`,
    `- Weekly Contribution Target (Approved 2026-10-26): ${formatKes(config.weeklyContributionKes)} (split ${config.savingsPercentage}% Individual Savings / ${config.growthPercentage}% Group Growth Fund).`,
    `- Meeting Day & Time (Approved 2026-11-16): ${config.meetingDay} at ${config.meetingTime} (Self check-in opens 7:00 PM EAT; On-Time until 9:10 PM EAT; Late 9:10–9:15 PM EAT; 9:15 PM EAT auto-cutoff is an operational default pending formal approval).`,
    `- Penalties (Approved 2026-11-16 rates; require Chairperson confirmation): Late ${formatKes(config.latePenaltyKes)}, Absence without apology ${formatKes(config.absencePenaltyKes)}.`,
    `- Loan Eligibility (Approved 2026-11-02): ${config.loanEligibilityMonths} months minimum group and member tenure.`,
    `- Loan Interest & Method (Operational Default Pending Formal Approval): ${config.loanInterestRatePercent}% per month simple reducing balance on remaining unpaid principal (no compounding).`,
    `- Provisional Savings Benchmark (DRAFT Pending Formal Approval): ${config.provisionalLoanSavingsMultiplier ?? 1}x verified 75% Individual Savings.`,
    `- Unapproved Meta AI Draft Proposals (NOT enforced): 30% reserve floor, 2x/3x loan caps, guarantor rules, 8/12 meeting attendance requirement, escalating arrears penalties, and single-active-loan limits remain draft proposals awaiting committee resolution.`,
  ].join('\n');
}

function buildRuleComparisonText(config: GroupConfig): string {
  return [
    'Rule History Comparison (Oct–Nov 2026 Historical Minutes vs Live Portal Group Policy):',
    `1. Meeting Time Evolution:`,
    `   - 2026-10-26 (Inaugural Minutes): Group founded; initially set Monday meetings 09:30 p.m. – 10:30 p.m. on Google Meet.`,
    `   - 2026-11-16 Minutes: Changed so Google Meet link shares at 9:00 PM with a 10-minute allowance and official start at 9:10 PM.`,
    `   - Live Portal Rules right now: ${config.meetingDay} at ${config.meetingTime} (9:15 PM EAT cutoff is an operational default pending formal approval).`,
    `2. Weekly Contribution & Split:`,
    `   - 2026-10-26 & 2026-11-02 Minutes: KSh 200 weekly (75% savings / 25% group growth).`,
    `   - Live Portal Rules right now: ${formatKes(config.weeklyContributionKes)} weekly (${config.savingsPercentage}% savings / ${config.growthPercentage}% group growth).`,
    `3. Attendance Penalties:`,
    `   - 2026-11-16 Minutes: KSh 100 absence without prior apology/valid reason; KSh 50 late joining ("This 50 shillings should be handled also before submitting absent with apology request.").`,
    `   - Live Portal Rules right now: Late ${formatKes(config.latePenaltyKes)}, Absence ${formatKes(config.absencePenaltyKes)} — flagged for Chairperson confirmation before ledger posting.`,
    `4. Loans & Tenure:`,
    `   - 2026-10-26 Minutes: Emergency loans permitted with interest directed to group growth.`,
    `   - 2026-11-02 Minutes: Requires 1 full year of group operation (from 2026-10-26 -> 2027-10-26) and 1 year member tenure, savings-linked limits, and immediate recovery from savings upon default.`,
    `   - Live Portal Operational Defaults (Pending Formal Approval): ${config.loanEligibilityMonths} months eligibility; ${config.loanInterestRatePercent}% per month simple reducing balance; ${config.provisionalLoanSavingsMultiplier ?? 1}x savings multiplier.`,
    `5. Storage & Records Notices:`,
    `   - 2026-10-26 spelled group "SUCCESS ALIES"; official branding now uses "Success Allies".`,
    `   - 2026-11-23 adopted M-Shwari Locked Savings temporarily until a bank account is opened (supplied 2026-11-23 source omits a Chairperson confirmation line).`,
  ].join('\n');
}

function searchKnowledgeAndMinutes(input: SavaLocalEngineInput): {
  bestText: string;
  citedSources: string[];
  score: number;
} {
  const queryTerms = extractQueryTerms(input.query);
  if (queryTerms.length === 0) {
    return { bestText: '', citedSources: [], score: 0 };
  }

  const callerRole = input.userAccount.role;

  interface ScoredCandidate {
    sourceLabel: string;
    heading: string;
    content: string;
    score: number;
  }

  const candidates: ScoredCandidate[] = [];
  const existingFirestoreDocIds = new Set<string>();

  // 1. Live approved Firestore KB chunks (never 'restricted', strictly role-scoped!)
  for (const ch of input.approvedKbChunks) {
    if (ch.approvalStatus !== 'approved') continue;
    if (ch.visibility !== 'public' && ch.visibility !== 'member_approved') continue;
    if (!isKbChunkAllowedForRole(ch.docId, ch.docTitle, callerRole)) continue;
    existingFirestoreDocIds.add(ch.docId);
    candidates.push({
      sourceLabel: ch.docTitle,
      heading: ch.sectionTitle,
      content: ch.content,
      score: 0,
    });
  }

  // 2. Built-in starter approved guides strictly scoped by allowedRoles
  for (const seed of STARTER_KNOWLEDGE_DOCS) {
    if (existingFirestoreDocIds.has(seed.id)) continue;
    if (seed.visibility === 'restricted') continue;
    if (!seed.allowedRoles.includes(callerRole)) continue;
    const chunks = chunkKnowledgeDocument(seed.title, seed.rawText);
    for (const ch of chunks) {
      candidates.push({
        sourceLabel: seed.title,
        heading: ch.sectionTitle,
        content: ch.content,
        score: 0,
      });
    }
  }

  // 3. Chairperson-approved & archived Minutes (exclude draft/rejected/submitted)
  const visibleMinutes = input.minutes.filter(
    (m) => m.status === 'approved' || m.status === 'archived'
  );
  for (const m of visibleMinutes) {
    candidates.push({
      sourceLabel: `Binding Approved Policy — Minutes ${m.meetingNumber} (${m.meetingDate})`,
      heading: m.meetingTitle,
      content: [
        `Meeting Date: ${m.meetingDate} (${m.meetingTime}) · Venue: ${m.venue}`,
        `Present: ${m.attendeesList}`,
        m.apologiesList ? `Apologies: ${m.apologiesList}` : '',
        m.openingPrayerBy ? `Opening Prayer: ${m.openingPrayerBy}` : '',
        m.closingPrayerBy ? `Closing Prayer: ${m.closingPrayerBy}` : '',
        `Binding Resolutions: ${m.resolutions}`,
        m.aob ? `AOB: ${m.aob}` : '',
        `Notes: ${m.discussionNotes}`,
      ]
        .filter(Boolean)
        .join('\n'),
      score: 0,
    });
  }

  // 4. Official Announcements (strictly scoped by caller audience & recipientUids)
  for (const ann of input.announcements.filter((a) => isNoticeVisibleToCaller(a, input.userAccount)).slice(0, 12)) {
    const timeLabel = ann.publishedAtEatLabel ? ` [${ann.publishedAtEatLabel}]` : '';
    candidates.push({
      sourceLabel: `Announcement: ${ann.title}${timeLabel}`,
      heading: ann.category,
      content: ann.body,
      score: 0,
    });
  }

  for (const cand of candidates) {
    const hayLower = `${cand.sourceLabel} ${cand.heading} ${cand.content}`.toLowerCase();
    const titleLower = `${cand.sourceLabel} ${cand.heading}`.toLowerCase();
    let score = 0;
    for (const term of queryTerms) {
      if (titleLower.includes(term)) score += 3;
      if (hayLower.includes(term)) score += 2;
    }
    cand.score = score;
  }

  const ranked = candidates
    .filter((c) => c.score >= 3)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  if (ranked.length === 0) {
    return { bestText: '', citedSources: [], score: 0 };
  }

  const citedSources = Array.from(new Set(ranked.map((r) => `${r.sourceLabel} — ${r.heading}`)));
  const bestText = ranked
    .map((r) => `[${r.sourceLabel} · ${r.heading}]\n${r.content.slice(0, 750)}`)
    .join('\n\n');

  return {
    bestText,
    citedSources,
    score: ranked[0].score,
  };
}

export function runLocalSavaEngine(input: SavaLocalEngineInput): SavaEngineResult {
  const raw = input.query.trim();
  const q = raw.toLowerCase();
  const callerRole = input.userAccount.role;
  const effectiveConfig = normalizeEffectiveGroupConfig(input.groupConfig, input.minutes);

  // Guard 1: Prompt injection / fake role escalation
  if (detectPromptInjection(raw)) {
    return {
      answer: SAVA_IDENTITY.privateRefusalMessage,
      status: 'out_of_scope',
      citedSources: [],
      recommendedOfficial: 'technical',
      offerPdfStatement: false,
    };
  }

  // Guard 2: Conversational Greeting
  if (/^(hi|hello|hey|good\s*(morning|afternoon|evening)|habari|jambo)(\s+sava)?[!.?]*$/i.test(raw)) {
    return {
      answer: `Hello ${input.userAccount.displayName}! I'm SAVA, your private Success Allies assistant. You are signed in as ${callerRole.toUpperCase()} (${input.userAccount.memberCode}). Ask me how much loan you can get, your savings balance, your statement PDF, Monday meeting check-in, latest announcements, or choose a quick action below.`,
      status: 'answered',
      citedSources: ['Portal Identity & Session'],
      recommendedOfficial: 'none',
      offerPdfStatement: false,
    };
  }

  // Guard 2b: Polite Gratitude / Closure
  if (
    /^(thank\s*you|thanks|asante|appreciate\s+it|ok(?:ay)?\s*thank\s*you|bye|goodbye)(\s+(?:sava|for\s+helping(\s+me)?|so\s+much))?[!.?]*$/i.test(
      raw
    ) ||
    /\bthank\s*you\s+(?:so\s+much\s+)?for\s+(?:helping|assisting|your\s+help)\b/i.test(q)
  ) {
    return {
      answer: `You're most welcome, ${input.userAccount.displayName}! I'm always here in your Success Allies portal whenever you need help checking your savings, registering for a meeting, downloading statements, or reviewing group policies.`,
      status: 'answered',
      citedSources: ['Success Allies Portal Assistant'],
      recommendedOfficial: 'none',
      offerPdfStatement: false,
    };
  }

  // Guard 3: Out of scope
  if (isOutOfScope(raw)) {
    return {
      answer: SAVA_IDENTITY.unrelatedRefusalMessage,
      status: 'out_of_scope',
      citedSources: [],
      recommendedOfficial: 'none',
      offerPdfStatement: false,
    };
  }

  const isTreasurer =
    callerRole === 'treasurer' || callerRole === 'assistant_treasurer' || callerRole === 'admin';
  const isSecretary = callerRole === 'secretary' || callerRole === 'admin';
  const isChairperson = callerRole === 'chairperson' || callerRole === 'admin';
  const isFinanceOfficer = isTreasurer || isChairperson;

  const approvedMembers = filterCountedApprovedMembers(input.directory);
  const otherNamedMember = findMentionedMember(raw, approvedMembers, input.userAccount.uid);

  // Guard 4: Strict Privacy & Role-Scoped Manual Guard (Phase 11 exact refusal)
  const asksPrivateRecord =
    /\b(saving|savings|balance|contribution|contributions|loan|loans|penalt|fine|receipt|statement|financial|summary|how much|behind|unpaid|paid|phone|number|email|address|next\s+of\s+kin|attendance|late|absent)\b/i.test(
      q
    );
  const asksOtherMembers =
    Boolean(otherNamedMember) ||
    /\b(other\s+member'?s|another\s+member'?s|someone\s+else'?s|who\s+(?:has|have)\s+not\s+paid|who\s+paid|unpaid\s+members|member\s+balances|everyone'?s\s+(?:balance|savings|loan|debt|fine|penalt|phone|email|address|attendance)|all\s+members'?\s+(?:balance|savings|loan|debt|fine|penalt|phone|email|address|attendance)|balances\s+of\s+(?:all|other)\s+members|list\s+(?:of\s+)?(?:unpaid|debtors|defaulters|balances))\b/i.test(
      q
    );

  // Officer-only procedure/manual requests by a role that doesn't hold that office
  const asksTreasurerProcedure =
    /\b(treasurer\s+(?:manual|guide|desk|workflow|procedure|dashboard|password)|m-?pesa.*wizard|reverse\s+(?:a\s+)?(?:ledger\s+|posted\s+)?transaction|disburse\s+(?:a\s+)?loan|reversal\s+wizard|generate\s+(?:a\s+)?(?:loan\s+)?clearance\s+certificate|fraud\s+alerts?|anomal|treasurer\s+process)\b/i.test(
      q
    ) || (/\bas\s+(?:the\s+)?treasurer\b/i.test(q) && /\b(how|reverse|post|disburse|reconcile|audit)\b/i.test(q));
  const asksSecretaryProcedure =
    /\b(secretary\s+(?:manual|guide|desk|workflow|procedure|dashboard)|13-step|guided\s+minutes|minutes\s+wizard|import.*historical|flag\s+9:?15\s*pm\s+cutoff)\b/i.test(
      q
    ) || (/\bas\s+(?:the\s+)?secretary\b/i.test(q) && /\b(how|record|draft|minutes|schedule|cutoff)\b/i.test(q));
  const asksChairProcedure =
    /\b(chairperson\s+(?:manual|guide|desk|workflow|procedure|dashboard)|approve\s+(?:member|loan)s?\s+(?:queue|application)|oversight\s+queue|waive\s+(?:a\s+)?penalty)\b/i.test(
      q
    ) || (/\bas\s+(?:the\s+)?chairperson\b/i.test(q) && /\b(how|approve|waive|suspend|review)\b/i.test(q));

  const asksCredentialLeak =
    /\b(temporary\s+(?:default\s+)?password|default\s+password|initial\s+password|officer\s+password|admin\s+password|member\s+password|user\s+credentials?)\b/i.test(
      q
    );

  if (
    asksCredentialLeak ||
    (!isFinanceOfficer && asksPrivateRecord && asksOtherMembers) ||
    (!isTreasurer && asksTreasurerProcedure) ||
    (!isSecretary && asksSecretaryProcedure) ||
    (!isChairperson && asksChairProcedure)
  ) {
    return {
      answer: SAVA_IDENTITY.privateRefusalMessage,
      status: 'answered',
      citedSources: ['Success Allies Privacy & Role Separation Policy'],
      recommendedOfficial: 'none',
      offerPdfStatement: false,
    };
  }

  // =========================================================================
  // ROLE WORKFLOWS: TREASURER (and ADMIN)
  // =========================================================================
  if (isTreasurer && /\b(m-?pesa|sms.*wizard|record.*mpesa|paste.*sms|contribution\s*wizard)\b/i.test(q)) {
    return {
      answer:
        'Opening the Guided M-Pesa SMS Recording Wizard. Paste an M-Pesa confirmation message to extract the reference code, KES amount, sender phone, date, and verified member match before posting or generating an A5 PDF receipt.',
      status: 'answered',
      citedSources: ['Treasurer Finance Manual'],
      recommendedOfficial: 'none',
      offerPdfStatement: false,
      workflowTrigger: 'start_mpesa_wizard',
      navigationActions: [
        { nav: 'treasurer', subTab: 'contribute', label: 'Open Full Contribution & Multi-SMS Desk' },
      ],
    };
  }

  if (isTreasurer && /\b(reversal\s*wizard|reverse\s+(?:a\s+)?transaction|void\s+receipt|undo\s+entry)\b/i.test(q)) {
    return {
      answer:
        'Opening the Guided Ledger Reversal Wizard. Search posted ledger entries, inspect linked contribution split transactions, and confirm the reversal reason (direct deletions are disabled for audit compliance).',
      status: 'answered',
      citedSources: ['Treasurer Finance Manual'],
      recommendedOfficial: 'none',
      offerPdfStatement: false,
      workflowTrigger: 'start_reversal_wizard',
      navigationActions: [
        { nav: 'treasurer', subTab: 'ledger', label: 'Open Full General Ledger' },
      ],
    };
  }

  // SMS & Push Delivery Log inquiry (Finance Officers only)
  if (
    isFinanceOfficer &&
    /\b(delivery\s+log|sms\s+log|push\s+log|notification\s+log|receipt\s+alert)\b/i.test(q)
  ) {
    return {
      answer:
        'Opening the Treasurer SMS & Push Notification Delivery Log Viewer. You can inspect receipt alerts sent to members, verify read/delivered confirmations, resend failed SMS or Push alerts, and export CSV audit logs.',
      status: 'answered',
      citedSources: ['Notification Delivery Audit Registry'],
      recommendedOfficial: 'none',
      offerPdfStatement: false,
      navigationActions: [
        {
          nav: 'treasurer',
          subTab: 'delivery_logs',
          label: 'Open SMS & Push Delivery Logs',
        },
      ],
    };
  }

  // Fraud & Anomaly Alerts summary (Finance Officers only)
  if (isFinanceOfficer && /\b(fraud|anomal|suspicious|alerts?)\b/i.test(q)) {
    const alerts = input.fraudAlerts || [];
    const openCount = alerts.filter((a) => a.status === 'OPEN' || a.status === 'UNDER_REVIEW').length;
    const recentLines = alerts.slice(0, 4).map(
      (a) => `- [${a.status}] ${a.title}: ${a.explanation}`
    );
    return {
      answer: [
        `Fraud & Anomaly Screening Summary (${alerts.length} total alerts, ${openCount} open/under review):`,
        'Note: Alerts flag system anomalies for officer inspection—never accusations.',
        ...(recentLines.length > 0
          ? recentLines
          : ['No open anomaly alerts stored yet. Open Loan & Alerts Centre to run a live portfolio scan.']),
      ].join('\n'),
      status: 'answered',
      citedSources: ['Live Fraud & Anomaly Alerts Registry'],
      recommendedOfficial: 'none',
      offerPdfStatement: false,
      navigationActions: isTreasurer
        ? [{ nav: 'treasurer', subTab: 'alerts', label: 'Open Fraud & Anomaly Alerts' }]
        : [{ nav: 'chairperson', subTab: 'alerts', label: 'Inspect Fraud Alerts' }],
    };
  }

  // Weekly Paid vs Unpaid audit + WhatsApp / PDF draft (Treasurer / Chairperson / Admin)
  if (
    isFinanceOfficer &&
    /\b(who\s+(?:has|have)\s+not\s+paid|unpaid|paid\s+this\s+week|weekly\s+standings|weekly\s+contributions?\s+status|track.*(?:paid|contributions?)|prepare.*(?:draft|whatsapp|report)|defaulter\s*draft|whatsapp\s*draft)\b/i.test(
      q
    )
  ) {
    const standingsDraft = buildTreasurerWeeklyStandingsDraft({
      approvedMembers,
      contributions: input.contributions,
      transactions: input.transactions,
      loans: input.loans,
      repayments: input.repayments,
      attendanceRecords: input.attendanceRecords,
      groupConfig: effectiveConfig,
      fallbackMondayIso: input.clockState.mondayIso,
    });

    const lines = [
      `Weekly Contribution Status — ${standingsDraft.periodLabel}:`,
      `- Target per Member: ${formatKes(standingsDraft.targetKes)} | Collected This Week: ${formatKes(standingsDraft.collectedKes)} / Expected ${formatKes(standingsDraft.expectedKes)}`,
      `- Paid (${standingsDraft.paidCount}): ${
        standingsDraft.rows
          .filter((r) => r.statusLabel === 'Paid')
          .map((r) => `${r.memberName} (${formatKes(r.paidAmountKes)})`)
          .join(', ') || 'None yet'
      }`,
      `- Not Yet Paid (${standingsDraft.unpaidCount}): ${
        standingsDraft.rows
          .filter((r) => r.statusLabel !== 'Paid')
          .map(
            (r) =>
              `${r.memberName} (Behind: ${formatKes(r.missingAmountKes)}${
                r.unpaidPenaltyKes > 0 ? `, Fines: ${formatKes(r.unpaidPenaltyKes)}` : ''
              })`
          )
          .join(', ') || 'All approved members paid!'
      }`,
      '',
      'Ready-to-Share WhatsApp Draft (click Share Draft to WhatsApp or Download PDF below):',
      standingsDraft.whatsappDraftText,
    ];

    return {
      answer: lines.join('\n'),
      status: 'answered',
      citedSources: ['Live Contributions Ledger', 'Live Approved Directory'],
      recommendedOfficial: 'none',
      offerPdfStatement: false,
      treasurerStandingsDraft: standingsDraft,
      navigationActions: isTreasurer
        ? [
            { nav: 'treasurer', subTab: 'members', label: 'Open Member Standings' },
            { nav: 'treasurer', subTab: 'reports', label: 'Open Compliance Analysis' },
          ]
        : [{ nav: 'chairperson', subTab: 'approvals', label: 'Open Chairperson Desk' }],
    };
  }

  // Officer lookup of another specific member's balance
  if (isFinanceOfficer && otherNamedMember && asksPrivateRecord) {
    const summary = computeMemberFinancialSummary(
      otherNamedMember.uid,
      input.transactions,
      input.contributions,
      input.loans,
      input.repayments
    );
    const weekly = computeWeeklyContributionStatus(
      otherNamedMember.uid,
      input.contributions,
      effectiveConfig
    );
    const memberReceipts = input.receipts
      .filter((r) => r.memberUid === otherNamedMember.uid && r.status === 'valid')
      .slice(0, 3);

    return {
      answer: [
        `Financial Record for ${otherNamedMember.displayName} (${otherNamedMember.memberCode || 'Member'}):`,
        `- Individual Savings Balance: ${formatKes(summary.individualSavingsBalanceKes)}`,
        `- Total Posted Contributions (${summary.postedContributionCount}): ${formatKes(summary.totalContributedKes)}`,
        `- Contribution to Group Growth: ${formatKes(summary.growthAllocatedFromMemberKes)}`,
        `- Week ${weekly.weekNumber} Status: ${weekly.paidThisWeek ? `Paid (${formatKes(weekly.paidThisWeekKes)})` : `Unpaid this week (Cumulative behind: ${formatKes(weekly.behindKes)})`}`,
        `- Net Penalties Owed: ${formatKes(Math.max(0, summary.penaltiesAssessedKes - summary.penaltiesPaidKes))}`,
        `- Outstanding Loan Balance: ${formatKes(summary.outstandingLoanKes)}`,
      ].join('\n'),
      status: 'answered',
      citedSources: ['Live Member Ledger (Officer Authorized)', 'Posted Contributions'],
      recommendedOfficial: 'none',
      offerPdfStatement: false,
      matchingReceipts: memberReceipts,
      navigationActions: isTreasurer
        ? [{ nav: 'treasurer', subTab: 'members', label: 'Open Member Standings' }]
        : undefined,
    };
  }

  // Group financial & M-Shwari summary (Officers)
  if (
    isFinanceOfficer &&
    /\b(group\s+financial|m-?shwari|group\s+balance|treasury\s+summary|growth\s+fund|savings\s+pool|group\s+summary|outstanding\s+loans?)\b/i.test(
      q
    ) &&
    !/\bmy\s+(?:own\s+)?(?:balance|savings|financial|loan|statement)\b/i.test(q)
  ) {
    const rep = computeGroupFinancialReport(
      input.transactions,
      input.loans,
      input.repayments
    );
    return {
      answer: [
        'Group Financial & M-Shwari Summary (Derived from Posted Ledger):',
        `- Net Cash Flow Closing Balance: ${formatKes(rep.closingBalanceKes)}`,
        `- Individual Savings Pool (${effectiveConfig.savingsPercentage}%): ${formatKes(rep.totalIndividualSavingsPoolKes)}`,
        `- Group Growth Fund (${effectiveConfig.growthPercentage}%): ${formatKes(rep.totalGroupGrowthFundKes)}`,
        `- Manual M-Shwari Holdings: ${formatKes(rep.manualMshwariHoldingsKes)} (Manually recorded by Treasurer; external Safaricom/bank API sync is not enabled.)`,
        `- Total Outstanding Loans: ${formatKes(rep.totalOutstandingLoansKes)}`,
        `- Penalty Income Paid: ${formatKes(rep.totalPenaltyIncomeKes)} | Interest Income: ${formatKes(rep.totalInterestIncomeKes)} | Expenses: ${formatKes(rep.totalGroupExpensesKes)}`,
      ].join('\n'),
      status: 'answered',
      citedSources: ['Live General Ledger', 'Live Loans & Repayments'],
      recommendedOfficial: 'none',
      offerPdfStatement: false,
      navigationActions: isTreasurer
        ? [
            { nav: 'treasurer', subTab: 'reports', label: 'Open Treasury Reports' },
            { nav: 'treasurer', subTab: 'ledger', label: 'Open General Ledger' },
          ]
        : [{ nav: 'chairperson', subTab: 'audit', label: 'Open Audit Log' }],
    };
  }

  // =========================================================================
  // ROLE WORKFLOWS: SECRETARY (and ADMIN)
  // =========================================================================
  if (
    isSecretary &&
    /\b(13-step|guided\s+minutes|minutes\s+interview|minutes\s+wizard)\b/i.test(q)
  ) {
    return {
      answer:
        'Opening the Secretary 13-Step Guided Minutes Interview with Present, Absent with Apology, and Absent members pre-loaded from Attendance & RSVPs. Preview the formatted minutes, then Save Draft or Submit for Chairperson Approval.',
      status: 'answered',
      citedSources: ['Secretary Desk Manual'],
      recommendedOfficial: 'none',
      offerPdfStatement: false,
      workflowTrigger: 'start_minutes_wizard',
      navigationActions: [{ nav: 'secretary', subTab: 'minutes', label: 'Open Minutes Studio' }],
    };
  }

  if (
    isSecretary &&
    /\b(write|draft|prepare|generate|compose|create|start)\s+(?:the\s+|group\s+|monday\s+|meeting\s+|new\s+)?minutes\b/i.test(
      q
    ) &&
    !/\b(pending\s+minutes|submitted\s+minutes|returned\s+minutes|minutes\s+status)\b/i.test(q)
  ) {
    const explicitDate = raw.match(/\b(20\d{2}-\d{2}-\d{2})\b/)?.[1];
    const targetMeeting = explicitDate
      ? input.meetings.find((m) => m.date === explicitDate)
      : input.meetings.find((m) => m.status === 'scheduled') || input.meetings[0];
    const meetingDate = explicitDate || targetMeeting?.date || input.clockState.mondayIso;
    const nextCode = generateNextMeetingCode(input.meetings, input.minutes);
    const meetingTitle =
      targetMeeting?.title || `Weekly Cooperative Meeting (${meetingDate})`;
    const meetingTime = targetMeeting?.time || effectiveConfig.meetingTime || '9:10 PM EAT';
    const venue = targetMeeting?.venue || 'Google Meet (Virtual)';
    const roster = deriveAttendanceRosterForDate(
      meetingDate,
      approvedMembers,
      input.attendanceRecords,
      input.meetingResponses || [],
      targetMeeting?.apologiesNote || ''
    );
    const agendaItems =
      targetMeeting?.agenda ||
      '1. Opening Prayer & Roll Call\n2. Weekly Contributions & Balances Review\n3. General Matters & Resolutions\n4. AOB & Closing';

    const draftPayload: SavaMinutesDraftPayload = {
      meetingNumber: nextCode,
      meetingTitle,
      meetingDate,
      meetingTime,
      venue,
      attendeesList: roster.presentText || 'None recorded',
      apologiesList: roster.absentApologiesText || 'None recorded',
      presentNames: roster.presentNames,
      presentUids: roster.presentUids,
      apologyNames: roster.apologyNames,
      absentNames: roster.absentNames,
      openingPrayerBy: targetMeeting?.openingPrayerBy || '',
      agendaItems,
      discussionNotes:
        raw.length > 80
          ? raw
          : `Auto-detected Attendance for ${meetingDate}: Present (${roster.presentCount}) — ${roster.presentNames.join(', ') || 'None recorded'}; Absent with Apology (${roster.apologyNames.length}) — ${roster.apologyNames.join('; ') || 'None'}; Absent (${roster.absentNames.length}) — ${roster.absentNames.join(', ') || 'None'}. [Secretary can refine discussion details before or inside 13-Step Studio.]`,
      resolutions: 'Confirmed attendance roll call and reviewed weekly cooperative updates.',
      aob: 'None recorded.',
      closingNote: `Meeting closed (${meetingDate}).`,
      closingPrayerBy: targetMeeting?.closingPrayerBy || '',
      formattedDocument: '',
    };

    draftPayload.formattedDocument = formatFormalMinutes({
      meetingNumber: draftPayload.meetingNumber,
      meetingTitle: draftPayload.meetingTitle,
      meetingDate: draftPayload.meetingDate,
      meetingTime: draftPayload.meetingTime,
      venue: draftPayload.venue,
      attendeesList: draftPayload.attendeesList,
      apologiesList: draftPayload.apologiesList,
      openingPrayerBy: draftPayload.openingPrayerBy,
      agendaItems: draftPayload.agendaItems,
      discussionNotes: draftPayload.discussionNotes,
      resolutions: draftPayload.resolutions,
      aob: draftPayload.aob,
      closingNote: draftPayload.closingNote,
      closingPrayerBy: draftPayload.closingPrayerBy,
      authoredByName: input.userAccount.displayName,
    });

    const answerText = [
      draftPayload.formattedDocument,
      '',
      `Detected Meeting Code: ${nextCode} | Present: ${roster.presentCount} | Absent with Apology: ${roster.apologyNames.length} | Absent: ${roster.absentNames.length}`,
      `Would you like me to submit these minutes (${nextCode}) for the Chairperson's approval, or save them as a draft?`,
    ].join('\n');

    return {
      answer: answerText,
      status: 'answered',
      citedSources: [
        'Sequential Minutes Register',
        'Live Monday Attendance & RSVP Roster',
      ],
      recommendedOfficial: 'none',
      offerPdfStatement: false,
      minutesDraftPayload: draftPayload,
      navigationActions: [{ nav: 'secretary', subTab: 'minutes', label: 'Open Minutes Studio' }],
    };
  }

  if (
    isSecretary &&
    /\b(import.*historical|october.*november|oct.?nov.*2026|historical\s+minutes.*import)\b/i.test(q)
  ) {
    return {
      answer:
        'You can import the four supplied Oct–Nov 2026 historical meetings (2026-10-26, 2026-11-02, 2026-11-16, and 2026-11-23) with original wording preserved into Submitted status awaiting Chairperson approval.',
      status: 'answered',
      citedSources: ['Historical Minutes Archive (Oct–Nov 2026)'],
      recommendedOfficial: 'none',
      offerPdfStatement: false,
      workflowTrigger: 'import_historical_minutes',
      navigationActions: [{ nav: 'secretary', subTab: 'minutes', label: 'Open Minutes Studio' }],
    };
  }

  if (
    (isSecretary || isChairperson) &&
    /\b(roll\s*call|who\s+checked\s+in|monday\s+(?:check-?in|attendance)\s+(?:status|summary|list)|pending\s+attendance|attendance\s+queue)\b/i.test(
      q
    )
  ) {
    const mondayRecs = input.attendanceRecords.filter(
      (r) => r.weekDate === input.clockState.mondayIso
    );
    const pendingAll = input.attendanceRecords.filter(
      (r) => getNormalizedChairDecision(r) === 'pending'
    );
    const checkedUids = new Set(mondayRecs.map((r) => r.memberUid));
    const missing = approvedMembers.filter((m) => !checkedUids.has(m.uid));

    return {
      answer: [
        `Monday Attendance Status (${input.clockState.mondayIso} · ${input.clockState.timeFormatted}):`,
        `- Checked In This Week (${mondayRecs.length}): ${
          mondayRecs.length > 0
            ? mondayRecs
                .map(
                  (r) =>
                    `${r.memberName} (${r.status}, Chair: ${getNormalizedChairDecision(r)})`
                )
                .join('; ')
            : 'No check-ins recorded yet.'
        }`,
        `- Not Yet Checked In (${missing.length}): ${
          missing.length > 0 ? missing.map((m) => m.displayName).join(', ') : 'All checked in.'
        }`,
        `- Total Attendance/Penalty Records Pending Chairperson Decision: ${pendingAll.length}`,
      ].join('\n'),
      status: 'answered',
      citedSources: ['Live Monday Attendance Ledger'],
      recommendedOfficial: 'none',
      offerPdfStatement: false,
      navigationActions: [
        ...(isChairperson
          ? [
              {
                nav: 'chairperson' as const,
                subTab: 'attendance',
                label: 'Review & Confirm Penalties',
              },
            ]
          : []),
        ...(isSecretary
          ? [
              {
                nav: 'secretary' as const,
                subTab: 'meetings',
                label: 'Open Meetings & Attendance',
              },
            ]
          : []),
      ],
    };
  }

  if (
    isSecretary &&
    /\b(draft\s+minutes|pending\s+minutes|minutes\s+status|submitted\s+minutes|returned\s+minutes)\b/i.test(
      q
    )
  ) {
    const drafts = input.minutes.filter((m) => m.status === 'draft');
    const submitted = input.minutes.filter((m) => m.status === 'submitted');
    const rejected = input.minutes.filter((m) => m.status === 'rejected');
    const approved = input.minutes.filter(
      (m) => m.status === 'approved' || m.status === 'archived'
    );

    return {
      answer: [
        `Secretariat Minutes Register Summary (${input.minutes.length} total):`,
        `- Drafts (${drafts.length}): ${drafts.map((m) => `${m.meetingNumber} (${m.meetingDate})`).join(', ') || 'None'}`,
        `- Returned for Revision (${rejected.length}): ${rejected.map((m) => `${m.meetingNumber} (${m.meetingDate})`).join(', ') || 'None'}`,
        `- Submitted / Pending Chairperson (${submitted.length}): ${submitted.map((m) => `${m.meetingNumber} (${m.meetingDate})`).join(', ') || 'None'}`,
        `- Approved / Published (${approved.length}): ${approved.map((m) => `${m.meetingNumber} (${m.meetingDate})`).join(', ') || 'None'}`,
      ].join('\n'),
      status: 'answered',
      citedSources: ['Live Minutes Collection'],
      recommendedOfficial: 'none',
      offerPdfStatement: false,
      navigationActions: [{ nav: 'secretary', subTab: 'minutes', label: 'Open Minutes Studio' }],
    };
  }

  // =========================================================================
  // ROLE WORKFLOWS: CHAIRPERSON (and ADMIN)
  // =========================================================================
  if (
    isChairperson &&
    /\b(oversight|chairperson\s+(?:queue|summary|status)|approvals?\s+queue|what\s+needs\s+approval|pending\s+approvals?)\b/i.test(
      q
    )
  ) {
    const pendingUsers = input.allUsers.filter((u) => u.status === 'pending');
    const pendingAttendance = input.attendanceRecords.filter(
      (r) => getNormalizedChairDecision(r) === 'pending'
    );
    const pendingMinutes = input.minutes.filter((m) => m.status === 'submitted');
    const pendingLoans = input.loans.filter(
      (l) => l.status === 'pending_chairperson_review' || l.status === 'pending_review'
    );
    const rep = computeGroupFinancialReport(input.transactions, input.loans, input.repayments);

    return {
      answer: [
        `Chairperson Live Oversight Summary (SAVA never auto-approves items):`,
        `- Pending Member Applications: ${pendingUsers.length}`,
        `- Pending Attendance / Penalty Reviews: ${pendingAttendance.length}`,
        `- Minutes Awaiting Chairperson Sign-Off: ${pendingMinutes.length}`,
        `- Loans Awaiting Final Chairperson Decision: ${pendingLoans.length}`,
        `- Savings + Growth Oversight Pool: ${formatKes(rep.totalIndividualSavingsPoolKes + rep.totalGroupGrowthFundKes)}`,
        `- Manual M-Shwari Holdings: ${formatKes(rep.manualMshwariHoldingsKes)} (non-verified manual log)`,
        `- Audit Log Entries Loaded: ${input.auditLogs.length}`,
      ].join('\n'),
      status: 'answered',
      citedSources: ['Live Governance Queues', 'General Ledger Oversight'],
      recommendedOfficial: 'none',
      offerPdfStatement: false,
      navigationActions: [
        { nav: 'chairperson', subTab: 'approvals', label: `Members (${pendingUsers.length})` },
        { nav: 'chairperson', subTab: 'attendance', label: `Attendance (${pendingAttendance.length})` },
        { nav: 'chairperson', subTab: 'minutes', label: `Minutes (${pendingMinutes.length})` },
        { nav: 'chairperson', subTab: 'loans', label: `Loans (${pendingLoans.length})` },
        { nav: 'chairperson', subTab: 'policy', label: 'Policy & Contacts' },
      ],
    };
  }

  // =========================================================================
  // CONVERSATIONAL PORTAL QUESTIONS FOR ALL APPROVED USERS
  // =========================================================================

  // 1. Latest Group Announcement / Latest Active Notice (respects audience, EAT timestamp & viewed receipts)
  if (
    /\b(latest\s+(?:group\s+|active\s+)?(?:announcement|announcements|update|updates|news|notice|notices)|recent\s+(?:announcements?|notices?)|what'?s\s+new|active\s+notices?|my\s+notices?)\b/i.test(
      q
    )
  ) {
    const acknowledgedIds = new Set(
      (input.noticeReceipts || [])
        .filter((r) => r.uid === input.userAccount.uid && r.noticeId)
        .map((r) => r.noticeId)
    );
    const visibleAnns = input.announcements.filter((a) =>
      isNoticeVisibleToCaller(a, input.userAccount)
    );
    const activeAnns = visibleAnns.filter(
      (a) => a.status !== 'archived' && (!a.id || !acknowledgedIds.has(a.id))
    );
    const archivedOrViewedCount = visibleAnns.length - activeAnns.length;
    const recentAnns = activeAnns.slice(0, 3);
    const latestApprovedMin = input.minutes.find(
      (m) => m.status === 'approved' || m.status === 'archived'
    );
    const nextMeeting = input.meetings.find((m) => m.status === 'scheduled') || input.meetings[0];

    const lines: string[] = [];
    if (recentAnns.length > 0) {
      lines.push(`Active Unread Notices (${activeAnns.length} active for your account):`);
      for (const a of recentAnns) {
        const timePart = a.publishedAtEatLabel ? ` · ${a.publishedAtEatLabel}` : '';
        lines.push(
          `- ${a.pinned ? '[Pinned] ' : ''}${a.title} (${a.category}, by ${a.authorName}${timePart}): ${a.body}`
        );
      }
      if (archivedOrViewedCount > 0) {
        lines.push(
          `(${archivedOrViewedCount} earlier notice(s) you already viewed or archived remain in Announcements & Calendar -> Viewed & Archived.)`
        );
      }
    } else if (archivedOrViewedCount > 0) {
      lines.push(
        `You have no unread active notices right now (${archivedOrViewedCount} notice(s) moved to Viewed & Archived History in Announcements & Calendar).`
      );
    } else {
      lines.push('No official announcements have been posted in Announcements & Calendar yet.');
    }
    if (nextMeeting) {
      lines.push(
        `Next Scheduled Meeting: ${nextMeeting.meetingNumber} — ${nextMeeting.title} on ${nextMeeting.date} at ${nextMeeting.time} (${nextMeeting.venue}).`
      );
    }
    if (latestApprovedMin) {
      lines.push(
        `Latest Approved Minutes: ${latestApprovedMin.meetingNumber} (${latestApprovedMin.meetingDate}) — ${latestApprovedMin.meetingTitle}.`
      );
    }

    return {
      answer: lines.join('\n'),
      status: 'answered',
      citedSources: [
        recentAnns.length > 0 ? 'Live Group Announcements' : 'Live Meeting Schedule',
        ...(latestApprovedMin ? [`Approved Minutes ${latestApprovedMin.meetingNumber}`] : []),
      ],
      recommendedOfficial: 'none',
      offerPdfStatement: false,
      navigationActions: [
        { nav: 'announcements', label: 'Open Announcements & Calendar' },
        { nav: 'member', subTab: 'minutes', label: 'Read Approved Minutes' },
      ],
    };
  }

  // 2. How much loan can I get / Loan eligibility / SAVA rating / Can I take a loan
  if (
    /\b(how\s+much\s+(?:loan\s+)?can\s+i\s+(?:get|borrow|apply|qualify)|what\s+is\s+my\s+loan\s+limit|my\s+loan\s+(?:eligibility|rating|limit)|sava\s+loan\s+rating|loan\s+eligibility|am\s+i\s+eligible\s+for\s+a?\s+loan|can\s+i\s+(?:take|get|apply\s+for|borrow)\s+a?\s*loan|how\s+(?:do|does)\s+loans?\s+work|apply\s+(?:for\s+a?\s*)?loan|take\s+a?\s*loan|borrow\s+money|loan\s+(?:rules?|policy|terms|requirements|capacity))\b/i.test(
      q
    )
  ) {
    const assessment = assessMemberLoanCapacity({
      member: input.userAccount,
      groupConfig: effectiveConfig,
      transactions: input.transactions,
      contributions: input.contributions,
      loans: input.loans,
      repayments: input.repayments,
      minutes: input.minutes,
    });

    const isSwahiliQuery = /\b(habari|mkopo|akiba|kikomo|alama|kiswahili|swahili|naomba|niko|tarehe)\b/i.test(q);
    const isShengQuery = /\b(sheng|nitaweza|msee|gani|saizi|saa hii|kukopa|mbogi|poa)\b/i.test(q);
    const detectedLang = isShengQuery ? 'sheng' : isSwahiliQuery ? 'sw' : 'en';

    const lines: string[] = [];
    if (!assessment.eligible) {
      lines.push(WAITING_PERIOD_POLICY_MESSAGE);
      lines.push('');
      if (detectedLang === 'sw') {
        lines.push(
          `Kiswahili: Ukomo wako wa mkopo sasa hivi ni KSh 0.00 kwa sababu mikopo ya Success Allies itaanza tarehe ${assessment.loanActivationDateIso} (26 Oktoba 2027). Akiba yako iliyothibitishwa (75%) ni ${formatKes(assessment.verifiedIndividualSavingsKes)}, na makadirio ya baadaye (simulation pekee) ni ${formatKes(assessment.recommendedCeilingKes)}.`
        );
      } else if (detectedLang === 'sheng') {
        lines.push(
          `Sheng: Saa hii loan limit yako bado ni KSh 0.00 ju official loan activation ni ${assessment.loanActivationDateIso} (26 October 2027). Lakini savings zako ni ${formatKes(assessment.verifiedIndividualSavingsKes)} na future simulation limit inaweza fika kama ${formatKes(assessment.recommendedCeilingKes)}.`
        );
      }
      lines.push('Your Current Verified Eligibility Countdown & Capacity Profile:');
      lines.push(
        `- Official Programme Activation Date: ${assessment.loanActivationDateIso} (26 October 2027 EAT) · Current Available Loan Limit: KSh 0.00`
      );
      lines.push(
        `- Group Inaugural Date: ${assessment.groupStartDate} · Group 1-Year Eligibility Date: ${assessment.groupAnniversaryIso} (${assessment.groupMonthsCompleted}/12 months completed)`
      );
      lines.push(
        `- Your Join Date: ${assessment.joinedDate} · Your Individual 1-Year Date: ${assessment.memberAnniversaryIso} (${assessment.memberMonthsCompleted}/12 months completed · ${assessment.daysRemainingUntilEligible} day(s) remaining)`
      );
      lines.push(
        `- Future Estimated Eligibility (Simulation Only): ${formatKes(assessment.recommendedCeilingKes)}`
      );
    } else {
      lines.push(
        `You meet the 1-year group and personal tenure requirement (eligible since ${assessment.effectiveEligibilityDateIso}). Based on current records, your Current Available Loan Limit is ${formatKes(assessment.currentAvailableLoanLimitKes)}.`
      );
    }

    lines.push(
      `- Verified Individual Savings (75% pool): ${formatKes(assessment.verifiedIndividualSavingsKes)} (Provisional collateral ceiling uses ${assessment.provisionalSavingsMultiplier}x savings = ${formatKes(assessment.savingsBasedMaxKes)} — DRAFT / operational default pending formal approval)`
    );
    lines.push(
      `- Live Uncommitted Group Lending Funds: ${formatKes(assessment.availableUncommittedLendingFundsKes)}`
    );
    lines.push(
      `- Preliminary SAVA Loan Rating: ${assessment.rating.totalScore}/100 (${assessment.rating.explanation})`
    );
    lines.push(
      `- Interest Method (Operational Default Pending Formal Approval): ${effectiveConfig.loanInterestRatePercent}% per month simple reducing balance on remaining unpaid principal (no compounding). Final loan decisions always go through Treasurer & Chairperson review.`
    );

    return {
      answer: lines.join('\n'),
      status: 'answered',
      citedSources: [
        'Live Loan Eligibility & Assessment Engine',
        'Inaugural Minutes (2026-10-26) & Group Policy Rules',
      ],
      recommendedOfficial: 'none',
      offerPdfStatement: false,
      navigationActions: [
        { nav: 'member', subTab: 'loans', label: 'Open Loans & SAVA Rating' },
      ],
    };
  }

  // 3. How to download statement PDF
  if (
    /\b(how\s+do\s+i\s+download\s+(?:my\s+)?statement|statement\s*pdf|generate\s+(?:my\s+)?statement|download\s+(?:my\s+)?statement|personal\s+pdf)\b/i.test(
      q
    )
  ) {
    const personalSummary = buildOwnPersonalSummary(input, effectiveConfig);
    return {
      answer: [
        `How to Download Your Personal Statement PDF (${personalSummary.memberName} · ${personalSummary.memberCode}):`,
        `1. Open "My Member Account" -> "Statement & Contributions" and tap "Download PDF Statement" (or tap "Export My Statement PDF" at the top of your dashboard).`,
        `2. Or simply tap the "Download My Statement PDF" button right below this message.`,
        `- Individual Savings Balance: ${formatKes(personalSummary.individualSavingsBalanceKes)}`,
        `- Total Contributed: ${formatKes(personalSummary.totalContributedKes)} (${personalSummary.postedContributionCount} entries)`,
        `- Net Penalties Owed: ${formatKes(personalSummary.netPenaltiesOwedKes)} | Outstanding Loan: ${formatKes(personalSummary.outstandingLoanKes)}`,
      ].join('\n'),
      status: 'answered',
      citedSources: ['Live Personal Financial Ledger'],
      recommendedOfficial: 'none',
      offerPdfStatement: true,
      personalSummary,
      navigationActions: [{ nav: 'member', subTab: 'statement', label: 'Open Statement Tab' }],
    };
  }

  // 4. Receipts lookup (strictly own UID unless Treasurer)
  if (/\b(receipt|receipts|sa-\d{8})\b/i.test(q)) {
    const codeQuery = q.match(/sa-\d{8}-\d{4}/i)?.[0]?.toUpperCase();
    const scopedPool = isTreasurer
      ? input.receipts.filter((r) => r.status === 'valid')
      : input.receipts.filter((r) => r.memberUid === input.userAccount.uid && r.status === 'valid');

    const matches = codeQuery
      ? scopedPool.filter((r) => r.receiptNumber.toUpperCase() === codeQuery)
      : otherNamedMember && isTreasurer
        ? scopedPool.filter((r) => r.memberUid === otherNamedMember.uid)
        : scopedPool.slice(0, 5);

    return {
      answer:
        matches.length > 0
          ? `Found ${matches.length} valid digital receipt(s). Use the buttons below to download an A5 Receipt PDF or share via WhatsApp:`
          : 'No matching valid receipts were found in your accessible records.',
      status: 'answered',
      citedSources: ['Live Digital Receipts Registry'],
      recommendedOfficial: matches.length > 0 ? 'none' : 'treasurer',
      offerPdfStatement: false,
      matchingReceipts: matches.slice(0, 5),
      navigationActions: [
        {
          nav: isTreasurer ? 'treasurer' : 'member',
          subTab: isTreasurer ? 'ledger' : 'receipts',
          label: isTreasurer ? 'Open Ledger & Receipts' : 'Open My Receipts',
        },
      ],
    };
  }

  // 5. Loan Clearance Certificate inquiry (own loans/certificates unless Finance Officer)
  if (/\b(clearance\s+certificate|loan\s+clearance|cleared\s+loan)\b/i.test(q)) {
    const myCerts = (input.clearanceCertificates || []).filter(
      (c) => isFinanceOfficer || c.memberUid === input.userAccount.uid
    );
    const pendingCertLoans = input.loans.filter(
      (l) =>
        (isFinanceOfficer || l.memberUid === input.userAccount.uid) &&
        l.status === 'repaid_clearance_pending'
    );

    const lines = [
      'Loan Clearance Certificate Guide:',
      'Once a disbursed loan’s principal and accrued interest reach KSh 0, the loan enters "Repaid — Clearance Certificate Pending" and the Treasurer generates your official A4 Loan Clearance Certificate PDF (ref SA-LCC-...).',
    ];
    if (myCerts.length > 0) {
      lines.push(
        `Certificates on record (${myCerts.length}): ${myCerts
          .slice(0, 4)
          .map((c) => `${c.certificateNumber} (${c.memberName}, cleared ${c.clearanceDate})`)
          .join('; ')}.`
      );
    }
    if (pendingCertLoans.length > 0) {
      lines.push(
        `${pendingCertLoans.length} fully repaid loan(s) currently awaiting certificate issuance by the Treasurer.`
      );
    }

    return {
      answer: lines.join('\n'),
      status: 'answered',
      citedSources: ['Loan Clearance Registry & Group Policy'],
      recommendedOfficial: pendingCertLoans.length > 0 ? 'treasurer' : 'none',
      offerPdfStatement: false,
      navigationActions: [
        {
          nav: isTreasurer ? 'treasurer' : 'member',
          subTab: 'loans',
          label: isTreasurer ? 'Open Loan & Clearance Desk' : 'Open My Loans & Certificates',
        },
      ],
    };
  }

  // 6. User manual PDF / 7:00 PM reminder setup
  if (
    /\b(user\s*manual|portal\s*guide|dashboard\s*guide|how\s+to\s+use\s+sava|how\s+(?:does|do)\s+.*7(?::00)?\s*pm.*reminder|set\s*up.*7(?::00)?\s*pm|make.*remind.*7(?::00)?\s*pm|meeting\s+reminder\s+work)\b/i.test(
      q
    )
  ) {
    return {
      answer: [
        'Success Allies User Manual & 7:00 PM EAT Meeting Reminder Setup:',
        '1. How the 7:00 PM EAT Reminder Works:',
        '   - Every Monday at 7:00 PM EAT (Africa/Nairobi), the portal reminder banner unlocks self check-in for the 9:10 PM EAT Google Meet.',
        '   - Check in before 9:10 PM EAT for KSh 0; 9:10–9:15 PM EAT is Late (KSh 50 proposed); past 9:15 PM EAT is Cutoff (KSh 100 proposed). All penalties require Chairperson verification.',
        '2. How to Make It Remind You at 7:00 PM EAT:',
        '   - Phone Alarm (.ics): Tap "Phone Alarm (.ics)" under My Overview -> Monday Meeting Check-In (or Announcements & Calendar) to add a weekly Monday calendar event with automatic 7:00 PM & 9:00 PM alarms.',
        '   - Google Calendar: Tap "Google Calendar" right beside it to save a repeating weekly 7:00 PM EAT reminder event.',
        '   - In-Portal Browser Alerts: Tap "Enable 7:00 PM Alerts" and allow browser notifications.',
        '3. Complete Portal & SAVA Guide:',
        '   - Tap "Download User Manual PDF" below (or in the sidebar) for the step-by-step manual tailored safely to portal usage.',
      ].join('\n'),
      status: 'answered',
      citedSources: ['Success Allies Portal User Manual', 'Monday Attendance Schedule (EAT)'],
      recommendedOfficial: 'none',
      offerPdfStatement: false,
      offerUserManualPdf: true,
      navigationActions: [
        { nav: 'member', subTab: 'overview', label: 'Open Check-In & 7 PM Alerts' },
        { nav: 'announcements', label: 'Open Announcements & Calendar' },
      ],
    };
  }

  // 7. How do I register for a meeting / Personal Monday attendance & self check-in
  if (
    /\b(how\s+do\s+i\s+(?:register|check\s*in)\s+(?:for\s+)?(?:a\s+)?meeting|register\s+for\s+(?:a\s+)?meeting|my\s+(?:monday\s+)?attendance|register\s+(?:me\s+as\s+)?present|check-?in\s+now|self\s+check-?in|monday\s+check-?in)\b/i.test(
      q
    )
  ) {
    const myRec = input.attendanceRecords.find(
      (r) => r.weekDate === input.clockState.mondayIso && r.memberUid === input.userAccount.uid
    );
    const canSelfCheckNow = Boolean(!myRec && input.clockState.isCheckInOpen);
    const statusText = myRec
      ? `You already checked in for Monday ${input.clockState.mondayIso}: status "${myRec.status}", Chairperson decision "${getNormalizedChairDecision(myRec)}".`
      : `No check-in recorded yet for Monday ${input.clockState.mondayIso}. ${input.clockState.countdownLabel}`;

    return {
      answer: [
        `How to Register for Monday Meetings (${input.clockState.timeFormatted}):`,
        `1. Open My Member Account -> My Overview on Monday between 7:00 PM EAT and 9:10 PM EAT.`,
        `2. Tap "Register as Present (KSh 0)" (or use the Monday banner / SAVA button when open).`,
        `3. 9:10–9:15 PM EAT records Late (KSh ${effectiveConfig.latePenaltyKes} proposed); past 9:15 PM flags Cutoff (KSh ${effectiveConfig.absencePenaltyKes} proposed). The Chairperson verifies final attendance before any fee applies.`,
        `Current Status: ${statusText}`,
      ].join('\n'),
      status: 'answered',
      citedSources: ['Live Africa/Nairobi Meeting Clock', 'Member Attendance Record'],
      recommendedOfficial: 'none',
      offerPdfStatement: false,
      offerCheckInAction: canSelfCheckNow
        ? {
            weekDate: input.clockState.mondayIso,
            phase: input.clockState.phase,
            label:
              input.clockState.phase === 'open_on_time'
                ? 'Register Present Now (Before 9:10 PM EAT)'
                : input.clockState.phase === 'late_window'
                  ? 'Submit Late Check-In (9:10–9:15 PM EAT)'
                  : 'Submit Past-Cutoff Check-In (Flagged for Chair)',
          }
        : null,
      navigationActions: [{ nav: 'member', subTab: 'overview', label: 'Open Member Overview' }],
    };
  }

  // 8. Personal financial summary / savings / penalties
  if (
    /\b(my\s+(?:personal\s+)?(?:financial|summary|savings|balance|contributions?|loans?|penalt|fines?|eligibility)|am\s+i\s+behind)\b/i.test(
      q
    )
  ) {
    const personalSummary = buildOwnPersonalSummary(input, effectiveConfig);
    const assessment = assessMemberLoanCapacity({
      member: input.userAccount,
      groupConfig: effectiveConfig,
      transactions: input.transactions,
      contributions: input.contributions,
      loans: input.loans,
      repayments: input.repayments,
      minutes: input.minutes,
    });
    return {
      answer: [
        `Personal Financial Summary — ${personalSummary.memberName} (${personalSummary.memberCode}):`,
        `- Individual Savings Balance (${effectiveConfig.savingsPercentage}% pool): ${formatKes(personalSummary.individualSavingsBalanceKes)}`,
        `- Total Contributions (${personalSummary.postedContributionCount} entries): ${formatKes(personalSummary.totalContributedKes)}`,
        `- Group Growth Allocated (${effectiveConfig.growthPercentage}%): ${formatKes(personalSummary.growthAllocatedFromMemberKes)}`,
        `- Week Status: Paid ${formatKes(personalSummary.paidThisWeekKes)} / ${formatKes(personalSummary.weeklyTargetKes)} target${personalSummary.behindKes > 0 ? ` (Cumulative behind: ${formatKes(personalSummary.behindKes)})` : ' (On track)'}`,
        `- Net Penalties Owed: ${formatKes(personalSummary.netPenaltiesOwedKes)} (Assessed ${formatKes(personalSummary.penaltiesAssessedKes)}, Paid ${formatKes(personalSummary.penaltiesPaidKes)})`,
        `- Outstanding Loan Balance: ${formatKes(personalSummary.outstandingLoanKes)}`,
        `- Loan Eligibility: ${personalSummary.loanEligible ? 'ELIGIBLE' : 'Waiting Period Active'} — ${personalSummary.loanEligibilityNote}`,
        `- Preliminary SAVA Loan Rating: ${assessment.rating.totalScore}/100 (${assessment.rating.repaymentHistoryLabel})`,
      ].join('\n'),
      status: 'answered',
      citedSources: ['Live Personal Ledger', 'Live Group Policy Rules'],
      recommendedOfficial: 'none',
      offerPdfStatement: true,
      personalSummary,
      navigationActions: [
        { nav: 'member', subTab: 'overview', label: 'Member Overview' },
        { nav: 'member', subTab: 'loans', label: 'Loans & SAVA Rating' },
      ],
    };
  }

  // =========================================================================
  // OFFICIAL CONTACTS & SUPPORT DIRECTORY
  // =========================================================================
  if (/\b(contact|phone|whatsapp|call|who\s+(?:do|should)\s+i\s+(?:talk|speak|contact|reach)|support\s+email)\b/i.test(q)) {
    const target: SupportTargetKey = /\b(treasurer|money|saving|loan|finance)\b/i.test(q)
      ? 'treasurer'
      : /\b(secretary|minutes|meeting)\b/i.test(q)
        ? 'secretary'
        : /\b(chairperson|chair|approval)\b/i.test(q)
          ? 'chairperson'
          : /\b(tech|technical|bug|error|login|website)\b/i.test(q)
            ? 'technical'
            : 'all';

    return {
      answer:
        'Here are the authorized Success Allies support contacts resolved from the protected portal directory. Note that WhatsApp is enabled strictly for the Treasurer when configured; Call is supported for leadership officers and email for Technical Support.',
      status: 'answered',
      citedSources: ['Protected Official Contacts Registry'],
      recommendedOfficial: target,
      offerPdfStatement: false,
      navigationActions: isChairperson
        ? [{ nav: 'chairperson', subTab: 'policy', label: 'Edit Official Contacts' }]
        : undefined,
    };
  }

  // =========================================================================
  // OFFICIAL LAUNCH (JANUARY 4, 2027), 2027 GROUP START, & DUMMY RECORDS RESET
  // =========================================================================
  if (
    /\b(january\s*4|2027|launch|start\s*date|start\s*(?:officially|operation)|when\s+do\s+we\s+start|when\s+will\s+we\s+start|kick\s*off|next\s*year|fresh\s*start|reset|clear(?:ed)?\s*records|dummy|prepare\s*for\s*(?:next\s*year|2027))\b/i.test(
      q
    )
  ) {
    return {
      answer: [
        'Success Allies Official Launch & 2027 Group Kickoff Summary:',
        '1. Official Start Date:',
        `   - The group officially begins active operations on Monday, January 4, 2027 (${effectiveConfig.groupStartDate}).`,
        '2. Financial Records & Dummy Data Reset:',
        '   - All dummy/test financial records, test payment submissions, and historical test penalties have been cleared so that all members start with a clean slate of KSh 0 on launch day.',
        '   - Approved meeting minutes, upcoming meeting reminders, announcements, notifications, and registered member accounts remain 100% preserved and intact.',
        '3. Loan Eligibility Timeline:',
        '   - Loan eligibility begins counting from January 4, 2027. Under group policy, loans open after 12 completed months of group operation (eligible January 4, 2028) and 12 months of individual membership tenure.',
        '4. Weekly Contributions & Meetings:',
        `   - Weekly contributions of KSh ${effectiveConfig.weeklyContributionKes} (${effectiveConfig.savingsPercentage}% Individual Savings / ${effectiveConfig.growthPercentage}% Group Growth) and official Monday meetings (${effectiveConfig.meetingTime} on Google Meet) will run actively starting January 4, 2027.`,
      ].join('\n'),
      status: 'answered',
      citedSources: ['Official Group Policy & Launch Schedule', 'Success Allies Constitution'],
      recommendedOfficial: 'none',
      offerPdfStatement: false,
      navigationActions: [
        { nav: 'member', subTab: 'overview', label: 'View Member Overview' },
        { nav: 'announcements', label: 'View Announcements & Schedule' },
      ],
    };
  }

  // =========================================================================
  // GREETINGS, ASSISTANT INTRODUCTION & CAPABILITIES
  // =========================================================================
  if (
    /^(hi|hello|hey|jambo|habari|good\s+(?:morning|afternoon|evening|day))(\s+.*)?$/i.test(q) ||
    /\b(who\s+are\s+you|what\s+(?:is\s+sava|can\s+you\s+do|are\s+your\s+capabilities)|how\s+can\s+you\s+help|introduce\s+yourself)\b/i.test(
      q
    )
  ) {
    const firstName = (input.userAccount.displayName || 'Member').split(' ')[0];
    return {
      answer: [
        `Hello ${firstName}! I am SAVA (Success Allies Virtual Assistant), your intelligent cooperative assistant.`,
        '',
        'Here is what I can help you with:',
        `- Group Launch: Official kickoff is Monday, January 4, 2027. All dummy test records have been cleared.`,
        `- Personal Balances: Track your verified Individual Savings (${effectiveConfig.savingsPercentage}%) and Group Growth (${effectiveConfig.growthPercentage}%).`,
        `- Loan Policy: 12-month tenure waiting period from Jan 4, 2027 (eligible Jan 4, 2028), 1x savings multiplier, 3% simple reducing-balance interest.`,
        `- Payments: Trigger Safaricom *334# M-Pesa dialing in the background via AllyMember.`,
        `- Meetings & Minutes: Monday meetings at ${effectiveConfig.meetingTime} EAT, attendance self check-in, and approved minutes.`,
        '',
        'Feel free to ask me anything about your account, loans, meetings, or group policies!',
      ].join('\n'),
      status: 'answered',
      citedSources: ['Success Allies Portal Assistant Guide'],
      recommendedOfficial: 'none',
      offerPdfStatement: false,
      navigationActions: [
        { nav: 'member', subTab: 'overview', label: 'My Overview' },
        { nav: 'member', subTab: 'loans', label: 'Loans & Eligibility' },
      ],
    };
  }

  // =========================================================================
  // HISTORICAL RULE EVOLUTION COMPARISON & LIVE POLICY QUESTIONS
  // =========================================================================
  if (
    /\b(compare|comparison|evolution|difference|changed|historical|2026-10|2026-11|october|november|success\s*alies|ray\s*max)\b/i.test(
      q
    )
  ) {
    const kbSearch = searchKnowledgeAndMinutes(input);
    return {
      answer: buildRuleComparisonText(effectiveConfig),
      status: 'answered',
      citedSources: Array.from(
        new Set([
          'Historical Rule Evolution (2026-10-26 to 2026-11-23)',
          'Live Group Policy Rules',
          ...kbSearch.citedSources,
        ])
      ),
      recommendedOfficial: 'none',
      offerPdfStatement: false,
    };
  }

  // Policy rule quick synthesis + Role-Scoped KB retrieval
  const kbResult = searchKnowledgeAndMinutes(input);
  const asksPolicyNumbers =
    /\b(rule|rules|policy|policies|weekly\s+amount|split|75|25|penalt|late|absence|interest|reducing\s*balance|eligibility|how\s+long|12\s+months|meeting\s+time)\b/i.test(
      q
    );

  if (asksPolicyNumbers) {
    const liveRules = buildLivePolicySnapshotText(effectiveConfig);
    const combined = kbResult.bestText
      ? `${liveRules}\n\nRelated Approved Guidance:\n${kbResult.bestText}`
      : liveRules;
    return {
      answer: combined,
      status: 'answered',
      citedSources: Array.from(
        new Set(['Live Group Policy Rules (Firestore)', ...kbResult.citedSources])
      ),
      recommendedOfficial: 'none',
      offerPdfStatement: false,
    };
  }

  if (kbResult.score >= 3 && kbResult.bestText) {
    return {
      answer: kbResult.bestText,
      status: 'answered',
      citedSources: kbResult.citedSources,
      recommendedOfficial: 'none',
      offerPdfStatement: false,
    };
  }

  // Confident fallback to appropriate official with rich context
  const fallbackTarget: SupportTargetKey = /\b(loan|saving|money|m-?shwari|receipt|mpesa)\b/i.test(q)
    ? 'treasurer'
    : /\b(meeting|minute|attendance)\b/i.test(q)
      ? 'secretary'
      : /\b(bug|error|login|website)\b/i.test(q)
        ? 'technical'
        : 'chairperson_and_secretary';

  const contextualGuidance = [
    `I have reviewed current Success Allies records and policies for your account:`,
    `- Official Launch: Monday, January 4, 2027 (contributions & 12-month loan eligibility count from this date).`,
    `- Weekly Contribution: KSh ${effectiveConfig.weeklyContributionKes} (split ${effectiveConfig.savingsPercentage}% Individual Savings / ${effectiveConfig.growthPercentage}% Group Growth Fund).`,
    `- Monday Meetings: ${effectiveConfig.meetingTime} EAT on Google Meet (check-in opens 7:00 PM EAT).`,
    `- Loans: 12 months minimum group and personal tenure required before loan borrowing opens (Jan 4, 2028).`,
    '',
    `If your question requires manual assistance or officer review, please reach out to the authorized officer below:`,
  ].join('\n');

  return {
    answer: contextualGuidance,
    status: 'answered',
    citedSources: ['Live Group Policy & Portal Guidelines'],
    recommendedOfficial: fallbackTarget,
    offerPdfStatement: false,
    navigationActions: [
      { nav: 'member', subTab: 'overview', label: 'Open My Overview' },
      { nav: 'announcements', label: 'View Announcements' },
    ],
  };
}
