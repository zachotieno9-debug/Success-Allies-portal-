import { ConnectionQuality, ConnectionState, Track, VideoPresets } from 'livekit-client';
import type {
  AudioCaptureOptions,
  AudioPreset,
  AudioProcessorOptions,
  AudioReceiverStats,
  AudioSenderStats,
  TrackProcessor,
  VideoCaptureOptions,
} from 'livekit-client';

/**
 * Success Allies Connect — Advanced Adaptive Audio Engine
 *
 * Centralizes WebRTC capture/encoding presets, bounded adaptive speech leveling,
 * successive-sample stats delta analysis, root-cause audio health classification,
 * safe volume clamping, duplicate-track/companion mic-ownership coordination,
 * and circuit-breaker recovery guards.
 */

export const CONNECT_AUDIO_CAPTURE_DEFAULTS: AudioCaptureOptions = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  channelCount: { ideal: 1 },
  sampleRate: { ideal: 48000 },
  sampleSize: { ideal: 16 },
};

export const CONNECT_VIDEO_CAPTURE_DEFAULTS: VideoCaptureOptions = {
  resolution: VideoPresets.h540.resolution,
};

export const CONNECT_SPEECH_AUDIO_PRESET: AudioPreset = {
  maxBitrate: 32_000,
  priority: 'high',
};

export const CONNECT_AUDIO_PUBLISH_DEFAULTS = {
  audioPreset: CONNECT_SPEECH_AUDIO_PRESET,
  dtx: false,
  red: true,
  stopMicTrackOnMute: false,
  forceStereo: false,
} as const;

export const MASTER_VOLUME_STORAGE_KEY = 'sa_connect_master_volume_v1';
export const PARTICIPANT_VOLUMES_STORAGE_KEY = 'sa_connect_participant_volumes_v1';
export const PREFERRED_MIC_STORAGE_KEY = 'sa_connect_preferred_mic_v1';
export const PREFERRED_SPEAKER_STORAGE_KEY = 'sa_connect_preferred_speaker_v1';

export type AudioQualityTier = 'Excellent' | 'Good' | 'Poor' | 'Reconnecting';
export type AudioProblemOrigin = 'none' | 'sender' | 'network' | 'receiver' | 'playback';

export type MicInputClassification = 'silent' | 'weak' | 'healthy' | 'clipped';

export interface MicLevelSample {
  rms: number;
  peak: number;
  dbfs: number;
  classification: MicInputClassification;
  sampledAtMs: number;
}

export interface SenderAudioSnapshot {
  timestamp: number;
  bytesSent: number;
  packetsSent: number;
  packetsLost: number;
  jitter: number;
  roundTripTime: number;
}

export interface ReceiverAudioSnapshot {
  timestamp: number;
  bytesReceived: number;
  packetsReceived: number;
  packetsLost: number;
  jitter: number;
  jitterBufferDelay: number;
  concealedSamples: number;
  silentConcealedSamples: number;
  totalSamplesDuration: number;
  totalAudioEnergy: number;
}

export interface SenderAudioDeltaMetrics {
  dtSeconds: number;
  outgoingBitrateKbps: number;
  deltaPacketsSent: number;
  deltaPacketsLost: number;
  packetLossPct: number;
  jitterMs: number;
  rttMs: number;
}

export interface ReceiverAudioDeltaMetrics {
  dtSeconds: number;
  incomingBitrateKbps: number;
  deltaPacketsReceived: number;
  deltaPacketsLost: number;
  packetLossPct: number;
  jitterMs: number;
  jitterBufferDelayMs: number;
  deltaConcealedSamples: number;
  concealmentRatio: number;
  deltaAudioEnergy: number;
}

export interface ParticipantAudioDiagnostics {
  identity: string;
  tier: AudioQualityTier;
  origin: AudioProblemOrigin;
  reason: string;
  incomingBitrateKbps: number;
  packetLossPct: number;
  jitterMs: number;
  concealmentRatio: number;
  jitterBufferDelayMs: number;
  isSilentInput: boolean;
  isWeakInput: boolean;
  isPlaybackStalled: boolean;
  updatedAtMs: number;
}

export interface LocalAudioDiagnostics {
  tier: AudioQualityTier;
  origin: AudioProblemOrigin;
  reason: string;
  outgoingBitrateKbps: number;
  packetLossPct: number;
  jitterMs: number;
  rttMs: number;
  micLevel: MicLevelSample;
  consecutiveWeakSamples: number;
  consecutiveSilentSamples: number;
  consecutiveClippedSamples: number;
  updatedAtMs: number;
}

export type MicOwnershipActor = 'browser' | 'ally_member';

export interface MicOwnershipState {
  owner: MicOwnershipActor;
  companionIdentity: string | null;
  companionConnected: boolean;
  lastChangedAtMs: number;
  reason: string;
}

/**
 * Clamp volume strictly to [0, 1] so device playback never exceeds safe hardware levels.
 */
