import type {
  AttendanceCheckInRecord,
  DirectoryMember,
  MeetingRecord,
  MeetingResponseRecord,
  MinutesRecord,
} from '../types/portal';
import { getNormalizedChairDecision } from './attendanceSchedule';
import { filterCountedApprovedMembers } from './memberVisibility';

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

  for (const member of filterCountedApprovedMembers(approvedMembers)) {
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
  if (absentNames.length > 0) absentSections.push(`Absent Without Apology: ${absentNames.join(', ')}`);
  const absentText =
    absentSections.length > 0 ? absentSections.join(' | ') : 'None (All approved members attended)';
  const absentApologiesText =
    cleanFallback && byUid.size === 0 && rsvpApologyByUid.size === 0 ? cleanFallback : absentText;

  const summaryParts: string[] = [];
  if (presentNames.length > 0) summaryParts.push(`Present: ${presentNames.join(', ')}`);
  if (lateNames.length > 0) summaryParts.push(`Late: ${lateNames.join(', ')}`);
  if (apologyNames.length > 0) summaryParts.push(`Absent with Apology: ${apologyNames.join('; ')}`);
  if (absentNames.length > 0) summaryParts.push(`Absent Without Apology: ${absentNames.join(', ')}`);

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

export interface ExtractedMeetingInsights {
  openingPrayerBy: string;
  closingPrayerBy: string;
  memberActivities: string[];
}

function normalizeMemberCode(raw?: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function matchApprovedMemberRecord(
  candidate: string,
  approvedMembers: Array<Pick<DirectoryMember, 'displayName'> & { memberCode?: string }>
): { displayName: string; memberCode?: string } | null {
  const cleaned = candidate
    .replace(/^(?:brother|sister|mr\.?|mrs\.?|ms\.?|chairperson|secretary|treasurer|member)\s+/i, '')
    .replace(/[.,;:!?)\]]+$/g, '')
    .trim();
  if (!cleaned) return null;

  const codeMatch = cleaned.match(/^(?:member\s+)?(SA-?\d{1,6})$/i);
  if (codeMatch) {
    const normCode = normalizeMemberCode(codeMatch[1]);
    const byCode = approvedMembers.find(
      (m) => normalizeMemberCode(m.memberCode) === normCode
    );
    if (byCode) {
      return { displayName: byCode.displayName.trim(), memberCode: byCode.memberCode?.trim() };
    }
    return { displayName: normCode, memberCode: normCode };
  }

  const lower = cleaned.toLowerCase();
  const exact = approvedMembers.find((m) => m.displayName.trim().toLowerCase() === lower);
  if (exact) return { displayName: exact.displayName.trim(), memberCode: exact.memberCode?.trim() };
  const firstWord = lower.split(/\s+/)[0];
  if (firstWord && firstWord.length >= 3) {
    const partial = approvedMembers.find((m) => {
      const mLower = m.displayName.trim().toLowerCase();
      return mLower.startsWith(firstWord) || mLower.split(/\s+/).includes(firstWord);
    });
    if (partial) return { displayName: partial.displayName.trim(), memberCode: partial.memberCode?.trim() };
  }
  return { displayName: cleaned.slice(0, 80) };
}

function matchApprovedMemberName(
  candidate: string,
  approvedMembers: Array<Pick<DirectoryMember, 'displayName'> & { memberCode?: string }>
): string {
  return matchApprovedMemberRecord(candidate, approvedMembers)?.displayName || '';
}

/**
 * Deterministically extracts opening prayer leader, closing prayer leader, and notable
 * member activities from a meeting transcript and/or room chat messages.
 * Supports member codes (e.g. SA001, SA002, SA003) and multi-bracket caption lines.
 * Never invents names: returns empty strings when prayer leaders are not mentioned.
 */
