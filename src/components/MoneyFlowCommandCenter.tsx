import { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, Search, TrendingUp } from 'lucide-react';
import type {
  ContributionRecord,
  GroupConfig,
  LedgerTransaction,
  PaymentRequestRecord,
  RepaymentRecord,
  TreasurerSubmissionRecord,
} from '../types/portal';
import { formatKes } from '../lib/accounting';
import {
  buildMoneyFlowReport,
  type MemberContributionRow,
  type MoneyFlowMemberInput,
  type MoneyFlowWeeklyPoint,
  type MoneyFlowWindow,
} from '../lib/moneyFlowAnalytics';

type PanelTab = 'cashflow' | 'allocation' | 'members';
type MemberFilter = 'all' | 'paid' | 'partial' | 'awaiting';

interface MoneyFlowCommandCenterProps {
  mode: 'treasurer' | 'chairperson';
  members: MoneyFlowMemberInput[];
  contributions: ContributionRecord[];
  transactions: LedgerTransaction[];
  repayments?: RepaymentRecord[];
  paymentRequests?: PaymentRequestRecord[];
  treasurerSubmissions?: TreasurerSubmissionRecord[];
  groupConfig: GroupConfig;
  manualMshwariHoldingsKes?: number;
  currentWeekMondayIso?: string;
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

function compactKes(value: number): string {
  if (Math.abs(value) >= 1000) {
    const k = value / 1000;
    return `${k % 1 === 0 ? k.toFixed(0) : k.toFixed(1)}k`;
  }
  return String(Math.round(value));
}

function CashFlowTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload: MoneyFlowWeeklyPoint }>;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const p = payload[0].payload;
  return (
    <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-lg p-3 shadow-md text-xs space-y-1.5 min-w-[220px]">
      <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
        Week of {p.weekStartIso}
      </div>
      <div className="space-y-1 pt-1 border-t border-[#DCE5DC] dark:border-[#2A3D30]">
        <div className="flex justify-between gap-4">
          <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Contributions</span>
          <span className="font-mono-num text-[#0E6B38] dark:text-[#6EE7A0]">
            +{formatKes(p.contributionsKes)}
          </span>
        </div>
        {p.repaymentsKes > 0 && (
          <div className="flex justify-between gap-4">
            <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Loan Repayments</span>
            <span className="font-mono-num text-[#0E6B38] dark:text-[#6EE7A0]">
              +{formatKes(p.repaymentsKes)}
            </span>
          </div>
        )}
        {p.penaltiesAndInterestKes > 0 && (
          <div className="flex justify-between gap-4">
            <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Penalties &amp; Interest</span>
            <span className="font-mono-num text-[#A56D0A] dark:text-[#FBBF24]">
              +{formatKes(p.penaltiesAndInterestKes)}
            </span>
          </div>
        )}
        {p.outflowKes > 0 && (
          <div className="flex justify-between gap-4">
            <span className="text-[#4B5E52] dark:text-[#9DB0A2]">Outflows (Loans/Exp)</span>
            <span className="font-mono-num text-red-700 dark:text-red-400">
              -{formatKes(p.outflowKes)}
            </span>
          </div>
        )}
      </div>
      <div className="flex justify-between gap-4 pt-1 border-t border-[#DCE5DC] dark:border-[#2A3D30] font-semibold">
        <span className="text-[#14231B] dark:text-[#EAF2EC]">Net Pool Position</span>
        <span className="font-mono-num text-[#14231B] dark:text-[#EAF2EC]">
          {formatKes(p.cumulativeNetKes)}
        </span>
      </div>
    </div>
  );
}

