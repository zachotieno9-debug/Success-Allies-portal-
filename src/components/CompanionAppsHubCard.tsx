import { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  RefreshCw,
  Smartphone,
} from 'lucide-react';
import type { UserRole } from '../types/portal';
import {
  evaluateCompanionAppStatus,
  fetchCompanionAppVersion,
  getEligibleCompanionAppsForRole,
  probeCompanionAppInstalled,
  readInstalledVersionCode,
  saveInstalledVersionCode,
  type CompanionAppId,
  type CompanionAppStatus,
} from '../lib/companionApps';
import { PWAInstallButton } from './PWAControls';

interface CompanionAppsHubCardProps {
  userRole: UserRole;
  title?: string;
}

export function CompanionAppsHubCard({
  userRole,
  title = 'Official Companion Apps & Latest Releases',
}: CompanionAppsHubCardProps) {
  const eligibleApps = useMemo(() => getEligibleCompanionAppsForRole(userRole), [userRole]);
  const [statuses, setStatuses] = useState<CompanionAppStatus[]>([]);
  const [loading, setLoading] = useState(false);
  const [probingId, setProbingId] = useState<CompanionAppId | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  const loadStatuses = async () => {
    if (eligibleApps.length === 0) {
      setStatuses([]);
      return;
    }
    setLoading(true);
    try {
      const results = await Promise.all(
        eligibleApps.map(async (app) => {
          const manifest = await fetchCompanionAppVersion(app);
          const installedVersionCode = readInstalledVersionCode(app.id);
          return evaluateCompanionAppStatus({ app, manifest, installedVersionCode });
        })
      );
      setStatuses(results);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadStatuses();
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
    setNotes((prev) => ({
      ...prev,
      [appId]: 'Recorded as up to date on this device.',
    }));
  };

  const handleProbe = async (item: CompanionAppStatus) => {
    setProbingId(item.app.id);
    setNotes((prev) => ({ ...prev, [item.app.id]: '' }));
    const detected = await probeCompanionAppInstalled(item.app.pingUri);
    setProbingId(null);
    if (detected) {
      handleMarkInstalled(item.app.id, item.latestVersionCode);
    } else {
      setNotes((prev) => ({
        ...prev,
        [item.app.id]: item.available
          ? `${item.app.name} was not detected on this browser/device. Download the latest APK below on Android.`
          : `${item.app.name} was not detected on this device.`,
      }));
    }
  };

  if (eligibleApps.length === 0) return null;

  return (
    <section
      aria-label="Official Companion Apps and Downloads"
      className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 sm:p-6 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-0.5">
          <h3 className="font-display text-sm font-bold text-[#14231B] dark:text-[#EAF2EC] flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
            {title}
          </h3>
          <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
            Always pull the latest verified Android APK release or install the Success Allies Web App (PWA).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <PWAInstallButton compact variant="outline" />
          <button
            type="button"
            onClick={() => void loadStatuses()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Check Updates
          </button>
        </div>
      </div>

      <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30] border-t border-[#DCE5DC] dark:border-[#2A3D30]">
        {statuses.map((item) => {
          const isUpdate = item.mode === 'update';
          const isUpToDate = item.mode === 'up_to_date';
          const note = notes[item.app.id] || '';
          const versionMeta = item.latestVersionName
            ? `v${item.latestVersionName.replace(/^v/i, '')}${item.latestVersionCode ? ` (build ${item.latestVersionCode})` : ''}`
            : 'Release manifest pending';

          return (
            <div key={item.app.id} className="py-4 first:pt-4 last:pb-1 space-y-2">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-bold text-[#14231B] dark:text-[#EAF2EC]">
                    <span>{item.app.name}</span>
                    <span aria-hidden="true" className="text-[#9DB0A2] font-normal">·</span>
                    <span className="text-xs font-mono-num font-semibold text-[#4B5E52] dark:text-[#9DB0A2]">
                      {versionMeta}
                    </span>
                    {item.app.treasurerOnly && (
                      <>
                        <span aria-hidden="true" className="text-[#9DB0A2] font-normal">·</span>
                        <span className="text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                          Finance Officers Only
                        </span>
                      </>
                    )}
                  </div>
                  <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
                    {item.app.description}
                  </p>
                  {item.releaseNotes && (
                    <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                      Latest notes: {item.releaseNotes}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {item.available && (
                    <a
                      href={item.apkUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      download={item.app.apkFilename}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-lg text-white text-xs font-semibold whitespace-nowrap ${
                        isUpdate
                          ? 'bg-[#A56D0A] hover:bg-[#8C5B08]'
                          : 'bg-[#0E6B38] hover:bg-[#0B572D]'
                      }`}
                    >
                      {isUpdate ? (
                        <ArrowUpCircle className="w-3.5 h-3.5" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      {isUpdate
                        ? `Update (${item.latestVersionName})`
                        : isUpToDate
                          ? 'Re-download APK'
                          : 'Download APK'}
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleProbe(item)}
                    disabled={probingId === item.app.id}
                    className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] disabled:opacity-60 whitespace-nowrap cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-[#0E6B38] dark:text-[#6EE7A0]" />
                    {probingId === item.app.id ? 'Checking...' : 'Check App'}
                  </button>
                  {!isUpToDate ? (
                    <button
                      type="button"
                      onClick={() => handleMarkInstalled(item.app.id, item.latestVersionCode)}
                      className="inline-flex items-center gap-1 px-3 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] whitespace-nowrap cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#0E6B38] dark:text-[#6EE7A0]" />
                      Mark Updated
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Up to date
                    </span>
                  )}
                </div>
              </div>
              {note && (
                <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">{note}</p>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
