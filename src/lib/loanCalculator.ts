import type { RepaymentFrequency } from '../types/portal';
import { formatKes, REPAYMENT_FREQUENCIES } from './accounting';

export type AmortizationMethod = 'simple_reducing' | 'amortized_emi' | 'flat_rate';
export type CalculatorMode = 'by_term' | 'by_installment';

export interface AmortizationInput {
  principalKes: number;
  monthlyRatePercent: number;
  method: AmortizationMethod;
  frequency: RepaymentFrequency;
  mode: CalculatorMode;
  termMonths: number;
  targetInstallmentKes: number;
  extraPaymentKes: number;
  startDateIso: string;
}

export interface AmortizationRow {
  period: number;
  dateIso: string;
  label: string;
  monthIndex: number;
  beginningBalanceKes: number;
  scheduledPaymentKes: number;
  extraPaymentKes: number;
  totalPaymentKes: number;
  principalPaidKes: number;
  interestKes: number;
  endingBalanceKes: number;
  cumulativePrincipalKes: number;
  cumulativeInterestKes: number;
  cumulativePaidKes: number;
}

export interface MethodComparisonItem {
  method: AmortizationMethod;
  label: string;
  periodicPaymentKes: number;
  totalInterestKes: number;
  totalRepaymentKes: number;
  periods: number;
}

export interface AmortizationResult {
  valid: boolean;
  warningMessage: string;
  principalKes: number;
  monthlyRatePercent: number;
  effectiveAnnualRatePercent: number;
  method: AmortizationMethod;
  methodLabel: string;
  frequency: RepaymentFrequency;
  frequencyLabel: string;
  periodsPerMonth: number;
  firstPeriodInterestKes: number;
  firstMonthInterestKes: number;
  minimumViablePaymentKes: number;
  basePeriodicPaymentKes: number;
  averagePeriodicPaymentKes: number;
  totalPeriods: number;
  durationMonths: number;
  payoffDateIso: string;
  totalPrincipalKes: number;
  totalInterestKes: number;
  totalExtraKes: number;
  totalRepaymentKes: number;
  interestToPrincipalPercent: number;
  interestSavedWithExtraKes: number;
  periodsSavedWithExtra: number;
  rows: AmortizationRow[];
  monthlySummary: AmortizationRow[];
}

export const AMORTIZATION_METHODS: Array<{
  value: AmortizationMethod;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  {
    value: 'simple_reducing',
    label: 'Simple Reducing Balance (Equal Principal)',
    shortLabel: 'Simple Reducing',
    description:
      'Success Allies operational default: fixed slice of principal each period plus interest on the remaining unpaid principal. Unpaid interest does not compound.',
  },
  {
    value: 'amortized_emi',
    label: 'Equal-Payment Reducing Balance (EMI)',
    shortLabel: 'Equal EMI',
    description:
      'Same total payment every period. Early payments cover more interest; later payments reduce principal faster.',
  },
  {
    value: 'flat_rate',
    label: 'Flat Rate (Comparison Only)',
    shortLabel: 'Flat Rate',
    description:
      'Interest is calculated on the original full loan amount for every period. Included so you can compare against reducing balance.',
  },
];

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function getFrequencyMeta(frequency: RepaymentFrequency) {
  return REPAYMENT_FREQUENCIES.find((f) => f.value === frequency) || REPAYMENT_FREQUENCIES[2];
}

function addPeriodDate(startDateIso: string, periodIndex: number, frequency: RepaymentFrequency): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((startDateIso || '').trim());
  const base = match
    ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
    : new Date();
  if (frequency === 'monthly') {
    const targetMonth = base.getUTCMonth() + periodIndex;
    const year = base.getUTCFullYear() + Math.floor(targetMonth / 12);
    const month = ((targetMonth % 12) + 12) % 12;
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const day = Math.min(base.getUTCDate(), lastDay);
    return new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
  }
  const days = frequency === 'weekly' ? 7 : 14;
  return new Date(base.getTime() + periodIndex * days * 86400000).toISOString().slice(0, 10);
}

