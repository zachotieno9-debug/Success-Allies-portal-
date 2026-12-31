import { useEffect, useState, type ChangeEvent } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  FileText,
  Send,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type {
  AttendanceCheckInRecord,
  ConnectAttendanceRecord,
  ConnectConsentRecord,
  ConnectMeetingRecord,
  ConnectSavaMinutesDraft,
  DirectoryMember,
  MeetingRecord,
  MeetingResponseRecord,
  MinutesRecord,
  UserAccount,
} from '../../types/portal';
import { db } from '../../lib/firebase';
import { filterCountedApprovedMembers } from '../../lib/memberVisibility';
import {
  generateConnectSavaMinutesApi,
  notifySecretaryConnectMinutesReady,
  saveConnectTranscriptAndMinutesDraft,
} from '../../lib/connectService';
import {
  deriveAttendanceRosterForDate,
  extractMeetingInsightsFromTranscript,
  generateNextMeetingCode,
} from '../../lib/minutesGenerator';
import { resolveConnectDayAgenda } from '../../lib/fortnightly2027Calendar';
import { markExternalAppLaunchWindow } from '../../lib/portalService';

interface ConnectSavaMinutesModalProps {
  meeting: ConnectMeetingRecord;
  currentUser: UserAccount;
  consents: ConnectConsentRecord[];
  attendance: ConnectAttendanceRecord[];
  initialTranscript?: string;
  directory?: DirectoryMember[];
  existingMeetings?: MeetingRecord[];
  existingMinutes?: MinutesRecord[];
  attendanceRecords?: AttendanceCheckInRecord[];
  meetingResponses?: MeetingResponseRecord[];
  onClose: () => void;
  onSavedMinutes: (minutesId: string, submitted: boolean) => void;
}

