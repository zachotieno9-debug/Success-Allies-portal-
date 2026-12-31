import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Send,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Users,
} from 'lucide-react';
import type {
  AttendanceCheckInRecord,
  ContributionRecord,
  DirectoryMember,
  GroupConfig,
  LoanRecord,
  MeetingRecord,
  MeetingResponseRecord,
  MembershipApplicationRecord,
  PaymentSimSlot,
  SmsDispatchLogRecord,
  UserAccount,
} from '../types/portal';
import type { NairobiClockState } from '../lib/attendanceSchedule';
import {
  buildSavaManualSmsDraft,
  buildSavaSmsRecommendations,
  type SavaSmsRecommendation,
  type SavaSmsTone,
} from '../lib/savaSmsEngine';
import { filterCountedApprovedMembers } from '../lib/memberVisibility';
import { queueSavaSmsBatch, queueSmsDispatchLog } from '../lib/portalService';
import { normalizeEffectiveGroupConfig } from '../lib/accounting';

interface SavaSmsDispatchPanelProps {
  currentUser: UserAccount;
  groupConfig: GroupConfig;
  directory: DirectoryMember[];
  allUsers: UserAccount[];
  membershipApplications: MembershipApplicationRecord[];
  contributions: ContributionRecord[];
  loans: LoanRecord[];
  attendanceRecords: AttendanceCheckInRecord[];
  meetings: MeetingRecord[];
  meetingResponses: MeetingResponseRecord[];
  smsDispatchLogs: SmsDispatchLogRecord[];
  clockState: NairobiClockState;
}