function formatPeriodLabel(period: number, frequency: RepaymentFrequency): string {
  if (frequency === 'weekly') return `Week ${period}`;
  if (frequency === 'biweekly') return `Period ${period}`;
  return `Month ${period}`;
}

function buildMonthlySummary(rows: AmortizationRow[], frequency: RepaymentFrequency): AmortizationRow[] {
  if (frequency === 'monthly' || rows.length === 0) return rows;
  const buckets = new Map<number, AmortizationRow[]>();
  for (const row of rows) {
    const list = buckets.get(row.monthIndex) || [];
    list.push(row);
    buckets.set(row.monthIndex, list);
  }
  const out: AmortizationRow[] = [];
  for (const [monthIndex, items] of Array.from(buckets.entries()).sort((a, b) => a[0] - b[0])) {
    const first = items[0];
    const last = items[items.length - 1];
    out.push({
      period: monthIndex,
      dateIso: last.dateIso,
      label: `Month ${monthIndex}`,
      monthIndex,
      beginningBalanceKes: first.beginningBalanceKes,
      scheduledPaymentKes: round2(items.reduce((s, r) => s + r.scheduledPaymentKes, 0)),
      extraPaymentKes: round2(items.reduce((s, r) => s + r.extraPaymentKes, 0)),
      totalPaymentKes: round2(items.reduce((s, r) => s + r.totalPaymentKes, 0)),
      principalPaidKes: round2(items.reduce((s, r) => s + r.principalPaidKes, 0)),
      interestKes: round2(items.reduce((s, r) => s + r.interestKes, 0)),
      endingBalanceKes: last.endingBalanceKes,
      cumulativePrincipalKes: last.cumulativePrincipalKes,
      cumulativeInterestKes: last.cumulativeInterestKes,
      cumulativePaidKes: last.cumulativePaidKes,
    });
  }
  return out;
}

