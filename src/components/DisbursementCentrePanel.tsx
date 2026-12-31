import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Clock,
  Lock,
  Send,
  Smartphone,
  Users,
} from 'lucide-react';
import type {
  AttendanceCheckInRecord,
  ContributionRecord,
  DirectoryMember,
  DisbursementBatchRecord,
  DisbursementItemRecord,
  GroupConfig,
  LedgerTransaction,
  LoanRecord,
  RepaymentRecord,
  UserAccount,
} from '../types/portal';
import {
  computeGroupFinancialReport,
  computeMemberFinancialSummary,
  formatKes,
} from '../lib/accounting';
import { filterCountedApprovedMembers } from '../lib/memberVisibility';
import {
  DISBURSEMENT_INTER_PAYMENT_DELAY_SECONDS,
  isLoanDisbursementWindowOpen,
  resolveMemberDisbursementLifecycle,
  roundKes,
  splitEqualSavingsDistribution,
} from '../lib/treasuryEngine';
import {
  confirmDisbursementItemResult,
  createLoanDisbursementItem,
  createSavingsDisbursementBatch,
} from '../lib/treasuryService';
import { markExternalAppLaunchWindow } from '../lib/portalService';

export function buildAllyTreasurerDisburseUri(params: {
  batchId: string;
  batchType: 'savings' | 'loan';
  totalAmountKes: number;
  recipientCount: number;
  spacingSeconds?: number;
}): string {
  const qs = new URLSearchParams({
    action: 'disburse',
    batchId: params.batchId,
    batchType: params.batchType,
    totalAmountKes: String(roundKes(params.totalAmountKes)),
    recipientCount: String(params.recipientCount),
    spacingSeconds: String(params.spacingSeconds ?? DISBURSEMENT_INTER_PAYMENT_DELAY_SECONDS),
    ussd: '*334#',
    mode: 'background_overlay',
    backgroundMode: 'true',
    autoDial: 'true',
    autoStartUssd: 'true',
    allowRespond: 'true',
    overlay: 'translucent',
    keepWebsiteOpen: 'true',
    returnToWebsite: 'true',
    pinEntry: 'manual_treasurer_only',
    portal: 'https://success-allies-2026-za.web.app',
  });
  return `allytreasurer://disburse?${qs.toString().replace(/\+/g, '%20')}`;
}

export function launchBackgroundAllyTreasurerUri(uri: string): void {
  if (typeof window === 'undefined' || !uri) return;
  markExternalAppLaunchWindow(600_000);
  try {
    window.location.assign(uri);
  } catch {
    try {
      const link = document.createElement('a');
      link.href = uri;
      link.rel = 'noopener';
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      window.setTimeout(() => {
        try {
          document.body.removeChild(link);
        } catch {
          // Ignore cleanup failure
        }
      }, 300);
    } catch {
      // Non-fatal on desktop browsers without companion app
    }
  }
}

export function buildSavingsAutoAllocationsMap(
  members: Array<{ uid: string; eligibleSavingsKes: number; hasValidPhone: boolean }>
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const m of members) {
    if (m.eligibleSavingsKes > 0 && m.hasValidPhone) {
      map[m.uid] = String(roundKes(m.eligibleSavingsKes));
    }
  }
  return map;
}

interface DisbursementCentrePanelProps {
  currentUser: UserAccount;
  groupConfig: GroupConfig;
  directory: DirectoryMember[];
  contributions: ContributionRecord[];
  transactions: LedgerTransaction[];
  loans: LoanRecord[];
  repayments: RepaymentRecord[];
  attendance: AttendanceCheckInRecord[];
  disbursementBatches: DisbursementBatchRecord[];
  disbursementItems: DisbursementItemRecord[];
  memberPhonesByUid?: Record<string, string>;
  onNotify?: (kind: 'success' | 'error', text: string) => void;
}

