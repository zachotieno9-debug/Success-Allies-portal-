export type MondayAttendancePhase =
  | 'non_meeting_day'
  | 'before_reminder'
  | 'open_on_time'
  | 'late_window'
  | 'past_cutoff';

export interface NairobiClockState {
  isoDate: string;
  mondayIso: string;
  dayOfWeek: number; // 1 = Monday ... 7 = Sunday
  hours: number;
  minutes: number;
  seconds: number;
  secondsOfDay: number;
  timeFormatted: string;
  phase: MondayAttendancePhase;
  isMonday: boolean;
  isReminderActive: boolean;
  isNinePmMeetWindow: boolean;
  isFiveMinutesToNineTenWindow: boolean;
  isNineTenMeetStartWindow: boolean;
  isCheckInOpen: boolean;
  secondsUntilStart: number;
  secondsUntilCutoff: number;
  countdownLabel: string;
}

// Africa/Nairobi is fixed at UTC+3 year-round (no DST)
const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;
export const REMINDER_OPEN_SECONDS = 19 * 3600; // 7:00:00 PM EAT
export const NINE_PM_MEET_SECONDS = 21 * 3600; // 9:00:00 PM EAT (Google Meet notice & join link window)
export const FIVE_MIN_TO_START_SECONDS = 21 * 3600 + 5 * 60; // 9:05:00 PM EAT (5-minute final check-in reminder)
export const PRESENT_DEADLINE_SECONDS = 21 * 3600 + 10 * 60; // 9:10:00 PM EAT (Meeting start & AllyMember sound alert)
export const CUTOFF_DEADLINE_SECONDS = 21 * 3600 + 15 * 60; // 9:15:00 PM EAT
export const GOOGLE_MEET_NEW_URL = 'https://meet.google.com/new';

