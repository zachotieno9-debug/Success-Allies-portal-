import { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Smartphone,
  X,
} from 'lucide-react';
import type { UserRole } from '../types/portal';
import {
  dismissAppPromptForSession,
  evaluateCompanionAppStatus,
  fetchCompanionAppVersion,
  getEligibleCompanionAppsForRole,
  isAppPromptDismissedForSession,
  isFinanceOfficerRole,
  probeCompanionAppInstalled,
  readInstalledVersionCode,
  saveInstalledVersionCode,
  type CompanionAppId,
  type CompanionAppStatus,
} from '../lib/companionApps';
import { PWAInstallButton } from './PWAControls';

interface CompanionAppPromptProps {
  userRole: UserRole;
}

export function CompanionAppPrompt({ userRole }: CompanionAppPromptProps) {
  const eligibleApps = useMemo(() => getEligibleCompanionAppsForRole(userRole), [userRole]);
  const isFinance = isFinanceOfficerRole(userRole);
  const [statuses, setStatuses] = useState<CompanionAppStatus[]>([]);
  const [probingId, setProbingId] = useState<CompanionAppId | null>(null);
  const [probeNotes, setProbeNotes] = useState<Record<string, string>>({});
  const [dismissedIds, setDismissedIds] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    for (const app of getEligibleCompanionAppsForRole(userRole)) {
      if (isAppPromptDismissedForSession(app.id)) {
        init[app.id] = true;
      }
    }
    return init;
  });

  useEffect(() => {
    if (eligibleApps.length === 0) {
      setStatuses([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      const results = await Promise.all(
        eligibleApps.map(async (app) => {
          const manifest = await fetchCompanionAppVersion(app);
          const installedVersionCode = readInstalledVersionCode(app.id);
          return evaluateCompanionAppStatus({
            app,
            manifest,
            installedVersionCode,
          });
        })
      );
      if (!cancelled) {
        setStatuses(results);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [eligibleApps]);

  const handleMarkInstalled = (appId: CompanionAppId, versionCode: number | null) => {
    const targetVc = versionCode && versionCode > 0 ? versionCode : 1;
    saveInstalledVersionCode(appId, targetVc);
    setStatuses((prev) =>
      prev.map((s) =>
        s.app.id === appId
          ? {
              ...s,
              installedVersionCode: targetVc,
              mode: 'up_to_date',
            }
          : s
      )
    );
    setProbeNotes((prev) => ({ ...prev, [appId]: '' }));
  };

  const handleVerifyInstalled = async (item: CompanionAppStatus) => {
    setProbingId(item.app.id);
    setProbeNotes((prev) => ({ ...prev, [item.app.id]: '' }));
    const detected = await probeCompanionAppInstalled(item.app.pingUri);
    setProbingId(null);
    if (detected) {
      handleMarkInstalled(item.app.id, item.latestVersionCode);
    } else {
      setProbeNotes((prev) => ({
        ...prev,
        [item.app.id]: item.available
          ? `${item.app.name} was not detected on this device. Tap Install APK below to download it.`
          : `${item.app.name} was not detected on this device. Once the APK is uploaded to /downloads/${item.app.id === 'ally_member' ? 'ally-member' : 'allies-treasurer'}.apk, the Install button will download it directly.`,
      }));
    }
  };

  const handleDismiss = (appId: CompanionAppId) => {
    dismissAppPromptForSession(appId);
    setDismissedIds((prev) => ({ ...prev, [appId]: true }));
  };

  const visibleItems = statuses.filter(
    (s) => s.mode !== 'up_to_date' && (s.mandatory || !dismissedIds[s.app.id])
  );

  if (visibleItems.length === 0) return null;

  return (
    <div
      className={`no-print grid gap-3 ${
        visibleItems.length > 1 ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'
      }`}
      aria-label="Companion Android App Install & Update Prompts"
    >
      {visibleItems.map((item) => {
        const isUpdate = item.mode === 'update';
        const isTreasurerApp = item.app.id === 'allies_treasurer';
        const isProbing = probingId === item.app.id;
        const probeNote = probeNotes[item.app.id] || '';

        return (
          <div
            key={item.app.id}
            role="status"
            className={`rounded-xl border p-3.5 shadow-sm flex flex-col gap-2.5 ${
              isUpdate
                ? 'border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/30'
                : 'border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D]'
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <div
                  className={`p-2 rounded-lg shrink-0 ${
                    isUpdate
                      ? 'bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300'
                      : isTreasurerApp
                        ? 'bg-emerald-100 dark:bg-emerald-900/60 text-[#0E6B38] dark:text-[#6EE7A0]'
                        : 'bg-[#EEF4EF] dark:bg-[#223528] text-[#0E6B38] dark:text-[#6EE7A0]'
                  }`}
                >
                  {isUpdate ? (
                    <ArrowUpCircle className="w-4 h-4" />
                  ) : (
                    <Smartphone className="w-4 h-4" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[#14231B] dark:text-[#EAF2EC] flex flex-wrap items-center gap-1.5">
                    <span>
                      {isUpdate
                        ? `Update ${item.app.name}`
                        : `Install ${item.app.name}`}
                    </span>
                    {item.latestVersionName && (
                      <span className="text-[11px] font-medium text-[#4B5E52] dark:text-[#9DB0A2]">
                        ({item.latestVersionName})
                      </span>
                    )}
                    {isTreasurerApp && (
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-[#0E6B38] dark:text-[#6EE7A0]">
                        · Treasurer Only
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5 leading-snug">
                    {isUpdate && item.releaseNotes
                      ? item.releaseNotes
                      : item.available
                        ? item.app.description
                        : isFinance
                          ? `${item.app.description} Upload ${item.app.id === 'ally_member' ? 'ally-member.apk & ally-member-version.json' : 'allies-treasurer.apk & allies-treasurer-version.json'} to public/downloads/ to enable direct APK downloads.`
                          : `${item.app.description} Install the Website App (PWA) below while the Android APK is being uploaded.`}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {item.available ? (
                  <a
                    href={item.apkUrl}
                    download={item.app.apkFilename}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {isUpdate ? `Update ${item.latestVersionName || 'App'}` : 'Install APK'}
                  </a>
                ) : (
                  !isTreasurerApp && <PWAInstallButton variant="outline" compact />
                )}

                {!isUpdate && (
                  <button
                    type="button"
                    onClick={() => void handleVerifyInstalled(item)}
                    disabled={isProbing}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] text-[#14231B] dark:text-[#EAF2EC] text-[11px] font-medium hover:bg-[#F3F6F3] dark:hover:bg-[#223528] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-[#0E6B38] dark:text-[#6EE7A0]" />
                    {isProbing ? 'Checking...' : 'Check App'}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => handleMarkInstalled(item.app.id, item.latestVersionCode)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] text-[#14231B] dark:text-[#EAF2EC] text-[11px] font-medium hover:bg-[#F3F6F3] dark:hover:bg-[#223528] whitespace-nowrap cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#0E6B38] dark:text-[#6EE7A0]" />
                  {isUpdate ? 'Updated' : 'Installed'}
                </button>

                {!item.mandatory && (
                  <button
                    type="button"
                    onClick={() => handleDismiss(item.app.id)}
                    aria-label={`Dismiss ${item.app.name} prompt`}
                    className="p-1.5 min-h-[34px] min-w-[30px] rounded-lg text-[#4B5E52] dark:text-[#9DB0A2] hover:bg-[#F3F6F3] dark:hover:bg-[#223528] flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {probeNote && (
              <p className="text-[11px] text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-lg px-2.5 py-1.5">
                {probeNote}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