function runCoreSchedule(params: {
  principal: number;
  monthlyRate: number;
  method: AmortizationMethod;
  frequency: RepaymentFrequency;
  mode: CalculatorMode;
  termMonths: number;
  targetInstallmentKes: number;
  extraPaymentKes: number;
  startDateIso: string;
}): {
  valid: boolean;
  warningMessage: string;
  basePeriodicPaymentKes: number;
  rows: AmortizationRow[];
  totalInterestKes: number;
  totalExtraKes: number;
  totalPaidKes: number;
} {
  const { principal, monthlyRate, method, frequency, mode, startDateIso } = params;
  const freqMeta = getFrequencyMeta(frequency);
  const periodsPerMonth = frequency === 'weekly' ? 52 / 12 : frequency === 'biweekly' ? 26 / 12 : 1;
  const periodRate =
    frequency === 'monthly'
      ? monthlyRate / 100
      : (monthlyRate / 100) * (freqMeta.approxDaysPerPeriod / 30);

  const safeExtra = Math.max(0, Number(params.extraPaymentKes) || 0);
  const safeTermMonths = Math.max(1, Math.min(60, Math.round(Number(params.termMonths) || 12)));
  const totalTermPeriods =
    frequency === 'monthly'
      ? safeTermMonths
      : Math.max(1, Math.round(safeTermMonths * periodsPerMonth));
  const maxAllowedPeriods = frequency === 'weekly' ? 520 : frequency === 'biweekly' ? 260 : 120;

  if (principal <= 0) {
    return {
      valid: false,
      warningMessage: 'Enter a positive loan amount in KES to build your repayment schedule.',
      basePeriodicPaymentKes: 0,
      rows: [],
      totalInterestKes: 0,
      totalExtraKes: 0,
      totalPaidKes: 0,
    };
  }

  const firstPeriodInterest = round2(principal * periodRate);
  const targetPay = Math.max(0, Number(params.targetInstallmentKes) || 0);

  if (mode === 'by_installment') {
    if (targetPay <= 0) {
      return {
        valid: false,
        warningMessage: 'Enter a target payment amount per period greater than KSh 0.',
        basePeriodicPaymentKes: 0,
        rows: [],
        totalInterestKes: 0,
        totalExtraKes: 0,
        totalPaidKes: 0,
      };
    }
    if (targetPay + safeExtra <= firstPeriodInterest) {
      return {
        valid: false,
        warningMessage: `Your payment (${formatKes(round2(targetPay + safeExtra))}) must exceed the first-period interest (${formatKes(firstPeriodInterest)}) so the principal balance can shrink.`,
        basePeriodicPaymentKes: targetPay,
        rows: [],
        totalInterestKes: 0,
        totalExtraKes: 0,
        totalPaidKes: 0,
      };
    }
  }

  // Compute baseline scheduled payment for "by_term"
  let fixedEmiPayment = 0;
  let fixedPrincipalSlice = principal / totalTermPeriods;
  let flatInterestPerPeriod = round2(principal * periodRate);

  if (method === 'amortized_emi') {
    if (periodRate <= 0) {
      fixedEmiPayment = principal / totalTermPeriods;
    } else {
      const factor = Math.pow(1 + periodRate, totalTermPeriods);
      fixedEmiPayment = (principal * periodRate * factor) / (factor - 1);
    }
  } else if (method === 'flat_rate') {
    fixedPrincipalSlice = principal / totalTermPeriods;
  }

  let basePeriodicPaymentKes = 0;
  if (mode === 'by_installment') {
    basePeriodicPaymentKes = round2(targetPay);
  } else if (method === 'amortized_emi') {
    basePeriodicPaymentKes = round2(fixedEmiPayment);
  } else if (method === 'flat_rate') {
    basePeriodicPaymentKes = round2(fixedPrincipalSlice + flatInterestPerPeriod);
  } else {
    basePeriodicPaymentKes = round2(fixedPrincipalSlice + firstPeriodInterest);
  }

  const rows: AmortizationRow[] = [];
  let balance = principal;
  let cumPrincipal = 0;
  let cumInterest = 0;
  let cumPaid = 0;
  let totalExtra = 0;
  let period = 0;

  while (balance > 0.01 && period < maxAllowedPeriods) {
    period += 1;
    const beginningBalance = round2(balance);
    const interest =
      method === 'flat_rate'
        ? flatInterestPerPeriod
        : round2(balance * periodRate);

    let scheduledPayment = 0;
    let principalFromScheduled = 0;

    if (mode === 'by_installment') {
      scheduledPayment = Math.min(round2(targetPay), round2(balance + interest));
      principalFromScheduled = Math.max(0, round2(scheduledPayment - interest));
    } else if (method === 'simple_reducing') {
      const targetPrincipal = period >= totalTermPeriods ? balance : Math.min(balance, fixedPrincipalSlice);
      principalFromScheduled = round2(targetPrincipal);
      scheduledPayment = round2(principalFromScheduled + interest);
    } else if (method === 'amortized_emi') {
      const desired = period >= totalTermPeriods ? balance + interest : fixedEmiPayment;
      scheduledPayment = Math.min(round2(desired), round2(balance + interest));
      principalFromScheduled = Math.max(0, round2(scheduledPayment - interest));
    } else {
      // flat_rate
      const targetPrincipal = period >= totalTermPeriods ? balance : Math.min(balance, fixedPrincipalSlice);
      principalFromScheduled = round2(targetPrincipal);
      scheduledPayment = round2(principalFromScheduled + interest);
    }

    const remainingAfterScheduled = Math.max(0, round2(balance - principalFromScheduled));
    const actualExtra = safeExtra > 0 ? round2(Math.min(safeExtra, remainingAfterScheduled)) : 0;
    const principalPaid = round2(principalFromScheduled + actualExtra);
    const totalPayment = round2(scheduledPayment + actualExtra);
    const endingBalance = Math.max(0, round2(balance - principalPaid));

    cumPrincipal = round2(cumPrincipal + principalPaid);
    cumInterest = round2(cumInterest + interest);
    cumPaid = round2(cumPaid + totalPayment);
    totalExtra = round2(totalExtra + actualExtra);

    const monthIndex =
      frequency === 'monthly'
        ? period
        : Math.max(1, Math.ceil(period / periodsPerMonth));

    rows.push({
      period,
      dateIso: addPeriodDate(startDateIso, period, frequency),
      label: formatPeriodLabel(period, frequency),
      monthIndex,
      beginningBalanceKes: beginningBalance,
      scheduledPaymentKes: scheduledPayment,
      extraPaymentKes: actualExtra,
      totalPaymentKes: totalPayment,
      principalPaidKes: principalPaid,
      interestKes: interest,
      endingBalanceKes: endingBalance,
      cumulativePrincipalKes: cumPrincipal,
      cumulativeInterestKes: cumInterest,
      cumulativePaidKes: cumPaid,
    });

    balance = endingBalance;
  }

  let warningMessage = '';
  if (balance > 0.01) {
    warningMessage =
      'Loan does not fully clear within the maximum projection window. Increase your payment per period or shorten the term.';
  } else if (rows.length > 0 && method === 'flat_rate' && mode === 'by_installment') {
    warningMessage =
      'Flat rate charges interest on the original principal each period, even as the balance falls.';
  }

  return {
    valid: rows.length > 0 && balance <= 0.01,
    warningMessage,
    basePeriodicPaymentKes,
    rows,
    totalInterestKes: cumInterest,
    totalExtraKes: totalExtra,
    totalPaidKes: cumPaid,
  };
}

