import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  BookOpen,
  CheckCircle2,
  Eye,
  FilePlus2,
  FileText,
  MessageSquareHeart,
  Pencil,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type {
  KbApprovalStatus,
  KbCategory,
  KbDocumentRecord,
  KbSourceType,
  KbVisibility,
  SavaFeedbackRecord,
  UserAccount,
} from '../types/portal';
import {
  initializeStarterKnowledgeBase,
  markSavaFeedbackResolved,
  removeKbDocument,
  sanitizeSensitiveManualText,
  saveKbDocument,
} from '../lib/kbService';
import { chunkKnowledgeDocument } from '../lib/savaKnowledgeSeed';
import { markExternalAppLaunchWindow } from '../lib/portalService';

interface SavaKnowledgeManagerProps {
  currentUser: UserAccount;
}

const CATEGORY_OPTIONS: Array<{ value: KbCategory; label: string }> = [
  { value: 'faq', label: 'Public FAQ' },
  { value: 'portal_guide', label: 'Portal & Dashboard Guide' },
  { value: 'contributions', label: 'Contributions & Savings' },
  { value: 'loans', label: 'Loans & Eligibility' },
  { value: 'meetings', label: 'Meetings & Attendance' },
  { value: 'governance', label: 'Governance & Constitution' },
  { value: 'general', label: 'General Information' },
];

const VISIBILITY_OPTIONS: Array<{ value: KbVisibility; label: string; note: string }> = [
  {
    value: 'public',
    label: 'Public',
    note: 'Accessible to website visitors and signed-in members',
  },
  {
    value: 'member_approved',
    label: 'Member-approved',
    note: 'Accessible only to signed-in, approved members',
  },
  {
    value: 'restricted',
    label: 'Restricted',
    note: 'Officer repository only — hidden from SAVA chatbot & ordinary members',
  },
];

