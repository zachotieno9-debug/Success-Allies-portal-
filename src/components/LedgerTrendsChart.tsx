import { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3 } from 'lucide-react';
import type {
  AttendanceCheckInRecord,
  ContributionRecord,
  LedgerTransaction,
} from '../types/portal';
import { formatKes } from '../lib/accounting';
import {
  buildWeeklyCooperativeTrends,
  type TrendWindow,
  type WeeklyCooperativeTrendPoint,
} from '../lib/ledgerTrends';

type ChartViewMode = 'combined' | 'cumulative' | 'attendance';

interface LedgerTrendsChartProps {
  contributions: ContributionRecord[];
  transactions: LedgerTransaction[];
  attendanceRecords: AttendanceCheckInRecord[];
  approvedMemberCount: number;
  groupStartDate: string;
}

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

function CustomTrendTooltip({
  active,
  payload,
  mode,
}: {
  active?: boolean;
  payload?: Array<{ payload: WeeklyCooperativeTrendPoint }>;
  mode: ChartViewMode;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0].payload;

  return (
    <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg p-3 shadow-md text-xs space-y-1.5 min-w-[210px]">
      <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
        Week of {point.weekStartIso}
      </div>
      {mode !== 'attendance' && (
        <div className="space-y-1 pt-1 border-t border-[#DCE5DC] dark:border-[#2A3D30]">
          <div className="flex items-center justify-between gap-4">
            <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Savings (75%)</span>
            <span className="font-mono-num font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
              {formatKes(point.savingsKes)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Group Growth (25%)</span>
            <span className="font-mono-num font-semibold text-[#A56D0A] dark:text-[#FBBF24]">
              {formatKes(point.growthKes)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Week Total</span>
            <span className="font-mono-num font-bold text-[#14231B] dark:text-[#EAF2EC]">
              {formatKes(point.totalContributionKes)}
            </span>
          </div>
          {mode === 'cumulative' && (
            <div className="flex items-center justify-between gap-4">
              <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Cumulative Pool</span>
              <span className="font-mono-num font-bold text-[#14231B] dark:text-[#EAF2EC]">
                {formatKes(point.cumulativeTotalKes)}
              </span>
            </div>
          )}
        </div>
      )}
      <div className="space-y-1 pt-1 border-t border-[#DCE5DC] dark:border-[#2A3D30]">
        <div className="flex items-center justify-between gap-4">
          <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Present / Late</span>
          <span className="font-mono-num text-[#14231B] dark:text-[#EAF2EC]">
            {point.presentCount} / {point.lateCount}
          </span>
        </div>
        {mode === 'attendance' && (
          <div className="flex items-center justify-between gap-4">
            <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Apology / Absent</span>
            <span className="font-mono-num text-[#14231B] dark:text-[#EAF2EC]">
              {point.apologyCount} / {point.absentCount}
            </span>
          </div>
        )}
        <div className="flex items-center justify-between gap-4">
          <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Attendance Rate</span>
          <span className="font-mono-num font-semibold text-[#14231B] dark:text-[#EAF2EC]">
            {point.attendanceRatePercent !== null ? `${point.attendanceRatePercent}%` : 'No roll call'}
          </span>
        </div>
      </div>
    </div>
  );
}

export function LedgerTrendsChart({
  contributions,
  transactions,
  attendanceRecords,
  approvedMemberCount,
  groupStartDate,
}: LedgerTrendsChartProps) {
  const isDark = useIsDarkMode();
  const [viewMode, setViewMode] = useState<ChartViewMode>('combined');
  const [windowRange, setWindowRange] = useState<TrendWindow>('12w');

  const data = useMemo(
    () =>
      buildWeeklyCooperativeTrends({
        contributions,
        transactions,
        attendanceRecords,
        approvedMemberCount,
        windowRange,
      }),
    [approvedMemberCount, attendanceRecords, contributions, transactions, windowRange]
  );

  const metrics = useMemo(() => {
    const periodTotalKes = data.reduce((s, p) => s + p.totalContributionKes, 0);
    const cumulativeKes = data.length > 0 ? data[data.length - 1].cumulativeTotalKes : 0;
    const ratePoints = data.filter((p) => p.attendanceRatePercent !== null);
    const avgAttendancePct =
      ratePoints.length > 0
        ? Math.round(
            ratePoints.reduce((s, p) => s + (p.attendanceRatePercent || 0), 0) /
              ratePoints.length
          )
        : null;
    const peakWeek = data.reduce<WeeklyCooperativeTrendPoint | null>(
      (best, cur) =>
        !best || cur.totalContributionKes > best.totalContributionKes ? cur : best,
      null
    );
    return {
      periodTotalKes,
      cumulativeKes,
      avgAttendancePct,
      peakWeek,
    };
  }, [data]);

  const colors = isDark
    ? {
        grid: '#2A3D30',
        tick: '#9DB0A2',
        savings: '#34D399',
        growth: '#FBBF24',
        line: '#EAF2EC',
        present: '#34D399',
        late: '#FBBF24',
        absent: '#F87171',
      }
    : {
        grid: '#DCE5DC',
        tick: '#4B5E52',
        savings: '#0E6B38',
        growth: '#C88A14',
        line: '#14231B',
        present: '#0E6B38',
        late: '#C88A14',
        absent: '#DC2626',
      };

  return (
    <section
      aria-label="Weekly cooperative savings and attendance trends"
      className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-5"
    >
      {/* Header + Controls */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC] flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
            Weekly Savings Growth &amp; Attendance Trends
          </h2>
          <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
            Live posted contributions split (75% savings / 25% growth) paired with weekly meeting attendance.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-[#F3F6F3] dark:bg-[#132018] rounded-lg">
            {(
              [
                ['combined', 'Savings & Attendance'],
                ['cumulative', 'Cumulative Growth'],
                ['attendance', 'Attendance'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setViewMode(key)}
                className={`px-2.5 py-1.5 min-h-[36px] rounded-md text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  viewMode === key
                    ? 'bg-white dark:bg-[#1E3125] text-[#14231B] dark:text-[#EAF2EC] shadow-xs'
                    : 'text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#14231B] dark:hover:text-[#EAF2EC]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 p-1 bg-[#F3F6F3] dark:bg-[#132018] rounded-lg">
            {(
              [
                ['8w', '8W'],
                ['12w', '12W'],
                ['all', 'All'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setWindowRange(key)}
                className={`px-2.5 py-1.5 min-h-[36px] rounded-md text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  windowRange === key
                    ? 'bg-white dark:bg-[#1E3125] text-[#14231B] dark:text-[#EAF2EC] shadow-xs'
                    : 'text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#14231B] dark:hover:text-[#EAF2EC]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Compact Metric Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 py-3 border-y border-[#DCE5DC] dark:border-[#2A3D30]">
        <div>
          <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">Period Contributions</div>
          <div className="font-mono-num text-lg font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
            {formatKes(metrics.periodTotalKes)}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">Cumulative Cooperative Pool</div>
          <div className="font-mono-num text-lg font-bold text-[#14231B] dark:text-[#EAF2EC]">
            {formatKes(metrics.cumulativeKes)}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">Avg. Attendance Rate</div>
          <div className="font-mono-num text-lg font-bold text-[#14231B] dark:text-[#EAF2EC]">
            {metrics.avgAttendancePct !== null ? `${metrics.avgAttendancePct}%` : '—'}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">Peak Weekly Inflow</div>
          <div className="font-mono-num text-lg font-bold text-[#A56D0A] dark:text-[#FBBF24]">
            {metrics.peakWeek && metrics.peakWeek.totalContributionKes > 0
              ? formatKes(metrics.peakWeek.totalContributionKes)
              : 'KSh 0'}
          </div>
          {metrics.peakWeek && metrics.peakWeek.totalContributionKes > 0 && (
            <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
              Week of {metrics.peakWeek.label}
            </div>
          )}
        </div>
      </div>

      {/* Chart Area or Honest Empty State */}
      {data.length === 0 ? (
        <div className="py-12 px-6 text-center space-y-2 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-dashed border-[#DCE5DC] dark:border-[#2A3D30]">
          <div className="font-display text-sm font-semibold text-[#14231B] dark:text-[#EAF2EC]">
            No weekly trend data posted yet
          </div>
          <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] max-w-md mx-auto leading-relaxed">
            Weekly savings bars and member attendance lines will automatically plot here as soon as
            verified contributions and Monday roll calls are recorded from the inaugural launch date{' '}
            <span className="font-mono-num font-semibold text-[#14231B] dark:text-[#EAF2EC]">
              {groupStartDate || '2027-01-04'}
            </span>
            .
          </p>
        </div>
      ) : (
        <div className="w-full h-[300px] sm:h-[320px]">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} margin={{ top: 10, right: 16, left: 0, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={colors.grid} vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fill: colors.tick, fontSize: 11 }}
                tickLine={false}
                axisLine={{ stroke: colors.grid }}
              />
              {viewMode === 'combined' && (
                <>
                  <YAxis
                    yAxisId="kes"
                    tickFormatter={formatCompactKes}
                    tick={{ fill: colors.tick, fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    width={48}
                  />
                  <YAxis
                    yAxisId="pct"
                    orientation="right"
                    domain={[0, 100]}
                    tickFormatter={(v) => `${v}%`}
                    tick={{ fill: colors.tick, fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    width={42}
                  />
                  <Tooltip content={<CustomTrendTooltip mode="combined" />} />
                  <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                  <Bar
                    yAxisId="kes"
                    dataKey="savingsKes"
                    name="Savings (75%)"
                    stackId="contrib"
                    fill={colors.savings}
                    radius={[0, 0, 0, 0]}
                    maxBarSize={36}
                  />
                  <Bar
                    yAxisId="kes"
                    dataKey="growthKes"
                    name="Group Growth (25%)"
                    stackId="contrib"
                    fill={colors.growth}
                    radius={[4, 4, 0, 0]}
                    maxBarSize={36}
                  />
                  <Line
                    yAxisId="pct"
                    type="monotone"
                    dataKey="attendanceRatePercent"
                    name="Attendance %"
                    stroke={colors.line}
                    strokeWidth={2.5}
                    dot={{ r: 3.5, fill: colors.line }}
                    activeDot={{ r: 5 }}
                    connectNulls
                  />
                </>
              )}

              {viewMode === 'cumulative' && (
                <>
                  <YAxis
                    yAxisId="weekly"
                    tickFormatter={formatCompactKes}
                    tick={{ fill: colors.tick, fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    width={48}
                  />
                  <YAxis
                    yAxisId="cum"
                    orientation="right"
                    tickFormatter={formatCompactKes}
                    tick={{ fill: colors.tick, fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    width={52}
                  />
                  <Tooltip content={<CustomTrendTooltip mode="cumulative" />} />
                  <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                  <Bar
                    yAxisId="weekly"
                    dataKey="totalContributionKes"
                    name="Weekly Contributions"
                    fill={colors.savings}
                    radius={[4, 4, 0, 0]}
                    maxBarSize={36}
                  />
                  <Line
                    yAxisId="cum"
                    type="monotone"
                    dataKey="cumulativeTotalKes"
                    name="Cumulative Cooperative Pool"
                    stroke={colors.growth}
                    strokeWidth={2.5}
                    dot={{ r: 3.5, fill: colors.growth }}
                    activeDot={{ r: 5 }}
                  />
                </>
              )}

              {viewMode === 'attendance' && (
                <>
                  <YAxis
                    yAxisId="count"
                    allowDecimals={false}
                    tick={{ fill: colors.tick, fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    width={36}
                  />
                  <YAxis
                    yAxisId="pct"
                    orientation="right"
                    domain={[0, 100]}
                    tickFormatter={(v) => `${v}%`}
                    tick={{ fill: colors.tick, fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    width={42}
                  />
                  <Tooltip content={<CustomTrendTooltip mode="attendance" />} />
                  <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                  <Bar
                    yAxisId="count"
                    dataKey="presentCount"
                    name="Present"
                    stackId="att"
                    fill={colors.present}
                    maxBarSize={36}
                  />
                  <Bar
                    yAxisId="count"
                    dataKey="lateCount"
                    name="Late"
                    stackId="att"
                    fill={colors.late}
                    maxBarSize={36}
                  />
                  <Bar
                    yAxisId="count"
                    dataKey="absentCount"
                    name="Absent"
                    stackId="att"
                    fill={colors.absent}
                    radius={[4, 4, 0, 0]}
                    maxBarSize={36}
                  />
                  <Line
                    yAxisId="pct"
                    type="monotone"
                    dataKey="attendanceRatePercent"
                    name="Attendance %"
                    stroke={colors.line}
                    strokeWidth={2.5}
                    dot={{ r: 3.5, fill: colors.line }}
                    activeDot={{ r: 5 }}
                    connectNulls
                  />
                </>
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}
