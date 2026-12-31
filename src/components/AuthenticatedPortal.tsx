import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { signOut, type User } from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Bell,
  BookMarked,
  BookOpen,
  Calculator,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  Landmark,
  LogOut,
  Menu,
  Moon,
  Share2,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Sun,
  UserCheck,
  Users,
  Video,
  Volume2,
  VolumeX,
  Wallet,
  X,
} from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  filterCountedApprovedMembers,
  isExcludedDuplicateMemberAccount,
} from '../lib/memberVisibility';
import {
  AUTO_CUTOFF_ACTIVE_FROM_MONDAY,
  buildAllyMemberMeetAlertUri,
  buildMondayMeetWhatsAppText,
  extractGoogleMeetUrlFromText,
  getNairobiClockState,
  getNormalizedChairDecision,
  normalizeGoogleMeetUrl,
  playMeetingBellChime,
} from '../lib/attendanceSchedule';
import {
  acknowledgeNoticeRead,
  applyMissedCutoffPenalties,
  archiveCompletedNoticesForOfficer,
  archiveNoticeManually,
  autoScheduleWeeklyMeetings,
  broadcastMondayMeetNotifications,
  broadcastNineTenMeetBellNotifications,
  createInAppNotification,
  emitDeduplicatedRepaymentReminders,
  ensureAndBroadcastFortnightlyMeetingNotice,
  fetchMemberPhonesForOfficer,
  finalizeMatchedPaymentRequestAsVerified,
  isWithinExternalAppLaunchWindow,
  markExternalAppLaunchWindow,
  markNotificationRead,
  queuePendingPaymentPatienceSms,
  submitSelfAttendanceCheckIn,
  syncPaymentConfigFromContacts,
  verifyAndPostPaymentRequest,
  verifyAndPostTreasurerSubmissionDirect,
} from '../lib/portalService';
import { createConnectMeetingApi } from '../lib/connectService';
import {
  extractConnectMeetingIdFromText,
  isConnectMeetingKeepAliveActive,
} from '../lib/connectHelpers';
import { MemberAvatar } from './MemberAvatar';
import {
  getApproved2027MeetingByDate,
  isScheduledMeetingMonday,
} from '../lib/fortnightly2027Calendar';
import {
  buildRequestAutoCloseSignature,
  buildSubmissionAutoReconcileSignature,
  evaluateAutoReconcilableSubmission,
  shouldShowPaymentPatienceNotice,
} from '../lib/integrationMatching';
import { OFFICIAL_WHATSAPP_GROUP_URL, resolveOfficialTreasurerPhone } from '../lib/savaDirectory';
import {
  computeMemberFinancialSummary,
  formatPortalDateTimeEat,
  getWhatsAppShareUrl,
  normalizeEffectiveGroupConfig,
} from '../lib/accounting';
import { StatusIndicator } from './PortalUI';
import {
  buildMemberUssdProfileSummary,
  computeUssdSummarySignature,
  syncMemberUssdSummaryToFirestore,
} from '../lib/ussdSync';
import {
  DEFAULT_GROUP_CONFIG,
  type AnnouncementRecord,
  type AttendanceCheckInRecord,
  type AuditLogRecord,
  type ConnectMeetingRecord,
  type ContributionRecord,
  type DigitalReceipt,
  type DirectoryMember,
  type FraudAlertRecord,
  type GroupConfig,
  type InAppNotificationRecord,
  type KbChunkRecord,
  type LedgerTransaction,
  type LoanClearanceCertificateRecord,
  type LoanRecord,
  type MeetingRecord,
  type MeetingResponseRecord,
  type MembershipApplicationRecord,
  type MinutesRecord,
  type NoticeReceiptRecord,
  type NotificationDeliveryLogRecord,
  type OfficialContactsSupportDoc,
  type PaymentConfigRecord,
  type PaymentRequestRecord,
  type RepaymentRecord,
  type SmsDispatchLogRecord,
  type StandardPaymentRequestRecord,
  type TreasurerSubmissionRecord,
  type UserAccount,
  type ReversalRequestRecord,
  type TreasuryAccountRecord,
  type TreasuryCommandRecord,
  type DisbursementBatchRecord,
  type DisbursementItemRecord,
  type ReconciliationSnapshotRecord,
  type StoredAgendaRecord,
} from '../types/portal';
import {
  subscribeDisbursementBatches,
  subscribeDisbursementItems,
  subscribeReconciliationSnapshots,
  subscribeReversalRequests,
  subscribeTreasuryAccounts,
  subscribeTreasuryCommands,
} from '../lib/treasuryService';
import { subscribeStoredAgendas } from '../lib/agendaService';
import type { SavaNavigationTarget } from '../lib/savaLocalEngine';
import { exportUserManualPdf } from '../lib/pdfExport';
import { lazyWithRetry } from '../lib/moduleLoader';
import { BrandLogo } from './BrandLogo';
import { CompanionAppPrompt } from './CompanionAppPrompt';
import { PWAInstallButton } from './PWAControls';

const MemberWorkspace = lazyWithRetry(() =>
  import('./MemberWorkspace').then((m) => ({ default: m.MemberWorkspace }))
);
const SecretaryWorkspace = lazyWithRetry(() =>
  import('./SecretaryWorkspace').then((m) => ({ default: m.SecretaryWorkspace }))
);
const TreasurerWorkspace = lazyWithRetry(() =>
  import('./TreasurerWorkspace').then((m) => ({ default: m.TreasurerWorkspace }))
);
const ChairpersonWorkspace = lazyWithRetry(() =>
  import('./ChairpersonWorkspace').then((m) => ({ default: m.ChairpersonWorkspace }))
);
const AnnouncementsAndCalendarView = lazyWithRetry(() =>
  import('./SharedViews').then((m) => ({ default: m.AnnouncementsAndCalendarView }))
);
const MemberDirectoryView = lazyWithRetry(() =>
  import('./SharedViews').then((m) => ({ default: m.MemberDirectoryView }))
);
const ProfileSettingsView = lazyWithRetry(() =>
  import('./SharedViews').then((m) => ({ default: m.ProfileSettingsView }))
);
const SavaKnowledgeManager = lazyWithRetry(() =>
  import('./SavaKnowledgeManager').then((m) => ({ default: m.SavaKnowledgeManager }))
);
const SavaChatbot = lazyWithRetry(() =>
  import('./SavaChatbot').then((m) => ({ default: m.SavaChatbot }))
);
const LoanCalculatorTool = lazyWithRetry(() =>
  import('./LoanCalculatorTool').then((m) => ({ default: m.LoanCalculatorTool }))
);
const ConnectWorkspace = lazyWithRetry(() =>
  import('./connect/ConnectWorkspace').then((m) => ({ default: m.ConnectWorkspace }))
);

type PortalNavKey =
  | 'member'
  | 'connect'
  | 'secretary'
  | 'treasurer'
  | 'chairperson'
  | 'knowledge'
  | 'announcements'
  | 'directory'
  | 'loan_calc'
  | 'profile'
  | 'sava';

interface AuthenticatedPortalProps {
  firebaseUser: User;
  initialUserAccount: UserAccount;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onRefreshUserDoc: () => Promise<void>;
  onLockSession: (reason: string) => void;
  onExplicitSignOut?: () => Promise<void> | void;
  forceProfileNavTick?: number;
  pendingSharedMpesaText?: string;
  onClearSharedMpesaText?: () => void;
  pendingConnectMeetingId?: string | null;
  onClearPendingConnectMeetingId?: () => void;
  isOnline?: boolean;
}

