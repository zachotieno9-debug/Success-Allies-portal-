import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FileSpreadsheet,
  Landmark,
  Layers,
  Percent,
  RefreshCw,
  Scale,
  ShieldCheck,
  Smartphone,
  Terminal,
  UserPlus,
  XCircle,
} from 'lucide-react';
import type {
  ContributionRecord,
  DirectoryMember,
  DisbursementItemRecord,
  LedgerTransaction,
  LoanRecord,
  ReconciliationSnapshotRecord,
  RepaymentRecord,
  ReversalRequestRecord,
  TreasuryAccountRecord,
  TreasuryCommandRecord,
  TreasurerSubmissionRecord,
  UserAccount,
} from '../types/portal';
import { computeGroupFinancialReport, formatKes } from '../lib/accounting';
import {
  categorizeTreasuryLedgers,
  computeFinancialReconciliation,
  computePendingDisbursementTotal,
  computePendingRefundsTotal,
  computeVerifiedMpesaHoldingForMshwariDeposit,
  evaluateBackupTreasurerContinuity,
  evaluatePostMeetingDepositReminder,
  evaluateTreasuryCashMismatch,
  isTreasuryBalanceStale,
  parseMshwariBalanceSms,
} from '../lib/treasuryEngine';
import { filterCountedApprovedMembers } from '../lib/memberVisibility';
import {
  confirmReversalRefundExecution,
  createTreasuryCommand,
  decideReversalRequest,
  recordConfirmedTreasuryBalance,
  recordMshwariInterestEarned,
  recordVerifiedTreasuryCommandResult,
  saveReconciliationSnapshot,
} from '../lib/treasuryService';
import {
  approveOrUpdateMemberRole,
  buildAlliesTreasurerCommandUri,
  launchAlliesTreasurerApp,
  markExternalAppLaunchWindow,
  notifyTreasurersMshwariTransferNeeded,
} from '../lib/portalService';
import { exportMonthlyTreasuryPackPdf } from '../lib/pdfExport';

interface TreasuryManagementPanelProps {
  currentUser: UserAccount;
  contributions: ContributionRecord[];
  transactions: LedgerTransaction[];
  loans: LoanRecord[];
  repayments: RepaymentRecord[];
  treasuryAccounts: TreasuryAccountRecord[];
  treasuryCommands: TreasuryCommandRecord[];
  reversalRequests: ReversalRequestRecord[];
  disbursementItems: DisbursementItemRecord[];
  reconciliationSnapshots: ReconciliationSnapshotRecord[];
  treasurerSubmissions?: TreasurerSubmissionRecord[];
  allUsers?: UserAccount[];
  directory?: DirectoryMember[];
  onExportMonthlyPack?: () => void;
  onNotify?: (kind: 'success' | 'error', text: string) => void;
}

type LedgerViewKey =
  | 'mpesa'
  | 'mshwari'
  | 'savings'
  | 'loans'
  | 'refunds'
  | 'other';

