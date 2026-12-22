import {
  collection,
  doc,
  getDoc,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  SCHEMA_LIMITS,
  type MeetingRecord,
  type MinutesRecord,
  type UserAccount,
} from '../types/portal';

export interface HistoricalArchiveEntry {
  meetingDocId: string;
  minuteDocId: string;
  meeting: Omit<MeetingRecord, 'id' | 'createdByUid' | 'createdAt' | 'updatedAt'>;
  minute: Omit<
    MinutesRecord,
    | 'id'
    | 'meetingId'
    | 'authoredByUid'
    | 'authoredByName'
    | 'approvedByUid'
    | 'approvedByName'
    | 'createdAt'
    | 'updatedAt'
  >;
}

function clamp(val: string, max: number): string {
  return val.trim().slice(0, max);
}

/**
 * Exact historical Oct–Nov 2026 Success Allies minutes supplied by the Secretary.
 * Preserves original wording, dates, spelling notes ("SUCCESS ALIES" on Oct 26,
 * "Raymax"/"Ray Max" variations), blank confirmation lines, and the missing
 * Chairperson confirmation line on Nov 23.
 *
 * Security rule compliance: all records import as status: 'submitted' with empty
 * approvedByUid/approvedByName so only the Chairperson can click Approve & Publish.
 */
