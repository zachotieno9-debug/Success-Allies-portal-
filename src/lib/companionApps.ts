import type { UserRole } from '../types/portal';
import { markExternalAppLaunchWindow } from './portalService';

export type CompanionAppId = 'ally_member' | 'allies_treasurer';

export interface CompanionAppManifest {
  appId: CompanionAppId;
  versionCode: number;
  versionName: string;
  apkUrl: string;
  releaseNotes?: string;
  mandatory?: boolean;
  audience?: 'all_members' | 'treasurer_only';
}

export interface CompanionAppDefinition {
  id: CompanionAppId;
  name: string;
  description: string;
  versionJsonUrl: string;
  defaultApkUrl: string;
  configuredApkUrl: string;
  apkFilename: string;
  pingUri: string;
  treasurerOnly: boolean;
}

export interface CompanionAppStatus {
  app: CompanionAppDefinition;
  manifest: CompanionAppManifest | null;
  available: boolean;
  apkUrl: string;
  mode: 'install' | 'update' | 'up_to_date';
  installedVersionCode: number;
  latestVersionCode: number | null;
  latestVersionName: string;
  releaseNotes: string;
  mandatory: boolean;
}

// Read each Vite env var explicitly so Vite only inlines public values into this module
// (never referencing bare import.meta.env, which can inline VITE_GEMINI_API_KEY into unrelated chunks).
function readEnvString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

const OFFICIAL_ALLY_MEMBER_APK_URL =
  'https://github.com/zachotieno9-debug/Success-allies-apps/releases/download/v1.3.4/AllyMember.apk';
const OFFICIAL_ALLIES_TREASURER_APK_URL =
  'https://github.com/zachotieno9-debug/Success-allies-apps/releases/download/v1.1.5/AlliesTreasurer.apk';
const DEFAULT_CONNECT_API_BASE = 'https://success-allies-portal-8.onrender.com';

const configuredAllyMemberApkUrl =
  typeof import.meta !== 'undefined' ? readEnvString(import.meta.env?.VITE_ALLY_MEMBER_APK_URL) : '';
const configuredAllyMemberVersionUrl =
  typeof import.meta !== 'undefined' ? readEnvString(import.meta.env?.VITE_ALLY_MEMBER_VERSION_URL) : '';
const configuredTreasurerApkUrl =
  typeof import.meta !== 'undefined' ? readEnvString(import.meta.env?.VITE_ALLIES_TREASURER_APK_URL) : '';
const configuredTreasurerVersionUrl =
  typeof import.meta !== 'undefined' ? readEnvString(import.meta.env?.VITE_ALLIES_TREASURER_VERSION_URL) : '';
const configuredConnectApiBase =
  typeof import.meta !== 'undefined' ? readEnvString(import.meta.env?.VITE_CONNECT_API_BASE) : '';