export const DisbursementCentrePanel: React.FC<DisbursementCentrePanelProps> = ({
  currentUser,
  groupConfig,
  directory,
  contributions,
  transactions,
  loans,
  repayments,
  attendance,
  disbursementBatches,
  disbursementItems,
  memberPhonesByUid = {},
  onNotify,
}) => {
  const [subMode, setSubMode] = useState<'savings' | 'loans'>('savings');
  const [distributionMode, setDistributionMode] = useState<'equal' | 'individual'>('individual');
  const [selectedUids, setSelectedUids] = useState<string[]>([]);
  const [individualAmounts, setIndividualAmounts] = useState<Record<string, string>>({});
  const [equalTotalKes, setEqualTotalKes] = useState('');
  const [batchTitle, setBatchTitle] = useState('Member Savings Disbursement');
  const [authNote, setAuthNote] = useState('');
  const [savingsPhonesVerified, setSavingsPhonesVerified] = useState(false);
  const [loanPhonesVerified, setLoanPhonesVerified] = useState<Record<string, boolean>>({});
  const [itemCodes, setItemCodes] = useState<Record<string, string>>({});
  const [itemNotes, setItemNotes] = useState<Record<string, string>>({});
  const [lastBatchLaunchUri, setLastBatchLaunchUri] = useState<string>('');
  const [busy, setBusy] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const showToast = (kind: 'success' | 'error', text: string) => {
    setBanner({ kind, text });
    onNotify?.(kind, text);
  };

  const loanGate = useMemo(() => isLoanDisbursementWindowOpen(groupConfig), [groupConfig]);

  const groupReport = useMemo(
    () =>
      computeGroupFinancialReport(
        transactions,
        loans,
        repayments,
        undefined,
        undefined,
        contributions
      ),
    [transactions, loans, repayments, contributions]
  );

  const memberRows = useMemo(() => {
    return filterCountedApprovedMembers(directory)
      .map((m) => {
        const sum = computeMemberFinancialSummary(
          m.uid,
          transactions,
          contributions,
          loans,
          repayments,
          attendance
        );
        const profilePhone = (memberPhonesByUid[m.uid] || '').trim();
        return {
          ...m,
          eligibleSavingsKes: Math.max(0, sum.individualSavingsBalanceKes),
          phone: profilePhone,
          hasValidPhone: profilePhone.length >= 9,
        };
      });
  }, [directory, transactions, contributions, loans, repayments, attendance, memberPhonesByUid]);

  const eligibleMembers = useMemo(
    () => memberRows.filter((m) => m.eligibleSavingsKes > 0),
    [memberRows]
  );

  const activeQueueStats = useMemo(() => {
    const active = disbursementItems.filter(
      (i) =>
        i.status === 'PENDING' ||
        i.status === 'AWAITING_APPROVAL' ||
        i.status === 'PROCESSING'
    );
    const inProgress = active.find((i) => i.status === 'PROCESSING');
    const completed = disbursementItems.filter(
      (i) => i.status === 'COMPLETED' || i.status === 'DISBURSED'
    );
    return { active, inProgress, completedCount: completed.length };
  }, [disbursementItems]);

  const selectedAllocations = useMemo(() => {
    const selected = memberRows.filter((m) => selectedUids.includes(m.uid));
    if (distributionMode === 'equal') {
      const splits = splitEqualSavingsDistribution(
        Number(equalTotalKes) || 0,
        selected.map((s) => ({
          memberUid: s.uid,
          eligibleSavingsKes: s.eligibleSavingsKes,
        }))
      );
      const map = new Map(splits.map((s) => [s.memberUid, s.amountKes]));
      return selected.map((m, idx) => ({
        memberUid: m.uid,
        memberName: m.displayName,
        memberCode: m.memberCode,
        recipientPhone: m.phone,
        hasValidPhone: m.hasValidPhone,
        amountKes: map.get(m.uid) || 0,
        sequenceIndex: idx,
        delayLabel: idx === 0 ? 'Immediate (#1)' : `+${idx} min (#${idx + 1})`,
      }));
    }
    return selected.map((m, idx) => {
      const rawVal = individualAmounts[m.uid];
      const numericVal =
        rawVal !== undefined && rawVal !== ''
          ? Number(rawVal) || 0
          : m.eligibleSavingsKes;
      return {
        memberUid: m.uid,
        memberName: m.displayName,
        memberCode: m.memberCode,
        recipientPhone: m.phone,
        hasValidPhone: m.hasValidPhone,
        amountKes: roundKes(Math.min(numericVal, m.eligibleSavingsKes)),
        sequenceIndex: idx,
        delayLabel: idx === 0 ? 'Immediate (#1)' : `+${idx} min (#${idx + 1})`,
      };
    });
  }, [memberRows, selectedUids, distributionMode, equalTotalKes, individualAmounts]);

  const selectedMissingPhones = useMemo(
    () => selectedAllocations.filter((a) => !a.hasValidPhone),
    [selectedAllocations]
  );

  const totalProposedKes = useMemo(
    () => roundKes(selectedAllocations.reduce((s, a) => s + a.amountKes, 0)),
    [selectedAllocations]
  );

  const approvedLoans = useMemo(
    () => loans.filter((l) => l.status === 'approved'),
    [loans]
  );

  const toggleMember = (uid: string) => {
    setSavingsPhonesVerified(false);
    const row = memberRows.find((m) => m.uid === uid);
    setSelectedUids((prev) => {
      const isSelected = prev.includes(uid);
      if (isSelected) {
        return prev.filter((id) => id !== uid);
      }
      if (row && row.eligibleSavingsKes > 0) {
        setIndividualAmounts((amtPrev) => ({
          ...amtPrev,
          [uid]: amtPrev[uid] || String(roundKes(row.eligibleSavingsKes)),
        }));
      }
      return [...prev, uid];
    });
  };

  const handleSelectAllEligible = () => {
    setSavingsPhonesVerified(false);
    const selectable = eligibleMembers.filter((m) => m.hasValidPhone);
    setSelectedUids(selectable.map((m) => m.uid));
    setIndividualAmounts((prev) => ({
      ...prev,
      ...buildSavingsAutoAllocationsMap(selectable),
    }));
  };

  const handleCreateSavingsBatch = async () => {
    if (!savingsPhonesVerified) {
      showToast(
        'error',
        'Please confirm you have verified with the selected member(s) that their Profile & Security phone numbers are working and correct.'
      );
      return;
    }
    if (selectedMissingPhones.length > 0) {
      showToast(
        'error',
        `Missing Profile & Security phone number for: ${selectedMissingPhones.map((m) => m.memberName).join(', ')}.`
      );
      return;
    }
    setBusy('batch');
    try {
      const batchId = await createSavingsDisbursementBatch({
        actor: currentUser,
        title: batchTitle,
        distributionMode,
        availableFundsSnapshotKes: groupReport.totalIndividualSavingsPoolKes,
        authorizationNote: authNote,
        phoneVerifiedByTreasurer: true,
        recipients: selectedAllocations,
      });

      const launchUri = buildAllyTreasurerDisburseUri({
        batchId,
        batchType: 'savings',
        totalAmountKes: totalProposedKes,
        recipientCount: selectedAllocations.length,
        spacingSeconds: DISBURSEMENT_INTER_PAYMENT_DELAY_SECONDS,
      });
      setLastBatchLaunchUri(launchUri);
      launchBackgroundAllyTreasurerUri(launchUri);

      setSelectedUids([]);
      setIndividualAmounts({});
      setEqualTotalKes('');
      setAuthNote('');
      setSavingsPhonesVerified(false);
      showToast(
        'success',
        `Savings batch ${batchId} queued (${formatKes(totalProposedKes)}). Ally Treasurer triggered in background overlay with 60s spacing between members.`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Unable to create savings batch.');
    } finally {
      setBusy(null);
    }
  };

  const handleQueueLoanDisbursement = async (loan: LoanRecord) => {
    if (!loan.id) return;
    const profilePhone = (memberPhonesByUid[loan.memberUid] || '').trim();
    if (profilePhone.length < 9) {
      showToast(
        'error',
        `${loan.memberName} has no phone number saved in Profile & Security. Ask the member to update it first.`
      );
      return;
    }
    if (!loanPhonesVerified[loan.id]) {
      showToast(
        'error',
        `Confirm you have verified ${profilePhone} with ${loan.memberName} before queueing loan disbursement.`
      );
      return;
    }
    setBusy(loan.id);
    try {
      const itemId = await createLoanDisbursementItem({
        actor: currentUser,
        groupConfig,
        loanId: loan.id,
        memberUid: loan.memberUid,
        memberName: loan.memberName,
        memberCode: '',
        recipientPhone: profilePhone,
        amountKes: loan.principalKes,
        authorizationNote: authNote || `Approved loan ${loan.id}`,
        phoneVerifiedByTreasurer: true,
      });
      const launchUri = buildAllyTreasurerDisburseUri({
        batchId: itemId,
        batchType: 'loan',
        totalAmountKes: loan.principalKes,
        recipientCount: 1,
        spacingSeconds: DISBURSEMENT_INTER_PAYMENT_DELAY_SECONDS,
      });
      setLastBatchLaunchUri(launchUri);
      launchBackgroundAllyTreasurerUri(launchUri);
      setLoanPhonesVerified((p) => ({ ...p, [loan.id!]: false }));
      showToast('success', `Loan disbursement item ${itemId} queued for ${loan.memberName} (${profilePhone}).`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Loan disbursement blocked.');
    } finally {
      setBusy(null);
    }
  };

  const handleConfirmItem = async (
    item: DisbursementItemRecord,
    outcome: 'COMPLETED' | 'FAILED' | 'REJECTED'
  ) => {
    setBusy(item.itemId);
    try {
      await confirmDisbursementItemResult({
        itemId: item.itemId,
        actor: currentUser,
        outcome,
        verifiedMpesaCode: itemCodes[item.itemId] || '',
        note: itemNotes[item.itemId] || '',
      });
      showToast('success', `Recipient ${item.memberName} marked ${outcome}.`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] p-4 shadow-xs sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 font-display text-lg font-bold text-[#14231B] dark:text-[#EAF2EC]">
              <Send className="h-5 w-5 text-[#0E6B38] dark:text-[#6EE7A0]" />
              Disbursement Centre
            </h2>
            <p className="mt-0.5 text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
              Savings disbursement pays each member strictly from their verified savings balance via Ally Treasurer background overlay (1 minute (60 seconds) gap between members; manual PIN entry).
            </p>
          </div>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => setSubMode('savings')}
              className={`rounded-xl px-3 py-2 text-xs font-semibold cursor-pointer ${
                subMode === 'savings'
                  ? 'bg-[#0E6B38] text-white'
                  : 'bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2] hover:bg-[#E7EEE7] dark:hover:bg-[#1E3125]'
              }`}
            >
              Savings Disbursement
            </button>
            <button
              type="button"
              onClick={() => setSubMode('loans')}
              className={`rounded-xl px-3 py-2 text-xs font-semibold cursor-pointer ${
                subMode === 'loans'
                  ? 'bg-[#0E6B38] text-white'
                  : 'bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2] hover:bg-[#E7EEE7] dark:hover:bg-[#1E3125]'
              }`}
            >
              Loan Disbursement
            </button>
          </div>
        </div>

        {activeQueueStats.active.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-200 dark:border-sky-800/70 bg-sky-50/80 dark:bg-[#10222E] p-3 text-xs text-sky-900 dark:text-sky-200">
            <div className="flex items-start gap-2">
              <Clock className="mt-0.5 h-4 w-4 shrink-0 text-sky-700 dark:text-sky-300" />
              <div>
                <div className="font-bold">
                  60s Sequenced Payout Queue Active ({activeQueueStats.active.length} pending · {activeQueueStats.completedCount} disbursed)
                </div>
                <div className="text-[11px] opacity-90">
                  {activeQueueStats.inProgress
                    ? `Disbursing ${activeQueueStats.inProgress.memberName} (${formatKes(activeQueueStats.inProgress.amountKes)}) — overlay pauses before PIN entry, waits for Safaricom SMS, then delays 60 seconds.`
                    : 'Waiting for Ally Treasurer background overlay execution. Keep browser tab open; app runs via overlay without replacing this tab.'}
                </div>
              </div>
            </div>
            {lastBatchLaunchUri && (
              <a
                href={lastBatchLaunchUri}
                onClick={() => markExternalAppLaunchWindow(600_000)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] px-3 py-1.5 text-[11px] font-semibold text-white cursor-pointer"
              >
                <Smartphone className="h-3.5 w-3.5" />
                <span>Launch Overlay Service (*334#)</span>
              </a>
            )}
          </div>
        )}

        {banner && (
          <div
            className={`mt-3 flex items-center gap-2 rounded-xl border p-3 text-xs ${
              banner.kind === 'success'
                ? 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/35 text-[#0E6B38] dark:text-[#6EE7A0]'
                : 'border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/35 text-rose-800 dark:text-rose-200'
            }`}
          >
            {banner.kind === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            )}
            <span>{banner.text}</span>
          </div>
        )}
      </div>

      {/* Savings Disbursement */}
      {subMode === 'savings' && (
        <div className="rounded-2xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] p-4 shadow-xs sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-2 font-display text-sm font-bold text-[#14231B] dark:text-[#EAF2EC]">
                <Users className="h-4 w-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                Eligible Members ({eligibleMembers.length})
              </h3>
              <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                Available Individual Savings Pool:{' '}
                <strong className="font-mono-num tabular-nums text-[#0E6B38] dark:text-[#6EE7A0]">
                  {formatKes(groupReport.totalIndividualSavingsPoolKes)}
                </strong>{' '}
                · Auto-caps strictly to each member&apos;s personal savings balance
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleSelectAllEligible}
                className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] px-3 py-1.5 text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
              >
                Select All Eligible
              </button>
              <select
                value={distributionMode}
                onChange={(e) => setDistributionMode(e.target.value as 'equal' | 'individual')}
                className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-2.5 py-1.5 text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC]"
              >
                <option value="individual">Exact Member Savings (Recommended)</option>
                <option value="equal">Equal Split (Capped at Savings)</option>
              </select>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input
              type="text"
              placeholder="Batch Title"
              value={batchTitle}
              onChange={(e) => setBatchTitle(e.target.value)}
              className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-3 py-1.5 text-xs text-[#14231B] dark:text-[#EAF2EC] placeholder:text-[#4B5E52]/65 dark:placeholder:text-[#9DB0A2]/60"
            />
            {distributionMode === 'equal' && (
              <input
                type="number"
                min={1}
                placeholder="Total Pool to Split Equally (KES)"
                value={equalTotalKes}
                onChange={(e) => setEqualTotalKes(e.target.value)}
                className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-3 py-1.5 text-xs text-[#14231B] dark:text-[#EAF2EC] font-mono-num tabular-nums"
              />
            )}
            <input
              type="text"
              placeholder="Group Authorization / Meeting Ref"
              value={authNote}
              onChange={(e) => setAuthNote(e.target.value)}
              className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-3 py-1.5 text-xs text-[#14231B] dark:text-[#EAF2EC] placeholder:text-[#4B5E52]/65 dark:placeholder:text-[#9DB0A2]/60"
            />
          </div>

          <div className="mt-3 overflow-x-auto rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30]">
            <table className="min-w-full divide-y divide-[#DCE5DC] dark:divide-[#2A3D30] text-xs">
              <thead className="bg-[#FAFAF8] dark:bg-[#132018] text-left text-[11px] font-semibold uppercase text-[#4B5E52] dark:text-[#9DB0A2]">
                <tr>
                  <th className="px-3 py-2">Pick</th>
                  <th className="px-3 py-2">Member</th>
                  <th className="px-3 py-2">Profile &amp; Security Phone</th>
                  <th className="px-3 py-2">Pacing</th>
                  <th className="px-3 py-2 text-right">Eligible Savings</th>
                  <th className="px-3 py-2 text-right">Disburse Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30] bg-white dark:bg-[#18271D]">
                {memberRows.map((m) => {
                  const checked = selectedUids.includes(m.uid);
                  const alloc = selectedAllocations.find((a) => a.memberUid === m.uid);
                  return (
                    <tr key={m.uid}>
                      <td className="px-3 py-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={m.eligibleSavingsKes <= 0 || !m.hasValidPhone}
                          onChange={() => toggleMember(m.uid)}
                        />
                      </td>
                      <td className="px-3 py-2 font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                        {m.displayName}
                      </td>
                      <td className="px-3 py-2">
                        {m.hasValidPhone ? (
                          <span className="inline-flex items-center gap-1 rounded bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                            <Lock className="h-3 w-3 text-[#4B5E52] dark:text-[#9DB0A2]" />
                            {m.phone}
                          </span>
                        ) : (
                          <span className="rounded bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 px-2 py-0.5 text-[10px] font-semibold text-[#A56D0A] dark:text-[#FBBF24]">
                            Missing — update in Profile &amp; Security
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-[11px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2]">
                        {checked && alloc ? alloc.delayLabel : '—'}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold text-[#0E6B38] dark:text-[#6EE7A0] font-mono-num tabular-nums">
                        {formatKes(m.eligibleSavingsKes)}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {distributionMode === 'individual' ? (
                          <input
                            type="number"
                            min={0}
                            max={m.eligibleSavingsKes}
                            disabled={!checked}
                            placeholder="KES"
                            value={
                              checked
                                ? (individualAmounts[m.uid] ?? String(roundKes(m.eligibleSavingsKes)))
                                : ''
                            }
                            onChange={(e) =>
                              setIndividualAmounts((p) => ({ ...p, [m.uid]: e.target.value }))
                            }
                            className="w-28 rounded border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-2 py-1 text-right text-xs text-[#14231B] dark:text-[#EAF2EC] font-mono-num tabular-nums disabled:opacity-50"
                          />
                        ) : (
                          <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC] font-mono-num tabular-nums">
                            {checked ? formatKes(alloc?.amountKes || 0) : '—'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="mt-3 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/75 dark:bg-[#241B0D] p-3 text-xs text-amber-950 dark:text-amber-100">
            <div className="font-semibold text-[#A56D0A] dark:text-[#FBBF24]">
              Profile Phone Verification &amp; 60-Second Background Overlay Execution
            </div>
            <p className="mt-0.5 text-[11px] text-amber-900/90 dark:text-amber-200/90">
              Recipient numbers come strictly from each member&apos;s <strong>Profile &amp; Security</strong> tab and payout amounts are capped to each member&apos;s exact savings balance. Ally Treasurer runs in the background overlay without leaving this tab, removes the overlay for manual M-Pesa PIN entry, marks the member <strong>Disbursed</strong> on confirmation SMS, waits <strong>60 seconds</strong>, and advances to the next member.
            </p>
            <label className="mt-2 flex cursor-pointer items-start gap-2 text-[11px] font-semibold text-[#14231B] dark:text-[#EAF2EC]">
              <input
                type="checkbox"
                checked={savingsPhonesVerified}
                disabled={selectedAllocations.length === 0}
                onChange={(e) => setSavingsPhonesVerified(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                I confirm I have verified directly with the selected member(s) that their Profile &amp; Security phone number(s) shown above are working and correct before disbursement.
              </span>
            </label>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-3 text-xs text-[#14231B] dark:text-[#EAF2EC]">
            <div>
              Selected Recipients: <strong>{selectedAllocations.length}</strong> • Est. Duration:{' '}
              <strong>
                {selectedAllocations.length > 1
                  ? `${selectedAllocations.length - 1} min interval (60s gap)`
                  : selectedAllocations.length === 1
                  ? 'Immediate'
                  : '—'}
              </strong>{' '}
              • Proposed Total:{' '}
              <strong
                className={`font-mono-num tabular-nums ${
                  totalProposedKes > groupReport.totalIndividualSavingsPoolKes
                    ? 'text-rose-700 dark:text-rose-300'
                    : 'text-[#0E6B38] dark:text-[#6EE7A0]'
                }`}
              >
                {formatKes(totalProposedKes)}
              </strong>
            </div>
            <button
              type="button"
              disabled={
                busy === 'batch' ||
                selectedAllocations.length === 0 ||
                selectedMissingPhones.length > 0 ||
                !savingsPhonesVerified ||
                totalProposedKes <= 0 ||
                totalProposedKes > groupReport.totalIndividualSavingsPoolKes
              }
              onClick={handleCreateSavingsBatch}
              className="rounded-xl bg-[#0E6B38] hover:bg-[#0B572D] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
            >
              Queue &amp; Trigger Background Disbursement
            </button>
          </div>
        </div>
      )}

      {/* Loan Disbursement */}
      {subMode === 'loans' && (
        <div className="rounded-2xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] p-4 shadow-xs sm:p-6">
          <div
            className={`mb-4 flex items-start gap-2 rounded-xl border p-3 text-xs ${
              loanGate.open
                ? 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/35 text-[#0E6B38] dark:text-[#6EE7A0]'
                : 'border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-[#241B0D] text-[#A56D0A] dark:text-[#FBBF24]'
            }`}
          >
            <Lock className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <strong>{loanGate.open ? 'Loan Disbursement Active' : 'Loan Disbursement Locked'}</strong>
              <div>{loanGate.message}</div>
            </div>
          </div>

          <h3 className="flex items-center gap-2 font-display text-sm font-bold text-[#14231B] dark:text-[#EAF2EC]">
            <Banknote className="h-4 w-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
            Approved Loans Ready for Queue ({approvedLoans.length})
          </h3>
          {approvedLoans.length === 0 ? (
            <p className="mt-2 text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
              No approved loans awaiting disbursement. Existing loan eligibility rules remain unchanged.
            </p>
          ) : (
            <div className="mt-3 space-y-2.5">
              {approvedLoans.map((loan) => {
                const profilePhone = (memberPhonesByUid[loan.memberUid] || '').trim();
                const hasPhone = profilePhone.length >= 9;
                const verified = Boolean(loan.id && loanPhonesVerified[loan.id]);
                return (
                  <div
                    key={loan.id}
                    className="space-y-2 rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-bold text-[#14231B] dark:text-[#EAF2EC]">
                          {loan.memberName} — <span className="font-mono-num tabular-nums">{formatKes(loan.principalKes)}</span>
                        </div>
                        <div className="text-[#4B5E52] dark:text-[#9DB0A2]">{loan.purpose}</div>
                        <div className="mt-1 text-[11px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2]">
                          Profile &amp; Security Phone:{' '}
                          {hasPhone ? (
                            <span className="font-mono text-[#14231B] dark:text-[#EAF2EC]">{profilePhone}</span>
                          ) : (
                            <span className="text-[#A56D0A] dark:text-[#FBBF24]">
                              Missing — member must update Profile &amp; Security
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={!loanGate.open || !hasPhone || !verified || busy === loan.id}
                        onClick={() => handleQueueLoanDisbursement(loan)}
                        className="rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] px-3 py-1.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
                      >
                        Queue Loan Disbursement
                      </button>
                    </div>
                    {hasPhone && loan.id && (
                      <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[#14231B] dark:text-[#EAF2EC]">
                        <input
                          type="checkbox"
                          checked={verified}
                          onChange={(e) =>
                            setLoanPhonesVerified((p) => ({ ...p, [loan.id!]: e.target.checked }))
                          }
                        />
                        <span>
                          I have verified with {loan.memberName} that {profilePhone} is active and correct.
                        </span>
                      </label>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Per-Recipient Verification Queue */}
      <div className="rounded-2xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] p-4 shadow-xs sm:p-6">
        <h3 className="font-display text-sm font-bold text-[#14231B] dark:text-[#EAF2EC]">
          Per-Recipient Disbursement Verification ({disbursementItems.length} items •{' '}
          {disbursementBatches.length} batches)
        </h3>
        <p className="mt-0.5 text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
          Never mark an entire batch paid when initiated. Each recipient updates automatically from Safaricom confirmation SMS (or manual entry below), then waits 60s before the next member.
        </p>

        {disbursementItems.length === 0 ? (
          <p className="mt-2 text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
            No disbursement items queued yet.
          </p>
        ) : (
          <div className="mt-3 space-y-2.5">
            {disbursementItems.map((item) => {
              const open =
                item.status === 'PENDING' ||
                item.status === 'AWAITING_APPROVAL' ||
                item.status === 'PROCESSING';
              const lifecycle = resolveMemberDisbursementLifecycle(item);
              const seqLabel =
                typeof item.sequenceIndex === 'number'
                  ? item.sequenceIndex === 0
                    ? 'Seq #1 (Immediate)'
                    : `Seq #${item.sequenceIndex + 1} (+${item.delayAfterPrevSeconds ?? 60}s after prev)`
                  : '';
              return (
                <div
                  key={item.itemId}
                  className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono font-bold text-[#14231B] dark:text-[#EAF2EC]">
                        {item.itemId}
                      </span>{' '}
                      •{' '}
                      <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                        {item.memberName}
                      </span>{' '}
                      •{' '}
                      <span className="uppercase text-[#4B5E52] dark:text-[#9DB0A2]">
                        {item.batchType}
                      </span>{' '}
                      •{' '}
                      <strong className="font-mono-num tabular-nums text-[#0E6B38] dark:text-[#6EE7A0]">
                        {formatKes(item.amountKes)}
                      </strong>
                      <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                        Batch: {item.batchId} • Profile Phone: {item.recipientPhone || 'Not set'}
                        {item.phoneVerifiedByTreasurer && ' (Verified)'}
                        {seqLabel && ` • ${seqLabel}`}
                        {item.verifiedMpesaCode && ` • M-Pesa: ${item.verifiedMpesaCode}`}
                      </div>
                    </div>
                    <span className="rounded-md border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-2 py-0.5 text-[10px] font-bold text-[#14231B] dark:text-[#EAF2EC]">
                      {lifecycle.label}
                    </span>
                  </div>
                  {open && (
                    <div className="mt-2 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={buildAllyTreasurerDisburseUri({
                            batchId: item.batchId || item.itemId,
                            batchType: item.batchType,
                            totalAmountKes: item.amountKes,
                            recipientCount: 1,
                            spacingSeconds: DISBURSEMENT_INTER_PAYMENT_DELAY_SECONDS,
                          })}
                          onClick={() => markExternalAppLaunchWindow(600_000)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] px-2.5 py-1.5 text-[11px] font-semibold text-white"
                        >
                          <Smartphone className="h-3.5 w-3.5" />
                          <span>Dial *334# in Allies Treasurer</span>
                        </a>
                      </div>
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <input
                          type="text"
                          placeholder="Verified M-Pesa Code"
                          value={itemCodes[item.itemId] || ''}
                          onChange={(e) => setItemCodes((p) => ({ ...p, [item.itemId]: e.target.value }))}
                          className="flex-1 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-2.5 py-1.5 font-mono text-xs text-[#14231B] dark:text-[#EAF2EC]"
                        />
                        <input
                          type="text"
                          placeholder="Note / failure reason"
                          value={itemNotes[item.itemId] || ''}
                          onChange={(e) => setItemNotes((p) => ({ ...p, [item.itemId]: e.target.value }))}
                          className="flex-1 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-2.5 py-1.5 text-xs text-[#14231B] dark:text-[#EAF2EC]"
                        />
                        <button
                          type="button"
                          disabled={busy === item.itemId}
                          onClick={() => handleConfirmItem(item, 'COMPLETED')}
                          className="rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] px-2.5 py-1.5 text-[11px] font-semibold text-white cursor-pointer"
                        >
                          Mark Disbursed
                        </button>
                        <button
                          type="button"
                          disabled={busy === item.itemId}
                          onClick={() => handleConfirmItem(item, 'FAILED')}
                          className="rounded-lg border border-rose-300 dark:border-rose-800/70 bg-white dark:bg-[#121F17] px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300 cursor-pointer"
                        >
                          Flag Failed
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