export function clampSafeVolume(value: number, fallback = 1): number {
  if (!Number.isFinite(value)) return Math.min(1, Math.max(0, fallback));
  return Math.min(1, Math.max(0, Math.round(value * 100) / 100));
}

export function computeEffectivePlaybackVolume(params: {
  masterVolume: number;
  participantVolume: number;
  localHold: boolean;
  participantLocallyMuted: boolean;
  autoLevelMultiplier?: number;
}): number {
  if (params.localHold || params.participantLocallyMuted) return 0;
  const master = clampSafeVolume(params.masterVolume, 1.0);
  const participant = clampSafeVolume(params.participantVolume, 1.0);
  const autoMult =
    typeof params.autoLevelMultiplier === 'number' && Number.isFinite(params.autoLevelMultiplier)
      ? Math.min(1, Math.max(0.55, params.autoLevelMultiplier))
      : 1.0;
  return clampSafeVolume(master * participant * autoMult, 0);
}

/**
 * Classify instantaneous microphone RMS & peak into actionable categories.
 * Avoids over-reacting to brief pauses between words.
 */
export function classifyMicSignal(rms: number, peak: number, nowMs = Date.now()): MicLevelSample {
  const safeRms = Number.isFinite(rms) && rms > 0 ? rms : 0;
  const safePeak = Number.isFinite(peak) && peak > 0 ? peak : 0;
  const dbfs = safeRms > 1e-6 ? Math.max(-96, Math.round(20 * Math.log10(safeRms))) : -96;

  let classification: MicInputClassification = 'healthy';
  if (safePeak >= 0.96) {
    classification = 'clipped';
  } else if (safeRms < 0.0008) {
    classification = 'silent';
  } else if (safeRms < 0.015) {
    classification = 'weak';
  }

  return {
    rms: safeRms,
    peak: safePeak,
    dbfs,
    classification,
    sampledAtMs: nowMs,
  };
}

export function toSenderSnapshot(stats: AudioSenderStats): SenderAudioSnapshot {
  return {
    timestamp: stats.timestamp || Date.now(),
    bytesSent: stats.bytesSent || 0,
    packetsSent: stats.packetsSent || 0,
    packetsLost: stats.packetsLost || 0,
    jitter: stats.jitter || 0,
    roundTripTime: stats.roundTripTime || 0,
  };
}

export function toReceiverSnapshot(stats: AudioReceiverStats): ReceiverAudioSnapshot {
  return {
    timestamp: stats.timestamp || Date.now(),
    bytesReceived: stats.bytesReceived || 0,
    packetsReceived: stats.packetsReceived || 0,
    packetsLost: stats.packetsLost || 0,
    jitter: stats.jitter || 0,
    jitterBufferDelay: stats.jitterBufferDelay || 0,
    concealedSamples: stats.concealedSamples || 0,
    silentConcealedSamples: stats.silentConcealedSamples || 0,
    totalSamplesDuration: stats.totalSamplesDuration || 0,
    totalAudioEnergy: stats.totalAudioEnergy || 0,
  };
}

/**
 * Compute instantaneous sender metrics from two successive WebRTC stat polls
 * rather than misreading cumulative counters as instantaneous rates.
 */
export function computeSenderStatsDelta(
  prev: SenderAudioSnapshot | null | undefined,
  curr: SenderAudioSnapshot
): SenderAudioDeltaMetrics | null {
  if (!prev || curr.timestamp <= prev.timestamp) return null;
  const dtSeconds = (curr.timestamp - prev.timestamp) / 1000;
  if (dtSeconds <= 0.1) return null;

  const deltaBytes = Math.max(0, curr.bytesSent - prev.bytesSent);
  const deltaPacketsSent = Math.max(0, curr.packetsSent - prev.packetsSent);
  const deltaPacketsLost = Math.max(0, curr.packetsLost - prev.packetsLost);
  const totalAttempted = deltaPacketsSent + deltaPacketsLost;
  const packetLossPct = totalAttempted > 0 ? (deltaPacketsLost / totalAttempted) * 100 : 0;

  return {
    dtSeconds,
    outgoingBitrateKbps: Math.round(((deltaBytes * 8) / dtSeconds / 1000) * 10) / 10,
    deltaPacketsSent,
    deltaPacketsLost,
    packetLossPct: Math.round(packetLossPct * 10) / 10,
    jitterMs: Math.round((curr.jitter || 0) * 1000 * 10) / 10,
    rttMs: Math.round((curr.roundTripTime || 0) * 1000),
  };
}

/**
 * Compute instantaneous receiver metrics from two successive WebRTC stat polls.
 */