export function calculateAmortizationSchedule(input: AmortizationInput): AmortizationResult {
  const principal = Math.max(0, Number(input.principalKes) || 0);
  const monthlyRate = Math.max(0, Math.min(30, Number(input.monthlyRatePercent) || 0));
  const freqMeta = getFrequencyMeta(input.frequency);
  const periodsPerMonth =
    input.frequency === 'weekly' ? 52 / 12 : input.frequency === 'biweekly' ? 26 / 12 : 1;
  const periodRate =
    input.frequency === 'monthly'
      ? monthlyRate / 100
      : (monthlyRate / 100) * (freqMeta.approxDaysPerPeriod / 30);

  const methodMeta =
    AMORTIZATION_METHODS.find((m) => m.value === input.method) || AMORTIZATION_METHODS[0];
  const firstMonthInterest = round2(principal * (monthlyRate / 100));
  const firstPeriodInterest = round2(principal * periodRate);
  const minimumViablePaymentKes = principal > 0 ? round2(firstPeriodInterest + 1) : 0;

  const mainRun = runCoreSchedule({
    principal,
    monthlyRate,
    method: input.method,
    frequency: input.frequency,
    mode: input.mode,
    termMonths: input.termMonths,
    targetInstallmentKes: input.targetInstallmentKes,
    extraPaymentKes: input.extraPaymentKes,
    startDateIso: input.startDateIso,
  });

  let interestSavedWithExtraKes = 0;
  let periodsSavedWithExtra = 0;
  if (mainRun.valid && input.extraPaymentKes > 0) {
    const baselineRun = runCoreSchedule({
      principal,
      monthlyRate,
      method: input.method,
      frequency: input.frequency,
      mode: input.mode,
      termMonths: input.termMonths,
      targetInstallmentKes: input.targetInstallmentKes,
      extraPaymentKes: 0,
      startDateIso: input.startDateIso,
    });
    if (baselineRun.valid) {
      interestSavedWithExtraKes = Math.max(
        0,
        round2(baselineRun.totalInterestKes - mainRun.totalInterestKes)
      );
      periodsSavedWithExtra = Math.max(0, baselineRun.rows.length - mainRun.rows.length);
    }
  }

  const totalPeriods = mainRun.rows.length;
  const durationMonths =
    totalPeriods === 0
      ? 0
      : input.frequency === 'monthly'
        ? totalPeriods
        : round2(totalPeriods / periodsPerMonth);
  const payoffDateIso = totalPeriods > 0 ? mainRun.rows[totalPeriods - 1].dateIso : '';
  const averagePeriodicPaymentKes =
    totalPeriods > 0 ? round2(mainRun.totalPaidKes / totalPeriods) : 0;
  const effectiveAnnualRatePercent = round2(monthlyRate * 12);
  const interestToPrincipalPercent =
    principal > 0 ? round2((mainRun.totalInterestKes / principal) * 100) : 0;

  return {
    valid: mainRun.valid,
    warningMessage: mainRun.warningMessage,
    principalKes: principal,
    monthlyRatePercent: monthlyRate,
    effectiveAnnualRatePercent,
    method: input.method,
    methodLabel: methodMeta.label,
    frequency: input.frequency,
    frequencyLabel: freqMeta.label,
    periodsPerMonth: round2(periodsPerMonth),
    firstPeriodInterestKes: firstPeriodInterest,
    firstMonthInterestKes: firstMonthInterest,
    minimumViablePaymentKes,
    basePeriodicPaymentKes: mainRun.basePeriodicPaymentKes,
    averagePeriodicPaymentKes,
    totalPeriods,
    durationMonths,
    payoffDateIso,
    totalPrincipalKes: principal,
    totalInterestKes: mainRun.totalInterestKes,
    totalExtraKes: mainRun.totalExtraKes,
    totalRepaymentKes: mainRun.totalPaidKes,
    interestToPrincipalPercent,
    interestSavedWithExtraKes,
    periodsSavedWithExtra,
    rows: mainRun.rows,
    monthlySummary: buildMonthlySummary(mainRun.rows, input.frequency),
  };
}