export function MoneyFlowCommandCenter({
  mode,
  members,
  contributions,
  transactions,
  repayments = [],
  paymentRequests = [],
  treasurerSubmissions = [],
  groupConfig,
  manualMshwariHoldingsKes = 0,
  currentWeekMondayIso,
}: MoneyFlowCommandCenterProps) {
  const isDark = useIsDarkMode();
  const [activeTab, setActiveTab] = useState<PanelTab>('cashflow');
  const [windowRange, setWindowRange] = useState<MoneyFlowWindow>('12w');
  const [memberFilter, setMemberFilter] = useState<MemberFilter>('all');
  const [memberSearch, setMemberSearch] = useState('');

  const report = useMemo(
    () =>
      buildMoneyFlowReport({
        members,
        contributions,
        transactions,
        repayments,
        paymentRequests,
        treasurerSubmissions,
        groupConfig,
        currentWeekMondayIso,
        windowRange,
      }),
    [
      contributions,
      currentWeekMondayIso,
      groupConfig,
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
        repayment: '#60A5FA',
        penalty: '#A78BFA',
        outflow: '#F87171',
        expense: '#FB923C',
        withdrawal: '#F472B6',
        line: '#EAF2EC',
      }
    : {
        grid: '#DCE5DC',
        tick: '#4B5E52',
        savings: '#0E6B38',
        growth: '#C88A14',
        repayment: '#2563EB',
        penalty: '#7C3AED',
        outflow: '#DC2626',
        expense: '#EA580C',
        withdrawal: '#DB2777',
        line: '#14231B',
      };

  const colorForKey = (key: string): string => {
    switch (key) {
      case 'savings':
        return palette.savings;
      case 'growth':
        return palette.growth;
      case 'repayment':
        return palette.repayment;
      case 'penalty':
        return palette.penalty;
      case 'loan_out':
        return palette.outflow;
      case 'expense':
        return palette.expense;
      default:
        return palette.withdrawal;
    }
  };

  const pieData = useMemo(
    () => report.inflowBreakdown.filter((i) => i.amountKes > 0),
    [report.inflowBreakdown]
  );

  const filteredMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    return report.memberRows.filter((row) => {
      if (memberFilter !== 'all' && row.currentWeekStatus !== memberFilter) return false;
      if (!q) return true;
      return (
        row.displayName.toLowerCase().includes(q) ||
        row.memberCode.toLowerCase().includes(q)
      );
    });
  }, [memberFilter, memberSearch, report.memberRows]);

  const maxMemberTotal = useMemo(
    () => Math.max(1, ...report.memberRows.map((r) => r.totalInflowKes)),
    [report.memberRows]
  );

  const mshwariGapKes = Math.round((manualMshwariHoldingsKes - report.netFlowKes) * 100) / 100;

  return (
    <section
      aria-label="Money Flow and Member Contributions"
      className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 sm:p-6 space-y-5"
    >
      {/* Header + Window Control */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h2 className="font-display text-base sm:text-lg font-bold text-[#14231B] dark:text-[#EAF2EC] flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
            Money Flow &amp; Member Contributions
          </h2>
          <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
            {mode === 'chairperson'
              ? 'Read-only oversight of how cooperative funds move in, split across pools, and leave — plus live member contribution progress.'
              : 'Live movement of verified inflows, fund splits, loan disbursements, and member contribution standing from the posted ledger.'}
          </p>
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
              className={`px-2.5 py-1.5 min-h-[36px] rounded-md text-xs font-semibold cursor-pointer ${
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

      {/* View Switcher */}
      <div className="flex flex-wrap items-center gap-5 border-b border-[#DCE5DC] dark:border-[#2A3D30]">
        {(
          [
            ['cashflow', 'Cash Flow'],
            ['allocation', 'Fund Allocation'],
            ['members', `Member Contributions (${report.memberRows.length})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setActiveTab(key)}
            className={`pb-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === key
                ? 'border-[#0E6B38] dark:border-[#6EE7A0] text-[#14231B] dark:text-[#EAF2EC]'
                : 'border-transparent text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#14231B] dark:hover:text-[#EAF2EC]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* CASH FLOW VIEW */}
      {activeTab === 'cashflow' && (
        <div className="space-y-5">
          {/* Inflow -> Split -> Outflow Flow Strip */}
          <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr_auto_1fr] items-center gap-3 py-3 border-b border-[#DCE5DC] dark:border-[#2A3D30]">
            <div>
              <div className="text-[11px] uppercase tracking-wide text-[#4B5E52] dark:text-[#9DB0A2] font-semibold">
                Total Inflows
              </div>
              <div className="font-mono-num text-xl font-bold text-[#0E6B38] dark:text-[#6EE7A0] mt-0.5">
                {formatKes(report.totalInflowKes)}
              </div>
              <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                Contrib {formatKes(report.totalContributionsKes)} · Repay{' '}
                {formatKes(report.totalLoanRepaymentsKes)}
              </div>
            </div>

            <ArrowRight className="hidden md:block w-4 h-4 text-[#4B5E52] dark:text-[#9DB0A2]" />

            <div>
              <div className="text-[11px] uppercase tracking-wide text-[#4B5E52] dark:text-[#9DB0A2] font-semibold">
                Allocated Pool Split
              </div>
              <div className="font-mono-num text-xl font-bold text-[#14231B] dark:text-[#EAF2EC] mt-0.5">
                {formatKes(report.totalSavingsKes + report.totalGrowthKes)}
              </div>
              <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                Savings {formatKes(report.totalSavingsKes)} · Growth{' '}
                {formatKes(report.totalGrowthKes)}
              </div>
            </div>

            <ArrowRight className="hidden md:block w-4 h-4 text-[#4B5E52] dark:text-[#9DB0A2]" />

            <div>
              <div className="text-[11px] uppercase tracking-wide text-[#4B5E52] dark:text-[#9DB0A2] font-semibold">
                Outflows &amp; Net Retained
              </div>
              <div className="font-mono-num text-xl font-bold text-[#A56D0A] dark:text-[#FBBF24] mt-0.5">
                {formatKes(report.netFlowKes)}
              </div>
              <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] mt-0.5">
                Disbursed &amp; Expenses: {formatKes(report.totalOutflowKes)}
              </div>
            </div>
          </div>

          {/* Weekly Movement Chart */}
          {!report.hasAnyActivity ? (
            <div className="py-10 px-6 text-center space-y-2 rounded-lg bg-[#FAFAF8] dark:bg-[#132018] border border-dashed border-[#DCE5DC] dark:border-[#2A3D30]">
              <div className="font-display text-sm font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                Waiting for first posted transactions
              </div>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] max-w-md mx-auto leading-relaxed">
                As soon as verified M-Pesa contributions, loan disbursements, or repayments are posted
                from <span className="font-mono-num font-semibold">{groupConfig.groupStartDate || '2027-01-04'}</span>,
                weekly cash inflows, outflows, and the cumulative cooperative pool line will plot here automatically.
              </p>
            </div>
          ) : (
            <div className="w-full h-[290px] sm:h-[310px]">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={report.weeklySeries}
                  margin={{ top: 10, right: 14, left: 0, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke={palette.grid} vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: palette.tick, fontSize: 11 }}
                    tickLine={false}
                    axisLine={{ stroke: palette.grid }}
                  />
                  <YAxis
                    yAxisId="flow"
                    tickFormatter={compactKes}
                    tick={{ fill: palette.tick, fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    width={46}
                  />
                  <YAxis
                    yAxisId="cum"
                    orientation="right"
                    tickFormatter={compactKes}
                    tick={{ fill: palette.tick, fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    width={48}
                  />
                  <Tooltip content={<CashFlowTooltip />} />
                  <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                  <Bar
                    yAxisId="flow"
                    dataKey="inflowKes"
                    name="Weekly Inflows"
                    fill={palette.savings}
                    radius={[4, 4, 0, 0]}
                    maxBarSize={30}
                  />
                  <Bar
                    yAxisId="flow"
                    dataKey="outflowKes"
                    name="Weekly Outflows"
                    fill={palette.outflow}
                    radius={[4, 4, 0, 0]}
                    maxBarSize={30}
                  />
                  <Line
                    yAxisId="cum"
                    type="monotone"
                    dataKey="cumulativeNetKes"
                    name="Net Cooperative Pool"
                    stroke={palette.line}
                    strokeWidth={2.25}
                    dot={{ r: 3, fill: palette.line }}
                    activeDot={{ r: 5 }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}

          {/* Live Payment Verification Pipeline */}
          <div className="pt-3 border-t border-[#DCE5DC] dark:border-[#2A3D30] space-y-2.5">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[#4B5E52] dark:text-[#9DB0A2]">
              Live Payment Verification Pipeline
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
              <div>
                <div className="text-[#4B5E52] dark:text-[#9DB0A2]">1. Open Pay Requests</div>
                <div className="font-mono-num font-bold text-sm text-[#14231B] dark:text-[#EAF2EC] mt-0.5">
                  {report.pipeline.openPayRequestsCount} · {formatKes(report.pipeline.openPayRequestsKes)}
                </div>
              </div>
              <div>
                <div className="text-[#4B5E52] dark:text-[#9DB0A2]">2. Treasurer SMS Queue</div>
                <div className="font-mono-num font-bold text-sm text-[#A56D0A] dark:text-[#FBBF24] mt-0.5">
                  {report.pipeline.treasurerQueueCount} · {formatKes(report.pipeline.treasurerQueueKes)}
                </div>
              </div>
              <div>
                <div className="text-[#4B5E52] dark:text-[#9DB0A2]">3. Verified &amp; Posted</div>
                <div className="font-mono-num font-bold text-sm text-[#0E6B38] dark:text-[#6EE7A0] mt-0.5">
                  {report.pipeline.verifiedSubmissionsCount} · {formatKes(report.pipeline.verifiedSubmissionsKes)}
                </div>
              </div>
              <div>
                <div className="text-[#4B5E52] dark:text-[#9DB0A2]">4. Blocked / Rejected</div>
                <div className="font-mono-num font-bold text-sm text-red-700 dark:text-red-400 mt-0.5">
                  {report.pipeline.blockedOrRejectedCount} · {formatKes(report.pipeline.blockedOrRejectedKes)}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* FUND ALLOCATION VIEW */}
      {activeTab === 'allocation' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            <div className="lg:col-span-5">
              {pieData.length === 0 ? (
                <div className="h-[230px] flex items-center justify-center text-xs text-[#4B5E52] dark:text-[#9DB0A2] rounded-lg border border-dashed border-[#DCE5DC] dark:border-[#2A3D30]">
                  No inflows posted in this window yet.
                </div>
              ) : (
                <div className="w-full h-[240px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={pieData}
                        dataKey="amountKes"
                        nameKey="label"
                        innerRadius={62}
                        outerRadius={92}
                        paddingAngle={2}
                        stroke="none"
                      >
                        {pieData.map((item) => (
                          <Cell key={item.key} fill={colorForKey(item.colorKey)} />
                        ))}
                      </Pie>
                      <Tooltip
                        formatter={(val) => formatKes(Number(val) || 0)}
                        contentStyle={{
                          borderRadius: '8px',
                          border: isDark ? '1px solid #2A3D30' : '1px solid #DCE5DC',
                          backgroundColor: isDark ? '#18271D' : '#FFFFFF',
                          fontSize: '12px',
                        }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="lg:col-span-7 space-y-5">
              <div className="space-y-2.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[#4B5E52] dark:text-[#9DB0A2]">
                  Where Money Came From ({formatKes(report.totalInflowKes)})
                </div>
                <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                  {report.inflowBreakdown.map((item) => (
                    <div key={item.key} className="py-2 space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-2 text-[#14231B] dark:text-[#EAF2EC] font-medium">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: colorForKey(item.colorKey) }}
                          />
                          {item.label}
                        </span>
                        <span className="font-mono-num text-[#14231B] dark:text-[#EAF2EC]">
                          {formatKes(item.amountKes)}{' '}
                          <span className="text-[#4B5E52] dark:text-[#9DB0A2]">
                            ({item.percent.toFixed(1)}%)
                          </span>
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-[#F3F6F3] dark:bg-[#132018] overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${Math.min(100, item.percent)}%`,
                            backgroundColor: colorForKey(item.colorKey),
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-[#4B5E52] dark:text-[#9DB0A2]">
                  Where Money Went ({formatKes(report.totalOutflowKes)})
                </div>
                <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                  {report.outflowBreakdown.map((item) => (
                    <div key={item.key} className="py-1.5 flex items-center justify-between text-xs">
                      <span className="flex items-center gap-2 text-[#4B5E52] dark:text-[#9DB0A2]">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: colorForKey(item.colorKey) }}
                        />
                        {item.label}
                      </span>
                      <span className="font-mono-num font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                        {formatKes(item.amountKes)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Ledger vs M-Shwari Reconciliation Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-[#DCE5DC] dark:border-[#2A3D30] text-xs">
            <div>
              <div className="text-[#4B5E52] dark:text-[#9DB0A2]">Ledger Net Retained (Window)</div>
              <div className="font-mono-num text-base font-bold text-[#14231B] dark:text-[#EAF2EC] mt-0.5">
                {formatKes(report.netFlowKes)}
              </div>
            </div>
            <div>
              <div className="text-[#4B5E52] dark:text-[#9DB0A2]">M-Shwari Holding (Manual Record)</div>
              <div className="font-mono-num text-base font-bold text-[#14231B] dark:text-[#EAF2EC] mt-0.5">
                {formatKes(manualMshwariHoldingsKes)}
              </div>
            </div>
            <div>
              <div className="text-[#4B5E52] dark:text-[#9DB0A2]">Manual Holding Variance</div>
              <div
                className={`font-mono-num text-base font-bold mt-0.5 ${
                  Math.abs(mshwariGapKes) < 1
                    ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                    : 'text-[#A56D0A] dark:text-[#FBBF24]'
                }`}
              >
                {mshwariGapKes >= 0 ? '+' : ''}
                {formatKes(mshwariGapKes)}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MEMBER CONTRIBUTIONS VIEW */}
      {activeTab === 'members' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pb-3 border-b border-[#DCE5DC] dark:border-[#2A3D30] text-xs">
            <div>
              <div className="text-[#4B5E52] dark:text-[#9DB0A2]">Paid This Week</div>
              <div className="font-mono-num text-lg font-bold text-[#0E6B38] dark:text-[#6EE7A0] mt-0.5">
                {report.paidThisWeekCount} / {report.memberRows.length}
              </div>
              <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                Target {formatKes(report.weeklyTargetKes)}/wk
              </div>
            </div>
            <div>
              <div className="text-[#4B5E52] dark:text-[#9DB0A2]">Awaiting / Partial</div>
              <div className="font-mono-num text-lg font-bold text-[#A56D0A] dark:text-[#FBBF24] mt-0.5">
                {report.awaitingThisWeekCount} / {report.partialThisWeekCount}
              </div>
              <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                Week of {report.currentWeekMondayIso}
              </div>
            </div>
            <div>
              <div className="text-[#4B5E52] dark:text-[#9DB0A2]">Avg. Lifetime / Member</div>
              <div className="font-mono-num text-lg font-bold text-[#14231B] dark:text-[#EAF2EC] mt-0.5">
                {formatKes(report.averageContributionPerMemberKes)}
              </div>
            </div>
            <div>
              <div className="text-[#4B5E52] dark:text-[#9DB0A2]">Top Contributor</div>
              <div className="font-semibold text-sm text-[#14231B] dark:text-[#EAF2EC] mt-1 truncate">
                {report.topContributor ? report.topContributor.displayName : 'No contributions yet'}
              </div>
              {report.topContributor && (
                <div className="font-mono-num text-[11px] text-[#0E6B38] dark:text-[#6EE7A0]">
                  {formatKes(report.topContributor.totalInflowKes)}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-[#F3F6F3] dark:bg-[#132018] rounded-lg">
              {(
                [
                  ['all', 'All'],
                  ['paid', `Paid (${report.paidThisWeekCount})`],
                  ['partial', `Partial (${report.partialThisWeekCount})`],
                  ['awaiting', `Awaiting (${report.awaitingThisWeekCount})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setMemberFilter(key)}
                  className={`px-2.5 py-1.5 min-h-[34px] rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap ${
                    memberFilter === key
                      ? 'bg-white dark:bg-[#1E3125] text-[#14231B] dark:text-[#EAF2EC] shadow-xs'
                      : 'text-[#4B5E52] dark:text-[#9DB0A2]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-56">
              <Search className="w-3.5 h-3.5 text-[#4B5E52] dark:text-[#9DB0A2] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
                placeholder="Search member name or code"
                className="w-full pl-8 pr-3 py-1.5 min-h-[36px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-xs text-[#14231B] dark:text-[#EAF2EC]"
              />
            </div>
          </div>

          {filteredMembers.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
              No matching approved members found.
            </div>
          ) : (
            <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
              {filteredMembers.map((row: MemberContributionRow, idx) => {
                const savPct = Math.min(100, (row.savingsKes / maxMemberTotal) * 100);
                const groPct = Math.min(100 - savPct, (row.growthKes / maxMemberTotal) * 100);
                const finePct = Math.min(
                  100 - savPct - groPct,
                  (row.finesAndRepaymentsKes / maxMemberTotal) * 100
                );
                const dotClass =
                  row.currentWeekStatus === 'paid'
                    ? 'bg-[#0E6B38] dark:bg-[#6EE7A0]'
                    : row.currentWeekStatus === 'partial'
                      ? 'bg-[#C88A14] dark:bg-[#FBBF24]'
                      : 'bg-[#94A3B8] dark:bg-[#4B5E52]';
                const statusLabel =
                  row.currentWeekStatus === 'paid'
                    ? 'Paid this week'
                    : row.currentWeekStatus === 'partial'
                      ? `Partial (${formatKes(row.currentWeekPaidKes)})`
                      : 'Awaiting';

                return (
                  <div key={row.uid} className="py-3 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono-num text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] w-5 shrink-0">
                          {idx + 1}.
                        </span>
                        <span className={`w-2 h-2 rounded-full shrink-0 ${dotClass}`} />
                        <span className="font-semibold text-[#14231B] dark:text-[#EAF2EC] truncate">
                          {row.displayName}
                        </span>
                        <span className="font-mono-num text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] hidden sm:inline">
                          {row.memberCode}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                          {statusLabel}
                        </span>
                        <span className="font-mono-num font-bold text-[#14231B] dark:text-[#EAF2EC]">
                          {formatKes(row.totalInflowKes)}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 pl-7">
                      <div className="flex-1 h-2 rounded-full bg-[#F3F6F3] dark:bg-[#132018] overflow-hidden flex">
                        {savPct > 0 && (
                          <div
                            className="h-full"
                            style={{ width: `${savPct}%`, backgroundColor: palette.savings }}
                            title={`Savings: ${formatKes(row.savingsKes)}`}
                          />
                        )}
                        {groPct > 0 && (
                          <div
                            className="h-full"
                            style={{ width: `${groPct}%`, backgroundColor: palette.growth }}
                            title={`Growth: ${formatKes(row.growthKes)}`}
                          />
                        )}
                        {finePct > 0 && (
                          <div
                            className="h-full"
                            style={{ width: `${finePct}%`, backgroundColor: palette.repayment }}
                            title={`Repayments/Fines: ${formatKes(row.finesAndRepaymentsKes)}`}
                          />
                        )}
                      </div>
                      <span className="font-mono-num text-[11px] text-[#4B5E52] dark:text-[#9DB0A2] w-12 text-right shrink-0">
                        {row.sharePercent.toFixed(1)}%
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 pl-7 text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                      <span>Savings {formatKes(row.savingsKes)}</span>
                      <span>· Growth {formatKes(row.growthKes)}</span>
                      <span>· {row.weeksContributed} wk(s)</span>
                      {row.lastDate && <span>· Last {row.lastDate}</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-4 pt-2 text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
            <span className="flex items-center gap-1.5">
              <span
                className="w-2.5 h-2.5 rounded-full"
                style={{ backgroundColor: palette.savings }}
              />
              Individual Savings ({groupConfig.savingsPercentage}%)
            </span>
            <span className="flex items-center gap-1.5">
              <span
                className="w-2.5 h-2.5 rounded-full"
                style={{ backgroundColor: palette.growth }}
              />
              Group Growth ({groupConfig.growthPercentage}%)
            </span>
            <span className="flex items-center gap-1.5">
              <span
                className="w-2.5 h-2.5 rounded-full"
                style={{ backgroundColor: palette.repayment }}
              />
              Loan Repayments &amp; Fines
            </span>
          </div>
        </div>
      )}
    </section>
  );
}
