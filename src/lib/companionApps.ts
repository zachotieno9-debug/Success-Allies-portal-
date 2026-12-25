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
  'https://github.com/zachotieno9-debug/Success-allies-apps/releases/download/v1.3.1/AllyMember.apk';
const OFFICIAL_ALLIES_TREASURER_APK_URL =
  'https://github.com/zachotieno9-debug/Success-allies-apps/releases/download/v1.1.2/AlliesTreasurer.apk';

const configuredAllyMemberApkUrl =
  typeof import.meta !== 'undefined' ? readEnvString(import.meta.env?.VITE_ALLY_MEMBER_APK_URL) : '';
const configuredAllyMemberVersionUrl =
  typeof import.meta !== 'undefined' ? readEnvString(import.meta.env?.VITE_ALLY_MEMBER_VERSION_URL) : '';
const configuredTreasurerApkUrl =
  typeof import.meta !== 'undefined' ? readEnvString(import.meta.env?.VITE_ALLIES_TREASURER_APK_URL) : '';
const configuredTreasurerVersionUrl =
  typeof import.meta !== 'undefined' ? readEnvString(import.meta.env?.VITE_ALLIES_TREASURER_VERSION_URL) : '';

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
    const data = (await res.json()) as Partial<CompanionAppManifest>;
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
    const apkUrl =
      typeof data.apkUrl === 'string' && data.apkUrl.trim()
        ? data.apkUrl.trim()
        : app.configuredApkUrl || app.defaultApkUrl;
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
}

/**
 * Builds the canonical AllyMember Android deep link to hand off live screen sharing
 * or video presentations from the Success Allies Connect web room to the companion app.
 */
export function buildAllyMemberPresentUri(params: AllyMemberPresentParams): string {
  const query = new URLSearchParams({
    meetingId: params.meetingId,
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
    floatingMic: 'true',
    portal: 'https://success-allies-2026-za.web.app',
  });
  return `allymember://present?${query.toString()}`;
}

/**
 * Attempts to launch the AllyMember Android companion app in translucent
 * overlay/background mode without closing or replacing the current browser tab.
 * Resolves true if the OS handled the deep link within 1.6s.
 */
export function openAllyMemberPresentationBridge(
  params: AllyMemberPresentParams
): Promise<{ launched: boolean; uri: string }> {
  const uri = buildAllyMemberPresentUri(params);
  markExternalAppLaunchWindow(300_000);
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      resolve({ launched: false, uri });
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
      resolve({ launched, uri });
    };
    const onHide = () => {
      if (document.hidden) finish(true);
    };
    const onBlur = () => finish(true);

    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('blur', onBlur);
    window.addEventListener('pagehide', onHide);

    const timer = window.setTimeout(() => finish(false), 1600);

    try {
      // Use a hidden iframe rather than navigating the top window so the active
      // Success Allies meeting tab remains open and uninterrupted.
      const iframe = document.createElement('iframe');
      iframe.style.display = 'none';
      iframe.src = uri;
      document.body.appendChild(iframe);
      window.setTimeout(() => {
        try {
          iframe.remove();
        } catch {
          // Ignore cleanup error
        }
      }, 1800);
    } catch {
      finish(false);
    }
  });
}

export interface AllyMemberScreenShareParams {
  roomId: string;
  uid: string;
  role: string;
  name: string;
}

export function buildAllyMemberScreenShareUri(params: AllyMemberScreenShareParams): string {
  const query = new URLSearchParams({
    roomId: params.roomId,
    uid: params.uid,
    role: params.role,
    name: params.name.slice(0, 80),
  });
  return `allymember://share-screen?${query.toString()}`;
}

export interface AllyMemberPipParams {
  roomId: string;
  uid: string;
  role: string;
  presenterName: string;
  presenterRole: string;
}

export function buildAllyMemberPipUri(params: AllyMemberPipParams): string {
  const query = new URLSearchParams({
    roomId: params.roomId,
    uid: params.uid,
    role: params.role,
    presenterName: params.presenterName.slice(0, 80),
    presenterRole: params.presenterRole,
  });
  return `allymember://pip-mode?${query.toString()}`;
}

