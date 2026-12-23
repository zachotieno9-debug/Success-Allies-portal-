import type { MeetingRecord } from '../types/portal';
import { GOOGLE_MEET_NEW_URL } from './attendanceSchedule';

export interface Approved2027MeetingSlot {
  meetingNumber: string;
  sequenceNumber: number;
  date: string; // YYYY-MM-DD (Monday)
  title: string;
  notificationEatTime: string; // 07:00 AM EAT
  startEatTime: string; // 21:00 EAT
  checkInOpenEatTime: string; // 19:00 EAT
  cutoffEatTime: string; // 21:15 EAT
  isYearEndSpecial: boolean;
  defaultAgenda: string;
}

const FIRST_2027_MEETING_UTC = Date.UTC(2027, 0, 4); // Monday, 2027-01-04
const YEAR_END_SPECIAL_DATE = '2027-12-27';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatUtcIsoDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function generate2027ApprovedSchedule(): Approved2027MeetingSlot[] {
  const slots: Approved2027MeetingSlot[] = [];

  // 26 fortnightly Mondays: 2027-01-04 every 14 days through 2027-12-20
  for (let i = 0; i < 26; i++) {
    const seq = i + 1;
    const isoDate = formatUtcIsoDate(FIRST_2027_MEETING_UTC + i * 14 * 86400000);
    const numStr = `SA-2027-${pad2(seq)}`;
    slots.push({
      meetingNumber: numStr,
      sequenceNumber: seq,
      date: isoDate,
      title: `Fortnightly Cooperative Meeting #${seq}`,
      notificationEatTime: '07:00 AM EAT',
      startEatTime: '21:00 EAT',
      checkInOpenEatTime: '19:00 EAT',
      cutoffEatTime: '21:15 EAT',
      isYearEndSpecial: false,
      defaultAgenda: [
        '1. Opening Prayer & Attendance Roll Call',
        '2. Confirmation of Previous Minutes & Matters Arising',
        '3. Financial Report: Weekly Contributions (25% Growth / 75% Savings) & M-Shwari Verification',
        '4. Member Welfare, Loan Preparation (Post-26 Oct 2027 Anniversary) & Any Other Business',
        '5. Closing Prayer & Next Fortnightly Meeting Date Confirmation',
      ].join('\n'),
    });
  }

  // Meeting #27 special exception: Monday, 2027-12-27 Annual Year-End Review
  slots.push({
    meetingNumber: 'SA-2027-27',
    sequenceNumber: 27,
    date: YEAR_END_SPECIAL_DATE,
    title: 'Annual Year-End Review & 2028 Planning Meeting',
    notificationEatTime: '07:00 AM EAT',
    startEatTime: '21:00 EAT',
    checkInOpenEatTime: '19:00 EAT',
    cutoffEatTime: '21:15 EAT',
    isYearEndSpecial: true,
    defaultAgenda: [
      '1. Opening Prayer & Year-End Attendance Roll Call',
      '2. Full-Year 2027 Financial Statement & M-Shwari Reconciliation Review',
      '3. First-Quarter Loan Performance Review (Post-26 Oct 2027 Anniversary)',
      '4. Approval of 2028 Cooperative Calendar & Policy Amendments',
      '5. Closing Prayer & Year-End Adjournment',
    ].join('\n'),
  });

  return slots;
}

export const APPROVED_2027_MEETINGS: Approved2027MeetingSlot[] = generate2027ApprovedSchedule();

const APPROVED_2027_DATE_SET = new Set(APPROVED_2027_MEETINGS.map((m) => m.date));

export function isApproved2027MeetingDate(isoDate: string): boolean {
  return APPROVED_2027_DATE_SET.has((isoDate || '').slice(0, 10));
}

/**
 * Determines whether a given Monday (YYYY-MM-DD in EAT) is an active meeting Monday.
 * - During 2027: True for the 27 approved fortnightly dates (including 2027-12-27 special review),
 *   OR if an official scheduled meeting explicitly exists in Firestore `meetings` for that date.
 * - Off-week Mondays without an explicit Firestore meeting return false so reminders, alarms,
 *   and cutoff penalties are cleanly suppressed.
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

  if (normalized.startsWith('2027-')) {
    return APPROVED_2027_DATE_SET.has(normalized);
  }

  return true;
}

export function getNextApproved2027Meeting(fromIsoDate: string): Approved2027MeetingSlot | null {
  const normalized = (fromIsoDate || '').slice(0, 10);
  return APPROVED_2027_MEETINGS.find((m) => m.date >= normalized) || null;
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
    'PRODID:-//Success Allies//2027 Fortnightly Meetings//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    'UID:success-allies-2027-fortnightly@success-allies-2026-za.web.app',
    'DTSTAMP:20270104T040000Z',
    // 21:00 EAT = 18:00 UTC; 22:00 EAT = 19:00 UTC
    'DTSTART:20270104T180000Z',
    'DTEND:20270104T190000Z',
    'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO;UNTIL=20271220T235959Z',
    'SUMMARY:Success Allies Fortnightly Meeting (21:00 EAT)',
    `DESCRIPTION:Success Allies Approved 2027 Fortnightly Monday Meeting at 9:00 PM (21:00 EAT). 7:00 AM EAT agenda notice & 7:00 PM EAT check-in opens. Connect/Meet: ${meet} · Portal: ${portal}`,
    `URL:${portal}`,
    // 7:00 AM EAT morning agenda alarm (14 hours before 21:00 EAT)
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:7:00 AM EAT: Success Allies fortnightly meeting tonight at 21:00 EAT. Review agenda on portal.',
    'TRIGGER:-PT14H',
    'END:VALARM',
    // 7:00 PM EAT check-in alarm (2 hours before 21:00 EAT)
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:7:00 PM EAT: Attendance check-in is now open for tonight 21:00 EAT meeting.',
    'TRIGGER:-PT2H',
    'END:VALARM',
    'END:VEVENT',
    // Special Dec 27 Annual Year-End Review
    'BEGIN:VEVENT',
    'UID:success-allies-2027-annual-review@success-allies-2026-za.web.app',
    'DTSTAMP:20271227T040000Z',
    'DTSTART:20271227T180000Z',
    'DTEND:20271227T190000Z',
    'SUMMARY:Success Allies Annual Year-End Review Meeting (21:00 EAT)',
    `DESCRIPTION:Special 27th Meeting of 2027: Annual Year-End Review & 2028 Planning at 21:00 EAT. Portal: ${portal}`,
    `URL:${portal}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}
