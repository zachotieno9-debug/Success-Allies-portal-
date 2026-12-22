import type {
  AttendanceCheckInRecord,
  DirectoryMember,
  MeetingRecord,
  MeetingResponseRecord,
  MinutesRecord,
} from '../types/portal';
import { getNormalizedChairDecision } from './attendanceSchedule';

/**
 * Generates the next sequential meeting / minutes reference code (e.g. SA-MTG-006
 * or continuing SA-MTG-HIST-007 if the latest custom sequence >= 5 uses SA-MTG-HIST-)
 * by inspecting all existing meetingNumber suffixes across meetings and minutes.
 */
export function generateNextMeetingCode(
  meetings: Array<Pick<MeetingRecord, 'meetingNumber'>>,
  minutes: Array<Pick<MinutesRecord, 'meetingNumber'>> = [],
  prefix?: string
): string {
  let maxNum = 0;
  let maxCode = '';
  const allCodes = [
    ...meetings.map((m) => m.meetingNumber || ''),
    ...minutes.map((m) => m.meetingNumber || ''),
  ];
  for (const raw of allCodes) {
    const trimmed = raw.trim();
    const match = trimmed.match(/(\d+)$/);
    if (match) {
      const n = parseInt(match[1], 10);
      if (Number.isFinite(n) && n > maxNum) {
        maxNum = n;
        maxCode = trimmed.toUpperCase();
      }
    }
  }
  const resolvedPrefix =
    prefix ||
    (maxNum >= 5 && maxCode.startsWith('SA-MTG-HIST-') ? 'SA-MTG-HIST' : 'SA-MTG');
  return `${resolvedPrefix}-${String(maxNum + 1).padStart(3, '0')}`;
}

export interface DerivedAttendanceRoster {
  presentNames: string[];
  presentUids: string[];
  apologyNames: string[];
  absentNames: string[];
  lateNames: string[];
  presentText: string;
  absentApologiesText: string;
  presentCount: number;
  absentCount: number;
  matchedRecordsCount: number;
  rollCallSummary: string;
}

export function deriveAttendanceRosterForDate(
  targetDate: string,
  approvedMembers: DirectoryMember[],
  attendanceRecords: AttendanceCheckInRecord[],
  meetingResponses: MeetingResponseRecord[] = [],
  fallbackApologiesNote = ''
): DerivedAttendanceRoster {
  const byUid = new Map<string, AttendanceCheckInRecord>();
  for (const rec of attendanceRecords) {
    if (rec.weekDate === targetDate) {
      byUid.set(rec.memberUid, rec);
    }
  }
  const rsvpApologyByUid = new Map<string, string>();
  for (const rsvp of meetingResponses) {
    if (rsvp.meetingDate === targetDate && rsvp.responseStatus === 'apology') {
      rsvpApologyByUid.set(rsvp.memberUid, rsvp.apologyReason || 'Apology submitted');
    }
  }

  const presentNames: string[] = [];
  const presentUids: string[] = [];
  const apologyNames: string[] = [];
  const absentNames: string[] = [];
  const lateNames: string[] = [];

  for (const member of approvedMembers) {
    const rec = byUid.get(member.uid);
    const decision = rec ? getNormalizedChairDecision(rec) : null;
    if (
      rec &&
      (rec.status === 'present' || rec.status === 'late' || decision === 'confirmed_present')
    ) {
      const isLate = rec.status === 'late' && decision !== 'confirmed_present';
      presentNames.push(isLate ? `${member.displayName} (Late)` : member.displayName);
      presentUids.push(member.uid);
      if (isLate) lateNames.push(member.displayName);
    } else if (rec?.status === 'absent_apology' || rsvpApologyByUid.has(member.uid)) {
      const reason = rec?.notes || rsvpApologyByUid.get(member.uid) || 'Apology';
      apologyNames.push(`${member.displayName} (${reason})`);
    } else {
      absentNames.push(member.displayName);
    }
  }

  const cleanFallback = fallbackApologiesNote.trim();
  const absentSections: string[] = [];
  if (apologyNames.length > 0) absentSections.push(`Absent with Apology: ${apologyNames.join('; ')}`);
  if (absentNames.length > 0) absentSections.push(`Absent (Did Not Attend): ${absentNames.join(', ')}`);
  const absentText =
    absentSections.length > 0 ? absentSections.join(' | ') : 'None (All approved members attended)';
  const absentApologiesText =
    cleanFallback && byUid.size === 0 && rsvpApologyByUid.size === 0 ? cleanFallback : absentText;

  const summaryParts: string[] = [];
  if (presentNames.length > 0) summaryParts.push(`Present: ${presentNames.join(', ')}`);
  if (lateNames.length > 0) summaryParts.push(`Late: ${lateNames.join(', ')}`);
  if (apologyNames.length > 0) summaryParts.push(`Absent with Apology: ${apologyNames.join('; ')}`);
  if (absentNames.length > 0) summaryParts.push(`Absent (Did Not Attend): ${absentNames.join(', ')}`);

  return {
    presentNames,
    presentUids,
    apologyNames,
    absentNames,
    lateNames,
    presentText: presentNames.join(', ').slice(0, 600),
    absentApologiesText: absentApologiesText.slice(0, 400),
    presentCount: presentNames.length,
    absentCount: absentNames.length + apologyNames.length,
    matchedRecordsCount: byUid.size + rsvpApologyByUid.size,
    rollCallSummary: summaryParts.join(' | ').slice(0, 500),
  };
}