export function computeReceiverStatsDelta(
  prev: ReceiverAudioSnapshot | null | undefined,
  curr: ReceiverAudioSnapshot
): ReceiverAudioDeltaMetrics | null {
  if (!prev || curr.timestamp <= prev.timestamp) return null;
  const dtSeconds = (curr.timestamp - prev.timestamp) / 1000;
  if (dtSeconds <= 0.1) return null;

  const deltaBytes = Math.max(0, curr.bytesReceived - prev.bytesReceived);
  const deltaPacketsReceived = Math.max(0, curr.packetsReceived - prev.packetsReceived);
  const deltaPacketsLost = Math.max(0, curr.packetsLost - prev.packetsLost);
  const totalExpected = deltaPacketsReceived + deltaPacketsLost;
  const packetLossPct = totalExpected > 0 ? (deltaPacketsLost / totalExpected) * 100 : 0;

  const deltaConcealedSamples = Math.max(0, curr.concealedSamples - prev.concealedSamples);
  const deltaSamplesDuration = Math.max(0, curr.totalSamplesDuration - prev.totalSamplesDuration);
  const estimatedSamples = Math.max(1, deltaSamplesDuration * 48000);
  const concealmentRatio =
    deltaSamplesDuration > 0 ? Math.min(1, deltaConcealedSamples / estimatedSamples) : 0;

  const deltaJitterBufferDelay = Math.max(0, curr.jitterBufferDelay - prev.jitterBufferDelay);
  const jitterBufferDelayMs =
    deltaPacketsReceived > 0 ? Math.round((deltaJitterBufferDelay / deltaPacketsReceived) * 1000) : 0;

  return {
    dtSeconds,
    incomingBitrateKbps: Math.round(((deltaBytes * 8) / dtSeconds / 1000) * 10) / 10,
    deltaPacketsReceived,
    deltaPacketsLost,
    packetLossPct: Math.round(packetLossPct * 10) / 10,
    jitterMs: Math.round((curr.jitter || 0) * 1000 * 10) / 10,
    jitterBufferDelayMs,
    deltaConcealedSamples,
    concealmentRatio: Math.round(concealmentRatio * 1000) / 1000,
    deltaAudioEnergy: Math.max(0, curr.totalAudioEnergy - prev.totalAudioEnergy),
  };
}

/**
 * Determine a remote participant's audio health tier and root cause
 * (distinguishing weak mic input vs poor network vs local playback stall).
 */
export function classifyRemoteParticipantAudio(params: {
  identity: string;
  connectionQuality: ConnectionQuality;
  roomState: ConnectionState;
  audioMuted: boolean;
  hasSubscribedAudioTrack: boolean;
  isSpeaking: boolean;
  playbackBlockedOrPaused: boolean;
  delta: ReceiverAudioDeltaMetrics | null;
  nowMs?: number;
}): ParticipantAudioDiagnostics {
  const nowMs = params.nowMs ?? Date.now();
  const delta = params.delta;
  const loss = delta?.packetLossPct ?? 0;
  const jitter = delta?.jitterMs ?? 0;
  const concealment = delta?.concealmentRatio ?? 0;
  const bitrate = delta?.incomingBitrateKbps ?? 0;
  const jbDelay = delta?.jitterBufferDelayMs ?? 0;

  if (
    params.roomState === ConnectionState.Reconnecting ||
    params.roomState === ConnectionState.SignalReconnecting ||
    params.connectionQuality === ConnectionQuality.Lost
  ) {
    return {
      identity: params.identity,
      tier: 'Reconnecting',
      origin: 'network',
      reason: 'Reconnecting audio stream after network drop.',
      incomingBitrateKbps: bitrate,
      packetLossPct: loss,
      jitterMs: jitter,
      concealmentRatio: concealment,
      jitterBufferDelayMs: jbDelay,
      isSilentInput: false,
      isWeakInput: false,
      isPlaybackStalled: false,
      updatedAtMs: nowMs,
    };
  }

  if (!params.audioMuted && !params.hasSubscribedAudioTrack) {
    return {
      identity: params.identity,
      tier: 'Poor',
      origin: 'receiver',
      reason: 'Audio track not subscribed yet — attempting safe subscription restore.',
      incomingBitrateKbps: bitrate,
      packetLossPct: loss,
      jitterMs: jitter,
      concealmentRatio: concealment,
      jitterBufferDelayMs: jbDelay,
      isSilentInput: false,
      isWeakInput: false,
      isPlaybackStalled: true,
      updatedAtMs: nowMs,
    };
  }

  if (!params.audioMuted && params.hasSubscribedAudioTrack && params.playbackBlockedOrPaused) {
    return {
      identity: params.identity,
      tier: 'Poor',
      origin: 'playback',
      reason: 'Local speaker playback is paused by device or browser.',
      incomingBitrateKbps: bitrate,
      packetLossPct: loss,
      jitterMs: jitter,
      concealmentRatio: concealment,
      jitterBufferDelayMs: jbDelay,
      isSilentInput: false,
      isWeakInput: false,
      isPlaybackStalled: true,
      updatedAtMs: nowMs,
    };
  }

  const networkDegraded =
    params.connectionQuality === ConnectionQuality.Poor ||
    loss >= 4 ||
    jitter >= 45 ||
    concealment >= 0.08;

  if (networkDegraded) {
    return {
      identity: params.identity,
      tier: 'Poor',
      origin: 'network',
      reason: `Poor network conditions (${loss}% packet loss, ${Math.round(jitter)}ms jitter).`,
      incomingBitrateKbps: bitrate,
      packetLossPct: loss,
      jitterMs: jitter,
      concealmentRatio: concealment,
      jitterBufferDelayMs: jbDelay,
      isSilentInput: false,
      isWeakInput: false,
      isPlaybackStalled: false,
      updatedAtMs: nowMs,
    };
  }

  // Distinguish weak/silent sender microphone when network is healthy and track is unmuted
  const isWeakInput =
    !params.audioMuted &&
    params.isSpeaking &&
    delta !== null &&
    delta.deltaPacketsReceived > 10 &&
    delta.deltaAudioEnergy > 0 &&
    delta.deltaAudioEnergy < 0.00015;

  const isSilentInput =
    !params.audioMuted &&
    delta !== null &&
    delta.deltaPacketsReceived > 15 &&
    delta.deltaAudioEnergy === 0 &&
    params.isSpeaking;

  if (isSilentInput || isWeakInput) {
    return {
      identity: params.identity,
      tier: 'Poor',
      origin: 'sender',
      reason: isSilentInput
        ? `${params.identity} mic appears silent (check device microphone).`
        : 'Weak microphone input from speaker — ask them to speak closer to mic.',
      incomingBitrateKbps: bitrate,
      packetLossPct: loss,
      jitterMs: jitter,
      concealmentRatio: concealment,
      jitterBufferDelayMs: jbDelay,
      isSilentInput,
      isWeakInput,
      isPlaybackStalled: false,
      updatedAtMs: nowMs,
    };
  }

  const isGood =
    params.connectionQuality === ConnectionQuality.Good ||
    loss >= 1 ||
    jitter >= 20 ||
    concealment >= 0.02;

  return {
    identity: params.identity,
    tier: isGood ? 'Good' : 'Excellent',
    origin: 'none',
    reason: isGood ? 'Good audio connection.' : 'Clear, low-latency audio.',
    incomingBitrateKbps: bitrate,
    packetLossPct: loss,
    jitterMs: jitter,
    concealmentRatio: concealment,
    jitterBufferDelayMs: jbDelay,
    isSilentInput: false,
    isWeakInput: false,
    isPlaybackStalled: false,
    updatedAtMs: nowMs,
  };
}

