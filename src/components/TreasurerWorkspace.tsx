import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BadgeCheck,
  Ban,
  Bell,
  Camera,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Landmark,
  QrCode,
  Receipt,
  RotateCcw,
  Search,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Upload,
  Users,
  WifiOff,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import type {
  AttendanceCheckInRecord,
  ContributionRecord,
  DigitalReceipt,
  DirectoryMember,
  FraudAlertRecord,
  FraudAlertStatus,
  GroupConfig,
  LedgerTransaction,
  LoanClearanceCertificateRecord,
  LoanRecord,
  MinutesRecord,
  NotificationDeliveryLogRecord,
  OfficialContactsSupportDoc,
  PaymentConfigRecord,
  PaymentRequestRecord,
  RepaymentRecord,
  StandardPaymentRequestRecord,
  TreasurerAllocationAccount,
  TreasurerLoanRecommendation,
  TreasurerSubmissionRecord,
  UserAccount,
} from '../types/portal';
import type {
  DisbursementBatchRecord,
  DisbursementItemRecord,
  ReconciliationSnapshotRecord,
  ReversalRequestRecord,
  TreasuryAccountRecord,
  TreasuryCommandRecord,
} from '../types/portal';
import { DeliveryLogViewer } from './DeliveryLogViewer';
import { MobileRecordCard, PortalEmptyState, StatusIndicator } from './PortalUI';
import {
  assessMemberLoanCapacity,
  computeGroupFinancialReport,
  computeLoanLivePosition,
  computeMemberFinancialSummary,
  computeMonthlyContributionMatrix,
  computeWeeklyContributionStatus,
  formatKes,
  formatPortalDateEat,
  getTodayNairobiIso,
  getUnlinkedContributionTransactions,
  getWeekInfo,
  getWhatsAppShareUrl,
  type MultiMpesaSmsEntry,
  parseMpesaSms,
  parseMultipleMpesaSms,
  simulateReducingBalanceSchedule,
} from '../lib/accounting';
import { filterCountedApprovedMembers } from '../lib/memberVisibility';
import { computeTreasurerFinancialIntelligence } from '../lib/loanScoringEngine';
import {
  beginBackgroundPickerActivity,
  createFraudAlert,
  createInAppNotification,
  disburseApprovedLoan,
  endBackgroundPickerActivity,
  executeDualOfficerSavingsRecovery,
  generateLoanClearanceCertificate,
  initiateSavingsRecovery,
  markExternalAppLaunchWindow,
  markPaymentRequestUnderReview,
  pairTreasurerSubmissionToRequest,
  recordOverdueFollowUp,
  rejectPaymentRequest,
  rejectTreasurerSubmission,
  resolveFraudAlert,
  reverseTransaction,
  revokeDigitalReceipt,
  sendComplianceAlertNotification,
  shortenExternalAppLaunchGrace,
  submitTreasurerLoanReview,
  submitTreasurerSubmission,
  updateDirectoryMpesaAliases,
  verifyAndPostPaymentRequest,
  verifyAndPostStandardPaymentRequest,
  verifyAndPostTreasurerSubmissionDirect,
} from '../lib/portalService';
import {
  classifyIncomingMpesaAmount,
  evaluateAutoReconcilableSubmission,
  matchTransactionToPaymentRequests,
} from '../lib/integrationMatching';
import { OFFICIAL_WHATSAPP_GROUP_URL, resolveOfficialTreasurerPhone } from '../lib/savaDirectory';
import { scanLivePortfolioAnomalies } from '../lib/fraudMonitor';
import {
  extractReceiptPayloadFromFile,
  type ExtractedReceiptFileData,
} from '../lib/receiptFileParser';
import {
  parseReceiptVerificationInput,
  verifyDigitalReceiptAuthenticity,
  type ParsedReceiptVerificationQuery,
  type ReceiptVerificationResult,
} from '../lib/receiptSecurity';
import {
  exportContributionStandingsPdf,
  exportLoanClearanceCertificatePdf,
  exportLoanDisbursementReceiptPdf,
  exportMonthlyTreasuryPackPdf,
  exportReceiptPdf,
  exportStatementPdf,
} from '../lib/pdfExport';
import {
  computeFinancialReconciliation,
  computeVerifiedMpesaHoldingForMshwariDeposit,
  evaluatePostMeetingDepositReminder,
  evaluateTreasuryCashMismatch,
} from '../lib/treasuryEngine';
import { LedgerTrendsChart } from './LedgerTrendsChart';
import { MoneyFlowCommandCenter } from './MoneyFlowCommandCenter';
import { QrCodeScannerModal } from './QrCodeScannerModal';
import { ReceiptPreviewCard } from './ReceiptPreviewCard';
import { MemberAvatar } from './MemberAvatar';
import { TreasuryManagementPanel } from './TreasuryManagementPanel';
import { DisbursementCentrePanel } from './DisbursementCentrePanel';
import { CompanionAppsHubCard } from './CompanionAppsHubCard';

interface TreasurerWorkspaceProps {
  currentUser: UserAccount;
  allUsers?: UserAccount[];
  groupConfig: GroupConfig;
  directory: DirectoryMember[];
  contributions: ContributionRecord[];
  transactions: LedgerTransaction[];
  receipts: DigitalReceipt[];
  loans: LoanRecord[];
  repayments: RepaymentRecord[];
  minutes?: MinutesRecord[];
  attendanceRecords?: AttendanceCheckInRecord[];
  clearanceCertificates?: LoanClearanceCertificateRecord[];
  fraudAlerts?: FraudAlertRecord[];
  paymentRequests?: PaymentRequestRecord[];
  standardPaymentRequests?: StandardPaymentRequestRecord[];
  treasurerSubmissions?: TreasurerSubmissionRecord[];
  notificationDeliveryLogs?: NotificationDeliveryLogRecord[];
  memberPhonesByUid?: Record<string, string>;
  autoReconcileErrors?: Record<string, string>;
  officialContacts?: OfficialContactsSupportDoc | null;
  paymentConfig?: PaymentConfigRecord | null;
  focusSubTab?: {
    tab:
      | 'contribute'
      | 'money_flow'
      | 'treasury'
      | 'disbursements'
      | 'members'
      | 'ledger'
      | 'loans'
      | 'reports'
      | 'alerts'
      | 'delivery_logs';
    tick: number;
  };
  pendingSharedMpesaText?: string;
  onClearSharedMpesaText?: () => void;
  initialVerifyReceiptQuery?: string;
  isOnline?: boolean;
  treasuryAccounts?: TreasuryAccountRecord[];
  treasuryCommands?: TreasuryCommandRecord[];
  reversalRequests?: ReversalRequestRecord[];
  disbursementBatches?: DisbursementBatchRecord[];
  disbursementItems?: DisbursementItemRecord[];
  reconciliationSnapshots?: ReconciliationSnapshotRecord[];
}