export function SavaKnowledgeManager({ currentUser }: SavaKnowledgeManagerProps) {
  const [subTab, setSubTab] = useState<'library' | 'editor' | 'feedback'>('library');
  const [docs, setDocs] = useState<KbDocumentRecord[]>([]);
  const [feedback, setFeedback] = useState<SavaFeedbackRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [rulesNotice, setRulesNotice] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [visFilter, setVisFilter] = useState<'all' | KbVisibility>('all');
  const [feedbackFilter, setFeedbackFilter] = useState<'all' | 'unresolved' | 'not_helpful'>('all');

  // Editor state
  const [editingDoc, setEditingDoc] = useState<KbDocumentRecord | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<KbCategory>('governance');
  const [visibility, setVisibility] = useState<KbVisibility>('member_approved');
  const [approvalStatus, setApprovalStatus] = useState<KbApprovalStatus>('approved');
  const [sourceType, setSourceType] = useState<KbSourceType>('text');
  const [fileName, setFileName] = useState('');
  const [summary, setSummary] = useState('');
  const [rawText, setRawText] = useState('');

  const [extractBusy, setExtractBusy] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const [seedBusy, setSeedBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (currentUser.role !== 'admin') {
      setLoading(false);
      return;
    }

    const unsubs: Array<() => void> = [];

    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'kbDocuments'),
          where('approvalStatus', 'in', ['draft', 'approved', 'archived'])
        ),
        (snap) => {
          const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as KbDocumentRecord) }));
          list.sort((a, b) => (b.updatedAt?.toMillis?.() ?? 0) - (a.updatedAt?.toMillis?.() ?? 0));
          setDocs(list);
          setLoading(false);
          setRulesNotice('');
        },
        (err) => {
          const code = (err as { code?: string })?.code;
          if (code === 'permission-denied') {
            setRulesNotice(
              'Deploy the updated firestore.rules in Cloud Shell to enable live Chatbot Knowledge Base storage.'
            );
            setLoading(false);
            return;
          }
          handleFirestoreError(err, OperationType.LIST, 'kbDocuments');
        }
      )
    );

    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'savaFeedback'),
          where('rating', 'in', ['helpful', 'not_helpful'])
        ),
        (snap) => {
          const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as SavaFeedbackRecord) }));
          list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
          setFeedback(list);
        },
        (err) => {
          const code = (err as { code?: string })?.code;
          if (code === 'permission-denied') return;
          handleFirestoreError(err, OperationType.LIST, 'savaFeedback');
        }
      )
    );

    return () => {
      for (const u of unsubs) u();
    };
  }, [currentUser.role]);

  if (currentUser.role !== 'admin') {
    return (
      <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-6 space-y-2">
        <div className="flex items-center gap-2 text-amber-700 dark:text-amber-300 font-semibold text-sm">
          <ShieldAlert className="w-5 h-5 shrink-0" />
          <span>Web Admin Access Only</span>
        </div>
        <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
          SAVA Knowledge Base documents, FAQs, and constitution uploads are managed strictly by the
          Website Administrator. Approved members have read-only SAVA retrieval access inside the assistant.
        </p>
      </div>
    );
  }

  const resetEditor = () => {
    setEditingDoc(null);
    setTitle('');
    setCategory('governance');
    setVisibility('member_approved');
    setApprovalStatus('approved');
    setSourceType('text');
    setFileName('');
    setSummary('');
    setRawText('');
    setErrorMsg('');
  };

  const handleEditDoc = (docRec: KbDocumentRecord) => {
    setEditingDoc(docRec);
    setTitle(docRec.title);
    setCategory(docRec.category);
    setVisibility(docRec.visibility);
    setApprovalStatus(docRec.approvalStatus);
    setSourceType(docRec.sourceType);
    setFileName(docRec.fileName);
    setSummary(docRec.summary);
    setRawText(docRec.rawText);
    setErrorMsg('');
    setStatusMsg('');
    setSubTab('editor');
  };

  const handleFileUpload = async (file: File | null) => {
    if (!file) return;
    setExtractBusy(true);
    setErrorMsg('');
    setStatusMsg('');

    try {
      const { extractTextFromUploadedFile } = await import('../lib/pdfTextExtract');
      const extracted = await extractTextFromUploadedFile(file);
      const { sanitizedText, redactedCount } = sanitizeSensitiveManualText(extracted.text);
      setSourceType(extracted.sourceType);
      setFileName(file.name.slice(0, 160));
      setRawText(sanitizedText);
      if (!title.trim()) {
        setTitle(file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 120));
      }
      const redactNote =
        redactedCount > 0
          ? ` (${redactedCount} credential/password line(s) automatically redacted for security).`
          : '';
      setStatusMsg(
        (extracted.sourceType === 'pdf'
          ? `Extracted ${sanitizedText.length.toLocaleString()} characters from ${extracted.pageCount ?? 1} PDF page(s). Review before publishing.`
          : `Loaded ${sanitizedText.length.toLocaleString()} characters from text file.`) +
          redactNote
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to extract document text.');
    } finally {
      setExtractBusy(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      await saveKbDocument({
        existingDoc: editingDoc,
        title,
        category,
        approvalStatus,
        visibility,
        sourceType,
        fileName,
        summary,
        rawText,
        actor: currentUser,
      });
      setStatusMsg(
        editingDoc
          ? `Updated "${title}" to Version ${(editingDoc.version || 1) + 1}.`
          : `Published "${title}" (${visibility.replace('_', '-')}) to SAVA Knowledge Base.`
      );
      resetEditor();
      setSubTab('library');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not save document.');
    } finally {
      setSaveBusy(false);
    }
  };

  const handleQuickSeed = async () => {
    setSeedBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const count = await initializeStarterKnowledgeBase(currentUser);
      setStatusMsg(
        count > 0
          ? `Loaded ${count} pre-approved website guide, FAQ, and policy document(s) into Firestore.`
          : 'All pre-approved starter documents are already present in the Knowledge Base.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to initialize starter documents.');
    } finally {
      setSeedBusy(false);
    }
  };

  const handleRemove = async (docRec: KbDocumentRecord) => {
    setErrorMsg('');
    setStatusMsg('');
    try {
      await removeKbDocument({ docRecord: docRec, actor: currentUser });
      setStatusMsg(`Removed "${docRec.title}" and all indexed chunks from SAVA.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not remove document.');
    }
  };

  const previewChunks = useMemo(
    () => (rawText.trim().length >= 10 ? chunkKnowledgeDocument(title || 'Preview', rawText) : []),
    [title, rawText]
  );

  const filteredDocs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return docs.filter((d) => {
      if (visFilter !== 'all' && d.visibility !== visFilter) return false;
      if (!q) return true;
      return (
        d.title.toLowerCase().includes(q) ||
        d.summary.toLowerCase().includes(q) ||
        d.category.toLowerCase().includes(q)
      );
    });
  }, [docs, searchQuery, visFilter]);

  const filteredFeedback = useMemo(() => {
    return feedback.filter((f) => {
      if (feedbackFilter === 'unresolved') return !f.resolvedByOfficial;
      if (feedbackFilter === 'not_helpful') return f.rating === 'not_helpful';
      return true;
    });
  }, [feedback, feedbackFilter]);

  const stats = useMemo(() => {
    const approved = docs.filter((d) => d.approvalStatus === 'approved').length;
    const restricted = docs.filter((d) => d.visibility === 'restricted').length;
    const helpful = feedback.filter((f) => f.rating === 'helpful').length;
    const needsReview = feedback.filter(
      (f) => f.rating === 'not_helpful' && !f.resolvedByOfficial
    ).length;
    return { approved, restricted, helpful, needsReview };
  }, [docs, feedback]);

  return (
    <div className="space-y-5">
      {/* Header Summary */}
      <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#0E6B38] dark:text-[#6EE7A0]">
            <BookOpen className="w-4 h-4 shrink-0" />
            <span>Success Allies Virtual Assistant (SAVA) · Official Knowledge Governance</span>
          </div>
          <h1 className="font-display text-xl sm:text-2xl font-bold">
            Approved Knowledge Base &amp; Chatbot Oversight
          </h1>
          <p className="text-xs sm:text-sm text-[#4B5E52] dark:text-[#9DB0A2] max-w-2xl">
            Upload, approve, version, and classify official PDF or text documents used by SAVA.
            Public documents answer visitor questions; Restricted documents remain completely hidden
            from public visitors and ordinary members.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={seedBusy}
            onClick={() => void handleQuickSeed()}
            className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#223528] cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${seedBusy ? 'animate-spin' : ''}`} />
            <span>Load Starter Guides</span>
          </button>
          <button
            type="button"
            onClick={() => {
              resetEditor();
              setSubTab('editor');
            }}
            className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] text-white text-xs font-semibold cursor-pointer"
          >
            <FilePlus2 className="w-3.5 h-3.5" />
            <span>Upload / Add Document</span>
          </button>
        </div>
      </div>

      {/* Metrics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4">
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">Total Managed Docs</div>
          <div className="font-display text-2xl font-bold mt-1 font-mono-num">{docs.length}</div>
        </div>
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4">
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">Approved Active</div>
          <div className="font-display text-2xl font-bold mt-1 font-mono-num text-[#0E6B38] dark:text-[#6EE7A0]">
            {stats.approved}
          </div>
        </div>
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4">
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">Restricted Docs</div>
          <div className="font-display text-2xl font-bold mt-1 font-mono-num">{stats.restricted}</div>
        </div>
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-4">
          <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
            Feedback Needing Review
          </div>
          <div className="font-display text-2xl font-bold mt-1 font-mono-num text-amber-700 dark:text-amber-300">
            {stats.needsReview}
          </div>
        </div>
      </div>

      {rulesNotice && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-4 text-xs flex items-start gap-2.5 text-[#14231B] dark:text-[#EAF2EC]">
          <ShieldAlert className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
          <div>
            <strong>Firestore Rules Sync Required:</strong> {rulesNotice}{' '}
            <code className="font-mono-num">
              firebase deploy --only firestore:rules --project success-allies-2026-za
            </code>
          </div>
        </div>
      )}

      {statusMsg && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-3.5 text-xs flex items-center gap-2 text-[#0E6B38] dark:text-[#6EE7A0]">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3.5 text-xs text-red-700 dark:text-red-300">
          {errorMsg}
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 bg-[#F3F6F3] dark:bg-[#142219] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl w-fit">
        <button
          type="button"
          onClick={() => setSubTab('library')}
          className={`px-4 py-2 min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            subTab === 'library'
              ? 'bg-white dark:bg-[#18271D] text-[#14231B] dark:text-[#EAF2EC] shadow-xs'
              : 'text-[#4B5E52] dark:text-[#9DB0A2]'
          }`}
        >
          Knowledge Library ({docs.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('editor')}
          className={`px-4 py-2 min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            subTab === 'editor'
              ? 'bg-white dark:bg-[#18271D] text-[#14231B] dark:text-[#EAF2EC] shadow-xs'
              : 'text-[#4B5E52] dark:text-[#9DB0A2]'
          }`}
        >
          {editingDoc ? `Edit: v${(editingDoc.version || 1) + 1}` : 'Upload / Add Document'}
        </button>
        <button
          type="button"
          onClick={() => setSubTab('feedback')}
          className={`px-4 py-2 min-h-[38px] rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
            subTab === 'feedback'
              ? 'bg-white dark:bg-[#18271D] text-[#14231B] dark:text-[#EAF2EC] shadow-xs'
              : 'text-[#4B5E52] dark:text-[#9DB0A2]'
          }`}
        >
          <MessageSquareHeart className="w-3.5 h-3.5" />
          <span>Feedback ({feedback.length})</span>
        </button>
      </div>

      {subTab === 'library' && (
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-[#4B5E52] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search document name, category, or summary..."
                className="w-full pl-9 pr-3 py-2 min-h-[40px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#142219] text-xs sm:text-sm"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(['all', 'public', 'member_approved', 'restricted'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setVisFilter(v)}
                  className={`px-3 py-1.5 min-h-[36px] rounded-lg text-xs font-semibold cursor-pointer ${
                    visFilter === v
                      ? 'bg-[#0E6B38] text-white'
                      : 'border border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2]'
                  }`}
                >
                  {v === 'all'
                    ? 'All Visibility'
                    : v === 'public'
                      ? 'Public'
                      : v === 'member_approved'
                        ? 'Member'
                        : 'Restricted'}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="py-10 text-center text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
              Loading approved knowledge records...
            </div>
          ) : filteredDocs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#DCE5DC] dark:border-[#2A3D30] p-8 text-center space-y-3">
              <Sparkles className="w-6 h-6 text-[#0E6B38] dark:text-[#6EE7A0] mx-auto" />
              <div className="font-display font-bold text-sm">
                No custom documents stored in Firestore yet
              </div>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] max-w-md mx-auto">
                SAVA automatically uses the built-in verified Success Allies FAQs and portal guides
                right now. Click <strong>Load Starter Guides</strong> above to manage or edit them,
                or upload your official PDF bylaws.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
              {filteredDocs.map((docRec) => (
                <div
                  key={docRec.id}
                  className="py-4 first:pt-1 last:pb-1 flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                      <span className="font-semibold uppercase text-[#0E6B38] dark:text-[#6EE7A0]">
                        {docRec.visibility.replace('_', '-')}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="capitalize">{docRec.approvalStatus}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-num">v{docRec.version}</span>
                      <span aria-hidden="true">·</span>
                      <span>{docRec.category.replace('_', ' ')}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-num">{docRec.chunkCount} sections</span>
                    </div>
                    <h3 className="font-display text-sm sm:text-base font-bold text-[#14231B] dark:text-[#EAF2EC]">
                      {docRec.title}
                    </h3>
                    <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2] line-clamp-2">
                      {docRec.summary}
                    </p>
                    <div className="text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                      Source: {docRec.sourceType.toUpperCase()} ({docRec.fileName}) · Approved:{' '}
                      {docRec.dateApproved || 'Draft'} · By {docRec.approvedByName || docRec.createdByName}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleEditDoc(docRec)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold hover:bg-[#F3F6F3] dark:hover:bg-[#223528] cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>Update / Version</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRemove(docRec)}
                      aria-label={`Remove ${docRec.title}`}
                      className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg border border-red-200 dark:border-red-900 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remove</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {subTab === 'editor' && (
        <form
          onSubmit={handleSave}
          className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#DCE5DC] dark:border-[#2A3D30] pb-4">
            <div>
              <h2 className="font-display text-lg font-bold">
                {editingDoc
                  ? `Update Document (Will Publish Version ${(editingDoc.version || 1) + 1})`
                  : 'Upload PDF or Add Approved Document'}
              </h2>
              <p className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
                Only approved Public or Member-approved documents are indexed for SAVA answers.
              </p>
            </div>
            <label
              data-allow-background-picker="true"
              onPointerDown={() => markExternalAppLaunchWindow(600_000)}
              onTouchStart={() => markExternalAppLaunchWindow(600_000)}
              onClick={() => markExternalAppLaunchWindow(600_000)}
              className="inline-flex items-center gap-2 px-4 py-2 min-h-[42px] rounded-lg border border-[#0E6B38] text-[#0E6B38] dark:text-[#6EE7A0] dark:border-[#6EE7A0] text-xs font-semibold hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer shrink-0"
            >
              <Upload className="w-4 h-4 shrink-0" />
              <span>{extractBusy ? 'Extracting File...' : 'Upload PDF / TXT / MD'}</span>
              <input
                type="file"
                accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
                data-allow-background-picker="true"
                onClick={() => markExternalAppLaunchWindow(600_000)}
                className="sr-only"
                disabled={extractBusy}
                onChange={(e) => void handleFileUpload(e.target.files?.[0] || null)}
              />
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold">Document Name *</label>
              <input
                type="text"
                required
                minLength={3}
                maxLength={140}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Success Allies Group Constitution 2026"
                className="w-full px-3 py-2.5 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#142219] text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold">Document Category *</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as KbCategory)}
                className="w-full px-3 py-2.5 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#142219] text-sm"
              >
                {CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold">Visibility Classification *</label>
              <select
                value={visibility}
                onChange={(e) => setVisibility(e.target.value as KbVisibility)}
                className="w-full px-3 py-2.5 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#142219] text-sm"
              >
                {VISIBILITY_OPTIONS.map((v) => (
                  <option key={v.value} value={v.value}>
                    {v.label} — {v.note}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold">Approval Status *</label>
              <select
                value={approvalStatus}
                onChange={(e) => setApprovalStatus(e.target.value as KbApprovalStatus)}
                className="w-full px-3 py-2.5 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#142219] text-sm"
              >
                <option value="approved">Approved (Active in SAVA)</option>
                <option value="draft">Draft (Officer review only)</option>
                <option value="archived">Archived (Retired version)</option>
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold">Brief Summary</label>
            <input
              type="text"
              maxLength={400}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="Short description of what policy, rule, or guide this document covers..."
              className="w-full px-3 py-2.5 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#142219] text-sm"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <label className="font-semibold">
                Approved Document Text * (Use `# Section Heading` to split sections clearly)
              </label>
              <span className="text-[#4B5E52] dark:text-[#9DB0A2] font-mono-num">
                {rawText.length.toLocaleString()} / 24,000 chars · {previewChunks.length} indexed sections
              </span>
            </div>
            <textarea
              required
              minLength={10}
              maxLength={24000}
              rows={10}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder="# Section Title&#10;Write or paste the official approved Success Allies text here, or upload a PDF/TXT file above..."
              className="w-full p-3 rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#142219] text-xs sm:text-sm font-mono leading-relaxed"
            />
          </div>

          {previewChunks.length > 0 && (
            <div className="rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] bg-[#FAFAF8] dark:bg-[#142219] p-3 space-y-1.5">
              <div className="text-xs font-semibold flex items-center gap-1.5">
                <Eye className="w-3.5 h-3.5 text-[#0E6B38] dark:text-[#6EE7A0]" />
                <span>Indexed Section Preview ({previewChunks.length})</span>
              </div>
              <div className="flex flex-wrap gap-2 text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                {previewChunks.slice(0, 8).map((c) => (
                  <span key={c.chunkIndex}>
                    #{c.chunkIndex + 1} {c.sectionTitle}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="submit"
              disabled={saveBusy || extractBusy}
              className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[42px] rounded-lg bg-[#0E6B38] hover:bg-[#0B572D] disabled:opacity-60 text-white text-xs sm:text-sm font-semibold cursor-pointer"
            >
              <FileText className="w-4 h-4" />
              <span>
                {saveBusy
                  ? 'Saving & Indexing...'
                  : editingDoc
                    ? `Publish Version ${(editingDoc.version || 1) + 1}`
                    : 'Save & Publish Document'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                resetEditor();
                setSubTab('library');
              }}
              className="px-4 py-2.5 min-h-[42px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs sm:text-sm font-semibold cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {subTab === 'feedback' && (
        <div className="bg-white dark:bg-[#18271D] border border-[#DCE5DC] dark:border-[#2A3D30] rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
              Helpful ratings: <strong className="font-mono-num">{stats.helpful}</strong> · Needs
              follow-up: <strong className="font-mono-num">{stats.needsReview}</strong>
            </div>
            <div className="flex items-center gap-1.5">
              {(['all', 'unresolved', 'not_helpful'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFeedbackFilter(f)}
                  className={`px-3 py-1.5 min-h-[36px] rounded-lg text-xs font-semibold cursor-pointer ${
                    feedbackFilter === f
                      ? 'bg-[#0E6B38] text-white'
                      : 'border border-[#DCE5DC] dark:border-[#2A3D30] text-[#4B5E52] dark:text-[#9DB0A2]'
                  }`}
                >
                  {f === 'all'
                    ? 'All Feedback'
                    : f === 'unresolved'
                      ? 'Unresolved'
                      : 'Not Helpful'}
                </button>
              ))}
            </div>
          </div>

          {filteredFeedback.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#4B5E52] dark:text-[#9DB0A2]">
              No feedback records match this filter yet.
            </div>
          ) : (
            <div className="divide-y divide-[#DCE5DC] dark:divide-[#2A3D30]">
              {filteredFeedback.map((fb) => (
                <div
                  key={fb.id}
                  className="py-3.5 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 text-xs min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#4B5E52] dark:text-[#9DB0A2]">
                      <span
                        className={`font-semibold uppercase ${
                          fb.rating === 'helpful'
                            ? 'text-[#0E6B38] dark:text-[#6EE7A0]'
                            : 'text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {fb.rating === 'helpful' ? 'Helpful' : 'Not Helpful'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="capitalize">{fb.callerRole}</span>
                      <span aria-hidden="true">·</span>
                      <span>Routed: {fb.routedContact || 'none'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{fb.resolvedByOfficial ? 'Resolved' : 'Open'}</span>
                    </div>
                    <div className="font-semibold text-[#14231B] dark:text-[#EAF2EC]">
                      Q: {fb.questionSummary}
                    </div>
                    <div className="text-[#4B5E52] dark:text-[#9DB0A2] line-clamp-2">
                      A: {fb.responseExcerpt}
                    </div>
                  </div>
                  {fb.id && (
                    <button
                      type="button"
                      onClick={() =>
                        void markSavaFeedbackResolved(fb.id!, !fb.resolvedByOfficial)
                      }
                      className="px-3 py-1.5 min-h-[36px] rounded-lg border border-[#DCE5DC] dark:border-[#2A3D30] text-xs font-semibold shrink-0 cursor-pointer hover:bg-[#F3F6F3] dark:hover:bg-[#223528]"
                    >
                      {fb.resolvedByOfficial ? 'Reopen' : 'Mark Resolved'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