// Official launch Monday: prevents any automated cutoff penalties before the group starts officially
export const AUTO_CUTOFF_ACTIVE_FROM_MONDAY = '2027-01-04';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatDurationShort(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

export function getNairobiClockState(nowMs: number = Date.now()): NairobiClockState {
  const eatDate = new Date(nowMs + EAT_OFFSET_MS);
  const year = eatDate.getUTCFullYear();
  const month = eatDate.getUTCMonth() + 1;
  const day = eatDate.getUTCDate();
  const jsDay = eatDate.getUTCDay(); // 0 = Sun, 1 = Mon ... 6 = Sat
  const dayOfWeek = jsDay === 0 ? 7 : jsDay;

  const hours = eatDate.getUTCHours();
  const minutes = eatDate.getUTCMinutes();
  const seconds = eatDate.getUTCSeconds();
  const secondsOfDay = hours * 3600 + minutes * 60 + seconds;
  const isoDate = `${year}-${pad2(month)}-${pad2(day)}`;

  const mondayEat = new Date(Date.UTC(year, month - 1, day) - (dayOfWeek - 1) * 86400000);
  const mondayIso = `${mondayEat.getUTCFullYear()}-${pad2(mondayEat.getUTCMonth() + 1)}-${pad2(
    mondayEat.getUTCDate()
  )}`;

  const hour12 = hours % 12 === 0 ? 12 : hours % 12;
  const ampm = hours >= 12 ? 'PM' : 'AM';
  const timeFormatted = `${hour12}:${pad2(minutes)}:${pad2(seconds)} ${ampm} EAT`;

  const isMonday = dayOfWeek === 1;
  let phase: MondayAttendancePhase = 'non_meeting_day';
  let secondsUntilStart = 0;
  let secondsUntilCutoff = 0;
  let countdownLabel = 'Next attendance check-in opens Monday at 7:00 PM EAT (Meeting 9:10 PM EAT).';

  if (isMonday) {
    if (secondsOfDay < REMINDER_OPEN_SECONDS) {
      phase = 'before_reminder';
      secondsUntilStart = PRESENT_DEADLINE_SECONDS - secondsOfDay;
      secondsUntilCutoff = CUTOFF_DEADLINE_SECONDS - secondsOfDay;
      countdownLabel = `Reminder opens at 7:00 PM EAT (in ${formatDurationShort(
        REMINDER_OPEN_SECONDS - secondsOfDay
      )}). Register Present before 9:10 PM EAT.`;
    } else if (secondsOfDay <= PRESENT_DEADLINE_SECONDS) {
      phase = 'open_on_time';
      secondsUntilStart = PRESENT_DEADLINE_SECONDS - secondsOfDay;
      secondsUntilCutoff = CUTOFF_DEADLINE_SECONDS - secondsOfDay;
      countdownLabel = `${formatDurationShort(
        secondsUntilStart
      )} left to register as Present before 9:10 PM EAT.`;
    } else if (secondsOfDay <= CUTOFF_DEADLINE_SECONDS) {
      phase = 'late_window';
      secondsUntilCutoff = CUTOFF_DEADLINE_SECONDS - secondsOfDay;
      countdownLabel = `Past 9:10 PM EAT — Late check-in flagged for Chairperson review. ${formatDurationShort(
        secondsUntilCutoff
      )} left before 9:15 PM EAT cutoff.`;
    } else {
      phase = 'past_cutoff';
      countdownLabel =
        'Past 9:15 PM EAT cutoff (operational default) — Flagged for Chairperson confirmation (KSh 100 penalty if accepted).';
    }
  }

  return {
    isoDate,
    mondayIso,
    dayOfWeek,
    hours,
    minutes,
    seconds,
    secondsOfDay,
    timeFormatted,
    phase,
    isMonday,
    isReminderActive: isMonday && secondsOfDay >= REMINDER_OPEN_SECONDS,
    isNinePmMeetWindow: isMonday && secondsOfDay >= NINE_PM_MEET_SECONDS,
    isFiveMinutesToNineTenWindow:
      isMonday &&
      secondsOfDay >= FIVE_MIN_TO_START_SECONDS &&
      secondsOfDay < PRESENT_DEADLINE_SECONDS,
    isNineTenMeetStartWindow: isMonday && secondsOfDay >= PRESENT_DEADLINE_SECONDS,
    isCheckInOpen: isMonday && secondsOfDay >= REMINDER_OPEN_SECONDS,
    secondsUntilStart,
    secondsUntilCutoff,
    countdownLabel,
  };
}

export function getExpectedPenaltyForPhase(
  phase: MondayAttendancePhase,
  latePenaltyKes: number,
  absencePenaltyKes: number
): {
  status: 'present' | 'late' | 'absent_cutoff';
  penaltyKes: number;
} {
  if (phase === 'open_on_time') {
    return { status: 'present', penaltyKes: 0 };
  }
  if (phase === 'late_window') {
    return { status: 'late', penaltyKes: Math.max(0, latePenaltyKes ?? 50) };
  }
  return { status: 'absent_cutoff', penaltyKes: Math.max(0, absencePenaltyKes ?? 100) };
}

export function getNormalizedChairDecision(rec: {
  chairDecision?: 'pending' | 'confirmed_present' | 'penalty_accepted' | 'waived';
  penaltyTxId?: string;
  penaltyKes?: number;
}): 'pending' | 'confirmed_present' | 'penalty_accepted' | 'waived' {
  if (rec.chairDecision) return rec.chairDecision;
  if (rec.penaltyTxId || (rec.penaltyKes ?? 0) > 0) return 'penalty_accepted';
  return 'pending';
}

export function buildMondayReminderIcs(portalUrl: string): string {
  // Next Monday (or today if Monday) at 9:10 PM EAT = 18:10:00Z
  const now = new Date(Date.now() + EAT_OFFSET_MS);
  const jsDay = now.getUTCDay();
  const daysToMon = jsDay === 1 ? 0 : jsDay === 0 ? 1 : 8 - jsDay;
  const target = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + daysToMon));
  const ymd = `${target.getUTCFullYear()}${pad2(target.getUTCMonth() + 1)}${pad2(
    target.getUTCDate()
  )}`;

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Success Allies//Monday Meeting Reminder//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:success-allies-monday-meeting@success-allies-2026-za.web.app`,
    `DTSTAMP:${ymd}T160000Z`,
    // 9:10 PM EAT = 18:10 UTC; 9:15 PM EAT = 18:15 UTC
    `DTSTART:${ymd}T181000Z`,
    `DTEND:${ymd}T181500Z`,
    'RRULE:FREQ=WEEKLY;BYDAY=MO',
    'SUMMARY:Success Allies Meeting (Register Present Before 9:10 PM EAT)',
    `DESCRIPTION:Log into Success Allies Portal (${portalUrl}) and register as Present before 9:10 PM EAT to avoid late penalty (KSh 50) or past 9:15 PM penalty (KSh 100).`,
    `URL:${portalUrl}`,
    // Alarm 1 at 7:00 PM EAT (130 minutes before 9:10 PM EAT)
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:Success Allies meeting tonight at 9:10 PM EAT — log into the portal and check in!',
    'TRIGGER:-PT130M',
    'END:VALARM',
    // Alarm 2 at 9:00 PM EAT (10 minutes before 9:10 PM EAT deadline)
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:10 minutes left to register as Present before 9:10 PM EAT!',
    'TRIGGER:-PT10M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.join('\r\n');
}

