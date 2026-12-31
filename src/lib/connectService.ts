import {
  addDoc,
  collection,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { auth } from './firebaseAuth';
import { db } from './firebase';
import { filterCountedApprovedMembers } from './memberVisibility';
import type {
  AttendanceCheckInRecord,
  ConnectConsentDecision,
  ConnectMeetingRecord,
  ConnectReadinessStatus,
  ConnectSavaMinutesDraft,
  DirectoryMember,
  MeetingRecord,
  MeetingResponseRecord,
  MinutesRecord,
  UserAccount,
} from '../types/portal';
import {
  computeAttendanceDurationDelta,
  computeUpdatedReconnectAttendance,
} from './connectHelpers';
import {
  deriveAttendanceRosterForDate,
  formatFormalMinutes,
  generateNextMeetingCode,
} from './minutesGenerator';
import {
  createInAppNotification,
  queueSmsDispatchLog,
  saveMeeting,
  saveMinutes,
} from './portalService';

const DEFAULT_CONNECT_API_BASE = 'https://success-allies-portal-8.onrender.com';

function getConnectApiUrl(path: string): string {
  const base = (import.meta.env.VITE_CONNECT_API_BASE || DEFAULT_CONNECT_API_BASE).replace(/\/+$/, '');
  return `${base}${path}`;
}

async function getBearerToken(): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('You must be signed in to access Success Allies Connect.');
  }
  return currentUser.getIdToken();
}

