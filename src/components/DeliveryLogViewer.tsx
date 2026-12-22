import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  MessageSquare,
  RotateCcw,
  Search,
  Send,
  Smartphone,
  XCircle,
} from 'lucide-react';
import { formatKes } from '../lib/accounting';
import {
  buildDeliveryLogsCsv,
  buildPaymentReceiptSmsText,
  buildSmsLaunchUri,
  filterDeliveryLogs,
  findReceiptDeliveryCoverage,
  formatDeliveryChannelLabel,
  formatDeliveryStatusLabel,
  summarizeDeliveryLogs,
} from '../lib/deliveryLogHelpers';
import {
  dispatchReceiptAlertAndLog,
  updateNotificationDeliveryLogStatus,
} from '../lib/portalService';
import type {
  DigitalReceipt,
  DirectoryMember,
  NotificationDeliveryLogRecord,
  NotificationDeliveryStatus,
  TreasurerSubmissionRecord,
  UserAccount,
} from '../types/portal';

interface DeliveryLogViewerProps {
  currentUser: UserAccount;
  approvedMembers: DirectoryMember[];
  receipts: DigitalReceipt[];
  treasurerSubmissions: TreasurerSubmissionRecord[];
  deliveryLogs: NotificationDeliveryLogRecord[];
  memberPhonesByUid: Record<string, string>;
}