export function getGoogleCalendarReminderUrl(portalUrl: string): string {
  const now = new Date(Date.now() + EAT_OFFSET_MS);
  const jsDay = now.getUTCDay();
  const daysToMon = jsDay === 1 ? 0 : jsDay === 0 ? 1 : 8 - jsDay;
  const target = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + daysToMon));
  const ymd = `${target.getUTCFullYear()}${pad2(target.getUTCMonth() + 1)}${pad2(
    target.getUTCDate()
  )}`;
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: 'Success Allies Reminder: Meeting at 9:10 PM EAT',
    // 7:00 PM - 7:15 PM EAT reminder event (16:00Z - 16:15Z)
    dates: `${ymd}T160000Z/${ymd}T161500Z`,
    recur: 'RRULE:FREQ=WEEKLY;BYDAY=MO',
    details: `Reminder at 7:00 PM EAT: Tonight's Success Allies meeting starts at 9:10 PM EAT. Log into ${portalUrl} and register as Present before 9:10 PM EAT to avoid late penalty (9:10-9:15 PM) or KSh 100 cutoff penalty (past 9:15 PM EAT).`,
    location: portalUrl,
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export function getUpcomingMondayIsoDates(
  count: number = 4,
  nowMs: number = Date.now()
): string[] {
  const safeCount = Math.max(1, Math.min(12, Math.floor(count)));
  const eatDate = new Date(nowMs + EAT_OFFSET_MS);
  const year = eatDate.getUTCFullYear();
  const month = eatDate.getUTCMonth();
  const day = eatDate.getUTCDate();
  const jsDay = eatDate.getUTCDay(); // 0 = Sun, 1 = Mon ... 6 = Sat
  const daysToNextOrTodayMonday = jsDay === 1 ? 0 : jsDay === 0 ? 1 : 8 - jsDay;
  const firstMondayUtc = Date.UTC(year, month, day + daysToNextOrTodayMonday);

  const out: string[] = [];
  for (let i = 0; i < safeCount; i++) {
    const d = new Date(firstMondayUtc + i * 7 * 86400000);
    out.push(`${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`);
  }
  return out;
}

export function getGoogleCalendarWeeklyMeetUrl(params: {
  mondayIso?: string;
  meetingTitle?: string;
  portalUrl?: string;
}): string {
  const targetMonday =
    params.mondayIso && /^\d{4}-\d{2}-\d{2}$/.test(params.mondayIso)
      ? params.mondayIso
      : getUpcomingMondayIsoDates(1)[0];
  const ymd = targetMonday.replace(/-/g, '');
  const title = (params.meetingTitle || 'Success Allies Weekly Cooperative Meeting').trim();
  const portal = (params.portalUrl || 'https://success-allies-2026-za.web.app').trim();
  const query = new URLSearchParams({
    action: 'TEMPLATE',
    text: title,
    // 9:00 PM - 10:00 PM EAT = 18:00Z - 19:00Z
    dates: `${ymd}T180000Z/${ymd}T190000Z`,
    recur: 'RRULE:FREQ=WEEKLY;BYDAY=MO',
    ctz: 'Africa/Nairobi',
    crm: 'AVAILABLE',
    trp: 'true',
    details: `Weekly Monday Meeting (Room opens 9:00 PM EAT, Roll Call & Sound Alert at 9:10 PM EAT).\n\n1. Enable "Add Google Meet video conferencing" in this calendar event.\n2. Copy the generated https://meet.google.com/xxx-xxxx-xxx link and save it in the Success Allies Portal.\n3. Portal: ${portal}`,
    location: 'Google Meet',
  });
  return `https://calendar.google.com/calendar/render?${query.toString()}`;
}