export const TreasuryManagementPanel: React.FC<TreasuryManagementPanelProps> = ({
  currentUser,
  contributions,
  transactions,
  loans,
  repayments,
  treasuryAccounts,
  treasuryCommands,
  reversalRequests,
  disbursementItems,
  reconciliationSnapshots,
  treasurerSubmissions = [],
  allUsers,
  directory,
  onExportMonthlyPack,
  onNotify,
}) => {
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // Collapsible section visibility states for mobile-first scanning
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    deposit: true,       // Card A: Deposit to M-Shwari (*334#)
    checkSync: true,     // Card B: Check & Sync M-Shwari Balance
    withdraw: false,     // Card C: Withdraw from M-Shwari
    reversals: false,    // Reversal Approval & Refund Execution
    commands: false,     // Firebase Command Queue
    ledgers: false,      // Separate Account Ledgers
    reconciliation: true,// Financial Reconciliation Engine
  });

  const toggleSection = (key: string) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleExpandAll = () => {
    setOpenSections({
      deposit: true,
      checkSync: true,
      withdraw: true,
      reversals: true,
      commands: true,
      ledgers: true,
      reconciliation: true,
    });
  };

  const handleCollapseAll = () => {
    setOpenSections({
      deposit: true,
      checkSync: false,
      withdraw: false,
      reversals: false,
      commands: false,
      ledgers: false,
      reconciliation: false,
    });
  };

  // Treasury operation form states
  const [depositAmt, setDepositAmt] = useState('');
  const [depositNote, setDepositNote] = useState('');
  const [withdrawAmt, setWithdrawAmt] = useState('');
  const [withdrawReason, setWithdrawReason] = useState('');
  const [mshwariSmsInput, setMshwariSmsInput] = useState('');
  const [balAccount, setBalAccount] = useState<'mpesa_main' | 'mshwari_savings'>('mpesa_main');
  const [balValue, setBalValue] = useState('');
  const [balSource, setBalSource] = useState('Safaricom SMS / Statement');
  const [balRef, setBalRef] = useState('');

  // Command confirmation inputs
  const [cmdCodes, setCmdCodes] = useState<Record<string, string>>({});
  const [cmdBalances, setCmdBalances] = useState<Record<string, string>>({});
  const [cmdNotes, setCmdNotes] = useState<Record<string, string>>({});
  const [lastCommandLaunch, setLastCommandLaunch] = useState<{
    commandId: string;
    label: string;
    uri: string;
  } | null>(null);

  // Reversal inputs
  const [revNotes, setRevNotes] = useState<Record<string, string>>({});
  const [revCodes, setRevCodes] = useState<Record<string, string>>({});

  // Separate ledgers & reconciliation
  const [ledgerTab, setLedgerTab] = useState<LedgerViewKey>('mpesa');
  const [reconNote, setReconNote] = useState('');

  // Monthly M-Shwari interest earned posting
  const [interestAmt, setInterestAmt] = useState('');
  const [interestMonth, setInterestMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [interestRef, setInterestRef] = useState('');
  const [interestNote, setInterestNote] = useState('');

  // Backup Treasurer continuity & manual weekly digest
  const [selectedBackupUid, setSelectedBackupUid] = useState('');
  const [digestBusy, setDigestBusy] = useState(false);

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

  const mpesaAcc = useMemo(
    () => treasuryAccounts.find((a) => a.accountId === 'mpesa_main'),
    [treasuryAccounts]
  );
  const mshwariAcc = useMemo(
    () => treasuryAccounts.find((a) => a.accountId === 'mshwari_savings'),
    [treasuryAccounts]
  );
  const mpesaStale = isTreasuryBalanceStale(mpesaAcc);
  const mshwariStale = isTreasuryBalanceStale(mshwariAcc);

  const totalVerifiedContributions = useMemo(
    () =>
      contributions
        .filter((c) => c.status === 'posted')
        .reduce((s, c) => s + (Number(c.totalAmountKes) || 0), 0),
    [contributions]
  );
  const pendingRefundsKes = useMemo(
    () => computePendingRefundsTotal(reversalRequests),
    [reversalRequests]
  );
  const pendingDisbursementsKes = useMemo(
    () => computePendingDisbursementTotal(disbursementItems),
    [disbursementItems]
  );

  const mpesaHolding = useMemo(
    () =>
      computeVerifiedMpesaHoldingForMshwariDeposit({
        contributions,
        transactions,
        treasuryCommands,
        treasurerSubmissions,
      }),
    [contributions, transactions, treasuryCommands, treasurerSubmissions]
  );

  const parsedMshwariPreview = useMemo(
    () => (mshwariSmsInput.trim() ? parseMshwariBalanceSms(mshwariSmsInput) : null),
    [mshwariSmsInput]
  );

  const ledgerBuckets = useMemo(
    () => categorizeTreasuryLedgers(transactions),
    [transactions]
  );

  const activeLedgerRows = useMemo(() => {
    switch (ledgerTab) {
      case 'mpesa':
        return ledgerBuckets.mpesaMovements;
      case 'mshwari':
        return ledgerBuckets.mshwariMovements;
      case 'savings':
        return ledgerBuckets.memberSavingsMovements;
      case 'loans':
        return ledgerBuckets.loanDisbursementMovements;
      case 'refunds':
        return ledgerBuckets.refundMovements;
      default:
        return ledgerBuckets.otherMovements;
    }
  }, [ledgerTab, ledgerBuckets]);

  const recon = useMemo(
    () =>
      computeFinancialReconciliation({
        transactions,
        contributions,
        loans,
        repayments,
        treasuryAccounts,
        reversalRequests,
        disbursementItems,
        treasuryCommands,
      }),
    [
      transactions,
      contributions,
      loans,
      repayments,
      treasuryAccounts,
      reversalRequests,
      disbursementItems,
      treasuryCommands,
    ]
  );

  const mismatchAlert = useMemo(
    () =>
      evaluateTreasuryCashMismatch({
        expectedLedgerTotalKes: recon.expectedExternalTotalKes,
        actualConfirmedMshwariKes: mshwariAcc?.hasConfirmedBalance ? mshwariAcc.confirmedBalanceKes : 0,
        pendingMpesaHoldingKes: mpesaHolding.pendingDepositToMshwariKes,
        hasConfirmedExternal: Boolean(mshwariAcc?.hasConfirmedBalance),
      }),
    [recon.expectedExternalTotalKes, mshwariAcc, mpesaHolding.pendingDepositToMshwariKes]
  );

  const depositReminder = useMemo(
    () => evaluatePostMeetingDepositReminder(mpesaHolding.pendingDepositToMshwariKes),
    [mpesaHolding.pendingDepositToMshwariKes]
  );

  const continuity = useMemo(
    () => evaluateBackupTreasurerContinuity(directory || []),
    [directory]
  );

  const canManageLeadershipRoles =
    currentUser.role === 'chairperson' || currentUser.role === 'admin';

  const handlePanelExportPack = async () => {
    if (onExportMonthlyPack) {
      onExportMonthlyPack();
      return;
    }
    const currentMonthLabel = new Date().toLocaleString('en-KE', { month: 'long', year: 'numeric' });
    const secUser = allUsers?.find((u) => u.role === 'secretary') || directory?.find((d) => d.role === 'secretary');
    const chairUser = allUsers?.find((u) => u.role === 'chairperson') || directory?.find((d) => d.role === 'chairperson');

    const contributionRows = filterCountedApprovedMembers(directory || []).map((m) => ({
      memberName: m.displayName,
      memberCode: m.memberCode || '-',
      totalPaidKes: contributions
        .filter((c) => c.memberUid === m.uid && c.status === 'posted')
        .reduce((s, c) => s + (Number(c.totalAmountKes) || 0), 0),
      growthKes: contributions
        .filter((c) => c.memberUid === m.uid && c.status === 'posted')
        .reduce((s, c) => s + (Number(c.growthAllocationKes) || 0), 0),
      savingsKes: contributions
        .filter((c) => c.memberUid === m.uid && c.status === 'posted')
        .reduce((s, c) => s + (Number(c.savingsAllocationKes) || 0), 0),
      finesPaidKes: transactions
        .filter(
          (t) =>
            t.memberUid === m.uid &&
            t.direction === 'credit' &&
            (t.type === 'fine' || t.type === 'penalty_late' || t.type === 'penalty_absence')
        )
        .reduce((s, t) => s + (Number(t.amountKes) || 0), 0),
      status: 'Active',
    }));

    const disbursementRows = disbursementItems.map((d) => ({
      recipientName: d.memberName,
      batchType: d.batchType,
      amountKes: d.amountKes,
      mpesaCode: d.verifiedMpesaCode,
      status: d.status,
    }));

    const totalLoanDisbursementsPeriodKes = loans
      .filter((l) => l.status === 'disbursed' || l.status === 'repaid' || l.status === 'overdue' || l.status === 'repaid_clearance_pending' || l.status === 'cleared')
      .reduce((s, l) => s + (Number(l.principalKes) || 0), 0);
    const totalLoanRepaymentsPeriodKes = repayments
      .reduce((s, r) => s + (Number(r.principalPortionKes) || 0), 0);

    await exportMonthlyTreasuryPackPdf({
      periodLabel: currentMonthLabel,
      treasurerName: currentUser.displayName,
      treasurerPhone: currentUser.memberCode || 'Treasury Desk',
      secretaryName: secUser?.displayName,
      chairpersonName: chairUser?.displayName,
      confirmedMshwariBalanceKes: mshwariAcc?.hasConfirmedBalance ? mshwariAcc.confirmedBalanceKes : 0,
      lastMshwariMpesaCode: mshwariAcc?.lastMpesaCode,
      lastMshwariConfirmedAt: mshwariAcc?.lastConfirmedAtIso,
      verifiedMpesaHoldingKes: mpesaHolding.verifiedPaymentsTotalKes,
      pendingDepositToMshwariKes: mpesaHolding.pendingDepositToMshwariKes,
      totalContributionsPeriodKes: totalVerifiedContributions,
      totalPenaltiesPeriodKes: groupReport.totalPenaltyIncomeKes,
      totalLoanDisbursementsPeriodKes,
      totalLoanRepaymentsPeriodKes,
      expectedLedgerTotalKes: recon.expectedExternalTotalKes,
      reconciliationStatus: recon.status,
      reconciliationDifferenceKes: recon.differenceKes,
      contributionRows,
      disbursementRows,
    });
  };

  const showToast = (kind: 'success' | 'error', text: string) => {
    setBanner({ kind, text });
    onNotify?.(kind, text);
  };

  const handleDepositCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmt = Number(depositAmt) || mpesaHolding.suggestedDepositAmountKes;
    if (!Number.isFinite(numericAmt) || numericAmt <= 0) {
      showToast(
        'error',
        'No verified pending M-Pesa amount found yet. Verify incoming member payments or enter an amount.'
      );
      return;
    }
    const purposeText =
      depositNote ||
      `Transfer verified M-Pesa holding (${formatKes(numericAmt)}) to M-Shwari via *334# overlay (manual PIN entry)`;
    setBusy('deposit');
    try {
      const cmdId = await createTreasuryCommand({
        actor: currentUser,
        commandType: 'DEPOSIT_TO_MSHWARI',
        amountKes: numericAmt,
        purpose: purposeText,
      });
      const uri = buildAlliesTreasurerCommandUri({
        commandId: cmdId,
        commandType: 'DEPOSIT_TO_MSHWARI',
        amountKes: numericAmt,
        purpose: purposeText,
        mode: 'background',
      });
      setLastCommandLaunch({
        commandId: cmdId,
        label: `Deposit ${formatKes(numericAmt)} to M-Shwari`,
        uri,
      });
      launchAlliesTreasurerApp(uri);
      setDepositAmt('');
      setDepositNote('');
      showToast(
        'success',
        `Deposit command ${cmdId} (${formatKes(numericAmt)}) queued and Allies Treasurer (*334#) triggered in background overlay (manual PIN entry).`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to create deposit command.');
    } finally {
      setBusy(null);
    }
  };

  const handleBalanceCheckCommand = async () => {
    const purposeText = 'Check M-Shwari Deposit Account balance via *334# and auto-sync Safaricom SMS';
    setBusy('check_bal');
    try {
      const cmdId = await createTreasuryCommand({
        actor: currentUser,
        commandType: 'CHECK_MSHWARI_BALANCE',
        amountKes: 0,
        purpose: purposeText,
      });
      const uri = buildAlliesTreasurerCommandUri({
        commandId: cmdId,
        commandType: 'CHECK_MSHWARI_BALANCE',
        amountKes: 0,
        purpose: purposeText,
        mode: 'background',
      });
      setLastCommandLaunch({
        commandId: cmdId,
        label: 'Check M-Shwari Balance (*334#)',
        uri,
      });
      launchAlliesTreasurerApp(uri);
      showToast(
        'success',
        `Balance inquiry ${cmdId} queued and Allies Treasurer (*334#) triggered. Once Safaricom SMS arrives, M-Shwari balance updates automatically.`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to queue inquiry command.');
    } finally {
      setBusy(null);
    }
  };

  const handleSaveParsedMshwariSms = async () => {
    const parsed = parseMshwariBalanceSms(mshwariSmsInput);
    if (!parsed.ok) {
      showToast('error', parsed.error);
      return;
    }
    setBusy('parse_sms');
    try {
      await recordConfirmedTreasuryBalance({
        actor: currentUser,
        accountId: 'mshwari_savings',
        confirmedBalanceKes: parsed.balanceKes,
        source: `${parsed.summary} • Cost ${formatKes(parsed.transactionCostKes)}`,
        mpesaCode: parsed.mpesaCode,
      });
      setMshwariSmsInput('');
      showToast(
        'success',
        `M-Shwari balance updated to ${formatKes(parsed.balanceKes)} (Ref: ${parsed.mpesaCode}).`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to save parsed M-Shwari balance.');
    } finally {
      setBusy(null);
    }
  };

  const handleWithdrawCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('withdraw');
    try {
      const cmdId = await createTreasuryCommand({
        actor: currentUser,
        commandType: 'WITHDRAW_FROM_MSHWARI',
        amountKes: Number(withdrawAmt),
        purpose: withdrawReason,
      });
      setWithdrawAmt('');
      setWithdrawReason('');
      showToast(
        'success',
        `Withdrawal request ${cmdId} created (AWAITING_APPROVAL). Independent Chairperson AND Secretary approval required.`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to request withdrawal.');
    } finally {
      setBusy(null);
    }
  };

  const handleManualBalanceRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('manual_bal');
    try {
      await recordConfirmedTreasuryBalance({
        actor: currentUser,
        accountId: balAccount,
        confirmedBalanceKes: Number(balValue),
        source: balSource,
        mpesaCode: balRef,
      });
      setBalValue('');
      setBalRef('');
      showToast('success', `Confirmed ${balAccount === 'mpesa_main' ? 'M-Pesa' : 'M-Shwari'} balance updated.`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to record confirmed balance.');
    } finally {
      setBusy(null);
    }
  };

  const handleConfirmCommand = async (
    cmd: TreasuryCommandRecord,
    outcome: 'COMPLETED' | 'FAILED' | 'CANCELLED'
  ) => {
    setBusy(cmd.commandId);
    try {
      const parsedBal = cmdBalances[cmd.commandId] ? Number(cmdBalances[cmd.commandId]) : undefined;
      await recordVerifiedTreasuryCommandResult({
        commandId: cmd.commandId,
        actor: currentUser,
        outcome,
        verifiedMpesaCode: cmdCodes[cmd.commandId] || '',
        reportedBalanceKes: parsedBal,
        note: cmdNotes[cmd.commandId] || '',
      });
      showToast('success', `Command ${cmd.commandId} marked ${outcome}.`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Command update failed.');
    } finally {
      setBusy(null);
    }
  };

  const handleSaveReconciliation = async () => {
    setBusy('recon');
    try {
      const snapId = await saveReconciliationSnapshot({
        actor: currentUser,
        computed: recon,
        note: reconNote || 'Manual reconciliation check from Treasury Management.',
      });
      setReconNote('');
      showToast('success', `Reconciliation snapshot ${snapId} saved (${recon.status}). Internal ledger was NOT auto-altered.`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to save snapshot.');
    } finally {
      setBusy(null);
    }
  };

  const handleAssignBackupTreasurer = async () => {
    if (!canManageLeadershipRoles) {
      showToast('error', 'Only Chairperson or Admin can assign an Assistant Treasurer.');
      return;
    }
    const candidateDir = continuity.eligibleCandidates.find((m) => m.uid === selectedBackupUid);
    if (!candidateDir) {
      showToast('error', 'Select an approved member to assign as Assistant Treasurer.');
      return;
    }
    const matchingUser = allUsers?.find((u) => u.uid === candidateDir.uid);
    const targetUser: UserAccount = matchingUser || {
      uid: candidateDir.uid,
      displayName: candidateDir.displayName,
      memberCode: candidateDir.memberCode || 'SA-MEM',
      joinedDate: candidateDir.joinedDate || new Date().toISOString().slice(0, 10),
      role: candidateDir.role,
      status: candidateDir.status,
    };
    setBusy('assign_backup');
    try {
      await approveOrUpdateMemberRole({
        targetUser,
        newRole: 'assistant_treasurer',
        newStatus: 'approved',
        memberCode: candidateDir.memberCode || 'SA-MEM',
        joinedDate: candidateDir.joinedDate || new Date().toISOString().slice(0, 10),
        actor: currentUser,
      });
      setSelectedBackupUid('');
      showToast(
        'success',
        `${candidateDir.displayName} assigned as Assistant Treasurer (backup active).`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to assign backup Treasurer.');
    } finally {
      setBusy(null);
    }
  };

  const handleSendWeeklyMshwariDigest = async () => {
    if (mpesaHolding.pendingDepositToMshwariKes <= 0) {
      showToast('success', 'All verified M-Pesa inflows are already recorded in M-Shwari.');
      return;
    }
    setDigestBusy(true);
    try {
      const todayIso = new Date().toISOString().slice(0, 10);
      const sent = await notifyTreasurersMshwariTransferNeeded({
        amountKes: mpesaHolding.pendingDepositToMshwariKes,
        mpesaCode: `DIGEST-${todayIso.replace(/-/g, '')}`,
        memberName: 'Group Verified Holding',
        sourceLabel: 'Weekly M-Shwari Transfer Digest',
        relatedEntityType: 'treasury',
        relatedEntityId: todayIso,
        actor: currentUser,
        directory,
      });
      showToast(
        'success',
        sent > 0
          ? `M-Shwari transfer digest (${formatKes(mpesaHolding.pendingDepositToMshwariKes)}) sent to ${sent} Treasurer account(s).`
          : `Digest already sent today (${todayIso}) — deduplicated to prevent duplicate alerts.`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to send M-Shwari digest.');
    } finally {
      setDigestBusy(false);
    }
  };

  const handlePostMshwariInterest = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(interestAmt);
    if (!Number.isFinite(amt) || amt <= 0) {
      showToast('error', 'Enter a monthly M-Shwari interest amount greater than KSh 0.');
      return;
    }
    setBusy('mshwari_interest');
    try {
      const txId = await recordMshwariInterestEarned({
        actor: currentUser,
        amountKes: amt,
        periodMonth: interestMonth,
        mpesaCode: interestRef || undefined,
        note: interestNote || undefined,
      });
      setInterestAmt('');
      setInterestRef('');
      setInterestNote('');
      showToast(
        'success',
        `M-Shwari interest of ${formatKes(amt)} for ${interestMonth} posted (${txId}) and locked against duplicates.`
      );
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Failed to post M-Shwari interest.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Banner */}
      <div className="rounded-2xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] p-4 shadow-xs sm:p-6 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="flex items-center gap-2 font-display text-lg font-bold text-[#14231B] dark:text-[#EAF2EC]">
              <Landmark className="h-5 w-5 text-[#0E6B38] dark:text-[#6EE7A0]" />
              Treasury Management Desk
            </h2>
            <p className="mt-0.5 text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
              External Safaricom balances are strictly separated from the internal member ledger. Zero PINs are ever collected or stored.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handlePanelExportPack}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold border border-emerald-600/40 cursor-pointer shadow-xs"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-200" />
              Monthly Treasury Pack (PDF)
            </button>
            <div className="inline-flex rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={handleExpandAll}
                className="px-2.5 py-1 text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#14231B] dark:hover:text-[#EAF2EC] cursor-pointer"
              >
                Expand All
              </button>
              <span className="text-[#DCE5DC] dark:text-[#2A3D30] py-1">|</span>
              <button
                type="button"
                onClick={handleCollapseAll}
                className="px-2.5 py-1 text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#14231B] dark:hover:text-[#EAF2EC] cursor-pointer"
              >
                Collapse All
              </button>
            </div>
          </div>
        </div>

        {banner && (
          <div
            className={`flex items-center gap-2 rounded-xl border p-3 text-xs ${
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

      {/* Daily Cash Strip (Verified M-Pesa vs Confirmed M-Shwari vs Pending Deposit) */}
      <div className="bg-gradient-to-r from-emerald-950 via-[#14231B] to-[#18271D] border border-emerald-800/60 rounded-xl p-4 sm:p-5 text-white shadow-md space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-emerald-800/50 pb-2.5">
          <div className="flex items-center gap-2">
            <span className="flex h-2.5 w-2.5 relative">
              <span
                className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
                  recon.status === 'DISCREPANCY'
                    ? 'bg-rose-400'
                    : mpesaHolding.pendingDepositToMshwariKes > 0
                    ? 'bg-amber-400'
                    : 'bg-emerald-400'
                }`}
              />
              <span
                className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
                  recon.status === 'DISCREPANCY'
                    ? 'bg-rose-500'
                    : mpesaHolding.pendingDepositToMshwariKes > 0
                    ? 'bg-amber-500'
                    : 'bg-emerald-500'
                }`}
              />
            </span>
            <h3 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-emerald-200">
              Daily Cash Desk · Safaricom M-Shwari &amp; M-Pesa Holding
            </h3>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold border ${
              recon.status === 'DISCREPANCY'
                ? 'border-rose-400/40 bg-rose-950/60 text-rose-200'
                : mpesaHolding.pendingDepositToMshwariKes > 0
                ? 'border-amber-400/40 bg-amber-950/60 text-amber-200'
                : 'border-emerald-400/40 bg-emerald-900/60 text-emerald-200'
            }`}
          >
            <span
              className={`inline-block w-2 h-2 rounded-full ${
                recon.status === 'DISCREPANCY'
                  ? 'bg-rose-400'
                  : mpesaHolding.pendingDepositToMshwariKes > 0
                  ? 'bg-amber-400'
                  : 'bg-emerald-400'
              }`}
            />
            {recon.status === 'DISCREPANCY'
              ? `Discrepancy (${formatKes(recon.differenceKes)})`
              : mpesaHolding.pendingDepositToMshwariKes > 0
              ? 'Pending Transfer to M-Shwari'
              : 'M-Shwari Holdings Synced'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {/* 1. Verified in M-Pesa */}
          <div className="bg-black/25 rounded-lg p-3 border border-emerald-700/30">
            <div className="text-[11px] font-medium text-emerald-300 flex items-center justify-between">
              <span>Verified M-Pesa Inflow</span>
              <span className="text-[10px] bg-emerald-900/60 text-emerald-200 px-1.5 py-0.5 rounded">
                {mpesaHolding.verifiedPaymentsCount} payments
              </span>
            </div>
            <div className="font-mono-num tabular-nums text-xl sm:text-2xl font-bold text-white mt-1">
              {formatKes(mpesaHolding.verifiedPaymentsTotalKes)}
            </div>
            <div className="text-[10px] text-emerald-400/80 mt-0.5">
              Verified received via M-Pesa send money
            </div>
          </div>

          {/* 2. Confirmed M-Shwari Balance */}
          <div className="bg-black/25 rounded-lg p-3 border border-sky-700/30">
            <div className="text-[11px] font-medium text-sky-300 flex items-center justify-between">
              <span>Confirmed M-Shwari Balance</span>
              <span className="text-[10px] bg-sky-900/60 text-sky-200 px-1.5 py-0.5 rounded">
                {mshwariAcc?.hasConfirmedBalance ? 'Safaricom SMS' : 'Pending'}
              </span>
            </div>
            <div className="font-mono-num tabular-nums text-xl sm:text-2xl font-bold text-sky-100 mt-1">
              {mshwariAcc?.hasConfirmedBalance ? formatKes(mshwariAcc.confirmedBalanceKes) : 'Unverified'}
            </div>
            <div className="text-[10px] text-sky-400/80 mt-0.5">
              {mshwariAcc?.lastMpesaCode
                ? `Ref: ${mshwariAcc.lastMpesaCode} • ${mshwariAcc.lastConfirmedAtIso ? mshwariAcc.lastConfirmedAtIso.slice(0, 10) : ''}`
                : 'Awaiting balance SMS'}
            </div>
          </div>

          {/* 3. Pending Deposit to M-Shwari */}
          <div
            className={`bg-black/25 rounded-lg p-3 border ${
              mpesaHolding.pendingDepositToMshwariKes > 0
                ? 'border-amber-500/50'
                : 'border-emerald-700/30'
            }`}
          >
            <div className="text-[11px] font-medium text-amber-300 flex items-center justify-between">
              <span>Pending to Move to M-Shwari</span>
              {mpesaHolding.pendingDepositToMshwariKes > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setDepositAmt(String(mpesaHolding.pendingDepositToMshwariKes));
                    setOpenSections((p) => ({ ...p, deposit: true }));
                  }}
                  className="text-[10px] bg-amber-500 hover:bg-amber-400 text-amber-950 font-bold px-2 py-0.5 rounded cursor-pointer"
                >
                  Fill *334# Form
                </button>
              )}
            </div>
            <div
              className={`font-mono-num tabular-nums text-xl sm:text-2xl font-bold mt-1 ${
                mpesaHolding.pendingDepositToMshwariKes > 0 ? 'text-amber-200' : 'text-emerald-300'
              }`}
            >
              {formatKes(mpesaHolding.pendingDepositToMshwariKes)}
            </div>
            <div className="text-[10px] text-amber-400/80 mt-0.5">
              {mpesaHolding.pendingDepositToMshwariKes > 0
                ? 'Ready for *334# overlay transfer'
                : 'All verified funds safely in M-Shwari'}
            </div>
          </div>
        </div>
      </div>

      {/* Post-Meeting Tuesday Deposit Reminder */}
      {depositReminder.active && (
        <div className="bg-amber-50 dark:bg-[#241B0D] border border-amber-300 dark:border-amber-800/70 rounded-xl p-3.5 flex flex-wrap items-start justify-between gap-3 text-xs text-amber-950 dark:text-amber-100 shadow-xs">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <Clock className="w-4 h-4 text-[#A56D0A] dark:text-[#FBBF24] shrink-0 mt-0.5" />
            <div>
              <strong className="text-[#A56D0A] dark:text-[#FBBF24]">
                {depositReminder.isPostMeetingCadence
                  ? 'Tuesday Post-Meeting Action Reminder'
                  : 'Pending M-Pesa Holding'}
                :
              </strong>{' '}
              {depositReminder.message}
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setDepositAmt(String(mpesaHolding.pendingDepositToMshwariKes));
              setOpenSections((p) => ({ ...p, deposit: true }));
            }}
            className="px-3 py-1.5 rounded-lg bg-[#A56D0A] hover:bg-[#8E5D08] dark:bg-[#D97706] dark:hover:bg-[#B45309] text-white font-semibold text-xs whitespace-nowrap cursor-pointer shrink-0"
          >
            Deposit Now (*334#)
          </button>
        </div>
      )}

      {/* Discrepancy Mismatch Alert */}
      {mismatchAlert.hasMismatch && (
        <div className="bg-rose-50 dark:bg-rose-950/35 border border-rose-300 dark:border-rose-800/70 rounded-xl p-3.5 flex flex-wrap items-start justify-between gap-3 text-xs text-rose-950 dark:text-rose-100 shadow-xs">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <div>
              <strong>
                Reconciliation Discrepancy (KSh {mismatchAlert.differenceKes.toLocaleString('en-KE')}):
              </strong>{' '}
              {mismatchAlert.explanation}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setOpenSections((p) => ({ ...p, reconciliation: true }))}
            className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold text-xs whitespace-nowrap cursor-pointer shrink-0"
          >
            Audit Variance
          </button>
        </div>
      )}

      {/* Automated Weekly Reminders & Digest + Backup Treasurer Continuity */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] p-4 shadow-xs flex flex-col justify-between gap-3">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <CalendarClock className="h-4 w-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
              <h3 className="font-display text-sm font-bold text-[#14231B] dark:text-[#EAF2EC]">
                Automated Weekly Reminders &amp; Digest
              </h3>
            </div>
            <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
              Scheduled automatically in the background (even when no officer opens the portal):
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-[11px]">
              <div className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] px-3 py-2">
                <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                  Mon · 08:00 AM EAT
                </div>
                <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                  Member weekly contribution reminders (unpaid only)
                </div>
              </div>
              <div className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] px-3 py-2">
                <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                  Tue · 09:00 AM EAT
                </div>
                <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                  Treasurer M-Shwari transfer digest ({formatKes(mpesaHolding.pendingDepositToMshwariKes)} pending)
                </div>
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
              Deduplicated daily per recipient.
            </span>
            <button
              type="button"
              disabled={digestBusy}
              onClick={handleSendWeeklyMshwariDigest}
              className="rounded-xl bg-[#0E6B38] hover:bg-[#0B572D] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              {digestBusy ? 'Sending...' : 'Send Digest Now'}
            </button>
          </div>
        </div>

        <div className="rounded-2xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] p-4 shadow-xs flex flex-col justify-between gap-3">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                <h3 className="font-display text-sm font-bold text-[#14231B] dark:text-[#EAF2EC]">
                  Backup Treasurer Continuity
                </h3>
              </div>
              <span
                className={`rounded-lg border px-2 py-0.5 text-[11px] font-bold ${
                  continuity.isProtected
                    ? 'border-emerald-300 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 text-[#0E6B38] dark:text-[#6EE7A0]'
                    : 'border-amber-300 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 text-[#A56D0A] dark:text-[#FBBF24]'
                }`}
              >
                {continuity.statusLabel}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-[11px]">
              <div className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] px-3 py-2">
                <div className="font-semibold uppercase text-[10px] text-[#4B5E52] dark:text-[#9DB0A2]">
                  Primary Treasurer
                </div>
                <div className="mt-0.5 font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                  {continuity.primaryTreasurers.length > 0
                    ? continuity.primaryTreasurers.map((m) => m.displayName).join(', ')
                    : 'None assigned'}
                </div>
              </div>
              <div className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] px-3 py-2">
                <div className="font-semibold uppercase text-[10px] text-[#4B5E52] dark:text-[#9DB0A2]">
                  Assistant Treasurer (Backup)
                </div>
                <div className="mt-0.5 font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                  {continuity.backupTreasurers.length > 0
                    ? continuity.backupTreasurers.map((m) => m.displayName).join(', ')
                    : 'None assigned yet'}
                </div>
              </div>
            </div>
            <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
              {continuity.recommendation}
            </p>
          </div>

          {canManageLeadershipRoles && continuity.eligibleCandidates.length > 0 && (
            <div className="flex flex-col sm:flex-row gap-2 pt-1">
              <select
                value={selectedBackupUid}
                onChange={(e) => setSelectedBackupUid(e.target.value)}
                aria-label="Select member to assign as Assistant Treasurer"
                className="flex-1 rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-3 py-1.5 text-xs text-[#14231B] dark:text-[#EAF2EC]"
              >
                <option value="">Choose approved member…</option>
                {continuity.eligibleCandidates.map((m) => (
                  <option key={m.uid} value={m.uid}>
                    {m.displayName} ({m.memberCode || 'Member'})
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={busy === 'assign_backup' || !selectedBackupUid}
                onClick={handleAssignBackupTreasurer}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#0E6B38] hover:bg-[#0B572D] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <UserPlus className="h-3.5 w-3.5" />
                Assign Assistant Treasurer
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 8 Separate Treasury Account Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold uppercase text-[#4B5E52] dark:text-[#9DB0A2]">
            M-Pesa Balance (External)
          </div>
          <div className="mt-1 font-mono-num tabular-nums text-lg font-bold text-[#14231B] dark:text-[#EAF2EC]">
            {mpesaAcc?.hasConfirmedBalance ? formatKes(mpesaAcc.confirmedBalanceKes) : 'Unverified'}
          </div>
          <div className="mt-1 text-[10px] text-[#4B5E52] dark:text-[#9DB0A2]">
            Source: {mpesaAcc?.source || 'Not confirmed yet'}
          </div>
          {mpesaStale && (
            <div className="mt-1 inline-flex items-center gap-1 rounded bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 px-1.5 py-0.5 text-[10px] font-semibold text-[#A56D0A] dark:text-[#FBBF24]">
              <AlertTriangle className="h-3 w-3" /> Stale / Unverified
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold uppercase text-[#4B5E52] dark:text-[#9DB0A2]">
            M-Shwari Savings (External)
          </div>
          <div className="mt-1 font-mono-num tabular-nums text-lg font-bold text-[#14231B] dark:text-[#EAF2EC]">
            {mshwariAcc?.hasConfirmedBalance ? formatKes(mshwariAcc.confirmedBalanceKes) : 'Unverified'}
          </div>
          <div className="mt-1 text-[10px] text-[#4B5E52] dark:text-[#9DB0A2]">
            Source: {mshwariAcc?.source || 'Not confirmed yet'}
          </div>
          {mshwariAcc?.lastWarning && (
            <div className="mt-1 text-[10px] text-rose-700 dark:text-rose-300">{mshwariAcc.lastWarning}</div>
          )}
          {mshwariStale && (
            <div className="mt-1 inline-flex items-center gap-1 rounded bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 px-1.5 py-0.5 text-[10px] font-semibold text-[#A56D0A] dark:text-[#FBBF24]">
              <AlertTriangle className="h-3 w-3" /> Stale / Unverified
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/75 dark:bg-[#11261A] p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold uppercase text-[#0E6B38] dark:text-[#6EE7A0]">
            Verified Member Contributions (Internal)
          </div>
          <div className="mt-1 font-mono-num tabular-nums text-lg font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
            {formatKes(totalVerifiedContributions)}
          </div>
          <div className="mt-1 text-[10px] text-[#0E6B38]/80 dark:text-[#6EE7A0]/80">
            Internal ledger only
          </div>
        </div>

        <div className="rounded-2xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold uppercase text-[#4B5E52] dark:text-[#9DB0A2]">
            Total Outstanding Loans
          </div>
          <div className="mt-1 font-mono-num tabular-nums text-lg font-bold text-[#14231B] dark:text-[#EAF2EC]">
            {formatKes(groupReport.totalOutstandingLoansKes)}
          </div>
          <div className="mt-1 text-[10px] text-[#4B5E52] dark:text-[#9DB0A2]">
            From live loan engine
          </div>
        </div>

        <div className="rounded-2xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/75 dark:bg-[#241B0D] p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold uppercase text-[#A56D0A] dark:text-[#FBBF24]">
            Pending Refunds
          </div>
          <div className="mt-1 font-mono-num tabular-nums text-lg font-bold text-amber-900 dark:text-amber-200">
            {formatKes(pendingRefundsKes)}
          </div>
        </div>

        <div className="rounded-2xl border border-sky-200 dark:border-sky-800/70 bg-sky-50/75 dark:bg-[#10222E] p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold uppercase text-sky-800 dark:text-sky-300">
            Pending Disbursements
          </div>
          <div className="mt-1 font-mono-num tabular-nums text-lg font-bold text-sky-900 dark:text-sky-200">
            {formatKes(pendingDisbursementsKes)}
          </div>
        </div>

        <div className="rounded-2xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold uppercase text-[#4B5E52] dark:text-[#9DB0A2]">
            Last M-Pesa Update
          </div>
          <div className="mt-1 text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] tabular-nums">
            {mpesaAcc?.lastConfirmedAtIso
              ? mpesaAcc.lastConfirmedAtIso.slice(0, 16).replace('T', ' ')
              : 'Never confirmed'}
          </div>
        </div>

        <div className="rounded-2xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold uppercase text-[#4B5E52] dark:text-[#9DB0A2]">
            Last M-Shwari Update
          </div>
          <div className="mt-1 text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] tabular-nums">
            {mshwariAcc?.lastConfirmedAtIso
              ? mshwariAcc.lastConfirmedAtIso.slice(0, 16).replace('T', ' ')
              : 'Never confirmed'}
          </div>
        </div>
      </div>

      {/* Everyday Treasury Operations (2-Column Grid) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* A. Deposit to M-Shwari */}
        <form
          onSubmit={handleDepositCommand}
          className="rounded-2xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] p-4 shadow-xs"
        >
          <h3 className="flex items-center gap-2 font-display text-sm font-bold text-[#14231B] dark:text-[#EAF2EC]">
            <ArrowDownToLine className="h-4 w-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
            A. Deposit to M-Shwari (*334#)
          </h3>
          <p className="mt-1 text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
            Uses the verified member payments received in M-Pesa. Ally Treasurer dials <strong>*334#</strong> with an overlay, fills the details, then hides the overlay so you enter your M-Pesa PIN manually.
          </p>

          <div className="mt-2.5 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/75 dark:bg-[#11261A] p-2.5 text-[11px] text-[#14231B] dark:text-[#EAF2EC] space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#4B5E52] dark:text-[#9DB0A2]">
                Verified Received ({mpesaHolding.verifiedPaymentsCount}):
              </span>
              <strong className="font-mono-num tabular-nums">{formatKes(mpesaHolding.verifiedPaymentsTotalKes)}</strong>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Already Sent to M-Shwari:</span>
              <strong className="font-mono-num tabular-nums">{formatKes(mpesaHolding.alreadyDepositedToMshwariKes)}</strong>
            </div>
            <div className="flex items-center justify-between gap-2 border-t border-emerald-200 dark:border-emerald-800/70 pt-1 text-[#0E6B38] dark:text-[#6EE7A0]">
              <span className="font-semibold">Pending to Deposit:</span>
              <strong className="font-mono-num tabular-nums text-xs">
                {formatKes(mpesaHolding.pendingDepositToMshwariKes)}
              </strong>
            </div>
            <div className="flex flex-wrap gap-1.5 pt-1">
              <button
                type="button"
                disabled={mpesaHolding.pendingDepositToMshwariKes <= 0}
                onClick={() => setDepositAmt(String(mpesaHolding.pendingDepositToMshwariKes))}
                className="rounded-lg border border-[#0E6B38] dark:border-[#6EE7A0]/50 bg-white dark:bg-[#121F17] px-2 py-1 text-[10px] font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:bg-emerald-50 dark:hover:bg-[#1E3125] disabled:opacity-40 cursor-pointer"
              >
                Use Pending ({formatKes(mpesaHolding.pendingDepositToMshwariKes)})
              </button>
              <button
                type="button"
                disabled={mpesaHolding.verifiedPaymentsTotalKes <= 0}
                onClick={() => setDepositAmt(String(mpesaHolding.verifiedPaymentsTotalKes))}
                className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-2 py-1 text-[10px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] disabled:opacity-40 cursor-pointer"
              >
                Use Full Verified
              </button>
            </div>
          </div>

          <div className="mt-3 space-y-2.5">
            <input
              type="number"
              min={1}
              step="any"
              placeholder={
                mpesaHolding.suggestedDepositAmountKes > 0
                  ? `Default: ${mpesaHolding.suggestedDepositAmountKes} (KES)`
                  : 'Amount (KES)'
              }
              value={depositAmt}
              onChange={(e) => setDepositAmt(e.target.value)}
              className="w-full rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-3 py-2 text-xs text-[#14231B] dark:text-[#EAF2EC] font-mono-num tabular-nums"
            />
            <input
              type="text"
              placeholder="Note / transfer reference"
              value={depositNote}
              onChange={(e) => setDepositNote(e.target.value)}
              className="w-full rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-3 py-2 text-xs text-[#14231B] dark:text-[#EAF2EC]"
            />
            <button
              type="submit"
              disabled={busy === 'deposit'}
              className="w-full rounded-xl bg-[#0E6B38] hover:bg-[#0B572D] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
            >
              Queue &amp; Dial *334# Deposit
            </button>
            {lastCommandLaunch && lastCommandLaunch.label.startsWith('Deposit') && (
              <a
                href={lastCommandLaunch.uri}
                onClick={() => markExternalAppLaunchWindow(600_000)}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#0E6B38] bg-emerald-50 dark:bg-emerald-950/35 px-3 py-2 text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:bg-emerald-100 dark:hover:bg-emerald-900/40"
              >
                <Smartphone className="h-3.5 w-3.5" />
                <span>Open Allies Treasurer (*334#)</span>
              </a>
            )}
          </div>
        </form>

        {/* B. Check M-Shwari Balance */}
        <div className="rounded-2xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] p-4 shadow-xs">
          <h3 className="flex items-center gap-2 font-display text-sm font-bold text-[#14231B] dark:text-[#EAF2EC]">
            <RefreshCw className="h-4 w-4 text-sky-700 dark:text-sky-300" />
            B. Check &amp; Sync M-Shwari Balance
          </h3>
          <p className="mt-1 text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
            Tap below to request an inquiry on Allies Treasurer. It dials <strong>*334#</strong> in overlay mode, then extracts the balance automatically from Safaricom&apos;s SMS.
          </p>
          <button
            type="button"
            disabled={busy === 'check_bal'}
            onClick={handleBalanceCheckCommand}
            className="mt-3 w-full rounded-xl bg-sky-700 hover:bg-sky-800 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
          >
            Request &amp; Dial Balance Inquiry (*334#)
          </button>
          {lastCommandLaunch && lastCommandLaunch.label.startsWith('Check M-Shwari') && (
            <a
              href={lastCommandLaunch.uri}
              onClick={() => markExternalAppLaunchWindow(600_000)}
              className="mt-2 w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-sky-600/50 bg-sky-50 dark:bg-[#10222E] px-3 py-2 text-xs font-semibold text-sky-800 dark:text-sky-200 hover:bg-sky-100 dark:hover:bg-sky-950/60"
            >
              <Smartphone className="h-3.5 w-3.5" />
              <span>Open Allies Treasurer (*334#)</span>
            </a>
          )}

          {/* Auto-parse Safaricom M-Shwari SMS */}
          <div className="mt-3 space-y-2 rounded-xl border border-sky-200 dark:border-sky-800/70 bg-sky-50/70 dark:bg-[#10222E] p-2.5">
            <div className="text-[11px] font-semibold text-sky-900 dark:text-sky-200">
              Auto-Read Safaricom M-Shwari SMS
            </div>
            <textarea
              rows={2}
              value={mshwariSmsInput}
              onChange={(e) => setMshwariSmsInput(e.target.value)}
              placeholder="Paste SMS: ULTH27AN1C Confirmed . Your M-Shwari Deposit Account balance is Ksh0.00 .Transaction cost Ksh 0.00."
              className="w-full rounded-lg border border-sky-200 dark:border-sky-800/70 bg-white dark:bg-[#121F17] px-2.5 py-1.5 text-[11px] text-[#14231B] dark:text-[#EAF2EC]"
            />
            {parsedMshwariPreview && (
              <div
                className={`rounded-lg px-2 py-1 text-[10px] font-semibold ${
                  parsedMshwariPreview.ok
                    ? 'bg-emerald-100 dark:bg-emerald-950/50 text-[#0E6B38] dark:text-[#6EE7A0]'
                    : 'bg-rose-100 dark:bg-rose-950/50 text-rose-800 dark:text-rose-200'
                }`}
              >
                {parsedMshwariPreview.ok
                  ? `Detected: ${formatKes(parsedMshwariPreview.balanceKes)} • Ref ${parsedMshwariPreview.mpesaCode} • Cost ${formatKes(parsedMshwariPreview.transactionCostKes)}`
                  : parsedMshwariPreview.error}
              </div>
            )}
            <button
              type="button"
              disabled={busy === 'parse_sms' || !parsedMshwariPreview?.ok}
              onClick={handleSaveParsedMshwariSms}
              className="w-full rounded-lg bg-sky-800 hover:bg-sky-900 px-2.5 py-1.5 text-[11px] font-semibold text-white disabled:opacity-40 cursor-pointer"
            >
              Extract &amp; Save M-Shwari Balance
            </button>
          </div>

          <form
            onSubmit={handleManualBalanceRecord}
            className="mt-3 space-y-2 border-t border-[#DCE5DC] dark:border-[#2A3D30] pt-3"
          >
            <div className="text-[11px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2]">
              Fallback Manual Balance Update
            </div>
            <select
              value={balAccount}
              onChange={(e) => setBalAccount(e.target.value as 'mpesa_main' | 'mshwari_savings')}
              className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-2.5 py-1.5 text-xs text-[#14231B] dark:text-[#EAF2EC]"
            >
              <option value="mpesa_main">M-Pesa Main Account</option>
              <option value="mshwari_savings">M-Shwari General Savings</option>
            </select>
            <input
              type="number"
              min={0}
              step="any"
              required
              placeholder="Confirmed Balance (KES)"
              value={balValue}
              onChange={(e) => setBalValue(e.target.value)}
              className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-2.5 py-1.5 text-xs text-[#14231B] dark:text-[#EAF2EC] font-mono-num tabular-nums"
            />
            <input
              type="text"
              placeholder="Source (e.g., Safaricom SMS)"
              value={balSource}
              onChange={(e) => setBalSource(e.target.value)}
              className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-2.5 py-1.5 text-xs text-[#14231B] dark:text-[#EAF2EC]"
            />
            <input
              type="text"
              placeholder="Optional M-Pesa ref code"
              value={balRef}
              onChange={(e) => setBalRef(e.target.value)}
              className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-2.5 py-1.5 text-xs text-[#14231B] dark:text-[#EAF2EC] font-mono"
            />
            <button
              type="submit"
              disabled={busy === 'manual_bal'}
              className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] px-2.5 py-1.5 text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
            >
              Save Confirmed Balance
            </button>
          </form>
        </div>
      </div>

      {/* Card C: Withdraw from M-Shwari (Collapsible) */}
      <div className="rounded-2xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/45 dark:bg-[#241B0D] p-4 shadow-xs sm:p-5">
        <button
          type="button"
          onClick={() => toggleSection('withdraw')}
          className="w-full flex items-center justify-between text-left cursor-pointer"
        >
          <div className="flex flex-wrap items-center gap-2">
            <ArrowUpFromLine className="h-4 w-4 text-[#A56D0A] dark:text-[#FBBF24]" />
            <h3 className="font-display text-sm font-bold text-[#14231B] dark:text-[#EAF2EC]">
              C. Withdraw from M-Shwari (Dual Sign-Off Queue)
            </h3>
            <span className="rounded-md border border-amber-200 dark:border-amber-800/70 bg-amber-100/80 dark:bg-amber-950/50 px-2 py-0.5 text-[10px] font-bold text-[#A56D0A] dark:text-[#FBBF24]">
              Chairperson + Secretary
            </span>
          </div>
          <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
            {openSections.withdraw ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </div>
        </button>

        {openSections.withdraw && (
          <form onSubmit={handleWithdrawCommand} className="mt-3 space-y-2.5">
            <p className="text-[11px] text-amber-900 dark:text-amber-200">
              Requires independent <strong>Chairperson AND Secretary</strong> approval of the exact amount &amp; purpose. Stops before PIN entry.
            </p>
            <input
              type="number"
              min={1}
              step="any"
              required
              placeholder="Exact Amount (KES)"
              value={withdrawAmt}
              onChange={(e) => setWithdrawAmt(e.target.value)}
              className="w-full rounded-xl border border-amber-300 dark:border-amber-800/70 bg-white dark:bg-[#121F17] px-3 py-2 text-xs text-[#14231B] dark:text-[#EAF2EC] font-mono-num tabular-nums"
            />
            <textarea
              required
              rows={2}
              placeholder="Exact purpose / reason for withdrawal"
              value={withdrawReason}
              onChange={(e) => setWithdrawReason(e.target.value)}
              className="w-full rounded-xl border border-amber-300 dark:border-amber-800/70 bg-white dark:bg-[#121F17] px-3 py-2 text-xs text-[#14231B] dark:text-[#EAF2EC]"
            />
            <button
              type="submit"
              disabled={busy === 'withdraw'}
              className="w-full rounded-xl bg-[#A56D0A] hover:bg-[#8E5D08] dark:bg-[#D97706] dark:hover:bg-[#B45309] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
            >
              Submit Withdrawal Approval Request
            </button>
          </form>
        )}
      </div>

      {/* Reversal Approval & Refund Execution Queue */}
      <div className="rounded-2xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] p-4 shadow-xs sm:p-6">
        <button
          type="button"
          onClick={() => toggleSection('reversals')}
          className="w-full flex items-center justify-between text-left cursor-pointer"
        >
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display text-sm font-bold text-[#14231B] dark:text-[#EAF2EC]">
              Member Reversal Requests
            </h3>
            <span className="rounded-md border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] px-2 py-0.5 text-[11px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2] tabular-nums">
              {reversalRequests.length}
            </span>
            {reversalRequests.some((r) => r.status === 'PENDING') && (
              <span className="rounded-md border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 text-[10px] font-bold text-[#A56D0A] dark:text-[#FBBF24]">
                Pending Action
              </span>
            )}
          </div>
          <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
            {openSections.reversals ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </div>
        </button>

        {openSections.reversals && (
          <div className="mt-3">
            {reversalRequests.length === 0 ? (
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                No reversal requests submitted yet.
              </p>
            ) : (
              <div className="space-y-3">
                {reversalRequests.map((rev) => {
                  const canApprove =
                    rev.status === 'PENDING' &&
                    rev.memberUid !== currentUser.uid &&
                    rev.treasurerDecision?.status === 'pending';
                  const canConfirmRefund =
                    rev.status === 'APPROVED' || rev.status === 'PROCESSING';
                  return (
                    <div
                      key={rev.reversalId}
                      className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <span className="font-mono font-bold text-[#14231B] dark:text-[#EAF2EC]">
                            {rev.reversalId}
                          </span>{' '}
                          •{' '}
                          <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                            {rev.memberName}
                          </span>{' '}
                          •{' '}
                          <span className="font-mono-num tabular-nums font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
                            {formatKes(rev.originalAmountKes)}
                          </span>
                          <div className="mt-0.5 text-[#4B5E52] dark:text-[#9DB0A2]">
                            Ref: <span className="font-mono">{rev.originalTxRef || rev.originalEntityId}</span> — Reason: {rev.reason}
                          </div>
                          <div className="mt-1 text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                            Treasurer: <strong>{rev.treasurerDecision?.status || 'pending'}</strong> | Chairperson:{' '}
                            <strong>{rev.chairpersonDecision?.status || 'pending'}</strong>
                          </div>
                        </div>
                        <span className="rounded-md border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-2 py-0.5 text-[11px] font-bold text-[#14231B] dark:text-[#EAF2EC]">
                          {rev.status}
                        </span>
                      </div>

                      {canApprove && (
                        <div className="mt-2.5 flex flex-col gap-2 sm:flex-row">
                          <input
                            type="text"
                            placeholder="Treasurer review note (required if rejecting)"
                            value={revNotes[rev.reversalId] || ''}
                            onChange={(e) => setRevNotes((p) => ({ ...p, [rev.reversalId]: e.target.value }))}
                            className="flex-1 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-2.5 py-1.5 text-xs text-[#14231B] dark:text-[#EAF2EC]"
                          />
                          <button
                            type="button"
                            disabled={busy === rev.reversalId}
                            onClick={async () => {
                              setBusy(rev.reversalId);
                              try {
                                const r = await decideReversalRequest({
                                  reversalId: rev.reversalId,
                                  actor: currentUser,
                                  decision: 'approved',
                                  note: revNotes[rev.reversalId] || '',
                                });
                                showToast('success', `Reversal ${rev.reversalId} -> ${r.newStatus}`);
                              } catch (err) {
                                showToast('error', err instanceof Error ? err.message : 'Approval error');
                              } finally {
                                setBusy(null);
                              }
                            }}
                            className="rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={busy === rev.reversalId}
                            onClick={async () => {
                              setBusy(rev.reversalId);
                              try {
                                const r = await decideReversalRequest({
                                  reversalId: rev.reversalId,
                                  actor: currentUser,
                                  decision: 'rejected',
                                  note: revNotes[rev.reversalId] || '',
                                });
                                showToast('success', `Reversal ${rev.reversalId} -> ${r.newStatus}`);
                              } catch (err) {
                                showToast('error', err instanceof Error ? err.message : 'Rejection error');
                              } finally {
                                setBusy(null);
                              }
                            }}
                            className="rounded-lg bg-rose-600 hover:bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                          >
                            Reject
                          </button>
                        </div>
                      )}

                      {canConfirmRefund && (
                        <div className="mt-2.5 flex flex-col gap-2 sm:flex-row">
                          <input
                            type="text"
                            placeholder="Verified Outgoing M-Pesa Ref Code"
                            value={revCodes[rev.reversalId] || ''}
                            onChange={(e) => setRevCodes((p) => ({ ...p, [rev.reversalId]: e.target.value }))}
                            className="flex-1 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-2.5 py-1.5 font-mono text-xs text-[#14231B] dark:text-[#EAF2EC]"
                          />
                          <button
                            type="button"
                            disabled={busy === rev.reversalId}
                            onClick={async () => {
                              setBusy(rev.reversalId);
                              try {
                                await confirmReversalRefundExecution({
                                  reversalId: rev.reversalId,
                                  actor: currentUser,
                                  mpesaCode: revCodes[rev.reversalId] || '',
                                  outcome: 'REFUNDED',
                                  note: revNotes[rev.reversalId] || '',
                                });
                                showToast('success', `Refund verified & linked transaction recorded for ${rev.reversalId}.`);
                              } catch (err) {
                                showToast('error', err instanceof Error ? err.message : 'Refund confirmation error');
                              } finally {
                                setBusy(null);
                              }
                            }}
                            className="rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                          >
                            Confirm Refund Sent
                          </button>
                          <button
                            type="button"
                            disabled={busy === rev.reversalId}
                            onClick={async () => {
                              setBusy(rev.reversalId);
                              try {
                                await confirmReversalRefundExecution({
                                  reversalId: rev.reversalId,
                                  actor: currentUser,
                                  mpesaCode: '',
                                  outcome: 'FAILED',
                                  note: revNotes[rev.reversalId] || 'Flagged for review before retry',
                                });
                                showToast('success', `Reversal ${rev.reversalId} marked FAILED for review.`);
                              } catch (err) {
                                showToast('error', err instanceof Error ? err.message : 'Update error');
                              } finally {
                                setBusy(null);
                              }
                            }}
                            className="rounded-lg border border-rose-300 dark:border-rose-800/70 bg-white dark:bg-[#121F17] px-3 py-1.5 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                          >
                            Mark Failed
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Firebase Command Queue (Ally Treasurer) */}
      <div className="rounded-2xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] p-4 shadow-xs sm:p-6">
        <button
          type="button"
          onClick={() => toggleSection('commands')}
          className="w-full flex items-center justify-between text-left cursor-pointer"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Terminal className="h-4 w-4 text-[#4B5E52] dark:text-[#9DB0A2]" />
            <h3 className="font-display text-sm font-bold text-[#14231B] dark:text-[#EAF2EC]">
              Firebase Command Queue — Ally Treasurer
            </h3>
            <span className="rounded-md border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] px-2 py-0.5 text-[11px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2] tabular-nums">
              {treasuryCommands.length}
            </span>
          </div>
          <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
            {openSections.commands ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </div>
        </button>

        {openSections.commands && (
          <div className="mt-3">
            <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] mb-2">
              Commands never auto-execute on reconnect and never capture or store M-Pesa PINs.
            </p>

            {treasuryCommands.length === 0 ? (
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                No commands in queue yet.
              </p>
            ) : (
              <div className="space-y-2.5">
                {treasuryCommands.map((cmd) => {
                  const isActionable =
                    cmd.status !== 'COMPLETED' &&
                    cmd.status !== 'CANCELLED' &&
                    cmd.status !== 'FAILED' &&
                    cmd.status !== 'EXPIRED';
                  return (
                    <div
                      key={cmd.commandId}
                      className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <span className="font-mono font-bold text-[#14231B] dark:text-[#EAF2EC]">
                            {cmd.commandId}
                          </span>{' '}
                          •{' '}
                          <span className="font-semibold text-indigo-700 dark:text-indigo-300">
                            {cmd.commandType}
                          </span>{' '}
                          •{' '}
                          <span className="font-mono-num tabular-nums font-bold text-[#14231B] dark:text-[#EAF2EC]">
                            {cmd.commandType === 'CHECK_MSHWARI_BALANCE' ? 'Inquiry' : formatKes(cmd.amountKes)}
                          </span>
                          <div className="mt-0.5 text-[#4B5E52] dark:text-[#9DB0A2]">{cmd.purpose}</div>
                          <div className="mt-0.5 text-[10px] text-[#4B5E52] dark:text-[#9DB0A2]">
                            Expires: {cmd.expiresAtIso.slice(0, 16).replace('T', ' ')}
                            {cmd.authorizationId && ` • Auth: ${cmd.authorizationId}`}
                            {cmd.verifiedMpesaCode && ` • M-Pesa: ${cmd.verifiedMpesaCode}`}
                          </div>
                        </div>
                        <span className="rounded-md border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-2 py-0.5 text-[10px] font-bold text-[#14231B] dark:text-[#EAF2EC]">
                          {cmd.status}
                        </span>
                      </div>

                      {isActionable && (
                        <div className="mt-2 space-y-2">
                          {cmd.status !== 'AWAITING_APPROVAL' && (
                            <div className="flex flex-wrap items-center gap-2">
                              <a
                                href={buildAlliesTreasurerCommandUri({
                                  commandId: cmd.commandId,
                                  commandType: cmd.commandType,
                                  amountKes: cmd.amountKes,
                                  purpose: cmd.purpose,
                                  recipientPhone: cmd.recipientPhone,
                                  recipientName: cmd.recipientName,
                                  authorizationId: cmd.authorizationId,
                                  mode: 'background',
                                })}
                                onClick={() => markExternalAppLaunchWindow(600_000)}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] px-3 py-1.5 text-[11px] font-semibold text-white"
                              >
                                <Smartphone className="h-3.5 w-3.5" />
                                <span>Dial *334# in Allies Treasurer</span>
                              </a>
                            </div>
                          )}
                          <div className="flex flex-col gap-2 sm:flex-row">
                          {cmd.commandType === 'CHECK_MSHWARI_BALANCE' ? (
                            <input
                              type="number"
                              step="any"
                              placeholder="Confirmed M-Shwari Balance (KES)"
                              value={cmdBalances[cmd.commandId] || ''}
                              onChange={(e) => setCmdBalances((p) => ({ ...p, [cmd.commandId]: e.target.value }))}
                              className="flex-1 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-2.5 py-1.5 text-xs text-[#14231B] dark:text-[#EAF2EC] font-mono-num tabular-nums"
                            />
                          ) : (
                            <input
                              type="text"
                              placeholder="Verified M-Pesa Code"
                              value={cmdCodes[cmd.commandId] || ''}
                              onChange={(e) => setCmdCodes((p) => ({ ...p, [cmd.commandId]: e.target.value }))}
                              className="flex-1 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-2.5 py-1.5 font-mono text-xs text-[#14231B] dark:text-[#EAF2EC]"
                            />
                          )}
                          <input
                            type="text"
                            placeholder="Note / failure reason"
                            value={cmdNotes[cmd.commandId] || ''}
                            onChange={(e) => setCmdNotes((p) => ({ ...p, [cmd.commandId]: e.target.value }))}
                            className="flex-1 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-2.5 py-1.5 text-xs text-[#14231B] dark:text-[#EAF2EC]"
                          />
                          <button
                            type="button"
                            disabled={busy === cmd.commandId || cmd.status === 'AWAITING_APPROVAL'}
                            onClick={() => handleConfirmCommand(cmd, 'COMPLETED')}
                            className="rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] px-2.5 py-1.5 text-[11px] font-semibold text-white disabled:opacity-40 cursor-pointer"
                          >
                            Confirm Verified
                          </button>
                          <button
                            type="button"
                            disabled={busy === cmd.commandId}
                            onClick={() => handleConfirmCommand(cmd, 'FAILED')}
                            className="rounded-lg border border-rose-300 dark:border-rose-800/70 bg-white dark:bg-[#121F17] px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300 cursor-pointer"
                          >
                            Fail
                          </button>
                          <button
                            type="button"
                            disabled={busy === cmd.commandId}
                            onClick={() => handleConfirmCommand(cmd, 'CANCELLED')}
                            className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-2.5 py-1.5 text-[11px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2] cursor-pointer"
                          >
                            Cancel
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
        )}
      </div>

      {/* Separate Account Ledgers (Collapsible) */}
      <div className="rounded-2xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] p-4 shadow-xs sm:p-6">
        <button
          type="button"
          onClick={() => toggleSection('ledgers')}
          className="w-full flex items-center justify-between text-left cursor-pointer"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Layers className="h-4 w-4 text-[#4B5E52] dark:text-[#9DB0A2]" />
            <h3 className="font-display text-sm font-bold text-[#14231B] dark:text-[#EAF2EC]">
              Separate Account Ledgers
            </h3>
            <span className="rounded-md border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] px-2 py-0.5 text-[11px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2] tabular-nums">
              {transactions.length} entries
            </span>
          </div>
          <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
            {openSections.ledgers ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </div>
        </button>

        {openSections.ledgers && (
          <div className="mt-3 space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['mpesa', `M-Pesa (${ledgerBuckets.mpesaMovements.length})`],
                  ['mshwari', `M-Shwari (${ledgerBuckets.mshwariMovements.length})`],
                  ['savings', `Member Savings (${ledgerBuckets.memberSavingsMovements.length})`],
                  ['loans', `Loan Disbursements (${ledgerBuckets.loanDisbursementMovements.length})`],
                  ['refunds', `Refunds (${ledgerBuckets.refundMovements.length})`],
                  ['other', `Other (${ledgerBuckets.otherMovements.length})`],
                ] as Array<[LedgerViewKey, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setLedgerTab(key)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    ledgerTab === key
                      ? 'bg-[#0E6B38] text-white'
                      : 'bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="max-h-64 overflow-x-auto overflow-y-auto rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30]">
              <table className="min-w-full divide-y divide-[#DCE5DC] dark:divide-[#2A3D30] text-xs">
                <thead className="sticky top-0 bg-[#FAFAF8] dark:bg-[#132018] text-left text-[11px] font-semibold uppercase text-[#4B5E52] dark:text-[#9DB0A2]">
                  <tr>
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2">Member / Entity</th>
                    <th className="px-3 py-2">Type</th>
                    <th className="px-3 py-2">Ref</th>
                    <th className="px-3 py-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30] bg-white dark:bg-[#18271D]">
                  {activeLedgerRows.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-4 text-center text-[#4B5E52] dark:text-[#9DB0A2]">
                        No movements recorded in this ledger view.
                      </td>
                    </tr>
                  ) : (
                    activeLedgerRows.slice(0, 50).map((tx, idx) => (
                      <tr key={tx.id || idx}>
                        <td className="px-3 py-2 whitespace-nowrap text-[#4B5E52] dark:text-[#9DB0A2]">
                          {tx.transactionDate}
                        </td>
                        <td className="px-3 py-2 text-[#14231B] dark:text-[#EAF2EC]">
                          {tx.memberName}
                        </td>
                        <td className="px-3 py-2 text-[#4B5E52] dark:text-[#9DB0A2]">
                          {tx.type}
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                          {tx.referenceNumber}
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-mono-num tabular-nums font-semibold ${
                            tx.direction === 'credit'
                              ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                              : 'text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {tx.direction === 'credit' ? '+' : '-'}
                          {formatKes(tx.amountKes)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Part F: Financial Reconciliation Engine (Collapsible) */}
      <div className="rounded-2xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] p-4 shadow-xs sm:p-6">
        <button
          type="button"
          onClick={() => toggleSection('reconciliation')}
          className="w-full flex items-center justify-between text-left cursor-pointer"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Scale className="h-4 w-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
            <h3 className="font-display text-sm font-bold text-[#14231B] dark:text-[#EAF2EC]">
              Financial Reconciliation Engine
            </h3>
            <span
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-0.5 text-xs font-bold ${
                recon.status === 'BALANCED'
                  ? 'border-emerald-300 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 text-[#0E6B38] dark:text-[#6EE7A0]'
                  : recon.status === 'DISCREPANCY'
                  ? 'border-rose-300 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200'
                  : 'border-amber-300 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 text-[#A56D0A] dark:text-[#FBBF24]'
              }`}
            >
              {recon.status === 'DISCREPANCY' && <XCircle className="h-3 w-3 inline" />}
              {recon.status}
            </span>
          </div>
          <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
            {openSections.reconciliation ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </div>
        </button>

        {openSections.reconciliation && (
          <div className="mt-3 space-y-3">
            <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
              Compares internal ledger against last confirmed Safaricom balances. Unexplained differences are flagged — never auto-adjusted.
            </p>

            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              <div className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-3">
                <div className="text-[10px] font-semibold uppercase text-[#4B5E52] dark:text-[#9DB0A2]">
                  Expected (Ledger)
                </div>
                <div className="mt-0.5 text-base font-bold text-[#14231B] dark:text-[#EAF2EC] font-mono-num tabular-nums">
                  {formatKes(recon.expectedExternalTotalKes)}
                </div>
              </div>
              <div className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-3">
                <div className="text-[10px] font-semibold uppercase text-[#4B5E52] dark:text-[#9DB0A2]">
                  Actual Confirmed
                </div>
                <div className="mt-0.5 text-base font-bold text-[#14231B] dark:text-[#EAF2EC] font-mono-num tabular-nums">
                  {recon.hasConfirmedExternal ? formatKes(recon.actualConfirmedTotalKes) : 'Unverified'}
                </div>
              </div>
              <div className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-3">
                <div className="text-[10px] font-semibold uppercase text-[#4B5E52] dark:text-[#9DB0A2]">
                  M-Shwari Interest Earned
                </div>
                <div className="mt-0.5 text-base font-bold text-[#0E6B38] dark:text-[#6EE7A0] font-mono-num tabular-nums">
                  {formatKes(recon.internalMshwariInterestKes)}
                </div>
              </div>
              <div className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-3">
                <div className="text-[10px] font-semibold uppercase text-[#4B5E52] dark:text-[#9DB0A2]">
                  Difference
                </div>
                <div
                  className={`mt-0.5 text-base font-bold font-mono-num tabular-nums ${
                    recon.status === 'DISCREPANCY'
                      ? 'text-rose-700 dark:text-rose-300'
                      : 'text-[#0E6B38] dark:text-[#6EE7A0]'
                  }`}
                >
                  {recon.hasConfirmedExternal ? formatKes(recon.differenceKes) : '—'}
                </div>
              </div>
              <div className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-3">
                <div className="text-[10px] font-semibold uppercase text-[#4B5E52] dark:text-[#9DB0A2]">
                  Last Reconciliation
                </div>
                <div className="mt-0.5 text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] tabular-nums">
                  {reconciliationSnapshots[0]?.asOfDate || 'None saved'}
                </div>
              </div>
            </div>

            {/* Post Monthly M-Shwari Interest Earned */}
            <form
              onSubmit={handlePostMshwariInterest}
              className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-3 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#14231B] dark:text-[#EAF2EC]">
                  <Percent className="h-3.5 w-3.5 text-[#0E6B38] dark:text-[#6EE7A0]" />
                  Post Monthly M-Shwari Interest Earned
                </div>
                <span className="text-[10px] text-[#4B5E52] dark:text-[#9DB0A2]">
                  Locked per month / M-Pesa ref to prevent duplicate posting
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  placeholder="Interest amount (KSh)"
                  value={interestAmt}
                  onChange={(e) => setInterestAmt(e.target.value)}
                  className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-3 py-2 text-xs text-[#14231B] dark:text-[#EAF2EC]"
                />
                <input
                  type="month"
                  required
                  value={interestMonth}
                  onChange={(e) => setInterestMonth(e.target.value)}
                  className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-3 py-2 text-xs text-[#14231B] dark:text-[#EAF2EC]"
                />
                <input
                  type="text"
                  placeholder="Optional Safaricom ref"
                  value={interestRef}
                  onChange={(e) => setInterestRef(e.target.value)}
                  className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-3 py-2 text-xs text-[#14231B] dark:text-[#EAF2EC]"
                />
                <button
                  type="submit"
                  disabled={busy === 'mshwari_interest'}
                  className="rounded-xl bg-[#0E6B38] hover:bg-[#0B572D] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
                >
                  {busy === 'mshwari_interest' ? 'Posting...' : 'Post Interest Income'}
                </button>
              </div>
              <input
                type="text"
                placeholder="Optional statement note (e.g. Confirmed from Dec M-Shwari mini-statement)"
                value={interestNote}
                onChange={(e) => setInterestNote(e.target.value)}
                className="w-full rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-3 py-1.5 text-xs text-[#14231B] dark:text-[#EAF2EC]"
              />
            </form>

            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                placeholder="Optional reconciliation note / explanation of variance"
                value={reconNote}
                onChange={(e) => setReconNote(e.target.value)}
                className="flex-1 rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-3 py-2 text-xs text-[#14231B] dark:text-[#EAF2EC]"
              />
              <button
                type="button"
                disabled={busy === 'recon'}
                onClick={handleSaveReconciliation}
                className="rounded-xl bg-[#0E6B38] hover:bg-[#0B572D] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
              >
                Save Reconciliation Snapshot
              </button>
            </div>

            {reconciliationSnapshots.length > 0 && (
              <div className="overflow-x-auto rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30]">
                <table className="min-w-full divide-y divide-[#DCE5DC] dark:divide-[#2A3D30] text-xs">
                  <thead className="bg-[#FAFAF8] dark:bg-[#132018] text-left text-[11px] font-semibold uppercase text-[#4B5E52] dark:text-[#9DB0A2]">
                    <tr>
                      <th className="px-3 py-2">Snapshot</th>
                      <th className="px-3 py-2">Date</th>
                      <th className="px-3 py-2 text-right">Expected</th>
                      <th className="px-3 py-2 text-right">Confirmed</th>
                      <th className="px-3 py-2 text-right">Diff</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30] bg-white dark:bg-[#18271D] text-[#14231B] dark:text-[#EAF2EC]">
                    {reconciliationSnapshots.slice(0, 8).map((snap) => (
                      <tr key={snap.snapshotId}>
                        <td className="px-3 py-2 font-mono text-[11px]">{snap.snapshotId}</td>
                        <td className="px-3 py-2">{snap.asOfDate}</td>
                        <td className="px-3 py-2 text-right font-mono-num tabular-nums">{formatKes(snap.expectedExternalTotalKes)}</td>
                        <td className="px-3 py-2 text-right font-mono-num tabular-nums">{formatKes(snap.actualConfirmedTotalKes)}</td>
                        <td className="px-3 py-2 text-right font-mono-num tabular-nums font-semibold">{formatKes(snap.differenceKes)}</td>
                        <td className="px-3 py-2 font-bold">{snap.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

