import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellRing,
  BookOpen,
  CalendarPlus,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileCheck,
  FileText,
  RefreshCw,
  Search,
  Send,
  Share2,
  Sparkles,
  Users,
  Video,
  Volume2,
} from 'lucide-react';
import type {
  AttendanceCheckInRecord,
  ContributionRecord,
  DirectoryMember,
  GroupConfig,
  LoanRecord,
  MeetingRecord,
  MeetingResponseRecord,
  MembershipApplicationRecord,
  MinutesRecord,
  SmsDispatchLogRecord,
  UserAccount,
} from '../types/portal';
import type {
  ReversalRequestRecord,
  TreasuryCommandRecord,
} from '../types/portal';
import {
  deriveAttendanceRosterForDate,
  formatFormalMinutes,
  formatWhatsAppMinutes,
  generateNextMeetingCode,
  getMinutesStatusLabel,
  HISTORICAL_RECORD_CAUTIONS,
  SAMPLE_HISTORICAL_MEETING_TEMPLATES,
} from '../lib/minutesGenerator';
import { filterCountedApprovedMembers } from '../lib/memberVisibility';
import {
  formatKes,
  formatPortalDateTimeEat,
  getTodayNairobiIso,
  getWhatsAppShareUrl,
} from '../lib/accounting';
import { PortalEmptyState, StatusIndicator } from './PortalUI';
import {
  AUTO_CUTOFF_ACTIVE_FROM_MONDAY,
  buildMondayMeetWhatsAppText,
  getGoogleCalendarWeeklyMeetUrl,
  getMondayMeetScheduleStages,
  getNormalizedChairDecision,
  GOOGLE_MEET_NEW_URL,
  normalizeGoogleMeetUrl,
  parseAndNormalizeGoogleMeetInput,
  playMeetingBellChime,
  type NairobiClockState,
} from '../lib/attendanceSchedule';
import { OFFICIAL_WHATSAPP_GROUP_URL } from '../lib/savaDirectory';
import {
  applyMissedCutoffPenalties,
  autoScheduleWeeklyMeetings,
  broadcastMondayMeetNotifications,
  broadcastNineTenMeetBellNotifications,
  saveMeeting,
  saveMinutes,
  seedApproved2027FortnightlyMeetings,
} from '../lib/portalService';
import { exportMinutesPdf } from '../lib/pdfExport';
import { importHistoricalMinutesArchive } from '../lib/historicalMinutesImport';
import { APPROVED_2027_MEETINGS, dedupeMeetingsByDate } from '../lib/fortnightly2027Calendar';
import {
  deleteStoredAgenda,
  mergeStoredAgendasWithDefaults,
  saveStoredAgenda,
  type MergedStoredAgenda,
} from '../lib/agendaService';
import type { StoredAgendaRecord } from '../types/portal';
import { MondayAttendanceMarker } from './MondayAttendanceMarker';
import { SavaSmsDispatchPanel } from './SavaSmsDispatchPanel';
import { TreasuryApprovalsPanel } from './TreasuryApprovalsPanel';

interface SecretaryWorkspaceProps {
  currentUser: UserAccount;
  groupConfig: GroupConfig;
  directory: DirectoryMember[];
  allUsers?: UserAccount[];
  membershipApplications?: MembershipApplicationRecord[];
  contributions?: ContributionRecord[];
  loans?: LoanRecord[];
  meetings: MeetingRecord[];
  minutes: MinutesRecord[];
  attendanceRecords: AttendanceCheckInRecord[];
  meetingResponses?: MeetingResponseRecord[];
  smsDispatchLogs?: SmsDispatchLogRecord[];
  clockState: NairobiClockState;
  focusSubTab?: {
    tab: 'minutes' | 'meetings' | 'agendas' | 'dispatch' | 'treasury_approvals';
    tick: number;
  };
  reversalRequests?: ReversalRequestRecord[];
  treasuryCommands?: TreasuryCommandRecord[];
  storedAgendas?: StoredAgendaRecord[];
}


