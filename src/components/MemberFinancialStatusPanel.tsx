import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  RotateCcw,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';
import type {
  AttendanceCheckInRecord,
  ContributionRecord,
  DisbursementItemRecord,
  LedgerTransaction,
  LoanRecord,
  RepaymentRecord,
  ReversalOriginalEntityType,
  ReversalRequestRecord,
  UserAccount,
} from '../types/portal';
import { formatKes } from '../lib/accounting';
import {
  REVERSAL_REASON_MAX_LEN,
  computeMemberFinancialStatus,
  hasDuplicatePendingReversal,
  resolveMemberDisbursementLifecycle,
  validateReversalReason,
  type MemberDisbursementLifecycleStage,
} from '../lib/treasuryEngine';
import { createReversalRequest } from '../lib/treasuryService';

interface MemberFinancialStatusPanelProps {
  currentUser: UserAccount;
  memberPhone?: string;
  contributions: ContributionRecord[];
  transactions: LedgerTransaction[];
  loans: LoanRecord[];
  repayments: RepaymentRecord[];
  attendance: AttendanceCheckInRecord[];
  reversalRequests: ReversalRequestRecord[];
  disbursementItems: DisbursementItemRecord[];
  onNotify?: (kind: 'success' | 'error', text: string) => void;
}

const STATUS_BADGE_MAP: Record<string, string> = {
  PENDING:
    'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-[#FBBF24] border-amber-200 dark:border-amber-800/70',
  AWAITING_APPROVAL:
    'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-[#FBBF24] border-amber-200 dark:border-amber-800/70',
  APPROVED:
    'bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-800/70',
  PROCESSING:
    'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-800 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800/70',
  DISBURSED:
    'bg-emerald-50 dark:bg-emerald-950/45 text-[#0E6B38] dark:text-[#6EE7A0] border-emerald-200 dark:border-emerald-800/70',
  COMPLETED:
    'bg-emerald-50 dark:bg-emerald-950/45 text-[#0E6B38] dark:text-[#6EE7A0] border-emerald-200 dark:border-emerald-800/70',
  REFUNDED:
    'bg-emerald-50 dark:bg-emerald-950/45 text-[#0E6B38] dark:text-[#6EE7A0] border-emerald-200 dark:border-emerald-800/70',
  REJECTED:
    'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/70',
  FAILED:
    'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/70',
  NONE:
    'bg-[#F3F6F3] dark:bg-[#132018] text-[#4B5E52] dark:text-[#9DB0A2] border-[#DCE5DC] dark:border-[#2A3D30]',
};

const LIFECYCLE_BADGE_MAP: Record<MemberDisbursementLifecycleStage, string> = {
  NOT_QUEUED:
    'bg-[#F3F6F3] dark:bg-[#132018] text-[#4B5E52] dark:text-[#9DB0A2] border-[#DCE5DC] dark:border-[#2A3D30]',
  ALLOCATION:
    'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-[#FBBF24] border-amber-200 dark:border-amber-800/70',
  VERIFIED:
    'bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-800/70',
  IN_PROGRESS:
    'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-800 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800/70',
  DISBURSED:
    'bg-emerald-50 dark:bg-emerald-950/45 text-[#0E6B38] dark:text-[#6EE7A0] border-emerald-200 dark:border-emerald-800/70',
  REJECTED:
    'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/70',
  FAILED:
    'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/70',
};

const LIFECYCLE_STEPS = [
  { step: 1, label: 'Allocation' },
  { step: 2, label: 'Verified' },
  { step: 3, label: 'In Progress' },
  { step: 4, label: 'Disbursed' },
];

interface SelectableTxOption {
  key: string;
  entityType: ReversalOriginalEntityType;
  entityId: string;
  label: string;
  amountKes: number;
  refCode: string;
  category: string;
  date: string;
}

