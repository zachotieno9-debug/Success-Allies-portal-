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
  speakerName: string;
  text: string;
  timestampEat: string;
  createdAtMs: number;
}

// -----------------------------------------------------------------------------
// 1-Hour Meeting Countdown Timer (Blinks during final 10 minutes <= 600s left)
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
  nowMs?: number;
}): ConnectMeetingCountdownState {
  const durationMins = Math.max(10, Math.min(480, Math.round(params.expectedDurationMinutes || 60)));
  const totalDurationSeconds = durationMins * 60;
  const nowMs = params.nowMs ?? Date.now();

  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec((params.scheduledDate || '').trim());
  const timeMatch = /^(\d{1,2}):(\d{2})$/.exec((params.startTime || '').trim());

  if (!dateMatch || !timeMatch) {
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

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);

  // Convert EAT (+03:00) wall time to UTC milliseconds
  const startMs = Date.UTC(year, month - 1, day, hour - 3, minute, 0, 0);
  const endMs = startMs + totalDurationSeconds * 1000;

  const endEatTotalMins = (hour * 60 + minute + durationMins) % (24 * 60);
  const endHourStr = String(Math.floor(endEatTotalMins / 60)).padStart(2, '0');
  const endMinStr = String(endEatTotalMins % 60).padStart(2, '0');
  const startLabel = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  const scheduledRangeLabel = `${startLabel} – ${endHourStr}:${endMinStr} EAT`;

  if (nowMs < startMs) {
    const secsUntilStart = Math.max(0, Math.round((startMs - nowMs) / 1000));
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

  if (nowMs >= endMs) {
    const overtimeSecs = Math.max(0, Math.round((nowMs - endMs) / 1000));
    return {
      status: 'overtime',
      remainingSeconds: 0,
      elapsedSeconds: totalDurationSeconds + overtimeSecs,
      totalDurationSeconds,
      formattedRemaining: `+${formatMmSs(overtimeSecs)} OT`,
      scheduledRangeLabel,
      isFinalTenMinutesWarning: true,
    };
  }

  const remainingSeconds = Math.max(0, Math.round((endMs - nowMs) / 1000));
  const elapsedSeconds = Math.max(0, Math.round((nowMs - startMs) / 1000));
  const isFinalTenMinutesWarning = remainingSeconds <= 600;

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
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr) && /^21:10\b|^9:10\s*PM/i.test(timeStr)) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const utc = Date.UTC(y, m - 1, d);
    const anchorUtc = Date.UTC(2027, 0, 4); // Monday 2027-01-04
    const diffDays = Math.round((utc - anchorUtc) / 86400000);
    if (diffDays >= 0 && diffDays % 14 === 0) {
      return true;
    }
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

