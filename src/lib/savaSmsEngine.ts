import type {
  AttendanceCheckInRecord,
  ContributionRecord,
  DirectoryMember,
  GroupConfig,
  LoanRecord,
  MeetingRecord,
  MeetingResponseRecord,
  MembershipApplicationRecord,
  SmsDispatchCategory,
  SmsDispatchLogRecord,
  UserAccount,
} from '../types/portal';
import {
  formatKes,
  getTodayNairobiIso,
  normalizeEffectiveGroupConfig,
} from './accounting';
import { getNormalizedChairDecision } from './attendanceSchedule';
import { filterCountedApprovedMembers } from './memberVisibility';
import {
  getApproved2027MeetingByDate,
  isScheduledMeetingMonday,
} from './fortnightly2027Calendar';

export const PORTAL_URL = 'https://success-allies-2026-za.web.app';
export const ALLY_MEMBER_APK_URL =
  'https://github.com/zachotieno9-debug/Success-allies-apps/releases/download/v1.3.4/AllyMember.apk';

export interface SavaSmsRecommendation {
  eventKey: string;
  memberUid: string;
  memberName: string;
  memberCode: string;
  category: SmsDispatchCategory;
  categoryLabel: string;
  message: string;
  scheduledForIso: string;
  relatedEntityType: string;
  relatedEntityId: string;
  alreadyQueued: boolean;
}

export type SavaSmsTone = 'warm' | 'formal' | 'urgent' | 'swahili';

function firstName(fullName: string): string {
  const clean = (fullName || 'Member').trim();
  return clean.split(/\s+/)[0] || 'Member';
}

function clampSms(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, 620);
}

/**
 * Generates deterministic, privacy-safe SAVA SMS recommendations for the Allies Dispatch Android app.
 * NEVER includes, inspects, or exposes any member phone number.
 */