/**
 * Determine local microphone & uplink audio health tier and root cause.
 * Never recommends boosting microphone gain due to packet loss.
 */
export function classifyLocalAudioHealth(params: {
  roomState: ConnectionState;
  connectionQuality: ConnectionQuality;
  micOn: boolean;
  localHold: boolean;
  micTrackEnded: boolean;
  micTrackMutedByOs: boolean;
  micLevel: MicLevelSample;
  consecutiveWeakSamples: number;
  consecutiveSilentSamples: number;
  consecutiveClippedSamples: number;
  delta: SenderAudioDeltaMetrics | null;
  nowMs?: number;
}): LocalAudioDiagnostics {
  const nowMs = params.nowMs ?? Date.now();
  const loss = params.delta?.packetLossPct ?? 0;
  const jitter = params.delta?.jitterMs ?? 0;
  const rtt = params.delta?.rttMs ?? 0;
  const bitrate = params.delta?.outgoingBitrateKbps ?? 0;

  let tier: AudioQualityTier = 'Excellent';
  let origin: AudioProblemOrigin = 'none';
  let reason = 'Clear microphone & network uplink.';

  if (
    params.roomState === ConnectionState.Reconnecting ||
    params.roomState === ConnectionState.SignalReconnecting ||
    params.connectionQuality === ConnectionQuality.Lost
  ) {
    tier = 'Reconnecting';
    origin = 'network';
    reason = 'Reconnecting your meeting audio...';
  } else if (params.micOn && !params.localHold && (params.micTrackEnded || params.micTrackMutedByOs)) {
    tier = 'Poor';
    origin = 'sender';
    reason = 'Microphone stream interrupted by device — attempting safe recovery.';
  } else if (params.micOn && !params.localHold && params.consecutiveClippedSamples >= 3) {
    tier = 'Poor';
    origin = 'sender';
    reason = 'Microphone input is clipping — move slightly back from your mic.';
  } else if (
    params.connectionQuality === ConnectionQuality.Poor ||
    loss >= 4 ||
    rtt >= 350 ||
    jitter >= 45
  ) {
    tier = 'Poor';
    origin = 'network';
    reason = `Weak network uplink (${loss}% loss, ${rtt}ms RTT). Audio prioritized over video.`;
  } else if (params.micOn && !params.localHold && params.consecutiveWeakSamples >= 4) {
    tier = 'Poor';
    origin = 'sender';
    reason = 'Your microphone level is unusually low — speak closer or switch mic.';
  } else if (
    params.connectionQuality === ConnectionQuality.Good ||
    loss >= 1 ||
    rtt >= 180 ||
    jitter >= 20
  ) {
    tier = 'Good';
    origin = 'none';
    reason = 'Good audio uplink.';
  }

  return {
    tier,
    origin,
    reason,
    outgoingBitrateKbps: bitrate,
    packetLossPct: loss,
    jitterMs: jitter,
    rttMs: rtt,
    micLevel: params.micLevel,
    consecutiveWeakSamples: params.consecutiveWeakSamples,
    consecutiveSilentSamples: params.consecutiveSilentSamples,
    consecutiveClippedSamples: params.consecutiveClippedSamples,
    updatedAtMs: nowMs,
  };
}

