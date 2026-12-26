import { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import {
  Activity,
  ArrowRight,
  BarChart3,
  CalendarClock,
  Layers,
  Search,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type {
  AttendanceCheckInRecord,
  ContributionRecord,
  GroupConfig,
  LedgerTransaction,
  LoanRecord,
  PaymentRequestRecord,
  RepaymentRecord,
  TreasurerSubmissionRecord,
} from '../types/portal';
import { formatKes } from '../lib/accounting';
import {
  buildChairpersonAnalyticsReport,
  type AttendanceFinanceWeekPoint,
  type ChairpersonAnalyticsWindow,
  type ChairpersonMemberInput,
  type MemberDisciplinePoint,
  type MemberDisciplineQuadrant,
} from '../lib/chairpersonAnalytics';
import { MemberAvatar } from './MemberAvatar';

interface ChairpersonAnalyticsDeckProps {
  members: ChairpersonMemberInput[];
  contributions: ContributionRecord[];
  transactions: LedgerTransaction[];
  attendanceRecords: AttendanceCheckInRecord[];
  loans: LoanRecord[];
  repayments: RepaymentRecord[];
  paymentRequests: PaymentRequestRecord[];
  treasurerSubmissions: TreasurerSubmissionRecord[];
  groupConfig: GroupConfig;
  onOpenTreasurerOversight?: () => void;
  onOpenAttendanceReview?: () => void;
}

type QuadrantFilter = 'all' | MemberDisciplineQuadrant;

function useIsDarkMode(): boolean {
  const [isDark, setIsDark] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.documentElement.classList.contains('dark') : false
  );

  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    const target = document.documentElement;
    const update = () => setIsDark(target.classList.contains('dark'));
    update();
    const observer = new MutationObserver(update);
    observer.observe(target, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  return isDark;
}

function formatCompactKes(value: number): string {
  if (Math.abs(value) >= 1000) {
    const k = value / 1000;
    return `${k % 1 === 0 ? k.toFixed(0) : k.toFixed(1)}k`;
  }
  return String(Math.round(value));
}

function quadrantLabel(q: MemberDisciplineQuadrant): string {
  switch (q) {
    case 'exemplary':
      return 'Exemplary (High Att & Pay)';
    case 'attends_pay_lag':
      return 'Attends / Pay Lag';
    case 'pays_misses_meetings':
      return 'Pays / Misses Meetings';
    case 'needs_followup':
      return 'Needs Follow-up';
    case 'no_roll_call':
      return 'No Roll Call Yet';
  }
}

function AttendanceFinanceTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload: AttendanceFinanceWeekPoint }>;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const p = payload[0].payload;
  return (
    <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg p-3 shadow-md text-xs space-y-1.5 min-w-[230px]">
      <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
        Week of {p.weekStartIso}
      </div>
      <div className="space-y-1 pt-1 border-t border-[#DCE5DC] dark:border-[#2A3D30]">
        <div className="flex justify-between gap-4">
          <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Contributions (75/25)</span>
          <span className="font-mono-num font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
            {formatKes(p.contributionsKes)}
          </span>
        </div>
        <div className="flex justify-between gap-4">
          <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Penalties &amp; Fines</span>
          <span className="font-mono-num font-semibold text-[#A56D0A] dark:text-[#FBBF24]">
            {formatKes(p.penaltiesKes)}
          </span>
        </div>
        <div className="flex justify-between gap-4 font-semibold">
          <span className="text-[#14231B] dark:text-[#EAF2EC]">Total Weekly Inflow</span>
          <span className="font-mono-num text-[#14231B] dark:text-[#EAF2EC]">
            {formatKes(p.totalCollectedKes)}
          </span>
        </div>
      </div>
      <div className="space-y-1 pt-1 border-t border-[#DCE5DC] dark:border-[#2A3D30]">
        <div className="flex justify-between gap-4">
          <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Attendance Rate</span>
          <span className="font-mono-num font-semibold text-[#14231B] dark:text-[#EAF2EC]">
            {p.attendanceRatePercent !== null
              ? `${p.attendanceRatePercent}% · ${p.quorumMetTwoThirds ? '2/3 Quorum' : p.quorumMet50 ? '50%+ Quorum' : 'Below Quorum'}`
              : 'No roll call'}
          </span>
        </div>
        <div className="flex justify-between gap-4 text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
          <span>Present / Late / Apol / Abs</span>
          <span className="font-mono-num">
            {p.presentCount} / {p.lateCount} / {p.apologyCount} / {p.absentCount}
          </span>
        </div>
      </div>
    </div>
  );
}

function CumulativePoolTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload: AttendanceFinanceWeekPoint }>;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const p = payload[0].payload;
  return (
    <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg p-3 shadow-md text-xs space-y-1.5 min-w-[225px]">
      <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
        Through {p.weekStartIso}
      </div>
      <div className="space-y-1 pt-1 border-t border-[#DCE5DC] dark:border-[#2A3D30]">
        <div className="flex justify-between gap-4">
          <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Individual Savings (75%)</span>
          <span className="font-mono-num font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
            {formatKes(p.cumulativeSavingsKes)}
          </span>
        </div>
        <div className="flex justify-between gap-4">
          <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Group Growth (25%)</span>
          <span className="font-mono-num font-semibold text-[#A56D0A] dark:text-[#FBBF24]">
            {formatKes(p.cumulativeGrowthKes)}
          </span>
        </div>
        <div className="flex justify-between gap-4">
          <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Penalties &amp; Interest</span>
          <span className="font-mono-num font-semibold text-blue-700 dark:text-blue-400">
            {formatKes(p.cumulativeReservesKes)}
          </span>
        </div>
        <div className="flex justify-between gap-4 pt-1 border-t border-[#DCE5DC] dark:border-[#2A3D30] font-bold">
          <span className="text-[#14231B] dark:text-[#EAF2EC]">Cumulative Pool</span>
          <span className="font-mono-num text-[#14231B] dark:text-[#EAF2EC]">
            {formatKes(p.cumulativeTotalPoolKes)}
          </span>
        </div>
      </div>
    </div>
  );
}

function MemberScatterTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload: MemberDisciplinePoint }>;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const m = payload[0].payload;
  return (
    <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg p-3 shadow-md text-xs space-y-1.5 min-w-[220px]">
      <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
        {m.displayName} · <span className="font-mono-num">{m.memberCode}</span>
      </div>
      <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
        {quadrantLabel(m.quadrant)}
      </div>
      <div className="space-y-1 pt-1 border-t border-[#DCE5DC] dark:border-[#2A3D30]">
        <div className="flex justify-between gap-4">
          <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Attendance Rate</span>
          <span className="font-mono-num font-semibold text-[#14231B] dark:text-[#EAF2EC]">
            {m.attendanceRatePercent !== null
              ? `${m.attendanceRatePercent}% (${m.presentCount + m.lateCount}/${m.recordedWeeks})`
              : 'No roll call'}
          </span>
        </div>
        <div className="flex justify-between gap-4">
          <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Contribution Compliance</span>
          <span className="font-mono-num font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
            {m.contributionCompliancePercent}% ({formatKes(m.contributionTotalKes)})
          </span>
        </div>
        {m.unpaidFinesKes > 0 && (
          <div className="flex justify-between gap-4">
            <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Unpaid Fines</span>
            <span className="font-mono-num font-semibold text-red-700 dark:text-red-400">
              {formatKes(m.unpaidFinesKes)}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

function LoanSliceTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload: { label: string; amountKes: number; percent: number } }>;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const sl = payload[0].payload;
  return (
    <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg p-2.5 shadow-md text-xs space-y-1">
      <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">{sl.label}</div>
      <div className="font-mono-num text-[#0E6B38] dark:text-[#6EE7A0]">
        {formatKes(sl.amountKes)} ({sl.percent.toFixed(1)}%)
      </div>
    </div>
  );
}

export function ChairpersonAnalyticsDeck({
  members,
  contributions,
  transactions,
  attendanceRecords,
  loans,
  repayments,
  paymentRequests,
  treasurerSubmissions,
  groupConfig,
  onOpenTreasurerOversight,
  onOpenAttendanceReview,
}: ChairpersonAnalyticsDeckProps) {
  const isDark = useIsDarkMode();
  const [windowRange, setWindowRange] = useState<ChairpersonAnalyticsWindow>('12w');
  const [quadrantFilter, setQuadrantFilter] = useState<QuadrantFilter>('all');
  const [memberSearch, setMemberSearch] = useState('');

  const report = useMemo(
    () =>
      buildChairpersonAnalyticsReport({
        members,
        contributions,
        transactions,
        attendanceRecords,
        loans,
        repayments,
        paymentRequests,
        treasurerSubmissions,
        groupConfig,
        windowRange,
      }),
    [
      attendanceRecords,
      contributions,
      groupConfig,
      loans,
      members,
      paymentRequests,
      repayments,
      transactions,
      treasurerSubmissions,
      windowRange,
    ]
  );

  const palette = isDark
    ? {
        grid: '#2A3D30',
        tick: '#9DB0A2',
        savings: '#34D399',
        growth: '#FBBF24',
        penalties: '#F59E0B',
        reserves: '#60A5FA',
        line: '#EAF2EC',
        quorum50: '#9DB0A2',
        quorum67: '#6EE7A0',
        available: '#34D399',
        activeHealthy: '#60A5FA',
        overdue: '#F87171',
        reserved: '#FBBF24',
        exemplary: '#34D399',
        payLag: '#FBBF24',
        missMeetings: '#60A5FA',
        followUp: '#F87171',
      }
    : {
        grid: '#DCE5DC',
        tick: '#4B5E52',
        savings: '#0E6B38',
        growth: '#C88A14',
        penalties: '#D97706',
        reserves: '#2563EB',
        line: '#14231B',
        quorum50: '#4B5E52',
        quorum67: '#0E6B38',
        available: '#0E6B38',
        activeHealthy: '#2563EB',
        overdue: '#DC2626',
        reserved: '#C88A14',
        exemplary: '#0E6B38',
        payLag: '#C88A14',
        missMeetings: '#2563EB',
        followUp: '#DC2626',
      };

  const scatterColorForQuadrant = (q: MemberDisciplineQuadrant): string => {
    switch (q) {
      case 'exemplary':
        return palette.exemplary;
      case 'attends_pay_lag':
        return palette.payLag;
      case 'pays_misses_meetings':
        return palette.missMeetings;
      case 'needs_followup':
        return palette.followUp;
      default:
        return palette.tick;
    }
  };

  const loanSliceColor = (key: string): string => {
    switch (key) {
      case 'available':
        return palette.available;
      case 'active_healthy':
        return palette.activeHealthy;
      case 'overdue':
        return palette.overdue;
      default:
        return palette.reserved;
    }
  };

  const scatterPoints = useMemo(
    () =>
      report.memberDiscipline.filter(
        (m) => m.attendanceRatePercent !== null || m.contributionTotalKes > 0
      ),
    [report.memberDiscipline]
  );

  const filteredDisciplineRows = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    return report.memberDiscipline.filter((row) => {
      if (quadrantFilter !== 'all' && row.quadrant !== quadrantFilter) return false;
      if (!q) return true;
      return (
        row.displayName.toLowerCase().includes(q) ||
        row.memberCode.toLowerCase().includes(q)
      );
    });
  }, [memberSearch, quadrantFilter, report.memberDiscipline]);

  const nonZeroLoanSlices = useMemo(
    () => report.loanCapacity.slices.filter((s) => s.amountKes > 0),
    [report.loanCapacity.slices]
  );

  const pipelineToneClass = (tone: 'neutral' | 'amber' | 'emerald' | 'blue') => {
    switch (tone) {
      case 'emerald':
        return 'bg-[#0E6B38] dark:bg-[#34D399]';
      case 'amber':
        return 'bg-[#C88A14] dark:bg-[#FBBF24]';
      case 'blue':
        return 'bg-blue-600 dark:bg-blue-400';
      default:
        return 'bg-[#4B5E52] dark:bg-[#9DB0A2]';
    }
  };

  return (
    <div className="space-y-6">
      {/* Executive Analytics Control Header */}
      <section className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="font-display text-base sm:text-lg font-bold text-[#14231B] dark:text-[#EAF2EC] flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
            Chairperson Executive Analytics
          </h2>
          <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
            Live read-only correlation of Monday attendance, Treasurer M-Pesa inflows, pool growth, member compliance, and loan capacity.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Analytics time window"
            className="flex items-center gap-1 p-1 bg-[#F3F6F3] dark:bg-[#132018] rounded-lg"
          >
            {(
              [
                ['8w', '8 Weeks'],
                ['12w', '12 Weeks'],
                ['all', 'All Time'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setWindowRange(key)}
                className={`px-3 py-1.5 min-h-[36px] rounded-md text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  windowRange === key
                    ? 'bg-white dark:bg-[#1E3125] text-[#14231B] dark:text-[#EAF2EC] shadow-xs'
                    : 'text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#14231B] dark:hover:text-[#EAF2EC]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {onOpenTreasurerOversight && (
            <button
              type="button"
              onClick={onOpenTreasurerOversight}
              className="px-3 py-2 min-h-[36px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0] hover:bg-[#F3F6F3] dark:hover:bg-[#132018] whitespace-nowrap cursor-pointer inline-flex items-center gap-1.5"
            >
              Treasurer Ledger View
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </section>

      {/* 1. Attendance & Quorum vs. Weekly Collections */}
      <section
        aria-label="Attendance and Quorum versus Weekly Collections"
        className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h3 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC] flex items-center gap-2">
              <Activity className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
              01. Attendance &amp; Quorum vs. Weekly Collections
            </h3>
            <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
              Compare weekly M-Pesa contributions and penalty inflows (left axis) against Monday roll-call attendance % and quorum thresholds (right axis).
            </p>
          </div>
          {onOpenAttendanceReview && (
            <button
              type="button"
              onClick={onOpenAttendanceReview}
              className="px-3 py-1.5 min-h-[36px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#132018] whitespace-nowrap cursor-pointer"
            >
              Open Roll Call &amp; Fines
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 py-3 border-y border-[#DCE5DC] dark:border-[#2A3D30]">
          <div>
            <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">Avg. Attendance Rate</div>
            <div className="font-mono-num text-lg font-bold text-[#14231B] dark:text-[#EAF2EC] mt-0.5">
              {report.avgAttendanceRatePercent !== null ? `${report.avgAttendanceRatePercent}%` : '—'}
            </div>
            <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
              Quorum ≥50%: {report.quorumMet50Count}/{report.rollCallWeeksCount} weeks
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">Window Contributions</div>
            <div className="font-mono-num text-lg font-bold text-[#0E6B38] dark:text-[#6EE7A0] mt-0.5">
              {formatKes(report.windowContributionsKes)}
            </div>
            <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
              75% Savings / 25% Growth
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">Penalties &amp; Fines</div>
            <div className="font-mono-num text-lg font-bold text-[#A56D0A] dark:text-[#FBBF24] mt-0.5">
              {formatKes(report.windowPenaltiesKes)}
            </div>
            <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
              Absence &amp; late fine receipts
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">Attendance Impact on Inflow</div>
            <div className="font-mono-num text-sm font-bold text-[#14231B] dark:text-[#EAF2EC] mt-1">
              {report.highAttendanceAvgCollectionKes !== null
                ? `${formatKes(report.highAttendanceAvgCollectionKes)} avg`
                : 'Awaiting roll calls'}
            </div>
            <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
              {report.lowAttendanceAvgCollectionKes !== null
                ? `vs ${formatKes(report.lowAttendanceAvgCollectionKes)} when <67%`
                : 'On weeks with ≥67% attendance'}
            </div>
          </div>
        </div>

        {report.weeklySeries.length === 0 ? (
          <div className="py-10 px-6 text-center space-y-1.5 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-dashed border-[#DCE5DC] dark:border-[#2A3D30]">
            <div className="font-display text-sm font-semibold text-[#14231B] dark:text-[#EAF2EC]">
              No weekly attendance or financial series yet
            </div>
            <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] max-w-md mx-auto">
              Once contributions, fines, or Monday roll calls are posted from{' '}
              <span className="font-mono-num font-semibold">{report.loanCapacity.groupStartDateIso}</span>,
              weekly bars and the quorum attendance line will chart here automatically.
            </p>
          </div>
        ) : (
          <div className="w-full h-[300px] sm:h-[320px]">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={report.weeklySeries}
                margin={{ top: 12, right: 16, left: 0, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: palette.tick, fontSize: 11 }}
                  tickLine={false}
                  axisLine={{ stroke: palette.grid }}
                />
                <YAxis
                  yAxisId="kes"
                  tickFormatter={formatCompactKes}
                  tick={{ fill: palette.tick, fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  width={48}
                />
                <YAxis
                  yAxisId="pct"
                  orientation="right"
                  domain={[0, 100]}
                  tickFormatter={(v) => `${v}%`}
                  tick={{ fill: palette.tick, fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  width={42}
                />
                <Tooltip content={<AttendanceFinanceTooltip />} />
                <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                <ReferenceLine
                  yAxisId="pct"
                  y={50}
                  stroke={palette.quorum50}
                  strokeDasharray="4 4"
                  label={{
                    value: '50% Quorum',
                    position: 'insideTopRight',
                    fill: palette.tick,
                    fontSize: 10,
                  }}
                />
                <ReferenceLine
                  yAxisId="pct"
                  y={67}
                  stroke={palette.quorum67}
                  strokeDasharray="2 4"
                />
                <Bar
                  yAxisId="kes"
                  dataKey="contributionsKes"
                  name="Contributions (KES)"
                  stackId="inflow"
                  fill={palette.savings}
                  maxBarSize={36}
                />
                <Bar
                  yAxisId="kes"
                  dataKey="penaltiesKes"
                  name="Penalties & Fines (KES)"
                  stackId="inflow"
                  fill={palette.penalties}
                  radius={[4, 4, 0, 0]}
                  maxBarSize={36}
                />
                <Line
                  yAxisId="pct"
                  type="monotone"
                  dataKey="attendanceRatePercent"
                  name="Attendance %"
                  stroke={palette.line}
                  strokeWidth={2.5}
                  dot={{ r: 3.5, fill: palette.line }}
                  activeDot={{ r: 5 }}
                  connectNulls
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* Row 2: 02. Treasurer-to-Ledger Pipeline Funnel + 03. Cumulative Pool Growth */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        {/* 2. Treasurer-to-Ledger Pipeline Funnel */}
        <section
          aria-label="Treasurer to Ledger Money Pipeline Funnel"
          className="xl:col-span-5 bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 flex flex-col justify-between space-y-5"
        >
          <div className="space-y-1">
            <h3 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC] flex items-center gap-2">
              <Layers className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
              02. Treasurer-to-Ledger Flow Funnel
            </h3>
            <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
              Live progression from member payment intent through Allies Treasurer SMS capture to verified ledger posting.
            </p>
          </div>

          <div className="space-y-4">
            {report.pipeline.stages.map((stage) => (
              <div key={stage.key} className="space-y-1.5">
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                    <span className="font-mono-num text-[#4B5E52] dark:text-[#9DB0A2] mr-1.5">
                      {stage.stepNumber}.
                    </span>
                    {stage.label}
                  </div>
                  <div className="font-mono-num font-bold text-[#14231B] dark:text-[#EAF2EC] shrink-0">
                    {stage.count} · {formatKes(stage.amountKes)}
                  </div>
                </div>
                <div className="h-2.5 w-full rounded-full bg-[#F3F6F3] dark:bg-[#132018] overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${pipelineToneClass(
                      stage.tone
                    )}`}
                    style={{
                      width: `${stage.count > 0 ? Math.max(6, stage.sharePercent) : 0}%`,
                    }}
                  />
                </div>
                <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                  {stage.subtitle}
                </div>
              </div>
            ))}
          </div>

          <div className="pt-3 border-t border-[#DCE5DC] dark:border-[#2A3D30] grid grid-cols-3 gap-3 text-xs">
            <div>
              <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">Verification Rate</div>
              <div className="font-mono-num font-bold text-sm text-[#0E6B38] dark:text-[#6EE7A0]">
                {report.pipeline.verifiedConversionPercent}%
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">Blocked / Rejected</div>
              <div className="font-mono-num font-bold text-sm text-red-700 dark:text-red-400">
                {report.pipeline.blockedOrRejectedCount} ·{' '}
                {formatCompactKes(report.pipeline.blockedOrRejectedKes)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">Posted Ledger</div>
              <div className="font-mono-num font-bold text-sm text-[#14231B] dark:text-[#EAF2EC]">
                {formatKes(report.pipeline.postedLedgerContributionsAndRepaymentsKes)}
              </div>
            </div>
          </div>
        </section>

        {/* 3. Cumulative Cooperative Pool Growth & Fund Allocation */}
        <section
          aria-label="Cumulative Cooperative Pool Growth"
          className="xl:col-span-7 bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 flex flex-col justify-between space-y-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <h3 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                03. Cumulative Cooperative Pool &amp; Reserve Growth
              </h3>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                Stacked trajectory of Individual Savings (75%), Group Growth (25%), and Penalty/Interest reserves over time.
              </p>
            </div>
            <div className="text-right">
              <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">Cumulative Ledger Pool</div>
              <div className="font-mono-num text-base font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
                {formatKes(report.latestCumulativePoolKes)}
              </div>
            </div>
          </div>

          {report.weeklySeries.length === 0 ? (
            <div className="py-12 px-6 text-center text-xs text-[#4B5E52] dark:text-[#9DB0A2] rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-dashed border-[#DCE5DC] dark:border-[#2A3D30]">
              Cumulative savings and growth areas will populate once the Treasurer posts verified contributions or penalties.
            </div>
          ) : (
            <div className="w-full h-[270px]">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={report.weeklySeries}
                  margin={{ top: 10, right: 12, left: 0, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: palette.tick, fontSize: 11 }}
                    tickLine={false}
                    axisLine={{ stroke: palette.grid }}
                  />
                  <YAxis
                    tickFormatter={formatCompactKes}
                    tick={{ fill: palette.tick, fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    width={48}
                  />
                  <Tooltip content={<CumulativePoolTooltip />} />
                  <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                  <Area
                    type="monotone"
                    dataKey="cumulativeSavingsKes"
                    name="Savings Pool (75%)"
                    stackId="pool"
                    stroke={palette.savings}
                    fill={palette.savings}
                    fillOpacity={0.28}
                    strokeWidth={2}
                  />
                  <Area
                    type="monotone"
                    dataKey="cumulativeGrowthKes"
                    name="Group Growth (25%)"
                    stackId="pool"
                    stroke={palette.growth}
                    fill={palette.growth}
                    fillOpacity={0.3}
                    strokeWidth={2}
                  />
                  <Area
                    type="monotone"
                    dataKey="cumulativeReservesKes"
                    name="Penalties & Interest"
                    stackId="pool"
                    stroke={palette.reserves}
                    fill={palette.reserves}
                    fillOpacity={0.25}
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}

          <div className="pt-2 border-t border-[#DCE5DC] dark:border-[#2A3D30] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
            <span>
              M-Shwari Holding (Treasurer Manual):{' '}
              <strong className="font-mono-num text-[#14231B] dark:text-[#EAF2EC]">
                {formatKes(report.loanCapacity.manualMshwariHoldingsKes)}
              </strong>
            </span>
            <span>
              Active Capital Pool:{' '}
              <strong className="font-mono-num text-[#14231B] dark:text-[#EAF2EC]">
                {formatKes(report.loanCapacity.totalCapitalPoolKes)}
              </strong>
            </span>
          </div>
        </section>
      </div>

      {/* Row 3: 04. Member Attendance Discipline vs. Contribution Compliance + 05. Loan Liquidity & 2027-10-26 Readiness */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* 4. Member Attendance Discipline vs Contribution Compliance */}
        <section
          aria-label="Member Attendance Discipline vs Contribution Compliance"
          className="xl:col-span-7 bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <h3 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC] flex items-center gap-2">
                <Users className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
                04. Member Attendance vs. Contribution Compliance ({report.memberDiscipline.length})
              </h3>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                Plots member attendance rate (%) against contribution consistency across{' '}
                <span className="font-mono-num font-semibold">{report.activeContributionWeeksCount}</span>{' '}
                active contribution week(s).
              </p>
            </div>
            <div className="relative w-full sm:w-52">
              <Search className="w-3.5 h-3.5 text-[#4B5E52] dark:text-[#9DB0A2] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
                placeholder="Filter member..."
                aria-label="Filter member compliance list"
                className="w-full pl-8 pr-2.5 py-1.5 min-h-[36px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-xs text-[#14231B] dark:text-[#EAF2EC]"
              />
            </div>
          </div>

          {/* Scatter Chart */}
          {scatterPoints.length === 0 ? (
            <div className="py-8 px-4 text-center text-xs text-[#4B5E52] dark:text-[#9DB0A2] rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-dashed border-[#DCE5DC] dark:border-[#2A3D30]">
              Member scatter positions will plot once at least one roll call or contribution is recorded.
            </div>
          ) : (
            <div className="w-full h-[240px]">
              <ResponsiveContainer width="100%" height="100%">
                <ScatterChart margin={{ top: 10, right: 16, left: 0, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} />
                  <XAxis
                    type="number"
                    dataKey="attendancePlotPercent"
                    name="Attendance %"
                    domain={[0, 100]}
                    tickFormatter={(v) => `${v}%`}
                    tick={{ fill: palette.tick, fontSize: 11 }}
                    tickLine={false}
                  />
                  <YAxis
                    type="number"
                    dataKey="contributionCompliancePercent"
                    name="Contribution %"
                    domain={[0, 100]}
                    tickFormatter={(v) => `${v}%`}
                    tick={{ fill: palette.tick, fontSize: 11 }}
                    tickLine={false}
                    width={42}
                  />
                  <ZAxis dataKey="contributionTotalKes" range={[60, 220]} />
                  <ReferenceLine x={75} stroke={palette.grid} strokeDasharray="4 4" />
                  <ReferenceLine y={75} stroke={palette.grid} strokeDasharray="4 4" />
                  <Tooltip content={<MemberScatterTooltip />} cursor={{ strokeDasharray: '3 3' }} />
                  <Scatter name="Members" data={scatterPoints}>
                    {scatterPoints.map((pt) => (
                      <Cell key={pt.uid} fill={scatterColorForQuadrant(pt.quadrant)} />
                    ))}
                  </Scatter>
                </ScatterChart>
              </ResponsiveContainer>
            </div>
          )}

          {/* Quadrant Segmented Filter */}
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F3F6F3] dark:bg-[#132018] rounded-lg">
            {(
              [
                ['all', `All (${report.memberDiscipline.length})`],
                ['exemplary', `Exemplary (${report.quadrantCounts.exemplary})`],
                ['attends_pay_lag', `Pay Lag (${report.quadrantCounts.attends_pay_lag})`],
                ['pays_misses_meetings', `Misses Mtgs (${report.quadrantCounts.pays_misses_meetings})`],
                ['needs_followup', `Follow-up (${report.quadrantCounts.needs_followup})`],
                ['no_roll_call', `No Roll Call (${report.quadrantCounts.no_roll_call})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setQuadrantFilter(key)}
                className={`px-2.5 py-1.5 min-h-[34px] rounded-md text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  quadrantFilter === key
                    ? 'bg-white dark:bg-[#1E3125] text-[#14231B] dark:text-[#EAF2EC] shadow-xs'
                    : 'text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#14231B] dark:hover:text-[#EAF2EC]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Member Compliance Table */}
          {filteredDisciplineRows.length === 0 ? (
            <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] py-4 text-center">
              No members match the selected discipline filter.
            </p>
          ) : (
            <div className="overflow-x-auto max-h-[290px] overflow-y-auto border-t border-[#DCE5DC] dark:border-[#2A3D30]">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#DCE5DC] dark:border-[#2A3D30] text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                    <th className="py-2 pr-3 font-semibold">Member</th>
                    <th className="py-2 px-2 font-semibold text-right">Attendance</th>
                    <th className="py-2 px-2 font-semibold text-right">Contributions</th>
                    <th className="py-2 px-2 font-semibold text-right">Unpaid Fines</th>
                    <th className="py-2 pl-2 font-semibold">Standing</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE5DC]/70 dark:divide-[#2A3D30]/70">
                  {filteredDisciplineRows.map((m) => (
                    <tr
                      key={m.uid}
                      className="hover:bg-[#FAFAF8] dark:hover:bg-[#132018] transition-colors"
                    >
                      <td className="py-2 pr-3">
                        <div className="flex items-center gap-2 min-w-0">
                          <MemberAvatar src={m.profilePictureUrl} name={m.displayName} size="xs" />
                          <div className="min-w-0">
                            <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC] truncate max-w-[150px]">
                              {m.displayName}
                            </div>
                            <div className="font-mono-num text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                              {m.memberCode}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-2 px-2 text-right font-mono-num text-[#14231B] dark:text-[#EAF2EC]">
                        {m.attendanceRatePercent !== null
                          ? `${m.attendanceRatePercent}%`
                          : '—'}
                      </td>
                      <td className="py-2 px-2 text-right font-mono-num">
                        <span className="font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                          {m.contributionCompliancePercent}%
                        </span>
                        <span className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] ml-1">
                          ({formatCompactKes(m.contributionTotalKes)})
                        </span>
                      </td>
                      <td className="py-2 px-2 text-right font-mono-num">
                        <span
                          className={
                            m.unpaidFinesKes > 0
                              ? 'font-semibold text-red-700 dark:text-red-400'
                              : 'text-[#4B5E52] dark:text-[#9DB0A2]'
                          }
                        >
                          {m.unpaidFinesKes > 0 ? formatKes(m.unpaidFinesKes) : 'KSh 0'}
                        </span>
                      </td>
                      <td className="py-2 pl-2 text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] whitespace-nowrap">
                        {quadrantLabel(m.quadrant)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* 5. Lending Pool Liquidity & 2027-10-26 Activation Readiness */}
        <section
          aria-label="Lending Pool Liquidity and 2027 Activation Readiness"
          className="xl:col-span-5 bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-5"
        >
          <div className="space-y-1">
            <h3 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC] flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
              05. Lending Pool Liquidity &amp; Readiness
            </h3>
            <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
              Total capital pool utilization, overdue principal exposure, and progress toward the{' '}
              <span className="font-mono-num font-semibold">
                {report.loanCapacity.loanActivationDateIso}
              </span>{' '}
              loan activation gate.
            </p>
          </div>

          {/* Donut + Center Metric */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
            <div className="sm:col-span-5 relative h-[185px]">
              {nonZeroLoanSlices.length === 0 ? (
                <div className="h-full flex items-center justify-center text-center px-3 text-xs text-[#4B5E52] dark:text-[#9DB0A2] rounded-lg border border-dashed border-[#DCE5DC] dark:border-[#2A3D30]">
                  Pool capital at KSh 0
                </div>
              ) : (
                <>
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={nonZeroLoanSlices}
                        dataKey="amountKes"
                        nameKey="label"
                        innerRadius={52}
                        outerRadius={76}
                        paddingAngle={2}
                        stroke="none"
                      >
                        {nonZeroLoanSlices.map((sl) => (
                          <Cell key={sl.key} fill={loanSliceColor(sl.key)} />
                        ))}
                      </Pie>
                      <Tooltip content={<LoanSliceTooltip />} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                    <div className="text-[10px] text-[#4B5E52] dark:text-[#9DB0A2]">Utilized</div>
                    <div className="font-mono-num text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                      {report.loanCapacity.utilizationPercent.toFixed(1)}%
                    </div>
                  </div>
                </>
              )}
            </div>

            <div className="sm:col-span-7 divide-y divide-[#DCE5DC] dark:divide-[#2A3D30] text-xs">
              {report.loanCapacity.slices.map((sl) => (
                <div key={sl.key} className="py-2 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC]">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: loanSliceColor(sl.key) }}
                    />
                    <span>{sl.label}</span>
                  </span>
                  <span className="font-mono-num font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                    {formatKes(sl.amountKes)}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* 2027-10-26 Activation Runway */}
          <div className="pt-4 border-t border-[#DCE5DC] dark:border-[#2A3D30] space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC] flex items-center gap-1.5">
                <CalendarClock className="w-3.5 h-3.5 text-[#0E6B38] dark:text-[#6EE7A0]" />
                Loan Programme Activation Gate
              </span>
              <span className="font-mono-num font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
                {report.loanCapacity.isLoanProgrammeActive
                  ? 'Active'
                  : `${report.loanCapacity.daysToActivation} days remaining`}
              </span>
            </div>

            <div className="h-2.5 w-full rounded-full bg-[#F3F6F3] dark:bg-[#132018] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#0E6B38] dark:bg-[#34D399] transition-all duration-300"
                style={{ width: `${Math.max(4, report.loanCapacity.activationProgressPercent)}%` }}
              />
            </div>

            <div className="flex items-center justify-between text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] font-mono-num">
              <span>Start: {report.loanCapacity.groupStartDateIso}</span>
              <span>{report.loanCapacity.activationProgressPercent}% elapsed</span>
              <span>Unlock: {report.loanCapacity.loanActivationDateIso}</span>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[#DCE5DC]/70 dark:border-[#2A3D30]/70 text-xs">
              <div>
                <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">Active / Overdue Loans</div>
                <div className="font-mono-num font-bold text-[#14231B] dark:text-[#EAF2EC]">
                  {report.loanCapacity.activeLoanCount} active ·{' '}
                  <span
                    className={
                      report.loanCapacity.overdueLoanCount > 0
                        ? 'text-red-700 dark:text-red-400'
                        : ''
                    }
                  >
                    {report.loanCapacity.overdueLoanCount} overdue
                  </span>
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">Total Capital Pool</div>
                <div className="font-mono-num font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
                  {formatKes(report.loanCapacity.totalCapitalPoolKes)}
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