export function resolveConnectTokenEndpoint(explicitEndpoint?: string): string {
  const custom = (explicitEndpoint || '').trim();
  if (custom) return custom;
  const base = (configuredConnectApiBase || DEFAULT_CONNECT_API_BASE).replace(/\/+$/, '');
  if (base) return `${base}/api/connect/token`;
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin.replace(/\/+$/, '')}/api/connect/token`;
  }
  return 'https://success-allies-portal-8.onrender.com/api/connect/token';
}

export const COMPANION_APPS: Record<CompanionAppId, CompanionAppDefinition> = {
  ally_member: {
    id: 'ally_member',
    name: 'AllyMember Android App',
    description:
      'Dual-SIM *334# payment dialer that keeps your website open, plus Monday Meet alarms & sync.',
    versionJsonUrl: configuredAllyMemberVersionUrl || '/downloads/ally-member-version.json',
    defaultApkUrl: OFFICIAL_ALLY_MEMBER_APK_URL,
    configuredApkUrl: configuredAllyMemberApkUrl,
    apkFilename: 'AllyMember.apk',
    pingUri: 'allymember://ping',
    treasurerOnly: false,
  },
  allies_treasurer: {
    id: 'allies_treasurer',
    name: 'Allies Treasurer Android App',
    description:
      'Automatic M-Pesa SMS detection, offline queue, and live auto-posting to both dashboards.',
    versionJsonUrl: configuredTreasurerVersionUrl || '/downloads/allies-treasurer-version.json',
    defaultApkUrl: OFFICIAL_ALLIES_TREASURER_APK_URL,
    configuredApkUrl: configuredTreasurerApkUrl,
    apkFilename: 'AlliesTreasurer.apk',
    pingUri: 'alliestreasurer://ping',
    treasurerOnly: true,
  },
};

export function isFinanceOfficerRole(role: UserRole): boolean {
  return role === 'treasurer' || role === 'assistant_treasurer' || role === 'admin';
}

/**
 * Returns the companion apps eligible for a signed-in user role:
 * - Regular members, secretary, and chairperson get AllyMember only.
 * - Treasurer, assistant treasurer, and admin get BOTH AllyMember and Allies Treasurer.
 */
export function getEligibleCompanionAppsForRole(role: UserRole): CompanionAppDefinition[] {
  if (role === 'pending') return [];
  if (isFinanceOfficerRole(role)) {
    return [COMPANION_APPS.ally_member, COMPANION_APPS.allies_treasurer];
  }
  return [COMPANION_APPS.ally_member];
}

export function getInstalledVersionStorageKey(appId: CompanionAppId): string {
  return `sa_companion_installed_vc_${appId}`;
}

export function getDismissedSessionStorageKey(appId: CompanionAppId): string {
  return `sa_companion_dismissed_${appId}`;
}

export function readInstalledVersionCode(appId: CompanionAppId): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = window.localStorage.getItem(getInstalledVersionStorageKey(appId));
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
  } catch {
    return 0;
  }
}

export function saveInstalledVersionCode(appId: CompanionAppId, versionCode: number): void {
  if (typeof window === 'undefined') return;
  try {
    const normalized = Math.max(1, Math.floor(versionCode));
    window.localStorage.setItem(getInstalledVersionStorageKey(appId), String(normalized));
  } catch {
    // Ignore storage errors
  }
}

export function isAppPromptDismissedForSession(appId: CompanionAppId): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(getDismissedSessionStorageKey(appId)) === '1';
  } catch {
    return false;
  }
}

export function dismissAppPromptForSession(appId: CompanionAppId): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(getDismissedSessionStorageKey(appId), '1');
  } catch {
    // Ignore storage errors
  }
}

export function evaluateCompanionAppStatus(params: {
  app: CompanionAppDefinition;
  manifest: CompanionAppManifest | null;
  installedVersionCode: number;
}): CompanionAppStatus {
  const { app, manifest, installedVersionCode } = params;
  const manifestApkUrl = manifest?.apkUrl?.trim() || '';
  const hasConfiguredApk = app.configuredApkUrl.length > 0;
  const hasRemoteDefaultApk = app.defaultApkUrl.startsWith('https://');
  const available = Boolean(manifest && manifestApkUrl) || hasConfiguredApk || hasRemoteDefaultApk;
  const apkUrl = manifestApkUrl || app.configuredApkUrl || app.defaultApkUrl;

  if (manifest && Number.isFinite(manifest.versionCode) && manifest.versionCode > 0) {
    const latestVersionCode = Math.floor(manifest.versionCode);
    const mode =
      installedVersionCode <= 0
        ? 'install'
        : latestVersionCode > installedVersionCode
          ? 'update'
          : 'up_to_date';
    return {
      app,
      manifest,
      available,
      apkUrl,
      mode,
      installedVersionCode,
      latestVersionCode,
      latestVersionName: manifest.versionName || `v${latestVersionCode}`,
      releaseNotes: manifest.releaseNotes || '',
      mandatory: Boolean(manifest.mandatory),
    };
  }

  return {
    app,
    manifest: null,
    available,
    apkUrl,
    mode: installedVersionCode > 0 ? 'up_to_date' : 'install',
    installedVersionCode,
    latestVersionCode: null,
    latestVersionName: '',
    releaseNotes: '',
    mandatory: false,
  };
}

export async function fetchCompanionAppVersion(
  app: CompanionAppDefinition
): Promise<CompanionAppManifest | null> {
  try {
    const sep = app.versionJsonUrl.includes('?') ? '&' : '?';
    const res = await fetch(`${app.versionJsonUrl}${sep}t=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') || '';
    // Avoid parsing Firebase Hosting's SPA index.html fallback when JSON hasn't been uploaded yet
    if (!contentType.includes('application/json')) return null;
    const data = (await res.json()) as Partial<CompanionAppManifest> & { downloadUrl?: string };
    if (
      !data ||
      typeof data.versionCode !== 'number' ||
      !Number.isFinite(data.versionCode) ||
      data.versionCode <= 0 ||
      typeof data.versionName !== 'string' ||
      !data.versionName.trim()
    ) {
      return null;
    }
    const rawManifestApkUrl =
      typeof data.apkUrl === 'string' && data.apkUrl.trim()
        ? data.apkUrl.trim()
        : typeof data.downloadUrl === 'string' && data.downloadUrl.trim()
          ? data.downloadUrl.trim()
          : '';
    const apkUrl = rawManifestApkUrl || app.configuredApkUrl || app.defaultApkUrl;
    if (apkUrl.startsWith('/')) {
      try {
        const apkHead = await fetch(apkUrl, { method: 'HEAD', cache: 'no-store' });
        const apkCt = (apkHead.headers.get('content-type') || '').toLowerCase();
        if (!apkHead.ok || apkCt.includes('text/html')) {
          return null;
        }
      } catch {
        return null;
      }
    }
    return {
      appId: app.id,
      versionCode: Math.floor(data.versionCode),
      versionName: data.versionName.trim(),
      apkUrl,
      releaseNotes: typeof data.releaseNotes === 'string' ? data.releaseNotes.trim() : '',
      mandatory: Boolean(data.mandatory),
      audience: app.treasurerOnly ? 'treasurer_only' : 'all_members',
    };
  } catch {
    return null;
  }
}