export function SecretaryWorkspace({
  currentUser,
  groupConfig,
  directory,
  allUsers = [],
  membershipApplications = [],
  contributions = [],
  loans = [],
  meetings,
  minutes,
  attendanceRecords,
  meetingResponses = [],
  smsDispatchLogs = [],
  clockState,
  focusSubTab,
  reversalRequests = [],
  treasuryCommands = [],
  storedAgendas = [],
}: SecretaryWorkspaceProps) {
  const [tab, setTab] = useState<'minutes' | 'meetings' | 'agendas' | 'dispatch' | 'treasury_approvals'>('minutes');

  useEffect(() => {
    if (focusSubTab && focusSubTab.tick > 0) {
      setTab(focusSubTab.tab);
    }
  }, [focusSubTab]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | MinutesRecord['status']>('all');
  const [agenda2027Search, setAgenda2027Search] = useState('');
  const [agenda2027Filter, setAgenda2027Filter] = useState<'all' | '2027' | '2028' | 'synced'>('all');

  const [editingAgenda, setEditingAgenda] = useState<{
    agendaId?: string;
    meetingNumber: string;
    date: string;
    startEatTime: string;
    title: string;
    phaseLabel: string;
    pointsText: string;
    expectedDecisionOutput: string;
    isCustom: boolean;
  } | null>(null);
  const [agendaBusy, setAgendaBusy] = useState(false);

  const mergedAgendas = useMemo<MergedStoredAgenda[]>(
    () => mergeStoredAgendasWithDefaults(APPROVED_2027_MEETINGS, storedAgendas),
    [storedAgendas]
  );

  const uniqueMeetings = useMemo(() => dedupeMeetingsByDate(meetings), [meetings]);

  const syncedMeetingDates = useMemo(
    () => new Set(uniqueMeetings.map((m) => (m.date || '').slice(0, 10)).filter(Boolean)),
    [uniqueMeetings]
  );

  const syncedRoadmapCount = useMemo(
    () => mergedAgendas.filter((slot) => syncedMeetingDates.has(slot.date)).length,
    [mergedAgendas, syncedMeetingDates]
  );

  const filtered2027Agendas = useMemo(() => {
    const q = agenda2027Search.trim().toLowerCase();
    return mergedAgendas.filter((slot) => {
      if (agenda2027Filter === '2027' && !slot.date.startsWith('2027-')) return false;
      if (agenda2027Filter === '2028' && !slot.date.startsWith('2028-')) return false;
      if (agenda2027Filter === 'synced' && !syncedMeetingDates.has(slot.date)) return false;
      if (!q) return true;
      const haystack = [
        slot.meetingNumber,
        slot.date,
        slot.title,
        slot.phaseLabel,
        slot.defaultAgenda,
        slot.expectedDecisionOutput,
        ...slot.agendaPoints,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [agenda2027Filter, agenda2027Search, mergedAgendas, syncedMeetingDates]);

  const handleSaveStoredAgenda = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAgenda) return;
    setAgendaBusy(true);
    try {
      const points = editingAgenda.pointsText
        .split('\n')
        .map((line) => line.replace(/^\s*\d+[.)]\s*/, '').trim())
        .filter(Boolean);
      await saveStoredAgenda({
        actor: currentUser,
        agendaId: editingAgenda.agendaId,
        meetingNumber: editingAgenda.meetingNumber,
        date: editingAgenda.date,
        startEatTime: editingAgenda.startEatTime,
        title: editingAgenda.title,
        phaseLabel: editingAgenda.phaseLabel,
        agendaPoints: points,
        expectedDecisionOutput: editingAgenda.expectedDecisionOutput,
        isCustom: editingAgenda.isCustom,
      });
      setMeetingMsg(
        editingAgenda.isCustom
          ? `Added new stored agenda "${editingAgenda.title}" (${editingAgenda.date}).`
          : `Saved edits to ${editingAgenda.meetingNumber} (${editingAgenda.date}).`
      );
      setEditingAgenda(null);
    } catch (err) {
      setMeetingMsg(err instanceof Error ? err.message : 'Unable to save agenda.');
    } finally {
      setAgendaBusy(false);
    }
  };

  const handleResetOrDeleteAgenda = async (slot: MergedStoredAgenda) => {
    setAgendaBusy(true);
    try {
      await deleteStoredAgenda(slot.agendaId, currentUser);
      setMeetingMsg(
        slot.isCustom
          ? `Deleted custom agenda "${slot.title}".`
          : `Restored built-in default agenda for ${slot.meetingNumber}.`
      );
    } catch (err) {
      setMeetingMsg(err instanceof Error ? err.message : 'Unable to update agenda.');
    } finally {
      setAgendaBusy(false);
    }
  };

  const nextAutoMeetingCode = useMemo(
    () => generateNextMeetingCode(meetings, minutes),
    [meetings, minutes]
  );

  // Meeting Form
  const [editingMeetingId, setEditingMeetingId] = useState<string | undefined>(undefined);
  const [meetingNumber, setMeetingNumber] = useState(() =>
    generateNextMeetingCode(meetings, minutes)
  );
  const [meetingCodeTouched, setMeetingCodeTouched] = useState(false);
  const [mTitle, setMTitle] = useState('');
  const [mDate, setMDate] = useState(getTodayNairobiIso());
  const [mTime, setMTime] = useState(groupConfig.meetingTime || '8:00 PM EAT');
  const [mVenue, setMVenue] = useState('Online Group Call');
  const [mStatus, setMStatus] = useState<MeetingRecord['status']>('scheduled');
  const [mChair, setMChair] = useState('David Oliver');
  const [mSec, setMSec] = useState(currentUser.displayName);
  const [mOpenPrayer, setMOpenPrayer] = useState('');
  const [mClosePrayer, setMClosePrayer] = useState('');
  const [mAgenda, setMAgenda] = useState('');
  const [mMeetLink, setMMeetLink] = useState(() => normalizeGoogleMeetUrl(groupConfig.mondayMeetLink));
  const [meetingBusy, setMeetingBusy] = useState(false);
  const [scheduleNextFourBusy, setScheduleNextFourBusy] = useState(false);
  const [seed2027Busy, setSeed2027Busy] = useState(false);
  const [meetingMsg, setMeetingMsg] = useState('');
  const [meetBroadcastBusy, setMeetBroadcastBusy] = useState(false);
  const [meetBellBusy, setMeetBellBusy] = useState(false);
  const [meetBroadcastMsg, setMeetBroadcastMsg] = useState('');

  useEffect(() => {
    if (!editingMeetingId && !meetingCodeTouched) {
      setMeetingNumber(nextAutoMeetingCode);
    }
  }, [editingMeetingId, meetingCodeTouched, nextAutoMeetingCode]);

  // Minutes Form
  const [editingMinuteId, setEditingMinuteId] = useState<string | undefined>(undefined);
  const [selectedMeetingId, setSelectedMeetingId] = useState<string>(meetings[0]?.id || '');
  const [minNumber, setMinNumber] = useState(() =>
    meetings[0]?.meetingNumber || generateNextMeetingCode(meetings, minutes)
  );
  const [minTitle, setMinTitle] = useState('');
  const [minDate, setMinDate] = useState(getTodayNairobiIso());
  const [minTime, setMinTime] = useState('8:00 PM EAT');
  const [minVenue, setMinVenue] = useState('');
  const [attendeesList, setAttendeesList] = useState('');
  const [apologiesList, setApologiesList] = useState('');
  const [openingPrayerBy, setOpeningPrayerBy] = useState('');
  const [agendaItems, setAgendaItems] = useState('');
  const [discussionNotes, setDiscussionNotes] = useState('');
  const [resolutions, setResolutions] = useState('');
  const [aob, setAob] = useState('');
  const [closingNote, setClosingNote] = useState('');
  const [closingPrayerBy, setClosingPrayerBy] = useState('');
  const [formattedDocument, setFormattedDocument] = useState('');
  const [minBusy, setMinBusy] = useState(false);
  const [minMsg, setMinMsg] = useState('');
  const [minErr, setMinErr] = useState('');
  const [cutoffBusy, setCutoffBusy] = useState(false);
  const [cutoffMsg, setCutoffMsg] = useState('');
  const [histBusy, setHistBusy] = useState(false);

  const approvedMembers = useMemo(
    () => filterCountedApprovedMembers(directory),
    [directory]
  );

  const minutesDateRoster = useMemo(
    () =>
      deriveAttendanceRosterForDate(
        minDate,
        approvedMembers,
        attendanceRecords,
        meetingResponses
      ),
    [minDate, approvedMembers, attendanceRecords, meetingResponses]
  );

  const meetingDateRoster = useMemo(
    () =>
      deriveAttendanceRosterForDate(
        mDate,
        approvedMembers,
        attendanceRecords,
        meetingResponses
      ),
    [mDate, approvedMembers, attendanceRecords, meetingResponses]
  );

  useEffect(() => {
    if (editingMinuteId) return;
    if (approvedMembers.length === 0 && attendanceRecords.length === 0) return;
    setAttendeesList(minutesDateRoster.presentText);
    setApologiesList(minutesDateRoster.absentApologiesText);
  }, [
    editingMinuteId,
    approvedMembers.length,
    attendanceRecords.length,
    minutesDateRoster.presentText,
    minutesDateRoster.absentApologiesText,
  ]);

  const mondayAttendanceByUid = useMemo(() => {
    const map = new Map<string, AttendanceCheckInRecord>();
    for (const rec of attendanceRecords) {
      if (rec.weekDate === clockState.mondayIso) {
        map.set(rec.memberUid, rec);
      }
    }
    return map;
  }, [attendanceRecords, clockState.mondayIso]);

  const missingCutoffMembers = useMemo(
    () => approvedMembers.filter((m) => !mondayAttendanceByUid.has(m.uid)),
    [approvedMembers, mondayAttendanceByUid]
  );

  const canRunCutoffNow =
    clockState.mondayIso >= AUTO_CUTOFF_ACTIVE_FROM_MONDAY &&
    (!clockState.isMonday || clockState.phase === 'past_cutoff') &&
    missingCutoffMembers.length > 0;

  const handleRunManualCutoffSweep = async () => {
    setCutoffMsg('');
    setCutoffBusy(true);
    try {
      const count = await applyMissedCutoffPenalties({
        weekDate: clockState.mondayIso,
        missingMembers: missingCutoffMembers.map((m) => ({
          uid: m.uid,
          displayName: m.displayName,
        })),
        absencePenaltyKes: groupConfig.absencePenaltyKes,
        actor: currentUser,
      });
      setCutoffMsg(
        count > 0
          ? `Flagged ${count} unchecked member(s) on ${clockState.mondayIso} for Chairperson confirmation (proposed ${formatKes(groupConfig.absencePenaltyKes)}).`
          : 'All approved members already have an attendance check-in recorded for this Monday.'
      );
    } catch (err) {
      setCutoffMsg(err instanceof Error ? err.message : 'Unable to apply cutoff penalties.');
    } finally {
      setCutoffBusy(false);
    }
  };

  const activeMondayMeeting = useMemo(
    () =>
      meetings.find((m) => m.date === clockState.mondayIso && m.status === 'scheduled') ||
      meetings.find((m) => m.date === clockState.mondayIso) ||
      meetings.find((m) => m.status === 'scheduled') ||
      null,
    [meetings, clockState.mondayIso]
  );

  const activeMondayMeetLink = useMemo(
    () =>
      normalizeGoogleMeetUrl(activeMondayMeeting?.meetLink) ||
      normalizeGoogleMeetUrl(groupConfig.mondayMeetLink) ||
      normalizeGoogleMeetUrl(mMeetLink),
    [activeMondayMeeting?.meetLink, groupConfig.mondayMeetLink, mMeetLink]
  );

  const whatsAppReminderText = useMemo(() => {
    const portalOrigin =
      typeof window !== 'undefined'
        ? window.location.origin
        : 'https://success-allies-2026-za.web.app';
    if (activeMondayMeetLink || clockState.isNinePmMeetWindow) {
      return buildMondayMeetWhatsAppText({
        mondayIso: clockState.mondayIso,
        meetingTitle: activeMondayMeeting?.title,
        meetLink: activeMondayMeetLink,
        portalUrl: portalOrigin,
        latePenaltyKes: groupConfig.latePenaltyKes,
        absencePenaltyKes: groupConfig.absencePenaltyKes,
      });
    }
    return [
      `*SUCCESS ALLIES — MONDAY MEETING REMINDER*`,
      `Meeting tonight at *9:10 PM EAT* (${clockState.mondayIso}).`,
      `Check-in opens at *7:00 PM EAT*. Log into the portal and register as *Present* before *9:10 PM EAT* to avoid a late fee (${formatKes(
        groupConfig.latePenaltyKes
      )}) or the automatic *${formatKes(groupConfig.absencePenaltyKes)}* penalty past *9:15 PM EAT*.`,
      `Portal: ${portalOrigin}`,
    ].join('\n');
  }, [
    activeMondayMeetLink,
    activeMondayMeeting?.title,
    clockState.isNinePmMeetWindow,
    clockState.mondayIso,
    groupConfig.absencePenaltyKes,
    groupConfig.latePenaltyKes,
  ]);

  const handleBroadcastMeetNotice = async () => {
    setMeetBroadcastMsg('');
    const link = activeMondayMeetLink;
    if (!link) {
      setMeetBroadcastMsg(
        'Save a valid Google Meet link (https://meet.google.com/...) on the scheduled meeting or in Policy Settings first.'
      );
      return;
    }
    setMeetBroadcastBusy(true);
    try {
      const sent = await broadcastMondayMeetNotifications({
        mondayIso: clockState.mondayIso,
        meetingId: activeMondayMeeting?.id,
        meetingTitle: activeMondayMeeting?.title || 'Monday Cooperative Meeting',
        meetLink: link,
        approvedMembers,
        actor: currentUser,
      });
      setMeetBroadcastMsg(
        `Published 9:00 PM EAT Notice + AllyMember Alert (${link}) to ${sent} approved member(s) for the 9:10 PM EAT bell.`
      );
    } catch (err) {
      setMeetBroadcastMsg(
        err instanceof Error ? err.message : 'Unable to send Google Meet notifications.'
      );
    } finally {
      setMeetBroadcastBusy(false);
    }
  };

  const handleBroadcastNineTenBell = async () => {
    setMeetBroadcastMsg('');
    const link = activeMondayMeetLink;
    if (!link) {
      setMeetBroadcastMsg(
        'Save a valid Google Meet link (https://meet.google.com/...) before triggering the 9:10 PM AllyMember bell.'
      );
      return;
    }
    setMeetBellBusy(true);
    try {
      playMeetingBellChime({ variant: 'alarm_910pm', repeatCount: 2, muted: false });
      const sent = await broadcastNineTenMeetBellNotifications({
        mondayIso: clockState.mondayIso,
        meetingId: activeMondayMeeting?.id,
        meetingTitle: activeMondayMeeting?.title || 'Monday Cooperative Meeting',
        meetLink: link,
        approvedMembers,
        actor: currentUser,
      });
      setMeetBroadcastMsg(
        `Sent 9:10 PM EAT Meeting Start & Ring Alert (${link}) to ${sent} approved member(s) in AllyMember & Portal.`
      );
    } catch (err) {
      setMeetBroadcastMsg(
        err instanceof Error ? err.message : 'Unable to dispatch 9:10 PM ring alert.'
      );
    } finally {
      setMeetBellBusy(false);
    }
  };

  const handleAutoScheduleNextFourMondays = async () => {
    setMeetingMsg('');
    setScheduleNextFourBusy(true);
    try {
      const effectiveLink =
        parseAndNormalizeGoogleMeetInput(mMeetLink) || activeMondayMeetLink || '';
      const result = await autoScheduleWeeklyMeetings({
        weeksCount: 4,
        meetLink: effectiveLink,
        existingMeetings: meetings,
        directory,
        actor: currentUser,
      });
      const skippedCount = Math.max(0, 4 - result.createdCount - result.updatedCount);
      setMeetingMsg(
        `Fortnightly Scheduler complete: created ${result.createdCount} meeting(s), updated ${result.updatedCount} agenda/link(s), skipped ${skippedCount} already-scheduled date(s).`
      );
    } catch (err) {
      setMeetingMsg(
        err instanceof Error ? err.message : 'Unable to auto-schedule upcoming fortnightly meetings.'
      );
    } finally {
      setScheduleNextFourBusy(false);
    }
  };

  const handleSeed2027Fortnightly = async () => {
    setMeetingMsg('');
    setSeed2027Busy(true);
    try {
      const effectiveLink =
        parseAndNormalizeGoogleMeetInput(mMeetLink) || activeMondayMeetLink || '';
      const result = await seedApproved2027FortnightlyMeetings({
        existingMeetings: meetings,
        directory,
        meetLink: effectiveLink,
        actor: currentUser,
      });
      setMeetingMsg(
        `2027–2028 Fortnightly Calendar & Agendas synced: created ${result.createdCount}, updated ${result.updatedCount} agenda(s), preserved ${result.skippedCount} existing meeting(s) (33 sequenced slots from Jan 2027 through Mar 2028).`
      );
    } catch (err) {
      setMeetingMsg(
        err instanceof Error ? err.message : 'Unable to sync approved 2027 fortnightly meetings.'
      );
    } finally {
      setSeed2027Busy(false);
    }
  };

  const handleCopyAndOpenOfficialWhatsAppGroup = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(whatsAppReminderText);
      }
      setMeetBroadcastMsg(
        'Copied Monday notice & Google Meet link to clipboard — paste directly inside the Official WhatsApp Group.'
      );
    } catch {
      setMeetBroadcastMsg(
        'Official WhatsApp Group opened. Copy and paste the meeting notice with the Meet link.'
      );
    }
  };

  const handleSyncMinutesAttendanceFromCheckIns = () => {
    const roster = deriveAttendanceRosterForDate(
      minDate,
      approvedMembers,
      attendanceRecords,
      meetingResponses
    );
    setAttendeesList(roster.presentText);
    setApologiesList(roster.absentApologiesText);
    setMinMsg(
      roster.matchedRecordsCount > 0
        ? `Synced ${roster.presentCount} member(s) present and ${roster.absentCount} absent/apology from ${minDate} Chairperson-verified attendance.`
        : `No check-in records found yet for ${minDate}; populated ${roster.absentCount} member(s) under Did Not Attend.`
    );
  };

  const handleSelectMeetingForMinutes = (mtgId: string) => {
    setSelectedMeetingId(mtgId);
    const mtg = meetings.find((m) => m.id === mtgId);
    if (mtg) {
      setMinNumber(mtg.meetingNumber);
      setMinTitle(mtg.title);
      setMinDate(mtg.date);
      setMinTime(mtg.time);
      setMinVenue(mtg.venue);
      setOpeningPrayerBy(mtg.openingPrayerBy);
      setClosingPrayerBy(mtg.closingPrayerBy);
      setAgendaItems(mtg.agenda);
      const roster = deriveAttendanceRosterForDate(
        mtg.date,
        approvedMembers,
        attendanceRecords,
        meetingResponses,
        mtg.apologiesNote
      );
      setAttendeesList(roster.presentText);
      setApologiesList(roster.absentApologiesText);
    }
  };

  const handleLoadSampleTemplate = (index: number) => {
    const tpl = SAMPLE_HISTORICAL_MEETING_TEMPLATES[index];
    if (!tpl) return;
    setEditingMinuteId(undefined);
    setMinNumber(tpl.meetingNumber);
    setMinTitle(tpl.meetingTitle);
    setMinDate(tpl.meetingDate);
    setMinTime(tpl.meetingTime);
    setMinVenue(tpl.venue);
    setAttendeesList(tpl.attendeesList);
    setApologiesList(tpl.apologiesList);
    setOpeningPrayerBy(tpl.openingPrayerBy);
    setAgendaItems(tpl.agendaItems);
    setDiscussionNotes(tpl.discussionNotes);
    setResolutions(tpl.resolutions);
    setAob(tpl.aob);
    setClosingNote(tpl.closingNote);
    setClosingPrayerBy(tpl.closingPrayerBy);
    setFormattedDocument(
      formatFormalMinutes({
        ...tpl,
        authoredByName: currentUser.displayName,
      })
    );
    setMinMsg('Loaded sample test meeting notes. Select or create a linked meeting before saving.');
  };

  const handleImportHistoricalOctNov = async () => {
    setMinErr('');
    setMinMsg('');
    setHistBusy(true);
    try {
      const { imported, skipped } = await importHistoricalMinutesArchive(currentUser);
      setMinMsg(
        imported > 0
          ? `Imported ${imported} Oct–Nov 2026 historical meeting & minute record(s) (${skipped} already present). All records remain Submitted for Chairperson review.`
          : 'All four Oct–Nov 2026 historical meeting & minute records are already in the register.'
      );
    } catch (err) {
      setMinErr(err instanceof Error ? err.message : 'Unable to import Oct–Nov 2026 minutes.');
    } finally {
      setHistBusy(false);
    }
  };

  const handleGenerateFormatted = () => {
    const docText = formatFormalMinutes({
      meetingNumber: minNumber,
      meetingTitle: minTitle,
      meetingDate: minDate,
      meetingTime: minTime,
      venue: minVenue,
      attendeesList,
      apologiesList,
      openingPrayerBy,
      agendaItems,
      discussionNotes,
      resolutions,
      aob,
      closingNote,
      closingPrayerBy,
      authoredByName: currentUser.displayName,
    });
    setFormattedDocument(docText);
    setMinMsg('Formal minutes generated strictly from entered notes (no facts fabricated).');
  };

  const filteredMinutes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return minutes.filter((m) => {
      if (statusFilter !== 'all' && m.status !== statusFilter) return false;
      if (!q) return true;
      return (
        m.meetingTitle.toLowerCase().includes(q) ||
        m.meetingNumber.toLowerCase().includes(q) ||
        m.meetingDate.includes(q) ||
        m.discussionNotes.toLowerCase().includes(q) ||
        m.resolutions.toLowerCase().includes(q)
      );
    });
  }, [minutes, search, statusFilter]);

  const draftOrReturnedCount = useMemo(
    () => minutes.filter((m) => m.status === 'draft' || m.status === 'rejected').length,
    [minutes]
  );
  const submittedCount = useMemo(
    () => minutes.filter((m) => m.status === 'submitted').length,
    [minutes]
  );
  const approvedCount = useMemo(
    () => minutes.filter((m) => m.status === 'approved' || m.status === 'archived').length,
    [minutes]
  );

  const handleSaveMeeting = async (e: React.FormEvent) => {
    e.preventDefault();
    setMeetingMsg('');
    setMeetingBusy(true);
    try {
      const id = await saveMeeting(
        {
          meetingNumber: meetingNumber.trim() || nextAutoMeetingCode,
          title: mTitle,
          date: mDate,
          time: mTime,
          venue: mVenue,
          status: mStatus,
          chairpersonName: mChair,
          secretaryName: mSec,
          openingPrayerBy: mOpenPrayer,
          closingPrayerBy: mClosePrayer,
          agenda: mAgenda,
          attendeesCount: meetingDateRoster.presentCount,
          apologiesNote: meetingDateRoster.rollCallSummary,
          meetLink: parseAndNormalizeGoogleMeetInput(mMeetLink) || mMeetLink.trim(),
        },
        currentUser,
        editingMeetingId
      );

      setSelectedMeetingId(id);
      setEditingMeetingId(undefined);
      setMeetingCodeTouched(false);
      setMinNumber(meetingNumber.trim() || nextAutoMeetingCode);
      setMeetingMsg('Meeting saved and logged with automated attendance summary.');
    } catch (err) {
      setMeetingMsg(err instanceof Error ? err.message : 'Failed to save meeting.');
    } finally {
      setMeetingBusy(false);
    }
  };

  const handleSaveMinutes = async (targetStatus: 'draft' | 'submitted') => {
    setMinMsg('');
    setMinErr('');
    if (!selectedMeetingId) {
      setMinErr('Please create or select a linked meeting record first.');
      return;
    }
    if (minTitle.trim().length < 3 || !minNumber.trim()) {
      setMinErr('Meeting number and title are required.');
      return;
    }
    const generated =
      formattedDocument.trim() ||
      formatFormalMinutes({
        meetingNumber: minNumber,
        meetingTitle: minTitle,
        meetingDate: minDate,
        meetingTime: minTime,
        venue: minVenue,
        attendeesList,
        apologiesList,
        openingPrayerBy,
        agendaItems,
        discussionNotes,
        resolutions,
        aob,
        closingNote,
        closingPrayerBy,
        authoredByName: currentUser.displayName,
      });

    setMinBusy(true);
    try {
      const savedId = await saveMinutes(
        {
          meetingId: selectedMeetingId,
          meetingNumber: minNumber,
          meetingTitle: minTitle,
          meetingDate: minDate,
          meetingTime: minTime,
          venue: minVenue,
          attendeesList,
          apologiesList,
          openingPrayerBy,
          agendaItems,
          discussionNotes,
          resolutions,
          aob,
          closingNote,
          closingPrayerBy,
          formattedDocument: generated,
          status: targetStatus,
          rejectionReason: '',
        },
        currentUser,
        editingMinuteId,
        directory
      );
      setEditingMinuteId(savedId);
      setFormattedDocument(generated);
      setMinMsg(
        targetStatus === 'submitted'
          ? 'Minutes submitted and Chairperson notified for approval.'
          : 'Draft minutes saved.'
      );
    } catch (err) {
      setMinErr(err instanceof Error ? err.message : 'Unable to save minutes.');
    } finally {
      setMinBusy(false);
    }
  };

  const draftMinutesReady = useMemo(
    () => minutes.filter((m) => m.status === 'draft'),
    [minutes]
  );

  const handleDirectSubmitDraftToChairperson = async (m: MinutesRecord) => {
    setMinMsg('');
    setMinErr('');
    setMinBusy(true);
    try {
      const formatted =
        m.formattedDocument?.trim() ||
        formatFormalMinutes({
          meetingNumber: m.meetingNumber,
          meetingTitle: m.meetingTitle,
          meetingDate: m.meetingDate,
          meetingTime: m.meetingTime,
          venue: m.venue,
          attendeesList: m.attendeesList,
          apologiesList: m.apologiesList,
          openingPrayerBy: m.openingPrayerBy,
          agendaItems: m.agendaItems,
          discussionNotes: m.discussionNotes,
          resolutions: m.resolutions,
          aob: m.aob,
          closingNote: m.closingNote,
          closingPrayerBy: m.closingPrayerBy,
          authoredByName: currentUser.displayName,
        });
      await saveMinutes(
        {
          meetingId: m.meetingId,
          meetingNumber: m.meetingNumber,
          meetingTitle: m.meetingTitle,
          meetingDate: m.meetingDate,
          meetingTime: m.meetingTime,
          venue: m.venue,
          attendeesList: m.attendeesList,
          apologiesList: m.apologiesList,
          openingPrayerBy: m.openingPrayerBy,
          agendaItems: m.agendaItems,
          discussionNotes: m.discussionNotes,
          resolutions: m.resolutions,
          aob: m.aob,
          closingNote: m.closingNote,
          closingPrayerBy: m.closingPrayerBy,
          formattedDocument: formatted,
          status: 'submitted',
          rejectionReason: '',
        },
        currentUser,
        m.id,
        directory
      );
      setMinMsg(
        `Draft minutes ${m.meetingNumber} (${m.meetingTitle}) sent directly to Chairperson for approval.`
      );
    } catch (err) {
      setMinErr(err instanceof Error ? err.message : 'Unable to send draft to Chairperson.');
    } finally {
      setMinBusy(false);
    }
  };

  const editExistingMinute = (m: MinutesRecord) => {
    setEditingMinuteId(m.id);
    setSelectedMeetingId(m.meetingId);
    setMinNumber(m.meetingNumber);
    setMinTitle(m.meetingTitle);
    setMinDate(m.meetingDate);
    setMinTime(m.meetingTime);
    setMinVenue(m.venue);
    setAttendeesList(m.attendeesList);
    setApologiesList(m.apologiesList);
    setOpeningPrayerBy(m.openingPrayerBy);
    setAgendaItems(m.agendaItems);
    setDiscussionNotes(m.discussionNotes);
    setResolutions(m.resolutions);
    setAob(m.aob);
    setClosingNote(m.closingNote);
    setClosingPrayerBy(m.closingPrayerBy);
    setFormattedDocument(m.formattedDocument);
    setTab('minutes');
  };

  const currentDraftWhatsAppText = formatWhatsAppMinutes({
    meetingNumber: minNumber || 'SA-MTG',
    meetingTitle: minTitle || 'Group Meeting',
    meetingDate: minDate,
    meetingTime: minTime,
    venue: minVenue,
    attendeesList,
    apologiesList,
    openingPrayerBy,
    agendaItems,
    discussionNotes,
    resolutions,
    aob,
    closingNote,
    closingPrayerBy,
    authoredByName: currentUser.displayName,
    approvedByName: '',
  });

  return (
    <div className="space-y-6">
      {/* Executive Secretariat Header */}
      <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
            Secretariat & Official Records Desk · {currentUser.displayName} ({currentUser.memberCode})
          </div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-[#14231B] dark:text-[#EAF2EC]">
            Meetings, Attendance & Formal Minutes Studio
          </h1>
          <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] max-w-2xl">
            Schedule {groupConfig.meetingDay} meetings ({groupConfig.meetingTime}), record member
            attendance & apologies, format fact-preserved minutes, and submit records for
            Chairperson sign-off.
          </p>
        </div>
        <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] shrink-0">
          Absence penalty{' '}
          <strong className="font-mono-num text-[#14231B] dark:text-[#EAF2EC]">
            {groupConfig.absencePenaltyKes} KES
          </strong>{' '}
          · Late{' '}
          <strong className="font-mono-num text-[#14231B] dark:text-[#EAF2EC]">
            {groupConfig.latePenaltyKes} KES
          </strong>
        </div>
      </div>

      {/* 4-Metric Secretariat Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4 sm:p-5">
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">Scheduled & Held Meetings</div>
          <div className="font-mono-num text-2xl font-bold text-[#14231B] dark:text-[#EAF2EC] mt-1.5">
            {meetings.length}
          </div>
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-1">
            {meetings.filter((m) => m.status === 'scheduled').length} upcoming scheduled
          </div>
        </div>
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4 sm:p-5">
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">Drafts & Returned Revisions</div>
          <div className="font-mono-num text-2xl font-bold text-[#A56D0A] dark:text-[#FBBF24] mt-1.5">
            {draftOrReturnedCount}
          </div>
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-1">
            Ready for Secretary editing
          </div>
        </div>
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4 sm:p-5">
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">Awaiting Chair Sign-Off</div>
          <div className="font-mono-num text-2xl font-bold text-[#14231B] dark:text-[#EAF2EC] mt-1.5">
            {submittedCount}
          </div>
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-1">
            Submitted to Chairperson queue
          </div>
        </div>
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4 sm:p-5">
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">Published Official Minutes</div>
          <div className="font-mono-num text-2xl font-bold text-[#0E6B38] dark:text-[#6EE7A0] mt-1.5">
            {approvedCount}
          </div>
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-1">
            Visible to all approved members
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg">
          <button
            type="button"
            onClick={() => setTab('minutes')}
            className={`px-3.5 py-2 min-h-[44px] rounded-md text-xs font-semibold cursor-pointer ${
              tab === 'minutes'
                ? 'bg-white dark:bg-[#1E3125] text-[#14231B] dark:text-[#EAF2EC] shadow-xs'
                : 'text-[#4B5E52] dark:text-[#9DB0A2]'
            }`}
          >
            Minutes Studio & Archive ({minutes.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('meetings')}
            className={`px-3.5 py-2 min-h-[44px] rounded-md text-xs font-semibold cursor-pointer ${
              tab === 'meetings'
                ? 'bg-white dark:bg-[#1E3125] text-[#14231B] dark:text-[#EAF2EC] shadow-xs'
                : 'text-[#4B5E52] dark:text-[#9DB0A2]'
            }`}
          >
            Meetings & Attendance ({meetings.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('agendas')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[44px] rounded-md text-xs font-semibold cursor-pointer ${
              tab === 'agendas'
                ? 'bg-white dark:bg-[#1E3125] text-[#0E6B38] dark:text-[#6EE7A0] shadow-xs'
                : 'text-[#4B5E52] dark:text-[#9DB0A2]'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5 shrink-0" />
            <span>2027 Agendas ({APPROVED_2027_MEETINGS.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('dispatch')}
            className={`px-3.5 py-2 min-h-[44px] rounded-md text-xs font-semibold cursor-pointer ${
              tab === 'dispatch'
                ? 'bg-white dark:bg-[#1E3125] text-[#14231B] dark:text-[#EAF2EC] shadow-xs'
                : 'text-[#4B5E52] dark:text-[#9DB0A2]'
            }`}
          >
            Allies Dispatch & SAVA SMS ({smsDispatchLogs.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('treasury_approvals')}
            className={`px-3.5 py-2 min-h-[44px] rounded-md text-xs font-semibold cursor-pointer ${
              tab === 'treasury_approvals'
                ? 'bg-white dark:bg-[#1E3125] text-[#0E6B38] dark:text-[#6EE7A0] shadow-xs'
                : 'text-[#4B5E52] dark:text-[#9DB0A2]'
            }`}
          >
            Treasury Approvals ({treasuryCommands.filter((c) => c.status === 'AWAITING_APPROVAL').length})
          </button>
        </div>
      </div>

      {tab === 'meetings' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleSaveMeeting}
            className="lg:col-span-5 bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                <CalendarPlus className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                {editingMeetingId ? 'Edit Meeting Record' : 'Schedule / Record Meeting'}
              </h2>
              {editingMeetingId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingMeetingId(undefined);
                    setMeetingCodeTouched(false);
                    setMeetingNumber(nextAutoMeetingCode);
                  }}
                  className="text-xs text-[#0E6B38] dark:text-[#6EE7A0] underline cursor-pointer"
                >
                  New
                </button>
              )}
            </div>

            {meetingMsg && (
              <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-xs text-emerald-900 dark:text-emerald-200">
                {meetingMsg}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                    Meeting No.
                  </label>
                  <span className="text-[10px] font-mono-num text-[#0E6B38] dark:text-[#6EE7A0]">
                    Auto: {nextAutoMeetingCode}
                  </span>
                </div>
                <input
                  required
                  maxLength={24}
                  value={meetingNumber}
                  onChange={(e) => {
                    setMeetingCodeTouched(true);
                    setMeetingNumber(e.target.value);
                  }}
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Status
                </label>
                <select
                  value={mStatus}
                  onChange={(e) => setMStatus(e.target.value as MeetingRecord['status'])}
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC]"
                >
                  <option value="scheduled">Scheduled</option>
                  <option value="completed">Completed</option>
                  <option value="archived">Archived</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                Meeting Title
              </label>
              <input
                required
                minLength={3}
                maxLength={140}
                value={mTitle}
                onChange={(e) => setMTitle(e.target.value)}
                placeholder="e.g. Fortnightly Cooperative Review"
                className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Date
                </label>
                <input
                  type="date"
                  required
                  value={mDate}
                  onChange={(e) => setMDate(e.target.value)}
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Time (Configurable)
                </label>
                <input
                  required
                  maxLength={24}
                  value={mTime}
                  onChange={(e) => setMTime(e.target.value)}
                  placeholder="9:10 PM EAT"
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                Venue / Platform
              </label>
              <input
                required
                maxLength={140}
                value={mVenue}
                onChange={(e) => setMVenue(e.target.value)}
                className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
              />
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="block text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                  Google Meet / Backup Link (8:10 AM &amp; 9:00 PM EAT Notices · 9:10 PM Start)
                </label>
                <div className="flex flex-wrap items-center gap-3">
                  <a
                    href={getGoogleCalendarWeeklyMeetUrl({
                      mondayIso: mDate || clockState.mondayIso,
                      meetingTitle: mTitle.trim() || 'Success Allies Fortnightly Cooperative Meeting',
                      portalUrl:
                        typeof window !== 'undefined'
                          ? window.location.origin
                          : 'https://success-allies-2026-za.web.app',
                    })}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:underline"
                  >
                    <CalendarPlus className="w-3 h-3" />
                    Recurring Fortnightly (14d)
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <a
                    href={GOOGLE_MEET_NEW_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2] hover:underline"
                  >
                    <Video className="w-3 h-3" />
                    Instant Meet
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>
              <input
                type="text"
                maxLength={500}
                value={mMeetLink}
                onChange={(e) => {
                  const raw = e.target.value;
                  const parsed = parseAndNormalizeGoogleMeetInput(raw);
                  setMMeetLink(parsed && raw.length > parsed.length + 3 ? parsed : raw);
                }}
                onBlur={() => {
                  const parsed = parseAndNormalizeGoogleMeetInput(mMeetLink);
                  if (parsed) setMMeetLink(parsed);
                }}
                placeholder="Paste https://meet.google.com/xxx-xxxx-xxx or full Google Calendar invite"
                className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
              />
              <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                On scheduled fortnightly meeting Mondays (every 14 days from 4 Jan 2027), the portal posts the day&apos;s agenda &amp; unique link at 8:10 AM EAT &amp; 9:00 PM EAT across Portal, AllyMember &amp; Allies Dispatch SMS for the 9:10 PM EAT meeting.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Opening Prayer
                </label>
                <input
                  maxLength={80}
                  value={mOpenPrayer}
                  onChange={(e) => setMOpenPrayer(e.target.value)}
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Closing Prayer
                </label>
                <input
                  maxLength={80}
                  value={mClosePrayer}
                  onChange={(e) => setMClosePrayer(e.target.value)}
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                Chairperson
              </label>
              <input
                maxLength={80}
                value={mChair}
                onChange={(e) => setMChair(e.target.value)}
                className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
              />
            </div>

            <div className="p-3 rounded-lg bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                  Automated Attendance &amp; Apologies ({mDate})
                </span>
                <span className="font-mono-num font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
                  {meetingDateRoster.presentCount} Present · {meetingDateRoster.absentCount} Absent/Apology
                </span>
              </div>
              <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                Read-only sync from member check-ins, apologies &amp; Chairperson confirmations. Secretary cannot manually override roll call or post penalties.
              </p>
              <div className="text-[11px] text-[#14231B] dark:text-[#EAF2EC]">
                {meetingDateRoster.rollCallSummary || 'No check-ins recorded yet for this date.'}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                Agenda
              </label>
              <textarea
                rows={3}
                maxLength={2000}
                value={mAgenda}
                onChange={(e) => setMAgenda(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
              />
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="submit"
                disabled={meetingBusy}
                className="flex-1 py-2.5 min-h-[44px] rounded-lg bg-[#0E6B38] text-white text-xs font-semibold hover:bg-[#0B572D] disabled:opacity-60 cursor-pointer"
              >
                {meetingBusy ? 'Saving...' : editingMeetingId ? 'Update Meeting' : 'Save Meeting'}
              </button>
              <button
                type="button"
                disabled={scheduleNextFourBusy}
                onClick={() => void handleAutoScheduleNextFourMondays()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-3 min-h-[44px] rounded-lg border border-[#0E6B38] dark:border-[#6EE7A0] text-[#0E6B38] dark:text-[#6EE7A0] text-xs font-semibold hover:bg-emerald-50 dark:hover:bg-emerald-950/30 disabled:opacity-60 cursor-pointer"
              >
                <CalendarPlus className="w-3.5 h-3.5" />
                {scheduleNextFourBusy ? 'Scheduling...' : 'Auto-Schedule Next 4 Mondays'}
              </button>
            </div>
            <button
              type="button"
              disabled={seed2027Busy}
              onClick={() => void handleSeed2027Fortnightly()}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-3 min-h-[42px] rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-[#0E6B38]/40 dark:border-[#6EE7A0]/40 text-[#0E6B38] dark:text-[#6EE7A0] text-xs font-semibold hover:bg-emerald-100 dark:hover:bg-emerald-950/50 disabled:opacity-60 cursor-pointer"
            >
              <CalendarPlus className="w-3.5 h-3.5" />
              {seed2027Busy
                ? 'Syncing 2027–2028 Schedule...'
                : 'Sync All 33 Fortnightly Meetings (2027–2028)'}
            </button>
          </form>

          <div className="lg:col-span-7 space-y-6">
            <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                    <Clock className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                    Monday Portal Check-In Monitor ({clockState.mondayIso})
                  </h2>
                  <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                    {clockState.timeFormatted} · {clockState.countdownLabel}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {activeMondayMeetLink && (
                    <a
                      href={activeMondayMeetLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold"
                    >
                      <Video className="w-3.5 h-3.5" />
                      Join Meet
                    </a>
                  )}
                  <button
                    type="button"
                    disabled={meetBroadcastBusy || !activeMondayMeetLink}
                    onClick={() => void handleBroadcastMeetNotice()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-[#0E6B38] dark:border-[#6EE7A0] text-[#0E6B38] dark:text-[#6EE7A0] text-xs font-semibold hover:bg-emerald-50 dark:hover:bg-emerald-950/30 disabled:opacity-50 cursor-pointer"
                  >
                    <Bell className="w-3.5 h-3.5" />
                    {meetBroadcastBusy ? 'Sending...' : 'Notify Members (9 PM Meet)'}
                  </button>
                  <button
                    type="button"
                    disabled={meetBellBusy || !activeMondayMeetLink}
                    onClick={() => void handleBroadcastNineTenBell()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-[#A56D0A] dark:border-[#FBBF24] text-[#A56D0A] dark:text-[#FBBF24] text-xs font-semibold hover:bg-amber-50 dark:hover:bg-amber-950/30 disabled:opacity-50 cursor-pointer"
                  >
                    <BellRing className="w-3.5 h-3.5" />
                    {meetBellBusy ? 'Ringing...' : 'Ring 9:10 PM Bell'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      playMeetingBellChime({ variant: 'alarm_910pm', repeatCount: 2, muted: false })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#14231B] dark:text-[#EAF2EC] text-xs font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
                  >
                    <Volume2 className="w-3.5 h-3.5 text-[#0E6B38] dark:text-[#6EE7A0]" />
                    Test Sound
                  </button>
                  <a
                    href={OFFICIAL_WHATSAPP_GROUP_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => void handleCopyAndOpenOfficialWhatsAppGroup()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/30 text-[#0E6B38] dark:text-[#6EE7A0] text-xs font-semibold hover:bg-emerald-100 dark:hover:bg-emerald-950/50"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Copy Notice &amp; Open WhatsApp Group
                  </a>
                  <a
                    href={getWhatsAppShareUrl(whatsAppReminderText)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#A56D0A] dark:text-[#FBBF24] text-xs font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125]"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    Forward via WhatsApp
                  </a>
                  {canRunCutoffNow && (
                    <button
                      type="button"
                      disabled={cutoffBusy}
                      onClick={() => void handleRunManualCutoffSweep()}
                      className="px-3 py-2 min-h-[40px] rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                    >
                      {cutoffBusy
                        ? 'Flagging...'
                        : `Flag 9:15 PM Cutoff (${missingCutoffMembers.length})`}
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-2 pt-1">
                {getMondayMeetScheduleStages(clockState).map((stage) => (
                  <div
                    key={stage.key}
                    className={`rounded-lg border p-2.5 text-[11px] space-y-0.5 ${
                      stage.state === 'active'
                        ? 'border-[#0E6B38] dark:border-[#6EE7A0] bg-emerald-50/70 dark:bg-emerald-950/30'
                        : stage.state === 'completed'
                          ? 'border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] opacity-80'
                          : 'border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 font-mono-num font-bold text-[#14231B] dark:text-[#EAF2EC]">
                      <span>{stage.timeLabel}</span>
                      <span
                        className={
                          stage.state === 'active'
                            ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                            : stage.state === 'completed'
                              ? 'text-[#4B5E52] dark:text-[#9DB0A2]'
                              : 'text-[#A56D0A] dark:text-[#FBBF24]'
                        }
                      >
                        {stage.state === 'active'
                          ? 'LIVE'
                          : stage.state === 'completed'
                            ? 'DONE'
                            : 'NEXT'}
                      </span>
                    </div>
                    <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">{stage.label}</div>
                    <div className="text-[#4B5E52] dark:text-[#9DB0A2] leading-snug">{stage.detail}</div>
                  </div>
                ))}
              </div>

              {(cutoffMsg || meetBroadcastMsg) && (
                <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-xs text-emerald-900 dark:text-emerald-200 space-y-1">
                  {meetBroadcastMsg && <div>{meetBroadcastMsg}</div>}
                  {cutoffMsg && <div>{cutoffMsg}</div>}
                </div>
              )}
            </div>

            {/* Secretary Visual Attendance & Punctuality Analytics Card */}
            {(() => {
              const totalAtt = attendanceRecords.length;
              const presentAtt = attendanceRecords.filter((r) => r.status === 'present' || r.status === 'late').length;
              const lateAtt = attendanceRecords.filter((r) => r.status === 'late').length;
              const absentAtt = attendanceRecords.filter((r) => r.status === 'absent_cutoff').length;
              const apologyAtt = attendanceRecords.filter((r) => r.status === 'absent_apology').length;
              const attendanceRate = totalAtt > 0 ? Math.round((presentAtt / totalAtt) * 100) : 0;
              return (
                <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC] flex items-center gap-2">
                        <Users className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                        Attendance &amp; Punctuality Analytics
                      </h3>
                      <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                        Fortnightly attendance compliance and member punctuality distribution across all recorded sittings.
                      </p>
                    </div>
                    <span className="px-3 py-1 rounded-full bg-emerald-100 dark:bg-emerald-900/40 text-[#0E6B38] dark:text-[#6EE7A0] text-xs font-bold font-mono-num">
                      {attendanceRate}% Present Rate
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-3 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018]">
                      <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">Present / On-Time</div>
                      <div className="font-display font-bold text-xl text-[#0E6B38] dark:text-[#6EE7A0] mt-1 font-mono-num">
                        {presentAtt - lateAtt}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018]">
                      <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">Late Arrivals (KES 50)</div>
                      <div className="font-display font-bold text-xl text-[#C88A14] dark:text-[#FBBF24] mt-1 font-mono-num">
                        {lateAtt}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018]">
                      <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">Absent No Apology</div>
                      <div className="font-display font-bold text-xl text-rose-600 dark:text-rose-400 mt-1 font-mono-num">
                        {absentAtt}
                      </div>
                    </div>
                    <div className="p-3 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018]">
                      <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">Apologies Registered</div>
                      <div className="font-display font-bold text-xl text-[#14231B] dark:text-[#EAF2EC] mt-1 font-mono-num">
                        {apologyAtt}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs font-semibold text-[#4B5E52] dark:text-[#9DB0A2]">
                      <span>Overall Presence vs Absence Breakdown</span>
                      <span className="font-mono-num">{totalAtt} Total Records</span>
                    </div>
                    <div className="w-full h-3 bg-[#E5ECE5] dark:bg-[#203427] rounded-full overflow-hidden flex">
                      <div
                        className="bg-[#0E6B38] dark:bg-[#6EE7A0] transition-all duration-500"
                        style={{ width: `${totalAtt > 0 ? (presentAtt / totalAtt) * 100 : 0}%` }}
                        title="Present & Late"
                      />
                      <div
                        className="bg-amber-500 transition-all duration-500"
                        style={{ width: `${totalAtt > 0 ? (apologyAtt / totalAtt) * 100 : 0}%` }}
                        title="Apology"
                      />
                      <div
                        className="bg-rose-500 transition-all duration-500"
                        style={{ width: `${totalAtt > 0 ? (absentAtt / totalAtt) * 100 : 0}%` }}
                        title="Absent"
                      />
                    </div>
                  </div>
                </div>
              );
            })()}

            <MondayAttendanceMarker
              currentUser={currentUser}
              approvedMembers={approvedMembers}
              attendanceRecords={attendanceRecords}
              meetingResponses={meetingResponses}
              meetings={meetings}
              groupConfig={groupConfig}
              clockState={clockState}
              title="Monday Attendance Marking, Timestamps & Live Quorum"
            />

            <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                  Meeting History & Schedule
                </h2>
                <span className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                  Approved members in directory: {directory.length}
                </span>
              </div>

            {uniqueMeetings.length === 0 ? (
              <PortalEmptyState
                icon={CalendarPlus}
                title="No meetings scheduled yet"
                description="Schedule your first fortnightly Monday sitting on the left or sync the stored 2027–2028 agenda roadmap."
              />
            ) : (
              <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                {uniqueMeetings.map((mtg) => (
                  <div key={mtg.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                          {mtg.meetingNumber} — {mtg.title}
                        </span>
                        <StatusIndicator
                          tone={
                            mtg.status === 'completed'
                              ? 'emerald'
                              : mtg.status === 'archived'
                                ? 'slate'
                                : 'amber'
                          }
                          label={
                            mtg.status === 'completed'
                              ? 'Completed'
                              : mtg.status === 'archived'
                                ? 'Archived'
                                : 'Scheduled'
                          }
                        />
                      </div>
                      <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                        <span className="font-mono-num">{formatPortalDateTimeEat(mtg.date, mtg.time)}</span>
                        {mtg.venue ? ` · ${mtg.venue}` : ''} · Attendees: {mtg.attendeesCount}
                      </div>
                      {normalizeGoogleMeetUrl(mtg.meetLink) && (
                        <div>
                          <a
                            href={normalizeGoogleMeetUrl(mtg.meetLink)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[#0E6B38] dark:text-[#6EE7A0] font-semibold hover:underline"
                          >
                            <Video className="w-3 h-3" />
                            Join Google Meet ({normalizeGoogleMeetUrl(mtg.meetLink)})
                          </a>
                        </div>
                      )}
                      {mtg.apologiesNote && (
                        <div className="text-[#A56D0A] dark:text-[#FBBF24]">Notes: {mtg.apologiesNote}</div>
                      )}
                      {(() => {
                        const responses = meetingResponses.filter((r) => r.meetingId === mtg.id);
                        if (responses.length === 0) return null;
                        const attendingList = responses.filter((r) => r.responseStatus === 'attending');
                        const apologyList = responses.filter((r) => r.responseStatus === 'apology');
                        return (
                          <div className="pt-1 space-y-0.5 text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                            <div>
                              <strong className="text-[#0E6B38] dark:text-[#6EE7A0]">
                                Confirmed ({attendingList.length}):
                              </strong>{' '}
                              {attendingList.map((r) => r.memberName).join(', ') || 'None yet'}
                            </div>
                            {apologyList.length > 0 && (
                              <div className="text-[#A56D0A] dark:text-[#FBBF24]">
                                <strong>Apologies ({apologyList.length}):</strong>{' '}
                                {apologyList
                                  .map((r) => `${r.memberName} (${r.apologyReason})`)
                                  .join(' · ')}
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          if (mtg.id) handleSelectMeetingForMinutes(mtg.id);
                          setTab('minutes');
                        }}
                        className="px-3 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] text-white text-xs font-semibold hover:bg-[#0B572D] cursor-pointer"
                      >
                        Draft Minutes
                      </button>
                      {mtg.status !== 'archived' && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingMeetingId(mtg.id);
                            setMeetingCodeTouched(true);
                            setMeetingNumber(mtg.meetingNumber);
                            setMTitle(mtg.title);
                            setMDate(mtg.date);
                            setMTime(mtg.time);
                            setMVenue(mtg.venue);
                            setMStatus(mtg.status);
                            setMChair(mtg.chairpersonName);
                            setMSec(mtg.secretaryName);
                            setMOpenPrayer(mtg.openingPrayerBy);
                            setMClosePrayer(mtg.closingPrayerBy);
                            setMAgenda(mtg.agenda);
                            setMMeetLink(mtg.meetLink || '');
                          }}
                          className="px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#14231B] dark:text-[#EAF2EC] text-xs font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
                        >
                          Edit
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
            </div>
          </div>
        </div>
      )}

      {tab === 'minutes' && (
        <div className="space-y-4">
          {draftMinutesReady.length > 0 && (
            <div className="bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800 rounded-xl p-4 space-y-2.5 text-xs">
              <div className="flex items-center gap-2 font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
                <Sparkles className="w-4 h-4 shrink-0" />
                <span>
                  {draftMinutesReady.length} Draft Minute Record{draftMinutesReady.length === 1 ? '' : 's'} Ready to Preview, Edit or Send to Chairperson
                </span>
              </div>
              <div className="space-y-2">
                {draftMinutesReady.map((draftItem) => (
                  <div
                    key={draftItem.id}
                    className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-[#132018] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC] truncate">
                        {draftItem.meetingNumber} · {draftItem.meetingTitle}
                      </div>
                      <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                        {draftItem.meetingDate} · {draftItem.meetingTime} · Draft ready for Secretary review
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => editExistingMinute(draftItem)}
                        className="px-3 py-1.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#14231B] dark:text-[#EAF2EC] font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
                      >
                        Preview &amp; Edit
                      </button>
                      <button
                        type="button"
                        disabled={minBusy}
                        onClick={() => void handleDirectSubmitDraftToChairperson(draftItem)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] disabled:opacity-50 text-white font-semibold cursor-pointer"
                      >
                        <Send className="w-3 h-3" />
                        Send Directly to Chairperson
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          <details className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 rounded-xl p-4 text-xs text-amber-900 dark:text-amber-200">
            <summary className="font-semibold cursor-pointer flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              Historical Record Verification Cautions (Click to view Secretary checks)
            </summary>
            <ul className="list-disc pl-5 mt-2 space-y-1">
              {HISTORICAL_RECORD_CAUTIONS.map((caution) => (
                <li key={caution}>{caution}</li>
              ))}
            </ul>
          </details>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                  <FileText className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                  {editingMinuteId ? 'Edit Minutes Record' : 'New Structured Meeting Minutes'}
                </h2>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={histBusy}
                    onClick={() => void handleImportHistoricalOctNov()}
                    className="px-2.5 py-1.5 rounded border border-[#0E6B38] dark:border-[#6EE7A0] text-[#0E6B38] dark:text-[#6EE7A0] text-[11px] font-semibold hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer disabled:opacity-60"
                  >
                    {histBusy ? 'Importing Archive...' : 'Import Oct–Nov 2026 Archive'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleLoadSampleTemplate(0)}
                    className="px-2.5 py-1.5 rounded border border-[#DCE5DC] dark:border-[#2A3D30] text-[#14231B] dark:text-[#EAF2EC] text-[11px] font-medium hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
                  >
                    Load Sample 1
                  </button>
                  <button
                    type="button"
                    onClick={() => handleLoadSampleTemplate(1)}
                    className="px-2.5 py-1.5 rounded border border-[#DCE5DC] dark:border-[#2A3D30] text-[#14231B] dark:text-[#EAF2EC] text-[11px] font-medium hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
                  >
                    Load Sample 2
                  </button>
                </div>
              </div>

              {minErr && (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-800 dark:text-red-200">
                  {minErr}
                </div>
              )}
              {minMsg && (
                <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-xs text-emerald-900 dark:text-emerald-200">
                  {minMsg}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Linked Meeting Record
                </label>
                <select
                  value={selectedMeetingId}
                  onChange={(e) => handleSelectMeetingForMinutes(e.target.value)}
                  className="w-full px-3 py-2 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC]"
                >
                  <option value="">-- Select a meeting (create one in Meetings tab first) --</option>
                  {uniqueMeetings.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.meetingNumber} · {m.title} ({m.date})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                    Meeting Ref
                  </label>
                  <input
                    maxLength={24}
                    value={minNumber}
                    onChange={(e) => setMinNumber(e.target.value)}
                    placeholder="SA-MTG-001"
                    className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                    Date
                  </label>
                  <input
                    type="date"
                    value={minDate}
                    onChange={(e) => setMinDate(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                    Time
                  </label>
                  <input
                    maxLength={24}
                    value={minTime}
                    onChange={(e) => setMinTime(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                    Title
                  </label>
                  <input
                    maxLength={140}
                    value={minTitle}
                    onChange={(e) => setMinTitle(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                    Venue / Platform
                  </label>
                  <input
                    maxLength={140}
                    value={minVenue}
                    onChange={(e) => setMinVenue(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                  />
                </div>
              </div>

              <div className="p-3 rounded-lg bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                    <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                      Auto-Attendance for {minDate}:
                    </span>{' '}
                    {minutesDateRoster.presentCount} Registered Present ·{' '}
                    {minutesDateRoster.absentCount} Did Not Attend
                  </div>
                  <button
                    type="button"
                    onClick={handleSyncMinutesAttendanceFromCheckIns}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#0E6B38]/40 dark:border-[#6EE7A0]/40 bg-white dark:bg-[#121F17] text-[11px] font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Sync Attendance from Check-Ins
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                      Members Present (Auto-Synced Read-Only)
                    </label>
                    <input
                      readOnly
                      maxLength={600}
                      value={attendeesList}
                      placeholder="Auto-populated from Chairperson-verified attendance"
                      className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white/70 dark:bg-[#121F17]/70 text-[#14231B] dark:text-[#EAF2EC] text-xs cursor-default"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                      Did Not Attend / Apologies (Auto-Synced Read-Only)
                    </label>
                    <input
                      readOnly
                      maxLength={400}
                      value={apologiesList}
                      placeholder="Auto-populated from absences & member apologies"
                      className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white/70 dark:bg-[#121F17]/70 text-[#14231B] dark:text-[#EAF2EC] text-xs cursor-default"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                    Opening Prayer Leader
                  </label>
                  <input
                    value={openingPrayerBy}
                    onChange={(e) => setOpeningPrayerBy(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                    Closing Prayer Leader
                  </label>
                  <input
                    value={closingPrayerBy}
                    onChange={(e) => setClosingPrayerBy(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Agenda Items
                </label>
                <textarea
                  rows={2}
                  value={agendaItems}
                  onChange={(e) => setAgendaItems(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Rough Discussion Notes
                </label>
                <textarea
                  rows={4}
                  value={discussionNotes}
                  onChange={(e) => setDiscussionNotes(e.target.value)}
                  placeholder="Enter exact discussion facts; formatter will preserve facts without inventing details."
                  className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                    Resolutions & Action Items
                  </label>
                  <textarea
                    rows={3}
                    value={resolutions}
                    onChange={(e) => setResolutions(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                    AOB & Closing Note
                  </label>
                  <textarea
                    rows={3}
                    value={aob}
                    onChange={(e) => setAob(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={handleGenerateFormatted}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-lg border border-[#0E6B38] dark:border-[#6EE7A0] text-[#0E6B38] dark:text-[#6EE7A0] text-xs font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Format Formal Minutes
                </button>
                <button
                  type="button"
                  disabled={minBusy}
                  onClick={() => void handleSaveMinutes('draft')}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
                >
                  <FileCheck className="w-3.5 h-3.5" />
                  Save Draft
                </button>
                <button
                  type="button"
                  disabled={minBusy}
                  onClick={() => void handleSaveMinutes('submitted')}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-lg bg-[#0E6B38] text-white text-xs font-semibold hover:bg-[#0B572D] cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  Submit for Chairperson Approval
                </button>
                {(minTitle.trim() || formattedDocument.trim()) && (
                  <a
                    href={getWhatsAppShareUrl(currentDraftWhatsAppText)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#A56D0A] dark:text-[#FBBF24] text-xs font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125]"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    Share on WhatsApp
                  </a>
                )}
              </div>

              {formattedDocument && (
                <div className="border border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg p-3.5 bg-[#FAFAF8] dark:bg-[#132018]">
                  <div className="text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0] mb-2">
                    Formatted Minutes Preview (Fact-Preserved)
                  </div>
                  <textarea
                    rows={10}
                    value={formattedDocument}
                    onChange={(e) => setFormattedDocument(e.target.value)}
                    className="w-full px-3 py-2 rounded border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                  />
                </div>
              )}
            </div>

            <div className="lg:col-span-5 bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
              <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                Minutes Register
              </h2>
              <div className="space-y-2.5">
                <div className="relative">
                  <Search className="w-4 h-4 text-[#4B5E52] dark:text-[#9DB0A2] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search title, ref, or decision..."
                    className="w-full pl-9 pr-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                  />
                </div>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as 'all' | MinutesRecord['status'])}
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC]"
                >
                  <option value="all">All Statuses</option>
                  <option value="draft">Draft</option>
                  <option value="submitted">Pending Approval</option>
                  <option value="approved">Approved</option>
                  <option value="rejected">Returned for Revision</option>
                  <option value="archived">Archived</option>
                </select>
              </div>

              {filteredMinutes.length === 0 ? (
                <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] py-8 text-center border border-dashed border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg">
                  No minutes records found.
                </p>
              ) : (
                <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                  {filteredMinutes.map((m) => (
                    <div key={m.id} className="py-3 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                          {m.meetingNumber} · {m.meetingTitle}
                        </span>
                        <span className="font-medium text-[#0E6B38] dark:text-[#6EE7A0] whitespace-nowrap">
                          {getMinutesStatusLabel(m.status)}
                        </span>
                      </div>
                      <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                        {m.meetingDate} · {m.meetingTime}
                      </div>
                      {m.rejectionReason && (
                        <div className="text-red-700 dark:text-red-400">
                          Chairperson note: {m.rejectionReason}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {(m.status === 'draft' || m.status === 'rejected' || m.status === 'submitted') && (
                          <button
                            type="button"
                            onClick={() => editExistingMinute(m)}
                            className="px-2.5 py-1.5 rounded border border-[#DCE5DC] dark:border-[#2A3D30] text-[#14231B] dark:text-[#EAF2EC] text-xs font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
                          >
                            Edit
                          </button>
                        )}
                        {m.status === 'draft' && (
                          <button
                            type="button"
                            disabled={minBusy}
                            onClick={() => void handleDirectSubmitDraftToChairperson(m)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#0E6B38] text-white text-xs font-semibold hover:bg-[#0B572D] disabled:opacity-50 cursor-pointer"
                          >
                            <Send className="w-3 h-3" />
                            Send to Chairperson
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => exportMinutesPdf(m)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#0E6B38] text-white text-xs font-semibold hover:bg-[#0B572D] cursor-pointer"
                        >
                          <Download className="w-3 h-3" />
                          PDF
                        </button>
                        <a
                          href={getWhatsAppShareUrl(formatWhatsAppMinutes(m))}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-[#DCE5DC] dark:border-[#2A3D30] text-[#A56D0A] dark:text-[#FBBF24] text-xs font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125]"
                        >
                          <Share2 className="w-3 h-3" />
                          WhatsApp
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'agendas' && (
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#0E6B38] dark:text-[#6EE7A0]">
                <BookOpen className="w-3.5 h-3.5" />
                Stored 2027–2028 Fortnightly Agendas ({mergedAgendas.length} Sittings)
              </div>
              <h2 className="font-display font-bold text-base text-[#14231B] dark:text-[#EAF2EC]">
                Editable Meeting Agendas (Starting Monday, 4 January 2027)
              </h2>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                Total stored agendas: <strong>{mergedAgendas.length}</strong> ({APPROVED_2027_MEETINGS.length} inbuilt + {Math.max(0, mergedAgendas.length - APPROVED_2027_MEETINGS.length)} custom). Synced to meetings collection: <strong>{syncedRoadmapCount} / {mergedAgendas.length}</strong>. Secretary &amp; Admin can edit any built-in agenda or add new ones.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() =>
                  setEditingAgenda({
                    meetingNumber: `SA-CUST-${String(Math.max(1, mergedAgendas.length - APPROVED_2027_MEETINGS.length + 1)).padStart(2, '0')}`,
                    date: '2027-01-11',
                    startEatTime: '21:10 EAT',
                    title: '',
                    phaseLabel: 'Custom Secretary Agenda',
                    pointsText: '',
                    expectedDecisionOutput: '',
                    isCustom: true,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[42px] rounded-xl border border-[#0E6B38] text-[#0E6B38] dark:text-[#6EE7A0] text-xs font-semibold hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer"
              >
                <CalendarPlus className="w-3.5 h-3.5" />
                + Add Agenda
              </button>
              <button
                type="button"
                disabled={seed2027Busy}
                onClick={() => void handleSeed2027Fortnightly()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[42px] rounded-xl bg-[#0E6B38] hover:bg-[#0B572D] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${seed2027Busy ? 'animate-spin' : ''}`} />
                {seed2027Busy
                  ? 'Syncing to Firestore...'
                  : syncedRoadmapCount === mergedAgendas.length
                    ? 'Re-Sync All to Firestore'
                    : `Sync All ${APPROVED_2027_MEETINGS.length} to Firestore`}
              </button>
            </div>
          </div>

          {editingAgenda && (
            <form
              onSubmit={(e) => void handleSaveStoredAgenda(e)}
              className="rounded-xl border-2 border-[#0E6B38]/40 bg-emerald-50/40 dark:bg-emerald-950/20 p-4 space-y-3 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display font-bold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                  {editingAgenda.isCustom
                    ? 'Add New Stored Agenda'
                    : `Edit Stored Agenda — ${editingAgenda.meetingNumber}`}
                </h3>
                <button
                  type="button"
                  onClick={() => setEditingAgenda(null)}
                  className="text-xs font-semibold text-[#4B5E52] hover:underline cursor-pointer"
                >
                  Cancel
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <label className="space-y-1">
                  <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">Meeting Code</span>
                  <input
                    type="text"
                    required
                    disabled={!editingAgenda.isCustom}
                    value={editingAgenda.meetingNumber}
                    onChange={(e) =>
                      setEditingAgenda((prev) => prev && { ...prev, meetingNumber: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018] disabled:opacity-60"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">Date (YYYY-MM-DD)</span>
                  <input
                    type="date"
                    required
                    value={editingAgenda.date}
                    onChange={(e) =>
                      setEditingAgenda((prev) => prev && { ...prev, date: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">Start Time (EAT)</span>
                  <input
                    type="text"
                    value={editingAgenda.startEatTime}
                    onChange={(e) =>
                      setEditingAgenda((prev) => prev && { ...prev, startEatTime: e.target.value })
                    }
                    placeholder="21:10 EAT"
                    className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018]"
                  />
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">Agenda Title</span>
                  <input
                    type="text"
                    required
                    maxLength={140}
                    value={editingAgenda.title}
                    onChange={(e) =>
                      setEditingAgenda((prev) => prev && { ...prev, title: e.target.value })
                    }
                    placeholder="e.g. Special Mid-Year Financial Review"
                    className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">Phase / Category</span>
                  <input
                    type="text"
                    maxLength={100}
                    value={editingAgenda.phaseLabel}
                    onChange={(e) =>
                      setEditingAgenda((prev) => prev && { ...prev, phaseLabel: e.target.value })
                    }
                    placeholder="e.g. Phase 2: Savings & Lending"
                    className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018]"
                  />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                  Agenda Items (one item per line)
                </span>
                <textarea
                  rows={4}
                  required
                  value={editingAgenda.pointsText}
                  onChange={(e) =>
                    setEditingAgenda((prev) => prev && { ...prev, pointsText: e.target.value })
                  }
                  placeholder={'Opening prayer and attendance\nReview contributions and arrears\nAction items and closing'}
                  className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018]"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                  Expected Decision / Output
                </span>
                <input
                  type="text"
                  maxLength={300}
                  value={editingAgenda.expectedDecisionOutput}
                  onChange={(e) =>
                    setEditingAgenda(
                      (prev) => prev && { ...prev, expectedDecisionOutput: e.target.value }
                    )
                  }
                  placeholder="Ratify policy or confirm next steps"
                  className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018]"
                />
              </label>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingAgenda(null)}
                  className="px-3.5 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={agendaBusy}
                  className="px-4 py-2 rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                >
                  {agendaBusy
                    ? 'Saving...'
                    : editingAgenda.isCustom
                      ? 'Save New Agenda'
                      : 'Save Agenda Changes'}
                </button>
              </div>
            </form>
          )}

          {meetingMsg && (
            <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 p-3 text-xs text-[#0E6B38] dark:text-[#6EE7A0] font-medium">
              {meetingMsg}
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#4B5E52] dark:text-[#9DB0A2]" />
              <input
                type="search"
                value={agenda2027Search}
                onChange={(e) => setAgenda2027Search(e.target.value)}
                placeholder="Search 2027 agendas by date (2027-01-04), code (SA-2027-01), topic, or decision..."
                className="w-full pl-9 pr-3 py-2.5 min-h-[42px] rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-xs text-[#14231B] dark:text-[#EAF2EC]"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {(
                [
                  { key: 'all', label: `All (${mergedAgendas.length})` },
                  { key: '2027', label: '2027' },
                  { key: '2028', label: '2028' },
                  { key: 'synced', label: `Synced (${syncedRoadmapCount})` },
                ] as const
              ).map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setAgenda2027Filter(f.key)}
                  className={`px-3 py-2 rounded-lg text-xs font-semibold cursor-pointer ${
                    agenda2027Filter === f.key
                      ? 'bg-[#0E6B38] text-white'
                      : 'border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-[#4B5E52] dark:text-[#9DB0A2]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {filtered2027Agendas.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#DCE5DC] dark:border-[#2A3D30] p-6 text-center text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
              No agendas match your current search/filter.
            </div>
          ) : (
            <div className="space-y-3">
              {filtered2027Agendas.map((slot) => {
                const isSynced = syncedMeetingDates.has(slot.date);
                return (
                  <div
                    key={`${slot.agendaId}_${slot.date}`}
                    className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-4 space-y-2.5 text-xs"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/50 text-[#0E6B38] dark:text-[#6EE7A0] font-bold text-[10px]">
                            {slot.meetingNumber}
                          </span>
                          <span className="font-mono-num font-semibold text-[11px] text-[#14231B] dark:text-[#EAF2EC]">
                            {slot.date} · {slot.startEatTime}
                          </span>
                          {slot.date === '2027-01-04' && (
                            <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-[#A56D0A] dark:text-[#FBBF24] font-bold text-[10px]">
                              First 2027 Sitting
                            </span>
                          )}
                          {slot.isCustom && (
                            <span className="px-2 py-0.5 rounded bg-sky-100 dark:bg-sky-900/40 text-sky-800 dark:text-sky-300 font-bold text-[10px]">
                              Custom
                            </span>
                          )}
                          {slot.isModified && !slot.isCustom && (
                            <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 font-bold text-[10px]">
                              Edited by {slot.updatedByName || 'Secretary'}
                            </span>
                          )}
                          <span
                            className={`px-2 py-0.5 rounded font-semibold text-[10px] ${
                              isSynced
                                ? 'bg-emerald-100 dark:bg-emerald-900/40 text-[#0E6B38] dark:text-[#6EE7A0]'
                                : 'bg-[#ECEFEA] dark:bg-[#223428] text-[#4B5E52] dark:text-[#9DB0A2]'
                            }`}
                          >
                            {isSynced ? 'Synced in Firestore' : 'Stored Agenda'}
                          </span>
                        </div>
                        <h3 className="font-display font-bold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                          {slot.title}
                        </h3>
                        <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                          {slot.phaseLabel}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setEditingAgenda({
                              agendaId: slot.agendaId,
                              meetingNumber: slot.meetingNumber,
                              date: slot.date,
                              startEatTime: slot.startEatTime,
                              title: slot.title,
                              phaseLabel: slot.phaseLabel,
                              pointsText: slot.agendaPoints.join('\n'),
                              expectedDecisionOutput: slot.expectedDecisionOutput,
                              isCustom: slot.isCustom,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-[#14231B] dark:text-[#EAF2EC] text-[11px] font-semibold hover:bg-slate-50 cursor-pointer"
                        >
                          Edit
                        </button>
                        {(slot.isModified || slot.isCustom) && (
                          <button
                            type="button"
                            disabled={agendaBusy}
                            onClick={() => void handleResetOrDeleteAgenda(slot)}
                            className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-rose-200 text-rose-700 dark:text-rose-300 bg-white dark:bg-[#18271D] text-[11px] font-semibold hover:bg-rose-50 cursor-pointer"
                          >
                            {slot.isCustom ? 'Delete' : 'Reset'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            const existingForDate = uniqueMeetings.find(
                              (m) => (m.date || '').slice(0, 10) === slot.date && m.status !== 'archived'
                            );
                            setEditingMeetingId(existingForDate?.id);
                            setMeetingCodeTouched(true);
                            setMeetingNumber(slot.meetingNumber);
                            setMTitle(slot.title);
                            setMDate(slot.date);
                            setMTime(slot.startEatTime);
                            setMAgenda(slot.defaultAgenda);
                            setTab('meetings');
                            setMeetingMsg(`Loaded ${slot.meetingNumber} (${slot.date}) into the meeting scheduler.`);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#0E6B38] text-[#0E6B38] dark:text-[#6EE7A0] dark:border-[#6EE7A0]/60 text-[11px] font-semibold hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer"
                        >
                          <CalendarPlus className="w-3.5 h-3.5" />
                          Load into Scheduler
                        </button>
                      </div>
                    </div>
                    <ul className="list-disc pl-5 space-y-1 text-[#14231B] dark:text-[#EAF2EC] leading-relaxed">
                      {slot.agendaPoints.map((pt, idx) => (
                        <li key={idx}>{pt}</li>
                      ))}
                    </ul>
                    <div className="pt-1.5 border-t border-[#DCE5DC] dark:border-[#2A3D30] text-[11px] text-[#0E6B38] dark:text-[#6EE7A0]">
                      <strong>Expected Decision / Output:</strong> {slot.expectedDecisionOutput}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {tab === 'dispatch' && (
        <SavaSmsDispatchPanel
          currentUser={currentUser}
          groupConfig={groupConfig}
          directory={directory}
          allUsers={allUsers}
          membershipApplications={membershipApplications}
          contributions={contributions}
          loans={loans}
          attendanceRecords={attendanceRecords}
          meetings={meetings}
          meetingResponses={meetingResponses}
          smsDispatchLogs={smsDispatchLogs}
          clockState={clockState}
        />
      )}

      {tab === 'treasury_approvals' && (
        <TreasuryApprovalsPanel
          currentUser={currentUser}
          reversalRequests={reversalRequests}
          treasuryCommands={treasuryCommands}
        />
      )}
    </div>
  );
}
