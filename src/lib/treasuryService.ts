import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type {
  DirectoryMember,
  DisbursementBatchRecord,
  DisbursementDistributionMode,
  DisbursementItemRecord,
  GroupConfig,
  ReconciliationSnapshotRecord,
  ReversalOriginalEntityType,
  ReversalRequestRecord,
  ReversalRequestStatus,
  TreasuryAccountId,
  TreasuryAccountRecord,
  TreasuryCommandRecord,
  TreasuryCommandStatus,
  TreasuryCommandType,
  UserAccount,
  UserRole,
} from '../types/portal';
import { formatKes, getTodayNairobiIso } from './accounting';
import {
  COMMAND_DEFAULT_EXPIRY_HOURS,
  buildReconciliationSnapshotPayload,
  canExecuteTreasuryCommand,
  isLoanDisbursementWindowOpen,
  makeEmptyDecision,
  makeUniqueFinancialId,
  normalizeMpesaCode,
  roundKes,
  validateReversalReason,
  type ComputedReconciliation,
} from './treasuryEngine';

function nowIso(): string {
  return new Date().toISOString();
}

function addHoursIso(hours: number): string {
  return new Date(Date.now() + hours * 3600 * 1000).toISOString();
}

async function notifyUsersByRoles(params: {
  roles: UserRole[];
  sender: { uid: string; name: string };
  title: string;
  message: string;
  category: 'system' | 'loan_disbursement' | 'compliance_alert' | 'fraud_alert';
  relatedEntityType: string;
  relatedEntityId: string;
  dedupePrefix: string;
  excludeUid?: string;
}): Promise<void> {
  try {
    const dirSnap = await getDocs(query(collection(db, 'directory'), where('status', '==', 'approved')));
    const targets = dirSnap.docs
      .map((d) => d.data() as DirectoryMember)
      .filter((m) => params.roles.includes(m.role) && m.uid !== params.excludeUid);

    if (targets.length === 0) return;
    const batch = writeBatch(db);
    for (const t of targets) {
      const notifId = `NTF-${makeUniqueFinancialId('F')}`.slice(0, 120);
      batch.set(doc(db, 'notifications', notifId), {
        targetUid: t.uid,
        targetRole: t.role,
        senderUid: params.sender.uid,
        senderName: params.sender.name,
        category: params.category,
        title: params.title.slice(0, 140),
        message: params.message.slice(0, 600),
        relatedEntityType: params.relatedEntityType.slice(0, 40),
        relatedEntityId: params.relatedEntityId.slice(0, 128),
        dedupeKey: `${params.dedupePrefix}_${t.uid}`.slice(0, 128),
        read: false,
        createdAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    console.warn('Non-fatal notification fanout warning:', err);
  }
}

async function notifySingleUser(params: {
  targetUid: string;
  targetRole: string;
  sender: { uid: string; name: string };
  title: string;
  message: string;
  category: 'system' | 'loan_disbursement' | 'compliance_alert' | 'fraud_alert';
  relatedEntityType: string;
  relatedEntityId: string;
  dedupeKey: string;
}): Promise<void> {
  try {
    const notifId = `NTF-${makeUniqueFinancialId('U')}`.slice(0, 120);
    await setDoc(doc(db, 'notifications', notifId), {
      targetUid: params.targetUid,
      targetRole: params.targetRole,
      senderUid: params.sender.uid,
      senderName: params.sender.name,
      category: params.category,
      title: params.title.slice(0, 140),
      message: params.message.slice(0, 600),
      relatedEntityType: params.relatedEntityType.slice(0, 40),
      relatedEntityId: params.relatedEntityId.slice(0, 128),
      dedupeKey: params.dedupeKey.slice(0, 128),
      read: false,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Non-fatal single notification warning:', err);
  }
}

async function writeOfficerAuditLog(params: {
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  actor: { uid: string; name: string; role: string };
}): Promise<void> {
  try {
    const logId = `AUD-${makeUniqueFinancialId('T')}`.slice(0, 120);
    await setDoc(doc(db, 'auditLogs', logId), {
      action: params.action.slice(0, 80),
      entityType: params.entityType.slice(0, 40),
      entityId: params.entityId.slice(0, 128),
      summary: params.summary.slice(0, 400),
      actorUid: params.actor.uid,
      actorName: params.actor.name.slice(0, 80),
      actorRole: params.actor.role.slice(0, 32),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Non-fatal audit log warning:', err);
  }
}

// =============================================================================
// Real-time Subscriptions
// =============================================================================

export function subscribeReversalRequests(
  user: UserAccount,
  onData: (rows: ReversalRequestRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const isOversight =
    user.role === 'treasurer' ||
    user.role === 'assistant_treasurer' ||
    user.role === 'chairperson' ||
    user.role === 'secretary' ||
    user.role === 'admin';
  const q = isOversight
    ? collection(db, 'reversalRequests')
    : query(collection(db, 'reversalRequests'), where('memberUid', '==', user.uid));

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as ReversalRequestRecord) }))
        .sort((a, b) => (b.originalDate || '').localeCompare(a.originalDate || ''));
      onData(list);
    },
    (err) => {
      if (onError) onError(err);
      else console.warn('reversalRequests subscription error:', err);
    }
  );
}

export function subscribeTreasuryAccounts(
  onData: (rows: TreasuryAccountRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'treasuryAccounts'),
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as TreasuryAccountRecord) }));
      onData(list);
    },
    (err) => {
      if (onError) onError(err);
      else console.warn('treasuryAccounts subscription error:', err);
    }
  );
}

export function subscribeTreasuryCommands(
  user: UserAccount,
  onData: (rows: TreasuryCommandRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const isOversight =
    user.role === 'treasurer' ||
    user.role === 'assistant_treasurer' ||
    user.role === 'chairperson' ||
    user.role === 'secretary' ||
    user.role === 'admin';
  const q = isOversight
    ? collection(db, 'treasuryCommands')
    : query(collection(db, 'treasuryCommands'), where('recipientUid', '==', user.uid));

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as TreasuryCommandRecord) }))
        .sort((a, b) => (b.expiresAtIso || '').localeCompare(a.expiresAtIso || ''));
      onData(list);
    },
    (err) => {
      if (onError) onError(err);
      else console.warn('treasuryCommands subscription error:', err);
    }
  );
}

export function subscribeDisbursementBatches(
  onData: (rows: DisbursementBatchRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'disbursementBatches'),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as DisbursementBatchRecord) }))
        .sort((a, b) => (b.batchId || '').localeCompare(a.batchId || ''));
      onData(list);
    },
    (err) => {
      if (onError) onError(err);
      else console.warn('disbursementBatches subscription error:', err);
    }
  );
}

export function subscribeDisbursementItems(
  user: UserAccount,
  onData: (rows: DisbursementItemRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const isOversight =
    user.role === 'treasurer' ||
    user.role === 'assistant_treasurer' ||
    user.role === 'chairperson' ||
    user.role === 'secretary' ||
    user.role === 'admin';
  const q = isOversight
    ? collection(db, 'disbursementItems')
    : query(collection(db, 'disbursementItems'), where('memberUid', '==', user.uid));

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as DisbursementItemRecord) }))
        .sort((a, b) => (b.itemId || '').localeCompare(a.itemId || ''));
      onData(list);
    },
    (err) => {
      if (onError) onError(err);
      else console.warn('disbursementItems subscription error:', err);
    }
  );
}

export function subscribeReconciliationSnapshots(
  onData: (rows: ReconciliationSnapshotRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'reconciliationSnapshots'),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as ReconciliationSnapshotRecord) }))
        .sort((a, b) => (b.snapshotId || '').localeCompare(a.snapshotId || ''));
      onData(list);
    },
    (err) => {
      if (onError) onError(err);
      else console.warn('reconciliationSnapshots subscription error:', err);
    }
  );
}

