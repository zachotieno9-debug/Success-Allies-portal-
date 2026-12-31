import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type { Approved2027MeetingSlot } from './fortnightly2027Calendar';
import type { StoredAgendaRecord, UserAccount } from '../types/portal';

export interface MergedStoredAgenda extends Approved2027MeetingSlot {
  agendaId: string;
  isModified: boolean;
  isCustom: boolean;
  updatedByName?: string;
}

export function buildAgendaDocId(meetingNumber: string, date: string): string {
  const safeNum = String(meetingNumber || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeDate = String(date || '')
    .trim()
    .replace(/[^0-9-]/g, '');
  const base = safeNum || `CUSTOM_${safeDate || Date.now()}`;
  return `AG_${base}`.slice(0, 64);
}

export function formatDefaultAgendaText(params: {
  meetingNumber: string;
  title: string;
  phaseLabel: string;
  agendaPoints: string[];
  expectedDecisionOutput: string;
}): string {
  const pts = params.agendaPoints
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p, i) => `${i + 1}. ${p}`)
    .join('\n');
  return [
    `${params.meetingNumber} — ${params.title}`,
    params.phaseLabel ? `Phase: ${params.phaseLabel}` : '',
    '',
    'Agenda Items:',
    pts || '1. Review and group updates',
    '',
    params.expectedDecisionOutput
      ? `Expected Decision / Output: ${params.expectedDecisionOutput}`
      : '',
  ]
    .filter((line) => line !== undefined)
    .join('\n')
    .trim();
}

export function mergeStoredAgendasWithDefaults(
  defaults: Approved2027MeetingSlot[],
  stored: StoredAgendaRecord[]
): MergedStoredAgenda[] {
  const byNumber = new Map<string, StoredAgendaRecord>();
  const byDate = new Map<string, StoredAgendaRecord>();
  const customOnly: StoredAgendaRecord[] = [];

  for (const row of stored) {
    if (row.isCustom) {
      customOnly.push(row);
    } else {
      if (row.meetingNumber) byNumber.set(row.meetingNumber.trim(), row);
      if (row.date) byDate.set(row.date.trim(), row);
    }
  }

  const merged: MergedStoredAgenda[] = defaults.map((slot) => {
    const ov = byNumber.get(slot.meetingNumber.trim()) || byDate.get(slot.date.trim());
    if (!ov) {
      return {
        ...slot,
        agendaId: buildAgendaDocId(slot.meetingNumber, slot.date),
        isModified: false,
        isCustom: false,
      };
    }
    const points =
      Array.isArray(ov.agendaPoints) && ov.agendaPoints.length > 0
        ? ov.agendaPoints
        : slot.agendaPoints;
    const title = ov.title || slot.title;
    const phaseLabel = ov.phaseLabel || slot.phaseLabel;
    const expectedDecisionOutput = ov.expectedDecisionOutput ?? slot.expectedDecisionOutput;
    const startEatTime = ov.startEatTime || slot.startEatTime;
    const date = ov.date || slot.date;
    return {
      ...slot,
      agendaId: ov.agendaId || ov.id || buildAgendaDocId(slot.meetingNumber, slot.date),
      date,
      startEatTime,
      title,
      phaseLabel,
      agendaPoints: points,
      expectedDecisionOutput,
      defaultAgenda: formatDefaultAgendaText({
        meetingNumber: slot.meetingNumber,
        title,
        phaseLabel,
        agendaPoints: points,
        expectedDecisionOutput,
      }),
      isModified: true,
      isCustom: false,
      updatedByName: ov.updatedByName || 'Secretary',
    };
  });

  customOnly.forEach((row, idx) => {
    const points =
      Array.isArray(row.agendaPoints) && row.agendaPoints.length > 0
        ? row.agendaPoints
        : ['General discussion and group updates'];
    const title = row.title || 'Custom Meeting Agenda';
    const phaseLabel = row.phaseLabel || 'Custom Secretary Agenda';
    const expectedDecisionOutput = row.expectedDecisionOutput || '';
    const meetingNumber = row.meetingNumber || `SA-CUST-${idx + 1}`;
    merged.push({
      meetingNumber,
      sequenceNumber: defaults.length + idx + 1,
      date: row.date,
      title,
      phaseLabel,
      notificationEatTime: '08:10 AM EAT',
      midNoticeEatTime: '08:30 PM EAT',
      secondNoticeEatTime: '09:00 PM EAT',
      startEatTime: row.startEatTime || '21:10 EAT',
      checkInOpenEatTime: '19:00 EAT',
      cutoffEatTime: '21:15 EAT',
      isYearEndSpecial: false,
      isRecommendedAddition: false,
      approvalStatus: 'proposed_for_ratification',
      version: '1.0-custom',
      agendaPoints: points,
      expectedDecisionOutput,
      defaultAgenda: formatDefaultAgendaText({
        meetingNumber,
        title,
        phaseLabel,
        agendaPoints: points,
        expectedDecisionOutput,
      }),
      agendaId: row.agendaId || row.id || buildAgendaDocId(meetingNumber, row.date),
      isModified: false,
      isCustom: true,
      updatedByName: row.updatedByName || 'Secretary',
    });
  });

  return merged.sort((a, b) => a.date.localeCompare(b.date) || a.meetingNumber.localeCompare(b.meetingNumber));
}