/**
 * Best-effort browser check to verify whether the Android companion app handles its custom URI.
 * If the OS switches out of the browser (document becomes hidden / window blurs) within 1.4s,
 * the app is treated as installed on this device.
 */
export function probeCompanionAppInstalled(pingUri: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      resolve(false);
      return;
    }
    let settled = false;
    const finish = (detected: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('pagehide', onHide);
      resolve(detected);
    };
    const onHide = () => {
      if (document.hidden) finish(true);
    };
    const onBlur = () => finish(true);

    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('blur', onBlur);
    window.addEventListener('pagehide', onHide);

    const timer = window.setTimeout(() => finish(false), 1400);

    try {
      const iframe = document.createElement('iframe');
      iframe.style.display = 'none';
      iframe.src = pingUri;
      document.body.appendChild(iframe);
      window.setTimeout(() => {
        try {
          iframe.remove();
        } catch {
          // Ignore cleanup error
        }
      }, 1600);
    } catch {
      finish(false);
    }
  });
}

export interface AllyMemberPresentParams {
  meetingId: string;
  meetingTitle: string;
  joinUrl: string;
  roomName: string;
  memberUid: string;
  memberName: string;
  role: string;
  mode: 'screenshare' | 'video_presentation';
  micOwner?: 'browser' | 'ally_member';
  tokenEndpoint?: string;
}

/**
 * Builds the canonical AllyMember Android deep link to hand off live screen sharing
 * or video presentations from the Success Allies Connect web room to the companion app.
 * Explicitly assigns single microphone ownership so browser and AllyMember never
 * publish duplicate microphone streams or steal Android audio focus from each other.
 */
export function buildAllyMemberPresentUri(params: AllyMemberPresentParams): string {
  const micOwner = params.micOwner || 'browser';
  const query = new URLSearchParams({
    meetingId: params.meetingId,
    roomId: params.meetingId,
    title: params.meetingTitle.slice(0, 120),
    joinUrl: params.joinUrl,
    roomName: params.roomName,
    uid: params.memberUid,
    name: params.memberName.slice(0, 80),
    role: params.role,
    mode: params.mode,
    overlay: 'translucent',
    backgroundMode: 'true',
    keepWebsiteOpen: 'true',
    autoStartShare: 'true',
    micOwner,
    allowDuplicateMic: 'false',
    floatingMic: micOwner === 'ally_member' ? 'true' : 'false',
    audioFocusPolicy: 'preserve_browser_audio',
    companionRole: 'ally_member_screenshare',
    tokenEndpoint: resolveConnectTokenEndpoint(params.tokenEndpoint),
    portal: 'https://success-allies-2026-za.web.app',
  });
  return `allymember://present?${query.toString()}`;
}

