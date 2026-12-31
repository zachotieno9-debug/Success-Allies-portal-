import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { filterCountedApprovedMembers } from '../lib/memberVisibility';
import { GoogleGenAI, ThinkingLevel, type Content } from '@google/genai';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileCheck2,
  FileText,
  ImagePlus,
  Loader2,
  Mail,
  MessageSquare,
  Mic,
  MicOff,
  Phone,
  RotateCcw,
  Send,
  Share2,
  Smartphone,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Users,
  X,
} from 'lucide-react';
import type {
  AnnouncementRecord,
  AttendanceCheckInRecord,
  AuditLogRecord,
  ContributionRecord,
  DigitalReceipt,
  DirectoryMember,
  FraudAlertRecord,
  FundCategory,
  GroupConfig,
  InAppNotificationRecord,
  KbChunkRecord,
  LedgerTransaction,
  LoanClearanceCertificateRecord,
  LoanRecord,
  MeetingRecord,
  MeetingResponseRecord,
  MinutesRecord,
  NoticeReceiptRecord,
  OfficialContactsSupportDoc,
  PaymentCategory,
  PaymentConfigRecord,
  PaymentRequestRecord,
  PaymentSimSlot,
  RepaymentRecord,
  StandardPaymentRequestRecord,
  TransactionDirection,
  TransactionType,
  TreasurerSubmissionRecord,
  UserAccount,
  UserRole,
} from '../types/portal';
import {
  buildResolvedSupportContacts,
  detectSavaPdfExportIntent,
  getSuggestedQuestionsForRole,
  resolveOfficialTreasurerPhone,
  SAVA_AVATAR_URL,
  SAVA_IDENTITY,
  stripInternalAiBranding,
  type OfficialContactInfo,
} from '../lib/savaDirectory';
import {
  resolveOfficialContactsForKey,
  submitSavaFeedback,
  type SavaPersonalSummaryPayload,
} from '../lib/savaClient';
import {
  buildTreasurerWeeklyStandingsDraft,
  runLocalSavaEngine,
  type SavaMinutesDraftPayload,
  type SavaNavigationTarget,
  type SavaWorkflowTrigger,
  type TreasurerStandingsDraftPayload,
} from '../lib/savaLocalEngine';
import {
  assessMemberLoanCapacity,
  calculateContributionSplit,
  computeGroupFinancialReport,
  computeMemberFinancialSummary,
  computeWeeklyContributionStatus,
  formatKes,
  getTodayNairobiIso,
  getWhatsAppShareUrl,
  parseMpesaSms,
} from '../lib/accounting';
import {
  getExpectedPenaltyForPhase,
  getNormalizedChairDecision,
  type MondayAttendancePhase,
  type NairobiClockState,
} from '../lib/attendanceSchedule';
import {
  deriveAttendanceRosterForDate,
  formatFormalMinutes,
  formatWhatsAppMinutes,
  generateNextMeetingCode,
} from '../lib/minutesGenerator';
import {
  beginBackgroundPickerActivity,
  buildAllyMemberPayUri,
  createPaymentRequest,
  endBackgroundPickerActivity,
  generatePaymentRequestId,
  launchAllyMemberApp,
  markExternalAppLaunchWindow,
  postContributionWithLedger,
  postStandaloneTransaction,
  reverseTransaction,
  saveMeeting,
  saveMinutes,
  shortenExternalAppLaunchGrace,
  submitPaymentMpesaCode,
  submitSelfAttendanceCheckIn,
} from '../lib/portalService';
import {
  detectUntrustedBrowserPaymentQueryOverrides,
  getActivePaymentProvider,
  PAYMENT_PREPARING_MESSAGE,
} from '../lib/paymentProviders';
import {
  findReusableOpenPaymentRequest,
  PAYMENT_PATIENCE_NOTICE_MESSAGE,
  shouldShowPaymentPatienceNotice,
} from '../lib/integrationMatching';
import {
  exportContributionStandingsPdf,
  exportMinutesPdf,
  exportReceiptPdf,
  exportSavaDraftPdf,
  exportStatementPdf,
  exportUserManualPdf,
} from '../lib/pdfExport';
import { importHistoricalMinutesArchive } from '../lib/historicalMinutesImport';
import {
  advanceSavaPaymentGuide,
  evaluateSavaPaymentEntry,
  type SavaPaymentGuidePayload,
} from '../lib/savaPaymentFlow';

export interface SavaPaymentDraft {
  category: PaymentCategory;
  amountKes: number;
  simSlot: PaymentSimSlot;
  treasurerName: string;
  treasurerPhone: string;
  notes: string;
  triggered: boolean;
  requestId?: string;
  triggeredAtMs?: number;
  mpesaSubmittedCode?: string;
}

interface ChatMessageItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  imageDataUrl?: string;
  status?: 'answered' | 'insufficient_knowledge' | 'out_of_scope' | 'auth_required_personal';
  citedSources?: string[];
  contacts?: OfficialContactInfo[];
  recommendedOfficialKey?: string;
  offerPdfStatement?: boolean;
  offerUserManualPdf?: boolean;
  offerDraftPdf?: boolean;
  pdfTitle?: string;
  personalSummary?: SavaPersonalSummaryPayload | null;
  matchingReceipts?: DigitalReceipt[];
  offerCheckInAction?: {
    weekDate: string;
    phase: MondayAttendancePhase;
    label: string;
  } | null;
  navigationActions?: SavaNavigationTarget[];
  workflowTrigger?: SavaWorkflowTrigger | null;
  paymentDraft?: SavaPaymentDraft | null;
  paymentGuide?: SavaPaymentGuidePayload | null;
  hasMinutesDraft?: boolean;
  minutesDraftPayload?: SavaMinutesDraftPayload | null;
  minutesSavedStatus?: 'draft' | 'submitted';
  minutesSavedCode?: string;
  treasurerStandingsDraft?: TreasurerStandingsDraftPayload | null;
  questionContext?: string;
  feedback?: 'helpful' | 'not_helpful';
}

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult:
    | ((event: {
        resultIndex?: number;
        results: ArrayLike<
          ArrayLike<{ transcript: string }> & { isFinal?: boolean }
        >;
      }) => void)
    | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
}

let clientHydrogenCooldownUntil = 0;
let staticHostProxyMissing =
  typeof window !== 'undefined' &&
  /\.(web\.app|firebaseapp\.com)$/i.test(window.location.hostname);

function getSavaChatStorageKey(uid: string): string {
  return `sa_sava_chat_${uid}`;
}

function loadPersistedSavaMessages(userAccount: UserAccount): ChatMessageItem[] {
  if (typeof window === 'undefined') return [makeWelcomeMessage(userAccount)];
  try {
    const raw = window.sessionStorage.getItem(getSavaChatStorageKey(userAccount.uid));
    if (!raw) return [makeWelcomeMessage(userAccount)];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return [makeWelcomeMessage(userAccount)];
    }
    const valid = parsed
      .filter(
        (item): item is ChatMessageItem =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as ChatMessageItem).id === 'string' &&
          ((item as ChatMessageItem).role === 'user' ||
            (item as ChatMessageItem).role === 'assistant') &&
          typeof (item as ChatMessageItem).text === 'string'
      )
      .map((item) =>
        item.role === 'assistant'
          ? { ...item, text: stripInternalAiBranding(item.text) }
          : item
      );
    return valid.length > 0 ? valid.slice(-30) : [makeWelcomeMessage(userAccount)];
  } catch {
    return [makeWelcomeMessage(userAccount)];
  }
}

function savePersistedSavaMessages(uid: string, messages: ChatMessageItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    const compact = messages.slice(-30).map((m) => {
      if (!m.imageDataUrl) return m;
      const { imageDataUrl: _omit, ...rest } = m;
      return rest;
    });
    window.sessionStorage.setItem(getSavaChatStorageKey(uid), JSON.stringify(compact));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

async function compressImageFileToDataUrl(file: File, maxDim = 1280, quality = 0.8): Promise<string> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const scale = maxDim / Math.max(width, height);
          width = Math.max(1, Math.round(width * scale));
          height = Math.max(1, Math.round(height * scale));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          reject(new Error('Canvas context unavailable'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        URL.revokeObjectURL(objectUrl);
        resolve(dataUrl);
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Unable to load image for compression'));
    };
    img.src = objectUrl;
  });
}

function getSavaGeminiModelForRole(role: UserRole): {
  model: 'gemini-3.5-flash-lite' | 'gemini-4-hydrogen';
  isLeadership: boolean;
  label: string;
} {
  const isLeadership =
    role === 'secretary' ||
    role === 'treasurer' ||
    role === 'assistant_treasurer' ||
    role === 'chairperson' ||
    role === 'admin';
  return {
    model: 'gemini-3.5-flash-lite',
    isLeadership,
    label: isLeadership ? 'Leadership Assistant' : 'Member Assistant',
  };
}

/**
 * Safely parses inline markdown (**bold**, __bold__, *italic*, _italic_, `code`)
 * into React nodes without dangerouslySetInnerHTML or raw asterisk noise.
 */