function WorkspaceLoadingFallback() {
  return (
    <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-8 flex items-center justify-center gap-3 text-sm text-[#4B5E52] dark:text-[#9DB0A2]">
      <div className="w-4 h-4 rounded-full border-2 border-[#0E6B38] border-t-transparent animate-spin" />
      <span>Loading workspace...</span>
    </div>
  );
}

function getDefaultNavForRole(_role: UserAccount['role']): PortalNavKey {
  return 'member';
}

export function AuthenticatedPortal({
  firebaseUser,
  initialUserAccount,
  darkMode,
  onToggleDarkMode,
  onRefreshUserDoc,
  onLockSession,
  onExplicitSignOut,
  forceProfileNavTick = 0,
  pendingSharedMpesaText = '',
  onClearSharedMpesaText,
  pendingConnectMeetingId = null,
  onClearPendingConnectMeetingId,
  isOnline = true,
}: AuthenticatedPortalProps) {
  const [verifyReceiptQuery] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    try {
      const search = window.location.search || '';
      if (!search.includes('verifyReceipt=')) return '';
      return window.location.href;
    } catch {
      return '';
    }
  });
  const [userAccount, setUserAccount] = useState<UserAccount>(initialUserAccount);
  const [activeNav, setActiveNav] = useState<PortalNavKey>(() => {
    if (pendingConnectMeetingId) return 'connect';
    if (verifyReceiptQuery) {
      if (['treasurer', 'assistant_treasurer', 'admin'].includes(initialUserAccount.role)) {
        return 'treasurer';
      }
      return 'member';
    }
    return getDefaultNavForRole(initialUserAccount.role);
  });
  const [connectMeetingDeepLink, setConnectMeetingDeepLink] = useState<string | null>(
    pendingConnectMeetingId
  );
  const [memberSubTab, setMemberSubTab] = useState<
    'overview' | 'statement' | 'receipts' | 'loans' | 'minutes'
  >(() => (verifyReceiptQuery ? 'receipts' : 'overview'));
  const [payFocusTick, setPayFocusTick] = useState(0);
  const [payTabHighlighted, setPayTabHighlighted] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [nairobiNowMs, setNairobiNowMs] = useState<number>(() => Date.now());
  const [alertsEnabled, setAlertsEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem('sa-monday-alerts') === 'true';
    } catch {
      return false;
    }
  });
  const [bannerDismissedWeek, setBannerDismissedWeek] = useState<string>('');
  const [cutoffBannerNotice, setCutoffBannerNotice] = useState<string>('');
  const cutoffAttemptedRef = useRef<Set<string>>(new Set());

  const [groupConfig, setGroupConfig] = useState<GroupConfig>({
    ...DEFAULT_GROUP_CONFIG,
    updatedByUid: '',
    updatedByName: 'System Default',
  });
  const [directory, setDirectory] = useState<DirectoryMember[]>([]);
  const [allUsers, setAllUsers] = useState<UserAccount[]>([]);
  const [meetings, setMeetings] = useState<MeetingRecord[]>([]);
  const [connectMeetings, setConnectMeetings] = useState<ConnectMeetingRecord[]>([]);
  const [connectMeetingsLoaded, setConnectMeetingsLoaded] = useState(false);
  const [minutes, setMinutes] = useState<MinutesRecord[]>([]);
  const [contributions, setContributions] = useState<ContributionRecord[]>([]);
  const [transactions, setTransactions] = useState<LedgerTransaction[]>([]);
  const [receipts, setReceipts] = useState<DigitalReceipt[]>([]);
  const [loans, setLoans] = useState<LoanRecord[]>([]);
  const [repayments, setRepayments] = useState<RepaymentRecord[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceCheckInRecord[]>([]);
  const [officialContacts, setOfficialContacts] = useState<OfficialContactsSupportDoc | null>(null);
  const [paymentConfig, setPaymentConfig] = useState<PaymentConfigRecord | null>(null);
  const [approvedKbChunks, setApprovedKbChunks] = useState<KbChunkRecord[]>([]);
  const [notifications, setNotifications] = useState<InAppNotificationRecord[]>([]);
  const [clearanceCertificates, setClearanceCertificates] = useState<LoanClearanceCertificateRecord[]>([]);
  const [fraudAlerts, setFraudAlerts] = useState<FraudAlertRecord[]>([]);
  const [noticeReceipts, setNoticeReceipts] = useState<NoticeReceiptRecord[]>([]);
  const [membershipApplications, setMembershipApplications] = useState<
    MembershipApplicationRecord[]
  >([]);
  const [paymentRequests, setPaymentRequests] = useState<PaymentRequestRecord[]>([]);
  const [standardPaymentRequests, setStandardPaymentRequests] = useState<
    StandardPaymentRequestRecord[]
  >([]);
  const [treasurerSubmissions, setTreasurerSubmissions] = useState<TreasurerSubmissionRecord[]>([]);
  const [meetingResponses, setMeetingResponses] = useState<MeetingResponseRecord[]>([]);
  const [notificationDeliveryLogs, setNotificationDeliveryLogs] = useState<
    NotificationDeliveryLogRecord[]
  >([]);
  const [smsDispatchLogs, setSmsDispatchLogs] = useState<SmsDispatchLogRecord[]>([]);
  const [dispatchContributions, setDispatchContributions] = useState<ContributionRecord[]>([]);
  const [dispatchLoans, setDispatchLoans] = useState<LoanRecord[]>([]);
  const [dispatchApplications, setDispatchApplications] = useState<MembershipApplicationRecord[]>(
    []
  );
  const [memberPhonesByUid, setMemberPhonesByUid] = useState<Record<string, string>>({});
  const [reversalRequests, setReversalRequests] = useState<ReversalRequestRecord[]>([]);
  const [treasuryAccounts, setTreasuryAccounts] = useState<TreasuryAccountRecord[]>([]);
  const [treasuryCommands, setTreasuryCommands] = useState<TreasuryCommandRecord[]>([]);
  const [disbursementBatches, setDisbursementBatches] = useState<DisbursementBatchRecord[]>([]);
  const [disbursementItems, setDisbursementItems] = useState<DisbursementItemRecord[]>([]);
  const [reconciliationSnapshots, setReconciliationSnapshots] = useState<ReconciliationSnapshotRecord[]>([]);
  const [storedAgendas, setStoredAgendas] = useState<StoredAgendaRecord[]>([]);
  const [sharedRoleNotice, setSharedRoleNotice] = useState('');
  const [rulesSyncWarning, setRulesSyncWarning] = useState('');
  const [noticeBannerDismissed, setNoticeBannerDismissed] = useState(false);
  const archiveAttemptedRef = useRef<Set<string>>(new Set());
  const [notifOpen, setNotifOpen] = useState(false);
  const [attendanceLoaded, setAttendanceLoaded] = useState(false);
  const [ledgerSnapshotsReady, setLedgerSnapshotsReady] = useState({
    contributions: false,
    transactions: false,
    paymentRequests: false,
    treasurerSubmissions: false,
  });
  const [autoReconcileErrors, setAutoReconcileErrors] = useState<Record<string, string>>({});
  const [focusChairAttendanceTick, setFocusChairAttendanceTick] = useState(0);
  const reminderCheckKeyRef = useRef<string>('');
  const inFlightAutoSubIdsRef = useRef<Set<string>>(new Set());
  const inFlightAutoCloseReqIdsRef = useRef<Set<string>>(new Set());
  const attemptedAutoSubSigRef = useRef<Map<string, string>>(new Map());
  const attemptedAutoReqSigRef = useRef<Map<string, string>>(new Map());
  const meetBroadcastKeyRef = useRef<string>('');
  const meetBellBroadcastKeyRef = useRef<string>('');
  const weeklyScheduleKeyRef = useRef<string>('');
  const notice810KeyRef = useRef<string>('');
  const notice2030KeyRef = useRef<string>('');
  const notice2100KeyRef = useRef<string>('');
  const connectAutoCreateRef = useRef<
    Map<string, Promise<{ meeting: ConnectMeetingRecord; joinUrl: string } | null>>
  >(new Map());
  const patienceSmsAttemptedRef = useRef<Set<string>>(new Set());
  const ussdSyncSigRef = useRef<string>('');
  const paymentConfigSyncSigRef = useRef<string>('');
  const [meetBellMuted, setMeetBellMuted] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem('sa-meet-sound-muted') === 'true';
    } catch {
      return false;
    }
  });
  const [meetNoticeCopied, setMeetNoticeCopied] = useState(false);
  const [secFocusSubTab, setSecFocusSubTab] = useState<{
    tab: 'minutes' | 'meetings' | 'dispatch';
    tick: number;
  }>({ tab: 'minutes', tick: 0 });
  const [treasFocusSubTab, setTreasFocusSubTab] = useState<{
    tab: 'contribute' | 'members' | 'ledger' | 'loans' | 'reports' | 'alerts' | 'delivery_logs';
    tick: number;
  }>({ tab: 'contribute', tick: 0 });
  const [chairFocusSubTab, setChairFocusSubTab] = useState<{
    tab:
      | 'approvals'
      | 'attendance'
      | 'minutes'
      | 'loans'
      | 'policy'
      | 'alerts'
      | 'audit'
      | 'treasurer_oversight'
      | 'secretary_oversight';
    tick: number;
  }>({ tab: 'approvals', tick: 0 });
  const [directoryLoaded, setDirectoryLoaded] = useState(false);
  const [meetingsLoaded, setMeetingsLoaded] = useState(false);

  const effectiveGroupConfig = useMemo(
    () => normalizeEffectiveGroupConfig(groupConfig, minutes),
    [groupConfig, minutes]
  );

  useEffect(() => {
    setUserAccount(initialUserAccount);
  }, [initialUserAccount]);

  useEffect(() => {
    if (forceProfileNavTick > 0) {
      setActiveNav('profile');
    }
  }, [forceProfileNavTick]);

  useEffect(() => {
    const cleanShared = pendingSharedMpesaText.trim();
    if (!cleanShared) return;
    if (['treasurer', 'assistant_treasurer', 'admin'].includes(userAccount.role)) {
      setActiveNav('treasurer');
      setTreasFocusSubTab((prev) => ({ tab: 'contribute', tick: prev.tick + 1 }));
      setSharedRoleNotice('');
    } else {
      onClearSharedMpesaText?.();
      setSharedRoleNotice(
        'Share-to-PWA M-Pesa intake is restricted to the Treasurer or Portal Administrator. The shared message was cleared from temporary memory.'
      );
    }
  }, [pendingSharedMpesaText, userAccount.role, onClearSharedMpesaText]);

  useEffect(() => {
    let locked = false;
    let hiddenLockTimer: number | null = null;

    const clearHiddenLockTimer = () => {
      if (hiddenLockTimer !== null) {
        window.clearTimeout(hiddenLockTimer);
        hiddenLockTimer = null;
      }
    };

    const isPickerOrCameraFlowActive = (): boolean => {
      if (isWithinExternalAppLaunchWindow()) return true;
      if (isConnectMeetingKeepAliveActive()) return true;
      if (document.querySelector('[data-camera-modal-open="true"]')) return true;
      if (document.querySelector('[data-uploading-receipt="true"]')) return true;
      const activeEl = document.activeElement;
      if (activeEl instanceof HTMLInputElement && activeEl.type === 'file') return true;
      if (
        activeEl instanceof Element &&
        activeEl.closest('[data-allow-background-picker="true"]')
      ) {
        return true;
      }
      return false;
    };

    const triggerLock = () => {
      if (locked) return;
      if (isPickerOrCameraFlowActive()) return;
      locked = true;
      clearHiddenLockTimer();
      onLockSession(
        'Your dashboard was automatically locked for security when you left the page. Please sign in again.'
      );
    };

    const handleExternalLinkCapture = (evt: Event) => {
      const rawTarget = evt.target;
      const target =
        rawTarget instanceof Element
          ? rawTarget
          : rawTarget instanceof Node
            ? rawTarget.parentElement
            : null;
      if (!target) return;
      // Do not lock session when Android/iOS temporarily backgrounds Chrome for native file/gallery/camera pickers
      const fileInput = target.closest('input[type="file"]') as HTMLInputElement | null;
      const labelEl = target.closest('label') as HTMLLabelElement | null;
      const labelFileInput =
        labelEl?.querySelector('input[type="file"]') ||
        (labelEl?.htmlFor ? document.getElementById(labelEl.htmlFor) : null);
      const pickerMarker = target.closest('[data-allow-background-picker="true"]');
      if (
        fileInput ||
        pickerMarker ||
        (labelFileInput instanceof HTMLInputElement && labelFileInput.type === 'file')
      ) {
        markExternalAppLaunchWindow(600_000);
        clearHiddenLockTimer();
        return;
      }

      const anchor = target.closest('a[href]') as HTMLAnchorElement | null;
      if (!anchor) return;
      const href = (anchor.getAttribute('href') || '').trim().toLowerCase();
      if (
        href.startsWith('allymember://') ||
        href.startsWith('alliestreasurer://') ||
        href.startsWith('allytreasurer://') ||
        href.startsWith('tel:') ||
        href.includes('meet.google.com') ||
        href.includes('wa.me/') ||
        anchor.target === '_blank'
      ) {
        markExternalAppLaunchWindow(600_000);
        clearHiddenLockTimer();
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        clearHiddenLockTimer();
        return;
      }
      if (document.visibilityState === 'hidden') {
        if (isPickerOrCameraFlowActive()) {
          clearHiddenLockTimer();
          return;
        }
        // Brief grace delay avoids locking during fleeting OS permission prompts or camera overlays
        clearHiddenLockTimer();
        hiddenLockTimer = window.setTimeout(() => {
          hiddenLockTimer = null;
          if (document.visibilityState === 'hidden') {
            triggerLock();
          }
        }, 1500);
      }
    };

    const handlePageHide = () => {
      if (isPickerOrCameraFlowActive()) {
        clearHiddenLockTimer();
        return;
      }
      triggerLock();
    };

    document.addEventListener('pointerdown', handleExternalLinkCapture, true);
    document.addEventListener('touchstart', handleExternalLinkCapture, true);
    document.addEventListener('mousedown', handleExternalLinkCapture, true);
    document.addEventListener('click', handleExternalLinkCapture, true);
    document.addEventListener('focusin', handleExternalLinkCapture, true);
    document.addEventListener('change', handleExternalLinkCapture, true);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      clearHiddenLockTimer();
      document.removeEventListener('pointerdown', handleExternalLinkCapture, true);
      document.removeEventListener('touchstart', handleExternalLinkCapture, true);
      document.removeEventListener('mousedown', handleExternalLinkCapture, true);
      document.removeEventListener('click', handleExternalLinkCapture, true);
      document.removeEventListener('focusin', handleExternalLinkCapture, true);
      document.removeEventListener('change', handleExternalLinkCapture, true);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [onLockSession]);

  const clockState = useMemo(() => getNairobiClockState(nairobiNowMs), [nairobiNowMs]);

  useEffect(() => {
    const inHighPrecisionWindow =
      clockState.isMonday &&
      clockState.secondsOfDay >= 18 * 3600 + 55 * 60 &&
      clockState.secondsOfDay <= 21 * 3600 + 20 * 60;
    const intervalMs = inHighPrecisionWindow ? 1000 : 15000;
    const id = window.setInterval(() => {
      setNairobiNowMs(Date.now());
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [clockState.isMonday, clockState.secondsOfDay]);

  useEffect(() => {
    const unsubs: Array<() => void> = [];
    const role = userAccount.role;
    const isFinanceOfficer = ['treasurer', 'assistant_treasurer', 'chairperson', 'admin'].includes(role);
    const isMinutesOfficer = ['secretary', 'chairperson', 'admin'].includes(role);
    const isAnyOfficer = ['secretary', 'treasurer', 'assistant_treasurer', 'chairperson', 'admin'].includes(role);
    setRulesSyncWarning('');

    const handleListenerError = (
      err: unknown,
      op: OperationType,
      path: string,
      onDenied?: () => void
    ) => {
      const code = (err as { code?: string })?.code;
      if (code === 'permission-denied') {
        onDenied?.();
        console.warn(`Firestore listener permission-denied for ${path}:`, err);
        setRulesSyncWarning(
          'Some portal collections returned a permissions error. Please deploy the latest firestore.rules to success-allies-2026-za or ask the Chairperson to verify your account approval.'
        );
        return;
      }
      handleFirestoreError(err, op, path);
    };

    // 1. Live user account status
    unsubs.push(
      onSnapshot(
        doc(db, 'users', firebaseUser.uid),
        (snap) => {
          if (snap.exists()) setUserAccount(snap.data() as UserAccount);
        },
        (err) => handleListenerError(err, OperationType.GET, `users/${firebaseUser.uid}`)
      )
    );

    // 2. Group Config
    unsubs.push(
      onSnapshot(
        doc(db, 'groupConfig', 'settings'),
        (snap) => {
          if (snap.exists()) setGroupConfig(snap.data() as GroupConfig);
        },
        (err) => handleListenerError(err, OperationType.GET, 'groupConfig/settings')
      )
    );

    // 3. Directory (approved non-PII)
    const directoryQuery = isAnyOfficer
      ? query(collection(db, 'directory'), where('status', 'in', ['approved', 'suspended']))
      : query(collection(db, 'directory'), where('status', '==', 'approved'));
    unsubs.push(
      onSnapshot(
        directoryQuery,
        (snap) => {
          setDirectory(snap.docs.map((d) => ({ id: d.id, ...(d.data() as DirectoryMember) })));
          setDirectoryLoaded(true);
        },
        (err) =>
          handleListenerError(err, OperationType.LIST, 'directory', () => {
            setDirectory([]);
            setDirectoryLoaded(false);
          })
      )
    );

    // 4. Meetings
    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'meetings'),
          where('status', 'in', ['scheduled', 'completed', 'archived'])
        ),
        (snap) => {
          const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as MeetingRecord) }));
          list.sort((a, b) => b.date.localeCompare(a.date));
          setMeetings(list);
          setMeetingsLoaded(true);
        },
        (err) =>
          handleListenerError(err, OperationType.LIST, 'meetings', () => {
            setMeetings([]);
            setMeetingsLoaded(false);
          })
      )
    );

    // 5. Minutes
    const minutesQuery = isMinutesOfficer
      ? collection(db, 'minutes')
      : query(collection(db, 'minutes'), where('status', 'in', ['approved', 'archived']));
    unsubs.push(
      onSnapshot(
        minutesQuery,
        (snap) => {
          const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as MinutesRecord) }));
          list.sort((a, b) => b.meetingDate.localeCompare(a.meetingDate));
          setMinutes(list);
        },
        (err) => handleListenerError(err, OperationType.LIST, 'minutes', () => setMinutes([]))
      )
    );

    // 6. Financial Collections (Finance Officers see all; Members strictly scoped to own UID)
    const scopeMemberQuery = (colName: string) =>
      isFinanceOfficer
        ? collection(db, colName)
        : query(collection(db, colName), where('memberUid', '==', firebaseUser.uid));

    unsubs.push(
      onSnapshot(
        scopeMemberQuery('contributions'),
        (snap) => {
          const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as ContributionRecord) }));
          list.sort((a, b) => b.weekDate.localeCompare(a.weekDate));
          setContributions(list);
          setLedgerSnapshotsReady((prev) => (prev.contributions ? prev : { ...prev, contributions: true }));
        },
        (err) =>
          handleListenerError(err, OperationType.LIST, 'contributions', () => {
            setContributions([]);
            setLedgerSnapshotsReady((prev) => ({ ...prev, contributions: true }));
          })
      )
    );

    unsubs.push(
      onSnapshot(
        scopeMemberQuery('transactions'),
        (snap) => {
          const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as LedgerTransaction) }));
          list.sort((a, b) => b.transactionDate.localeCompare(a.transactionDate));
          setTransactions(list);
          setLedgerSnapshotsReady((prev) => (prev.transactions ? prev : { ...prev, transactions: true }));
        },
        (err) =>
          handleListenerError(err, OperationType.LIST, 'transactions', () => {
            setTransactions([]);
            setLedgerSnapshotsReady((prev) => ({ ...prev, transactions: true }));
          })
      )
    );

    unsubs.push(
      onSnapshot(
        scopeMemberQuery('receipts'),
        (snap) => {
          const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as DigitalReceipt) }));
          list.sort((a, b) => b.receiptDate.localeCompare(a.receiptDate));
          setReceipts(list);
        },
        (err) => handleListenerError(err, OperationType.LIST, 'receipts', () => setReceipts([]))
      )
    );

    unsubs.push(
      onSnapshot(
        scopeMemberQuery('loans'),
        (snap) => {
          setLoans(snap.docs.map((d) => ({ id: d.id, ...(d.data() as LoanRecord) })));
        },
        (err) => handleListenerError(err, OperationType.LIST, 'loans', () => setLoans([]))
      )
    );

    unsubs.push(
      onSnapshot(
        scopeMemberQuery('repayments'),
        (snap) => {
          setRepayments(snap.docs.map((d) => ({ id: d.id, ...(d.data() as RepaymentRecord) })));
        },
        (err) => handleListenerError(err, OperationType.LIST, 'repayments', () => setRepayments([]))
      )
    );

    // 7. Announcements (Officers see all; approved members query non-officer audiences to match Firestore Rules)
    const announcementsQuery = isAnyOfficer
      ? query(
          collection(db, 'announcements'),
          where('category', 'in', ['general', 'finance', 'meeting', 'policy'])
        )
      : query(
          collection(db, 'announcements'),
          where('intendedAudience', 'in', ['all_approved', 'members_only'])
        );
    unsubs.push(
      onSnapshot(
        announcementsQuery,
        (snap) => {
          const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as AnnouncementRecord) }));
          list.sort((a, b) => Number(b.pinned) - Number(a.pinned));
          setAnnouncements(list);
        },
        (err) =>
          handleListenerError(err, OperationType.LIST, 'announcements', () => setAnnouncements([]))
      )
    );

    // 8. Monday Attendance Check-Ins
    const attendanceQuery = isAnyOfficer
      ? collection(db, 'attendance')
      : query(collection(db, 'attendance'), where('memberUid', '==', firebaseUser.uid));
    unsubs.push(
      onSnapshot(
        attendanceQuery,
        (snap) => {
          const list = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as AttendanceCheckInRecord),
          }));
          list.sort((a, b) => b.weekDate.localeCompare(a.weekDate));
          setAttendanceRecords(list);
          setAttendanceLoaded(true);
        },
        (err) => {
          const code = (err as { code?: string })?.code;
          if (code === 'permission-denied') {
            setAttendanceLoaded(false);
            console.warn('Attendance listener skipped due to permissions.');
            return;
          }
          handleFirestoreError(err, OperationType.LIST, 'attendance');
        }
      )
    );

    // 9. Officers-only Users & Audit Logs
    if (isAnyOfficer) {
      let coreUsersList: UserAccount[] = [];
      let assistantUsersList: UserAccount[] = [];
      const syncCombinedUsers = () => {
        const merged = new Map<string, UserAccount>();
        for (const u of coreUsersList) merged.set(u.uid, u);
        for (const u of assistantUsersList) merged.set(u.uid, u);
        setAllUsers(Array.from(merged.values()));
      };

      unsubs.push(
        onSnapshot(
          query(
            collection(db, 'users'),
            where('role', 'in', ['pending', 'member', 'secretary', 'treasurer', 'chairperson', 'admin'])
          ),
          (snap) => {
            coreUsersList = snap.docs.map((d) => d.data() as UserAccount);
            syncCombinedUsers();
          },
          (err) => handleListenerError(err, OperationType.LIST, 'users', () => setAllUsers([]))
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'users'), where('role', '==', 'assistant_treasurer')),
          (snap) => {
            assistantUsersList = snap.docs.map((d) => d.data() as UserAccount);
            syncCombinedUsers();
          },
          (err) => {
            const code = (err as { code?: string })?.code;
            if (code === 'permission-denied') {
              assistantUsersList = [];
              return;
            }
            console.warn('Assistant treasurer users listener notice:', err);
          }
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(250)),
          (snap) => {
            const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as AuditLogRecord) }));
            list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
            setAuditLogs(list);
          },
          (err) => {
            const code = (err as { code?: string })?.code;
            if (code === 'permission-denied') {
              setAuditLogs([]);
              console.warn('Audit logs listener skipped due to permissions.');
              return;
            }
            handleFirestoreError(err, OperationType.LIST, 'auditLogs');
          }
        )
      );
    }

    // 10. Protected Official Contacts (Approved Verified Users Only)
    unsubs.push(
      onSnapshot(
        doc(db, 'officialContacts', 'support'),
        (snap) => {
          if (snap.exists()) {
            setOfficialContacts(snap.data() as OfficialContactsSupportDoc);
          } else {
            setOfficialContacts(null);
          }
        },
        (err) => {
          const code = (err as { code?: string })?.code;
          if (code === 'permission-denied') {
            setOfficialContacts(null);
            return;
          }
          handleFirestoreError(err, OperationType.GET, 'officialContacts/support');
        }
      )
    );

    // 10b. Protected Payment Config (config/payment -> authoritative treasurerPhoneNumber)
    unsubs.push(
      onSnapshot(
        doc(db, 'config', 'payment'),
        (snap) => {
          if (snap.exists()) {
            setPaymentConfig(snap.data() as PaymentConfigRecord);
          } else {
            setPaymentConfig(null);
          }
        },
        (err) => {
          const code = (err as { code?: string })?.code;
          if (code === 'permission-denied') {
            setPaymentConfig(null);
            return;
          }
          handleFirestoreError(err, OperationType.GET, 'config/payment');
        }
      )
    );

    // 11. Approved Knowledge Base Chunks for SAVA Local Retrieval
    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'kbChunks'),
          where('approvalStatus', '==', 'approved'),
          where('visibility', 'in', ['public', 'member_approved'])
        ),
        (snap) => {
          setApprovedKbChunks(
            snap.docs.map((d) => ({ id: d.id, ...(d.data() as KbChunkRecord) }))
          );
        },
        (err) => {
          const code = (err as { code?: string })?.code;
          if (code === 'permission-denied') {
            setApprovedKbChunks([]);
            return;
          }
          handleFirestoreError(err, OperationType.LIST, 'kbChunks');
        }
      )
    );

    // 12. In-App Notifications (Targeted to signed-in user)
    unsubs.push(
      onSnapshot(
        query(collection(db, 'notifications'), where('targetUid', '==', firebaseUser.uid)),
        (snap) => {
          const list = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as InAppNotificationRecord),
          }));
          list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
          setNotifications(list);
        },
        (err) => {
          const code = (err as { code?: string })?.code;
          if (code === 'permission-denied') {
            setNotifications([]);
            return;
          }
          handleFirestoreError(err, OperationType.LIST, 'notifications');
        }
      )
    );

    // 13. Loan Clearance Certificates (Finance officers see all; member sees own)
    const certsQuery = isFinanceOfficer
      ? collection(db, 'loanClearanceCertificates')
      : query(collection(db, 'loanClearanceCertificates'), where('memberUid', '==', firebaseUser.uid));
    unsubs.push(
      onSnapshot(
        certsQuery,
        (snap) => {
          const list = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as LoanClearanceCertificateRecord),
          }));
          list.sort((a, b) => b.clearanceDate.localeCompare(a.clearanceDate));
          setClearanceCertificates(list);
        },
        (err) => {
          const code = (err as { code?: string })?.code;
          if (code === 'permission-denied') {
            setClearanceCertificates([]);
            return;
          }
          handleFirestoreError(err, OperationType.LIST, 'loanClearanceCertificates');
        }
      )
    );

    // 14. Fraud & Anomaly Alerts (Finance Officers Only)
    if (isFinanceOfficer) {
      unsubs.push(
        onSnapshot(
          collection(db, 'fraudAlerts'),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as FraudAlertRecord),
            }));
            list.sort((a, b) => {
              const rank = (s: FraudAlertRecord['status']) =>
                s === 'OPEN' ? 0 : s === 'UNDER_REVIEW' ? 1 : 2;
              const diff = rank(a.status) - rank(b.status);
              if (diff !== 0) return diff;
              return (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0);
            });
            setFraudAlerts(list);
          },
          (err) => {
            const code = (err as { code?: string })?.code;
            if (code === 'permission-denied') {
              setFraudAlerts([]);
              return;
            }
            handleFirestoreError(err, OperationType.LIST, 'fraudAlerts');
          }
        )
      );
    } else {
      setFraudAlerts([]);
    }

    // 15. Notice Read Receipts (Officers see all for read tracking; members see own UID)
    const receiptsQuery = isAnyOfficer
      ? collection(db, 'noticeReceipts')
      : query(collection(db, 'noticeReceipts'), where('uid', '==', firebaseUser.uid));
    unsubs.push(
      onSnapshot(
        receiptsQuery,
        (snap) => {
          setNoticeReceipts(
            snap.docs.map((d) => ({ id: d.id, ...(d.data() as NoticeReceiptRecord) }))
          );
        },
        (err) => {
          const code = (err as { code?: string })?.code;
          if (code === 'permission-denied') {
            setNoticeReceipts([]);
            return;
          }
          handleFirestoreError(err, OperationType.LIST, 'noticeReceipts');
        }
      )
    );

    // 16. Prospective Membership Applications (Chairperson & Admin Only)
    if (['chairperson', 'admin'].includes(role)) {
      unsubs.push(
        onSnapshot(
          collection(db, 'membershipApplications'),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as MembershipApplicationRecord),
            }));
            list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
            setMembershipApplications(list);
          },
          (err) => {
            const code = (err as { code?: string })?.code;
            if (code === 'permission-denied') {
              setMembershipApplications([]);
              return;
            }
            handleFirestoreError(err, OperationType.LIST, 'membershipApplications');
          }
        )
      );
    } else {
      setMembershipApplications([]);
    }

    // 17. Member Payment Requests (Finance Officers see all; Members see own)
    const payReqQuery = isFinanceOfficer
      ? collection(db, 'paymentRequests')
      : query(collection(db, 'paymentRequests'), where('memberUid', '==', firebaseUser.uid));
    unsubs.push(
      onSnapshot(
        payReqQuery,
        (snap) => {
          const list = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as PaymentRequestRecord),
          }));
          list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
          setPaymentRequests(list);
          setLedgerSnapshotsReady((prev) => (prev.paymentRequests ? prev : { ...prev, paymentRequests: true }));
        },
        (err) => {
          const code = (err as { code?: string })?.code;
          if (code === 'permission-denied') {
            setPaymentRequests([]);
            setLedgerSnapshotsReady((prev) => ({ ...prev, paymentRequests: true }));
            return;
          }
          handleFirestoreError(err, OperationType.LIST, 'paymentRequests');
        }
      )
    );

    // 17b. Standardized Payment Requests Contract (`payment_requests/{requestId}` for Website & AllyMember USSD)
    const stdPayQuery = isFinanceOfficer
      ? collection(db, 'payment_requests')
      : query(collection(db, 'payment_requests'), where('memberId', '==', firebaseUser.uid));
    unsubs.push(
      onSnapshot(
        stdPayQuery,
        (snap) => {
          const list = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as StandardPaymentRequestRecord),
          }));
          list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
          setStandardPaymentRequests(list);
        },
        (err) => {
          const code = (err as { code?: string })?.code;
          if (code === 'permission-denied') {
            setStandardPaymentRequests([]);
            return;
          }
          handleFirestoreError(err, OperationType.LIST, 'payment_requests');
        }
      )
    );

    // 17c. Comprehensive Financial Management Upgrade Collections
    unsubs.push(subscribeReversalRequests(userAccount, setReversalRequests));
    unsubs.push(subscribeTreasuryCommands(userAccount, setTreasuryCommands));
    unsubs.push(subscribeDisbursementItems(userAccount, setDisbursementItems));
    unsubs.push(subscribeStoredAgendas(setStoredAgendas));
    if (isFinanceOfficer || userAccount.role === 'secretary') {
      unsubs.push(subscribeTreasuryAccounts(setTreasuryAccounts));
      unsubs.push(subscribeDisbursementBatches(setDisbursementBatches));
      unsubs.push(subscribeReconciliationSnapshots(setReconciliationSnapshots));
    } else {
      setTreasuryAccounts([]);
      setDisbursementBatches([]);
      setReconciliationSnapshots([]);
    }

    // 18. Allies Treasurer M-Pesa Submissions (Finance Officers Read; Treasurer & Admin Action)
    if (isFinanceOfficer) {
      unsubs.push(
        onSnapshot(
          collection(db, 'treasurerSubmissions'),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as TreasurerSubmissionRecord),
            }));
            list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
            setTreasurerSubmissions(list);
            setLedgerSnapshotsReady((prev) =>
              prev.treasurerSubmissions ? prev : { ...prev, treasurerSubmissions: true }
            );
          },
          (err) => {
            const code = (err as { code?: string })?.code;
            if (code === 'permission-denied') {
              setTreasurerSubmissions([]);
              setLedgerSnapshotsReady((prev) => ({ ...prev, treasurerSubmissions: true }));
              return;
            }
            handleFirestoreError(err, OperationType.LIST, 'treasurerSubmissions');
          }
        )
      );
    } else {
      setTreasurerSubmissions([]);
      setLedgerSnapshotsReady((prev) => ({ ...prev, treasurerSubmissions: true }));
    }

    // 19. Meeting RSVPs & Apologies (Officers see all; approved members see own)
    const meetingRespQuery = isAnyOfficer
      ? collection(db, 'meetingResponses')
      : query(collection(db, 'meetingResponses'), where('memberUid', '==', firebaseUser.uid));
    unsubs.push(
      onSnapshot(
        meetingRespQuery,
        (snap) => {
          const list = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as MeetingResponseRecord),
          }));
          list.sort((a, b) => (b.updatedAt?.toMillis?.() ?? 0) - (a.updatedAt?.toMillis?.() ?? 0));
          setMeetingResponses(list);
        },
        (err) => {
          const code = (err as { code?: string })?.code;
          if (code === 'permission-denied') {
            setMeetingResponses([]);
            return;
          }
          handleFirestoreError(err, OperationType.LIST, 'meetingResponses');
        }
      )
    );

    // 20. SMS & Push Delivery Logs (All Officers — Allies Dispatch & Treasurer)
    if (isAnyOfficer) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'notificationDeliveryLogs'), limit(250)),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as NotificationDeliveryLogRecord),
            }));
            list.sort((a, b) => {
              const msDiff = (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0);
              if (msDiff !== 0) return msDiff;
              return (b.sentAtIso || '').localeCompare(a.sentAtIso || '');
            });
            setNotificationDeliveryLogs(list);
          },
          (err) => {
            const code = (err as { code?: string })?.code;
            if (code === 'permission-denied') {
              setNotificationDeliveryLogs([]);
              return;
            }
            handleFirestoreError(err, OperationType.LIST, 'notificationDeliveryLogs');
          }
        )
      );
    } else {
      setNotificationDeliveryLogs([]);
    }

    // 21. Allies Dispatch & SAVA SMS Queue Logs (Officers only — phone numbers always masked)
    if (isAnyOfficer) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'smsDispatchLogs'), limit(250)),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as SmsDispatchLogRecord),
            }));
            list.sort((a, b) => {
              const msDiff = (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0);
              if (msDiff !== 0) return msDiff;
              return (b.scheduledForIso || '').localeCompare(a.scheduledForIso || '');
            });
            setSmsDispatchLogs(list);
          },
          (err) => {
            const code = (err as { code?: string })?.code;
            if (code === 'permission-denied') {
              setSmsDispatchLogs([]);
              return;
            }
            handleFirestoreError(err, OperationType.LIST, 'smsDispatchLogs');
          }
        )
      );
    } else {
      setSmsDispatchLogs([]);
    }

    // 22. Isolated read-only datasets for Secretary's Allies Dispatch & SAVA SMS bridge
    // Kept separate so Secretary's own MemberWorkspace personal balances stay strictly personal.
    if (role === 'secretary') {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'contributions'), limit(500)),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as ContributionRecord),
            }));
            setDispatchContributions(list);
          },
          (err) => {
            const code = (err as { code?: string })?.code;
            if (code === 'permission-denied') {
              setDispatchContributions([]);
              return;
            }
            handleFirestoreError(err, OperationType.LIST, 'contributions');
          }
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'loans'), limit(300)),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as LoanRecord),
            }));
            setDispatchLoans(list);
          },
          (err) => {
            const code = (err as { code?: string })?.code;
            if (code === 'permission-denied') {
              setDispatchLoans([]);
              return;
            }
            handleFirestoreError(err, OperationType.LIST, 'loans');
          }
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'membershipApplications'), limit(200)),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as MembershipApplicationRecord),
            }));
            setDispatchApplications(list);
          },
          (err) => {
            const code = (err as { code?: string })?.code;
            if (code === 'permission-denied') {
              setDispatchApplications([]);
              return;
            }
            handleFirestoreError(err, OperationType.LIST, 'membershipApplications');
          }
        )
      );
    } else {
      setDispatchContributions([]);
      setDispatchLoans([]);
      setDispatchApplications([]);
    }

    // 23. Success Allies Connect Meetings (used for auto link generation & 8:10 AM / 9:00 PM EAT notices)
    unsubs.push(
      onSnapshot(
        collection(db, 'connectMeetings'),
        (snap) => {
          const list = snap.docs.map((d) => ({
            ...(d.data() as ConnectMeetingRecord),
            meetingId: d.id,
          }));
          setConnectMeetings(list);
          setConnectMeetingsLoaded(true);
        },
        (err) => {
          const code = (err as { code?: string })?.code;
          if (code === 'permission-denied') {
            setConnectMeetings([]);
            setConnectMeetingsLoaded(true);
            return;
          }
          setConnectMeetingsLoaded(true);
          handleFirestoreError(err, OperationType.LIST, 'connectMeetings');
        }
      )
    );

    return () => {
      for (const u of unsubs) u();
    };
  }, [firebaseUser.uid, userAccount.role]);

  // Fetch member private phone map for Finance Officers (used in SMS & Push receipt delivery verification)
  useEffect(() => {
    const isFinanceOfficer =
      userAccount.status === 'approved' &&
      ['treasurer', 'assistant_treasurer', 'chairperson', 'admin'].includes(userAccount.role);
    if (!isFinanceOfficer || !directoryLoaded || directory.length === 0) return;

    let cancelled = false;
    void fetchMemberPhonesForOfficer(directory.map((d) => d.uid)).then((map) => {
      if (!cancelled) setMemberPhonesByUid(map);
    });
    return () => {
      cancelled = true;
    };
  }, [directory, directoryLoaded, userAccount.role, userAccount.status]);

  // Background real-time USSD profile sync for AllyMember (*254*26# and #2026#); zero UI impact.
  useEffect(() => {
    if (
      userAccount.status !== 'approved' ||
      !ledgerSnapshotsReady.contributions ||
      !ledgerSnapshotsReady.transactions
    ) {
      return;
    }

    const summary = buildMemberUssdProfileSummary({
      member: userAccount,
      groupConfig,
      transactions,
      contributions,
      loans,
      repayments,
      attendanceRecords,
      minutes,
    });
    const sig = computeUssdSummarySignature(summary);
    if (sig === ussdSyncSigRef.current) return;

    ussdSyncSigRef.current = sig;
    void syncMemberUssdSummaryToFirestore(firebaseUser.uid, summary).catch((err) => {
      ussdSyncSigRef.current = '';
      console.warn('Background USSD profile sync skipped:', err);
    });
  }, [
    attendanceRecords,
    contributions,
    firebaseUser.uid,
    groupConfig,
    ledgerSnapshotsReady.contributions,
    ledgerSnapshotsReady.transactions,
    loans,
    minutes,
    repayments,
    transactions,
    userAccount,
  ]);

  const handleToggleAlerts = useCallback(async () => {
    if (alertsEnabled) {
      setAlertsEnabled(false);
      try {
        window.localStorage.setItem('sa-monday-alerts', 'false');
      } catch {
        // Ignore storage error
      }
      return;
    }

    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      try {
        await Notification.requestPermission();
      } catch {
        // Ignore permission request failure
      }
    }
    setAlertsEnabled(true);
    try {
      window.localStorage.setItem('sa-monday-alerts', 'true');
    } catch {
      // Ignore storage error
    }
  }, [alertsEnabled]);

  const myCurrentAttendance = useMemo(
    () =>
      attendanceRecords.find(
        (a) => a.weekDate === clockState.mondayIso && a.memberUid === userAccount.uid
      ) || null,
    [attendanceRecords, clockState.mondayIso, userAccount.uid]
  );

  const pendingChairAttendanceCount = useMemo(() => {
    const attKeys = new Set<string>();
    let count = 0;
    for (const rec of attendanceRecords) {
      attKeys.add(`${rec.weekDate}_${rec.memberUid}`);
      if (getNormalizedChairDecision(rec) === 'pending') {
        count += 1;
      }
    }
    for (const resp of meetingResponses) {
      const key = `${resp.meetingDate}_${resp.memberUid}`;
      if (!attKeys.has(key)) {
        count += 1;
      }
    }
    return count;
  }, [attendanceRecords, meetingResponses]);

  const isActiveMeetingMonday = useMemo(
    () => isScheduledMeetingMonday(clockState.mondayIso, meetings),
    [clockState.mondayIso, meetings]
  );

  // Auto-queue a friendly patience SMS in Allies Dispatch if a member's payment sits unverified >= 40s (e.g. Treasurer offline)
  useEffect(() => {
    if (userAccount.status !== 'approved' || !isOnline || paymentRequests.length === 0) return;
    const isFinanceOfficer = ['treasurer', 'assistant_treasurer', 'admin'].includes(userAccount.role);

    for (const req of paymentRequests) {
      if (!req.id) continue;
      if (req.status !== 'initiated' && req.status !== 'awaiting_verification') continue;
      if (!isFinanceOfficer && req.memberUid !== userAccount.uid) continue;
      if (patienceSmsAttemptedRef.current.has(req.id)) continue;

      const createdMs = req.createdAt?.toMillis?.() ?? null;
      const submittedMs = req.submittedAt?.toMillis?.() ?? null;
      const elapsedReady = shouldShowPaymentPatienceNotice({
        status: req.status,
        startedAtMs: createdMs,
        submittedAtMs: submittedMs,
        createdAtMs: createdMs,
        nowMs: nairobiNowMs,
      });
      if (!elapsedReady) continue;

      patienceSmsAttemptedRef.current.add(req.id);
      void queuePendingPaymentPatienceSms({
        request: req,
        actor: userAccount,
      });
    }
  }, [isOnline, nairobiNowMs, paymentRequests, userAccount]);

  useEffect(() => {
    if (
      !isActiveMeetingMonday ||
      !clockState.isReminderActive ||
      myCurrentAttendance ||
      isExcludedDuplicateMemberAccount(userAccount)
    ) {
      return;
    }
    if (!alertsEnabled || typeof Notification === 'undefined' || Notification.permission !== 'granted') {
      return;
    }
    try {
      const lastSent = window.localStorage.getItem('sa-last-notif-week');
      if (lastSent === clockState.mondayIso) return;
      window.localStorage.setItem('sa-last-notif-week', clockState.mondayIso);
      new Notification('Success Allies Meeting Tonight at 9:10 PM EAT', {
        body: 'Log into the portal and register as Present before 9:10 PM EAT to avoid a late fee or the KSh 100 cutoff penalty after 9:15 PM EAT.',
        icon: '/success-allies-logo.jpg',
        tag: `sa-monday-${clockState.mondayIso}`,
      });
    } catch {
      // Ignore browser notification errors in restricted contexts
    }
  }, [alertsEnabled, clockState.isReminderActive, clockState.mondayIso, isActiveMeetingMonday, myCurrentAttendance]);

  useEffect(() => {
    if (!attendanceLoaded || !isActiveMeetingMonday) return;
    const weekDate = clockState.mondayIso;
    if (weekDate < AUTO_CUTOFF_ACTIVE_FROM_MONDAY) return;
    const pastCutoffWindow = !clockState.isMonday || clockState.phase === 'past_cutoff';
    if (!pastCutoffWindow) return;

    const canSweepAll = ['secretary', 'chairperson', 'admin'].includes(userAccount.role);

    if (canSweepAll && directoryLoaded) {
      const checkedInUids = new Set(
        attendanceRecords.filter((a) => a.weekDate === weekDate).map((a) => a.memberUid)
      );
      const missingMembers = filterCountedApprovedMembers(directory)
        .filter(
          (m) =>
            !checkedInUids.has(m.uid) &&
            !cutoffAttemptedRef.current.has(`${weekDate}:${m.uid}`)
        )
        .map((m) => ({ uid: m.uid, displayName: m.displayName }));

      if (missingMembers.length > 0) {
        for (const m of missingMembers) {
          cutoffAttemptedRef.current.add(`${weekDate}:${m.uid}`);
        }
        void applyMissedCutoffPenalties({
          weekDate,
          missingMembers,
          absencePenaltyKes: effectiveGroupConfig.absencePenaltyKes,
          meetingResponses,
          actor: userAccount,
        })
          .then((count) => {
            if (count > 0) {
              setCutoffBannerNotice(
                `Flagged ${count} unchecked member(s) after 9:15 PM EAT (${weekDate}) for Chairperson penalty confirmation (proposed KSh ${effectiveGroupConfig.absencePenaltyKes}).`
              );
            }
          })
          .catch(() => {
            // Avoid tight retry loop
          });
      }
      return;
    }

    if (isExcludedDuplicateMemberAccount(userAccount)) return;
    const selfKey = `${weekDate}:${userAccount.uid}`;
    if (!myCurrentAttendance && !cutoffAttemptedRef.current.has(selfKey)) {
      cutoffAttemptedRef.current.add(selfKey);
      void submitSelfAttendanceCheckIn({
        member: userAccount,
        weekDate,
        status: 'absent_cutoff',
        proposedPenaltyKes: effectiveGroupConfig.absencePenaltyKes,
        notes: 'Missed Monday 9:15 PM EAT check-in cutoff (awaiting Chairperson confirmation).',
      })
        .then(() => {
          setCutoffBannerNotice(
            `You missed the Monday 9:15 PM EAT check-in cutoff (${weekDate}). Sent to Chairperson to confirm KSh ${effectiveGroupConfig.absencePenaltyKes} penalty.`
          );
        })
        .catch(() => {
          // Avoid retry loop
        });
    }
  }, [
    attendanceLoaded,
    attendanceRecords,
    clockState.isMonday,
    clockState.mondayIso,
    clockState.phase,
    directory,
    directoryLoaded,
    effectiveGroupConfig.absencePenaltyKes,
    isActiveMeetingMonday,
    meetingResponses,
    myCurrentAttendance,
    userAccount,
  ]);

  // Deduplicated In-App Loan Repayment & Overdue Reminder Emitter (runs once per Nairobi day per session)
  useEffect(() => {
    if (loans.length === 0 || userAccount.status !== 'approved') return;
    const key = `${userAccount.uid}:${clockState.isoDate}:${loans.length}:${repayments.length}`;
    if (reminderCheckKeyRef.current === key) return;
    reminderCheckKeyRef.current = key;
    void emitDeduplicatedRepaymentReminders({
      loans,
      repayments,
      userAccount,
      directory,
    });
  }, [clockState.isoDate, directory, loans, repayments, userAccount]);

  const activeMondayMeeting = useMemo(
    () =>
      meetings.find((m) => m.date === clockState.mondayIso && m.status === 'scheduled') ||
      meetings.find((m) => m.date === clockState.mondayIso) ||
      meetings.find((m) => m.status === 'scheduled') ||
      null,
    [meetings, clockState.mondayIso]
  );

  const activeApproved2027Slot = useMemo(
    () => getApproved2027MeetingByDate(clockState.mondayIso),
    [clockState.mondayIso]
  );

  const activeConnectMondayMeeting = useMemo(
    () =>
      connectMeetings.find(
        (cm) =>
          cm.scheduledDate === clockState.mondayIso &&
          cm.status !== 'ended' &&
          cm.status !== 'cancelled'
      ) || null,
    [connectMeetings, clockState.mondayIso]
  );

  const activeMondayMeetLink = useMemo(
    () =>
      normalizeGoogleMeetUrl(activeMondayMeeting?.meetLink) ||
      normalizeGoogleMeetUrl(effectiveGroupConfig.mondayMeetLink),
    [activeMondayMeeting?.meetLink, effectiveGroupConfig.mondayMeetLink]
  );

  const activePrimaryJoinLink = useMemo(
    () => activeConnectMondayMeeting?.joinUrl || activeMondayMeetLink,
    [activeConnectMondayMeeting?.joinUrl, activeMondayMeetLink]
  );

  const ensureConnectMeetingForDate = useCallback(
    async (input: {
      title: string;
      description: string;
      agenda: string;
      scheduledDate: string;
      startTime: string;
    }) => {
      const existing = connectMeetings.find(
        (cm) =>
          cm.scheduledDate === input.scheduledDate &&
          cm.status !== 'ended' &&
          cm.status !== 'cancelled'
      );
      if (existing?.joinUrl) {
        return { meeting: existing, joinUrl: existing.joinUrl };
      }
      const existingPromise = connectAutoCreateRef.current.get(input.scheduledDate);
      if (existingPromise) return existingPromise;

      const promise = createConnectMeetingApi({
        title: input.title,
        description: input.description,
        agenda: input.agenda,
        scheduledDate: input.scheduledDate,
        startTime: input.startTime,
        expectedDurationMinutes: 60,
        admissionMode: 'approved_members',
        allowMemberScreenShare: true,
        secretaryCanRecord: true,
      })
        .then((res) => res)
        .catch(() => null);
      connectAutoCreateRef.current.set(input.scheduledDate, promise);
      return promise;
    },
    [connectMeetings]
  );

  const officialTreasurerPhoneResolved = useMemo(
    () =>
      resolveOfficialTreasurerPhone(
        paymentConfig?.treasurerPhoneNumber || officialContacts?.treasurerPhone
      ),
    [officialContacts?.treasurerPhone, paymentConfig?.treasurerPhoneNumber]
  );

  const effectiveOfficialContacts = useMemo<OfficialContactsSupportDoc | null>(() => {
    if (!officialContacts && !paymentConfig) return null;
    return {
      chairpersonName: officialContacts?.chairpersonName || '',
      chairpersonPhone: officialContacts?.chairpersonPhone || '',
      secretaryName: officialContacts?.secretaryName || '',
      secretaryPhone: officialContacts?.secretaryPhone || '',
      treasurerName:
        paymentConfig?.treasurerName ||
        officialContacts?.treasurerName ||
        'Official Treasurer',
      treasurerPhone: officialTreasurerPhoneResolved,
      treasurerWhatsappEnabled: officialContacts?.treasurerWhatsappEnabled ?? false,
      technicalEmail: officialContacts?.technicalEmail || '',
      note: officialContacts?.note || '',
      updatedByUid: officialContacts?.updatedByUid || paymentConfig?.updatedByUid || '',
      updatedByName: officialContacts?.updatedByName || paymentConfig?.updatedByName || '',
      updatedAt: officialContacts?.updatedAt || paymentConfig?.updatedAt,
    };
  }, [officialContacts, officialTreasurerPhoneResolved, paymentConfig]);

  // Ensure protected `config/payment` stays seeded & synchronized when Chairperson/Admin opens the portal
  useEffect(() => {
    if (
      userAccount.status !== 'approved' ||
      !['chairperson', 'admin'].includes(userAccount.role) ||
      !isOnline
    ) {
      return;
    }
    const targetPhone = resolveOfficialTreasurerPhone(officialContacts?.treasurerPhone);
    const targetName = (officialContacts?.treasurerName || 'Official Treasurer').trim();
    const targetWeekly = Math.max(1, Math.round(effectiveGroupConfig.weeklyContributionKes || 200));
    if (
      paymentConfig &&
      paymentConfig.treasurerPhoneNumber === targetPhone &&
      paymentConfig.treasurerName === targetName &&
      paymentConfig.defaultWeeklyContributionKes === targetWeekly
    ) {
      return;
    }
    const sig = `${targetPhone}|${targetName}|${targetWeekly}`;
    if (paymentConfigSyncSigRef.current === sig) return;
    paymentConfigSyncSigRef.current = sig;
    void syncPaymentConfigFromContacts({
      treasurerPhoneNumber: targetPhone,
      treasurerName: targetName,
      defaultWeeklyContributionKes: targetWeekly,
      inattendancePenaltyKes: 100,
      latePenaltyKes: 50,
      actor: userAccount,
    }).catch((err) => {
      paymentConfigSyncSigRef.current = '';
      console.warn('config/payment sync skipped:', err);
    });
  }, [
    effectiveGroupConfig.weeklyContributionKes,
    isOnline,
    officialContacts?.treasurerName,
    officialContacts?.treasurerPhone,
    paymentConfig,
    userAccount,
  ]);

  // Allies Treasurer Live Auto-Reconciler:
  // When Treasurer / Assistant Treasurer / Admin session is online, automatically reconcile
  // incoming Allies Treasurer M-Pesa submissions matching registered members at exact rates
  // (KSh 200 Weekly Contributions, KSh 100 Absence Penalty, KSh 50 Late Penalty) and reduce
  // unsettled attendance penalties across both Treasurer & Member dashboards.
  useEffect(() => {
    const canAutoReconcile =
      userAccount.status === 'approved' &&
      ['treasurer', 'assistant_treasurer', 'admin'].includes(userAccount.role);
    const allFinancialListenersReady =
      ledgerSnapshotsReady.contributions &&
      ledgerSnapshotsReady.transactions &&
      ledgerSnapshotsReady.paymentRequests &&
      ledgerSnapshotsReady.treasurerSubmissions;
    if (!canAutoReconcile || !directoryLoaded || !allFinancialListenersReady) return;

    const candidates = treasurerSubmissions.filter(
      (s) =>
        s.id &&
        (s.processingStatus === 'auto_eligible' || s.processingStatus === 'pending_review') &&
        !inFlightAutoSubIdsRef.current.has(s.id)
    );

    const openRequestsToCheck = paymentRequests.filter(
      (r) =>
        r.id &&
        (r.status === 'initiated' ||
          r.status === 'awaiting_verification' ||
          r.status === 'under_review') &&
        !inFlightAutoCloseReqIdsRef.current.has(r.id)
    );

    if (candidates.length === 0 && openRequestsToCheck.length === 0) return;

    const memberProfiles = directory.map((d) => ({
      uid: d.uid,
      displayName: d.displayName,
      phone: memberPhonesByUid[d.uid] || '',
      mpesaName: d.mpesaName || '',
      aliases: d.aliases || [],
    }));

    const openReqsForSig = paymentRequests.filter(
      (r) =>
        r.id &&
        (r.status === 'initiated' || r.status === 'awaiting_verification' || r.status === 'under_review')
    );
    const openReqSig = openReqsForSig
      .map((r) => `${r.id}:${r.status}:${(r.mpesaCode || '').trim().toUpperCase()}:${Math.round(r.amountKes)}`)
      .sort()
      .join(',');
    const postedSig = `${contributions.length}:${transactions.length}:${
      contributions[0]?.id || ''
    }:${transactions[0]?.id || ''}`;
    const verifiedSubSig = treasurerSubmissions
      .filter((s) => s.processingStatus === 'verified')
      .map((s) => `${s.id}:${(s.mpesaCode || '').trim().toUpperCase()}:${s.postedEntityId || s.receiptNumber || ''}`)
      .sort()
      .join(',');

    let cancelled = false;
    void (async () => {
      const workingContributions = [...contributions];
      const workingTransactions = [...transactions];
      const workingRequests = [...paymentRequests];
      const handledReqIds = new Set<string>();

      const attendanceSig = attendanceRecords
        .filter((a) => a.chairDecision === 'penalty_accepted' && (Number(a.penaltyKes) || 0) > 0)
        .map((a) => `${a.memberUid}:${a.weekDate}:${a.finePaid || a.paid || a.fineStatus === 'paid' ? 'P' : 'U'}`)
        .sort()
        .join(',');

      for (const sub of candidates) {
        if (cancelled || !sub.id) break;
        const subSig = buildSubmissionAutoReconcileSignature({
          submission: sub,
          membersCount: memberProfiles.length,
          openReqSig,
          postedSig,
          officialTreasurerPhone: officialTreasurerPhoneResolved,
          attendanceSig,
        });
        if (attemptedAutoSubSigRef.current.get(sub.id) === subSig) {
          continue;
        }
        attemptedAutoSubSigRef.current.set(sub.id, subSig);

        const decision = evaluateAutoReconcilableSubmission({
          submission: sub,
          members: memberProfiles,
          pendingRequests: workingRequests,
          groupConfig: effectiveGroupConfig,
          officialTreasurerPhone: officialTreasurerPhoneResolved,
          existingContributions: workingContributions,
          existingTransactions: workingTransactions,
          existingPaymentRequests: workingRequests,
          attendanceRecords,
        });
        if (!decision.eligible || !decision.allocationAccount) {
          if (decision.reason) {
            setAutoReconcileErrors((prev) =>
              prev[sub.id!] === decision.reason ? prev : { ...prev, [sub.id!]: decision.reason }
            );
          }
          continue;
        }
        inFlightAutoSubIdsRef.current.add(sub.id);
        try {
          const targetLoan =
            decision.allocationAccount === 'loan_repayment'
              ? loans.find(
                  (l) =>
                    l.memberUid === decision.memberUid &&
                    (l.status === 'disbursed' || l.status === 'overdue')
                ) || null
              : null;
          const res = await verifyAndPostTreasurerSubmissionDirect({
            submission: sub,
            allocationAccount: decision.allocationAccount,
            memberUid: decision.memberUid,
            memberName: decision.memberName,
            groupConfig: effectiveGroupConfig,
            existingContributions: workingContributions,
            existingTransactions: workingTransactions,
            existingPaymentRequests: workingRequests,
            linkedPaymentRequest: decision.linkedRequest,
            loan: targetLoan,
            existingRepayments: repayments,
            directory,
            notes: `Auto-reconciled from Allies Treasurer (${sub.mpesaCode})`,
            actor: userAccount,
          });
          setAutoReconcileErrors((prev) => {
            if (!prev[sub.id!]) return prev;
            const next = { ...prev };
            delete next[sub.id!];
            return next;
          });
          const cleanCode = (sub.mpesaCode || '').trim().toUpperCase();
          if (decision.linkedRequest?.id) {
            handledReqIds.add(decision.linkedRequest.id);
            const idx = workingRequests.findIndex((r) => r.id === decision.linkedRequest!.id);
            if (idx >= 0) {
              workingRequests[idx] = {
                ...workingRequests[idx],
                status: 'verified',
                mpesaCode: cleanCode,
                postedEntityType: res.postedEntityType,
                postedEntityId: res.postedEntityId,
              };
            }
          }
          if (res.postedEntityType === 'contribution') {
            workingContributions.unshift({
              id: res.postedEntityId,
              memberUid: decision.memberUid,
              memberName: decision.memberName,
              weekDate: sub.txDate || '',
              totalAmountKes: sub.amountKes,
              growthAllocationKes: 0,
              savingsAllocationKes: sub.amountKes,
              storageAccountLabel: 'M-Shwari',
              referenceCode: cleanCode,
              receiptNumber: res.postedEntityId,
              status: 'posted',
              reversalOfId: '',
              recordedByUid: userAccount.uid,
              recordedByName: userAccount.displayName,
              notes: '',
            });
          } else {
            workingTransactions.unshift({
              id: res.postedEntityId,
              memberUid: decision.memberUid,
              memberName: decision.memberName,
              transactionDate: sub.txDate || '',
              type: 'adjustment',
              direction: 'credit',
              fundCategory: 'individual_savings',
              amountKes: sub.amountKes,
              referenceNumber: cleanCode,
              receiptNumber: res.postedEntityId,
              description: '',
              manualEntryNotice: '',
              status: 'posted',
              reversalOfId: '',
              actorUid: userAccount.uid,
              actorName: userAccount.displayName,
            });
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Auto-reconciliation failed.';
          setAutoReconcileErrors((prev) => (prev[sub.id!] === msg ? prev : { ...prev, [sub.id!]: msg }));
        } finally {
          inFlightAutoSubIdsRef.current.delete(sub.id);
        }
      }

      // Sweep any open payment requests already posted via a verified treasurerSubmission or ledger entry,
      // OR already flagged `sms_detected` by Allies Treasurer directly with a valid M-Pesa code.
      for (const req of openRequestsToCheck) {
        if (cancelled || !req.id || handledReqIds.has(req.id)) continue;
        const reqSig = buildRequestAutoCloseSignature({
          request: req,
          verifiedSubSig,
          postedSig,
          loansCount: loans.length,
        });
        if (attemptedAutoReqSigRef.current.get(req.id) === reqSig) {
          continue;
        }
        attemptedAutoReqSigRef.current.set(req.id, reqSig);

        const reqCode = (req.mpesaCode || '').trim().toUpperCase();
        const reqAmt = Math.round(req.amountKes);

        const verifiedSub = treasurerSubmissions.find((s) => {
          if (s.processingStatus !== 'verified') return false;
          if (s.postedEntityType !== 'contribution' && s.postedEntityType !== 'repayment' && s.postedEntityType !== 'transaction') {
            return false;
          }
          if (!(s.postedEntityId || s.receiptNumber)) return false;
          if (s.matchedRequestId && s.matchedRequestId === req.id) return true;
          const subCode = (s.mpesaCode || '').trim().toUpperCase();
          if (reqCode && subCode && reqCode === subCode && Math.round(s.amountKes) === reqAmt) {
            return true;
          }
          return false;
        });

        let match: {
          mpesaCode: string;
          postedEntityType: 'contribution' | 'repayment' | 'transaction';
          postedEntityId: string;
        } | null = null;

        if (verifiedSub) {
          match = {
            mpesaCode: verifiedSub.mpesaCode,
            postedEntityType: verifiedSub.postedEntityType as 'contribution' | 'repayment' | 'transaction',
            postedEntityId: verifiedSub.postedEntityId || verifiedSub.receiptNumber,
          };
        } else if (reqCode) {
          const matchedContrib = workingContributions.find(
            (c) =>
              c.status === 'posted' &&
              c.memberUid === req.memberUid &&
              Math.round(c.totalAmountKes) === reqAmt &&
              (c.referenceCode || '').trim().toUpperCase() === reqCode
          );
          if (matchedContrib && (matchedContrib.receiptNumber || matchedContrib.id)) {
            match = {
              mpesaCode: reqCode,
              postedEntityType: 'contribution',
              postedEntityId: matchedContrib.receiptNumber || matchedContrib.id || '',
            };
          } else {
            const matchedTx = workingTransactions.find(
              (t) =>
                t.status === 'posted' &&
                t.memberUid === req.memberUid &&
                Math.round(t.amountKes) === reqAmt &&
                (t.referenceNumber || '').trim().toUpperCase() === reqCode
            );
            if (matchedTx && (matchedTx.receiptNumber || matchedTx.id)) {
              match = {
                mpesaCode: reqCode,
                postedEntityType: 'transaction',
                postedEntityId: matchedTx.receiptNumber || matchedTx.id || '',
              };
            }
          }
        }

        if (match) {
          inFlightAutoCloseReqIdsRef.current.add(req.id);
          try {
            await finalizeMatchedPaymentRequestAsVerified({
              request: req,
              mpesaCode: match.mpesaCode,
              postedEntityType: match.postedEntityType,
              postedEntityId: match.postedEntityId,
              actor: userAccount,
            });
            setAutoReconcileErrors((prev) => {
              if (!prev[req.id!]) return prev;
              const next = { ...prev };
              delete next[req.id!];
              return next;
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Auto-close failed.';
            setAutoReconcileErrors((prev) => (prev[req.id!] === msg ? prev : { ...prev, [req.id!]: msg }));
          } finally {
            inFlightAutoCloseReqIdsRef.current.delete(req.id);
          }
          continue;
        }

        // Direct Allies Treasurer SMS detection written onto paymentRequests
        if (req.reconciliationStatus === 'sms_detected' && reqCode.length >= 4) {
          inFlightAutoCloseReqIdsRef.current.add(req.id);
          try {
            const targetLoan =
              req.category === 'loan_repayment'
                ? loans.find(
                    (l) =>
                      l.memberUid === req.memberUid &&
                      (l.status === 'disbursed' || l.status === 'overdue') &&
                      (!req.relatedEntityId || l.id === req.relatedEntityId)
                  ) || null
                : null;
            if (req.category === 'loan_repayment' && !targetLoan) {
              const loanMsg = 'No active disbursed/overdue loan found for auto-posting this repayment.';
              setAutoReconcileErrors((prev) =>
                prev[req.id!] === loanMsg ? prev : { ...prev, [req.id!]: loanMsg }
              );
            } else {
              await verifyAndPostPaymentRequest({
                request: req,
                mpesaCode: reqCode,
                groupConfig: effectiveGroupConfig,
                existingContributions: workingContributions,
                existingTransactions: workingTransactions,
                existingPaymentRequests: workingRequests,
                loan: targetLoan,
                existingRepayments: repayments,
                directory,
                otherFundCategory: /\[Target:\s*Group Growth Fund\]|group\s+growth/i.test(
                  req.notes || ''
                )
                  ? 'group_growth'
                  : 'individual_savings',
                actor: userAccount,
              });
              setAutoReconcileErrors((prev) => {
                if (!prev[req.id!]) return prev;
                const next = { ...prev };
                delete next[req.id!];
                return next;
              });
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'SMS auto-post failed.';
            setAutoReconcileErrors((prev) => (prev[req.id!] === msg ? prev : { ...prev, [req.id!]: msg }));
          } finally {
            inFlightAutoCloseReqIdsRef.current.delete(req.id);
          }
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    attendanceRecords,
    contributions,
    directory,
    directoryLoaded,
    effectiveGroupConfig,
    ledgerSnapshotsReady,
    loans,
    memberPhonesByUid,
    officialTreasurerPhoneResolved,
    paymentRequests,
    repayments,
    transactions,
    treasurerSubmissions,
    userAccount,
  ]);

  // Automatic Scheduled Meeting Ensuring:
  // Ensures upcoming active meeting Monday exists in Firestore with 2027 agenda & 9:10 PM EAT start (strictly fortnightly).
  useEffect(() => {
    const canSchedule =
      userAccount.status === 'approved' &&
      ['secretary', 'chairperson', 'admin'].includes(userAccount.role);
    if (!canSchedule || !meetingsLoaded || !directoryLoaded || !isActiveMeetingMonday) return;
    const standingLink = normalizeGoogleMeetUrl(effectiveGroupConfig.mondayMeetLink);

    const existingToday = meetings.find((m) => m.date === clockState.mondayIso);
    const hasLinkOrStandingNotNeeded =
      Boolean(existingToday) &&
      (!standingLink || Boolean(normalizeGoogleMeetUrl(existingToday?.meetLink)));
    if (hasLinkOrStandingNotNeeded) return;

    const scheduleKey = `${clockState.mondayIso}:${standingLink}:${userAccount.uid}`;
    if (weeklyScheduleKeyRef.current === scheduleKey) return;
    weeklyScheduleKeyRef.current = scheduleKey;

    void autoScheduleWeeklyMeetings({
      weeksCount: 2,
      meetLink: standingLink,
      existingMeetings: meetings,
      directory,
      actor: userAccount,
    }).catch(() => {
      // Avoid retry loop on network error
    });
  }, [
    clockState.mondayIso,
    directory,
    directoryLoaded,
    effectiveGroupConfig.mondayMeetLink,
    isActiveMeetingMonday,
    meetings,
    meetingsLoaded,
    userAccount,
  ]);

  // Automated 8:10 AM EAT Fortnightly Agenda + Unique Link + AllyMember + Allies Dispatch SMS Trigger
  useEffect(() => {
    if (
      userAccount.status !== 'approved' ||
      !isActiveMeetingMonday ||
      !clockState.isEightTenAmWindow ||
      !meetingsLoaded ||
      !directoryLoaded ||
      !connectMeetingsLoaded
    ) {
      return;
    }

    const waveKey = `0810:${clockState.mondayIso}:${userAccount.uid}`;
    if (notice810KeyRef.current === waveKey) return;
    notice810KeyRef.current = waveKey;

    const portalOrigin =
      typeof window !== 'undefined'
        ? window.location.origin
        : 'https://success-allies-2026-za.web.app';

    void ensureAndBroadcastFortnightlyMeetingNotice({
      wave: '08:10_EAT',
      mondayIso: clockState.mondayIso,
      approvedMembers: filterCountedApprovedMembers(directory),
      meetings,
      connectMeetings,
      existingDispatchLogs: smsDispatchLogs,
      groupConfig: effectiveGroupConfig,
      actor: userAccount,
      portalUrl: portalOrigin,
      ensureConnectMeeting: ['chairperson', 'secretary', 'admin'].includes(userAccount.role)
        ? ensureConnectMeetingForDate
        : undefined,
    }).catch(() => {
      // Non-fatal
    });
  }, [
    clockState.isEightTenAmWindow,
    clockState.mondayIso,
    connectMeetings,
    connectMeetingsLoaded,
    directory,
    directoryLoaded,
    effectiveGroupConfig,
    ensureConnectMeetingForDate,
    isActiveMeetingMonday,
    meetings,
    meetingsLoaded,
    smsDispatchLogs,
    userAccount,
  ]);

  // Automated 8:30 PM EAT Fortnightly Evening Reminder (reuses exact same meeting link & agenda)
  useEffect(() => {
    if (
      userAccount.status !== 'approved' ||
      !isActiveMeetingMonday ||
      !clockState.isEightThirtyPmWindow ||
      !meetingsLoaded ||
      !directoryLoaded ||
      !connectMeetingsLoaded
    ) {
      return;
    }

    const waveKey = `2030:${clockState.mondayIso}:${userAccount.uid}`;
    if (notice2030KeyRef.current === waveKey) return;
    notice2030KeyRef.current = waveKey;

    const portalOrigin =
      typeof window !== 'undefined'
        ? window.location.origin
        : 'https://success-allies-2026-za.web.app';

    void ensureAndBroadcastFortnightlyMeetingNotice({
      wave: '20:30_EAT',
      mondayIso: clockState.mondayIso,
      approvedMembers: filterCountedApprovedMembers(directory),
      meetings,
      connectMeetings,
      existingDispatchLogs: smsDispatchLogs,
      groupConfig: effectiveGroupConfig,
      actor: userAccount,
      portalUrl: portalOrigin,
      ensureConnectMeeting: ['chairperson', 'secretary', 'admin'].includes(userAccount.role)
        ? ensureConnectMeetingForDate
        : undefined,
    }).catch(() => {
      // Non-fatal
    });
  }, [
    clockState.isEightThirtyPmWindow,
    clockState.mondayIso,
    connectMeetings,
    connectMeetingsLoaded,
    directory,
    directoryLoaded,
    effectiveGroupConfig,
    ensureConnectMeetingForDate,
    isActiveMeetingMonday,
    meetings,
    meetingsLoaded,
    smsDispatchLogs,
    userAccount,
  ]);


  // Monday 9:00 PM EAT Second-Wave Agenda + Link + AllyMember + Allies Dispatch SMS + Prep Chime
  useEffect(() => {
    if (
      userAccount.status !== 'approved' ||
      !isActiveMeetingMonday ||
      !clockState.isNinePmMeetWindow
    ) {
      return;
    }

    const portalOrigin =
      typeof window !== 'undefined'
        ? window.location.origin
        : 'https://success-allies-2026-za.web.app';

    if (meetingsLoaded && directoryLoaded && connectMeetingsLoaded) {
      const wave2Key = `2100:${clockState.mondayIso}:${userAccount.uid}`;
      if (notice2100KeyRef.current !== wave2Key) {
        notice2100KeyRef.current = wave2Key;
        void ensureAndBroadcastFortnightlyMeetingNotice({
          wave: '21:00_EAT',
          mondayIso: clockState.mondayIso,
          approvedMembers: filterCountedApprovedMembers(directory),
          meetings,
          connectMeetings,
          existingDispatchLogs: smsDispatchLogs,
          groupConfig: effectiveGroupConfig,
          actor: userAccount,
          portalUrl: portalOrigin,
          ensureConnectMeeting: ['chairperson', 'secretary', 'admin'].includes(userAccount.role)
            ? ensureConnectMeetingForDate
            : undefined,
        }).catch(() => {
          // Non-fatal
        });
      }
    }

    const resolvedLink = activePrimaryJoinLink;
    if (!resolvedLink) {
      return;
    }

    const meetKey = `${clockState.mondayIso}:${resolvedLink}:${userAccount.uid}`;
    if (meetBroadcastKeyRef.current !== meetKey) {
      meetBroadcastKeyRef.current = meetKey;
      const expectedDedupe = `monday_meet_9pm_${clockState.mondayIso}_${userAccount.uid}`;
      const alreadyHasSelf = notifications.some((n) => n.dedupeKey === expectedDedupe);

      if (
        ['secretary', 'chairperson', 'treasurer', 'assistant_treasurer', 'admin'].includes(
          userAccount.role
        ) &&
        directoryLoaded
      ) {
        void broadcastMondayMeetNotifications({
          mondayIso: clockState.mondayIso,
          meetingId: activeConnectMondayMeeting?.meetingId || activeMondayMeeting?.id,
          meetingTitle:
            activeMondayMeeting?.title ||
            activeApproved2027Slot?.title ||
            'Fortnightly Cooperative Meeting',
          meetLink: resolvedLink,
          agendaSummary:
            activeMondayMeeting?.agenda || activeApproved2027Slot?.defaultAgenda || '',
          approvedMembers: filterCountedApprovedMembers(directory),
          actor: userAccount,
        });
      } else if (!alreadyHasSelf && !isExcludedDuplicateMemberAccount(userAccount)) {
        void createInAppNotification({
          targetUid: userAccount.uid,
          targetRole: userAccount.role,
          senderUid: userAccount.uid,
          senderName: userAccount.displayName,
          category: 'system',
          title: `Monday 9:00 PM EAT Agenda & Meeting Link (${clockState.mondayIso})`,
          message: `Meeting opens at 9:00 PM EAT: ${resolvedLink} · Meeting Bell & Sound Alert: 9:10 PM EAT. Open AllyMember or the Portal and register as Present before 9:10 PM EAT. [ALLYMEMBER_SCHEDULE | NOTICE=21:00_EAT | SOUND_ALERT=21:10_EAT | PROFILE=COOP_BELL_2X | CADENCE=FORTNIGHTLY_14D]`,
          relatedEntityType: 'meeting',
          relatedEntityId:
            activeConnectMondayMeeting?.meetingId || activeMondayMeeting?.id || clockState.mondayIso,
          dedupeKey: expectedDedupe,
        });
      }
    }

    if (!clockState.isNineTenMeetStartWindow && !meetBellMuted) {
      try {
        const sent9PmChime = window.localStorage.getItem('sa-last-9pm-prep-chime-week');
        if (sent9PmChime !== clockState.mondayIso) {
          window.localStorage.setItem('sa-last-9pm-prep-chime-week', clockState.mondayIso);
          playMeetingBellChime({ variant: 'prep_9pm', repeatCount: 1, muted: false });
        }
      } catch {
        // Ignore storage errors
      }
    }

    if (!alertsEnabled || typeof Notification === 'undefined' || Notification.permission !== 'granted') {
      return;
    }
    try {
      const sent9Pm = window.localStorage.getItem('sa-last-9pm-meet-week');
      if (sent9Pm !== clockState.mondayIso) {
        window.localStorage.setItem('sa-last-9pm-meet-week', clockState.mondayIso);
        const browserNotif = new Notification('Success Allies 9:00 PM EAT Meeting Ready', {
          body: `Agenda & link ready (${resolvedLink}). Sound bell rings at 9:10 PM EAT — register Present on time.`,
          icon: '/success-allies-logo.jpg',
          tag: `sa-monday-meet-${clockState.mondayIso}`,
        });
        browserNotif.onclick = () => {
          try {
            window.open(resolvedLink, '_blank', 'noopener,noreferrer');
          } catch {
            // Ignore popup restriction
          }
        };
      }

      if (clockState.isFiveMinutesToNineTenWindow) {
        const sent905Pm = window.localStorage.getItem('sa-last-905pm-final-week');
        if (sent905Pm !== clockState.mondayIso) {
          window.localStorage.setItem('sa-last-905pm-final-week', clockState.mondayIso);
          const finalCall = new Notification('5 Minutes Left Before 9:10 PM EAT Meeting Bell', {
            body: `Join meeting (${resolvedLink}) and tap Present before 9:10 PM EAT to avoid a late penalty.`,
            icon: '/success-allies-logo.jpg',
            tag: `sa-monday-meet-905-${clockState.mondayIso}`,
          });
          finalCall.onclick = () => {
            try {
              window.open(resolvedLink, '_blank', 'noopener,noreferrer');
            } catch {
              // Ignore popup restriction
            }
          };
        }
      }
    } catch {
      // Ignore browser notification errors
    }
  }, [
    activeApproved2027Slot?.defaultAgenda,
    activeApproved2027Slot?.title,
    activeConnectMondayMeeting?.meetingId,
    activeMondayMeeting?.agenda,
    activeMondayMeeting?.id,
    activeMondayMeeting?.title,
    activePrimaryJoinLink,
    alertsEnabled,
    clockState.isFiveMinutesToNineTenWindow,
    clockState.isNinePmMeetWindow,
    clockState.isNineTenMeetStartWindow,
    clockState.mondayIso,
    connectMeetings,
    connectMeetingsLoaded,
    directory,
    directoryLoaded,
    effectiveGroupConfig,
    ensureConnectMeetingForDate,
    isActiveMeetingMonday,
    meetBellMuted,
    meetings,
    meetingsLoaded,
    notifications,
    smsDispatchLogs,
    userAccount,
  ]);

  // Monday 9:10 PM EAT Sound Alert & Live AllyMember Bell Notification (21:10:00 – 21:20:00 EAT)
  useEffect(() => {
    if (
      userAccount.status !== 'approved' ||
      !isActiveMeetingMonday ||
      !clockState.isNineTenMeetStartWindow ||
      clockState.secondsOfDay > 21 * 3600 + 20 * 60 ||
      !activePrimaryJoinLink
    ) {
      return;
    }

    const bellKey = `${clockState.mondayIso}:${activePrimaryJoinLink}:${userAccount.uid}`;
    if (meetBellBroadcastKeyRef.current !== bellKey) {
      meetBellBroadcastKeyRef.current = bellKey;
      const expectedBellDedupe = `monday_meet_910pm_bell_${clockState.mondayIso}_${userAccount.uid}`;
      const alreadyHasBell = notifications.some((n) => n.dedupeKey === expectedBellDedupe);

      if (
        ['secretary', 'chairperson', 'treasurer', 'assistant_treasurer', 'admin'].includes(
          userAccount.role
        ) &&
        directoryLoaded
      ) {
        void broadcastNineTenMeetBellNotifications({
          mondayIso: clockState.mondayIso,
          meetingId: activeConnectMondayMeeting?.meetingId || activeMondayMeeting?.id,
          meetingTitle:
            activeMondayMeeting?.title ||
            activeApproved2027Slot?.title ||
            'Fortnightly Cooperative Meeting',
          meetLink: activePrimaryJoinLink,
          approvedMembers: filterCountedApprovedMembers(directory),
          actor: userAccount,
        });
      } else if (!alreadyHasBell && !isExcludedDuplicateMemberAccount(userAccount)) {
        void createInAppNotification({
          targetUid: userAccount.uid,
          targetRole: userAccount.role,
          senderUid: userAccount.uid,
          senderName: userAccount.displayName,
          category: 'compliance_alert',
          title: `9:10 PM EAT Meeting Starting Now — Ring Alert (${clockState.mondayIso})`,
          message: `It is 9:10 PM EAT! Tap to join meeting: ${activePrimaryJoinLink} — Register Present immediately to avoid the 9:15 PM cutoff fee. [ALLYMEMBER_ALARM_NOW=21:10_EAT | SOUND=COOP_BELL_2X]`,
          relatedEntityType: 'meeting_bell_910pm',
          relatedEntityId:
            activeConnectMondayMeeting?.meetingId || activeMondayMeeting?.id || clockState.mondayIso,
          dedupeKey: expectedBellDedupe,
        });
      }
    }

    try {
      const lastBell = window.localStorage.getItem('sa-last-910pm-sound-week');
      if (lastBell === clockState.mondayIso) return;
      window.localStorage.setItem('sa-last-910pm-sound-week', clockState.mondayIso);
      if (!meetBellMuted) {
        playMeetingBellChime({ variant: 'alarm_910pm', repeatCount: 2, muted: false });
      }
      if (alertsEnabled && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        const n = new Notification('Success Allies Meeting Starting Now (9:10 PM EAT)', {
          body: `Join meeting now: ${activePrimaryJoinLink}`,
          icon: '/success-allies-logo.jpg',
          tag: `sa-monday-meet-910-${clockState.mondayIso}`,
          requireInteraction: true,
        });
        n.onclick = () => {
          try {
            window.open(activePrimaryJoinLink, '_blank', 'noopener,noreferrer');
          } catch {
            // Ignore popup restriction
          }
        };
      }
    } catch {
      // Ignore storage/notification errors
    }
  }, [
    activeApproved2027Slot?.title,
    activeConnectMondayMeeting?.meetingId,
    activeMondayMeeting?.id,
    activeMondayMeeting?.title,
    activePrimaryJoinLink,
    alertsEnabled,
    clockState.isNineTenMeetStartWindow,
    clockState.mondayIso,
    clockState.secondsOfDay,
    directory,
    directoryLoaded,
    isActiveMeetingMonday,
    meetBellMuted,
    notifications,
    userAccount,
  ]);

  const role = userAccount.role;
  const isAdmin = role === 'admin';
  const canSecretary = ['secretary', 'admin'].includes(role);
  const canTreasurer = ['treasurer', 'assistant_treasurer', 'admin'].includes(role);
  const canChairperson = ['chairperson', 'admin'].includes(role);
  const isAnyOfficer = canSecretary || canTreasurer || canChairperson;

  const myAcknowledgedNoticeIds = useMemo(() => {
    const set = new Set<string>();
    for (const r of noticeReceipts) {
      if (r.uid === userAccount.uid && r.noticeId) {
        set.add(r.noticeId);
      }
    }
    return set;
  }, [noticeReceipts, userAccount.uid]);

  const activeNoticesForUser = useMemo(() => {
    return announcements.filter((a) => {
      const id = a.id || '';
      if (a.status === 'archived') return false;
      if (id && myAcknowledgedNoticeIds.has(id)) return false;
      if (isAnyOfficer) return true;
      if (a.recipientUids && a.recipientUids.length > 0) {
        return a.recipientUids.includes(userAccount.uid);
      }
      if (a.intendedAudience === 'officers_only') return false;
      if (a.intendedAudience === 'members_only') return userAccount.role === 'member';
      return true;
    });
  }, [announcements, isAnyOfficer, myAcknowledgedNoticeIds, userAccount.role, userAccount.uid]);

  // Officer client idempotent archival when all snapshotted recipients have acknowledged
  useEffect(() => {
    if (!isAnyOfficer || !isOnline || announcements.length === 0) return;
    const unattemptedReady = announcements.filter(
      (a) => a.id && a.status !== 'archived' && !archiveAttemptedRef.current.has(a.id)
    );
    if (unattemptedReady.length === 0) return;
    for (const a of unattemptedReady) {
      if (a.id && a.recipientUids && a.recipientUids.length > 0) {
        const readSet = new Set(
          noticeReceipts.filter((r) => r.noticeId === a.id).map((r) => r.uid)
        );
        if (a.recipientUids.every((uid) => readSet.has(uid))) {
          archiveAttemptedRef.current.add(a.id);
        }
      }
    }
    void archiveCompletedNoticesForOfficer({
      notices: unattemptedReady,
      receipts: noticeReceipts,
      actor: userAccount,
    });
  }, [announcements, isAnyOfficer, isOnline, noticeReceipts, userAccount]);

  useEffect(() => {
    if (pendingConnectMeetingId) {
      setConnectMeetingDeepLink(pendingConnectMeetingId);
      setActiveNav('connect');
    }
  }, [pendingConnectMeetingId]);

  const navItems: Array<{ key: PortalNavKey; label: string; icon: typeof Wallet; visible: boolean }> = [
    { key: 'member', label: 'My Member Account', icon: Wallet, visible: true },
    { key: 'connect', label: 'Success Allies Connect', icon: Video, visible: true },
    { key: 'secretary', label: 'Secretary Desk', icon: BookOpen, visible: canSecretary },
    { key: 'treasurer', label: 'Treasurer Finance', icon: Landmark, visible: canTreasurer },
    { key: 'chairperson', label: 'Chairperson Oversight', icon: ShieldCheck, visible: canChairperson },
    { key: 'knowledge', label: 'SAVA Knowledge (Admin)', icon: BookMarked, visible: isAdmin },
    {
      key: 'announcements',
      label:
        activeNoticesForUser.length > 0
          ? `Announcements & Calendar (${activeNoticesForUser.length})`
          : 'Announcements & Calendar',
      icon: Bell,
      visible: true,
    },
    { key: 'directory', label: 'Member Directory', icon: Users, visible: true },
    { key: 'loan_calc', label: 'Loan Calculator', icon: Calculator, visible: true },
    { key: 'profile', label: 'Profile & Security', icon: UserCheck, visible: true },
  ];

  const handleSavaNavigate = useCallback((target: SavaNavigationTarget) => {
    setActiveNav(target.nav);
    setMobileMenuOpen(false);
    if (target.nav === 'member' && target.subTab) {
      if (
        target.subTab === 'overview' ||
        target.subTab === 'statement' ||
        target.subTab === 'receipts' ||
        target.subTab === 'loans' ||
        target.subTab === 'minutes'
      ) {
        setMemberSubTab(target.subTab);
      }
    } else if (target.nav === 'secretary') {
      const tab =
        target.subTab === 'meetings'
          ? 'meetings'
          : target.subTab === 'dispatch'
            ? 'dispatch'
            : 'minutes';
      setSecFocusSubTab((prev) => ({ tab, tick: prev.tick + 1 }));
    } else if (target.nav === 'treasurer') {
      const validTabs = [
        'contribute',
        'members',
        'ledger',
        'loans',
        'reports',
        'alerts',
        'delivery_logs',
      ] as const;
      const tab = validTabs.includes(target.subTab as (typeof validTabs)[number])
        ? (target.subTab as (typeof validTabs)[number])
        : 'contribute';
      setTreasFocusSubTab((prev) => ({ tab, tick: prev.tick + 1 }));
    } else if (target.nav === 'chairperson') {
      const validTabs = [
        'approvals',
        'attendance',
        'minutes',
        'loans',
        'policy',
        'alerts',
        'audit',
        'treasurer_oversight',
        'secretary_oversight',
      ] as const;
      const tab = validTabs.includes(target.subTab as (typeof validTabs)[number])
        ? (target.subTab as (typeof validTabs)[number])
        : 'approvals';
      setChairFocusSubTab((prev) => ({ tab, tick: prev.tick + 1 }));
    }
  }, []);

  const unreadNotificationsCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const handleNotificationNavigate = useCallback(
    async (notif: InAppNotificationRecord) => {
      if (notif.id && !notif.read) {
        void markNotificationRead(notif.id);
      }
      setNotifOpen(false);
      if (notif.relatedEntityType === 'minutes') {
        if (canChairperson && notif.targetRole === 'chairperson') {
          handleSavaNavigate({ nav: 'chairperson', subTab: 'minutes', label: 'Review Minutes' });
          return;
        }
        if (canSecretary && (notif.targetRole === 'secretary' || notif.targetRole === 'admin')) {
          handleSavaNavigate({ nav: 'secretary', subTab: 'minutes', label: 'Minutes Studio' });
          return;
        }
        handleSavaNavigate({ nav: 'member', subTab: 'minutes', label: 'Approved Minutes' });
        return;
      }
      if (
        notif.relatedEntityType === 'meeting' ||
        notif.relatedEntityType === 'meeting_bell_910pm'
      ) {
        handleSavaNavigate({ nav: 'announcements', label: 'Announcements & Meetings' });
        return;
      }
      if (
        notif.category === 'compliance_alert' ||
        notif.relatedEntityType === 'contribution' ||
        notif.relatedEntityType === 'receipt'
      ) {
        handleSavaNavigate({ nav: 'member', subTab: 'overview', label: 'My Account' });
        return;
      }
      if (notif.category === 'fraud_alert') {
        if (canTreasurer) {
          handleSavaNavigate({ nav: 'treasurer', subTab: 'alerts', label: 'Alerts' });
        } else if (canChairperson) {
          handleSavaNavigate({ nav: 'chairperson', subTab: 'alerts', label: 'Alerts' });
        }
        return;
      }
      if (
        notif.category === 'loan_application' &&
        canTreasurer &&
        notif.senderUid !== userAccount.uid
      ) {
        handleSavaNavigate({ nav: 'treasurer', subTab: 'loans', label: 'Loans' });
        return;
      }
      if (notif.category === 'loan_review' && canChairperson) {
        handleSavaNavigate({ nav: 'chairperson', subTab: 'loans', label: 'Loans' });
        return;
      }
      if (notif.category === 'loan_overdue' && canTreasurer) {
        handleSavaNavigate({ nav: 'treasurer', subTab: 'loans', label: 'Loans' });
        return;
      }
      handleSavaNavigate({ nav: 'member', subTab: 'loans', label: 'My Loans' });
    },
    [canChairperson, canSecretary, canTreasurer, handleSavaNavigate, userAccount.uid]
  );

  const visibleNav = navItems.filter((n) => n.visible);

  const triggerPaySectionFocus = useCallback(() => {
    setActiveNav('member');
    setMemberSubTab('overview');
    setMobileMenuOpen(false);
    setPayTabHighlighted(true);
    setPayFocusTick((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!payTabHighlighted) return;
    const t = window.setTimeout(() => setPayTabHighlighted(false), 2600);
    return () => window.clearTimeout(t);
  }, [payTabHighlighted, payFocusTick]);

  const mobileBottomItems = [
    {
      key: 'home',
      label: 'Home',
      icon: Wallet,
      active: activeNav === 'member' && !payTabHighlighted,
      onClick: () => {
        setPayTabHighlighted(false);
        setActiveNav('member');
        setMemberSubTab('overview');
        setMobileMenuOpen(false);
      },
    },
    {
      key: 'pay',
      label: 'Pay',
      icon: CreditCard,
      active: activeNav === 'member' && payTabHighlighted,
      onClick: triggerPaySectionFocus,
    },
    {
      key: 'connect',
      label: 'Connect',
      icon: Video,
      active: activeNav === 'connect',
      onClick: () => {
        setActiveNav('connect');
        setMobileMenuOpen(false);
      },
    },
    {
      key: 'profile',
      label: 'Profile',
      icon: UserCheck,
      active: activeNav === 'profile',
      onClick: () => {
        setActiveNav('profile');
        setMobileMenuOpen(false);
      },
    },
  ];

  return (
    <div className="min-h-screen bg-[#FAFAF8] dark:bg-[#0F1A13] text-[#14231B] dark:text-[#EAF2EC] flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 bg-white dark:bg-[#18271D] border-r border-[#DCE5DC] dark:border-[#2A3D30] min-h-screen sticky top-0">
        <div className="h-16 px-5 border-b border-[#DCE5DC] dark:border-[#2A3D30] flex items-center gap-3">
          <BrandLogo size="sm" />
          <div className="min-w-0">
            <div className="font-display font-bold text-sm truncate">Success Allies</div>
            <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] truncate capitalize">
              {userAccount.role} · {userAccount.memberCode}
            </div>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveNav(item.key)}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 min-h-[42px] rounded-lg text-xs font-semibold text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#0E6B38] text-white'
                    : 'text-[#4B5E52] dark:text-[#9DB0A2] hover:bg-[#F3F6F3] dark:hover:bg-[#223528] hover:text-[#14231B] dark:hover:text-[#EAF2EC]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[#DCE5DC] dark:border-[#2A3D30] space-y-2.5">
          <button
            type="button"
            onClick={() => setActiveNav('profile')}
            className="w-full flex items-center gap-2.5 text-left p-1.5 -m-1.5 rounded-lg hover:bg-[#F3F6F3] dark:hover:bg-[#223528] transition-colors cursor-pointer"
            title="Open Profile & Security"
          >
            <MemberAvatar
              src={userAccount.profilePictureUrl}
              name={userAccount.displayName}
              size="sm"
            />
            <div className="text-xs min-w-0">
              <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC] truncate">
                {userAccount.displayName}
              </div>
              <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] truncate">
                {firebaseUser.email}
              </div>
            </div>
          </button>
          <button
            type="button"
            onClick={triggerPaySectionFocus}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer"
          >
            <CreditCard className="w-3.5 h-3.5 shrink-0" />
            Make a Payment
          </button>
          <button
            type="button"
            onClick={() => void exportUserManualPdf({ roleLabel: userAccount.role })}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:bg-[#F3F6F3] dark:hover:bg-[#223528] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            User Manual (PDF)
          </button>
          <button
            type="button"
            onClick={() => void (onExplicitSignOut ? onExplicitSignOut() : signOut(auth))}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold text-[#4B5E52] dark:text-[#9DB0A2] hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Header */}
        <header className="sticky top-0 z-20 h-14 sm:h-16 bg-white/95 dark:bg-[#18271D]/95 backdrop-blur-md border-b border-[#DCE5DC] dark:border-[#2A3D30] px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              aria-label="Toggle navigation menu"
              className="lg:hidden p-2 min-h-[40px] min-w-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] flex items-center justify-center cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
            <div className="text-xs sm:text-sm text-[#4B5E52] dark:text-[#9DB0A2] truncate">
              Success Allies <span aria-hidden="true">/</span>{' '}
              <strong className="text-[#14231B] dark:text-[#EAF2EC]">
                {visibleNav.find((n) => n.key === activeNav)?.label}
              </strong>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 text-xs relative">
            <span className="hidden sm:inline text-[#4B5E52] dark:text-[#9DB0A2] capitalize">
              {userAccount.role} View · Africa/Nairobi
            </span>
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={() => setActiveNav('profile')}
              aria-label="Open Profile & Security"
              title="Profile & Security"
              className="inline-flex items-center gap-2 pl-1 pr-2 sm:pr-2.5 py-1 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] hover:bg-[#F3F6F3] dark:hover:bg-[#223528] transition-colors cursor-pointer"
            >
              <MemberAvatar
                src={userAccount.profilePictureUrl}
                name={userAccount.displayName}
                size="sm"
                className="!w-7 !h-7 !text-[11px]"
              />
              <span className="hidden md:inline font-semibold text-[#14231B] dark:text-[#EAF2EC] max-w-[120px] truncate">
                {userAccount.displayName.split(/\s+/)[0] || userAccount.displayName}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setNotifOpen((prev) => !prev)}
              aria-label={`Notifications (${unreadNotificationsCount} unread)`}
              className="relative p-2 min-h-[38px] min-w-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] flex items-center justify-center text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#14231B] dark:hover:text-[#EAF2EC] cursor-pointer"
            >
              <Bell className="w-4 h-4" />
              {unreadNotificationsCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 rounded-full bg-[#C88A14] text-white text-[10px] font-bold flex items-center justify-center font-mono-num">
                  {unreadNotificationsCount > 9 ? '9+' : unreadNotificationsCount}
                </span>
              )}
            </button>

            {notifOpen && (
              <div
                role="dialog"
                aria-label="In-app notifications"
                className="absolute right-0 top-12 w-[calc(100vw-2rem)] sm:w-96 max-h-[420px] bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl shadow-xl z-50 flex flex-col overflow-hidden"
              >
                <div className="px-4 py-3 border-b border-[#DCE5DC] dark:border-[#2A3D30] flex items-center justify-between gap-2 bg-[#FAFAF8] dark:bg-[#132018]">
                  <span className="font-display font-bold text-xs text-[#14231B] dark:text-[#EAF2EC]">
                    Portal Notifications ({unreadNotificationsCount} unread)
                  </span>
                  <button
                    type="button"
                    onClick={() => setNotifOpen(false)}
                    aria-label="Close notifications"
                    className="p-1 text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#14231B] cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                  {notifications.length === 0 ? (
                    <div className="p-5 text-center text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                      No in-app notifications yet. Loan updates, due reminders, and clearance alerts appear here.
                    </div>
                  ) : (
                    notifications.slice(0, 20).map((n) => {
                      const connectMeetingIdInNotif =
                        extractConnectMeetingIdFromText(n.message) ||
                        (n.relatedEntityType === 'connect_meeting' && n.relatedEntityId
                          ? n.relatedEntityId
                          : null);
                      const hasConnectFallbackUrl =
                        !connectMeetingIdInNotif &&
                        /https?:\/\/[^\s)]*\/\?connect=1\b/i.test(n.message || '');
                      const meetUrlInNotif = extractGoogleMeetUrlFromText(n.message);
                      return (
                        <div
                          key={n.id}
                          className={`p-3.5 space-y-1.5 text-xs ${
                            n.read
                              ? 'bg-white dark:bg-[#18271D]'
                              : 'bg-emerald-50/70 dark:bg-emerald-950/30'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                              {n.title}
                            </span>
                            {!n.read && (
                              <span className="text-[10px] font-bold text-[#0E6B38] dark:text-[#6EE7A0] shrink-0">
                                NEW
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
                            {n.message}
                          </p>
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px]">
                            <div className="flex flex-wrap items-center gap-2">
                              {(connectMeetingIdInNotif || hasConnectFallbackUrl) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (n.id && !n.read) void markNotificationRead(n.id);
                                    if (connectMeetingIdInNotif) {
                                      setConnectMeetingDeepLink(connectMeetingIdInNotif);
                                    }
                                    setActiveNav('connect');
                                    setNotifOpen(false);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#0E6B38] text-white font-semibold hover:bg-[#0B572D] cursor-pointer"
                                >
                                  <Video className="w-3 h-3" />
                                  Join Meeting Room
                                </button>
                              )}
                              {meetUrlInNotif && (
                                <a
                                  href={meetUrlInNotif}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={() => {
                                    if (n.id && !n.read) void markNotificationRead(n.id);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#0E6B38] text-[#0E6B38] dark:text-[#6EE7A0] font-semibold hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
                                >
                                  <Video className="w-3 h-3" />
                                  Join Google Meet
                                </a>
                              )}
                              <button
                                type="button"
                                onClick={() => void handleNotificationNavigate(n)}
                                className="font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:underline cursor-pointer"
                              >
                                Open Workspace →
                              </button>
                            </div>
                            {!n.read && n.id && (
                              <button
                                type="button"
                                onClick={() => void markNotificationRead(n.id!)}
                                className="text-[#4B5E52] dark:text-[#9DB0A2] hover:underline cursor-pointer"
                              >
                                Mark Read
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={onToggleDarkMode}
              aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              className="p-2 min-h-[38px] min-w-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] flex items-center justify-center text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#14231B] dark:hover:text-[#EAF2EC] cursor-pointer"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => void (onExplicitSignOut ? onExplicitSignOut() : signOut(auth))}
              className="lg:hidden px-3 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </header>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="lg:hidden bg-white dark:bg-[#18271D] border-b border-[#DCE5DC] dark:border-[#2A3D30] p-3 space-y-1">
            {visibleNav.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    setActiveNav(item.key);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 min-h-[44px] rounded-lg text-xs font-semibold text-left cursor-pointer ${
                    activeNav === item.key ? 'bg-[#0E6B38] text-white' : 'text-[#14231B] dark:text-[#EAF2EC]'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={triggerPaySectionFocus}
              className="w-full flex items-center gap-2.5 px-3 py-2.5 min-h-[44px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold text-left cursor-pointer mt-2"
            >
              <CreditCard className="w-4 h-4 shrink-0" />
              <span>Make a Payment</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                void exportUserManualPdf({ roleLabel: userAccount.role });
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold text-left text-[#0E6B38] dark:text-[#6EE7A0] cursor-pointer mt-2"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>Download User Manual (PDF)</span>
            </button>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 pb-24 lg:pb-8 max-w-6xl w-full mx-auto space-y-6">
          {isActiveMeetingMonday &&
            clockState.isEightTenAmWindow &&
            !clockState.isNinePmMeetWindow && (
              <div
                role="status"
                className="portal-card px-4 py-3.5 flex flex-col gap-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <Clock className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0] shrink-0 mt-1" />
                    <div className="text-xs space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusIndicator tone="emerald" label="Meeting Today" />
                        <span className="text-[#4B5E52] dark:text-[#9DB0A2] font-mono-num">
                          {formatPortalDateTimeEat(clockState.mondayIso, '9:10 PM EAT')}
                        </span>
                      </div>
                      <div className="font-display font-semibold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                        {activeMondayMeeting?.title ||
                          activeApproved2027Slot?.title ||
                          'Fortnightly Cooperative Meeting'}
                      </div>
                      {(activeMondayMeeting?.agenda || activeApproved2027Slot?.defaultAgenda) && (
                        <p className="text-[#4B5E52] dark:text-[#9DB0A2] whitespace-pre-line leading-relaxed">
                          {activeMondayMeeting?.agenda || activeApproved2027Slot?.defaultAgenda}
                        </p>
                      )}
                      {activePrimaryJoinLink && (
                        <p className="text-[11px] font-mono-num text-[#0E6B38] dark:text-[#6EE7A0] break-all">
                          Meeting Link: {activePrimaryJoinLink}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {activeConnectMondayMeeting ? (
                      <button
                        type="button"
                        onClick={() => {
                          setConnectMeetingDeepLink(activeConnectMondayMeeting.meetingId);
                          setActiveNav('connect');
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        <Video className="w-3.5 h-3.5" />
                        Open Connect Room
                      </button>
                    ) : activePrimaryJoinLink ? (
                      <a
                        href={activePrimaryJoinLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold whitespace-nowrap"
                      >
                        <Video className="w-3.5 h-3.5" />
                        Meeting Link
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    ) : null}
                    {activePrimaryJoinLink && (
                      <a
                        href={buildAllyMemberMeetAlertUri({
                          mondayIso: clockState.mondayIso,
                          meetLink: activePrimaryJoinLink,
                          meetingTitle:
                            activeMondayMeeting?.title || activeApproved2027Slot?.title,
                          agendaSummary:
                            activeMondayMeeting?.agenda ||
                            activeApproved2027Slot?.defaultAgenda,
                          stage: 'prep_9pm',
                          noticeWave: '08:10_EAT',
                        })}
                        className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-[#0E6B38] dark:border-[#6EE7A0] text-[#0E6B38] dark:text-[#6EE7A0] text-xs font-semibold hover:bg-white/60 dark:hover:bg-[#1E3125] whitespace-nowrap"
                      >
                        <Smartphone className="w-3.5 h-3.5" />
                        Open in AllyMember
                      </a>
                    )}
                  </div>
                </div>
              </div>
            )}

          {isActiveMeetingMonday &&
            clockState.isNinePmMeetWindow &&
            !activePrimaryJoinLink &&
            ['chairperson', 'secretary', 'admin'].includes(userAccount.role) && (
              <div
                role="status"
                className="rounded-xl border border-amber-400 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-start gap-3">
                  <Video className="w-5 h-5 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
                  <div className="text-xs space-y-0.5">
                    <div className="font-semibold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                      Monday 9:00 PM EAT — Generate Meeting Link ({clockState.mondayIso})
                    </div>
                    <p className="text-[#4B5E52] dark:text-[#9DB0A2]">
                      Open Success Allies Connect to create tonight&apos;s room, or create a Google Meet backup link in Secretary / Chairperson Settings for the 9:10 PM EAT meeting.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setActiveNav('connect')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Video className="w-3.5 h-3.5" />
                    Open Connect
                  </button>
                  <a
                    href="https://meet.google.com/new"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-[#0E6B38] dark:border-[#6EE7A0] text-[#0E6B38] dark:text-[#6EE7A0] text-xs font-semibold whitespace-nowrap"
                  >
                    <Video className="w-3.5 h-3.5" />
                    Google Meet
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>
            )}

          {isActiveMeetingMonday && clockState.isNinePmMeetWindow && activePrimaryJoinLink && (
            <div
              role="status"
              className="portal-card-elevated px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-3">
                <Video className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0] shrink-0 mt-1" />
                <div className="text-xs space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusIndicator
                      tone={clockState.isNineTenMeetStartWindow ? 'emerald' : 'amber'}
                      label={
                        clockState.isNineTenMeetStartWindow
                          ? 'Starting Now'
                          : clockState.isFiveMinutesToNineTenWindow
                            ? '5-Minute Final Call'
                            : 'Meeting Window Open'
                      }
                    />
                    <span className="text-[#4B5E52] dark:text-[#9DB0A2] font-mono-num">
                      {formatPortalDateTimeEat(clockState.mondayIso, '9:10 PM EAT')}
                    </span>
                  </div>
                  <div className="font-display font-semibold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                    {activeMondayMeeting?.title ||
                      activeApproved2027Slot?.title ||
                      'Fortnightly Cooperative Meeting'}
                  </div>
                  <p className="text-[#4B5E52] dark:text-[#9DB0A2]">
                    {clockState.isNineTenMeetStartWindow
                      ? 'AllyMember & Allies Dispatch alerts active. Join now and verify attendance.'
                      : '8:10 AM & 9:00 PM EAT notices + Allies Dispatch SMS sent. Join & register Present before 9:10 PM EAT.'}
                  </p>
                  {(activeMondayMeeting?.agenda || activeApproved2027Slot?.defaultAgenda) && (
                    <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] line-clamp-3 whitespace-pre-line">
                      {activeMondayMeeting?.agenda || activeApproved2027Slot?.defaultAgenda}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {activeConnectMondayMeeting ? (
                  <button
                    type="button"
                    onClick={() => {
                      setConnectMeetingDeepLink(activeConnectMondayMeeting.meetingId);
                      setActiveNav('connect');
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Video className="w-3.5 h-3.5" />
                    Join Connect Room
                  </button>
                ) : (
                  <a
                    href={activePrimaryJoinLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold whitespace-nowrap"
                  >
                    <Video className="w-3.5 h-3.5" />
                    Join Meeting
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                {activeMondayMeetLink && activeConnectMondayMeeting && (
                  <a
                    href={activeMondayMeetLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white/80 dark:bg-[#18271D] text-[#14231B] dark:text-[#EAF2EC] text-xs font-semibold whitespace-nowrap"
                  >
                    Google Meet
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                <a
                  href={buildAllyMemberMeetAlertUri({
                    mondayIso: clockState.mondayIso,
                    meetLink: activePrimaryJoinLink,
                    meetingTitle:
                      activeMondayMeeting?.title || activeApproved2027Slot?.title,
                    agendaSummary:
                      activeMondayMeeting?.agenda || activeApproved2027Slot?.defaultAgenda,
                    stage: clockState.isNineTenMeetStartWindow ? 'alarm_910pm' : 'prep_9pm',
                    noticeWave: clockState.isNineTenMeetStartWindow ? '21:10_EAT' : '21:00_EAT',
                  })}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-[#0E6B38] dark:border-[#6EE7A0] text-[#0E6B38] dark:text-[#6EE7A0] text-xs font-semibold hover:bg-white/60 dark:hover:bg-[#1E3125] whitespace-nowrap"
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  Open in AllyMember
                </a>
                {['chairperson', 'secretary', 'admin'].includes(userAccount.role) && (
                  <a
                    href={getWhatsAppShareUrl(
                      buildMondayMeetWhatsAppText({
                        mondayIso: clockState.mondayIso,
                        meetingTitle:
                          activeMondayMeeting?.title ||
                          activeApproved2027Slot?.title ||
                          'Fortnightly Cooperative Meeting',
                        meetLink: activePrimaryJoinLink,
                        agendaSummary:
                          activeMondayMeeting?.agenda ||
                          activeApproved2027Slot?.defaultAgenda,
                        latePenaltyKes: effectiveGroupConfig.latePenaltyKes,
                        absencePenaltyKes: effectiveGroupConfig.absencePenaltyKes,
                      })
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg bg-[#1B8A5A] hover:bg-[#157249] text-white text-xs font-semibold whitespace-nowrap"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    Share to WhatsApp
                  </a>
                )}
                <button
                  type="button"
                  onClick={() =>
                    playMeetingBellChime({ variant: 'alarm_910pm', repeatCount: 2, muted: false })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white/80 dark:bg-[#18271D] text-[#14231B] dark:text-[#EAF2EC] text-xs font-semibold hover:bg-white dark:hover:bg-[#1E3125] whitespace-nowrap cursor-pointer"
                >
                  <Volume2 className="w-3.5 h-3.5 text-[#0E6B38] dark:text-[#6EE7A0]" />
                  Test 9:10 PM Bell
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const nextMuted = !meetBellMuted;
                    setMeetBellMuted(nextMuted);
                    try {
                      window.localStorage.setItem('sa-meet-sound-muted', String(nextMuted));
                    } catch {
                      // Ignore storage error
                    }
                  }}
                  aria-label={meetBellMuted ? 'Unmute 9:10 PM meeting bell' : 'Mute 9:10 PM meeting bell'}
                  className="inline-flex items-center gap-1 px-2.5 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white/80 dark:bg-[#18271D] text-[#4B5E52] dark:text-[#9DB0A2] text-xs font-semibold hover:text-[#14231B] dark:hover:text-[#EAF2EC] cursor-pointer"
                >
                  {meetBellMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                  {meetBellMuted ? 'Bell Muted' : 'Bell On'}
                </button>
                {canSecretary && (
                  <a
                    href={OFFICIAL_WHATSAPP_GROUP_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => {
                      const text = buildMondayMeetWhatsAppText({
                        mondayIso: clockState.mondayIso,
                        meetingTitle: activeMondayMeeting?.title,
                        meetLink: activeMondayMeetLink,
                        portalUrl:
                          typeof window !== 'undefined'
                            ? window.location.origin
                            : 'https://success-allies-2026-za.web.app',
                        latePenaltyKes: effectiveGroupConfig.latePenaltyKes,
                        absencePenaltyKes: effectiveGroupConfig.absencePenaltyKes,
                      });
                      void navigator.clipboard?.writeText(text).catch(() => {});
                      setMeetNoticeCopied(true);
                      window.setTimeout(() => setMeetNoticeCopied(false), 3000);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-[#0E6B38] dark:border-[#6EE7A0] text-[#0E6B38] dark:text-[#6EE7A0] text-xs font-semibold hover:bg-white/60 dark:hover:bg-[#1E3125] whitespace-nowrap"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {meetNoticeCopied ? 'Copied Notice! WhatsApp Opened' : 'Copy & Open WhatsApp Group'}
                  </a>
                )}
              </div>
            </div>
          )}

          {isActiveMeetingMonday &&
            clockState.isMonday &&
            clockState.isoDate >= '2027-01-04' &&
            !myCurrentAttendance &&
            bannerDismissedWeek !== clockState.mondayIso && (
              <div
                role="status"
                className={`rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  clockState.phase === 'open_on_time'
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-[#14231B] dark:text-[#EAF2EC]'
                    : clockState.phase === 'late_window' || clockState.phase === 'past_cutoff'
                      ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-[#14231B] dark:text-[#EAF2EC]'
                      : 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-[#14231B] dark:text-[#EAF2EC]'
                }`}
              >
                <div className="flex items-start gap-3">
                  {clockState.phase === 'late_window' || clockState.phase === 'past_cutoff' ? (
                    <AlertTriangle className="w-5 h-5 text-[#A56D0A] dark:text-[#FBBF24] shrink-0 mt-0.5" />
                  ) : (
                    <Clock className="w-5 h-5 text-[#0E6B38] dark:text-[#6EE7A0] shrink-0 mt-0.5" />
                  )}
                  <div className="text-xs space-y-0.5">
                    <div className="font-semibold text-sm">
                      {clockState.phase === 'open_on_time'
                        ? 'Fortnightly Monday Meeting — Check In Before 9:10 PM EAT'
                        : clockState.phase === 'late_window'
                          ? 'Late Check-In Window (9:10 PM – 9:15 PM EAT)'
                          : clockState.phase === 'past_cutoff'
                            ? 'Past 9:15 PM EAT Cutoff'
                            : 'Fortnightly Monday Meeting Day — Check In or Submit Apology'}
                    </div>
                    <p className="text-[#4B5E52] dark:text-[#9DB0A2]">
                      {clockState.countdownLabel} Current time:{' '}
                      <strong className="font-mono-num text-[#14231B] dark:text-[#EAF2EC]">
                        {clockState.timeFormatted}
                      </strong>
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {activeMondayMeetLink && (
                    <a
                      href={activeMondayMeetLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-[#0E6B38] dark:border-[#6EE7A0] text-[#0E6B38] dark:text-[#6EE7A0] text-xs font-semibold hover:bg-white/60 dark:hover:bg-[#1E3125] whitespace-nowrap"
                    >
                      <Video className="w-3.5 h-3.5" />
                      Join Meet
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setActiveNav('member');
                      setMemberSubTab('overview');
                    }}
                    className="px-4 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Go to Check-In
                  </button>
                  <button
                    type="button"
                    onClick={() => setBannerDismissedWeek(clockState.mondayIso)}
                    aria-label="Dismiss meeting reminder banner"
                    className="p-2 min-h-[40px] min-w-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#14231B] cursor-pointer flex items-center justify-center"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

          {canChairperson && pendingChairAttendanceCount > 0 && (
            <div
              role="status"
              className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-4 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="space-y-0.5 text-[#14231B] dark:text-[#EAF2EC]">
                <div className="font-semibold flex items-center gap-2 text-[#A56D0A] dark:text-[#FBBF24]">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>
                    Chairperson Verification Needed: {pendingChairAttendanceCount} Attendance / Penalty Record(s)
                  </span>
                </div>
                <p className="text-[#4B5E52] dark:text-[#9DB0A2]">
                  Confirm whether members who checked in on the portal actually attended the meeting,
                  and verify whether to accept or waive proposed late/absence penalty fees.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setActiveNav('chairperson');
                  setFocusChairAttendanceTick((t) => t + 1);
                }}
                className="px-4 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold shrink-0 cursor-pointer"
              >
                Verify &amp; Confirm
              </button>
            </div>
          )}

          {rulesSyncWarning && (
            <div
              role="status"
              className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3.5 text-xs flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                <AlertTriangle className="w-4 h-4 text-[#A56D0A] dark:text-[#FBBF24] shrink-0" />
                <span>{rulesSyncWarning}</span>
              </div>
              <button
                type="button"
                onClick={() => setRulesSyncWarning('')}
                className="text-[#4B5E52] dark:text-[#9DB0A2] hover:underline shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {sharedRoleNotice && (
            <div
              role="status"
              className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3.5 text-xs flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                <AlertTriangle className="w-4 h-4 text-[#A56D0A] dark:text-[#FBBF24] shrink-0" />
                <span>{sharedRoleNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => setSharedRoleNotice('')}
                className="text-[#4B5E52] dark:text-[#9DB0A2] hover:underline shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {activeNoticesForUser.length > 0 &&
            !noticeBannerDismissed &&
            activeNav !== 'announcements' && (
              <div
                role="status"
                className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-3.5 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-center gap-2.5 text-[#14231B] dark:text-[#EAF2EC]">
                  <Bell className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0] shrink-0" />
                  <span>
                    <strong>
                      {activeNoticesForUser.length} Active Group Notice
                      {activeNoticesForUser.length === 1 ? '' : 's'}
                    </strong>{' '}
                    ({activeNoticesForUser[0].title}). Open Announcements to view &amp; clear.
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setActiveNav('announcements')}
                    className="px-3.5 py-1.5 min-h-[36px] rounded-lg bg-[#0E6B38] text-white font-semibold hover:bg-[#0B572D] cursor-pointer"
                  >
                    View &amp; Acknowledge
                  </button>
                  <button
                    type="button"
                    onClick={() => setNoticeBannerDismissed(true)}
                    className="px-2.5 py-1.5 min-h-[36px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2] cursor-pointer"
                  >
                    Later
                  </button>
                </div>
              </div>
            )}

          {cutoffBannerNotice && (
            <div
              role="status"
              className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] p-3.5 text-xs flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                <CheckCircle2 className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0] shrink-0" />
                <span>{cutoffBannerNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => setCutoffBannerNotice('')}
                className="text-[#4B5E52] dark:text-[#9DB0A2] hover:underline shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {userAccount.status === 'approved' && userAccount.role !== 'pending' && (
            <CompanionAppPrompt userRole={userAccount.role} />
          )}

          <Suspense fallback={<WorkspaceLoadingFallback />}>
            {activeNav === 'member' && (
              <MemberWorkspace
                currentUser={userAccount}
                groupConfig={effectiveGroupConfig}
                contributions={contributions}
                transactions={transactions}
                receipts={receipts}
                loans={loans}
                repayments={repayments}
                clearanceCertificates={clearanceCertificates}
                directory={directory}
                approvedMinutes={minutes.filter(
                  (m) => m.status === 'approved' || m.status === 'archived'
                )}
                meetings={meetings}
                announcements={announcements}
                attendanceRecords={attendanceRecords}
                officialContacts={effectiveOfficialContacts}
                paymentConfig={paymentConfig}
                paymentRequests={paymentRequests}
                standardPaymentRequests={standardPaymentRequests}
                meetingResponses={meetingResponses}
                clockState={clockState}
                alertsEnabled={alertsEnabled}
                onToggleAlerts={handleToggleAlerts}
                activeSubTab={memberSubTab}
                onChangeSubTab={setMemberSubTab}
                onOpenProfile={() => setActiveNav('profile')}
                onOpenLoanCalculator={() => setActiveNav('loan_calc')}
                reversalRequests={reversalRequests}
                disbursementItems={disbursementItems}
                memberPhone={memberPhonesByUid[userAccount.uid] || ''}
                payFocusTick={payFocusTick}
              />
            )}

            {activeNav === 'connect' && (
              <ConnectWorkspace
                currentUser={userAccount}
                directory={directory}
                governanceMeetings={meetings}
                governanceMinutes={minutes}
                attendanceRecords={attendanceRecords}
                meetingResponses={meetingResponses}
                initialMeetingId={connectMeetingDeepLink}
                onClearInitialMeetingId={() => {
                  setConnectMeetingDeepLink(null);
                  onClearPendingConnectMeetingId?.();
                }}
              />
            )}

            {activeNav === 'secretary' && canSecretary && (
              <SecretaryWorkspace
                currentUser={userAccount}
                groupConfig={effectiveGroupConfig}
                directory={directory}
                allUsers={allUsers}
                membershipApplications={
                  canChairperson ? membershipApplications : dispatchApplications
                }
                contributions={canTreasurer ? contributions : dispatchContributions}
                loans={canTreasurer ? loans : dispatchLoans}
                meetings={meetings}
                minutes={minutes}
                attendanceRecords={attendanceRecords}
                meetingResponses={meetingResponses}
                smsDispatchLogs={smsDispatchLogs}
                clockState={clockState}
                focusSubTab={secFocusSubTab}
                reversalRequests={reversalRequests}
                treasuryCommands={treasuryCommands}
                storedAgendas={storedAgendas}
              />
            )}

            {activeNav === 'treasurer' && canTreasurer && (
              <TreasurerWorkspace
                currentUser={userAccount}
                allUsers={allUsers}
                groupConfig={effectiveGroupConfig}
                directory={directory}
                contributions={contributions}
                transactions={transactions}
                receipts={receipts}
                loans={loans}
                repayments={repayments}
                minutes={minutes}
                attendanceRecords={attendanceRecords}
                clearanceCertificates={clearanceCertificates}
                fraudAlerts={fraudAlerts}
                paymentRequests={paymentRequests}
                standardPaymentRequests={standardPaymentRequests}
                treasurerSubmissions={treasurerSubmissions}
                notificationDeliveryLogs={notificationDeliveryLogs}
                memberPhonesByUid={memberPhonesByUid}
                autoReconcileErrors={autoReconcileErrors}
                officialContacts={effectiveOfficialContacts}
                paymentConfig={paymentConfig}
                focusSubTab={treasFocusSubTab}
                pendingSharedMpesaText={pendingSharedMpesaText}
                onClearSharedMpesaText={onClearSharedMpesaText}
                initialVerifyReceiptQuery={verifyReceiptQuery}
                isOnline={isOnline}
                treasuryAccounts={treasuryAccounts}
                treasuryCommands={treasuryCommands}
                reversalRequests={reversalRequests}
                disbursementBatches={disbursementBatches}
                disbursementItems={disbursementItems}
                reconciliationSnapshots={reconciliationSnapshots}
              />
            )}

            {activeNav === 'chairperson' && canChairperson && (
              <ChairpersonWorkspace
                currentUser={userAccount}
                allUsers={allUsers}
                directory={directory}
                minutes={minutes}
                contributions={contributions}
                loans={loans}
                transactions={transactions}
                repayments={repayments}
                clearanceCertificates={clearanceCertificates}
                fraudAlerts={fraudAlerts}
                membershipApplications={membershipApplications}
                paymentRequests={paymentRequests}
                treasurerSubmissions={treasurerSubmissions}
                isOnline={isOnline}
                groupConfig={effectiveGroupConfig}
                auditLogs={auditLogs}
                attendanceRecords={attendanceRecords}
                meetingResponses={meetingResponses}
                meetings={meetings}
                clockState={clockState}
                officialContacts={effectiveOfficialContacts}
                focusAttendanceTick={focusChairAttendanceTick}
                focusSubTab={chairFocusSubTab}
                reversalRequests={reversalRequests}
                treasuryCommands={treasuryCommands}
              />
            )}

            {activeNav === 'knowledge' && isAdmin && (
              <SavaKnowledgeManager currentUser={userAccount} />
            )}

            {activeNav === 'announcements' && (
              <AnnouncementsAndCalendarView
                currentUser={userAccount}
                announcements={announcements}
                meetings={meetings}
                groupConfig={effectiveGroupConfig}
                directory={directory}
                noticeReceipts={noticeReceipts}
                onAcknowledgeNotice={(notice) =>
                  acknowledgeNoticeRead({ notice, actor: userAccount })
                }
                onArchiveNotice={(noticeId) =>
                  archiveNoticeManually({ noticeId, actor: userAccount })
                }
                isOnline={isOnline}
              />
            )}

            {activeNav === 'directory' && (
              <MemberDirectoryView directory={directory} currentUser={userAccount} />
            )}

            {activeNav === 'loan_calc' && (
              <LoanCalculatorTool
                groupConfig={effectiveGroupConfig}
                memberSavingsKes={
                  computeMemberFinancialSummary(
                    userAccount.uid,
                    transactions,
                    contributions,
                    loans,
                    repayments,
                    attendanceRecords
                  ).individualSavingsBalanceKes
                }
                defaultStartDate={clockState.isoDate}
                onOpenLoansTab={() => {
                  setMemberSubTab('loans');
                  setActiveNav('member');
                }}
              />
            )}

            {activeNav === 'sava' && (
              <Suspense fallback={null}>
                <SavaChatbot
                  userAccount={userAccount}
                  allUsers={allUsers}
                  directory={directory}
                  groupConfig={effectiveGroupConfig}
                  meetings={meetings}
                  minutes={minutes}
                  contributions={contributions}
                  transactions={transactions}
                  receipts={receipts}
                  loans={loans}
                  repayments={repayments}
                  announcements={announcements}
                  attendanceRecords={attendanceRecords}
                  auditLogs={auditLogs}
                  clockState={clockState}
                  officialContacts={effectiveOfficialContacts}
                  paymentConfig={paymentConfig}
                  approvedKbChunks={approvedKbChunks}
                  fraudAlerts={fraudAlerts}
                  clearanceCertificates={clearanceCertificates}
                  notifications={notifications}
                  noticeReceipts={noticeReceipts}
                  meetingResponses={meetingResponses}
                  paymentRequests={paymentRequests}
                  standardPaymentRequests={standardPaymentRequests}
                  treasurerSubmissions={treasurerSubmissions}
                  onNavigate={handleSavaNavigate}
                  defaultOpen={true}
                  embedded={true}
                  onCloseRequest={() => setActiveNav('member')}
                />
              </Suspense>
            )}

            {activeNav === 'profile' && (
              <ProfileSettingsView
                currentUser={userAccount}
                onProfileUpdated={onRefreshUserDoc}
              />
            )}
          </Suspense>
        </main>

        {/* Mobile Sticky Bottom Navigation (Home · Pay · Connect · Profile) */}
        <nav
          aria-label="Mobile quick navigation"
          className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 dark:bg-[#18271D]/95 backdrop-blur-md border-t border-[#DCE5DC] dark:border-[#2A3D30] pb-[env(safe-area-inset-bottom,0px)]"
        >
          <div className="grid grid-cols-4 items-center h-15">
            {mobileBottomItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={item.onClick}
                  className={`relative flex flex-col items-center justify-center min-h-[48px] px-1 text-[11px] font-semibold tracking-tight transition-colors cursor-pointer ${
                    item.active
                      ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                      : 'text-[#4B5E52] dark:text-[#9DB0A2]'
                  }`}
                >
                  {item.active && (
                    <span
                      aria-hidden="true"
                      className="absolute top-0 left-4 right-4 h-0.5 rounded-full bg-[#0E6B38] dark:bg-[#6EE7A0]"
                    />
                  )}
                  <Icon className="w-[18px] h-[18px] mb-0.5 shrink-0" />
                  <span className="truncate max-w-[68px]">{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>

      {/* Private Authenticated-Only SAVA Floating Trigger (opens full Ask SAVA tab) */}
      {userAccount.status === 'approved' && userAccount.role !== 'pending' && activeNav !== 'sava' && (
        <Suspense fallback={null}>
          <SavaChatbot
            userAccount={userAccount}
            allUsers={allUsers}
            directory={directory}
            groupConfig={effectiveGroupConfig}
            meetings={meetings}
            minutes={minutes}
            contributions={contributions}
            transactions={transactions}
            receipts={receipts}
            loans={loans}
            repayments={repayments}
            announcements={announcements}
            attendanceRecords={attendanceRecords}
            auditLogs={auditLogs}
            clockState={clockState}
            officialContacts={effectiveOfficialContacts}
            paymentConfig={paymentConfig}
            approvedKbChunks={approvedKbChunks}
            fraudAlerts={fraudAlerts}
            clearanceCertificates={clearanceCertificates}
            notifications={notifications}
            noticeReceipts={noticeReceipts}
            meetingResponses={meetingResponses}
            paymentRequests={paymentRequests}
            standardPaymentRequests={standardPaymentRequests}
            treasurerSubmissions={treasurerSubmissions}
            onNavigate={handleSavaNavigate}
            defaultOpen={false}
            onOpenFullTab={() => setActiveNav('sava')}
          />
        </Suspense>
      )}
    </div>
  );
}