export const HISTORICAL_OCT_NOV_2026_ARCHIVE: HistoricalArchiveEntry[] = [
  {
    meetingDocId: 'hist_2026_10_26',
    minuteDocId: 'min_hist_2026_10_26',
    meeting: {
      meetingNumber: 'SA-MTG-HIST-001',
      title: 'Inaugural / First Meeting of Success Allies',
      date: '2026-10-26',
      time: '09:30 p.m. - 11:30 p.m.',
      venue: 'Google Meet (Virtual)',
      status: 'completed',
      chairpersonName: 'David Oliver',
      secretaryName: 'Zacheus Okoth',
      openingPrayerBy: 'Zacheus Okoth',
      closingPrayerBy: 'Raymax',
      agenda:
        'Purpose of the group; Naming of the group; Election of leaders; Weekly contributions; Savings disbursement; Emergency loans; Meeting schedule; Next meeting agenda.',
      attendeesCount: 4,
      apologiesNote: 'All members were present. No apologies were recorded.',
    },
    minute: {
      meetingNumber: 'SA-MTG-HIST-001',
      meetingTitle: 'Minutes of the First Meeting of Success Allies',
      meetingDate: '2026-10-26',
      meetingTime: '09:30 p.m. - 11:30 p.m.',
      venue: 'Google Meet (Virtual)',
      attendeesList:
        '1. David Oliver - Chairman, 2. John Okise - Treasurer, 3. Zacheus Okoth - Secretary, 4. Raymax - Member',
      apologiesList: 'None recorded (All members were present).',
      openingPrayerBy: 'Zacheus Okoth',
      agendaItems:
        'Purpose of the Group; Naming of the Group; Election of Leaders; Weekly Contributions; Savings Disbursement; Emergency Loans; Meeting Schedule; Next Meeting.',
      discussionNotes: [
        '4. PURPOSE OF THE GROUP: Members discussed and agreed that the group was formed to help members (friends from high school) deal with financial challenges faced as young persons and to strengthen unity among them.',
        '5. NAMING OF THE GROUP: After discussion, members unanimously agreed that the name of the group shall be SUCCESS ALIES.',
        '6. ELECTION OF LEADERS: Chairman: David Oliver (The position of Chairman may rotate among members in future if agreed); Treasurer: John Okise; Secretary: Zacheus Okoth; Member: Raymax.',
        '7. WEEKLY CONTRIBUTIONS: Each member shall contribute Ksh 200 per week. Allocation: 25% shall be allocated to group growth; 75% shall be allocated to savings.',
        '8. SAVINGS DISBURSEMENT: Savings shall be disbursed to individual members based on the amount each member has saved on a weekly basis.',
        '9. EMERGENCY LOANS: In cases of personal challenges including health issues and other emergencies, a member may take a loan from the group, repaid later with interest directed towards group growth.',
        '10. MEETING SCHEDULE: Regular meetings shall be held every Monday from 09:30 p.m. to 10:30 p.m. via Google Meet or any other platform as may be agreed upon.',
      ].join('\n'),
      resolutions: [
        'Group named SUCCESS ALIES in inaugural minutes (later styled Success Allies).',
        'Weekly contribution set at Ksh 200 (25% Group Growth, 75% Individual Savings).',
        'Emergency loans permitted with interest directed to group growth.',
        'Regular Monday meetings initially set 09:30 p.m. to 10:30 p.m. via Google Meet.',
        'Next meeting scheduled for Monday, 2nd November 2026 at 09:30 p.m. on Google Meet (Main Agenda: Terms and Conditions).',
      ].join('\n'),
      aob: 'Prepared by Zacheus Okoth (Secretary, 26th October 2026). Source confirmation block lists David Oliver (Chairman) with blank Signature: __________________ and Date of Confirmation: ______________.',
      closingNote:
        'Closed at 11:30 p.m. with prayer by Raymax. Confirmation signature and date remain blank in source.',
      closingPrayerBy: 'Raymax',
      formattedDocument: [
        'MINUTES OF THE FIRST MEETING OF SUCCESS ALLIES',
        'Date: Monday, 26th October 2026 | Time: 09:30 p.m. - 11:30 p.m. | Venue: Google Meet (Virtual) | Type: Inaugural / First Meeting',
        'Attendance: All members present. No apologies recorded.',
        '1. David Oliver - Chairman | 2. John Okise - Treasurer | 3. Zacheus Okoth - Secretary | 4. Raymax - Member',
        '3. Opening: Called to order at 09:30 p.m.; prayer by Secretary Zacheus Okoth.',
        '4. Purpose: Help members (friends from high school) handle financial challenges and strengthen unity.',
        '5. Naming of the Group: Unanimously agreed that the name of the group shall be SUCCESS ALIES.',
        '6. Election of Leaders: Chairman: David Oliver (may rotate in future if agreed); Treasurer: John Okise; Secretary: Zacheus Okoth; Member: Raymax.',
        '7. Weekly Contributions: Ksh 200 per week — 25% group growth, 75% savings.',
        '8. Savings Disbursement: Disbursed to individual members based on weekly amount saved.',
        '9. Emergency Loans: Permitted for personal challenges/health emergencies, repaid with interest directed to group growth.',
        '10. Meeting Schedule: Every Monday 09:30 p.m. to 10:30 p.m. via Google Meet.',
        '11. Next Meeting: Monday, 2nd November 2026 at 09:30 p.m. via Google Meet — Terms and Conditions.',
        '12. Closing: Closed at 11:30 p.m. with prayer by Raymax.',
        'MINUTES PREPARED BY: Zacheus Okoth (Secretary), Date: 26th October 2026',
        'CONFIRMED BY: David Oliver (Chairman) | Signature: __________________ | Date of Confirmation: ______________',
      ].join('\n'),
      status: 'submitted',
      rejectionReason: '',
    },
  },
  {
    meetingDocId: 'hist_2026_11_02',
    minuteDocId: 'min_hist_2026_11_02',
    meeting: {
      meetingNumber: 'SA-MTG-HIST-002',
      title: '2nd Meeting of Success Allies — Terms and Conditions',
      date: '2026-11-02',
      time: '9:30 PM - 10:57 PM',
      venue: 'Visual via Google Meet (Virtual)',
      status: 'completed',
      chairpersonName: 'David Oliver',
      secretaryName: 'Zacheus Okoth',
      openingPrayerBy: 'John Okise',
      closingPrayerBy: 'David Oliver',
      agenda: 'To set and agree on the terms and conditions of the Success Allies group.',
      attendeesCount: 4,
      apologiesNote: 'All 4 members present.',
    },
    minute: {
      meetingNumber: 'SA-MTG-HIST-002',
      meetingTitle: 'Minutes of the 2nd Meeting of Success Allies',
      meetingDate: '2026-11-02',
      meetingTime: '9:30 PM - 10:57 PM',
      venue: 'Visual via Google Meet',
      attendeesList:
        '1. David Oliver - Chairperson, 2. Zacheus Okoth - Secretary, 3. Ray Max - Member, 4. John Okise - Treasurer',
      apologiesList: 'None recorded.',
      openingPrayerBy: 'John Okise',
      agendaItems:
        'Set and agree on the terms and conditions of the Success Allies group (Attendance, Respect, Admission of New Members, Savings & Weekly Contributions, Loan Terms & Conditions).',
      discussionNotes: [
        '3.1 Attendance: Every member must attend on time; if prevented by challenge, inform Chairperson and Secretary where possible.',
        '3.2 Respect: All members shall respect one another’s opinions.',
        '3.3 Admission of New Members: Inform Chairperson first, be trustworthy, and state a clear reason for joining.',
        '3.4 Savings and Weekly Contributions: KSh 200 weekly; valid reason required if unable; savings behavior and repayment record determine loan eligibility.',
        '3.5 Loan Terms and Conditions: Loans issued only after 1 full year of group operation and contributions; member must have >= 1 year tenure; loan limit attached to member savings; timely repayment required; savings deducted immediately upon failure to repay.',
      ].join('\n'),
      resolutions: [
        'Adopted formal Attendance, Respect, and Admission Terms and Conditions.',
        'Reaffirmed KSh 200 weekly contribution rule.',
        'Adopted 1-year group operation AND 1-year member tenure eligibility rule for loans, savings-linked limits, and immediate recovery from savings on default.',
      ].join('\n'),
      aob: '4. AOB: Helping one another through Consultation, Praying for one another, and Mutual support and advice. Confirmed by: David Oliver (Chairperson) — no signature line or confirmation date in source.',
      closingNote: 'Closed at 10:57 PM with prayer led by Chairperson David Oliver.',
      closingPrayerBy: 'David Oliver',
      formattedDocument: [
        'MINUTES OF THE 2ND MEETING OF SUCCESS ALLIES',
        'Date: 2nd November 2026 | Time: 9:30 PM - 10:57 PM | Venue: visual via Google. Meet',
        'Present: 1. David Oliver - Chairperson, 2. Zacheus Okoth - Secretary, 3. Ray Max - Member, 4. John Okise - Treasurer',
        '1. Opening: Called to order at 9:30 PM; prayer led by John Okise.',
        '2. Agenda: Set and agree on the terms and conditions of the Success Allies group.',
        '3. Terms and Conditions Agreed:',
        '3.1 Attendance: Punctual attendance required; inform Chairperson and Secretary when unable.',
        '3.2 Respect: Respect one another’s opinions.',
        '3.3 Admission of New Members: Inform Chairperson first, be trustworthy, state clear reason.',
        '3.4 Savings & Weekly Contributions: KSh 200 weekly; valid reason if unable; savings behavior & repayment record determine loan eligibility.',
        '3.5 Loan Terms: Issued only after 1 full year of group operation & 1 year member tenure; limit attached to savings; timely repayment; default recovered immediately from savings.',
        '4. AOB: Consultation, praying for one another, mutual support and advice.',
        '5. Closing: Closed at 10:57 PM with prayer by David Oliver.',
        'Minutes prepared by: Zacheus Okoth (Secretary) | Confirmed by: David Oliver (Chairperson) [No confirmation signature/date in source]',
      ].join('\n'),
      status: 'submitted',
      rejectionReason: '',
    },
  },
  {
    meetingDocId: 'hist_2026_11_16',
    minuteDocId: 'min_hist_2026_11_16',
    meeting: {
      meetingNumber: 'SA-MTG-HIST-003',
      title: 'Attendance Penalties & Official 9:10 PM Start Time',
      date: '2026-11-16',
      time: '9:10 PM - 10:08 PM',
      venue: 'Google Meet',
      status: 'completed',
      chairpersonName: 'David Oliver',
      secretaryName: 'Zacheus Okoth',
      openingPrayerBy: 'Zacheus Okoth',
      closingPrayerBy: 'John Okise',
      agenda: '1. Penalties for non-attendance and lateness; 2. Meeting start time and allowance.',
      attendeesCount: 3,
      apologiesNote: 'Absent: Ray Max (no apology tendered).',
    },
    minute: {
      meetingNumber: 'SA-MTG-HIST-003',
      meetingTitle: 'Minutes of the Success Allies Meeting (Penalties & Schedule)',
      meetingDate: '2026-11-16',
      meetingTime: '9:10 PM - 10:08 PM',
      venue: 'Google Meet',
      attendeesList:
        'David Oliver - Chairperson, Zacheus Okoth - Secretary, John Okise - Treasurer',
      apologiesList: 'Absent: Ray Max (no apology tendered)',
      openingPrayerBy: 'Zacheus Okoth',
      agendaItems: '1. Penalties for non-attendance and lateness; Meeting Start Time and Allowance.',
      discussionNotes: [
        '1. Penalties: The meeting deliberated on penalties to promote punctuality and consistent attendance.',
        '2. Meeting Start Time and Allowance: Chairperson David Oliver informed members that the Google Meet link will be shared exactly at 9:00 PM with a ten-minute allowance to join and introduce themselves; official proceedings commence at 9:10 PM.',
        'Next meeting scheduled for Monday, 23rd November 2026 starting officially at 9:10 PM via Google Meet concerning how to channel contributions.',
      ].join('\n'),
      resolutions: [
        'Any member who fails to attend a meeting without prior apology or any other valid reason shall be charged KSh 100.',
        'Any member who joins the meeting late shall be charged KSh 50 as a fine. This 50 shillings should be handled also before submitting absent with apology request.',
        'Google Meet link shared at 9:00 PM; 10-minute allowance; official proceedings start at 9:10 PM.',
      ].join('\n'),
      aob: 'Prepared by Zacheus Okoth (Secretary). Confirmed by: David Oliver (no confirmation date in source).',
      closingNote: 'Closed at 10:08 PM with prayer led by Treasurer John Okise.',
      closingPrayerBy: 'John Okise',
      formattedDocument: [
        'MINUTES OF THE SUCCESS ALLIES MEETING',
        'Date: Monday, 16th November 2026 | Venue: Google Meet | Time: 9:10 PM - 10:08 PM',
        'Present: David Oliver - Chairperson, Zacheus Okoth - Secretary, John Okise - Treasurer',
        'Absent: Ray Max (no apology tendered)',
        'Opening: Called to order at 9:10 PM; prayer by Secretary Zacheus Okoth.',
        'Agenda: 1. Penalties for non-attendance and lateness.',
        'Resolutions:',
        '- Absence without prior apology or valid reason: KSh 100.',
        '- Joining the meeting late: KSh 50 as a fine. "This 50 shillings should be handled also before submitting absent with apology request."',
        '2. Meeting Start Time & Allowance: Link shared at 9:00 PM; 10-minute allowance; official proceedings start at 9:10 PM.',
        'Next Meeting: Monday, 23rd November 2026 at 9:10 PM via Google Meet (channeling contributions).',
        'Closing: Closed at 10:08 PM with prayer by Treasurer John Okise.',
        'Prepared by: Zacheus Okoth (Secretary) | Confirmed by: David Oliver',
      ].join('\n'),
      status: 'submitted',
      rejectionReason: '',
    },
  },
  {
    meetingDocId: 'hist_2026_11_23',
    minuteDocId: 'min_hist_2026_11_23',
    meeting: {
      meetingNumber: 'SA-MTG-HIST-004',
      title: 'Channeling Contributions & M-Shwari Locked Savings',
      date: '2026-11-23',
      time: '9:10 p.m. - 9:51 p.m.',
      venue: 'Google Meet (Virtual)',
      status: 'completed',
      chairpersonName: 'David Oliver',
      secretaryName: 'Zacheus Okoth',
      openingPrayerBy: 'John Okise',
      closingPrayerBy: 'Zacheus Okoth',
      agenda: 'Main Agenda: Contributions/Savings — Channeling weekly contributions & temporary savings storage.',
      attendeesCount: 3,
      apologiesNote: 'Absent (no apology): Raymax (Member).',
    },
    minute: {
      meetingNumber: 'SA-MTG-HIST-004',
      meetingTitle: 'Success Allies Minutes — Channeling Contributions & M-Shwari',
      meetingDate: '2026-11-23',
      meetingTime: '9:10 p.m. - 9:51 p.m.',
      venue: 'Google Meet (Virtual)',
      attendeesList:
        'David Oliver (Chairperson), John Okise (Treasurer), Zacheus Okoth (Secretary)',
      apologiesList: 'Absent (no apology): Raymax (Member)',
      openingPrayerBy: 'John Okise',
      agendaItems: 'Main Agenda — Contributions/Savings channeling and temporary M-Shwari account.',
      discussionNotes: [
        'Treasurer will register a new SIM card and share the phone number once ready.',
        'Members will send money directly to that number.',
        'Funds will be placed in an M-Shwari Locked Savings Account for now; a proper bank account will be opened later.',
        'Reasons for choosing M-Shwari: quick access in emergencies, loan benefits, and higher interest.',
      ].join('\n'),
      resolutions: [
        'Treasurer to register a dedicated SIM card and share the number once ready for direct member contributions.',
        'Place funds temporarily in an M-Shwari Locked Savings Account until a formal group bank account is opened later.',
      ].join('\n'),
      aob: 'Chairperson urged members to put God first, avoid peer pressure, keep praying, and thanked everyone for loyalty and punctuality. Notice: No explicit Chairperson confirmation line in supplied source — pending Chairperson review.',
      closingNote:
        'Meeting ended at 9:51 p.m. with closing prayer by Zacheus Okoth (Secretary). No explicit Chairperson confirmation line in supplied source — pending Chairperson review.',
      closingPrayerBy: 'Zacheus Okoth',
      formattedDocument: [
        'SUCCESS ALLIES - MINUTES OF THE MEETING',
        'Date: 23rd November 2026 | Time: 9:10 p.m. - 9:51 p.m. | Venue: Google Meet (Virtual)',
        'Present: David Oliver (Chairperson), John Okise (Treasurer), Zacheus Okoth (Secretary)',
        'Absent (no apology): Raymax (Member)',
        'Opening: Meeting opened with prayer by John Okise.',
        'Main Agenda - Contributions/Savings:',
        '- Treasurer will register a new SIM card and share the phone number once ready.',
        '- Members will send money directly to that number.',
        '- Funds will be placed in an M-Shwari Locked Savings Account for now; a proper bank account will be opened later.',
        '- Reasons for choosing M-Shwari: quick access in emergencies, loan benefits, and higher interest.',
        'A.O.B.: Chairperson urged members to put God first, avoid peer pressure, keep praying, and thanked everyone for loyalty and punctuality.',
        'Closing: Meeting ended at 9:51 p.m. with closing prayer by Zacheus Okoth (Secretary).',
        'Confirmation Notice: No explicit Chairperson confirmation line in supplied source — pending Chairperson review.',
      ].join('\n'),
      status: 'submitted',
      rejectionReason: '',
    },
  },
];