export function ConnectSavaMinutesModal({
  meeting,
  currentUser,
  consents,
  attendance,
  initialTranscript = '',
  directory = [],
  existingMeetings = [],
  existingMinutes = [],
  attendanceRecords = [],
  meetingResponses = [],
  onClose,
  onSavedMinutes,
}: ConnectSavaMinutesModalProps) {
  const [transcriptText, setTranscriptText] = useState(initialTranscript);
  const [source, setSource] = useState<'secretary_upload' | 'browser_captions' | 'post_meeting_notes'>(
    initialTranscript.trim() ? 'browser_captions' : 'secretary_upload'
  );
  const [aiConsentConfirmed, setAiConsentConfirmed] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [copiedMsg, setCopiedMsg] = useState('');
  const [modelUsed, setModelUsed] = useState('');
  const [fallbackReason, setFallbackReason] = useState('');
  const [preloadedNotice, setPreloadedNotice] = useState('');
  const [draft, setDraft] = useState<ConnectSavaMinutesDraft | null>(null);

  // Secretary editable fields after SAVA generation
  const [openingPrayerBy, setOpeningPrayerBy] = useState('');
  const [closingPrayerBy, setClosingPrayerBy] = useState('');
  const [memberActivitiesText, setMemberActivitiesText] = useState('');
  const [meetingSummary, setMeetingSummary] = useState('');
  const [confirmedDecisions, setConfirmedDecisions] = useState('');
  const [suggestedActions, setSuggestedActions] = useState('');
  const [aobAndClosing, setAobAndClosing] = useState('');
  const [formattedMinutesText, setFormattedMinutesText] = useState('');

  useEffect(() => {
    let cancelled = false;
    const loadExistingDraft = async () => {
      const matchingMinute =
        (meeting.linkedMinutesId
          ? existingMinutes.find((m) => m.id === meeting.linkedMinutesId)
          : undefined) ||
        existingMinutes.find(
          (m) => m.meetingDate === meeting.scheduledDate && m.status === 'draft'
        );

      type StoredTranscriptShape = {
        transcriptText?: string;
        generatedMinutesDraft?: string;
        savaModelUsed?: string;
        source?: 'secretary_upload' | 'browser_captions' | 'post_meeting_notes';
      };
      let storedTranscript: StoredTranscriptShape | null = null;
      try {
        const snap = await getDoc(doc(db, 'connectTranscripts', meeting.meetingId));
        if (snap.exists()) {
          storedTranscript = snap.data() as StoredTranscriptShape;
        }
      } catch {
        // Ignore if member has no transcript permission or offline
      }

      if (cancelled) return;

      if (!initialTranscript.trim() && storedTranscript?.transcriptText) {
        setTranscriptText(storedTranscript.transcriptText);
        if (storedTranscript.source) setSource(storedTranscript.source);
      }

      const preloadedFormatted =
        matchingMinute?.formattedDocument?.trim() ||
        storedTranscript?.generatedMinutesDraft?.trim() ||
        '';
      if (!preloadedFormatted) return;

      const resolvedModel = storedTranscript?.savaModelUsed || 'sava_auto_draft';
      setModelUsed(resolvedModel);
      if (resolvedModel === 'sava_deterministic_fallback') {
        setFallbackReason('Built with deterministic local minutes parser.');
      }
      setPreloadedNotice(
        matchingMinute
          ? `Loaded SAVA draft minutes (${matchingMinute.meetingNumber} · ${getMinutesLabelText(matchingMinute.status)}). Review/edit or send directly to Chairperson.`
          : 'Loaded previously captured SAVA draft for review or submission.'
      );
      setOpeningPrayerBy(matchingMinute?.openingPrayerBy || '');
      setClosingPrayerBy(matchingMinute?.closingPrayerBy || '');
      setMeetingSummary(matchingMinute?.discussionNotes || preloadedFormatted);
      setConfirmedDecisions(matchingMinute?.resolutions || '');
      setSuggestedActions('');
      setAobAndClosing(matchingMinute?.aob || '');
      setFormattedMinutesText(preloadedFormatted);
      const parsedAttendeesCount = matchingMinute?.attendeesList
        ? matchingMinute.attendeesList
            .split(/[,;\n]/)
            .map((n) => n.trim())
            .filter((n) => n && !/^none/i.test(n)).length
        : 0;
      setDraft({
        meetingCode: matchingMinute?.meetingNumber || 'PENDING',
        meetingSummary: matchingMinute?.discussionNotes || preloadedFormatted,
        agendaItemsCovered: matchingMinute?.agendaItems || meeting.agenda || '',
        confirmedDecisions: matchingMinute?.resolutions || '',
        suggestedActions: '',
        aobAndClosing: matchingMinute?.aob || '',
        openingPrayerBy: matchingMinute?.openingPrayerBy || '',
        closingPrayerBy: matchingMinute?.closingPrayerBy || '',
        memberActivities: [],
        verifiedAttendeesCount: parsedAttendeesCount,
        formattedMinutesText: preloadedFormatted,
      });
    };

    const getMinutesLabelText = (st: MinutesRecord['status']) =>
      st === 'draft'
        ? 'Draft'
        : st === 'submitted'
          ? 'Submitted'
          : st === 'approved'
            ? 'Approved'
            : st;

    void loadExistingDraft();
    return () => {
      cancelled = true;
    };
  }, [existingMinutes, initialTranscript, meeting.agenda, meeting.linkedMinutesId, meeting.meetingId, meeting.scheduledDate]);

  const meetingConsents = consents.filter((c) => c.meetingId === meeting.meetingId);
  const grantedAiCount = meetingConsents.filter(
    (c) => c.aiTranscriptionConsent === 'granted'
  ).length;
  const declinedAiMembers = meetingConsents
    .filter((c) => c.aiTranscriptionConsent === 'declined' || c.aiTranscriptionConsent === 'withdrawn')
    .map((c) => c.memberName);

  const meetingAttendance = attendance.filter((a) => a.meetingId === meeting.meetingId);
  const connectPresentNames = meetingAttendance.map((a) => a.memberName).filter(Boolean);
  const connectPresentUidSet = new Set(meetingAttendance.map((a) => a.memberUid).filter(Boolean));
  const connectPresentNameSet = new Set(
    connectPresentNames.map((n) => n.trim().toLowerCase()).filter(Boolean)
  );
  const approvedMembers = filterCountedApprovedMembers(directory);
  const chairRoster = deriveAttendanceRosterForDate(
    meeting.scheduledDate,
    approvedMembers,
    attendanceRecords,
    meetingResponses
  );
  const nextMeetingCode = generateNextMeetingCode(existingMeetings, existingMinutes);
  const presentNames = Array.from(
    new Set([...chairRoster.presentNames, ...connectPresentNames].filter(Boolean))
  );
  const presentUids = Array.from(
    new Set([...chairRoster.presentUids, ...meetingAttendance.map((a) => a.memberUid)].filter(Boolean))
  );

  // Cross-check non-present approved members against Chairperson dashboard attendance & apologies
  const chairByUid = new Map(
    attendanceRecords
      .filter((a) => a.weekDate === meeting.scheduledDate)
      .map((a) => [a.memberUid, a])
  );
  const rsvpByUid = new Map(
    meetingResponses
      .filter((r) => r.meetingDate === meeting.scheduledDate)
      .map((r) => [r.memberUid, r])
  );
  const effectiveApologyList: string[] = [];
  const effectiveAbsentWithoutApologyList: string[] = [];
  for (const member of approvedMembers) {
    const isPresentInConnectOrChair =
      presentUids.includes(member.uid) ||
      connectPresentUidSet.has(member.uid) ||
      connectPresentNameSet.has(member.displayName.trim().toLowerCase());
    if (isPresentInConnectOrChair) continue;
    const cRec = chairByUid.get(member.uid);
    const rRec = rsvpByUid.get(member.uid);
    if (cRec?.status === 'absent_apology' || rRec?.responseStatus === 'apology') {
      const reason = cRec?.notes || rRec?.apologyReason || 'Apology submitted';
      effectiveApologyList.push(`${member.displayName} (${reason})`);
    } else {
      effectiveAbsentWithoutApologyList.push(member.displayName);
    }
  }
  const combinedApologiesText = [
    effectiveApologyList.length > 0 ? `Absent with Apology: ${effectiveApologyList.join('; ')}` : '',
    effectiveAbsentWithoutApologyList.length > 0
      ? `Absent Without Apology: ${effectiveAbsentWithoutApologyList.join(', ')}`
      : '',
  ]
    .filter(Boolean)
    .join(' | ') || 'None (All approved members attended)';

  const resolvedDayAgendaInfo = resolveConnectDayAgenda({
    scheduledDate: meeting.scheduledDate,
    connectAgenda: meeting.agenda,
    governanceMeetings: existingMeetings,
  });
  const resolvedDayAgenda = resolvedDayAgendaInfo.agendaText;

  const handleUploadTranscriptFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 512_000) {
      setError('Transcript text file must be under 500 KB.');
      return;
    }
    try {
      const txt = await file.text();
      setTranscriptText(txt.slice(0, 30000));
      setSource('secretary_upload');
      setError('');
    } catch {
      setError('Unable to read the selected transcript file.');
    }
  };

  const handleGenerate = async () => {
    setError('');
    if (declinedAiMembers.length > 0) {
      setError(
        `AI processing blocked: ${declinedAiMembers.join(', ')} declined or withdrew AI transcription consent.`
      );
      return;
    }
    if (grantedAiCount === 0 && !aiConsentConfirmed) {
      setError('Please confirm that participants granted explicit AI/SAVA minutes consent.');
      return;
    }
    if (transcriptText.trim().length < 20) {
      setError('Please paste or upload at least 20 characters of verified meeting transcript notes.');
      return;
    }

    setGenerating(true);
    try {
      const result = await generateConnectSavaMinutesApi({
        meetingId: meeting.meetingId,
        transcriptText,
        aiConsentConfirmed: aiConsentConfirmed || grantedAiCount > 0,
      });
      setModelUsed(result.model);
      setFallbackReason(result.fallbackUsed ? result.fallbackReason || 'Local structured fallback used.' : '');
      setDraft(result.draft);
      const localInsights = extractMeetingInsightsFromTranscript(
        transcriptText,
        approvedMembers
      );
      setOpeningPrayerBy(result.draft.openingPrayerBy || localInsights.openingPrayerBy || '');
      setClosingPrayerBy(result.draft.closingPrayerBy || localInsights.closingPrayerBy || '');
      const resolvedActivities =
        result.draft.memberActivities && result.draft.memberActivities.length > 0
          ? result.draft.memberActivities
          : localInsights.memberActivities;
      setMemberActivitiesText(resolvedActivities.join('\n'));
      setMeetingSummary(result.draft.meetingSummary);
      setConfirmedDecisions(result.draft.confirmedDecisions);
      setSuggestedActions(result.draft.suggestedActions);
      setAobAndClosing(result.draft.aobAndClosing);
      setFormattedMinutesText(result.draft.formattedMinutesText);

      // Alert Secretary in AllyMember + Allies Dispatch offline SMS queue that draft is ready
      void notifySecretaryConnectMinutesReady({
        meeting,
        actor: currentUser,
        directory,
        meetingCode: nextMeetingCode,
      }).catch(() => undefined);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to generate SAVA minutes draft.');
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveMinutes = async (submitToChairperson: boolean) => {
    setError('');
    if (!formattedMinutesText.trim()) {
      setError('Generate or enter minutes text before saving.');
      return;
    }
    setSaving(true);
    try {
      const effectiveMeeting = resolvedDayAgenda
        ? { ...meeting, agenda: resolvedDayAgenda }
        : meeting;
      const parsedMemberActivities = memberActivitiesText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      const minutesId = await saveConnectTranscriptAndMinutesDraft({
        meeting: effectiveMeeting,
        user: currentUser,
        transcriptText,
        source,
        savaModelUsed: modelUsed || 'secretary_edited',
        formattedMinutesText,
        meetingSummary,
        confirmedDecisions,
        suggestedActions,
        aobAndClosing,
        openingPrayerBy: openingPrayerBy.trim() || undefined,
        closingPrayerBy: closingPrayerBy.trim() || undefined,
        memberActivities: parsedMemberActivities.length > 0 ? parsedMemberActivities : undefined,
        presentMemberNames: presentNames.length > 0 ? presentNames : [currentUser.displayName],
        presentMemberUids: presentUids.length > 0 ? presentUids : [currentUser.uid],
        submitForChairpersonApproval: submitToChairperson,
        directory,
        existingMeetings,
        existingMinutes,
        attendanceRecords,
        meetingResponses,
        apologiesOverrideText: combinedApologiesText,
      });
      onSavedMinutes(minutesId, submitToChairperson);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to save minutes draft.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-label="SAVA Meeting Minutes Assistant"
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
    >
      <div className="w-full max-w-4xl bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-2xl shadow-2xl overflow-hidden my-auto max-h-[92vh] flex flex-col">
        <div className="px-5 py-4 border-b border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 rounded-lg bg-emerald-100 dark:bg-emerald-900/50 text-[#0E6B38] dark:text-[#6EE7A0]">
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-display font-bold text-sm sm:text-base text-[#14231B] dark:text-[#EAF2EC] truncate">
                SAVA Meeting Minutes Studio — {meeting.title}
              </h3>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                Draft structured minutes from verified attendance &amp; consented transcript. Secretary review required before Chairperson approval.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close SAVA minutes studio"
            className="p-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#14231B] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {/* Consent & Verified Roster Bar */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] p-3.5 bg-[#FAFAF8] dark:bg-[#132018] space-y-1.5">
              <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC] flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                AI Transcription Consent Status
              </div>
              <p className="text-[#4B5E52] dark:text-[#9DB0A2]">
                Recorded opt-ins: <strong>{grantedAiCount}</strong> · Verified attendance:{' '}
                <strong>{presentNames.length}</strong> member(s)
              </p>
              {declinedAiMembers.length > 0 && (
                <p className="text-red-700 dark:text-red-400 font-semibold">
                  AI Blocked: {declinedAiMembers.join(', ')} declined or withdrew AI transcription consent.
                </p>
              )}
              {grantedAiCount === 0 && declinedAiMembers.length === 0 && (
                <label className="flex items-start gap-2 pt-1 cursor-pointer text-[#14231B] dark:text-[#EAF2EC]">
                  <input
                    type="checkbox"
                    checked={aiConsentConfirmed}
                    onChange={(e) => setAiConsentConfirmed(e.target.checked)}
                    className="mt-0.5 accent-[#0E6B38]"
                  />
                  <span>
                    I confirm all participating members explicitly consented to SAVA AI minutes drafting for this meeting.
                  </span>
                </label>
              )}
            </div>

            <div className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] p-3.5 bg-[#FAFAF8] dark:bg-[#132018] space-y-1.5">
              <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                Combined Attendance &amp; Apologies ({nextMeetingCode})
              </div>
              <p className="text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
                <strong>Present ({presentNames.length}):</strong>{' '}
                {presentNames.length > 0
                  ? presentNames.join(', ')
                  : 'No attendance logged yet — Secretary will confirm.'}
              </p>
              {effectiveApologyList.length > 0 && (
                <p className="text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
                  <strong>Absent with Apology ({effectiveApologyList.length}):</strong>{' '}
                  {effectiveApologyList.join('; ')}
                </p>
              )}
              {effectiveAbsentWithoutApologyList.length > 0 && (
                <p className="text-amber-700 dark:text-amber-300 leading-relaxed">
                  <strong>
                    Absent Without Apology ({effectiveAbsentWithoutApologyList.length} — per Chairperson dashboard):
                  </strong>{' '}
                  {effectiveAbsentWithoutApologyList.join(', ')}
                </p>
              )}
            </div>
          </div>

          {resolvedDayAgenda && (
            <div className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] p-3.5 bg-[#FAFAF8] dark:bg-[#132018] space-y-1">
              <div className="font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                Day&apos;s Scheduled Agenda Loaded for SAVA ({meeting.scheduledDate})
                {resolvedDayAgendaInfo.sourceLabel ? ` · ${resolvedDayAgendaInfo.sourceLabel}` : ''}
              </div>
              <pre className="whitespace-pre-wrap font-sans text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
                {resolvedDayAgenda}
              </pre>
            </div>
          )}

          {preloadedNotice && (
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 text-[#0E6B38] dark:text-[#6EE7A0] font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{preloadedNotice}</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 p-3 text-red-700 dark:text-red-300 flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Step 1: Transcript Input */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="connect-transcript-input"
                className="font-semibold text-[#14231B] dark:text-[#EAF2EC]"
              >
                Meeting Transcript or Secretary Discussion Notes
              </label>
              <div className="flex items-center gap-2">
                <select
                  value={source}
                  onChange={(e) =>
                    setSource(
                      e.target.value as 'secretary_upload' | 'browser_captions' | 'post_meeting_notes'
                    )
                  }
                  className="px-2.5 py-1.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018] text-[#14231B] dark:text-[#EAF2EC]"
                >
                  <option value="secretary_upload">Uploaded / Pasted Transcript</option>
                  <option value="browser_captions">Live Browser Captions</option>
                  <option value="post_meeting_notes">Secretary Post-Meeting Notes</option>
                </select>
                <label
                  data-allow-background-picker="true"
                  onPointerDown={() => markExternalAppLaunchWindow(600_000)}
                  onTouchStart={() => markExternalAppLaunchWindow(600_000)}
                  onClick={() => markExternalAppLaunchWindow(600_000)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018] font-semibold cursor-pointer hover:bg-[#F3F6F3] dark:hover:bg-[#223528]"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload .txt</span>
                  <input
                    type="file"
                    accept=".txt,.vtt,.srt,text/plain"
                    data-allow-background-picker="true"
                    onClick={() => markExternalAppLaunchWindow(600_000)}
                    onChange={handleUploadTranscriptFile}
                    className="sr-only"
                  />
                </label>
              </div>
            </div>

            <textarea
              id="connect-transcript-input"
              rows={6}
              value={transcriptText}
              onChange={(e) => setTranscriptText(e.target.value)}
              placeholder="Paste the meeting transcript or discussion record here. SAVA will organize agenda items, confirmed decisions, and follow-ups without inventing attendance or financial numbers..."
              className="w-full rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-3 text-[#14231B] dark:text-[#EAF2EC] focus:outline-none focus:ring-2 focus:ring-[#0E6B38]"
            />

            <div className="flex items-center justify-between gap-3">
              <span className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                SAVA strictly grounds minutes in this transcript + verified attendance and never auto-publishes.
              </span>
              <button
                type="button"
                disabled={generating || declinedAiMembers.length > 0}
                onClick={handleGenerate}
                className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] rounded-xl bg-[#0E6B38] hover:bg-[#0B572D] disabled:opacity-50 text-white font-semibold cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                {generating ? 'Drafting with SAVA...' : 'Generate Structured Minutes Draft'}
              </button>
            </div>
          </div>

          {/* Step 2: Secretary Review & Editing */}
          {draft && (
            <div className="space-y-4 pt-3 border-t border-[#DCE5DC] dark:border-[#2A3D30]">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {fallbackReason
                      ? 'SAVA Draft Ready (Local Structured Fallback)'
                      : 'SAVA Draft Ready for Secretary Review'}
                  </span>
                </div>
                <span className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                  Review &amp; edit before saving or sending to Chairperson
                </span>
              </div>

              {fallbackReason && (
                <div className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 px-3.5 py-2.5 text-[11px] text-amber-900 dark:text-amber-200">
                  <strong>SAVA Local Draft Mode:</strong> {fallbackReason} Attendance, meeting code, prayers, and detected decisions/actions were assembled locally — please review wording before submitting.
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                    Opening Prayer Led By
                  </label>
                  <input
                    type="text"
                    value={openingPrayerBy}
                    onChange={(e) => setOpeningPrayerBy(e.target.value)}
                    placeholder="Not recorded in transcript (enter member name)"
                    className="w-full rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] px-3 py-2 text-[#14231B] dark:text-[#EAF2EC]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                    Closing Prayer Led By
                  </label>
                  <input
                    type="text"
                    value={closingPrayerBy}
                    onChange={(e) => setClosingPrayerBy(e.target.value)}
                    placeholder="Not recorded in transcript (enter member name)"
                    className="w-full rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] px-3 py-2 text-[#14231B] dark:text-[#EAF2EC]"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                  Detected Member Activities &amp; Contributions (One per line)
                </label>
                <textarea
                  rows={3}
                  value={memberActivitiesText}
                  onChange={(e) => setMemberActivitiesText(e.target.value)}
                  placeholder="Member speaking turns, proposals, motions, and follow-ups extracted from the transcript & room chat..."
                  className="w-full rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-2.5 text-[#14231B] dark:text-[#EAF2EC]"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                    Confirmed Decisions (Explicitly Agreed)
                  </label>
                  <textarea
                    rows={4}
                    value={confirmedDecisions}
                    onChange={(e) => setConfirmedDecisions(e.target.value)}
                    className="w-full rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20 p-2.5 text-[#14231B] dark:text-[#EAF2EC]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                    Suggested Action Items / Secretary Notes (Non-Binding)
                  </label>
                  <textarea
                    rows={4}
                    value={suggestedActions}
                    onChange={(e) => setSuggestedActions(e.target.value)}
                    className="w-full rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/40 dark:bg-amber-950/20 p-2.5 text-[#14231B] dark:text-[#EAF2EC]"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                  Meeting Summary &amp; AOB
                </label>
                <textarea
                  rows={3}
                  value={meetingSummary}
                  onChange={(e) => setMeetingSummary(e.target.value)}
                  className="w-full rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-2.5 text-[#14231B] dark:text-[#EAF2EC]"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                  Formatted Official Minutes Document (Editable)
                </label>
                <textarea
                  rows={8}
                  value={formattedMinutesText}
                  onChange={(e) => setFormattedMinutesText(e.target.value)}
                  className="w-full rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-3 font-mono text-[11px] leading-relaxed text-[#14231B] dark:text-[#EAF2EC]"
                />
              </div>

              <div className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] px-3.5 py-2.5 text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                <strong>Approval Workflow:</strong> Submit to Chairperson for approval → once approved, the Secretary is notified with a ready-to-share WhatsApp link &amp; PDF export, and the approved minutes become binding policy memory inside SAVA.
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(formattedMinutesText);
                    setCopiedMsg('Minutes text copied — ready to paste or edit in WhatsApp.');
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[42px] rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018] font-semibold text-[#0E6B38] dark:text-[#6EE7A0] cursor-pointer"
                >
                  <Copy className="w-4 h-4" />
                  Copy Draft Text
                </button>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveMinutes(false)}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018] font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] cursor-pointer"
                  >
                    <FileText className="w-4 h-4" />
                    Save as Secretary Draft
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveMinutes(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] rounded-xl bg-[#0E6B38] hover:bg-[#0B572D] text-white font-semibold cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                    {saving ? 'Sending to Chairperson...' : 'Send Directly to Chairperson for Approval'}
                  </button>
                </div>
              </div>
              {copiedMsg && (
                <div className="text-[11px] font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                  {copiedMsg}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