export function buildSavaSmsRecommendations(params: {
  groupConfig: GroupConfig;
  directory: DirectoryMember[];
  allUsers?: UserAccount[];
  membershipApplications?: MembershipApplicationRecord[];
  contributions: ContributionRecord[];
  loans: LoanRecord[];
  attendanceRecords: AttendanceCheckInRecord[];
  meetings: MeetingRecord[];
  meetingResponses?: MeetingResponseRecord[];
  existingDispatchLogs: SmsDispatchLogRecord[];
  todayIso?: string;
  mondayIso?: string;
  includeSwahili?: boolean;
}): SavaSmsRecommendation[] {
  const effectiveConfig = normalizeEffectiveGroupConfig(params.groupConfig);
  const todayIso = params.todayIso || getTodayNairobiIso();
  const mondayIso = params.mondayIso || todayIso;
  const isPostLaunch = todayIso >= effectiveConfig.groupStartDate;
  const weeklyTarget = effectiveConfig.weeklyContributionKes || 200;
  const savingsPct = effectiveConfig.savingsPercentage || 75;
  const growthPct = effectiveConfig.growthPercentage || 25;

  const existingKeys = new Set(params.existingDispatchLogs.map((l) => l.eventKey));
  const out: SavaSmsRecommendation[] = [];

  const pushRec = (rec: Omit<SavaSmsRecommendation, 'alreadyQueued'>) => {
    const safeEventKey = rec.eventKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
    out.push({
      ...rec,
      eventKey: safeEventKey,
      message: clampSms(rec.message),
      alreadyQueued: existingKeys.has(safeEventKey),
    });
  };

  const approvedMembers = filterCountedApprovedMembers(params.directory);
  const activeMeeting =
    params.meetings.find((m) => m.date === mondayIso && m.status === 'scheduled') ||
    params.meetings.find((m) => m.date === mondayIso) ||
    null;

  // 1. Onboarding Stage 1: Pending signed-up user without interview application yet
  const users = params.allUsers || [];
  const apps = params.membershipApplications || [];
  const appByEmail = new Set(apps.map((a) => (a.email || '').trim().toLowerCase()).filter(Boolean));
  const appByName = new Set(apps.map((a) => (a.fullName || '').trim().toLowerCase()).filter(Boolean));

  for (const u of users) {
    if (u.status === 'pending' && u.uid) {
      const normalizedName = (u.displayName || '').trim().toLowerCase();
      if (!appByName.has(normalizedName)) {
        pushRec({
          eventKey: `onboard_interview_${u.uid}`,
          memberUid: u.uid,
          memberName: u.displayName || 'New Member',
          memberCode: u.memberCode || 'PENDING',
          category: 'onboarding_interview_link',
          categoryLabel: 'Onboarding: Interview Link',
          message: `Welcome ${firstName(u.displayName)} to Success Allies! To complete your registration for Chairperson review, please fill the short interview form here: ${PORTAL_URL}/apply`,
          scheduledForIso: todayIso,
          relatedEntityType: 'user',
          relatedEntityId: u.uid,
        });
      }
    }
  }

  // 2. Onboarding Stage 2: Application submitted, waiting for Chairperson approval
  for (const app of apps) {
    if (app.status === 'pending_review' && app.id) {
      const safeUid = `app_${app.id}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
      if (app.email && appByEmail.has(app.email.trim().toLowerCase())) {
        pushRec({
          eventKey: `onboard_submitted_${app.id}`,
          memberUid: safeUid,
          memberName: app.fullName || 'Applicant',
          memberCode: 'PENDING',
          category: 'onboarding_submitted',
          categoryLabel: 'Onboarding: Submitted Confirmation',
          message: `Hello ${firstName(app.fullName)}, Success Allies received your interview responses successfully. Your application is awaiting Chairperson review. We will SMS you once approved.`,
          scheduledForIso: todayIso,
          relatedEntityType: 'application',
          relatedEntityId: app.id,
        });
      }
    }
  }

  // 3. Onboarding Stage 3: Approved members who haven't received their welcome Role + ID SMS
  for (const m of approvedMembers) {
    if (m.memberCode && m.memberCode !== 'PENDING') {
      pushRec({
        eventKey: `onboard_approved_${m.uid}`,
        memberUid: m.uid,
        memberName: m.displayName,
        memberCode: m.memberCode,
        category: 'onboarding_approved',
        categoryLabel: 'Onboarding: Approved Welcome & ID',
        message: `Congratulations ${firstName(m.displayName)}! You are approved as ${m.role.replace(/_/g, ' ')} (${m.memberCode}) in Success Allies. Sign in at ${PORTAL_URL}/login, turn on Monday reminders, and install AllyMember: ${ALLY_MEMBER_APK_URL}`,
        scheduledForIso: todayIso,
        relatedEntityType: 'user',
        relatedEntityId: m.uid,
      });
    }
  }

  // Financial & Monday meeting cutoff reminders run strictly from groupStartDate (2027-01-04) onward
  if (!isPostLaunch) {
    return out;
  }

  const attendanceByUid = new Map<string, AttendanceCheckInRecord>();
  for (const rec of params.attendanceRecords) {
    if (rec.weekDate === mondayIso) {
      attendanceByUid.set(rec.memberUid, rec);
    }
  }
  const rsvpUids = new Set(
    (params.meetingResponses || [])
      .filter((r) => r.meetingDate === mondayIso || (activeMeeting?.id && r.meetingId === activeMeeting.id))
      .map((r) => r.memberUid)
  );

  const hasMeetingThisMonday = isScheduledMeetingMonday(mondayIso, params.meetings);
  const approved2027Slot = getApproved2027MeetingByDate(mondayIso);
  const resolvedMeetingTitle =
    activeMeeting?.title || approved2027Slot?.title || 'Fortnightly Members Meeting';
  const resolvedAgendaHint =
    activeMeeting?.agenda || approved2027Slot?.defaultAgenda || '';
  const agendaSnippet = resolvedAgendaHint
    ? ` Agenda: ${resolvedAgendaHint.replace(/\s+/g, ' ').slice(0, 110)}.`
    : '';

  for (const member of approvedMembers) {
    const fName = firstName(member.displayName);

    // 4. Fortnightly (14-Day) Monday 9:10 PM EAT Meeting Reminder (suppressed on off-week Mondays; only if NOT registered or RSVP'd)
    if (hasMeetingThisMonday && !attendanceByUid.has(member.uid) && !rsvpUids.has(member.uid)) {
      const meetUrlPart = activeMeeting?.meetLink
        ? ` Join Link: ${activeMeeting.meetLink}`
        : ` Join: ${PORTAL_URL}`;
      pushRec({
        eventKey: `meet_910pm_${mondayIso}_${member.uid}`,
        memberUid: member.uid,
        memberName: member.displayName,
        memberCode: member.memberCode,
        category: 'meeting_reminder_910pm',
        categoryLabel: 'Fortnightly Monday 9:10 PM Meeting Reminder',
        message: `Hi ${fName} (${member.memberCode}), Success Allies fortnightly meeting "${resolvedMeetingTitle}" starts tonight at 9:10 PM EAT (${mondayIso}).${agendaSnippet} Check in on AllyMember / ${PORTAL_URL}.${meetUrlPart}`,
        scheduledForIso: mondayIso,
        relatedEntityType: 'meeting',
        relatedEntityId: activeMeeting?.id || mondayIso,
      });
    }

    // 5. SAVA Contribution Congratulation vs. Encouraging Payment Reminder
    const MS_PER_WEEK = 604800000;
    const startMs = new Date(`${effectiveConfig.groupStartDate}T00:00:00Z`).getTime();
    const todayMs = new Date(`${todayIso}T00:00:00Z`).getTime();
    const weekNumber =
      Number.isNaN(startMs) || todayMs < startMs
        ? 0
        : Math.max(1, Math.floor((todayMs - startMs) / MS_PER_WEEK) + 1);
    const weekStartIso =
      weekNumber <= 0
        ? effectiveConfig.groupStartDate
        : new Date(startMs + (weekNumber - 1) * MS_PER_WEEK).toISOString().slice(0, 10);
    const postedMemberContribs = params.contributions.filter(
      (c) => c.memberUid === member.uid && c.status === 'posted'
    );
    let totalPostedKes = 0;
    let paidThisWeekKes = 0;
    for (const c of postedMemberContribs) {
      totalPostedKes += Number(c.totalAmountKes) || 0;
      if (c.weekDate >= weekStartIso) {
        paidThisWeekKes += Number(c.totalAmountKes) || 0;
      }
    }
    const expectedToDateKes = weekNumber <= 0 ? 0 : weekNumber * weeklyTarget;
    const behindKes = Math.max(0, expectedToDateKes - totalPostedKes);
    const weekly = {
      weekNumber,
      weekStartIso,
      paidThisWeekKes,
      totalPostedKes,
      expectedToDateKes,
      behindKes,
      paidThisWeek: paidThisWeekKes >= weeklyTarget,
    };

    if (weekly.paidThisWeek || (weekly.expectedToDateKes > 0 && weekly.behindKes === 0)) {
      const praiseMsg = params.includeSwahili
        ? `Hongera ${fName} (${member.memberCode})! Asante kwa kuweka akiba yako ya Success Allies kwa uaminifu. ${savingsPct}% inaongeza akiba yako binafsi na ${growthPct}% inakuza kikundi chetu. Endelea na moyo huo! — SAVA`
        : `Well done ${fName} (${member.memberCode})! SAVA congratulates you on your consistent Success Allies contributions. Every deposit grows your ${savingsPct}% personal savings (and future 1x loan limit) plus ${growthPct}% Group Growth. Keep going strong!`;
      pushRec({
        eventKey: `sava_praise_${weekly.weekStartIso}_${member.uid}`,
        memberUid: member.uid,
        memberName: member.displayName,
        memberCode: member.memberCode,
        category: 'sava_congratulation',
        categoryLabel: 'SAVA Congratulation (Consistent Saver)',
        message: praiseMsg,
        scheduledForIso: todayIso,
        relatedEntityType: 'contribution',
        relatedEntityId: weekly.weekStartIso,
      });
    } else if (weekly.weekNumber > 0 && !weekly.paidThisWeek) {
      const arrearsNote =
        weekly.behindKes > weeklyTarget
          ? ` (cumulative balance ${formatKes(weekly.behindKes)})`
          : '';
      const encourageMsg = params.includeSwahili
        ? `Habari ${fName} (${member.memberCode}), ni SAVA. Hatujapokea mchango wako wiki hii${arrearsNote}. Hata kiasi chochote ulicho nacho kinasaidia kujenga akiba yako (${savingsPct}%) na nguvu ya kikundi (${growthPct}%). Lipa kupitia *334# / AllyMember: ${PORTAL_URL}`
        : `Hi ${fName} (${member.memberCode}), SAVA here with a kind reminder! We haven't seen this week's ${formatKes(weeklyTarget)} contribution yet${arrearsNote}. Even paying any small amount keeps your ${savingsPct}% savings growing and unlocks future loans. Pay via *334# / AllyMember: ${PORTAL_URL}`;
      pushRec({
        eventKey: `sava_encourage_${weekly.weekStartIso}_${member.uid}`,
        memberUid: member.uid,
        memberName: member.displayName,
        memberCode: member.memberCode,
        category: 'sava_encouragement',
        categoryLabel: 'SAVA Payment Encouragement',
        message: encourageMsg,
        scheduledForIso: todayIso,
        relatedEntityType: 'contribution',
        relatedEntityId: weekly.weekStartIso,
      });
    }

    // 6. Unpaid Accepted Attendance Penalty Reminder
    const unpaidPenalties = params.attendanceRecords.filter(
      (a) =>
        a.memberUid === member.uid &&
        getNormalizedChairDecision(a) === 'penalty_accepted' &&
        (Number(a.penaltyKes) || 0) > 0 &&
        !a.finePaid &&
        !a.paid &&
        a.fineStatus !== 'paid'
    );
    if (unpaidPenalties.length > 0) {
      const totalOwed = unpaidPenalties.reduce((sum, a) => sum + (Number(a.penaltyKes) || 0), 0);
      pushRec({
        eventKey: `sava_penalty_${mondayIso}_${member.uid}`,
        memberUid: member.uid,
        memberName: member.displayName,
        memberCode: member.memberCode,
        category: 'penalty_overdue',
        categoryLabel: 'Unpaid Penalty Reminder',
        message: `Hi ${fName} (${member.memberCode}), friendly reminder from SAVA: you have ${unpaidPenalties.length} accepted meeting penalty fee(s) totaling ${formatKes(totalOwed)}. Clearing it via AllyMember keeps your group standing clean: ${PORTAL_URL}`,
        scheduledForIso: todayIso,
        relatedEntityType: 'attendance',
        relatedEntityId: mondayIso,
      });
    }

    // 7. Overdue Loan Reminder
    const overdueLoan = params.loans.find(
      (l) =>
        l.memberUid === member.uid &&
        (l.status === 'overdue' ||
          (l.status === 'disbursed' &&
            Boolean(l.nextDueDate || l.dueDate) &&
            (l.nextDueDate || l.dueDate) < todayIso))
    );
    if (overdueLoan) {
      const dueStr = overdueLoan.nextDueDate || overdueLoan.dueDate || 'overdue';
      const instAmt = overdueLoan.nextInstallmentKes || 0;
      pushRec({
        eventKey: `sava_loan_${mondayIso}_${member.uid}`,
        memberUid: member.uid,
        memberName: member.displayName,
        memberCode: member.memberCode,
        category: 'loan_overdue',
        categoryLabel: 'Overdue Loan Reminder',
        message: `Hi ${fName} (${member.memberCode}), kind reminder from SAVA that your Success Allies loan installment${instAmt > 0 ? ` (${formatKes(instAmt)})` : ''} was due ${dueStr}. Paying any amount helps protect your SAVA credit rating. Pay via AllyMember: ${PORTAL_URL}`,
        scheduledForIso: todayIso,
        relatedEntityType: 'loan',
        relatedEntityId: overdueLoan.id || mondayIso,
      });
    }
  }

  return out;
}

