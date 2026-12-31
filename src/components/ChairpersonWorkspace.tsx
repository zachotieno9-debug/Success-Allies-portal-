import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Copy,
  Download,
  FileCheck2,
  Lock,
  ScrollText,
  Settings,
  Share2,
  Shield,
  ShieldAlert,
  Users,
  XCircle,
} from 'lucide-react';
import type {
  AccountStatus,
  AttendanceCheckInRecord,
  AuditLogRecord,
  ContributionRecord,
  DirectoryMember,
  FraudAlertRecord,
  FraudAlertStatus,
  GroupConfig,
  LedgerTransaction,
  LoanClearanceCertificateRecord,
  LoanRecord,
  MeetingRecord,
  MeetingResponseRecord,
  MembershipApplicationInterviewStatus,
  MembershipApplicationRecord,
  MembershipApplicationReferrerStatus,
  MinutesRecord,
  OfficialContactsSupportDoc,
  PaymentRequestRecord,
  RepaymentRecord,
  TreasurerSubmissionRecord,
  UserAccount,
  UserRole,
} from '../types/portal';
import type {
  ReversalRequestRecord,
  TreasuryCommandRecord,
} from '../types/portal';
import { resolveOfficialTreasurerPhone } from '../lib/savaDirectory';
import {
  assessMemberLoanCapacity,
  computeGroupFinancialReport,
  computeLoanLivePosition,
  OFFICIAL_GROUP_START_DATE_ISO,
  OFFICIAL_LOAN_ACTIVATION_DATE_ISO,
  formatKes,
  formatPortalDateEat,
  formatPortalDateTimeEat,
  getTodayNairobiIso,
  getWhatsAppShareUrl,
  simulateReducingBalanceSchedule,
} from '../lib/accounting';
import { PortalEmptyState, StatusIndicator } from './PortalUI';
import { formatWhatsAppMinutes } from '../lib/minutesGenerator';
import {
  EXCLUDED_DUPLICATE_MEMBER_REASON,
  filterCountedApprovedMembers,
  isExcludedDuplicateMemberAccount,
} from '../lib/memberVisibility';
import {
  AUTO_CUTOFF_ACTIVE_FROM_MONDAY,
  getGoogleCalendarWeeklyMeetUrl,
  getNormalizedChairDecision,
  GOOGLE_MEET_NEW_URL,
  normalizeGoogleMeetUrl,
  parseAndNormalizeGoogleMeetInput,
  type NairobiClockState,
} from '../lib/attendanceSchedule';
import {
  applyMissedCutoffPenalties,
  approveOrUpdateMemberRole,
  confirmAttendanceDecision,
  createFraudAlert,
  executeDualOfficerSavingsRecovery,
  formatNairobiDateTimeLabel,
  initiateSavingsRecovery,
  recordOverdueFollowUp,
  resolveFraudAlert,
  reviewLoanApplication,
  reviewMembershipApplication,
  reviewMinutes,
  saveGroupConfig,
  saveOfficialContacts,
} from '../lib/portalService';
import { scanLivePortfolioAnomalies } from '../lib/fraudMonitor';
import {
  exportLoanClearanceCertificatePdf,
  exportMembershipApplicationPdf,
} from '../lib/pdfExport';
import { archiveMinuteKbIfExists, syncApprovedMinuteToKb } from '../lib/kbService';
import { dedupeMeetingsByDate } from '../lib/fortnightly2027Calendar';
import { MondayAttendanceMarker } from './MondayAttendanceMarker';
import { MoneyFlowCommandCenter } from './MoneyFlowCommandCenter';
import { ChairpersonAnalyticsDeck } from './ChairpersonAnalyticsDeck';
import { MemberAvatar } from './MemberAvatar';
import { TreasuryApprovalsPanel } from './TreasuryApprovalsPanel';

interface ChairpersonWorkspaceProps {
  currentUser: UserAccount;
  allUsers: UserAccount[];
  minutes: MinutesRecord[];
  loans: LoanRecord[];
  transactions: LedgerTransaction[];
  repayments: RepaymentRecord[];
  groupConfig: GroupConfig;
  auditLogs: AuditLogRecord[];
  attendanceRecords: AttendanceCheckInRecord[];
  meetingResponses?: MeetingResponseRecord[];
  meetings?: MeetingRecord[];
  clockState: NairobiClockState;
  officialContacts: OfficialContactsSupportDoc | null;
  directory?: DirectoryMember[];
  contributions?: ContributionRecord[];
  clearanceCertificates?: LoanClearanceCertificateRecord[];
  fraudAlerts?: FraudAlertRecord[];
  membershipApplications?: MembershipApplicationRecord[];
  paymentRequests?: PaymentRequestRecord[];
  treasurerSubmissions?: TreasurerSubmissionRecord[];
  isOnline?: boolean;
  focusAttendanceTick?: number;
  focusSubTab?: {
    tab:
      | 'approvals'
      | 'analytics'
      | 'attendance'
      | 'minutes'
      | 'loans'
      | 'treasurer_oversight'
      | 'secretary_oversight'
      | 'treasury_approvals'
      | 'policy'
      | 'alerts'
      | 'audit';
    tick: number;
  };
  reversalRequests?: ReversalRequestRecord[];
  treasuryCommands?: TreasuryCommandRecord[];
}

const SINGLE_OFFICE_ROLES: Array<Exclude<UserRole, 'pending'>> = [
  'chairperson',
  'treasurer',
  'secretary',
];

