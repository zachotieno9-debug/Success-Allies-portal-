import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  SCHEMA_LIMITS,
  type KbApprovalStatus,
  type KbCategory,
  type KbDocumentRecord,
  type KbSourceType,
  type KbVisibility,
  type MinutesRecord,
  type UserAccount,
} from '../types/portal';
import { chunkKnowledgeDocument, STARTER_KNOWLEDGE_DOCS } from './savaKnowledgeSeed';
import { getTodayNairobiIso } from './accounting';

function clamp(val: string, max: number): string {
  return val.trim().slice(0, max);
}

const SENSITIVE_LINE_PATTERNS: RegExp[] = [
  /\b(default\s+)?(password|passcode|pin\s*code|secret\s*key|api\s*key|temp(?:orary)?\s*password)\b\s*[:=]/i,
  /[A-Z0-9_]*(?:API_KEY|SECRET_KEY|PASSWORD|PASSCODE)\s*[:=]/,
  /\b(login\s+password|initial\s+password|starter\s+credential|admin\s+password)\b/i,
  /\bAIza[0-9A-Za-z_-]{20,}\b/,
];

/**
 * Strips credential/password lines from uploaded manuals or text before saving to KB
 * so SAVA never ingests or exposes account passwords or secret keys.
 */
export function sanitizeSensitiveManualText(rawText: string): {
  sanitizedText: string;
  redactedCount: number;
} {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  let redactedCount = 0;
  const cleaned = lines.map((line) => {
    if (SENSITIVE_LINE_PATTERNS.some((rx) => rx.test(line))) {
      redactedCount += 1;
      return '[REDACTED: Credential or secret value removed for security]';
    }
    return line.replace(
      /(password|passcode|secret)\s*[:=]\s*["']?[^\s,;]+["']?/gi,
      (_m, label: string) => {
        redactedCount += 1;
        return `${label}: [REDACTED]`;
      }
    );
  });
  return {
    sanitizedText: cleaned.join('\n'),
    redactedCount,
  };
}

export async function saveKbDocument(params: {
  existingDoc?: KbDocumentRecord | null;
  title: string;
  category: KbCategory;
  approvalStatus: KbApprovalStatus;
  visibility: KbVisibility;
  sourceType: KbSourceType;
  fileName: string;
  summary: string;
  rawText: string;
  actor: UserAccount;
}): Promise<string> {
  const isUpdate = Boolean(params.existingDoc?.id);
  const docRef = isUpdate
    ? doc(db, 'kbDocuments', params.existingDoc!.id!)
    : doc(collection(db, 'kbDocuments'));

  const safeTitle = clamp(params.title, SCHEMA_LIMITS.TITLE_MAX);
  const sanitized = sanitizeSensitiveManualText(params.rawText);
  const safeRawText = clamp(sanitized.sanitizedText, SCHEMA_LIMITS.KB_RAW_TEXT_MAX);
  const safeSummary =
    clamp(params.summary, SCHEMA_LIMITS.KB_SUMMARY_MAX) ||
    safeRawText.replace(/\s+/g, ' ').slice(0, 220);

  if (safeTitle.length < SCHEMA_LIMITS.TITLE_MIN) {
    throw new Error('Document name must be at least 3 characters.');
  }
  if (safeRawText.length < 10) {
    throw new Error('Document text must be at least 10 characters.');
  }

  const nextVersion = isUpdate ? (params.existingDoc!.version || 1) + 1 : 1;
  const approvedDate =
    params.approvalStatus === 'approved'
      ? getTodayNairobiIso()
      : params.existingDoc?.dateApproved || '';
  const chunks = chunkKnowledgeDocument(safeTitle, safeRawText);

  try {
    // Delete old chunks cleanly when updating
    if (isUpdate) {
      const oldChunksSnap = await getDocs(
        query(collection(db, 'kbChunks'), where('docId', '==', docRef.id))
      );
      if (!oldChunksSnap.empty) {
        const delBatch = writeBatch(db);
        for (const c of oldChunksSnap.docs) {
          delBatch.delete(c.ref);
        }
        await delBatch.commit();
      }
    }

    const batch = writeBatch(db);
    const basePayload = {
      title: safeTitle,
      category: params.category,
      approvalStatus: params.approvalStatus,
      dateApproved: approvedDate,
      version: nextVersion,
      visibility: params.visibility,
      sourceType: params.sourceType,
      fileName: clamp(params.fileName || 'manual-entry.txt', SCHEMA_LIMITS.KB_FILE_NAME_MAX),
      summary: safeSummary,
      rawText: safeRawText,
      chunkCount: chunks.length,
      approvedByUid:
        params.approvalStatus === 'approved'
          ? params.actor.uid
          : params.existingDoc?.approvedByUid || '',
      approvedByName:
        params.approvalStatus === 'approved'
          ? clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX)
          : params.existingDoc?.approvedByName || '',
      updatedAt: serverTimestamp(),
    };

    if (isUpdate) {
      batch.update(docRef, {
        ...basePayload,
        createdByUid: params.existingDoc!.createdByUid,
        createdByName: params.existingDoc!.createdByName,
        createdAt: params.existingDoc!.createdAt,
      });
    } else {
      batch.set(docRef, {
        ...basePayload,
        createdByUid: params.actor.uid,
        createdByName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
        createdAt: serverTimestamp(),
      });
    }

    for (const ch of chunks) {
      const chunkRef = doc(db, 'kbChunks', `${docRef.id}_c${ch.chunkIndex}`);
      batch.set(chunkRef, {
        docId: docRef.id,
        docTitle: safeTitle,
        sectionTitle: clamp(ch.sectionTitle, SCHEMA_LIMITS.KB_SECTION_MAX),
        category: params.category,
        visibility: params.visibility,
        approvalStatus: params.approvalStatus,
        version: nextVersion,
        chunkIndex: ch.chunkIndex,
        content: clamp(ch.content, SCHEMA_LIMITS.KB_CHUNK_CONTENT_MAX),
        keywords: clamp(ch.keywords, SCHEMA_LIMITS.KB_KEYWORDS_MAX),
        updatedAt: serverTimestamp(),
      });
    }

    const auditRef = doc(collection(db, 'auditLogs'));
    batch.set(auditRef, {
      action: isUpdate ? 'KB_DOCUMENT_UPDATED' : 'KB_DOCUMENT_CREATED',
      entityType: 'kbDocument',
      entityId: docRef.id,
      summary: clamp(
        `${isUpdate ? 'Updated' : 'Published'} SAVA KB "${safeTitle}" v${nextVersion} [${params.visibility} / ${params.approvalStatus}] (${chunks.length} sections).`,
        SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
      ),
      actorUid: params.actor.uid,
      actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      actorRole: params.actor.role,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    return docRef.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `kbDocuments/${docRef.id}`);
  }
}

export async function removeKbDocument(params: {
  docRecord: KbDocumentRecord;
  actor: UserAccount;
}): Promise<void> {
  if (!params.docRecord.id) return;
  const docId = params.docRecord.id;
  try {
    const chunksSnap = await getDocs(
      query(collection(db, 'kbChunks'), where('docId', '==', docId))
    );
    const batch = writeBatch(db);
    for (const c of chunksSnap.docs) {
      batch.delete(c.ref);
    }
    batch.delete(doc(db, 'kbDocuments', docId));
    batch.set(doc(collection(db, 'auditLogs')), {
      action: 'KB_DOCUMENT_REMOVED',
      entityType: 'kbDocument',
      entityId: docId,
      summary: clamp(
        `Removed SAVA KB document "${params.docRecord.title}" (v${params.docRecord.version}).`,
        SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
      ),
      actorUid: params.actor.uid,
      actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      actorRole: params.actor.role,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `kbDocuments/${docId}`);
  }
}

export async function initializeStarterKnowledgeBase(actor: UserAccount): Promise<number> {
  const existingSnap = await getDocs(collection(db, 'kbDocuments'));
  const existingIds = new Set(existingSnap.docs.map((d) => d.id));
  const today = getTodayNairobiIso();

  let added = 0;
  for (const seed of STARTER_KNOWLEDGE_DOCS) {
    if (existingIds.has(seed.id)) continue;

    const chunks = chunkKnowledgeDocument(seed.title, seed.rawText);
    const batch = writeBatch(db);
    batch.set(doc(db, 'kbDocuments', seed.id), {
      title: seed.title,
      category: seed.category,
      approvalStatus: 'approved',
      dateApproved: today,
      version: 1,
      visibility: seed.visibility,
      sourceType: seed.sourceType,
      fileName: seed.fileName,
      summary: seed.summary,
      rawText: seed.rawText,
      chunkCount: chunks.length,
      createdByUid: actor.uid,
      createdByName: clamp(actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      approvedByUid: actor.uid,
      approvedByName: clamp(actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    for (const ch of chunks) {
      batch.set(doc(db, 'kbChunks', `${seed.id}_c${ch.chunkIndex}`), {
        docId: seed.id,
        docTitle: seed.title,
        sectionTitle: clamp(ch.sectionTitle, SCHEMA_LIMITS.KB_SECTION_MAX),
        category: seed.category,
        visibility: seed.visibility,
        approvalStatus: 'approved',
        version: 1,
        chunkIndex: ch.chunkIndex,
        content: clamp(ch.content, SCHEMA_LIMITS.KB_CHUNK_CONTENT_MAX),
        keywords: clamp(ch.keywords, SCHEMA_LIMITS.KB_KEYWORDS_MAX),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    added++;
  }

  if (added > 0) {
    const auditBatch = writeBatch(db);
    auditBatch.set(doc(collection(db, 'auditLogs')), {
      action: 'KB_STARTER_INITIALIZED',
      entityType: 'kbDocument',
      entityId: 'starter_seed',
      summary: clamp(
        `Initialized ${added} pre-approved SAVA starter guide/FAQ documents into Knowledge Base.`,
        SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
      ),
      actorUid: actor.uid,
      actorName: clamp(actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      actorRole: actor.role,
      createdAt: serverTimestamp(),
    });
    await auditBatch.commit();
  }

  return added;
}

export async function syncApprovedMinuteToKb(params: {
  minute: MinutesRecord;
  actor: UserAccount;
  visibility?: KbVisibility;
}): Promise<string> {
  const m = params.minute;
  if (!m.id) return '';
  const kbDocId = `minute_${m.id}`;
  const kbDocRef = doc(db, 'kbDocuments', kbDocId);
  const visibility: KbVisibility = params.visibility || 'member_approved';
  const title = clamp(`Approved Minutes: ${m.meetingNumber} — ${m.meetingTitle} (${m.meetingDate})`, SCHEMA_LIMITS.TITLE_MAX);
  const rawBody = [
    `# Meeting Details`,
    `Meeting Reference: ${m.meetingNumber}`,
    `Meeting Title: ${m.meetingTitle}`,
    `Meeting Date: ${m.meetingDate}`,
    `Meeting Time: ${m.meetingTime}`,
    `Venue: ${m.venue}`,
    `Approved By Chairperson: ${m.approvedByName || params.actor.displayName}`,
    ``,
    `# Attendance & Apologies`,
    `Present: ${m.attendeesList || 'None recorded'}`,
    `Apologies: ${m.apologiesList || 'None recorded'}`,
    ``,
    `# Agenda & Deliberations`,
    m.agendaItems || 'No agenda recorded.',
    ``,
    m.discussionNotes || 'No discussion notes recorded.',
    ``,
    `# Resolutions & Action Items`,
    m.resolutions || 'No formal resolutions recorded.',
    ``,
    `# Any Other Business & Closing`,
    m.aob || 'None recorded.',
    m.closingNote || '',
  ]
    .filter((line) => line !== undefined)
    .join('\n');

  const safeRawText = clamp(sanitizeSensitiveManualText(rawBody).sanitizedText, SCHEMA_LIMITS.KB_RAW_TEXT_MAX);
  const safeSummary = clamp(
    `Chairperson-approved minutes for ${m.meetingNumber} (${m.meetingDate}): ${(m.resolutions || m.discussionNotes || m.meetingTitle).replace(/\s+/g, ' ')}`,
    SCHEMA_LIMITS.KB_SUMMARY_MAX
  );
  const chunks = chunkKnowledgeDocument(title, safeRawText);

  const existingSnap = await getDoc(kbDocRef);
  const existingData = existingSnap.exists() ? (existingSnap.data() as KbDocumentRecord) : null;
  const nextVersion = existingData ? (existingData.version || 1) + 1 : 1;

  const oldChunksSnap = await getDocs(
    query(
      collection(db, 'kbChunks'),
      where('docId', '==', kbDocId),
      where('category', '==', 'meetings')
    )
  );
  if (!oldChunksSnap.empty) {
    const delBatch = writeBatch(db);
    for (const c of oldChunksSnap.docs) {
      delBatch.delete(c.ref);
    }
    await delBatch.commit();
  }

  const batch = writeBatch(db);
  const basePayload = {
    title,
    category: 'meetings' as KbCategory,
    approvalStatus: 'approved' as KbApprovalStatus,
    dateApproved: getTodayNairobiIso(),
    version: nextVersion,
    visibility,
    sourceType: 'text' as KbSourceType,
    fileName: clamp(`minutes-${m.meetingNumber}-${m.meetingDate}.txt`, SCHEMA_LIMITS.KB_FILE_NAME_MAX),
    summary: safeSummary,
    rawText: safeRawText,
    chunkCount: chunks.length,
    approvedByUid: params.actor.uid,
    approvedByName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
    updatedAt: serverTimestamp(),
  };

  if (existingData) {
    batch.update(kbDocRef, {
      ...basePayload,
      createdByUid: existingData.createdByUid,
      createdByName: existingData.createdByName,
      createdAt: existingData.createdAt,
    });
  } else {
    batch.set(kbDocRef, {
      ...basePayload,
      createdByUid: params.actor.uid,
      createdByName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      createdAt: serverTimestamp(),
    });
  }

  for (const ch of chunks) {
    batch.set(doc(db, 'kbChunks', `${kbDocId}_c${ch.chunkIndex}`), {
      docId: kbDocId,
      docTitle: title,
      sectionTitle: clamp(ch.sectionTitle, SCHEMA_LIMITS.KB_SECTION_MAX),
      category: 'meetings' as KbCategory,
      visibility,
      approvalStatus: 'approved' as KbApprovalStatus,
      version: nextVersion,
      chunkIndex: ch.chunkIndex,
      content: clamp(ch.content, SCHEMA_LIMITS.KB_CHUNK_CONTENT_MAX),
      keywords: clamp(ch.keywords, SCHEMA_LIMITS.KB_KEYWORDS_MAX),
      updatedAt: serverTimestamp(),
    });
  }

  batch.set(doc(collection(db, 'auditLogs')), {
    action: 'KB_MINUTE_SYNCED',
    entityType: 'kbDocument',
    entityId: kbDocId,
    summary: clamp(
      `Auto-indexed approved minutes ${m.meetingNumber} (${m.meetingDate}) into SAVA Knowledge Base v${nextVersion}.`,
      SCHEMA_LIMITS.AUDIT_SUMMARY_MAX
    ),
    actorUid: params.actor.uid,
    actorName: clamp(params.actor.displayName, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
    actorRole: params.actor.role,
    createdAt: serverTimestamp(),
  });

  await batch.commit();
  return kbDocId;
}

export async function archiveMinuteKbIfExists(minuteId: string): Promise<void> {
  if (!minuteId) return;
  const kbDocId = `minute_${minuteId}`;
  const kbDocRef = doc(db, 'kbDocuments', kbDocId);
  const existingSnap = await getDoc(kbDocRef);
  if (!existingSnap.exists()) return;

  const chunksSnap = await getDocs(
    query(
      collection(db, 'kbChunks'),
      where('docId', '==', kbDocId),
      where('category', '==', 'meetings')
    )
  );
  const batch = writeBatch(db);
  batch.update(kbDocRef, {
    approvalStatus: 'archived',
    updatedAt: serverTimestamp(),
  });
  for (const c of chunksSnap.docs) {
    batch.update(c.ref, {
      approvalStatus: 'archived',
      updatedAt: serverTimestamp(),
    });
  }
  await batch.commit();
}

export async function markSavaFeedbackResolved(feedbackId: string, resolved: boolean): Promise<void> {
  try {
    await updateDoc(doc(db, 'savaFeedback', feedbackId), {
      resolvedByOfficial: resolved,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `savaFeedback/${feedbackId}`);
  }
}

