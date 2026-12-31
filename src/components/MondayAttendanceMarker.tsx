import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Search,
  UserCheck,
  Users,
  XCircle,
} from 'lucide-react';
import type {
  AttendanceCheckInRecord,
  AttendanceCheckInStatus,
  GroupConfig,
  MeetingRecord,
  MeetingResponseRecord,
  UserAccount,
} from '../types/portal';
import { formatKes } from '../lib/accounting';
import { filterCountedApprovedMembers } from '../lib/memberVisibility';
import {
  buildAttendanceRollCallCsv,
  buildQuorumSummaryText,
  calculateMondayQuorum,
  classifyMarkTimestampStatus,
  extractTimestampMillis,
  formatEatTimeOnly,
  formatEatTimestampWithSeconds,
  getMondaySessionDates,
  getNormalizedChairDecision,
  type NairobiClockState,
  type QuorumThresholdRule,
} from '../lib/attendanceSchedule';
import {
  markBatchPresentMondayAttendance,
  markMemberMondayAttendance,
} from '../lib/portalService';
import { MemberAvatar } from './MemberAvatar';

export interface AttendanceRosterMember {
  uid: string;
  displayName: string;
  memberCode: string;
  role: string;
  profilePictureUrl?: string;
}

interface MondayAttendanceMarkerProps {
  currentUser: UserAccount;
  approvedMembers: AttendanceRosterMember[];
  attendanceRecords: AttendanceCheckInRecord[];
  meetingResponses?: MeetingResponseRecord[];
  meetings?: MeetingRecord[];
  groupConfig: GroupConfig;
  clockState: NairobiClockState;
  selectedWeekDate?: string;
  onSelectWeekDate?: (weekDate: string) => void;
  canVerifyChairDecision?: boolean;
  onVerifyDecision?: (
    record: AttendanceCheckInRecord,
    outcome: 'confirmed_present' | 'waived' | 'charge_late' | 'charge_absent'
  ) => Promise<void>;
  busyVerifyKey?: string;
  title?: string;
}

type AttendanceFilterMode = 'all' | 'unmarked' | 'in_session' | 'apology_absent';