export function ChairpersonWorkspace({
  currentUser,
  allUsers,
  minutes,
  loans,
  transactions,
  repayments,
  groupConfig,
  auditLogs,
  attendanceRecords,
  meetingResponses = [],
  meetings = [],
  clockState,
  officialContacts,
  directory = [],
  contributions = [],
  clearanceCertificates = [],
  fraudAlerts = [],
  membershipApplications = [],
  paymentRequests = [],
  treasurerSubmissions = [],
  isOnline = true,
  focusAttendanceTick,
  focusSubTab,
  reversalRequests = [],
  treasuryCommands = [],
}: ChairpersonWorkspaceProps) {
  const [subTab, setSubTab] = useState<
    | 'approvals'
    | 'analytics'
    | 'attendance'
    | 'minutes'
    | 'loans'
    | 'treasurer_oversight'
    | 'secretary_oversight'
    | 'treasury_approvals'
    | 'policy'
    | 'alerts'
    | 'audit'
  >('approvals');
  const [roleDrafts, setRoleDrafts] = useState<Record<string, Exclude<UserRole, 'pending'>>>({});
  const [codeDrafts, setCodeDrafts] = useState<Record<string, string>>({});
  const [busyUid, setBusyUid] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [errMsg, setErrMsg] = useState('');
  const [attBusyId, setAttBusyId] = useState('');
  const [attNotesDraft, setAttNotesDraft] = useState<Record<string, string>>({});
  const [selectedAttWeek, setSelectedAttWeek] = useState<string>(clockState.mondayIso);
  const [attWeekManual, setAttWeekManual] = useState(false);
  const [expandedApologyKey, setExpandedApologyKey] = useState<string | null>(null);
  const [expandedOversightMeetingId, setExpandedOversightMeetingId] = useState<string | null>(null);
  const [flagCutoffBusy, setFlagCutoffBusy] = useState(false);

  useEffect(() => {
    if (focusAttendanceTick && focusAttendanceTick > 0) {
      setSubTab('attendance');
    }
  }, [focusAttendanceTick]);

  useEffect(() => {
    if (focusSubTab && focusSubTab.tick > 0) {
      setSubTab(focusSubTab.tab);
    }
  }, [focusSubTab]);

  // Minutes Review
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [previewMin, setPreviewMin] = useState<MinutesRecord | null>(null);

  // Loan Review & Overdue / Recovery Oversight
  const [loanInterestDrafts, setLoanInterestDrafts] = useState<Record<string, string>>({});
  const [loanDueDrafts, setLoanDueDrafts] = useState<Record<string, string>>({});
  const [loanPrincipalDrafts, setLoanPrincipalDrafts] = useState<Record<string, string>>({});
  const [loanInstallmentDrafts, setLoanInstallmentDrafts] = useState<Record<string, string>>({});
  const [loanChairNotes, setLoanChairNotes] = useState<Record<string, string>>({});
  const [loanBusyId, setLoanBusyId] = useState('');
  const [chairRecoveryNoteDrafts, setChairRecoveryNoteDrafts] = useState<Record<string, string>>({});
  const [chairFollowUpDrafts, setChairFollowUpDrafts] = useState<Record<string, string>>({});

  // Fraud & Anomaly Oversight State
  const [scanBusy, setScanBusy] = useState(false);
  const [alertResolutionNotes, setAlertResolutionNotes] = useState<Record<string, string>>({});
  const [alertResolutionStatus, setAlertResolutionStatus] = useState<Record<string, FraudAlertStatus>>({});
  const [alertBusyId, setAlertBusyId] = useState('');

  // Prospective Membership Applications Screening State
  const [appVerifyDrafts, setAppVerifyDrafts] = useState<
    Record<string, MembershipApplicationReferrerStatus>
  >({});
  const [appInterviewDrafts, setAppInterviewDrafts] = useState<
    Record<string, MembershipApplicationInterviewStatus>
  >({});
  const [appChairNotesDrafts, setAppChairNotesDrafts] = useState<Record<string, string>>({});
  const [appDecisionNotesDrafts, setAppDecisionNotesDrafts] = useState<Record<string, string>>({});
  const [appBusyId, setAppBusyId] = useState('');

  // Policy Config Form
  const [weeklyKes, setWeeklyKes] = useState(String(groupConfig.weeklyContributionKes));
  const [growthPct, setGrowthPct] = useState(String(groupConfig.growthPercentage));
  const [savingsPct, setSavingsPct] = useState(String(groupConfig.savingsPercentage));
  const [loanMonths, setLoanMonths] = useState(String(groupConfig.loanEligibilityMonths));
  const [absenceKes, setAbsenceKes] = useState(String(groupConfig.absencePenaltyKes));
  const [lateKes, setLateKes] = useState(String(groupConfig.latePenaltyKes));
  const [meetingDay, setMeetingDay] = useState(groupConfig.meetingDay);
  const [meetingTime, setMeetingTime] = useState(groupConfig.meetingTime);
  const [mshwariNote, setMshwariNote] = useState(groupConfig.mshwariNote);
  const [interestConfigured, setInterestConfigured] = useState(groupConfig.loanInterestConfigured);
  const [interestPct, setInterestPct] = useState(String(groupConfig.loanInterestRatePercent));
  const [interestNote, setInterestNote] = useState(groupConfig.loanInterestPolicyNote);
  const [groupStartDate, setGroupStartDate] = useState(groupConfig.groupStartDate);
  const [provisionalMultiplier, setProvisionalMultiplier] = useState(
    String(groupConfig.provisionalLoanSavingsMultiplier ?? 1)
  );
  const [formalCeilingKes, setFormalCeilingKes] = useState(
    String(groupConfig.formallyApprovedLoanCeilingKes ?? 0)
  );
  const [mondayMeetLinkInput, setMondayMeetLinkInput] = useState(
    groupConfig.mondayMeetLink || ''
  );
  const [loanActivationDate, setLoanActivationDate] = useState(
    groupConfig.loanActivationDateIso || OFFICIAL_LOAN_ACTIVATION_DATE_ISO
  );
  const [loanActivationChangeReason, setLoanActivationChangeReason] = useState(
    groupConfig.loanActivationChangeReason || ''
  );
  const [policyBusy, setPolicyBusy] = useState(false);

  // Protected Official Support Contacts Form (zero hardcoded personal numbers)
  const [chairNameInput, setChairNameInput] = useState(officialContacts?.chairpersonName || 'David Oliver');
  const [chairPhoneInput, setChairPhoneInput] = useState(officialContacts?.chairpersonPhone || '');
  const [secNameInput, setSecNameInput] = useState(officialContacts?.secretaryName || 'Zacheus Okoth');
  const [secPhoneInput, setSecPhoneInput] = useState(officialContacts?.secretaryPhone || '');
  const [treasNameInput, setTreasNameInput] = useState(officialContacts?.treasurerName || 'John Okise');
  const [treasPhoneInput, setTreasPhoneInput] = useState(
    resolveOfficialTreasurerPhone(officialContacts?.treasurerPhone)
  );
  const [treasWhatsappEnabled, setTreasWhatsappEnabled] = useState(
    Boolean(officialContacts?.treasurerWhatsappEnabled)
  );
  const [techEmailInput, setTechEmailInput] = useState(
    officialContacts?.technicalEmail || 'help.successallies2026@gmail.com'
  );
  const [contactsNoteInput, setContactsNoteInput] = useState(officialContacts?.note || '');
  const [contactsBusy, setContactsBusy] = useState(false);

  // Sync policy inputs when Firestore groupConfig loads/changes
  useEffect(() => {
    setWeeklyKes(String(groupConfig.weeklyContributionKes));
    setGrowthPct(String(groupConfig.growthPercentage));
    setSavingsPct(String(groupConfig.savingsPercentage));
    setLoanMonths(String(groupConfig.loanEligibilityMonths));
    setAbsenceKes(String(groupConfig.absencePenaltyKes));
    setLateKes(String(groupConfig.latePenaltyKes));
    setMeetingDay(groupConfig.meetingDay);
    setMeetingTime(groupConfig.meetingTime);
    setMshwariNote(groupConfig.mshwariNote);
    setInterestConfigured(groupConfig.loanInterestConfigured);
    setInterestPct(String(groupConfig.loanInterestRatePercent));
    setInterestNote(groupConfig.loanInterestPolicyNote);
    setGroupStartDate(groupConfig.groupStartDate);
    setProvisionalMultiplier(String(groupConfig.provisionalLoanSavingsMultiplier ?? 1));
    setFormalCeilingKes(String(groupConfig.formallyApprovedLoanCeilingKes ?? 0));
    setMondayMeetLinkInput(groupConfig.mondayMeetLink || '');
  }, [groupConfig]);

  useEffect(() => {
    if (!officialContacts) return;
    setChairNameInput(officialContacts.chairpersonName || 'David Oliver');
    setChairPhoneInput(officialContacts.chairpersonPhone || '');
    setSecNameInput(officialContacts.secretaryName || 'Zacheus Okoth');
    setSecPhoneInput(officialContacts.secretaryPhone || '');
    setTreasNameInput(officialContacts.treasurerName || 'John Okise');
    setTreasPhoneInput(resolveOfficialTreasurerPhone(officialContacts.treasurerPhone));
    setTreasWhatsappEnabled(Boolean(officialContacts.treasurerWhatsappEnabled));
    setTechEmailInput(officialContacts.technicalEmail || 'help.successallies2026@gmail.com');
    setContactsNoteInput(officialContacts.note || '');
  }, [officialContacts]);

  // Audit Filter
  const [auditSearch, setAuditSearch] = useState('');

  const financialOversight = useMemo(
    () => computeGroupFinancialReport(transactions, loans, repayments),
    [transactions, loans, repayments]
  );

  const pendingUsers = useMemo(
    () => allUsers.filter((u) => u.status === 'pending'),
    [allUsers]
  );

  const sortedAllUsers = useMemo(() => {
    const rank = (status: UserAccount['status']) =>
      status === 'pending' ? 0 : status === 'approved' ? 1 : status === 'suspended' ? 2 : 3;
    return [...allUsers].sort((a, b) => {
      const diff = rank(a.status) - rank(b.status);
      if (diff !== 0) return diff;
      return a.displayName.localeCompare(b.displayName);
    });
  }, [allUsers]);

  const pendingApplicationsCount = useMemo(
    () =>
      membershipApplications.filter(
        (a) => a.status === 'pending_review' || a.status === 'clarification_requested'
      ).length,
    [membershipApplications]
  );

  const submittedMinutes = useMemo(
    () => minutes.filter((m) => m.status === 'submitted' || m.status === 'approved'),
    [minutes]
  );

  const pendingLoans = useMemo(
    () =>
      loans.filter(
        (l) =>
          l.status === 'pending_chairperson_review' ||
          l.status === 'pending_treasurer_review' ||
          l.status === 'clarification_requested' ||
          l.status === 'pending_review'
      ),
    [loans]
  );

  const stage2ReadyLoansCount = useMemo(
    () => loans.filter((l) => l.status === 'pending_chairperson_review').length,
    [loans]
  );

  const activeOverdueLoans = useMemo(
    () =>
      loans
        .filter((l) => l.status === 'disbursed' || l.status === 'overdue')
        .map((loan) => ({
          loan,
          position: computeLoanLivePosition({ loan, repayments }),
        })),
    [loans, repayments]
  );

  const openAlertsCount = useMemo(
    () => fraudAlerts.filter((a) => a.status === 'OPEN' || a.status === 'UNDER_REVIEW').length,
    [fraudAlerts]
  );

  const pendingAttendanceAll = useMemo(
    () =>
      attendanceRecords.filter((rec) => getNormalizedChairDecision(rec) === 'pending'),
    [attendanceRecords]
  );

  const availableAttendanceWeeks = useMemo(() => {
    const set = new Set<string>([clockState.mondayIso]);
    for (const rec of attendanceRecords) {
      if (rec.weekDate) set.add(rec.weekDate);
    }
    for (const m of meetings) {
      if (m.date) set.add(m.date);
    }
    for (const r of meetingResponses) {
      if (r.meetingDate) set.add(r.meetingDate);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [attendanceRecords, meetings, meetingResponses, clockState.mondayIso]);

  useEffect(() => {
    if (attWeekManual) return;
    const hasCurrentWeek =
      attendanceRecords.some((r) => r.weekDate === selectedAttWeek) ||
      meetingResponses.some((r) => r.meetingDate === selectedAttWeek);
    if (!hasCurrentWeek) {
      const firstPendingWeek =
        pendingAttendanceAll[0]?.weekDate ||
        meetingResponses[0]?.meetingDate ||
        attendanceRecords[0]?.weekDate;
      if (firstPendingWeek && firstPendingWeek !== selectedAttWeek) {
        setSelectedAttWeek(firstPendingWeek);
      }
    }
  }, [attWeekManual, attendanceRecords, meetingResponses, pendingAttendanceAll, selectedAttWeek]);

  const weekAttendanceRecords = useMemo(
    () =>
      attendanceRecords
        .filter((rec) => rec.weekDate === selectedAttWeek)
        .sort((a, b) => a.memberName.localeCompare(b.memberName)),
    [attendanceRecords, selectedAttWeek]
  );

  const approvedMembersList = useMemo(
    () => filterCountedApprovedMembers(allUsers),
    [allUsers]
  );

  const directoryAvatarByUid = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of directory) {
      if (d.uid && d.profilePictureUrl) map.set(d.uid, d.profilePictureUrl);
    }
    return map;
  }, [directory]);

  const uncheckedSelectedWeekMembers = useMemo(() => {
    const checked = new Set(weekAttendanceRecords.map((r) => r.memberUid));
    return approvedMembersList.filter((m) => !checked.has(m.uid));
  }, [approvedMembersList, weekAttendanceRecords]);

  const canFlagSelectedWeek =
    selectedAttWeek >= AUTO_CUTOFF_ACTIVE_FROM_MONDAY &&
    (selectedAttWeek < clockState.mondayIso || !clockState.isMonday || clockState.phase === 'past_cutoff') &&
    uncheckedSelectedWeekMembers.length > 0;

  const filteredLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    if (!q) return auditLogs;
    return auditLogs.filter(
      (l) =>
        l.action.toLowerCase().includes(q) ||
        l.summary.toLowerCase().includes(q) ||
        l.actorName.toLowerCase().includes(q)
    );
  }, [auditLogs, auditSearch]);

  const handleConfirmAttendance = async (
    record: AttendanceCheckInRecord,
    outcome: 'confirmed_present' | 'waived' | 'charge_late' | 'charge_absent'
  ) => {
    const recKey = record.id || `${record.weekDate}_${record.memberUid}`;
    setStatusMsg('');
    setErrMsg('');
    setAttBusyId(recKey);
    try {
      await confirmAttendanceDecision({
        record,
        outcome,
        config: groupConfig,
        reviewNote: attNotesDraft[recKey] || '',
        actor: currentUser,
      });
      setStatusMsg(
        outcome === 'confirmed_present'
          ? `Confirmed ${record.memberName} attended the ${record.weekDate} meeting (KSh 0).`
          : outcome === 'waived'
            ? `Waived ${record.weekDate} attendance penalty for ${record.memberName} (KSh 0).`
            : `Confirmed ${formatKes(
                outcome === 'charge_late' ? groupConfig.latePenaltyKes : groupConfig.absencePenaltyKes
              )} penalty for ${record.memberName} (${record.weekDate}) and posted to ledger.`
      );
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to confirm attendance decision.');
    } finally {
      setAttBusyId('');
    }
  };

  const handleFlagUncheckedMembers = async () => {
    setStatusMsg('');
    setErrMsg('');
    setFlagCutoffBusy(true);
    try {
      const count = await applyMissedCutoffPenalties({
        weekDate: selectedAttWeek,
        missingMembers: uncheckedSelectedWeekMembers.map((m) => ({
          uid: m.uid,
          displayName: m.displayName,
        })),
        absencePenaltyKes: groupConfig.absencePenaltyKes,
        actor: currentUser,
      });
      setStatusMsg(
        count > 0
          ? `Flagged ${count} unchecked member(s) on ${selectedAttWeek} for your penalty confirmation.`
          : 'All approved members already have an attendance record for this week.'
      );
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to flag unchecked members.');
    } finally {
      setFlagCutoffBusy(false);
    }
  };

  const handleApproveUser = async (
    target: UserAccount,
    newStatus: Exclude<AccountStatus, 'pending'>
  ) => {
    setStatusMsg('');
    setErrMsg('');

    if (target.uid === currentUser.uid) {
      setErrMsg('You cannot modify your own role or account status.');
      return;
    }

    const draftedRole =
      roleDrafts[target.uid] ||
      (target.role === 'pending' ? 'member' : (target.role as Exclude<UserRole, 'pending'>));
    const chosenRole: Exclude<UserRole, 'pending'> =
      newStatus === 'rejected' ? 'member' : draftedRole;

    if (newStatus === 'approved' && SINGLE_OFFICE_ROLES.includes(chosenRole)) {
      const existingHolder = allUsers.find(
        (x) => x.status === 'approved' && x.role === chosenRole && x.uid !== target.uid
      );
      if (existingHolder) {
        setErrMsg(
          `Only one approved ${chosenRole} is allowed at a time. ${existingHolder.displayName} currently holds the ${chosenRole} office — reassign them first.`
        );
        return;
      }
    }

    const chosenCode =
      newStatus === 'rejected'
        ? 'REJECTED'
        : codeDrafts[target.uid] ||
          (target.memberCode === 'PENDING' || target.memberCode === 'REJECTED'
            ? `SA-${String(allUsers.length).padStart(3, '0')}`
            : target.memberCode);

    setBusyUid(target.uid);
    try {
      await approveOrUpdateMemberRole({
        targetUser: target,
        newRole: chosenRole,
        newStatus,
        memberCode: chosenCode,
        joinedDate: target.joinedDate || getTodayNairobiIso(),
        actor: currentUser,
      });
      setStatusMsg(
        newStatus === 'rejected'
          ? `Marked ${target.displayName}'s registration as not approved (rejected).`
          : `Updated ${target.displayName} (${chosenRole} · ${newStatus}).`
      );
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to update member account.');
    } finally {
      setBusyUid('');
    }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg('');
    setErrMsg('');
    const g = Number(growthPct);
    const s = Number(savingsPct);
    if (g + s !== 100) {
      setErrMsg('Growth % + Individual Savings % must equal 100%.');
      return;
    }
    setPolicyBusy(true);
    try {
      await saveGroupConfig(
        {
          weeklyContributionKes: Number(weeklyKes) || 200,
          growthPercentage: g,
          savingsPercentage: s,
          loanEligibilityMonths: Number(loanMonths) || 12,
          absencePenaltyKes: Number(absenceKes) || 100,
          latePenaltyKes: Number(lateKes) || 50,
          meetingDay,
          meetingTime,
          mshwariNote,
          loanInterestConfigured: interestConfigured,
          loanInterestRatePercent: interestConfigured ? Number(interestPct) || 3 : 0,
          loanInterestPolicyNote: interestNote,
          groupStartDate,
          provisionalLoanSavingsMultiplier:
            Number(provisionalMultiplier) > 0 ? Number(provisionalMultiplier) : 1,
          formallyApprovedLoanCeilingKes: Math.max(0, Number(formalCeilingKes) || 0),
          loanCalculationMethod: '3% per month simple reducing balance',
          loanActivationDateIso: loanActivationDate || OFFICIAL_LOAN_ACTIVATION_DATE_ISO,
          loanActivationChangeReason: loanActivationChangeReason.trim(),
          mondayMeetLink:
            parseAndNormalizeGoogleMeetInput(mondayMeetLinkInput) || mondayMeetLinkInput.trim(),
        },
        currentUser
      );
      setStatusMsg('Group policy settings updated and recorded in the audit log.');
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to save group policy.');
    } finally {
      setPolicyBusy(false);
    }
  };

  const handleChairLoanDecision = async (
    loan: LoanRecord,
    decision: 'approved' | 'rejected' | 'clarification_requested'
  ) => {
    if (!loan.id) return;
    setStatusMsg('');
    setErrMsg('');
    setLoanBusyId(loan.id);
    try {
      const effectiveDir: DirectoryMember[] =
        directory.length > 0
          ? directory
          : approvedMembersList.map((u) => ({
              uid: u.uid,
              displayName: u.displayName,
              role: u.role === 'pending' ? 'member' : u.role,
              status: u.status === 'pending' || u.status === 'rejected' ? 'approved' : u.status,
              memberCode: u.memberCode,
              joinedDate: u.joinedDate,
            }));
      const amendedPrincipal = Number(loanPrincipalDrafts[loan.id] || loan.principalKes);
      const amendedInstallment = Number(
        loanInstallmentDrafts[loan.id] || loan.proposedInstallmentKes || 0
      );
      const rate = Number(
        loanInterestDrafts[loan.id] ?? (groupConfig.loanInterestRatePercent || 3)
      );
      const dueDate = loanDueDrafts[loan.id] ?? loan.dueDate ?? '';
      const chairNote =
        loanChairNotes[loan.id] ||
        (decision === 'rejected'
          ? 'Declined during Chairperson final review.'
          : decision === 'clarification_requested'
            ? 'Please review and update your repayment schedule details.'
            : 'Approved at 3% per month simple reducing-balance policy.');

      await reviewLoanApplication({
        loan,
        decision,
        interestRatePercent: rate,
        dueDate,
        eligibilityNote: loan.eligibilityNote,
        chairNote,
        amendedPrincipalKes: amendedPrincipal > 0 ? amendedPrincipal : undefined,
        amendedInstallmentKes: amendedInstallment > 0 ? amendedInstallment : undefined,
        nextDueDate: dueDate,
        actor: currentUser,
        directory: effectiveDir,
      });

      setStatusMsg(
        decision === 'approved'
          ? `Approved loan of ${formatKes(amendedPrincipal || loan.principalKes)} for ${loan.memberName}. Member and Treasurer notified; awaiting Treasurer disbursement.`
          : decision === 'rejected'
            ? `Rejected loan application for ${loan.memberName}.`
            : `Requested clarification from ${loan.memberName}.`
      );
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to save Chairperson loan decision.');
    } finally {
      setLoanBusyId('');
    }
  };

  const handleScanPortfolioAlerts = async () => {
    setStatusMsg('');
    setErrMsg('');
    setScanBusy(true);
    try {
      const findings = scanLivePortfolioAnomalies({
        transactions,
        contributions,
        loans,
        repayments,
        receipts: [],
        existingAlerts: fraudAlerts,
        actor: currentUser,
        groupConfig,
      });
      if (findings.length === 0) {
        setStatusMsg('Portfolio anomaly scan complete: no new anomalies detected.');
        return;
      }
      for (const payload of findings) {
        await createFraudAlert({
          payload,
          actor: currentUser,
          dedupeId: `${payload.anomalyType}_${payload.relatedEntityId}_${payload.memberUid}`,
        });
      }
      setStatusMsg(`Portfolio scan logged ${findings.length} new alert(s) for officer review.`);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to scan portfolio alerts.');
    } finally {
      setScanBusy(false);
    }
  };

  const handleReviewApplication = async (
    app: MembershipApplicationRecord,
    status: MembershipApplicationRecord['status']
  ) => {
    if (!app.id) return;
    setStatusMsg('');
    setErrMsg('');
    if (!isOnline) {
      setErrMsg('Offline mode: reconnect before saving membership screening decisions.');
      return;
    }
    const decisionReason = (appDecisionNotesDrafts[app.id] ?? app.decisionReason ?? '').trim();
    if ((status === 'clarification_requested' || status === 'rejected') && !decisionReason) {
      setErrMsg('Please enter a clarification or rejection reason before saving.');
      return;
    }
    setAppBusyId(app.id);
    try {
      await reviewMembershipApplication({
        application: app,
        status,
        referrerVerificationStatus: appVerifyDrafts[app.id] ?? app.referrerVerificationStatus,
        interviewStatus: appInterviewDrafts[app.id] ?? app.interviewStatus,
        interviewNotes: appChairNotesDrafts[app.id] ?? app.interviewNotes ?? '',
        decisionReason,
        actor: currentUser,
      });
      setStatusMsg(
        `Updated application for ${app.fullName} to ${status.replace(/_/g, ' ')}. Note: Portal login accounts are created separately after verified email signup.`
      );
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to save application review.');
    } finally {
      setAppBusyId('');
    }
  };

  const handleResolveChairAlert = async (alert: FraudAlertRecord) => {
    if (!alert.id) return;
    setAlertBusyId(alert.id);
    setStatusMsg('');
    setErrMsg('');
    try {
      const nextStatus = alertResolutionStatus[alert.id] || 'UNDER_REVIEW';
      const note = alertResolutionNotes[alert.id] ?? alert.resolutionNote ?? '';
      await resolveFraudAlert({
        alert,
        status: nextStatus,
        resolutionNote: note,
        actor: currentUser,
      });
      setStatusMsg(`Updated alert ${alert.alertCode} to ${nextStatus.replace(/_/g, ' ')}.`);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to update alert status.');
    } finally {
      setAlertBusyId('');
    }
  };

  const handleSaveOfficialContacts = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg('');
    setErrMsg('');
    setContactsBusy(true);
    try {
      await saveOfficialContacts(
        {
          chairpersonName: chairNameInput,
          chairpersonPhone: chairPhoneInput,
          secretaryName: secNameInput,
          secretaryPhone: secPhoneInput,
          treasurerName: treasNameInput,
          treasurerPhone: treasPhoneInput,
          treasurerWhatsappEnabled: treasWhatsappEnabled,
          technicalEmail: techEmailInput,
          note: contactsNoteInput,
        },
        currentUser
      );
      setStatusMsg(
        'Protected Official Support Contacts updated in Firestore (visible only to verified, approved members).'
      );
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to save official support contacts.');
    } finally {
      setContactsBusy(false);
    }
  };

  const handleReviewMinutesWithKbSync = async (
    minute: MinutesRecord,
    decision: 'approved' | 'rejected' | 'archived',
    reason: string
  ) => {
    setStatusMsg('');
    setErrMsg('');
    try {
      await reviewMinutes({
        minute,
        decision,
        rejectionReason: reason,
        actor: currentUser,
        directory,
      });

      if (decision === 'approved') {
        if (currentUser.role === 'admin' || currentUser.role === 'chairperson') {
          try {
            await syncApprovedMinuteToKb({
              minute: {
                ...minute,
                status: 'approved',
                approvedByUid: currentUser.uid,
                approvedByName: currentUser.displayName,
              },
              actor: currentUser,
              visibility: 'member_approved',
            });
            setStatusMsg(
              `Minutes ${minute.meetingNumber} (${minute.meetingDate}) approved, synced into SAVA Knowledge, and Secretary notified to post/share to WhatsApp.`
            );
          } catch {
            setStatusMsg(
              `Minutes ${minute.meetingNumber} approved & published to members & SAVA knowledge. Secretary has been notified.`
            );
          }
        } else {
          setStatusMsg(
            `Minutes ${minute.meetingNumber} (${minute.meetingDate}) approved, published to members & SAVA knowledge, and Secretary notified to share to WhatsApp.`
          );
        }
      } else if (decision === 'archived' && minute.id) {
        if (currentUser.role === 'admin' || currentUser.role === 'chairperson') {
          try {
            await archiveMinuteKbIfExists(minute.id);
          } catch {
            // Non-fatal if KB chunk was never created
          }
        }
        setStatusMsg(`Minutes ${minute.meetingNumber} archived.`);
      } else {
        setStatusMsg(`Minutes ${minute.meetingNumber} returned to Secretary for revision.`);
      }
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to review minutes.');
    }
  };

  const isAdmin = currentUser.role === 'admin';
  const submittedMinutesCount = minutes.filter((m) => m.status === 'submitted').length;

  return (
    <div className="space-y-6">
      {/* Executive Chairperson Header */}
      <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
            Chairperson Governance & Oversight Desk · {currentUser.displayName} ({currentUser.memberCode})
          </div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-[#14231B] dark:text-[#EAF2EC]">
            Executive Approvals, Policy & Audit Control
          </h1>
          <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] max-w-2xl">
            Approve or reject member onboarding and roles, sign off Secretary minutes before publishing,
            review loan requests, configure group rules, and inspect the immutable audit trail.
          </p>
        </div>
        <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] shrink-0">
          Separation of duties active · Single-officer guard enforced
        </div>
      </div>

      {/* 4-Metric Executive Governance & Financial Oversight Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4 sm:p-5">
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">Approvals Queue</div>
          <div className="font-mono-num text-2xl font-bold text-[#A56D0A] dark:text-[#FBBF24] mt-1.5">
            {pendingUsers.length +
              pendingAttendanceAll.length +
              submittedMinutesCount +
              pendingLoans.length}
          </div>
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-1">
            {pendingUsers.length} members · {pendingAttendanceAll.length} attendance ·{' '}
            {submittedMinutesCount} minutes · {pendingLoans.length} loans
          </div>
        </div>
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4 sm:p-5">
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">Savings + Growth Oversight</div>
          <div className="font-mono-num text-2xl font-bold text-[#0E6B38] dark:text-[#6EE7A0] mt-1.5">
            {formatKes(
              financialOversight.totalIndividualSavingsPoolKes +
                financialOversight.totalGroupGrowthFundKes
            )}
          </div>
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-1">
            Read-only total from Treasurer ledger
          </div>
        </div>
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4 sm:p-5">
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">M-Shwari Holding (Manual)</div>
          <div className="font-mono-num text-2xl font-bold text-[#14231B] dark:text-[#EAF2EC] mt-1.5">
            {formatKes(financialOversight.manualMshwariHoldingsKes)}
          </div>
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-1">
            Outstanding loans: {formatKes(financialOversight.totalOutstandingLoansKes)}
          </div>
        </div>
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4 sm:p-5">
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">Active Group Policy</div>
          <div className="font-mono-num text-2xl font-bold text-[#14231B] dark:text-[#EAF2EC] mt-1.5">
            {formatKes(groupConfig.weeklyContributionKes)}/wk
          </div>
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-1">
            {groupConfig.growthPercentage}% Growth / {groupConfig.savingsPercentage}% Savings · {groupConfig.meetingDay}s
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg w-fit max-w-full overflow-x-auto">
        {(
          [
            ['approvals', `Members & Screening (${pendingUsers.length + pendingApplicationsCount})`],
            ['analytics', 'Executive Analytics'],
            ['attendance', `Attendance & Penalties (${pendingAttendanceAll.length})`],
            ['minutes', `Minutes Review (${submittedMinutesCount})`],
            ['loans', `Loan Approvals (${stage2ReadyLoansCount}/${pendingLoans.length})`],
            ['treasurer_oversight', 'Treasurer Oversight'],
            ['secretary_oversight', 'Secretary Oversight'],
            [
              'treasury_approvals',
              `Treasury Approvals (${
                reversalRequests.filter((r) => r.status === 'PENDING').length +
                treasuryCommands.filter((c) => c.status === 'AWAITING_APPROVAL').length
              })`,
            ],
            ['alerts', `Alerts (${openAlertsCount})`],
            ['policy', 'Group Policy Rules'],
            ['audit', 'Audit Log'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setSubTab(k)}
            className={`px-3.5 py-2 min-h-[44px] rounded-md text-xs font-semibold whitespace-nowrap cursor-pointer ${
              subTab === k
                ? 'bg-white dark:bg-[#1E3125] text-[#14231B] dark:text-[#EAF2EC] shadow-xs'
                : 'text-[#4B5E52] dark:text-[#9DB0A2]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {errMsg && (
        <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-900 dark:text-red-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errMsg}</span>
        </div>
      )}

      {statusMsg && (
        <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {subTab === 'approvals' && (
        <div className="space-y-6">
          {/* Highlighted Pending Member Signups Queue */}
          <div
            className={`rounded-xl p-5 space-y-4 border ${
              pendingUsers.length > 0
                ? 'bg-amber-50/70 dark:bg-amber-950/20 border-amber-300 dark:border-amber-800/70'
                : 'bg-white dark:bg-[#18271D] border-[#DCE5DC] dark:border-[#2A3D30]'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                  <Users className="w-4 h-4 text-[#A56D0A] dark:text-[#FBBF24]" />
                  New Member Signups Awaiting Approval ({pendingUsers.length})
                </h2>
                <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                  Members who created a portal account appear here immediately for role assignment and activation.
                </p>
              </div>
              {pendingUsers.length > 0 && (
                <span className="px-2.5 py-1 rounded-md bg-amber-200/80 dark:bg-amber-900/60 text-amber-950 dark:text-amber-200 text-[11px] font-bold">
                  {pendingUsers.length} Pending Approval
                </span>
              )}
            </div>

            {pendingUsers.length === 0 ? (
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                No pending member signups waiting right now.
              </p>
            ) : (
              <div className="divide-y divide-amber-200/80 dark:divide-amber-900/40">
                {pendingUsers.map((u, idx) => {
                  const currentRole =
                    roleDrafts[u.uid] ||
                    (u.role === 'pending' ? 'member' : (u.role as Exclude<UserRole, 'pending'>));
                  const suggestedCode = `SA-${String(allUsers.length + idx).padStart(3, '0')}`;
                  const currentCode =
                    codeDrafts[u.uid] ??
                    (u.memberCode === 'PENDING' || u.memberCode === 'REJECTED' || !u.memberCode
                      ? suggestedCode
                      : u.memberCode);

                  return (
                    <div
                      key={u.uid}
                      className="py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <MemberAvatar src={u.profilePictureUrl} name={u.displayName} size="sm" />
                        <div className="space-y-0.5 text-xs min-w-0">
                          <div className="font-semibold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                            {u.displayName}{' '}
                            <span className="font-mono-num text-[11px] text-[#A56D0A] dark:text-[#FBBF24]">
                              ({u.memberCode || 'PENDING'})
                            </span>
                          </div>
                          <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                            Joined: {u.joinedDate || getTodayNairobiIso()} · Role Requested:{' '}
                            <strong className="text-[#14231B] dark:text-[#EAF2EC]">{u.role}</strong> · Status:{' '}
                            <strong className="text-[#A56D0A] dark:text-[#FBBF24]">pending</strong>
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          maxLength={24}
                          aria-label={`Member code for ${u.displayName}`}
                          value={currentCode}
                          onChange={(e) =>
                            setCodeDrafts((prev) => ({ ...prev, [u.uid]: e.target.value }))
                          }
                          placeholder={suggestedCode}
                          className="w-24 px-2.5 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                        />
                        <select
                          aria-label={`Role for ${u.displayName}`}
                          value={currentRole}
                          onChange={(e) =>
                            setRoleDrafts((prev) => ({
                              ...prev,
                              [u.uid]: e.target.value as Exclude<UserRole, 'pending'>,
                            }))
                          }
                          className="px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC]"
                        >
                          <option value="member">Member</option>
                          <option value="secretary">Secretary</option>
                          <option value="treasurer">Treasurer</option>
                          <option value="assistant_treasurer">Assistant Treasurer</option>
                          <option value="chairperson">Chairperson</option>
                          {isAdmin && <option value="admin">Admin</option>}
                        </select>
                        <button
                          type="button"
                          disabled={busyUid === u.uid}
                          onClick={() => void handleApproveUser(u, 'approved')}
                          className="px-3.5 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] text-white text-xs font-semibold hover:bg-[#0B572D] disabled:opacity-60 cursor-pointer"
                        >
                          {busyUid === u.uid ? 'Approving...' : 'Approve & Assign'}
                        </button>
                        <button
                          type="button"
                          disabled={busyUid === u.uid}
                          onClick={() => void handleApproveUser(u, 'rejected')}
                          className="px-3 py-2 min-h-[40px] rounded-lg border border-red-200 dark:border-red-900/60 bg-white dark:bg-[#18271D] text-red-700 dark:text-red-400 text-xs font-semibold hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-60 cursor-pointer"
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
            <div>
              <h2 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                <ClipboardCheck className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                Prospective Membership Applications Queue ({membershipApplications.length})
              </h2>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                Confidentially verify referrer introductions and screening interviews per November 2,
                2026 terms. Approving an application for invitation does <strong>not</strong>{' '}
                automatically create login credentials; applicants still complete email verification
                and member role activation below.
              </p>
            </div>

            {membershipApplications.length === 0 ? (
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] py-4 border border-dashed border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg text-center">
                No prospective membership applications submitted yet.
              </p>
            ) : (
              <div className="space-y-3">
                {membershipApplications.map((app) => {
                  const aid = app.id || app.email;
                  const verifyStatus = appVerifyDrafts[aid] ?? app.referrerVerificationStatus;
                  const interviewStatus = appInterviewDrafts[aid] ?? app.interviewStatus;
                  const chairNotes = appChairNotesDrafts[aid] ?? app.interviewNotes ?? '';
                  const decisionNote = appDecisionNotesDrafts[aid] ?? app.decisionReason ?? '';

                  return (
                    <div
                      key={aid}
                      className="border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4 bg-[#FAFAF8] dark:bg-[#132018] space-y-3 text-xs"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="font-bold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                            {app.fullName}{' '}
                            <span className="font-mono-num text-[11px] font-normal text-[#4B5E52] dark:text-[#9DB0A2]">
                              · {app.phone} · {app.email}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                            Submitted: {formatNairobiDateTimeLabel(app.createdAt)} · Referrer:{' '}
                            <strong className="text-[#14231B] dark:text-[#EAF2EC]">
                              {app.referrerName}
                            </strong>
                            {app.referrerPhone ? ` (${app.referrerPhone})` : ''}
                            {app.occupationOrStatus ? ` · Status: ${app.occupationOrStatus}` : ''}
                            {app.monthlySavingsCommitmentKes > 0
                              ? ` · Planned: ${formatKes(app.monthlySavingsCommitmentKes)}/mo`
                              : ''}
                          </div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                            app.status === 'approved_for_onboarding'
                              ? 'bg-emerald-100 dark:bg-emerald-950/60 text-[#0E6B38] dark:text-[#6EE7A0]'
                              : app.status === 'rejected'
                                ? 'bg-red-100 dark:bg-red-950/60 text-red-800 dark:text-red-300'
                                : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                          }`}
                        >
                          {app.status.replace(/_/g, ' ')}
                        </span>
                      </div>

                      <p className="text-xs text-[#14231B] dark:text-[#D5E3D9] leading-relaxed">
                        <strong>Reason for joining:</strong> {app.reason}
                      </p>

                      <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                        Consents: Rules ({app.acceptedRules ? 'Yes' : 'No'}) · 12-Month Loan Gate (
                        {app.acknowledgedLoanTenureRule ? 'Yes' : 'No'}) · Accuracy (
                        {app.confirmedTruthfulness ? 'Yes' : 'No'}) · Privacy Policy (
                        {app.acceptedPrivacyDraft ? 'Yes' : 'No'})
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                        <div>
                          <label className="block text-[11px] font-semibold mb-1">
                            Referrer Verification
                          </label>
                          <select
                            value={verifyStatus}
                            onChange={(e) =>
                              setAppVerifyDrafts((prev) => ({
                                ...prev,
                                [aid]: e.target.value as MembershipApplicationReferrerStatus,
                              }))
                            }
                            className="w-full px-2.5 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-xs"
                          >
                            <option value="pending">Pending</option>
                            <option value="verified">Verified</option>
                            <option value="unconfirmed">Unconfirmed</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold mb-1">
                            Screening Interview
                          </label>
                          <select
                            value={interviewStatus}
                            onChange={(e) =>
                              setAppInterviewDrafts((prev) => ({
                                ...prev,
                                [aid]: e.target.value as MembershipApplicationInterviewStatus,
                              }))
                            }
                            className="w-full px-2.5 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-xs"
                          >
                            <option value="not_scheduled">Not Scheduled</option>
                            <option value="scheduled">Scheduled</option>
                            <option value="completed">Completed</option>
                          </select>
                        </div>
                        <input
                          type="text"
                          maxLength={400}
                          value={chairNotes}
                          onChange={(e) =>
                            setAppChairNotesDrafts((prev) => ({ ...prev, [aid]: e.target.value }))
                          }
                          placeholder="Internal screening notes..."
                          className="px-2.5 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-xs self-end"
                        />
                        <input
                          type="text"
                          maxLength={400}
                          value={decisionNote}
                          onChange={(e) =>
                            setAppDecisionNotesDrafts((prev) => ({ ...prev, [aid]: e.target.value }))
                          }
                          placeholder="Clarification / decision note..."
                          className="px-2.5 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-xs self-end"
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => void exportMembershipApplicationPdf(app)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg border border-[#0E6B38] dark:border-[#6EE7A0] text-[#0E6B38] dark:text-[#6EE7A0] font-semibold hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Download PDF
                        </button>
                        <button
                          type="button"
                          disabled={appBusyId === aid || !app.id || !isOnline}
                          onClick={() =>
                            void handleReviewApplication(app, 'approved_for_onboarding')
                          }
                          className="px-3 py-1.5 min-h-[36px] rounded-lg bg-[#0E6B38] text-white font-semibold hover:bg-[#0B572D] disabled:opacity-50 cursor-pointer"
                        >
                          Approve for Onboarding
                        </button>
                        <button
                          type="button"
                          disabled={appBusyId === aid || !app.id || !isOnline}
                          onClick={() => void handleReviewApplication(app, 'clarification_requested')}
                          className="px-3 py-1.5 min-h-[36px] rounded-lg border border-amber-400 text-amber-800 dark:text-amber-300 font-semibold hover:bg-amber-50 dark:hover:bg-amber-950/30 disabled:opacity-50 cursor-pointer"
                        >
                          Request Clarification
                        </button>
                        <button
                          type="button"
                          disabled={appBusyId === aid || !app.id || !isOnline}
                          onClick={() => void handleReviewApplication(app, 'rejected')}
                          className="px-3 py-1.5 min-h-[36px] rounded-lg border border-red-300 text-red-700 dark:text-red-400 font-semibold hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50 cursor-pointer"
                        >
                          Reject Application
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                  <Users className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                  Member Approvals &amp; Role Assignment
                </h2>
                <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                  Verified group roster: David Oliver (Chairperson), John Okise (Treasurer), Zacheus
                  Okoth (Secretary), Raymax (Member). Only one approved holder per officer role is permitted.
                </p>
              </div>
            </div>

          {sortedAllUsers.length === 0 ? (
            <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] py-6">
              No registered user accounts found yet.
            </p>
          ) : (
            <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
              {sortedAllUsers.map((u) => {
                const isSelf = u.uid === currentUser.uid;
                const lockedAdmin = u.role === 'admin' && !isAdmin;
                const locked = isSelf || lockedAdmin;
                const currentRole =
                  roleDrafts[u.uid] ||
                  (u.role === 'pending' ? 'member' : (u.role as Exclude<UserRole, 'pending'>));
                const currentCode =
                  codeDrafts[u.uid] ??
                  (u.memberCode === 'PENDING' || u.memberCode === 'REJECTED' ? '' : u.memberCode);

                return (
                  <div
                    key={u.uid}
                    className="py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-1 text-xs">
                      <div className="font-semibold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                        {u.displayName}{' '}
                        <span className="font-mono-num text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                          ({u.memberCode})
                        </span>
                      </div>
                      <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                        Current Role:{' '}
                        <strong className="text-[#14231B] dark:text-[#EAF2EC]">{u.role}</strong> · Status:{' '}
                        <strong
                          className={
                            u.status === 'approved'
                              ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                              : u.status === 'pending'
                                ? 'text-[#A56D0A] dark:text-[#FBBF24]'
                                : 'text-red-700 dark:text-red-400'
                          }
                        >
                          {u.status}
                        </strong>
                      </div>
                      {isExcludedDuplicateMemberAccount(u) && (
                        <div className="inline-flex items-center gap-1 rounded-md border border-amber-300 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 text-[11px] font-semibold text-[#A56D0A] dark:text-[#FBBF24]">
                          {EXCLUDED_DUPLICATE_MEMBER_REASON}
                        </div>
                      )}
                    </div>

                    {isSelf ? (
                      <div className="inline-flex items-center gap-1.5 text-xs text-[#4B5E52] dark:text-[#9DB0A2] px-3 py-2 rounded-lg bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] w-fit">
                        <Lock className="w-3.5 h-3.5" />
                        Current user (locked)
                      </div>
                    ) : !locked ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          maxLength={24}
                          value={currentCode}
                          onChange={(e) =>
                            setCodeDrafts((prev) => ({ ...prev, [u.uid]: e.target.value }))
                          }
                          placeholder="SA-001"
                          className="w-24 px-2.5 py-2 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                        />
                        <select
                          value={currentRole}
                          onChange={(e) =>
                            setRoleDrafts((prev) => ({
                              ...prev,
                              [u.uid]: e.target.value as Exclude<UserRole, 'pending'>,
                            }))
                          }
                          className="px-3 py-2 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC]"
                        >
                          <option value="member">Member</option>
                          <option value="secretary">Secretary</option>
                          <option value="treasurer">Treasurer</option>
                          <option value="assistant_treasurer">Assistant Treasurer</option>
                          <option value="chairperson">Chairperson</option>
                          {isAdmin && <option value="admin">Admin</option>}
                        </select>
                        <button
                          type="button"
                          disabled={busyUid === u.uid}
                          onClick={() => void handleApproveUser(u, 'approved')}
                          className="px-3.5 py-2 min-h-[44px] rounded-lg bg-[#0E6B38] text-white text-xs font-semibold hover:bg-[#0B572D] disabled:opacity-60 cursor-pointer"
                        >
                          {u.status === 'pending'
                            ? 'Approve & Assign'
                            : u.status === 'rejected' || u.status === 'suspended'
                              ? 'Reactivate'
                              : 'Save Role'}
                        </button>
                        {u.status === 'pending' && (
                          <button
                            type="button"
                            disabled={busyUid === u.uid}
                            onClick={() => void handleApproveUser(u, 'rejected')}
                            className="px-3 py-2 min-h-[44px] rounded-lg border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 text-xs font-semibold hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-60 cursor-pointer"
                          >
                            Reject
                          </button>
                        )}
                        {u.status === 'approved' && (
                          <button
                            type="button"
                            disabled={busyUid === u.uid}
                            onClick={() => void handleApproveUser(u, 'suspended')}
                            className="px-3 py-2 min-h-[44px] rounded-lg border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 text-xs font-semibold hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-60 cursor-pointer"
                          >
                            Suspend
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                        Administrator account (protected)
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          </div>
        </div>
      )}

      {subTab === 'attendance' && (
        <div className="space-y-6">
          <MondayAttendanceMarker
            currentUser={currentUser}
            approvedMembers={approvedMembersList}
            attendanceRecords={attendanceRecords}
            meetingResponses={meetingResponses}
            meetings={meetings}
            groupConfig={groupConfig}
            clockState={clockState}
            selectedWeekDate={selectedAttWeek}
            onSelectWeekDate={(wk) => {
              setAttWeekManual(true);
              setSelectedAttWeek(wk);
            }}
            canVerifyChairDecision
            onVerifyDecision={handleConfirmAttendance}
            busyVerifyKey={attBusyId}
            title="Monday Session Roll Call, Timestamps & Live Quorum"
          />

          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <h2 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                <Clock className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                Chairperson Attendance Verification &amp; Penalty Confirmation
              </h2>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] max-w-2xl">
                Verify whether members who registered in the portal actually attended the meeting,
                view full member apologies, and confirm whether to accept or waive system-flagged late ({formatKes(groupConfig.latePenaltyKes)}) or
                missed-cutoff ({formatKes(groupConfig.absencePenaltyKes)}) penalties before they post to the ledger.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <select
                aria-label="Select Monday meeting week"
                value={selectedAttWeek}
                onChange={(e) => {
                  setAttWeekManual(true);
                  setSelectedAttWeek(e.target.value);
                }}
                className="px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
              >
                {availableAttendanceWeeks.map((wk) => (
                  <option key={wk} value={wk}>
                    Meeting {wk}
                  </option>
                ))}
              </select>
              {canFlagSelectedWeek && (
                <button
                  type="button"
                  disabled={flagCutoffBusy}
                  onClick={() => void handleFlagUncheckedMembers()}
                  className="px-3.5 py-2 min-h-[40px] rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  {flagCutoffBusy
                    ? 'Flagging...'
                    : `Flag Unchecked Members (${uncheckedSelectedWeekMembers.length})`}
                </button>
              )}
            </div>
          </div>

          {(() => {
            const renderAttendanceRow = (rec: AttendanceCheckInRecord, showWeekTag = false) => {
              const recKey = rec.id || `${rec.weekDate}_${rec.memberUid}`;
              const decision = getNormalizedChairDecision(rec);
              const isPending = decision === 'pending';
              const proposedFee =
                rec.proposedPenaltyKes ??
                (rec.status === 'late'
                  ? groupConfig.latePenaltyKes
                  : rec.status === 'absent_cutoff'
                    ? groupConfig.absencePenaltyKes
                    : 0);
              const busy = attBusyId === recKey;
              const isApologyExpanded = expandedApologyKey === recKey;
              const matchingRsvp = meetingResponses.find(
                (r) => r.memberUid === rec.memberUid && r.meetingDate === rec.weekDate
              );
              const apologyDetailText =
                matchingRsvp?.apologyReason || rec.notes || 'No detailed apology reason entered.';

              return (
                <div key={`${showWeekTag ? 'all_' : 'wk_'}${recKey}`} className="py-4 space-y-3 text-xs">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                          {rec.memberName}
                        </span>
                        {showWeekTag && (
                          <span className="px-2 py-0.5 rounded bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] font-mono-num text-[11px] text-[#14231B] dark:text-[#EAF2EC]">
                            {rec.weekDate}
                          </span>
                        )}
                        <span
                          className={`font-semibold ${
                            rec.status === 'present'
                              ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                              : rec.status === 'absent_apology'
                                ? 'text-amber-700 dark:text-amber-300'
                                : rec.status === 'late'
                                  ? 'text-[#A56D0A] dark:text-[#FBBF24]'
                                  : 'text-red-700 dark:text-red-400'
                          }`}
                        >
                          {rec.status === 'present'
                            ? 'Member Check-In: Present'
                            : rec.status === 'absent_apology'
                              ? 'Member Notice: Absent with Apology'
                              : rec.status === 'late'
                                ? 'System Notice: Late Check-In (9:10–9:15 PM)'
                                : 'System Notice: Missed 9:15 PM Cutoff'}
                        </span>
                        {(rec.status === 'absent_apology' || Boolean(matchingRsvp?.apologyReason) || Boolean(rec.notes)) && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedApologyKey(isApologyExpanded ? null : recKey)
                            }
                            className="px-2.5 py-1 rounded-md border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#0E6B38] dark:text-[#6EE7A0] text-[11px] font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
                          >
                            {isApologyExpanded
                              ? 'Hide Details'
                              : rec.status === 'absent_apology'
                                ? 'View Apology'
                                : 'View Note'}
                          </button>
                        )}
                      </div>
                      <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                        {rec.notes} · Proposed fee:{' '}
                        <strong className="font-mono-num text-[#14231B] dark:text-[#EAF2EC]">
                          {formatKes(proposedFee)}
                        </strong>
                      </div>
                    </div>

                    {!isPending && (
                      <div
                        className={`px-3 py-2 rounded-lg border text-xs font-semibold w-fit ${
                          decision === 'confirmed_present' || decision === 'waived'
                            ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-[#0E6B38] dark:text-[#6EE7A0]'
                            : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
                        }`}
                      >
                        {decision === 'confirmed_present'
                          ? 'Confirmed Present by Chairperson (KSh 0)'
                          : decision === 'waived'
                            ? rec.status === 'absent_apology'
                              ? 'Apology Approved · Fee Waived (KSh 0)'
                              : 'Penalty Waived by Chairperson (KSh 0)'
                            : `Penalty Accepted & Charged (${formatKes(rec.penaltyKes)})`}
                        {rec.reviewedByName ? ` · ${rec.reviewedByName}` : ''}
                      </div>
                    )}
                  </div>

                  {isApologyExpanded && (
                    <div className="rounded-lg border border-amber-300/80 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/20 p-3 space-y-1 text-xs">
                      <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                        {rec.status === 'absent_apology'
                          ? `Member Apology Details (${rec.memberName} · ${rec.weekDate})`
                          : `Check-In Note (${rec.memberName} · ${rec.weekDate})`}
                      </div>
                      <p className="text-[#14231B] dark:text-[#D5E3D9] whitespace-pre-wrap">
                        {apologyDetailText}
                      </p>
                      <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                        Submitted:{' '}
                        {formatNairobiDateTimeLabel(
                          rec.checkedInAt ||
                            rec.updatedAt ||
                            matchingRsvp?.updatedAt ||
                            matchingRsvp?.createdAt
                        )}
                        {matchingRsvp
                          ? ` · Synced from ${matchingRsvp.source === 'ally_member' ? 'AllyMember App' : 'Website'}`
                          : ''}
                      </div>
                    </div>
                  )}

                  {isPending ? (
                    <div className="flex flex-col lg:flex-row lg:items-center gap-2.5 pt-1">
                      <input
                        type="text"
                        maxLength={200}
                        value={attNotesDraft[recKey] || ''}
                        onChange={(e) =>
                          setAttNotesDraft((prev) => ({ ...prev, [recKey]: e.target.value }))
                        }
                        placeholder={
                          rec.status === 'absent_apology'
                            ? 'Optional Chairperson review note (e.g. Valid reason approved, or Unexcused absence)...'
                            : 'Optional verification note (e.g. Verified in call, or No-show despite portal check-in)...'
                        }
                        className="flex-1 px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                      />
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {rec.status === 'present' ? (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleConfirmAttendance(rec, 'confirmed_present')}
                              className="px-3.5 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white font-semibold cursor-pointer disabled:opacity-60"
                            >
                              {busy ? 'Saving...' : 'Confirm Present (KSh 0)'}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleConfirmAttendance(rec, 'charge_late')}
                              className="px-3.5 py-2 min-h-[40px] rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-semibold cursor-pointer disabled:opacity-60"
                            >
                              Mark Late ({formatKes(groupConfig.latePenaltyKes)})
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleConfirmAttendance(rec, 'charge_absent')}
                              className="px-3.5 py-2 min-h-[40px] rounded-lg bg-red-700 hover:bg-red-800 text-white font-semibold cursor-pointer disabled:opacity-60"
                            >
                              No-Show ({formatKes(groupConfig.absencePenaltyKes)})
                            </button>
                          </>
                        ) : rec.status === 'absent_apology' ? (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleConfirmAttendance(rec, 'waived')}
                              className="px-3.5 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white font-semibold cursor-pointer disabled:opacity-60"
                            >
                              {busy ? 'Saving...' : 'Approve Apology (KSh 0)'}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleConfirmAttendance(rec, 'confirmed_present')}
                              className="px-3.5 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#14231B] dark:text-[#EAF2EC] font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer disabled:opacity-60"
                            >
                              Attended Anyway (KSh 0)
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleConfirmAttendance(rec, 'charge_absent')}
                              className="px-3.5 py-2 min-h-[40px] rounded-lg bg-red-700 hover:bg-red-800 text-white font-semibold cursor-pointer disabled:opacity-60"
                            >
                              Reject Apology · Fine ({formatKes(groupConfig.absencePenaltyKes)})
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void handleConfirmAttendance(
                                  rec,
                                  rec.status === 'late' ? 'charge_late' : 'charge_absent'
                                )
                              }
                              className="px-3.5 py-2 min-h-[40px] rounded-lg bg-red-700 hover:bg-red-800 text-white font-semibold cursor-pointer disabled:opacity-60"
                            >
                              {busy
                                ? 'Posting...'
                                : `Accept Penalty (${formatKes(
                                    rec.status === 'late'
                                      ? groupConfig.latePenaltyKes
                                      : groupConfig.absencePenaltyKes
                                  )})`}
                            </button>
                            {rec.status === 'late' && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleConfirmAttendance(rec, 'charge_absent')}
                                className="px-3.5 py-2 min-h-[40px] rounded-lg border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 font-semibold hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer disabled:opacity-60"
                              >
                                No-Show ({formatKes(groupConfig.absencePenaltyKes)})
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleConfirmAttendance(rec, 'waived')}
                              className="px-3.5 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#14231B] dark:text-[#EAF2EC] font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer disabled:opacity-60"
                            >
                              Waive Penalty (KSh 0)
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ) : (
                    rec.reviewNote && (
                      <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                        Chairperson Note: {rec.reviewNote}
                      </div>
                    )
                  )}
                </div>
              );
            };

            return (
              <>
                {pendingAttendanceAll.length > 0 && (
                  <div className="rounded-xl border border-amber-300 dark:border-amber-800/70 bg-amber-50/60 dark:bg-amber-950/20 p-4 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-amber-950 dark:text-amber-200">
                        Pending Verification &amp; Apologies Across All Meetings ({pendingAttendanceAll.length})
                      </h3>
                      <span className="text-[11px] text-amber-800 dark:text-amber-300">
                        Action items below apply across all meeting dates
                      </span>
                    </div>
                    <div className="divide-y divide-amber-200/70 dark:divide-amber-900/40">
                      {pendingAttendanceAll.map((rec) => renderAttendanceRow(rec, true))}
                    </div>
                  </div>
                )}

                {weekAttendanceRecords.length === 0 ? (
                  <div className="py-8 text-center border border-dashed border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                    No check-ins or penalty notices recorded for {selectedAttWeek} yet.
                    {availableAttendanceWeeks.length > 1 && ' Select another date above or check Synced RSVPs below.'}
                  </div>
                ) : (
                  <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                    {weekAttendanceRecords.map((rec) => renderAttendanceRow(rec, false))}
                  </div>
                )}
              </>
            );
          })()}

          {meetingResponses.length > 0 && (
            <div className="border-t border-[#DCE5DC] dark:border-[#2A3D30] pt-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#14231B] dark:text-[#EAF2EC]">
                    Synced Meeting Registrations, Apologies &amp; RSVPs (Website + AllyMember)
                  </h3>
                  <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                    Verify attending members directly or click View Apology to inspect and approve/reject excuses.
                  </p>
                </div>
                <span className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                  {meetingResponses.filter((r) => r.responseStatus === 'apology').length} apologies ·{' '}
                  {meetingResponses.filter((r) => r.responseStatus === 'attending').length} registered attending
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {meetingResponses.slice(0, 30).map((resp) => {
                  const docId = `${resp.meetingDate}_${resp.memberUid}`;
                  const existingAtt = attendanceRecords.find(
                    (a) =>
                      a.id === docId ||
                      (a.weekDate === resp.meetingDate && a.memberUid === resp.memberUid)
                  );
                  const decision = existingAtt ? getNormalizedChairDecision(existingAtt) : 'pending';
                  const isPending = decision === 'pending';
                  const syntheticRecord: AttendanceCheckInRecord = existingAtt || {
                    id: docId,
                    weekDate: resp.meetingDate,
                    memberUid: resp.memberUid,
                    memberName: resp.memberName,
                    status: resp.responseStatus === 'apology' ? 'absent_apology' : 'present',
                    proposedPenaltyKes: 0,
                    penaltyKes: 0,
                    penaltyTxId: '',
                    recordedByUid: resp.memberUid,
                    chairDecision: 'pending',
                    notes:
                      resp.apologyReason ||
                      `Synced ${resp.source === 'ally_member' ? 'AllyMember App' : 'Website'} RSVP`,
                  };
                  const busy = attBusyId === docId;
                  const rsvpKey = `rsvp_${docId}`;
                  const isApologyOpen = expandedApologyKey === rsvpKey;

                  return (
                    <div
                      key={resp.id || docId}
                      className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-3.5 text-xs space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                            {resp.memberName} ({resp.memberCode})
                          </div>
                          <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                            Meeting {resp.meetingNumber} ({resp.meetingDate}) · Source:{' '}
                            {resp.source === 'ally_member' ? 'AllyMember App' : 'Website'}
                          </div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-semibold shrink-0 ${
                            resp.responseStatus === 'apology'
                              ? 'bg-amber-100 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200'
                              : 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200'
                          }`}
                        >
                          {resp.responseStatus === 'apology' ? 'Absent with Apology' : 'Registered Attending'}
                        </span>
                      </div>

                      {resp.responseStatus === 'apology' && (
                        <div className="space-y-1.5">
                          <button
                            type="button"
                            onClick={() => setExpandedApologyKey(isApologyOpen ? null : rsvpKey)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-amber-300 dark:border-amber-700 bg-white dark:bg-[#18271D] text-amber-900 dark:text-amber-200 text-[11px] font-semibold cursor-pointer"
                          >
                            {isApologyOpen ? 'Hide Apology Reason' : 'View Apology Reason'}
                          </button>
                          {(isApologyOpen || Boolean(resp.apologyReason)) && (
                            <div className="text-[11px] text-[#14231B] dark:text-[#EAF2EC] bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded px-2.5 py-2 space-y-1">
                              <div>
                                <strong>Apology:</strong>{' '}
                                {resp.apologyReason || 'Member selected Absent with Apology without entering text.'}
                              </div>
                              {isApologyOpen && (resp.updatedAt || resp.createdAt) && (
                                <div className="text-[10px] text-[#4B5E52] dark:text-[#9DB0A2]">
                                  Submitted: {formatNairobiDateTimeLabel(resp.updatedAt || resp.createdAt)}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {!isPending ? (
                        <div
                          className={`px-2.5 py-1.5 rounded-md border text-[11px] font-semibold w-fit ${
                            decision === 'confirmed_present' || decision === 'waived'
                              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-[#0E6B38] dark:text-[#6EE7A0]'
                              : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
                          }`}
                        >
                          {decision === 'confirmed_present'
                            ? 'Verified Present (KSh 0)'
                            : decision === 'waived'
                              ? 'Apology Approved · Waived (KSh 0)'
                              : `Fine Charged (${formatKes(existingAtt?.penaltyKes || groupConfig.absencePenaltyKes)})`}
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          {resp.responseStatus === 'apology' ? (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleConfirmAttendance(syntheticRecord, 'waived')}
                                className="px-2.5 py-1.5 min-h-[34px] rounded-md bg-[#0E6B38] hover:bg-[#0B572D] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-60"
                              >
                                {busy ? 'Saving...' : 'Approve Apology (KSh 0)'}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  void handleConfirmAttendance(syntheticRecord, 'confirmed_present')
                                }
                                className="px-2.5 py-1.5 min-h-[34px] rounded-md border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-[#14231B] dark:text-[#EAF2EC] text-[11px] font-semibold cursor-pointer disabled:opacity-60"
                              >
                                Attended Anyway
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  void handleConfirmAttendance(syntheticRecord, 'charge_absent')
                                }
                                className="px-2.5 py-1.5 min-h-[34px] rounded-md bg-red-700 hover:bg-red-800 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-60"
                              >
                                Reject · Fine ({formatKes(groupConfig.absencePenaltyKes)})
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  void handleConfirmAttendance(syntheticRecord, 'confirmed_present')
                                }
                                className="px-2.5 py-1.5 min-h-[34px] rounded-md bg-[#0E6B38] hover:bg-[#0B572D] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-60"
                              >
                                {busy ? 'Saving...' : 'Verify Present (KSh 0)'}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  void handleConfirmAttendance(syntheticRecord, 'charge_late')
                                }
                                className="px-2.5 py-1.5 min-h-[34px] rounded-md bg-amber-700 hover:bg-amber-800 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-60"
                              >
                                Late ({formatKes(groupConfig.latePenaltyKes)})
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  void handleConfirmAttendance(syntheticRecord, 'charge_absent')
                                }
                                className="px-2.5 py-1.5 min-h-[34px] rounded-md bg-red-700 hover:bg-red-800 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-60"
                              >
                                No-Show ({formatKes(groupConfig.absencePenaltyKes)})
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          </div>
        </div>
      )}

      {subTab === 'minutes' && (
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
          <h2 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
            <FileCheck2 className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
            Minutes Approval & Publishing Queue
          </h2>
          {submittedMinutes.length === 0 ? (
            <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] py-8 text-center border border-dashed border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg">
              No minutes submitted by the Secretary yet.
            </p>
          ) : (
            <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
              {submittedMinutes.map((m) => (
                <div key={m.id} className="py-4 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                        {m.meetingNumber} — {m.meetingTitle}
                      </span>
                      <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                        {m.meetingDate} · Prepared by {m.authoredByName} · Status: {m.status}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPreviewMin(previewMin?.id === m.id ? null : m)}
                        className="px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] font-semibold text-[#14231B] dark:text-[#EAF2EC] cursor-pointer"
                      >
                        {previewMin?.id === m.id ? 'Hide Text' : 'Inspect'}
                      </button>
                      {m.status === 'submitted' && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleReviewMinutesWithKbSync(m, 'approved', '')}
                            className="inline-flex items-center gap-1 px-3 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] text-white font-semibold cursor-pointer"
                          >
                            <ClipboardCheck className="w-3.5 h-3.5" />
                            Approve & Publish
                          </button>
                          <button
                            type="button"
                            onClick={() => setRejectId(m.id || null)}
                            className="inline-flex items-center gap-1 px-3 py-2 min-h-[40px] rounded-lg border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 font-semibold cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Return
                          </button>
                        </>
                      )}
                      {m.status === 'approved' && (
                        <>
                          <a
                            href={getWhatsAppShareUrl(formatWhatsAppMinutes(m))}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] text-white font-semibold hover:bg-[#0B572D]"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                            Share on WhatsApp
                          </a>
                          <button
                            type="button"
                            onClick={() => {
                              const shareText = formatWhatsAppMinutes(m);
                              void navigator.clipboard?.writeText(shareText);
                              setStatusMsg(
                                `Copied approved minutes ${m.meetingNumber} — ready to paste to WhatsApp or share elsewhere.`
                              );
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] font-semibold text-[#14231B] dark:text-[#EAF2EC] cursor-pointer"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            Copy
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleReviewMinutesWithKbSync(m, 'archived', '')}
                            className="px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] font-semibold text-[#14231B] dark:text-[#EAF2EC] cursor-pointer"
                          >
                            Archive
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {rejectId === m.id && (
                    <div className="flex gap-2 pt-2">
                      <input
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        placeholder="State corrections needed by Secretary..."
                        className="flex-1 px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          void handleReviewMinutesWithKbSync(
                            m,
                            'rejected',
                            rejectReason || 'Revision requested'
                          );
                          setRejectId(null);
                          setRejectReason('');
                        }}
                        className="px-3 py-2 rounded-lg bg-red-700 text-white font-semibold cursor-pointer"
                      >
                        Send Back
                      </button>
                    </div>
                  )}

                  {previewMin?.id === m.id && (
                    <pre className="whitespace-pre-wrap font-sans p-4 rounded-lg bg-[#FAFAF8] dark:bg-[#121F17] border border-[#DCE5DC] dark:border-[#2A3D30] text-[#14231B] dark:text-[#EAF2EC] text-xs leading-relaxed">
                      {m.formattedDocument}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {subTab === 'loans' && (
        <div className="space-y-6">
          {/* Stage 2 Final Chairperson Loan Approval Queue */}
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
            <div>
              <h2 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                <Shield className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                Final Chairperson Loan Approval Queue ({stage2ReadyLoansCount} ready · {pendingLoans.length} total open)
              </h2>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                Stage 2 final authority: review the Treasurer&apos;s Stage 1 assessment, SAVA /100
                rating, verified 75% savings cap, and uncommitted pool ({formatKes(financialOversight.availableUncommittedLendingFundsKes)})
                before approving or rejecting. Approval authorizes Treasurer disbursement; it does not release funds automatically.
              </p>
            </div>

            {pendingLoans.length === 0 ? (
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] py-8 text-center border border-dashed border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg">
                No loan applications currently open for Chairperson decision.
              </p>
            ) : (
              <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                {pendingLoans.map((l) => {
                  const id = l.id || '';
                  const applicantUser = allUsers.find((u) => u.uid === l.memberUid);
                  const assessment = assessMemberLoanCapacity({
                    member: applicantUser || {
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
                  const draftPrincipal = Number(loanPrincipalDrafts[id] ?? l.principalKes);
                  const draftInstallment = Number(
                    loanInstallmentDrafts[id] ?? (l.proposedInstallmentKes || l.principalKes)
                  );
                  const sim = simulateReducingBalanceSchedule({
                    principalKes: draftPrincipal,
                    monthlyRatePercent: Number(
                      loanInterestDrafts[id] ?? (groupConfig.loanInterestRatePercent || 3)
                    ),
                    installmentKes: draftInstallment,
                    frequency: l.repaymentFrequency || 'monthly',
                    declaredMonthlyCapacityKes: l.declaredMonthlyCapacityKes,
                  });
                  const isSelf = l.memberUid === currentUser.uid;
                  const stage1Complete = l.status === 'pending_chairperson_review';
                  const busy = loanBusyId === id;

                  return (
                    <div key={id} className="py-4 space-y-3 text-xs">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex items-center gap-3 min-w-0">
                          <MemberAvatar
                            src={
                              applicantUser?.profilePictureUrl ||
                              directory.find((d) => d.uid === l.memberUid)?.profilePictureUrl
                            }
                            name={l.memberName}
                            size="sm"
                          />
                          <div>
                            <div className="font-semibold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                              {l.memberName}{' '}
                              <span className="font-mono-num text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                                ({applicantUser?.memberCode || 'Member'})
                              </span>
                            </div>
                            <div className="font-mono-num text-[#0E6B38] dark:text-[#6EE7A0] font-bold">
                              Requested: {formatKes(l.principalKes)} · {l.repaymentSourceCategory || 'Declared plan'} ({formatKes(l.declaredMonthlyCapacityKes || 0)}/mo)
                            </div>
                          </div>
                        </div>
                        <span
                          className={`px-2.5 py-1 rounded font-semibold ${
                            stage1Complete
                              ? 'bg-emerald-100 dark:bg-emerald-950/60 text-[#0E6B38] dark:text-[#6EE7A0]'
                              : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                          }`}
                        >
                          {l.status.replace(/_/g, ' ').toUpperCase()}
                        </span>
                      </div>

                      <p className="text-[#4B5E52] dark:text-[#9DB0A2]">Purpose: {l.purpose}</p>

                      {l.treasurerRecommendation && (
                        <div className="p-2.5 rounded-lg bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30]">
                          <strong>Treasurer Stage 1 Recommendation:</strong>{' '}
                          <span className="uppercase font-semibold">
                            {l.treasurerRecommendation.replace(/_/g, ' ')}
                          </span>{' '}
                          ({l.treasurerReviewedByName || 'Treasurer'})
                          {l.treasurerNote ? ` — "${l.treasurerNote}"` : ''}
                        </div>
                      )}

                      {!stage1Complete && (
                        <div className="text-[11px] text-amber-800 dark:text-amber-300 font-semibold">
                          Note: This application is still in Stage 1 Treasurer assessment ({l.status.replace(/_/g, ' ')}). Normally the Treasurer forwards recommendations before final decision.
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 p-3 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30]">
                        <div>
                          <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">SAVA Rating</div>
                          <div className="font-mono-num font-bold text-[#14231B] dark:text-[#EAF2EC]">
                            {assessment.rating.totalScore}/100 ({assessment.rating.repaymentHistoryLabel})
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                            Verified 75% Savings / 1x Cap
                          </div>
                          <div className="font-mono-num font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
                            {formatKes(assessment.verifiedIndividualSavingsKes)} (Max{' '}
                            {formatKes(assessment.recommendedCeilingKes)})
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">12-Month Eligibility</div>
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
                        </div>
                        <div>
                          <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                            3% Reducing-Balance Schedule
                          </div>
                          <div className="font-mono-num text-[#14231B] dark:text-[#EAF2EC]">
                            ~{sim.estimatedDurationMonths || '?'} mo · Est Int{' '}
                            {formatKes(sim.estimatedTotalInterestKes)} ·{' '}
                            <span
                              className={
                                sim.affordabilityFlag === 'unaffordable_review_required'
                                  ? 'text-red-700 dark:text-red-400 font-semibold'
                                  : 'text-[#0E6B38] dark:text-[#6EE7A0] font-semibold'
                              }
                            >
                              {sim.affordabilityFlag.replace(/_/g, ' ')}
                            </span>
                          </div>
                        </div>
                      </div>

                      {isSelf ? (
                        <div className="p-2.5 rounded bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 text-amber-800 dark:text-amber-300 font-semibold">
                          Conflict-of-interest guard: You cannot approve or reject your own loan.
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                            <div>
                              <label className="block text-[11px] font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                                Approved Principal (KES)
                              </label>
                              <input
                                type="number"
                                min={1}
                                value={loanPrincipalDrafts[id] ?? String(l.principalKes)}
                                onChange={(e) =>
                                  setLoanPrincipalDrafts((p) => ({ ...p, [id]: e.target.value }))
                                }
                                className="w-full px-2.5 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                                Instalment (KES)
                              </label>
                              <input
                                type="number"
                                min={1}
                                value={
                                  loanInstallmentDrafts[id] ??
                                  String(l.proposedInstallmentKes || '')
                                }
                                onChange={(e) =>
                                  setLoanInstallmentDrafts((p) => ({ ...p, [id]: e.target.value }))
                                }
                                className="w-full px-2.5 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                                Interest % / mo
                              </label>
                              <input
                                type="number"
                                min={0}
                                max={100}
                                step="0.5"
                                value={
                                  loanInterestDrafts[id] ??
                                  String(groupConfig.loanInterestRatePercent || 3)
                                }
                                onChange={(e) =>
                                  setLoanInterestDrafts((p) => ({ ...p, [id]: e.target.value }))
                                }
                                className="w-full px-2.5 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                                Repayment Due Date
                              </label>
                              <input
                                type="date"
                                value={loanDueDrafts[id] ?? l.dueDate ?? ''}
                                onChange={(e) =>
                                  setLoanDueDrafts((p) => ({ ...p, [id]: e.target.value }))
                                }
                                className="w-full px-2.5 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                                Chairperson Note
                              </label>
                              <input
                                maxLength={350}
                                value={loanChairNotes[id] ?? ''}
                                onChange={(e) =>
                                  setLoanChairNotes((p) => ({ ...p, [id]: e.target.value }))
                                }
                                placeholder="Final decision note..."
                                className="w-full px-2.5 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC]"
                              />
                            </div>
                          </div>

                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleChairLoanDecision(l, 'approved')}
                              className="px-4 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] text-white font-semibold cursor-pointer disabled:opacity-50"
                            >
                              {busy ? 'Saving...' : 'Approve Loan'}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void handleChairLoanDecision(l, 'clarification_requested')
                              }
                              className="px-4 py-2 min-h-[40px] rounded-lg border border-amber-400 text-amber-800 dark:text-amber-300 font-semibold cursor-pointer disabled:opacity-50"
                            >
                              Request Clarification
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleChairLoanDecision(l, 'rejected')}
                              className="px-4 py-2 min-h-[40px] rounded-lg border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 font-semibold cursor-pointer disabled:opacity-50"
                            >
                              Reject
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

          {/* Overdue Loans Oversight & Dual-Officer Savings Recovery Counter-Approval */}
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
            <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
              Overdue Loan Oversight &amp; Dual-Officer Savings Recovery ({activeOverdueLoans.length})
            </h2>
            {activeOverdueLoans.length === 0 ? (
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] py-4">
                No active or overdue loans currently requiring Chairperson oversight.
              </p>
            ) : (
              <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                {activeOverdueLoans.map(({ loan: l, position }) => {
                  const id = l.id || '';
                  const busy = loanBusyId === id;
                  const recoveryPendingChair = l.recoveryStatus === 'requested_by_treasurer';
                  return (
                    <div key={id} className="py-3.5 space-y-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <strong className="text-sm text-[#14231B] dark:text-[#EAF2EC]">
                            {l.memberName}
                          </strong>{' '}
                          <span className="font-mono-num text-[#4B5E52] dark:text-[#9DB0A2]">
                            · Remaining {formatKes(position.totalOutstandingKes)} · Next Due{' '}
                            {position.nextDueDate || '—'}
                          </span>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded font-semibold ${
                            position.isOverdue
                              ? 'bg-red-100 dark:bg-red-950/60 text-red-800 dark:text-red-300'
                              : 'bg-emerald-100 dark:bg-emerald-950/60 text-[#0E6B38] dark:text-[#6EE7A0]'
                          }`}
                        >
                          {position.isOverdue ? `OVERDUE (${position.daysPastDue}d)` : 'ACTIVE'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          value={chairFollowUpDrafts[id] ?? l.followUpDecision ?? ''}
                          onChange={(e) =>
                            setChairFollowUpDrafts((p) => ({ ...p, [id]: e.target.value }))
                          }
                          placeholder="Chairperson overdue follow-up decision..."
                          className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC]"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setLoanBusyId(id);
                            try {
                              await recordOverdueFollowUp({
                                loan: l,
                                followUpDecision:
                                  chairFollowUpDrafts[id] || 'Chairperson overdue follow-up logged',
                                markOverdue: position.isOverdue,
                                actor: currentUser,
                              });
                              setStatusMsg(`Recorded follow-up decision for ${l.memberName}.`);
                            } finally {
                              setLoanBusyId('');
                            }
                          }}
                          className="px-3 py-1.5 rounded border border-[#DCE5DC] dark:border-[#2A3D30] font-semibold text-[#14231B] dark:text-[#EAF2EC] cursor-pointer"
                        >
                          Save Follow-Up
                        </button>
                      </div>

                      <div className="p-2.5 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] flex flex-wrap items-center gap-2">
                        {recoveryPendingChair ? (
                          <>
                            <span className="text-amber-800 dark:text-amber-300 font-semibold">
                              Treasurer ({l.recoveryRequestedByName || 'Treasurer'}) requested savings
                              recovery of{' '}
                              {formatKes(l.recoveryAmountKes || position.totalOutstandingKes)}:
                            </span>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                setErrMsg('');
                                setLoanBusyId(id);
                                try {
                                  const rcp = await executeDualOfficerSavingsRecovery({
                                    loan: l,
                                    principalPortionKes: position.remainingPrincipalKes,
                                    interestPortionKes: position.remainingInterestKes,
                                    actor: currentUser,
                                    markClearedIfZero: true,
                                  });
                                  setStatusMsg(
                                    `Dual-officer savings recovery executed for ${l.memberName} (Receipt ${rcp}).`
                                  );
                                } catch (err) {
                                  setErrMsg(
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
                        ) : l.recoveryStatus === 'requested_by_chairperson' ? (
                          <span className="text-[#A56D0A] dark:text-[#FBBF24] font-semibold">
                            Chairperson recovery proposal awaiting Treasurer counter-approval.
                          </span>
                        ) : (
                          <>
                            <input
                              value={chairRecoveryNoteDrafts[id] ?? ''}
                              onChange={(e) =>
                                setChairRecoveryNoteDrafts((p) => ({ ...p, [id]: e.target.value }))
                              }
                              placeholder="Note to initiate dual-officer savings recovery..."
                              className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC]"
                            />
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                setErrMsg('');
                                setLoanBusyId(id);
                                try {
                                  await initiateSavingsRecovery({
                                    loan: l,
                                    recoveryAmountKes: position.totalOutstandingKes,
                                    recoveryNote:
                                      chairRecoveryNoteDrafts[id] ||
                                      'Proposed default recovery per Nov 2, 2026 policy',
                                    actor: currentUser,
                                  });
                                  setStatusMsg(
                                    `Savings recovery request initiated; Treasurer counter-approval required.`
                                  );
                                } catch (err) {
                                  setErrMsg(
                                    err instanceof Error ? err.message : 'Unable to initiate recovery.'
                                  );
                                } finally {
                                  setLoanBusyId('');
                                }
                              }}
                              className="px-3 py-1.5 rounded border border-red-300 dark:border-red-800 text-red-700 dark:text-red-400 font-semibold cursor-pointer"
                            >
                              Propose Savings Recovery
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

          {/* Issued Clearance Certificates Overview */}
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-3 text-xs">
            <h2 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
              <Award className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
              Issued Loan Clearance Certificates ({clearanceCertificates.length})
            </h2>
            {clearanceCertificates.length === 0 ? (
              <p className="text-[#4B5E52] dark:text-[#9DB0A2]">
                No clearance certificates have been issued yet.
              </p>
            ) : (
              <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                {clearanceCertificates.map((cert) => (
                  <div
                    key={cert.id || cert.certificateNumber}
                    className="py-2.5 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div>
                      <strong className="text-[#14231B] dark:text-[#EAF2EC]">
                        {cert.certificateNumber}
                      </strong>{' '}
                      · {cert.memberName} ({cert.memberCode}) · Repaid{' '}
                      {formatKes(cert.totalAmountRepaidKes)} · Cleared {cert.clearanceDate}
                    </div>
                    <button
                      type="button"
                      onClick={() => void exportLoanClearanceCertificatePdf(cert)}
                      className="inline-flex items-center gap-1 text-[#0E6B38] dark:text-[#6EE7A0] font-semibold hover:underline cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download PDF
                    </button>
                  </div>
                ))}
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
                Chairperson Fraud &amp; Anomaly Oversight ({fraudAlerts.length})
              </h2>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                Inspect anomalies flagged across M-Pesa references, loan balances, or officer role
                updates. Anomalies are non-accusatory review triggers requiring officer verification.
              </p>
            </div>
            <button
              type="button"
              disabled={scanBusy}
              onClick={() => void handleScanPortfolioAlerts()}
              className="px-4 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer disabled:opacity-50 shrink-0"
            >
              {scanBusy ? 'Scanning...' : 'Scan Portfolio for Anomalies'}
            </button>
          </div>

          {fraudAlerts.length === 0 ? (
            <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] py-6 text-center border border-dashed border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg">
              No fraud or anomaly alerts currently recorded.
            </p>
          ) : (
            <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
              {fraudAlerts.map((alert) => {
                const aid = alert.id || alert.alertCode;
                const selectedStatus = alertResolutionStatus[aid] || alert.status;
                const noteVal = alertResolutionNotes[aid] ?? alert.resolutionNote ?? '';
                return (
                  <div key={aid} className="py-4 space-y-2 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="font-semibold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                          {alert.title}
                        </div>
                        <div className="font-mono-num text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                          {alert.alertCode} · {alert.anomalyType} · {alert.memberName} · Severity:{' '}
                          {alert.severity.toUpperCase()}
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
                        placeholder="Chairperson review note..."
                        className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                      />
                      <button
                        type="button"
                        disabled={alertBusyId === aid || !alert.id}
                        onClick={() => void handleResolveChairAlert(alert)}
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

      {subTab === 'policy' && (
        <div className="space-y-6 max-w-3xl">
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 sm:p-6 space-y-4">
            <div>
              <h2 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                <Shield className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                Open Committee Decisions &amp; Policy Approval Status
              </h2>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-1">
                Separates ratified Oct–Nov 2026 rules from operational defaults/drafts that still
                await formal committee vote and signed minutes.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="p-4 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 space-y-1.5">
                <div className="font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
                  Formally Approved (Oct–Nov 2026 Minutes)
                </div>
                <ul className="list-disc pl-4 space-y-1 text-[#14231B] dark:text-[#D5E3D9]">
                  <li>Inaugural Meeting: <strong>26 October 2026</strong></li>
                  <li>Weekly Contribution: KSh 200/wk (75% Savings / 25% Group Growth)</li>
                  <li>Temporary Storage: M-Shwari Locked Savings Account</li>
                  <li>Monday Meet: 9:00 PM EAT link, 9:10 PM start (KSh 50 late / KSh 100 absence)</li>
                  <li>Loans Gate: 12-month group + 12-month individual tenure</li>
                  <li>Loan interest belongs to Group Growth; default recovery from savings</li>
                </ul>
              </div>
              <div className="p-4 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 space-y-1.5">
                <div className="font-bold text-[#A56D0A] dark:text-[#FBBF24]">
                  Draft / Operational Defaults (Pending Formal Vote)
                </div>
                <ul className="list-disc pl-4 space-y-1 text-[#14231B] dark:text-[#D5E3D9]">
                  <li><strong>3% / month simple reducing balance</strong> interest rate (operational default)</li>
                  <li><strong>1x savings</strong> provisional multiplier when credit opens</li>
                  <li><strong>9:15 PM EAT</strong> portal auto-cutoff rule (operational default)</li>
                  <li>Meta AI proposals: 30% liquidity floor, 2x/3x caps, guarantors, 8/12 attendance, arrears ladder</li>
                  <li>Transition from temporary M-Shwari storage to formal group bank account</li>
                </ul>
              </div>
            </div>
          </div>

          <form
            onSubmit={handleSavePolicy}
            className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 sm:p-6 space-y-4"
          >
            <div>
              <h2 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                <Settings className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                Configurable Group Rules & Policies
              </h2>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-1">
                Changes take effect across calculations immediately and are recorded in the audit log.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Weekly Contribution (KES)
                </label>
                <input
                  type="number"
                  min={1}
                  value={weeklyKes}
                  onChange={(e) => setWeeklyKes(e.target.value)}
                  className="w-full px-3 py-2 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Group Growth %
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={growthPct}
                  onChange={(e) => setGrowthPct(e.target.value)}
                  className="w-full px-3 py-2 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Individual Savings %
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={savingsPct}
                  onChange={(e) => setSavingsPct(e.target.value)}
                  className="w-full px-3 py-2 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Absence Penalty (KES)
                </label>
                <input
                  type="number"
                  min={0}
                  value={absenceKes}
                  onChange={(e) => setAbsenceKes(e.target.value)}
                  className="w-full px-3 py-2 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Late Attendance Penalty (KES)
                </label>
                <input
                  type="number"
                  min={0}
                  value={lateKes}
                  onChange={(e) => setLateKes(e.target.value)}
                  className="w-full px-3 py-2 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Loan Eligibility (Months)
                </label>
                <input
                  type="number"
                  min={0}
                  value={loanMonths}
                  onChange={(e) => setLoanMonths(e.target.value)}
                  className="w-full px-3 py-2 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Meeting Day
                </label>
                <input
                  required
                  minLength={3}
                  maxLength={24}
                  value={meetingDay}
                  onChange={(e) => setMeetingDay(e.target.value)}
                  className="w-full px-3 py-2 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Meeting Time
                </label>
                <input
                  required
                  minLength={1}
                  maxLength={24}
                  value={meetingTime}
                  onChange={(e) => setMeetingTime(e.target.value)}
                  className="w-full px-3 py-2 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Group Operation Start Date
                </label>
                <input
                  type="date"
                  value={groupStartDate}
                  onChange={(e) => setGroupStartDate(e.target.value)}
                  className="w-full px-3 py-2 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                />
              </div>
            </div>

            {groupStartDate === '2026-01-05' && (
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong>Start Date Alert:</strong> Current stored start date is the legacy
                  default <code>2026-01-05</code>, while the official launch date is{' '}
                  <strong>{OFFICIAL_GROUP_START_DATE_ISO}</strong>. Update and save to persist
                  across Firestore.
                </span>
                <button
                  type="button"
                  onClick={() => setGroupStartDate(OFFICIAL_GROUP_START_DATE_ISO)}
                  className="px-3 py-1.5 rounded bg-amber-700 text-white font-semibold cursor-pointer"
                >
                  Set to Official Start Date ({OFFICIAL_GROUP_START_DATE_ISO})
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 border-t border-[#DCE5DC] dark:border-[#2A3D30] pt-3">
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Official Loan Programme Activation Date (Default: {OFFICIAL_LOAN_ACTIVATION_DATE_ISO})
                </label>
                <input
                  type="date"
                  value={loanActivationDate}
                  onChange={(e) => setLoanActivationDate(e.target.value)}
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Reason if Changing Activation Date (Logged in Immutable Audit)
                </label>
                <input
                  type="text"
                  maxLength={300}
                  value={loanActivationChangeReason}
                  onChange={(e) => setLoanActivationChangeReason(e.target.value)}
                  placeholder="Required if overriding 26 October 2027..."
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 border-t border-[#DCE5DC] dark:border-[#2A3D30] pt-3">
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Provisional Savings Multiplier (Proposed Pending Approval)
                </label>
                <input
                  type="number"
                  min={0.5}
                  max={5}
                  step="0.25"
                  value={provisionalMultiplier}
                  onChange={(e) => setProvisionalMultiplier(e.target.value)}
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Formally Approved Loan Ceiling (KES, 0 = none set)
                </label>
                <input
                  type="number"
                  min={0}
                  value={formalCeilingKes}
                  onChange={(e) => setFormalCeilingKes(e.target.value)}
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                />
              </div>
            </div>

            <div className="space-y-2 border-t border-[#DCE5DC] dark:border-[#2A3D30] pt-3">
              <label className="flex items-center gap-2 text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                <input
                  type="checkbox"
                  checked={interestConfigured}
                  onChange={(e) => setInterestConfigured(e.target.checked)}
                />
                Use loan interest rate in calculators (3% simple reducing balance — Operational Default Pending Formal Approval unless ratified in minutes)
              </label>
              {interestConfigured && (
                <div className="w-48">
                  <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                    Loan Interest Rate (% / mo)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="0.5"
                    value={interestPct}
                    onChange={(e) => setInterestPct(e.target.value)}
                    className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Loan Interest Policy Note
                </label>
                <input
                  maxLength={300}
                  value={interestNote}
                  onChange={(e) => setInterestNote(e.target.value)}
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  M-Shwari Storage Note
                </label>
                <input
                  maxLength={300}
                  value={mshwariNote}
                  onChange={(e) => setMshwariNote(e.target.value)}
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                />
              </div>
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                    Standing Monday 9:00 PM EAT Google Meet Link (Recurring Room)
                  </label>
                  <div className="flex flex-wrap items-center gap-3">
                    <a
                      href={getGoogleCalendarWeeklyMeetUrl({
                        mondayIso: clockState.mondayIso,
                        meetingTitle: 'Success Allies Fortnightly Cooperative Meeting',
                        portalUrl:
                          typeof window !== 'undefined'
                            ? window.location.origin
                            : 'https://success-allies-2026-za.web.app',
                      })}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[11px] font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:underline"
                    >
                      Recurring Fortnightly (14d Calendar) →
                    </a>
                    <a
                      href={GOOGLE_MEET_NEW_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[11px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2] hover:underline"
                    >
                      Create Instant Meet →
                    </a>
                  </div>
                </div>
                <input
                  type="text"
                  maxLength={500}
                  value={mondayMeetLinkInput}
                  onChange={(e) => {
                    const raw = e.target.value;
                    const parsed = parseAndNormalizeGoogleMeetInput(raw);
                    setMondayMeetLinkInput(parsed && raw.length > parsed.length + 3 ? parsed : raw);
                  }}
                  onBlur={() => {
                    const parsed = parseAndNormalizeGoogleMeetInput(mondayMeetLinkInput);
                    if (parsed) setMondayMeetLinkInput(parsed);
                  }}
                  placeholder="Paste https://meet.google.com/xxx-xxxx-xxx or full Google Calendar invite"
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                />
                <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] mt-1">
                  Auto-schedules fortnightly Monday meetings (every 14 days from 4 January 2027) and broadcasts the 8:10 AM EAT agenda/link and 9:00 PM EAT reminder for the 9:10 PM EAT notification bell.
                </p>
              </div>
            </div>

            <button
              type="submit"
              disabled={policyBusy}
              className="px-5 py-2.5 min-h-[44px] rounded-lg bg-[#0E6B38] text-white text-xs font-semibold hover:bg-[#0B572D] cursor-pointer"
            >
              {policyBusy ? 'Saving...' : 'Save Group Policy Settings'}
            </button>
          </form>

          {/* Protected Official Support Contacts (Private Firestore doc: officialContacts/support) */}
          <form
            onSubmit={handleSaveOfficialContacts}
            className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 sm:p-6 space-y-4"
          >
            <div>
              <h2 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                <Lock className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                Protected Official Support Contacts (Authenticated Members Only)
              </h2>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-1">
                Phone numbers are stored in protected Firestore (<code className="font-mono-num">officialContacts/support</code>),
                never exposed on public pages or client JS bundles. Call is enabled for all three officers;
                WhatsApp is enabled strictly for the Treasurer.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Chairperson Name
                </label>
                <input
                  maxLength={80}
                  value={chairNameInput}
                  onChange={(e) => setChairNameInput(e.target.value)}
                  placeholder="Chairperson name"
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Chairperson Phone (Call Only)
                </label>
                <input
                  maxLength={32}
                  value={chairPhoneInput}
                  onChange={(e) => setChairPhoneInput(e.target.value)}
                  placeholder="Enter Kenyan mobile number"
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Secretary Name
                </label>
                <input
                  maxLength={80}
                  value={secNameInput}
                  onChange={(e) => setSecNameInput(e.target.value)}
                  placeholder="Secretary name"
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Secretary Phone (Call Only)
                </label>
                <input
                  maxLength={32}
                  value={secPhoneInput}
                  onChange={(e) => setSecPhoneInput(e.target.value)}
                  placeholder="Enter Kenyan mobile number"
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Treasurer Name
                </label>
                <input
                  maxLength={80}
                  value={treasNameInput}
                  onChange={(e) => setTreasNameInput(e.target.value)}
                  placeholder="Treasurer name"
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Treasurer Phone (Call &amp; Optional WhatsApp)
                </label>
                <input
                  maxLength={32}
                  value={treasPhoneInput}
                  onChange={(e) => setTreasPhoneInput(e.target.value)}
                  placeholder="Enter Kenyan mobile number"
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC]">
              <input
                type="checkbox"
                checked={treasWhatsappEnabled}
                onChange={(e) => setTreasWhatsappEnabled(e.target.checked)}
              />
              Enable WhatsApp button for Treasurer inside SAVA (Call-only remains enforced for Chairperson &amp; Secretary)
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Technical Support Email
                </label>
                <input
                  type="email"
                  maxLength={160}
                  value={techEmailInput}
                  onChange={(e) => setTechEmailInput(e.target.value)}
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Directory Note
                </label>
                <input
                  maxLength={240}
                  value={contactsNoteInput}
                  onChange={(e) => setContactsNoteInput(e.target.value)}
                  placeholder="Optional support hours or note"
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={contactsBusy}
              className="px-5 py-2.5 min-h-[44px] rounded-lg bg-[#0E6B38] text-white text-xs font-semibold hover:bg-[#0B572D] cursor-pointer disabled:opacity-60"
            >
              {contactsBusy ? 'Saving Contacts...' : 'Save Official Support Contacts'}
            </button>
          </form>
        </div>
      )}

      {subTab === 'analytics' && (
        <ChairpersonAnalyticsDeck
          members={approvedMembersList.map((m) => ({
            uid: m.uid,
            displayName: m.displayName,
            memberCode: m.memberCode,
            profilePictureUrl: m.profilePictureUrl || directoryAvatarByUid.get(m.uid),
          }))}
          contributions={contributions}
          transactions={transactions}
          attendanceRecords={attendanceRecords}
          loans={loans}
          repayments={repayments}
          paymentRequests={paymentRequests}
          treasurerSubmissions={treasurerSubmissions}
          groupConfig={groupConfig}
          onOpenTreasurerOversight={() => setSubTab('treasurer_oversight')}
          onOpenAttendanceReview={() => setSubTab('attendance')}
        />
      )}

      {subTab === 'treasurer_oversight' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                  Treasurer Dashboard Oversight (Strictly Read-Only)
                </h2>
                <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                  Live visibility into group funds, incoming M-Pesa detection queues, member payment requests, and posted ledger lines. Only the Treasurer can verify or post entries.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSubTab('analytics')}
                  className="px-3 py-1.5 min-h-[34px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[11px] font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#132018] cursor-pointer"
                >
                  Open Executive Analytics Charts →
                </button>
                <span className="px-2.5 py-1 rounded bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] text-[11px] font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                  Read-Only Oversight
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="p-3.5 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30]">
                <div className="text-[#4B5E52] dark:text-[#9DB0A2]">Individual Savings Pool</div>
                <div className="font-mono-num text-lg font-bold text-[#0E6B38] dark:text-[#6EE7A0] mt-1">
                  {formatKes(financialOversight.totalIndividualSavingsPoolKes)}
                </div>
              </div>
              <div className="p-3.5 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30]">
                <div className="text-[#4B5E52] dark:text-[#9DB0A2]">Group Growth Fund</div>
                <div className="font-mono-num text-lg font-bold text-[#A56D0A] dark:text-[#FBBF24] mt-1">
                  {formatKes(financialOversight.totalGroupGrowthFundKes)}
                </div>
              </div>
              <div className="p-3.5 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30]">
                <div className="text-[#4B5E52] dark:text-[#9DB0A2]">Pending Pay Requests</div>
                <div className="font-mono-num text-lg font-bold text-[#14231B] dark:text-[#EAF2EC] mt-1">
                  {
                    paymentRequests.filter(
                      (r) =>
                        r.status === 'initiated' ||
                        r.status === 'awaiting_verification' ||
                        r.status === 'under_review'
                    ).length
                  }
                </div>
              </div>
              <div className="p-3.5 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30]">
                <div className="text-[#4B5E52] dark:text-[#9DB0A2]">Open Allies Detections</div>
                <div className="font-mono-num text-lg font-bold text-[#14231B] dark:text-[#EAF2EC] mt-1">
                  {
                    treasurerSubmissions.filter(
                      (s) =>
                        s.processingStatus === 'pending_review' ||
                        s.processingStatus === 'auto_eligible'
                    ).length
                  }
                </div>
              </div>
            </div>

            <MoneyFlowCommandCenter
              mode="chairperson"
              members={approvedMembersList.map((m) => ({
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
              manualMshwariHoldingsKes={financialOversight.manualMshwariHoldingsKes}
              currentWeekMondayIso={clockState.mondayIso}
            />

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
              <div className="border border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg p-4 space-y-2">
                <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                  Recent Contributions ({contributions.length})
                </div>
                {contributions.length === 0 ? (
                  <PortalEmptyState
                    icon={ScrollText}
                    title="No contributions posted yet"
                    description="Verified member contributions posted by the Treasurer will appear here automatically."
                  />
                ) : (
                  <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                    {contributions.slice(0, 10).map((c) => (
                      <div key={c.id} className="py-2 flex items-center justify-between gap-2">
                        <div>
                          <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                            {c.memberName}
                          </span>{' '}
                          · <span className="font-mono-num">{formatPortalDateEat(c.weekDate)}</span> · {c.receiptNumber}
                        </div>
                        <span className="font-mono-num font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                          {formatKes(c.totalAmountKes)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="border border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg p-4 space-y-2">
                <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                  Allies Treasurer M-Pesa Queue ({treasurerSubmissions.length})
                </div>
                {treasurerSubmissions.length === 0 ? (
                  <p className="text-[#4B5E52] dark:text-[#9DB0A2]">
                    No Allies Treasurer submissions recorded yet.
                  </p>
                ) : (
                  <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                    {treasurerSubmissions.slice(0, 10).map((s) => (
                      <div key={s.id} className="py-2 flex items-center justify-between gap-2">
                        <div>
                          <span className="font-mono-num font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                            {s.mpesaCode}
                          </span>{' '}
                          · {s.matchedMemberName || s.senderName || 'Unmatched'} ·{' '}
                          <span className="capitalize">{s.processingStatus.replace(/_/g, ' ')}</span>
                        </div>
                        <span className="font-mono-num font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                          {formatKes(s.amountKes)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {subTab === 'secretary_oversight' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                  Secretary Dashboard Oversight (Strictly Read-Only)
                </h2>
                <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                  Live read-only view of Secretary meeting schedules, member apologies/RSVPs, and minutes pipeline.
                </p>
              </div>
              <span className="px-2.5 py-1 rounded bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] text-[11px] font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                Read-Only Oversight
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
              <div className="border border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg p-4 space-y-2">
                {(() => {
                  const uniqueOversightMeetings = dedupeMeetingsByDate(meetings);
                  return (
                    <>
                      <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                        Meeting Schedule &amp; RSVPs ({uniqueOversightMeetings.length})
                      </div>
                      {uniqueOversightMeetings.length === 0 ? (
                        <PortalEmptyState
                          icon={Clock}
                          title="No meetings scheduled yet"
                          description="Meetings created by the Secretary appear here with live RSVPs and apologies."
                        />
                      ) : (
                        <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                          {uniqueOversightMeetings.slice(0, 10).map((mtg) => {
                      const rsvps = meetingResponses.filter(
                        (r) => r.meetingId === mtg.id || r.meetingDate === mtg.date
                      );
                      const apol = rsvps.filter((r) => r.responseStatus === 'apology').length;
                      const mKey = mtg.id || `${mtg.meetingNumber}_${mtg.date}`;
                      const isExpanded = expandedOversightMeetingId === mKey;
                      return (
                        <div key={mKey} className="py-2.5 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                              {mtg.meetingNumber} — {mtg.title}
                            </span>
                            <StatusIndicator
                              tone={
                                mtg.status === 'completed'
                                  ? 'emerald'
                                  : mtg.status === 'archived'
                                    ? 'slate'
                                    : 'amber'
                              }
                              label={
                                mtg.status === 'completed'
                                  ? 'Completed'
                                  : mtg.status === 'archived'
                                    ? 'Archived'
                                    : 'Scheduled'
                              }
                            />
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[#4B5E52] dark:text-[#9DB0A2]">
                            <span>
                              <span className="font-mono-num">{formatPortalDateTimeEat(mtg.date, mtg.time)}</span>{' '}
                              · {mtg.venue} · RSVPs: {rsvps.length} ({apol} apologies)
                            </span>
                            {rsvps.length > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedOversightMeetingId(isExpanded ? null : mKey)
                                }
                                className="px-2 py-1 rounded border border-[#DCE5DC] dark:border-[#2A3D30] text-[11px] font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
                              >
                                {isExpanded ? 'Hide Apologies & RSVPs' : 'View Apologies & RSVPs'}
                              </button>
                            )}
                          </div>
                          {isExpanded && rsvps.length > 0 && (
                            <div className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-2.5 space-y-1.5">
                              {rsvps.map((r) => (
                                <div
                                  key={r.id || `${mKey}_${r.memberUid}`}
                                  className="text-[11px] flex flex-col gap-0.5 border-b last:border-b-0 border-[#DCE5DC]/60 dark:border-[#2A3D30]/60 pb-1.5 last:pb-0"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                                      {r.memberName} ({r.memberCode})
                                    </span>
                                    <span
                                      className={
                                        r.responseStatus === 'apology'
                                          ? 'text-amber-700 dark:text-amber-300 font-semibold'
                                          : 'text-[#0E6B38] dark:text-[#6EE7A0] font-semibold'
                                      }
                                    >
                                      {r.responseStatus === 'apology' ? 'Apology' : 'Attending'}
                                    </span>
                                  </div>
                                  {r.responseStatus === 'apology' && (
                                    <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                                      Reason: {r.apologyReason || 'No detailed reason given'}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>

              <div className="border border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg p-4 space-y-2">
                <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                  Minutes Register Snapshot ({minutes.length})
                </div>
                {minutes.length === 0 ? (
                  <p className="text-[#4B5E52] dark:text-[#9DB0A2]">No minutes drafted yet.</p>
                ) : (
                  <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                    {minutes.slice(0, 10).map((m) => (
                      <div key={m.id} className="py-2.5 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                            {m.meetingNumber} — {m.meetingTitle}
                          </div>
                          <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                            {m.meetingDate} · By {m.authoredByName}
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded bg-[#FAFAF8] dark:bg-[#121F17] border border-[#DCE5DC] dark:border-[#2A3D30] capitalize font-semibold">
                          {m.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {subTab === 'audit' && (
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
              <ScrollText className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
              Immutable Audit Log ({filteredLogs.length})
            </h2>
            <input
              type="search"
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              placeholder="Filter action, actor, or summary..."
              className="px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs w-full sm:w-64"
            />
          </div>

          {filteredLogs.length === 0 ? (
            <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] py-6">
              No audit entries recorded yet.
            </p>
          ) : (
            <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
              {filteredLogs.map((log) => (
                <div key={log.id} className="py-3 text-xs space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono-num font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                      {log.action}
                    </span>
                    <span className="text-[#4B5E52] dark:text-[#9DB0A2]">
                      {log.actorName} ({log.actorRole})
                    </span>
                  </div>
                  <div className="text-[#14231B] dark:text-[#EAF2EC]">{log.summary}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {subTab === 'treasury_approvals' && (
        <TreasuryApprovalsPanel
          currentUser={currentUser}
          reversalRequests={reversalRequests}
          treasuryCommands={treasuryCommands}
        />
      )}
    </div>
  );
}