export function SavaSmsDispatchPanel({
  currentUser,
  groupConfig,
  directory,
  allUsers,
  membershipApplications,
  contributions,
  loans,
  attendanceRecords,
  meetings,
  meetingResponses,
  smsDispatchLogs,
  clockState,
}: SavaSmsDispatchPanelProps) {
  const effectiveConfig = useMemo(
    () => normalizeEffectiveGroupConfig(groupConfig),
    [groupConfig]
  );
  const isPostLaunch = clockState.isoDate >= effectiveConfig.groupStartDate;

  const [includeSwahili, setIncludeSwahili] = useState(false);
  const [simSlot, setSimSlot] = useState<PaymentSimSlot>(0);
  const [busyKey, setBusyKey] = useState<string>('');
  const [notice, setNotice] = useState<string>('');
  const [error, setError] = useState<string>('');

  // Manual SMS + SAVA Draft Composer (zero phone numbers shown)
  const [selectedUids, setSelectedUids] = useState<string[]>([]);
  const [manualIntent, setManualIntent] = useState(
    'Encourage members to pay any amount toward their weekly contribution and thank consistent savers'
  );
  const [tone, setTone] = useState<SavaSmsTone>('warm');
  const [manualMessage, setManualMessage] = useState('');
  const [draftingWithSava, setDraftingWithSava] = useState(false);

  const approvedMembers = useMemo(
    () => filterCountedApprovedMembers(directory),
    [directory]
  );

  const recommendations = useMemo(
    () =>
      buildSavaSmsRecommendations({
        groupConfig: effectiveConfig,
        directory,
        allUsers,
        membershipApplications,
        contributions,
        loans,
        attendanceRecords,
        meetings,
        meetingResponses,
        existingDispatchLogs: smsDispatchLogs,
        todayIso: clockState.isoDate,
        mondayIso: clockState.mondayIso,
        includeSwahili,
      }),
    [
      allUsers,
      attendanceRecords,
      clockState.isoDate,
      clockState.mondayIso,
      contributions,
      directory,
      effectiveConfig,
      includeSwahili,
      loans,
      meetingResponses,
      meetings,
      membershipApplications,
      smsDispatchLogs,
    ]
  );

  const pendingRecs = useMemo(
    () => recommendations.filter((r) => !r.alreadyQueued),
    [recommendations]
  );

  const queuedCount = useMemo(
    () => smsDispatchLogs.filter((l) => l.status === 'queued').length,
    [smsDispatchLogs]
  );
  const sentCount = useMemo(
    () => smsDispatchLogs.filter((l) => l.status === 'sent' || l.status === 'delivered').length,
    [smsDispatchLogs]
  );

  const handleQueueSingle = async (rec: SavaSmsRecommendation) => {
    setError('');
    setNotice('');
    setBusyKey(rec.eventKey);
    try {
      await queueSmsDispatchLog({
        eventKey: rec.eventKey,
        memberUid: rec.memberUid,
        memberName: rec.memberName,
        memberCode: rec.memberCode,
        category: rec.category,
        message: rec.message,
        source: 'sava_web',
        scheduledForIso: rec.scheduledForIso,
        relatedEntityType: rec.relatedEntityType,
        relatedEntityId: rec.relatedEntityId,
        simSlot,
        actor: currentUser,
      });
      setNotice(
        `Queued ${rec.categoryLabel} SMS for ${rec.memberName} (${rec.memberCode}). Allies Dispatch will send it securely in the background.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to queue SMS.');
    } finally {
      setBusyKey('');
    }
  };

  const handleQueueAllPending = async () => {
    if (pendingRecs.length === 0) return;
    setError('');
    setNotice('');
    setBusyKey('batch_all');
    try {
      const count = await queueSavaSmsBatch({
        items: pendingRecs,
        source: 'sava_web',
        simSlot,
        actor: currentUser,
      });
      setNotice(
        `Queued ${count} SAVA SMS message(s) for Allies Dispatch to send automatically with zero phone number exposure.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to queue SAVA SMS batch.');
    } finally {
      setBusyKey('');
    }
  };

  const handleDraftWithSava = async () => {
    setError('');
    setNotice('');
    const cleanIntent = manualIntent.trim() || 'Encourage members toward their weekly cooperative savings';
    setDraftingWithSava(true);

    const apiBase = (
      typeof import.meta !== 'undefined' &&
      typeof import.meta.env?.VITE_CONNECT_API_BASE === 'string' &&
      import.meta.env.VITE_CONNECT_API_BASE.trim()
        ? import.meta.env.VITE_CONNECT_API_BASE
        : 'https://success-allies-portal-8.onrender.com'
    ).replace(/\/+$/, '');

    try {
      const resp = await fetch(`${apiBase}/api/sava/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'gemini-3.5-flash-lite',
          isLeadership: true,
          systemInstruction:
            'You are SAVA, the AI assistant for Success Allies cooperative group. ' +
            'Draft a single ready-to-send SMS message for the Secretary to dispatch via Allies Dispatch. ' +
            'Rules: (1) Output ONLY the SMS message text—no quotes, no preamble, no bullet points. ' +
            '(2) Keep it concise (ideally 160-300 characters, max 450 characters). ' +
            '(3) Include literal placeholders {name} and {memberCode} so each member gets a personalized SMS without exposing phone numbers. ' +
            '(4) Never include or invent any phone number. ' +
            `(5) Group facts: weekly savings target KSh ${effectiveConfig.weeklyContributionKes} (${effectiveConfig.savingsPercentage}% personal savings, ${effectiveConfig.growthPercentage}% group growth), portal https://success-allies-2026-za.web.app, official launch ${effectiveConfig.groupStartDate}.`,
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: `Tone: ${tone === 'swahili' ? 'Warm Kiswahili' : tone}\nPurpose / Intent: ${cleanIntent}\nWrite the SMS now.`,
                },
              ],
            },
          ],
        }),
      });
      const contentType = resp.headers.get('content-type') || '';
      if (resp.ok && contentType.includes('application/json')) {
        const data = (await resp.json()) as { text?: string };
        const aiText = (data.text || '').replace(/^["']+|["']+$/g, '').trim().slice(0, 620);
        if (aiText.length >= 10) {
          setManualMessage(aiText);
          setNotice('SAVA drafted your SMS using {name} and {memberCode} placeholders.');
          return;
        }
      }
    } catch {
      // Fallback cleanly to deterministic SAVA template below
    } finally {
      setDraftingWithSava(false);
    }

    const fallbackDraft = buildSavaManualSmsDraft({
      intent: cleanIntent,
      tone,
      groupConfig: effectiveConfig,
    });
    setManualMessage(fallbackDraft);
    setNotice('SAVA drafted a ready-to-send SMS template using {name} and {memberCode} placeholders.');
  };

  const toggleMember = (uid: string) => {
    setSelectedUids((prev) =>
      prev.includes(uid) ? prev.filter((x) => x !== uid) : [...prev, uid]
    );
  };

  const handleQueueManualBroadcast = async () => {
    setError('');
    setNotice('');
    if (selectedUids.length === 0) {
      setError('Select at least one member (by Name and Member ID) first.');
      return;
    }
    const template = manualMessage.trim();
    if (template.length < 3) {
      setError('Enter a message or click "Draft with SAVA" first.');
      return;
    }
    setBusyKey('manual_send');
    try {
      const ts = Date.now();
      const items = selectedUids
        .map((uid) => approvedMembers.find((m) => m.uid === uid))
        .filter((m): m is DirectoryMember => Boolean(m))
        .map((m) => {
          const fName = (m.displayName || 'Member').trim().split(/\s+/)[0] || 'Member';
          const personalized = template
            .replace(/\{name\}/gi, fName)
            .replace(/\{memberCode\}/gi, m.memberCode || 'SA');
          return {
            eventKey: `manual_${ts}_${m.uid}`,
            memberUid: m.uid,
            memberName: m.displayName,
            memberCode: m.memberCode,
            category: 'manual_broadcast' as const,
            message: personalized,
            scheduledForIso: clockState.isoDate,
            relatedEntityType: 'manual',
            relatedEntityId: String(ts),
          };
        });
      const count = await queueSavaSmsBatch({
        items,
        source: 'secretary_web',
        simSlot,
        actor: currentUser,
      });
      setSelectedUids([]);
      setNotice(
        `Queued ${count} personalized SMS message(s) for Allies Dispatch to send from your phone.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to queue manual SMS.');
    } finally {
      setBusyKey('');
    }
  };

  return (
    <div className="space-y-5">
      {/* Privacy & App Connection Banner */}
      <div className="bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-900 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-[#1E3A8A] text-[#F59E0B] flex items-center justify-center shrink-0">
            <Smartphone className="w-5 h-5" />
          </div>
          <div className="text-xs space-y-1">
            <div className="font-display font-bold text-sm text-[#14231B] dark:text-[#EAF2EC]">
              Allies Dispatch &amp; SAVA Smart SMS Bridge
            </div>
            <p className="text-[#4B5E52] dark:text-[#9DB0A2]">
              SAVA prepares encouraging payment reminders, consistency congratulations, onboarding links, and Monday 9:10 PM meeting alerts directly for your{' '}
              <strong className="text-[#14231B] dark:text-[#EAF2EC]">Allies Dispatch</strong> Android app.
              <span className="inline-flex items-center gap-1 ml-1 font-semibold text-[#1E3A8A] dark:text-indigo-300">
                <ShieldCheck className="w-3.5 h-3.5" />
                Zero phone numbers displayed or logged.
              </span>
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 text-xs shrink-0">
          <div className="px-3 py-2 rounded-lg bg-white dark:bg-[#18271D] border border-indigo-200 dark:border-indigo-900 text-center">
            <div className="font-mono-num font-bold text-base text-[#A56D0A] dark:text-[#FBBF24]">
              {queuedCount}
            </div>
            <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">Queued</div>
          </div>
          <div className="px-3 py-2 rounded-lg bg-white dark:bg-[#18271D] border border-indigo-200 dark:border-indigo-900 text-center">
            <div className="font-mono-num font-bold text-base text-[#0E6B38] dark:text-[#6EE7A0]">
              {sentCount}
            </div>
            <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">Sent</div>
          </div>
        </div>
      </div>

      {!isPostLaunch && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-3.5 text-xs text-[#14231B] dark:text-[#EAF2EC] flex items-start gap-2.5">
          <Clock className="w-4 h-4 text-[#A56D0A] dark:text-[#FBBF24] shrink-0 mt-0.5" />
          <div>
            <strong>Pre-Launch Mode (Starts {effectiveConfig.groupStartDate}):</strong> SAVA holds automated contribution, penalty, loan, and Monday 9:10 PM meeting-cutoff SMS until official launch on January 4, 2027. Onboarding SMS (interview link, confirmation, welcome ID) and manual broadcasts work immediately.
          </div>
        </div>
      )}

      {notice && (
        <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-3.5 py-2.5 text-xs text-[#0E6B38] dark:text-[#6EE7A0] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* SAVA Automated SMS Recommendations */}
      <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC] flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#C88A14]" />
              SAVA Smart SMS Recommendations ({pendingRecs.length} ready)
            </h2>
            <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
              Showing Member Name &amp; ID only. Messages are deduplicated per event/week so nobody receives duplicates.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs text-[#4B5E52] dark:text-[#9DB0A2] cursor-pointer">
              <input
                type="checkbox"
                checked={includeSwahili}
                onChange={(e) => setIncludeSwahili(e.target.checked)}
                className="rounded border-[#DCE5DC]"
              />
              Kiswahili SMS
            </label>
            <select
              value={simSlot}
              onChange={(e) => setSimSlot(Number(e.target.value) as PaymentSimSlot)}
              aria-label="Preferred Dispatch SIM slot"
              className="px-2.5 py-1.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-xs text-[#14231B] dark:text-[#EAF2EC]"
            >
              <option value={0}>Default SIM</option>
              <option value={1}>SIM 1</option>
              <option value={2}>SIM 2</option>
            </select>
            <button
              type="button"
              disabled={pendingRecs.length === 0 || busyKey === 'batch_all'}
              onClick={() => void handleQueueAllPending()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-lg bg-[#1E3A8A] hover:bg-[#172D6B] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              {busyKey === 'batch_all'
                ? 'Queueing...'
                : `Queue All (${pendingRecs.length})`}
            </button>
          </div>
        </div>

        {recommendations.length === 0 ? (
          <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] py-6 text-center border border-dashed border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg">
            No pending onboarding or SAVA recommendations right now.
          </p>
        ) : (
          <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30] max-h-96 overflow-y-auto pr-1">
            {recommendations.map((rec) => (
              <div
                key={rec.eventKey}
                className="py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-3 text-xs"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                      {rec.memberName}
                    </span>
                    <span className="font-mono-num text-[11px] font-semibold text-[#1E3A8A] dark:text-indigo-300">
                      {rec.memberCode}
                    </span>
                    <span className="text-[11px] font-medium text-[#A56D0A] dark:text-[#FBBF24]">
                      · {rec.categoryLabel}
                    </span>
                  </div>
                  <p className="text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
                    {rec.message}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={rec.alreadyQueued || busyKey === rec.eventKey}
                  onClick={() => void handleQueueSingle(rec)}
                  className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    rec.alreadyQueued
                      ? 'border border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2] opacity-70'
                      : 'bg-[#0E6B38] hover:bg-[#0B572D] text-white'
                  }`}
                >
                  {rec.alreadyQueued
                    ? 'Queued / Sent'
                    : busyKey === rec.eventKey
                      ? 'Queueing...'
                      : 'Queue SMS'}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Manual SMS Broadcast with SAVA Draft Assistant */}
      <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC] flex items-center gap-2">
            <Users className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
            Manual SMS Composer &amp; SAVA Drafter
          </h2>
          <div className="flex gap-2 text-xs">
            <button
              type="button"
              onClick={() => setSelectedUids(approvedMembers.map((m) => m.uid))}
              className="px-2.5 py-1 rounded border border-[#DCE5DC] dark:border-[#2A3D30] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] font-semibold cursor-pointer"
            >
              Select All ({approvedMembers.length})
            </button>
            <button
              type="button"
              onClick={() => setSelectedUids([])}
              className="px-2.5 py-1 rounded border border-[#DCE5DC] dark:border-[#2A3D30] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] text-[#4B5E52] dark:text-[#9DB0A2] cursor-pointer"
            >
              Clear
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 max-h-40 overflow-y-auto p-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018]">
          {approvedMembers.map((m) => {
            const checked = selectedUids.includes(m.uid);
            return (
              <label
                key={m.uid}
                className={`flex items-center gap-2 px-2.5 py-1.5 rounded text-xs cursor-pointer ${
                  checked
                    ? 'bg-indigo-50 dark:bg-indigo-950/50 text-[#1E3A8A] dark:text-indigo-200 font-semibold'
                    : 'text-[#14231B] dark:text-[#EAF2EC]'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleMember(m.uid)}
                  className="rounded border-[#DCE5DC]"
                />
                <span className="truncate">{m.displayName}</span>
                <span className="font-mono-num text-[11px] opacity-75 shrink-0">
                  {m.memberCode}
                </span>
              </label>
            );
          })}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
          <input
            type="text"
            value={manualIntent}
            onChange={(e) => setManualIntent(e.target.value)}
            placeholder="Tell SAVA what to write (e.g. congratulate consistent savers, remind meeting...)"
            className="sm:col-span-7 px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-xs text-[#14231B] dark:text-[#EAF2EC]"
          />
          <select
            value={tone}
            onChange={(e) => setTone(e.target.value as SavaSmsTone)}
            className="sm:col-span-2 px-2.5 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-xs text-[#14231B] dark:text-[#EAF2EC]"
          >
            <option value="warm">Warm</option>
            <option value="formal">Formal</option>
            <option value="urgent">Urgent</option>
            <option value="swahili">Kiswahili</option>
          </select>
          <button
            type="button"
            disabled={draftingWithSava}
            onClick={() => void handleDraftWithSava()}
            className="sm:col-span-3 inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg bg-[#C88A14] hover:bg-[#A56D0A] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {draftingWithSava ? 'SAVA Drafting...' : 'Draft with SAVA'}
          </button>
        </div>

        <div className="space-y-1.5">
          <textarea
            rows={3}
            maxLength={620}
            value={manualMessage}
            onChange={(e) => setManualMessage(e.target.value)}
            placeholder="Write your SMS message here (use {name} and {memberCode} placeholders — phone numbers are resolved silently by Allies Dispatch)..."
            className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-xs text-[#14231B] dark:text-[#EAF2EC]"
          />
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
            <span>
              {manualMessage.length} chars · ~{Math.max(1, Math.ceil(manualMessage.length / 160))} SMS part(s) · {selectedUids.length} recipient(s) selected
            </span>
            <button
              type="button"
              disabled={busyKey === 'manual_send' || selectedUids.length === 0 || manualMessage.trim().length < 3}
              onClick={() => void handleQueueManualBroadcast()}
              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#1E3A8A] hover:bg-[#172D6B] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              {busyKey === 'manual_send'
                ? 'Queueing...'
                : `Queue for Allies Dispatch (${selectedUids.length})`}
            </button>
          </div>
        </div>
      </div>

      {/* Live Dispatch Queue & Sent History */}
      <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-3">
        <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
          Allies Dispatch Queue &amp; Delivery History ({smsDispatchLogs.length})
        </h2>
        {smsDispatchLogs.length === 0 ? (
          <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] py-6 text-center border border-dashed border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg">
            No SMS queued or sent yet. Queued messages appear here for your Allies Dispatch Android app to send automatically.
          </p>
        ) : (
          <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30] max-h-80 overflow-y-auto text-xs">
            {smsDispatchLogs.slice(0, 40).map((log) => (
              <div key={log.id || log.eventKey} className="py-2.5 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                      {log.memberName}
                    </span>
                    <span className="font-mono-num text-[11px] text-[#1E3A8A] dark:text-indigo-300">
                      {log.memberCode}
                    </span>
                    <span className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                      · {log.category.replace(/_/g, ' ')} · {log.source.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <span
                    className={`font-semibold capitalize ${
                      log.status === 'sent' || log.status === 'delivered'
                        ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                        : log.status === 'failed'
                          ? 'text-red-700 dark:text-red-400'
                          : 'text-[#A56D0A] dark:text-[#FBBF24]'
                    }`}
                  >
                    {log.status}
                  </span>
                </div>
                <p className="text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
                  {log.message}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