export function compareRepaymentMethods(
  input: Omit<AmortizationInput, 'method'>
): MethodComparisonItem[] {
  return AMORTIZATION_METHODS.map((m) => {
    const res = calculateAmortizationSchedule({
      ...input,
      method: m.value,
    });
    return {
      method: m.value,
      label: m.shortLabel,
      periodicPaymentKes: res.basePeriodicPaymentKes,
      totalInterestKes: res.totalInterestKes,
      totalRepaymentKes: res.totalRepaymentKes,
      periods: res.totalPeriods,
    };
  });
}

function escapeCsvCell(value: string | number): string {
  const str = String(value);
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

export function buildAmortizationCsv(result: AmortizationResult): string {
  const headers = [
    'Period',
    'Label',
    'Due Date',
    'Opening Balance (KES)',
    'Principal Paid (KES)',
    'Interest (KES)',
    'Extra Payment (KES)',
    'Total Payment (KES)',
    'Closing Balance (KES)',
    'Cumulative Interest (KES)',
  ];
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const r of result.rows) {
    lines.push(
      [
        r.period,
        r.label,
        r.dateIso,
        r.beginningBalanceKes.toFixed(2),
        r.principalPaidKes.toFixed(2),
        r.interestKes.toFixed(2),
        r.extraPaymentKes.toFixed(2),
        r.totalPaymentKes.toFixed(2),
        r.endingBalanceKes.toFixed(2),
        r.cumulativeInterestKes.toFixed(2),
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return lines.join('\n');
}

export function buildAmortizationSummaryText(result: AmortizationResult): string {
  if (!result.valid) {
    return 'Success Allies Loan Estimate: Enter a valid loan amount and payment plan to generate a schedule.';
  }
  return [
    'Success Allies — Loan Repayment Estimate (Planning Tool Only)',
    `Method: ${result.methodLabel}`,
    `Principal: ${formatKes(result.principalKes)}`,
    `Interest Rate: ${result.monthlyRatePercent}% / month (${result.effectiveAnnualRatePercent}% p.a. nominal)`,
    `Frequency: ${result.frequencyLabel} · Term: ${result.totalPeriods} period(s) (~${result.durationMonths} mo)`,
    `First Payment / Base: ${formatKes(result.basePeriodicPaymentKes)} · Average: ${formatKes(result.averagePeriodicPaymentKes)}`,
    `Total Interest: ${formatKes(result.totalInterestKes)} (${result.interestToPrincipalPercent}% of principal)`,
    `Total Repayment: ${formatKes(result.totalRepaymentKes)} · Est. Payoff: ${result.payoffDateIso}`,
    result.interestSavedWithExtraKes > 0
      ? `Extra Payment Savings: ${formatKes(result.interestSavedWithExtraKes)} (${result.periodsSavedWithExtra} period(s) sooner)`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}
