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
import type {
  ConnectConsentDecision,
  ConnectMeetingRecord,
  ConnectReadinessStatus,
  ConnectSavaMinutesDraft,
  UserAccount,
} from '../types/portal';
import {
  computeAttendanceDurationDelta,
  computeUpdatedReconnectAttendance,
} from './connectHelpers';

function getConnectApiUrl(path: string): string {
  const base = (import.meta.env.VITE_CONNECT_API_BASE || '').replace(/\/+$/, '');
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
  options: { method?: 'GET' | 'POST' | 'DELETE'; body?: Record<string, unknown> } = {}
): Promise<T> {
  const idToken = await getBearerToken();
  const resp = await fetch(getConnectApiUrl(path), {
    method: options.method || 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });

  const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  if (!resp.ok) {
    const err = new Error(
      String(data.error || `Request failed (${resp.status})`)
    ) as Error & { status?: number; waitingAdmission?: boolean };
    err.status = resp.status;
    err.waitingAdmission = Boolean(data.waitingAdmission);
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
}): Promise<{ model: string; draft: ConnectSavaMinutesDraft }> {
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
}): Promise<string> {
  const nowIso = new Date().toISOString();
  const meetingCode = `SAC-${params.meeting.scheduledDate.replace(/-/g, '')}`;
  const minuteStatus = params.submitForChairpersonApproval ? 'submitted' : 'draft';

  // 1. Save Secretary-reviewed Minutes Document into existing /minutes workflow (never auto-published)
  const minuteDocRef = await addDoc(collection(db, 'minutes'), {
    meetingNumber: meetingCode,
    title: params.meeting.title,
    date: params.meeting.scheduledDate,
    attendeesCount: params.presentMemberNames.length,
    attendeesList: params.presentMemberNames.join(', ') || params.user.displayName,
    apologiesList: '',
    openingPrayerBy: 'Member in attendance',
    agendaItems: params.meeting.agenda || params.meeting.title,
    discussionNotes: `${params.meetingSummary}\n\n--- SAVA Formatted Minutes ---\n${params.formattedMinutesText}`.slice(
      0,
      3800
    ),
    resolutions: params.confirmedDecisions.slice(0, 1900) || 'Refer to discussion notes.',
    aob: `${params.aobAndClosing}\n\nSuggested Follow-ups (Non-Binding Until Confirmed):\n${params.suggestedActions}`.slice(
      0,
      1900
    ),
    closingPrayerBy: 'Member in attendance',
    presentMemberUids: params.presentMemberUids,
    absentMemberUids: [],
    status: minuteStatus,
    secretaryUid: params.user.uid,
    secretaryName: params.user.displayName,
    chairpersonComment: '',
    approvedByUid: '',
    approvedByName: '',
    approvedAtIso: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // 2. Save Transcript + Linked Minutes ID in connectTranscripts
  const transcriptRef = doc(db, 'connectTranscripts', params.meeting.meetingId);
  const existingTranscript = await getDoc(transcriptRef);
  if (!existingTranscript.exists()) {
    await setDoc(transcriptRef, {
      meetingId: params.meeting.meetingId,
      meetingTitle: params.meeting.title,
      transcriptText: params.transcriptText.slice(0, 30000),
      source: params.source,
      aiConsentVerified: true,
      submittedByUid: params.user.uid,
      submittedByName: params.user.displayName,
      savaModelUsed: params.savaModelUsed,
      generatedMinutesDraft: params.formattedMinutesText.slice(0, 30000),
      linkedMinutesId: minuteDocRef.id,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } else {
    await updateDoc(transcriptRef, {
      transcriptText: params.transcriptText.slice(0, 30000),
      source: params.source,
      aiConsentVerified: true,
      savaModelUsed: params.savaModelUsed,
      generatedMinutesDraft: params.formattedMinutesText.slice(0, 30000),
      linkedMinutesId: minuteDocRef.id,
      updatedAt: serverTimestamp(),
    });
  }

  // 3. Link back to connectMeetings
  await updateDoc(doc(db, 'connectMeetings', params.meeting.meetingId), {
    minutesGenerated: true,
    linkedMinutesId: minuteDocRef.id,
    updatedAt: serverTimestamp(),
  });

  // 4. Write audit log entry
  await addDoc(collection(db, 'auditLogs'), {
    action: params.submitForChairpersonApproval
      ? 'CONNECT_SAVA_MINUTES_SUBMITTED'
      : 'CONNECT_SAVA_MINUTES_DRAFTED',
    targetType: 'minutes',
    targetId: minuteDocRef.id,
    summary: `SAVA Connect minutes (${nowIso.slice(0, 10)}) ${params.submitForChairpersonApproval ? 'submitted to Chairperson' : 'saved as Secretary draft'} for "${params.meeting.title}".`,
    actorUid: params.user.uid,
    actorName: params.user.displayName,
    actorRole: params.user.role,
    createdAt: serverTimestamp(),
  });

  return minuteDocRef.id;
}
