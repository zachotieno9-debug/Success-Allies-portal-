import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type MouseEvent } from 'react';
import {
  ConnectionQuality,
  ConnectionState,
  LocalAudioTrack,
  LocalVideoTrack,
  RemoteAudioTrack,
  Room,
  RoomEvent,
  Track,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
} from 'livekit-client';
import {
  Activity,
  AlertTriangle,
  Camera,
  Captions,
  CheckCircle2,
  CircleDot,
  Clock,
  Copy,
  Film,
  Hand,
  Headphones,
  Lock,
  MessageSquare,
  Mic,
  MicOff,
  MonitorUp,
  Pause,
  PauseCircle,
  PhoneOff,
  Play,
  PlayCircle,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Smile,
  Sparkles,
  Square,
  SwitchCamera,
  UserCheck,
  UserMinus,
  Users,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  Wifi,
  X,
} from 'lucide-react';
import type {
  ConnectChatMessageRecord,
  ConnectConsentDecision,
  ConnectConsentRecord,
  ConnectMeetingRecord,
  ConnectParticipantRecord,
  DirectoryMember,
  UserAccount,
} from '../../types/portal';
import {
  buildAllyMemberAudioAssistUri,
  buildAllyMemberPipUri,
  buildAllyMemberPresentUri,
  observeExternalAppLaunch,
  openAllyMemberPresentationBridge,
} from '../../lib/companionApps';
import {
  AdaptiveSpeechLevelProcessor,
  AudioRecoveryGuard,
  classifyLocalAudioHealth,
  classifyMicSignal,
  classifyRemoteParticipantAudio,
  clampSafeVolume,
  computeEffectivePlaybackVolume,
  computeReceiverStatsDelta,
  computeSafeAdaptiveMicGain,
  computeSenderStatsDelta,
  CONNECT_AUDIO_CAPTURE_DEFAULTS,
  CONNECT_AUDIO_PUBLISH_DEFAULTS,
  CONNECT_VIDEO_CAPTURE_DEFAULTS,
  deduplicateRemoteAudioTracks,
  detectZeroPacketMediaStall,
  isAllyMemberCompanionForUser,
  MASTER_VOLUME_STORAGE_KEY,
  parseParticipantMetadata,
  PREFERRED_MIC_STORAGE_KEY,
  PREFERRED_SPEAKER_STORAGE_KEY,
  readStoredAudioPreference,
  readStoredNumberPreference,
  readStoredParticipantVolumes,
  resolveNextMicOwnership,
  saveStoredAudioPreference,
  saveStoredParticipantVolumes,
  shouldTriggerHoldOnTrackEnd,
  summarizeRemoteAudioIssues,
  toReceiverSnapshot,
  toSenderSnapshot,
  type AudioQualityTier,
  type LocalAudioDiagnostics,
  type MicLevelSample,
  type MicOwnershipState,
  type ParticipantAudioDiagnostics,
  type ReceiverAudioSnapshot,
  type SenderAudioSnapshot,
} from '../../lib/connectAudioEngine';
import {
  computeConnectMeetingCountdown,
  CONNECT_QUICK_REACTIONS,
  detectBrowserScreenShareSupport,
  evaluateConnectMeetingActivationGate,
  evaluateRecordingConsentGate,
  setConnectMeetingKeepAlive,
  type ConnectFloatingReaction,
  type ConnectTranscriptSegment,
} from '../../lib/connectHelpers';
import {
  executeConnectControlApi,
  fetchLiveKitRoomTokenApi,
  leaveConnectMeetingApi,
  notifySecretaryConnectMinutesReady,
  recordConnectAttendanceJoin,
  recordConnectAttendanceLeave,
  sendConnectChatMessage,
  startConnectRecordingApi,
  stopConnectRecordingApi,
  upsertConnectConsent,
  upsertConnectParticipantState,
} from '../../lib/connectService';
import {
  isWithinExternalAppLaunchWindow,
  markExternalAppLaunchWindow,
} from '../../lib/portalService';

interface ConnectLiveRoomProps {
  meeting: ConnectMeetingRecord;
  currentUser: UserAccount;
  directory?: DirectoryMember[];
  participants: ConnectParticipantRecord[];
  consents: ConnectConsentRecord[];
  chatMessages: ConnectChatMessageRecord[];
  onLeaveRoom: (opts?: { expired?: boolean }) => void;
  onOpenSavaMinutes: (meeting: ConnectMeetingRecord, capturedTranscript?: string) => void;
}

interface RemoteAudioDescriptor {
  track: RemoteTrack;
  trackSid: string;
  participantIdentity: string;
  source: Track.Source;
}

interface RemoteTileState {
  identity: string;
  name: string;
  role: string;
  companionApp?: string;
  cameraTrack: RemoteTrack | null;
  screenTrack: RemoteTrack | null;
  audioTracks: RemoteTrack[];
  audioMuted: boolean;
  videoMuted: boolean;
  isSpeaking: boolean;
  quality: ConnectionQuality;
}

interface SyncedPresentationState {
  active: boolean;
  presenterUid: string;
  presenterName: string;
  title: string;
  playing: boolean;
  url: string;
  mode: 'stream_track' | 'url_sync';
  currentTime: number;
  updatedAtMs: number;
}

interface BrowserSpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: {
    resultIndex: number;
    results: ArrayLike<{
      isFinal: boolean;
      0: { transcript: string };
    }>;
  }) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function RemoteVideoCanvas({
  track,
  className = '',
  muted = false,
}: {
  track: RemoteTrack | LocalVideoTrack | null;
  className?: string;
  muted?: boolean;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || !track) return;
    track.attach(el);
    return () => {
      track.detach(el);
    };
  }, [track]);

  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted={muted}
      className={`w-full h-full object-cover bg-[#0D1610] ${className}`}
    />
  );
}

let sharedConnectAudioCtx: AudioContext | null = null;

function getSharedConnectAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  try {
    // Prefer native hardware sample rate first so 16kHz Bluetooth HFP and 44.1kHz/48kHz
    // Android outputs do not suffer forced software resampling glitches.
    if (!sharedConnectAudioCtx || sharedConnectAudioCtx.state === 'closed') {
      sharedConnectAudioCtx = new AudioCtx({ latencyHint: 'interactive' });
    }
    return sharedConnectAudioCtx;
  } catch {
    try {
      if (!sharedConnectAudioCtx || sharedConnectAudioCtx.state === 'closed') {
        sharedConnectAudioCtx = new AudioCtx();
      }
      return sharedConnectAudioCtx;
    } catch {
      return null;
    }
  }
}

/**
 * Stable Direct Remote Audio Renderer:
 * - Attaches LiveKit's remote audio track directly to a real <audio> element
 *   (avoiding MediaStreamDestinationNode which silences Android Chrome/Safari).
 * - Uses refs for callbacks so parent 1-second timer updates NEVER detach/re-attach tracks.
 * - Enforces safe [0, 1] effective volume (master * participant) without recreating the element.
 */
function RemoteAudioElement({
  track,
  participantIdentity,
  sinkId,
  muted,
  volume,
  onPlaybackBlocked,
  onRegisterElement,
}: {
  track: RemoteTrack;
  participantIdentity: string;
  sinkId: string;
  muted: boolean;
  volume: number;
  onPlaybackBlocked?: () => void;
  onRegisterElement?: (trackKey: string, el: HTMLAudioElement | null) => void;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const blockedCbRef = useRef(onPlaybackBlocked);
  const registerCbRef = useRef(onRegisterElement);
  const mutedRef = useRef(muted);
  const volumeRef = useRef(volume);
  const sinkIdRef = useRef(sinkId);
  const prevSinkIdRef = useRef('');

  useEffect(() => {
    blockedCbRef.current = onPlaybackBlocked;
  }, [onPlaybackBlocked]);

  useEffect(() => {
    registerCbRef.current = onRegisterElement;
  }, [onRegisterElement]);

  useEffect(() => {
    mutedRef.current = muted;
    volumeRef.current = volume;
  }, [muted, volume]);

  useEffect(() => {
    sinkIdRef.current = sinkId;
  }, [sinkId]);

  // 1. Attach & detach ONLY when the underlying LiveKit RemoteTrack changes
  useEffect(() => {
    const el = audioRef.current as
      | (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> })
      | null;
    if (!el) return;

    const trackKey = track.sid || track.mediaStreamTrack?.id || participantIdentity;
    track.attach(el);
    el.setAttribute('playsinline', 'true');
    el.muted = mutedRef.current;
    el.volume = mutedRef.current ? 0 : clampSafeVolume(volumeRef.current, 0.9);
    registerCbRef.current?.(trackKey, el);

    if (sinkIdRef.current && typeof el.setSinkId === 'function') {
      void el.setSinkId(sinkIdRef.current).catch(() => undefined);
    }

    if (!mutedRef.current) {
      const playPromise = el.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          blockedCbRef.current?.();
        });
      }
    }

    const handleTrackUnmute = () => {
      if (!mutedRef.current) {
        void el.play().catch(() => {
          blockedCbRef.current?.();
        });
      }
    };
    const mediaTrack = track.mediaStreamTrack;
    mediaTrack?.addEventListener('unmute', handleTrackUnmute);

    return () => {
      mediaTrack?.removeEventListener('unmute', handleTrackUnmute);
      registerCbRef.current?.(trackKey, null);
      track.detach(el);
    };
  }, [participantIdentity, track]);

  // 2. Apply volume & mute updates in-place without touching track attachment
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    const safeVol = clampSafeVolume(volume, 0.9);
    el.muted = muted || safeVol <= 0;
    el.volume = muted ? 0 : safeVol;
    if (!muted && safeVol > 0 && el.paused) {
      void el.play().catch(() => {
        blockedCbRef.current?.();
      });
    }
  }, [muted, volume]);

  // 3. Apply speaker sink routing in-place ONLY when a specific sinkId is chosen or cleared
  useEffect(() => {
    const el = audioRef.current as
      | (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> })
      | null;
    if (!el || typeof el.setSinkId !== 'function') {
      prevSinkIdRef.current = sinkId;
      return;
    }
    if (!sinkId && !prevSinkIdRef.current) {
      return;
    }
    prevSinkIdRef.current = sinkId;
    void el.setSinkId(sinkId || 'default').catch(() => undefined);
  }, [sinkId]);

  return (
    <audio
      ref={audioRef}
      data-connect-remote-audio="1"
      data-connect-participant={participantIdentity}
      data-connect-track-sid={track.sid || ''}
      autoPlay
      playsInline
    />
  );
}

function tierDisplayStyle(tier: AudioQualityTier): { text: AudioQualityTier; color: string; dot: string } {
  switch (tier) {
    case 'Excellent':
      return { text: 'Excellent', color: 'text-emerald-400', dot: 'bg-emerald-400' };
    case 'Good':
      return { text: 'Good', color: 'text-emerald-300', dot: 'bg-emerald-300' };
    case 'Poor':
      return { text: 'Poor', color: 'text-amber-400', dot: 'bg-amber-400' };
    case 'Reconnecting':
      return { text: 'Reconnecting', color: 'text-red-400', dot: 'bg-red-400' };
  }
}

function qualityToTier(q: ConnectionQuality): AudioQualityTier {
  switch (q) {
    case ConnectionQuality.Excellent:
      return 'Excellent';
    case ConnectionQuality.Poor:
      return 'Poor';
    case ConnectionQuality.Lost:
      return 'Reconnecting';
    case ConnectionQuality.Good:
    default:
      return 'Good';
  }
}