/**
 * Observes whether Android/OS responded to a custom-scheme deep link by
 * briefly switching visibility, blurring the window, or hiding the page.
 */
export function observeExternalAppLaunch(timeoutMs = 1600): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      resolve(false);
      return;
    }

    let settled = false;
    const finish = (launched: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('pagehide', onHide);
      resolve(launched);
    };
    const onHide = () => {
      if (document.hidden) finish(true);
    };
    const onBlur = () => finish(true);

    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('blur', onBlur);
    window.addEventListener('pagehide', onHide);

    const timer = window.setTimeout(() => finish(false), timeoutMs);
  });
}

function dispatchCustomSchemeAnchor(uri: string): void {
  const anchor = document.createElement('a');
  anchor.href = uri;
  anchor.rel = 'noopener';
  anchor.style.position = 'fixed';
  anchor.style.left = '-9999px';
  anchor.style.top = '0';
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    window.setTimeout(() => {
      try {
        anchor.remove();
      } catch {
        // Ignore cleanup error
      }
    }, 1800);
  }
}

/**
 * Attempts to launch the AllyMember Android companion app in translucent
 * overlay/background mode without closing or replacing the current browser tab.
 * Uses a direct anchor click (honored by Android Chrome far more reliably than
 * a hidden iframe) and resolves true if the OS responded within 1.6s.
 */
export function openAllyMemberPresentationBridge(
  params: AllyMemberPresentParams
): Promise<{ launched: boolean; uri: string }> {
  const uri = buildAllyMemberPresentUri(params);
  markExternalAppLaunchWindow(300_000);
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve({ launched: false, uri });
  }
  const launchedPromise = observeExternalAppLaunch(1600);
  try {
    dispatchCustomSchemeAnchor(uri);
  } catch {
    return Promise.resolve({ launched: false, uri });
  }
  return launchedPromise.then((launched) => ({ launched, uri }));
}

export interface AllyMemberScreenShareParams {
  roomId: string;
  uid: string;
  role: string;
  name: string;
  joinUrl?: string;
  meetingTitle?: string;
  micOwner?: 'browser' | 'ally_member';
  tokenEndpoint?: string;
}

export function buildAllyMemberScreenShareUri(params: AllyMemberScreenShareParams): string {
  const micOwner = params.micOwner || 'browser';
  const query = new URLSearchParams({
    roomId: params.roomId,
    uid: params.uid,
    role: params.role,
    name: params.name.slice(0, 80),
    micOwner,
    allowDuplicateMic: 'false',
    audioFocusPolicy: 'preserve_browser_audio',
    companionRole: 'ally_member_screenshare',
    tokenEndpoint: resolveConnectTokenEndpoint(params.tokenEndpoint),
    keepWebsiteOpen: 'true',
    ...(params.joinUrl ? { joinUrl: params.joinUrl } : {}),
    ...(params.meetingTitle ? { title: params.meetingTitle.slice(0, 120) } : {}),
  });
  return `allymember://share-screen?${query.toString()}`;
}

export interface AllyMemberPipParams {
  roomId: string;
  uid: string;
  role: string;
  name?: string;
  presenterName: string;
  presenterRole: string;
  joinUrl?: string;
  meetingTitle?: string;
  audioEnabled?: boolean;
  participantCount?: number;
  isScreenSharing?: boolean;
  memberAvatarUrl?: string;
  presenterAvatarUrl?: string;
}

function safeHttpsAvatarForIntent(raw?: string): string {
  const cleaned = (raw || '').trim();
  return /^https:\/\/.+/i.test(cleaned) && cleaned.length <= 500 ? cleaned : '';
}