/**
 * Deduplicate remote audio tracks so every subscribed track plays at most once
 * and companion duplicate-mic tracks for the same parent member never double-play.
 */
export interface DeduplicatableAudioPublication {
  identity: string;
  parentUid?: string;
  companionApp?: string;
  source: Track.Source;
  trackSid: string;
  mediaTrackId?: string;
  isMuted: boolean;
}

export function deduplicateRemoteAudioTracks<T extends DeduplicatableAudioPublication>(
  items: T[]
): T[] {
  const seenTrackKeys = new Set<string>();
  const activeMicByMember = new Map<string, T>();
  const nonMicItems: T[] = [];

  for (const item of items) {
    const uniqueKey = item.trackSid || item.mediaTrackId || `${item.identity}_${item.source}`;
    if (seenTrackKeys.has(uniqueKey)) continue;
    seenTrackKeys.add(uniqueKey);

    if (item.source === Track.Source.Microphone) {
      const memberKey = item.parentUid || item.identity.replace(/__allymember$/, '');
      const existing = activeMicByMember.get(memberKey);
      if (!existing) {
        activeMicByMember.set(memberKey, item);
      } else if (existing.isMuted && !item.isMuted) {
        // Prefer whichever owner is actively unmuted
        activeMicByMember.set(memberKey, item);
      } else if (
        existing.companionApp === 'ally_member' &&
        item.companionApp !== 'ally_member' &&
        !item.isMuted
      ) {
        activeMicByMember.set(memberKey, item);
      }
    } else {
      nonMicItems.push(item);
    }
  }

  return [...activeMicByMember.values(), ...nonMicItems];
}

/**
 * Recovery Circuit Breaker: guarantees safe automatic audio recovery never
 * triggers endless loops or interrupts a healthy meeting.
 */
export class AudioRecoveryGuard {
  private lastAttemptByKey = new Map<string, number>();
  private attemptsInWindowByKey = new Map<string, number[]>();

  canAttempt(
    key: string,
    opts: { cooldownMs?: number; maxPerWindow?: number; windowMs?: number; nowMs?: number } = {}
  ): boolean {
    const nowMs = opts.nowMs ?? Date.now();
    const cooldownMs = opts.cooldownMs ?? 15_000;
    const maxPerWindow = opts.maxPerWindow ?? 3;
    const windowMs = opts.windowMs ?? 120_000;

    const last = this.lastAttemptByKey.get(key);
    if (last !== undefined && nowMs - last < cooldownMs) return false;

    const recent = (this.attemptsInWindowByKey.get(key) ?? []).filter((ts) => nowMs - ts < windowMs);
    this.attemptsInWindowByKey.set(key, recent);
    return recent.length < maxPerWindow;
  }

  recordAttempt(key: string, nowMs = Date.now()): void {
    this.lastAttemptByKey.set(key, nowMs);
    const prev = this.attemptsInWindowByKey.get(key) ?? [];
    this.attemptsInWindowByKey.set(key, [...prev, nowMs]);
  }

  reset(key?: string): void {
    if (key) {
      this.lastAttemptByKey.delete(key);
      this.attemptsInWindowByKey.delete(key);
    } else {
      this.lastAttemptByKey.clear();
      this.attemptsInWindowByKey.clear();
    }
  }
}

/**
 * AllyMember Companion Identity & Mic Ownership Helpers
 */
export function parseParticipantMetadata(rawMetadata?: string): {
  uid?: string;
  parentUid?: string;
  role?: string;
  companionApp?: string;
  companionRole?: string;
} {
  if (!rawMetadata) return {};
  try {
    const parsed = JSON.parse(rawMetadata) as Record<string, unknown>;
    return {
      uid: typeof parsed.uid === 'string' ? parsed.uid : undefined,
      parentUid: typeof parsed.parentUid === 'string' ? parsed.parentUid : undefined,
      role: typeof parsed.role === 'string' ? parsed.role : undefined,
      companionApp: typeof parsed.companionApp === 'string' ? parsed.companionApp : undefined,
      companionRole: typeof parsed.companionRole === 'string' ? parsed.companionRole : undefined,
    };
  } catch {
    return {};
  }
}

export function isAllyMemberCompanionForUser(
  participantIdentity: string,
  metadataRaw: string | undefined,
  currentUserUid: string
): boolean {
  const meta = parseParticipantMetadata(metadataRaw);
  if (meta.companionApp === 'ally_member' && (meta.parentUid === currentUserUid || meta.uid === currentUserUid)) {
    return true;
  }
  return participantIdentity === `${currentUserUid}__allymember`;
}