export interface MinutesDraftInput {
  meetingNumber: string;
  meetingTitle: string;
  meetingDate: string;
  meetingTime: string;
  venue: string;
  attendeesList: string;
  apologiesList: string;
  openingPrayerBy: string;
  agendaItems: string;
  discussionNotes: string;
  resolutions: string;
  aob: string;
  closingNote: string;
  closingPrayerBy: string;
  authoredByName: string;
}

/**
 * Generates formal cooperative minutes strictly from the facts entered.
 * Never fabricates missing attendees, dates, amounts, or resolutions.
 */
export function formatFormalMinutes(input: MinutesDraftInput): string {
  const lines: string[] = [];

  lines.push('SUCCESS ALLIES — OFFICIAL MEETING MINUTES');
  lines.push('='.repeat(48));
  lines.push(`Meeting Reference: ${input.meetingNumber.trim() || '[Not specified]'}`);
  lines.push(`Title: ${input.meetingTitle.trim() || '[Not specified]'}`);
  lines.push(`Date: ${input.meetingDate.trim() || '[Not specified]'}`);
  lines.push(`Time (Africa/Nairobi): ${input.meetingTime.trim() || '[Not specified]'}`);
  lines.push(`Venue / Platform: ${input.venue.trim() || '[Not specified]'}`);
  lines.push('');

  lines.push('1. ATTENDANCE');
  lines.push(`Members Present: ${input.attendeesList.trim() || 'None recorded'}`);
  lines.push(`Apologies Received: ${input.apologiesList.trim() || 'None recorded'}`);
  lines.push('');

  lines.push('2. OPENING & PRAYER');
  lines.push(
    input.openingPrayerBy.trim()
      ? `The meeting was opened with prayer led by ${input.openingPrayerBy.trim()}.`
      : 'Opening prayer leader not recorded.'
  );
  lines.push('');

  lines.push('3. AGENDA');
  lines.push(input.agendaItems.trim() || 'No agenda items recorded.');
  lines.push('');

  lines.push('4. DELIBERATIONS & DISCUSSION NOTES');
  lines.push(input.discussionNotes.trim() || 'No discussion notes recorded.');
  lines.push('');

  lines.push('5. RESOLUTIONS & ACTION ITEMS');
  lines.push(input.resolutions.trim() || 'No formal resolutions recorded.');
  lines.push('');

  lines.push('6. ANY OTHER BUSINESS (AOB)');
  lines.push(input.aob.trim() || 'None recorded.');
  lines.push('');

  lines.push('7. CLOSING');
  lines.push(input.closingNote.trim() || 'Meeting adjourned.');
  lines.push(
    input.closingPrayerBy.trim()
      ? `Closing prayer led by ${input.closingPrayerBy.trim()}.`
      : 'Closing prayer leader not recorded.'
  );
  lines.push('');
  lines.push(`Prepared by (Secretary): ${input.authoredByName.trim() || '[Secretary]'}`);

  return lines.join('\n').slice(0, 8000);
}

export function getMinutesStatusLabel(status: MinutesRecord['status']): string {
  switch (status) {
    case 'draft':
      return 'Draft (Secretary Only)';
    case 'submitted':
      return 'Pending Chairperson Approval';
    case 'approved':
      return 'Approved & Published';
    case 'rejected':
      return 'Returned for Revision';
    case 'archived':
      return 'Archived';
    default:
      return status;
  }
}

export const SAMPLE_HISTORICAL_MEETING_TEMPLATES: Array<
  Omit<MinutesDraftInput, 'authoredByName'>