/**
 * Generates concise, ready-to-send SMS draft templates for SAVA inside the Secretary manual composer.
 */
export function buildSavaManualSmsDraft(params: {
  intent: string;
  tone: SavaSmsTone;
  groupConfig: GroupConfig;
}): string {
  const effectiveConfig = normalizeEffectiveGroupConfig(params.groupConfig);
  const q = params.intent.toLowerCase();

  if (params.tone === 'swahili') {
    if (/congrat|praise|hongera|well done|consistent/.test(q)) {
      return `Hongera {name} ({memberCode})! SAVA inakupongeza kwa michango yako ya uaminifu katika Success Allies. Akiba yako (${effectiveConfig.savingsPercentage}%) na Mfuko wa Kikundi (${effectiveConfig.growthPercentage}%) vinaendelea kukua. Endelea hivyo!`;
    }
    if (/meet|monday|9:10|kikao/.test(q)) {
      return `Habari {name} ({memberCode}), kikumbusho cha kikao chetu cha kila siku 14 (Jumatatu) saa 9:10 usiku EAT. Ajenda na kiungo viko ${PORTAL_URL} na AllyMember.`;
    }
    return `Habari {name} ({memberCode}), SAVA inakukumbusha kwa upendo kuchangia hata kiasi chochote ulicho nacho wiki hii (lengo KSh ${effectiveConfig.weeklyContributionKes}) kupitia *334# / AllyMember: ${PORTAL_URL}. Kila mchango unajenga akiba yako!`;
  }

  if (/congrat|praise|thank|well done|consistent/.test(q)) {
    return params.tone === 'formal'
      ? `Dear {name} ({memberCode}), Success Allies commends your consistent weekly contributions. ${effectiveConfig.savingsPercentage}% builds your personal savings and future loan power while ${effectiveConfig.growthPercentage}% strengthens our group.`
      : `Well done {name} ({memberCode})! SAVA celebrates your consistency in Success Allies. Every KSh builds your ${effectiveConfig.savingsPercentage}% savings, future 1x loan limit, and our group's strength. Keep shining!`;
  }

  if (/meet|monday|9:10|attend|check/.test(q)) {
    return params.tone === 'urgent'
      ? `Urgent reminder {name} ({memberCode}): Our fortnightly Success Allies Monday meeting starts at 9:10 PM EAT. Check the agenda & join link on AllyMember or ${PORTAL_URL}.`
      : `Hi {name} ({memberCode}), reminder that our fortnightly Success Allies Monday meeting is tonight at 9:10 PM EAT. View the uploaded agenda & join link at ${PORTAL_URL} or AllyMember.`;
  }

  if (/loan|repay/.test(q)) {
    return `Hi {name} ({memberCode}), friendly reminder from SAVA to pay any amount toward your Success Allies loan installment via *334# / AllyMember on ${PORTAL_URL}. Consistent repayments protect your SAVA credit rating.`;
  }

  if (params.tone === 'urgent') {
    return `Hi {name} ({memberCode}), kind reminder from Success Allies: your weekly KSh ${effectiveConfig.weeklyContributionKes} contribution is due. Even paying any small amount today via AllyMember (${PORTAL_URL}) keeps your account active.`;
  }

  if (params.tone === 'formal') {
    return `Dear {name} ({memberCode}), this is a courteous reminder from Success Allies regarding your weekly contribution (target KSh ${effectiveConfig.weeklyContributionKes}). Partial or full payments may be made via *334# / AllyMember at ${PORTAL_URL}.`;
  }

  return `Hi {name} ({memberCode})! SAVA checking in from Success Allies. Don't forget your weekly contribution — even paying any amount you have keeps your ${effectiveConfig.savingsPercentage}% personal savings growing. Pay via *334# / AllyMember: ${PORTAL_URL}`;
}

