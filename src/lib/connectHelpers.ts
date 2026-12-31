import type {
  ConnectAttendanceRecord,
  ConnectConsentRecord,
  ConnectMeetingRecord,
  ConnectParticipantRecord,
} from '../types/portal';

export const CONNECT_BRAND_TITLE = 'SUCCESS ALLIES CONNECT';
export const CONNECT_BRAND_TAGLINE = 'Together we meet, together we communicate, together we grow.';
export const CONNECT_JOIN_BASE_URL = 'https://success-allies-2026-za.web.app/meeting/';

export function extractMeetingIdFromPathname(pathname: string): string | null {
  const match = String(pathname || '')
    .trim()
    .match(/^\/meeting\/([a-zA-Z0-9_-]{8,128})\/?$/);
  return match ? match[1] : null;
}

export function parseMeetingIdFromInput(input: string): string {
  const raw = String(input || '').trim();
  if (!raw) return '';

  // Try parsing as a full URL first
  if (/^https?:\/\//i.test(raw)) {
    try {
      const parsed = new URL(raw);
      const fromPath = extractMeetingIdFromPathname(parsed.pathname);
      if (fromPath) return fromPath;
      const paramId = parsed.searchParams.get('meetingId');
      if (paramId && /^[a-zA-Z0-9_-]{8,128}$/.test(paramId.trim())) {
        return paramId.trim();
      }
    } catch {
      // Fallback to pattern extraction
    }
  }

  const relativeMatch = raw.match(/\/meeting\/([a-zA-Z0-9_-]{8,128})/);
  if (relativeMatch) return relativeMatch[1];

  const clean = raw.replace(/[^a-zA-Z0-9_-]/g, '');
  return /^[a-zA-Z0-9_-]{8,128}$/.test(clean) ? clean : '';
}

export function extractConnectMeetingIdFromText(text?: string | null): string | null {
  const raw = String(text || '').trim();
  if (!raw) return null;

  const pathMatch = raw.match(/\/meeting\/([a-zA-Z0-9_-]{8,128})/);
  if (pathMatch) return pathMatch[1];

  const queryMatch = raw.match(/[?&](?:connect|meetingId)=([a-zA-Z0-9_-]{8,128})/i);
  if (queryMatch) return queryMatch[1];

  return null;
}

export function extractConnectMeetingIdFromSearch(search?: string | null): string | null {
  const raw = String(search || '').trim();
  if (!raw) return null;
  try {
    const params = new URLSearchParams(raw.startsWith('?') ? raw : `?${raw}`);
    const candidate = (params.get('connect') || params.get('meetingId') || '').trim();
    if (/^[a-zA-Z0-9_-]{8,128}$/.test(candidate)) {
      return candidate;
    }
  } catch {
    // ignore malformed query string
  }
  return null;
}