export function resolveNextMicOwnership(
  current: MicOwnershipState,
  event:
    | { type: 'companion_claimed_mic'; companionIdentity: string; nowMs?: number }
    | { type: 'browser_reclaimed_mic'; nowMs?: number }
    | { type: 'companion_disconnected'; companionIdentity: string; nowMs?: number }
    | { type: 'companion_screenshare_only'; companionIdentity: string; nowMs?: number }
): MicOwnershipState {
  const nowMs = event.nowMs ?? Date.now();
  switch (event.type) {
    case 'companion_claimed_mic':
      return {
        owner: 'ally_member',
        companionIdentity: event.companionIdentity,
        companionConnected: true,
        lastChangedAtMs: nowMs,
        reason: 'AllyMember Android app owns microphone — browser mic paused to prevent duplicates.',
      };
    case 'browser_reclaimed_mic':
      return {
        owner: 'browser',
        companionIdentity: current.companionIdentity,
        companionConnected: current.companionConnected,
        lastChangedAtMs: nowMs,
        reason: 'Browser meeting tab holds authoritative microphone ownership.',
      };
    case 'companion_screenshare_only':
      return {
        owner: 'browser',
        companionIdentity: event.companionIdentity,
        companionConnected: true,
        lastChangedAtMs: nowMs,
        reason: 'AllyMember sharing screen while browser keeps microphone & speaker audio live.',
      };
    case 'companion_disconnected':
      if (current.companionIdentity && current.companionIdentity !== event.companionIdentity) {
        return current;
      }
      return {
        owner: 'browser',
        companionIdentity: null,
        companionConnected: false,
        lastChangedAtMs: nowMs,
        reason: 'AllyMember overlay closed — browser retains microphone ownership.',
      };
  }
}

export function readStoredAudioPreference(key: string, fallback: string): string {
  if (typeof window === 'undefined') return fallback;
  try {
    return window.localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

export function saveStoredAudioPreference(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota errors
  }
}

export function readStoredNumberPreference(key: string, fallback: number): number {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? clampSafeVolume(parsed, fallback) : fallback;
  } catch {
    return fallback;
  }
}

export function readStoredParticipantVolumes(): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(PARTICIPANT_VOLUMES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const clean: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        clean[k] = clampSafeVolume(v, 1);
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveStoredParticipantVolumes(volumes: Record<string, number>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PARTICIPANT_VOLUMES_STORAGE_KEY, JSON.stringify(volumes));
  } catch {
    // Ignore
  }
}

export const ADAPTIVE_MIC_GAIN_MIN = 0.75;
export const ADAPTIVE_MIC_GAIN_MAX = 2.6;

/**
 * Compute bounded adaptive digital trim gain for weak Android microphones.
 * Invariants:
 *  - Strictly clamped to [0.75, 2.6] (+8.3 dB max).
 *  - NEVER boosts gain when packetLossPct >= 4% or when the room is reconnecting.
 *  - Immediately backs off on clipping peaks (>= 0.90) to avoid distortion.
 */
export function computeSafeAdaptiveMicGain(params: {
  currentGain: number;
  sample: MicLevelSample;
  consecutiveWeakSamples: number;
  packetLossPct: number;
  micOn: boolean;
  localHold: boolean;
  roomState?: ConnectionState;
}): number {
  const safeCurrent = Math.min(
    ADAPTIVE_MIC_GAIN_MAX,
    Math.max(ADAPTIVE_MIC_GAIN_MIN, Number.isFinite(params.currentGain) ? params.currentGain : 1.0)
  );

  if (!params.micOn || params.localHold) {
    return 1.0;
  }

  // Always protect against clipping regardless of network state
  if (params.sample.classification === 'clipped' || params.sample.peak >= 0.9) {
    return Math.max(ADAPTIVE_MIC_GAIN_MIN, Math.round((safeCurrent - 0.2) * 100) / 100);
  }

  // Never boost microphone gain to compensate for network packet loss or reconnection
  const networkLostOrDegraded =
    params.packetLossPct >= 4 ||
    params.roomState === ConnectionState.Reconnecting ||
    params.roomState === ConnectionState.SignalReconnecting;
  if (networkLostOrDegraded) {
    return safeCurrent;
  }

  // Lift quiet/distant speech steadily toward clear conversational loudness
  if (
    params.consecutiveWeakSamples >= 4 &&
    params.sample.rms > 0.0008 &&
    params.sample.rms < 0.02 &&
    params.sample.peak < 0.42
  ) {
    return Math.min(ADAPTIVE_MIC_GAIN_MAX, Math.round((safeCurrent + 0.16) * 100) / 100);
  }

  // Gradually normalize back toward 1.0 only when speaker already hits strong healthy peaks
  if (params.sample.classification === 'healthy' && params.sample.peak >= 0.65 && safeCurrent > 1.05) {
    return Math.max(1.0, Math.round((safeCurrent - 0.05) * 100) / 100);
  }

  return Math.round(safeCurrent * 100) / 100;
}