export function extractMeetingInsightsFromTranscript(
  transcriptText: string,
  approvedMembers: Array<Pick<DirectoryMember, 'displayName'> & { memberCode?: string }> = [],
  chatMessages: Array<{ senderName?: string; message?: string }> = []
): ExtractedMeetingInsights {
  const combinedLines: string[] = [];
  if (transcriptText.trim()) {
    combinedLines.push(...transcriptText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
  }
  for (const chat of chatMessages) {
    const msg = (chat.message || '').trim();
    if (msg) {
      combinedLines.push(chat.senderName ? `${chat.senderName}: ${msg}` : msg);
    }
  }

  let openingPrayerBy = '';
  let closingPrayerBy = '';

  const openingPatterns = [
    /opening\s+prayer\s+(?:was\s+)?(?:led\s+by|by|from|said\s+by|given\s+by)\s*[:\-]?\s*((?:Member\s+)?SA-?\d{1,6}|[A-Za-z][A-Za-z .'-]{1,50})/i,
    /(?:opened|began|started)\s+(?:the\s+meeting\s+)?with\s+(?:a\s+)?(?:word\s+of\s+)?prayer\s+(?:led\s+by|by)\s+((?:Member\s+)?SA-?\d{1,6}|[A-Za-z][A-Za-z .'-]{1,50})/i,
    /((?:Member\s+)?SA-?\d{1,6}|[A-Za-z][A-Za-z .'-]{1,40})\s+(?:led|said|offered|gave)\s+(?:the\s+)?opening\s+prayer/i,
    /((?:Member\s+)?SA-?\d{1,6}|[A-Za-z][A-Za-z .'-]{1,40})\s+prayed\s+(?:to\s+open|for\s+the\s+opening)/i,
    /((?:Member\s+)?SA-?\d{1,6}|[A-Za-z][A-Za-z .'-]{1,40})\s+(?:opened|is\s+opening)\s+(?:the\s+meeting\s+)?with\s+(?:a\s+)?(?:word\s+of\s+)?prayer/i,
    /maombi\s+ya\s+(?:kufungua|mwanzo)\s+(?:yaliongozwa\s+na|na|kutoka\s+kwa)\s*[:\-]?\s*((?:Member\s+)?SA-?\d{1,6}|[A-Za-z][A-Za-z .'-]{1,50})/i,
  ];
  const closingPatterns = [
    /closing\s+prayer\s+(?:was\s+)?(?:led\s+by|by|from|said\s+by|given\s+by)\s*[:\-]?\s*((?:Member\s+)?SA-?\d{1,6}|[A-Za-z][A-Za-z .'-]{1,50})/i,
    /(?:closed|ended|adjourned)\s+(?:the\s+meeting\s+)?with\s+(?:a\s+)?(?:word\s+of\s+)?prayer\s+(?:led\s+by|by)\s+((?:Member\s+)?SA-?\d{1,6}|[A-Za-z][A-Za-z .'-]{1,50})/i,
    /((?:Member\s+)?SA-?\d{1,6}|[A-Za-z][A-Za-z .'-]{1,40})\s+(?:led|said|offered|gave)\s+(?:the\s+)?closing\s+prayer/i,
    /((?:Member\s+)?SA-?\d{1,6}|[A-Za-z][A-Za-z .'-]{1,40})\s+prayed\s+(?:to\s+close|for\s+the\s+closing)/i,
    /((?:Member\s+)?SA-?\d{1,6}|[A-Za-z][A-Za-z .'-]{1,40})\s+(?:closed|ended|is\s+closing)\s+(?:the\s+meeting\s+)?with\s+(?:a\s+)?(?:word\s+of\s+)?prayer/i,
    /maombi\s+ya\s+(?:kufunga|mwisho)\s+(?:yaliongozwa\s+na|na|kutoka\s+kwa)\s*[:\-]?\s*((?:Member\s+)?SA-?\d{1,6}|[A-Za-z][A-Za-z .'-]{1,50})/i,
  ];

  const stopWords = new Set([
    'not',
    'none',
    'pending',
    'tbd',
    'member',
    'someone',
    'everyone',
    'we',
    'i',
    'he',
    'she',
    'they',
    'the',
    'a',
    'an',
    'word',
    'prayer',
    'group',
    'opening',
    'closing',
    'seconded',
    'proposed',
    'presented',
    'moved',
    'reported',
    'shared',
    'agreed',
    'thank',
    'thanks',
    'okay',
    'ok',
    'yes',
    'well',
    'please',
    'let',
    'also',
    'just',
    'now',
  ]);
  const isKnownDirectoryMatch = (rawCandidate: string): boolean => {
    if (approvedMembers.length === 0) return true;
    const cleaned = rawCandidate
      .replace(/^(?:brother|sister|mr\.?|mrs\.?|ms\.?|chairperson|secretary|treasurer|member)\s+/i, '')
      .replace(/[.,;:!?)\]]+$/g, '')
      .trim();
    if (!cleaned) return false;
    if (/^sa-?\d{1,6}$/i.test(cleaned)) return true;
    const lower = cleaned.toLowerCase();
    if (approvedMembers.some((m) => m.displayName.trim().toLowerCase() === lower)) return true;
    const firstWord = lower.split(/\s+/)[0];
    if (firstWord && firstWord.length >= 3) {
      return approvedMembers.some((m) => {
        const mLower = m.displayName.trim().toLowerCase();
        return mLower.startsWith(firstWord) || mLower.split(/\s+/).includes(firstWord);
      });
    }
    return false;
  };
  const extractWithPatterns = (
    patterns: RegExp[],
    line: string,
    requireDirectoryMatch = false
  ): string => {
    for (const re of patterns) {
      const m = line.match(re);
      if (m?.[1]) {
        // Trim trailing clause words like "and", "at", "then", "who"
        const rawCandidate = m[1]
          .split(/\s+(?:and|then|who|at|for|in|on|to|with)\b/i)[0]
          .trim();
        if (!rawCandidate) continue;
        const firstToken = rawCandidate.toLowerCase().split(/\s+/)[0];
        if (stopWords.has(firstToken) && !/^sa-?\d{1,6}$/i.test(rawCandidate)) continue;
        if (requireDirectoryMatch && !isKnownDirectoryMatch(rawCandidate)) continue;
        const matched = matchApprovedMemberName(rawCandidate, approvedMembers);
        if (matched) return matched;
      }
    }
    return '';
  };

  for (const line of combinedLines) {
    const speakerPrefixMatch = line.match(
      /^(?:\[[^\]]+\]\s*)*((?:Member\s+)?SA-?\d{1,6}|[A-Za-z][A-Za-z0-9 .'-]{1,40}):\s+(.+)$/i
    );
    const speakerLabel = speakerPrefixMatch?.[1] || '';
    const utteranceText = speakerPrefixMatch ? speakerPrefixMatch[2] : line;

    if (!openingPrayerBy) {
      const foundInUtterance = extractWithPatterns(
        openingPatterns,
        utteranceText,
        Boolean(speakerPrefixMatch) && approvedMembers.length > 0
      );
      if (foundInUtterance) {
        openingPrayerBy = foundInUtterance;
      } else if (
        /\b(?:opening\s+prayer|word\s+of\s+prayer|let\s+us\s+pray\s+to\s+open|praying\s+to\s+open|opened\s+(?:the\s+meeting\s+)?with\s+(?:a\s+)?(?:word\s+of\s+)?prayer|maombi\s+ya\s+(?:kufungua|mwanzo)|tuanze\s+na\s+maombi|tuombe\s+(?:kuanza|kufungua))\b/i.test(
          utteranceText
        ) &&
        speakerLabel
      ) {
        const matched = matchApprovedMemberName(speakerLabel, approvedMembers);
        if (matched && !stopWords.has(matched.toLowerCase())) openingPrayerBy = matched;
      } else if (!speakerPrefixMatch) {
        const found = extractWithPatterns(openingPatterns, line);
        if (found) openingPrayerBy = found;
      }
    }
    if (!closingPrayerBy) {
      const foundInUtterance = extractWithPatterns(
        closingPatterns,
        utteranceText,
        Boolean(speakerPrefixMatch) && approvedMembers.length > 0
      );
      if (foundInUtterance) {
        closingPrayerBy = foundInUtterance;
      } else if (
        /\b(?:closing\s+prayer|word\s+of\s+prayer\s+to\s+close|let\s+us\s+pray\s+to\s+close|closed\s+(?:the\s+meeting\s+)?with\s+(?:a\s+)?(?:word\s+of\s+)?prayer|maombi\s+ya\s+(?:kufunga|mwisho)|tufunge\s+na\s+maombi|tuombe\s+kufunga)\b/i.test(
          utteranceText
        ) &&
        speakerLabel
      ) {
        const matched = matchApprovedMemberName(speakerLabel, approvedMembers);
        if (matched && !stopWords.has(matched.toLowerCase())) closingPrayerBy = matched;
      } else if (!speakerPrefixMatch) {
        const found = extractWithPatterns(closingPatterns, line);
        if (found) closingPrayerBy = found;
      }
    }
  }

  // Track speaker turns and key member activities (proposals, presentations, motions, prayers)
  const speakerTurnCounts = new Map<string, { label: string; count: number }>();
  const keyActions: string[] = [];
  const activityPattern =
    /\b(proposed|seconded|moved|presented|shared\s+screen|reported|recommended|volunteered|raised\s+a?\s*question|agreed\s+to|will\s+follow\s+up)\b/i;

  for (const line of combinedLines) {
    const turnMatch = line.match(
      /^(?:\[[^\]]+\]\s*)*((?:Member\s+)?SA-?\d{1,6}|[A-Za-z][A-Za-z0-9 .'-]{1,40}):\s+(.+)$/i
    );
    if (turnMatch) {
      const bracketCodeMatch = line.match(/\[(SA-?\d{1,6})\]/i);
      const resolvedFromLabel = matchApprovedMemberRecord(turnMatch[1], approvedMembers);
      const resolvedFromCode = bracketCodeMatch?.[1]
        ? matchApprovedMemberRecord(bracketCodeMatch[1], approvedMembers)
        : null;
      const speaker = resolvedFromLabel?.displayName || resolvedFromCode?.displayName || '';
      const code =
        resolvedFromLabel?.memberCode ||
        resolvedFromCode?.memberCode ||
        (bracketCodeMatch?.[1] ? normalizeMemberCode(bracketCodeMatch[1]) : undefined);
      const displayLabel = code ? `${speaker} (${code})` : speaker;
      const utterance = turnMatch[2].trim();
      if (speaker && speaker.length >= 2) {
        const key = `${speaker.toLowerCase()}_${code || ''}`;
        const existing = speakerTurnCounts.get(key);
        speakerTurnCounts.set(key, {
          label: displayLabel,
          count: (existing?.count || 0) + 1,
        });
        if (activityPattern.test(utterance) && keyActions.length < 12) {
          keyActions.push(`${displayLabel}: ${utterance.slice(0, 140)}`);
        }
      }
    } else if (activityPattern.test(line) && keyActions.length < 12) {
      keyActions.push(line.slice(0, 140));
    }
  }

  const memberActivities: string[] = [];
  if (openingPrayerBy) memberActivities.push(`Opening prayer led by ${openingPrayerBy}.`);
  if (closingPrayerBy) memberActivities.push(`Closing prayer led by ${closingPrayerBy}.`);
  for (const entry of Array.from(speakerTurnCounts.values()).sort((a, b) => b.count - a.count)) {
    memberActivities.push(
      `${entry.label} participated (${entry.count} recorded turn${entry.count === 1 ? '' : 's'}).`
    );
  }
  for (const act of keyActions) {
    if (!memberActivities.includes(act)) memberActivities.push(act);
  }

  return {
    openingPrayerBy,
    closingPrayerBy,
    memberActivities: memberActivities.slice(0, 20),
  };
}

export interface DeterministicSavaMinutesInput {
  meetingTitle: string;
  scheduledDate: string;
  startTimeEat: string;
  description?: string;
  resolvedAgenda: string;
  meetingCode: string;
  transcriptText: string;
  chatMessages?: Array<{ senderName?: string; message?: string }>;
  presentNames: string[];
  absentWithApology: string[];
  absentWithoutApology: string[];
  approvedMembers?: Array<Pick<DirectoryMember, 'displayName'> & { memberCode?: string }>;
  authoredByName?: string;
}

export interface DeterministicSavaMinutesDraft {
  meetingCode: string;
  meetingSummary: string;
  agendaItemsCovered: string;
  confirmedDecisions: string;
  suggestedActions: string;
  aobAndClosing: string;
  openingPrayerBy: string;
  closingPrayerBy: string;
  memberActivities: string[];
  formattedMinutesText: string;
  verifiedAttendeesCount: number;
  resolvedAgenda: string;
  absentWithApologyCount: number;
  absentWithoutApologyCount: number;
}

/**
 * Zero-cost deterministic SAVA minutes generator used automatically whenever
 * GEMINI_API_KEY is missing, rate-limited, or unreachable. Strictly grounded
 * in the transcript, room chat, agenda, and Chairperson attendance/apologies.
 * Never invents names, decisions, or financial numbers.
 */
export function buildDeterministicSavaMinutesDraft(
  input: DeterministicSavaMinutesInput
): DeterministicSavaMinutesDraft {
  const insights = extractMeetingInsightsFromTranscript(
    input.transcriptText,
    input.approvedMembers || [],
    input.chatMessages || []
  );

  const lines = [
    ...input.transcriptText.split(/\r?\n/),
    ...(input.chatMessages || []).map((c) =>
      c.senderName ? `${c.senderName}: ${c.message || ''}` : String(c.message || '')
    ),
  ]
    .map((l) => l.trim())
    .filter(Boolean);

  const decisionPattern =
    /\b(agreed|resolved|approved|passed|adopted|carried|unanimous(?:ly)?|decided|confirmed)\b/i;
  const actionPattern =
    /\b(action\s*:|follow\s+up|will\s+(?:prepare|send|share|check|contact|follow|update|verify|submit|post)|to\s+(?:prepare|send|share|submit|follow\s+up|review|audit|collect)|deadline|assigned\s+to|treasurer\s+to|secretary\s+to|chairperson\s+to)\b/i;
  const aobPattern = /\b(aob|any\s+other\s+business)\b/i;

  const decisionLines: string[] = [];
  const actionLines: string[] = [];
  const aobLines: string[] = [];

  for (const line of lines) {
    if (decisionPattern.test(line) && decisionLines.length < 15) {
      decisionLines.push(`- ${line.slice(0, 220)}`);
    }
    if (actionPattern.test(line) && actionLines.length < 15) {
      actionLines.push(`- ${line.slice(0, 220)}`);
    }
    if (aobPattern.test(line) && aobLines.length < 8) {
      aobLines.push(`- ${line.slice(0, 220)}`);
    }
  }

  const confirmedDecisions =
    decisionLines.length > 0
      ? decisionLines.join('\n')
      : 'No explicit decisions detected automatically — Secretary to verify against transcript.';
  const suggestedActions =
    actionLines.length > 0
      ? actionLines.join('\n')
      : 'No explicit action items detected automatically — Secretary to add any agreed follow-ups.';
  const aobAndClosing =
    aobLines.length > 0
      ? aobLines.join('\n')
      : 'No specific AOB items flagged automatically.';

  const attendeesText =
    input.presentNames.length > 0
      ? input.presentNames.join(', ')
      : 'No verified participant attendance recorded yet';
  const apologySections: string[] = [];
  if (input.absentWithApology.length > 0) {
    apologySections.push(`Absent with Apology: ${input.absentWithApology.join('; ')}`);
  }
  if (input.absentWithoutApology.length > 0) {
    apologySections.push(`Absent Without Apology: ${input.absentWithoutApology.join(', ')}`);
  }
  const apologiesText =
    apologySections.length > 0
      ? apologySections.join(' | ')
      : 'None (All approved members attended)';

  const summaryParts: string[] = [
    `${input.meetingTitle} held on ${input.scheduledDate} at ${input.startTimeEat} EAT (${input.meetingCode}).`,
    `Attendance: ${input.presentNames.length} present, ${input.absentWithApology.length} absent with apology, ${input.absentWithoutApology.length} absent without apology.`,
  ];
  if (insights.openingPrayerBy) {
    summaryParts.push(`Opening prayer led by ${insights.openingPrayerBy}.`);
  }
  if (insights.closingPrayerBy) {
    summaryParts.push(`Closing prayer led by ${insights.closingPrayerBy}.`);
  }
  if (decisionLines.length > 0) {
    summaryParts.push(`Detected ${decisionLines.length} decision/confirmation statement(s) for Secretary review.`);
  }
  const meetingSummary = summaryParts.join(' ');

  const discussionNotesParts = [
    `Key discussion excerpts (${Math.min(lines.length, 30)} line(s) reviewed):`,
    ...lines.slice(0, 30).map((l) => `- ${l.slice(0, 220)}`),
  ];
  if (insights.memberActivities.length > 0) {
    discussionNotesParts.push(
      '',
      'Detected Member Activities:',
      ...insights.memberActivities.map((a) => `- ${a}`)
    );
  }

  const formattedMinutesText = formatFormalMinutes({
    meetingNumber: input.meetingCode,
    meetingTitle: input.meetingTitle,
    meetingDate: input.scheduledDate,
    meetingTime: `${input.startTimeEat} EAT`,
    venue: 'Success Allies Connect (Online)',
    attendeesList: attendeesText,
    apologiesList: apologiesText,
    openingPrayerBy: insights.openingPrayerBy || 'Not recorded',
    agendaItems: input.resolvedAgenda,
    discussionNotes: discussionNotesParts.join('\n'),
    resolutions: confirmedDecisions,
    aob: `${aobAndClosing}\n\nAction Items (Verify before approval):\n${suggestedActions}`,
    closingNote: `Online Connect session adjourned (${input.scheduledDate}).`,
    closingPrayerBy: insights.closingPrayerBy || 'Not recorded',
    authoredByName: input.authoredByName || 'Group Secretary',
  });

  return {
    meetingCode: input.meetingCode,
    meetingSummary,
    agendaItemsCovered: input.resolvedAgenda,
    confirmedDecisions,
    suggestedActions,
    aobAndClosing,
    openingPrayerBy: insights.openingPrayerBy,
    closingPrayerBy: insights.closingPrayerBy,
    memberActivities: insights.memberActivities,
    formattedMinutesText,
    verifiedAttendeesCount: input.presentNames.length,
    resolvedAgenda: input.resolvedAgenda,
    absentWithApologyCount: input.absentWithApology.length,
    absentWithoutApologyCount: input.absentWithoutApology.length,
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