// =============================================================================
// Part A: Reversal Requests (Dual Treasurer + Chairperson Approval)
// =============================================================================

export async function createReversalRequest(params: {
  member: UserAccount;
  originalEntityType: ReversalOriginalEntityType;
  originalEntityId: string;
  originalTxRef: string;
  originalAmountKes: number;
  originalCategory: string;
  originalDate: string;
  reason: string;
  recipientPhone?: string;
}): Promise<string> {
  const reasonCheck = validateReversalReason(params.reason);
  if (!reasonCheck.valid) {
    throw new Error(reasonCheck.error || 'Reason is required.');
  }
  const amount = roundKes(params.originalAmountKes);
  if (amount <= 0) {
    throw new Error('Original transaction amount must be greater than zero.');
  }

  // Duplicate pending request check per member + original entity
  const existingSnap = await getDocs(
    query(
      collection(db, 'reversalRequests'),
      where('memberUid', '==', params.member.uid),
      where('originalEntityId', '==', params.originalEntityId)
    )
  );
  const dup = existingSnap.docs.find((d) => {
    const st = String(d.data().status || '');
    return st === 'PENDING' || st === 'APPROVED' || st === 'PROCESSING' || st === 'REFUNDED';
  });
  if (dup) {
    throw new Error('A reversal request for this transaction already exists or was already refunded.');
  }

  const reversalId = makeUniqueFinancialId('REV');
  const payload = {
    reversalId,
    memberUid: params.member.uid,
    memberName: params.member.displayName,
    memberCode: params.member.memberCode || '',
    originalEntityType: params.originalEntityType,
    originalEntityId: params.originalEntityId,
    originalTxRef: (params.originalTxRef || '').trim().slice(0, 64),
    originalAmountKes: amount,
    originalCategory: (params.originalCategory || 'Contribution').trim().slice(0, 80),
    originalDate: (params.originalDate || getTodayNairobiIso()).slice(0, 24),
    reason: reasonCheck.trimmed,
    status: 'PENDING',
    treasurerDecision: makeEmptyDecision(),
    chairpersonDecision: makeEmptyDecision(),
    rejectionReason: '',
    authorizationId: '',
    commandId: '',
    linkedRefundTxId: '',
    refundMpesaCode: '',
    refundRecipientPhone: (params.recipientPhone || '').trim().slice(0, 32),
    failureReason: '',
    decisionHistorySummary: `[${nowIso()}] Submitted by ${params.member.displayName}: ${reasonCheck.trimmed}`,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'reversalRequests', reversalId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `reversalRequests/${reversalId}`);
  }

  await notifyUsersByRoles({
    roles: ['treasurer', 'assistant_treasurer', 'chairperson', 'secretary', 'admin'],
    sender: { uid: params.member.uid, name: params.member.displayName },
    category: 'compliance_alert',
    title: `Reversal Requested: ${formatKes(amount)}`,
    message: `${params.member.displayName} requested reversal of ${params.originalCategory} (${params.originalTxRef || params.originalEntityId}). Reason: ${reasonCheck.trimmed}`,
    relatedEntityType: 'reversal_request',
    relatedEntityId: reversalId,
    dedupePrefix: `REV_NEW_${reversalId}`,
    excludeUid: params.member.uid,
  });

  return reversalId;
}