export function subscribeStoredAgendas(
  onData: (rows: StoredAgendaRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'storedAgendas'),
    (snap) => {
      const list = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as StoredAgendaRecord),
      }));
      onData(list);
    },
    (err) => {
      if (onError) onError(err);
      else console.warn('storedAgendas subscription error:', err);
    }
  );
}

export async function saveStoredAgenda(params: {
  actor: UserAccount;
  agendaId?: string;
  meetingNumber: string;
  date: string;
  startEatTime: string;
  title: string;
  phaseLabel: string;
  agendaPoints: string[];
  expectedDecisionOutput: string;
  isCustom: boolean;
}): Promise<string> {
  if (params.actor.role !== 'secretary' && params.actor.role !== 'admin') {
    throw new Error('Only the Secretary or Admin may edit or add stored agendas.');
  }
  const title = params.title.trim().slice(0, 140);
  const date = params.date.trim().slice(0, 16);
  const meetingNumber = params.meetingNumber.trim().slice(0, 32);
  if (!title) throw new Error('Agenda title is required.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('Enter a valid meeting date (YYYY-MM-DD).');
  }
  if (!meetingNumber) throw new Error('Meeting code/number is required.');

  const cleanPoints = params.agendaPoints
    .map((p) => p.trim().slice(0, 300))
    .filter(Boolean)
    .slice(0, 20);
  if (cleanPoints.length === 0) {
    throw new Error('Add at least one agenda item.');
  }

  const agendaId = params.agendaId || buildAgendaDocId(meetingNumber, date);
  const payload = {
    agendaId,
    meetingNumber,
    date,
    startEatTime: (params.startEatTime || '21:10 EAT').trim().slice(0, 24),
    title,
    phaseLabel: (params.phaseLabel || (params.isCustom ? 'Custom Agenda' : 'Fortnightly Governance'))
      .trim()
      .slice(0, 100),
    agendaPoints: cleanPoints,
    expectedDecisionOutput: (params.expectedDecisionOutput || '').trim().slice(0, 300),
    isCustom: Boolean(params.isCustom),
    updatedByUid: params.actor.uid,
    updatedByName: (params.actor.displayName || 'Secretary').slice(0, 80),
    updatedAtIso: new Date().toISOString(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'storedAgendas', agendaId), payload, { merge: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `storedAgendas/${agendaId}`);
  }
  return agendaId;
}

export async function deleteStoredAgenda(agendaId: string, actor: UserAccount): Promise<void> {
  if (actor.role !== 'secretary' && actor.role !== 'admin') {
    throw new Error('Only the Secretary or Admin may remove or reset stored agendas.');
  }
  try {
    await deleteDoc(doc(db, 'storedAgendas', agendaId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `storedAgendas/${agendaId}`);
  }
}