/**
 * LiveKit LocalAudioTrack processor that adds 85 Hz rumble filtering, gentle +2.5 dB
 * vocal clarity shelf (2.6 kHz), bounded adaptive vocal trim (+8.3 dB ceiling),
 * consistent broadcast speech compression, and a -1.5 dBFS brickwall peak limiter
 * while leaving hardware AEC/NS/AGC intact.
 */
export class AdaptiveSpeechLevelProcessor
  implements TrackProcessor<Track.Kind.Audio, AudioProcessorOptions>
{
  name = 'connect-adaptive-speech-leveler';
  processedTrack?: MediaStreamTrack;

  private audioContext: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private highPassFilter: BiquadFilterNode | null = null;
  private presenceFilter: BiquadFilterNode | null = null;
  private trimGainNode: GainNode | null = null;
  private compressorNode: DynamicsCompressorNode | null = null;
  private limiterNode: DynamicsCompressorNode | null = null;
  private destinationNode: MediaStreamAudioDestinationNode | null = null;
  private targetGain = 1.0;

  async init(opts: AudioProcessorOptions): Promise<void> {
    this.buildGraph(opts);
  }

  async restart(opts: AudioProcessorOptions): Promise<void> {
    this.teardownNodes();
    this.buildGraph(opts);
  }

  async destroy(): Promise<void> {
    this.teardownNodes();
  }

  setTargetGain(nextGain: number): void {
    const clamped = Math.min(
      ADAPTIVE_MIC_GAIN_MAX,
      Math.max(ADAPTIVE_MIC_GAIN_MIN, Number.isFinite(nextGain) ? nextGain : 1.0)
    );
    this.targetGain = clamped;
    if (this.trimGainNode && this.audioContext) {
      try {
        this.trimGainNode.gain.setTargetAtTime(clamped, this.audioContext.currentTime, 0.08);
      } catch {
        this.trimGainNode.gain.value = clamped;
      }
    }
  }

  getTargetGain(): number {
    return this.targetGain;
  }

  private buildGraph(opts: AudioProcessorOptions): void {
    const ctx = opts.audioContext;
    this.audioContext = ctx;

    const inputStream = new MediaStream([opts.track]);
    const source = ctx.createMediaStreamSource(inputStream);

    const highPass = ctx.createBiquadFilter();
    highPass.type = 'highpass';
    highPass.frequency.value = 85;
    highPass.Q.value = 0.707;

    // Gentle vocal presence lift (+2.5 dB @ 2.6 kHz) improves speech intelligibility on phone speakers
    const presence = ctx.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.value = 2600;
    presence.Q.value = 0.9;
    presence.gain.value = 2.5;

    const trimGain = ctx.createGain();
    trimGain.gain.value = this.targetGain;

    // Consistent broadcast speech compression narrows soft-to-loud word variations cleanly
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -24;
    compressor.knee.value = 12;
    compressor.ratio.value = 4.5;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.14;

    // Soft brickwall safety limiter (-1.5 dBFS ceiling) prevents harsh distortion
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -1.5;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.05;

    const destination = ctx.createMediaStreamDestination();

    source.connect(highPass);
    highPass.connect(presence);
    presence.connect(trimGain);
    trimGain.connect(compressor);
    compressor.connect(limiter);
    limiter.connect(destination);

    this.sourceNode = source;
    this.highPassFilter = highPass;
    this.presenceFilter = presence;
    this.trimGainNode = trimGain;
    this.compressorNode = compressor;
    this.limiterNode = limiter;
    this.destinationNode = destination;
    this.processedTrack = destination.stream.getAudioTracks()[0];
  }

  private teardownNodes(): void {
    try {
      this.sourceNode?.disconnect();
    } catch {
      // Ignore
    }
    try {
      this.highPassFilter?.disconnect();
    } catch {
      // Ignore
    }
    try {
      this.presenceFilter?.disconnect();
    } catch {
      // Ignore
    }
    try {
      this.trimGainNode?.disconnect();
    } catch {
      // Ignore
    }
    try {
      this.compressorNode?.disconnect();
    } catch {
      // Ignore
    }
    try {
      this.limiterNode?.disconnect();
    } catch {
      // Ignore
    }
    try {
      this.processedTrack?.stop();
    } catch {
      // Ignore
    }
    this.sourceNode = null;
    this.highPassFilter = null;
    this.presenceFilter = null;
    this.trimGainNode = null;
    this.compressorNode = null;
    this.limiterNode = null;
    this.destinationNode = null;
    this.processedTrack = undefined;
  }
}

export interface RemoteSpeakerEnergySample {
  identity: string;
  avgRms: number;
  dbfs: number;
  isMuted: boolean;
}

export interface RemoteSpeakerLevelBalanceResult {
  multipliers: Record<string, number>;
  variationDb: number;
  hasWideVariation: boolean;
  hasLowVolumeSpeaker: boolean;
}

