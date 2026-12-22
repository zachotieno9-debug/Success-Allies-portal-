import { formatKes } from './accounting';
import { normalizeKenyaPhone } from './integrationMatching';
import type {
  DigitalReceipt,
  NotificationDeliveryChannel,
  NotificationDeliveryLogRecord,
  NotificationDeliveryStatus,
} from '../types/portal';

export interface DeliveryLogSummaryStats {
  total: number;
  smsCount: number;
  pushCount: number;
  deliveredOrReadCount: number;
  sentOrQueuedCount: number;
  failedCount: number;
}

export interface DeliveryLogFilterOptions {
  channel: 'ALL' | 'sms' | 'push_group';
  status: 'ALL' | 'delivered_read' | 'queued_sent' | 'failed';
  search: string;
  dateFrom?: string;
  dateTo?: string;
}

export function buildPaymentReceiptSmsText(params: {
  memberName: string;
  receiptNumber: string;
  amountKes: number;
  categoryLabel: string;
  mpesaCode?: string;
  dateLabel?: string;
}): string {
  const cleanMember = (params.memberName || 'Member').trim();
  const cleanReceipt = (params.receiptNumber || 'SA-RCP').trim();
  const cleanCategory = (params.categoryLabel || 'Payment').replace(/_/g, ' ').trim();
  const cleanRef = (params.mpesaCode || '').trim().toUpperCase();
  const cleanDate = (params.dateLabel || '').trim();

  const refPart = cleanRef ? ` (M-Pesa ${cleanRef})` : '';
  const datePart = cleanDate ? ` on ${cleanDate}` : '';

  return `Success Allies Receipt ${cleanReceipt}: Confirmed ${formatKes(params.amountKes)} for ${cleanCategory}${refPart} from ${cleanMember}${datePart}. Thank you.`.slice(
    0,
    580
  );
}

export function buildSmsLaunchUri(phone: string, messageBody: string): string {
  const normalized = normalizeKenyaPhone(phone);
  const target = normalized
    ? `+${normalized}`
    : (phone || '').replace(/[^\d+]/g, '');
  const encoded = encodeURIComponent((messageBody || '').trim());
  return target ? `sms:${target}?body=${encoded}` : `sms:?body=${encoded}`;
}

export function formatDeliveryChannelLabel(channel: NotificationDeliveryChannel): string {
  if (channel === 'sms') return 'SMS';
  if (channel === 'push') return 'Push Alert';
  return 'In-App Inbox';
}

export function formatDeliveryStatusLabel(status: NotificationDeliveryStatus): string {
  if (status === 'queued') return 'Queued';
  if (status === 'sent') return 'Sent';
  if (status === 'delivered') return 'Delivered';
  if (status === 'read') return 'Read by Member';
  return 'Failed';
}

export function summarizeDeliveryLogs(
  logs: NotificationDeliveryLogRecord[]
): DeliveryLogSummaryStats {
  let smsCount = 0;
  let pushCount = 0;
  let deliveredOrReadCount = 0;
  let sentOrQueuedCount = 0;
  let failedCount = 0;

  for (const log of logs) {
    if (log.channel === 'sms') smsCount += 1;
    else pushCount += 1;

    if (log.status === 'delivered' || log.status === 'read') deliveredOrReadCount += 1;
    else if (log.status === 'failed') failedCount += 1;
    else sentOrQueuedCount += 1;
  }

  return {
    total: logs.length,
    smsCount,
    pushCount,
    deliveredOrReadCount,
    sentOrQueuedCount,
    failedCount,
  };
}

export function filterDeliveryLogs(
  logs: NotificationDeliveryLogRecord[],
  filters: DeliveryLogFilterOptions
): NotificationDeliveryLogRecord[] {
  const q = (filters.search || '').trim().toLowerCase();
  const from = (filters.dateFrom || '').trim();
  const to = (filters.dateTo || '').trim();

  return logs.filter((log) => {
    if (filters.channel === 'sms' && log.channel !== 'sms') return false;
    if (filters.channel === 'push_group' && log.channel === 'sms') return false;

    if (filters.status === 'delivered_read' && log.status !== 'delivered' && log.status !== 'read') {
      return false;
    }
    if (filters.status === 'queued_sent' && log.status !== 'queued' && log.status !== 'sent') {
      return false;
    }
    if (filters.status === 'failed' && log.status !== 'failed') return false;

    const sentDay = (log.sentAtIso || '').slice(0, 10);
    if (from && sentDay && sentDay < from) return false;
    if (to && sentDay && sentDay > to) return false;

    if (q) {
      const haystack = [
        log.memberName,
        log.recipientPhone,
        log.receiptNumber,
        log.mpesaCode,
        log.title,
        log.messagePreview,
        log.providerName,
        log.paymentCategory,
        log.failureReason,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    return true;
  });
}

export function findReceiptDeliveryCoverage(
  receipts: DigitalReceipt[],
  logs: NotificationDeliveryLogRecord[]
): Array<{
  receipt: DigitalReceipt;
  hasPushLog: boolean;
  hasSmsLog: boolean;
  latestStatus: NotificationDeliveryStatus | 'none';
}> {
  const byReceipt = new Map<string, NotificationDeliveryLogRecord[]>();
  for (const log of logs) {
    const key = (log.receiptNumber || '').trim().toUpperCase();
    if (!key) continue;
    const arr = byReceipt.get(key) || [];
    arr.push(log);
    byReceipt.set(key, arr);
  }

  return receipts
    .filter((r) => r.status === 'valid')
    .map((receipt) => {
      const matches = byReceipt.get((receipt.receiptNumber || '').trim().toUpperCase()) || [];
      const hasPushLog = matches.some((m) => m.channel === 'push' || m.channel === 'in_app');
      const hasSmsLog = matches.some((m) => m.channel === 'sms');
      const latestStatus = matches[0]?.status || 'none';
      return {
        receipt,
        hasPushLog,
        hasSmsLog,
        latestStatus,
      };
    });
}

function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildDeliveryLogsCsv(logs: NotificationDeliveryLogRecord[]): string {
  const headers = [
    'Sent At (ISO)',
    'Delivered/Read At (ISO)',
    'Member Name',
    'Recipient Phone',
    'Channel',
    'Status',
    'Receipt Number',
    'M-Pesa Code',
    'Amount (KES)',
    'Category',
    'Provider',
    'Source App',
    'Title',
    'Message',
    'Failure Reason',
    'Triggered By',
  ];

  const rows = logs.map((l) => [
    l.sentAtIso,
    l.deliveredAtIso,
    l.memberName,
    l.recipientPhone,
    formatDeliveryChannelLabel(l.channel),
    formatDeliveryStatusLabel(l.status),
    l.receiptNumber,
    l.mpesaCode,
    l.amountKes,
    l.paymentCategory,
    l.providerName,
    l.sourceApp,
    l.title,
    l.messagePreview,
    l.failureReason,
    l.triggeredByName,
  ]);

  return [headers, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\n');
}
