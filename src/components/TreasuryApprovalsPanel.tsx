import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCheck,
  History,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import type {
  ReversalRequestRecord,
  TreasuryCommandRecord,
  UserAccount,
} from '../types/portal';
import { formatKes } from '../lib/accounting';
import {
  decideMshwariWithdrawalCommand,
  decideReversalRequest,
} from '../lib/treasuryService';

interface TreasuryApprovalsPanelProps {
  currentUser: UserAccount;
  reversalRequests: ReversalRequestRecord[];
  treasuryCommands: TreasuryCommandRecord[];
  onNotify?: (kind: 'success' | 'error', text: string) => void;
}

export const TreasuryApprovalsPanel: React.FC<TreasuryApprovalsPanelProps> = ({
  currentUser,
  reversalRequests,
  treasuryCommands,
  onNotify,
}) => {
  const [notesById, setNotesById] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const isChairperson = currentUser.role === 'chairperson' || currentUser.role === 'admin';
  const isSecretary = currentUser.role === 'secretary' || currentUser.role === 'admin';

  const withdrawals = treasuryCommands.filter((c) => c.commandType === 'WITHDRAW_FROM_MSHWARI');

  const handleReversalDecision = async (rev: ReversalRequestRecord, decision: 'approved' | 'rejected') => {
    setBusyId(rev.reversalId);
    setBanner(null);
    try {
      const res = await decideReversalRequest({
        reversalId: rev.reversalId,
        actor: currentUser,
        decision,
        note: notesById[rev.reversalId] || '',
      });
      const msg = `Reversal ${rev.reversalId} updated to ${res.newStatus}.`;
      setBanner({ kind: 'success', text: msg });
      onNotify?.('success', msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to record decision.';
      setBanner({ kind: 'error', text: msg });
      onNotify?.('error', msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleWithdrawalDecision = async (cmd: TreasuryCommandRecord, decision: 'approved' | 'rejected') => {
    setBusyId(cmd.commandId);
    setBanner(null);
    try {
      const nextStatus = await decideMshwariWithdrawalCommand({
        commandId: cmd.commandId,
        actor: currentUser,
        decision,
        note: notesById[cmd.commandId] || '',
      });
      const msg = `Withdrawal ${cmd.commandId} updated to ${nextStatus}.`;
      setBanner({ kind: 'success', text: msg });
      onNotify?.('success', msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to record withdrawal decision.';
      setBanner({ kind: 'error', text: msg });
      onNotify?.('error', msg);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
        <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
          <ClipboardCheck className="h-5 w-5 text-emerald-700" />
          Financial Governance Approvals
        </h2>
        <p className="mt-1 text-xs text-slate-600">
          {isChairperson
            ? 'Review independent Chairperson approvals for member reversal requests and M-Shwari withdrawals.'
            : 'Secretary oversight: co-approve M-Shwari withdrawal authorizations and audit the complete reversal history.'}
        </p>

        {banner && (
          <div
            className={`mt-3 flex items-center gap-2 rounded-xl border p-3 text-xs ${
              banner.kind === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-rose-200 bg-rose-50 text-rose-800'
            }`}
          >
            {banner.kind === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
            )}
            <span>{banner.text}</span>
          </div>
        )}
      </div>

      {/* M-Shwari Withdrawal Dual Approval Queue */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
        <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <ShieldAlert className="h-4 w-4 text-amber-600" />
          M-Shwari Withdrawal Requests (Chairperson + Secretary Dual Approval)
        </h3>
        {withdrawals.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">No M-Shwari withdrawal requests yet.</p>
        ) : (
          <div className="mt-3 space-y-3">
            {withdrawals.map((cmd) => {
              const canAct =
                (isChairperson || isSecretary) &&
                cmd.status === 'AWAITING_APPROVAL' &&
                cmd.requestedByUid !== currentUser.uid;
              return (
                <div key={cmd.commandId} className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="font-mono text-[11px] font-bold text-slate-800">
                        {cmd.commandId}
                      </div>
                      <div className="mt-0.5 text-sm font-bold text-slate-900">
                        {formatKes(cmd.amountKes)}
                      </div>
                      <div className="mt-0.5 text-slate-600">{cmd.purpose}</div>
                      <div className="mt-1 text-[11px] text-slate-500">
                        Requested by: {cmd.requestedByName} • Expires: {cmd.expiresAtIso.slice(0, 16).replace('T', ' ')}
                      </div>
                    </div>
                    <span className="rounded-md border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-800">
                      {cmd.status}
                    </span>
                  </div>

                  <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
                    <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
                      Chairperson: <strong className="uppercase">{cmd.chairpersonDecision?.status || 'pending'}</strong>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
                      Secretary: <strong className="uppercase">{cmd.secretaryDecision?.status || 'pending'}</strong>
                    </div>
                  </div>

                  {cmd.authorizationId && (
                    <div className="mt-1.5 font-mono text-[11px] text-emerald-700">
                      Auth ID: {cmd.authorizationId}
                    </div>
                  )}

                  {canAct && (
                    <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                      <input
                        type="text"
                        placeholder="Decision note (required if rejecting)"
                        value={notesById[cmd.commandId] || ''}
                        onChange={(e) =>
                          setNotesById((prev) => ({ ...prev, [cmd.commandId]: e.target.value }))
                        }
                        className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        disabled={busyId === cmd.commandId}
                        onClick={() => handleWithdrawalDecision(cmd, 'approved')}
                        className="inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Approve Exact Amount
                      </button>
                      <button
                        type="button"
                        disabled={busyId === cmd.commandId}
                        onClick={() => handleWithdrawalDecision(cmd, 'rejected')}
                        className="inline-flex items-center justify-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Member Reversal Requests Queue & Full Decision History */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
        <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <History className="h-4 w-4 text-slate-600" />
          Member Reversal Requests ({reversalRequests.length})
        </h3>
        {reversalRequests.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">No reversal requests recorded yet.</p>
        ) : (
          <div className="mt-3 space-y-3">
            {reversalRequests.map((rev) => {
              const canApproveReversal =
                isChairperson &&
                rev.status === 'PENDING' &&
                rev.memberUid !== currentUser.uid &&
                rev.chairpersonDecision?.status === 'pending';
              return (
                <div key={rev.reversalId} className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="font-mono text-[11px] font-bold text-slate-800">
                        {rev.reversalId} • {rev.memberName}
                      </div>
                      <div className="mt-0.5 text-sm font-bold text-slate-900">
                        {formatKes(rev.originalAmountKes)} — {rev.originalCategory}
                      </div>
                      <div className="mt-0.5 text-slate-600">
                        Original Ref: <span className="font-mono">{rev.originalTxRef || rev.originalEntityId}</span>
                      </div>
                      <div className="mt-1 text-slate-700">Reason: {rev.reason}</div>
                    </div>
                    <span className="rounded-md border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-800">
                      {rev.status}
                    </span>
                  </div>

                  <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
                    <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
                      Treasurer: <strong className="uppercase">{rev.treasurerDecision?.status || 'pending'}</strong>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
                      Chairperson: <strong className="uppercase">{rev.chairpersonDecision?.status || 'pending'}</strong>
                    </div>
                  </div>

                  {rev.decisionHistorySummary && (
                    <pre className="mt-2 whitespace-pre-wrap rounded-lg border border-slate-200 bg-white p-2 font-mono text-[10px] text-slate-600">
                      {rev.decisionHistorySummary}
                    </pre>
                  )}

                  {canApproveReversal && (
                    <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                      <input
                        type="text"
                        placeholder="Decision note (required if rejecting)"
                        value={notesById[rev.reversalId] || ''}
                        onChange={(e) =>
                          setNotesById((prev) => ({ ...prev, [rev.reversalId]: e.target.value }))
                        }
                        className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        disabled={busyId === rev.reversalId}
                        onClick={() => handleReversalDecision(rev, 'approved')}
                        className="inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Approve Reversal
                      </button>
                      <button
                        type="button"
                        disabled={busyId === rev.reversalId}
                        onClick={() => handleReversalDecision(rev, 'rejected')}
                        className="inline-flex items-center justify-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