/**
 * Normalizes wide loudness variation across remote speakers without breaking
 * Android VOICE_COMMUNICATION acoustic echo cancellation:
 *  - Normal / quiet voices always play at full 1.0 (100%)
 *  - Abnormally booming speakers (> ceilingRms) are gently trimmed [0.62, 1.0]
 *  - Flags wide speaker-to-speaker spread (>= 10 dB) or faint input (<-34 dBFS)
 */
export function computeRemoteSpeakerLevelBalance(
  samples: RemoteSpeakerEnergySample[]
): RemoteSpeakerLevelBalanceResult {
  const multipliers: Record<string, number> = {};
  const active = samples.filter((s) => !s.isMuted && Number.isFinite(s.avgRms) && s.avgRms >= 0.002);

  for (const s of samples) {
    multipliers[s.identity] = 1.0;
  }

  if (active.length === 0) {
    return {
      multipliers,
      variationDb: 0,
      hasWideVariation: false,
      hasLowVolumeSpeaker: false,
    };
  }

  const dbfsList = active.map((s) => s.dbfs);
  const minDb = Math.min(...dbfsList);
  const maxDb = Math.max(...dbfsList);
  const variationDb = Math.max(0, Math.round(maxDb - minDb));
  const minActiveRms = Math.min(...active.map((s) => s.avgRms));
  // Reference comfortable upper ceiling (~-18.4 dBFS / scaled above softest active talker)
  const ceilingRms = Math.min(0.16, Math.max(0.1, minActiveRms * 2.2));

  for (const s of active) {
    if (s.avgRms > ceilingRms && s.avgRms > 0.11) {
      const trimmed = Math.max(0.62, Math.min(1.0, ceilingRms / s.avgRms));
      multipliers[s.identity] = Math.round(trimmed * 100) / 100;
    }
  }

  return {
    multipliers,
    variationDb,
    hasWideVariation: active.length >= 2 && variationDb >= 10,
    hasLowVolumeSpeaker: active.some((s) => s.dbfs < -34),
  };
}

/**
 * Decide whether a local MediaStreamTrack 'ended' event warrants switching the room
 * into Hold Mode vs safely attempting microphone track recovery first.
 * Prevents Bluetooth headset switches, brief Android audio route transitions,
 * or screen sharing from falsely muting incoming remote voices.
 */
export function shouldTriggerHoldOnTrackEnd(params: {
  intentionalMute: boolean;
  alreadyOnHold: boolean;
  externalAppLaunchActive: boolean;
  screenSharingActive: boolean;
  recentDeviceChange: boolean;
  priorRestartAttempted: boolean;
  pageHidden?: boolean;
}): 'ignore' | 'attempt_track_recovery' | 'engage_hold' {
  if (params.intentionalMute || params.alreadyOnHold) {
    return 'ignore';
  }
  if (
    params.externalAppLaunchActive ||
    params.screenSharingActive ||
    params.recentDeviceChange ||
    params.pageHidden ||
    !params.priorRestartAttempted
  ) {
    return 'attempt_track_recovery';
  }
  return 'engage_hold';
}

/**
 * Detect silent media stalls where a remote participant is subscribed & unmuted
 * (and actively speaking or present), yet 0 RTP audio packets arrived in the delta window.
 */
export function detectZeroPacketMediaStall(params: {
  audioMuted: boolean;
  hasSubscribedAudioTrack: boolean;
  isSpeaking: boolean;
  delta: ReceiverAudioDeltaMetrics | null;
}): boolean {
  if (params.audioMuted || !params.hasSubscribedAudioTrack || !params.delta) {
    return false;
  }
  return params.isSpeaking && params.delta.deltaPacketsReceived === 0;
}

export interface RemoteAudioIssueSummary {
  hasIssue: boolean;
  label: string;
  affectedNames: string[];
  primaryOrigin: AudioProblemOrigin;
}

/**
 * Aggregate per-participant audio diagnostics into a single discreet, actionable room hint.
 */
export function summarizeRemoteAudioIssues(
  diags: Record<string, ParticipantAudioDiagnostics>
): RemoteAudioIssueSummary {
  const entries = Object.values(diags).filter(
    (d) => d.tier === 'Poor' || d.tier === 'Reconnecting'
  );
  if (entries.length === 0) {
    return {
      hasIssue: false,
      label: '',
      affectedNames: [],
      primaryOrigin: 'none',
    };
  }

  const affectedNames = entries.map((d) => d.identity);
  const first = entries[0];
  let causeText = 'poor network conditions';
  if (first.origin === 'sender') {
    causeText = 'weak microphone input';
  } else if (first.origin === 'playback' || first.origin === 'receiver') {
    causeText = 'local playback problems';
  }

  const who =
    affectedNames.length === 1
      ? affectedNames[0]
      : `${affectedNames[0]} +${affectedNames.length - 1} other`;

  return {
    hasIssue: true,
    label: `Audio notice for ${who}: ${causeText}.`,
    affectedNames,
    primaryOrigin: first.origin,
  };
}