export function buildAllyMemberPipUri(params: AllyMemberPipParams): string {
  const safeMemberAvatar = safeHttpsAvatarForIntent(params.memberAvatarUrl);
  const safePresenterAvatar = safeHttpsAvatarForIntent(params.presenterAvatarUrl);
  const query = new URLSearchParams({
    roomId: params.roomId,
    uid: params.uid,
    role: params.role,
    ...(params.name ? { name: params.name.slice(0, 80) } : {}),
    presenterName: params.presenterName.slice(0, 80),
    presenterRole: params.presenterRole,
    overlay: 'translucent',
    keepWebsiteOpen: 'true',
    returnToWebsite: 'true',
    closeAction: 'dismiss_pip_only',
    autoBackgroundSupport: 'true',
    monitorMeetingHealth: 'true',
    micOwner: 'browser',
    allowDuplicateMic: 'false',
    pipMicShortcut: 'true',
    micToggleAction: 'toggle_mic',
    silentMonitor: 'true',
    audioFocusPolicy: 'preserve_browser_audio',
    ...(typeof params.audioEnabled === 'boolean'
      ? { audioEnabled: params.audioEnabled ? 'true' : 'false' }
      : {}),
    ...(typeof params.participantCount === 'number' && Number.isFinite(params.participantCount)
      ? { participantCount: String(Math.max(1, Math.floor(params.participantCount))) }
      : {}),
    ...(typeof params.isScreenSharing === 'boolean'
      ? { isScreenSharing: params.isScreenSharing ? 'true' : 'false' }
      : {}),
    ...(safeMemberAvatar ? { memberAvatarUrl: safeMemberAvatar } : {}),
    ...(safePresenterAvatar ? { presenterAvatarUrl: safePresenterAvatar } : {}),
    ...(params.joinUrl ? { joinUrl: params.joinUrl } : {}),
    ...(params.meetingTitle ? { title: params.meetingTitle.slice(0, 120) } : {}),
  });
  return `allymember://pip-mode?${query.toString()}`;
}

export interface AllyMemberAudioAssistParams {
  meetingId: string;
  meetingTitle: string;
  roomName: string;
  joinUrl?: string;
  memberUid: string;
  memberName: string;
  role: string;
  micOwner?: 'browser' | 'ally_member';
  variationDb?: number;
}

/**
 * Builds the silent translucent AllyMember audio-assist deep link.
 * Defaults to micOwner=browser and audioFocusPolicy=preserve_browser_audio so
 * AllyMember handles Android loudspeaker/Bluetooth routing, native LoudnessEnhancer,
 * and lock-screen foreground wake focus without opening a duplicate mic or replacing Chrome.
 */
export function buildAllyMemberAudioAssistUri(params: AllyMemberAudioAssistParams): string {
  const micOwner = params.micOwner || 'browser';
  const query = new URLSearchParams({
    roomId: params.meetingId,
    meetingId: params.meetingId,
    roomName: params.roomName,
    title: params.meetingTitle.slice(0, 120),
    uid: params.memberUid,
    name: params.memberName.slice(0, 80),
    role: params.role,
    overlay: 'translucent',
    backgroundMode: 'true',
    keepWebsiteOpen: 'true',
    micOwner,
    allowDuplicateMic: 'false',
    audioFocusPolicy: 'preserve_browser_audio',
    audioBalancer: 'true',
    loudnessEnhancer: 'true',
    speakerphoneMode: 'loud',
    targetDbfs: '-14',
    monitorProblems: 'true',
    autoRecover: 'true',
    screenLockKeepAlive: 'true',
    backgroundSupport: 'true',
    ...(typeof params.variationDb === 'number' && Number.isFinite(params.variationDb)
      ? { variationDb: String(Math.max(0, Math.round(params.variationDb))) }
      : {}),
    companionRole: 'ally_member_audio_assist',
    ...(params.joinUrl ? { joinUrl: params.joinUrl } : {}),
  });
  return `allymember://audio-assist?${query.toString()}`;
}

/**
 * Programmatic fallback trigger for AllyMember's translucent background Audio Helper.
 * Visible UI controls should prefer a real <a href={buildAllyMemberAudioAssistUri(...)}>
 * so Android Chrome preserves full user activation gesture for the custom scheme.
 */
export function openAllyMemberAudioAssistBridge(
  params: AllyMemberAudioAssistParams
): Promise<{ launched: boolean; uri: string }> {
  const uri = buildAllyMemberAudioAssistUri(params);
  // Prevent transient Android app-switch events from triggering false Hold Mode
  markExternalAppLaunchWindow(120_000);
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve({ launched: false, uri });
  }
  const launchedPromise = observeExternalAppLaunch(1600);
  try {
    dispatchCustomSchemeAnchor(uri);
  } catch {
    return Promise.resolve({ launched: false, uri });
  }
  return launchedPromise.then((launched) => ({ launched, uri }));
}

