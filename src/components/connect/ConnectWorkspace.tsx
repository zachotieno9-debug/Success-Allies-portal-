import { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import {
  AlertTriangle,
  BookOpen,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Film,
  HardDrive,
  History,
  Link2,
  Lock,
  Mic,
  MonitorCheck,
  Play,
  PlusCircle,
  RefreshCw,
  Search,
  Settings,
  Share2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  Video,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import type {
  AttendanceCheckInRecord,
  ConnectAttendanceRecord,
  ConnectChatMessageRecord,
  ConnectConsentRecord,
  ConnectMeetingRecord,
  ConnectParticipantRecord,
  ConnectReadinessStatus,
  ConnectRecordingRecord,
  DirectoryMember,
  MeetingRecord,
  MeetingResponseRecord,
  MinutesRecord,
  UserAccount,
} from '../../types/portal';
import {
  buildConnectWhatsAppShareUrl,
  classifyConnectMeetingForDashboard,
  CONNECT_BRAND_TAGLINE,
  CONNECT_BRAND_TITLE,
  detectBrowserScreenShareSupport,
  formatBytesHuman,
  formatDurationClock,
  formatIsoToEatDateTime,
  formatIsoToEatTime,
  isAutoScheduledMondayConnectMeeting,
  parseMeetingIdFromInput,
} from '../../lib/connectHelpers';
import { CONNECT_AUDIO_CAPTURE_DEFAULTS } from '../../lib/connectAudioEngine';
import {
  createConnectMeetingApi,
  deleteConnectRecordingApi,
  fetchConnectStatus,
  fetchRecordingPlaybackUrlApi,
  reconcileConnectLiveMeetingsApi,
  syncConnectRecordingApi,
} from '../../lib/connectService';
import { getTodayNairobiIso } from '../../lib/accounting';
import {
  buildUpcomingAgendasCatalog,
  getApproved2027MeetingByDate,
} from '../../lib/fortnightly2027Calendar';
import { ConnectLiveRoom } from './ConnectLiveRoom';
import { ConnectSavaMinutesModal } from './ConnectSavaMinutesModal';

export type ConnectSubTab =
  | 'dashboard'
  | 'agendas'
  | 'schedule'
  | 'join'
  | 'room'
  | 'history'
  | 'recordings'
  | 'attendance'
  | 'settings';

interface ConnectWorkspaceProps {
  currentUser: UserAccount;
  directory?: DirectoryMember[];
  governanceMeetings?: MeetingRecord[];
  governanceMinutes?: MinutesRecord[];
  attendanceRecords?: AttendanceCheckInRecord[];
  meetingResponses?: MeetingResponseRecord[];
  initialMeetingId?: string | null;
  onClearInitialMeetingId?: () => void;
  focusSubTab?: { tab?: ConnectSubTab; tick: number } | null;
}

export function ConnectWorkspace({
  currentUser,
  directory = [],
  governanceMeetings = [],
  governanceMinutes = [],
  attendanceRecords = [],
  meetingResponses = [],
  initialMeetingId = null,
  onClearInitialMeetingId,
  focusSubTab = null,
}: ConnectWorkspaceProps) {
  const canCreateMeetings = ['chairperson', 'secretary', 'admin'].includes(currentUser.role);
  const canDeleteRecordings = ['chairperson', 'admin'].includes(currentUser.role);
  const isOfficer = ['chairperson', 'secretary', 'treasurer', 'assistant_treasurer', 'admin'].includes(
    currentUser.role
  );

  const [subTab, setSubTab] = useState<ConnectSubTab>('dashboard');
  const [meetings, setMeetings] = useState<ConnectMeetingRecord[]>([]);
  const [participants, setParticipants] = useState<ConnectParticipantRecord[]>([]);
  const [consents, setConsents] = useState<ConnectConsentRecord[]>([]);
  const [attendance, setAttendance] = useState<ConnectAttendanceRecord[]>([]);
  const [recordings, setRecordings] = useState<ConnectRecordingRecord[]>([]);
  const [chatMessages, setChatMessages] = useState<ConnectChatMessageRecord[]>([]);
  const [activeMeetingId, setActiveMeetingId] = useState<string>('');
  const [readiness, setReadiness] = useState<ConnectReadinessStatus | null>(null);
  const [statusError, setStatusError] = useState('');
  const [toast, setToast] = useState('');
  const [serverLiveCounts, setServerLiveCounts] = useState<Record<string, number>>({});
  const [dashboardNowMs, setDashboardNowMs] = useState(() => Date.now());

  // Schedule Meeting Form
  const [schedTitle, setSchedTitle] = useState('');
  const [schedDesc, setSchedDesc] = useState('');
  const [schedAgenda, setSchedAgenda] = useState('');
  const [schedDate, setSchedDate] = useState(() => getTodayNairobiIso());
  const [schedTime, setSchedTime] = useState('21:10');
  const [schedDuration, setSchedDuration] = useState(60);
  const [schedAdmissionMode, setSchedAdmissionMode] = useState<
    'approved_members' | 'chairperson_approval'
  >('approved_members');
  const [schedAllowScreenShare, setSchedAllowScreenShare] = useState(false);
  const [schedSecretaryRecord, setSchedSecretaryRecord] = useState(true);
  const [schedSaving, setSchedSaving] = useState(false);
  const [lastCreatedMeeting, setLastCreatedMeeting] = useState<ConnectMeetingRecord | null>(null);

  // Join Meeting Form
  const [joinInput, setJoinInput] = useState('');
  const [joinError, setJoinError] = useState('');

  // History Search
  const [historySearch, setHistorySearch] = useState('');

  // Incoming Agendas Browser & Search
  const [agendaSearch, setAgendaSearch] = useState('');
  const [agendaSourceFilter, setAgendaSourceFilter] = useState<'all' | 'scheduled' | 'roadmap'>('all');

  // Recording Playback & Delete
  const [playbackMedia, setPlaybackMedia] = useState<{
    title: string;
    url: string;
    expiresInSeconds: number;
  } | null>(null);
  const [recordingBusyId, setRecordingBusyId] = useState('');

  // SAVA Minutes Modal
  const [savaMeeting, setSavaMeeting] = useState<ConnectMeetingRecord | null>(null);
  const [savaInitialTranscript, setSavaInitialTranscript] = useState('');

  // Device Pre-Flight Diagnostics (Settings Tab)
  const [preflightStatus, setPreflightStatus] = useState<{
    checked: boolean;
    micOk: boolean;
    camOk: boolean;
    message: string;
  }>({ checked: false, micOk: false, camOk: false, message: '' });

  // Focus navigation from SAVA chatbot
  useEffect(() => {
    if (focusSubTab?.tab) {
      setSubTab(focusSubTab.tab);
    }
  }, [focusSubTab]);

  // Firestore Real-Time Subscriptions for Success Allies Connect
  useEffect(() => {
    const unsubs: Array<() => void> = [];

    unsubs.push(
      onSnapshot(
        collection(db, 'connectMeetings'),
        (snap) => {
          const list = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as ConnectMeetingRecord),
          }));
          list.sort((a, b) => (b.createdAtIso || '').localeCompare(a.createdAtIso || ''));
          setMeetings(list);
        },
        (err) => {
          if ((err as { code?: string })?.code !== 'permission-denied') {
            handleFirestoreError(err, OperationType.LIST, 'connectMeetings');
          }
        }
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'connectParticipants'),
        (snap) => {
          setParticipants(
            snap.docs.map((d) => ({ id: d.id, ...(d.data() as ConnectParticipantRecord) }))
          );
        },
        (err) => {
          if ((err as { code?: string })?.code !== 'permission-denied') {
            handleFirestoreError(err, OperationType.LIST, 'connectParticipants');
          }
        }
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'connectConsents'),
        (snap) => {
          setConsents(snap.docs.map((d) => ({ id: d.id, ...(d.data() as ConnectConsentRecord) })));
        },
        (err) => {
          if ((err as { code?: string })?.code !== 'permission-denied') {
            handleFirestoreError(err, OperationType.LIST, 'connectConsents');
          }
        }
      )
    );

    const attQuery = isOfficer
      ? collection(db, 'connectAttendance')
      : query(collection(db, 'connectAttendance'), where('memberUid', '==', currentUser.uid));
    unsubs.push(
      onSnapshot(
        attQuery,
        (snap) => {
          const list = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as ConnectAttendanceRecord),
          }));
          list.sort((a, b) => (b.lastJoinedAtIso || '').localeCompare(a.lastJoinedAtIso || ''));
          setAttendance(list);
        },
        (err) => {
          if ((err as { code?: string })?.code !== 'permission-denied') {
            handleFirestoreError(err, OperationType.LIST, 'connectAttendance');
          }
        }
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'connectRecordings'),
        (snap) => {
          const list = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as ConnectRecordingRecord),
          }));
          list.sort((a, b) => (b.startedAtIso || '').localeCompare(a.startedAtIso || ''));
          setRecordings(list);
        },
        (err) => {
          if ((err as { code?: string })?.code !== 'permission-denied') {
            handleFirestoreError(err, OperationType.LIST, 'connectRecordings');
          }
        }
      )
    );

    return () => {
      for (const u of unsubs) u();
    };
  }, [currentUser.uid, isOfficer]);

  // Real-time chat subscription scoped to active meeting room
  useEffect(() => {
    if (!activeMeetingId) {
      setChatMessages([]);
      return;
    }
    const q = query(collection(db, 'connectChat'), where('meetingId', '==', activeMeetingId));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as ConnectChatMessageRecord),
        }));
        list.sort((a, b) => (a.sentAtIso || '').localeCompare(b.sentAtIso || ''));
        setChatMessages(list);
      },
      (err) => {
        if ((err as { code?: string })?.code !== 'permission-denied') {
          handleFirestoreError(err, OperationType.LIST, 'connectChat');
        }
      }
    );
    return () => unsub();
  }, [activeMeetingId]);

  const loadReadiness = useCallback(async () => {
    setStatusError('');
    try {
      const status = await fetchConnectStatus();
      setReadiness(status);
    } catch (err: unknown) {
      setStatusError(
        err instanceof Error ? err.message : 'Unable to reach Success Allies Connect backend.'
      );
    }
  }, []);

  const runLiveReconciliation = useCallback(async () => {
    try {
      const res = await reconcileConnectLiveMeetingsApi();
      if (res?.liveCounts && typeof res.liveCounts === 'object') {
        setServerLiveCounts(res.liveCounts);
      }
    } catch {
      // Non-fatal fallback: dashboard client classification still hides stale empty live rooms
    }
  }, []);

  useEffect(() => {
    void loadReadiness();
    void runLiveReconciliation();
    const tickTimer = window.setInterval(() => {
      setDashboardNowMs(Date.now());
    }, 15_000);
    const reconcileTimer = window.setInterval(() => {
      void runLiveReconciliation();
    }, 30_000);
    const handleFocusOrVisibility = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        setDashboardNowMs(Date.now());
        void runLiveReconciliation();
      }
    };
    window.addEventListener('focus', handleFocusOrVisibility);
    document.addEventListener('visibilitychange', handleFocusOrVisibility);
    return () => {
      window.clearInterval(tickTimer);
      window.clearInterval(reconcileTimer);
      window.removeEventListener('focus', handleFocusOrVisibility);
      document.removeEventListener('visibilitychange', handleFocusOrVisibility);
    };
  }, [loadReadiness, runLiveReconciliation]);

  // Handle direct /meeting/{meetingId} deep-link arrival
  useEffect(() => {
    if (!initialMeetingId) return;
    setActiveMeetingId(initialMeetingId);
    setJoinInput(initialMeetingId);
    setSubTab('room');
    onClearInitialMeetingId?.();
  }, [initialMeetingId, onClearInitialMeetingId]);

  const activeMeeting = useMemo(
    () => meetings.find((m) => m.meetingId === activeMeetingId) || null,
    [activeMeetingId, meetings]
  );

  const classifiedByMeetingId = useMemo(() => {
    const map = new Map<string, ReturnType<typeof classifyConnectMeetingForDashboard>>();
    for (const m of meetings) {
      map.set(
        m.meetingId,
        classifyConnectMeetingForDashboard({
          meeting: m,
          participants,
          nowMs: dashboardNowMs,
          serverLiveCount:
            typeof serverLiveCounts[m.meetingId] === 'number'
              ? serverLiveCounts[m.meetingId]
              : undefined,
        })
      );
    }
    return map;
  }, [dashboardNowMs, meetings, participants, serverLiveCounts]);

  const liveMeetings = useMemo(
    () => meetings.filter((m) => classifiedByMeetingId.get(m.meetingId)?.bucket === 'live'),
    [classifiedByMeetingId, meetings]
  );
  const upcomingMeetings = useMemo(
    () => meetings.filter((m) => classifiedByMeetingId.get(m.meetingId)?.bucket === 'scheduled'),
    [classifiedByMeetingId, meetings]
  );
  const completedMeetings = useMemo(
    () => meetings.filter((m) => classifiedByMeetingId.get(m.meetingId)?.bucket === 'ended'),
    [classifiedByMeetingId, meetings]
  );

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return completedMeetings;
    return completedMeetings.filter(
      (m) =>
        m.title.toLowerCase().includes(q) ||
        m.createdByName.toLowerCase().includes(q) ||
        m.scheduledDate.includes(q)
    );
  }, [completedMeetings, historySearch]);

  const participantCountByMeeting = useMemo(() => {
    const counts = new Map<string, number>();
    for (const [meetingId, info] of classifiedByMeetingId.entries()) {
      counts.set(meetingId, info.liveCount);
    }
    return counts;
  }, [classifiedByMeetingId]);

  const upcomingAgendasList = useMemo(
    () =>
      buildUpcomingAgendasCatalog({
        fromDateIso: getTodayNairobiIso(),
        searchQuery: agendaSearch,
        sourceFilter: agendaSourceFilter,
        connectMeetings: [...liveMeetings, ...upcomingMeetings],
        governanceMeetings,
      }),
    [agendaSearch, agendaSourceFilter, governanceMeetings, liveMeetings, upcomingMeetings]
  );

  const selectedDateRoadmapSlot = useMemo(
    () => getApproved2027MeetingByDate(schedDate),
    [schedDate]
  );

  const handleCreateMeeting = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusError('');
    setSchedSaving(true);
    try {
      const res = await createConnectMeetingApi({
        title: schedTitle,
        description: schedDesc,
        agenda: schedAgenda,
        scheduledDate: schedDate,
        startTime: schedTime,
        expectedDurationMinutes: schedDuration,
        admissionMode: schedAdmissionMode,
        allowMemberScreenShare: schedAllowScreenShare,
        secretaryCanRecord: schedSecretaryRecord,
      });
      setLastCreatedMeeting(res.meeting);
      setSchedTitle('');
      setSchedDesc('');
      setSchedAgenda('');
      setToast(`Created "${res.meeting.title}". Secure join link ready to share.`);
    } catch (err: unknown) {
      setStatusError(err instanceof Error ? err.message : 'Unable to create meeting.');
    } finally {
      setSchedSaving(false);
    }
  };

  const handleOpenMeetingRoom = (meetingId: string) => {
    setJoinError('');
    setStatusError('');
    const target = meetings.find((m) => m.meetingId === meetingId);
    if (!target) {
      const msg = 'Meeting ID not found in active Success Allies meetings.';
      setJoinError(msg);
      setStatusError(msg);
      return;
    }
    const nowNow = Date.now();
    setDashboardNowMs(nowNow);
    const info = classifyConnectMeetingForDashboard({
      meeting: target,
      participants,
      nowMs: nowNow,
      serverLiveCount:
        typeof serverLiveCounts[target.meetingId] === 'number'
          ? serverLiveCounts[target.meetingId]
          : undefined,
    });
    if (!info.joinWindow.allowed) {
      setJoinError(info.joinWindow.message);
      setStatusError(info.joinWindow.message);
      return;
    }
    setActiveMeetingId(meetingId);
    setSubTab('room');
  };

  const handleJoinByInput = (e: React.FormEvent) => {
    e.preventDefault();
    const id = parseMeetingIdFromInput(joinInput);
    if (!id) {
      setJoinError('Enter a valid Success Allies meeting ID or invitation link.');
      return;
    }
    handleOpenMeetingRoom(id);
  };

  const handleShareNative = async (meeting: ConnectMeetingRecord) => {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `Success Allies Connect — ${meeting.title}`,
          text: `${meeting.title} on ${meeting.scheduledDate} at ${meeting.startTime} (EAT). Join securely as a registered member:`,
          url: meeting.joinUrl,
        });
        return;
      } catch {
        // Fallback to copy
      }
    }
    await navigator.clipboard?.writeText(meeting.joinUrl);
    setToast('Invitation link copied to clipboard.');
  };

  const handlePlayOrDownloadRecording = async (
    rec: ConnectRecordingRecord,
    download: boolean
  ) => {
    if (!rec.recordingId) return;
    setRecordingBusyId(rec.recordingId);
    setStatusError('');
    try {
      const res = await fetchRecordingPlaybackUrlApi(rec.recordingId, download);
      if (download) {
        const a = document.createElement('a');
        a.href = res.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.click();
      } else {
        setPlaybackMedia({
          title: rec.meetingTitle,
          url: res.url,
          expiresInSeconds: res.expiresInSeconds,
        });
      }
    } catch (err: unknown) {
      setStatusError(err instanceof Error ? err.message : 'Unable to load recording link.');
    } finally {
      setRecordingBusyId('');
    }
  };

  const handleDeleteRecording = async (rec: ConnectRecordingRecord) => {
    if (!canDeleteRecordings) return;
    setRecordingBusyId(rec.recordingId);
    setStatusError('');
    try {
      await deleteConnectRecordingApi(
        rec.recordingId,
        `Deleted from Recording Library by ${currentUser.displayName}`
      );
      setToast(`Deleted recording for "${rec.meetingTitle}".`);
      void loadReadiness();
    } catch (err: unknown) {
      setStatusError(err instanceof Error ? err.message : 'Unable to delete recording.');
    } finally {
      setRecordingBusyId('');
    }
  };

  const handleRunDevicePreflight = async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setPreflightStatus({
        checked: true,
        micOk: false,
        camOk: false,
        message: 'Browser media APIs are unavailable. Use HTTPS in Chrome on Android or desktop.',
      });
      return;
    }
    let micOk = false;
    let camOk = false;
    const notes: string[] = [];
    try {
      const aStream = await navigator.mediaDevices.getUserMedia({
        audio: CONNECT_AUDIO_CAPTURE_DEFAULTS,
      });
      micOk = aStream.getAudioTracks().length > 0;
      aStream.getTracks().forEach((t) => t.stop());
      if (typeof navigator.mediaDevices.enumerateDevices === 'function') {
        const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
        const micCount = devices.filter((d) => d.kind === 'audioinput').length;
        const speakerCount = devices.filter((d) => d.kind === 'audiooutput').length;
        if (micCount > 0) {
          notes.push(
            `Detected ${micCount} microphone${micCount > 1 ? 's' : ''}${speakerCount > 0 ? ` and ${speakerCount} speaker output(s)` : ''}.`
          );
        }
      }
    } catch {
      notes.push('Microphone permission was blocked or no mic was detected.');
    }
    try {
      const vStream = await navigator.mediaDevices.getUserMedia({ video: true });
      camOk = vStream.getVideoTracks().length > 0;
      vStream.getTracks().forEach((t) => t.stop());
    } catch {
      notes.push('Camera unavailable or blocked — you can still join meetings in Audio-Only mode.');
    }
    setPreflightStatus({
      checked: true,
      micOk,
      camOk,
      message:
        notes.length > 0
          ? notes.join(' ')
          : 'Camera and Microphone permissions are working properly on this device.',
    });
  };

  const screenSupport = useMemo(() => detectBrowserScreenShareSupport(), []);

  const navButtons: Array<{ key: ConnectSubTab; label: string; icon: typeof Video; visible: boolean }> = [
    { key: 'dashboard', label: 'Dashboard', icon: Video, visible: true },
    { key: 'agendas', label: '33 Meeting Agendas', icon: BookOpen, visible: true },
    { key: 'schedule', label: 'Schedule Meeting', icon: PlusCircle, visible: canCreateMeetings },
    { key: 'join', label: 'Join Meeting', icon: Link2, visible: true },
    { key: 'room', label: 'Live Room', icon: MonitorCheck, visible: true },
    { key: 'history', label: 'Meeting History', icon: History, visible: true },
    { key: 'recordings', label: 'Recording Library', icon: Film, visible: true },
    { key: 'attendance', label: 'Meeting Attendance', icon: ClipboardList, visible: true },
    { key: 'settings', label: 'Meeting Settings', icon: Settings, visible: true },
  ];

  return (
    <div className="space-y-5">
      {/* Branded Header */}
      <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-2xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-[#0E6B38] dark:text-[#6EE7A0]">
            <ShieldCheck className="w-4 h-4" />
            Registered Member Conferencing · LiveKit WebRTC
          </div>
          <h2 className="font-display font-bold text-xl sm:text-2xl text-[#14231B] dark:text-[#EAF2EC]">
            {CONNECT_BRAND_TITLE}
          </h2>
          <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">{CONNECT_BRAND_TAGLINE}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {canCreateMeetings && (
            <button
              type="button"
              onClick={() => setSubTab('schedule')}
              className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-bold cursor-pointer"
            >
              <PlusCircle className="w-4 h-4" />
              CREATE MEETING
            </button>
          )}
          <button
            type="button"
            onClick={() => setSubTab('join')}
            className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] cursor-pointer"
          >
            <Link2 className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
            Join by Link / ID
          </button>
        </div>
      </div>

      {/* Section Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {navButtons
          .filter((b) => b.visible)
          .map((btn) => {
            const Icon = btn.icon;
            const active = subTab === btn.key;
            return (
              <button
                key={btn.key}
                type="button"
                onClick={() => setSubTab(btn.key)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-xl text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#0E6B38] text-white'
                    : 'bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#14231B] dark:hover:text-[#EAF2EC]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{btn.label}</span>
              </button>
            );
          })}
      </div>

      {toast && (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 p-3.5 text-xs flex items-center justify-between gap-2 text-[#14231B] dark:text-[#EAF2EC]"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0] shrink-0" />
            <span>{toast}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast('')}
            className="text-xs underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {statusError && (
        <div
          role="alert"
          className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-3.5 text-xs flex items-center justify-between gap-2 text-[#14231B] dark:text-[#EAF2EC]"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-[#A56D0A] dark:text-[#FBBF24] shrink-0" />
            <span>{statusError}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusError('')}
            className="text-xs underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* 1. MEETING DASHBOARD */}
      {subTab === 'dashboard' && (
        <div className="space-y-5">
          {readiness && !readiness.livekitConfigured && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-4 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="font-bold text-[#A56D0A] dark:text-[#FBBF24]">
                  LiveKit Video Server Credentials Required Before Hosting Live Video Rooms
                </div>
                <p className="text-[#4B5E52] dark:text-[#9DB0A2]">
                  Scheduling, invitation links, attendance tracking, and SAVA minutes work now. Configure LiveKit credentials in backend environment variables to activate live audio/video streams.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSubTab('settings')}
                className="px-3.5 py-2 rounded-lg bg-[#0E6B38] text-white font-semibold shrink-0 cursor-pointer"
              >
                Open Setup Diagnostics
              </button>
            </div>
          )}

          {/* Summary Stat Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4">
              <div className="text-[11px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2]">
                Live Now
              </div>
              <div className="font-display font-bold text-2xl text-[#0E6B38] dark:text-[#6EE7A0] mt-1 font-mono-num">
                {liveMeetings.length}
              </div>
            </div>
            <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4">
              <div className="text-[11px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2]">
                Upcoming Scheduled
              </div>
              <div className="font-display font-bold text-2xl text-[#14231B] dark:text-[#EAF2EC] mt-1 font-mono-num">
                {upcomingMeetings.length}
              </div>
            </div>
            <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4">
              <div className="text-[11px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2]">
                Completed Meetings
              </div>
              <div className="font-display font-bold text-2xl text-[#14231B] dark:text-[#EAF2EC] mt-1 font-mono-num">
                {completedMeetings.length}
              </div>
            </div>
            <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4">
              <div className="text-[11px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2]">
                Available Recordings
              </div>
              <div className="font-display font-bold text-2xl text-[#C88A14] dark:text-[#FBBF24] mt-1 font-mono-num">
                {recordings.filter((r) => r.status === 'completed').length}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSubTab('agendas')}
              className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] hover:border-[#0E6B38] dark:hover:border-[#6EE7A0] rounded-xl p-4 text-left transition-colors cursor-pointer group"
            >
              <div className="text-[11px] font-semibold text-[#0E6B38] dark:text-[#6EE7A0] flex items-center justify-between">
                <span>33 Stored Agendas</span>
                <BookOpen className="w-3.5 h-3.5 opacity-70 group-hover:opacity-100" />
              </div>
              <div className="font-display font-bold text-2xl text-[#14231B] dark:text-[#EAF2EC] mt-1 font-mono-num">
                33
              </div>
            </button>
          </div>

          {/* Active & Upcoming Meetings */}
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display font-bold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                Active &amp; Upcoming Meetings
              </h3>
              <span className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                Verified Group Members Only
              </span>
            </div>

            {liveMeetings.length === 0 && upcomingMeetings.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#DCE5DC] dark:border-[#2A3D30] p-6 text-center text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                No upcoming or live meetings scheduled yet.
                {canCreateMeetings && ' Click CREATE MEETING above to schedule the next online session.'}
              </div>
            ) : (
              <div className="space-y-3">
                {[...liveMeetings, ...upcomingMeetings].map((m) => {
                  const info = classifiedByMeetingId.get(m.meetingId);
                  const liveCount = participantCountByMeeting.get(m.meetingId) || 0;
                  const isLiveCard = info?.bucket === 'live' && liveCount > 0;
                  const isBeforeStart = info?.joinWindow.reason === 'before_start';
                  const isAutoMonday = isAutoScheduledMondayConnectMeeting(m);
                  const opensTimeLabel = isAutoMonday ? '9:00 PM EAT' : `${m.startTime} EAT`;
                  const hasRec = recordings.some(
                    (r) => r.meetingId === m.meetingId && r.status === 'completed'
                  );
                  return (
                    <div
                      key={m.meetingId}
                      className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                    >
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                              isLiveCard
                                ? 'bg-red-600 text-white'
                                : 'bg-emerald-100 dark:bg-emerald-900/60 text-[#0E6B38] dark:text-[#6EE7A0]'
                            }`}
                          >
                            {isLiveCard ? 'LIVE NOW' : 'SCHEDULED'}
                          </span>
                          {m.recordingActive && isLiveCard && (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-300">
                              Recording Active
                            </span>
                          )}
                          {hasRec && (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 dark:bg-amber-950 text-[#A56D0A] dark:text-[#FBBF24]">
                              Recording Ready
                            </span>
                          )}
                          {isLiveCard ? (
                            <span className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] flex items-center gap-1">
                              <Users className="w-3.5 h-3.5" />
                              {liveCount} live
                            </span>
                          ) : (
                            <span className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] flex items-center gap-1">
                              <Clock className="w-3.5 h-3.5" />
                              {isBeforeStart
                                ? `Locked until ${opensTimeLabel}`
                                : isAutoMonday
                                  ? 'Open from 9:00 PM EAT (0 in room)'
                                  : 'Open anytime (0 in room)'}
                            </span>
                          )}
                        </div>

                        <h4 className="font-display font-bold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                          {m.title}
                        </h4>
                        <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] flex flex-wrap items-center gap-3">
                          <span className="inline-flex items-center gap-1">
                            <Calendar className="w-3.5 h-3.5" />
                            {m.scheduledDate}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5" />
                            {m.startTime} EAT ({m.expectedDurationMinutes}m)
                          </span>
                          <span>Host: {m.createdByName}</span>
                        </div>
                        {m.description && (
                          <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] line-clamp-2">
                            {m.description}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleOpenMeetingRoom(m.meetingId)}
                          className={`inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] rounded-xl text-xs font-bold cursor-pointer ${
                            isBeforeStart
                              ? 'border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#EEF2EE] dark:bg-[#1E3125] text-[#4B5E52] dark:text-[#9DB0A2]'
                              : isLiveCard
                                ? 'bg-red-600 hover:bg-red-700 text-white'
                                : 'bg-[#0E6B38] hover:bg-[#0B572D] text-white'
                          }`}
                        >
                          {isBeforeStart ? (
                            <Lock className="w-4 h-4" />
                          ) : (
                            <Video className="w-4 h-4" />
                          )}
                          {isBeforeStart
                            ? `Opens ${opensTimeLabel}`
                            : isLiveCard
                              ? 'Join Live Meeting'
                              : 'Start / Join Room'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(m.joinUrl);
                            setToast('Meeting link copied.');
                          }}
                          className="inline-flex items-center gap-1 px-3 py-2 min-h-[42px] rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-xs font-semibold cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          Copy
                        </button>
                        <a
                          href={buildConnectWhatsAppShareUrl(m)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-3 py-2 min-h-[42px] rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0]"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          WhatsApp
                        </a>
                        <button
                          type="button"
                          onClick={() => void handleShareNative(m)}
                          className="inline-flex items-center gap-1 px-3 py-2 min-h-[42px] rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-xs font-semibold cursor-pointer"
                        >
                          <Share2 className="w-3.5 h-3.5" />
                          Share
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Recently Completed Meetings */}
          {completedMeetings.length > 0 && (
            <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-display font-bold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                  Recently Completed Meetings
                </h3>
                <button
                  type="button"
                  onClick={() => setSubTab('history')}
                  className="text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:underline cursor-pointer"
                >
                  View Full History →
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {completedMeetings.slice(0, 4).map((m) => {
                  const attCount = attendance.filter((a) => a.meetingId === m.meetingId).length;
                  const recCount = recordings.filter(
                    (r) => r.meetingId === m.meetingId && r.status === 'completed'
                  ).length;
                  return (
                    <div
                      key={m.meetingId}
                      className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-3.5 text-xs space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[#14231B] dark:text-[#EAF2EC] truncate">
                          {m.title}
                        </span>
                        <span className="text-[10px] uppercase font-bold text-[#4B5E52] dark:text-[#9DB0A2]">
                          {m.status}
                        </span>
                      </div>
                      <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                        {m.scheduledDate} · {attCount} attended · {recCount} recording(s)
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 1B. INCOMING AGENDAS BROWSER & SEARCH (2027-01-04 ONWARD + SCHEDULED MEETINGS) */}
      {subTab === 'agendas' && (
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-2xl p-5 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#0E6B38] dark:text-[#6EE7A0]">
                <BookOpen className="w-3.5 h-3.5" />
                Stored Fortnightly Agendas (From 4 Jan 2027 · 33 Sittings Verified)
              </div>
              <h3 className="font-display font-bold text-base text-[#14231B] dark:text-[#EAF2EC]">
                Incoming Meeting Agendas &amp; SAVA Agenda Memory
              </h3>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                All 33 sequenced fortnightly agendas starting <strong>2027-01-04 (SA-2027-01)</strong> are stored on the portal. SAVA automatically loads the matching date&apos;s agenda during live meeting recording.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {(['all', 'scheduled', 'roadmap'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setAgendaSourceFilter(mode)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    agendaSourceFilter === mode
                      ? 'bg-[#0E6B38] text-white'
                      : 'border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-[#4B5E52] dark:text-[#9DB0A2]'
                  }`}
                >
                  {mode === 'all'
                    ? 'All Incoming'
                    : mode === 'scheduled'
                      ? 'Scheduled Rooms'
                      : '2027–2028 Roadmap (33)'}
                </button>
              ))}
            </div>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#4B5E52] dark:text-[#9DB0A2]" />
            <input
              type="search"
              value={agendaSearch}
              onChange={(e) => setAgendaSearch(e.target.value)}
              placeholder="Search agenda by date (e.g. 2027-01-04), topic, meeting number (SA-2027-01), or decision..."
              className="w-full pl-9 pr-3 py-2.5 min-h-[42px] rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-xs text-[#14231B] dark:text-[#EAF2EC]"
            />
          </div>

          {upcomingAgendasList.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#DCE5DC] dark:border-[#2A3D30] p-6 text-center text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
              No incoming agendas match &ldquo;{agendaSearch}&rdquo;. Try clearing your search filter.
            </div>
          ) : (
            <div className="space-y-3">
              {upcomingAgendasList.map((item) => (
                <div
                  key={item.key}
                  className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-4 space-y-2.5 text-xs"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/50 text-[#0E6B38] dark:text-[#6EE7A0] font-bold text-[10px]">
                          {item.meetingNumber}
                        </span>
                        <span className="px-2 py-0.5 rounded border border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2] font-semibold text-[10px]">
                          {item.sourceLabel}
                        </span>
                        {item.date === '2027-01-04' && (
                          <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-[#A56D0A] dark:text-[#FBBF24] font-bold text-[10px]">
                            2027 Kickoff Sitting
                          </span>
                        )}
                        <span className="text-[11px] font-mono-num font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                          {item.date} · {item.startTimeEat}
                        </span>
                      </div>
                      <h4 className="font-display font-bold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                        {item.title}
                      </h4>
                      <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                        {item.phaseLabel}
                      </div>
                    </div>

                    {canCreateMeetings && item.source === 'stored_2027_roadmap' && (
                      <button
                        type="button"
                        onClick={() => {
                          setSchedTitle(item.title);
                          setSchedDate(item.date);
                          setSchedTime('21:10');
                          setSchedAgenda(item.agendaText);
                          setSubTab('schedule');
                          setToast(`Loaded agenda ${item.meetingNumber} (${item.date}) into Schedule Meeting.`);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-[11px] font-semibold shrink-0 cursor-pointer"
                      >
                        <PlusCircle className="w-3.5 h-3.5" />
                        Schedule Room with This Agenda
                      </button>
                    )}
                  </div>

                  {item.agendaPoints.length > 0 ? (
                    <ul className="list-disc pl-5 space-y-1 text-[#14231B] dark:text-[#EAF2EC] leading-relaxed">
                      {item.agendaPoints.map((pt, idx) => (
                        <li key={idx}>{pt}</li>
                      ))}
                    </ul>
                  ) : (
                    <pre className="whitespace-pre-wrap font-sans text-[#14231B] dark:text-[#EAF2EC] leading-relaxed">
                      {item.agendaText}
                    </pre>
                  )}

                  {item.expectedDecisionOutput && (
                    <div className="pt-1.5 border-t border-[#DCE5DC] dark:border-[#2A3D30] text-[11px] text-[#0E6B38] dark:text-[#6EE7A0]">
                      <strong>Expected Decision / Output:</strong> {item.expectedDecisionOutput}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 2. SCHEDULE MEETING */}
      {subTab === 'schedule' && canCreateMeetings && (
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-2xl p-5 sm:p-6 max-w-3xl space-y-5">
          <div>
            <h3 className="font-display font-bold text-base text-[#14231B] dark:text-[#EAF2EC]">
              Schedule a Success Allies Connect Meeting
            </h3>
            <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
              Generates an unpredictable 128-bit meeting ID and secure invitation link limited strictly to active approved members.
            </p>
          </div>

          <form onSubmit={handleCreateMeeting} className="space-y-4 text-xs">
            <div className="space-y-1">
              <label className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                Meeting Title *
              </label>
              <input
                type="text"
                required
                minLength={3}
                maxLength={140}
                value={schedTitle}
                onChange={(e) => setSchedTitle(e.target.value)}
                placeholder="e.g. Monday Weekly Savings & Loan Review"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-[#14231B] dark:text-[#EAF2EC]"
              />
            </div>

            <div className="space-y-1">
              <label className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                Meeting Description
              </label>
              <textarea
                rows={2}
                maxLength={600}
                value={schedDesc}
                onChange={(e) => setSchedDesc(e.target.value)}
                placeholder="Brief purpose of the session..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-[#14231B] dark:text-[#EAF2EC]"
              />
            </div>

            <div className="space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                  Meeting Agenda
                </label>
                {selectedDateRoadmapSlot && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!schedTitle.trim()) setSchedTitle(selectedDateRoadmapSlot.title);
                      setSchedAgenda(selectedDateRoadmapSlot.defaultAgenda);
                      setToast(
                        `Loaded stored ${selectedDateRoadmapSlot.meetingNumber} (${selectedDateRoadmapSlot.date}) agenda.`
                      );
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:underline cursor-pointer"
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    Load Stored Agenda ({selectedDateRoadmapSlot.meetingNumber})
                  </button>
                )}
              </div>
              <textarea
                rows={4}
                maxLength={2000}
                value={schedAgenda}
                onChange={(e) => setSchedAgenda(e.target.value)}
                placeholder="1. Opening Prayer&#10;2. Weekly Contributions Update&#10;3. Loan Applications Review&#10;4. AOB & Closing"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-[#14231B] dark:text-[#EAF2EC]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="space-y-1 block">
                <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">Date *</span>
                <input
                  type="date"
                  required
                  value={schedDate}
                  onChange={(e) => {
                    const nextDate = e.target.value;
                    setSchedDate(nextDate);
                    const match = getApproved2027MeetingByDate(nextDate);
                    if (match && !schedAgenda.trim()) {
                      setSchedAgenda(match.defaultAgenda);
                      if (!schedTitle.trim()) setSchedTitle(match.title);
                    }
                  }}
                  className="w-full px-3 py-2.5 rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-[#14231B] dark:text-[#EAF2EC]"
                />
              </label>

              <label className="space-y-1 block">
                <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                  Start Time (EAT) *
                </span>
                <input
                  type="time"
                  required
                  value={schedTime}
                  onChange={(e) => setSchedTime(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-[#14231B] dark:text-[#EAF2EC]"
                />
              </label>

              <label className="space-y-1 block">
                <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                  Expected Duration (min) *
                </span>
                <input
                  type="number"
                  min={10}
                  max={480}
                  required
                  value={schedDuration}
                  onChange={(e) => setSchedDuration(Number(e.target.value || 60))}
                  className="w-full px-3 py-2.5 rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-[#14231B] dark:text-[#EAF2EC]"
                />
              </label>
            </div>

            <div className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-4 space-y-2.5">
              <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                Security &amp; Leadership Permissions
              </div>
              <label className="block space-y-1">
                <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Room Entry Mode</span>
                <select
                  value={schedAdmissionMode}
                  onChange={(e) =>
                    setSchedAdmissionMode(
                      e.target.value as 'approved_members' | 'chairperson_approval'
                    )
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-[#14231B] dark:text-[#EAF2EC]"
                >
                  <option value="approved_members">
                    Direct Entry for Verified Approved Group Members
                  </option>
                  <option value="chairperson_approval">
                    Chairperson Waiting Room Admission Required
                  </option>
                </select>
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={schedAllowScreenShare}
                  onChange={(e) => setSchedAllowScreenShare(e.target.checked)}
                  className="accent-[#0E6B38]"
                />
                <span>Allow ordinary members to share their screen without waiting for grant</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={schedSecretaryRecord}
                  onChange={(e) => setSchedSecretaryRecord(e.target.checked)}
                  className="accent-[#0E6B38]"
                />
                <span>Authorize Secretary to start/stop cloud recording (with participant consent)</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={schedSaving}
              className="inline-flex items-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-[#0E6B38] hover:bg-[#0B572D] disabled:opacity-50 text-white font-bold cursor-pointer"
            >
              <PlusCircle className="w-4 h-4" />
              {schedSaving ? 'Creating Secure Room...' : 'Create Meeting & Generate Invitation Link'}
            </button>
          </form>

          {lastCreatedMeeting && (
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-4 space-y-2.5 text-xs">
              <div className="font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
                Secure Meeting Ready: {lastCreatedMeeting.title}
              </div>
              <div className="p-2.5 rounded-lg bg-white dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] font-mono text-[11px] break-all">
                {lastCreatedMeeting.joinUrl}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(lastCreatedMeeting.joinUrl);
                    setToast('Invitation link copied.');
                  }}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-[#0E6B38] text-white font-semibold cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" /> Copy Invitation Link
                </button>
                <a
                  href={buildConnectWhatsAppShareUrl(lastCreatedMeeting)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-[#0E6B38] text-[#0E6B38] dark:text-[#6EE7A0] font-semibold"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> Share via WhatsApp
                </a>
                <button
                  type="button"
                  onClick={() => void handleShareNative(lastCreatedMeeting)}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] font-semibold cursor-pointer"
                >
                  <Share2 className="w-3.5 h-3.5" /> Android Share
                </button>
                <button
                  type="button"
                  onClick={() => handleOpenMeetingRoom(lastCreatedMeeting.meetingId)}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-[#14231B] text-white font-semibold cursor-pointer"
                >
                  <Video className="w-3.5 h-3.5" /> Enter Room Now
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3. JOIN MEETING */}
      {subTab === 'join' && (
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-2xl p-5 sm:p-6 max-w-2xl space-y-4">
          <h3 className="font-display font-bold text-base text-[#14231B] dark:text-[#EAF2EC]">
            Join a Success Allies Connect Meeting
          </h3>
          <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
            Paste your full invitation URL (for example{' '}
            <code className="font-mono">https://success-allies-2026-za.web.app/meeting/...</code>) or the unpredictable Meeting ID.
          </p>

          <form onSubmit={handleJoinByInput} className="flex flex-col sm:flex-row gap-2.5 text-xs">
            <input
              type="text"
              value={joinInput}
              onChange={(e) => setJoinInput(e.target.value)}
              placeholder="Paste meeting link or sac_... meeting ID"
              className="flex-1 px-3.5 py-2.5 min-h-[44px] rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-[#14231B] dark:text-[#EAF2EC]"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-xl bg-[#0E6B38] hover:bg-[#0B572D] text-white font-bold cursor-pointer"
            >
              <Video className="w-4 h-4" />
              Verify &amp; Join
            </button>
          </form>

          {joinError && (
            <div className="text-xs text-red-700 dark:text-red-400 font-semibold">{joinError}</div>
          )}
        </div>
      )}

      {/* 4. LIVE MEETING ROOM */}
      {subTab === 'room' &&
        activeMeeting &&
        classifiedByMeetingId.get(activeMeeting.meetingId)?.bucket === 'ended' && (
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-2xl p-6 max-w-xl mx-auto space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-900/40 text-[#A56D0A] dark:text-[#FBBF24] flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="font-display font-bold text-base text-[#14231B] dark:text-[#EAF2EC]">
                  This Meeting Link Has Expired
                </h3>
                <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
                  {classifiedByMeetingId.get(activeMeeting.meetingId)?.joinWindow.message ||
                    `"${activeMeeting.title}" has already ended. Please generate a new meeting link for the next session.`}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2.5">
              {canCreateMeetings && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveMeetingId('');
                    setSubTab('schedule');
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-bold cursor-pointer"
                >
                  <PlusCircle className="w-4 h-4" />
                  Generate New Meeting Link
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setActiveMeetingId('');
                  setSubTab('dashboard');
                }}
                className="px-4 py-2.5 rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold cursor-pointer"
              >
                Back to Connect
              </button>
            </div>
          </div>
        )}

      {subTab === 'room' &&
        activeMeeting &&
        classifiedByMeetingId.get(activeMeeting.meetingId)?.bucket !== 'ended' && (
          <ConnectLiveRoom
            meeting={activeMeeting}
            currentUser={currentUser}
            directory={directory}
            participants={participants}
            consents={consents}
            chatMessages={chatMessages}
            governanceMeetings={governanceMeetings}
            governanceMinutes={governanceMinutes}
            attendanceRecords={attendanceRecords}
            meetingResponses={meetingResponses}
            onLeaveRoom={(opts) => {
              setSubTab('dashboard');
              void runLiveReconciliation();
              if (opts?.expired) {
                setActiveMeetingId('');
                setToast(
                  'You were the last member to leave — this meeting link has expired automatically. Create a new link for the next meeting.'
                );
              }
            }}
            onOpenSavaMinutes={(m, capturedTranscript) => {
              setSavaInitialTranscript(capturedTranscript || '');
              setSavaMeeting(m);
            }}
            onSavaDraftAutoGenerated={(info) => {
              setToast(
                `SAVA auto-generated draft minutes (${info.meetingCode}) for "${info.meeting.title}" and notified the Secretary dashboard & AllyMember app.`
              );
            }}
          />
        )}

      {subTab === 'room' && !activeMeeting && (
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-2xl p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-[#0E6B38] dark:text-[#6EE7A0] flex items-center justify-center shrink-0">
              <Video className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h3 className="font-display font-bold text-base text-[#14231B] dark:text-[#EAF2EC]">
                {activeMeetingId ? 'Looking Up Meeting Room...' : 'No Live Meeting Room Selected Yet'}
              </h3>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                {activeMeetingId
                  ? `Checking active meetings for ID "${activeMeetingId}". If it has ended or does not exist, pick another meeting below.`
                  : 'Create a new meeting or pick an active/scheduled meeting below to enter the video conference room.'}
              </p>
            </div>
          </div>

          {[...liveMeetings, ...upcomingMeetings].length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                Available Meetings
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {[...liveMeetings, ...upcomingMeetings].map((m) => (
                  <button
                    key={m.meetingId}
                    type="button"
                    onClick={() => handleOpenMeetingRoom(m.meetingId)}
                    className="text-left p-3.5 rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] hover:border-[#0E6B38] flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-xs text-[#14231B] dark:text-[#EAF2EC] truncate">
                        {m.title}
                      </div>
                      <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                        {m.scheduledDate} · {m.startTime} EAT
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-lg bg-[#0E6B38] text-white text-[11px] font-bold shrink-0">
                      Enter Room
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-2.5 pt-1">
            {canCreateMeetings && (
              <button
                type="button"
                onClick={() => setSubTab('schedule')}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-bold cursor-pointer"
              >
                <PlusCircle className="w-4 h-4" />
                Create Meeting
              </button>
            )}
            <button
              type="button"
              onClick={() => setSubTab('join')}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold cursor-pointer"
            >
              <Link2 className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
              Join by Link / ID
            </button>
            <button
              type="button"
              onClick={() => setSubTab('dashboard')}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold cursor-pointer"
            >
              Back to Dashboard
            </button>
          </div>
        </div>
      )}

      {/* 5. MEETING HISTORY */}
      {subTab === 'history' && (
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-2xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h3 className="font-display font-bold text-sm text-[#14231B] dark:text-[#EAF2EC]">
              Meeting History ({filteredHistory.length})
            </h3>
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#4B5E52] dark:text-[#9DB0A2]" />
              <input
                type="search"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Search title, date, or host..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-xs"
              />
            </div>
          </div>

          {filteredHistory.length === 0 ? (
            <div className="text-center py-8 text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
              No completed meetings found matching your filter.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredHistory.map((m) => {
                const attCount = attendance.filter((a) => a.meetingId === m.meetingId).length;
                const recCount = recordings.filter(
                  (r) => r.meetingId === m.meetingId && r.status === 'completed'
                ).length;
                return (
                  <div
                    key={m.meetingId}
                    className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="font-bold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                        {m.title}
                      </div>
                      <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                        {m.scheduledDate} · Started {m.startTime} · Host: {m.createdByName} ·{' '}
                        {attCount} attendance logs · {recCount} recording(s)
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {canCreateMeetings && (
                        <button
                          type="button"
                          onClick={() => {
                            setSavaInitialTranscript('');
                            setSavaMeeting(m);
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0E6B38] hover:bg-[#0B572D] text-white font-semibold cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          {m.minutesGenerated ? 'Regenerate SAVA Minutes' : 'Prepare SAVA Minutes'}
                        </button>
                      )}
                      {recCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setSubTab('recordings')}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] font-semibold cursor-pointer"
                        >
                          <Film className="w-3.5 h-3.5" />
                          View Recording
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 6. RECORDING LIBRARY */}
      {subTab === 'recordings' && (
        <div className="space-y-4">
          {readiness?.storage && (
            <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="space-y-1 flex-1">
                <div className="font-bold text-[#14231B] dark:text-[#EAF2EC] flex items-center gap-1.5">
                  <HardDrive className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                  Private Egress Recording Storage Quota
                </div>
                <p className="text-[#4B5E52] dark:text-[#9DB0A2]">
                  Used: <strong>{formatBytesHuman(readiness.storage.usedBytes || 0)}</strong> of{' '}
                  <strong>{formatBytesHuman(readiness.storage.quotaBytes || 0)}</strong> ({readiness.storage.recordingCount || 0} active/stored file(s))
                </p>
                {readiness.storage.warningLevel && readiness.storage.warningLevel !== 'ok' && (
                  <p className="text-amber-700 dark:text-amber-400 font-semibold">
                    Storage notice: Recording bucket usage is approaching configured quota. Chairperson can archive or delete old recordings below.
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => void loadReadiness()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] font-semibold cursor-pointer shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Refresh Usage
              </button>
            </div>
          )}

          {playbackMedia && (
            <div className="bg-black rounded-2xl border border-[#2A3D30] overflow-hidden">
              <div className="px-4 py-2.5 bg-[#15241A] text-white text-xs flex items-center justify-between">
                <span>
                  Playback: <strong>{playbackMedia.title}</strong> (Signed URL expires in{' '}
                  {Math.round(playbackMedia.expiresInSeconds / 60)} min)
                </span>
                <button
                  type="button"
                  onClick={() => setPlaybackMedia(null)}
                  className="underline cursor-pointer"
                >
                  Close Player
                </button>
              </div>
              <video src={playbackMedia.url} controls autoPlay className="w-full max-h-[420px]" />
            </div>
          )}

          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-2xl p-5 space-y-3">
            <h3 className="font-display font-bold text-sm text-[#14231B] dark:text-[#EAF2EC]">
              Consented Cloud Recordings ({recordings.filter((r) => r.status !== 'deleted').length})
            </h3>
            {recordings.filter((r) => r.status !== 'deleted').length === 0 ? (
              <div className="text-center py-8 text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                No recordings saved yet. Recordings are generated strictly by LiveKit Egress after explicit participant consent.
              </div>
            ) : (
              <div className="space-y-3">
                {recordings
                  .filter((r) => r.status !== 'deleted')
                  .map((rec) => (
                    <div
                      key={rec.recordingId}
                      className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs"
                    >
                      <div className="space-y-1">
                        <div className="font-bold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                          {rec.meetingTitle}
                        </div>
                        <div className="text-[#4B5E52] dark:text-[#9DB0A2] flex flex-wrap gap-3">
                          <span>Status: <strong className="uppercase">{rec.status}</strong></span>
                          <span>Started: {formatIsoToEatDateTime(rec.startedAtIso)}</span>
                          <span>Duration: {formatDurationClock(rec.durationSeconds)}</span>
                          <span>Size: {formatBytesHuman(rec.fileSizeBytes)}</span>
                          <span>Consented: {rec.consentedMemberUids.length} member(s)</span>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {canCreateMeetings && rec.status === 'recording' && (
                          <button
                            type="button"
                            onClick={() => void syncConnectRecordingApi(rec.recordingId)}
                            className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] font-semibold cursor-pointer"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            Sync Egress
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={recordingBusyId === rec.recordingId}
                          onClick={() => void handlePlayOrDownloadRecording(rec, false)}
                          className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white font-semibold cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5" />
                          Play
                        </button>
                        <button
                          type="button"
                          disabled={recordingBusyId === rec.recordingId}
                          onClick={() => void handlePlayOrDownloadRecording(rec, true)}
                          className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] font-semibold cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Download
                        </button>
                        {canDeleteRecordings && (
                          <button
                            type="button"
                            disabled={recordingBusyId === rec.recordingId}
                            onClick={() => void handleDeleteRecording(rec)}
                            className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 font-semibold cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Delete
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 7. MEETING ATTENDANCE */}
      {subTab === 'attendance' && (
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-2xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="font-display font-bold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                Online Meeting Attendance Registry
              </h3>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                Tracks verified member join/leave timestamps and total duration without duplicating reconnections.
              </p>
            </div>
            <span className="text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
              {attendance.length} record(s)
            </span>
          </div>

          {attendance.length === 0 ? (
            <div className="text-center py-8 text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
              No online Connect attendance records logged yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2]">
                    <th className="py-2.5 pr-3">Member</th>
                    <th className="py-2.5 pr-3">Meeting</th>
                    <th className="py-2.5 pr-3">Joined / Left</th>
                    <th className="py-2.5 pr-3">Sessions</th>
                    <th className="py-2.5 pr-3">Duration</th>
                    <th className="py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                  {attendance.map((rec) => (
                    <tr key={rec.id || `${rec.meetingId}_${rec.memberUid}`}>
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                          {rec.memberName}
                        </div>
                        <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                          {rec.memberCode} · {rec.memberRole}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                          {rec.meetingTitle}
                        </div>
                        <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                          {rec.meetingDate}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 font-mono-num text-[11px]">
                        <div>In: {formatIsoToEatTime(rec.firstJoinedAtIso, true)}</div>
                        <div>
                          Out:{' '}
                          {rec.lastLeftAtIso
                            ? formatIsoToEatTime(rec.lastLeftAtIso, true)
                            : 'Active'}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 font-mono-num">{rec.sessionCount}</td>
                      <td className="py-2.5 pr-3 font-mono-num font-semibold">
                        {formatDurationClock(rec.totalDurationSeconds)}
                      </td>
                      <td className="py-2.5 capitalize">{rec.status.replace('_', ' ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 8. MEETING SETTINGS & PRE-FLIGHT DIAGNOSTICS */}
      {subTab === 'settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-2xl p-5 space-y-4 text-xs">
            <div className="font-display font-bold text-sm text-[#14231B] dark:text-[#EAF2EC] flex items-center gap-2">
              <Mic className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
              Device Camera, Microphone &amp; Android Chrome Compatibility
            </div>
            <p className="text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
              Verify browser permissions before your meeting starts. If your camera is disabled or blocked, Success Allies Connect automatically lets you participate in Audio-Only mode.
            </p>
            <button
              type="button"
              onClick={() => void handleRunDevicePreflight()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0E6B38] hover:bg-[#0B572D] text-white font-semibold cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              Test Camera &amp; Microphone Access
            </button>

            {preflightStatus.checked && (
              <div className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-3.5 space-y-1.5">
                <div>
                  Microphone:{' '}
                  <strong className={preflightStatus.micOk ? 'text-[#0E6B38] dark:text-[#6EE7A0]' : 'text-red-600'}>
                    {preflightStatus.micOk ? 'Ready' : 'Blocked / Unavailable'}
                  </strong>
                </div>
                <div>
                  Camera:{' '}
                  <strong className={preflightStatus.camOk ? 'text-[#0E6B38] dark:text-[#6EE7A0]' : 'text-amber-600'}>
                    {preflightStatus.camOk ? 'Ready' : 'Unavailable (Audio-Only Available)'}
                  </strong>
                </div>
                <p className="text-[#4B5E52] dark:text-[#9DB0A2]">{preflightStatus.message}</p>
              </div>
            )}

            <div className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-3.5 space-y-1">
              <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                Screen Sharing Support on This Browser
              </div>
              <p className="text-[#4B5E52] dark:text-[#9DB0A2]">{screenSupport.reason}</p>
            </div>
          </div>

          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-2xl p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <div className="font-display font-bold text-sm text-[#14231B] dark:text-[#EAF2EC] flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                Infrastructure Readiness Status
              </div>
              <button
                type="button"
                onClick={() => void loadReadiness()}
                className="text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:underline cursor-pointer"
              >
                Re-check
              </button>
            </div>

            {readiness ? (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30]">
                  <span>LiveKit Real-Time Audio/Video Server</span>
                  <strong className={readiness.livekitConfigured ? 'text-[#0E6B38] dark:text-[#6EE7A0]' : 'text-amber-600'}>
                    {readiness.livekitConfigured ? 'Configured' : 'Needs Backend Env Vars'}
                  </strong>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30]">
                  <span>LiveKit Egress Cloud Recording Storage</span>
                  <strong className={readiness.egressStorageConfigured ? 'text-[#0E6B38] dark:text-[#6EE7A0]' : 'text-amber-600'}>
                    {readiness.egressStorageConfigured ? 'Configured' : 'Needs Bucket & Credentials'}
                  </strong>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30]">
                  <span>SAVA Meeting Minutes Assistant</span>
                  <strong className={readiness.geminiConfigured ? 'text-[#0E6B38] dark:text-[#6EE7A0]' : 'text-amber-600'}>
                    {readiness.geminiConfigured ? 'Configured' : 'Needs Assistant API Key'}
                  </strong>
                </div>

                {Array.isArray(readiness.missingRequirements) &&
                  readiness.missingRequirements.length > 0 && (
                    <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-3 space-y-1">
                      <div className="font-semibold text-[#A56D0A] dark:text-[#FBBF24]">
                        Required Server Environment Variables:
                      </div>
                      <ul className="list-disc pl-4 space-y-0.5 text-[#4B5E52] dark:text-[#9DB0A2] font-mono text-[11px]">
                        {readiness.missingRequirements.map((req) => (
                          <li key={req}>{req}</li>
                        ))}
                      </ul>
                    </div>
                  )}
              </div>
            ) : statusError ? (
              <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3 text-red-700 dark:text-red-300 font-medium">
                {statusError}
              </div>
            ) : (
              <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                Checking backend readiness...
              </div>
            )}
          </div>
        </div>
      )}

      {savaMeeting && (
        <ConnectSavaMinutesModal
          meeting={savaMeeting}
          currentUser={currentUser}
          consents={consents}
          attendance={attendance}
          initialTranscript={savaInitialTranscript}
          directory={directory}
          existingMeetings={governanceMeetings}
          existingMinutes={governanceMinutes}
          attendanceRecords={attendanceRecords}
          meetingResponses={meetingResponses}
          onClose={() => {
            setSavaMeeting(null);
            setSavaInitialTranscript('');
          }}
          onSavedMinutes={(_id, submitted) => {
            setSavaMeeting(null);
            setSavaInitialTranscript('');
            setToast(
              submitted
                ? 'SAVA minutes draft submitted to Chairperson for formal approval (Chairperson alerted in AllyMember & Allies Dispatch).'
                : 'SAVA minutes draft saved to Secretary Desk (Secretary notified).'
            );
          }}
        />
      )}
    </div>
  );
}