/**
 * Generates privacy-safe, clear Allies Dispatch SMS explaining a member's loan qualification status,
 * credit score, current available limit (KSh 0.00 before 26 Oct 2027), and concise reason.
 */
export function buildLoanQualificationSmsText(params: {
  memberName: string;
  memberCode: string;
  eligibleNow: boolean;
  creditScoreOutOf100: number;
  creditScoreCategory: string;
  currentAvailableLimitKes: number;
  futureEstimatedLimitKes: number;
  activationDateIso: string;
  reason: string;
}): string {
  const fName = firstName(params.memberName);
  const scoreLabel = `${Math.round(params.creditScoreOutOf100)}/100 (${params.creditScoreCategory})`;
  if (!params.eligibleNow) {
    return clampSms(
      `Success Allies SAVA: Hi ${fName} (${params.memberCode}), Status: NOT YET ELIGIBLE. Loan disbursements begin ${params.activationDateIso} (26 Oct 2027). Current Limit: KSh 0.00. SAVA Score: ${scoreLabel}. Est. Future Eligibility: ${formatKes(params.futureEstimatedLimitKes)}. Reason: ${params.reason}`
    );
  }
  return clampSms(
    `Success Allies SAVA: Hi ${fName} (${params.memberCode}), Status: QUALIFIED. SAVA Score: ${scoreLabel}. Current Available Loan Limit: ${formatKes(params.currentAvailableLimitKes)}. Reason: ${params.reason}. Apply on ${PORTAL_URL}`
  );
}