export function ConnectLiveRoom({
  meeting,
  currentUser,
  directory = [],
  participants,
  consents,
  chatMessages,
  onLeaveRoom,
  onOpenSavaMinutes,
}: ConnectLiveRoomProps) {
  const isChairOrAdmin = currentUser.role === 'chairperson' || currentUser.role === 'admin';
  const isSecretary = currentUser.role === 'secretary';
  const canModerate = isChairOrAdmin;
  const canRecordMeeting = isChairOrAdmin || (isSecretary && meeting.secretaryCanRecord !== false);

  const [selectedMicId, setSelectedMicId] = useState<string>(() =>
    readStoredAudioPreference(PREFERRED_MIC_STORAGE_KEY, '')
  );
  const [selectedSinkId, setSelectedSinkId] = useState<string>(() =>
    readStoredAudioPreference(PREFERRED_SPEAKER_STORAGE_KEY, '')
  );
  const [masterVolume, setMasterVolume] = useState<number>(() =>
    readStoredNumberPreference(MASTER_VOLUME_STORAGE_KEY, 0.9)
  );
  const [participantVolumes, setParticipantVolumes] = useState<Record<string, number>>(() =>
    readStoredParticipantVolumes()
  );
  const [participantLocalMutes, setParticipantLocalMutes] = useState<Record<string, boolean>>({});
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);

  const [room] = useState(() => {
    const initialMicId = readStoredAudioPreference(PREFERRED_MIC_STORAGE_KEY, '');
    const initialSinkId = readStoredAudioPreference(PREFERRED_SPEAKER_STORAGE_KEY, '');
    return new Room({
      adaptiveStream: true,
      dynacast: true,
      audioCaptureDefaults: {
        ...CONNECT_AUDIO_CAPTURE_DEFAULTS,
        ...(initialMicId ? { deviceId: initialMicId } : {}),
      },
      videoCaptureDefaults: CONNECT_VIDEO_CAPTURE_DEFAULTS,
      publishDefaults: CONNECT_AUDIO_PUBLISH_DEFAULTS,
      ...(initialSinkId ? { audioOutput: { deviceId: initialSinkId } } : {}),
      reconnectPolicy: {
        nextRetryDelayInMs: (ctx) => {
          if (ctx.retryCount > 15) return null;
          return Math.min(10_000, 1000 * (ctx.retryCount + 1));
        },
      },
    });
  });

  // Consent & Entry State
  const myExistingConsent = consents.find(
    (c) => c.meetingId === meeting.meetingId && c.memberUid === currentUser.uid
  );
  const [consentConfirmed, setConsentConfirmed] = useState<boolean>(() =>
    Boolean(myExistingConsent && myExistingConsent.recordingConsent !== 'pending')
  );
  const [recChoice, setRecChoice] = useState<ConnectConsentDecision>(
    myExistingConsent?.recordingConsent || 'granted'
  );
  const [aiChoice, setAiChoice] = useState<ConnectConsentDecision>(
    myExistingConsent?.aiTranscriptionConsent || 'granted'
  );
  const [joinAudioOnly, setJoinAudioOnly] = useState(false);

  // Room Connection & Media State
  const [connState, setConnState] = useState<ConnectionState>(ConnectionState.Disconnected);
  const [waitingAdmission, setWaitingAdmission] = useState(false);
  const [roomError, setRoomError] = useState('');
  const [statusNotice, setStatusNotice] = useState('');
  const [audioPlaybackBlocked, setAudioPlaybackBlocked] = useState(false);
  const [showAllyMemberSharePrompt, setShowAllyMemberSharePrompt] = useState(false);
  const [allyMemberLaunchStatus, setAllyMemberLaunchStatus] = useState('');
  const [audioAssistBusy, setAudioAssistBusy] = useState(false);
  const [audioAssistStatus, setAudioAssistStatus] = useState('');
  const [pipLaunchBusy, setPipLaunchBusy] = useState(false);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [screenOn, setScreenOn] = useState(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [localCameraTrack, setLocalCameraTrack] = useState<LocalVideoTrack | null>(null);
  const [canScreenShare, setCanScreenShare] = useState(false);
  const [remoteTiles, setRemoteTiles] = useState<RemoteTileState[]>([]);
  const [remoteAudioDescriptors, setRemoteAudioDescriptors] = useState<RemoteAudioDescriptor[]>([]);
  const [localQuality, setLocalQuality] = useState<ConnectionQuality>(ConnectionQuality.Good);
  const [audioTrackRevision, setAudioTrackRevision] = useState(0);

  // Adaptive Audio Diagnostics, Self-Test & AllyMember Ownership State
  const [localAudioDiag, setLocalAudioDiag] = useState<LocalAudioDiagnostics>(() => ({
    tier: 'Good',
    origin: 'none',
    reason: 'Initializing adaptive audio monitor...',
    outgoingBitrateKbps: 0,
    packetLossPct: 0,
    jitterMs: 0,
    rttMs: 0,
    micLevel: classifyMicSignal(0, 0),
    consecutiveWeakSamples: 0,
    consecutiveSilentSamples: 0,
    consecutiveClippedSamples: 0,
    updatedAtMs: Date.now(),
  }));
  const [participantAudioDiag, setParticipantAudioDiag] = useState<
    Record<string, ParticipantAudioDiagnostics>
  >({});
  const [micOwnership, setMicOwnership] = useState<MicOwnershipState>({
    owner: 'browser',
    companionIdentity: null,
    companionConnected: false,
    lastChangedAtMs: Date.now(),
    reason: 'Browser meeting tab holds authoritative microphone ownership.',
  });
  const [speakerTestPlaying, setSpeakerTestPlaying] = useState(false);
  const [micSelfTestState, setMicSelfTestState] = useState<'idle' | 'recording' | 'playing'>('idle');
  const [micSelfTestMessage, setMicSelfTestMessage] = useState('');

  const mountedAudioElementsRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const prevSenderStatsRef = useRef<SenderAudioSnapshot | null>(null);
  const prevReceiverStatsRef = useRef<Map<string, ReceiverAudioSnapshot>>(new Map());
  const recoveryGuardRef = useRef(new AudioRecoveryGuard());
  const micLevelRef = useRef<MicLevelSample>(classifyMicSignal(0, 0));
  const micCountersRef = useRef({ weak: 0, silent: 0, clipped: 0 });
  const micOwnershipRef = useRef<MicOwnershipState>(micOwnership);
  const screenOnRef = useRef(false);
  const participantLocalMutesRef = useRef<Record<string, boolean>>(participantLocalMutes);
  const audioPlaybackBlockedRef = useRef(audioPlaybackBlocked);
  const lastDeviceChangeAtRef = useRef(0);
  const micRestartAttemptedRef = useRef(false);
  const latestSenderLossRef = useRef(0);
  const adaptiveGainRef = useRef(1.0);
  const speechProcessorRef = useRef<AdaptiveSpeechLevelProcessor | null>(null);
  const processedMediaTrackIdRef = useRef('');
  const zeroPacketStallCountRef = useRef<Map<string, number>>(new Map());
  const videoBitrateThrottledRef = useRef(false);
  const micOnRef = useRef(micOn);

  // Hold / Resume & Phone Call Interruption Protection
  const [localHold, setLocalHold] = useState(false);
  const [holdReason, setHoldReason] = useState<'manual' | 'phone_call' | ''>('');
  const [heldParticipants, setHeldParticipants] = useState<Record<string, { held: boolean; name: string; reason: string }>>({});
  const localHoldRef = useRef(false);
  const intentionalMicMuteRef = useRef(false);
  const wasMicOnBeforeHoldRef = useRef(true);
  const wasCamOnBeforeHoldRef = useRef(false);

  // Google Meet-style Reactions & Raised Hand
  const [localHandRaised, setLocalHandRaised] = useState(false);
  const [raisedHands, setRaisedHands] = useState<Record<string, { name: string; raisedAtMs: number }>>({});
  const [floatingReactions, setFloatingReactions] = useState<ConnectFloatingReaction[]>([]);
  const [showReactionTray, setShowReactionTray] = useState(false);

  // 1-Hour Meeting Countdown Timer (ticks every second, blinks <= 10 min left)
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Live Browser Captions for SAVA Minutes
  const [captionsActive, setCaptionsActive] = useState(false);
  const [transcriptSegments, setTranscriptSegments] = useState<ConnectTranscriptSegment[]>([]);
  const speechRecognitionRef = useRef<BrowserSpeechRecognitionInstance | null>(null);

  // Drawers & Modals
  const [drawerTab, setDrawerTab] = useState<
    'none' | 'chat' | 'participants' | 'present' | 'controls'
  >('none');
  const [chatInput, setChatInput] = useState('');
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const prevRoomMessagesCountRef = useRef(chatMessages.filter((c) => c.meetingId === meeting.meetingId).length);

  // Video Presentation State
  const [localPresentationUrl, setLocalPresentationUrl] = useState('');
  const [localPresentationTitle, setLocalPresentationTitle] = useState('');
  const [sharedPresentationUrlInput, setSharedPresentationUrlInput] = useState('');
  const [syncedPresentation, setSyncedPresentation] = useState<SyncedPresentationState | null>(null);
  const localPresentationVideoRef = useRef<HTMLVideoElement | null>(null);
  const syncedAudienceVideoRef = useRef<HTMLVideoElement | null>(null);
  const publishedPresentationTracksRef = useRef<{
    video?: LocalVideoTrack;
    audio?: LocalAudioTrack;
  }>({});

  const joinedSuccessfullyRef = useRef(false);
  const explicitLeavingRef = useRef(false);
  const currentUserRef = useRef(currentUser);
  const engageHoldModeRef = useRef<((reason: 'manual' | 'phone_call') => Promise<void>) | null>(
    null
  );
  const handleToggleMicRef = useRef<(() => Promise<void>) | null>(null);
  const [failedAvatarUids, setFailedAvatarUids] = useState<Record<string, boolean>>({});
  const [pipActive, setPipActive] = useState(false);
  const pipWindowRef = useRef<Window | null>(null);
  const screenShareSupport = useMemo(() => detectBrowserScreenShareSupport(), []);

  const avatarByUid = useMemo(() => {
    const map = new Map<string, string>();
    const isSafeAvatarUrl = (raw?: string): string => {
      const cleaned = typeof raw === 'string' ? raw.trim() : '';
      return /^https?:\/\/.+/i.test(cleaned) ? cleaned : '';
    };
    for (const member of directory) {
      const safe = isSafeAvatarUrl(member.profilePictureUrl);
      if (safe) map.set(member.uid, safe);
    }
    const selfSafe = isSafeAvatarUrl(currentUser.profilePictureUrl);
    if (selfSafe) map.set(currentUser.uid, selfSafe);
    return map;
  }, [currentUser.profilePictureUrl, currentUser.uid, directory]);

  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  useEffect(() => {
    localHoldRef.current = localHold;
  }, [localHold]);

  useEffect(() => {
    micOwnershipRef.current = micOwnership;
  }, [micOwnership]);

  useEffect(() => {
    screenOnRef.current = screenOn;
  }, [screenOn]);

  useEffect(() => {
    participantLocalMutesRef.current = participantLocalMutes;
  }, [participantLocalMutes]);

  useEffect(() => {
    audioPlaybackBlockedRef.current = audioPlaybackBlocked;
  }, [audioPlaybackBlocked]);

  useEffect(() => {
    micOnRef.current = micOn;
  }, [micOn]);

  // Keep authenticated portal alive while in meeting room/waiting room/reconnecting
  // (including SignalReconnecting) so screen-off never locks the user out of the call.
  useEffect(() => {
    const keepAlive =
      waitingAdmission ||
      connState === ConnectionState.Connecting ||
      connState === ConnectionState.Connected ||
      connState === ConnectionState.Reconnecting ||
      connState === ConnectionState.SignalReconnecting;
    setConnectMeetingKeepAlive(keepAlive);
    return () => {
      setConnectMeetingKeepAlive(false);
    };
  }, [connState, waitingAdmission]);

  // 1-second timer tick for 1-hour meeting countdown
  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const countdown = useMemo(
    () =>
      computeConnectMeetingCountdown({
        scheduledDate: meeting.scheduledDate,
        startTime: meeting.startTime,
        expectedDurationMinutes: meeting.expectedDurationMinutes || 60,
        nowMs,
      }),
    [meeting.expectedDurationMinutes, meeting.scheduledDate, meeting.startTime, nowMs]
  );

  // Auto-prune floating reactions older than 4.5s
  useEffect(() => {
    if (floatingReactions.length === 0) return;
    const id = window.setInterval(() => {
      const cutoff = Date.now() - 4500;
      setFloatingReactions((prev) => prev.filter((r) => r.sentAtMs > cutoff));
    }, 600);
    return () => window.clearInterval(id);
  }, [floatingReactions.length]);

  // Screen WakeLock + MediaSession + Silent Audio Keepalive so Android doesn't drop call when locked
  useEffect(() => {
    if (connState !== ConnectionState.Connected) return;

    let wakeSentinel: { release?: () => Promise<void> } | null = null;
    const requestWakeLock = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: 'screen') => Promise<{ release?: () => Promise<void> }> };
        };
        if (nav.wakeLock && document.visibilityState === 'visible') {
          wakeSentinel = await nav.wakeLock.request('screen');
        }
      } catch {
        // WakeLock optional on older browsers
      }
    };
    void requestWakeLock();

    const handleVisibilityRestore = () => {
      const micPub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
      const localAudio = micPub?.audioTrack as LocalAudioTrack | undefined;

      if (document.visibilityState === 'hidden') {
        // CRITICAL for screen-off / locked phones: Android Chrome suspends AudioContext
        // when hidden, which silences processedTrack. Swap back to the raw hardware
        // microphone track immediately so voice stays live while the screen is locked.
        if (localAudio && speechProcessorRef.current && typeof localAudio.stopProcessor === 'function') {
          void localAudio.stopProcessor().catch(() => undefined);
          speechProcessorRef.current = null;
          processedMediaTrackIdRef.current = '';
        }
        return;
      }

      if (document.visibilityState === 'visible') {
        void requestWakeLock();
        // Recover AudioContext & HTML audio playback cleanly after unlocking screen or switching back
        const ctx = getSharedConnectAudioContext();
        if (ctx && (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted')) {
          void ctx.resume().catch(() => undefined);
        }
        void room
          .startAudio()
          .then(() => {
            if (room.canPlaybackAudio) setAudioPlaybackBlocked(false);
          })
          .catch(() => undefined);
        if (!localHoldRef.current) {
          mountedAudioElementsRef.current.forEach((el) => {
            if (el.paused && el.srcObject) {
              void el.play().catch(() => undefined);
            }
          });
        }
        // Automatically recover mic track if the OS paused/ended it during screen lock
        if (
          micOnRef.current &&
          !localHoldRef.current &&
          !intentionalMicMuteRef.current &&
          micOwnershipRef.current.owner === 'browser' &&
          localAudio
        ) {
          const mt = localAudio.mediaStreamTrack;
          if ((!mt || mt.readyState === 'ended' || mt.muted) &&
              recoveryGuardRef.current.canAttempt('mic_restart_on_unlock', { cooldownMs: 5_000, maxPerWindow: 4 })) {
            recoveryGuardRef.current.recordAttempt('mic_restart_on_unlock');
            processedMediaTrackIdRef.current = '';
            void localAudio
              .restartTrack({
                ...CONNECT_AUDIO_CAPTURE_DEFAULTS,
                ...(selectedMicId ? { deviceId: selectedMicId } : {}),
              })
              .then(() => {
                setAudioTrackRevision((r) => r + 1);
              })
              .catch(() => undefined);
          } else {
            // Trigger processor re-attachment when returning to foreground
            setAudioTrackRevision((r) => r + 1);
          }
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityRestore);

    // Register MediaSession so mobile OS treats meeting as active audio call
    // and supports background/lock-screen audio controls without accidental mute on screen-lock.
    try {
      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: meeting.title,
          artist: 'Success Allies Connect',
          album: `${meeting.scheduledDate} · ${meeting.startTime} EAT`,
        });
        navigator.mediaSession.playbackState = localHoldRef.current ? 'paused' : 'playing';
        navigator.mediaSession.setActionHandler('pause', () => {
          // Do NOT mute an active speaker when Android auto-fires media pause on screen lock
          if (document.visibilityState === 'hidden') return;
          if (handleToggleMicRef.current && micOnRef.current) {
            void handleToggleMicRef.current();
          }
        });
        navigator.mediaSession.setActionHandler('play', () => {
          void room.startAudio().catch(() => undefined);
          if (!localHoldRef.current) {
            mountedAudioElementsRef.current.forEach((el) => {
              if (el.paused && el.srcObject) {
                void el.play().catch(() => undefined);
              }
            });
          }
          if (handleToggleMicRef.current && !micOnRef.current && !localHoldRef.current) {
            void handleToggleMicRef.current();
          }
        });
        try {
          (
            navigator.mediaSession as MediaSession & {
              setActionHandler: (action: string, handler: (() => void) | null) => void;
            }
          ).setActionHandler('togglemicrophone', () => {
            if (handleToggleMicRef.current) void handleToggleMicRef.current();
          });
        } catch {
          // togglemicrophone not supported on older browsers
        }
      }
    } catch {
      // Optional API
    }

    // Avoid routing a continuous OscillatorNode into ctx.destination, which triggers
    // STREAM_MUSIC vs VOICE_COMMUNICATION mixing conflicts and AEC ducking on Android Chrome.
    // Instead, observe AudioContext state changes passively and resume cleanly when permitted.
    const keepAliveCtx = getSharedConnectAudioContext();
    if (keepAliveCtx) {
      keepAliveCtx.onstatechange = () => {
        const stateStr = keepAliveCtx.state as string;
        if (stateStr === 'running') {
          if (room.canPlaybackAudio) setAudioPlaybackBlocked(false);
          return;
        }
        if (
          (stateStr === 'interrupted' || stateStr === 'suspended') &&
          !localHoldRef.current &&
          document.visibilityState === 'visible'
        ) {
          void keepAliveCtx.resume().catch(() => {
            setAudioPlaybackBlocked(true);
            setStatusNotice(
              'Audio was briefly interrupted by your device. Tap "Enable Audio" to restore incoming voices.'
            );
          });
        }
      };
    }

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityRestore);
      if (keepAliveCtx && keepAliveCtx.onstatechange) {
        keepAliveCtx.onstatechange = null;
      }
      if (wakeSentinel?.release) {
        void wakeSentinel.release().catch(() => undefined);
      }
    };
  }, [connState, meeting.scheduledDate, meeting.startTime, meeting.title, room, selectedMicId]);

  useEffect(() => {
    try {
      if (connState === ConnectionState.Connected && 'mediaSession' in navigator) {
        navigator.mediaSession.playbackState = localHold ? 'paused' : 'playing';
      }
    } catch {
      // Optional API
    }
  }, [connState, localHold]);

  const publishRoomPacket = useCallback(
    async (payloadObj: Record<string, unknown>) => {
      if (room.state !== ConnectionState.Connected) return;
      const bytes = new TextEncoder().encode(JSON.stringify(payloadObj));
      await room.localParticipant.publishData(bytes, { reliable: true }).catch(() => undefined);
    },
    [room]
  );

  const engageHoldMode = useCallback(
    async (reason: 'manual' | 'phone_call') => {
      if (localHoldRef.current) return;
      localHoldRef.current = true;
      wasMicOnBeforeHoldRef.current = micOn;
      wasCamOnBeforeHoldRef.current = camOn;
      setLocalHold(true);
      setHoldReason(reason);

      try {
        intentionalMicMuteRef.current = true;
        await room.localParticipant.setMicrophoneEnabled(false);
        setMicOn(false);
      } catch {
        // Ignore
      } finally {
        window.setTimeout(() => {
          intentionalMicMuteRef.current = false;
        }, 400);
      }

      if (camOn) {
        await room.localParticipant.setCameraEnabled(false).catch(() => undefined);
        setCamOn(false);
        setLocalCameraTrack(null);
      }

      await publishRoomPacket({
        type: 'hold_state',
        senderUid: currentUser.uid,
        senderName: currentUser.displayName,
        held: true,
        reason,
      });

      setStatusNotice(
        reason === 'phone_call'
          ? 'Phone call or audio interruption detected — meeting automatically placed On Hold so you stay in the room. Tap Resume Meeting when ready.'
          : 'Meeting placed On Hold. Your mic is muted and room audio is paused until you tap Resume Meeting.'
      );
    },
    [camOn, currentUser.displayName, currentUser.uid, micOn, publishRoomPacket, room]
  );

  useEffect(() => {
    engageHoldModeRef.current = engageHoldMode;
  }, [engageHoldMode]);

  const resumeFromHoldMode = useCallback(async () => {
    localHoldRef.current = false;
    setLocalHold(false);
    setHoldReason('');
    setStatusNotice('');

    try {
      const ctx = getSharedConnectAudioContext();
      if (ctx && ctx.state === 'suspended') {
        await ctx.resume();
      }
      await room.startAudio();
    } catch {
      // Ignore audio resume warnings
    }

    if (wasMicOnBeforeHoldRef.current) {
      try {
        await room.localParticipant.setMicrophoneEnabled(
          true,
          {
            ...CONNECT_AUDIO_CAPTURE_DEFAULTS,
            ...(selectedMicId ? { deviceId: selectedMicId } : {}),
          },
          CONNECT_AUDIO_PUBLISH_DEFAULTS
        );
        setMicOn(true);
      } catch {
        setStatusNotice('Microphone could not be auto-resumed. Tap Unmute if needed.');
      }
    }
    if (wasCamOnBeforeHoldRef.current) {
      try {
        await room.localParticipant.setCameraEnabled(true, { facingMode });
        setCamOn(true);
        const camPub = room.localParticipant.getTrackPublication(Track.Source.Camera);
        setLocalCameraTrack((camPub?.videoTrack as LocalVideoTrack) || null);
      } catch {
        // Stay audio-only if camera fails
      }
    }

    await publishRoomPacket({
      type: 'hold_state',
      senderUid: currentUser.uid,
      senderName: currentUser.displayName,
      held: false,
      reason: '',
    });
  }, [currentUser.displayName, currentUser.uid, facingMode, publishRoomPacket, room]);

  // Monitor unexpected mic track termination (OS phone call vs Bluetooth/audio-route shift).
  // Attempt safe track recovery on first drop or Bluetooth/screen-share events so incoming
  // participants are never silenced unless a sustained phone-call interruption persists.
  useEffect(() => {
    if (connState !== ConnectionState.Connected) return;
    const micPub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
    const localAudio = micPub?.audioTrack as LocalAudioTrack | undefined;
    const mediaTrack = localAudio?.mediaStreamTrack;
    if (!mediaTrack || !localAudio) return;

    let mutedCheckTimer: number | null = null;

    const attemptSafeMicRestart = async () => {
      micRestartAttemptedRef.current = true;
      processedMediaTrackIdRef.current = '';
      await localAudio
        .restartTrack({
          ...CONNECT_AUDIO_CAPTURE_DEFAULTS,
          ...(selectedMicId ? { deviceId: selectedMicId } : {}),
        })
        .then(() => {
          setAudioTrackRevision((r) => r + 1);
        })
        .catch(() => undefined);
    };

    const handleOsTrackEnd = () => {
      const recentDeviceChange = Date.now() - lastDeviceChangeAtRef.current < 8_000;
      const decision = shouldTriggerHoldOnTrackEnd({
        intentionalMute: intentionalMicMuteRef.current,
        alreadyOnHold: localHoldRef.current,
        externalAppLaunchActive: isWithinExternalAppLaunchWindow(),
        screenSharingActive: screenOnRef.current,
        recentDeviceChange,
        priorRestartAttempted: micRestartAttemptedRef.current,
        pageHidden: document.visibilityState === 'hidden',
      });

      if (decision === 'ignore') return;
      if (decision === 'attempt_track_recovery') {
        if (recoveryGuardRef.current.canAttempt('mic_restart_on_end', { cooldownMs: 8_000, maxPerWindow: 3 })) {
          recoveryGuardRef.current.recordAttempt('mic_restart_on_end');
          void attemptSafeMicRestart();
        }
        return;
      }
      void engageHoldMode('phone_call');
    };

    const handleOsTrackMute = () => {
      if (mutedCheckTimer !== null) window.clearTimeout(mutedCheckTimer);
      mutedCheckTimer = window.setTimeout(() => {
        if (
          mediaTrack.muted &&
          !intentionalMicMuteRef.current &&
          !localHoldRef.current &&
          micOwnershipRef.current.owner === 'browser' &&
          recoveryGuardRef.current.canAttempt('mic_restart_on_os_mute', { cooldownMs: 15_000, maxPerWindow: 2 })
        ) {
          recoveryGuardRef.current.recordAttempt('mic_restart_on_os_mute');
          void attemptSafeMicRestart();
        }
      }, 4_500);
    };

    const handleOsTrackUnmute = () => {
      micRestartAttemptedRef.current = false;
      if (mutedCheckTimer !== null) {
        window.clearTimeout(mutedCheckTimer);
        mutedCheckTimer = null;
      }
    };

    mediaTrack.addEventListener('ended', handleOsTrackEnd);
    mediaTrack.addEventListener('mute', handleOsTrackMute);
    mediaTrack.addEventListener('unmute', handleOsTrackUnmute);
    return () => {
      if (mutedCheckTimer !== null) window.clearTimeout(mutedCheckTimer);
      mediaTrack.removeEventListener('ended', handleOsTrackEnd);
      mediaTrack.removeEventListener('mute', handleOsTrackMute);
      mediaTrack.removeEventListener('unmute', handleOsTrackUnmute);
    };
  }, [connState, engageHoldMode, micOn, room, selectedMicId]);

  const registerAudioElement = useCallback((trackKey: string, el: HTMLAudioElement | null) => {
    if (el) {
      mountedAudioElementsRef.current.set(trackKey, el);
    } else {
      mountedAudioElementsRef.current.delete(trackKey);
    }
  }, []);

  const handlePlaybackBlockedCb = useCallback(() => {
    setAudioPlaybackBlocked(true);
  }, []);

  const refreshRemoteTiles = useCallback(() => {
    const tiles: RemoteTileState[] = [];
    const rawAudioPubs: Array<{
      identity: string;
      parentUid?: string;
      companionApp?: string;
      source: Track.Source;
      trackSid: string;
      mediaTrackId?: string;
      isMuted: boolean;
      track: RemoteTrack;
    }> = [];

    room.remoteParticipants.forEach((p: RemoteParticipant) => {
      const meta = parseParticipantMetadata(p.metadata);
      const role = meta.role || 'member';

      let cameraTrack: RemoteTrack | null = null;
      let screenTrack: RemoteTrack | null = null;
      const audioTracks: RemoteTrack[] = [];
      let audioMuted = true;
      let videoMuted = true;

      p.trackPublications.forEach((pub: RemoteTrackPublication) => {
        if (pub.kind === Track.Kind.Video) {
          if (pub.source === Track.Source.ScreenShare) {
            if (pub.track) screenTrack = pub.track;
          } else if (pub.track && !pub.isMuted) {
            cameraTrack = pub.track;
            videoMuted = false;
          }
        } else if (pub.kind === Track.Kind.Audio) {
          if (!pub.isMuted) audioMuted = false;
          if (pub.track) {
            audioTracks.push(pub.track);
            rawAudioPubs.push({
              identity: p.identity,
              parentUid: meta.parentUid,
              companionApp: meta.companionApp,
              source: pub.source,
              trackSid: pub.trackSid || pub.track.sid || `${p.identity}_${pub.source}`,
              mediaTrackId: pub.track.mediaStreamTrack?.id,
              isMuted: pub.isMuted,
              track: pub.track,
            });
          }
        }
      });

      // Enforce single authoritative mic owner if own AllyMember companion publishes mic audio
      if (isAllyMemberCompanionForUser(p.identity, p.metadata, currentUserRef.current.uid)) {
        const companionHasMic = audioTracks.some(
          (t) => t.source === Track.Source.Microphone
        );
        if (companionHasMic && !audioMuted && micOwnershipRef.current.owner !== 'ally_member') {
          setMicOwnership(
            resolveNextMicOwnership(micOwnershipRef.current, {
              type: 'companion_claimed_mic',
              companionIdentity: p.identity,
            })
          );
          if (room.localParticipant.isMicrophoneEnabled) {
            intentionalMicMuteRef.current = true;
            void room.localParticipant
              .setMicrophoneEnabled(false)
              .then(() => setMicOn(false))
              .catch(() => undefined)
              .finally(() => {
                window.setTimeout(() => {
                  intentionalMicMuteRef.current = false;
                }, 400);
              });
          }
        } else if (
          !companionHasMic &&
          screenTrack &&
          (micOwnershipRef.current.owner !== 'browser' ||
            !micOwnershipRef.current.companionConnected ||
            micOwnershipRef.current.companionIdentity !== p.identity)
        ) {
          setMicOwnership((prev) =>
            resolveNextMicOwnership(prev, {
              type: 'companion_screenshare_only',
              companionIdentity: p.identity,
            })
          );
        }
      }

      tiles.push({
        identity: p.identity,
        name: p.name || 'Success Allies Member',
        role,
        companionApp: meta.companionApp,
        cameraTrack,
        screenTrack,
        audioTracks,
        audioMuted,
        videoMuted,
        isSpeaking: p.isSpeaking,
        quality: p.connectionQuality,
      });
    });

    const dedupedAudio = deduplicateRemoteAudioTracks(rawAudioPubs).map((item) => ({
      track: item.track,
      trackSid: item.trackSid,
      participantIdentity: item.identity,
      source: item.source,
    }));

    setRemoteAudioDescriptors(dedupedAudio);
    setRemoteTiles(tiles);
  }, [room]);

  // Enumerate microphone + speaker audio devices and keep in sync on Bluetooth/headset changes
  const refreshAudioDeviceLists = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices.filter((d) => d.kind === 'audioinput' && d.deviceId);
      const outputs = devices.filter((d) => d.kind === 'audiooutput' && d.deviceId);
      setAudioInputs(inputs);
      setAudioOutputs(outputs);

      setSelectedMicId((prev) => {
        if (prev && !inputs.some((d) => d.deviceId === prev)) {
          saveStoredAudioPreference(PREFERRED_MIC_STORAGE_KEY, '');
          return '';
        }
        return prev;
      });
      setSelectedSinkId((prev) => {
        if (prev && !outputs.some((d) => d.deviceId === prev)) {
          saveStoredAudioPreference(PREFERRED_SPEAKER_STORAGE_KEY, '');
          return '';
        }
        return prev;
      });
    } catch {
      // Ignore enumerateDevices failures on restricted browsers
    }
  }, []);

  useEffect(() => {
    void refreshAudioDeviceLists();
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.addEventListener) return;
    const handleDeviceChange = () => {
      lastDeviceChangeAtRef.current = Date.now();
      void refreshAudioDeviceLists();
    };
    navigator.mediaDevices.addEventListener('devicechange', handleDeviceChange);
    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', handleDeviceChange);
    };
  }, [refreshAudioDeviceLists]);

  const handleSelectMicDevice = useCallback(
    async (deviceId: string) => {
      setSelectedMicId(deviceId);
      saveStoredAudioPreference(PREFERRED_MIC_STORAGE_KEY, deviceId);
      if (connState === ConnectionState.Connected) {
        try {
          await room.switchActiveDevice('audioinput', deviceId || 'default');
          const micPub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
          const localAudio = micPub?.audioTrack as LocalAudioTrack | undefined;
          await localAudio?.applyConstraints({
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          });
          processedMediaTrackIdRef.current = '';
          setAudioTrackRevision((r) => r + 1);
          setStatusNotice('Microphone switched successfully.');
        } catch {
          setStatusNotice('Could not switch microphone on this device.');
        }
      }
    },
    [connState, room]
  );

  const handleSelectSpeakerDevice = useCallback(
    async (deviceId: string) => {
      setSelectedSinkId(deviceId);
      saveStoredAudioPreference(PREFERRED_SPEAKER_STORAGE_KEY, deviceId);
      if (connState === ConnectionState.Connected) {
        try {
          await room.switchActiveDevice('audiooutput', deviceId || 'default');
        } catch {
          // Some Android browsers route speakers via OS Bluetooth/media control instead of setSinkId
        }
      }
    },
    [connState, room]
  );

  // Passive Web Audio AnalyserNode + Bounded Adaptive Speech Level Processor
  // (never routes audio back to ctx.destination, avoiding echo & Android ducking)
  useEffect(() => {
    if (connState !== ConnectionState.Connected || !micOn || localHold) {
      micLevelRef.current = classifyMicSignal(0, 0);
      adaptiveGainRef.current = 1.0;
      speechProcessorRef.current?.setTargetGain(1.0);
      return;
    }
    const micPub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
    const localAudio = micPub?.audioTrack as LocalAudioTrack | undefined;
    const mediaTrack = localAudio?.mediaStreamTrack;
    const ctx = getSharedConnectAudioContext();
    if (!mediaTrack || !localAudio || !ctx) return;

    let cancelled = false;
    let sourceNode: MediaStreamAudioSourceNode | null = null;
    let analyser: AnalyserNode | null = null;
    let timerId: number | null = null;

    // Attach bounded speech leveler (+6 dB ceiling, peak limiter) ONLY while visible
    // so locked-screen / backgrounded Android Chrome keeps publishing the raw hardware mic track.
    if (
      document.visibilityState === 'visible' &&
      processedMediaTrackIdRef.current !== mediaTrack.id &&
      ctx.state !== 'closed' &&
      typeof localAudio.setAudioContext === 'function' &&
      typeof localAudio.setProcessor === 'function'
    ) {
      void (async () => {
        try {
          if (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted') {
            await ctx.resume().catch(() => undefined);
          }
          if (cancelled || ctx.state === 'closed') return;
          if (speechProcessorRef.current) {
            await localAudio.stopProcessor().catch(() => undefined);
            speechProcessorRef.current = null;
          }
          await localAudio.setAudioContext(ctx);
          const proc = new AdaptiveSpeechLevelProcessor();
          proc.setTargetGain(adaptiveGainRef.current);
          await localAudio.setProcessor(proc);
          if (cancelled) {
            await localAudio.stopProcessor().catch(() => undefined);
            return;
          }
          processedMediaTrackIdRef.current = mediaTrack.id;
          speechProcessorRef.current = proc;
        } catch {
          // Safe fallback: raw WebRTC audio track stays published without disruption
          speechProcessorRef.current = null;
        }
      })();
    }

    try {
      const stream = new MediaStream([mediaTrack]);
      sourceNode = ctx.createMediaStreamSource(stream);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      sourceNode.connect(analyser);
      const buffer = new Float32Array(analyser.fftSize);

      timerId = window.setInterval(() => {
        if (!analyser) return;
        analyser.getFloatTimeDomainData(buffer);
        let sumSq = 0;
        let peak = 0;
        for (let i = 0; i < buffer.length; i += 1) {
          const abs = Math.abs(buffer[i]);
          if (abs > peak) peak = abs;
          sumSq += buffer[i] * buffer[i];
        }
        const rms = Math.sqrt(sumSq / buffer.length);
        const sample = classifyMicSignal(rms, peak);
        micLevelRef.current = sample;

        if (sample.classification === 'clipped') {
          micCountersRef.current.clipped += 1;
          micCountersRef.current.weak = 0;
          micCountersRef.current.silent = 0;
        } else if (sample.classification === 'weak') {
          micCountersRef.current.weak += 1;
          micCountersRef.current.clipped = 0;
          micCountersRef.current.silent = 0;
        } else if (sample.classification === 'silent') {
          micCountersRef.current.silent += 1;
          micCountersRef.current.clipped = 0;
        } else {
          micCountersRef.current.weak = 0;
          micCountersRef.current.silent = 0;
          micCountersRef.current.clipped = 0;
        }

        const nextGain = computeSafeAdaptiveMicGain({
          currentGain: adaptiveGainRef.current,
          sample,
          consecutiveWeakSamples: micCountersRef.current.weak,
          packetLossPct: latestSenderLossRef.current,
          micOn: true,
          localHold: false,
          roomState: room.state,
        });
        if (nextGain !== adaptiveGainRef.current) {
          adaptiveGainRef.current = nextGain;
          speechProcessorRef.current?.setTargetGain(nextGain);
        }
      }, 400);
    } catch {
      // Ignore analyser unavailability
    }

    return () => {
      cancelled = true;
      if (timerId !== null) window.clearInterval(timerId);
      try {
        sourceNode?.disconnect();
        analyser?.disconnect();
      } catch {
        // Ignore cleanup errors
      }
    };
  }, [audioTrackRevision, connState, localHold, micOn, room, selectedMicId]);

  // Periodic WebRTC Delta Stats Monitor & Circuit-Breaker Safe Audio Recovery (every 3s)
  useEffect(() => {
    if (connState !== ConnectionState.Connected) return;

    const runDiagnosticsAndRecovery = async () => {
      const nowMs = Date.now();

      // 1. Local Sender Stats + Safe Mic Recovery + Speech Bitrate Priority
      const micPub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
      const localTrack = micPub?.audioTrack as LocalAudioTrack | undefined;
      const mediaTrack = localTrack?.mediaStreamTrack;

      let senderDelta = null;
      if (localTrack && typeof localTrack.getSenderStats === 'function') {
        try {
          const rawSender = await localTrack.getSenderStats();
          if (rawSender) {
            const snap = toSenderSnapshot(rawSender);
            senderDelta = computeSenderStatsDelta(prevSenderStatsRef.current, snap);
            prevSenderStatsRef.current = snap;
          }
        } catch {
          // Ignore transient stats read error
        }
      }

      latestSenderLossRef.current = senderDelta?.packetLossPct ?? 0;

      const micTrackEnded = Boolean(micOn && !localHold && mediaTrack?.readyState === 'ended');
      const micTrackMutedByOs = Boolean(micOn && !localHold && mediaTrack?.muted);

      const nextLocalDiag = classifyLocalAudioHealth({
        roomState: room.state,
        connectionQuality: localQuality,
        micOn,
        localHold,
        micTrackEnded,
        micTrackMutedByOs,
        micLevel: micLevelRef.current,
        consecutiveWeakSamples: micCountersRef.current.weak,
        consecutiveSilentSamples: micCountersRef.current.silent,
        consecutiveClippedSamples: micCountersRef.current.clipped,
        delta: senderDelta,
        nowMs,
      });
      setLocalAudioDiag(nextLocalDiag);

      // Prioritize intelligible voice over video under sustained uplink degradation
      const camPub = room.localParticipant.getTrackPublication(Track.Source.Camera);
      const camSender = (camPub?.videoTrack as LocalVideoTrack & { sender?: RTCRtpSender })?.sender;
      if (camSender && typeof camSender.getParameters === 'function' && typeof camSender.setParameters === 'function') {
        const heavyNetworkStress =
          senderDelta !== null && (senderDelta.packetLossPct >= 6 || senderDelta.rttMs >= 400);
        if (heavyNetworkStress && !videoBitrateThrottledRef.current) {
          try {
            const params = camSender.getParameters();
            if (params.encodings && params.encodings.length > 0) {
              params.encodings[0].maxBitrate = 220_000;
              await camSender.setParameters(params);
              videoBitrateThrottledRef.current = true;
            }
          } catch {
            // Optional browser support
          }
        } else if (
          videoBitrateThrottledRef.current &&
          senderDelta !== null &&
          senderDelta.packetLossPct < 2 &&
          senderDelta.rttMs < 200
        ) {
          try {
            const params = camSender.getParameters();
            if (params.encodings && params.encodings.length > 0) {
              params.encodings[0].maxBitrate = 850_000;
              await camSender.setParameters(params);
              videoBitrateThrottledRef.current = false;
            }
          } catch {
            // Optional browser support
          }
        }
      }

      // Safe local mic recovery (never raises gain due to packet loss!)
      if (
        micOn &&
        !localHold &&
        micOwnershipRef.current.owner === 'browser' &&
        localTrack
      ) {
        if (
          micTrackEnded &&
          recoveryGuardRef.current.canAttempt('local_mic_restart', {
            cooldownMs: 15_000,
            maxPerWindow: 3,
            nowMs,
          })
        ) {
          recoveryGuardRef.current.recordAttempt('local_mic_restart', nowMs);
          processedMediaTrackIdRef.current = '';
          void localTrack
            .restartTrack({
              ...CONNECT_AUDIO_CAPTURE_DEFAULTS,
              ...(selectedMicId ? { deviceId: selectedMicId } : {}),
            })
            .catch(() => undefined);
        } else if (
          nextLocalDiag.origin === 'sender' &&
          micCountersRef.current.weak >= 10 &&
          !speechProcessorRef.current?.processedTrack &&
          senderDelta !== null &&
          senderDelta.packetLossPct < 4 &&
          recoveryGuardRef.current.canAttempt('local_mic_constraints', {
            cooldownMs: 30_000,
            maxPerWindow: 2,
            nowMs,
          })
        ) {
          recoveryGuardRef.current.recordAttempt('local_mic_constraints', nowMs);
          void localTrack
            .applyConstraints({
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            })
            .catch(() => undefined);
        }
      }

      // 2. Remote Receiver Stats + Stalled Stream & Playback Recovery
      const nextRemoteDiag: Record<string, ParticipantAudioDiagnostics> = {};
      for (const participant of room.remoteParticipants.values()) {
        let micRemotePub: RemoteTrackPublication | undefined;
        participant.trackPublications.forEach((pub) => {
          if (pub.kind === Track.Kind.Audio && pub.source === Track.Source.Microphone) {
            micRemotePub = pub;
          } else if (pub.kind === Track.Kind.Audio && !micRemotePub) {
            micRemotePub = pub;
          }
        });

        const remoteTrack = micRemotePub?.audioTrack as RemoteAudioTrack | undefined;
        let receiverDelta = null;
        if (remoteTrack && typeof remoteTrack.getReceiverStats === 'function') {
          try {
            const rawReceiver = await remoteTrack.getReceiverStats();
            if (rawReceiver) {
              const snap = toReceiverSnapshot(rawReceiver);
              const prev = prevReceiverStatsRef.current.get(participant.identity);
              receiverDelta = computeReceiverStatsDelta(prev, snap);
              prevReceiverStatsRef.current.set(participant.identity, snap);
            }
          } catch {
            // Ignore transient receiver stats read error
          }
        }

        const audioMuted = micRemotePub ? micRemotePub.isMuted : true;
        const hasSubscribed = Boolean(micRemotePub?.isSubscribed && remoteTrack);

        // Safe subscription restore if desired audio track dropped subscription
        if (
          micRemotePub &&
          !micRemotePub.isSubscribed &&
          micRemotePub.isDesired !== false &&
          recoveryGuardRef.current.canAttempt(`sub_${participant.identity}`, {
            cooldownMs: 15_000,
            maxPerWindow: 3,
            nowMs,
          })
        ) {
          recoveryGuardRef.current.recordAttempt(`sub_${participant.identity}`, nowMs);
          try {
            micRemotePub.setSubscribed(true);
          } catch {
            // Ignore if server denied
          }
        }

        // Safe zero-packet stall recovery if subscribed track yields 0 RTP packets for >=6s while speaking
        const stalled = detectZeroPacketMediaStall({
          audioMuted,
          hasSubscribedAudioTrack: hasSubscribed,
          isSpeaking: participant.isSpeaking,
          delta: receiverDelta,
        });
        const prevStallCount = zeroPacketStallCountRef.current.get(participant.identity) ?? 0;
        const nextStallCount = stalled ? prevStallCount + 1 : 0;
        zeroPacketStallCountRef.current.set(participant.identity, nextStallCount);

        if (
          micRemotePub &&
          nextStallCount >= 2 &&
          recoveryGuardRef.current.canAttempt(`resub_stall_${participant.identity}`, {
            cooldownMs: 25_000,
            maxPerWindow: 2,
            nowMs,
          })
        ) {
          recoveryGuardRef.current.recordAttempt(`resub_stall_${participant.identity}`, nowMs);
          zeroPacketStallCountRef.current.set(participant.identity, 0);
          try {
            micRemotePub.setSubscribed(false);
            window.setTimeout(() => {
              try {
                micRemotePub?.setSubscribed(true);
              } catch {
                // Ignore
              }
            }, 180);
          } catch {
            // Ignore
          }
        }

        // Check mounted <audio> element health & safely recover paused playback
        let playbackPaused = false;
        if (
          remoteTrack &&
          !localHold &&
          !participantLocalMutesRef.current[participant.identity]
        ) {
          const trackKey = remoteTrack.sid || remoteTrack.mediaStreamTrack?.id || participant.identity;
          const el = mountedAudioElementsRef.current.get(trackKey);
          if (el && el.paused && el.srcObject) {
            playbackPaused = true;
            if (
              recoveryGuardRef.current.canAttempt(`play_${trackKey}`, {
                cooldownMs: 10_000,
                maxPerWindow: 2,
                nowMs,
              })
            ) {
              recoveryGuardRef.current.recordAttempt(`play_${trackKey}`, nowMs);
              void el
                .play()
                .then(() => {
                  if (room.canPlaybackAudio) setAudioPlaybackBlocked(false);
                })
                .catch(() => {
                  setAudioPlaybackBlocked(true);
                });
            }
          }
        }

        nextRemoteDiag[participant.identity] = classifyRemoteParticipantAudio({
          identity: participant.name || participant.identity,
          connectionQuality: participant.connectionQuality,
          roomState: room.state,
          audioMuted,
          hasSubscribedAudioTrack: hasSubscribed,
          isSpeaking: participant.isSpeaking,
          playbackBlockedOrPaused: playbackPaused || audioPlaybackBlockedRef.current,
          delta: receiverDelta,
          nowMs,
        });
      }

      setParticipantAudioDiag(nextRemoteDiag);
    };

    void runDiagnosticsAndRecovery();
    const intervalId = window.setInterval(() => {
      void runDiagnosticsAndRecovery();
    }, 3000);

    return () => window.clearInterval(intervalId);
  }, [connState, localHold, localQuality, micOn, room, selectedMicId]);

  // LiveKit Room Listeners (Media, DataChannel Reactions, Hands, Hold, Captions, Presentations)
  useEffect(() => {
    const handleStateChanged = (state: ConnectionState) => {
      setConnState(state);
      if (state === ConnectionState.Reconnecting) {
        setStatusNotice(
          'Network briefly interrupted — keeping your seat & reconnecting automatically...'
        );
      } else if (state === ConnectionState.Connected) {
        if (!localHoldRef.current) setStatusNotice('');
      }
    };
    const handleTrackChange = () => {
      const camPub = room.localParticipant.getTrackPublication(Track.Source.Camera);
      setLocalCameraTrack((camPub?.videoTrack as LocalVideoTrack) || null);
      setScreenOn(Boolean(room.localParticipant.isScreenShareEnabled));
      refreshRemoteTiles();
    };
    const handleQuality = (q: ConnectionQuality, participant: { identity: string }) => {
      if (participant.identity === room.localParticipant.identity) {
        setLocalQuality(q);
      }
      refreshRemoteTiles();
    };
    const handleData = (payload: Uint8Array) => {
      try {
        const text = new TextDecoder().decode(payload);
        const msg = JSON.parse(text) as {
          type?: string;
          presentation?: SyncedPresentationState;
          id?: string;
          senderUid?: string;
          senderName?: string;
          emoji?: string;
          raised?: boolean;
          targetUid?: string;
          held?: boolean;
          reason?: string;
          segment?: ConnectTranscriptSegment;
        };

        if (msg.type === 'video_presentation_sync' && msg.presentation) {
          setSyncedPresentation(msg.presentation.active ? msg.presentation : null);
          const audienceEl = syncedAudienceVideoRef.current;
          if (audienceEl && msg.presentation.mode === 'url_sync' && msg.presentation.active) {
            if (Math.abs(audienceEl.currentTime - msg.presentation.currentTime) > 1.5) {
              audienceEl.currentTime = msg.presentation.currentTime;
            }
            if (msg.presentation.playing) {
              void audienceEl.play().catch(() => undefined);
            } else {
              audienceEl.pause();
            }
          }
        } else if (msg.type === 'reaction' && msg.emoji && msg.senderUid && msg.senderName) {
          const reactionItem: ConnectFloatingReaction = {
            id: msg.id || `${msg.senderUid}_${Date.now()}`,
            senderUid: msg.senderUid,
            senderName: msg.senderName,
            emoji: msg.emoji,
            sentAtMs: Date.now(),
          };
          setFloatingReactions((prev) => [...prev.slice(-14), reactionItem]);
        } else if (msg.type === 'hand_raise' && msg.senderUid) {
          const uid = msg.senderUid;
          setRaisedHands((prev) => {
            const next = { ...prev };
            if (msg.raised) {
              next[uid] = { name: msg.senderName || 'Member', raisedAtMs: Date.now() };
            } else {
              delete next[uid];
            }
            return next;
          });
        } else if (msg.type === 'lower_hand_order' && msg.targetUid === currentUserRef.current.uid) {
          setLocalHandRaised(false);
          setRaisedHands((prev) => {
            const next = { ...prev };
            delete next[currentUserRef.current.uid];
            return next;
          });
        } else if (msg.type === 'hold_state' && msg.senderUid) {
          const uid = msg.senderUid;
          setHeldParticipants((prev) => {
            const next = { ...prev };
            if (msg.held) {
              next[uid] = {
                held: true,
                name: msg.senderName || 'Member',
                reason: msg.reason || 'manual',
              };
            } else {
              delete next[uid];
            }
            return next;
          });
        } else if (msg.type === 'caption_segment' && msg.segment) {
          const seg = msg.segment;
          setTranscriptSegments((prev) => {
            if (prev.some((item) => item.id === seg.id)) return prev;
            return [...prev.slice(-199), seg];
          });
        } else if (
          msg.type === 'mic_ownership_claim' &&
          (msg as { owner?: string }).owner === 'ally_member' &&
          msg.senderUid === currentUserRef.current.uid
        ) {
          setMicOwnership(
            resolveNextMicOwnership(micOwnershipRef.current, {
              type: 'companion_claimed_mic',
              companionIdentity: `${currentUserRef.current.uid}__allymember`,
            })
          );
          if (room.localParticipant.isMicrophoneEnabled) {
            intentionalMicMuteRef.current = true;
            void room.localParticipant
              .setMicrophoneEnabled(false)
              .then(() => setMicOn(false))
              .catch(() => undefined)
              .finally(() => {
                window.setTimeout(() => {
                  intentionalMicMuteRef.current = false;
                }, 400);
              });
          }
        }
      } catch {
        // Ignore malformed data packets
      }
    };
    const handleParticipantDisconnected = (p: RemoteParticipant) => {
      prevReceiverStatsRef.current.delete(p.identity);
      if (isAllyMemberCompanionForUser(p.identity, p.metadata, currentUserRef.current.uid)) {
        setMicOwnership((prev) =>
          resolveNextMicOwnership(prev, {
            type: 'companion_disconnected',
            companionIdentity: p.identity,
          })
        );
      }
      refreshRemoteTiles();
    };
    const handleAudioPlaybackStatus = () => {
      setAudioPlaybackBlocked(!room.canPlaybackAudio);
    };
    const handleDisconnected = () => {
      setConnState(ConnectionState.Disconnected);
      if (joinedSuccessfullyRef.current) {
        joinedSuccessfullyRef.current = false;
        const userSnapshot = currentUserRef.current;
        void recordConnectAttendanceLeave({
          meetingId: meeting.meetingId,
          user: userSnapshot,
        }).catch(() => undefined);
        void upsertConnectParticipantState({
          meetingId: meeting.meetingId,
          user: userSnapshot,
          isConnected: false,
          audioEnabled: false,
          videoEnabled: false,
          screenSharing: false,
          waitingAdmission: false,
          admitted: true,
        }).catch(() => undefined);
        if (!explicitLeavingRef.current) {
          void leaveConnectMeetingApi(meeting.meetingId, true).catch(() => undefined);
        }
      }
    };
    const handlePageHide = (event: PageTransitionEvent) => {
      // Do NOT end or leave the meeting when mobile OS freezes/backgrounds the tab on screen lock
      if (event.persisted) return;
      if (joinedSuccessfullyRef.current && !explicitLeavingRef.current) {
        void leaveConnectMeetingApi(meeting.meetingId, true).catch(() => undefined);
      }
    };

    room.on(RoomEvent.ConnectionStateChanged, handleStateChanged);
    room.on(RoomEvent.AudioPlaybackStatusChanged, handleAudioPlaybackStatus);
    room.on(RoomEvent.ParticipantConnected, refreshRemoteTiles);
    room.on(RoomEvent.ParticipantDisconnected, handleParticipantDisconnected);
    room.on(RoomEvent.TrackSubscribed, handleTrackChange);
    room.on(RoomEvent.TrackUnsubscribed, handleTrackChange);
    room.on(RoomEvent.TrackMuted, handleTrackChange);
    room.on(RoomEvent.TrackUnmuted, handleTrackChange);
    room.on(RoomEvent.LocalTrackPublished, handleTrackChange);
    room.on(RoomEvent.LocalTrackUnpublished, handleTrackChange);
    room.on(RoomEvent.ActiveSpeakersChanged, refreshRemoteTiles);
    room.on(RoomEvent.ConnectionQualityChanged, handleQuality);
    room.on(RoomEvent.DataReceived, handleData);
    room.on(RoomEvent.Disconnected, handleDisconnected);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      room.off(RoomEvent.ConnectionStateChanged, handleStateChanged);
      room.off(RoomEvent.AudioPlaybackStatusChanged, handleAudioPlaybackStatus);
      room.off(RoomEvent.ParticipantConnected, refreshRemoteTiles);
      room.off(RoomEvent.ParticipantDisconnected, handleParticipantDisconnected);
      room.off(RoomEvent.TrackSubscribed, handleTrackChange);
      room.off(RoomEvent.TrackUnsubscribed, handleTrackChange);
      room.off(RoomEvent.TrackMuted, handleTrackChange);
      room.off(RoomEvent.TrackUnmuted, handleTrackChange);
      room.off(RoomEvent.LocalTrackPublished, handleTrackChange);
      room.off(RoomEvent.LocalTrackUnpublished, handleTrackChange);
      room.off(RoomEvent.ActiveSpeakersChanged, refreshRemoteTiles);
      room.off(RoomEvent.ConnectionQualityChanged, handleQuality);
      room.off(RoomEvent.DataReceived, handleData);
      room.off(RoomEvent.Disconnected, handleDisconnected);
      void room.disconnect();
    };
  }, [meeting.meetingId, refreshRemoteTiles, room]);

  // Cleanup speech recognition on unmount
  useEffect(() => {
    return () => {
      try {
        speechRecognitionRef.current?.stop();
      } catch {
        // Ignore
      }
    };
  }, []);

  // Heartbeat Attendance Accumulation every 45s while connected
  useEffect(() => {
    if (connState !== ConnectionState.Connected) return;
    const timer = window.setInterval(() => {
      void recordConnectAttendanceJoin({ meeting, user: currentUser }).catch(() => undefined);
    }, 45_000);
    return () => window.clearInterval(timer);
  }, [connState, currentUser, meeting]);

  // Connect to LiveKit room after consent gate
  const connectToRoom = useCallback(
    async (audioOnly: boolean) => {
      const gate = evaluateConnectMeetingActivationGate(meeting, Date.now());
      if (!gate.isOpen) {
        setConnState(ConnectionState.Disconnected);
        setRoomError(gate.reason);
        return;
      }
      setRoomError('');
      setWaitingAdmission(false);
      setConnState(ConnectionState.Connecting);

      // Unlock browser audio playback synchronously inside the Join tap gesture
      // BEFORE awaiting Firestore consent or LiveKit token fetches so mobile Safari/Chrome
      // do not block incoming meeting voices.
      try {
        const ctx = getSharedConnectAudioContext();
        if (ctx && ctx.state === 'suspended') {
          void ctx.resume().catch(() => undefined);
        }
        void room.startAudio().catch(() => undefined);
      } catch {
        // Fallback banner handles strict autoplay policies after connect
      }

      try {
        await upsertConnectConsent({
          meetingId: meeting.meetingId,
          user: currentUser,
          recordingConsent: recChoice,
          aiTranscriptionConsent: aiChoice,
        });

        if (meeting.recordingActive && recChoice !== 'granted') {
          setConnState(ConnectionState.Disconnected);
          setRoomError(
            'This meeting is currently being recorded. Because you declined recording consent, you cannot join until the Chairperson stops recording or you grant consent.'
          );
          return;
        }

        const tokenRes = await fetchLiveKitRoomTokenApi(meeting.meetingId);
        if (!tokenRes?.token || !tokenRes?.wsUrl) {
          throw new Error(
            'Unable to get a live meeting room token. Confirm VITE_CONNECT_API_BASE points to your live Render backend and LiveKit keys are configured.'
          );
        }
        setCanScreenShare(Boolean(tokenRes.permissions?.canScreenShare));

        if (meeting.status === 'scheduled' && (isChairOrAdmin || isSecretary)) {
          void executeConnectControlApi({
            meetingId: meeting.meetingId,
            action: 'set_live',
          }).catch(() => undefined);
        }

        explicitLeavingRef.current = false;
        await room.connect(tokenRes.wsUrl, tokenRes.token, { autoSubscribe: true });
        joinedSuccessfullyRef.current = true;
        try {
          const ctx = getSharedConnectAudioContext();
          if (ctx && ctx.state === 'suspended') {
            await ctx.resume();
          }
          await room.startAudio();
          setAudioPlaybackBlocked(!room.canPlaybackAudio);
        } catch {
          setAudioPlaybackBlocked(true);
        }

        let micReady = false;
        try {
          await room.localParticipant.setMicrophoneEnabled(
            true,
            {
              ...CONNECT_AUDIO_CAPTURE_DEFAULTS,
              ...(selectedMicId ? { deviceId: selectedMicId } : {}),
            },
            CONNECT_AUDIO_PUBLISH_DEFAULTS
          );
          micReady = Boolean(room.localParticipant.isMicrophoneEnabled);
          setMicOn(micReady);
          processedMediaTrackIdRef.current = '';
          setAudioTrackRevision((r) => r + 1);
          void refreshAudioDeviceLists();
          if (!micReady) {
            setStatusNotice('Microphone could not start. Tap Unmute and allow microphone permission in your browser.');
          }
        } catch {
          setMicOn(false);
          setStatusNotice('Microphone access was blocked by the browser. Check browser mic permissions.');
        }

        let camReady = false;
        if (!audioOnly) {
          try {
            await room.localParticipant.setCameraEnabled(true, { facingMode });
            camReady = true;
            setCamOn(true);
            const camPub = room.localParticipant.getTrackPublication(Track.Source.Camera);
            setLocalCameraTrack((camPub?.videoTrack as LocalVideoTrack) || null);
          } catch {
            setCamOn(false);
            setStatusNotice('Joined in Audio-Only mode (camera unavailable or permission blocked).');
          }
        } else {
          setCamOn(false);
        }

        await Promise.all([
          upsertConnectParticipantState({
            meetingId: meeting.meetingId,
            user: currentUser,
            isConnected: true,
            audioEnabled: micReady,
            videoEnabled: camReady,
            screenSharing: false,
            waitingAdmission: false,
            admitted: true,
          }),
          recordConnectAttendanceJoin({ meeting, user: currentUser }),
        ]);

        refreshRemoteTiles();
      } catch (err: unknown) {
        setConnState(ConnectionState.Disconnected);
        const e = err as Error & { waitingAdmission?: boolean };
        if (e.waitingAdmission) {
          setWaitingAdmission(true);
          await upsertConnectParticipantState({
            meetingId: meeting.meetingId,
            user: currentUser,
            isConnected: false,
            audioEnabled: false,
            videoEnabled: false,
            screenSharing: false,
            waitingAdmission: true,
            admitted: false,
          }).catch(() => undefined);
          return;
        }
        setRoomError(e.message || 'Unable to connect to the live meeting room.');
      }
    },
    [
      aiChoice,
      currentUser,
      facingMode,
      isChairOrAdmin,
      isSecretary,
      meeting,
      recChoice,
      refreshAudioDeviceLists,
      refreshRemoteTiles,
      room,
      selectedMicId,
    ]
  );

  // Auto-retry connection once Chairperson admits a waiting member
  useEffect(() => {
    if (!waitingAdmission) return;
    const isNowAdmitted =
      meeting.admittedUids?.includes(currentUser.uid) || meeting.admissionMode === 'approved_members';
    if (isNowAdmitted) {
      setWaitingAdmission(false);
      void connectToRoom(joinAudioOnly);
    }
  }, [
    connectToRoom,
    currentUser.uid,
    joinAudioOnly,
    meeting.admissionMode,
    meeting.admittedUids,
    waitingAdmission,
  ]);

  const handleEnableRoomAudio = useCallback(async () => {
    try {
      const ctx = getSharedConnectAudioContext();
      if (ctx && (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted')) {
        await ctx.resume().catch(() => undefined);
      }
      await room.startAudio();
      const els = document.querySelectorAll('audio[data-connect-remote-audio="1"]');
      for (const node of Array.from(els)) {
        const audio = node as HTMLAudioElement;
        const identity = audio.getAttribute('data-connect-participant') || '';
        const locallyMuted = Boolean(identity && participantLocalMutesRef.current[identity]);
        if (!localHoldRef.current && !locallyMuted && audio.volume > 0) {
          audio.muted = false;
          await audio.play().catch(() => undefined);
        }
      }
      setAudioPlaybackBlocked(false);
    } catch {
      setAudioPlaybackBlocked(true);
      setStatusNotice('Tap "Enable Audio" again or check that your phone volume is turned up.');
    }
  }, [room]);

  const handleReclaimBrowserMic = useCallback(async () => {
    try {
      await publishRoomPacket({
        type: 'mic_ownership_release',
        senderUid: currentUser.uid,
        owner: 'browser',
      });
      setMicOwnership((prev) =>
        resolveNextMicOwnership(prev, { type: 'browser_reclaimed_mic' })
      );
      await room.localParticipant.setMicrophoneEnabled(
        true,
        {
          ...CONNECT_AUDIO_CAPTURE_DEFAULTS,
          ...(selectedMicId ? { deviceId: selectedMicId } : {}),
        },
        CONNECT_AUDIO_PUBLISH_DEFAULTS
      );
      setMicOn(Boolean(room.localParticipant.isMicrophoneEnabled));
      processedMediaTrackIdRef.current = '';
      setAudioTrackRevision((r) => r + 1);
      setStatusNotice('Microphone returned to browser meeting tab.');
    } catch {
      setStatusNotice('Could not reclaim microphone. Tap Unmute to retry.');
    }
  }, [currentUser.uid, publishRoomPacket, room, selectedMicId]);

  const handlePlaySpeakerTestTone = useCallback(async () => {
    if (speakerTestPlaying) return;
    setSpeakerTestPlaying(true);
    try {
      const ctx = getSharedConnectAudioContext();
      if (!ctx) {
        setStatusNotice('Web Audio test tone unavailable on this browser.');
        setSpeakerTestPlaying(false);
        return;
      }
      if (ctx.state === 'suspended') await ctx.resume();

      const dest = ctx.createMediaStreamDestination();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      const now = ctx.currentTime;
      osc.frequency.setValueAtTime(440, now);
      osc.frequency.setValueAtTime(660, now + 0.18);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.16 * clampSafeVolume(masterVolume, 0.9), now + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      osc.connect(gain);
      gain.connect(dest);

      const testAudio = new Audio() as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
      testAudio.srcObject = dest.stream;
      testAudio.volume = clampSafeVolume(masterVolume, 0.9);
      if (selectedSinkId && typeof testAudio.setSinkId === 'function') {
        await testAudio.setSinkId(selectedSinkId).catch(() => undefined);
      }
      await testAudio.play();
      osc.start(now);
      osc.stop(now + 0.46);
      window.setTimeout(() => {
        try {
          osc.disconnect();
          gain.disconnect();
          testAudio.pause();
          testAudio.srcObject = null;
        } catch {
          // Ignore
        }
        setSpeakerTestPlaying(false);
      }, 520);
    } catch {
      setSpeakerTestPlaying(false);
      setStatusNotice('Speaker test blocked by browser — tap "Enable Audio" first.');
    }
  }, [masterVolume, selectedSinkId, speakerTestPlaying]);

  const handleRunMicLoopbackTest = useCallback(async () => {
    if (micSelfTestState !== 'idle') return;
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setMicSelfTestMessage('Local mic recording test is unavailable on this browser — use the live mic bar above.');
      return;
    }
    setMicSelfTestState('recording');
    setMicSelfTestMessage('Speak normally for 2.5 seconds...');
    try {
      const micPub = room.localParticipant.getTrackPublication(Track.Source.Microphone);
      const existingTrack = micPub?.audioTrack?.mediaStreamTrack;
      let tempStream: MediaStream | null = null;
      const testStream =
        existingTrack && existingTrack.readyState === 'live'
          ? new MediaStream([existingTrack])
          : (tempStream = await navigator.mediaDevices.getUserMedia({
              audio: {
                ...CONNECT_AUDIO_CAPTURE_DEFAULTS,
                ...(selectedMicId ? { deviceId: selectedMicId } : {}),
              },
            }));

      const chunks: BlobPart[] = [];
      const recorder = new MediaRecorder(testStream);
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = () => {
        if (tempStream) tempStream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        const url = URL.createObjectURL(blob);
        const playback = new Audio(url) as HTMLAudioElement & {
          setSinkId?: (id: string) => Promise<void>;
        };
        playback.volume = clampSafeVolume(masterVolume, 0.9);
        if (selectedSinkId && typeof playback.setSinkId === 'function') {
          void playback.setSinkId(selectedSinkId).catch(() => undefined);
        }
        setMicSelfTestState('playing');
        setMicSelfTestMessage('Playing back your microphone test locally...');
        playback.onended = () => {
          URL.revokeObjectURL(url);
          setMicSelfTestState('idle');
          setMicSelfTestMessage('Mic test complete. If voice was faint, move closer or pick another mic.');
        };
        void playback.play().catch(() => {
          URL.revokeObjectURL(url);
          setMicSelfTestState('idle');
          setMicSelfTestMessage('Playback blocked — tap Enable Audio and try again.');
        });
      };
      recorder.start();
      window.setTimeout(() => {
        if (recorder.state !== 'inactive') recorder.stop();
      }, 2500);
    } catch {
      setMicSelfTestState('idle');
      setMicSelfTestMessage('Could not access microphone for self-test.');
    }
  }, [masterVolume, micSelfTestState, room, selectedMicId, selectedSinkId]);

  const handleToggleMic = async () => {
    if (localHold) {
      await resumeFromHoldMode();
      return;
    }
    if (micOwnership.owner === 'ally_member') {
      await handleReclaimBrowserMic();
      return;
    }
    const next = !micOn;
    try {
      if (next) {
        void handleEnableRoomAudio();
      }
      intentionalMicMuteRef.current = !next;
      await room.localParticipant.setMicrophoneEnabled(
        next,
        next
          ? {
              ...CONNECT_AUDIO_CAPTURE_DEFAULTS,
              ...(selectedMicId ? { deviceId: selectedMicId } : {}),
            }
          : undefined,
        next ? CONNECT_AUDIO_PUBLISH_DEFAULTS : undefined
      );
      setMicOn(next);
      if (next) {
        processedMediaTrackIdRef.current = '';
        setAudioTrackRevision((r) => r + 1);
      }
      void upsertConnectParticipantState({
        meetingId: meeting.meetingId,
        user: currentUser,
        isConnected: true,
        audioEnabled: next,
        videoEnabled: camOn,
        screenSharing: screenOn,
        waitingAdmission: false,
        admitted: true,
      }).catch(() => undefined);
    } catch {
      setStatusNotice('Could not toggle microphone. Verify Android/browser microphone permission.');
    } finally {
      window.setTimeout(() => {
        intentionalMicMuteRef.current = false;
      }, 400);
    }
  };

  useEffect(() => {
    handleToggleMicRef.current = handleToggleMic;
  });

  const handleToggleCam = async () => {
    const next = !camOn;
    try {
      await room.localParticipant.setCameraEnabled(next, next ? { facingMode } : undefined);
      setCamOn(next);
      const camPub = room.localParticipant.getTrackPublication(Track.Source.Camera);
      setLocalCameraTrack(next ? ((camPub?.videoTrack as LocalVideoTrack) || null) : null);
      void upsertConnectParticipantState({
        meetingId: meeting.meetingId,
        user: currentUser,
        isConnected: true,
        audioEnabled: micOn,
        videoEnabled: next,
        screenSharing: screenOn,
        waitingAdmission: false,
        admitted: true,
      }).catch(() => undefined);
    } catch {
      setStatusNotice('Camera unavailable. Continuing in Audio-Only mode.');
    }
  };

  const handleSwitchCamera = async () => {
    const nextFacing = facingMode === 'user' ? 'environment' : 'user';
    setFacingMode(nextFacing);
    if (!camOn) return;
    try {
      await room.localParticipant.setCameraEnabled(false);
      await room.localParticipant.setCameraEnabled(true, { facingMode: nextFacing });
      const camPub = room.localParticipant.getTrackPublication(Track.Source.Camera);
      setLocalCameraTrack((camPub?.videoTrack as LocalVideoTrack) || null);
    } catch {
      setStatusNotice('Rear/front camera switching is not supported on this device.');
    }
  };

  const allyMemberPresentUri = useMemo(
    () =>
      buildAllyMemberPresentUri({
        meetingId: meeting.meetingId,
        meetingTitle: meeting.title,
        joinUrl: meeting.joinUrl,
        roomName: meeting.roomName || meeting.meetingId,
        memberUid: currentUser.uid,
        memberName: currentUser.displayName,
        role: currentUser.role,
        mode: 'screenshare',
      }),
    [
      currentUser.displayName,
      currentUser.role,
      currentUser.uid,
      meeting.joinUrl,
      meeting.meetingId,
      meeting.roomName,
      meeting.title,
    ]
  );

  const audioAssistUri = useMemo(
    () =>
      buildAllyMemberAudioAssistUri({
        meetingId: meeting.meetingId,
        meetingTitle: meeting.title,
        roomName: meeting.roomName || meeting.meetingId,
        joinUrl: meeting.joinUrl,
        memberUid: currentUser.uid,
        memberName: currentUser.displayName,
        role: currentUser.role,
        micOwner: 'browser',
      }),
    [
      currentUser.displayName,
      currentUser.role,
      currentUser.uid,
      meeting.joinUrl,
      meeting.meetingId,
      meeting.roomName,
      meeting.title,
    ]
  );

  const activePresenterTile = useMemo(() => {
    const screenSharer = remoteTiles.find((t) => Boolean(t.screenTrack));
    if (screenSharer) return screenSharer;
    const speaker = remoteTiles.find((t) => t.isSpeaking);
    if (speaker) return speaker;
    return remoteTiles[0] || null;
  }, [remoteTiles]);

  const allyMemberPipUri = useMemo(
    () =>
      buildAllyMemberPipUri({
        roomId: meeting.meetingId,
        uid: currentUser.uid,
        role: currentUser.role,
        name: currentUser.displayName,
        presenterName: (activePresenterTile?.name || meeting.createdByName || currentUser.displayName)
          .replace(/\s*\(AllyMember\)\s*$/i, '')
          .trim(),
        presenterRole: activePresenterTile?.role || meeting.createdByRole || currentUser.role,
        joinUrl: meeting.joinUrl,
        meetingTitle: meeting.title,
        audioEnabled: micOn && !localHold,
      }),
    [
      activePresenterTile?.name,
      activePresenterTile?.role,
      currentUser.displayName,
      currentUser.role,
      currentUser.uid,
      localHold,
      meeting.createdByName,
      meeting.createdByRole,
      meeting.joinUrl,
      meeting.meetingId,
      meeting.title,
      micOn,
    ]
  );

  const handleOpenAllyMemberPip = useCallback(
    (e: MouseEvent<HTMLAnchorElement>) => {
      if (pipLaunchBusy) {
        e.preventDefault();
        return;
      }
      markExternalAppLaunchWindow(120_000);
      let settled = false;
      const pendingTimer = window.setTimeout(() => {
        if (!settled) {
          setPipLaunchBusy(true);
          setAudioAssistStatus('Checking AllyMember floating PiP response...');
        }
      }, 180);
      void observeExternalAppLaunch(1600)
        .then((launched) => {
          settled = true;
          window.clearTimeout(pendingTimer);
          if (launched) {
            setAudioAssistStatus(
              'AllyMember floating PiP triggered — tap Maximize in the bubble to return here.'
            );
          } else {
            setAudioAssistStatus(
              'No response from AllyMember on this device. Install or update AllyMember on Android with "Display over other apps" enabled.'
            );
          }
        })
        .catch(() => {
          settled = true;
          window.clearTimeout(pendingTimer);
          setAudioAssistStatus('Could not reach AllyMember PiP. Your browser meeting room stays open.');
        })
        .finally(() => {
          setPipLaunchBusy(false);
        });
    },
    [pipLaunchBusy]
  );

  const handleAllyMemberPresentAnchorClick = useCallback(() => {
    markExternalAppLaunchWindow(300_000);
    let settled = false;
    // Keep the clicked <a href="allymember://..."> mounted and unobstructed
    // while Android Chrome dispatches the custom-scheme Intent.
    const pendingTimer = window.setTimeout(() => {
      if (!settled) {
        const msg = 'Opening AllyMember in translucent background mode to share your screen...';
        setAllyMemberLaunchStatus(msg);
        setStatusNotice(msg);
      }
    }, 180);
    void observeExternalAppLaunch(1600).then((launched) => {
      settled = true;
      window.clearTimeout(pendingTimer);
      if (launched) {
        const msg =
          'AllyMember opened in translucent background overlay. Keep this meeting tab open so members continue seeing and hearing you live.';
        setAllyMemberLaunchStatus(msg);
        setStatusNotice(msg);
        setShowAllyMemberSharePrompt(false);
      } else {
        const msg =
          'No response from AllyMember app on this device. Install or update AllyMember on Android, or use "Present Video" right here.';
        setAllyMemberLaunchStatus(msg);
        setStatusNotice(msg);
        setShowAllyMemberSharePrompt(screenShareSupport.isAndroid);
      }
    });
  }, [screenShareSupport.isAndroid]);

  const handleLaunchAllyMemberPresentation = useCallback(
    async (mode: 'screenshare' | 'video_presentation') => {
      const openingMsg = 'Opening AllyMember in translucent overlay mode...';
      setAllyMemberLaunchStatus(openingMsg);
      setStatusNotice(openingMsg);
      const res = await openAllyMemberPresentationBridge({
        meetingId: meeting.meetingId,
        meetingTitle: meeting.title,
        joinUrl: meeting.joinUrl,
        roomName: meeting.roomName || meeting.meetingId,
        memberUid: currentUser.uid,
        memberName: currentUser.displayName,
        role: currentUser.role,
        mode,
      });
      if (res.launched) {
        const msg =
          'AllyMember opened in translucent background overlay. Keep this meeting tab open so members continue seeing and hearing you live.';
        setAllyMemberLaunchStatus(msg);
        setStatusNotice(msg);
        setShowAllyMemberSharePrompt(false);
      } else {
        const msg =
          'No response from AllyMember app on this device. Install or update AllyMember on Android, or use "Present Video" right here.';
        setAllyMemberLaunchStatus(msg);
        setStatusNotice(msg);
      }
    },
    [currentUser.displayName, currentUser.role, currentUser.uid, meeting.joinUrl, meeting.meetingId, meeting.roomName, meeting.title]
  );

  const handleOpenAllyMemberAudioAssist = useCallback(
    (e: MouseEvent<HTMLAnchorElement>) => {
      if (audioAssistBusy) {
        e.preventDefault();
        return;
      }
      // Mark launch window immediately so brief Android focus/route shifts never trigger Hold or auto-lock.
      markExternalAppLaunchWindow(120_000);
      let settled = false;
      // Defer state update slightly so Android Chrome finishes dispatching the <a href="allymember://..."> Intent.
      const pendingTimer = window.setTimeout(() => {
        if (!settled) {
          setAudioAssistBusy(true);
          setAudioAssistStatus('Checking AllyMember Audio Helper response...');
        }
      }, 180);
      void observeExternalAppLaunch(1600)
        .then((launched) => {
          settled = true;
          window.clearTimeout(pendingTimer);
          if (launched) {
            setAudioAssistStatus(
              'AllyMember responded in background — browser mic & meeting tab stay open.'
            );
          } else {
            setAudioAssistStatus(
              'No response from AllyMember on this device. Install or update AllyMember on Android for Bluetooth/speaker helper, or keep using browser audio here.'
            );
          }
        })
        .catch(() => {
          settled = true;
          window.clearTimeout(pendingTimer);
          setAudioAssistStatus('Could not reach AllyMember helper. Your browser meeting audio remains active.');
        })
        .finally(() => {
          setAudioAssistBusy(false);
        });
    },
    [audioAssistBusy]
  );

  const handleToggleScreenShare = async () => {
    if (!canScreenShare) {
      setStatusNotice(
        'Screen sharing is currently limited to Chairperson, Secretary, Treasurer, or granted presenters.'
      );
      return;
    }
    if (!screenOn && !screenShareSupport.supported) {
      setShowAllyMemberSharePrompt(screenShareSupport.isAndroid);
      if (screenShareSupport.isAndroid) {
        setStatusNotice(
          'Launching AllyMember translucent overlay to share your screen while keeping this website meeting tab open...'
        );
        void handleLaunchAllyMemberPresentation('screenshare');
      } else {
        setStatusNotice(screenShareSupport.reason);
      }
      return;
    }
    const next = !screenOn;
    try {
      await room.localParticipant.setScreenShareEnabled(next);
      setScreenOn(next);
      setShowAllyMemberSharePrompt(false);
      void room.startAudio().catch(() => undefined);
      void upsertConnectParticipantState({
        meetingId: meeting.meetingId,
        user: currentUser,
        isConnected: true,
        audioEnabled: micOn,
        videoEnabled: camOn,
        screenSharing: next,
        waitingAdmission: false,
        admitted: true,
      }).catch(() => undefined);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Screen share cancelled or unsupported.';
      if (screenShareSupport.isAndroid) {
        setShowAllyMemberSharePrompt(true);
      }
      setStatusNotice(
        screenShareSupport.isAndroid
          ? `Android screen share notice: ${msg}. Tap "Share via AllyMember App" for translucent overlay or use "Present Video".`
          : msg
      );
    }
  };

  const handleSendReaction = async (emoji: string) => {
    const item: ConnectFloatingReaction = {
      id: `${currentUser.uid}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      senderUid: currentUser.uid,
      senderName: currentUser.displayName,
      emoji,
      sentAtMs: Date.now(),
    };
    setFloatingReactions((prev) => [...prev.slice(-14), item]);
    setShowReactionTray(false);
    await publishRoomPacket({
      type: 'reaction',
      ...item,
    });
  };

  const handleToggleHandRaise = async () => {
    const next = !localHandRaised;
    setLocalHandRaised(next);
    setRaisedHands((prev) => {
      const copy = { ...prev };
      if (next) {
        copy[currentUser.uid] = { name: currentUser.displayName, raisedAtMs: Date.now() };
      } else {
        delete copy[currentUser.uid];
      }
      return copy;
    });
    await publishRoomPacket({
      type: 'hand_raise',
      senderUid: currentUser.uid,
      senderName: currentUser.displayName,
      raised: next,
    });
  };

  const handleLowerParticipantHand = async (targetUid: string) => {
    if (!canModerate) return;
    setRaisedHands((prev) => {
      const copy = { ...prev };
      delete copy[targetUid];
      return copy;
    });
    await publishRoomPacket({
      type: 'lower_hand_order',
      targetUid,
    });
    await publishRoomPacket({
      type: 'hand_raise',
      senderUid: targetUid,
      raised: false,
    });
  };

  const handleToggleLiveCaptions = () => {
    if (captionsActive) {
      try {
        speechRecognitionRef.current?.stop();
      } catch {
        // Ignore
      }
      speechRecognitionRef.current = null;
      setCaptionsActive(false);
      return;
    }

    if (aiChoice !== 'granted') {
      setStatusNotice('Enable SAVA AI Transcription Consent before activating Live Captions.');
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognitionInstance;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      setStatusNotice(
        'Live voice captions are not supported on this browser. Use Android Chrome or paste notes in SAVA Minutes.'
      );
      return;
    }

    const rec = new SpeechRec();
    rec.continuous = true;
    rec.interimResults = false;
    rec.lang = 'en-KE';

    rec.onresult = (event) => {
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const res = event.results[i];
        if (!res.isFinal) continue;
        const phrase = String(res[0]?.transcript || '').trim();
        if (phrase.length < 3) continue;
        const eatClock = new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(11, 19);
        const seg: ConnectTranscriptSegment = {
          id: `${currentUser.uid}_${Date.now()}_${i}`,
          speakerUid: currentUser.uid,
          speakerName: currentUser.displayName,
          text: phrase,
          timestampEat: `${eatClock} EAT`,
          createdAtMs: Date.now(),
        };
        setTranscriptSegments((prev) => [...prev.slice(-199), seg]);
        void publishRoomPacket({ type: 'caption_segment', segment: seg });
      }
    };

    rec.onerror = () => {
      setCaptionsActive(false);
    };

    rec.onend = () => {
      setCaptionsActive(false);
    };

    try {
      rec.start();
      speechRecognitionRef.current = rec;
      setCaptionsActive(true);
      setStatusNotice('Live SAVA captions started. Spoken points are captured for Secretary Minutes.');
    } catch {
      setStatusNotice('Could not start speech captions on this browser.');
    }
  };

  const broadcastPresentationSync = useCallback(
    async (state: SyncedPresentationState) => {
      setSyncedPresentation(state.active ? state : null);
      await publishRoomPacket({ type: 'video_presentation_sync', presentation: state });
    },
    [publishRoomPacket]
  );

  const handleStopPresentation = async () => {
    if (publishedPresentationTracksRef.current.video) {
      await room.localParticipant.unpublishTrack(publishedPresentationTracksRef.current.video);
      publishedPresentationTracksRef.current.video.stop();
    }
    if (publishedPresentationTracksRef.current.audio) {
      await room.localParticipant.unpublishTrack(publishedPresentationTracksRef.current.audio);
      publishedPresentationTracksRef.current.audio.stop();
    }
    publishedPresentationTracksRef.current = {};
    if (localPresentationUrl.startsWith('blob:')) {
      URL.revokeObjectURL(localPresentationUrl);
    }
    setLocalPresentationUrl('');
    setLocalPresentationTitle('');
    await broadcastPresentationSync({
      active: false,
      presenterUid: currentUser.uid,
      presenterName: currentUser.displayName,
      title: '',
      playing: false,
      url: '',
      mode: 'stream_track',
      currentTime: 0,
      updatedAtMs: Date.now(),
    });
  };

  const handleSelectPresentationFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('video/')) {
      setStatusNotice('Please select a valid video file (MP4 or WebM).');
      return;
    }
    const objUrl = URL.createObjectURL(file);
    setLocalPresentationUrl(objUrl);
    setLocalPresentationTitle(file.name);

    window.setTimeout(async () => {
      const vid = localPresentationVideoRef.current as
        | (HTMLVideoElement & { captureStream?: () => MediaStream; mozCaptureStream?: () => MediaStream })
        | null;
      if (!vid) return;
      try {
        await vid.play();
        const stream =
          typeof vid.captureStream === 'function'
            ? vid.captureStream()
            : typeof vid.mozCaptureStream === 'function'
              ? vid.mozCaptureStream()
              : null;

        if (!stream) {
          setStatusNotice(
            'Your browser does not support streaming local video files directly. Paste a direct MP4 URL for synchronized group playback instead.'
          );
          return;
        }
        const vTrack = stream.getVideoTracks()[0];
        const aTrack = stream.getAudioTracks()[0];
        if (vTrack) {
          const lkVideo = new LocalVideoTrack(vTrack);
          publishedPresentationTracksRef.current.video = lkVideo;
          await room.localParticipant.publishTrack(lkVideo, {
            source: Track.Source.ScreenShare,
            name: `presentation_${file.name}`,
          });
        }
        if (aTrack) {
          const lkAudio = new LocalAudioTrack(aTrack);
          publishedPresentationTracksRef.current.audio = lkAudio;
          await room.localParticipant.publishTrack(lkAudio, {
            source: Track.Source.ScreenShareAudio,
            name: `presentation_audio_${file.name}`,
          });
        }
        await broadcastPresentationSync({
          active: true,
          presenterUid: currentUser.uid,
          presenterName: currentUser.displayName,
          title: file.name,
          playing: true,
          url: '',
          mode: 'stream_track',
          currentTime: 0,
          updatedAtMs: Date.now(),
        });
      } catch (err: unknown) {
        setStatusNotice(
          err instanceof Error
            ? `Video presentation playback notice: ${err.message}`
            : 'Unable to stream video presentation on this browser.'
        );
      }
    }, 300);
  };

  const handleStartUrlPresentation = async () => {
    const cleanUrl = sharedPresentationUrlInput.trim();
    if (!/^https:\/\/.+/i.test(cleanUrl)) {
      setStatusNotice('Enter a valid HTTPS video link (.mp4 or .webm) for synced playback.');
      return;
    }
    await broadcastPresentationSync({
      active: true,
      presenterUid: currentUser.uid,
      presenterName: currentUser.displayName,
      title: 'Synced Video Presentation',
      playing: true,
      url: cleanUrl,
      mode: 'url_sync',
      currentTime: 0,
      updatedAtMs: Date.now(),
    });
  };

  const handleWithdrawRecordingConsent = async () => {
    setRecChoice('withdrawn');
    try {
      await upsertConnectConsent({
        meetingId: meeting.meetingId,
        user: currentUser,
        recordingConsent: 'withdrawn',
        aiTranscriptionConsent: aiChoice,
      });
      if (meeting.recordingActive) {
        await stopConnectRecordingApi(meeting.meetingId, 'consent_withdrawn');
      }
      setStatusNotice(
        'Recording consent withdrawn. Active recording was stopped automatically for your privacy.'
      );
    } catch (err: unknown) {
      setStatusNotice(
        err instanceof Error ? err.message : 'Unable to withdraw recording consent right now.'
      );
    }
  };

  const handleStartRecording = async () => {
    setStatusNotice('');
    try {
      await startConnectRecordingApi(meeting.meetingId);
    } catch (err: unknown) {
      setStatusNotice(err instanceof Error ? err.message : 'Unable to start recording.');
    }
  };

  const handleStopRecording = async () => {
    setStatusNotice('');
    try {
      await stopConnectRecordingApi(meeting.meetingId, 'stopped_by_host');
    } catch (err: unknown) {
      setStatusNotice(err instanceof Error ? err.message : 'Unable to stop recording.');
    }
  };

  const compiledLiveTranscript = useMemo(() => {
    const captionLines = transcriptSegments.map(
      (s) => `[${s.timestampEat}] ${s.speakerName}: ${s.text}`
    );
    const chatLines = chatMessages
      .filter((c) => c.meetingId === meeting.meetingId && c.message.trim())
      .map((c) => `[Chat · ${c.sentAtIso.slice(11, 16)} UTC] ${c.senderName}: ${c.message}`);
    return [...captionLines, ...chatLines].join('\n');
  }, [chatMessages, meeting.meetingId, transcriptSegments]);

  const handleLeave = async () => {
    explicitLeavingRef.current = true;
    setConnectMeetingKeepAlive(false);
    if (pipWindowRef.current && !pipWindowRef.current.closed) {
      try {
        pipWindowRef.current.close();
      } catch {
        // Ignore
      }
      pipWindowRef.current = null;
      setPipActive(false);
    }
    try {
      speechRecognitionRef.current?.stop();
    } catch {
      // Ignore
    }
    if (publishedPresentationTracksRef.current.video || publishedPresentationTracksRef.current.audio) {
      await handleStopPresentation().catch(() => undefined);
    }
    const wasJoined = joinedSuccessfullyRef.current;
    joinedSuccessfullyRef.current = false;
    if (wasJoined) {
      await Promise.all([
        recordConnectAttendanceLeave({
          meetingId: meeting.meetingId,
          user: currentUser,
        }).catch(() => undefined),
        upsertConnectParticipantState({
          meetingId: meeting.meetingId,
          user: currentUser,
          isConnected: false,
          audioEnabled: false,
          videoEnabled: false,
          screenSharing: false,
          waitingAdmission: false,
          admitted: true,
        }).catch(() => undefined),
      ]);
    }
    await room.disconnect().catch(() => undefined);
    recoveryGuardRef.current.reset();
    prevSenderStatsRef.current = null;
    prevReceiverStatsRef.current.clear();
    zeroPacketStallCountRef.current.clear();
    processedMediaTrackIdRef.current = '';
    speechProcessorRef.current = null;
    adaptiveGainRef.current = 1.0;
    videoBitrateThrottledRef.current = false;
    let expired = false;
    if (wasJoined) {
      const leaveRes = await leaveConnectMeetingApi(meeting.meetingId).catch(() => null);
      expired = Boolean(leaveRes?.expired);
    }
    onLeaveRoom({ expired });
  };

  const handleEndMeetingForAll = async () => {
    try {
      if (meeting.recordingActive) {
        await stopConnectRecordingApi(meeting.meetingId, 'meeting_ended').catch(() => undefined);
      }
      await executeConnectControlApi({
        meetingId: meeting.meetingId,
        action: 'end_meeting',
      });
      await recordConnectAttendanceLeave({
        meetingId: meeting.meetingId,
        user: currentUser,
        completed: true,
      }).catch(() => undefined);
      void notifySecretaryConnectMinutesReady({
        meeting,
        actor: currentUser,
        directory,
        meetingCode: meeting.scheduledDate ? `PENDING-${meeting.scheduledDate}` : 'PENDING',
      }).catch(() => undefined);
      setConnectMeetingKeepAlive(false);
      await room.disconnect().catch(() => undefined);
      onLeaveRoom();
    } catch (err: unknown) {
      setStatusNotice(err instanceof Error ? err.message : 'Unable to end meeting.');
    }
  };

  const handleSendChat = async () => {
    if (!chatInput.trim()) return;
    const msg = chatInput;
    setChatInput('');
    await sendConnectChatMessage({
      meetingId: meeting.meetingId,
      user: currentUser,
      message: msg,
    }).catch(() => undefined);
  };

  const waitingMembers = useMemo(
    () =>
      participants.filter(
        (p) =>
          p.meetingId === meeting.meetingId &&
          p.waitingAdmission &&
          !meeting.admittedUids?.includes(p.memberUid)
      ),
    [meeting.admittedUids, meeting.meetingId, participants]
  );

  const consentGate = useMemo(
    () =>
      evaluateRecordingConsentGate(
        participants.filter((p) => p.meetingId === meeting.meetingId),
        consents.filter((c) => c.meetingId === meeting.meetingId)
      ),
    [consents, meeting.meetingId, participants]
  );

  // Hide screen-share-only AllyMember companion participants from avatar grid/counts
  // while keeping their screenTrack visible in activeScreenShareTile for every member.
  const visibleRemoteTiles = useMemo(
    () =>
      remoteTiles.filter(
        (t) => !(t.companionApp === 'ally_member' && !t.cameraTrack && !t.isSpeaking)
      ),
    [remoteTiles]
  );
  const activeScreenShareTile = remoteTiles.find((t) => Boolean(t.screenTrack));
  const activeScreenPresenterName = activeScreenShareTile
    ? activeScreenShareTile.name.replace(/\s*\(AllyMember\)\s*$/i, '').trim()
    : '';
  const isOwnCompanionScreenShare = Boolean(
    activeScreenShareTile &&
      activeScreenShareTile.identity === `${currentUser.uid}__allymember`
  );
  const roomMessages = chatMessages.filter((c) => c.meetingId === meeting.meetingId);
  const activeSpeakerTile = visibleRemoteTiles.find((t) => t.isSpeaking && !t.audioMuted);
  const myQualityBadge = tierDisplayStyle(localAudioDiag.tier);
  const remoteIssueSummary = useMemo(
    () => summarizeRemoteAudioIssues(participantAudioDiag),
    [participantAudioDiag]
  );
  const participantCount =
    connState === ConnectionState.Connected
      ? visibleRemoteTiles.length + 1
      : visibleRemoteTiles.length;
  const activeHandList = Object.entries(raisedHands);

  useEffect(() => {
    const curLen = roomMessages.length;
    const prevLen = prevRoomMessagesCountRef.current;
    if (curLen > prevLen && drawerTab !== 'chat') {
      setUnreadChatCount((prev) => prev + (curLen - prevLen));
    }
    prevRoomMessagesCountRef.current = curLen;
  }, [drawerTab, roomMessages.length]);

  const activeSpeakerSummary = activeScreenShareTile
    ? `Presenting: ${activeScreenPresenterName}`
    : activeSpeakerTile
      ? `Speaking: ${activeSpeakerTile.name}`
      : micOn && !localHold
        ? 'Your mic is live'
        : 'Room audio active';

  const syncPipWindowContents = useCallback(
    (win: Window) => {
      try {
        const doc = win.document;
        const speakerEl = doc.getElementById('sa-pip-speaker');
        const countEl = doc.getElementById('sa-pip-count');
        const micBtn = doc.getElementById('sa-pip-mic-btn');
        if (speakerEl) speakerEl.textContent = activeSpeakerSummary;
        if (countEl) countEl.textContent = `${participantCount} in room`;
        if (micBtn) {
          micBtn.textContent = localHold
            ? 'Resume Meeting'
            : micOn
              ? 'Mute Mic'
              : 'Unmute Mic';
          (micBtn as HTMLButtonElement).style.backgroundColor =
            micOn && !localHold ? '#0E6B38' : '#DC2626';
        }
      } catch {
        // Ignore closed PiP window errors
      }
    },
    [activeSpeakerSummary, localHold, micOn, participantCount]
  );

  useEffect(() => {
    if (pipActive && pipWindowRef.current && !pipWindowRef.current.closed) {
      syncPipWindowContents(pipWindowRef.current);
    }
  }, [pipActive, syncPipWindowContents]);

  useEffect(() => {
    return () => {
      if (pipWindowRef.current && !pipWindowRef.current.closed) {
        try {
          pipWindowRef.current.close();
        } catch {
          // Ignore
        }
      }
    };
  }, []);

  const handleToggleMiniControls = async () => {
    if (pipActive && pipWindowRef.current && !pipWindowRef.current.closed) {
      pipWindowRef.current.close();
      pipWindowRef.current = null;
      setPipActive(false);
      return;
    }

    const docPip = (
      window as unknown as {
        documentPictureInPicture?: {
          requestWindow: (opts?: { width?: number; height?: number }) => Promise<Window>;
        };
      }
    ).documentPictureInPicture;

    if (!docPip || typeof docPip.requestWindow !== 'function') {
      setStatusNotice(
        'Floating Mini Bar requires desktop/Android Chrome Document Picture-in-Picture. On Android, your meeting audio stays live automatically in notification controls.'
      );
      return;
    }

    try {
      const pipWin = await docPip.requestWindow({ width: 320, height: 165 });
      pipWindowRef.current = pipWin;
      setPipActive(true);
      const doc = pipWin.document;
      doc.body.style.margin = '0';
      doc.body.style.padding = '12px';
      doc.body.style.fontFamily = 'system-ui, -apple-system, sans-serif';
      doc.body.style.backgroundColor = '#0F1A13';
      doc.body.style.color = '#EAF2EC';
      doc.body.style.display = 'flex';
      doc.body.style.flexDirection = 'column';
      doc.body.style.justifyContent = 'space-between';
      doc.body.style.height = '100vh';
      doc.body.style.boxSizing = 'border-box';

      const header = doc.createElement('div');
      header.style.display = 'flex';
      header.style.justifyContent = 'space-between';
      header.style.alignItems = 'center';
      header.style.gap = '8px';

      const titleEl = doc.createElement('div');
      titleEl.textContent = meeting.title;
      titleEl.style.fontWeight = '700';
      titleEl.style.fontSize = '13px';
      titleEl.style.overflow = 'hidden';
      titleEl.style.textOverflow = 'ellipsis';
      titleEl.style.whiteSpace = 'nowrap';

      const countEl = doc.createElement('span');
      countEl.id = 'sa-pip-count';
      countEl.style.fontSize = '11px';
      countEl.style.color = '#6EE7A0';
      countEl.style.flexShrink = '0';

      header.appendChild(titleEl);
      header.appendChild(countEl);

      const speakerEl = doc.createElement('div');
      speakerEl.id = 'sa-pip-speaker';
      speakerEl.style.fontSize = '12px';
      speakerEl.style.color = '#9DB0A2';
      speakerEl.style.marginTop = '6px';

      const actions = doc.createElement('div');
      actions.style.display = 'flex';
      actions.style.gap = '8px';
      actions.style.marginTop = '12px';

      const micBtn = doc.createElement('button');
      micBtn.id = 'sa-pip-mic-btn';
      micBtn.type = 'button';
      micBtn.style.flex = '1';
      micBtn.style.padding = '9px 12px';
      micBtn.style.border = 'none';
      micBtn.style.borderRadius = '10px';
      micBtn.style.color = '#FFFFFF';
      micBtn.style.fontWeight = '700';
      micBtn.style.fontSize = '12px';
      micBtn.style.cursor = 'pointer';
      micBtn.addEventListener('click', () => {
        if (handleToggleMicRef.current) void handleToggleMicRef.current();
      });

      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.textContent = 'Close';
      closeBtn.style.padding = '9px 12px';
      closeBtn.style.border = '1px solid #2A3D30';
      closeBtn.style.borderRadius = '10px';
      closeBtn.style.backgroundColor = '#1E3125';
      closeBtn.style.color = '#EAF2EC';
      closeBtn.style.fontWeight = '600';
      closeBtn.style.fontSize = '12px';
      closeBtn.style.cursor = 'pointer';
      closeBtn.addEventListener('click', () => {
        pipWin.close();
      });

      actions.appendChild(micBtn);
      actions.appendChild(closeBtn);

      doc.body.replaceChildren(header, speakerEl, actions);
      syncPipWindowContents(pipWin);
      pipWin.addEventListener('pagehide', () => {
        pipWindowRef.current = null;
        setPipActive(false);
      });
    } catch {
      setStatusNotice('Unable to open floating Mini Bar in this browser window.');
    }
  };

  const renderMemberAvatar = (
    uid: string,
    displayName: string,
    sizeClass = 'w-14 h-14 text-lg',
    fallbackClass = 'bg-[#223528] border border-[#3B5944] text-[#EAF2EC]'
  ) => {
    const avatarUrl = avatarByUid.get(uid);
    const hasValidAvatar = Boolean(avatarUrl && !failedAvatarUids[uid]);
    if (hasValidAvatar && avatarUrl) {
      return (
        <img
          src={avatarUrl}
          alt={displayName}
          onError={() => setFailedAvatarUids((prev) => ({ ...prev, [uid]: true }))}
          className={`${sizeClass} rounded-full object-cover border border-emerald-400/50 shadow-sm shrink-0`}
        />
      );
    }
    return (
      <div
        className={`${sizeClass} rounded-full ${fallbackClass} font-display font-bold flex items-center justify-center shrink-0`}
      >
        {(displayName || 'SA').trim().slice(0, 2).toUpperCase()}
      </div>
    );
  };

  // Screen 1: Pre-Join Consent & Audio-Only Option
  if (!consentConfirmed || (connState === ConnectionState.Disconnected && !waitingAdmission)) {
    const activationGate = evaluateConnectMeetingActivationGate(meeting, Date.now());
    return (
      <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-2xl p-5 sm:p-7 max-w-2xl mx-auto space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#0E6B38] dark:text-[#6EE7A0]">
              <Lock className="w-3.5 h-3.5" />
              Verified Success Allies Room Entry
            </div>
            <h3 className="font-display font-bold text-lg sm:text-xl text-[#14231B] dark:text-[#EAF2EC] mt-1">
              {meeting.title}
            </h3>
            <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
              {meeting.scheduledDate} · {countdown.scheduledRangeLabel} · Hosted by {meeting.createdByName}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onLeaveRoom()}
            className="px-3 py-1.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold cursor-pointer"
          >
            Back
          </button>
        </div>

        {!activationGate.isOpen && (
          <div
            role="status"
            className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 p-3.5 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5"
          >
            <Clock className="w-4 h-4 shrink-0 mt-0.5 text-amber-700 dark:text-amber-300" />
            <div className="space-y-0.5">
              <div className="font-bold">Scheduled Link Opens at {activationGate.opensAtEatLabel}</div>
              <p className="leading-relaxed">{activationGate.reason}</p>
            </div>
          </div>
        )}

        {meeting.agenda && (
          <div className="rounded-xl bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] p-3.5 text-xs space-y-1">
            <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">Meeting Agenda</div>
            <p className="text-[#4B5E52] dark:text-[#9DB0A2] whitespace-pre-line">{meeting.agenda}</p>
          </div>
        )}

        <div className="space-y-3 rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] p-4 bg-[#FAFAF8] dark:bg-[#132018]">
          <div className="font-semibold text-xs text-[#14231B] dark:text-[#EAF2EC] flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
            Privacy &amp; Recording Consent Preferences
          </div>
          <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
            Success Allies Connect never records silently. Voice equalizer, background lock protection, reactions, and Hold Mode are active automatically.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <label className="space-y-1 block">
              <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                1. Video &amp; Audio Recording Consent
              </span>
              <select
                value={recChoice}
                onChange={(e) => setRecChoice(e.target.value as ConnectConsentDecision)}
                className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-[#14231B] dark:text-[#EAF2EC]"
              >
                <option value="granted">I Consent to Meeting Recording</option>
                <option value="declined">Do Not Record Me (Decline)</option>
              </select>
            </label>

            <label className="space-y-1 block">
              <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                2. SAVA AI Minutes Transcription Consent
              </span>
              <select
                value={aiChoice}
                onChange={(e) => setAiChoice(e.target.value as ConnectConsentDecision)}
                className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-[#14231B] dark:text-[#EAF2EC]"
              >
                <option value="granted">I Consent to SAVA Minutes AI</option>
                <option value="declined">Decline AI Minutes Processing</option>
              </select>
            </label>
          </div>

          <label className="flex items-center gap-2 text-xs pt-1 cursor-pointer text-[#14231B] dark:text-[#EAF2EC]">
            <input
              type="checkbox"
              checked={joinAudioOnly}
              onChange={(e) => setJoinAudioOnly(e.target.checked)}
              className="accent-[#0E6B38]"
            />
            <span>Join in Audio-Only mode (keep camera turned off to save mobile data)</span>
          </label>
        </div>

        {roomError && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 p-3.5 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{roomError}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
            Joining as <strong>{currentUser.displayName}</strong> ({currentUser.role})
          </div>
          <button
            type="button"
            disabled={!activationGate.isOpen}
            onClick={() => {
              if (!activationGate.isOpen) {
                setRoomError(activationGate.reason);
                return;
              }
              setConsentConfirmed(true);
              void connectToRoom(joinAudioOnly);
            }}
            className="inline-flex items-center gap-2 px-5 py-3 min-h-[48px] rounded-xl bg-[#0E6B38] hover:bg-[#0B572D] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-bold cursor-pointer"
          >
            {activationGate.isOpen ? <Video className="w-4 h-4" /> : <Clock className="w-4 h-4" />}
            {activationGate.isOpen
              ? 'Enter Live Meeting Room'
              : `Opens at ${activationGate.opensAtEatLabel}`}
          </button>
        </div>
      </div>
    );
  }

  // Screen 2: Chairperson Waiting Room
  if (waitingAdmission) {
    return (
      <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-2xl p-8 max-w-lg mx-auto text-center space-y-4">
        <div className="w-12 h-12 rounded-full bg-amber-100 dark:bg-amber-900/40 text-[#A56D0A] dark:text-[#FBBF24] mx-auto flex items-center justify-center">
          <Lock className="w-6 h-6" />
        </div>
        <h3 className="font-display font-bold text-lg text-[#14231B] dark:text-[#EAF2EC]">
          Waiting for Chairperson Admission
        </h3>
        <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
          Your Success Allies membership is verified. This meeting requires the Chairperson to admit participants into <strong>{meeting.title}</strong>. Keep this page open — you will enter automatically once admitted.
        </p>
        <button
          type="button"
          onClick={handleLeave}
          className="px-4 py-2.5 rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold cursor-pointer"
        >
          Leave Waiting Room
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-[#2A3D30] bg-[#0F1A13] text-[#EAF2EC] overflow-hidden flex flex-col min-h-[76vh] relative">
      {/* Mounted Non-Hidden Deduplicated Remote Audio Renderers (avoid display:none which silences Android Chrome!) */}
      <div
        className="fixed -left-[9999px] top-0 w-px h-px overflow-hidden opacity-0 pointer-events-none"
        aria-hidden="true"
      >
        {remoteAudioDescriptors.map((desc) => {
          const effectiveVol = computeEffectivePlaybackVolume({
            masterVolume,
            participantVolume: participantVolumes[desc.participantIdentity] ?? 1.0,
            localHold,
            participantLocallyMuted: Boolean(participantLocalMutes[desc.participantIdentity]),
          });
          return (
            <RemoteAudioElement
              key={desc.trackSid}
              track={desc.track}
              participantIdentity={desc.participantIdentity}
              sinkId={selectedSinkId}
              muted={localHold || Boolean(participantLocalMutes[desc.participantIdentity])}
              volume={effectiveVol}
              onPlaybackBlocked={handlePlaybackBlockedCb}
              onRegisterElement={registerAudioElement}
            />
          );
        })}
      </div>

      {/* Top Meeting Bar + 1-Hour Countdown Clock */}
      <div className="px-4 py-3 bg-[#15241A] border-b border-[#2A3D30] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#0E6B38] text-white font-bold text-[11px]">
            <Users className="w-3.5 h-3.5" />
            {participantCount}
          </span>
          <div className="min-w-0">
            <div className="font-display font-bold truncate text-sm">{meeting.title}</div>
            <div className="text-[11px] text-[#9DB0A2] flex items-center gap-2">
              <span className={`inline-flex items-center gap-1 ${myQualityBadge.color}`}>
                <Wifi className="w-3 h-3" />
                {connState === ConnectionState.Connecting ? 'Connecting...' : myQualityBadge.text}
              </span>
              <span>·</span>
              <span className="truncate">{currentUser.displayName}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* 1-Hour Countdown Badge — Blinks in Final 10 Minutes */}
          <div
            title={`Scheduled slot: ${countdown.scheduledRangeLabel}`}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border font-mono-num text-[11px] font-bold ${
              countdown.isFinalTenMinutesWarning
                ? 'bg-red-600/25 border-red-400 text-red-200 animate-pulse'
                : 'bg-[#1E3125] border-[#2A3D30] text-[#6EE7A0]'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            <span>{countdown.formattedRemaining}</span>
            <span className="hidden md:inline font-normal text-[#9DB0A2]">
              ({countdown.scheduledRangeLabel})
            </span>
          </div>

          {meeting.recordingActive && (
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-red-600/20 border border-red-500/60 text-red-200 font-bold animate-pulse">
              <CircleDot className="w-3.5 h-3.5 text-red-400" />
              <span>RECORDING LIVE</span>
              <button
                type="button"
                onClick={() => void handleWithdrawRecordingConsent()}
                className="underline text-[10px] hover:text-white cursor-pointer ml-1"
              >
                Withdraw Consent &amp; Stop
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => void navigator.clipboard?.writeText(meeting.joinUrl)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1E3125] hover:bg-[#274030] border border-[#2A3D30] text-[11px] font-semibold cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" />
            Copy Link
          </button>

          <button
            type="button"
            onClick={() => void handleToggleMiniControls()}
            title="Float active speaker & mic mute mini-bar while viewing other tabs"
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
              pipActive
                ? 'bg-[#0E6B38] border-emerald-400 text-white'
                : 'bg-[#1E3125] hover:bg-[#274030] border-[#2A3D30] text-[#EAF2EC]'
            }`}
          >
            <Volume2 className="w-3.5 h-3.5" />
            {pipActive ? 'Mini Bar On' : 'Mini Bar'}
          </button>

          {(isChairOrAdmin || isSecretary) && (
            <button
              type="button"
              onClick={() => onOpenSavaMinutes(meeting, compiledLiveTranscript)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1E3125] hover:bg-[#274030] border border-emerald-700/60 text-[#6EE7A0] text-[11px] font-semibold cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              SAVA Minutes {transcriptSegments.length > 0 ? `(${transcriptSegments.length})` : ''}
            </button>
          )}
        </div>
      </div>

      {/* 10-Minute Final Wrap-Up Warning Banner */}
      {countdown.isFinalTenMinutesWarning && (
        <div className="px-4 py-2 bg-red-950/75 border-b border-red-500/60 text-red-100 text-xs flex items-center justify-between gap-2 animate-pulse">
          <div className="flex items-center gap-2 font-semibold">
            <Clock className="w-4 h-4 shrink-0 text-red-300" />
            <span>
              {countdown.status === 'overtime'
                ? `Scheduled 1-hour meeting window (${countdown.scheduledRangeLabel}) has elapsed — please wrap up & take Closing Prayer.`
                : `Final 10-Minute Wrap-Up Alert (${countdown.formattedRemaining}) — presenters please summarize points before ${countdown.scheduledRangeLabel.split('–')[1]?.trim() || 'close'}.`}
            </span>
          </div>
        </div>
      )}

      {/* Local On Hold Banner with Instant Resume */}
      {localHold && (
        <div className="px-4 py-2.5 bg-amber-900/70 border-b border-amber-500/60 text-amber-100 text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold">
            <PauseCircle className="w-4 h-4 text-amber-300 shrink-0" />
            <span>
              {holdReason === 'phone_call'
                ? 'Meeting automatically On Hold (phone call interruption detected). You are still in the meeting.'
                : 'You are currently On Hold. Mic and meeting audio are paused without leaving the meeting.'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void resumeFromHoldMode()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white font-bold cursor-pointer"
          >
            <PlayCircle className="w-4 h-4" />
            Resume Meeting
          </button>
        </div>
      )}

      {/* Raised Hands Banner */}
      {activeHandList.length > 0 && (
        <div className="px-4 py-2 bg-[#1D2D21] border-b border-amber-600/40 text-amber-200 text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Hand className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              Raised Hand ({activeHandList.length}):{' '}
              <strong>{activeHandList.map(([, v]) => v.name).join(', ')}</strong>
            </span>
          </div>
          {canModerate && (
            <div className="flex flex-wrap gap-1.5">
              {activeHandList.map(([uid, info]) => (
                <button
                  key={uid}
                  type="button"
                  onClick={() => void handleLowerParticipantHand(uid)}
                  className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-[11px] hover:bg-amber-500/30 cursor-pointer"
                >
                  Lower {info.name.split(' ')[0]}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Audio Autoplay Unlock Banner (Fixes Silent Speakers on Mobile Browsers) */}
      {audioPlaybackBlocked && !localHold && (
        <div className="px-4 py-2.5 bg-emerald-950/90 border-b border-emerald-500/60 text-emerald-100 text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold">
            <Volume2 className="w-4 h-4 text-[#6EE7A0] shrink-0" />
            <span>Your browser paused incoming meeting audio. Tap to hear other members clearly.</span>
          </div>
          <button
            type="button"
            onClick={() => void handleEnableRoomAudio()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white font-bold cursor-pointer"
          >
            <Volume2 className="w-4 h-4" />
            Enable Audio
          </button>
        </div>
      )}

      {/* AllyMember Single-Mic Ownership Guard Banner */}
      {micOwnership.owner === 'ally_member' && (
        <div className="px-4 py-2 bg-emerald-950/85 border-b border-emerald-600/50 text-emerald-100 text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold">
            <Smartphone className="w-4 h-4 text-[#6EE7A0] shrink-0" />
            <span>
              AllyMember app holds microphone ownership — browser mic paused to prevent duplicate audio.
            </span>
          </div>
          <button
            type="button"
            onClick={() => void handleReclaimBrowserMic()}
            className="px-3 py-1 rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white font-bold cursor-pointer"
          >
            Use Browser Mic Here
          </button>
        </div>
      )}

      {/* Discreet Local or Remote Audio Root-Cause Hint */}
      {(localAudioDiag.tier === 'Poor' || remoteIssueSummary.hasIssue) && !localHold && (
        <div className="px-4 py-1.5 bg-amber-950/50 border-b border-amber-700/40 text-amber-200 text-[11px] flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>
              {localAudioDiag.tier === 'Poor' ? localAudioDiag.reason : remoteIssueSummary.label}
            </span>
          </span>
          <button
            type="button"
            onClick={() => setDrawerTab('controls')}
            className="underline text-[#6EE7A0] cursor-pointer shrink-0"
          >
            Audio Check
          </button>
        </div>
      )}

      {/* Status Notice Banner */}
      {statusNotice && !localHold && (
        <div className="px-4 py-2 bg-amber-950/60 border-b border-amber-700/50 text-amber-200 text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
            <span>{statusNotice}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {showAllyMemberSharePrompt && canScreenShare && (
              <a
                href={allyMemberPresentUri}
                onClick={handleAllyMemberPresentAnchorClick}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white font-bold cursor-pointer no-underline"
              >
                <Smartphone className="w-3.5 h-3.5" />
                Share via AllyMember App
              </a>
            )}
            <button
              type="button"
              onClick={() => {
                setStatusNotice('');
                setShowAllyMemberSharePrompt(false);
              }}
              className="text-amber-300 hover:underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Waiting Admission Quick Banner for Chairperson */}
      {canModerate && waitingMembers.length > 0 && (
        <div className="px-4 py-2.5 bg-emerald-950/60 border-b border-emerald-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-[#6EE7A0]">
            {waitingMembers.length} verified member(s) waiting in lobby:{' '}
            {waitingMembers.map((w) => w.memberName).join(', ')}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {waitingMembers.map((w) => (
              <button
                key={w.memberUid}
                type="button"
                onClick={() =>
                  void executeConnectControlApi({
                    meetingId: meeting.meetingId,
                    action: 'admit_participant',
                    targetUid: w.memberUid,
                  })
                }
                className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white font-semibold cursor-pointer"
              >
                <UserCheck className="w-3.5 h-3.5" />
                Admit {w.memberName}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Floating Google-Meet Style Emoji Reactions Overlay */}
      {floatingReactions.length > 0 && (
        <div
          aria-live="polite"
          className="pointer-events-none absolute bottom-24 left-4 z-30 flex flex-col gap-1.5"
        >
          {floatingReactions.slice(-6).map((rx) => (
            <div
              key={rx.id}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-black/75 border border-white/15 text-xs text-white shadow-lg animate-bounce"
            >
              <span className="text-base leading-none">{rx.emoji}</span>
              <span className="font-semibold">{rx.senderName}</span>
            </div>
          ))}
        </div>
      )}

      {/* Main Stage + Optional Side Drawer */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0">
        <div className="flex-1 p-3 sm:p-4 flex flex-col gap-3 overflow-y-auto">
          {activeScreenShareTile?.screenTrack && (
            <div className="rounded-xl border border-emerald-700/60 bg-black overflow-hidden">
              <div className="px-3 py-1.5 bg-[#15241A] text-xs font-semibold flex flex-wrap items-center justify-between gap-2">
                <span>
                  {isOwnCompanionScreenShare
                    ? 'You are sharing your screen (Live via AllyMember)'
                    : `Presenting Screen — ${activeScreenPresenterName}${
                        activeScreenShareTile.companionApp === 'ally_member'
                          ? ' (Live via AllyMember)'
                          : ''
                      }`}
                </span>
                <span className="text-[#6EE7A0] text-[11px]">Live Stream</span>
              </div>
              <div className="aspect-video max-h-[380px] w-full">
                <RemoteVideoCanvas track={activeScreenShareTile.screenTrack} className="object-contain" />
              </div>
            </div>
          )}

          {syncedPresentation && syncedPresentation.mode === 'url_sync' && syncedPresentation.url && (
            <div className="rounded-xl border border-[#C88A14]/60 bg-black overflow-hidden">
              <div className="px-3 py-1.5 bg-[#15241A] text-xs font-semibold flex items-center justify-between">
                <span>
                  Synced Video Presentation ({syncedPresentation.presenterName}): {syncedPresentation.title}
                </span>
                <span className="text-[#FBBF24] text-[11px]">
                  {syncedPresentation.playing ? 'Playing in Sync' : 'Paused'}
                </span>
              </div>
              <video
                ref={syncedAudienceVideoRef}
                src={syncedPresentation.url}
                controls={syncedPresentation.presenterUid === currentUser.uid}
                playsInline
                className="w-full max-h-[340px] bg-black"
              />
            </div>
          )}

          {/* Responsive Video Grid */}
          <div
            className={`grid gap-3 flex-1 ${
              participantCount <= 1
                ? 'grid-cols-1 max-w-2xl mx-auto w-full'
                : participantCount <= 4
                  ? 'grid-cols-1 sm:grid-cols-2'
                  : participantCount <= 9
                    ? 'grid-cols-2 md:grid-cols-3'
                    : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4'
            }`}
          >
            {/* Local Participant Tile */}
            <div
              className={`relative rounded-xl border bg-[#16261C] overflow-hidden min-h-[180px] flex items-center justify-center ${
                localHold
                  ? 'border-amber-500 ring-2 ring-amber-500/40'
                  : localHandRaised
                    ? 'border-amber-400'
                    : 'border-[#2A3D30]'
              }`}
            >
              {camOn && localCameraTrack && !localHold ? (
                <RemoteVideoCanvas track={localCameraTrack} muted />
              ) : (
                <div className="flex flex-col items-center gap-2 p-4 text-center">
                  {renderMemberAvatar(
                    currentUser.uid,
                    currentUser.displayName,
                    'w-14 h-14 text-lg',
                    'bg-[#0E6B38] text-white'
                  )}
                  <span className="text-xs text-[#9DB0A2]">
                    {localHold ? 'On Hold' : camOn ? 'Initializing camera...' : 'Audio-Only Mode'}
                  </span>
                </div>
              )}

              {(localHandRaised || localHold) && (
                <div className="absolute top-2 left-2 flex flex-wrap gap-1.5">
                  {localHandRaised && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500 text-black text-[10px] font-bold">
                      <Hand className="w-3 h-3" /> Hand Raised
                    </span>
                  )}
                  {localHold && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-600 text-white text-[10px] font-bold">
                      <PauseCircle className="w-3 h-3" /> On Hold
                    </span>
                  )}
                </div>
              )}

              <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between gap-2 px-2.5 py-1 rounded-lg bg-black/65 backdrop-blur-xs text-[11px]">
                <span className="font-semibold truncate">
                  {currentUser.displayName} (You · {currentUser.role})
                </span>
                <span className="shrink-0">
                  {micOn && !localHold ? (
                    <Mic className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <MicOff className="w-3.5 h-3.5 text-red-400" />
                  )}
                </span>
              </div>
            </div>

            {/* Remote Participant Tiles */}
            {visibleRemoteTiles.map((tile) => {
              const diag = participantAudioDiag[tile.identity];
              const tier = diag?.tier || qualityToTier(tile.quality);
              const rq = tierDisplayStyle(tier);
              const tileHand = Boolean(raisedHands[tile.identity]);
              const tileHold = Boolean(heldParticipants[tile.identity]?.held);
              return (
                <div
                  key={tile.identity}
                  className={`relative rounded-xl border bg-[#16261C] overflow-hidden min-h-[180px] flex items-center justify-center ${
                    tileHold
                      ? 'border-amber-500 ring-2 ring-amber-500/40'
                      : tile.isSpeaking
                        ? 'border-[#4FBF7A] ring-2 ring-[#4FBF7A]/50'
                        : tileHand
                          ? 'border-amber-400'
                          : 'border-[#2A3D30]'
                  }`}
                >
                  {tile.cameraTrack && !tile.videoMuted && !tileHold ? (
                    <RemoteVideoCanvas track={tile.cameraTrack} muted />
                  ) : (
                    <div className="flex flex-col items-center gap-2 p-4 text-center">
                      {renderMemberAvatar(tile.identity, tile.name, 'w-14 h-14 text-lg')}
                      <span className="text-[11px] text-[#9DB0A2]">
                        {tileHold ? 'On Hold (Call / Break)' : 'Camera off'}
                      </span>
                    </div>
                  )}

                  {(tileHand || tileHold || (tile.isSpeaking && !tile.audioMuted && !tileHold)) && (
                    <div className="absolute top-2 left-2 flex flex-wrap gap-1">
                      {tile.isSpeaking && !tile.audioMuted && !tileHold && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500 text-black text-[10px] font-bold">
                          <Mic className="w-3 h-3" /> Speaking
                        </span>
                      )}
                      {tileHand && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500 text-black text-[10px] font-bold">
                          <Hand className="w-3 h-3" /> Hand Raised
                        </span>
                      )}
                      {tileHold && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-600 text-white text-[10px] font-bold">
                          <PauseCircle className="w-3 h-3" /> On Hold
                        </span>
                      )}
                    </div>
                  )}

                  <div
                    title={diag?.reason || rq.text}
                    className="absolute top-2 right-2 text-[10px] px-2 py-0.5 rounded bg-black/70 font-semibold flex items-center gap-1.5"
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${rq.dot}`} />
                    <span className={rq.color}>{rq.text}</span>
                  </div>
                  {diag && diag.tier === 'Poor' && diag.reason && (
                    <div className="absolute top-8 right-2 max-w-[75%] text-[10px] px-2 py-0.5 rounded bg-amber-950/90 border border-amber-500/40 text-amber-200 truncate">
                      {diag.reason}
                    </div>
                  )}

                  <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between gap-2 px-2.5 py-1 rounded-lg bg-black/65 backdrop-blur-xs text-[11px]">
                    <span className="font-semibold truncate">
                      {tile.name} · <span className="capitalize text-[#9DB0A2]">{tile.role}</span>
                    </span>
                    <span className="shrink-0">
                      {tile.audioMuted || tileHold ? (
                        <MicOff className="w-3.5 h-3.5 text-red-400" />
                      ) : (
                        <Mic className="w-3.5 h-3.5 text-emerald-400" />
                      )}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Live Captions Strip if Active */}
          {captionsActive && (
            <div className="rounded-xl bg-[#15241A] border border-[#2A3D30] px-3.5 py-2.5 text-xs space-y-1">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#6EE7A0]">
                <span className="inline-flex items-center gap-1.5">
                  <Captions className="w-3.5 h-3.5" />
                  Live SAVA Minutes Captions ({transcriptSegments.length} lines captured)
                </span>
                <button
                  type="button"
                  onClick={handleToggleLiveCaptions}
                  className="underline text-[#9DB0A2] hover:text-white cursor-pointer"
                >
                  Stop Captions
                </button>
              </div>
              <p className="text-[#EAF2EC] line-clamp-2">
                {transcriptSegments.length > 0
                  ? `${transcriptSegments[transcriptSegments.length - 1].speakerName}: "${transcriptSegments[transcriptSegments.length - 1].text}"`
                  : 'Listening to active meeting speech for SAVA Minutes...'}
              </p>
            </div>
          )}
        </div>

        {/* Collapsible Side Drawer */}
        {drawerTab !== 'none' && (
          <aside className="w-full lg:w-80 xl:w-96 border-t lg:border-t-0 lg:border-l border-[#2A3D30] bg-[#15241A] flex flex-col max-h-[460px] lg:max-h-none">
            <div className="px-4 py-3 border-b border-[#2A3D30] flex items-center justify-between text-xs font-bold">
              <span>
                {drawerTab === 'chat'
                  ? 'Meeting Chat (Stored Separately)'
                  : drawerTab === 'participants'
                    ? `Participants (${participantCount})`
                    : drawerTab === 'present'
                      ? 'Video Presentation Studio'
                      : 'Audio Equalizer & Host Controls'}
              </span>
              <button
                type="button"
                onClick={() => setDrawerTab('none')}
                className="p-1 text-[#9DB0A2] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {drawerTab === 'chat' && (
              <>
                <div className="flex-1 overflow-y-auto p-3 space-y-2.5 text-xs">
                  {roomMessages.length === 0 ? (
                    <div className="text-center text-[#9DB0A2] py-6">
                      No messages yet. Chat messages are saved separately from video recordings.
                    </div>
                  ) : (
                    roomMessages.map((m) => (
                      <div
                        key={m.id}
                        className="rounded-xl bg-[#1E3125] border border-[#2A3D30] p-2.5 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-bold text-[#6EE7A0]">
                            {m.senderName}{' '}
                            <span className="text-[#9DB0A2] font-normal capitalize">
                              ({m.senderRole})
                            </span>
                          </span>
                          <span className="text-[#9DB0A2] text-[10px]">
                            {m.sentAtIso.slice(11, 16)} UTC
                          </span>
                        </div>
                        <p className="text-[#EAF2EC] whitespace-pre-wrap">{m.message}</p>
                      </div>
                    ))
                  )}
                </div>
                <div className="p-3 border-t border-[#2A3D30] flex items-center gap-2">
                  <input
                    type="text"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleSendChat();
                    }}
                    placeholder="Write a meeting message..."
                    className="flex-1 px-3 py-2 rounded-lg bg-[#0F1A13] border border-[#2A3D30] text-xs text-white focus:outline-none focus:border-[#0E6B38]"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSendChat()}
                    aria-label="Send chat message"
                    className="p-2.5 rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </div>
              </>
            )}

            {drawerTab === 'participants' && (
              <div className="flex-1 overflow-y-auto p-3 space-y-2 text-xs">
                <div className="rounded-xl bg-[#1E3125] p-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {renderMemberAvatar(
                      currentUser.uid,
                      currentUser.displayName,
                      'w-8 h-8 text-xs',
                      'bg-[#0E6B38] text-white'
                    )}
                    <div className="min-w-0">
                      <div className="font-bold flex items-center gap-1.5 truncate">
                        <span className="truncate">{currentUser.displayName} (You)</span>
                        {localHandRaised && <Hand className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                        {localHold && <PauseCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                      </div>
                      <div className="text-[11px] text-[#9DB0A2] capitalize">{currentUser.role}</div>
                    </div>
                  </div>
                  <span className="text-[11px] text-[#6EE7A0] font-semibold shrink-0">
                    {localHold ? 'On Hold' : 'Connected'}
                  </span>
                </div>
                {visibleRemoteTiles.map((tile) => (
                  <div
                    key={tile.identity}
                    className="rounded-xl bg-[#1E3125] p-3 flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {renderMemberAvatar(tile.identity, tile.name, 'w-8 h-8 text-xs')}
                      <div className="min-w-0">
                        <div className="font-semibold truncate flex items-center gap-1.5">
                          <span className="truncate">{tile.name}</span>
                          {tile.isSpeaking && !tile.audioMuted && (
                            <Mic className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          )}
                          {raisedHands[tile.identity] && (
                            <Hand className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          )}
                          {heldParticipants[tile.identity]?.held && (
                            <PauseCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          )}
                        </div>
                        <div className="text-[11px] text-[#9DB0A2] capitalize">{tile.role}</div>
                      </div>
                    </div>
                    {canModerate && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        {raisedHands[tile.identity] && (
                          <button
                            type="button"
                            onClick={() => void handleLowerParticipantHand(tile.identity)}
                            title="Lower raised hand"
                            className="p-1.5 rounded-lg bg-[#0F1A13] hover:bg-[#274030] text-amber-300 cursor-pointer"
                          >
                            <Hand className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            void executeConnectControlApi({
                              meetingId: meeting.meetingId,
                              action: 'mute_participant',
                              targetUid: tile.identity,
                            })
                          }
                          title="Mute participant"
                          className="p-1.5 rounded-lg bg-[#0F1A13] hover:bg-[#274030] text-amber-300 cursor-pointer"
                        >
                          <MicOff className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void executeConnectControlApi({
                              meetingId: meeting.meetingId,
                              action: 'grant_presenter',
                              targetUid: tile.identity,
                            })
                          }
                          title="Grant screen/video presentation permission"
                          className="p-1.5 rounded-lg bg-[#0F1A13] hover:bg-[#274030] text-[#6EE7A0] cursor-pointer"
                        >
                          <MonitorUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void executeConnectControlApi({
                              meetingId: meeting.meetingId,
                              action: 'remove_participant',
                              targetUid: tile.identity,
                            })
                          }
                          title="Remove participant"
                          className="p-1.5 rounded-lg bg-[#0F1A13] hover:bg-red-950 text-red-400 cursor-pointer"
                        >
                          <UserMinus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {drawerTab === 'present' && (
              <div className="flex-1 overflow-y-auto p-3.5 space-y-3 text-xs">
                <p className="text-[#9DB0A2] leading-relaxed">
                  Share your phone screen via the AllyMember app, present an approved MP4/WebM video file directly into the stream, or paste an HTTPS video URL for synchronized playback.
                </p>

                {canScreenShare && (
                  <div className="space-y-1.5 rounded-xl border border-[#2A3D30] bg-[#0F1A13] p-2.5">
                    <a
                      href={allyMemberPresentUri}
                      onClick={handleAllyMemberPresentAnchorClick}
                      className="inline-flex items-center justify-center gap-2 w-full px-3 py-2.5 rounded-xl bg-[#1E3125] hover:bg-[#274030] border border-[#0E6B38] text-[#6EE7A0] font-semibold cursor-pointer no-underline"
                    >
                      <Smartphone className="w-4 h-4" />
                      Share via AllyMember (Translucent Overlay)
                    </a>
                    {allyMemberLaunchStatus && (
                      <p className="text-[11px] text-[#9DB0A2] leading-relaxed">
                        {allyMemberLaunchStatus}
                      </p>
                    )}
                  </div>
                )}

                <label className="block">
                  <span className="inline-flex items-center justify-center gap-2 w-full px-3 py-2.5 rounded-xl bg-[#0E6B38] hover:bg-[#0B572D] text-white font-semibold cursor-pointer">
                    <Film className="w-4 h-4" />
                    Select Approved Video File (MP4/WebM)
                  </span>
                  <input
                    type="file"
                    accept="video/mp4,video/webm,video/*"
                    onChange={handleSelectPresentationFile}
                    className="sr-only"
                  />
                </label>

                {localPresentationUrl && (
                  <div className="space-y-2 rounded-xl border border-[#2A3D30] bg-[#0F1A13] p-2.5">
                    <div className="font-semibold text-[#6EE7A0] truncate">
                      Presenting: {localPresentationTitle}
                    </div>
                    <video
                      ref={localPresentationVideoRef}
                      src={localPresentationUrl}
                      controls
                      playsInline
                      className="w-full rounded-lg max-h-40 bg-black"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void localPresentationVideoRef.current?.play()}
                        className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-lg bg-[#1E3125] font-semibold cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5" /> Play
                      </button>
                      <button
                        type="button"
                        onClick={() => localPresentationVideoRef.current?.pause()}
                        className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-lg bg-[#1E3125] font-semibold cursor-pointer"
                      >
                        <Pause className="w-3.5 h-3.5" /> Pause
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleStopPresentation()}
                        className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-lg bg-red-900/60 text-red-200 font-semibold cursor-pointer"
                      >
                        <Square className="w-3.5 h-3.5" /> Stop
                      </button>
                    </div>
                  </div>
                )}

                <div className="pt-2 border-t border-[#2A3D30] space-y-2">
                  <div className="font-semibold text-[#EAF2EC]">Or Sync via HTTPS Video URL</div>
                  <input
                    type="url"
                    value={sharedPresentationUrlInput}
                    onChange={(e) => setSharedPresentationUrlInput(e.target.value)}
                    placeholder="https://.../group-presentation.mp4"
                    className="w-full px-3 py-2 rounded-lg bg-[#0F1A13] border border-[#2A3D30] text-white"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void handleStartUrlPresentation()}
                      className="flex-1 py-2 rounded-lg bg-[#1E3125] hover:bg-[#274030] font-semibold cursor-pointer"
                    >
                      Play Synced URL
                    </button>
                    {syncedPresentation && (
                      <button
                        type="button"
                        onClick={() => void handleStopPresentation()}
                        className="px-3 py-2 rounded-lg bg-red-900/60 text-red-200 font-semibold cursor-pointer"
                      >
                        Stop
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {drawerTab === 'controls' && (
              <div className="flex-1 overflow-y-auto p-3.5 space-y-3 text-xs">
                {/* Master Meeting Volume Control (Capped Safely at 100%) */}
                <div className="space-y-2 rounded-xl bg-[#1E3125] p-3 border border-[#2A3D30]">
                  <div className="font-semibold flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5">
                      <Volume2 className="w-4 h-4 text-[#6EE7A0]" />
                      Master Meeting Volume
                    </span>
                    <span className="font-mono-num text-[#6EE7A0]">
                      {Math.round(masterVolume * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round(masterVolume * 100)}
                    onChange={(e) => {
                      const next = clampSafeVolume(Number(e.target.value) / 100, 0.9);
                      setMasterVolume(next);
                      saveStoredAudioPreference(MASTER_VOLUME_STORAGE_KEY, String(next));
                    }}
                    className="w-full accent-[#0E6B38] cursor-pointer"
                    aria-label="Master meeting volume"
                  />
                  <div className="flex gap-1.5">
                    {[
                      { label: 'Quiet (70%)', val: 0.7 },
                      { label: 'Balanced (90%)', val: 0.9 },
                      { label: 'Full (100%)', val: 1.0 },
                    ].map((opt) => (
                      <button
                        key={opt.val}
                        type="button"
                        onClick={() => {
                          setMasterVolume(opt.val);
                          saveStoredAudioPreference(MASTER_VOLUME_STORAGE_KEY, String(opt.val));
                        }}
                        className={`flex-1 py-1.5 px-2 rounded-lg text-[11px] font-semibold cursor-pointer ${
                          Math.abs(masterVolume - opt.val) < 0.03
                            ? 'bg-[#0E6B38] text-white'
                            : 'bg-[#0F1A13] border border-[#2A3D30] text-[#9DB0A2]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Individual Participant Volume Controls */}
                <div className="space-y-2 rounded-xl bg-[#1E3125] p-3 border border-[#2A3D30]">
                  <div className="font-semibold flex items-center gap-1.5">
                    <Users className="w-4 h-4 text-[#6EE7A0]" />
                    Individual Member Volume
                  </div>
                  {visibleRemoteTiles.length === 0 ? (
                    <p className="text-[11px] text-[#9DB0A2]">
                      Per-member sliders appear automatically as other participants join.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {visibleRemoteTiles.map((tile) => {
                        const pVol = participantVolumes[tile.identity] ?? 1.0;
                        const pLocalMuted = Boolean(participantLocalMutes[tile.identity]);
                        const diag = participantAudioDiag[tile.identity];
                        const tierInfo = tierDisplayStyle(diag?.tier || qualityToTier(tile.quality));
                        return (
                          <div
                            key={tile.identity}
                            className="rounded-lg bg-[#0F1A13] border border-[#2A3D30] p-2 space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="font-semibold truncate">{tile.name}</div>
                                <div className={`text-[10px] ${tierInfo.color}`}>
                                  {tierInfo.text}
                                  {diag && diag.incomingBitrateKbps > 0
                                    ? ` · ${diag.incomingBitrateKbps} kbps · ${diag.packetLossPct}% loss`
                                    : ''}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  setParticipantLocalMutes((prev) => ({
                                    ...prev,
                                    [tile.identity]: !prev[tile.identity],
                                  }))
                                }
                                title={pLocalMuted ? 'Unmute for me' : 'Mute for me'}
                                className={`p-1.5 rounded-lg cursor-pointer ${
                                  pLocalMuted
                                    ? 'bg-red-900/70 text-red-200'
                                    : 'bg-[#1E3125] text-[#6EE7A0]'
                                }`}
                              >
                                {pLocalMuted ? (
                                  <VolumeX className="w-3.5 h-3.5" />
                                ) : (
                                  <Volume2 className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                            <div className="flex items-center gap-2">
                              <input
                                type="range"
                                min={0}
                                max={100}
                                step={5}
                                value={pLocalMuted ? 0 : Math.round(pVol * 100)}
                                onChange={(e) => {
                                  const nextVol = clampSafeVolume(Number(e.target.value) / 100, 1.0);
                                  setParticipantLocalMutes((prev) => ({
                                    ...prev,
                                    [tile.identity]: nextVol === 0,
                                  }));
                                  setParticipantVolumes((prev) => {
                                    const nextMap = { ...prev, [tile.identity]: nextVol };
                                    saveStoredParticipantVolumes(nextMap);
                                    return nextMap;
                                  });
                                }}
                                className="flex-1 accent-[#0E6B38] cursor-pointer"
                                aria-label={`Volume for ${tile.name}`}
                              />
                              <span className="font-mono-num text-[10px] w-9 text-right text-[#9DB0A2]">
                                {pLocalMuted ? '0%' : `${Math.round(pVol * 100)}%`}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Microphone & Speaker Device Routing */}
                <div className="space-y-2.5 rounded-xl bg-[#1E3125] p-3 border border-[#2A3D30]">
                  <div className="font-semibold flex items-center gap-1.5">
                    <Headphones className="w-4 h-4 text-[#6EE7A0]" />
                    Microphone &amp; Speaker Routing
                  </div>
                  {audioInputs.length > 0 && (
                    <label className="block space-y-1">
                      <span className="text-[11px] text-[#9DB0A2]">Microphone Input</span>
                      <select
                        value={selectedMicId}
                        onChange={(e) => void handleSelectMicDevice(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[#0F1A13] border border-[#2A3D30] text-white"
                      >
                        <option value="">System Default Microphone</option>
                        {audioInputs.map((dev) => (
                          <option key={dev.deviceId} value={dev.deviceId}>
                            {dev.label || `Microphone (${dev.deviceId.slice(0, 6)})`}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  {audioOutputs.length > 0 && (
                    <label className="block space-y-1">
                      <span className="text-[11px] text-[#9DB0A2]">Speaker / Bluetooth Output</span>
                      <select
                        value={selectedSinkId}
                        onChange={(e) => void handleSelectSpeakerDevice(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[#0F1A13] border border-[#2A3D30] text-white"
                      >
                        <option value="">System Default Speaker</option>
                        {audioOutputs.map((dev) => (
                          <option key={dev.deviceId} value={dev.deviceId}>
                            {dev.label || `Speaker (${dev.deviceId.slice(0, 6)})`}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    <a
                      href={audioAssistUri}
                      onClick={handleOpenAllyMemberAudioAssist}
                      aria-disabled={audioAssistBusy}
                      className={`w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg bg-[#0F1A13] hover:bg-[#274030] border border-[#0E6B38]/60 text-[#6EE7A0] font-semibold cursor-pointer no-underline ${
                        audioAssistBusy ? 'opacity-60' : ''
                      }`}
                    >
                      <Smartphone className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {audioAssistBusy ? 'Starting...' : 'Audio Helper (AllyMember)'}
                      </span>
                    </a>
                    <a
                      href={allyMemberPipUri}
                      onClick={handleOpenAllyMemberPip}
                      aria-disabled={pipLaunchBusy}
                      className={`w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg bg-[#0F1A13] hover:bg-[#274030] border border-[#0E6B38]/60 text-[#6EE7A0] font-semibold cursor-pointer no-underline ${
                        pipLaunchBusy ? 'opacity-60' : ''
                      }`}
                    >
                      <MonitorUp className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {pipLaunchBusy ? 'Opening PiP...' : 'Float PiP (AllyMember)'}
                      </span>
                    </a>
                  </div>
                  {audioAssistStatus && (
                    <p className="text-[11px] text-[#9DB0A2] leading-snug">{audioAssistStatus}</p>
                  )}
                </div>

                {/* Live Audio Diagnostics & Self-Test */}
                <div className="space-y-2.5 rounded-xl bg-[#1E3125] p-3 border border-[#2A3D30]">
                  <div className="font-semibold flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5">
                      <Activity className="w-4 h-4 text-[#6EE7A0]" />
                      Audio Health &amp; Self-Test
                    </span>
                    <span className={`text-[11px] font-bold ${myQualityBadge.color}`}>
                      {localAudioDiag.tier}
                    </span>
                  </div>

                  {/* Live Mic Input Level Bar */}
                  <div className="space-y-1">
                    <div className="flex justify-between text-[10px] text-[#9DB0A2]">
                      <span>Mic Input ({localAudioDiag.micLevel.dbfs} dBFS)</span>
                      <span className="capitalize">{localAudioDiag.micLevel.classification}</span>
                    </div>
                    <div className="h-2 rounded-full bg-[#0F1A13] overflow-hidden border border-[#2A3D30]">
                      <div
                        className={`h-full transition-all duration-150 ${
                          localAudioDiag.micLevel.classification === 'clipped'
                            ? 'bg-red-500'
                            : localAudioDiag.micLevel.classification === 'weak'
                              ? 'bg-amber-400'
                              : 'bg-emerald-400'
                        }`}
                        style={{
                          width: `${Math.min(100, Math.max(4, Math.round(localAudioDiag.micLevel.rms * 420)))}%`,
                        }}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5 text-[10px] font-mono-num">
                    <div className="rounded bg-[#0F1A13] px-2 py-1">
                      <div className="text-[#9DB0A2]">Uplink</div>
                      <div>{localAudioDiag.outgoingBitrateKbps} kbps</div>
                    </div>
                    <div className="rounded bg-[#0F1A13] px-2 py-1">
                      <div className="text-[#9DB0A2]">Loss / Jitter</div>
                      <div>
                        {localAudioDiag.packetLossPct}% / {Math.round(localAudioDiag.jitterMs)}ms
                      </div>
                    </div>
                    <div className="rounded bg-[#0F1A13] px-2 py-1">
                      <div className="text-[#9DB0A2]">RTT</div>
                      <div>{localAudioDiag.rttMs} ms</div>
                    </div>
                  </div>

                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={speakerTestPlaying}
                      onClick={() => void handlePlaySpeakerTestTone()}
                      className="flex-1 py-2 px-2.5 rounded-lg bg-[#0F1A13] hover:bg-[#274030] border border-[#2A3D30] text-[#6EE7A0] font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {speakerTestPlaying ? 'Playing Chime...' : 'Test Speaker'}
                    </button>
                    <button
                      type="button"
                      disabled={micSelfTestState !== 'idle'}
                      onClick={() => void handleRunMicLoopbackTest()}
                      className="flex-1 py-2 px-2.5 rounded-lg bg-[#0F1A13] hover:bg-[#274030] border border-[#2A3D30] text-[#6EE7A0] font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {micSelfTestState === 'recording'
                        ? 'Recording 2.5s...'
                        : micSelfTestState === 'playing'
                          ? 'Playing Back...'
                          : 'Test Mic (2.5s)'}
                    </button>
                  </div>
                  {micSelfTestMessage && (
                    <p className="text-[11px] text-[#9DB0A2]">{micSelfTestMessage}</p>
                  )}
                </div>

                {/* Recording Control with Live Consent Gate */}
                {canRecordMeeting && (
                  <div className="space-y-2 rounded-xl bg-[#1E3125] p-3 border border-[#2A3D30]">
                    <div className="font-bold flex items-center gap-1.5">
                      <CircleDot className="w-4 h-4 text-red-400" />
                      Cloud Meeting Recording (Egress)
                    </div>
                    {consentGate.allowed ? (
                      <div className="text-[11px] text-[#6EE7A0] flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        All active participants granted recording consent.
                      </div>
                    ) : (
                      <div className="text-[11px] text-amber-300 space-y-0.5">
                        {consentGate.missingConsentNames.length > 0 && (
                          <div>Waiting consent: {consentGate.missingConsentNames.join(', ')}</div>
                        )}
                        {consentGate.declinedNames.length > 0 && (
                          <div className="text-red-300">
                            Declined/withdrawn: {consentGate.declinedNames.join(', ')}
                          </div>
                        )}
                      </div>
                    )}
                    {meeting.recordingActive ? (
                      <button
                        type="button"
                        onClick={() => void handleStopRecording()}
                        className="w-full py-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold cursor-pointer"
                      >
                        Stop Recording
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={!consentGate.allowed}
                        onClick={() => void handleStartRecording()}
                        className="w-full py-2.5 rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] disabled:opacity-45 text-white font-bold cursor-pointer"
                      >
                        Start Cloud Recording
                      </button>
                    )}
                  </div>
                )}

                {canModerate && (
                  <div className="space-y-2 rounded-xl bg-[#1E3125] p-3 border border-[#2A3D30]">
                    <div className="font-bold flex items-center gap-1.5">
                      <ShieldAlert className="w-4 h-4 text-[#FBBF24]" />
                      Chairperson Room Policies
                    </div>
                    <label className="flex items-center justify-between gap-2 cursor-pointer">
                      <span>Allow all members to share screens</span>
                      <input
                        type="checkbox"
                        checked={meeting.allowMemberScreenShare}
                        onChange={(e) =>
                          void executeConnectControlApi({
                            meetingId: meeting.meetingId,
                            action: 'toggle_member_screenshare',
                            allowMemberScreenShare: e.target.checked,
                          })
                        }
                        className="accent-[#0E6B38]"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => void handleEndMeetingForAll()}
                      className="w-full py-2.5 rounded-lg bg-red-700 hover:bg-red-800 text-white font-bold cursor-pointer"
                    >
                      End Meeting for Everyone
                    </button>
                  </div>
                )}
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Quick Emoji Reaction Tray Popover */}
      {showReactionTray && (
        <div className="px-3 py-2 bg-[#1A2D21] border-t border-[#2A3D30] flex items-center justify-center gap-2">
          {CONNECT_QUICK_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => void handleSendReaction(emoji)}
              className="w-10 h-10 rounded-xl bg-[#132219] hover:bg-[#274030] border border-[#2A3D30] text-lg flex items-center justify-center cursor-pointer transition-transform active:scale-95"
              title={`Send ${emoji} reaction`}
            >
              {emoji}
            </button>
          ))}
        </div>
      )}

      {/* Large Android-Friendly Bottom Controls Dock */}
      <div className="px-3 py-3 bg-[#15241A] border-t border-[#2A3D30] flex flex-wrap items-center justify-center gap-2 sm:gap-2.5">
        <button
          type="button"
          onClick={() => void handleToggleMic()}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[46px] rounded-xl text-xs font-bold cursor-pointer ${
            micOn && !localHold
              ? 'bg-[#1E3125] hover:bg-[#274030] text-white'
              : 'bg-red-600 hover:bg-red-700 text-white'
          }`}
        >
          {micOn && !localHold ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
          <span>{micOn && !localHold ? 'Mute' : 'Unmute'}</span>
        </button>

        <button
          type="button"
          onClick={() => void handleToggleCam()}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[46px] rounded-xl text-xs font-bold cursor-pointer ${
            camOn
              ? 'bg-[#1E3125] hover:bg-[#274030] text-white'
              : 'bg-red-600 hover:bg-red-700 text-white'
          }`}
        >
          {camOn ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
          <span>{camOn ? 'Camera' : 'Cam Off'}</span>
        </button>

        {camOn && (
          <button
            type="button"
            onClick={() => void handleSwitchCamera()}
            title="Switch front/rear camera"
            className="inline-flex items-center gap-1.5 px-3 py-2.5 min-h-[46px] rounded-xl bg-[#1E3125] hover:bg-[#274030] text-xs font-semibold cursor-pointer"
          >
            <SwitchCamera className="w-4 h-4" />
            <span className="hidden sm:inline">Flip Cam</span>
          </button>
        )}

        {/* Hold / Resume Meeting Button */}
        <button
          type="button"
          onClick={() => void (localHold ? resumeFromHoldMode() : engageHoldMode('manual'))}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[46px] rounded-xl text-xs font-bold cursor-pointer ${
            localHold
              ? 'bg-amber-600 hover:bg-amber-700 text-white'
              : 'bg-[#1E3125] hover:bg-[#274030] text-white'
          }`}
        >
          {localHold ? <PlayCircle className="w-4 h-4" /> : <PauseCircle className="w-4 h-4" />}
          <span>{localHold ? 'Resume' : 'Hold'}</span>
        </button>

        {/* Raise / Lower Hand */}
        <button
          type="button"
          onClick={() => void handleToggleHandRaise()}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[46px] rounded-xl text-xs font-bold cursor-pointer ${
            localHandRaised
              ? 'bg-amber-500 text-black'
              : 'bg-[#1E3125] hover:bg-[#274030] text-white'
          }`}
        >
          <Hand className="w-4 h-4" />
          <span className="hidden sm:inline">{localHandRaised ? 'Lower Hand' : 'Raise Hand'}</span>
        </button>

        {/* Emoji Reactions */}
        <button
          type="button"
          onClick={() => setShowReactionTray((s) => !s)}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[46px] rounded-xl text-xs font-bold cursor-pointer ${
            showReactionTray
              ? 'bg-[#0E6B38] text-white'
              : 'bg-[#1E3125] hover:bg-[#274030] text-white'
          }`}
        >
          <Smile className="w-4 h-4" />
          <span className="hidden sm:inline">React</span>
        </button>

        {/* Live SAVA Captions */}
        {(isChairOrAdmin || isSecretary) && (
          <button
            type="button"
            onClick={handleToggleLiveCaptions}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[46px] rounded-xl text-xs font-bold cursor-pointer ${
              captionsActive
                ? 'bg-[#0E6B38] text-white'
                : 'bg-[#1E3125] hover:bg-[#274030] text-white'
            }`}
          >
            <Captions className="w-4 h-4" />
            <span className="hidden sm:inline">{captionsActive ? 'Captions On' : 'Captions'}</span>
          </button>
        )}

        {canScreenShare && !screenOn && !screenShareSupport.supported && screenShareSupport.isAndroid ? (
          <a
            href={allyMemberPresentUri}
            onClick={handleAllyMemberPresentAnchorClick}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[46px] rounded-xl text-xs font-bold cursor-pointer no-underline bg-[#1E3125] hover:bg-[#274030] border border-[#0E6B38]/60 text-[#6EE7A0]"
            title="Share your Android screen via AllyMember translucent overlay"
          >
            <MonitorUp className="w-4 h-4" />
            <span className="hidden sm:inline">Share Screen</span>
          </a>
        ) : (
          <button
            type="button"
            onClick={() => void handleToggleScreenShare()}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[46px] rounded-xl text-xs font-bold cursor-pointer ${
              screenOn
                ? 'bg-[#0E6B38] text-white'
                : 'bg-[#1E3125] hover:bg-[#274030] text-white'
            }`}
          >
            <MonitorUp className="w-4 h-4" />
            <span className="hidden sm:inline">{screenOn ? 'Stop Share' : 'Share Screen'}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setDrawerTab((d) => (d === 'present' ? 'none' : 'present'))}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[46px] rounded-xl text-xs font-bold cursor-pointer ${
            drawerTab === 'present'
              ? 'bg-[#0E6B38] text-white'
              : 'bg-[#1E3125] hover:bg-[#274030] text-white'
          }`}
        >
          <Film className="w-4 h-4" />
          <span className="hidden sm:inline">Present Video</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setDrawerTab((d) => (d === 'chat' ? 'none' : 'chat'));
            setUnreadChatCount(0);
          }}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[46px] rounded-xl text-xs font-bold cursor-pointer relative ${
            drawerTab === 'chat'
              ? 'bg-[#0E6B38] text-white'
              : 'bg-[#1E3125] hover:bg-[#274030] text-white'
          }`}
        >
          <MessageSquare className="w-4 h-4" />
          <span>Chat ({roomMessages.length})</span>
          {unreadChatCount > 0 && (
            <span className="absolute -top-1.5 -right-1.5 px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-bold animate-pulse">
              {unreadChatCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setDrawerTab((d) => (d === 'participants' ? 'none' : 'participants'))}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[46px] rounded-xl text-xs font-bold cursor-pointer ${
            drawerTab === 'participants'
              ? 'bg-[#0E6B38] text-white'
              : 'bg-[#1E3125] hover:bg-[#274030] text-white'
          }`}
        >
          <Users className="w-4 h-4" />
          <span className="hidden sm:inline">Members</span>
        </button>

        <button
          type="button"
          onClick={() => setDrawerTab((d) => (d === 'controls' ? 'none' : 'controls'))}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[46px] rounded-xl text-xs font-bold cursor-pointer ${
            drawerTab === 'controls'
              ? 'bg-[#0E6B38] text-white'
              : 'bg-[#1E3125] hover:bg-[#274030] text-white'
          }`}
        >
          {canRecordMeeting || canModerate ? (
            <ShieldCheck className="w-4 h-4" />
          ) : (
            <Camera className="w-4 h-4" />
          )}
          <span className="hidden sm:inline">Host &amp; Audio</span>
        </button>

        {connState === ConnectionState.Disconnected && (
          <button
            type="button"
            onClick={() => void connectToRoom(joinAudioOnly)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[46px] rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            Reconnect
          </button>
        )}

        <button
          type="button"
          onClick={() => void handleLeave()}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[46px] rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer"
        >
          <PhoneOff className="w-4 h-4" />
          Leave
        </button>
      </div>
    </div>
  );
}