export function normalizeGoogleMeetUrl(rawUrl?: string | null): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  if (/^https:\/\/meet\.google\.com\/[a-z0-9-]+/i.test(trimmed)) {
    return trimmed.slice(0, 200);
  }
  return '';
}

export function extractGoogleMeetUrlFromText(text?: string | null): string {
  if (!text) return '';
  const match = text.match(/(?:https?:\/\/)?meet\.google\.com\/([a-z0-9]+(?:-[a-z0-9]+)*(?:\?[^\s]*)?)/i);
  return match ? `https://meet.google.com/${match[1]}` : '';
}

export function parseAndNormalizeGoogleMeetInput(rawInput?: string | null): string {
  return (
    normalizeGoogleMeetUrl(rawInput) ||
    normalizeGoogleMeetUrl(extractGoogleMeetUrlFromText(rawInput))
  );
}

export type MeetingChimeVariant = 'prep_9pm' | 'alarm_910pm';

export interface PlayMeetingBellOptions {
  variant?: MeetingChimeVariant;
  repeatCount?: number;
  muted?: boolean;
}

export function playMeetingBellChime(options?: PlayMeetingBellOptions): boolean {
  if (typeof window === 'undefined') return false;
  if (options?.muted) return false;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const variant: MeetingChimeVariant = options?.variant || 'alarm_910pm';
    const repeats = Math.max(
      1,
      Math.min(3, Math.floor(options?.repeatCount ?? (variant === 'alarm_910pm' ? 2 : 1)))
    );

    const sequenceNotes =
      variant === 'prep_9pm'
        ? [392.0, 587.33] // G4 -> D5 calm 9:00 PM room-open chime
        : [523.25, 659.25, 783.99, 1046.5]; // C5 -> E5 -> G5 -> C6 resonant 9:10 PM meeting bell

    const noteSpacing = variant === 'prep_9pm' ? 0.18 : 0.13;
    const cycleSpacing = variant === 'prep_9pm' ? 0.85 : 1.05;
    const startBase = ctx.currentTime + 0.02;

    for (let r = 0; r < repeats; r++) {
      const cycleStart = startBase + r * cycleSpacing;
      sequenceNotes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const harmonic = ctx.createOscillator();
        const gain = ctx.createGain();
        const harmonicGain = ctx.createGain();

        const t0 = cycleStart + idx * noteSpacing;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t0);

        harmonic.type = 'triangle';
        harmonic.frequency.setValueAtTime(freq * 2, t0);

        gain.gain.setValueAtTime(0.001, t0);
        gain.gain.exponentialRampToValueAtTime(variant === 'alarm_910pm' ? 0.16 : 0.11, t0 + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.55);

        harmonicGain.gain.setValueAtTime(0.0005, t0);
        harmonicGain.gain.exponentialRampToValueAtTime(variant === 'alarm_910pm' ? 0.04 : 0.02, t0 + 0.02);
        harmonicGain.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.35);

        osc.connect(gain);
        harmonic.connect(harmonicGain);
        gain.connect(ctx.destination);
        harmonicGain.connect(ctx.destination);

        osc.start(t0);
        osc.stop(t0 + 0.58);
        harmonic.start(t0);
        harmonic.stop(t0 + 0.38);
      });
    }

    const totalMs = Math.ceil((repeats * cycleSpacing + 0.9) * 1000);
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, totalMs);
    return true;
  } catch {
    return false;
  }
}