async function connectFetch<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'DELETE';
    body?: Record<string, unknown>;
    keepalive?: boolean;
  } = {}
): Promise<T> {
  const idToken = await getBearerToken();
  const resp = await fetch(getConnectApiUrl(path), {
    method: options.method || 'GET',
    keepalive: Boolean(options.keepalive),
    headers: {
      Authorization: `Bearer ${idToken}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });

  const contentType = (resp.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    const base = (import.meta.env.VITE_CONNECT_API_BASE || '').trim();
    throw new Error(
      base
        ? `Live meeting server (${base}) returned an unexpected response (${resp.status}). Confirm Render is Live and allows this domain.`
        : 'Live meeting backend URL (VITE_CONNECT_API_BASE) was not included when building for Firebase Hosting. Rebuild with VITE_CONNECT_API_BASE set to your Render URL.'
    );
  }

  const data = (await resp.json().catch(() => null)) as Record<string, unknown> | null;
  if (!data || typeof data !== 'object') {
    throw new Error(`Invalid response received from live meeting backend (${resp.status}).`);
  }
  if (!resp.ok) {
    const err = new Error(
      String(data.error || `Request failed (${resp.status})`)
    ) as Error & {
      status?: number;
      waitingAdmission?: boolean;
      beforeStart?: boolean;
      expired?: boolean;
    };
    err.status = resp.status;
    err.waitingAdmission = Boolean(data.waitingAdmission);
    err.beforeStart = Boolean(data.beforeStart);
    err.expired = Boolean(data.expired);
    throw err;
  }
  return data as T;
}

export async function fetchConnectStatus(): Promise<ConnectReadinessStatus> {
  return connectFetch<ConnectReadinessStatus>('/api/connect/status', { method: 'GET' });
}

export async function createConnectMeetingApi(params: {
  title: string;
  description: string;
  agenda: string;
  scheduledDate: string;
  startTime: string;
  expectedDurationMinutes: number;
  admissionMode: 'approved_members' | 'chairperson_approval';
  allowMemberScreenShare: boolean;
  secretaryCanRecord: boolean;
}): Promise<{ meeting: ConnectMeetingRecord; joinUrl: string }> {
  return connectFetch<{ meeting: ConnectMeetingRecord; joinUrl: string }>(
    '/api/connect/meetings',
    { method: 'POST', body: params }
  );
}

export async function fetchLiveKitRoomTokenApi(meetingId: string): Promise<{
  token: string;
  wsUrl: string;
  roomName: string;
  permissions: {
    canPublish: boolean;
    canSubscribe: boolean;
    canPublishData: boolean;
    roomAdmin: boolean;
    roomRecord: boolean;
    canScreenShare: boolean;
  };
  meeting: ConnectMeetingRecord;
}> {
  return connectFetch('/api/connect/token', {
    method: 'POST',
    body: { meetingId },
  });
}

export async function executeConnectControlApi(params: {
  meetingId: string;
  action:
    | 'mute_participant'
    | 'remove_participant'
    | 'admit_participant'
    | 'end_meeting'
    | 'toggle_member_screenshare'
    | 'grant_presenter'
    | 'revoke_presenter'
    | 'set_live';
  targetUid?: string;
  trackSid?: string;
  allowMemberScreenShare?: boolean;
}): Promise<Record<string, unknown>> {
  return connectFetch('/api/connect/controls', {
    method: 'POST',
    body: params,
  });
}

export async function leaveConnectMeetingApi(
  meetingId: string,
  keepalive = false,
  passiveDisconnect = false
): Promise<{
  ok: boolean;
  expired: boolean;
  alreadyEnded?: boolean;
  companionStillActive?: boolean;
  remainingParticipants: number;
}> {
  return connectFetch('/api/connect/leave', {
    method: 'POST',
    body: { meetingId, passiveDisconnect },
    keepalive,
  });
}

export async function reconcileConnectLiveMeetingsApi(): Promise<{
  ok: boolean;
  liveCounts: Record<string, number>;
  expiredMeetingIds: string[];
}> {
  return connectFetch('/api/connect/reconcile-live', {
    method: 'POST',
    body: {},
  });
}

export async function startConnectRecordingApi(meetingId: string): Promise<{
  recording: Record<string, unknown>;
  egressId: string;
}> {
  return connectFetch('/api/connect/recording/start', {
    method: 'POST',
    body: { meetingId },
  });
}

export async function stopConnectRecordingApi(
  meetingId: string,
  reason = 'stopped_by_host'
): Promise<Record<string, unknown>> {
  return connectFetch('/api/connect/recording/stop', {
    method: 'POST',
    body: { meetingId, reason },
  });
}

export async function syncConnectRecordingApi(recordingId: string): Promise<{
  ok: boolean;
  status: string;
  fileSizeBytes: number;
  durationSeconds: number;
}> {
  return connectFetch(`/api/connect/recordings/${encodeURIComponent(recordingId)}/sync`, {
    method: 'POST',
  });
}

export async function fetchRecordingPlaybackUrlApi(
  recordingId: string,
  download = false
): Promise<{ url: string; expiresInSeconds: number }> {
  return connectFetch(
    `/api/connect/recordings/${encodeURIComponent(recordingId)}/playback-url`,
    { method: 'POST', body: { download } }
  );
}

export async function deleteConnectRecordingApi(
  recordingId: string,
  reason: string
): Promise<{ ok: boolean; recordingId: string; storageDeleted: boolean }> {
  return connectFetch(`/api/connect/recordings/${encodeURIComponent(recordingId)}`, {
    method: 'DELETE',
    body: { reason },
  });
}

export async function generateConnectSavaMinutesApi(params: {
  meetingId: string;
  transcriptText: string;
  aiConsentConfirmed: boolean;
}): Promise<{
  model: string;
  fallbackUsed?: boolean;
  fallbackReason?: string;
  draft: ConnectSavaMinutesDraft;
}> {
  return connectFetch('/api/connect/sava-minutes', {
    method: 'POST',
    body: params,
  });
}

// ---------------------------------------------------------------------------
// Firestore Client Operations (Protected by Security Rules)
// ---------------------------------------------------------------------------

export async function upsertConnectConsent(params: {
  meetingId: string;
  user: UserAccount;
  recordingConsent: ConnectConsentDecision;
  aiTranscriptionConsent: ConnectConsentDecision;
}): Promise<void> {
  const docId = `${params.meetingId}_${params.user.uid}`;
  const ref = doc(db, 'connectConsents', docId);
  const existing = await getDoc(ref);
  const nowIso = new Date().toISOString();

  if (!existing.exists()) {
    await setDoc(ref, {
      meetingId: params.meetingId,
      memberUid: params.user.uid,
      memberName: params.user.displayName,
      recordingConsent: params.recordingConsent,
      aiTranscriptionConsent: params.aiTranscriptionConsent,
      consentUpdatedAtIso: nowIso,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } else {
    await updateDoc(ref, {
      memberName: params.user.displayName,
      recordingConsent: params.recordingConsent,
      aiTranscriptionConsent: params.aiTranscriptionConsent,
      consentUpdatedAtIso: nowIso,
      updatedAt: serverTimestamp(),
    });
  }
}

export async function upsertConnectParticipantState(params: {
  meetingId: string;
  user: UserAccount;
  isConnected: boolean;
  audioEnabled: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
  waitingAdmission: boolean;
  admitted: boolean;
}): Promise<void> {
  const docId = `${params.meetingId}_${params.user.uid}`;
  const ref = doc(db, 'connectParticipants', docId);
  const snap = await getDoc(ref);
  const nowIso = new Date().toISOString();

  if (!snap.exists()) {
    await setDoc(ref, {
      meetingId: params.meetingId,
      memberUid: params.user.uid,
      memberName: params.user.displayName,
      memberCode: params.user.memberCode || 'SA',
      role: params.user.role,
      isConnected: params.isConnected,
      audioEnabled: params.audioEnabled,
      videoEnabled: params.videoEnabled,
      screenSharing: params.screenSharing,
      waitingAdmission: params.waitingAdmission,
      admitted: params.admitted,
      lastJoinedAtIso: params.isConnected ? nowIso : '',
      lastLeftAtIso: params.isConnected ? '' : nowIso,
      reconnectCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } else {
    const prev = snap.data() as {
      isConnected?: boolean;
      reconnectCount?: number;
      lastJoinedAtIso?: string;
      lastLeftAtIso?: string;
    };
    const isRejoining = !prev.isConnected && params.isConnected;
    await updateDoc(ref, {
      memberName: params.user.displayName,
      memberCode: params.user.memberCode || 'SA',
      isConnected: params.isConnected,
      audioEnabled: params.audioEnabled,
      videoEnabled: params.videoEnabled,
      screenSharing: params.screenSharing,
      waitingAdmission: params.waitingAdmission,
      admitted: params.admitted,
      lastJoinedAtIso: params.isConnected ? nowIso : prev.lastJoinedAtIso || nowIso,
      lastLeftAtIso: params.isConnected ? prev.lastLeftAtIso || '' : nowIso,
      reconnectCount: (prev.reconnectCount || 0) + (isRejoining ? 1 : 0),
      updatedAt: serverTimestamp(),
    });
  }
}

export async function recordConnectAttendanceJoin(params: {
  meeting: ConnectMeetingRecord;
  user: UserAccount;
}): Promise<void> {
  const docId = `${params.meeting.meetingId}_${params.user.uid}`;
  const ref = doc(db, 'connectAttendance', docId);
  const snap = await getDoc(ref);
  const nowIso = new Date().toISOString();

  if (!snap.exists()) {
    await setDoc(ref, {
      meetingId: params.meeting.meetingId,
      meetingTitle: params.meeting.title,
      meetingDate: params.meeting.scheduledDate,
      memberUid: params.user.uid,
      memberName: params.user.displayName,
      memberCode: params.user.memberCode || 'SA',
      memberRole: params.user.role,
      firstJoinedAtIso: nowIso,
      lastJoinedAtIso: nowIso,
      lastLeftAtIso: '',
      totalDurationSeconds: 0,
      sessionCount: 1,
      status: 'in_meeting',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } else {
    const prev = snap.data() as {
      firstJoinedAtIso: string;
      lastJoinedAtIso: string;
      totalDurationSeconds: number;
      sessionCount: number;
      status: 'in_meeting' | 'left' | 'completed';
    };
    const next = computeUpdatedReconnectAttendance({
      existing: prev,
      nowIso,
    });
    await updateDoc(ref, {
      meetingTitle: params.meeting.title,
      meetingDate: params.meeting.scheduledDate,
      memberName: params.user.displayName,
      memberCode: params.user.memberCode || 'SA',
      lastJoinedAtIso: next.lastJoinedAtIso,
      totalDurationSeconds: next.totalDurationSeconds,
      sessionCount: next.sessionCount,
      status: 'in_meeting',
      updatedAt: serverTimestamp(),
    });
  }
}

export async function recordConnectAttendanceLeave(params: {
  meetingId: string;
  user: UserAccount;
  completed?: boolean;
}): Promise<void> {
  const docId = `${params.meetingId}_${params.user.uid}`;
  const ref = doc(db, 'connectAttendance', docId);
  const snap = await getDoc(ref);
  if (!snap.exists()) return;

  const prev = snap.data() as {
    lastJoinedAtIso: string;
    totalDurationSeconds: number;
    sessionCount: number;
    status: 'in_meeting' | 'left' | 'completed';
  };
  const nowIso = new Date().toISOString();
  const delta =
    prev.status === 'in_meeting'
      ? computeAttendanceDurationDelta(prev.lastJoinedAtIso, nowIso)
      : 0;

  await updateDoc(ref, {
    lastLeftAtIso: nowIso,
    totalDurationSeconds: Math.max(prev.totalDurationSeconds, prev.totalDurationSeconds + delta),
    status: params.completed ? 'completed' : 'left',
    updatedAt: serverTimestamp(),
  });
}

export async function sendConnectChatMessage(params: {
  meetingId: string;
  user: UserAccount;
  message: string;
  messageType?: 'text' | 'system' | 'agenda_note';
}): Promise<void> {
  const trimmed = params.message.trim().slice(0, 1000);
  if (!trimmed) return;
  await addDoc(collection(db, 'connectChat'), {
    meetingId: params.meetingId,
    senderUid: params.user.uid,
    senderName: params.user.displayName,
    senderRole: params.user.role,
    message: trimmed,
    messageType: params.messageType || 'text',
    sentAtIso: new Date().toISOString(),
    createdAt: serverTimestamp(),
  });
}

export async function notifySecretaryConnectMinutesReady(params: {
  meeting: ConnectMeetingRecord;
  actor: UserAccount;
  directory?: DirectoryMember[];
  meetingCode: string;
}): Promise<void> {
  const secTargets = (params.directory || []).filter(
    (d) => d.status === 'approved' && (d.role === 'secretary' || d.role === 'admin')
  );
  const recipients =
    secTargets.length > 0
      ? secTargets.map((s) => ({
          uid: s.uid,
          role: s.role,
          name: s.displayName,
          code: s.memberCode || 'SEC',
        }))
      : [
          {
            uid: params.actor.uid,
            role: params.actor.role,
            name: params.actor.displayName,
            code: params.actor.memberCode || 'SEC',
          },
        ];

  for (const target of recipients) {
    try {
      await createInAppNotification({
        targetUid: target.uid,
        targetRole: target.role,
        senderUid: params.actor.uid,
        senderName: params.actor.displayName,
        category: 'system',
        title: `SAVA Minutes Ready for Review (${params.meetingCode})`,
        message: `SAVA prepared draft minutes ${params.meetingCode} for Connect meeting "${params.meeting.title}" (${params.meeting.scheduledDate}). Open Connect or Secretary Studio to verify and submit to Chairperson. [ALLYMEMBER_MINUTES_READY | CODE=${params.meetingCode}]`,
        relatedEntityType: 'minutes',
        relatedEntityId: params.meeting.meetingId,
      });
    } catch {
      // Non-fatal
    }

    try {
      await queueSmsDispatchLog({
        eventKey: `sava_draft_${params.meeting.meetingId}_${target.uid.slice(0, 12)}`.slice(0, 120),
        memberUid: target.uid,
        memberName: target.name,
        memberCode: target.code,
        category: 'manual_broadcast',
        message: `Success Allies SAVA: Draft minutes ${params.meetingCode} for "${params.meeting.title}" (${params.meeting.scheduledDate}) are ready for Secretary review & submission to Chairperson.`,
        source: 'sava_web',
        scheduledForIso: params.meeting.scheduledDate || new Date().toISOString().slice(0, 10),
        relatedEntityType: 'minutes',
        relatedEntityId: params.meeting.meetingId,
        actor: params.actor,
      });
    } catch {
      // Non-fatal
    }
  }
}

export async function saveConnectTranscriptAndMinutesDraft(params: {
  meeting: ConnectMeetingRecord;
  user: UserAccount;
  transcriptText: string;
  source: 'secretary_upload' | 'browser_captions' | 'post_meeting_notes';
  savaModelUsed: string;
  formattedMinutesText: string;
  meetingSummary: string;
  confirmedDecisions: string;
  suggestedActions: string;
  aobAndClosing: string;
  presentMemberNames: string[];
  presentMemberUids: string[];
  submitForChairpersonApproval: boolean;
  directory?: DirectoryMember[];
  existingMeetings?: MeetingRecord[];
  existingMinutes?: MinutesRecord[];
  attendanceRecords?: AttendanceCheckInRecord[];
  meetingResponses?: MeetingResponseRecord[];
  apologiesOverrideText?: string;
  openingPrayerBy?: string;
  closingPrayerBy?: string;
  memberActivities?: string[];
}): Promise<string> {
  const directory = params.directory || [];
  const existingMeetings = params.existingMeetings || [];
  const existingMinutes = params.existingMinutes || [];
  const attendanceRecords = params.attendanceRecords || [];
  const meetingResponses = params.meetingResponses || [];

  const meetingCode = generateNextMeetingCode(existingMeetings, existingMinutes);
  const minuteStatus = params.submitForChairpersonApproval ? 'submitted' : 'draft';
  const resolvedOpeningPrayer = (params.openingPrayerBy || '').trim().slice(0, 80);
  const resolvedClosingPrayer = (params.closingPrayerBy || '').trim().slice(0, 80);
  const activityNotes =
    Array.isArray(params.memberActivities) && params.memberActivities.length > 0
      ? `\n\nMember Activities:\n${params.memberActivities.map((a) => `- ${a}`).join('\n')}`
      : '';

  // Merge Chairperson attendance check-ins + RSVPs/Apologies + Online Connect attendance
  const approvedMembers = filterCountedApprovedMembers(directory);
  const roster = deriveAttendanceRosterForDate(
    params.meeting.scheduledDate,
    approvedMembers,
    attendanceRecords,
    meetingResponses
  );
  const combinedPresentNames = Array.from(
    new Set([
      ...roster.presentNames,
      ...params.presentMemberNames.map((n) => n.trim()).filter(Boolean),
    ])
  );
  const attendeesList =
    combinedPresentNames.length > 0
      ? combinedPresentNames.join(', ')
      : params.user.displayName;
  const apologiesList =
    (params.apologiesOverrideText || roster.absentApologiesText || 'None recorded').trim();

  // Ensure a matching canonical /meetings/ document exists (required by firestore.rules for /minutes/)
  let linkedGovernanceMeetingId =
    existingMeetings.find((m) => m.date === params.meeting.scheduledDate)?.id || '';

  const chairName =
    approvedMembers.find((d) => d.role === 'chairperson')?.displayName ||
    params.meeting.createdByName ||
    'Chairperson';
  const secName =
    approvedMembers.find((d) => d.role === 'secretary')?.displayName ||
    params.user.displayName ||
    'Secretary';

  if (!linkedGovernanceMeetingId) {
    linkedGovernanceMeetingId = await saveMeeting(
      {
        meetingNumber: meetingCode,
        title: params.meeting.title,
        date: params.meeting.scheduledDate,
        time: `${params.meeting.startTime} EAT`,
        venue: 'Success Allies Connect (Live Video)',
        status: params.meeting.status === 'ended' ? 'completed' : 'scheduled',
        chairpersonName: chairName,
        secretaryName: secName,
        openingPrayerBy: resolvedOpeningPrayer || 'Not recorded',
        closingPrayerBy: resolvedClosingPrayer || 'Not recorded',
        agenda: params.meeting.agenda || params.meeting.title,
        attendeesCount: Math.min(100, combinedPresentNames.length),
        apologiesNote: apologiesList.slice(0, 500),
        meetLink: params.meeting.joinUrl,
      },
      params.user
    );
  }

  const canonicalFormattedDoc = formatFormalMinutes({
    meetingNumber: meetingCode,
    meetingTitle: params.meeting.title,
    meetingDate: params.meeting.scheduledDate,
    meetingTime: `${params.meeting.startTime} EAT`,
    venue: 'Success Allies Connect (Live Video)',
    attendeesList,
    apologiesList,
    openingPrayerBy: resolvedOpeningPrayer,
    agendaItems: params.meeting.agenda || params.meeting.title,
    discussionNotes: `${params.meetingSummary || params.formattedMinutesText}${activityNotes}`,
    resolutions: params.confirmedDecisions || 'Refer to approved discussion notes.',
    aob: `${params.aobAndClosing || 'None'}\n\nAction Items:\n${params.suggestedActions || 'None'}`.trim(),
    closingNote: `Online Connect session adjourned (${params.meeting.scheduledDate}).`,
    closingPrayerBy: resolvedClosingPrayer,
    authoredByName: params.user.displayName,
  });

  // 1. Save Secretary-reviewed Minutes Document via canonical portalService.saveMinutes
  const minuteDocId = await saveMinutes(
    {
      meetingId: linkedGovernanceMeetingId,
      meetingNumber: meetingCode,
      meetingTitle: params.meeting.title,
      meetingDate: params.meeting.scheduledDate,
      meetingTime: `${params.meeting.startTime} EAT`,
      venue: 'Success Allies Connect (Live Video)',
      attendeesList,
      apologiesList,
      openingPrayerBy: resolvedOpeningPrayer || 'Not recorded',
      agendaItems: params.meeting.agenda || params.meeting.title,
      discussionNotes: `${params.meetingSummary}${activityNotes}\n\n--- Secretary / SAVA Draft Notes ---\n${params.formattedMinutesText}`.slice(
        0,
        3950
      ),
      resolutions: (params.confirmedDecisions || 'Refer to discussion notes.').slice(0, 1950),
      aob: `${params.aobAndClosing}\n\nSuggested Follow-ups (Non-Binding Until Confirmed):\n${params.suggestedActions}`.slice(
        0,
        1450
      ),
      closingNote: `Online Connect session adjourned (${params.meeting.scheduledDate}).`,
      closingPrayerBy: resolvedClosingPrayer || 'Not recorded',
      formattedDocument: (params.formattedMinutesText.trim() || canonicalFormattedDoc).slice(0, 7900),
      status: minuteStatus,
      rejectionReason: '',
    },
    params.user,
    params.meeting.linkedMinutesId || undefined,
    directory
  );

  // 2. Save Transcript + Linked Minutes ID in connectTranscripts
  const transcriptRef = doc(db, 'connectTranscripts', params.meeting.meetingId);
  const existingTranscript = await getDoc(transcriptRef);
  if (!existingTranscript.exists()) {
    await setDoc(transcriptRef, {
      meetingId: params.meeting.meetingId,
      meetingTitle: params.meeting.title,
      transcriptText: (params.transcriptText || params.formattedMinutesText).slice(0, 30000),
      source: params.source,
      aiConsentVerified: true,
      submittedByUid: params.user.uid,
      submittedByName: params.user.displayName,
      savaModelUsed: params.savaModelUsed,
      generatedMinutesDraft: params.formattedMinutesText.slice(0, 30000),
      linkedMinutesId: minuteDocId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } else {
    await updateDoc(transcriptRef, {
      transcriptText: (params.transcriptText || params.formattedMinutesText).slice(0, 30000),
      source: params.source,
      aiConsentVerified: true,
      savaModelUsed: params.savaModelUsed,
      generatedMinutesDraft: params.formattedMinutesText.slice(0, 30000),
      linkedMinutesId: minuteDocId,
      updatedAt: serverTimestamp(),
    });
  }

  // 3. Link back to connectMeetings
  await updateDoc(doc(db, 'connectMeetings', params.meeting.meetingId), {
    minutesGenerated: true,
    linkedMinutesId: minuteDocId,
    updatedAt: serverTimestamp(),
  });

  // 4. Notify Secretary / queue offline SMS notice when draft saved (or Chairperson notice via saveMinutes when submitted)
  if (!params.submitForChairpersonApproval) {
    await notifySecretaryConnectMinutesReady({
      meeting: params.meeting,
      actor: params.user,
      directory,
      meetingCode,
    });
  } else {
    // Also queue SMS alert to Chairperson via Allies Dispatch in case Chairperson is offline
    const chairTargets = approvedMembers.filter(
      (d) => (d.role === 'chairperson' || d.role === 'admin') && d.uid !== params.user.uid
    );
    for (const chair of chairTargets) {
      try {
        await queueSmsDispatchLog({
          eventKey: `min_sub_${minuteDocId}_${chair.uid.slice(0, 12)}`.slice(0, 120),
          memberUid: chair.uid,
          memberName: chair.displayName,
          memberCode: chair.memberCode || 'CHAIR',
          category: 'manual_broadcast',
          message: `Success Allies: Secretary ${params.user.displayName} submitted minutes ${meetingCode} (${params.meeting.title}) for your Chairperson approval in the portal.`,
          source: 'secretary_web',
          scheduledForIso: params.meeting.scheduledDate || new Date().toISOString().slice(0, 10),
          relatedEntityType: 'minutes',
          relatedEntityId: minuteDocId,
          actor: params.user,
        });
      } catch {
        // Non-fatal
      }
    }
  }

  return minuteDocId;
}
