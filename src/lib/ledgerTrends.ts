import type {
  AttendanceCheckInRecord,
  ContributionRecord,
  LedgerTransaction,
} from '../types/portal';

export interface WeeklyCooperativeTrendPoint {
  weekStartIso: string;
  label: string;
  savingsKes: number;
  growthKes: number;
  totalContributionKes: number;
  cumulativeSavingsKes: number;
  cumulativeTotalKes: number;
  presentCount: number;
  lateCount: number;
  apologyCount: number;
  absentCount: number;
  attendanceRecordsCount: number;
  attendanceRatePercent: number | null;
}

export type TrendWindow = '8w' | '12w' | 'all';

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** Normalizes any YYYY-MM-DD date string to the Monday (UTC) of that ISO week. */
export function getIsoMonday(dateStr: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec((dateStr || '').trim());
  if (!match) return null;
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(dt.getTime())) return null;
  const dow = dt.getUTCDay(); // 0=Sun, 1=Mon, ...
  const diff = dow === 0 ? -6 : 1 - dow;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}

function formatWeekLabel(weekStartIso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(weekStartIso);
  if (!match) return weekStartIso;
  const monthIdx = Math.max(0, Math.min(11, Number(match[2]) - 1));
  const day = Number(match[3]);
  return `${MONTH_SHORT[monthIdx]} ${day}`;
}

export function buildWeeklyCooperativeTrends(params: {
  contributions: ContributionRecord[];
  transactions: LedgerTransaction[];
  attendanceRecords: AttendanceCheckInRecord[];
  approvedMemberCount: number;
  windowRange?: TrendWindow;
}): WeeklyCooperativeTrendPoint[] {
  const windowRange = params.windowRange || '12w';
  const denom = Math.max(0, Math.floor(params.approvedMemberCount || 0));

  type Bucket = {
    savingsKes: number;
    growthKes: number;
    presentCount: number;
    lateCount: number;
    apologyCount: number;
    absentCount: number;
    attendanceRecordsCount: number;
    seenAttendanceUids: Set<string>;
  };

  const buckets = new Map<string, Bucket>();
  const ensureBucket = (weekIso: string): Bucket => {
    let b = buckets.get(weekIso);
    if (!b) {
      b = {
        savingsKes: 0,
        growthKes: 0,
        presentCount: 0,
        lateCount: 0,
        apologyCount: 0,
        absentCount: 0,
        attendanceRecordsCount: 0,
        seenAttendanceUids: new Set<string>(),
      };
      buckets.set(weekIso, b);
    }
    return b;
  };

  // Track receipt & reference keys from posted contributions to prevent double-counting transactions
  const normKey = (v?: string) => (v || '').trim().toUpperCase();
  const contribKeys = new Set<string>();

  for (const c of params.contributions) {
    if (c.status !== 'posted') continue;
    const weekIso = getIsoMonday(c.weekDate);
    if (!weekIso) continue;
    if (c.receiptNumber) contribKeys.add(normKey(c.receiptNumber));
    if (c.referenceCode) contribKeys.add(normKey(c.referenceCode));

    const b = ensureBucket(weekIso);
    b.savingsKes += Number(c.savingsAllocationKes) || 0;
    b.growthKes += Number(c.growthAllocationKes) || 0;
  }

  // Include standalone posted credit ledger entries (e.g., direct adjustments not backed by a ContributionRecord)
  for (const tx of params.transactions) {
    if (tx.status !== 'posted' || tx.direction !== 'credit') continue;
    if (tx.fundCategory !== 'individual_savings' && tx.fundCategory !== 'group_growth') continue;
    const rcp = normKey(tx.receiptNumber);
    const ref = normKey(tx.referenceNumber);
    if ((rcp && contribKeys.has(rcp)) || (ref && contribKeys.has(ref))) continue;

    const weekIso = getIsoMonday(tx.transactionDate);
    if (!weekIso) continue;
    const b = ensureBucket(weekIso);
    if (tx.fundCategory === 'individual_savings') {
      b.savingsKes += Number(tx.amountKes) || 0;
    } else {
      b.growthKes += Number(tx.amountKes) || 0;
    }
  }

  // Aggregate weekly attendance (deduplicated per member per week)
  for (const rec of params.attendanceRecords) {
    const weekIso = getIsoMonday(rec.weekDate);
    if (!weekIso) continue;
    const b = ensureBucket(weekIso);
    const dedupeKey = rec.memberUid || rec.id || `${rec.memberName}_${weekIso}`;
    if (b.seenAttendanceUids.has(dedupeKey)) continue;
    b.seenAttendanceUids.add(dedupeKey);
    b.attendanceRecordsCount += 1;

    if (rec.chairDecision === 'confirmed_present' || rec.status === 'present') {
      b.presentCount += 1;
    } else if (rec.status === 'late') {
      b.lateCount += 1;
    } else if (rec.status === 'absent_apology') {
      b.apologyCount += 1;
    } else {
      b.absentCount += 1;
    }
  }

  const sortedWeeks = Array.from(buckets.keys()).sort((a, b) => a.localeCompare(b));
  let cumSavings = 0;
  let cumTotal = 0;

  const fullSeries: WeeklyCooperativeTrendPoint[] = sortedWeeks.map((weekStartIso) => {
    const b = buckets.get(weekStartIso)!;
    const savingsKes = round2(b.savingsKes);
    const growthKes = round2(b.growthKes);
    const totalContributionKes = round2(savingsKes + growthKes);
    cumSavings = round2(cumSavings + savingsKes);
    cumTotal = round2(cumTotal + totalContributionKes);

    const attended = b.presentCount + b.lateCount;
    const effectiveDenom = denom > 0 ? Math.max(denom, b.attendanceRecordsCount) : b.attendanceRecordsCount;
    const attendanceRatePercent =
      b.attendanceRecordsCount > 0 && effectiveDenom > 0
        ? Math.min(100, Math.round((attended / effectiveDenom) * 100))
        : null;

    return {
      weekStartIso,
      label: formatWeekLabel(weekStartIso),
      savingsKes,
      growthKes,
      totalContributionKes,
      cumulativeSavingsKes: cumSavings,
      cumulativeTotalKes: cumTotal,
      presentCount: b.presentCount,
      lateCount: b.lateCount,
      apologyCount: b.apologyCount,
      absentCount: b.absentCount,
      attendanceRecordsCount: b.attendanceRecordsCount,
      attendanceRatePercent,
    };
  });

  if (windowRange === '8w') return fullSeries.slice(-8);
  if (windowRange === '12w') return fullSeries.slice(-12);
  return fullSeries;
}