export interface MondayScheduleStageItem {
  key: '7pm_prep' | '9pm_notice' | '905pm_final_call' | '910pm_sound_bell';
  timeLabel: string;
  label: string;
  detail: string;
  state: 'completed' | 'active' | 'upcoming';
}

export function getMondayMeetScheduleStages(clockState: NairobiClockState): MondayScheduleStageItem[] {
  const s = clockState.secondsOfDay;
  const mon = clockState.isMonday;
  const resolveState = (startSec: number, endSec: number): MondayScheduleStageItem['state'] => {
    if (!mon) return 'upcoming';
    if (s >= endSec) return 'completed';
    if (s >= startSec) return 'active';
    return 'upcoming';
  };

  return [
    {
      key: '7pm_prep',
      timeLabel: '7:00 PM EAT',
      label: 'Check-In Opens',
      detail: 'Portal attendance & apology submission open',
      state: resolveState(REMINDER_OPEN_SECONDS, NINE_PM_MEET_SECONDS),
    },
    {
      key: '9pm_notice',
      timeLabel: '9:00 PM EAT',
      label: 'Notice & Meet Link -> AllyMember',
      detail: 'Official pinned notice + AllyMember schedule pickup',
      state: resolveState(NINE_PM_MEET_SECONDS, FIVE_MIN_TO_START_SECONDS),
    },
    {
      key: '905pm_final_call',
      timeLabel: '9:05 PM EAT',
      label: '5-Min Final Call',
      detail: 'Final on-time reminder before 9:10 PM deadline',
      state: resolveState(FIVE_MIN_TO_START_SECONDS, PRESENT_DEADLINE_SECONDS),
    },
    {
      key: '910pm_sound_bell',
      timeLabel: '9:10 PM EAT',
      label: 'Sound Alert & Meeting Start',
      detail: 'AllyMember 9:10 PM EAT bell rings & session begins',
      state: resolveState(PRESENT_DEADLINE_SECONDS, CUTOFF_DEADLINE_SECONDS),
    },
  ];
}

export function buildAllyMemberMeetAlertUri(params: {
  mondayIso: string;
  meetLink: string;
  meetingTitle?: string;
  stage?: MeetingChimeVariant;
}): string {
  const qs = new URLSearchParams({
    mondayIso: params.mondayIso,
    meetLink: normalizeGoogleMeetUrl(params.meetLink) || params.meetLink.trim(),
    title: (params.meetingTitle || 'Success Allies Weekly Cooperative Meeting').trim(),
    noticeTime: '21:00_EAT',
    soundTime: '21:10_EAT',
    soundProfile: 'cooperative_bell_910pm',
    stage: params.stage || 'alarm_910pm',
  });
  return `allymember://meet-alert?${qs.toString()}`;
}

export function buildMondayMeetWhatsAppText(params: {
  mondayIso: string;
  meetingTitle?: string;
  meetLink?: string;
  portalUrl?: string;
  latePenaltyKes?: number;
  absencePenaltyKes?: number;
}): string {
  const portalUrl = (params.portalUrl || 'https://success-allies-2026-za.web.app').trim();
  const validMeet = normalizeGoogleMeetUrl(params.meetLink);
  const lateKes = params.latePenaltyKes ?? 50;
  const absenceKes = params.absencePenaltyKes ?? 100;
  return [
    `*SUCCESS ALLIES — MONDAY 9:00 PM EAT GOOGLE MEET NOTICE*`,
    `Date: *${params.mondayIso}*${params.meetingTitle ? ` · ${params.meetingTitle}` : ''}`,
    validMeet
      ? `Join Google Meet (9:00 PM EAT): ${validMeet}`
      : `Google Meet link will be shared inside the portal right before 9:00 PM EAT.`,
    `Please log into the portal and register as *Present* before *9:10 PM EAT* to avoid late fee (KSh ${lateKes}) or absence fee past *9:15 PM EAT* (KSh ${absenceKes}).`,
    `Portal Check-In: ${portalUrl}`,
  ].join('\n');
}

export type QuorumThresholdRule = 50 | 60 | 67;