export interface AllyMemberNativeHostParams {
  meetingId: string;
  meetingTitle: string;
  roomName: string;
  joinUrl: string;
  memberUid: string;
  memberCode?: string;
  memberName: string;
  role: string;
  audioEnabled: boolean;
  audioOnly: boolean;
  canScreenShare: boolean;
  savaConsent: boolean;
  savaActive: boolean;
  memberAvatarUrl?: string;
  presenterAvatarUrl?: string;
  tokenEndpoint?: string;
}

/**
 * Builds the canonical deep link for AllyMember Android to host the LiveKit
 * WebRTC audio/screen-share/PiP/lock-screen foreground session natively in a
 * translucent background overlay while the Success Allies website stays open
 * as the full room controller (agenda, SAVA minutes, attendance, 1h timer,
 * mute/unmute, hold, leave).
 */
export function buildAllyMemberNativeHostUri(params: AllyMemberNativeHostParams): string {
  const safeMemberAvatar = safeHttpsAvatarForIntent(params.memberAvatarUrl);
  const safePresenterAvatar = safeHttpsAvatarForIntent(params.presenterAvatarUrl);
  const query = new URLSearchParams({
    meetingId: params.meetingId,
    roomId: params.meetingId,
    roomName: params.roomName,
    title: params.meetingTitle.slice(0, 120),
    joinUrl: params.joinUrl,
    uid: params.memberUid,
    ...(params.memberCode ? { memberCode: params.memberCode } : {}),
    name: params.memberName.slice(0, 80),
    role: params.role,
    companionRole: 'ally_member_native',
    tokenEndpoint: resolveConnectTokenEndpoint(params.tokenEndpoint),
    portal: 'https://success-allies-2026-za.web.app',
    overlay: 'translucent',
    backgroundMode: 'true',
    keepWebsiteOpen: 'true',
    controllerMode: 'website',
    autoJoin: 'true',
    hostMeetingMedia: 'true',
    suppressBrowserDuplicateAudio: 'true',
    micOwner: 'ally_member',
    allowDuplicateMic: 'false',
    audioEnabled: params.audioEnabled ? 'true' : 'false',
    audioOnly: params.audioOnly ? 'true' : 'false',
    canScreenShare: params.canScreenShare ? 'true' : 'false',
    savaConsent: params.savaConsent ? 'true' : 'false',
    savaActive: params.savaActive ? 'true' : 'false',
    savaLangs: 'en-KE,sw-KE',
    loudnessEnhancer: 'true',
    speakerphoneMode: 'loud',
    audioBalancer: 'true',
    screenLockKeepAlive: 'true',
    backgroundSupport: 'true',
    pipOnBackground: 'true',
    pipMicShortcut: 'true',
    micToggleAction: 'toggle_mic',
    closeAction: 'dismiss_pip_only',
    silentMonitor: 'true',
    autoRecover: 'true',
    ...(safeMemberAvatar ? { memberAvatarUrl: safeMemberAvatar } : {}),
    ...(safePresenterAvatar ? { presenterAvatarUrl: safePresenterAvatar } : {}),
  });
  return `allymember://meet?${query.toString()}`;
}

/**
 * Triggers AllyMember in translucent background host mode synchronously inside
 * the member's Enter Room tap gesture so Android Chrome allows the custom scheme
 * without closing or replacing the website meeting tab.
 */
export function openAllyMemberNativeHostBridge(
  params: AllyMemberNativeHostParams
): Promise<{ launched: boolean; uri: string }> {
  const uri = buildAllyMemberNativeHostUri(params);
  markExternalAppLaunchWindow(180_000);
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve({ launched: false, uri });
  }
  const launchedPromise = observeExternalAppLaunch(1600);
  try {
    dispatchCustomSchemeAnchor(uri);
  } catch {
    return Promise.resolve({ launched: false, uri });
  }
  return launchedPromise.then((launched) => ({ launched, uri }));
}