export const MemberFinancialStatusPanel: React.FC<MemberFinancialStatusPanelProps> = ({
  currentUser,
  memberPhone = '',
  contributions,
  transactions,
  loans,
  repayments,
  attendance,
  reversalRequests,
  disbursementItems,
  onNotify,
}) => {
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedKey, setSelectedKey] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [formSuccess, setFormSuccess] = useState('');

  const status = useMemo(
    () =>
      computeMemberFinancialStatus({
        memberUid: currentUser.uid,
        transactions,
        contributions,
        loans,
        repayments,
        attendance,
        reversalRequests,
        disbursementItems,
      }),
    [
      currentUser.uid,
      transactions,
      contributions,
      loans,
      repayments,
      attendance,
      reversalRequests,
      disbursementItems,
    ]
  );

  const savingsLifecycle = useMemo(
    () => resolveMemberDisbursementLifecycle(status.latestSavingsDisbursement),
    [status.latestSavingsDisbursement]
  );
  const loanLifecycle = useMemo(
    () => resolveMemberDisbursementLifecycle(status.latestLoanDisbursement),
    [status.latestLoanDisbursement]
  );

  const selectableOptions = useMemo<SelectableTxOption[]>(() => {
    const list: SelectableTxOption[] = [];
    for (const c of contributions) {
      if (c.memberUid === currentUser.uid && c.id && c.status === 'posted') {
        list.push({
          key: `contribution:${c.id}`,
          entityType: 'contribution',
          entityId: c.id,
          label: `Weekly Contribution • ${c.weekDate} • ${formatKes(c.totalAmountKes)}`,
          amountKes: c.totalAmountKes,
          refCode: c.referenceCode || c.receiptNumber || c.id,
          category: 'Weekly Contribution',
          date: c.weekDate,
        });
      }
    }
    for (const t of transactions) {
      if (
        t.memberUid === currentUser.uid &&
        t.id &&
        t.status === 'posted' &&
        t.direction === 'credit' &&
        t.type !== 'reversal'
      ) {
        list.push({
          key: `transaction:${t.id}`,
          entityType: 'transaction',
          entityId: t.id,
          label: `${t.type.replace(/_/g, ' ')} • ${t.transactionDate} • ${formatKes(t.amountKes)}`,
          amountKes: t.amountKes,
          refCode: t.referenceNumber || t.receiptNumber || t.id,
          category: t.type.replace(/_/g, ' '),
          date: t.transactionDate,
        });
      }
    }
    return list;
  }, [contributions, transactions, currentUser.uid]);

  const activeOption = useMemo(
    () => selectableOptions.find((o) => o.key === selectedKey) || null,
    [selectableOptions, selectedKey]
  );

  const isDuplicate = useMemo(() => {
    if (!activeOption) return false;
    return hasDuplicatePendingReversal(
      reversalRequests,
      activeOption.entityType,
      activeOption.entityId
    );
  }, [activeOption, reversalRequests]);

  const reasonValidation = useMemo(() => validateReversalReason(reason), [reason]);

  const handleOpenModal = () => {
    setFormError('');
    setFormSuccess('');
    setReason('');
    if (selectableOptions.length > 0 && !selectedKey) {
      setSelectedKey(selectableOptions[0].key);
    }
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setFormSuccess('');
    if (!activeOption) {
      setFormError('Please select a verified transaction or contribution.');
      return;
    }
    if (isDuplicate) {
      setFormError('A reversal request for this transaction already exists or was refunded.');
      return;
    }
    if (!reasonValidation.valid) {
      setFormError(reasonValidation.error || 'Reason is required.');
      return;
    }

    setSubmitting(true);
    try {
      const id = await createReversalRequest({
        member: currentUser,
        originalEntityType: activeOption.entityType,
        originalEntityId: activeOption.entityId,
        originalTxRef: activeOption.refCode,
        originalAmountKes: activeOption.amountKes,
        originalCategory: activeOption.category,
        originalDate: activeOption.date,
        reason: reasonValidation.trimmed,
        recipientPhone: memberPhone,
      });
      const msg = `Reversal request ${id} submitted for independent Treasurer and Chairperson approval.`;
      setFormSuccess(msg);
      onNotify?.('success', msg);
      setReason('');
      setModalOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to submit reversal request.';
      setFormError(msg);
      onNotify?.('error', msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] p-4 shadow-xs sm:p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="flex items-center gap-2 font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC] sm:text-lg">
            <Wallet className="h-5 w-5 text-[#0E6B38] dark:text-[#6EE7A0]" />
            Member Financial Status
          </h3>
          <p className="mt-0.5 text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
            Verified contributions, refunds, pending reversals, loan repayment, and disbursement lifecycle.
          </p>
        </div>
        <button
          type="button"
          onClick={handleOpenModal}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#A56D0A] hover:bg-[#8E5D08] dark:bg-[#D97706] dark:hover:bg-[#B45309] px-4 py-2.5 min-h-[42px] text-xs sm:text-sm font-semibold text-white shadow-xs transition cursor-pointer focus:outline-none focus:ring-2 focus:ring-amber-400"
        >
          <RotateCcw className="h-4 w-4 shrink-0" />
          <span>Request Reversal</span>
        </button>
      </div>

      {/* KPI Grid */}
      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#4B5E52] dark:text-[#9DB0A2]">
            Verified Contributions
          </div>
          <div className="mt-1 font-mono-num tabular-nums text-base font-bold text-[#14231B] dark:text-[#EAF2EC] sm:text-lg">
            {formatKes(status.totalVerifiedContributionsKes)}
          </div>
        </div>
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/75 dark:bg-[#11261A] p-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#0E6B38] dark:text-[#6EE7A0]">
            Current Savings Balance
          </div>
          <div className="mt-1 font-mono-num tabular-nums text-base font-bold text-[#0E6B38] dark:text-[#6EE7A0] sm:text-lg">
            {formatKes(status.currentSavingsBalanceKes)}
          </div>
        </div>
        <div className="rounded-xl border border-sky-200 dark:border-sky-800/70 bg-sky-50/75 dark:bg-[#10222E] p-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-sky-800 dark:text-sky-300">
            Approved Refunds
          </div>
          <div className="mt-1 font-mono-num tabular-nums text-base font-bold text-sky-900 dark:text-sky-200 sm:text-lg">
            {formatKes(status.approvedRefundsKes)}
          </div>
        </div>
        <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/75 dark:bg-[#241B0D] p-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#A56D0A] dark:text-[#FBBF24]">
            Pending Reversals
          </div>
          <div className="mt-1 font-mono-num tabular-nums text-base font-bold text-amber-900 dark:text-amber-200 sm:text-lg">
            {status.pendingReversalCount} ({formatKes(status.pendingReversalAmountKes)})
          </div>
        </div>
      </div>

      {/* Loan & Disbursement Status Row */}
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-3">
          <div className="text-[11px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2]">
            Loan Balance &amp; Status
          </div>
          <div className="mt-1 font-mono-num tabular-nums text-sm font-bold text-[#14231B] dark:text-[#EAF2EC]">
            {formatKes(status.outstandingLoanBalanceKes)}
          </div>
          <div className="mt-0.5 text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
            {status.loanRepaymentStatus}
          </div>
        </div>

        {/* Savings Disbursement with Lifecycle */}
        <div className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2]">
              Savings Disbursement
            </span>
            {status.latestSavingsDisbursement && (
              <span className="font-mono-num tabular-nums text-[11px] font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
                {formatKes(status.latestSavingsDisbursement.amountKes)}
              </span>
            )}
          </div>
          <div>
            <span
              className={`inline-block rounded-md border px-2 py-0.5 text-xs font-semibold ${
                LIFECYCLE_BADGE_MAP[savingsLifecycle.stage]
              }`}
            >
              {savingsLifecycle.label}
            </span>
          </div>
          {savingsLifecycle.stepIndex > 0 && (
            <div className="grid grid-cols-4 gap-1 pt-0.5">
              {LIFECYCLE_STEPS.map((st) => {
                const reached = savingsLifecycle.stepIndex >= st.step;
                return (
                  <div key={st.step} className="space-y-1">
                    <div
                      className={`h-1 rounded-full ${
                        reached
                          ? 'bg-[#0E6B38] dark:bg-[#6EE7A0]'
                          : 'bg-[#DCE5DC] dark:bg-[#2A3D30]'
                      }`}
                    />
                    <div
                      className={`text-[9px] font-medium truncate ${
                        reached
                          ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                          : 'text-[#4B5E52] dark:text-[#9DB0A2]/70'
                      }`}
                    >
                      {st.label}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {status.latestSavingsDisbursement?.verifiedMpesaCode && (
            <div className="font-mono text-[10px] text-[#0E6B38] dark:text-[#6EE7A0]">
              M-Pesa Ref: {status.latestSavingsDisbursement.verifiedMpesaCode}
            </div>
          )}
        </div>

        {/* Loan Disbursement with Lifecycle */}
        <div className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[#4B5E52] dark:text-[#9DB0A2]">
              Loan Disbursement
            </span>
            {status.latestLoanDisbursement && (
              <span className="font-mono-num tabular-nums text-[11px] font-bold text-[#0E6B38] dark:text-[#6EE7A0]">
                {formatKes(status.latestLoanDisbursement.amountKes)}
              </span>
            )}
          </div>
          <div>
            <span
              className={`inline-block rounded-md border px-2 py-0.5 text-xs font-semibold ${
                LIFECYCLE_BADGE_MAP[loanLifecycle.stage]
              }`}
            >
              {loanLifecycle.label}
            </span>
          </div>
          {loanLifecycle.stepIndex > 0 && (
            <div className="grid grid-cols-4 gap-1 pt-0.5">
              {LIFECYCLE_STEPS.map((st) => {
                const reached = loanLifecycle.stepIndex >= st.step;
                return (
                  <div key={st.step} className="space-y-1">
                    <div
                      className={`h-1 rounded-full ${
                        reached
                          ? 'bg-[#0E6B38] dark:bg-[#6EE7A0]'
                          : 'bg-[#DCE5DC] dark:bg-[#2A3D30]'
                      }`}
                    />
                    <div
                      className={`text-[9px] font-medium truncate ${
                        reached
                          ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                          : 'text-[#4B5E52] dark:text-[#9DB0A2]/70'
                      }`}
                    >
                      {st.label}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {status.latestLoanDisbursement?.verifiedMpesaCode && (
            <div className="font-mono text-[10px] text-[#0E6B38] dark:text-[#6EE7A0]">
              M-Pesa Ref: {status.latestLoanDisbursement.verifiedMpesaCode}
            </div>
          )}
        </div>
      </div>

      {formSuccess && (
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/35 p-3 text-xs text-[#0E6B38] dark:text-[#6EE7A0]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{formSuccess}</span>
        </div>
      )}

      {/* Reversal Requests History */}
      {status.reversals.length > 0 && (
        <div className="mt-4">
          <h4 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[#4B5E52] dark:text-[#9DB0A2]">
            <Clock className="h-3.5 w-3.5" />
            My Reversal Requests
          </h4>
          <div className="overflow-x-auto rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30]">
            <table className="min-w-full divide-y divide-[#DCE5DC] dark:divide-[#2A3D30] text-xs">
              <thead className="bg-[#FAFAF8] dark:bg-[#132018] text-left text-[11px] font-semibold uppercase text-[#4B5E52] dark:text-[#9DB0A2]">
                <tr>
                  <th className="px-3 py-2">Request ID</th>
                  <th className="px-3 py-2">Original Ref</th>
                  <th className="px-3 py-2">Amount</th>
                  <th className="px-3 py-2">Approvals</th>
                  <th className="px-3 py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30] bg-white dark:bg-[#18271D]">
                {status.reversals.map((rev) => (
                  <tr key={rev.reversalId}>
                    <td className="px-3 py-2 font-mono text-[11px] font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                      {rev.reversalId}
                    </td>
                    <td className="px-3 py-2 text-[#4B5E52] dark:text-[#9DB0A2]">
                      <div>{rev.originalTxRef || rev.originalEntityId}</div>
                      <div className="text-[10px] text-[#4B5E52]/80 dark:text-[#9DB0A2]/80">
                        {rev.reason}
                      </div>
                    </td>
                    <td className="px-3 py-2 font-mono-num tabular-nums font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                      {formatKes(rev.originalAmountKes)}
                    </td>
                    <td className="px-3 py-2 text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                      <div>Treasurer: {rev.treasurerDecision?.status || 'pending'}</div>
                      <div>Chair: {rev.chairpersonDecision?.status || 'pending'}</div>
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                          STATUS_BADGE_MAP[rev.status] || STATUS_BADGE_MAP.PENDING
                        }`}
                      >
                        {rev.status}
                      </span>
                      {rev.refundMpesaCode && (
                        <div className="mt-0.5 font-mono text-[10px] text-[#0E6B38] dark:text-[#6EE7A0]">
                          Ref: {rev.refundMpesaCode}
                        </div>
                      )}
                      {rev.rejectionReason && (
                        <div className="mt-0.5 text-[10px] text-rose-700 dark:text-rose-300">
                          {rev.rejectionReason}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Request Reversal Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reversal-modal-title"
        >
          <div className="w-full max-w-lg rounded-2xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#18271D] p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h4
                  id="reversal-modal-title"
                  className="font-display text-base font-bold text-[#14231B] dark:text-[#EAF2EC]"
                >
                  Request Transaction Reversal
                </h4>
                <p className="mt-0.5 text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                  Requires independent Treasurer AND Chairperson approval. Original records remain intact in the audit ledger.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1.5 text-[#4B5E52] dark:text-[#9DB0A2] hover:bg-[#F3F6F3] dark:hover:bg-[#223528] cursor-pointer"
                aria-label="Close reversal form"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                  Transaction or Contribution to Refund
                </label>
                {selectableOptions.length === 0 ? (
                  <p className="mt-1 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/35 p-3 text-xs text-amber-800 dark:text-amber-200">
                    No posted contributions or credit transactions are available for reversal yet.
                  </p>
                ) : (
                  <select
                    value={selectedKey}
                    onChange={(e) => setSelectedKey(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-3 py-2.5 text-sm text-[#14231B] dark:text-[#EAF2EC] focus:border-[#0E6B38] dark:focus:border-[#6EE7A0] focus:outline-none"
                  >
                    {selectableOptions.map((opt) => (
                      <option key={opt.key} value={opt.key}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {activeOption && (
                <div className="grid grid-cols-2 gap-3 rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] p-3 text-xs">
                  <div>
                    <div className="text-[10px] font-semibold uppercase text-[#4B5E52] dark:text-[#9DB0A2]">
                      Original Amount
                    </div>
                    <div className="mt-0.5 font-mono-num tabular-nums text-sm font-bold text-[#14231B] dark:text-[#EAF2EC]">
                      {formatKes(activeOption.amountKes)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-semibold uppercase text-[#4B5E52] dark:text-[#9DB0A2]">
                      Transaction Reference
                    </div>
                    <div className="mt-0.5 font-mono text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                      {activeOption.refCode}
                    </div>
                  </div>
                </div>
              )}

              {isDuplicate && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/35 p-2.5 text-xs text-amber-900 dark:text-amber-200">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#A56D0A] dark:text-[#FBBF24]" />
                  <span>
                    A pending, approved, or refunded reversal request already exists for this transaction. Duplicate requests are blocked.
                  </span>
                </div>
              )}

              <div>
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                    Reason for Reversal <span className="text-rose-600 dark:text-rose-400">*</span>
                  </label>
                  <span
                    className={`text-[11px] font-semibold tabular-nums ${
                      reason.length > REVERSAL_REASON_MAX_LEN
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-[#4B5E52] dark:text-[#9DB0A2]'
                    }`}
                  >
                    {reason.length}/{REVERSAL_REASON_MAX_LEN}
                  </span>
                </div>
                <textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value.slice(0, REVERSAL_REASON_MAX_LEN))}
                  rows={3}
                  maxLength={REVERSAL_REASON_MAX_LEN}
                  required
                  placeholder="Briefly explain why this transaction should be reversed (max 150 characters)..."
                  className="mt-1 w-full rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-white dark:bg-[#121F17] px-3 py-2 text-sm text-[#14231B] dark:text-[#EAF2EC] placeholder:text-[#4B5E52]/65 dark:placeholder:text-[#9DB0A2]/60 focus:border-[#0E6B38] dark:focus:border-[#6EE7A0] focus:outline-none"
                />
              </div>

              {formError && (
                <div className="flex items-start gap-2 rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/35 p-2.5 text-xs text-rose-800 dark:text-rose-200">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="flex items-center gap-2 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 p-2.5 text-[11px] text-[#0E6B38] dark:text-[#6EE7A0]">
                <ShieldCheck className="h-4 w-4 shrink-0" />
                <span>
                  Treasurer, Chairperson, and Secretary will be notified automatically. Neither you nor a single officer can approve and refund alone.
                </span>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-xl border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#132018] px-4 py-2 text-xs font-semibold text-[#14231B] dark:text-[#EAF2EC] hover:bg-[#F3F6F3] dark:hover:bg-[#223528] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    submitting ||
                    !activeOption ||
                    isDuplicate ||
                    !reasonValidation.valid
                  }
                  className="rounded-xl bg-[#A56D0A] hover:bg-[#8E5D08] dark:bg-[#D97706] dark:hover:bg-[#B45309] px-4 py-2 text-xs font-semibold text-white shadow-xs disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? 'Submitting...' : 'Submit Reversal Request'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};