> = [
  {
    meetingNumber: 'SA-MTG-001',
    meetingTitle: 'Sample Founding & Rules Alignment Meeting (Test Record)',
    meetingDate: '2026-01-05',
    meetingTime: '8:00 PM EAT',
    venue: 'Online Voice Call (Sample Test)',
    attendeesList: 'David Oliver, John Okise, Zacheus Okoth, Raymax',
    apologiesList: 'None',
    openingPrayerBy: 'David Oliver',
    agendaItems: '1. Group name confirmation\n2. Weekly contribution structure\n3. Temporary savings storage',
    discussionNotes:
      'Sample test notes: Members reviewed weekly contribution of KSh 200 split 25% (KSh 50) to Group Growth and 75% (KSh 150) to Individual Savings. Temporary M-Shwari holding arrangement noted.',
    resolutions:
      'Sample resolution: Adopt KSh 200 weekly contributions and Monday meeting schedule with configurable meeting time.',
    aob: 'Sample note: Prepare digital record-keeping template.',
    closingNote: 'Sample meeting adjourned at 9:05 PM EAT.',
    closingPrayerBy: 'Zacheus Okoth',
  },
  {
    meetingNumber: 'SA-MTG-002',
    meetingTitle: 'Sample Attendance & Loan Eligibility Review (Test Record)',
    meetingDate: '2026-01-12',
    meetingTime: '8:15 PM EAT',
    venue: 'Online Voice Call (Sample Test)',
    attendeesList: 'David Oliver, John Okise, Zacheus Okoth, Raymax',
    apologiesList: 'None',
    openingPrayerBy: 'Raymax',
    agendaItems: '1. Attendance penalties\n2. One-year loan eligibility rule',
    discussionNotes:
      'Sample test notes: Reviewed KSh 100 penalty for absence without apology and KSh 50 for late attendance. Confirmed one-year group operation requirement prior to loan eligibility.',
    resolutions:
      'Sample resolution: Loan interest rate to remain unfixed pending formal group consensus.',
    aob: 'None recorded.',
    closingNote: 'Sample meeting adjourned at 9:00 PM EAT.',
    closingPrayerBy: 'John Okise',
  },
];

export function formatWhatsAppMinutes(minute: Pick<
  MinutesRecord,
  | 'meetingNumber'
  | 'meetingTitle'
  | 'meetingDate'
  | 'meetingTime'
  | 'venue'
  | 'attendeesList'
  | 'apologiesList'
  | 'openingPrayerBy'
  | 'agendaItems'
  | 'discussionNotes'
  | 'resolutions'
  | 'aob'
  | 'closingNote'
  | 'closingPrayerBy'
  | 'authoredByName'
  | 'approvedByName'
>): string {
  return [
    `*MINUTES OF THE SUCCESS ALLIES MEETING*`,
    `*Ref:* ${minute.meetingNumber} · ${minute.meetingTitle}`,
    `*Date:* ${minute.meetingDate}`,
    `*Time:* ${minute.meetingTime} (Africa/Nairobi)`,
    `*Venue:* ${minute.venue}`,
    ``,
    `*Present:* ${minute.attendeesList || 'None recorded'}`,
    `*Apologies:* ${minute.apologiesList || 'None recorded'}`,
    ``,
    `*1. Opening*`,
    minute.openingPrayerBy
      ? `Opened with prayer led by ${minute.openingPrayerBy}.`
      : 'Opening prayer leader not recorded.',
    ``,
    `*2. Agenda*`,
    minute.agendaItems || '-',
    ``,
    `*3. Discussions*`,
    minute.discussionNotes || '-',
    ``,
    `*4. Resolutions*`,
    minute.resolutions || '-',
    ``,
    `*5. Any Other Business (AOB)*`,
    minute.aob || 'None recorded.',
    ``,
    `*6. Closing*`,
    minute.closingNote || 'Meeting closed.',
    minute.closingPrayerBy ? `Closing prayer by ${minute.closingPrayerBy}.` : '',
    ``,
    `Prepared by: ${minute.authoredByName || 'Secretary'}`,
    `Confirmed by: ${minute.approvedByName || 'Pending Chairperson approval'}`,
  ]
    .filter((line) => line !== null && line !== undefined)
    .join('\n')
    .trim();
}

export const HISTORICAL_RECORD_CAUTIONS: string[] = [
  'Member spelling check: historical records alternate between "Raymax" and "Ray Max" — confirm official spelling with Secretary.',
  'Name spelling note: inaugural minutes spell "SUCCESS ALIES"; current official name and logo use "SUCCESS ALLIES".',
  '16 November minutes discrepancy: two versions differ on one late-penalty sentence; both require formal reconciliation rather than silent editing.',
  '23 November SIM & M-Shwari note: minutes state Treasurer will register a new SIM; do not assume account numbers are verified automatically.',
];