export function TreasurerWorkspace({
  currentUser,
  allUsers = [],
  groupConfig,
  directory,
  contributions,
  transactions,
  receipts,
  loans,
  repayments,
  minutes = [],
  attendanceRecords = [],
  clearanceCertificates = [],
  fraudAlerts = [],
  paymentRequests = [],
  standardPaymentRequests = [],
  treasurerSubmissions = [],
  notificationDeliveryLogs = [],
  memberPhonesByUid = {},
  autoReconcileErrors = {},
  officialContacts = null,
  paymentConfig = null,
  focusSubTab,
  pendingSharedMpesaText = '',
  onClearSharedMpesaText,
  initialVerifyReceiptQuery = '',
  isOnline = true,
  treasuryAccounts = [],
  treasuryCommands = [],
  reversalRequests = [],
  disbursementBatches = [],
  disbursementItems = [],
  reconciliationSnapshots = [],
}: TreasurerWorkspaceProps) {
  const [subTab, setSubTab] = useState<
    | 'contribute'
    | 'money_flow'
    | 'treasury'
    | 'disbursements'
    | 'members'
    | 'ledger'
    | 'loans'
    | 'reports'
    | 'alerts'
    | 'delivery_logs'
  >('contribute');

  useEffect(() => {
    if (focusSubTab && focusSubTab.tick > 0) {
      setSubTab(focusSubTab.tab);
    }
  }, [focusSubTab]);

  const approvedMembers = useMemo(
    () => filterCountedApprovedMembers(directory),
    [directory]
  );

  const approvedMembersWithMpesa = useMemo(() => {
    const byUid = new Map<string, UserAccount>();
    for (const u of allUsers) {
      byUid.set(u.uid, u);
    }
    return approvedMembers.map((m) => ({
      ...m,
      mpesaName: byUid.get(m.uid)?.mpesaName || '',
    }));
  }, [approvedMembers, allUsers]);

  // M-Pesa SMS Staging Helper (Feeds Allies Treasurer Verification Queue Only)
  const [smsInput, setSmsInput] = useState('');
  const [smsInfo, setSmsInfo] = useState('');
  const [batchEntries, setBatchEntries] = useState<MultiMpesaSmsEntry[]>([]);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchResultMsg, setBatchResultMsg] = useState('');
  const [batchErrMsg, setBatchErrMsg] = useState('');

  useEffect(() => {
    const incoming = pendingSharedMpesaText.trim();
    if (!incoming) return;
    setSubTab('contribute');
    setSmsInput(incoming);
    setBatchResultMsg('');
    setBatchErrMsg('');

    const entries = parseMultipleMpesaSms({
      rawBatchText: incoming,
      members: approvedMembersWithMpesa,
      existingContributions: contributions,
      existingTransactions: transactions,
      expectedWeeklyKes: groupConfig.weeklyContributionKes,
    });
    setBatchEntries(entries);
    setSmsInfo(
      `Shared M-Pesa text loaded (${entries.length} message${entries.length === 1 ? '' : 's'}). Queue valid confirmations into the automated verification queue below.`
    );
  }, [
    pendingSharedMpesaText,
    approvedMembersWithMpesa,
    contributions,
    transactions,
    groupConfig.weeklyContributionKes,
  ]);

  // Ledger Search / Filter
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [ledgerFundFilter, setLedgerFundFilter] = useState<'all' | LedgerTransaction['fundCategory']>('all');

  // Reversal Modal
  const [revTarget, setRevTarget] = useState<LedgerTransaction | null>(null);
  const [revReason, setRevReason] = useState('');
  const [revBusy, setRevBusy] = useState(false);
  const [revErr, setRevErr] = useState('');

  // Loan Assessment, Disbursement, Recovery & Clearance State
  const [loanActionMsg, setLoanActionMsg] = useState('');
  const [loanActionErr, setLoanActionErr] = useState('');
  const [loanBusyId, setLoanBusyId] = useState('');

  const [stage1Notes, setStage1Notes] = useState<Record<string, string>>({});
  const [stage1PrincipalDrafts, setStage1PrincipalDrafts] = useState<Record<string, string>>({});
  const [stage1InstallmentDrafts, setStage1InstallmentDrafts] = useState<Record<string, string>>({});
  const [stage1DueDrafts, setStage1DueDrafts] = useState<Record<string, string>>({});

  const [disburseDateDrafts, setDisburseDateDrafts] = useState<Record<string, string>>({});
  const [disburseRefDrafts, setDisburseRefDrafts] = useState<Record<string, string>>({});
  const [disburseNextDueDrafts, setDisburseNextDueDrafts] = useState<Record<string, string>>({});
  const [lastDisbursedReceipt, setLastDisbursedReceipt] = useState<{
    receiptNumber: string;
    loan: LoanRecord;
    disbursedDate: string;
    disbursedAmountKes: number;
    disbursementRef: string;
  } | null>(null);

  const [followUpDrafts, setFollowUpDrafts] = useState<Record<string, string>>({});
  const [recoveryAmountDrafts, setRecoveryAmountDrafts] = useState<Record<string, string>>({});
  const [recoveryNoteDrafts, setRecoveryNoteDrafts] = useState<Record<string, string>>({});
  const [reissueReasonDrafts, setReissueReasonDrafts] = useState<Record<string, string>>({});

  // Fraud & Anomaly Alerts State
  const [scanBusy, setScanBusy] = useState(false);
  const [scanMessage, setScanMessage] = useState('');
  const [alertResolutionNotes, setAlertResolutionNotes] = useState<Record<string, string>>({});
  const [alertResolutionStatus, setAlertResolutionStatus] = useState<Record<string, FraudAlertStatus>>({});
  const [alertBusyId, setAlertBusyId] = useState('');

  // Member Payment Request Verification Queue State
  const [payReqCodeDrafts, setPayReqCodeDrafts] = useState<Record<string, string>>({});
  const [payReqDateDrafts, setPayReqDateDrafts] = useState<Record<string, string>>({});
  const [payReqLoanIds, setPayReqLoanIds] = useState<Record<string, string>>({});
  const [payReqPrincipalDrafts, setPayReqPrincipalDrafts] = useState<Record<string, string>>({});
  const [payReqInterestDrafts, setPayReqInterestDrafts] = useState<Record<string, string>>({});
  const [payReqOtherFundDrafts, setPayReqOtherFundDrafts] = useState<
    Record<string, 'group_growth' | 'individual_savings'>
  >({});
  const [payReqRejectDrafts, setPayReqRejectDrafts] = useState<Record<string, string>>({});
  const [payReqSmsDrafts, setPayReqSmsDrafts] = useState<Record<string, string>>({});
  const [payReqSmsNotes, setPayReqSmsNotes] = useState<Record<string, string>>({});
  const [payReqBusyId, setPayReqBusyId] = useState('');
  const [payReqMsg, setPayReqMsg] = useState('');
  const [payReqErr, setPayReqErr] = useState('');
  const [showResolvedPayReqs, setShowResolvedPayReqs] = useState(false);

  // Allies Treasurer Auto-Detected M-Pesa Queue State
  const [subFilter, setSubFilter] = useState<
    'open' | 'exact_match' | 'ambiguous_review' | 'unmatched' | 'resolved' | 'auto_posted'
  >('open');
  const [subPairRequestIds, setSubPairRequestIds] = useState<Record<string, string>>({});
  const [subMemberDrafts, setSubMemberDrafts] = useState<Record<string, string>>({});
  const [subAllocationDrafts, setSubAllocationDrafts] = useState<
    Record<string, TreasurerAllocationAccount | ''>
  >({});
  const [subLoanDrafts, setSubLoanDrafts] = useState<Record<string, string>>({});
  const [subRejectDrafts, setSubRejectDrafts] = useState<Record<string, string>>({});
  const [subBusyId, setSubBusyId] = useState('');
  const [subMsg, setSubMsg] = useState('');
  const [subErr, setSubErr] = useState('');
  const [autoReconcileAllBusy, setAutoReconcileAllBusy] = useState(false);

  // Live Weekly Contributions & Penalty Analytics View + Paid/Unpaid WhatsApp Share
  const [weeklyAnalyticsView, setWeeklyAnalyticsView] = useState<'all' | 'paid' | 'not_paid' | 'penalties'>('all');
  const [shareThresholdKes, setShareThresholdKes] = useState<string>(() =>
    String(groupConfig.weeklyContributionKes || 50)
  );
  const [shareCopyConfirm, setShareCopyConfirm] = useState('');

  // Receipt Fraud Verifier, File Upload, QR Scanner, Revocation & Preview Modal
  const [receiptVerifyInput, setReceiptVerifyInput] = useState<string>(
    initialVerifyReceiptQuery || ''
  );
  const [activeVerifiedInput, setActiveVerifiedInput] = useState<string>(
    initialVerifyReceiptQuery || ''
  );
  const [uploadedReceiptFile, setUploadedReceiptFile] =
    useState<ExtractedReceiptFileData | null>(null);
  const [uploadParseBusy, setUploadParseBusy] = useState<boolean>(false);
  const [activeClaimedOverrides, setActiveClaimedOverrides] = useState<
    Partial<ParsedReceiptVerificationQuery> | undefined
  >(undefined);
  const [activeUploadInvalidMessage, setActiveUploadInvalidMessage] = useState<string>('');
  const [receiptScannerOpen, setReceiptScannerOpen] = useState<boolean>(false);
  const [serverVerifyStatus, setServerVerifyStatus] = useState<{
    checked: boolean;
    verdict?: ReceiptVerificationResult['verdict'];
    seal?: string;
    detail?: string;
  }>({ checked: false });
  const [revokeReason, setRevokeReason] = useState<string>('');
  const [revokeBusy, setRevokeBusy] = useState<boolean>(false);
  const [revokeFeedback, setRevokeFeedback] = useState<{ ok?: string; err?: string }>({});
  const [previewReceiptModal, setPreviewReceiptModal] = useState<DigitalReceipt | null>(null);

  useEffect(() => {
    if (initialVerifyReceiptQuery) {
      setReceiptVerifyInput(initialVerifyReceiptQuery);
      setActiveVerifiedInput(initialVerifyReceiptQuery);
      setActiveClaimedOverrides(undefined);
      setActiveUploadInvalidMessage('');
      setSubTab('contribute');
    }
  }, [initialVerifyReceiptQuery]);

  useEffect(() => {
    const raw = activeVerifiedInput.trim();
    if (!raw || !isOnline) {
      setServerVerifyStatus({ checked: false });
      return;
    }

    let cancelled = false;
    const runBackendCheck = async () => {
      try {
        const parsed = parseReceiptVerificationInput(raw);
        const receiptNo = (
          parsed.receiptNumber ||
          activeClaimedOverrides?.receiptNumber ||
          ''
        )
          .trim()
          .toUpperCase();
        if (!receiptNo) return;
        const search = new URLSearchParams({ receipt: receiptNo });
        if (parsed.claimedSeal) search.set('seal', parsed.claimedSeal);
        const amt = activeClaimedOverrides?.claimedAmountKes ?? parsed.claimedAmountKes;
        const tx = activeClaimedOverrides?.claimedTxId ?? parsed.claimedTxId;
        const member = activeClaimedOverrides?.claimedMemberName ?? parsed.claimedMemberName;
        const mid = activeClaimedOverrides?.claimedMemberCode ?? parsed.claimedMemberCode;
        const cat = activeClaimedOverrides?.claimedCategory ?? parsed.claimedCategory;
        if (amt !== undefined) search.set('amt', String(amt));
        if (tx) search.set('tx', tx);
        if (member) search.set('member', member);
        if (mid) search.set('mid', mid);
        if (cat) search.set('cat', cat);

        const headers: Record<string, string> = {};
        try {
          const { auth } = await import('../lib/firebaseAuth');
          const tok = await auth.currentUser?.getIdToken();
          if (tok) headers.Authorization = `Bearer ${tok}`;
        } catch {
          // Safe fallback
        }

        const resp = await fetch(`/api/receipts/verify?${search.toString()}`, {
          headers,
          signal: AbortSignal.timeout(4500),
        });
        if (cancelled) return;
        const data = await resp.json().catch(() => null);
        if (resp.ok && data?.verdict) {
          setServerVerifyStatus({
            checked: true,
            verdict: data.verdict,
            seal: data.expectedSeal,
            detail: data.summary,
          });
        } else if (resp.status === 404) {
          setServerVerifyStatus({
            checked: true,
            verdict: 'not_found',
            detail: data?.summary || 'Not present in backend server registry.',
          });
        } else {
          setServerVerifyStatus({ checked: false });
        }
      } catch {
        if (!cancelled) setServerVerifyStatus({ checked: false });
      }
    };
    void runBackendCheck();

    return () => {
      cancelled = true;
    };
  }, [activeVerifiedInput, activeClaimedOverrides, isOnline]);

  // Member M-Pesa Names & Aliases Manager State
  const [aliasSearchQuery, setAliasSearchQuery] = useState('');
  const [aliasMpesaNames, setAliasMpesaNames] = useState<Record<string, string>>({});
  const [aliasStrings, setAliasStrings] = useState<Record<string, string>>({});
  const [aliasBusyUid, setAliasBusyUid] = useState<string | null>(null);
  const [aliasMsg, setAliasMsg] = useState('');
  const [aliasErr, setAliasErr] = useState('');

  // Compliance & Defaulter Analysis State
  const [complianceStartDate, setComplianceStartDate] = useState(() => {
    const today = getTodayNairobiIso();
    return `${today.slice(0, 7)}-01`;
  });
  const [complianceEndDate, setComplianceEndDate] = useState(getTodayNairobiIso());
  const [complianceFilter, setComplianceFilter] = useState<
    'all' | 'defaulters_only' | 'unpaid_penalties'
  >('all');
  const [complianceAlertBusyUid, setComplianceAlertBusyUid] = useState('');
  const [complianceAlertMsg, setComplianceAlertMsg] = useState('');

  // Date Range Statement
  const [startDate, setStartDate] = useState('2026-01-01');
  const [endDate, setEndDate] = useState(getTodayNairobiIso());
  const [memberFilterUid, setMemberFilterUid] = useState('ALL');

  const treasuryTotals = useMemo(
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

  const mshwariAcc = useMemo(
    () => (treasuryAccounts || []).find((a) => a.accountId === 'mshwari_savings'),
    [treasuryAccounts]
  );

  const mpesaHolding = useMemo(
    () =>
      computeVerifiedMpesaHoldingForMshwariDeposit({
        contributions,
        transactions,
        treasuryCommands: treasuryCommands || [],
        treasurerSubmissions: treasurerSubmissions || [],
      }),
    [contributions, transactions, treasuryCommands, treasurerSubmissions]
  );

  const recon = useMemo(
    () =>
      computeFinancialReconciliation({
        transactions,
        contributions,
        loans,
        repayments,
        treasuryAccounts: treasuryAccounts || [],
        reversalRequests: reversalRequests || [],
        disbursementItems: disbursementItems || [],
        treasuryCommands: treasuryCommands || [],
      }),
    [transactions, contributions, loans, repayments, treasuryAccounts, reversalRequests, disbursementItems, treasuryCommands]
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

  const handleExportMonthlyTreasuryPack = async () => {
    const currentMonthLabel = new Date().toLocaleString('en-KE', { month: 'long', year: 'numeric' });
    const secUser = allUsers.find((u) => u.role === 'secretary') || directory.find((d) => d.role === 'secretary');
    const chairUser = allUsers.find((u) => u.role === 'chairperson') || directory.find((d) => d.role === 'chairperson');

    const totalContributionsPeriodKes = contributions
      .filter((c) => c.status === 'posted')
      .reduce((s, c) => s + (Number(c.totalAmountKes) || 0), 0);
    const totalLoanDisbursementsPeriodKes = loans
      .filter((l) => l.status === 'disbursed' || l.status === 'repaid' || l.status === 'overdue' || l.status === 'repaid_clearance_pending' || l.status === 'cleared')
      .reduce((s, l) => s + (Number(l.principalKes) || 0), 0);
    const totalLoanRepaymentsPeriodKes = repayments
      .reduce((s, r) => s + (Number(r.principalPortionKes) || 0), 0);

    const contributionRows = approvedMembers.map((m) => {
      const sum = computeMemberFinancialSummary(
        m.uid,
        transactions,
        contributions,
        loans,
        repayments,
        attendanceRecords
      );
      return {
        memberName: m.displayName,
        memberCode: m.memberCode || '-',
        totalPaidKes: sum.totalContributedKes,
        growthKes: sum.growthAllocatedFromMemberKes,
        savingsKes: sum.individualSavingsBalanceKes,
        finesPaidKes: sum.penaltiesPaidKes,
        status: sum.unpaidPenaltiesCount > 0 ? `${sum.unpaidPenaltiesCount} Fines Due` : 'Up to Date',
      };
    });

    const disbursementRows = (disbursementItems || []).map((d) => ({
      recipientName: d.memberName,
      batchType: d.batchType,
      amountKes: d.amountKes,
      mpesaCode: d.verifiedMpesaCode,
      status: d.status,
    }));

    await exportMonthlyTreasuryPackPdf({
      periodLabel: currentMonthLabel,
      treasurerName: currentUser.displayName,
      treasurerPhone: memberPhonesByUid?.[currentUser.uid] || paymentConfig?.treasurerPhoneNumber || currentUser.memberCode || 'Treasurer',
      secretaryName: secUser?.displayName,
      chairpersonName: chairUser?.displayName,
      confirmedMshwariBalanceKes: mshwariAcc?.hasConfirmedBalance ? mshwariAcc.confirmedBalanceKes : 0,
      lastMshwariMpesaCode: mshwariAcc?.lastMpesaCode,
      lastMshwariConfirmedAt: mshwariAcc?.lastConfirmedAtIso,
      verifiedMpesaHoldingKes: mpesaHolding.verifiedPaymentsTotalKes,
      pendingDepositToMshwariKes: mpesaHolding.pendingDepositToMshwariKes,
      totalContributionsPeriodKes,
      totalPenaltiesPeriodKes: treasuryTotals.totalPenaltyIncomeKes,
      totalLoanDisbursementsPeriodKes,
      totalLoanRepaymentsPeriodKes,
      expectedLedgerTotalKes: recon.expectedExternalTotalKes,
      reconciliationStatus: recon.status,
      reconciliationDifferenceKes: recon.differenceKes,
      contributionRows,
      disbursementRows,
    });
  };

  const weekInfo = useMemo(
    () => getWeekInfo(groupConfig.groupStartDate),
    [groupConfig.groupStartDate]
  );

  const memberStandings = useMemo(() => {
    return approvedMembers.map((m) => {
      const summary = computeMemberFinancialSummary(
        m.uid,
        transactions,
        contributions,
        loans,
        repayments,
        attendanceRecords
      );
      const weeklyStatus = computeWeeklyContributionStatus(
        m.uid,
        contributions,
        groupConfig,
        transactions
      );
      const unlinkedDeposits = getUnlinkedContributionTransactions(
        m.uid,
        contributions,
        transactions
      );
      let lastDate = '';
      for (const c of contributions) {
        if (c.memberUid === m.uid && c.status === 'posted' && c.weekDate > lastDate) {
          lastDate = c.weekDate;
        }
      }
      for (const tx of unlinkedDeposits) {
        if (tx.transactionDate > lastDate) {
          lastDate = tx.transactionDate;
        }
      }
      return {
        member: m,
        summary,
        weeklyStatus,
        lastContributionDate: lastDate || '—',
      };
    });
  }, [approvedMembers, transactions, contributions, loans, repayments, groupConfig, attendanceRecords]);

  const complianceAnalysis = useMemo(() => {
    const from = complianceStartDate || groupConfig.groupStartDate;
    const to = complianceEndDate || getTodayNairobiIso();
    const startMs = Date.parse(`${from}T00:00:00+03:00`);
    const endMs = Date.parse(`${to}T23:59:59+03:00`);
    const daysSpan =
      Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs
        ? Math.floor((endMs - startMs) / (1000 * 60 * 60 * 24)) + 1
        : 7;
    const expectedWeeksInRange =
      Number.isFinite(startMs) && Number.isFinite(endMs) && endMs < startMs
        ? 0
        : Math.max(1, Math.ceil(daysSpan / 7));
    const expectedContributionKes = expectedWeeksInRange * groupConfig.weeklyContributionKes;

    const rows = approvedMembers.map((member) => {
      const contribKes = contributions
        .filter(
          (c) =>
            c.memberUid === member.uid &&
            c.status === 'posted' &&
            c.weekDate >= from &&
            c.weekDate <= to
        )
        .reduce((sum, c) => sum + c.totalAmountKes, 0);
      const standalonePeriodKes = getUnlinkedContributionTransactions(
        member.uid,
        contributions,
        transactions
      )
        .filter((tx) => tx.transactionDate >= from && tx.transactionDate <= to)
        .reduce((sum, tx) => sum + tx.amountKes, 0);
      const periodContribKes = contribKes + standalonePeriodKes;

      const missingContributionKes = Math.max(0, expectedContributionKes - periodContribKes);
      const summary = computeMemberFinancialSummary(
        member.uid,
        transactions,
        contributions,
        loans,
        repayments,
        attendanceRecords
      );
      const periodPenaltyDebits = attendanceRecords
        .filter(
          (a) =>
            a.memberUid === member.uid &&
            a.weekDate >= from &&
            a.weekDate <= to &&
            a.chairDecision === 'penalty_accepted'
        )
        .reduce((sum, a) => sum + (a.penaltyKes || 0), 0);

      const unpaidPenaltyKes = Math.max(
        0,
        summary.penaltiesAssessedKes - summary.penaltiesPaidKes
      );
      const totalArrearsKes = missingContributionKes + unpaidPenaltyKes;

      return {
        member,
        periodContribKes,
        expectedContributionKes,
        missingContributionKes,
        periodPenaltyDebits,
        unpaidPenaltyKes,
        totalArrearsKes,
      };
    });

    return {
      from,
      to,
      expectedWeeksInRange,
      expectedContributionKes,
      rows: rows.sort((a, b) => b.totalArrearsKes - a.totalArrearsKes),
    };
  }, [
    approvedMembers,
    attendanceRecords,
    complianceEndDate,
    complianceStartDate,
    contributions,
    groupConfig.groupStartDate,
    groupConfig.weeklyContributionKes,
    loans,
    repayments,
    transactions,
  ]);

  const currentWeekInfo = useMemo(() => {
    const info = getWeekInfo(groupConfig.groupStartDate);
    const weekMonday = info.weekStartIso;
    const paidMembers: Array<{ member: DirectoryMember; amountKes: number; date: string }> = [];
    const notPaidMembers: DirectoryMember[] = [];
    let growthKes = 0;
    let savingsKes = 0;

    for (const m of approvedMembers) {
      let memberWeekTotal = 0;
      let latestDate = '';
      for (const c of contributions) {
        if (c.memberUid === m.uid && c.status === 'posted' && c.weekDate >= weekMonday) {
          memberWeekTotal += c.totalAmountKes;
          growthKes += c.growthAllocationKes;
          savingsKes += c.savingsAllocationKes;
          if (c.weekDate > latestDate) latestDate = c.weekDate;
        }
      }
      const unlinkedDeposits = getUnlinkedContributionTransactions(
        m.uid,
        contributions,
        transactions
      );
      for (const tx of unlinkedDeposits) {
        if (tx.transactionDate >= weekMonday) {
          memberWeekTotal += tx.amountKes;
          if (tx.fundCategory === 'group_growth') {
            growthKes += tx.amountKes;
          } else {
            savingsKes += tx.amountKes;
          }
          if (tx.transactionDate > latestDate) latestDate = tx.transactionDate;
        }
      }
      if (memberWeekTotal > 0) {
        paidMembers.push({ member: m, amountKes: memberWeekTotal, date: latestDate || weekMonday });
      } else {
        notPaidMembers.push(m);
      }
    }

    const totalCollectedKes = paidMembers.reduce((sum, p) => sum + p.amountKes, 0);
    growthKes = Math.round(growthKes * 100) / 100;
    savingsKes = Math.round(savingsKes * 100) / 100;

    let penaltiesCollectedKes = 0;
    for (const tx of transactions) {
      if (
        tx.status === 'posted' &&
        tx.direction === 'credit' &&
        (tx.type === 'penalty_late' || tx.type === 'penalty_absence' || tx.type === 'fine' || tx.fundCategory === 'penalty_income')
      ) {
        penaltiesCollectedKes += tx.amountKes;
      }
    }

    const membersWithUnpaidPenalties: Array<{
      member: DirectoryMember;
      owedKes: number;
      unpaidCount: number;
    }> = [];
    for (const s of memberStandings) {
      if (s.summary.netFinesOwedKes > 0) {
        membersWithUnpaidPenalties.push({
          member: s.member,
          owedKes: s.summary.netFinesOwedKes,
          unpaidCount: s.summary.unpaidPenaltiesCount,
        });
      }
    }
    const totalUnpaidPenaltiesKes = membersWithUnpaidPenalties.reduce((sum, m) => sum + m.owedKes, 0);

    return {
      weekNumber: info.weekNumber,
      weekMonday,
      paidMembers,
      notPaidMembers,
      totalCollectedKes,
      growthKes,
      savingsKes,
      penaltiesCollectedKes,
      membersWithUnpaidPenalties,
      totalUnpaidPenaltiesKes,
    };
  }, [approvedMembers, contributions, groupConfig, memberStandings, transactions]);

  const customPaymentShareData = useMemo(() => {
    const threshold = Math.max(1, Number(shareThresholdKes) || groupConfig.weeklyContributionKes || 50);
    const paidList: Array<{ name: string; code: string; amountKes: number }> = [];
    const partialList: Array<{ name: string; code: string; amountKes: number }> = [];
    const unpaidList: Array<{ name: string; code: string }> = [];

    for (const p of currentWeekInfo.paidMembers) {
      if (p.amountKes >= threshold) {
        paidList.push({
          name: p.member.displayName,
          code: p.member.memberCode,
          amountKes: p.amountKes,
        });
      } else {
        partialList.push({
          name: p.member.displayName,
          code: p.member.memberCode,
          amountKes: p.amountKes,
        });
      }
    }
    for (const m of currentWeekInfo.notPaidMembers) {
      unpaidList.push({ name: m.displayName, code: m.memberCode });
    }

    const weekTitle =
      currentWeekInfo.weekNumber > 0
        ? `Week ${currentWeekInfo.weekNumber} (${currentWeekInfo.weekMonday})`
        : `Cycle Starting ${currentWeekInfo.weekMonday}`;

    const lines: string[] = [
      `*SUCCESS ALLIES — CONTRIBUTION STATUS*`,
      `${weekTitle} · Target Amount: *${formatKes(threshold)}*`,
      `Summary: *${paidList.length}/${approvedMembers.length}* paid >= ${formatKes(threshold)} · Total Collected: *${formatKes(currentWeekInfo.totalCollectedKes)}*`,
      '',
      `*PAID (${paidList.length}):*`,
      paidList.length > 0
        ? paidList.map((m, idx) => `${idx + 1}. ${m.name} (${m.code}) — ${formatKes(m.amountKes)}`).join('\n')
        : 'None yet',
    ];

    if (partialList.length > 0) {
      lines.push(
        '',
        `*PARTIAL / BELOW ${formatKes(threshold)} (${partialList.length}):*`,
        partialList.map((m, idx) => `${idx + 1}. ${m.name} (${m.code}) — ${formatKes(m.amountKes)}`).join('\n')
      );
    }

    lines.push(
      '',
      `*NOT YET PAID (${unpaidList.length}):*`,
      unpaidList.length > 0
        ? unpaidList.map((m, idx) => `${idx + 1}. ${m.name} (${m.code})`).join('\n')
        : 'All approved members have contributed!',
      '',
      `Pay via Official Treasurer / AllyMember app · Portal: https://success-allies-2026-za.web.app`
    );

    return {
      threshold,
      paidList,
      partialList,
      unpaidList,
      whatsAppText: lines.join('\n'),
    };
  }, [
    approvedMembers.length,
    currentWeekInfo,
    groupConfig.weeklyContributionKes,
    shareThresholdKes,
  ]);

  const receiptVerificationResult = useMemo(() => {
    if (!activeVerifiedInput.trim()) return null;
    return verifyDigitalReceiptAuthenticity({
      queryInput: activeVerifiedInput,
      receipts,
      transactions,
      contributions,
      claimedOverrides: activeClaimedOverrides,
      isOnline,
    });
  }, [activeVerifiedInput, activeClaimedOverrides, contributions, isOnline, receipts, transactions]);

  const handleSaveMemberAliases = async (member: DirectoryMember) => {
    setAliasMsg('');
    setAliasErr('');
    setAliasBusyUid(member.uid);
    try {
      const draftName = aliasMpesaNames[member.uid] !== undefined ? aliasMpesaNames[member.uid] : (member.mpesaName || '');
      const draftAliasesStr = aliasStrings[member.uid] !== undefined ? aliasStrings[member.uid] : (member.aliases || []).join(', ');
      const parsedAliases = draftAliasesStr
        .split(',')
        .map((a) => a.trim())
        .filter((a) => a.length > 0);

      await updateDirectoryMpesaAliases({
        memberUid: member.uid,
        mpesaName: draftName,
        aliases: parsedAliases,
        actor: currentUser,
      });
      setAliasMsg(`Saved M-Pesa Name & Aliases for ${member.displayName}.`);
    } catch (err) {
      setAliasErr(err instanceof Error ? err.message : 'Failed to update member M-Pesa aliases.');
    } finally {
      setAliasBusyUid(null);
    }
  };

  const monthlyMatrix = useMemo(
    () =>
      computeMonthlyContributionMatrix(
        approvedMembers,
        contributions,
        groupConfig,
        transactions
      ),
    [approvedMembers, contributions, groupConfig, transactions]
  );

  const filteredLedger = useMemo(() => {
    const q = ledgerSearch.trim().toLowerCase();
    return transactions.filter((t) => {
      if (ledgerFundFilter !== 'all' && t.fundCategory !== ledgerFundFilter) return false;
      if (!q) return true;
      return (
        t.memberName.toLowerCase().includes(q) ||
        t.referenceNumber.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.type.toLowerCase().includes(q)
      );
    });
  }, [transactions, ledgerSearch, ledgerFundFilter]);

  const report = useMemo(() => {
    const scopedTx =
      memberFilterUid === 'ALL'
        ? transactions
        : transactions.filter((t) => t.memberUid === memberFilterUid);
    const scopedLoans =
      memberFilterUid === 'ALL'
        ? loans
        : loans.filter((l) => l.memberUid === memberFilterUid);
    const scopedRepayments =
      memberFilterUid === 'ALL'
        ? repayments
        : repayments.filter((r) => r.memberUid === memberFilterUid);
    const scopedContributions =
      memberFilterUid === 'ALL'
        ? contributions
        : contributions.filter((c) => c.memberUid === memberFilterUid);

    return computeGroupFinancialReport(
      scopedTx,
      scopedLoans,
      scopedRepayments,
      startDate,
      endDate,
      scopedContributions
    );
  }, [transactions, contributions, loans, repayments, startDate, endDate, memberFilterUid]);

  const stage1Queue = useMemo(
    () =>
      loans.filter(
        (l) =>
          l.status === 'pending_treasurer_review' ||
          l.status === 'clarification_requested' ||
          l.status === 'pending_review'
      ),
    [loans]
  );

  const awaitingChairLoans = useMemo(
    () => loans.filter((l) => l.status === 'pending_chairperson_review'),
    [loans]
  );

  const approvedAwaitingDisbursement = useMemo(
    () => loans.filter((l) => l.status === 'approved'),
    [loans]
  );

  const activeOrOverdueLoans = useMemo(
    () =>
      loans
        .filter((l) => l.status === 'disbursed' || l.status === 'overdue')
        .map((loan) => ({
          loan,
          position: computeLoanLivePosition({ loan, repayments }),
        })),
    [loans, repayments]
  );

  const clearancePendingLoans = useMemo(
    () =>
      loans.filter(
        (l) =>
          l.status === 'repaid_clearance_pending' ||
          (l.status === 'repaid' && !l.clearanceCertificateId)
      ),
    [loans]
  );

  const clearedLoans = useMemo(
    () => loans.filter((l) => l.status === 'cleared'),
    [loans]
  );

  const openAlertsCount = useMemo(
    () => fraudAlerts.filter((a) => a.status === 'OPEN' || a.status === 'UNDER_REVIEW').length,
    [fraudAlerts]
  );

  const pendingPaymentRequests = useMemo(() => {
    const rank = (s: PaymentRequestRecord['status']) =>
      s === 'awaiting_verification' ? 0 : s === 'under_review' ? 1 : 2;
    return paymentRequests
      .filter(
        (r) =>
          r.status === 'initiated' ||
          r.status === 'awaiting_verification' ||
          r.status === 'under_review'
      )
      .slice()
      .sort((a, b) => {
        const rDiff = rank(a.status) - rank(b.status);
        if (rDiff !== 0) return rDiff;
        return (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0);
      });
  }, [paymentRequests]);

  const resolvedPaymentRequests = useMemo(
    () =>
      paymentRequests
        .filter(
          (r) => r.status === 'verified' || r.status === 'rejected' || r.status === 'cancelled'
        )
        .slice()
        .sort((a, b) => (b.updatedAt?.toMillis?.() ?? 0) - (a.updatedAt?.toMillis?.() ?? 0)),
    [paymentRequests]
  );

  const pendingStandardUssdRequests = useMemo(() => {
    const legacyIds = new Set(paymentRequests.map((r) => r.id).filter(Boolean));
    return standardPaymentRequests
      .filter((s) => {
        const sid = s.requestId || s.id || '';
        if (!sid || legacyIds.has(sid)) return false;
        return (
          s.source === 'allymember_ussd' &&
          s.status !== 'confirmed' &&
          s.status !== 'cancelled'
        );
      })
      .slice()
      .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
  }, [paymentRequests, standardPaymentRequests]);

  const isDuplicateMpesaCode = (code: string) => {
    const clean = code.trim().toUpperCase();
    if (!clean) return false;
    return (
      contributions.some(
        (c) => c.status === 'posted' && (c.referenceCode || '').trim().toUpperCase() === clean
      ) ||
      transactions.some(
        (t) => t.status === 'posted' && (t.referenceNumber || '').trim().toUpperCase() === clean
      )
    );
  };

  const handleMatchSmsForPaymentRequest = (req: PaymentRequestRecord) => {
    if (!req.id) return;
    const raw = (payReqSmsDrafts[req.id] || '').trim();
    if (!raw) return;
    const parsed = parseMpesaSms(raw, approvedMembersWithMpesa);
    if (!parsed.ok || !parsed.code) {
      setPayReqSmsNotes((prev) => ({
        ...prev,
        [req.id!]: 'Could not detect an M-Pesa reference code in that message.',
      }));
      return;
    }
    setPayReqCodeDrafts((prev) => ({ ...prev, [req.id!]: parsed.code }));
    if (parsed.txDate) {
      setPayReqDateDrafts((prev) => ({ ...prev, [req.id!]: parsed.txDate! }));
    }
    const amtMismatch =
      parsed.amountKes && Math.round(parsed.amountKes) !== Math.round(req.amountKes);
    setPayReqSmsNotes((prev) => ({
      ...prev,
      [req.id!]: amtMismatch
        ? `Matched ref ${parsed.code} (${formatKes(parsed.amountKes!)}), but SMS amount differs from requested ${formatKes(req.amountKes)}. Confirm carefully before posting.`
        : `Matched ref ${parsed.code}${parsed.amountKes ? ` (${formatKes(parsed.amountKes)})` : ''}${parsed.senderName ? ` from ${parsed.senderName}` : ''}. Ready to verify.`,
    }));
  };

  const handleMarkPayReqUnderReview = async (req: PaymentRequestRecord) => {
    if (!req.id) return;
    setPayReqMsg('');
    setPayReqErr('');
    setPayReqBusyId(req.id);
    try {
      await markPaymentRequestUnderReview(req.id);
      setPayReqMsg(`Marked ${req.memberName}'s ${formatKes(req.amountKes)} request as Under Review.`);
    } catch (err) {
      setPayReqErr(err instanceof Error ? err.message : 'Unable to mark request under review.');
    } finally {
      setPayReqBusyId('');
    }
  };

  const handleVerifyAndPostStandardUssd = async (stdReq: StandardPaymentRequestRecord) => {
    const reqId = stdReq.requestId || stdReq.id;
    if (!reqId) return;
    setPayReqMsg('');
    setPayReqErr('');
    const code = (payReqCodeDrafts[reqId] ?? stdReq.mpesaCode ?? '').trim().toUpperCase();
    const payDate = payReqDateDrafts[reqId] || getTodayNairobiIso();

    let targetLoan: LoanRecord | null = null;
    if (
      stdReq.category === 'Full Loan Repayment' ||
      stdReq.category === 'Partial Loan Repayment'
    ) {
      const memberActiveLoans = loans.filter(
        (l) => l.memberUid === stdReq.memberId && (l.status === 'disbursed' || l.status === 'overdue')
      );
      const chosenLoanId =
        payReqLoanIds[reqId] || stdReq.relatedEntityId || memberActiveLoans[0]?.id || '';
      targetLoan = memberActiveLoans.find((l) => l.id === chosenLoanId) || null;
      if (!targetLoan) {
        setPayReqErr(
          `No active disbursed/overdue loan found for ${stdReq.memberName} to apply this repayment.`
        );
        return;
      }
    }

    setPayReqBusyId(reqId);
    try {
      const res = await verifyAndPostStandardPaymentRequest({
        request: stdReq,
        mpesaCode: code,
        paymentDate: payDate,
        groupConfig,
        existingContributions: contributions,
        existingTransactions: transactions,
        existingPaymentRequests: paymentRequests,
        loan: targetLoan,
        existingRepayments: repayments,
        directory: approvedMembers,
        actor: currentUser,
      });
      setPayReqMsg(
        `Verified & posted ${stdReq.memberName}'s AllyMember USSD ${stdReq.category} of ${formatKes(stdReq.amount)} (M-Pesa ${res.mpesaCode} · Receipt ${res.postedEntityId}).`
      );
    } catch (err) {
      setPayReqErr(err instanceof Error ? err.message : 'Unable to verify USSD payment request.');
    } finally {
      setPayReqBusyId('');
    }
  };

  const handleRejectPayReq = async (req: PaymentRequestRecord) => {
    if (!req.id) return;
    setPayReqMsg('');
    setPayReqErr('');
    const reason = (payReqRejectDrafts[req.id] || '').trim();
    if (reason.length < 2) {
      setPayReqErr('Enter a short rejection reason for the member before rejecting.');
      return;
    }
    setPayReqBusyId(req.id);
    try {
      await rejectPaymentRequest({ request: req, reason, actor: currentUser });
      setPayReqRejectDrafts((prev) => ({ ...prev, [req.id!]: '' }));
      setPayReqMsg(`Rejected ${req.memberName}'s payment request. Nothing was posted to the ledger.`);
    } catch (err) {
      setPayReqErr(err instanceof Error ? err.message : 'Unable to reject payment request.');
    } finally {
      setPayReqBusyId('');
    }
  };

  const handleVerifyAndPostPayReq = async (req: PaymentRequestRecord) => {
    if (!req.id) return;
    setPayReqMsg('');
    setPayReqErr('');
    const code = (payReqCodeDrafts[req.id] ?? req.mpesaCode ?? '').trim().toUpperCase();
    const payDate = payReqDateDrafts[req.id] || getTodayNairobiIso();

    let targetLoan: LoanRecord | null = null;
    let principalPortionKes: number | undefined;
    let interestPortionKes: number | undefined;

    if (req.category === 'loan_repayment') {
      const memberActiveLoans = loans.filter(
        (l) => l.memberUid === req.memberUid && (l.status === 'disbursed' || l.status === 'overdue')
      );
      const chosenLoanId =
        payReqLoanIds[req.id] || req.relatedEntityId || memberActiveLoans[0]?.id || '';
      targetLoan = memberActiveLoans.find((l) => l.id === chosenLoanId) || null;
      if (!targetLoan) {
        setPayReqErr(
          `No active disbursed/overdue loan found for ${req.memberName} to apply this repayment.`
        );
        return;
      }
      const pVal = payReqPrincipalDrafts[req.id];
      const iVal = payReqInterestDrafts[req.id];
      if (pVal !== undefined || iVal !== undefined) {
        principalPortionKes = Number(pVal) || 0;
        interestPortionKes = Number(iVal) || 0;
        if (principalPortionKes + interestPortionKes !== req.amountKes) {
          setPayReqErr(
            `Principal (${formatKes(principalPortionKes)}) + Interest (${formatKes(interestPortionKes)}) must equal ${formatKes(req.amountKes)}.`
          );
          return;
        }
      }
    }

    setPayReqBusyId(req.id);
    try {
      const res = await verifyAndPostPaymentRequest({
        request: req,
        mpesaCode: code,
        paymentDate: payDate,
        groupConfig,
        existingContributions: contributions,
        existingTransactions: transactions,
        existingPaymentRequests: paymentRequests,
        loan: targetLoan,
        existingRepayments: repayments,
        directory: approvedMembers,
        principalPortionKes,
        interestPortionKes,
        otherFundCategory:
          payReqOtherFundDrafts[req.id] ||
          (/\[Target:\s*Group Growth Fund\]|group\s+growth/i.test(req.notes || '')
            ? 'group_growth'
            : 'individual_savings'),
        actor: currentUser,
      });
      setPayReqMsg(
        `Verified & posted ${req.memberName}'s ${req.category.replace(/_/g, ' ')} payment of ${formatKes(req.amountKes)} (M-Pesa ${res.mpesaCode} · Ref/Receipt ${res.postedEntityId}).`
      );
    } catch (err) {
      setPayReqErr(err instanceof Error ? err.message : 'Unable to verify and post payment request.');
    } finally {
      setPayReqBusyId('');
    }
  };

  const openTreasurerSubmissions = useMemo(
    () =>
      treasurerSubmissions.filter(
        (s) =>
          s.processingStatus === 'pending_review' ||
          s.processingStatus === 'auto_eligible' ||
          s.processingStatus === 'duplicate_blocked'
      ),
    [treasurerSubmissions]
  );

  const visibleTreasurerSubmissions = useMemo(() => {
    if (subFilter === 'resolved') {
      return treasurerSubmissions.filter(
        (s) => s.processingStatus === 'verified' || s.processingStatus === 'rejected'
      );
    }
    if (subFilter === 'auto_posted') {
      return treasurerSubmissions.filter(
        (s) => s.processingStatus === 'verified'
      );
    }
    if (subFilter === 'open') return openTreasurerSubmissions;
    return openTreasurerSubmissions.filter((s) => s.matchingResult === subFilter);
  }, [treasurerSubmissions, openTreasurerSubmissions, subFilter]);

  const officialTreasurerPhoneResolved = useMemo(
    () =>
      resolveOfficialTreasurerPhone(
        paymentConfig?.treasurerPhoneNumber || officialContacts?.treasurerPhone
      ),
    [officialContacts?.treasurerPhone, paymentConfig?.treasurerPhoneNumber]
  );

  const autoReconcilableSubmissions = useMemo(() => {
    const candidates = openTreasurerSubmissions.filter(
      (s) =>
        s.id &&
        (s.processingStatus === 'auto_eligible' || s.processingStatus === 'pending_review')
    );
    const memberProfiles = approvedMembers.map((d) => ({
      uid: d.uid,
      displayName: d.displayName,
      phone: memberPhonesByUid[d.uid] || '',
      mpesaName: d.mpesaName || '',
      aliases: d.aliases || [],
    }));
    return candidates.filter((sub) => {
      const decision = evaluateAutoReconcilableSubmission({
        submission: sub,
        members: memberProfiles,
        pendingRequests: paymentRequests,
        groupConfig,
        officialTreasurerPhone: officialTreasurerPhoneResolved,
        existingContributions: contributions,
        existingTransactions: transactions,
        existingPaymentRequests: paymentRequests,
        attendanceRecords,
      });
      return decision.eligible && decision.allocationAccount;
    });
  }, [
    openTreasurerSubmissions,
    approvedMembers,
    memberPhonesByUid,
    paymentRequests,
    groupConfig,
    officialTreasurerPhoneResolved,
    contributions,
    transactions,
    attendanceRecords,
  ]);

  const handleAutoReconcileAllMatched = async () => {
    if (autoReconcilableSubmissions.length === 0) return;
    setSubErr('');
    setSubMsg('');
    setAutoReconcileAllBusy(true);

    const memberProfiles = approvedMembers.map((d) => ({
      uid: d.uid,
      displayName: d.displayName,
      phone: memberPhonesByUid[d.uid] || '',
      mpesaName: d.mpesaName || '',
      aliases: d.aliases || [],
    }));

    let successCount = 0;
    const errors: string[] = [];

    for (const sub of autoReconcilableSubmissions) {
      if (!sub.id) continue;
      const decision = evaluateAutoReconcilableSubmission({
        submission: sub,
        members: memberProfiles,
        pendingRequests: paymentRequests,
        groupConfig,
        officialTreasurerPhone: officialTreasurerPhoneResolved,
        existingContributions: contributions,
        existingTransactions: transactions,
        existingPaymentRequests: paymentRequests,
        attendanceRecords,
      });
      if (!decision.eligible || !decision.allocationAccount) continue;

      try {
        const targetLoan =
          decision.allocationAccount === 'loan_repayment'
            ? loans.find(
                (l) =>
                  l.memberUid === decision.memberUid &&
                  (l.status === 'disbursed' || l.status === 'overdue')
              ) || null
            : null;

        await verifyAndPostTreasurerSubmissionDirect({
          submission: sub,
          allocationAccount: decision.allocationAccount,
          memberUid: decision.memberUid,
          memberName: decision.memberName,
          groupConfig,
          existingContributions: contributions,
          existingTransactions: transactions,
          existingPaymentRequests: paymentRequests,
          linkedPaymentRequest: decision.linkedRequest,
          loan: targetLoan,
          existingRepayments: repayments,
          directory: approvedMembers,
          notes: `Auto-reconciled from Allies Treasurer (${sub.mpesaCode})`,
          actor: currentUser,
        });
        successCount += 1;
      } catch (err) {
        errors.push(`${sub.mpesaCode}: ${err instanceof Error ? err.message : 'failed'}`);
      }
    }

    setAutoReconcileAllBusy(false);
    if (successCount > 0) {
      setSubMsg(
        `Auto-reconciled and posted ${successCount} M-Pesa transaction${
          successCount > 1 ? 's' : ''
        } directly to ledger and member dashboards!`
      );
    }
    if (errors.length > 0) {
      setSubErr(`Could not post ${errors.length} item(s): ${errors.slice(0, 2).join('; ')}`);
    }
  };

  const handleQueueSmsForTreasurerMatch = async () => {
    setSubErr('');
    setSubMsg('');
    if (!isOnline) {
      setSubErr('Reconnect to internet before saving a transaction candidate to the queue.');
      return;
    }
    const parsed = parseMpesaSms(smsInput, approvedMembersWithMpesa);
    if (!parsed.ok || !parsed.code || !parsed.amountKes) {
      setSubErr('Paste a valid M-Pesa confirmation SMS with a transaction code and KSh amount first.');
      return;
    }
    const evaluation = matchTransactionToPaymentRequests({
      candidate: {
        mpesaCode: parsed.code,
        amountKes: parsed.amountKes,
        senderName: parsed.senderName || undefined,
        senderPhone: parsed.senderPhone || undefined,
        txDate: parsed.txDate || undefined,
        txTime: parsed.txTime || undefined,
        direction: parsed.direction,
      },
      pendingRequests: pendingPaymentRequests,
      members: approvedMembersWithMpesa.map((m) => ({
        uid: m.uid,
        displayName: m.displayName,
        mpesaName: m.mpesaName,
        memberCode: m.memberCode,
      })),
      officialTreasurerPhone: resolveOfficialTreasurerPhone(officialContacts?.treasurerPhone),
      existingContributions: contributions,
      existingTransactions: transactions,
      existingPaymentRequests: paymentRequests,
    });
    setSubBusyId('sms_queue');
    try {
      const submissionStatus =
        evaluation.processingStatus === 'verified' || evaluation.processingStatus === 'rejected'
          ? 'pending_review'
          : evaluation.processingStatus;
      await submitTreasurerSubmission({
        mpesaCode: parsed.code,
        senderName: parsed.senderName || '',
        senderPhone: parsed.senderPhone || '',
        amountKes: parsed.amountKes,
        recipientPhone: resolveOfficialTreasurerPhone(officialContacts?.treasurerPhone),
        recipientName: officialContacts?.treasurerName || 'Official Treasurer',
        txDate: parsed.txDate || getTodayNairobiIso(),
        txTime: parsed.txTime || '',
        rawSummary: smsInput.trim().slice(0, 300),
        matchedRequestId: evaluation.matchedRequestId,
        matchedMemberUid: evaluation.matchedMemberUid,
        matchedMemberName: evaluation.matchedMemberName,
        matchingResult: evaluation.matchingResult,
        matchingConfidence: evaluation.confidence,
        matchingExplanation: evaluation.explanation,
        candidateRequestIds: evaluation.candidateRequestIds,
        processingStatus: submissionStatus,
        sourceApp: 'website_sms_import',
        actor: currentUser,
        groupConfig,
      });
      setSmsInput('');
      setSubMsg(
        `Queued ${parsed.code} (${formatKes(parsed.amountKes)}) → ${evaluation.matchingResult.replace(/_/g, ' ')} (${evaluation.confidence}%).`
      );
    } catch (err) {
      setSubErr(err instanceof Error ? err.message : 'Unable to queue M-Pesa SMS candidate.');
    } finally {
      setSubBusyId('');
    }
  };

  const handlePairTreasurerSubmission = async (sub: TreasurerSubmissionRecord) => {
    if (!sub.id) return;
    setSubErr('');
    setSubMsg('');
    const chosenId = subPairRequestIds[sub.id] || sub.matchedRequestId || '';
    const targetReq = pendingPaymentRequests.find((r) => r.id === chosenId);
    if (!targetReq) {
      setSubErr('Select a pending member payment request to pair with this M-Pesa transaction.');
      return;
    }
    setSubBusyId(sub.id);
    try {
      await pairTreasurerSubmissionToRequest({ submission: sub, request: targetReq });
      setSubMsg(`Paired ${sub.mpesaCode} with ${targetReq.memberName}'s request.`);
    } catch (err) {
      setSubErr(err instanceof Error ? err.message : 'Unable to pair submission.');
    } finally {
      setSubBusyId('');
    }
  };

  const handleVerifySubmissionAndPost = async (sub: TreasurerSubmissionRecord) => {
    if (!sub.id) return;
    setSubErr('');
    setSubMsg('');
    const subId = sub.id;
    const classification = classifyIncomingMpesaAmount(sub.amountKes, groupConfig);
    const chosenReqId = subPairRequestIds[subId] ?? sub.matchedRequestId ?? '';
    const linkedReq = chosenReqId
      ? paymentRequests.find((r) => r.id === chosenReqId) || null
      : null;

    const chosenAllocation =
      subAllocationDrafts[subId] ??
      sub.allocatedCategory ??
      (linkedReq?.category === 'loan_repayment'
        ? 'loan_repayment'
        : linkedReq?.category === 'fine'
          ? Math.round(linkedReq.amountKes) <= (groupConfig.latePenaltyKes || 50)
            ? 'penalty_late'
            : 'penalty_absence'
          : linkedReq?.category === 'contribution'
            ? 'contribution'
            : linkedReq?.category === 'other'
              ? !/\[Target:\s*Individual Savings\]/i.test(linkedReq.notes || '') &&
                /\[Target:\s*Group Growth Fund\]|group\s+growth/i.test(linkedReq.notes || '')
                ? 'group_growth'
                : 'individual_savings'
              : classification.defaultAllocation);

    if (!chosenAllocation) {
      setSubErr(
        `Amount ${formatKes(sub.amountKes)} does not match standard rates (${formatKes(groupConfig.weeklyContributionKes)} / ${formatKes(groupConfig.latePenaltyKes)} / ${formatKes(groupConfig.absencePenaltyKes)}). Select an allocation account before posting.`
      );
      return;
    }

    const chosenMemberUid =
      subMemberDrafts[subId] ?? sub.matchedMemberUid ?? linkedReq?.memberUid ?? '';
    const memberObj = approvedMembers.find((m) => m.uid === chosenMemberUid);
    const chosenMemberName =
      memberObj?.displayName || sub.matchedMemberName || linkedReq?.memberName || '';

    if (!chosenMemberUid || !chosenMemberName) {
      setSubErr(
        `Select the paying approved member for ${sub.mpesaCode} (${formatKes(sub.amountKes)}) before verifying.`
      );
      return;
    }

    let targetLoan: LoanRecord | null = null;
    if (chosenAllocation === 'loan_repayment') {
      const memberActiveLoans = loans.filter(
        (l) =>
          l.memberUid === chosenMemberUid && (l.status === 'disbursed' || l.status === 'overdue')
      );
      const chosenLoanId =
        subLoanDrafts[subId] || linkedReq?.relatedEntityId || memberActiveLoans[0]?.id || '';
      targetLoan = memberActiveLoans.find((l) => l.id === chosenLoanId) || null;
      if (!targetLoan) {
        setSubErr(`No active disbursed/overdue loan found for ${chosenMemberName}.`);
        return;
      }
    }

    setSubBusyId(subId);
    try {
      const res = await verifyAndPostTreasurerSubmissionDirect({
        submission: sub,
        allocationAccount: chosenAllocation,
        memberUid: chosenMemberUid,
        memberName: chosenMemberName,
        groupConfig,
        existingContributions: contributions,
        existingTransactions: transactions,
        existingPaymentRequests: paymentRequests,
        linkedPaymentRequest: linkedReq,
        loan: targetLoan,
        existingRepayments: repayments,
        directory: approvedMembers,
        actor: currentUser,
      });
      setSubMsg(
        `Verified ${sub.mpesaCode} (${formatKes(sub.amountKes)}) for ${chosenMemberName} → Posted to ${chosenAllocation.replace(/_/g, ' ')} (${res.postedEntityId}).`
      );
    } catch (err) {
      setSubErr(err instanceof Error ? err.message : 'Unable to verify and post submission.');
    } finally {
      setSubBusyId('');
    }
  };

  const handleSendSubmissionAlert = async (sub: TreasurerSubmissionRecord) => {
    if (!sub.id) return;
    setSubErr('');
    setSubMsg('');
    const chosenMemberUid = subMemberDrafts[sub.id] ?? sub.matchedMemberUid ?? '';
    const member = approvedMembers.find((m) => m.uid === chosenMemberUid);
    if (!member) {
      setSubErr('Select the member on this row first before sending a 1-tap notification.');
      return;
    }
    setSubBusyId(`alert_${sub.id}`);
    try {
      await createInAppNotification({
        targetUid: member.uid,
        targetRole: 'member',
        senderUid: currentUser.uid,
        senderName: currentUser.displayName,
        category: 'compliance_alert',
        title: `Action Needed: M-Pesa Payment ${sub.mpesaCode} (${formatKes(sub.amountKes)})`,
        message: `Your M-Pesa transfer of ${formatKes(sub.amountKes)} (Ref: ${sub.mpesaCode}) was received as an unclassified/partial amount and is queued for Treasurer allocation. Please reply or clear any remaining balance in the portal.`,
        relatedEntityType: 'contribution',
        relatedEntityId: sub.id,
        dedupeKey: `sub_alert_${sub.id}_${member.uid}`,
      });
      setSubMsg(`Sent 1-tap SAVA notification to ${member.displayName} regarding ${sub.mpesaCode}.`);
    } catch (err) {
      setSubErr(err instanceof Error ? err.message : 'Unable to send notification.');
    } finally {
      setSubBusyId('');
    }
  };

  const handleSendSingleComplianceAlert = async (params: {
    member: DirectoryMember;
    missingWeeklyKes: number;
    unpaidPenaltyKes: number;
  }) => {
    setComplianceAlertMsg('');
    setComplianceAlertBusyUid(params.member.uid);
    try {
      await sendComplianceAlertNotification({
        memberUid: params.member.uid,
        memberName: params.member.displayName,
        periodLabel: `${complianceAnalysis.from} to ${complianceAnalysis.to}`,
        missingWeeklyKes: params.missingWeeklyKes,
        unpaidPenaltyKes: params.unpaidPenaltyKes,
        actor: currentUser,
        dedupeSuffix: `${complianceAnalysis.from}_${complianceAnalysis.to}_${getTodayNairobiIso()}`,
      });
      setComplianceAlertMsg(
        `Sent SAVA compliance payment alert to ${params.member.displayName}.`
      );
    } catch (err) {
      setComplianceAlertMsg(
        err instanceof Error ? err.message : 'Unable to send SAVA compliance alert.'
      );
    } finally {
      setComplianceAlertBusyUid('');
    }
  };

  const handleSendBulkComplianceAlerts = async () => {
    const defaulters = complianceAnalysis.rows.filter((r) => r.totalArrearsKes > 0);
    if (defaulters.length === 0) {
      setComplianceAlertMsg('All members are compliant for the selected date range.');
      return;
    }
    setComplianceAlertMsg('');
    setComplianceAlertBusyUid('BULK');
    let sent = 0;
    try {
      for (const row of defaulters) {
        await sendComplianceAlertNotification({
          memberUid: row.member.uid,
          memberName: row.member.displayName,
          periodLabel: `${complianceAnalysis.from} to ${complianceAnalysis.to}`,
          missingWeeklyKes: row.missingContributionKes,
          unpaidPenaltyKes: row.unpaidPenaltyKes,
          actor: currentUser,
          dedupeSuffix: `${complianceAnalysis.from}_${complianceAnalysis.to}_${getTodayNairobiIso()}`,
        });
        sent++;
      }
      setComplianceAlertMsg(
        `Sent automated SAVA payment reminders to ${sent} member(s) with unpaid weekly contributions or confirmed penalties.`
      );
    } catch (err) {
      setComplianceAlertMsg(
        err instanceof Error ? err.message : 'Some alerts failed to send.'
      );
    } finally {
      setComplianceAlertBusyUid('');
    }
  };

  const handleRejectSubmission = async (sub: TreasurerSubmissionRecord) => {
    if (!sub.id) return;
    setSubErr('');
    setSubMsg('');
    const reason = (subRejectDrafts[sub.id] || '').trim();
    if (reason.length < 2) {
      setSubErr('Enter a short rejection reason before rejecting this M-Pesa submission.');
      return;
    }
    setSubBusyId(sub.id);
    try {
      await rejectTreasurerSubmission({
        submission: sub,
        reason,
        processingStatus:
          sub.matchingResult === 'duplicate_reference' ? 'duplicate_blocked' : 'rejected',
        actor: currentUser,
      });
      setSubRejectDrafts((prev) => ({ ...prev, [sub.id!]: '' }));
      setSubMsg(`Closed M-Pesa submission ${sub.mpesaCode} (${reason}).`);
    } catch (err) {
      setSubErr(err instanceof Error ? err.message : 'Unable to reject M-Pesa submission.');
    } finally {
      setSubBusyId('');
    }
  };

  const handleScreenMultiSmsBatch = () => {
    setBatchResultMsg('');
    setBatchErrMsg('');
    setSmsInfo('');
    const entries = parseMultipleMpesaSms({
      rawBatchText: smsInput,
      members: approvedMembersWithMpesa,
      existingContributions: contributions,
      existingTransactions: transactions,
      expectedWeeklyKes: groupConfig.weeklyContributionKes,
    });
    if (entries.length === 0) {
      setBatchErrMsg('Paste at least one M-Pesa confirmation SMS to screen.');
      setBatchEntries([]);
      return;
    }
    setBatchEntries(entries);
    setSmsInfo(
      `Screened ${entries.length} M-Pesa SMS message(s). Queue valid incoming confirmations into Allies Treasurer Detection Queue below.`
    );
  };

  const handleQueueBatchToSubmissions = async () => {
    setBatchErrMsg('');
    setBatchResultMsg('');
    if (!isOnline) {
      setBatchErrMsg('Reconnect to the internet before queueing M-Pesa submissions.');
      return;
    }
    const toQueue = batchEntries.filter(
      (e) =>
        e.includeForPost &&
        e.amountKes &&
        e.amountKes > 0 &&
        e.code &&
        !e.flags.includes('DUPLICATE TRANSACTION CODE') &&
        e.direction !== 'sent'
    );
    if (toQueue.length === 0) {
      setBatchErrMsg('No valid non-duplicate incoming SMS rows selected to queue.');
      return;
    }
    setBatchBusy(true);
    let queued = 0;
    try {
      for (const row of toQueue) {
        const evalRes = matchTransactionToPaymentRequests({
          candidate: {
            mpesaCode: row.code,
            amountKes: row.amountKes!,
            senderName: row.senderName || undefined,
            senderPhone: row.senderPhone || undefined,
            txDate: row.txDate || undefined,
            txTime: row.txTime || undefined,
            direction: row.direction,
          },
          pendingRequests: pendingPaymentRequests,
          members: approvedMembersWithMpesa.map((m) => ({
            uid: m.uid,
            displayName: m.displayName,
            mpesaName: m.mpesaName,
            memberCode: m.memberCode,
          })),
          officialTreasurerPhone: resolveOfficialTreasurerPhone(officialContacts?.treasurerPhone),
          existingContributions: contributions,
          existingTransactions: transactions,
          existingPaymentRequests: paymentRequests,
        });
        const chosenUid = row.selectedMemberUid || evalRes.matchedMemberUid;
        const chosenMember = approvedMembers.find((m) => m.uid === chosenUid);
        const status =
          evalRes.processingStatus === 'verified' || evalRes.processingStatus === 'rejected'
            ? 'pending_review'
            : evalRes.processingStatus;

        await submitTreasurerSubmission({
          mpesaCode: row.code,
          senderName: row.senderName || '',
          senderPhone: row.senderPhone || '',
          amountKes: row.amountKes!,
          recipientPhone: resolveOfficialTreasurerPhone(officialContacts?.treasurerPhone),
          recipientName: officialContacts?.treasurerName || 'Official Treasurer',
          txDate: row.txDate || getTodayNairobiIso(),
          txTime: row.txTime || '',
          rawSummary: `SMS Ref ${row.code} · ${row.senderName || 'Sender'} · KSh ${row.amountKes}`,
          groupConfig,
          matchedRequestId: evalRes.matchedRequestId,
          matchedMemberUid: chosenUid,
          matchedMemberName: chosenMember?.displayName || evalRes.matchedMemberName,
          matchingResult: evalRes.matchingResult,
          matchingConfidence: evalRes.confidence,
          matchingExplanation: evalRes.explanation,
          candidateRequestIds: evalRes.candidateRequestIds,
          processingStatus: status,
          sourceApp: 'website_sms_import',
          actor: currentUser,
        });
        queued++;
      }
      setBatchEntries([]);
      setSmsInput('');
      onClearSharedMpesaText?.();
      setBatchResultMsg(
        `Queued ${queued} M-Pesa confirmation(s) into Allies Treasurer Detection Queue with automated amount categorization.`
      );
    } catch (err) {
      setBatchErrMsg(err instanceof Error ? err.message : 'Unable to queue SMS candidates.');
    } finally {
      setBatchBusy(false);
    }
  };

  const handleConfirmReversal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!revTarget || revReason.trim().length < 3) return;
    setRevBusy(true);
    setRevErr('');
    try {
      const linkedContrib = revTarget.receiptNumber
        ? contributions.find(
            (c) => c.receiptNumber === revTarget.receiptNumber && c.status === 'posted'
          )
        : undefined;
      const linkedReceipt = revTarget.receiptNumber
        ? receipts.find(
            (r) => r.receiptNumber === revTarget.receiptNumber && r.status === 'valid'
          )
        : undefined;

      const companionTxs = revTarget.receiptNumber
        ? transactions.filter(
            (t) =>
              t.id !== revTarget.id &&
              t.receiptNumber === revTarget.receiptNumber &&
              t.status === 'posted' &&
              (t.type === 'contribution_savings' || t.type === 'contribution_growth')
          )
        : [];

      await reverseTransaction({
        tx: revTarget,
        companionTxs,
        reason: revReason.trim(),
        actor: currentUser,
        linkedContributionId: linkedContrib?.id,
        linkedReceiptId: linkedReceipt?.id,
      });
      setRevTarget(null);
      setRevReason('');
      setRevErr('');
    } catch (err) {
      setRevErr(err instanceof Error ? err.message : 'Unable to post reversal entry.');
    } finally {
      setRevBusy(false);
    }
  };

  const handleStage1Review = async (
    loan: LoanRecord,
    recommendation: Exclude<TreasurerLoanRecommendation, ''>
  ) => {
    if (!loan.id) return;
    setLoanActionMsg('');
    setLoanActionErr('');
    setLoanBusyId(loan.id);
    try {
      const principalVal = Number(stage1PrincipalDrafts[loan.id] || loan.principalKes);
      const installmentVal = Number(
        stage1InstallmentDrafts[loan.id] || loan.proposedInstallmentKes || 0
      );
      await submitTreasurerLoanReview({
        loan,
        recommendation,
        treasurerNote: stage1Notes[loan.id] || '',
        amendedPrincipalKes: principalVal > 0 ? principalVal : undefined,
        amendedInstallmentKes: installmentVal > 0 ? installmentVal : undefined,
        proposedDueDate: stage1DueDrafts[loan.id] ?? loan.dueDate,
        actor: currentUser,
        directory: approvedMembers,
      });
      setLoanActionMsg(
        recommendation === 'clarification_requested'
          ? `Clarification requested from ${loan.memberName}.`
          : `Stage 1 Treasurer assessment (${recommendation.replace(/_/g, ' ')}) forwarded to Chairperson for ${loan.memberName}.`
      );
    } catch (err) {
      setLoanActionErr(err instanceof Error ? err.message : 'Unable to submit Stage 1 review.');
    } finally {
      setLoanBusyId('');
    }
  };

  const handleDisburse = async (loan: LoanRecord) => {
    if (!loan.id) return;
    setLoanActionMsg('');
    setLoanActionErr('');
    setLoanBusyId(loan.id);
    const disburseDate = disburseDateDrafts[loan.id] || getTodayNairobiIso();
    const referenceCode =
      (disburseRefDrafts[loan.id] || '').trim() ||
      `LN-${loan.id.slice(0, 6).toUpperCase()}`;
    const nextDueDate = disburseNextDueDrafts[loan.id] || loan.nextDueDate || loan.dueDate || disburseDate;
    try {
      const { receiptNumber } = await disburseApprovedLoan({
        loan,
        disburseDate,
        referenceCode,
        nextDueDate,
        groupConfig,
        actor: currentUser,
        directory: approvedMembers,
      });
      setLastDisbursedReceipt({
        receiptNumber,
        loan: { ...loan, nextDueDate },
        disbursedDate: disburseDate,
        disbursedAmountKes: loan.principalKes,
        disbursementRef: referenceCode,
      });
      setLoanActionMsg(
        `Loan for ${loan.memberName} marked Disbursed (Receipt ${receiptNumber}) and posted to ledger.`
      );
    } catch (err) {
      setLoanActionErr(err instanceof Error ? err.message : 'Unable to disburse loan.');
    } finally {
      setLoanBusyId('');
    }
  };

  const handleGenerateClearance = async (
    loan: LoanRecord,
    options?: { isReissue?: boolean; reissueReason?: string }
  ) => {
    if (!loan.id) return;
    setLoanActionMsg('');
    setLoanActionErr('');
    setLoanBusyId(loan.id);
    try {
      const member = approvedMembers.find((m) => m.uid === loan.memberUid);
      const cert = await generateLoanClearanceCertificate({
        loan,
        repayments,
        memberCode: member?.memberCode || 'Verified Member',
        actor: currentUser,
        isReissue: options?.isReissue,
        reissueReason: options?.reissueReason,
        directory: approvedMembers,
      });
      setLoanActionMsg(
        `Official Loan Clearance Certificate ${cert.certificateNumber} issued for ${loan.memberName}.`
      );
      if (options?.isReissue) {
        setReissueReasonDrafts((prev) => ({ ...prev, [loan.id!]: '' }));
      }
    } catch (err) {
      setLoanActionErr(err instanceof Error ? err.message : 'Unable to issue clearance certificate.');
    } finally {
      setLoanBusyId('');
    }
  };

  const handleScanPortfolioAnomalies = async () => {
    setScanMessage('');
    setScanBusy(true);
    try {
      const findings = scanLivePortfolioAnomalies({
        transactions,
        contributions,
        loans,
        repayments,
        receipts,
        existingAlerts: fraudAlerts,
        actor: currentUser,
        groupConfig,
      });
      if (findings.length === 0) {
        setScanMessage(
          'Portfolio screening completed: no new duplicate M-Pesa references, receipt mismatches, or loan balance anomalies detected.'
        );
        return;
      }
      for (const payload of findings) {
        await createFraudAlert({
          payload,
          actor: currentUser,
          dedupeId: `${payload.anomalyType}_${payload.relatedEntityId}_${payload.memberUid}`,
        });
      }
      setScanMessage(
        `Portfolio screening created ${findings.length} new anomaly alert(s) for officer review.`
      );
    } catch (err) {
      setScanMessage(
        err instanceof Error ? err.message : 'Unable to save scanned anomaly alerts (verify Firestore rules).'
      );
    } finally {
      setScanBusy(false);
    }
  };

  const handleResolveAlert = async (alert: FraudAlertRecord) => {
    if (!alert.id) return;
    setAlertBusyId(alert.id);
    setScanMessage('');
    try {
      const nextStatus = alertResolutionStatus[alert.id] || 'UNDER_REVIEW';
      const note = alertResolutionNotes[alert.id] ?? alert.resolutionNote ?? '';
      await resolveFraudAlert({
        alert,
        status: nextStatus,
        resolutionNote: note,
        actor: currentUser,
      });
      setScanMessage(`Updated alert ${alert.alertCode} to ${nextStatus.replace(/_/g, ' ')}.`);
    } catch (err) {
      setScanMessage(err instanceof Error ? err.message : 'Unable to update alert status.');
    } finally {
      setAlertBusyId('');
    }
  };

  const handleQueueSingleSmsCandidate = async () => {
    await handleQueueSmsForTreasurerMatch();
  };

  const buildReportWhatsAppText = () => {
    const scopeLabel =
      memberFilterUid === 'ALL'
        ? 'Entire Group'
        : approvedMembers.find((m) => m.uid === memberFilterUid)?.displayName || 'Member';
    return [
      `*SUCCESS ALLIES — FINANCIAL SUMMARY*`,
      `Scope: ${scopeLabel}`,
      `Period: ${startDate} to ${endDate}`,
      `Individual Savings Pool (${groupConfig.savingsPercentage}%): ${formatKes(report.totalIndividualSavingsPoolKes)}`,
      `Group Growth Fund (${groupConfig.growthPercentage}%): ${formatKes(report.totalGroupGrowthFundKes)}`,
      `M-Shwari Holding (Manual Record): ${formatKes(report.manualMshwariHoldingsKes)}`,
      `Outstanding Loans: ${formatKes(report.totalOutstandingLoansKes)}`,
      `Penalties: ${formatKes(report.totalPenaltyIncomeKes)} · Interest: ${formatKes(report.totalInterestIncomeKes)}`,
      `Prepared by Treasurer: ${currentUser.displayName}`,
    ].join('\n');
  };

  return (
    <div className="space-y-6">
      {/* Executive Treasurer Header */}
      <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
            Treasurer Financial Command Desk · {currentUser.displayName} ({currentUser.memberCode}) ·{' '}
            {weekInfo.weekNumber > 0
              ? `Week ${weekInfo.weekNumber}`
              : `Starts ${weekInfo.weekStartIso}`}
          </div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-[#14231B] dark:text-[#EAF2EC]">
            Group Treasury, Ledger & M-Shwari Control
          </h1>
          <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] max-w-2xl">
            Full operational control over member contributions ({groupConfig.growthPercentage}% Growth /{' '}
            {groupConfig.savingsPercentage}% Savings), M-Shwari holding records, penalties, loan
            disbursements, reversals, and official financial statements.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportMonthlyTreasuryPack}
            className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 min-h-[44px] rounded-lg bg-emerald-800 text-white text-xs font-semibold hover:bg-emerald-900 border border-emerald-600/60 whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-200" />
            Monthly Treasury Pack (PDF)
          </button>
          <button
            type="button"
            onClick={() =>
              exportStatementPdf({
                title: 'GROUP FINANCIAL STATEMENT',
                dateRangeLabel: `${startDate} to ${endDate}`,
                openingBalanceKes: report.openingBalanceKes,
                creditsKes: report.periodCreditsKes,
                debitsKes: report.periodDebitsKes,
                closingBalanceKes: report.closingBalanceKes,
                outstandingLoansKes: report.totalOutstandingLoansKes,
                transactions: report.filteredTransactions,
              })
            }
            className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 min-h-[44px] rounded-lg bg-[#0E6B38] text-white text-xs font-semibold hover:bg-[#0B572D] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Export Group Statement PDF
          </button>
        </div>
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
            <h2 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-emerald-200">
              Daily Cash Desk · Safaricom M-Shwari &amp; M-Pesa Holding
            </h2>
          </div>
          <div className="flex items-center gap-2">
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
                  onClick={() => setSubTab('treasury')}
                  className="text-[10px] bg-amber-500 hover:bg-amber-400 text-amber-950 font-bold px-2 py-0.5 rounded cursor-pointer"
                >
                  Deposit *334#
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
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800/80 rounded-xl p-3.5 flex items-start justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
          <div className="flex items-start gap-2.5">
            <Clock className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <strong>
                {depositReminder.isPostMeetingCadence
                  ? `Tuesday Post-Meeting Action Reminder`
                  : 'Pending M-Pesa Holding'}
                :
              </strong>{' '}
              {depositReminder.message}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSubTab('treasury')}
            className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs whitespace-nowrap cursor-pointer shrink-0"
          >
            Transfer Now (*334#)
          </button>
        </div>
      )}

      {/* Discrepancy Mismatch Alert */}
      {mismatchAlert.hasMismatch && (
        <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800/80 rounded-xl p-3.5 flex items-start justify-between gap-3 text-xs text-rose-900 dark:text-rose-200">
          <div className="flex items-start gap-2.5">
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
            onClick={() => setSubTab('treasury')}
            className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold text-xs whitespace-nowrap cursor-pointer shrink-0"
          >
            Audit Reconciliation
          </button>
        </div>
      )}

      {/* Live 4-Metric Treasury Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4 sm:p-5">
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
            Individual Savings Pool ({groupConfig.savingsPercentage}%)
          </div>
          <div className="font-mono-num text-2xl font-bold text-[#0E6B38] dark:text-[#6EE7A0] mt-1.5">
            {formatKes(treasuryTotals.totalIndividualSavingsPoolKes)}
          </div>
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-1">
            Held across {approvedMembers.length} approved members
          </div>
        </div>

        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4 sm:p-5">
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
            Group Growth Fund ({groupConfig.growthPercentage}%)
          </div>
          <div className="font-mono-num text-2xl font-bold text-[#A56D0A] dark:text-[#FBBF24] mt-1.5">
            {formatKes(treasuryTotals.totalGroupGrowthFundKes)}
          </div>
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-1">
            Penalties + Interest: {formatKes(treasuryTotals.totalPenaltyIncomeKes + treasuryTotals.totalInterestIncomeKes)}
          </div>
        </div>

        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4 sm:p-5">
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">M-Shwari Holding (Manual Record)</div>
          <div className="font-mono-num text-2xl font-bold text-[#14231B] dark:text-[#EAF2EC] mt-1.5">
            {formatKes(treasuryTotals.manualMshwariHoldingsKes)}
          </div>
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-1">
            Expenses recorded: {formatKes(treasuryTotals.totalGroupExpensesKes)}
          </div>
        </div>

        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4 sm:p-5">
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">Outstanding Loans & Queue</div>
          <div className="font-mono-num text-2xl font-bold text-[#14231B] dark:text-[#EAF2EC] mt-1.5">
            {formatKes(treasuryTotals.totalOutstandingLoansKes)}
          </div>
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-1">
            {approvedAwaitingDisbursement.length} approved loan(s) awaiting payout
          </div>
        </div>
      </div>

      {/* Manual Storage Disclaimer */}
      <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 rounded-xl p-4 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
        <div>
          <strong>Ledger Accounting & M-Shwari Verification Notice:</strong> Balances above are
          calculated strictly from posted ledger transactions. M-Shwari storage balances are manually
          recorded by the Treasurer and are not automatically verified against mobile-money APIs.
        </div>
      </div>

      {/* Direct Android Companion App Downloads (Allies Treasurer v1.1.5 & AllyMember v1.3.4) */}
      <CompanionAppsHubCard
        userRole={currentUser.role}
        title="Companion Android Apps (Allies Treasurer & AllyMember)"
      />

      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg w-fit max-w-full overflow-x-auto">
        {(
          [
            [
              'contribute',
              pendingPaymentRequests.length > 0
                ? `Contributions & Payments (${pendingPaymentRequests.length})`
                : 'Weekly Contributions',
            ],
            ['money_flow', 'Money Flow'],
            ['treasury', `Treasury Mgmt (${reversalRequests.filter((r) => r.status === 'PENDING').length})`],
            ['disbursements', `Disbursement Centre (${disbursementItems.filter((i) => i.status === 'PENDING').length})`],
            ['members', `Member Balances (${approvedMembers.length})`],
            ['ledger', `Ledger & Reversals (${transactions.length})`],
            [
              'loans',
              `Loans & SAVA (${stage1Queue.length + approvedAwaitingDisbursement.length + clearancePendingLoans.length})`,
            ],
            ['alerts', `Alerts (${openAlertsCount})`],
            ['delivery_logs', `Delivery Logs (${notificationDeliveryLogs.length})`],
            ['reports', 'Statements & Reports'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setSubTab(k)}
            className={`px-3.5 py-2 min-h-[44px] rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === k
                ? 'bg-white dark:bg-[#1E3125] text-[#14231B] dark:text-[#EAF2EC] shadow-xs'
                : 'text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#14231B] dark:hover:text-[#EAF2EC]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {subTab === 'contribute' && (
        <div className="space-y-6">
          {/* Live Weekly Contributions & Penalty Analytics Strip */}
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                  <Landmark className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                  {currentWeekInfo.weekNumber > 0
                    ? `Week ${currentWeekInfo.weekNumber} Contributions & Penalty Live Monitor (${currentWeekInfo.weekMonday})`
                    : `Contributions & Penalty Live Monitor (Starts ${currentWeekInfo.weekMonday})`}
                </h2>
                <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                  Target {formatKes(groupConfig.weeklyContributionKes)} per member · Auto-split: {groupConfig.growthPercentage}% Group Growth / {groupConfig.savingsPercentage}% Individual Savings
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 p-1 bg-[#F3F6F3] dark:bg-[#132018] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs">
                <button
                  type="button"
                  onClick={() => setWeeklyAnalyticsView('all')}
                  className={`px-2.5 py-1 min-h-[30px] rounded-md font-semibold cursor-pointer ${
                    weeklyAnalyticsView === 'all'
                      ? 'bg-white dark:bg-[#1E3125] text-[#14231B] dark:text-[#EAF2EC] shadow-xs'
                      : 'text-[#4B5E52] dark:text-[#9DB0A2]'
                  }`}
                >
                  All ({approvedMembers.length})
                </button>
                <button
                  type="button"
                  onClick={() => setWeeklyAnalyticsView('paid')}
                  className={`px-2.5 py-1 min-h-[30px] rounded-md font-semibold cursor-pointer ${
                    weeklyAnalyticsView === 'paid'
                      ? 'bg-[#0E6B38] text-white shadow-xs'
                      : 'text-[#0E6B38] dark:text-[#6EE7A0]'
                  }`}
                >
                  Paid ({currentWeekInfo.paidMembers.length})
                </button>
                <button
                  type="button"
                  onClick={() => setWeeklyAnalyticsView('not_paid')}
                  className={`px-2.5 py-1 min-h-[30px] rounded-md font-semibold cursor-pointer ${
                    weeklyAnalyticsView === 'not_paid'
                      ? 'bg-[#A56D0A] text-white shadow-xs'
                      : 'text-[#A56D0A] dark:text-[#FBBF24]'
                  }`}
                >
                  Not Paid ({currentWeekInfo.notPaidMembers.length})
                </button>
                <button
                  type="button"
                  onClick={() => setWeeklyAnalyticsView('penalties')}
                  className={`px-2.5 py-1 min-h-[30px] rounded-md font-semibold cursor-pointer ${
                    weeklyAnalyticsView === 'penalties'
                      ? 'bg-red-700 text-white shadow-xs'
                      : 'text-red-700 dark:text-red-400'
                  }`}
                >
                  Unpaid Penalties ({currentWeekInfo.membersWithUnpaidPenalties.length})
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="p-3.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018]">
                <div className="text-[11px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2] uppercase tracking-wider">
                  Paid vs. Not Paid
                </div>
                <div className="font-mono-num text-xl font-bold text-[#14231B] dark:text-[#EAF2EC] mt-1">
                  {currentWeekInfo.paidMembers.length} / {approvedMembers.length}
                </div>
                <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                  {currentWeekInfo.notPaidMembers.length} pending KSh {groupConfig.weeklyContributionKes}
                </div>
              </div>

              <div className="p-3.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018]">
                <div className="text-[11px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2] uppercase tracking-wider">
                  This Week Collected
                </div>
                <div className="font-mono-num text-xl font-bold text-[#0E6B38] dark:text-[#6EE7A0] mt-1">
                  {formatKes(currentWeekInfo.totalCollectedKes)}
                </div>
                <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                  Total confirmed this week
                </div>
              </div>

              <div className="p-3.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018]">
                <div className="text-[11px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2] uppercase tracking-wider">
                  25% Group Growth
                </div>
                <div className="font-mono-num text-xl font-bold text-[#14231B] dark:text-[#EAF2EC] mt-1">
                  {formatKes(currentWeekInfo.growthKes)}
                </div>
                <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                  Group asset building
                </div>
              </div>

              <div className="p-3.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018]">
                <div className="text-[11px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2] uppercase tracking-wider">
                  75% Individual Savings
                </div>
                <div className="font-mono-num text-xl font-bold text-[#0E6B38] dark:text-[#6EE7A0] mt-1">
                  {formatKes(currentWeekInfo.savingsKes)}
                </div>
                <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                  Credited to member savings
                </div>
              </div>

              <div className="p-3.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018]">
                <div className="text-[11px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2] uppercase tracking-wider">
                  Penalties Status
                </div>
                <div className="font-mono-num text-xl font-bold text-[#A56D0A] dark:text-[#FBBF24] mt-1">
                  {formatKes(currentWeekInfo.penaltiesCollectedKes)}
                </div>
                <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                  {currentWeekInfo.membersWithUnpaidPenalties.length > 0
                    ? `${formatKes(currentWeekInfo.totalUnpaidPenaltiesKes)} unpaid (${currentWeekInfo.membersWithUnpaidPenalties.length} members)`
                    : 'All cleared'}
                </div>
              </div>
            </div>

            {/* Filtered view list */}
            {weeklyAnalyticsView === 'paid' && (
              <div className="pt-2 border-t border-[#DCE5DC] dark:border-[#2A3D30] space-y-2">
                <div className="text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                  {currentWeekInfo.weekNumber > 0
                    ? `Members Who Paid Week ${currentWeekInfo.weekNumber}`
                    : 'Members With Advance Payments'}{' '}
                  ({currentWeekInfo.paidMembers.length})
                </div>
                {currentWeekInfo.paidMembers.length === 0 ? (
                  <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] italic">No members have paid yet this week.</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 text-xs">
                    {currentWeekInfo.paidMembers.map(({ member, amountKes, date }) => (
                      <div
                        key={member.uid}
                        className="p-2.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20 flex items-center justify-between"
                      >
                        <div>
                          <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">{member.displayName}</div>
                          <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">{member.memberCode} · {date}</div>
                        </div>
                        <span className="font-mono-num font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
                          {formatKes(amountKes)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {weeklyAnalyticsView === 'not_paid' && (
              <div className="pt-2 border-t border-[#DCE5DC] dark:border-[#2A3D30] space-y-2">
                <div className="text-xs font-semibold text-[#A56D0A] dark:text-[#FBBF24]">
                  {currentWeekInfo.weekNumber > 0
                    ? `Members Pending Week ${currentWeekInfo.weekNumber} Contribution`
                    : `Members Scheduled for Launch (${currentWeekInfo.weekMonday})`}{' '}
                  ({currentWeekInfo.notPaidMembers.length})
                </div>
                {currentWeekInfo.notPaidMembers.length === 0 ? (
                  <p className="text-xs text-[#0E6B38] dark:text-[#6EE7A0] italic">All members have paid for this week!</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 text-xs">
                    {currentWeekInfo.notPaidMembers.map((member) => (
                      <div
                        key={member.uid}
                        className="p-2.5 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/20 flex items-center justify-between"
                      >
                        <div>
                          <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">{member.displayName}</div>
                          <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">{member.memberCode}</div>
                        </div>
                        <span className="font-mono-num text-[11px] font-semibold text-[#A56D0A] dark:text-[#FBBF24]">
                          Target: {formatKes(groupConfig.weeklyContributionKes)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {weeklyAnalyticsView === 'penalties' && (
              <div className="pt-2 border-t border-[#DCE5DC] dark:border-[#2A3D30] space-y-2">
                <div className="text-xs font-semibold text-red-700 dark:text-red-400">
                  Members with Unpaid Attendance Penalties ({currentWeekInfo.membersWithUnpaidPenalties.length})
                </div>
                {currentWeekInfo.membersWithUnpaidPenalties.length === 0 ? (
                  <p className="text-xs text-[#0E6B38] dark:text-[#6EE7A0] italic">All attendance penalties are paid and cleared!</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 text-xs">
                    {currentWeekInfo.membersWithUnpaidPenalties.map(({ member, owedKes, unpaidCount }) => (
                      <div
                        key={member.uid}
                        className="p-2.5 rounded-lg border border-red-200 dark:border-red-800 bg-red-50/50 dark:bg-red-950/20 flex items-center justify-between"
                      >
                        <div>
                          <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">{member.displayName}</div>
                          <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                            {member.memberCode} · {unpaidCount} unpaid penalty(ies)
                          </div>
                        </div>
                        <span className="font-mono-num font-bold text-red-700 dark:text-red-400">
                          Owed: {formatKes(owedKes)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            {/* 1-Tap Treasurer WhatsApp Paid & Unpaid Standings Publisher */}
            <div className="pt-3 border-t border-[#DCE5DC] dark:border-[#2A3D30] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                  Share Paid &amp; Unpaid List to WhatsApp (Threshold KES):
                </span>
                <input
                  type="number"
                  min={1}
                  value={shareThresholdKes}
                  onChange={(e) => setShareThresholdKes(e.target.value)}
                  aria-label="Paid threshold amount in KES"
                  className="w-24 px-2.5 py-1.5 min-h-[36px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-[#14231B] dark:text-[#EAF2EC] font-mono-num text-xs font-semibold"
                />
                <span className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                  Paid ≥ {formatKes(customPaymentShareData.threshold)}:{' '}
                  <strong className="text-[#0E6B38] dark:text-[#6EE7A0]">
                    {customPaymentShareData.paidList.length}
                  </strong>{' '}
                  · Not Paid:{' '}
                  <strong className="text-[#A56D0A] dark:text-[#FBBF24]">
                    {customPaymentShareData.unpaidList.length}
                  </strong>
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={getWhatsAppShareUrl(customPaymentShareData.whatsAppText)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  Share Paid/Unpaid on WhatsApp
                </a>
                <a
                  href={OFFICIAL_WHATSAPP_GROUP_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => {
                    void navigator.clipboard
                      ?.writeText(customPaymentShareData.whatsAppText)
                      .then(() => {
                        setShareCopyConfirm('Copied Paid & Unpaid list! Paste in WhatsApp Group.');
                        window.setTimeout(() => setShareCopyConfirm(''), 4000);
                      })
                      .catch(() => {});
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-lg border border-[#0E6B38] dark:border-[#6EE7A0] text-[#0E6B38] dark:text-[#6EE7A0] text-xs font-semibold hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
                >
                  <Copy className="w-3.5 h-3.5" />
                  {shareCopyConfirm ? 'Copied! Group Opened' : 'Copy & Open WhatsApp Group'}
                </a>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard
                      ?.writeText(customPaymentShareData.whatsAppText)
                      .then(() => {
                        setShareCopyConfirm('Copied formatted Paid & Unpaid summary.');
                        window.setTimeout(() => setShareCopyConfirm(''), 3500);
                      })
                      .catch(() => {});
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copy List
                </button>
              </div>
            </div>
            {shareCopyConfirm && (
              <div className="text-[11px] font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                {shareCopyConfirm}
              </div>
            )}
          </div>

          {/* Member Payment Requests Verification Queue */}
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                  <Smartphone className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                  Member Payment Requests ({pendingPaymentRequests.length} Pending)
                </h2>
                <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                  Match incoming M-Pesa confirmations or member-submitted codes below. Ledger balances
                  and official receipts update only after you click Verify &amp; Post to Ledger.
                </p>
              </div>
              {resolvedPaymentRequests.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowResolvedPayReqs((v) => !v)}
                  className="px-3 py-1.5 min-h-[36px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold text-[#4B5E52] dark:text-[#9DB0A2] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] self-start sm:self-auto cursor-pointer"
                >
                  {showResolvedPayReqs
                    ? 'Hide History'
                    : `Show Resolved (${resolvedPaymentRequests.length})`}
                </button>
              )}
            </div>

            {payReqErr && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-800 dark:text-red-200">
                {payReqErr}
              </div>
            )}
            {payReqMsg && (
              <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{payReqMsg}</span>
              </div>
            )}

            {pendingStandardUssdRequests.length > 0 && (
              <div className="space-y-2.5">
                <div className="text-xs font-bold text-[#0E6B38] dark:text-[#6EE7A0] flex items-center gap-1.5">
                  <Smartphone className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    AllyMember Simulated USSD Requests (*254*26# / #2026# · {pendingStandardUssdRequests.length} Pending SMS Verification)
                  </span>
                </div>
                {pendingStandardUssdRequests.map((stdReq) => {
                  const reqId = stdReq.requestId || stdReq.id || '';
                  const draftCode = payReqCodeDrafts[reqId] ?? stdReq.mpesaCode ?? '';
                  const draftDate = payReqDateDrafts[reqId] || getTodayNairobiIso();
                  const duplicateWarn = draftCode.trim().length >= 4 && isDuplicateMpesaCode(draftCode);
                  const isBusy = payReqBusyId === reqId;
                  const isLoan =
                    stdReq.category === 'Full Loan Repayment' ||
                    stdReq.category === 'Partial Loan Repayment';
                  const memberActiveLoans = isLoan
                    ? loans.filter(
                        (l) =>
                          l.memberUid === stdReq.memberId &&
                          (l.status === 'disbursed' || l.status === 'overdue')
                      )
                    : [];
                  const selectedLoanId =
                    payReqLoanIds[reqId] || stdReq.relatedEntityId || memberActiveLoans[0]?.id || '';

                  return (
                    <div
                      key={reqId}
                      className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20 p-4 space-y-2.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="space-y-0.5">
                          <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                            {stdReq.memberName} · {stdReq.category}
                          </div>
                          <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                            Status: <strong className="uppercase">{stdReq.status.replace(/_/g, ' ')}</strong> · Recipient:{' '}
                            <span className="font-mono-num">{stdReq.treasurerPhone}</span> · Req:{' '}
                            <span className="font-mono-num">{reqId}</span>
                          </div>
                        </div>
                        <div className="font-mono-num text-sm font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
                          {formatKes(stdReq.amount)}
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                        <input
                          value={draftCode}
                          onChange={(e) =>
                            setPayReqCodeDrafts((prev) => ({
                              ...prev,
                              [reqId]: e.target.value.toUpperCase(),
                            }))
                          }
                          placeholder="M-Pesa Code (e.g. UBA4X912PQ)"
                          className="px-2.5 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] font-mono-num uppercase"
                        />
                        <input
                          type="date"
                          value={draftDate}
                          onChange={(e) =>
                            setPayReqDateDrafts((prev) => ({ ...prev, [reqId]: e.target.value }))
                          }
                          className="px-2.5 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] font-mono-num"
                        />
                        {isLoan && (
                          <select
                            value={selectedLoanId}
                            onChange={(e) =>
                              setPayReqLoanIds((prev) => ({ ...prev, [reqId]: e.target.value }))
                            }
                            className="px-2.5 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17]"
                          >
                            {memberActiveLoans.length === 0 ? (
                              <option value="">No active loan</option>
                            ) : (
                              memberActiveLoans.map((l) => (
                                <option key={l.id} value={l.id}>
                                  {(l.purpose || l.id || 'Loan').slice(0, 22)} · {formatKes(l.principalKes)}
                                </option>
                              ))
                            )}
                          </select>
                        )}
                        <button
                          type="button"
                          disabled={isBusy || !isOnline || draftCode.trim().length < 4 || duplicateWarn}
                          onClick={() => void handleVerifyAndPostStandardUssd(stdReq)}
                          className="px-3.5 py-2 min-h-[38px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white font-semibold disabled:opacity-50 cursor-pointer"
                        >
                          {isBusy ? 'Posting...' : 'Verify & Post to Ledger'}
                        </button>
                      </div>
                      {duplicateWarn && (
                        <p className="text-[11px] font-semibold text-red-700 dark:text-red-300">
                          Duplicate M-Pesa code already exists in ledger.
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {pendingPaymentRequests.length === 0 ? (
              <div className="p-4 rounded-lg bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                No pending member payment requests right now. When members initiate payments from the
                website or AllyMember Android app, they appear here for verification.
              </div>
            ) : (
              <div className="space-y-3">
                {pendingPaymentRequests.map((req) => {
                  const reqId = req.id || '';
                  const draftCode = payReqCodeDrafts[reqId] ?? req.mpesaCode ?? '';
                  const draftDate = payReqDateDrafts[reqId] || getTodayNairobiIso();
                  const duplicateWarn = draftCode.trim().length >= 4 && isDuplicateMpesaCode(draftCode);
                  const isBusy = payReqBusyId === reqId;

                  const memberActiveLoans = loans.filter(
                    (l) =>
                      l.memberUid === req.memberUid &&
                      (l.status === 'disbursed' || l.status === 'overdue')
                  );
                  const selectedLoanId =
                    payReqLoanIds[reqId] || req.relatedEntityId || memberActiveLoans[0]?.id || '';
                  const selectedLoan =
                    memberActiveLoans.find((l) => l.id === selectedLoanId) || memberActiveLoans[0];
                  const loanPos = selectedLoan
                    ? computeLoanLivePosition({
                        loan: selectedLoan,
                        repayments,
                        asOfDate: draftDate,
                      })
                    : null;
                  const defaultInterest = loanPos
                    ? Math.min(req.amountKes, Math.round(loanPos.remainingInterestKes))
                    : 0;
                  const defaultPrincipal = Math.max(0, req.amountKes - defaultInterest);

                  const categoryLabel =
                    req.category === 'contribution'
                      ? 'Weekly Contribution'
                      : req.category === 'fine'
                        ? 'Fine / Penalty'
                        : req.category === 'loan_repayment'
                          ? 'Loan Repayment'
                          : 'Approved Member Payment';

                  const statusLabel =
                    req.status === 'awaiting_verification'
                      ? 'Awaiting verification'
                      : req.status === 'under_review'
                        ? 'Under review'
                        : 'Payment initiated';

                  const simLabel =
                    req.selectedSimSlot === 1
                      ? 'SIM 1'
                      : req.selectedSimSlot === 2
                        ? 'SIM 2'
                        : 'Ask on phone';

                  return (
                    <div
                      key={reqId}
                      className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                              {req.memberName}
                            </span>
                            <span className="text-[11px] font-mono-num text-[#4B5E52] dark:text-[#9DB0A2]">
                              ({req.memberCode})
                            </span>
                            <span className="px-2 py-0.5 rounded bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] text-[11px] font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                              {req.categoryName || categoryLabel}
                            </span>
                            {req.categoryId && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-[10px] font-mono-num text-[#0E6B38] dark:text-[#6EE7A0]">
                                {req.categoryId}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                            Source: <strong>{req.source === 'ally_member' ? 'AllyMember App' : 'Website'}</strong> · Preferred SIM: <strong>{simLabel}</strong>
                            {(req.memberMpesaName || approvedMembersWithMpesa.find((m) => m.uid === req.memberUid)?.mpesaName) && (
                              <>
                                {' '}· M-Pesa Name:{' '}
                                <strong>
                                  {req.memberMpesaName ||
                                    approvedMembersWithMpesa.find((m) => m.uid === req.memberUid)?.mpesaName}
                                </strong>
                              </>
                            )}
                            {req.targetAccount ? ` · Destination: ${req.targetAccount}` : ''}
                            {req.notes ? ` · Note: "${req.notes}"` : ''}
                          </div>
                          {req.mpesaCode && (
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <span className="px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-200 text-[11px] font-semibold flex items-center gap-1 font-mono-num">
                                <BadgeCheck className="w-3.5 h-3.5 text-[#0E6B38] dark:text-[#6EE7A0]" />
                                M-Pesa Code: {req.mpesaCode} (Submitted by Member · Synced to Allies Treasurer App)
                              </span>
                              {treasurerSubmissions.some(
                                (s) =>
                                  s.mpesaCode?.toUpperCase() === req.mpesaCode?.toUpperCase() &&
                                  s.processingStatus !== 'rejected'
                              ) ? (
                                <span className="px-2 py-0.5 rounded bg-sky-100 dark:bg-sky-950/60 text-sky-900 dark:text-sky-200 text-[11px] font-semibold flex items-center gap-1">
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  Matched Allies Treasurer Transaction
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200 text-[11px]">
                                  Waiting for Allies Treasurer phone SMS sync (or click Verify &amp; Post below)
                                </span>
                              )}
                            </div>
                          )}
                          {autoReconcileErrors[reqId] && (
                            <div className="mt-1 px-2.5 py-1.5 rounded bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200">
                              Auto-post note: {autoReconcileErrors[reqId]}
                            </div>
                          )}
                        </div>

                        <div className="text-right space-y-1">
                          <div className="font-mono-num text-base font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
                            {formatKes(req.amountKes)}
                          </div>
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold ${
                              req.status === 'awaiting_verification'
                                ? 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200'
                                : req.status === 'under_review'
                                  ? 'bg-sky-100 text-sky-900 dark:bg-sky-950/60 dark:text-sky-200'
                                  : 'bg-[#F3F6F3] text-[#4B5E52] dark:bg-[#1E3125] dark:text-[#9DB0A2]'
                            }`}
                          >
                            <Clock className="w-3 h-3" />
                            {statusLabel}
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                        <div className="md:col-span-4">
                          <label className="block text-[11px] font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                            M-Pesa Confirmation Code
                          </label>
                          <input
                            type="text"
                            value={draftCode}
                            onChange={(e) =>
                              setPayReqCodeDrafts((prev) => ({
                                ...prev,
                                [reqId]: e.target.value.toUpperCase(),
                              }))
                            }
                            placeholder="e.g. UAF4K92X1M"
                            className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num uppercase"
                          />
                          {duplicateWarn && (
                            <p className="text-[11px] text-red-700 dark:text-red-300 mt-1">
                              Reference already posted in ledger — duplicate blocked.
                            </p>
                          )}
                        </div>

                        <div className="md:col-span-3">
                          <label className="block text-[11px] font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                            Posting Date
                          </label>
                          <input
                            type="date"
                            value={draftDate}
                            onChange={(e) =>
                              setPayReqDateDrafts((prev) => ({ ...prev, [reqId]: e.target.value }))
                            }
                            className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                          />
                        </div>

                        <div className="md:col-span-5">
                          <label className="block text-[11px] font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                            Paste Incoming M-Pesa SMS to Match (Optional)
                          </label>
                          <div className="flex gap-2">
                            <input
                              type="text"
                              value={payReqSmsDrafts[reqId] || ''}
                              onChange={(e) =>
                                setPayReqSmsDrafts((prev) => ({ ...prev, [reqId]: e.target.value }))
                              }
                              placeholder="Paste M-Pesa confirmation SMS..."
                              className="flex-1 px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                            />
                            <button
                              type="button"
                              onClick={() => handleMatchSmsForPaymentRequest(req)}
                              disabled={!(payReqSmsDrafts[reqId] || '').trim()}
                              className="px-3 py-2 min-h-[40px] rounded-lg border border-[#0E6B38] dark:border-[#6EE7A0] text-[#0E6B38] dark:text-[#6EE7A0] text-xs font-semibold disabled:opacity-50 whitespace-nowrap cursor-pointer"
                            >
                              Match SMS
                            </button>
                          </div>
                          {payReqSmsNotes[reqId] && (
                            <p className="text-[11px] text-[#0E6B38] dark:text-[#6EE7A0] mt-1">
                              {payReqSmsNotes[reqId]}
                            </p>
                          )}
                        </div>
                      </div>

                      {req.category === 'loan_repayment' && (
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 p-3 rounded-lg bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30]">
                          <div>
                            <label className="block text-[11px] font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                              Target Active Loan
                            </label>
                            <select
                              value={selectedLoanId}
                              onChange={(e) =>
                                setPayReqLoanIds((prev) => ({ ...prev, [reqId]: e.target.value }))
                              }
                              className="w-full px-2.5 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                            >
                              {memberActiveLoans.length === 0 ? (
                                <option value="">No active loan found</option>
                              ) : (
                                memberActiveLoans.map((l) => (
                                  <option key={l.id} value={l.id}>
                                    {(l.purpose || l.id || 'Active Loan').slice(0, 28)} ·{' '}
                                    {formatKes(l.principalKes)} ({l.status})
                                  </option>
                                ))
                              )}
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                              Principal Portion (KES)
                            </label>
                            <input
                              type="number"
                              min={0}
                              value={payReqPrincipalDrafts[reqId] ?? String(defaultPrincipal)}
                              onChange={(e) => {
                                const p = Math.max(0, Number(e.target.value) || 0);
                                setPayReqPrincipalDrafts((prev) => ({
                                  ...prev,
                                  [reqId]: e.target.value,
                                }));
                                setPayReqInterestDrafts((prev) => ({
                                  ...prev,
                                  [reqId]: String(Math.max(0, req.amountKes - p)),
                                }));
                              }}
                              className="w-full px-2.5 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                              Interest Portion (KES)
                            </label>
                            <input
                              type="number"
                              min={0}
                              value={payReqInterestDrafts[reqId] ?? String(defaultInterest)}
                              onChange={(e) => {
                                const i = Math.max(0, Number(e.target.value) || 0);
                                setPayReqInterestDrafts((prev) => ({
                                  ...prev,
                                  [reqId]: e.target.value,
                                }));
                                setPayReqPrincipalDrafts((prev) => ({
                                  ...prev,
                                  [reqId]: String(Math.max(0, req.amountKes - i)),
                                }));
                              }}
                              className="w-full px-2.5 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                            />
                          </div>
                        </div>
                      )}

                      {req.category === 'other' && (
                        <div className="flex flex-wrap items-center gap-3 p-3 rounded-lg bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] text-xs">
                          <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                            Ledger Fund Allocation:
                          </span>
                          <select
                            value={
                              payReqOtherFundDrafts[reqId] ||
                              (req.notes?.includes('[Target: Individual Savings]')
                                ? 'individual_savings'
                                : 'group_growth')
                            }
                            onChange={(e) =>
                              setPayReqOtherFundDrafts((prev) => ({
                                ...prev,
                                [reqId]: e.target.value as 'group_growth' | 'individual_savings',
                              }))
                            }
                            className="px-2.5 py-1.5 min-h-[36px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                          >
                            <option value="group_growth">Group Growth Fund</option>
                            <option value="individual_savings">Member Individual Savings</option>
                          </select>
                        </div>
                      )}

                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                        <div className="flex flex-1 items-center gap-2">
                          <input
                            type="text"
                            value={payReqRejectDrafts[reqId] || ''}
                            onChange={(e) =>
                              setPayReqRejectDrafts((prev) => ({ ...prev, [reqId]: e.target.value }))
                            }
                            placeholder="Rejection reason (only if rejecting)..."
                            className="flex-1 max-w-xs px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => void handleRejectPayReq(req)}
                            disabled={!isOnline || isBusy}
                            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 text-xs font-semibold hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Reject
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleMarkPayReqUnderReview(req)}
                            disabled={!isOnline || isBusy || req.status === 'under_review'}
                            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                          >
                            <Clock className="w-3.5 h-3.5" />
                            {req.status === 'under_review' ? 'Under Review' : 'Mark Under Review'}
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleVerifyAndPostPayReq(req)}
                            disabled={!isOnline || isBusy || duplicateWarn}
                            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer whitespace-nowrap"
                          >
                            <BadgeCheck className="w-4 h-4" />
                            {isBusy ? 'Posting...' : 'Verify & Post to Ledger'}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {showResolvedPayReqs && resolvedPaymentRequests.length > 0 && (
              <div className="pt-2 border-t border-[#DCE5DC] dark:border-[#2A3D30] space-y-2">
                <div className="text-xs font-semibold text-[#4B5E52] dark:text-[#9DB0A2]">
                  Recent Resolved Payment Requests
                </div>
                <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018]">
                  {resolvedPaymentRequests.slice(0, 15).map((r) => (
                    <div
                      key={r.id}
                      className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                          {r.memberName}
                        </span>{' '}
                        · <span className="capitalize">{r.category.replace(/_/g, ' ')}</span> ·{' '}
                        <span className="font-mono-num">{formatKes(r.amountKes)}</span>
                        {r.mpesaCode && (
                          <span className="ml-2 font-mono-num text-[#4B5E52] dark:text-[#9DB0A2]">
                            Ref: {r.mpesaCode}
                          </span>
                        )}
                        {r.postedEntityId && (
                          <span className="ml-2 text-[#0E6B38] dark:text-[#6EE7A0]">
                            Posted: {r.postedEntityId}
                          </span>
                        )}
                        {r.rejectionReason && (
                          <span className="ml-2 text-red-700 dark:text-red-300">
                            Reason: {r.rejectionReason}
                          </span>
                        )}
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-semibold capitalize ${
                          r.status === 'verified'
                            ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200'
                            : r.status === 'rejected'
                              ? 'bg-red-100 text-red-900 dark:bg-red-950/60 dark:text-red-200'
                              : 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-200'
                        }`}
                      >
                        {r.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Allies Treasurer M-Pesa Candidate Submissions Queue */}
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                  <ShieldAlert className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                  Allies Treasurer M-Pesa Detection Queue ({openTreasurerSubmissions.length} Pending)
                </h2>
                <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                  Confirmed Allies Treasurer receipts matching a registered member &amp; exact rates ({formatKes(groupConfig.weeklyContributionKes)} Weekly, {formatKes(groupConfig.absencePenaltyKes)} Absence Penalty, {formatKes(groupConfig.latePenaltyKes)} Late Penalty) post automatically to both dashboards &amp; clear unpaid penalty counts. Any other or ambiguous amount stays in Pending Review for your manual allocation.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {autoReconcilableSubmissions.length > 0 && (
                  <button
                    type="button"
                    disabled={autoReconcileAllBusy || !isOnline}
                    onClick={() => void handleAutoReconcileAllMatched()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[36px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap shadow-xs"
                  >
                    <Zap className="w-3.5 h-3.5" />
                    {autoReconcileAllBusy
                      ? 'Auto-Reconciling...'
                      : `Auto-Reconcile All Matched (${autoReconcilableSubmissions.length})`}
                  </button>
                )}
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ['open', `Open Queue (${openTreasurerSubmissions.length})`],
                      ['exact_match', 'Exact Match'],
                      ['ambiguous_review', 'Ambiguous Flagged'],
                      ['unmatched', 'Unmatched Flagged'],
                      ['auto_posted', 'Auto-Posted Android'],
                      ['resolved', 'All Resolved'],
                    ] as const
                  ).map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setSubFilter(k)}
                      className={`px-2.5 py-1.5 min-h-[34px] rounded-lg border text-[11px] font-semibold cursor-pointer ${
                        subFilter === k
                        ? 'bg-[#0E6B38] text-white border-[#0E6B38]'
                        : 'border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125]'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
          </div>

            {subErr && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-800 dark:text-red-200">
                {subErr}
              </div>
            )}
            {subMsg && (
              <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{subMsg}</span>
              </div>
            )}

            {visibleTreasurerSubmissions.length === 0 ? (
              <div className="p-4 rounded-lg bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                No M-Pesa detection candidates in this view. Candidates submitted by the Allies Treasurer Android app or queued from the SMS box below appear here automatically.
              </div>
            ) : (
              <div className="space-y-3">
                {visibleTreasurerSubmissions.slice(0, 20).map((sub) => {
                  const subId = sub.id || '';
                  const isResolved =
                    sub.processingStatus === 'verified' || sub.processingStatus === 'rejected';
                  const selectedReqId = subPairRequestIds[subId] ?? sub.matchedRequestId ?? '';
                  const linkedReq = selectedReqId
                    ? paymentRequests.find((r) => r.id === selectedReqId) || null
                    : null;
                  const classification = classifyIncomingMpesaAmount(sub.amountKes, groupConfig);
                  const chosenMemberUid =
                    subMemberDrafts[subId] ??
                    sub.matchedMemberUid ??
                    linkedReq?.memberUid ??
                    '';
                  const defaultClassAlloc: TreasurerAllocationAccount | '' =
                    classification.defaultAllocation || '';
                  const chosenAllocation: TreasurerAllocationAccount | '' =
                    subAllocationDrafts[subId] ??
                    sub.allocatedCategory ??
                    (linkedReq?.category === 'loan_repayment'
                      ? 'loan_repayment'
                      : linkedReq?.category === 'fine'
                        ? Math.round(linkedReq.amountKes) <= (groupConfig.latePenaltyKes || 50)
                          ? 'penalty_late'
                          : 'penalty_absence'
                        : linkedReq?.category === 'contribution'
                          ? 'contribution'
                          : linkedReq?.category === 'other'
                            ? !/\[Target:\s*Individual Savings\]/i.test(linkedReq.notes || '') &&
                              /\[Target:\s*Group Growth Fund\]|group\s+growth/i.test(linkedReq.notes || '')
                              ? 'group_growth'
                              : 'individual_savings'
                            : defaultClassAlloc);
                  const memberActiveLoans = loans.filter(
                    (l) =>
                      l.memberUid === chosenMemberUid &&
                      (l.status === 'disbursed' || l.status === 'overdue')
                  );
                  const chosenLoanId =
                    subLoanDrafts[subId] ||
                    linkedReq?.relatedEntityId ||
                    memberActiveLoans[0]?.id ||
                    '';
                  const isBusy = subBusyId === subId || subBusyId === `alert_${subId}`;
                  const dupBlocked =
                    sub.processingStatus === 'duplicate_blocked' ||
                    (!isResolved && isDuplicateMpesaCode(sub.mpesaCode));
                  return (
                    <div
                      key={subId}
                      className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-4 space-y-2.5 text-xs"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono-num font-bold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                              {sub.mpesaCode}
                            </span>
                            <span className="font-mono-num font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
                              {formatKes(sub.amountKes)}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                                !classification.requiresManualAllocation
                                  ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200'
                                  : 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200'
                              }`}
                            >
                              {classification.label}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] text-[11px] font-semibold">
                              {(sub.matchingResult || 'unmatched').replace(/_/g, ' ')} ({sub.matchingConfidence ?? 0}%)
                            </span>
                            <span className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                              {sub.sourceApp === 'allies_treasurer'
                                ? 'Allies Treasurer App'
                                : 'Web SMS Intake'}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                            Sender: <strong>{sub.senderName || 'Unknown'}</strong>
                            {sub.senderPhone ? ` (${sub.senderPhone})` : ''} · Date: {sub.txDate || 'Today'}
                            {sub.txTime ? ` ${sub.txTime}` : ''}
                            {sub.matchedMemberName ? ` · Matched: ${sub.matchedMemberName}` : ''}
                          </div>
                          {sub.matchingExplanation && (
                            <div className="text-[11px] text-[#14231B] dark:text-[#EAF2EC]">
                              {sub.matchingExplanation}
                            </div>
                          )}
                          {autoReconcileErrors[subId] && (
                            <div className="text-[11px] text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded px-2 py-1">
                              Auto-reconcile note: {autoReconcileErrors[subId]}
                            </div>
                          )}
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-semibold capitalize ${
                            sub.processingStatus === 'verified'
                              ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200'
                              : sub.processingStatus === 'auto_eligible'
                                ? 'bg-sky-100 text-sky-900 dark:bg-sky-950/60 dark:text-sky-200'
                                : sub.processingStatus === 'rejected' ||
                                    sub.processingStatus === 'duplicate_blocked'
                                  ? 'bg-red-100 text-red-900 dark:bg-red-950/60 dark:text-red-200'
                                  : 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200'
                          }`}
                        >
                          {sub.processingStatus.replace(/_/g, ' ')}
                        </span>
                      </div>

                      {!isResolved && (
                        <div className="space-y-2.5 pt-1">
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                            <div>
                              <label className="block text-[10px] font-semibold mb-1 text-[#4B5E52] dark:text-[#9DB0A2]">
                                Paying Approved Member
                              </label>
                              <select
                                value={chosenMemberUid}
                                onChange={(e) =>
                                  setSubMemberDrafts((prev) => ({
                                    ...prev,
                                    [subId]: e.target.value,
                                  }))
                                }
                                className="w-full px-2.5 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                              >
                                <option value="">-- Select Member --</option>
                                {approvedMembers.map((m) => (
                                  <option key={m.uid} value={m.uid}>
                                    {m.displayName} ({m.memberCode})
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div>
                              <label className="block text-[10px] font-semibold mb-1 text-[#4B5E52] dark:text-[#9DB0A2]">
                                Allocation Account
                              </label>
                              <select
                                value={chosenAllocation}
                                onChange={(e) =>
                                  setSubAllocationDrafts((prev) => ({
                                    ...prev,
                                    [subId]: e.target.value as TreasurerAllocationAccount | '',
                                  }))
                                }
                                className="w-full px-2.5 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                              >
                                <option value="">-- Choose Account Allocation --</option>
                                <option value="contribution">
                                  Weekly Contribution ({groupConfig.growthPercentage}%/{groupConfig.savingsPercentage}%)
                                </option>
                                <option value="penalty_late">Meeting Late Penalty</option>
                                <option value="penalty_absence">Meeting Absence Penalty</option>
                                <option value="loan_repayment">Loan Repayment</option>
                                <option value="group_growth">Group Growth Fund</option>
                                <option value="individual_savings">Individual Savings</option>
                              </select>
                            </div>

                            <div>
                              <label className="block text-[10px] font-semibold mb-1 text-[#4B5E52] dark:text-[#9DB0A2]">
                                Pair Pending Request (Optional)
                              </label>
                              <div className="flex gap-1.5">
                                <select
                                  value={selectedReqId}
                                  onChange={(e) =>
                                    setSubPairRequestIds((prev) => ({
                                      ...prev,
                                      [subId]: e.target.value,
                                    }))
                                  }
                                  className="flex-1 min-w-0 px-2.5 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                                >
                                  <option value="">-- None / Direct Post --</option>
                                  {pendingPaymentRequests.map((r) => (
                                    <option key={r.id} value={r.id}>
                                      {r.memberName} · {r.category.replace(/_/g, ' ')} ·{' '}
                                      {formatKes(r.amountKes)}
                                    </option>
                                  ))}
                                </select>
                                {selectedReqId && (
                                  <button
                                    type="button"
                                    disabled={!isOnline || isBusy}
                                    onClick={() => void handlePairTreasurerSubmission(sub)}
                                    className="px-2.5 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-[11px] font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] disabled:opacity-50 cursor-pointer shrink-0"
                                  >
                                    Save
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>

                          {chosenAllocation === 'loan_repayment' && (
                            <div className="p-2.5 rounded-lg bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30]">
                              <label className="block text-[10px] font-semibold mb-1 text-[#4B5E52] dark:text-[#9DB0A2]">
                                Target Disbursed / Overdue Loan for Repayment
                              </label>
                              <select
                                value={chosenLoanId}
                                onChange={(e) =>
                                  setSubLoanDrafts((prev) => ({
                                    ...prev,
                                    [subId]: e.target.value,
                                  }))
                                }
                                className="w-full px-2.5 py-1.5 min-h-[36px] rounded border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                              >
                                {memberActiveLoans.length === 0 ? (
                                  <option value="">No active loan found for selected member</option>
                                ) : (
                                  memberActiveLoans.map((l) => (
                                    <option key={l.id} value={l.id}>
                                      {(l.purpose || l.id || 'Active Loan').slice(0, 32)} ·{' '}
                                      {formatKes(l.principalKes)} ({l.status})
                                    </option>
                                  ))
                                )}
                              </select>
                            </div>
                          )}

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                type="text"
                                value={subRejectDrafts[subId] || ''}
                                onChange={(e) =>
                                  setSubRejectDrafts((prev) => ({
                                    ...prev,
                                    [subId]: e.target.value,
                                  }))
                                }
                                placeholder="Reason if rejecting..."
                                className="px-2.5 py-2 min-h-[38px] w-44 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-xs"
                              />
                              <button
                                type="button"
                                disabled={!isOnline || isBusy}
                                onClick={() => void handleRejectSubmission(sub)}
                                className="px-3 py-2 min-h-[38px] rounded-lg border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 text-xs font-semibold hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50 cursor-pointer"
                              >
                                Reject
                              </button>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              {classification.requiresManualAllocation && (
                                <button
                                  type="button"
                                  disabled={!isOnline || isBusy || !chosenMemberUid}
                                  onClick={() => void handleSendSubmissionAlert(sub)}
                                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 text-xs font-semibold disabled:opacity-50 cursor-pointer"
                                >
                                  <Bell className="w-3.5 h-3.5" />
                                  1-Tap SAVA Alert
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={
                                  !isOnline ||
                                  isBusy ||
                                  dupBlocked ||
                                  !chosenMemberUid ||
                                  !chosenAllocation
                                }
                                onClick={() => void handleVerifySubmissionAndPost(sub)}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                              >
                                <BadgeCheck className="w-4 h-4" />
                                {isBusy ? 'Posting...' : 'Verify & Post to Ledger'}
                              </button>
                            </div>
                          </div>
                        </div>
                      )}

                      {isResolved && (
                        <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                          {sub.receiptNumber
                            ? `Receipt/Posted: ${sub.postedEntityType} (${sub.receiptNumber}) · `
                            : ''}
                          {sub.allocatedCategory
                            ? `Allocated: ${sub.allocatedCategory.replace(/_/g, ' ')} · `
                            : ''}
                          {sub.rejectionReason ? `Reason: ${sub.rejectionReason} · ` : ''}
                          By: {sub.verifiedByName}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-3.5">
              <h2 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                <Landmark className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                Allies Treasurer Sync &amp; M-Pesa SMS Staging
              </h2>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
                Manual website contribution entry forms are retired. Incoming M-Pesa confirmations arrive from the <strong>Allies Treasurer</strong> Android app and auto-classify exact amounts (<strong>{formatKes(groupConfig.weeklyContributionKes)}</strong> Weekly, <strong>{formatKes(groupConfig.latePenaltyKes)}</strong> Late Penalty, <strong>{formatKes(groupConfig.absencePenaltyKes)}</strong> Absence Penalty). Offline/emergency manual entry remains strictly inside the Android app.
              </p>

              <div className="pt-2 border-t border-[#DCE5DC] dark:border-[#2A3D30] space-y-2">
                <label className="block text-[11px] font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                  Optional M-Pesa SMS Staging Helper (Queues to Verification List Above)
                </label>
                <textarea
                  rows={3}
                  value={smsInput}
                  onChange={(e) => setSmsInput(e.target.value)}
                  placeholder="Paste one or multiple M-Pesa confirmation SMS messages..."
                  className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                />
                {smsInfo && (
                  <p className="text-[11px] text-[#0E6B38] dark:text-[#6EE7A0]">{smsInfo}</p>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={!isOnline || subBusyId === 'sms_queue' || !smsInput.trim()}
                    onClick={() => void handleQueueSmsForTreasurerMatch()}
                    className="px-3 py-2 min-h-[38px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {subBusyId === 'sms_queue' ? 'Queueing...' : 'Queue Single SMS'}
                  </button>
                  <button
                    type="button"
                    disabled={!smsInput.trim()}
                    onClick={handleScreenMultiSmsBatch}
                    className="px-3 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer disabled:opacity-50"
                  >
                    Screen Multi-SMS Batch
                  </button>
                </div>
              </div>
            </div>

            <div className="lg:col-span-7 bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
              <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                Recent Contributions &amp; Issued Receipts ({contributions.length})
              </h2>
            {contributions.length === 0 ? (
              <PortalEmptyState
                icon={Receipt}
                title="No contributions posted yet"
                description="Verified payments from AllyMember and Allies Treasurer appear here automatically with digital receipts."
              />
            ) : (
              <>
                <div className="md:hidden divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                  {contributions.map((c) => {
                    const rcp = receipts.find((r) => r.receiptNumber === c.receiptNumber);
                    const waText = [
                      `*SUCCESS ALLIES RECEIPT*`,
                      `Receipt: ${c.receiptNumber} (${c.status})`,
                      `Member: ${c.memberName}`,
                      `Date: ${c.weekDate} · Ref: ${c.referenceCode}`,
                      `Total: ${formatKes(c.totalAmountKes)}`,
                      `Savings (${groupConfig.savingsPercentage}%): ${formatKes(c.savingsAllocationKes)}`,
                      `Growth (${groupConfig.growthPercentage}%): ${formatKes(c.growthAllocationKes)}`,
                      `Manual record · ${c.storageAccountLabel}`,
                    ].join('\n');
                    return (
                      <MobileRecordCard
                        key={c.id}
                        title={c.memberName}
                        subtitle={`${formatPortalDateEat(c.weekDate)} · ${c.receiptNumber}`}
                        amount={formatKes(c.totalAmountKes)}
                        status={
                          <StatusIndicator
                            tone={c.status === 'reversed' ? 'rose' : 'emerald'}
                            label={c.status === 'reversed' ? 'Reversed' : 'Posted'}
                          />
                        }
                        meta={
                          <span>
                            Growth: <span className="font-mono-num">{formatKes(c.growthAllocationKes)}</span> · Savings:{' '}
                            <span className="font-mono-num">{formatKes(c.savingsAllocationKes)}</span>
                          </span>
                        }
                        actions={
                          <>
                            {rcp && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setPreviewReceiptModal(rcp)}
                                  className="inline-flex items-center gap-1 text-xs text-[#0E6B38] dark:text-[#6EE7A0] font-semibold cursor-pointer min-h-[36px]"
                                >
                                  <QrCode className="w-3.5 h-3.5" />
                                  QR / Seal
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void exportReceiptPdf(rcp)}
                                  className="inline-flex items-center gap-1 text-xs text-[#0E6B38] dark:text-[#6EE7A0] font-semibold cursor-pointer min-h-[36px]"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  PDF
                                </button>
                              </>
                            )}
                            <a
                              href={getWhatsAppShareUrl(waText)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-xs text-[#A56D0A] dark:text-[#FBBF24] font-semibold min-h-[36px]"
                            >
                              <Share2 className="w-3.5 h-3.5" />
                              WhatsApp
                            </a>
                          </>
                        }
                      />
                    );
                  })}
                </div>
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2]">
                        <th className="py-2 pr-3 font-semibold">Date</th>
                        <th className="py-2 pr-3 font-semibold">Member</th>
                        <th className="py-2 pr-3 font-semibold">Receipt</th>
                        <th className="py-2 pr-3 text-right font-semibold">Growth / Savings</th>
                        <th className="py-2 text-right font-semibold">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                      {contributions.map((c) => {
                        const rcp = receipts.find((r) => r.receiptNumber === c.receiptNumber);
                        const waText = [
                          `*SUCCESS ALLIES RECEIPT*`,
                          `Receipt: ${c.receiptNumber} (${c.status})`,
                          `Member: ${c.memberName}`,
                          `Date: ${c.weekDate} · Ref: ${c.referenceCode}`,
                          `Total: ${formatKes(c.totalAmountKes)}`,
                          `Savings (${groupConfig.savingsPercentage}%): ${formatKes(c.savingsAllocationKes)}`,
                          `Growth (${groupConfig.growthPercentage}%): ${formatKes(c.growthAllocationKes)}`,
                          `Manual record · ${c.storageAccountLabel}`,
                        ].join('\n');

                        return (
                          <tr key={c.id} className="hover:bg-[#FAFAF8] dark:hover:bg-[#1E3125]">
                            <td className="py-2.5 pr-3 font-mono-num whitespace-nowrap text-[#14231B] dark:text-[#EAF2EC]">
                              {formatPortalDateEat(c.weekDate)}
                            </td>
                            <td className="py-2.5 pr-3 font-medium text-[#14231B] dark:text-[#EAF2EC]">
                              <div className="flex items-center gap-2">
                                <span>{c.memberName}</span>
                                {c.status === 'reversed' && (
                                  <StatusIndicator tone="rose" label="Reversed" />
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 pr-3 font-mono-num whitespace-nowrap text-[#4B5E52] dark:text-[#9DB0A2]">
                              {c.receiptNumber}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono-num whitespace-nowrap text-[#14231B] dark:text-[#EAF2EC]">
                              {formatKes(c.growthAllocationKes)} / {formatKes(c.savingsAllocationKes)}
                            </td>
                          <td className="py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-3">
                              {rcp && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => setPreviewReceiptModal(rcp)}
                                    className="inline-flex items-center gap-1 text-[#0E6B38] dark:text-[#6EE7A0] font-semibold hover:underline cursor-pointer"
                                  >
                                    <QrCode className="w-3.5 h-3.5" />
                                    QR / Seal
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void exportReceiptPdf(rcp)}
                                    className="inline-flex items-center gap-1 text-[#0E6B38] dark:text-[#6EE7A0] font-semibold hover:underline cursor-pointer"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                    PDF
                                  </button>
                                </>
                              )}
                              <a
                                href={getWhatsAppShareUrl(waText)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[#A56D0A] dark:text-[#FBBF24] font-semibold hover:underline"
                              >
                                <Share2 className="w-3.5 h-3.5" />
                                WhatsApp
                              </a>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </div>
          </div>

          {/* Tamper-Evident Receipt Fraud Verification Desk */}
          <div
            data-uploading-receipt={uploadParseBusy ? 'true' : undefined}
            className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                  <ShieldCheck className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                  Digital Receipt Fraud Verification Desk
                </h2>
                <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                  Upload a member&apos;s receipt (PDF, photo, or screenshot), scan its QR code, or enter a receipt number (e.g. SA-2026-000185), then tap <strong>Verify</strong> to check against your official dashboard ledger.
                </p>
              </div>
              <button
                type="button"
                data-allow-background-picker="true"
                onPointerDown={() => markExternalAppLaunchWindow(600_000)}
                onTouchStart={() => markExternalAppLaunchWindow(600_000)}
                onClick={() => {
                  markExternalAppLaunchWindow(600_000);
                  setReceiptScannerOpen(true);
                }}
                className="px-3.5 py-2 min-h-[40px] rounded-lg border border-[#0E6B38] bg-[#F4F9F5] dark:bg-[#0E2819] text-xs font-bold text-[#0E6B38] dark:text-[#6EE7A0] hover:bg-[#E7F4EC] inline-flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <Camera className="w-4 h-4" />
                Scan QR Camera
              </button>
            </div>

            {/* Tap-to-Upload Receipt Dropzone / Button (Supports Photo, Screenshot, or Receipt PDF) */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              <label
                data-allow-background-picker="true"
                onPointerDown={() => markExternalAppLaunchWindow(600_000)}
                onTouchStart={() => markExternalAppLaunchWindow(600_000)}
                onClick={() => markExternalAppLaunchWindow(600_000)}
                className="flex-1 px-4 py-3 rounded-xl border-2 border-dashed border-[#0E6B38]/45 dark:border-[#6EE7A0]/40 bg-[#F4F9F5] dark:bg-[#0F2417] hover:bg-[#EAF5EE] dark:hover:bg-[#132E1E] transition-colors flex items-center gap-3 cursor-pointer"
              >
                <div className="w-9 h-9 rounded-lg bg-[#0E6B38] text-white flex items-center justify-center shrink-0">
                  <Upload className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
                    {uploadParseBusy
                      ? 'Reading uploaded receipt...'
                      : 'Tap here to Upload Receipt (Screenshot, Photo, or PDF)'}
                  </div>
                  <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] truncate">
                    {uploadedReceiptFile
                      ? `${uploadedReceiptFile.fileName} — ${uploadedReceiptFile.detectedSummary}`
                      : 'Select any claimed receipt file from your phone or computer, then tap Verify.'}
                  </div>
                </div>
                {uploadedReceiptFile && (
                  <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] text-[10px] font-bold text-[#14231B] dark:text-[#EAF2EC] shrink-0">
                    <FileText className="w-3 h-3 text-[#0E6B38] dark:text-[#6EE7A0]" />
                    Ready
                  </span>
                )}
                <input
                  type="file"
                  accept="image/*,application/pdf,.pdf"
                  data-allow-background-picker="true"
                  onClick={() => markExternalAppLaunchWindow(600_000)}
                  className="sr-only"
                  onChange={async (e) => {
                    beginBackgroundPickerActivity(600_000);
                    try {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      setUploadParseBusy(true);
                      setRevokeFeedback({});
                      setActiveVerifiedInput('');
                      setActiveUploadInvalidMessage('');
                      setActiveClaimedOverrides(undefined);
                      const extracted = await extractReceiptPayloadFromFile(file);
                      setUploadedReceiptFile(extracted);
                      if (extracted.queryInput) {
                        setReceiptVerifyInput(extracted.queryInput);
                      } else {
                        setReceiptVerifyInput('');
                      }
                    } finally {
                      setUploadParseBusy(false);
                      endBackgroundPickerActivity(60_000);
                      shortenExternalAppLaunchGrace(60_000);
                    }
                  }}
                />
              </label>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setRevokeFeedback({});
                const trimmed = receiptVerifyInput.trim();
                if (!trimmed && uploadedReceiptFile?.parseFailure) {
                  setActiveVerifiedInput('');
                  setActiveClaimedOverrides(undefined);
                  setActiveUploadInvalidMessage(uploadedReceiptFile.parseFailure);
                  return;
                }
                setActiveUploadInvalidMessage('');
                setActiveClaimedOverrides(uploadedReceiptFile?.claimedOverrides);
                setActiveVerifiedInput(trimmed);
              }}
              className="flex flex-col sm:flex-row gap-2.5"
            >
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[#4B5E52] dark:text-[#9DB0A2] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={receiptVerifyInput}
                  onChange={(e) => {
                    setReceiptVerifyInput(e.target.value);
                    setActiveUploadInvalidMessage('');
                  }}
                  placeholder="Enter Receipt Number (SA-2026-...) or upload/scan a receipt..."
                  className="w-full pl-9 pr-3 py-2.5 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-xs font-mono-num text-[#14231B] dark:text-[#EAF2EC]"
                />
              </div>
              <button
                type="submit"
                disabled={uploadParseBusy}
                className="px-5 py-2.5 min-h-[42px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 shadow-xs"
              >
                <ShieldCheck className="w-4 h-4" />
                Verify
              </button>
              {(activeVerifiedInput || uploadedReceiptFile || activeUploadInvalidMessage || receiptVerifyInput) && (
                <button
                  type="button"
                  onClick={() => {
                    setReceiptVerifyInput('');
                    setActiveVerifiedInput('');
                    setUploadedReceiptFile(null);
                    setActiveClaimedOverrides(undefined);
                    setActiveUploadInvalidMessage('');
                    setRevokeFeedback({});
                  }}
                  className="px-3.5 py-2.5 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold text-[#4B5E52] dark:text-[#9DB0A2] cursor-pointer"
                >
                  Clear
                </button>
              )}
            </form>

            {activeUploadInvalidMessage && (
              <div className="rounded-xl border border-red-400 dark:border-red-700 bg-red-50 dark:bg-red-950/30 p-4 space-y-1.5">
                <div className="text-sm font-bold text-red-700 dark:text-red-400 flex items-center gap-1.5">
                  <XCircle className="w-4 h-4 shrink-0" />
                  INVALID RECEIPT — RECEIPT IS NOT VALID
                </div>
                <p className="text-xs text-[#14231B] dark:text-[#EAF2EC]">
                  {activeUploadInvalidMessage}
                </p>
              </div>
            )}

            {receiptVerificationResult && (
              <div
                className={`rounded-xl border p-4 space-y-3 ${
                  receiptVerificationResult.verdict === 'authentic'
                    ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-[#0E6B38]/50 dark:border-emerald-700'
                    : receiptVerificationResult.verdict === 'voided' ||
                        receiptVerificationResult.verdict === 'offline_unverified'
                      ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-400 dark:border-amber-700'
                      : 'bg-red-50 dark:bg-red-950/30 border-red-400 dark:border-red-700'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div
                      className={`text-sm font-bold flex items-center gap-1.5 ${
                        receiptVerificationResult.verdict === 'authentic'
                          ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                          : receiptVerificationResult.verdict === 'voided' ||
                              receiptVerificationResult.verdict === 'offline_unverified'
                            ? 'text-[#A56D0A] dark:text-[#FBBF24]'
                            : 'text-red-700 dark:text-red-400'
                      }`}
                    >
                      {receiptVerificationResult.verdict === 'authentic' ? (
                        <CheckCircle2 className="w-4 h-4" />
                      ) : receiptVerificationResult.verdict === 'offline_unverified' ? (
                        <WifiOff className="w-4 h-4" />
                      ) : receiptVerificationResult.verdict === 'voided' ? (
                        <AlertTriangle className="w-4 h-4" />
                      ) : (
                        <XCircle className="w-4 h-4" />
                      )}
                      {receiptVerificationResult.headline}
                    </div>
                    <p className="text-xs text-[#14231B] dark:text-[#EAF2EC] mt-0.5">
                      {receiptVerificationResult.summary}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {receiptVerificationResult.expectedShortSeal && (
                      <span className="px-2.5 py-1 rounded bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] font-mono-num text-[11px] font-bold text-[#14231B] dark:text-[#EAF2EC]">
                        Official Seal: {receiptVerificationResult.expectedShortSeal}
                      </span>
                    )}
                    {serverVerifyStatus.checked && serverVerifyStatus.verdict && (
                      <span
                        className={`px-2.5 py-1 rounded border font-mono-num text-[11px] font-bold ${
                          serverVerifyStatus.verdict === 'authentic'
                            ? 'bg-emerald-100/80 dark:bg-emerald-950/60 border-[#0E6B38] text-[#0E6B38] dark:text-[#6EE7A0]'
                            : 'bg-red-100 dark:bg-red-950/60 border-red-400 text-red-700 dark:text-red-300'
                        }`}
                      >
                        Server HMAC: {serverVerifyStatus.verdict.toUpperCase()}
                      </span>
                    )}
                  </div>
                </div>

                {receiptVerificationResult.fieldMismatches &&
                  receiptVerificationResult.fieldMismatches.length > 0 && (
                    <div className="p-3 rounded-lg bg-white dark:bg-[#142018] border border-red-300 dark:border-red-800 space-y-1.5">
                      <div className="text-xs font-bold text-red-700 dark:text-red-400">
                        Field Mismatch Alert (Presented QR vs Official Database Record):
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-[11px]">
                          <thead>
                            <tr className="border-b border-red-200 dark:border-red-900 text-[#4B5E52] dark:text-[#9DB0A2]">
                              <th className="py-1 pr-3">Field</th>
                              <th className="py-1 pr-3">Presented / Scanned</th>
                              <th className="py-1">Official Database Value</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-red-100 dark:divide-red-950">
                            {receiptVerificationResult.fieldMismatches.map((m) => (
                              <tr key={m.field}>
                                <td className="py-1.5 pr-3 font-semibold">{m.field}</td>
                                <td className="py-1.5 pr-3 text-red-700 dark:text-red-400 font-mono-num">
                                  {m.presented || '—'}
                                </td>
                                <td className="py-1.5 text-[#0E6B38] dark:text-[#6EE7A0] font-mono-num font-bold">
                                  {m.official}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                {receiptVerificationResult.checks.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    {receiptVerificationResult.checks.map((chk) => (
                      <div
                        key={chk.label}
                        className="p-2.5 rounded-lg bg-white/90 dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] flex items-start gap-2"
                      >
                        {chk.passed ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#0E6B38] dark:text-[#6EE7A0] shrink-0 mt-0.5" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5 text-red-700 dark:text-red-400 shrink-0 mt-0.5" />
                        )}
                        <div>
                          <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                            {chk.label}
                          </div>
                          <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                            {chk.detail}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {receiptVerificationResult.matchedReceipt && (
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-1 items-start">
                    <div className="lg:col-span-7">
                      <ReceiptPreviewCard
                        receipt={receiptVerificationResult.matchedReceipt}
                        groupConfig={groupConfig}
                        compact={true}
                      />
                    </div>
                    <div className="lg:col-span-5 bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4 space-y-3 text-xs">
                      <div className="font-bold text-[#14231B] dark:text-[#EAF2EC] uppercase tracking-wider text-[11px]">
                        Authoritative Database Snapshot
                      </div>
                      <dl className="space-y-1.5 text-[11px]">
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#5C7265]">Receipt No:</dt>
                          <dd className="font-mono-num font-bold">{receiptVerificationResult.matchedReceipt.receiptNumber}</dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#5C7265]">Member:</dt>
                          <dd className="font-semibold text-right">{receiptVerificationResult.matchedReceipt.memberName}</dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#5C7265]">Member ID:</dt>
                          <dd className="font-mono-num">{receiptVerificationResult.matchedReceipt.memberCode || 'SA-MEM-001'}</dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#5C7265]">Category:</dt>
                          <dd className="font-semibold">{receiptVerificationResult.matchedReceipt.category}</dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#5C7265]">Official Amount:</dt>
                          <dd className="font-mono-num font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
                            {formatKes(receiptVerificationResult.matchedReceipt.amountKes)}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#5C7265]">M-Pesa Ref:</dt>
                          <dd className="font-mono-num font-bold">
                            {receiptVerificationResult.matchedReceipt.mpesaReference ||
                              receiptVerificationResult.matchedReceipt.transactionId}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#5C7265]">Status:</dt>
                          <dd className="font-bold uppercase">{receiptVerificationResult.matchedReceipt.status}</dd>
                        </div>
                      </dl>

                      {receiptVerificationResult.matchedReceipt.status === 'valid' &&
                        receiptVerificationResult.matchedReceipt.id && (
                          <div className="pt-2 border-t border-[#DCE5DC] dark:border-[#2A3D30] space-y-2">
                            <div className="text-[11px] font-bold text-red-700 dark:text-red-400 flex items-center gap-1">
                              <Ban className="w-3.5 h-3.5" />
                              Audit-Logged Receipt Revocation
                            </div>
                            <input
                              type="text"
                              value={revokeReason}
                              onChange={(e) => setRevokeReason(e.target.value)}
                              placeholder="Mandatory reason to revoke (preserves immutable record)..."
                              className="w-full px-2.5 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-[11px]"
                            />
                            <button
                              type="button"
                              disabled={revokeBusy || revokeReason.trim().length < 3 || !isOnline}
                              onClick={async () => {
                                if (!receiptVerificationResult.matchedReceipt) return;
                                setRevokeBusy(true);
                                setRevokeFeedback({});
                                try {
                                  await revokeDigitalReceipt({
                                    receipt: receiptVerificationResult.matchedReceipt,
                                    reason: revokeReason.trim(),
                                    actor: currentUser,
                                    status: 'revoked',
                                  });
                                  setRevokeReason('');
                                  setRevokeFeedback({
                                    ok: `Receipt ${receiptVerificationResult.matchedReceipt.receiptNumber} marked REVOKED with audit log preserved.`,
                                  });
                                } catch (err) {
                                  setRevokeFeedback({
                                    err: err instanceof Error ? err.message : 'Unable to revoke receipt.',
                                  });
                                } finally {
                                  setRevokeBusy(false);
                                }
                              }}
                              className="w-full min-h-[36px] px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-[11px] font-bold cursor-pointer"
                            >
                              {revokeBusy ? 'Revoking...' : 'Revoke Receipt (Audit-Logged)'}
                            </button>
                            {revokeFeedback.ok && (
                              <p className="text-[11px] text-[#0E6B38] dark:text-[#6EE7A0] font-semibold">
                                {revokeFeedback.ok}
                              </p>
                            )}
                            {revokeFeedback.err && (
                              <p className="text-[11px] text-red-700 dark:text-red-400 font-semibold">
                                {revokeFeedback.err}
                              </p>
                            )}
                          </div>
                        )}
                    </div>
                  </div>
                )}
              </div>
            )}

            <QrCodeScannerModal
              open={receiptScannerOpen}
              onClose={() => setReceiptScannerOpen(false)}
              onDetected={(payload, overrides) => {
                setUploadedReceiptFile(null);
                setActiveUploadInvalidMessage('');
                setActiveClaimedOverrides(overrides);
                setReceiptVerifyInput(payload);
                setActiveVerifiedInput(payload);
                setRevokeFeedback({});
              }}
            />
          </div>

          {/* Multi-SMS M-Pesa Screening & Queueing Table */}
          {batchEntries.length > 0 && (
            <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                    Multi-SMS M-Pesa Screening &amp; Queueing ({batchEntries.length})
                  </h3>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold mt-1">
                    <span className="text-[#0E6B38] dark:text-[#6EE7A0]">
                      Selected: {batchEntries.filter((r) => r.includeForPost).length}
                    </span>
                    <span className="text-red-700 dark:text-red-400">
                      Duplicate:{' '}
                      {
                        batchEntries.filter((r) => r.flags.includes('DUPLICATE TRANSACTION CODE'))
                          .length
                      }
                    </span>
                    <span className="text-[#4B5E52] dark:text-[#9DB0A2]">
                      Outbound/Sent:{' '}
                      {batchEntries.filter((r) => r.direction === 'sent').length}
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={batchBusy || !isOnline}
                    onClick={() => void handleQueueBatchToSubmissions()}
                    className="px-4 py-2 min-h-[42px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {batchBusy ? 'Queueing...' : 'Queue Selected into Detection Queue'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBatchEntries([]);
                      onClearSharedMpesaText?.();
                    }}
                    className="px-3 py-2 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold text-[#4B5E52] dark:text-[#9DB0A2] cursor-pointer"
                  >
                    Clear Batch
                  </button>
                </div>
              </div>

              {batchErrMsg && (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-800 dark:text-red-200">
                  {batchErrMsg}
                </div>
              )}
              {batchResultMsg && (
                <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-xs text-emerald-900 dark:text-emerald-200">
                  {batchResultMsg}
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2]">
                      <th className="py-2 pr-2">Queue</th>
                      <th className="py-2 pr-3">Ref &amp; Direction</th>
                      <th className="py-2 pr-3">Amount &amp; Date</th>
                      <th className="py-2 pr-3">Extracted Sender</th>
                      <th className="py-2 pr-3">Assigned Member</th>
                      <th className="py-2">Screening Flags &amp; Category</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                    {batchEntries.map((row) => {
                      const hasDupCode = row.flags.includes('DUPLICATE TRANSACTION CODE');
                      const isSent = row.direction === 'sent';
                      const selectOptions =
                        row.matchStatus === 'ambiguous' && row.candidateMembers.length > 0
                          ? [
                              ...row.candidateMembers,
                              ...approvedMembers
                                .filter(
                                  (m) => !row.candidateMembers.some((c) => c.uid === m.uid)
                                )
                                .map((m) => ({ uid: m.uid, displayName: m.displayName })),
                            ]
                          : approvedMembers.map((m) => ({
                              uid: m.uid,
                              displayName: m.displayName,
                            }));
                      const autoClass = row.amountKes
                        ? classifyIncomingMpesaAmount(row.amountKes, groupConfig)
                        : null;

                      return (
                        <tr key={row.rowIndex} className="align-top hover:bg-[#FAFAF8] dark:hover:bg-[#1E3125]">
                          <td className="py-2.5 pr-2">
                            <input
                              type="checkbox"
                              checked={row.includeForPost}
                              disabled={hasDupCode || isSent}
                              onChange={() =>
                                setBatchEntries((prev) =>
                                  prev.map((e) =>
                                    e.rowIndex === row.rowIndex
                                      ? { ...e, includeForPost: !e.includeForPost }
                                      : e
                                  )
                                )
                              }
                              aria-label={`Include row ${row.rowIndex + 1}`}
                            />
                          </td>
                          <td className="py-2.5 pr-3 whitespace-nowrap">
                            <div className="font-mono-num font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                              {row.code || 'NO CODE'}
                            </div>
                            <span
                              className={`text-[10px] font-semibold uppercase ${
                                row.direction === 'received'
                                  ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                                  : row.direction === 'sent'
                                    ? 'text-red-700 dark:text-red-400'
                                    : 'text-[#A56D0A] dark:text-[#FBBF24]'
                              }`}
                            >
                              {row.direction}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 whitespace-nowrap font-mono-num text-[#14231B] dark:text-[#EAF2EC]">
                            <div className="font-semibold">
                              {row.amountKes ? formatKes(row.amountKes) : 'N/A'}
                            </div>
                            <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                              {row.txDate || 'No date'} {row.txTime || ''}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3 text-[#14231B] dark:text-[#EAF2EC]">
                            <div>{row.senderName || 'Not detected'}</div>
                            {row.senderPhone && (
                              <div className="font-mono-num text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                                {row.senderPhone}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 pr-3">
                            <select
                              value={row.selectedMemberUid}
                              onChange={(e) => {
                                const nextUid = e.target.value;
                                const nextMember = approvedMembers.find((m) => m.uid === nextUid);
                                setBatchEntries((prev) =>
                                  prev.map((entry) =>
                                    entry.rowIndex === row.rowIndex
                                      ? {
                                          ...entry,
                                          selectedMemberUid: nextUid,
                                          selectedMemberName: nextMember?.displayName || '',
                                        }
                                      : entry
                                  )
                                );
                              }}
                              className="px-2 py-1.5 min-h-[34px] rounded border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-[11px] max-w-[210px]"
                            >
                              <option value="">
                                {row.matchStatus === 'ambiguous'
                                  ? '-- Choose Matching Member --'
                                  : '-- Select Member --'}
                              </option>
                              {selectOptions.map((opt) => (
                                <option key={opt.uid} value={opt.uid}>
                                  {opt.displayName}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-2.5 space-y-1 max-w-xs">
                            {autoClass && (
                              <div className="text-[11px] font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                                {autoClass.label}
                              </div>
                            )}
                            {row.flags.length === 0 ? (
                              <span className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                                Clear for detection queue
                              </span>
                            ) : (
                              <div className="flex flex-wrap gap-1">
                                {row.flags.map((flag) => (
                                  <span
                                    key={flag}
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                      flag === 'DUPLICATE TRANSACTION CODE' ||
                                      flag === 'POSSIBLE DUPLICATE MESSAGE'
                                        ? 'bg-red-100 dark:bg-red-950/60 text-red-800 dark:text-red-300'
                                        : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                                    }`}
                                  >
                                    {flag}
                                  </span>
                                ))}
                              </div>
                            )}
                            {row.flagReasons.length > 0 && (
                              <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                                {row.flagReasons.join(' · ')}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'members' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                  <Users className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                  Member Financial Standing &amp;{' '}
                  {weekInfo.weekNumber > 0
                    ? `Week ${weekInfo.weekNumber} Status`
                    : `Cycle Starts ${weekInfo.weekStartIso}`}
                </h2>
                <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                  Live breakdown of Individual Savings, Growth allocation, weekly pace since{' '}
                  {groupConfig.groupStartDate}, and loan exposure.
                </p>
              </div>
            </div>

            {memberStandings.length === 0 ? (
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] py-8 text-center border border-dashed border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg">
                No approved members in directory yet. Approve member accounts in the Chairperson panel first.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2]">
                      <th className="py-2.5 pr-3 font-semibold">Member</th>
                      <th className="py-2.5 pr-3 font-semibold">
                        {weekInfo.weekNumber > 0 ? `Week ${weekInfo.weekNumber}` : 'Pre-Launch'}
                      </th>
                      <th className="py-2.5 pr-3 text-right font-semibold">Pace / Balance</th>
                      <th className="py-2.5 pr-3 text-right font-semibold">Savings ({groupConfig.savingsPercentage}%)</th>
                      <th className="py-2.5 pr-3 text-right font-semibold">Growth ({groupConfig.growthPercentage}%)</th>
                      <th className="py-2.5 pr-3 text-right font-semibold">Total Paid</th>
                      <th className="py-2.5 pr-3 text-right font-semibold">Loan Due</th>
                      <th className="py-2.5 pr-3 font-semibold">Last Paid</th>
                      <th className="py-2.5 text-right font-semibold">Quick Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                    {memberStandings.map(({ member, summary, weeklyStatus, lastContributionDate }) => (
                      <tr key={member.uid} className="hover:bg-[#FAFAF8] dark:hover:bg-[#1E3125]">
                        <td className="py-3 pr-3">
                          <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                            {member.displayName}
                          </div>
                          <div className="font-mono-num text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                            {member.memberCode} · {member.role}
                          </div>
                        </td>
                        <td className="py-3 pr-3 whitespace-nowrap">
                          {weeklyStatus.paidThisWeek ? (
                            <span className="font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                              Paid ({formatKes(weeklyStatus.paidThisWeekKes)})
                            </span>
                          ) : weeklyStatus.weekNumber <= 0 ? (
                            <span className="font-semibold text-[#4B5E52] dark:text-[#9DB0A2]">
                              Starts {weeklyStatus.weekStartIso}
                            </span>
                          ) : (
                            <span className="font-semibold text-[#A56D0A] dark:text-[#FBBF24]">
                              Not paid yet
                            </span>
                          )}
                        </td>
                        <td className="py-3 pr-3 text-right font-mono-num whitespace-nowrap">
                          {weeklyStatus.behindKes > 0 ? (
                            <span className="text-red-700 dark:text-red-400 font-semibold">
                              Behind {formatKes(weeklyStatus.behindKes)}
                            </span>
                          ) : (
                            <span className="text-[#0E6B38] dark:text-[#6EE7A0] font-semibold">
                              Up to date
                            </span>
                          )}
                        </td>
                        <td className="py-3 pr-3 text-right font-mono-num font-semibold text-[#0E6B38] dark:text-[#6EE7A0] whitespace-nowrap">
                          {formatKes(summary.individualSavingsBalanceKes)}
                        </td>
                        <td className="py-3 pr-3 text-right font-mono-num text-[#A56D0A] dark:text-[#FBBF24] whitespace-nowrap">
                          {formatKes(summary.growthAllocatedFromMemberKes)}
                        </td>
                        <td className="py-3 pr-3 text-right font-mono-num whitespace-nowrap text-[#14231B] dark:text-[#EAF2EC]">
                          {formatKes(summary.totalContributedKes)}
                        </td>
                        <td className="py-3 pr-3 text-right font-mono-num whitespace-nowrap text-[#14231B] dark:text-[#EAF2EC]">
                          {formatKes(summary.outstandingLoanKes)}
                        </td>
                        <td className="py-3 pr-3 font-mono-num text-[#4B5E52] dark:text-[#9DB0A2] whitespace-nowrap">
                          {lastContributionDate}
                        </td>
                        <td className="py-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            disabled={
                              complianceAlertBusyUid === member.uid ||
                              (!weeklyStatus.paidThisWeek
                                ? false
                                : summary.penaltiesAssessedKes - summary.penaltiesPaidKes <= 0)
                            }
                            onClick={() =>
                              void handleSendSingleComplianceAlert({
                                member,
                                missingWeeklyKes: weeklyStatus.paidThisWeek
                                  ? 0
                                  : groupConfig.weeklyContributionKes,
                                unpaidPenaltyKes: Math.max(
                                  0,
                                  summary.penaltiesAssessedKes - summary.penaltiesPaidKes
                                ),
                              })
                            }
                            className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[36px] rounded-md border border-[#0E6B38] dark:border-[#6EE7A0] text-[#0E6B38] dark:text-[#6EE7A0] font-semibold hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer disabled:opacity-40"
                          >
                            <Bell className="w-3.5 h-3.5" />
                            {complianceAlertBusyUid === member.uid
                              ? 'Sending...'
                              : 'Send SAVA Reminder'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Weekly Defaulter & Compliance Analysis */}
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                  Defaulter &amp; Compliance Analysis ({complianceAnalysis.from} to{' '}
                  {complianceAnalysis.to})
                </h3>
                <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                  Filters unpaid weekly contributions ({complianceAnalysis.expectedWeeksInRange}{' '}
                  week(s) · {formatKes(complianceAnalysis.expectedContributionKes)} expected) and
                  confirmed unpaid meeting penalties.
                </p>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <div>
                  <label className="block text-[10px] font-semibold mb-1 text-[#4B5E52] dark:text-[#9DB0A2]">
                    From
                  </label>
                  <input
                    type="date"
                    value={complianceStartDate}
                    onChange={(e) => setComplianceStartDate(e.target.value)}
                    className="px-2.5 py-1.5 min-h-[36px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-xs font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold mb-1 text-[#4B5E52] dark:text-[#9DB0A2]">
                    To
                  </label>
                  <input
                    type="date"
                    value={complianceEndDate}
                    onChange={(e) => setComplianceEndDate(e.target.value)}
                    className="px-2.5 py-1.5 min-h-[36px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-xs font-mono-num"
                  />
                </div>
                <button
                  type="button"
                  disabled={complianceAlertBusyUid === 'BULK' || !isOnline}
                  onClick={() => void handleSendBulkComplianceAlerts()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[36px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  <Bell className="w-3.5 h-3.5" />
                  {complianceAlertBusyUid === 'BULK'
                    ? 'Sending Alerts...'
                    : 'Notify All Unpaid Defaulters (SAVA Alert)'}
                </button>
                <a
                  href={getWhatsAppShareUrl(
                    [
                      `*SUCCESS ALLIES — PAID & UNPAID STANDINGS (${complianceAnalysis.from} to ${complianceAnalysis.to})*`,
                      `Paid / Compliant: ${
                        complianceAnalysis.rows
                          .filter((r) => r.totalArrearsKes <= 0)
                          .map((r) => r.member.displayName)
                          .join(', ') || 'None yet'
                      }`,
                      `Not Yet Paid / Arrears: ${
                        complianceAnalysis.rows
                          .filter((r) => r.totalArrearsKes > 0)
                          .map((r) => `${r.member.displayName} (${formatKes(r.totalArrearsKes)})`)
                          .join(', ') || 'All members compliant!'
                      }`,
                      `Please clear balances via AllyMember *334# in the Success Allies portal.`,
                    ].join('\n')
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] rounded-lg border border-[#0E6B38] dark:border-[#6EE7A0] text-[#0E6B38] dark:text-[#6EE7A0] text-xs font-semibold hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>Share Draft to WhatsApp</span>
                </a>
                <button
                  type="button"
                  onClick={() =>
                    void exportContributionStandingsPdf({
                      title: 'CONTRIBUTION COMPLIANCE & DEFAULTER REPORT',
                      periodLabel: `${complianceAnalysis.from} to ${complianceAnalysis.to}`,
                      targetKes: complianceAnalysis.expectedContributionKes,
                      collectedKes: complianceAnalysis.rows.reduce(
                        (s, r) => s + r.periodContribKes,
                        0
                      ),
                      expectedKes:
                        complianceAnalysis.rows.length *
                        complianceAnalysis.expectedContributionKes,
                      rows: complianceAnalysis.rows.map((r) => ({
                        memberName: r.member.displayName,
                        memberCode: r.member.memberCode,
                        paidAmountKes: r.periodContribKes,
                        missingAmountKes: r.missingContributionKes,
                        unpaidPenaltyKes: r.unpaidPenaltyKes,
                        statusLabel: r.totalArrearsKes > 0 ? 'Unpaid / Behind' : 'Compliant',
                      })),
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#14231B] dark:text-[#EAF2EC] text-xs font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export PDF</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['all', `All Members (${complianceAnalysis.rows.length})`],
                  [
                    'defaulters_only',
                    `Defaulters / Unpaid (${complianceAnalysis.rows.filter((r) => r.totalArrearsKes > 0).length})`,
                  ],
                  [
                    'unpaid_penalties',
                    `Unpaid Penalties (${complianceAnalysis.rows.filter((r) => r.unpaidPenaltyKes > 0).length})`,
                  ],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setComplianceFilter(k)}
                  className={`px-2.5 py-1.5 min-h-[34px] rounded-lg border text-[11px] font-semibold cursor-pointer ${
                    complianceFilter === k
                      ? 'bg-[#0E6B38] text-white border-[#0E6B38]'
                      : 'border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            {complianceAlertMsg && (
              <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-xs text-emerald-900 dark:text-emerald-200">
                {complianceAlertMsg}
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2]">
                    <th className="py-2 pr-3 font-semibold">Member</th>
                    <th className="py-2 pr-3 text-right font-semibold">Paid in Period</th>
                    <th className="py-2 pr-3 text-right font-semibold">Missing Weekly</th>
                    <th className="py-2 pr-3 text-right font-semibold">Unpaid Penalties</th>
                    <th className="py-2 pr-3 text-right font-semibold">Total Arrears</th>
                    <th className="py-2 text-right font-semibold">SAVA Alert</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                  {complianceAnalysis.rows
                    .filter((r) =>
                      complianceFilter === 'defaulters_only'
                        ? r.totalArrearsKes > 0
                        : complianceFilter === 'unpaid_penalties'
                          ? r.unpaidPenaltyKes > 0
                          : true
                    )
                    .map((row) => (
                      <tr key={row.member.uid} className="hover:bg-[#FAFAF8] dark:hover:bg-[#1E3125]">
                        <td className="py-2.5 pr-3 font-medium text-[#14231B] dark:text-[#EAF2EC]">
                          {row.member.displayName}{' '}
                          <span className="text-[11px] font-mono-num text-[#4B5E52] dark:text-[#9DB0A2]">
                            ({row.member.memberCode})
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono-num">
                          {formatKes(row.periodContribKes)}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono-num font-semibold text-[#A56D0A] dark:text-[#FBBF24]">
                          {formatKes(row.missingContributionKes)}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono-num font-semibold text-red-700 dark:text-red-400">
                          {formatKes(row.unpaidPenaltyKes)}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono-num font-bold">
                          {row.totalArrearsKes > 0 ? (
                            <span className="text-red-700 dark:text-red-400">
                              {formatKes(row.totalArrearsKes)}
                            </span>
                          ) : (
                            <span className="text-[#0E6B38] dark:text-[#6EE7A0]">Compliant</span>
                          )}
                        </td>
                        <td className="py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            disabled={
                              row.totalArrearsKes <= 0 ||
                              complianceAlertBusyUid === row.member.uid ||
                              !isOnline
                            }
                            onClick={() =>
                              void handleSendSingleComplianceAlert({
                                member: row.member,
                                missingWeeklyKes: row.missingContributionKes,
                                unpaidPenaltyKes: row.unpaidPenaltyKes,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[32px] rounded border border-[#0E6B38] dark:border-[#6EE7A0] text-[#0E6B38] dark:text-[#6EE7A0] text-[11px] font-semibold disabled:opacity-40 cursor-pointer"
                          >
                            <Bell className="w-3 h-3" />
                            Send SAVA Alert
                          </button>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>

          {monthlyMatrix.months.length > 0 && monthlyMatrix.rows.length > 0 && (
            <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-3">
              <div>
                <h3 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                  Monthly Contributions Matrix (Recent {monthlyMatrix.months.length} Months)
                </h3>
                <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                  Paid amounts per month compared with expected target ({formatKes(groupConfig.weeklyContributionKes)}/wk).
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2]">
                      <th className="py-2 pr-3 font-semibold">Member</th>
                      {monthlyMatrix.months.map((mo) => (
                        <th key={mo.ym} className="py-2 px-2 text-right font-semibold whitespace-nowrap">
                          <div>{mo.label}</div>
                          <div className="font-mono-num text-[10px] font-normal">
                            Target {formatKes(mo.expectedPerMemberKes)}
                          </div>
                        </th>
                      ))}
                      <th className="py-2 pl-3 text-right font-semibold">Total Paid</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                    {monthlyMatrix.rows.map((row) => (
                      <tr key={row.uid} className="hover:bg-[#FAFAF8] dark:hover:bg-[#1E3125]">
                        <td className="py-2.5 pr-3 font-medium text-[#14231B] dark:text-[#EAF2EC] whitespace-nowrap">
                          {row.displayName}
                        </td>
                        {monthlyMatrix.months.map((mo) => {
                          const paid = row.byMonth[mo.ym] || 0;
                          const met = paid >= mo.expectedPerMemberKes;
                          return (
                            <td
                              key={mo.ym}
                              className={`py-2.5 px-2 text-right font-mono-num whitespace-nowrap ${
                                met
                                  ? 'text-[#0E6B38] dark:text-[#6EE7A0] font-semibold'
                                  : paid > 0
                                    ? 'text-[#A56D0A] dark:text-[#FBBF24]'
                                    : 'text-[#4B5E52] dark:text-[#9DB0A2]'
                              }`}
                            >
                              {formatKes(paid)}
                            </td>
                          );
                        })}
                        <td className="py-2.5 pl-3 text-right font-mono-num font-bold text-[#14231B] dark:text-[#EAF2EC] whitespace-nowrap">
                          {formatKes(row.totalPaidKes)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Member M-Pesa Names & Aliases Manager */}
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                  <Users className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                  Member M-Pesa Names &amp; Aliases Manager
                </h2>
                <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                  Configure the official M-Pesa account name and matching aliases for each member. Allies Treasurer uses these aliases to automatically match incoming SMS and post payments without manual review.
                </p>
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[#4B5E52] dark:text-[#9DB0A2]" />
                <input
                  type="text"
                  value={aliasSearchQuery}
                  onChange={(e) => setAliasSearchQuery(e.target.value)}
                  placeholder="Search member or alias..."
                  className="w-full pl-8 pr-3 py-1.5 min-h-[36px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-xs text-[#14231B] dark:text-[#EAF2EC]"
                />
              </div>
            </div>

            {aliasMsg && (
              <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{aliasMsg}</span>
              </div>
            )}

            {aliasErr && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-800 dark:text-red-200">
                {aliasErr}
              </div>
            )}

            <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg overflow-hidden">
              {approvedMembers
                .filter((m) => {
                  if (!aliasSearchQuery.trim()) return true;
                  const q = aliasSearchQuery.toLowerCase();
                  return (
                    m.displayName.toLowerCase().includes(q) ||
                    m.memberCode.toLowerCase().includes(q) ||
                    (m.mpesaName || '').toLowerCase().includes(q) ||
                    (m.aliases || []).some((a) => a.toLowerCase().includes(q))
                  );
                })
                .map((member) => {
                  const curName = aliasMpesaNames[member.uid] !== undefined ? aliasMpesaNames[member.uid] : (member.mpesaName || '');
                  const curAliasesStr = aliasStrings[member.uid] !== undefined ? aliasStrings[member.uid] : (member.aliases || []).join(', ');
                  const isSaving = aliasBusyUid === member.uid;

                  return (
                    <div
                      key={member.uid}
                      className="p-4 bg-white dark:bg-[#18271D] hover:bg-[#FAFAF8] dark:hover:bg-[#1E3125] flex flex-col lg:flex-row lg:items-center justify-between gap-4 text-xs"
                    >
                      <div className="space-y-1 lg:w-1/4">
                        <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                          {member.displayName}
                        </div>
                        <div className="font-mono-num text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                          {member.memberCode} · {member.role}
                        </div>
                        {member.aliases && member.aliases.length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-1">
                            {member.aliases.map((al, idx) => (
                              <span
                                key={idx}
                                className="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/40 text-[10px] text-[#0E6B38] dark:text-[#6EE7A0] border border-emerald-200 dark:border-emerald-800"
                              >
                                {al}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 flex-1">
                        <div>
                          <label className="block text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] mb-1 font-semibold">
                            M-Pesa Registered Full Name
                          </label>
                          <input
                            type="text"
                            value={curName}
                            onChange={(e) =>
                              setAliasMpesaNames((prev) => ({ ...prev, [member.uid]: e.target.value }))
                            }
                            placeholder="e.g. JOHN DOE"
                            className="w-full px-3 py-1.5 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-xs text-[#14231B] dark:text-[#EAF2EC]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] mb-1 font-semibold">
                            Matching Aliases (Comma-separated)
                          </label>
                          <input
                            type="text"
                            value={curAliasesStr}
                            onChange={(e) =>
                              setAliasStrings((prev) => ({ ...prev, [member.uid]: e.target.value }))
                            }
                            placeholder="e.g. J. DOE, JOHN D, JDOE"
                            className="w-full px-3 py-1.5 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-xs text-[#14231B] dark:text-[#EAF2EC]"
                          />
                        </div>
                      </div>

                      <div className="lg:self-end">
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => void handleSaveMemberAliases(member)}
                          className="w-full sm:w-auto px-4 py-2 min-h-[38px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white font-semibold cursor-pointer disabled:opacity-60 whitespace-nowrap"
                        >
                          {isSaving ? 'Saving...' : 'Save Aliases'}
                        </button>
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
      )}

      {subTab === 'money_flow' && (
        <MoneyFlowCommandCenter
          mode="treasurer"
          members={approvedMembers.map((m) => ({
            uid: m.uid,
            displayName: m.displayName,
            memberCode: m.memberCode,
          }))}
          contributions={contributions}
          transactions={transactions}
          repayments={repayments}
          paymentRequests={paymentRequests}
          treasurerSubmissions={treasurerSubmissions}
          groupConfig={groupConfig}
          manualMshwariHoldingsKes={treasuryTotals.manualMshwariHoldingsKes}
          currentWeekMondayIso={currentWeekInfo.weekMonday}
        />
      )}

      {subTab === 'ledger' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-12">
            <LedgerTrendsChart
              contributions={contributions}
              transactions={transactions}
              attendanceRecords={attendanceRecords}
              approvedMemberCount={approvedMembers.length}
              groupStartDate={groupConfig.groupStartDate}
            />
          </div>
          <div className="lg:col-span-12 bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
            <div className="p-3 rounded-lg bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
              All ordinary ledger entries &amp; offline/emergency manual entries are recorded exclusively via the <strong>Allies Treasurer</strong> Android app or the Payment Verification queue. Audit-logged reversals remain available on posted website ledger lines below.
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                  Immutable General Ledger
                </h2>
                <span className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                  Deletions disabled · Use Reversal for corrections
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#4B5E52] dark:text-[#9DB0A2] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={ledgerSearch}
                    onChange={(e) => setLedgerSearch(e.target.value)}
                    placeholder="Search member or ref..."
                    className="pl-8 pr-3 py-1.5 min-h-[36px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs w-44"
                  />
                </div>
                <select
                  value={ledgerFundFilter}
                  onChange={(e) =>
                    setLedgerFundFilter(e.target.value as 'all' | LedgerTransaction['fundCategory'])
                  }
                  className="px-2.5 py-1.5 min-h-[36px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC]"
                >
                  <option value="all">All Buckets</option>
                  <option value="individual_savings">Individual Savings</option>
                  <option value="group_growth">Group Growth</option>
                  <option value="mshwari_holding">M-Shwari Holding</option>
                  <option value="penalty_income">Penalty Income</option>
                  <option value="interest_income">Interest Income</option>
                  <option value="loan_receivable">Loan Receivable</option>
                  <option value="expense">Expense</option>
                </select>
              </div>
            </div>

            {revTarget && (
              <form
                onSubmit={handleConfirmReversal}
                className="p-4 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 space-y-2.5"
              >
                <div className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                  Reverse transaction {revTarget.referenceNumber} ({formatKes(revTarget.amountKes)})
                </div>
                {revTarget.receiptNumber && (
                  <p className="text-[11px] text-amber-900/90 dark:text-amber-200/90">
                    Reversing this transaction also voids active receipt {revTarget.receiptNumber} and
                    marks the linked contribution reversed. If this was a 75%/25% split contribution,
                    also reverse the companion split entry if needed.
                  </p>
                )}
                <input
                  required
                  minLength={3}
                  value={revReason}
                  onChange={(e) => setRevReason(e.target.value)}
                  placeholder="Enter audit reason for reversal..."
                  className="w-full px-3 py-2 rounded border border-amber-300 dark:border-amber-800 bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                />
                {revErr && (
                  <div className="p-2 rounded bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-[11px] text-red-800 dark:text-red-200">
                    {revErr}
                  </div>
                )}
                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={revBusy}
                    className="px-3 py-2 min-h-[38px] rounded bg-amber-800 text-white text-xs font-semibold cursor-pointer"
                  >
                    {revBusy ? 'Reversing...' : 'Post Reversal Entry'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRevTarget(null);
                      setRevErr('');
                    }}
                    className="px-3 py-2 min-h-[38px] rounded border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}

            {filteredLedger.length === 0 ? (
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] py-8 text-center border border-dashed border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg">
                No matching ledger transactions found.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2]">
                      <th className="py-2 pr-3">Date</th>
                      <th className="py-2 pr-3">Account</th>
                      <th className="py-2 pr-3">Category / Ref</th>
                      <th className="py-2 pr-3 text-right">Amount</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                    {filteredLedger.map((t) => (
                      <tr key={t.id} className="hover:bg-[#FAFAF8] dark:hover:bg-[#1E3125]">
                        <td className="py-2.5 pr-3 font-mono-num whitespace-nowrap text-[#14231B] dark:text-[#EAF2EC]">
                          {t.transactionDate}
                        </td>
                        <td className="py-2.5 pr-3 font-medium text-[#14231B] dark:text-[#EAF2EC]">
                          {t.memberName}
                        </td>
                        <td className="py-2.5 pr-3 text-[#4B5E52] dark:text-[#9DB0A2]">
                          <div>{t.fundCategory.replace(/_/g, ' ')} · {t.type.replace(/_/g, ' ')}</div>
                          <div className="font-mono-num text-[11px]">{t.referenceNumber}</div>
                        </td>
                        <td
                          className={`py-2.5 pr-3 text-right font-mono-num font-semibold whitespace-nowrap ${
                            t.direction === 'credit'
                              ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                              : 'text-red-700 dark:text-red-400'
                          }`}
                        >
                          {t.direction === 'credit' ? '+' : '-'}
                          {formatKes(t.amountKes)}
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap text-[#4B5E52] dark:text-[#9DB0A2]">
                          {t.status}
                        </td>
                        <td className="py-2.5 text-right whitespace-nowrap">
                          {t.status === 'posted' && t.type !== 'reversal' && (
                            <button
                              type="button"
                              onClick={() => setRevTarget(t)}
                              className="inline-flex items-center gap-1 text-amber-800 dark:text-amber-300 hover:underline font-semibold cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                              Reverse
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'loans' && (
        <div className="space-y-6">
          {/* Loan Management Pool Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4">
              <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                Available Uncommitted Lending Pool
              </div>
              <div className="font-mono-num text-lg font-bold text-[#0E6B38] dark:text-[#6EE7A0] mt-1">
                {formatKes(treasuryTotals.availableUncommittedLendingFundsKes)}
              </div>
            </div>
            <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4">
              <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                Stage 1 Review / Chair Queue
              </div>
              <div className="font-mono-num text-lg font-bold text-[#A56D0A] dark:text-[#FBBF24] mt-1">
                {stage1Queue.length} / {awaitingChairLoans.length}
              </div>
            </div>
            <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4">
              <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                Active / Overdue Loans
              </div>
              <div className="font-mono-num text-lg font-bold text-[#14231B] dark:text-[#EAF2EC] mt-1">
                {activeOrOverdueLoans.length} (
                {activeOrOverdueLoans.filter((x) => x.position.isOverdue).length} overdue)
              </div>
            </div>
            <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4">
              <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                Clearance Pending / Cleared
              </div>
              <div className="font-mono-num text-lg font-bold text-[#0E6B38] dark:text-[#6EE7A0] mt-1">
                {clearancePendingLoans.length} / {clearedLoans.length}
              </div>
            </div>
          </div>

          {/* SAVA Financial Intelligence (Verified Cooperative Ledger Only — Zero Private SMS Access) */}
          {(() => {
            const intel = computeTreasurerFinancialIntelligence({
              members: approvedMembers,
              groupConfig,
              transactions,
              contributions,
              loans,
              repayments,
            });
            return (
              <div className="bg-white dark:bg-[#18271D] border-2 border-[#0E6B38]/25 dark:border-[#6EE7A0]/25 rounded-xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#0E6B38] dark:text-[#6EE7A0]">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      SAVA Financial Intelligence (Ledger-Only Group Readiness)
                    </div>
                    <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                      {intel.isLoanProgrammeActive
                        ? 'Active Loan Portfolio Readiness & Pool Adequacy'
                        : `Pre-Activation Readiness Overview (Disbursements Open ${intel.loanActivationDateIso})`}
                    </h2>
                    <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                      Calculated solely from verified group savings (75%), growth capital (25%), weekly contribution consistency, and penalties. Private member SMS telemetry remains invisible to officers.
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                      Pool Adequacy Ratio
                    </div>
                    <div className="font-mono-num text-xl font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
                      {intel.poolAdequacyRatioPct}%
                    </div>
                    <div className="text-[10px] text-[#4B5E52] dark:text-[#9DB0A2]">
                      Projected Demand: {formatKes(intel.projectedTotalEligibleDemandKes)}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-xs">
                  {(['Excellent', 'Good', 'Moderate', 'High Risk', 'Very High Risk'] as const).map((tier) => (
                    <div
                      key={tier}
                      className="p-2.5 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30]"
                    >
                      <div className="text-[10px] text-[#4B5E52] dark:text-[#9DB0A2]">{tier}</div>
                      <div className="font-mono-num font-bold text-[#14231B] dark:text-[#EAF2EC]">
                        {intel.categoryDistribution[tier]} member(s)
                      </div>
                    </div>
                  ))}
                  <div className="p-2.5 rounded-lg bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900">
                    <div className="text-[10px] text-amber-900 dark:text-amber-300">Review Flags</div>
                    <div className="font-mono-num font-bold text-amber-950 dark:text-amber-200">
                      {intel.flaggedMembersCount} flagged
                    </div>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#DCE5DC] dark:border-[#2A3D30] text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                        <th className="py-2 pr-3">Member</th>
                        <th className="py-2 pr-3 text-right">Verified Savings</th>
                        <th className="py-2 pr-3 text-right">Weekly %</th>
                        <th className="py-2 pr-3 text-right">Ledger Score</th>
                        <th className="py-2 pr-3 text-right">Current Limit</th>
                        <th className="py-2 pr-3 text-right">Projected Post-{intel.loanActivationDateIso}</th>
                        <th className="py-2">Readiness Flag</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                      {intel.memberReadinessRows.slice(0, 12).map((row) => (
                        <tr key={row.memberUid}>
                          <td className="py-2 pr-3 font-medium text-[#14231B] dark:text-[#EAF2EC]">
                            {row.memberName}{' '}
                            <span className="font-mono-num text-[10px] text-[#4B5E52] dark:text-[#9DB0A2]">
                              ({row.memberCode})
                            </span>
                          </td>
                          <td className="py-2 pr-3 text-right font-mono-num">
                            {formatKes(row.verifiedSavingsKes)}
                          </td>
                          <td className="py-2 pr-3 text-right font-mono-num">
                            {row.contributionReliabilityPct}%
                          </td>
                          <td className="py-2 pr-3 text-right font-mono-num font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
                            {row.ledgerCreditScore}/100 ({row.category})
                          </td>
                          <td className="py-2 pr-3 text-right font-mono-num">
                            {intel.isLoanProgrammeActive ? formatKes(row.currentAvailableLimitKes) : 'KSh 0.00'}
                          </td>
                          <td className="py-2 pr-3 text-right font-mono-num">
                            {formatKes(row.projectedPostActivationLimitKes)}
                          </td>
                          <td className="py-2">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                                row.reviewFlag === 'Healthy'
                                  ? 'bg-emerald-50 dark:bg-emerald-950/40 text-[#0E6B38] dark:text-[#6EE7A0]'
                                  : 'bg-amber-50 dark:bg-amber-950/40 text-[#A56D0A] dark:text-[#FBBF24]'
                              }`}
                            >
                              {row.reviewFlag}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}

          {loanActionErr && (
            <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-800 dark:text-red-200">
              {loanActionErr}
            </div>
          )}
          {loanActionMsg && (
            <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-xs text-emerald-900 dark:text-emerald-200 space-y-2">
              <div>{loanActionMsg}</div>
              {lastDisbursedReceipt && (
                <button
                  type="button"
                  onClick={() =>
                    void exportLoanDisbursementReceiptPdf({
                      receiptNumber: lastDisbursedReceipt.receiptNumber,
                      loan: lastDisbursedReceipt.loan,
                      memberCode:
                        approvedMembers.find((m) => m.uid === lastDisbursedReceipt.loan.memberUid)
                          ?.memberCode || 'Verified Member',
                      disbursedDate: lastDisbursedReceipt.disbursedDate,
                      disbursedAmountKes: lastDisbursedReceipt.disbursedAmountKes,
                      disbursementRef: lastDisbursedReceipt.disbursementRef,
                      treasurerName: currentUser.displayName,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#0E6B38] text-white text-[11px] font-semibold cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download Loan Disbursement Receipt PDF ({lastDisbursedReceipt.receiptNumber})
                </button>
              )}
            </div>
          )}

          {/* Queue 1: Stage 1 Treasurer Assessment & Review */}
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
            <div>
              <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                1. Loan Assessment &amp; Stage 1 Treasurer Review ({stage1Queue.length})
              </h2>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                Verify savings (75% share only), SAVA /100 rating, 3% reducing-balance schedule, and
                uncommitted pool before recommending to Chairperson. Stage 1 review never approves or
                disburses automatically.
              </p>
            </div>

            {stage1Queue.length === 0 ? (
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] py-4">
                No loan applications awaiting Stage 1 Treasurer review.
              </p>
            ) : (
              <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                {stage1Queue.map((l) => {
                  const id = l.id || '';
                  const applicant = approvedMembers.find((m) => m.uid === l.memberUid);
                  const assessment = assessMemberLoanCapacity({
                    member: applicant || {
                      uid: l.memberUid,
                      displayName: l.memberName,
                      joinedDate: '',
                    },
                    groupConfig,
                    transactions,
                    contributions,
                    loans,
                    repayments,
                    minutes,
                    declaredMonthlyCapacityKes: l.declaredMonthlyCapacityKes,
                  });
                  const draftPrincipal = Number(
                    stage1PrincipalDrafts[id] ?? l.principalKes
                  );
                  const draftInstallment = Number(
                    stage1InstallmentDrafts[id] ?? (l.proposedInstallmentKes || l.principalKes)
                  );
                  const sim = simulateReducingBalanceSchedule({
                    principalKes: draftPrincipal,
                    monthlyRatePercent: 3,
                    installmentKes: draftInstallment,
                    frequency: l.repaymentFrequency || 'monthly',
                    declaredMonthlyCapacityKes: l.declaredMonthlyCapacityKes,
                  });
                  const isSelf = l.memberUid === currentUser.uid;
                  const busy = loanBusyId === id;

                  return (
                    <div key={id} className="py-4 space-y-3 text-xs">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex items-center gap-3 min-w-0">
                          <MemberAvatar
                            src={
                              applicant?.profilePictureUrl ||
                              allUsers.find((u) => u.uid === l.memberUid)?.profilePictureUrl
                            }
                            name={l.memberName}
                            size="sm"
                          />
                          <div>
                            <div className="font-semibold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                              {l.memberName}{' '}
                              <span className="font-mono-num text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                                ({applicant?.memberCode || 'Member'})
                              </span>
                            </div>
                            <div className="text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                              Requested:{' '}
                              <strong className="font-mono-num text-[#0E6B38] dark:text-[#6EE7A0]">
                                {formatKes(l.principalKes)}
                              </strong>{' '}
                              · Income source: {l.repaymentSourceCategory || 'Declared plan'} ·
                              Capacity: {formatKes(l.declaredMonthlyCapacityKes || 0)}/mo · Frequency:{' '}
                              {l.repaymentFrequency || 'monthly'}
                            </div>
                            <div className="text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                              Purpose: {l.purpose}
                            </div>
                          </div>
                        </div>
                        <span className="px-2.5 py-1 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-semibold">
                          {l.status.replace(/_/g, ' ').toUpperCase()}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 p-3 rounded-lg bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30]">
                        <div>
                          <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                            SAVA Rating (Preliminary)
                          </div>
                          <div className="font-mono-num font-bold text-[#14231B] dark:text-[#EAF2EC]">
                            {assessment.rating.totalScore}/100
                          </div>
                          <div className="text-[10px] text-[#4B5E52] dark:text-[#9DB0A2]">
                            {assessment.rating.repaymentHistoryLabel}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                            Verified 75% Savings / 1x Cap
                          </div>
                          <div className="font-mono-num font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
                            {formatKes(assessment.verifiedIndividualSavingsKes)}
                          </div>
                          <div className="text-[10px] text-[#4B5E52] dark:text-[#9DB0A2]">
                            Recommended ceiling: {formatKes(assessment.recommendedCeilingKes)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                            12-Month Policy Check
                          </div>
                          <div
                            className={`font-semibold ${
                              assessment.eligible
                                ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                                : 'text-red-700 dark:text-red-400'
                            }`}
                          >
                            {assessment.eligible
                              ? 'Eligible'
                              : `Not eligible (${assessment.daysRemainingUntilEligible}d left)`}
                          </div>
                          <div className="text-[10px] text-[#4B5E52] dark:text-[#9DB0A2]">
                            Start: {assessment.groupStartDate}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                            3% Reducing Balance Sim
                          </div>
                          <div className="font-mono-num font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                            ~{sim.estimatedDurationMonths || '?'} mo · Int{' '}
                            {formatKes(sim.estimatedTotalInterestKes)}
                          </div>
                          <div
                            className={`text-[10px] font-semibold ${
                              sim.affordabilityFlag === 'unaffordable_review_required'
                                ? 'text-red-700 dark:text-red-400'
                                : 'text-[#0E6B38] dark:text-[#6EE7A0]'
                            }`}
                          >
                            {sim.affordabilityFlag.replace(/_/g, ' ')}
                          </div>
                        </div>
                      </div>

                      {isSelf ? (
                        <div className="p-2.5 rounded bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 text-amber-800 dark:text-amber-300 font-semibold">
                          Conflict-of-interest guard: You cannot review your own loan application.
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                            <div>
                              <label className="block text-[11px] font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                                Recommended Principal (KES)
                              </label>
                              <input
                                type="number"
                                min={1}
                                value={stage1PrincipalDrafts[id] ?? String(l.principalKes)}
                                onChange={(e) =>
                                  setStage1PrincipalDrafts((p) => ({ ...p, [id]: e.target.value }))
                                }
                                className="w-full px-2.5 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                                Amended Instalment (KES)
                              </label>
                              <input
                                type="number"
                                min={1}
                                value={
                                  stage1InstallmentDrafts[id] ??
                                  String(l.proposedInstallmentKes || '')
                                }
                                onChange={(e) =>
                                  setStage1InstallmentDrafts((p) => ({
                                    ...p,
                                    [id]: e.target.value,
                                  }))
                                }
                                className="w-full px-2.5 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                                Proposed Due Date
                              </label>
                              <input
                                type="date"
                                value={stage1DueDrafts[id] ?? l.dueDate ?? ''}
                                onChange={(e) =>
                                  setStage1DueDrafts((p) => ({ ...p, [id]: e.target.value }))
                                }
                                className="w-full px-2.5 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                                Treasurer Assessment Note
                              </label>
                              <input
                                maxLength={350}
                                value={stage1Notes[id] ?? ''}
                                onChange={(e) =>
                                  setStage1Notes((p) => ({ ...p, [id]: e.target.value }))
                                }
                                placeholder="Pool check, savings & schedule notes..."
                                className="w-full px-2.5 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC]"
                              />
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleStage1Review(l, 'recommend_approve')}
                              className="px-3.5 py-2 min-h-[38px] rounded-lg bg-[#0E6B38] text-white font-semibold cursor-pointer disabled:opacity-50"
                            >
                              Recommend Approve to Chairperson
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleStage1Review(l, 'clarification_requested')}
                              className="px-3.5 py-2 min-h-[38px] rounded-lg border border-amber-400 text-amber-800 dark:text-amber-300 font-semibold cursor-pointer disabled:opacity-50"
                            >
                              Request Clarification
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleStage1Review(l, 'recommend_reject')}
                              className="px-3.5 py-2 min-h-[38px] rounded-lg border border-red-300 dark:border-red-800 text-red-700 dark:text-red-400 font-semibold cursor-pointer disabled:opacity-50"
                            >
                              Recommend Reject to Chairperson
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

          {awaitingChairLoans.length > 0 && (
            <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-2.5 text-xs">
              <h3 className="font-display text-sm font-bold text-[#14231B] dark:text-[#EAF2EC]">
                2. Forwarded — Awaiting Chairperson Final Decision ({awaitingChairLoans.length})
              </h3>
              <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                {awaitingChairLoans.map((l) => (
                  <div key={l.id} className="py-2 flex flex-wrap justify-between gap-2">
                    <div>
                      <strong className="text-[#14231B] dark:text-[#EAF2EC]">{l.memberName}</strong> ·{' '}
                      <span className="font-mono-num">{formatKes(l.principalKes)}</span> · Treasurer:{' '}
                      {(l.treasurerRecommendation || 'forwarded').replace(/_/g, ' ')}
                    </div>
                    <span className="text-[#A56D0A] dark:text-[#FBBF24] font-semibold">
                      PENDING CHAIRPERSON DECISION
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Queues 3 & 4: Disbursement & Repayments */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-6 bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
              <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                3. Approved Loans Awaiting Disbursement ({approvedAwaitingDisbursement.length})
              </h2>
              {approvedAwaitingDisbursement.length === 0 ? (
                <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] py-4">
                  No Chairperson-approved loans awaiting payout.
                </p>
              ) : (
                <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                  {approvedAwaitingDisbursement.map((l) => {
                    const id = l.id || '';
                    const isSelf = l.memberUid === currentUser.uid;
                    return (
                      <div key={id} className="py-3.5 space-y-2.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <div className="font-semibold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                              {l.memberName}
                            </div>
                            <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                              Approved Principal:{' '}
                              <span className="font-mono-num font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
                                {formatKes(l.principalKes)}
                              </span>{' '}
                              · {l.interestRatePercent || 3}%/mo reducing balance
                            </div>
                          </div>
                        </div>
                        {isSelf ? (
                          <div className="text-amber-700 dark:text-amber-300 font-semibold">
                            Conflict-of-interest guard: You cannot disburse your own loan.
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <input
                              type="date"
                              value={disburseDateDrafts[id] || getTodayNairobiIso()}
                              onChange={(e) =>
                                setDisburseDateDrafts((p) => ({ ...p, [id]: e.target.value }))
                              }
                              className="px-2.5 py-1.5 rounded border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num"
                            />
                            <input
                              value={
                                disburseRefDrafts[id] ??
                                `LN-${id.slice(0, 6).toUpperCase() || 'DISB'}`
                              }
                              onChange={(e) =>
                                setDisburseRefDrafts((p) => ({ ...p, [id]: e.target.value }))
                              }
                              placeholder="M-Pesa / Payout Ref"
                              className="px-2.5 py-1.5 rounded border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC]"
                            />
                            <input
                              type="date"
                              value={disburseNextDueDrafts[id] ?? l.nextDueDate ?? l.dueDate ?? ''}
                              onChange={(e) =>
                                setDisburseNextDueDrafts((p) => ({ ...p, [id]: e.target.value }))
                              }
                              title="Next / First Instalment Due Date"
                              className="px-2.5 py-1.5 rounded border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num"
                            />
                            <button
                              type="button"
                              disabled={loanBusyId === id}
                              onClick={() => void handleDisburse(l)}
                              className="sm:col-span-3 px-3 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                            >
                              {loanBusyId === id
                                ? 'Disbursing...'
                                : 'Confirm Payout & Issue Disbursement Receipt'}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Existing Disbursed Receipts Quick Download */}
              {loans.some((l) => l.disbursementReceiptNumber) && (
                <div className="border-t border-[#DCE5DC] dark:border-[#2A3D30] pt-3 space-y-2">
                  <div className="text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                    Issued Loan Disbursement Receipts
                  </div>
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {loans
                      .filter((l) => l.disbursementReceiptNumber)
                      .map((l) => (
                        <div
                          key={`rcp-${l.id}`}
                          className="flex items-center justify-between text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]"
                        >
                          <span>
                            {l.memberName} · {l.disbursementReceiptNumber} (
                            {formatKes(l.disbursedAmountKes || l.principalKes)})
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              void exportLoanDisbursementReceiptPdf({
                                receiptNumber: l.disbursementReceiptNumber || '',
                                loan: l,
                                memberCode:
                                  approvedMembers.find((m) => m.uid === l.memberUid)?.memberCode ||
                                  'Verified Member',
                                disbursedDate: l.disbursedDate || getTodayNairobiIso(),
                                disbursedAmountKes: l.disbursedAmountKes || l.principalKes,
                                disbursementRef: l.disbursementRef || 'Recorded',
                                treasurerName: l.disbursedByName || currentUser.displayName,
                              })
                            }
                            className="inline-flex items-center gap-1 text-[#0E6B38] dark:text-[#6EE7A0] font-semibold hover:underline cursor-pointer"
                          >
                            <Download className="w-3 h-3" />
                            PDF
                          </button>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>

            <div className="lg:col-span-6 bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-3.5">
              <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                4. Automated Loan Repayments (3% Simple Reducing Balance)
              </h2>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
                Members initiate loan repayments directly from their Member Portal or <strong>AllyMember</strong> app, or send M-Pesa confirmations detected by <strong>Allies Treasurer</strong>. Upon clicking <strong>Verify &amp; Post to Ledger</strong> in the Payment Verification queue, accrued 3% reducing-balance interest is settled first and remaining funds reduce loan principal automatically.
              </p>
              <button
                type="button"
                onClick={() => setSubTab('contribute')}
                className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer"
              >
                <Smartphone className="w-4 h-4" />
                Open Payment Verification Queue ({pendingPaymentRequests.length + openTreasurerSubmissions.length} Pending)
              </button>
            </div>
          </div>

          {/* Queue 5: Active & Overdue Loan Monitoring + Dual-Officer Savings Recovery */}
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
            <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
              5. Active &amp; Overdue Loan Monitoring / Dual-Officer Savings Recovery ({activeOrOverdueLoans.length})
            </h2>
            {activeOrOverdueLoans.length === 0 ? (
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] py-4">
                No active disbursed or overdue loans currently running.
              </p>
            ) : (
              <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                {activeOrOverdueLoans.map(({ loan: l, position }) => {
                  const id = l.id || '';
                  const busy = loanBusyId === id;
                  const recoveryPendingChair = l.recoveryStatus === 'requested_by_chairperson';
                  return (
                    <div key={id} className="py-4 space-y-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                            {l.memberName}{' '}
                            <span className="font-mono-num text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                              · Disbursed {l.disbursedDate || '—'} · Due {position.nextDueDate || '—'}
                            </span>
                          </div>
                          <div className="text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5 font-mono-num">
                            Principal {formatKes(position.originalPrincipalKes)} · Accrued Int{' '}
                            {formatKes(position.accruedInterestToDateKes)} · Repaid{' '}
                            {formatKes(position.totalRepaidKes)} ·{' '}
                            <strong className="text-[#14231B] dark:text-[#EAF2EC]">
                              Remaining {formatKes(position.totalOutstandingKes)}
                            </strong>{' '}
                            (P: {formatKes(position.remainingPrincipalKes)} / I:{' '}
                            {formatKes(position.remainingInterestKes)})
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded font-semibold ${
                              position.isOverdue
                                ? 'bg-red-100 dark:bg-red-950/60 text-red-800 dark:text-red-300'
                                : 'bg-emerald-100 dark:bg-emerald-950/60 text-[#0E6B38] dark:text-[#6EE7A0]'
                            }`}
                          >
                            {position.isOverdue
                              ? `OVERDUE (${position.daysPastDue}d)`
                              : 'ACTIVE'}
                          </span>
                          <button
                            type="button"
                            disabled={busy || !isOnline}
                            onClick={async () => {
                              setLoanActionErr('');
                              setLoanActionMsg('');
                              setLoanBusyId(id);
                              try {
                                await createInAppNotification({
                                  targetUid: l.memberUid,
                                  targetRole: 'member',
                                  senderUid: currentUser.uid,
                                  senderName: currentUser.displayName,
                                  category: 'loan_reminder',
                                  title: `Loan Repayment Reminder (${formatKes(position.totalOutstandingKes)})`,
                                  message: `Reminder from Treasurer: Your active loan has ${formatKes(position.totalOutstandingKes)} outstanding (Principal ${formatKes(position.remainingPrincipalKes)}, Interest ${formatKes(position.remainingInterestKes)}). Use "Pay Loan Repayment" in your Member Portal or AllyMember.`,
                                  relatedEntityType: 'loan',
                                  relatedEntityId: id,
                                  dedupeKey: `loan_rem_${id}_${getTodayNairobiIso()}`,
                                });
                                setLoanActionMsg(`Sent SAVA repayment reminder to ${l.memberName}.`);
                              } catch (err) {
                                setLoanActionErr(
                                  err instanceof Error ? err.message : 'Unable to send reminder.'
                                );
                              } finally {
                                setLoanBusyId('');
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#0E6B38] dark:border-[#6EE7A0] text-[#0E6B38] dark:text-[#6EE7A0] font-semibold cursor-pointer disabled:opacity-50"
                          >
                            <Bell className="w-3 h-3" />
                            Send Reminder
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          value={followUpDrafts[id] ?? l.followUpDecision ?? ''}
                          onChange={(e) =>
                            setFollowUpDrafts((p) => ({ ...p, [id]: e.target.value }))
                          }
                          placeholder="Overdue follow-up decision / member engagement note..."
                          className="flex-1 min-w-[220px] px-2.5 py-1.5 rounded border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC]"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setLoanBusyId(id);
                            setLoanActionErr('');
                            setLoanActionMsg('');
                            try {
                              await recordOverdueFollowUp({
                                loan: l,
                                followUpDecision:
                                  followUpDrafts[id] || 'Follow-up contact logged by Treasurer',
                                markOverdue: position.isOverdue,
                                actor: currentUser,
                              });
                              setLoanActionMsg(`Follow-up decision saved for ${l.memberName}.`);
                            } catch (err) {
                              setLoanActionErr(
                                err instanceof Error
                                  ? err.message
                                  : 'Unable to save overdue follow-up decision.'
                              );
                            } finally {
                              setLoanBusyId('');
                            }
                          }}
                          className="px-3 py-1.5 rounded border border-[#DCE5DC] dark:border-[#2A3D30] font-semibold text-[#14231B] dark:text-[#EAF2EC] cursor-pointer"
                        >
                          Log Follow-Up
                        </button>
                      </div>

                      {/* Dual-Officer Savings Recovery (2 Nov 2026 policy) */}
                      <div className="p-2.5 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] flex flex-wrap items-center gap-2">
                        {recoveryPendingChair ? (
                          <>
                            <span className="text-amber-800 dark:text-amber-300 font-semibold">
                              Chairperson requested savings recovery of{' '}
                              {formatKes(l.recoveryAmountKes || position.totalOutstandingKes)}:
                            </span>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                setLoanActionErr('');
                                setLoanBusyId(id);
                                try {
                                  const rcp = await executeDualOfficerSavingsRecovery({
                                    loan: l,
                                    principalPortionKes: position.remainingPrincipalKes,
                                    interestPortionKes: position.remainingInterestKes,
                                    actor: currentUser,
                                    markClearedIfZero: true,
                                  });
                                  setLoanActionMsg(
                                    `Dual-officer savings recovery executed for ${l.memberName} (Receipt ${rcp}).`
                                  );
                                } catch (err) {
                                  setLoanActionErr(
                                    err instanceof Error ? err.message : 'Unable to execute recovery.'
                                  );
                                } finally {
                                  setLoanBusyId('');
                                }
                              }}
                              className="px-3 py-1.5 rounded bg-red-700 text-white font-semibold cursor-pointer"
                            >
                              Counter-Approve &amp; Execute Recovery
                            </button>
                          </>
                        ) : l.recoveryStatus === 'requested_by_treasurer' ? (
                          <span className="text-[#A56D0A] dark:text-[#FBBF24] font-semibold">
                            Savings recovery ({formatKes(l.recoveryAmountKes || 0)}) awaiting
                            Chairperson counter-approval (dual-officer guard active).
                          </span>
                        ) : (
                          <>
                            <input
                              type="number"
                              min={1}
                              value={
                                recoveryAmountDrafts[id] ?? String(position.totalOutstandingKes)
                              }
                              onChange={(e) =>
                                setRecoveryAmountDrafts((p) => ({ ...p, [id]: e.target.value }))
                              }
                              className="w-28 px-2 py-1.5 rounded border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num"
                            />
                            <input
                              value={recoveryNoteDrafts[id] ?? ''}
                              onChange={(e) =>
                                setRecoveryNoteDrafts((p) => ({ ...p, [id]: e.target.value }))
                              }
                              placeholder="Reason per Nov 2, 2026 default recovery policy..."
                              className="flex-1 min-w-[180px] px-2.5 py-1.5 rounded border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC]"
                            />
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                setLoanActionErr('');
                                setLoanBusyId(id);
                                try {
                                  await initiateSavingsRecovery({
                                    loan: l,
                                    recoveryAmountKes: Number(
                                      recoveryAmountDrafts[id] ?? position.totalOutstandingKes
                                    ),
                                    recoveryNote:
                                      recoveryNoteDrafts[id] ||
                                      'Proposed savings recovery pending Chairperson authorization',
                                    actor: currentUser,
                                    directory: approvedMembers,
                                  });
                                  setLoanActionMsg(
                                    `Savings recovery request sent to Chairperson for dual-officer authorization.`
                                  );
                                } catch (err) {
                                  setLoanActionErr(
                                    err instanceof Error ? err.message : 'Unable to request recovery.'
                                  );
                                } finally {
                                  setLoanBusyId('');
                                }
                              }}
                              className="px-3 py-1.5 rounded border border-red-300 dark:border-red-800 text-red-700 dark:text-red-400 font-semibold cursor-pointer"
                            >
                              Request Savings Recovery (Dual-Officer)
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Queue 6: Loan Clearance Pending & Issued Clearance Certificates */}
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
            <h2 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
              <Award className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
              6. Loan Clearance &amp; Official Clearance Certificates
            </h2>

            {clearancePendingLoans.length > 0 && (
              <div className="space-y-2.5">
                <div className="text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                  Fully Repaid — Awaiting Clearance Certificate ({clearancePendingLoans.length})
                </div>
                {clearancePendingLoans.map((l) => {
                  const pos = computeLoanLivePosition({ loan: l, repayments });
                  return (
                    <div
                      key={l.id}
                      className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <div>
                        <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                          {l.memberName} · Loan {l.id}
                        </div>
                        <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                          Original Principal {formatKes(l.principalKes)} · Total Repaid{' '}
                          {formatKes(pos.totalRepaidKes)} · Remaining Balance: KSh 0
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={loanBusyId === l.id}
                        onClick={() => void handleGenerateClearance(l)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] text-white font-semibold cursor-pointer disabled:opacity-50"
                      >
                        <FileCheck2 className="w-4 h-4" />
                        Generate Loan Clearance Certificate
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {clearanceCertificates.length === 0 ? (
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                No loan clearance certificates generated yet. Once a loan is fully repaid to KSh 0,
                the clearance action appears above automatically.
              </p>
            ) : (
              <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                {clearanceCertificates.map((cert) => {
                  const linkedLoan = loans.find((l) => l.id === cert.loanId);
                  return (
                    <div
                      key={cert.id || cert.certificateNumber}
                      className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                    >
                      <div>
                        <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                          {cert.certificateNumber} — {cert.memberName} ({cert.memberCode})
                          {cert.isReissue && (
                            <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                              REISSUE
                            </span>
                          )}
                        </div>
                        <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                          Principal {formatKes(cert.originalPrincipalKes)} · Interest Paid{' '}
                          {formatKes(cert.totalInterestPaidKes)} · Total Repaid{' '}
                          {formatKes(cert.totalAmountRepaidKes)} · Cleared {cert.clearanceDate}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void exportLoanClearanceCertificatePdf(cert)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg bg-[#0E6B38] text-white font-semibold cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Download Certificate PDF
                        </button>
                        {linkedLoan && (
                          <div className="flex items-center gap-1">
                            <input
                              value={reissueReasonDrafts[linkedLoan.id || ''] ?? ''}
                              onChange={(e) =>
                                setReissueReasonDrafts((p) => ({
                                  ...p,
                                  [linkedLoan.id || '']: e.target.value,
                                }))
                              }
                              placeholder="Reissue reason..."
                              className="w-32 px-2 py-1 rounded border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-[11px]"
                            />
                            <button
                              type="button"
                              disabled={
                                loanBusyId === linkedLoan.id ||
                                !(reissueReasonDrafts[linkedLoan.id || ''] || '').trim()
                              }
                              onClick={() =>
                                void handleGenerateClearance(linkedLoan, {
                                  isReissue: true,
                                  reissueReason: reissueReasonDrafts[linkedLoan.id || ''],
                                })
                              }
                              className="px-2.5 py-1.5 rounded border border-[#DCE5DC] dark:border-[#2A3D30] text-[11px] font-semibold text-[#14231B] dark:text-[#EAF2EC] disabled:opacity-40 cursor-pointer"
                            >
                              Reissue
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'alerts' && (
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                <ShieldAlert className="w-4 h-4 text-[#A56D0A] dark:text-[#FBBF24]" />
                Fraud &amp; Anomaly Screening Alerts ({fraudAlerts.length})
              </h2>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                Non-accusatory technical screening for duplicate M-Pesa codes, duplicate repayment
                references, receipt inconsistencies, and balance anomalies.
              </p>
            </div>
            <button
              type="button"
              disabled={scanBusy}
              onClick={() => void handleScanPortfolioAnomalies()}
              className="px-4 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer disabled:opacity-50 shrink-0"
            >
              {scanBusy ? 'Scanning...' : 'Scan Portfolio for Anomalies'}
            </button>
          </div>

          {scanMessage && (
            <div className="p-3 rounded-lg bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] text-xs text-[#14231B] dark:text-[#EAF2EC]">
              {scanMessage}
            </div>
          )}

          {fraudAlerts.length === 0 ? (
            <div className="py-8 text-center border border-dashed border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
              No anomaly alerts currently logged. Tap &ldquo;Scan Portfolio for Anomalies&rdquo; to
              screen posted transactions, receipts, and loans.
            </div>
          ) : (
            <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
              {fraudAlerts.map((alert) => {
                const aid = alert.id || alert.alertCode;
                const selectedStatus = alertResolutionStatus[aid] || alert.status;
                const noteVal = alertResolutionNotes[aid] ?? alert.resolutionNote ?? '';
                return (
                  <div key={aid} className="py-4 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="font-semibold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                          {alert.title}
                        </div>
                        <div className="font-mono-num text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                          {alert.alertCode} · Type: {alert.anomalyType} · Member:{' '}
                          {alert.memberName} · Severity: {alert.severity.toUpperCase()}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded font-semibold text-[11px] ${
                          alert.status === 'OPEN'
                            ? 'bg-red-100 dark:bg-red-950/60 text-red-800 dark:text-red-300'
                            : alert.status === 'UNDER_REVIEW'
                              ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                              : 'bg-emerald-100 dark:bg-emerald-950/60 text-[#0E6B38] dark:text-[#6EE7A0]'
                        }`}
                      >
                        {alert.status.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <p className="text-[#14231B] dark:text-[#EAF2EC]">{alert.explanation}</p>
                    <p className="text-[#4B5E52] dark:text-[#9DB0A2]">
                      <strong>Recommended Review:</strong> {alert.recommendedAction}
                    </p>
                    {alert.resolvedByName && (
                      <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                        Last updated by {alert.resolvedByName}
                        {alert.resolutionNote ? ` — "${alert.resolutionNote}"` : ''}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <select
                        value={selectedStatus}
                        onChange={(e) =>
                          setAlertResolutionStatus((p) => ({
                            ...p,
                            [aid]: e.target.value as FraudAlertStatus,
                          }))
                        }
                        className="px-2.5 py-1.5 rounded border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                      >
                        <option value="OPEN">OPEN</option>
                        <option value="UNDER_REVIEW">UNDER REVIEW</option>
                        <option value="RESOLVED">RESOLVED</option>
                        <option value="FALSE_POSITIVE">FALSE POSITIVE</option>
                      </select>
                      <input
                        value={noteVal}
                        onChange={(e) =>
                          setAlertResolutionNotes((p) => ({ ...p, [aid]: e.target.value }))
                        }
                        placeholder="Officer resolution note..."
                        className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                      />
                      <button
                        type="button"
                        disabled={alertBusyId === aid || !alert.id}
                        onClick={() => void handleResolveAlert(alert)}
                        className="px-3 py-1.5 rounded bg-[#0E6B38] text-white font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {alertBusyId === aid ? 'Saving...' : 'Save Decision'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {subTab === 'reports' && (
        <div className="space-y-5">
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                    From Date
                  </label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                    To Date
                  </label>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                    Scope
                  </label>
                  <select
                    value={memberFilterUid}
                    onChange={(e) => setMemberFilterUid(e.target.value)}
                    className="px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC]"
                  >
                    <option value="ALL">Entire Group Report</option>
                    {approvedMembers.map((m) => (
                      <option key={m.uid} value={m.uid}>
                        Member: {m.displayName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={getWhatsAppShareUrl(buildReportWhatsAppText())}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125]"
                >
                  <Share2 className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                  Share Summary on WhatsApp
                </a>
                <button
                  type="button"
                  onClick={() =>
                    exportStatementPdf({
                      title:
                        memberFilterUid === 'ALL'
                          ? 'GROUP FINANCIAL STATEMENT'
                          : `MEMBER STATEMENT (${approvedMembers.find((m) => m.uid === memberFilterUid)?.displayName || 'MEMBER'})`,
                      dateRangeLabel: `${startDate} to ${endDate}`,
                      openingBalanceKes: report.openingBalanceKes,
                      creditsKes: report.periodCreditsKes,
                      debitsKes: report.periodDebitsKes,
                      closingBalanceKes: report.closingBalanceKes,
                      outstandingLoansKes: report.totalOutstandingLoansKes,
                      transactions: report.filteredTransactions,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] text-white text-xs font-semibold cursor-pointer"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  Export Financial Report PDF
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 pt-2">
              <div className="p-3.5 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30]">
                <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">Opening Balance</div>
                <div className="font-mono-num text-base font-bold mt-1 text-[#14231B] dark:text-[#EAF2EC]">
                  {formatKes(report.openingBalanceKes)}
                </div>
              </div>
              <div className="p-3.5 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30]">
                <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">Period Credits</div>
                <div className="font-mono-num text-base font-bold text-[#0E6B38] dark:text-[#6EE7A0] mt-1">
                  +{formatKes(report.periodCreditsKes)}
                </div>
              </div>
              <div className="p-3.5 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30]">
                <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">Period Debits</div>
                <div className="font-mono-num text-base font-bold text-red-700 dark:text-red-400 mt-1">
                  -{formatKes(report.periodDebitsKes)}
                </div>
              </div>
              <div className="p-3.5 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30]">
                <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">Closing Balance</div>
                <div className="font-mono-num text-base font-bold mt-1 text-[#14231B] dark:text-[#EAF2EC]">
                  {formatKes(report.closingBalanceKes)}
                </div>
              </div>
              <div className="p-3.5 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30]">
                <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">Outstanding Loans</div>
                <div className="font-mono-num text-base font-bold text-[#A56D0A] dark:text-[#FBBF24] mt-1">
                  {formatKes(report.totalOutstandingLoansKes)}
                </div>
              </div>
            </div>

            {/* Distinct Accounting Buckets */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 border-t border-[#DCE5DC] dark:border-[#2A3D30] pt-4 text-xs text-[#14231B] dark:text-[#EAF2EC]">
              <div>
                <span className="text-[#4B5E52] dark:text-[#9DB0A2]">
                  Individual Savings Entitlement Pool:
                </span>{' '}
                <strong className="font-mono-num">
                  {formatKes(report.totalIndividualSavingsPoolKes)}
                </strong>
              </div>
              <div>
                <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Group Growth Fund:</span>{' '}
                <strong className="font-mono-num">{formatKes(report.totalGroupGrowthFundKes)}</strong>
              </div>
              <div>
                <span className="text-[#4B5E52] dark:text-[#9DB0A2]">
                  M-Shwari Holding (Manual Record):
                </span>{' '}
                <strong className="font-mono-num">{formatKes(report.manualMshwariHoldingsKes)}</strong>
              </div>
              <div>
                <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Penalty Income:</span>{' '}
                <strong className="font-mono-num">{formatKes(report.totalPenaltyIncomeKes)}</strong>
              </div>
              <div>
                <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Loan Interest Income:</span>{' '}
                <strong className="font-mono-num">{formatKes(report.totalInterestIncomeKes)}</strong>
              </div>
              <div>
                <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Group Expenses:</span>{' '}
                <strong className="font-mono-num">{formatKes(report.totalGroupExpensesKes)}</strong>
              </div>
            </div>
          </div>
        </div>
      )}

      {subTab === 'delivery_logs' && (
        <DeliveryLogViewer
          currentUser={currentUser}
          approvedMembers={approvedMembers}
          receipts={receipts}
          treasurerSubmissions={treasurerSubmissions}
          deliveryLogs={notificationDeliveryLogs}
          memberPhonesByUid={memberPhonesByUid}
        />
      )}

      {previewReceiptModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Tamper-evident receipt ${previewReceiptModal.receiptNumber}`}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg max-h-[92vh] overflow-y-auto bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-2xl p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display font-bold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                Tamper-Evident Receipt Preview
              </h3>
              <button
                type="button"
                onClick={() => setPreviewReceiptModal(null)}
                aria-label="Close receipt preview"
                className="p-1.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#14231B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ReceiptPreviewCard
              receipt={previewReceiptModal}
              groupConfig={groupConfig}
              onInspectSeal={(r) => {
                const payload = r.qrPayload || r.receiptNumber;
                setUploadedReceiptFile(null);
                setActiveClaimedOverrides(undefined);
                setActiveUploadInvalidMessage('');
                setReceiptVerifyInput(payload);
                setActiveVerifiedInput(payload);
                setPreviewReceiptModal(null);
              }}
            />
          </div>
        </div>
      )}

      {subTab === 'treasury' && (
        <TreasuryManagementPanel
          currentUser={currentUser}
          contributions={contributions}
          transactions={transactions}
          loans={loans}
          repayments={repayments}
          treasuryAccounts={treasuryAccounts}
          treasuryCommands={treasuryCommands}
          reversalRequests={reversalRequests}
          disbursementItems={disbursementItems}
          reconciliationSnapshots={reconciliationSnapshots}
          treasurerSubmissions={treasurerSubmissions}
          allUsers={allUsers}
          directory={directory}
          onExportMonthlyPack={handleExportMonthlyTreasuryPack}
        />
      )}

      {subTab === 'disbursements' && (
        <DisbursementCentrePanel
          currentUser={currentUser}
          groupConfig={groupConfig}
          directory={directory}
          contributions={contributions}
          transactions={transactions}
          loans={loans}
          repayments={repayments}
          attendance={attendanceRecords}
          disbursementBatches={disbursementBatches}
          disbursementItems={disbursementItems}
          memberPhonesByUid={memberPhonesByUid}
        />
      )}
    </div>
  );
}
