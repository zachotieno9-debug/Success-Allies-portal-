export interface MemberVisibilityCandidate {
  uid?: string;
  displayName?: string;
  mpesaName?: string;
  email?: string;
  role?: string;
  status?: string;
  memberCode?: string;
  excludeFromGroupCounts?: boolean;
}

export const EXCLUDED_DUPLICATE_MEMBER_REASON =
  'Excluded from group counts, payments, attendance, and meeting reminders (Secretary alias account).';

const NON_EXCLUDED_OFFICER_ROLES = new Set([
  'secretary',
  'treasurer',
  'assistant_treasurer',
  'chairperson',
  'admin',
]);

/**
 * Identifies duplicate / system-generated alias accounts (specifically the web-admin-generated
 * `zachotieno9 member` account belonging to the Secretary, or any account explicitly flagged with
 * `excludeFromGroupCounts: true`).
 *
 * These accounts keep full login and personal dashboard access, but are excluded from:
 * - Member counts and directories
 * - Paid / unpaid contribution trackers and reminders
 * - Meeting attendance, quorum, absent rosters, and minutes roll calls
 * - Meeting notices, 9:00 PM links, 9:10 PM bells, and SMS dispatches
 * - Disbursement batch allocations and Backup Treasurer candidate lists
 *
 * Officer-role accounts (`secretary`, `treasurer`, `assistant_treasurer`, `chairperson`, `admin`)
 * are never excluded automatically by name/email matching so the Secretary's real account stays active.
 */
export function isExcludedDuplicateMemberAccount(
  candidate?: MemberVisibilityCandidate | null
): boolean {
  if (!candidate) return false;
  if (candidate.excludeFromGroupCounts === true) return true;

  const role = String(candidate.role || '').trim().toLowerCase();
  if (NON_EXCLUDED_OFFICER_ROLES.has(role)) return false;

  const rawName = String(candidate.displayName || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  const compactName = rawName.replace(/[^a-z0-9]/g, '');

  const rawMpesaName = String(candidate.mpesaName || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

  const rawEmail = String(candidate.email || '').trim().toLowerCase();

  if (
    compactName === 'zachotieno9' ||
    compactName === 'zachotieno9member' ||
    rawName.startsWith('zachotieno9 ') ||
    /^zachotieno9(?:\s*[-_.]?\s*member|\s*\(\s*member\s*\))?$/i.test(rawName)
  ) {
    return true;
  }

  if (rawMpesaName === 'zachotieno9' || rawMpesaName === 'zachotieno9member') {
    return true;
  }

  if (/^zachotieno9(?:[+.@]|$)/i.test(rawEmail)) {
    return true;
  }

  return false;
}

/**
 * Returns true only for approved group members that should be counted in payments,
 * meeting attendance, reminders, SMS dispatch, disbursements, and group statistics.
 */
export function isCountedApprovedMember(
  candidate?: MemberVisibilityCandidate | null
): boolean {
  if (!candidate) return false;
  return candidate.status === 'approved' && !isExcludedDuplicateMemberAccount(candidate);
}

/**
 * Filters a member/directory list to approved, counted group members only
 * (excluding duplicate/system alias accounts such as `zachotieno9 member`).
 */
export function filterCountedApprovedMembers<T extends MemberVisibilityCandidate>(
  members: T[] | null | undefined
): T[] {
  if (!Array.isArray(members)) return [];
  return members.filter((m) => isCountedApprovedMember(m));
}
