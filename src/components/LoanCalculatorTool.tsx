import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  Check,
  Copy,
  Download,
  Printer,
  RotateCcw,
  Share2,
} from 'lucide-react';
import type { GroupConfig, RepaymentFrequency } from '../types/portal';
import {
  formatKes,
  getWhatsAppShareUrl,
  normalizeEffectiveGroupConfig,
  REPAYMENT_FREQUENCIES,
} from '../lib/accounting';
import {
  AMORTIZATION_METHODS,
  buildAmortizationCsv,
  buildAmortizationSummaryText,
  calculateAmortizationSchedule,
  compareRepaymentMethods,
  type AmortizationMethod,
  type AmortizationRow,
  type CalculatorMode,
} from '../lib/loanCalculator';

interface LoanCalculatorToolProps {
  groupConfig: GroupConfig;
  memberSavingsKes?: number;
  defaultStartDate: string;
  onOpenLoansTab?: () => void;
}

const PRESET_AMOUNTS = [5000, 10000, 25000, 50000];
const PRESET_TERMS = [3, 6, 12, 18, 24];

function AmortizationChart({
  rows,
  principalKes,
}: {
  rows: AmortizationRow[];
  principalKes: number;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  // Sample down to at most 24 bars for clear mobile & desktop spacing
  const displayRows = useMemo(() => {
    if (rows.length <= 24) return rows;
    const step = Math.ceil(rows.length / 24);
    return rows.filter((_, i) => i % step === 0 || i === rows.length - 1);
  }, [rows]);

  if (displayRows.length === 0) return null;

  const maxPayment = Math.max(
    1,
    ...displayRows.map((r) => r.principalPaidKes + r.interestKes)
  );
  const maxBalance = Math.max(1, principalKes, displayRows[0].beginningBalanceKes);

  const width = 680;
  const height = 220;
  const padTop = 18;
  const padBottom = 30;
  const padLeft = 10;
  const padRight = 10;
  const innerW = width - padLeft - padRight;
  const innerH = height - padTop - padBottom;
  const slotW = innerW / displayRows.length;
  const barW = Math.max(4, Math.min(26, slotW * 0.68));

  const balancePoints = displayRows
    .map((r, i) => {
      const cx = padLeft + i * slotW + slotW / 2;
      const cy = padTop + innerH - (r.endingBalanceKes / maxBalance) * innerH;
      return `${cx.toFixed(1)},${cy.toFixed(1)}`;
    })
    .join(' ');

  const activeRow = hoveredIdx !== null ? displayRows[hoveredIdx] : displayRows[0];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#0E6B38] dark:bg-[#4ADE80]" />
            Principal
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#C88A14] dark:bg-[#FBBF24]" />
            Interest
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3.5 h-0.5 bg-[#14231B] dark:bg-[#EAF2EC]" />
            Remaining Balance
          </span>
        </div>
        <div className="font-mono-num text-[#14231B] dark:text-[#EAF2EC]">
          {activeRow.label} ({activeRow.dateIso}) · Prin {formatKes(activeRow.principalPaidKes)} · Int{' '}
          {formatKes(activeRow.interestKes)} · Bal {formatKes(activeRow.endingBalanceKes)}
        </div>
      </div>

      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="Principal and interest breakdown chart with remaining balance curve"
          className="w-full h-auto min-w-[320px] max-h-[250px]"
          onMouseLeave={() => setHoveredIdx(null)}
        >
          {/* Baseline & horizontal guide lines */}
          {[0, 0.5, 1].map((t) => {
            const y = padTop + innerH * (1 - t);
            return (
              <line
                key={t}
                x1={padLeft}
                x2={width - padRight}
                y1={y}
                y2={y}
                className="stroke-[#DCE5DC] dark:stroke-[#2A3D30]"
                strokeWidth="1"
              />
            );
          })}

          {displayRows.map((r, i) => {
            const x = padLeft + i * slotW + (slotW - barW) / 2;
            const prinH = (r.principalPaidKes / maxPayment) * innerH;
            const intH = (r.interestKes / maxPayment) * innerH;
            const prinY = padTop + innerH - prinH;
            const intY = prinY - intH;
            const isHovered = hoveredIdx === i;
            const showLabel =
              displayRows.length <= 12 ||
              i === 0 ||
              i === displayRows.length - 1 ||
              i % Math.ceil(displayRows.length / 8) === 0;

            return (
              <g
                key={r.period}
                onMouseEnter={() => setHoveredIdx(i)}
                className="cursor-pointer"
              >
                <title>
                  {`${r.label} (${r.dateIso}): Principal ${formatKes(r.principalPaidKes)}, Interest ${formatKes(r.interestKes)}, Remaining ${formatKes(r.endingBalanceKes)}`}
                </title>
                <rect
                  x={padLeft + i * slotW}
                  y={padTop}
                  width={slotW}
                  height={innerH}
                  fill="transparent"
                />
                <rect
                  x={x}
                  y={prinY}
                  width={barW}
                  height={Math.max(1, prinH)}
                  rx={2}
                  className={
                    isHovered
                      ? 'fill-[#0B572D] dark:fill-[#6EE7A0]'
                      : 'fill-[#0E6B38] dark:fill-[#34D399]'
                  }
                />
                {r.interestKes > 0 && (
                  <rect
                    x={x}
                    y={intY}
                    width={barW}
                    height={Math.max(1, intH)}
                    rx={2}
                    className={
                      isHovered
                        ? 'fill-[#A56D0A] dark:fill-[#FDE047]'
                        : 'fill-[#C88A14] dark:fill-[#FBBF24]'
                    }
                  />
                )}
                {showLabel && (
                  <text
                    x={padLeft + i * slotW + slotW / 2}
                    y={height - 8}
                    textAnchor="middle"
                    className="fill-[#4B5E52] dark:fill-[#9DB0A2] text-[10px]"
                  >
                    {r.period}
                  </text>
                )}
              </g>
            );
          })}

          {/* Remaining balance line */}
          <polyline
            fill="none"
            strokeWidth="2"
            points={balancePoints}
            className="stroke-[#14231B] dark:stroke-[#EAF2EC] pointer-events-none"
          />
        </svg>
      </div>
    </div>
  );
}

export function LoanCalculatorTool({
  groupConfig,
  memberSavingsKes = 0,
  defaultStartDate,
  onOpenLoansTab,
}: LoanCalculatorToolProps) {
  const effectiveConfig = useMemo(
    () => normalizeEffectiveGroupConfig(groupConfig),
    [groupConfig]
  );
  const defaultRate = effectiveConfig.loanInterestRatePercent || 3;
  const multiplier = effectiveConfig.provisionalLoanSavingsMultiplier || 1;
  const savingsBasedLimit = Math.round(Math.max(0, memberSavingsKes) * multiplier);

  const [principalInput, setPrincipalInput] = useState<string>(
    savingsBasedLimit >= 1000 ? String(savingsBasedLimit) : '10000'
  );
  const [rateInput, setRateInput] = useState<string>(String(defaultRate));
  const [method, setMethod] = useState<AmortizationMethod>('simple_reducing');
  const [frequency, setFrequency] = useState<RepaymentFrequency>('monthly');
  const [mode, setMode] = useState<CalculatorMode>('by_term');
  const [termMonthsInput, setTermMonthsInput] = useState<string>('12');
  const [targetInstallmentInput, setTargetInstallmentInput] = useState<string>('1200');
  const [extraPaymentInput, setExtraPaymentInput] = useState<string>('0');
  const [startDateIso, setStartDateIso] = useState<string>(
    defaultStartDate >= effectiveConfig.groupStartDate
      ? defaultStartDate
      : effectiveConfig.groupStartDate
  );
  const [viewGranularity, setViewGranularity] = useState<'monthly' | 'all'>('monthly');
  const [periodSearch, setPeriodSearch] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const inputObj = useMemo(
    () => ({
      principalKes: Math.max(0, Number(principalInput) || 0),
      monthlyRatePercent: Math.max(0, Number(rateInput) || 0),
      method,
      frequency,
      mode,
      termMonths: Math.max(1, Math.min(60, Math.round(Number(termMonthsInput) || 12))),
      targetInstallmentKes: Math.max(0, Number(targetInstallmentInput) || 0),
      extraPaymentKes: Math.max(0, Number(extraPaymentInput) || 0),
      startDateIso,
    }),
    [
      extraPaymentInput,
      frequency,
      method,
      mode,
      principalInput,
      rateInput,
      startDateIso,
      targetInstallmentInput,
      termMonthsInput,
    ]
  );

  const result = useMemo(() => calculateAmortizationSchedule(inputObj), [inputObj]);

  const comparison = useMemo(
    () =>
      compareRepaymentMethods({
        principalKes: inputObj.principalKes,
        monthlyRatePercent: inputObj.monthlyRatePercent,
        frequency: inputObj.frequency,
        mode: inputObj.mode,
        termMonths: inputObj.termMonths,
        targetInstallmentKes: inputObj.targetInstallmentKes,
        extraPaymentKes: inputObj.extraPaymentKes,
        startDateIso: inputObj.startDateIso,
      }),
    [inputObj]
  );

  const tableRows = useMemo(() => {
    const source =
      frequency !== 'monthly' && viewGranularity === 'monthly'
        ? result.monthlySummary
        : result.rows;
    const q = periodSearch.trim().toLowerCase();
    if (!q) return source;
    return source.filter(
      (r) =>
        String(r.period).includes(q) ||
        r.label.toLowerCase().includes(q) ||
        r.dateIso.includes(q)
    );
  }, [frequency, periodSearch, result.monthlySummary, result.rows, viewGranularity]);

  const handleReset = () => {
    setPrincipalInput(savingsBasedLimit >= 1000 ? String(savingsBasedLimit) : '10000');
    setRateInput(String(defaultRate));
    setMethod('simple_reducing');
    setFrequency('monthly');
    setMode('by_term');
    setTermMonthsInput('12');
    setTargetInstallmentInput('1200');
    setExtraPaymentInput('0');
    setStartDateIso(
      defaultStartDate >= effectiveConfig.groupStartDate
        ? defaultStartDate
        : effectiveConfig.groupStartDate
    );
    setViewGranularity('monthly');
    setPeriodSearch('');
  };

  const handleDownloadCsv = () => {
    if (!result.valid) return;
    const csv = buildAmortizationCsv(result);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `success-allies-loan-schedule-${result.principalKes}kes-${result.totalPeriods}p.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleCopySummary = async () => {
    if (!result.valid) return;
    try {
      await navigator.clipboard.writeText(buildAmortizationSummaryText(result));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const principalSharePct =
    result.totalRepaymentKes > 0
      ? Math.round((result.totalPrincipalKes / result.totalRepaymentKes) * 100)
      : 100;
  const interestSharePct = Math.max(0, 100 - principalSharePct);
  const activeMethodMeta =
    AMORTIZATION_METHODS.find((m) => m.value === method) || AMORTIZATION_METHODS[0];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <h1 className="font-display text-2xl font-bold text-[#14231B] dark:text-[#EAF2EC] text-balance">
            Loan Amortization & Repayment Calculator
          </h1>
          <p className="text-sm text-[#4B5E52] dark:text-[#9DB0A2]">
            Estimate monthly interest, principal totals, and payoff dates before borrowing.
            Planning tool only — nothing is submitted or saved to the group ledger.
          </p>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#4B5E52] dark:text-[#9DB0A2] pt-0.5">
            <span>Default policy: {defaultRate}% / mo simple reducing balance</span>
            <span aria-hidden="true">·</span>
            <span>Launch date: {effectiveConfig.groupStartDate}</span>
            <span aria-hidden="true">·</span>
            <span>Loan eligibility: 12 mos</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 no-print">
          {onOpenLoansTab && (
            <button
              type="button"
              onClick={onOpenLoansTab}
              className="px-4 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] whitespace-nowrap shrink-0 cursor-pointer"
            >
              My Loans & Eligibility
            </button>
          )}
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] text-xs font-semibold text-[#4B5E52] dark:text-[#9DB0A2] hover:text-[#14231B] dark:hover:text-[#EAF2EC] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Defaults
          </button>
        </div>
      </div>

      {/* Main 2-column layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Controls Column */}
        <section
          aria-label="Calculator inputs"
          className="lg:col-span-4 bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-5"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC] flex items-center gap-2">
              <Calculator className="w-4 h-4 text-[#0E6B38] dark:text-[#6EE7A0]" />
              Loan Parameters
            </h2>
          </div>

          {/* Calculation Mode Segmented Toggle */}
          <div className="space-y-1.5">
            <span className="block text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC]">
              Calculate By
            </span>
            <div className="grid grid-cols-2 gap-1 p-1 bg-[#F3F6F3] dark:bg-[#132018] rounded-lg">
              <button
                type="button"
                onClick={() => setMode('by_term')}
                className={`px-3 py-2 min-h-[40px] rounded-md text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  mode === 'by_term'
                    ? 'bg-white dark:bg-[#1E3125] text-[#14231B] dark:text-[#EAF2EC] shadow-xs'
                    : 'text-[#4B5E52] dark:text-[#9DB0A2]'
                }`}
              >
                Repayment Term
              </button>
              <button
                type="button"
                onClick={() => setMode('by_installment')}
                className={`px-3 py-2 min-h-[40px] rounded-md text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  mode === 'by_installment'
                    ? 'bg-white dark:bg-[#1E3125] text-[#14231B] dark:text-[#EAF2EC] shadow-xs'
                    : 'text-[#4B5E52] dark:text-[#9DB0A2]'
                }`}
              >
                Fixed Payment
              </button>
            </div>
          </div>

          {/* Loan Principal */}
          <div className="space-y-1.5">
            <label
              htmlFor="calc-principal"
              className="block text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC]"
            >
              Loan Principal (KES)
            </label>
            <input
              id="calc-principal"
              type="number"
              min={0}
              step={100}
              value={principalInput}
              onChange={(e) => setPrincipalInput(e.target.value)}
              className="w-full px-3 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0E6B38]"
            />
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {savingsBasedLimit > 0 && (
                <button
                  type="button"
                  onClick={() => setPrincipalInput(String(savingsBasedLimit))}
                  className="px-2.5 py-1.5 rounded-md border border-[#0E6B38]/40 dark:border-[#6EE7A0]/40 text-[#0E6B38] dark:text-[#6EE7A0] text-[11px] font-semibold hover:bg-emerald-50 dark:hover:bg-emerald-950/30 whitespace-nowrap cursor-pointer"
                >
                  My {multiplier}x Savings ({formatKes(savingsBasedLimit)})
                </button>
              )}
              {PRESET_AMOUNTS.map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setPrincipalInput(String(amt))}
                  className="px-2.5 py-1.5 rounded-md border border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2] text-[11px] font-mono-num hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] whitespace-nowrap cursor-pointer"
                >
                  {(amt / 1000).toFixed(0)}k
                </button>
              ))}
            </div>
          </div>

          {/* Interest Rate & Start Date */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label
                htmlFor="calc-rate"
                className="block text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC]"
              >
                Rate (% / month)
              </label>
              <input
                id="calc-rate"
                type="number"
                min={0}
                max={30}
                step={0.25}
                value={rateInput}
                onChange={(e) => setRateInput(e.target.value)}
                className="w-full px-3 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0E6B38]"
              />
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="calc-start-date"
                className="block text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC]"
              >
                Start Date
              </label>
              <input
                id="calc-start-date"
                type="date"
                value={startDateIso}
                onChange={(e) => setStartDateIso(e.target.value)}
                className="w-full px-2.5 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0E6B38]"
              />
            </div>
          </div>

          {/* Term OR Target Payment */}
          {mode === 'by_term' ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label
                  htmlFor="calc-term"
                  className="font-semibold text-[#14231B] dark:text-[#EAF2EC]"
                >
                  Repayment Term (Months)
                </label>
                <span className="font-mono-num text-[#0E6B38] dark:text-[#6EE7A0] font-semibold">
                  {termMonthsInput || 1} mo
                </span>
              </div>
              <input
                id="calc-term"
                type="range"
                min={1}
                max={36}
                step={1}
                value={Math.min(36, Math.max(1, Number(termMonthsInput) || 12))}
                onChange={(e) => setTermMonthsInput(e.target.value)}
                className="w-full accent-[#0E6B38] cursor-pointer"
              />
              <div className="flex flex-wrap gap-1.5">
                {PRESET_TERMS.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTermMonthsInput(String(t))}
                    className={`px-2.5 py-1.5 rounded-md border text-[11px] font-mono-num cursor-pointer ${
                      Number(termMonthsInput) === t
                        ? 'border-[#0E6B38] bg-[#0E6B38] text-white'
                        : 'border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125]'
                    }`}
                  >
                    {t}m
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-1.5">
              <label
                htmlFor="calc-target-installment"
                className="block text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC]"
              >
                Target Payment Per{' '}
                {frequency === 'weekly' ? 'Week' : frequency === 'biweekly' ? '2 Weeks' : 'Month'}{' '}
                (KES)
              </label>
              <input
                id="calc-target-installment"
                type="number"
                min={0}
                step={100}
                value={targetInstallmentInput}
                onChange={(e) => setTargetInstallmentInput(e.target.value)}
                className="w-full px-3 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0E6B38]"
              />
              {result.minimumViablePaymentKes > 0 && (
                <p className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                  First-period interest is{' '}
                  <span className="font-mono-num font-semibold">
                    {formatKes(result.firstPeriodInterestKes)}
                  </span>
                  . Pay above{' '}
                  <span className="font-mono-num font-semibold">
                    {formatKes(result.minimumViablePaymentKes)}
                  </span>{' '}
                  to reduce principal.
                </p>
              )}
            </div>
          )}

          {/* Frequency */}
          <div className="space-y-1.5">
            <label
              htmlFor="calc-frequency"
              className="block text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC]"
            >
              Repayment Frequency
            </label>
            <select
              id="calc-frequency"
              value={frequency}
              onChange={(e) => setFrequency(e.target.value as RepaymentFrequency)}
              className="w-full px-3 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0E6B38]"
            >
              {REPAYMENT_FREQUENCIES.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>

          {/* Interest Calculation Method */}
          <div className="space-y-1.5">
            <label
              htmlFor="calc-method"
              className="block text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC]"
            >
              Interest Method
            </label>
            <select
              id="calc-method"
              value={method}
              onChange={(e) => setMethod(e.target.value as AmortizationMethod)}
              className="w-full px-3 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0E6B38]"
            >
              {AMORTIZATION_METHODS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
            <p className="text-[11px] leading-relaxed text-[#4B5E52] dark:text-[#9DB0A2]">
              {activeMethodMeta.description}
            </p>
          </div>

          {/* Optional Extra Payment */}
          <div className="space-y-1.5 pt-2 border-t border-[#DCE5DC] dark:border-[#2A3D30]">
            <label
              htmlFor="calc-extra"
              className="block text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC]"
            >
              Optional Extra Principal / Period (KES)
            </label>
            <input
              id="calc-extra"
              type="number"
              min={0}
              step={100}
              value={extraPaymentInput}
              onChange={(e) => setExtraPaymentInput(e.target.value)}
              className="w-full px-3 py-2.5 min-h-[44px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-[#14231B] dark:text-[#EAF2EC] font-mono-num text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0E6B38]"
            />
            {result.interestSavedWithExtraKes > 0 && (
              <p className="text-[11px] text-[#0E6B38] dark:text-[#6EE7A0] font-medium">
                Saves <span className="font-mono-num">{formatKes(result.interestSavedWithExtraKes)}</span>{' '}
                in interest
                {result.periodsSavedWithExtra > 0
                  ? ` and finishes ${result.periodsSavedWithExtra} period(s) sooner.`
                  : '.'}
              </p>
            )}
          </div>
        </section>

        {/* Results Column */}
        <div className="lg:col-span-8 space-y-6">
          {/* Warning / Validation Notice */}
          {result.warningMessage && (
            <div
              role="alert"
              className="flex items-start gap-3 p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-950 dark:text-amber-200"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#A56D0A] dark:text-[#FBBF24]" />
              <span>{result.warningMessage}</span>
            </div>
          )}

          {/* 4-Column KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4 space-y-1">
              <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                {method === 'simple_reducing' && mode === 'by_term'
                  ? `First ${frequency === 'monthly' ? 'Month' : 'Period'} Payment`
                  : `Payment / ${frequency === 'monthly' ? 'Month' : frequency === 'weekly' ? 'Week' : '2 Wks'}`}
              </div>
              <div className="font-mono-num text-xl font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
                {result.valid ? formatKes(result.basePeriodicPaymentKes) : '—'}
              </div>
              <div className="text-[11px] font-mono-num text-[#4B5E52] dark:text-[#9DB0A2]">
                {result.valid
                  ? `Avg ${formatKes(result.averagePeriodicPaymentKes)}`
                  : 'Adjust inputs'}
              </div>
            </div>

            <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4 space-y-1">
              <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">Total Principal</div>
              <div className="font-mono-num text-xl font-bold text-[#14231B] dark:text-[#EAF2EC]">
                {formatKes(result.totalPrincipalKes)}
              </div>
              <div className="text-[11px] font-mono-num text-[#4B5E52] dark:text-[#9DB0A2]">
                {principalSharePct}% of total repaid
              </div>
            </div>

            <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4 space-y-1">
              <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">Total Interest</div>
              <div className="font-mono-num text-xl font-bold text-[#A56D0A] dark:text-[#FBBF24]">
                {result.valid ? formatKes(result.totalInterestKes) : '—'}
              </div>
              <div className="text-[11px] font-mono-num text-[#4B5E52] dark:text-[#9DB0A2]">
                {result.valid
                  ? `${result.interestToPrincipalPercent}% of principal`
                  : `${result.effectiveAnnualRatePercent}% p.a. nominal`}
              </div>
            </div>

            <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4 space-y-1">
              <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">Total Repayment</div>
              <div className="font-mono-num text-xl font-bold text-[#14231B] dark:text-[#EAF2EC]">
                {result.valid ? formatKes(result.totalRepaymentKes) : '—'}
              </div>
              <div className="text-[11px] font-mono-num text-[#4B5E52] dark:text-[#9DB0A2]">
                {result.valid
                  ? `${result.totalPeriods} periods · ${result.payoffDateIso}`
                  : 'Est. payoff date'}
              </div>
            </div>
          </div>

          {/* Visual Breakdown + Method Comparison */}
          {result.valid && (
            <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-5">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                    Principal vs. Interest Breakdown
                  </h2>
                  <span className="font-mono-num text-[#4B5E52] dark:text-[#9DB0A2]">
                    {principalSharePct}% Principal · {interestSharePct}% Interest
                  </span>
                </div>
                <div className="w-full h-3 rounded-md overflow-hidden flex bg-[#F3F6F3] dark:bg-[#132018]">
                  <div
                    style={{ width: `${principalSharePct}%` }}
                    className="bg-[#0E6B38] dark:bg-[#34D399]"
                    aria-label={`Principal ${principalSharePct} percent`}
                  />
                  <div
                    style={{ width: `${interestSharePct}%` }}
                    className="bg-[#C88A14] dark:bg-[#FBBF24]"
                    aria-label={`Interest ${interestSharePct} percent`}
                  />
                </div>
              </div>

              <AmortizationChart
                rows={frequency !== 'monthly' ? result.monthlySummary : result.rows}
                principalKes={result.principalKes}
              />

              {/* Compact 3-Method Comparison Row */}
              <div className="pt-4 border-t border-[#DCE5DC] dark:border-[#2A3D30] space-y-2.5">
                <div className="text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                  Same Loan, Three Interest Methods (Total Interest Comparison)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {comparison.map((item) => {
                    const isSelected = item.method === method;
                    return (
                      <button
                        key={item.method}
                        type="button"
                        onClick={() => setMethod(item.method)}
                        className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                          isSelected
                            ? 'border-[#0E6B38] dark:border-[#6EE7A0] bg-[#F3F6F3] dark:bg-[#1E3125]'
                            : 'border-[#DCE5DC] dark:border-[#2A3D30] hover:bg-[#FAFAF8] dark:hover:bg-[#132018]'
                        }`}
                      >
                        <div className="text-[11px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2]">
                          {item.label}
                          {isSelected ? ' · Active' : ''}
                        </div>
                        <div className="font-mono-num text-sm font-bold text-[#14231B] dark:text-[#EAF2EC] mt-0.5">
                          {formatKes(item.totalInterestKes)}
                        </div>
                        <div className="text-[11px] font-mono-num text-[#4B5E52] dark:text-[#9DB0A2]">
                          Total: {formatKes(item.totalRepaymentKes)}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Repayment Schedule Table */}
          <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl overflow-hidden">
            <div className="p-5 flex flex-wrap items-center justify-between gap-3 border-b border-[#DCE5DC] dark:border-[#2A3D30]">
              <div>
                <h2 className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                  Repayment Schedule
                </h2>
                <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                  {result.valid
                    ? `${tableRows.length} row(s) shown · ${result.methodLabel}`
                    : 'Enter valid loan inputs to generate the full schedule.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 no-print">
                {frequency !== 'monthly' && (
                  <div className="flex items-center gap-1 p-1 bg-[#F3F6F3] dark:bg-[#132018] rounded-lg">
                    <button
                      type="button"
                      onClick={() => setViewGranularity('monthly')}
                      className={`px-2.5 py-1.5 rounded-md text-[11px] font-semibold cursor-pointer ${
                        viewGranularity === 'monthly'
                          ? 'bg-white dark:bg-[#1E3125] text-[#14231B] dark:text-[#EAF2EC]'
                          : 'text-[#4B5E52] dark:text-[#9DB0A2]'
                      }`}
                    >
                      Monthly
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewGranularity('all')}
                      className={`px-2.5 py-1.5 rounded-md text-[11px] font-semibold cursor-pointer ${
                        viewGranularity === 'all'
                          ? 'bg-white dark:bg-[#1E3125] text-[#14231B] dark:text-[#EAF2EC]'
                          : 'text-[#4B5E52] dark:text-[#9DB0A2]'
                      }`}
                    >
                      All {result.rows.length}
                    </button>
                  </div>
                )}

                <input
                  type="search"
                  value={periodSearch}
                  onChange={(e) => setPeriodSearch(e.target.value)}
                  placeholder="Filter date or #"
                  aria-label="Filter schedule by period or date"
                  className="px-3 py-2 min-h-[40px] w-36 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-xs text-[#14231B] dark:text-[#EAF2EC]"
                />

                <button
                  type="button"
                  disabled={!result.valid}
                  onClick={handleDownloadCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] text-white text-xs font-semibold hover:bg-[#0B572D] disabled:opacity-40 whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  CSV
                </button>

                <button
                  type="button"
                  disabled={!result.valid}
                  onClick={handleCopySummary}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] disabled:opacity-40 whitespace-nowrap cursor-pointer"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-[#0E6B38]" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>

                {result.valid && (
                  <a
                    href={getWhatsAppShareUrl(buildAmortizationSummaryText(result))}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-xs font-semibold text-[#A56D0A] dark:text-[#FBBF24] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] whitespace-nowrap"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    WhatsApp
                  </a>
                )}

                <button
                  type="button"
                  disabled={!result.valid}
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#1E3125] disabled:opacity-40 whitespace-nowrap cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print
                </button>
              </div>
            </div>

            {!result.valid || tableRows.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                {result.valid
                  ? 'No rows match your filter.'
                  : 'Adjust the loan principal, interest rate, or payment amount above to see your complete repayment schedule.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead className="bg-[#F3F6F3] dark:bg-[#132018] text-[#4B5E52] dark:text-[#9DB0A2]">
                    <tr>
                      <th className="py-2.5 px-3 text-left font-semibold whitespace-nowrap">Period</th>
                      <th className="py-2.5 px-3 text-left font-semibold whitespace-nowrap">Due Date</th>
                      <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">Opening Bal.</th>
                      <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">Principal</th>
                      <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">Interest</th>
                      {result.totalExtraKes > 0 && (
                        <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">Extra</th>
                      )}
                      <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">Total Pay</th>
                      <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">Closing Bal.</th>
                      <th className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">Cum. Interest</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
                    {tableRows.map((row) => (
                      <tr
                        key={`${row.label}-${row.dateIso}`}
                        className="hover:bg-[#FAFAF8] dark:hover:bg-[#132018]/70"
                      >
                        <td className="py-2.5 px-3 font-medium text-[#14231B] dark:text-[#EAF2EC] whitespace-nowrap">
                          {row.label}
                        </td>
                        <td className="py-2.5 px-3 font-mono-num text-[#4B5E52] dark:text-[#9DB0A2] whitespace-nowrap">
                          {row.dateIso}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num text-[#4B5E52] dark:text-[#9DB0A2] whitespace-nowrap">
                          {formatKes(row.beginningBalanceKes)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num font-medium text-[#0E6B38] dark:text-[#6EE7A0] whitespace-nowrap">
                          {formatKes(row.principalPaidKes)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num text-[#A56D0A] dark:text-[#FBBF24] whitespace-nowrap">
                          {formatKes(row.interestKes)}
                        </td>
                        {result.totalExtraKes > 0 && (
                          <td className="py-2.5 px-3 text-right font-mono-num text-[#0E6B38] dark:text-[#6EE7A0] whitespace-nowrap">
                            {row.extraPaymentKes > 0 ? formatKes(row.extraPaymentKes) : '—'}
                          </td>
                        )}
                        <td className="py-2.5 px-3 text-right font-mono-num font-semibold text-[#14231B] dark:text-[#EAF2EC] whitespace-nowrap">
                          {formatKes(row.totalPaymentKes)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num text-[#14231B] dark:text-[#EAF2EC] whitespace-nowrap">
                          {formatKes(row.endingBalanceKes)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num text-[#4B5E52] dark:text-[#9DB0A2] whitespace-nowrap">
                          {formatKes(row.cumulativeInterestKes)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-[#F3F6F3] dark:bg-[#132018] border-t border-[#DCE5DC] dark:border-[#2A3D30] font-semibold">
                    <tr>
                      <td colSpan={3} className="py-2.5 px-3 text-[#14231B] dark:text-[#EAF2EC]">
                        Totals ({result.totalPeriods} periods)
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num text-[#0E6B38] dark:text-[#6EE7A0]">
                        {formatKes(result.totalPrincipalKes)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num text-[#A56D0A] dark:text-[#FBBF24]">
                        {formatKes(result.totalInterestKes)}
                      </td>
                      {result.totalExtraKes > 0 && (
                        <td className="py-2.5 px-3 text-right font-mono-num text-[#0E6B38] dark:text-[#6EE7A0]">
                          {formatKes(result.totalExtraKes)}
                        </td>
                      )}
                      <td className="py-2.5 px-3 text-right font-mono-num text-[#14231B] dark:text-[#EAF2EC]">
                        {formatKes(result.totalRepaymentKes)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num text-[#14231B] dark:text-[#EAF2EC]">
                        KSh 0
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num text-[#4B5E52] dark:text-[#9DB0A2]">
                        {formatKes(result.totalInterestKes)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
