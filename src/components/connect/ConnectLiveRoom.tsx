import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  ConnectionQuality,
  ConnectionState,
  LocalAudioTrack,
  LocalVideoTrack,
  Room,
  RoomEvent,
  Track,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
} from 'livekit-client';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  CircleDot,
  Copy,
  Film,
  Lock,
  MessageSquare,
  Mic,
  MicOff,
  MonitorUp,
  Pause,
  PhoneOff,
  Play,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  SwitchCamera,
  UserCheck,
  UserMinus,
  Users,
  Video,
  VideoOff,
  Volume2,
  Wifi,
  X,
} from 'lucide-react';
import type {
  ConnectChatMessageRecord,
  ConnectConsentDecision,
  ConnectConsentRecord,
  ConnectMeetingRecord,
  ConnectParticipantRecord,
  UserAccount,
} from '../../types/portal';
import {
  detectBrowserScreenShareSupport,
  evaluateRecordingConsentGate,
} from '../../lib/connectHelpers';
import {
  executeConnectControlApi,
  fetchLiveKitRoomTokenApi,
  recordConnectAttendanceJoin,
  recordConnectAttendanceLeave,
  sendConnectChatMessage,
  startConnectRecordingApi,
  stopConnectRecordingApi,
  upsertConnectConsent,
  upsertConnectParticipantState,
} from '../../lib/connectService';

interface ConnectLiveRoomProps {
  meeting: ConnectMeetingRecord;
  currentUser: UserAccount;
  participants: ConnectParticipantRecord[];
  consents: ConnectConsentRecord[];
  chatMessages: ConnectChatMessageRecord[];
  onLeaveRoom: () => void;
  onOpenSavaMinutes: (meeting: ConnectMeetingRecord) => void;
}

interface RemoteTileState {
  identity: string;
  name: string;
  role: string;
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

function RemoteAudioElement({
  track,
  sinkId,
}: {
  track: RemoteTrack;
  sinkId: string;
}) {
  const ref = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const el = ref.current as (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (!el) return;
    track.attach(el);
    if (sinkId && typeof el.setSinkId === 'function') {
      void el.setSinkId(sinkId).catch(() => undefined);
    }
    return () => {
      track.detach(el);
    };
  }, [sinkId, track]);

  return <audio ref={ref} autoPlay />;
}

function qualityLabel(q: ConnectionQuality): { text: string; color: string } {
  switch (q) {
    case ConnectionQuality.Excellent:
      return { text: 'Excellent', color: 'text-emerald-400' };
    case ConnectionQuality.Good:
      return { text: 'Good', color: 'text-emerald-300' };
    case ConnectionQuality.Poor:
      return { text: 'Poor', color: 'text-amber-400' };
    case ConnectionQuality.Lost:
      return { text: 'Reconnecting', color: 'text-red-400' };
    default:
      return { text: 'Connected', color: 'text-[#9DB0A2]' };
  }
}