export async function importHistoricalMinutesArchive(
  actor: UserAccount
): Promise<{ imported: number; skipped: number }> {
  let imported = 0;
  let skipped = 0;

  try {
    for (const entry of HISTORICAL_OCT_NOV_2026_ARCHIVE) {
      const mtgRef = doc(db, 'meetings', entry.meetingDocId);
      const minRef = doc(db, 'minutes', entry.minuteDocId);
      const [mtgSnap, minSnap] = await Promise.all([getDoc(mtgRef), getDoc(minRef)]);

      if (mtgSnap.exists() && minSnap.exists()) {
        skipped += 1;
        continue;
      }

      const batch = writeBatch(db);
      if (!mtgSnap.exists()) {
        batch.set(mtgRef, {
          meetingNumber: clamp(entry.meeting.meetingNumber, 24),
          title: clamp(entry.meeting.title, SCHEMA_LIMITS.TITLE_MAX),
          date: clamp(entry.meeting.date, SCHEMA_LIMITS.DATE_MAX),
          time: clamp(entry.meeting.time, 24),
          venue: clamp(entry.meeting.venue, SCHEMA_LIMITS.VENUE_MAX),
          status: entry.meeting.status,
          chairpersonName: clamp(entry.meeting.chairpersonName, 80),
          secretaryName: clamp(entry.meeting.secretaryName, 80),
          openingPrayerBy: clamp(entry.meeting.openingPrayerBy, 80),
          closingPrayerBy: clamp(entry.meeting.closingPrayerBy, 80),
          agenda: clamp(entry.meeting.agenda, SCHEMA_LIMITS.AGENDA_MAX),
          attendeesCount: Number(entry.meeting.attendeesCount) || 0,
          apologiesNote: clamp(entry.meeting.apologiesNote, 500),
          createdByUid: actor.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const safeActorName =
        (actor.displayName || '').trim().length >= 2
          ? clamp(actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX)
          : 'Group Secretary';

      if (!minSnap.exists()) {
        batch.set(minRef, {
          meetingId: entry.meetingDocId,
          meetingNumber: clamp(entry.minute.meetingNumber, 24),
          meetingTitle: clamp(entry.minute.meetingTitle, SCHEMA_LIMITS.TITLE_MAX),
          meetingDate: clamp(entry.minute.meetingDate, SCHEMA_LIMITS.DATE_MAX),
          meetingTime: clamp(entry.minute.meetingTime, 24),
          venue: clamp(entry.minute.venue, SCHEMA_LIMITS.VENUE_MAX),
          attendeesList: clamp(entry.minute.attendeesList, 600),
          apologiesList: clamp(entry.minute.apologiesList, 400),
          openingPrayerBy: clamp(entry.minute.openingPrayerBy, 80),
          agendaItems: clamp(entry.minute.agendaItems, SCHEMA_LIMITS.AGENDA_MAX),
          discussionNotes: clamp(entry.minute.discussionNotes, SCHEMA_LIMITS.DISCUSSION_MAX),
          resolutions: clamp(entry.minute.resolutions, SCHEMA_LIMITS.RESOLUTIONS_MAX),
          aob: clamp(entry.minute.aob, SCHEMA_LIMITS.AOB_MAX),
          closingNote: clamp(entry.minute.closingNote, 500),
          closingPrayerBy: clamp(entry.minute.closingPrayerBy, 80),
          formattedDocument: clamp(entry.minute.formattedDocument, SCHEMA_LIMITS.FORMATTED_DOC_MAX),
          status: 'submitted',
          rejectionReason: '',
          authoredByUid: actor.uid,
          authoredByName: safeActorName,
          approvedByUid: '',
          approvedByName: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      batch.set(doc(collection(db, 'auditLogs')), {
        action: 'HISTORICAL_MINUTES_IMPORTED',
        entityType: 'minutes',
        entityId: entry.minuteDocId,
        summary: clamp(
          `Imported historical minutes ${entry.minute.meetingNumber} (${entry.minute.meetingDate}) into Submitted status awaiting Chairperson approval.`,
          SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
        ),
        actorUid: actor.uid,
        actorName: safeActorName,
        actorRole: actor.role || 'secretary',
        createdAt: serverTimestamp(),
      });

      await batch.commit();
      imported += 1;
    }

    return { imported, skipped };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'minutes/historical_import');
  }
}
