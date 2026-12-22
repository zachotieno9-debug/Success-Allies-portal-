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