export function ConnectLiveRoom({
  meeting,
  currentUser,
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

  const [room] = useState(
    () =>
      new Room({
        adaptiveStream: true,
        dynacast: true,
        reconnectPolicy: {
          nextRetryDelayInMs: (ctx) => {
            if (ctx.retryCount > 6) return null;
            return Math.min(8000, 1000 * (ctx.retryCount + 1));
          },
        },
      })
  );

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
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [screenOn, setScreenOn] = useState(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [localCameraTrack, setLocalCameraTrack] = useState<LocalVideoTrack | null>(null);
  const [canScreenShare, setCanScreenShare] = useState(false);
  const [remoteTiles, setRemoteTiles] = useState<RemoteTileState[]>([]);
  const [localQuality, setLocalQuality] = useState<ConnectionQuality>(ConnectionQuality.Good);

  // Audio Outputs
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedSinkId, setSelectedSinkId] = useState('');

  // Drawers & Modals
  const [drawerTab, setDrawerTab] = useState<'none' | 'chat' | 'participants' | 'present' | 'controls'>(
    'none'
  );
  const [chatInput, setChatInput] = useState('');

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
  const screenShareSupport = useMemo(() => detectBrowserScreenShareSupport(), []);

  const refreshRemoteTiles = useCallback(() => {
    const tiles: RemoteTileState[] = [];
    room.remoteParticipants.forEach((p: RemoteParticipant) => {
      let role = 'member';
      try {
        const meta = JSON.parse(p.metadata || '{}') as { role?: string };
        if (meta.role) role = meta.role;
      } catch {
        // Ignore invalid metadata JSON
      }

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
          if (pub.track) audioTracks.push(pub.track);
        }
      });

      tiles.push({
        identity: p.identity,
        name: p.name || 'Success Allies Member',
        role,
        cameraTrack,
        screenTrack,
        audioTracks,
        audioMuted,
        videoMuted,
        isSpeaking: p.isSpeaking,
        quality: p.connectionQuality,
      });
    });
    setRemoteTiles(tiles);
  }, [room]);

  // Enumerate speaker / audio output devices where supported
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
    void navigator.mediaDevices
      .enumerateDevices()
      .then((devices) => {
        setAudioOutputs(devices.filter((d) => d.kind === 'audiooutput'));
      })
      .catch(() => undefined);
  }, []);

  // LiveKit Room Listeners
  useEffect(() => {
    const handleStateChanged = (state: ConnectionState) => {
      setConnState(state);
      if (state === ConnectionState.Reconnecting) {
        setStatusNotice('Network interrupted — automatically reconnecting to Success Allies Connect...');
      } else if (state === ConnectionState.Connected) {
        setStatusNotice('');
      }
    };
    const handleTrackChange = () => {
      const camPub = room.localParticipant.getTrackPublication(Track.Source.Camera);
      setLocalCameraTrack((camPub?.videoTrack as LocalVideoTrack) || null);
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
        }
      } catch {
        // Ignore malformed data packets
      }
    };
    const handleDisconnected = () => {
      setConnState(ConnectionState.Disconnected);
      if (joinedSuccessfullyRef.current) {
        joinedSuccessfullyRef.current = false;
        void recordConnectAttendanceLeave({
          meetingId: meeting.meetingId,
          user: currentUser,
        }).catch(() => undefined);
        void upsertConnectParticipantState({
          meetingId: meeting.meetingId,
          user: currentUser,
          isConnected: false,
          audioEnabled: false,
          videoEnabled: false,
          screenSharing: false,
          waitingAdmission: false,
          admitted: true,
        }).catch(() => undefined);
      }
    };

    room.on(RoomEvent.ConnectionStateChanged, handleStateChanged);
    room.on(RoomEvent.ParticipantConnected, refreshRemoteTiles);
    room.on(RoomEvent.ParticipantDisconnected, refreshRemoteTiles);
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

    return () => {
      room.off(RoomEvent.ConnectionStateChanged, handleStateChanged);
      room.off(RoomEvent.ParticipantConnected, refreshRemoteTiles);
      room.off(RoomEvent.ParticipantDisconnected, refreshRemoteTiles);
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
  }, [currentUser, meeting.meetingId, refreshRemoteTiles, room]);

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
      setRoomError('');
      setWaitingAdmission(false);
      setConnState(ConnectionState.Connecting);

      try {
        await upsertConnectConsent({
          meetingId: meeting.meetingId,
          user: currentUser,
          recordingConsent: recChoice,
          aiTranscriptionConsent: aiChoice,
        });

        // If recording is actively running and member declined recording, block joining recorded session or warn clearly
        if (meeting.recordingActive && recChoice !== 'granted') {
          setConnState(ConnectionState.Disconnected);
          setRoomError(
            'This meeting is currently being recorded. Because you declined recording consent, you cannot join until the Chairperson stops recording or you grant consent.'
          );
          return;
        }

        const tokenRes = await fetchLiveKitRoomTokenApi(meeting.meetingId);
        setCanScreenShare(tokenRes.permissions.canScreenShare);

        if (meeting.status === 'scheduled' && (isChairOrAdmin || isSecretary)) {
          void executeConnectControlApi({
            meetingId: meeting.meetingId,
            action: 'set_live',
          }).catch(() => undefined);
        }

        await room.connect(tokenRes.wsUrl, tokenRes.token);
        joinedSuccessfullyRef.current = true;

        try {
          await room.localParticipant.setMicrophoneEnabled(true);
          setMicOn(true);
        } catch {
          setMicOn(false);
          setStatusNotice('Microphone access was blocked by the browser. Check browser mic permissions.');
        }

        if (!audioOnly) {
          try {
            await room.localParticipant.setCameraEnabled(true, { facingMode });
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
            audioEnabled: true,
            videoEnabled: !audioOnly,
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
      refreshRemoteTiles,
      room,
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

  const handleToggleMic = async () => {
    const next = !micOn;
    try {
      await room.localParticipant.setMicrophoneEnabled(next);
      setMicOn(next);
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
    }
  };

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

  const handleToggleScreenShare = async () => {
    if (!canScreenShare) {
      setStatusNotice(
        'Screen sharing is currently limited to Chairperson, Secretary, Treasurer, or granted presenters.'
      );
      return;
    }
    if (!screenOn && !screenShareSupport.supported) {
      setStatusNotice(screenShareSupport.reason);
      return;
    }
    const next = !screenOn;
    try {
      await room.localParticipant.setScreenShareEnabled(next);
      setScreenOn(next);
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
      setStatusNotice(
        screenShareSupport.isAndroid
          ? `Android screen share notice: ${msg}. You can use Video Presentation to share a recorded clip instead.`
          : msg
      );
    }
  };

  const broadcastPresentationSync = useCallback(
    async (state: SyncedPresentationState) => {
      setSyncedPresentation(state.active ? state : null);
      if (room.state !== ConnectionState.Connected) return;
      const payload = new TextEncoder().encode(
        JSON.stringify({ type: 'video_presentation_sync', presentation: state })
      );
      await room.localParticipant.publishData(payload, { reliable: true });
    },
    [room]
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

    // Wait a tick for video element to load metadata, then captureStream into LiveKit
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

  const handleLeave = async () => {
    if (publishedPresentationTracksRef.current.video || publishedPresentationTracksRef.current.audio) {
      await handleStopPresentation().catch(() => undefined);
    }
    await room.disconnect().catch(() => undefined);
    onLeaveRoom();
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

  const activeScreenShareTile = remoteTiles.find((t) => Boolean(t.screenTrack));
  const roomMessages = chatMessages.filter((c) => c.meetingId === meeting.meetingId);
  const myQualityBadge = qualityLabel(localQuality);
  const participantCount =
    connState === ConnectionState.Connected ? remoteTiles.length + 1 : remoteTiles.length;

  // Screen 1: Pre-Join Consent & Audio-Only Option
  if (!consentConfirmed || (connState === ConnectionState.Disconnected && !waitingAdmission)) {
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
              {meeting.scheduledDate} at {meeting.startTime} (EAT) · Hosted by {meeting.createdByName}
            </p>
          </div>
          <button
            type="button"
            onClick={onLeaveRoom}
            className="px-3 py-1.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold cursor-pointer"
          >
            Back
          </button>
        </div>

        {meeting.agenda && (
          <div className="rounded-xl bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] p-3.5 text-xs space-y-1">
            <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">Meeting Agenda</div>
            <p className="text-[#4B5E52] dark:text-[#9DB0A2] whitespace-pre-line">{meeting.agenda}</p>
          </div>
        )}

        {/* Explicit Recording & AI Consents */}
        <div className="space-y-3 rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] p-4 bg-[#FAFAF8] dark:bg-[#132018]">
          <div className="font-semibold text-xs text-[#14231B] dark:text-[#EAF2EC] flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
            Privacy &amp; Recording Consent Preferences
          </div>
          <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
            Success Allies Connect never records silently. You may change or withdraw consent at any time inside the room.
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
            onClick={() => {
              setConsentConfirmed(true);
              void connectToRoom(joinAudioOnly);
            }}
            className="inline-flex items-center gap-2 px-5 py-3 min-h-[48px] rounded-xl bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs sm:text-sm font-bold cursor-pointer"
          >
            <Video className="w-4 h-4" />
            Enter Live Meeting Room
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
    <div className="rounded-2xl border border-[#2A3D30] bg-[#0F1A13] text-[#EAF2EC] overflow-hidden flex flex-col min-h-[76vh]">
      {/* Hidden Remote Audio Renderers */}
      <div className="hidden" aria-hidden="true">
        {remoteTiles.flatMap((tile) =>
          tile.audioTracks.map((track) => (
            <RemoteAudioElement key={track.sid} track={track} sinkId={selectedSinkId} />
          ))
        )}
      </div>

      {/* Top Meeting Bar */}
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

          {(isChairOrAdmin || isSecretary) && (
            <button
              type="button"
              onClick={() => onOpenSavaMinutes(meeting)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1E3125] hover:bg-[#274030] border border-emerald-700/60 text-[#6EE7A0] text-[11px] font-semibold cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              SAVA Minutes
            </button>
          )}
        </div>
      </div>

      {/* Status Notice Banner */}
      {statusNotice && (
        <div className="px-4 py-2 bg-amber-950/60 border-b border-amber-700/50 text-amber-200 text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
            <span>{statusNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusNotice('')}
            className="text-amber-300 hover:underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Waiting Admission Quick Banner for Chairperson */}
      {canModerate && waitingMembers.length > 0 && (
        <div className="px-4 py-2.5 bg-emerald-950/60 border-b border-emerald-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-[#6EE7A0]">
            {waitingMembers.length} verified member(s) waiting in lobby: {waitingMembers.map((w) => w.memberName).join(', ')}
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

      {/* Main Stage + Optional Side Drawer */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0">
        <div className="flex-1 p-3 sm:p-4 flex flex-col gap-3 overflow-y-auto">
          {/* Active Screen Share / Video Presentation Spotlight */}
          {activeScreenShareTile?.screenTrack && (
            <div className="rounded-xl border border-emerald-700/60 bg-black overflow-hidden">
              <div className="px-3 py-1.5 bg-[#15241A] text-xs font-semibold flex items-center justify-between">
                <span>Presentation / Screen Share — {activeScreenShareTile.name}</span>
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

          {/* Responsive 10-15+ Participant Video Grid */}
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
            <div className="relative rounded-xl border border-[#2A3D30] bg-[#16261C] overflow-hidden min-h-[180px] flex items-center justify-center">
              {camOn && localCameraTrack ? (
                <RemoteVideoCanvas track={localCameraTrack} muted />
              ) : (
                <div className="flex flex-col items-center gap-2 p-4 text-center">
                  <div className="w-14 h-14 rounded-full bg-[#0E6B38] text-white font-display font-bold text-lg flex items-center justify-center">
                    {currentUser.displayName.slice(0, 2).toUpperCase()}
                  </div>
                  <span className="text-xs text-[#9DB0A2]">
                    {camOn ? 'Initializing camera...' : 'Audio-Only Mode'}
                  </span>
                </div>
              )}

              <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between gap-2 px-2.5 py-1 rounded-lg bg-black/65 backdrop-blur-xs text-[11px]">
                <span className="font-semibold truncate">
                  {currentUser.displayName} (You · {currentUser.role})
                </span>
                <span className="shrink-0">
                  {micOn ? (
                    <Mic className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <MicOff className="w-3.5 h-3.5 text-red-400" />
                  )}
                </span>
              </div>
            </div>

            {/* Remote Participant Tiles */}
            {remoteTiles.map((tile) => {
              const rq = qualityLabel(tile.quality);
              return (
                <div
                  key={tile.identity}
                  className={`relative rounded-xl border bg-[#16261C] overflow-hidden min-h-[180px] flex items-center justify-center ${
                    tile.isSpeaking
                      ? 'border-[#4FBF7A] ring-2 ring-[#4FBF7A]/50'
                      : 'border-[#2A3D30]'
                  }`}
                >
                  {tile.cameraTrack && !tile.videoMuted ? (
                    <RemoteVideoCanvas track={tile.cameraTrack} muted />
                  ) : (
                    <div className="flex flex-col items-center gap-2 p-4 text-center">
                      <div className="w-14 h-14 rounded-full bg-[#223528] border border-[#3B5944] text-[#EAF2EC] font-display font-bold text-lg flex items-center justify-center">
                        {tile.name.slice(0, 2).toUpperCase()}
                      </div>
                      <span className="text-[11px] text-[#9DB0A2]">Camera off</span>
                    </div>
                  )}

                  <div className="absolute top-2 right-2 text-[10px] px-2 py-0.5 rounded bg-black/60 font-semibold">
                    <span className={rq.color}>{rq.text}</span>
                  </div>

                  <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between gap-2 px-2.5 py-1 rounded-lg bg-black/65 backdrop-blur-xs text-[11px]">
                    <span className="font-semibold truncate">
                      {tile.name} · <span className="capitalize text-[#9DB0A2]">{tile.role}</span>
                    </span>
                    <span className="shrink-0">
                      {tile.audioMuted ? (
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
        </div>

        {/* Collapsible Side Drawer (Chat / Participants / Video Presentation / Leadership Controls) */}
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
                      : 'Chairperson & Host Controls'}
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
                <div className="rounded-xl bg-[#1E3125] p-3 flex items-center justify-between">
                  <div>
                    <div className="font-bold">{currentUser.displayName} (You)</div>
                    <div className="text-[11px] text-[#9DB0A2] capitalize">{currentUser.role}</div>
                  </div>
                  <span className="text-[11px] text-[#6EE7A0] font-semibold">Connected</span>
                </div>
                {remoteTiles.map((tile) => (
                  <div
                    key={tile.identity}
                    className="rounded-xl bg-[#1E3125] p-3 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold truncate">{tile.name}</div>
                      <div className="text-[11px] text-[#9DB0A2] capitalize">{tile.role}</div>
                    </div>
                    {canModerate && (
                      <div className="flex items-center gap-1.5 shrink-0">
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
                  Present an approved MP4/WebM video file from your device directly into the meeting stream, or paste an HTTPS video URL for synchronized playback.
                </p>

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
                {/* Audio Speaker Output Selection */}
                {audioOutputs.length > 0 && (
                  <div className="space-y-1.5 rounded-xl bg-[#1E3125] p-3">
                    <div className="font-semibold flex items-center gap-1.5">
                      <Volume2 className="w-4 h-4 text-[#6EE7A0]" />
                      Speaker / Audio Output
                    </div>
                    <select
                      value={selectedSinkId}
                      onChange={(e) => setSelectedSinkId(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#0F1A13] border border-[#2A3D30] text-white"
                    >
                      <option value="">System Default Speaker</option>
                      {audioOutputs.map((dev) => (
                        <option key={dev.deviceId} value={dev.deviceId}>
                          {dev.label || `Speaker (${dev.deviceId.slice(0, 6)})`}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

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

      {/* Large Android-Friendly Bottom Controls Dock */}
      <div className="px-3 py-3 bg-[#15241A] border-t border-[#2A3D30] flex flex-wrap items-center justify-center gap-2 sm:gap-3">
        <button
          type="button"
          onClick={() => void handleToggleMic()}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[46px] rounded-xl text-xs font-bold cursor-pointer ${
            micOn
              ? 'bg-[#1E3125] hover:bg-[#274030] text-white'
              : 'bg-red-600 hover:bg-red-700 text-white'
          }`}
        >
          {micOn ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
          <span>{micOn ? 'Mute' : 'Unmute'}</span>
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
          onClick={() => setDrawerTab((d) => (d === 'chat' ? 'none' : 'chat'))}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[46px] rounded-xl text-xs font-bold cursor-pointer ${
            drawerTab === 'chat'
              ? 'bg-[#0E6B38] text-white'
              : 'bg-[#1E3125] hover:bg-[#274030] text-white'
          }`}
        >
          <MessageSquare className="w-4 h-4" />
          <span>Chat ({roomMessages.length})</span>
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