export async function decideReversalRequest(params: {
  reversalId: string;
  actor: UserAccount;
  decision: 'approved' | 'rejected';
  note: string;
}): Promise<{ newStatus: string; commandId?: string }> {
  const isTreasurerSide =
    params.actor.role === 'treasurer' ||
    params.actor.role === 'assistant_treasurer' ||
    params.actor.role === 'admin';
  const isChairSide =
    params.actor.role === 'chairperson' || params.actor.role === 'admin';

  if (!isTreasurerSide && !isChairSide) {
    throw new Error('Only Treasurer or Chairperson may review reversal requests.');
  }

  const trimmedNote = (params.note || '').trim().slice(0, 300);
  if (params.decision === 'rejected' && !trimmedNote) {
    throw new Error('Please provide a reason when rejecting a reversal request.');
  }

  const revRef = doc(db, 'reversalRequests', params.reversalId);
  let outStatus = 'PENDING';
  let outCommandId = '';
  let targetMemberUid = '';
  let targetAmount = 0;

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(revRef);
      if (!snap.exists()) throw new Error('Reversal request not found.');
      const cur = snap.data() as ReversalRequestRecord;
      targetMemberUid = cur.memberUid;
      targetAmount = cur.originalAmountKes;

      if (cur.memberUid === params.actor.uid) {
        throw new Error('You cannot approve or reject your own reversal request.');
      }
      if (cur.status !== 'PENDING') {
        throw new Error(`Reversal request is already ${cur.status}.`);
      }

      const stamp = nowIso();
      const decisionObj = {
        status: params.decision,
        uid: params.actor.uid,
        name: params.actor.displayName,
        role: params.actor.role,
        note: trimmedNote,
        decidedAtIso: stamp,
      };

      let nextTreasurer = cur.treasurerDecision || makeEmptyDecision();
      let nextChair = cur.chairpersonDecision || makeEmptyDecision();

      if (params.actor.role === 'chairperson') {
        nextChair = decisionObj;
      } else if (params.actor.role === 'treasurer' || params.actor.role === 'assistant_treasurer') {
        nextTreasurer = decisionObj;
      } else {
        // Admin fills whichever slot is still pending (never both at once by same uid)
        if (nextTreasurer.status === 'pending') nextTreasurer = decisionObj;
        else if (nextChair.status === 'pending' && nextTreasurer.uid !== params.actor.uid) nextChair = decisionObj;
        else throw new Error('A second independent officer must complete the remaining approval.');
      }

      let nextStatus: ReversalRequestStatus = cur.status;
      let nextAuthId = cur.authorizationId || '';
      let nextCommandId = cur.commandId || '';
      let nextRejection = cur.rejectionReason || '';

      if (params.decision === 'rejected') {
        nextStatus = 'REJECTED';
        nextRejection = trimmedNote;
      } else if (
        nextTreasurer.status === 'approved' &&
        nextChair.status === 'approved' &&
        nextTreasurer.uid !== nextChair.uid
      ) {
        nextStatus = 'APPROVED';
        nextAuthId = makeUniqueFinancialId('AUTH');
        nextCommandId = makeUniqueFinancialId('CMD');
        outCommandId = nextCommandId;

        tx.set(doc(db, 'treasuryCommands', nextCommandId), {
          commandId: nextCommandId,
          commandType: 'REFUND_MEMBER',
          status: 'APPROVED',
          amountKes: cur.originalAmountKes,
          recipientUid: cur.memberUid,
          recipientName: cur.memberName,
          recipientPhone: cur.refundRecipientPhone || '',
          purpose: `Approved refund for ${cur.originalCategory} (${cur.originalTxRef || cur.originalEntityId})`,
          authorizationId: nextAuthId,
          requestedByUid: cur.memberUid,
          requestedByName: cur.memberName,
          requestedByRole: 'member',
          chairpersonDecision: nextChair,
          secretaryDecision: makeEmptyDecision(),
          requiresDualApproval: false,
          expiresAtIso: addHoursIso(COMMAND_DEFAULT_EXPIRY_HOURS),
          deviceAckAtIso: '',
          deviceIdLabel: '',
          verifiedMpesaCode: '',
          reportedBalanceKes: 0,
          linkedEntityType: 'reversal_request',
          linkedEntityId: cur.reversalId,
          linkedBatchId: '',
          linkedTxId: '',
          failureReason: '',
          reviewNote: trimmedNote,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      outStatus = nextStatus;
      const historyLine = `[${stamp}] ${params.actor.displayName} (${params.actor.role}): ${params.decision.toUpperCase()}${trimmedNote ? ` — ${trimmedNote}` : ''}`;
      tx.update(revRef, {
        status: nextStatus,
        treasurerDecision: nextTreasurer,
        chairpersonDecision: nextChair,
        rejectionReason: nextRejection,
        authorizationId: nextAuthId,
        commandId: nextCommandId,
        decisionHistorySummary: `${cur.decisionHistorySummary || ''}\n${historyLine}`.slice(-1000),
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `reversalRequests/${params.reversalId}`);
  }

  await writeOfficerAuditLog({
    action: `REVERSAL_${params.decision.toUpperCase()}`,
    entityType: 'reversal_request',
    entityId: params.reversalId,
    summary: `${params.actor.displayName} (${params.actor.role}) ${params.decision} reversal ${params.reversalId} (${formatKes(targetAmount)}). Status: ${outStatus}.`,
    actor: { uid: params.actor.uid, name: params.actor.displayName, role: params.actor.role },
  });

  if (targetMemberUid) {
    await notifySingleUser({
      targetUid: targetMemberUid,
      targetRole: 'member',
      sender: { uid: params.actor.uid, name: params.actor.displayName },
      category: 'compliance_alert',
      title: `Reversal ${outStatus === 'APPROVED' ? 'Approved' : outStatus === 'REJECTED' ? 'Rejected' : 'Reviewed'}`,
      message:
        outStatus === 'APPROVED'
          ? `Your reversal request (${formatKes(targetAmount)}) has been approved by both Treasurer and Chairperson and queued for verified refund.`
          : outStatus === 'REJECTED'
          ? `Your reversal request (${formatKes(targetAmount)}) was rejected. Reason: ${trimmedNote}`
          : `Your reversal request (${formatKes(targetAmount)}) received a review from ${params.actor.displayName}. Awaiting second independent approval.`,
      relatedEntityType: 'reversal_request',
      relatedEntityId: params.reversalId,
      dedupeKey: `REV_${params.reversalId}_${outStatus}_${params.actor.role}`,
    });
  }

  return { newStatus: outStatus, commandId: outCommandId || undefined };
}

export async function confirmReversalRefundExecution(params: {
  reversalId: string;
  actor: UserAccount;
  mpesaCode: string;
  outcome: 'REFUNDED' | 'FAILED';
  note: string;
}): Promise<string> {
  if (
    params.actor.role !== 'treasurer' &&
    params.actor.role !== 'assistant_treasurer' &&
    params.actor.role !== 'admin'
  ) {
    throw new Error('Only the Treasurer may confirm refund execution.');
  }
  const cleanCode = normalizeMpesaCode(params.mpesaCode);
  if (params.outcome === 'REFUNDED' && cleanCode.length < 5) {
    throw new Error('A valid outgoing M-Pesa confirmation code is required to mark refunded.');
  }

  const revRef = doc(db, 'reversalRequests', params.reversalId);
  let refundTxId = '';
  let memberUid = '';
  let amount = 0;

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(revRef);
      if (!snap.exists()) throw new Error('Reversal request not found.');
      const cur = snap.data() as ReversalRequestRecord;
      memberUid = cur.memberUid;
      amount = cur.originalAmountKes;

      if (cur.status !== 'APPROVED' && cur.status !== 'PROCESSING') {
        throw new Error(`Cannot confirm refund when status is ${cur.status}.`);
      }

      const stamp = nowIso();
      if (params.outcome === 'REFUNDED') {
        refundTxId = makeUniqueFinancialId('TX-REF');
        // Record as a separate linked reversal transaction — NEVER delete/overwrite original record!
        tx.set(doc(db, 'transactions', refundTxId), {
          memberUid: cur.memberUid,
          memberName: cur.memberName,
          transactionDate: getTodayNairobiIso(),
          type: 'reversal',
          direction: 'debit',
          fundCategory: 'individual_savings',
          amountKes: cur.originalAmountKes,
          referenceNumber: cleanCode,
          receiptNumber: '',
          description: `Approved refund for ${cur.reversalId} (Original ref: ${cur.originalTxRef || cur.originalEntityId})`,
          manualEntryNotice: 'Linked refund entry — original transaction preserved.',
          status: 'posted',
          reversalOfId: cur.originalEntityId,
          actorUid: params.actor.uid,
          actorName: params.actor.displayName,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        tx.update(revRef, {
          status: 'REFUNDED',
          linkedRefundTxId: refundTxId,
          refundMpesaCode: cleanCode,
          decisionHistorySummary: `${cur.decisionHistorySummary || ''}\n[${stamp}] Refund verified (${cleanCode}) by ${params.actor.displayName}`.slice(-1000),
          updatedAt: serverTimestamp(),
        });

        if (cur.commandId) {
          tx.update(doc(db, 'treasuryCommands', cur.commandId), {
            status: 'COMPLETED',
            verifiedMpesaCode: cleanCode,
            linkedTxId: refundTxId,
            reviewNote: (params.note || '').trim().slice(0, 300),
            updatedAt: serverTimestamp(),
          });
        }
      } else {
        tx.update(revRef, {
          status: 'FAILED',
          failureReason: (params.note || 'Refund execution failed verification').slice(0, 300),
          decisionHistorySummary: `${cur.decisionHistorySummary || ''}\n[${stamp}] Refund FAILED: ${(params.note || '').slice(0, 120)}`.slice(-1000),
          updatedAt: serverTimestamp(),
        });
        if (cur.commandId) {
          tx.update(doc(db, 'treasuryCommands', cur.commandId), {
            status: 'FAILED',
            failureReason: (params.note || 'Refund execution failed verification').slice(0, 300),
            updatedAt: serverTimestamp(),
          });
        }
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `reversalRequests/${params.reversalId}`);
  }

  await writeOfficerAuditLog({
    action: `REVERSAL_${params.outcome}`,
    entityType: 'reversal_request',
    entityId: params.reversalId,
    summary: `Refund ${params.outcome} for ${params.reversalId} (${formatKes(amount)}). M-Pesa ref: ${cleanCode || 'N/A'}.`,
    actor: { uid: params.actor.uid, name: params.actor.displayName, role: params.actor.role },
  });

  if (memberUid) {
    await notifySingleUser({
      targetUid: memberUid,
      targetRole: 'member',
      sender: { uid: params.actor.uid, name: params.actor.displayName },
      category: 'compliance_alert',
      title: params.outcome === 'REFUNDED' ? `Refund Sent: ${formatKes(amount)}` : 'Refund Execution Failed',
      message:
        params.outcome === 'REFUNDED'
          ? `Your approved refund of ${formatKes(amount)} has been verified (M-Pesa Ref: ${cleanCode}). Original transaction remains intact in audit history.`
          : `Your approved refund could not be completed and was flagged for review: ${(params.note || 'Pending retry').slice(0, 200)}`,
      relatedEntityType: 'reversal_request',
      relatedEntityId: params.reversalId,
      dedupeKey: `REV_EXEC_${params.reversalId}_${params.outcome}`,
    });
  }

  return refundTxId;
}

// =============================================================================
// Part B & C: Treasury Commands & M-Shwari Operations
// =============================================================================

export async function createTreasuryCommand(params: {
  actor: UserAccount;
  commandType: TreasuryCommandType;
  amountKes: number;
  purpose: string;
  recipientUid?: string;
  recipientName?: string;
  recipientPhone?: string;
}): Promise<string> {
  if (
    params.actor.role !== 'treasurer' &&
    params.actor.role !== 'assistant_treasurer' &&
    params.actor.role !== 'admin'
  ) {
    throw new Error('Only Treasurer may create treasury operation commands.');
  }

  const isBalanceCheck = params.commandType === 'CHECK_MSHWARI_BALANCE';
  const amount = isBalanceCheck ? 0 : roundKes(params.amountKes);
  if (!isBalanceCheck && amount <= 0) {
    throw new Error('Amount must be greater than zero.');
  }

  const trimmedPurpose = (params.purpose || '').trim().slice(0, 300);
  if (!trimmedPurpose) {
    throw new Error('Please provide a clear purpose for this treasury command.');
  }

  const requiresDualApproval = params.commandType === 'WITHDRAW_FROM_MSHWARI';
  const initialStatus = requiresDualApproval ? 'AWAITING_APPROVAL' : 'QUEUED';
  const commandId = makeUniqueFinancialId('CMD');

  try {
    await setDoc(doc(db, 'treasuryCommands', commandId), {
      commandId,
      commandType: params.commandType,
      status: initialStatus,
      amountKes: amount,
      recipientUid: params.recipientUid || '',
      recipientName: (params.recipientName || 'GROUP').slice(0, 80),
      recipientPhone: (params.recipientPhone || '').trim().slice(0, 32),
      purpose: trimmedPurpose,
      authorizationId: '',
      requestedByUid: params.actor.uid,
      requestedByName: params.actor.displayName,
      requestedByRole: params.actor.role,
      chairpersonDecision: makeEmptyDecision(),
      secretaryDecision: makeEmptyDecision(),
      requiresDualApproval,
      expiresAtIso: addHoursIso(COMMAND_DEFAULT_EXPIRY_HOURS),
      deviceAckAtIso: '',
      deviceIdLabel: '',
      verifiedMpesaCode: '',
      reportedBalanceKes: 0,
      linkedEntityType: 'treasury_operation',
      linkedEntityId: commandId,
      linkedBatchId: '',
      linkedTxId: '',
      failureReason: '',
      reviewNote: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `treasuryCommands/${commandId}`);
  }

  await writeOfficerAuditLog({
    action: `CMD_CREATED_${params.commandType}`,
    entityType: 'treasury_command',
    entityId: commandId,
    summary: `${params.actor.displayName} created ${params.commandType} command (${formatKes(amount)}). Status: ${initialStatus}.`,
    actor: { uid: params.actor.uid, name: params.actor.displayName, role: params.actor.role },
  });

  if (requiresDualApproval) {
    await notifyUsersByRoles({
      roles: ['chairperson', 'secretary', 'admin'],
      sender: { uid: params.actor.uid, name: params.actor.displayName },
      category: 'compliance_alert',
      title: `M-Shwari Withdrawal Approval Needed: ${formatKes(amount)}`,
      message: `${params.actor.displayName} requested M-Shwari withdrawal of ${formatKes(amount)}. Purpose: ${trimmedPurpose}. Requires independent Chairperson AND Secretary approval.`,
      relatedEntityType: 'treasury_command',
      relatedEntityId: commandId,
      dedupePrefix: `CMD_WD_${commandId}`,
      excludeUid: params.actor.uid,
    });
  }

  return commandId;
}

export async function decideMshwariWithdrawalCommand(params: {
  commandId: string;
  actor: UserAccount;
  decision: 'approved' | 'rejected';
  note: string;
}): Promise<string> {
  const isChair = params.actor.role === 'chairperson' || params.actor.role === 'admin';
  const isSec = params.actor.role === 'secretary' || params.actor.role === 'admin';
  if (!isChair && !isSec) {
    throw new Error('Only Chairperson or Secretary may approve M-Shwari withdrawals.');
  }

  const trimmedNote = (params.note || '').trim().slice(0, 300);
  if (params.decision === 'rejected' && !trimmedNote) {
    throw new Error('Please provide a reason when rejecting a withdrawal.');
  }

  const cmdRef = doc(db, 'treasuryCommands', params.commandId);
  let outStatus = 'AWAITING_APPROVAL';
  let requesterUid = '';
  let amount = 0;

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(cmdRef);
      if (!snap.exists()) throw new Error('Command not found.');
      const cur = snap.data() as TreasuryCommandRecord;
      requesterUid = cur.requestedByUid;
      amount = cur.amountKes;

      if (cur.commandType !== 'WITHDRAW_FROM_MSHWARI') {
        throw new Error('Dual approval applies only to M-Shwari withdrawal commands.');
      }
      if (cur.requestedByUid === params.actor.uid) {
        throw new Error('Requester cannot approve their own withdrawal command.');
      }
      if (cur.status !== 'AWAITING_APPROVAL') {
        throw new Error(`Command status is already ${cur.status}.`);
      }

      const decisionObj = {
        status: params.decision,
        uid: params.actor.uid,
        name: params.actor.displayName,
        role: params.actor.role,
        note: trimmedNote,
        decidedAtIso: nowIso(),
      };

      let nextChair = cur.chairpersonDecision || makeEmptyDecision();
      let nextSec = cur.secretaryDecision || makeEmptyDecision();

      if (params.actor.role === 'chairperson') nextChair = decisionObj;
      else if (params.actor.role === 'secretary') nextSec = decisionObj;
      else {
        if (nextChair.status === 'pending') nextChair = decisionObj;
        else if (nextSec.status === 'pending' && nextChair.uid !== params.actor.uid) nextSec = decisionObj;
        else throw new Error('Second independent officer required.');
      }

      let nextStatus: TreasuryCommandStatus = cur.status;
      let nextAuthId = cur.authorizationId || '';

      if (params.decision === 'rejected') {
        nextStatus = 'CANCELLED';
      } else if (
        nextChair.status === 'approved' &&
        nextSec.status === 'approved' &&
        nextChair.uid !== nextSec.uid
      ) {
        nextStatus = 'APPROVED';
        nextAuthId = makeUniqueFinancialId('AUTH-W');
      }

      outStatus = nextStatus;
      tx.update(cmdRef, {
        status: nextStatus,
        chairpersonDecision: nextChair,
        secretaryDecision: nextSec,
        authorizationId: nextAuthId,
        reviewNote: trimmedNote,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `treasuryCommands/${params.commandId}`);
  }

  await writeOfficerAuditLog({
    action: `MSHWARI_WITHDRAW_${params.decision.toUpperCase()}`,
    entityType: 'treasury_command',
    entityId: params.commandId,
    summary: `${params.actor.displayName} (${params.actor.role}) ${params.decision} M-Shwari withdrawal ${params.commandId} (${formatKes(amount)}). Status: ${outStatus}.`,
    actor: { uid: params.actor.uid, name: params.actor.displayName, role: params.actor.role },
  });

  if (requesterUid) {
    await notifySingleUser({
      targetUid: requesterUid,
      targetRole: 'treasurer',
      sender: { uid: params.actor.uid, name: params.actor.displayName },
      category: 'compliance_alert',
      title: `M-Shwari Withdrawal ${outStatus}`,
      message: `Withdrawal ${params.commandId} (${formatKes(amount)}) was ${params.decision} by ${params.actor.displayName}. Current status: ${outStatus}.`,
      relatedEntityType: 'treasury_command',
      relatedEntityId: params.commandId,
      dedupeKey: `CMD_WD_DEC_${params.commandId}_${params.actor.role}`,
    });
  }

  return outStatus;
}

export async function recordConfirmedTreasuryBalance(params: {
  actor: UserAccount;
  accountId: TreasuryAccountId;
  confirmedBalanceKes: number;
  source: string;
  mpesaCode?: string;
  commandId?: string;
  inquiryFailedWarning?: string;
}): Promise<void> {
  if (
    params.actor.role !== 'treasurer' &&
    params.actor.role !== 'assistant_treasurer' &&
    params.actor.role !== 'admin'
  ) {
    throw new Error('Only Treasurer may record confirmed external account balances.');
  }

  const label =
    params.accountId === 'mpesa_main' ? 'M-Pesa Main Account' : 'M-Shwari General Savings';
  const ref = doc(db, 'treasuryAccounts', params.accountId);

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const existing = snap.exists() ? (snap.data() as TreasuryAccountRecord) : null;

      if (params.inquiryFailedWarning) {
        // Retain previous confirmed balance + store warning on failed inquiry!
        tx.set(ref, {
          accountId: params.accountId,
          accountLabel: label,
          confirmedBalanceKes: existing?.confirmedBalanceKes ?? 0,
          hasConfirmedBalance: existing?.hasConfirmedBalance ?? false,
          source: existing?.source || params.source.slice(0, 120),
          lastConfirmedAtIso: existing?.lastConfirmedAtIso || '',
          confirmedByUid: existing?.confirmedByUid || '',
          confirmedByName: existing?.confirmedByName || '',
          lastInquiryStatus: 'failed',
          lastWarning: params.inquiryFailedWarning.slice(0, 300),
          lastCommandId: params.commandId || existing?.lastCommandId || '',
          lastMpesaCode: existing?.lastMpesaCode || '',
          updatedAt: serverTimestamp(),
        });
      } else {
        const cleanBal = roundKes(params.confirmedBalanceKes);
        if (cleanBal < 0) throw new Error('Confirmed balance cannot be negative.');
        tx.set(ref, {
          accountId: params.accountId,
          accountLabel: label,
          confirmedBalanceKes: cleanBal,
          hasConfirmedBalance: true,
          source: params.source.trim().slice(0, 120) || 'Safaricom SMS / Manual Inquiry',
          lastConfirmedAtIso: nowIso(),
          confirmedByUid: params.actor.uid,
          confirmedByName: params.actor.displayName,
          lastInquiryStatus: 'confirmed',
          lastWarning: '',
          lastCommandId: params.commandId || '',
          lastMpesaCode: normalizeMpesaCode(params.mpesaCode),
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `treasuryAccounts/${params.accountId}`);
  }

  await writeOfficerAuditLog({
    action: params.inquiryFailedWarning ? 'TREASURY_INQUIRY_FAILED' : 'TREASURY_BALANCE_CONFIRMED',
    entityType: 'treasury_account',
    entityId: params.accountId,
    summary: params.inquiryFailedWarning
      ? `${label} inquiry failed (retained prior balance). Warning: ${params.inquiryFailedWarning}`
      : `${label} confirmed at ${formatKes(params.confirmedBalanceKes)} from ${params.source}.`,
    actor: { uid: params.actor.uid, name: params.actor.displayName, role: params.actor.role },
  });
}

export async function recordVerifiedTreasuryCommandResult(params: {
  commandId: string;
  actor: UserAccount;
  outcome: 'COMPLETED' | 'FAILED' | 'CANCELLED';
  verifiedMpesaCode?: string;
  reportedBalanceKes?: number;
  note?: string;
}): Promise<void> {
  if (
    params.actor.role !== 'treasurer' &&
    params.actor.role !== 'assistant_treasurer' &&
    params.actor.role !== 'admin'
  ) {
    throw new Error('Only Treasurer may confirm or cancel treasury command execution.');
  }

  const cmdRef = doc(db, 'treasuryCommands', params.commandId);
  let cmdData: TreasuryCommandRecord | null = null;
  let linkedTxId = '';

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(cmdRef);
      if (!snap.exists()) throw new Error('Treasury command not found.');
      const cur = snap.data() as TreasuryCommandRecord;
      cmdData = cur;

      if (params.outcome === 'COMPLETED') {
        const check = canExecuteTreasuryCommand(cur);
        if (!check.allowed) {
          throw new Error(check.reason || 'Command cannot be executed.');
        }

        const cleanCode = normalizeMpesaCode(params.verifiedMpesaCode);
        if (cur.commandType !== 'CHECK_MSHWARI_BALANCE' && cleanCode.length < 5) {
          throw new Error('Verified M-Pesa confirmation code is required.');
        }

        if (cur.commandType === 'DEPOSIT_TO_MSHWARI') {
          linkedTxId = makeUniqueFinancialId('TX-MSW');
          tx.set(doc(db, 'transactions', linkedTxId), {
            memberUid: 'GROUP',
            memberName: 'Success Allies Group',
            transactionDate: getTodayNairobiIso(),
            type: 'mshwari_deposit',
            direction: 'debit',
            fundCategory: 'mshwari_holding',
            amountKes: cur.amountKes,
            referenceNumber: cleanCode,
            receiptNumber: '',
            description: `Verified M-Shwari deposit (${cur.commandId}): ${cur.purpose}`,
            manualEntryNotice: 'Confirmed via Ally Treasurer / SMS verification.',
            status: 'posted',
            reversalOfId: '',
            actorUid: params.actor.uid,
            actorName: params.actor.displayName,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else if (cur.commandType === 'WITHDRAW_FROM_MSHWARI') {
          linkedTxId = makeUniqueFinancialId('TX-MWD');
          tx.set(doc(db, 'transactions', linkedTxId), {
            memberUid: 'GROUP',
            memberName: 'Success Allies Group',
            transactionDate: getTodayNairobiIso(),
            type: 'withdrawal',
            direction: 'credit',
            fundCategory: 'mshwari_holding',
            amountKes: cur.amountKes,
            referenceNumber: cleanCode,
            receiptNumber: '',
            description: `Authorized M-Shwari withdrawal (${cur.authorizationId}): ${cur.purpose}`,
            manualEntryNotice: 'Dual Chairperson+Secretary authorized.',
            status: 'posted',
            reversalOfId: '',
            actorUid: params.actor.uid,
            actorName: params.actor.displayName,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        tx.update(cmdRef, {
          status: 'COMPLETED',
          verifiedMpesaCode: cleanCode,
          reportedBalanceKes:
            typeof params.reportedBalanceKes === 'number'
              ? roundKes(params.reportedBalanceKes)
              : cur.reportedBalanceKes || 0,
          linkedTxId: linkedTxId || cur.linkedTxId || '',
          reviewNote: (params.note || '').slice(0, 300),
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.update(cmdRef, {
          status: params.outcome,
          failureReason: (params.note || `Marked ${params.outcome}`).slice(0, 300),
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `treasuryCommands/${params.commandId}`);
  }

  if (cmdData) {
    const c = cmdData as TreasuryCommandRecord;
    if (c.commandType === 'CHECK_MSHWARI_BALANCE') {
      if (params.outcome === 'COMPLETED' && typeof params.reportedBalanceKes === 'number') {
        await recordConfirmedTreasuryBalance({
          actor: params.actor,
          accountId: 'mshwari_savings',
          confirmedBalanceKes: params.reportedBalanceKes,
          source: `Confirmed M-Shwari Inquiry (${params.commandId})`,
          commandId: params.commandId,
        });
      } else if (params.outcome === 'FAILED') {
        await recordConfirmedTreasuryBalance({
          actor: params.actor,
          accountId: 'mshwari_savings',
          confirmedBalanceKes: 0,
          source: `Failed Inquiry (${params.commandId})`,
          commandId: params.commandId,
          inquiryFailedWarning: params.note || 'M-Shwari balance inquiry failed. Prior confirmed balance retained.',
        });
      }
    }
  }

  await writeOfficerAuditLog({
    action: `CMD_${params.outcome}`,
    entityType: 'treasury_command',
    entityId: params.commandId,
    summary: `Command ${params.commandId} marked ${params.outcome} by ${params.actor.displayName}.`,
    actor: { uid: params.actor.uid, name: params.actor.displayName, role: params.actor.role },
  });
}

// =============================================================================
// Part D: Savings & Loan Disbursement Centre
// =============================================================================

export const DISBURSEMENT_INTER_PAYMENT_DELAY_SECONDS = 60;

export async function createSavingsDisbursementBatch(params: {
  actor: UserAccount;
  title: string;
  distributionMode: DisbursementDistributionMode;
  availableFundsSnapshotKes: number;
  authorizationNote: string;
  phoneVerifiedByTreasurer: boolean;
  recipients: Array<{
    memberUid: string;
    memberName: string;
    memberCode: string;
    recipientPhone: string;
    amountKes: number;
  }>;
}): Promise<string> {
  if (
    params.actor.role !== 'treasurer' &&
    params.actor.role !== 'assistant_treasurer' &&
    params.actor.role !== 'admin'
  ) {
    throw new Error('Only Treasurer may create disbursement batches.');
  }

  if (!params.phoneVerifiedByTreasurer) {
    throw new Error(
      'Confirm that you have verified with each selected member that their Profile & Security phone number is active and correct before disbursing.'
    );
  }

  const validRecipients = params.recipients.filter((r) => r.amountKes > 0);
  if (validRecipients.length === 0) {
    throw new Error('Select at least one member with a positive disbursement amount.');
  }

  const missingPhones = validRecipients.filter((r) => (r.recipientPhone || '').trim().length < 9);
  if (missingPhones.length > 0) {
    throw new Error(
      `Missing Profile & Security phone number for: ${missingPhones.map((m) => m.memberName).join(', ')}. Members must update their phone in Profile & Security before disbursement.`
    );
  }

  const totalKes = roundKes(validRecipients.reduce((s, r) => s + r.amountKes, 0));
  if (totalKes > roundKes(params.availableFundsSnapshotKes)) {
    throw new Error(
      `Total batch (${formatKes(totalKes)}) exceeds available authorized funds (${formatKes(params.availableFundsSnapshotKes)}).`
    );
  }

  const batchId = makeUniqueFinancialId('BATCH-SAV');
  const authId = makeUniqueFinancialId('AUTH-SAV');
  const verifiedAtIso = nowIso();
  const baseMs = Date.now();
  const batch = writeBatch(db);

  batch.set(doc(db, 'disbursementBatches', batchId), {
    batchId,
    batchType: 'savings',
    distributionMode: params.distributionMode,
    title: (params.title || 'Savings Disbursement').trim().slice(0, 140),
    totalAmountKes: totalKes,
    recipientCount: validRecipients.length,
    availableFundsSnapshotKes: roundKes(params.availableFundsSnapshotKes),
    authorizationId: authId,
    authorizationNote: (params.authorizationNote || '').trim().slice(0, 300),
    status: 'PENDING',
    createdByUid: params.actor.uid,
    createdByName: params.actor.displayName,
    chairpersonDecision: makeEmptyDecision(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  validRecipients.forEach((r, idx) => {
    const itemId = makeUniqueFinancialId('DI');
    const commandId = makeUniqueFinancialId('CMD');
    const amt = roundKes(r.amountKes);
    const delayAfterPrevSeconds = idx === 0 ? 0 : DISBURSEMENT_INTER_PAYMENT_DELAY_SECONDS;
    const scheduledAtIso = new Date(
      baseMs + idx * DISBURSEMENT_INTER_PAYMENT_DELAY_SECONDS * 1000
    ).toISOString();

    batch.set(doc(db, 'disbursementItems', itemId), {
      itemId,
      batchId,
      batchType: 'savings',
      memberUid: r.memberUid,
      memberName: r.memberName,
      memberCode: r.memberCode || '',
      recipientPhone: r.recipientPhone.trim(),
      amountKes: amt,
      loanId: '',
      commandId,
      status: 'PENDING',
      verifiedMpesaCode: '',
      linkedTxId: '',
      failureReason: '',
      reviewedByUid: '',
      reviewedByName: '',
      sequenceIndex: idx,
      delayAfterPrevSeconds,
      scheduledAtIso,
      phoneVerifiedByTreasurer: true,
      phoneVerifiedAtIso: verifiedAtIso,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'treasuryCommands', commandId), {
      commandId,
      commandType: 'DISBURSE_SAVINGS',
      status: 'QUEUED',
      amountKes: amt,
      recipientUid: r.memberUid,
      recipientName: r.memberName,
      recipientPhone: r.recipientPhone.trim(),
      purpose: `${params.title || 'Savings Disbursement'} [Batch ${batchId} • #${idx + 1}/${validRecipients.length} • ${delayAfterPrevSeconds === 0 ? 'Immediate' : '+60s after prev'}]`,
      authorizationId: authId,
      requestedByUid: params.actor.uid,
      requestedByName: params.actor.displayName,
      requestedByRole: params.actor.role,
      chairpersonDecision: makeEmptyDecision(),
      secretaryDecision: makeEmptyDecision(),
      requiresDualApproval: false,
      expiresAtIso: addHoursIso(COMMAND_DEFAULT_EXPIRY_HOURS),
      deviceAckAtIso: '',
      deviceIdLabel: '',
      verifiedMpesaCode: '',
      reportedBalanceKes: 0,
      linkedEntityType: 'disbursement_item',
      linkedEntityId: itemId,
      linkedBatchId: batchId,
      linkedTxId: '',
      failureReason: '',
      reviewNote: '',
      sequenceIndex: idx,
      delayAfterPrevSeconds,
      scheduledAtIso,
      phoneVerifiedByTreasurer: true,
      phoneVerifiedAtIso: verifiedAtIso,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `disbursementBatches/${batchId}`);
  }

  await writeOfficerAuditLog({
    action: 'SAVINGS_DISBURSEMENT_BATCH_CREATED',
    entityType: 'disbursement_batch',
    entityId: batchId,
    summary: `Savings batch ${batchId} created for ${validRecipients.length} member(s), totaling ${formatKes(totalKes)} (1-minute spacing between payouts, profile phones verified by Treasurer).`,
    actor: { uid: params.actor.uid, name: params.actor.displayName, role: params.actor.role },
  });

  await notifyUsersByRoles({
    roles: ['chairperson', 'secretary', 'admin'],
    sender: { uid: params.actor.uid, name: params.actor.displayName },
    category: 'loan_disbursement',
    title: `Savings Disbursement Batch Queued: ${formatKes(totalKes)}`,
    message: `${params.actor.displayName} queued savings disbursements for ${validRecipients.length} member(s) using verified Profile & Security phone numbers with 1-minute spacing between payments.`,
    relatedEntityType: 'disbursement_batch',
    relatedEntityId: batchId,
    dedupePrefix: `BATCH_SAV_${batchId}`,
    excludeUid: params.actor.uid,
  });

  return batchId;
}

export async function createLoanDisbursementItem(params: {
  actor: UserAccount;
  groupConfig: GroupConfig;
  loanId: string;
  memberUid: string;
  memberName: string;
  memberCode: string;
  recipientPhone: string;
  amountKes: number;
  authorizationNote: string;
  phoneVerifiedByTreasurer: boolean;
  sequenceIndex?: number;
}): Promise<string> {
  if (
    params.actor.role !== 'treasurer' &&
    params.actor.role !== 'assistant_treasurer' &&
    params.actor.role !== 'admin'
  ) {
    throw new Error('Only Treasurer may queue loan disbursements.');
  }

  if (!params.phoneVerifiedByTreasurer) {
    throw new Error(
      'Confirm that you have verified with the member that their Profile & Security phone number is active and correct before disbursing.'
    );
  }

  if ((params.recipientPhone || '').trim().length < 9) {
    throw new Error(
      `Missing Profile & Security phone number for ${params.memberName}. Member must update their phone in Profile & Security before loan disbursement.`
    );
  }

  const gate = isLoanDisbursementWindowOpen(params.groupConfig);
  if (!gate.open) {
    throw new Error(gate.message);
  }

  const amt = roundKes(params.amountKes);
  if (amt <= 0) throw new Error('Loan amount must be positive.');

  const batchId = makeUniqueFinancialId('BATCH-LN');
  const itemId = makeUniqueFinancialId('DI-LN');
  const commandId = makeUniqueFinancialId('CMD-LN');
  const authId = makeUniqueFinancialId('AUTH-LN');
  const verifiedAtIso = nowIso();
  const seqIdx = typeof params.sequenceIndex === 'number' && params.sequenceIndex >= 0 ? params.sequenceIndex : 0;
  const delayAfterPrevSeconds = seqIdx === 0 ? 0 : DISBURSEMENT_INTER_PAYMENT_DELAY_SECONDS;
  const scheduledAtIso = new Date(
    Date.now() + seqIdx * DISBURSEMENT_INTER_PAYMENT_DELAY_SECONDS * 1000
  ).toISOString();

  const batch = writeBatch(db);
  batch.set(doc(db, 'disbursementBatches', batchId), {
    batchId,
    batchType: 'loan',
    distributionMode: 'approved_loan',
    title: `Approved Loan Disbursement — ${params.memberName}`,
    totalAmountKes: amt,
    recipientCount: 1,
    availableFundsSnapshotKes: amt,
    authorizationId: authId,
    authorizationNote: (params.authorizationNote || '').trim().slice(0, 300),
    status: 'PENDING',
    createdByUid: params.actor.uid,
    createdByName: params.actor.displayName,
    chairpersonDecision: makeEmptyDecision(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'disbursementItems', itemId), {
    itemId,
    batchId,
    batchType: 'loan',
    memberUid: params.memberUid,
    memberName: params.memberName,
    memberCode: params.memberCode || '',
    recipientPhone: params.recipientPhone.trim(),
    amountKes: amt,
    loanId: params.loanId,
    commandId,
    status: 'PENDING',
    verifiedMpesaCode: '',
    linkedTxId: '',
    failureReason: '',
    reviewedByUid: '',
    reviewedByName: '',
    sequenceIndex: seqIdx,
    delayAfterPrevSeconds,
    scheduledAtIso,
    phoneVerifiedByTreasurer: true,
    phoneVerifiedAtIso: verifiedAtIso,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'treasuryCommands', commandId), {
    commandId,
    commandType: 'DISBURSE_LOAN',
    status: 'QUEUED',
    amountKes: amt,
    recipientUid: params.memberUid,
    recipientName: params.memberName,
    recipientPhone: params.recipientPhone.trim(),
    purpose: `Loan Disbursement (${params.loanId}) [Batch ${batchId}]`,
    authorizationId: authId,
    requestedByUid: params.actor.uid,
    requestedByName: params.actor.displayName,
    requestedByRole: params.actor.role,
    chairpersonDecision: makeEmptyDecision(),
    secretaryDecision: makeEmptyDecision(),
    requiresDualApproval: false,
    expiresAtIso: addHoursIso(COMMAND_DEFAULT_EXPIRY_HOURS),
    deviceAckAtIso: '',
    deviceIdLabel: '',
    verifiedMpesaCode: '',
    reportedBalanceKes: 0,
    linkedEntityType: 'loan',
    linkedEntityId: params.loanId,
    linkedBatchId: batchId,
    linkedTxId: '',
    failureReason: '',
    reviewNote: '',
    sequenceIndex: seqIdx,
    delayAfterPrevSeconds,
    scheduledAtIso,
    phoneVerifiedByTreasurer: true,
    phoneVerifiedAtIso: verifiedAtIso,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `disbursementItems/${itemId}`);
  }

  await writeOfficerAuditLog({
    action: 'LOAN_DISBURSEMENT_QUEUED',
    entityType: 'disbursement_item',
    entityId: itemId,
    summary: `Approved loan ${params.loanId} (${formatKes(amt)}) queued for ${params.memberName} (profile phone verified by Treasurer).`,
    actor: { uid: params.actor.uid, name: params.actor.displayName, role: params.actor.role },
  });

  return itemId;
}

export async function confirmDisbursementItemResult(params: {
  itemId: string;
  actor: UserAccount;
  outcome: 'COMPLETED' | 'FAILED' | 'REJECTED';
  verifiedMpesaCode?: string;
  note?: string;
}): Promise<string> {
  if (
    params.actor.role !== 'treasurer' &&
    params.actor.role !== 'assistant_treasurer' &&
    params.actor.role !== 'admin'
  ) {
    throw new Error('Only Treasurer may confirm per-recipient disbursement results.');
  }

  const cleanCode = normalizeMpesaCode(params.verifiedMpesaCode);
  if (params.outcome === 'COMPLETED' && cleanCode.length < 5) {
    throw new Error('A valid outgoing M-Pesa confirmation code is required.');
  }

  const itemRef = doc(db, 'disbursementItems', params.itemId);
  let txId = '';
  let memberUid = '';
  let amount = 0;
  let batchType: 'savings' | 'loan' = 'savings';
  const batchTypeRef = { value: 'savings' as 'savings' | 'loan' };

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(itemRef);
      if (!snap.exists()) throw new Error('Disbursement item not found.');
      const cur = snap.data() as DisbursementItemRecord;
      memberUid = cur.memberUid;
      amount = cur.amountKes;
      batchType = cur.batchType;
      batchTypeRef.value = cur.batchType;

      if (cur.status === 'COMPLETED' || cur.status === 'DISBURSED') {
        throw new Error('This recipient disbursement is already marked completed.');
      }

      if (params.outcome === 'COMPLETED') {
        const lockRef = doc(db, 'mpesaReceiptLocks', cleanCode);
        const lockSnap = await tx.get(lockRef);
        if (lockSnap.exists()) {
          const existing = lockSnap.data() as { receiptNumber?: string };
          throw new Error(
            `DUPLICATE_MPESA_TRANSACTION: M-Pesa code ${cleanCode} was already locked to ${
              existing.receiptNumber || 'another transaction'
            }. Double payout blocked.`
          );
        }

        txId = makeUniqueFinancialId(cur.batchType === 'loan' ? 'TX-LD' : 'TX-SD');
        const disbursementReceiptRef = `SA-DISB-${cleanCode.slice(0, 12)}`.slice(0, 40);

        tx.set(lockRef, {
          mpesaReference: cleanCode,
          receiptNumber: disbursementReceiptRef,
          memberUid: cur.memberUid,
          amountKes: cur.amountKes,
          issuedByUid: params.actor.uid,
          createdAt: serverTimestamp(),
        });

        tx.set(doc(db, 'transactions', txId), {
          memberUid: cur.memberUid,
          memberName: cur.memberName,
          transactionDate: getTodayNairobiIso(),
          type: cur.batchType === 'loan' ? 'loan_disbursement' : 'withdrawal',
          direction: 'debit',
          fundCategory: cur.batchType === 'loan' ? 'loan_receivable' : 'individual_savings',
          amountKes: cur.amountKes,
          referenceNumber: cleanCode,
          receiptNumber: disbursementReceiptRef,
          description: `${cur.batchType === 'loan' ? 'Loan' : 'Savings'} disbursement verified [Disbursement Batch ${cur.batchId}]`,
          manualEntryNotice: 'Per-recipient verified disbursement (receipt-locked).',
          status: 'posted',
          reversalOfId: '',
          actorUid: params.actor.uid,
          actorName: params.actor.displayName,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        tx.update(itemRef, {
          status: 'COMPLETED',
          verifiedMpesaCode: cleanCode,
          linkedTxId: txId,
          reviewedByUid: params.actor.uid,
          reviewedByName: params.actor.displayName,
          updatedAt: serverTimestamp(),
        });

        if (cur.commandId) {
          tx.update(doc(db, 'treasuryCommands', cur.commandId), {
            status: 'COMPLETED',
            verifiedMpesaCode: cleanCode,
            linkedTxId: txId,
            updatedAt: serverTimestamp(),
          });
        }
      } else {
        tx.update(itemRef, {
          status: params.outcome,
          failureReason: (params.note || `Marked ${params.outcome} for review before retry`).slice(0, 300),
          reviewedByUid: params.actor.uid,
          reviewedByName: params.actor.displayName,
          updatedAt: serverTimestamp(),
        });

        if (cur.commandId) {
          tx.update(doc(db, 'treasuryCommands', cur.commandId), {
            status: params.outcome === 'REJECTED' ? 'CANCELLED' : 'FAILED',
            failureReason: (params.note || `Marked ${params.outcome}`).slice(0, 300),
            updatedAt: serverTimestamp(),
          });
        }
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `disbursementItems/${params.itemId}`);
  }

  await writeOfficerAuditLog({
    action: `DISBURSEMENT_ITEM_${params.outcome}`,
    entityType: 'disbursement_item',
    entityId: params.itemId,
    summary: `${batchType} disbursement item ${params.itemId} (${formatKes(amount)}) marked ${params.outcome}. Ref: ${cleanCode || 'N/A'}.`,
    actor: { uid: params.actor.uid, name: params.actor.displayName, role: params.actor.role },
  });

  if (memberUid) {
    await notifySingleUser({
      targetUid: memberUid,
      targetRole: 'member',
      sender: { uid: params.actor.uid, name: params.actor.displayName },
      category: 'loan_disbursement',
      title:
        params.outcome === 'COMPLETED'
          ? `${batchTypeRef.value === 'loan' ? 'Loan' : 'Savings'} Disbursed: ${formatKes(amount)}`
          : `${batchTypeRef.value === 'loan' ? 'Loan' : 'Savings'} Disbursement Update`,
      message:
        params.outcome === 'COMPLETED'
          ? `Your ${batchTypeRef.value} disbursement of ${formatKes(amount)} has been confirmed (M-Pesa Ref: ${cleanCode}).`
          : `Your ${batchTypeRef.value} disbursement (${formatKes(amount)}) was marked ${params.outcome} for review.`,
      relatedEntityType: 'disbursement_item',
      relatedEntityId: params.itemId,
      dedupeKey: `DI_EXEC_${params.itemId}_${params.outcome}`,
    });
  }

  return txId;
}

// =============================================================================
// Part F: Append-Only Financial Reconciliation Snapshots
// =============================================================================

export async function saveReconciliationSnapshot(params: {
  actor: UserAccount;
  computed: ComputedReconciliation;
  note: string;
}): Promise<string> {
  if (
    params.actor.role !== 'treasurer' &&
    params.actor.role !== 'assistant_treasurer' &&
    params.actor.role !== 'chairperson' &&
    params.actor.role !== 'admin'
  ) {
    throw new Error('Only Finance Officers may save reconciliation snapshots.');
  }

  const payload = buildReconciliationSnapshotPayload(
    params.computed,
    { uid: params.actor.uid, name: params.actor.displayName },
    params.note
  );

  try {
    await setDoc(doc(db, 'reconciliationSnapshots', payload.snapshotId), {
      ...payload,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `reconciliationSnapshots/${payload.snapshotId}`);
  }

  await writeOfficerAuditLog({
    action: 'RECONCILIATION_SNAPSHOT_SAVED',
    entityType: 'reconciliation_snapshot',
    entityId: payload.snapshotId,
    summary: `Reconciliation ${payload.status}: Expected ${formatKes(payload.expectedExternalTotalKes)}, Actual ${formatKes(payload.actualConfirmedTotalKes)}, Diff ${formatKes(payload.differenceKes)}.`,
    actor: { uid: params.actor.uid, name: params.actor.displayName, role: params.actor.role },
  });

  if (payload.status === 'DISCREPANCY') {
    await notifyUsersByRoles({
      roles: ['chairperson', 'treasurer', 'assistant_treasurer', 'secretary', 'admin'],
      sender: { uid: params.actor.uid, name: params.actor.displayName },
      category: 'fraud_alert',
      title: `Reconciliation Discrepancy Flagged: ${formatKes(payload.differenceKes)}`,
      message: `Unexplained variance of ${formatKes(payload.differenceKes)} between internal expected liquidity (${formatKes(payload.expectedExternalTotalKes)}) and confirmed external balances (${formatKes(payload.actualConfirmedTotalKes)}). Ledger was NOT altered automatically.`,
      relatedEntityType: 'reconciliation_snapshot',
      relatedEntityId: payload.snapshotId,
      dedupePrefix: `REC_DISC_${payload.snapshotId}`,
    });
  }

  return payload.snapshotId;
}

export async function recordMshwariInterestEarned(params: {
  actor: UserAccount;
  amountKes: number;
  periodMonth: string; // e.g. '2026-12'
  mpesaCode?: string;
  note?: string;
}): Promise<string> {
  if (
    params.actor.role !== 'treasurer' &&
    params.actor.role !== 'assistant_treasurer' &&
    params.actor.role !== 'admin'
  ) {
    throw new Error('Only the Treasurer or Assistant Treasurer may post M-Shwari interest earned.');
  }

  const amount = roundKes(params.amountKes);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Enter an M-Shwari interest amount greater than KSh 0.');
  }

  const cleanMonth = String(params.periodMonth || getTodayNairobiIso().slice(0, 7))
    .trim()
    .slice(0, 20);
  const rawCode = normalizeMpesaCode(params.mpesaCode);
  const fallbackRef = `MSW-INT-${cleanMonth.replace(/[^A-Z0-9]/gi, '').toUpperCase()}`.slice(0, 32);
  const refCode = rawCode.length >= 4 ? rawCode : fallbackRef;
  const txId = makeUniqueFinancialId('TX-MINT');
  const receiptLabel = `SA-INT-${cleanMonth.replace(/[^A-Z0-9]/gi, '').toUpperCase()}`.slice(0, 40);
  const desc = (
    `M-Shwari monthly interest earned (${cleanMonth})${params.note ? ` — ${params.note.trim()}` : ''}`
  ).slice(0, 300);

  try {
    await runTransaction(db, async (tx) => {
      const lockRef = doc(db, 'mpesaReceiptLocks', refCode);
      const lockSnap = await tx.get(lockRef);
      if (lockSnap.exists()) {
        throw new Error(
          `DUPLICATE_MPESA_TRANSACTION: M-Shwari interest reference ${refCode} is already posted to the ledger.`
        );
      }

      tx.set(lockRef, {
        mpesaReference: refCode,
        receiptNumber: receiptLabel,
        memberUid: 'GROUP',
        amountKes: amount,
        issuedByUid: params.actor.uid,
        createdAt: serverTimestamp(),
      });

      tx.set(doc(db, 'transactions', txId), {
        memberUid: 'GROUP',
        memberName: 'Success Allies Group',
        transactionDate: getTodayNairobiIso(),
        type: 'adjustment',
        direction: 'credit',
        fundCategory: 'interest_income',
        amountKes: amount,
        referenceNumber: refCode,
        receiptNumber: receiptLabel,
        description: desc,
        manualEntryNotice: 'Confirmed via Safaricom M-Shwari statement (interest income).',
        status: 'posted',
        reversalOfId: '',
        actorUid: params.actor.uid,
        actorName: params.actor.displayName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes('DUPLICATE_MPESA_TRANSACTION')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `transactions/${txId}`);
  }

  await writeOfficerAuditLog({
    action: 'MSHWARI_INTEREST_POSTED',
    entityType: 'transaction',
    entityId: txId,
    summary: `Posted M-Shwari interest earned of ${formatKes(amount)} for ${cleanMonth} (Ref: ${refCode}).`,
    actor: { uid: params.actor.uid, name: params.actor.displayName, role: params.actor.role },
  });

  await notifyUsersByRoles({
    roles: ['chairperson', 'secretary', 'admin'],
    sender: { uid: params.actor.uid, name: params.actor.displayName },
    category: 'system',
    title: `M-Shwari Interest Posted: ${formatKes(amount)}`,
    message: `${params.actor.displayName} posted monthly M-Shwari deposit interest of ${formatKes(amount)} for ${cleanMonth} (Ref: ${refCode}). Group income and reconciliation updated.`,
    relatedEntityType: 'transaction',
    relatedEntityId: txId,
    dedupePrefix: `MSW_INT_${cleanMonth}_${refCode}`,
    excludeUid: params.actor.uid,
  });

  return txId;
}