export function MondayAttendanceMarker({
  currentUser,
  approvedMembers,
  attendanceRecords,
  meetingResponses = [],
  meetings = [],
  groupConfig,
  clockState,
  selectedWeekDate: controlledWeekDate,
  onSelectWeekDate,
  canVerifyChairDecision = false,
  onVerifyDecision,
  busyVerifyKey = '',
  title = 'Monday Session Attendance Marking & Live Quorum',
}: MondayAttendanceMarkerProps) {
  const [internalWeekDate, setInternalWeekDate] = useState(clockState.mondayIso);
  const activeWeekDate = controlledWeekDate || internalWeekDate;

  const [quorumRule, setQuorumRule] = useState<QuorumThresholdRule>(50);
  const [filterMode, setFilterMode] = useState<AttendanceFilterMode>('all');
  const [searchTerm, setSearchTerm] = useState('');

  const [markingUid, setMarkingUid] = useState('');
  const [batchBusy, setBatchBusy] = useState(false);
  const [apologyOpenUid, setApologyOpenUid] = useState<string | null>(null);
  const [apologyDrafts, setApologyDrafts] = useState<Record<string, string>>({});
  const [feedbackMsg, setFeedbackMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const canMarkAttendance =
    currentUser.role === 'secretary' ||
    currentUser.role === 'chairperson' ||
    currentUser.role === 'admin';

  const sessionDates = useMemo(
    () =>
      getMondaySessionDates({
        currentMondayIso: clockState.mondayIso,
        meetings,
        attendanceRecords,
        meetingResponses,
      }),
    [clockState.mondayIso, meetings, attendanceRecords, meetingResponses]
  );

  const handleWeekChange = (nextDate: string) => {
    setFeedbackMsg('');
    setErrorMsg('');
    setApologyOpenUid(null);
    if (onSelectWeekDate) {
      onSelectWeekDate(nextDate);
    } else {
      setInternalWeekDate(nextDate);
    }
  };

  const weekRecordByUid = useMemo(() => {
    const map = new Map<string, AttendanceCheckInRecord>();
    for (const rec of attendanceRecords) {
      if (rec.weekDate === activeWeekDate) {
        map.set(rec.memberUid, rec);
      }
    }
    return map;
  }, [attendanceRecords, activeWeekDate]);

  const weekRsvpByUid = useMemo(() => {
    const map = new Map<string, MeetingResponseRecord>();
    for (const rsvp of meetingResponses) {
      if (rsvp.meetingDate === activeWeekDate) {
        map.set(rsvp.memberUid, rsvp);
      }
    }
    return map;
  }, [meetingResponses, activeWeekDate]);

  const countedApprovedMembers = useMemo(
    () => filterCountedApprovedMembers(approvedMembers),
    [approvedMembers]
  );

  const quorum = useMemo(
    () =>
      calculateMondayQuorum({
        approvedMembers: countedApprovedMembers,
        records: attendanceRecords,
        weekDate: activeWeekDate,
        quorumPercent: quorumRule,
      }),
    [countedApprovedMembers, attendanceRecords, activeWeekDate, quorumRule]
  );

  const sessionWindow = useMemo(
    () =>
      classifyMarkTimestampStatus({
        targetWeekDate: activeWeekDate,
        latePenaltyKes: groupConfig.latePenaltyKes,
        absencePenaltyKes: groupConfig.absencePenaltyKes,
      }),
    [activeWeekDate, clockState.phase, clockState.isoDate, groupConfig.latePenaltyKes, groupConfig.absencePenaltyKes]
  );

  const sortedMembers = useMemo(
    () => [...countedApprovedMembers].sort((a, b) => a.displayName.localeCompare(b.displayName)),
    [countedApprovedMembers]
  );

  const filteredMembers = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return sortedMembers.filter((m) => {
      if (
        q &&
        !m.displayName.toLowerCase().includes(q) &&
        !m.memberCode.toLowerCase().includes(q)
      ) {
        return false;
      }
      const rec = weekRecordByUid.get(m.uid);
      if (filterMode === 'unmarked') return !rec;
      if (filterMode === 'in_session') {
        if (!rec) return false;
        const decision = getNormalizedChairDecision(rec);
        return (
          rec.status === 'present' ||
          rec.status === 'late' ||
          decision === 'confirmed_present'
        );
      }
      if (filterMode === 'apology_absent') {
        if (!rec) return false;
        const decision = getNormalizedChairDecision(rec);
        return (
          decision !== 'confirmed_present' &&
          (rec.status === 'absent_apology' || rec.status === 'absent_cutoff')
        );
      }
      return true;
    });
  }, [sortedMembers, searchTerm, filterMode, weekRecordByUid]);

  const filteredUnmarkedMembers = useMemo(
    () => filteredMembers.filter((m) => !weekRecordByUid.has(m.uid)),
    [filteredMembers, weekRecordByUid]
  );

  const handleMarkSingle = async (
    member: AttendanceRosterMember,
    status: AttendanceCheckInStatus,
    customNotes?: string
  ) => {
    setFeedbackMsg('');
    setErrorMsg('');
    setMarkingUid(member.uid);
    try {
      await markMemberMondayAttendance({
        weekDate: activeWeekDate,
        member: { uid: member.uid, displayName: member.displayName },
        status,
        config: groupConfig,
        notes: customNotes,
        actor: currentUser,
      });
      setApologyOpenUid(null);
      setFeedbackMsg(
        `Recorded ${member.displayName} as ${status.replace(/_/g, ' ')} for ${activeWeekDate} with live EAT timestamp.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to save attendance record.'
      );
    } finally {
      setMarkingUid('');
    }
  };

  const handleMarkFilteredPresent = async () => {
    if (filteredUnmarkedMembers.length === 0) return;
    setFeedbackMsg('');
    setErrorMsg('');
    setBatchBusy(true);
    try {
      const count = await markBatchPresentMondayAttendance({
        weekDate: activeWeekDate,
        members: filteredUnmarkedMembers.map((m) => ({
          uid: m.uid,
          displayName: m.displayName,
        })),
        actor: currentUser,
      });
      setFeedbackMsg(
        count > 0
          ? `Marked ${count} unchecked member(s) Present on ${activeWeekDate} with server EAT timestamps.`
          : 'All selected members already have attendance recorded.'
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to batch-mark present members.'
      );
    } finally {
      setBatchBusy(false);
    }
  };

  const handleCopyQuorumReport = async () => {
    setFeedbackMsg('');
    setErrorMsg('');
    const presentNames: string[] = [];
    const lateNames: string[] = [];
    const apologyNames: string[] = [];

    for (const m of sortedMembers) {
      const rec = weekRecordByUid.get(m.uid);
      if (!rec) continue;
      const decision = getNormalizedChairDecision(rec);
      const timeSuffix = formatEatTimeOnly(rec.checkedInAt);
      const tag = timeSuffix !== '—' ? `${m.displayName} (${timeSuffix})` : m.displayName;
      if (decision === 'confirmed_present' || rec.status === 'present') {
        presentNames.push(tag);
      } else if (rec.status === 'late') {
        lateNames.push(tag);
      } else if (rec.status === 'absent_apology') {
        apologyNames.push(m.displayName);
      }
    }

    const summaryText = buildQuorumSummaryText({
      quorum,
      presentNames,
      lateNames,
      apologyNames,
    });

    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(summaryText);
        setFeedbackMsg(
          `Copied quorum & timestamp summary for ${activeWeekDate} to clipboard.`
        );
      } else {
        setErrorMsg('Clipboard access is unavailable in this browser.');
      }
    } catch {
      setErrorMsg('Unable to copy quorum report to clipboard.');
    }
  };

  const handleExportCsv = () => {
    const rows = sortedMembers.map((m) => {
      const rec = weekRecordByUid.get(m.uid);
      const decision = rec ? getNormalizedChairDecision(rec) : null;
      const statusLabel = !rec
        ? 'Unmarked'
        : rec.status === 'present'
          ? 'Present'
          : rec.status === 'late'
            ? 'Late (9:10-9:15 PM)'
            : rec.status === 'absent_apology'
              ? 'Absent with Apology'
              : 'Missed 9:15 PM Cutoff';

      const chairDecisionLabel = !rec
        ? 'Not Recorded'
        : decision === 'confirmed_present'
          ? 'Confirmed Present'
          : decision === 'waived'
            ? 'Waived'
            : decision === 'penalty_accepted'
              ? `Penalty Accepted (${formatKes(rec.penaltyKes)})`
              : 'Pending Verification';

      const recordedByLabel = !rec
        ? '—'
        : rec.recordedByUid === rec.memberUid
          ? 'Self Check-In'
          : 'Officer Roll Call';

      return {
        memberName: m.displayName,
        memberCode: m.memberCode,
        statusLabel,
        chairDecisionLabel,
        checkedInEat: rec ? formatEatTimestampWithSeconds(rec.checkedInAt) : '—',
        updatedEat: rec ? formatEatTimestampWithSeconds(rec.updatedAt) : '—',
        recordedByLabel,
        notes: rec?.notes || '',
      };
    });

    const csv = buildAttendanceRollCallCsv({
      weekDate: activeWeekDate,
      quorum,
      rows,
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `success-allies-attendance-${activeWeekDate}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
    setFeedbackMsg(`Downloaded timestamped attendance roll call CSV for ${activeWeekDate}.`);
  };

  return (
    <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-5">
      {/* Header & Session Controls */}
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
        <div className="space-y-1">
          <h3 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
            <UserCheck className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
            {title}
          </h3>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
            <span className="font-mono-num font-semibold text-[#14231B] dark:text-[#EAF2EC]">
              {clockState.timeFormatted}
            </span>
            <span>·</span>
            <span
              className={`font-semibold ${
                sessionWindow.recommendedStatus === 'present'
                  ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                  : sessionWindow.recommendedStatus === 'late'
                    ? 'text-[#A56D0A] dark:text-[#FBBF24]'
                    : 'text-red-700 dark:text-red-400'
              }`}
            >
              {sessionWindow.windowLabel}
            </span>
            <span>·</span>
            <span>Present &le; 9:10 PM · Late 9:10–9:15 PM · Cutoff &gt; 9:15 PM EAT</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            aria-label="Monday session date"
            value={activeWeekDate}
            onChange={(e) => handleWeekChange(e.target.value)}
            className="px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
          >
            {sessionDates.map((d) => (
              <option key={d} value={d}>
                Monday {d}
                {d === clockState.mondayIso ? ' (Current Week)' : ''}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => void handleCopyQuorumReport()}
            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#14231B] dark:text-[#EAF2EC] text-xs font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5 text-[#0E6B38] dark:text-[#6EE7A0]" />
            Copy Quorum Report
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#14231B] dark:text-[#EAF2EC] text-xs font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#0E6B38] dark:text-[#6EE7A0]" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Live Quorum Calculation Dashboard */}
      <div className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-4 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
            <span className="text-xs font-bold uppercase tracking-wider text-[#14231B] dark:text-[#EAF2EC]">
              Session Quorum Tracker ({activeWeekDate})
            </span>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <label
              htmlFor={`quorum-rule-${activeWeekDate}`}
              className="text-[#4B5E52] dark:text-[#9DB0A2] font-medium"
            >
              Quorum Rule:
            </label>
            <select
              id={`quorum-rule-${activeWeekDate}`}
              value={quorumRule}
              onChange={(e) => setQuorumRule(Number(e.target.value) as QuorumThresholdRule)}
              className="px-2.5 py-1.5 min-h-[36px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-semibold"
            >
              <option value={50}>Simple Majority (&gt;50%)</option>
              <option value={60}>60% Supermajority</option>
              <option value={67}>Two-Thirds (67%)</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] p-3">
            <div className="text-[11px] uppercase tracking-wider text-[#4B5E52] dark:text-[#9DB0A2]">
              In Session
            </div>
            <div className="font-mono-num text-xl font-bold text-[#14231B] dark:text-[#EAF2EC] mt-0.5">
              {quorum.inSessionCount} / {quorum.totalMembers}
            </div>
            <div className="text-[11px] font-mono-num text-[#4B5E52] dark:text-[#9DB0A2]">
              {quorum.attendanceRatePercent}% attendance rate
            </div>
          </div>

          <div className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] p-3">
            <div className="text-[11px] uppercase tracking-wider text-[#4B5E52] dark:text-[#9DB0A2]">
              Quorum Required
            </div>
            <div className="font-mono-num text-xl font-bold text-[#14231B] dark:text-[#EAF2EC] mt-0.5">
              {quorum.quorumRequiredCount}
            </div>
            <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
              {quorumRule === 50 ? 'More than half of members' : `${quorumRule}% of approved roster`}
            </div>
          </div>

          <div className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] p-3">
            <div className="text-[11px] uppercase tracking-wider text-[#4B5E52] dark:text-[#9DB0A2]">
              Quorum Status
            </div>
            <div
              className={`font-display text-lg font-bold mt-0.5 flex items-center gap-1.5 ${
                quorum.quorumMet
                  ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                  : 'text-[#A56D0A] dark:text-[#FBBF24]'
              }`}
            >
              {quorum.quorumMet ? (
                <>
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  Quorum Met
                </>
              ) : (
                <>
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  {quorum.totalMembers === 0
                    ? 'No Roster'
                    : `Need ${quorum.membersNeededForQuorum} More`}
                </>
              )}
            </div>
            <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
              {quorum.quorumMet
                ? 'Valid to pass resolutions'
                : 'Present + Late count toward quorum'}
            </div>
          </div>

          <div className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] p-3">
            <div className="text-[11px] uppercase tracking-wider text-[#4B5E52] dark:text-[#9DB0A2]">
              Chair Verification
            </div>
            <div className="font-mono-num text-xl font-bold text-[#14231B] dark:text-[#EAF2EC] mt-0.5">
              {quorum.verifiedCount} / {quorum.totalMembers - quorum.unmarkedCount}
            </div>
            <div className="text-[11px] font-mono-num text-[#4B5E52] dark:text-[#9DB0A2]">
              {quorum.pendingReviewCount} pending Chair review
            </div>
          </div>
        </div>

        {/* Quorum Progress Bar */}
        <div className="space-y-1.5">
          <div className="h-2.5 w-full rounded-md bg-[#E4ECE4] dark:bg-[#223529] overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                quorum.quorumMet ? 'bg-[#0E6B38]' : 'bg-[#A56D0A]'
              }`}
              style={{ width: `${quorum.quorumProgressPercent}%` }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] font-mono-num">
            <span>
              On-Time Present: <strong className="text-[#0E6B38] dark:text-[#6EE7A0]">{quorum.presentOnTimeCount}</strong>
              {' · '}Late: <strong className="text-[#A56D0A] dark:text-[#FBBF24]">{quorum.lateAttendedCount}</strong>
              {' · '}Apology: <strong>{quorum.apologyCount}</strong>
              {' · '}Absent/Cutoff: <strong className="text-red-700 dark:text-red-400">{quorum.absentCutoffCount}</strong>
              {' · '}Unmarked: <strong>{quorum.unmarkedCount}</strong>
            </span>
            <span>
              Quorum Progress: <strong>{quorum.quorumProgressPercent}%</strong>
            </span>
          </div>
        </div>
      </div>

      {/* Feedback / Error Banner */}
      {(feedbackMsg || errorMsg) && (
        <div
          className={`p-3 rounded-lg border text-xs ${
            errorMsg
              ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900/60 text-red-800 dark:text-red-300'
              : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900/60 text-emerald-900 dark:text-emerald-200'
          }`}
        >
          {errorMsg || feedbackMsg}
        </div>
      )}

      {/* Search, Filter Tabs & Batch Action */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#4B5E52] dark:text-[#9DB0A2] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search member or code..."
              className="pl-8 pr-3 py-2 min-h-[40px] w-56 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1 border border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg p-1 bg-[#FAFAF8] dark:bg-[#121F17]">
            {(
              [
                ['all', `All (${sortedMembers.length})`],
                ['unmarked', `Unmarked (${quorum.unmarkedCount})`],
                ['in_session', `In Session (${quorum.inSessionCount})`],
                ['apology_absent', `Apologies & Absent (${quorum.apologyCount + quorum.absentCutoffCount})`],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => setFilterMode(mode)}
                className={`px-2.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                  filterMode === mode
                    ? 'bg-[#0E6B38] text-white'
                    : 'text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#14231B] dark:hover:text-[#EAF2EC]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {canMarkAttendance && filteredUnmarkedMembers.length > 0 && (
          <button
            type="button"
            disabled={batchBusy}
            onClick={() => void handleMarkFilteredPresent()}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold disabled:opacity-60 cursor-pointer shrink-0"
          >
            <Check className="w-3.5 h-3.5" />
            {batchBusy
              ? 'Marking Present...'
              : `Mark Unchecked Present (${filteredUnmarkedMembers.length})`}
          </button>
        )}
      </div>

      {/* Member Attendance & Timestamp Roll-Call List */}
      {approvedMembers.length === 0 ? (
        <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] py-6 text-center border border-dashed border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg">
          No approved members found in the group directory yet.
        </p>
      ) : filteredMembers.length === 0 ? (
        <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] py-6 text-center border border-dashed border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg">
          No members match the selected filter.
        </p>
      ) : (
        <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30] text-xs">
          {filteredMembers.map((member) => {
            const rec = weekRecordByUid.get(member.uid);
            const rsvp = weekRsvpByUid.get(member.uid);
            const decision = rec ? getNormalizedChairDecision(rec) : null;
            const isMarking = markingUid === member.uid;
            const recKey = rec?.id || `${activeWeekDate}_${member.uid}`;
            const isVerifying = Boolean(rec && busyVerifyKey === recKey);

            const checkedInMs = rec ? extractTimestampMillis(rec.checkedInAt) : null;
            const updatedMs = rec ? extractTimestampMillis(rec.updatedAt) : null;
            const showSeparateUpdate =
              checkedInMs !== null &&
              updatedMs !== null &&
              Math.abs(updatedMs - checkedInMs) >= 1500;

            return (
              <div key={member.uid} className="py-3.5 space-y-2.5">
                <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
                  {/* Left: Member Identity & Exact EAT Timestamps */}
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <MemberAvatar
                        src={member.profilePictureUrl}
                        name={member.displayName}
                        size="xs"
                      />
                      <span className="font-semibold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                        {member.displayName}
                      </span>
                      <span className="font-mono-num text-[#4B5E52] dark:text-[#9DB0A2]">
                        {member.memberCode}
                      </span>
                      <span className="text-[#4B5E52] dark:text-[#9DB0A2] capitalize">
                        · {member.role.replace(/_/g, ' ')}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                      <Clock className="w-3 h-3 text-[#0E6B38] dark:text-[#6EE7A0] shrink-0" />
                      {rec ? (
                        <>
                          <span className="font-mono-num text-[#14231B] dark:text-[#D5E3D9]">
                            Marked: {formatEatTimestampWithSeconds(rec.checkedInAt)}
                          </span>
                          {showSeparateUpdate && (
                            <span className="font-mono-num">
                              · Updated: {formatEatTimeOnly(rec.updatedAt)}
                            </span>
                          )}
                          <span>
                            ·{' '}
                            {rec.recordedByUid === rec.memberUid
                              ? 'Self Check-In'
                              : 'Officer Roll Call'}
                          </span>
                        </>
                      ) : (
                        <span>
                          Not marked yet for {activeWeekDate}
                          {rsvp
                            ? ` · Pre-session RSVP: ${
                                rsvp.responseStatus === 'attending'
                                  ? 'Attending'
                                  : `Apology (${rsvp.apologyReason || 'Reason recorded'})`
                              }`
                            : ''}
                        </span>
                      )}
                    </div>

                    {rec?.notes && (
                      <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                        Note: {rec.notes}
                        {rec.reviewNote ? ` · Chair: ${rec.reviewNote}` : ''}
                      </div>
                    )}
                  </div>

                  {/* Right: Status & Marking / Verification Controls */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {!rec ? (
                      canMarkAttendance ? (
                        <>
                          <button
                            type="button"
                            disabled={isMarking || batchBusy}
                            onClick={() => void handleMarkSingle(member, 'present')}
                            className="px-3 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white font-semibold cursor-pointer disabled:opacity-60"
                          >
                            {isMarking ? 'Saving...' : 'Mark Present'}
                          </button>
                          <button
                            type="button"
                            disabled={isMarking || batchBusy}
                            onClick={() => void handleMarkSingle(member, 'late')}
                            className="px-3 py-2 min-h-[40px] rounded-lg border border-amber-300 dark:border-amber-800 text-[#A56D0A] dark:text-[#FBBF24] font-semibold hover:bg-amber-50 dark:hover:bg-amber-950/30 cursor-pointer disabled:opacity-60"
                          >
                            Late ({formatKes(groupConfig.latePenaltyKes)})
                          </button>
                          <button
                            type="button"
                            disabled={isMarking || batchBusy}
                            onClick={() =>
                              setApologyOpenUid((prev) =>
                                prev === member.uid ? null : member.uid
                              )
                            }
                            className="px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#14231B] dark:text-[#EAF2EC] font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer disabled:opacity-60"
                          >
                            Log Apology
                          </button>
                          <button
                            type="button"
                            disabled={isMarking || batchBusy}
                            onClick={() => void handleMarkSingle(member, 'absent_cutoff')}
                            className="px-3 py-2 min-h-[40px] rounded-lg border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 font-semibold hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer disabled:opacity-60"
                          >
                            Absent ({formatKes(groupConfig.absencePenaltyKes)})
                          </button>
                        </>
                      ) : (
                        <span className="font-semibold text-[#4B5E52] dark:text-[#9DB0A2]">
                          Awaiting Check-In
                        </span>
                      )
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`font-semibold ${
                            decision === 'confirmed_present' || decision === 'waived'
                              ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                              : decision === 'penalty_accepted'
                                ? 'text-red-700 dark:text-red-400'
                                : rec.status === 'present'
                                  ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                                  : 'text-[#A56D0A] dark:text-[#FBBF24]'
                          }`}
                        >
                          {decision === 'confirmed_present'
                            ? 'Confirmed Present (KSh 0)'
                            : decision === 'waived'
                              ? rec.status === 'absent_apology'
                                ? 'Apology Approved (KSh 0)'
                                : 'Penalty Waived (KSh 0)'
                              : decision === 'penalty_accepted'
                                ? `Penalty Accepted (${formatKes(rec.penaltyKes)})`
                                : rec.status === 'present'
                                  ? 'Marked Present · Pending Chair'
                                  : rec.status === 'absent_apology'
                                    ? 'Apology Logged · Pending Chair'
                                    : rec.status === 'late'
                                      ? `Marked Late · Pending Chair (${formatKes(
                                          rec.proposedPenaltyKes ?? groupConfig.latePenaltyKes
                                        )})`
                                      : `Absent / Cutoff · Pending Chair (${formatKes(
                                          rec.proposedPenaltyKes ?? groupConfig.absencePenaltyKes
                                        )})`}
                        </span>

                        {canVerifyChairDecision &&
                          decision === 'pending' &&
                          onVerifyDecision && (
                            <>
                              <button
                                type="button"
                                disabled={isVerifying}
                                onClick={() =>
                                  void onVerifyDecision(
                                    rec,
                                    rec.status === 'absent_apology'
                                      ? 'waived'
                                      : 'confirmed_present'
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white font-semibold cursor-pointer disabled:opacity-60"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                {isVerifying
                                  ? 'Saving...'
                                  : rec.status === 'absent_apology'
                                    ? 'Approve Apology'
                                    : 'Confirm Present'}
                              </button>
                              {(rec.status === 'late' || rec.status === 'absent_cutoff') && (
                                <button
                                  type="button"
                                  disabled={isVerifying}
                                  onClick={() =>
                                    void onVerifyDecision(
                                      rec,
                                      rec.status === 'late' ? 'charge_late' : 'charge_absent'
                                    )
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] rounded-lg bg-red-700 hover:bg-red-800 text-white font-semibold cursor-pointer disabled:opacity-60"
                                >
                                  <XCircle className="w-3.5 h-3.5" />
                                  Accept Fee
                                </button>
                              )}
                            </>
                          )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Inline Apology Reason Prompt when Secretary/Chair logs an apology */}
                {!rec && apologyOpenUid === member.uid && (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 p-3 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30]">
                    <input
                      type="text"
                      maxLength={180}
                      value={
                        apologyDrafts[member.uid] ?? rsvp?.apologyReason ?? ''
                      }
                      onChange={(e) =>
                        setApologyDrafts((prev) => ({
                          ...prev,
                          [member.uid]: e.target.value,
                        }))
                      }
                      placeholder="Enter member's apology reason (e.g. Work shift / hospital visit)..."
                      className="flex-1 px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                    />
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isMarking}
                        onClick={() => {
                          const reason = (
                            apologyDrafts[member.uid] ??
                            rsvp?.apologyReason ??
                            ''
                          ).trim();
                          void handleMarkSingle(
                            member,
                            'absent_apology',
                            reason || 'Absent with apology logged during Monday session.'
                          );
                        }}
                        className="px-3 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                      >
                        {isMarking ? 'Saving...' : 'Save Apology'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setApologyOpenUid(null)}
                        className="px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2] text-xs font-semibold cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
