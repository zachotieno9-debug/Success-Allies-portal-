import { useEffect, useMemo, useRef, useState } from 'react';
import { EmailAuthProvider, reauthenticateWithCredential, updatePassword } from 'firebase/auth';
import {
  Archive,
  Bell,
  Calendar,
  CalendarPlus,
  Camera,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  ImagePlus,
  KeyRound,
  Pin,
  RefreshCw,
  Search,
  Shield,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import type {
  AnnouncementCategory,
  AnnouncementRecord,
  DirectoryMember,
  GroupConfig,
  MeetingRecord,
  NoticeAudience,
  NoticeReceiptRecord,
  UserAccount,
  UserPrivateProfile,
} from '../types/portal';
import { auth, sendPortalPasswordResetEmail } from '../lib/firebase';
import {
  buildMondayReminderIcs,
  buildWeeklyContributionReminderIcs,
  getGoogleCalendarReminderUrl,
  getGoogleCalendarWeeklyContributionUrl,
} from '../lib/attendanceSchedule';
import {
  APPROVED_2027_MEETINGS,
  build2027FortnightlyMeetingsIcs,
  dedupeMeetingsByDate,
  getNextApproved2027Meeting,
  RECOMMENDED_ADDITIONAL_AGENDA_ITEMS,
} from '../lib/fortnightly2027Calendar';
import { formatKes, formatPortalDateTimeEat, getTodayNairobiIso } from '../lib/accounting';
import { PortalEmptyState, StatusIndicator } from './PortalUI';
import {
  acknowledgeNoticeRead,
  archiveNoticeManually,
  beginBackgroundPickerActivity,
  endBackgroundPickerActivity,
  formatNairobiDateTimeLabel,
  getOwnPrivateProfile,
  markExternalAppLaunchWindow,
  postAnnouncement,
  shortenExternalAppLaunchGrace,
  updateAnnouncementPin,
  updateOwnProfile,
} from '../lib/portalService';
import { CompanionAppsHubCard } from './CompanionAppsHubCard';
import { MemberAvatar } from './MemberAvatar';

interface AnnouncementsAndCalendarProps {
  currentUser: UserAccount;
  announcements: AnnouncementRecord[];
  meetings: MeetingRecord[];
  groupConfig: GroupConfig;
  directory?: DirectoryMember[];
  noticeReceipts?: NoticeReceiptRecord[];
  onAcknowledgeNotice?: (notice: AnnouncementRecord) => Promise<void>;
  onArchiveNotice?: (noticeId: string) => Promise<void>;
  isOnline?: boolean;
}

export function AnnouncementsAndCalendarView({
  currentUser,
  announcements,
  meetings,
  groupConfig,
  directory = [],
  noticeReceipts = [],
  onAcknowledgeNotice,
  onArchiveNotice,
  isOnline = true,
}: AnnouncementsAndCalendarProps) {
  const isOfficer = ['secretary', 'treasurer', 'chairperson', 'admin'].includes(currentUser.role);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [category, setCategory] = useState<AnnouncementCategory>('general');
  const [intendedAudience, setIntendedAudience] = useState<NoticeAudience>('all_approved');
  const [pinned, setPinned] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [noticeErr, setNoticeErr] = useState('');
  const [noticeSubTab, setNoticeSubTab] = useState<'active' | 'history'>('active');
  const [ackBusyId, setAckBusyId] = useState('');
  const [archiveBusyId, setArchiveBusyId] = useState('');
  const [showAll2027Schedule, setShowAll2027Schedule] = useState(false);
  const [expanded2027Slot, setExpanded2027Slot] = useState<string>('');
  const [showRecommendedAgenda, setShowRecommendedAgenda] = useState(false);

  const next2027Slot = useMemo(
    () => getNextApproved2027Meeting(getTodayNairobiIso()),
    []
  );

  const uniqueMeetings = useMemo(() => dedupeMeetingsByDate(meetings), [meetings]);

  const avatarByUid = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of directory) {
      if (m.profilePictureUrl) {
        map.set(m.uid, m.profilePictureUrl);
      }
    }
    if (currentUser.profilePictureUrl) {
      map.set(currentUser.uid, currentUser.profilePictureUrl);
    }
    return map;
  }, [currentUser.profilePictureUrl, currentUser.uid, directory]);

  const receiptsByNotice = useMemo(() => {
    const map = new Map<string, NoticeReceiptRecord[]>();
    for (const r of noticeReceipts) {
      const list = map.get(r.noticeId) || [];
      list.push(r);
      map.set(r.noticeId, list);
    }
    return map;
  }, [noticeReceipts]);

  const myReceiptByNotice = useMemo(() => {
    const map = new Map<string, NoticeReceiptRecord>();
    for (const r of noticeReceipts) {
      if (r.uid === currentUser.uid) {
        map.set(r.noticeId, r);
      }
    }
    return map;
  }, [noticeReceipts, currentUser.uid]);

  const visibleAnnouncements = useMemo(() => {
    return announcements.filter((a) => {
      if (isOfficer) return true;
      if (a.recipientUids && a.recipientUids.length > 0) {
        return a.recipientUids.includes(currentUser.uid);
      }
      if (a.intendedAudience === 'officers_only') return false;
      if (a.intendedAudience === 'members_only') return currentUser.role === 'member';
      return true;
    });
  }, [announcements, isOfficer, currentUser.uid, currentUser.role]);

  const activeNotices = useMemo(() => {
    return visibleAnnouncements.filter((a) => {
      const id = a.id || '';
      if (a.status === 'archived') return false;
      if (id && myReceiptByNotice.has(id)) return false;
      return true;
    });
  }, [visibleAnnouncements, myReceiptByNotice]);

  const historyNotices = useMemo(() => {
    return visibleAnnouncements.filter((a) => {
      const id = a.id || '';
      return a.status === 'archived' || (Boolean(id) && myReceiptByNotice.has(id));
    });
  }, [visibleAnnouncements, myReceiptByNotice]);

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (title.trim().length < 3 || body.trim().length < 3) return;
    setNoticeErr('');
    if (!isOnline) {
      setNoticeErr('Offline mode: reconnect before publishing a notice.');
      return;
    }
    setBusy(true);
    setMsg('');
    try {
      await postAnnouncement({
        title,
        body,
        category,
        intendedAudience,
        pinned,
        actor: currentUser,
        directory,
      });
      setTitle('');
      setBody('');
      setIntendedAudience('all_approved');
      setPinned(false);
      setMsg(
        `Notice published with Nairobi EAT timestamp (${
          intendedAudience === 'all_approved'
            ? 'All Approved Members & Officers'
            : intendedAudience === 'officers_only'
              ? 'Leadership Officers Only'
              : 'Members Only'
        }).`
      );
    } catch (err) {
      setNoticeErr(err instanceof Error ? err.message : 'Unable to publish notice.');
    } finally {
      setBusy(false);
    }
  };

  const handleAcknowledge = async (notice: AnnouncementRecord) => {
    if (!notice.id) return;
    setNoticeErr('');
    if (!isOnline) {
      setNoticeErr('Offline mode: reconnect to acknowledge and clear this notice.');
      return;
    }
    setAckBusyId(notice.id);
    try {
      if (onAcknowledgeNotice) {
        await onAcknowledgeNotice(notice);
      } else {
        await acknowledgeNoticeRead({ notice, actor: currentUser });
      }
    } catch (err) {
      setNoticeErr(err instanceof Error ? err.message : 'Unable to record notice read receipt.');
    } finally {
      setAckBusyId('');
    }
  };

  const handleManualArchive = async (noticeId: string) => {
    setNoticeErr('');
    if (!isOnline) {
      setNoticeErr('Offline mode: reconnect before archiving notices.');
      return;
    }
    setArchiveBusyId(noticeId);
    try {
      if (onArchiveNotice) {
        await onArchiveNotice(noticeId);
      } else {
        await archiveNoticeManually({ noticeId, actor: currentUser });
      }
    } catch (err) {
      setNoticeErr(err instanceof Error ? err.message : 'Unable to archive notice.');
    } finally {
      setArchiveBusyId('');
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div className="lg:col-span-7 space-y-4">
        {isOfficer && (
          <form
            onSubmit={handlePublish}
            className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-3"
          >
            <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC] flex items-center gap-2">
              <Bell className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
              Publish Group Announcement
            </h2>
            {msg && (
              <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200">
                {msg}
              </div>
            )}
              {noticeErr && (
                <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-800 dark:text-red-200">
                  {noticeErr}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <input
                  required
                  minLength={3}
                  maxLength={140}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Announcement headline"
                  className="sm:col-span-2 px-3 py-2 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018] text-xs text-[#14231B] dark:text-[#EAF2EC] placeholder:text-[#7A8C80] dark:placeholder:text-[#7B9182]"
                />
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as AnnouncementCategory)}
                  aria-label="Notice category"
                  className="px-3 py-2 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs bg-white dark:bg-[#132018] text-[#14231B] dark:text-[#EAF2EC]"
                >
                  <option value="general">General</option>
                  <option value="meeting">Meeting</option>
                  <option value="finance">Finance</option>
                  <option value="policy">Policy</option>
                </select>
                <select
                  value={intendedAudience}
                  onChange={(e) => setIntendedAudience(e.target.value as NoticeAudience)}
                  aria-label="Intended audience"
                  className="px-3 py-2 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs bg-white dark:bg-[#132018] text-[#14231B] dark:text-[#EAF2EC]"
                >
                  <option value="all_approved">All Approved</option>
                  <option value="members_only">Members Only</option>
                  <option value="officers_only">Officers Only</option>
                </select>
              </div>
              <textarea
                required
                minLength={3}
                maxLength={2000}
                rows={3}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Write official group notice..."
                className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018] text-xs text-[#14231B] dark:text-[#EAF2EC] placeholder:text-[#7A8C80] dark:placeholder:text-[#7B9182]"
              />
              <div className="flex items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-xs text-[#4B5E52] dark:text-[#9DB0A2] min-h-[44px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pinned}
                    onChange={(e) => setPinned(e.target.checked)}
                  />
                  Pin announcement
                </label>
                <button
                  type="submit"
                  disabled={busy || !isOnline}
                  className="px-4 py-2 min-h-[44px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  {busy ? 'Publishing...' : 'Publish'}
                </button>
              </div>
            </form>
        )}

        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                Official Notices &amp; Read Receipts
              </h2>
              <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                Viewing &amp; acknowledging clears a notice from your active queue and moves it to Viewed &amp; Archived History.
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#F3F6F3] dark:bg-[#132018] border border-[#DCE5DC] dark:border-[#2A3D30] w-fit shrink-0">
              <button
                type="button"
                onClick={() => setNoticeSubTab('active')}
                className={`px-3 py-1.5 rounded text-xs font-semibold cursor-pointer ${
                  noticeSubTab === 'active'
                    ? 'bg-white dark:bg-[#1E3125] text-[#14231B] dark:text-[#EAF2EC] shadow-xs'
                    : 'text-[#4B5E52] dark:text-[#9DB0A2]'
                }`}
              >
                Active Notices ({activeNotices.length})
              </button>
              <button
                type="button"
                onClick={() => setNoticeSubTab('history')}
                className={`px-3 py-1.5 rounded text-xs font-semibold cursor-pointer ${
                  noticeSubTab === 'history'
                    ? 'bg-white dark:bg-[#1E3125] text-[#14231B] dark:text-[#EAF2EC] shadow-xs'
                    : 'text-[#4B5E52] dark:text-[#9DB0A2]'
                }`}
              >
                Viewed &amp; Archived ({historyNotices.length})
              </button>
            </div>
          </div>

          {!isOfficer && noticeErr && (
            <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-800 dark:text-red-200">
              {noticeErr}
            </div>
          )}

          {noticeSubTab === 'active' ? (
            activeNotices.length === 0 ? (
              <PortalEmptyState
                icon={Bell}
                title="All caught up"
                description="No unread active notices right now. Switch to Viewed & Archived to review past notices."
              />
            ) : (
              <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                {activeNotices.map((a) => {
                  const id = a.id || '';
                  const receiptsList = id ? receiptsByNotice.get(id) || [] : [];
                  const totalRecipients = a.recipientUids?.length || 0;
                  const timeLabel =
                    a.publishedAtEatLabel ||
                    (a.publishedAtIso
                      ? formatNairobiDateTimeLabel(a.publishedAtIso)
                      : formatNairobiDateTimeLabel(a.createdAt));

                  return (
                    <div key={id || a.title} className="py-4 space-y-2">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-0.5">
                          <div className="font-semibold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                            {a.pinned ? '[Pinned] ' : ''}
                            {a.title}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                            <span className="inline-flex items-center gap-1 font-mono-num text-[#0E6B38] dark:text-[#6EE7A0] font-semibold">
                              <Clock className="w-3 h-3" />
                              {timeLabel}
                            </span>
                            <span>· {a.category}</span>
                            <span className="inline-flex items-center gap-1.5">
                              <span>·</span>
                              <MemberAvatar
                                src={avatarByUid.get(a.authorUid)}
                                name={a.authorName}
                                size="xs"
                              />
                              <span>
                                {a.authorName} ({a.authorRole})
                              </span>
                            </span>
                            {a.intendedAudience && (
                              <span>
                                · Audience:{' '}
                                {a.intendedAudience === 'officers_only'
                                  ? 'Officers Only'
                                  : a.intendedAudience === 'members_only'
                                    ? 'Members Only'
                                    : 'All Approved'}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {id && (
                            <button
                              type="button"
                              disabled={ackBusyId === id || !isOnline}
                              onClick={() => void handleAcknowledge(a)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg bg-[#0E6B38] text-white text-xs font-semibold hover:bg-[#0B572D] disabled:opacity-50 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              {ackBusyId === id ? 'Clearing...' : 'Mark Viewed & Clear'}
                            </button>
                          )}
                          {isOfficer && id && (
                            <>
                              <button
                                type="button"
                                onClick={async () => {
                                  setNoticeErr('');
                                  try {
                                    await updateAnnouncementPin(id, !a.pinned);
                                  } catch (err) {
                                    setNoticeErr(
                                      err instanceof Error
                                        ? err.message
                                        : 'Unable to update announcement pin status.'
                                    );
                                  }
                                }}
                                className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#0E6B38] dark:hover:text-[#6EE7A0] inline-flex items-center gap-1 min-h-[36px] px-2 rounded border border-[#DCE5DC] dark:border-[#2A3D30] cursor-pointer"
                              >
                                <Pin className="w-3.5 h-3.5" />
                                {a.pinned ? 'Unpin' : 'Pin'}
                              </button>
                              <button
                                type="button"
                                disabled={archiveBusyId === id || !isOnline}
                                onClick={() => void handleManualArchive(id)}
                                className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] hover:text-amber-700 dark:hover:text-amber-300 inline-flex items-center gap-1 min-h-[36px] px-2 rounded border border-[#DCE5DC] dark:border-[#2A3D30] disabled:opacity-50 cursor-pointer"
                              >
                                <Archive className="w-3.5 h-3.5" />
                                {archiveBusyId === id ? 'Archiving...' : 'Archive'}
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      <p className="text-xs text-[#14231B] dark:text-[#D5E3D9] leading-relaxed whitespace-pre-wrap">
                        {a.body}
                      </p>

                      {isOfficer && (
                        <div className="pt-1 text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                            Read Receipts:{' '}
                            {totalRecipients > 0
                              ? `${receiptsList.length} / ${totalRecipients} recipients viewed`
                              : `${receiptsList.length} viewed`}
                          </span>
                          {receiptsList.length > 0 && (
                            <span>
                              ({receiptsList.map((r) => r.readerName).join(', ')})
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )
          ) : historyNotices.length === 0 ? (
            <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] py-6">
              No viewed or archived notices yet.
            </p>
          ) : (
            <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
              {historyNotices.map((a) => {
                const id = a.id || '';
                const myReceipt = id ? myReceiptByNotice.get(id) : undefined;
                const receiptsList = id ? receiptsByNotice.get(id) || [] : [];
                const timeLabel =
                  a.publishedAtEatLabel ||
                  (a.publishedAtIso
                    ? formatNairobiDateTimeLabel(a.publishedAtIso)
                    : formatNairobiDateTimeLabel(a.createdAt));
                return (
                  <div key={id || a.title} className="py-3.5 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                        {a.title}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {a.status === 'archived'
                          ? 'Archived (All viewed / closed)'
                          : `Viewed (${
                              myReceipt
                                ? formatNairobiDateTimeLabel(
                                    myReceipt.acknowledgedAtIso || myReceipt.acknowledgedAt
                                  )
                                : 'Recorded'
                            })`}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] flex flex-wrap items-center gap-1.5">
                      <span>
                        Published: <span className="font-mono-num">{timeLabel}</span> · {a.category} ·
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <MemberAvatar
                          src={avatarByUid.get(a.authorUid)}
                          name={a.authorName}
                          size="xs"
                        />
                        <span>
                          {a.authorName} ({a.authorRole})
                        </span>
                      </span>
                    </div>
                    <p className="text-xs text-[#14231B] dark:text-[#D5E3D9] leading-relaxed whitespace-pre-wrap">
                      {a.body}
                    </p>
                    {isOfficer && receiptsList.length > 0 && (
                      <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                        Receipts ({receiptsList.length}
                        {a.recipientUids?.length ? `/${a.recipientUids.length}` : ''}):{' '}
                        {receiptsList
                          .map(
                            (r) =>
                              `${r.readerName} (${formatNairobiDateTimeLabel(
                                r.acknowledgedAtIso || r.acknowledgedAt
                              )})`
                          )
                          .join(' · ')}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="lg:col-span-5 bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4 h-fit">
        <div>
          <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC] flex items-center gap-2">
            <Calendar className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
            Fortnightly Meetings &amp; Weekly Savings Schedule
          </h2>
          <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
            Meetings: Every 14 days on {groupConfig.meetingDay}s · 9:10 PM EAT (from 4 Jan 2027) · Contributions: Strictly Weekly
          </p>
        </div>

        <div className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-3.5 space-y-2.5 text-xs">
          <div className="font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
            Fortnightly Meeting Schedule &amp; Weekly Contribution Alerts (EAT)
          </div>
          <ul className="space-y-1 text-[#4B5E52] dark:text-[#9DB0A2]">
            <li>
              <strong className="text-[#14231B] dark:text-[#EAF2EC]">8:10 AM EAT (Meeting Mondays):</strong> Agenda, unique link &amp; notice post automatically to Portal, AllyMember &amp; Allies Dispatch SMS
            </li>
            <li>
              <strong className="text-[#14231B] dark:text-[#EAF2EC]">7:00 PM EAT:</strong> Check-in &amp; apologies open
            </li>
            <li>
              <strong className="text-[#14231B] dark:text-[#EAF2EC]">9:00 PM EAT:</strong> Second-wave agenda &amp; link reminder dispatched
            </li>
            <li>
              <strong className="text-[#14231B] dark:text-[#EAF2EC]">9:10 PM EAT:</strong> Official meeting start &amp; AllyMember bell (Late {formatKes(groupConfig.latePenaltyKes)} · Cutoff 9:15 PM {formatKes(groupConfig.absencePenaltyKes)})
            </li>
            <li>
              <strong className="text-[#14231B] dark:text-[#EAF2EC]">Weekly Every Monday:</strong> KSh {groupConfig.weeklyContributionKes} savings contributions remain weekly (including off-meeting Mondays)
            </li>
          </ul>
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                const origin =
                  typeof window !== 'undefined'
                    ? window.location.origin
                    : 'https://success-allies-2026-za.web.app';
                const ics = buildMondayReminderIcs(origin);
                const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = 'success-allies-fortnightly-meeting-reminder.ics';
                a.click();
                URL.revokeObjectURL(url);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Fortnightly Meeting (.ics)
            </button>
            <a
              href={getGoogleCalendarReminderUrl(
                typeof window !== 'undefined'
                  ? window.location.origin
                  : 'https://success-allies-2026-za.web.app'
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125]"
            >
              <CalendarPlus className="w-3.5 h-3.5" />
              Meeting Calendar
            </a>
            <button
              type="button"
              onClick={() => {
                const origin =
                  typeof window !== 'undefined'
                    ? window.location.origin
                    : 'https://success-allies-2026-za.web.app';
                const ics = buildWeeklyContributionReminderIcs(origin);
                const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = 'success-allies-weekly-contribution-reminder.ics';
                a.click();
                URL.revokeObjectURL(url);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Weekly Contribution (.ics)
            </button>
            <a
              href={getGoogleCalendarWeeklyContributionUrl(
                typeof window !== 'undefined'
                  ? window.location.origin
                  : 'https://success-allies-2026-za.web.app'
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125]"
            >
              <CalendarPlus className="w-3.5 h-3.5" />
              Weekly Savings Cal
            </a>
          </div>
        </div>

        {/* 2027–2028 Fortnightly Calendar & Sequenced Agendas Card */}
        <div className="rounded-lg border border-[#0E6B38]/30 dark:border-[#6EE7A0]/30 bg-emerald-50/50 dark:bg-emerald-950/20 p-3.5 space-y-2.5 text-xs">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                2027–2028 Fortnightly Meeting Roadmap (33 Sequenced Agendas)
              </div>
              <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                Every 14 days from <strong>2027-01-04</strong> through <strong>2028-03-27</strong> (27 roadmap topics + 6 integrated additions, reordered by priority), then continuing biweekly. Notices &amp; links post at <strong>8:10 AM EAT</strong> &amp; <strong>9:00 PM EAT</strong> for <strong>9:10 PM EAT</strong> start. Topics become binding policy only after member vote.
              </p>
            </div>
          </div>
          {next2027Slot && (
            <div className="p-2.5 rounded-lg bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] text-[11px] space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                  Next Scheduled Sitting:
                </span>{' '}
                <span className="font-mono-num text-[#0E6B38] dark:text-[#6EE7A0] font-bold">
                  {next2027Slot.date}
                </span>{' '}
                <span>
                  (#{next2027Slot.sequenceNumber} — {next2027Slot.title}, 9:10 PM EAT)
                </span>
                {next2027Slot.isRecommendedAddition && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-900 dark:text-amber-200 text-[10px] font-semibold">
                    Added &amp; Integrated
                  </span>
                )}
              </div>
              <div className="text-[10px] font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                {next2027Slot.phaseLabel}
              </div>
              <div className="text-[#4B5E52] dark:text-[#9DB0A2] whitespace-pre-line">
                {next2027Slot.defaultAgenda}
              </div>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                const origin =
                  typeof window !== 'undefined'
                    ? window.location.origin
                    : 'https://success-allies-2026-za.web.app';
                const ics = build2027FortnightlyMeetingsIcs({
                  portalUrl: origin,
                  defaultMeetLink: groupConfig.mondayMeetLink,
                });
                const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = 'success-allies-2027-2028-fortnightly-meetings.ics';
                a.click();
                URL.revokeObjectURL(url);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-[11px] font-semibold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              2027–2028 Calendar (.ics)
            </button>
            <button
              type="button"
              onClick={() => setShowAll2027Schedule((prev) => !prev)}
              className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[34px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-[11px] font-semibold text-[#14231B] dark:text-[#EAF2EC] cursor-pointer"
            >
              {showAll2027Schedule ? 'Hide 33 Agendas' : 'View All 33 Agendas'}
            </button>
            <button
              type="button"
              onClick={() => setShowRecommendedAgenda((prev) => !prev)}
              className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[34px] rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 text-[11px] font-semibold text-amber-900 dark:text-amber-200 cursor-pointer"
            >
              {showRecommendedAgenda
                ? 'Hide Integrated Summary'
                : `${RECOMMENDED_ADDITIONAL_AGENDA_ITEMS.length} Integrated Additions`}
            </button>
          </div>
          {showAll2027Schedule && (
            <div className="max-h-72 overflow-y-auto divide-y divide-[#DCE5DC] dark:divide-[#2A3D30] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] px-2.5">
              {APPROVED_2027_MEETINGS.map((slot) => {
                const isExpanded = expanded2027Slot === slot.meetingNumber;
                return (
                  <div key={slot.meetingNumber} className="py-2 text-[11px] space-y-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setExpanded2027Slot(isExpanded ? '' : slot.meetingNumber)
                      }
                      className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                    >
                      <div className="space-y-0.5">
                        <div>
                          <span className="font-mono-num font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
                            {slot.date}
                          </span>{' '}
                          <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                            {slot.title}
                          </span>
                          {slot.isRecommendedAddition && (
                            <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-900 dark:text-amber-200 text-[10px] font-semibold">
                              Added &amp; Integrated
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-[#4B5E52] dark:text-[#9DB0A2]">
                          {slot.phaseLabel}
                        </div>
                      </div>
                      <span className="text-[#4B5E52] dark:text-[#9DB0A2] shrink-0">
                        {slot.isYearEndSpecial ? `#${slot.sequenceNumber} · Year-End` : `#${slot.sequenceNumber}`} ·{' '}
                        {isExpanded ? 'Hide' : 'Agenda'}
                      </span>
                    </button>
                    {isExpanded && (
                      <div className="pl-2 border-l-2 border-[#0E6B38]/40 dark:border-[#6EE7A0]/40 space-y-1 text-[#4B5E52] dark:text-[#9DB0A2]">
                        <div className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                          Status: Proposed for Member Ratification · Notices 8:10 AM &amp; 9:00 PM EAT
                        </div>
                        <ul className="list-disc pl-4 space-y-0.5">
                          {slot.agendaPoints.map((pt) => (
                            <li key={pt}>{pt}</li>
                          ))}
                        </ul>
                        <p className="text-[#14231B] dark:text-[#EAF2EC]">
                          <strong>Expected decision/output:</strong> {slot.expectedDecisionOutput}
                        </p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {showRecommendedAgenda && (
            <div className="max-h-72 overflow-y-auto divide-y divide-amber-200 dark:divide-amber-800 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-[#18271D] p-2.5 space-y-2 text-[11px]">
              <div className="font-semibold text-amber-900 dark:text-amber-200">
                6 Approved Additions Integrated into the 2027–2028 Schedule (Ratified by Member Vote on Sitting Day)
              </div>
              {RECOMMENDED_ADDITIONAL_AGENDA_ITEMS.map((item) => (
                <div key={item.id} className="pt-2 space-y-1">
                  <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                    {item.title} ({item.suggestedMeetingNumber} · {item.suggestedDate})
                  </div>
                  <p className="text-[#4B5E52] dark:text-[#9DB0A2]">{item.whyItMatters}</p>
                  <ul className="list-disc pl-4 text-[#4B5E52] dark:text-[#9DB0A2] space-y-0.5">
                    {item.discussionPoints.map((pt) => (
                      <li key={pt}>{pt}</li>
                    ))}
                  </ul>
                  <p className="text-[#0E6B38] dark:text-[#6EE7A0]">
                    <strong>Expected output:</strong> {item.expectedDecisionOutput}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
        {uniqueMeetings.length === 0 ? (
          <PortalEmptyState
            icon={Calendar}
            title="No scheduled meetings yet"
            description="Fortnightly Monday sittings published by the Secretary will appear here automatically."
          />
        ) : (
          <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
            {uniqueMeetings.map((m) => (
              <div key={m.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="space-y-0.5 min-w-0">
                  <div className="font-semibold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                    {m.meetingNumber} — {m.title}
                  </div>
                  <div className="text-[#4B5E52] dark:text-[#9DB0A2]">
                    <span className="font-mono-num">{formatPortalDateTimeEat(m.date, m.time)}</span>
                    {m.venue ? ` · ${m.venue}` : ''}
                  </div>
                </div>
                <StatusIndicator
                  tone={
                    m.status === 'completed'
                      ? 'emerald'
                      : m.status === 'archived'
                        ? 'slate'
                        : 'amber'
                  }
                  label={
                    m.status === 'completed'
                      ? 'Completed'
                      : m.status === 'archived'
                        ? 'Archived'
                        : 'Scheduled'
                  }
                />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function MemberDirectoryView({
  directory,
  currentUser,
}: {
  directory: DirectoryMember[];
  currentUser?: UserAccount;
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('all');

  const approvedMembers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return directory.filter((m) => {
      if (m.status !== 'approved') return false;
      if (roleFilter !== 'all' && m.role !== roleFilter) return false;
      if (!q) return true;
      return (
        m.displayName.toLowerCase().includes(q) ||
        m.memberCode.toLowerCase().includes(q) ||
        (m.mpesaName && m.mpesaName.toLowerCase().includes(q)) ||
        (m.role && m.role.toLowerCase().includes(q))
      );
    });
  }, [directory, searchQuery, roleFilter]);

  return (
    <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC] flex items-center gap-2">
            <Users className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
            Success Allies Approved Member Directory ({approvedMembers.length})
          </h2>
          <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
            Search active cooperative members, view their registered member codes, cooperative roles, M-Pesa names, and join dates.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            className="px-3 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs font-semibold cursor-pointer"
          >
            <option value="all">All Roles</option>
            <option value="chairperson">Chairperson</option>
            <option value="treasurer">Treasurer</option>
            <option value="assistant_treasurer">Assistant Treasurer</option>
            <option value="secretary">Secretary</option>
            <option value="member">Member</option>
          </select>
        </div>
      </div>

      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#4B5E52] dark:text-[#9DB0A2]" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search by name, member code (e.g. SA-001), or M-Pesa name..."
          className="w-full pl-9 pr-3 py-2.5 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] text-[#14231B] dark:text-[#EAF2EC] text-xs"
        />
      </div>

      {approvedMembers.length === 0 ? (
        <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] py-8 text-center">
          No matching approved members found in directory.
        </p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {approvedMembers.map((m) => (
            <div
              key={m.uid}
              className="border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4 bg-[#FAFAF8] dark:bg-[#132018] space-y-2 hover:border-[#0E6B38] transition-colors"
            >
              <div className="flex items-center justify-between">
                <span className="font-mono-num text-xs font-bold px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/40 text-[#0E6B38] dark:text-[#6EE7A0]">
                  {m.memberCode}
                </span>
                <span className="text-[11px] font-semibold text-[#0E6B38] dark:text-[#6EE7A0] uppercase">
                  {m.status}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <MemberAvatar
                  src={
                    currentUser && m.uid === currentUser.uid
                      ? (currentUser.profilePictureUrl ?? m.profilePictureUrl)
                      : m.profilePictureUrl
                  }
                  name={m.displayName}
                  size="md"
                />
                <div className="min-w-0">
                  <div className="font-display font-bold text-sm text-[#14231B] dark:text-[#EAF2EC] truncate">
                    {m.displayName}
                  </div>
                  {m.mpesaName && (
                    <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] truncate">
                      M-Pesa Name: <strong className="text-[#14231B] dark:text-[#EAF2EC]">{m.mpesaName}</strong>
                    </div>
                  )}
                </div>
              </div>
              <div className="flex items-center justify-between pt-1 border-t border-[#DCE5DC] dark:border-[#2A3D30] text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                <span className="font-semibold text-[#A56D0A] dark:text-[#FBBF24] capitalize">
                  {m.role.replace('_', ' ')}
                </span>
                <span>Joined: {m.joinedDate || '—'}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ProfileSettingsView({
  currentUser,
  onProfileUpdated,
}: {
  currentUser: UserAccount;
  onProfileUpdated: () => Promise<void>;
}) {
  const [displayName, setDisplayName] = useState(currentUser.displayName);
  const [mpesaName, setMpesaName] = useState(currentUser.mpesaName || '');
  const [profilePictureUrl, setProfilePictureUrl] = useState(currentUser.profilePictureUrl || '');
  const [privateInfo, setPrivateInfo] = useState<UserPrivateProfile | null>(null);
  const [phone, setPhone] = useState('');
  const [nextOfKin, setNextOfKin] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [pwBusy, setPwBusy] = useState(false);

  // In-page live camera capture modal state (avoids leaving portal tab on mobile)
  const [cameraModalOpen, setCameraModalOpen] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [cameraFacingMode, setCameraFacingMode] = useState<'user' | 'environment'>('user');
  const [cameraStreamVersion, setCameraStreamVersion] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const photoDirtyRef = useRef(false);

  const stopCameraStream = () => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      mediaStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  useEffect(() => {
    return () => {
      stopCameraStream();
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
  }, [cameraModalOpen, cameraFacingMode, cameraStreamVersion]);

  useEffect(() => {
    void getOwnPrivateProfile(currentUser.uid).then((p) => {
      if (p) {
        setPrivateInfo(p);
        setPhone(p.phone || '');
        setNextOfKin(p.nextOfKin || '');
        if (p.mpesaName || currentUser.mpesaName) {
          setMpesaName(p.mpesaName || currentUser.mpesaName || '');
        }
        if (!photoDirtyRef.current) {
          setProfilePictureUrl(currentUser.profilePictureUrl ?? p.profilePictureUrl ?? '');
        }
      }
    });
  }, [currentUser.mpesaName, currentUser.profilePictureUrl, currentUser.uid]);

  const persistAvatarSelection = async (nextUrl: string, successText: string) => {
    beginBackgroundPickerActivity(600_000);
    photoDirtyRef.current = true;
    setProfilePictureUrl(nextUrl);
    setErr('');
    setBusy(true);
    try {
      const safeDisplayName =
        displayName.trim().length >= 2 ? displayName.trim() : currentUser.displayName;
      await updateOwnProfile({
        uid: currentUser.uid,
        displayName: safeDisplayName,
        mpesaName,
        profilePictureUrl: nextUrl,
        phone: phone || privateInfo?.phone || '',
        nextOfKin: nextOfKin || privateInfo?.nextOfKin || '',
        email: auth.currentUser?.email || privateInfo?.email || '',
      });
      photoDirtyRef.current = false;
      await onProfileUpdated();
      setMsg(successText);
    } catch (error) {
      setErr(
        error instanceof Error
          ? error.message
          : 'Photo loaded in preview, but could not sync automatically. Tap "Save Permitted Fields" below.'
      );
    } finally {
      setBusy(false);
      endBackgroundPickerActivity(30_000);
    }
  };

  const compressCanvasAvatar = (
    drawFn: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
    srcWidth: number,
    srcHeight: number
  ): string => {
    const attemptCompression = (maxDim: number, quality: number): string => {
      const scale = Math.min(1, maxDim / Math.max(srcWidth, srcHeight));
      const w = Math.max(1, Math.round(srcWidth * scale));
      const h = Math.max(1, Math.round(srcHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return '';
      drawFn(ctx, w, h);
      return canvas.toDataURL('image/jpeg', quality);
    };
    let compressed = attemptCompression(240, 0.78);
    if (compressed.length > 52_000) {
      compressed = attemptCompression(180, 0.7);
    }
    if (compressed.length > 52_000) {
      compressed = attemptCompression(144, 0.62);
    }
    return compressed;
  };

  const openInPageCamera = async (facing: 'user' | 'environment' = cameraFacingMode) => {
    // Keep anti-lock grace window active while permission prompts or camera switching happen
    markExternalAppLaunchWindow(600_000);
    setCameraError('');
    setCameraModalOpen(true);
    setCameraFacingMode(facing);
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setCameraError(
        'Live camera preview is unavailable on this browser. Tap "Upload / Gallery" below to choose a photo safely.'
      );
      return;
    }
    setCameraStarting(true);
    try {
      stopCameraStream();
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: facing } },
          audio: false,
        });
      } catch {
        // Fallback when exact/ideal facingMode constraint throws OverconstrainedError
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: false,
        });
      }
      mediaStreamRef.current = stream;
      setCameraStreamVersion((v) => v + 1);
      window.setTimeout(() => {
        if (videoRef.current && videoRef.current.srcObject !== stream) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => undefined);
        }
      }, 40);
    } catch {
      setCameraError(
        'Camera permission was blocked or unavailable. Allow camera access or tap "Upload / Gallery" to pick an existing photo.'
      );
    } finally {
      setCameraStarting(false);
    }
  };

  const closeCameraModal = () => {
    stopCameraStream();
    setCameraModalOpen(false);
    setCameraStarting(false);
    setCameraError('');
  };

  const handleCaptureFromInPageCamera = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setCameraError('Camera preview is still warming up — wait a second and try again.');
      return;
    }
    const compressed = compressCanvasAvatar(
      (ctx, w, h) => {
        ctx.drawImage(video, 0, 0, w, h);
      },
      video.videoWidth,
      video.videoHeight
    );
    if (!compressed) {
      setCameraError('Unable to capture image frame on this browser.');
      return;
    }
    closeCameraModal();
    void persistAvatarSelection(
      compressed,
      'Live photo captured and synced across your profile, directory, and meetings!'
    );
  };

  const handleOpenGalleryFilePicker = () => {
    setErr('');
    // Protect session from Android/iOS security auto-lock while user browses Gallery/Files or native Camera chooser
    markExternalAppLaunchWindow(600_000);
    fileInputRef.current?.click();
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg('');
    setErr('');
    try {
      await updateOwnProfile({
        uid: currentUser.uid,
        displayName,
        mpesaName,
        profilePictureUrl,
        phone,
        nextOfKin,
        email: auth.currentUser?.email || privateInfo?.email || '',
      });
      photoDirtyRef.current = false;
      await onProfileUpdated();
      setMsg('Profile updated! Your photo, M-Pesa registered name, and contact details are synced.');
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Unable to save profile updates.');
    } finally {
      setBusy(false);
    }
  };

  const handleResetPassword = async () => {
    const email = auth.currentUser?.email || privateInfo?.email;
    if (!email) return;
    setMsg('');
    setErr('');
    try {
      await sendPortalPasswordResetEmail(email);
      setMsg(
        `Password reset email sent to ${email}. Open the newest email within 1 hour to set your new password in the portal.`
      );
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Unable to send password reset email.');
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('');
    setErr('');
    const user = auth.currentUser;
    const email = user?.email || privateInfo?.email;
    if (!user || !email) {
      setErr('Unable to verify your signed-in email.');
      return;
    }
    if (newPassword.length < 6) {
      setErr('New password must be at least 6 characters long.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setErr('New passwords do not match.');
      return;
    }
    setPwBusy(true);
    try {
      const cred = EmailAuthProvider.credential(email, currentPassword);
      await reauthenticateWithCredential(user, cred);
      await updatePassword(user, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setMsg('Your password has been updated. Use your new password next time you sign in.');
    } catch (error) {
      const code = (error as { code?: string })?.code;
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        setErr('Current password is incorrect. Enter the default or current password you used to sign in.');
      } else {
        setErr(error instanceof Error ? error.message : 'Unable to change password right now.');
      }
    } finally {
      setPwBusy(false);
    }
  };

  return (
    <div className="max-w-xl bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-6 space-y-6">
      <div className="flex items-center gap-3">
        <UserCheck className="w-5 h-5 text-[#0E6B38] dark:text-[#6EE7A0] shrink-0" />
        <div>
          <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
            Profile & Account Security
          </h2>
          <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
            Role ({currentUser.role}) and Member Code ({currentUser.memberCode}) can only be modified
            by the Chairperson or Administrator.
          </p>
        </div>
      </div>

      {msg && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{msg}</span>
        </div>
      )}

      {err && (
        <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-800 dark:text-red-200">
          {err}
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-3.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] mb-1">
              Full Name (Portal Display Name)
            </label>
            <input
              required
              minLength={2}
              maxLength={80}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full px-3 py-2 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018] text-sm text-[#14231B] dark:text-[#EAF2EC]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] mb-1">
              Registered M-Pesa Name (SMS Sender Name)
            </label>
            <input
              maxLength={80}
              value={mpesaName}
              onChange={(e) => setMpesaName(e.target.value)}
              placeholder="e.g. Zacheus Otieno"
              className="w-full px-3 py-2 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018] text-sm text-[#14231B] dark:text-[#EAF2EC]"
            />
            <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] mt-1">
              Enter your Safaricom M-Pesa registered name if it differs from your portal name (helps Treasurer SMS matching).
            </p>
          </div>
        </div>
        <div>
          <label className="block text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] mb-1.5">
            Profile Photo (Avatar Icon for Dashboard &amp; Meetings)
          </label>
          <div className="flex flex-wrap items-center gap-4">
            <div className="w-16 h-16 rounded-full overflow-hidden bg-[#0E6B38]/15 flex items-center justify-center border-2 border-[#DCE5DC] dark:border-[#2A3D30] shrink-0">
              {profilePictureUrl ? (
                <img src={profilePictureUrl} alt="Profile Avatar" className="w-full h-full object-cover" />
              ) : (
                <span className="font-display font-bold text-base text-[#0E6B38] dark:text-[#6EE7A0]">
                  {currentUser.displayName.slice(0, 2).toUpperCase()}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-allow-background-picker="true"
                onPointerDown={() => markExternalAppLaunchWindow(600_000)}
                onTouchStart={() => markExternalAppLaunchWindow(600_000)}
                onClick={handleOpenGalleryFilePicker}
                className="cursor-pointer px-3.5 py-2 min-h-[40px] bg-[#0E6B38] hover:bg-[#0B542C] text-white text-xs font-semibold rounded-lg flex items-center gap-2 shadow-sm transition"
              >
                <ImagePlus className="w-4 h-4" />
                <span>Upload / Gallery</span>
              </button>
              <button
                type="button"
                data-allow-background-picker="true"
                onPointerDown={() => markExternalAppLaunchWindow(600_000)}
                onTouchStart={() => markExternalAppLaunchWindow(600_000)}
                onClick={() => void openInPageCamera('user')}
                className="cursor-pointer px-3.5 py-2 min-h-[40px] border border-[#0E6B38] dark:border-[#6EE7A0] text-[#0E6B38] dark:text-[#6EE7A0] hover:bg-[#0E6B38]/10 text-xs font-semibold rounded-lg flex items-center gap-2 transition"
              >
                <Camera className="w-4 h-4" />
                <span>Take Live Photo</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                data-allow-background-picker="true"
                onClick={() => markExternalAppLaunchWindow(600_000)}
                onChange={(e) => {
                  // Keep active guard until image decode, compression, and Firestore sync finish,
                  // then retain a 30s trailing buffer so Android transitions never trigger session lock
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
                  const hasImageExt = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i.test(
                    file.name || ''
                  );
                  if (mime && !mime.startsWith('image/') && mime !== 'application/octet-stream' && !hasImageExt) {
                    setErr('Please select a valid image file (JPG, PNG, or WebP).');
                    finalizePick();
                    return;
                  }
                  const decodeFromSrc = (srcUrl: string, revokeAfter?: () => void) => {
                    const img = new Image();
                    img.onload = () => {
                      const compressed = compressCanvasAvatar(
                        (ctx, w, h) => {
                          ctx.drawImage(img, 0, 0, w, h);
                        },
                        img.width,
                        img.height
                      );
                      revokeAfter?.();
                      if (!compressed) {
                        setErr('Could not process selected photo on this browser.');
                        finalizePick();
                        return;
                      }
                      void persistAvatarSelection(
                        compressed,
                        'Photo uploaded and synced across your profile, directory, and meetings!'
                      ).finally(finalizePick);
                    };
                    img.onerror = () => {
                      revokeAfter?.();
                      setErr('Selected file is not a supported image. Try a JPG, PNG, or WebP photo.');
                      finalizePick();
                    };
                    img.src = srcUrl;
                  };
                  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
                    const objectUrl = URL.createObjectURL(file);
                    decodeFromSrc(objectUrl, () => URL.revokeObjectURL(objectUrl));
                  } else {
                    const reader = new FileReader();
                    reader.onload = () => {
                      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
                      if (dataUrl) {
                        decodeFromSrc(dataUrl);
                      } else {
                        finalizePick();
                      }
                    };
                    reader.onerror = () => {
                      setErr('Could not read the selected image file. Please try again.');
                      finalizePick();
                    };
                    reader.readAsDataURL(file);
                  }
                }}
                className="hidden"
              />
              {profilePictureUrl && (
                <button
                  type="button"
                  onClick={() =>
                    void persistAvatarSelection(
                      '',
                      'Profile photo removed across your profile, directory, and meetings.'
                    )
                  }
                  className="px-3 py-2 min-h-[40px] border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 text-xs font-semibold rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 transition cursor-pointer"
                >
                  Remove Photo
                </button>
              )}
            </div>
          </div>
          <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] mt-1.5">
            Choose an existing photo from your Gallery or Files without logging out, or use &ldquo;Take Live Photo&rdquo; inside the portal. Your new photo syncs across the website automatically.
          </p>
        </div>
        <div>
          <label className="block text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] mb-1">
            Verified Email
          </label>
          <input
            disabled
            value={auth.currentUser?.email || privateInfo?.email || ''}
            className="w-full px-3 py-2 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#F3F6F3] dark:bg-[#132018] text-sm text-[#4B5E52] dark:text-[#9DB0A2]"
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] mb-1">
              Phone (Private)
            </label>
            <input
              maxLength={32}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full px-3 py-2 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018] text-sm text-[#14231B] dark:text-[#EAF2EC]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] mb-1">
              Next of Kin (Private)
            </label>
            <input
              maxLength={120}
              value={nextOfKin}
              onChange={(e) => setNextOfKin(e.target.value)}
              className="w-full px-3 py-2 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018] text-sm text-[#14231B] dark:text-[#EAF2EC]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-2">
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2.5 min-h-[44px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
          >
            {busy ? 'Saving...' : 'Save Permitted Fields'}
          </button>
          <button
            type="button"
            onClick={() => void handleResetPassword()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018] text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5" />
            Send Password Reset Email
          </button>
        </div>
      </form>

      <form
        onSubmit={handleChangePassword}
        className="border-t border-[#DCE5DC] dark:border-[#2A3D30] pt-5 space-y-3.5"
      >
        <div>
          <h3 className="font-display text-sm font-bold text-[#14231B] dark:text-[#EAF2EC] flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
            Change Your Password Directly
          </h3>
          <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
            If you signed in with a temporary/default password, replace it with your own private password here.
          </p>
        </div>
        <div>
          <label className="block text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] mb-1">
            Current (or Default) Password
          </label>
          <input
            type="password"
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="Enter current password"
            className="w-full px-3 py-2 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018] text-sm text-[#14231B] dark:text-[#EAF2EC]"
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] mb-1">
              New Password (min 6 chars)
            </label>
            <input
              type="password"
              required
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="New private password"
              className="w-full px-3 py-2 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018] text-sm text-[#14231B] dark:text-[#EAF2EC]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] mb-1">
              Confirm New Password
            </label>
            <input
              type="password"
              required
              minLength={6}
              value={confirmNewPassword}
              onChange={(e) => setConfirmNewPassword(e.target.value)}
              placeholder="Re-enter new password"
              className="w-full px-3 py-2 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#132018] text-sm text-[#14231B] dark:text-[#EAF2EC]"
            />
          </div>
        </div>
        <button
          type="submit"
          disabled={pwBusy}
          className="px-4 py-2.5 min-h-[44px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
        >
          {pwBusy ? 'Updating Password...' : 'Update Password'}
        </button>
      </form>

      <CompanionAppsHubCard userRole={currentUser.role} />

      <div className="border-t border-[#DCE5DC] dark:border-[#2A3D30] pt-4 text-xs text-[#4B5E52] dark:text-[#9DB0A2] flex items-center gap-2">
        <Shield className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0] shrink-0" />
        <span>Self-service role elevation is blocked at both client and Firestore Security Rules layers.</span>
      </div>

      {cameraModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="In-page profile camera"
          data-camera-modal-open="true"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-2xl overflow-hidden shadow-2xl">
            <div className="px-4 py-3 border-b border-[#DCE5DC] dark:border-[#2A3D30] flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-display font-bold text-[#14231B] dark:text-[#EAF2EC]">
                <Camera className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                <span>Take Profile Photo</span>
              </div>
              <button
                type="button"
                onClick={closeCameraModal}
                aria-label="Close camera"
                className="p-1.5 rounded-lg text-[#4B5E52] dark:text-[#9DB0A2] hover:bg-[#F3F6F3] dark:hover:bg-[#223528] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3">
              {cameraError ? (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-2">
                  <p>{cameraError}</p>
                  <button
                    type="button"
                    data-allow-background-picker="true"
                    onPointerDown={() => markExternalAppLaunchWindow(600_000)}
                    onTouchStart={() => markExternalAppLaunchWindow(600_000)}
                    onClick={() => {
                      closeCameraModal();
                      handleOpenGalleryFilePicker();
                    }}
                    className="px-3 py-2 rounded-lg bg-[#0E6B38] text-white font-semibold text-xs cursor-pointer"
                  >
                    Open Photo Gallery / Files
                  </button>
                </div>
              ) : (
                <div className="relative aspect-square max-h-[300px] mx-auto rounded-2xl overflow-hidden bg-black flex items-center justify-center">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className={`w-full h-full object-cover ${cameraFacingMode === 'user' ? '-scale-x-100' : ''}`}
                  />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-4 rounded-full border-2 border-white/70 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]"
                  />
                  {cameraStarting && (
                    <div className="absolute inset-0 bg-black/60 flex items-center justify-center text-xs text-white font-semibold">
                      Starting camera...
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  data-allow-background-picker="true"
                  onPointerDown={() => markExternalAppLaunchWindow(600_000)}
                  onTouchStart={() => markExternalAppLaunchWindow(600_000)}
                  onClick={() =>
                    void openInPageCamera(cameraFacingMode === 'user' ? 'environment' : 'user')
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#223528] cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Flip Camera
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={closeCameraModal}
                    className="px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold text-[#4B5E52] dark:text-[#9DB0A2] cursor-pointer"
                  >
                    Cancel
                  </button>
                  {!cameraError && (
                    <button
                      type="button"
                      disabled={cameraStarting || busy}
                      onClick={handleCaptureFromInPageCamera}
                      className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      {busy ? 'Saving...' : 'Capture Photo'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