export function formatDurationClock(totalSeconds: number): string {
  const secs = Math.max(0, Math.round(Number(totalSeconds) || 0));
  if (secs < 60) return `${secs}s`;
  const hours = Math.floor(secs / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  const remSecs = secs % 60;
  if (hours > 0) {
    return `${hours}h ${String(mins).padStart(2, '0')}m`;
  }
  return `${mins}m ${String(remSecs).padStart(2, '0')}s`;
}

export function formatBytesHuman(bytes: number): string {
  const safe = Math.max(0, Number(bytes) || 0);
  if (safe < 1024) return `${safe} B`;
  if (safe < 1024 * 1024) return `${(safe / 1024).toFixed(1)} KB`;
  if (safe < 1024 * 1024 * 1024) return `${(safe / (1024 * 1024)).toFixed(1)} MB`;
  return `${(safe / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function evaluateRecordingConsentGate(
  participants: ConnectParticipantRecord[],
  consents: ConnectConsentRecord[]
): {
  allowed: boolean;
  missingConsentNames: string[];
  declinedNames: string[];
  consentedUids: string[];
} {
  const active = participants.filter((p) => p.isConnected && p.admitted);
  const consentByUid = new Map<string, ConnectConsentRecord>();
  for (const c of consents) {
    consentByUid.set(c.memberUid, c);
  }

  const missingConsentNames: string[] = [];
  const declinedNames: string[] = [];
  const consentedUids: string[] = [];

  for (const p of active) {
    const rec = consentByUid.get(p.memberUid);
    if (!rec || rec.recordingConsent === 'pending') {
      missingConsentNames.push(p.memberName);
    } else if (rec.recordingConsent === 'declined' || rec.recordingConsent === 'withdrawn') {
      declinedNames.push(p.memberName);
    } else if (rec.recordingConsent === 'granted') {
      consentedUids.push(p.memberUid);
    }
  }

  return {
    allowed: missingConsentNames.length === 0 && declinedNames.length === 0,
    missingConsentNames,
    declinedNames,
    consentedUids,
  };
}

export function computeAttendanceDurationDelta(
  lastJoinedAtIso: string,
  nowIso: string
): number {
  const startMs = Date.parse(lastJoinedAtIso);
  const endMs = Date.parse(nowIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return 0;
  }
  const diffSecs = Math.round((endMs - startMs) / 1000);
  // Clamp single interval to 12 hours max to prevent runaway stale clocks
  return Math.min(43200, Math.max(0, diffSecs));
}

export function computeUpdatedReconnectAttendance(params: {
  existing: Pick<
    ConnectAttendanceRecord,
    'firstJoinedAtIso' | 'lastJoinedAtIso' | 'totalDurationSeconds' | 'sessionCount' | 'status'
  > | null;
  nowIso: string;
}): {
  firstJoinedAtIso: string;
  lastJoinedAtIso: string;
  totalDurationSeconds: number;
  sessionCount: number;
  status: 'in_meeting';
} {
  const { existing, nowIso } = params;
  if (!existing) {
    return {
      firstJoinedAtIso: nowIso,
      lastJoinedAtIso: nowIso,
      totalDurationSeconds: 0,
      sessionCount: 1,
      status: 'in_meeting',
    };
  }
  const addedIfAlreadyInMeeting =
    existing.status === 'in_meeting'
      ? computeAttendanceDurationDelta(existing.lastJoinedAtIso, nowIso)
      : 0;
  return {
    firstJoinedAtIso: existing.firstJoinedAtIso || nowIso,
    lastJoinedAtIso: nowIso,
    totalDurationSeconds: Math.max(0, existing.totalDurationSeconds + addedIfAlreadyInMeeting),
    sessionCount: existing.sessionCount + 1,
    status: 'in_meeting',
  };
}

export function detectBrowserScreenShareSupport(): {
  supported: boolean;
  isAndroid: boolean;
  reason: string;
} {
  if (typeof navigator === 'undefined') {
    return {
      supported: false,
      isAndroid: false,
      reason: 'Screen sharing is only available inside an active browser session.',
    };
  }
  const ua = navigator.userAgent || '';
  const isAndroid = /Android/i.test(ua);
  const hasDisplayMedia = Boolean(
    navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function'
  );

  if (!hasDisplayMedia) {
    return {
      supported: false,
      isAndroid,
      reason: isAndroid
        ? 'Your current Android browser or WebView does not allow screen sharing. Use the latest Chrome on Android or switch to Video Presentation to share a video clip instead.'
        : 'Screen sharing (getDisplayMedia) is not supported by this browser. Try desktop Chrome, Edge, or Firefox.',
    };
  }

  return {
    supported: true,
    isAndroid,
    reason: isAndroid
      ? 'Android Chrome supports sharing your current screen or tab, though some Android manufacturers restrict system audio.'
      : 'Full screen, window, and browser tab sharing are supported.',
  };
}

export function buildConnectWhatsAppShareUrl(meeting: Pick<ConnectMeetingRecord, 'title' | 'scheduledDate' | 'startTime' | 'joinUrl' | 'agenda'>): string {
  const agendaLine = meeting.agenda
    ? `\nAgenda: ${meeting.agenda.split('\n')[0].slice(0, 120)}`
    : '';
  const text =
    `SUCCESS ALLIES CONNECT — Group Online Meeting\n` +
    `Meeting: ${meeting.title}\n` +
    `Date & Time: ${meeting.scheduledDate} at ${meeting.startTime} (EAT)` +
    agendaLine +
    `\n\nJoin directly (Success Allies registered members only):\n${meeting.joinUrl}`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

// -----------------------------------------------------------------------------
// Active Meeting Keepalive Guard (prevents accidental auto-lock on screen off)
// -----------------------------------------------------------------------------
let connectMeetingKeepAlive = false;

export function setConnectMeetingKeepAlive(active: boolean): void {
  connectMeetingKeepAlive = active;
}

export function isConnectMeetingKeepAliveActive(): boolean {
  return connectMeetingKeepAlive;
}

// -----------------------------------------------------------------------------
// Live Room Reactions, Hold State, Raised Hand & Captions Protocol
// -----------------------------------------------------------------------------
export const CONNECT_QUICK_REACTIONS = ['👍', '👎', '👏', '❤️', '😂', '🎉'] as const;

export interface ConnectFloatingReaction {
  id: string;
  senderUid: string;
  senderName: string;
  emoji: string;
  sentAtMs: number;
}

export interface ConnectTranscriptSegment {
  id: string;
  speakerUid: string;
  speakerCode?: string;
  speakerName: string;
  text: string;
  timestampEat: string;
  createdAtMs: number;
}

// -----------------------------------------------------------------------------
// EAT (Africa/Nairobi, UTC+3) Time Helpers & Scheduled Window Guards
// -----------------------------------------------------------------------------
const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;

export function parseEatScheduledStartMs(scheduledDate: string, startTime: string): number | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec((scheduledDate || '').trim());
  if (!dateMatch) return null;

  const rawTime = (startTime || '').trim();
  const timeMatch24 = /^(\d{1,2}):(\d{2})(?::\d{2})?(?:\s*EAT)?$/i.exec(rawTime);
  const timeMatch12 = /^(\d{1,2}):(\d{2})\s*(AM|PM)(?:\s*EAT)?$/i.exec(rawTime);

  let hour = 0;
  let minute = 0;
  if (timeMatch12) {
    hour = Number(timeMatch12[1]);
    minute = Number(timeMatch12[2]);
    const meridiem = timeMatch12[3].toUpperCase();
    if (meridiem === 'PM' && hour < 12) hour += 12;
    if (meridiem === 'AM' && hour === 12) hour = 0;
  } else if (timeMatch24) {
    hour = Number(timeMatch24[1]);
    minute = Number(timeMatch24[2]);
  } else {
    return null;
  }

  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  // Africa/Nairobi is fixed at UTC+3 year-round (no DST)
  return Date.UTC(year, month - 1, day, hour - 3, minute, 0, 0);
}

export function formatIsoToEatTime(iso: string | undefined | null, includeSeconds = false): string {
  const ms = Date.parse(String(iso || '').trim());
  if (!Number.isFinite(ms)) return includeSeconds ? '--:--:-- EAT' : '--:-- EAT';
  const eatIso = new Date(ms + EAT_OFFSET_MS).toISOString();
  return `${eatIso.slice(11, includeSeconds ? 19 : 16)} EAT`;
}

export function formatIsoToEatDateTime(iso: string | undefined | null): string {
  const ms = Date.parse(String(iso || '').trim());
  if (!Number.isFinite(ms)) return '--:-- EAT';
  const eatIso = new Date(ms + EAT_OFFSET_MS).toISOString();
  return `${eatIso.slice(0, 10)} ${eatIso.slice(11, 16)} EAT`;
}

export function formatNowEatClock(nowMs = Date.now()): string {
  const eatIso = new Date(nowMs + EAT_OFFSET_MS).toISOString();
  return `${eatIso.slice(11, 16)} EAT`;
}

function resolveParticipantHeartbeatMs(p: {
  updatedAt?: unknown;
  lastJoinedAtIso?: string;
}): number {
  const upd = p.updatedAt as
    | { toMillis?: () => number; seconds?: number; _seconds?: number }
    | string
    | number
    | undefined;
  if (upd && typeof upd === 'object') {
    if (typeof upd.toMillis === 'function') {
      const m = upd.toMillis();
      if (Number.isFinite(m)) return m;
    }
    const secs = typeof upd.seconds === 'number' ? upd.seconds : upd._seconds;
    if (typeof secs === 'number' && Number.isFinite(secs)) {
      return secs * 1000;
    }
  } else if (typeof upd === 'string') {
    const m = Date.parse(upd);
    if (Number.isFinite(m)) return m;
  } else if (typeof upd === 'number' && Number.isFinite(upd)) {
    return upd;
  }

  const joined = Date.parse(String(p.lastJoinedAtIso || ''));
  return Number.isFinite(joined) ? joined : 0;
}

export function isConnectParticipantFresh(
  participant: {
    isConnected: boolean;
    lastJoinedAtIso?: string;
    updatedAt?: unknown;
  },
  nowMs = Date.now(),
  maxStaleMs = 150_000
): boolean {
  if (participant.isConnected !== true) return false;
  const heartbeatMs = resolveParticipantHeartbeatMs(participant);
  if (!heartbeatMs) return false;
  return nowMs - heartbeatMs <= maxStaleMs;
}

export interface ConnectJoinWindowEvaluation {
  allowed: boolean;
  reason: 'open' | 'before_start' | 'expired';
  startMs: number | null;
  opensInSeconds: number;
  message: string;
}

export function evaluateConnectMeetingJoinWindow(params: {
  title?: string;
  description?: string;
  status: string;
  scheduledDate: string;
  startTime: string;
  endedByName?: string;
  nowMs?: number;
}): ConnectJoinWindowEvaluation {
  const nowMs = params.nowMs ?? Date.now();
  const status = String(params.status || 'scheduled');
  const titleLabel = params.title ? `"${params.title}"` : 'This meeting';

  if (status === 'ended' || status === 'cancelled') {
    return {
      allowed: false,
      reason: 'expired',
      startMs: parseEatScheduledStartMs(params.scheduledDate, params.startTime),
      opensInSeconds: 0,
      message: params.endedByName?.includes('Auto-expired')
        ? `${titleLabel} has expired because everyone left the meeting room. Schedule a new meeting to meet again.`
        : `${titleLabel} has already ${status} and its link has expired. Schedule a new meeting to meet again.`,
    };
  }

  // Enforce strict 9:00 PM EAT (21:00 EAT) activation gate on auto-scheduled and 9:00/9:10 PM links
  if (
    isAutoScheduledMondayConnectMeeting({
      description: params.description,
      scheduledDate: params.scheduledDate,
      startTime: params.startTime,
      status,
    })
  ) {
    const activationGate = evaluateConnectMeetingActivationGate(
      {
        description: params.description,
        scheduledDate: params.scheduledDate,
        startTime: params.startTime,
        status,
      },
      nowMs
    );
    const gateStartMs = activationGate.opensAtIso
      ? Date.parse(activationGate.opensAtIso)
      : parseEatScheduledStartMs(params.scheduledDate, params.startTime);
    if (!activationGate.isOpen) {
      return {
        allowed: false,
        reason: 'before_start',
        startMs: Number.isFinite(gateStartMs) ? gateStartMs : null,
        opensInSeconds: activationGate.secondsUntilOpen,
        message: activationGate.reason,
      };
    }
    return {
      allowed: true,
      reason: 'open',
      startMs: Number.isFinite(gateStartMs) ? gateStartMs : null,
      opensInSeconds: 0,
      message: '',
    };
  }

  // Manual instant ad-hoc meetings (non-9PM startTime, no auto marker) remain immediately open until ended/expired
  const startMs = parseEatScheduledStartMs(params.scheduledDate, params.startTime);
  return {
    allowed: true,
    reason: 'open',
    startMs,
    opensInSeconds: 0,
    message: '',
  };
}

export type ConnectDashboardBucket = 'live' | 'scheduled' | 'ended';

export function classifyConnectMeetingForDashboard(params: {
  meeting: Pick<
    ConnectMeetingRecord,
    'meetingId' | 'title' | 'status' | 'scheduledDate' | 'startTime' | 'startedAtIso' | 'endedByName'
  > & { description?: string };
  participants: Array<{
    meetingId: string;
    memberUid: string;
    isConnected: boolean;
    lastJoinedAtIso?: string;
    updatedAt?: unknown;
  }>;
  nowMs?: number;
  serverLiveCount?: number;
}): {
  bucket: ConnectDashboardBucket;
  liveCount: number;
  isStaleGhostLive: boolean;
  joinWindow: ConnectJoinWindowEvaluation;
} {
  const nowMs = params.nowMs ?? Date.now();
  const { meeting, participants, serverLiveCount } = params;

  const activeMemberUids = new Set<string>();
  for (const p of participants) {
    if (p.meetingId !== meeting.meetingId) continue;
    if (isConnectParticipantFresh(p, nowMs)) {
      const normalizedUid = String(p.memberUid || '').replace(/__allymember$/, '');
      if (normalizedUid) activeMemberUids.add(normalizedUid);
    }
  }

  const freshCount = activeMemberUids.size;
  const effectiveLiveCount =
    typeof serverLiveCount === 'number' && Number.isFinite(serverLiveCount)
      ? Math.max(0, serverLiveCount)
      : freshCount;

  if (meeting.status === 'ended' || meeting.status === 'cancelled') {
    return {
      bucket: 'ended',
      liveCount: 0,
      isStaleGhostLive: false,
      joinWindow: evaluateConnectMeetingJoinWindow({
        title: meeting.title,
        description: meeting.description,
        status: meeting.status,
        scheduledDate: meeting.scheduledDate,
        startTime: meeting.startTime,
        endedByName: meeting.endedByName,
        nowMs,
      }),
    };
  }

  if (meeting.status === 'live') {
    if (effectiveLiveCount > 0) {
      return {
        bucket: 'live',
        liveCount: effectiveLiveCount,
        isStaleGhostLive: false,
        joinWindow: evaluateConnectMeetingJoinWindow({
          title: meeting.title,
          description: meeting.description,
          status: 'live',
          scheduledDate: meeting.scheduledDate,
          startTime: meeting.startTime,
          nowMs,
        }),
      };
    }

    // Empty room marked "live": never display an empty room as LIVE NOW; treat as ended/expired
    return {
      bucket: 'ended',
      liveCount: 0,
      isStaleGhostLive: true,
      joinWindow: evaluateConnectMeetingJoinWindow({
        title: meeting.title,
        description: meeting.description,
        status: 'ended',
        scheduledDate: meeting.scheduledDate,
        startTime: meeting.startTime,
        endedByName: 'Auto-expired (Empty room)',
        nowMs,
      }),
    };
  }

  return {
    bucket: 'scheduled',
    liveCount: 0,
    isStaleGhostLive: false,
    joinWindow: evaluateConnectMeetingJoinWindow({
      title: meeting.title,
      description: meeting.description,
      status: 'scheduled',
      scheduledDate: meeting.scheduledDate,
      startTime: meeting.startTime,
      nowMs,
    }),
  };
}

// -----------------------------------------------------------------------------
// 1-Hour Meeting Countdown Timer
// Blinking red warning appears ONLY from 50:00 to 59:59 after meeting start,
// then disappears automatically after that 10-minute wind-up window (>= 60:00).
// -----------------------------------------------------------------------------
export interface ConnectMeetingCountdownState {
  status: 'before_start' | 'active' | 'warning_10min' | 'overtime';
  remainingSeconds: number;
  elapsedSeconds: number;
  totalDurationSeconds: number;
  formattedRemaining: string;
  scheduledRangeLabel: string;
  isFinalTenMinutesWarning: boolean;
}

function formatMmSs(totalSecs: number): string {
  const safe = Math.max(0, Math.floor(totalSecs));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function computeConnectMeetingCountdown(params: {
  scheduledDate: string; // YYYY-MM-DD in EAT (+03:00)
  startTime: string; // HH:mm in EAT (+03:00)
  expectedDurationMinutes?: number;
  startedAtIso?: string;
  nowMs?: number;
}): ConnectMeetingCountdownState {
  const durationMins = Math.max(10, Math.min(480, Math.round(params.expectedDurationMinutes || 60)));
  const totalDurationSeconds = durationMins * 60;
  const nowMs = params.nowMs ?? Date.now();

  const scheduledStartMs = parseEatScheduledStartMs(params.scheduledDate, params.startTime);

  if (scheduledStartMs === null) {
    return {
      status: 'active',
      remainingSeconds: totalDurationSeconds,
      elapsedSeconds: 0,
      totalDurationSeconds,
      formattedRemaining: formatMmSs(totalDurationSeconds),
      scheduledRangeLabel: `${params.startTime || '21:10'} EAT (${durationMins}m)`,
      isFinalTenMinutesWarning: false,
    };
  }

  const startEatDate = new Date(scheduledStartMs + EAT_OFFSET_MS);
  const startHour = startEatDate.getUTCHours();
  const startMinute = startEatDate.getUTCMinutes();
  const endEatTotalMins = (startHour * 60 + startMinute + durationMins) % (24 * 60);
  const endHourStr = String(Math.floor(endEatTotalMins / 60)).padStart(2, '0');
  const endMinStr = String(endEatTotalMins % 60).padStart(2, '0');
  const startLabel = `${String(startHour).padStart(2, '0')}:${String(startMinute).padStart(2, '0')}`;
  const scheduledRangeLabel = `${startLabel} – ${endHourStr}:${endMinStr} EAT`;

  if (nowMs < scheduledStartMs) {
    const secsUntilStart = Math.max(0, Math.round((scheduledStartMs - nowMs) / 1000));
    return {
      status: 'before_start',
      remainingSeconds: secsUntilStart,
      elapsedSeconds: 0,
      totalDurationSeconds,
      formattedRemaining: `Starts in ${formatMmSs(secsUntilStart)}`,
      scheduledRangeLabel,
      isFinalTenMinutesWarning: false,
    };
  }

  const parsedStartedAtMs = params.startedAtIso ? Date.parse(params.startedAtIso) : NaN;
  const effectiveStartMs =
    Number.isFinite(parsedStartedAtMs) && parsedStartedAtMs >= scheduledStartMs
      ? parsedStartedAtMs
      : scheduledStartMs;

  const elapsedSeconds = Math.max(0, Math.round((nowMs - effectiveStartMs) / 1000));
  const warningWindowSeconds = Math.min(600, totalDurationSeconds);
  const warningStartSeconds = Math.max(0, totalDurationSeconds - warningWindowSeconds);

  if (elapsedSeconds >= totalDurationSeconds) {
    const overtimeSecs = elapsedSeconds - totalDurationSeconds;
    return {
      status: 'overtime',
      remainingSeconds: 0,
      elapsedSeconds,
      totalDurationSeconds,
      formattedRemaining: `+${formatMmSs(overtimeSecs)} OT`,
      scheduledRangeLabel,
      // Disappear after the 10-minute warning window completes (>= 60m after start)
      isFinalTenMinutesWarning: false,
    };
  }

  const remainingSeconds = Math.max(0, totalDurationSeconds - elapsedSeconds);
  // Appear only 50 minutes after start (last 10 minutes of 1-hour slot)
  const isFinalTenMinutesWarning =
    elapsedSeconds >= warningStartSeconds && elapsedSeconds < totalDurationSeconds;

  return {
    status: isFinalTenMinutesWarning ? 'warning_10min' : 'active',
    remainingSeconds,
    elapsedSeconds,
    totalDurationSeconds,
    formattedRemaining: `${formatMmSs(remainingSeconds)} left`,
    scheduledRangeLabel,
    isFinalTenMinutesWarning,
  };
}

// -----------------------------------------------------------------------------
// Strict 9:00 PM EAT Activation Time-Gate for Auto-Generated Monday Links
// -----------------------------------------------------------------------------
export const AUTO_SCHEDULED_MEETING_MARKER = '[AUTO_SCHEDULED_MONDAY]';

export interface ConnectMeetingActivationGate {
  isTimeGated: boolean;
  isOpen: boolean;
  opensAtIso: string;
  opensAtEatLabel: string;
  secondsUntilOpen: number;
  formattedUntilOpen: string;
  reason: string;
}

/**
 * Checks whether a meeting link is an automatically generated Monday meeting link.
 * Auto-generated links stay locked until 9:00 PM EAT (21:00 EAT / 18:00 UTC) on the
 * scheduled Monday meeting date (official start is 9:10 PM EAT).
 * Manually created instant/ad-hoc meetings remain immediately joinable.
 */
export function isAutoScheduledMondayConnectMeeting(meeting: {
  description?: string;
  scheduledDate?: string;
  startTime?: string;
  status?: string;
}): boolean {
  const desc = String(meeting.description || '');
  if (desc.includes(AUTO_SCHEDULED_MEETING_MARKER) || /^Automated\s+/i.test(desc.trim())) {
    return true;
  }
  const dateStr = String(meeting.scheduledDate || '').trim();
  const timeStr = String(meeting.startTime || '').trim();
  // Gate all scheduled 9:00 PM / 9:10 PM EAT meetings strictly from 9:00 PM EAT onward
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr) && /^21:(00|10)\b|^9:(00|10)\s*PM/i.test(timeStr)) {
    return true;
  }
  return false;
}

export function evaluateConnectMeetingActivationGate(
  meeting: {
    description?: string;
    scheduledDate?: string;
    startTime?: string;
    status?: string;
  },
  nowMs: number = Date.now()
): ConnectMeetingActivationGate {
  const isTimeGated = isAutoScheduledMondayConnectMeeting(meeting);
  const dateStr = String(meeting.scheduledDate || '').trim();
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);

  if (!isTimeGated || !dateMatch) {
    return {
      isTimeGated: false,
      isOpen: true,
      opensAtIso: '',
      opensAtEatLabel: '',
      secondsUntilOpen: 0,
      formattedUntilOpen: '',
      reason: '',
    };
  }

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  // 21:00:00 EAT === 18:00:00 UTC (UTC+3 fixed year-round, no DST)
  const opensAtMs = Date.UTC(year, month - 1, day, 18, 0, 0, 0);
  const opensAtIso = new Date(opensAtMs).toISOString();
  const opensAtEatLabel = `${dateStr} · 9:00 PM EAT`;

  if (nowMs >= opensAtMs) {
    return {
      isTimeGated: true,
      isOpen: true,
      opensAtIso,
      opensAtEatLabel,
      secondsUntilOpen: 0,
      formattedUntilOpen: '',
      reason: '',
    };
  }

  const secondsUntilOpen = Math.max(1, Math.ceil((opensAtMs - nowMs) / 1000));
  const hrs = Math.floor(secondsUntilOpen / 3600);
  const mins = Math.floor((secondsUntilOpen % 3600) / 60);
  const secs = secondsUntilOpen % 60;
  const formattedUntilOpen =
    hrs >= 24
      ? `${Math.floor(hrs / 24)}d ${hrs % 24}h ${mins}m`
      : hrs > 0
        ? `${hrs}h ${mins}m`
        : mins > 0
          ? `${mins}m ${secs}s`
          : `${secs}s`;

  return {
    isTimeGated: true,
    isOpen: false,
    opensAtIso,
    opensAtEatLabel,
    secondsUntilOpen,
    formattedUntilOpen,
    reason: `This scheduled meeting link is not active yet. It activates automatically at 9:00 PM EAT on ${dateStr} (meeting starts 9:10 PM EAT; opens in ${formattedUntilOpen}).`,
  };
}

export function formatTranscriptSegmentLine(seg: ConnectTranscriptSegment): string {
  const code = (seg.speakerCode || '').trim();
  const codeTag = code ? ` [${code}]` : '';
  return `[${seg.timestampEat}]${codeTag} ${seg.speakerName}: ${seg.text}`;
}