function formatEatTimestamp(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 19);
  return new Intl.DateTimeFormat('en-KE', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

function statusTextClass(status: NotificationDeliveryStatus): string {
  if (status === 'read' || status === 'delivered') {
    return 'text-[#0E6B38] dark:text-[#6EE7A0]';
  }
  if (status === 'failed') {
    return 'text-red-700 dark:text-red-400';
  }
  return 'text-[#A56D0A] dark:text-[#FBBF24]';
}

function StatusIcon({ status }: { status: NotificationDeliveryStatus }) {
  if (status === 'read' || status === 'delivered') {
    return <CheckCircle2 className="w-3.5 h-3.5 text-[#0E6B38] dark:text-[#6EE7A0] shrink-0" />;
  }
  if (status === 'failed') {
    return <XCircle className="w-3.5 h-3.5 text-red-700 dark:text-red-400 shrink-0" />;
  }
  return <Clock className="w-3.5 h-3.5 text-[#A56D0A] dark:text-[#FBBF24] shrink-0" />;
}

export function DeliveryLogViewer({
  currentUser,
  approvedMembers,
  receipts,
  treasurerSubmissions,
  deliveryLogs,
  memberPhonesByUid,
}: DeliveryLogViewerProps) {
  const [channelFilter, setChannelFilter] = useState<'ALL' | 'sms' | 'push_group'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'delivered_read' | 'queued_sent' | 'failed'>(
    'ALL'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [busyKey, setBusyKey] = useState('');
  const [bannerMsg, setBannerMsg] = useState('');
  const [bannerErr, setBannerErr] = useState('');
  const [copiedId, setCopiedId] = useState('');

  // Editable phone overrides per member UID or receipt ID
  const [phoneOverrides, setPhoneOverrides] = useState<Record<string, string>>({});
  const [failureNoteDrafts, setFailureNoteDrafts] = useState<Record<string, string>>({});
  const [showComposer, setShowComposer] = useState(false);

  // Manual receipt alert composer
  const [composerMemberUid, setComposerMemberUid] = useState('');
  const [composerPhone, setComposerPhone] = useState('');
  const [composerReceiptNo, setComposerReceiptNo] = useState('');
  const [composerMpesaCode, setComposerMpesaCode] = useState('');
  const [composerAmountKes, setComposerAmountKes] = useState('200');
  const [composerCategory, setComposerCategory] = useState('Weekly Contribution');

  const inferredPhonesByUid = useMemo(() => {
    const map: Record<string, string> = { ...memberPhonesByUid };
    for (const sub of treasurerSubmissions) {
      if (sub.matchedMemberUid && sub.senderPhone && !map[sub.matchedMemberUid]) {
        map[sub.matchedMemberUid] = sub.senderPhone;
      }
    }
    return map;
  }, [memberPhonesByUid, treasurerSubmissions]);

  const mpesaByReceiptNo = useMemo(() => {
    const map = new Map<string, string>();
    for (const sub of treasurerSubmissions) {
      if (sub.receiptNumber && sub.mpesaCode) {
        map.set(sub.receiptNumber.trim().toUpperCase(), sub.mpesaCode);
      }
    }
    return map;
  }, [treasurerSubmissions]);

  const summary = useMemo(() => summarizeDeliveryLogs(deliveryLogs), [deliveryLogs]);

  const filteredLogs = useMemo(
    () =>
      filterDeliveryLogs(deliveryLogs, {
        channel: channelFilter,
        status: statusFilter,
        search: searchQuery,
        dateFrom,
        dateTo,
      }),
    [deliveryLogs, channelFilter, statusFilter, searchQuery, dateFrom, dateTo]
  );

  const recentReceiptCoverage = useMemo(
    () => findReceiptDeliveryCoverage(receipts, deliveryLogs).slice(0, 12),
    [receipts, deliveryLogs]
  );

  const resolvePhoneForReceipt = (receipt: DigitalReceipt): string => {
    const key = receipt.id || receipt.receiptNumber;
    if (phoneOverrides[key] !== undefined) return phoneOverrides[key];
    return inferredPhonesByUid[receipt.memberUid] || '';
  };

  const handleCopyText = async (text: string, tag: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(tag);
      window.setTimeout(() => setCopiedId(''), 2500);
    } catch {
      setBannerErr('Clipboard copy was blocked by the browser.');
    }
  };

  const handleDownloadCsv = () => {
    const csv = buildDeliveryLogsCsv(filteredLogs);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `success-allies-delivery-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleSendPushForReceipt = async (receipt: DigitalReceipt) => {
    const key = `push_${receipt.receiptNumber}`;
    setBusyKey(key);
    setBannerMsg('');
    setBannerErr('');
    try {
      const mpesaCode = mpesaByReceiptNo.get(receipt.receiptNumber.trim().toUpperCase()) || '';
      const phone = resolvePhoneForReceipt(receipt);
      const smsText = buildPaymentReceiptSmsText({
        memberName: receipt.memberName,
        receiptNumber: receipt.receiptNumber,
        amountKes: receipt.amountKes,
        categoryLabel: receipt.category,
        mpesaCode,
        dateLabel: receipt.receiptDate,
      });
      await dispatchReceiptAlertAndLog({
        memberUid: receipt.memberUid,
        memberName: receipt.memberName,
        recipientPhone: phone,
        channel: 'push',
        receiptNumber: receipt.receiptNumber,
        mpesaCode,
        amountKes: receipt.amountKes,
        paymentCategory: receipt.category,
        title: `Payment Receipt Confirmed (${receipt.receiptNumber})`,
        message: smsText,
        providerName: 'AllyMember Push & Portal Inbox',
        relatedEntityType: 'receipt',
        relatedEntityId: receipt.id || receipt.receiptNumber,
        actor: currentUser,
      });
      setBannerMsg(
        `Sent Push & In-App receipt alert to ${receipt.memberName} for ${receipt.receiptNumber}.`
      );
    } catch (err) {
      setBannerErr(err instanceof Error ? err.message : 'Unable to send push receipt alert.');
    } finally {
      setBusyKey('');
    }
  };

  const handleLogSmsForReceipt = async (receipt: DigitalReceipt) => {
    const key = `sms_${receipt.receiptNumber}`;
    setBusyKey(key);
    setBannerMsg('');
    setBannerErr('');
    try {
      const phone = resolvePhoneForReceipt(receipt).trim();
      const mpesaCode = mpesaByReceiptNo.get(receipt.receiptNumber.trim().toUpperCase()) || '';
      const smsText = buildPaymentReceiptSmsText({
        memberName: receipt.memberName,
        receiptNumber: receipt.receiptNumber,
        amountKes: receipt.amountKes,
        categoryLabel: receipt.category,
        mpesaCode,
        dateLabel: receipt.receiptDate,
      });
      await dispatchReceiptAlertAndLog({
        memberUid: receipt.memberUid,
        memberName: receipt.memberName,
        recipientPhone: phone,
        channel: 'sms',
        receiptNumber: receipt.receiptNumber,
        mpesaCode,
        amountKes: receipt.amountKes,
        paymentCategory: receipt.category,
        title: `SMS Payment Receipt (${receipt.receiptNumber})`,
        message: smsText,
        providerName: phone ? 'Device SMS Composer' : 'Device SMS Composer (Missing Phone)',
        status: phone ? 'sent' : 'failed',
        relatedEntityType: 'receipt',
        relatedEntityId: receipt.id || receipt.receiptNumber,
        actor: currentUser,
      });

      if (phone) {
        try {
          await navigator.clipboard.writeText(smsText);
        } catch {
          // Non-blocking fallback
        }
        setBannerMsg(
          `Logged SMS dispatch to ${receipt.memberName} (${phone}) for ${receipt.receiptNumber} and copied SMS text.`
        );
      } else {
        setBannerErr(
          `Logged failed SMS attempt for ${receipt.memberName}: no phone number on file. Enter their 07.../01... phone and retry.`
        );
      }
    } catch (err) {
      setBannerErr(err instanceof Error ? err.message : 'Unable to log SMS receipt alert.');
    } finally {
      setBusyKey('');
    }
  };

  const handleMarkStatus = async (
    log: NotificationDeliveryLogRecord,
    nextStatus: NotificationDeliveryStatus
  ) => {
    if (!log.id) return;
    setBusyKey(`status_${log.id}`);
    setBannerMsg('');
    setBannerErr('');
    try {
      const failReason =
        nextStatus === 'failed'
          ? (failureNoteDrafts[log.id] || '').trim() || 'Marked failed by Treasurer during audit.'
          : '';
      await updateNotificationDeliveryLogStatus({
        logId: log.id,
        status: nextStatus,
        failureReason: failReason,
        deliveredAtIso:
          nextStatus === 'delivered' || nextStatus === 'read' ? new Date().toISOString() : '',
      });
      setBannerMsg(
        `Updated ${formatDeliveryChannelLabel(log.channel)} log for ${log.memberName} to ${formatDeliveryStatusLabel(nextStatus)}.`
      );
    } catch (err) {
      setBannerErr(err instanceof Error ? err.message : 'Unable to update delivery status.');
    } finally {
      setBusyKey('');
    }
  };

  const handleRetryLog = async (log: NotificationDeliveryLogRecord) => {
    const key = `retry_${log.id}`;
    setBusyKey(key);
    setBannerMsg('');
    setBannerErr('');
    try {
      const resolvedPhone =
        (phoneOverrides[log.id || ''] ?? log.recipientPhone) ||
        inferredPhonesByUid[log.memberUid] ||
        '';
      await dispatchReceiptAlertAndLog({
        memberUid: log.memberUid,
        memberName: log.memberName,
        recipientPhone: resolvedPhone,
        channel: log.channel,
        receiptNumber: log.receiptNumber,
        mpesaCode: log.mpesaCode,
        amountKes: log.amountKes,
        paymentCategory: log.paymentCategory,
        title: log.title,
        message: log.messagePreview,
        providerName:
          log.channel === 'sms' ? 'Device SMS Composer (Retry)' : 'AllyMember Push & Portal Inbox (Retry)',
        relatedEntityType: log.relatedEntityType || 'receipt',
        relatedEntityId: log.relatedEntityId || log.receiptNumber,
        actor: currentUser,
      });
      setBannerMsg(`Retried ${formatDeliveryChannelLabel(log.channel)} alert for ${log.memberName}.`);
    } catch (err) {
      setBannerErr(err instanceof Error ? err.message : 'Retry failed.');
    } finally {
      setBusyKey('');
    }
  };

  const handleManualDispatch = async (channel: 'sms' | 'push') => {
    const member = approvedMembers.find((m) => m.uid === composerMemberUid);
    if (!member) {
      setBannerErr('Select a member first.');
      return;
    }
    const amt = Number(composerAmountKes) || 0;
    const cleanPhone = (composerPhone || inferredPhonesByUid[member.uid] || '').trim();
    const msgText = buildPaymentReceiptSmsText({
      memberName: member.displayName,
      receiptNumber: composerReceiptNo || 'MANUAL-ALERT',
      amountKes: amt,
      categoryLabel: composerCategory,
      mpesaCode: composerMpesaCode,
    });

    setBusyKey(`manual_${channel}`);
    setBannerMsg('');
    setBannerErr('');
    try {
      await dispatchReceiptAlertAndLog({
        memberUid: member.uid,
        memberName: member.displayName,
        recipientPhone: cleanPhone,
        channel,
        receiptNumber: composerReceiptNo.trim(),
        mpesaCode: composerMpesaCode.trim().toUpperCase(),
        amountKes: amt,
        paymentCategory: composerCategory,
        title: composerReceiptNo
          ? `Payment Receipt Alert (${composerReceiptNo.trim()})`
          : `Payment Alert (${formatKes(amt)})`,
        message: msgText,
        providerName: channel === 'sms' ? 'Device SMS Composer' : 'AllyMember Push & Portal Inbox',
        relatedEntityType: 'receipt',
        relatedEntityId: composerReceiptNo.trim() || member.uid,
        actor: currentUser,
      });
      if (channel === 'sms' && cleanPhone) {
        try {
          await navigator.clipboard.writeText(msgText);
        } catch {
          // Ignore clipboard refusal
        }
      }
      setBannerMsg(
        channel === 'sms'
          ? cleanPhone
            ? `Logged SMS alert to ${member.displayName} (${cleanPhone}) and copied SMS body.`
            : `Logged failed SMS alert for ${member.displayName}: phone number missing.`
          : `Sent & logged Push alert to ${member.displayName}.`
      );
      setShowComposer(false);
    } catch (err) {
      setBannerErr(err instanceof Error ? err.message : 'Unable to send manual receipt alert.');
    } finally {
      setBusyKey('');
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Top Action */}
      <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
              <Smartphone className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
              SMS &amp; Push Notification Delivery Log Viewer
            </h2>
            <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
              Verify payment receipt alerts sent via AllyMember Push, Portal Inbox, and SMS, check
              member read receipts, and retry failed deliveries.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowComposer((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              {showComposer ? 'Close Alert Composer' : 'Send Manual Receipt Alert'}
            </button>
            <button
              type="button"
              onClick={handleDownloadCsv}
              disabled={filteredLogs.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] disabled:opacity-50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#0E6B38] dark:text-[#6EE7A0]" />
              Export CSV ({filteredLogs.length})
            </button>
          </div>
        </div>

        {/* KPI Strip (clean tabular numbers, no static pills) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
          <div className="p-3.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018]">
            <div className="text-[11px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2] uppercase tracking-wider">
              Total Logged Alerts
            </div>
            <div className="font-mono-num text-xl font-bold text-[#14231B] dark:text-[#EAF2EC] mt-1">
              {summary.total}
            </div>
            <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
              SMS: {summary.smsCount} · Push/In-App: {summary.pushCount}
            </div>
          </div>

          <div className="p-3.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018]">
            <div className="text-[11px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2] uppercase tracking-wider">
              Delivered / Read
            </div>
            <div className="font-mono-num text-xl font-bold text-[#0E6B38] dark:text-[#6EE7A0] mt-1">
              {summary.deliveredOrReadCount}
            </div>
            <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
              Confirmed receipt by device or member
            </div>
          </div>

          <div className="p-3.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018]">
            <div className="text-[11px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2] uppercase tracking-wider">
              Sent / Queued
            </div>
            <div className="font-mono-num text-xl font-bold text-[#A56D0A] dark:text-[#FBBF24] mt-1">
              {summary.sentOrQueuedCount}
            </div>
            <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
              Dispatched, awaiting member read ACK
            </div>
          </div>

          <div className="p-3.5 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018]">
            <div className="text-[11px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2] uppercase tracking-wider">
              Failed / Retry Needed
            </div>
            <div className="font-mono-num text-xl font-bold text-red-700 dark:text-red-400 mt-1">
              {summary.failedCount}
            </div>
            <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
              Missing phone or delivery bounce
            </div>
          </div>
        </div>

        {bannerMsg && (
          <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-[#0E6B38] dark:text-[#6EE7A0] flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{bannerMsg}</span>
          </div>
        )}
        {bannerErr && (
          <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{bannerErr}</span>
          </div>
        )}

        {/* Manual Receipt Alert Composer */}
        {showComposer && (
          <div className="p-4 rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] space-y-3">
            <div className="text-xs font-bold text-[#14231B] dark:text-[#EAF2EC]">
              Send &amp; Log Custom Receipt Alert (SMS or Push)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Member
                </label>
                <select
                  value={composerMemberUid}
                  onChange={(e) => {
                    const uid = e.target.value;
                    setComposerMemberUid(uid);
                    if (uid && inferredPhonesByUid[uid]) {
                      setComposerPhone(inferredPhonesByUid[uid]);
                    }
                  }}
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC]"
                >
                  <option value="">Select member...</option>
                  {approvedMembers.map((m) => (
                    <option key={m.uid} value={m.uid}>
                      {m.displayName} ({m.memberCode})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Member Phone (for SMS)
                </label>
                <input
                  value={composerPhone}
                  onChange={(e) => setComposerPhone(e.target.value)}
                  placeholder="0712345678"
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Receipt # (optional)
                </label>
                <input
                  value={composerReceiptNo}
                  onChange={(e) => setComposerReceiptNo(e.target.value)}
                  placeholder="SA-RCP-..."
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  M-Pesa Code (optional)
                </label>
                <input
                  value={composerMpesaCode}
                  onChange={(e) => setComposerMpesaCode(e.target.value.toUpperCase())}
                  placeholder="UAF4K92X1M"
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Amount (KES)
                </label>
                <input
                  type="number"
                  min={0}
                  value={composerAmountKes}
                  onChange={(e) => setComposerAmountKes(e.target.value)}
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1 text-[#14231B] dark:text-[#EAF2EC]">
                  Payment Category
                </label>
                <input
                  value={composerCategory}
                  onChange={(e) => setComposerCategory(e.target.value)}
                  placeholder="Weekly Contribution"
                  className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC]"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={busyKey === 'manual_push'}
                onClick={() => void handleManualDispatch('push')}
                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                <Bell className="w-3.5 h-3.5" />
                {busyKey === 'manual_push' ? 'Sending...' : 'Send & Log Push Alert'}
              </button>
              {composerMemberUid && (
                <a
                  href={buildSmsLaunchUri(
                    composerPhone || inferredPhonesByUid[composerMemberUid] || '',
                    buildPaymentReceiptSmsText({
                      memberName:
                        approvedMembers.find((m) => m.uid === composerMemberUid)?.displayName ||
                        'Member',
                      receiptNumber: composerReceiptNo || 'MANUAL-ALERT',
                      amountKes: Number(composerAmountKes) || 0,
                      categoryLabel: composerCategory,
                      mpesaCode: composerMpesaCode,
                    })
                  )}
                  onClick={() => void handleManualDispatch('sms')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg border border-[#0E6B38] dark:border-[#6EE7A0] text-[#0E6B38] dark:text-[#6EE7A0] text-xs font-semibold hover:bg-emerald-50/50 dark:hover:bg-emerald-950/30"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  Launch SMS App &amp; Log SMS
                </a>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Recent Payment Receipts Verification Strip */}
      <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-3">
        <div>
          <h3 className="font-display text-sm font-bold text-[#14231B] dark:text-[#EAF2EC]">
            Recent Posted Receipts — Alert Coverage Check ({recentReceiptCoverage.length})
          </h3>
          <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
            Confirm every recent payment receipt has a verified Push or SMS alert dispatched to the
            member. Dispatch missing SMS receipts directly from your phone or log push alerts in 1 tap.
          </p>
        </div>

        {recentReceiptCoverage.length === 0 ? (
          <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] italic">
            No valid digital receipts posted yet.
          </p>
        ) : (
          <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
            {recentReceiptCoverage.map(({ receipt, hasPushLog, hasSmsLog }) => {
              const rKey = receipt.id || receipt.receiptNumber;
              const phoneVal = resolvePhoneForReceipt(receipt);
              const mpesaCode =
                mpesaByReceiptNo.get(receipt.receiptNumber.trim().toUpperCase()) || '';
              const smsText = buildPaymentReceiptSmsText({
                memberName: receipt.memberName,
                receiptNumber: receipt.receiptNumber,
                amountKes: receipt.amountKes,
                categoryLabel: receipt.category,
                mpesaCode,
                dateLabel: receipt.receiptDate,
              });
              const smsUri = buildSmsLaunchUri(phoneVal, smsText);

              return (
                <div
                  key={rKey}
                  className="py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                      {receipt.memberName} ·{' '}
                      <span className="font-mono-num">{receipt.receiptNumber}</span> ·{' '}
                      <span className="font-mono-num text-[#0E6B38] dark:text-[#6EE7A0]">
                        {formatKes(receipt.amountKes)}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                      {receipt.category} · {receipt.receiptDate}
                      {mpesaCode ? ` · M-Pesa ${mpesaCode}` : ''} · Push Alert:{' '}
                      <strong
                        className={
                          hasPushLog
                            ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                            : 'text-[#A56D0A] dark:text-[#FBBF24]'
                        }
                      >
                        {hasPushLog ? 'Logged' : 'Not Logged'}
                      </strong>{' '}
                      · SMS:{' '}
                      <strong
                        className={
                          hasSmsLog
                            ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                            : 'text-[#4B5E52] dark:text-[#9DB0A2]'
                        }
                      >
                        {hasSmsLog ? 'Logged' : 'Not Sent'}
                      </strong>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <input
                      value={phoneVal}
                      onChange={(e) =>
                        setPhoneOverrides((p) => ({ ...p, [rKey]: e.target.value }))
                      }
                      placeholder="Member phone (07...)"
                      aria-label={`Phone for ${receipt.memberName}`}
                      className="w-36 px-2.5 py-1.5 min-h-[36px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-mono-num"
                    />
                    <button
                      type="button"
                      disabled={busyKey === `push_${receipt.receiptNumber}`}
                      onClick={() => void handleSendPushForReceipt(receipt)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[36px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-[#14231B] dark:text-[#EAF2EC] font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer disabled:opacity-50"
                    >
                      <Bell className="w-3.5 h-3.5 text-[#0E6B38] dark:text-[#6EE7A0]" />
                      {hasPushLog ? 'Resend Push' : 'Send Push'}
                    </button>
                    <a
                      href={smsUri}
                      onClick={() => void handleLogSmsForReceipt(receipt)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[36px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white font-semibold"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      {hasSmsLog ? 'Resend SMS' : 'Send SMS Receipt'}
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Main Filterable Delivery Log Stream */}
      <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg w-fit text-xs">
            {(
              [
                ['ALL', `All Channels (${summary.total})`],
                ['sms', `SMS (${summary.smsCount})`],
                ['push_group', `Push & In-App (${summary.pushCount})`],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setChannelFilter(k)}
                className={`px-3 py-1.5 min-h-[36px] rounded-md font-semibold cursor-pointer ${
                  channelFilter === k
                    ? 'bg-white dark:bg-[#1E3125] text-[#14231B] dark:text-[#EAF2EC] shadow-xs'
                    : 'text-[#4B5E52] dark:text-[#9DB0A2]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg w-fit text-xs">
            {(
              [
                ['ALL', 'All Statuses'],
                ['delivered_read', 'Delivered / Read'],
                ['queued_sent', 'Sent / Queued'],
                ['failed', 'Failed'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setStatusFilter(k)}
                className={`px-3 py-1.5 min-h-[36px] rounded-md font-semibold cursor-pointer ${
                  statusFilter === k
                    ? 'bg-white dark:bg-[#1E3125] text-[#14231B] dark:text-[#EAF2EC] shadow-xs'
                    : 'text-[#4B5E52] dark:text-[#9DB0A2]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Search & Date Filter */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="sm:col-span-2 relative">
            <Search className="w-4 h-4 text-[#4B5E52] dark:text-[#9DB0A2] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search member, phone, receipt #, M-Pesa ref, or message..."
              className="w-full pl-9 pr-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC]"
            />
          </div>
          <div>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              aria-label="Filter from date"
              className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num"
            />
          </div>
          <div>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              aria-label="Filter to date"
              className="w-full px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num"
            />
          </div>
        </div>

        {/* Delivery Log Entries */}
        {filteredLogs.length === 0 ? (
          <div className="py-10 text-center border border-dashed border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg text-xs text-[#4B5E52] dark:text-[#9DB0A2] space-y-1">
            <p className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
              No matching notification delivery logs found.
            </p>
            <p>
              Delivery logs are recorded automatically when payment receipts are verified or when
              you send SMS / Push alerts above.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
            {filteredLogs.map((log) => {
              const lid = log.id || `${log.memberUid}_${log.sentAtIso}`;
              const effectivePhone =
                log.recipientPhone || inferredPhonesByUid[log.memberUid] || '';
              const smsUri = buildSmsLaunchUri(effectivePhone, log.messagePreview);

              return (
                <div key={lid} className="py-4 space-y-2.5 text-xs">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="font-semibold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                        {log.title}
                      </div>
                      <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                        {log.memberName}
                        {effectivePhone ? ` · ${effectivePhone}` : ' · No phone recorded'} ·{' '}
                        <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                          {formatDeliveryChannelLabel(log.channel)}
                        </span>{' '}
                        · {log.providerName}
                      </div>
                      <div className="font-mono-num text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                        Sent: {formatEatTimestamp(log.sentAtIso)}
                        {log.deliveredAtIso
                          ? ` · Confirmed: ${formatEatTimestamp(log.deliveredAtIso)}`
                          : ''}
                        {log.receiptNumber ? ` · Receipt: ${log.receiptNumber}` : ''}
                        {log.mpesaCode ? ` · M-Pesa: ${log.mpesaCode}` : ''}
                        {log.amountKes > 0 ? ` · ${formatKes(log.amountKes)}` : ''}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 font-semibold shrink-0">
                      <StatusIcon status={log.status} />
                      <span className={statusTextClass(log.status)}>
                        {formatDeliveryStatusLabel(log.status)}
                      </span>
                    </div>
                  </div>

                  <p className="text-[#14231B] dark:text-[#EAF2EC] bg-[#FAFAF8] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg p-2.5 leading-relaxed">
                    {log.messagePreview}
                  </p>

                  {log.failureReason && (
                    <div className="text-[11px] text-red-700 dark:text-red-400 font-medium">
                      Failure detail: {log.failureReason}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => void handleCopyText(log.messagePreview, lid)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-md border border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#14231B] dark:hover:text-[#EAF2EC] font-semibold cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                      {copiedId === lid ? 'Copied Text' : 'Copy Text'}
                    </button>

                    {log.id && log.status !== 'delivered' && log.status !== 'read' && (
                      <button
                        type="button"
                        disabled={busyKey === `status_${log.id}`}
                        onClick={() => void handleMarkStatus(log, 'delivered')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-md border border-[#0E6B38] dark:border-[#6EE7A0] text-[#0E6B38] dark:text-[#6EE7A0] font-semibold hover:bg-emerald-50/50 dark:hover:bg-emerald-950/30 cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        Confirm Delivered
                      </button>
                    )}

                    {log.channel === 'sms' ? (
                      <a
                        href={smsUri}
                        onClick={() => void handleRetryLog(log)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-md bg-[#0E6B38] hover:bg-[#0B572D] text-white font-semibold"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Resend SMS
                      </a>
                    ) : (
                      log.status === 'failed' && (
                        <button
                          type="button"
                          disabled={busyKey === `retry_${log.id}`}
                          onClick={() => void handleRetryLog(log)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-md bg-[#0E6B38] hover:bg-[#0B572D] text-white font-semibold cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Retry Push
                        </button>
                      )
                    )}

                    {log.id && log.status !== 'failed' && log.status !== 'read' && (
                      <div className="flex items-center gap-1.5 ml-auto">
                        <input
                          value={failureNoteDrafts[log.id] || ''}
                          onChange={(e) =>
                            setFailureNoteDrafts((p) => ({ ...p, [log.id!]: e.target.value }))
                          }
                          placeholder="Optional failure reason..."
                          className="w-40 px-2 py-1 min-h-[34px] rounded border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-[11px]"
                        />
                        <button
                          type="button"
                          disabled={busyKey === `status_${log.id}`}
                          onClick={() => void handleMarkStatus(log, 'failed')}
                          className="px-2.5 py-1.5 min-h-[34px] rounded border border-red-300 dark:border-red-800 text-red-700 dark:text-red-400 text-[11px] font-semibold hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer disabled:opacity-50"
                        >
                          Flag Failed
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
  );
}