function renderInlineRichText(text: string, isUser: boolean, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRegex = /(\*\*[^*\n]+\*\*|__[^_\n]+__|`[^`\n]+`|\*(?!\s)[^*\n]+(?<!\s)\*|_(?!\s)[^_\n]+(?<!\s)_)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let tokenIdx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const raw = match[0];
    const tokenKey = `${keyPrefix}-${tokenIdx++}`;
    if ((raw.startsWith('**') && raw.endsWith('**')) || (raw.startsWith('__') && raw.endsWith('__'))) {
      nodes.push(
        <strong
          key={tokenKey}
          className={
            isUser
              ? 'font-bold text-white'
              : 'font-semibold text-[#0B1F14] dark:text-[#F4FAF6]'
          }
        >
          {raw.slice(2, -2)}
        </strong>
      );
    } else if (raw.startsWith('`') && raw.endsWith('`')) {
      nodes.push(
        <code
          key={tokenKey}
          className={
            isUser
              ? 'px-1.5 py-0.5 rounded bg-white/20 font-mono text-[12px] text-white'
              : 'px-1.5 py-0.5 rounded bg-[#EBF2EC] dark:bg-[#233829] font-mono text-[12px] text-[#0E6B38] dark:text-[#86EFAC]'
          }
        >
          {raw.slice(1, -1)}
        </code>
      );
    } else if ((raw.startsWith('*') && raw.endsWith('*')) || (raw.startsWith('_') && raw.endsWith('_'))) {
      nodes.push(
        <em key={tokenKey} className="italic">
          {raw.slice(1, -1)}
        </em>
      );
    } else {
      nodes.push(raw);
    }
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

/**
 * Renders assistant and user chat messages with neat headings, bold/italic,
 * bullet/numbered lists, dividers, and comfortable SMS-style spacing.
 */
function renderFormattedSavaText(text: string, isUser: boolean): ReactNode {
  if (!text) return null;
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push(
        <hr
          key={`hr-${i}`}
          className={
            isUser
              ? 'my-2 border-white/25'
              : 'my-2 border-[#DCE5DC] dark:border-[#2C4233]'
          }
        />
      );
      i += 1;
      continue;
    }

    // Heading (# / ## / ###)
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = headingMatch[2].replace(/\*\*/g, '');
      blocks.push(
        <div
          key={`h-${i}`}
          className={`font-display font-bold tracking-tight ${
            blocks.length > 0 ? 'mt-2.5' : ''
          } ${
            level === 1 ? 'text-[14px]' : 'text-[13px]'
          } ${isUser ? 'text-white' : 'text-[#0E6B38] dark:text-[#6EE7A0]'}`}
        >
          {content}
        </div>
      );
      i += 1;
      continue;
    }

    // Unordered list (- , * , • )
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      const startIdx = i;
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${startIdx}`} className="space-y-1 pl-4 list-disc marker:text-[#0E6B38] dark:marker:text-[#6EE7A0]">
          {items.map((item, idx) => (
            <li key={`li-${startIdx}-${idx}`} className="leading-relaxed">
              {renderInlineRichText(item, isUser, `ul-${startIdx}-${idx}`)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list (1. , 2. )
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = [];
      const startIdx = i;
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol
          key={`ol-${startIdx}`}
          className="space-y-1 pl-4 list-decimal marker:font-semibold marker:text-[#0E6B38] dark:marker:text-[#6EE7A0]"
        >
          {items.map((item, idx) => (
            <li key={`oli-${startIdx}-${idx}`} className="leading-relaxed">
              {renderInlineRichText(item, isUser, `ol-${startIdx}-${idx}`)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Regular paragraph (group consecutive non-empty plain lines)
    const paraLines: string[] = [];
    const startIdx = i;
    while (i < lines.length) {
      const l = lines[i].trim();
      if (
        !l ||
        /^(#{1,3})\s+/.test(l) ||
        /^[-*•]\s+/.test(l) ||
        /^\d+[.)]\s+/.test(l) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(l)
      ) {
        break;
      }
      paraLines.push(lines[i].trim());
      i += 1;
    }

    blocks.push(
      <p key={`p-${startIdx}`} className="leading-relaxed break-words">
        {paraLines.map((pl, idx) => (
          <Fragment key={`pl-${startIdx}-${idx}`}>
            {idx > 0 && <br />}
            {renderInlineRichText(pl, isUser, `p-${startIdx}-${idx}`)}
          </Fragment>
        ))}
      </p>
    );
  }

  return <div className="space-y-1.5">{blocks}</div>;
}

function detectSavaPaymentIntent(params: {
  query: string;
  groupConfig: GroupConfig;
  netFinesOwedKes: number;
  outstandingLoanKes: number;
  treasurerName: string;
  treasurerPhone: string;
}): SavaPaymentDraft | null {
  const q = params.query.toLowerCase();
  const wantsPayment =
    /\b(pay|paying|payment|lipa|mpesa|m-pesa|ussd|ally\s*member|allymember|settle|contribute\s+now|send\s+money)\b/.test(
      q
    ) || /(?:^|\s)\*?334#?(?=\s|$|[.,!?])/.test(q);
  if (!wantsPayment) return null;
  // Avoid triggering payment card on pure analytical questions like "who has not paid this week?"
  if (/\b(who\s+(has|have)\s+not\s+paid|who\s+paid|paid\s+vs|list\s+unpaid|show\s+unpaid|record\s+m-?pesa|open\s+m-?pesa|sms\s+wizard)\b/.test(q)) {
    return null;
  }

  let category: PaymentCategory = 'contribution';
  let defaultAmount = params.groupConfig.weeklyContributionKes || 200;
  let notes = 'Weekly contribution via SAVA *334#';

  if (/\b(fine|fines|penalty|penalties|late|absence|absent)\b/.test(q)) {
    category = 'fine';
    defaultAmount = params.netFinesOwedKes > 0 ? params.netFinesOwedKes : params.groupConfig.absencePenaltyKes || 100;
    notes = 'Attendance penalty settlement via SAVA *334#';
  } else if (/\b(loan|repay|repayment|installment)\b/.test(q)) {
    category = 'loan_repayment';
    defaultAmount = params.outstandingLoanKes > 0 ? Math.min(params.outstandingLoanKes, 1000) : 500;
    notes = 'Loan repayment via SAVA *334#';
  } else if (/\b(savings|growth|other|extra|top\s*up)\b/.test(q)) {
    category = 'other';
    defaultAmount = params.groupConfig.weeklyContributionKes || 200;
    notes = 'Voluntary group/savings deposit via SAVA *334#';
  }

  const amountMatch = q.match(/\b(?:ksh|kes)?\s*(\d{2,6})\b/);
  const parsedAmount = amountMatch ? Number(amountMatch[1]) : 0;
  const amountKes =
    Number.isFinite(parsedAmount) && parsedAmount >= 10 && parsedAmount !== 334
      ? parsedAmount
      : defaultAmount;

  return {
    category,
    amountKes,
    simSlot: /\bsim\s*1\b/.test(q) ? 1 : /\bsim\s*2\b/.test(q) ? 2 : 0,
    treasurerName: params.treasurerName,
    treasurerPhone: params.treasurerPhone,
    notes,
    triggered: false,
    requestId: generatePaymentRequestId(),
  };
}

function isAffirmativePaymentConfirm(query: string): boolean {
  const q = query.trim().toLowerCase();
  return /^(yes|yeah|yep|confirm|i\s*agree|yes\s*,?\s*i\s*agree|yes\s*,?\s*(please\s*)?(confirm|pay|proceed|go\s*ahead|dial(\s*\*?334#?)?|trigger(\s*\*?334#?)?)|confirm\s*(?:and|&)\s*(?:pay|dial(?:\s*\*?334#?)?)|confirm\s+payment|proceed|pay\s*now|dial(?:\s*\*?334#?)?|trigger(?:\s*\*?334#?)?|send(?:\s*now)?|go\s*ahead|okay|ok|do\s*it|please\s*(?:confirm|dial|trigger|proceed)|ndio|sawa)([.!?\s]*)$/i.test(
    q
  );
}

function isAffirmativeMinutesSubmit(query: string): boolean {
  const q = query.trim().toLowerCase();
  return /^(yes|yeah|yep|submit|submit\s+it|submit\s+now|yes\s*,?\s*(please\s*)?submit|send\s+(it\s+)?(to|for)\s+chairperson(\s+approval)?|confirm|proceed|go\s+ahead|okay|ok|ndio|sawa)([.!?\s]*)$/i.test(
    q
  );
}

function isMinutesSaveDraftOnly(query: string): boolean {
  const q = query.trim().toLowerCase();
  return /^(no|not\s+yet|save\s+(as\s+)?draft|draft\s+only|keep\s+(as\s+)?draft|later|no\s*,?\s*save\s+(as\s+)?draft)([.!?\s]*)$/i.test(
    q
  );
}

function parseDataUrlParts(dataUrl: string): { mimeType: string; data: string } | null {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;
  return { mimeType: match[1], data: match[2] };
}

export interface SavaChatbotProps {
  userAccount: UserAccount;
  allUsers: UserAccount[];
  directory: DirectoryMember[];
  groupConfig: GroupConfig;
  meetings: MeetingRecord[];
  minutes: MinutesRecord[];
  contributions: ContributionRecord[];
  transactions: LedgerTransaction[];
  receipts: DigitalReceipt[];
  loans: LoanRecord[];
  repayments: RepaymentRecord[];
  announcements: AnnouncementRecord[];
  attendanceRecords: AttendanceCheckInRecord[];
  auditLogs: AuditLogRecord[];
  clockState: NairobiClockState;
  officialContacts: OfficialContactsSupportDoc | null;
  paymentConfig?: PaymentConfigRecord | null;
  approvedKbChunks: KbChunkRecord[];
  fraudAlerts?: FraudAlertRecord[];
  clearanceCertificates?: LoanClearanceCertificateRecord[];
  notifications?: InAppNotificationRecord[];
  noticeReceipts?: NoticeReceiptRecord[];
  meetingResponses?: MeetingResponseRecord[];
  paymentRequests?: PaymentRequestRecord[];
  standardPaymentRequests?: StandardPaymentRequestRecord[];
  treasurerSubmissions?: TreasurerSubmissionRecord[];
  onNavigate: (target: SavaNavigationTarget) => void;
  defaultOpen?: boolean;
  embedded?: boolean;
  onOpenFullTab?: () => void;
  onCloseRequest?: () => void;
}

type ActivePanelTab = 'chat' | 'directory' | 'mpesa' | 'reversal' | 'minutes';

function nowTimeLabel(): string {
  try {
    return `${new Intl.DateTimeFormat('en-KE', {
      timeZone: 'Africa/Nairobi',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date())} EAT`;
  } catch {
    return `${new Date().toTimeString().slice(0, 5)} EAT`;
  }
}

function makeWelcomeMessage(userAccount: UserAccount): ChatMessageItem {
  return {
    id: 'sava_welcome',
    role: 'assistant',
    text: `Hello ${userAccount.displayName}! (${userAccount.role.toUpperCase()} · ${userAccount.memberCode})\n\n${SAVA_IDENTITY.welcomeMessage}`,
    timestamp: nowTimeLabel(),
    status: 'answered',
  };
}

function SupportContactCard({ contact }: { contact: OfficialContactInfo }) {
  return (
    <div className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#142219] p-2.5 space-y-1.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
          {contact.title}
          {contact.officerName ? ` · ${contact.officerName}` : ''}
        </span>
        <span className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] truncate">
          {contact.roleSubtitle}
        </span>
      </div>
      {contact.configNotice && (
        <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">{contact.configNotice}</p>
      )}
      <div className="flex flex-wrap gap-1.5">
        {contact.phoneTel && contact.phoneDisplay && (
          <a
            href={contact.phoneTel}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] rounded-md bg-[#0E6B38] text-white font-semibold hover:bg-[#0B572D] transition-colors"
          >
            <Phone className="w-3.5 h-3.5 shrink-0" />
            <span>Call {contact.phoneDisplay}</span>
          </a>
        )}
        {contact.whatsappUrl && (
          <a
            href={contact.whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] rounded-md border border-[#0E6B38] text-[#0E6B38] dark:text-[#6EE7A0] dark:border-[#6EE7A0] font-semibold hover:bg-emerald-50 dark:hover:bg-emerald-950/30 transition-colors"
          >
            <MessageSquare className="w-3.5 h-3.5 shrink-0" />
            <span>WhatsApp</span>
          </a>
        )}
        {contact.emailHref && contact.email && (
          <a
            href={contact.emailHref}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] rounded-md bg-[#0E6B38] text-white font-semibold hover:bg-[#0B572D] transition-colors break-all"
          >
            <Mail className="w-3.5 h-3.5 shrink-0" />
            <span>{contact.email}</span>
          </a>
        )}
      </div>
    </div>
  );
}

const MINUTES_WIZARD_STEP_TITLES = [
  '1. Meeting Number',
  '2. Meeting Title',
  '3. Meeting Date',
  '4. Meeting Time (EAT)',
  '5. Venue / Platform',
  '6. Chairperson Name',
  '7. Opening Prayer Leader',
  '8. Members Present',
  '9. Apologies & Absences',
  '10. Agenda Items',
  '11. Deliberations & Discussion Notes',
  '12. Resolutions & Action Items',
  '13. AOB, Closing Note & Prayer',
] as const;

export function SavaChatbot({
  userAccount,
  allUsers,
  directory,
  groupConfig,
  meetings,
  minutes,
  contributions,
  transactions,
  receipts,
  loans,
  repayments,
  announcements,
  attendanceRecords,
  auditLogs,
  clockState,
  officialContacts,
  paymentConfig = null,
  approvedKbChunks,
  fraudAlerts = [],
  clearanceCertificates = [],
  notifications = [],
  noticeReceipts = [],
  meetingResponses = [],
  paymentRequests = [],
  standardPaymentRequests = [],
  treasurerSubmissions = [],
  onNavigate,
  defaultOpen = false,
  embedded = false,
  onOpenFullTab,
  onCloseRequest,
}: SavaChatbotProps) {
  const [open, setOpen] = useState(embedded ? true : defaultOpen);
  const isPanelOpen = embedded || open;
  const [activeTab, setActiveTab] = useState<ActivePanelTab>('chat');
  const [messages, setMessages] = useState<ChatMessageItem[]>(() =>
    loadPersistedSavaMessages(userAccount)
  );
  const [input, setInput] = useState('');
  const [isThinking, setIsThinking] = useState(false);
  const [attachedImage, setAttachedImage] = useState<string | null>(null);
  const [cameraModalOpen, setCameraModalOpen] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [payCardBusyId, setPayCardBusyId] = useState<string | null>(null);
  const [payMpesaCodeDrafts, setPayMpesaCodeDrafts] = useState<Record<string, string>>({});
  const [minutesCardBusyId, setMinutesCardBusyId] = useState<string | null>(null);
  const [pdfBusyId, setPdfBusyId] = useState<string | null>(null);
  const [checkInBusyId, setCheckInBusyId] = useState<string | null>(null);
  const [histBusy, setHistBusy] = useState(false);
  const [actionNotice, setActionNotice] = useState('');
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [payNowMs, setPayNowMs] = useState(() => Date.now());
  const [guideCustomAmountByMsgId, setGuideCustomAmountByMsgId] = useState<Record<string, string>>({});
  const activePaymentProvider = useMemo(() => getActivePaymentProvider(), []);
  const untrustedPaymentQueryFlags = useMemo(
    () => detectUntrustedBrowserPaymentQueryOverrides(),
    []
  );

  // Treasurer M-Pesa SMS Wizard State
  const [mpesaSmsText, setMpesaSmsText] = useState('');
  const [mpesaCode, setMpesaCode] = useState('');
  const [mpesaAmount, setMpesaAmount] = useState(String(groupConfig.weeklyContributionKes));
  const [mpesaDate, setMpesaDate] = useState(getTodayNairobiIso());
  const [mpesaTime, setMpesaTime] = useState('');
  const [mpesaSenderName, setMpesaSenderName] = useState('');
  const [mpesaSenderPhone, setMpesaSenderPhone] = useState('');
  const [mpesaMatchStatus, setMpesaMatchStatus] = useState<
    'exact' | 'unambiguous' | 'ambiguous' | 'unmatched' | 'idle'
  >('idle');
  const [mpesaCandidates, setMpesaCandidates] = useState<Array<{ uid: string; displayName: string }>>([]);
  const [mpesaEntryMode, setMpesaEntryMode] = useState<'contribution' | 'standalone'>('contribution');
  const [mpesaMemberUid, setMpesaMemberUid] = useState('');
  const [mpesaStorageLabel, setMpesaStorageLabel] = useState('M-Shwari (Temporary Storage)');
  const [mpesaNotes, setMpesaNotes] = useState('');
  const [mpesaStandaloneType, setMpesaStandaloneType] = useState<TransactionType>('mshwari_deposit');
  const [mpesaStandaloneDirection, setMpesaStandaloneDirection] =
    useState<TransactionDirection>('credit');
  const [mpesaStandaloneCategory, setMpesaStandaloneCategory] =
    useState<FundCategory>('mshwari_holding');
  const [mpesaConfirmed, setMpesaConfirmed] = useState(false);
  const [mpesaBusy, setMpesaBusy] = useState(false);
  const [mpesaError, setMpesaError] = useState('');
  const [mpesaPostedReceipt, setMpesaPostedReceipt] = useState<DigitalReceipt | null>(null);

  // Treasurer Reversal Wizard State
  const [revSearch, setRevSearch] = useState('');
  const [revSelectedTxId, setRevSelectedTxId] = useState('');
  const [revReason, setRevReason] = useState('');
  const [revBusy, setRevBusy] = useState(false);
  const [revError, setRevError] = useState('');
  const [revSuccess, setRevSuccess] = useState('');

  // Secretary 13-Step Guided Minutes Interview State
  const [wizStep, setWizStep] = useState(0); // 0..12, 13 = final preview
  const [wizMeetingNumber, setWizMeetingNumber] = useState(() =>
    generateNextMeetingCode(meetings, minutes)
  );
  const [wizTitle, setWizTitle] = useState('Weekly Cooperative Meeting');
  const [wizDate, setWizDate] = useState(getTodayNairobiIso());
  const [wizTime, setWizTime] = useState(groupConfig.meetingTime || '9:10 PM EAT');
  const [wizVenue, setWizVenue] = useState('Google Meet (Virtual)');
  const [wizChairName, setWizChairName] = useState(
    () =>
      directory.find((m) => m.role === 'chairperson' && m.status === 'approved')?.displayName ||
      'David Oliver'
  );
  const [wizOpenPrayer, setWizOpenPrayer] = useState('');
  const [wizAttendeesText, setWizAttendeesText] = useState('');
  const [wizSelectedAttUids, setWizSelectedAttUids] = useState<string[]>([]);
  const [wizApologies, setWizApologies] = useState('');
  const [wizRosterSyncedDate, setWizRosterSyncedDate] = useState('');
  const [wizAgenda, setWizAgenda] = useState('');
  const [wizDiscussion, setWizDiscussion] = useState('');
  const [wizResolutions, setWizResolutions] = useState('');
  const [wizAob, setWizAob] = useState('');
  const [wizClosingNote, setWizClosingNote] = useState('');
  const [wizClosingPrayer, setWizClosingPrayer] = useState('');
  const [wizBusy, setWizBusy] = useState(false);
  const [wizError, setWizError] = useState('');
  const [wizSavedMinute, setWizSavedMinute] = useState<MinutesRecord | null>(null);

  const [showSuggestions, setShowSuggestions] = useState(false);

  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const hadAutoScrolledOnOpenRef = useRef(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const speechRecRef = useRef<BrowserSpeechRecognition | null>(null);

  useEffect(() => {
    return () => {
      if (speechRecRef.current) {
        try {
          speechRecRef.current.abort?.();
        } catch {
          // ignore
        }
        speechRecRef.current = null;
      }
    };
  }, []);

  const isTreasurer =
    userAccount.role === 'treasurer' ||
    userAccount.role === 'assistant_treasurer' ||
    userAccount.role === 'admin';
  const isSecretary = userAccount.role === 'secretary' || userAccount.role === 'admin';
  const isChairperson = userAccount.role === 'chairperson' || userAccount.role === 'admin';
  const activeModelMeta = useMemo(
    () => getSavaGeminiModelForRole(userAccount.role),
    [userAccount.role]
  );

  const officialTreasurerPhone = resolveOfficialTreasurerPhone(officialContacts?.treasurerPhone);
  const officialTreasurerName = officialContacts?.treasurerName?.trim() || 'John Okise';

  const approvedMembers = useMemo(
    () => filterCountedApprovedMembers(directory),
    [directory]
  );

  const suggestedQuestions = useMemo(
    () => getSuggestedQuestionsForRole(userAccount.role),
    [userAccount.role]
  );

  const resolvedContactsList = useMemo(
    () => Object.values(buildResolvedSupportContacts(officialContacts)),
    [officialContacts]
  );

  useEffect(() => {
    if (!isSecretary || approvedMembers.length === 0) return;
    if (wizRosterSyncedDate === wizDate) return;
    const roster = deriveAttendanceRosterForDate(
      wizDate,
      approvedMembers,
      attendanceRecords,
      meetingResponses
    );
    setWizSelectedAttUids(roster.presentUids);
    setWizApologies(roster.absentApologiesText);
    setWizRosterSyncedDate(wizDate);
  }, [approvedMembers, attendanceRecords, isSecretary, meetingResponses, wizDate, wizRosterSyncedDate]);

  useEffect(() => {
    savePersistedSavaMessages(userAccount.uid, messages);
  }, [messages, userAccount.uid]);

  useEffect(() => {
    if (!isPanelOpen || activeTab !== 'chat') {
      hadAutoScrolledOnOpenRef.current = false;
      return;
    }
    const raf = window.requestAnimationFrame(() => {
      const el = chatScrollRef.current;
      if (el) {
        if (!hadAutoScrolledOnOpenRef.current) {
          el.scrollTop = el.scrollHeight;
          hadAutoScrolledOnOpenRef.current = true;
        } else {
          el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
        }
      } else {
        scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [messages, isThinking, isPanelOpen, activeTab]);

  useEffect(() => {
    if (isPanelOpen && activeTab === 'chat' && !embedded) {
      const id = window.setTimeout(() => inputRef.current?.focus(), 80);
      return () => window.clearTimeout(id);
    }
  }, [isPanelOpen, activeTab, embedded]);

  const hasPendingTriggeredPayCard = useMemo(
    () =>
      messages.some((m) => {
        if (!m.paymentDraft?.triggered) return false;
        const live = m.paymentDraft.requestId
          ? paymentRequests.find((r) => r.id === m.paymentDraft!.requestId)
          : null;
        return !live || live.status === 'initiated' || live.status === 'awaiting_verification' || live.status === 'under_review';
      }),
    [messages, paymentRequests]
  );

  useEffect(() => {
    if (!hasPendingTriggeredPayCard) return;
    setPayNowMs(Date.now());
    const id = window.setInterval(() => setPayNowMs(Date.now()), 1000);
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        setPayNowMs(Date.now());
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [hasPendingTriggeredPayCard]);

  useEffect(() => {
    return () => {
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!cameraModalOpen) return;
    beginBackgroundPickerActivity(600_000);
    const videoEl = videoRef.current;
    const stream = mediaStreamRef.current;
    if (videoEl && stream && videoEl.srcObject !== stream) {
      videoEl.srcObject = stream;
      void videoEl.play().catch(() => undefined);
    }
    return () => {
      endBackgroundPickerActivity(30_000);
    };
  }, [cameraModalOpen, cameraStarting]);

  const stopCameraStream = () => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  const closeCameraModal = () => {
    stopCameraStream();
    setCameraModalOpen(false);
    setCameraStarting(false);
    setCameraError('');
  };

  const openInPageCamera = async () => {
    markExternalAppLaunchWindow(600_000);
    setCameraError('');
    setCameraModalOpen(true);
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setCameraError(
        'In-page camera is not supported on this browser. Tap "Choose Photo" below to pick or take a photo without closing the site.'
      );
      return;
    }
    setCameraStarting(true);
    try {
      stopCameraStream();
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: false,
        });
      }
      mediaStreamRef.current = stream;
      window.setTimeout(() => {
        if (videoRef.current && videoRef.current.srcObject !== stream) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      }, 30);
    } catch {
      setCameraError(
        'Camera permission was blocked or unavailable. Tap "Choose Photo" below or allow camera access in your browser.'
      );
    } finally {
      setCameraStarting(false);
    }
  };

  const capturePhotoFromVideo = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setCameraError('Camera preview is still loading. Try again in a moment.');
      return;
    }
    const maxDim = 1280;
    let width = video.videoWidth;
    let height = video.videoHeight;
    if (width > maxDim || height > maxDim) {
      const scale = maxDim / Math.max(width, height);
      width = Math.max(1, Math.round(width * scale));
      height = Math.max(1, Math.round(height * scale));
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setCameraError('Unable to capture frame on this device.');
      return;
    }
    ctx.drawImage(video, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
    setAttachedImage(dataUrl);
    setActionNotice('Photo captured — ask SAVA a question or tap Send.');
    closeCameraModal();
  };

  const handleReset = () => {
    const welcome = [makeWelcomeMessage(userAccount)];
    setMessages(welcome);
    savePersistedSavaMessages(userAccount.uid, welcome);
    setActionNotice('');
    setActiveTab('chat');
  };

  const handleDownloadOwnStatementPdf = async (
    msgId: string,
    summaryHint?: SavaPersonalSummaryPayload | null
  ) => {
    setPdfBusyId(msgId);
    setActionNotice('');
    try {
      const myTxs = transactions.filter((t) => t.memberUid === userAccount.uid);
      const liveSummary = computeMemberFinancialSummary(
        userAccount.uid,
        transactions,
        contributions,
        loans,
        repayments
      );

      const creditsKes = myTxs
        .filter((t) => t.status === 'posted' && t.direction === 'credit')
        .reduce((acc, t) => acc + t.amountKes, 0);
      const debitsKes = myTxs
        .filter((t) => t.status === 'posted' && t.direction === 'debit')
        .reduce((acc, t) => acc + t.amountKes, 0);

      const todayStr = getTodayNairobiIso();
      await exportStatementPdf({
        title: `PERSONAL MEMBER STATEMENT — ${userAccount.displayName.toUpperCase()} (${userAccount.memberCode})`,
        dateRangeLabel: `All Recorded Entries to ${todayStr}`,
        openingBalanceKes: 0,
        creditsKes,
        debitsKes,
        closingBalanceKes:
          summaryHint?.individualSavingsBalanceKes ?? liveSummary.individualSavingsBalanceKes,
        outstandingLoansKes: summaryHint?.outstandingLoanKes ?? liveSummary.outstandingLoanKes,
        transactions: myTxs,
      });
      setActionNotice('Your formatted personal statement PDF has been generated.');
    } catch (err) {
      setActionNotice(
        err instanceof Error
          ? err.message
          : 'Could not generate statement PDF. Try from My Member Account → Statement.'
      );
    } finally {
      setPdfBusyId(null);
    }
  };

  const handleSelfCheckInFromSava = async (
    msgId: string,
    action: { weekDate: string; phase: MondayAttendancePhase; label: string }
  ) => {
    setCheckInBusyId(msgId);
    setActionNotice('');
    try {
      const expected = getExpectedPenaltyForPhase(
        action.phase,
        groupConfig.latePenaltyKes,
        groupConfig.absencePenaltyKes
      );
      await submitSelfAttendanceCheckIn({
        member: userAccount,
        weekDate: action.weekDate,
        status: expected.status,
        proposedPenaltyKes: expected.penaltyKes,
        notes: `Submitted via SAVA Monday check-in (${clockState.timeFormatted}).`,
      });
      setMessages((prev) => [
        ...prev,
        {
          id: `checkin_ok_${Date.now()}`,
          role: 'assistant',
          text: `Check-in recorded for Monday ${action.weekDate} (${expected.status.toUpperCase()}). Your record is queued for Chairperson verification.`,
          timestamp: nowTimeLabel(),
          status: 'answered',
          citedSources: ['Live Monday Attendance Ledger'],
        },
      ]);
    } catch (err) {
      setActionNotice(
        err instanceof Error ? err.message : 'Unable to submit check-in right now.'
      );
    } finally {
      setCheckInBusyId(null);
    }
  };

  const handleRunHistoricalImport = async () => {
    if (!isSecretary || histBusy) return;
    setHistBusy(true);
    setActionNotice('');
    try {
      const res = await importHistoricalMinutesArchive(userAccount);
      setMessages((prev) => [
        ...prev,
        {
          id: `hist_ok_${Date.now()}`,
          role: 'assistant',
          text: `Historical Oct–Nov 2026 minutes sync finished: ${res.imported} imported into Submitted status (awaiting Chairperson approval), ${res.skipped} already present and skipped cleanly.`,
          timestamp: nowTimeLabel(),
          status: 'answered',
          citedSources: ['Historical Minutes Archive (Oct–Nov 2026)'],
          navigationActions: [
            { nav: 'secretary', subTab: 'minutes', label: 'Open Minutes Studio' },
          ],
        },
      ]);
    } catch (err) {
      setActionNotice(
        err instanceof Error ? err.message : 'Failed to import Oct–Nov 2026 archive.'
      );
    } finally {
      setHistBusy(false);
    }
  };

  const handleToggleVoiceInput = async () => {
    if (isListening && speechRecRef.current) {
      try {
        speechRecRef.current.stop();
      } catch {
        try {
          speechRecRef.current.abort?.();
        } catch {
          // ignore
        }
      }
      speechRecRef.current = null;
      setIsListening(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognition;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      setActionNotice(
        'Voice input is not supported in this browser. Try Chrome or Samsung Internet, or type/upload a photo instead.'
      );
      return;
    }

    // Prime microphone permission explicitly so mobile browsers show the mic prompt reliably
    if (navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function') {
      try {
        const probeStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        probeStream.getTracks().forEach((t) => {
          try {
            t.stop();
          } catch {
            // ignore
          }
        });
      } catch (permErr) {
        const errName = (permErr as { name?: string })?.name || '';
        setIsListening(false);
        if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
          setActionNotice(
            'Microphone access is blocked. Allow Microphone permission for this site in your browser settings, then tap the mic icon again.'
          );
        } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
          setActionNotice('No microphone detected on this device. Please type your message instead.');
        } else {
          setActionNotice(
            'Could not access the microphone right now. Close any other app using the mic and try again.'
          );
        }
        return;
      }
    }

    const startRecognition = (langCode: string, allowFallback: boolean) => {
      try {
        if (speechRecRef.current) {
          try {
            speechRecRef.current.abort?.();
          } catch {
            // ignore
          }
          speechRecRef.current = null;
        }
        const rec = new SpeechRec();
        rec.lang = langCode;
        rec.interimResults = true;
        rec.continuous = false;
        rec.maxAlternatives = 1;

        let committedAny = false;
        rec.onresult = (event) => {
          const results = event.results;
          if (!results) return;
          let finalText = '';
          let interimText = '';
          const startIdx = typeof event.resultIndex === 'number' ? event.resultIndex : 0;
          for (let i = startIdx; i < results.length; i++) {
            const res = results[i];
            const piece = res?.[0]?.transcript?.trim() || '';
            if (!piece) continue;
            if (res.isFinal) {
              finalText += `${piece} `;
            } else {
              interimText += `${piece} `;
            }
          }
          const cleanFinal = finalText.trim();
          if (cleanFinal) {
            committedAny = true;
            setInput((prev) => (prev.trim() ? `${prev.trim()} ${cleanFinal}` : cleanFinal));
            setActionNotice('');
          } else if (interimText.trim()) {
            setActionNotice(`Listening: "${interimText.trim()}"`);
          }
        };

        rec.onerror = (event) => {
          const code = String(event?.error || '');
          if (code === 'language-not-supported' && allowFallback) {
            startRecognition('en-US', false);
            return;
          }
          speechRecRef.current = null;
          setIsListening(false);
          if (code === 'aborted') {
            return;
          }
          if (code === 'not-allowed' || code === 'service-not-allowed') {
            setActionNotice(
              'Microphone permission was denied by the browser. Allow microphone access in site settings and try again.'
            );
          } else if (code === 'audio-capture') {
            setActionNotice(
              'Microphone is busy or unavailable. Close other calling/recording apps and try again.'
            );
          } else if (code === 'no-speech') {
            setActionNotice('No speech heard. Tap the mic icon and speak clearly close to the microphone.');
          } else if (code === 'network') {
            setActionNotice('Voice recognition needs an active internet connection. Please check your network and try again.');
          } else if (code === 'language-not-supported') {
            setActionNotice('Voice language is not supported on this device. Please type your message.');
          } else {
            setActionNotice('Voice input stopped unexpectedly. Tap the mic icon to try again.');
          }
        };

        rec.onend = () => {
          speechRecRef.current = null;
          setIsListening(false);
          if (committedAny) {
            setActionNotice('');
          }
        };

        speechRecRef.current = rec;
        setActionNotice('Listening... speak now.');
        setIsListening(true);
        rec.start();
      } catch {
        if (allowFallback) {
          startRecognition('en-US', false);
          return;
        }
        speechRecRef.current = null;
        setIsListening(false);
        setActionNotice('Unable to start microphone voice input right now. Please try again.');
      }
    };

    const preferredLang =
      typeof navigator !== 'undefined' && /^sw/i.test(navigator.language || '')
        ? 'sw-KE'
        : 'en-KE';
    startRecognition(preferredLang, true);
  };

  const handleImagePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    beginBackgroundPickerActivity(600_000);
    let finalized = false;
    const finalizePick = () => {
      if (finalized) return;
      finalized = true;
      endBackgroundPickerActivity(30_000);
      shortenExternalAppLaunchGrace(30_000);
    };
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) {
      finalizePick();
      return;
    }
    const mime = (file.type || '').toLowerCase();
    const hasImageExt = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i.test(file.name || '');
    if (mime && !mime.startsWith('image/') && mime !== 'application/octet-stream' && !hasImageExt) {
      setActionNotice('Please choose an image or photo file (JPG/PNG).');
      finalizePick();
      return;
    }
    closeCameraModal();
    try {
      const compressed = await compressImageFileToDataUrl(file, 1280, 0.8);
      setAttachedImage(compressed);
      setActionNotice('Photo attached — ask SAVA a question or tap Send.');
      finalizePick();
    } catch {
      const reader = new FileReader();
      reader.onload = () => {
        const resultStr = typeof reader.result === 'string' ? reader.result : '';
        if (resultStr) {
          setAttachedImage(resultStr);
          setActionNotice('Photo attached — ask SAVA a question or tap Send.');
        }
        finalizePick();
      };
      reader.onerror = () => {
        setActionNotice('Could not read the selected image file. Please try again.');
        finalizePick();
      };
      reader.readAsDataURL(file);
    }
  };

  const handleConfirmAndTriggerPayment = async (
    msgId: string,
    draft: SavaPaymentDraft,
    options?: { skipBrowserLaunch?: boolean }
  ): Promise<string> => {
    const amountNum = Number(draft.amountKes);
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      setActionNotice('Enter a valid positive KES amount.');
      return '';
    }
    setPayCardBusyId(msgId);
    setActionNotice('');

    const myRequests = paymentRequests.filter((r) => r.memberUid === userAccount.uid);
    const { reusableRequest, awaitingRequest } = findReusableOpenPaymentRequest({
      existingRequests: myRequests,
      memberUid: userAccount.uid,
      category: draft.category,
      amountKes: Math.round(amountNum),
      relatedEntityType: '',
      relatedEntityId: '',
    });

    if (awaitingRequest?.id && !reusableRequest?.id) {
      const waitMsg = `You already have an active ${draft.category.replace(/_/g, ' ')} request (${awaitingRequest.mpesaCode || awaitingRequest.id}) awaiting Treasurer verification. Please wait for verification or cancel it in Pay Contribution before starting a duplicate.`;
      setPayCardBusyId(null);
      setActionNotice(waitMsg);
      setMessages((prev) => [
        ...prev,
        {
          id: `pay_dup_${Date.now()}`,
          role: 'assistant',
          text: waitMsg,
          timestamp: nowTimeLabel(),
          status: 'answered',
        },
      ]);
      return '';
    }

    const preRequestId = reusableRequest?.id || draft.requestId || generatePaymentRequestId();
    const resolvedTargetFund =
      draft.category === 'contribution'
        ? '25_75_split'
        : draft.category === 'fine'
          ? 'penalty_income'
          : draft.category === 'loan_repayment'
            ? 'loan_repayment'
            : 'individual_savings';

    const triggeredAtMs = draft.triggeredAtMs || Date.now();
    const createdIso = new Date(triggeredAtMs).toISOString();
    const allyUri = buildAllyMemberPayUri({
      requestId: preRequestId,
      category: draft.category,
      targetFund: resolvedTargetFund,
      amountKes: amountNum,
      simSlot: draft.simSlot,
      treasurerPhone: draft.treasurerPhone,
      treasurerName: draft.treasurerName,
      memberUid: userAccount.uid,
      memberCode: userAccount.memberCode,
      memberName: userAccount.displayName,
      mode: 'background',
      createdAtIso: createdIso,
    });

    // Trigger AllyMember *334# synchronously inside the user gesture BEFORE awaiting Firestore
    markExternalAppLaunchWindow(600_000);
    if (!options?.skipBrowserLaunch) {
      launchAllyMemberApp(allyUri);
    }

    const applyTriggeredState = () => {
      setPayNowMs(triggeredAtMs);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId && m.paymentDraft
            ? {
                ...m,
                paymentDraft: {
                  ...m.paymentDraft,
                  triggered: true,
                  requestId: preRequestId,
                  triggeredAtMs,
                },
              }
            : m
        )
      );
    };

    // Defer unmounting the clicked <a href="allymember://..."> so Android Chrome
    // completes custom-scheme Intent launch reliably without aborting navigation.
    if (options?.skipBrowserLaunch) {
      window.setTimeout(applyTriggeredState, 250);
    } else {
      applyTriggeredState();
    }

    try {
      const { requestId } = await createPaymentRequest({
        actor: userAccount,
        category: draft.category,
        amountKes: amountNum,
        configuredTreasurerPhone:
          paymentConfig?.treasurerPhoneNumber || officialContacts?.treasurerPhone,
        notes: draft.notes,
        relatedEntityType: '',
        relatedEntityId: '',
        treasurerName: draft.treasurerName,
        treasurerPhone: draft.treasurerPhone,
        selectedSimSlot: draft.simSlot,
        paymentProvider: activePaymentProvider.id,
        requestCreatedAtIso: createdIso,
        existingRequests: myRequests,
        customRequestId: preRequestId,
      });

      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId && m.paymentDraft
            ? {
                ...m,
                paymentDraft: {
                  ...m.paymentDraft,
                  triggered: true,
                  requestId,
                  triggeredAtMs,
                },
              }
            : m
        )
      );

      setActionNotice(
        `AllyMember *334# triggered for ${formatKes(amountNum)} to ${draft.treasurerName} (${draft.treasurerPhone}). Enter your M-Pesa PIN when Safaricom prompts. Allies Treasurer will auto-post once received.`
      );
      return requestId;
    } catch (err) {
      setActionNotice(
        err instanceof Error ? err.message : 'Unable to save payment request.'
      );
      return preRequestId;
    } finally {
      setPayCardBusyId(null);
    }
  };

  const handleSubmitSavaMpesaCode = async (msgId: string, requestId: string) => {
    const code = (payMpesaCodeDrafts[msgId] || '').trim().toUpperCase();
    if (code.length < 6) {
      setActionNotice('Enter the M-Pesa confirmation code (e.g. UC84XYZ123).');
      return;
    }
    setPayCardBusyId(msgId);
    try {
      await submitPaymentMpesaCode({ requestId, mpesaCode: code });
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId && m.paymentDraft
            ? {
                ...m,
                paymentDraft: {
                  ...m.paymentDraft,
                  mpesaSubmittedCode: code,
                },
              }
            : m
        )
      );
      setActionNotice(
        `M-Pesa code ${code} submitted! Treasurer ${officialTreasurerName} can now verify and post your digital receipt.`
      );
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : 'Unable to save M-Pesa confirmation code.');
    } finally {
      setPayCardBusyId(null);
    }
  };

  const handleSaveChatMinutes = async (
    msgId: string,
    targetStatus: 'draft' | 'submitted',
    rawDraftText: string,
    payload?: SavaMinutesDraftPayload | null
  ): Promise<boolean> => {
    if (!isSecretary || minutesCardBusyId) return false;
    setMinutesCardBusyId(msgId);
    setActionNotice('');
    try {
      const nextCode = payload?.meetingNumber || generateNextMeetingCode(meetings, minutes);
      const meetingDate =
        payload?.meetingDate ||
        rawDraftText.match(/\b(20\d{2}-\d{2}-\d{2})\b/)?.[1] ||
        meetings.find((m) => m.status === 'scheduled')?.date ||
        clockState.mondayIso;
      const roster = deriveAttendanceRosterForDate(
        meetingDate,
        approvedMembers,
        attendanceRecords,
        meetingResponses
      );
      const meetingTitle = payload?.meetingTitle || `Weekly Cooperative Meeting (${meetingDate})`;
      const meetingTime = payload?.meetingTime || groupConfig.meetingTime || '9:10 PM EAT';
      const venue = payload?.venue || 'Google Meet (Virtual)';
      const attendeesList = payload?.attendeesList || roster.presentText || 'None recorded';
      const apologiesList = payload?.apologiesList || roster.absentApologiesText || 'None recorded';
      const existingMeeting =
        meetings.find((m) => m.meetingNumber === nextCode) ||
        meetings.find((m) => m.date === meetingDate);

      const meetingId =
        existingMeeting?.id ||
        (await saveMeeting(
          {
            meetingNumber: nextCode,
            title: meetingTitle,
            date: meetingDate,
            time: meetingTime,
            venue,
            status: 'completed',
            chairpersonName:
              directory.find((d) => d.status === 'approved' && d.role === 'chairperson')
                ?.displayName || 'Chairperson',
            secretaryName: userAccount.displayName,
            openingPrayerBy: payload?.openingPrayerBy || '',
            closingPrayerBy: payload?.closingPrayerBy || '',
            agenda: payload?.agendaItems || 'Agenda items recorded in minutes.',
            attendeesCount: roster.presentCount,
            apologiesNote: roster.rollCallSummary || apologiesList,
          },
          userAccount
        ));

      const formattedDoc =
        payload?.formattedDocument ||
        rawDraftText.slice(0, 7800);

      await saveMinutes(
        {
          meetingId,
          meetingNumber: nextCode,
          meetingTitle,
          meetingDate,
          meetingTime,
          venue,
          attendeesList,
          apologiesList,
          openingPrayerBy: payload?.openingPrayerBy || '',
          agendaItems: payload?.agendaItems || 'See meeting minutes below.',
          discussionNotes: payload?.discussionNotes || rawDraftText.slice(0, 3800),
          resolutions: payload?.resolutions || 'See approved minutes details.',
          aob: payload?.aob || 'None recorded.',
          closingNote: payload?.closingNote || `Closed (${meetingDate}).`,
          closingPrayerBy: payload?.closingPrayerBy || '',
          formattedDocument: formattedDoc,
          status: targetStatus,
          rejectionReason: '',
        },
        userAccount,
        undefined,
        directory
      );

      setMessages((prev) => [
        ...prev.map((m) =>
          m.id === msgId
            ? {
                ...m,
                minutesSavedStatus: targetStatus,
                minutesSavedCode: nextCode,
              }
            : m
        ),
        {
          id: `min_saved_${Date.now()}`,
          role: 'assistant',
          text:
            targetStatus === 'submitted'
              ? `Done! Minutes ${nextCode} (${meetingDate}) have been submitted to the Chairperson for approval, and the Chairperson has been notified in the portal & AllyMember. Once approved, you will be notified to post and share them to WhatsApp.`
              : `Saved! Minutes ${nextCode} (${meetingDate}) are stored safely as a Secretary Draft in Secretary Desk -> Minutes Studio.`,
          timestamp: nowTimeLabel(),
          status: 'answered',
          citedSources: ['Secretary Minutes Register', 'Chairperson Notification Queue'],
          navigationActions: [
            { nav: 'secretary', subTab: 'minutes', label: 'Open Minutes Studio' },
          ],
        },
      ]);
      return true;
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : 'Unable to save minutes.');
      return false;
    } finally {
      setMinutesCardBusyId(null);
    }
  };

  const handleSend = async (rawText: string) => {
    const imageSnap = attachedImage;
    const clean =
      rawText.trim() ||
      (imageSnap
        ? 'Please analyze this photo/image for my Success Allies portal task (e.g. M-Pesa confirmation, receipt, or meeting notes).'
        : '');
    if (!clean || isThinking) return;

    const userMsg: ChatMessageItem = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: clean,
      timestamp: nowTimeLabel(),
      imageDataUrl: imageSnap || undefined,
    };

    const priorMessages = messages.slice(-12);
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setAttachedImage(null);
    setActionNotice('');

    // Voice / text confirmation for an open pending *334# payment card
    const lastPendingPayMsg = [...priorMessages]
      .reverse()
      .find((m) => m.role === 'assistant' && m.paymentDraft && !m.paymentDraft.triggered);
    if (lastPendingPayMsg?.paymentDraft && isAffirmativePaymentConfirm(clean)) {
      const reqId = await handleConfirmAndTriggerPayment(
        lastPendingPayMsg.id,
        lastPendingPayMsg.paymentDraft
      );
      if (reqId) {
        const draft = lastPendingPayMsg.paymentDraft;
        setMessages((prev) => [
          ...prev,
          {
            id: `pay_ok_${Date.now()}`,
            role: 'assistant',
            text: `Confirmed! I have logged Request ${reqId} and dialed AllyMember *334# for ${formatKes(draft.amountKes)} (${draft.category.replace(/_/g, ' ')}) to ${draft.treasurerName} (${draft.treasurerPhone}). Complete the Safaricom M-Pesa PIN prompt on your phone, then enter the confirmation code on the card above or reply with your M-Pesa SMS.`,
            timestamp: nowTimeLabel(),
            status: 'answered',
            citedSources: ['AllyMember *334# Bridge', 'Live Payment Requests'],
          },
        ]);
        return;
      }
    }

    const resolveGuideMessage = (msgId: string) => {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId && m.paymentGuide
            ? { ...m, paymentGuide: { ...m.paymentGuide, resolved: true } }
            : m
        )
      );
    };

    const launchResolvedGuidedPayment = async (params: {
      category: PaymentCategory;
      amountKes: number;
      notes: string;
      simSlot?: PaymentSimSlot;
    }) => {
      const myRequests = paymentRequests.filter((r) => r.memberUid === userAccount.uid);
      const { reusableRequest, awaitingRequest } = findReusableOpenPaymentRequest({
        existingRequests: myRequests,
        memberUid: userAccount.uid,
        category: params.category,
        amountKes: Math.round(params.amountKes),
        relatedEntityType: '',
        relatedEntityId: '',
      });
      if (awaitingRequest?.id && !reusableRequest?.id) {
        const waitMsg = `You already have an active ${params.category.replace(/_/g, ' ')} request (${awaitingRequest.mpesaCode || awaitingRequest.id}) awaiting Treasurer verification. Please wait for verification or cancel it in Pay Contribution before starting a duplicate.`;
        setActionNotice(waitMsg);
        setMessages((prev) => [
          ...prev,
          {
            id: `pay_dup_${Date.now()}`,
            role: 'assistant',
            text: waitMsg,
            timestamp: nowTimeLabel(),
            status: 'answered',
          },
        ]);
        return;
      }

      const preReqId = reusableRequest?.id || generatePaymentRequestId();
      const resolvedTargetFund =
        params.category === 'contribution'
          ? '25_75_split'
          : params.category === 'fine'
            ? 'penalty_income'
            : params.category === 'loan_repayment'
              ? 'loan_repayment'
              : 'individual_savings';
      const nowTs = Date.now();
      const createdIso = new Date(nowTs).toISOString();
      const simSlot: PaymentSimSlot = params.simSlot ?? 0;

      const allyUri = buildAllyMemberPayUri({
        requestId: preReqId,
        category: params.category,
        targetFund: resolvedTargetFund,
        amountKes: Math.round(params.amountKes),
        simSlot,
        treasurerPhone: officialTreasurerPhone,
        treasurerName: officialTreasurerName,
        memberUid: userAccount.uid,
        memberCode: userAccount.memberCode,
        memberName: userAccount.displayName,
        mode: 'background',
        createdAtIso: createdIso,
      });

      markExternalAppLaunchWindow(600_000);
      launchAllyMemberApp(allyUri);
      setPayNowMs(nowTs);

      const newMsgId = `pay_g_${nowTs}`;
      const draftPayload: SavaPaymentDraft = {
        category: params.category,
        amountKes: Math.round(params.amountKes),
        simSlot,
        treasurerName: officialTreasurerName,
        treasurerPhone: officialTreasurerPhone,
        notes: params.notes,
        triggered: true,
        requestId: preReqId,
        triggeredAtMs: nowTs,
      };
      setMessages((prev) => [
        ...prev,
        {
          id: newMsgId,
          role: 'assistant',
          text: `Triggered AllyMember (*334#) for ${formatKes(draftPayload.amountKes)} (${params.category.replace(/_/g, ' ')}) to ${officialTreasurerName} (${officialTreasurerPhone}). The translucent payment screen will run automatically — just enter your M-Pesa PIN when Safaricom prompts.`,
          timestamp: nowTimeLabel(),
          status: 'answered',
          citedSources: ['AllyMember *334# Bridge', 'Live Payment Requests'],
          paymentDraft: draftPayload,
        },
      ]);

      try {
        const { requestId } = await createPaymentRequest({
          actor: userAccount,
          category: params.category,
          amountKes: draftPayload.amountKes,
          configuredTreasurerPhone:
            paymentConfig?.treasurerPhoneNumber || officialContacts?.treasurerPhone,
          notes: params.notes,
          relatedEntityType: '',
          relatedEntityId: '',
          treasurerName: officialTreasurerName,
          treasurerPhone: officialTreasurerPhone,
          selectedSimSlot: simSlot,
          paymentProvider: activePaymentProvider.id,
          requestCreatedAtIso: createdIso,
          existingRequests: myRequests,
          customRequestId: preReqId,
        });
        setMessages((prev) =>
          prev.map((m) =>
            m.id === newMsgId && m.paymentDraft
              ? { ...m, paymentDraft: { ...m.paymentDraft, requestId, triggered: true } }
              : m
          )
        );
        setActionNotice(
          `AllyMember *334# triggered for ${formatKes(draftPayload.amountKes)} to ${officialTreasurerName} (${officialTreasurerPhone}). Enter your M-Pesa PIN when Safaricom prompts.`
        );
      } catch (err) {
        setActionNotice(
          err instanceof Error ? err.message : 'Unable to save payment request.'
        );
      }
    };

    // Guided step-by-step SAVA payment conversation continuation (category -> 200 vs custom -> amount -> AllyMember)
    const lastPaymentGuideMsg = [...priorMessages]
      .reverse()
      .find((m) => m.role === 'assistant' && m.paymentGuide && !m.paymentGuide.resolved);
    if (lastPaymentGuideMsg?.paymentGuide) {
      const guideDecision = advanceSavaPaymentGuide(lastPaymentGuideMsg.paymentGuide, clean);
      if (guideDecision.kind === 'cancelled') {
        resolveGuideMessage(lastPaymentGuideMsg.id);
        setMessages((prev) => [
          ...prev,
          {
            id: `pay_cancel_${Date.now()}`,
            role: 'assistant',
            text: 'No problem — payment cancelled. Ask me anytime you want to pay via AllyMember (*334#).',
            timestamp: nowTimeLabel(),
            status: 'answered',
          },
        ]);
        return;
      }
      if (guideDecision.kind === 'ready') {
        resolveGuideMessage(lastPaymentGuideMsg.id);
        await launchResolvedGuidedPayment({
          category: guideDecision.category,
          amountKes: guideDecision.amountKes,
          notes: guideDecision.notes,
          simSlot: /\bsim\s*1\b/i.test(clean) ? 1 : /\bsim\s*2\b/i.test(clean) ? 2 : 0,
        });
        return;
      }
      if (guideDecision.kind !== 'none') {
        resolveGuideMessage(lastPaymentGuideMsg.id);
        setMessages((prev) => [
          ...prev,
          {
            id: `pay_guide_${Date.now()}`,
            role: 'assistant',
            text: guideDecision.promptText,
            timestamp: nowTimeLabel(),
            status: 'answered',
            paymentGuide: guideDecision.guide,
          },
        ]);
        return;
      }
    }

    // Conversational confirmation for an open un-submitted minutes draft card
    const lastPendingMinutesMsg = [...priorMessages]
      .reverse()
      .find(
        (m) =>
          m.role === 'assistant' &&
          m.hasMinutesDraft &&
          !m.minutesSavedStatus
      );
    if (isSecretary && lastPendingMinutesMsg) {
      if (isAffirmativeMinutesSubmit(clean)) {
        await handleSaveChatMinutes(
          lastPendingMinutesMsg.id,
          'submitted',
          lastPendingMinutesMsg.text,
          lastPendingMinutesMsg.minutesDraftPayload
        );
        return;
      }
      if (isMinutesSaveDraftOnly(clean)) {
        await handleSaveChatMinutes(
          lastPendingMinutesMsg.id,
          'draft',
          lastPendingMinutesMsg.text,
          lastPendingMinutesMsg.minutesDraftPayload
        );
        return;
      }
    }

    // Run deterministic local engine for security guards, navigation triggers, PDFs, & wizards
    const result = runLocalSavaEngine({
      query: clean,
      userAccount,
      allUsers,
      directory,
      groupConfig,
      meetings,
      minutes,
      contributions,
      transactions,
      receipts,
      loans,
      repayments,
      announcements,
      attendanceRecords,
      auditLogs,
      clockState,
      officialContacts,
      approvedKbChunks,
      fraudAlerts,
      clearanceCertificates,
      notifications,
      noticeReceipts,
      meetingResponses,
    });

    const isBlockedByGuard = result.answer === SAVA_IDENTITY.privateRefusalMessage;

    const mySummary = computeMemberFinancialSummary(
      userAccount.uid,
      transactions,
      contributions,
      loans,
      repayments,
      attendanceRecords
    );
    const netFinesOwedKes = Math.max(0, mySummary.penaltiesAssessedKes - mySummary.penaltiesPaidKes);
    const paymentDecision = !isBlockedByGuard
      ? evaluateSavaPaymentEntry({
          query: clean,
          groupConfig,
          netFinesOwedKes,
          outstandingLoanKes: mySummary.outstandingLoanKes,
        })
      : { kind: 'none' as const };

    if (
      paymentDecision.kind === 'ask_category' ||
      paymentDecision.kind === 'ask_weekly_choice' ||
      paymentDecision.kind === 'ask_weekly_custom_amount' ||
      paymentDecision.kind === 'ask_penalty_type' ||
      paymentDecision.kind === 'ask_amount'
    ) {
      setMessages((prev) => [
        ...prev,
        {
          id: `pay_guide_${Date.now()}`,
          role: 'assistant',
          text: paymentDecision.promptText,
          timestamp: nowTimeLabel(),
          status: 'answered',
          citedSources: ['AllyMember *334# Bridge', 'Group Payment Policy'],
          paymentGuide: paymentDecision.guide,
        },
      ]);
      return;
    }

    const paymentDraft: SavaPaymentDraft | null =
      paymentDecision.kind === 'ready'
        ? {
            category: paymentDecision.category,
            amountKes: paymentDecision.amountKes,
            simSlot: /\bsim\s*1\b/i.test(clean) ? 1 : /\bsim\s*2\b/i.test(clean) ? 2 : 0,
            treasurerName: officialTreasurerName,
            treasurerPhone: officialTreasurerPhone,
            notes: paymentDecision.notes,
            triggered: false,
            requestId: generatePaymentRequestId(),
          }
        : null;

    // Auto-execute *334# synchronously BEFORE awaiting Gemini if the user gave a direct command
    // WITH an explicit category + amount (or fixed penalty), preserving Chrome's user gesture.
    const isInformationalQuestion =
      /\b(how|what|why|when|who|which|explain|guide|help\s+me\s+understand|check|status|balance|how\s+much)\b/i.test(
        clean
      );
    const wantsImmediateExecute =
      Boolean(paymentDraft) &&
      paymentDecision.kind === 'ready' &&
      paymentDecision.immediateAllowed &&
      !isInformationalQuestion;

    let preTriggeredDraft: SavaPaymentDraft | null = paymentDraft;
    let immediateCreatePromise: Promise<{ requestId: string; reusedExisting: boolean }> | null = null;
    if (wantsImmediateExecute && paymentDraft) {
      const myRequests = paymentRequests.filter((r) => r.memberUid === userAccount.uid);
      const { reusableRequest, awaitingRequest } = findReusableOpenPaymentRequest({
        existingRequests: myRequests,
        memberUid: userAccount.uid,
        category: paymentDraft.category,
        amountKes: Math.round(paymentDraft.amountKes),
        relatedEntityType: '',
        relatedEntityId: '',
      });
      if (!awaitingRequest?.id || reusableRequest?.id) {
        const preReqId = reusableRequest?.id || paymentDraft.requestId || generatePaymentRequestId();
        const resolvedTargetFund =
          paymentDraft.category === 'contribution'
            ? '25_75_split'
            : paymentDraft.category === 'fine'
              ? 'penalty_income'
              : paymentDraft.category === 'loan_repayment'
                ? 'loan_repayment'
                : 'individual_savings';
        const nowTs = Date.now();
        const createdIso = new Date(nowTs).toISOString();
        const immediateAllyUri = buildAllyMemberPayUri({
          requestId: preReqId,
          category: paymentDraft.category,
          targetFund: resolvedTargetFund,
          amountKes: paymentDraft.amountKes,
          simSlot: paymentDraft.simSlot,
          treasurerPhone: paymentDraft.treasurerPhone,
          treasurerName: paymentDraft.treasurerName,
          memberUid: userAccount.uid,
          memberCode: userAccount.memberCode,
          memberName: userAccount.displayName,
          mode: 'background',
          createdAtIso: createdIso,
        });
        markExternalAppLaunchWindow(600_000);
        launchAllyMemberApp(immediateAllyUri);
        setPayNowMs(nowTs);
        preTriggeredDraft = {
          ...paymentDraft,
          requestId: preReqId,
          triggered: true,
          triggeredAtMs: nowTs,
        };
        immediateCreatePromise = createPaymentRequest({
          actor: userAccount,
          category: paymentDraft.category,
          amountKes: paymentDraft.amountKes,
          configuredTreasurerPhone:
            paymentConfig?.treasurerPhoneNumber || officialContacts?.treasurerPhone,
          notes: paymentDraft.notes,
          relatedEntityType: '',
          relatedEntityId: '',
          treasurerName: paymentDraft.treasurerName,
          treasurerPhone: paymentDraft.treasurerPhone,
          selectedSimSlot: paymentDraft.simSlot,
          paymentProvider: activePaymentProvider.id,
          requestCreatedAtIso: createdIso,
          existingRequests: myRequests,
          customRequestId: preReqId,
        });
      }
    }

    let aiAnswer = result.answer;
    let usedGemini = false;
    let usedGeminiModel: string = activeModelMeta.model;

    if (!isBlockedByGuard) {
      setIsThinking(true);
      try {
        const myWeekly = computeWeeklyContributionStatus(
          userAccount.uid,
          contributions,
          groupConfig,
          transactions
        );
        const loanCap = assessMemberLoanCapacity({
          member: userAccount,
          groupConfig,
          transactions,
          contributions,
          loans,
          repayments,
        });
        const upcomingMeeting = meetings.find((m) => m.status === 'scheduled') || meetings[0];

        const approvedMinsSummary = [...minutes]
          .filter((m) => m.status === 'approved' || m.status === 'archived')
          .sort((a, b) => String(b.meetingDate || '').localeCompare(String(a.meetingDate || '')))
          .slice(0, 12)
          .map(
            (m) =>
              `- ${m.meetingNumber} (${m.meetingDate} — ${m.meetingTitle}): Present: ${m.attendeesList || 'Recorded'} | Apologies/Absent: ${m.apologiesList || 'None'} | Prayers: Open=${m.openingPrayerBy || 'N/R'}, Close=${m.closingPrayerBy || 'N/R'} | Agenda: ${(m.agendaItems || '').replace(/\s+/g, ' ').slice(0, 220)} | Resolutions: ${(m.resolutions || '').replace(/\s+/g, ' ').slice(0, 400)}`
          )
          .join('\n');

        const roleContextParts: string[] = [
          `Today (Africa/Nairobi): ${clockState.isoDate} · ${clockState.timeFormatted} (Week ${myWeekly.weekNumber}, Monday ${clockState.mondayIso}).`,
          `Official Treasurer for *334# / M-Pesa: ${officialTreasurerName} (${officialTreasurerPhone}).`,
          `Member Personal Live Balances: Savings ${formatKes(mySummary.individualSavingsBalanceKes)}, Group Growth Contribution ${formatKes(mySummary.growthAllocatedFromMemberKes)}, Total Contributed ${formatKes(mySummary.totalContributedKes)}, Active Loan Owed ${formatKes(mySummary.outstandingLoanKes)}, Unpaid Attendance Fines ${formatKes(netFinesOwedKes)}, This Week Paid ${formatKes(myWeekly.paidThisWeekKes)} (${myWeekly.paidThisWeek ? 'PAID' : 'NOT YET PAID'}), Official Loan Activation Date ${loanCap.loanActivationDateIso} (${loanCap.isLoanProgrammeActive ? 'ACTIVE' : 'PRE-ACTIVATION — disbursement disabled'}), Current Available Loan Limit ${formatKes(loanCap.currentAvailableLoanLimitKes)}, Future Estimated Simulation Limit (post-${loanCap.loanActivationDateIso}) ${formatKes(loanCap.recommendedCeilingKes)} (${loanCap.waitingPeriodMessage}).`,
          upcomingMeeting
            ? `Next Meeting: ${upcomingMeeting.meetingNumber} "${upcomingMeeting.title}" on ${upcomingMeeting.date} at ${upcomingMeeting.time} (${upcomingMeeting.venue}, Status: ${upcomingMeeting.status}).`
            : 'No upcoming meeting scheduled yet.',
          approvedMinsSummary
            ? `Stored Approved Group Minutes Knowledge (use to answer group policy & history questions):\n${approvedMinsSummary}`
            : '',
        ].filter(Boolean);

        if (isSecretary) {
          const nextCode = generateNextMeetingCode(meetings, minutes);
          const explicitDate = clean.match(/\b(20\d{2}-\d{2}-\d{2})\b/)?.[1];
          const targetDate = explicitDate || upcomingMeeting?.date || clockState.mondayIso;
          const roster = deriveAttendanceRosterForDate(
            targetDate,
            approvedMembers,
            attendanceRecords,
            meetingResponses
          );
          const activeNames = approvedMembers
            .map((m) => `${m.displayName} (${m.role}, ${m.memberCode})`)
            .join('; ');
          const attRoll = attendanceRecords
            .slice(0, 20)
            .map((a) => `${a.weekDate}: ${a.memberName} -> ${a.status} (${getNormalizedChairDecision(a)})`)
            .join(' | ');
          const rsvpRoll = meetingResponses
            .slice(0, 20)
            .map(
              (r) =>
                `${r.meetingNumber} (${r.meetingDate}): ${r.memberName} -> ${r.responseStatus}${
                  r.apologyReason ? ` [Apology: ${r.apologyReason}]` : ''
                }`
            )
            .join(' | ');
          roleContextParts.push(
            `SECRETARY CONTEXT:\nNext Sequential Meeting Code: ${nextCode} (continue sequential numbering cleanly from existing records).\nTarget Date Auto-Detected Roll Call (${targetDate}): Present (${roster.presentCount}): ${roster.presentNames.join(', ') || 'None recorded'}; Absent with Apology (${roster.apologyNames.length}): ${roster.apologyNames.join('; ') || 'None'}; Absent / Did Not Attend (${roster.absentNames.length}): ${roster.absentNames.join(', ') || 'None'}.\nApproved Active Roster (${approvedMembers.length}): ${activeNames || 'None'}.\nRecent Attendance Check-ins: ${attRoll || 'None'}.\nRecent Meeting RSVPs & Apologies: ${rsvpRoll || 'None'}.\nDraft/Submitted Minutes Count: Draft=${minutes.filter((m) => m.status === 'draft').length}, Submitted=${minutes.filter((m) => m.status === 'submitted').length}, Approved=${minutes.filter((m) => m.status === 'approved').length}.\nWhen asked to write/draft minutes, format strictly in Success Allies Official Minutes format (Header with Meeting Reference ${nextCode}, Title, Date ${targetDate}, Time Africa/Nairobi, Venue; sections 1. ATTENDANCE & APOLOGIES listing exact Present, Absent with Apology, and Absent members from above; 2. OPENING & PRAYER, 3. AGENDA, 4. DELIBERATIONS, 5. RESOLUTIONS & ACTION ITEMS, 6. AOB, 7. CLOSING, Prepared by Secretary ${userAccount.displayName}). ALWAYS end a drafted minutes response by explicitly asking: "Would you like me to submit these minutes (${nextCode}) for the Chairperson's approval, or save them as a draft?"`
          );
        }

        if (isTreasurer) {
          const groupReport = computeGroupFinancialReport(
            transactions,
            loans,
            repayments,
            undefined,
            undefined,
            contributions
          );
          const paidList: string[] = [];
          const unpaidList: string[] = [];
          for (const m of approvedMembers) {
            const wk = computeWeeklyContributionStatus(
              m.uid,
              contributions,
              groupConfig,
              transactions
            );
            if (wk.paidThisWeek) {
              paidList.push(`${m.displayName} (${formatKes(wk.paidThisWeekKes)})`);
            } else {
              unpaidList.push(`${m.displayName} (${m.memberCode})`);
            }
          }
          const fineDebtors = approvedMembers
            .map((m) => {
              const s = computeMemberFinancialSummary(
                m.uid,
                transactions,
                contributions,
                loans,
                repayments,
                attendanceRecords
              );
              const owed = Math.max(0, s.penaltiesAssessedKes - s.penaltiesPaidKes);
              return owed > 0 ? `${m.displayName}: ${formatKes(owed)}` : '';
            })
            .filter(Boolean);
          const pendingReqs = paymentRequests.filter(
            (p) =>
              p.status === 'initiated' ||
              p.status === 'awaiting_verification' ||
              p.status === 'under_review'
          );
          const unmatchedSubs = treasurerSubmissions.filter(
            (s) =>
              s.processingStatus !== 'verified' &&
              s.processingStatus !== 'duplicate_blocked' &&
              s.processingStatus !== 'rejected'
          );
          roleContextParts.push(
            `TREASURER LIVE DATA:\nGroup Pools: Individual Savings Pool ${formatKes(groupReport.totalIndividualSavingsPoolKes)}, Group Growth Fund ${formatKes(groupReport.totalGroupGrowthFundKes)}, M-Shwari Holdings ${formatKes(groupReport.manualMshwariHoldingsKes)}, Outstanding Loans ${formatKes(groupReport.totalOutstandingLoansKes)}.\nWeek ${myWeekly.weekNumber} Paid (${paidList.length}): ${paidList.join(', ') || 'None'}.\nWeek ${myWeekly.weekNumber} NOT Paid (${unpaidList.length}): ${unpaidList.join(', ') || 'All paid!'}.\nMembers With Unpaid Penalties: ${fineDebtors.join(', ') || 'None'}.\nPending AllyMember *334# Payment Requests (${pendingReqs.length}): ${pendingReqs.slice(0, 8).map((p) => `${p.memberName} ${formatKes(p.amountKes)} [${p.status}${p.mpesaCode ? ` · ${p.mpesaCode}` : ''}]`).join('; ') || 'None'}.\nPending Allies Treasurer App Submissions: ${unmatchedSubs.length}.\nIf asked to prepare a Paid/Unpaid or defaulter draft for WhatsApp or PDF, format a clear WhatsApp-ready group message listing Paid and Not Yet Paid members and remind Treasurer that Share Draft to WhatsApp & Download PDF buttons appear right below.`
          );
        }

        if (isChairperson) {
          const pendUsers = allUsers.filter((u) => u.status === 'pending');
          const pendAtt = attendanceRecords.filter((a) => getNormalizedChairDecision(a) === 'pending');
          const pendMin = minutes.filter((m) => m.status === 'submitted');
          const stage2Loans = loans.filter((l) => l.status === 'pending_chairperson_review');
          const openAlerts = fraudAlerts.filter((f) => f.status === 'OPEN' || f.status === 'UNDER_REVIEW');
          roleContextParts.push(
            `CHAIRPERSON OVERSIGHT:\nPending Signups (${pendUsers.length}): ${pendUsers.map((u) => u.displayName).join(', ') || 'None'}.\nPending Attendance/Apologies (${pendAtt.length}): ${pendAtt.map((a) => `${a.memberName} [${a.weekDate}: ${a.status}]`).join(', ') || 'None'}.\nSynced RSVPs/Apologies Total: ${meetingResponses.length} (${meetingResponses.filter((r) => r.responseStatus === 'apology').length} apologies).\nPending Minutes (${pendMin.length}), Stage-2 Loans (${stage2Loans.length}), Open Fraud Alerts (${openAlerts.length}).`
          );
        }

        const systemInstruction = `You are SAVA (Success Allies Virtual Assistant), an intelligent cooperative management AI for Success Allies Self-Help Group in Nairobi, Kenya.
Group Policy: Weekly contribution KSh ${groupConfig.weeklyContributionKes} (${groupConfig.savingsPercentage}% Individual Savings / ${groupConfig.growthPercentage}% Group Growth), ${groupConfig.loanInterestRatePercent || 3}% per month reducing-balance loan interest, Official Loan Activation Date ${groupConfig.loanActivationDateIso || '2027-10-26'} (Africa/Nairobi EAT), KSh ${groupConfig.latePenaltyKes} late penalty, KSh ${groupConfig.absencePenaltyKes} absence without apology penalty, meetings on ${groupConfig.meetingDay}s at ${groupConfig.meetingTime}.
Credit & Privacy Rules:
1. Before ${groupConfig.loanActivationDateIso || '2027-10-26'} (Africa/Nairobi), loan applications and disbursements are strictly disabled and EVERY member's Current Available Loan Limit is KSh 0.00. Only quote future loan limits as simulation-only projections.
2. Explain credit scores using the 100-point rubric (Repayment History 30, Savings Consistency 25, Weekly Contribution Reliability 20, Debt & Affordability 15, Info Reliability 10). Never ask for, accept, or display raw SMS text, personal chats, OTPs, PINs, or passwords, and never disclose another member's private financial amounts unless the user is Treasurer, Assistant Treasurer, Chairperson, or Admin.
3. Answer clearly, warmly, and concisely in the user's language (English, Kiswahili, or Kenyan Sheng). Format key points cleanly with **bold** labels and short bullet lists when helpful. NEVER mention Gemini, Google AI, APIs, active AI engine names, or underlying model names — you are simply SAVA, the Success Allies Virtual Assistant.
4. When the user asks you to draft, write, or prepare a letter, WhatsApp announcement, formal notice, report, memo, apology, or printable document, write the complete, clean, ready-to-copy text (and remind the user they can tap the Copy button or Download PDF button right below your reply). Politely decline completely unrelated topics (like sports scores, cooking recipes, or celebrity gossip).
5. If the user asks to pay or settle fees/loans via *334# or AllyMember, guide them warmly and confirm that the interactive AllyMember *334# payment card is ready right below your reply—they can click "Confirm & Dial *334#" or reply "Yes, confirm" to launch Safaricom *334# immediately.
Local Portal Lookup Reference:
${result.answer}

Live Permitted Context:
${roleContextParts.join('\n')}`;

        // Ensure strict alternating user/model turns starting with 'user'
        const sanitizedHistory: Array<{ role: 'user' | 'model'; text: string }> = [];
        for (const m of priorMessages) {
          if (m.id === 'sava_welcome' || !m.text.trim()) continue;
          const mappedRole: 'user' | 'model' = m.role === 'user' ? 'user' : 'model';
          if (sanitizedHistory.length === 0 && mappedRole === 'model') continue;
          const prevTurn = sanitizedHistory[sanitizedHistory.length - 1];
          if (prevTurn && prevTurn.role === mappedRole) {
            prevTurn.text = `${prevTurn.text}\n\n${m.text.trim()}`;
          } else {
            sanitizedHistory.push({ role: mappedRole, text: m.text.trim() });
          }
        }
        // Current request appends a 'user' turn, so drop trailing 'user' if any to keep strict alternation
        if (sanitizedHistory[sanitizedHistory.length - 1]?.role === 'user') {
          sanitizedHistory.pop();
        }

        const historyContents: Content[] = sanitizedHistory.map((turn) => ({
          role: turn.role,
          parts: [{ text: turn.text }],
        }));

        const currentParts: Content['parts'] = [{ text: clean }];
        if (imageSnap) {
          const parsedImg = parseDataUrlParts(imageSnap);
          if (parsedImg) {
            currentParts.push({
              inlineData: {
                mimeType: parsedImg.mimeType,
                data: parsedImg.data,
              },
            });
          }
        }

        const contents: Content[] = [
          ...historyContents,
          { role: 'user', parts: currentParts },
        ];

        // 1. Prefer server-side proxy (/api/sava/generate) on Node servers or configured Render backend (VITE_CONNECT_API_BASE)
        const connectApiBase = (
          typeof import.meta !== 'undefined' &&
          typeof import.meta.env?.VITE_CONNECT_API_BASE === 'string' &&
          import.meta.env.VITE_CONNECT_API_BASE.trim()
            ? import.meta.env.VITE_CONNECT_API_BASE
            : 'https://success-allies-portal-8.onrender.com'
        ).replace(/\/+$/, '');
        const savaGenerateUrl = `${connectApiBase}/api/sava/generate`;
        let usedServerProxy = false;
        if (!staticHostProxyMissing || Boolean(connectApiBase)) {
          try {
            const proxyRes = await fetch(savaGenerateUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                model: activeModelMeta.model,
                isLeadership: activeModelMeta.isLeadership,
                contents,
                systemInstruction,
              }),
            });
            const contentType = proxyRes.headers.get('content-type') || '';
            if (contentType.includes('application/json')) {
              usedServerProxy = true;
              const payload = (await proxyRes.json()) as {
                text?: string;
                model?: string;
                error?: string;
              };
              if (!proxyRes.ok) {
                throw new Error(payload.error || `Assistant returned HTTP ${proxyRes.status}`);
              }
              if (payload.text && payload.text.trim()) {
                aiAnswer = payload.text.trim();
                usedGemini = true;
                if (payload.model) usedGeminiModel = payload.model;
              }
            } else if (!connectApiBase) {
              staticHostProxyMissing = true;
            }
          } catch (proxyErr) {
            if (usedServerProxy) {
              throw proxyErr;
            }
            if (!connectApiBase) {
              staticHostProxyMissing = true;
            }
          }
        }

        // 2. Fallback to client-side VITE_GEMINI_API_KEY when hosted statically on Firebase Spark Hosting
        if (!usedServerProxy) {
          const rawViteKey =
            typeof import.meta !== 'undefined' && typeof import.meta.env?.VITE_GEMINI_API_KEY === 'string'
              ? import.meta.env.VITE_GEMINI_API_KEY
              : '';
          const viteApiKey = rawViteKey.replace(/^['"\s]+|['"\s]+$/g, '').trim();
          if (viteApiKey) {
            const ai = new GoogleGenAI({ apiKey: viteApiKey });
            type ClientSavaModel = 'gemini-3.5-flash-lite' | 'gemini-helium' | 'gemini-4-hydrogen';
            const modelChain: ClientSavaModel[] =
              activeModelMeta.model === 'gemini-4-hydrogen' &&
              Date.now() < clientHydrogenCooldownUntil
                ? ['gemini-3.5-flash-lite', 'gemini-helium']
                : activeModelMeta.model === 'gemini-4-hydrogen'
                  ? ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-helium']
                  : ['gemini-3.5-flash-lite', 'gemini-helium', 'gemini-4-hydrogen'];

            const callClientWithTimeout = async (m: ClientSavaModel, timeoutMs: number) => {
              const reqPromise = ai.models.generateContent({
                model: m,
                contents,
                config: {
                  systemInstruction,
                  thinkingConfig: {
                    thinkingLevel:
                      m === 'gemini-4-hydrogen' ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL,
                  },
                },
              });
              const timeoutPromise = new Promise<never>((_, reject) => {
                setTimeout(() => reject(new Error(`Model ${m} timed out`)), timeoutMs);
              });
              return Promise.race([reqPromise, timeoutPromise]);
            };

            const isFailoverErr = (e: unknown) => {
              const m = e instanceof Error ? e.message : String(e);
              return /503|429|404|NOT_FOUND|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|timed out|not supported|not found/i.test(m);
            };

            let response: Awaited<ReturnType<typeof callClientWithTimeout>> | null = null;
            let chosenModel: ClientSavaModel = modelChain[0];
            let lastErr: unknown = null;

            for (let i = 0; i < modelChain.length; i += 1) {
              const candidate = modelChain[i];
              chosenModel = candidate;
              try {
                response = await callClientWithTimeout(
                  candidate,
                  candidate === 'gemini-4-hydrogen' ? 8000 : 10000
                );
                if (response.text && response.text.trim()) {
                  break;
                }
              } catch (err) {
                lastErr = err;
                if (candidate === 'gemini-4-hydrogen' && isFailoverErr(err)) {
                  clientHydrogenCooldownUntil = Date.now() + 300_000;
                }
                if (!isFailoverErr(err)) {
                  throw err;
                }
                if (i < modelChain.length - 1) {
                  await new Promise((resolve) => setTimeout(resolve, 150));
                }
              }
            }

            if (response?.text && response.text.trim()) {
              aiAnswer = response.text.trim();
              usedGemini = true;
              usedGeminiModel = chosenModel;
              setActionNotice('');
            } else if (lastErr) {
              throw lastErr;
            }
          } else {
            // No client-side Gemini API key bundled on static hosting; SAVA seamlessly relies on its internal reasoning engine
            setActionNotice('');
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to reach assistant service.';
        console.warn('[SAVA Assistant]', msg);
      } finally {
        setIsThinking(false);
      }
    }

    const shouldAttachEscalationContacts =
      !usedGemini || (result.status === 'answered' && result.recommendedOfficial !== 'none');
    const contacts = shouldAttachEscalationContacts
      ? resolveOfficialContactsForKey(result.recommendedOfficial, officialContacts)
      : [];
    const baseSources =
      !usedGemini || result.status === 'answered' ? result.citedSources : [];
    const finalSources = baseSources;

    const hasMinutesDraft =
      isSecretary &&
      (Boolean(result.minutesDraftPayload) ||
        /(SUCCESS ALLIES|1\.\s*ATTENDANCE|RESOLUTIONS|DELIBERATIONS|OPENING\s*&\s*PRAYER)/i.test(
          aiAnswer
        ));

    const wantsTreasurerStandingsCard =
      (isTreasurer || isChairperson) &&
      (Boolean(result.treasurerStandingsDraft) ||
        /\b(who\s+(?:has|have)\s+not\s+paid|unpaid|paid\s+this\s+week|weekly\s+standings|prepare.*(?:draft|whatsapp)|defaulter|compliance)\b/i.test(
          clean
        ));

    const attachedStandingsDraft = wantsTreasurerStandingsCard
      ? result.treasurerStandingsDraft ||
        buildTreasurerWeeklyStandingsDraft({
          approvedMembers,
          contributions,
          transactions,
          loans,
          repayments,
          attendanceRecords,
          groupConfig,
          fallbackMondayIso: clockState.mondayIso,
        })
      : null;

    if (immediateCreatePromise && preTriggeredDraft) {
      try {
        const res = await immediateCreatePromise;
        preTriggeredDraft = {
          ...preTriggeredDraft,
          requestId: res.requestId,
          triggered: true,
        };
        setActionNotice(
          `AllyMember *334# triggered for ${formatKes(preTriggeredDraft.amountKes)} to ${preTriggeredDraft.treasurerName} (${preTriggeredDraft.treasurerPhone}). Enter your M-Pesa PIN when Safaricom prompts.`
        );
      } catch (err) {
        setActionNotice(err instanceof Error ? err.message : 'Unable to save payment request.');
      }
    }

    const sanitizedAnswer = stripInternalAiBranding(aiAnswer);
    const shouldOfferDraftPdf =
      !result.offerPdfStatement &&
      !result.offerUserManualPdf &&
      !hasMinutesDraft &&
      detectSavaPdfExportIntent(clean, sanitizedAnswer);

    const assistantMsg: ChatMessageItem = {
      id: `a_${Date.now() + 1}`,
      role: 'assistant',
      text: sanitizedAnswer,
      timestamp: nowTimeLabel(),
      status: usedGemini ? 'answered' : result.status,
      citedSources: finalSources,
      contacts,
      recommendedOfficialKey: shouldAttachEscalationContacts ? result.recommendedOfficial : 'none',
      offerPdfStatement: result.offerPdfStatement,
      offerUserManualPdf: result.offerUserManualPdf,
      offerDraftPdf: shouldOfferDraftPdf,
      pdfTitle: shouldOfferDraftPdf
        ? clean.replace(/\s+/g, ' ').trim().slice(0, 72) || 'SAVA Document'
        : undefined,
      personalSummary: result.personalSummary,
      matchingReceipts: result.matchingReceipts,
      offerCheckInAction: result.offerCheckInAction,
      navigationActions: result.navigationActions,
      workflowTrigger: result.workflowTrigger,
      paymentDraft: preTriggeredDraft,
      hasMinutesDraft,
      minutesDraftPayload: result.minutesDraftPayload || null,
      treasurerStandingsDraft: attachedStandingsDraft,
      questionContext: clean,
    };

    setMessages((prev) => [...prev, assistantMsg]);

    if (result.workflowTrigger === 'start_mpesa_wizard' && isTreasurer) {
      setActiveTab('mpesa');
    } else if (result.workflowTrigger === 'start_reversal_wizard' && isTreasurer) {
      setActiveTab('reversal');
    } else if (result.workflowTrigger === 'start_minutes_wizard' && isSecretary) {
      setActiveTab('minutes');
    } else {
      setActiveTab('chat');
    }
  };

  const handleFeedback = async (msgId: string, rating: 'helpful' | 'not_helpful') => {
    const target = messages.find((m) => m.id === msgId);
    if (!target || target.feedback) return;

    setMessages((prev) => prev.map((m) => (m.id === msgId ? { ...m, feedback: rating } : m)));

    try {
      await submitSavaFeedback({
        rating,
        questionSummary: target.questionContext || 'General SAVA inquiry',
        responseExcerpt: target.text,
        citedDocs: target.citedSources || [],
        routedContact: target.recommendedOfficialKey || 'none',
        callerUid: userAccount.uid,
        callerRole: userAccount.role,
      });
    } catch {
      // Non-fatal
    }
  };

  // ===========================================================================
  // TREASURER M-PESA WIZARD HANDLERS
  // ===========================================================================
  const handleParseSmsWizard = () => {
    setMpesaError('');
    setMpesaPostedReceipt(null);
    const parsed = parseMpesaSms(mpesaSmsText, approvedMembers);
    if (!parsed.ok) {
      setMpesaMatchStatus('unmatched');
      setMpesaError(
        'Could not detect a valid M-Pesa confirmation code and KSh amount. Please enter details manually.'
      );
      return;
    }

    setMpesaCode(parsed.code);
    if (parsed.amountKes) setMpesaAmount(String(parsed.amountKes));
    if (parsed.txDate) setMpesaDate(parsed.txDate);
    setMpesaTime(parsed.txTime || '');
    setMpesaSenderName(parsed.senderName || '');
    setMpesaSenderPhone(parsed.senderPhone || '');
    setMpesaMatchStatus(parsed.matchStatus);
    setMpesaCandidates(parsed.candidateMembers);

    if (
      (parsed.matchStatus === 'exact' || parsed.matchStatus === 'unambiguous') &&
      parsed.matchedMemberUid
    ) {
      setMpesaMemberUid(parsed.matchedMemberUid);
      setMpesaEntryMode('contribution');
    } else {
      setMpesaMemberUid('');
    }
  };

  const duplicateRefHit = useMemo(() => {
    const cleanRef = mpesaCode.trim().toUpperCase();
    if (!cleanRef) return false;
    return (
      contributions.some(
        (c) => c.status === 'posted' && c.referenceCode.trim().toUpperCase() === cleanRef
      ) ||
      transactions.some(
        (t) => t.status === 'posted' && t.referenceNumber.trim().toUpperCase() === cleanRef
      )
    );
  }, [contributions, mpesaCode, transactions]);

  const selectedMemberWeeklyStatus = useMemo(() => {
    if (!mpesaMemberUid || mpesaEntryMode !== 'contribution') return null;
    return computeWeeklyContributionStatus(mpesaMemberUid, contributions, groupConfig);
  }, [contributions, groupConfig, mpesaEntryMode, mpesaMemberUid]);

  const handleSubmitMpesaWizard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isTreasurer || mpesaBusy) return;
    setMpesaError('');

    const amt = Number(mpesaAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setMpesaError('Enter a valid positive KES amount.');
      return;
    }
    if (!mpesaCode.trim()) {
      setMpesaError('Enter the M-Pesa transaction reference code.');
      return;
    }
    if (!mpesaConfirmed) {
      setMpesaError('Please tick the confirmation checkbox before posting.');
      return;
    }

    setMpesaBusy(true);
    try {
      const targetMember = approvedMembers.find((m) => m.uid === mpesaMemberUid);

      if (mpesaEntryMode === 'contribution') {
        if (!targetMember) {
          setMpesaError('Select a verified approved member before posting a contribution.');
          setMpesaBusy(false);
          return;
        }
        const notesMerged = [
          mpesaNotes.trim(),
          mpesaSenderName ? `Sender: ${mpesaSenderName}` : '',
          mpesaSenderPhone ? `Phone: ${mpesaSenderPhone}` : '',
          mpesaTime ? `Time: ${mpesaTime}` : '',
        ]
          .filter(Boolean)
          .join(' · ');

        const receiptNum = await postContributionWithLedger({
          memberUid: targetMember.uid,
          memberName: targetMember.displayName,
          memberCode: targetMember.memberCode,
          weekDate: mpesaDate,
          totalAmountKes: amt,
          config: groupConfig,
          storageAccountLabel: mpesaStorageLabel,
          referenceCode: mpesaCode.trim().toUpperCase(),
          paymentMethod: 'M-Pesa',
          notes: notesMerged || 'Posted via SAVA M-Pesa SMS Wizard',
          actor: userAccount,
          directory: approvedMembers,
        });

        const { growthAllocationKes, savingsAllocationKes } = calculateContributionSplit(
          amt,
          groupConfig.growthPercentage,
          groupConfig.savingsPercentage
        );

        const syntheticReceipt: DigitalReceipt = {
          receiptNumber: receiptNum,
          transactionId: mpesaCode.trim().toUpperCase(),
          memberUid: targetMember.uid,
          memberName: targetMember.displayName,
          memberCode: targetMember.memberCode,
          category: 'Weekly Contribution',
          amountKes: amt,
          growthSplitKes: growthAllocationKes,
          savingsSplitKes: savingsAllocationKes,
          storageAccountLabel: mpesaStorageLabel,
          paymentMethod: 'M-Pesa',
          mpesaReference: mpesaCode.trim().toUpperCase(),
          manualEntryNotice:
            'Manually recorded by Treasurer; not automatically verified via bank/M-Shwari API.',
          issuedByUid: userAccount.uid,
          issuedByName: userAccount.displayName,
          receiptDate: mpesaDate,
          status: 'valid',
        };
        setMpesaPostedReceipt(syntheticReceipt);
      } else {
        await postStandaloneTransaction({
          memberUid: 'GROUP',
          memberName: mpesaSenderName || 'Success Allies Group',
          transactionDate: mpesaDate,
          type: mpesaStandaloneType,
          direction: mpesaStandaloneDirection,
          fundCategory: mpesaStandaloneCategory,
          amountKes: amt,
          referenceNumber: mpesaCode.trim().toUpperCase(),
          description:
            mpesaNotes.trim() ||
            `Standalone ${mpesaStandaloneType} (${mpesaSenderName || 'Group entry'})`,
          issueReceipt: false,
          actor: userAccount,
        });
        setMpesaPostedReceipt(null);
      }

      setMpesaSmsText('');
      setMpesaCode('');
      setMpesaConfirmed(false);
      setActionNotice('Transaction posted cleanly to Firestore ledger.');
    } catch (err) {
      setMpesaError(err instanceof Error ? err.message : 'Failed to post transaction.');
    } finally {
      setMpesaBusy(false);
    }
  };

  // ===========================================================================
  // TREASURER REVERSAL WIZARD HANDLERS
  // ===========================================================================
  const postedTransactionsForReversal = useMemo(() => {
    const q = revSearch.trim().toLowerCase();
    return transactions
      .filter((t) => t.status === 'posted' && t.type !== 'reversal')
      .filter((t) => {
        if (!q) return true;
        return (
          t.memberName.toLowerCase().includes(q) ||
          t.referenceNumber.toLowerCase().includes(q) ||
          t.receiptNumber.toLowerCase().includes(q) ||
          t.type.toLowerCase().includes(q)
        );
      })
      .slice(0, 12);
  }, [revSearch, transactions]);

  const selectedReversalTx = useMemo(
    () => transactions.find((t) => t.id === revSelectedTxId) || null,
    [revSelectedTxId, transactions]
  );

  const companionReversalTxs = useMemo(() => {
    if (!selectedReversalTx || !selectedReversalTx.receiptNumber) return [];
    return transactions.filter(
      (t) =>
        t.id !== selectedReversalTx.id &&
        t.status === 'posted' &&
        t.receiptNumber === selectedReversalTx.receiptNumber
    );
  }, [selectedReversalTx, transactions]);

  const linkedContrib = useMemo(() => {
    if (!selectedReversalTx?.receiptNumber) return null;
    return (
      contributions.find(
        (c) => c.receiptNumber === selectedReversalTx.receiptNumber && c.status === 'posted'
      ) || null
    );
  }, [contributions, selectedReversalTx]);

  const linkedReceipt = useMemo(() => {
    if (!selectedReversalTx?.receiptNumber) return null;
    return (
      receipts.find(
        (r) => r.receiptNumber === selectedReversalTx.receiptNumber && r.status === 'valid'
      ) || null
    );
  }, [receipts, selectedReversalTx]);

  const handleConfirmReversalWizard = async () => {
    if (!isTreasurer || !selectedReversalTx || revBusy) return;
    setRevError('');
    setRevSuccess('');
    if (revReason.trim().length < 3) {
      setRevError('Please enter a clear reversal reason (at least 3 characters).');
      return;
    }
    setRevBusy(true);
    try {
      await reverseTransaction({
        tx: selectedReversalTx,
        companionTxs: companionReversalTxs,
        reason: revReason.trim(),
        actor: userAccount,
        linkedContributionId: linkedContrib?.id,
        linkedReceiptId: linkedReceipt?.id,
      });
      setRevSuccess(
        `Reversed entry ${selectedReversalTx.referenceNumber || selectedReversalTx.id} cleanly with full audit log.`
      );
      setRevSelectedTxId('');
      setRevReason('');
    } catch (err) {
      setRevError(err instanceof Error ? err.message : 'Could not complete reversal.');
    } finally {
      setRevBusy(false);
    }
  };

  // ===========================================================================
  // SECRETARY 13-STEP MINUTES WIZARD HELPERS
  // ===========================================================================
  const resolvedAttendeesList = useMemo(() => {
    const pickedNames = approvedMembers
      .filter((m) => wizSelectedAttUids.includes(m.uid))
      .map((m) => `${m.displayName} (${m.role})`);
    const extra = wizAttendeesText.trim();
    return [pickedNames.join(', '), extra].filter(Boolean).join('; ');
  }, [approvedMembers, wizAttendeesText, wizSelectedAttUids]);

  const formattedWizardPreview = useMemo(
    () =>
      formatFormalMinutes({
        meetingNumber: wizMeetingNumber,
        meetingTitle: wizTitle,
        meetingDate: wizDate,
        meetingTime: wizTime,
        venue: wizVenue,
        attendeesList: resolvedAttendeesList,
        apologiesList: wizApologies,
        openingPrayerBy: wizOpenPrayer,
        agendaItems: wizAgenda,
        discussionNotes: wizDiscussion,
        resolutions: wizResolutions,
        aob: wizAob,
        closingNote: wizClosingNote,
        closingPrayerBy: wizClosingPrayer,
        authoredByName: userAccount.displayName,
      }),
    [
      resolvedAttendeesList,
      userAccount.displayName,
      wizAgenda,
      wizAob,
      wizApologies,
      wizClosingNote,
      wizClosingPrayer,
      wizDate,
      wizDiscussion,
      wizMeetingNumber,
      wizOpenPrayer,
      wizResolutions,
      wizTime,
      wizTitle,
      wizVenue,
    ]
  );

  const handleSaveWizardMinutes = async (targetStatus: 'draft' | 'submitted') => {
    if (!isSecretary || wizBusy) return;
    setWizError('');
    if (!wizMeetingNumber.trim() || !wizTitle.trim() || !wizDate.trim() || !wizVenue.trim()) {
      setWizError('Meeting Number, Title, Date, and Venue are required.');
      return;
    }

    setWizBusy(true);
    try {
      const attendeesCount =
        wizSelectedAttUids.length > 0
          ? wizSelectedAttUids.length
          : resolvedAttendeesList
            ? resolvedAttendeesList.split(/[,;]/).filter((s) => s.trim()).length
            : 0;

      const meetingId = await saveMeeting(
        {
          meetingNumber: wizMeetingNumber.trim(),
          title: wizTitle.trim(),
          date: wizDate.trim(),
          time: wizTime.trim() || '9:10 PM EAT',
          venue: wizVenue.trim(),
          status: 'completed',
          chairpersonName: wizChairName.trim() || 'Chairperson',
          secretaryName: userAccount.displayName,
          openingPrayerBy: wizOpenPrayer.trim(),
          closingPrayerBy: wizClosingPrayer.trim(),
          agenda: wizAgenda.trim() || 'Agenda items recorded in minutes.',
          attendeesCount,
          apologiesNote: wizApologies.trim(),
        },
        userAccount
      );

      const minuteId = await saveMinutes(
        {
          meetingId,
          meetingNumber: wizMeetingNumber.trim(),
          meetingTitle: wizTitle.trim(),
          meetingDate: wizDate.trim(),
          meetingTime: wizTime.trim() || '9:10 PM EAT',
          venue: wizVenue.trim(),
          attendeesList: resolvedAttendeesList,
          apologiesList: wizApologies.trim(),
          openingPrayerBy: wizOpenPrayer.trim(),
          agendaItems: wizAgenda.trim(),
          discussionNotes: wizDiscussion.trim(),
          resolutions: wizResolutions.trim(),
          aob: wizAob.trim(),
          closingNote: wizClosingNote.trim(),
          closingPrayerBy: wizClosingPrayer.trim(),
          formattedDocument: formattedWizardPreview,
          status: targetStatus,
          rejectionReason: '',
        },
        userAccount,
        undefined,
        directory
      );

      const savedObj: MinutesRecord = {
        id: minuteId,
        meetingId,
        meetingNumber: wizMeetingNumber.trim(),
        meetingTitle: wizTitle.trim(),
        meetingDate: wizDate.trim(),
        meetingTime: wizTime.trim() || '9:10 PM EAT',
        venue: wizVenue.trim(),
        attendeesList: resolvedAttendeesList,
        apologiesList: wizApologies.trim(),
        openingPrayerBy: wizOpenPrayer.trim(),
        agendaItems: wizAgenda.trim(),
        discussionNotes: wizDiscussion.trim(),
        resolutions: wizResolutions.trim(),
        aob: wizAob.trim(),
        closingNote: wizClosingNote.trim(),
        closingPrayerBy: wizClosingPrayer.trim(),
        formattedDocument: formattedWizardPreview,
        status: targetStatus,
        rejectionReason: '',
        authoredByUid: userAccount.uid,
        authoredByName: userAccount.displayName,
        approvedByUid: '',
        approvedByName: '',
      };

      setWizSavedMinute(savedObj);
      setActionNotice(
        targetStatus === 'submitted'
          ? `Minutes ${savedObj.meetingNumber} submitted for Chairperson approval.`
          : `Minutes ${savedObj.meetingNumber} saved as Secretary Draft.`
      );
    } catch (err) {
      setWizError(err instanceof Error ? err.message : 'Failed to save minutes.');
    } finally {
      setWizBusy(false);
    }
  };

  const positionClass = 'bottom-20 right-4 lg:bottom-5 lg:right-5';

  if (!isPanelOpen) {
    return (
      <button
        type="button"
        onClick={() => {
          if (onOpenFullTab) {
            onOpenFullTab();
          } else {
            setOpen(true);
          }
        }}
        aria-label="Open Success Allies Virtual Assistant (SAVA)"
        className={`no-print fixed ${positionClass} z-40 inline-flex items-center gap-2 pl-2 pr-4 py-1.5 min-h-[48px] rounded-full bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs sm:text-sm font-semibold shadow-lg transition-transform active:scale-95 cursor-pointer border border-white/25`}
      >
        <img
          src={SAVA_AVATAR_URL}
          alt="SAVA"
          className="w-8 h-8 rounded-full object-cover border border-white/60 bg-white shrink-0"
        />
        <span className="whitespace-nowrap">Ask SAVA</span>
      </button>
    );
  }

  return (
    <section
      aria-label="Success Allies Virtual Assistant (SAVA)"
      className={
        embedded
          ? 'no-print fixed inset-0 z-50 h-[100dvh] w-full bg-[#F2F5F2] dark:bg-[#0F1912] flex flex-col overflow-hidden'
          : `no-print fixed ${positionClass} z-50 w-[calc(100vw-2rem)] sm:w-[440px] max-h-[calc(100dvh-6.5rem)] lg:max-h-[650px] bg-[#F2F5F2] dark:bg-[#0F1912] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-2xl shadow-2xl flex flex-col overflow-hidden`
      }
    >
      {/* Header */}
      <header className="bg-[#0E6B38] text-white px-3 py-2.5 pt-[max(0.625rem,env(safe-area-inset-top))] flex items-center justify-between gap-2 shrink-0 shadow-xs">
        <div className="flex items-center gap-2 min-w-0">
          {embedded && onCloseRequest && (
            <button
              type="button"
              onClick={onCloseRequest}
              aria-label="Back to dashboard"
              title="Back to dashboard"
              className="p-2 min-h-[40px] min-w-[40px] -ml-1 rounded-full hover:bg-white/15 active:bg-white/25 flex items-center justify-center cursor-pointer shrink-0 transition-colors"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}
          <div className="w-10 h-10 rounded-full bg-white border border-white/50 flex items-center justify-center shrink-0 overflow-hidden shadow-xs">
            <img
              src={SAVA_AVATAR_URL}
              alt="SAVA Assistant"
              className="w-full h-full object-cover"
            />
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-sm sm:text-[15px] font-bold leading-tight truncate">
              SAVA
            </h2>
            <p className="text-[11px] text-emerald-100/95 flex items-center gap-1.5 truncate">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-300 shrink-0" />
              <span className="truncate">
                Online · Success Allies Virtual Assistant
              </span>
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={handleReset}
            aria-label="Clear conversation"
            title="Start new conversation"
            className="p-2 min-h-[40px] min-w-[40px] rounded-full hover:bg-white/15 flex items-center justify-center cursor-pointer transition-colors"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
          {(!embedded || onCloseRequest) && (
            <button
              type="button"
              onClick={() => {
                if (!embedded) {
                  setOpen(false);
                }
                onCloseRequest?.();
              }}
              aria-label="Close SAVA assistant"
              title="Exit SAVA"
              className="p-2 min-h-[40px] min-w-[40px] rounded-full hover:bg-white/15 active:bg-white/25 flex items-center justify-center cursor-pointer transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>
      </header>

      {/* Primary Mode Bar — Single Compact Scrollable Row */}
      <div className="px-3 py-1.5 border-b border-[#DCE5DC] dark:border-[#24382A] bg-white dark:bg-[#15231A] flex items-center gap-1.5 overflow-x-auto flex-nowrap shrink-0">
        <button
          type="button"
          onClick={() => setActiveTab('chat')}
          className={`px-3 py-1.5 min-h-[34px] rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
            activeTab === 'chat'
              ? 'bg-[#0E6B38] text-white'
              : 'text-[#4B5E52] dark:text-[#9DB0A2] hover:bg-[#F3F6F3] dark:hover:bg-[#1F3125]'
          }`}
        >
          Chat
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('directory')}
          className={`px-3 py-1.5 min-h-[34px] rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
            activeTab === 'directory'
              ? 'bg-[#0E6B38] text-white'
              : 'text-[#4B5E52] dark:text-[#9DB0A2] hover:bg-[#F3F6F3] dark:hover:bg-[#1F3125]'
          }`}
        >
          <Users className="w-3.5 h-3.5 shrink-0" />
          <span>Contacts</span>
        </button>
        {isTreasurer && (
          <button
            type="button"
            onClick={() => setActiveTab(activeTab === 'mpesa' ? 'chat' : 'mpesa')}
            className={`px-3 py-1.5 min-h-[34px] rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              activeTab === 'mpesa' || activeTab === 'reversal'
                ? 'bg-[#0E6B38] text-white'
                : 'border border-[#DCE5DC] dark:border-[#2A3D30] text-[#0E6B38] dark:text-[#6EE7A0]'
            }`}
          >
            Finance Wizards
          </button>
        )}
        {isSecretary && (
          <button
            type="button"
            onClick={() => setActiveTab(activeTab === 'minutes' ? 'chat' : 'minutes')}
            className={`px-3 py-1.5 min-h-[34px] rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              activeTab === 'minutes'
                ? 'bg-[#0E6B38] text-white'
                : 'border border-[#DCE5DC] dark:border-[#2A3D30] text-[#0E6B38] dark:text-[#6EE7A0]'
            }`}
          >
            13-Step Minutes
          </button>
        )}
        {isChairperson && (
          <button
            type="button"
            onClick={() => handleSend('Show live Chairperson oversight queue')}
            className="px-3 py-1.5 min-h-[34px] rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 border border-[#DCE5DC] dark:border-[#2A3D30] text-[#0E6B38] dark:text-[#6EE7A0] hover:bg-emerald-50 dark:hover:bg-emerald-950/30 transition-colors cursor-pointer"
          >
            Oversight
          </button>
        )}
      </div>

      {/* ===================================================================== */}
      {/* TAB: PROTECTED OFFICIAL SUPPORT CONTACTS                              */}
      {/* ===================================================================== */}
      {activeTab === 'directory' && (
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
          <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] leading-relaxed">
            Authorized leadership &amp; portal support contacts loaded from protected portal
            settings. Call is enabled for officers; WhatsApp is enabled strictly for the Treasurer.
          </p>
          {resolvedContactsList.map((c) => (
            <div
              key={c.key}
              className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#142219] p-3 space-y-2 text-xs"
            >
              <div>
                <div className="font-display font-bold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                  {c.title}
                  {c.officerName ? ` · ${c.officerName}` : ''}
                </div>
                <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                  {c.roleSubtitle}
                </div>
              </div>
              <ul className="space-y-0.5 text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] list-disc pl-4">
                {c.responsibilities.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
              {c.configNotice && (
                <div className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 rounded-lg px-2.5 py-1.5">
                  {c.configNotice}
                </div>
              )}
              <div className="flex flex-wrap gap-2 pt-1">
                {c.phoneTel && c.phoneDisplay && (
                  <a
                    href={c.phoneTel}
                    className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg bg-[#0E6B38] text-white font-semibold hover:bg-[#0B572D]"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    <span>Call {c.phoneDisplay}</span>
                  </a>
                )}
                {c.whatsappUrl && (
                  <a
                    href={c.whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg border border-[#0E6B38] text-[#0E6B38] dark:text-[#6EE7A0] dark:border-[#6EE7A0] font-semibold hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>WhatsApp Treasurer</span>
                  </a>
                )}
                {c.emailHref && c.email && (
                  <a
                    href={c.emailHref}
                    className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg bg-[#0E6B38] text-white font-semibold hover:bg-[#0B572D] break-all"
                  >
                    <Mail className="w-3.5 h-3.5 shrink-0" />
                    <span>{c.email}</span>
                  </a>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB: TREASURER M-PESA SMS WIZARD                                      */}
      {/* ===================================================================== */}
      {activeTab === 'mpesa' && isTreasurer && (
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display font-bold text-sm text-[#14231B] dark:text-[#EAF2EC]">
              Treasurer Guided Finance Wizards
            </h3>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setActiveTab('mpesa')}
                className="px-2.5 py-1 rounded-md bg-[#0E6B38] text-white font-semibold cursor-pointer"
              >
                M-Pesa SMS
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('reversal')}
                className="px-2.5 py-1 rounded-md border border-[#DCE5DC] dark:border-[#2A3D30] font-semibold cursor-pointer"
              >
                Reversal
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#142219] p-3 space-y-2">
            <label className="font-semibold block">
              Step 1: Paste Raw M-Pesa Confirmation SMS
            </label>
            <textarea
              rows={3}
              value={mpesaSmsText}
              onChange={(e) => setMpesaSmsText(e.target.value)}
              placeholder="e.g. UC84XYZ123 Confirmed. Ksh200.00 received from JOHN OKISE 0712345678 on 24/11/26 at 8:42 PM."
              className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-2.5 py-2 text-xs"
            />
            <button
              type="button"
              onClick={handleParseSmsWizard}
              disabled={!mpesaSmsText.trim()}
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] disabled:opacity-50 text-white font-semibold cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Parse M-Pesa SMS</span>
            </button>
          </div>

          {mpesaMatchStatus !== 'idle' && (
            <div
              className={`rounded-lg border p-2.5 text-[11px] space-y-1 ${
                mpesaMatchStatus === 'exact' || mpesaMatchStatus === 'unambiguous'
                  ? 'border-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
                  : 'border-amber-300 bg-amber-50/80 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
              }`}
            >
              <div className="font-semibold">
                Match Status: {mpesaMatchStatus.toUpperCase()}
                {mpesaSenderName ? ` · Sender: ${mpesaSenderName}` : ''}
                {mpesaSenderPhone ? ` · Phone: ${mpesaSenderPhone}` : ''}
                {mpesaTime ? ` · Time: ${mpesaTime}` : ''}
              </div>
              {mpesaMatchStatus === 'ambiguous' && (
                <div className="space-y-1.5">
                  <div>
                    Multiple members share this name — please specify which member before posting:
                  </div>
                  {mpesaCandidates.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {mpesaCandidates.map((cand) => (
                        <button
                          key={cand.uid}
                          type="button"
                          onClick={() => {
                            setMpesaMemberUid(cand.uid);
                            setMpesaEntryMode('contribution');
                          }}
                          className={`px-2 py-1 rounded-md border text-[11px] font-semibold cursor-pointer ${
                            mpesaMemberUid === cand.uid
                              ? 'bg-[#0E6B38] text-white border-[#0E6B38]'
                              : 'bg-white dark:bg-[#18271D] border-amber-500 text-[#14231B] dark:text-[#EAF2EC]'
                          }`}
                        >
                          Select {cand.displayName}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
              {mpesaMatchStatus === 'unmatched' && (
                <div>
                  No exact approved member matched. Select a member below or switch to Standalone
                  Non-Member / Group Entry.
                </div>
              )}
            </div>
          )}

          {duplicateRefHit && (
            <div className="rounded-lg border border-red-300 bg-red-50 dark:bg-red-950/30 p-2.5 text-[11px] text-red-800 dark:text-red-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Duplicate Alert: Reference code <strong>{mpesaCode}</strong> already exists in posted
                ledger entries! Verify before posting twice.
              </span>
            </div>
          )}

          {selectedMemberWeeklyStatus?.paidThisWeek && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 p-2.5 text-[11px] text-amber-900 dark:text-amber-200">
              Note: Selected member has already paid{' '}
              <strong>{formatKes(selectedMemberWeeklyStatus.paidThisWeekKes)}</strong> for Week{' '}
              {selectedMemberWeeklyStatus.weekNumber}. Verify if this is arrears or next-week
              payment.
            </div>
          )}

          <form onSubmit={(e) => void handleSubmitMpesaWizard(e)} className="space-y-2.5">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMpesaEntryMode('contribution')}
                className={`py-2 px-2 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                  mpesaEntryMode === 'contribution'
                    ? 'bg-[#0E6B38] text-white border-[#0E6B38]'
                    : 'border-[#DCE5DC] dark:border-[#2A3D30]'
                }`}
              >
                Member Contribution (75/25)
              </button>
              <button
                type="button"
                onClick={() => setMpesaEntryMode('standalone')}
                className={`py-2 px-2 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                  mpesaEntryMode === 'standalone'
                    ? 'bg-[#0E6B38] text-white border-[#0E6B38]'
                    : 'border-[#DCE5DC] dark:border-[#2A3D30]'
                }`}
              >
                Standalone / Group Entry
              </button>
            </div>

            {mpesaEntryMode === 'contribution' ? (
              <div>
                <label className="font-semibold block mb-1">Approved Member</label>
                <select
                  value={mpesaMemberUid}
                  onChange={(e) => setMpesaMemberUid(e.target.value)}
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] px-2.5 py-2 text-xs"
                >
                  <option value="">-- Select Member --</option>
                  {approvedMembers.map((m) => (
                    <option key={m.uid} value={m.uid}>
                      {m.displayName} ({m.memberCode})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-1.5">
                <select
                  value={mpesaStandaloneType}
                  onChange={(e) => setMpesaStandaloneType(e.target.value as TransactionType)}
                  className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] px-2 py-2 text-[11px]"
                >
                  <option value="mshwari_deposit">M-Shwari Dep</option>
                  <option value="group_expense">Group Expense</option>
                  <option value="adjustment">Adjustment</option>
                  <option value="withdrawal">Withdrawal</option>
                </select>
                <select
                  value={mpesaStandaloneDirection}
                  onChange={(e) =>
                    setMpesaStandaloneDirection(e.target.value as TransactionDirection)
                  }
                  className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] px-2 py-2 text-[11px]"
                >
                  <option value="credit">Credit (+)</option>
                  <option value="debit">Debit (-)</option>
                </select>
                <select
                  value={mpesaStandaloneCategory}
                  onChange={(e) => setMpesaStandaloneCategory(e.target.value as FundCategory)}
                  className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] px-2 py-2 text-[11px]"
                >
                  <option value="mshwari_holding">M-Shwari</option>
                  <option value="group_growth">Growth Fund</option>
                  <option value="expense">Expense</option>
                </select>
              </div>
            )}

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="font-semibold block mb-1">Ref Code</label>
                <input
                  type="text"
                  value={mpesaCode}
                  onChange={(e) => setMpesaCode(e.target.value.toUpperCase())}
                  placeholder="UC84..."
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] px-2 py-1.5 font-mono-num"
                />
              </div>
              <div>
                <label className="font-semibold block mb-1">Amount (KES)</label>
                <input
                  type="number"
                  min={1}
                  value={mpesaAmount}
                  onChange={(e) => setMpesaAmount(e.target.value)}
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] px-2 py-1.5 font-mono-num"
                />
              </div>
              <div>
                <label className="font-semibold block mb-1">Date</label>
                <input
                  type="date"
                  value={mpesaDate}
                  onChange={(e) => setMpesaDate(e.target.value)}
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] px-2 py-1.5"
                />
              </div>
            </div>

            {mpesaEntryMode === 'contribution' && Number(mpesaAmount) > 0 && (
              <div className="rounded-lg bg-[#FAFAF8] dark:bg-[#142219] border border-[#DCE5DC] dark:border-[#2A3D30] p-2 text-[11px] flex justify-between">
                <span>
                  Individual Savings ({groupConfig.savingsPercentage}%):{' '}
                  <strong>
                    {formatKes(
                      calculateContributionSplit(
                        Number(mpesaAmount),
                        groupConfig.growthPercentage,
                        groupConfig.savingsPercentage
                      ).savingsAllocationKes
                    )}
                  </strong>
                </span>
                <span>
                  Growth ({groupConfig.growthPercentage}%):{' '}
                  <strong>
                    {formatKes(
                      calculateContributionSplit(
                        Number(mpesaAmount),
                        groupConfig.growthPercentage,
                        groupConfig.savingsPercentage
                      ).growthAllocationKes
                    )}
                  </strong>
                </span>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={mpesaStorageLabel}
                onChange={(e) => setMpesaStorageLabel(e.target.value)}
                placeholder="Storage Account Label"
                className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] px-2 py-1.5"
              />
              <input
                type="text"
                value={mpesaNotes}
                onChange={(e) => setMpesaNotes(e.target.value)}
                placeholder="Optional audit note"
                className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] px-2 py-1.5"
              />
            </div>

            <label className="flex items-start gap-2 text-[11px] cursor-pointer">
              <input
                type="checkbox"
                checked={mpesaConfirmed}
                onChange={(e) => setMpesaConfirmed(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                I confirm I verified this manual M-Pesa receipt and details before posting to the
                immutable ledger.
              </span>
            </label>

            {mpesaError && (
              <div className="text-[11px] text-red-700 dark:text-red-300">{mpesaError}</div>
            )}

            <button
              type="submit"
              disabled={mpesaBusy}
              className="w-full py-2.5 min-h-[40px] rounded-xl bg-[#0E6B38] hover:bg-[#0B572D] disabled:opacity-50 text-white font-semibold cursor-pointer"
            >
              {mpesaBusy ? 'Posting to Ledger...' : 'Confirm & Post Entry'}
            </button>
          </form>

          {mpesaPostedReceipt && (
            <div className="rounded-xl border border-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 space-y-2">
              <div className="font-semibold text-[#0E6B38] dark:text-[#6EE7A0] flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  Posted Receipt {mpesaPostedReceipt.receiptNumber} ·{' '}
                  {formatKes(mpesaPostedReceipt.amountKes)}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void exportReceiptPdf(mpesaPostedReceipt)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0E6B38] text-white font-semibold cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Receipt PDF</span>
                </button>
                <a
                  href={getWhatsAppShareUrl(
                    `Success Allies Official Receipt\nReceipt: ${mpesaPostedReceipt.receiptNumber}\nMember: ${mpesaPostedReceipt.memberName}\nAmount: ${formatKes(mpesaPostedReceipt.amountKes)} (Savings ${formatKes(mpesaPostedReceipt.savingsSplitKes)}, Growth ${formatKes(mpesaPostedReceipt.growthSplitKes)})\nDate: ${mpesaPostedReceipt.receiptDate}`
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#0E6B38] text-[#0E6B38] dark:text-[#6EE7A0] font-semibold"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>Share Receipt on WhatsApp</span>
                </a>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB: TREASURER LEDGER REVERSAL WIZARD                                 */}
      {/* ===================================================================== */}
      {activeTab === 'reversal' && isTreasurer && (
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display font-bold text-sm text-[#14231B] dark:text-[#EAF2EC]">
              Guided Ledger Reversal Wizard
            </h3>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setActiveTab('mpesa')}
                className="px-2.5 py-1 rounded-md border border-[#DCE5DC] dark:border-[#2A3D30] font-semibold cursor-pointer"
              >
                M-Pesa SMS
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('reversal')}
                className="px-2.5 py-1 rounded-md bg-[#0E6B38] text-white font-semibold cursor-pointer"
              >
                Reversal
              </button>
            </div>
          </div>

          <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
            Posted ledger entries cannot be deleted. Reversal posts compensating contra entries and
            marks linked contributions/receipts as reversed/voided with full audit logging.
          </p>

          <input
            type="text"
            value={revSearch}
            onChange={(e) => setRevSearch(e.target.value)}
            placeholder="Search by member name, reference code, or receipt no..."
            className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] px-3 py-2 text-xs"
          />

          <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
            {postedTransactionsForReversal.map((tx) => {
              const selected = tx.id === revSelectedTxId;
              return (
                <button
                  key={tx.id}
                  type="button"
                  onClick={() => {
                    setRevSelectedTxId(tx.id || '');
                    setRevError('');
                    setRevSuccess('');
                  }}
                  className={`w-full text-left rounded-lg border p-2.5 space-y-0.5 cursor-pointer ${
                    selected
                      ? 'border-[#0E6B38] bg-emerald-50/70 dark:bg-emerald-950/30'
                      : 'border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#142219]'
                  }`}
                >
                  <div className="flex justify-between font-semibold">
                    <span>
                      {tx.memberName} · {tx.type.replace(/_/g, ' ')}
                    </span>
                    <span className="font-mono-num">{formatKes(tx.amountKes)}</span>
                  </div>
                  <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                    {tx.transactionDate} · Ref: {tx.referenceNumber}{' '}
                    {tx.receiptNumber ? `· Receipt ${tx.receiptNumber}` : ''}
                  </div>
                </button>
              );
            })}
            {postedTransactionsForReversal.length === 0 && (
              <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] py-4 text-center">
                No matching posted transactions found.
              </div>
            )}
          </div>

          {selectedReversalTx && (
            <div className="rounded-xl border border-amber-300 bg-amber-50/70 dark:bg-amber-950/20 p-3 space-y-2">
              <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                Impact Preview:
              </div>
              <ul className="list-disc pl-4 text-[11px] space-y-0.5">
                <li>
                  Primary entry: {selectedReversalTx.type} (
                  {formatKes(selectedReversalTx.amountKes)})
                </li>
                {companionReversalTxs.length > 0 && (
                  <li>
                    Companion split entry(ies) sharing receipt{' '}
                    {selectedReversalTx.receiptNumber}:{' '}
                    {companionReversalTxs
                      .map((c) => `${c.type} (${formatKes(c.amountKes)})`)
                      .join(', ')}
                  </li>
                )}
                {linkedContrib && (
                  <li>Linked Contribution ({formatKes(linkedContrib.totalAmountKes)}) → reversed</li>
                )}
                {linkedReceipt && (
                  <li>Linked Digital Receipt ({linkedReceipt.receiptNumber}) → voided</li>
                )}
              </ul>
              <input
                type="text"
                value={revReason}
                onChange={(e) => setRevReason(e.target.value)}
                placeholder="Required reason for reversal (e.g. Duplicate SMS entry)"
                className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] px-2.5 py-2 text-xs"
              />
              {revError && (
                <div className="text-[11px] text-red-700 dark:text-red-300">{revError}</div>
              )}
              <button
                type="button"
                disabled={revBusy}
                onClick={() => void handleConfirmReversalWizard()}
                className="w-full py-2 min-h-[38px] rounded-lg bg-red-700 hover:bg-red-800 disabled:opacity-50 text-white font-semibold cursor-pointer"
              >
                {revBusy ? 'Reversing Entry...' : 'Confirm Reversal & Void Receipt'}
              </button>
            </div>
          )}

          {revSuccess && (
            <div className="rounded-lg border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 p-2.5 text-[11px] text-emerald-800 dark:text-emerald-200">
              {revSuccess}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB: SECRETARY 13-STEP GUIDED MINUTES INTERVIEW                       */}
      {/* ===================================================================== */}
      {activeTab === 'minutes' && isSecretary && (
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-display font-bold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                13-Step Guided Minutes Interview
              </h3>
              <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                {wizStep < 13
                  ? `Step ${wizStep + 1} of 13 · Factual capture only (never fabricates unrecorded fields)`
                  : 'Final Formatted Preview & Submission'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setWizStep(13)}
              className="px-2.5 py-1 rounded-md border border-[#DCE5DC] dark:border-[#2A3D30] text-[11px] font-semibold cursor-pointer"
            >
              Preview
            </button>
          </div>

          {wizStep < 13 ? (
            <div className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#142219] p-3.5 space-y-3">
              <div className="font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                {MINUTES_WIZARD_STEP_TITLES[wizStep]}
              </div>

              {wizStep === 0 && (
                <input
                  type="text"
                  value={wizMeetingNumber}
                  onChange={(e) => setWizMeetingNumber(e.target.value)}
                  placeholder="SA-MTG-005"
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                />
              )}
              {wizStep === 1 && (
                <input
                  type="text"
                  value={wizTitle}
                  onChange={(e) => setWizTitle(e.target.value)}
                  placeholder="Weekly Monday Cooperative Meeting"
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                />
              )}
              {wizStep === 2 && (
                <input
                  type="date"
                  value={wizDate}
                  onChange={(e) => setWizDate(e.target.value)}
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                />
              )}
              {wizStep === 3 && (
                <input
                  type="text"
                  value={wizTime}
                  maxLength={24}
                  onChange={(e) => setWizTime(e.target.value)}
                  placeholder="9:10 PM - 10:15 PM"
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                />
              )}
              {wizStep === 4 && (
                <input
                  type="text"
                  value={wizVenue}
                  onChange={(e) => setWizVenue(e.target.value)}
                  placeholder="Google Meet (Virtual)"
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                />
              )}
              {wizStep === 5 && (
                <input
                  type="text"
                  value={wizChairName}
                  onChange={(e) => setWizChairName(e.target.value)}
                  placeholder="Chairperson name"
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                />
              )}
              {wizStep === 6 && (
                <input
                  type="text"
                  value={wizOpenPrayer}
                  onChange={(e) => setWizOpenPrayer(e.target.value)}
                  placeholder="Name of member who led opening prayer"
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                />
              )}
              {wizStep === 7 && (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-1.5">
                    {approvedMembers.map((m) => {
                      const active = wizSelectedAttUids.includes(m.uid);
                      return (
                        <button
                          key={m.uid}
                          type="button"
                          onClick={() =>
                            setWizSelectedAttUids((prev) =>
                              active ? prev.filter((id) => id !== m.uid) : [...prev, m.uid]
                            )
                          }
                          className={`px-2.5 py-1 rounded-md text-[11px] font-medium border cursor-pointer ${
                            active
                              ? 'bg-[#0E6B38] text-white border-[#0E6B38]'
                              : 'bg-white dark:bg-[#18271D] border-[#DCE5DC] dark:border-[#2A3D30]'
                          }`}
                        >
                          {m.displayName}
                        </button>
                      );
                    })}
                  </div>
                  <input
                    type="text"
                    value={wizAttendeesText}
                    onChange={(e) => setWizAttendeesText(e.target.value)}
                    placeholder="Or type additional names/notes"
                    className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                  />
                </div>
              )}
              {wizStep === 8 && (
                <textarea
                  rows={2}
                  value={wizApologies}
                  onChange={(e) => setWizApologies(e.target.value)}
                  placeholder="Members who sent apologies or absent without apology (or leave blank if none)"
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                />
              )}
              {wizStep === 9 && (
                <textarea
                  rows={3}
                  value={wizAgenda}
                  onChange={(e) => setWizAgenda(e.target.value)}
                  placeholder="List agenda items discussed..."
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                />
              )}
              {wizStep === 10 && (
                <textarea
                  rows={4}
                  value={wizDiscussion}
                  onChange={(e) => setWizDiscussion(e.target.value)}
                  placeholder="Enter factual deliberation notes..."
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                />
              )}
              {wizStep === 11 && (
                <textarea
                  rows={3}
                  value={wizResolutions}
                  onChange={(e) => setWizResolutions(e.target.value)}
                  placeholder="Agreed resolutions and action owners..."
                  className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                />
              )}
              {wizStep === 12 && (
                <div className="space-y-2">
                  <textarea
                    rows={2}
                    value={wizAob}
                    onChange={(e) => setWizAob(e.target.value)}
                    placeholder="Any Other Business (AOB)"
                    className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                  />
                  <input
                    type="text"
                    value={wizClosingNote}
                    onChange={(e) => setWizClosingNote(e.target.value)}
                    placeholder="Closing note (e.g. Closed at 10:15 PM EAT)"
                    className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                  />
                  <input
                    type="text"
                    value={wizClosingPrayer}
                    onChange={(e) => setWizClosingPrayer(e.target.value)}
                    placeholder="Closing prayer leader"
                    className="w-full rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-3 py-2"
                  />
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  disabled={wizStep === 0}
                  onClick={() => setWizStep((s) => Math.max(0, s - 1))}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] disabled:opacity-40 font-semibold cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back</span>
                </button>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setWizStep((s) => Math.min(13, s + 1))}
                    className="px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2] font-semibold cursor-pointer"
                  >
                    Skip
                  </button>
                  <button
                    type="button"
                    onClick={() => setWizStep((s) => Math.min(13, s + 1))}
                    className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-[#0E6B38] text-white font-semibold cursor-pointer"
                  >
                    <span>{wizStep === 12 ? 'Preview Document' : 'Next'}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <pre className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#142219] p-3 text-[11px] whitespace-pre-wrap font-sans max-h-56 overflow-y-auto">
                {formattedWizardPreview}
              </pre>

              {wizError && (
                <div className="text-[11px] text-red-700 dark:text-red-300">{wizError}</div>
              )}

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setWizStep(0)}
                  className="px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] font-semibold cursor-pointer"
                >
                  Edit Steps
                </button>
                <button
                  type="button"
                  disabled={wizBusy}
                  onClick={() => void handleSaveWizardMinutes('draft')}
                  className="px-3 py-2 rounded-lg border border-[#0E6B38] text-[#0E6B38] dark:text-[#6EE7A0] font-semibold cursor-pointer disabled:opacity-50"
                >
                  Save Draft
                </button>
                <button
                  type="button"
                  disabled={wizBusy}
                  onClick={() => void handleSaveWizardMinutes('submitted')}
                  className="px-3.5 py-2 rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  {wizBusy ? 'Saving...' : 'Submit for Chairperson Approval'}
                </button>
              </div>

              {wizSavedMinute && (
                <div className="rounded-xl border border-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 space-y-2">
                  <div className="font-semibold text-[#0E6B38] dark:text-[#6EE7A0] flex items-center gap-1.5">
                    <FileCheck2 className="w-4 h-4" />
                    <span>
                      Saved {wizSavedMinute.meetingNumber} ({wizSavedMinute.status.toUpperCase()})
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void exportMinutesPdf(wizSavedMinute)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0E6B38] text-white font-semibold cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download Minutes PDF</span>
                    </button>
                    <a
                      href={getWhatsAppShareUrl(formatWhatsAppMinutes(wizSavedMinute))}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#0E6B38] text-[#0E6B38] dark:text-[#6EE7A0] font-semibold"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      <span>Share on WhatsApp</span>
                    </a>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB: ASSISTANT CHAT                                                   */}
      {/* ===================================================================== */}
      {activeTab === 'chat' && (
        <>
          <div
            ref={chatScrollRef}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3.5 py-4 space-y-3"
          >
            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} space-y-1`}
                >
                  {!isUser && (
                    <div className="flex items-center gap-1.5 px-1">
                      <img
                        src={SAVA_AVATAR_URL}
                        alt="SAVA"
                        className="w-6 h-6 rounded-full object-cover border border-[#0E6B38]/35 bg-white shrink-0"
                      />
                      <span className="text-[11px] font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                        SAVA
                      </span>
                    </div>
                  )}
                  <div
                    className={`max-w-[88%] sm:max-w-[78%] rounded-2xl px-3.5 py-2.5 text-[13px] sm:text-sm leading-relaxed shadow-xs ${
                      isUser
                        ? 'rounded-br-sm bg-[#0E6B38] text-white'
                        : 'rounded-bl-sm bg-white dark:bg-[#19281E] text-[#14231B] dark:text-[#EAF2EC] border border-[#DCE5DC] dark:border-[#2A3D30]'
                    }`}
                  >
                    {msg.imageDataUrl && (
                      <img
                        src={msg.imageDataUrl}
                        alt="Uploaded attachment"
                        className="mb-2 max-h-44 rounded-xl border border-white/25 object-cover"
                      />
                    )}
                    {renderFormattedSavaText(msg.text, isUser)}

                    {msg.hasMinutesDraft && isSecretary && (
                      <div className="mt-2.5 space-y-2 border-t border-[#DCE5DC] dark:border-[#2A3D30] pt-2.5">
                        {msg.minutesSavedStatus ? (
                          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-100 dark:bg-emerald-950/60 text-[#0E6B38] dark:text-[#6EE7A0] text-[11px] font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>
                              {msg.minutesSavedStatus === 'submitted'
                                ? `Submitted ${msg.minutesSavedCode || ''} — Chairperson Notified for Approval`
                                : `Saved ${msg.minutesSavedCode || ''} as Draft`}
                            </span>
                          </div>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              disabled={minutesCardBusyId === msg.id}
                              onClick={() =>
                                void handleSaveChatMinutes(
                                  msg.id,
                                  'submitted',
                                  msg.text,
                                  msg.minutesDraftPayload
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                            >
                              <Send className="w-3 h-3" />
                              <span>
                                {minutesCardBusyId === msg.id
                                  ? 'Submitting...'
                                  : 'Submit for Chairperson Approval'}
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={minutesCardBusyId === msg.id}
                              onClick={() =>
                                void handleSaveChatMinutes(
                                  msg.id,
                                  'draft',
                                  msg.text,
                                  msg.minutesDraftPayload
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#0E6B38] text-[#0E6B38] dark:text-[#6EE7A0] bg-white dark:bg-[#142219] text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                            >
                              <FileCheck2 className="w-3 h-3" />
                              <span>Save Draft</span>
                            </button>
                          </div>
                        )}
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(msg.text);
                                setActionNotice('Minutes draft copied to clipboard.');
                              } catch {
                                setActionNotice('Copy manually from the draft message above.');
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] text-[#14231B] dark:text-[#EAF2EC] text-[11px] font-semibold cursor-pointer"
                          >
                            <Copy className="w-3 h-3" />
                            <span>Copy Minutes Draft</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const payload = msg.minutesDraftPayload;
                              const nextCode =
                                payload?.meetingNumber || generateNextMeetingCode(meetings, minutes);
                              const targetDate = payload?.meetingDate || wizDate;
                              const roster = deriveAttendanceRosterForDate(
                                targetDate,
                                approvedMembers,
                                attendanceRecords,
                                meetingResponses
                              );
                              setWizMeetingNumber(nextCode);
                              if (payload?.meetingTitle) setWizTitle(payload.meetingTitle);
                              setWizDate(targetDate);
                              setWizRosterSyncedDate(targetDate);
                              if (payload?.meetingTime) setWizTime(payload.meetingTime);
                              if (payload?.venue) setWizVenue(payload.venue);
                              setWizSelectedAttUids(payload?.presentUids || roster.presentUids);
                              setWizApologies(payload?.apologiesList || roster.absentApologiesText);
                              if (payload?.agendaItems) setWizAgenda(payload.agendaItems);
                              setWizDiscussion(payload?.discussionNotes || msg.text);
                              if (payload?.resolutions) setWizResolutions(payload.resolutions);
                              setWizStep(10);
                              setActiveTab('minutes');
                              setActionNotice(`Loaded ${nextCode} with auto-detected attendance into 13-Step Studio.`);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] text-[#14231B] dark:text-[#EAF2EC] text-[11px] font-semibold cursor-pointer"
                          >
                            <ClipboardList className="w-3 h-3" />
                            <span>Edit in 13-Step Studio</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {msg.treasurerStandingsDraft && (isTreasurer || isChairperson) && (
                      <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-[#DCE5DC] dark:border-[#2A3D30] pt-2.5">
                        <a
                          href={getWhatsAppShareUrl(msg.treasurerStandingsDraft.whatsappDraftText)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-[11px] font-semibold"
                        >
                          <Share2 className="w-3.5 h-3.5" />
                          <span>Share Draft to WhatsApp</span>
                        </a>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(
                                msg.treasurerStandingsDraft!.whatsappDraftText
                              );
                              setActionNotice('Paid & Unpaid WhatsApp draft copied — paste in your group chat.');
                            } catch {
                              setActionNotice('Copy manually from the WhatsApp draft above.');
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] text-[#14231B] dark:text-[#EAF2EC] text-[11px] font-semibold cursor-pointer"
                        >
                          <Copy className="w-3 h-3" />
                          <span>Copy Draft</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void exportContributionStandingsPdf(msg.treasurerStandingsDraft!)
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#0E6B38] text-[#0E6B38] dark:text-[#6EE7A0] bg-white dark:bg-[#142219] text-[11px] font-semibold cursor-pointer"
                        >
                          <Download className="w-3 h-3" />
                          <span>Download Paid/Unpaid PDF</span>
                        </button>
                      </div>
                    )}

                    {msg.paymentGuide && !msg.paymentGuide.resolved && (() => {
                      const guide = msg.paymentGuide;
                      const customVal = guideCustomAmountByMsgId[msg.id] || '';
                      const parsedCustom = Math.round(Number(customVal));
                      const resolveAndSend = (reply: string) => {
                        void handleSend(reply);
                      };
                      const resolveAndLaunchDirect = (
                        category: PaymentCategory,
                        amountKes: number,
                        notes: string
                      ) => {
                        const myRequests = paymentRequests.filter((r) => r.memberUid === userAccount.uid);
                        const { reusableRequest, awaitingRequest } = findReusableOpenPaymentRequest({
                          existingRequests: myRequests,
                          memberUid: userAccount.uid,
                          category,
                          amountKes: Math.round(amountKes),
                          relatedEntityType: '',
                          relatedEntityId: '',
                        });
                        setMessages((prev) =>
                          prev.map((m) =>
                            m.id === msg.id && m.paymentGuide
                              ? { ...m, paymentGuide: { ...m.paymentGuide, resolved: true } }
                              : m
                          )
                        );
                        if (awaitingRequest?.id && !reusableRequest?.id) {
                          setMessages((prev) => [
                            ...prev,
                            {
                              id: `pay_dup_${Date.now()}`,
                              role: 'assistant',
                              text: `You already have an active ${category.replace(/_/g, ' ')} request (${awaitingRequest.mpesaCode || awaitingRequest.id}) awaiting Treasurer verification.`,
                              timestamp: nowTimeLabel(),
                              status: 'answered',
                            },
                          ]);
                          return;
                        }
                        const preReqId = reusableRequest?.id || generatePaymentRequestId();
                        const resolvedTargetFund =
                          category === 'contribution'
                            ? '25_75_split'
                            : category === 'fine'
                              ? 'penalty_income'
                              : category === 'loan_repayment'
                                ? 'loan_repayment'
                                : 'individual_savings';
                        const nowTs = Date.now();
                        const createdIso = new Date(nowTs).toISOString();
                        const allyUri = buildAllyMemberPayUri({
                          requestId: preReqId,
                          category,
                          targetFund: resolvedTargetFund,
                          amountKes: Math.round(amountKes),
                          simSlot: 0,
                          treasurerPhone: officialTreasurerPhone,
                          treasurerName: officialTreasurerName,
                          memberUid: userAccount.uid,
                          memberCode: userAccount.memberCode,
                          memberName: userAccount.displayName,
                          mode: 'background',
                          createdAtIso: createdIso,
                        });
                        markExternalAppLaunchWindow(600_000);
                        launchAllyMemberApp(allyUri);
                        setPayNowMs(nowTs);
                        const cardId = `pay_g_${nowTs}`;
                        setMessages((prev) => [
                          ...prev,
                          {
                            id: cardId,
                            role: 'assistant',
                            text: `Triggered AllyMember (*334#) for ${formatKes(Math.round(amountKes))} (${category.replace(/_/g, ' ')}) to ${officialTreasurerName} (${officialTreasurerPhone}). The translucent payment screen will run automatically — just enter your M-Pesa PIN when Safaricom prompts.`,
                            timestamp: nowTimeLabel(),
                            status: 'answered',
                            citedSources: ['AllyMember *334# Bridge', 'Live Payment Requests'],
                            paymentDraft: {
                              category,
                              amountKes: Math.round(amountKes),
                              simSlot: 0,
                              treasurerName: officialTreasurerName,
                              treasurerPhone: officialTreasurerPhone,
                              notes,
                              triggered: true,
                              requestId: preReqId,
                              triggeredAtMs: nowTs,
                            },
                          },
                        ]);
                        void createPaymentRequest({
                          actor: userAccount,
                          category,
                          amountKes: Math.round(amountKes),
                          configuredTreasurerPhone:
                            paymentConfig?.treasurerPhoneNumber || officialContacts?.treasurerPhone,
                          notes,
                          relatedEntityType: '',
                          relatedEntityId: '',
                          treasurerName: officialTreasurerName,
                          treasurerPhone: officialTreasurerPhone,
                          selectedSimSlot: 0,
                          paymentProvider: activePaymentProvider.id,
                          requestCreatedAtIso: createdIso,
                          existingRequests: myRequests,
                          customRequestId: preReqId,
                        })
                          .then(({ requestId }) => {
                            setMessages((prev) =>
                              prev.map((m) =>
                                m.id === cardId && m.paymentDraft
                                  ? { ...m, paymentDraft: { ...m.paymentDraft, requestId, triggered: true } }
                                  : m
                              )
                            );
                          })
                          .catch((err) => {
                            setActionNotice(err instanceof Error ? err.message : 'Unable to save payment request.');
                          });
                      };

                      return (
                        <div className="mt-2.5 rounded-xl border border-[#0E6B38]/35 bg-white dark:bg-[#142219] p-3 space-y-2 text-xs text-[#14231B] dark:text-[#EAF2EC]">
                          {guide.step === 'select_category' && (
                            <div className="flex flex-wrap gap-1.5">
                              <button
                                type="button"
                                onClick={() => resolveAndSend('Weekly Contribution')}
                                className="px-3 py-1.5 rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white font-semibold text-[11px] cursor-pointer"
                              >
                                Weekly Contribution (KSh {guide.defaultWeeklyKes} / Custom)
                              </button>
                              <button
                                type="button"
                                onClick={() => resolveAndSend('Penalty Fee')}
                                className="px-3 py-1.5 rounded-lg border border-amber-500/60 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 font-semibold text-[11px] cursor-pointer"
                              >
                                Penalty Fee (Fixed)
                              </button>
                              <button
                                type="button"
                                onClick={() => resolveAndSend('Loan Repayment')}
                                className="px-3 py-1.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] font-semibold text-[11px] cursor-pointer"
                              >
                                Loan Repayment
                              </button>
                              <button
                                type="button"
                                onClick={() => resolveAndSend('Other / Savings')}
                                className="px-3 py-1.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] font-semibold text-[11px] cursor-pointer"
                              >
                                Other / Savings
                              </button>
                              <button
                                type="button"
                                onClick={() => resolveAndSend('cancel')}
                                className="px-2.5 py-1.5 rounded-lg text-[11px] text-[#617568] dark:text-[#9DB0A2] hover:underline cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          )}

                          {guide.step === 'weekly_amount_choice' && (
                            <div className="flex flex-wrap gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  resolveAndLaunchDirect(
                                    'contribution',
                                    guide.defaultWeeklyKes,
                                    'Weekly contribution via SAVA *334#'
                                  )
                                }
                                className="px-3 py-1.5 rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white font-semibold text-[11px] cursor-pointer"
                              >
                                Pay KSh {guide.defaultWeeklyKes}
                              </button>
                              <button
                                type="button"
                                onClick={() => resolveAndSend('Customize')}
                                className="px-3 py-1.5 rounded-lg border border-[#0E6B38] text-[#0E6B38] dark:text-[#6EE7A0] bg-white dark:bg-[#18271D] font-semibold text-[11px] cursor-pointer"
                              >
                                Customize Amount
                              </button>
                              <button
                                type="button"
                                onClick={() => resolveAndSend('cancel')}
                                className="px-2.5 py-1.5 rounded-lg text-[11px] text-[#617568] dark:text-[#9DB0A2] hover:underline cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          )}

                          {guide.step === 'select_penalty_type' && (
                            <div className="space-y-1.5">
                              <p className="text-[10px] text-amber-800 dark:text-amber-300 font-semibold">
                                Penalty fees are fixed and cannot be customized.
                              </p>
                              <div className="flex flex-wrap gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    resolveAndLaunchDirect(
                                      'fine',
                                      guide.absencePenaltyKes,
                                      'Fixed inattendance/absence penalty settlement via SAVA *334#'
                                    )
                                  }
                                  className="px-3 py-1.5 rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white font-semibold text-[11px] cursor-pointer"
                                >
                                  Inattendance / Absence Penalty (KSh {guide.absencePenaltyKes})
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    resolveAndLaunchDirect(
                                      'fine',
                                      guide.latePenaltyKes,
                                      'Fixed late arrival penalty settlement via SAVA *334#'
                                    )
                                  }
                                  className="px-3 py-1.5 rounded-lg border border-[#0E6B38] text-[#0E6B38] dark:text-[#6EE7A0] bg-white dark:bg-[#18271D] font-semibold text-[11px] cursor-pointer"
                                >
                                  Late Penalty (KSh {guide.latePenaltyKes})
                                </button>
                                {guide.netFinesOwedKes > 0 &&
                                  guide.netFinesOwedKes !== guide.latePenaltyKes &&
                                  guide.netFinesOwedKes !== guide.absencePenaltyKes && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        resolveAndLaunchDirect(
                                          'fine',
                                          guide.netFinesOwedKes,
                                          'Attendance penalty balance settlement via SAVA *334#'
                                        )
                                      }
                                      className="px-3 py-1.5 rounded-lg border border-amber-500/60 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 font-semibold text-[11px] cursor-pointer"
                                    >
                                      Owed Balance (KSh {guide.netFinesOwedKes})
                                    </button>
                                  )}
                                <button
                                  type="button"
                                  onClick={() => resolveAndSend('cancel')}
                                  className="px-2.5 py-1.5 rounded-lg text-[11px] text-[#617568] dark:text-[#9DB0A2] hover:underline cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          )}

                          {(guide.step === 'weekly_custom_amount' ||
                            guide.step === 'custom_loan_amount' ||
                            guide.step === 'custom_other_amount') && (
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                type="number"
                                min={10}
                                inputMode="numeric"
                                placeholder="Enter amount (KSh)"
                                value={customVal}
                                onChange={(e) =>
                                  setGuideCustomAmountByMsgId((prev) => ({
                                    ...prev,
                                    [msg.id]: e.target.value,
                                  }))
                                }
                                className="w-40 px-2.5 py-1.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-xs font-mono-num"
                              />
                              <button
                                type="button"
                                disabled={!Number.isFinite(parsedCustom) || parsedCustom < 10}
                                onClick={() => {
                                  if (!Number.isFinite(parsedCustom) || parsedCustom < 10) return;
                                  const cat: PaymentCategory =
                                    guide.step === 'custom_loan_amount'
                                      ? 'loan_repayment'
                                      : guide.step === 'custom_other_amount'
                                        ? 'other'
                                        : 'contribution';
                                  const notes =
                                    cat === 'contribution'
                                      ? `Custom weekly contribution (KSh ${parsedCustom}) via SAVA *334#`
                                      : cat === 'loan_repayment'
                                        ? 'Loan repayment via SAVA *334#'
                                        : 'Voluntary group/savings deposit via SAVA *334#';
                                  resolveAndLaunchDirect(cat, parsedCustom, notes);
                                }}
                                className="px-3 py-1.5 rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] disabled:opacity-50 text-white font-semibold text-[11px] cursor-pointer"
                              >
                                Pay via *334#
                              </button>
                              <button
                                type="button"
                                onClick={() => resolveAndSend('cancel')}
                                className="px-2 py-1.5 rounded-lg text-[11px] text-[#617568] dark:text-[#9DB0A2] hover:underline cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {msg.paymentDraft && (() => {
                      const draft = msg.paymentDraft;
                      const myDraftReqs = paymentRequests.filter((r) => r.memberUid === userAccount.uid);
                      const { reusableRequest } = findReusableOpenPaymentRequest({
                        existingRequests: myDraftReqs,
                        memberUid: userAccount.uid,
                        category: draft.category,
                        amountKes: Math.round(draft.amountKes),
                        relatedEntityType: '',
                        relatedEntityId: '',
                      });
                      const resolvedRequestId = reusableRequest?.id || draft.requestId || `sava_${msg.id}`;
                      const livePayReq = resolvedRequestId
                        ? paymentRequests.find((r) => r.id === resolvedRequestId) || null
                        : null;
                      const liveStdReq = resolvedRequestId
                        ? standardPaymentRequests.find(
                            (r) => r.requestId === resolvedRequestId || r.id === resolvedRequestId
                          ) || null
                        : null;
                      const isVerifiedPosted =
                        livePayReq?.status === 'verified' || liveStdReq?.status === 'confirmed';
                      const directAllyUri = buildAllyMemberPayUri({
                        requestId: resolvedRequestId,
                        category: draft.category,
                        targetFund:
                          draft.category === 'contribution'
                            ? '25_75_split'
                            : draft.category === 'fine'
                              ? 'penalty_income'
                              : draft.category === 'loan_repayment'
                                ? 'loan_repayment'
                                : 'individual_savings',
                        amountKes: draft.amountKes,
                        simSlot: draft.simSlot,
                        treasurerPhone: draft.treasurerPhone,
                        treasurerName: draft.treasurerName,
                        memberUid: userAccount.uid,
                        memberCode: userAccount.memberCode,
                        memberName: userAccount.displayName,
                        mode: 'background',
                        createdAtIso: livePayReq?.requestCreatedAtIso,
                      });
                      const showPatienceBanner =
                        draft.triggered &&
                        !isVerifiedPosted &&
                        shouldShowPaymentPatienceNotice({
                          status: livePayReq?.status || 'initiated',
                          startedAtMs: draft.triggeredAtMs,
                          submittedAtMs: livePayReq?.submittedAt?.toMillis?.() ?? null,
                          createdAtMs: livePayReq?.createdAt?.toMillis?.() ?? null,
                          nowMs: payNowMs,
                        });

                      return (
                        <div className="mt-2.5 rounded-xl border border-[#0E6B38]/40 bg-white dark:bg-[#142219] p-3 space-y-2 text-xs text-[#14231B] dark:text-[#EAF2EC]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold flex items-center gap-1.5 text-[#0E6B38] dark:text-[#6EE7A0]">
                              <Smartphone className="w-3.5 h-3.5" />
                              AllyMember *334# Payment Prompt
                            </span>
                            <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/60 text-[#0E6B38] dark:text-[#6EE7A0]">
                              {isVerifiedPosted
                                ? 'Verified & Posted'
                                : draft.triggered
                                  ? 'Triggered'
                                  : 'Awaiting Confirm'}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                            Recipient: <strong>{draft.treasurerName}</strong> (
                            {draft.treasurerPhone}) · Category:{' '}
                            <strong className="capitalize">
                              {draft.category.replace(/_/g, ' ')}
                            </strong>
                          </div>
                          {untrustedPaymentQueryFlags.length > 0 && (
                            <div className="p-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-[10px] text-amber-900 dark:text-amber-200">
                              Security lock: Untrusted URL parameters ({untrustedPaymentQueryFlags.join(', ')}) were ignored.
                            </div>
                          )}
                          {isVerifiedPosted ? (
                            <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-[11px] text-[#0E6B38] dark:text-[#6EE7A0] font-semibold">
                              Payment received &amp; auto-posted to your dashboard!
                              {livePayReq?.postedEntityId ? ` Receipt/Ref: ${livePayReq.postedEntityId}` : ''}
                              {livePayReq?.mpesaCode ? ` · M-Pesa: ${livePayReq.mpesaCode}` : ''}
                            </div>
                          ) : !draft.triggered ? (
                            <div className="space-y-2">
                              <div className="grid grid-cols-2 gap-2">
                                <div>
                                  <label className="block text-[10px] font-semibold mb-0.5">
                                    Amount (KES)
                                  </label>
                                  <input
                                    type="number"
                                    min={1}
                                    value={draft.amountKes}
                                    readOnly={draft.category === 'fine'}
                                    disabled={draft.category === 'fine'}
                                    onChange={(e) => {
                                      if (draft.category === 'fine') return;
                                      const nextVal = Math.max(1, Number(e.target.value) || 0);
                                      setMessages((prev) =>
                                        prev.map((m) =>
                                          m.id === msg.id && m.paymentDraft
                                            ? {
                                                ...m,
                                                paymentDraft: {
                                                  ...m.paymentDraft,
                                                  amountKes: nextVal,
                                                },
                                              }
                                            : m
                                        )
                                      );
                                    }}
                                    className={`w-full px-2 py-1.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-mono-num ${
                                      draft.category === 'fine'
                                        ? 'bg-amber-50 dark:bg-amber-950/30 opacity-85 cursor-not-allowed'
                                        : 'bg-white dark:bg-[#18271D]'
                                    }`}
                                  />
                                  {draft.category === 'fine' && (
                                    <p className="mt-0.5 text-[9px] font-semibold text-amber-800 dark:text-amber-300">
                                      Fixed penalty fee — cannot be customized.
                                    </p>
                                  )}
                                </div>
                                <div>
                                  <label className="block text-[10px] font-semibold mb-0.5">
                                    SIM Slot
                                  </label>
                                  <select
                                    value={draft.simSlot}
                                    onChange={(e) => {
                                      const nextSim = Number(e.target.value) as PaymentSimSlot;
                                      setMessages((prev) =>
                                        prev.map((m) =>
                                          m.id === msg.id && m.paymentDraft
                                            ? {
                                                ...m,
                                                paymentDraft: {
                                                  ...m.paymentDraft,
                                                  simSlot: nextSim,
                                                },
                                              }
                                            : m
                                        )
                                      );
                                    }}
                                    className="w-full px-2 py-1.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-xs"
                                  >
                                    <option value={0}>Auto / Prompt</option>
                                    <option value={1}>SIM 1</option>
                                    <option value={2}>SIM 2</option>
                                  </select>
                                </div>
                              </div>
                              <a
                                href={directAllyUri}
                                aria-disabled={payCardBusyId === msg.id}
                                onClick={(e) => {
                                  if (payCardBusyId === msg.id) {
                                    e.preventDefault();
                                    return;
                                  }
                                  markExternalAppLaunchWindow(600_000);
                                  void handleConfirmAndTriggerPayment(
                                    msg.id,
                                    { ...draft, requestId: resolvedRequestId },
                                    { skipBrowserLaunch: true }
                                  );
                                }}
                                className={`w-full py-2 px-3 rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white font-semibold text-xs flex items-center justify-center gap-1.5 ${
                                  payCardBusyId === msg.id ? 'opacity-60 pointer-events-none' : ''
                                }`}
                              >
                                <Smartphone className="w-3.5 h-3.5" />
                                <span>
                                  {payCardBusyId === msg.id
                                    ? 'Opening AllyMember *334#...'
                                    : `Confirm & Dial *334# (${formatKes(draft.amountKes)})`}
                                </span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                              <div className="flex justify-end">
                                <a
                                  href="tel:*334%23"
                                  onClick={() => markExternalAppLaunchWindow(600_000)}
                                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:underline"
                                >
                                  <Phone className="w-3 h-3" />
                                  Manual Dial (*334#)
                                </a>
                              </div>
                            </div>
                          ) : (() => {
                            const savaPrepDisplay = getActivePaymentProvider(livePayReq?.paymentProvider).describePreparation({
                              status: livePayReq?.status || 'initiated',
                              ussdStatus: livePayReq?.ussdStatus || 'ussd_triggered',
                              standardStatus: liveStdReq?.status,
                              preparationNote: liveStdReq?.preparationNote || livePayReq?.preparationNote,
                              mpesaCode: liveStdReq?.mpesaCode || livePayReq?.mpesaCode || '',
                              createdAtMs:
                                liveStdReq?.createdAt?.toMillis?.() ??
                                livePayReq?.createdAt?.toMillis?.() ??
                                null,
                              localStartedAtMs: draft.triggeredAtMs,
                              nowMs: payNowMs,
                            });
                            return (
                            <div className="space-y-2 pt-1">
                              <div
                                className={`p-2 rounded-lg border text-[11px] space-y-0.5 ${
                                  savaPrepDisplay.tone === 'error'
                                    ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
                                    : savaPrepDisplay.tone === 'warning'
                                      ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                                      : 'bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-[#0E6B38] dark:text-[#6EE7A0]'
                                }`}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-1.5">
                                  <span className="font-semibold">
                                    {savaPrepDisplay.headline || PAYMENT_PREPARING_MESSAGE} (Request {draft.requestId})
                                  </span>
                                  <span className="font-mono-num text-[10px] px-1.5 py-0.5 rounded bg-white/80 dark:bg-[#121F17] border border-[#DCE5DC] dark:border-[#2A3D30]">
                                    {savaPrepDisplay.stageLabel}
                                  </span>
                                </div>
                                <div className="text-[10px] opacity-90">
                                  {savaPrepDisplay.detail}
                                </div>
                              </div>
                              {showPatienceBanner && (
                                <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-[11px] text-amber-950 dark:text-amber-200 leading-relaxed">
                                  <strong className="block mb-0.5">Verification In Progress (40s+):</strong>
                                  {PAYMENT_PATIENCE_NOTICE_MESSAGE}
                                </div>
                              )}
                              <div className="flex flex-wrap items-center gap-2">
                                <a
                                  href={directAllyUri}
                                  onClick={() => markExternalAppLaunchWindow(600_000)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-[11px] font-semibold"
                                >
                                  <Smartphone className="w-3.5 h-3.5" />
                                  Open AllyMember *334#
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                                <a
                                  href="tel:*334%23"
                                  onClick={() => markExternalAppLaunchWindow(600_000)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[11px] font-semibold text-[#14231B] dark:text-[#EAF2EC]"
                                >
                                  <Phone className="w-3 h-3" />
                                  Manual Dial (*334#)
                                </a>
                              </div>
                              {draft.mpesaSubmittedCode ? (
                                <div className="text-[11px] font-mono-num text-[#0E6B38] dark:text-[#6EE7A0]">
                                  M-Pesa code submitted: {draft.mpesaSubmittedCode} (Awaiting Treasurer verification)
                                </div>
                              ) : (
                                draft.requestId && (
                                  <div className="flex items-center gap-1.5">
                                    <input
                                      type="text"
                                      maxLength={20}
                                      value={payMpesaCodeDrafts[msg.id] || ''}
                                      onChange={(e) =>
                                        setPayMpesaCodeDrafts((prev) => ({
                                          ...prev,
                                          [msg.id]: e.target.value.toUpperCase(),
                                        }))
                                      }
                                      placeholder="Optional: Paste M-Pesa code (e.g. UC84...)"
                                      className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-xs font-mono-num"
                                    />
                                    <button
                                      type="button"
                                      disabled={payCardBusyId === msg.id}
                                      onClick={() =>
                                        void handleSubmitSavaMpesaCode(
                                          msg.id,
                                          draft.requestId!
                                        )
                                      }
                                      className="px-2.5 py-1.5 rounded-lg bg-[#0E6B38] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-60 shrink-0"
                                    >
                                      Submit Code
                                    </button>
                                  </div>
                                )
                              )}
                            </div>
                            );
                          })()}
                        </div>
                      );
                    })()}

                    {msg.personalSummary && (
                      <div className="mt-2.5 pt-2 border-t border-[#DCE5DC] dark:border-[#2A3D30] grid grid-cols-2 gap-1.5 text-[11px]">
                        <div>
                          <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Savings: </span>
                          <strong className="font-mono-num">
                            {formatKes(msg.personalSummary.individualSavingsBalanceKes)}
                          </strong>
                        </div>
                        <div>
                          <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Loans Owed: </span>
                          <strong className="font-mono-num">
                            {formatKes(msg.personalSummary.outstandingLoanKes)}
                          </strong>
                        </div>
                      </div>
                    )}

                    {msg.offerPdfStatement && (
                      <div className="mt-2.5">
                        <button
                          type="button"
                          disabled={pdfBusyId === msg.id}
                          onClick={() =>
                            void handleDownloadOwnStatementPdf(msg.id, msg.personalSummary)
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                        >
                          <Download className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {pdfBusyId === msg.id
                              ? 'Generating PDF...'
                              : 'Download My Statement PDF'}
                          </span>
                        </button>
                      </div>
                    )}

                    {msg.offerUserManualPdf && (
                      <div className="mt-2.5">
                        <button
                          type="button"
                          onClick={() =>
                            void exportUserManualPdf({ roleLabel: userAccount.role })
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5 shrink-0" />
                          <span>Download User Manual PDF</span>
                        </button>
                      </div>
                    )}

                    {msg.offerDraftPdf && (
                      <div className="mt-2.5">
                        <button
                          type="button"
                          disabled={pdfBusyId === msg.id}
                          onClick={async () => {
                            setPdfBusyId(msg.id);
                            try {
                              await exportSavaDraftPdf({
                                title: msg.pdfTitle || 'SAVA Draft & Summary',
                                body: msg.text,
                                memberName: userAccount.displayName,
                                roleLabel: userAccount.role,
                              });
                            } catch (err) {
                              setActionNotice(
                                err instanceof Error ? err.message : 'Unable to generate PDF.'
                              );
                            } finally {
                              setPdfBusyId(null);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                        >
                          <Download className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {pdfBusyId === msg.id ? 'Generating PDF...' : 'Download SAVA PDF'}
                          </span>
                        </button>
                      </div>
                    )}

                    {msg.offerCheckInAction && (
                      <div className="mt-2.5">
                        <button
                          type="button"
                          disabled={checkInBusyId === msg.id}
                          onClick={() =>
                            void handleSelfCheckInFromSava(msg.id, msg.offerCheckInAction!)
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                        >
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {checkInBusyId === msg.id
                              ? 'Recording Check-In...'
                              : msg.offerCheckInAction.label}
                          </span>
                        </button>
                      </div>
                    )}

                    {msg.workflowTrigger === 'import_historical_minutes' && isSecretary && (
                      <div className="mt-2.5">
                        <button
                          type="button"
                          disabled={histBusy}
                          onClick={() => void handleRunHistoricalImport()}
                          className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                        >
                          <ClipboardList className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {histBusy
                              ? 'Importing Oct–Nov 2026...'
                              : 'Import Oct–Nov 2026 Archive'}
                          </span>
                        </button>
                      </div>
                    )}

                    {msg.matchingReceipts && msg.matchingReceipts.length > 0 && (
                      <div className="mt-2.5 space-y-1.5">
                        {msg.matchingReceipts.map((r) => (
                          <div
                            key={r.receiptNumber}
                            className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#142219] p-2 text-[11px] flex flex-wrap items-center justify-between gap-2"
                          >
                            <div>
                              <div className="font-semibold font-mono-num">
                                {r.receiptNumber} · {formatKes(r.amountKes)}
                              </div>
                              <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                                {r.memberName} · {r.receiptDate}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => void exportReceiptPdf(r)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#0E6B38] text-white font-semibold cursor-pointer"
                              >
                                <Download className="w-3 h-3" />
                                <span>PDF</span>
                              </button>
                              <a
                                href={getWhatsAppShareUrl(
                                  `Success Allies Receipt ${r.receiptNumber} | Member: ${r.memberName} | Amount: ${formatKes(r.amountKes)} | Date: ${r.receiptDate}`
                                )}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#0E6B38] text-[#0E6B38] dark:text-[#6EE7A0] font-semibold"
                              >
                                <Share2 className="w-3 h-3" />
                                <span>WhatsApp</span>
                              </a>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {msg.navigationActions && msg.navigationActions.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {msg.navigationActions.map((navTarget) => (
                          <button
                            key={`${navTarget.nav}_${navTarget.subTab || 'root'}_${navTarget.label}`}
                            type="button"
                            onClick={() => onNavigate(navTarget)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#0E6B38]/40 bg-white dark:bg-[#142219] text-[#0E6B38] dark:text-[#6EE7A0] text-[11px] font-semibold hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer"
                          >
                            <span>{navTarget.label}</span>
                            <ArrowRight className="w-3 h-3" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {!isUser && msg.citedSources && msg.citedSources.length > 0 && (
                    <div className="max-w-[92%] text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] flex items-start gap-1.5 px-1">
                      <FileText className="w-3 h-3 shrink-0 mt-0.5 text-[#0E6B38] dark:text-[#6EE7A0]" />
                      <span>Source: {msg.citedSources.join(' · ')}</span>
                    </div>
                  )}

                  {!isUser && msg.contacts && msg.contacts.length > 0 && (
                    <div className="w-[92%] space-y-1.5 pt-0.5">
                      {msg.contacts.map((contact) => (
                        <SupportContactCard key={contact.key} contact={contact} />
                      ))}
                    </div>
                  )}

                  <div className="flex items-center gap-2.5 px-1 text-[10px] text-[#4B5E52] dark:text-[#9DB0A2] tabular-nums">
                    <span>{msg.timestamp}</span>
                    {!isUser && msg.id !== 'sava_welcome' && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(msg.text);
                              setCopiedMsgId(msg.id);
                              window.setTimeout(() => {
                                setCopiedMsgId((prev) => (prev === msg.id ? null : prev));
                              }, 2000);
                            } catch {
                              setActionNotice('Copy failed — please select text manually.');
                            }
                          }}
                          aria-label="Copy SAVA response"
                          title="Copy message"
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded cursor-pointer ${
                            copiedMsgId === msg.id
                              ? 'text-[#0E6B38] dark:text-[#6EE7A0] font-semibold'
                              : 'hover:text-[#14231B] dark:hover:text-[#EAF2EC]'
                          }`}
                        >
                          {copiedMsgId === msg.id ? (
                            <>
                              <Check className="w-3 h-3" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            setPdfBusyId(msg.id);
                            try {
                              await exportSavaDraftPdf({
                                title: msg.pdfTitle || msg.questionContext || 'SAVA Summary',
                                body: msg.text,
                                memberName: userAccount.displayName,
                                roleLabel: userAccount.role,
                              });
                            } catch {
                              setActionNotice('Unable to export PDF for this message.');
                            } finally {
                              setPdfBusyId(null);
                            }
                          }}
                          disabled={pdfBusyId === msg.id}
                          aria-label="Download SAVA message as PDF"
                          title="Save as PDF"
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded cursor-pointer hover:text-[#14231B] dark:hover:text-[#EAF2EC] disabled:opacity-50"
                        >
                          <Download className="w-3 h-3" />
                          <span>{pdfBusyId === msg.id ? 'PDF...' : 'PDF'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(msg.feedback)}
                          onClick={() => void handleFeedback(msg.id, 'helpful')}
                          aria-label="Mark answer helpful"
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded cursor-pointer ${
                            msg.feedback === 'helpful'
                              ? 'text-[#0E6B38] dark:text-[#6EE7A0] font-semibold'
                              : 'hover:text-[#14231B] dark:hover:text-[#EAF2EC]'
                          }`}
                        >
                          <ThumbsUp className="w-3 h-3" />
                          <span>{msg.feedback === 'helpful' ? 'Helpful' : ''}</span>
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(msg.feedback)}
                          onClick={() => void handleFeedback(msg.id, 'not_helpful')}
                          aria-label="Mark answer not helpful"
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded cursor-pointer ${
                            msg.feedback === 'not_helpful'
                              ? 'text-amber-700 dark:text-amber-300 font-semibold'
                              : 'hover:text-[#14231B] dark:hover:text-[#EAF2EC]'
                          }`}
                        >
                          <ThumbsDown className="w-3 h-3" />
                          <span>{msg.feedback === 'not_helpful' ? 'Noted' : ''}</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {isThinking && (
              <div className="flex items-start" role="status" aria-live="polite">
                <div className="inline-flex items-center gap-2 rounded-2xl rounded-bl-sm px-4 py-2.5 text-[13px] bg-white dark:bg-[#19281E] text-[#14231B] dark:text-[#EAF2EC] border border-[#DCE5DC] dark:border-[#2A3D30] shadow-xs">
                  <span className="inline-flex items-center gap-1" aria-hidden="true">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#0E6B38] dark:bg-[#6EE7A0] animate-bounce [animation-delay:-0.25s]" />
                    <span className="w-1.5 h-1.5 rounded-full bg-[#0E6B38] dark:bg-[#6EE7A0] animate-bounce [animation-delay:-0.12s]" />
                    <span className="w-1.5 h-1.5 rounded-full bg-[#0E6B38] dark:bg-[#6EE7A0] animate-bounce" />
                  </span>
                  <span className="text-xs font-medium text-[#4B5E52] dark:text-[#9DB0A2]">
                    Typing...
                  </span>
                </div>
              </div>
            )}

            {actionNotice && (
              <div
                className={`rounded-xl px-3 py-2 text-[11px] border ${
                  /^(Unable|Assistant|Notice)/i.test(actionNotice)
                    ? 'border-amber-300 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200'
                    : 'border-emerald-200 bg-emerald-50/70 dark:bg-emerald-950/25 text-[#0E6B38] dark:text-[#6EE7A0]'
                }`}
              >
                {actionNotice}
              </div>
            )}

            <div ref={scrollEndRef} className="h-1" />
          </div>

          {/* Compact Quick Actions Strip (kept outside scroll area so messages never clip) */}
          {(messages.length <= 2 || showSuggestions) ? (
            <div className="px-3 py-2 border-t border-[#DCE5DC] dark:border-[#24382A] bg-white/95 dark:bg-[#15231A] shrink-0">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2]">
                  Quick actions
                </span>
                {messages.length > 2 && (
                  <button
                    type="button"
                    onClick={() => setShowSuggestions(false)}
                    className="text-[11px] font-medium text-[#0E6B38] dark:text-[#6EE7A0] hover:underline cursor-pointer"
                  >
                    Hide
                  </button>
                )}
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 flex-nowrap">
                {suggestedQuestions.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => {
                      setShowSuggestions(false);
                      void handleSend(q);
                    }}
                    className="px-3 py-1.5 min-h-[34px] rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#F6F9F6] dark:bg-[#1C2D22] hover:bg-emerald-50 dark:hover:bg-[#243B2C] text-[12px] font-medium text-[#14231B] dark:text-[#EAF2EC] whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="px-3 pt-1.5 pb-1 bg-white dark:bg-[#15231A] border-t border-[#DCE5DC]/70 dark:border-[#24382A] flex items-center justify-start shrink-0">
              <button
                type="button"
                onClick={() => setShowSuggestions(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium text-[#0E6B38] dark:text-[#6EE7A0] hover:bg-emerald-50 dark:hover:bg-[#1F3125] transition-colors cursor-pointer"
              >
                <Sparkles className="w-3 h-3" />
                <span>Quick actions</span>
              </button>
            </div>
          )}

          {attachedImage && (
            <div className="px-3 py-2 border-t border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <img
                  src={attachedImage}
                  alt="Preview"
                  className="w-10 h-10 rounded-lg object-cover border border-[#DCE5DC] dark:border-[#2A3D30]"
                />
                <span className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] truncate">
                  Photo ready to send
                </span>
              </div>
              <button
                type="button"
                onClick={() => setAttachedImage(null)}
                aria-label="Remove attached photo"
                className="p-1.5 rounded-lg hover:bg-[#F3F6F3] dark:hover:bg-[#223528] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSend(input);
            }}
            className="px-2.5 pt-2 pb-[max(0.625rem,env(safe-area-inset-bottom))] bg-white dark:bg-[#15231A] flex items-center gap-1.5 shrink-0"
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              data-allow-background-picker="true"
              onClick={() => markExternalAppLaunchWindow(600_000)}
              onChange={(e) => void handleImagePicked(e)}
              className="hidden"
            />
            <button
              type="button"
              data-allow-background-picker="true"
              onPointerDown={() => markExternalAppLaunchWindow(600_000)}
              onTouchStart={() => markExternalAppLaunchWindow(600_000)}
              onClick={() => void openInPageCamera()}
              aria-label="Take or attach photo"
              title="In-app camera / Upload photo"
              className="p-2.5 min-h-[44px] min-w-[42px] rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#F6F9F6] dark:bg-[#1C2D22] text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#ECF2EC] dark:hover:bg-[#243B2C] flex items-center justify-center cursor-pointer shrink-0"
            >
              <Camera className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => void handleToggleVoiceInput()}
              aria-label={isListening ? 'Stop voice input' : 'Start voice input'}
              title={isListening ? 'Listening... tap to stop' : 'Speak to SAVA'}
              className={`p-2.5 min-h-[44px] min-w-[42px] rounded-xl border flex items-center justify-center cursor-pointer shrink-0 transition-colors ${
                isListening
                  ? 'border-red-500 bg-red-600 text-white animate-pulse'
                  : 'border-[#DCE5DC] dark:border-[#2A3D30] bg-[#F6F9F6] dark:bg-[#1C2D22] text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#ECF2EC] dark:hover:bg-[#243B2C]'
              }`}
            >
              {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>
            <input
              ref={inputRef}
              type="text"
              value={input}
              maxLength={500}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                isListening ? 'Listening in English/Swahili...' : 'Message SAVA...'
              }
              aria-label="Message SAVA"
              className="flex-1 min-w-0 px-3.5 py-2.5 min-h-[44px] rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#F6F9F6] dark:bg-[#1C2D22] text-sm text-[#14231B] dark:text-[#EAF2EC] placeholder:text-[#4B5E52]/70 focus:outline-none focus:ring-2 focus:ring-[#0E6B38]"
            />
            <button
              type="submit"
              disabled={(!input.trim() && !attachedImage) || isThinking}
              aria-label="Send message to SAVA"
              className="px-3.5 py-2.5 min-h-[44px] min-w-[46px] rounded-xl bg-[#0E6B38] hover:bg-[#0B572D] disabled:opacity-45 text-white flex items-center justify-center cursor-pointer transition-colors shrink-0"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </>
      )}

      {/* In-Page Camera Modal (keeps browser tab open without launching external tab-killing camera) */}
      {cameraModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Take a photo for SAVA"
          data-camera-modal-open="true"
          className="fixed inset-0 z-[70] bg-black/75 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-2xl overflow-hidden shadow-2xl">
            <div className="px-4 py-3 bg-[#0E6B38] text-white flex items-center justify-between">
              <span className="text-sm font-semibold">Take Photo for SAVA</span>
              <button
                type="button"
                onClick={closeCameraModal}
                aria-label="Close camera"
                className="p-1.5 rounded-lg hover:bg-white/15 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 space-y-3">
              {cameraError ? (
                <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3 text-xs text-amber-900 dark:text-amber-200">
                  {cameraError}
                </div>
              ) : (
                <div className="relative rounded-xl overflow-hidden bg-black aspect-[4/3] flex items-center justify-center">
                  {cameraStarting && (
                    <div className="absolute inset-0 flex items-center justify-center text-white text-xs gap-2 bg-black/60">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Starting camera...
                    </div>
                  )}
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    autoPlay
                    className="w-full h-full object-cover"
                  />
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  data-allow-background-picker="true"
                  onPointerDown={() => markExternalAppLaunchWindow(600_000)}
                  onTouchStart={() => markExternalAppLaunchWindow(600_000)}
                  onClick={() => {
                    markExternalAppLaunchWindow(600_000);
                    fileInputRef.current?.click();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#223528] cursor-pointer"
                >
                  <ImagePlus className="w-4 h-4" />
                  Choose Photo
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={closeCameraModal}
                    className="px-3 py-2 min-h-[40px] rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold text-[#4B5E52] dark:text-[#9DB0A2] hover:bg-[#F3F6F3] dark:hover:bg-[#223528] cursor-pointer"
                  >
                    Cancel
                  </button>
                  {!cameraError && (
                    <button
                      type="button"
                      onClick={capturePhotoFromVideo}
                      disabled={cameraStarting}
                      className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-xl bg-[#0E6B38] hover:bg-[#0B572D] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                    >
                      <Camera className="w-4 h-4" />
                      Capture Photo
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