export interface QuorumSummary {
  weekDate: string;
  totalMembers: number;
  presentOnTimeCount: number;
  lateAttendedCount: number;
  inSessionCount: number;
  apologyCount: number;
  absentCutoffCount: number;
  unmarkedCount: number;
  verifiedCount: number;
  pendingReviewCount: number;
  quorumPercent: QuorumThresholdRule;
  quorumRequiredCount: number;
  quorumMet: boolean;
  membersNeededForQuorum: number;
  attendanceRatePercent: number;
  quorumProgressPercent: number;
}

export type TimestampLike =
  | number
  | string
  | Date
  | { toMillis?: () => number; seconds?: number; nanoseconds?: number }
  | null
  | undefined;

export function extractTimestampMillis(ts: TimestampLike): number | null {
  if (ts === null || ts === undefined) return null;
  if (typeof ts === 'number') return Number.isFinite(ts) ? ts : null;
  if (ts instanceof Date) {
    const ms = ts.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof ts === 'string') {
    const trimmed = ts.trim();
    if (!trimmed) return null;
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof ts === 'object') {
    if (typeof ts.toMillis === 'function') {
      const ms = ts.toMillis();
      return Number.isFinite(ms) ? ms : null;
    }
    if (typeof ts.seconds === 'number' && Number.isFinite(ts.seconds)) {
      const ns = typeof ts.nanoseconds === 'number' && Number.isFinite(ts.nanoseconds) ? ts.nanoseconds : 0;
      return ts.seconds * 1000 + Math.floor(ns / 1_000_000);
    }
  }
  return null;
}

export function formatEatTimestampWithSeconds(ts: TimestampLike): string {
  const ms = extractTimestampMillis(ts);
  if (ms === null) return 'Not recorded';
  const eatDate = new Date(ms + EAT_OFFSET_MS);
  const ymd = `${eatDate.getUTCFullYear()}-${pad2(eatDate.getUTCMonth() + 1)}-${pad2(
    eatDate.getUTCDate()
  )}`;
  const h24 = eatDate.getUTCHours();
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  return `${ymd} · ${h12}:${pad2(eatDate.getUTCMinutes())}:${pad2(eatDate.getUTCSeconds())} ${ampm} EAT`;
}

export function formatEatTimeOnly(ts: TimestampLike): string {
  const ms = extractTimestampMillis(ts);
  if (ms === null) return '—';
  const eatDate = new Date(ms + EAT_OFFSET_MS);
  const h24 = eatDate.getUTCHours();
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  return `${h12}:${pad2(eatDate.getUTCMinutes())}:${pad2(eatDate.getUTCSeconds())} ${ampm} EAT`;
}

export function getRequiredQuorumCount(
  totalMembers: number,
  quorumPercent: QuorumThresholdRule = 50
): number {
  const safeTotal = Math.max(0, Math.floor(totalMembers));
  if (safeTotal === 0) return 0;
  if (quorumPercent === 50) {
    // Cooperative standard simple majority: strictly > 50% (e.g., 6 of 10, 6 of 11)
    return Math.floor(safeTotal / 2) + 1;
  }
  if (quorumPercent === 67) {
    return Math.ceil((safeTotal * 2) / 3);
  }
  return Math.ceil((safeTotal * quorumPercent) / 100);
}

export function calculateMondayQuorum(params: {
  approvedMembers: Array<{ uid: string }>;
  records: Array<{
    weekDate: string;
    memberUid: string;
    status: 'present' | 'late' | 'absent_cutoff' | 'absent_apology';
    chairDecision?: 'pending' | 'confirmed_present' | 'penalty_accepted' | 'waived';
    penaltyTxId?: string;
    penaltyKes?: number;
  }>;
  weekDate: string;
  quorumPercent?: QuorumThresholdRule;
}): QuorumSummary {
  const quorumPercent: QuorumThresholdRule = params.quorumPercent ?? 50;
  const seenUids = new Set<string>();
  const uniqueMembers: Array<{ uid: string }> = [];
  for (const m of params.approvedMembers) {
    if (m.uid && !seenUids.has(m.uid)) {
      seenUids.add(m.uid);
      uniqueMembers.push(m);
    }
  }

  const weekMap = new Map<string, (typeof params.records)[number]>();
  for (const rec of params.records) {
    if (rec.weekDate === params.weekDate && rec.memberUid) {
      weekMap.set(rec.memberUid, rec);
    }
  }

  let presentOnTimeCount = 0;
  let lateAttendedCount = 0;
  let apologyCount = 0;
  let absentCutoffCount = 0;
  let unmarkedCount = 0;
  let verifiedCount = 0;
  let pendingReviewCount = 0;

  for (const member of uniqueMembers) {
    const rec = weekMap.get(member.uid);
    if (!rec) {
      unmarkedCount += 1;
      continue;
    }
    const decision = getNormalizedChairDecision(rec);
    if (decision === 'pending') {
      pendingReviewCount += 1;
    } else {
      verifiedCount += 1;
    }

    if (decision === 'confirmed_present' || rec.status === 'present') {
      presentOnTimeCount += 1;
    } else if (rec.status === 'late') {
      lateAttendedCount += 1;
    } else if (rec.status === 'absent_apology') {
      apologyCount += 1;
    } else {
      absentCutoffCount += 1;
    }
  }

  const totalMembers = uniqueMembers.length;
  const inSessionCount = presentOnTimeCount + lateAttendedCount;
  const quorumRequiredCount = getRequiredQuorumCount(totalMembers, quorumPercent);
  const quorumMet = totalMembers > 0 && inSessionCount >= quorumRequiredCount;
  const membersNeededForQuorum = Math.max(0, quorumRequiredCount - inSessionCount);
  const attendanceRatePercent =
    totalMembers > 0 ? Math.round((inSessionCount / totalMembers) * 100) : 0;
  const quorumProgressPercent =
    quorumRequiredCount > 0
      ? Math.min(100, Math.round((inSessionCount / quorumRequiredCount) * 100))
      : 0;

  return {
    weekDate: params.weekDate,
    totalMembers,
    presentOnTimeCount,
    lateAttendedCount,
    inSessionCount,
    apologyCount,
    absentCutoffCount,
    unmarkedCount,
    verifiedCount,
    pendingReviewCount,
    quorumPercent,
    quorumRequiredCount,
    quorumMet,
    membersNeededForQuorum,
    attendanceRatePercent,
    quorumProgressPercent,
  };
}

export function classifyMarkTimestampStatus(params: {
  nowMs?: number;
  targetWeekDate: string;
  latePenaltyKes: number;
  absencePenaltyKes: number;
}): {
  recommendedStatus: 'present' | 'late' | 'absent_cutoff';
  proposedPenaltyKes: number;
  windowLabel: string;
  isLiveMondaySession: boolean;
} {
  const clock = getNairobiClockState(params.nowMs ?? Date.now());
  if (clock.isMonday && params.targetWeekDate === clock.isoDate) {
    if (clock.phase === 'late_window') {
      return {
        recommendedStatus: 'late',
        proposedPenaltyKes: Math.max(0, params.latePenaltyKes ?? 50),
        windowLabel: 'Late Window (9:10–9:15 PM EAT)',
        isLiveMondaySession: true,
      };
    }
    if (clock.phase === 'past_cutoff') {
      return {
        recommendedStatus: 'absent_cutoff',
        proposedPenaltyKes: Math.max(0, params.absencePenaltyKes ?? 100),
        windowLabel: 'Past 9:15 PM EAT Cutoff',
        isLiveMondaySession: true,
      };
    }
    return {
      recommendedStatus: 'present',
      proposedPenaltyKes: 0,
      windowLabel:
        clock.phase === 'before_reminder'
          ? 'Pre-Session Roll Call (Before 7:00 PM EAT)'
          : 'On-Time Window (Before 9:10 PM EAT)',
      isLiveMondaySession: true,
    };
  }

  if (params.targetWeekDate < clock.isoDate) {
    return {
      recommendedStatus: 'present',
      proposedPenaltyKes: 0,
      windowLabel: 'Historical Monday Roll Call',
      isLiveMondaySession: false,
    };
  }

  return {
    recommendedStatus: 'present',
    proposedPenaltyKes: 0,
    windowLabel: 'Scheduled Monday Session',
    isLiveMondaySession: false,
  };
}

export function getMondaySessionDates(params: {
  currentMondayIso: string;
  meetings?: Array<{ date?: string }>;
  attendanceRecords?: Array<{ weekDate?: string }>;
  meetingResponses?: Array<{ meetingDate?: string }>;
}): string[] {
  const set = new Set<string>();
  if (/^20\d{2}-\d{2}-\d{2}$/.test(params.currentMondayIso)) {
    set.add(params.currentMondayIso);
  }
  for (const m of params.meetings || []) {
    if (m.date && /^20\d{2}-\d{2}-\d{2}$/.test(m.date)) set.add(m.date);
  }
  for (const r of params.attendanceRecords || []) {
    if (r.weekDate && /^20\d{2}-\d{2}-\d{2}$/.test(r.weekDate)) set.add(r.weekDate);
  }
  for (const r of params.meetingResponses || []) {
    if (r.meetingDate && /^20\d{2}-\d{2}-\d{2}$/.test(r.meetingDate)) set.add(r.meetingDate);
  }
  return Array.from(set).sort((a, b) => b.localeCompare(a));
}

function escapeCsvCell(value: string | number): string {
  const raw = String(value ?? '');
  const trimmedStart = raw.replace(/^[\t\r\n ]+/, '');
  const safe = /^[=+\-@]/.test(trimmedStart) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildAttendanceRollCallCsv(params: {
  weekDate: string;
  quorum: QuorumSummary;
  rows: Array<{
    memberName: string;
    memberCode: string;
    statusLabel: string;
    chairDecisionLabel: string;
    checkedInEat: string;
    updatedEat: string;
    recordedByLabel: string;
    notes: string;
  }>;
}): string {
  const headers = [
    'Session Date',
    'Member Name',
    'Member Code',
    'Attendance Status',
    'Chairperson Verification',
    'Check-In Timestamp (EAT)',
    'Last Updated (EAT)',
    'Recorded Source',
    'Notes',
    'Quorum Summary',
  ];
  const quorumSummaryCell = `${params.quorum.inSessionCount}/${params.quorum.totalMembers} In Session (${params.quorum.quorumMet ? 'QUORUM MET' : `Need ${params.quorum.membersNeededForQuorum} more`}, Req ${params.quorum.quorumRequiredCount})`;
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of params.rows) {
    lines.push(
      [
        params.weekDate,
        row.memberName,
        row.memberCode,
        row.statusLabel,
        row.chairDecisionLabel,
        row.checkedInEat,
        row.updatedEat,
        row.recordedByLabel,
        row.notes,
        quorumSummaryCell,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return lines.join('\r\n');
}

export function buildQuorumSummaryText(params: {
  quorum: QuorumSummary;
  presentNames: string[];
  lateNames: string[];
  apologyNames: string[];
}): string {
  const q = params.quorum;
  const statusWord = q.quorumMet
    ? `QUORUM MET (${q.inSessionCount}/${q.totalMembers}, ${q.attendanceRatePercent}%)`
    : `QUORUM NOT YET MET (${q.inSessionCount}/${q.totalMembers}, need ${q.membersNeededForQuorum} more for ${q.quorumRequiredCount})`;
  return [
    `*SUCCESS ALLIES — MONDAY SESSION QUORUM REPORT (${q.weekDate})*`,
    `Status: *${statusWord}*`,
    `Threshold Rule: >= ${q.quorumRequiredCount} members (${q.quorumPercent === 50 ? 'Simple Majority >50%' : `${q.quorumPercent}%`})`,
    `Breakdown: ${q.presentOnTimeCount} On-Time · ${q.lateAttendedCount} Late · ${q.apologyCount} Apology · ${q.absentCutoffCount} Cutoff/Absent · ${q.unmarkedCount} Unmarked`,
    params.presentNames.length > 0 ? `Present: ${params.presentNames.join(', ')}` : 'Present: None yet',
    params.lateNames.length > 0 ? `Late: ${params.lateNames.join(', ')}` : null,
    params.apologyNames.length > 0 ? `Apologies: ${params.apologyNames.join(', ')}` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

